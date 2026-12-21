/**
 * PATCH-SECP-070: Trust Policy Engine
 * Deterministic evaluation of trust based on subjects, actions, and verified evidence.
 * Contained: caller-supplied booleans NEVER yield TRUSTED or CONDITIONALLY_TRUSTED.
 */

import { TrustStatus } from './EnterpriseTrustTypes';
import type { EnterpriseTrustEvidenceVerificationResult } from './EvidenceVerificationEngine';
import { isCanonicalTrustedProducerAuthority } from '../trust/TrustedProducerAuthority';
import type { EvidenceTrustVerificationOptions } from '../trust/TrustedProducerAuthorityTypes';

export class TrustPolicyEngine {
  /**
   * Legacy signature: fail-closed! A raw boolean `integrityVerified` alone MUST NEVER grant TRUSTED
   * or CONDITIONALLY_TRUSTED without verified cryptographic producer provenance.
   */
  public static evaluate(
    subjectType: string,
    action: string,
    evidenceCount: number,
    integrityVerified: boolean
  ): TrustStatus {
    if (!integrityVerified) return 'UNTRUSTED';
    if (!subjectType || !action || evidenceCount <= 0) return 'REVIEW_REQUIRED';
    return 'REVIEW_REQUIRED';
  }

  /**
   * Authoritative policy evaluation requiring verified EnterpriseTrustEvidenceVerificationResult[]
   * and a verified canonical TrustedProducerAuthority.
   */
  public static evaluateWithVerification(
    subjectType: string,
    action: string,
    verificationResults: readonly EnterpriseTrustEvidenceVerificationResult[],
    options?: EvidenceTrustVerificationOptions
  ): {
    readonly status: TrustStatus;
    readonly isProductionAuthoritative: boolean;
    readonly reason: string;
  } {
    if (!Array.isArray(verificationResults) || verificationResults.length === 0) {
      return Object.freeze({
        status: 'REVIEW_REQUIRED',
        isProductionAuthoritative: false,
        reason: 'No evidence verification results provided.'
      });
    }

    const minRequired = subjectType === 'ENGINEER' && action === 'RELEASE' ? 3 : 1;

    let hasInvalidOrFail = false;
    let hasUnproven = false;
    for (const r of verificationResults) {
      if (!r || (r.valid === true && r.verdict !== 'PASS') || (r.valid === false && r.verdict === 'PASS')) {
        hasInvalidOrFail = true;
      } else if (r.verdict === 'FAIL' || r.verdict === 'INVALID') {
        hasInvalidOrFail = true;
      } else if (!r.valid || r.verdict !== 'PASS' || !r.trustAuthorityVerified) {
        hasUnproven = true;
      }
    }

    if (hasInvalidOrFail) {
      return Object.freeze({
        status: 'UNTRUSTED',
        isProductionAuthoritative: false,
        reason: 'Evidence verification failed, was invalid, or returned contradictory status.'
      });
    }

    if (hasUnproven) {
      return Object.freeze({
        status: 'REVIEW_REQUIRED',
        isProductionAuthoritative: false,
        reason: 'One or more evidence items are UNPROVEN or lack trust authority verification.'
      });
    }

    if (!options?.trustAuthority || !isCanonicalTrustedProducerAuthority(options.trustAuthority)) {
      return Object.freeze({
        status: 'REVIEW_REQUIRED',
        isProductionAuthoritative: false,
        reason: 'Canonical TrustedProducerAuthority is required for TRUSTED decision.'
      });
    }

    const authStatus = options.trustAuthority.getStatus();
    if (authStatus.backendStatus === 'UNAVAILABLE') {
      return Object.freeze({
        status: 'REVIEW_REQUIRED',
        isProductionAuthoritative: false,
        reason: `Trust authority '${authStatus.authorityId}' is UNAVAILABLE.`
      });
    }

    if (options.requireProductionAuthority && !authStatus.isProductionAuthoritative) {
      return Object.freeze({
        status: 'REVIEW_REQUIRED',
        isProductionAuthoritative: false,
        reason: 'Production-authoritative TRUSTED requires a provisioned PRODUCTION trust authority.'
      });
    }

    if (verificationResults.length < minRequired) {
      return Object.freeze({
        status: 'CONDITIONALLY_TRUSTED',
        isProductionAuthoritative: authStatus.isProductionAuthoritative,
        reason: `Verified ${verificationResults.length}/${minRequired} required evidence items.`
      });
    }

    return Object.freeze({
      status: 'TRUSTED',
      isProductionAuthoritative: authStatus.isProductionAuthoritative,
      reason: `All ${verificationResults.length} evidence items verified by canonical authority '${authStatus.authorityId}'.`
    });
  }
}
