import { describe, test, expect } from 'vitest';
import { WasmIntegrityVerifier } from '../../verification/WasmIntegrityVerifier';

export function runWasmIntegrityTests(): { name: string; passed: boolean; details: string }[] {
  const raw: Array<{ name?: string; passed: boolean; details?: string }> =
    WasmIntegrityVerifier.runWasmIntegrityTests();
  return raw.map((r, idx) => ({
    name: r.name ?? `WASM Integrity Check #${idx + 1}`,
    passed: r.passed,
    details: r.details ?? (r.passed ? 'PASS' : 'FAIL')
  }));
}

describe('SECP085 Wasm Integrity Test Suite', () => {
  const results = runWasmIntegrityTests();
  for (const r of results) {
    test(r.name, () => {
      expect(r.passed).toBe(true);
    });
  }
});
