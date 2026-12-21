/**
 * PATCH-SECP-067: Backup Integrity Engine (Browser-Safe Core)
 *
 * Security & Verification Contract (SECP-BACKUP-INTEGRITY-CRYPTOGRAPHIC-REMEDIATION-001):
 * - Eliminates prefix-only (`sig-bak-`) signature acceptance completely.
 * - Never trusts caller-supplied `backup.isVerified` as proof.
 * - Never treats a checksum/hash match as a digital signature.
 * - Binds asymmetric signature verification to a deterministic canonical payload
 *   (`SECP-BACKUP-PAYLOAD-V1`) covering backupId, timestamp, snapshotHash,
 *   formatVersion, hashAlgorithm, signatureAlgorithm, publicKeyId, producerId,
 *   signedAt, and metadata.
 * - Rejects missing, null, malformed, non-finite (NaN/Infinity), contradictory,
 *   unsupported algorithm/version, and forged-prefix inputs.
 * - Fails closed (UNPROVEN / INVALID / FAIL) when no genuine cryptographic verifier
 *   or canonical trust authority is available.
 * - Browser-safe: zero Node.js built-in imports. For real Ed25519 / ECDSA-P256-SHA256
 *   signing and verification in Node.js, use `BackupCryptographicAuthority.ts`.
 */

import { pureSha256, timingSafeEqual } from '../../polyfills/crypto';
import { validateCanonicalAuthorityPort } from '../trust/CanonicalAuthorityBrand';
import type { EvidenceTrustAuthorityPort } from '../trust/TrustedProducerAuthorityTypes';
import type {
  BackupHashAlgorithm,
  BackupMetadata,
  BackupPayloadVersion,
  BackupSignatureAlgorithm,
  BackupTrustScope
} from './ProductionContinuityTypes';

export const BACKUP_PAYLOAD_VERSION: BackupPayloadVersion = 'SECP-BACKUP-PAYLOAD-V1';

export const ALLOWED_BACKUP_HASH_ALGORITHMS: readonly BackupHashAlgorithm[] = Object.freeze(['SHA-256']);

export const ALLOWED_BACKUP_SIGNATURE_ALGORITHMS: readonly BackupSignatureAlgorithm[] = Object.freeze([
  'ED25519',
  'ECDSA-P256-SHA256'
]);

export const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const STRICT_BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;
const ISO_8601_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;
const LEGACY_FAKE_PREFIX = 'sig-bak-';

export interface CanonicalBackupPayload {
  readonly payloadVersion: BackupPayloadVersion;
  readonly payloadObject: Record<string, unknown>;
  readonly canonicalString: string;
  readonly payloadDigestSha256: string;
}

export interface BackupSignatureVerifierResult {
  readonly valid: boolean;
  readonly trustScope: 'PRODUCTION_TRUSTED' | 'TEST_ONLY' | 'UNPROVEN' | 'UNAVAILABLE' | 'REJECTED';
  readonly isProductionAuthoritative: boolean;
  readonly keyId?: string;
  readonly algorithm?: string;
  readonly reason: string;
  readonly errorCode?: string;
}

export interface BackupSignatureVerifier {
  readonly verifierId: string;
  readonly environment: 'PRODUCTION' | 'TEST_ONLY';
  readonly backendStatus: 'PROVISIONED' | 'TEST_ONLY' | 'UNAVAILABLE';
  readonly isProductionAuthoritative: boolean;
  verifyCanonicalPayload(input: {
    readonly canonicalString: string;
    readonly payloadDigestSha256: string;
    readonly signatureBase64: string;
    readonly algorithm: BackupSignatureAlgorithm;
    readonly publicKeyId: string;
    readonly producerId: string;
    readonly signedAt: string;
    readonly evaluationTimeMs?: number;
    readonly requireProductionAuthority?: boolean;
  }): BackupSignatureVerifierResult;
}

export interface BackupVerificationOptions {
  /** Actual backup payload bytes/text to hash and verify against `backup.snapshotHash`. */
  readonly content?: string | Uint8Array;
  /** Cryptographic signature verifier adapter (e.g., from BackupCryptographicAuthority). */
  readonly signatureVerifier?: BackupSignatureVerifier;
  /** Canonical WeakMap-branded TrustedProducerAuthority port. */
  readonly trustAuthority?: EvidenceTrustAuthorityPort | unknown;
  /** When true, rejects TEST_ONLY and unprovisioned authorities. */
  readonly requireProductionAuthority?: boolean;
  /** Optional deterministic evaluation clock (epoch ms). */
  readonly evaluationTimeMs?: number;
}

export interface BackupVerificationResult {
  readonly verified: boolean;
  readonly status: 'VALID_PRODUCTION' | 'VALID_TEST_ONLY' | 'UNPROVEN' | 'FAIL' | 'INVALID';
  readonly integrityStatus: 'MATCH' | 'MISMATCH' | 'UNVERIFIED';
  readonly signatureStatus: 'VALID' | 'INVALID' | 'MISSING' | 'UNPROVEN';
  readonly trustStatus: BackupTrustScope;
  readonly isProductionAuthoritative: boolean;
  readonly payloadVersion?: string;
  readonly algorithm?: string;
  readonly keyId?: string;
  readonly canonicalPayloadDigestSha256?: string;
  readonly reason: string;
  readonly errorCode?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_8601_REGEX.test(value)) return false;
  return Number.isFinite(Date.parse(value));
}

function isValidIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !CONTROL_CHAR_REGEX.test(value);
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (!SHA256_HEX_REGEX.test(a) || !SHA256_HEX_REGEX.test(b)) return false;
  const enc = new TextEncoder();
  return timingSafeEqual(enc.encode(a), enc.encode(b));
}

/**
 * Deterministic recursive canonical JSON serializer for backup payloads.
 * Rejects NaN, Infinity, -Infinity, functions, symbols, bigints, and circular references.
 */
export function canonicalizeBackupValue(value: unknown): string {
  const seen = new WeakSet<object>();

  const normalize = (v: unknown): unknown => {
    if (v === null) return null;
    if (typeof v === 'boolean' || typeof v === 'string') return v;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) {
        throw new Error(`NON_FINITE_NUMBER: Non-finite number (${String(v)}) is prohibited in canonical backup payload.`);
      }
      return Object.is(v, -0) ? 0 : v;
    }
    if (Array.isArray(v)) {
      if (seen.has(v)) {
        throw new Error('CIRCULAR_REFERENCE: Circular array detected in canonical backup payload.');
      }
      seen.add(v);
      const out = v.map(item => (item === undefined ? null : normalize(item)));
      seen.delete(v);
      return out;
    }
    if (typeof v === 'object') {
      if (!isPlainObject(v)) {
        throw new Error('UNSUPPORTED_OBJECT: Non-plain object encountered in canonical backup payload.');
      }
      if (seen.has(v)) {
        throw new Error('CIRCULAR_REFERENCE: Circular object detected in canonical backup payload.');
      }
      seen.add(v);
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(v).sort()) {
        const prop = v[key];
        if (prop !== undefined) {
          sorted[key] = normalize(prop);
        }
      }
      seen.delete(v);
      return sorted;
    }
    throw new Error(`UNSUPPORTED_TYPE: Value type '${typeof v}' is prohibited in canonical backup payload.`);
  };

  return JSON.stringify(normalize(value));
}

/**
 * Validates and builds the canonical signing payload for a BackupMetadata object.
 * Excludes signature bytes and mutable caller-supplied `isVerified`.
 */
export function buildCanonicalBackupPayload(backup: BackupMetadata): CanonicalBackupPayload {
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
    throw new Error('MALFORMED_BACKUP: Backup metadata must be a non-null object.');
  }
  if (backup.formatVersion !== BACKUP_PAYLOAD_VERSION) {
    throw new Error(
      `UNSUPPORTED_FORMAT_VERSION: Expected '${BACKUP_PAYLOAD_VERSION}', received '${String(backup.formatVersion)}'.`
    );
  }
  if (backup.hashAlgorithm !== 'SHA-256') {
    throw new Error(
      `UNSUPPORTED_HASH_ALGORITHM: Expected 'SHA-256', received '${String(backup.hashAlgorithm)}'.`
    );
  }
  if (
    typeof backup.signatureAlgorithm !== 'string' ||
    !(ALLOWED_BACKUP_SIGNATURE_ALGORITHMS as readonly string[]).includes(backup.signatureAlgorithm)
  ) {
    throw new Error(
      `UNSUPPORTED_SIGNATURE_ALGORITHM: '${String(backup.signatureAlgorithm)}' is not allowed. Supported: ${ALLOWED_BACKUP_SIGNATURE_ALGORITHMS.join(', ')}.`
    );
  }
  if (!isValidIdentifier(backup.backupId)) {
    throw new Error('INVALID_BACKUP_ID: backupId must be a non-empty string without control characters.');
  }
  if (!isValidIsoTimestamp(backup.timestamp)) {
    throw new Error('INVALID_TIMESTAMP: timestamp must be a valid ISO-8601 string.');
  }
  if (!isValidIsoTimestamp(backup.signedAt)) {
    throw new Error('INVALID_SIGNED_AT: signedAt must be a valid ISO-8601 string.');
  }
  if (typeof backup.snapshotHash !== 'string' || !SHA256_HEX_REGEX.test(backup.snapshotHash)) {
    throw new Error('INVALID_SNAPSHOT_HASH: snapshotHash must be a 64-character lowercase hex SHA-256 digest.');
  }
  if (!isValidIdentifier(backup.publicKeyId)) {
    throw new Error('INVALID_PUBLIC_KEY_ID: publicKeyId must be a non-empty string.');
  }
  if (!isValidIdentifier(backup.producerId)) {
    throw new Error('INVALID_PRODUCER_ID: producerId must be a non-empty string.');
  }
  if (backup.metadata !== undefined && !isPlainObject(backup.metadata)) {
    throw new Error('INVALID_METADATA: metadata must be a plain object when provided.');
  }

  const payloadObject: Record<string, unknown> = {
    payloadVersion: BACKUP_PAYLOAD_VERSION,
    backupId: backup.backupId,
    timestamp: backup.timestamp,
    snapshotHash: backup.snapshotHash,
    hashAlgorithm: backup.hashAlgorithm,
    metadata: backup.metadata ?? {},
    signingEnvelope: {
      algorithm: backup.signatureAlgorithm,
      publicKeyId: backup.publicKeyId,
      producerId: backup.producerId,
      signedAt: backup.signedAt
    }
  };

  const canonicalString = canonicalizeBackupValue(payloadObject);
  const payloadDigestSha256 = pureSha256(canonicalString);

  return Object.freeze({
    payloadVersion: BACKUP_PAYLOAD_VERSION,
    payloadObject,
    canonicalString,
    payloadDigestSha256
  });
}

function failResult(
  partial: Partial<BackupVerificationResult> & Pick<BackupVerificationResult, 'status' | 'reason' | 'errorCode'>
): BackupVerificationResult {
  return Object.freeze({
    verified: false,
    integrityStatus: 'UNVERIFIED',
    signatureStatus: 'INVALID',
    trustStatus: 'REJECTED',
    isProductionAuthoritative: false,
    ...partial
  });
}

export class BackupIntegrityEngine {
  /**
   * Computes FIPS 180-4 SHA-256 digest of backup content bytes/string.
   * NOTE: A digest proves byte integrity only; it is NOT a digital signature.
   */
  public static computeContentSha256(content: string | Uint8Array): string {
    return pureSha256(content);
  }

  /**
   * Boolean wrapper around `verifyBackupDetailed`.
   * Always returns `false` for unsigned backups, `sig-bak-*` prefix strings,
   * caller-supplied `isVerified: true` without verification, invalid metadata,
   * TEST_ONLY keys when production authority is required, or missing verifier/authority.
   */
  public static verifyBackup(backup: BackupMetadata, options?: BackupVerificationOptions): boolean {
    return this.verifyBackupDetailed(backup, options).verified;
  }

  /**
   * Full fail-closed cryptographic verification of a backup metadata envelope.
   * Never trusts `backup.isVerified` and never accepts prefix-only strings.
   */
  public static verifyBackupDetailed(
    backup: BackupMetadata,
    options?: BackupVerificationOptions
  ): BackupVerificationResult {
    try {
      const requireProd = options?.requireProductionAuthority === true;

      if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
        return failResult({
          status: 'INVALID',
          reason: 'Backup metadata is null, undefined, or not an object.',
          errorCode: 'MALFORMED_BACKUP'
        });
      }

      // Check signature presence and explicitly reject legacy prefix-only signatures
      const rawSig = backup.integritySignature;
      if (typeof rawSig !== 'string' || rawSig.trim().length === 0) {
        return failResult({
          status: 'UNPROVEN',
          signatureStatus: 'MISSING',
          trustStatus: 'UNPROVEN',
          reason: 'Backup signature is missing; caller-supplied isVerified flag is ignored.',
          errorCode: 'MISSING_SIGNATURE'
        });
      }
      const trimmedSig = rawSig.trim();
      if (trimmedSig.startsWith(LEGACY_FAKE_PREFIX)) {
        return failResult({
          status: 'FAIL',
          signatureStatus: 'INVALID',
          trustStatus: 'REJECTED',
          reason: `Legacy prefix-only signature ('${LEGACY_FAKE_PREFIX}...') is rejected; genuine asymmetric signature required.`,
          errorCode: 'PREFIX_ONLY_SIGNATURE_REJECTED'
        });
      }

      // Validate strict base64 encoding
      if (!STRICT_BASE64_REGEX.test(trimmedSig) || trimmedSig.length % 4 !== 0) {
        return failResult({
          status: 'INVALID',
          signatureStatus: 'INVALID',
          trustStatus: 'REJECTED',
          reason: 'Backup signature is not valid strict base64.',
          errorCode: 'MALFORMED_SIGNATURE_ENCODING'
        });
      }

      // Validate and build deterministic canonical payload
      let canonical: CanonicalBackupPayload;
      try {
        canonical = buildCanonicalBackupPayload(backup);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const code = msg.includes(':') ? msg.split(':')[0] : 'INVALID_CANONICAL_PAYLOAD';
        return failResult({
          status: 'INVALID',
          signatureStatus: 'INVALID',
          trustStatus: 'REJECTED',
          payloadVersion: typeof backup.formatVersion === 'string' ? backup.formatVersion : undefined,
          algorithm: typeof backup.signatureAlgorithm === 'string' ? backup.signatureAlgorithm : undefined,
          reason: msg,
          errorCode: code
        });
      }

      // Reject contradictory caller-supplied payloadDigestSha256
      if (backup.payloadDigestSha256 !== undefined) {
        if (!constantTimeHexEqual(backup.payloadDigestSha256, canonical.payloadDigestSha256)) {
          return failResult({
            status: 'FAIL',
            integrityStatus: 'MISMATCH',
            signatureStatus: 'INVALID',
            trustStatus: 'REJECTED',
            payloadVersion: canonical.payloadVersion,
            algorithm: backup.signatureAlgorithm as string,
            canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
            reason: 'Backup payloadDigestSha256 does not match recomputed canonical payload digest.',
            errorCode: 'PAYLOAD_DIGEST_MISMATCH'
          });
        }
      }

      // Verify actual backup bytes if supplied (strictly separated from signature validity)
      let integrityStatus: 'MATCH' | 'MISMATCH' | 'UNVERIFIED' = 'UNVERIFIED';
      if (options?.content !== undefined) {
        if (typeof options.content !== 'string' && !(options.content instanceof Uint8Array)) {
          return failResult({
            status: 'INVALID',
            integrityStatus: 'UNVERIFIED',
            signatureStatus: 'UNPROVEN',
            trustStatus: 'REJECTED',
            payloadVersion: canonical.payloadVersion,
            algorithm: backup.signatureAlgorithm as string,
            canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
            reason: 'Supplied backup content must be a string or Uint8Array.',
            errorCode: 'INVALID_CONTENT_INPUT'
          });
        }
        const computedContentHash = this.computeContentSha256(options.content);
        if (!constantTimeHexEqual(computedContentHash, backup.snapshotHash)) {
          return failResult({
            status: 'FAIL',
            integrityStatus: 'MISMATCH',
            signatureStatus: 'INVALID',
            trustStatus: 'REJECTED',
            payloadVersion: canonical.payloadVersion,
            algorithm: backup.signatureAlgorithm as string,
            canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
            reason: `Backup content SHA-256 mismatch (expected ${backup.snapshotHash.slice(0, 12)}..., got ${computedContentHash.slice(0, 12)}...).`,
            errorCode: 'CONTENT_HASH_MISMATCH'
          });
        }
        integrityStatus = 'MATCH';
      }

      // Validate explicit canonical trustAuthority if supplied
      if (options?.trustAuthority !== undefined) {
        const authCheck = validateCanonicalAuthorityPort(options.trustAuthority);
        if (!authCheck.valid) {
          return failResult({
            status: 'INVALID',
            integrityStatus,
            signatureStatus: 'UNPROVEN',
            trustStatus: 'REJECTED',
            payloadVersion: canonical.payloadVersion,
            algorithm: backup.signatureAlgorithm as string,
            canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
            reason: authCheck.reason ?? 'Rejected non-canonical or spoofed trustAuthority.',
            errorCode: 'NON_CANONICAL_TRUST_AUTHORITY'
          });
        }
        if (requireProd) {
          if (authCheck.backendStatus === 'UNAVAILABLE') {
            return failResult({
              status: 'UNPROVEN',
              integrityStatus,
              signatureStatus: 'UNPROVEN',
              trustStatus: 'UNAVAILABLE',
              payloadVersion: canonical.payloadVersion,
              algorithm: backup.signatureAlgorithm as string,
              canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
              reason: 'Production cryptographic trust authority is UNAVAILABLE.',
              errorCode: 'TRUST_AUTHORITY_UNAVAILABLE'
            });
          }
          if (authCheck.environment === 'TEST_ONLY' || authCheck.backendStatus === 'TEST_ONLY' || !authCheck.isProductionAuthoritative) {
            return failResult({
              status: 'FAIL',
              integrityStatus,
              signatureStatus: 'UNPROVEN',
              trustStatus: 'REJECTED',
              payloadVersion: canonical.payloadVersion,
              algorithm: backup.signatureAlgorithm as string,
              canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
              reason: 'TEST_ONLY or non-authoritative trust authority cannot authorize production backup verification.',
              errorCode: 'TEST_ONLY_CANNOT_AUTHORIZE_PRODUCTION'
            });
          }
        }
      }

      // Fail closed if no cryptographic signature verifier is provided
      const verifier = options?.signatureVerifier;
      if (!verifier || typeof verifier.verifyCanonicalPayload !== 'function') {
        return failResult({
          status: 'UNPROVEN',
          integrityStatus,
          signatureStatus: 'UNPROVEN',
          trustStatus: 'UNAVAILABLE',
          payloadVersion: canonical.payloadVersion,
          algorithm: backup.signatureAlgorithm as string,
          canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
          reason: 'No cryptographic signature verifier or production key authority is provisioned.',
          errorCode: 'NO_SIGNATURE_VERIFIER'
        });
      }

      // Reject verifier attempting to claim production authority without valid canonical authority
      if (requireProd) {
        if (verifier.backendStatus === 'UNAVAILABLE') {
          return failResult({
            status: 'UNPROVEN',
            integrityStatus,
            signatureStatus: 'UNPROVEN',
            trustStatus: 'UNAVAILABLE',
            payloadVersion: canonical.payloadVersion,
            algorithm: backup.signatureAlgorithm as string,
            canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
            reason: 'Production backup signature verifier backend is UNAVAILABLE.',
            errorCode: 'TRUST_AUTHORITY_UNAVAILABLE'
          });
        }
        if (verifier.environment === 'TEST_ONLY' || verifier.backendStatus === 'TEST_ONLY' || !verifier.isProductionAuthoritative) {
          return failResult({
            status: 'FAIL',
            integrityStatus,
            signatureStatus: 'UNPROVEN',
            trustStatus: 'REJECTED',
            payloadVersion: canonical.payloadVersion,
            algorithm: backup.signatureAlgorithm as string,
            canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
            reason: 'TEST_ONLY verifier cannot authorize production backup verification.',
            errorCode: 'TEST_ONLY_CANNOT_AUTHORIZE_PRODUCTION'
          });
        }
        const authCheck = validateCanonicalAuthorityPort(options?.trustAuthority);
        if (!authCheck.valid || !authCheck.isProductionAuthoritative) {
          return failResult({
            status: 'FAIL',
            integrityStatus,
            signatureStatus: 'UNPROVEN',
            trustStatus: 'REJECTED',
            payloadVersion: canonical.payloadVersion,
            algorithm: backup.signatureAlgorithm as string,
            canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
            reason: 'Production backup verification requires a verified canonical PRODUCTION:PROVISIONED authority.',
            errorCode: 'MISSING_PRODUCTION_AUTHORITY'
          });
        }
      }

      // Execute genuine asymmetric cryptographic verification
      const sigResult = verifier.verifyCanonicalPayload({
        canonicalString: canonical.canonicalString,
        payloadDigestSha256: canonical.payloadDigestSha256,
        signatureBase64: trimmedSig,
        algorithm: backup.signatureAlgorithm as BackupSignatureAlgorithm,
        publicKeyId: backup.publicKeyId as string,
        producerId: backup.producerId as string,
        signedAt: backup.signedAt as string,
        evaluationTimeMs: options?.evaluationTimeMs,
        requireProductionAuthority: requireProd
      });

      if (!sigResult || sigResult.valid !== true) {
        const mappedStatus: BackupVerificationResult['status'] =
          sigResult?.trustScope === 'UNAVAILABLE' || sigResult?.trustScope === 'UNPROVEN' ? 'UNPROVEN' : 'FAIL';
        return failResult({
          status: mappedStatus,
          integrityStatus,
          signatureStatus: mappedStatus === 'UNPROVEN' ? 'UNPROVEN' : 'INVALID',
          trustStatus: sigResult?.trustScope ?? 'REJECTED',
          payloadVersion: canonical.payloadVersion,
          algorithm: backup.signatureAlgorithm as string,
          keyId: sigResult?.keyId ?? backup.publicKeyId,
          canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
          reason: sigResult?.reason ?? 'Cryptographic backup signature verification failed.',
          errorCode: sigResult?.errorCode ?? 'SIGNATURE_VERIFICATION_FAILED'
        });
      }

      // Never allow contradictory metadata claiming PRODUCTION on a TEST_ONLY verifier
      const isProdResult =
        verifier.environment === 'PRODUCTION' &&
        verifier.isProductionAuthoritative === true &&
        sigResult.isProductionAuthoritative === true &&
        sigResult.trustScope === 'PRODUCTION_TRUSTED' &&
        validateCanonicalAuthorityPort(options?.trustAuthority).isProductionAuthoritative === true;

      if (backup.trustScope === 'PRODUCTION_TRUSTED' && !isProdResult) {
        return failResult({
          status: 'FAIL',
          integrityStatus,
          signatureStatus: 'INVALID',
          trustStatus: 'REJECTED',
          payloadVersion: canonical.payloadVersion,
          algorithm: backup.signatureAlgorithm as string,
          keyId: sigResult.keyId ?? backup.publicKeyId,
          canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
          reason: 'Contradictory metadata: backup claims PRODUCTION_TRUSTED without provisioned production authority.',
          errorCode: 'CONTRADICTORY_TRUST_SCOPE'
        });
      }

      if (backup.isProductionAuthoritative === true && !isProdResult) {
        return failResult({
          status: 'FAIL',
          integrityStatus,
          signatureStatus: 'INVALID',
          trustStatus: 'REJECTED',
          payloadVersion: canonical.payloadVersion,
          algorithm: backup.signatureAlgorithm as string,
          keyId: sigResult.keyId ?? backup.publicKeyId,
          canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
          reason: 'Contradictory metadata: backup claims isProductionAuthoritative=true without provisioned production authority.',
          errorCode: 'CONTRADICTORY_AUTHORITY_CLAIM'
        });
      }

      return Object.freeze({
        verified: true,
        status: isProdResult ? 'VALID_PRODUCTION' : 'VALID_TEST_ONLY',
        integrityStatus,
        signatureStatus: 'VALID',
        trustStatus: isProdResult ? 'PRODUCTION_TRUSTED' : 'TEST_ONLY',
        isProductionAuthoritative: isProdResult,
        payloadVersion: canonical.payloadVersion,
        algorithm: backup.signatureAlgorithm as string,
        keyId: sigResult.keyId ?? backup.publicKeyId,
        canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
        reason: isProdResult
          ? `Backup signature verified with production authority (${sigResult.reason}).`
          : `Backup asymmetric signature verified in TEST_ONLY scope — NOT production-authoritative (${sigResult.reason}).`
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return failResult({
        status: 'INVALID',
        signatureStatus: 'INVALID',
        trustStatus: 'REJECTED',
        reason: `Backup verification threw exception and failed closed: ${msg}`,
        errorCode: 'VERIFICATION_EXCEPTION'
      });
    }
  }

  /**
   * Creates an honestly UNSIGNED and UNVERIFIED backup metadata envelope.
   * Never fabricates a `sig-bak-` signature or sets `isVerified: true`.
   * For genuine asymmetric signing in Node.js, use `createSignedBackup()` or
   * `createTestOnlyBackupHarness()` in `BackupCryptographicAuthority.ts`.
   */
  public static createBackup(hash: string): BackupMetadata {
    return {
      backupId: `bak-${Date.now()}`,
      timestamp: new Date().toISOString(),
      snapshotHash: typeof hash === 'string' ? hash : '',
      integritySignature: '',
      isVerified: false,
      formatVersion: BACKUP_PAYLOAD_VERSION,
      hashAlgorithm: 'SHA-256',
      trustScope: 'UNPROVEN',
      isProductionAuthoritative: false
    };
  }
}
