/**
 * SECP Industrial OS v2 — Conservation Enforcement Engine
 * Phase 16 (PATCH-175)
 *
 * Real-time inline conservation enforcement tracking mass, momentum, energy,
 * and continuity budgets dynamically per iteration.
 */

import { FvmMesh3D } from '../../Fvm3DTypes';
import {
  computeNormalWallDistance,
  evaluateMeshWallShearAndAudit,
  evaluateUnifiedWallFace,
  getWallFaceVelocityForGradient,
  getWallShearSourceId,
  isWallBoundaryType,
  WallTreatmentMode
} from '../../solvers/rans/UnifiedWallShear';
import {
  EnforcementDecision,
  ConservationIterationTelemetry,
  ConservationCheckpoint,
  MassConservationMetrics,
  MomentumConservationMetrics,
  EnergyConservationMetrics,
  ContinuityMetrics,
  PhysicalBoundsReport,
  FluxBalanceReport,
  LocalDefectRecord
} from './ConservationEnforcementTypes';

export class ConservationEnforcementEngine {
  private history: ConservationIterationTelemetry[] = [];
  private checkpoints: ConservationCheckpoint[] = [];
  private acceptedCount = 0;
  private rejectedCount = 0;

  /**
   * Evaluates inline conservation metrics for a single solver iteration.
   */
  public evaluateIteration(
    iteration: number,
    mesh: FvmMesh3D,
    u: number[],
    v: number[],
    w: number[],
    p: number[],
    massResiduals: number[],
    rho: number,
    mu: number,
    timeStepS: number,
    cfl: number,
    alphaU: number,
    alphaP: number,
    effectiveViscosity?: readonly number[],
    turbulence?: {
      k?: readonly number[];
      omega?: readonly number[];
      betaStar?: number;
      production?: readonly number[];
      sigmaK?: readonly number[];
      wallTreatmentMode?: WallTreatmentMode;
      inletK?: number;
    }
  ): {
    decision: EnforcementDecision;
    telemetry: { mass: { passed: boolean }; continuity: { passed: boolean } };
    adjustedAlphaU: number;
    adjustedAlphaP: number;
    adjustedDt: number;
    restoredCheckpoint?: ConservationCheckpoint;
  } {
    const numCells = mesh.cells.length;
    let sumMassError = 0;
    let maxMassError = 0;
    let worstCellId = 0;

    for (let c = 0; c < numCells; c++) {
      const err = Math.abs(massResiduals[c]);
      sumMassError += err;
      if (err > maxMassError) {
        maxMassError = err;
        worstCellId = c;
      }
    }

    const worstCellCoords = mesh.cells[worstCellId]
      ? { x: mesh.cells[worstCellId].centroid.x, y: mesh.cells[worstCellId].centroid.y, z: mesh.cells[worstCellId].centroid.z }
      : { x: 0, y: 0, z: 0 };

    const worstCellRecord: LocalDefectRecord = {
      cellId: worstCellId,
      region: 'internal',
      equation: 'MASS_CONTINUITY',
      errorMagnitude: maxMassError,
      coordinates: worstCellCoords
    };

    // Calculate real boundary mass fluxes
    let inletFlux = 0;
    let outletFlux = 0;
    for (const face of mesh.faces) {
      if (face.boundaryType === 'INLET') {
        const Vn = (face.u_bc ?? u[face.ownerCellId] ?? 0) * face.normal.x +
                   (face.v_bc ?? v[face.ownerCellId] ?? 0) * face.normal.y +
                   (face.w_bc ?? w[face.ownerCellId] ?? 0) * face.normal.z;
        inletFlux += Math.abs(rho * Vn * face.area);
      } else if (face.boundaryType === 'OUTLET') {
        const Vn = u[face.ownerCellId] * face.normal.x +
                   v[face.ownerCellId] * face.normal.y +
                   w[face.ownerCellId] * face.normal.z;
        outletFlux += Math.abs(rho * Vn * face.area);
      }
    }

    const massImbalanceKgS = Math.abs(inletFlux - outletFlux);
    const relativeMassError = inletFlux > 1e-12 ? massImbalanceKgS / inletFlux : (massImbalanceKgS > 1e-12 ? 1.0 : 0.0);
    const massPassed = relativeMassError <= 0.05 || massImbalanceKgS < 1e-6; // 5% or absolute threshold

    const massMetrics: MassConservationMetrics = {
      totalMassKg: rho * mesh.cells.reduce((acc, c) => acc + c.volume, 0),
      inletMassFluxKgS: inletFlux,
      outletMassFluxKgS: outletFlux,
      internalFluxSumKgS: sumMassError,
      massImbalanceKgS,
      relativeMassError,
      maxLocalContinuityErrorKgS: maxMassError,
      worstCell: worstCellRecord,
      passed: massPassed
    };

    const continuityMetrics: ContinuityMetrics = {
      maximumContinuityDefectKgS: maxMassError,
      meanContinuityDefectKgS: sumMassError / Math.max(numCells, 1),
      rmsContinuityDefectKgS: Math.sqrt(sumMassError / Math.max(numCells, 1)),
      globalContinuityImbalanceKgS: massImbalanceKgS,
      worstCell: worstCellRecord,
      worstFace: { faceId: 0, errorMagnitude: maxMassError },
      passed: massPassed
    };

    // Resolve authoritative single wall-shear mode so wall traction matches momentum predictor identically
    const hasActiveTurbulentViscosity = Boolean(
      effectiveViscosity && effectiveViscosity.some(m => Number.isFinite(m) && m > mu + 1e-12)
    );
    const resolvedWallMode: WallTreatmentMode =
      turbulence?.wallTreatmentMode ??
      (turbulence?.k || turbulence?.omega || hasActiveTurbulentViscosity
        ? 'LOG_LAW_WALL_FUNCTIONS'
        : 'LAMINAR');
    const wallShearSource = getWallShearSourceId(resolvedWallMode);
    const sigmaKWall = 0.85;

    // Compute real boundary momentum, viscous wall traction, pressure work, and kinetic energy fluxes
    let fxIn = 0, fxOut = 0, fxPressure = 0, fxViscous = 0;
    let fyIn = 0, fyOut = 0, fyPressure = 0, fyViscous = 0;
    let fzIn = 0, fzOut = 0, fzPressure = 0, fzViscous = 0;
    let wxPressMag = 0, wyPressMag = 0, wzPressMag = 0;
    let inflowEnergy = 0, outflowEnergy = 0, pressureWorkW = 0, viscousDissipationW = 0;
    let pressureWorkInletW = 0, pressureWorkOutletW = 0;
    let molecularViscousDissipationW = 0, turbulentViscousDissipationW = 0;
    let interiorTurbulentDissipationW = 0, wallFunctionSubgridDissipationW = 0, wallTotalPowerW = 0;
    let movingWallPowerInputW = 0;
    let tkeInflowW = 0, tkeOutflowW = 0, tkeProductionW = 0, tkeDissipationW = 0;
    let tkeWallDiffusiveFluxW = 0, tkeInletDiffusiveFluxW = 0;
    let wallMassFlux = 0;

    for (const face of mesh.faces) {
      const owner = face.ownerCellId;
      const nx = face.normal.x;
      const ny = face.normal.y;
      const nz = face.normal.z;
      const area = face.area;
      const pFace = (face.boundaryType === 'OUTLET' || face.boundaryType === 'INLET') && face.p_bc !== undefined
        ? face.p_bc
        : (p[owner] ?? 0);

      if (face.boundaryType === 'INLET') {
        const ux = face.u_bc ?? u[owner] ?? 0;
        const uy = face.v_bc ?? v[owner] ?? 0;
        const uz = face.w_bc ?? w[owner] ?? 0;
        const Vn = ux * nx + uy * ny + uz * nz;
        const mdot = Math.abs(rho * Vn * area);
        const speedSq = ux * ux + uy * uy + uz * uz;
        fxIn += mdot * ux;
        fyIn += mdot * uy;
        fzIn += mdot * uz;
        fxPressure += -pFace * nx * area;
        fyPressure += -pFace * ny * area;
        fzPressure += -pFace * nz * area;
        inflowEnergy += mdot * (0.5 * speedSq);
        if (turbulence?.k && turbulence.k[owner] !== undefined) {
          const kIn = turbulence.inletK ?? turbulence.k[owner];
          tkeInflowW += mdot * Math.max(0, kIn);
          if (turbulence.inletK !== undefined && mesh.cells[owner]?.centroid && face.centroid) {
            const dBc = computeNormalWallDistance(mesh.cells[owner].centroid, face.centroid, face.normal);
            const muEffOwner = (effectiveViscosity && effectiveViscosity[owner] !== undefined) ? effectiveViscosity[owner] : mu;
            const sigmaKInlet = turbulence.sigmaK && turbulence.sigmaK[owner] !== undefined ? turbulence.sigmaK[owner] : sigmaKWall;
            const gammaK = mu + sigmaKInlet * Math.max(0, muEffOwner - mu);
            tkeInletDiffusiveFluxW += (gammaK * area / Math.max(dBc, 1e-6)) * (kIn - Math.max(0, turbulence.k[owner]));
          }
        }
        const pwIn = -pFace * Vn * area;
        pressureWorkInletW += pwIn;
        pressureWorkW += pwIn;
      } else if (face.boundaryType === 'OUTLET') {
        const ux = u[owner] ?? 0;
        const uy = v[owner] ?? 0;
        const uz = w[owner] ?? 0;
        const Vn = ux * nx + uy * ny + uz * nz;
        const mdot = Math.abs(rho * Vn * area);
        const speedSq = ux * ux + uy * uy + uz * uz;
        fxOut += mdot * ux;
        fyOut += mdot * uy;
        fzOut += mdot * uz;
        fxPressure += -pFace * nx * area;
        fyPressure += -pFace * ny * area;
        fzPressure += -pFace * nz * area;
        outflowEnergy += mdot * (0.5 * speedSq);
        if (turbulence?.k && turbulence.k[owner] !== undefined) {
          tkeOutflowW += mdot * Math.max(0, turbulence.k[owner]);
        }
        const pwOut = -pFace * Vn * area;
        pressureWorkOutletW += pwOut;
        pressureWorkW += pwOut;
      } else if (isWallBoundaryType(face.boundaryType)) {
        const ux = u[owner] ?? 0;
        const uy = v[owner] ?? 0;
        const uz = w[owner] ?? 0;
        const Vn = ux * nx + uy * ny + uz * nz;
        wallMassFlux += Math.abs(rho * Vn * area);
        const wfpX = -pFace * nx * area;
        const wfpY = -pFace * ny * area;
        const wfpZ = -pFace * nz * area;
        fxPressure += wfpX;
        fyPressure += wfpY;
        fzPressure += wfpZ;
        wxPressMag += Math.abs(wfpX);
        wyPressMag += Math.abs(wfpY);
        wzPressMag += Math.abs(wfpZ);

        // Unified finite-volume viscous traction force on fluid from wall:
        // Uses exact same UnifiedWallShear law as momentum predictor and ForcesEvidence3D.
        const ownerCell = mesh.cells[owner];
        if (face.centroid && ownerCell?.centroid && Number.isFinite(mu) && mu >= 0) {
          const wallShear = evaluateUnifiedWallFace(
            face,
            ownerCell.centroid,
            ux,
            uy,
            uz,
            rho,
            mu,
            resolvedWallMode
          );
          fxViscous += wallShear.forceOnFluidN.x;
          fyViscous += wallShear.forceOnFluidN.y;
          fzViscous += wallShear.forceOnFluidN.z;

          // Moving-wall shaft/shear power input into the fluid: W_wall = F_{wall->fluid} . U_wall
          const uWall = face.u_bc ?? 0.0;
          const vWall = face.v_bc ?? 0.0;
          const wWall = face.w_bc ?? 0.0;
          const mwPower =
            wallShear.forceOnFluidN.x * uWall +
            wallShear.forceOnFluidN.y * vWall +
            wallShear.forceOnFluidN.z * wWall;
          if (Number.isFinite(mwPower)) {
            movingWallPowerInputW += mwPower;
          }

          if (turbulence?.k && turbulence.k[owner] !== undefined) {
            if (resolvedWallMode === 'LOG_LAW_WALL_FUNCTIONS' || resolvedWallMode === 'AUTOMATIC_ALL_YPLUS') {
              // DEF-SST-02 parity: equilibrium/automatic wall treatment enforces NEUMANN_ZERO (dk/dn = 0) on walls.
              tkeWallDiffusiveFluxW += 0.0;
            } else if (resolvedWallMode === 'WALL_RESOLVED_LOW_RE') {
              // Low-Re viscous sublayer enforces Dirichlet k_wall = 0 with molecular mu (nu_t|_wall = 0).
              tkeWallDiffusiveFluxW += (mu * area / Math.max(wallShear.dWall, 1e-6)) * (0.0 - Math.max(0, turbulence.k[owner]));
            }
          }
        }
      } else if (face.boundaryType === 'SYMMETRY' || face.boundaryType === 'WALL_SLIP') {
        // Zero viscous tangential stress and zero mass flux, but include normal pressure force on closed boundary
        const sfpX = -pFace * nx * area;
        const sfpY = -pFace * ny * area;
        const sfpZ = -pFace * nz * area;
        fxPressure += sfpX;
        fyPressure += sfpY;
        fzPressure += sfpZ;
        wxPressMag += Math.abs(sfpX);
        wyPressMag += Math.abs(sfpY);
        wzPressMag += Math.abs(sfpZ);
      }
    }

    // Compute unified discrete FVM mechanical energy dissipation (interior diffusion + wall traction power)
    // and TKE PDE production/dissipation budgets using the exact same UnifiedWallShear operators as the solver.
    const hasWall = mesh.faces.some(f => isWallBoundaryType(f.boundaryType));
    const hasTopology = hasWall && numCells > 0 && mesh.cells.every(c => Array.isArray(c.faceIds) && c.faceIds.length > 0 && Number.isFinite(c.volume) && c.volume > 0);
    const wallAudit = hasWall
      ? evaluateMeshWallShearAndAudit(mesh, u, v, w, rho, mu, resolvedWallMode)
      : undefined;

    if (hasTopology && Number.isFinite(mu) && mu >= 0) {
      for (const face of mesh.faces) {
        if (face.neighborCellId !== -1) {
          const c = face.ownerCellId;
          const nb = face.neighborCellId;
          const ownerCell = mesh.cells[c];
          const nbCell = mesh.cells[nb];
          if (!ownerCell?.centroid || !nbCell?.centroid) continue;
          const dPN = computeNormalWallDistance(ownerCell.centroid, nbCell.centroid, face.normal);
          const muOwner = (effectiveViscosity && effectiveViscosity[c] !== undefined) ? effectiveViscosity[c] : mu;
          const muNb = (effectiveViscosity && effectiveViscosity[nb] !== undefined) ? effectiveViscosity[nb] : mu;
          const muEffFace = 0.5 * (muOwner + muNb);
          const du = (u[nb] ?? 0) - (u[c] ?? 0);
          const dv = (v[nb] ?? 0) - (v[c] ?? 0);
          const dw = (w[nb] ?? 0) - (w[c] ?? 0);
          const duSq = du * du + dv * dv + dw * dw;
          if (Number.isFinite(muEffFace) && muEffFace >= 0 && Number.isFinite(duSq)) {
            const dMol = (mu * face.area / Math.max(dPN, 1e-6)) * duSq;
            const dEff = (muEffFace * face.area / Math.max(dPN, 1e-6)) * duSq;
            const dTurbInt = Math.max(0, dEff - dMol);
            molecularViscousDissipationW += dMol;
            interiorTurbulentDissipationW += dTurbInt;
            turbulentViscousDissipationW += dTurbInt;
            viscousDissipationW += dEff;
          }
        }
      }

      if (wallAudit) {
        for (const wf of wallAudit.faces) {
          const wallPower = wf.tauWallPa * wf.uTanMag * wf.area;
          if (Number.isFinite(wallPower) && wallPower >= 0) {
            const molFrac = wf.muWallPaS > 1e-12 ? Math.min(1.0, mu / wf.muWallPaS) : 1.0;
            const dMolWall = wallPower * molFrac;
            const dTurbWall = Math.max(0, wallPower - dMolWall);
            wallTotalPowerW += wallPower;
            molecularViscousDissipationW += dMolWall;
            wallFunctionSubgridDissipationW += dTurbWall;
            turbulentViscousDissipationW += dTurbWall;
            viscousDissipationW += wallPower;
          }
        }
      }

      const needsFallbackGradForTke = Boolean(turbulence?.k && turbulence?.omega && !turbulence.production);
      for (let c = 0; c < numCells; c++) {
        if (turbulence?.k && turbulence?.omega && turbulence.k[c] !== undefined && turbulence.omega[c] !== undefined) {
          const cell = mesh.cells[c];
          const betaStar = turbulence.betaStar ?? 0.09;
          const kc = turbulence.k[c];
          const omc = turbulence.omega[c];
          if (Number.isFinite(kc) && Number.isFinite(omc) && kc >= 0 && omc >= 0) {
            const dkCell = rho * betaStar * kc * omc * cell.volume;
            tkeDissipationW += dkCell;
            const suppliedPk = turbulence.production?.[c];
            if (suppliedPk !== undefined && Number.isFinite(suppliedPk) && suppliedPk >= 0) {
              tkeProductionW += suppliedPk * cell.volume;
            } else if (needsFallbackGradForTke) {
              let dux = 0, duy = 0, duz = 0;
              let dvx = 0, dvy = 0, dvz = 0;
              let dwx = 0, dwy = 0, dwz = 0;
              for (const fId of cell.faceIds) {
                const face = mesh.faces[fId];
                if (!face) continue;
                const isOwner = face.ownerCellId === c;
                const nb = isOwner ? face.neighborCellId : face.ownerCellId;
                const sign = isOwner ? 1.0 : -1.0;
                let uf: number, vf: number, wf: number;
                if (nb !== -1 && nb !== undefined) {
                  uf = 0.5 * ((u[c] ?? 0) + (u[nb] ?? 0));
                  vf = 0.5 * ((v[c] ?? 0) + (v[nb] ?? 0));
                  wf = 0.5 * ((w[c] ?? 0) + (w[nb] ?? 0));
                } else if (isWallBoundaryType(face.boundaryType)) {
                  const wallGradVel = getWallFaceVelocityForGradient(
                    face,
                    cell.centroid,
                    u[c] ?? 0,
                    v[c] ?? 0,
                    w[c] ?? 0,
                    rho,
                    mu,
                    resolvedWallMode
                  );
                  uf = wallGradVel.x;
                  vf = wallGradVel.y;
                  wf = wallGradVel.z;
                } else if (face.boundaryType === 'INLET') {
                  uf = face.u_bc ?? u[c] ?? 0;
                  vf = face.v_bc ?? v[c] ?? 0;
                  wf = face.w_bc ?? w[c] ?? 0;
                } else {
                  uf = u[c] ?? 0;
                  vf = v[c] ?? 0;
                  wf = w[c] ?? 0;
                }
                const nxA = sign * face.normal.x * face.area;
                const nyA = sign * face.normal.y * face.area;
                const nzA = sign * face.normal.z * face.area;
                dux += uf * nxA; duy += uf * nyA; duz += uf * nzA;
                dvx += vf * nxA; dvy += vf * nyA; dvz += vf * nzA;
                dwx += wf * nxA; dwy += wf * nyA; dwz += wf * nzA;
              }
              const invV = 1.0 / cell.volume;
              const g = [
                [dux * invV, duy * invV, duz * invV],
                [dvx * invV, dvy * invV, dvz * invV],
                [dwx * invV, dwy * invV, dwz * invV]
              ];
              let s2 = 0;
              for (let i = 0; i < 3; i++) {
                for (let j = 0; j < 3; j++) {
                  const sij = 0.5 * (g[i][j] + g[j][i]);
                  s2 += sij * sij;
                }
              }
              const muEff = (effectiveViscosity && effectiveViscosity[c] !== undefined)
                ? effectiveViscosity[c]
                : mu;
              const muT = Math.max(0, muEff - mu);
              tkeProductionW += Math.min(muT * (2.0 * s2) * cell.volume, 10.0 * dkCell);
            }
          }
        }
      }
    }

    const fxImbalance = fxIn - fxOut + fxPressure + fxViscous;
    const fyImbalance = fyIn - fyOut + fyPressure + fyViscous;
    const fzImbalance = fzIn - fzOut + fzPressure + fzViscous;
    const momTol = 0.05;

    const fxRefScale = Math.max(Math.abs(fxIn), Math.abs(fxOut), Math.abs(fxPressure), Math.abs(fxViscous), 1e-6);
    const fyRefScale = Math.max(Math.abs(fyIn), Math.abs(fyOut), Math.abs(fyPressure), Math.abs(fyViscous), 1e-6);
    const fzRefScale = Math.max(Math.abs(fzIn), Math.abs(fzOut), Math.abs(fzPressure), Math.abs(fzViscous), 1e-6);
    const globalRefScale = Math.max(fxRefScale, fyRefScale, fzRefScale, 1e-6);

    const buildDirMetrics = (
      inF: number,
      outF: number,
      pF: number,
      vF: number,
      imb: number,
      refScale: number,
      wallPressMag: number
    ) => {
      const relErr = Math.abs(imb) / refScale;
      const finite = Number.isFinite(inF) && Number.isFinite(outF) && Number.isFinite(pF) && Number.isFinite(vF) && Number.isFinite(imb);
      return {
        convectiveFluxN: inF - outF,
        pressureForceN: pF,
        viscousForceN: vF,
        bodyForceN: 0,
        netForceN: inF - outF + pF + vF,
        momentumFluxImbalanceN: Math.abs(imb),
        directionalConservationError: finite ? relErr : Infinity,
        referenceScaleN: refScale,
        globalReferenceScaleN: globalRefScale,
        globalScaleRelativeError: finite ? Math.abs(imb) / globalRefScale : Infinity,
        opposingWallPressureMagnitudeN: wallPressMag,
        wallForceCancellationRatio: wallPressMag > 1e-12 ? Math.abs(pF) / wallPressMag : 0,
        lowReferenceDenominator: refScale < 0.05 * globalRefScale,
        passed: finite && (relErr <= momTol || Math.abs(imb) < 1e-5)
      };
    };

    const mxMetrics = buildDirMetrics(fxIn, fxOut, fxPressure, fxViscous, fxImbalance, fxRefScale, wxPressMag);
    const myMetrics = buildDirMetrics(fyIn, fyOut, fyPressure, fyViscous, fyImbalance, fyRefScale, wyPressMag);
    const mzMetrics = buildDirMetrics(fzIn, fzOut, fzPressure, fzViscous, fzImbalance, fzRefScale, wzPressMag);
    const totalMomentumResidual = Math.hypot(fxImbalance, fyImbalance, fzImbalance);
    const momentumPassed = mxMetrics.passed && myMetrics.passed && mzMetrics.passed && Number.isFinite(totalMomentumResidual);

    const momentumMetrics: MomentumConservationMetrics = {
      mx: mxMetrics,
      my: myMetrics,
      mz: mzMetrics,
      totalMomentumResidual,
      wallTreatmentMode: resolvedWallMode,
      wallShearSource,
      ...(wallAudit ? { wallTreatmentEvidence: wallAudit.wallTreatmentEvidence } : {}),
      worstCell: worstCellRecord,
      passed: momentumPassed
    };

    const energyBalanceW = inflowEnergy - outflowEnergy + pressureWorkW + movingWallPowerInputW - viscousDissipationW;
    const energyImbalanceW = Math.abs(energyBalanceW);
    const energyRefScale = Math.max(
      inflowEnergy,
      outflowEnergy,
      Math.abs(pressureWorkW),
      Math.abs(movingWallPowerInputW),
      Math.abs(viscousDissipationW),
      1e-6
    );
    const relativeEnergyError = Number.isFinite(energyImbalanceW) ? energyImbalanceW / energyRefScale : Infinity;
    const energyFinite =
      Number.isFinite(inflowEnergy) &&
      Number.isFinite(outflowEnergy) &&
      Number.isFinite(pressureWorkW) &&
      Number.isFinite(movingWallPowerInputW) &&
      Number.isFinite(viscousDissipationW);
    const energyPassed = energyFinite && (relativeEnergyError <= 0.1 || energyImbalanceW < 1e-4);

    const hasTkeBudget = Boolean(turbulence?.k && turbulence?.omega);
    const tkeConvectiveFluxW = tkeInflowW - tkeOutflowW;
    const tkeEquationImbalanceW = hasTkeBudget
      ? (tkeConvectiveFluxW + tkeInletDiffusiveFluxW + tkeProductionW - tkeDissipationW + tkeWallDiffusiveFluxW)
      : undefined;
    const tkeEqRefScale = Math.max(
      Math.abs(tkeConvectiveFluxW),
      tkeProductionW,
      tkeDissipationW,
      Math.abs(tkeWallDiffusiveFluxW),
      1e-9
    );
    const tkeEquationRelativeError = hasTkeBudget && tkeEquationImbalanceW !== undefined
      ? Math.abs(tkeEquationImbalanceW) / tkeEqRefScale
      : undefined;

    const totalEnergyBalanceWithTkeW = hasTkeBudget
      ? (inflowEnergy - outflowEnergy + tkeConvectiveFluxW + pressureWorkW + movingWallPowerInputW - molecularViscousDissipationW - tkeDissipationW)
      : undefined;
    const energyWithTkeRefScale = Math.max(
      inflowEnergy + tkeInflowW,
      outflowEnergy + tkeOutflowW,
      Math.abs(pressureWorkW),
      Math.abs(movingWallPowerInputW),
      Math.abs(molecularViscousDissipationW + tkeDissipationW),
      1e-6
    );
    const relativeEnergyErrorWithTke = hasTkeBudget && totalEnergyBalanceWithTkeW !== undefined
      ? Math.abs(totalEnergyBalanceWithTkeW) / energyWithTkeRefScale
      : undefined;

    const energyMetrics: EnergyConservationMetrics = {
      convectiveEnergyFluxW: inflowEnergy - outflowEnergy,
      pressureWorkW,
      viscousDissipationW,
      molecularViscousDissipationW,
      turbulentViscousDissipationW,
      interiorTurbulentDissipationW,
      wallFunctionSubgridDissipationW,
      wallTotalPowerW,
      movingWallPowerInputW,
      pressureWorkInletW,
      pressureWorkOutletW,
      kineticEnergyInflowW: inflowEnergy,
      kineticEnergyOutflowW: outflowEnergy,
      ...(hasTkeBudget ? {
        tkeConvectiveFluxW,
        tkeProductionW,
        tkeDissipationW,
        tkeWallDiffusiveFluxW,
        tkeInletDiffusiveFluxW,
        tkeEquationImbalanceW,
        tkeEquationRelativeError,
        tkeConservationMetricSemantics: 'GLOBAL_DISCRETE_CONSERVATION_RESIDUAL_NOT_SPATIAL_TRUNCATION_ERROR',
        totalEnergyBalanceWithTkeW,
        relativeEnergyErrorWithTke
      } : {}),
      heatFluxW: 0,
      sourceTermsW: 0,
      totalEnergyBalanceW: energyBalanceW,
      energyResidual: energyImbalanceW,
      energyImbalanceW,
      relativeEnergyError,
      unphysicalEnergyCreationDetected: energyFinite && energyBalanceW < -Math.max(0.25 * energyRefScale, 1e-3),
      unphysicalEnergyDestructionDetected: energyFinite && energyBalanceW > Math.max(0.25 * energyRefScale, 1e-3),
      worstCell: worstCellRecord,
      passed: energyPassed
    };

    const velocities = u.map((val, i) => Math.hypot(val, v[i] ?? 0, w[i] ?? 0));
    const minPressure = p.length > 0 ? Math.min(...p) : NaN;
    const maxPressure = p.length > 0 ? Math.max(...p) : NaN;
    const maxVelocity = velocities.length > 0 ? Math.max(...velocities) : NaN;
    const boundsViolations: PhysicalBoundsReport['violations'] = [];
    if (!Number.isFinite(rho) || rho <= 0) {
      boundsViolations.push({ variable: 'DENSITY', cellId: 0, value: rho, limit: { min: 0 }, severity: 'FATAL', message: 'Non-positive or non-finite fluid density' });
    }
    if (!Number.isFinite(minPressure) || !Number.isFinite(maxPressure)) {
      boundsViolations.push({ variable: 'PRESSURE', cellId: 0, value: minPressure, limit: {}, severity: 'FATAL', message: 'Non-finite pressure field' });
    }
    if (!Number.isFinite(maxVelocity)) {
      boundsViolations.push({ variable: 'VELOCITY', cellId: 0, value: maxVelocity, limit: {}, severity: 'FATAL', message: 'Non-finite velocity field' });
    }
    if (!Number.isFinite(mu) || mu < 0) {
      boundsViolations.push({ variable: 'DENSITY', cellId: 0, value: mu, limit: { min: 0 }, severity: 'FATAL', message: 'Negative or non-finite dynamic viscosity' });
    }

    const physicalBounds: PhysicalBoundsReport = {
      isValid: boundsViolations.length === 0,
      violations: boundsViolations,
      minDensity: rho,
      maxDensity: rho,
      minPressure,
      maxPressure,
      minTemperature: 288.15,
      maxTemperature: 288.15,
      maxVelocity,
      maxMach: Number.isFinite(maxVelocity) ? maxVelocity / 340.29 : NaN
    };

    const fluxBalance: FluxBalanceReport = {
      massBalance: {
        inletFlux, outletFlux, wallFlux: wallMassFlux, internalNet: sumMassError, sourceNet: 0,
        imbalance: massImbalanceKgS, relError: relativeMassError
      },
      momentumBalance: {
        fx_inflow: fxIn, fx_outflow: fxOut, fx_pressure: fxPressure, fx_viscous: fxViscous, fx_imbalance: fxImbalance,
        fy_inflow: fyIn, fy_outflow: fyOut, fy_pressure: fyPressure, fy_viscous: fyViscous, fy_imbalance: fyImbalance,
        fz_inflow: fzIn, fz_outflow: fzOut, fz_pressure: fzPressure, fz_viscous: fzViscous, fz_imbalance: fzImbalance
      },
      energyBalance: {
        inflowEnergy,
        outflowEnergy,
        heatAddition: 0,
        workDone: pressureWorkW + movingWallPowerInputW - viscousDissipationW,
        imbalance: energyImbalanceW,
        relError: relativeEnergyError
      }
    };

    // Decision Logic — fail closed on mass, momentum, energy conservation violations, non-finite values,
    // physical bounds, or incompatible RANS wall-treatment y+ regime.
    let decision: EnforcementDecision = 'ACCEPT';
    let rejectionReason: string | undefined;
    let adjustedAlphaU = alphaU;
    let adjustedAlphaP = alphaP;
    let adjustedDt = timeStepS;
    const wallTreatmentIncompatible =
      resolvedWallMode !== 'LAMINAR' &&
      Boolean(wallAudit && !wallAudit.wallTreatmentEvidence.compatible);

    if (
      !Number.isFinite(massImbalanceKgS) ||
      !Number.isFinite(sumMassError) ||
      !Number.isFinite(totalMomentumResidual) ||
      !energyFinite ||
      !physicalBounds.isValid ||
      !massPassed ||
      !momentumPassed ||
      !energyPassed ||
      wallTreatmentIncompatible
    ) {
      decision = 'REJECT';
      this.rejectedCount++;
      if (wallTreatmentIncompatible && wallAudit) {
        rejectionReason = wallAudit.wallTreatmentEvidence.explanation;
      } else if (!physicalBounds.isValid) {
        rejectionReason = boundsViolations.map(v => v.message).join('; ');
      } else if (!massPassed) {
        rejectionReason = `Mass conservation violation (relativeMassError=${relativeMassError.toExponential(3)}).`;
      } else if (!momentumPassed) {
        rejectionReason = `Momentum conservation violation (totalMomentumResidual=${totalMomentumResidual.toExponential(3)}).`;
      } else if (!energyPassed) {
        rejectionReason = `Mechanical energy conservation violation (relativeEnergyError=${relativeEnergyError.toExponential(3)}).`;
      }
      adjustedAlphaU = Math.max(0.1, alphaU * 0.5);
      adjustedAlphaP = Math.max(0.05, alphaP * 0.5);
      adjustedDt = Math.max(1e-7, timeStepS * 0.5);
    } else {
      this.acceptedCount++;
      // Save valid checkpoint every 5 iterations
      if (iteration % 5 === 0 && massPassed && momentumPassed && energyPassed) {
        this.checkpoints.push({
          iteration,
          u: [...u], v: [...v], w: [...w], p: [...p],
          massImbalance: massImbalanceKgS,
          timestamp: Date.now()
        });
        if (this.checkpoints.length > 5) this.checkpoints.shift();
      }
    }

    const telemetryItem: ConservationIterationTelemetry = {
      iteration,
      timeStepS,
      state: decision === 'ACCEPT' ? 'STABLE' : 'CRITICAL',
      decision,
      isAccepted: decision === 'ACCEPT',
      ...(rejectionReason ? { rejectionReason } : {}),
      mass: massMetrics,
      momentum: momentumMetrics,
      energy: energyMetrics,
      continuity: continuityMetrics,
      residual: {
        absoluteResidual: sumMassError,
        normalizedResidual: relativeMassError,
        rmsResidual: Math.sqrt(sumMassError / Math.max(numCells, 1)),
        maxResidual: maxMassError,
        regime: 'CONVERGING',
        stagnationCounter: 0,
        oscillationCounter: 0,
        divergenceFactor: 1.0,
        passed: massPassed
      },
      physicalBounds,
      fluxBalance,
      cfl,
      relaxationFactors: { alphaU, alphaP },
      recoveryActions: []
    };

    this.history.push(telemetryItem);

    return {
      decision,
      telemetry: {
        mass: { passed: massPassed },
        continuity: { passed: massPassed }
      },
      adjustedAlphaU,
      adjustedAlphaP,
      adjustedDt,
      restoredCheckpoint: decision === 'REJECT' && this.checkpoints.length > 0
        ? this.checkpoints[this.checkpoints.length - 1]
        : undefined
    };
  }

  public getTelemetry() {
    return {
      getSummary: () => {
        const totalIterations = this.history.length;
        return {
          totalIterations,
          acceptedIterations: this.acceptedCount,
          rejectedIterations: this.rejectedCount
        };
      },
      getHistory: () => [...this.history]
    };
  }
}
