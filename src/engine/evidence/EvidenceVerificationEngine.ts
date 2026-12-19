/**
 * SECP Industrial OS v2 — Phase 1: Engineering Truth Core
 * PATCH-012: Evidence Verification Engine
 */

import { EngineeringEvidence, EvidenceVerificationVerdict } from './EngineeringEvidenceTypes';
import { DetailedVerificationResult, VerificationCheck } from './EvidenceVerificationTypes';
import { EvidenceHashVerifier } from './EvidenceHashVerifier';
import { EvidenceSignatureVerifier } from './EvidenceSignatureVerifier';
import { EvidenceOriginVerifier } from './EvidenceOriginVerifier';
import { EvidenceVersionVerifier } from './EvidenceVersionVerifier';
import { EvidenceTimestampVerifier } from './EvidenceTimestampVerifier';
import { EvidenceDependencyVerifier } from './EvidenceDependencyVerifier';
import { WallClock } from '../core/clock';
import type {
  EvidenceTrustVerificationOptions,
  TrustBackendStatus
} from '../trust/TrustedProducerAuthorityTypes';
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority,
  UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY
} from '../trust/TrustedProducerAuthority';

export class EvidenceVerificationEngine {
  public static readonly VERIFIER_VERSION = '1.1.0';

  private static resolveCanonicalTrustMetadata(options?: EvidenceTrustVerificationOptions): {
    canonical: boolean;
    trustBackendStatus: TrustBackendStatus;
    isProductionAuthoritative: boolean;
    trustAuthorityId?: string;
    invalidReason?: string;
  } {
    const auth = options?.trustAuthority;
    if (auth === undefined) {
      return {
        canonical: true,
        trustBackendStatus: 'UNAVAILABLE',
        isProductionAuthoritative: false,
        trustAuthorityId: options?.requireProductionAuthority
          ? UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY.authorityId
          : undefined
      };
    }

    if (!isCanonicalTrustedProducerAuthority(auth)) {
      return {
        canonical: false,
        trustBackendStatus: 'UNAVAILABLE',
        isProductionAuthoritative: false,
        trustAuthorityId: undefined,
        invalidReason: 'Non-canonical or spoofed trustAuthority rejected by EvidenceVerificationEngine'
      };
    }

    const brand = getCanonicalAuthorityBrand(auth);
    const status = auth.getStatus();
    if (
      !brand ||
      status.authorityId !== brand.authorityId ||
      status.environment !== brand.environment ||
      status.backendStatus !== brand.backendStatus ||
      (status.isProductionAuthoritative && !brand.externalRootAnchorVerified)
    ) {
      return {
        canonical: false,
        trustBackendStatus: 'UNAVAILABLE',
        isProductionAuthoritative: false,
        trustAuthorityId: undefined,
        invalidReason: 'Trust authority status consistency check failed'
      };
    }

    return {
      canonical: true,
      trustBackendStatus: brand.backendStatus,
      isProductionAuthoritative:
        brand.environment === 'PRODUCTION' &&
        brand.backendStatus === 'PROVISIONED' &&
        brand.externalRootAnchorVerified &&
        status.isProductionAuthoritative,
      trustAuthorityId: brand.authorityId
    };
  }

  /**
   * Production verification entry point: always enforces canonical production-authoritative trust
   * and blocks TEST_ONLY authorities from authorizing production certification.
   */
  public static verifyProductionEvidence(
    evidence: EngineeringEvidence,
    options?: Omit<EvidenceTrustVerificationOptions, 'requireProductionAuthority'>
  ): DetailedVerificationResult {
    return this.verifyEvidence(evidence, {
      ...options,
      trustAuthority: options?.trustAuthority ?? UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY,
      requireProductionAuthority: true
    });
  }

  /**
   * Orchestrates the full verification pipeline for an Engineering Evidence object.
   */
  public static verifyEvidence(
    evidence: EngineeringEvidence,
    options?: EvidenceTrustVerificationOptions
  ): DetailedVerificationResult {
    const clock = new WallClock();
    const errors: string[] = [];
    const warnings: string[] = [];
    const resolvedTrust = this.resolveCanonicalTrustMetadata(options);

    if (!evidence || typeof evidence !== 'object' || !evidence.evidenceId) {
      const invalidCheck: VerificationCheck = Object.freeze({
        status: 'INVALID',
        executed: false,
        reason: 'Evidence object is null, malformed, or missing evidenceId'
      });
      return Object.freeze({
        valid: false,
        evidenceId: evidence?.evidenceId || 'UNKNOWN',
        verdict: 'INVALID',
        checks: Object.freeze({
          hash: invalidCheck,
          signature: invalidCheck,
          origin: invalidCheck,
          version: invalidCheck,
          timestamp: invalidCheck,
          dependencies: invalidCheck
        }),
        verifiedAt: clock.iso(),
        verifierVersion: this.VERIFIER_VERSION,
        errors: Object.freeze(['Evidence object is null, malformed, or missing evidenceId']),
        warnings: Object.freeze([]),
        trustBackendStatus: resolvedTrust.trustBackendStatus,
        isProductionAuthoritative: false,
        trustAuthorityId: resolvedTrust.trustAuthorityId
      });
    }

    // 1. Execute all checks in deterministic order
    const hashCheck = Object.freeze({ ...EvidenceHashVerifier.verify(evidence) });
    const signatureCheck = Object.freeze({ ...EvidenceSignatureVerifier.verify(evidence, options) });
    const originCheck = Object.freeze({ ...EvidenceOriginVerifier.verify(evidence, options) });
    const versionCheck = Object.freeze({ ...EvidenceVersionVerifier.verify(evidence) });
    const timestampCheck = Object.freeze({ ...EvidenceTimestampVerifier.verify(evidence) });
    const dependencyCheck = Object.freeze({ ...EvidenceDependencyVerifier.verify(evidence) });

    const checks = Object.freeze({
      hash: hashCheck,
      signature: signatureCheck,
      origin: originCheck,
      version: versionCheck,
      timestamp: timestampCheck,
      dependencies: dependencyCheck
    });

    // 2. Aggregate Errors/Warnings
    this.collectIssues(checks, errors, warnings);
    if (!resolvedTrust.canonical && resolvedTrust.invalidReason && !errors.includes(resolvedTrust.invalidReason)) {
      errors.push(resolvedTrust.invalidReason);
    }

    // 3. Compute Aggregate Verdict
    let verdict = this.computeAggregateVerdict(checks);
    if (!resolvedTrust.canonical) {
      verdict = 'INVALID';
    } else if (
      options?.requireProductionAuthority === true &&
      !resolvedTrust.isProductionAuthoritative &&
      verdict === 'PASS'
    ) {
      verdict = resolvedTrust.trustBackendStatus === 'UNAVAILABLE' ? 'UNPROVEN' : 'FAIL';
      errors.push('Production verification requires a provisioned PRODUCTION trust authority');
    }

    // Fail-closed: UNPROVEN, INCONCLUSIVE, FAIL, and INVALID must NEVER report valid = true.
    const valid = verdict === 'PASS';

    return Object.freeze({
      valid,
      evidenceId: evidence.evidenceId,
      verdict,
      checks,
      verifiedAt: clock.iso(),
      verifierVersion: this.VERIFIER_VERSION,
      errors: Object.freeze(errors),
      warnings: Object.freeze(warnings),
      evidenceFingerprint: evidence.canonicalization?.canonicalHash,
      trustBackendStatus: resolvedTrust.trustBackendStatus,
      isProductionAuthoritative: resolvedTrust.isProductionAuthoritative,
      trustAuthorityId: resolvedTrust.trustAuthorityId
    });
  }

  private static collectIssues(checks: Record<string, VerificationCheck>, errors: string[], warnings: string[]): void {
    for (const key in checks) {
      const check = checks[key];
      if (!check) {
        errors.push(`Missing verification check result for '${key}'`);
        continue;
      }
      if (check.status === 'FAIL' || check.status === 'INVALID') {
        errors.push(check.reason);
      } else if (check.status === 'UNPROVEN' || check.status === 'INCONCLUSIVE') {
        warnings.push(check.reason);
      }
    }
  }

  /**
   * Aggregate Verdict Rules:
   * - INVALID: Any check is missing or returned INVALID.
   * - FAIL: Any check failed.
   * - UNPROVEN: Empty checks or any check returned UNPROVEN.
   * - INCONCLUSIVE: Any check returned INCONCLUSIVE.
   * - PASS: Non-empty checks where EVERY check returned PASS.
   */
  private static computeAggregateVerdict(checks: { [key: string]: VerificationCheck }): EvidenceVerificationVerdict {
    const statuses = Object.values(checks).map(c => c?.status);

    if (statuses.length === 0) return 'UNPROVEN';
    if (statuses.includes(undefined as any) || statuses.includes('INVALID')) return 'INVALID';
    if (statuses.includes('FAIL')) return 'FAIL';
    if (statuses.includes('UNPROVEN')) return 'UNPROVEN';
    if (statuses.includes('INCONCLUSIVE')) return 'INCONCLUSIVE';

    return statuses.every(s => s === 'PASS') ? 'PASS' : 'INVALID';
  }
}
