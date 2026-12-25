/**
 * SECP Phase 4 — Independent Quantitative Energy Ledger Auditor
 * Mission: SECP-PHASE4-CFD-ENERGY-UNPROVEN-CLOSURE-AND-INDEPENDENT-PHYSICAL-QUALIFICATION-001
 *
 * Computes a complete, self-contained mechanical + TKE energy ledger directly from
 * raw FvmMesh3D and CfdSolution3D fields WITHOUT reusing ConservationEnforcementEngine.
 * Strictly separates:
 *   1. Isothermal Mechanical Energy Balance (measurable on Fvm3DNavierStokesSolver outputs).
 *   2. Turbulent Kinetic Energy (TKE) Balance (measurable when k, omega fields exist).
 *   3. Thermal Energy / Enthalpy Balance (explicitly UNPROVEN because Fvm3DNavierStokesSolver
 *      is isothermal and EnergyEquationSolver is uncoupled).
 *
 * Also provides fail-closed validation rejecting incomplete, inconsistent, non-finite,
 * or fabricated energy ledgers.
 */

import { FvmMesh3D, CfdSolution3D, FluidProperties3D } from '../../cfd3d/Fvm3DTypes';
import { HashUtility } from '../../cfd3d/HashUtility';
import {
  computeNormalWallDistance,
  evaluateUnifiedWallFace,
  isWallBoundaryType,
  WallTreatmentMode
} from '../../cfd3d/solvers/rans/UnifiedWallShear';

export interface MechanicalEnergyLedger {
  inletKineticEnergyW: number;
  outletKineticEnergyW: number;
  netKineticEnergyFluxW: number;
  inletPressureWorkCellCenterW: number;
  inletPressureWorkExtrapolatedW: number;
  outletPressureWorkW: number;
  netPressureWorkCellCenterW: number;
  netPressureWorkExtrapolatedW: number;
  wallShearPowerTotalW: number;
  wallShearPowerMolecularW: number;
  wallShearPowerSubgridW: number;
  movingWallPowerInputW: number;
  interiorMolecularDissipationW: number;
  interiorTurbulentDissipationUnweightedW: number;
  interiorTurbulentDissipationDistanceWeightedW: number;
  totalEffectiveDissipationCellCenterW: number;
  volumetricSourcesW: number;
  volumetricSinksW: number;
  storageRateW: number;
  isSteadyState: boolean;
  mechanicalResidualW: number;
  mechanicalAbsImbalanceW: number;
  mechanicalRefScaleW: number;
  mechanicalRelativeError: number;
  mechanicalResidualExtrapolatedPW: number;
  mechanicalRelativeErrorExtrapolatedP: number;
}

export interface TkeEnergyLedger {
  inletConvectionW: number;
  outletConvectionW: number;
  netConvectionW: number;
  inletDiffusiveFluxW: number;
  wallDiffusiveFluxW: number;
  productionInteriorW: number;
  productionWallCellsW: number;
  productionTotalW: number;
  dissipationW: number;
  tkeResidualW: number;
  tkeRefScaleW: number;
  tkeRelativeError: number;
  totalEnergyWithTkeResidualW: number;
  totalEnergyWithTkeRefScaleW: number;
  totalEnergyWithTkeRelativeError: number;
}

export interface ThermalEnergyLedger {
  thermalEquationCoupled: boolean;
  thermalStatus: 'UNPROVEN' | 'ABSENT' | 'VERIFIED';
  wallHeatTransferW: number | null;
  enthalpyInletW: number | null;
  enthalpyOutletW: number | null;
  thermalResidualW: number | null;
  reason: string;
}

export interface QuantitativeEnergyLedger {
  schemaVersion: '1.0.0';
  caseId: string;
  wallTreatmentMode: WallTreatmentMode;
  mechanical: MechanicalEnergyLedger;
  tke?: TkeEnergyLedger;
  thermal: ThermalEnergyLedger;
  qualificationAccepted: boolean;
  ledgerIntegrityHash: string;
}

export interface EnergyLedgerValidationResult {
  valid: boolean;
  violations: string[];
}

export class IndependentEnergyLedgerAuditor {
  /**
   * Computes a quantitative energy ledger directly from raw mesh + solved flow fields.
   * Does NOT call ConservationEnforcementEngine.
   */
  public static computeLedger(
    caseId: string,
    mesh: FvmMesh3D,
    fluid: FluidProperties3D,
    solution: CfdSolution3D,
    options?: {
      wallTreatmentMode?: WallTreatmentMode;
      inletK?: number;
      betaStar?: number;
      isSteadyState?: boolean;
      volumetricSourcesW?: number;
      volumetricSinksW?: number;
      storageRateW?: number;
    }
  ): QuantitativeEnergyLedger {
    const rho = fluid.densityKgM3;
    const mu = fluid.viscosityPaS;
    const u = solution.velocity.u;
    const v = solution.velocity.v;
    const w = solution.velocity.w;
    const p = solution.pressure;
    const kArr = solution.turbulence?.k;
    const omegaArr = solution.turbulence?.omega;
    const nutArr = solution.turbulence?.nut;
    const prodArr = solution.turbulence?.production;
    const betaStar = options?.betaStar ?? 0.09;
    const isSteadyState = options?.isSteadyState ?? true;
    const volumetricSourcesW = options?.volumetricSourcesW ?? 0.0;
    const volumetricSinksW = options?.volumetricSinksW ?? 0.0;
    const storageRateW = options?.storageRateW ?? 0.0;

    const wallTreatmentMode: WallTreatmentMode =
      options?.wallTreatmentMode ??
      solution.convergenceAudit?.wallTreatmentEvidence?.effectiveWallMode ??
      (solution.flowRegime === 'LAMINAR' ? 'LAMINAR' : 'LOG_LAW_WALL_FUNCTIONS');

    const numCells = mesh.cells.length;
    const hasTurbulence = Boolean(kArr && omegaArr && kArr.length === numCells && omegaArr.length === numCells);
    const effMu = new Float64Array(numCells);
    for (let c = 0; c < numCells; c++) {
      const nut = nutArr && Number.isFinite(nutArr[c]) ? Math.max(0, nutArr[c]) : 0;
      effMu[c] = mu + nut;
    }

    // Track wall-adjacent cells for interior vs wall-cell TKE production split
    const isWallCell = new Uint8Array(numCells);
    for (const face of mesh.faces) {
      if (face.neighborCellId === -1 && isWallBoundaryType(face.boundaryType)) {
        isWallCell[face.ownerCellId] = 1;
      }
    }

    let inletKineticEnergyW = 0.0;
    let outletKineticEnergyW = 0.0;
    let inletPressureWorkCellCenterW = 0.0;
    let inletPressureWorkExtrapolatedW = 0.0;
    let outletPressureWorkW = 0.0;
    let wallShearPowerTotalW = 0.0;
    let wallShearPowerMolecularW = 0.0;
    let wallShearPowerSubgridW = 0.0;
    let movingWallPowerInputW = 0.0;
    let interiorMolecularDissipationW = 0.0;
    let interiorTurbulentDissipationUnweightedW = 0.0;
    let interiorTurbulentDissipationDistanceWeightedW = 0.0;

    let tkeInletConvW = 0.0;
    let tkeOutletConvW = 0.0;
    let tkeInletDiffW = 0.0;
    let tkeWallDiffW = 0.0;
    const sigmaKWall = 0.85;

    for (const face of mesh.faces) {
      const owner = face.ownerCellId;
      const nb = face.neighborCellId;
      const oc = mesh.cells[owner].centroid;
      const nx = face.normal.x;
      const ny = face.normal.y;
      const nz = face.normal.z;
      const area = face.area;

      if (nb !== -1) {
        // Internal face viscous dissipation (disclose unweighted 0.5 vs distance-weighted effMu)
        const nc = mesh.cells[nb].centroid;
        const dPN = Math.max(computeNormalWallDistance(oc, nc, face.normal), 1e-6);
        const du = u[nb] - u[owner];
        const dv = v[nb] - v[owner];
        const dw = w[nb] - w[owner];
        const duSq = du * du + dv * dv + dw * dw;
        const muFaceUnweighted = 0.5 * (effMu[owner] + effMu[nb]);

        const dO = Math.hypot(face.centroid.x - oc.x, face.centroid.y - oc.y, face.centroid.z - oc.z);
        const dN = Math.hypot(nc.x - face.centroid.x, nc.y - face.centroid.y, nc.z - face.centroid.z);
        const wO = dO + dN > 1e-12 ? dN / (dO + dN) : 0.5;
        const muFaceWeighted = wO * effMu[owner] + (1.0 - wO) * effMu[nb];

        const geomFactor = area / dPN;
        const dMol = mu * geomFactor * duSq;
        const dEffUnweighted = muFaceUnweighted * geomFactor * duSq;
        const dEffWeighted = muFaceWeighted * geomFactor * duSq;

        interiorMolecularDissipationW += dMol;
        interiorTurbulentDissipationUnweightedW += Math.max(0.0, dEffUnweighted - dMol);
        interiorTurbulentDissipationDistanceWeightedW += Math.max(0.0, dEffWeighted - dMol);
      } else if (face.boundaryType === 'INLET') {
        const ux = face.u_bc ?? u[owner];
        const uy = face.v_bc ?? v[owner];
        const uz = face.w_bc ?? w[owner];
        const vn = ux * nx + uy * ny + uz * nz;
        // Outward face normal points out of domain, so inflow has vn < 0
        const mdotIn = Math.abs(rho * vn * area);
        const speedSq = ux * ux + uy * uy + uz * uz;
        inletKineticEnergyW += mdotIn * 0.5 * speedSq;

        const pCell = face.p_bc !== undefined ? face.p_bc : p[owner];
        inletPressureWorkCellCenterW += -pCell * vn * area;

        // Linear boundary pressure extrapolation along x using nearest interior neighbor
        let pExtrap = pCell;
        if (face.p_bc === undefined) {
          let bestNb = -1;
          let bestDist = Infinity;
          for (const nbId of mesh.cells[owner].neighborCellIds) {
            const nc = mesh.cells[nbId].centroid;
            const dDot = (nc.x - oc.x) * nx + (nc.y - oc.y) * ny + (nc.z - oc.z) * nz;
            if (dDot < -1e-9 && Math.abs(dDot) < bestDist) {
              bestDist = Math.abs(dDot);
              bestNb = nbId;
            }
          }
          if (bestNb !== -1) {
            const nc = mesh.cells[bestNb].centroid;
            const dFace = Math.abs((face.centroid.x - oc.x) * nx + (face.centroid.y - oc.y) * ny + (face.centroid.z - oc.z) * nz);
            const dPN = Math.max(Math.abs((nc.x - oc.x) * nx + (nc.y - oc.y) * ny + (nc.z - oc.z) * nz), 1e-12);
            pExtrap = p[owner] + (p[owner] - p[bestNb]) * (dFace / dPN);
          }
        }
        inletPressureWorkExtrapolatedW += -pExtrap * vn * area;

        if (hasTurbulence && kArr) {
          const kIn = options?.inletK !== undefined ? options.inletK : kArr[owner];
          tkeInletConvW += mdotIn * Math.max(0.0, kIn);
          if (options?.inletK !== undefined) {
            const dBc = Math.max(computeNormalWallDistance(oc, face.centroid, face.normal), 1e-6);
            const gammaK = mu + sigmaKWall * Math.max(0.0, effMu[owner] - mu);
            tkeInletDiffW += (gammaK * area / dBc) * (kIn - Math.max(0.0, kArr[owner]));
          }
        }
      } else if (face.boundaryType === 'OUTLET') {
        const ux = u[owner];
        const uy = v[owner];
        const uz = w[owner];
        const vn = ux * nx + uy * ny + uz * nz;
        const mdotOut = Math.abs(rho * vn * area);
        const speedSq = ux * ux + uy * uy + uz * uz;
        outletKineticEnergyW += mdotOut * 0.5 * speedSq;

        const pOut = face.p_bc !== undefined ? face.p_bc : p[owner];
        outletPressureWorkW += -pOut * vn * area;

        if (hasTurbulence && kArr) {
          tkeOutletConvW += mdotOut * Math.max(0.0, kArr[owner]);
        }
      } else if (isWallBoundaryType(face.boundaryType)) {
        const evalWall = evaluateUnifiedWallFace(
          face,
          oc,
          u[owner],
          v[owner],
          w[owner],
          rho,
          mu,
          wallTreatmentMode
        );
        const wallPower = evalWall.tauWallPa * evalWall.uTanMag * area;
        if (Number.isFinite(wallPower) && wallPower >= 0) {
          const molFrac = evalWall.muWallPaS > 1e-12 ? Math.min(1.0, mu / evalWall.muWallPaS) : 1.0;
          const pMol = wallPower * molFrac;
          wallShearPowerTotalW += wallPower;
          wallShearPowerMolecularW += pMol;
          wallShearPowerSubgridW += Math.max(0.0, wallPower - pMol);
        }
        // Moving-wall boundary shaft/shear power input into the fluid:
        // W_wall = F_{wall -> fluid} . U_wall (zero for stationary no-slip walls).
        const uWall = face.u_bc ?? 0.0;
        const vWall = face.v_bc ?? 0.0;
        const wWall = face.w_bc ?? 0.0;
        const mwPower =
          evalWall.forceOnFluidN.x * uWall +
          evalWall.forceOnFluidN.y * vWall +
          evalWall.forceOnFluidN.z * wWall;
        if (Number.isFinite(mwPower)) {
          movingWallPowerInputW += mwPower;
        }
        if (hasTurbulence && kArr && wallTreatmentMode === 'WALL_RESOLVED_LOW_RE') {
          tkeWallDiffW += (mu * area / Math.max(evalWall.dWall, 1e-6)) * (0.0 - Math.max(0.0, kArr[owner]));
        }
      }
    }

    const netKineticEnergyFluxW = inletKineticEnergyW - outletKineticEnergyW;
    const netPressureWorkCellCenterW = inletPressureWorkCellCenterW + outletPressureWorkW;
    const netPressureWorkExtrapolatedW = inletPressureWorkExtrapolatedW + outletPressureWorkW;
    const totalEffectiveDissipationCellCenterW =
      interiorMolecularDissipationW + interiorTurbulentDissipationUnweightedW + wallShearPowerTotalW;

    const mechanicalResidualW =
      netKineticEnergyFluxW +
      netPressureWorkCellCenterW +
      movingWallPowerInputW +
      volumetricSourcesW -
      volumetricSinksW -
      totalEffectiveDissipationCellCenterW -
      storageRateW;
    const mechanicalAbsImbalanceW = Math.abs(mechanicalResidualW);
    const mechanicalRefScaleW = Math.max(
      inletKineticEnergyW,
      outletKineticEnergyW,
      Math.abs(netPressureWorkCellCenterW),
      Math.abs(movingWallPowerInputW),
      Math.abs(totalEffectiveDissipationCellCenterW),
      Math.abs(volumetricSourcesW),
      Math.abs(volumetricSinksW),
      Math.abs(storageRateW),
      1e-6
    );
    const mechanicalRelativeError = mechanicalAbsImbalanceW / mechanicalRefScaleW;

    const mechanicalResidualExtrapolatedPW =
      netKineticEnergyFluxW +
      netPressureWorkExtrapolatedW +
      movingWallPowerInputW +
      volumetricSourcesW -
      volumetricSinksW -
      totalEffectiveDissipationCellCenterW -
      storageRateW;
    const mechanicalRefScaleExtrapW = Math.max(
      inletKineticEnergyW,
      outletKineticEnergyW,
      Math.abs(netPressureWorkExtrapolatedW),
      Math.abs(movingWallPowerInputW),
      Math.abs(totalEffectiveDissipationCellCenterW),
      1e-6
    );
    const mechanicalRelativeErrorExtrapolatedP =
      Math.abs(mechanicalResidualExtrapolatedPW) / mechanicalRefScaleExtrapW;

    let tkeLedger: TkeEnergyLedger | undefined;
    if (hasTurbulence && kArr && omegaArr) {
      let productionInteriorW = 0.0;
      let productionWallCellsW = 0.0;
      let dissipationW = 0.0;
      for (let c = 0; c < numCells; c++) {
        const vol = mesh.cells[c].volume;
        const kc = Math.max(0.0, kArr[c]);
        const omc = Math.max(0.0, omegaArr[c]);
        dissipationW += rho * betaStar * kc * omc * vol;
        const pk = prodArr && prodArr[c] !== undefined && Number.isFinite(prodArr[c]) ? Math.max(0.0, prodArr[c]) : 0.0;
        if (isWallCell[c]) productionWallCellsW += pk * vol;
        else productionInteriorW += pk * vol;
      }
      const productionTotalW = productionInteriorW + productionWallCellsW;
      const netConvectionW = tkeInletConvW - tkeOutletConvW;
      const tkeResidualW = netConvectionW + tkeInletDiffW + productionTotalW - dissipationW + tkeWallDiffW;
      const tkeRefScaleW = Math.max(
        Math.abs(netConvectionW),
        productionTotalW,
        dissipationW,
        Math.abs(tkeWallDiffW),
        1e-9
      );
      const tkeRelativeError = Math.abs(tkeResidualW) / tkeRefScaleW;

      const totalMolPlusWallMolW = interiorMolecularDissipationW + wallShearPowerMolecularW;
      const totalEnergyWithTkeResidualW =
        netKineticEnergyFluxW +
        netConvectionW +
        netPressureWorkCellCenterW +
        movingWallPowerInputW +
        volumetricSourcesW -
        volumetricSinksW -
        totalMolPlusWallMolW -
        dissipationW -
        storageRateW;
      const totalEnergyWithTkeRefScaleW = Math.max(
        inletKineticEnergyW + tkeInletConvW,
        outletKineticEnergyW + tkeOutletConvW,
        Math.abs(netPressureWorkCellCenterW),
        Math.abs(movingWallPowerInputW),
        Math.abs(totalMolPlusWallMolW + dissipationW),
        1e-6
      );
      const totalEnergyWithTkeRelativeError =
        Math.abs(totalEnergyWithTkeResidualW) / totalEnergyWithTkeRefScaleW;

      tkeLedger = {
        inletConvectionW: tkeInletConvW,
        outletConvectionW: tkeOutletConvW,
        netConvectionW,
        inletDiffusiveFluxW: tkeInletDiffW,
        wallDiffusiveFluxW: tkeWallDiffW,
        productionInteriorW,
        productionWallCellsW,
        productionTotalW,
        dissipationW,
        tkeResidualW,
        tkeRefScaleW,
        tkeRelativeError,
        totalEnergyWithTkeResidualW,
        totalEnergyWithTkeRefScaleW,
        totalEnergyWithTkeRelativeError
      };
    }

    const thermal: ThermalEnergyLedger = {
      thermalEquationCoupled: false,
      thermalStatus: 'UNPROVEN',
      wallHeatTransferW: null,
      enthalpyInletW: null,
      enthalpyOutletW: null,
      thermalResidualW: null,
      reason:
        'Fvm3DNavierStokesSolver solves steady-state isothermal incompressible flow without temperature/enthalpy/buoyancy PDE; EnergyEquationAdapter.assemble() is an empty stub and EnergyEquationSolver.ts is uncoupled.'
    };

    const mechanical: MechanicalEnergyLedger = {
      inletKineticEnergyW,
      outletKineticEnergyW,
      netKineticEnergyFluxW,
      inletPressureWorkCellCenterW,
      inletPressureWorkExtrapolatedW,
      outletPressureWorkW,
      netPressureWorkCellCenterW,
      netPressureWorkExtrapolatedW,
      wallShearPowerTotalW,
      wallShearPowerMolecularW,
      wallShearPowerSubgridW,
      movingWallPowerInputW,
      interiorMolecularDissipationW,
      interiorTurbulentDissipationUnweightedW,
      interiorTurbulentDissipationDistanceWeightedW,
      totalEffectiveDissipationCellCenterW,
      volumetricSourcesW,
      volumetricSinksW,
      storageRateW,
      isSteadyState,
      mechanicalResidualW,
      mechanicalAbsImbalanceW,
      mechanicalRefScaleW,
      mechanicalRelativeError,
      mechanicalResidualExtrapolatedPW,
      mechanicalRelativeErrorExtrapolatedP
    };

    const payload = JSON.stringify({
      schemaVersion: '1.0.0',
      caseId,
      wallTreatmentMode,
      mechanical,
      ...(tkeLedger ? { tke: tkeLedger } : {}),
      thermal,
      qualificationAccepted: false
    });

    return {
      schemaVersion: '1.0.0',
      caseId,
      wallTreatmentMode,
      mechanical,
      ...(tkeLedger ? { tke: tkeLedger } : {}),
      thermal,
      qualificationAccepted: false,
      ledgerIntegrityHash: HashUtility.sha256(payload)
    };
  }

  /**
   * Fail-closed validator rejecting incomplete, non-finite, inconsistent,
   * or fabricated energy ledgers.
   */
  public static validateEnergyLedger(
    ledger: Partial<QuantitativeEnergyLedger> | null | undefined,
    options?: {
      requireThermalClosure?: boolean;
      maxMechanicalRelativeError?: number;
      verifyIntegrityHash?: boolean;
    }
  ): EnergyLedgerValidationResult {
    const violations: string[] = [];
    if (!ledger || typeof ledger !== 'object') {
      return { valid: false, violations: ['ENERGY_LEDGER_MISSING'] };
    }
    if (!ledger.mechanical || typeof ledger.mechanical !== 'object') {
      return { valid: false, violations: ['MECHANICAL_LEDGER_MISSING'] };
    }
    if (!ledger.thermal || typeof ledger.thermal !== 'object') {
      return { valid: false, violations: ['THERMAL_LEDGER_MISSING'] };
    }

    const m = ledger.mechanical as Partial<MechanicalEnergyLedger>;
    const requiredNumeric: (keyof MechanicalEnergyLedger)[] = [
      'inletKineticEnergyW',
      'outletKineticEnergyW',
      'netKineticEnergyFluxW',
      'inletPressureWorkCellCenterW',
      'outletPressureWorkW',
      'netPressureWorkCellCenterW',
      'wallShearPowerTotalW',
      'movingWallPowerInputW',
      'interiorMolecularDissipationW',
      'interiorTurbulentDissipationUnweightedW',
      'totalEffectiveDissipationCellCenterW',
      'volumetricSourcesW',
      'volumetricSinksW',
      'storageRateW',
      'mechanicalResidualW',
      'mechanicalAbsImbalanceW',
      'mechanicalRefScaleW',
      'mechanicalRelativeError'
    ];

    for (const key of requiredNumeric) {
      const val = m[key];
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        violations.push(`MISSING_OR_NON_FINITE_FIELD:${key}`);
      }
    }

    if (violations.length === 0) {
      if ((m.mechanicalRefScaleW as number) <= 0) {
        violations.push('INVALID_NON_POSITIVE_REFERENCE_SCALE');
      }
      const recomputedNetKe = (m.inletKineticEnergyW as number) - (m.outletKineticEnergyW as number);
      const recomputedNetPw = (m.inletPressureWorkCellCenterW as number) + (m.outletPressureWorkW as number);
      const recomputedDiss =
        (m.interiorMolecularDissipationW as number) +
        (m.interiorTurbulentDissipationUnweightedW as number) +
        (m.wallShearPowerTotalW as number);
      const recomputedResidual =
        recomputedNetKe +
        recomputedNetPw +
        (m.movingWallPowerInputW as number) +
        (m.volumetricSourcesW as number) -
        (m.volumetricSinksW as number) -
        recomputedDiss -
        (m.storageRateW as number);

      const scale = Math.max(m.mechanicalRefScaleW as number, 1e-6);
      if (Math.abs(recomputedNetKe - (m.netKineticEnergyFluxW as number)) > 1e-9 * scale) {
        violations.push('NET_KE_FLUX_COMPONENT_MISMATCH');
      }
      if (Math.abs(recomputedNetPw - (m.netPressureWorkCellCenterW as number)) > 1e-9 * scale) {
        violations.push('NET_PRESSURE_WORK_COMPONENT_MISMATCH');
      }
      if (Math.abs(recomputedDiss - (m.totalEffectiveDissipationCellCenterW as number)) > 1e-9 * scale) {
        violations.push('DISSIPATION_SUM_COMPONENT_MISMATCH');
      }
      if (Math.abs(recomputedResidual - (m.mechanicalResidualW as number)) > 1e-9 * scale) {
        violations.push('MECHANICAL_RESIDUAL_COMPONENT_MISMATCH');
      }
      if (Math.abs(Math.abs(recomputedResidual) - (m.mechanicalAbsImbalanceW as number)) > 1e-9 * scale) {
        violations.push('MECHANICAL_ABS_IMBALANCE_MISMATCH');
      }
      const recomputedRelErr = Math.abs(recomputedResidual) / (m.mechanicalRefScaleW as number);
      if (Math.abs(recomputedRelErr - (m.mechanicalRelativeError as number)) > 1e-9) {
        violations.push('MECHANICAL_RELATIVE_ERROR_MISMATCH');
      }
      if (
        options?.maxMechanicalRelativeError !== undefined &&
        (m.mechanicalRelativeError as number) > options.maxMechanicalRelativeError
      ) {
        violations.push(
          `MECHANICAL_CLOSURE_ERROR_EXCEEDS_THRESHOLD:${(m.mechanicalRelativeError as number).toExponential(3)}>${options.maxMechanicalRelativeError.toExponential(3)}`
        );
      }
    }

    const t = ledger.thermal as Partial<ThermalEnergyLedger>;
    if (t.thermalEquationCoupled === false && t.thermalStatus === 'VERIFIED') {
      violations.push('FABRICATED_THERMAL_VERIFIED_WITHOUT_COUPLED_EQUATION');
    }
    if (options?.requireThermalClosure && (!t.thermalEquationCoupled || t.thermalStatus !== 'VERIFIED')) {
      violations.push('THERMAL_ENERGY_CLOSURE_REQUIRED_BUT_UNPROVEN');
    }
    if (
      ledger.qualificationAccepted === true &&
      options?.requireThermalClosure &&
      (!t.thermalEquationCoupled || t.thermalStatus !== 'VERIFIED')
    ) {
      violations.push('QUALIFICATION_ACCEPTED_WITH_UNPROVEN_THERMAL_ENERGY');
    }

    if (options?.verifyIntegrityHash) {
      if (!ledger.ledgerIntegrityHash || ledger.ledgerIntegrityHash.length !== 64) {
        violations.push('MISSING_OR_INVALID_LEDGER_INTEGRITY_HASH');
      } else {
        const expected = HashUtility.sha256(
          JSON.stringify({
            schemaVersion: ledger.schemaVersion,
            caseId: ledger.caseId,
            wallTreatmentMode: ledger.wallTreatmentMode,
            mechanical: ledger.mechanical,
            ...(ledger.tke ? { tke: ledger.tke } : {}),
            thermal: ledger.thermal,
            qualificationAccepted: ledger.qualificationAccepted
          })
        );
        if (expected !== ledger.ledgerIntegrityHash) {
          violations.push('LEDGER_INTEGRITY_HASH_TAMPERED');
        }
      }
    }

    return {
      valid: violations.length === 0,
      violations
    };
  }
}
