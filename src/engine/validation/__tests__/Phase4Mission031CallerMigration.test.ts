/**
 * SECP Phase 4 CFD — Mission M031 (CFD-CLOSURE-REMEDIATION-002)
 * GCI Qualified Caller Migration, Legacy Safety & Independent Verification Suite
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  GciEngine,
  type GridSolutionEvidence,
  type QualifiedGciContractData
} from '../../cfd3d/diagnostics/GciEngine';
import { GciEngine as LegacySolverMeshGciEngine } from '../../cfd3d/solvers/mesh/GciEngine';
import { HardAcceptanceGate069 } from '../../cfd3d/solvers/mesh/HardAcceptanceGate069';

/**
 * Independent hand-implemented Celik (2008) / ASME V&V 20-2009 Section 2-4.1 verifier.
 * Does NOT call production GciEngine to compute expected values.
 */
function independentVariableRGci(
  f1: number,
  f2: number,
  f3: number,
  r21: number,
  r32: number,
  Fs = 1.25
) {
  const e21 = f2 - f1;
  const e32 = f3 - f2;
  const R = e21 / e32;
  const s = Math.sign(e32 / e21);
  const lnR21 = Math.log(r21);
  const lnRatio = Math.log(Math.abs(e32 / e21));
  const isConst = Math.abs(r21 - r32) <= 1e-12 * Math.max(r21, r32);

  let p = Math.abs(lnRatio) / lnR21;
  let q = 0;
  if (!isConst) {
    for (let i = 0; i < 100; i++) {
      q = Math.log((Math.pow(r21, p) - s) / (Math.pow(r32, p) - s));
      const pNext = Math.abs(lnRatio + q) / lnR21;
      if (Math.abs(pNext - p) <= 1e-12) {
        p = pNext;
        break;
      }
      p = pNext;
    }
  }
  const signedP = (lnRatio + q) / lnR21;
  const phiExt = f1 + (f1 - f2) / (Math.pow(r21, p) - 1);
  const gci21Pct = ((Fs * Math.abs((f1 - f2) / f1)) / (Math.pow(r21, p) - 1)) * 100;
  const gci32Pct = ((Fs * Math.abs((f2 - f3) / f2)) / (Math.pow(r32, p) - 1)) * 100;
  const AR = gci32Pct / (Math.pow(r21, p) * gci21Pct);
  return { R, s, p, signedP, q, phiExt, gci21Pct, gci32Pct, AR };
}

function makeLevel(
  level: 'C' | 'M' | 'F',
  overrides: Partial<GridSolutionEvidence> = {}
): GridSolutionEvidence {
  const defaults: Record<'C' | 'M' | 'F', GridSolutionEvidence> = {
    C: {
      meshHash: 'm031-mesh-coarse',
      solutionStateHash: 'm031-sol-coarse',
      canonicalGeometryId: 'TEST_GEO_01',
      boundaryConditionSignature: 'AOA=0|RE=1e6|WALL=NO_SLIP',
      convectionScheme: 'LINEAR_UPWIND',
      turbulenceScheme: 'SST_K_OMEGA',
      wallTreatmentCompatible: true,
      forceStabilityPassed: true,
      firstLayerHeight: 0.00225,
      CL: 0.5,
      CD: 0.01 + 0.01 * Math.pow(2.25, 2),
      converged: true,
      iterations: 100,
      cells: 1000,
      faces: 3000,
      characteristicLength: 2.25
    },
    M: {
      meshHash: 'm031-mesh-medium',
      solutionStateHash: 'm031-sol-medium',
      canonicalGeometryId: 'TEST_GEO_01',
      boundaryConditionSignature: 'AOA=0|RE=1e6|WALL=NO_SLIP',
      convectionScheme: 'LINEAR_UPWIND',
      turbulenceScheme: 'SST_K_OMEGA',
      wallTreatmentCompatible: true,
      forceStabilityPassed: true,
      firstLayerHeight: 0.0015,
      CL: 0.5,
      CD: 0.01 + 0.01 * Math.pow(1.5, 2),
      converged: true,
      iterations: 120,
      cells: 2250,
      faces: 6750,
      characteristicLength: 1.5
    },
    F: {
      meshHash: 'm031-mesh-fine',
      solutionStateHash: 'm031-sol-fine',
      canonicalGeometryId: 'TEST_GEO_01',
      boundaryConditionSignature: 'AOA=0|RE=1e6|WALL=NO_SLIP',
      convectionScheme: 'LINEAR_UPWIND',
      turbulenceScheme: 'SST_K_OMEGA',
      wallTreatmentCompatible: true,
      forceStabilityPassed: true,
      firstLayerHeight: 0.001,
      CL: 0.5,
      CD: 0.01 + 0.01 * Math.pow(1.0, 2),
      converged: true,
      iterations: 140,
      cells: 5062,
      faces: 15186,
      characteristicLength: 1.0
    }
  };
  return { ...defaults[level], ...overrides };
}

describe('SECP Phase 4 — M031 GCI Qualified Caller Migration & Independent Verification', () => {
  it('M31-01: Independent analytical vectors match variable-r solver across constant-r, variable-r, r21>r32, oscillatory, divergent, and non-asymptotic regimes', () => {
    // A. Exact constant-r p=2.0 (f(h) = 1.0 + 0.01*h^2, h=[1, 1.5, 2.25], r21=r32=1.5)
    const fExact2 = (h: number) => 1.0 + 0.01 * h * h;
    const indepConst = independentVariableRGci(fExact2(1), fExact2(1.5), fExact2(2.25), 1.5, 1.5);
    const resConst = GciEngine.calculateVariableR({
      phi: [fExact2(1), fExact2(1.5), fExact2(2.25)],
      h: [1.0, 1.5, 2.25],
      r: [1.5, 1.5],
      formalOrder: 2.0
    });
    expect(resConst.classification).toBe('GCI_VALID');
    expect(resConst.observedOrder).toBeCloseTo(2.0, 10);
    expect(resConst.observedOrder).toBeCloseTo(indepConst.p, 10);
    expect(resConst.phiExtrapolated).toBeCloseTo(1.0, 10);
    expect(resConst.gci21Percent).toBeCloseTo(indepConst.gci21Pct, 10);
    expect(resConst.asymptoticRange).toBeCloseTo(indepConst.AR, 10);

    // B. Exact variable-r p=2.0 (r21=1.4, r32=1.6, h=[1.0, 1.4, 2.24])
    const indepVar = independentVariableRGci(fExact2(1), fExact2(1.4), fExact2(2.24), 1.4, 1.6);
    const resVar = GciEngine.calculateVariableR({
      phi: [fExact2(1), fExact2(1.4), fExact2(2.24)],
      h: [1.0, 1.4, 2.24],
      r: [1.4, 1.6],
      formalOrder: 2.0
    });
    expect(resVar.classification).toBe('GCI_VALID');
    expect(resVar.observedOrder).toBeCloseTo(2.0, 9);
    expect(resVar.phiExtrapolated).toBeCloseTo(1.0, 9);
    expect(resVar.gci21Percent).toBeCloseTo(indepVar.gci21Pct, 9);
    expect(resVar.asymptoticRange).toBeCloseTo(indepVar.AR, 9);

    // C. Variable-r with r21=1.6 > r32=1.3 where raw R > 1.0 yet truly monotonic p=1.5
    const fExact15 = (h: number) => 2.0 + 0.02 * Math.pow(h, 1.5);
    const hC = 1.6 * 1.3;
    const indepR21Gt = independentVariableRGci(fExact15(1.0), fExact15(1.6), fExact15(hC), 1.6, 1.3);
    expect(indepR21Gt.R).toBeGreaterThan(1.0); // raw ratio alone does not determine divergence!
    expect(indepR21Gt.signedP).toBeCloseTo(1.5, 9);
    const resR21Gt = GciEngine.calculateVariableR({
      phi: [fExact15(1.0), fExact15(1.6), fExact15(hC)],
      h: [1.0, 1.6, hC],
      r: [1.6, 1.3],
      formalOrder: 1.5
    });
    expect(resR21Gt.classification).toBe('GCI_VALID');
    expect(resR21Gt.convergenceRegime).toBe('MONOTONIC');
    expect(resR21Gt.observedOrder).toBeCloseTo(1.5, 9);
    expect(resR21Gt.phiExtrapolated).toBeCloseTo(2.0, 9);

    // D. Oscillatory (R < 0) and symmetric oscillatory (R = -1)
    expect(GciEngine.calculateVariableR({ phi: [0.071, 0.079, 0.0522], r: [1.3333, 1.5] }).classification).toBe('GCI_OSCILLATORY');
    expect(GciEngine.calculateVariableR({ phi: [1.0, 1.02, 1.0], r: [1.5, 1.5], formalOrder: 2.0 }).classification).toBe('GCI_OSCILLATORY');

    // E. Divergent (constant-r R > 1.0 and variable-r signedP < 0)
    const divConst = GciEngine.calculateVariableR({ phi: [1.1, 1.04, 1.0], r: [1.5, 1.5], formalOrder: 2.0 });
    expect(divConst.convergenceRegime).toBe('DIVERGENT');
    expect(divConst.classification).toBe('GCI_NON_ASYMPTOTIC');

    const divVar = GciEngine.calculateVariableR({ phi: [1.15, 1.05, 1.0], r: [1.4, 1.6], formalOrder: 2.0 });
    expect(divVar.convergenceRegime).toBe('DIVERGENT');
    expect(divVar.classification).toBe('GCI_NON_ASYMPTOTIC');
  });

  it('M31-02: evaluateQualifiedContract fails closed on missing formalOrder, missing metadata, constant h1, bad r, and non-finite phi; succeeds only with full contract', () => {
    const validBase: QualifiedGciContractData = {
      coarse: makeLevel('C', { CD: 1.0 + 0.01 * 2.25 * 2.25 }),
      medium: makeLevel('M', { CD: 1.0 + 0.01 * 1.5 * 1.5 }),
      fine: makeLevel('F', { CD: 1.0 + 0.01 * 1.0 * 1.0 }),
      refinementRatios: { r21: 1.5, r32: 1.5 },
      observable: 'CD',
      formalOrder: 2.0,
      provenance: {
        sourceRevision: 'M031-TEST',
        datasetId: 'ANALYTICAL-P2',
        inputOrigin: 'CLOSED_FORM_VECTOR'
      }
    };

    const pass = GciEngine.evaluateQualifiedContract(validBase);
    expect(pass.classification).toBe('GCI_VALID');
    expect(pass.isQualifiedGciEvidence).toBe(true);
    expect(pass.valid).toBe(true);
    // Physical qualification MUST stay UNPROVEN when physicalEvidence is omitted
    expect(pass.physicalCaseStatus).toBe('UNPROVEN');

    // Missing formalOrder -> GCI_INPUT_MISSING
    const noOrder = GciEngine.evaluateQualifiedContract({ ...validBase, formalOrder: undefined });
    expect(noOrder.classification).toBe('GCI_INPUT_MISSING');
    expect(noOrder.isQualifiedGciEvidence).toBe(false);

    // Missing BC signature -> GCI_INPUT_MISSING
    const noBc = GciEngine.evaluateQualifiedContract({
      ...validBase,
      fine: makeLevel('F', { boundaryConditionSignature: undefined, CD: 1.01 })
    });
    expect(noBc.classification).toBe('GCI_INPUT_MISSING');
    expect(noBc.isQualifiedGciEvidence).toBe(false);

    // Constant firstLayerHeight across levels (NACA0012 caller condition) -> GCI_INVALID
    const constH1 = GciEngine.evaluateQualifiedContract({
      ...validBase,
      coarse: makeLevel('C', { firstLayerHeight: 0.001, CD: 1.0 + 0.01 * 2.25 * 2.25 }),
      medium: makeLevel('M', { firstLayerHeight: 0.001, CD: 1.0 + 0.01 * 1.5 * 1.5 }),
      fine: makeLevel('F', { firstLayerHeight: 0.001, CD: 1.0 + 0.01 * 1.0 * 1.0 })
    });
    expect(constH1.classification).toBe('GCI_INVALID');
    expect(constH1.failureReasons.join('; ')).toContain('NON_SELF_SIMILAR_FIRST_LAYER_HEIGHT');
    expect(constH1.isQualifiedGciEvidence).toBe(false);

    // Mismatched declared r vs characteristicLength h -> GCI_INVALID
    const badR = GciEngine.evaluateQualifiedContract({
      ...validBase,
      refinementRatios: { r21: 1.9, r32: 1.5 }
    });
    expect(badR.classification).toBe('GCI_INVALID');
    expect(badR.isQualifiedGciEvidence).toBe(false);

    // Invalid refinement ratio <= 1.0 -> GCI_INVALID
    const rLe1 = GciEngine.evaluateQualifiedContract({
      ...validBase,
      refinementRatios: { r21: 1.0, r32: 1.5 }
    });
    expect(rLe1.classification).toBe('GCI_INVALID');

    // Non-finite solution -> GCI_NUMERICAL_FAILURE
    const nanPhi = GciEngine.evaluateQualifiedContract({
      ...validBase,
      fine: makeLevel('F', { CD: Number.NaN })
    });
    expect(nanPhi.classification).toBe('GCI_NUMERICAL_FAILURE');
    expect(nanPhi.isQualifiedGciEvidence).toBe(false);
  });

  it('M31-03: Secondary PATCH-069 solvers/mesh/GciEngine marks all outputs legacyConstantR=true and isQualifiedGciEvidence=false', async () => {
    const mono = LegacySolverMeshGciEngine.calculate(1.0125, 1.05, 1.2, 2.0);
    expect(mono.legacyConstantR).toBe(true);
    expect(mono.isQualifiedGciEvidence).toBe(false);
    expect(mono.observedOrder).toBeCloseTo(2.0, 6);

    const nonMono = LegacySolverMeshGciEngine.calculate(1.05, 1.1, 1.0, 2.0);
    expect(nonMono.legacyConstantR).toBe(true);
    expect(nonMono.isQualifiedGciEvidence).toBe(false);
    expect(nonMono.isMonotonic).toBe(false);

    const gate = await HardAcceptanceGate069.evaluate();
    expect(gate.gateId).toBe('HardAcceptanceGate069');
    expect(gate.passed).toBe(true);
  });

  it('M31-04: evaluateScalarContract never qualifies evidence and never passes without explicit formalOrder', () => {
    const noOrder = GciEngine.evaluateScalarContract(
      'scalar_demo',
      1.01,
      1.0225,
      1.050625,
      1.5,
      1.5,
      true,
      true,
      true
    );
    expect(noOrder.classification).toBe('GCI_INPUT_MISSING');
    expect(noOrder.meshConverged).toBe(false);
    expect(noOrder.isQualifiedGciEvidence).toBe(false);

    const withOrder1 = GciEngine.evaluateScalarContract(
      'Xr/H',
      1.01,
      1.015,
      1.0225,
      1.5,
      1.5,
      true,
      true,
      true,
      1.0
    );
    expect(withOrder1.classification).toBe('GCI_VALID');
    expect(withOrder1.meshConverged).toBe(true);
    // Always false: scalar contract lacks geometry/BC/hash metadata
    expect(withOrder1.isQualifiedGciEvidence).toBe(false);
  });

  it('M31-05: Production caller source contracts enforce explicit formalOrder and unqualified diagnostic disclosure', () => {
    const nacaSrc = readFileSync(resolve('src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts'), 'utf8');
    expect(nacaSrc).toContain('GciEngine.evaluateQualifiedContract(');
    expect(nacaSrc).toContain('formalOrder: declaredFormalOrder');
    expect(nacaSrc).toContain('const declaredFormalOrder = 1.0;');
    expect(nacaSrc).toContain('canonicalGeometryId');
    expect(nacaSrc).toContain('boundaryConditionSignature');
    expect(nacaSrc).toContain('wallTreatmentCompatible: solution.turbulence?.wallTreatmentEvidence?.compatible');
    expect(nacaSrc).toContain('forceStabilityPassed: solution.convergenceAudit?.forceStabilityPassed');
    expect(nacaSrc).toContain('qualifiedGci.isQualifiedGciEvidence');

    const bfsSrc = readFileSync(resolve('src/engine/cfd3d/benchmarks/BackwardFacingStepBenchmark.ts'), 'utf8');
    expect(bfsSrc).toContain("gciQualificationStatus: 'DIAGNOSTIC_ONLY_NOT_QUALIFIED'");
    expect(bfsSrc).toContain('isQualifiedGciEvidence: false');
    expect(bfsSrc).toContain('1.0');

    const cavSrc = readFileSync(resolve('src/engine/cfd3d/benchmarks/LidDrivenCavityBenchmark.ts'), 'utf8');
    expect(cavSrc).toContain("gciQualificationStatus: 'DIAGNOSTIC_ONLY_NOT_QUALIFIED'");
    expect(cavSrc).toContain('isQualifiedGciEvidence: false');
    expect(cavSrc).toContain('1.0');

    const uiSrc = readFileSync(resolve('src/components/InteractiveEngineeringWorkbench.tsx'), 'utf8');
    expect(uiSrc).toContain("qualificationStatus: 'DIAGNOSTIC_ONLY_NOT_QUALIFIED'");
    expect(uiSrc).toContain('classification: gciReport.classification');
    expect(uiSrc).not.toContain("classification: 'OSCILLATORY_CONVERGENCE'");
  });

  it('M31-06: Independent reproduction confirms M28-05 (0.8801 vs 0.9575) and M29-03 non-asymptotic classification', () => {
    const r21_27 = Math.sqrt(2156 / 1476);
    const r32_27 = Math.sqrt(1476 / 990);
    const indep27 = independentVariableRGci(
      0.010402487341290713,
      0.010863718209490844,
      0.01212459560744142,
      r21_27,
      r32_27
    );
    expect(indep27.p).toBeCloseTo(4.878126923799494, 8);
    expect(indep27.phiExt).toBeCloseTo(0.010099020024508866, 8);
    expect(indep27.gci21Pct).toBeCloseTo(3.646571570162972, 8);
    expect(indep27.AR).toBeCloseTo(0.9575439219514008, 10);

    const eng27 = GciEngine.calculateVariableR({
      phi: [0.010402487341290713, 0.010863718209490844, 0.01212459560744142],
      r: [r21_27, r32_27],
      formalOrder: 2.0
    });
    expect(eng27.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(eng27.observedOrder).toBeCloseTo(indep27.p, 10);
    expect(eng27.asymptoticRange).toBeCloseTo(indep27.AR, 10);
  });
});
