/**
 * SECP Industrial OS v2 — Canonical Trusted Producer & Cryptographic Trust Authority Types
 *
 * Mission: SECP-TRUSTED-PRODUCER-AND-CRYPTOGRAPHIC-TRUST-AUTHORITY-IMPLEMENTATION-001
 *
 * Pure TypeScript contract layer (browser-safe; no Node crypto imports).
 * Enforces explicit distinction between:
 *   1. Persisted evidence (storage)
 *   2. Integrity-valid evidence (SHA-256 hash)
 *   3. Cryptographically signed evidence (asymmetric signature check)
 *   4. Authorized & currently trusted producer evidence (origin + scope + lifecycle/revocation)
 */

import type { EngineeringEvidence, EvidenceProducerType } from '../evidence/EngineeringEvidenceTypes';
import type { VerificationCheck } from '../evidence/EvidenceVerificationTypes';

export type AllowedProducerAlgorithm = 'ECDSA-P256-SHA256' | 'ED25519';

export const ALLOWED_PRODUCER_ALGORITHMS: readonly AllowedProducerAlgorithm[] = Object.freeze([
  'ECDSA-P256-SHA256',
  'ED25519'
]);

export type TrustedProducerStatus = 'ACTIVE' | 'SUSPENDED' | 'REVOKED';

export type TrustedKeyStatus = 'ACTIVE' | 'ROTATED' | 'REVOKED' | 'EXPIRED';

export type TrustBackendStatus = 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY';

export type TrustEnvironmentScope = 'PRODUCTION' | 'TEST_ONLY';

export interface TrustedProducerKeyRecord {
  readonly keyId: string;
  readonly publicKeyPem: string;
  readonly fingerprintSha256: string;
  readonly allowedAlgorithms: readonly AllowedProducerAlgorithm[];
  readonly validFrom: string;
  readonly validUntil: string;
  readonly status: TrustedKeyStatus;
  readonly revokedAt?: string;
  readonly revocationReason?: string;
}

export interface TrustedProducerRecord {
  readonly producerId: string;
  readonly producerType: Exclude<EvidenceProducerType, 'UNKNOWN'>;
  readonly allowedScopes: readonly string[];
  readonly status: TrustedProducerStatus;
  readonly keys: readonly TrustedProducerKeyRecord[];
  readonly displayName?: string;
  readonly revokedAt?: string;
  readonly revocationReason?: string;
  readonly metadata?: Readonly<Record<string, string>>;
}

export interface EvidenceTrustVerificationOptions {
  /** Authoritative trust backend used to verify producer identity and asymmetric signatures. */
  readonly trustAuthority?: EvidenceTrustAuthorityPort;
  /**
   * When true, blocks TEST_ONLY and non-authoritative backends from passing verification
   * and requires a provisioned, production-authoritative external PKI/KMS/HSM authority.
   */
  readonly requireProductionAuthority?: boolean;
  /** Optional deterministic evaluation clock (epoch ms) for expiry/not-yet-valid checks. */
  readonly evaluationTimeMs?: number;
  /**
   * Explicit opt-in for verifying historical evidence signed by a ROTATED (non-revoked) key
   * whose validity window covered `signedAt`. Current revocation ALWAYS overrides this flag.
   */
  readonly allowHistoricalRotatedKey?: boolean;
}

export interface TrustedProducerAuthorityStatus {
  readonly authorityId: string;
  readonly environment: TrustEnvironmentScope;
  readonly backendStatus: TrustBackendStatus;
  readonly isProductionAuthoritative: boolean;
  readonly producerCount: number;
  readonly activeKeyCount: number;
  readonly rotatedKeyCount: number;
  readonly revokedKeyCount: number;
  readonly reason: string;
}

export interface EvidenceTrustAuthorityPort {
  readonly authorityId: string;
  readonly environment: TrustEnvironmentScope;
  readonly backendStatus: TrustBackendStatus;
  readonly isProductionAuthoritative: boolean;
  verifyOrigin(evidence: EngineeringEvidence, options?: EvidenceTrustVerificationOptions): VerificationCheck;
  verifySignature(evidence: EngineeringEvidence, options?: EvidenceTrustVerificationOptions): VerificationCheck;
  getStatus(): TrustedProducerAuthorityStatus;
}
