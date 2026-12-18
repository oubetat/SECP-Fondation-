/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-069: HardAcceptanceGate069 & Identity Verification Tests
 */

import { describe, expect, it } from 'vitest';
import { HardAcceptanceGate069 } from '../HardAcceptanceGate069';
import { IndependentMeshVerifier } from '../IndependentMeshVerifier';
import { MeshFamily } from '../MeshTypes';

function createValidFamily(): {
  family: MeshFamily;
  expected: { geometryHash: string; physicsHash: string; bcHash: string; solverHash: string };
} {
  const geometryHash = IndependentMeshVerifier.computeIdentityHash({ domain: 'channel', lx: 1.0, ly: 0.1 });
  const physicsHash = IndependentMeshVerifier.computeIdentityHash({ equations: 'NS3D', rho: 1.225, mu: 1.81e-5 });
  const bcHash = IndependentMeshVerifier.computeIdentityHash({ inletU: 1.0, outletP: 0.0 });
  const solverHash = IndependentMeshVerifier.computeIdentityHash({ scheme: 'SIMPLE', upwind: 'SECOND_ORDER' });

  const family: MeshFamily = {
    familyId: 'gate069-test-fam',
    familyVersion: '1.0.0',
    baseMeshId: 'coarse',
    refinementMethod: 'uniform',
    refinementRatio: 2.0,
    dimension: 3,
    topologyType: 'hexahedral',
    geometryHash,
    physicsHash,
    bcHash,
    solverHash,
    levels: [
      {
        meshId: 'coarse',
        levelIndex: 0,
        cellCount: 1000,
        faceCount: 3000,
        nodeCount: 1331,
        characteristicLength: 0.1,
        meshHash: 'c-hash',
        physicsHash,
        bcHash,
        solverHash
      },
      {
        meshId: 'medium',
        levelIndex: 1,
        cellCount: 8000,
        faceCount: 24000,
        nodeCount: 9261,
        characteristicLength: 0.05,
        meshHash: 'm-hash',
        physicsHash,
        bcHash,
        solverHash
      },
      {
        meshId: 'fine',
        levelIndex: 2,
        cellCount: 64000,
        faceCount: 192000,
        nodeCount: 68921,
        characteristicLength: 0.025,
        meshHash: 'f-hash',
        physicsHash,
        bcHash,
        solverHash
      }
    ]
  };

  return { family, expected: { geometryHash, physicsHash, bcHash, solverHash } };
}

describe('PATCH-069: HardAcceptanceGate069 & Physics/BC/Solver Identity Verification', () => {
  it('evaluates HardAcceptanceGate069 with 17/17 criteria passing', async () => {
    const res = await HardAcceptanceGate069.evaluate();
    expect(res.gateId).toBe('HardAcceptanceGate069');
    expect(res.passed).toBe(true);
    expect(Object.keys(res.criteria)).toHaveLength(17);
    expect(res.criteria.physicsIdentityPassed).toBe(true);
    expect(res.criteria.bcIdentityPassed).toBe(true);
    expect(res.criteria.solverIdentityPassed).toBe(true);
    expect(Object.values(res.criteria).every(v => v === true)).toBe(true);
  });

  // physicsIdentity: positive, negative, fail-closed
  it('physicsIdentity (positive): passes when canonical SHA-256 physicsHash matches family, levels, and expected', () => {
    const { family, expected } = createValidFamily();
    const res = IndependentMeshVerifier.verify(family, 2.0, expected);
    expect(res.physicsConsistencyPassed).toBe(true);
    expect(res.isValid).toBe(true);
  });

  it('physicsIdentity (negative): rejects mismatched physicsHash on family or drift across refinement levels', () => {
    const { family, expected } = createValidFamily();
    const wrongHash = IndependentMeshVerifier.computeIdentityHash({ equations: 'Euler3D', rho: 999 });

    const familyMismatch = IndependentMeshVerifier.verify({ ...family, physicsHash: wrongHash }, 2.0, expected);
    expect(familyMismatch.physicsConsistencyPassed).toBe(false);
    expect(familyMismatch.isValid).toBe(false);

    const levelDrift = IndependentMeshVerifier.verify(
      { ...family, levels: [family.levels[0], { ...family.levels[1], physicsHash: wrongHash }, family.levels[2]] },
      2.0,
      expected
    );
    expect(levelDrift.physicsConsistencyPassed).toBe(false);
    expect(levelDrift.isValid).toBe(false);
  });

  it('physicsIdentity (fail-closed): rejects empty, whitespace, or invalid expected physicsHash with diagnostic', () => {
    const { family, expected } = createValidFamily();

    const emptyPhys = IndependentMeshVerifier.verify({ ...family, physicsHash: '   ' }, 2.0, expected);
    expect(emptyPhys.physicsConsistencyPassed).toBe(false);
    expect(emptyPhys.isValid).toBe(false);
    expect(emptyPhys.diagnostics.some(d => d.includes('Physics'))).toBe(true);

    const badExpected = IndependentMeshVerifier.verify(family, 2.0, { ...expected, physicsHash: '' });
    expect(badExpected.physicsConsistencyPassed).toBe(false);
    expect(badExpected.diagnostics.some(d => d.includes('Physics'))).toBe(true);
  });

  // bcIdentity: positive, negative, fail-closed
  it('bcIdentity (positive): passes when canonical SHA-256 bcHash matches family, levels, and expected', () => {
    const { family, expected } = createValidFamily();
    const res = IndependentMeshVerifier.verify(family, 2.0, expected);
    expect(res.bcConsistencyPassed).toBe(true);
    expect(res.isValid).toBe(true);
  });

  it('bcIdentity (negative): rejects mismatched bcHash on family or drift across refinement levels', () => {
    const { family, expected } = createValidFamily();
    const wrongBc = IndependentMeshVerifier.computeIdentityHash({ inletU: 5.0, outletP: 100.0 });

    const familyMismatch = IndependentMeshVerifier.verify({ ...family, bcHash: wrongBc }, 2.0, expected);
    expect(familyMismatch.bcConsistencyPassed).toBe(false);
    expect(familyMismatch.isValid).toBe(false);

    const levelDrift = IndependentMeshVerifier.verify(
      { ...family, levels: [family.levels[0], family.levels[1], { ...family.levels[2], bcHash: wrongBc }] },
      2.0,
      expected
    );
    expect(levelDrift.bcConsistencyPassed).toBe(false);
    expect(levelDrift.isValid).toBe(false);
  });

  it('bcIdentity (fail-closed): rejects empty or malformed bcHash with diagnostic', () => {
    const { family, expected } = createValidFamily();
    const res = IndependentMeshVerifier.verify({ ...family, bcHash: '' }, 2.0, expected);
    expect(res.bcConsistencyPassed).toBe(false);
    expect(res.isValid).toBe(false);
    expect(res.diagnostics.some(d => d.includes('BoundaryCondition'))).toBe(true);
  });

  // solverIdentity: positive, negative, fail-closed
  it('solverIdentity (positive): passes when canonical SHA-256 solverHash matches family, levels, and expected', () => {
    const { family, expected } = createValidFamily();
    const res = IndependentMeshVerifier.verify(family, 2.0, expected);
    expect(res.solverConsistencyPassed).toBe(true);
    expect(res.isValid).toBe(true);
  });

  it('solverIdentity (negative): rejects mismatched solverHash on family or drift across refinement levels', () => {
    const { family, expected } = createValidFamily();
    const wrongSolver = IndependentMeshVerifier.computeIdentityHash({ scheme: 'PISO', upwind: 'FIRST_ORDER' });

    const familyMismatch = IndependentMeshVerifier.verify({ ...family, solverHash: wrongSolver }, 2.0, expected);
    expect(familyMismatch.solverConsistencyPassed).toBe(false);
    expect(familyMismatch.isValid).toBe(false);

    const levelDrift = IndependentMeshVerifier.verify(
      { ...family, levels: [{ ...family.levels[0], solverHash: wrongSolver }, family.levels[1], family.levels[2]] },
      2.0,
      expected
    );
    expect(levelDrift.solverConsistencyPassed).toBe(false);
    expect(levelDrift.isValid).toBe(false);
  });

  it('solverIdentity (fail-closed): rejects empty or whitespace-padded solverHash and empty spec input', () => {
    const { family, expected } = createValidFamily();
    const res = IndependentMeshVerifier.verify({ ...family, solverHash: ` ${expected.solverHash} ` }, 2.0, expected);
    expect(res.solverConsistencyPassed).toBe(false);
    expect(res.isValid).toBe(false);
    expect(res.diagnostics.some(d => d.includes('Solver'))).toBe(true);

    expect(() => IndependentMeshVerifier.computeIdentityHash({})).toThrow(/IDENTITY_SPEC_INVALID/);
  });
});
