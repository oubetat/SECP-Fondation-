import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';

const ROOT = process.cwd();

function readJson<T = any>(relPath: string): T {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), 'utf8')) as T;
}

function sha256File(relPath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

describe('Phase 4 Mission M039 — Causal Drag Discrepancy Remediation & Fail-Closed Evidence Contract', () => {
  it('M39-01: M038 baseline reproduces bit-for-bit across all 5 cases with 63/63 manifest hashes intact', () => {
    const base = readJson('M039_BASELINE_REPRODUCTION.json');
    expect(base.status).toBe('BASELINE_REPRODUCED');
    expect(base.m038ManifestVerification.ok).toBe(63);
    expect(base.m038ManifestVerification.badCount).toBe(0);
    expect(base.casesTested).toBe(5);
    expect(base.casesReproduced).toBe(5);
    for (const c of base.cases) {
      expect(c.status).toBe('REPRODUCED');
      expect(c.absDiffs.dCd).toBe(0);
      expect(c.absDiffs.iterMatch).toBe(true);
      expect(c.absDiffs.stateMatch).toBe(true);
    }
  });

  it('M39-02: Phase B force integration, normals, closure, and reference parity pass with negligible wall-pressure extrapolation delta', () => {
    const audit = readJson('M039_FORCE_REFERENCE_AUDIT.json');
    expect(audit.status).toBe('FORCE_REFERENCE_AUDIT_PASS_NO_INTEGRATION_DEFECT');
    expect(audit.forceIntegrationDefectDetected).toBe(false);
    expect(audit.maxWallPressureExtrapDeltaCd).toBeLessThan(2e-4);
    for (const c of audit.cases) {
      expect(c.checksPassed).toBe(true);
      expect(c.geometryAudit.inwardFromFluidCount).toBe(0);
      expect(c.geometryAudit.duplicateWallFaceCount).toBe(0);
      expect(c.geometryAudit.surfaceClosureNormOverArea).toBeLessThan(1e-15);
      expect(c.parity.deltas.dCd).toBeLessThan(1e-12);
    }
  });

  it('M39-03: Phase C isolates C1 (TE partial), C4 (discretization/iteration dominant), and keeps C2/C3 honestly UNPROVEN', () => {
    const mat = readJson('M039_CAUSAL_ISOLATION_MATRIX.json');
    expect(mat.phaseCCaseCount).toBeGreaterThanOrEqual(16);
    expect(mat.causalTokens).toEqual({
      C1_TRAILING_EDGE: 'TE_CAUSALITY_CONFIRMED',
      C2_FARFIELD: 'FARFIELD_CAUSALITY_UNPROVEN',
      C3_TURBULENCE: 'TURBULENCE_CAUSALITY_UNPROVEN',
      C4_DISCRETIZATION: 'DISCRETIZATION_CAUSALITY_CONFIRMED',
    });

    const byLabel = new Map<string, any>(mat.comparisons.map((c: any) => [c.label, c]));
    // C1 sharp TE cuts base drag across all 3 AoAs
    expect(byLabel.get('C1_aoa0_sharp_vs_openTE_nx60').deltas.dCdTeBaseCounts).toBeLessThan(-10);
    expect(byLabel.get('C1_aoa4p06_sharp_vs_openTE_nx60').deltas.dCdTeBaseCounts).toBeLessThan(-10);
    expect(byLabel.get('C1_aoa10p12_sharp_vs_openTE_nx60').deltas.dCdTeBaseCounts).toBeLessThan(-15);

    // C4 FOU numerical diffusion & AoA=10.12 iterative drop are large
    expect(byLabel.get('C4_aoa0_FOU_vs_LUD').deltas.dCdCounts).toBeGreaterThan(150);
    expect(byLabel.get('C4_aoa10_FOU_vs_LUD').deltas.dCdCounts).toBeGreaterThan(600);
    expect(byLabel.get('C4_aoa10_iter600_vs_iter320').deltas.dCdCounts).toBeLessThan(-35);

    // C3 laminar smoking gun: non-base pressure drag persists with nut=0
    expect(byLabel.get('C3_aoa0_laminar_vs_SST').experiment.cdNonBasePressure).toBeGreaterThan(0.001);
    expect(byLabel.get('C3_aoa0_laminar_vs_SST').experiment.nutMaxOverMu).toBe(0);
  });

  it('M39-04: Experimental provenance preserves missing-data flags with zero synthetic substitution', () => {
    const prov = readJson('M039_EXPERIMENTAL_DATA_PROVENANCE.json');
    expect(prov.availabilityMatrix.CF_skinFriction.status).toBe('REFERENCE_DATA_UNAVAILABLE');
    expect(prov.availabilityMatrix.CF_skinFriction.syntheticDataSubstituted).toBe(false);
    expect(prov.availabilityMatrix.CP_Re6M_AoA4.status).toBe('REFERENCE_DATA_UNAVAILABLE');
    expect(prov.availabilityMatrix.CP_Re6M_AoA4.syntheticDataSubstituted).toBe(false);
    expect(prov.availabilityMatrix.CL_CD_Re6M_M0p15_tripped.formalGUMExpandedUncertaintyStatus).toBe('UNCERTAINTY_INPUT_MISSING');
    for (const d of prov.datasets) {
      expect(sha256File(d.path)).toBe(d.sha256);
    }
  });

  it('M39-05: Zero production source drift and all frozen governance invariants preserved', () => {
    const patch = readJson('M039_PATCH_DIFF_AND_HASH_MANIFEST.json');
    expect(patch.productionSourceMutationsCount).toBe(0);
    expect(patch.patchesApplied).toEqual([]);
    expect(patch.frozenInvariants.allPreserved).toBe(true);
    for (const f of patch.auditedProductionFiles) {
      expect(f.changed).toBe(false);
      expect(sha256File(f.file)).toBe(f.preHash);
    }
  });

  it('M39-06: Final verdict is honest, fail-closed, and contains all mandatory governance metadata', () => {
    const verdict = readJson('M039_FINAL_VERDICT.json');
    expect(verdict.verdict).toBe('PHYSICAL_MODEL_DISCREPANCY_CONFIRMED');
    expect(verdict.productionCapable).toBe(false);
    expect(verdict.physicalQualification).toBe('NOT_PROVEN');
    expect(verdict.thermalQualification).toBe('UNPROVEN');

    const requiredDeliverables = [
      'M039_BASELINE_REPRODUCTION.json',
      'M039_FORCE_REFERENCE_AUDIT.json',
      'M039_CAUSAL_ISOLATION_MATRIX.json',
      'M039_EXPERIMENTAL_DATA_PROVENANCE.json',
      'M039_UNCERTAINTY_BUDGET.json',
      'M039_PATCH_DIFF_AND_HASH_MANIFEST.json',
      'M039_INDEPENDENT_VERIFICATION_REPORT.json',
      'M039_FINAL_VERDICT.json',
    ];
    for (const rel of requiredDeliverables) {
      const obj = readJson(rel);
      expect(obj.canonicalRoot).toBe('/app/applet');
      expect(typeof obj.canonicalRevision).toBe('string');
      expect(typeof obj.runId).toBe('string');
      expect(typeof obj.timestampIso).toBe('string');
      expect(obj.inputHashes).toBeDefined();
      expect(typeof obj.sourceRevision).toBe('string');
      expect(Array.isArray(obj.evidenceReferences)).toBe(true);
      expect(typeof obj.status).toBe('string');
      expect(Array.isArray(obj.limitations)).toBe(true);
    }
  });
});
