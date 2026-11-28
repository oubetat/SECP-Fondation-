/**
 * SECP Human Factors & Ergonomics Engine (HFEE) — TASK 007-003-D
 * Coordinate Fidelity & Signed-Zero Contract Audit (Deterministic 5-Run Verification)
 */

import { describe, it, expect } from 'vitest';
import { convertSecpToThree, convertThreeToSecp } from '../interaction/WorkstationTypes';

describe('Coordinate Fidelity Audit: SECP Z-UP to Three.js Y-UP (Production Contract)', () => {
  
  it('AUDIT-COORD-001: Origin remains at origin with signed-zero normalization', () => {
    const input = { x: 0, y: 0, z: 0 };
    const output = convertSecpToThree(input);
    expect(output).toEqual({ x: 0, y: 0, z: 0 });
    // Verify no signed zero (-0) is present
    expect(Object.is(output.x, -0)).toBe(false);
    expect(Object.is(output.y, -0)).toBe(false);
    expect(Object.is(output.z, -0)).toBe(false);
  });

  it('AUDIT-COORD-002: Basis Vector X (Right) is invariant', () => {
    const input = { x: 1000, y: 0, z: 0 };
    const output = convertSecpToThree(input);
    expect(output).toEqual({ x: 1000, y: 0, z: 0 });
  });

  it('AUDIT-COORD-003: Basis Vector Y (Forward) maps to Three.js -Z (Depth)', () => {
    const input = { x: 0, y: 1000, z: 0 };
    const output = convertSecpToThree(input);
    expect(output).toEqual({ x: 0, y: 0, z: -1000 });
  });

  it('AUDIT-COORD-004: Basis Vector Z (Up) maps to Three.js +Y (Up)', () => {
    const input = { x: 0, y: 0, z: 1000 };
    const output = convertSecpToThree(input);
    expect(output).toEqual({ x: 0, y: 1000, z: 0 });
  });

  it('AUDIT-COORD-005: Combined position (100, 200, 300) -> (100, 300, -200)', () => {
    const input = { x: 100, y: 200, z: 300 };
    const output = convertSecpToThree(input);
    expect(output).toEqual({ x: 100, y: 300, z: -200 });
  });

  it('AUDIT-COORD-006: Negative basis vectors fidelity', () => {
    const input = { x: -500, y: -500, z: -500 };
    const output = convertSecpToThree(input);
    expect(output).toEqual({ x: -500, y: -500, z: 500 });
  });

  it('AUDIT-COORD-007: Reverse mapping identity', () => {
    const input = { x: 123.4, y: 567.8, z: 910.1 };
    const output = convertSecpToThree(input);
    const reversed = convertThreeToSecp(output);
    expect(reversed).toEqual(input);
  });

  it('AUDIT-COORD-008: Deterministic 5-consecutive-run execution audit', () => {
    const testVector = { x: 456.7, y: -890.1, z: 333.3 };
    let firstResult: any = null;

    for (let run = 1; run <= 5; run++) {
      const res = convertSecpToThree(testVector);
      if (run === 1) {
        firstResult = res;
      } else {
        expect(res).toEqual(firstResult);
      }
    }
  });
});
