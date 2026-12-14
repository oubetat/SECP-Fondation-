import { describe, test, expect } from 'vitest';
import { CrossRuntimeVerifier } from '../../verification/CrossRuntimeVerifier';

export function runCrossRuntimeTests(): { name: string; passed: boolean; details: string }[] {
  const raw: Array<{ name?: string; passed: boolean; details?: string }> =
    CrossRuntimeVerifier.runCrossRuntimeTests();
  return raw.map((r, idx) => ({
    name: r.name ?? `Cross-Runtime Equivalence Check #${idx + 1}`,
    passed: r.passed,
    details: r.details ?? (r.passed ? 'PASS' : 'FAIL')
  }));
}

describe('SECP085 Cross-Runtime Math Equivalence Test Suite', () => {
  const results = runCrossRuntimeTests();
  for (const r of results) {
    test(r.name, () => {
      expect(r.passed).toBe(true);
    });
  }
});
