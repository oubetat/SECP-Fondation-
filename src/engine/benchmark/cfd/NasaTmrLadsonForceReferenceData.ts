/**
 * SECP Phase 4 — Mission M036 Verbatim NASA TMR Ladson (1988, NASA TM-4074) Force Dataset
 * & Strict Physical-Validation Applicability / Gate Helpers
 *
 * Source retrieved verbatim from NASA Langley Turbulence Modeling Resource (TMBWG mirror):
 *   https://tmbwg.github.io/turbmodels/NACA0012_validation/CLCD_Ladson_expdata.dat
 *   SHA-256: 78cd2f6aa4968e80f44cbf6c96f699bd9c6e45681d958ec528a10cf72ed23357
 *
 * Provenance Discipline:
 *   - Does NOT modify protected AuthoritativeReferenceData.ts or NasaTmrCpReferenceData.ts.
 *   - Formal combined expanded experimental uncertainty is NOT published in the TMR data file
 *     or intro page; it is explicitly marked 'UNCERTAINTY_INPUT_MISSING' (multi-grit empirical
 *     spread is reported separately and must NOT be conflated with formal GUM/ISO uncertainty).
 *   - Surface skin-friction Cf experimental data are absent on NASA TMR per naca0012_val.html:
 *     explicitly marked 'REFERENCE_DATA_UNAVAILABLE'.
 *   - Numerical verification (GCI/convergence) NEVER promotes physical validation status.
 */

export interface LadsonPolarPoint {
  readonly alphaDeg: number;
  readonly cl: number;
  readonly cd: number;
}

export interface LadsonGritZone {
  readonly grit: '80 grit' | '120 grit' | '180 grit';
  readonly points: readonly LadsonPolarPoint[];
}

export type ReferenceApplicabilityStatus =
  | 'REFERENCE_MATCHED'
  | 'REFERENCE_CONDITIONALLY_MATCHED'
  | 'REFERENCE_MISMATCHED'
  | 'REFERENCE_DATA_UNAVAILABLE'
  | 'REFERENCE_PROVENANCE_UNVERIFIED';

export type UncertaintyStatus = 'PUBLISHED' | 'UNCERTAINTY_INPUT_MISSING';

export const NASA_TMR_LADSON_TM4074_FORCE_FILE = {
  datasetId: 'NASA_TMR_LADSON_TM4074_RE6M_M015_TRIPPED',
  title: 'Effects of Independent Variation of Mach and Reynolds Numbers on the Low-Speed Aerodynamic Characteristics of the NACA 0012 Airfoil Section',
  authors: ['Charles L. Ladson'],
  year: 1988,
  reportNumber: 'NASA TM-4074',
  fileName: 'CLCD_Ladson_expdata.dat',
  sourceUrl: 'https://tmbwg.github.io/turbmodels/NACA0012_validation/CLCD_Ladson_expdata.dat',
  rawFileSha256: '78cd2f6aa4968e80f44cbf6c96f699bd9c6e45681d958ec528a10cf72ed23357',
  reynoldsNumber: 6e6,
  machNumber: 0.15,
  transitionCondition: 'Boundary layer transition tripped (80, 120, and 180 grit zones)',
  geometry: 'NACA 0012 symmetric airfoil (sharp/revised TMR geometry caveat documented in naca0012_val.html)',
  measurementTypes: ['CL', 'CD'] as const,
  skinFrictionCfStatus: 'REFERENCE_DATA_UNAVAILABLE' as const,
  formalUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING' as UncertaintyStatus,
  uncertaintyNote:
    'Formal expanded experimental uncertainty is not provided in CLCD_Ladson_expdata.dat or naca0012_val.html; only empirical 80/120/180 grit spread is observable.',
  extractionMethod: 'Verbatim HTTPS download via curl and SHA-256 verification',
  headerComments: [
    '# Data from Ladson, NASA TM 4074, 1988',
    '# Re=6 million, with transition tripped',
    '# M=0.15'
  ],
  zones: [
    {
      grit: '80 grit',
      points: [
        { alphaDeg: -4.04, cl: -0.4417, cd: 0.00871 },
        { alphaDeg: -2.14, cl: -0.2385, cd: 0.00800 },
        { alphaDeg: -0.05, cl: -0.0126, cd: 0.00809 },
        { alphaDeg: 2.05, cl: 0.2125, cd: 0.00816 },
        { alphaDeg: 4.04, cl: 0.4316, cd: 0.00823 },
        { alphaDeg: 6.09, cl: 0.6546, cd: 0.00885 },
        { alphaDeg: 8.30, cl: 0.8873, cd: 0.01050 },
        { alphaDeg: 10.12, cl: 1.0707, cd: 0.01201 },
        { alphaDeg: 11.13, cl: 1.1685, cd: 0.01239 },
        { alphaDeg: 12.12, cl: 1.2605, cd: 0.01332 },
        { alphaDeg: 13.08, cl: 1.3455, cd: 0.01503 },
        { alphaDeg: 14.22, cl: 1.4365, cd: 0.01625 },
        { alphaDeg: 15.26, cl: 1.5129, cd: 0.01900 },
        { alphaDeg: 16.30, cl: 1.5739, cd: 0.02218 },
        { alphaDeg: 17.13, cl: 1.6116, cd: 0.02560 },
        { alphaDeg: 18.02, cl: 0.9967, cd: 0.18785 },
        { alphaDeg: 19.08, cl: 1.1358, cd: 0.27292 }
      ]
    },
    {
      grit: '120 grit',
      points: [
        { alphaDeg: -4.01, cl: -0.4466, cd: 0.00843 },
        { alphaDeg: -2.12, cl: -0.2425, cd: 0.00789 },
        { alphaDeg: -0.01, cl: -0.0120, cd: 0.00811 },
        { alphaDeg: 0.01, cl: -0.0122, cd: 0.00804 },
        { alphaDeg: 2.15, cl: 0.2236, cd: 0.00823 },
        { alphaDeg: 4.11, cl: 0.4397, cd: 0.00879 },
        { alphaDeg: 6.01, cl: 0.6487, cd: 0.00842 },
        { alphaDeg: 8.08, cl: 0.8701, cd: 0.00995 },
        { alphaDeg: 10.10, cl: 1.0775, cd: 0.01175 },
        { alphaDeg: 11.23, cl: 1.1849, cd: 0.01248 },
        { alphaDeg: 12.13, cl: 1.2720, cd: 0.01282 },
        { alphaDeg: 13.26, cl: 1.3699, cd: 0.01408 },
        { alphaDeg: 14.30, cl: 1.4571, cd: 0.01628 },
        { alphaDeg: 15.27, cl: 1.5280, cd: 0.01790 },
        { alphaDeg: 16.16, cl: 1.5838, cd: 0.02093 },
        { alphaDeg: 17.24, cl: 1.6347, cd: 0.02519 },
        { alphaDeg: 18.18, cl: 1.1886, cd: 0.25194 },
        { alphaDeg: 19.25, cl: 1.1888, cd: 0.28015 }
      ]
    },
    {
      grit: '180 grit',
      points: [
        { alphaDeg: -3.99, cl: -0.4363, cd: 0.00871 },
        { alphaDeg: -1.98, cl: -0.2213, cd: 0.00792 },
        { alphaDeg: -0.03, cl: -0.0115, cd: 0.00803 },
        { alphaDeg: 0.04, cl: -0.0013, cd: 0.00811 },
        { alphaDeg: 2.00, cl: 0.2213, cd: 0.00814 },
        { alphaDeg: 4.06, cl: 0.4365, cd: 0.00814 },
        { alphaDeg: 6.09, cl: 0.6558, cd: 0.00851 },
        { alphaDeg: 8.09, cl: 0.8689, cd: 0.00985 },
        { alphaDeg: 10.18, cl: 1.0809, cd: 0.01165 },
        { alphaDeg: 11.13, cl: 1.1731, cd: 0.01247 },
        { alphaDeg: 12.10, cl: 1.2644, cd: 0.01299 },
        { alphaDeg: 13.31, cl: 1.3676, cd: 0.01408 },
        { alphaDeg: 14.08, cl: 1.4316, cd: 0.01533 },
        { alphaDeg: 15.24, cl: 1.5169, cd: 0.01870 },
        { alphaDeg: 16.33, cl: 1.5855, cd: 0.02186 },
        { alphaDeg: 17.13, cl: 1.6219, cd: 0.02513 },
        { alphaDeg: 18.21, cl: 1.0104, cd: 0.25899 },
        { alphaDeg: 19.27, cl: 1.0664, cd: 0.43446 }
      ]
    }
  ] as readonly LadsonGritZone[]
} as const;

export const NASA_TMR_REFERENCE_PROVENANCE_NOTES = {
  tmrInflowRecommendation: {
    turbulenceIntensityPct: 0.052,
    eddyViscosityRatio: 0.009,
    sourceUrl: 'https://tmbwg.github.io/turbmodels/naca0012_val_sst.html',
    rawFileSha256: 'a3d77099532bafdc7faea8d7fddf1830ab6dffd0e0d2d587242385edaf12ac29'
  },
  farfieldExtentNote: {
    recommendedExtentChords: 500,
    smallExtentCaveatChords: 30,
    sourceUrl: 'https://tmbwg.github.io/turbmodels/naca0012_val_ffeffect.html',
    rawFileSha256: '0354dc4811f540b0f5b794f19441426453e69a9154601993d5aa1732b970cfc5'
  },
  introPage: {
    sourceUrl: 'https://tmbwg.github.io/turbmodels/naca0012_val.html',
    rawFileSha256: '1aefab52ef9b079ecc9f0dbf3426cec68f32458216ea7fb25d14d2d3701ff400',
    cfExperimentalStatus: 'REFERENCE_DATA_UNAVAILABLE' as const
  }
} as const;

export interface ReferenceMatchQuery {
  readonly reynoldsNumber: number;
  readonly machNumber: number | null;
  readonly angleOfAttackDeg: number;
  readonly hasVerbatimData: boolean;
  readonly provenanceVerified: boolean;
  readonly transitionMatched: boolean;
}

export interface ReferenceConditionSpec {
  readonly reynoldsNumber: number;
  readonly machNumber: number | null;
  readonly angleOfAttackDeg: number;
}

export function classifyReferenceApplicability(
  query: ReferenceMatchQuery,
  ref: ReferenceConditionSpec,
  tolerances?: {
    readonly maxRelReDiff?: number;
    readonly maxMachDiff?: number;
    readonly maxAoaDiffDeg?: number;
  }
): ReferenceApplicabilityStatus {
  if (!query.hasVerbatimData) return 'REFERENCE_DATA_UNAVAILABLE';
  if (!query.provenanceVerified) return 'REFERENCE_PROVENANCE_UNVERIFIED';

  const maxRelReDiff = tolerances?.maxRelReDiff ?? 0.05;
  const maxMachDiff = tolerances?.maxMachDiff ?? 0.05;
  const maxAoaDiffDeg = tolerances?.maxAoaDiffDeg ?? 0.25;

  const relReDiff = Math.abs(query.reynoldsNumber - ref.reynoldsNumber) / Math.max(ref.reynoldsNumber, 1e-12);
  const aoaDiff = Math.abs(query.angleOfAttackDeg - ref.angleOfAttackDeg);
  if (relReDiff > maxRelReDiff || aoaDiff > maxAoaDiffDeg) {
    return 'REFERENCE_MISMATCHED';
  }

  const machKnown = query.machNumber !== null && ref.machNumber !== null;
  const machDiff = machKnown ? Math.abs(query.machNumber! - ref.machNumber!) : Number.POSITIVE_INFINITY;
  if (!machKnown) return 'REFERENCE_CONDITIONALLY_MATCHED';
  if (machDiff > maxMachDiff) {
    // Low-speed subsonic compressibility difference (e.g., M=0.0 incompressible vs M=0.30 TM-100526)
    return machDiff <= 0.35 ? 'REFERENCE_CONDITIONALLY_MATCHED' : 'REFERENCE_MISMATCHED';
  }
  if (!query.transitionMatched) return 'REFERENCE_CONDITIONALLY_MATCHED';
  return 'REFERENCE_MATCHED';
}

export function findNearestLadsonForcePoints(targetAlphaDeg: number, maxDeltaDeg = 0.25): {
  grit: LadsonGritZone['grit'];
  point: LadsonPolarPoint;
}[] {
  const hits: { grit: LadsonGritZone['grit']; point: LadsonPolarPoint }[] = [];
  for (const zone of NASA_TMR_LADSON_TM4074_FORCE_FILE.zones) {
    let best: LadsonPolarPoint | null = null;
    let bestDiff = Infinity;
    for (const p of zone.points) {
      const diff = Math.abs(p.alphaDeg - targetAlphaDeg);
      if (diff <= maxDeltaDeg && diff < bestDiff) {
        bestDiff = diff;
        best = p;
      }
    }
    if (best) hits.push({ grit: zone.grit, point: best });
  }
  return hits;
}

export function summarizeLadsonBandAtAlpha(targetAlphaDeg: number, maxDeltaDeg = 0.25): {
  status: 'AVAILABLE' | 'REFERENCE_DATA_UNAVAILABLE';
  sampleCount: number;
  clMean: number | null;
  clMin: number | null;
  clMax: number | null;
  cdMean: number | null;
  cdMin: number | null;
  cdMax: number | null;
  cdGritSpread: number | null;
  formalUncertaintyStatus: UncertaintyStatus;
  points: { grit: LadsonGritZone['grit']; point: LadsonPolarPoint }[];
} {
  const hits = findNearestLadsonForcePoints(targetAlphaDeg, maxDeltaDeg);
  if (hits.length === 0) {
    return {
      status: 'REFERENCE_DATA_UNAVAILABLE',
      sampleCount: 0,
      clMean: null,
      clMin: null,
      clMax: null,
      cdMean: null,
      cdMin: null,
      cdMax: null,
      cdGritSpread: null,
      formalUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
      points: []
    };
  }
  const cls = hits.map(h => h.point.cl);
  const cds = hits.map(h => h.point.cd);
  const clMin = Math.min(...cls);
  const clMax = Math.max(...cls);
  const cdMin = Math.min(...cds);
  const cdMax = Math.max(...cds);
  return {
    status: 'AVAILABLE',
    sampleCount: hits.length,
    clMean: cls.reduce((a, b) => a + b, 0) / cls.length,
    clMin,
    clMax,
    cdMean: cds.reduce((a, b) => a + b, 0) / cds.length,
    cdMin,
    cdMax,
    cdGritSpread: cdMax - cdMin,
    formalUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
    points: hits
  };
}

export interface PhysicalValidationGateInput {
  readonly solverConverged: boolean;
  readonly numericalGciStatus: 'GCI_VALID' | 'GCI_NON_ASYMPTOTIC' | 'NOT_EVALUATED';
  readonly applicability: ReferenceApplicabilityStatus;
  readonly isSyntheticReference: boolean;
  readonly formalUncertaintyStatus: UncertaintyStatus;
  readonly acceptanceCriterionDefined: boolean;
  readonly withinAcceptedUncertainty?: boolean;
}

export type PhysicalValidationGateVerdict =
  | 'PHYSICAL_VALIDATION_PASS_CANDIDATE'
  | 'PHYSICAL_VALIDATION_FAIL'
  | 'PHYSICAL_VALIDATION_UNRESOLVED'
  | 'REJECTED_UNCONVERGED'
  | 'REJECTED_SYNTHETIC_REFERENCE'
  | 'ACCEPTANCE_CRITERION_UNDEFINED'
  | 'UNCERTAINTY_INPUT_MISSING'
  | 'REFERENCE_DATA_UNAVAILABLE';

/**
 * Fail-closed physical-validation evaluator.
 * Strictly separates numerical verification (GCI/convergence) from physical validation.
 */
export function evaluatePhysicalValidationGate(
  input: PhysicalValidationGateInput
): {
  readonly verdict: PhysicalValidationGateVerdict;
  readonly physicalQualification: 'NOT_PROVEN';
  readonly productionCapable: false;
  readonly reason: string;
} {
  if (input.isSyntheticReference) {
    return {
      verdict: 'REJECTED_SYNTHETIC_REFERENCE',
      physicalQualification: 'NOT_PROVEN',
      productionCapable: false,
      reason: 'Synthetic or internally generated data cannot serve as physical validation reference.'
    };
  }
  if (!input.solverConverged) {
    return {
      verdict: 'REJECTED_UNCONVERGED',
      physicalQualification: 'NOT_PROVEN',
      productionCapable: false,
      reason: 'Unconverged CFD solution cannot receive a physical-validation PASS.'
    };
  }
  if (input.applicability === 'REFERENCE_DATA_UNAVAILABLE') {
    return {
      verdict: 'REFERENCE_DATA_UNAVAILABLE',
      physicalQualification: 'NOT_PROVEN',
      productionCapable: false,
      reason: 'Required authoritative experimental reference dataset is unavailable.'
    };
  }
  if (input.applicability === 'REFERENCE_MISMATCHED' || input.applicability === 'REFERENCE_PROVENANCE_UNVERIFIED') {
    return {
      verdict: 'PHYSICAL_VALIDATION_UNRESOLVED',
      physicalQualification: 'NOT_PROVEN',
      productionCapable: false,
      reason: `Reference applicability status is ${input.applicability}; direct physical pass disallowed.`
    };
  }
  if (!input.acceptanceCriterionDefined) {
    return {
      verdict: 'ACCEPTANCE_CRITERION_UNDEFINED',
      physicalQualification: 'NOT_PROVEN',
      productionCapable: false,
      reason: 'No governing acceptance criterion is defined; numerical GCI PASS cannot promote physical validation.'
    };
  }
  if (input.formalUncertaintyStatus !== 'PUBLISHED') {
    return {
      verdict: 'UNCERTAINTY_INPUT_MISSING',
      physicalQualification: 'NOT_PROVEN',
      productionCapable: false,
      reason: 'Formal experimental uncertainty is UNCERTAINTY_INPUT_MISSING; pass verdict withheld.'
    };
  }
  if (input.withinAcceptedUncertainty === true) {
    return {
      verdict: 'PHYSICAL_VALIDATION_PASS_CANDIDATE',
      physicalQualification: 'NOT_PROVEN',
      productionCapable: false,
      reason: 'Meets defined acceptance criterion under published uncertainty; formal qualification upgrade still requires independent governance gate.'
    };
  }
  return {
    verdict: 'PHYSICAL_VALIDATION_FAIL',
    physicalQualification: 'NOT_PROVEN',
    productionCapable: false,
    reason: 'CFD observable falls outside the defined validation acceptance bound.'
  };
}
