import type { ToolSnapshot } from '../tool-library/ToolTypes';

// PHASE 3 CONTRACT CHANGE: Post-processor enum and mode types widened
export type UnitsMode = 'MILLIMETERS' | 'INCHES' | 'METRIC_MM' | 'INCH_IN' | 'IMPERIAL_INCH';
export type ActivePlane = 'G17' | 'G18' | 'G19' | 'G17_XY' | 'G18_ZX' | 'G19_YZ';
export type CoordinateSystemId = 'G54' | 'G55' | 'G56' | 'G57' | 'G58' | 'G59' | 'G54.1_P1';
export type CoolantState = 'OFF' | 'FLOOD' | 'MIST' | 'AIR_BLAST' | 'THROUGH_SPINDLE' | 'M9_OFF' | 'M8_FLOOD' | 'M7_MIST' | 'M88_THROUGH_SPINDLE';
export type ControllerDialect = 'FANUC' | 'HAAS' | 'HEIDENHAIN' | 'SIEMENS' | 'MAZAK' | 'GRBL' | 'GENERIC_ISO' | 'FANUC_31I' | 'SIEMENS_840D' | 'HEIDENHAIN_TNC640' | 'HAAS_NGC';
export type AxisName = 'X' | 'Y' | 'Z' | 'A' | 'B' | 'C' | 'U' | 'V' | 'W';
export type MotionMode = 'G0' | 'G1' | 'G2' | 'G3' | 'G0_RAPID' | 'G1_LINEAR' | 'G2_CW_ARC' | 'G3_CCW_ARC' | 'CANNED_CYCLE';
export type FeedMode = 'PER_MINUTE' | 'PER_REV' | 'G94_UNITS_PER_MIN' | 'G95_UNITS_PER_REV' | 'G93_INVERSE_TIME';
export type SpindleState = 'CW' | 'CCW' | 'OFF' | 'M3_CW' | 'M4_CCW' | 'M5_OFF';
export type CutterCompensationMode = 'OFF' | 'LEFT' | 'RIGHT' | 'G40_OFF' | 'G41_LEFT' | 'G42_RIGHT';
export type RTCPMode = 'OFF' | 'G43.4_FANUC_TCPC' | 'TRAORI_SIEMENS' | 'M128_TCPM_HEIDENHAIN' | 'G234_HAAS_TCPC';
export type IREventType =
  | 'MOTION' | 'SPINDLE' | 'COOLANT' | 'TOOL_CHANGE' | 'WORK_OFFSET' | 'COMMENT'
  | 'PROGRAM_HEADER' | 'SAFETY_BLOCK' | 'OPERATION_START' | 'WORK_OFFSET_SELECT'
  | 'SPINDLE_COMMAND' | 'COOLANT_COMMAND' | 'RTCP_ENABLE' | 'RTCP_DISABLE'
  | 'LINEAR_FEED' | 'RAPID_TRAVERSE' | 'DWELL' | 'OPERATION_END' | 'PROGRAM_FOOTER';

export interface AxisDefinition {
  name: AxisName;
  minLimitMm?: number;
  maxLimitMm?: number;
  maxVelocityMms?: number;
}

export interface MachineAxisSpec {
  name: AxisName;
  type: 'LINEAR' | 'ROTARY';
  minLimit: number;
  maxLimit: number;
  maxFeedRate: number;
  resolution: number;
  units: 'MM' | 'DEG';
  direction: number;
  homePosition: number;
  rotaryContinuous?: boolean;
}

export interface MachineSpindleSpec {
  minRpm: number;
  maxRpm: number;
  maxPowerKw: number;
  maxTorqueNm: number;
  directionSupport: ('CW' | 'CCW')[];
  coolantMethods: CoolantState[];
}

// PHASE 3 CONTRACT CHANGE: ModalState fields added
export interface ModalState {
  units: UnitsMode;
  plane: ActivePlane;
  wcs?: CoordinateSystemId;
  workOffset?: CoordinateSystemId;
  motion?: MotionMode;
  motionMode?: MotionMode;
  feedMode: FeedMode;
  spindle?: SpindleState;
  spindleState?: SpindleState;
  coolant?: CoolantState;
  coolantState?: CoolantState;
  cutterComp?: CutterCompensationMode;
  compensationMode?: CutterCompensationMode;
  feedRateMmMin?: number;
  currentFeedRate?: number;
  spindleRpm?: number;
  currentSpindleRpm?: number;
  activeToolId?: string;
  activeToolNumber?: number;
  activeToolHOffset?: number;
  activeToolDOffset?: number;
  rtcpActive?: boolean;
  currentPosition?: { x?: number; y?: number; z?: number; a?: number; b?: number; c?: number };
}

export interface IREvent {
  id?: string;
  eventId?: string;
  type: IREventType;
  sequence?: number;
  commentText?: string;
  sourceOperationId?: string;
  sourceOperationName?: string;
  sourceToolpathSegmentId?: string;
  toolNumber?: number;
  toolSnapshot?: ToolSnapshot;
  toolSnapshotId?: string;
  workOffset?: CoordinateSystemId;
  spindleRpm?: number;
  spindleDirection?: 'CW' | 'CCW';
  coolant?: CoolantState;
  targetPosition?: Record<string, number | undefined>;
  feedRate?: number;
  dwellSeconds?: number;
  params?: Record<string, string | number | boolean | undefined>;
}

export interface NCIntermediateRepresentation {
  programId: string;
  irId?: string;
  events: IREvent[];
  initialState?: ModalState;
  totalMotionEvents?: number;
  totalRapidDistanceMm?: number;
  totalCuttingDistanceMm?: number;
  toolsUsed?: ToolSnapshot[];
  timestamp?: number;
  irHash?: string;
}

export interface PostValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

export interface PostProcessorDefinition {
  controllerDialect: ControllerDialect;
  postId: string;
  version: string;
  name?: string;
  description?: string;
  supportedMachineTypes?: string[];
  units?: UnitsMode;
  supportedFileExtensions?: string[];
  capabilities?: Record<string, unknown>;
  formatting?: Record<string, unknown>;
  safety?: Record<string, unknown>;
  supportedCycles?: string[];
  rtcpCapabilities?: {
    supported: boolean;
    mode: RTCPMode;
    entryCommand: string;
    exitCommand: string;
  };
  modalOptimization?: boolean;
  postHash?: string;
}

export interface PostConfiguration {
  configId?: string;
  programNumberOrName?: string;
  programComment?: string;
  units: UnitsMode;
  selectedWorkOffset: CoordinateSystemId;
  enableLineNumbers?: boolean;
  lineNumberIncrement?: number;
  enableModalOptimization?: boolean;
  enableSafetyBlocks?: boolean;
  enableRTCP?: boolean;
  compensationApplication?: 'CAM_APPLIED' | 'CONTROL_G41_G42' | 'NONE';
  linearPrecision?: number;
  rotaryPrecision?: number;
  configHash: string;
}

export interface MachineDefinition {
  machineId: string;
  name?: string;
  manufacturer?: string;
  machineType?: string;
  architecture?: string;
  controllerDialect?: ControllerDialect;
  defaultUnits?: UnitsMode;
  axes?: Record<string, MachineAxisSpec>;
  spindle?: MachineSpindleSpec;
  toolChanger?: {
    toolChangeTimeSec: number;
    capacity?: number;
    maxToolDiameterMm?: number;
    maxToolLengthMm?: number;
    maxToolWeightKg?: number;
  };
  entityHash?: string;
}

export interface NCBlock {
  blockSequence?: number;
  sequenceNumber: number;
  rawText: string;
  commandType?: string;
  sourceOperationId: string;
  sourceOperationName: string;
  sourceToolpathSegmentId: string;
  toolSnapshotId: string;
  modalStateAfter?: ModalState;
  words?: string[];
}

export interface NCSourceMapEntry {
  ncLineIndex: number;
  blockSequence: number;
  gcodeLine: string;
  sourceOperationId: string;
  sourceOperationName: string;
  sourceToolpathSegmentId: string;
  toolSnapshotId: string;
  machinePose?: Record<string, number | undefined>;
}

export interface NCSourceMap {
  programId: string;
  entries: NCSourceMapEntry[];
  operationBlockRanges: Record<string, { startLine: number; endLine: number; toolNumber: number }>;
  mappingHash: string;
}

export interface NCProgram {
  programId: string;
  programName: string;
  postProcessorId: string;
  postProcessorVersion: string;
  controllerDialect: ControllerDialect;
  machineId: string;
  units: UnitsMode;
  blocks: NCBlock[];
  rawGCodeText: string;
  totalLines: number;
  totalBlocks: number;
  estimatedCycleTimeSec: number;
  sourceMap: NCSourceMap;
  validationStatus: string;
  validationErrors: string[];
  validationWarnings: string[];
  ncProgramHash: string;
  configHash: string;
  timestamp: number;
  origin: string;
}

export interface PostProcessingEvidence {
  evidenceId?: string;
  programId?: string;
  engineVersion?: string;
  ncProgramHash?: string;
  postDefinitionHash?: string;
  postConfigurationHash?: string;
  machineHash?: string;
  configHash?: string;
  toolSnapshotsHashes?: string[];
  toolpathHash?: string;
  kinematicsHash?: string;
  controllerDialect?: ControllerDialect;
  units?: UnitsMode;
  totalLines?: number;
  estimatedCycleTimeSec?: number;
  validationResult?: {
    isValid: boolean;
    status: string;
    errors: string[];
    warnings: string[];
    checkedMetrics: Record<string, unknown>;
  };
  provenanceDigestSha256?: string;
  timestamp?: number;
}

