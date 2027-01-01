import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  rss,
  computeNumericalUncertaintyBudget,
  computeReferenceUncertaintyBudget,
  evaluateBandComparison,
  classifyM041FinalVerdict,
  evaluatePhysicalQualificationGate,
  type UncertaintyComponent
} from '../../cfd3d/validation/UncertaintyQuantificationEngine';

const ROOT = path.resolve(process.cwd());

function readJson<T>(rel: string): T {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')) as T;
}

function sha256File(rel: string): string {
  const buf = fs.readFileSync(path.join(ROOT, rel));
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeComp(
  id: string,
  valueAbs: number,
  provenance: UncertaintyComponent['provenance'],
  isPublishedOrMeasured: boolean
): UncertaintyComponent {
  return {
    id,
    label: id,
    valueAbs,
    relativeToRefPct: null,
    provenance,
    isPublishedOrMeasured,
    sourceRef: 'unit-test'
  };
}

describe('Phase 4 Mission M041 — Honest Uncertainty Quantification & Validation Reframing', () => {
  it('M41-01: rss() computes exact root-sum-square and fails closed on invalid inputs', () => {
    expect(rss([0.0003, 0.0004])).toBeCloseTo(0.0005, 12);
    expect(rss([])).toBe(0);
    expect(() => rss([0.001, -0.0001])).toThrow(/finite and >= 0/);
    expect(() => rss([Number.NaN])).toThrow(/finite and >= 0/);
    expect(() => rss([Number.POSITIVE_INFINITY])).toThrow(/finite and >= 0/);
  });

  it('M41-02: computeNumericalUncertaintyBudget() excludes 1st-order FOU from primary U_num', () => {
    const budget = computeNumericalUncertaintyBudget({
      caseId: 'test_case',
      observable: 'CD',
      simValue: 0.01185,
      uGci: makeComp('gci', 0.0003, 'MEASURED_SOLVER_GCI_VALID', true),
      uIter: makeComp('iter', 0.0001, 'MEASURED_SOLVER_ITERATION_WINDOW', true),
      uDisc: makeComp('disc', 0.0002, 'MEASURED_SOLVER_SECOND_ORDER_SCHEME_SPREAD', true),
      uDomain: makeComp('domain', 0.0004, 'MEASURED_SOLVER_FARFIELD_SWEEP', true),
      gciMeta: {
        status: 'GCI_VALID',
        observedOrderP: 2.0,
        gciFinePct: 2.5,
        asymptoticRatio: 1.01,
        convergenceType: 'MONOTONIC'
      },
      nonAsymptoticFouSensitivityAbs: 0.005,
      unconvergedIterationDriftAbs: 0.004
    });

    const expectedPrimary = Math.sqrt(0.0003 ** 2 + 0.0001 ** 2 + 0.0002 ** 2 + 0.0004 ** 2);
    const expectedWithFou = Math.sqrt(0.0003 ** 2 + 0.0001 ** 2 + 0.005 ** 2 + 0.0004 ** 2);

    expect(budget.uNumAbs).toBeCloseTo(expectedPrimary, 12);
    expect(budget.dominantComponentId).toBe('domain');
    expect(budget.nonAsymptoticSensitivities.fouVsSecondOrderAbs).toBe(0.005);
    expect(budget.nonAsymptoticSensitivities.uNumIfFouImproperlyIncludedAbs).toBeCloseTo(expectedWithFou, 12);
    expect(budget.uNumAbs).toBeLessThan(budget.nonAsymptoticSensitivities.uNumIfFouImproperlyIncludedAbs!);
  });

  it('M41-03: computeReferenceUncertaintyBudget() separates published data from assumed GUM bounds', () => {
    const tier1 = computeReferenceUncertaintyBudget({
      caseId: 'aoa0',
      observable: 'CD',
      tier: 'PUBLISHED_REPEATABILITY_ONLY',
      refValue: 0.008077,
      components: [makeComp('repeat', 0.0002, 'PUBLISHED_EXPERIMENTAL', true)]
    });
    expect(tier1.containsAssumedBounds).toBe(false);
    expect(tier1.formalPublishedGumComplete).toBe(false);

    const tier3 = computeReferenceUncertaintyBudget({
      caseId: 'aoa0',
      observable: 'CD',
      tier: 'CONSERVATIVE_ASSUMED_GUM_COMPONENTS',
      refValue: 0.008077,
      components: [
        makeComp('repeat', 0.0002, 'PUBLISHED_EXPERIMENTAL', true),
        makeComp('blockage', 0.00015, 'ASSUMED_CONSERVATIVE_GUM_BOUND', false)
      ]
    });
    expect(tier3.containsAssumedBounds).toBe(true);
    expect(tier3.formalPublishedGumComplete).toBe(false);
    expect(tier3.uRefAbs).toBeCloseTo(0.00025, 12);

    const tier4 = computeReferenceUncertaintyBudget({
      caseId: 'aoa0',
      observable: 'CD',
      tier: 'CONSERVATIVE_FLAT_PERCENT_BOUND',
      refValue: 0.008077,
      components: [makeComp('flat2pct', 0.008077 * 0.02, 'ASSUMED_CONSERVATIVE_GUM_BOUND', false)]
    });
    expect(tier4.containsAssumedBounds).toBe(true);
    expect(tier4.formalPublishedGumComplete).toBe(false);
  });

  it('M41-04: evaluateBandComparison() refuses to let huge U_num mask |E| > 2*U_ref as validated', () => {
    const numHuge = computeNumericalUncertaintyBudget({
      caseId: 'aoa10_masked',
      observable: 'CD',
      simValue: 0.031144,
      uGci: makeComp('gci', 0.0005, 'MEASURED_SOLVER_GCI_VALID', true),
      uIter: makeComp('iter', 0.00006, 'MEASURED_SOLVER_ITERATION_WINDOW', true),
      uDisc: makeComp('disc', 0.0005, 'MEASURED_SOLVER_SECOND_ORDER_SCHEME_SPREAD', true),
      uDomain: makeComp('domain', 0.011282, 'MEASURED_SOLVER_FARFIELD_SWEEP', true),
      gciMeta: {
        status: 'GCI_INVALID',
        observedOrderP: null,
        gciFinePct: null,
        asymptoticRatio: null,
        convergenceType: 'OSCILLATORY'
      }
    });
    const refSmall = computeReferenceUncertaintyBudget({
      caseId: 'aoa10_masked',
      observable: 'CD',
      tier: 'CONSERVATIVE_ASSUMED_GUM_COMPONENTS',
      refValue: 0.011803,
      components: [makeComp('uRef', 0.000343, 'ASSUMED_CONSERVATIVE_GUM_BOUND', false)]
    });

    const masked = evaluateBandComparison({
      caseId: 'aoa10_masked',
      aoaDeg: 10.12,
      numBudget: numHuge,
      refBudget: refSmall,
      modelLimitationDominant: true
    });

    expect(masked.within2xUVal).toBe(true);
    expect(masked.within2xURef).toBe(false);
    expect(masked.numericallyMaskedByUNum).toBe(true);
    expect(masked.validationStatus).toBe('OUTSIDE_UNCERTAINTY_MODEL');
    expect(masked.rationale).toMatch(/masked by large U_num/);

    // Final verdict must also refuse to claim CFD_WITHIN_2X_REFERENCE_UNCERTAINTY
    expect(
      classifyM041FinalVerdict({
        primaryDragComparisons: [masked],
        formalPublishedGumAvailable: false
      })
    ).toBe('CFD_HAS_REAL_PHYSICAL_GAP');

    // Genuine validation case (small E, small U_num relative to U_ref)
    const numTight = computeNumericalUncertaintyBudget({
      caseId: 'tight_case',
      observable: 'CD',
      simValue: 0.00820,
      uGci: makeComp('gci', 0.00010, 'MEASURED_SOLVER_GCI_VALID', true),
      uIter: makeComp('iter', 0.00001, 'MEASURED_SOLVER_ITERATION_WINDOW', true),
      uDisc: makeComp('disc', 0.00005, 'MEASURED_SOLVER_SECOND_ORDER_SCHEME_SPREAD', true),
      uDomain: makeComp('domain', 0.00005, 'MEASURED_SOLVER_FARFIELD_SWEEP', true),
      gciMeta: {
        status: 'GCI_VALID',
        observedOrderP: 2.0,
        gciFinePct: 1.2,
        asymptoticRatio: 1.0,
        convergenceType: 'MONOTONIC'
      }
    });
    const refTight = computeReferenceUncertaintyBudget({
      caseId: 'tight_case',
      observable: 'CD',
      tier: 'CONSERVATIVE_ASSUMED_GUM_COMPONENTS',
      refValue: 0.008077,
      components: [makeComp('uRef', 0.00025, 'PUBLISHED_EXPERIMENTAL', true)]
    });
    const genuine = evaluateBandComparison({
      caseId: 'tight_case',
      aoaDeg: 0,
      numBudget: numTight,
      refBudget: refTight
    });
    expect(genuine.withinUVal).toBe(true);
    expect(genuine.within2xURef).toBe(true);
    expect(genuine.numericallyMaskedByUNum).toBe(false);
    expect(genuine.validationStatus).toBe('VALIDATED_WITHIN_UNCERTAINTY');
  });

  it('M41-05: evaluatePhysicalQualificationGate() fails closed on missing GUM/Cf/Cp/Mach', () => {
    const decision = evaluatePhysicalQualificationGate({
      comparisons: [],
      formalPublishedGumAvailable: false,
      cfDataAvailable: false,
      cpAoA4DataAvailable: false,
      machMatched: false
    });
    expect(decision.canPromotePhysicalQualification).toBe(false);
    expect(decision.effectivePhysicalQualification).toBe('NOT_PROVEN');
    expect(decision.blockingReasons).toContain('FORMAL_PUBLISHED_GUM_UNCERTAINTY_MISSING');
    expect(decision.blockingReasons).toContain('SKIN_FRICTION_CF_REFERENCE_DATA_UNAVAILABLE');
    expect(decision.blockingReasons).toContain('CP_REFERENCE_DATA_AT_AOA4_UNAVAILABLE');
    expect(decision.blockingReasons).toContain('MACH_NUMBER_MISMATCH_INCOMPRESSIBLE_VS_M0P15_OR_M0P30');
  });

  it('M41-06: Persisted M041 deliverables, manifests, TE correction, and M040 frozen invariants verify cleanly', () => {
    const requiredDeliverables = [
      'M041_BASELINE_RECOVERY.json',
      'M041_NUMERICAL_UNCERTAINTY_BUDGET.json',
      'M041_REFERENCE_UNCERTAINTY_BUDGET.json',
      'M041_COMBINED_UNCERTAINTY_COMPARISON.json',
      'M041_NEW_VALIDATION_TAXONOMY.json',
      'M041_REAL_GAP_ANALYSIS.json',
      'M041_RECOMMENDATION.md',
      'M041_STATE_SNAPSHOT.md',
      'M041_READBACK.md',
      'M041_SHA256_MANIFEST.json',
      'SECP-PHASE4-CFD-M041-REPORT.md'
    ];
    for (const rel of requiredDeliverables) {
      expect(fs.existsSync(path.join(ROOT, rel)), `Missing deliverable: ${rel}`).toBe(true);
    }

    // Verify M041 baseline recovery record (55/55 manifest, 6/6 primary cases bit-for-bit)
    const baseline = readJson<{
      status: string;
      m040ManifestVerification: { verifiedOk: number; mismatches: number };
      primarySixCaseVerification: Array<{ manifestMatch: boolean; bitForBitDelta: number }>;
    }>('M041_BASELINE_RECOVERY.json');
    expect(baseline.status).toBe('BASELINE_VERIFIED_BIT_FOR_BIT');
    expect(baseline.m040ManifestVerification.verifiedOk).toBe(55);
    expect(baseline.m040ManifestVerification.mismatches).toBe(0);
    expect(baseline.primarySixCaseVerification.length).toBe(6);
    expect(baseline.primarySixCaseVerification.every((c) => c.manifestMatch && c.bitForBitDelta === 0)).toBe(true);

    // Verify C2 7-component provenance table and C4 TMR spread ratio
    const refDoc = readJson<{
      c2GumComponentTable: Array<{ component: string; source: string }>;
      tmrSecondaryCfdContext: {
        uNumOurOverUNumTmrComparison: {
          aoa0: { ratioOurUNumOverTmrSpreadCd: number };
          aoa10: { ratioOurUNumOverTmrSpreadCd: number; ratioOurUNumOverTmrSpreadCl: number };
        };
      };
    }>('M041_REFERENCE_UNCERTAINTY_BUDGET.json');
    expect(refDoc.c2GumComponentTable.length).toBe(7);
    expect(refDoc.tmrSecondaryCfdContext.uNumOurOverUNumTmrComparison.aoa0.ratioOurUNumOverTmrSpreadCd).toBeGreaterThan(1);
    expect(refDoc.tmrSecondaryCfdContext.uNumOurOverUNumTmrComparison.aoa10.ratioOurUNumOverTmrSpreadCd).toBeGreaterThan(10);

    // Verify D4 scenarios (A, B, C) persisted cleanly
    const compDoc = readJson<{
      d4ReferenceScenarios: Array<{ caseId: string; ratioAbsEOverURef: number; ratioAbsEOverUVal: number }>;
    }>('M041_COMBINED_UNCERTAINTY_COMPARISON.json');
    expect(compDoc.d4ReferenceScenarios.length).toBe(3);
    expect(compDoc.d4ReferenceScenarios[0].ratioAbsEOverURef).toBeCloseTo(0.0014 / 0.0003, 6);
    expect(compDoc.d4ReferenceScenarios[1].ratioAbsEOverURef).toBeCloseTo(0.0014 / 0.0008, 6);
    expect(compDoc.d4ReferenceScenarios[2].ratioAbsEOverURef).toBeCloseTo(0.0014 / 0.0020, 6);

    // Verify M041 SHA-256 manifest (zero mismatches)
    const m041Manifest = readJson<{
      entries: Array<{ path: string; sha256: string }>;
      entryCount: number;
    }>('M041_SHA256_MANIFEST.json');
    expect(m041Manifest.entries.length).toBe(m041Manifest.entryCount);
    expect(m041Manifest.entries.length).toBe(13);
    for (const entry of m041Manifest.entries) {
      expect(sha256File(entry.path), `M041 hash mismatch: ${entry.path}`).toBe(entry.sha256);
    }

    // Verify sealed M040 SHA-256 manifest remains 55/55 intact
    const m040Manifest = readJson<{
      entries: Array<{ path: string; sha256: string }>;
    }>('M040_SHA256_MANIFEST.json');
    expect(m040Manifest.entries.length).toBe(55);
    for (const entry of m040Manifest.entries) {
      expect(sha256File(entry.path), `M040 sealed hash altered: ${entry.path}`).toBe(entry.sha256);
    }

    // Verify frozen governance source files match M040_GOVERNANCE_INVARIANT_AUDIT.json
    const gov = readJson<{
      inputHashes: Record<string, string>;
      productionCapable: boolean;
      physicalQualification: string;
      thermalQualification: string;
      defaultConvectionScheme: string;
    }>('M040_GOVERNANCE_INVARIANT_AUDIT.json');
    for (const [rel, expectedHash] of Object.entries(gov.inputHashes)) {
      expect(sha256File(rel), `Frozen invariant source modified: ${rel}`).toBe(expectedHash);
    }
    expect(gov.productionCapable).toBe(false);
    expect(gov.physicalQualification).toBe('NOT_PROVEN');
    expect(gov.thermalQualification).toBe('UNPROVEN');
    expect(gov.defaultConvectionScheme).toBe('FIRST_ORDER_UPWIND');

    // Verify honest final verdict & TE base drag factual correction
    const taxonomy = readJson<{
      finalVerdict: string;
      verdictByTier: Record<string, string>;
      qualificationGate: {
        canPromotePhysicalQualification: boolean;
        effectivePhysicalQualification: string;
      };
    }>('M041_NEW_VALIDATION_TAXONOMY.json');
    expect(taxonomy.finalVerdict).toBe('CFD_HAS_REAL_PHYSICAL_GAP');
    expect(taxonomy.verdictByTier.PUBLISHED_REPEAT_PLUS_GRIT_SPREAD).toBe('CFD_HAS_REAL_PHYSICAL_GAP');
    expect(taxonomy.verdictByTier.CONSERVATIVE_ASSUMED_GUM_COMPONENTS).toBe('CFD_HAS_REAL_PHYSICAL_GAP');
    expect(taxonomy.verdictByTier.CONSERVATIVE_FLAT_PERCENT_BOUND).toBe('CFD_HAS_REAL_PHYSICAL_GAP');
    expect(taxonomy.qualificationGate.canPromotePhysicalQualification).toBe(false);
    expect(taxonomy.qualificationGate.effectivePhysicalQualification).toBe('NOT_PROVEN');

    const gap = readJson<{
      factualCorrectionToPriorHypothesis: {
        actualMeasuredFromM040: {
          aoa10p12_classicTE_2p52e3c: {
            teShareOfCdPressurePct: number;
          };
        };
      };
    }>('M041_REAL_GAP_ANALYSIS.json');
    const tePct = gap.factualCorrectionToPriorHypothesis.actualMeasuredFromM040.aoa10p12_classicTE_2p52e3c.teShareOfCdPressurePct;
    expect(tePct).toBeGreaterThan(7.0);
    expect(tePct).toBeLessThan(8.5);
  });
});
