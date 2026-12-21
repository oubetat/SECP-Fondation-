/**
 * SECP Industrial OS v2 — Node-Only Backup Cryptographic Signing & Verification Authority
 *
 * Mission: SECP-BACKUP-INTEGRITY-CRYPTOGRAPHIC-REMEDIATION-001
 *
 * Security invariants:
 * - Zero hardcoded private or public keys.
 * - Uses Node.js `node:crypto` asymmetric signing (`ED25519` or `ECDSA-P256-SHA256`).
 * - Rejects algorithm downgrade (HMAC, HS256, NONE, SHA1, MD5), mismatched key types/curves,
 *   revoked/expired/not-yet-valid keys, producer mismatches, and non-strict base64 signatures.
 * - Strictly enforces WeakMap-branded canonical `TrustedProducerAuthority` validation.
 * - Default runtime has NO provisioned production PKI/KMS/HSM; `createTestOnlyBackupHarness()`
 *   is explicitly scoped `TEST_ONLY` with `isProductionAuthoritative: false`.
 */

import * as crypto from 'node:crypto';
import {
  ALLOWED_BACKUP_SIGNATURE_ALGORITHMS,
  BACKUP_PAYLOAD_VERSION,
  buildCanonicalBackupPayload,
  type BackupSignatureVerifier,
  type BackupSignatureVerifierResult
} from './BackupIntegrityEngine';
import type { BackupMetadata, BackupSignatureAlgorithm } from './ProductionContinuityTypes';
import { validateCanonicalAuthorityPort } from '../trust/CanonicalAuthorityBrand';
import { TrustedProducerAuthority } from '../trust/TrustedProducerAuthority';
import type { EvidenceTrustAuthorityPort, TrustedKeyStatus } from '../trust/TrustedProducerAuthorityTypes';

export interface BackupPublicKeyEntry {
  readonly keyId: string;
  readonly producerId: string;
  readonly publicKeyPem: string;
  readonly allowedAlgorithms: readonly BackupSignatureAlgorithm[];
  readonly validFrom: string;
  readonly validUntil: string;
  readonly status: TrustedKeyStatus;
}

export interface CreateSignedBackupParams {
  readonly backupId: string;
  readonly timestamp?: string;
  readonly signedAt?: string;
  readonly content: string | Uint8Array;
  readonly privateKeyPem: string;
  readonly algorithm: BackupSignatureAlgorithm;
  readonly publicKeyId: string;
  readonly producerId: string;
  readonly metadata?: Record<string, unknown>;
}

function isAllowedBackupAlgorithm(alg: unknown): alg is BackupSignatureAlgorithm {
  return typeof alg === 'string' && (ALLOWED_BACKUP_SIGNATURE_ALGORITHMS as readonly string[]).includes(alg);
}

function validatePublicKeyForAlgorithm(
  publicKeyPem: string,
  algorithm: BackupSignatureAlgorithm
): { ok: true; keyObject: crypto.KeyObject } | { ok: false; reason: string; errorCode: string } {
  try {
    const keyObject = crypto.createPublicKey(publicKeyPem);
    const keyType = keyObject.asymmetricKeyType;
    if (algorithm === 'ED25519') {
      if (keyType !== 'ed25519') {
        return {
          ok: false,
          reason: `Algorithm ED25519 requires 'ed25519' key, received '${String(keyType)}'.`,
          errorCode: 'KEY_ALGORITHM_MISMATCH'
        };
      }
      return { ok: true, keyObject };
    }
    if (algorithm === 'ECDSA-P256-SHA256') {
      if (keyType !== 'ec') {
        return {
          ok: false,
          reason: `Algorithm ECDSA-P256-SHA256 requires 'ec' key, received '${String(keyType)}'.`,
          errorCode: 'KEY_ALGORITHM_MISMATCH'
        };
      }
      const curve = keyObject.asymmetricKeyDetails?.namedCurve;
      if (curve !== 'prime256v1' && curve !== 'P-256') {
        return {
          ok: false,
          reason: `Algorithm ECDSA-P256-SHA256 requires curve P-256/prime256v1, received '${String(curve)}'.`,
          errorCode: 'KEY_CURVE_MISMATCH'
        };
      }
      return { ok: true, keyObject };
    }
    return {
      ok: false,
      reason: `Unsupported backup signature algorithm '${String(algorithm)}'.`,
      errorCode: 'UNSUPPORTED_SIGNATURE_ALGORITHM'
    };
  } catch (err) {
    return {
      ok: false,
      reason: `Invalid public key PEM: ${err instanceof Error ? err.message : String(err)}`,
      errorCode: 'INVALID_PUBLIC_KEY'
    };
  }
}

/**
 * Signs a backup's canonical `SECP-BACKUP-PAYLOAD-V1` envelope over the real SHA-256
 * digest of `params.content` using an explicit asymmetric private key.
 * Always marks `trustScope: 'TEST_ONLY'` and `isProductionAuthoritative: false` unless
 * externally verified against a provisioned production PKI/KMS/HSM authority.
 */
export function createSignedBackup(params: CreateSignedBackupParams): BackupMetadata {
  if (!isAllowedBackupAlgorithm(params.algorithm)) {
    throw new Error(`UNSUPPORTED_SIGNATURE_ALGORITHM: '${String(params.algorithm)}' is not allowed.`);
  }
  if (typeof params.content !== 'string' && !(params.content instanceof Uint8Array)) {
    throw new Error('INVALID_CONTENT_INPUT: Backup content must be a string or Uint8Array.');
  }

  const snapshotHash = crypto.createHash('sha256').update(params.content).digest('hex');
  const nowIso = new Date().toISOString();
  const timestamp = params.timestamp ?? nowIso;
  const signedAt = params.signedAt ?? nowIso;

  const unsigned: BackupMetadata = {
    backupId: params.backupId,
    timestamp,
    snapshotHash,
    integritySignature: '',
    isVerified: false,
    formatVersion: BACKUP_PAYLOAD_VERSION,
    hashAlgorithm: 'SHA-256',
    signatureAlgorithm: params.algorithm,
    publicKeyId: params.publicKeyId,
    producerId: params.producerId,
    signedAt,
    metadata: params.metadata ?? {},
    trustScope: 'TEST_ONLY',
    isProductionAuthoritative: false
  };

  const canonical = buildCanonicalBackupPayload(unsigned);
  const privateKey = crypto.createPrivateKey(params.privateKeyPem);
  const data = Buffer.from(canonical.canonicalString, 'utf8');

  const sigBytes =
    params.algorithm === 'ED25519'
      ? crypto.sign(null, data, privateKey)
      : crypto.sign('sha256', data, privateKey);

  return Object.freeze({
    ...unsigned,
    integritySignature: sigBytes.toString('base64'),
    payloadDigestSha256: canonical.payloadDigestSha256,
    isVerified: false,
    trustScope: 'TEST_ONLY',
    isProductionAuthoritative: false
  });
}

/**
 * Builds a Node-only asymmetric `BackupSignatureVerifier` bound to a canonical
 * WeakMap-branded `TrustedProducerAuthority`.
 * Never grants production authority in this unprovisioned runtime.
 */
export function createBackupSignatureVerifier(params: {
  verifierId: string;
  trustAuthority: EvidenceTrustAuthorityPort;
  getKeyRecord: (keyId: string) => BackupPublicKeyEntry | undefined;
}): BackupSignatureVerifier {
  const authCheck = validateCanonicalAuthorityPort(params.trustAuthority);
  if (!authCheck.valid) {
    throw new Error(
      `NON_CANONICAL_TRUST_AUTHORITY: ${authCheck.reason ?? 'Refusing to create backup verifier without canonical TrustedProducerAuthority.'}`
    );
  }

  const environment = authCheck.environment === 'PRODUCTION' ? 'PRODUCTION' : 'TEST_ONLY';
  const backendStatus = authCheck.backendStatus;
  const isProductionAuthoritative = authCheck.isProductionAuthoritative;

  return Object.freeze({
    verifierId: params.verifierId,
    environment,
    backendStatus,
    isProductionAuthoritative,
    verifyCanonicalPayload(input: Parameters<BackupSignatureVerifier['verifyCanonicalPayload']>[0]): BackupSignatureVerifierResult {
      try {
        if (input.requireProductionAuthority && !isProductionAuthoritative) {
          return Object.freeze({
            valid: false,
            trustScope: backendStatus === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'REJECTED',
            isProductionAuthoritative: false,
            keyId: input.publicKeyId,
            algorithm: input.algorithm,
            reason:
              backendStatus === 'UNAVAILABLE'
                ? 'Production backup trust authority is UNAVAILABLE.'
                : 'TEST_ONLY backup verifier cannot authorize production verification.',
            errorCode:
              backendStatus === 'UNAVAILABLE'
                ? 'TRUST_AUTHORITY_UNAVAILABLE'
                : 'TEST_ONLY_CANNOT_AUTHORIZE_PRODUCTION'
          });
        }

        if (backendStatus === 'UNAVAILABLE') {
          return Object.freeze({
            valid: false,
            trustScope: 'UNAVAILABLE',
            isProductionAuthoritative: false,
            keyId: input.publicKeyId,
            algorithm: input.algorithm,
            reason: 'Trust authority backend is UNAVAILABLE.',
            errorCode: 'TRUST_AUTHORITY_UNAVAILABLE'
          });
        }

        if (!isAllowedBackupAlgorithm(input.algorithm)) {
          return Object.freeze({
            valid: false,
            trustScope: 'REJECTED',
            isProductionAuthoritative: false,
            keyId: input.publicKeyId,
            algorithm: String(input.algorithm),
            reason: `Disallowed backup signature algorithm '${String(input.algorithm)}'.`,
            errorCode: 'UNSUPPORTED_SIGNATURE_ALGORITHM'
          });
        }

        const key = params.getKeyRecord(input.publicKeyId);
        if (!key) {
          return Object.freeze({
            valid: false,
            trustScope: 'REJECTED',
            isProductionAuthoritative: false,
            keyId: input.publicKeyId,
            algorithm: input.algorithm,
            reason: `Unknown backup signing key '${input.publicKeyId}'.`,
            errorCode: 'UNKNOWN_KEY'
          });
        }

        if (key.producerId !== input.producerId) {
          return Object.freeze({
            valid: false,
            trustScope: 'REJECTED',
            isProductionAuthoritative: false,
            keyId: key.keyId,
            algorithm: input.algorithm,
            reason: `Producer mismatch: key '${key.keyId}' belongs to '${key.producerId}', got '${input.producerId}'.`,
            errorCode: 'PRODUCER_MISMATCH'
          });
        }

        if (key.status === 'REVOKED') {
          return Object.freeze({
            valid: false,
            trustScope: 'REJECTED',
            isProductionAuthoritative: false,
            keyId: key.keyId,
            algorithm: input.algorithm,
            reason: `Backup signing key '${key.keyId}' is REVOKED.`,
            errorCode: 'KEY_REVOKED'
          });
        }

        if (key.status === 'EXPIRED') {
          return Object.freeze({
            valid: false,
            trustScope: 'REJECTED',
            isProductionAuthoritative: false,
            keyId: key.keyId,
            algorithm: input.algorithm,
            reason: `Backup signing key '${key.keyId}' is EXPIRED.`,
            errorCode: 'KEY_EXPIRED'
          });
        }

        if (!key.allowedAlgorithms.includes(input.algorithm)) {
          return Object.freeze({
            valid: false,
            trustScope: 'REJECTED',
            isProductionAuthoritative: false,
            keyId: key.keyId,
            algorithm: input.algorithm,
            reason: `Algorithm '${input.algorithm}' is not permitted for key '${key.keyId}'.`,
            errorCode: 'ALGORITHM_NOT_ALLOWED'
          });
        }

        const evalMs = input.evaluationTimeMs ?? Date.parse(input.signedAt);
        const validFromMs = Date.parse(key.validFrom);
        const validUntilMs = Date.parse(key.validUntil);
        if (!Number.isFinite(evalMs) || !Number.isFinite(validFromMs) || !Number.isFinite(validUntilMs)) {
          return Object.freeze({
            valid: false,
            trustScope: 'REJECTED',
            isProductionAuthoritative: false,
            keyId: key.keyId,
            algorithm: input.algorithm,
            reason: 'Invalid key validity window or evaluation timestamp.',
            errorCode: 'INVALID_TIME_WINDOW'
          });
        }
        if (evalMs < validFromMs || evalMs > validUntilMs) {
          return Object.freeze({
            valid: false,
            trustScope: 'REJECTED',
            isProductionAuthoritative: false,
            keyId: key.keyId,
            algorithm: input.algorithm,
            reason: `Key '${key.keyId}' is outside its validity window (${key.validFrom}..${key.validUntil}).`,
            errorCode: 'KEY_OUTSIDE_VALIDITY_WINDOW'
          });
        }

        const keyValidation = validatePublicKeyForAlgorithm(key.publicKeyPem, input.algorithm);
        if (!keyValidation.ok) {
          return Object.freeze({
            valid: false,
            trustScope: 'REJECTED',
            isProductionAuthoritative: false,
            keyId: key.keyId,
            algorithm: input.algorithm,
            reason: keyValidation.reason,
            errorCode: keyValidation.errorCode
          });
        }

        const sigBytes = Buffer.from(input.signatureBase64, 'base64');
        if (sigBytes.length === 0) {
          return Object.freeze({
            valid: false,
            trustScope: 'REJECTED',
            isProductionAuthoritative: false,
            keyId: key.keyId,
            algorithm: input.algorithm,
            reason: 'Decoded backup signature bytes are empty.',
            errorCode: 'EMPTY_SIGNATURE'
          });
        }

        const data = Buffer.from(input.canonicalString, 'utf8');
        const verified =
          input.algorithm === 'ED25519'
            ? crypto.verify(null, data, keyValidation.keyObject, sigBytes)
            : crypto.verify('sha256', data, keyValidation.keyObject, sigBytes);

        if (!verified) {
          return Object.freeze({
            valid: false,
            trustScope: 'REJECTED',
            isProductionAuthoritative: false,
            keyId: key.keyId,
            algorithm: input.algorithm,
            reason: 'Asymmetric backup signature mismatch over canonical payload.',
            errorCode: 'SIGNATURE_MISMATCH'
          });
        }

        return Object.freeze({
          valid: true,
          trustScope: isProductionAuthoritative ? 'PRODUCTION_TRUSTED' : 'TEST_ONLY',
          isProductionAuthoritative,
          keyId: key.keyId,
          algorithm: input.algorithm,
          reason: `${input.algorithm} signature verified with ${key.keyId} [payload ${input.payloadDigestSha256.slice(0, 12)}...]`
        });
      } catch (err) {
        return Object.freeze({
          valid: false,
          trustScope: 'REJECTED',
          isProductionAuthoritative: false,
          keyId: input.publicKeyId,
          algorithm: input.algorithm,
          reason: `Cryptographic verification exception: ${err instanceof Error ? err.message : String(err)}`,
          errorCode: 'VERIFICATION_EXCEPTION'
        });
      }
    }
  });
}

export interface TestOnlyBackupHarness {
  readonly authorityId: string;
  readonly producerId: string;
  readonly keyId: string;
  readonly algorithm: BackupSignatureAlgorithm;
  readonly publicKeyPem: string;
  readonly trustAuthority: TrustedProducerAuthority;
  readonly verifier: BackupSignatureVerifier;
  readonly isProductionAuthoritative: false;
  readonly environment: 'TEST_ONLY';
  signBackup(params: {
    backupId: string;
    content: string | Uint8Array;
    timestamp?: string;
    signedAt?: string;
    metadata?: Record<string, unknown>;
  }): BackupMetadata;
  revokeKey(): void;
}

/**
 * Isolated ephemeral TEST_ONLY backup signing & verification harness for unit,
 * adversarial, and simulated continuity suites.
 * Strictly incapable of asserting production authority.
 */
export function createTestOnlyBackupHarness(options?: {
  authorityId?: string;
  producerId?: string;
  keyId?: string;
  algorithm?: BackupSignatureAlgorithm;
}): TestOnlyBackupHarness {
  const authorityId = options?.authorityId ?? 'SECP-TEST-ONLY-BACKUP-AUTHORITY';
  const producerId = options?.producerId ?? 'secp-test-backup-producer';
  const keyId = options?.keyId ?? 'test-backup-key-01';
  const algorithm: BackupSignatureAlgorithm = options?.algorithm ?? 'ED25519';

  const keyPair =
    algorithm === 'ED25519'
      ? crypto.generateKeyPairSync('ed25519')
      : crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

  const publicKeyPem = keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const trustAuthority = TrustedProducerAuthority.createEphemeralTestAuthority(authorityId);
  let keyStatus: TrustedKeyStatus = 'ACTIVE';

  const keyStore = new Map<string, BackupPublicKeyEntry>([
    [
      keyId,
      {
        keyId,
        producerId,
        publicKeyPem,
        allowedAlgorithms: [algorithm],
        validFrom: '2020-01-01T00:00:00.000Z',
        validUntil: '2035-12-31T23:59:59.999Z',
        status: keyStatus
      }
    ]
  ]);

  const verifier = createBackupSignatureVerifier({
    verifierId: `backup-verifier-${keyId}`,
    trustAuthority,
    getKeyRecord: (id) => {
      const entry = keyStore.get(id);
      if (!entry) return undefined;
      return { ...entry, status: keyStatus };
    }
  });

  return Object.freeze({
    authorityId,
    producerId,
    keyId,
    algorithm,
    publicKeyPem,
    trustAuthority,
    verifier,
    isProductionAuthoritative: false as const,
    environment: 'TEST_ONLY' as const,
    signBackup(params: Parameters<TestOnlyBackupHarness['signBackup']>[0]) {
      return createSignedBackup({
        backupId: params.backupId,
        content: params.content,
        timestamp: params.timestamp,
        signedAt: params.signedAt,
        metadata: params.metadata,
        privateKeyPem,
        algorithm,
        publicKeyId: keyId,
        producerId
      });
    },
    revokeKey() {
      keyStatus = 'REVOKED';
    }
  });
}
