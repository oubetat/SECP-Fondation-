/**
 * SECP CFD — M042-F Matched AoA = 10.12° & Transition Diagnostic Runner
 *
 * Reproduces matched SST_K_OMEGA vs GAMMA_RETHETA_SST runs with identical
 * mesh topology, discretization (LINEAR_UPWIND), wall treatment (AUTOMATIC_ALL_YPLUS),
 * turbulence BCs (Re=6e6, Tu=0.052%, mu_t/mu=0.009), and full diagnostics
 * including exact Gauss-Green grad_U, dU/ds, and iterative LM09 lambda_theta.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { initializeAuthorityHandshake } from '../../src/engine/simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../src/engine/cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../src/engine/crossdomain/DomainBindingTestUtility';
import { runIndependentForceAudit } from '../../src/engine/cfd3d/diagnostics/IndependentForceAudit';
import {
  evaluateUnifiedWallFace,
  getWallFaceVelocityForGradient,
  isWallBoundaryType
} from '../../src/engine/cfd3d/solvers/rans/UnifiedWallShear';
import {
  clamp,
  computeLocalTuPercent,
  computeReThetaTEq,
  evaluateLocalTransition
} from '../../src/engine/cfd3d/solvers/rans/GammaReThetatCorrelations';
import { GAMMA_RETHETA_CONSTANTS } from '../../src/engine/cfd3d/solvers/rans/GammaReThetatConstants';
import { summarizeLadsonBandAtAlpha } from '../../src/engine/benchmark/cfd/NasaTmrLadsonForceReferenceData';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'm042f_evidence', process.env.M42F_SUBDIR ?? 'cases_baseline');
fs.mkdirSync(OUT_DIR, { recursive: true });

const RHO = 1.225;
const MU = 2.041666666666667e-7;
const UINF = 1.0;
const QINF = 0.5 * RHO * UINF * UINF;
const CHORD = 1.0;
const SPAN = 0.2;
const REF_AREA = CHORD * SPAN;

interface RunSpec {
  id: string;
  nx: number;
  ny: number;
  h1: number;
  growthRate: number;
  aoa: number;
  turbulenceScheme: 'SST_K_OMEGA' | 'GAMMA_RETHETA_SST';
  wallTreatment: 'AUTOMATIC_ALL_YPLUS' | 'WALL_RESOLVED_LOW_RE';
  upwindScheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND';
  maxIterations: number;
  lambdaThetaMode?: 'NONE' | 'LM09_EQ14';
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function solveLambdaThetaLM09(
  rho: number,
  mu: number,
  k: number,
  speed: number,
  dUds: number
): { lambdaTheta: number; reThetaTEq: number; tuPercent: number; iterations: number } {
  const safeU = Math.max(speed, 1e-6);
  const tuPercent = computeLocalTuPercent(k, safeU, GAMMA_RETHETA_CONSTANTS);
  const nu = mu / Math.max(rho, 1e-12);
  let lambda = 0.0;
  let reTheta = computeReThetaTEq(tuPercent, 0.0, GAMMA_RETHETA_CONSTANTS);
  let iters = 0;
  for (let it = 0; it < 12; it++) {
    iters++;
    reTheta = computeReThetaTEq(tuPercent, lambda, GAMMA_RETHETA_CONSTANTS);
    const thetaT = (reTheta * nu) / safeU;
    const rawLambda = ((thetaT * thetaT) / Math.max(nu, 1e-15)) * dUds;
    const nextLambda = clamp(
      rawLambda,
      -GAMMA_RETHETA_CONSTANTS.lambdaThetaBound,
      GAMMA_RETHETA_CONSTANTS.lambdaThetaBound
    );
    if (Math.abs(nextLambda - lambda) < 1e-6) {
      lambda = nextLambda;
      reTheta = computeReThetaTEq(tuPercent, lambda, GAMMA_RETHETA_CONSTANTS);
      break;
    }
    lambda = 0.5 * lambda + 0.5 * nextLambda;
  }
  return { lambdaTheta: lambda, reThetaTEq: reTheta, tuPercent, iterations: iters };
}

function computeGaussGreenGradU(
  mesh: any,
  u: readonly number[],
  v: readonly number[],
  w: readonly number[],
  wallMode: 'AUTOMATIC_ALL_YPLUS' | 'WALL_RESOLVED_LOW_RE',
  uInflowVec: { x: number; y: number; z: number }
): [[number, number, number], [number, number, number], [number, number, number]][] {
  const numCells = mesh.cells.length;
  const gradU: [[number, number, number], [number, number, number], [number, number, number]][] = new Array(numCells);
  for (let c = 0; c < numCells; c++) {
    let dudx = 0, dudy = 0, dudz = 0;
    let dvdx = 0, dvdy = 0, dvdz = 0;
    let dwdx = 0, dwdy = 0, dwdz = 0;
    const cell = mesh.cells[c];
    for (const faceId of cell.faceIds) {
      const face = mesh.faces[faceId];
      const isOwner = face.ownerCellId === c;
      const nb = isOwner ? face.neighborCellId : face.ownerCellId;
      const sign = isOwner ? 1.0 : -1.0;
      let u_f: number, v_f: number, w_f: number;
      if (nb !== -1) {
        const cO = mesh.cells[face.ownerCellId].centroid;
        const cN = mesh.cells[face.neighborCellId].centroid;
        const dOf = Math.hypot(face.centroid.x - cO.x, face.centroid.y - cO.y, face.centroid.z - cO.z);
        const dNf = Math.hypot(cN.x - face.centroid.x, cN.y - face.centroid.y, cN.z - face.centroid.z);
        const wO = (dOf + dNf) > 1e-12 ? dNf / (dOf + dNf) : 0.5;
        const wC = isOwner ? wO : 1.0 - wO;
        const wNb = 1.0 - wC;
        u_f = wC * u[c] + wNb * u[nb];
        v_f = wC * v[c] + wNb * v[nb];
        w_f = wC * w[c] + wNb * w[nb];
      } else if (isWallBoundaryType(face.boundaryType)) {
        const vf = getWallFaceVelocityForGradient(face, cell.centroid, u[c], v[c], w[c], RHO, MU, wallMode);
        u_f = vf.x; v_f = vf.y; w_f = vf.z;
      } else if (face.boundaryType === 'FARFIELD' || face.boundaryType === 'INLET') {
        const ux = face.u_bc ?? uInflowVec.x;
        const uy = face.v_bc ?? uInflowVec.y;
        const uz = face.w_bc ?? uInflowVec.z;
        const dot = ux * face.normal.x + uy * face.normal.y + uz * face.normal.z;
        if (dot > 1e-9) {
          u_f = u[c]; v_f = v[c]; w_f = w[c];
        } else {
          u_f = ux; v_f = uy; w_f = uz;
        }
      } else {
        u_f = u[c]; v_f = v[c]; w_f = w[c];
      }
      dudx += sign * u_f * face.normal.x * face.area;
      dudy += sign * u_f * face.normal.y * face.area;
      dudz += sign * u_f * face.normal.z * face.area;
      dvdx += sign * v_f * face.normal.x * face.area;
      dvdy += sign * v_f * face.normal.y * face.area;
      dvdz += sign * v_f * face.normal.z * face.area;
      dwdx += sign * w_f * face.normal.x * face.area;
      dwdy += sign * w_f * face.normal.y * face.area;
      dwdz += sign * w_f * face.normal.z * face.area;
    }
    const vol = Math.max(cell.volume, 1e-12);
    gradU[c] = [
      [dudx / vol, dudy / vol, dudz / vol],
      [dvdx / vol, dvdy / vol, dvdz / vol],
      [dwdx / vol, dwdy / vol, dwdz / vol]
    ];
  }
  return gradU;
}

function computeTensorMeasures(g: [[number, number, number], [number, number, number], [number, number, number]], uVec: [number, number, number]) {
  const s00 = g[0][0], s11 = g[1][1], s22 = g[2][2];
  const s01 = 0.5 * (g[0][1] + g[1][0]);
  const s02 = 0.5 * (g[0][2] + g[2][0]);
  const s12 = 0.5 * (g[1][2] + g[2][1]);
  const S = Math.sqrt(Math.max(2.0 * (s00 * s00 + s11 * s11 + s22 * s22 + 2.0 * (s01 * s01 + s02 * s02 + s12 * s12)), 0.0));
  const w01 = 0.5 * (g[0][1] - g[1][0]);
  const w02 = 0.5 * (g[0][2] - g[2][0]);
  const w12 = 0.5 * (g[1][2] - g[2][1]);
  const Omega = Math.sqrt(Math.max(2.0 * (2.0 * (w01 * w01 + w02 * w02 + w12 * w12)), 0.0));
  const U2 = Math.max(uVec[0] * uVec[0] + uVec[1] * uVec[1] + uVec[2] * uVec[2], 1e-12);
  let num = 0.0;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      num += uVec[i] * uVec[j] * g[j][i];
    }
  }
  const dUds = num / U2;
  return { S, Omega, dUds };
}

function execSpec(spec: RunSpec) {
  const t0 = Date.now();
  const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: CHORD,
    span: SPAN,
    farFieldRadius: 10,
    numSurfacePoints: spec.nx,
    numNormalLayers: spec.ny,
    numSpanwiseLayers: 1,
    firstCellHeight: spec.h1,
    growthRate: spec.growthRate,
    freestreamSpeedMS: UINF,
    angleOfAttackDeg: spec.aoa,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: 1.5,
    cornerMiterOffset: true,
    geometryVariant: 'NASA_TMR_REVISED_SHARP_TE',
    trailingEdgeGapFraction: 2.5e-4
  });

  const rad = (spec.aoa * Math.PI) / 180;
  const uInflowVec = { x: UINF * Math.cos(rad), y: UINF * Math.sin(rad), z: 0.0 };

  const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });
  const sol = Fvm3DNavierStokesSolver.solve(
    binding,
    {
      turbulenceScheme: spec.turbulenceScheme,
      useTurbulenceModel: true,
      wallTreatment: spec.wallTreatment,
      upwindScheme: spec.upwindScheme,
      consistentMomentumWallGradients: true,
      sstWallProductionConsistency: false,
      ...(spec.turbulenceScheme === 'GAMMA_RETHETA_SST'
        ? {
            gammaInlet: 1.0,
            inletTurbulenceIntensityPct: 0.052,
            ...(spec.lambdaThetaMode ? { lambdaThetaMode: spec.lambdaThetaMode } : {})
          }
        : {}),
      momentumTol: 5e-4,
      continuityTol: 1e-5,
      turbulenceOuterTol: 5e-3,
      maxIterations: spec.maxIterations,
      strictSteadyConvergence: true,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2
    } as any,
    { wallTurbulenceIntensity: 0.052, inletEddyViscosityRatio: 0.009 } as any,
    REF_AREA,
    UINF
  );

  const audit = runIndependentForceAudit({
    mesh,
    pressure: sol.pressure,
    u: sol.velocity.u,
    v: sol.velocity.v,
    w: sol.velocity.w,
    rho: RHO,
    mu: MU,
    uInf: UINF,
    aoaDeg: spec.aoa,
    chord: CHORD,
    referenceAreaM2: REF_AREA,
    wallMode: spec.wallTreatment
  });

  const wallFaces = mesh.faces.filter(
    (f) => f.neighborCellId === -1 && (f.boundaryType === 'WALL' || f.boundaryType === 'WALL_NO_SLIP')
  );
  const minWallX = Math.min(...wallFaces.map((f) => f.centroid.x));
  const turb = sol.turbulence!;

  const wallCentroids = wallFaces.map((f) => f.centroid);
  const cellWallDist = mesh.cells.map((c) => {
    let md = Infinity;
    for (const wc of wallCentroids) {
      const d = Math.hypot(c.centroid.x - wc.x, c.centroid.y - wc.y, c.centroid.z - wc.z);
      if (d < md) md = d;
    }
    return md;
  });

  const gradU = computeGaussGreenGradU(mesh, sol.velocity.u, sol.velocity.v, sol.velocity.w, spec.wallTreatment, uInflowVec);
  const cellNeighbors: number[][] = Array.from({ length: mesh.cells.length }, () => []);
  for (const f of mesh.faces) {
    if (f.neighborCellId >= 0) {
      cellNeighbors[f.ownerCellId].push(f.neighborCellId);
      cellNeighbors[f.neighborCellId].push(f.ownerCellId);
    }
  }

  const upper: any[] = [];
  const lower: any[] = [];
  for (const face of wallFaces) {
    const c = face.ownerCellId;
    const cell = mesh.cells[c];
    const ws = evaluateUnifiedWallFace(
      face,
      cell.centroid,
      sol.velocity.u[c],
      sol.velocity.v[c],
      sol.velocity.w[c],
      RHO,
      MU,
      spec.wallTreatment
    );
    const xOverC = (face.centroid.x - minWallX) / CHORD;
    const uTang = sol.velocity.u[c] * (-face.normal.y) + sol.velocity.v[c] * face.normal.x;
    const uVec: [number, number, number] = [sol.velocity.u[c], sol.velocity.v[c], sol.velocity.w[c]];
    const spd = Math.hypot(uVec[0], uVec[1], uVec[2]);
    const tm = computeTensorMeasures(gradU[c], uVec);
    const lm = solveLambdaThetaLM09(RHO, MU, turb.k[c], spd, tm.dUds);
    const reThetaTEqZero = computeReThetaTEq(lm.tuPercent, 0.0, GAMMA_RETHETA_CONSTANTS);
    const loc =
      turb.gamma && turb.reThetaT
        ? evaluateLocalTransition({
            rho: RHO,
            mu: MU,
            k: turb.k[c],
            omega: turb.omega[c],
            gamma: turb.gamma[c],
            reThetaT: turb.reThetaT[c],
            strainRate: tm.S,
            vorticity: tm.Omega,
            speed: spd,
            wallDist: cellWallDist[c],
            lambdaTheta: spec.lambdaThetaMode === 'LM09_EQ14' ? lm.lambdaTheta : 0.0
          })
        : null;
    const row = {
      xOverC: +xOverC.toFixed(5),
      cp: +(sol.pressure[c] / QINF).toFixed(5),
      cf: +(ws.tauWallPa / QINF).toFixed(6),
      uTang: +uTang.toFixed(5),
      yPlus: +ws.yPlus.toFixed(4),
      dWall: +ws.dWall.toExponential(3),
      wallDistEuclid: +cellWallDist[c].toExponential(3),
      S: +tm.S.toFixed(1),
      Omega: +tm.Omega.toFixed(1),
      dUds: +tm.dUds.toFixed(3),
      lambdaThetaLM09: +lm.lambdaTheta.toFixed(5),
      tuPct: +lm.tuPercent.toFixed(5),
      reThetaTEq0: +reThetaTEqZero.toFixed(1),
      reThetaTEqLM09: +lm.reThetaTEq.toFixed(1),
      k: +turb.k[c].toExponential(3),
      omega: +turb.omega[c].toExponential(3),
      mutOverMu: +(turb.nut[c] / MU).toFixed(5),
      f1: turb.sstF1 ? +turb.sstF1[c].toFixed(4) : null,
      gamma: turb.gamma ? +turb.gamma[c].toFixed(5) : null,
      gammaEff: turb.gammaEff ? +turb.gammaEff[c].toFixed(5) : null,
      reThetaT: turb.reThetaT ? +turb.reThetaT[c].toFixed(2) : null,
      reV: loc ? +loc.reV.toFixed(2) : null,
      rT: loc ? +loc.rT.toFixed(4) : null,
      fOnset: loc ? +loc.fOnset.toFixed(4) : null,
      fThetaT: loc ? +loc.fThetaT.toFixed(4) : null,
      fTurb: loc ? +loc.fTurb.toFixed(4) : null,
      f3: loc ? +loc.f3.toFixed(4) : null,
      gammaSep: loc ? +loc.gammaSep.toFixed(4) : null
    };
    if (face.centroid.y >= 0) upper.push(row);
    else lower.push(row);
  }
  upper.sort((a, b) => a.xOverC - b.xOverC);
  lower.sort((a, b) => a.xOverC - b.xOverC);

  const radialProfiles: Record<string, any[]> = {};
  for (const targetX of [0.02, 0.05, 0.15, 0.25, 0.5, 0.75]) {
    let bestFace = wallFaces[0];
    let bestDist = Infinity;
    for (const f of wallFaces) {
      if (f.centroid.y < 0) continue;
      const xc = (f.centroid.x - minWallX) / CHORD;
      const d = Math.abs(xc - targetX);
      if (d < bestDist) {
        bestDist = d;
        bestFace = f;
      }
    }
    const nxOut = -bestFace.normal.x;
    const nyOut = -bestFace.normal.y;
    const stack: any[] = [];
    const visited = new Set<number>();
    let cur = bestFace.ownerCellId;
    for (let j = 0; j < 26; j++) {
      if (cur < 0 || visited.has(cur)) break;
      visited.add(cur);
      const cell = mesh.cells[cur];
      const uVec: [number, number, number] = [sol.velocity.u[cur], sol.velocity.v[cur], sol.velocity.w[cur]];
      const spd = Math.hypot(uVec[0], uVec[1], uVec[2]);
      const tm = computeTensorMeasures(gradU[cur], uVec);
      const lm = solveLambdaThetaLM09(RHO, MU, turb.k[cur], spd, tm.dUds);
      const y = cellWallDist[cur];
      const loc =
        turb.gamma && turb.reThetaT
          ? evaluateLocalTransition({
              rho: RHO,
              mu: MU,
              k: turb.k[cur],
              omega: turb.omega[cur],
              gamma: turb.gamma[cur],
              reThetaT: turb.reThetaT[cur],
              strainRate: tm.S,
              vorticity: tm.Omega,
              speed: spd,
              wallDist: y,
              lambdaTheta: spec.lambdaThetaMode === 'LM09_EQ14' ? lm.lambdaTheta : 0.0
            })
          : null;
      stack.push({
        j,
        cellId: cur,
        x: +cell.centroid.x.toFixed(5),
        yDist: +y.toExponential(3),
        speed: +spd.toFixed(4),
        uTan: +(uVec[0] * (-bestFace.normal.y) + uVec[1] * bestFace.normal.x).toFixed(4),
        S: +tm.S.toFixed(1),
        Omega: +tm.Omega.toFixed(1),
        dUds: +tm.dUds.toFixed(3),
        lambdaThetaLM09: +lm.lambdaTheta.toFixed(5),
        tuPct: +lm.tuPercent.toFixed(5),
        reThetaTEq0: +computeReThetaTEq(lm.tuPercent, 0.0, GAMMA_RETHETA_CONSTANTS).toFixed(1),
        reThetaTEqLM09: +lm.reThetaTEq.toFixed(1),
        k: +turb.k[cur].toExponential(3),
        omega: +turb.omega[cur].toExponential(3),
        mutOverMu: +(turb.nut[cur] / MU).toFixed(4),
        rT: +((RHO * turb.k[cur]) / (MU * Math.max(turb.omega[cur], 1e-10))).toFixed(4),
        f1: turb.sstF1 ? +turb.sstF1[cur].toFixed(4) : null,
        gamma: turb.gamma ? +turb.gamma[cur].toFixed(4) : null,
        gammaEff: turb.gammaEff ? +turb.gammaEff[cur].toFixed(4) : null,
        reThetaT: turb.reThetaT ? +turb.reThetaT[cur].toFixed(1) : null,
        reV: loc ? +loc.reV.toFixed(1) : null,
        reThetaC: loc ? +loc.reThetaC.toFixed(1) : null,
        fOnset: loc ? +loc.fOnset.toFixed(4) : null,
        fThetaT: loc ? +loc.fThetaT.toFixed(4) : null,
        fTurb: loc ? +loc.fTurb.toFixed(4) : null,
        f3: loc ? +loc.f3.toFixed(4) : null,
        gammaSep: loc ? +loc.gammaSep.toFixed(4) : null
      });
      let next = -1;
      let bestScore = -Infinity;
      for (const nb of cellNeighbors[cur]) {
        if (visited.has(nb)) continue;
        const dx = mesh.cells[nb].centroid.x - cell.centroid.x;
        const dy = mesh.cells[nb].centroid.y - cell.centroid.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 1e-12) continue;
        const align = (dx * nxOut + dy * nyOut) / dist;
        if (align > 0.5 && cellWallDist[nb] > y * 0.99 && align > bestScore) {
          bestScore = align;
          next = nb;
        }
      }
      cur = next;
    }
    radialProfiles[`x_${targetX.toFixed(2)}`] = stack;
  }

  let maxMutRatio = 0,
    meanMutRatio = 0,
    maxMutY = 0,
    maxMutX = 0;
  let minK = Infinity,
    maxK = -Infinity,
    minOm = Infinity,
    maxOm = -Infinity;
  let minG = Infinity,
    maxG = -Infinity,
    minR = Infinity,
    maxR = -Infinity;
  for (let c = 0; c < mesh.cells.length; c++) {
    const mr = turb.nut[c] / MU;
    meanMutRatio += mr;
    if (mr > maxMutRatio) {
      maxMutRatio = mr;
      maxMutY = cellWallDist[c];
      maxMutX = mesh.cells[c].centroid.x;
    }
    if (turb.k[c] < minK) minK = turb.k[c];
    if (turb.k[c] > maxK) maxK = turb.k[c];
    if (turb.omega[c] < minOm) minOm = turb.omega[c];
    if (turb.omega[c] > maxOm) maxOm = turb.omega[c];
    if (turb.gamma) {
      if (turb.gamma[c] < minG) minG = turb.gamma[c];
      if (turb.gamma[c] > maxG) maxG = turb.gamma[c];
    }
    if (turb.reThetaT) {
      if (turb.reThetaT[c] < minR) minR = turb.reThetaT[c];
      if (turb.reThetaT[c] > maxR) maxR = turb.reThetaT[c];
    }
  }
  meanMutRatio /= mesh.cells.length;

  const allYPlus = [...upper, ...lower].map((s) => s.yPlus).sort((a, b) => a - b);
  const revU = upper.filter((s) => s.uTang < 0 && s.xOverC > 0.01 && s.xOverC < 0.99);
  const history = sol.iterationHistory.map((h) => ({
    iter: h.iteration,
    cont: h.continuityResidual,
    momLinf: h.momentumLinf ?? null,
    kRes: h.kResidual ?? null,
    omegaRes: h.omegaResidual ?? null,
    gammaRes: h.gammaResidual ?? null,
    reThetaTRes: h.reThetaTResidual ?? null,
    gammaPdeRes: h.gammaPdeResidual ?? null,
    reThetaTPdeRes: h.reThetaTPdeResidual ?? null,
    cl: h.cl ?? null,
    cd: h.cd ?? null
  }));
  const tail = history.slice(-Math.max(10, Math.min(20, Math.floor(history.length * 0.2))));
  const tailCd = tail.map((h) => h.cd).filter((v): v is number => v !== null && Number.isFinite(v));
  const tailCl = tail.map((h) => h.cl).filter((v): v is number => v !== null && Number.isFinite(v));
  const tailCdRangeCts = tailCd.length ? +((Math.max(...tailCd) - Math.min(...tailCd)) * 1e4).toFixed(2) : null;
  const tailClRange = tailCl.length ? +(Math.max(...tailCl) - Math.min(...tailCl)).toFixed(5) : null;
  const last = history[history.length - 1];
  const ladson = summarizeLadsonBandAtAlpha(spec.aoa, 0.25);

  const out = {
    id: spec.id,
    wallTimeMs: Date.now() - t0,
    config: spec,
    meshMetrics: {
      totalCells: mesh.cells.length,
      maxSkewness: +mesh.quality.maxSkewness.toFixed(5),
      maxNonOrthogonalityDeg: +mesh.quality.maxNonOrthogonalityDeg.toFixed(3),
      maxAspectRatio: +mesh.quality.maxAspectRatio.toFixed(1),
      warnings: report.warnings
    },
    forces: {
      CL: audit.coefficients.clTotal,
      CD: audit.coefficients.cdTotal,
      CDp: audit.coefficients.cdPressure,
      CDf: audit.coefficients.cdViscous,
      cdTeBasePressure: audit.coefficients.cdTeBasePressure,
      cdNonBasePressure: audit.coefficients.cdNonBasePressure,
      surfaceClosureNormOverArea: audit.surfaceClosureNormOverArea
    },
    ladsonRef: ladson,
    ladsonDeltaCts: ladson.cdMean !== null ? +((audit.coefficients.cdTotal - ladson.cdMean) * 1e4).toFixed(2) : null,
    ladsonRelPct: ladson.cdMean !== null ? +(((audit.coefficients.cdTotal - ladson.cdMean) / ladson.cdMean) * 100).toFixed(2) : null,
    domainStats: {
      maxMutOverMu: +maxMutRatio.toFixed(3),
      maxMutOverMuAtX: +maxMutX.toFixed(4),
      maxMutOverMuAtY: +maxMutY.toExponential(3),
      meanMutOverMu: +meanMutRatio.toFixed(4),
      minK: +minK.toExponential(3),
      maxK: +maxK.toExponential(3),
      minOmega: +minOm.toExponential(3),
      maxOmega: +maxOm.toExponential(3),
      minGamma: turb.gamma ? +minG.toFixed(5) : null,
      maxGamma: turb.gamma ? +maxG.toFixed(5) : null,
      minReThetaT: turb.reThetaT ? +minR.toFixed(1) : null,
      maxReThetaT: turb.reThetaT ? +maxR.toFixed(1) : null
    },
    yPlusDistribution: {
      min: +quantile(allYPlus, 0).toFixed(4),
      p10: +quantile(allYPlus, 0.1).toFixed(4),
      median: +quantile(allYPlus, 0.5).toFixed(4),
      mean: +(allYPlus.reduce((a, b) => a + b, 0) / Math.max(allYPlus.length, 1)).toFixed(4),
      p95: +quantile(allYPlus, 0.95).toFixed(4),
      max: +quantile(allYPlus, 1).toFixed(4),
      fracLt1: +(allYPlus.filter((y) => y < 1).length / Math.max(allYPlus.length, 1)).toFixed(4)
    },
    upperSummary: {
      meanMutOverMu: +(upper.reduce((a, s) => a + s.mutOverMu, 0) / Math.max(upper.length, 1)).toFixed(4),
      maxMutOverMu: +Math.max(...upper.map((s) => s.mutOverMu)).toFixed(4),
      meanGamma: turb.gamma ? +(upper.reduce((a, s) => a + (s.gamma ?? 0), 0) / Math.max(upper.length, 1)).toFixed(4) : null,
      meanGammaEff: turb.gammaEff ? +(upper.reduce((a, s) => a + (s.gammaEff ?? 0), 0) / Math.max(upper.length, 1)).toFixed(4) : null,
      meanReThetaT: turb.reThetaT ? +(upper.reduce((a, s) => a + (s.reThetaT ?? 0), 0) / Math.max(upper.length, 1)).toFixed(1) : null,
      minLambdaThetaLM09: +Math.min(...upper.map((s) => s.lambdaThetaLM09)).toFixed(5),
      maxLambdaThetaLM09: +Math.max(...upper.map((s) => s.lambdaThetaLM09)).toFixed(5)
    },
    reversalUpperCount: revU.length,
    reversalUpperRange: revU.length ? [revU[0].xOverC, revU[revU.length - 1].xOverC] : null,
    convergence: {
      terminationReason: sol.convergenceAudit.terminationReason,
      iterationsRun: history.length,
      forceStabilityPassed: sol.convergenceAudit.forceStabilityPassed ?? false,
      tailCdRangeCts,
      tailClRange,
      finalResiduals: last
    },
    checkpoints: [20, 50, 100, 150, 200, 250, 300, 400, 500].map((it) => history.find((h) => h.iter === it)).filter(Boolean),
    gammaReThetatEvidence: turb.gammaReThetatEvidence ?? null,
    radialProfiles,
    upperSurface: upper,
    lowerSurface: lower,
    iterationHistory: history
  };

  fs.writeFileSync(path.join(OUT_DIR, `${spec.id}.json`), JSON.stringify(out, null, 2) + '\n');
  console.log(
    JSON.stringify({
      id: out.id,
      ms: out.wallTimeMs,
      term: out.convergence.terminationReason,
      iters: out.convergence.iterationsRun,
      fStab: out.convergence.forceStabilityPassed,
      CL: +out.forces.CL.toFixed(5),
      CD: +out.forces.CD.toFixed(5),
      CDp: +out.forces.CDp.toFixed(5),
      CDf: +out.forces.CDf.toFixed(5),
      tailCdCts: tailCdRangeCts,
      tailCl: tailClRange,
      yP_med: out.yPlusDistribution.median,
      gU: out.upperSummary.meanGamma,
      geU: out.upperSummary.meanGammaEff,
      mutU: out.upperSummary.meanMutOverMu,
      mutDomMax: out.domainStats.maxMutOverMu,
      revU: out.reversalUpperRange,
      cont: last.cont !== null ? +last.cont.toExponential(2) : null,
      mom: last.momLinf !== null ? +last.momLinf.toExponential(2) : null,
      kRes: last.kRes !== null ? +last.kRes.toFixed(4) : null,
      omRes: last.omegaRes !== null ? +last.omegaRes.toFixed(4) : null,
      gRes: last.gammaRes !== null ? +last.gammaRes.toFixed(4) : null,
      rRes: last.reThetaTRes !== null ? +last.reThetaTRes.toFixed(4) : null
    })
  );
}

const mode = process.argv[2] ?? 'aoa10_sst_h5e5';
const CASES: Record<string, RunSpec> = {
  aoa10_sst_h5e5: { id: 'f_aoa10_sst_auto_h5e5', nx: 40, ny: 55, h1: 5e-5, growthRate: 1.22, aoa: 10.12, turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 300 },
  aoa10_grt_h5e5: { id: 'f_aoa10_grt_auto_h5e5', nx: 40, ny: 55, h1: 5e-5, growthRate: 1.22, aoa: 10.12, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 300 },
  aoa10_sst_h5e6: { id: 'f_aoa10_sst_auto_h5e6', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 10.12, turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 300 },
  aoa10_grt_h5e6: { id: 'f_aoa10_grt_auto_h5e6', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 10.12, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 300 },
  aoa10_grt_h5e5_it500: { id: 'f_aoa10_grt_auto_h5e5_it500', nx: 40, ny: 55, h1: 5e-5, growthRate: 1.22, aoa: 10.12, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 500 },
  aoa10_grt_h5e6_it500: { id: 'f_aoa10_grt_auto_h5e6_it500', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 10.12, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 500 },
  aoa0_grt_h5e5: { id: 'f_aoa0_grt_auto_h5e5', nx: 40, ny: 72, h1: 5e-5, growthRate: 1.16, aoa: 0, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 250 },
  aoa0_grt_h5e6_it400: { id: 'f_aoa0_grt_auto_h5e6_it400', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 0, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 400 },
  aoa4_sst_h5e5: { id: 'f_aoa4_sst_auto_h5e5', nx: 40, ny: 72, h1: 5e-5, growthRate: 1.16, aoa: 4.06, turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 300 },
  aoa4_grt_h5e5: { id: 'f_aoa4_grt_auto_h5e5', nx: 40, ny: 72, h1: 5e-5, growthRate: 1.16, aoa: 4.06, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 300 }
};

if (!CASES[mode]) throw new Error(`Unknown mode "${mode}"`);
execSpec(CASES[mode]);
