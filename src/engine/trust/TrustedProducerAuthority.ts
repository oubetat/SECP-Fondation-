/**
 * SECP Industrial OS v2 — Canonical Trusted Producer Registry & Cryptographic Trust Authority (Node-only)
 *
 * Mission: SECP-TRUSTED-PRODUCER-AND-CRYPTOGRAPHIC-TRUST-AUTHORITY-IMPLEMENTATION-001
 *
 * ARCHITECTURAL & SECURITY CONTRACT:
 * - Zero hardcoded production-trusted keys or implicit trust.
 * - Strictly separates:
 *     (a) cryptographic signature validity (`verifySignature`), and
 *     (b) producer registration, status, revocation, and scope authorization (`verifyOrigin`).
 * - Current revocation policy ALWAYS overrides historical verification (even for ROTATED keys).
 * - Rejects algorithm downgrade (symmetric HMAC/HS256, NONE, RSA-SHA1, or mismatched key type/curve).
 * - Binds asymmetric signature to a deterministic canonical payload covering evidence ID, schema,
 *   subject/revision, artifact hash, provenance/producer, canonicalization/integrity digests,
 *   verification metadata, claims, computation, inputs, lineage, createdAt, metadata, and signing envelope.
 * - Test-only ephemeral instances carry `environment: 'TEST_ONLY'`, `backendStatus: 'TEST_ONLY'`,
 *   and `isProductionAuthoritative: false` so they can never be promoted to production certification.
 * - Default production instance (`UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY`) is unprovisioned
 *   (`backendStatus: 'UNAVAILABLE'`) because no external PKI/KMS/HSM exists in this runtime.
 */

import * as crypto from 'crypto';
import type { EngineeringEvidence, EvidenceSignature } from '../evidence/EngineeringEvidenceTypes';
import type { VerificationCheck } from '../evidence/EvidenceVerificationTypes';
import {
  ALLOWED_PRODUCER_ALGORITHMS,
  type AllowedProducerAlgorithm,
  type EvidenceTrustAuthorityPort,
  type EvidenceTrustVerificationOptions,
  type TrustBackendStatus,
  type TrustEnvironmentScope,
  type TrustedKeyStatus,
  type TrustedProducerAuthorityStatus,
  type TrustedProducerKeyRecord,
  type TrustedProducerRecord
} from './TrustedProducerAuthorityTypes';
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority,
  registerCanonicalAuthorityBrand,
  type CanonicalAuthorityBrandRecord
} from './CanonicalAuthorityBrand';

export {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority,
  type CanonicalAuthorityBrandRecord
};

export const CANONICAL_SIGNING_PAYLOAD_VERSION = 'SECP-EVIDENCE-SIGN-V1';

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

export interface CanonicalSigningEnvelopeInput {
  readonly algorithm: string;
  readonly publicKeyId: string;
  readonly signedAt: string;
  readonly producerId: string;
}

export interface CanonicalEvidenceSigningPayload {
  readonly payloadVersion: typeof CANONICAL_SIGNING_PAYLOAD_VERSION;
  readonly payloadObject: Record<string, unknown>;
  readonly canonicalString: string;
  readonly payloadDigestSha256: string;
}

function isAllowedAlgorithm(alg: unknown): alg is AllowedProducerAlgorithm {
  return typeof alg === 'string' && (ALLOWED_PRODUCER_ALGORITHMS as readonly string[]).includes(alg);
}

function parseIsoTimestampMs(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Deterministic recursive canonical JSON serializer (sorted keys, undefined omitted).
 * Rejects circular references, non-finite numbers, invalid Dates, and unsupported values
 * to prevent ambiguous signing representations or silent data loss.
 */
export function canonicalizeForSigning(value: unknown): string {
  const activeAncestors = new WeakSet<object>();

  const normalize = (v: unknown): unknown => {
    if (v === null) return null;
    if (typeof v === 'boolean' || typeof v === 'string') return v;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) {
        throw new Error(`Non-finite number encountered in canonical signing payload: ${String(v)}`);
      }
      return Object.is(v, -0) ? 0 : v;
    }
    if (v instanceof Date) {
      const ms = v.getTime();
      if (!Number.isFinite(ms)) {
        throw new Error('Invalid Date encountered in canonical signing payload');
      }
      return v.toISOString();
    }
    if (Array.isArray(v)) {
      if (activeAncestors.has(v)) {
        throw new Error('Circular reference encountered in canonical signing payload');
      }
      activeAncestors.add(v);
      try {
        return v.map(item => (item === undefined ? null : normalize(item)));
      } finally {
        activeAncestors.delete(v);
      }
    }
    if (typeof v === 'object') {
      if (activeAncestors.has(v)) {
        throw new Error('Circular reference encountered in canonical signing payload');
      }
      activeAncestors.add(v);
      try {
        const sorted: Record<string, unknown> = {};
        const keys = Object.keys(v as Record<string, unknown>).sort();
        for (const key of keys) {
          const propVal = (v as Record<string, unknown>)[key];
          if (propVal !== undefined) {
            sorted[key] = normalize(propVal);
          }
        }
        return sorted;
      } finally {
        activeAncestors.delete(v);
      }
    }
    throw new Error(`Unsupported value type in canonical signing payload: ${typeof v}`);
  };

  return JSON.stringify(normalize(value));
}

/**
 * Computes canonical SPKI DER SHA-256 fingerprint for an asymmetric public key PEM.
 */
export function computePublicKeyFingerprintSha256(publicKeyPem: string): string {
  const keyObj = crypto.createPublicKey(publicKeyPem);
  const der = keyObj.export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha256').update(der).digest('hex');
}

function validatePublicKeyMatchesAlgorithm(publicKeyPem: string, algorithm: AllowedProducerAlgorithm): {
  ok: boolean;
  keyObject?: crypto.KeyObject;
  reason?: string;
} {
  try {
    const keyObject = crypto.createPublicKey(publicKeyPem);
    const keyType = keyObject.asymmetricKeyType;
    if (algorithm === 'ECDSA-P256-SHA256') {
      if (keyType !== 'ec') {
        return { ok: false, reason: `Algorithm ECDSA-P256-SHA256 requires 'ec' key, got '${String(keyType)}'` };
      }
      const curve = keyObject.asymmetricKeyDetails?.namedCurve;
      if (curve !== 'prime256v1' && curve !== 'P-256') {
        return { ok: false, reason: `Algorithm ECDSA-P256-SHA256 requires curve prime256v1/P-256, got '${String(curve)}'` };
      }
      return { ok: true, keyObject };
    }
    if (algorithm === 'ED25519') {
      if (keyType !== 'ed25519') {
        return { ok: false, reason: `Algorithm ED25519 requires 'ed25519' key, got '${String(keyType)}'` };
      }
      return { ok: true, keyObject };
    }
    return { ok: false, reason: `Disallowed signature algorithm: ${String(algorithm)}` };
  } catch (err: any) {
    return { ok: false, reason: `Invalid public key PEM: ${err?.message || String(err)}` };
  }
}

/**
 * Builds the complete deterministic canonical signing payload bound to:
 * evidence ID, type, schemaVersion, subject/revision, artifact & hash, provenance/producer,
 * canonicalization & integrity digests, verification status & checks, claims, computation,
 * inputs, lineage, createdAt, metadata, and signing envelope (excluding signature bytes).
 */
export function buildCanonicalEvidenceSigningPayload(
  evidence: EngineeringEvidence,
  envelopeOverride?: CanonicalSigningEnvelopeInput
): CanonicalEvidenceSigningPayload {
  if (!evidence || typeof evidence !== 'object') {
    throw new Error('Cannot build canonical signing payload: evidence object is missing');
  }
  const sig = evidence.signature;
  const signingEnvelope: CanonicalSigningEnvelopeInput = envelopeOverride ?? {
    algorithm: sig?.algorithm || '',
    publicKeyId: sig?.publicKeyId || '',
    signedAt: sig?.signedAt || '',
    producerId: evidence.provenance?.producer?.id || ''
  };

  const payloadObject: Record<string, unknown> = {
    payloadVersion: CANONICAL_SIGNING_PAYLOAD_VERSION,
    evidenceId: evidence.evidenceId,
    evidenceType: evidence.evidenceType,
    schemaVersion: evidence.schemaVersion,
    subject: evidence.subject,
    artifact: evidence.artifact,
    provenance: evidence.provenance,
    canonicalization: evidence.canonicalization,
    integrity: evidence.integrity,
    verification: evidence.verification,
    claims: evidence.claims,
    computation: evidence.computation,
    inputs: evidence.inputs,
    lineage: evidence.lineage,
    createdAt: evidence.createdAt,
    metadata: evidence.metadata,
    signingEnvelope: {
      algorithm: signingEnvelope.algorithm,
      publicKeyId: signingEnvelope.publicKeyId,
      signedAt: signingEnvelope.signedAt,
      producerId: signingEnvelope.producerId
    }
  };

  const canonicalString = canonicalizeForSigning(payloadObject);
  const payloadDigestSha256 = crypto.createHash('sha256').update(canonicalString, 'utf8').digest('hex');

  return {
    payloadVersion: CANONICAL_SIGNING_PAYLOAD_VERSION,
    payloadObject,
    canonicalString,
    payloadDigestSha256
  };
}

/**
 * Signs an EngineeringEvidence object with an asymmetric private key over the canonical payload.
 * Never embeds or stores private keys anywhere in the repository or registry.
 */
export function signEvidenceWithPrivateKey(
  evidence: EngineeringEvidence,
  params: {
    privateKeyPem: string;
    algorithm: AllowedProducerAlgorithm;
    publicKeyId: string;
    signedAt: string;
    producerId?: string;
  }
): EvidenceSignature {
  if (!isAllowedAlgorithm(params.algorithm)) {
    throw new Error(`Unsupported or disallowed signing algorithm: ${String(params.algorithm)}`);
  }
  const producerId = params.producerId ?? evidence.provenance?.producer?.id ?? '';
  if (!producerId) {
    throw new Error('Cannot sign evidence without provenance.producer.id');
  }
  const { canonicalString } = buildCanonicalEvidenceSigningPayload(evidence, {
    algorithm: params.algorithm,
    publicKeyId: params.publicKeyId,
    signedAt: params.signedAt,
    producerId
  });
  const data = Buffer.from(canonicalString, 'utf8');
  const privateKey = crypto.createPrivateKey(params.privateKeyPem);

  let signatureBytes: Buffer;
  if (params.algorithm === 'ED25519') {
    signatureBytes = crypto.sign(null, data, privateKey);
  } else {
    signatureBytes = crypto.sign('sha256', data, privateKey);
  }

  return Object.freeze({
    signature: signatureBytes.toString('base64'),
    algorithm: params.algorithm,
    publicKeyId: params.publicKeyId,
    signedAt: params.signedAt
  });
}

function deepFreezeRecord<T>(obj: T): T {
  return Object.freeze(obj);
}

// Canonical authority WeakMap branding is hosted in browser-safe ./CanonicalAuthorityBrand.ts

export interface TrustedProducerAuthorityConfig {
  readonly authorityId: string;
  readonly environment: TrustEnvironmentScope;
  readonly backendStatus: TrustBackendStatus;
  /**
   * Must remain false in runtimes without a verified external PKI/KMS/HSM root anchor.
   */
  readonly externalRootAnchorVerified?: boolean;
  readonly reason?: string;
}

export class TrustedProducerAuthority implements EvidenceTrustAuthorityPort {
  public readonly authorityId: string;
  public readonly environment: TrustEnvironmentScope;
  public readonly backendStatus: TrustBackendStatus;
  private readonly externalRootAnchorVerified: boolean;
  private readonly statusReason: string;

  private readonly producers = new Map<string, TrustedProducerRecord>();
  private readonly keyFingerprintOwner = new Map<string, string>();

  constructor(config: TrustedProducerAuthorityConfig) {
    if (!config || typeof config.authorityId !== 'string' || config.authorityId.trim() === '') {
      throw new Error('authorityId is required for TrustedProducerAuthority');
    }
    if (config.environment !== 'PRODUCTION' && config.environment !== 'TEST_ONLY') {
      throw new Error(`Invalid trust authority environment scope: '${String(config.environment)}'`);
    }
    if (config.environment === 'TEST_ONLY' && config.backendStatus !== 'TEST_ONLY') {
      throw new Error(
        `Security violation: TEST_ONLY authority '${config.authorityId}' must use backendStatus='TEST_ONLY'`
      );
    }
    if (
      config.environment === 'PRODUCTION' &&
      (config.backendStatus === 'PROVISIONED' || config.externalRootAnchorVerified === true)
    ) {
      throw new Error(
        `Security violation: Cannot self-declare PROVISIONED or externally anchored PRODUCTION authority '${config.authorityId}' without verified external PKI/KMS/HSM infrastructure.`
      );
    }
    if (config.environment === 'PRODUCTION' && config.backendStatus !== 'UNAVAILABLE') {
      throw new Error(
        `Security violation: PRODUCTION authority '${config.authorityId}' must fail closed to backendStatus='UNAVAILABLE' in this unprovisioned runtime.`
      );
    }

    this.authorityId = config.authorityId;
    this.environment = config.environment;
    this.backendStatus = config.backendStatus;
    this.externalRootAnchorVerified = false;
    this.statusReason =
      config.reason ||
      (this.backendStatus === 'UNAVAILABLE'
        ? 'No external PKI/KMS/HSM trust authority is provisioned in this runtime.'
        : 'Isolated ephemeral TEST_ONLY trust authority; NOT valid for production certification.');

    registerCanonicalAuthorityBrand(this, {
      authorityId: this.authorityId,
      environment: this.environment,
      backendStatus: this.backendStatus,
      externalRootAnchorVerified: this.externalRootAnchorVerified
    });
    Object.freeze(this);
  }

  public get isProductionAuthoritative(): boolean {
    return (
      this.environment === 'PRODUCTION' &&
      this.backendStatus === 'PROVISIONED' &&
      this.externalRootAnchorVerified &&
      this.producers.size > 0
    );
  }

  /**
   * Registers a trusted producer and validates every public key, fingerprint, algorithm, and validity window.
   * Throws fail-closed on invalid configuration, wildcard scopes, disallowed algorithms, or cross-producer key reuse.
   */
  public registerProducer(record: TrustedProducerRecord): void {
    if (this.backendStatus === 'UNAVAILABLE') {
      throw new Error('Cannot register producer on an UNAVAILABLE trust authority backend');
    }
    if (!record || typeof record.producerId !== 'string' || record.producerId.trim() === '') {
      throw new Error('producerId must be a non-empty string');
    }
    if (this.producers.has(record.producerId)) {
      throw new Error(`Producer '${record.producerId}' is already registered`);
    }
    if (!record.producerType || (record.producerType as string) === 'UNKNOWN') {
      throw new Error(`Producer '${record.producerId}' must specify a concrete non-UNKNOWN producerType`);
    }
    if (!Array.isArray(record.allowedScopes) || record.allowedScopes.length === 0) {
      throw new Error(`Producer '${record.producerId}' must declare explicit non-empty allowedScopes`);
    }
    for (const scope of record.allowedScopes) {
      if (typeof scope !== 'string' || scope.trim() === '' || scope.trim() === '*') {
        throw new Error(`Producer '${record.producerId}' contains invalid or wildcard scope '${String(scope)}'`);
      }
    }
    if (!Array.isArray(record.keys) || record.keys.length === 0) {
      throw new Error(`Producer '${record.producerId}' must include at least one public key record`);
    }

    const validatedKeys: TrustedProducerKeyRecord[] = [];
    const seenKeyIds = new Set<string>();
    const pendingFingerprints: string[] = [];

    for (const key of record.keys) {
      this.validateKeyRecord(record.producerId, key, seenKeyIds);
      seenKeyIds.add(key.keyId);
      pendingFingerprints.push(key.fingerprintSha256);
      validatedKeys.push(
        deepFreezeRecord({
          ...key,
          allowedAlgorithms: Object.freeze([...key.allowedAlgorithms])
        })
      );
    }

    for (const fp of pendingFingerprints) {
      this.keyFingerprintOwner.set(fp, record.producerId);
    }

    this.producers.set(
      record.producerId,
      deepFreezeRecord({
        ...record,
        allowedScopes: Object.freeze([...record.allowedScopes]),
        keys: Object.freeze(validatedKeys),
        metadata: record.metadata ? Object.freeze({ ...record.metadata }) : undefined
      })
    );
  }

  private validateKeyRecord(
    producerId: string,
    key: TrustedProducerKeyRecord,
    seenKeyIds: Set<string>
  ): void {
    if (!key || typeof key.keyId !== 'string' || key.keyId.trim() === '') {
      throw new Error(`Producer '${producerId}' has key with missing keyId`);
    }
    if (seenKeyIds.has(key.keyId)) {
      throw new Error(`Duplicate keyId '${key.keyId}' under producer '${producerId}'`);
    }
    if (!Array.isArray(key.allowedAlgorithms) || key.allowedAlgorithms.length === 0) {
      throw new Error(`Key '${key.keyId}' must specify allowedAlgorithms`);
    }
    for (const alg of key.allowedAlgorithms) {
      if (!isAllowedAlgorithm(alg)) {
        throw new Error(`Key '${key.keyId}' specifies disallowed algorithm '${String(alg)}'`);
      }
      const keyCheck = validatePublicKeyMatchesAlgorithm(key.publicKeyPem, alg);
      if (!keyCheck.ok) {
        throw new Error(`Key '${key.keyId}' public key mismatch: ${keyCheck.reason}`);
      }
    }
    if (!SHA256_HEX_REGEX.test(key.fingerprintSha256)) {
      throw new Error(`Key '${key.keyId}' fingerprintSha256 must be a lowercase 64-char hex SHA-256 digest`);
    }
    const computedFingerprint = computePublicKeyFingerprintSha256(key.publicKeyPem);
    if (computedFingerprint !== key.fingerprintSha256) {
      throw new Error(
        `Key '${key.keyId}' fingerprintSha256 mismatch (expected ${computedFingerprint}, got ${key.fingerprintSha256})`
      );
    }
    const existingOwner = this.keyFingerprintOwner.get(computedFingerprint);
    if (existingOwner && existingOwner !== producerId) {
      throw new Error(
        `Key fingerprint '${computedFingerprint}' is already bound to producer '${existingOwner}' and cannot be reused by '${producerId}'`
      );
    }
    const validFromMs = parseIsoTimestampMs(key.validFrom);
    const validUntilMs = parseIsoTimestampMs(key.validUntil);
    if (validFromMs === null || validUntilMs === null || validFromMs >= validUntilMs) {
      throw new Error(`Key '${key.keyId}' must have valid ISO-8601 validFrom < validUntil`);
    }
  }

  public revokeKey(producerId: string, keyId: string, reason: string, revokedAtIso?: string): void {
    const producer = this.producers.get(producerId);
    if (!producer) {
      throw new Error(`Unknown producer '${producerId}'`);
    }
    const targetIdx = producer.keys.findIndex(k => k.keyId === keyId);
    if (targetIdx === -1) {
      throw new Error(`Unknown keyId '${keyId}' for producer '${producerId}'`);
    }
    if (producer.keys[targetIdx].status === 'REVOKED') {
      throw new Error(`Key '${keyId}' for producer '${producerId}' is already REVOKED; refusing to overwrite revocation audit trail`);
    }
    const revokedAt = revokedAtIso ?? new Date().toISOString();
    const updatedKeys = producer.keys.map((k, idx) =>
      idx === targetIdx
        ? deepFreezeRecord({
            ...k,
            status: 'REVOKED' as TrustedKeyStatus,
            revokedAt,
            revocationReason: reason || 'Revoked by trust authority'
          })
        : k
    );
    this.producers.set(
      producerId,
      deepFreezeRecord({
        ...producer,
        keys: Object.freeze(updatedKeys)
      })
    );
  }

  public revokeProducer(producerId: string, reason: string, revokedAtIso?: string): void {
    const producer = this.producers.get(producerId);
    if (!producer) {
      throw new Error(`Unknown producer '${producerId}'`);
    }
    const revokedAt = revokedAtIso ?? new Date().toISOString();
    this.producers.set(
      producerId,
      deepFreezeRecord({
        ...producer,
        status: 'REVOKED',
        revokedAt,
        revocationReason: reason || 'Producer revoked by trust authority'
      })
    );
  }

  public suspendProducer(producerId: string, reason: string): void {
    const producer = this.producers.get(producerId);
    if (!producer) {
      throw new Error(`Unknown producer '${producerId}'`);
    }
    if (producer.status === 'REVOKED') {
      throw new Error(`Cannot suspend already REVOKED producer '${producerId}'`);
    }
    this.producers.set(
      producerId,
      deepFreezeRecord({
        ...producer,
        status: 'SUSPENDED',
        revocationReason: reason || 'Producer suspended'
      })
    );
  }

  /**
   * Rotates a producer's key: transitions oldKeyId to ROTATED (unless already REVOKED)
   * and registers the new ACTIVE key. Never un-revokes a revoked key.
   */
  public rotateKey(producerId: string, oldKeyId: string, newKey: TrustedProducerKeyRecord): void {
    const producer = this.producers.get(producerId);
    if (!producer) {
      throw new Error(`Unknown producer '${producerId}'`);
    }
    if (producer.status === 'REVOKED') {
      throw new Error(`Cannot rotate key for REVOKED producer '${producerId}'`);
    }
    const oldIdx = producer.keys.findIndex(k => k.keyId === oldKeyId);
    if (oldIdx === -1) {
      throw new Error(`Unknown oldKeyId '${oldKeyId}' for producer '${producerId}'`);
    }
    const existingIds = new Set(producer.keys.map(k => k.keyId));
    this.validateKeyRecord(producerId, newKey, existingIds);

    const updatedOldKey =
      producer.keys[oldIdx].status === 'REVOKED'
        ? producer.keys[oldIdx]
        : deepFreezeRecord({
            ...producer.keys[oldIdx],
            status: 'ROTATED' as TrustedKeyStatus
          });

    const frozenNewKey = deepFreezeRecord({
      ...newKey,
      allowedAlgorithms: Object.freeze([...newKey.allowedAlgorithms])
    });

    const updatedKeys = producer.keys.map((k, idx) => (idx === oldIdx ? updatedOldKey : k));
    updatedKeys.push(frozenNewKey);

    this.keyFingerprintOwner.set(frozenNewKey.fingerprintSha256, producerId);
    this.producers.set(
      producerId,
      deepFreezeRecord({
        ...producer,
        keys: Object.freeze(updatedKeys)
      })
    );
  }

  public getProducer(producerId: string): TrustedProducerRecord | undefined {
    return this.producers.get(producerId);
  }

  /**
   * Verifies producer identity, lifecycle status, revocation, and scope authorization.
   * Strictly separated from cryptographic signature verification.
   */
  public verifyOrigin(
    evidence: EngineeringEvidence,
    _options?: EvidenceTrustVerificationOptions
  ): VerificationCheck {
    const producerClaim = evidence?.provenance?.producer;
    if (!producerClaim || typeof producerClaim.id !== 'string' || producerClaim.id.trim() === '') {
      return {
        status: 'FAIL',
        executed: true,
        reason: 'Missing producer identity',
        method: 'TRUSTED_PRODUCER_REGISTRY'
      };
    }

    if (producerClaim.type === 'UNKNOWN') {
      return {
        status: 'UNPROVEN',
        executed: true,
        reason: 'Producer type is UNKNOWN; origin cannot be verified',
        observed: `${producerClaim.type}:${producerClaim.id}`,
        method: 'TRUSTED_PRODUCER_REGISTRY'
      };
    }

    if (this.backendStatus === 'UNAVAILABLE') {
      return {
        status: 'UNPROVEN',
        executed: true,
        reason: `Trust authority backend is UNAVAILABLE (${this.statusReason})`,
        observed: `${producerClaim.type}:${producerClaim.id}`,
        method: 'TRUSTED_PRODUCER_REGISTRY'
      };
    }

    const producer = this.producers.get(producerClaim.id);
    if (!producer) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Unknown or unregistered producer: '${producerClaim.id}'`,
        observed: `${producerClaim.type}:${producerClaim.id}`,
        method: 'TRUSTED_PRODUCER_REGISTRY'
      };
    }

    if (producer.producerType !== producerClaim.type) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Producer type mismatch for '${producer.producerId}': expected '${producer.producerType}', got '${producerClaim.type}'`,
        expected: producer.producerType,
        observed: producerClaim.type,
        method: 'TRUSTED_PRODUCER_REGISTRY'
      };
    }

    if (producer.status === 'REVOKED') {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Producer '${producer.producerId}' is REVOKED (${producer.revocationReason || 'revoked'})`,
        expected: 'ACTIVE',
        observed: 'REVOKED',
        method: 'TRUSTED_PRODUCER_REGISTRY'
      };
    }

    if (producer.status === 'SUSPENDED') {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Producer '${producer.producerId}' is SUSPENDED (${producer.revocationReason || 'suspended'})`,
        expected: 'ACTIVE',
        observed: 'SUSPENDED',
        method: 'TRUSTED_PRODUCER_REGISTRY'
      };
    }

    const scope = evidence.evidenceType;
    if (!scope || !producer.allowedScopes.includes(scope)) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Producer '${producer.producerId}' is not authorized for evidence scope '${String(scope)}'`,
        expected: producer.allowedScopes.join(','),
        observed: String(scope),
        method: 'TRUSTED_PRODUCER_REGISTRY'
      };
    }

    return {
      status: 'PASS',
      executed: true,
      reason:
        this.environment === 'TEST_ONLY'
          ? `Authorized producer '${producer.producerId}' verified in TEST_ONLY trust scope (non-production)`
          : `Authorized producer '${producer.producerId}' verified for scope '${scope}'`,
      expected: producer.producerId,
      observed: `${producer.producerType}:${producer.producerId}`,
      method: `TRUSTED_PRODUCER_REGISTRY:${this.environment}`
    };
  }

  /**
   * Verifies cryptographic signature validity bound to the canonical evidence signing payload.
   * Evaluates revocation, expiry, algorithm policy, metadata consistency, and key lifecycle at verification time.
   *
   * Note on determinism: `options.evaluationTimeMs` defaults to `Date.now()`. Callers performing
   * deterministic historical replay MUST pass an explicit `options.evaluationTimeMs`.
   */
  public verifySignature(
    evidence: EngineeringEvidence,
    options?: EvidenceTrustVerificationOptions
  ): VerificationCheck {
    const sig = evidence?.signature as (EvidenceSignature & Record<string, unknown>) | undefined;
    if (!sig) {
      return {
        status: 'UNPROVEN',
        executed: false,
        reason: 'No signature present on evidence object'
      };
    }

    if (this.backendStatus === 'UNAVAILABLE') {
      return {
        status: 'UNPROVEN',
        executed: true,
        reason: `Cryptographic trust backend is UNAVAILABLE (${this.statusReason})`,
        method: sig.algorithm
      };
    }

    // Basic signature envelope completeness
    if (
      typeof sig.signature !== 'string' ||
      sig.signature.trim() === '' ||
      typeof sig.publicKeyId !== 'string' ||
      sig.publicKeyId.trim() === '' ||
      typeof sig.algorithm !== 'string' ||
      sig.algorithm.trim() === '' ||
      typeof sig.signedAt !== 'string' ||
      sig.signedAt.trim() === ''
    ) {
      return {
        status: 'FAIL',
        executed: true,
        reason: 'Malformed signature envelope: missing signature, algorithm, publicKeyId, or signedAt',
        method: typeof sig.algorithm === 'string' ? sig.algorithm : undefined
      };
    }

    // Anti-downgrade: reject non-asymmetric or disallowed algorithms immediately
    if (!isAllowedAlgorithm(sig.algorithm)) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Disallowed or downgraded signature algorithm '${sig.algorithm}'. Allowed: ${ALLOWED_PRODUCER_ALGORITHMS.join(', ')}`,
        expected: ALLOWED_PRODUCER_ALGORITHMS.join('|'),
        observed: sig.algorithm,
        method: sig.algorithm
      };
    }

    const signedAtMs = parseIsoTimestampMs(sig.signedAt);
    if (signedAtMs === null) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Invalid signature timestamp signedAt: '${sig.signedAt}'`,
        observed: sig.signedAt,
        method: sig.algorithm
      };
    }

    const producerClaim = evidence?.provenance?.producer;
    if (!producerClaim?.id || typeof producerClaim.id !== 'string' || producerClaim.id.trim() === '') {
      return {
        status: 'FAIL',
        executed: true,
        reason: 'Missing producer identity required to resolve trusted public key',
        method: sig.algorithm
      };
    }

    // Optional metadata consistency checks (reject spoofed/mismatched metadata)
    const claimedSigProducerId =
      typeof sig.producerId === 'string' ? sig.producerId : undefined;
    if (claimedSigProducerId && claimedSigProducerId !== producerClaim.id) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Signature metadata producerId mismatch: signature claims '${claimedSigProducerId}' but provenance claims '${producerClaim.id}'`,
        expected: producerClaim.id,
        observed: claimedSigProducerId,
        method: sig.algorithm
      };
    }

    const producer = this.producers.get(producerClaim.id);
    if (!producer) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Unknown producer '${producerClaim.id}'; cannot resolve trusted public key`,
        observed: producerClaim.id,
        method: sig.algorithm
      };
    }

    // Current producer revocation ALWAYS overrides signature validity & historical verification
    if (producer.status === 'REVOKED') {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Producer '${producer.producerId}' is REVOKED; current revocation policy rejects signature (${producer.revocationReason || 'revoked'})`,
        expected: 'ACTIVE',
        observed: 'REVOKED',
        method: sig.algorithm
      };
    }

    if (producer.status === 'SUSPENDED') {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Producer '${producer.producerId}' is SUSPENDED; signature cannot be trusted`,
        expected: 'ACTIVE',
        observed: 'SUSPENDED',
        method: sig.algorithm
      };
    }

    const key = producer.keys.find(k => k.keyId === sig.publicKeyId);
    if (!key) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Unknown public key '${sig.publicKeyId}' for producer '${producer.producerId}'`,
        observed: sig.publicKeyId,
        method: sig.algorithm
      };
    }

    // Optional key fingerprint metadata consistency check
    const sigFingerprint =
      typeof sig.keyFingerprint === 'string'
        ? sig.keyFingerprint
        : typeof sig.publicKeyFingerprint === 'string'
          ? sig.publicKeyFingerprint
          : typeof evidence.metadata?.publicKeyFingerprint === 'string'
            ? evidence.metadata.publicKeyFingerprint
            : undefined;
    if (sigFingerprint && sigFingerprint !== key.fingerprintSha256) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Signature key fingerprint metadata mismatch for key '${key.keyId}'`,
        expected: key.fingerprintSha256,
        observed: sigFingerprint,
        method: sig.algorithm
      };
    }

    // Algorithm policy binding to the specific key
    if (!key.allowedAlgorithms.includes(sig.algorithm)) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Algorithm '${sig.algorithm}' is not permitted for key '${key.keyId}' (allowed: ${key.allowedAlgorithms.join(', ')})`,
        expected: key.allowedAlgorithms.join('|'),
        observed: sig.algorithm,
        method: sig.algorithm
      };
    }

    // Re-verify public key integrity and curve/type
    const keyValidation = validatePublicKeyMatchesAlgorithm(key.publicKeyPem, sig.algorithm);
    if (!keyValidation.ok || !keyValidation.keyObject) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Registered public key validation failed: ${keyValidation.reason}`,
        method: sig.algorithm
      };
    }
    const recomputedFp = computePublicKeyFingerprintSha256(key.publicKeyPem);
    if (recomputedFp !== key.fingerprintSha256) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Registered key '${key.keyId}' fingerprint integrity mismatch`,
        expected: key.fingerprintSha256,
        observed: recomputedFp,
        method: sig.algorithm
      };
    }

    // Current key revocation ALWAYS overrides historical verification
    if (key.status === 'REVOKED') {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Public key '${key.keyId}' is REVOKED (${key.revocationReason || 'revoked'}); current revocation policy rejects historical and current signatures`,
        expected: 'ACTIVE',
        observed: 'REVOKED',
        method: sig.algorithm
      };
    }

    if (key.status === 'EXPIRED') {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Public key '${key.keyId}' status is EXPIRED`,
        expected: 'ACTIVE',
        observed: 'EXPIRED',
        method: sig.algorithm
      };
    }

    const validFromMs = parseIsoTimestampMs(key.validFrom);
    const validUntilMs = parseIsoTimestampMs(key.validUntil);
    if (validFromMs === null || validUntilMs === null) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Public key '${key.keyId}' has malformed validity timestamps`,
        method: sig.algorithm
      };
    }

    if (signedAtMs < validFromMs || signedAtMs > validUntilMs) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Signature timestamp '${sig.signedAt}' is outside key '${key.keyId}' validity window [${key.validFrom}, ${key.validUntil}]`,
        expected: `[${key.validFrom}, ${key.validUntil}]`,
        observed: sig.signedAt,
        method: sig.algorithm
      };
    }

    const evaluationTimeMs = options?.evaluationTimeMs ?? Date.now();
    const allowHistoricalRotatedKey = options?.allowHistoricalRotatedKey === true;

    if (key.status === 'ROTATED') {
      if (!allowHistoricalRotatedKey) {
        return {
          status: 'FAIL',
          executed: true,
          reason: `Public key '${key.keyId}' has been ROTATED and is rejected for non-historical verification`,
          expected: 'ACTIVE',
          observed: 'ROTATED',
          method: sig.algorithm
        };
      }
    } else {
      // ACTIVE key must be within validity period at verification time
      if (evaluationTimeMs < validFromMs) {
        return {
          status: 'FAIL',
          executed: true,
          reason: `Public key '${key.keyId}' is not yet valid at verification time`,
          expected: `>= ${key.validFrom}`,
          observed: new Date(evaluationTimeMs).toISOString(),
          method: sig.algorithm
        };
      }
      if (evaluationTimeMs > validUntilMs) {
        return {
          status: 'FAIL',
          executed: true,
          reason: `Public key '${key.keyId}' is EXPIRED at verification time (validUntil: ${key.validUntil})`,
          expected: `<= ${key.validUntil}`,
          observed: new Date(evaluationTimeMs).toISOString(),
          method: sig.algorithm
        };
      }
    }

    // Cryptographic verification over the canonical signing payload
    let signatureBytes: Buffer;
    try {
      // Enforce strict base64 decoding check
      const trimmed = sig.signature.trim();
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed) || trimmed.length % 4 !== 0) {
        return {
          status: 'FAIL',
          executed: true,
          reason: 'Signature encoding is not valid strict base64',
          method: sig.algorithm
        };
      }
      signatureBytes = Buffer.from(trimmed, 'base64');
      if (signatureBytes.length === 0) {
        return {
          status: 'FAIL',
          executed: true,
          reason: 'Decoded signature bytes are empty',
          method: sig.algorithm
        };
      }
    } catch (err: any) {
      return {
        status: 'FAIL',
        executed: true,
        reason: `Failed to decode signature bytes: ${err?.message || String(err)}`,
        method: sig.algorithm
      };
    }

    try {
      const { canonicalString, payloadDigestSha256 } = buildCanonicalEvidenceSigningPayload(evidence);
      const data = Buffer.from(canonicalString, 'utf8');
      const verified =
        sig.algorithm === 'ED25519'
          ? crypto.verify(null, data, keyValidation.keyObject, signatureBytes)
          : crypto.verify('sha256', data, keyValidation.keyObject, signatureBytes);

      if (!verified) {
        return {
          status: 'FAIL',
          executed: true,
          reason: 'Cryptographic signature verification failed (signature or canonical payload tampered)',
          expected: payloadDigestSha256,
          observed: 'SIGNATURE_MISMATCH',
          method: sig.algorithm
        };
      }

      const modeLabel =
        key.status === 'ROTATED'
          ? `historical rotated key '${key.keyId}'`
          : `active key '${key.keyId}'`;
      const envSuffix = this.environment === 'TEST_ONLY' ? ' [TEST_ONLY — non-production]' : '';

      return {
        status: 'PASS',
        executed: true,
        reason: `Asymmetric signature verified using ${modeLabel} over canonical payload SHA-256 ${payloadDigestSha256.slice(0, 16)}...${envSuffix}`,
        expected: key.fingerprintSha256,
        observed: payloadDigestSha256,
        method: sig.algorithm
      };
    } catch (err: any) {
      return {
        status: 'INVALID',
        executed: true,
        reason: `Cryptographic verification error: ${err?.message || String(err)}`,
        method: sig.algorithm
      };
    }
  }

  public getStatus(): TrustedProducerAuthorityStatus {
    let activeKeyCount = 0;
    let rotatedKeyCount = 0;
    let revokedKeyCount = 0;

    for (const producer of this.producers.values()) {
      for (const key of producer.keys) {
        if (key.status === 'ACTIVE') activeKeyCount++;
        else if (key.status === 'ROTATED') rotatedKeyCount++;
        else if (key.status === 'REVOKED') revokedKeyCount++;
      }
    }

    return Object.freeze({
      authorityId: this.authorityId,
      environment: this.environment,
      backendStatus: this.backendStatus,
      isProductionAuthoritative: this.isProductionAuthoritative,
      producerCount: this.producers.size,
      activeKeyCount,
      rotatedKeyCount,
      revokedKeyCount,
      reason: this.statusReason
    });
  }

  /**
   * Factory for isolated unit/adversarial tests using ephemeral keys.
   * Explicitly tagged TEST_ONLY and can never report production authority.
   */
  public static createEphemeralTestAuthority(authorityId = 'SECP-TEST-ONLY-TRUST-AUTHORITY'): TrustedProducerAuthority {
    return new TrustedProducerAuthority({
      authorityId,
      environment: 'TEST_ONLY',
      backendStatus: 'TEST_ONLY',
      externalRootAnchorVerified: false,
      reason: 'Ephemeral TEST_ONLY authority for isolated verification tests; NOT valid for production certification.'
    });
  }
}

/**
 * Default runtime production trust authority singleton.
 * Contains ZERO hardcoded keys and honestly reports UNAVAILABLE because no external
 * PKI/KMS/HSM backend is provisioned in this environment.
 */
export const UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY: EvidenceTrustAuthorityPort = new TrustedProducerAuthority({
  authorityId: 'SECP-UNCONFIGURED-PRODUCTION-TRUST-AUTHORITY',
  environment: 'PRODUCTION',
  backendStatus: 'UNAVAILABLE',
  externalRootAnchorVerified: false,
  reason: 'External PKI/KMS/HSM and trusted producer registry are not provisioned in this runtime.'
});
