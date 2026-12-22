/**
 * SECP Industrial OS v3 — External KMS / HSM Signer Adapter (Node-only)
 *
 * Provides a strict, provider-agnostic interface for asymmetric signing & verification
 * (ED25519 and ECDSA-P256-SHA256 ONLY — zero HMAC, HS256, RSA-SHA1, or NONE).
 *
 * Security invariants:
 * - Zero hardcoded keys, secrets, or credentials anywhere in source.
 * - Unconfigured external KMS fails closed with `UNAVAILABLE` (no silent fallback to local keys).
 * - Local ephemeral PEM signers are strictly labeled `environment: 'TEST_ONLY'` and
 *   `isProductionAuthoritative: false` so they can never elevate production trust.
 * - Does NOT relax `CanonicalAuthorityBrand`, `TrustedProducerAuthority`, or Gate350.
 */

import crypto from 'crypto';
import {
  ALLOWED_PRODUCER_ALGORITHMS,
  type AllowedProducerAlgorithm,
} from './TrustedProducerAuthorityTypes.ts';

export type KmsProviderType = 'GOOGLE_CLOUD_KMS' | 'LOCAL_TEST_ONLY_PEM' | 'UNCONFIGURED';
export type SignerEnvironment = 'PRODUCTION' | 'TEST_ONLY';

export interface SignDigestResult {
  readonly ok: boolean;
  readonly status: 'SIGNED' | 'UNAVAILABLE' | 'FAILED';
  readonly provider: KmsProviderType;
  readonly environment: SignerEnvironment;
  readonly isProductionAuthoritative: false | true;
  readonly keyId: string;
  readonly algorithm?: AllowedProducerAlgorithm;
  readonly publicKeyPem?: string;
  readonly keyFingerprintSha256?: string;
  readonly signatureBase64?: string;
  readonly errorCode?: 'KMS_NOT_CONFIGURED' | 'UNSUPPORTED_ALGORITHM' | 'KMS_REQUEST_FAILED' | 'INVALID_KEY';
  readonly errorMessage?: string;
}

export interface ExternalKmsSignerStatus {
  readonly provider: KmsProviderType;
  readonly configured: boolean;
  readonly environment: SignerEnvironment;
  readonly keyId: string | null;
  readonly algorithm: AllowedProducerAlgorithm | null;
  readonly externalAnchorVerified: boolean;
  readonly isProductionAuthoritative: boolean;
  readonly reason: string;
}

export interface ExternalKmsSignerPort {
  getStatus(): ExternalKmsSignerStatus;
  signCanonicalBytes(canonicalUtf8: string): Promise<SignDigestResult>;
  getPublicKeyInfo(): Promise<{
    ok: boolean;
    keyId: string;
    algorithm?: AllowedProducerAlgorithm;
    publicKeyPem?: string;
    keyFingerprintSha256?: string;
    errorMessage?: string;
  }>;
}

export function isAllowedAsymmetricAlgorithm(alg: unknown): alg is AllowedProducerAlgorithm {
  return typeof alg === 'string' && (ALLOWED_PRODUCER_ALGORITHMS as readonly string[]).includes(alg);
}

/**
 * Computes canonical SPKI DER SHA-256 fingerprint and validates algorithm/curve strictly.
 */
export function validateAndFingerprintPublicKey(
  publicKeyPem: string,
  algorithm: AllowedProducerAlgorithm
): { ok: true; keyObject: crypto.KeyObject; fingerprintSha256: string } | { ok: false; reason: string } {
  if (!isAllowedAsymmetricAlgorithm(algorithm)) {
    return { ok: false, reason: `Disallowed algorithm '${String(algorithm)}'. Allowed: ED25519, ECDSA-P256-SHA256.` };
  }
  if (typeof publicKeyPem !== 'string' || !publicKeyPem.includes('BEGIN PUBLIC KEY')) {
    return { ok: false, reason: 'Public key must be a valid SPKI PEM string.' };
  }
  try {
    const keyObject = crypto.createPublicKey(publicKeyPem);
    const keyType = keyObject.asymmetricKeyType;
    if (algorithm === 'ED25519' && keyType !== 'ed25519') {
      return { ok: false, reason: `Algorithm ED25519 requires 'ed25519' key, got '${String(keyType)}'.` };
    }
    if (algorithm === 'ECDSA-P256-SHA256') {
      const curve = keyObject.asymmetricKeyDetails?.namedCurve;
      if (keyType !== 'ec' || (curve !== 'prime256v1' && curve !== 'P-256')) {
        return {
          ok: false,
          reason: `Algorithm ECDSA-P256-SHA256 requires EC prime256v1/P-256 key, got '${String(keyType)}/${String(curve)}'.`,
        };
      }
    }
    const der = keyObject.export({ type: 'spki', format: 'der' });
    const fingerprintSha256 = crypto.createHash('sha256').update(der).digest('hex');
    return { ok: true, keyObject, fingerprintSha256 };
  } catch (err) {
    return { ok: false, reason: `Invalid public key PEM: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/**
 * Verifies a detached base64 asymmetric signature over canonical UTF-8 payload bytes.
 */
export function verifyDetachedCanonicalSignature(params: {
  canonicalUtf8: string;
  signatureBase64: string;
  publicKeyPem: string;
  algorithm: AllowedProducerAlgorithm;
}): { valid: boolean; fingerprintSha256?: string; reason?: string } {
  const keyCheck = validateAndFingerprintPublicKey(params.publicKeyPem, params.algorithm);
  if (!keyCheck.ok) {
    return { valid: false, reason: keyCheck.reason };
  }
  if (typeof params.signatureBase64 !== 'string' || params.signatureBase64.trim().length < 16) {
    return { valid: false, reason: 'Signature bytes are missing or too short.' };
  }
  let sigBytes: Buffer;
  try {
    sigBytes = Buffer.from(params.signatureBase64.trim(), 'base64');
    if (sigBytes.length === 0) {
      return { valid: false, reason: 'Decoded signature buffer is empty.' };
    }
  } catch {
    return { valid: false, reason: 'Signature is not valid base64.' };
  }

  try {
    const data = Buffer.from(params.canonicalUtf8, 'utf8');
    const valid =
      params.algorithm === 'ED25519'
        ? crypto.verify(null, data, keyCheck.keyObject, sigBytes)
        : crypto.verify('sha256', data, keyCheck.keyObject, sigBytes);
    return {
      valid,
      fingerprintSha256: keyCheck.fingerprintSha256,
      reason: valid ? undefined : 'Cryptographic signature verification failed.',
    };
  } catch (err) {
    return {
      valid: false,
      fingerprintSha256: keyCheck.fingerprintSha256,
      reason: `Signature verification error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export interface GoogleCloudKmsConfig {
  /** Full resource name: projects/{p}/locations/{l}/keyRings/{r}/cryptoKeys/{k}/cryptoKeyVersions/{v} */
  readonly keyVersionName?: string;
  /** Short-lived OAuth2 access token with cloudkms.signerVerifier permission (provided by runtime secret/ADC). */
  readonly accessToken?: string;
  readonly apiBaseUrl?: string;
  readonly fetchFn?: typeof fetch;
}

const KMS_RESOURCE_REGEX =
  /^projects\/[A-Za-z0-9._-]+\/locations\/[A-Za-z0-9._-]+\/keyRings\/[A-Za-z0-9._-]+\/cryptoKeys\/[A-Za-z0-9._-]+\/cryptoKeyVersions\/\d+$/;

/**
 * Production adapter for Google Cloud KMS / Cloud HSM asymmetric signing (EC_SIGN_P256_SHA256).
 * Strictly fails closed with UNAVAILABLE if keyVersionName or accessToken is missing or invalid.
 * Note: `externalAnchorVerified` remains false until an external CA root anchor is separately verified.
 */
export class GoogleCloudKmsSignerAdapter implements ExternalKmsSignerPort {
  private readonly keyVersionName: string;
  private readonly accessToken: string;
  private readonly apiBaseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly configured: boolean;

  constructor(config: GoogleCloudKmsConfig = {}) {
    this.keyVersionName = (config.keyVersionName ?? process.env['SECP_KMS_KEY_VERSION_NAME'] ?? '').trim();
    this.accessToken = (config.accessToken ?? process.env['SECP_KMS_ACCESS_TOKEN'] ?? '').trim();
    const rawBase = (config.apiBaseUrl ?? 'https://cloudkms.googleapis.com').trim().replace(/\/+$/, '');
    this.apiBaseUrl = rawBase.startsWith('https://') ? rawBase : 'https://cloudkms.googleapis.com';
    this.fetchFn = config.fetchFn ?? fetch;
    this.configured = Boolean(KMS_RESOURCE_REGEX.test(this.keyVersionName) && this.accessToken.length > 0);
  }

  public getStatus(): ExternalKmsSignerStatus {
    if (!this.configured) {
      return {
        provider: 'UNCONFIGURED',
        configured: false,
        environment: 'PRODUCTION',
        keyId: null,
        algorithm: null,
        externalAnchorVerified: false,
        isProductionAuthoritative: false,
        reason:
          'Google Cloud KMS/HSM is not configured. Provide SECP_KMS_KEY_VERSION_NAME and SECP_KMS_ACCESS_TOKEN at runtime.',
      };
    }
    return {
      provider: 'GOOGLE_CLOUD_KMS',
      configured: true,
      environment: 'PRODUCTION',
      keyId: this.keyVersionName,
      algorithm: 'ECDSA-P256-SHA256',
      externalAnchorVerified: false,
      isProductionAuthoritative: false,
      reason: 'Google Cloud KMS key version configured; external root CA anchor still required for full certification.',
    };
  }

  public async getPublicKeyInfo() {
    if (!this.configured) {
      return {
        ok: false,
        keyId: this.keyVersionName || 'UNCONFIGURED',
        errorMessage: 'Google Cloud KMS/HSM is not configured.',
      };
    }
    try {
      const url = `${this.apiBaseUrl}/v1/${this.keyVersionName}/publicKey`;
      const res = await this.fetchFn(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
        },
      });
      if (!res.ok) {
        return {
          ok: false,
          keyId: this.keyVersionName,
          errorMessage: `KMS publicKey request failed with HTTP ${res.status}.`,
        };
      }
      const data = (await res.json()) as { pem?: string; algorithm?: string };
      if (!data?.pem || data.algorithm !== 'EC_SIGN_P256_SHA256') {
        return {
          ok: false,
          keyId: this.keyVersionName,
          errorMessage: `Unsupported KMS algorithm '${String(data?.algorithm)}'; expected EC_SIGN_P256_SHA256.`,
        };
      }
      const check = validateAndFingerprintPublicKey(data.pem, 'ECDSA-P256-SHA256');
      if (!check.ok) {
        return { ok: false, keyId: this.keyVersionName, errorMessage: check.reason };
      }
      return {
        ok: true,
        keyId: this.keyVersionName,
        algorithm: 'ECDSA-P256-SHA256' as const,
        publicKeyPem: data.pem,
        keyFingerprintSha256: check.fingerprintSha256,
      };
    } catch (err) {
      return {
        ok: false,
        keyId: this.keyVersionName,
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public async signCanonicalBytes(canonicalUtf8: string): Promise<SignDigestResult> {
    if (!this.configured) {
      return {
        ok: false,
        status: 'UNAVAILABLE',
        provider: 'UNCONFIGURED',
        environment: 'PRODUCTION',
        isProductionAuthoritative: false,
        keyId: this.keyVersionName || 'UNCONFIGURED',
        errorCode: 'KMS_NOT_CONFIGURED',
        errorMessage: 'Google Cloud KMS/HSM signer is not configured.',
      };
    }
    try {
      const digestBase64 = crypto.createHash('sha256').update(canonicalUtf8, 'utf8').digest('base64');
      const url = `${this.apiBaseUrl}/v1/${this.keyVersionName}:asymmetricSign`;
      const res = await this.fetchFn(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          digest: { sha256: digestBase64 },
        }),
      });
      if (!res.ok) {
        return {
          ok: false,
          status: 'FAILED',
          provider: 'GOOGLE_CLOUD_KMS',
          environment: 'PRODUCTION',
          isProductionAuthoritative: false,
          keyId: this.keyVersionName,
          errorCode: 'KMS_REQUEST_FAILED',
          errorMessage: `KMS asymmetricSign failed with HTTP ${res.status}.`,
        };
      }
      const data = (await res.json()) as { signature?: string };
      if (!data?.signature) {
        return {
          ok: false,
          status: 'FAILED',
          provider: 'GOOGLE_CLOUD_KMS',
          environment: 'PRODUCTION',
          isProductionAuthoritative: false,
          keyId: this.keyVersionName,
          errorCode: 'KMS_REQUEST_FAILED',
          errorMessage: 'KMS asymmetricSign returned no signature.',
        };
      }
      const pub = await this.getPublicKeyInfo();
      return {
        ok: true,
        status: 'SIGNED',
        provider: 'GOOGLE_CLOUD_KMS',
        environment: 'PRODUCTION',
        isProductionAuthoritative: false,
        keyId: this.keyVersionName,
        algorithm: 'ECDSA-P256-SHA256',
        publicKeyPem: pub.publicKeyPem,
        keyFingerprintSha256: pub.keyFingerprintSha256,
        signatureBase64: data.signature,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'FAILED',
        provider: 'GOOGLE_CLOUD_KMS',
        environment: 'PRODUCTION',
        isProductionAuthoritative: false,
        keyId: this.keyVersionName,
        errorCode: 'KMS_REQUEST_FAILED',
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

/**
 * Explicit TEST_ONLY asymmetric signer for local/CI verification (never production-authoritative).
 */
export class LocalTestOnlyPemSignerAdapter implements ExternalKmsSignerPort {
  public readonly keyId: string;
  public readonly algorithm: AllowedProducerAlgorithm;
  public readonly publicKeyPem: string;
  public readonly keyFingerprintSha256: string;
  private readonly privateKeyObject: crypto.KeyObject;

  constructor(params: { keyId: string; algorithm: AllowedProducerAlgorithm; privateKeyPem?: string }) {
    if (!isAllowedAsymmetricAlgorithm(params.algorithm)) {
      throw new Error(`Unsupported test signer algorithm: ${String(params.algorithm)}`);
    }
    this.keyId = params.keyId;
    this.algorithm = params.algorithm;

    if (params.privateKeyPem) {
      this.privateKeyObject = crypto.createPrivateKey(params.privateKeyPem);
      const pubObj = crypto.createPublicKey(this.privateKeyObject);
      this.publicKeyPem = pubObj.export({ type: 'spki', format: 'pem' }).toString();
    } else if (params.algorithm === 'ED25519') {
      const pair = crypto.generateKeyPairSync('ed25519');
      this.privateKeyObject = pair.privateKey;
      this.publicKeyPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    } else {
      const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      this.privateKeyObject = pair.privateKey;
      this.publicKeyPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    }

    const check = validateAndFingerprintPublicKey(this.publicKeyPem, this.algorithm);
    if (!check.ok) {
      throw new Error(check.reason);
    }
    this.keyFingerprintSha256 = check.fingerprintSha256;
  }

  public getStatus(): ExternalKmsSignerStatus {
    return {
      provider: 'LOCAL_TEST_ONLY_PEM',
      configured: true,
      environment: 'TEST_ONLY',
      keyId: this.keyId,
      algorithm: this.algorithm,
      externalAnchorVerified: false,
      isProductionAuthoritative: false,
      reason: 'Ephemeral TEST_ONLY asymmetric key pair; never valid for production certification.',
    };
  }

  public async getPublicKeyInfo() {
    return {
      ok: true,
      keyId: this.keyId,
      algorithm: this.algorithm,
      publicKeyPem: this.publicKeyPem,
      keyFingerprintSha256: this.keyFingerprintSha256,
    };
  }

  public async signCanonicalBytes(canonicalUtf8: string): Promise<SignDigestResult> {
    const data = Buffer.from(canonicalUtf8, 'utf8');
    const sig =
      this.algorithm === 'ED25519'
        ? crypto.sign(null, data, this.privateKeyObject)
        : crypto.sign('sha256', data, this.privateKeyObject);

    return {
      ok: true,
      status: 'SIGNED',
      provider: 'LOCAL_TEST_ONLY_PEM',
      environment: 'TEST_ONLY',
      isProductionAuthoritative: false,
      keyId: this.keyId,
      algorithm: this.algorithm,
      publicKeyPem: this.publicKeyPem,
      keyFingerprintSha256: this.keyFingerprintSha256,
      signatureBase64: sig.toString('base64'),
    };
  }
}

export function createConfiguredExternalKmsSigner(): ExternalKmsSignerPort {
  return new GoogleCloudKmsSignerAdapter();
}
