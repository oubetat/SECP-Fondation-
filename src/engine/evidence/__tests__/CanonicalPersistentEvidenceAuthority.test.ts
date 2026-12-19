/**
 * SECP Industrial OS v2 — Canonical Persistent Evidence Authority Tests
 * Mission: SECP-CANONICAL-PERSISTENT-EVIDENCE-AUTHORITY-001
 *
 * Tests genuine atomic Node.js filesystem persistence, real OS child-process restart survival,
 * duplicate/conflict/corruption/partial-commit rejection, zero silent memory fallback,
 * trust separation, and Gate 350 containment.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { execFileSync } from 'child_process';
import { CanonicalPersistentEvidenceAuthority } from '../../industrial-os/evidence-bus/CanonicalPersistentEvidenceAuthority';
import { EvidenceEnvelopeFactory } from '../../industrial-os/evidence-bus/EvidenceEnvelopeFactory';
import { EvidenceBus } from '../../industrial-os/evidence-bus/EvidenceBus';
import { HardAcceptanceGate350 } from '../../certification/HardAcceptanceGate350';
import { createRealGate350NodeBindings } from '../../certification/Gate350RealNodeBindings';
import {
  CertificationMaturityLevel,
  ProductionCertificationVerdict
} from '../../certification/SECPProductionCertificationTypes';

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function makeEnvelope(overrides?: {
  evidenceId?: string;
  parentEvidenceId?: string;
  payload?: Record<string, unknown>;
  sequence?: number;
}) {
  return EvidenceEnvelopeFactory.createEnvelope(
    {
      evidenceId: overrides?.evidenceId ?? `EVID-PERSIST-${crypto.randomBytes(4).toString('hex')}`,
      evidenceType: 'VERIFICATION_EVIDENCE',
      sourceCapability: 'capability:cad.geometry.engine',
      sourceOperation: 'verifyGeometry',
      producerType: 'ENGINE',
      producerId: 'cad-kernel-01',
      correlationId: 'CORR-PERSIST-001',
      parentEvidenceId: overrides?.parentEvidenceId,
      payload: overrides?.payload ?? { check: 'manifold', ok: true }
    },
    overrides?.sequence ?? 1,
    1
  );
}

describe('SECP-CANONICAL-PERSISTENT-EVIDENCE-AUTHORITY-001', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secp-ev-auth-'));
  });

  afterEach(() => {
    EvidenceBus.getInstance().detachPersistentAuthority();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup errors
    }
  });

  it('1. Evidence survives a real OS child-process restart', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    const artifactHash = sha256('PART-BRACKET-REV-1');
    const envelope = makeEnvelope({ evidenceId: 'EVID-RESTART-001' });

    const writeRes = authority.persist({
      envelope,
      binding: {
        canonicalRevision: 'REV-2026-01',
        canonicalArtifactHash: artifactHash
      }
    });

    expect(writeRes.ok).toBe(true);
    expect(writeRes.persistenceStatus).toBe('PERSISTED');
    expect(writeRes.trustStatus).toBe('UNPROVEN');

    // Read & verify from a brand-new Node.js OS process (no shared memory)
    const script = `
      import { CanonicalPersistentEvidenceAuthority } from './src/engine/industrial-os/evidence-bus/CanonicalPersistentEvidenceAuthority.ts';
      const auth = new CanonicalPersistentEvidenceAuthority({ storageDir: ${JSON.stringify(tmpDir)} });
      const res = auth.getById('EVID-RESTART-001', {
        canonicalRevision: 'REV-2026-01',
        canonicalArtifactHash: ${JSON.stringify(artifactHash)}
      });
      const chain = auth.verifyChain();
      console.log(JSON.stringify({ ok: res.ok, persistenceStatus: res.persistenceStatus, status: res.status, trustStatus: res.trustStatus, chainValid: chain.valid, recordCount: chain.recordCount, digest: res.record?.recordDigest }));
    `;
    const stdout = execFileSync(
      'npx',
      ['tsx', '-e', script],
      { cwd: process.cwd(), encoding: 'utf8' }
    );
    const parsed = JSON.parse(stdout.trim().split('\n').pop() || '{}');

    expect(parsed.ok).toBe(true);
    expect(parsed.persistenceStatus).toBe('PERSISTED');
    expect(parsed.status).toBe('VERIFIED_INTEGRITY_UNPROVEN_TRUST');
    expect(parsed.trustStatus).toBe('UNPROVEN');
    expect(parsed.chainValid).toBe(true);
    expect(parsed.recordCount).toBe(1);
    expect(parsed.digest).toBe(writeRes.record?.recordDigest);
  });

  it('2. Persistent evidence can be read and listed through the canonical authority', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    const h1 = sha256('ART-1');
    const h2 = sha256('ART-2');

    const r1 = authority.persist({
      envelope: makeEnvelope({ evidenceId: 'EVID-LIST-001' }),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: h1 }
    });
    const r2 = authority.persist({
      envelope: makeEnvelope({ evidenceId: 'EVID-LIST-002', sequence: 2 }),
      binding: { canonicalRevision: 'REV-2', canonicalArtifactHash: h2 }
    });

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);

    // Instantiate a fresh authority object pointing at the same backend directory
    const freshReader = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    const listRes = freshReader.listEntries();
    expect(listRes.ok).toBe(true);
    expect(listRes.entries.length).toBe(2);
    expect(listRes.entries[1].previousRecordDigest).toBe(listRes.entries[0].recordDigest);

    const read1 = freshReader.getById('EVID-LIST-001', { canonicalRevision: 'REV-1', canonicalArtifactHash: h1 });
    expect(read1.ok).toBe(true);
    expect(read1.record?.evidenceId).toBe('EVID-LIST-001');
    expect(freshReader.verifyChain().valid).toBe(true);
  });

  it('3. On-disk corruption is detected fail-closed', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    const h = sha256('ART-CORRUPT');
    authority.persist({
      envelope: makeEnvelope({ evidenceId: 'EVID-CORRUPT-001' }),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: h }
    });

    // Tamper directly with the persisted record JSON on disk
    const recordFile = path.join(tmpDir, 'records', 'EVID-CORRUPT-001.json');
    const raw = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
    raw.envelope.payload.check = 'TAMPERED';
    fs.writeFileSync(recordFile, JSON.stringify(raw, null, 2));

    const readRes = authority.getById('EVID-CORRUPT-001');
    expect(readRes.ok).toBe(false);
    expect(readRes.persistenceStatus).toBe('FAILED');
    expect(readRes.status).toBe('CORRUPTED');
    expect(readRes.trustStatus).toBe('UNPROVEN');

    const chainRes = authority.verifyChain();
    expect(chainRes.valid).toBe(false);
    expect(chainRes.persistenceStatus).toBe('FAILED');
  });

  it('4. Missing records remain MISSING and UNPROVEN', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    const res = authority.getById('EVID-DOES-NOT-EXIST');
    expect(res.ok).toBe(false);
    expect(res.status).toBe('MISSING');
    expect(res.trustStatus).toBe('UNPROVEN');
  });

  it('5. Duplicate identifiers cannot overwrite existing canonical records', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    const h = sha256('ART-DUP');

    const first = authority.persist({
      envelope: makeEnvelope({ evidenceId: 'EVID-DUP-001', payload: { version: 'FIRST' } }),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: h }
    });
    expect(first.ok).toBe(true);

    const second = authority.persist({
      envelope: makeEnvelope({ evidenceId: 'EVID-DUP-001', payload: { version: 'OVERWRITE_ATTEMPT' } }),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: h }
    });
    expect(second.ok).toBe(false);
    expect(second.persistenceStatus).toBe('FAILED');
    expect(second.errorCode).toBe('DUPLICATE_EVIDENCE_ID');

    const readBack = authority.getById('EVID-DUP-001');
    expect(readBack.ok).toBe(true);
    expect(readBack.record?.envelope.payload.version).toBe('FIRST');
  });

  it('6. Conflicting canonical revisions are rejected on write and read', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    const h = sha256('ART-REV-CONFLICT');

    expect(
      authority.persist({
        envelope: makeEnvelope({ evidenceId: 'EVID-REV-001' }),
        binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: h }
      }).ok
    ).toBe(true);

    const conflict = authority.persist({
      envelope: makeEnvelope({ evidenceId: 'EVID-REV-001' }),
      binding: { canonicalRevision: 'REV-2', canonicalArtifactHash: h }
    });
    expect(conflict.ok).toBe(false);
    expect(conflict.errorCode).toBe('REVISION_CONFLICT');

    const mismatch = authority.getById('EVID-REV-001', { canonicalRevision: 'REV-999' });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.status).toBe('REVISION_MISMATCH');
  });

  it('7. Artifact hash mismatch is rejected on write and read', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    const h1 = sha256('ART-HASH-1');
    const h2 = sha256('ART-HASH-2');

    expect(
      authority.persist({
        envelope: makeEnvelope({ evidenceId: 'EVID-HASH-001' }),
        binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: h1 }
      }).ok
    ).toBe(true);

    const conflict = authority.persist({
      envelope: makeEnvelope({ evidenceId: 'EVID-HASH-001' }),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: h2 }
    });
    expect(conflict.ok).toBe(false);
    expect(conflict.errorCode).toBe('ARTIFACT_HASH_CONFLICT');

    const mismatch = authority.getById('EVID-HASH-001', { canonicalArtifactHash: h2 });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.status).toBe('ARTIFACT_HASH_MISMATCH');

    const malformed = authority.persist({
      envelope: makeEnvelope({ evidenceId: 'EVID-BADHASH-001' }),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: 'not-a-sha256' }
    });
    expect(malformed.ok).toBe(false);
    expect(malformed.errorCode).toBe('INVALID_BINDING');
  });

  it('8. Partial transaction failure rolls back and cannot grant verification', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({
      storageDir: tmpDir,
      onBeforeIndexCommit: () => {
        throw new Error('SIMULATED_POWER_LOSS_BEFORE_INDEX_RENAME');
      }
    });

    const res = authority.persist({
      envelope: makeEnvelope({ evidenceId: 'EVID-PARTIAL-001' }),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: sha256('ART-PARTIAL') }
    });

    expect(res.ok).toBe(false);
    expect(res.persistenceStatus).toBe('FAILED');
    expect(res.errorCode).toBe('PARTIAL_COMMIT_FAILURE');

    // Verify rollback removed unindexed record and temp files
    expect(fs.existsSync(path.join(tmpDir, 'records', 'EVID-PARTIAL-001.json'))).toBe(false);

    const cleanReader = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    expect(cleanReader.getById('EVID-PARTIAL-001').ok).toBe(false);
    expect(cleanReader.getById('EVID-PARTIAL-001').status).toBe('MISSING');
    expect(cleanReader.verifyChain().recordCount).toBe(0);
    expect(cleanReader.verifyChain().valid).toBe(true);
  });

  it('9. Backend unavailability returns explicit UNAVAILABLE', () => {
    const unavailable = new CanonicalPersistentEvidenceAuthority({
      storageDir: tmpDir,
      simulateUnavailable: true
    });

    const persistRes = unavailable.persist({
      envelope: makeEnvelope({ evidenceId: 'EVID-UNAVAIL-001' }),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: sha256('ART-UNAVAIL') }
    });
    expect(persistRes.ok).toBe(false);
    expect(persistRes.persistenceStatus).toBe('UNAVAILABLE');
    expect(persistRes.errorCode).toBe('UNAVAILABLE');

    expect(unavailable.getById('EVID-UNAVAIL-001').status).toBe('UNAVAILABLE');
    expect(unavailable.getStatus().persistenceStatus).toBe('UNAVAILABLE');

    // Also verify real OS path error (file instead of directory)
    const blockingFile = path.join(tmpDir, 'not-a-dir');
    fs.writeFileSync(blockingFile, 'blocker');
    const badPathAuth = new CanonicalPersistentEvidenceAuthority({ storageDir: blockingFile });
    expect(badPathAuth.getStatus().persistenceStatus).toBe('UNAVAILABLE');
  });

  it('10. No in-memory fallback grants persistence when authority rejects or is unavailable', () => {
    const bus = new EvidenceBus();
    // Unattached bus honestly reports UNAVAILABLE
    expect(bus.getPersistenceStatus()).toBe('UNAVAILABLE');

    const unavailable = new CanonicalPersistentEvidenceAuthority({
      storageDir: tmpDir,
      simulateUnavailable: true
    });
    bus.attachPersistentAuthority(unavailable);

    expect(() =>
      bus.publishSync({
        evidenceId: 'EVID-NOFALLBACK-001',
        evidenceType: 'VERIFICATION_EVIDENCE',
        sourceCapability: 'capability:cad.geometry.engine',
        sourceOperation: 'verify',
        correlationId: 'CORR-NOFB',
        payload: { test: true },
        metadata: {
          canonicalRevision: 'REV-1',
          canonicalArtifactHash: sha256('ART-NOFB')
        }
      })
    ).toThrow(/UNAVAILABLE/);

    // Transport memory MUST remain empty after persistence failure!
    expect(bus.getStorage().length).toBe(0);
    expect(bus.getPersistenceStatus()).toBe('UNAVAILABLE');
  });

  it('11. Persisted UNPROVEN evidence remains UNPROVEN on reload', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    // Envelope referencing a non-existent parent -> EvidenceVerifier marks it REJECTED/UNPROVEN (not VERIFIED)
    // Skip parent verification on write so envelope stays UNVERIFIED (not falsely upgraded to VERIFIED)
    const env = makeEnvelope({
      evidenceId: 'EVID-UNPROVEN-001',
      parentEvidenceId: 'EVID-MISSING-PARENT'
    });

    const writeRes = authority.persist({
      envelope: env,
      binding: {
        canonicalRevision: 'REV-1',
        canonicalArtifactHash: sha256('ART-UNPROVEN')
      },
      verificationOptions: { verifyParentExistence: false }
    });

    expect(writeRes.ok).toBe(true);
    expect(writeRes.record?.verificationState).toBe('UNVERIFIED');
    expect(writeRes.record?.trustStatus).toBe('UNPROVEN');

    const readRes = authority.getById('EVID-UNPROVEN-001');
    expect(readRes.ok).toBe(true);
    expect(readRes.status).toBe('UNPROVEN');
    expect(readRes.record?.verificationState).toBe('UNVERIFIED');
    expect(readRes.trustStatus).toBe('UNPROVEN');
  });

  it('12. Evidence storage does not bypass Gate 350', async () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    authority.persist({
      envelope: makeEnvelope({ evidenceId: 'EVID-GATE350-001' }),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: sha256('ART-GATE350') }
    });

    const gate = HardAcceptanceGate350.getInstance();
    const bindings = createRealGate350NodeBindings();
    const report = await gate.executeWithBindings({
      bindings,
      context: {
        canonicalRevision: 'REV-1',
        artifactHash: sha256('ART-GATE350'),
        evaluatedAtMs: Date.now(),
        maxEvidenceAgeMs: 60_000,
        authorizedVerifierIds: new Set(bindings.map(b => b.verifierId)),
        hasValidTrustVerification: false,
        openCriticalRisksCount: 2
      }
    });

    expect(report.passed).toBe(false);
    expect(report.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
    expect(report.maturityTier).toBe(CertificationMaturityLevel.LEVEL_0);
    expect(report.passedChecks).toBe(0);
    expect(report.unprovenChecks).toBe(53);
    expect(report.persistenceStatus).toBe('UNAVAILABLE');
  });

  it('13. Interrupted-write orphan temp files are reported and cleaned by recover() without promoting partial data', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    authority.persist({
      envelope: makeEnvelope({ evidenceId: 'EVID-RECOVER-001' }),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: sha256('ART-RECOVER') }
    });

    // Drop a synthetic partial staging file simulating a crashed write
    const orphanTmp = path.join(tmpDir, 'records', '.tmp-EVID-CRASHED-999.json');
    fs.writeFileSync(orphanTmp, '{"partial":true');

    expect(authority.verifyChain().orphanedTempFiles.length).toBe(1);
    const recovery = authority.recover();
    expect(recovery.cleanedTempFiles.length).toBe(1);
    expect(fs.existsSync(orphanTmp)).toBe(false);
    expect(recovery.chainReport.valid).toBe(true);
    expect(recovery.chainReport.recordCount).toBe(1);
  });
});
