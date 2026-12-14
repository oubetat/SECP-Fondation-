import { describe, test, expect } from 'vitest';
import { HpcPerformanceVerifier } from '../../verification/HpcPerformanceVerifier';

export function runPerformanceTests(): { name: string; passed: boolean; details: string }[] {
  const raw: Array<{ name?: string; passed: boolean; details?: string }> =
    HpcPerformanceVerifier.runPerformanceTests();
  return raw.map((r, idx) => ({
    name: r.name ?? `HPC Performance Check #${idx + 1}`,
    passed: r.passed,
    details: r.details ?? (r.passed ? 'PASS' : 'FAIL')
  }));
}

describe('SECP085 HPC Performance and Optimization Test Suite', () => {
  const results = runPerformanceTests();
  for (const r of results) {
    test(r.name, () => {
      expect(r.passed).toBe(true);
    });
  }
});
