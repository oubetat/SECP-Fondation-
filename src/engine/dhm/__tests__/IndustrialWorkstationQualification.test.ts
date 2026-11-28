import { describe, it, expect, beforeAll } from 'vitest';
import { IndustrialWorkstationQualificationEngine } from '../interaction/IndustrialWorkstationQualificationEngine';
import { IndustrialWorkstationQualificationResult } from '../interaction/IndustrialWorkstationTypes';
import { NIOSHEngine } from '../ergonomics/NIOSHEngine';

describe('TASK007-004-G — Qualification Evidence Integrity Audit Suite', () => {
  let qualResult: IndustrialWorkstationQualificationResult;

  beforeAll(() => {
    qualResult = IndustrialWorkstationQualificationEngine.executeQualification('DOC_IND_001', 4);
  }, 60000);

  it('executes industrial qualification evaluation and sets decision to NOT_QUALIFIED', () => {
    expect(qualResult).toBeDefined();
    expect(qualResult.qualificationId).toContain('QUAL_IND_WORKSTATION');
    expect(qualResult.decision).toBe('NOT_QUALIFIED');
    expect(qualResult.limitations.length).toBeGreaterThan(0);
    expect(qualResult.limitations).toContain('REAL_CAD_FILE_NOT_PROVIDED: CAD models are represented as geometric bounding approximations rather than imported B-Rep/STEP geometry.');
  });

  describe('1. NIOSH Calculation Integrity Audit', () => {
    it('validates NIOSH lifting equation breakdown for TASK-F', () => {
      const p50TaskF = qualResult.taskSequenceResults['ANSUR2_MALE_P50']['TASK-F'];
      expect(p50TaskF.nioshStatus).toBe('VALID');
      expect(p50TaskF.nioshLiftingIndex).toBeDefined();
      
      // Authoritative Engine Values for TASK-F (F=2, V=95, Dur=0.5):
      // HM=0.658, VM=0.940, DM=1.000, AM=0.952, FM=0.840, CM=1.000
      // RWL = 23 * 0.658 * 0.940 * 1.0 * 0.952 * 0.84 * 1.0 = 11.376
      // LI = 7.2 / 11.376 = 0.6329...
      
      const breakdown = p50TaskF.nioshBreakdown;
      expect(breakdown).toBeDefined();
      expect(breakdown?.lc).toBe(23);
      expect(breakdown?.hm).toBeCloseTo(0.658, 3);
      expect(breakdown?.vm).toBeCloseTo(0.940, 3);
      expect(breakdown?.dm).toBe(1.0);
      expect(breakdown?.am).toBeCloseTo(0.952, 3);
      expect(breakdown?.fm).toBe(0.840);
      expect(breakdown?.cm).toBe(1.0);
      expect(breakdown?.recommendedWeightLimitKg).toBeCloseTo(11.37, 2);
      expect(p50TaskF.nioshLiftingIndex).toBeCloseTo(0.63, 2);
    });

    it('distinctly handles NOT_APPLICABLE vs INSUFFICIENT_DATA', () => {
      const p50TaskA = qualResult.taskSequenceResults['ANSUR2_MALE_P50']['TASK-A'];
      expect(p50TaskA.nioshStatus).toBe('NOT_APPLICABLE');
      expect(p50TaskA.nioshLiftingIndex).toBeUndefined();

      const incompleteRes = NIOSHEngine.evaluateLiftingEquation({ loadWeightKg: 7.2 });
      expect(incompleteRes.status).toBe('INSUFFICIENT_DATA');
      expect(incompleteRes.liftingIndex).toBeUndefined();
    });

    it('enforces NIOSH domain limits (H > 63cm / V > 175cm)', () => {
      const outOfDomainRes = NIOSHEngine.evaluateLiftingEquation({
        loadWeightKg: 5,
        horizontalDistanceMm: 700, // 70cm > 63cm
        verticalOriginMm: 500,
        verticalTravelMm: 100
      });
      expect(outOfDomainRes.status).toBe('OUT_OF_DOMAIN');
      expect(outOfDomainRes.liftingIndex).toBeUndefined();
    });
  });

  describe('2. Five-Run Repeatability Audit', () => {
    it('verifies 5-run repeatability audit with 100% bit-for-bit digest hash identity', () => {
      const runs = [1, 2, 3, 4, 5].map(() => 
        IndustrialWorkstationQualificationEngine.executeQualification('DOC_REPEAT_TEST', 1).provenanceDigest
      );
      const baseline = runs[0];
      runs.forEach((digest, idx) => {
        expect(digest).toBe(baseline);
      });
    });

    it('excludes timestamps and random IDs from provenance digest', () => {
      const run1 = IndustrialWorkstationQualificationEngine.executeQualification('DOC_TIME_TEST', 1);
      // Wait a tiny bit to ensure timestamp would be different if it were included
      const run2 = IndustrialWorkstationQualificationEngine.executeQualification('DOC_TIME_TEST', 1);
      
      expect(run1.timestampIso).not.toBe(run2.timestampIso);
      expect(run1.provenanceDigest).toBe(run2.provenanceDigest);
    });
  });

  describe('3. Provenance Mutation Coverage Audit', () => {
    it('invalidates digest on CAD revision change', () => {
      const mut = qualResult.mutationAudit.find(m => m.mutationId === 'MUT-001');
      expect(mut?.isDigestChanged).toBe(true);
    });

    it('invalidates digest on task input change', () => {
      const mut = qualResult.mutationAudit.find(m => m.mutationId === 'MUT-002');
      expect(mut?.isDigestChanged).toBe(true);
    });

    it('invalidates digest on human placement change', () => {
      const mut = qualResult.mutationAudit.find(m => m.mutationId === 'MUT-003');
      expect(mut?.isDigestChanged).toBe(true);
    });

    it('invalidates digest on grid resolution change', () => {
      const mut = qualResult.mutationAudit.find(m => m.mutationId === 'MUT-004');
      expect(mut?.isDigestChanged).toBe(true);
    });

    it('invalidates digest on solver tolerance change', () => {
      const mut = qualResult.mutationAudit.find(m => m.mutationId === 'MUT-005');
      expect(mut?.isDigestChanged).toBe(true);
    });

    it('invalidates digest on engine version change', () => {
      const mut = qualResult.mutationAudit.find(m => m.mutationId === 'MUT-006');
      expect(mut?.isDigestChanged).toBe(true);
    });
  });

  describe('4. Grid Resolution Comparison Audit', () => {
    it('compares 100mm vs 200mm vs 50mm performance and fidelity', () => {
      expect(qualResult.gridBenchmark.length).toBe(3);
      const res200 = qualResult.gridBenchmark.find(g => g.resolutionMm === 200);
      const res100 = qualResult.gridBenchmark.find(g => g.resolutionMm === 100);
      const res50 = qualResult.gridBenchmark.find(g => g.resolutionMm === 50);

      expect(res100!.nodeCount).toBeGreaterThan(res200!.nodeCount);
      expect(res50!.nodeCount).toBeGreaterThan(res100!.nodeCount);
      expect(res50!.executionTimeMs).toBeGreaterThan(res100!.executionTimeMs);
    });
  });

  it('marks physical ground truth measurements as NOT_VERIFIED', () => {
    qualResult.groundTruthVerification.forEach(gt => {
      expect(gt.status).toBe('NOT_VERIFIED');
    });
  });
}, 60000);
