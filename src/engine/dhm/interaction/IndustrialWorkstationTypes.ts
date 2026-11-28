/**
 * SECP Human Factors & Ergonomics Engine (HFEE) — TASK007-004
 * Real Industrial Workstation Qualification Types & Data Models
 */

import { Vector3D } from '../../assembly/graph/types';
import { WorkstationAnalysisResult, SpatialSampleResult } from './WorkstationTypes';

export type AnthropometricProfileId = 'ANSUR2_FEMALE_P5' | 'ANSUR2_MALE_P50' | 'ANSUR2_MALE_P95';

export type TaskSequenceId = 
  | 'TASK-A' // Component Retrieval
  | 'TASK-B' // Component Positioning
  | 'TASK-C' // Fastener Installation
  | 'TASK-D' // Torque Application
  | 'TASK-E' // Component Inspection
  | 'TASK-F';// Completed Assembly Removal

export interface IndustrialCadSourceMetadata {
  sourceCadId: string;
  sourceRevision: number;
  geometryHash: string;
  units: 'mm' | 'm' | 'in';
  coordinateFrame: string;
  tessellationToleranceMm: number;
  placementWCS: {
    position: Vector3D;
    rotationEulerDeg: Vector3D;
  };
}

export interface WorkstationElementCad {
  elementId: string;
  name: string;
  category: 'WORKBENCH' | 'FIXTURE' | 'COMPONENT' | 'TOOL' | 'STORAGE_BIN' | 'SAFETY_ENCLOSURE' | 'OBSTACLE' | 'FLOOR_STANCE';
  cadMetadata: IndustrialCadSourceMetadata;
  dimensionsMm: Vector3D;
  boundingBoxWCS: {
    min: Vector3D;
    max: Vector3D;
  };
  material?: string;
  massKg?: number;
}

export interface TaskStepDefinition {
  taskId: TaskSequenceId;
  name: string;
  description: string;
  targetLocationWCS: Vector3D;
  requiresBilateralHand: boolean;
  toolRequired?: string;
  appliedForceKg?: number;
  torqueNm?: number;
  taskDurationSec: number;
  repetitionRatePerMin: number;
  requiresLineOfSight: boolean;
  nioshApplicable: boolean;
  nioshInputs?: {
    loadWeightKg: number;
    horizontalDistanceMm: number;
    verticalOriginMm: number;
    verticalTravelMm: number;
    asymmetricAngleDeg: number;
    frequencyPerMin: number;
    couplingQuality: 'GOOD' | 'FAIR' | 'POOR';
  };
}

export interface AnthropometricProfileData {
  profileId: AnthropometricProfileId;
  label: string;
  gender: 'MALE' | 'FEMALE';
  percentile: 5 | 50 | 95;
  statureMm: number;
  eyeHeightMm: number;
  shoulderWidthMm: number;
  armReachMm: number;
  handLengthMm: number;
  bodyMassKg: number;
}

export interface GroundTruthMeasurement {
  parameterId: string;
  description: string;
  cadValue: number;
  physicalMeasuredValue: number;
  unit: string;
  measurementTolerance: number;
  measurementMethod: 'CMM' | 'LASER_TRACKER' | 'PHOTOGRAMMETRY' | 'MOCAP' | 'CALIPER';
  uncertaintyMm: number;
  status: 'VERIFIED' | 'DISCREPANCY_EXCEEDED' | 'NOT_VERIFIED';
}

export interface NioshFactorBreakdown {
  status: 'VALID' | 'INSUFFICIENT_DATA' | 'OUT_OF_DOMAIN' | 'NOT_APPLICABLE';
  loadWeightKg: number;
  recommendedWeightLimitKg?: number;
  liftingIndex?: number;
  lc: number;
  hm: number;
  vm: number;
  dm: number;
  am: number;
  fm: number;
  cm: number;
  inputs: {
    horizontalDistanceMm: number;
    verticalOriginMm: number;
    verticalTravelMm: number;
    asymmetricAngleDeg: number;
    frequencyPerMin: number;
    couplingQuality: string;
  };
  reasons: string[];
}

export interface RepeatabilityAuditResult {
  totalRunsExecuted: number;
  runHashes: Array<{ runIndex: number; timestampIso: string; digest: string }>;
  is100PercentIdentical: boolean;
}

export interface MutationTestCase {
  mutationId: string;
  description: string;
  mutatedParameter: string;
  baselineDigest: string;
  mutatedDigest: string;
  isDigestChanged: boolean;
}

export interface GridBenchmarkMetric {
  resolutionMm: number;
  nodeCount: number;
  executionTimeMs: number;
  reachablePercentage: number;
  collisionFreePercentage: number;
  memoryEstimateMb: number;
}

export interface TaskEvaluationResult {
  taskId: TaskSequenceId;
  taskName: string;
  profileId: AnthropometricProfileId;
  isReachable: boolean;
  reachStatus: string;
  isCollisionFree: boolean;
  collisionStatus: string;
  visibilityStatus: 'VISIBLE_BINOCULAR' | 'VISIBLE_MONOCULAR' | 'FULLY_OCCLUDED' | 'OUTSIDE_VISUAL_FIELD' | 'NOT_EVALUATED';
  rulaScore?: number;
  rebaScore?: number;
  owasCategory?: number;
  nioshLiftingIndex?: number;
  nioshStatus: 'VALID' | 'INSUFFICIENT_DATA' | 'NOT_APPLICABLE';
  nioshBreakdown?: NioshFactorBreakdown;
  overallFeasibility: 'FEASIBLE' | 'FEASIBLE_WITH_RISK' | 'UNFEASIBLE';
  rejectionReasons: string[];
}

export type QualificationTestId = 
  | 'TEST-001' // Baseline Workstation
  | 'TEST-002' // Restricted Access
  | 'TEST-003' // Visual Obstruction
  | 'TEST-004' // Tool Interference
  | 'TEST-005' // Workstation Height Variation
  | 'TEST-006' // Anthropometric Sensitivity
  | 'TEST-007' // Resolution Sensitivity
  | 'TEST-008' // Geometry Revision Mutation
  | 'TEST-009' // Task Input Mutation
  | 'TEST-010';// Repeatability

export interface QualificationTestExecution {
  testId: QualificationTestId;
  name: string;
  description: string;
  status: 'PASS' | 'PASS_WITH_LIMITATIONS' | 'FAIL';
  executionTimeMs: number;
  gridResolutionMm: number;
  totalSamplesEvaluated: number;
  reachablePercentage: number;
  collisionFreePercentage: number;
  binocularVisiblePercentage: number;
  ergonomicRiskPassRate: number;
  findings: string[];
}

export interface IndustrialWorkstationQualificationResult {
  qualificationId: string;
  timestampIso: string;
  documentId: string;
  revision: number;
  cadSourceManifest: IndustrialCadSourceMetadata[];
  workstationElements: WorkstationElementCad[];
  profilesEvaluated: AnthropometricProfileData[];
  taskSequenceResults: Record<AnthropometricProfileId, Record<TaskSequenceId, TaskEvaluationResult>>;
  testMatrixResults: QualificationTestExecution[];
  groundTruthVerification: GroundTruthMeasurement[];
  spatialHeatmapResults: Record<AnthropometricProfileId, WorkstationAnalysisResult>;
  provenanceDigest: string;
  repeatabilityAudit: RepeatabilityAuditResult;
  mutationAudit: MutationTestCase[];
  gridBenchmark: GridBenchmarkMetric[];
  decision: 'QUALIFIED' | 'QUALIFIED_WITH_LIMITATIONS' | 'NOT_QUALIFIED';
  limitations: string[];
}

