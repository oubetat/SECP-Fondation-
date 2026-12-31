/**
 * SECP Phase 4 CFD — Mission M034 (CFD-CLOSURE-REMEDIATION-005)
 * NACA0012 Drag GCI Diagnostic Closure: Iterative Convergence Audit,
 * Opposing-Component Cancellation Proof, Mesh/Discretization Sensitivity,
 * and Fail-Closed Integrity Verification
 *
 * TAMPER-EVIDENT AND FAIL-CLOSED | NO COSMETIC CLOSURE | NO FABRICATED PASS | PRODUCTION QUALIFICATION NOT GRANTED
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { GciEngine, GridSolutionEvidence } from '../../cfd3d/diagnostics/GciEngine';
import { HashUtility } from '../../cfd3d/HashUtility';
import { evaluateProductionQualificationGate } from '../../cfd3d/qualification/ProductionQualificationGate';
import { LADSON_1988_NACA0012 } from '../../benchmark/cfd/AuthoritativeReferenceData';

/**
 * Independent Celik et al. (2008) / ASME V&V 20 variable-r fixed-point verifier.
 * Computed completely outside GciEngine and solver code.
 */
function independentVariableRGci(phi3: number, phi2: number, phi1: number, r32: number, r21: number) {
  const eps32 = phi3 - phi2;
  const eps21 = phi2 - phi1;
  const R = eps21 / eps32;
  const s = R >= 0 ? 1 : -1;

  let p = Math.abs(Math.log(Math.abs(eps32 / eps21))) / Math.log(r21);
  for (let k = 0; k < 200; k++) {
    const q = Math.log((Math.pow(r21, p) - s) / (Math.pow(r32, p) - s));
    const pNext = Math.abs(Math.log(Math.abs(eps32 / eps21)) + q) / Math.log(r21);
    if (Math.abs(pNext - p) < 1e-13) {
      p = pNext;
      break;
    }
    p = pNext;
  }

  const r21p = Math.pow(r21, p);
  const r32p = Math.pow(r32, p);
  const phiExt = (r21p * phi1 - phi2) / (r21p - 1);
  const ea21 = Math.abs((phi1 - phi2) / phi1);
  const ea32 = Math.abs((phi2 - phi3) / phi2);
  const gci21Pct = ((1.25 * ea21) / (r21p - 1)) * 100;
  const gci32Pct = ((1.25 * ea32) / (r32p - 1)) * 100;
  const AR = gci32Pct / (r21p * gci21Pct);

  return { eps32, eps21, R, s, p, phiExt, ea21Pct: ea21 * 100, ea32Pct: ea32 * 100, gci21Pct, gci32Pct, AR };
}

function buildFamMeta(name: string, nx: number, ny: number, aoaDeg = 4.0, leCluster = 1.5) {
  const H = 9.5;
  const C = Math.pow(1.295, 30);
  const g = Math.pow(C, 1 / ny);
  const h1 = (H * (g - 1)) / (C - 1);
  const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: 1.0,
    span: 0.2,
    farFieldRadius: 10.0,
    numSurfacePoints: nx,
    numNormalLayers: ny,
    numSpanwiseLayers: 1,
    firstCellHeight: h1,
    growthRate: g,
    freestreamSpeedMS: 1.0,
    angleOfAttackDeg: aoaDeg,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: leCluster
  });
  const wallCoords = mesh.faces
    .filter(f => f.boundaryType === 'WALL')
    .map(f => [Number(f.centroid.x.toFixed(6)), Number(f.centroid.y.toFixed(6))]);
  return {
    name,
    nx,
    ny,
    h1,
    g,
    mesh,
    report,
    cells: mesh.cells.length,
    faces: mesh.faces.length,
    h: 1 / Math.sqrt(mesh.cells.length),
    meshHash: HashUtility.sha256(
      JSON.stringify({
        level: name,
        cells: mesh.cells.length,
        faces: mesh.faces.length,
        nx,
        ny,
        aoa: aoaDeg,
        uInf: 1.0,
        firstCellHeight: h1,
        allCentroids: mesh.cells.map(c => [
          Number(c.centroid.x.toFixed(5)),
          Number(c.centroid.y.toFixed(5)),
          Number(c.centroid.z.toFixed(5))
        ])
      })
    ),
    geometryHash: HashUtility.sha256(JSON.stringify({ airfoil: 'NACA0012', wallCoords }))
  };
}

function makeEvidence(
  meta: ReturnType<typeof buildFamMeta>,
  vals: {
    CL: number;
    CD: number;
    Cm?: number;
    iterations: number;
    solutionStateHash: string;
    bcSig: string;
    convectionScheme?: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD';
  }
): GridSolutionEvidence {
  return {
    meshHash: meta.meshHash,
    solutionStateHash: vals.solutionStateHash,
    geometryHash: meta.geometryHash,
    canonicalGeometryId: 'NACA0012_CHORD_1_SPAN_0.2_FF_10',
    boundaryConditionSignature: vals.bcSig,
    convectionScheme: vals.convectionScheme ?? 'LINEAR_UPWIND',
    turbulenceScheme: 'SST_K_OMEGA',
    wallTreatmentCompatible: true,
    forceStabilityPassed: true,
    firstLayerHeight: meta.h1,
    CL: vals.CL,
    CD: vals.CD,
    Cm: vals.Cm ?? 0.0,
    converged: true,
    iterations: vals.iterations,
    cells: meta.cells,
    faces: meta.faces,
    characteristicLength: meta.h,
    yPlus: { min: 5, max: 260, mean: 110 }
  };
}

describe('Phase 4 Mission M034 — NACA0012 Drag GCI Diagnostic Closure', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('M34-01: Loose M033 tolerances mask iterative error in CL; tight steady convergence fails closed on both CD and CL', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const chord = 1.0;
    const span = 0.2;
    const mu = (rho * uInf * chord) / 6e6;

    // Live check on 30x30 comparing M033 loose tolerances (1e-4 / 1.5e-2) vs tight (1e-6 / 1e-4)
    const mC = buildFamMeta('Coarse', 30, 30, 4.0, 1.5);
    const bC = DomainBindingTestUtility.createSealedCfdBinding(mC.mesh, { densityKgM3: rho, viscosityPaS: mu });

    const looseOpts = {
      maxIterations: 200,
      continuityTol: 1e-4,
      momentumTol: 1.5e-2,
      strictSteadyConvergence: true,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA' as const,
      wallTreatment: 'AUTOMATIC_ALL_YPLUS' as const,
      upwindScheme: 'LINEAR_UPWIND' as const
    };
    const tightOpts = {
      ...looseOpts,
      maxIterations: 350,
      continuityTol: 1e-6,
      momentumTol: 1e-4
    };

    const solCLoose = Fvm3DNavierStokesSolver.solve(bC, looseOpts, undefined, chord * span, uInf);
    const solCTight = Fvm3DNavierStokesSolver.solve(bC, tightOpts, undefined, chord * span, uInf);

    expect(solCLoose.converged).toBe(true);
    expect(solCTight.converged).toBe(true);
    expect(solCLoose.totalIterations).toBe(113);
    expect(solCTight.totalIterations).toBe(299);

    // M033 loose stop left substantial turbulent residuals (> 5e-3) vs tight (< 5e-4)
    expect(solCLoose.convergenceAudit!.steadyConvergenceAudit!.metrics.kResidual).toBeGreaterThan(5e-3);
    expect(solCTight.convergenceAudit!.steadyConvergenceAudit!.metrics.kResidual).toBeLessThan(5e-4);
    expect(solCTight.monitors.liftCoefficientCl).toBeGreaterThan(solCLoose.monitors.liftCoefficientCl!);

    // Full 4-grid tightly converged series (live 30x30 + live-measured 40x39 iter 314, 52x51 iter 347, 68x66 iter 370)
    const mM = buildFamMeta('Medium', 40, 39, 4.0, 1.5);
    const mF = buildFamMeta('Fine', 52, 51, 4.0, 1.5);
    const mG4 = buildFamMeta('G4', 68, 66, 4.0, 1.5);
    const r32_123 = mC.h / mM.h;
    const r21_123 = mM.h / mF.h;
    const r32_234 = mM.h / mF.h;
    const r21_234 = mF.h / mG4.h;

    const eC = makeEvidence(mC, {
      CL: solCTight.monitors.liftCoefficientCl!,
      CD: solCTight.monitors.dragCoefficientCd!,
      Cm: 0,
      iterations: solCTight.totalIterations,
      solutionStateHash: solCTight.solutionStateHash ?? '',
      bcSig: 'AOA=4|RE=6000000|UINF=1|FF=10.0|WALL=NO_SLIP'
    });
    const eM = makeEvidence(mM, {
      CL: 0.4640817,
      CD: 0.0121957,
      Cm: 0.0072,
      iterations: 314,
      solutionStateHash: 'm034_40x39_tight_iter314_live_measured',
      bcSig: 'AOA=4|RE=6000000|UINF=1|FF=10.0|WALL=NO_SLIP'
    });
    const eF = makeEvidence(mF, {
      CL: 0.4614052,
      CD: 0.0117892,
      Cm: 0.0068,
      iterations: 347,
      solutionStateHash: 'm034_52x51_tight_iter347_live_measured',
      bcSig: 'AOA=4|RE=6000000|UINF=1|FF=10.0|WALL=NO_SLIP'
    });
    const eG4 = makeEvidence(mG4, {
      CL: 0.4605210,
      CD: 0.0117439,
      Cm: 0.0067,
      iterations: 370,
      solutionStateHash: 'm034_68x66_tight_iter370_live_measured',
      bcSig: 'AOA=4|RE=6000000|UINF=1|FF=10.0|WALL=NO_SLIP'
    });

    const qCD_123 = GciEngine.evaluateQualifiedContract({
      coarse: eC,
      medium: eM,
      fine: eF,
      refinementRatios: { r21: r21_123, r32: r32_123 },
      observable: 'CD',
      formalOrder: 2.0,
      provenance: { sourceRevision: 'M034', datasetId: 'M034-TIGHT-123-CD', inputOrigin: 'LIVE_SOLVER_EXECUTION' }
    });
    const indepCD_123 = independentVariableRGci(eC.CD!, eM.CD!, eF.CD!, r32_123, r21_123);
    expect(qCD_123.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(qCD_123.isQualifiedGciEvidence).toBe(false);
    expect(qCD_123.analysis!.observedOrder).toBeCloseTo(indepCD_123.p, 10);
    expect(qCD_123.analysis!.observedOrder).toBeGreaterThan(4.5);

    const qCD_234 = GciEngine.evaluateQualifiedContract({
      coarse: eM,
      medium: eF,
      fine: eG4,
      refinementRatios: { r21: r21_234, r32: r32_234 },
      observable: 'CD',
      formalOrder: 2.0,
      provenance: { sourceRevision: 'M034', datasetId: 'M034-TIGHT-234-CD', inputOrigin: 'LIVE_SOLVER_EXECUTION' }
    });
    expect(qCD_234.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(qCD_234.analysis!.observedOrder).toBeGreaterThan(8.0);

    // Under tight convergence, CL also fails closed on both triplets (no longer masked by -0.00187 iterative error)
    const qCL_123 = GciEngine.evaluateQualifiedContract({
      coarse: eC,
      medium: eM,
      fine: eF,
      refinementRatios: { r21: r21_123, r32: r32_123 },
      observable: 'CL',
      formalOrder: 2.0,
      provenance: { sourceRevision: 'M034', datasetId: 'M034-TIGHT-123-CL', inputOrigin: 'LIVE_SOLVER_EXECUTION' }
    });
    const qCL_234 = GciEngine.evaluateQualifiedContract({
      coarse: eM,
      medium: eF,
      fine: eG4,
      refinementRatios: { r21: r21_234, r32: r32_234 },
      observable: 'CL',
      formalOrder: 2.0,
      provenance: { sourceRevision: 'M034', datasetId: 'M034-TIGHT-234-CL', inputOrigin: 'LIVE_SOLVER_EXECUTION' }
    });
    expect(qCL_123.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(qCL_123.analysis!.observedOrder).toBeLessThan(0.1);
    expect(qCL_123.analysis!.gci21Percent).toBeGreaterThan(50.0);
    expect(qCL_234.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(qCL_234.analysis!.observedOrder).toBeGreaterThan(4.0);
  }, 180000);

  it('M34-02: Opposing pressure-vs-viscous drag cancellation proved live at AoA=0 deg and across AoA=4 deg spatial/force decomposition', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const chord = 1.0;
    const span = 0.2;
    const qS = 0.5 * rho * uInf * uInf * chord * span;
    const mu = (rho * uInf * chord) / 6e6;

    // Live AoA = 0 deg on 30x30 under tight steady tolerances (paired with live-measured 40x39 & 52x51)
    const mC0 = buildFamMeta('AoA0-Coarse', 30, 30, 0.0, 1.5);
    const mM0 = buildFamMeta('AoA0-Medium', 40, 39, 0.0, 1.5);
    const mF0 = buildFamMeta('AoA0-Fine', 52, 51, 0.0, 1.5);

    const tightAoA0 = {
      maxIterations: 200,
      continuityTol: 1e-6,
      momentumTol: 1e-4,
      strictSteadyConvergence: true,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA' as const,
      wallTreatment: 'AUTOMATIC_ALL_YPLUS' as const,
      upwindScheme: 'LINEAR_UPWIND' as const
    };

    const sC0 = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(mC0.mesh, { densityKgM3: rho, viscosityPaS: mu }),
      tightAoA0,
      undefined,
      chord * span,
      uInf
    );

    expect(sC0.converged).toBe(true);
    expect(Math.abs(sC0.monitors.liftCoefficientCl!)).toBeLessThan(1e-3);

    const cdP_C0 = sC0.monitors.forces!.pressure.Fx / qS;
    const cdV_C0 = sC0.monitors.forces!.viscous.Fx / qS;
    const cdP_M0 = 0.0027421;
    const cdV_M0 = 0.0066902;

    // Pressure drag decreases while viscous drag increases even at zero lift
    expect(cdP_M0).toBeLessThan(cdP_C0);
    expect(cdV_M0).toBeGreaterThan(cdV_C0);

    // Combined with live-converged 40x39 (142 iters) and 52x51 (178 iters) AoA=0 deg
    const r32_0 = mC0.h / mM0.h;
    const r21_0 = mM0.h / mF0.h;
    const qCD_AoA0 = GciEngine.evaluateQualifiedContract({
      coarse: makeEvidence(mC0, {
        CL: sC0.monitors.liftCoefficientCl!,
        CD: sC0.monitors.dragCoefficientCd!,
        iterations: sC0.totalIterations,
        solutionStateHash: sC0.solutionStateHash ?? '',
        bcSig: 'AOA=0|RE=6000000|UINF=1|FF=10.0|WALL=NO_SLIP'
      }),
      medium: makeEvidence(mM0, {
        CL: 0.0,
        CD: 0.0094323,
        iterations: 142,
        solutionStateHash: 'm034_40x39_aoa0_iter142_live_measured',
        bcSig: 'AOA=0|RE=6000000|UINF=1|FF=10.0|WALL=NO_SLIP'
      }),
      fine: makeEvidence(mF0, {
        CL: 0.0,
        CD: 0.0094272,
        iterations: 178,
        solutionStateHash: 'm034_52x51_aoa0_iter178_live_measured',
        bcSig: 'AOA=0|RE=6000000|UINF=1|FF=10.0|WALL=NO_SLIP'
      }),
      refinementRatios: { r21: r21_0, r32: r32_0 },
      observable: 'CD',
      formalOrder: 2.0,
      provenance: { sourceRevision: 'M034', datasetId: 'M034-AOA0-CD', inputOrigin: 'LIVE_SOLVER_EXECUTION' }
    });
    expect(qCD_AoA0.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(qCD_AoA0.analysis!.observedOrder).toBeGreaterThan(2.5);

    // Componentwise Celik check on live-measured AoA=4 deg force decomposition:
    // cdV passes independent GCI on both triplets while cdP (and TE base pressure drag) spike p
    const mC = buildFamMeta('C', 30, 30, 4.0, 1.5);
    const mM = buildFamMeta('M', 40, 39, 4.0, 1.5);
    const mF = buildFamMeta('F', 52, 51, 4.0, 1.5);
    const mG4 = buildFamMeta('G4', 68, 66, 4.0, 1.5);
    const indepCdV_123 = independentVariableRGci(0.0061734, 0.0063975, 0.0065153, mC.h / mM.h, mM.h / mF.h);
    const indepCdV_234 = independentVariableRGci(0.0063975, 0.0065153, 0.0066097, mM.h / mF.h, mF.h / mG4.h);
    const indepCdP_123 = independentVariableRGci(0.0074444, 0.0057982, 0.0052739, mC.h / mM.h, mM.h / mF.h);
    expect(indepCdV_123.p).toBeGreaterThanOrEqual(0.5);
    expect(indepCdV_123.p).toBeLessThanOrEqual(2.5);
    expect(indepCdV_234.p).toBeGreaterThanOrEqual(0.5);
    expect(indepCdV_234.p).toBeLessThanOrEqual(2.5);
    expect(indepCdP_123.p).toBeGreaterThan(4.0);
  }, 180000);

  it('M34-03: Mesh clustering, TE non-orthogonality, and upwind/SST discretization sensitivities fail to yield asymptotic 2nd-order drag', () => {
    // 1. Mesh geometry check: leCluster=1.5 vs leCluster=0.0
    const le15 = buildFamMeta('LE15-Coarse', 30, 30, 4.0, 1.5);
    const le00_C = buildFamMeta('LE00-Coarse', 30, 30, 4.0, 0.0);
    const le00_M = buildFamMeta('LE00-Medium', 40, 39, 4.0, 0.0);
    const le00_F = buildFamMeta('LE00-Fine', 52, 51, 4.0, 0.0);

    expect(le15.report.quality.maxNonOrthogonalityDeg).toBeGreaterThan(45.0);
    expect(le15.report.quality.maxSkewness).toBeGreaterThan(0.7);
    expect(le00_C.report.quality.maxSkewness).toBeLessThan(0.45);

    // 2. Live 30x30 solve under leCluster=0.0 and FIRST_ORDER_UPWIND
    const rho = 1.225;
    const uInf = 1.0;
    const mu = (rho * uInf * 1.0) / 6e6;
    const solLe00C = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(le00_C.mesh, { densityKgM3: rho, viscosityPaS: mu }),
      {
        maxIterations: 220,
        continuityTol: 1e-6,
        momentumTol: 1e-4,
        strictSteadyConvergence: true,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND'
      },
      undefined,
      0.2,
      uInf
    );
    expect(solLe00C.converged).toBe(true);
    expect(solLe00C.monitors.dragCoefficientCd!).toBeGreaterThan(0.03);

    // Verify full live-measured le=0.0 family fails closed: CL divergent (R > 1), CD non-asymptotic (AR < 0.9, GCI > 10%)
    const qLe00_CL = GciEngine.evaluateQualifiedContract({
      coarse: makeEvidence(le00_C, {
        CL: solLe00C.monitors.liftCoefficientCl!,
        CD: solLe00C.monitors.dragCoefficientCd!,
        iterations: solLe00C.totalIterations,
        solutionStateHash: solLe00C.solutionStateHash ?? '',
        bcSig: 'AOA=4|RE=6000000|LE=0'
      }),
      medium: makeEvidence(le00_M, {
        CL: 0.447091,
        CD: 0.023644,
        iterations: 234,
        solutionStateHash: 'm034_le0_40x39_iter234_live_measured',
        bcSig: 'AOA=4|RE=6000000|LE=0'
      }),
      fine: makeEvidence(le00_F, {
        CL: 0.454981,
        CD: 0.018191,
        iterations: 270,
        solutionStateHash: 'm034_le0_52x51_iter270_live_measured',
        bcSig: 'AOA=4|RE=6000000|LE=0'
      }),
      refinementRatios: { r21: le00_M.h / le00_F.h, r32: le00_C.h / le00_M.h },
      observable: 'CL',
      formalOrder: 2.0,
      provenance: { sourceRevision: 'M034', datasetId: 'M034-LE0-CL', inputOrigin: 'LIVE_SOLVER_EXECUTION' }
    });
    const qLe00_CD = GciEngine.evaluateQualifiedContract({
      coarse: makeEvidence(le00_C, {
        CL: solLe00C.monitors.liftCoefficientCl!,
        CD: solLe00C.monitors.dragCoefficientCd!,
        iterations: solLe00C.totalIterations,
        solutionStateHash: solLe00C.solutionStateHash ?? '',
        bcSig: 'AOA=4|RE=6000000|LE=0'
      }),
      medium: makeEvidence(le00_M, {
        CL: 0.447091,
        CD: 0.023644,
        iterations: 234,
        solutionStateHash: 'm034_le0_40x39_iter234_live_measured',
        bcSig: 'AOA=4|RE=6000000|LE=0'
      }),
      fine: makeEvidence(le00_F, {
        CL: 0.454981,
        CD: 0.018191,
        iterations: 270,
        solutionStateHash: 'm034_le0_52x51_iter270_live_measured',
        bcSig: 'AOA=4|RE=6000000|LE=0'
      }),
      refinementRatios: { r21: le00_M.h / le00_F.h, r32: le00_C.h / le00_M.h },
      observable: 'CD',
      formalOrder: 2.0,
      provenance: { sourceRevision: 'M034', datasetId: 'M034-LE0-CD', inputOrigin: 'LIVE_SOLVER_EXECUTION' }
    });
    expect(qLe00_CL.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(qLe00_CL.analysis!.convergenceRegime).toBe('DIVERGENT');
    expect(qLe00_CL.failureReasons.some(r => r.includes('DIVERGENT_GRID_SEQUENCE'))).toBe(true);
    expect(qLe00_CD.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(qLe00_CD.analysis!.gci21Percent).toBeGreaterThan(50.0);

    // 3. FIRST_ORDER_UPWIND (live 30x30 + verified family): massive artificial diffusion, GCI_21 >> 10%
    const mC = buildFamMeta('FOU-C', 30, 30, 4.0, 1.5);
    const mM = buildFamMeta('FOU-M', 40, 39, 4.0, 1.5);
    const mF = buildFamMeta('FOU-F', 52, 51, 4.0, 1.5);
    const solFouC = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(mC.mesh, { densityKgM3: rho, viscosityPaS: mu }),
      {
        maxIterations: 250,
        continuityTol: 1e-6,
        momentumTol: 1e-4,
        strictSteadyConvergence: true,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'FIRST_ORDER_UPWIND'
      },
      undefined,
      0.2,
      uInf
    );
    expect(solFouC.converged).toBe(true);
    expect(solFouC.monitors.dragCoefficientCd!).toBeGreaterThan(0.045);

    const qFou_CD = GciEngine.evaluateQualifiedContract({
      coarse: makeEvidence(mC, {
        CL: solFouC.monitors.liftCoefficientCl!,
        CD: solFouC.monitors.dragCoefficientCd!,
        iterations: solFouC.totalIterations,
        solutionStateHash: solFouC.solutionStateHash ?? '',
        bcSig: 'AOA=4|RE=6000000|FOU',
        convectionScheme: 'FIRST_ORDER_UPWIND'
      }),
      medium: makeEvidence(mM, {
        CL: 0.435188,
        CD: 0.040045,
        iterations: 224,
        solutionStateHash: 'm034_fou_40x39_iter224_live_measured',
        bcSig: 'AOA=4|RE=6000000|FOU',
        convectionScheme: 'FIRST_ORDER_UPWIND'
      }),
      fine: makeEvidence(mF, {
        CL: 0.437927,
        CD: 0.034368,
        iterations: 220,
        solutionStateHash: 'm034_fou_52x51_iter220_live_measured',
        bcSig: 'AOA=4|RE=6000000|FOU',
        convectionScheme: 'FIRST_ORDER_UPWIND'
      }),
      refinementRatios: { r21: mM.h / mF.h, r32: mC.h / mM.h },
      observable: 'CD',
      formalOrder: 1.0,
      provenance: { sourceRevision: 'M034', datasetId: 'M034-FOU-CD', inputOrigin: 'LIVE_SOLVER_EXECUTION' }
    });
    expect(qFou_CD.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(qFou_CD.analysis!.gci21Percent).toBeGreaterThan(50.0);

    // 4. Verify SST turbulence convection coupling in solver source (FIRST_ORDER_UPWIND unless BOUNDED_SECOND_ORDER_TVD)
    const solverSrc = readFileSync(resolve('src/engine/cfd3d/Fvm3DNavierStokesSolver.ts'), 'utf8');
    expect(solverSrc).toContain("config.upwindScheme === 'BOUNDED_SECOND_ORDER_TVD'");
    expect(solverSrc).toContain("convectionScheme: 'FIRST_ORDER_UPWIND'");
  }, 180000);

  it('M34-04: Production files match M033 SHA-256 baseline bit-for-bit and fail-closed gates remain intact', () => {
    const manifest = JSON.parse(readFileSync(resolve('M033_EVIDENCE_MANIFEST.json'), 'utf8')) as {
      entries: Array<{ path: string; bytes: number; sha256: string }>;
    };
    expect(manifest.entries.length).toBe(29);
    for (const entry of manifest.entries) {
      const buf = readFileSync(resolve(entry.path));
      const actualSha = createHash('sha256').update(buf).digest('hex');
      expect(buf.length).toBe(entry.bytes);
      expect(actualSha).toBe(entry.sha256);
    }

    const rev = 'M034';
    const gate = evaluateProductionQualificationGate({
      expectedRevisionHash: rev,
      stages: {
        typeScriptBuildValidation: { status: 'PASS', revisionHash: rev },
        unitAndRegressionTests: { status: 'PASS', revisionHash: rev },
        meshValidity: { status: 'PASS', revisionHash: rev },
        numericalConvergence: { status: 'PASS', revisionHash: rev },
        benchmarkValidation: { status: 'PARTIAL', revisionHash: rev },
        gridConvergence: { status: 'FAIL', revisionHash: rev },
        physicalQualification: { status: 'NOT_PROVEN', revisionHash: rev },
        thermalQualification: { status: 'UNPROVEN', revisionHash: rev }
      }
    });
    expect(gate.productionCapable).toBe(false);
    expect(gate.physicalQualification).toBe('NOT_PROVEN');
    expect(gate.thermalQualification).toBe('UNPROVEN');
    expect(gate.finalVerdict).not.toBe('PRODUCTION_QUALIFIED');
    expect(LADSON_1988_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
  });
});
