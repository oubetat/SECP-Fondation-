/**
 * SECP Human Factors & Ergonomics Engine (HFEE) — TASK 007-002
 * Workstation Task-Based Reachability & Ergonomic Heatmap Test Battery
 */

import { describe, it, expect } from 'vitest';
import { WorkstationAnalysisEngine } from '../interaction/WorkstationAnalysisEngine';
import { WorkstationAnalysisInput } from '../interaction/WorkstationTypes';
import { CanonicalWorkstationBridge } from '../canonical/CanonicalWorkstationBridge';
import { AnatomicalRegion } from '../types/SkeletalTopologyTypes';
import { EngineeringDocument, DEFAULT_UNIT_SYSTEM_MM } from '../../cad-kernel/document/CADDocument';
import { Vector3D } from '../../assembly/graph/types';

describe('SECP-HFEE-001 TASK 007-002 — Workstation Analysis & Ergonomic Heatmap Engine Test Battery', () => {
  const documentId = 'DOC_WORKSTATION_001';
  const revision = 1;
  const dhmProfileId = 'ANSUR2_MALE_P50';

  const baseInput: WorkstationAnalysisInput = {
    analysisId: 'HEATMAP_TEST_001',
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
    samplingResolutionMm: 200.0,
    ergonomicMethodology: 'RULA',
    maxAllowableActionLevel: 2
  };

  it('TEST-001: Produces bit-for-bit identical 3D spatial field results and provenance hashes across repeated runs', () => {
    const res1 = WorkstationAnalysisEngine.analyzeWorkstation(baseInput);
    const res2 = WorkstationAnalysisEngine.analyzeWorkstation(baseInput);

    expect(res1.analysisId).toBe(res2.analysisId);
    expect(res1.totalSamples).toBe(res2.totalSamples);
    expect(res1.reachableCount).toBe(res2.reachableCount);
    expect(res1.feasibleCount).toBe(res2.feasibleCount);
    expect(res1.provenanceHash).toBe(res2.provenanceHash);
    expect(res1.spatialField.length).toBe(res2.spatialField.length);

    for (let i = 0; i < res1.spatialField.length; i++) {
      expect(res1.spatialField[i].sampleId).toBe(res2.spatialField[i].sampleId);
      expect(res1.spatialField[i].overallStatus).toBe(res2.spatialField[i].overallStatus);
      expect(res1.spatialField[i].isFeasible).toBe(res2.spatialField[i].isFeasible);
    }
  }, 30000);

  it('TEST-002: Accurately transforms coordinates relative to translated and rotated human placement', () => {
    const offsetPlacementInput: WorkstationAnalysisInput = {
      ...baseInput,
      analysisId: 'HEATMAP_OFFSET_TEST',
      humanPlacement: {
        positionWCS: { x: 500, y: 200, z: 900 },
        rotationEulerDeg: { x: 0, y: 0, z: 90 } // 90 degrees yaw
      },
      workAreaBounds: {
        min: { x: 500, y: 200, z: 900 },
        max: { x: 700, y: 400, z: 1100 }
      },
      samplingResolutionMm: 200.0
    };

    const res = WorkstationAnalysisEngine.analyzeWorkstation(offsetPlacementInput);
    expect(res.spatialField.length).toBeGreaterThan(0);

    const firstSample = res.spatialField[0];
    // Sample WCS is (500, 200, 900). Difference to human pos is (0, 0, 0).
    expect(firstSample.coordinatesHCS.x).toBeCloseTo(0, 1);
    expect(firstSample.coordinatesHCS.y).toBeCloseTo(0, 1);
    expect(firstSample.coordinatesHCS.z).toBeCloseTo(0, 1);
  }, 30000);

  it('TEST-003: Enforces multichannel channel separation: reachable sample with high RULA risk is marked ERGONOMIC_LIMIT_EXCEEDED', () => {
    // Evaluation with strict maxAllowableActionLevel = 1 (any score above action level 1 is marked ERGONOMIC_LIMIT_EXCEEDED)
    const strictErgoInput: WorkstationAnalysisInput = {
      ...baseInput,
      analysisId: 'HEATMAP_STRICT_ERGO',
      maxAllowableActionLevel: 1
    };

    const res = WorkstationAnalysisEngine.analyzeWorkstation(strictErgoInput);
    const reachableSamples = res.spatialField.filter(s => s.reachabilityOutcome === 'REACHABLE_COLLISION_FREE');
    expect(reachableSamples.length).toBeGreaterThan(0);

    // Find samples where RULA action level > 1
    const ergoExceededSamples = res.spatialField.filter(s => s.overallStatus === 'ERGONOMIC_LIMIT_EXCEEDED');
    expect(ergoExceededSamples.length).toBeGreaterThan(0);

    // Verify that none of the ERGONOMIC_LIMIT_EXCEEDED samples are marked as ACCEPTABLE
    for (const sample of ergoExceededSamples) {
      expect(sample.isFeasible).toBe(false);
      expect(sample.rejectionReasons.some(r => r.includes('Ergonomic Action Level'))).toBe(true);
    }
  }, 30000);

  it('TEST-004: Handles invalid bounding boxes, missing documents, or bad inputs gracefully', () => {
    expect(() => {
      WorkstationAnalysisEngine.analyzeWorkstation({
        ...baseInput,
        workAreaBounds: {
          min: { x: 1000, y: 0, z: 0 },
          max: { x: 100, y: 0, z: 0 } // Inverted bounds
        }
      });
    }).toThrow(/min bounds must be <= max bounds/);

    expect(() => {
      WorkstationAnalysisEngine.analyzeWorkstation({
        ...baseInput,
        documentId: ''
      });
    }).toThrow(/Invalid WorkstationAnalysisInput/);
  }, 30000);

  it('TEST-005: Evaluates sampling resolution variations (coarse vs fine grid)', () => {
    const coarseInput: WorkstationAnalysisInput = {
      ...baseInput,
      samplingResolutionMm: 200.0
    };

    const fineInput: WorkstationAnalysisInput = {
      ...baseInput,
      samplingResolutionMm: 100.0
    };

    const coarseRes = WorkstationAnalysisEngine.analyzeWorkstation(coarseInput);
    const fineRes = WorkstationAnalysisEngine.analyzeWorkstation(fineInput);

    expect(fineRes.totalSamples).toBeGreaterThan(coarseRes.totalSamples);

    const coarseRatio = coarseRes.reachableCount / coarseRes.totalSamples;
    const fineRatio = fineRes.reachableCount / fineRes.totalSamples;

    // Coverage ratio trends should be within reasonable proximity (±0.25)
    expect(Math.abs(fineRatio - coarseRatio)).toBeLessThan(0.25);
  }, 30000);

  it('TEST-006: Binds workstation heatmap to EngineeringDocument and detects provenance hash mutations', () => {
    const res = WorkstationAnalysisEngine.analyzeWorkstation(baseInput);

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
    expect(updatedDoc.evidence.length).toBe(1);
    expect(updatedDoc.evidence[0].verdict).toBe(res.feasibleCount > 0 ? 'PASS' : 'FAIL');
    expect(updatedDoc.evidence[0].stage).toBe('WORKSTATION_ERGONOMIC_HEATMAP');

    // Audit validity
    const validation = CanonicalWorkstationBridge.validateHeatmapBinding(updatedDoc, res);
    expect(validation.isValid).toBe(true);

    // Tampering test: Mutate hash
    const tamperedRes = { ...res, provenanceHash: 'TAMPERED_HASH_1234' };
    const tamperValidation = CanonicalWorkstationBridge.validateHeatmapBinding(doc, tamperedRes);
    expect(tamperValidation.isValid).toBe(false);
    expect(tamperValidation.errors.some(e => e.includes('provenance hash verification failed'))).toBe(true);
  });
});
