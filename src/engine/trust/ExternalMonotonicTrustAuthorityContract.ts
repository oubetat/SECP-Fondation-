/**
 * SECP Industrial OS v3 — Canonical External Monotonic Trust-Authority Contract (Browser-Safe)
 *
 * Mission: SECP-EXTERNAL-MONOTONIC-TRUST-AUTHORITY-CONTRACT-AND-QUALIFICATION-001
 *
 * ARCHITECTURAL & SECURITY CONTRACT:
 * - Defines the single canonical versioned contract (`SECP-MONOTONIC-CHECKPOINT-V1`)
 *   for an independently hosted monotonic checkpoint & anti-rollback authority
 *   (e.g., KMS/HSM-signed checkpoints backed by an external monotonic counter, WORM ledger,
 *   or strongly consistent multi-node consensus database).
 * - Pure TypeScript (zero Node.js `fs`/`crypto` imports) so both Node and browser-bundled
 *   consumers (`HardAcceptanceGate183`, `IndependentReproductionOracle`, `HardAcceptanceGate350`)
 *   can verify branding and fail closed.
 * - Uses a WeakMap brand registry mirroring `CanonicalAuthorityBrand.ts` so duck-typed
 *   or spoofed authority objects are unconditionally rejected.
 * - NO fake/mock/stub/simulated PRODUCTION provider:
 *   In this unprovisioned runtime, attempting to brand an authority with
 *   `environment: 'PRODUCTION'` and `backendStatus: 'PROVISIONED'` or
 *   `externalServiceVerified: true` throws a hard Security violation error.
 * - Default singleton `UNCONFIGURED_EXTERNAL_MONOTONIC_AUTHORITY` always reports
 *   `backendStatus: 'UNAVAILABLE'` and `isProductionAuthoritative: false` and fails closed.
 *
 * KNOWN LIMITATION (current unprovisioned runtime — fail-closed by design):
 * - `externalServiceVerified` is hardcoded to `false` for all branded instances.
 * - `isProductionAuthoritative` always returns `false` until real KMS/HSM/WORM/consensus
 *   infrastructure is provisioned and ALL THREE trust contract files are updated together:
 *   `CanonicalAuthorityBrand.ts`, `TrustedProducerAuthority.ts`, and this file.
 * - See `SECP-PKI-PROVISIONING-RUNBOOK.md`.
 */

import { pureSha256 } from '../../polyfills/crypto';

export const EXTERNAL_MONOTONIC_CONTRACT_VERSION = 'SECP-MONOTONIC-CHECKPOINT-V1' as const;

export type MonotonicAuthorityEnvironment = 'PRODUCTION' | 'TEST_ONLY';

export type MonotonicAuthorityBackendStatus = 'PROVISIONED' | 'TEST_ONLY' | 'UNAVAILABLE';

export type MonotonicSignatureAlgorithm = 'ED25519' | 'ECDSA-P256-SHA256';

export type MonotonicAuthorityDecisionCode =
  | 'ACCEPTED'
  | 'REJECTED_STALE_SEQUENCE'
  | 'REJECTED_CONFLICTING_SEQUENCE_DIGEST'
  | 'REJECTED_REPLAYED_REQUEST'
  | 'REJECTED_STORE_OR_ENV_MISMATCH'
  | 'REJECTED_REVOKED_OR_EXPIRED_CREDENTIAL'
  | 'REJECTED_EXPIRED_RECEIPT'
  | 'REJECTED_TRUST_ELEVATION'
  | 'REJECTED_INVALID_SIGNATURE'
  | 'REJECTED_MALFORMED_REQUEST'
  | 'UNAVAILABLE_EXTERNAL_AUTHORITY';

export type ExternalMonotonicStatusSummary =
  | 'UNAVAILABLE'
  | 'TEST_ONLY_CONTRACT_ONLY'
  | 'PROVISIONED';

export interface MonotonicCheckpointPayload {
  readonly schemaVersion: typeof EXTERNAL_MONOTONIC_CONTRACT_VERSION;
  readonly storeId: string;
  readonly environment: MonotonicAuthorityEnvironment;
  readonly authorityId: string;
  readonly keyId: string;
  readonly requestId: string;
  readonly monotonicSequence: number;
  readonly ledgerHeadDigest: string;
  readonly stateSnapshotDigest: string;
  readonly revocationStateDigest: string;
  readonly consumedAttestationId?: string;
  readonly consumedSessionKey?: string;
  readonly issuedAtIso: string;
  readonly validUntilIso: string;
}

export interface SignedMonotonicCheckpointReceipt {
  readonly payload: MonotonicCheckpointPayload;
  readonly payloadDigestSha256: string;
  readonly algorithm: MonotonicSignatureAlgorithm;
  readonly signatureBase64: string;
  readonly trustScope: 'PRODUCTION_TRUSTED' | 'TEST_ONLY';
  readonly isProductionAuthoritative: boolean;
}

export interface MonotonicAuthorityCommitRequest {
  readonly schemaVersion: typeof EXTERNAL_MONOTONIC_CONTRACT_VERSION;
  readonly requestId: string;
  readonly storeId: string;
  readonly environment: MonotonicAuthorityEnvironment;
  readonly callerScope: MonotonicAuthorityEnvironment;
  readonly monotonicSequence: number;
  readonly ledgerHeadDigest: string;
  readonly stateSnapshotDigest: string;
  readonly revocationStateDigest: string;
  readonly consumedAttestationId?: string;
  readonly consumedSessionKey?: string;
  readonly requestedAtIso: string;
  readonly evaluationTimeMs?: number;
}

export interface MonotonicAuthorityCommitResponse {
  readonly ok: boolean;
  readonly decisionCode: MonotonicAuthorityDecisionCode;
  /**
   * WARNING: `rollbackDetected: false` may mean EITHER:
   * (a) the authority genuinely verified no rollback occurred, OR
   * (b) the authority was UNAVAILABLE and could NOT perform the check.
   * Callers MUST verify `ok === true` and `decisionCode === 'ACCEPTED'` before trusting `rollbackDetected === false`.
   */
  readonly rollbackDetected: boolean;
  readonly reason: string;
  readonly remoteHighWaterSequence?: number;
  readonly remoteHeadDigest?: string;
  readonly receipt?: SignedMonotonicCheckpointReceipt;
}

export interface MonotonicAuthorityVerifyRequest {
  readonly schemaVersion: typeof EXTERNAL_MONOTONIC_CONTRACT_VERSION;
  readonly storeId: string;
  readonly environment: MonotonicAuthorityEnvironment;
  readonly localSequence: number;
  readonly localLedgerHeadDigest: string;
  readonly localStateSnapshotDigest: string;
  readonly localRevocationStateDigest: string;
  readonly localReceipt?: SignedMonotonicCheckpointReceipt;
  readonly evaluationTimeMs?: number;
}

export interface MonotonicAuthorityVerifyResponse {
  readonly ok: boolean;
  readonly decisionCode: MonotonicAuthorityDecisionCode;
  /**
   * WARNING: `rollbackDetected: false` may mean EITHER:
   * (a) the authority genuinely verified no rollback occurred, OR
   * (b) the authority was UNAVAILABLE and could NOT perform the check.
   * Callers MUST verify `ok === true` and `decisionCode === 'ACCEPTED'` before trusting `rollbackDetected === false`.
   */
  readonly rollbackDetected: boolean;
  readonly reason: string;
  readonly remoteHighWaterSequence?: number;
  readonly remoteHeadDigest?: string;
}

export interface ExternalMonotonicAuthorityStatusReport {
  readonly authorityId: string;
  readonly contractVersion: typeof EXTERNAL_MONOTONIC_CONTRACT_VERSION;
  readonly environment: MonotonicAuthorityEnvironment;
  readonly backendStatus: MonotonicAuthorityBackendStatus;
  readonly externalServiceVerified: boolean;
  readonly isProductionAuthoritative: boolean;
  readonly independentTrustBoundary: boolean;
  readonly activeKeyId?: string;
  readonly reason: string;
}

export interface ExternalMonotonicTrustAuthorityPort {
  readonly authorityId: string;
  readonly contractVersion: typeof EXTERNAL_MONOTONIC_CONTRACT_VERSION;
  readonly environment: MonotonicAuthorityEnvironment;
  readonly backendStatus: MonotonicAuthorityBackendStatus;
  readonly isProductionAuthoritative: boolean;
  getStatus(): ExternalMonotonicAuthorityStatusReport;
  commitCheckpoint(request: MonotonicAuthorityCommitRequest): MonotonicAuthorityCommitResponse;
  verifyStateAgainstHighWater(request: MonotonicAuthorityVerifyRequest): MonotonicAuthorityVerifyResponse;
  verifyReceipt(receipt: SignedMonotonicCheckpointReceipt, evaluationTimeMs?: number): {
    readonly valid: boolean;
    readonly decisionCode: MonotonicAuthorityDecisionCode;
    readonly reason: string;
  };
}

export interface CanonicalMonotonicAuthorityBrandRecord {
  readonly authorityId: string;
  readonly environment: MonotonicAuthorityEnvironment;
  readonly backendStatus: MonotonicAuthorityBackendStatus;
  readonly externalServiceVerified: boolean;
}

const CANONICAL_MONOTONIC_BRANDS = new WeakMap<object, CanonicalMonotonicAuthorityBrandRecord>();

const SHA256_HEX_STRICT = /^[0-9a-f]{64}$/;

export function canonicalSerializeMonotonic(value: unknown): string {
  const activeAncestors = new WeakSet<object>();

  const serialize = (v: unknown): string => {
    if (v === undefined) {
      throw new Error('Cannot canonically serialize undefined in monotonic checkpoint payload — use null explicitly.');
    }
    if (v === null || typeof v !== 'object') {
      if (typeof v === 'number') {
        if (!Number.isFinite(v)) {
          throw new Error(`Non-finite number in monotonic checkpoint payload: ${String(v)}`);
        }
        return JSON.stringify(Object.is(v, -0) ? 0 : v);
      }
      if (typeof v !== 'boolean' && typeof v !== 'string') {
        throw new Error(`Unsupported value type in monotonic checkpoint payload: ${typeof v}`);
      }
      return JSON.stringify(v);
    }
    if (activeAncestors.has(v)) {
      throw new Error('Circular reference encountered in monotonic checkpoint payload.');
    }
    activeAncestors.add(v);
    try {
      if (Array.isArray(v)) {
        return '[' + v.map(item => serialize(item === undefined ? null : item)).join(',') + ']';
      }
      const rec = v as Record<string, unknown>;
      const keys = Object.keys(rec).sort();
      const pairs: string[] = [];
      for (const k of keys) {
        if (rec[k] !== undefined) {
          pairs.push(`${JSON.stringify(k)}:${serialize(rec[k])}`);
        }
      }
      return '{' + pairs.join(',') + '}';
    } finally {
      activeAncestors.delete(v);
    }
  };

  return serialize(value);
}

export function computeMonotonicPayloadDigest(payload: MonotonicCheckpointPayload): {
  readonly canonicalString: string;
  readonly payloadDigestSha256: string;
} {
  const canonicalString = canonicalSerializeMonotonic(payload);
  return {
    canonicalString,
    payloadDigestSha256: pureSha256(canonicalString)
  };
}

export function isValidSha256Hex(value: unknown): value is string {
  return typeof value === 'string' && SHA256_HEX_STRICT.test(value);
}

export function registerCanonicalMonotonicAuthorityBrand(
  instance: object,
  record: CanonicalMonotonicAuthorityBrandRecord
): void {
  if (!instance || typeof instance !== 'object') {
    throw new Error('Cannot brand non-object external monotonic authority instance.');
  }
  if (CANONICAL_MONOTONIC_BRANDS.has(instance)) {
    throw new Error('External monotonic authority instance is already branded.');
  }
  if (record.environment !== 'PRODUCTION' && record.environment !== 'TEST_ONLY') {
    throw new Error(`Invalid monotonic authority environment: '${String(record.environment)}'`);
  }
  if (
    record.environment === 'PRODUCTION' &&
    (record.backendStatus === 'PROVISIONED' || record.externalServiceVerified === true)
  ) {
    throw new Error(
      `Security violation: Cannot self-declare PROVISIONED or externally verified PRODUCTION monotonic authority '${record.authorityId}' without real external KMS/HSM/WORM/consensus infrastructure.`
    );
  }
  if (record.environment === 'TEST_ONLY' && record.backendStatus !== 'TEST_ONLY') {
    throw new Error(
      `Security violation: TEST_ONLY monotonic authority '${record.authorityId}' must use backendStatus='TEST_ONLY'.`
    );
  }
  if (record.environment === 'PRODUCTION' && record.backendStatus !== 'UNAVAILABLE') {
    throw new Error(
      `Security violation: PRODUCTION monotonic authority '${record.authorityId}' must fail closed to backendStatus='UNAVAILABLE' in this unprovisioned runtime.`
    );
  }

  // Intentionally stored as false in this unprovisioned runtime; see KNOWN LIMITATION header.
  CANONICAL_MONOTONIC_BRANDS.set(
    instance,
    Object.freeze({
      authorityId: record.authorityId,
      environment: record.environment,
      backendStatus: record.backendStatus,
      externalServiceVerified: false
    })
  );
}

export function isCanonicalMonotonicAuthority(
  candidate: unknown
): candidate is ExternalMonotonicTrustAuthorityPort {
  return Boolean(candidate && typeof candidate === 'object' && CANONICAL_MONOTONIC_BRANDS.has(candidate));
}

export interface CanonicalMonotonicAuthorityValidation {
  readonly valid: boolean;
  readonly authorityId?: string;
  readonly environment?: MonotonicAuthorityEnvironment;
  readonly backendStatus: MonotonicAuthorityBackendStatus;
  readonly isProductionAuthoritative: boolean;
  readonly statusSummary: ExternalMonotonicStatusSummary;
  readonly reason?: string;
}

export function validateExternalMonotonicAuthorityPort(
  candidate: unknown
): CanonicalMonotonicAuthorityValidation {
  if (candidate === undefined || candidate === null) {
    return Object.freeze({
      valid: false,
      backendStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      statusSummary: 'UNAVAILABLE',
      reason: 'No canonical external monotonic trust authority supplied.'
    });
  }
  if (!isCanonicalMonotonicAuthority(candidate)) {
    return Object.freeze({
      valid: false,
      backendStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      statusSummary: 'UNAVAILABLE',
      reason: 'Non-canonical or spoofed external monotonic authority rejected (missing WeakMap brand).'
    });
  }
  const brand = CANONICAL_MONOTONIC_BRANDS.get(candidate);
  const statusFn = (candidate as unknown as { getStatus?: () => ExternalMonotonicAuthorityStatusReport }).getStatus;
  if (!brand || typeof statusFn !== 'function') {
    return Object.freeze({
      valid: false,
      backendStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      statusSummary: 'UNAVAILABLE',
      reason: 'Canonical external monotonic authority missing brand metadata or getStatus().'
    });
  }
  let status: ExternalMonotonicAuthorityStatusReport;
  try {
    status = statusFn.call(candidate);
  } catch (err) {
    return Object.freeze({
      valid: false,
      backendStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      statusSummary: 'UNAVAILABLE',
      reason: `External monotonic authority getStatus() threw: ${err instanceof Error ? err.message : String(err)}`
    });
  }
  if (
    !status ||
    status.authorityId !== brand.authorityId ||
    status.contractVersion !== EXTERNAL_MONOTONIC_CONTRACT_VERSION ||
    status.environment !== brand.environment ||
    status.backendStatus !== brand.backendStatus ||
    (status.isProductionAuthoritative === true && !brand.externalServiceVerified)
  ) {
    return Object.freeze({
      valid: false,
      backendStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      statusSummary: 'UNAVAILABLE',
      reason: 'External monotonic authority status consistency check failed against canonical brand.'
    });
  }

  const isProdAuth =
    brand.environment === 'PRODUCTION' &&
    brand.backendStatus === 'PROVISIONED' &&
    brand.externalServiceVerified === true &&
    status.isProductionAuthoritative === true;

  const statusSummary: ExternalMonotonicStatusSummary =
    brand.backendStatus === 'UNAVAILABLE'
      ? 'UNAVAILABLE'
      : isProdAuth
        ? 'PROVISIONED'
        : 'TEST_ONLY_CONTRACT_ONLY';

  return Object.freeze({
    valid: true,
    authorityId: brand.authorityId,
    environment: brand.environment,
    backendStatus: brand.backendStatus,
    isProductionAuthoritative: isProdAuth,
    statusSummary
  });
}

class UnconfiguredExternalMonotonicTrustAuthority implements ExternalMonotonicTrustAuthorityPort {
  public readonly authorityId = 'SECP-UNCONFIGURED-EXTERNAL-MONOTONIC-AUTHORITY';
  public readonly contractVersion = EXTERNAL_MONOTONIC_CONTRACT_VERSION;
  public readonly environment: MonotonicAuthorityEnvironment = 'PRODUCTION';
  public readonly backendStatus: MonotonicAuthorityBackendStatus = 'UNAVAILABLE';
  public readonly isProductionAuthoritative = false;

  constructor() {
    registerCanonicalMonotonicAuthorityBrand(this, {
      authorityId: this.authorityId,
      environment: this.environment,
      backendStatus: this.backendStatus,
      externalServiceVerified: false
    });
    Object.freeze(this);
  }

  public getStatus(): ExternalMonotonicAuthorityStatusReport {
    return Object.freeze({
      authorityId: this.authorityId,
      contractVersion: this.contractVersion,
      environment: this.environment,
      backendStatus: this.backendStatus,
      externalServiceVerified: false,
      isProductionAuthoritative: false,
      independentTrustBoundary: false,
      reason: 'No external KMS/HSM, WORM ledger, or independent monotonic consensus authority is provisioned in this runtime.'
    });
  }

  public commitCheckpoint(_request: MonotonicAuthorityCommitRequest): MonotonicAuthorityCommitResponse {
    return Object.freeze({
      ok: false,
      decisionCode: 'UNAVAILABLE_EXTERNAL_AUTHORITY',
      rollbackDetected: false,
      reason: 'External monotonic trust authority is UNAVAILABLE; refusing silent fallback to local filesystem trust.'
    });
  }

  public verifyStateAgainstHighWater(_request: MonotonicAuthorityVerifyRequest): MonotonicAuthorityVerifyResponse {
    return Object.freeze({
      ok: false,
      decisionCode: 'UNAVAILABLE_EXTERNAL_AUTHORITY',
      rollbackDetected: false,
      reason: 'External monotonic trust authority is UNAVAILABLE; independent rollback detection cannot be verified.'
    });
  }

  public verifyReceipt(_receipt: SignedMonotonicCheckpointReceipt): {
    readonly valid: boolean;
    readonly decisionCode: MonotonicAuthorityDecisionCode;
    readonly reason: string;
  } {
    return Object.freeze({
      valid: false,
      decisionCode: 'UNAVAILABLE_EXTERNAL_AUTHORITY',
      reason: 'External monotonic trust authority is UNAVAILABLE; signed checkpoint receipt cannot be verified.'
    });
  }
}

/**
 * Default runtime external monotonic authority singleton.
 * Contains ZERO hardcoded keys, ZERO fake/mock endpoints, and strictly fails closed.
 */
export const UNCONFIGURED_EXTERNAL_MONOTONIC_AUTHORITY: ExternalMonotonicTrustAuthorityPort =
  new UnconfiguredExternalMonotonicTrustAuthority();
