/**
 * SECP Phase 4 CFD — Mission M032 (CFD-CLOSURE-REMEDIATION-003)
 * NACA0012 GCI Mesh Self-Similarity & Independent Variable-r Verification Suite
 *
 * TAMPER-EVIDENT AND FAIL-CLOSED
 * NO COSMETIC CLOSURE
 * PRODUCTION QUALIFICATION NOT GRANTED
 */

import { describe, it, expect } from 'vitest';
import { AirfoilMeshGenerator, OGridConfig } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { GciEngine, GridSolutionEvidence } from '../../cfd3d/diagnostics/GciEngine';
import { HashUtility } from '../../cfd3d/HashUtility';
import { evaluateProductionQualificationGate } from '../../cfd3d/qualification/ProductionQualificationGate';
import fs from 'fs';
import path from 'path';

interface MeshLevelMetrics {
  name: string;
  requestedNx: number;
  requestedNy: number;
  cells: number;
  faces: number;
  accepted: boolean;
  rejectionReasons: string[];
  h1: number;
  gRequested: number;
  gEff: number;
  gPowNJ: number;
  h: number;
  hVol: number;
  wdMean: number;
  maxNO: number;
  maxSkew: number;
  meshHash: string;
  geometryHash: string;
}

function generateLevelMetrics(
  name: string,
  requestedNx: number,
  requestedNy: number,
  h1: number,
  growthRate: number,
  extra: Partial<OGridConfig> = {}
): MeshLevelMetrics {
  const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: 1.0,
    span: 0.2,
    farFieldRadius: 10.0,
    numSurfacePoints: requestedNx,
    numNormalLayers: requestedNy,
    numSpanwiseLayers: 1,
    firstCellHeight: h1,
    growthRate,
    freestreamSpeedMS: 1.0,
    angleOfAttackDeg: 0,
    ...extra
  });

  const wallCoords = mesh.faces
    .filter(f => f.boundaryType === 'WALL')
    .map(f => [Number(f.centroid.x.toFixed(6)), Number(f.centroid.y.toFixed(6))]);

  const meshHash = HashUtility.sha256(
    JSON.stringify({
      level: name,
      cells: mesh.cells.length,
      faces: mesh.faces.length,
      nx: requestedNx,
      ny: requestedNy,
      h1,
      centroids: mesh.cells.map(c => [Number(c.centroid.x.toFixed(5)), Number(c.centroid.y.toFixed(5))])
    })
  );
  const geometryHash = HashUtility.sha256(JSON.stringify({ airfoil: 'NACA0012', wallCoords }));
  const totalVol = mesh.cells.reduce((acc, c) => acc + c.volume, 0);

  return {
    name,
    requestedNx,
    requestedNy,
    cells: mesh.cells.length,
    faces: mesh.faces.length,
    accepted: report.accepted,
    rejectionReasons: report.rejectionReasons,
    h1,
    gRequested: growthRate,
    gEff: report.growthRateEffective,
    gPowNJ: Math.pow(report.growthRateEffective, requestedNy),
    h: 1 / Math.sqrt(mesh.cells.length),
    hVol: Math.sqrt(totalVol / (mesh.cells.length * 0.2)),
    wdMean: report.wallDistance.mean,
    maxNO: report.quality.maxNonOrthogonalityDeg,
    maxSkew: report.quality.maxSkewness,
    meshHash,
    geometryHash
  };
}

/**
 * Independent Celik et al. (2008) / ASME V&V 20 variable-r fixed-point verifier.
 * Does NOT call GciEngine or any production solver helper to compute expected values.
 */
function independentVariableRGci(
  phi3: number,
  phi2: number,
  phi1: number,
  r32: number,
  r21: number
) {
  const eps32 = phi3 - phi2;
  const eps21 = phi2 - phi1;
  const R = eps21 / eps32;
  const s = R >= 0 ? 1 : -1;

  let p = Math.abs(Math.log(Math.abs(eps32 / eps21))) / Math.log(r21);
  for (let k = 0; k < 200; k++) {
    const q = Math.log((Math.pow(r21, p) - s) / (Math.pow(r32, p) - s));
    const pNext = Math.abs(Math.log(Math.abs(eps32 / eps21)) + q) / Math.log(r21);
    if (Math.abs(pNext - p) < 1e-12) {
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

function classifyMeshFamilySimilarity(levels: [MeshLevelMetrics, MeshLevelMetrics, MeshLevelMetrics]) {
  const [c, m, f] = levels;
  const r32 = c.h / m.h;
  const r21 = m.h / f.h;
  const h1Ratio32 = c.h1 / m.h1;
  const h1Ratio21 = m.h1 / f.h1;
  const gPowValues = levels.map(l => l.gPowNJ);
  const gPowSpread = Math.max(...gPowValues) / Math.min(...gPowValues);
  const maxNOSpread = Math.max(...levels.map(l => l.maxNO)) - Math.min(...levels.map(l => l.maxNO));
  const allAccepted = levels.every(l => l.accepted);

  const reasons: string[] = [];
  if (!allAccepted) reasons.push('MESH_QUALITY_GATE_REJECTED');
  if (r32 < 1.3 || r21 < 1.3) reasons.push('REFINEMENT_RATIO_BELOW_1_3');
  if (Math.abs(h1Ratio32 - 1) < 0.01 && Math.abs(h1Ratio21 - 1) < 0.01) {
    reasons.push('CONSTANT_FIRST_LAYER_HEIGHT');
  }
  if (Math.abs(h1Ratio32 - r32) / r32 > 0.1 || Math.abs(h1Ratio21 - r21) / r21 > 0.1) {
    reasons.push('FIRST_LAYER_RATIO_MISMATCH');
  }
  if (gPowSpread > 1.01) reasons.push('RADIAL_STRETCHING_INVARIANCE_BROKEN');
  if (maxNOSpread > 5.0) reasons.push('MAX_NON_ORTHOGONALITY_DRIFT');

  if (
    !allAccepted ||
    reasons.includes('CONSTANT_FIRST_LAYER_HEIGHT') ||
    reasons.includes('REFINEMENT_RATIO_BELOW_1_3') ||
    reasons.includes('FIRST_LAYER_RATIO_MISMATCH')
  ) {
    return { status: 'NON_SELF_SIMILAR' as const, r32, r21, h1Ratio32, h1Ratio21, gPowSpread, maxNOSpread, reasons };
  }
  if (reasons.length > 0) {
    return {
      status: 'SELF_SIMILARITY_PARTIALLY_VERIFIED' as const,
      r32,
      r21,
      h1Ratio32,
      h1Ratio21,
      gPowSpread,
      maxNOSpread,
      reasons
    };
  }
  return { status: 'SELF_SIMILAR_VERIFIED' as const, r32, r21, h1Ratio32, h1Ratio21, gPowSpread, maxNOSpread, reasons };
}

describe('Phase 4 Mission M032 — NACA0012 GCI Mesh Self-Similarity & Regression Closure', () => {
  it('M32-01: Default Naca0012SstBenchmark family (53x27 -> 80x40 -> 120x60, const h1=1e-3) is NON_SELF_SIMILAR', () => {
    const c = generateLevelMetrics('DefCoarse', 53, 27, 1e-3, 1.15);
    const m = generateLevelMetrics('DefMed', 80, 40, 1e-3, 1.15);
    const f = generateLevelMetrics('DefFine', 120, 60, 1e-3, 1.15);

    const sim = classifyMeshFamilySimilarity([c, m, f]);

    expect(c.cells).toBe(55 * 27);
    expect(c.accepted).toBe(false);
    expect(c.gEff).toBeGreaterThan(1.3);
    expect(m.accepted).toBe(true);
    expect(f.accepted).toBe(true);
    expect(sim.status).toBe('NON_SELF_SIMILAR');
    expect(sim.h1Ratio32).toBeCloseTo(1.0, 10);
    expect(sim.h1Ratio21).toBeCloseTo(1.0, 10);
    expect(sim.gPowSpread).toBeGreaterThan(2.7);
    expect(sim.reasons).toContain('MESH_QUALITY_GATE_REJECTED');
    expect(sim.reasons).toContain('CONSTANT_FIRST_LAYER_HEIGHT');
  });

  it('M32-02: M027 G1/G2/G3 family (32x30 -> 40x36 -> 48x44) is NON_SELF_SIMILAR (r < 1.30, g^nJ drift)', () => {
    const g1 = generateLevelMetrics('G1', 32, 30, 0.0012, 1.25);
    const g2 = generateLevelMetrics('G2', 40, 36, 0.0009, 1.20);
    const g3 = generateLevelMetrics('G3', 48, 44, 0.0007, 1.16);

    const sim = classifyMeshFamilySimilarity([g1, g2, g3]);

    expect(g1.accepted).toBe(true);
    expect(g2.accepted).toBe(true);
    expect(g3.accepted).toBe(true);
    expect(sim.r32).toBeLessThan(1.3);
    expect(sim.r21).toBeLessThan(1.3);
    expect(sim.gPowSpread).toBeGreaterThan(1.1);
    expect(sim.status).toBe('NON_SELF_SIMILAR');
    expect(sim.reasons).toContain('REFINEMENT_RATIO_BELOW_1_3');
  });

  it('M32-03: Uniform self-similar reference family S1/S2/S3 achieves exact g^nJ invariance while documenting maxNO drift', () => {
    const H = 9.5;
    const g0 = 1.25;
    const C = Math.pow(g0, 32);
    const makeLevel = (name: string, nx: number, ny: number) => {
      const g = Math.pow(C, 1 / ny);
      const h1 = (H * (g - 1)) / (C - 1);
      return generateLevelMetrics(name, nx, ny, h1, g);
    };

    const s1 = makeLevel('S1', 40, 32);
    const s2 = makeLevel('S2', 60, 48);
    const s3 = makeLevel('S3', 90, 72);
    const sim = classifyMeshFamilySimilarity([s1, s2, s3]);

    expect(s1.accepted && s2.accepted && s3.accepted).toBe(true);
    expect(sim.gPowSpread).toBeCloseTo(1.0, 9);
    expect(sim.r32).toBeGreaterThan(1.48);
    expect(sim.r21).toBeGreaterThan(1.48);
    expect(sim.maxNOSpread).toBeGreaterThan(5.0);
    expect(sim.status).toBe('SELF_SIMILARITY_PARTIALLY_VERIFIED');
    expect(sim.reasons).toContain('MAX_NON_ORTHOGONALITY_DRIFT');
  });

  it('M32-04: Exact g^nJ-invariant Candidate Family C live solver outputs match independent verifier and fail closed', () => {
    const H = 9.5;
    const g0 = 1.28;
    const C = Math.pow(g0, 30);
    const makeLevel = (name: string, nx: number, ny: number) => {
      const g = Math.pow(C, 1 / ny);
      const h1 = (H * (g - 1)) / (C - 1);
      return generateLevelMetrics(name, nx, ny, h1, g);
    };

    const c1 = makeLevel('C1', 32, 30);
    const c2 = makeLevel('C2', 42, 39);
    const c3 = makeLevel('C3', 55, 51);
    const sim = classifyMeshFamilySimilarity([c1, c2, c3]);

    expect(c1.cells).toBe(990);
    expect(c2.cells).toBe(1677);
    expect(c3.cells).toBe(2907);
    expect(c1.accepted && c2.accepted && c3.accepted).toBe(true);
    expect(sim.gPowSpread).toBeCloseTo(1.0, 9);
    expect(sim.r32).toBeGreaterThan(1.3);
    expect(sim.r21).toBeGreaterThan(1.3);
    expect(sim.status).toBe('SELF_SIMILARITY_PARTIALLY_VERIFIED');

    // Exact live solver outputs captured from M032 AoA=0 deg, Re=6e6, FIRST_ORDER_UPWIND runs
    const buildEvidence = (
      m: MeshLevelMetrics,
      solHash: string,
      CD: number,
      CL: number,
      Cm: number,
      iterations: number,
      yPlus: { min: number; max: number; mean: number },
      wallTreatmentCompatible: boolean
    ): GridSolutionEvidence => ({
      meshHash: m.meshHash,
      solutionStateHash: solHash,
      geometryHash: m.geometryHash,
      canonicalGeometryId: 'NACA0012_CHORD_1_SPAN_0.2_FF_10',
      boundaryConditionSignature: 'AOA=0|RE=6000000|UINF=1|FF=10.0|WALL=NO_SLIP',
      convectionScheme: 'FIRST_ORDER_UPWIND',
      turbulenceScheme: 'SST_K_OMEGA',
      wallTreatmentCompatible,
      forceStabilityPassed: true,
      firstLayerHeight: m.h1,
      CL,
      CD,
      Cm,
      converged: true,
      iterations,
      cells: m.cells,
      faces: m.faces,
      characteristicLength: m.h,
      yPlus
    });

    const liveC1 = buildEvidence(
      c1,
      '248be01fb4c2184ad43e24bcfddfa5fc8b014477c4f49bbca77333a5b041d53c',
      0.03888183486045672,
      -0.0001469943052515886,
      -0.000012395800299200039,
      50,
      { min: 0.30021527146693955, max: 256.9830010709818, mean: 180.97483849225995 },
      false
    );
    const liveC2 = buildEvidence(
      c2,
      'ffb9ccb1af7971b4d9ab72772a346b6508bcc23fd2618314e6380ce632a00aa8',
      0.03315172580152083,
      -0.00011999675038092609,
      0.000007320277832517828,
      62,
      { min: 0.3731440798073689, max: 193.66005645866846, mean: 136.44572363724973 },
      false
    );
    const liveC3 = buildEvidence(
      c3,
      '5dd7a59fd603900773c7227b56cfafec6a0e9574f954d18683282309b59aa9fb',
      0.028153017728157533,
      -0.00007909070850173953,
      0.000029317064143056237,
      75,
      { min: 0.7870994903669705, max: 145.6144486450129, mean: 102.69248267785493 },
      false
    );

    // 1. Live qualified contract MUST fail closed on wall-treatment incompatibility
    const qLive = GciEngine.evaluateQualifiedContract({
      coarse: liveC1,
      medium: liveC2,
      fine: liveC3,
      refinementRatios: { r21: sim.r21, r32: sim.r32 },
      observable: 'CD',
      formalOrder: 1.0,
      provenance: {
        sourceRevision: 'M032',
        datasetId: 'M032-FAMILY-C-AOA0',
        inputOrigin: 'LIVE_SOLVER_EXECUTION'
      }
    });

    expect(qLive.classification).toBe('GCI_INVALID');
    expect(qLive.isQualifiedGciEvidence).toBe(false);
    expect(qLive.prerequisitesPassed).toBe(false);
    expect(qLive.physicalCaseStatus).toBe('UNPROVEN');
    expect(qLive.failureReasons).toEqual([
      'GRID_COARSE_WALL_TREATMENT_INCOMPATIBLE',
      'GRID_MEDIUM_WALL_TREATMENT_INCOMPATIBLE',
      'GRID_FINE_WALL_TREATMENT_INCOMPATIBLE'
    ]);

    // 2. Counterfactual math cross-check (purely diagnostic — wallTreatmentCompatible=true)
    const qDiag = GciEngine.evaluateQualifiedContract({
      coarse: { ...liveC1, wallTreatmentCompatible: true },
      medium: { ...liveC2, wallTreatmentCompatible: true },
      fine: { ...liveC3, wallTreatmentCompatible: true },
      refinementRatios: { r21: sim.r21, r32: sim.r32 },
      observable: 'CD',
      formalOrder: 1.0,
      provenance: {
        sourceRevision: 'M032-DIAG',
        datasetId: 'M032-FAMILY-C-DIAGNOSTIC',
        inputOrigin: 'LIVE_SOLVER_EXECUTION'
      }
    });

    const indep = independentVariableRGci(
      liveC1.CD as number,
      liveC2.CD as number,
      liveC3.CD as number,
      sim.r32,
      sim.r21
    );

    expect(qDiag.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(qDiag.isQualifiedGciEvidence).toBe(false);
    expect(qDiag.prerequisitesPassed).toBe(true);
    expect(qDiag.analysis).not.toBeNull();
    expect(qDiag.analysis!.observedOrder).toBeCloseTo(indep.p, 12);
    expect(qDiag.analysis!.phiExtrapolated).toBeCloseTo(indep.phiExt, 12);
    expect(qDiag.analysis!.gci21Percent).toBeCloseTo(indep.gci21Pct, 10);
    expect(qDiag.analysis!.gci32Percent).toBeCloseTo(indep.gci32Pct, 10);
    expect(qDiag.analysis!.asymptoticRange).toBeCloseTo(indep.AR, 12);
    expect(qDiag.analysis!.monotonicityRatio).toBeCloseTo(indep.R, 12);
    expect(indep.R).toBeGreaterThan(0);
    expect(indep.R).toBeLessThan(1);
    expect(indep.gci21Pct).toBeGreaterThan(100);
    expect(indep.AR).toBeLessThan(0.9);
  });

  it('M32-05: Negative guardrails — missing formalOrder, constant h1, and frozen invariants fail closed', () => {
    const H = 9.5;
    const g0 = 1.28;
    const C = Math.pow(g0, 30);
    const makeEv = (name: string, nx: number, ny: number, h1Override?: number): GridSolutionEvidence => {
      const g = Math.pow(C, 1 / ny);
      const h1 = h1Override ?? (H * (g - 1)) / (C - 1);
      const m = generateLevelMetrics(name, nx, ny, h1, g);
      return {
        meshHash: m.meshHash,
        solutionStateHash: `sol-${name}`,
        geometryHash: m.geometryHash,
        canonicalGeometryId: 'NACA0012_CHORD_1_SPAN_0.2_FF_10',
        boundaryConditionSignature: 'AOA=0|RE=6000000|UINF=1|FF=10.0|WALL=NO_SLIP',
        convectionScheme: 'FIRST_ORDER_UPWIND',
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatmentCompatible: true,
        forceStabilityPassed: true,
        firstLayerHeight: h1,
        CL: 0,
        CD: name === 'C1' ? 0.03 : name === 'C2' ? 0.025 : 0.022,
        converged: true,
        iterations: 50,
        cells: m.cells,
        faces: m.faces,
        characteristicLength: m.h
      };
    };

    const c = makeEv('C1', 32, 30);
    const m = makeEv('C2', 42, 39);
    const f = makeEv('C3', 55, 51);
    const r32 = c.characteristicLength / m.characteristicLength;
    const r21 = m.characteristicLength / f.characteristicLength;

    // Missing formalOrder must fail closed
    const qMissingOrder = GciEngine.evaluateQualifiedContract({
      coarse: c,
      medium: m,
      fine: f,
      refinementRatios: { r21, r32 },
      observable: 'CD',
      provenance: { sourceRevision: 'M032', datasetId: 'M032-NEG-ORDER', inputOrigin: 'SYNTHETIC_UNIT_TEST' }
    });
    expect(qMissingOrder.isQualifiedGciEvidence).toBe(false);
    expect(qMissingOrder.failureReasons.some(r => r.includes('FORMAL_ORDER'))).toBe(true);

    // Constant h1 must fail closed as non-self-similar even with monotonic synthetic CD
    const qConstH1 = GciEngine.evaluateQualifiedContract({
      coarse: makeEv('C1', 32, 30, 0.001),
      medium: makeEv('C2', 42, 39, 0.001),
      fine: makeEv('C3', 55, 51, 0.001),
      refinementRatios: { r21, r32 },
      observable: 'CD',
      formalOrder: 1.0,
      provenance: { sourceRevision: 'M032', datasetId: 'M032-NEG-H1', inputOrigin: 'SYNTHETIC_UNIT_TEST' }
    });
    expect(qConstH1.isQualifiedGciEvidence).toBe(false);
    expect(qConstH1.failureReasons.some(r => r.includes('FIRST_LAYER_HEIGHT'))).toBe(true);

    // Frozen qualification invariants
    const rev = 'M032-REV';
    const gate = evaluateProductionQualificationGate({
      expectedRevisionHash: rev,
      stages: {
        typeScriptBuildValidation: { status: 'PASS', revisionHash: rev },
        unitAndRegressionTests: { status: 'PASS', revisionHash: rev },
        meshValidity: { status: 'PARTIAL', revisionHash: rev },
        numericalConvergence: { status: 'PASS', revisionHash: rev },
        benchmarkValidation: { status: 'NOT_PROVEN', revisionHash: rev },
        gridConvergence: { status: 'INVALID', revisionHash: rev },
        physicalQualification: { status: 'NOT_PROVEN', revisionHash: rev },
        thermalQualification: { status: 'UNPROVEN', revisionHash: rev }
      }
    });
    expect(gate.productionCapable).toBe(false);
    expect(gate.physicalQualification).toBe('NOT_PROVEN');
    expect(gate.thermalQualification).toBe('UNPROVEN');

    const benchSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts'),
      'utf8'
    );
    expect(benchSrc).toContain("upwindScheme: 'FIRST_ORDER_UPWIND' as const");
  });
});
