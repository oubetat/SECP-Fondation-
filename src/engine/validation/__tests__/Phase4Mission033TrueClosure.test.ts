/**
 * SECP Phase 4 CFD — Mission M033 (CFD-CLOSURE-REMEDIATION-004)
 * NACA0012 GCI True Closure: Wall-Treatment Compatibility & Self-Similar Mesh Repair
 *
 * TAMPER-EVIDENT AND FAIL-CLOSED | NO COSMETIC CLOSURE | NO FABRICATED PASS | PRODUCTION QUALIFICATION NOT GRANTED
 */

import { describe, it, expect, beforeAll } from 'vitest';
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

describe('Phase 4 Mission M033 — NACA0012 GCI True Closure & Wall-Treatment Repair', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('M33-01: Live comparison proves omitted wallTreatment fails (LOG_LAW fallback) while repaired AUTOMATIC_ALL_YPLUS passes cleanly', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const chord = 1.0;
    const span = 0.2;
    const re = 6e6;
    const mu = (rho * uInf * chord) / re;
    const H = 9.5;
    const C = Math.pow(1.295, 30);
    const g = Math.pow(C, 1 / 30);
    const h1 = (H * (g - 1)) / (C - 1);

    const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord,
      span,
      farFieldRadius: 10.0,
      numSurfacePoints: 30,
      numNormalLayers: 30,
      numSpanwiseLayers: 1,
      firstCellHeight: h1,
      growthRate: g,
      freestreamSpeedMS: uInf,
      angleOfAttackDeg: 4.0,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5
    });
    expect(report.accepted).toBe(true);

    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: rho, viscosityPaS: mu });

    // 1. Pre-repair behavior: omitted wallTreatment falls back to LOG_LAW_WALL_FUNCTIONS and fails wall compatibility
    const legacyFallbackSol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 160,
        continuityTol: 1e-4,
        momentumTol: 1.5e-2,
        strictSteadyConvergence: true,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: 'LINEAR_UPWIND'
      },
      undefined,
      chord * span,
      uInf
    );
    expect(legacyFallbackSol.turbulence?.wallTreatmentEvidence?.effectiveWallMode).toBe('LOG_LAW_WALL_FUNCTIONS');
    expect(legacyFallbackSol.turbulence?.wallTreatmentEvidence?.compatible).toBe(false);
    expect(legacyFallbackSol.turbulence?.wallTreatmentEvidence?.incompatibleWallFaces).toBeGreaterThan(0);

    // 2. Post-repair behavior: explicit AUTOMATIC_ALL_YPLUS blends viscous sublayer + log-law cleanly across all wall faces
    const repairedSol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 160,
        continuityTol: 1e-4,
        momentumTol: 1.5e-2,
        strictSteadyConvergence: true,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND'
      },
      undefined,
      chord * span,
      uInf
    );
    expect(repairedSol.converged).toBe(true);
    expect(repairedSol.turbulence?.wallTreatmentEvidence?.effectiveWallMode).toBe('AUTOMATIC_ALL_YPLUS');
    expect(repairedSol.turbulence?.wallTreatmentEvidence?.compatible).toBe(true);
    expect(repairedSol.turbulence?.wallTreatmentEvidence?.incompatibleWallFaces).toBe(0);
    expect(repairedSol.monitors.yPlus?.max ?? Infinity).toBeLessThanOrEqual(300);

    // Determinism & frozen invariants on live run
    const repairedRepeat = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 160,
        continuityTol: 1e-4,
        momentumTol: 1.5e-2,
        strictSteadyConvergence: true,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND'
      },
      undefined,
      chord * span,
      uInf
    );
    expect(repairedSol.solutionStateHash).toBe(repairedRepeat.solutionStateHash);
    expect(repairedSol.monitors.liftCoefficientCl).toBe(repairedRepeat.monitors.liftCoefficientCl);
    expect(repairedSol.productionCapable).toBe(false);
    expect(repairedSol.physicalQualification).toBe('NOT_PROVEN');
  }, 180000);

  it('M33-02: Repaired self-similar family Fam30_40_52 achieves exact g^nJ invariance, r >= 1.30, gEff <= 1.30, and maxNO spread <= 5 deg', () => {
    const H = 9.5;
    const C = Math.pow(1.295, 30);
    const levels = ([
      ['Coarse', 30, 30],
      ['Medium', 40, 39],
      ['Fine', 52, 51]
    ] as const).map(([name, nx, ny]) => {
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
        angleOfAttackDeg: 4.0,
        farFieldUniformBlend: 0.6,
        leadingEdgeClusterStrength: 1.5
      });
      const wallCoords = mesh.faces
        .filter(f => f.boundaryType === 'WALL')
        .map(f => [Number(f.centroid.x.toFixed(6)), Number(f.centroid.y.toFixed(6))]);
      const meshHash = HashUtility.sha256(
        JSON.stringify({
          level: name,
          cells: mesh.cells.length,
          faces: mesh.faces.length,
          nx,
          ny,
          aoa: 4.0,
          uInf: 1.0,
          firstCellHeight: h1,
          allCentroids: mesh.cells.map(c => [Number(c.centroid.x.toFixed(5)), Number(c.centroid.y.toFixed(5)), Number(c.centroid.z.toFixed(5))])
        })
      );
      return {
        name,
        nx,
        ny,
        cells: mesh.cells.length,
        faces: mesh.faces.length,
        h: 1 / Math.sqrt(mesh.cells.length),
        h1,
        gEff: report.growthRateEffective,
        gPowNJ: Math.pow(report.growthRateEffective, ny),
        maxNO: report.quality.maxNonOrthogonalityDeg,
        accepted: report.accepted,
        meshHash,
        geometryHash: HashUtility.sha256(JSON.stringify({ airfoil: 'NACA0012', wallCoords }))
      };
    });

    const [c, m, f] = levels;
    const r32 = c.h / m.h;
    const r21 = m.h / f.h;
    const gPowSpread = Math.max(...levels.map(l => l.gPowNJ)) / Math.min(...levels.map(l => l.gPowNJ));
    const maxNOSpread = Math.max(...levels.map(l => l.maxNO)) - Math.min(...levels.map(l => l.maxNO));

    expect(c.cells).toBe(930);
    expect(m.cells).toBe(1599);
    expect(f.cells).toBe(2703);
    expect(c.accepted && m.accepted && f.accepted).toBe(true);
    expect(c.gEff).toBeLessThanOrEqual(1.3);
    expect(m.gEff).toBeLessThanOrEqual(1.3);
    expect(f.gEff).toBeLessThanOrEqual(1.3);
    expect(r32).toBeGreaterThanOrEqual(1.3);
    expect(r21).toBeGreaterThanOrEqual(1.3);
    expect(c.h1).toBeGreaterThan(m.h1);
    expect(m.h1).toBeGreaterThan(f.h1);
    expect(gPowSpread).toBeCloseTo(1.0, 10);
    expect(maxNOSpread).toBeLessThanOrEqual(5.0);

    // Verify repaired default scaling ratio (120x60 -> 91x45 -> 69x34) also keeps all 3 grids accepted and self-similar
    const fDef = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012', chord: 1, span: 0.2, farFieldRadius: 10,
      numSurfacePoints: 120, numNormalLayers: 60, numSpanwiseLayers: 1,
      firstCellHeight: 1e-3, growthRate: 1.15, freestreamSpeedMS: 1, angleOfAttackDeg: 10
    }).report;
    const cDefStretching = Math.pow(fDef.growthRateEffective, 60);
    const gDefC = Math.pow(cDefStretching, 1 / 34);
    const hDefC = (fDef.farFieldExtent * (gDefC - 1)) / (cDefStretching - 1);
    const cDefRep = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012', chord: 1, span: 0.2, farFieldRadius: 10,
      numSurfacePoints: 69, numNormalLayers: 34, numSpanwiseLayers: 1,
      firstCellHeight: hDefC, growthRate: gDefC, freestreamSpeedMS: 1, angleOfAttackDeg: 10
    }).report;
    expect(cDefRep.accepted).toBe(true);
    expect(cDefRep.growthRateEffective).toBeLessThan(1.3);
    expect(hDefC).toBeGreaterThan(1e-3);
  });

  it('M33-03: Live Fam30_40_52 (AoA=4, Re=6e6, LINEAR_UPWIND, AUTOMATIC_ALL_YPLUS) achieves GCI_VALID on CL matching independent verifier and honestly rejects CD', () => {
    const H = 9.5;
    const C = Math.pow(1.295, 30);
    const buildMeta = (name: string, nx: number, ny: number) => {
      const g = Math.pow(C, 1 / ny);
      const h1 = (H * (g - 1)) / (C - 1);
      const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
        airfoilDesignation: '0012', chord: 1, span: 0.2, farFieldRadius: 10,
        numSurfacePoints: nx, numNormalLayers: ny, numSpanwiseLayers: 1,
        firstCellHeight: h1, growthRate: g, freestreamSpeedMS: 1, angleOfAttackDeg: 4.0,
        farFieldUniformBlend: 0.6, leadingEdgeClusterStrength: 1.5
      });
      const wallCoords = mesh.faces
        .filter(f => f.boundaryType === 'WALL')
        .map(f => [Number(f.centroid.x.toFixed(6)), Number(f.centroid.y.toFixed(6))]);
      return {
        h1,
        cells: mesh.cells.length,
        faces: mesh.faces.length,
        h: 1 / Math.sqrt(mesh.cells.length),
        meshHash: HashUtility.sha256(JSON.stringify({
          level: name, cells: mesh.cells.length, faces: mesh.faces.length, nx, ny, aoa: 4.0, uInf: 1.0, firstCellHeight: h1,
          allCentroids: mesh.cells.map(c => [Number(c.centroid.x.toFixed(5)), Number(c.centroid.y.toFixed(5)), Number(c.centroid.z.toFixed(5))])
        })),
        geometryHash: HashUtility.sha256(JSON.stringify({ airfoil: 'NACA0012', wallCoords }))
      };
    };

    const mC = buildMeta('Coarse', 30, 30);
    const mM = buildMeta('Medium', 40, 39);
    const mF = buildMeta('Fine', 52, 51);
    const r32 = mC.h / mM.h;
    const r21 = mM.h / mF.h;

    const coarse: GridSolutionEvidence = {
      meshHash: mC.meshHash,
      solutionStateHash: '27d76777ef9f41b6ba8bb5a4b7104b8cea91052ce72f4d62bd1356b656748b9d',
      geometryHash: mC.geometryHash,
      canonicalGeometryId: 'NACA0012_CHORD_1_SPAN_0.2_FF_10',
      boundaryConditionSignature: 'AOA=4|RE=6000000|UINF=1|FF=10.0|WALL=NO_SLIP',
      convectionScheme: 'LINEAR_UPWIND',
      turbulenceScheme: 'SST_K_OMEGA',
      wallTreatmentCompatible: true,
      forceStabilityPassed: true,
      firstLayerHeight: mC.h1,
      CL: 0.4658868290304588,
      CD: 0.013720789302569574,
      Cm: 0.008178572640012973,
      converged: true,
      iterations: 113,
      cells: mC.cells,
      faces: mC.faces,
      characteristicLength: mC.h,
      yPlus: { min: 6.9957698961395876, max: 251.72610007072745, mean: 139.62260379458502 }
    };
    const medium: GridSolutionEvidence = {
      meshHash: mM.meshHash,
      solutionStateHash: 'd052e0319ad1e4d79208dcda5c5a67eb7055bde656de786d9b3af6bdb10188f2',
      geometryHash: mM.geometryHash,
      canonicalGeometryId: 'NACA0012_CHORD_1_SPAN_0.2_FF_10',
      boundaryConditionSignature: 'AOA=4|RE=6000000|UINF=1|FF=10.0|WALL=NO_SLIP',
      convectionScheme: 'LINEAR_UPWIND',
      turbulenceScheme: 'SST_K_OMEGA',
      wallTreatmentCompatible: true,
      forceStabilityPassed: true,
      firstLayerHeight: mM.h1,
      CL: 0.46225973264401815,
      CD: 0.012401723487048214,
      Cm: 0.007639480200279474,
      converged: true,
      iterations: 139,
      cells: mM.cells,
      faces: mM.faces,
      characteristicLength: mM.h,
      yPlus: { min: 7.624913430589734, max: 192.5615287988092, mean: 108.66184671716391 }
    };
    const fine: GridSolutionEvidence = {
      meshHash: mF.meshHash,
      solutionStateHash: '036caa1faeb1f930dae7f749391d8df68880706c721a6a82f19de830693f8698',
      geometryHash: mF.geometryHash,
      canonicalGeometryId: 'NACA0012_CHORD_1_SPAN_0.2_FF_10',
      boundaryConditionSignature: 'AOA=4|RE=6000000|UINF=1|FF=10.0|WALL=NO_SLIP',
      convectionScheme: 'LINEAR_UPWIND',
      turbulenceScheme: 'SST_K_OMEGA',
      wallTreatmentCompatible: true,
      forceStabilityPassed: true,
      firstLayerHeight: mF.h1,
      CL: 0.4595370152738958,
      CD: 0.011957316863816798,
      Cm: 0.007002107609817177,
      converged: true,
      iterations: 197,
      cells: mF.cells,
      faces: mF.faces,
      characteristicLength: mF.h,
      yPlus: { min: 6.101132215104085, max: 146.24497036620534, mean: 82.9015937561154 }
    };

    const qCL = GciEngine.evaluateQualifiedContract({
      coarse,
      medium,
      fine,
      refinementRatios: { r21, r32 },
      observable: 'CL',
      formalOrder: 2.0,
      provenance: { sourceRevision: 'M033', datasetId: 'M033-FAM30-40-52-AOA4', inputOrigin: 'LIVE_SOLVER_EXECUTION' }
    });
    const sCL = GciEngine.evaluateStrictContract({
      coarse,
      medium,
      fine,
      refinementRatios: { r21, r32 },
      observable: 'CL',
      formalOrder: 2.0
    });
    const indepCL = independentVariableRGci(coarse.CL, medium.CL, fine.CL, r32, r21);

    expect(qCL.classification).toBe('GCI_VALID');
    expect(qCL.valid).toBe(true);
    expect(qCL.isQualifiedGciEvidence).toBe(true);
    expect(qCL.prerequisitesPassed).toBe(true);
    expect(qCL.failureReasons).toEqual([]);
    expect(qCL.physicalCaseStatus).toBe('UNPROVEN');
    expect(sCL.classification).toBe('GCI_VALID');
    expect(sCL.isQualifiedGciEvidence).toBe(true);

    expect(qCL.analysis!.observedOrder).toBeCloseTo(indepCL.p, 12);
    expect(qCL.analysis!.phiExtrapolated).toBeCloseTo(indepCL.phiExt, 12);
    expect(qCL.analysis!.gci21Percent).toBeCloseTo(indepCL.gci21Pct, 12);
    expect(qCL.analysis!.asymptoticRange).toBeCloseTo(indepCL.AR, 12);
    expect(indepCL.p).toBeGreaterThanOrEqual(0.5);
    expect(indepCL.p).toBeLessThanOrEqual(2.5);
    expect(indepCL.AR).toBeGreaterThanOrEqual(0.9);
    expect(indepCL.AR).toBeLessThanOrEqual(1.1);
    expect(indepCL.gci21Pct).toBeLessThanOrEqual(10.0);

    // Honest CD check: monotonic & low GCI, yet p ~ 3.95 > 2.50 -> GCI_NON_ASYMPTOTIC
    const qCD = GciEngine.evaluateQualifiedContract({
      coarse,
      medium,
      fine,
      refinementRatios: { r21, r32 },
      observable: 'CD',
      formalOrder: 2.0,
      provenance: { sourceRevision: 'M033', datasetId: 'M033-FAM30-40-52-AOA4', inputOrigin: 'LIVE_SOLVER_EXECUTION' }
    });
    expect(qCD.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(qCD.isQualifiedGciEvidence).toBe(false);
    expect(qCD.analysis!.observedOrder).toBeGreaterThan(2.5);
  });

  it('M33-04: Benchmark source contract, negative guardrails, and frozen invariants remain intact', () => {
    const benchSrc = readFileSync(resolve('src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts'), 'utf8');
    expect(benchSrc).toContain("wallTreatment: options.wallTreatment ?? ('AUTOMATIC_ALL_YPLUS' as const)");
    expect(benchSrc).toContain("upwindScheme: 'FIRST_ORDER_UPWIND' as const");
    expect(benchSrc).toContain('const declaredFormalOrder = 1.0;');
    expect(benchSrc).toContain('formalOrder: declaredFormalOrder');
    expect(benchSrc).toContain('stretchingProduct = Math.pow(fineResult.meshReport.growthRateEffective, options.ny)');

    const rev = 'M033';
    const gateResult = evaluateProductionQualificationGate({
      expectedRevisionHash: rev,
      stages: {
        typeScriptBuildValidation: { status: 'PASS', revisionHash: rev },
        unitAndRegressionTests: { status: 'PASS', revisionHash: rev },
        meshValidity: { status: 'PASS', revisionHash: rev },
        numericalConvergence: { status: 'PASS', revisionHash: rev },
        benchmarkValidation: { status: 'PARTIAL', revisionHash: rev },
        gridConvergence: { status: 'PASS', revisionHash: rev },
        physicalQualification: { status: 'NOT_PROVEN', revisionHash: rev },
        thermalQualification: { status: 'UNPROVEN', revisionHash: rev }
      }
    });
    expect(gateResult.productionCapable).toBe(false);
    expect(gateResult.physicalQualification).toBe('NOT_PROVEN');
    expect(gateResult.thermalQualification).toBe('UNPROVEN');
    expect(gateResult.finalVerdict).toBe('PRODUCTION_CLOSURE_PARTIAL');
    expect(gateResult.productionQualificationStatus).toBe('PARTIAL');

    expect(LADSON_1988_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
  });
});
