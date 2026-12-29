/**
 * SECP-PHASE4-CFD — MISSION M030 (CFD-CLOSURE-REMEDIATION-001)
 * Independent Adversarial GCI Engine Contract Verification Suite
 *
 * Every expected value is derived outside GciEngine from analytical closed-form
 * equations or first-principles Celik (2008) / ASME V&V 20-2009 formulas.
 */

import { describe, it, expect } from 'vitest';
import {
  GciEngine,
  type GridSolutionEvidence,
  type QualifiedGciContractData
} from '../../cfd3d/diagnostics/GciEngine';

function makeLevel(
  label: 'C' | 'M' | 'F',
  overrides: Partial<GridSolutionEvidence> = {}
): GridSolutionEvidence {
  const defaults = {
    C: { meshHash: 'm-coarse', solutionStateHash: 's-coarse', cells: 1000, faces: 4000, characteristicLength: 2.25, firstLayerHeight: 0.0045, CL: 1.0, CD: 0.02, iterations: 120 },
    M: { meshHash: 'm-medium', solutionStateHash: 's-medium', cells: 2250, faces: 9000, characteristicLength: 1.5, firstLayerHeight: 0.003, CL: 1.0, CD: 0.02, iterations: 150 },
    F: { meshHash: 'm-fine', solutionStateHash: 's-fine', cells: 5062, faces: 20248, characteristicLength: 1.0, firstLayerHeight: 0.002, CL: 1.0, CD: 0.02, iterations: 180 }
  }[label];
  return {
    ...defaults,
    canonicalGeometryId: 'NACA0012',
    boundaryConditionSignature: 'RE6E6_AOA0_INCOMP',
    convectionScheme: 'LINEAR_UPWIND',
    turbulenceScheme: 'SST_K_OMEGA',
    wallTreatmentCompatible: true,
    forceStabilityPassed: true,
    converged: true,
    ...overrides
  };
}

function makeQualifiedBase(phi0: number, coeff: number, pExact: number, h: [number, number, number]): QualifiedGciContractData {
  const [h1, h2, h3] = h;
  const f1 = phi0 + coeff * Math.pow(h1, pExact);
  const f2 = phi0 + coeff * Math.pow(h2, pExact);
  const f3 = phi0 + coeff * Math.pow(h3, pExact);
  return {
    observable: 'CD',
    formalOrder: pExact,
    safetyFactor: 1.25,
    refinementRatios: { r21: h2 / h1, r32: h3 / h2 },
    provenance: {
      sourceRevision: 'M030-ANALYTICAL-UNIT',
      datasetId: 'SYNTHETIC_EXACT_POWER_LAW',
      inputOrigin: 'CLOSED_FORM_FORMULA'
    },
    coarse: makeLevel('C', { characteristicLength: h3, firstLayerHeight: 0.002 * h3, cells: Math.round(10000 / (h3 * h3)), CD: f3 }),
    medium: makeLevel('M', { characteristicLength: h2, firstLayerHeight: 0.002 * h2, cells: Math.round(10000 / (h2 * h2)), CD: f2 }),
    fine: makeLevel('F', { characteristicLength: h1, firstLayerHeight: 0.002 * h1, cells: Math.round(10000 / (h1 * h1)), CD: f1 })
  };
}

describe('SECP Mission M030 — Strict Fail-Closed GCI Engine Contract Verification', () => {
  it('M30-01: Constant refinement ratio recovers exact analytical p=2, phi_ext, and GCI_21', () => {
    // External closed-form: phi(h) = 1.25 + 0.02 * h^2, h = [1, 2, 4] => f=[1.27, 1.33, 1.57]
    const f1 = 1.27;
    const f2 = 1.33;
    const f3 = 1.57;
    const expectedGci21Pct = (1.25 * Math.abs((f1 - f2) / f1)) / 3.0 * 100.0;
    const expectedAr = Math.abs(f1 / f2);

    const res = GciEngine.calculateVariableR({ phi: [f1, f2, f3], h: [1.0, 2.0, 4.0], formalOrder: 2.0 });
    expect(res.classification).toBe('GCI_VALID');
    expect(res.valid).toBe(true);
    expect(res.isConstantRatio).toBe(true);
    expect(res.method).toBe('ASME_VV20_CONSTANT_R');
    expect(res.qTerm).toBe(0);
    expect(res.observedOrder).toBeCloseTo(2.0, 12);
    expect(res.phiExtrapolated).toBeCloseTo(1.25, 12);
    expect(res.gci21Percent).toBeCloseTo(expectedGci21Pct, 10);
    expect(res.asymptoticRange).toBeCloseTo(expectedAr, 10);
  });

  it('M30-02: Variable refinement ratio (r21 != r32) recovers exact analytical p=2.0 and p=1.5 via q(p) fixed-point', () => {
    // Vector A: phi(h) = 1.25 + 0.015 * h^2, h = [1.0, 1.5, 1.95] (r21=1.5, r32=1.3)
    const f1A = 1.25 + 0.015 * 1.0;
    const f2A = 1.25 + 0.015 * 2.25;
    const f3A = 1.25 + 0.015 * 3.8025;
    const resA = GciEngine.calculateVariableR({ phi: [f1A, f2A, f3A], h: [1.0, 1.5, 1.95], r: [1.5, 1.3], formalOrder: 2.0 });
    expect(resA.classification).toBe('GCI_VALID');
    expect(resA.method).toBe('ASME_VV20_VARIABLE_R_FIXED_POINT');
    expect(resA.fixedPointConverged).toBe(true);
    expect(Math.abs(resA.qTerm)).toBeGreaterThan(0.1);
    expect(resA.observedOrder).toBeCloseTo(2.0, 10);
    expect(resA.phiExtrapolated).toBeCloseTo(1.25, 10);
    expect(resA.gci21Percent).toBeCloseTo((1.25 * Math.abs((f1A - f2A) / f1A)) / (2.25 - 1.0) * 100.0, 10);

    // Vector B (non-quadratic p=1.5, r21 > r32): phi(h) = 2.0 - 0.03 * h^1.5, h = [1.0, 1.6, 2.08]
    const f1B = 2.0 - 0.03 * Math.pow(1.0, 1.5);
    const f2B = 2.0 - 0.03 * Math.pow(1.6, 1.5);
    const f3B = 2.0 - 0.03 * Math.pow(2.08, 1.5);
    const resB = GciEngine.calculateVariableR({ phi: [f1B, f2B, f3B], h: [1.0, 1.6, 2.08], formalOrder: 1.5 });
    expect(resB.classification).toBe('GCI_VALID');
    expect(resB.observedOrder).toBeCloseTo(1.5, 10);
    expect(resB.phiExtrapolated).toBeCloseTo(2.0, 10);
  });

  it('M30-03: formalOrder has NO hidden universal default — omitting it blocks GCI_VALID / PASS across all pathways', () => {
    const f1 = 1.27;
    const f2 = 1.33;
    const f3 = 1.57;

    // 1. calculateVariableR without formalOrder -> GCI_INPUT_MISSING
    const vr = GciEngine.calculateVariableR({ phi: [f1, f2, f3], h: [1.0, 2.0, 4.0] });
    expect(vr.classification).toBe('GCI_INPUT_MISSING');
    expect(vr.valid).toBe(false);
    expect(vr.reasons.join(';')).toContain('MISSING_EXPLICIT_FORMAL_ORDER');

    // 2. evaluateQualifiedContract without formalOrder -> GCI_INPUT_MISSING
    const qual = GciEngine.evaluateQualifiedContract({ ...makeQualifiedBase(1.0, 0.01, 2.0, [1.0, 1.5, 2.25]), formalOrder: undefined });
    expect(qual.classification).toBe('GCI_INPUT_MISSING');
    expect(qual.valid).toBe(false);
    expect(qual.isQualifiedGciEvidence).toBe(false);

    // 3. evaluateStrictContract (Naca0012SstBenchmark caller shape, no formalOrder) -> CANNOT emit PASS/VALID!
    const strictNoOrder = GciEngine.evaluateStrictContract({
      observable: 'CD',
      refinementRatios: { r21: 1.5, r32: 1.5 },
      coarse: makeLevel('C', { CD: 1.0 + 0.01 * 5.0625 }),
      medium: makeLevel('M', { CD: 1.0 + 0.01 * 2.25 }),
      fine: makeLevel('F', { CD: 1.0 + 0.01 * 1.0 })
    });
    expect(strictNoOrder.classification).toBe('GCI_INPUT_MISSING');
    expect(strictNoOrder.validated).toBe(false);
    expect(strictNoOrder.contractValidationStatus).toBe('GCI_CONTRACT_FAIL');
    expect(strictNoOrder.isQualifiedGciEvidence).toBe(false);

    // 4. evaluateScalarContract without formalOrder -> meshConverged=false, isQualifiedGciEvidence=false
    const scalar = GciEngine.evaluateScalarContract('testScalar', f1, f2, f3, 2.0, 2.0, true, true, true);
    expect(scalar.classification).toBe('GCI_INPUT_MISSING');
    expect(scalar.meshConverged).toBe(false);
    expect(scalar.isQualifiedGciEvidence).toBe(false);

    // 5. Deprecated calculate() explicitly marks non-qualified legacyConstantR
    const legacy = GciEngine.calculate({ phi: [f1, f2, f3], h: [1, 2, 4], r: [2, 2] });
    expect(legacy.legacyConstantR).toBe(true);
    expect(legacy.isQualifiedGciEvidence).toBe(false);
  });

  it('M30-04: Advisory r < 1.30 flagged honestly without arbitrary theorem claim; explicit minRefinementRatio rejects fail-closed', () => {
    const data = makeQualifiedBase(1.0, 0.01, 2.0, [1.0, 1.25, 1.5625]);
    const allowed = GciEngine.evaluateQualifiedContract(data);
    expect(allowed.classification).toBe('GCI_VALID');
    expect(allowed.analysis!.belowAsmeRecommendedRatio13).toBe(true);
    expect(allowed.advisories.some(a => a.includes('ASME_VV20_ADVISORY_R_BELOW_1_30'))).toBe(true);
    expect(allowed.physicalCaseStatus).toBe('UNPROVEN');

    const rejected = GciEngine.evaluateQualifiedContract({ ...data, minRefinementRatio: 1.3 });
    expect(rejected.classification).toBe('GCI_INVALID');
    expect(rejected.valid).toBe(false);
    expect(rejected.isQualifiedGciEvidence).toBe(false);
  });

  it('M30-05: Strict 7-state regime classification (oscillatory, symmetric oscillatory, divergent, super-convergent, sub-asymptotic, AR out-of-band, high GCI)', () => {
    // Oscillatory (R = -1/3 < 0)
    const osc = GciEngine.calculateVariableR({ phi: [1.0, 1.02, 0.96], r: [1.5, 1.5], formalOrder: 2.0 });
    expect(osc.classification).toBe('GCI_OSCILLATORY');
    expect(osc.convergenceRegime).toBe('OSCILLATORY');

    // InteractiveEngineeringWorkbench oscillatory vector: [0.0710, 0.0790, 0.0522], r=[1.3333, 1.5]
    const benchOsc = GciEngine.evaluateScalarContract('dp', 0.0710, 0.0790, 0.0522, 1.3333, 1.5, true, true, true, 2.0);
    expect(benchOsc.classification).toBe('GCI_OSCILLATORY');
    expect(benchOsc.meshConverged).toBe(false);
    expect(benchOsc.isQualifiedGciEvidence).toBe(false);

    // Symmetric pure oscillation (R = -1.0, constant r)
    const symOsc = GciEngine.calculateVariableR({ phi: [1.0, 1.02, 1.0], r: [1.5, 1.5], formalOrder: 2.0 });
    expect(symOsc.classification).toBe('GCI_OSCILLATORY');

    // Divergent (R = 1.5 >= 1)
    const div = GciEngine.calculateVariableR({ phi: [1.1, 1.04, 1.0], r: [1.5, 1.5], formalOrder: 2.0 });
    expect(div.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(div.convergenceRegime).toBe('DIVERGENT');

    // Super-convergent p=4.0 vs formalOrder=2.0
    const sup = GciEngine.calculateVariableR({
      phi: [1.001, 1.0 + 0.001 * Math.pow(1.5, 4), 1.0 + 0.001 * Math.pow(2.25, 4)],
      r: [1.5, 1.5],
      formalOrder: 2.0
    });
    expect(sup.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(sup.reasons.join(';')).toContain('SUPER_CONVERGENT_OR_NON_ASYMPTOTIC_ORDER');

    // Sub-asymptotic p=0.3 vs formalOrder=2.0
    const sub = GciEngine.calculateVariableR({
      phi: [1.01, 1.0 + 0.01 * Math.pow(1.5, 0.3), 1.0 + 0.01 * Math.pow(2.25, 0.3)],
      r: [1.5, 1.5],
      formalOrder: 2.0
    });
    expect(sub.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(sub.reasons.join(';')).toContain('SUB_ASYMPTOTIC_OBSERVED_ORDER');

    // AR out-of-band (|f1/f2| < 0.9) and high GCI (>10%)
    const arBad = GciEngine.calculateVariableR({
      phi: [1.5, 1.0 + 0.5 * 2.25, 1.0 + 0.5 * 5.0625],
      r: [1.5, 1.5],
      formalOrder: 2.0
    });
    expect(arBad.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(arBad.reasons.join(';')).toContain('ASYMPTOTIC_RANGE_OUTSIDE_BAND');
    expect(arBad.reasons.join(';')).toContain('GCI_FINE_EXCEEDS_THRESHOLD');
  });

  it('M30-06: Fails closed on insufficient grids, missing metadata, non-self-similar h1, invalid/mismatched r, wrong ordering, non-finite inputs, and singularities', () => {
    const base = makeQualifiedBase(1.0, 0.01, 2.0, [1.0, 1.5, 2.25]);

    // Insufficient grids
    expect(GciEngine.calculateVariableR({ phi: [1.0, 1.1], r: [1.5] }).classification).toBe('GCI_INSUFFICIENT_GRIDS');
    expect(GciEngine.evaluateQualifiedContract({ fine: makeLevel('F'), medium: makeLevel('M') }).classification).toBe('GCI_INSUFFICIENT_GRIDS');

    // Missing geometry metadata
    expect(GciEngine.evaluateQualifiedContract({
      ...base,
      coarse: makeLevel('C', { canonicalGeometryId: undefined, geometryHash: undefined, characteristicLength: 2.25, firstLayerHeight: 0.0045, cells: 1975, CD: base.coarse!.CD })
    }).classification).toBe('GCI_INPUT_MISSING');

    // Non-self-similar constant firstLayerHeight despite increasing cell counts
    expect(GciEngine.evaluateQualifiedContract({
      ...base,
      coarse: makeLevel('C', { characteristicLength: 2.25, firstLayerHeight: 0.002, cells: 1975, CD: base.coarse!.CD }),
      medium: makeLevel('M', { characteristicLength: 1.5, firstLayerHeight: 0.002, cells: 4444, CD: base.medium!.CD }),
      fine: makeLevel('F', { characteristicLength: 1.0, firstLayerHeight: 0.002, cells: 10000, CD: base.fine!.CD })
    }).classification).toBe('GCI_INVALID');

    // Invalid r <= 1, zero, negative, mismatched r vs h, reversed h ordering, duplicate hashes
    expect(GciEngine.calculateVariableR({ phi: [1.0, 1.1, 1.3], r: [1.0, 1.5], formalOrder: 2.0 }).classification).toBe('GCI_INVALID');
    expect(GciEngine.calculateVariableR({ phi: [1.0, 1.1, 1.3], r: [0.0, 1.5], formalOrder: 2.0 }).classification).toBe('GCI_INVALID');
    expect(GciEngine.calculateVariableR({ phi: [1.0, 1.1, 1.3], r: [-1.5, 1.5], formalOrder: 2.0 }).classification).toBe('GCI_INVALID');
    expect(GciEngine.calculateVariableR({ phi: [1.0, 1.1, 1.3], r: [2.0, 1.5], h: [1.0, 1.5, 2.25], formalOrder: 2.0 }).classification).toBe('GCI_INVALID');
    expect(GciEngine.calculateVariableR({ phi: [1.0, 1.1, 1.3], h: [2.25, 1.5, 1.0], formalOrder: 2.0 }).classification).toBe('GCI_INVALID');
    expect(GciEngine.evaluateQualifiedContract({ ...base, medium: { ...base.medium!, meshHash: base.fine!.meshHash } }).classification).toBe('GCI_INVALID');

    // Non-finite inputs -> GCI_NUMERICAL_FAILURE
    expect(GciEngine.calculateVariableR({ phi: [Number.NaN, 1.1, 1.3], r: [1.5, 1.5], formalOrder: 2.0 }).classification).toBe('GCI_NUMERICAL_FAILURE');
    expect(GciEngine.calculateVariableR({ phi: [1.0, Number.POSITIVE_INFINITY, 1.3], r: [1.5, 1.5], formalOrder: 2.0 }).classification).toBe('GCI_NUMERICAL_FAILURE');
    expect(GciEngine.calculateVariableR({ phi: [1.0, 1.1, 1.3], r: [Number.NaN, 1.5], formalOrder: 2.0 }).classification).toBe('GCI_NUMERICAL_FAILURE');

    // Zero-difference and zero-observable singularities (NO silent p=2.0 or AR=1.0 fallback!)
    const zeroDiff = GciEngine.calculateVariableR({ phi: [1.0, 1.0, 1.0], r: [1.5, 1.5], formalOrder: 2.0 });
    expect(zeroDiff.classification).toBe('GCI_NUMERICAL_FAILURE');
    expect(Number.isNaN(zeroDiff.observedOrder)).toBe(true);
    expect(Number.isNaN(zeroDiff.asymptoticRange)).toBe(true);

    const depZeroDiff = GciEngine.calculate({ phi: [1.0, 1.0, 1.0], h: [1.0, 1.5, 2.25], r: [1.5, 1.5] });
    expect(Number.isNaN(depZeroDiff.p_order)).toBe(true);
    expect(Number.isNaN(depZeroDiff.asymptoticCheck)).toBe(true);

    const zeroPhi = GciEngine.calculateVariableR({ phi: [0.0, 0.01, 0.04], r: [1.5, 1.5], formalOrder: 2.0 });
    expect(zeroPhi.classification).toBe('GCI_NUMERICAL_FAILURE');
    expect(zeroPhi.reasons.join(';')).toContain('ZERO_OBSERVABLE_RELATIVE_ERROR_SINGULARITY');
  });

  it('M30-07: Reproduces exact M027 discrepancy (0.8801 constant-r vs 0.9575 variable-r, 3.65% GCI_21) and rejects both M027 & M029 as GCI_NON_ASYMPTOTIC', () => {
    const m027F1 = 0.010402487341290713;
    const m027F2 = 0.010863718209490844;
    const m027F3 = 0.01212459560744142;
    const m027R21 = Math.sqrt(2156 / 1476);
    const m027R32 = Math.sqrt(1476 / 990);

    const m027Strict = GciEngine.evaluateStrictContract({
      observable: 'CD',
      formalOrder: 2.0,
      refinementRatios: { r21: m027R21, r32: m027R32 },
      coarse: makeLevel('C', { cells: 990, characteristicLength: m027R21 * m027R32, firstLayerHeight: 0.0012, CD: m027F3 }),
      medium: makeLevel('M', { cells: 1476, characteristicLength: m027R21, firstLayerHeight: 0.0009, CD: m027F2 }),
      fine: makeLevel('F', { cells: 2156, characteristicLength: 1.0, firstLayerHeight: 0.0007, CD: m027F1 })
    });

    // Primary output MUST be the exact variable-r ASME V&V 20-2009 / Celik (2008) calculation
    expect(m027Strict.contractMode).toBe('STRICT_REPAIRED_VARIABLE_R');
    expect(m027Strict.observedOrder).toBeCloseTo(4.8781269238, 6);
    expect(m027Strict.extrapolatedObservable).toBeCloseTo(0.01009902, 6);
    expect(m027Strict.gciFinePercent).toBeCloseTo(3.6465716, 4);
    expect(m027Strict.asymptoticRange).toBeCloseTo(0.9575439, 5);
    expect(m027Strict.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(m027Strict.validated).toBe(false);
    expect(m027Strict.contractValidationStatus).toBe('GCI_CONTRACT_FAIL');
    expect(m027Strict.isQualifiedGciEvidence).toBe(false);

    // Deprecated constant-r comparison explains exact 0.8801 vs 0.9575 discrepancy
    expect(m027Strict.legacyConstantRComparison!.usageStatus).toBe('DEPRECATED_DIAGNOSTIC_ONLY_NOT_QUALIFIED');
    expect(m027Strict.legacyConstantRComparison!.asymptoticRange).toBeCloseTo(0.8800783, 5);
    expect(m027Strict.legacyConstantRComparison!.pOrder).toBeCloseTo(5.3080716, 5);
    expect(m027Strict.legacyConstantRComparison!.gciFinePercent).toBeCloseTo(3.1967707, 4);
    expect(m027Strict.legacyConstantRComparison!.formulaMismatchDetected).toBe(true);

    // Exact M029 reproduction: MUST fail closed (NOT GCI_CONTRACT_PASS!)
    const m029Strict = GciEngine.evaluateStrictContract({
      observable: 'CD',
      formalOrder: 2.0,
      refinementRatios: { r21: 1.288352739875626, r32: 1.2945953710207372 },
      coarse: makeLevel('C', { cells: 1023, characteristicLength: 0.24684214780521052, firstLayerHeight: 0.0010282124200690545, CD: 0.012076196059863785 }),
      medium: makeLevel('M', { cells: 1720, characteristicLength: 0.19067127330339925, firstLayerHeight: 0.0008134365848192902, CD: 0.010707201501908953 }),
      fine: makeLevel('F', { cells: 2860, characteristicLength: 0.1479961717020186, firstLayerHeight: 0.0006113987373226386, CD: 0.010244545540541087 })
    });
    expect(m029Strict.observedOrder).toBeCloseTo(4.160581, 5);
    expect(m029Strict.asymptoticRange).toBeCloseTo(0.9567902, 5);
    expect(m029Strict.gciFinePercent).toBeCloseTo(3.019578, 4);
    expect(m029Strict.classification).toBe('GCI_NON_ASYMPTOTIC');
    expect(m029Strict.validated).toBe(false);
    expect(m029Strict.contractValidationStatus).toBe('GCI_CONTRACT_FAIL');
    expect(m029Strict.isQualifiedGciEvidence).toBe(false);
  });
});
