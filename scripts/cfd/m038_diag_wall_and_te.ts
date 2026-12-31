/**
 * SECP Phase 4 CFD — Mission M038
 * Fast Diagnostic Batch 1:
 *   - Sharp TE (teGap=1e-5) divergence forensics (first 20 iters + min/max vol ratio)
 *   - Fine h1=1e-5 & h1=5e-5 strictSteadyConvergence audit inspection
 *   - Low-Re vs ALL_YPLUS at h1=1e-5
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { initializeAuthorityHandshake } from '../../src/engine/simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../src/engine/cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../src/engine/crossdomain/DomainBindingTestUtility';
import { runIndependentForceAudit } from '../../src/engine/cfd3d/diagnostics/IndependentForceAudit';

initializeAuthorityHandshake();

const RHO = 1.225;
const MU = 2.041666666666667e-7; // Re = 6e6 for c=1, U=1
const UINF = 1.0;
const CHORD = 1.0;
const SPAN = 0.2;
const REF_AREA = CHORD * SPAN;

function runDiagCase(id: string, opts: {
  nx: number; ny: number; h1: number; aoa: number;
  wallTreatment: 'AUTOMATIC_ALL_YPLUS' | 'WALL_RESOLVED_LOW_RE';
  upwindScheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND';
  useTmrBc: boolean;
  momentumTol: number;
  continuityTol: number;
  turbulenceOuterTol?: number;
  maxIterations: number;
  strictSteadyConvergence: boolean;
  geometryVariant?: 'CLASSIC_OPEN_TE' | 'NASA_TMR_REVISED_SHARP_TE';
  teGap?: number;
}) {
  const t0 = Date.now();
  const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012', chord: CHORD, span: SPAN, farFieldRadius: 10,
    numSurfacePoints: opts.nx, numNormalLayers: opts.ny, numSpanwiseLayers: 1,
    firstCellHeight: opts.h1, growthRate: 1.22, freestreamSpeedMS: UINF,
    angleOfAttackDeg: opts.aoa, farFieldUniformBlend: 0.6, leadingEdgeClusterStrength: 1.5,
    cornerMiterOffset: true,
    geometryVariant: opts.geometryVariant ?? 'CLASSIC_OPEN_TE',
    ...(opts.teGap !== undefined ? { trailingEdgeGapFraction: opts.teGap } : {})
  });

  let minVol = Infinity, maxVol = 0;
  for (const c of mesh.cells) {
    if (c.volume < minVol) minVol = c.volume;
    if (c.volume > maxVol) maxVol = c.volume;
  }
  const teFace = mesh.faces.find(f => f.boundaryType.startsWith('WALL') && f.centroid.x > 0.99 && Math.abs(f.normal.x) > 0.7);
  const teOwner = teFace ? mesh.cells[teFace.ownerCellId] : null;

  const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });
  const bcSpec = opts.useTmrBc ? ({ wallTurbulenceIntensity: 0.052, inletEddyViscosityRatio: 0.009 } as any) : undefined;
  const sol = Fvm3DNavierStokesSolver.solve(
    binding,
    {
      turbulenceScheme: 'SST_K_OMEGA',
      useTurbulenceModel: true,
      wallTreatment: opts.wallTreatment,
      upwindScheme: opts.upwindScheme,
      momentumTol: opts.momentumTol,
      continuityTol: opts.continuityTol,
      ...(opts.turbulenceOuterTol !== undefined ? { turbulenceOuterTol: opts.turbulenceOuterTol } : {}),
      maxIterations: opts.maxIterations,
      strictSteadyConvergence: opts.strictSteadyConvergence,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2
    },
    bcSpec,
    REF_AREA,
    UINF
  );

  const audit = runIndependentForceAudit({
    mesh, pressure: sol.pressure, u: sol.velocity.u, v: sol.velocity.v, w: sol.velocity.w,
    rho: RHO, mu: MU, uInf: UINF, aoaDeg: opts.aoa, chord: CHORD, referenceAreaM2: REF_AREA,
    wallMode: opts.wallTreatment
  });

  const wallCells = new Set<number>();
  for (const f of mesh.faces) {
    if (f.boundaryType.startsWith('WALL')) wallCells.add(f.ownerCellId);
  }
  let minWallOm = Infinity, maxWallOm = 0;
  for (const cid of wallCells) {
    const om = sol.turbulence.omega[cid];
    if (om < minWallOm) minWallOm = om;
    if (om > maxWallOm) maxWallOm = om;
  }

  return {
    id,
    elapsedMs: Date.now() - t0,
    meshStats: {
      numCells: mesh.cells.length,
      maxNO: report.quality.maxNonOrthogonalityDeg,
      maxSkew: report.quality.maxSkewness,
      teFaceArea: teFace?.area ?? null,
      teOwnerVolume: teOwner?.volume ?? null,
      meshMinVol: minVol,
      meshMaxVol: maxVol,
      volRatio: maxVol / Math.max(minVol, 1e-30)
    },
    terminalState: sol.terminalState,
    terminationReason: sol.terminationReason,
    numericalStatus: sol.numericalStatus,
    converged: sol.converged,
    totalIterations: sol.totalIterations,
    cl: audit.coefficients.clTotal,
    cd: audit.coefficients.cdTotal,
    cdPressure: audit.coefficients.cdPressure,
    cdTeBasePressure: audit.coefficients.cdTeBasePressure,
    cdNonBasePressure: audit.coefficients.cdNonBasePressure,
    cdViscous: audit.coefficients.cdViscous,
    yPlusMean: audit.yPlus.mean,
    yPlusMax: audit.yPlus.max,
    wallOmegaRange: [minWallOm, maxWallOm],
    steadyConvergenceAudit: sol.steadyConvergenceAudit,
    iterationHistoryTail: sol.iterationHistory.slice(-10)
  };
}

const outDir = path.join(process.cwd(), 'm038_evidence', 'diagnostics');
fs.mkdirSync(outDir, { recursive: true });

const results = [
  runDiagCase('te_sharp_1e-5_forensics', {
    nx: 40, ny: 55, h1: 5e-5, aoa: 0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND',
    useTmrBc: true, momentumTol: 1e-2, continuityTol: 1e-4, maxIterations: 20, strictSteadyConvergence: false,
    geometryVariant: 'NASA_TMR_REVISED_SHARP_TE', teGap: 1e-5
  }),
  runDiagCase('aoa0_nx40_h5e-5_strict_tight', {
    nx: 40, ny: 55, h1: 5e-5, aoa: 0,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND',
    useTmrBc: true, momentumTol: 1e-4, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 250, strictSteadyConvergence: true
  }),
  runDiagCase('aoa0_nx40_h1e-5_lowRe_prepatch', {
    nx: 40, ny: 65, h1: 1e-5, aoa: 0,
    wallTreatment: 'WALL_RESOLVED_LOW_RE', upwindScheme: 'LINEAR_UPWIND',
    useTmrBc: true, momentumTol: 1e-2, continuityTol: 1e-4, maxIterations: 200, strictSteadyConvergence: false
  })
];

fs.writeFileSync(path.join(outDir, 'diag_batch1.json'), JSON.stringify(results, null, 2) + '\n', 'utf8');
for (const r of results) {
  console.log(`[DIAG1] ${r.id}: state=${r.terminalState} iters=${r.totalIterations} cd=${r.cd.toFixed(6)} cdP=${r.cdPressure.toFixed(6)} cdV=${r.cdViscous.toFixed(6)} wallOm=[${r.wallOmegaRange[0].toExponential(2)},${r.wallOmegaRange[1].toExponential(2)}] reasons=${JSON.stringify(r.steadyConvergenceAudit?.failureReasons)}`);
}
