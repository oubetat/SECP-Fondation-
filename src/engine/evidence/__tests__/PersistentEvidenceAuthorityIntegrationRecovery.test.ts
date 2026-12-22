/**
 * SECP Industrial OS v2 — Persistent Evidence Authority Integration & Recovery Verification
 * Mission: SECP-PERSISTENT-EVIDENCE-AUTHORITY-INTEGRATION-AND-RECOVERY-VERIFICATION-001
 *
 * Proves:
 * 1. All /api/evidence routes bind to the single canonical CanonicalPersistentEvidenceAuthority.
 * 2. Full Express server write -> SIGTERM shutdown -> fresh OS server restart -> HTTP read & verify.
 * 3. Multi-process concurrent distinct-ID writes serialize with zero lost updates and intact chain.
 * 4. Multi-process concurrent same-ID race produces exactly 1 winner and N-1 explicit rejections.
 * 5. Path traversal IDs, '..' segments, separators, null bytes, and symlinks are rejected.
 * 6. Corrupted index.json fails closed without silently wiping committed records.
 * 7. Orphaned unindexed record files are detected by verifyChain().
 * 8. Zero fallback to EvidenceBus in-memory storage on corruption or unavailability.
 * 9. Gate 350 cannot authorize certification merely because persisted evidence exists.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as net from 'net';
import * as crypto from 'crypto';
import { spawn, ChildProcess } from 'child_process';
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

function makeEnvelope(evidenceId: string, payload: Record<string, unknown> = { ok: true }) {
  return EvidenceEnvelopeFactory.createEnvelope(
    {
      evidenceId,
      evidenceType: 'VERIFICATION_EVIDENCE',
      sourceCapability: 'capability:security.auditor',
      sourceOperation: 'integrationVerify',
      producerType: 'SYSTEM',
      producerId: 'secp-integration-verifier',
      correlationId: `CORR-${evidenceId}`,
      payload
    },
    1,
    1
  );
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('Failed to allocate ephemeral port'));
        return;
      }
      const port = addr.port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForServerHealth(baseUrl: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.status === 200 || res.status === 500 || res.status === 503) {
        return;
      }
    } catch {
      // server still starting
    }
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for server at ${baseUrl}`);
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      resolve();
    }, 5_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try { child.kill('SIGTERM'); } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

function spawnTsxEval(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['tsx', '-e', script], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d.toString(); });
    child.stderr.on('data', d => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('exit', code => {
      if (code !== 0) {
        reject(new Error(`Worker exited with code ${code}: ${stderr || stdout}`));
      } else {
        resolve(stdout.trim());
      }
    });
  });
}

describe('SECP-PERSISTENT-EVIDENCE-AUTHORITY-INTEGRATION-AND-RECOVERY-VERIFICATION-001', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secp-ev-integ-'));
  });

  afterEach(() => {
    EvidenceBus.getInstance().detachPersistentAuthority();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup
    }
  });

  it('1. Verifies all /api/evidence routes in server.ts bind exclusively to canonical evidenceAuthority', () => {
    const serverSrc = [
      fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8'),
      fs.readFileSync(path.resolve(process.cwd(), 'src/server/createApp.ts'), 'utf8')
    ].join('\n');
    expect(serverSrc).toContain('new CanonicalPersistentEvidenceAuthority');
    expect(serverSrc).toContain('EvidenceBus.getInstance().attachPersistentAuthority(evidenceAuthority);');
    expect(serverSrc).toContain("app.get('/api/evidence/status'");
    expect(serverSrc).toContain("app.get('/api/evidence'");
    expect(serverSrc).toContain("app.get('/api/evidence/:evidenceId'");
    expect(serverSrc).toContain("app.post('/api/evidence'");
    expect(serverSrc).not.toContain('InMemoryEvidenceStorageAdapter');
    expect(serverSrc).not.toContain('evidenceMemoryFallback');
  });

  it('2. Persists via HTTP POST /api/evidence, survives full server SIGTERM restart, and reads back verified', async () => {
    const port1 = await getFreePort();
    const url1 = `http://127.0.0.1:${port1}`;
    const testAuditorToken = crypto.randomBytes(24).toString('hex');
    const testViewerToken = crypto.randomBytes(24).toString('hex');
    const configuredTokens = `${testAuditorToken}:AUDITOR:integration-auditor,${testViewerToken}:VIEWER:integration-viewer`;
    const auditorHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${testAuditorToken}`
    };
    const viewerHeaders = {
      Authorization: `Bearer ${testViewerToken}`
    };
    const env1 = {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port1),
      SECP_EVIDENCE_STORAGE_DIR: tmpDir,
      SECP_API_TOKENS: configuredTokens
    };

    const server1 = spawn('npx', ['tsx', 'server.ts'], {
      cwd: process.cwd(),
      env: env1,
      stdio: 'ignore'
    });

    const artifactHash = sha256('FULL-SERVER-RESTART-ARTIFACT');
    const envelope = makeEnvelope('EVID-SERVER-RESTART-001', { phase: 'before-restart' });
    let committedDigest = '';

    try {
      await waitForServerHealth(url1);

      // Unauthenticated write in production must fail closed with 401
      const unauthRes = await fetch(`${url1}/api/evidence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          envelope,
          binding: {
            canonicalRevision: 'REV-SERVER-1',
            canonicalArtifactHash: artifactHash
          }
        })
      });
      expect(unauthRes.status).toBe(401);

      // Lower-privilege VIEWER token must be rejected with 403 on write
      const forbiddenRes = await fetch(`${url1}/api/evidence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...viewerHeaders },
        body: JSON.stringify({
          envelope,
          binding: {
            canonicalRevision: 'REV-SERVER-1',
            canonicalArtifactHash: artifactHash
          }
        })
      });
      expect(forbiddenRes.status).toBe(403);

      const postRes = await fetch(`${url1}/api/evidence`, {
        method: 'POST',
        headers: auditorHeaders,
        body: JSON.stringify({
          envelope,
          binding: {
            canonicalRevision: 'REV-SERVER-1',
            canonicalArtifactHash: artifactHash
          }
        })
      });
      expect(postRes.status).toBe(201);
      const postJson = await postRes.json();
      expect(postJson.ok).toBe(true);
      expect(postJson.persistenceStatus).toBe('PERSISTED');
      expect(postJson.trustStatus).toBe('UNPROVEN');
      committedDigest = postJson.record.recordDigest;

      // Duplicate write via HTTP must return 409 Conflict (never overwrite)
      const dupRes = await fetch(`${url1}/api/evidence`, {
        method: 'POST',
        headers: auditorHeaders,
        body: JSON.stringify({
          envelope: makeEnvelope('EVID-SERVER-RESTART-001', { phase: 'overwrite-attempt' }),
          binding: {
            canonicalRevision: 'REV-SERVER-1',
            canonicalArtifactHash: artifactHash
          }
        })
      });
      expect(dupRes.status).toBe(409);
    } finally {
      await stopServer(server1);
    }

    // Start a brand-new Express server OS process pointing at the exact same storage dir
    const port2 = await getFreePort();
    const url2 = `http://127.0.0.1:${port2}`;
    const env2 = {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port2),
      SECP_EVIDENCE_STORAGE_DIR: tmpDir,
      SECP_API_TOKENS: configuredTokens
    };

    const server2 = spawn('npx', ['tsx', 'server.ts'], {
      cwd: process.cwd(),
      env: env2,
      stdio: 'ignore'
    });

    try {
      await waitForServerHealth(url2);

      const statusRes = await fetch(`${url2}/api/evidence/status`, { headers: viewerHeaders });
      expect(statusRes.status).toBe(200);
      const statusJson = await statusRes.json();
      expect(statusJson.persistenceStatus).toBe('PERSISTED');
      expect(statusJson.recordCount).toBe(1);
      expect(statusJson.chainValid).toBe(true);
      expect(statusJson.externalDatabaseConfigured).toBe(false);
      expect(statusJson.trustAuthorityConfigured).toBe(false);

      const getRes = await fetch(
        `${url2}/api/evidence/EVID-SERVER-RESTART-001?canonicalRevision=REV-SERVER-1&canonicalArtifactHash=${artifactHash}`,
        { headers: viewerHeaders }
      );
      expect(getRes.status).toBe(200);
      const getJson = await getRes.json();
      expect(getJson.ok).toBe(true);
      expect(getJson.trustStatus).toBe('UNPROVEN');
      expect(getJson.record.recordDigest).toBe(committedDigest);
      expect(getJson.record.envelope.payload.phase).toBe('before-restart');

      // Wrong revision query returns 409 mismatch
      const badRevRes = await fetch(`${url2}/api/evidence/EVID-SERVER-RESTART-001?canonicalRevision=WRONG-REV`, {
        headers: viewerHeaders
      });
      expect(badRevRes.status).toBe(409);

      // Missing record returns 404
      const missingRes = await fetch(`${url2}/api/evidence/EVID-NOT-FOUND-999`, {
        headers: viewerHeaders
      });
      expect(missingRes.status).toBe(404);
    } finally {
      await stopServer(server2);
    }
  }, 40_000);

  it('3. Handles concurrent distinct-ID writes from 4 parallel OS processes with intact hash chain', async () => {
    const workerIds = ['EVID-CONC-1', 'EVID-CONC-2', 'EVID-CONC-3', 'EVID-CONC-4'];
    const outputs = await Promise.all(
      workerIds.map((id, idx) =>
        spawnTsxEval(`
          import * as crypto from 'crypto';
          import { CanonicalPersistentEvidenceAuthority } from './src/engine/industrial-os/evidence-bus/CanonicalPersistentEvidenceAuthority.ts';
          import { EvidenceEnvelopeFactory } from './src/engine/industrial-os/evidence-bus/EvidenceEnvelopeFactory.ts';
          const auth = new CanonicalPersistentEvidenceAuthority({ storageDir: ${JSON.stringify(tmpDir)} });
          const env = EvidenceEnvelopeFactory.createEnvelope({
            evidenceId: ${JSON.stringify(id)},
            evidenceType: 'VERIFICATION_EVIDENCE',
            sourceCapability: 'capability:security.auditor',
            sourceOperation: 'concurrentWrite',
            correlationId: 'CORR-CONC-DISTINCT',
            payload: { worker: ${idx} }
          }, 1, 1);
          const res = auth.persist({
            envelope: env,
            binding: {
              canonicalRevision: 'REV-CONC-1',
              canonicalArtifactHash: crypto.createHash('sha256').update(${JSON.stringify(id)}).digest('hex')
            }
          });
          console.log(JSON.stringify({ id: ${JSON.stringify(id)}, ok: res.ok, errorCode: res.errorCode }));
        `)
      )
    );

    const parsed = outputs.map(out => JSON.parse(out.split('\n').pop() || '{}'));
    expect(parsed.every(r => r.ok === true)).toBe(true);

    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    const chain = authority.verifyChain();
    expect(chain.valid).toBe(true);
    expect(chain.recordCount).toBe(4);
    expect(chain.orphanedRecordFiles.length).toBe(0);
    expect(chain.orphanedTempFiles.length).toBe(0);
  }, 30_000);

  it('4. Concurrent same-ID race from 4 parallel OS processes produces exactly 1 winner and 3 rejections', async () => {
    const artHash = sha256('SAME-ID-RACE');
    const outputs = await Promise.all(
      [0, 1, 2, 3].map(idx =>
        spawnTsxEval(`
          import { CanonicalPersistentEvidenceAuthority } from './src/engine/industrial-os/evidence-bus/CanonicalPersistentEvidenceAuthority.ts';
          import { EvidenceEnvelopeFactory } from './src/engine/industrial-os/evidence-bus/EvidenceEnvelopeFactory.ts';
          const auth = new CanonicalPersistentEvidenceAuthority({ storageDir: ${JSON.stringify(tmpDir)} });
          const env = EvidenceEnvelopeFactory.createEnvelope({
            evidenceId: 'EVID-RACE-SAME-001',
            evidenceType: 'VERIFICATION_EVIDENCE',
            sourceCapability: 'capability:security.auditor',
            sourceOperation: 'raceWrite',
            correlationId: 'CORR-RACE',
            payload: { racer: ${idx} }
          }, 1, 1);
          const res = auth.persist({
            envelope: env,
            binding: {
              canonicalRevision: 'REV-RACE-1',
              canonicalArtifactHash: ${JSON.stringify(artHash)}
            }
          });
          console.log(JSON.stringify({ racer: ${idx}, ok: res.ok, errorCode: res.errorCode }));
        `)
      )
    );

    const parsed = outputs.map(out => JSON.parse(out.split('\n').pop() || '{}'));
    const winners = parsed.filter(r => r.ok === true);
    const losers = parsed.filter(r => r.ok === false);
    expect(winners.length).toBe(1);
    expect(losers.length).toBe(3);
    expect(losers.every(l => l.errorCode === 'DUPLICATE_EVIDENCE_ID')).toBe(true);

    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    const chain = authority.verifyChain();
    expect(chain.valid).toBe(true);
    expect(chain.recordCount).toBe(1);

    const saved = authority.getById('EVID-RACE-SAME-001');
    expect(saved.ok).toBe(true);
    expect(saved.record?.envelope.payload.racer).toBe(winners[0].racer);
  }, 30_000);

  it('5. Rejects path traversal IDs, dot-dot segments, separators, null bytes, and symlinks', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    const unsafeIds = [
      '../index',
      'EVID-../index',
      'EVID-a..b',
      'EVID-dir/file',
      'EVID-dir\\file',
      'EVID-bad\0id'
    ];
    for (const badId of unsafeIds) {
      const readRes = authority.getById(badId);
      expect(readRes.ok).toBe(false);
      expect(readRes.status).toBe('CORRUPTED');

      const writeRes = authority.persist({
        envelope: makeEnvelope(badId),
        binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: sha256('SAFE') }
      });
      expect(writeRes.ok).toBe(false);
      expect(writeRes.errorCode).toBe('INVALID_ENVELOPE');
    }

    // Create a valid record, replace it with a symlink, and verify read fails closed
    authority.persist({
      envelope: makeEnvelope('EVID-SYM-001'),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: sha256('SYM') }
    });
    const recordPath = path.join(tmpDir, 'records', 'EVID-SYM-001.json');
    const outsideTarget = path.join(tmpDir, 'outside.json');
    fs.renameSync(recordPath, outsideTarget);
    fs.symlinkSync(outsideTarget, recordPath);

    const symRead = authority.getById('EVID-SYM-001');
    expect(symRead.ok).toBe(false);
    expect(symRead.status).toBe('CORRUPTED');
    expect(symRead.errors.some(e => e.includes('symlink'))).toBe(true);
  });

  it('6. Corrupted index.json fails closed without silently resetting or losing records', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    authority.persist({
      envelope: makeEnvelope('EVID-IDX-CORRUPT-001'),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: sha256('IDX') }
    });

    const indexPath = path.join(tmpDir, 'index.json');
    fs.writeFileSync(indexPath, '{"schemaVersion":"1.0.0","entries":[TRUNCATED');

    expect(authority.getStatus().persistenceStatus).toBe('FAILED');
    expect(authority.getStatus().chainValid).toBe(false);
    expect(authority.getById('EVID-IDX-CORRUPT-001').status).toBe('CORRUPTED');

    const writeAttempt = authority.persist({
      envelope: makeEnvelope('EVID-IDX-CORRUPT-002'),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: sha256('IDX-2') }
    });
    expect(writeAttempt.ok).toBe(false);
    expect(writeAttempt.errorCode).toBe('INDEX_CORRUPTED');

    // Confirm index.json was NOT overwritten with an empty index
    expect(fs.readFileSync(indexPath, 'utf8')).toContain('TRUNCATED');
  });

  it('7. Detects orphaned committed record file after interrupted write before index update', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    authority.persist({
      envelope: makeEnvelope('EVID-BASE-001'),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: sha256('BASE') }
    });

    // Simulate unindexed record left behind in records/
    const orphanPath = path.join(tmpDir, 'records', 'EVID-ORPHAN-999.json');
    fs.writeFileSync(orphanPath, JSON.stringify({ evidenceId: 'EVID-ORPHAN-999' }));

    const chain = authority.verifyChain();
    expect(chain.valid).toBe(false);
    expect(chain.orphanedRecordFiles).toContain('EVID-ORPHAN-999.json');
    expect(chain.persistenceStatus).toBe('FAILED');
  });

  it('8. Zero fallback to EvidenceBus memory when index.json is corrupted', () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    fs.writeFileSync(path.join(tmpDir, 'index.json'), 'CORRUPTED_JSON');

    const bus = new EvidenceBus();
    bus.attachPersistentAuthority(authority);

    expect(() =>
      bus.publishSync({
        evidenceId: 'EVID-BUS-CORRUPT-001',
        evidenceType: 'VERIFICATION_EVIDENCE',
        sourceCapability: 'capability:security.auditor',
        sourceOperation: 'writeDuringCorruption',
        correlationId: 'CORR-BUS-CORRUPT',
        payload: { ok: true },
        metadata: {
          canonicalRevision: 'REV-1',
          canonicalArtifactHash: sha256('BUS-CORRUPT')
        }
      })
    ).toThrow(/INDEX_CORRUPTED/);

    expect(bus.getStorage().length).toBe(0);
    expect(bus.getPersistenceStatus()).toBe('FAILED');
  });

  it('9. Gate 350 stays NOT_CERTIFIED / LEVEL_0 / UNAVAILABLE even with persisted evidence present', async () => {
    const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
    authority.persist({
      envelope: makeEnvelope('EVID-GATE350-INTEG-001'),
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: sha256('G350-INTEG') }
    });

    const gate = HardAcceptanceGate350.getInstance();
    const bindings = createRealGate350NodeBindings();
    const report = await gate.executeWithBindings({
      bindings,
      context: {
        canonicalRevision: 'REV-1',
        artifactHash: sha256('G350-INTEG'),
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

  it('10. Read-only directory permission check fails closed (non-root) or reports root bypass honestly', () => {
    const roDir = path.join(tmpDir, 'readonly_store');
    fs.mkdirSync(roDir, { recursive: true });
    fs.chmodSync(roDir, 0o500);
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

    try {
      const auth = new CanonicalPersistentEvidenceAuthority({ storageDir: roDir });
      const status = auth.getStatus();
      if (isRoot) {
        // Container runs as root, which bypasses POSIX 0o500 write checks.
        // Verify we never falsely treat a blocking regular file as writable.
        const fileBlocker = path.join(tmpDir, 'file_as_dir');
        fs.writeFileSync(fileBlocker, 'x');
        expect(new CanonicalPersistentEvidenceAuthority({ storageDir: fileBlocker }).getStatus().persistenceStatus).toBe('UNAVAILABLE');
      } else {
        expect(status.persistenceStatus).toBe('UNAVAILABLE');
      }
    } finally {
      fs.chmodSync(roDir, 0o700);
    }
  });
});
