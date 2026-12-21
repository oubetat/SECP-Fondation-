/**
 * IndependentVerificationEngine Cryptographic Adversarial Suite
 * Mission: SECP-INDEPENDENT-VERIFICATION-CRYPTOGRAPHIC-AND-MULTIDIMENSIONAL-FEA-ORACLE-001
 *
 * Verifies complete removal of the length-only signature check (line 200) and
 * enforces real asymmetric ED25519 / ECDSA-P256-SHA256 verification, replay
 * protection, and strict TEST_ONLY vs PRODUCTION trust separation.
 */

import { describe, it, expect } from 'vitest';
import { IndependentVerificationEngine } from '../IndependentVerificationEngine';
import { HardAcceptanceGate168 } from '../HardAcceptanceGate168';
import { PortalTrustedKey, VerificationStatus } from '../types';
import { AttestationSigner } from '../../../attestation/AttestationSigner';
import { AttestationCanonicalizer } from '../../../attestation/AttestationCanonicalizer';

const FIXED_NOW = '2026-12-21T09:30:00.000Z';

describe('IndependentVerificationEngine Asymmetric Crypto & Adversarial Suite', () => {
  it('HardAcceptanceGate168 fails closed under default PRODUCTION mode and passes 4/4 under explicit TEST_ONLY mode', () => {
    const prod = HardAcceptanceGate168.evaluate();
    expect(prod.trustPolicy).toBe('PRODUCTION');
    expect(prod.productionQualified).toBe(false);
    expect(prod.verdict).toBe('FAIL');
    const c1Prod = prod.checks.find(c => c.id === 'CHECK-01-VALID-PACKAGE')!;
    expect(c1Prod.verdict).toBe(VerificationStatus.SIGNATURE_INVALID);

    const testOnly = HardAcceptanceGate168.evaluateTestOnly();
    expect(testOnly.trustPolicy).toBe('TEST_ONLY');
    expect(testOnly.productionQualified).toBe(false);
    expect(testOnly.verdict).toBe('PASS');
    expect(testOnly.passedChecks).toBe(4);
    expect(testOnly.totalChecks).toBe(4);
  });

  it('rejects arbitrary strings of length >= 10 (proves length-only shortcut is completely removed)', () => {
    const { pkg, trustedKeys } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();
    const forgedPkg = JSON.parse(JSON.stringify(pkg));
    forgedPkg.attestations[0].signature = 'FAKE_SIGNATURE_NOT_CRYPTO_AT_ALL_12345';

    const res = IndependentVerificationEngine.verifyEvidencePackage(forgedPkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys,
      nowIso: FIXED_NOW
    });
    expect(res.overallStatus).toBe(VerificationStatus.SIGNATURE_INVALID);
    expect(res.cryptographicChecks.signaturesValid).toBe(false);
    expect(res.attestationSignatureDetails[0].status).toBe('MALFORMED_SIGNATURE');
  });

  it('accepts valid ED25519 signature under TEST_ONLY, rejects same signature under PRODUCTION', () => {
    const { pkg, trustedKeys } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();

    const testRes = IndependentVerificationEngine.verifyEvidencePackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys,
      nowIso: FIXED_NOW
    });
    expect(testRes.overallStatus).toBe(VerificationStatus.VERIFIED);
    expect(testRes.cryptographicChecks.signaturesValid).toBe(true);
    expect(testRes.cryptographicChecks.signerTrustVerified).toBe(true);
    expect(testRes.productionQualified).toBe(false);
    expect(testRes.trustAuthorityStatus).toBe('TEST_ONLY_AUTHORITY');
    expect(testRes.attestationSignatureDetails[0].status).toBe('VALID_CRYPTO_TEST_ONLY');

    const prodRes = IndependentVerificationEngine.verifyEvidencePackage(pkg, {
      trustPolicy: 'PRODUCTION',
      trustedKeys,
      nowIso: FIXED_NOW
    });
    expect(prodRes.overallStatus).toBe(VerificationStatus.SIGNATURE_INVALID);
    expect(prodRes.attestationSignatureDetails[0].cryptoSignatureVerified).toBe(true);
    expect(prodRes.attestationSignatureDetails[0].signerTrustVerified).toBe(false);
    expect(prodRes.attestationSignatureDetails[0].status).toBe('PRODUCTION_AUTHORITY_UNAVAILABLE');
    expect(prodRes.productionQualified).toBe(false);
  });

  it('rejects missing production authority when no trusted keys are configured', () => {
    const { pkg } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();
    const res = IndependentVerificationEngine.verifyEvidencePackage(pkg);
    expect(res.overallStatus).toBe(VerificationStatus.SIGNATURE_INVALID);
    expect(res.trustAuthorityStatus).toBe('PRODUCTION_AUTHORITY_UNAVAILABLE');
    expect(res.attestationSignatureDetails[0].status).toBe('PRODUCTION_AUTHORITY_UNAVAILABLE');
    expect(res.productionQualified).toBe(false);
  });

  it('rejects payload mutation after signing and canonical serialization mismatch', () => {
    const { pkg, trustedKeys } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();

    // Mutate immutable attestation field (solverVersion) after signing
    const mutatedPkg = JSON.parse(JSON.stringify(pkg));
    mutatedPkg.attestations[0].solverVersion = '9.9.9-TAMPERED';
    const mutatedRes = IndependentVerificationEngine.verifyEvidencePackage(mutatedPkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys,
      nowIso: FIXED_NOW
    });
    expect(mutatedRes.overallStatus).toBe(VerificationStatus.SIGNATURE_INVALID);
    expect(mutatedRes.cryptographicChecks.attestationsVerified).toBe(false);
    expect(mutatedRes.cryptographicChecks.signaturesValid).toBe(false);
    expect(mutatedRes.attestationSignatureDetails[0].status).toBe('INVALID_SIGNATURE');

    // Canonical hash mismatch alone
    const badCanonPkg = JSON.parse(JSON.stringify(pkg));
    badCanonPkg.attestations[0].canonicalPayloadHash = 'sha256:' + 'a'.repeat(64);
    const badCanonRes = IndependentVerificationEngine.verifyEvidencePackage(badCanonPkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys,
      nowIso: FIXED_NOW
    });
    expect(badCanonRes.overallStatus).toBe(VerificationStatus.TAMPERED);
    expect(badCanonRes.cryptographicChecks.attestationsVerified).toBe(false);
  });

  it('rejects bit-flipped signature, wrong public key, unknown signer, expired/revoked key, and HMAC-SHA256', () => {
    const { pkg, trustedKeys } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();

    // 1. Single hex nibble flipped in real ED25519 signature
    const flipped = JSON.parse(JSON.stringify(pkg));
    const origSig: string = flipped.attestations[0].signature;
    flipped.attestations[0].signature = origSig.slice(0, -1) + (origSig.slice(-1) === '0' ? '1' : '0');
    const flipRes = IndependentVerificationEngine.verifyEvidencePackage(flipped, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys,
      nowIso: FIXED_NOW
    });
    expect(flipRes.attestationSignatureDetails[0].status).toBe('INVALID_SIGNATURE');
    expect(flipRes.cryptographicChecks.signaturesValid).toBe(false);

    // 2. Wrong public key under same keyId
    const impostorKey = AttestationSigner.generateTestKeyPair('ED25519', trustedKeys[0].keyId);
    const wrongKeyRes = IndependentVerificationEngine.verifyEvidencePackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [{ ...trustedKeys[0], publicKeyPem: impostorKey.publicKey }],
      nowIso: FIXED_NOW
    });
    expect(wrongKeyRes.attestationSignatureDetails[0].status).toBe('INVALID_SIGNATURE');

    // 3. Unknown signer
    const unknownRes = IndependentVerificationEngine.verifyEvidencePackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [{ ...trustedKeys[0], keyId: 'DIFFERENT_KEY_ID' }],
      nowIso: FIXED_NOW
    });
    expect(unknownRes.attestationSignatureDetails[0].status).toBe('UNKNOWN_SIGNER');

    // 4. Revoked signer
    const revokedRes = IndependentVerificationEngine.verifyEvidencePackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [{ ...trustedKeys[0], status: 'REVOKED' }],
      nowIso: FIXED_NOW
    });
    expect(revokedRes.attestationSignatureDetails[0].status).toBe('EXPIRED_OR_REVOKED_SIGNER');

    // 5. Expired signer
    const expiredRes = IndependentVerificationEngine.verifyEvidencePackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [{ ...trustedKeys[0], expiresAt: '2026-01-01T00:00:00.000Z' }],
      nowIso: FIXED_NOW
    });
    expect(expiredRes.attestationSignatureDetails[0].status).toBe('EXPIRED_OR_REVOKED_SIGNER');

    // 6. Symmetric HMAC-SHA256 rejected (unsupported for asymmetric portal trust)
    const hmacPkg = JSON.parse(JSON.stringify(pkg));
    const hmacKey = AttestationSigner.generateTestKeyPair('HMAC-SHA256', 'HMAC_KEY_ID');
    const attPayload = { ...hmacPkg.attestations[0], algorithm: 'HMAC-SHA256', signingKeyId: hmacKey.keyId };
    delete attPayload.canonicalPayloadHash;
    delete attPayload.signature;
    const canonHash = AttestationCanonicalizer.hashObject(attPayload);
    hmacPkg.attestations[0] = {
      ...attPayload,
      canonicalPayloadHash: canonHash,
      signature: AttestationSigner.sign(canonHash, hmacKey).signature.padEnd(128, '0')
    };
    const hmacRes = IndependentVerificationEngine.verifyEvidencePackage(hmacPkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys,
      nowIso: FIXED_NOW
    });
    expect(hmacRes.attestationSignatureDetails[0].status).toBe('UNSUPPORTED_ALGORITHM');
  });

  it('rejects signature replay against another evidence object and key subjectScope mismatch', () => {
    const { pkg, trustedKeys } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();

    // Replay attestation signed for SEC-CORE-V2 inside a package claiming rootArtifactId = OTHER-PART-999
    const replayedPkg = JSON.parse(JSON.stringify(pkg));
    replayedPkg.manifest.rootArtifactId = 'OTHER-PART-999';
    const replayRes = IndependentVerificationEngine.verifyEvidencePackage(replayedPkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys,
      nowIso: FIXED_NOW
    });
    expect(replayRes.overallStatus).toBe(VerificationStatus.SIGNATURE_INVALID);
    expect(replayRes.attestationSignatureDetails[0].status).toBe('REPLAY_OBJECT_MISMATCH');

    // Key scoped to a different subjectId
    const scopedKeys: PortalTrustedKey[] = [{ ...trustedKeys[0], subjectScope: 'OTHER-SUBJECT-001' }];
    const scopeRes = IndependentVerificationEngine.verifyEvidencePackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: scopedKeys,
      nowIso: FIXED_NOW
    });
    expect(scopeRes.overallStatus).toBe(VerificationStatus.SIGNATURE_INVALID);
    expect(scopeRes.attestationSignatureDetails[0].status).toBe('SUBJECT_SCOPE_MISMATCH');
  });

  it('accepts valid ECDSA-P256-SHA256 attestation under explicit TEST_ONLY policy', () => {
    const { pkg } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();
    const ecKey = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'TEST_ECDSA_P256_KEY');
    const attBase: any = { ...pkg.attestations[0], algorithm: 'ECDSA-P256-SHA256' };
    delete attBase.canonicalPayloadHash;
    delete attBase.signature;
    delete attBase.signingKeyId;
    const canonHash = AttestationCanonicalizer.hashObject(attBase);
    const sig = AttestationSigner.sign(canonHash, ecKey);

    const ecPkg = {
      ...pkg,
      attestations: [
        { ...attBase, canonicalPayloadHash: canonHash, signature: sig.signature, signingKeyId: sig.signingKeyId }
      ]
    };
    const ecTrusted: PortalTrustedKey[] = [
      {
        keyId: ecKey.keyId,
        algorithm: 'ECDSA-P256-SHA256',
        publicKeyPem: ecKey.publicKey,
        status: 'ACTIVE',
        trustTier: 'TEST_ONLY',
        subjectScope: pkg.manifest.rootArtifactId
      }
    ];
    const res = IndependentVerificationEngine.verifyEvidencePackage(ecPkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: ecTrusted,
      nowIso: FIXED_NOW
    });
    expect(res.overallStatus).toBe(VerificationStatus.VERIFIED);
    expect(res.attestationSignatureDetails[0].status).toBe('VALID_CRYPTO_TEST_ONLY');
    expect(res.productionQualified).toBe(false);
  });
});
