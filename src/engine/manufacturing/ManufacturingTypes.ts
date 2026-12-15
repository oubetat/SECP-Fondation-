export enum ProcessType {
  MILLING_3AXIS = 'MILLING_3AXIS',
  MILLING_5AXIS = 'MILLING_5AXIS',
  DRILLING = 'DRILLING',
  TURNING = 'TURNING'
}

export enum ManufacturingFeatureType {
  HOLE = 'HOLE'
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
  depth?: number;
  height?: number;
  diameter?: number;
  radius?: number;
  wallThickness?: number;
  cornerRadius?: number;
  draftAngleDeg?: number;
  isObstructed?: boolean;
  accessVector?: Vector3D;
  [key: string]: number | boolean | string | Vector3D | undefined;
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

export interface MultiTierValidationResult {
  overallStatus: 'PASS' | 'FAIL' | 'WARNING';
  violations: ManufacturingViolation[];
  provenanceHash: string;
}
