/**
 * SECP Phase 4 CFD — Mission M038
 * Fast Diagnostic Probe:
 *   1. Exact M037 reproduction at h1=5e-6: WALL_RESOLVED_LOW_RE vs AUTOMATIC_ALL_YPLUS (LINEAR_UPWIND, 0.5/0.2)
 *   2. Check why CONVERGED_UNQUALIFIED occurred at fine h1 and whether tight tol achieves CONVERGED/VALID
 *   3. Test nx=40 vs nx=80 at AoA=0, 4.06, 10.12 with LINEAR_UPWIND + TMR inflow (0.052%, 0.009) vs FOU
 *   4. Sharp TE (teGap=1e-5) divergence forensics
 */

import { initializeAuthorityHandshake } from '../../src/engine/simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../src/engine/cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../src/engine/crossdomain/DomainBindingTestUtility';
import { runIndependentForceAudit } from '../../src/engine/cfd3d/diagnostics/IndependentForceAudit';

initializeAuthorityHandshake();

const RHO = 1.225;
const MU = 2.041666666666667e-7; // Re = 6e6 for c = 1, U_inf = 1
const UINF = 1.0;
const CHORD = 1.0;
const SPAN = 0.2;
const REF_AREA = CHORD * SPAN;

function runProbe(label: string, opts: {
  nx: number;
  ny: number;
  R?: number;
  h1: number;
  g?: number;
  aoa: number;
  wallTreatment: 'AUTOMATIC_ALL_YPLUS' | 'WALL_RESOLVED_LOW_RE';
  upwindScheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD';
  useTmrBc: boolean;
  momentumTol?: number;
  continuityTol?: number;
  turbulenceOuterTol?: number;
  maxIterations?: number;
  strictSteadyConvergence?: boolean;
  urV?: number;
  urP?: number;
}) {
  const t0 = Date.now();
  const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: CHORD,
    span: SPAN,
    farFieldRadius: opts.R ?? 10,
    numSurfacePoints: opts.nx,
    numNormalLayers: opts.ny,
    numSpanwiseLayers: 1,
    firstCellHeight: opts.h1,
    growthRate: opts.g ?? 1.22,
    freestreamSpeedMS: UINF,
    angleOfAttackDeg: opts.aoa,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: 1.5,
    cornerMiterOffset: true,
    geometryVariant: 'CLASSIC_OPEN_TE'
  });
  const fluid = { densityKgM3: RHO, viscosityPaS: MU };
  const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);
  const bcSpec = opts.useTmrBc
    ? ({ wallTurbulenceIntensity: 0.052, inletEddyViscosityRatio: 0.009 } as any)
    : undefined;

  const sol = Fvm3DNavierStokesSolver.solve(
    binding,
    {
      turbulenceScheme: 'SST_K_OMEGA',
      useTurbulenceModel: true,
      wallTreatment: opts.wallTreatment,
      upwindScheme: opts.upwindScheme,
      momentumTol: opts.momentumTol ?? 1e-2,
      continuityTol: opts.continuityTol ?? 1e-4,
      ...(opts.turbulenceOuterTol !== undefined ? { turbulenceOuterTol: opts.turbulenceOuterTol } : {}),
      maxIterations: opts.maxIterations ?? 300,
      ...(opts.strictSteadyConvergence !== undefined ? { strictSteadyConvergence: opts.strictSteadyConvergence } : {}),
      underRelaxationVelocity: opts.urV ?? 0.5,
      underRelaxationPressure: opts.urP ?? 0.2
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
    aoaDeg: opts.aoa,
    chord: CHORD,
    referenceAreaM2: REF_AREA,
    wallMode: opts.wallTreatment
  });

  let maxNutOverMu = 0;
  let maxWallAdjNutOverMu = 0;
  let minWallOmega = Infinity;
  let maxWallOmega = 0;
  const wallCells = new Set<number>();
  for (const f of mesh.faces) {
    if (f.boundaryType === 'WALL' || f.boundaryType === 'WALL_NO_SLIP') {
      wallCells.add(f.ownerCellId);
    }
  }
  for (let c = 0; c < mesh.cells.length; c++) {
    const r = sol.turbulence.nut[c] / MU;
    if (r > maxNutOverMu) maxNutOverMu = r;
    if (wallCells.has(c)) {
      if (r > maxWallAdjNutOverMu) maxWallAdjNutOverMu = r;
      if (sol.turbulence.omega[c] < minWallOmega) minWallOmega = sol.turbulence.omega[c];
      if (sol.turbulence.omega[c] > maxWallOmega) maxWallOmega = sol.turbulence.omega[c];
    }
  }

  const dtS = ((Date.now() - t0) / 1000).toFixed(2);
  const sc = sol.steadyConvergenceAudit;
  console.log(`\n=== PROBE [${label}] (${dtS}s, cells=${mesh.cells.length}) ===`);
  console.log(JSON.stringify({
    converged: sol.converged,
    terminalState: sol.terminalState,
    numericalStatus: sol.numericalStatus,
    iters: sol.totalIterations,
    cl: +audit.coefficients.clTotal.toFixed(6),
    cd: +audit.coefficients.cdTotal.toFixed(6),
    cdP: +audit.coefficients.cdPressure.toFixed(6),
    cdTeBase: +audit.coefficients.cdTeBasePressure.toFixed(6),
    cdNonBaseP: +audit.coefficients.cdNonBasePressure.toFixed(6),
    cdV: +audit.coefficients.cdViscous.toFixed(6),
    ypMean: +audit.yPlus.mean.toFixed(3),
    ypMax: +audit.yPlus.max.toFixed(3),
    maxNutOverMu: +maxNutOverMu.toFixed(2),
    maxWallAdjNutOverMu: +maxWallAdjNutOverMu.toFixed(4),
    wallOmegaRange: [minWallOmega.toExponential(3), maxWallOmega.toExponential(3)],
    contRes: sol.finalContinuityResidual.toExponential(3),
    momRes: sol.finalMomentumResidual.toExponential(3),
    kRes: sc?.metrics.kResidual?.toExponential(3),
    omRes: sc?.metrics.omegaResidual?.toExponential(3),
    kPde: sc?.metrics.kPdeResidual?.toExponential(3),
    omPde: sc?.metrics.omegaPdeResidual?.toExponential(3),
    nutUpd: sc?.metrics.nutFieldUpdate?.toExponential(3),
    cmRel: sc?.metrics.cmRelativeWindowChange?.toExponential(3),
    steadyStatus: sc?.status,
    failureReasons: sc?.failureReasons
  }));
}

// 1. Reproduce M037 nw_h5e-6_lowRe (cdV=0.00936) vs AUTOMATIC_ALL_YPLUS at identical h1=5e-6
runProbe('1a_M037_h5e-6_lowRe', {
  nx: 40, ny: 72, h1: 5e-6, aoa: 0,
  wallTreatment: 'WALL_RESOLVED_LOW_RE',
  upwindScheme: 'LINEAR_UPWIND',
  useTmrBc: false,
  momentumTol: 1e-2, continuityTol: 1e-4, maxIterations: 300
});
runProbe('1b_M037_h5e-6_allYplus', {
  nx: 40, ny: 72, h1: 5e-6, aoa: 0,
  wallTreatment: 'AUTOMATIC_ALL_YPLUS',
  upwindScheme: 'LINEAR_UPWIND',
  useTmrBc: false,
  momentumTol: 1e-2, continuityTol: 1e-4, maxIterations: 300
});

// 2. Check tight tol + TMR inflow at AoA=0 (nx=40 vs nx=80)
runProbe('2a_aoa0_nx40_h5e-5_LUD_TMR_tight', {
  nx: 40, ny: 55, h1: 5e-5, aoa: 0,
  wallTreatment: 'AUTOMATIC_ALL_YPLUS',
  upwindScheme: 'LINEAR_UPWIND',
  useTmrBc: true,
  momentumTol: 1e-4, continuityTol: 1e-5, turbulenceOuterTol: 1e-3, maxIterations: 300, strictSteadyConvergence: true
});
runProbe('2b_aoa0_nx80_h5e-5_LUD_TMR_tight', {
  nx: 80, ny: 55, h1: 5e-5, aoa: 0,
  wallTreatment: 'AUTOMATIC_ALL_YPLUS',
  upwindScheme: 'LINEAR_UPWIND',
  useTmrBc: true,
  momentumTol: 1e-4, continuityTol: 1e-5, turbulenceOuterTol: 1e-3, maxIterations: 300, strictSteadyConvergence: true
});

// 3. Check AoA=4.06 and AoA=10.12 with nx=80 + LINEAR_UPWIND + TMR inflow
runProbe('3a_aoa4.06_nx80_h5e-5_LUD_TMR', {
  nx: 80, ny: 55, h1: 5e-5, aoa: 4.06,
  wallTreatment: 'AUTOMATIC_ALL_YPLUS',
  upwindScheme: 'LINEAR_UPWIND',
  useTmrBc: true,
  momentumTol: 1e-3, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 300, strictSteadyConvergence: true
});
runProbe('3b_aoa10.12_nx80_h5e-5_LUD_TMR', {
  nx: 80, ny: 55, h1: 5e-5, aoa: 10.12,
  wallTreatment: 'AUTOMATIC_ALL_YPLUS',
  upwindScheme: 'LINEAR_UPWIND',
  useTmrBc: true,
  momentumTol: 1e-3, continuityTol: 1e-5, turbulenceOuterTol: 5e-3, maxIterations: 350, strictSteadyConvergence: true
});

// 4. Sharp TE divergence forensics
{
  const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012', chord: CHORD, span: SPAN, farFieldRadius: 10,
    numSurfacePoints: 40, numNormalLayers: 55, numSpanwiseLayers: 1,
    firstCellHeight: 5e-5, growthRate: 1.22, freestreamSpeedMS: UINF, angleOfAttackDeg: 0,
    farFieldUniformBlend: 0.6, leadingEdgeClusterStrength: 1.5,
    cornerMiterOffset: true, geometryVariant: 'NASA_TMR_REVISED_SHARP_TE', trailingEdgeGapFraction: 1e-5
  });
  const fluid = { densityKgM3: RHO, viscosityPaS: MU };
  const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);
  const teFace = mesh.faces.find(f => f.boundaryType.startsWith('WALL') && f.centroid.x > 0.99 && Math.abs(f.normal.x) > 0.7);
  const teOwner = teFace ? mesh.cells[teFace.ownerCellId] : null;
  let minVol = Infinity, maxVol = 0;
  for (const c of mesh.cells) {
    if (c.volume < minVol) minVol = c.volume;
    if (c.volume > maxVol) maxVol = c.volume;
  }
  const sol = Fvm3DNavierStokesSolver.solve(
    binding,
    { turbulenceScheme: 'SST_K_OMEGA', useTurbulenceModel: true, wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', momentumTol: 0.01, underRelaxationVelocity: 0.5, underRelaxationPressure: 0.2, maxIterations: 20 },
    undefined,
    REF_AREA, UINF
  );
  console.log('\n=== PROBE [4_teGap_1e-5_forensics] ===');
  console.log(JSON.stringify({
    teFaceArea: teFace?.area,
    teOwnerVolume: teOwner?.volume,
    meshMinVolume: minVol,
    meshMaxVolume: maxVol,
    volRatioMaxOverMin: +(maxVol / Math.max(minVol, 1e-30)).toFixed(1),
    terminalState: sol.terminalState,
    terminationReason: sol.terminationReason,
    totalIterations: sol.totalIterations,
    history: sol.iterationHistory
  }));
}
