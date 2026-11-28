import { PropertyProvenance } from "../../materials/types";
import { Point3D, Vector3D } from "../collision/types";
import {
  ArcPlane,
  CannedCycleType,
  FeedMode,
  MachineAxisPoint,
  MachineAxisToolpath,
  SpindleDirection,
  SpindleMode
} from "../post/types";

export enum VerificationVerdict {
  VERIFIED = "VERIFIED",
  NOT_VERIFIED = "NOT_VERIFIED",
  GEOMETRIC_FAILURE = "GEOMETRIC_FAILURE",
  QUALIFIED = "QUALIFIED",
  CONDITIONALLY_QUALIFIED = "CONDITIONALLY_QUALIFIED",
  REJECTED = "REJECTED",
  INCONCLUSIVE = "INCONCLUSIVE",
  CRITICAL_FAILURE = "CRITICAL_FAILURE"
}

export enum FailureClassification {
  SYNTAX_ERROR = "SYNTAX_ERROR",
  SEMANTIC_VIOLATION = "SEMANTIC_VIOLATION",
  KINEMATIC_VIOLATION = "KINEMATIC_VIOLATION",
  GEOMETRIC_DEVIATION = "GEOMETRIC_DEVIATION",
  COLLISION_DETECTED = "COLLISION_DETECTED",
  FEED_LIMIT_VIOLATION = "FEED_LIMIT_VIOLATION",
  SPINDLE_LIMIT_VIOLATION = "SPINDLE_LIMIT_VIOLATION",
  STOKE_LIMIT_VIOLATION = "STOKE_LIMIT_VIOLATION",
  TRACEABILITY_GAP = "TRACEABILITY_GAP"
}

export enum LexicalTokenType {
  PROGRAM_DELIMITER = "PROGRAM_DELIMITER",
  COMMENT = "COMMENT",
  WORD = "WORD"
}

export enum LexicalErrorCode {
  UNTERMINATED_COMMENT = "UNTERMINATED_COMMENT",
  INVALID_WORD = "INVALID_WORD",
  INVALID_NUMBER = "INVALID_NUMBER",
  DUPLICATE_TOKEN = "DUPLICATE_TOKEN",
  INVALID_TOKEN = "INVALID_TOKEN"
}

export interface LexicalToken {
  type: LexicalTokenType;
  value: string;
  line: number;
  column: number;
  rawText: string;
}

export interface ParsedWord {
  letter: string;
  value: number;
  rawText: string;
  line: number;
  column: number;
}

export interface ParsedNCBlock {
  lineNumber: number;
  sequenceNumber?: number;
  words: ParsedWord[];
  sourceText: string;
  parameters: Record<string, number | string>;
  comment?: string;
  isProgramDelimiter?: boolean;
}

export interface NCProgramAST {
  programId: string;
  header: ParsedNCBlock[];
  setup: ParsedNCBlock[];
  operations: { operationId: string; blocks: ParsedNCBlock[] }[];
  toolChanges: ParsedNCBlock[];
  motions: ParsedNCBlock[];
  footer: ParsedNCBlock[];
  allBlocks: ParsedNCBlock[];
}

export enum SemanticErrorCode {
  MACRO_EXECUTION_REQUIRED = "MACRO_EXECUTION_REQUIRED",
  UNKNOWN_CONTROLLER_COMMAND = "UNKNOWN_CONTROLLER_COMMAND",
  INVALID_SUBPROGRAM_CALL = "INVALID_SUBPROGRAM_CALL",
  DOUBLE_COMPENSATION = "DOUBLE_COMPENSATION",
  ARC_GEOMETRY_MISMATCH = "ARC_GEOMETRY_MISMATCH",
  INVALID_ARC_RADIUS = "INVALID_ARC_RADIUS"
}

export interface ModalStateSnapshot {
  units: "METRIC_MM" | "IMPERIAL_INCH" | "UNDETERMINED";
  distanceMode: "ABSOLUTE" | "INCREMENTAL" | "UNDETERMINED";
  plane: ArcPlane | "UNDETERMINED";
  feedMode: FeedMode;
  coordinateSystem: string;
  motionMode: string;
  activeTool: number;
  toolLengthOffset: { active: boolean; offsetNumber: number; lengthMM: number };
  toolRadiusOffset: { active: boolean; offsetNumber: number; radiusMM: number };
  cutterCompensation: import("../post/types").CutterCompensationMode;
  spindleState: { direction: SpindleDirection; mode: SpindleMode; rpm: number; css: number };
  coolantState: { flood: boolean; mist: boolean; throughSpindle: boolean; air: boolean };
}

export interface MachineStateSnapshot {
  machinePosition: Point3D;
  workPosition: Point3D;
  rotaryAngles: { a: number; b: number; c: number };
  feedRate: number;
  effectiveFeedRate: number;
  spindleRPM: number;
  activeToolNumber: number;
  modalState: ModalStateSnapshot;
}

export interface MachineStateTraceEntry {
  lineNumber: number;
  blockIndex: number;
  commandText: string;
  stateBefore: MachineStateSnapshot;
  stateAfter: MachineStateSnapshot;
  motionType: "RAPID" | "LINEAR" | "ARC_CW" | "ARC_CCW" | "STATE_ONLY";
}

export interface ToolPoseSnapshot {
  tipPosition: Point3D;
  orientationVector: Vector3D;
  toolAxisVector: Vector3D;
  spindleAxisVector: Vector3D;
  timeNormalized: number;
}

export interface ToolPoseTraceEntry {
  motionSegmentIndex: number;
  startPose: ToolPoseSnapshot;
  endPose: ToolPoseSnapshot;
  interpolation: "RAPID" | "LINEAR" | "ARC";
  samples: ToolPoseSnapshot[];
}

export interface VerificationTolerancePolicy {
  linearPositionToleranceMM: number;
  angularOrientationToleranceDeg: number;
  axisToleranceMM: number;
  rotaryAxisToleranceDeg: number;
  arcRadiusToleranceMM: number;
  chordalErrorToleranceMM: number;
  minimumSafeClearanceMM: number;
  feedTolerancePercent: number;
  spindleToleranceRPM: number;
}

export interface VerificationCollisionPolicy {
  checkTool: boolean;
  checkHolder: boolean;
  checkSpindle: boolean;
  checkMachineHead: boolean;
  checkFixture: boolean;
  checkStock: boolean;
  checkWorkpiece: boolean;
  checkKeepOut: boolean;
  minimumClearanceMM: number;
}

export interface VerificationLimitPolicy {
  enforceLinearStroke: boolean;
  enforceRotaryRange: boolean;
  enforceRotaryContinuity: boolean;
  enforceFeedBounds: boolean;
  enforceSpindleBounds: boolean;
  enforceToolChangerCapacity: boolean;
}

export enum MachineLimitVerdict {
  LIMITS_VALID = "LIMITS_VALID",
  LIMIT_VIOLATION = "LIMIT_VIOLATION"
}

export interface MachineLimitCheckResult {
  linearAxisViolations: {
    axis: string;
    value: number;
    limitMin: number;
    limitMax: number;
    lineNumber: number;
  }[];
  rotaryAxisViolations: {
    axis: string;
    value: number;
    limitMin: number;
    limitMax: number;
    lineNumber: number;
  }[];
  rotaryContinuityViolations: {
    axis: string;
    deltaDeg: number;
    thresholdDeg: number;
    lineNumber: number;
  }[];
  feedRateViolations: {
    programmedFeed: number;
    limitMax: number;
    lineNumber: number;
  }[];
  spindleSpeedViolations: {
    programmedRPM: number;
    limitMin: number;
    limitMax: number;
    lineNumber: number;
  }[];
  verdict: MachineLimitVerdict;
}

export interface GeometricVerificationResult {
  gougeDetected: boolean;
  maxGougeDepthMM: number;
  overcutDetected: boolean;
  maxOvercutMM: number;
  undermachiningDetected: boolean;
  maxUndermachiningMM: number;
  criticalGougeLocations: Point3D[];
  verdict: VerificationVerdict;
}

export enum CollisionObjectType {
  TOOL = "TOOL",
  HOLDER = "HOLDER",
  SPINDLE = "SPINDLE",
  FIXTURE = "FIXTURE",
  WORKPIECE = "WORKPIECE"
}

export enum CollisionVerificationVerdict {
  COLLISION_FREE = "COLLISION_FREE",
  COLLISION_DETECTED = "COLLISION_DETECTED",
  CLEARANCE_VIOLATION = "CLEARANCE_VIOLATION"
}

export interface CollisionReverificationSummary {
  verdict: CollisionVerificationVerdict;
  totalCollisionEvents: number;
  minimumClearanceMM: number;
  criticalPair: {
    objA: CollisionObjectType;
    objB: CollisionObjectType;
    clearanceMM: number;
    location: Point3D;
  };
  events: {
    segmentIndex: number;
    objA: CollisionObjectType;
    objB: CollisionObjectType;
    penetrationMM: number;
    location: Point3D;
  }[];
}

export enum TraceabilityErrorCode {
  UNEXPECTED_MOTION = "UNEXPECTED_MOTION",
  MISSING_REQUIRED_MOTION = "MISSING_REQUIRED_MOTION",
  ORPHAN_NC_BLOCK = "ORPHAN_NC_BLOCK"
}

export interface TraceabilityMapping {
  ncBlockLineNumber: number;
  ncBlockText: string;
  sourceSegmentIndex?: number;
  sourceOperationId?: string;
  isOrphan: boolean;
  isUnexpected: boolean;
  mappingConfidence: number;
}

export interface ReverseTraceabilityMapping {
  sourceSegmentIndex: number;
  sourcePoint: MachineAxisPoint;
  correspondingNCBlocks: number[];
  isMissingInNC: boolean;
}

export interface GCodeVerificationContract {
  verifierId: string;
  verifierRevision: number;
  ncProgramId: string;
  ncProgramRevision: number;
  sourceToolpathId: string;
  machineProfileId: string;
  controllerProfileId: string;
  postProcessorId: string;
  tolerances: VerificationTolerancePolicy;
  collisionPolicy: VerificationCollisionPolicy;
  limitPolicy: VerificationLimitPolicy;
  provenance: PropertyProvenance;
}

export interface GCodeFailureRecord {
  blockIndex: number;
  blockText: string;
  classification: FailureClassification;
  message: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
}

export interface ForensicEvent {
  eventId: string;
  lineNumber: number;
  blockId: string;
  classification: FailureClassification;
  description: string;
  expected: string | number;
  actual: string | number;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
}

export interface GCodeVerificationReport {
  reportId: string;
  contractId: string;
  contract: GCodeVerificationContract;
  verdict: VerificationVerdict;
  overallVerdict: VerificationVerdict;
  isQualified: boolean;
  executionTimeMs: number;
  totalBlocksProcessed: number;
  syntaxStatus: "VALID" | "INVALID";
  semanticStatus: "VALID" | "INVALID";
  kinematicStatus: "VALID" | "INVALID";
  collisionStatus: "FREE" | "COLLISION";
  maxObservedDeviationMM: number;
  maxObservedAngularDeviationDeg: number;
  metrics: {
    totalNCBlocks: number;
    totalMotionSegments: number;
    totalSamplesEvaluated: number;
    maxPositionErrorMM: number;
    rmsPositionErrorMM: number;
    maxOrientationErrorDeg: number;
    rmsOrientationErrorDeg: number;
    maxAxisErrors: { X: number; Y: number; Z: number };
    orphanBlocksCount: number;
    missingMotionsCount: number;
    unexpectedMotionsCount: number;
  };
  scores: {
    compositeScore: number;
    positionAccuracyScore: number;
    orientationAccuracyScore: number;
    limitComplianceScore: number;
    collisionSafetyScore: number;
    traceabilityCoverageScore: number;
  };
  fingerprint: {
    merkleRootHash: string;
    inputHash: string;
    outputHash: string;
  };
  failures: GCodeFailureRecord[];
  forensicEvents: ForensicEvent[];
  summary: string;
  timestamp: string;
}

export interface HardAcceptanceResult108 {
  passed: boolean;
  scorePercentage: number;
  totalChecks: number;
  passedChecks: number;
  verdict: VerificationVerdict;
  merkleRootHash: string;
  timestamp: string;
  details: {
    checkId: string;
    checkName: string;
    status: "PASS" | "FAIL";
    evidence: string;
  }[];
}

export interface AdversarialTestResult {
  testId: string;
  name: string;
  category: string;
  description: string;
  passed: boolean;
  expectedDetection: string;
  actualDetection: string;
  forensicEvidence: string;
}

export interface AdversarialSuiteSummary {
  passed: boolean;
  allPassed: boolean;
  totalTests: number;
  passCount: number;
  passedTests: number;
  failCount: number;
  vulnerabilityScore: number;
  testResults: AdversarialTestResult[];
  results: AdversarialTestResult[];
  timestamp: string;
}

export type { CannedCycleType, MachineAxisToolpath };
