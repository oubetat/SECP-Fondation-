/**
 * SECP Human Factors & Ergonomics Engine (HFEE) — TASK 007-002
 * Workstation Reachability & Ergonomic Heatmap Spatial Field Engine
 * 
 * Computes deterministic multi-channel spatial evaluation over a 3D workstation grid:
 * - Kinematic Reachability & Anatomical Joint ROM boundaries
 * - CAD Obstacle Collision via CollisionAuthority
 * - Visual Line-of-Sight & Visual Field (FOV) inclusion
 * - Traceable Ergonomic Risk Scoring (RULA, REBA, OWAS, NIOSH)
 */

import { Vector3D } from '../../assembly/graph/types';
import { HumanReachabilityEngine } from '../reachability/HumanReachabilityEngine';
import { HumanLineOfSightEngine } from '../vision/HumanLineOfSightEngine';
import { HumanErgonomicsEngine } from '../ergonomics/HumanErgonomicsEngine';
import { 
  WorkstationAnalysisInput, 
  WorkstationAnalysisResult, 
  SpatialSampleResult, 
  SpatialSampleOverallStatus 
} from './WorkstationTypes';
import { HumanReachabilityStatus } from '../reachability/types';

export class WorkstationAnalysisEngine {
  public static readonly VERSION = '1.0.0-PROD';

  public static readonly DOCUMENTED_LIMITATIONS = [
    'Static 3D spatial grid sampling over discrete workstation work area envelope.',
    'Assumes rigid posture snapshot solver for each grid point without dynamic trajectory optimization.',
    'CAD geometry collision evaluation relies on tessellation mesh precision in CollisionAuthority.',
    'PERSISTENCE_NOT_PROVEN: Results are generated in-memory within the EngineeringDocument SOT.'
  ];

  /**
   * Performs spatial grid sampling and multi-channel ergonomic heatmap evaluation over a workstation work area
   */
  public static analyzeWorkstation(input: WorkstationAnalysisInput): WorkstationAnalysisResult {
    const timestampIso = new Date().toISOString();
    const analysisId = input.analysisId || `WORKSTATION_HEATMAP_${Date.now()}`;

    // 1. Validate Core Inputs
    if (!input || !input.documentId || input.revision === undefined || !input.humanPlacement || !input.workAreaBounds) {
      throw new Error('Invalid WorkstationAnalysisInput: Missing documentId, revision, humanPlacement, or workAreaBounds.');
    }

    const min = input.workAreaBounds.min;
    const max = input.workAreaBounds.max;
    const res = input.samplingResolutionMm > 0 ? input.samplingResolutionMm : 100.0;

    if (min.x > max.x || min.y > max.y || min.z > max.z) {
      throw new Error('Invalid WorkstationAnalysisInput: min bounds must be <= max bounds.');
    }

    const nx = Math.max(1, Math.floor((max.x - min.x) / res) + 1);
    const ny = Math.max(1, Math.floor((max.y - min.y) / res) + 1);
    const nz = Math.max(1, Math.floor((max.z - min.z) / res) + 1);
    const totalSamples = nx * ny * nz;

    const dhmProfileId = input.dhmProfileId || 'ANSUR2_MALE_P50';
    const methodology = input.ergonomicMethodology || 'RULA';
    const maxActionLevel = input.maxAllowableActionLevel ?? 2;

    const humanPos = input.humanPlacement.positionWCS;
    const humanRot = input.humanPlacement.rotationEulerDeg || { x: 0, y: 0, z: 0 };
    const yawRad = ((humanRot.z || 0) * Math.PI) / 180.0;

    const spatialField: SpatialSampleResult[] = [];
    let reachableCount = 0;
    let feasibleCount = 0;

    // 2. Deterministic Spatial Grid Sampling Loop (iz, iy, ix order)
    for (let iz = 0; iz < nz; iz++) {
      const wcsZ = Number((min.z + iz * res).toFixed(3));

      for (let iy = 0; iy < ny; iy++) {
        const wcsY = Number((min.y + iy * res).toFixed(3));

        for (let ix = 0; ix < nx; ix++) {
          const wcsX = Number((min.x + ix * res).toFixed(3));
          const coordsWCS: Vector3D = { x: wcsX, y: wcsY, z: wcsZ };
          const sampleId = `SMP_${ix}_${iy}_${iz}`;

          // Transform WCS coordinate to HCS (Human Coordinate System)
          const dx = wcsX - humanPos.x;
          const dy = wcsY - humanPos.y;
          const dz = wcsZ - humanPos.z;
          const hcsX = Number((dx * Math.cos(-yawRad) - dy * Math.sin(-yawRad)).toFixed(3));
          const hcsY = Number((dx * Math.sin(-yawRad) + dy * Math.cos(-yawRad)).toFixed(3));
          const hcsZ = Number(dz.toFixed(3));
          const coordsHCS: Vector3D = { x: hcsX, y: hcsY, z: hcsZ };

          const rejectionReasons: string[] = [];

          // Channel 1: Kinematic Reachability & Obstacle Collision
          let reachability: any = undefined;
          let reachStatus: HumanReachabilityStatus = 'INDETERMINATE';
          let ikResidual = 9999.0;

          try {
            reachability = HumanReachabilityEngine.evaluateReachability({
              dhmProfileId,
              humanPlacement: input.humanPlacement,
              effectorRegion: input.selectedEffector,
              targetPositionMm: coordsWCS,
              documentId: input.documentId,
              revision: input.revision,
              obstacleGeometry: input.obstacleGeometry,
              solverOptions: {
                maxIterations: input.solverOptions?.maxIterations ?? 100,
                positionToleranceMm: input.solverOptions?.positionToleranceMm ?? 35.0
              }
            });

            reachStatus = reachability.status;
            ikResidual = reachability.positionResidualMm;

            if (reachability.isKinematicallyReachable) {
              reachableCount++;
            }
          } catch (err: any) {
            reachStatus = 'SOLVER_FAILED';
            rejectionReasons.push(`Reachability engine error: ${err.message}`);
          }

          // Collision Outcome mapping
          let collisionOutcome: 'COLLISION_FREE' | 'COLLISION_DETECTED' | 'NOT_EVALUATED' | 'EVALUATION_FAILED' = 'NOT_EVALUATED';
          if (input.obstacleGeometry) {
            if (reachability?.collisionResult) {
              if (reachability.collisionResult.status === 'ANALYSIS_FAILED') {
                collisionOutcome = 'EVALUATION_FAILED';
              } else if (!reachability.isCollisionFree) {
                collisionOutcome = 'COLLISION_DETECTED';
              } else {
                collisionOutcome = 'COLLISION_FREE';
              }
            }
          }

          // Channel 2: Line-of-Sight Visibility (if requested)
          let visibilityOutcome: 'VISIBLE_BINOCULAR' | 'VISIBLE_MONOCULAR' | 'FULLY_OCCLUDED' | 'OUTSIDE_VISUAL_FIELD' | 'NOT_EVALUATED' = 'NOT_EVALUATED';
          if (input.requiresVisibility) {
            try {
              const visResult = HumanLineOfSightEngine.evaluateLineOfSight({
                dhmProfileId,
                poseState: reachability?.ikResult?.solvedPose,
                targetPositionMm: coordsWCS,
                obstacleGeometry: input.obstacleGeometry,
                documentId: input.documentId,
                revision: input.revision
              });

              if (visResult.status === 'FULLY_OCCLUDED') {
                visibilityOutcome = 'FULLY_OCCLUDED';
              } else if (visResult.status === 'OUTSIDE_VISUAL_FIELD') {
                visibilityOutcome = 'OUTSIDE_VISUAL_FIELD';
              } else if (visResult.status === 'VISIBLE_LEFT_EYE_ONLY' || visResult.status === 'VISIBLE_RIGHT_EYE_ONLY') {
                visibilityOutcome = 'VISIBLE_MONOCULAR';
              } else if (visResult.status === 'VISIBLE_BINOCULAR') {
                visibilityOutcome = 'VISIBLE_BINOCULAR';
              }
            } catch (err: any) {
              rejectionReasons.push(`Visibility engine error: ${err.message}`);
            }
          }

          // Channel 3: Ergonomic Risk Assessment (if kinematically reachable)
          let ergonomicOutcome: SpatialSampleResult['ergonomicOutcome'] = undefined;
          if (reachability?.isKinematicallyReachable && reachability?.ikResult?.solvedPose) {
            try {
              const ergoEval = HumanErgonomicsEngine.evaluatePosture({
                dhmProfileId,
                pose: reachability.ikResult.solvedPose,
                taskInputs: {
                  forceKg: input.taskContext?.forceKg || 0,
                  isStatic: input.taskContext?.isStatic ?? true,
                  durationMinutes: input.taskContext?.durationMinutes || 1,
                  repetitionCountPerMin: input.taskContext?.repetitionCountPerMin || 1,
                  isSymmetric: true
                },
                methodology: methodology === 'NIOSH' ? 'RULA' : (methodology as 'RULA' | 'REBA' | 'OWAS')
              });

              const rawScore = ergoEval.scores['grandScore'] || Object.values(ergoEval.scores)[0] || 1;
              const riskLevel = ergoEval.interpretation || 'NORMAL';

              ergonomicOutcome = {
                methodology: methodology === 'NIOSH' ? 'RULA' : methodology,
                rawScore,
                actionLevel: ergoEval.actionLevel,
                riskLevel
              };
            } catch (err: any) {
              rejectionReasons.push(`Ergonomics engine warning: ${err.message}`);
            }
          }

          // Channel 4: Multi-Channel Overall Status Classification & Feasibility Adjudication
          let overallStatus: SpatialSampleOverallStatus = 'ACCEPTABLE';

          if (reachStatus === 'KINEMATICALLY_UNREACHABLE') {
            overallStatus = 'UNREACHABLE';
            rejectionReasons.push('Target point is outside the human kinematic reach envelope.');
          } else if (reachStatus === 'ANATOMICALLY_INADMISSIBLE') {
            overallStatus = 'UNREACHABLE';
            rejectionReasons.push('Target reach requires exceeding anatomical joint ROM limits.');
          } else if (reachStatus === 'REACHABLE_WITH_COLLISION' || collisionOutcome === 'COLLISION_DETECTED') {
            overallStatus = 'COLLISION';
            rejectionReasons.push('Effector trajectory causes collision with workstation geometry.');
          } else if (reachStatus === 'COLLISION_EVALUATION_FAILED' || collisionOutcome === 'EVALUATION_FAILED') {
            overallStatus = 'SUBSYSTEM_FAILURE';
            rejectionReasons.push('CollisionAuthority subsystem reported an analysis failure.');
          } else if (visibilityOutcome === 'FULLY_OCCLUDED' || visibilityOutcome === 'OUTSIDE_VISUAL_FIELD') {
            overallStatus = 'OCCLUDED';
            rejectionReasons.push(`Line-of-sight constraint failed (${visibilityOutcome}).`);
          } else if (ergonomicOutcome && ergonomicOutcome.actionLevel > maxActionLevel) {
            overallStatus = 'ERGONOMIC_LIMIT_EXCEEDED';
            rejectionReasons.push(`Ergonomic Action Level ${ergonomicOutcome.actionLevel} exceeds maximum allowable limit (${maxActionLevel}).`);
          } else if (reachability?.isKinematicallyReachable) {
            overallStatus = 'ACCEPTABLE';
          } else {
            overallStatus = 'IK_UNSOLVED';
            rejectionReasons.push('Inverse kinematics solver failed to converge on target.');
          }

          const isFeasible = overallStatus === 'ACCEPTABLE';
          if (isFeasible) {
            feasibleCount++;
          }

          spatialField.push({
            sampleId,
            gridIndex: { ix, iy, iz },
            coordinatesWCS: coordsWCS,
            coordinatesHCS: coordsHCS,
            reachabilityOutcome: reachStatus,
            ikResidualMm: ikResidual,
            visibilityOutcome,
            collisionOutcome,
            ergonomicOutcome,
            overallStatus,
            isFeasible,
            rejectionReasons
          });
        }
      }
    }

    // 3. Provenance Hashing & Serialization (Expanded for TASK007-002-D)
    const hp = input.humanPlacement;
    const hpStr = `${hp.positionWCS.x},${hp.positionWCS.y},${hp.positionWCS.z}:${hp.rotationEulerDeg?.x},${hp.rotationEulerDeg?.y},${hp.rotationEulerDeg?.z}`;
    
    const wb = input.workAreaBounds;
    const wbStr = `${wb.min.x},${wb.min.y},${wb.min.z}:${wb.max.x},${wb.max.y},${wb.max.z}`;
    
    const solverStr = `${input.solverOptions?.maxIterations ?? 100}:${input.solverOptions?.positionToleranceMm ?? 35.0}`;

    const summaryStr = `${analysisId}:${input.documentId}:${input.revision}:${dhmProfileId}:${input.selectedEffector}:${totalSamples}:${reachableCount}:${feasibleCount}:${hpStr}:${wbStr}:${res}:${solverStr}`;
    const provenanceHash = this.hashString(summaryStr);

    return {
      analysisId,
      documentId: input.documentId,
      revision: input.revision,
      dhmProfileId,
      humanPlacement: input.humanPlacement,
      selectedEffector: input.selectedEffector,
      workAreaBounds: input.workAreaBounds,
      samplingResolutionMm: res,
      gridDimensions: { nx, ny, nz },
      totalSamples,
      reachableCount,
      feasibleCount,
      solverOptions: {
        maxIterations: input.solverOptions?.maxIterations ?? 100,
        positionToleranceMm: input.solverOptions?.positionToleranceMm ?? 35.0
      },
      spatialField,
      provenanceHash,
      limitations: [...WorkstationAnalysisEngine.DOCUMENTED_LIMITATIONS],
      createdAtIso: timestampIso
    };
  }

  private static hashString(input: string): string {
    let hash = 0;
    for (let i = 0; i < input.length; i++) {
      const char = input.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash |= 0;
    }
    return Math.abs(hash).toString(16).padStart(8, '0');
  }
}
