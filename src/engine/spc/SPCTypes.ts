export interface SPCObservation {
  observationId: string;
  partSerial: string;
  jobId: string;
  operationId: string;
  machineId: string;
  toolId: string;
  materialLotId: string;
  measurementSessionId: string;
  measurementFeatureId: string;
  nominal: number;
  measured: number;
  deviation: number;
  toleranceUpper: number;
  toleranceLower: number;
  timestamp: string;
  toolHoursUsed: number;
  coolantTemperatureC: number;
}

export interface ControlLimits {
  lcl: number;
  ucl: number;
  cl: number;
  sigma?: number;
}

export interface ProcessBaseline {
  baselineId: string;
  featureId?: string;
  mean: number;
  median: number;
  standardDeviation: number;
  movingRange: number;
  movingAverage: number;
  controlLimits: ControlLimits;
  baselineWindowStart: string;
  baselineWindowEnd: string;
  sampleCount: number;
}

export interface ProcessCapability {
  cp: number;
  cpk: number;
  pp: number;
  ppk: number;
  overallVariation: number;
  withinVariation: number;
  status: 'CAPABLE' | 'MARGINAL' | 'INCAPABLE';
  interpretation: string;
}

export type OutOfControlRuleId = 'RULE_1' | 'RULE_2' | 'RULE_3' | 'RULE_4' | 'RULE_5';

export interface OutOfControlSignal {
  ruleId: OutOfControlRuleId;
  name?: string;
  severity: 'CRITICAL' | 'WARNING';
  pointIndices: number[];
  description?: string;
}

export type DriftState = 'STABLE' | 'DRIFTING' | 'DEGRADING' | 'OUT_OF_CONTROL' | 'RECOVERING';

export interface ProcessDriftAssessment {
  slopeMmPerSample: number;
  confidenceScore: number;
  estimatedSamplesToBoundary: number;
  state: DriftState;
  description: string;
}

export interface ProcessFeedbackProposal {
  proposalId: string;
  timestamp: string;
  machineId: string;
  toolId: string;
  parameterName: string;
  suggestedOffsetMm: number;
  impactAnalysis: string;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
}

export interface ProcessHealthCertificate {
  certificateId: string;
  timestamp: string;
  jobId: string;
  machineId: string;
  operationId: string;
  processWindow: string;
  sampleCount: number;
  cp: number;
  cpk: number;
  pp: number;
  ppk: number;
  controlLimits: ControlLimits;
  detectedSignals: OutOfControlSignal[];
  driftStatus: DriftState;
  anomalyStatus: 'CONTROLLED' | 'UNCONTROLLED' | 'CRITICAL';
  sourceMeasurementHashes: string[];
  provenanceHash: string;
}
