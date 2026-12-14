export type ProductionOperationType =
  | 'BREP_HEALING_SEWING'
  | 'CLASS_A_SURFACING_ZEBRA'
  | 'LINEAR_STRUCTURAL_FEA'
  | 'NONLINEAR_FEA_CONTACT'
  | 'CFD_3D_FVM_FLOW'
  | 'CAM_5AXIS_SIMULTANEOUS'
  | 'ASSEMBLY_KINEMATICS_SOLVE'
  | 'STEP_AP242_PMI_WORKFLOW';

export interface ProductionEntityReference {
  entityId: string;
  entityName: string;
  revisionId: string;
}

export interface IndependentVerificationResult {
  passed: boolean;
  verifierName?: string;
  checksPerformed?: number;
  residualMetric?: number;
  tolerance?: number;
  verifierDetails?: string;
}

export interface ProductionCommandConfig {
  forceInvalidInput?: boolean;
  forceVerifierFailure?: boolean;
  forceTimeout?: boolean;
  forceEngineUnavailable?: boolean;
  customParams?: Record<string, unknown>;
}

export interface ProductionVisualizationSummary {
  faceCount?: number;
  zebraStripes?: unknown[];
  gridCellCount?: number;
  totalClPoints?: number;
}

export interface ProductionNumericalSummary {
  maxVonMisesStressMPa?: number;
  safetyFactor?: number;
  maxVelocityMS?: number;
  isGougeFree?: boolean;
  componentCount?: number;
  kinematicSolved?: boolean;
}

export interface ProductionEngineeringCommand {
  commandId: string;
  operationType: ProductionOperationType;
  engineId: string;
  entityRef: ProductionEntityReference;
  config: ProductionCommandConfig;
  submittedBy: string;
  submittedAt: string;
}

export interface ProductionExecutionResult {
  status: 'COMPLETED' | 'REJECTED' | 'VERIFICATION_FAILED' | 'TIMEOUT' | 'FAILED';
  verificationResult?: IndependentVerificationResult;
  visualizationData?: ProductionVisualizationSummary;
  numericalResult?: ProductionNumericalSummary;
  durationMs: number;
  errorMessage?: string;
  provenanceDigest?: string;
}
