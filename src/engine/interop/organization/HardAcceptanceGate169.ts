/**
 * SECP Industrial OS v2 — Cross-Organization Interoperability
 * PATCH-169: Cross-Organization Evidence Hard Acceptance Gate
 *
 * Preserves fail-closed PRODUCTION default (evaluate()), while providing an explicit
 * TEST_ONLY cryptographic evaluation mode (evaluateTestOnly()) using real ephemeral ED25519 keys.
 */

import { CrossOrganizationEvidenceEngine } from './CrossOrganizationEvidenceEngine';
import {
  CrossOrganizationTrustPolicy,
  CrossOrganizationVerificationOptions,
  OrganizationType,
  TrustedOrganizationSigner
} from './types';
import { VerificationStatus } from '../../verification/portal/types';
import { HardAcceptanceGate168 } from '../../verification/portal/HardAcceptanceGate168';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { SigningKeyPair } from '../../attestation/types';

export interface Gate169Check {
  readonly id: string;
  readonly description: string;
  readonly passed: boolean;
  readonly verdict: string;
  readonly cryptoSignatureStatus: string;
  readonly cryptoSignatureVerified: boolean;
  readonly signerTrustVerified: boolean;
  readonly organizationIdentityVerified: boolean;
  readonly packageIntegrityVerified: boolean;
  readonly artifactIntegrityVerified: boolean;
  readonly independentFailureCodes: readonly string[];
  readonly trustAuthorityStatus: string;
  readonly productionQualified: boolean;
}

export interface Gate169Report {
  readonly patchId: string;
  readonly timestamp: string;
  readonly trustPolicy: CrossOrganizationTrustPolicy;
  readonly productionQualified: boolean;
  readonly verdict: 'PASS' | 'FAIL';
  readonly passedChecks: number;
  readonly totalChecks: number;
  readonly checks: readonly Gate169Check[];
}

export class HardAcceptanceGate169 {
  /**
   * Default strict PRODUCTION evaluation (fails closed when PRODUCTION_PKI is unavailable).
   */
  public static async evaluate(): Promise<Gate169Report> {
    return this.runEvaluation('PRODUCTION');
  }

  /**
   * Explicit TEST_ONLY asymmetric verification evaluation using real ephemeral ED25519 keys.
   * NEVER claims production qualification (productionQualified is always false).
   */
  public static async evaluateTestOnly(): Promise<Gate169Report> {
    const keyPair = AttestationSigner.generateTestKeyPair('ED25519', 'TEST_ONLY_ORG_A_ED25519_01');
    const trustedSigners: TrustedOrganizationSigner[] = [
      {
        organizationId: 'ORG-A',
        keyId: keyPair.keyId,
        algorithm: 'ED25519',
        publicKeyPem: keyPair.publicKey,
        status: 'ACTIVE',
        trustTier: 'TEST_ONLY'
      }
    ];
    return this.runEvaluation('TEST_ONLY', keyPair, {
      trustPolicy: 'TEST_ONLY',
      trustedSigners
    });
  }

  private static async runEvaluation(
    trustPolicy: CrossOrganizationTrustPolicy,
    signingKeyPair?: SigningKeyPair,
    verifyOptions?: CrossOrganizationVerificationOptions
  ): Promise<Gate169Report> {
    const checks: Gate169Check[] = [];

    // 1. Setup Organizations
    const orgA = CrossOrganizationEvidenceEngine.createOrganization(
      'ORG-A',
      'Engineering Corp',
      OrganizationType.ENGINEERING_COMPANY
    );
    const orgBId = 'ORG-B';

    // 2. Base Evidence Package (from Gate 168 with real ED25519 attestation keypair)
    const { pkg: basePkg, trustedKeys: baseAttestationKeys } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();
    const effectiveVerifyOptions: CrossOrganizationVerificationOptions | undefined =
      trustPolicy === 'TEST_ONLY' && verifyOptions
        ? { ...verifyOptions, trustedAttestationKeys: baseAttestationKeys }
        : verifyOptions;

    const recordCheck = (
      id: string,
      description: string,
      expectedStatus: VerificationStatus,
      result: Awaited<ReturnType<typeof CrossOrganizationEvidenceEngine.verifyIncomingPackage>>
    ) => {
      checks.push({
        id,
        description,
        passed: result.overallStatus === expectedStatus,
        verdict: result.overallStatus,
        cryptoSignatureStatus: result.cryptoSignatureStatus,
        cryptoSignatureVerified: result.cryptoSignatureVerified,
        signerTrustVerified: result.signerTrustVerified,
        organizationIdentityVerified: result.organizationIdentityVerified,
        packageIntegrityVerified: result.packageIntegrityVerified,
        artifactIntegrityVerified: result.artifactIntegrityVerified,
        independentFailureCodes: result.independentFailureCodes,
        trustAuthorityStatus: result.trustAuthorityStatus,
        productionQualified: result.productionQualified
      });
    };

    // --- Scenario 1: Valid Transfer ---
    const validPkg = CrossOrganizationEvidenceEngine.preparePackage(
      basePkg, orgA, orgBId, 'TX-001', 'POL-001', 'Design Review', signingKeyPair
    );
    const result1 = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(validPkg, effectiveVerifyOptions);
    recordCheck('CHECK-01-VALID-XORG-TRANSFER', 'Scenario 1: Valid Cross-Organization Transfer', VerificationStatus.VERIFIED, result1);

    // --- Scenario 2: Package Tampering ---
    const tamperedPkg = JSON.parse(JSON.stringify(validPkg));
    tamperedPkg.manifest.rootArtifactId = 'TAMPERED-ROOT';
    const result2 = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(tamperedPkg, effectiveVerifyOptions);
    recordCheck('CHECK-02-ADVERSARIAL-TAMPERED-PACKAGE', 'Scenario 2: Package Tampering (Manifest change)', VerificationStatus.INTEGRITY_FAILURE, result2);

    // --- Scenario 3: Signature Mismatch ---
    const invalidSigPkg = JSON.parse(JSON.stringify(validPkg));
    invalidSigPkg.packageSignature = 'INVALID_SIGNATURE';
    const result3 = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(invalidSigPkg, effectiveVerifyOptions);
    recordCheck('CHECK-03-ADVERSARIAL-INVALID-SIGNATURE', 'Scenario 3: Invalid Sender Signature', VerificationStatus.SIGNATURE_INVALID, result3);

    // --- Scenario 4: Suspended Identity ---
    const suspendedOrg = { ...orgA, status: 'SUSPENDED' as const };
    const suspendedPkg = CrossOrganizationEvidenceEngine.preparePackage(
      basePkg, suspendedOrg, orgBId, 'TX-004', 'POL-001', 'Audit', signingKeyPair
    );
    const result4 = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(suspendedPkg, effectiveVerifyOptions);
    recordCheck('CHECK-04-ADVERSARIAL-SUSPENDED-IDENTITY', 'Scenario 4: Transfer from Suspended Organization', VerificationStatus.INVALID, result4);

    // --- Scenario 5: Internal Evidence Tampering ---
    const tamperedEvidencePkg = JSON.parse(JSON.stringify(validPkg));
    (tamperedEvidencePkg.evidenceRecords[0] as any).payload.temperature = 9999;
    const result5 = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(tamperedEvidencePkg, effectiveVerifyOptions);
    recordCheck('CHECK-05-ADVERSARIAL-TAMPERED-EVIDENCE', 'Scenario 5: Internal Evidence Tampering', VerificationStatus.TAMPERED, result5);

    // --- Scenario 6: Broken Provenance in Package ---
    const brokenProvPkg = JSON.parse(JSON.stringify(validPkg));
    (brokenProvPkg as any).provenanceNodes = [];
    const result6 = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(brokenProvPkg, effectiveVerifyOptions);
    recordCheck('CHECK-06-ADVERSARIAL-BROKEN-PROVENANCE', 'Scenario 6: Broken Provenance in X-Org Package', VerificationStatus.PROVENANCE_BROKEN, result6);

    const passedChecks = checks.filter(c => c.passed).length;
    const verdict = passedChecks === checks.length ? 'PASS' : 'FAIL';

    return {
      patchId: 'PATCH-169',
      timestamp: new Date().toISOString(),
      trustPolicy,
      productionQualified: checks.every(c => c.productionQualified),
      verdict,
      passedChecks,
      totalChecks: checks.length,
      checks
    };
  }
}
