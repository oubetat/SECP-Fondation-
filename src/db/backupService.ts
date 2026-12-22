import crypto from 'crypto';
import { asc, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { backupManifests, collisionRecords, evidenceRecords, gateReports } from './schema.ts';
import { verifyEvidenceChainRows } from './evidenceRepository.ts';
import { EvidenceEnvelopeFactory } from '../engine/industrial-os/evidence-bus/EvidenceEnvelopeFactory.ts';
import type { ExternalKmsSignerPort } from '../engine/trust/ExternalKmsSignerAdapter.ts';
import {
  signBackupManifestEnvelope,
  verifySignedBackupEnvelope,
  type SignedBackupEnvelope,
} from '../engine/trust/PkcsBackupAndCertificateSigner.ts';
import { getSigningKeyDescriptor } from './trustRepository.ts';

export interface BackupPayloadSnapshot {
  readonly schemaVersion: '1.0.0';
  readonly createdAtIso: string;
  readonly evidenceRows: ReadonlyArray<Record<string, unknown>>;
  readonly gateReportRows: ReadonlyArray<Record<string, unknown>>;
  readonly collisionRecordRows: ReadonlyArray<Record<string, unknown>>;
}

export interface BackupVerificationResult {
  readonly backupId: string;
  readonly valid: boolean;
  readonly status: 'VALID_INTEGRITY_UNPROVEN_TRUST' | 'INVALID' | 'NOT_FOUND';
  readonly trustStatus: 'UNPROVEN';
  readonly signatureAlgorithm: string;
  readonly manifestSha256: string | null;
  readonly computedSha256: string | null;
  readonly evidenceChainValid: boolean;
  readonly recordCount: number;
  readonly headDigest: string | null;
  readonly errors: readonly string[];
}

export function computeBackupManifestDigest(payload: BackupPayloadSnapshot): string {
  return crypto
    .createHash('sha256')
    .update(EvidenceEnvelopeFactory.canonicalJsonStringify(payload), 'utf8')
    .digest('hex');
}

/**
 * Pure verification helper checking manifest SHA-256 integrity AND embedded evidence hash-chain validity.
 * Never upgrades trustStatus to PASS without external KMS/HSM signature verification.
 */
export function verifyBackupPayloadIntegrity(params: {
  backupId: string;
  expectedSha256: string;
  signatureAlgorithm: string;
  payload: BackupPayloadSnapshot;
}): BackupVerificationResult {
  const errors: string[] = [];
  if (!params.payload || params.payload.schemaVersion !== '1.0.0') {
    errors.push('Invalid or unsupported backup payload schemaVersion.');
  }
  if (!Array.isArray(params.payload?.evidenceRows)) {
    errors.push('Backup payload is missing evidenceRows array.');
  }
  if (!Array.isArray(params.payload?.gateReportRows)) {
    errors.push('Backup payload is missing gateReportRows array.');
  }
  if (!Array.isArray(params.payload?.collisionRecordRows)) {
    errors.push('Backup payload is missing collisionRecordRows array.');
  }

  let computedSha256: string | null = null;
  if (errors.length === 0) {
    computedSha256 = computeBackupManifestDigest(params.payload);
    if (computedSha256 !== params.expectedSha256) {
      errors.push('Backup manifest SHA-256 mismatch (tampering or corruption detected).');
    }
  }

  const chainCheck = Array.isArray(params.payload?.evidenceRows)
    ? verifyEvidenceChainRows(params.payload.evidenceRows as any)
    : { valid: false, recordCount: 0, headDigest: null, errors: ['Missing evidenceRows'] };

  if (!chainCheck.valid) {
    errors.push(...chainCheck.errors);
  }

  const valid = errors.length === 0;
  return {
    backupId: params.backupId,
    valid,
    status: valid ? 'VALID_INTEGRITY_UNPROVEN_TRUST' : 'INVALID',
    trustStatus: 'UNPROVEN',
    signatureAlgorithm: params.signatureAlgorithm,
    manifestSha256: params.expectedSha256,
    computedSha256,
    evidenceChainValid: chainCheck.valid,
    recordCount: chainCheck.recordCount,
    headDigest: chainCheck.headDigest,
    errors: Object.freeze(errors),
  };
}

/**
 * Creates a consistent PostgreSQL snapshot manifest and persists it with SHA-256 digest.
 * Marked explicitly as UNSIGNED_SHA256_INTEGRITY_ONLY / UNPROVEN until KMS/HSM signing is provisioned.
 */
export async function createBackupManifest(createdByUid: string) {
  const createdAtIso = new Date().toISOString();
  const backupId = `BKP-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

  try {
    return await db.transaction(async (tx) => {
      const evRows = await tx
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
          envelopeJson: evidenceRecords.envelopeJson,
          createdByUid: evidenceRecords.createdByUid,
          persistedAtIso: evidenceRecords.persistedAtIso,
        })
        .from(evidenceRecords)
        .orderBy(asc(evidenceRecords.sequence));

      const gateRows = await tx
        .select({
          reportKey: gateReports.reportKey,
          phase: gateReports.phase,
          resultsJson: gateReports.resultsJson,
          sha256: gateReports.sha256,
          persistenceStatus: gateReports.persistenceStatus,
          executedByUid: gateReports.executedByUid,
          savedAtIso: gateReports.savedAtIso,
        })
        .from(gateReports)
        .orderBy(asc(gateReports.id));

      const colRows = await tx
        .select({
          executionId: collisionRecords.executionId,
          domain: collisionRecords.domain,
          documentId: collisionRecords.documentId,
          documentRevision: collisionRecords.documentRevision,
          provenanceHash: collisionRecords.provenanceHash,
          inputJson: collisionRecords.inputJson,
          resultJson: collisionRecords.resultJson,
          createdByUid: collisionRecords.createdByUid,
        })
        .from(collisionRecords)
        .orderBy(asc(collisionRecords.id));

      const chainCheck = verifyEvidenceChainRows(evRows);
      if (!chainCheck.valid) {
        throw new Error(`Cannot snapshot corrupted evidence chain: ${chainCheck.errors.join('; ')}`);
      }

      const payload: BackupPayloadSnapshot = {
        schemaVersion: '1.0.0',
        createdAtIso,
        evidenceRows: evRows,
        gateReportRows: gateRows,
        collisionRecordRows: colRows,
      };
      const manifestSha256 = computeBackupManifestDigest(payload);

      await tx.insert(backupManifests).values({
        backupId,
        manifestSha256,
        recordCount: evRows.length,
        headDigest: chainCheck.headDigest,
        gateReportCount: gateRows.length,
        collisionRecordCount: colRows.length,
        signatureAlgorithm: 'UNSIGNED_SHA256_INTEGRITY_ONLY',
        trustStatus: 'UNPROVEN',
        payloadJson: payload,
        createdByUid,
        createdAtIso,
        verificationStatus: 'VALID_INTEGRITY_UNPROVEN_TRUST',
        verifiedAtIso: createdAtIso,
      });

      return {
        backupId,
        manifestSha256,
        recordCount: evRows.length,
        headDigest: chainCheck.headDigest,
        gateReportCount: gateRows.length,
        collisionRecordCount: colRows.length,
        signatureAlgorithm: 'UNSIGNED_SHA256_INTEGRITY_ONLY' as const,
        trustStatus: 'UNPROVEN' as const,
        createdAtIso,
      };
    });
  } catch (error) {
    console.error('Database backup creation failed:', error);
    throw new Error('Backup creation failed. Please try again later.', { cause: error });
  }
}

export async function listBackupManifests(limit = 50) {
  const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 200);
  try {
    return await db
      .select({
        backupId: backupManifests.backupId,
        manifestSha256: backupManifests.manifestSha256,
        recordCount: backupManifests.recordCount,
        headDigest: backupManifests.headDigest,
        gateReportCount: backupManifests.gateReportCount,
        collisionRecordCount: backupManifests.collisionRecordCount,
        signatureAlgorithm: backupManifests.signatureAlgorithm,
        trustStatus: backupManifests.trustStatus,
        verificationStatus: backupManifests.verificationStatus,
        verifiedAtIso: backupManifests.verifiedAtIso,
        createdAtIso: backupManifests.createdAtIso,
      })
      .from(backupManifests)
      .orderBy(desc(backupManifests.id))
      .limit(safeLimit);
  } catch (error) {
    console.error('Database backup list failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function signStoredBackupManifest(backupId: string, signer: ExternalKmsSignerPort) {
  const status = signer.getStatus();
  if (!status.configured) {
    return {
      ok: false as const,
      errorCode: 'KMS_NOT_CONFIGURED' as const,
      errorMessage: status.reason,
    };
  }
  try {
    const rows = await db
      .select()
      .from(backupManifests)
      .where(eq(backupManifests.backupId, backupId))
      .limit(1);

    if (rows.length === 0) {
      return {
        ok: false as const,
        errorCode: 'NOT_FOUND' as const,
        errorMessage: 'Backup manifest not found.',
      };
    }

    const row = rows[0];
    const integrity = verifyBackupPayloadIntegrity({
      backupId: row.backupId,
      expectedSha256: row.manifestSha256,
      signatureAlgorithm: row.signatureAlgorithm,
      payload: row.payloadJson as BackupPayloadSnapshot,
    });
    if (!integrity.valid) {
      return {
        ok: false as const,
        errorCode: 'INTEGRITY_CHECK_FAILED' as const,
        errorMessage: `Cannot sign corrupted backup manifest: ${integrity.errors.join('; ')}`,
      };
    }

    const signed = await signBackupManifestEnvelope(
      {
        backupId: row.backupId,
        manifestSha256: row.manifestSha256,
        recordCount: row.recordCount,
        headDigest: row.headDigest,
        createdAtIso: row.createdAtIso,
      },
      signer
    );
    if (!signed.ok) {
      return {
        ok: false as const,
        errorCode: signed.errorCode,
        errorMessage: signed.errorMessage,
      };
    }

    await db
      .update(backupManifests)
      .set({
        signatureAlgorithm: signed.envelope.payload.algorithm,
        signatureEnvelopeJson: signed.envelope,
        verificationStatus: 'SIGNED_UNPROVEN_ANCHOR',
        verifiedAtIso: new Date().toISOString(),
      })
      .where(eq(backupManifests.backupId, backupId));

    return {
      ok: true as const,
      backupId,
      trustStatus: 'UNPROVEN' as const,
      signatureEnvelope: signed.envelope,
    };
  } catch (error) {
    console.error('Database backup signing failed:', error);
    throw new Error('Backup signing failed. Please try again later.', { cause: error });
  }
}

export async function verifyStoredBackupManifest(backupId: string): Promise<BackupVerificationResult> {
  try {
    const rows = await db
      .select()
      .from(backupManifests)
      .where(eq(backupManifests.backupId, backupId))
      .limit(1);

    if (rows.length === 0) {
      return {
        backupId,
        valid: false,
        status: 'NOT_FOUND',
        trustStatus: 'UNPROVEN',
        signatureAlgorithm: 'UNKNOWN',
        manifestSha256: null,
        computedSha256: null,
        evidenceChainValid: false,
        recordCount: 0,
        headDigest: null,
        errors: Object.freeze(['Backup manifest not found.']),
      };
    }

    const row = rows[0];
    const base = verifyBackupPayloadIntegrity({
      backupId: row.backupId,
      expectedSha256: row.manifestSha256,
      signatureAlgorithm: row.signatureAlgorithm,
      payload: row.payloadJson as BackupPayloadSnapshot,
    });

    const errors = [...base.errors];
    if (row.signatureEnvelopeJson && row.signatureAlgorithm !== 'UNSIGNED_SHA256_INTEGRITY_ONLY') {
      const envelope = row.signatureEnvelopeJson as SignedBackupEnvelope;
      const key = envelope?.payload?.keyId ? await getSigningKeyDescriptor(envelope.payload.keyId) : null;
      const sigOutcome = verifySignedBackupEnvelope({ envelope, key });
      if (!sigOutcome.valid) {
        errors.push(`Backup signature invalid (${sigOutcome.code}): ${sigOutcome.reason}`);
      }
    }

    const valid = errors.length === 0;
    const verification: BackupVerificationResult = {
      ...base,
      valid,
      status: valid ? 'VALID_INTEGRITY_UNPROVEN_TRUST' : 'INVALID',
      errors: Object.freeze(errors),
    };

    await db
      .update(backupManifests)
      .set({
        verifiedAtIso: new Date().toISOString(),
        verificationStatus: verification.status,
      })
      .where(eq(backupManifests.backupId, backupId));

    return verification;
  } catch (error) {
    console.error('Database backup verification failed:', error);
    throw new Error('Backup verification failed. Please try again later.', { cause: error });
  }
}

/**
 * Verifies backup integrity strictly FIRST, then restores only missing records idempotently
 * inside a transaction without overwriting any existing immutable rows.
 */
export async function restoreStoredBackupManifest(backupId: string) {
  const verification = await verifyStoredBackupManifest(backupId);
  if (verification.status === 'NOT_FOUND') {
    return { ok: false as const, errorCode: 'NOT_FOUND', verification };
  }
  if (!verification.valid) {
    return { ok: false as const, errorCode: 'INTEGRITY_CHECK_FAILED', verification };
  }

  try {
    const rows = await db
      .select({ payloadJson: backupManifests.payloadJson })
      .from(backupManifests)
      .where(eq(backupManifests.backupId, backupId))
      .limit(1);

    const payload = rows[0].payloadJson as BackupPayloadSnapshot;

    const counts = await db.transaction(async (tx) => {
      let evidenceInserted = 0;
      for (const ev of payload.evidenceRows) {
        const res = await tx
          .insert(evidenceRecords)
          .values(ev as any)
          .onConflictDoNothing()
          .returning({ id: evidenceRecords.id });
        evidenceInserted += res.length;
      }

      let gatesInserted = 0;
      for (const gate of payload.gateReportRows) {
        const res = await tx
          .insert(gateReports)
          .values(gate as any)
          .onConflictDoNothing()
          .returning({ id: gateReports.id });
        gatesInserted += res.length;
      }

      let collisionsInserted = 0;
      for (const col of payload.collisionRecordRows) {
        const res = await tx
          .insert(collisionRecords)
          .values(col as any)
          .onConflictDoNothing()
          .returning({ id: collisionRecords.id });
        collisionsInserted += res.length;
      }

      return { evidenceInserted, gatesInserted, collisionsInserted };
    });

    return {
      ok: true as const,
      backupId,
      trustStatus: 'UNPROVEN' as const,
      verification,
      restoredCounts: counts,
    };
  } catch (error) {
    console.error('Database backup restore failed:', error);
    throw new Error('Backup restore failed. Please try again later.', { cause: error });
  }
}
