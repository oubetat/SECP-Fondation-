/**
 * SECP Industrial OS v2 — CFD GCI Engine (M030 Repaired Fail-Closed Contract)
 *
 * Implements the 3-grid Richardson Extrapolation and Grid Convergence Index (GCI)
 * equations following Celik et al. (2008) / ASME V&V 20-2009 Section 2-4.1 for both
 * constant (r21 == r32) and variable (r21 != r32) refinement ratios.
 *
 * SCOPE & COMPLIANCE LIMITATION:
 * Implementing these 3-grid discretization-error equations alone does NOT constitute
 * full ASME V&V 20-2009 validation compliance. Full compliance additionally requires
 * iterative/round-off error isolation, experimental uncertainty (u_D), validation
 * comparison error (E = S - D), and matched-condition physical modeling provenance.
 *
 * FAIL-CLOSED GUARANTEE:
 * - No silent fallback p = 2.0 or asymptoticRange = 1.0 on invalid/singular inputs.
 * - No hidden universal default for formalOrder (explicit caller contract required).
 * - Legacy/compatibility pathways CANNOT emit GCI_VALID, validated=true, or PASS
 *   when the strict variable-r contract rejects or lacks required inputs.
 */

export type GciClassification =
  | 'GCI_VALID'
  | 'GCI_INVALID'
  | 'GCI_NON_ASYMPTOTIC'
  | 'GCI_OSCILLATORY'
  | 'GCI_INSUFFICIENT_GRIDS'
  | 'GCI_INPUT_MISSING'
  | 'GCI_NUMERICAL_FAILURE';

export type GciConvergenceRegime =
  | 'MONOTONIC'
  | 'OSCILLATORY'
  | 'DIVERGENT'
  | 'DEGENERATE'
  | 'INDETERMINATE';

export type GciMethodKind =
  | 'ASME_VV20_CONSTANT_R'
  | 'ASME_VV20_VARIABLE_R_FIXED_POINT';

export interface GciData {
  phi: number[];      // Solution values (Fine [0], Medium [1], Coarse [2])
  h: number[];        // Grid spacing or characteristic length
  r: number[];        // Refinement ratios r21 = h2/h1, r32 = h3/h2
}

export interface GciResult {
  p_order: number;           // Apparent order of accuracy (NaN on singular/invalid input)
  phi_extrapolated: number;  // Richardson extrapolated value
  gci_fine: number;          // GCI for the fine grid (%)
  gciFineFraction: number;   // GCI fine grid fraction (0..1)
  gciFinePercent: number;    // GCI fine grid percentage (0..100)
  gci_medium: number;        // GCI for the medium grid (%)
  asymptoticCheck: number;   // GCI_32 / (r21^p * GCI_21)
  eps21: number;
  eps32: number;
  monotonicityRatio: number;
  legacyConstantR: true;
  isQualifiedGciEvidence: false;
}

export interface VariableRGciInput {
  /** Solution values ordered strictly [fine, medium, coarse] (minimum length 3). */
  phi: number[];
  /** Optional explicit refinement ratios [r21, r32] where r21 = h2/h1 > 1, r32 = h3/h2 > 1. */
  r?: number[];
  /** Optional characteristic grid spacings [h1, h2, h3] where h3 > h2 > h1 > 0. */
  h?: number[];
  /** GCI safety factor Fs (standard 3-grid recommendation: 1.25 per Roache 1994 / ASME V&V 20-2009). */
  safetyFactor?: number;
  /**
   * Explicit theoretical formal order of the discretization scheme (e.g., 1.0 or 2.0).
   * MUST be provided by the caller; there is NO hidden universal default.
   * Omitting formalOrder prevents GCI_VALID (returns GCI_INPUT_MISSING if no earlier failure triggers).
   */
  formalOrder?: number;
  /** Configurable engineering lower multiplier on formalOrder (default 0.25). Not a universal theorem. */
  minOrderFactor?: number;
  /** Configurable engineering upper multiplier on formalOrder (default 1.25). Not a universal theorem. */
  maxOrderFactor?: number;
  /** Optional operational minimum refinement ratio floor (mathematical minimum is always > 1.0). */
  minRefinementRatio?: number;
  /** Relative tolerance for verifying declared r against h-derived ratios when both are supplied (default 1e-3). */
  ratioConsistencyTol?: number;
  /** Half-width of acceptable asymptotic range band around 1.0 (default 0.1 -> [0.9, 1.1]). */
  asymptoticTolerance?: number;
  /** Maximum acceptable fine-grid GCI percentage (default 10.0%). */
  maxGciPercent?: number;
  /** Fixed-point iteration cap for variable-r order solve (default 100). */
  maxIterations?: number;
  /** Fixed-point convergence tolerance on p (default 1e-12). */
  fixedPointTol?: number;
  /** Require strictly monotonic positive convergence (R in (0, 1)) for GCI_VALID (default true). */
  requireMonotonic?: boolean;
}

export interface VariableRGciResult {
  classification: GciClassification;
  valid: boolean;
  computed: boolean;
  method: GciMethodKind;
  isConstantRatio: boolean;
  convergenceRegime: GciConvergenceRegime;
  reasons: string[];
  advisories: string[];
  r21: number;
  r32: number;
  eps21: number;
  eps32: number;
  monotonicityRatio: number;
  signParameterS: number;
  safetyFactor: number;
  observedOrder: number;
  fixedPointConverged: boolean;
  fixedPointIterations: number;
  fixedPointFinalDelta: number;
  qTerm: number;
  phiExtrapolated: number;
  ea21Fraction: number;
  ea32Fraction: number;
  gci21Fraction: number;
  gci21Percent: number;
  gci32Fraction: number;
  gci32Percent: number;
  asymptoticRange: number;
  asymptoticIdentityRatio: number;
  asymptoticIdentityResidual: number;
  belowAsmeRecommendedRatio13: boolean;
  formalOrder?: number;
  orderBounds?: { min: number; max: number };
}

export interface GridSolutionEvidence {
  meshHash: string;
  solutionStateHash: string;
  geometryHash?: string;
  canonicalGeometryId?: string;
  boundaryConditionSignature?: string;
  convectionScheme?: string;
  turbulenceScheme?: string;
  wallTreatmentCompatible?: boolean;
  forceStabilityPassed?: boolean;
  firstLayerHeight?: number;
  maxAspectRatio?: number;
  CL: number;
  CD?: number;
  Cm?: number;
  converged: boolean;
  iterations: number;
  cells: number;
  faces: number;
  characteristicLength: number;
  cpDistribution?: { x: number; cp: number; side: 'upper' | 'lower' }[];
  cfDistribution?: { x: number; cf: number; side: 'upper' | 'lower' }[];
  yPlus?: { min: number; max: number; mean: number };
  continuationCL?: number;
  continuationDelta?: number;
  determinismPassed?: boolean;
}

export interface StrictGciContractData {
  coarse: GridSolutionEvidence;
  medium: GridSolutionEvidence;
  fine: GridSolutionEvidence;
  refinementRatios: {
    r21: number;
    r32: number;
  };
  /** Observable scalar to audit ('CL' | 'CD' | 'Cm'). Defaults to 'CL'. */
  observable?: 'CL' | 'CD' | 'Cm';
  /**
   * Explicit formal spatial order of the discretization scheme (NO hidden default).
   * If omitted, evaluateStrictContract fails closed with classification='GCI_INPUT_MISSING'
   * and validated=false.
   */
  formalOrder?: number;
  /** Optional configurable engineering order multipliers. */
  minOrderFactor?: number;
  maxOrderFactor?: number;
  /** Operational minimum refinement ratio floor (default 1.2; mathematical minimum is always > 1.0). */
  minRefinementRatio?: number;
  /** Require wallTreatmentCompatible === true on all 3 turbulent grid levels (default true if provided). */
  requireWallTreatmentCompatible?: boolean;
  /** Require self-similar radial firstLayerHeight scaling h1_coarse > h1_medium > h1_fine. */
  requireSelfSimilarWallSpacing?: boolean;
  /** Optional physical case evidence bundle; physicalCaseStatus defaults strictly to UNPROVEN. */
  physicalEvidence?: {
    steadyRansConverged: boolean;
    wallTreatmentCompatible: boolean;
    experimentalReferenceMatched: boolean;
  };
}

export interface QualifiedGciContractData {
  coarse?: GridSolutionEvidence;
  medium?: GridSolutionEvidence;
  fine?: GridSolutionEvidence;
  extraLevelsCount?: number;
  refinementRatios?: {
    r21: number;
    r32: number;
  };
  observable?: 'CL' | 'CD' | 'Cm';
  /** REQUIRED explicit formal theoretical spatial order (NO hidden universal default). */
  formalOrder?: number;
  safetyFactor?: number;
  minOrderFactor?: number;
  maxOrderFactor?: number;
  minRefinementRatio?: number;
  ratioConsistencyTol?: number;
  asymptoticTolerance?: number;
  maxGciPercent?: number;
  requireWallTreatmentCompatible?: boolean;
  requireSelfSimilarWallSpacing?: boolean;
  provenance?: {
    sourceRevision?: string;
    datasetId?: string;
    inputOrigin?: string;
  };
  physicalEvidence?: {
    steadyRansConverged: boolean;
    wallTreatmentCompatible: boolean;
    experimentalReferenceMatched: boolean;
  };
}

export interface QualifiedGciReport {
  classification: GciClassification;
  valid: boolean;
  isQualifiedGciEvidence: boolean;
  prerequisitesPassed: boolean;
  failureReasons: string[];
  advisories: string[];
  observable: 'CL' | 'CD' | 'Cm';
  physicalCaseStatus: 'GCI_PHYSICAL_CASE_VALIDATED' | 'UNPROVEN';
  physicalQualificationNote: string;
  provenance: {
    sourceRevision: string;
    datasetId: string;
    inputOrigin: string;
    gridHashes: { coarse: string; medium: string; fine: string } | null;
    solutionHashes: { coarse: string; medium: string; fine: string } | null;
  };
  analysis: VariableRGciResult | null;
}

export interface LegacyConstantRComparison {
  usageStatus: 'DEPRECATED_DIAGNOSTIC_ONLY_NOT_QUALIFIED';
  pOrder: number;
  phiExtrapolated: number;
  gciFinePercent: number;
  asymptoticRange: number;
  formulaMismatchDetected: boolean;
  pDeltaVsVariableR: number;
  asymptoticRangeDeltaVsVariableR: number;
  note: string;
}

export interface StrictGciReport {
  computed: boolean;
  numericallyValid: boolean;
  meshConverged: boolean;
  validated: boolean;
  valid: boolean;
  isQualifiedGciEvidence: boolean;
  contractMode: 'STRICT_REPAIRED_VARIABLE_R';
  classification: GciClassification;
  classificationReasons: string[];
  advisories: string[];
  contractValidationStatus: 'GCI_CONTRACT_PASS' | 'GCI_CONTRACT_FAIL';
  physicalCaseStatus: 'GCI_PHYSICAL_CASE_VALIDATED' | 'UNPROVEN';
  physicalQualificationNote: string;
  observable: 'CL' | 'CD' | 'Cm';
  prerequisitesPassed: boolean;
  prerequisiteFailureReasons: string[];
  rejectionReason?: string;
  variableRAnalysis?: VariableRGciResult;
  legacyConstantRComparison?: LegacyConstantRComparison;
  coarse: {
    meshHash: string;
    solutionStateHash: string;
    CL: number;
    converged: boolean;
    iterations: number;
  };
  medium: {
    meshHash: string;
    solutionStateHash: string;
    CL: number;
    converged: boolean;
    iterations: number;
  };
  fine: {
    meshHash: string;
    solutionStateHash: string;
    CL: number;
    converged: boolean;
    iterations: number;
  };
  refinementRatios: {
    r21: number;
    r32: number;
  };
  observedOrder: number;
  extrapolatedCL: number;
  extrapolatedObservable: number;
  gciFine: number;
  gciFineFraction: number;
  gciFinePercent: number;
  asymptoticRange: number;
  monotonicityRatio: number;
}

export class GciEngine {
  /**
   * Exact Celik et al. (2008) / ASME V&V 20-2009 Section 2-4.1 3-grid GCI solver
   * supporting constant (r21 == r32) and variable (r21 != r32) refinement ratios
   * via fixed-point iteration on q(p) = ln((r21^p - s) / (r32^p - s)).
   *
   * Fail-closed: never substitutes silent p = 2.0, AR = 1.0, or hidden formalOrder.
   */
  public static calculateVariableR(input: VariableRGciInput): VariableRGciResult {
    const safetyFactor = input.safetyFactor ?? 1.25;
    const minOrderFactor = input.minOrderFactor ?? 0.25;
    const maxOrderFactor = input.maxOrderFactor ?? 1.25;
    const ratioConsistencyTol = input.ratioConsistencyTol ?? 1e-3;
    const asymptoticTolerance = input.asymptoticTolerance ?? 0.1;
    const maxGciPercent = input.maxGciPercent ?? 10.0;
    const maxIterations = input.maxIterations ?? 100;
    const fixedPointTol = input.fixedPointTol ?? 1e-12;
    const requireMonotonic = input.requireMonotonic ?? true;

    const orderBounds =
      input.formalOrder !== undefined && Number.isFinite(input.formalOrder) && input.formalOrder > 0
        ? { min: input.formalOrder * minOrderFactor, max: input.formalOrder * maxOrderFactor }
        : undefined;

    const fail = (
      classification: GciClassification,
      reasons: string[],
      overrides: Partial<VariableRGciResult> = {}
    ): VariableRGciResult => ({
      classification,
      valid: false,
      computed: false,
      method: 'ASME_VV20_VARIABLE_R_FIXED_POINT',
      isConstantRatio: false,
      convergenceRegime: 'INDETERMINATE',
      reasons,
      advisories: [],
      r21: Number.NaN,
      r32: Number.NaN,
      eps21: Number.NaN,
      eps32: Number.NaN,
      monotonicityRatio: Number.NaN,
      signParameterS: Number.NaN,
      safetyFactor,
      observedOrder: Number.NaN,
      fixedPointConverged: false,
      fixedPointIterations: 0,
      fixedPointFinalDelta: Number.NaN,
      qTerm: Number.NaN,
      phiExtrapolated: Number.NaN,
      ea21Fraction: Number.NaN,
      ea32Fraction: Number.NaN,
      gci21Fraction: Number.NaN,
      gci21Percent: Number.NaN,
      gci32Fraction: Number.NaN,
      gci32Percent: Number.NaN,
      asymptoticRange: Number.NaN,
      asymptoticIdentityRatio: Number.NaN,
      asymptoticIdentityResidual: Number.NaN,
      belowAsmeRecommendedRatio13: false,
      formalOrder: input.formalOrder,
      orderBounds,
      ...overrides
    });

    if (!Array.isArray(input.phi)) {
      return fail('GCI_INPUT_MISSING', ['MISSING_PHI_ARRAY']);
    }
    if (input.phi.length < 3) {
      return fail('GCI_INSUFFICIENT_GRIDS', [`INSUFFICIENT_GRIDS: received=${input.phi.length}, required>=3`]);
    }
    const [f1, f2, f3] = input.phi;
    if (!Number.isFinite(f1) || !Number.isFinite(f2) || !Number.isFinite(f3)) {
      return fail('GCI_NUMERICAL_FAILURE', [`NON_FINITE_PHI: [${f1}, ${f2}, ${f3}]`]);
    }
    if (!Number.isFinite(safetyFactor) || safetyFactor <= 0) {
      return fail('GCI_INVALID', [`INVALID_SAFETY_FACTOR: Fs=${safetyFactor}`]);
    }
    if (input.formalOrder !== undefined && (!Number.isFinite(input.formalOrder) || input.formalOrder <= 0)) {
      return fail('GCI_INVALID', [`INVALID_FORMAL_ORDER: formalOrder=${input.formalOrder}`]);
    }

    const hasR = Array.isArray(input.r);
    const hasH = Array.isArray(input.h);
    if (!hasR && !hasH) {
      return fail('GCI_INPUT_MISSING', ['MISSING_REFINEMENT_RATIOS_AND_GRID_SPACINGS']);
    }
    if (hasR && input.r!.length < 2) {
      return fail('GCI_INSUFFICIENT_GRIDS', [`INSUFFICIENT_REFINEMENT_RATIOS: received=${input.r!.length}, required>=2`]);
    }
    if (hasH && input.h!.length < 3) {
      return fail('GCI_INSUFFICIENT_GRIDS', [`INSUFFICIENT_GRID_SPACINGS: received=${input.h!.length}, required>=3`]);
    }

    let r21FromH: number | undefined;
    let r32FromH: number | undefined;
    if (hasH) {
      const [h1, h2, h3] = input.h!;
      if (!Number.isFinite(h1) || !Number.isFinite(h2) || !Number.isFinite(h3)) {
        return fail('GCI_NUMERICAL_FAILURE', [`NON_FINITE_GRID_SPACING: [${h1}, ${h2}, ${h3}]`]);
      }
      if (h1 <= 0 || h2 <= 0 || h3 <= 0) {
        return fail('GCI_INVALID', [`NON_POSITIVE_GRID_SPACING: [${h1}, ${h2}, ${h3}]`]);
      }
      if (!(h3 > h2 && h2 > h1)) {
        return fail('GCI_INVALID', [
          `INVALID_GRID_ORDERING_OR_EQUAL_SPACING: h1=${h1}, h2=${h2}, h3=${h3} (expected h3 > h2 > h1 > 0)`
        ]);
      }
      r21FromH = h2 / h1;
      r32FromH = h3 / h2;
    }

    const r21 = hasR ? input.r![0] : r21FromH!;
    const r32 = hasR ? input.r![1] : r32FromH!;

    if (!Number.isFinite(r21) || !Number.isFinite(r32)) {
      return fail('GCI_NUMERICAL_FAILURE', [`NON_FINITE_REFINEMENT_RATIO: r21=${r21}, r32=${r32}`]);
    }
    if (r21 <= 1.0 || r32 <= 1.0) {
      return fail('GCI_INVALID', [`INVALID_REFINEMENT_RATIO_LE_1: r21=${r21}, r32=${r32}`], { r21, r32 });
    }

    if (hasR && hasH) {
      const d21 = Math.abs(r21 - r21FromH!) / r21FromH!;
      const d32 = Math.abs(r32 - r32FromH!) / r32FromH!;
      if (d21 > ratioConsistencyTol || d32 > ratioConsistencyTol) {
        return fail(
          'GCI_INVALID',
          [
            `REFINEMENT_RATIO_SPACING_MISMATCH: declared=(${r21}, ${r32}) vs h-derived=(${r21FromH}, ${r32FromH}), tol=${ratioConsistencyTol}`
          ],
          { r21, r32 }
        );
      }
    }

    if (input.minRefinementRatio !== undefined) {
      if (!Number.isFinite(input.minRefinementRatio) || input.minRefinementRatio <= 1.0) {
        return fail('GCI_INVALID', [`INVALID_MIN_REFINEMENT_RATIO_CONFIG: ${input.minRefinementRatio}`], { r21, r32 });
      }
      if (r21 < input.minRefinementRatio || r32 < input.minRefinementRatio) {
        return fail(
          'GCI_INVALID',
          [`REFINEMENT_RATIO_BELOW_CONTRACT_FLOOR: r21=${r21}, r32=${r32}, min=${input.minRefinementRatio}`],
          { r21, r32 }
        );
      }
    }

    const advisories: string[] = [];
    const belowAsmeRecommendedRatio13 = r21 < 1.3 || r32 < 1.3;
    if (belowAsmeRecommendedRatio13) {
      advisories.push(
        `ASME_VV20_ADVISORY_R_BELOW_1_30: r21=${r21.toFixed(4)}, r32=${r32.toFixed(4)} (recommended >= 1.30; not a mathematical theorem)`
      );
    }

    const isConstantRatio = Math.abs(r21 - r32) <= 1e-12 * Math.max(r21, r32);
    const method: GciMethodKind = isConstantRatio
      ? 'ASME_VV20_CONSTANT_R'
      : 'ASME_VV20_VARIABLE_R_FIXED_POINT';

    const eps32 = f3 - f2;
    const eps21 = f2 - f1;
    const epsTol = 1e-15;

    if (Math.abs(eps21) <= epsTol && Math.abs(eps32) <= epsTol) {
      return fail(
        'GCI_NUMERICAL_FAILURE',
        [`ZERO_SOLUTION_DIFFERENCE_SINGULARITY: eps21=${eps21}, eps32=${eps32}`],
        { r21, r32, eps21, eps32, method, isConstantRatio, convergenceRegime: 'DEGENERATE', advisories, belowAsmeRecommendedRatio13 }
      );
    }
    if (Math.abs(eps21) <= epsTol || Math.abs(eps32) <= epsTol) {
      return fail(
        'GCI_NUMERICAL_FAILURE',
        [`NEAR_ZERO_DIFFERENCE_SINGULARITY: eps21=${eps21}, eps32=${eps32}`],
        { r21, r32, eps21, eps32, method, isConstantRatio, convergenceRegime: 'DEGENERATE', advisories, belowAsmeRecommendedRatio13 }
      );
    }

    const monotonicityRatio = eps21 / eps32;
    const signParameterS = Math.sign(eps32 / eps21);
    const ratioAbs = Math.abs(eps32 / eps21);

    if (!Number.isFinite(monotonicityRatio) || !Number.isFinite(ratioAbs) || ratioAbs <= 0) {
      return fail(
        'GCI_NUMERICAL_FAILURE',
        [`INVALID_DIFFERENCE_RATIO: eps32/eps21=${eps32 / eps21}`],
        { r21, r32, eps21, eps32, method, isConstantRatio, advisories, belowAsmeRecommendedRatio13 }
      );
    }

    // Solve implicit Celik (2008) / ASME V&V 20-2009 variable-r fixed-point equation.
    // Note: raw R = eps21 / eps32 >= 1 can occur even on exact monotonic convergent grids when
    // r21 > r32 (because medium-to-fine step exceeds coarse-to-medium step). True monotonic
    // convergence vs divergence is therefore determined by the sign of signedP = (ln|eps32/eps21| + q(p))/ln(r21).
    let convergenceRegime: GciConvergenceRegime;
    if (monotonicityRatio < 0) {
      convergenceRegime = 'OSCILLATORY';
    } else if (isConstantRatio && monotonicityRatio >= 1.0) {
      convergenceRegime = 'DIVERGENT';
    } else {
      convergenceRegime = 'MONOTONIC';
    }

    const lnR21 = Math.log(r21);
    if (!Number.isFinite(lnR21) || lnR21 <= 0) {
      return fail(
        'GCI_NUMERICAL_FAILURE',
        [`INVALID_LOG_R21: r21=${r21}, ln(r21)=${lnR21}`],
        { r21, r32, eps21, eps32, monotonicityRatio, signParameterS, method, isConstantRatio, convergenceRegime, advisories, belowAsmeRecommendedRatio13 }
      );
    }

    // Handle exact symmetric oscillation (|eps32/eps21| == 1, R == -1) cleanly as GCI_OSCILLATORY
    if (convergenceRegime === 'OSCILLATORY' && Math.abs(Math.log(ratioAbs)) <= 1e-15 && isConstantRatio && requireMonotonic) {
      return fail(
        'GCI_OSCILLATORY',
        [`SYMMETRIC_OSCILLATORY_CONVERGENCE: R=${monotonicityRatio.toFixed(6)} (s=${signParameterS}, ln(|eps32/eps21|)=0)`],
        { r21, r32, eps21, eps32, monotonicityRatio, signParameterS, method, isConstantRatio, convergenceRegime, advisories, belowAsmeRecommendedRatio13 }
      );
    }

    const lnEpsRatio = Math.log(ratioAbs);
    let p = Math.abs(lnEpsRatio) / lnR21;
    let qTerm = 0.0;
    let fixedPointConverged = false;
    let fixedPointIterations = 0;
    let fixedPointFinalDelta = Number.NaN;

    if (!Number.isFinite(p) || p <= 0) {
      const failClass: GciClassification =
        convergenceRegime === 'OSCILLATORY' && requireMonotonic ? 'GCI_OSCILLATORY' : 'GCI_NUMERICAL_FAILURE';
      return fail(
        failClass,
        [`INVALID_INITIAL_ORDER_P: p0=${p}, ln(|eps32/eps21|)=${lnEpsRatio}, ln(r21)=${lnR21}`],
        { r21, r32, eps21, eps32, monotonicityRatio, signParameterS, method, isConstantRatio, convergenceRegime, advisories, belowAsmeRecommendedRatio13 }
      );
    }

    if (isConstantRatio) {
      qTerm = 0.0;
      fixedPointConverged = true;
      fixedPointIterations = 1;
      fixedPointFinalDelta = 0.0;
    } else {
      for (let iter = 1; iter <= maxIterations; iter++) {
        const num = Math.pow(r21, p) - signParameterS;
        const den = Math.pow(r32, p) - signParameterS;
        if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0 || num / den <= 0) {
          return fail(
            'GCI_NUMERICAL_FAILURE',
            [`FIXED_POINT_Q_SINGULARITY: iter=${iter}, p=${p}, num=${num}, den=${den}, s=${signParameterS}`],
            { r21, r32, eps21, eps32, monotonicityRatio, signParameterS, method, isConstantRatio, convergenceRegime, observedOrder: p, fixedPointIterations: iter, advisories, belowAsmeRecommendedRatio13 }
          );
        }
        const qNext = Math.log(num / den);
        const pNext = Math.abs(lnEpsRatio + qNext) / lnR21;
        if (!Number.isFinite(qNext) || !Number.isFinite(pNext) || pNext <= 0) {
          return fail(
            'GCI_NUMERICAL_FAILURE',
            [`FIXED_POINT_NON_FINITE_OR_NON_POSITIVE_P: iter=${iter}, pNext=${pNext}, q=${qNext}`],
            { r21, r32, eps21, eps32, monotonicityRatio, signParameterS, method, isConstantRatio, convergenceRegime, observedOrder: pNext, fixedPointIterations: iter, qTerm: qNext, advisories, belowAsmeRecommendedRatio13 }
          );
        }
        fixedPointFinalDelta = Math.abs(pNext - p);
        p = pNext;
        qTerm = qNext;
        fixedPointIterations = iter;
        if (fixedPointFinalDelta <= fixedPointTol) {
          fixedPointConverged = true;
          break;
        }
      }
      if (!fixedPointConverged) {
        return fail(
          'GCI_NUMERICAL_FAILURE',
          [`FIXED_POINT_DID_NOT_CONVERGE: maxIterations=${maxIterations}, finalDelta=${fixedPointFinalDelta}, lastP=${p}`],
          { r21, r32, eps21, eps32, monotonicityRatio, signParameterS, method, isConstantRatio, convergenceRegime, observedOrder: p, fixedPointIterations, fixedPointFinalDelta, qTerm, advisories, belowAsmeRecommendedRatio13 }
        );
      }
    }

    // Re-evaluate signed order to catch variable-r divergence honestly without Math.abs masking sign
    const signedOrderAtRoot = (lnEpsRatio + qTerm) / lnR21;
    if (signParameterS > 0 && signedOrderAtRoot <= 0) {
      convergenceRegime = 'DIVERGENT';
    }

    const denom21 = Math.pow(r21, p) - 1.0;
    const denom32 = Math.pow(r32, p) - 1.0;
    if (!Number.isFinite(denom21) || !Number.isFinite(denom32) || Math.abs(denom21) <= 1e-15 || Math.abs(denom32) <= 1e-15) {
      return fail(
        'GCI_NUMERICAL_FAILURE',
        [`EXTRAPOLATION_DENOMINATOR_SINGULARITY: denom21=${denom21}, denom32=${denom32}, p=${p}`],
        { r21, r32, eps21, eps32, monotonicityRatio, signParameterS, method, isConstantRatio, convergenceRegime, observedOrder: p, fixedPointConverged, fixedPointIterations, fixedPointFinalDelta, qTerm, advisories, belowAsmeRecommendedRatio13 }
      );
    }

    const phiExtrapolated = f1 + (f1 - f2) / denom21;

    if (Math.abs(f1) <= 1e-15 || Math.abs(f2) <= 1e-15) {
      return fail(
        'GCI_NUMERICAL_FAILURE',
        [`ZERO_OBSERVABLE_RELATIVE_ERROR_SINGULARITY: f1=${f1}, f2=${f2}`],
        { r21, r32, eps21, eps32, monotonicityRatio, signParameterS, method, isConstantRatio, convergenceRegime, observedOrder: p, fixedPointConverged, fixedPointIterations, fixedPointFinalDelta, qTerm, phiExtrapolated, advisories, belowAsmeRecommendedRatio13 }
      );
    }

    const ea21Fraction = Math.abs((f1 - f2) / f1);
    const ea32Fraction = Math.abs((f2 - f3) / f2);
    const gci21Fraction = (safetyFactor * ea21Fraction) / denom21;
    const gci21Percent = gci21Fraction * 100.0;
    const gci32Fraction = (safetyFactor * ea32Fraction) / denom32;
    const gci32Percent = gci32Fraction * 100.0;

    if (!Number.isFinite(phiExtrapolated) || !Number.isFinite(gci21Percent) || !Number.isFinite(gci32Percent) || gci21Percent <= 0) {
      return fail(
        'GCI_NUMERICAL_FAILURE',
        [`NON_FINITE_OR_ZERO_GCI: phiExt=${phiExtrapolated}, gci21=${gci21Percent}, gci32=${gci32Percent}`],
        { r21, r32, eps21, eps32, monotonicityRatio, signParameterS, method, isConstantRatio, convergenceRegime, observedOrder: p, fixedPointConverged, fixedPointIterations, fixedPointFinalDelta, qTerm, phiExtrapolated, ea21Fraction, ea32Fraction, advisories, belowAsmeRecommendedRatio13 }
      );
    }

    const r21PowP = Math.pow(r21, p);
    const asymptoticRange = gci32Percent / (r21PowP * gci21Percent);
    const asymptoticIdentityRatio = Math.abs(f1 / f2);
    const asymptoticIdentityResidual = Math.abs(asymptoticRange - asymptoticIdentityRatio);

    if (!Number.isFinite(asymptoticRange)) {
      return fail(
        'GCI_NUMERICAL_FAILURE',
        [`NON_FINITE_ASYMPTOTIC_RANGE: AR=${asymptoticRange}`],
        { r21, r32, eps21, eps32, monotonicityRatio, signParameterS, method, isConstantRatio, convergenceRegime, observedOrder: p, fixedPointConverged, fixedPointIterations, fixedPointFinalDelta, qTerm, phiExtrapolated, ea21Fraction, ea32Fraction, gci21Fraction, gci21Percent, gci32Fraction, gci32Percent, advisories, belowAsmeRecommendedRatio13 }
      );
    }

    if (convergenceRegime === 'MONOTONIC') {
      advisories.push(
        `ASYMPTOTIC_IDENTITY_NOTE: AR=${asymptoticRange.toFixed(6)} satisfies AR ~= |f1/f2|=${asymptoticIdentityRatio.toFixed(6)} (residual=${asymptoticIdentityResidual.toExponential(2)}) algebraically from the fixed-point solve; AR near 1 alone cannot independently prove asymptoticity without checking p against explicit formalOrder.`
      );
    }

    const reasons: string[] = [];
    let classification: GciClassification;

    if (convergenceRegime === 'OSCILLATORY' && requireMonotonic) {
      classification = 'GCI_OSCILLATORY';
      reasons.push(`OSCILLATORY_CONVERGENCE: R=${monotonicityRatio.toFixed(6)} < 0 (s=${signParameterS})`);
    } else if (convergenceRegime === 'DIVERGENT') {
      classification = 'GCI_NON_ASYMPTOTIC';
      reasons.push(`DIVERGENT_GRID_SEQUENCE: R=${monotonicityRatio.toFixed(6)} >= 1.0`);
    } else {
      const asymMin = 1.0 - asymptoticTolerance;
      const asymMax = 1.0 + asymptoticTolerance;
      if (asymptoticRange < asymMin || asymptoticRange > asymMax) {
        reasons.push(`ASYMPTOTIC_RANGE_OUTSIDE_BAND: AR=${asymptoticRange.toFixed(6)} outside [${asymMin.toFixed(3)}, ${asymMax.toFixed(3)}]`);
      }
      if (gci21Percent > maxGciPercent) {
        reasons.push(`GCI_FINE_EXCEEDS_THRESHOLD: gci21=${gci21Percent.toFixed(4)}% > ${maxGciPercent.toFixed(2)}%`);
      }
      if (orderBounds !== undefined) {
        if (p > orderBounds.max) {
          reasons.push(`SUPER_CONVERGENT_OR_NON_ASYMPTOTIC_ORDER: p=${p.toFixed(6)} > max=${orderBounds.max.toFixed(4)} (formalOrder=${input.formalOrder})`);
        } else if (p < orderBounds.min) {
          reasons.push(`SUB_ASYMPTOTIC_OBSERVED_ORDER: p=${p.toFixed(6)} < min=${orderBounds.min.toFixed(4)} (formalOrder=${input.formalOrder})`);
        }
        classification = reasons.length === 0 ? 'GCI_VALID' : 'GCI_NON_ASYMPTOTIC';
      } else if (reasons.length > 0) {
        classification = 'GCI_NON_ASYMPTOTIC';
      } else {
        reasons.push('MISSING_EXPLICIT_FORMAL_ORDER: caller must supply formalOrder to evaluate asymptotic order admissibility');
        classification = 'GCI_INPUT_MISSING';
      }
    }

    return {
      classification,
      valid: classification === 'GCI_VALID',
      computed: true,
      method,
      isConstantRatio,
      convergenceRegime,
      reasons,
      advisories,
      r21,
      r32,
      eps21,
      eps32,
      monotonicityRatio,
      signParameterS,
      safetyFactor,
      observedOrder: p,
      fixedPointConverged,
      fixedPointIterations,
      fixedPointFinalDelta,
      qTerm,
      phiExtrapolated,
      ea21Fraction,
      ea32Fraction,
      gci21Fraction,
      gci21Percent,
      gci32Fraction,
      gci32Percent,
      asymptoticRange,
      asymptoticIdentityRatio,
      asymptoticIdentityResidual,
      belowAsmeRecommendedRatio13,
      formalOrder: input.formalOrder,
      orderBounds
    };
  }

  /**
   * Full fail-closed 7-state GCI qualification contract.
   * Requires explicit formalOrder, complete geometric/solver metadata, consistent h/r ratios,
   * converged unique grid solutions, and provenance.
   */
  public static evaluateQualifiedContract(data: QualifiedGciContractData): QualifiedGciReport {
    const observable = data.observable ?? 'CL';
    const provenanceBase = {
      sourceRevision: data.provenance?.sourceRevision ?? 'INPUT_MISSING',
      datasetId: data.provenance?.datasetId ?? 'INPUT_MISSING',
      inputOrigin: data.provenance?.inputOrigin ?? 'INPUT_MISSING'
    };

    const failReport = (
      classification: GciClassification,
      failureReasons: string[],
      analysis: VariableRGciResult | null = null,
      advisories: string[] = [],
      prerequisitesPassed = false
    ): QualifiedGciReport => ({
      classification,
      valid: false,
      isQualifiedGciEvidence: false,
      prerequisitesPassed,
      failureReasons,
      advisories,
      observable,
      physicalCaseStatus: 'UNPROVEN',
      physicalQualificationNote: `${classification}: GCI qualification contract unmet; physical qualification remains UNPROVEN.`,
      provenance: {
        ...provenanceBase,
        gridHashes:
          data.coarse && data.medium && data.fine
            ? { coarse: data.coarse.meshHash, medium: data.medium.meshHash, fine: data.fine.meshHash }
            : null,
        solutionHashes:
          data.coarse && data.medium && data.fine
            ? {
                coarse: data.coarse.solutionStateHash,
                medium: data.medium.solutionStateHash,
                fine: data.fine.solutionStateHash
              }
            : null
      },
      analysis
    });

    const presentLevels = [data.coarse, data.medium, data.fine].filter(Boolean).length + (data.extraLevelsCount ?? 0);
    if (presentLevels < 3 || !data.coarse || !data.medium || !data.fine) {
      return failReport('GCI_INSUFFICIENT_GRIDS', [`INSUFFICIENT_GRIDS: present=${presentLevels}, required>=3`]);
    }

    const { coarse, medium, fine } = data;
    const missingMetadata: string[] = [];

    if (!data.refinementRatios) missingMetadata.push('MISSING_REFINEMENT_RATIOS');
    if (data.formalOrder === undefined || !Number.isFinite(data.formalOrder) || data.formalOrder <= 0) {
      missingMetadata.push('MISSING_OR_INVALID_FORMAL_ORDER');
    }

    const checkLevelMeta = (label: string, g: GridSolutionEvidence) => {
      if (!g.meshHash) missingMetadata.push(`MISSING_MESH_HASH_${label}`);
      if (!g.solutionStateHash) missingMetadata.push(`MISSING_SOLUTION_HASH_${label}`);
      if (!g.canonicalGeometryId && !g.geometryHash) missingMetadata.push(`MISSING_GEOMETRY_ID_${label}`);
      if (!g.boundaryConditionSignature) missingMetadata.push(`MISSING_BC_SIGNATURE_${label}`);
      if (!g.convectionScheme) missingMetadata.push(`MISSING_CONVECTION_SCHEME_${label}`);
      if (!g.turbulenceScheme) missingMetadata.push(`MISSING_TURBULENCE_SCHEME_${label}`);
      if (g.characteristicLength === undefined || !Number.isFinite(g.characteristicLength) || g.characteristicLength <= 0) {
        missingMetadata.push(`MISSING_OR_INVALID_CHARACTERISTIC_LENGTH_${label}`);
      }
      if (data.requireSelfSimilarWallSpacing !== false && (g.firstLayerHeight === undefined || !Number.isFinite(g.firstLayerHeight) || g.firstLayerHeight <= 0)) {
        missingMetadata.push(`MISSING_OR_INVALID_FIRST_LAYER_HEIGHT_${label}`);
      }
      if (data.requireWallTreatmentCompatible !== false && g.wallTreatmentCompatible === undefined) {
        missingMetadata.push(`MISSING_WALL_TREATMENT_COMPATIBILITY_${label}`);
      }
    };

    checkLevelMeta('COARSE', coarse);
    checkLevelMeta('MEDIUM', medium);
    checkLevelMeta('FINE', fine);

    if (missingMetadata.length > 0) {
      return failReport('GCI_INPUT_MISSING', missingMetadata);
    }

    const invalidReasons: string[] = [];
    if (!coarse.converged) invalidReasons.push('GRID_COARSE_NOT_CONVERGED');
    if (!medium.converged) invalidReasons.push('GRID_MEDIUM_NOT_CONVERGED');
    if (!fine.converged) invalidReasons.push('GRID_FINE_NOT_CONVERGED');
    if (coarse.forceStabilityPassed === false || medium.forceStabilityPassed === false || fine.forceStabilityPassed === false) {
      invalidReasons.push('FORCE_STABILITY_FAILED');
    }
    if (coarse.meshHash === medium.meshHash || medium.meshHash === fine.meshHash || coarse.meshHash === fine.meshHash) {
      invalidReasons.push('DUPLICATE_MESH_HASHES');
    }
    if (
      coarse.solutionStateHash === medium.solutionStateHash ||
      medium.solutionStateHash === fine.solutionStateHash ||
      coarse.solutionStateHash === fine.solutionStateHash
    ) {
      invalidReasons.push('DUPLICATE_SOLUTION_HASHES');
    }
    if (!(fine.cells > medium.cells && medium.cells > coarse.cells)) {
      invalidReasons.push(`NON_MONOTONIC_CELL_COUNTS: ${coarse.cells} -> ${medium.cells} -> ${fine.cells}`);
    }
    const geoC = coarse.canonicalGeometryId ?? coarse.geometryHash;
    const geoM = medium.canonicalGeometryId ?? medium.geometryHash;
    const geoF = fine.canonicalGeometryId ?? fine.geometryHash;
    if (geoC !== geoM || geoM !== geoF) invalidReasons.push('INHOMOGENEOUS_GEOMETRY_FAMILY');
    if (coarse.boundaryConditionSignature !== medium.boundaryConditionSignature || medium.boundaryConditionSignature !== fine.boundaryConditionSignature) {
      invalidReasons.push('INHOMOGENEOUS_BOUNDARY_CONDITIONS');
    }
    if (coarse.convectionScheme !== medium.convectionScheme || medium.convectionScheme !== fine.convectionScheme) {
      invalidReasons.push('INHOMOGENEOUS_CONVECTION_SCHEME');
    }
    if (coarse.turbulenceScheme !== medium.turbulenceScheme || medium.turbulenceScheme !== fine.turbulenceScheme) {
      invalidReasons.push('INHOMOGENEOUS_TURBULENCE_SCHEME');
    }
    if (data.requireWallTreatmentCompatible !== false) {
      if (coarse.wallTreatmentCompatible !== true) invalidReasons.push('GRID_COARSE_WALL_TREATMENT_INCOMPATIBLE');
      if (medium.wallTreatmentCompatible !== true) invalidReasons.push('GRID_MEDIUM_WALL_TREATMENT_INCOMPATIBLE');
      if (fine.wallTreatmentCompatible !== true) invalidReasons.push('GRID_FINE_WALL_TREATMENT_INCOMPATIBLE');
    }
    if (data.requireSelfSimilarWallSpacing !== false) {
      if (!(coarse.firstLayerHeight! > medium.firstLayerHeight! && medium.firstLayerHeight! > fine.firstLayerHeight!)) {
        invalidReasons.push(
          `NON_SELF_SIMILAR_FIRST_LAYER_HEIGHT: coarse=${coarse.firstLayerHeight}, medium=${medium.firstLayerHeight}, fine=${fine.firstLayerHeight}`
        );
      }
    }

    if (invalidReasons.length > 0) {
      return failReport('GCI_INVALID', invalidReasons);
    }

    const extractObs = (g: GridSolutionEvidence): number => {
      if (observable === 'CD') return g.CD ?? Number.NaN;
      if (observable === 'Cm') return g.Cm ?? Number.NaN;
      return g.CL;
    };

    const analysis = this.calculateVariableR({
      phi: [extractObs(fine), extractObs(medium), extractObs(coarse)],
      h: [fine.characteristicLength, medium.characteristicLength, coarse.characteristicLength],
      r: [data.refinementRatios!.r21, data.refinementRatios!.r32],
      safetyFactor: data.safetyFactor,
      formalOrder: data.formalOrder,
      minOrderFactor: data.minOrderFactor,
      maxOrderFactor: data.maxOrderFactor,
      minRefinementRatio: data.minRefinementRatio,
      ratioConsistencyTol: data.ratioConsistencyTol,
      asymptoticTolerance: data.asymptoticTolerance,
      maxGciPercent: data.maxGciPercent
    });

    if (analysis.classification !== 'GCI_VALID') {
      return failReport(analysis.classification, analysis.reasons, analysis, analysis.advisories, true);
    }

    const phys = data.physicalEvidence;
    const physicalValidated = Boolean(
      phys &&
      phys.steadyRansConverged === true &&
      phys.wallTreatmentCompatible === true &&
      phys.experimentalReferenceMatched === true
    );

    return {
      classification: 'GCI_VALID',
      valid: true,
      isQualifiedGciEvidence: true,
      prerequisitesPassed: true,
      failureReasons: [],
      advisories: analysis.advisories,
      observable,
      physicalCaseStatus: physicalValidated ? 'GCI_PHYSICAL_CASE_VALIDATED' : 'UNPROVEN',
      physicalQualificationNote: physicalValidated
        ? 'GCI_VALID and physical case evidence matched; solver-wide productionCapable remains governed by ProductionQualificationGate.'
        : 'GCI_VALID only (3-grid numerical contract passed); physical case qualification remains UNPROVEN.',
      provenance: {
        ...provenanceBase,
        gridHashes: { coarse: coarse.meshHash, medium: medium.meshHash, fine: fine.meshHash },
        solutionHashes: {
          coarse: coarse.solutionStateHash,
          medium: medium.solutionStateHash,
          fine: fine.solutionStateHash
        }
      },
      analysis
    };
  }

  /**
   * @deprecated Constant-r formula retained solely for diagnostic comparison against
   * historical M027/M028/M029 reports. Fails closed (returns NaN) on singularities or
   * non-finite/invalid inputs. Output is NEVER qualified GCI evidence.
   */
  public static calculate(data: GciData): GciResult {
    const { phi, r } = data;
    const f1 = phi[0];
    const f2 = phi[1];
    const f3 = phi[2];
    const r21 = r[0];
    const r32 = r[1];

    const eps32 = f3 - f2;
    const eps21 = f2 - f1;

    const bad: GciResult = {
      p_order: Number.NaN,
      phi_extrapolated: Number.NaN,
      gci_fine: Number.NaN,
      gciFineFraction: Number.NaN,
      gciFinePercent: Number.NaN,
      gci_medium: Number.NaN,
      asymptoticCheck: Number.NaN,
      eps21,
      eps32,
      monotonicityRatio: Number.NaN,
      legacyConstantR: true,
      isQualifiedGciEvidence: false
    };

    if (
      !Number.isFinite(f1) || !Number.isFinite(f2) || !Number.isFinite(f3) ||
      !Number.isFinite(r21) || !Number.isFinite(r32) || r21 <= 1.0 || r32 <= 1.0 ||
      Math.abs(eps21) <= 1e-15 || Math.abs(eps32) <= 1e-15
    ) {
      return bad;
    }

    const monotonicityRatio = eps21 / eps32;
    const ratio = Math.abs(eps32 / eps21);
    const p = Math.abs(Math.log(ratio) / Math.log(r21));
    if (!Number.isFinite(p) || p <= 0) {
      return { ...bad, monotonicityRatio };
    }

    const denom = Math.pow(r21, p) - 1;
    const denom32 = Math.pow(r32, p) - 1;
    if (Math.abs(denom) <= 1e-15 || Math.abs(denom32) <= 1e-15 || Math.abs(f1) <= 1e-15 || Math.abs(f2) <= 1e-15) {
      return { ...bad, p_order: p, monotonicityRatio };
    }

    const phi_ext = f1 + (f1 - f2) / denom;
    const safetyFactor = 1.25;
    const ea21 = Math.abs((f1 - f2) / f1);
    const gciFineFraction = (safetyFactor * ea21) / denom;
    const gci_fine = gciFineFraction * 100;
    const ea32 = Math.abs((f2 - f3) / f2);
    const gci_medium = (safetyFactor * ea32) / denom32 * 100;
    const asymptoticCheck = gci_fine > 0 ? gci_medium / (Math.pow(r21, p) * gci_fine) : Number.NaN;

    return {
      p_order: p,
      phi_extrapolated: phi_ext,
      gci_fine,
      gciFineFraction,
      gciFinePercent: gci_fine,
      gci_medium,
      asymptoticCheck,
      eps21,
      eps32,
      monotonicityRatio,
      legacyConstantR: true,
      isQualifiedGciEvidence: false
    };
  }

  /**
   * Repaired strict contract used by benchmark/reporting callers (e.g. Naca0012SstBenchmark).
   * Enforces the variable-r ASME V&V 20-2009 equation and explicit formalOrder requirement.
   * CANNOT silently return validated=true, GCI_CONTRACT_PASS, or GCI_VALID when the
   * variable-r contract rejects or lacks required formalOrder/metadata.
   */
  public static evaluateStrictContract(data: StrictGciContractData): StrictGciReport {
    const { coarse, medium, fine, refinementRatios } = data;
    const observable = data.observable ?? 'CL';
    const minRatio = data.minRefinementRatio ?? 1.2;

    const extractObs = (g: GridSolutionEvidence): number => {
      if (observable === 'CD') return g.CD ?? Number.NaN;
      if (observable === 'Cm') return g.Cm ?? Number.NaN;
      return g.CL;
    };

    const phiFine = extractObs(fine);
    const phiMedium = extractObs(medium);
    const phiCoarse = extractObs(coarse);

    const prerequisiteFailureReasons: string[] = [];

    const emptyReport = (
      classification: GciClassification,
      rejectionReason: string
    ): StrictGciReport => ({
      computed: false,
      numericallyValid: false,
      meshConverged: false,
      validated: false,
      valid: false,
      isQualifiedGciEvidence: false,
      contractMode: 'STRICT_REPAIRED_VARIABLE_R',
      classification,
      classificationReasons: prerequisiteFailureReasons.length > 0 ? [...prerequisiteFailureReasons] : [rejectionReason],
      advisories: [],
      contractValidationStatus: 'GCI_CONTRACT_FAIL',
      physicalCaseStatus: 'UNPROVEN',
      physicalQualificationNote: `${classification}: GCI contract prerequisites failed; physical qualification remains UNPROVEN.`,
      observable,
      prerequisitesPassed: false,
      prerequisiteFailureReasons: prerequisiteFailureReasons.length > 0 ? prerequisiteFailureReasons : [rejectionReason],
      rejectionReason,
      coarse: { meshHash: coarse.meshHash, solutionStateHash: coarse.solutionStateHash, CL: coarse.CL, converged: coarse.converged, iterations: coarse.iterations },
      medium: { meshHash: medium.meshHash, solutionStateHash: medium.solutionStateHash, CL: medium.CL, converged: medium.converged, iterations: medium.iterations },
      fine: { meshHash: fine.meshHash, solutionStateHash: fine.solutionStateHash, CL: fine.CL, converged: fine.converged, iterations: fine.iterations },
      refinementRatios,
      observedOrder: Number.NaN,
      extrapolatedCL: Number.NaN,
      extrapolatedObservable: Number.NaN,
      gciFine: Number.NaN,
      gciFineFraction: Number.NaN,
      gciFinePercent: Number.NaN,
      asymptoticRange: Number.NaN,
      monotonicityRatio: Number.NaN
    });

    // 1. Strict Convergence & Uniqueness Checks
    if (!fine.converged) prerequisiteFailureReasons.push('GRID_FINE_NOT_CONVERGED');
    if (!medium.converged) prerequisiteFailureReasons.push('GRID_MEDIUM_NOT_CONVERGED');
    if (!coarse.converged) prerequisiteFailureReasons.push('GRID_COARSE_NOT_CONVERGED');
    if (fine.forceStabilityPassed === false || medium.forceStabilityPassed === false || coarse.forceStabilityPassed === false) {
      prerequisiteFailureReasons.push('FORCE_STABILITY_FAILED');
    }

    if (fine.meshHash === medium.meshHash || medium.meshHash === coarse.meshHash || fine.meshHash === coarse.meshHash) {
      prerequisiteFailureReasons.push('DUPLICATE_MESH_HASHES');
    }
    if (
      fine.solutionStateHash === medium.solutionStateHash ||
      medium.solutionStateHash === coarse.solutionStateHash ||
      fine.solutionStateHash === coarse.solutionStateHash
    ) {
      prerequisiteFailureReasons.push('DUPLICATE_SOLUTION_HASHES');
    }

    if (!Number.isFinite(phiFine) || !Number.isFinite(phiMedium) || !Number.isFinite(phiCoarse)) {
      prerequisiteFailureReasons.push(`NON_FINITE_OBSERVABLE_${observable}`);
    }

    // 2. Homogeneous Refinement Family & Documented Ratios
    if (
      !Number.isFinite(refinementRatios.r21) ||
      !Number.isFinite(refinementRatios.r32) ||
      refinementRatios.r21 < minRatio ||
      refinementRatios.r32 < minRatio
    ) {
      prerequisiteFailureReasons.push(
        `INSUFFICIENT_REFINEMENT_RATIO: r21=${refinementRatios.r21}, r32=${refinementRatios.r32}, min=${minRatio}`
      );
    }
    if (!(fine.cells > medium.cells && medium.cells > coarse.cells)) {
      prerequisiteFailureReasons.push(`NON_MONOTONIC_CELL_COUNTS: ${coarse.cells} -> ${medium.cells} -> ${fine.cells}`);
    }
    if (
      fine.canonicalGeometryId && medium.canonicalGeometryId && coarse.canonicalGeometryId &&
      (fine.canonicalGeometryId !== medium.canonicalGeometryId || medium.canonicalGeometryId !== coarse.canonicalGeometryId)
    ) {
      prerequisiteFailureReasons.push('INHOMOGENEOUS_GEOMETRY_FAMILY');
    }
    if (
      fine.boundaryConditionSignature && medium.boundaryConditionSignature && coarse.boundaryConditionSignature &&
      (fine.boundaryConditionSignature !== medium.boundaryConditionSignature || medium.boundaryConditionSignature !== coarse.boundaryConditionSignature)
    ) {
      prerequisiteFailureReasons.push('INHOMOGENEOUS_BOUNDARY_CONDITIONS');
    }
    if (
      fine.convectionScheme && medium.convectionScheme && coarse.convectionScheme &&
      (fine.convectionScheme !== medium.convectionScheme || medium.convectionScheme !== coarse.convectionScheme)
    ) {
      prerequisiteFailureReasons.push('INHOMOGENEOUS_CONVECTION_SCHEME');
    }
    if (
      fine.turbulenceScheme && medium.turbulenceScheme && coarse.turbulenceScheme &&
      (fine.turbulenceScheme !== medium.turbulenceScheme || medium.turbulenceScheme !== coarse.turbulenceScheme)
    ) {
      prerequisiteFailureReasons.push('INHOMOGENEOUS_TURBULENCE_SCHEME');
    }

    // 3. Wall-Treatment Compatibility & Self-Similar Radial Spacing
    const hasWallCompatFlags =
      fine.wallTreatmentCompatible !== undefined ||
      medium.wallTreatmentCompatible !== undefined ||
      coarse.wallTreatmentCompatible !== undefined;
    if (data.requireWallTreatmentCompatible !== false && hasWallCompatFlags) {
      if (coarse.wallTreatmentCompatible !== true) prerequisiteFailureReasons.push('GRID_COARSE_WALL_TREATMENT_INCOMPATIBLE');
      if (medium.wallTreatmentCompatible !== true) prerequisiteFailureReasons.push('GRID_MEDIUM_WALL_TREATMENT_INCOMPATIBLE');
      if (fine.wallTreatmentCompatible !== true) prerequisiteFailureReasons.push('GRID_FINE_WALL_TREATMENT_INCOMPATIBLE');
    }

    const hasFirstLayerHeights =
      fine.firstLayerHeight !== undefined &&
      medium.firstLayerHeight !== undefined &&
      coarse.firstLayerHeight !== undefined;
    if (data.requireSelfSimilarWallSpacing !== false && hasFirstLayerHeights) {
      const hFine = fine.firstLayerHeight!;
      const hMed = medium.firstLayerHeight!;
      const hCoarse = coarse.firstLayerHeight!;
      if (!(hCoarse > hMed && hMed > hFine)) {
        prerequisiteFailureReasons.push(
          `NON_SELF_SIMILAR_FIRST_LAYER_HEIGHT: coarse=${hCoarse}, medium=${hMed}, fine=${hFine}`
        );
      }
    }

    if (prerequisiteFailureReasons.length > 0) {
      return emptyReport('GCI_INVALID', prerequisiteFailureReasons.join('; '));
    }

    // 4. Repaired Variable-r Calculation (NO hidden formalOrder=2.0 default!)
    const variableRAnalysis = this.calculateVariableR({
      phi: [phiFine, phiMedium, phiCoarse],
      h: [fine.characteristicLength, medium.characteristicLength, coarse.characteristicLength],
      r: [refinementRatios.r21, refinementRatios.r32],
      formalOrder: data.formalOrder,
      minOrderFactor: data.minOrderFactor,
      maxOrderFactor: data.maxOrderFactor,
      minRefinementRatio: minRatio
    });

    // Deprecated constant-r comparison strictly for forensic transparency (NEVER used for PASS/valid!)
    const legacyCalc = this.calculate({
      phi: [phiFine, phiMedium, phiCoarse],
      h: [fine.characteristicLength, medium.characteristicLength, coarse.characteristicLength],
      r: [refinementRatios.r21, refinementRatios.r32]
    });
    const legacyConstantRComparison: LegacyConstantRComparison | undefined =
      variableRAnalysis.computed && Number.isFinite(legacyCalc.p_order)
        ? {
            usageStatus: 'DEPRECATED_DIAGNOSTIC_ONLY_NOT_QUALIFIED',
            pOrder: legacyCalc.p_order,
            phiExtrapolated: legacyCalc.phi_extrapolated,
            gciFinePercent: legacyCalc.gciFinePercent,
            asymptoticRange: legacyCalc.asymptoticCheck,
            formulaMismatchDetected: !variableRAnalysis.isConstantRatio,
            pDeltaVsVariableR: legacyCalc.p_order - variableRAnalysis.observedOrder,
            asymptoticRangeDeltaVsVariableR: legacyCalc.asymptoticCheck - variableRAnalysis.asymptoticRange,
            note: variableRAnalysis.isConstantRatio
              ? 'Constant refinement ratio: deprecated constant-r and exact variable-r formulas agree.'
              : 'Variable refinement ratio (r21 != r32): deprecated constant-r formula omits q(p) term and is NOT used for classification.'
          }
        : undefined;

    const computed = variableRAnalysis.computed;
    const numericallyValid =
      computed &&
      Number.isFinite(variableRAnalysis.observedOrder) &&
      variableRAnalysis.observedOrder > 0 &&
      Number.isFinite(variableRAnalysis.gci21Percent);

    // Strictly fail-closed: validated is true ONLY when exact variable-r classification is GCI_VALID
    const validated = variableRAnalysis.classification === 'GCI_VALID';
    const meshConverged = validated;

    // Require full metadata presence for isQualifiedGciEvidence (cannot qualify incomplete caller metadata)
    const hasCompleteMeta = Boolean(
      data.formalOrder !== undefined &&
      hasWallCompatFlags &&
      hasFirstLayerHeights &&
      (fine.canonicalGeometryId || fine.geometryHash) &&
      (medium.canonicalGeometryId || medium.geometryHash) &&
      (coarse.canonicalGeometryId || coarse.geometryHash) &&
      fine.boundaryConditionSignature &&
      medium.boundaryConditionSignature &&
      coarse.boundaryConditionSignature &&
      fine.convectionScheme &&
      medium.convectionScheme &&
      coarse.convectionScheme &&
      fine.turbulenceScheme &&
      medium.turbulenceScheme &&
      coarse.turbulenceScheme
    );
    const isQualifiedGciEvidence = validated && hasCompleteMeta;

    const rejectionReason = validated ? undefined : variableRAnalysis.reasons.join('; ');
    const phys = data.physicalEvidence;
    const physicalValidated = Boolean(
      isQualifiedGciEvidence &&
      phys &&
      phys.steadyRansConverged === true &&
      phys.wallTreatmentCompatible === true &&
      phys.experimentalReferenceMatched === true
    );
    const physicalCaseStatus: 'GCI_PHYSICAL_CASE_VALIDATED' | 'UNPROVEN' =
      physicalValidated ? 'GCI_PHYSICAL_CASE_VALIDATED' : 'UNPROVEN';
    const physicalQualificationNote = physicalValidated
      ? 'Physical GCI case validated against converged steady RANS, compatible wall y+, and experimental reference.'
      : validated
        ? 'GCI_CONTRACT_PASS only: variable-r 3-grid arithmetic/contract checks passed, but physical case qualification remains UNPROVEN.'
        : `${variableRAnalysis.classification}: Grid convergence contract unmet; physical qualification remains UNPROVEN.`;

    return {
      computed,
      numericallyValid,
      meshConverged,
      validated,
      valid: validated,
      isQualifiedGciEvidence,
      contractMode: 'STRICT_REPAIRED_VARIABLE_R',
      classification: variableRAnalysis.classification,
      classificationReasons: variableRAnalysis.reasons,
      advisories: variableRAnalysis.advisories,
      contractValidationStatus: validated ? 'GCI_CONTRACT_PASS' : 'GCI_CONTRACT_FAIL',
      physicalCaseStatus,
      physicalQualificationNote,
      observable,
      prerequisitesPassed: true,
      prerequisiteFailureReasons: [],
      rejectionReason,
      variableRAnalysis,
      legacyConstantRComparison,
      coarse: { meshHash: coarse.meshHash, solutionStateHash: coarse.solutionStateHash, CL: coarse.CL, converged: coarse.converged, iterations: coarse.iterations },
      medium: { meshHash: medium.meshHash, solutionStateHash: medium.solutionStateHash, CL: medium.CL, converged: medium.converged, iterations: medium.iterations },
      fine: { meshHash: fine.meshHash, solutionStateHash: fine.solutionStateHash, CL: fine.CL, converged: fine.converged, iterations: fine.iterations },
      refinementRatios,
      observedOrder: variableRAnalysis.observedOrder,
      extrapolatedCL: observable === 'CL' ? variableRAnalysis.phiExtrapolated : fine.CL,
      extrapolatedObservable: variableRAnalysis.phiExtrapolated,
      gciFine: variableRAnalysis.gci21Fraction,
      gciFineFraction: variableRAnalysis.gci21Fraction,
      gciFinePercent: variableRAnalysis.gci21Percent,
      asymptoticRange: variableRAnalysis.asymptoticRange,
      monotonicityRatio: variableRAnalysis.monotonicityRatio
    };
  }

  /**
   * Generalized variable-r evaluation for arbitrary engineering scalars.
   * Fail-closed: NEVER returns isQualifiedGciEvidence=true (lacks geometry/BC/hash metadata),
   * and NEVER returns meshConverged=true unless explicit formalOrder is supplied and GCI_VALID holds.
   */
  public static evaluateScalarContract(
    scalarName: string,
    phiFine: number,
    phiMedium: number,
    phiCoarse: number,
    r21: number,
    r32: number,
    convergedFine: boolean,
    convergedMedium: boolean,
    convergedCoarse: boolean,
    formalOrder?: number
  ): {
    scalarName: string;
    computed: boolean;
    meshConverged: boolean;
    classification: GciClassification;
    isQualifiedGciEvidence: false;
    observedOrder: number;
    extrapolatedValue: number;
    gciFinePercent: number;
    monotonicityRatio: number;
    asymptoticRange: number;
    rejectionReason?: string;
    variableRAnalysis?: VariableRGciResult;
  } {
    if (!convergedFine || !convergedMedium || !convergedCoarse) {
      return {
        scalarName,
        computed: false,
        meshConverged: false,
        classification: 'GCI_INVALID',
        isQualifiedGciEvidence: false,
        observedOrder: Number.NaN,
        extrapolatedValue: Number.NaN,
        gciFinePercent: Number.NaN,
        monotonicityRatio: Number.NaN,
        asymptoticRange: Number.NaN,
        rejectionReason: 'One or more grid levels failed solver convergence.'
      };
    }

    const variableRAnalysis = this.calculateVariableR({
      phi: [phiFine, phiMedium, phiCoarse],
      r: [r21, r32],
      formalOrder
    });

    const meshConverged = variableRAnalysis.classification === 'GCI_VALID';

    return {
      scalarName,
      computed: variableRAnalysis.computed,
      meshConverged,
      classification: variableRAnalysis.classification,
      isQualifiedGciEvidence: false,
      observedOrder: variableRAnalysis.observedOrder,
      extrapolatedValue: variableRAnalysis.phiExtrapolated,
      gciFinePercent: variableRAnalysis.gci21Percent,
      monotonicityRatio: variableRAnalysis.monotonicityRatio,
      asymptoticRange: variableRAnalysis.asymptoticRange,
      rejectionReason: meshConverged ? undefined : variableRAnalysis.reasons.join('; '),
      variableRAnalysis
    };
  }
}
