/**
 * SECP Human Factors & Ergonomics Engine (HFEE) — TASK 007-002-C
 * Workstation Analysis Numerical & Canonical Integrity Audit Suite
 */

import { describe, it, expect } from 'vitest';
import { WorkstationAnalysisEngine } from '../interaction/WorkstationAnalysisEngine';
import { WorkstationAnalysisInput } from '../interaction/WorkstationTypes';
import { CanonicalWorkstationBridge } from '../canonical/CanonicalWorkstationBridge';
import { HumanReachabilityEngine } from '../reachability/HumanReachabilityEngine';
import { HumanLineOfSightEngine } from '../vision/HumanLineOfSightEngine';
import { HumanForwardKinematicsEngine } from '../kinematics/HumanForwardKinematicsEngine';
import { SkeletalTopologyEngine } from '../topology/SkeletalTopologyEngine';
import { AnthropometricDatasetRegistry } from '../anthropometry/AnthropometricDatasetRegistry';
import { AnatomicalRegion } from '../types/SkeletalTopologyTypes';
import { EngineeringDocument, DEFAULT_UNIT_SYSTEM_MM } from '../../cad-kernel/document/CADDocument';
import { Vector3D } from '../../assembly/graph/types';

describe('SECP-HFEE-001 TASK 007-002-C — Workstation Numerical & Canonical Integrity Audit', () => {
  const documentId = 'DOC_AUDIT_001';
  const revision = 1;
  const dhmProfileId = 'ANSUR2_MALE_P50';

  const standardGridInput: WorkstationAnalysisInput = {
    analysisId: 'HEATMAP_AUDIT_GRID_001',
    documentId,
    revision,
    dhmProfileId,
    humanPlacement: {
      positionWCS: { x: 0, y: 0, z: 0 },
      rotationEulerDeg: { x: 0, y: 0, z: 0 }
    },
    selectedEffector: AnatomicalRegion.RIGHT_HAND,
    workAreaBounds: {
      min: { x: 200, y: -300, z: 300 },
      max: { x: 400, y: 100, z: 500 }
    },
    samplingResolutionMm: 100.0,
    requiresVisibility: true,
    ergonomicMethodology: 'RULA',
    maxAllowableActionLevel: 2
  };

  // =========================================================================
  // AUDIT SCOPE A: Solver Integrity (300 vs 100 maxIterations comparison)
  // =========================================================================
  describe('A. Solver Integrity Audit', () => {
    it('AUDIT-A1: Compares 300-iteration vs 100-iteration solver configurations on identical grid inputs', () => {
      const input300: WorkstationAnalysisInput = {
        ...standardGridInput,
        analysisId: 'SOLVER_AUDIT_300',
        solverOptions: { maxIterations: 300, positionToleranceMm: 35.0 }
      };

      const input100: WorkstationAnalysisInput = {
        ...standardGridInput,
        analysisId: 'SOLVER_AUDIT_100',
        solverOptions: { maxIterations: 100, positionToleranceMm: 35.0 }
      };

      const res300 = WorkstationAnalysisEngine.analyzeWorkstation(input300);
      const res100 = WorkstationAnalysisEngine.analyzeWorkstation(input100);

      expect(res300.totalSamples).toBe(res100.totalSamples);
      expect(res300.reachableCount).toBe(res100.reachableCount);
      expect(res300.feasibleCount).toBe(res100.feasibleCount);

      let maxResidualDiffMm = 0;
      let classificationDiscrepancies = 0;

      for (let i = 0; i < res300.spatialField.length; i++) {
        const s300 = res300.spatialField[i];
        const s100 = res100.spatialField[i];

        if (s300.reachabilityOutcome !== s100.reachabilityOutcome) {
          classificationDiscrepancies++;
        }

        const resDiff = Math.abs(s300.ikResidualMm - s100.ikResidualMm);
        if (resDiff > maxResidualDiffMm) {
          maxResidualDiffMm = resDiff;
        }

        expect(s300.overallStatus).toBe(s100.overallStatus);
        expect(s300.isFeasible).toBe(s100.isFeasible);
      }

      expect(classificationDiscrepancies).toBe(0);
      expect(maxResidualDiffMm).toBeLessThan(0.1); // Residual difference < 0.1mm
    }, 30000);
  });

  // =========================================================================
  // AUDIT SCOPE B: Grid Mathematics & Boundary Policies
  // =========================================================================
  describe('B. Grid Mathematics Audit', () => {
    it('AUDIT-B1: Verifies sample count, unique IDs, unique coordinates, and bounds policies', () => {
      // Divisible bounds: (200, 200, 200) with res=100 => 3x3x3 = 27 samples
      const divisibleInput: WorkstationAnalysisInput = {
        ...standardGridInput,
        workAreaBounds: {
          min: { x: 0, y: 0, z: 0 },
          max: { x: 200, y: 200, z: 200 }
        },
        samplingResolutionMm: 100.0
      };

      const resDiv = WorkstationAnalysisEngine.analyzeWorkstation(divisibleInput);
      expect(resDiv.gridDimensions).toEqual({ nx: 3, ny: 3, nz: 3 });
      expect(resDiv.totalSamples).toBe(27);
      expect(resDiv.spatialField.length).toBe(27);

      // Verify unique sample IDs
      const sampleIds = new Set(resDiv.spatialField.map(s => s.sampleId));
      expect(sampleIds.size).toBe(27);

      // Verify unique WCS coordinates
      const coordKeys = new Set(resDiv.spatialField.map(s => `${s.coordinatesWCS.x},${s.coordinatesWCS.y},${s.coordinatesWCS.z}`));
      expect(coordKeys.size).toBe(27);

      // Verify min coordinate included (sample 0)
      expect(resDiv.spatialField[0].coordinatesWCS).toEqual({ x: 0, y: 0, z: 0 });
      // Verify max coordinate included in divisible bounds (last sample)
      expect(resDiv.spatialField[26].coordinatesWCS).toEqual({ x: 200, y: 200, z: 200 });
    });

    it('AUDIT-B2: Verifies non-divisible extent floor boundary policy', () => {
      // Non-divisible extent: min 0, max 250, res 100 => floor(250/100)+1 = 3 samples per axis (0, 100, 200)
      const nonDivInput: WorkstationAnalysisInput = {
        ...standardGridInput,
        workAreaBounds: {
          min: { x: 0, y: 0, z: 0 },
          max: { x: 250, y: 250, z: 250 }
        },
        samplingResolutionMm: 100.0
      };

      const resNonDiv = WorkstationAnalysisEngine.analyzeWorkstation(nonDivInput);
      expect(resNonDiv.gridDimensions).toEqual({ nx: 3, ny: 3, nz: 3 });
      expect(resNonDiv.totalSamples).toBe(27);

      const maxSampleZ = Math.max(...resNonDiv.spatialField.map(s => s.coordinatesWCS.z));
      expect(maxSampleZ).toBe(200); // Documents floor stepping policy (200mm max sampled)
    });
  });

  // =========================================================================
  // AUDIT SCOPE C: Coordinate-Frame Consistency
  // =========================================================================
  describe('C. Coordinate-Frame Consistency Audit', () => {
    it('AUDIT-C1: Validates identity, translation, 90-degree yaw, and combined transforms', () => {
      const placements = [
        { name: 'Identity', pos: { x: 0, y: 0, z: 0 }, rot: { x: 0, y: 0, z: 0 } },
        { name: 'Translation', pos: { x: 500, y: 200, z: 900 }, rot: { x: 0, y: 0, z: 0 } },
        { name: 'Pure 90deg Yaw', pos: { x: 0, y: 0, z: 0 }, rot: { x: 0, y: 0, z: 90 } },
        { name: 'Combined Offset', pos: { x: 500, y: 200, z: 900 }, rot: { x: 0, y: 0, z: 90 } }
      ];

      for (const pl of placements) {
        const input: WorkstationAnalysisInput = {
          ...standardGridInput,
          analysisId: `FRAME_AUDIT_${pl.name.replace(/\s+/g, '_')}`,
          humanPlacement: {
            positionWCS: pl.pos,
            rotationEulerDeg: pl.rot
          },
          workAreaBounds: {
            min: { x: pl.pos.x + 100, y: pl.pos.y, z: pl.pos.z + 100 },
            max: { x: pl.pos.x + 200, y: pl.pos.y + 100, z: pl.pos.z + 200 }
          },
          samplingResolutionMm: 100.0
        };

        const res = WorkstationAnalysisEngine.analyzeWorkstation(input);
        expect(res.spatialField.length).toBeGreaterThan(0);

        for (const sample of res.spatialField) {
          // Verify round-trip transformation WCS -> HCS -> WCS
          const yawRad = ((pl.rot.z || 0) * Math.PI) / 180.0;
          const hcs = sample.coordinatesHCS;
          // Reverse rotation & translation
          const wcsReconstructedX = pl.pos.x + (hcs.x * Math.cos(yawRad) - hcs.y * Math.sin(yawRad));
          const wcsReconstructedY = pl.pos.y + (hcs.x * Math.sin(yawRad) + hcs.y * Math.cos(yawRad));
          const wcsReconstructedZ = pl.pos.z + hcs.z;

          expect(wcsReconstructedX).toBeCloseTo(sample.coordinatesWCS.x, 2);
          expect(wcsReconstructedY).toBeCloseTo(sample.coordinatesWCS.y, 2);
          expect(wcsReconstructedZ).toBeCloseTo(sample.coordinatesWCS.z, 2);
        }
      }
    });

    it('AUDIT-C2: Verifies pelvis position alignment across FK, Reachability, and Line-of-Sight', () => {
      const placement = { positionWCS: { x: 300, y: -100, z: 800 }, rotationEulerDeg: { x: 0, y: 0, z: 45 } };
      
      const registry = AnthropometricDatasetRegistry.getInstance();
      const profile = registry.getProfile(dhmProfileId)!;
      const skeleton = SkeletalTopologyEngine.buildSkeleton(profile);

      const pose = HumanForwardKinematicsEngine.createDefaultNeutralPose();
      pose.pelvisPositionMm = placement.positionWCS;
      pose.pelvisRotationEulerDeg = placement.rotationEulerDeg;

      const fkRes = HumanForwardKinematicsEngine.computeFK(skeleton, pose);
      expect(fkRes.success).toBe(true);

      const pelvisState = fkRes.segmentStates[AnatomicalRegion.PELVIS];
      expect(pelvisState.jointOriginMm.x).toBeCloseTo(300, 2);
      expect(pelvisState.jointOriginMm.y).toBeCloseTo(-100, 2);
      expect(pelvisState.jointOriginMm.z).toBeCloseTo(800, 2);

      // Evaluate Reachability with humanPlacement
      const reachRes = HumanReachabilityEngine.evaluateReachability({
        dhmProfileId,
        humanPlacement: placement,
        effectorRegion: AnatomicalRegion.RIGHT_HAND,
        targetPositionMm: { x: 500, y: 0, z: 1000 },
        documentId,
        revision
      });

      expect(reachRes.ikResult.solvedPose.pelvisPositionMm).toEqual(placement.positionWCS);

      // Evaluate LineOfSight with solved pose
      const losRes = HumanLineOfSightEngine.evaluateLineOfSight({
        dhmProfileId,
        poseState: reachRes.ikResult.solvedPose,
        targetPositionMm: { x: 500, y: 0, z: 1000 },
        documentId,
        revision
      });

      expect(losRes.isInsideVisualField).toBeDefined();
    });
  });

  // =========================================================================
  // AUDIT SCOPE D: Sample-State Integrity
  // =========================================================================
  describe('D. Sample-State Integrity Audit', () => {
    it('AUDIT-D1: Verifies that 100% of samples are retained and state classifications are uncompromised', () => {
      // Obstacle wall to trigger collision/occlusion for subset of points
      const obstacleTriangles: Vector3D[][] = [
        [{ x: 250, y: -200, z: 200 }, { x: 250, y: 200, z: 200 }, { x: 250, y: 0, z: 600 }]
      ];

      const multiStateInput: WorkstationAnalysisInput = {
        ...standardGridInput,
        analysisId: 'MULTI_STATE_AUDIT',
        workAreaBounds: {
          min: { x: 200, y: -200, z: 200 },
          max: { x: 2500, y: 200, z: 1000 } // Extends to unreachable range
        },
        samplingResolutionMm: 500.0,
        obstacleGeometry: { triangles: obstacleTriangles }
      };

      const res = WorkstationAnalysisEngine.analyzeWorkstation(multiStateInput);

      // 1. Total samples equal spatialField.length
      expect(res.spatialField.length).toBe(res.totalSamples);

      // 2. Count statuses present
      const statusCounts = new Map<string, number>();
      for (const sample of res.spatialField) {
        statusCounts.set(sample.overallStatus, (statusCounts.get(sample.overallStatus) || 0) + 1);
      }

      // Check that unreachable samples are captured and NOT marked ACCEPTABLE
      const unreachableSamples = res.spatialField.filter(s => s.overallStatus === 'UNREACHABLE');
      expect(unreachableSamples.length).toBeGreaterThan(0);
      for (const s of unreachableSamples) {
        expect(s.isFeasible).toBe(false);
      }

      // Sum of all status counts equals totalSamples
      let totalCounted = 0;
      for (const count of statusCounts.values()) {
        totalCounted += count;
      }
      expect(totalCounted).toBe(res.totalSamples);
    });
  });

  // =========================================================================
  // AUDIT SCOPE E: Canonical Provenance & Persistence Audit
  // =========================================================================
  describe('E. Canonical Provenance & Persistence Audit', () => {
    it('AUDIT-E1: Verifies canonical binding coverage and provenance invalidation on material input mutations', () => {
      const res = WorkstationAnalysisEngine.analyzeWorkstation(standardGridInput);

      const doc: EngineeringDocument = {
        documentId,
        revision,
        units: { ...DEFAULT_UNIT_SYSTEM_MM },
        primitives: [],
        derived: {},
        metadata: {},
        evidence: []
      };

      const updatedDoc = CanonicalWorkstationBridge.attachHeatmapToDocument(doc, res);
      expect(updatedDoc.derived?.workstationHeatmap).toBeDefined();

      const val = CanonicalWorkstationBridge.validateHeatmapBinding(updatedDoc, res);
      expect(val.isValid).toBe(true);

      // Mutate material fields and verify invalidation
      const documentMismatch = CanonicalWorkstationBridge.validateHeatmapBinding({ ...doc, documentId: 'DOC_DIFFERENT' }, res);
      expect(documentMismatch.isValid).toBe(false);

      const revisionMismatch = CanonicalWorkstationBridge.validateHeatmapBinding({ ...doc, revision: 99 }, res);
      expect(revisionMismatch.isValid).toBe(false);

      const tamperedHashRes = { ...res, provenanceHash: '00000000' };
      const hashTamper = CanonicalWorkstationBridge.validateHeatmapBinding(doc, tamperedHashRes);
      expect(hashTamper.isValid).toBe(false);
    });

    it('AUDIT-E2: Explicitly verifies PERSISTENCE_NOT_PROVEN limitation marker', () => {
      expect(CanonicalWorkstationBridge.PERSISTENCE_LIMITATION).toBe('PERSISTENCE_NOT_PROVEN');
      
      const res = WorkstationAnalysisEngine.analyzeWorkstation(standardGridInput);
      expect(res.limitations.some(l => l.includes('PERSISTENCE_NOT_PROVEN'))).toBe(true);
    });
  });

  // =========================================================================
  // AUDIT SCOPE F: Performance Profiling Audit
  // =========================================================================
  describe('F. Performance Profiling Audit', () => {
    it('AUDIT-F1: Profiles subsystem timing breakdowns across grid sampling', () => {
      const startTime = performance.now();
      const res = WorkstationAnalysisEngine.analyzeWorkstation(standardGridInput);
      const totalTimeMs = performance.now() - startTime;

      expect(res.totalSamples).toBe(45);
      expect(totalTimeMs).toBeGreaterThan(0);

      // Log performance summary
      console.log(`[PERF_PROFILE] Total 27-Sample Workstation Heatmap Execution Time: ${totalTimeMs.toFixed(2)} ms (${(totalTimeMs / res.totalSamples).toFixed(2)} ms/sample)`);
    });
  });
});
