/**
 * SECP Industrial OS v2 — Forensic Engineering Network
 * Engineering Truth Certificate Verifier
 * 
 * Independently recomputes truth from first principles:
 * Recomputes canonical leaves, rebuilds Merkle trees, reconciles roots,
 * and enforces strict fail-closed boundary verification.
 */

import * as crypto from 'crypto';
import { 
  EngineeringTruthCertificate, 
  CertificateVerificationResult, 
  TruthVerdict,
  EvidenceLeafRecord 
} from './types';
import { CertificateCanonicalizer } from './CertificateCanonicalizer';
import { CertificateCompletenessChecker } from './CertificateCompletenessChecker';
import { CertificateRevocationRegistry } from './CertificateRevocationRegistry';
import { EvidenceMerkleTree } from './EvidenceMerkleTree';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { validateCanonicalAuthorityPort } from '../../trust/CanonicalAuthorityBrand';
import {
  detectTrustMetadataContradiction,
  evaluateCanonicalTrustConsumption,
  isNonPassingEvidenceStatus
} from '../../trust/CanonicalTrustConsumptionContract';

export class EngineeringTruthCertificateVerifier {
  /**
   * Independently verifies an Engineering Truth Certificate.
   * NEVER trusts certificate.evidenceRootHash, certificate.status, or certificate.verdict.
   */
  public static verify(
    cert: EngineeringTruthCertificate,
    providedEvidence?: (EvidenceLeafRecord | any)[],
    options?: {
      trustedPublicKeys?: Record<string, string>;
      trustAuthority?: unknown;
      requireProductionAuthority?: boolean;
    }
  ): CertificateVerificationResult {
    const findings: string[] = [];
    const timestamp = new Date().toISOString();

    // Canonical trust authority & metadata substitution checks
    const metadataContradictions = detectTrustMetadataContradiction(cert);
    const hasMetadataSubstitution = metadataContradictions.length > 0;
    if (hasMetadataSubstitution) {
      findings.push(...metadataContradictions);
    }

    let authStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY' = 'UNAVAILABLE';
    let authorityRejected = false;
    let authorityProductionAuthoritative = false;
    if (options?.trustAuthority !== undefined) {
      const portCheck = validateCanonicalAuthorityPort(options.trustAuthority);
      if (!portCheck.valid) {
        authorityRejected = true;
        findings.push(`TRUST_AUTHORITY_INVALID: ${portCheck.reason || 'Non-canonical or spoofed trustAuthority rejected.'}`);
      } else {
        authStatus = portCheck.backendStatus;
        authorityProductionAuthoritative = portCheck.isProductionAuthoritative;
      }
    }

    if (!cert || typeof cert !== 'object') {
      return {
        certificateId: 'UNKNOWN',
        overallVerdict: TruthVerdict.INVALID,
        integrityVerified: false,
        evidenceVerified: false,
        provenanceVerified: false,
        custodyVerified: false,
        signatureVerified: false,
        signatureStatus: 'INVALID',
        scopeValidated: false,
        findings: ['Null or invalid certificate object presented'],
        calculatedHashes: { artifactHash: '', evidenceRootHash: '', certificateHash: '' },
        timestamp
      };
    }

    // 1. Independent Certificate Hash (Tamper Detection)
    const calculatedCertHash = CertificateCanonicalizer.computeHash(cert);
    const integrityVerified = calculatedCertHash === cert.certificateHash;
    if (!integrityVerified) {
      findings.push('Certificate hash mismatch (TAMPER_DETECTED)');
    }

    // 2. Issuer identity check
    if (!cert.issuer || typeof cert.issuer !== 'string' || cert.issuer.trim() === '') {
      findings.push('ISSUER_MISSING: Certificate issuer identity is missing');
    }

    // 3. Independent Cryptographic Signature Verification (never trust SIG_CERT_* strings)
    let signatureState: 'VERIFIED' | 'UNPROVEN' | 'INVALID' = 'UNPROVEN';
    let signatureStatus: 'AUTHENTIC' | 'UNPROVEN' | 'UNAVAILABLE' | 'INVALID' = 'UNPROVEN';
    let signatureVerified = false;

    const trustedPublicKeys = options?.trustedPublicKeys;

    if (!cert.certificateSignature || cert.certificateSignature.trim() === '') {
      signatureState = 'UNPROVEN';
      signatureStatus = 'UNAVAILABLE';
      findings.push('SIGNATURE_MISSING: Certificate signature is missing');
    } else if (cert.certificateSignature.startsWith('SIG_CERT_')) {
      signatureState = 'INVALID';
      signatureStatus = 'INVALID';
      findings.push('SIGNATURE_SYNTHETIC_REJECTED: Synthetic SIG_CERT_* signature is not a valid cryptographic signature');
    } else if (!cert.signingKeyId || cert.signingKeyId.trim() === '' || cert.signingKeyId === 'KEY-INTERNAL') {
      signatureState = 'INVALID';
      signatureStatus = 'INVALID';
      findings.push('SIGNING_KEY_INVALID: Missing or synthetic signingKeyId');
    } else if (
      !cert.signatureAlgorithm ||
      cert.signatureAlgorithm.trim() === '' ||
      cert.signatureAlgorithm === 'NONE'
    ) {
      signatureState = 'UNPROVEN';
      signatureStatus = 'UNPROVEN';
      findings.push('SIGNATURE_ALGORITHM_MISSING: Bound signatureAlgorithm metadata is missing or unproven');
    } else if (!trustedPublicKeys || !trustedPublicKeys[cert.signingKeyId]) {
      signatureState = 'UNPROVEN';
      signatureStatus = 'UNAVAILABLE';
      findings.push(`TRUSTED_KEY_MISSING: No trusted public key available for signingKeyId '${cert.signingKeyId}'`);
    } else {
      const signedPayload = CertificateCanonicalizer.buildSignedPayload(cert, cert.certificateHash);
      const sigResult = AttestationSigner.verifySignature(
        signedPayload,
        cert.certificateSignature,
        cert.signingKeyId,
        cert.signatureAlgorithm,
        trustedPublicKeys
      );

      if (sigResult === true) {
        signatureState = 'VERIFIED';
        signatureStatus = 'AUTHENTIC';
        signatureVerified = true;
      } else if (sigResult === false) {
        signatureState = 'INVALID';
        signatureStatus = 'INVALID';
        findings.push('SIGNATURE_INVALID: Cryptographic signature verification failed');
      } else {
        signatureState = 'UNPROVEN';
        signatureStatus = sigResult === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'UNPROVEN';
        findings.push(`SIGNATURE_UNPROVEN: Cryptographic signature could not be verified (${String(sigResult)})`);
      }
    }

    // 3. Independent Revocation Verification
    if (CertificateRevocationRegistry.isRevoked(cert.certificateId)) {
      findings.push('Certificate has been revoked in CertificateRevocationRegistry');
    }

    // 4. Scope Validation
    const scopeValidated = Array.isArray(cert.certificationScope) && cert.certificationScope.length > 0;
    if (!scopeValidated) {
      findings.push('Certification scope is empty or missing');
    }

    // 5. Recompute Truth from Evidence Leaves
    const leaves: EvidenceLeafRecord[] = (providedEvidence || cert.evidenceLeaves || []).map(raw => ({
      entityId: raw.entityId || raw.engineeringObjectId || '',
      partId: raw.partId || raw.engineeringObjectId || '',
      revisionId: raw.revisionId || raw.objectRevision || '',
      cadRevisionHash: raw.cadRevisionHash || '',
      canonicalGeometryHash: raw.canonicalGeometryHash || '',
      artifactKind: raw.artifactKind || raw.evidenceType || '',
      artifactContentHash: raw.artifactContentHash || raw.payloadHash || '',
      evidenceType: raw.evidenceType || '',
      authorityIdentity: raw.authorityIdentity || raw.producerIdentity || '',
      sourceIdentity: raw.sourceIdentity || raw.sourceSystem || '',
      executionIdentity: raw.executionIdentity || '',
      createdAt: raw.createdAt || raw.timestamp,
      payload: raw.payload,
      status: raw.verificationStatus || raw.status
    }));

    let revisionBindingVerified = true;
    let geometryBindingVerified = true;
    let entityBindingVerified = true;

    for (const leaf of leaves) {
      // Cross-entity check
      if (cert.engineeringObjectId && leaf.entityId && leaf.entityId !== cert.engineeringObjectId && leaf.partId !== cert.engineeringObjectId) {
        entityBindingVerified = false;
        findings.push(`CROSS_ENTITY_REPLAY: Leaf entity ${leaf.entityId} does not match certificate ${cert.engineeringObjectId}`);
      }

      // Cross-revision check
      if (cert.cadRevisionHash && leaf.cadRevisionHash && leaf.cadRevisionHash !== cert.cadRevisionHash) {
        revisionBindingVerified = false;
        findings.push(`CROSS_REVISION_REPLAY: Leaf revision ${leaf.cadRevisionHash} does not match certificate ${cert.cadRevisionHash}`);
      }

      if (cert.revisionId && leaf.revisionId && leaf.revisionId !== cert.revisionId) {
        revisionBindingVerified = false;
        findings.push(`REVISION_MISMATCH: Leaf revisionId ${leaf.revisionId} does not match certificate ${cert.revisionId}`);
      }

      // Geometry check
      if (cert.canonicalGeometryHash && leaf.canonicalGeometryHash && leaf.canonicalGeometryHash !== cert.canonicalGeometryHash) {
        geometryBindingVerified = false;
        findings.push(`GEOMETRY_MISMATCH: Leaf geometry ${leaf.canonicalGeometryHash} does not match certificate ${cert.canonicalGeometryHash}`);
      }

      // Reject contradictory non-passing leaf statuses
      if (isNonPassingEvidenceStatus(leaf.status)) {
        findings.push(`LEAF_STATUS_NON_PASSING: Evidence leaf '${leaf.entityId}' has non-passing status '${String(leaf.status)}'.`);
      }
    }

    // 6. Rebuild Merkle Tree and Reconcile Root
    const recomputedTree = EvidenceMerkleTree.buildFromLeaves(leaves);
    const recomputedMerkleRoot = recomputedTree.getRootHash();

    const evidenceVerified = recomputedMerkleRoot === cert.evidenceRootHash;
    if (!evidenceVerified) {
      findings.push(`EVIDENCE_ROOT_DISSONANCE: Recomputed Merkle root (${recomputedMerkleRoot}) does not match declared evidenceRootHash (${cert.evidenceRootHash})`);
    }

    // 7. Check Scope Completeness
    const completeness = CertificateCompletenessChecker.checkCompleteness(
      cert.certificationScope || [],
      leaves
    );
    if (!completeness.isComplete) {
      findings.push(`EVIDENCE_CHAIN_INCOMPLETE: Missing required scope: ${completeness.missing.join(', ')}`);
    }

    // 8. Provenance & Attestation Integrity
    const canonicalSummaries = CertificateCanonicalizer.normalize(cert.verificationResults || []);
    const expectedAttestationRoot = crypto
      .createHash('sha256')
      .update(JSON.stringify(canonicalSummaries), 'utf8')
      .digest('hex');

    const provenanceVerified = Boolean(
      cert.attestationRoot &&
        cert.attestationRoot.trim().length > 0 &&
        cert.attestationRoot === expectedAttestationRoot
    );
    if (!provenanceVerified) {
      findings.push(
        !cert.attestationRoot || cert.attestationRoot.trim().length === 0
          ? 'ATTESTATION_ROOT_MISSING: Attestation root is missing.'
          : 'Attestation root mismatch (ATTESTATION_TAMPERED)'
      );
    }

    const custodyVerified = !!cert.chainOfCustodyRoot;
    if (!custodyVerified) {
      findings.push('Chain of custody root is missing');
    }

    const blockedByProductionRequirement =
      options?.requireProductionAuthority === true && !authorityProductionAuthoritative;
    if (blockedByProductionRequirement) {
      findings.push(
        `PRODUCTION_AUTHORITY_REQUIRED: Truth certificate verification requires a provisioned PRODUCTION TrustedProducerAuthority (got backendStatus=${authStatus}).`
      );
    }

    const trustDecision = evaluateCanonicalTrustConsumption({
      integrityStatus: !integrityVerified ? 'FAILED' : 'INTACT',
      signatureStatus:
        authorityRejected || hasMetadataSubstitution || signatureState === 'INVALID'
          ? 'INVALID'
          : 'UNPROVEN',
      hasSignatureBytes: Boolean(cert.certificateSignature && cert.certificateSignature.trim().length > 0),
      producerAuthorizationStatus: authorityRejected ? 'UNAUTHORIZED' : 'UNPROVEN',
      trustAuthorityStatus: authStatus,
      isProductionAuthoritative: false,
      engineeringValidationStatus:
        !evidenceVerified || !provenanceVerified || !custodyVerified ? 'FAILED' : completeness.isComplete ? 'VALIDATED' : 'UNPROVEN',
      trustStatus: hasMetadataSubstitution || authorityRejected ? 'INVALID' : undefined,
      integrityOnly: !authorityProductionAuthoritative,
      requireProductionAuthority: options?.requireProductionAuthority
    });

    // 9. Determine Independent Verdict (Ignoring declared cert.verdict or cert.status)
    let overallVerdict: TruthVerdict;

    const hasHardFailFinding = findings.some(
      f =>
        f.includes('CROSS_REVISION_REPLAY') ||
        f.includes('CROSS_ENTITY_REPLAY') ||
        f.includes('REVISION_MISMATCH') ||
        f.includes('GEOMETRY_MISMATCH') ||
        f.includes('EVIDENCE_ROOT_DISSONANCE') ||
        f.includes('ATTESTATION_TAMPERED') ||
        f.includes('ATTESTATION_ROOT_MISSING') ||
        f.includes('revoked in CertificateRevocationRegistry') ||
        f.includes('Chain of custody root is missing') ||
        f.includes('ISSUER_MISSING') ||
        f.includes('FAIL') ||
        f.includes('INVALID') ||
        f.includes('REVOKED') ||
        f.includes('TAMPERED') ||
        f.includes('REJECTED')
    );

    if (!integrityVerified || signatureState === 'INVALID' || authorityRejected || hasMetadataSubstitution) {
      overallVerdict = TruthVerdict.INVALID;
    } else if (hasHardFailFinding && !findings.every(f => f.includes('PRODUCTION_AUTHORITY_REQUIRED') || f.includes('LEAF_STATUS_NON_PASSING') || f.includes('EVIDENCE_CHAIN_INCOMPLETE'))) {
      overallVerdict = TruthVerdict.FAIL;
    } else if (
      findings.some(f => f.includes("status 'FAIL'") || f.includes("status 'FAILED'") || f.includes("status 'INVALID'") || f.includes("status 'REVOKED'") || f.includes("status 'TAMPERED'"))
    ) {
      overallVerdict = TruthVerdict.FAIL;
    } else if (
      signatureState === 'UNPROVEN' ||
      blockedByProductionRequirement ||
      findings.some(f => f.includes('EVIDENCE_CHAIN_INCOMPLETE') || f.includes('scope is empty') || f.includes('LEAF_STATUS_NON_PASSING'))
    ) {
      overallVerdict = blockedByProductionRequirement && authStatus === 'TEST_ONLY' ? TruthVerdict.FAIL : TruthVerdict.UNPROVEN;
    } else if (findings.length > 0) {
      overallVerdict = TruthVerdict.FAIL;
    } else {
      overallVerdict = TruthVerdict.PASS;
    }

    return {
      certificateId: cert.certificateId,
      overallVerdict,
      integrityVerified,
      evidenceVerified,
      provenanceVerified,
      custodyVerified,
      signatureVerified,
      signatureStatus,
      trustStatus: trustDecision.trustStatus,
      trustAuthorityStatus: authStatus,
      isProductionAuthoritative: false,
      integrityOnly: !authorityProductionAuthoritative,
      trustContractReasons: trustDecision.reasons,
      scopeValidated,
      revisionBindingVerified,
      geometryBindingVerified,
      entityBindingVerified,
      recomputedMerkleRoot,
      findings,
      calculatedHashes: {
        artifactHash: cert.artifactHash,
        evidenceRootHash: recomputedMerkleRoot,
        certificateHash: calculatedCertHash
      },
      timestamp
    };
  }
}
