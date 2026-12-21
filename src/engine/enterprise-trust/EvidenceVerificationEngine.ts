/**
 * PATCH-SECP-070: Enterprise Trust Evidence Verification Engine
 * Fail-closed verification engine for TrustEvidence objects.
 *
 * TRUST BOUNDARY:
 * - Rejects null/malformed evidence, missing/empty/malformed hashes, invalid/future/stale timestamps,
 *   non-PASS status declarations, and contradictory authority responses.
 * - Without an explicit authoritative TrustAuthorityVerifier returning { valid: true, verdict: 'PASS' },
 *   verification returns verdict='UNPROVEN' and valid=false (fail-closed).
 */

import { TrustEvidence } from './EnterpriseTrustTypes';
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority
} from '../trust/TrustedProducerAuthority';
import type { TrustedProducerAuthority } from '../trust/TrustedProducerAuthority';

export type EnterpriseTrustEvidenceVerdict = 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID';

export interface TrustAuthorityVerificationResponse {
  readonly valid: boolean;
  readonly verdict: EnterpriseTrustEvidenceVerdict | 'INCONCLUSIVE';
  readonly authorityId?: string;
  readonly reason?: string;
}

export interface TrustAuthorityVerifier {
  verify(evidence: TrustEvidence, expectedHash: string): TrustAuthorityVerificationResponse;
}

export interface EnterpriseTrustVerifyOptions {
  /** Evaluation timestamp in milliseconds since epoch (defaults to Date.now()). */
  readonly nowMs?: number;
  /** Maximum permitted age of evidence timestamp in milliseconds. If omitted, no stale cutoff is applied. */
  readonly maxAgeMs?: number;
  /** Maximum permitted future clock skew in milliseconds (defaults to 0 — future timestamps rejected). */
  readonly maxFutureSkewMs?: number;
  /** Authoritative trust verifier required to elevate hash/freshness integrity to PASS. */
  readonly trustAuthority?: TrustAuthorityVerifier;
  /** Optional canonical TrustedProducerAuthority binding required for production authority. */
  readonly canonicalTrustAuthority?: TrustedProducerAuthority | unknown;
  /** When true, requires a PROVISIONED PRODUCTION canonical TrustedProducerAuthority. */
  readonly requireProductionAuthority?: boolean;
}

export interface EnterpriseTrustEvidenceVerificationResult {
  readonly valid: boolean;
  readonly verdict: EnterpriseTrustEvidenceVerdict;
  readonly evidenceId: string;
  readonly hashMatch: boolean;
  readonly timestampValid: boolean;
  readonly trustAuthorityVerified: boolean;
  readonly isProductionAuthoritative: boolean;
  readonly authorityId?: string;
  readonly checkedAt: string;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

const SHA256_HEX_REGEX = /^[a-fA-F0-9]{64}$/;
const NON_PASS_STATUSES = new Set(['UNPROVEN', 'FAIL', 'INVALID', 'INCONCLUSIVE', 'UNVERIFIED', 'REVOKED']);

function freezeResult(
  partial: Omit<EnterpriseTrustEvidenceVerificationResult, 'errors' | 'warnings'>,
  errors: string[],
  warnings: string[]
): EnterpriseTrustEvidenceVerificationResult {
  return Object.freeze({
    ...partial,
    errors: Object.freeze(errors),
    warnings: Object.freeze(warnings)
  });
}

export class EvidenceVerificationEngine {
  /**
   * Strict fail-closed detailed verification returning structured verdict and diagnostics.
   */
  public static verifyDetailed(
    evidence: TrustEvidence | null | undefined,
    expectedHash: string | null | undefined,
    options: EnterpriseTrustVerifyOptions = {}
  ): EnterpriseTrustEvidenceVerificationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const nowMs = typeof options.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
    const checkedAt = new Date(nowMs).toISOString();
    const maxFutureSkewMs =
      typeof options.maxFutureSkewMs === 'number' && Number.isFinite(options.maxFutureSkewMs) && options.maxFutureSkewMs >= 0
        ? options.maxFutureSkewMs
        : 0;

    // 1. Structural & identity checks
    if (!evidence || typeof evidence !== 'object') {
      errors.push('Evidence object is missing or malformed.');
      return freezeResult(
        {
          valid: false,
          verdict: 'INVALID',
          evidenceId: '',
          hashMatch: false,
          timestampValid: false,
          trustAuthorityVerified: false,
          isProductionAuthoritative: false,
          checkedAt
        },
        errors,
        warnings
      );
    }

    const evidenceId = typeof evidence.id === 'string' ? evidence.id.trim() : '';
    if (evidenceId.length === 0) {
      errors.push('Evidence id is missing or empty.');
    }
    if (typeof evidence.type !== 'string' || evidence.type.trim().length === 0) {
      errors.push('Evidence type is missing or empty.');
    }
    if (typeof evidence.source !== 'string' || evidence.source.trim().length === 0) {
      errors.push('Evidence source is missing or empty.');
    }

    // 2. Hash validation (strict non-empty SHA-256 hex)
    const normalizedExpected = typeof expectedHash === 'string' ? expectedHash.trim() : '';
    const normalizedContent = typeof evidence.contentHash === 'string' ? evidence.contentHash.trim() : '';
    let hashMalformed = false;
    let hashMatch = false;

    if (normalizedExpected.length === 0) {
      hashMalformed = true;
      errors.push('Expected SHA-256 hash is missing or empty.');
    } else if (!SHA256_HEX_REGEX.test(normalizedExpected)) {
      hashMalformed = true;
      errors.push('Expected hash is malformed (must be a 64-character hex SHA-256 digest).');
    }

    if (normalizedContent.length === 0) {
      hashMalformed = true;
      errors.push('Evidence contentHash is missing or empty.');
    } else if (!SHA256_HEX_REGEX.test(normalizedContent)) {
      hashMalformed = true;
      errors.push('Evidence contentHash is malformed (must be a 64-character hex SHA-256 digest).');
    }

    if (!hashMalformed) {
      hashMatch = normalizedContent.toLowerCase() === normalizedExpected.toLowerCase();
      if (!hashMatch) {
        errors.push('Evidence contentHash does not match expectedHash.');
      }
    }

    // 3. Timestamp validation (missing / invalid / future / stale)
    let timestampValid = false;
    let timestampMalformed = false;
    let timestampRejectedByPolicy = false;

    if (typeof evidence.timestamp !== 'string' || evidence.timestamp.trim().length === 0) {
      timestampMalformed = true;
      errors.push('Evidence timestamp is missing or empty.');
    } else {
      const parsedMs = Date.parse(evidence.timestamp);
      if (!Number.isFinite(parsedMs)) {
        timestampMalformed = true;
        errors.push(`Evidence timestamp is invalid: '${evidence.timestamp}'.`);
      } else if (parsedMs > nowMs + maxFutureSkewMs) {
        timestampRejectedByPolicy = true;
        errors.push(`Evidence timestamp '${evidence.timestamp}' is in the future beyond allowed skew (${maxFutureSkewMs}ms).`);
      } else if (typeof options.maxAgeMs === 'number') {
        if (!Number.isFinite(options.maxAgeMs) || options.maxAgeMs < 0) {
          timestampMalformed = true;
          errors.push(`Invalid freshness policy maxAgeMs: '${String(options.maxAgeMs)}'.`);
        } else if (nowMs - parsedMs > options.maxAgeMs) {
          timestampRejectedByPolicy = true;
          errors.push(`Evidence timestamp '${evidence.timestamp}' is stale (age exceeds maxAgeMs=${options.maxAgeMs}).`);
        } else {
          timestampValid = true;
        }
      } else {
        timestampValid = true;
      }
    }

    // 4. Reject explicit non-PASS status carried on evidence / metadata
    const rawStatus =
      (evidence as unknown as Record<string, unknown>).status ??
      (evidence.metadata && typeof evidence.metadata === 'object'
        ? (evidence.metadata as Record<string, unknown>).status
        : undefined);
    const normalizedStatus = typeof rawStatus === 'string' ? rawStatus.trim().toUpperCase() : undefined;

    if (
      evidenceId.length === 0 ||
      typeof evidence.type !== 'string' ||
      evidence.type.trim().length === 0 ||
      typeof evidence.source !== 'string' ||
      evidence.source.trim().length === 0 ||
      hashMalformed ||
      timestampMalformed
    ) {
      return freezeResult(
        {
          valid: false,
          verdict: 'INVALID',
          evidenceId,
          hashMatch,
          timestampValid,
          trustAuthorityVerified: false,
          isProductionAuthoritative: false,
          checkedAt
        },
        errors,
        warnings
      );
    }

    if (!hashMatch || timestampRejectedByPolicy) {
      return freezeResult(
        {
          valid: false,
          verdict: 'FAIL',
          evidenceId,
          hashMatch,
          timestampValid,
          trustAuthorityVerified: false,
          isProductionAuthoritative: false,
          checkedAt
        },
        errors,
        warnings
      );
    }

    if (normalizedStatus && NON_PASS_STATUSES.has(normalizedStatus)) {
      const statusVerdict: EnterpriseTrustEvidenceVerdict =
        normalizedStatus === 'FAIL'
          ? 'FAIL'
          : normalizedStatus === 'INVALID'
            ? 'INVALID'
            : 'UNPROVEN';
      warnings.push(`Evidence carries non-PASS status '${normalizedStatus}'; cannot grant trust.`);
      return freezeResult(
        {
          valid: false,
          verdict: statusVerdict,
          evidenceId,
          hashMatch,
          timestampValid,
          trustAuthorityVerified: false,
          isProductionAuthoritative: false,
          checkedAt
        },
        errors,
        warnings
      );
    }

    // 5. Require authoritative trust verifier for PASS
    if (!options.trustAuthority || typeof options.trustAuthority.verify !== 'function') {
      warnings.push('No authoritative trust authority verifier configured; evidence remains UNPROVEN.');
      return freezeResult(
        {
          valid: false,
          verdict: 'UNPROVEN',
          evidenceId,
          hashMatch,
          timestampValid,
          trustAuthorityVerified: false,
          isProductionAuthoritative: false,
          checkedAt
        },
        errors,
        warnings
      );
    }

    let authorityResponse: TrustAuthorityVerificationResponse;
    try {
      authorityResponse = options.trustAuthority.verify(evidence, normalizedExpected);
    } catch (err: unknown) {
      errors.push(`Trust authority verifier threw an error: ${err instanceof Error ? err.message : String(err)}`);
      return freezeResult(
        {
          valid: false,
          verdict: 'INVALID',
          evidenceId,
          hashMatch,
          timestampValid,
          trustAuthorityVerified: false,
          isProductionAuthoritative: false,
          checkedAt
        },
        errors,
        warnings
      );
    }

    if (!authorityResponse || typeof authorityResponse !== 'object') {
      errors.push('Trust authority returned a missing or malformed verification response.');
      return freezeResult(
        {
          valid: false,
          verdict: 'INVALID',
          evidenceId,
          hashMatch,
          timestampValid,
          trustAuthorityVerified: false,
          isProductionAuthoritative: false,
          checkedAt
        },
        errors,
        warnings
      );
    }

    // Reject contradictory valid/verdict pairs explicitly
    if (
      (authorityResponse.valid === true && authorityResponse.verdict !== 'PASS') ||
      (authorityResponse.valid === false && authorityResponse.verdict === 'PASS')
    ) {
      errors.push(
        `Contradictory trust authority verification result: valid=${String(authorityResponse.valid)} with verdict='${String(authorityResponse.verdict)}'.`
      );
      return freezeResult(
        {
          valid: false,
          verdict: 'INVALID',
          evidenceId,
          hashMatch,
          timestampValid,
          trustAuthorityVerified: false,
          isProductionAuthoritative: false,
          authorityId: authorityResponse.authorityId,
          checkedAt
        },
        errors,
        warnings
      );
    }

    if (authorityResponse.valid === true && authorityResponse.verdict === 'PASS') {
      let isProductionAuthoritative = false;
      if (options.canonicalTrustAuthority !== undefined) {
        if (!isCanonicalTrustedProducerAuthority(options.canonicalTrustAuthority)) {
          errors.push('Non-canonical or spoofed canonicalTrustAuthority rejected.');
          return freezeResult(
            {
              valid: false,
              verdict: 'INVALID',
              evidenceId,
              hashMatch,
              timestampValid,
              trustAuthorityVerified: false,
              isProductionAuthoritative: false,
              authorityId: authorityResponse.authorityId,
              checkedAt
            },
            errors,
            warnings
          );
        }
        const brand = getCanonicalAuthorityBrand(options.canonicalTrustAuthority);
        const status = (options.canonicalTrustAuthority as TrustedProducerAuthority).getStatus();
        if (!brand || status.authorityId !== brand.authorityId || status.backendStatus === 'UNAVAILABLE') {
          warnings.push(`Canonical authority '${status.authorityId}' is ${status.backendStatus}; production authority UNPROVEN.`);
          return freezeResult(
            {
              valid: false,
              verdict: 'UNPROVEN',
              evidenceId,
              hashMatch,
              timestampValid,
              trustAuthorityVerified: false,
              isProductionAuthoritative: false,
              authorityId: authorityResponse.authorityId,
              checkedAt
            },
            errors,
            warnings
          );
        }
        isProductionAuthoritative =
          brand.environment === 'PRODUCTION' &&
          brand.backendStatus === 'PROVISIONED' &&
          brand.externalRootAnchorVerified &&
          status.isProductionAuthoritative;
      }

      if (options.requireProductionAuthority && !isProductionAuthoritative) {
        errors.push('Production verification requires a provisioned PRODUCTION canonical TrustedProducerAuthority.');
        return freezeResult(
          {
            valid: false,
            verdict: 'FAIL',
            evidenceId,
            hashMatch,
            timestampValid,
            trustAuthorityVerified: false,
            isProductionAuthoritative: false,
            authorityId: authorityResponse.authorityId,
            checkedAt
          },
          errors,
          warnings
        );
      }

      return freezeResult(
        {
          valid: true,
          verdict: 'PASS',
          evidenceId,
          hashMatch: true,
          timestampValid: true,
          trustAuthorityVerified: true,
          isProductionAuthoritative,
          authorityId: authorityResponse.authorityId,
          checkedAt
        },
        errors,
        warnings
      );
    }

    const mappedVerdict: EnterpriseTrustEvidenceVerdict =
      authorityResponse.verdict === 'FAIL'
        ? 'FAIL'
        : authorityResponse.verdict === 'INVALID'
          ? 'INVALID'
          : 'UNPROVEN';

    if (authorityResponse.reason) {
      warnings.push(authorityResponse.reason);
    } else {
      warnings.push(`Trust authority did not authorize PASS (verdict='${String(authorityResponse.verdict)}').`);
    }

    return freezeResult(
      {
        valid: false,
        verdict: mappedVerdict,
        evidenceId,
        hashMatch,
        timestampValid,
        trustAuthorityVerified: false,
        isProductionAuthoritative: false,
        authorityId: authorityResponse.authorityId,
        checkedAt
      },
      errors,
      warnings
    );
  }

  /**
   * Backward-compatible boolean facade — strictly fail-closed.
   * Returns true ONLY when verifyDetailed(...) yields valid=true AND verdict='PASS'.
   */
  public static verify(
    evidence: TrustEvidence,
    expectedHash: string,
    options?: EnterpriseTrustVerifyOptions
  ): boolean {
    const result = this.verifyDetailed(evidence, expectedHash, options);
    return result.valid === true && result.verdict === 'PASS';
  }
}
