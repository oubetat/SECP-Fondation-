import { describe, test, expect } from 'vitest';
import { HpcAdversarialVerifier } from '../../verification/HpcAdversarialVerifier';

export async function runAdversarialTests(): Promise<{ name: string; passed: boolean; details: string }[]> {
  const raw: Array<{ name?: string; passed: boolean; details?: string }> =
    await HpcAdversarialVerifier.runAdversarialTests();
  return raw.map((r, idx) => ({
    name: r.name ?? `HPC Adversarial Check #${idx + 1}`,
    passed: r.passed,
    details: r.details ?? (r.passed ? 'PASS' : 'FAIL')
  }));
}

describe('SECP085 HPC Fault-Injection & Rejection Safety Test Suite', () => {
  test('All adversarial tests pass', async () => {
    const results = await runAdversarialTests();
    for (const r of results) {
      expect(r.passed).toBe(true);
    }
  });
});
