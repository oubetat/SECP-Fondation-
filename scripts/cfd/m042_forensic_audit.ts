/**
 * SECP Industrial OS v2 — Phase 4 CFD (Mission M042 Forensic Verification)
 * Extracts full surface & near-wall field distributions (gamma, gammaEff, reThetaT,
 * mu_t/mu, Cf, Cp, y+, Re_v, R_T, F_onset, gamma_sep, F_theta_t, u_t) to diagnose:
 *   1. Premature separation at AoA = 10.12°
 *   2. Anomalous sharp-TE nx = 60 CD = 0.006392
 *   3. Matched-mesh wall-treatment sensitivity
 *   4. Mesh refinement trend (nx = 28, 40, 60)
 *
 * Usage:
 *   npx tsx scripts/cfd/m042_forensic_audit.ts <mode>
 *   Modes: aoa10 | sharp60 | wall_sens | mesh_conv | summarize
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { initializeAuthorityHandshake } from '../../src/engine/simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../src/engine/cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../src/engine/crossdomain/DomainBindingTestUtility';
import { runIndependentForceAudit } from '../../src/engine/cfd3d/diagnostics/IndependentForceAudit';
import { evaluateUnifiedWallFace } from '../../src/engine/cfd3d/solvers/rans/UnifiedWallShear';
import { evaluateLocalTransition } from '../../src/engine/cfd3d/solvers/rans/GammaReThetatCorrelations';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'm042_evidence', 'forensic');
fs.mkdirSync(OUT_DIR, { recursive: true });

const RHO = 1.225;
const MU = 2.041666666666667e-7;
const UINF = 1.0;
const QINF = 0.5 * RHO * UINF * UINF;
const CHORD = 1.0;
const SPAN = 0.2;
const REF_AREA = CHORD * SPAN;

interface ProbeCfg {
  id: string;
  nx: number;
  ny: number;
  h1: number;
  aoa: number;
  geometryVariant: 'CLASSIC_OPEN_TE' | 'NASA_TMR_REVISED_SHARP_TE';
  teGap?: number;
  turbulenceScheme: 'SST_K_OMEGA' | 'GAMMA_RETHETA_SST';
  wallTreatment: 'AUTOMATIC_ALL_YPLUS' | 'WALL_RESOLVED_LOW_RE' | 'LOG_LAW_WALL_FUNCTIONS';
  upwindScheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND';
  gammaInlet?: number;
  maxIterations: number;
}

function runProbe(cfg: ProbeCfg) {
  const t0 = Date.now();
  const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: CHORD,
    span: SPAN,
    farFieldRadius: 10,
    numSurfacePoints: cfg.nx,
    numNormalLayers: cfg.ny,
    numSpanwiseLayers: 1,
    firstCellHeight: cfg.h1,
    growthRate: 1.22,
    freestreamSpeedMS: UINF,
    angleOfAttackDeg: cfg.aoa,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: 1.5,
    cornerMiterOffset: true,
    geometryVariant: cfg.geometryVariant,
    ...(cfg.teGap !== undefined ? { trailingEdgeGapFraction: cfg.teGap } : {})
  });

  const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });
  const sol = Fvm3DNavierStokesSolver.solve(
    binding,
    {
      turbulenceScheme: cfg.turbulenceScheme,
      useTurbulenceModel: true,
      wallTreatment: cfg.wallTreatment,
      upwindScheme: cfg.upwindScheme,
      consistentMomentumWallGradients: true,
      sstWallProductionConsistency: false,
      ...(cfg.gammaInlet !== undefined ? { gammaInlet: cfg.gammaInlet } : {}),
      inletTurbulenceIntensityPct: 0.052,
      momentumTol: 5e-4,
      continuityTol: 1e-5,
      turbulenceOuterTol: 5e-3,
      maxIterations: cfg.maxIterations,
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
    aoaDeg: cfg.aoa,
    chord: CHORD,
    referenceAreaM2: REF_AREA,
    wallMode: cfg.wallTreatment
  });

  const minWallX = Math.min(...mesh.faces.filter((f) => f.neighborCellId === -1 && (f.boundaryType === 'WALL' || f.boundaryType === 'WALL_NO_SLIP')).map((f) => f.centroid.x));

  // Extract wall-adjacent surface samples
  const wallSamples: any[] = [];
  let maxMutOverMuAll = 0;
  let minMutOverMuAll = Infinity;
  let minGammaAll = Infinity;
  let maxGammaAll = -Infinity;
  let minGammaEffAll = Infinity;
  let maxGammaEffAll = -Infinity;
  let minReThetaTAll = Infinity;
  let maxReThetaTAll = -Infinity;

  const turb = sol.turbulence!;
  for (let c = 0; c < mesh.cells.length; c++) {
    const ratio = turb.nut[c] / MU;
    if (ratio > maxMutOverMuAll) maxMutOverMuAll = ratio;
    if (ratio < minMutOverMuAll) minMutOverMuAll = ratio;
    if (turb.gamma) {
      if (turb.gamma[c] < minGammaAll) minGammaAll = turb.gamma[c];
      if (turb.gamma[c] > maxGammaAll) maxGammaAll = turb.gamma[c];
    }
    if (turb.gammaEff) {
      if (turb.gammaEff[c] < minGammaEffAll) minGammaEffAll = turb.gammaEff[c];
      if (turb.gammaEff[c] > maxGammaEffAll) maxGammaEffAll = turb.gammaEff[c];
    }
    if (turb.reThetaT) {
      if (turb.reThetaT[c] < minReThetaTAll) minReThetaTAll = turb.reThetaT[c];
      if (turb.reThetaT[c] > maxReThetaTAll) maxReThetaTAll = turb.reThetaT[c];
    }
  }

  for (const face of mesh.faces) {
    if (face.neighborCellId !== -1) continue;
    if (face.boundaryType !== 'WALL' && face.boundaryType !== 'WALL_NO_SLIP') continue;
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
      cfg.wallTreatment
    );
    const xOverC = (face.centroid.x - minWallX) / CHORD;
    const side = face.centroid.y >= 0 ? 'UPPER' : 'LOWER';
    const dWall = Math.hypot(cell.centroid.x - face.centroid.x, cell.centroid.y - face.centroid.y);
    const speed = Math.hypot(sol.velocity.u[c], sol.velocity.v[c], sol.velocity.w[c]);
    const approxS = speed / Math.max(dWall, 1e-8);
    // Approximate tangential velocity relative to +x chord direction
    const tDirX = side === 'UPPER' ? -face.normal.y : face.normal.y;
    const tDirY = side === 'UPPER' ? face.normal.x : -face.normal.x;
    const uTang = sol.velocity.u[c] * tDirX + sol.velocity.v[c] * tDirY;
    const localTrans = turb.gamma && turb.reThetaT && turb.omega
      ? evaluateLocalTransition({
          rho: RHO,
          mu: MU,
          k: turb.k[c],
          omega: turb.omega[c],
          gamma: turb.gamma[c],
          reThetaT: turb.reThetaT[c],
          strainRate: approxS,
          vorticity: approxS,
          speed,
          wallDist: dWall
        })
      : null;

    wallSamples.push({
      side,
      xOverC: Number(xOverC.toFixed(4)),
      cp: Number((sol.pressure[c] / QINF).toFixed(4)),
      cf: Number((ws.tauWallPa / QINF).toFixed(6)),
      uTang: Number(uTang.toFixed(4)),
      yPlus: Number(ws.yPlus.toFixed(3)),
      mutOverMu: Number((turb.nut[c] / MU).toFixed(4)),
      k: Number(turb.k[c].toExponential(3)),
      omega: turb.omega ? Number(turb.omega[c].toExponential(3)) : null,
      gamma: turb.gamma ? Number(turb.gamma[c].toFixed(4)) : null,
      gammaEff: turb.gammaEff ? Number(turb.gammaEff[c].toFixed(4)) : null,
      reThetaT: turb.reThetaT ? Number(turb.reThetaT[c].toFixed(1)) : null,
      reV: localTrans ? Number(localTrans.reV.toFixed(1)) : null,
      rT: localTrans ? Number(localTrans.rT.toFixed(4)) : null,
      fOnset: localTrans ? Number(localTrans.fOnset.toFixed(4)) : null,
      gammaSep: localTrans ? Number(localTrans.gammaSep.toFixed(4)) : null,
      fThetaT: localTrans ? Number(localTrans.fThetaT.toFixed(4)) : null,
      reThetaC: localTrans ? Number(localTrans.reThetaC.toFixed(1)) : null,
      pGammaExp: localTrans ? Number(localTrans.pGammaExplicit.toExponential(3)) : null,
      sLinGamma: localTrans ? Number(localTrans.sLinGamma.toExponential(3)) : null
    });
  }

  const upper = wallSamples.filter((s) => s.side === 'UPPER').sort((a, b) => a.xOverC - b.xOverC);
  const lower = wallSamples.filter((s) => s.side === 'LOWER').sort((a, b) => a.xOverC - b.xOverC);
  const reversalUpper = upper.filter((s) => s.uTang < 0 && s.xOverC > 0.05 && s.xOverC < 0.99);
  const reversalLower = lower.filter((s) => s.uTang < 0 && s.xOverC > 0.05 && s.xOverC < 0.99);

  const summaryOf = (arr: any[]) => ({
    count: arr.length,
    cpMin: Number(Math.min(...arr.map((s) => s.cp)).toFixed(4)),
    cpMax: Number(Math.max(...arr.map((s) => s.cp)).toFixed(4)),
    cfMean: Number((arr.reduce((a, s) => a + s.cf, 0) / Math.max(arr.length, 1)).toFixed(6)),
    cfMax: Number(Math.max(...arr.map((s) => s.cf)).toFixed(6)),
    yPlusMin: Number(Math.min(...arr.map((s) => s.yPlus)).toFixed(3)),
    yPlusMean: Number((arr.reduce((a, s) => a + s.yPlus, 0) / Math.max(arr.length, 1)).toFixed(3)),
    yPlusMax: Number(Math.max(...arr.map((s) => s.yPlus)).toFixed(3)),
    mutOverMuMean: Number((arr.reduce((a, s) => a + s.mutOverMu, 0) / Math.max(arr.length, 1)).toFixed(4)),
    mutOverMuMax: Number(Math.max(...arr.map((s) => s.mutOverMu)).toFixed(4)),
    gammaMean: arr[0]?.gamma !== null ? Number((arr.reduce((a, s) => a + s.gamma, 0) / Math.max(arr.length, 1)).toFixed(4)) : null,
    gammaEffMean: arr[0]?.gammaEff !== null ? Number((arr.reduce((a, s) => a + s.gammaEff, 0) / Math.max(arr.length, 1)).toFixed(4)) : null,
    reThetaTMean: arr[0]?.reThetaT !== null ? Number((arr.reduce((a, s) => a + s.reThetaT, 0) / Math.max(arr.length, 1)).toFixed(1)) : null,
    fOnsetMax: arr[0]?.fOnset !== null ? Number(Math.max(...arr.map((s) => s.fOnset)).toFixed(4)) : null,
    gammaSepMax: arr[0]?.gammaSep !== null ? Number(Math.max(...arr.map((s) => s.gammaSep)).toFixed(4)) : null,
    fThetaTMin: arr[0]?.fThetaT !== null ? Number(Math.min(...arr.map((s) => s.fThetaT)).toFixed(4)) : null,
    reVMax: arr[0]?.reV !== null ? Number(Math.max(...arr.map((s) => s.reV)).toFixed(1)) : null,
    rTMax: arr[0]?.rT !== null ? Number(Math.max(...arr.map((s) => s.rT)).toFixed(4)) : null
  });

  // Sample 10 chordwise stations on UPPER side
  const stations = [0.01, 0.05, 0.1, 0.2, 0.35, 0.5, 0.65, 0.8, 0.9, 0.98];
  const upperStations = stations.map((xc) => {
    let best = upper[0];
    let bestD = Infinity;
    for (const s of upper) {
      const d = Math.abs(s.xOverC - xc);
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  });

  const lastHist = sol.iterationHistory[sol.iterationHistory.length - 1];
  const out = {
    id: cfg.id,
    wallTimeMs: Date.now() - t0,
    config: cfg,
    forces: {
      CL: audit.coefficients.clTotal,
      CD: audit.coefficients.cdTotal,
      CDp: audit.coefficients.cdPressure,
      CDf: audit.coefficients.cdViscous,
      cdTeBasePressure: audit.coefficients.cdTeBasePressure,
      cdNonBasePressure: audit.coefficients.cdNonBasePressure,
      cmQuarterChord: audit.coefficients.cmQuarterChord
    },
    surfaceBreakdown: audit.surfaceBreakdown,
    chordwiseBuckets: audit.chordwiseBuckets,
    fieldBounds: {
      mutOverMuMin: minMutOverMuAll,
      mutOverMuMax: maxMutOverMuAll,
      gammaMin: Number.isFinite(minGammaAll) ? minGammaAll : null,
      gammaMax: Number.isFinite(maxGammaAll) ? maxGammaAll : null,
      gammaEffMin: Number.isFinite(minGammaEffAll) ? minGammaEffAll : null,
      gammaEffMax: Number.isFinite(maxGammaEffAll) ? maxGammaEffAll : null,
      reThetaTMin: Number.isFinite(minReThetaTAll) ? minReThetaTAll : null,
      reThetaTMax: Number.isFinite(maxReThetaTAll) ? maxReThetaTAll : null
    },
    lastResiduals: {
      iter: sol.iterationHistory.length,
      cont: lastHist?.continuityResidual ?? null,
      momLinf: lastHist?.momentumLinf ?? null,
      kRes: lastHist?.kResidual ?? null,
      omegaRes: lastHist?.omegaResidual ?? null,
      gammaRes: lastHist?.gammaResidual ?? null,
      reThetaTRes: lastHist?.reThetaTResidual ?? null
    },
    upperSummary: summaryOf(upper),
    lowerSummary: summaryOf(lower),
    reversalUpperCount: reversalUpper.length,
    reversalUpperRange: reversalUpper.length > 0 ? [reversalUpper[0].xOverC, reversalUpper[reversalUpper.length - 1].xOverC] : null,
    reversalLowerCount: reversalLower.length,
    reversalLowerRange: reversalLower.length > 0 ? [reversalLower[0].xOverC, reversalLower[reversalLower.length - 1].xOverC] : null,
    upperStations
  };

  fs.writeFileSync(path.join(OUT_DIR, `${cfg.id}.json`), JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify({
    id: out.id,
    CL: Number(out.forces.CL.toFixed(5)),
    CD: Number(out.forces.CD.toFixed(5)),
    CDp: Number(out.forces.CDp.toFixed(5)),
    CDf: Number(out.forces.CDf.toFixed(5)),
    teBase: Number(out.forces.cdTeBasePressure.toFixed(5)),
    yPlusU: out.upperSummary.yPlusMean,
    mutU: out.upperSummary.mutOverMuMean,
    mutMax: Number(out.fieldBounds.mutOverMuMax.toFixed(2)),
    gU: out.upperSummary.gammaMean,
    geU: out.upperSummary.gammaEffMean,
    reTU: out.upperSummary.reThetaTMean,
    fOnMax: out.upperSummary.fOnsetMax,
    gSepMax: out.upperSummary.gammaSepMax,
    revU: out.reversalUpperRange
  }));
}

const mode = process.argv[2] ?? 'aoa10';
if (mode === 'aoa10') {
  runProbe({ id: 'f_aoa10_sst_nx40', nx: 40, ny: 55, h1: 5e-5, aoa: 10.12, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 100 });
  runProbe({ id: 'f_aoa10_grt_nx40', nx: 40, ny: 55, h1: 5e-5, aoa: 10.12, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', gammaInlet: 1.0, maxIterations: 100 });
} else if (mode === 'sharp60') {
  runProbe({ id: 'f_aoa0_sst_sharp_nx60', nx: 60, ny: 55, h1: 5e-5, aoa: 0, geometryVariant: 'NASA_TMR_REVISED_SHARP_TE', teGap: 2.5e-4, turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 120 });
  runProbe({ id: 'f_aoa0_grt_sharp_nx60', nx: 60, ny: 55, h1: 5e-5, aoa: 0, geometryVariant: 'NASA_TMR_REVISED_SHARP_TE', teGap: 2.5e-4, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', gammaInlet: 1.0, maxIterations: 120 });
} else if (mode === 'wall_sens') {
  // Matched h1=5e-5 for all 3 wall treatments (pure formulation sensitivity, zero mesh change!)
  runProbe({ id: 'f_wt_same_h5e5_lowre', nx: 28, ny: 50, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'WALL_RESOLVED_LOW_RE', upwindScheme: 'FIRST_ORDER_UPWIND', gammaInlet: 1.0, maxIterations: 60 });
  runProbe({ id: 'f_wt_same_h5e5_auto', nx: 28, ny: 50, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'FIRST_ORDER_UPWIND', gammaInlet: 1.0, maxIterations: 60 });
  runProbe({ id: 'f_wt_same_h5e5_loglaw', nx: 28, ny: 50, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'LOG_LAW_WALL_FUNCTIONS', upwindScheme: 'FIRST_ORDER_UPWIND', gammaInlet: 1.0, maxIterations: 60 });
  // Compare SST on identical mesh & wall treatment
  runProbe({ id: 'f_wt_same_h5e5_sst_auto', nx: 28, ny: 50, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'FIRST_ORDER_UPWIND', maxIterations: 60 });
} else if (mode === 'mesh_conv') {
  // 3-grid classic-TE mesh refinement at identical AoA=0, h1=5e-5, ny=55, 100 iters
  runProbe({ id: 'f_mesh_grt_nx28', nx: 28, ny: 55, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', gammaInlet: 1.0, maxIterations: 100 });
  runProbe({ id: 'f_mesh_grt_nx40', nx: 40, ny: 55, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', gammaInlet: 1.0, maxIterations: 100 });
  runProbe({ id: 'f_mesh_grt_nx60', nx: 60, ny: 55, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', gammaInlet: 1.0, maxIterations: 100 });
} else if (mode === 'aoa0_sst_vs_grt_iters') {
  // Check whether 100 -> 250 iters changes AoA=10.12° / sharp60 stability
  runProbe({ id: 'f_aoa10_grt_nx40_it200', nx: 40, ny: 55, h1: 5e-5, aoa: 10.12, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', gammaInlet: 1.0, maxIterations: 200 });
}
