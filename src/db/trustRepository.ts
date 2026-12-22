import crypto from 'crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { monotonicCheckpoints, signedCertificates, trustedSigningKeys } from './schema.ts';
import {
  isAllowedAsymmetricAlgorithm,
  validateAndFingerprintPublicKey,
  type SignerEnvironment,
} from '../engine/trust/ExternalKmsSignerAdapter.ts';
import {
  verifySignedCertificateEnvelope,
  type RegisteredPublicKeyDescriptor,
  type SignedCertificateEnvelope,
} from '../engine/trust/PkcsBackupAndCertificateSigner.ts';
import {
  EXTERNAL_MONOTONIC_CONTRACT_VERSION,
  canonicalSerializeMonotonic,
  isValidSha256Hex,
  type MonotonicAuthorityDecisionCode,
} from '../engine/trust/ExternalMonotonicTrustAuthorityContract.ts';
import type { AllowedProducerAlgorithm } from '../engine/trust/TrustedProducerAuthorityTypes.ts';

const MONOTONIC_ADVISORY_LOCK_KEY = 9_118_702;

export class TrustRegistryConflictError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export class TrustRegistryValidationError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface MonotonicCommitInput {
  readonly requestId: string;
  readonly storeId: string;
  readonly environment: SignerEnvironment;
  readonly callerScope: SignerEnvironment;
  readonly monotonicSequence: number;
  readonly ledgerHeadDigest: string;
  readonly stateSnapshotDigest: string;
  readonly revocationStateDigest: string;
  readonly issuedAtIso: string;
  readonly validUntilIso: string;
  readonly evaluationTimeMs?: number;
}

export interface MonotonicCommitEvaluation {
  readonly ok: boolean;
  readonly decisionCode: MonotonicAuthorityDecisionCode;
  readonly rollbackDetected: boolean;
  readonly payloadDigestSha256?: string;
  readonly remoteHighWaterSequence?: number;
  readonly remoteHeadDigest?: string;
  readonly reason: string;
}

/**
 * Pure deterministic anti-rollback evaluator implementing SECP-MONOTONIC-CHECKPOINT-V1 rules.
 * Shared across unit tests and PostgreSQL advisory-locked checkpoint commits.
 */
export function evaluateMonotonicCheckpointCommit(params: {
  input: MonotonicCommitInput;
  existingByRequestId: {
    readonly payloadDigestSha256: string;
  } | null;
  existingAtSequence: {
    readonly ledgerHeadDigest: string;
    readonly stateSnapshotDigest: string;
    readonly revocationStateDigest: string;
  } | null;
  highWater: {
    readonly monotonicSequence: number;
    readonly ledgerHeadDigest: string;
  } | null;
}): MonotonicCommitEvaluation {
  const { input, existingByRequestId, existingAtSequence, highWater } = params;

  if (
    !input.requestId ||
    !input.storeId ||
    !Number.isInteger(input.monotonicSequence) ||
    input.monotonicSequence < 1 ||
    !isValidSha256Hex(input.ledgerHeadDigest) ||
    !isValidSha256Hex(input.stateSnapshotDigest) ||
    !isValidSha256Hex(input.revocationStateDigest)
  ) {
    return {
      ok: false,
      decisionCode: 'REJECTED_MALFORMED_REQUEST',
      rollbackDetected: false,
      reason: 'Checkpoint request failed structural or SHA-256 digest validation.',
    };
  }

  if (input.environment !== 'PRODUCTION' && input.environment !== 'TEST_ONLY') {
    return {
      ok: false,
      decisionCode: 'REJECTED_STORE_OR_ENV_MISMATCH',
      rollbackDetected: false,
      reason: 'Invalid checkpoint environment.',
    };
  }

  if (input.environment === 'PRODUCTION' && input.callerScope === 'TEST_ONLY') {
    return {
      ok: false,
      decisionCode: 'REJECTED_TRUST_ELEVATION',
      rollbackDetected: false,
      reason: 'TEST_ONLY caller cannot commit a PRODUCTION monotonic checkpoint.',
    };
  }

  const issuedMs = Date.parse(input.issuedAtIso);
  const validUntilMs = Date.parse(input.validUntilIso);
  const evalMs = input.evaluationTimeMs ?? Date.now();
  if (!Number.isFinite(issuedMs) || !Number.isFinite(validUntilMs) || validUntilMs < issuedMs) {
    return {
      ok: false,
      decisionCode: 'REJECTED_MALFORMED_REQUEST',
      rollbackDetected: false,
      reason: 'Invalid checkpoint issuedAtIso or validUntilIso timestamps.',
    };
  }
  if (evalMs > validUntilMs) {
    return {
      ok: false,
      decisionCode: 'REJECTED_EXPIRED_RECEIPT',
      rollbackDetected: false,
      reason: `Checkpoint validity window expired at '${input.validUntilIso}'.`,
    };
  }

  if (existingByRequestId) {
    return {
      ok: false,
      decisionCode: 'REJECTED_REPLAYED_REQUEST',
      rollbackDetected: true,
      remoteHighWaterSequence: highWater?.monotonicSequence,
      remoteHeadDigest: highWater?.ledgerHeadDigest,
      reason: `Request ID '${input.requestId}' was already consumed.`,
    };
  }

  if (existingAtSequence) {
    const matches =
      existingAtSequence.ledgerHeadDigest === input.ledgerHeadDigest &&
      existingAtSequence.stateSnapshotDigest === input.stateSnapshotDigest &&
      existingAtSequence.revocationStateDigest === input.revocationStateDigest;
    return {
      ok: false,
      decisionCode: matches ? 'REJECTED_STALE_SEQUENCE' : 'REJECTED_CONFLICTING_SEQUENCE_DIGEST',
      rollbackDetected: true,
      remoteHighWaterSequence: highWater?.monotonicSequence,
      remoteHeadDigest: highWater?.ledgerHeadDigest,
      reason: matches
        ? `Sequence ${input.monotonicSequence} has already been committed.`
        : `Sequence ${input.monotonicSequence} conflicts with previously committed digests.`,
    };
  }

  if (highWater && input.monotonicSequence <= highWater.monotonicSequence) {
    return {
      ok: false,
      decisionCode: 'REJECTED_STALE_SEQUENCE',
      rollbackDetected: true,
      remoteHighWaterSequence: highWater.monotonicSequence,
      remoteHeadDigest: highWater.ledgerHeadDigest,
      reason: `Submitted sequence ${input.monotonicSequence} is not strictly greater than high-water mark ${highWater.monotonicSequence}.`,
    };
  }

  const canonicalPayload = canonicalSerializeMonotonic({
    schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
    storeId: input.storeId,
    environment: input.environment,
    requestId: input.requestId,
    monotonicSequence: input.monotonicSequence,
    ledgerHeadDigest: input.ledgerHeadDigest,
    stateSnapshotDigest: input.stateSnapshotDigest,
    revocationStateDigest: input.revocationStateDigest,
    issuedAtIso: input.issuedAtIso,
    validUntilIso: input.validUntilIso,
  });
  const payloadDigestSha256 = crypto.createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');

  return {
    ok: true,
    decisionCode: 'ACCEPTED',
    rollbackDetected: false,
    payloadDigestSha256,
    remoteHighWaterSequence: input.monotonicSequence,
    remoteHeadDigest: input.ledgerHeadDigest,
    reason: 'Monotonic checkpoint accepted into PostgreSQL high-water ledger (external KMS/HSM anchor still pending).',
  };
}

export async function registerPublicSigningKey(params: {
  keyId: string;
  algorithm: string;
  publicKeyPem: string;
  environment: SignerEnvironment;
  registeredByUid: string;
}) {
  if (!isAllowedAsymmetricAlgorithm(params.algorithm)) {
    throw new TrustRegistryValidationError(
      'DISALLOWED_ALGORITHM',
      `Algorithm '${params.algorithm}' is disallowed. Allowed: ED25519, ECDSA-P256-SHA256.`
    );
  }
  const keyCheck = validateAndFingerprintPublicKey(params.publicKeyPem, params.algorithm);
  if (!keyCheck.ok) {
    throw new TrustRegistryValidationError('INVALID_PUBLIC_KEY', keyCheck.reason);
  }
  if (params.environment !== 'PRODUCTION' && params.environment !== 'TEST_ONLY') {
    throw new TrustRegistryValidationError('INVALID_ENVIRONMENT', 'environment must be PRODUCTION or TEST_ONLY.');
  }

  try {
    const registeredAtIso = new Date().toISOString();
    const rows = await db
      .insert(trustedSigningKeys)
      .values({
        keyId: params.keyId,
        algorithm: params.algorithm,
        publicKeyPem: params.publicKeyPem.trim(),
        keyFingerprintSha256: keyCheck.fingerprintSha256,
        environment: params.environment,
        status: 'ACTIVE',
        // Never self-declare an externally verified root anchor from a simple key registration call
        externalAnchorVerified: 'false',
        registeredByUid: params.registeredByUid,
        registeredAtIso,
      })
      .returning({
        keyId: trustedSigningKeys.keyId,
        algorithm: trustedSigningKeys.algorithm,
        keyFingerprintSha256: trustedSigningKeys.keyFingerprintSha256,
        environment: trustedSigningKeys.environment,
        status: trustedSigningKeys.status,
        externalAnchorVerified: trustedSigningKeys.externalAnchorVerified,
        registeredAtIso: trustedSigningKeys.registeredAtIso,
      });
    return rows[0];
  } catch (error) {
    const pgCode =
      (error as { code?: string; cause?: { code?: string } } | null)?.code ??
      (error as { cause?: { code?: string } } | null)?.cause?.code;
    if (pgCode === '23505') {
      throw new TrustRegistryConflictError('DUPLICATE_KEY', 'A signing key with this keyId or fingerprint already exists.');
    }
    console.error('Database register signing key failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function listPublicSigningKeys() {
  try {
    return await db
      .select({
        keyId: trustedSigningKeys.keyId,
        algorithm: trustedSigningKeys.algorithm,
        keyFingerprintSha256: trustedSigningKeys.keyFingerprintSha256,
        environment: trustedSigningKeys.environment,
        status: trustedSigningKeys.status,
        externalAnchorVerified: trustedSigningKeys.externalAnchorVerified,
        registeredAtIso: trustedSigningKeys.registeredAtIso,
        revokedAtIso: trustedSigningKeys.revokedAtIso,
        revocationReason: trustedSigningKeys.revocationReason,
      })
      .from(trustedSigningKeys)
      .orderBy(desc(trustedSigningKeys.id));
  } catch (error) {
    console.error('Database list signing keys failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getSigningKeyDescriptor(keyId: string): Promise<RegisteredPublicKeyDescriptor | null> {
  try {
    const rows = await db
      .select()
      .from(trustedSigningKeys)
      .where(eq(trustedSigningKeys.keyId, keyId))
      .limit(1);
    if (rows.length === 0) return null;
    const row = rows[0];
    return {
      keyId: row.keyId,
      algorithm: row.algorithm as AllowedProducerAlgorithm,
      publicKeyPem: row.publicKeyPem,
      keyFingerprintSha256: row.keyFingerprintSha256,
      environment: row.environment as SignerEnvironment,
      status: row.status as 'ACTIVE' | 'ROTATED' | 'REVOKED',
      externalAnchorVerified: row.externalAnchorVerified === 'true',
    };
  } catch (error) {
    console.error('Database lookup signing key failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

/**
 * Permanently revokes a signing key (monotonic: double-revocation is explicitly rejected).
 */
export async function revokePublicSigningKey(params: { keyId: string; reason: string }) {
  try {
    return await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(trustedSigningKeys)
        .where(eq(trustedSigningKeys.keyId, params.keyId))
        .limit(1);

      if (existing.length === 0) {
        return null;
      }
      if (existing[0].status === 'REVOKED') {
        throw new TrustRegistryConflictError(
          'ALREADY_REVOKED',
          `Signing key '${params.keyId}' is already permanently revoked.`
        );
      }

      const revokedAtIso = new Date().toISOString();
      const updated = await tx
        .update(trustedSigningKeys)
        .set({
          status: 'REVOKED',
          revokedAtIso,
          revocationReason: params.reason.slice(0, 500),
        })
        .where(eq(trustedSigningKeys.keyId, params.keyId))
        .returning({
          keyId: trustedSigningKeys.keyId,
          status: trustedSigningKeys.status,
          revokedAtIso: trustedSigningKeys.revokedAtIso,
          revocationReason: trustedSigningKeys.revocationReason,
        });
      return updated[0];
    });
  } catch (error) {
    if (error instanceof TrustRegistryConflictError) throw error;
    console.error('Database revoke signing key failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function commitMonotonicCheckpointToSql(params: {
  input: MonotonicCommitInput;
  committedByUid: string;
}): Promise<MonotonicCommitEvaluation> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${MONOTONIC_ADVISORY_LOCK_KEY})`);

      const byReq = await tx
        .select({ payloadDigestSha256: monotonicCheckpoints.payloadDigestSha256 })
        .from(monotonicCheckpoints)
        .where(eq(monotonicCheckpoints.requestId, params.input.requestId))
        .limit(1);

      const atSeq = await tx
        .select({
          ledgerHeadDigest: monotonicCheckpoints.ledgerHeadDigest,
          stateSnapshotDigest: monotonicCheckpoints.stateSnapshotDigest,
          revocationStateDigest: monotonicCheckpoints.revocationStateDigest,
        })
        .from(monotonicCheckpoints)
        .where(
          and(
            eq(monotonicCheckpoints.storeId, params.input.storeId),
            eq(monotonicCheckpoints.environment, params.input.environment),
            eq(monotonicCheckpoints.monotonicSequence, params.input.monotonicSequence)
          )
        )
        .limit(1);

      const hwRows = await tx
        .select({
          monotonicSequence: monotonicCheckpoints.monotonicSequence,
          ledgerHeadDigest: monotonicCheckpoints.ledgerHeadDigest,
        })
        .from(monotonicCheckpoints)
        .where(
          and(
            eq(monotonicCheckpoints.storeId, params.input.storeId),
            eq(monotonicCheckpoints.environment, params.input.environment)
          )
        )
        .orderBy(desc(monotonicCheckpoints.monotonicSequence))
        .limit(1);

      const evaluation = evaluateMonotonicCheckpointCommit({
        input: params.input,
        existingByRequestId: byReq[0] ?? null,
        existingAtSequence: atSeq[0] ?? null,
        highWater: hwRows[0] ?? null,
      });

      if (!evaluation.ok || !evaluation.payloadDigestSha256) {
        return evaluation;
      }

      await tx.insert(monotonicCheckpoints).values({
        storeId: params.input.storeId,
        environment: params.input.environment,
        monotonicSequence: params.input.monotonicSequence,
        requestId: params.input.requestId,
        ledgerHeadDigest: params.input.ledgerHeadDigest,
        stateSnapshotDigest: params.input.stateSnapshotDigest,
        revocationStateDigest: params.input.revocationStateDigest,
        payloadDigestSha256: evaluation.payloadDigestSha256,
        trustStatus: 'UNPROVEN',
        committedByUid: params.committedByUid,
        issuedAtIso: params.input.issuedAtIso,
        validUntilIso: params.input.validUntilIso,
      });

      return evaluation;
    });
  } catch (error) {
    console.error('Database monotonic checkpoint commit failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function listMonotonicCheckpoints(limit = 50) {
  const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 200);
  try {
    return await db
      .select({
        storeId: monotonicCheckpoints.storeId,
        environment: monotonicCheckpoints.environment,
        monotonicSequence: monotonicCheckpoints.monotonicSequence,
        requestId: monotonicCheckpoints.requestId,
        ledgerHeadDigest: monotonicCheckpoints.ledgerHeadDigest,
        payloadDigestSha256: monotonicCheckpoints.payloadDigestSha256,
        trustStatus: monotonicCheckpoints.trustStatus,
        issuedAtIso: monotonicCheckpoints.issuedAtIso,
        validUntilIso: monotonicCheckpoints.validUntilIso,
      })
      .from(monotonicCheckpoints)
      .orderBy(desc(monotonicCheckpoints.monotonicSequence))
      .limit(safeLimit);
  } catch (error) {
    console.error('Database list monotonic checkpoints failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function verifyAndOptionallyRecordCertificate(params: {
  envelope: SignedCertificateEnvelope;
  requireProduction?: boolean;
  recordIfValid?: boolean;
  issuedByUid?: string;
}) {
  const keyId = params.envelope?.payload?.keyId;
  const key = typeof keyId === 'string' && keyId ? await getSigningKeyDescriptor(keyId) : null;
  const outcome = verifySignedCertificateEnvelope({
    envelope: params.envelope,
    key,
    requireProduction: params.requireProduction,
  });

  if (outcome.valid && params.recordIfValid && params.issuedByUid) {
    try {
      await db
        .insert(signedCertificates)
        .values({
          certificateId: params.envelope.payload.certificateId,
          subjectHash: params.envelope.payload.subjectHash,
          canonicalRevision: params.envelope.payload.canonicalRevision,
          verdict: params.envelope.payload.verdict,
          evidenceHeadDigest: params.envelope.payload.evidenceHeadDigest,
          keyId: params.envelope.payload.keyId,
          algorithm: params.envelope.payload.algorithm,
          trustStatus: 'UNPROVEN',
          envelopeJson: params.envelope,
          issuedByUid: params.issuedByUid,
          issuedAtIso: params.envelope.payload.issuedAtIso,
          validUntilIso: params.envelope.payload.validUntilIso,
        })
        .onConflictDoNothing();
    } catch (error) {
      console.error('Database certificate record failed:', error);
    }
  }
  return outcome;
}
