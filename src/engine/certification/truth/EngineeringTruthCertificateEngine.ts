/**
 * SECP Industrial OS v2 — Forensic Engineering Network
 * Engineering Truth Certificate Engine
 * 
 * Authoritative production certificate issuer bound deterministically
 * to canonical CAD revisions, geometry, and a real cryptographic Merkle tree of evidence.
 */

import * as crypto from 'crypto';
import { 
  EngineeringTruthCertificate, 
  TruthVerdict, 
  CertificationScope,
  VerificationSummary,
  EvidenceLeafRecord 
} from './types';
import { CertificateCanonicalizer } from './CertificateCanonicalizer';
import { CertificateCompletenessChecker } from './CertificateCompletenessChecker';
import { EvidenceMerkleTree } from './EvidenceMerkleTree';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { SigningKeyPair } from '../../attestation/types';
import { EngineeringEvidenceRecord } from '../../evidence/ledger/types';
import { VerificationStatus } from '../../verification/portal/types';
import { validateCanonicalAuthorityPort } from '../../trust/CanonicalAuthorityBrand';
import {
  evaluateCanonicalTrustConsumption,
  isNonPassingEvidenceStatus
} from '../../trust/CanonicalTrustConsumptionContract';

export class EngineeringTruthCertificateEngine {
  private static readonly VERSION = "2.0.0-PROD";

  /**
   * Issues a new Engineering Truth Certificate bound to canonical state and Merkle evidence roots.
   */
  public static issue(params: {
    engineeringObjectId: string;
    engineeringObjectType: string;
    projectId: string;
    revisionId: string;
    cadRevisionHash?: string;
    canonicalGeometryHash?: string;
    artifactHash: string;
    evidenceRecords: (EngineeringEvidenceRecord | EvidenceLeafRecord | any)[];
    verificationSummaries: VerificationSummary[];
    scope: CertificationScope[];
    issuer: string;
    executionIdentity?: string;
    keyPair?: SigningKeyPair;
    trustAuthority?: unknown;
    requireProductionAuthority?: boolean;
  }): EngineeringTruthCertificate {
    
    const cadRevision = params.cadRevisionHash || params.artifactHash;
    const geometryHash = params.canonicalGeometryHash || params.artifactHash;
    const executionId = params.executionIdentity || `EXEC_${params.projectId}_${params.revisionId}`;

    // Canonical trust authority validation (reject spoofed authorities)
    let authStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY' = 'UNAVAILABLE';
    let authorityRejected = false;
    let authorityProductionAuthoritative = false;
    if (params.trustAuthority !== undefined) {
      const portCheck = validateCanonicalAuthorityPort(params.trustAuthority);
      if (!portCheck.valid) {
        authorityRejected = true;
      } else {
        authStatus = portCheck.backendStatus;
        authorityProductionAuthoritative = portCheck.isProductionAuthoritative;
      }
    }

    // 1. Transform raw evidence records into standardized EvidenceLeafRecords (never default missing status to VERIFIED)
    const leaves: EvidenceLeafRecord[] = (params.evidenceRecords || []).map((rec, index) => {
      const leaf: EvidenceLeafRecord = {
        entityId: rec.entityId || rec.engineeringObjectId || params.engineeringObjectId,
        partId: rec.partId || params.engineeringObjectId,
        revisionId: rec.revisionId || rec.objectRevision || params.revisionId,
        cadRevisionHash: rec.cadRevisionHash || cadRevision,
        canonicalGeometryHash: rec.canonicalGeometryHash || geometryHash,
        artifactKind: rec.artifactKind || rec.evidenceType || 'GENERIC_EVIDENCE',
        artifactContentHash: rec.artifactContentHash || rec.payloadHash || rec.resultHash || params.artifactHash,
        evidenceType: rec.evidenceType || 'UNKNOWN',
        authorityIdentity: rec.authorityIdentity || rec.producerIdentity || params.issuer,
        sourceIdentity: rec.sourceIdentity || rec.sourceSystem || 'SECP_CANONICAL_KERNEL',
        executionIdentity: rec.executionIdentity || rec.eventId || `${executionId}_LEAF_${index}`,
        createdAt: rec.createdAt || rec.timestamp,
        payload: rec.payload || {},
        status: rec.verificationStatus || rec.status || 'UNPROVEN'
      };
      leaf.leafHash = EvidenceMerkleTree.computeLeafHash(leaf);
      return leaf;
    });

    // 2. Build Evidence Merkle Tree & Calculate Cryptographic Merkle Root
    const merkleTree = EvidenceMerkleTree.buildFromLeaves(leaves);
    const evidenceRootHash = merkleTree.getRootHash();

    // 3. Compute Deterministic Attestation Root & Custody Root
    const canonicalSummaries = CertificateCanonicalizer.normalize(params.verificationSummaries || []);
    const attestationRoot = crypto
      .createHash('sha256')
      .update(JSON.stringify(canonicalSummaries), 'utf8')
      .digest('hex');

    const custodyPayload = {
      objectId: params.engineeringObjectId,
      projectId: params.projectId,
      revisionId: params.revisionId,
      issuer: params.issuer,
      evidenceCount: leaves.length,
      evidenceRootHash
    };
    const chainOfCustodyRoot = crypto
      .createHash('sha256')
      .update(JSON.stringify(CertificateCanonicalizer.normalize(custodyPayload)), 'utf8')
      .digest('hex');

    // 4. Check Completeness
    const completeness = CertificateCompletenessChecker.checkCompleteness(params.scope, leaves);
    
    // 5. Determine Verdict (fail closed on non-passing leaves, spoofed authority, or unprovisioned production requirement)
    const hasInvalidOrFailedLeaf = leaves.some(l => {
      const st = String(l.status || '').toUpperCase();
      return st === 'FAIL' || st === 'FAILED' || st === 'INVALID' || st === 'REVOKED' || st === 'TAMPERED' || st === 'REJECTED';
    });
    const hasUnprovenLeaf = leaves.some(l => isNonPassingEvidenceStatus(l.status) && !hasInvalidOrFailedLeaf);
    const hasSummaryTamper = Boolean(
      params.verificationSummaries &&
        params.verificationSummaries.some(
          v => v.status === VerificationStatus.INVALID || v.status === VerificationStatus.TAMPERED || v.status === 'FAIL' || v.status === 'FAILED'
        )
    );
    const hasSummaryUnproven = Boolean(
      params.verificationSummaries && params.verificationSummaries.some(v => String(v.status).toUpperCase() === 'UNPROVEN')
    );

    let verdict = TruthVerdict.PASS;
    let verdictReason = "All cryptographic, revision-bound, and forensic evidence requirements satisfied.";

    if (authorityRejected) {
      verdict = TruthVerdict.INVALID;
      verdictReason = "Non-canonical or spoofed trustAuthority rejected.";
    } else if (!completeness.isComplete) {
      verdict = TruthVerdict.UNPROVEN;
      verdictReason = `Incomplete evidence for requested scope: ${completeness.missing.join(', ')}`;
    } else if (hasSummaryTamper || hasInvalidOrFailedLeaf) {
      verdict = TruthVerdict.FAIL;
      verdictReason = hasSummaryTamper
        ? "Adversarial tampering or invalidation detected in verification summaries."
        : "One or more evidence leaves carry a FAIL/INVALID/REVOKED/TAMPERED status.";
    } else if (hasUnprovenLeaf || hasSummaryUnproven) {
      verdict = TruthVerdict.UNPROVEN;
      verdictReason = "One or more evidence leaves or verification summaries are UNPROVEN.";
    } else if (params.requireProductionAuthority === true && !authorityProductionAuthoritative) {
      verdict = authStatus === 'TEST_ONLY' ? TruthVerdict.FAIL : TruthVerdict.UNPROVEN;
      verdictReason = `Production certification requires a provisioned PRODUCTION TrustedProducerAuthority (got backendStatus=${authStatus}).`;
    }

    const trustDecision = evaluateCanonicalTrustConsumption({
      integrityStatus: hasSummaryTamper || hasInvalidOrFailedLeaf ? 'FAILED' : completeness.isComplete ? 'INTACT' : 'UNPROVEN',
      signatureStatus: authorityRejected ? 'INVALID' : 'UNPROVEN',
      producerAuthorizationStatus: authorityRejected ? 'UNAUTHORIZED' : 'UNPROVEN',
      trustAuthorityStatus: authStatus,
      isProductionAuthoritative: false,
      engineeringValidationStatus:
        hasSummaryTamper || hasInvalidOrFailedLeaf
          ? 'FAILED'
          : completeness.isComplete && !hasUnprovenLeaf && !hasSummaryUnproven
            ? 'VALIDATED'
            : 'UNPROVEN',
      trustStatus: authorityRejected ? 'INVALID' : undefined,
      integrityOnly: !authorityProductionAuthoritative,
      requireProductionAuthority: params.requireProductionAuthority
    });

    const issuedAt = "2026-09-25T00:00:00.000Z";
    const certSeed = `${params.engineeringObjectId}:${params.revisionId}:${evidenceRootHash}`;
    const certificateId = `TRUTH-CERT-${crypto.createHash('sha256').update(certSeed).digest('hex').substring(0, 16).toUpperCase()}`;

    const hasKeyMaterial = Boolean(params.keyPair && params.keyPair.privateKey && params.keyPair.keyId && params.keyPair.algorithm);
    const isProvenLocal = verdict === TruthVerdict.PASS && hasKeyMaterial;

    // 6. Create Initial Object (never hardcode determinism/provenanceIntegrity/tamperEvidence=true when unproven)
    const partialCert: Partial<EngineeringTruthCertificate> = {
      certificateId,
      certificateVersion: this.VERSION,
      engineeringObjectId: params.engineeringObjectId,
      engineeringObjectType: params.engineeringObjectType,
      projectId: params.projectId,
      revisionId: params.revisionId,
      cadRevisionHash: cadRevision,
      canonicalGeometryHash: geometryHash,
      issuedAt,
      issuedBy: params.issuer,
      artifactHash: params.artifactHash,
      evidenceRootHash,
      evidenceLedgerRoot: `LEDGER_ROOT_${crypto.createHash('sha256').update(params.projectId).digest('hex')}`,
      attestationRoot,
      chainOfCustodyRoot,
      sourceArtifacts: leaves.map(e => e.entityId),
      dependencyArtifacts: [],
      verificationResults: params.verificationSummaries,
      certificationScope: params.scope,
      evidenceLeaves: leaves,
      verdict,
      verdictReason,
      reproducibility: completeness.isComplete && !hasInvalidOrFailedLeaf,
      determinism: isProvenLocal,
      provenanceIntegrity: isProvenLocal && !authorityRejected,
      tamperEvidence: isProvenLocal && !hasSummaryTamper,
      limitations: completeness.isComplete ? [] : ["Evidence completeness not fully proven"],
      unprovenClaims: completeness.isComplete ? [] : completeness.missing,
      excludedClaims: ["Non-forensic environmental metadata"],
      issuer: params.issuer,
      status: verdict === TruthVerdict.PASS ? 'ISSUED' : verdict === TruthVerdict.INVALID ? 'INVALID' : verdict === TruthVerdict.FAIL ? 'FAIL' : 'UNPROVEN',
      trustStatus: trustDecision.trustStatus,
      trustAuthorityStatus: authStatus,
      isProductionAuthoritative: false,
      integrityOnly: !authorityProductionAuthoritative
    };

    // 7. Canonicalize & Cryptographically Sign (no synthetic SIG_CERT_* fallback)
    const keyPair = params.keyPair;
    if (!keyPair || !keyPair.privateKey || !keyPair.keyId || !keyPair.algorithm) {
      const nextVerdict = verdict === TruthVerdict.PASS ? TruthVerdict.UNPROVEN : verdict;
      const nextStatus = nextVerdict === TruthVerdict.FAIL ? 'FAIL' : 'UNPROVEN';
      const nextReason = verdict === TruthVerdict.PASS
        ? 'Cryptographic signing key is missing; certificate authenticity is UNPROVEN.'
        : verdictReason;
      const unsignedCert: Partial<EngineeringTruthCertificate> = {
        ...partialCert,
        verdict: nextVerdict,
        verdictReason: nextReason,
        status: nextStatus,
        limitations: [...(partialCert.limitations || []), 'Missing cryptographic signing key']
      };
      const certificateHash = CertificateCanonicalizer.computeHash(unsignedCert);
      return {
        ...unsignedCert,
        certificateHash,
        certificateSignature: ''
      } as EngineeringTruthCertificate;
    }

    if (keyPair.keyId === 'KEY-INTERNAL') {
      const invalidCert: Partial<EngineeringTruthCertificate> = {
        ...partialCert,
        verdict: TruthVerdict.INVALID,
        verdictReason: 'KEY-INTERNAL identifier is not a valid cryptographic signing key.',
        status: 'INVALID',
        limitations: [...(partialCert.limitations || []), 'Invalid synthetic signing key identifier']
      };
      const certificateHash = CertificateCanonicalizer.computeHash(invalidCert);
      return {
        ...invalidCert,
        certificateHash,
        certificateSignature: ''
      } as EngineeringTruthCertificate;
    }

    const signableCert: Partial<EngineeringTruthCertificate> = {
      ...partialCert,
      signingKeyId: keyPair.keyId,
      signatureAlgorithm: keyPair.algorithm
    };

    const certificateHash = CertificateCanonicalizer.computeHash(signableCert);
    const signedPayload = CertificateCanonicalizer.buildSignedPayload(signableCert, certificateHash);
    const sigResult = AttestationSigner.sign(signedPayload, keyPair);

    if (
      sigResult.status !== 'AVAILABLE' ||
      !sigResult.signature ||
      sigResult.signingKeyId !== keyPair.keyId ||
      sigResult.algorithm !== keyPair.algorithm
    ) {
      const nextVerdict = verdict === TruthVerdict.PASS ? TruthVerdict.UNPROVEN : verdict;
      const nextStatus = nextVerdict === TruthVerdict.FAIL ? 'FAIL' : 'UNPROVEN';
      const nextReason = verdict === TruthVerdict.PASS
        ? 'Cryptographic signing failed; certificate authenticity is UNPROVEN.'
        : verdictReason;
      const failedSignCert: Partial<EngineeringTruthCertificate> = {
        ...partialCert,
        verdict: nextVerdict,
        verdictReason: nextReason,
        status: nextStatus,
        limitations: [...(partialCert.limitations || []), 'Cryptographic signing failed']
      };
      const unsignedHash = CertificateCanonicalizer.computeHash(failedSignCert);
      return {
        ...failedSignCert,
        certificateHash: unsignedHash,
        certificateSignature: ''
      } as EngineeringTruthCertificate;
    }

    return {
      ...signableCert,
      certificateHash,
      certificateSignature: sigResult.signature
    } as EngineeringTruthCertificate;
  }
}
