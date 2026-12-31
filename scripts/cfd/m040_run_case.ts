/**
 * SECP Phase 4 CFD — Mission M040
 * Single-Case Controlled Experiment Runner with Full Iteration History,
 * Surface Distributions, Wake Deficit Profiles & Raw Field Persistence.
 *
 * Usage:
 *   npx tsx scripts/cfd/m040_run_case.ts <caseId>
 *   npx tsx scripts/cfd/m040_run_case.ts list
 *   npx tsx scripts/cfd/m040_run_case.ts summary
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { initializeAuthorityHandshake } from '../../src/engine/simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../src/engine/cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../src/engine/crossdomain/DomainBindingTestUtility';
import { runIndependentForceAudit } from '../../src/engine/cfd3d/diagnostics/IndependentForceAudit';
import { evaluateUnifiedWallFace } from '../../src/engine/cfd3d/solvers/rans/UnifiedWallShear';
import { summarizeLadsonBandAtAlpha } from '../../src/engine/benchmark/cfd/NasaTmrLadsonForceReferenceData';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const CASE_DIR = path.join(ROOT, 'm040_evidence', 'cases');
const RAW_DIR = path.join(ROOT, 'm040_evidence', 'raw');
fs.mkdirSync(CASE_DIR, { recursive: true });
fs.mkdirSync(RAW_DIR, { recursive: true });

const RHO = 1.225;
const MU = 2.041666666666667e-7; // Re = 6e6 for c = 1, U_inf = 1
const UINF = 1.0;
const QINF = 0.5 * RHO * UINF * UINF;
const CHORD = 1.0;
const SPAN = 0.2;
const REF_AREA = CHORD * SPAN;

export interface M040CaseSpec {
  id: string;
  phase: 'B_ITERATIVE' | 'C_DISCRETIZATION' | 'D_PATCH_VERIFY' | 'E_SHARP_TE';
  controlRef: string;
  nx: number;
  ny: number;
  R: number;
  h1: number;
  g: number;
  aoa: number;
  turbulenceScheme: 'SST_K_OMEGA' | 'LAMINAR';
  wallTreatment: 'AUTOMATIC_ALL_YPLUS' | 'WALL_RESOLVED_LOW_RE' | 'LOG_LAW_WALL_FUNCTIONS' | 'LAMINAR';
  upwindScheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD' | 'CENTRAL_DIFFERENCE';
  tvdLimiter?: 'VAN_LEER' | 'MINMOD' | 'SUPERBEE';
  momentumSlopeLimiter?: 'BARTH_JESPERSEN' | 'VENKATAKRISHNAN';
  sstConvectionScheme?: 'FIRST_ORDER_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD';
  centralBeta?: number;
  consistentMomentumWallGradients: boolean;
  sstWallProductionConsistency: boolean;
  useTmrBc: boolean;
  geometryVariant: 'CLASSIC_OPEN_TE' | 'NASA_TMR_REVISED_SHARP_TE';
  teGap?: number;
  momentumTol: number;
  continuityTol: number;
  turbulenceOuterTol: number;
  maxIterations: number;
  urV?: number;
  urP?: number;
  note: string;
}

export const M040_CASES: M040CaseSpec[] = [
  // ---- Phase B: Iterative Convergence Closure (M039 exact config, extended maxIter, full history captured) ----
  {
    id: 'b_aoa0_nx40_lud_it500',
    phase: 'B_ITERATIVE',
    controlRef: 'm038:nx_aoa0_nx40_h5e-5',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND',
    consistentMomentumWallGradients: false, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 500,
    note: 'Baseline M039 AoA=0 LUD (consWallGrad=false, sstWallProd=false) extended to 500 iters with full history'
  },
  {
    id: 'b_aoa10_nx40_lud_it1000',
    phase: 'B_ITERATIVE',
    controlRef: 'm039:c4_aoa10_iter600',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND',
    consistentMomentumWallGradients: false, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 1000,
    note: 'Baseline M039 AoA=10.12 LUD extended from 600 to 1000 iters to test iterative stabilization'
  },
  {
    id: 'b_aoa0_nx60_sharp_lud_it500',
    phase: 'B_ITERATIVE',
    controlRef: 'm039:c1_aoa0_sharp_g2p5e-4',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND',
    consistentMomentumWallGradients: false, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'NASA_TMR_REVISED_SHARP_TE', teGap: 2.5e-4,
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 500,
    note: 'Sharp TE (2.5e-4c) nx=60 AoA=0 LUD baseline extended to 500 iters with full history'
  },

  // ---- Phase C: Discretization & Wall-Gradient Defect Isolation (identical mesh nx=40, ny=55, h1=5e-5, R=10) ----
  {
    id: 'c_aoa0_lud_consWallGrad',
    phase: 'C_DISCRETIZATION',
    controlRef: 'm040:b_aoa0_nx40_lud_it500',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 500,
    note: 'Isolates Defect D1: consistentMomentumWallGradients=true vs false on AoA=0 LUD'
  },
  {
    id: 'c_aoa10_lud_consWallGrad',
    phase: 'C_DISCRETIZATION',
    controlRef: 'm040:b_aoa10_nx40_lud_it1000',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 1000,
    note: 'Isolates Defect D1: consistentMomentumWallGradients=true vs false on AoA=10.12 LUD'
  },
  {
    id: 'c_aoa0_tvd_vl_consWallGrad',
    phase: 'C_DISCRETIZATION',
    controlRef: 'm040:c_aoa0_lud_consWallGrad',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'BOUNDED_SECOND_ORDER_TVD', tvdLimiter: 'VAN_LEER',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 500,
    note: 'Isolates BOUNDED_SECOND_ORDER_TVD (VAN_LEER, momentum+SST) with consistentMomentumWallGradients=true at AoA=0'
  },
  {
    id: 'c_aoa0_tvd_superbee_consWallGrad',
    phase: 'C_DISCRETIZATION',
    controlRef: 'm040:c_aoa0_tvd_vl_consWallGrad',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'BOUNDED_SECOND_ORDER_TVD', tvdLimiter: 'SUPERBEE',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 500,
    note: 'Isolates less-dissipative SUPERBEE TVD limiter vs VAN_LEER at AoA=0'
  },
  {
    id: 'c_aoa0_cd_0p5_consWallGrad',
    phase: 'C_DISCRETIZATION',
    controlRef: 'm040:c_aoa0_lud_consWallGrad',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'CENTRAL_DIFFERENCE', centralBeta: 0.5,
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 500,
    note: 'Isolates CENTRAL_DIFFERENCE beta=0.5 with consistentMomentumWallGradients=true at AoA=0'
  },
  {
    id: 'c_aoa0_lud_cons_sstWallProd',
    phase: 'C_DISCRETIZATION',
    controlRef: 'm040:c_aoa0_lud_consWallGrad',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: true,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 500,
    note: 'Isolates opt-in sstWallProductionConsistency=true on top of consistentMomentumWallGradients=true at AoA=0'
  },
  {
    id: 'c_aoa10_tvd_vl_consWallGrad',
    phase: 'C_DISCRETIZATION',
    controlRef: 'm040:c_aoa10_lud_consWallGrad',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'BOUNDED_SECOND_ORDER_TVD', tvdLimiter: 'VAN_LEER',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 1000,
    note: 'Isolates TVD (VAN_LEER, momentum+SST) with consistentMomentumWallGradients=true at AoA=10.12'
  },

  // ---- Phase E: Combined Sharp TE + consistent wall grad across polar (0, 4.06, 10.12) ----
  {
    id: 'e_aoa0_sharp_nx60_consWallGrad',
    phase: 'E_SHARP_TE',
    controlRef: 'm040:b_aoa0_nx60_sharp_lud_it500',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'NASA_TMR_REVISED_SHARP_TE', teGap: 2.5e-4,
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 500,
    note: 'Sharp TE (2.5e-4c) + consistentMomentumWallGradients=true at AoA=0, nx=60'
  },
  {
    id: 'e_aoa4p06_sharp_nx60_consWallGrad',
    phase: 'E_SHARP_TE',
    controlRef: 'm039:c1_aoa4p06_sharp_g2p5e-4',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 4.06,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'NASA_TMR_REVISED_SHARP_TE', teGap: 2.5e-4,
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 600,
    note: 'Sharp TE (2.5e-4c) + consistentMomentumWallGradients=true at AoA=4.06, nx=60'
  },
  {
    id: 'e_aoa10p12_sharp_nx60_consWallGrad',
    phase: 'E_SHARP_TE',
    controlRef: 'm039:c1_aoa10_sharp_g2p5e-4',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'NASA_TMR_REVISED_SHARP_TE', teGap: 2.5e-4,
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 800,
    note: 'Sharp TE (2.5e-4c) + consistentMomentumWallGradients=true at AoA=10.12, nx=60'
  },

  // ---- Phase D: Surgical Patch Verification Cases ----
  {
    id: 'd_aoa0_cd_0p5_weighted',
    phase: 'D_PATCH_VERIFY',
    controlRef: 'm040:c_aoa0_cd_0p5_consWallGrad',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'CENTRAL_DIFFERENCE', centralBeta: 0.5,
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 500,
    note: 'Post-patch geometric distance-weighted CENTRAL_DIFFERENCE beta=0.5 vs pre-patch unweighted 0.5/0.5'
  },
  {
    id: 'd_aoa0_tvd_vl_postpatch',
    phase: 'D_PATCH_VERIFY',
    controlRef: 'm040:c_aoa0_tvd_vl_consWallGrad',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'BOUNDED_SECOND_ORDER_TVD', tvdLimiter: 'VAN_LEER',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 500,
    note: 'Post-patch TVD VAN_LEER verifying isFouFallback telemetry fix (CD unchanged, fouF accurate)'
  },
  {
    id: 'd_aoa0_lud_venk',
    phase: 'D_PATCH_VERIFY',
    controlRef: 'm040:c_aoa0_lud_consWallGrad',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', momentumSlopeLimiter: 'VENKATAKRISHNAN',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 500,
    note: 'Tests VENKATAKRISHNAN slope limiter vs BARTH_JESPERSEN on AoA=0 LUD'
  },
  {
    id: 'd_aoa0_lud_sstTvd',
    phase: 'D_PATCH_VERIFY',
    controlRef: 'm040:c_aoa0_lud_consWallGrad',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', sstConvectionScheme: 'BOUNDED_SECOND_ORDER_TVD', tvdLimiter: 'VAN_LEER',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 500,
    note: 'Tests eliminating silent SST FOU fallback under LINEAR_UPWIND (SST TVD VAN_LEER) at AoA=0'
  },
  {
    id: 'd_aoa10_lud_sstTvd',
    phase: 'D_PATCH_VERIFY',
    controlRef: 'm040:c_aoa10_lud_consWallGrad',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', sstConvectionScheme: 'BOUNDED_SECOND_ORDER_TVD', tvdLimiter: 'VAN_LEER',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 650,
    note: 'Tests eliminating silent SST FOU fallback under LINEAR_UPWIND (SST TVD VAN_LEER) at AoA=10.12 (capped at 650 iters for wall-clock budget; compare vs baseline hist@650)'
  },
  {
    id: 'd_aoa10_lud_venk',
    phase: 'D_PATCH_VERIFY',
    controlRef: 'm040:c_aoa10_lud_consWallGrad',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', momentumSlopeLimiter: 'VENKATAKRISHNAN',
    consistentMomentumWallGradients: true, sstWallProductionConsistency: false,
    useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 1000,
    note: 'Tests VENKATAKRISHNAN slope limiter vs BARTH_JESPERSEN on AoA=10.12 LUD'
  }
];

function computeWindowDrift(history: any[], win: number) {
  if (!history || history.length < 2) return null;
  const slice = history.slice(Math.max(0, history.length - win));
  const stats = (fn: (e: any) => number | undefined) => {
    const vals = slice.map(fn).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (vals.length === 0) return null;
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const first = vals[0];
    const last = vals[vals.length - 1];
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    return { count: vals.length, first, last, mean, min, max, span: max - min, deltaEndStart: last - first };
  };
  return {
    requestedWindow: win,
    actualWindow: slice.length,
    startIter: slice[0]?.iteration ?? null,
    endIter: slice[slice.length - 1]?.iteration ?? null,
    cd: stats(e => e.cd),
    cl: stats(e => e.cl),
    cm: stats(e => e.cm),
    momentumLinf: stats(e => e.momentumLinf),
    continuityResidual: stats(e => e.continuityResidual),
    kResidual: stats(e => e.kResidual),
    omegaResidual: stats(e => e.omegaResidual),
    maxRelDeltaNut: stats(e => e.maxRelDeltaNut)
  };
}

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function runCase(spec: M040CaseSpec) {
  const t0 = Date.now();
  const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: CHORD,
    span: SPAN,
    farFieldRadius: spec.R,
    numSurfacePoints: spec.nx,
    numNormalLayers: spec.ny,
    numSpanwiseLayers: 1,
    firstCellHeight: spec.h1,
    growthRate: spec.g,
    freestreamSpeedMS: UINF,
    angleOfAttackDeg: spec.aoa,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: 1.5,
    cornerMiterOffset: true,
    geometryVariant: spec.geometryVariant,
    ...(spec.teGap !== undefined ? { trailingEdgeGapFraction: spec.teGap } : {})
  });

  const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });
  const bcSpec = spec.useTmrBc
    ? ({ wallTurbulenceIntensity: 0.052, inletEddyViscosityRatio: 0.009 } as any)
    : undefined;

  const sol = Fvm3DNavierStokesSolver.solve(
    binding,
    {
      turbulenceScheme: spec.turbulenceScheme,
      useTurbulenceModel: spec.turbulenceScheme !== 'LAMINAR',
      wallTreatment: spec.wallTreatment,
      upwindScheme: spec.upwindScheme,
      ...(spec.tvdLimiter ? { momentumTvdLimiter: spec.tvdLimiter } : {}),
      ...(spec.momentumSlopeLimiter ? { momentumSlopeLimiter: spec.momentumSlopeLimiter } : {}),
      ...(spec.sstConvectionScheme ? { sstConvectionScheme: spec.sstConvectionScheme } : {}),
      ...(spec.centralBeta !== undefined ? { centralDifferenceBlendingFactor: spec.centralBeta } : {}),
      consistentMomentumWallGradients: spec.consistentMomentumWallGradients,
      sstWallProductionConsistency: spec.sstWallProductionConsistency,
      momentumTol: spec.momentumTol,
      continuityTol: spec.continuityTol,
      turbulenceOuterTol: spec.turbulenceOuterTol,
      maxIterations: spec.maxIterations,
      strictSteadyConvergence: true,
      underRelaxationVelocity: spec.urV ?? 0.5,
      underRelaxationPressure: spec.urP ?? 0.2
    } as any,
    bcSpec,
    REF_AREA,
    UINF
  );

  const wallMode =
    spec.wallTreatment === 'LAMINAR'
      ? 'LAMINAR'
      : spec.wallTreatment === 'LOG_LAW_WALL_FUNCTIONS'
        ? 'LOG_LAW_WALL_FUNCTIONS'
        : spec.wallTreatment === 'WALL_RESOLVED_LOW_RE'
          ? 'WALL_RESOLVED_LOW_RE'
          : 'AUTOMATIC_ALL_YPLUS';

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
    wallMode
  });

  // Surface distributions: Cp(x/c), tau_w(x/c), Cf(x/c), y+, dWall
  const wallFacesRaw: any[] = [];
  const surfaceDist: any[] = [];
  for (const face of mesh.faces) {
    if (face.neighborCellId !== -1) continue;
    const bt = face.boundaryType;
    if (bt !== 'WALL' && bt !== 'WALL_NO_SLIP' && bt !== 'WALL_MOVING') continue;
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
      wallMode
    );
    const cp = sol.pressure[c] / QINF;
    const cf = ws.tauWallPa / QINF;
    surfaceDist.push({
      faceId: face.faceId,
      ownerCellId: c,
      xOverC: face.centroid.x / CHORD,
      yOverC: face.centroid.y / CHORD,
      side: face.centroid.y >= 0 ? 'UPPER' : 'LOWER',
      nx: face.normal.x,
      ny: face.normal.y,
      nz: face.normal.z,
      area: face.area,
      cp,
      pressurePa: sol.pressure[c],
      tauWallPa: ws.tauWallPa,
      cf,
      yPlus: ws.yPlus,
      dWall: ws.dWall,
      uTanMS: ws.uTanMag,
      regime: ws.regime
    });
    wallFacesRaw.push({
      faceId: face.faceId,
      ownerCellId: c,
      boundaryType: bt,
      centroid: face.centroid,
      normal: face.normal,
      area: face.area
    });
  }
  surfaceDist.sort((a, b) => a.xOverC - b.xOverC || b.yOverC - a.yOverC);

  // Wake deficit profiles at x/c = 1.05, 1.25, 1.5, 2.0 (aligned with wind direction)
  const aoaRad = (spec.aoa * Math.PI) / 180;
  const cosA = Math.cos(aoaRad);
  const sinA = Math.sin(aoaRad);
  const wakeStations = [1.05, 1.25, 1.5, 2.0];
  const wakeProfiles = wakeStations.map(xStation => {
    const tolX = Math.max(0.06, 0.08 * (xStation - 0.8));
    const pts: Array<{ xOverC: number; yOverC: number; uStreamwise: number; deficit: number; cp: number; nutOverMu: number }> = [];
    for (let c = 0; c < mesh.cells.length; c++) {
      const cen = mesh.cells[c].centroid;
      if (Math.abs(cen.x - xStation) <= tolX && Math.abs(cen.y) <= 0.6) {
        const uS = sol.velocity.u[c] * cosA + sol.velocity.v[c] * sinA;
        pts.push({
          xOverC: cen.x / CHORD,
          yOverC: cen.y / CHORD,
          uStreamwise: uS,
          deficit: 1.0 - uS / UINF,
          cp: sol.pressure[c] / QINF,
          nutOverMu: (sol.turbulence?.nut?.[c] ?? 0) / MU
        });
      }
    }
    pts.sort((a, b) => a.yOverC - b.yOverC);
    const maxDeficit = pts.length > 0 ? Math.max(...pts.map(p => p.deficit)) : null;
    return { xStation, count: pts.length, maxDeficit, points: pts.slice(0, 60) };
  });

  // Compact iteration history (every iteration preserved!)
  const iterHist = (sol.iterationHistory ?? []).map((e: any) => ({
    iteration: e.iteration,
    continuityResidual: e.continuityResidual,
    uMomentumResidual: e.uMomentumResidual,
    vMomentumResidual: e.vMomentumResidual,
    momentumLinf: e.momentumLinf,
    momentumL1: e.momentumL1,
    momentumL2: e.momentumL2,
    pressureChange: e.pressureChange,
    velocityCorrection: e.velocityCorrection,
    kResidual: e.kResidual,
    omegaResidual: e.omegaResidual,
    kPdeResidual: e.kPdeResidual,
    omegaPdeResidual: e.omegaPdeResidual,
    omegaBcResidual: e.omegaBcResidual,
    maxRelDeltaNut: e.maxRelDeltaNut,
    nutMin: e.nutMin,
    nutMax: e.nutMax,
    cl: e.cl,
    cd: e.cd,
    cm: e.cm,
    numberOfNutClippedCells: e.numberOfNutClippedCells,
    poissonConverged: e.poissonConverged,
    poissonIterations: e.poissonIterations
  }));

  const drift20 = computeWindowDrift(iterHist, 20);
  const drift50 = computeWindowDrift(iterHist, 50);
  const drift100 = computeWindowDrift(iterHist, 100);

  let maxNutOverMu = 0;
  let clippedCells = 0;
  const nutArr = Array.from(sol.turbulence?.nut ?? []);
  for (let c = 0; c < mesh.cells.length; c++) {
    const r = (nutArr[c] ?? 0) / MU;
    if (r > maxNutOverMu) maxNutOverMu = r;
    if (r >= 9999.9) clippedCells++;
  }

  // Persist raw field arrays for Phase E independent force reconstruction
  const rawPayload = {
    mission: 'M040',
    id: spec.id,
    timestampIso: new Date().toISOString(),
    rho: RHO,
    mu: MU,
    uInf: UINF,
    aoaDeg: spec.aoa,
    chord: CHORD,
    span: SPAN,
    referenceAreaM2: REF_AREA,
    wallMode,
    numCells: mesh.cells.length,
    cellCentroids: mesh.cells.map(c => [c.centroid.x, c.centroid.y, c.centroid.z]),
    wallFaces: wallFacesRaw,
    u: Array.from(sol.velocity.u),
    v: Array.from(sol.velocity.v),
    w: Array.from(sol.velocity.w),
    p: Array.from(sol.pressure),
    nut: nutArr,
    k: Array.from(sol.turbulence?.k ?? []),
    omega: Array.from(sol.turbulence?.omega ?? [])
  };
  const rawPath = path.join(RAW_DIR, `${spec.id}.json`);
  fs.writeFileSync(rawPath, JSON.stringify(rawPayload), 'utf8');
  const rawSha256 = sha256File(rawPath);

  const ladson = summarizeLadsonBandAtAlpha(spec.aoa, 0.3);
  const momRecon = sol.convergenceAudit?.momentumReconstructionDiagnostics ?? null;
  const steady = sol.convergenceAudit?.steadyConvergenceAudit ?? null;
  const forceStab = sol.convergenceAudit?.forceStability ?? null;

  // Iterative convergence classification against M040 predeclared stopping criteria:
  // momTol <= 5e-4, contTol <= 1e-5, turbTol <= 5e-3, terminal 50-iter |dCD| < 1e-4 & |dCL| < 5e-3
  const lastEntry = iterHist[iterHist.length - 1];
  const momOk = (lastEntry?.momentumLinf ?? Infinity) <= spec.momentumTol;
  const contOk = (lastEntry?.continuityResidual ?? Infinity) <= spec.continuityTol;
  const turbOk = spec.turbulenceScheme === 'LAMINAR' || (
    (lastEntry?.kResidual ?? Infinity) <= spec.turbulenceOuterTol &&
    (lastEntry?.omegaResidual ?? Infinity) <= spec.turbulenceOuterTol
  );
  const cdSpan50 = drift50?.cd?.span ?? Infinity;
  const clSpan50 = drift50?.cl?.span ?? Infinity;
  const cdStabOk = cdSpan50 < 1e-4;
  const clStabOk = clSpan50 < 5e-3;
  const iterStatus =
    sol.converged && momOk && contOk && turbOk && cdStabOk && clStabOk
      ? 'ITERATIVE_CONVERGENCE_VERIFIED'
      : (cdSpan50 < 5e-4 && momOk && contOk) || (sol.terminalState === 'CONVERGED' || sol.terminalState === 'CONVERGED_UNQUALIFIED')
        ? 'ITERATIVE_CONVERGENCE_PARTIAL'
        : 'ITERATIVE_CONVERGENCE_UNPROVEN';

  const record = {
    mission: 'M040',
    id: spec.id,
    phase: spec.phase,
    controlRef: spec.controlRef,
    note: spec.note,
    timestampIso: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    config: spec,
    rawFieldFile: path.relative(ROOT, rawPath),
    rawFieldSha256: rawSha256,
    mesh: {
      accepted: report.accepted,
      numCells: mesh.cells.length,
      nCircumferential: report.nCircumferential,
      nRadial: report.nRadial,
      growthRateEffective: report.growthRateEffective,
      maxNonOrthogonalityDeg: report.quality.maxNonOrthogonalityDeg,
      maxSkewness: report.quality.maxSkewness,
      trailingEdge: report.trailingEdge
    },
    solver: {
      converged: sol.converged,
      terminalState: sol.terminalState,
      totalIterations: sol.totalIterations,
      finalContinuityResidual: sol.finalContinuityResidual,
      finalMomentumResidual: sol.finalMomentumResidual,
      maxNutOverMu,
      nutClippedCount: clippedCells,
      limiters: sol.convergenceAudit?.limiters ?? null,
      momentumReconstructionDiagnostics: momRecon,
      steadyConvergenceAudit: steady,
      forceStability: forceStab,
      solverMonitors: {
        cl: sol.monitors.liftCoefficientCl,
        cd: sol.monitors.dragCoefficientCd,
        cm: sol.monitors.pitchingMomentCm ?? null,
        cdPressure: sol.monitors.pressureDragForceN / (QINF * REF_AREA),
        cdViscous: sol.monitors.viscousDragForceN / (QINF * REF_AREA)
      }
    },
    iterativeConvergence: {
      status: iterStatus,
      criteria: {
        momentumTol: spec.momentumTol,
        continuityTol: spec.continuityTol,
        turbulenceOuterTol: spec.turbulenceOuterTol,
        terminal50CdSpanMax: 1e-4,
        terminal50ClSpanMax: 5e-3
      },
      checks: { momOk, contOk, turbOk, cdStabOk, clStabOk, solverConverged: sol.converged },
      terminalWindows: { w20: drift20, w50: drift50, w100: drift100 }
    },
    cl: audit.coefficients.clTotal,
    cd: audit.coefficients.cdTotal,
    cdPressure: audit.coefficients.cdPressure,
    cdTeBasePressure: audit.coefficients.cdTeBasePressure,
    cdNonBasePressure: audit.coefficients.cdNonBasePressure,
    cdViscous: audit.coefficients.cdViscous,
    cmQuarterChord: audit.coefficients.cmQuarterChord,
    yPlusMean: audit.yPlus.mean,
    yPlusMax: audit.yPlus.max,
    chordwiseBuckets: audit.chordwiseBuckets,
    ladsonRef: ladson,
    surfaceDist,
    wakeProfiles,
    iterationHistory: iterHist
  };

  const casePath = path.join(CASE_DIR, `${spec.id}.json`);
  fs.writeFileSync(casePath, JSON.stringify(record, null, 2) + '\n', 'utf8');

  const d50Cd = drift50?.cd?.span !== undefined ? drift50.cd.span.toExponential(2) : 'na';
  const d50Cl = drift50?.cl?.span !== undefined ? drift50.cl.span.toExponential(2) : 'na';
  const alphaM = momRecon?.alphaMean !== undefined ? momRecon.alphaMean.toFixed(3) : 'na';
  const limF = momRecon?.extremaLimitedFaces ?? 'na';
  const fouF = momRecon?.fouFallbackFaces ?? 'na';
  console.log(
    `[M040] ${spec.id} (${(record.elapsedMs / 1000).toFixed(1)}s) state=${sol.terminalState} iter=${sol.totalIterations} ` +
    `CL=${record.cl.toFixed(5)} CD=${record.cd.toFixed(6)} (cdP=${record.cdPressure.toFixed(6)}[te=${record.cdTeBasePressure.toFixed(6)}], cdV=${record.cdViscous.toFixed(6)}) ` +
    `d50CD=${d50Cd} d50CL=${d50Cl} alphaM=${alphaM} limF=${limF} fouF=${fouF} nutMax=${maxNutOverMu.toFixed(1)} ${iterStatus}`
  );
}

function main() {
  const arg = process.argv[2] ?? 'list';
  if (arg === 'list') {
    for (const c of M040_CASES) {
      const done = fs.existsSync(path.join(CASE_DIR, `${c.id}.json`)) ? 'DONE' : 'PEND';
      console.log(`[${done}] ${c.phase} ${c.id} — ${c.note}`);
    }
    return;
  }
  if (arg === 'summary') {
    for (const c of M040_CASES) {
      const p = path.join(CASE_DIR, `${c.id}.json`);
      if (!fs.existsSync(p)) continue;
      const r = JSON.parse(fs.readFileSync(p, 'utf8'));
      const d50 = r.iterativeConvergence?.terminalWindows?.w50?.cd?.span;
      const mom = r.solver?.momentumReconstructionDiagnostics;
      console.log(
        `${r.id.padEnd(36)} it=${String(r.solver.totalIterations).padStart(4)} CL=${r.cl.toFixed(5)} CD=${r.cd.toFixed(6)} ` +
        `cdP=${r.cdPressure.toFixed(6)} te=${r.cdTeBasePressure.toFixed(6)} cdV=${r.cdViscous.toFixed(6)} ` +
        `d50CD=${d50 !== undefined ? d50.toExponential(1) : 'na'} alpha=${mom?.alphaMean?.toFixed(3) ?? 'na'} ` +
        `nutMax=${r.solver.maxNutOverMu.toFixed(0)} ${r.iterativeConvergence.status}`
      );
    }
    return;
  }
  const spec = M040_CASES.find(c => c.id === arg);
  if (!spec) throw new Error(`Unknown M040 caseId: ${arg}`);
  runCase(spec);
}

main();
