/**
 * SECP Phase 4 CFD — Mission M039
 * Phase C: Controlled One-Factor-at-a-Time Causal Isolation Runner
 *
 * Persists every case individually to m039_evidence/phase_c/<id>.json.
 * Usage:
 *   npx tsx scripts/cfd/m039_phase_c.ts <caseId>
 *   npx tsx scripts/cfd/m039_phase_c.ts list
 *   npx tsx scripts/cfd/m039_phase_c.ts summary
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { initializeAuthorityHandshake } from '../../src/engine/simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../src/engine/cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../src/engine/crossdomain/DomainBindingTestUtility';
import { runIndependentForceAudit } from '../../src/engine/cfd3d/diagnostics/IndependentForceAudit';
import { summarizeLadsonBandAtAlpha } from '../../src/engine/benchmark/cfd/NasaTmrLadsonForceReferenceData';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'm039_evidence', 'phase_c');
fs.mkdirSync(OUT_DIR, { recursive: true });

const RHO = 1.225;
const MU = 2.041666666666667e-7; // Re = 6e6
const UINF = 1.0;
const CHORD = 1.0;
const SPAN = 0.2;
const REF_AREA = CHORD * SPAN;

export interface PhaseCCaseSpec {
  id: string;
  factor: 'C1_TE' | 'C2_FARFIELD' | 'C3_TURBULENCE' | 'C4_DISCRETIZATION';
  controlRef: string;
  nx: number;
  ny: number;
  R: number;
  h1: number;
  g: number;
  aoa: number;
  turbulenceScheme: 'SST_K_OMEGA' | 'K_EPSILON' | 'LAMINAR';
  wallTreatment: 'AUTOMATIC_ALL_YPLUS' | 'WALL_RESOLVED_LOW_RE' | 'LOG_LAW_WALL_FUNCTIONS' | 'LAMINAR';
  upwindScheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD' | 'CENTRAL_DIFFERENCE';
  useTmrBc: boolean;
  geometryVariant: 'CLASSIC_OPEN_TE' | 'NASA_TMR_REVISED_SHARP_TE';
  teGap?: number;
  momentumTol: number;
  continuityTol: number;
  turbulenceOuterTol: number;
  maxIterations: number;
  urV?: number;
  urP?: number;
  centralBeta?: number;
  useVortexFarfieldBc?: boolean;
  note: string;
}

export const PHASE_C_CASES: PhaseCCaseSpec[] = [
  // ---- C4: Discretization, Limiter, Scheme & Iterative Convergence ----
  {
    id: 'c4_aoa0_fou', factor: 'C4_DISCRETIZATION', controlRef: 'm038:nx_aoa0_nx40_h5e-5',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'FIRST_ORDER_UPWIND', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 260,
    note: 'Isolate momentum/SST FOU vs LUD at fixed TMR BC, nx=40, h1=5e-5, AoA=0'
  },
  {
    id: 'c4_aoa0_tvd_vl', factor: 'C4_DISCRETIZATION', controlRef: 'm038:nx_aoa0_nx40_h5e-5',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'BOUNDED_SECOND_ORDER_TVD', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 260,
    note: 'Isolate BOUNDED_SECOND_ORDER_TVD (momentum + SST TVD) vs LUD (SST FOU) at AoA=0'
  },
  {
    id: 'c4_aoa0_cd_0p5', factor: 'C4_DISCRETIZATION', controlRef: 'm038:nx_aoa0_nx40_h5e-5',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'CENTRAL_DIFFERENCE', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 260,
    centralBeta: 0.5,
    note: 'Isolate blended CENTRAL_DIFFERENCE (beta=0.5) vs LUD at AoA=0'
  },
  {
    id: 'c4_aoa0_cd_1p0', factor: 'C4_DISCRETIZATION', controlRef: 'm038:nx_aoa0_nx40_h5e-5',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'CENTRAL_DIFFERENCE', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 260,
    centralBeta: 1.0,
    note: 'Isolate pure CENTRAL_DIFFERENCE (beta=1.0) vs LUD at AoA=0'
  },
  {
    id: 'c4_aoa10_fou', factor: 'C4_DISCRETIZATION', controlRef: 'm038:polar_aoa10p12_nx40',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'FIRST_ORDER_UPWIND', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 320,
    note: 'Isolate FOU vs LUD at AoA=10.12'
  },
  {
    id: 'c4_aoa10_tvd_vl', factor: 'C4_DISCRETIZATION', controlRef: 'm038:polar_aoa10p12_nx40',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'BOUNDED_SECOND_ORDER_TVD', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 320,
    note: 'Isolate TVD (momentum+SST) vs LUD at AoA=10.12'
  },
  {
    id: 'c4_aoa10_iter600', factor: 'C4_DISCRETIZATION', controlRef: 'm038:polar_aoa10p12_nx40',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 600,
    note: 'Isolate iterative non-convergence (600 iters vs 320 iters) at AoA=10.12'
  },
  {
    id: 'c4_aoa10_cd_0p5', factor: 'C4_DISCRETIZATION', controlRef: 'm038:polar_aoa10p12_nx40',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'CENTRAL_DIFFERENCE', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 320,
    centralBeta: 0.5,
    note: 'Isolate blended CENTRAL_DIFFERENCE (beta=0.5) vs LUD at AoA=10.12'
  },
  {
    id: 'c4_aoa10_cd_1p0', factor: 'C4_DISCRETIZATION', controlRef: 'm038:polar_aoa10p12_nx40',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'CENTRAL_DIFFERENCE', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 320,
    centralBeta: 1.0,
    note: 'Isolate pure CENTRAL_DIFFERENCE (beta=1.0) vs LUD at AoA=10.12'
  },

  // ---- C3: Turbulence & Near-Wall ----
  {
    id: 'c3_aoa0_laminar', factor: 'C3_TURBULENCE', controlRef: 'm038:nx_aoa0_nx40_h5e-5',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'LAMINAR', wallTreatment: 'LAMINAR',
    upwindScheme: 'LINEAR_UPWIND', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 260,
    note: 'Diagnostic: disable eddy viscosity entirely (LAMINAR) at Re=6e6, AoA=0 to isolate viscous vs pressure/numerical drag'
  },
  {
    id: 'c3_aoa0_loglaw', factor: 'C3_TURBULENCE', controlRef: 'm038:nx_aoa0_nx40_h5e-5',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'LOG_LAW_WALL_FUNCTIONS',
    upwindScheme: 'LINEAR_UPWIND', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 260,
    note: 'Isolate LOG_LAW_WALL_FUNCTIONS vs AUTOMATIC_ALL_YPLUS at AoA=0'
  },
  {
    id: 'c3_aoa0_keps', factor: 'C3_TURBULENCE', controlRef: 'm038:nx_aoa0_nx40_h5e-5',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'K_EPSILON', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 260,
    note: 'Isolate K_EPSILON vs SST_K_OMEGA at AoA=0'
  },
  {
    id: 'c3_aoa10_laminar', factor: 'C3_TURBULENCE', controlRef: 'm038:polar_aoa10p12_nx40',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'LAMINAR', wallTreatment: 'LAMINAR',
    upwindScheme: 'LINEAR_UPWIND', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 320,
    note: 'Diagnostic: disable eddy viscosity entirely at AoA=10.12'
  },
  {
    id: 'c3_aoa10_keps', factor: 'C3_TURBULENCE', controlRef: 'm038:polar_aoa10p12_nx40',
    nx: 40, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'K_EPSILON', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 320,
    note: 'Isolate K_EPSILON vs SST_K_OMEGA at AoA=10.12'
  },

  // ---- C2: Farfield Extent & Radial Stretching ----
  {
    id: 'c2_aoa0_R30c', factor: 'C2_FARFIELD', controlRef: 'm038:nx_aoa0_nx40_h5e-5',
    nx: 40, ny: 62, R: 30, h1: 5e-5, g: 1.22, aoa: 0.0,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 260,
    note: 'Isolate farfield extent R=30c vs R=10c at non-lifting AoA=0 (same g=1.22, h1=5e-5)'
  },
  {
    id: 'c2_aoa10_R10c_g115', factor: 'C2_FARFIELD', controlRef: 'm038:ff_aoa10p12_R10c',
    nx: 40, ny: 62, R: 10, h1: 2e-4, g: 1.15, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 300,
    note: 'Isolate radial resolution/stretching at fixed R=10c (ny=62, g=1.15 vs ny=46, g=1.22)'
  },
  {
    id: 'c2_aoa10_R50c_ny75', factor: 'C2_FARFIELD', controlRef: 'm038:ff_aoa10p12_R50c',
    nx: 40, ny: 75, R: 50, h1: 2e-4, g: 1.15, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 300,
    note: 'Isolate radial resolution/stretching at fixed R=50c (ny=75, g=1.15 vs ny=55, g=1.22)'
  },
  {
    id: 'c2_aoa10_R10c_vortexBc', factor: 'C2_FARFIELD', controlRef: 'm038:ff_aoa10p12_R10c',
    nx: 40, ny: 46, R: 10, h1: 2e-4, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 300,
    useVortexFarfieldBc: true,
    note: 'Diagnostic: apply point-vortex lifting circulation BC (using Gamma = 0.5*U*c*CL_est, CL_est=1.08) on farfield faces at R=10c, AoA=10.12'
  },
  {
    id: 'c2_aoa10_R30c_vortexBc', factor: 'C2_FARFIELD', controlRef: 'm038:ff_aoa10p12_R30c',
    nx: 40, ny: 52, R: 30, h1: 2e-4, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', useTmrBc: true, geometryVariant: 'CLASSIC_OPEN_TE',
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 300,
    useVortexFarfieldBc: true,
    note: 'Diagnostic: apply point-vortex lifting circulation BC (CL_est=1.08) on farfield faces at R=30c, AoA=10.12'
  },

  // ---- C1: TE Geometry & Topology ----
  {
    id: 'c1_aoa4p06_sharp_g2p5e-4', factor: 'C1_TE', controlRef: 'm038:polar_aoa4p06_nx60',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 4.06,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', useTmrBc: true, geometryVariant: 'NASA_TMR_REVISED_SHARP_TE',
    teGap: 2.5e-4,
    momentumTol: 5e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 280,
    note: 'Isolate sharp TE (2.5e-4c) vs classic open TE (2.52e-3c) at AoA=4.06'
  },
  {
    id: 'c1_aoa10_sharp_g2p5e-4', factor: 'C1_TE', controlRef: 'm038:polar_aoa10p12_nx60',
    nx: 60, ny: 55, R: 10, h1: 5e-5, g: 1.22, aoa: 10.12,
    turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND', useTmrBc: true, geometryVariant: 'NASA_TMR_REVISED_SHARP_TE',
    teGap: 2.5e-4,
    momentumTol: 1e-3, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 300,
    note: 'Isolate sharp TE (2.5e-4c) vs classic open TE (2.52e-3c) at AoA=10.12'
  }
];

function applyPointVortexFarfield(mesh: any, aoaDeg: number, clEst: number) {
  const aoaRad = (aoaDeg * Math.PI) / 180.0;
  const cosA = Math.cos(aoaRad);
  const sinA = Math.sin(aoaRad);
  const gamma = 0.5 * UINF * CHORD * clEst; // positive CL => clockwise circulation (negative z)
  const x0 = 0.25 * CHORD;
  const y0 = 0.0;
  const inv2Pi = 1.0 / (2.0 * Math.PI);

  let modInlet = 0;
  let modOutlet = 0;
  for (const f of mesh.faces) {
    if (f.neighborCellId !== -1) continue;
    if (f.boundaryType !== 'INLET' && f.boundaryType !== 'OUTLET') continue;
    const dx = f.centroid.x - x0;
    const dy = f.centroid.y - y0;
    const r2 = Math.max(dx * dx + dy * dy, 1e-6);
    // Clockwise vortex for +CL: u_v = +Gamma/(2*pi) * dy/r^2, v_v = -Gamma/(2*pi) * dx/r^2
    const uLoc = UINF * cosA + gamma * inv2Pi * (dy / r2);
    const vLoc = UINF * sinA - gamma * inv2Pi * (dx / r2);
    const speed2 = uLoc * uLoc + vLoc * vLoc;
    const pLoc = 0.5 * RHO * (UINF * UINF - speed2); // Bernoulli farfield pressure relative to p_inf=0
    if (f.boundaryType === 'INLET') {
      f.u_bc = uLoc;
      f.v_bc = vLoc;
      f.w_bc = 0.0;
      modInlet++;
    } else if (f.boundaryType === 'OUTLET') {
      f.p_bc = pLoc;
      modOutlet++;
    }
  }
  return { gamma, clEst, modInlet, modOutlet };
}

function runCase(spec: PhaseCCaseSpec) {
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

  let vortexInfo: Record<string, unknown> | null = null;
  if (spec.useVortexFarfieldBc) {
    vortexInfo = applyPointVortexFarfield(mesh, spec.aoa, 1.08);
  }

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
      momentumTol: spec.momentumTol,
      continuityTol: spec.continuityTol,
      turbulenceOuterTol: spec.turbulenceOuterTol,
      maxIterations: spec.maxIterations,
      strictSteadyConvergence: true,
      underRelaxationVelocity: spec.urV ?? 0.5,
      underRelaxationPressure: spec.urP ?? 0.2,
      ...(spec.centralBeta !== undefined ? { centralDifferenceBlendingFactor: spec.centralBeta } : {})
    } as any,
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
    wallMode: spec.wallTreatment === 'LAMINAR' ? 'LAMINAR' : (spec.wallTreatment === 'LOG_LAW_WALL_FUNCTIONS' ? 'LOG_LAW_WALL_FUNCTIONS' : (spec.wallTreatment === 'WALL_RESOLVED_LOW_RE' ? 'WALL_RESOLVED_LOW_RE' : 'AUTOMATIC_ALL_YPLUS'))
  });

  // Compute peak nut/mu and radial nut profile stats
  let maxNutOverMu = 0;
  let maxNutCell = -1;
  let clippedCells = 0;
  for (let c = 0; c < mesh.cells.length; c++) {
    const r = (sol.turbulence?.nut?.[c] ?? 0) / MU;
    if (r > maxNutOverMu) {
      maxNutOverMu = r;
      maxNutCell = c;
    }
    if (r >= 9999.9) clippedCells++;
  }
  const maxNutPos = maxNutCell >= 0 ? mesh.cells[maxNutCell].centroid : null;

  // Farfield radial cell stretch stats (last 3 radial layers ratio)
  const ladson = summarizeLadsonBandAtAlpha(spec.aoa, 0.3);
  const momConv = (sol.convergenceAudit as any)?.momentumConvectionDiscretization ?? (sol.convergenceAudit as any)?.momentumConvection ?? null;
  const steady = sol.convergenceAudit?.steadyConvergenceAudit ?? null;

  // Outer-ring pressure & velocity magnitude summary
  let ffPMin = Infinity, ffPMax = -Infinity, ffOutMass = 0, ffInMass = 0;
  for (let f = 0; f < mesh.faces.length; f++) {
    const face = mesh.faces[f];
    if (face.neighborCellId !== -1) continue;
    if (face.boundaryType === 'INLET' || face.boundaryType === 'OUTLET') {
      const pf = sol.pressure[face.ownerCellId];
      if (pf < ffPMin) ffPMin = pf;
      if (pf > ffPMax) ffPMax = pf;
      const flux = sol.faceFluxes?.[f] ?? 0;
      if (flux < 0) ffInMass += -flux;
      else ffOutMass += flux;
    }
  }

  const record = {
    id: spec.id,
    factor: spec.factor,
    controlRef: spec.controlRef,
    note: spec.note,
    elapsedMs: Date.now() - t0,
    config: spec,
    vortexInfo,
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
      maxNutCell,
      maxNutPos,
      nutClippedCount: clippedCells,
      farfieldPressureRangePa: [ffPMin, ffPMax],
      farfieldMassImbalance: ffOutMass - ffInMass,
      momentumConvection: momConv,
      steadyConvergenceAudit: steady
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
    ladsonRef: ladson
  };

  fs.writeFileSync(path.join(OUT_DIR, `${spec.id}.json`), JSON.stringify(record, null, 2) + '\n', 'utf8');
  const bStr = audit.chordwiseBuckets.map(b => `${b.id}:${b.cdPressure.toFixed(5)}`).join(' ');
  console.log(
    `[M039_C] ${spec.id} (${(record.elapsedMs / 1000).toFixed(1)}s) state=${sol.terminalState} it=${sol.totalIterations} ` +
    `CL=${record.cl.toFixed(5)} CD=${record.cd.toFixed(6)} (cdP=${record.cdPressure.toFixed(6)}[te=${record.cdTeBasePressure.toFixed(6)}], cdV=${record.cdViscous.toFixed(6)}) ` +
    `nutMax/mu=${maxNutOverMu.toFixed(1)} clip=${clippedCells} gEff=${report.growthRateEffective.toFixed(4)} | ${bStr}`
  );
}

function main() {
  const arg = process.argv[2] ?? 'list';
  if (arg === 'list') {
    for (const c of PHASE_C_CASES) {
      const done = fs.existsSync(path.join(OUT_DIR, `${c.id}.json`)) ? 'DONE' : 'PEND';
      console.log(`[${done}] ${c.factor} ${c.id} — ${c.note}`);
    }
    return;
  }
  if (arg === 'summary') {
    for (const c of PHASE_C_CASES) {
      const p = path.join(OUT_DIR, `${c.id}.json`);
      if (!fs.existsSync(p)) continue;
      const r = JSON.parse(fs.readFileSync(p, 'utf8'));
      console.log(
        `${r.id.padEnd(28)} CL=${r.cl.toFixed(5)} CD=${r.cd.toFixed(6)} cdP=${r.cdPressure.toFixed(6)} te=${r.cdTeBasePressure.toFixed(6)} cdV=${r.cdViscous.toFixed(6)} nutMax=${r.solver.maxNutOverMu.toFixed(1)} it=${r.solver.totalIterations} ${r.solver.terminalState}`
      );
    }
    return;
  }
  const spec = PHASE_C_CASES.find(c => c.id === arg);
  if (!spec) throw new Error(`Unknown Phase C caseId: ${arg}`);
  runCase(spec);
}

main();
