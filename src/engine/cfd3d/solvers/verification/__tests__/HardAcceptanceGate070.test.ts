/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-070: HardAcceptanceGate070 & 14-Capability Verification Battery (1 + 14 x 3 = 43 tests)
 */

import { describe, expect, it } from 'vitest';
import { HardAcceptanceGate070 } from '../HardAcceptanceGate070';
import { IndependentCFDVerifier } from '../IndependentCFDVerifier';
import {
  EquationSetIdentity,
  DiscretizationIdentity,
  ExpectedCFDIdentities,
  ResidualDefinition
} from '../VerificationTypes';

function createValidSetup(): {
  eq: EquationSetIdentity;
  disc: DiscretizationIdentity;
  expected: ExpectedCFDIdentities;
} {
  const physicsHash = IndependentCFDVerifier.computeIdentityHash({ equations: 'NS3D', regime: 'laminar' });
  const materialHash = IndependentCFDVerifier.computeIdentityHash({ rho: 1.225, mu: 1.81e-5 });
  const bcHash = IndependentCFDVerifier.computeIdentityHash({ inletU: 1.0, outletP: 0.0 });
  const icHash = IndependentCFDVerifier.computeIdentityHash({ u0: 0, v0: 0, w0: 0, p0: 0 });
  const meshHash = IndependentCFDVerifier.computeIdentityHash({ cells: 8000, topology: 'hex' });
  const solverHash = IndependentCFDVerifier.computeIdentityHash({ scheme: 'SIMPLE', maxIter: 500 });
  const residualDefinition: ResidualDefinition = {
    norm: 'L2',
    normalization: 'INITIAL_RESIDUAL_RMS',
    tolerance: 1e-6
  };

  return {
    eq: {
      equationHash: 'eq-hash-70',
      canonicalRepresentation: 'div(rho*U*U) + grad(p) = div(mu*grad(U))',
      variables: ['u', 'v', 'w', 'p'],
      physicsHash,
      materialHash,
      bcHash,
      icHash
    },
    disc: {
      discretizationHash: 'disc-hash-70',
      spatialOrder: 2,
      temporalOrder: 1,
      meshHash,
      solverHash,
      residualDefinition
    },
    expected: { physicsHash, materialHash, bcHash, icHash, meshHash, solverHash, residualDefinition }
  };
}

describe('PATCH-070: HardAcceptanceGate070 (24/24) & 14 Capabilities (positive/negative/fail-closed)', () => {
  it('evaluates HardAcceptanceGate070 with 24/24 criteria passing', async () => {
    const res = await HardAcceptanceGate070.evaluate();
    expect(res.gateId).toBe('HardAcceptanceGate070');
    expect(res.passed).toBe(true);
    expect(Object.keys(res.criteria)).toHaveLength(24);
    expect(Object.values(res.criteria).every(v => v === true)).toBe(true);
  });

  // 1. physicsIdentity
  it('physicsIdentity (positive): matches canonical SHA-256 physicsHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify(eq, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.physicsIdentityPassed).toBe(true);
  });
  it('physicsIdentity (negative): rejects mismatched physicsHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify({ ...eq, physicsHash: 'wrong' }, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.physicsIdentityPassed).toBe(false);
    expect(res.isValid).toBe(false);
  });
  it('physicsIdentity (fail-closed): rejects blank/whitespace physicsHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify({ ...eq, physicsHash: '   ' }, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.physicsIdentityPassed).toBe(false);
    expect(res.diagnostics.some(d => d.includes('PhysicsIdentity'))).toBe(true);
  });

  // 2. materialIdentity
  it('materialIdentity (positive): matches canonical SHA-256 materialHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify(eq, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.materialIdentityPassed).toBe(true);
  });
  it('materialIdentity (negative): rejects mismatched materialHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify({ ...eq, materialHash: 'wrong' }, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.materialIdentityPassed).toBe(false);
    expect(res.isValid).toBe(false);
  });
  it('materialIdentity (fail-closed): rejects empty materialHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify({ ...eq, materialHash: '' }, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.materialIdentityPassed).toBe(false);
    expect(res.diagnostics.some(d => d.includes('MaterialIdentity'))).toBe(true);
  });

  // 3. bcIdentity
  it('bcIdentity (positive): matches canonical SHA-256 bcHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify(eq, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.bcIdentityPassed).toBe(true);
  });
  it('bcIdentity (negative): rejects mismatched bcHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify({ ...eq, bcHash: 'wrong' }, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.bcIdentityPassed).toBe(false);
    expect(res.isValid).toBe(false);
  });
  it('bcIdentity (fail-closed): rejects whitespace-padded bcHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify({ ...eq, bcHash: ` ${expected.bcHash}` }, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.bcIdentityPassed).toBe(false);
    expect(res.diagnostics.some(d => d.includes('BcIdentity'))).toBe(true);
  });

  // 4. icIdentity
  it('icIdentity (positive): matches canonical SHA-256 icHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify(eq, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.icIdentityPassed).toBe(true);
  });
  it('icIdentity (negative): rejects mismatched icHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify({ ...eq, icHash: 'wrong' }, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.icIdentityPassed).toBe(false);
    expect(res.isValid).toBe(false);
  });
  it('icIdentity (fail-closed): rejects empty icHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify({ ...eq, icHash: '' }, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.icIdentityPassed).toBe(false);
    expect(res.diagnostics.some(d => d.includes('IcIdentity'))).toBe(true);
  });

  // 5. meshIdentity
  it('meshIdentity (positive): matches canonical SHA-256 meshHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify(eq, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.meshIdentityPassed).toBe(true);
  });
  it('meshIdentity (negative): rejects mismatched meshHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify(eq, { ...disc, meshHash: 'wrong' }, eq.equationHash, disc.discretizationHash, expected);
    expect(res.meshIdentityPassed).toBe(false);
    expect(res.isValid).toBe(false);
  });
  it('meshIdentity (fail-closed): rejects invalid expected meshHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify(eq, disc, eq.equationHash, disc.discretizationHash, { ...expected, meshHash: '  ' });
    expect(res.meshIdentityPassed).toBe(false);
    expect(res.diagnostics.some(d => d.includes('MeshIdentity'))).toBe(true);
  });

  // 6. solverIdentity
  it('solverIdentity (positive): matches canonical SHA-256 solverHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify(eq, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.solverIdentityPassed).toBe(true);
  });
  it('solverIdentity (negative): rejects mismatched solverHash', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify(eq, { ...disc, solverHash: 'wrong' }, eq.equationHash, disc.discretizationHash, expected);
    expect(res.solverIdentityPassed).toBe(false);
    expect(res.isValid).toBe(false);
  });
  it('solverIdentity (fail-closed): rejects empty solverHash and empty spec hash input', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify(eq, { ...disc, solverHash: '' }, eq.equationHash, disc.discretizationHash, expected);
    expect(res.solverIdentityPassed).toBe(false);
    expect(res.diagnostics.some(d => d.includes('SolverIdentity'))).toBe(true);
    expect(() => IndependentCFDVerifier.computeIdentityHash({})).toThrow(/CFD_IDENTITY_SPEC_INVALID/);
  });

  // 7. residualDefinition
  it('residualDefinition (positive): accepts valid L2 residual contract matching expected', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify(eq, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(res.residualDefinitionPassed).toBe(true);
  });
  it('residualDefinition (negative): rejects mismatched residual norm or tolerance', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify(
      eq,
      { ...disc, residualDefinition: { norm: 'L1', normalization: 'INITIAL_RESIDUAL_RMS', tolerance: 1e-6 } },
      eq.equationHash,
      disc.discretizationHash,
      expected
    );
    expect(res.residualDefinitionPassed).toBe(false);
    expect(res.isValid).toBe(false);
  });
  it('residualDefinition (fail-closed): rejects negative tolerance or empty normalization', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.verify(
      eq,
      { ...disc, residualDefinition: { norm: 'L2', normalization: '', tolerance: -1 } },
      eq.equationHash,
      disc.discretizationHash,
      expected
    );
    expect(res.residualDefinitionPassed).toBe(false);
    expect(res.diagnostics.some(d => d.includes('ResidualDefinition'))).toBe(true);
  });

  // 8. spatialOrder
  it('spatialOrder (positive): verifies second-order spatial convergence p=2.0', () => {
    const res = IndependentCFDVerifier.verifySpatialOrder([0.16, 0.04, 0.01], [0.4, 0.2, 0.1], 2.0, 0.05);
    expect(res.passed).toBe(true);
    expect(res.observedOrder).toBeCloseTo(2.0, 6);
    expect(res.isMonotonic).toBe(true);
  });
  it('spatialOrder (negative): rejects non-monotonic error progression', () => {
    const res = IndependentCFDVerifier.verifySpatialOrder([0.10, 0.12, 0.08], [0.4, 0.2, 0.1], 2.0, 0.1);
    expect(res.passed).toBe(false);
    expect(res.isMonotonic).toBe(false);
  });
  it('spatialOrder (fail-closed): rejects NaN, empty, or mismatched arrays', () => {
    const res = IndependentCFDVerifier.verifySpatialOrder([Number.NaN, 0.04], [0.4, 0.2], 2.0, 0.1);
    expect(res.passed).toBe(false);
    expect(res.diagnostics.length).toBeGreaterThan(0);
  });

  // 9. temporalOrder
  it('temporalOrder (positive): verifies first-order temporal convergence with valid CFL', () => {
    const res = IndependentCFDVerifier.verifyTemporalOrder([0.08, 0.04, 0.02], [0.1, 0.05, 0.025], 1.0, 0.05, 0.5);
    expect(res.passed).toBe(true);
    expect(res.observedOrder).toBeCloseTo(1.0, 6);
    expect(res.cflValid).toBe(true);
  });
  it('temporalOrder (negative): rejects CFL > 1.0 stability violation', () => {
    const res = IndependentCFDVerifier.verifyTemporalOrder([0.08, 0.04, 0.02], [0.1, 0.05, 0.025], 1.0, 0.05, 1.5);
    expect(res.passed).toBe(false);
    expect(res.cflValid).toBe(false);
  });
  it('temporalOrder (fail-closed): rejects non-positive time step or NaN CFL', () => {
    const res = IndependentCFDVerifier.verifyTemporalOrder([0.08, 0.04], [0.1, -0.05], 1.0, 0.1, Number.NaN);
    expect(res.passed).toBe(false);
    expect(res.diagnostics.length).toBeGreaterThan(0);
  });

  // 10. meshIndependence
  it('meshIndependence (positive): passes Roache GCI and asymptotic check for p=2.0', () => {
    const res = IndependentCFDVerifier.verifyMeshIndependence(1.0125, 1.05, 1.2, 2.0, 0.05);
    expect(res.passed).toBe(true);
    expect(res.observedOrder).toBeCloseTo(2.0, 6);
    expect(res.richardsonExtrapolation).toBeCloseTo(1.0, 6);
    expect(res.isAsymptotic).toBe(true);
  });
  it('meshIndependence (negative): rejects non-monotonic QoI sequence', () => {
    const res = IndependentCFDVerifier.verifyMeshIndependence(1.05, 1.1, 1.0, 2.0, 0.05);
    expect(res.passed).toBe(false);
    expect(res.isMonotonic).toBe(false);
  });
  it('meshIndependence (fail-closed): rejects refinementRatio <= 1.0 or NaN QoI', () => {
    const res = IndependentCFDVerifier.verifyMeshIndependence(Number.NaN, 1.05, 1.2, 1.0, 0.05);
    expect(res.passed).toBe(false);
    expect(res.diagnostics.length).toBeGreaterThan(0);
  });

  // 11. referenceComparison
  it('referenceComparison (positive): passes when relative L2 error is within tolerance', () => {
    const res = IndependentCFDVerifier.verifyReferenceComparison([1.0, 2.0, 3.0], [1.01, 1.99, 3.0], 0.02);
    expect(res.passed).toBe(true);
    expect(res.relativeL2Error).toBeLessThan(0.02);
  });
  it('referenceComparison (negative): rejects large field discrepancy', () => {
    const res = IndependentCFDVerifier.verifyReferenceComparison([1.0, 2.0, 3.0], [2.0, 3.0, 4.0], 0.02);
    expect(res.passed).toBe(false);
  });
  it('referenceComparison (fail-closed): rejects mismatched array lengths or Infinity', () => {
    const res = IndependentCFDVerifier.verifyReferenceComparison([1.0, Number.POSITIVE_INFINITY], [1.0], 0.02);
    expect(res.passed).toBe(false);
    expect(res.diagnostics.length).toBeGreaterThan(0);
  });

  // 12. symmetry
  it('symmetry (positive): passes when mirrored field matches within tolerance', () => {
    const res = IndependentCFDVerifier.verifySymmetry([1.0, 2.5, 0.5], [1.0, 2.5, 0.5], 1e-6);
    expect(res.passed).toBe(true);
    expect(res.maxError).toBe(0);
  });
  it('symmetry (negative): rejects asymmetry exceeding tolerance', () => {
    const res = IndependentCFDVerifier.verifySymmetry([1.0, 2.5, 0.5], [1.0, 2.9, 0.5], 1e-6);
    expect(res.passed).toBe(false);
    expect(res.maxError).toBeCloseTo(0.4, 6);
  });
  it('symmetry (fail-closed): rejects empty or NaN symmetry arrays', () => {
    const res = IndependentCFDVerifier.verifySymmetry([Number.NaN], [1.0], 1e-6);
    expect(res.passed).toBe(false);
    expect(res.diagnostics.length).toBeGreaterThan(0);
  });

  // 13. periodicity
  it('periodicity (positive): passes matching boundary values and normal gradients', () => {
    const res = IndependentCFDVerifier.verifyPeriodicity([0.5, 1.2], [0.5, 1.2], 1e-6, [0.1, -0.2], [0.1, -0.2]);
    expect(res.passed).toBe(true);
    expect(res.maxError).toBe(0);
    expect(res.gradientMaxError).toBe(0);
  });
  it('periodicity (negative): rejects boundary value or gradient mismatch', () => {
    const res = IndependentCFDVerifier.verifyPeriodicity([0.5, 1.2], [0.5, 1.2], 1e-6, [0.1, -0.2], [0.9, -0.2]);
    expect(res.passed).toBe(false);
    expect(res.gradientMaxError).toBeCloseTo(0.8, 6);
  });
  it('periodicity (fail-closed): rejects gradient length mismatch or non-finite values', () => {
    const res = IndependentCFDVerifier.verifyPeriodicity([0.5, 1.2], [0.5, 1.2], 1e-6, [0.1], [0.1, -0.2]);
    expect(res.passed).toBe(false);
    expect(res.diagnostics.length).toBeGreaterThan(0);
  });

  // 14. replay
  it('replay (positive): produces identical SHA-256 digests and matches recorded baseline', () => {
    const { eq, disc, expected } = createValidSetup();
    const first = IndependentCFDVerifier.replay(eq, disc, eq.equationHash, disc.discretizationHash, expected);
    expect(first.passed).toBe(true);
    expect(first.deterministicMatch).toBe(true);
    expect(first.run1Digest).toHaveLength(64);
    expect(first.run1Digest).toBe(first.run2Digest);

    const second = IndependentCFDVerifier.replay(
      eq,
      disc,
      eq.equationHash,
      disc.discretizationHash,
      expected,
      first.run1Digest
    );
    expect(second.passed).toBe(true);
    expect(second.recordedDigestMatched).toBe(true);
  });
  it('replay (negative): rejects tampered recorded baseline digest', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.replay(
      eq,
      disc,
      eq.equationHash,
      disc.discretizationHash,
      expected,
      'a'.repeat(64)
    );
    expect(res.passed).toBe(false);
    expect(res.recordedDigestMatched).toBe(false);
  });
  it('replay (fail-closed): rejects empty/whitespace recorded digest', () => {
    const { eq, disc, expected } = createValidSetup();
    const res = IndependentCFDVerifier.replay(
      eq,
      disc,
      eq.equationHash,
      disc.discretizationHash,
      expected,
      '   '
    );
    expect(res.passed).toBe(false);
    expect(res.recordedDigestMatched).toBe(false);
    expect(res.diagnostics.length).toBeGreaterThan(0);
  });
});
