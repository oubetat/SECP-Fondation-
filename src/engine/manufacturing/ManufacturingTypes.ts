export enum ProcessType {
  MILLING_3AXIS = 'MILLING_3AXIS',
  MILLING_5AXIS = 'MILLING_5AXIS',
  DRILLING = 'DRILLING',
  TURNING = 'TURNING'
}

export enum ManufacturingFeatureType {
  HOLE = 'HOLE',
  POCKET = 'POCKET',
  SLOT = 'SLOT',
  BOSS = 'BOSS',
  THIN_WALL = 'THIN_WALL',
  FILLET = 'FILLET',
  CHAMFER = 'CHAMFER',
  UNDERCUT = 'UNDERCUT',
  FACE = 'FACE',
  STEP = 'STEP',
  THREAD = 'THREAD',
  EXTRUSION = 'EXTRUSION'
}

export enum RuleSeverity {
  INFO = 'INFO',
  WARNING = 'WARNING',
  ERROR = 'ERROR',
  CRITICAL = 'CRITICAL'
}

export interface Vector3D {
  x: number;
  y: number;
  z: number;
}

export interface GeometricParams {
  width?: number;
  length?: number;
  height?: number;
  depth?: number;
  diameter?: number;
  radius?: number;
  thickness?: number;
  wallThickness?: number;
  cornerRadius?: number;
  draftAngleDeg?: number;
  isObstructed?: boolean;
  isUndercut?: boolean;
  isHole?: boolean;
  isPocket?: boolean;
  isCut?: boolean;
  accessVector?: Vector3D;
  [key: string]: number | boolean | string | Vector3D | undefined;
}

export interface ManufacturingFeature {
  mfgFeatureId: string;
  sourceFeatureId: string;
  type: ManufacturingFeatureType;
  name: string;
  geometricParams: GeometricParams;
  accessVector: Vector3D;
  isSuppressed: boolean;
}

export interface ProcessOperation {
  operationId: string;
  mfgFeatureId: string;
  processType: ProcessType;
  operationName: string;
  toolType: string;
  toolDiameterMm: number;
  estimatedTimeSec: number;
  accessVector: Vector3D;
}

export interface ProcessPlan {
  processType: ProcessType;
  operations: ProcessOperation[];
  totalEstimatedTimeSec: number;
  setupCount: number;
}

export interface ManufacturabilityRule {
  ruleId: string;
  name: string;
  processType: ProcessType;
  description: string;
  severity: RuleSeverity;
  evaluator: (feature: ManufacturingFeature, processType: ProcessType) => ManufacturabilityViolation | null;
}

export interface ManufacturingViolation {
  id: string;
  severity: RuleSeverity;
  message: string;
}

export interface ManufacturabilityViolation {
  ruleId: string;
  ruleName: string;
  mfgFeatureId: string;
  processType: ProcessType;
  severity: RuleSeverity;
  description: string;
  measuredValue: number;
  requiredValue: number;
  remediationSuggestion: string;
}

export interface ManufacturingIntentConstraint {
  sourceIntentId: string;
  intentType: string;
  priority: string;
  targetProcess: ProcessType;
  processConstraints: string[];
  requiredToleranceMm: number;
}

export interface DeterministicMfgReport {
  overallStatus: 'PASS' | 'GEOMETRY_FAIL' | 'DESIGN_INTENT_FAIL' | 'MANUFACTURABILITY_FAIL' | 'MULTI_FAIL';
  geometricValidity: boolean;
  designIntentSatisfied: boolean;
  manufacturabilityValid: boolean;
  recognizedFeatures: ManufacturingFeature[];
  processPlan: ProcessPlan;
  violations: ManufacturabilityViolation[];
  manufacturingIntents: ManufacturingIntentConstraint[];
  provenanceHash: string;
}

export interface MultiTierValidationResult {
  overallStatus: 'PASS' | 'FAIL' | 'WARNING';
  violations: ManufacturingViolation[];
  provenanceHash: string;
}
