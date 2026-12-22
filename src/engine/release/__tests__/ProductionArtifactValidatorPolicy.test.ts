import { describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  ARTIFACT_CLASSIFICATION_POLICY_V1,
  ProductionArtifactValidator
} from '../ProductionArtifactValidator';

function withTempDir(fn: (dir: string) => void) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secp-pav-'));
  try {
    fn(tmpDir);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

describe('ProductionArtifactValidator Policy V1 Adversarial Verification', () => {
  it('1. Rejects genuine TODO, FIXME, placeholder returns, mock classes, and mock variable assignments fail-closed', () => {
    withTempDir(dir => {
      fs.writeFileSync(
        path.join(dir, 'EngineModuleA.ts'),
        [
          'export function computePhysics() {',
          '  // TODO: implement coupled step',
          '  return {}; // Placeholder',
          '}'
        ].join('\n'),
        'utf8'
      );

      fs.writeFileSync(
        path.join(dir, 'EngineModuleB.ts'),
        [
          '// Mock implementation',
          'export function runJob() {',
          '  const mock = { ok: true };',
          '  // FIXME: handle real divergence',
          '  return mock;',
          '}'
        ].join('\n'),
        'utf8'
      );

      const validator = new ProductionArtifactValidator();
      const metrics = validator.validate(dir);

      expect(metrics.classificationPolicyVersion).toBe(ARTIFACT_CLASSIFICATION_POLICY_V1);
      expect(metrics.scannedFiles).toBe(2);
      expect(metrics.trueProductionBlockers.some(b => b.includes('EngineModuleA.ts: Contains TODO'))).toBe(true);
      expect(metrics.trueProductionBlockers.some(b => b.includes('EngineModuleA.ts: Contains placeholder'))).toBe(true);
      expect(metrics.trueProductionBlockers.some(b => b.includes('EngineModuleB.ts: Contains mock'))).toBe(true);
      expect(metrics.trueProductionBlockers.some(b => b.includes('EngineModuleB.ts: Contains FIXME'))).toBe(true);
    });
  });

  it('2. Separates defensive anti-spoofing predicates into defensiveGuardReferences without hiding counts', () => {
    withTempDir(dir => {
      fs.writeFileSync(
        path.join(dir, 'GuardModule.ts'),
        [
          'export function validateInput(id: string) {',
          "  if (id.includes('FAKE') || id.startsWith('FORGED')) {",
          "    throw new Error('Rejected fake identifier.');",
          '  }',
          '  return true;',
          '}'
        ].join('\n'),
        'utf8'
      );

      const validator = new ProductionArtifactValidator();
      const metrics = validator.validate(dir);

      expect(metrics.trueProductionBlockers).toHaveLength(0);
      expect(metrics.fakeCount).toBeGreaterThanOrEqual(2);
      expect(metrics.defensiveGuardReferences.length).toBeGreaterThanOrEqual(2);
    });
  });
});
