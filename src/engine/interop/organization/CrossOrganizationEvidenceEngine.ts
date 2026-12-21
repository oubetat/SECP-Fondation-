/**
 * SECP Industrial OS v2 — Cross-Organization Interoperability
 * PATCH-169: Cross-Organization Evidence Engine
 *
 * Strictly separates:
 * 1) Content integrity (SHA-256 hash over canonical serialized payload)
 * 2) Cryptographic signature verification (ED25519 / ECDSA-P256-SHA256)
 * 3) Signer trust validation (registry lookup, org binding, status, expiry)
 * 4) Production authority qualification (fails closed when PRODUCTION_PKI is unavailable)
 *
 * Validation status precedence is intentionally preserved (fail-closed),
 * while independentFailureCodes exposes every distinct critical failure without masking.
 */

import * as crypto from 'crypto';
import {
  CrossOrganizationEvidencePackage,
  CrossOrganizationSignatureStatus,
  CrossOrganizationTrustAuthorityStatus,
  CrossOrganizationTrustPolicy,
  CrossOrganizationVerificationOptions,
  CrossOrganizationVerificationReport,
  OrganizationIdentity,
  OrganizationType,
  TrustedOrganizationSigner
} from './types';
import { EvidencePackage, VerificationStatus, VerificationFinding } from '../../verification/portal/types';
import { IndependentVerificationEngine } from '../../verification/portal/IndependentVerificationEngine';
import { EvidenceHasher } from '../../evidence/ledger/EvidenceHasher';
import { CanonicalSerializer } from '../../serialization/CanonicalSerializer';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { SigningKeyPair } from '../../attestation/types';

const HEX_SIGNATURE_REGEX = /^[0-9a-f]+$/i;
const SUPPORTED_ASYMMETRIC_ALGS = new Set(['ED25519', 'ECDSA-P256-SHA256']);

export class CrossOrganizationEvidenceEngine {
  private static readonly SCHEMA_VERSION = '1.0.0';

  private static buildPackagePayload(
    packageId: string,
    sourceOrganization: string,
    destinationOrganization: string,
    transferId: string,
    policyId: string,
    reason: string,
    manifest: EvidencePackage['manifest'],
    artifactIdentities: EvidencePackage['artifactIdentities']
  ) {
    return {
      packageId,
      sourceOrganization,
      destinationOrganization,
      transferId,
      policyId,
      reason,
      manifest,
      artifactIdentities
    };
  }

  private static serializeCanonicalPayload(payload: unknown): string {
    return CanonicalSerializer.serialize(payload).canonicalString;
  }

  /**
   * Prepares a cross-organization evidence package.
   * When an asymmetric signing keypair (ED25519 or ECDSA-P256-SHA256) is supplied,
   * signs the canonical serialized payload string. Otherwise marks the package
   * explicitly as UNSIGNED_NO_PKI_AUTHORITY (never emits mock SIG_ORG prefixes).
   */
  public static preparePackage(
    basePackage: EvidencePackage,
    sourceOrg: OrganizationIdentity,
    destOrgId: string,
    transferId: string,
    policyId: string,
    reason: string,
    signingKeyPair?: SigningKeyPair
  ): CrossOrganizationEvidencePackage {
    const packagePayload = this.buildPackagePayload(
      basePackage.packageId,
      sourceOrg.organizationId,
      destOrgId,
      transferId,
      policyId,
      reason,
      basePackage.manifest,
      basePackage.artifactIdentities
    );

    const canonicalString = this.serializeCanonicalPayload(packagePayload);
    const packageHash = EvidenceHasher.hashObject(packagePayload);
    const canonicalPayloadHash = `sha256:${EvidenceHasher.sha256(canonicalString)}`;

    let packageSignature = 'UNSIGNED_NO_PKI_AUTHORITY';
    let signatureAlgorithm: 'ED25519' | 'ECDSA-P256-SHA256' | undefined;
    let signingKeyId: string | undefined;

    if (signingKeyPair) {
      if (!SUPPORTED_ASYMMETRIC_ALGS.has(signingKeyPair.algorithm)) {
        throw new Error(
          `UNSUPPORTED_SIGNING_ALGORITHM: Cross-organization packages require ED25519 or ECDSA-P256-SHA256, received ${signingKeyPair.algorithm}.`
        );
      }
      const sigResult = AttestationSigner.sign(canonicalString, signingKeyPair);
      if (sigResult.status !== 'AVAILABLE' || !sigResult.signature) {
        throw new Error(`SIGNING_FAILED: Unable to sign cross-organization package with key ${signingKeyPair.keyId}.`);
      }
      packageSignature = sigResult.signature;
      signatureAlgorithm = signingKeyPair.algorithm as 'ED25519' | 'ECDSA-P256-SHA256';
      signingKeyId = sigResult.signingKeyId;
    }

    return {
      ...basePackage,
      schemaVersion: this.SCHEMA_VERSION,
      sourceOrganization: sourceOrg.organizationId,
      destinationOrganization: destOrgId,
      packageHash,
      packageSignature,
      ...(signatureAlgorithm ? { signatureAlgorithm } : {}),
      ...(signingKeyId ? { signingKeyId } : {}),
      canonicalPayloadHash,
      senderIdentityAssertion: sourceOrg,
      transferMetadata: {
        transferId,
        policyId,
        reason
      }
    };
  }

  /**
   * Verifies an incoming cross-organization evidence package.
   * Defaults to strict PRODUCTION policy (fails closed when PRODUCTION_PKI is unavailable).
   * TEST_ONLY policy must be explicitly requested and NEVER sets productionQualified=true.
   */
  public static async verifyIncomingPackage(
    pkg: CrossOrganizationEvidencePackage,
    options?: CrossOrganizationVerificationOptions
  ): Promise<CrossOrganizationVerificationReport> {
    const findings: VerificationFinding[] = [];
    const nowIso = options?.nowIso || new Date().toISOString();
    const trustPolicyUsed: CrossOrganizationTrustPolicy = options?.trustPolicy || 'PRODUCTION';
    const trustedSigners: readonly TrustedOrganizationSigner[] = options?.trustedSigners || [];

    // 1. Schema Validation
    if (pkg.schemaVersion !== this.SCHEMA_VERSION) {
      findings.push({
        code: 'SCHEMA_INVALID',
        message: `Unsupported schema version: ${pkg.schemaVersion}`,
        severity: 'CRITICAL'
      });
    }

    // 2. Canonical Serialization & Package Hash Verification
    const packagePayload = this.buildPackagePayload(
      pkg.packageId,
      pkg.sourceOrganization,
      pkg.destinationOrganization,
      pkg.transferMetadata.transferId,
      pkg.transferMetadata.policyId,
      pkg.transferMetadata.reason,
      pkg.manifest,
      pkg.artifactIdentities
    );

    let canonicalString = '';
    let packageIntegrityVerified = false;
    try {
      canonicalString = this.serializeCanonicalPayload(packagePayload);
      const recomputedPackageHash = EvidenceHasher.hashObject(packagePayload);
      const recomputedCanonicalHash = `sha256:${EvidenceHasher.sha256(canonicalString)}`;
      const canonicalDigestMatches =
        pkg.canonicalPayloadHash === undefined || pkg.canonicalPayloadHash === recomputedCanonicalHash;
      packageIntegrityVerified = recomputedPackageHash === pkg.packageHash && canonicalDigestMatches;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      findings.push({
        code: 'TRANSFER_INTEGRITY_FAILURE',
        message: `Canonical serialization failed: ${msg}`,
        severity: 'CRITICAL'
      });
    }

    if (!packageIntegrityVerified && !findings.some(f => f.code === 'TRANSFER_INTEGRITY_FAILURE')) {
      findings.push({
        code: 'TRANSFER_INTEGRITY_FAILURE',
        message: 'Cross-organization package hash mismatch',
        severity: 'CRITICAL'
      });
    }

    // 3. Sender Identity Status Check (assertion only; cryptographic binding checked below)
    const organizationIdentityVerified = pkg.senderIdentityAssertion.status === 'ACTIVE';
    if (!organizationIdentityVerified) {
      findings.push({
        code: 'IDENTITY_UNPROVEN',
        message: `Sender organization ${pkg.sourceOrganization} is not in ACTIVE status (${pkg.senderIdentityAssertion.status})`,
        severity: 'CRITICAL'
      });
    }

    // 4. Cryptographic Signature Verification + Signer Trust Evaluation
    const sigEval = this.evaluateSignatureAndTrust(
      pkg,
      canonicalString,
      trustPolicyUsed,
      trustedSigners,
      nowIso
    );
    if (sigEval.finding) {
      findings.push(sigEval.finding);
    }

    // 5. Independent Verification (PATCH-168) — forward explicit trust policy & attestation keys
    const independentResult = IndependentVerificationEngine.verifyEvidencePackage(pkg, {
      trustPolicy: trustPolicyUsed,
      trustedKeys: options?.trustedAttestationKeys || [],
      nowIso
    });
    findings.push(...independentResult.findings);

    // 6. Artifact Hash Preservation
    const artifactIntegrityVerified = independentResult.overallStatus === VerificationStatus.VERIFIED;
    if (!artifactIntegrityVerified) {
      findings.push({
        code: 'ARTIFACT_INTEGRITY_FAILURE',
        message: 'Artifact hash mismatch or verification defect detected during independent verification',
        severity: 'CRITICAL'
      });
    }

    // Expose every distinct CRITICAL finding code without masking
    const independentFailureCodes = Array.from(
      new Set(findings.filter(f => f.severity === 'CRITICAL').map(f => f.code))
    );

    // Overall Status Precedence (intentionally preserved — fail-closed)
    let overallStatus = VerificationStatus.VERIFIED;
    if (findings.some(f => f.severity === 'CRITICAL')) {
      if (findings.some(f => f.code === 'TRANSFER_INTEGRITY_FAILURE')) overallStatus = VerificationStatus.INTEGRITY_FAILURE;
      else if (findings.some(f => f.code === 'SIGNATURE_INVALID')) overallStatus = VerificationStatus.SIGNATURE_INVALID;
      else if (findings.some(f => f.code === 'IDENTITY_UNPROVEN')) overallStatus = VerificationStatus.INVALID;
      else overallStatus = independentResult.overallStatus;
    }

    return {
      reportId: `XORG_REPORT_${crypto.randomBytes(4).toString('hex')}`,
      transferId: pkg.transferMetadata.transferId,
      overallStatus,
      findings,
      independentFailureCodes,
      organizationIdentityVerified,
      packageIntegrityVerified,
      cryptoSignatureVerified: sigEval.cryptoSignatureVerified,
      cryptoSignatureStatus: sigEval.status,
      signerTrustVerified: sigEval.signerTrustVerified,
      senderSignatureVerified: sigEval.senderSignatureVerified,
      productionQualified: sigEval.productionQualified,
      trustPolicyUsed,
      trustAuthorityStatus: sigEval.trustAuthorityStatus,
      artifactIntegrityVerified,
      independentVerificationStatus: independentResult.overallStatus,
      timestamp: nowIso,
      verifierVersion: '2.0.0'
    };
  }

  private static evaluateSignatureAndTrust(
    pkg: CrossOrganizationEvidencePackage,
    canonicalString: string,
    trustPolicy: CrossOrganizationTrustPolicy,
    trustedSigners: readonly TrustedOrganizationSigner[],
    nowIso: string
  ): {
    status: CrossOrganizationSignatureStatus;
    cryptoSignatureVerified: boolean;
    signerTrustVerified: boolean;
    senderSignatureVerified: boolean;
    productionQualified: boolean;
    trustAuthorityStatus: CrossOrganizationTrustAuthorityStatus;
    finding?: VerificationFinding;
  } {
    const sig = pkg.packageSignature;

    // Missing or explicitly unsigned
    if (!sig || sig === 'UNSIGNED_NO_PKI_AUTHORITY') {
      return {
        status: 'MISSING_SIGNATURE',
        cryptoSignatureVerified: false,
        signerTrustVerified: false,
        senderSignatureVerified: false,
        productionQualified: false,
        trustAuthorityStatus:
          trustPolicy === 'TEST_ONLY' && trustedSigners.length > 0
            ? 'TEST_ONLY_AUTHORITY'
            : 'PRODUCTION_AUTHORITY_UNAVAILABLE',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: 'Sender package is missing a digital signature (UNSIGNED_NO_PKI_AUTHORITY).',
          severity: 'CRITICAL'
        }
      };
    }

    // Legacy mock prefixes or malformed hex signatures
    if (sig.startsWith('SIG_ORG_') || !HEX_SIGNATURE_REGEX.test(sig) || sig.length < 128) {
      return {
        status: 'MALFORMED_SIGNATURE',
        cryptoSignatureVerified: false,
        signerTrustVerified: false,
        senderSignatureVerified: false,
        productionQualified: false,
        trustAuthorityStatus:
          trustPolicy === 'TEST_ONLY' && trustedSigners.length > 0
            ? 'TEST_ONLY_AUTHORITY'
            : 'PRODUCTION_AUTHORITY_UNAVAILABLE',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: sig.startsWith('SIG_ORG_')
            ? 'Mock SIG_ORG prefix signature rejected.'
            : 'Signature format is malformed or truncated (expected hex-encoded ED25519/ECDSA-P256 signature).',
          severity: 'CRITICAL'
        }
      };
    }

    // Algorithm & key metadata checks
    if (!pkg.signatureAlgorithm || !SUPPORTED_ASYMMETRIC_ALGS.has(pkg.signatureAlgorithm)) {
      return {
        status: 'UNSUPPORTED_ALGORITHM',
        cryptoSignatureVerified: false,
        signerTrustVerified: false,
        senderSignatureVerified: false,
        productionQualified: false,
        trustAuthorityStatus:
          trustPolicy === 'TEST_ONLY' && trustedSigners.length > 0
            ? 'TEST_ONLY_AUTHORITY'
            : 'PRODUCTION_AUTHORITY_UNAVAILABLE',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: `Unsupported or missing asymmetric signature algorithm: ${String(pkg.signatureAlgorithm)}.`,
          severity: 'CRITICAL'
        }
      };
    }

    if (!pkg.signingKeyId) {
      return {
        status: 'MALFORMED_SIGNATURE',
        cryptoSignatureVerified: false,
        signerTrustVerified: false,
        senderSignatureVerified: false,
        productionQualified: false,
        trustAuthorityStatus:
          trustPolicy === 'TEST_ONLY' && trustedSigners.length > 0
            ? 'TEST_ONLY_AUTHORITY'
            : 'PRODUCTION_AUTHORITY_UNAVAILABLE',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: 'Signed package is missing required signingKeyId metadata.',
          severity: 'CRITICAL'
        }
      };
    }

    // Resolve signer in explicit trust store (fail closed on any registry inconsistency)
    const seenKeys = new Set<string>();
    for (const s of trustedSigners) {
      if (seenKeys.has(s.keyId)) {
        return {
          status: 'UNKNOWN_SIGNER',
          cryptoSignatureVerified: false,
          signerTrustVerified: false,
          senderSignatureVerified: false,
          productionQualified: false,
          trustAuthorityStatus:
            trustPolicy === 'TEST_ONLY' ? 'TEST_ONLY_AUTHORITY' : 'PRODUCTION_AUTHORITY_UNAVAILABLE',
          finding: {
            code: 'SIGNATURE_INVALID',
            message: `Trust registry inconsistency detected: duplicate entries for key '${s.keyId}'.`,
            severity: 'CRITICAL'
          }
        };
      }
      seenKeys.add(s.keyId);
    }

    const signer = trustedSigners.find(
      s => s.keyId === pkg.signingKeyId && s.organizationId === pkg.sourceOrganization
    );

    if (!signer) {
      const noProdAuthority = trustPolicy === 'PRODUCTION' && trustedSigners.length === 0;
      return {
        status: noProdAuthority ? 'PRODUCTION_AUTHORITY_UNAVAILABLE' : 'UNKNOWN_SIGNER',
        cryptoSignatureVerified: false,
        signerTrustVerified: false,
        senderSignatureVerified: false,
        productionQualified: false,
        trustAuthorityStatus: noProdAuthority
          ? 'PRODUCTION_AUTHORITY_UNAVAILABLE'
          : trustPolicy === 'TEST_ONLY'
            ? 'TEST_ONLY_AUTHORITY'
            : 'PRODUCTION_AUTHORITY_UNAVAILABLE',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: noProdAuthority
            ? 'Production PKI trust authority is unavailable; cannot verify sender signature.'
            : `Signer key '${pkg.signingKeyId}' is not trusted for organization '${pkg.sourceOrganization}'.`,
          severity: 'CRITICAL'
        }
      };
    }

    // Algorithm consistency between signer key record and package header
    if (signer.algorithm !== pkg.signatureAlgorithm) {
      return {
        status: 'UNSUPPORTED_ALGORITHM',
        cryptoSignatureVerified: false,
        signerTrustVerified: false,
        senderSignatureVerified: false,
        productionQualified: false,
        trustAuthorityStatus: signer.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: `Algorithm mismatch between package (${pkg.signatureAlgorithm}) and trusted key (${signer.algorithm}).`,
          severity: 'CRITICAL'
        }
      };
    }

    // Signer revocation / expiry check (fail closed on malformed timestamps)
    const expMs = signer.expiresAt !== undefined ? Date.parse(signer.expiresAt) : Infinity;
    const nowMs = Date.parse(nowIso);
    const expiredByDate = !Number.isFinite(nowMs) || (signer.expiresAt !== undefined && (!Number.isFinite(expMs) || expMs <= nowMs));
    if (signer.status !== 'ACTIVE' || expiredByDate) {
      return {
        status: 'EXPIRED_OR_REVOKED_SIGNER',
        cryptoSignatureVerified: false,
        signerTrustVerified: false,
        senderSignatureVerified: false,
        productionQualified: false,
        trustAuthorityStatus: signer.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: `Trusted signer key '${signer.keyId}' is ${expiredByDate ? 'EXPIRED' : signer.status}.`,
          severity: 'CRITICAL'
        }
      };
    }

    // Perform real asymmetric cryptographic signature verification over canonical serialized payload
    const verifyResult = canonicalString
      ? AttestationSigner.verifySignature(
          canonicalString,
          sig,
          pkg.signingKeyId,
          pkg.signatureAlgorithm,
          { [signer.keyId]: signer.publicKeyPem }
        )
      : false;

    if (verifyResult !== true) {
      return {
        status: 'INVALID_SIGNATURE',
        cryptoSignatureVerified: false,
        signerTrustVerified: false,
        senderSignatureVerified: false,
        productionQualified: false,
        trustAuthorityStatus: signer.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: 'Cryptographic asymmetric signature verification failed against canonical payload.',
          severity: 'CRITICAL'
        }
      };
    }

    // Cryptographic signature is valid. Now enforce trust tier vs policy separation.
    if (trustPolicy === 'PRODUCTION' && signer.trustTier !== 'PRODUCTION_PKI') {
      return {
        status: 'PRODUCTION_AUTHORITY_UNAVAILABLE',
        cryptoSignatureVerified: true,
        signerTrustVerified: false,
        senderSignatureVerified: false,
        productionQualified: false,
        trustAuthorityStatus: 'PRODUCTION_AUTHORITY_UNAVAILABLE',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: 'Signature is cryptographically valid under TEST_ONLY key, but PRODUCTION policy requires a PRODUCTION_PKI trust authority.',
          severity: 'CRITICAL'
        }
      };
    }

    if (signer.trustTier === 'PRODUCTION_PKI') {
      return {
        status: 'VALID_CRYPTO_PRODUCTION',
        cryptoSignatureVerified: true,
        signerTrustVerified: true,
        senderSignatureVerified: true,
        productionQualified: true,
        trustAuthorityStatus: 'VERIFIED_PRODUCTION_PKI'
      };
    }

    return {
      status: 'VALID_CRYPTO_TEST_ONLY',
      cryptoSignatureVerified: true,
      signerTrustVerified: true,
      senderSignatureVerified: true,
      productionQualified: false,
      trustAuthorityStatus: 'TEST_ONLY_AUTHORITY'
    };
  }

  /**
   * Helper to create an organization identity descriptor.
   */
  public static createOrganization(
    id: string,
    name: string,
    type: OrganizationType
  ): OrganizationIdentity {
    return {
      organizationId: id,
      organizationName: name,
      organizationType: type,
      identityVersion: '1.0.0',
      publicKeyReferences: [`PUB_KEY_${id}`],
      attestationReferences: [],
      status: 'ACTIVE',
      createdAt: new Date().toISOString()
    };
  }
}
