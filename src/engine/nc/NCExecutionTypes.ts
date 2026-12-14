export type MachineCapabilityType = 
  | 'THREE_AXIS_MILLING'
  | 'FIVE_AXIS_MILLING'
  | 'PECK_DRILLING'
  | 'RIGID_TAPPING'
  | 'HIGH_SPEED_MACHINING'
  | 'TURNING'
  | 'WIRE_EDM';

export interface MachineAxis {
  axisId: string;
  name: string;
  type: 'LINEAR' | 'ROTARY';
  minLimit: number;
  maxLimit: number;
  maxSpeedMmMin: number;
  resolutionMm: number;
}

export interface SpindleCapability {
  maxRpm: number;
  minRpm: number;
  maxPowerKw: number;
  maxTorqueNm: number;
  supportedModes: string[];
}

export interface MachineEnvelope {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  zMin: number;
  zMax: number;
}

export interface ToolMagazine {
  capacity: number;
  maxToolDiameterMm: number;
  maxToolWeightKg: number;
  pockets: Record<number, string>;
}

export interface MachineDefinition {
  machineId: string;
  name: string;
  controllerId: 'HAAS' | 'FANUC' | 'SIEMENS' | 'HEIDENHAIN' | 'GENERIC_ISO';
  axes: MachineAxis[];
  spindle: SpindleCapability;
  envelope: MachineEnvelope;
  toolMagazine: ToolMagazine;
  capabilities: MachineCapabilityType[];
  provenanceHash: string;
}

export interface NCBlockProvenance {
  clMoveId: string;
  toolpathId: string;
  featureId: string;
  topologyReference: string;
  sourceRevision: string;
}

export interface NCBlock {
  blockNumber: number;
  gCodeLine: string;
  provenance: NCBlockProvenance;
}

export interface NCValidationIssue {
  blockNumber: number;
  gCodeLine: string;
  issueType:
    | 'INVALID_TOOL_REFERENCE'
    | 'SPINDLE_LIMIT_VIOLATION'
    | 'FEED_LIMIT_VIOLATION'
    | 'AXIS_LIMIT_VIOLATION'
    | 'UNSUPPORTED_COMMAND'
    | 'IMPOSSIBLE_ROTARY_POSITION'
    | 'UNSAFE_RAPID_TRANSITION';
  description: string;
  severity: 'CRITICAL' | 'WARNING';
}

export interface NCVerificationReport {
  operationId: string;
  isValid: boolean;
  issues: NCValidationIssue[];
  checkedLinesCount: number;
  maxFeedRateUsedMmMin: number;
  maxSpindleRpmUsed: number;
  verifiedAt: string;
}

export interface VerifiedCLTraceabilityNode {
  topologyId?: string;
  manufacturingFeatureId?: string;
  clMoveId?: string;
  toolpathId?: string;
  featureId?: string;
  topologyReference?: string;
  sourceRevision?: string;
}

export interface VerifiedCLTrajectory {
  trajectoryId?: string;
  operationId?: string;
  strategy?: string;
  tool?: {
    toolId: string;
    displayName?: string;
    type?: string;
    diameterMm?: number;
    lengthMm?: number;
    fluteCount?: number;
    coating?: string;
    maxRpm?: number;
    minRpm?: number;
    maxFeedrateMmpm?: number;
    minFeedrateMmpm?: number;
    provenanceHash?: string;
  };
  moves?: unknown[];
  points?: unknown[];
  totalLengthMm?: number;
  estimatedTimeSec?: number;
  verificationReport?: { isValid: boolean };
}

export interface VerifiedCLDataPayload {
  patch?: string;
  clPackageId?: string;
  partId?: string;
  partRevisionId?: string;
  stockMaterialType?: string;
  timestamp?: string;
  clDataHash?: string;
  provenanceHash?: string;
  provenanceSignature?: string;
  operations?: unknown[];
  trajectories?: VerifiedCLTrajectory[];
  traceabilityNodes?: VerifiedCLTraceabilityNode[];
  totalPointsCount?: number;
  totalEstimatedTimeSec?: number;
  totalMaterialRemovedMm3?: number;
}

export interface ManufacturingExecutionPackage {
  packageId: string;
  generatedAt?: string;
  timestamp?: string;
  programName?: string;
  machineId?: string;
  blocksCount?: number;
  ncProgram: string;
  blocks?: NCBlock[];
  ncBlocks?: NCBlock[];
  machineDefinition?: MachineDefinition;
  verifiedCLData?: VerifiedCLDataPayload;
  clDataHash?: string;
  ncProgramHash?: string;
  executionPackageHash?: string;
  provenanceSignature?: string;
  postProcessorVersion?: string;
  controllerDialect?: string;
  verificationReport?: NCVerificationReport;
  revisionId?: string;
  revisions?: string[];
  merkleRoot?: string;
  packageHash?: string;
}
