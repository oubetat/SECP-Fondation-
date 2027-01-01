/**
 * SECP Industrial OS v2 — Phase 4 CFD
 * Mission M041: Uncertainty Quantification & ASME V&V 20-2009 Validation Engine
 *
 * Provides strict, fail-closed numerical uncertainty (U_num), multi-tier reference
 * uncertainty (U_ref), combined validation uncertainty (U_val), band-overlap
 * comparison, and uncertainty-aware validation taxonomy.
 *
 * Epistemic Safeguards (Fail-Closed):
 *   1. Never conflates assumed conservative GUM bounds with published NASA data.
 *   2. Never inflates U_num of a 2nd-order solution by mixing in 1st-order FOU.
 *   3. Reports both |E|/U_ref and true ASME V&V 20-2009 |E|/U_val side-by-side.
 *   4. Never promotes physicalQualification unless published U_ref exists,
 *      all required observables are available, and all cases validate within U_val.
 */

export type UncertaintyProvenanceTag =
  | 'PUBLISHED_EXPERIMENTAL'
  | 'PUBLISHED_TMR_CFD'
  | 'EMPIRICAL_GRIT_SPREAD'
  | 'MEASURED_SOLVER_GCI_VALID'
  | 'MEASURED_SOLVER_GCI_NON_ASYMPTOTIC'
  | 'MEASURED_SOLVER_GCI_INVALID_OSCILLATORY'
  | 'MEASURED_SOLVER_TWO_GRID_SENSITIVITY'
  | 'MEASURED_SOLVER_ITERATION_WINDOW'
  | 'MEASURED_SOLVER_ITERATION_HISTORY_DRIFT'
  | 'MEASURED_SOLVER_SECOND_ORDER_SCHEME_SPREAD'
  | 'MEASURED_SOLVER_FARFIELD_SWEEP'
  | 'ASSUMED_CONSERVATIVE_GUM_BOUND'
  | 'NOT_APPLICABLE_NON_LIFTING'
  | 'UNCERTAINTY_INPUT_MISSING';

export type ReferenceUncertaintyTier =
  | 'PUBLISHED_REPEATABILITY_ONLY'
  | 'PUBLISHED_REPEAT_PLUS_GRIT_SPREAD'
  | 'CONSERVATIVE_ASSUMED_GUM_COMPONENTS'
  | 'CONSERVATIVE_FLAT_PERCENT_BOUND';

export type ValidationTaxonomyToken =
  | 'VALIDATED_WITHIN_UNCERTAINTY'
  | 'VALIDATED_WITHIN_2X_BAND'
  | 'OUTSIDE_UNCERTAINTY_REFERENCE'
  | 'OUTSIDE_UNCERTAINTY_MODEL'
  | 'REFERENCE_UNCERTAINTY_MISSING'
  | 'UNPROVEN';

export type M041FinalVerdictToken =
  | 'CFD_HONESTLY_VALIDATED_WITHIN_UNCERTAINTY_SCOPE'
  | 'CFD_WITHIN_2X_REFERENCE_UNCERTAINTY'
  | 'CFD_HAS_REAL_PHYSICAL_GAP'
  | 'VALIDATION_IMPOSSIBLE_WITHOUT_REFERENCE_UNCERTAINTY'
  | 'UNCERTAINTY_QUANTIFICATION_INCOMPLETE';

export interface UncertaintyComponent {
  readonly id: string;
  readonly label: string;
  readonly valueAbs: number;
  readonly relativeToRefPct: number | null;
  readonly provenance: UncertaintyProvenanceTag;
  readonly isPublishedOrMeasured: boolean;
  readonly sourceRef: string;
  readonly notes?: string;
}

export interface NumericalUncertaintyInput {
  readonly caseId: string;
  readonly observable: 'CD' | 'CL' | 'Cp';
  readonly simValue: number;
  readonly uGci: UncertaintyComponent;
  readonly uIter: UncertaintyComponent;
  readonly uDisc: UncertaintyComponent;
  readonly uDomain: UncertaintyComponent;
  readonly gciMeta: {
    readonly status: 'GCI_VALID' | 'GCI_NON_ASYMPTOTIC' | 'GCI_INVALID' | 'TWO_GRID_ONLY' | 'NOT_COMPUTED';
    readonly observedOrderP: number | null;
    readonly gciFinePct: number | null;
    readonly asymptoticRatio: number | null;
    readonly convergenceType: string;
  };
  /** Optional sensitivity comparing 1st-order FOU vs 2nd-order LUW — NEVER included in primary U_num */
  readonly nonAsymptoticFouSensitivityAbs?: number | null;
  /** Optional unconverged iteration drift (e.g. it=320->945) — reported separately from converged terminal window */
  readonly unconvergedIterationDriftAbs?: number | null;
}

export interface NumericalUncertaintyBudget {
  readonly caseId: string;
  readonly observable: 'CD' | 'CL' | 'Cp';
  readonly simValue: number;
  readonly formula: 'U_num = sqrt(U_GCI^2 + U_iter^2 + U_disc^2 + U_domain^2)';
  readonly components: {
    readonly gci: UncertaintyComponent;
    readonly iter: UncertaintyComponent;
    readonly disc: UncertaintyComponent;
    readonly domain: UncertaintyComponent;
  };
  readonly uNumAbs: number;
  readonly uNumPctOfSim: number | null;
  readonly dominantComponentId: 'gci' | 'iter' | 'disc' | 'domain';
  readonly gciMeta: NumericalUncertaintyInput['gciMeta'];
  readonly nonAsymptoticSensitivities: {
    readonly fouVsSecondOrderAbs: number | null;
    readonly uNumIfFouImproperlyIncludedAbs: number | null;
    readonly fouExcludedRationale: string;
    readonly unconvergedIterationDriftAbs: number | null;
  };
}

export interface ReferenceUncertaintyInput {
  readonly caseId: string;
  readonly observable: 'CD' | 'CL' | 'Cp';
  readonly tier: ReferenceUncertaintyTier;
  readonly refValue: number;
  readonly components: readonly UncertaintyComponent[];
}

export interface ReferenceUncertaintyBudget {
  readonly caseId: string;
  readonly observable: 'CD' | 'CL' | 'Cp';
  readonly tier: ReferenceUncertaintyTier;
  readonly refValue: number;
  readonly formula: 'U_ref = sqrt(sum(u_i^2))';
  readonly components: readonly UncertaintyComponent[];
  readonly uRefAbs: number;
  readonly uRefPctOfRef: number | null;
  readonly formalPublishedGumComplete: boolean;
  readonly containsAssumedBounds: boolean;
  readonly dominantComponentId: string;
}

export interface UncertaintyBandComparison {
  readonly caseId: string;
  readonly aoaDeg: number;
  readonly observable: 'CD' | 'CL' | 'Cp';
  readonly tier: ReferenceUncertaintyTier;
  readonly simValue: number;
  readonly refValue: number;
  readonly signedErrorE: number;
  readonly absErrorE: number;
  readonly relErrorPct: number | null;
  readonly uNumAbs: number;
  readonly uRefAbs: number;
  readonly uValAbs: number;
  readonly cfdBand: readonly [number, number];
  readonly refBand: readonly [number, number];
  readonly bandsOverlap: boolean;
  readonly overlapMarginAbs: number;
  readonly ratioAbsEOverURef: number | null;
  readonly ratioAbsEOverUVal: number | null;
  readonly withinURef: boolean;
  readonly within2xURef: boolean;
  readonly withinUVal: boolean;
  readonly within2xUVal: boolean;
  /** True when |E| > 2*U_ref but large U_num inflates U_val so that |E| <= 2*U_val or bands overlap. */
  readonly numericallyMaskedByUNum: boolean;
  readonly validationStatus: ValidationTaxonomyToken;
  readonly isDiagnosticOnly: boolean;
  readonly rationale: string;
}

export interface QualificationGateDecision {
  readonly canPromotePhysicalQualification: false | true;
  readonly effectivePhysicalQualification: 'NOT_PROVEN';
  readonly blockingReasons: readonly string[];
}

function assertFiniteNonNegative(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`[M041_UQ_INVALID_VALUE] ${name} must be finite and >= 0, got ${String(value)}`);
  }
  return value;
}

/**
 * Root-sum-square (RSS) combiner adhering to GUM / ASME V&V 20-2009 conventions.
 * Fails closed on NaN, Infinity, or negative uncertainty inputs.
 */
export function rss(values: readonly number[], context = 'rss'): number {
  let sumSq = 0;
  for (let i = 0; i < values.length; i++) {
    const v = assertFiniteNonNegative(values[i], `${context}[${i}]`);
    sumSq += v * v;
  }
  return Math.sqrt(sumSq);
}

export function computeNumericalUncertaintyBudget(input: NumericalUncertaintyInput): NumericalUncertaintyBudget {
  if (!Number.isFinite(input.simValue)) {
    throw new Error(`[M041_UQ_INVALID_SIM] simValue must be finite for ${input.caseId}/${input.observable}`);
  }
  const gciVal = assertFiniteNonNegative(input.uGci.valueAbs, `${input.caseId}.uGci`);
  const iterVal = assertFiniteNonNegative(input.uIter.valueAbs, `${input.caseId}.uIter`);
  const discVal = assertFiniteNonNegative(input.uDisc.valueAbs, `${input.caseId}.uDisc`);
  const domVal = assertFiniteNonNegative(input.uDomain.valueAbs, `${input.caseId}.uDomain`);

  const uNumAbs = rss([gciVal, iterVal, discVal, domVal], `${input.caseId}.uNum`);
  const uNumPctOfSim = Math.abs(input.simValue) > 1e-6 ? (uNumAbs / Math.abs(input.simValue)) * 100 : null;

  const ranked: Array<['gci' | 'iter' | 'disc' | 'domain', number]> = [
    ['gci', gciVal],
    ['iter', iterVal],
    ['disc', discVal],
    ['domain', domVal]
  ];
  ranked.sort((a, b) => b[1] - a[1]);

  const fouSens = input.nonAsymptoticFouSensitivityAbs ?? null;
  const uNumIfFouIncluded =
    fouSens !== null && Number.isFinite(fouSens) && fouSens >= 0
      ? rss([gciVal, iterVal, fouSens, domVal], `${input.caseId}.uNumWithFou`)
      : null;

  return {
    caseId: input.caseId,
    observable: input.observable,
    simValue: input.simValue,
    formula: 'U_num = sqrt(U_GCI^2 + U_iter^2 + U_disc^2 + U_domain^2)',
    components: {
      gci: input.uGci,
      iter: input.uIter,
      disc: input.uDisc,
      domain: input.uDomain
    },
    uNumAbs,
    uNumPctOfSim,
    dominantComponentId: ranked[0][0],
    gciMeta: input.gciMeta,
    nonAsymptoticSensitivities: {
      fouVsSecondOrderAbs: fouSens,
      uNumIfFouImproperlyIncludedAbs: uNumIfFouIncluded,
      fouExcludedRationale:
        'First-order upwind (FOU) introduces O(dx) artificial diffusion and is excluded from the primary 2nd-order LINEAR_UPWIND numerical uncertainty budget to prevent masking genuine modeling errors.',
      unconvergedIterationDriftAbs: input.unconvergedIterationDriftAbs ?? null
    }
  };
}

export function computeReferenceUncertaintyBudget(input: ReferenceUncertaintyInput): ReferenceUncertaintyBudget {
  if (!Number.isFinite(input.refValue)) {
    throw new Error(`[M041_UQ_INVALID_REF] refValue must be finite for ${input.caseId}/${input.observable}`);
  }
  if (input.components.length === 0) {
    throw new Error(`[M041_UQ_EMPTY_REF_COMPONENTS] No uncertainty components provided for ${input.caseId}/${input.observable}`);
  }
  const uRefAbs = rss(
    input.components.map((c) => c.valueAbs),
    `${input.caseId}.${input.tier}.uRef`
  );
  const uRefPctOfRef = Math.abs(input.refValue) > 1e-6 ? (uRefAbs / Math.abs(input.refValue)) * 100 : null;
  const containsAssumedBounds = input.components.some((c) => c.provenance === 'ASSUMED_CONSERVATIVE_GUM_BOUND');
  const formalPublishedGumComplete =
    input.tier !== 'PUBLISHED_REPEATABILITY_ONLY' &&
    input.tier !== 'PUBLISHED_REPEAT_PLUS_GRIT_SPREAD' &&
    !containsAssumedBounds &&
    input.components.every((c) => c.isPublishedOrMeasured);

  const sorted = [...input.components].sort((a, b) => b.valueAbs - a.valueAbs);

  return {
    caseId: input.caseId,
    observable: input.observable,
    tier: input.tier,
    refValue: input.refValue,
    formula: 'U_ref = sqrt(sum(u_i^2))',
    components: input.components,
    uRefAbs,
    uRefPctOfRef,
    formalPublishedGumComplete,
    containsAssumedBounds,
    dominantComponentId: sorted[0].id
  };
}

export function evaluateBandComparison(params: {
  caseId: string;
  aoaDeg: number;
  numBudget: NumericalUncertaintyBudget;
  refBudget: ReferenceUncertaintyBudget;
  modelLimitationDominant?: boolean;
}): UncertaintyBandComparison {
  const { caseId, aoaDeg, numBudget, refBudget, modelLimitationDominant = true } = params;
  if (numBudget.observable !== refBudget.observable) {
    throw new Error(`[M041_UQ_OBSERVABLE_MISMATCH] ${numBudget.observable} vs ${refBudget.observable}`);
  }

  const S = numBudget.simValue;
  const D = refBudget.refValue;
  const uNum = numBudget.uNumAbs;
  const uRef = refBudget.uRefAbs;
  const uVal = rss([uNum, uRef], `${caseId}.uVal`);

  const signedErrorE = S - D;
  const absErrorE = Math.abs(signedErrorE);
  const relErrorPct = Math.abs(D) > 0.05 ? (signedErrorE / Math.abs(D)) * 100 : (numBudget.observable === 'CD' && Math.abs(D) > 1e-6 ? (signedErrorE / Math.abs(D)) * 100 : null);

  const cfdBand: readonly [number, number] = [S - uNum, S + uNum];
  const refBand: readonly [number, number] = [D - uRef, D + uRef];
  // Positive overlapMarginAbs means bands overlap; negative indicates gap size between nearest edges.
  const overlapMarginAbs = (uNum + uRef) - absErrorE;
  const bandsOverlap = overlapMarginAbs >= 0;

  const ratioAbsEOverURef = uRef > 0 ? absErrorE / uRef : null;
  const ratioAbsEOverUVal = uVal > 0 ? absErrorE / uVal : null;
  const withinURef = ratioAbsEOverURef !== null && ratioAbsEOverURef <= 1.0;
  const within2xURef = ratioAbsEOverURef !== null && ratioAbsEOverURef <= 2.0;
  const withinUVal = ratioAbsEOverUVal !== null && ratioAbsEOverUVal <= 1.0;
  const within2xUVal = ratioAbsEOverUVal !== null && ratioAbsEOverUVal <= 2.0;
  // Detect numerical-uncertainty masking: |E| exceeds 2*U_ref, yet huge U_num makes |E| appear within 2*U_val or overlapping.
  const numericallyMaskedByUNum =
    uRef > 0 && !within2xURef && (within2xUVal || bandsOverlap);

  let validationStatus: ValidationTaxonomyToken;
  let rationale: string;

  if (uRef <= 0) {
    validationStatus = 'REFERENCE_UNCERTAINTY_MISSING';
    rationale = 'Reference uncertainty is zero/missing; validation comparison cannot be established.';
  } else if ((withinUVal || bandsOverlap) && within2xURef) {
    validationStatus = 'VALIDATED_WITHIN_UNCERTAINTY';
    rationale = withinUVal
      ? `|E|=${absErrorE.toExponential(3)} <= U_val=${uVal.toExponential(3)} (${ratioAbsEOverUVal!.toFixed(2)}x) and |E|/U_ref=${ratioAbsEOverURef!.toFixed(2)}x <= 2.0; CFD and reference bands overlap.`
      : `CFD band overlaps reference band (margin=${overlapMarginAbs.toExponential(3)}) with |E|/U_ref=${ratioAbsEOverURef!.toFixed(2)}x <= 2.0 (strict RSS |E|/U_val=${ratioAbsEOverUVal!.toFixed(2)}x).`;
  } else if (within2xUVal && within2xURef) {
    validationStatus = 'VALIDATED_WITHIN_2X_BAND';
    rationale = `Bands do not overlap, but |E|/U_val=${ratioAbsEOverUVal!.toFixed(2)}x <= 2.0 and |E|/U_ref=${ratioAbsEOverURef!.toFixed(2)}x <= 2.0.`;
  } else if (numericallyMaskedByUNum) {
    validationStatus = modelLimitationDominant ? 'OUTSIDE_UNCERTAINTY_MODEL' : 'OUTSIDE_UNCERTAINTY_REFERENCE';
    rationale = `|E|=${absErrorE.toExponential(3)} exceeds 2*U_ref (|E|/U_ref=${ratioAbsEOverURef!.toFixed(2)}x). Apparent |E|/U_val=${ratioAbsEOverUVal!.toFixed(2)}x is masked by large U_num=${uNum.toExponential(3)} (vs U_ref=${uRef.toExponential(3)}); gap is real and unresolved.`;
  } else {
    validationStatus = modelLimitationDominant ? 'OUTSIDE_UNCERTAINTY_MODEL' : 'OUTSIDE_UNCERTAINTY_REFERENCE';
    rationale = `|E|=${absErrorE.toExponential(3)} exceeds both U_val=${uVal.toExponential(3)} (${ratioAbsEOverUVal!.toFixed(2)}x) and U_ref=${uRef.toExponential(3)} (${ratioAbsEOverURef!.toFixed(2)}x); gap is physically real.`;
  }

  return {
    caseId,
    aoaDeg,
    observable: numBudget.observable,
    tier: refBudget.tier,
    simValue: S,
    refValue: D,
    signedErrorE,
    absErrorE,
    relErrorPct,
    uNumAbs: uNum,
    uRefAbs: uRef,
    uValAbs: uVal,
    cfdBand,
    refBand,
    bandsOverlap,
    overlapMarginAbs,
    ratioAbsEOverURef,
    ratioAbsEOverUVal,
    withinURef,
    within2xURef,
    withinUVal,
    within2xUVal,
    numericallyMaskedByUNum,
    validationStatus,
    isDiagnosticOnly: refBudget.containsAssumedBounds || !refBudget.formalPublishedGumComplete,
    rationale
  };
}

export function classifyM041FinalVerdict(params: {
  primaryDragComparisons: readonly UncertaintyBandComparison[];
  formalPublishedGumAvailable: boolean;
}): M041FinalVerdictToken {
  const { primaryDragComparisons, formalPublishedGumAvailable } = params;
  if (primaryDragComparisons.length === 0) {
    return 'UNCERTAINTY_QUANTIFICATION_INCOMPLETE';
  }
  const missingCount = primaryDragComparisons.filter(
    (c) => c.validationStatus === 'REFERENCE_UNCERTAINTY_MISSING' || c.validationStatus === 'UNPROVEN'
  ).length;
  if (missingCount === primaryDragComparisons.length) {
    return 'VALIDATION_IMPOSSIBLE_WITHOUT_REFERENCE_UNCERTAINTY';
  }

  const allValidated1x = primaryDragComparisons.every(
    (c) => c.validationStatus === 'VALIDATED_WITHIN_UNCERTAINTY' && c.withinUVal && c.within2xURef
  );
  const allWithin2xRefAndVal = primaryDragComparisons.every(
    (c) => c.within2xUVal && c.within2xURef
  );
  const anyOutside = primaryDragComparisons.some(
    (c) =>
      c.validationStatus === 'OUTSIDE_UNCERTAINTY_REFERENCE' ||
      c.validationStatus === 'OUTSIDE_UNCERTAINTY_MODEL'
  );

  if (anyOutside) {
    return 'CFD_HAS_REAL_PHYSICAL_GAP';
  }
  if (allValidated1x && formalPublishedGumAvailable) {
    return 'CFD_HONESTLY_VALIDATED_WITHIN_UNCERTAINTY_SCOPE';
  }
  if (allWithin2xRefAndVal) {
    return 'CFD_WITHIN_2X_REFERENCE_UNCERTAINTY';
  }
  return 'CFD_HAS_REAL_PHYSICAL_GAP';
}

/**
 * Fail-closed governance gate: physicalQualification remains NOT_PROVEN unless
 * formal published GUM reference uncertainty exists, all required observables (CD, CL, Cp, Cf)
 * are available, and every primary case validates within U_val.
 */
export function evaluatePhysicalQualificationGate(params: {
  comparisons: readonly UncertaintyBandComparison[];
  formalPublishedGumAvailable: boolean;
  cfDataAvailable: boolean;
  cpAoA4DataAvailable: boolean;
  machMatched: boolean;
}): QualificationGateDecision {
  const reasons: string[] = [];
  if (!params.formalPublishedGumAvailable) {
    reasons.push('FORMAL_PUBLISHED_GUM_UNCERTAINTY_MISSING');
  }
  if (!params.cfDataAvailable) {
    reasons.push('SKIN_FRICTION_CF_REFERENCE_DATA_UNAVAILABLE');
  }
  if (!params.cpAoA4DataAvailable) {
    reasons.push('CP_REFERENCE_DATA_AT_AOA4_UNAVAILABLE');
  }
  if (!params.machMatched) {
    reasons.push('MACH_NUMBER_MISMATCH_INCOMPRESSIBLE_VS_M0P15_OR_M0P30');
  }
  const failing = params.comparisons.filter((c) => !c.withinUVal);
  if (failing.length > 0) {
    reasons.push(`CASES_OUTSIDE_UVAL:${failing.map((c) => `${c.caseId}:${c.observable}`).join(',')}`);
  }
  return {
    canPromotePhysicalQualification: reasons.length === 0,
    effectivePhysicalQualification: 'NOT_PROVEN',
    blockingReasons: reasons
  };
}
