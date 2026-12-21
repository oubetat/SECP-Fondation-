/**
 * SECP Industrial OS v3 — Engineering Certification Engine
 * Primary engine for evaluating engineering claims, binding evidence, 
 * and issuing formal engineering certificates.
 */

import * as crypto from 'crypto';
import {
  EngineeringCertificate,
  CertificationClaim,
  CertificationLevel,
  CertificateStatus,
  CertificationDomain,
  CertificationScope,
  RequirementMatrix
} from './CertificationTypes';
import { EvidencePackage } from '../reproducibility/ReproducibilityTypes';
import { CertificateIntegrityEngine } from './CertificateIntegrityEngine';
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority
} from '../trust/TrustedProducerAuthority';

export interface EngineeringCertificateVerifyOptions {
  readonly expectedArtifactHash?: string;
  readonly trustAuthority?: unknown;
  readonly requireProductionAuthority?: boolean;
}

export interface EngineeringCertificateVerificationReport {
  readonly valid: boolean;
  readonly verdict: 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID';
  readonly isProductionAuthoritative: boolean;
  readonly trustAuthorityStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY';
  readonly rootHashVerified: boolean;
  readonly integrityVerified: boolean;
  readonly reasons: readonly string[];
}

function resolveEngineeringTrustAuthority(trustAuthority: unknown): {
  provided: boolean;
  canonical: boolean;
  isProductionAuthoritative: boolean;
  backendStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY';
  reason?: string;
} {
  if (trustAuthority === undefined) {
    return {
      provided: false,
      canonical: true,
      isProductionAuthoritative: false,
      backendStatus: 'UNAVAILABLE',
      reason: 'No canonical TrustedProducerAuthority supplied; integrity-only scope (not production-authoritative).'
    };
  }
  if (!isCanonicalTrustedProducerAuthority(trustAuthority)) {
    return {
      provided: true,
      canonical: false,
      isProductionAuthoritative: false,
      backendStatus: 'UNAVAILABLE',
      reason: 'Non-canonical or spoofed trustAuthority rejected by EngineeringCertificationEngine.'
    };
  }
  const brand = getCanonicalAuthorityBrand(trustAuthority);
  const status = trustAuthority.getStatus();
  if (
    !brand ||
    status.authorityId !== brand.authorityId ||
    status.environment !== brand.environment ||
    status.backendStatus !== brand.backendStatus ||
    (status.isProductionAuthoritative && !brand.externalRootAnchorVerified)
  ) {
    return {
      provided: true,
      canonical: false,
      isProductionAuthoritative: false,
      backendStatus: 'UNAVAILABLE',
      reason: 'Canonical trust authority brand consistency check failed.'
    };
  }
  return {
    provided: true,
    canonical: true,
    isProductionAuthoritative:
      status.isProductionAuthoritative &&
      status.environment === 'PRODUCTION' &&
      status.backendStatus === 'PROVISIONED',
    backendStatus: status.backendStatus,
    reason: status.reason
  };
}

export class EngineeringCertificationEngine {
  private readonly issuer = 'SECP-V3-TRUTH-AUTHORITY';
  private readonly version = '1.186.0-CORE';
  private sequenceCounter = 0;

  /**
   * Computes deterministic SHA-256 certificate root hash over canonical certificate fields.
   */
  public static computeCertificateRootHash(params: {
    artifactId?: string;
    artifactHash: string;
    domain?: CertificationDomain;
    claims: readonly Pick<CertificationClaim, 'claimId' | 'status' | 'hash' | 'evidenceIds'>[];
    evidenceRootHash: string;
  }): string {
    const canonical = JSON.stringify({
      artifactId: params.artifactId || '',
      artifactHash: params.artifactHash || '',
      domain: params.domain || '',
      evidenceRootHash: params.evidenceRootHash || '',
      claims: (params.claims || []).map(c => ({
        claimId: c.claimId,
        status: c.status,
        hash: c.hash,
        evidenceIds: [...(c.evidenceIds || [])].sort()
      }))
    });
    const digest = crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
    return `SHA256-CERT-${digest}`;
  }

  /**
   * Issues a new engineering certificate based on verified claims and evidence.
   * Never marks certificates as production-authoritative without a provisioned PRODUCTION TrustedProducerAuthority.
   */
  public certify(params: {
    artifactId: string;
    artifactHash: string;
    domain: CertificationDomain;
    targetLevel: CertificationLevel;
    claims: CertificationClaim[];
    scope: CertificationScope;
    evidence: EvidencePackage;
    matrix: RequirementMatrix;
    trustAuthority?: unknown;
    requireProductionAuthority?: boolean;
  }): EngineeringCertificate {
    const resolvedAuth = resolveEngineeringTrustAuthority(params.trustAuthority);
    if (params.trustAuthority !== undefined && !resolvedAuth.canonical) {
      throw new Error(`SECURITY_CONTAINMENT_VIOLATION: ${resolvedAuth.reason}`);
    }
    if (params.requireProductionAuthority && !resolvedAuth.isProductionAuthoritative) {
      throw new Error(
        `PRODUCTION_AUTHORITY_UNAVAILABLE: ${resolvedAuth.reason || 'Production TrustedProducerAuthority is UNAVAILABLE.'}`
      );
    }

    const verifiedLevel = this.evaluateCertificationLevel(params.claims, params.matrix, params.targetLevel);
    const hasFailedClaim = params.claims.some(c => c.status === 'REFUTED' || c.status === 'INCONCLUSIVE');
    const allProven = params.claims.length > 0 && params.claims.every(c => c.status === 'PROVEN');

    const timestamp = new Date().toISOString();
    this.sequenceCounter += 1;

    const rootHash = EngineeringCertificationEngine.computeCertificateRootHash({
      artifactId: params.artifactId,
      artifactHash: params.artifactHash,
      domain: params.domain,
      claims: params.claims,
      evidenceRootHash: params.evidence.evidenceHash
    });

    const idDigest = crypto
      .createHash('sha256')
      .update(`${params.domain}:${params.artifactId}:${rootHash}:${timestamp}:${this.sequenceCounter}`, 'utf8')
      .digest('hex')
      .slice(0, 12)
      .toUpperCase();
    const certificateId = `CERT-${params.domain}-${idDigest}`;

    const integrityDigest = crypto
      .createHash('sha256')
      .update(`${certificateId}:${rootHash}:${params.artifactHash}:${timestamp}`, 'utf8')
      .digest('hex');

    let status: CertificateStatus = 'DRAFT';
    if (hasFailedClaim) {
      status = 'INVALIDATED';
    } else if (verifiedLevel >= params.targetLevel && allProven) {
      status = resolvedAuth.isProductionAuthoritative ? 'ACTIVE' : 'UNDER_REVIEW';
    }

    const trustStatus: 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID' = hasFailedClaim
      ? 'FAIL'
      : resolvedAuth.isProductionAuthoritative && allProven && verifiedLevel >= params.targetLevel
      ? 'PASS'
      : 'UNPROVEN';

    return {
      certificateId,
      version: this.version,
      artifactId: params.artifactId,
      artifactHash: params.artifactHash,
      level: verifiedLevel,
      domain: params.domain,
      status,
      issuer: this.issuer,
      issuedAt: timestamp,
      scope: params.scope,
      claims: params.claims,
      evidenceSummary: {
        count: (params.evidence.evidenceItems || params.evidence.executionLogs || []).length,
        rootHash: params.evidence.evidenceHash,
        hashes: {}
      },
      confidenceScore: this.calculateConfidence(params.claims, verifiedLevel),
      rootHash,
      signature: `SIG-SHA256-INTEGRITY-ONLY-${integrityDigest}`,
      signatureScheme: resolvedAuth.isProductionAuthoritative
        ? 'CANONICAL_TRUST_AUTHORITY_BOUND'
        : 'LEGACY_SHA256_INTEGRITY_DIGEST_NON_CRYPTO',
      trustStatus,
      isProductionAuthoritative: resolvedAuth.isProductionAuthoritative,
      trustAuthorityStatus: resolvedAuth.backendStatus
    };
  }

  private evaluateCertificationLevel(
    claims: CertificationClaim[],
    matrix: RequirementMatrix,
    requestedLevel: CertificationLevel
  ): CertificationLevel {
    for (let level = CertificationLevel.LEVEL_1_VERIFIED; level <= requestedLevel; level++) {
      const levelRequirements = matrix.requirements.filter(r => r.minLevel === level && r.mandatory);

      for (const req of levelRequirements) {
        const claim = claims.find(c => c.requirementId === req.id);
        if (!claim || claim.status !== 'PROVEN') {
          return (level - 1) as CertificationLevel;
        }
      }
    }

    return requestedLevel;
  }

  private calculateConfidence(claims: CertificationClaim[], level: CertificationLevel): number {
    if (claims.length === 0) return 0;
    const provenCount = claims.filter(c => c.status === 'PROVEN').length;
    const baseScore = provenCount / claims.length;
    const levelBonus = (level / 5) * 0.2;
    return Math.min(1.0, baseScore + levelBonus);
  }

  /**
   * Detailed fail-closed verification returning verdict, root hash integrity, and canonical trust authority status.
   */
  public static verifyCertificateDetailed(
    cert: EngineeringCertificate,
    options?: EngineeringCertificateVerifyOptions
  ): EngineeringCertificateVerificationReport {
    const reasons: string[] = [];
    const resolvedAuth = resolveEngineeringTrustAuthority(options?.trustAuthority);

    if (!cert || typeof cert !== 'object') {
      return Object.freeze({
        valid: false,
        verdict: 'INVALID',
        isProductionAuthoritative: false,
        trustAuthorityStatus: resolvedAuth.backendStatus,
        rootHashVerified: false,
        integrityVerified: false,
        reasons: ['Certificate object is null or malformed']
      });
    }

    if (options?.trustAuthority !== undefined && !resolvedAuth.canonical) {
      return Object.freeze({
        valid: false,
        verdict: 'INVALID',
        isProductionAuthoritative: false,
        trustAuthorityStatus: 'UNAVAILABLE',
        rootHashVerified: false,
        integrityVerified: false,
        reasons: [resolvedAuth.reason || 'Non-canonical trust authority']
      });
    }

    if (cert.isProductionAuthoritative === true && !resolvedAuth.isProductionAuthoritative) {
      reasons.push('Unverified isProductionAuthoritative=true claim rejected without provisioned canonical production TrustedProducerAuthority');
    }

    if (cert.trustStatus && cert.trustStatus !== 'PASS') {
      reasons.push(`Certificate carries non-PASS trustStatus (${cert.trustStatus})`);
    }

    const expectedRootHash = EngineeringCertificationEngine.computeCertificateRootHash({
      artifactId: cert.artifactId,
      artifactHash: cert.artifactHash,
      domain: cert.domain,
      claims: cert.claims || [],
      evidenceRootHash: cert.evidenceSummary?.rootHash || ''
    });

    const rootHashVerified = cert.rootHash === expectedRootHash;
    if (!rootHashVerified) {
      reasons.push(`Root hash mismatch: expected ${expectedRootHash}, got ${cert.rootHash}`);
    }

    const claims = Array.isArray(cert.claims) ? cert.claims : [];
    const allClaimsProven = claims.length > 0 && claims.every(c => c.status === 'PROVEN' && c.evidenceIds.length > 0);
    if (!allClaimsProven) {
      reasons.push('Certificate lacks proven claims bound to evidence');
    }

    const integrity = CertificateIntegrityEngine.verifyIntegrity(
      cert,
      options?.expectedArtifactHash ?? cert.artifactHash
    );
    if (!integrity.isValid) {
      reasons.push(integrity.reason || 'Certificate integrity check failed');
    }

    const allowedStatus = cert.status === 'ACTIVE' || cert.status === 'CERTIFIED' || cert.status === 'VERIFIED';
    if (!allowedStatus) {
      reasons.push(`Certificate status '${cert.status}' is not active/verified`);
    }

    if (options?.requireProductionAuthority && !resolvedAuth.isProductionAuthoritative) {
      reasons.push(resolvedAuth.reason || 'Production TrustedProducerAuthority is UNAVAILABLE');
    }

    const hasTamperOrInvalid =
      !rootHashVerified ||
      !integrity.isValid ||
      cert.status === 'REVOKED' ||
      cert.status === 'INVALIDATED' ||
      cert.status === 'EXPIRED' ||
      cert.trustStatus === 'INVALID' ||
      cert.trustStatus === 'FAIL' ||
      (cert.isProductionAuthoritative === true && !resolvedAuth.isProductionAuthoritative);

    if (reasons.length > 0) {
      return Object.freeze({
        valid: false,
        verdict: hasTamperOrInvalid ? 'INVALID' : 'UNPROVEN',
        isProductionAuthoritative: false,
        trustAuthorityStatus: resolvedAuth.backendStatus,
        rootHashVerified,
        integrityVerified: integrity.isValid,
        reasons: Object.freeze(reasons)
      });
    }

    const requireProd = options?.requireProductionAuthority !== false;
    if (requireProd && !resolvedAuth.isProductionAuthoritative) {
      return Object.freeze({
        valid: false,
        verdict: 'UNPROVEN',
        isProductionAuthoritative: false,
        trustAuthorityStatus: resolvedAuth.backendStatus,
        rootHashVerified,
        integrityVerified: integrity.isValid,
        reasons: Object.freeze(['Canonical production TrustedProducerAuthority is UNAVAILABLE'])
      });
    }

    return Object.freeze({
      valid: true,
      verdict: 'PASS',
      isProductionAuthoritative: resolvedAuth.isProductionAuthoritative,
      trustAuthorityStatus: resolvedAuth.backendStatus,
      rootHashVerified,
      integrityVerified: integrity.isValid,
      reasons: Object.freeze([])
    });
  }

  /**
   * Verification function for external parties — fail-closed unless rootHash, integrity,
   * proven claims, and canonical trust authority verify.
   */
  public static verifyCertificate(
    cert: EngineeringCertificate,
    options?: EngineeringCertificateVerifyOptions
  ): boolean {
    return this.verifyCertificateDetailed(cert, options).valid;
  }
}
