/**
 * SECP Industrial OS v3 — Backup Manifest & Certificate Cryptographic Signing Engine
 *
 * Strictly binds asymmetric signatures (ED25519 / ECDSA-P256-SHA256) to deterministic
 * canonical payloads covering every identity, digest, expiration, and environment field.
 *
 * - Revocation always overrides signature validity.
 * - Expired certificates are explicitly rejected (`REJECTED_EXPIRED_CERTIFICATE`).
 * - `TEST_ONLY` keys are rejected when `requireProduction === true` (`REJECTED_TRUST_ELEVATION`).
 * - Never fakes a signature or escalates `trustStatus` without an externally verified root anchor.
 */

import crypto from 'crypto';
import { canonicalizeForSigning } from './TrustedProducerAuthority.ts';
import type { AllowedProducerAlgorithm } from './TrustedProducerAuthorityTypes.ts';
import {
  isAllowedAsymmetricAlgorithm,
  verifyDetachedCanonicalSignature,
  type ExternalKmsSignerPort,
  type SignerEnvironment,
} from './ExternalKmsSignerAdapter.ts';

export const BACKUP_SIGNATURE_SCHEMA_VERSION = 'SECP-BACKUP-SIGN-V1' as const;
export const CERT_SIGNATURE_SCHEMA_VERSION = 'SECP-CERT-SIGN-V1' as const;

export interface RegisteredPublicKeyDescriptor {
  readonly keyId: string;
  readonly algorithm: AllowedProducerAlgorithm;
  readonly publicKeyPem: string;
  readonly keyFingerprintSha256: string;
  readonly environment: SignerEnvironment;
  readonly status: 'ACTIVE' | 'ROTATED' | 'REVOKED';
  readonly externalAnchorVerified?: boolean;
}

export interface BackupSignaturePayload {
  readonly schemaVersion: typeof BACKUP_SIGNATURE_SCHEMA_VERSION;
  readonly backupId: string;
  readonly manifestSha256: string;
  readonly recordCount: number;
  readonly headDigest: string;
  readonly createdAtIso: string;
  readonly keyId: string;
  readonly algorithm: AllowedProducerAlgorithm;
  readonly environment: SignerEnvironment;
  readonly signedAtIso: string;
}

export interface SignedBackupEnvelope {
  readonly payload: BackupSignaturePayload;
  readonly payloadDigestSha256: string;
  readonly signatureBase64: string;
  readonly trustStatus: 'UNPROVEN';
  readonly isProductionAuthoritative: false;
}

export interface CertificateSignaturePayload {
  readonly schemaVersion: typeof CERT_SIGNATURE_SCHEMA_VERSION;
  readonly certificateId: string;
  readonly subjectHash: string;
  readonly canonicalRevision: string;
  readonly verdict: string;
  readonly evidenceHeadDigest: string;
  readonly issuedAtIso: string;
  readonly validUntilIso: string;
  readonly keyId: string;
  readonly algorithm: AllowedProducerAlgorithm;
  readonly environment: SignerEnvironment;
}

export interface SignedCertificateEnvelope {
  readonly payload: CertificateSignaturePayload;
  readonly payloadDigestSha256: string;
  readonly signatureBase64: string;
  readonly trustStatus: 'UNPROVEN';
  readonly isProductionAuthoritative: false;
}

export type SignatureVerificationCode =
  | 'VALID_SIGNATURE_UNPROVEN_ANCHOR'
  | 'REJECTED_INVALID_PAYLOAD'
  | 'REJECTED_UNKNOWN_KEY'
  | 'REJECTED_REVOKED_KEY'
  | 'REJECTED_ALGORITHM_MISMATCH'
  | 'REJECTED_TRUST_ELEVATION'
  | 'REJECTED_EXPIRED_CERTIFICATE'
  | 'REJECTED_INVALID_SIGNATURE'
  | 'REJECTED_DIGEST_MISMATCH';

export interface SignatureVerificationOutcome {
  readonly valid: boolean;
  readonly code: SignatureVerificationCode;
  readonly trustStatus: 'UNPROVEN';
  readonly isProductionAuthoritative: false;
  readonly keyFingerprintSha256?: string;
  readonly reason: string;
}

function sha256Hex(canonicalUtf8: string): string {
  return crypto.createHash('sha256').update(canonicalUtf8, 'utf8').digest('hex');
}

export async function signBackupManifestEnvelope(
  params: {
    backupId: string;
    manifestSha256: string;
    recordCount: number;
    headDigest: string;
    createdAtIso: string;
    signedAtIso?: string;
  },
  signer: ExternalKmsSignerPort
): Promise<{ ok: true; envelope: SignedBackupEnvelope } | { ok: false; errorCode: string; errorMessage: string }> {
  const status = signer.getStatus();
  if (!status.configured || !status.keyId || !status.algorithm) {
    return {
      ok: false,
      errorCode: 'KMS_NOT_CONFIGURED',
      errorMessage: status.reason,
    };
  }
  const payload: BackupSignaturePayload = {
    schemaVersion: BACKUP_SIGNATURE_SCHEMA_VERSION,
    backupId: params.backupId,
    manifestSha256: params.manifestSha256,
    recordCount: params.recordCount,
    headDigest: params.headDigest,
    createdAtIso: params.createdAtIso,
    keyId: status.keyId,
    algorithm: status.algorithm,
    environment: status.environment,
    signedAtIso: params.signedAtIso ?? new Date().toISOString(),
  };
  const canonical = canonicalizeForSigning(payload);
  const payloadDigestSha256 = sha256Hex(canonical);
  const sigRes = await signer.signCanonicalBytes(canonical);
  if (!sigRes.ok || !sigRes.signatureBase64) {
    return {
      ok: false,
      errorCode: sigRes.errorCode ?? 'SIGNING_FAILED',
      errorMessage: sigRes.errorMessage ?? 'External signer failed to sign backup manifest.',
    };
  }
  return {
    ok: true,
    envelope: {
      payload,
      payloadDigestSha256,
      signatureBase64: sigRes.signatureBase64,
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
    },
  };
}

export function verifySignedBackupEnvelope(params: {
  envelope: SignedBackupEnvelope;
  key: RegisteredPublicKeyDescriptor | null;
  requireProduction?: boolean;
}): SignatureVerificationOutcome {
  const { envelope, key } = params;
  if (!envelope?.payload || envelope.payload.schemaVersion !== BACKUP_SIGNATURE_SCHEMA_VERSION) {
    return {
      valid: false,
      code: 'REJECTED_INVALID_PAYLOAD',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      reason: 'Invalid backup signature envelope schema.',
    };
  }
  if (!key) {
    return {
      valid: false,
      code: 'REJECTED_UNKNOWN_KEY',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      reason: `Signing key '${envelope.payload.keyId}' is not registered.`,
    };
  }
  if (key.status === 'REVOKED') {
    return {
      valid: false,
      code: 'REJECTED_REVOKED_KEY',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      keyFingerprintSha256: key.keyFingerprintSha256,
      reason: `Signing key '${key.keyId}' has been revoked.`,
    };
  }
  if (params.requireProduction && (key.environment !== 'PRODUCTION' || envelope.payload.environment !== 'PRODUCTION')) {
    return {
      valid: false,
      code: 'REJECTED_TRUST_ELEVATION',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      keyFingerprintSha256: key.keyFingerprintSha256,
      reason: 'TEST_ONLY key or backup signature cannot satisfy PRODUCTION verification.',
    };
  }
  if (!isAllowedAsymmetricAlgorithm(envelope.payload.algorithm) || key.algorithm !== envelope.payload.algorithm) {
    return {
      valid: false,
      code: 'REJECTED_ALGORITHM_MISMATCH',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      keyFingerprintSha256: key.keyFingerprintSha256,
      reason: 'Backup signature algorithm mismatches registered key algorithm or is disallowed.',
    };
  }
  const canonical = canonicalizeForSigning(envelope.payload);
  const computedDigest = sha256Hex(canonical);
  if (computedDigest !== envelope.payloadDigestSha256) {
    return {
      valid: false,
      code: 'REJECTED_DIGEST_MISMATCH',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      keyFingerprintSha256: key.keyFingerprintSha256,
      reason: 'Backup signature payload digest mismatch.',
    };
  }
  const check = verifyDetachedCanonicalSignature({
    canonicalUtf8: canonical,
    signatureBase64: envelope.signatureBase64,
    publicKeyPem: key.publicKeyPem,
    algorithm: key.algorithm,
  });
  if (!check.valid) {
    return {
      valid: false,
      code: 'REJECTED_INVALID_SIGNATURE',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      keyFingerprintSha256: check.fingerprintSha256,
      reason: check.reason ?? 'Backup signature verification failed.',
    };
  }
  return {
    valid: true,
    code: 'VALID_SIGNATURE_UNPROVEN_ANCHOR',
    trustStatus: 'UNPROVEN',
    isProductionAuthoritative: false,
    keyFingerprintSha256: check.fingerprintSha256,
    reason: 'Asymmetric backup signature is cryptographically valid; external root anchor remains unproven.',
  };
}

export async function signCertificateEnvelope(
  params: {
    certificateId: string;
    subjectHash: string;
    canonicalRevision: string;
    verdict: string;
    evidenceHeadDigest: string;
    issuedAtIso: string;
    validUntilIso: string;
  },
  signer: ExternalKmsSignerPort
): Promise<{ ok: true; envelope: SignedCertificateEnvelope } | { ok: false; errorCode: string; errorMessage: string }> {
  const status = signer.getStatus();
  if (!status.configured || !status.keyId || !status.algorithm) {
    return {
      ok: false,
      errorCode: 'KMS_NOT_CONFIGURED',
      errorMessage: status.reason,
    };
  }
  const payload: CertificateSignaturePayload = {
    schemaVersion: CERT_SIGNATURE_SCHEMA_VERSION,
    certificateId: params.certificateId,
    subjectHash: params.subjectHash,
    canonicalRevision: params.canonicalRevision,
    verdict: params.verdict,
    evidenceHeadDigest: params.evidenceHeadDigest,
    issuedAtIso: params.issuedAtIso,
    validUntilIso: params.validUntilIso,
    keyId: status.keyId,
    algorithm: status.algorithm,
    environment: status.environment,
  };
  const canonical = canonicalizeForSigning(payload);
  const payloadDigestSha256 = sha256Hex(canonical);
  const sigRes = await signer.signCanonicalBytes(canonical);
  if (!sigRes.ok || !sigRes.signatureBase64) {
    return {
      ok: false,
      errorCode: sigRes.errorCode ?? 'SIGNING_FAILED',
      errorMessage: sigRes.errorMessage ?? 'External signer failed to sign certificate.',
    };
  }
  return {
    ok: true,
    envelope: {
      payload,
      payloadDigestSha256,
      signatureBase64: sigRes.signatureBase64,
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
    },
  };
}

export function verifySignedCertificateEnvelope(params: {
  envelope: SignedCertificateEnvelope;
  key: RegisteredPublicKeyDescriptor | null;
  requireProduction?: boolean;
  evaluationTimeMs?: number;
}): SignatureVerificationOutcome {
  const { envelope, key } = params;
  if (!envelope?.payload || envelope.payload.schemaVersion !== CERT_SIGNATURE_SCHEMA_VERSION) {
    return {
      valid: false,
      code: 'REJECTED_INVALID_PAYLOAD',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      reason: 'Invalid certificate signature envelope schema.',
    };
  }
  if (!key) {
    return {
      valid: false,
      code: 'REJECTED_UNKNOWN_KEY',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      reason: `Certificate signing key '${envelope.payload.keyId}' is not registered.`,
    };
  }
  // Revocation policy ALWAYS overrides historical signature validity
  if (key.status === 'REVOKED') {
    return {
      valid: false,
      code: 'REJECTED_REVOKED_KEY',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      keyFingerprintSha256: key.keyFingerprintSha256,
      reason: `Certificate signing key '${key.keyId}' has been revoked.`,
    };
  }
  if (params.requireProduction && (key.environment !== 'PRODUCTION' || envelope.payload.environment !== 'PRODUCTION')) {
    return {
      valid: false,
      code: 'REJECTED_TRUST_ELEVATION',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      keyFingerprintSha256: key.keyFingerprintSha256,
      reason: 'TEST_ONLY key or certificate signature cannot satisfy PRODUCTION verification.',
    };
  }
  if (!isAllowedAsymmetricAlgorithm(envelope.payload.algorithm) || key.algorithm !== envelope.payload.algorithm) {
    return {
      valid: false,
      code: 'REJECTED_ALGORITHM_MISMATCH',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      keyFingerprintSha256: key.keyFingerprintSha256,
      reason: 'Certificate algorithm mismatches registered key algorithm or is disallowed.',
    };
  }

  const evalMs = params.evaluationTimeMs ?? Date.now();
  const validUntilMs = Date.parse(envelope.payload.validUntilIso);
  if (!Number.isFinite(validUntilMs)) {
    return {
      valid: false,
      code: 'REJECTED_INVALID_PAYLOAD',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      reason: 'Invalid certificate validUntilIso timestamp.',
    };
  }
  if (evalMs > validUntilMs) {
    return {
      valid: false,
      code: 'REJECTED_EXPIRED_CERTIFICATE',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      keyFingerprintSha256: key.keyFingerprintSha256,
      reason: `Certificate expired at '${envelope.payload.validUntilIso}'.`,
    };
  }

  const canonical = canonicalizeForSigning(envelope.payload);
  const computedDigest = sha256Hex(canonical);
  if (computedDigest !== envelope.payloadDigestSha256) {
    return {
      valid: false,
      code: 'REJECTED_DIGEST_MISMATCH',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      keyFingerprintSha256: key.keyFingerprintSha256,
      reason: 'Certificate signature payload digest mismatch.',
    };
  }
  const check = verifyDetachedCanonicalSignature({
    canonicalUtf8: canonical,
    signatureBase64: envelope.signatureBase64,
    publicKeyPem: key.publicKeyPem,
    algorithm: key.algorithm,
  });
  if (!check.valid) {
    return {
      valid: false,
      code: 'REJECTED_INVALID_SIGNATURE',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      keyFingerprintSha256: check.fingerprintSha256,
      reason: check.reason ?? 'Certificate signature verification failed.',
    };
  }
  return {
    valid: true,
    code: 'VALID_SIGNATURE_UNPROVEN_ANCHOR',
    trustStatus: 'UNPROVEN',
    isProductionAuthoritative: false,
    keyFingerprintSha256: check.fingerprintSha256,
    reason: 'Asymmetric certificate signature is cryptographically valid; external root anchor remains unproven.',
  };
}
