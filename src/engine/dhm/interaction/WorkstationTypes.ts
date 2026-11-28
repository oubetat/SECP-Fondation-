/**
 * SECP Human Factors & Ergonomics Engine (HFEE) — TASK 007-002
 * Workstation Analysis & Ergonomic Spatial Field Types
 */

import { Vector3D } from '../../assembly/graph/types';
import { AnatomicalRegion } from '../types/SkeletalTopologyTypes';
import { HumanReachabilityStatus } from '../reachability/types';

export interface HumanPlacement {
  positionWCS: Vector3D;
  rotationEulerDeg?: Vector3D; // Euler angles in degrees (e.g., yaw about Z)
}

export interface SpatialWorkAreaBounds {
  min: Vector3D;
  max: Vector3D;
}

export type SpatialSampleOverallStatus =
  | 'ACCEPTABLE'
  | 'ERGONOMIC_LIMIT_EXCEEDED'
  | 'UNREACHABLE'
  | 'OCCLUDED'
  | 'COLLISION'
  | 'IK_UNSOLVED'
  | 'INSUFFICIENT_DATA'
  | 'NOT_EVALUATED'
  | 'SUBSYSTEM_FAILURE';

export interface SpatialSampleResult {
  sampleId: string;
  gridIndex: { ix: number; iy: number; iz: number };
  coordinatesWCS: Vector3D;
  coordinatesHCS: Vector3D; // Local relative to human placement
  reachabilityOutcome: HumanReachabilityStatus;
  ikResidualMm: number;
  visibilityOutcome: 'VISIBLE_BINOCULAR' | 'VISIBLE_MONOCULAR' | 'FULLY_OCCLUDED' | 'OUTSIDE_VISUAL_FIELD' | 'NOT_EVALUATED';
  collisionOutcome: 'COLLISION_FREE' | 'COLLISION_DETECTED' | 'NOT_EVALUATED' | 'EVALUATION_FAILED';
  ergonomicOutcome?: {
    methodology: 'RULA' | 'REBA' | 'OWAS' | 'NIOSH';
    rawScore: number;
    actionLevel: number;
    riskLevel: string;
  };
  overallStatus: SpatialSampleOverallStatus;
  isFeasible: boolean;
  rejectionReasons: string[];
}

export interface WorkstationAnalysisInput {
  analysisId?: string;
  documentId: string;
  revision: number;
  dhmProfileId?: string;
  humanPlacement: HumanPlacement;
  selectedEffector: AnatomicalRegion;
  workAreaBounds: SpatialWorkAreaBounds;
  samplingResolutionMm: number;
  ergonomicMethodology?: 'RULA' | 'REBA' | 'OWAS' | 'NIOSH';
  requiresVisibility?: boolean;
  obstacleGeometry?: {
    triangles: Vector3D[][];
    documentId?: string;
    revisionId?: string;
  };
  taskContext?: {
    forceKg?: number;
    isStatic?: boolean;
    durationMinutes?: number;
    repetitionCountPerMin?: number;
  };
  maxAllowableActionLevel?: number; // e.g. 2 for RULA (action levels > 2 marked ERGONOMIC_LIMIT_EXCEEDED)
  solverOptions?: {
    maxIterations?: number;
    positionToleranceMm?: number;
  };
}

export interface WorkstationAnalysisResult {
  analysisId: string;
  documentId: string;
  revision: number;
  dhmProfileId: string;
  humanPlacement: HumanPlacement;
  selectedEffector: AnatomicalRegion;
  workAreaBounds: SpatialWorkAreaBounds;
  samplingResolutionMm: number;
  gridDimensions: { nx: number; ny: number; nz: number };
  totalSamples: number;
  reachableCount: number;
  feasibleCount: number;
  solverOptions: {
    maxIterations: number;
    positionToleranceMm: number;
  };
  spatialField: SpatialSampleResult[];
  provenanceHash: string;
  limitations: string[];
  createdAtIso: string;
}

/**
 * Authoritative Production Conversion Utility: SECP Z-UP to Three.js Y-UP
 * Normalizes signed zeros (-0 -> 0) to ensure strict IEEE-754 and assertion stability.
 */
export const convertSecpToThree = (pos: Vector3D) => {
  return {
    x: pos.x === 0 ? 0 : pos.x,
    y: pos.z === 0 ? 0 : pos.z,      // SECP Z is Three Y
    z: pos.y === 0 ? 0 : -pos.y     // SECP Y is Three -Z
  };
};

/**
 * Reverse Conversion Utility: Three.js Y-UP to SECP Z-UP
 */
export const convertThreeToSecp = (pos: { x: number; y: number; z: number }): Vector3D => {
  return {
    x: pos.x === 0 ? 0 : pos.x,
    y: pos.z === 0 ? 0 : -pos.z,    // Three -Z is SECP Y
    z: pos.y === 0 ? 0 : pos.y      // Three Y is SECP Z
  };
};

