/**
 * SECP Industrial OS v2 — Forensic Engineering Network
 * PATCH-168: Independent Verification Engine
 *
 * Strictly separates:
 * 1) Content integrity (SHA-256 recomputation over canonical payloads/chains)
 * 2) Asymmetric cryptographic signature verification (ED25519 / ECDSA-P256-SHA256)
 * 3) Signer trust validation (registry lookup, status, expiry, subject scope, replay binding)
 * 4) Production authority qualification (fails closed when PRODUCTION_PKI is unavailable)
 */

import * as crypto from 'crypto';
import {
  AttestationSignatureDetail,
  EvidencePackage,
  IndependentVerificationResult,
  PortalAttestationSignatureStatus,
  PortalTrustAuthorityStatus,
  PortalTrustedKey,
  PortalTrustPolicy,
  PortalVerificationOptions,
  VerificationFinding,
  VerificationStatus as Status,
  VerificationStatus
} from './types';
import { EvidenceHasher } from '../../evidence/ledger/EvidenceHasher';
import { AttestationCanonicalizer } from '../../attestation/AttestationCanonicalizer';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { ChainOfCustodyService } from '../../custody/ChainOfCustodyService';
import { CanonicalSerializer } from '../../serialization/CanonicalSerializer';

const HEX_SIG_REGEX = /^[0-9a-f]+$/i;
const SUPPORTED_ASYMMETRIC_ALGS = new Set(['ED25519', 'ECDSA-P256-SHA256']);

export class IndependentVerificationEngine {
  private static readonly VERSION = '2.0.0';

  /**
   * Main entry point for independent verification of an Evidence Package.
   * Defaults to strict PRODUCTION policy (fails closed when PRODUCTION_PKI is unavailable).
   */
  public static verifyEvidencePackage(
    evidencePackage: EvidencePackage,
    options?: PortalVerificationOptions
  ): IndependentVerificationResult {
    const findings: VerificationFinding[] = [];
    const verificationId = crypto.randomUUID();
    const nowIso = options?.nowIso || new Date().toISOString();
    const trustPolicyUsed: PortalTrustPolicy = options?.trustPolicy || 'PRODUCTION';
    const trustedKeys: readonly PortalTrustedKey[] = options?.trustedKeys || [];

    // 1. Schema & Completeness Check
    this.checkCompleteness(evidencePackage, findings);

    // 2. Cryptographic Integrity (Recompute Hashes)
    const integrityResult = this.verifyIntegrity(evidencePackage, findings);

    // 3. Asymmetric Signature & Attestation Verification (NO length-only shortcut)
    const attestationResult = this.verifyAttestations(
      evidencePackage,
      findings,
      trustPolicyUsed,
      trustedKeys,
      nowIso
    );

    // 4. Chain-of-Custody Verification
    const custodyResult = this.verifyChainOfCustody(evidencePackage, findings);

    // 5. Provenance & Dependency Verification
    const provenanceResult = this.verifyProvenance(evidencePackage, findings);

    // 6. Certificate Verification
    const certificateResult = this.verifyCertificate(evidencePackage, findings);

    // 7. Final Verdict Computation
    const overallStatus = this.computeVerdict(findings);

    const trustAuthorityStatus: PortalTrustAuthorityStatus =
      evidencePackage.attestations.length === 0
        ? (trustPolicyUsed === 'TEST_ONLY' && trustedKeys.length > 0 ? 'TEST_ONLY_AUTHORITY' : 'PRODUCTION_AUTHORITY_UNAVAILABLE')
        : attestationResult.details.every(d => d.trustAuthorityStatus === 'VERIFIED_PRODUCTION_PKI')
          ? 'VERIFIED_PRODUCTION_PKI'
          : attestationResult.details.every(d => d.trustAuthorityStatus === 'TEST_ONLY_AUTHORITY')
            ? 'TEST_ONLY_AUTHORITY'
            : 'PRODUCTION_AUTHORITY_UNAVAILABLE';

    const result: IndependentVerificationResult = {
      verificationId,
      packageId: evidencePackage.packageId,
      overallStatus,
      verifiedArtifacts: evidencePackage.artifactIdentities,
      findings,
      cryptographicChecks: {
        hashesMatch: integrityResult.hashesMatch,
        signaturesValid: attestationResult.signaturesValid,
        attestationsVerified: attestationResult.attestationsVerified,
        signerTrustVerified: attestationResult.signerTrustVerified,
        productionQualified: attestationResult.productionQualified
      },
      attestationSignatureDetails: attestationResult.details,
      trustPolicyUsed,
      trustAuthorityStatus,
      productionQualified: attestationResult.productionQualified && overallStatus === Status.VERIFIED,
      provenanceChecks: {
        lineageIntact: provenanceResult.lineageIntact,
        dependenciesResolved: provenanceResult.dependenciesResolved
      },
      chainOfCustodyChecks: {
        chainIntact: custodyResult.chainIntact,
        transitionsValid: custodyResult.transitionsValid
      },
      certificateChecks: {
        certificateAuthentic: certificateResult.certificateAuthentic,
        criteriaMet: certificateResult.criteriaMet
      },
      timestamp: nowIso,
      verifierVersion: this.VERSION,
      reportHash: ''
    };

    (result as { reportHash: string }).reportHash = this.computeReportHash(result);
    return result;
  }

  private static checkCompleteness(pkg: EvidencePackage, findings: VerificationFinding[]) {
    if (!pkg.packageId) findings.push({ code: 'SCHEMA_INVALID', message: 'Missing packageId', severity: 'CRITICAL' });
    if (!pkg.manifest) findings.push({ code: 'SCHEMA_INVALID', message: 'Missing manifest', severity: 'CRITICAL' });
    if (pkg.evidenceRecords.length === 0 && !pkg.certificate) {
      findings.push({ code: 'INCOMPLETE', message: 'Package contains no evidence or certificate', severity: 'WARNING' });
    }
  }

  private static verifyIntegrity(pkg: EvidencePackage, findings: VerificationFinding[]) {
    let hashesMatch = true;

    pkg.evidenceRecords.forEach(record => {
      const recomputedPayloadHash = EvidenceHasher.hashObject(record.payload);
      if (record.payloadHash !== recomputedPayloadHash) {
        hashesMatch = false;
        findings.push({
          code: 'TAMPERED',
          message: `Payload hash mismatch in evidence ${record.evidenceId}`,
          severity: 'CRITICAL',
          targetId: record.evidenceId
        });
      }
    });

    let prevEntryHash = 'GENESIS';
    [...pkg.ledgerEntries].sort((a, b) => a.sequenceNumber - b.sequenceNumber).forEach(entry => {
      const recomputedRecordHash = EvidenceHasher.hashCanonicalRecord(entry.record as any);
      if (entry.canonicalRecordHash !== recomputedRecordHash) {
        hashesMatch = false;
        findings.push({
          code: 'INTEGRITY_FAILURE',
          message: `Ledger entry ${entry.sequenceNumber} references a record that doesn't match its committed hash`,
          severity: 'CRITICAL',
          targetId: entry.entryId
        });
      }

      if (entry.previousEntryHash !== prevEntryHash) {
        hashesMatch = false;
        findings.push({
          code: 'INTEGRITY_FAILURE',
          message: `Ledger chain broken at entry ${entry.sequenceNumber}: Previous hash mismatch`,
          severity: 'CRITICAL',
          targetId: entry.entryId
        });
      }

      const recomputedEntryHash = EvidenceHasher.hashLedgerEntry(
        entry.sequenceNumber,
        entry.evidenceId,
        entry.canonicalRecordHash,
        entry.previousEntryHash
      );

      if (entry.entryHash !== recomputedEntryHash) {
        hashesMatch = false;
        findings.push({
          code: 'INTEGRITY_FAILURE',
          message: `Ledger entry hash mismatch at ${entry.sequenceNumber}`,
          severity: 'CRITICAL',
          targetId: entry.entryId
        });
      }
      prevEntryHash = entry.entryHash;
    });

    return { hashesMatch };
  }

  private static verifyAttestations(
    pkg: EvidencePackage,
    findings: VerificationFinding[],
    trustPolicy: PortalTrustPolicy,
    trustedKeys: readonly PortalTrustedKey[],
    nowIso: string
  ) {
    let signaturesValid = true;
    let attestationsVerified = true;
    let signerTrustVerified = pkg.attestations.length > 0;
    let productionQualified = pkg.attestations.length > 0;
    const details: AttestationSignatureDetail[] = [];

    const ledgerEntryHashes = new Set(pkg.ledgerEntries.map(e => e.entryHash));

    pkg.attestations.forEach(attestation => {
      // 1. Recompute canonical payload hash (binds signature strictly to immutable fields)
      const payload = {
        attestationId: attestation.attestationId,
        subjectId: attestation.subjectId,
        subjectType: attestation.subjectType,
        artifactHash: attestation.artifactHash,
        evidenceHash: attestation.evidenceHash,
        provenanceHash: attestation.provenanceHash,
        executionId: attestation.executionId,
        engineeringIdentity: attestation.engineeringIdentity,
        solverIdentity: attestation.solverIdentity,
        solverVersion: attestation.solverVersion,
        inputHash: attestation.inputHash,
        outputHash: attestation.outputHash,
        verificationHash: attestation.verificationHash,
        policyHash: attestation.policyHash,
        createdAt: attestation.createdAt,
        attestationVersion: attestation.attestationVersion,
        algorithm: attestation.algorithm
      };
      const recomputedHash = AttestationCanonicalizer.hashObject(payload);

      if (attestation.canonicalPayloadHash !== recomputedHash) {
        attestationsVerified = false;
        findings.push({
          code: 'TAMPERED',
          message: `Attestation ${attestation.attestationId} payload hash mismatch`,
          severity: 'CRITICAL',
          targetId: attestation.attestationId
        });
      }

      // 2. Bind attestation to the package's ledger/object (prevents replay across evidence objects)
      const evidenceBindingBroken =
        pkg.ledgerEntries.length > 0 &&
        Boolean(attestation.evidenceHash) &&
        !ledgerEntryHashes.has(attestation.evidenceHash);
      const subjectBindingBroken =
        Boolean(pkg.manifest?.rootArtifactId) &&
        Boolean(attestation.subjectId) &&
        attestation.subjectId !== pkg.manifest.rootArtifactId;

      if (evidenceBindingBroken || subjectBindingBroken) {
        attestationsVerified = false;
        signaturesValid = false;
        signerTrustVerified = false;
        productionQualified = false;
        details.push({
          attestationId: attestation.attestationId,
          status: 'REPLAY_OBJECT_MISMATCH',
          cryptoSignatureVerified: false,
          signerTrustVerified: false,
          productionQualified: false,
          trustAuthorityStatus:
            trustPolicy === 'TEST_ONLY' && trustedKeys.length > 0
              ? 'TEST_ONLY_AUTHORITY'
              : 'PRODUCTION_AUTHORITY_UNAVAILABLE',
          signingKeyId: attestation.signingKeyId,
          algorithm: attestation.algorithm
        });
        findings.push({
          code: 'SIGNATURE_INVALID',
          message: `Attestation ${attestation.attestationId} does not match package subject/evidence binding (replay rejected).`,
          severity: 'CRITICAL',
          targetId: attestation.attestationId
        });
        return;
      }

      // 3. Real asymmetric signature verification + explicit trust policy enforcement
      const sigEval = this.evaluateAttestationSignature(
        attestation,
        recomputedHash,
        trustPolicy,
        trustedKeys,
        nowIso
      );

      details.push({
        attestationId: attestation.attestationId,
        status: sigEval.status,
        cryptoSignatureVerified: sigEval.cryptoVerified,
        signerTrustVerified: sigEval.signerTrusted,
        productionQualified: sigEval.productionQualified,
        trustAuthorityStatus: sigEval.trustAuthorityStatus,
        signingKeyId: attestation.signingKeyId,
        algorithm: attestation.algorithm
      });

      if (!sigEval.cryptoVerified || !sigEval.signerTrusted) {
        signaturesValid = false;
        signerTrustVerified = false;
      }
      if (!sigEval.productionQualified) {
        productionQualified = false;
      }
      if (sigEval.finding) {
        findings.push(sigEval.finding);
      }
    });

    if (pkg.attestations.length === 0) {
      signerTrustVerified = false;
      productionQualified = false;
    }

    return { signaturesValid, attestationsVerified, signerTrustVerified, productionQualified, details };
  }

  private static evaluateAttestationSignature(
    attestation: EvidencePackage['attestations'][number],
    recomputedCanonicalHash: string,
    trustPolicy: PortalTrustPolicy,
    trustedKeys: readonly PortalTrustedKey[],
    nowIso: string
  ): {
    status: PortalAttestationSignatureStatus;
    cryptoVerified: boolean;
    signerTrusted: boolean;
    productionQualified: boolean;
    trustAuthorityStatus: PortalTrustAuthorityStatus;
    finding?: VerificationFinding;
  } {
    const sig = attestation.signature;
    const defaultAuthorityStatus: PortalTrustAuthorityStatus =
      trustPolicy === 'TEST_ONLY' && trustedKeys.length > 0
        ? 'TEST_ONLY_AUTHORITY'
        : 'PRODUCTION_AUTHORITY_UNAVAILABLE';

    if (!sig || sig === 'UNSIGNED_NO_PKI_AUTHORITY') {
      return {
        status: 'MISSING_SIGNATURE',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        finding: {
          code: 'SIGNATURE_INVALID',
          message: `Attestation ${attestation.attestationId} is unsigned.`,
          severity: 'CRITICAL',
          targetId: attestation.attestationId
        }
      };
    }

    if (sig.startsWith('SIG_') || !HEX_SIG_REGEX.test(sig) || sig.length < 128) {
      return {
        status: 'MALFORMED_SIGNATURE',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        finding: {
          code: 'SIGNATURE_INVALID',
          message: `Attestation ${attestation.attestationId} signature is malformed or uses a rejected mock prefix.`,
          severity: 'CRITICAL',
          targetId: attestation.attestationId
        }
      };
    }

    if (!attestation.algorithm || !SUPPORTED_ASYMMETRIC_ALGS.has(attestation.algorithm)) {
      return {
        status: 'UNSUPPORTED_ALGORITHM',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        finding: {
          code: 'SIGNATURE_INVALID',
          message: `Attestation ${attestation.attestationId} uses unsupported or non-asymmetric algorithm '${String(attestation.algorithm)}'.`,
          severity: 'CRITICAL',
          targetId: attestation.attestationId
        }
      };
    }

    if (!attestation.signingKeyId) {
      return {
        status: 'MALFORMED_SIGNATURE',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        finding: {
          code: 'SIGNATURE_INVALID',
          message: `Attestation ${attestation.attestationId} is missing signingKeyId.`,
          severity: 'CRITICAL',
          targetId: attestation.attestationId
        }
      };
    }

    const seenKeyIds = new Set<string>();
    for (const k of trustedKeys) {
      if (seenKeyIds.has(k.keyId)) {
        return {
          status: 'UNKNOWN_SIGNER',
          cryptoVerified: false,
          signerTrusted: false,
          productionQualified: false,
          trustAuthorityStatus: defaultAuthorityStatus,
          finding: {
            code: 'SIGNATURE_INVALID',
            message: `Trust registry inconsistency detected: duplicate entries for key '${k.keyId}'.`,
            severity: 'CRITICAL',
            targetId: attestation.attestationId
          }
        };
      }
      seenKeyIds.add(k.keyId);
    }

    const trustedKey = trustedKeys.find(k => k.keyId === attestation.signingKeyId);
    if (!trustedKey) {
      const noProdAuth = trustPolicy === 'PRODUCTION' && trustedKeys.length === 0;
      return {
        status: noProdAuth ? 'PRODUCTION_AUTHORITY_UNAVAILABLE' : 'UNKNOWN_SIGNER',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: noProdAuth ? 'PRODUCTION_AUTHORITY_UNAVAILABLE' : defaultAuthorityStatus,
        finding: {
          code: 'SIGNATURE_INVALID',
          message: noProdAuth
            ? `Production PKI authority unavailable to verify attestation ${attestation.attestationId}.`
            : `Attestation signer key '${attestation.signingKeyId}' is not in the trusted key store.`,
          severity: 'CRITICAL',
          targetId: attestation.attestationId
        }
      };
    }

    if (trustedKey.algorithm !== attestation.algorithm) {
      return {
        status: 'UNSUPPORTED_ALGORITHM',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: `Algorithm mismatch between attestation (${attestation.algorithm}) and key (${trustedKey.algorithm}).`,
          severity: 'CRITICAL',
          targetId: attestation.attestationId
        }
      };
    }

    const expMs = trustedKey.expiresAt !== undefined ? Date.parse(trustedKey.expiresAt) : Infinity;
    const nowMs = Date.parse(nowIso);
    const expired = !Number.isFinite(nowMs) || (trustedKey.expiresAt !== undefined && (!Number.isFinite(expMs) || expMs <= nowMs));
    if (trustedKey.status !== 'ACTIVE' || expired) {
      return {
        status: 'EXPIRED_OR_REVOKED_SIGNER',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: `Attestation signer key '${trustedKey.keyId}' is ${expired ? 'EXPIRED' : trustedKey.status}.`,
          severity: 'CRITICAL',
          targetId: attestation.attestationId
        }
      };
    }

    if (
      trustedKey.subjectScope !== undefined &&
      (trustedKey.subjectScope.trim() === '' ||
        trustedKey.subjectScope.trim() === '*' ||
        !attestation.subjectId ||
        trustedKey.subjectScope !== attestation.subjectId)
    ) {
      return {
        status: 'SUBJECT_SCOPE_MISMATCH',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: `Signer key '${trustedKey.keyId}' is not authorized for subject '${attestation.subjectId}'.`,
          severity: 'CRITICAL',
          targetId: attestation.attestationId
        }
      };
    }

    // Real asymmetric verification against recomputed canonical payload hash
    const verified = AttestationSigner.verifySignature(
      recomputedCanonicalHash,
      sig,
      attestation.signingKeyId,
      attestation.algorithm,
      { [trustedKey.keyId]: trustedKey.publicKeyPem }
    );

    if (verified !== true) {
      return {
        status: 'INVALID_SIGNATURE',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: `Cryptographic asymmetric verification failed for attestation ${attestation.attestationId}.`,
          severity: 'CRITICAL',
          targetId: attestation.attestationId
        }
      };
    }

    // Separate crypto validity from trust tier policy
    if (trustPolicy === 'PRODUCTION' && trustedKey.trustTier !== 'PRODUCTION_PKI') {
      return {
        status: 'PRODUCTION_AUTHORITY_UNAVAILABLE',
        cryptoVerified: true,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: 'PRODUCTION_AUTHORITY_UNAVAILABLE',
        finding: {
          code: 'SIGNATURE_INVALID',
          message: `Attestation ${attestation.attestationId} is cryptographically valid under TEST_ONLY key, but PRODUCTION policy requires PRODUCTION_PKI.`,
          severity: 'CRITICAL',
          targetId: attestation.attestationId
        }
      };
    }

    if (trustedKey.trustTier === 'PRODUCTION_PKI') {
      return {
        status: 'VALID_CRYPTO_PRODUCTION',
        cryptoVerified: true,
        signerTrusted: true,
        productionQualified: true,
        trustAuthorityStatus: 'VERIFIED_PRODUCTION_PKI'
      };
    }

    return {
      status: 'VALID_CRYPTO_TEST_ONLY',
      cryptoVerified: true,
      signerTrusted: true,
      productionQualified: false,
      trustAuthorityStatus: 'TEST_ONLY_AUTHORITY'
    };
  }

  private static verifyChainOfCustody(pkg: EvidencePackage, findings: VerificationFinding[]) {
    let chainIntact = true;
    let transitionsValid = true;

    pkg.custodyRecords.forEach(record => {
      let prevHash = 'GENESIS';
      record.events.forEach((event, idx) => {
        if (event.previousCustodyHash !== prevHash) {
          chainIntact = false;
          findings.push({
            code: 'CHAIN_OF_CUSTODY_BROKEN',
            message: `Broken chain in custody record ${record.custodyId} at event ${idx}`,
            severity: 'CRITICAL',
            targetId: record.custodyId
          });
        }

        const recomputedEventHash = ChainOfCustodyService.computeEventHash(event as any);
        if (event.custodyHash !== recomputedEventHash) {
          transitionsValid = false;
          findings.push({
            code: 'TAMPERED',
            message: `Custody event hash mismatch in record ${record.custodyId} at event ${idx}`,
            severity: 'CRITICAL',
            targetId: event.eventId
          });
        }
        prevHash = event.custodyHash;
      });
    });

    return { chainIntact, transitionsValid };
  }

  private static verifyProvenance(pkg: EvidencePackage, findings: VerificationFinding[]) {
    let lineageIntact = true;
    let dependenciesResolved = true;

    const nodeMap = new Map(pkg.provenanceNodes.map(n => [n.id, n]));

    pkg.evidenceRecords.forEach(record => {
      if (!nodeMap.has(record.engineeringObjectId)) {
        lineageIntact = false;
        findings.push({
          code: 'PROVENANCE_BROKEN',
          message: `Evidence ${record.evidenceId} refers to artifact ${record.engineeringObjectId} which is missing from provenance graph`,
          severity: 'CRITICAL',
          targetId: record.evidenceId
        });
      }
    });

    pkg.provenanceEdges.forEach(edge => {
      if (!nodeMap.has(edge.fromNodeId) || !nodeMap.has(edge.toNodeId)) {
        lineageIntact = false;
        findings.push({
          code: 'PROVENANCE_BROKEN',
          message: `Edge ${edge.id} references non-existent node`,
          severity: 'CRITICAL',
          targetId: edge.id
        });
      }
    });

    pkg.evidenceRecords.forEach(record => {
      const deps = record.dependencyEvidence || [];
      deps.forEach(depId => {
        const found = pkg.evidenceRecords.some(r => r.evidenceId === depId);
        if (!found) {
          dependenciesResolved = false;
          findings.push({
            code: 'DEPENDENCY_MISMATCH',
            message: `Evidence ${record.evidenceId} depends on missing evidence ${depId}`,
            severity: 'WARNING',
            targetId: record.evidenceId
          });
        }
      });
    });

    return { lineageIntact, dependenciesResolved };
  }

  private static verifyCertificate(pkg: EvidencePackage, findings: VerificationFinding[]) {
    let certificateAuthentic = true;
    let criteriaMet = true;

    if (pkg.certificate) {
      const cert = pkg.certificate as any;
      const payload = {
        certificateId: cert.certificateId || cert.certificateMetadata?.certificateId,
        resultId: cert.resultId || cert.resultIdentity?.resultId,
        subjectId: cert.subjectId || cert.resultIdentity?.subjectId,
        engineeringIdentity: cert.engineeringIdentity || cert.executionInformation?.engineeringIdentity,
        resultHash: cert.resultHash || cert.hashes?.resultHash,
        issuedAt: cert.issuedAt || cert.certificateMetadata?.issuedAt,
        certificateVersion: cert.certificateVersion || cert.certificateMetadata?.certificateVersion
      };
      const recomputedCertHash = EvidenceHasher.hashObject(payload);
      const storedHash = cert.canonicalPayloadHash || cert.hashes?.canonicalPayloadHash;

      if (storedHash && storedHash !== recomputedCertHash) {
        certificateAuthentic = false;
        findings.push({
          code: 'TAMPERED',
          message: `Certificate ${payload.certificateId} payload mismatch`,
          severity: 'CRITICAL',
          targetId: payload.certificateId
        });
      }

      const evidenceId = cert.evidenceId || cert.verificationEvidence?.evidenceId;
      if (evidenceId) {
        const found = pkg.evidenceRecords.some(r => r.evidenceId === evidenceId);
        if (!found) {
          criteriaMet = false;
          findings.push({
            code: 'INCOMPLETE',
            message: `Certificate references evidence ${evidenceId} which is missing from package`,
            severity: 'CRITICAL'
          });
        }
      }
    }

    return { certificateAuthentic, criteriaMet };
  }

  private static computeVerdict(findings: VerificationFinding[]): VerificationStatus {
    if (findings.some(f => f.severity === 'CRITICAL')) {
      if (findings.some(f => f.code === 'CHAIN_OF_CUSTODY_BROKEN')) return Status.CHAIN_OF_CUSTODY_BROKEN;
      if (findings.some(f => f.code === 'PROVENANCE_BROKEN')) return Status.PROVENANCE_BROKEN;
      if (findings.some(f => f.code === 'SIGNATURE_INVALID')) return Status.SIGNATURE_INVALID;
      if (findings.some(f => f.code === 'INTEGRITY_FAILURE')) return Status.INTEGRITY_FAILURE;
      if (findings.some(f => f.code === 'TAMPERED')) return Status.TAMPERED;
      if (findings.some(f => f.code === 'INCOMPLETE')) return Status.INCOMPLETE;
      return Status.FAILED;
    }
    if (findings.some(f => f.severity === 'WARNING')) return Status.UNPROVEN;
    return Status.VERIFIED;
  }

  private static computeReportHash(result: IndependentVerificationResult): string {
    const serialized = CanonicalSerializer.serialize(result);
    return crypto.createHash('sha256').update(serialized.canonicalString).digest('hex');
  }
}
