/**
 * SECP Industrial OS v2 — Forensic Engineering Network
 * SECP-ENGINEERING-TRUTH-CRYPTOGRAPHIC-SIGNATURE-REMEDIATION-001
 * Adversarial & Regression Test Suite for EngineeringTruthCertificateEngine and Verifier.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AttestationSigner } from '../../../attestation/AttestationSigner';
import { CertificateCanonicalizer } from '../CertificateCanonicalizer';
import { CertificateRevocationRegistry } from '../CertificateRevocationRegistry';
import { EngineeringTruthCertificateEngine } from '../EngineeringTruthCertificateEngine';
import { EngineeringTruthCertificateVerifier } from '../EngineeringTruthCertificateVerifier';
import { CertificationScope, EngineeringTruthCertificate, TruthVerdict } from '../types';

describe('SECP-ENGINEERING-TRUTH-CRYPTOGRAPHIC-SIGNATURE-REMEDIATION-001', () => {
  const baseParams = {
    engineeringObjectId: 'ART-TRUTH-SIG-001',
    engineeringObjectType: 'PHYSICAL_PART',
    projectId: 'PROJ-TRUTH-SIG',
    revisionId: 'REV-01',
    cadRevisionHash: 'CAD-HASH-001',
    canonicalGeometryHash: 'GEOM-HASH-001',
    artifactHash: 'ARTIFACT-HASH-001',
    evidenceRecords: [
      {
        evidenceType: 'CAD',
        engineeringObjectId: 'ART-TRUTH-SIG-001',
        cadRevisionHash: 'CAD-HASH-001',
        canonicalGeometryHash: 'GEOM-HASH-001',
        artifactContentHash: 'CAD-HASH-001',
        verificationStatus: 'VERIFIED',
      },
      {
        evidenceType: 'SIMULATION',
        engineeringObjectId: 'ART-TRUTH-SIG-001',
        cadRevisionHash: 'CAD-HASH-001',
        canonicalGeometryHash: 'GEOM-HASH-001',
        artifactContentHash: 'SIM-HASH-001',
        verificationStatus: 'VERIFIED',
      },
    ],
    verificationSummaries: [{ status: 'VERIFIED', patchId: 'PATCH-170', findings: 0 }],
    scope: [CertificationScope.GEOMETRY, CertificationScope.SIMULATION_RESULT],
    issuer: 'SECP-TRUTH-AUTHORITY',
  };

  beforeEach(() => {
    const sampleKey = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'KEY-RESET');
    const c = EngineeringTruthCertificateEngine.issue({ ...baseParams, keyPair: sampleKey });
    CertificateRevocationRegistry.unrevoke(c.certificateId);
  });

  it('issues and cryptographically verifies real signatures for ECDSA-P256-SHA256, ED25519, and HMAC-SHA256', () => {
    for (const algo of ['ECDSA-P256-SHA256', 'ED25519', 'HMAC-SHA256'] as const) {
      const keyPair = AttestationSigner.generateTestKeyPair(algo, `KEY-TRUTH-${algo}`);
      const cert = EngineeringTruthCertificateEngine.issue({ ...baseParams, keyPair });

      expect(cert.verdict).toBe(TruthVerdict.PASS);
      expect(cert.certificateSignature).not.toBe('');
      expect(cert.certificateSignature.startsWith('SIG_CERT_')).toBe(false);
      expect(cert.signingKeyId).toBe(keyPair.keyId);
      expect(cert.signatureAlgorithm).toBe(algo);

      const verification = EngineeringTruthCertificateVerifier.verify(cert, undefined, {
        trustedPublicKeys: { [keyPair.keyId]: keyPair.publicKey },
      });

      expect(verification.overallVerdict).toBe(TruthVerdict.PASS);
      expect(verification.integrityVerified).toBe(true);
      expect(verification.signatureVerified).toBe(true);
      expect(verification.signatureStatus).toBe('AUTHENTIC');
      expect(verification.findings).toHaveLength(0);
    }
  });

  it('fails closed as UNPROVEN when signing keyPair is omitted at issuance', () => {
    const cert = EngineeringTruthCertificateEngine.issue(baseParams);
    expect(cert.verdict).toBe(TruthVerdict.UNPROVEN);
    expect(cert.status).toBe('UNPROVEN');
    expect(cert.certificateSignature).toBe('');

    const verification = EngineeringTruthCertificateVerifier.verify(cert);
    expect(verification.overallVerdict).toBe(TruthVerdict.UNPROVEN);
    expect(verification.signatureVerified).toBe(false);
    expect(verification.overallVerdict).not.toBe(TruthVerdict.PASS);
  });

  it('rejects KEY-INTERNAL at both issuance and verification', () => {
    const baseKey = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'KEY-INTERNAL');
    const issued = EngineeringTruthCertificateEngine.issue({ ...baseParams, keyPair: baseKey });
    expect(issued.verdict).toBe(TruthVerdict.INVALID);
    expect(issued.status).toBe('INVALID');
    expect(issued.certificateSignature).toBe('');

    const validKey = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'KEY-VALID-01');
    const validCert = EngineeringTruthCertificateEngine.issue({ ...baseParams, keyPair: validKey });
    const forgedKeyCert: EngineeringTruthCertificate = { ...validCert, signingKeyId: 'KEY-INTERNAL' };
    const verifyRes = EngineeringTruthCertificateVerifier.verify(forgedKeyCert, undefined, {
      trustedPublicKeys: { 'KEY-INTERNAL': validKey.publicKey },
    });
    expect(verifyRes.overallVerdict).toBe(TruthVerdict.INVALID);
    expect(verifyRes.signatureVerified).toBe(false);
  });

  it('rejects synthetic SIG_CERT_<hash> signatures even when certificateHash matches exactly', () => {
    const keyPair = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'KEY-TRUTH-SYNTH');
    const cert = EngineeringTruthCertificateEngine.issue({ ...baseParams, keyPair });

    const recomputedHash = CertificateCanonicalizer.computeHash(cert);
    const forgedSynthetic: EngineeringTruthCertificate = {
      ...cert,
      certificateHash: recomputedHash,
      certificateSignature: `SIG_CERT_${recomputedHash}`,
    };

    const verifyRes = EngineeringTruthCertificateVerifier.verify(forgedSynthetic, undefined, {
      trustedPublicKeys: { [keyPair.keyId]: keyPair.publicKey },
    });

    expect(verifyRes.overallVerdict).toBe(TruthVerdict.INVALID);
    expect(verifyRes.signatureVerified).toBe(false);
    expect(verifyRes.signatureStatus).toBe('INVALID');
    expect(verifyRes.findings.some(f => f.includes('SIGNATURE_SYNTHETIC_REJECTED'))).toBe(true);
  });

  it('returns UNPROVEN when trustedPublicKeys is missing and INVALID when key does not match', () => {
    const keyPair = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'KEY-TRUTH-TRUST');
    const wrongKeyPair = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'KEY-TRUTH-TRUST');
    const cert = EngineeringTruthCertificateEngine.issue({ ...baseParams, keyPair });

    const missingTrust = EngineeringTruthCertificateVerifier.verify(cert);
    expect(missingTrust.overallVerdict).toBe(TruthVerdict.UNPROVEN);
    expect(missingTrust.signatureVerified).toBe(false);
    expect(missingTrust.signatureStatus).toBe('UNAVAILABLE');

    const wrongTrust = EngineeringTruthCertificateVerifier.verify(cert, undefined, {
      trustedPublicKeys: { [wrongKeyPair.keyId]: wrongKeyPair.publicKey },
    });
    expect(wrongTrust.overallVerdict).toBe(TruthVerdict.INVALID);
    expect(wrongTrust.signatureVerified).toBe(false);
    expect(wrongTrust.signatureStatus).toBe('INVALID');
  });

  it('rejects payload tampering, issuer substitution, and algorithm downgrade', () => {
    const keyPair = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'KEY-TRUTH-TAMPER');
    const cert = EngineeringTruthCertificateEngine.issue({ ...baseParams, keyPair });
    const trustedPublicKeys = { [keyPair.keyId]: keyPair.publicKey };

    const tamperedArtifact = EngineeringTruthCertificateVerifier.verify(
      { ...cert, artifactHash: 'ARTIFACT-TAMPERED' },
      undefined,
      { trustedPublicKeys }
    );
    expect(tamperedArtifact.overallVerdict).toBe(TruthVerdict.INVALID);
    expect(tamperedArtifact.integrityVerified).toBe(false);
    expect(tamperedArtifact.signatureVerified).toBe(false);

    const tamperedIssuer = EngineeringTruthCertificateVerifier.verify(
      { ...cert, issuer: 'ATTACKER-ISSUER' },
      undefined,
      { trustedPublicKeys }
    );
    expect(tamperedIssuer.overallVerdict).toBe(TruthVerdict.INVALID);
    expect(tamperedIssuer.integrityVerified).toBe(false);
    expect(tamperedIssuer.signatureVerified).toBe(false);

    const downgradedAlgo = EngineeringTruthCertificateVerifier.verify(
      { ...cert, signatureAlgorithm: 'HMAC-SHA256' },
      undefined,
      { trustedPublicKeys }
    );
    expect(downgradedAlgo.overallVerdict).toBe(TruthVerdict.INVALID);
    expect(downgradedAlgo.integrityVerified).toBe(false);
    expect(downgradedAlgo.signatureVerified).toBe(false);

    const strippedAlgo = EngineeringTruthCertificateVerifier.verify(
      { ...cert, signatureAlgorithm: undefined },
      undefined,
      { trustedPublicKeys }
    );
    expect(strippedAlgo.overallVerdict).toBe(TruthVerdict.INVALID);
    expect(strippedAlgo.integrityVerified).toBe(false);
    expect(strippedAlgo.signatureVerified).toBe(false);
  });

  it('rejects unknown algorithm and revoked certificate even with valid signature', () => {
    const keyPair = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'KEY-TRUTH-REVOKE');
    const cert = EngineeringTruthCertificateEngine.issue({ ...baseParams, keyPair });
    const trustedPublicKeys = { [keyPair.keyId]: keyPair.publicKey };

    const unknownAlgo = EngineeringTruthCertificateVerifier.verify(
      { ...cert, signatureAlgorithm: 'RSA-NONE-BOGUS' },
      undefined,
      { trustedPublicKeys }
    );
    expect(unknownAlgo.overallVerdict).toBe(TruthVerdict.INVALID);
    expect(unknownAlgo.signatureVerified).toBe(false);

    CertificateRevocationRegistry.revoke(cert.certificateId, 'SECURITY_TEST');
    const revoked = EngineeringTruthCertificateVerifier.verify(cert, undefined, { trustedPublicKeys });
    expect(revoked.overallVerdict).toBe(TruthVerdict.FAIL);
    expect(revoked.findings.some(f => f.includes('revoked in CertificateRevocationRegistry'))).toBe(true);
    CertificateRevocationRegistry.unrevoke(cert.certificateId);
  });
});
