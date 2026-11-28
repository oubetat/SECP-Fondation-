import type { CycleTimeBreakdown, SimulationVerdict } from '../machine-sim/MachineSimulationTypes';

export type CAMCapabilityStatus = 'PROVEN' | 'PARTIAL' | 'UNPROVEN' | 'ABSENT';
export type CAMQualificationLevel = 'LEVEL_5_PRODUCTION_QUALIFIED' | 'LEVEL_4_PROVEN' | 'LEVEL_3_PARTIAL';
export type CAMProductionVerdict = 'CAM_PRODUCTION_READY' | 'CAM_PRODUCTION_NOT_READY' | 'CAM_PRODUCTION_READY_WITH_LIMITATIONS';

export interface CAMCapabilityItem {
  id: string;
  name: string;
  category: string;
  description: string;
  status: CAMCapabilityStatus;
  qualificationLevel: CAMQualificationLevel;
  evidenceRef: string;
  verifiedByGate: boolean;
  notes: string;
}

export interface CAMCapabilityMatrix {
  timestamp: string;
  capabilities: CAMCapabilityItem[];
  overallQualificationLevel: CAMQualificationLevel;
  provenCount: number;
  partialCount: number;
  unprovenCount: number;
}

export interface CAMArtifactFingerprint {
  cadHash: string;
  setupHash: string;
  toolListHash: string;
  toolpathHash: string;
  ncHash: string;
  verificationHash: string;
  simulationHash: string;
  finalStockHash: string;
  masterProductionFingerprint: string;
}

export interface CAMProductionArtifact {
  id: string;
  timestamp: string;
  isLocked: boolean;
  fingerprint: CAMArtifactFingerprint;
  ncProgram: string;
  totalCycleTimeSec: number;
  totalVolumeRemovedMm3: number;
  maxGougeDeviationMm: number;
  collisionFree: boolean;
  limitsCompliant: boolean;
  verdict: CAMProductionVerdict;
}

export interface ManufacturingSetupDefinition {
  name: string;
  wcs: string;
  safeZ: number;
  retractZ: number;
  kinematicConfig?: string;
  fixture: {
    name: string;
    clearancePlaneZ: number;
  };
  stock: {
    initialVolumeMm3: number;
  };
}

export interface ManufacturingOperationDefinition {
  id: string;
  name: string;
  opType: string;
  targetFeatureId?: string;
  coolant?: string;
  cuttingParams: {
    spindleRpm: number;
    feedrateCuttingMmMin: number;
    stepoverMm: number;
    stepdownMm: number;
  };
}

export interface CAMTraceabilityNode {
  id: string;
  cadModelId: string;
  featureId?: string;
  operationId: string;
  toolpathSegmentIndices: number[];
  ncBlockRange: { start: number; end: number };
  simulationStepRange: { start: number; end: number };
  materialRemovedMm3: number;
  preservedGeometry: boolean;
  notes: string;
}

export interface CAMTraceabilityGraph {
  nodes: CAMTraceabilityNode[];
  cadToNcCoverage: number;
  untracedBlocks: number;
  untracedBlocksCount?: number;
  isFullyContinuous?: boolean;
  graphDigest?: string;
  masterHash?: string;
  totalNodes?: number;
}

export interface CAMDimensionalDeviation {
  feature: string;
  expected: number;
  actual: number;
  delta: number;
  inTolerance: boolean;
}

export interface CAMFinalStockComparison {
  targetVolumeMm3: number;
  initialStockVolumeMm3: number;
  remainingStockVolumeMm3: number;
  remainingMaterialMm3: number;
  materialRemovedMm3: number;
  maxDeviationMm: number;
  maxGougeDepthMm: number;
  excessMaterialDetected: boolean;
  gougesDetected: boolean;
  dimensionalDeviationsMm: CAMDimensionalDeviation[];
}

export interface CAMGCodeVerificationSummary {
  isValid: boolean;
  safetyScore: number;
  totalLines: number;
  totalBlocksParsed: number;
  syntaxErrors: number;
  errors: string[];
  modalViolations: number;
  axisLimitViolations: number;
  rapidPlungeViolations: number;
  feedSpindleAnomalies: number;
}

export interface CAMMachineSimulationSummary {
  verdict: SimulationVerdict;
  totalSimulationSteps: number;
  cycleTime: CycleTimeBreakdown;
  stockResult: {
    finalHash: string;
  };
  maxAxisTravelMm: { X: number; Y: number; Z: number };
  axisLimitsExceeded: boolean;
  collisionEvents: Array<{ component: string; penetrationMm: number }>;
  singularityEvents: Array<{ blockIndex: number; angleDeg: number; description: string }>;
}

export interface CAMSafetyStatus {
  totalCollisions: number;
  totalLimitViolations: number;
  safetyClearanceMm: number;
  hasGouge: boolean;
  isSafe: boolean;
}

export interface CAMToolUsedSummary {
  id: string;
  name: string;
  diameterMm: number;
  fluteLengthMm: number;
  maxRpm: number;
  maxFeedMmMin: number;
  holderAssembly: {
    holderId: string;
  };
}

export interface CAMProductionEvidencePackage {
  packageId: string;
  workflowExecutionId: string;
  cadModelName: string;
  cadModelHash: string;
  engineerRole: string;
  productionScorePPS: number;
  verdict: CAMProductionVerdict;
  digitalSignatureSHA256: string;
  finalStockComparison: CAMFinalStockComparison;
  gcodeVerification: CAMGCodeVerificationSummary;
  machineSimulation: CAMMachineSimulationSummary;
  operations: ManufacturingOperationDefinition[];
  safetyStatus: CAMSafetyStatus;
  setup: ManufacturingSetupDefinition;
  toolsUsed: CAMToolUsedSummary[];
  traceability: CAMTraceabilityGraph;
  status?: string;
  id?: string;
}
