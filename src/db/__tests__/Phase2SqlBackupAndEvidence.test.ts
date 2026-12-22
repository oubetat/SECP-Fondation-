import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import express from 'express';
import http from 'http';
import { EvidenceEnvelopeFactory } from '../../engine/industrial-os/evidence-bus/EvidenceEnvelopeFactory.ts';
import {
  computeEvidenceDigest,
  computeRecordDigest,
  verifyEvidenceChainRows,
} from '../evidenceRepository.ts';
import {
  computeBackupManifestDigest,
  verifyBackupPayloadIntegrity,
  type BackupPayloadSnapshot,
} from '../backupService.ts';
import { requireFirebaseAuth } from '../../middleware/auth.ts';
import { users, evidenceRecords, gateReports, collisionRecords, backupManifests } from '../schema.ts';

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function makeChainRow(params: {
  sequence: number;
  evidenceId: string;
  previousRecordDigest: string;
  revision?: string;
}) {
  const revision = params.revision ?? 'REV-P2-1';
  const artifactHash = sha256(`ART-${params.evidenceId}`);
  const persistedAtIso = '2026-12-22T08:00:00.000Z';
  const envelope = EvidenceEnvelopeFactory.createEnvelope(
    {
      evidenceId: params.evidenceId,
      evidenceType: 'VERIFICATION_EVIDENCE',
      sourceCapability: 'capability:security.auditor',
      sourceOperation: 'phase2ChainTest',
      producerType: 'SYSTEM',
      producerId: 'secp-phase2-verifier',
      correlationId: `CORR-${params.evidenceId}`,
      payload: { seq: params.sequence },
    },
    params.sequence,
    params.sequence
  );

  const evidenceDigest = computeEvidenceDigest({
    evidenceId: envelope.evidenceId,
    evidenceType: envelope.evidenceType,
    canonicalRevision: revision,
    canonicalArtifactHash: artifactHash,
    provenance: envelope.provenance,
    verificationState: 'UNVERIFIED',
    trustStatus: 'UNPROVEN',
    envelopeHash: envelope.integrity.envelopeHash,
    payloadHash: envelope.integrity.payloadHash,
  });

  const recordDigest = computeRecordDigest({
    sequence: params.sequence,
    previousRecordDigest: params.previousRecordDigest,
    evidenceDigest,
    persistedAtIso,
    envelope,
  });

  return {
    sequence: params.sequence,
    evidenceId: envelope.evidenceId,
    evidenceType: envelope.evidenceType,
    canonicalRevision: revision,
    canonicalArtifactHash: artifactHash,
    verificationState: 'UNVERIFIED',
    trustStatus: 'UNPROVEN',
    evidenceDigest,
    previousRecordDigest: params.previousRecordDigest,
    recordDigest,
    persistedAtIso,
    envelopeJson: envelope,
  };
}

async function withServer(app: express.Express, fn: (baseUrl: string) => Promise<void>) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral port');
  }
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Phase 2 — PostgreSQL Schema, Immutable Chain, Backup Verification & Firebase Auth', () => {
  it('defines all five PostgreSQL tables with expected columns', () => {
    expect(users.uid.notNull).toBe(true);
    expect(evidenceRecords.sequence.notNull).toBe(true);
    expect(evidenceRecords.evidenceId.notNull).toBe(true);
    expect(evidenceRecords.trustStatus.default).toBe('UNPROVEN');
    expect(gateReports.reportKey.notNull).toBe(true);
    expect(collisionRecords.executionId.notNull).toBe(true);
    expect(backupManifests.backupId.notNull).toBe(true);
    expect(backupManifests.trustStatus.default).toBe('UNPROVEN');
  });

  it('verifies intact append-only evidence hash chains and detects tampering or trust escalation', () => {
    const genesis = '0'.repeat(64);
    const r1 = makeChainRow({ sequence: 1, evidenceId: 'EVID-SQL-001', previousRecordDigest: genesis });
    const r2 = makeChainRow({ sequence: 2, evidenceId: 'EVID-SQL-002', previousRecordDigest: r1.recordDigest });

    const valid = verifyEvidenceChainRows([r1, r2]);
    expect(valid.valid).toBe(true);
    expect(valid.recordCount).toBe(2);
    expect(valid.headDigest).toBe(r2.recordDigest);
    expect(valid.trustStatus).toBe('UNPROVEN');

    // Broken previousRecordDigest
    const brokenChain = verifyEvidenceChainRows([
      r1,
      { ...r2, previousRecordDigest: 'f'.repeat(64) },
    ]);
    expect(brokenChain.valid).toBe(false);
    expect(brokenChain.errors.some((e) => e.includes('Hash chain break'))).toBe(true);

    // Illegal trustStatus escalation
    const escalated = verifyEvidenceChainRows([{ ...r1, trustStatus: 'PASS' }]);
    expect(escalated.valid).toBe(false);
    expect(escalated.errors.some((e) => e.includes('trustStatus escalation'))).toBe(true);

    // Sequence gap
    const gapped = verifyEvidenceChainRows([r1, { ...r2, sequence: 3 }]);
    expect(gapped.valid).toBe(false);
    expect(gapped.errors.some((e) => e.includes('Sequence break'))).toBe(true);
  });

  it('verifies SHA-256 backup manifests strictly and rejects tampered payloads or broken chains', () => {
    const genesis = '0'.repeat(64);
    const r1 = makeChainRow({ sequence: 1, evidenceId: 'EVID-BKP-001', previousRecordDigest: genesis });
    const payload: BackupPayloadSnapshot = {
      schemaVersion: '1.0.0',
      createdAtIso: '2026-12-22T08:00:00.000Z',
      evidenceRows: [r1],
      gateReportRows: [{ reportKey: 'GATE-ALL-1', sha256: sha256('{}') }],
      collisionRecordRows: [],
    };
    const manifestSha256 = computeBackupManifestDigest(payload);

    const ok = verifyBackupPayloadIntegrity({
      backupId: 'BKP-TEST-1',
      expectedSha256: manifestSha256,
      signatureAlgorithm: 'UNSIGNED_SHA256_INTEGRITY_ONLY',
      payload,
    });
    expect(ok.valid).toBe(true);
    expect(ok.status).toBe('VALID_INTEGRITY_UNPROVEN_TRUST');
    expect(ok.trustStatus).toBe('UNPROVEN');
    expect(ok.evidenceChainValid).toBe(true);

    // Tamper with gate report payload without updating manifestSha256
    const tamperedPayload: BackupPayloadSnapshot = {
      ...payload,
      gateReportRows: [{ reportKey: 'GATE-ALL-1', sha256: sha256('tampered') }],
    };
    const badDigest = verifyBackupPayloadIntegrity({
      backupId: 'BKP-TEST-1',
      expectedSha256: manifestSha256,
      signatureAlgorithm: 'UNSIGNED_SHA256_INTEGRITY_ONLY',
      payload: tamperedPayload,
    });
    expect(badDigest.valid).toBe(false);
    expect(badDigest.status).toBe('INVALID');

    // Broken evidence chain even if outer manifest SHA-256 matches
    const brokenPayload: BackupPayloadSnapshot = {
      ...payload,
      evidenceRows: [{ ...r1, trustStatus: 'PASS' }],
    };
    const brokenDigest = computeBackupManifestDigest(brokenPayload);
    const badChain = verifyBackupPayloadIntegrity({
      backupId: 'BKP-TEST-2',
      expectedSha256: brokenDigest,
      signatureAlgorithm: 'UNSIGNED_SHA256_INTEGRITY_ONLY',
      payload: brokenPayload,
    });
    expect(badChain.valid).toBe(false);
    expect(badChain.evidenceChainValid).toBe(false);
  });

  it('rejects missing or empty Firebase Bearer tokens fail-closed with 401', async () => {
    const app = express();
    app.get('/protected', requireFirebaseAuth, (_req, res) => res.json({ ok: true }));

    await withServer(app, async (url) => {
      const missing = await fetch(`${url}/protected`);
      expect(missing.status).toBe(401);

      const empty = await fetch(`${url}/protected`, { headers: { Authorization: 'Bearer   ' } });
      expect(empty.status).toBe(401);

      const basic = await fetch(`${url}/protected`, { headers: { Authorization: 'Basic abc' } });
      expect(basic.status).toBe(401);
    });
  });
});
