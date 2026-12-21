/**
 * Gate169 Canonical Signature Validation & Adversarial Regression Suite
 * Mission: SECP-GATE169-SIGNATURE-VALIDATION-AND-FEA-INDEPENDENT-ORACLE-001
 */

import { describe, it, expect } from 'vitest';
import { CrossOrganizationEvidenceEngine } from '../CrossOrganizationEvidenceEngine';
import { HardAcceptanceGate169 } from '../HardAcceptanceGate169';
import { OrganizationType, TrustedOrganizationSigner } from '../types';
import { HardAcceptanceGate168 } from '../../../verification/portal/HardAcceptanceGate168';
import { VerificationStatus } from '../../../verification/portal/types';
import { AttestationSigner } from '../../../attestation/AttestationSigner';

const FIXED_NOW = '2026-12-21T09:00:00.000Z';

describe('Gate169 Signature Validation & Adversarial Suite', () => {
  const buildOrgA = () =>
    CrossOrganizationEvidenceEngine.createOrganization(
      'ORG-A',
      'Engineering Corp',
      OrganizationType.ENGINEERING_COMPANY
    );

  it('keeps default PRODUCTION evaluate() fail-closed (2/6) and exposes unmasked independentFailureCodes', async () => {
    const report = await HardAcceptanceGate169.evaluate();
    expect(report.trustPolicy).toBe('PRODUCTION');
    expect(report.productionQualified).toBe(false);
    expect(report.verdict).toBe('FAIL');
    expect(report.passedChecks).toBe(2);
    expect(report.totalChecks).toBe(6);

    const byId = Object.fromEntries(report.checks.map(c => [c.id, c]));
    expect(byId['CHECK-01-VALID-XORG-TRANSFER'].verdict).toBe(VerificationStatus.SIGNATURE_INVALID);
    expect(byId['CHECK-01-VALID-XORG-TRANSFER'].cryptoSignatureStatus).toBe('MISSING_SIGNATURE');
    expect(byId['CHECK-02-ADVERSARIAL-TAMPERED-PACKAGE'].passed).toBe(true);
    expect(byId['CHECK-03-ADVERSARIAL-INVALID-SIGNATURE'].passed).toBe(true);
    expect(byId['CHECK-03-ADVERSARIAL-INVALID-SIGNATURE'].cryptoSignatureStatus).toBe('MALFORMED_SIGNATURE');

    // Confirm SIGNATURE_INVALID precedence masks independent critical failures in overallStatus
    // while independentFailureCodes explicitly surfaces them without hiding anything.
    expect(byId['CHECK-04-ADVERSARIAL-SUSPENDED-IDENTITY'].verdict).toBe(VerificationStatus.SIGNATURE_INVALID);
    expect(byId['CHECK-04-ADVERSARIAL-SUSPENDED-IDENTITY'].organizationIdentityVerified).toBe(false);
    expect(byId['CHECK-04-ADVERSARIAL-SUSPENDED-IDENTITY'].independentFailureCodes).toContain('IDENTITY_UNPROVEN');

    expect(byId['CHECK-05-ADVERSARIAL-TAMPERED-EVIDENCE'].verdict).toBe(VerificationStatus.SIGNATURE_INVALID);
    expect(byId['CHECK-05-ADVERSARIAL-TAMPERED-EVIDENCE'].artifactIntegrityVerified).toBe(false);
    expect(byId['CHECK-05-ADVERSARIAL-TAMPERED-EVIDENCE'].independentFailureCodes).toContain('TAMPERED');

    expect(byId['CHECK-06-ADVERSARIAL-BROKEN-PROVENANCE'].verdict).toBe(VerificationStatus.SIGNATURE_INVALID);
    expect(byId['CHECK-06-ADVERSARIAL-BROKEN-PROVENANCE'].independentFailureCodes).toContain('PROVENANCE_BROKEN');
  });

  it('passes all 6 checks under explicit TEST_ONLY evaluateTestOnly() using real ED25519 keys without claiming production qualification', async () => {
    const report = await HardAcceptanceGate169.evaluateTestOnly();
    expect(report.trustPolicy).toBe('TEST_ONLY');
    expect(report.productionQualified).toBe(false);
    expect(report.verdict).toBe('PASS');
    expect(report.passedChecks).toBe(6);
    expect(report.totalChecks).toBe(6);

    const check1 = report.checks.find(c => c.id === 'CHECK-01-VALID-XORG-TRANSFER')!;
    expect(check1.cryptoSignatureVerified).toBe(true);
    expect(check1.signerTrustVerified).toBe(true);
    expect(check1.cryptoSignatureStatus).toBe('VALID_CRYPTO_TEST_ONLY');
    expect(check1.trustAuthorityStatus).toBe('TEST_ONLY_AUTHORITY');
    expect(check1.productionQualified).toBe(false);
  });

  it('accepts genuine ED25519 and ECDSA-P256-SHA256 signatures under TEST_ONLY, rejects them under PRODUCTION', async () => {
    const orgA = buildOrgA();
    const { pkg: basePkg, trustedKeys: baseAttKeys } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();

    for (const alg of ['ED25519', 'ECDSA-P256-SHA256'] as const) {
      const kp = AttestationSigner.generateTestKeyPair(alg, `TEST_KEY_${alg}`);
      const trusted: TrustedOrganizationSigner[] = [
        {
          organizationId: 'ORG-A',
          keyId: kp.keyId,
          algorithm: alg,
          publicKeyPem: kp.publicKey,
          status: 'ACTIVE',
          trustTier: 'TEST_ONLY'
        }
      ];
      const pkg = CrossOrganizationEvidenceEngine.preparePackage(
        basePkg, orgA, 'ORG-B', `TX-${alg}`, 'POL-1', 'Test Signing', kp
      );

      const testReport = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(pkg, {
        trustPolicy: 'TEST_ONLY',
        trustedSigners: trusted,
        trustedAttestationKeys: baseAttKeys,
        nowIso: FIXED_NOW
      });
      expect(testReport.overallStatus).toBe(VerificationStatus.VERIFIED);
      expect(testReport.cryptoSignatureVerified).toBe(true);
      expect(testReport.signerTrustVerified).toBe(true);
      expect(testReport.senderSignatureVerified).toBe(true);
      expect(testReport.productionQualified).toBe(false);
      expect(testReport.cryptoSignatureStatus).toBe('VALID_CRYPTO_TEST_ONLY');

      // Same cryptographically valid TEST_ONLY signature MUST fail closed under PRODUCTION policy
      const prodReport = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(pkg, {
        trustPolicy: 'PRODUCTION',
        trustedSigners: trusted,
        trustedAttestationKeys: baseAttKeys,
        nowIso: FIXED_NOW
      });
      expect(prodReport.overallStatus).toBe(VerificationStatus.SIGNATURE_INVALID);
      expect(prodReport.cryptoSignatureVerified).toBe(true);
      expect(prodReport.signerTrustVerified).toBe(false);
      expect(prodReport.senderSignatureVerified).toBe(false);
      expect(prodReport.productionQualified).toBe(false);
      expect(prodReport.cryptoSignatureStatus).toBe('PRODUCTION_AUTHORITY_UNAVAILABLE');
    }
  });

  it('rejects bit-flipped signature, payload mutation, canonical digest mismatch, and reordered-key acceptance', async () => {
    const orgA = buildOrgA();
    const { pkg: basePkg, trustedKeys: baseAttKeys } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();
    const kp = AttestationSigner.generateTestKeyPair('ED25519', 'TEST_KEY_ADV');
    const trusted: TrustedOrganizationSigner[] = [
      {
        organizationId: 'ORG-A',
        keyId: kp.keyId,
        algorithm: 'ED25519',
        publicKeyPem: kp.publicKey,
        status: 'ACTIVE',
        trustTier: 'TEST_ONLY'
      }
    ];
    const pkg = CrossOrganizationEvidenceEngine.preparePackage(
      basePkg, orgA, 'ORG-B', 'TX-ADV', 'POL-1', 'Tamper Test', kp
    );

    // 1. Key-order invariance (canonical serialization)
    const reorderedManifest = {
      sourceSystem: pkg.manifest.sourceSystem,
      timestamp: pkg.manifest.timestamp,
      totalEvidenceItems: pkg.manifest.totalEvidenceItems,
      rootArtifactId: pkg.manifest.rootArtifactId
    };
    const reorderedReport = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(
      { ...pkg, manifest: reorderedManifest },
      { trustPolicy: 'TEST_ONLY', trustedSigners: trusted, trustedAttestationKeys: baseAttKeys, nowIso: FIXED_NOW }
    );
    expect(reorderedReport.overallStatus).toBe(VerificationStatus.VERIFIED);

    // 2. Single hex-nibble flip in valid signature -> INVALID_SIGNATURE
    const lastChar = pkg.packageSignature.slice(-1);
    const flippedChar = lastChar === '0' ? '1' : '0';
    const flippedSigPkg = { ...pkg, packageSignature: pkg.packageSignature.slice(0, -1) + flippedChar };
    const flippedReport = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(flippedSigPkg, {
      trustPolicy: 'TEST_ONLY',
      trustedSigners: trusted,
      trustedAttestationKeys: baseAttKeys,
      nowIso: FIXED_NOW
    });
    expect(flippedReport.overallStatus).toBe(VerificationStatus.SIGNATURE_INVALID);
    expect(flippedReport.cryptoSignatureStatus).toBe('INVALID_SIGNATURE');
    expect(flippedReport.cryptoSignatureVerified).toBe(false);

    // 3. Payload mutation after signing -> TRANSFER_INTEGRITY_FAILURE + INVALID_SIGNATURE
    const mutatedPkg = {
      ...pkg,
      transferMetadata: { ...pkg.transferMetadata, reason: 'MUTATED_AFTER_SIGN' }
    };
    const mutatedReport = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(mutatedPkg, {
      trustPolicy: 'TEST_ONLY',
      trustedSigners: trusted,
      trustedAttestationKeys: baseAttKeys,
      nowIso: FIXED_NOW
    });
    expect(mutatedReport.overallStatus).toBe(VerificationStatus.INTEGRITY_FAILURE);
    expect(mutatedReport.packageIntegrityVerified).toBe(false);
    expect(mutatedReport.cryptoSignatureVerified).toBe(false);

    // 4. Canonical digest mismatch -> TRANSFER_INTEGRITY_FAILURE
    const badCanonDigestPkg = {
      ...pkg,
      canonicalPayloadHash: 'sha256:' + '0'.repeat(64)
    };
    const badCanonReport = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(badCanonDigestPkg, {
      trustPolicy: 'TEST_ONLY',
      trustedSigners: trusted,
      trustedAttestationKeys: baseAttKeys,
      nowIso: FIXED_NOW
    });
    expect(badCanonReport.overallStatus).toBe(VerificationStatus.INTEGRITY_FAILURE);
    expect(badCanonReport.packageIntegrityVerified).toBe(false);
  });

  it('rejects unknown signer, wrong organization binding, revoked/expired signer, and HMAC-SHA256 keys', async () => {
    const orgA = buildOrgA();
    const { pkg: basePkg, trustedKeys: baseAttKeys } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();
    const kp = AttestationSigner.generateTestKeyPair('ED25519', 'TEST_KEY_TRUST');
    const pkg = CrossOrganizationEvidenceEngine.preparePackage(
      basePkg, orgA, 'ORG-B', 'TX-TRUST', 'POL-1', 'Trust Test', kp
    );

    // Unknown signer
    const unknownRes = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedSigners: [],
      trustedAttestationKeys: baseAttKeys,
      nowIso: FIXED_NOW
    });
    expect(unknownRes.cryptoSignatureStatus).toBe('UNKNOWN_SIGNER');
    expect(unknownRes.overallStatus).toBe(VerificationStatus.SIGNATURE_INVALID);

    // Wrong organizationId binding
    const wrongOrgRes = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedSigners: [
        {
          organizationId: 'ORG-IMPOSTOR',
          keyId: kp.keyId,
          algorithm: 'ED25519',
          publicKeyPem: kp.publicKey,
          status: 'ACTIVE',
          trustTier: 'TEST_ONLY'
        }
      ],
      trustedAttestationKeys: baseAttKeys,
      nowIso: FIXED_NOW
    });
    expect(wrongOrgRes.cryptoSignatureStatus).toBe('UNKNOWN_SIGNER');
    expect(wrongOrgRes.signerTrustVerified).toBe(false);

    // Revoked signer
    const revokedRes = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedSigners: [
        {
          organizationId: 'ORG-A',
          keyId: kp.keyId,
          algorithm: 'ED25519',
          publicKeyPem: kp.publicKey,
          status: 'REVOKED',
          trustTier: 'TEST_ONLY'
        }
      ],
      trustedAttestationKeys: baseAttKeys,
      nowIso: FIXED_NOW
    });
    expect(revokedRes.cryptoSignatureStatus).toBe('EXPIRED_OR_REVOKED_SIGNER');

    // Expired signer
    const expiredRes = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedSigners: [
        {
          organizationId: 'ORG-A',
          keyId: kp.keyId,
          algorithm: 'ED25519',
          publicKeyPem: kp.publicKey,
          status: 'ACTIVE',
          trustTier: 'TEST_ONLY',
          expiresAt: '2026-01-01T00:00:00.000Z'
        }
      ],
      trustedAttestationKeys: baseAttKeys,
      nowIso: FIXED_NOW
    });
    expect(expiredRes.cryptoSignatureStatus).toBe('EXPIRED_OR_REVOKED_SIGNER');

    // Symmetric HMAC-SHA256 rejected for asymmetric cross-organization signing
    const hmacKey = AttestationSigner.generateTestKeyPair('HMAC-SHA256', 'HMAC_REJECT');
    expect(() =>
      CrossOrganizationEvidenceEngine.preparePackage(
        basePkg, orgA, 'ORG-B', 'TX-HMAC', 'POL-1', 'Reject HMAC', hmacKey
      )
    ).toThrow(/UNSUPPORTED_SIGNING_ALGORITHM/);

    // Deterministic verification outcome across repeated runs with identical timestamp
    const activeSigner: TrustedOrganizationSigner[] = [
      {
        organizationId: 'ORG-A',
        keyId: kp.keyId,
        algorithm: 'ED25519',
        publicKeyPem: kp.publicKey,
        status: 'ACTIVE',
        trustTier: 'TEST_ONLY'
      }
    ];
    const r1 = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedSigners: activeSigner,
      trustedAttestationKeys: baseAttKeys,
      nowIso: FIXED_NOW
    });
    const r2 = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedSigners: activeSigner,
      trustedAttestationKeys: baseAttKeys,
      nowIso: FIXED_NOW
    });
    expect(r1.overallStatus).toBe(r2.overallStatus);
    expect(r1.cryptoSignatureStatus).toBe(r2.cryptoSignatureStatus);
    expect(r1.independentFailureCodes).toEqual(r2.independentFailureCodes);
    expect(r1.timestamp).toBe(r2.timestamp);
  });
});
