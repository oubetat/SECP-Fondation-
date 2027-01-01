/**
 * SECP CFD — M042-D Post-Remediation Convergence & Physical Consistency Runner
 *
 * Strictly read-only against production solver equations (ZERO solver edits).
 * Persists full residual & force iteration histories, upper/lower surface
 * distributions (y+, Cf, Cp, gamma, gammaEff, reThetaT, mut/mu), exact y+
 * quantiles, convergence-window diagnostics, and traceable Ladson NASA TM-4074
 * band comparisons under m042d_evidence/cases/.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { initializeAuthorityHandshake } from '../../src/engine/simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../src/engine/cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../src/engine/crossdomain/DomainBindingTestUtility';
import { runIndependentForceAudit } from '../../src/engine/cfd3d/diagnostics/IndependentForceAudit';
import { evaluateUnifiedWallFace } from '../../src/engine/cfd3d/solvers/rans/UnifiedWallShear';
import { summarizeLadsonBandAtAlpha, NASA_TMR_LADSON_TM4074_FORCE_FILE } from '../../src/engine/benchmark/cfd/NasaTmrLadsonForceReferenceData';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'm042d_evidence', 'cases');
fs.mkdirSync(OUT_DIR, { recursive: true });

const RHO = 1.225;
const MU = 2.041666666666667e-7; // Re = rho * U * c / mu = 6.0e6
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
  geometryVariant: 'CLASSIC_OPEN_TE' | 'NASA_TMR_REVISED_SHARP_TE';
  teGap?: number;
  turbulenceScheme: 'SST_K_OMEGA' | 'GAMMA_RETHETA_SST';
  wallTreatment: 'AUTOMATIC_ALL_YPLUS' | 'WALL_RESOLVED_LOW_RE' | 'LOG_LAW_WALL_FUNCTIONS';
  upwindScheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND';
  maxIterations: number;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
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
    geometryVariant: spec.geometryVariant,
    ...(spec.teGap !== undefined ? { trailingEdgeGapFraction: spec.teGap } : {})
  });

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
        ? { gammaInlet: 1.0, inletTurbulenceIntensityPct: 0.052 }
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

  const surfacePoints: any[] = [];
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
    surfacePoints.push({
      side: face.centroid.y >= 0 ? 'upper' : 'lower',
      xOverC: Number(xOverC.toFixed(5)),
      cp: Number((sol.pressure[c] / QINF).toFixed(5)),
      cf: Number((ws.tauWallPa / QINF).toFixed(6)),
      uTang: Number(uTang.toFixed(5)),
      yPlus: Number(ws.yPlus.toFixed(4)),
      mutOverMu: Number((turb.nut[c] / MU).toFixed(5)),
      gamma: turb.gamma ? Number(turb.gamma[c].toFixed(5)) : null,
      gammaEff: turb.gammaEff ? Number(turb.gammaEff[c].toFixed(5)) : null,
      reThetaT: turb.reThetaT ? Number(turb.reThetaT[c].toFixed(2)) : null
    });
  }
  const upper = surfacePoints.filter((s) => s.side === 'upper').sort((a, b) => a.xOverC - b.xOverC);
  const lower = surfacePoints.filter((s) => s.side === 'lower').sort((a, b) => a.xOverC - b.xOverC);

  const allYPlus = surfacePoints.map((s) => s.yPlus).sort((a, b) => a - b);
  const yPlusQuantiles = {
    count: allYPlus.length,
    min: Number(quantile(allYPlus, 0).toFixed(4)),
    p10: Number(quantile(allYPlus, 0.1).toFixed(4)),
    median: Number(quantile(allYPlus, 0.5).toFixed(4)),
    mean: Number((allYPlus.reduce((a, b) => a + b, 0) / Math.max(allYPlus.length, 1)).toFixed(4)),
    areaWeightedMean: Number(audit.yPlus.areaWeightedMean.toFixed(4)),
    p90: Number(quantile(allYPlus, 0.9).toFixed(4)),
    p95: Number(quantile(allYPlus, 0.95).toFixed(4)),
    max: Number(quantile(allYPlus, 1).toFixed(4)),
    fracLt1: Number((allYPlus.filter((y) => y < 1.0).length / Math.max(allYPlus.length, 1)).toFixed(4)),
    fracLt5: Number((allYPlus.filter((y) => y < 5.0).length / Math.max(allYPlus.length, 1)).toFixed(4)),
    fracGt5: Number((allYPlus.filter((y) => y >= 5.0).length / Math.max(allYPlus.length, 1)).toFixed(4)),
    upperMean: Number(audit.yPlus.upperMean.toFixed(4)),
    lowerMean: Number(audit.yPlus.lowerMean.toFixed(4)),
    leadingEdgeMean: Number(audit.yPlus.leadingEdgeMean.toFixed(4)),
    trailingEdgeMean: Number(audit.yPlus.trailingEdgeMean.toFixed(4)),
    wallDistanceMin: audit.yPlus.wallDistanceMin,
    wallDistanceMax: audit.yPlus.wallDistanceMax,
    wallDistanceMean: audit.yPlus.wallDistanceMean
  };

  const revU = upper.filter((s) => s.uTang < 0 && s.xOverC > 0.05 && s.xOverC < 0.99);

  // Full iteration history
  const history = sol.iterationHistory.map((h) => ({
    iter: h.iteration,
    cont: h.continuityResidual,
    momLinf: h.momentumLinf ?? null,
    kRes: h.kResidual ?? null,
    omegaRes: h.omegaResidual ?? null,
    kPdeRes: h.kPdeResidual ?? null,
    omegaPdeRes: h.omegaPdeResidual ?? null,
    gammaRes: h.gammaResidual ?? null,
    reThetaTRes: h.reThetaTResidual ?? null,
    gammaPdeRes: h.gammaPdeResidual ?? null,
    reThetaTPdeRes: h.reThetaTPdeResidual ?? null,
    cl: h.cl ?? null,
    cd: h.cd ?? null,
    pCorr: h.pressureCorrection ?? null,
    vCorr: h.velocityCorrection ?? null
  }));

  // Tail-window stability diagnostics (last 50 iterations or 20% of run)
  const winLen = Math.max(10, Math.min(50, Math.floor(history.length * 0.2)));
  const tail = history.slice(-winLen);
  const tailCd = tail.map((h) => h.cd).filter((v): v is number => v !== null && Number.isFinite(v));
  const tailCl = tail.map((h) => h.cl).filter((v): v is number => v !== null && Number.isFinite(v));
  const cdMean = tailCd.length ? tailCd.reduce((a, b) => a + b, 0) / tailCd.length : null;
  const cdStd = cdMean !== null && tailCd.length ? Math.sqrt(tailCd.reduce((a, b) => a + (b - cdMean) ** 2, 0) / tailCd.length) : null;
  const cdMin = tailCd.length ? Math.min(...tailCd) : null;
  const cdMax = tailCd.length ? Math.max(...tailCd) : null;
  const cdRange = cdMin !== null && cdMax !== null ? cdMax - cdMin : null;
  const cdDriftStartEnd = tailCd.length >= 2 ? tailCd[tailCd.length - 1] - tailCd[0] : null;
  const clRange = tailCl.length ? Math.max(...tailCl) - Math.min(...tailCl) : null;

  // Check checkpoints at 50, 100, 150, 200, 250, 300, 400
  const checkpoints = [50, 100, 150, 200, 250, 300, 400]
    .map((it) => history.find((h) => h.iter === it))
    .filter(Boolean);

  const last = history[history.length - 1];
  const ladson = summarizeLadsonBandAtAlpha(spec.aoa, 0.25);

  const out = {
    id: spec.id,
    wallTimeMs: Date.now() - t0,
    config: spec,
    meshMetrics: {
      totalCells: mesh.cells.length,
      requestedGrowthRate: spec.growthRate,
      maxSkewness: Number(mesh.quality.maxSkewness.toFixed(5)),
      maxNonOrthogonalityDeg: Number(mesh.quality.maxNonOrthogonalityDeg.toFixed(4)),
      maxAspectRatio: Number(mesh.quality.maxAspectRatio.toFixed(2)),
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
    ladsonReference: {
      datasetId: NASA_TMR_LADSON_TM4074_FORCE_FILE.datasetId,
      rawFileSha256: NASA_TMR_LADSON_TM4074_FORCE_FILE.rawFileSha256,
      transitionCondition: NASA_TMR_LADSON_TM4074_FORCE_FILE.transitionCondition,
      band: ladson,
      deltaCdCountsVsMean: ladson.cdMean !== null ? Number(((audit.coefficients.cdTotal - ladson.cdMean) * 1e4).toFixed(2)) : null,
      relCdErrorPctVsMean: ladson.cdMean !== null ? Number((((audit.coefficients.cdTotal - ladson.cdMean) / ladson.cdMean) * 100).toFixed(2)) : null,
      deltaClVsMean: ladson.clMean !== null ? Number((audit.coefficients.clTotal - ladson.clMean).toFixed(5)) : null
    },
    convergence: {
      terminationReason: sol.convergenceAudit.terminationReason,
      iterationsRun: history.length,
      finalResiduals: last,
      windowLength: winLen,
      tailCdMean: cdMean,
      tailCdStd: cdStd,
      tailCdMin: cdMin,
      tailCdMax: cdMax,
      tailCdRangeCounts: cdRange !== null ? Number((cdRange * 1e4).toFixed(2)) : null,
      tailCdDriftCounts: cdDriftStartEnd !== null ? Number((cdDriftStartEnd * 1e4).toFixed(2)) : null,
      tailClRange: clRange,
      forceStableUnder1Count: cdRange !== null ? cdRange < 1e-4 : false,
      turbulenceConvergedUnder5e3:
        (last.kRes ?? Infinity) < 5e-3 &&
        (last.omegaRes ?? Infinity) < 5e-3 &&
        (spec.turbulenceScheme !== 'GAMMA_RETHETA_SST' ||
          ((last.gammaRes ?? Infinity) < 5e-3 && (last.reThetaTRes ?? Infinity) < 5e-3))
    },
    checkpoints,
    yPlusDistribution: yPlusQuantiles,
    upperSummary: {
      count: upper.length,
      meanMutOverMu: Number((upper.reduce((a, s) => a + s.mutOverMu, 0) / Math.max(upper.length, 1)).toFixed(4)),
      maxMutOverMu: Number(Math.max(...upper.map((s) => s.mutOverMu)).toFixed(4)),
      meanGamma: turb.gamma ? Number((upper.reduce((a, s) => a + (s.gamma ?? 0), 0) / Math.max(upper.length, 1)).toFixed(4)) : null,
      meanGammaEff: turb.gammaEff ? Number((upper.reduce((a, s) => a + (s.gammaEff ?? 0), 0) / Math.max(upper.length, 1)).toFixed(4)) : null,
      meanReThetaT: turb.reThetaT ? Number((upper.reduce((a, s) => a + (s.reThetaT ?? 0), 0) / Math.max(upper.length, 1)).toFixed(1)) : null,
      meanCf: Number((upper.reduce((a, s) => a + s.cf, 0) / Math.max(upper.length, 1)).toFixed(6)),
      cpMin: Number(Math.min(...upper.map((s) => s.cp)).toFixed(4)),
      cpMax: Number(Math.max(...upper.map((s) => s.cp)).toFixed(4))
    },
    reversalUpperCount: revU.length,
    reversalUpperRange: revU.length > 0 ? [revU[0].xOverC, revU[revU.length - 1].xOverC] : null,
    gammaReThetatEvidence: turb.gammaReThetatEvidence ?? null,
    upperSurface: upper,
    lowerSurface: lower,
    iterationHistory: history
  };

  fs.writeFileSync(path.join(OUT_DIR, `${spec.id}.json`), JSON.stringify(out, null, 2) + '\n');
  console.log(
    JSON.stringify({
      id: out.id,
      ms: out.wallTimeMs,
      iters: out.convergence.iterationsRun,
      reason: out.convergence.terminationReason,
      CL: +out.forces.CL.toFixed(5),
      CD: +out.forces.CD.toFixed(5),
      CDp: +out.forces.CDp.toFixed(5),
      CDf: +out.forces.CDf.toFixed(5),
      teBase: +out.forces.cdTeBasePressure.toFixed(5),
      tailCdRngCts: out.convergence.tailCdRangeCounts,
      yP_med: yPlusQuantiles.median,
      yP_max: yPlusQuantiles.max,
      fracLt1: yPlusQuantiles.fracLt1,
      revU: out.reversalUpperRange,
      gU: out.upperSummary.meanGamma,
      mutU: out.upperSummary.meanMutOverMu,
      kRes: last.kRes !== null ? +last.kRes.toFixed(4) : null,
      omRes: last.omegaRes !== null ? +last.omegaRes.toFixed(4) : null,
      gRes: last.gammaRes !== null ? +last.gammaRes.toFixed(4) : null,
      rRes: last.reThetaTRes !== null ? +last.reThetaTRes.toFixed(4) : null
    })
  );
}

const mode = process.argv[2] ?? 'aoa0';
const SHARP = { geometryVariant: 'NASA_TMR_REVISED_SHARP_TE' as const, teGap: 2.5e-4 };
const CLASSIC = { geometryVariant: 'CLASSIC_OPEN_TE' as const };

const CASES: Record<string, RunSpec> = {
  sst0: { id: 'd_aoa0_sst_nx40_it400', nx: 40, ny: 55, h1: 5e-5, growthRate: 1.22, aoa: 0, ...SHARP, turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 400 },
  grt0: { id: 'd_aoa0_grt_nx40_it400', nx: 40, ny: 55, h1: 5e-5, growthRate: 1.22, aoa: 0, ...SHARP, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 400 },
  sst4: { id: 'd_aoa4_sst_nx40_it300', nx: 40, ny: 55, h1: 5e-5, growthRate: 1.22, aoa: 4.06, ...SHARP, turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 300 },
  grt4: { id: 'd_aoa4_grt_nx40_it300', nx: 40, ny: 55, h1: 5e-5, growthRate: 1.22, aoa: 4.06, ...SHARP, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 300 },
  sst10: { id: 'd_aoa10_sst_nx40_it300', nx: 40, ny: 55, h1: 5e-5, growthRate: 1.22, aoa: 10.12, ...SHARP, turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 300 },
  grt10: { id: 'd_aoa10_grt_nx40_it300', nx: 40, ny: 55, h1: 5e-5, growthRate: 1.22, aoa: 10.12, ...SHARP, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 300 },
  c30: { id: 'd_mesh_sharp_c30_it300', nx: 30, ny: 54, h1: 5e-5, growthRate: 1.22, aoa: 0, ...SHARP, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 300 },
  m40: { id: 'd_mesh_sharp_m40_it250', nx: 40, ny: 72, h1: 5e-5, growthRate: 1.16, aoa: 0, ...SHARP, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 250 },
  f54: { id: 'd_mesh_sharp_f54_it150', nx: 54, ny: 96, h1: 5e-5, growthRate: 1.12, aoa: 0, ...SHARP, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 150 },
  y1: { id: 'd_aoa0_grt_sharp_m40_y1_it250', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 0, ...SHARP, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'WALL_RESOLVED_LOW_RE', upwindScheme: 'LINEAR_UPWIND', maxIterations: 250 },
  classic0: { id: 'd_aoa0_grt_classic_nx40_it400', nx: 40, ny: 55, h1: 5e-5, growthRate: 1.22, aoa: 0, ...CLASSIC, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 400 }
};

if (!CASES[mode]) {
  throw new Error(`Unknown mode "${mode}". Valid: ${Object.keys(CASES).join(', ')}`);
}
execSpec(CASES[mode]);
