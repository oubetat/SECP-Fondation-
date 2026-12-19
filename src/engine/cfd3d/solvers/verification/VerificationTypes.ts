/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-070: CFD Verification Framework Types & Interfaces
 */

export type ResidualNormType = 'L1' | 'L2' | 'LINF';

export interface ResidualDefinition {
  readonly norm: ResidualNormType;
  readonly normalization: string;
  readonly tolerance: number;
}

export interface EquationSetIdentity {
  readonly equationHash: string;
  readonly canonicalRepresentation: string;
  readonly variables: readonly string[];
  readonly physicsHash: string;
  readonly materialHash: string;
  readonly bcHash: string;
  readonly icHash: string;
}

export interface DiscretizationIdentity {
  readonly discretizationHash: string;
  readonly spatialOrder: number;
  readonly temporalOrder: number;
  readonly meshHash: string;
  readonly solverHash: string;
  readonly residualDefinition: ResidualDefinition;
}

export interface ExpectedCFDIdentities {
  readonly physicsHash?: string;
  readonly materialHash?: string;
  readonly bcHash?: string;
  readonly icHash?: string;
  readonly meshHash?: string;
  readonly solverHash?: string;
  readonly residualDefinition?: ResidualDefinition;
}

export interface SpatialOrderResult {
  readonly passed: boolean;
  readonly observedOrder: number;
  readonly expectedOrder: number;
  readonly orderError: number;
  readonly isMonotonic: boolean;
  readonly diagnostics: string[];
}

export interface TemporalOrderResult {
  readonly passed: boolean;
  readonly observedOrder: number;
  readonly expectedOrder: number;
  readonly orderError: number;
  readonly isMonotonic: boolean;
  readonly cflValid: boolean;
  readonly diagnostics: string[];
}

export interface MeshIndependenceResult {
  readonly passed: boolean;
  readonly observedOrder: number;
  readonly richardsonExtrapolation: number;
  readonly gciFine: number;
  readonly gciCoarse: number;
  readonly asymptoticRatio: number;
  readonly isMonotonic: boolean;
  readonly isAsymptotic: boolean;
  readonly diagnostics: string[];
}

export interface ReferenceComparisonResult {
  readonly passed: boolean;
  readonly l1Error: number;
  readonly l2Error: number;
  readonly lInfError: number;
  readonly relativeL2Error: number;
  readonly diagnostics: string[];
}

export interface SymmetryResult {
  readonly passed: boolean;
  readonly maxError: number;
  readonly rmsError: number;
  readonly diagnostics: string[];
}

export interface PeriodicityResult {
  readonly passed: boolean;
  readonly maxError: number;
  readonly rmsError: number;
  readonly gradientMaxError: number;
  readonly diagnostics: string[];
}

export interface ReplayVerificationResult {
  readonly passed: boolean;
  readonly deterministicMatch: boolean;
  readonly recordedDigestMatched: boolean;
  readonly run1Digest: string;
  readonly run2Digest: string;
  readonly run1Valid: boolean;
  readonly run2Valid: boolean;
  readonly diagnostics: string[];
}

export interface VerificationClaim {
  readonly claimId: string;
  readonly statement: string;
  readonly scope: string;
  readonly status: string;
}

export interface VerificationStudy {
  readonly studyId: string;
  readonly caseId: string;
  readonly referenceSolution: string;
  readonly verdict: string;
}
