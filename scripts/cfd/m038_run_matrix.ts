/**
 * SECP Phase 4 CFD — Mission M038
 * Modular Resumable Matrix Runner (persists every case to m038_evidence/cases/<id>.json)
 *
 * Usage:
 *   npx tsx scripts/cfd/m038_run_matrix.ts <batchName|allCaseIds...>
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { initializeAuthorityHandshake } from '../../src/engine/simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../src/engine/cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../src/engine/crossdomain/DomainBindingTestUtility';
import { runIndependentForceAudit } from '../../src/engine/cfd3d/diagnostics/IndependentForceAudit';
import {
  extractM038SurfaceAndBoundaryLayer,
  compareExtractedCpVsTmrDataset,
  summarizeFlatPlateCfSanity
} from '../../src/engine/cfd3d/diagnostics/M038ValidationExtractor';
import { summarizeLadsonBandAtAlpha } from '../../src/engine/benchmark/cfd/NasaTmrLadsonForceReferenceData';
import {
  NASA_TMR_LADSON_TM100526_RE6M_AOA0,
  NASA_TMR_LADSON_TM100526_RE6M_AOA10,
  NASA_TMR_GREGORY_RM3726_AOA0,
  NASA_TMR_GREGORY_RM3726_AOA10
} from '../../src/engine/benchmark/cfd/NasaTmrCpReferenceData';

initializeAuthorityHandshake();

const RHO = 1.225;
const MU = 2.041666666666667e-7; // Re = 6e6 for c = 1, U_inf = 1
const UINF = 1.0;
const CHORD = 1.0;
const SPAN = 0.2;
const REF_AREA = CHORD * SPAN;

export interface MatrixCaseSpec {
  id: string;
  batch: string;
  group: 'GCI_SELF_SIMILAR' | 'STREAMWISE_NX' | 'AOA_POLAR' | 'SCHEME_INFLOW_SENS' | 'FARFIELD_LIFTING' | 'ITERATIVE_UNC' | 'TRAILING_EDGE' | 'NEAR_WALL_LOW_RE';
  nx: number;
  ny: number;
  R: number;
  h1: number;
  g: number;
  aoa: number;
  wallTreatment: 'AUTOMATIC_ALL_YPLUS' | 'WALL_RESOLVED_LOW_RE';
  upwindScheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD';
  useTmrBc: boolean;
  geometryVariant: 'CLASSIC_OPEN_TE' | 'NASA_TMR_REVISED_SHARP_TE';
  teGap?: number;
  momentumTol: number;
  continuityTol: number;
  turbulenceOuterTol: number;
  maxIterations: number;
  strictSteadyConvergence: boolean;
  urV?: number;
  urP?: number;
  note?: string;
}

export const MATRIX_CASES: MatrixCaseSpec[] = [
  // Batch 1: Self-similar 3-grid GCI family at AoA=0 (r ~ 1.41 in both i and j, TMR BC, LINEAR_UPWIND)
  {
    id: 'gci_aoa0_G3_coarse', batch: 'gci_aoa0', group: 'GCI_SELF_SIMILAR',
    nx: 32, ny: 38, R: 10, h1: 2.0e-4, g: 1.22, aoa: 0.0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 250, strictSteadyConvergence: true, note: 'GCI Grid 3 (Coarse 32x38, h1=2e-4)'
  },
  {
    id: 'gci_aoa0_G2_medium', batch: 'gci_aoa0', group: 'GCI_SELF_SIMILAR',
    nx: 45, ny: 54, R: 10, h1: 1.4e-4, g: 1.155, aoa: 0.0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 250, strictSteadyConvergence: true, note: 'GCI Grid 2 (Medium 45x54, h1=1.4e-4)'
  },
  {
    id: 'gci_aoa0_G1_fine', batch: 'gci_aoa0_fine', group: 'GCI_SELF_SIMILAR',
    nx: 64, ny: 76, R: 10, h1: 1.0e-4, g: 1.11, aoa: 0.0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 210, strictSteadyConvergence: true, note: 'GCI Grid 1 (Fine 64x76, h1=1e-4)'
  },

  // Batch 2: Streamwise nx sweep at fixed h1=5e-5 (AoA=0) + AoA=4.06 nx=40 vs nx=60
  {
    id: 'nx_aoa0_nx40_h5e-5', batch: 'nx_aoa0', group: 'STREAMWISE_NX',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 260, strictSteadyConvergence: true
  },
  {
    id: 'nx_aoa0_nx60_h5e-5', batch: 'nx_aoa0', group: 'STREAMWISE_NX',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 260, strictSteadyConvergence: true
  },
  {
    id: 'nx_aoa0_nx80_h5e-5', batch: 'nx_aoa0_80', group: 'STREAMWISE_NX',
    nx: 80, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 220, strictSteadyConvergence: true
  },

  // Batch 3: AoA polar (0.0169, 4.0, 4.06, 10.0, 10.0254, 10.12) at nx=60, ny=55, h1=5e-5 (and nx=40 baseline comparison)
  {
    id: 'polar_aoa0p0169_nx60', batch: 'polar_low', group: 'AOA_POLAR',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0169,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 260, strictSteadyConvergence: true, note: 'Exact TM-100526 Cp AoA=0.0169 deg'
  },
  {
    id: 'polar_aoa4p06_nx40', batch: 'polar_low', group: 'AOA_POLAR',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 4.06,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 280, strictSteadyConvergence: true, note: 'Exact TM-4074 180-grit AoA=4.06 deg (nx=40)'
  },
  {
    id: 'polar_aoa4p06_nx60', batch: 'polar_4', group: 'AOA_POLAR',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 4.06,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 280, strictSteadyConvergence: true, note: 'Exact TM-4074 180-grit AoA=4.06 deg (nx=60)'
  },
  {
    id: 'polar_aoa4p00_nx60', batch: 'polar_4', group: 'AOA_POLAR',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 4.0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 280, strictSteadyConvergence: true, note: 'Nominal AoA=4.0 deg (nx=60)'
  },
  {
    id: 'polar_aoa10p12_nx40', batch: 'polar_10_a', group: 'AOA_POLAR',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 320, strictSteadyConvergence: true, note: 'Exact TM-4074 80-grit AoA=10.12 deg (nx=40)'
  },
  {
    id: 'polar_aoa10p12_nx60', batch: 'polar_10_b', group: 'AOA_POLAR',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 1e-3, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 300, strictSteadyConvergence: true, note: 'Exact TM-4074 80-grit AoA=10.12 deg (nx=60)'
  },
  {
    id: 'polar_aoa10p0254_nx60', batch: 'polar_10_c', group: 'AOA_POLAR',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.0254,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 1e-3, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 300, strictSteadyConvergence: true, note: 'Exact TM-100526 Cp AoA=10.0254 deg (nx=60)'
  },

  // Batch 4: Scheme & Inflow Sensitivities (FOU vs LUD; Default 5%/10 vs TMR 0.052%/0.009)
  {
    id: 'sens_aoa0_fou_defaultBc', batch: 'sens_a', group: 'SCHEME_INFLOW_SENS',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'FIRST_ORDER_UPWIND', useTmrBc: false,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 250, strictSteadyConvergence: true, note: 'Frozen default FOU + internal pipe default Tu=5%, nut/mu=10'
  },
  {
    id: 'sens_aoa0_lud_defaultBc', batch: 'sens_a', group: 'SCHEME_INFLOW_SENS',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: false,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 250, strictSteadyConvergence: true, note: 'LUD + internal pipe default Tu=5%, nut/mu=10'
  },
  {
    id: 'sens_aoa4p06_fou_tmrBc', batch: 'sens_b', group: 'SCHEME_INFLOW_SENS',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 4.06,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'FIRST_ORDER_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 260, strictSteadyConvergence: true, note: 'FOU vs LUD sensitivity at AoA=4.06'
  },
  {
    id: 'sens_aoa10p12_lud_defaultBc', batch: 'sens_b', group: 'SCHEME_INFLOW_SENS',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: false,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 300, strictSteadyConvergence: true, note: 'Default inflow (5%, 10) vs TMR (0.052%, 0.009) at AoA=10.12'
  },

  // Batch 5: Farfield Extent at Lifting AoA=10.12 (R=10c, 30c, 50c at fixed h1=2e-4)
  {
    id: 'ff_aoa10p12_R10c', batch: 'farfield_10', group: 'FARFIELD_LIFTING',
    nx: 40, ny: 46, R: 10, h1: 2e-4, g: 1.22, aoa: 10.12,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 300, strictSteadyConvergence: true
  },
  {
    id: 'ff_aoa10p12_R30c', batch: 'farfield_10', group: 'FARFIELD_LIFTING',
    nx: 40, ny: 52, R: 30, h1: 2e-4, g: 1.22, aoa: 10.12,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 300, strictSteadyConvergence: true
  },
  {
    id: 'ff_aoa10p12_R50c', batch: 'farfield_50', group: 'FARFIELD_LIFTING',
    nx: 40, ny: 55, R: 50, h1: 2e-4, g: 1.22, aoa: 10.12,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 300, strictSteadyConvergence: true
  },

  // Batch 6: Iterative Uncertainty (Loose M037 tol vs Tight M038 tol) + TE Intermediate Gaps
  {
    id: 'iter_aoa0_loose', batch: 'iter_unc', group: 'ITERATIVE_UNC',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 1e-2, continuityTol: 1e-4, turbulenceOuterTol: 1e-2,
    maxIterations: 200, strictSteadyConvergence: false
  },
  {
    id: 'iter_aoa4p06_loose', batch: 'iter_unc', group: 'ITERATIVE_UNC',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 4.06,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 1e-2, continuityTol: 1e-4, turbulenceOuterTol: 1e-2,
    maxIterations: 200, strictSteadyConvergence: false
  },
  {
    id: 'te_aoa0_sharp_g5e-4_nx60', batch: 'te_sweep', group: 'TRAILING_EDGE',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'NASA_TMR_REVISED_SHARP_TE', teGap: 5e-4,
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 260, strictSteadyConvergence: true
  },
  {
    id: 'te_aoa0_sharp_g2p5e-4_nx60', batch: 'te_sweep', group: 'TRAILING_EDGE',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'NASA_TMR_REVISED_SHARP_TE', teGap: 2.5e-4,
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 260, strictSteadyConvergence: true
  },
  {
    id: 'te_aoa4p06_sharp_g5e-4_nx60', batch: 'te_sweep_4', group: 'TRAILING_EDGE',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 4.06,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'NASA_TMR_REVISED_SHARP_TE', teGap: 5e-4,
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 280, strictSteadyConvergence: true
  },

  // Batch 7: Low-Re h1=5e-6 WALL_RESOLVED_LOW_RE vs AUTOMATIC_ALL_YPLUS (post-fix vs pre-fix verification)
  {
    id: 'nw_h5e-6_lowRe_post', batch: 'low_re_verify', group: 'NEAR_WALL_LOW_RE',
    nx: 40, ny: 72, R: 10, h1: 5e-6, g: 1.22, aoa: 0.0,
    wallTreatment: 'WALL_RESOLVED_LOW_RE', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 250, strictSteadyConvergence: true
  },
  {
    id: 'nw_h5e-6_allYplus_post', batch: 'low_re_verify', group: 'NEAR_WALL_LOW_RE',
    nx: 40, ny: 72, R: 10, h1: 5e-6, g: 1.22, aoa: 0.0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', useTmrBc: true,
    geometryVariant: 'CLASSIC_OPEN_TE', momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3,
    maxIterations: 250, strictSteadyConvergence: true
  }
];

function runAndPersist(spec: MatrixCaseSpec) {
  const outDir = path.join(process.cwd(), 'm038_evidence', 'cases');
  fs.mkdirSync(outDir, { recursive: true });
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
      turbulenceScheme: 'SST_K_OMEGA',
      useTurbulenceModel: true,
      wallTreatment: spec.wallTreatment,
      upwindScheme: spec.upwindScheme,
      momentumTol: spec.momentumTol,
      continuityTol: spec.continuityTol,
      turbulenceOuterTol: spec.turbulenceOuterTol,
      maxIterations: spec.maxIterations,
      strictSteadyConvergence: spec.strictSteadyConvergence,
      underRelaxationVelocity: spec.urV ?? 0.5,
      underRelaxationPressure: spec.urP ?? 0.2
    },
    bcSpec,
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

  const surfaceData = extractM038SurfaceAndBoundaryLayer({
    mesh,
    pressure: sol.pressure,
    u: sol.velocity.u,
    v: sol.velocity.v,
    w: sol.velocity.w,
    k: sol.turbulence.k,
    omega: sol.turbulence.omega,
    nut: sol.turbulence.nut,
    f1: sol.turbulence.f1,
    rho: RHO,
    mu: MU,
    uInf: UINF,
    chord: CHORD,
    wallMode: spec.wallTreatment
  });

  const ladsonForceRef = summarizeLadsonBandAtAlpha(spec.aoa, 0.3);
  const cpComparison = (() => {
    if (Math.abs(spec.aoa) < 0.5) {
      return {
        tm100526Re6M: compareExtractedCpVsTmrDataset(surfaceData, NASA_TMR_LADSON_TM100526_RE6M_AOA0, false),
        gregoryRe2p88M_mismatchedRe: compareExtractedCpVsTmrDataset(surfaceData, NASA_TMR_GREGORY_RM3726_AOA0, false)
      };
    }
    if (Math.abs(spec.aoa - 10) < 0.5) {
      return {
        tm100526Re6M: compareExtractedCpVsTmrDataset(surfaceData, NASA_TMR_LADSON_TM100526_RE6M_AOA10, false),
        gregoryRe2p88M_mismatchedRe: compareExtractedCpVsTmrDataset(surfaceData, NASA_TMR_GREGORY_RM3726_AOA10, false)
      };
    }
    return { status: 'REFERENCE_DATA_UNAVAILABLE' as const };
  })();

  const cfSanity = summarizeFlatPlateCfSanity(surfaceData, audit.coefficients.cdViscous, 6e6);

  const wallCells = new Set<number>();
  for (const f of mesh.faces) {
    if (f.boundaryType.startsWith('WALL')) wallCells.add(f.ownerCellId);
  }
  let minWallOm = Infinity, maxWallOm = 0, maxWallNutRatio = 0;
  for (const cid of wallCells) {
    const om = sol.turbulence.omega[cid];
    if (om < minWallOm) minWallOm = om;
    if (om > maxWallOm) maxWallOm = om;
    const nr = sol.turbulence.nut[cid] / MU;
    if (nr > maxWallNutRatio) maxWallNutRatio = nr;
  }

  const record = {
    id: spec.id,
    batch: spec.batch,
    group: spec.group,
    note: spec.note ?? null,
    elapsedMs: Date.now() - t0,
    config: spec,
    mesh: {
      accepted: report.accepted,
      numCells: mesh.cells.length,
      numFaces: mesh.faces.length,
      nCircumferential: report.nCircumferential,
      nRadial: report.nRadial,
      growthRateEffective: report.growthRateEffective,
      maxNonOrthogonalityDeg: report.quality.maxNonOrthogonalityDeg,
      maxSkewness: report.quality.maxSkewness,
      maxCellClosureError: report.quality.maxCellClosureError,
      trailingEdge: report.trailingEdge,
      wallDistance: report.wallDistance
    },
    solver: {
      converged: sol.converged,
      terminalState: sol.terminalState,
      terminationReason: sol.convergenceAudit?.terminationReason ?? null,
      numericalStatus: sol.numericalStatus,
      totalIterations: sol.totalIterations,
      finalContinuityResidual: sol.finalContinuityResidual,
      finalMomentumResidual: sol.finalMomentumResidual,
      steadyConvergenceAudit: sol.convergenceAudit?.steadyConvergenceAudit ?? null,
      wallOmegaRange: [minWallOm, maxWallOm],
      maxWallNutOverMu: maxWallNutRatio
    },
    cl: audit.coefficients.clTotal,
    cd: audit.coefficients.cdTotal,
    cdPressure: audit.coefficients.cdPressure,
    cdTeBasePressure: audit.coefficients.cdTeBasePressure,
    cdNonBasePressure: audit.coefficients.cdNonBasePressure,
    cdViscous: audit.coefficients.cdViscous,
    teBaseShareOfCdPressure: audit.coefficients.teBaseShareOfCdPressure,
    cmQuarterChord: audit.coefficients.cmQuarterChord,
    audit,
    ladsonForceRef,
    cpComparison,
    cfSanity,
    surfaceData
  };

  const outFile = path.join(outDir, `${spec.id}.json`);
  fs.writeFileSync(outFile, JSON.stringify(record, null, 2) + '\n', 'utf8');
  console.log(`[M038_CASE] ${spec.id} (${(record.elapsedMs / 1000).toFixed(1)}s, cells=${mesh.cells.length}) state=${sol.terminalState} it=${sol.totalIterations} cl=${record.cl.toFixed(5)} cd=${record.cd.toFixed(6)} (cdP=${record.cdPressure.toFixed(6)}[te=${record.cdTeBasePressure.toFixed(6)}], cdV=${record.cdViscous.toFixed(6)}) ypMean=${audit.yPlus.mean.toFixed(2)}`);
}

if (process.argv[1] && process.argv[1].endsWith('m038_run_matrix.ts')) {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.log('Available batches:', [...new Set(MATRIX_CASES.map(c => c.batch))].join(', '));
    process.exit(0);
  }
  const selected = MATRIX_CASES.filter(c => args.includes(c.batch) || args.includes(c.id));
  if (selected.length === 0) {
    throw new Error(`No cases matched args: ${args.join(', ')}`);
  }
  for (const spec of selected) {
    runAndPersist(spec);
  }
}
