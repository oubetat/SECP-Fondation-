export type TurbulenceModelIdentity =
  | 'KEPSILON_STANDARD'
  | 'KOMEGA_STANDARD'
  | 'KOMEGA_SST'
  | 'TRANSITION_GAMMA_RETHETA'
  | 'LES_SMAGORINSKY_LILLY';

export type TurbulenceModelFamily = 'RANS' | 'LES' | 'TRANSITION';

export interface TurbulenceModelCapabilities {
  supportsLES: boolean;
  supportsTransient: boolean;
  supportsCompressible: boolean;
}

export type Matrix3x3 =
  | [[number, number, number], [number, number, number], [number, number, number]]
  | number[][];

export interface TurbulenceState {
  k: number;
  epsilon?: number;
  omega?: number;
  nut: number;
  intermittencyGamma?: number;
  reynoldsMomentumThickness?: number;
}

export interface TurbulenceValidationResult {
  isValid: boolean;
  hasPositivityViolation: boolean;
  hasUnphysicalViscosity: boolean;
  hasResidualDivergence: boolean;
  positivityViolationsCount: number;
  maxNutRatioObserved: number;
  worstCellId: number;
  details: string[];
  errors?: string[];
}

export interface TurbulenceStabilityConstraints {
  maxAllowableTimestepS: number;
  recommendedCFL: number;
  relaxationDampingFactor: number;
  isStagnating: boolean;
  isOscillating: boolean;
  divergenceRiskLevel: 'NONE' | 'LOW' | 'ELEVATED' | 'CRITICAL' | 'SAFE';
}

export interface VortexDiagnosticMetrics {
  recirculationLengthM?: number;
  separationLocationX?: number;
  separationDetected: boolean;
  maxQCriterion: number;
  coherentVortexCoresCount: number;
  maxEnstrophy?: number;
  maxVorticityMagnitude?: number;
}

export interface TurbulenceDiagnosticReport {
  status?: string;
  iterations?: number;
  meanK?: number;
  maxK?: number;
  meanNut: number;
  maxNut?: number;
  maxYPlus?: number;
  meanYPlus?: number;
  meanProductionK?: number;
  meanDissipationK?: number;
  productionToDissipationRatio?: number;
  stabilityStatus?: 'STABLE' | 'DAMPED' | 'UNSTABLE';
  vortexMetrics: VortexDiagnosticMetrics;
}

export interface TurbulenceModelParameters {
  name: string;
  family: TurbulenceModelFamily;
  constants: Record<string, number>;
  wallParameters: {
    useWallFunctions: boolean;
    yPlusCritical: number;
    vonKarmanConstant: number;
    roughnessConstant: number;
    lawOfTheWallConstantB: number;
  };
  limiterParameters: {
    enableProductionLimiter: boolean;
    productionLimitFactor: number;
    enableEddyViscosityLimiter: boolean;
    maxEddyViscosityRatio: number;
  };
  blendingParameters?: {
    useF1Blending: boolean;
    useF2Blending: boolean;
    crossDiffusionLimiter: number;
  };
  stabilityParameters: {
    underRelaxationK: number;
    underRelaxationOmega: number;
    underRelaxationEpsilon: number;
    underRelaxationNut: number;
    positivityTolerance: number;
    maxResidualAllowed: number;
  };
}
