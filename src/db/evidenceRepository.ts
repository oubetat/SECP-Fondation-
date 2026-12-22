import crypto from 'crypto';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { evidenceRecords } from './schema.ts';
import { EvidenceEnvelopeFactory } from '../engine/industrial-os/evidence-bus/EvidenceEnvelopeFactory.ts';
import { EvidenceVerifier } from '../engine/industrial-os/evidence-bus/EvidenceVerifier.ts';
import {
  isControlledEvidenceType,
  type ControlledEvidenceType,
  type EvidenceEnvelope,
  type EvidenceVerificationState,
} from '../engine/industrial-os/evidence-bus/types.ts';

const GENESIS_DIGEST = '0'.repeat(64);
const SHA256_HEX_REGEX = /^[a-fA-F0-9]{64}$/;
const SAFE_EVIDENCE_ID_REGEX = /^EVID-(?!.*\.\.)[A-Za-z0-9._-]+$/;
const EVIDENCE_ADVISORY_LOCK_KEY = 9_118_701;

export interface SqlEvidenceBinding {
  readonly canonicalRevision: string;
  readonly canonicalArtifactHash: string;
}

export interface SqlEvidenceRecordDto {
  readonly sequence: number;
  readonly evidenceId: string;
  readonly evidenceType: ControlledEvidenceType;
  readonly canonicalRevision: string;
  readonly canonicalArtifactHash: string;
  readonly verificationState: EvidenceVerificationState;
  readonly trustStatus: 'UNPROVEN';
  readonly evidenceDigest: string;
  readonly previousRecordDigest: string;
  readonly recordDigest: string;
  readonly persistedAtIso: string;
  readonly createdByUid: string;
  readonly envelope: EvidenceEnvelope;
}

export interface SqlEvidenceChainReport {
  readonly valid: boolean;
  readonly recordCount: number;
  readonly headDigest: string;
  readonly trustStatus: 'UNPROVEN';
  readonly errors: readonly string[];
}

export class EvidenceConflictError extends Error {
  public readonly code: 'DUPLICATE_EVIDENCE_ID' | 'REVISION_CONFLICT' | 'ARTIFACT_HASH_CONFLICT';
  constructor(
    code: 'DUPLICATE_EVIDENCE_ID' | 'REVISION_CONFLICT' | 'ARTIFACT_HASH_CONFLICT',
    message: string
  ) {
    super(message);
    this.code = code;
  }
}

export class EvidenceValidationError extends Error {
  public readonly code: 'INVALID_ENVELOPE' | 'INVALID_BINDING';
  constructor(code: 'INVALID_ENVELOPE' | 'INVALID_BINDING', message: string) {
    super(message);
    this.code = code;
  }
}

function sha256Hex(canonicalInput: string): string {
  return crypto.createHash('sha256').update(canonicalInput, 'utf8').digest('hex');
}

export function computeEvidenceDigest(fields: {
  evidenceId: string;
  evidenceType: ControlledEvidenceType;
  canonicalRevision: string;
  canonicalArtifactHash: string;
  provenance: EvidenceEnvelope['provenance'];
  verificationState: EvidenceVerificationState;
  trustStatus: 'UNPROVEN';
  envelopeHash: string;
  payloadHash: string;
}): string {
  return sha256Hex(EvidenceEnvelopeFactory.canonicalJsonStringify(fields));
}

export function computeRecordDigest(fields: {
  sequence: number;
  previousRecordDigest: string;
  evidenceDigest: string;
  persistedAtIso: string;
  envelope: EvidenceEnvelope;
}): string {
  return sha256Hex(EvidenceEnvelopeFactory.canonicalJsonStringify(fields));
}

/**
 * Pure verification helper usable in both database audits and backup verification.
 */
export function verifyEvidenceChainRows(
  rows: ReadonlyArray<{
    sequence: number;
    evidenceId: string;
    evidenceType: string;
    canonicalRevision: string;
    canonicalArtifactHash: string;
    verificationState: string;
    trustStatus: string;
    evidenceDigest: string;
    previousRecordDigest: string;
    recordDigest: string;
    persistedAtIso: string;
    envelopeJson: unknown;
  }>
): SqlEvidenceChainReport {
  const errors: string[] = [];
  const seenIds = new Set<string>();
  let expectedPrev = GENESIS_DIGEST;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const expectedSeq = i + 1;

    if (row.sequence !== expectedSeq) {
      errors.push(`Sequence break at index ${i}: expected ${expectedSeq}, got ${row.sequence}.`);
    }
    if (seenIds.has(row.evidenceId)) {
      errors.push(`Duplicate evidenceId '${row.evidenceId}' in chain.`);
    }
    seenIds.add(row.evidenceId);

    if (row.trustStatus !== 'UNPROVEN') {
      errors.push(`Illegal trustStatus escalation detected on '${row.evidenceId}'.`);
    }
    if (row.previousRecordDigest !== expectedPrev) {
      errors.push(`Hash chain break at '${row.evidenceId}'.`);
    }

    const envelope = row.envelopeJson as EvidenceEnvelope;
    const envCheck = EvidenceVerifier.verify(envelope);
    if (!envCheck.payloadHashMatch || !envCheck.envelopeHashMatch) {
      errors.push(`Envelope integrity mismatch on '${row.evidenceId}'.`);
    }

    if (isControlledEvidenceType(row.evidenceType)) {
      const expectedEvidenceDigest = computeEvidenceDigest({
        evidenceId: row.evidenceId,
        evidenceType: row.evidenceType,
        canonicalRevision: row.canonicalRevision,
        canonicalArtifactHash: row.canonicalArtifactHash,
        provenance: envelope.provenance,
        verificationState: row.verificationState as EvidenceVerificationState,
        trustStatus: 'UNPROVEN',
        envelopeHash: envelope.integrity?.envelopeHash || '',
        payloadHash: envelope.integrity?.payloadHash || '',
      });
      if (expectedEvidenceDigest !== row.evidenceDigest) {
        errors.push(`evidenceDigest mismatch on '${row.evidenceId}'.`);
      }
    } else {
      errors.push(`Invalid evidenceType on '${row.evidenceId}'.`);
    }

    const expectedRecordDigest = computeRecordDigest({
      sequence: row.sequence,
      previousRecordDigest: row.previousRecordDigest,
      evidenceDigest: row.evidenceDigest,
      persistedAtIso: row.persistedAtIso,
      envelope,
    });
    if (expectedRecordDigest !== row.recordDigest) {
      errors.push(`recordDigest mismatch on '${row.evidenceId}'.`);
    }

    expectedPrev = row.recordDigest;
  }

  return {
    valid: errors.length === 0,
    recordCount: rows.length,
    headDigest: expectedPrev,
    trustStatus: 'UNPROVEN',
    errors: Object.freeze(errors),
  };
}

/**
 * Append-only insert into PostgreSQL evidence_records using a transaction-scoped
 * advisory lock so concurrent instances serialize sequence numbers cleanly.
 * Never overwrites or deletes existing rows; never escalates trustStatus beyond 'UNPROVEN'.
 */
export async function appendEvidenceRecord(params: {
  envelope: EvidenceEnvelope;
  binding: SqlEvidenceBinding;
  createdByUid: string;
}): Promise<SqlEvidenceRecordDto> {
  const { envelope, binding, createdByUid } = params;

  if (!envelope || typeof envelope !== 'object') {
    throw new EvidenceValidationError('INVALID_ENVELOPE', 'Evidence envelope is missing or malformed.');
  }
  if (!SAFE_EVIDENCE_ID_REGEX.test(envelope.evidenceId || '')) {
    throw new EvidenceValidationError('INVALID_ENVELOPE', 'Invalid evidenceId format (expected EVID-...).');
  }
  if (!isControlledEvidenceType(envelope.evidenceType)) {
    throw new EvidenceValidationError('INVALID_ENVELOPE', 'Unsupported controlled evidenceType.');
  }

  const canonicalRevision = typeof binding?.canonicalRevision === 'string' ? binding.canonicalRevision.trim() : '';
  const canonicalArtifactHash =
    typeof binding?.canonicalArtifactHash === 'string' ? binding.canonicalArtifactHash.trim().toLowerCase() : '';

  if (!canonicalRevision) {
    throw new EvidenceValidationError('INVALID_BINDING', 'canonicalRevision binding is required.');
  }
  if (!SHA256_HEX_REGEX.test(canonicalArtifactHash)) {
    throw new EvidenceValidationError('INVALID_BINDING', 'canonicalArtifactHash must be a 64-character SHA-256 hex digest.');
  }

  const verifyRes = EvidenceVerifier.verify(envelope);
  if (!verifyRes.payloadHashMatch || !verifyRes.envelopeHashMatch) {
    throw new EvidenceValidationError(
      'INVALID_ENVELOPE',
      `Envelope integrity verification failed: ${verifyRes.errors.join('; ')}`
    );
  }

  const normalizedEnvelope = JSON.parse(JSON.stringify(envelope)) as EvidenceEnvelope;

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${EVIDENCE_ADVISORY_LOCK_KEY})`);

      const existing = await tx
        .select({
          evidenceId: evidenceRecords.evidenceId,
          canonicalRevision: evidenceRecords.canonicalRevision,
          canonicalArtifactHash: evidenceRecords.canonicalArtifactHash,
        })
        .from(evidenceRecords)
        .where(eq(evidenceRecords.evidenceId, normalizedEnvelope.evidenceId))
        .limit(1);

      if (existing.length > 0) {
        if (existing[0].canonicalRevision !== canonicalRevision) {
          throw new EvidenceConflictError('REVISION_CONFLICT', 'Evidence ID conflicts with stored canonicalRevision.');
        }
        if (existing[0].canonicalArtifactHash !== canonicalArtifactHash) {
          throw new EvidenceConflictError('ARTIFACT_HASH_CONFLICT', 'Evidence ID conflicts with stored canonicalArtifactHash.');
        }
        throw new EvidenceConflictError('DUPLICATE_EVIDENCE_ID', 'Evidence record already exists and is immutable.');
      }

      const headRows = await tx
        .select({
          sequence: evidenceRecords.sequence,
          recordDigest: evidenceRecords.recordDigest,
        })
        .from(evidenceRecords)
        .orderBy(desc(evidenceRecords.sequence))
        .limit(1);

      const sequence = headRows.length > 0 ? headRows[0].sequence + 1 : 1;
      const previousRecordDigest = headRows.length > 0 ? headRows[0].recordDigest : GENESIS_DIGEST;
      const persistedAtIso = new Date().toISOString();
      const verificationState: EvidenceVerificationState = verifyRes.verificationState;

      const evidenceDigest = computeEvidenceDigest({
        evidenceId: normalizedEnvelope.evidenceId,
        evidenceType: normalizedEnvelope.evidenceType,
        canonicalRevision,
        canonicalArtifactHash,
        provenance: normalizedEnvelope.provenance,
        verificationState,
        trustStatus: 'UNPROVEN',
        envelopeHash: normalizedEnvelope.integrity.envelopeHash,
        payloadHash: normalizedEnvelope.integrity.payloadHash,
      });

      const recordDigest = computeRecordDigest({
        sequence,
        previousRecordDigest,
        evidenceDigest,
        persistedAtIso,
        envelope: normalizedEnvelope,
      });

      await tx.insert(evidenceRecords).values({
        sequence,
        evidenceId: normalizedEnvelope.evidenceId,
        evidenceType: normalizedEnvelope.evidenceType,
        canonicalRevision,
        canonicalArtifactHash,
        verificationState,
        trustStatus: 'UNPROVEN',
        evidenceDigest,
        previousRecordDigest,
        recordDigest,
        envelopeJson: normalizedEnvelope,
        createdByUid,
        persistedAtIso,
      });

      return {
        sequence,
        evidenceId: normalizedEnvelope.evidenceId,
        evidenceType: normalizedEnvelope.evidenceType,
        canonicalRevision,
        canonicalArtifactHash,
        verificationState,
        trustStatus: 'UNPROVEN' as const,
        evidenceDigest,
        previousRecordDigest,
        recordDigest,
        persistedAtIso,
        createdByUid,
        envelope: normalizedEnvelope,
      };
    });
  } catch (error) {
    if (error instanceof EvidenceConflictError || error instanceof EvidenceValidationError) {
      throw error;
    }
    const pgCode = (error as { code?: string; cause?: { code?: string } } | null)?.code ??
      (error as { cause?: { code?: string } } | null)?.cause?.code;
    if (pgCode === '23505') {
      throw new EvidenceConflictError('DUPLICATE_EVIDENCE_ID', 'Evidence record already exists and is immutable.');
    }
    console.error('Database evidence append failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function listSqlEvidenceEntries(limit = 100) {
  const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 500);
  try {
    return await db
      .select({
        sequence: evidenceRecords.sequence,
        evidenceId: evidenceRecords.evidenceId,
        evidenceType: evidenceRecords.evidenceType,
        canonicalRevision: evidenceRecords.canonicalRevision,
        canonicalArtifactHash: evidenceRecords.canonicalArtifactHash,
        verificationState: evidenceRecords.verificationState,
        trustStatus: evidenceRecords.trustStatus,
        evidenceDigest: evidenceRecords.evidenceDigest,
        previousRecordDigest: evidenceRecords.previousRecordDigest,
        recordDigest: evidenceRecords.recordDigest,
        persistedAtIso: evidenceRecords.persistedAtIso,
      })
      .from(evidenceRecords)
      .orderBy(asc(evidenceRecords.sequence))
      .limit(safeLimit);
  } catch (error) {
    console.error('Database evidence listing failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function verifySqlEvidenceChain(): Promise<SqlEvidenceChainReport> {
  try {
    const rows = await db
      .select({
        sequence: evidenceRecords.sequence,
        evidenceId: evidenceRecords.evidenceId,
        evidenceType: evidenceRecords.evidenceType,
        canonicalRevision: evidenceRecords.canonicalRevision,
        canonicalArtifactHash: evidenceRecords.canonicalArtifactHash,
        verificationState: evidenceRecords.verificationState,
        trustStatus: evidenceRecords.trustStatus,
        evidenceDigest: evidenceRecords.evidenceDigest,
        previousRecordDigest: evidenceRecords.previousRecordDigest,
        recordDigest: evidenceRecords.recordDigest,
        persistedAtIso: evidenceRecords.persistedAtIso,
        envelopeJson: evidenceRecords.envelopeJson,
      })
      .from(evidenceRecords)
      .orderBy(asc(evidenceRecords.sequence));

    return verifyEvidenceChainRows(rows);
  } catch (error) {
    console.error('Database evidence chain verification failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
