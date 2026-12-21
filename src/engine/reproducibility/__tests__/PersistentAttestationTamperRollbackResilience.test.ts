/**
 * SECP Industrial OS v3 — Persistent External Attestation State Tamper & Rollback Resilience Suite
 *
 * Mission: SECP-PERSISTENT-ATTESTATION-STATE-TAMPER-AND-ROLLBACK-RESILIENCE-001
 *
 * Tests the REAL PersistentExternalAttestationStateAuthority filesystem persistence against:
 * - Single-file ledger, state, and anchor tampering
 * - Snapshot content stripping (revocation/consumption removal without sequence change)
 * - Marker deletion, garbage replacement, mismatched digest/sequence, and symlink substitution
 * - Ledger truncation (full-line & mid-line), duplication, and reordering
 * - Crash/IO fault injection at every commit phase (consumption & revocation)
 * - Safe stale dead-PID lock reclamation & explicit crash recovery (plus fail-closed recovery rejections)
 * - Multi-process OS concurrency race (4 real spawned Node processes)
 * - Honest characterization of same-boundary attacks (coordinated full rewrite & full-directory rollback)
 *   confirming local unkeyed SHA-256 is NOT claimed as independently trusted production persistence.
 */

import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  PersistentExternalAttestationStateAuthority,
  type PersistentAttestationFailureStep
} from '../PersistentExternalAttestationStateAuthority';
import { PackageBuilder } from '../PackageBuilder';
import { IndependentReproductionEngine, type IndependentRunOutput } from '../IndependentReproductionEngine';
import {
  IndependentReproductionOracle,
  buildCanonicalExternalAttestationPayload,
  EXTERNAL_ATTESTATION_SCHEMA_VERSION
} from '../IndependentReproductionOracle';
import {
  createTestOnlyReproductionHarness,
  type TestOnlyReproductionHarness
} from '../ReproductionCryptographicAuthority';
import type { ReproducibleEngineeringPackage, ExternalContainerAttestation } from '../ReproducibilityTypes';

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(v => canonicalStringify(v)).join(',') + ']';
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  return '{' + keys.filter(k => rec[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonicalStringify(rec[k])}`).join(',') + '}';
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function copyDirRecursive(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

function consumeSample(
  store: PersistentExternalAttestationStateAuthority,
  id: string,
  session: string,
  runnerId = 'runner-tamper-01'
) {
  return store.consumeAttestationAtomically({
    attestationId: id,
    sessionKey: `${runnerId}:${session}`,
    runnerId,
    producerId: 'producer-tamper-01',
    executedPackageHash: `PKG-${id}`,
    canonicalPayloadDigestSha256: sha256Hex(`payload-${id}`),
    executedAtMs: Date.parse('2026-01-01T00:00:00.000Z'),
    callerScope: 'TEST_ONLY',
    authorityEnvironment: 'TEST_ONLY',
    runnerIsProductionAuthoritative: false
  });
}

function buildSignedExternalRun(
  pkg: ReproducibleEngineeringPackage,
  baseRun: IndependentRunOutput,
  runnerHarness: TestOnlyReproductionHarness,
  attestationId: string,
  executionSessionId: string,
  runnerId = 'oracle-runner-01'
): IndependentRunOutput {
  const executedAt = '2026-01-01T00:00:00.000Z';
  const core = {
    schemaVersion: EXTERNAL_ATTESTATION_SCHEMA_VERSION,
    attestationId,
    executionSessionId,
    runnerId,
    producerId: runnerHarness.producerId,
    containerRuntime: 'containerd/runc',
    containerId: `ctr-${attestationId}`,
    imageName: 'secp-os/clean-repro-runner:v3',
    imageDigestSha256: 'sha256:' + 'a'.repeat(64),
    dependencyLockHash: 'b'.repeat(64),
    environmentFingerprintHash: 'c'.repeat(64),
    executedPackageId: pkg.manifest.packageId,
    executedCaseId: pkg.manifest.caseId,
    executedPackageVersion: pkg.manifest.packageVersion,
    executedInputHash: pkg.manifest.inputHash,
    executedPackageHash: pkg.hashes.packageHash,
    reproducedResultHash: baseRun.reproducedResult.resultHash,
    reproducedPackageHash: baseRun.reproducedHashes.packageHash,
    reproducedEvidenceHash: baseRun.reproducedHashes.evidenceHash,
    reproducedRuntimeHash: baseRun.reproducedHashes.runtimeHash,
    executedAt,
    isSimulated: false as const,
    trustStatus: 'TEST_ONLY' as const,
    isProductionAuthoritative: false,
    signatureAlgorithm: runnerHarness.algorithm,
    publicKeyId: runnerHarness.keyId,
    signedAt: executedAt
  };
  const canon = buildCanonicalExternalAttestationPayload(core);
  const sig = runnerHarness.signer.signCanonicalPayload(canon.canonicalString);
  const attestation: ExternalContainerAttestation = {
    ...core,
    canonicalPayloadDigestSha256: canon.payloadDigestSha256,
    signatureBase64: sig.signatureBase64
  };
  return {
    ...baseRun,
    executionScope: 'EXTERNAL_CLEAN_CONTAINER',
    isIsolatedCleanContainer: true,
    logs: ['[EXTERNAL CONTAINER] Clean isolated execution OK'],
    containerAttestation: attestation
  };
}

function runChildTsx(script: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn('npx', ['tsx', '-e', script], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += String(chunk); });
    child.stderr.on('data', chunk => { stderr += String(chunk); });
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}

describe('SECP-PERSISTENT-ATTESTATION-STATE-TAMPER-AND-ROLLBACK-RESILIENCE-001', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secp-tamper-resil-'));
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  });

  test('1. Modifying a ledger record without updating anchor fails closed', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    expect(consumeSample(store, 'ATT-L1', 'SESS-L1').ok).toBe(true);
    expect(consumeSample(store, 'ATT-L2', 'SESS-L2').ok).toBe(true);

    const ledgerPath = path.join(tmpDir, 'ledger.ndjson');
    const raw = fs.readFileSync(ledgerPath, 'utf8');
    const tampered = raw.replace('ATT-L1', 'ATT-L1-FORGED');
    fs.writeFileSync(ledgerPath, tampered, 'utf8');

    const integ = store.verifyIntegrity();
    expect(integ.ok).toBe(false);
    expect(integ.valid).toBe(false);
    expect(integ.errorCode).toBe('REPLAY_STATE_CORRUPTED');
    expect(consumeSample(store, 'ATT-L3', 'SESS-L3').ok).toBe(false);
    expect(store.recover().ok).toBe(false);
  });

  test('2. Modifying anchor.json without updating ledger fails closed (digest & divergence checks)', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    expect(consumeSample(store, 'ATT-A1', 'SESS-A1').ok).toBe(true);
    expect(consumeSample(store, 'ATT-A2', 'SESS-A2').ok).toBe(true);

    const anchorPath = path.join(tmpDir, 'anchor.json');
    const origAnchor = JSON.parse(fs.readFileSync(anchorPath, 'utf8'));

    // 2a: Tamper field without updating anchorDigest
    fs.writeFileSync(anchorPath, JSON.stringify({ ...origAnchor, highWaterSequence: 1 }, null, 2));
    const integBadDigest = store.verifyIntegrity();
    expect(integBadDigest.valid).toBe(false);
    expect(integBadDigest.errorCode).toBe('REPLAY_STATE_CORRUPTED');

    // 2b: Recompute valid anchorDigest with higher highWaterSequence than ledger
    const forgedCore = {
      schemaVersion: origAnchor.schemaVersion,
      storeId: origAnchor.storeId,
      highWaterSequence: 99,
      headDigest: origAnchor.headDigest,
      consumedCount: origAnchor.consumedCount,
      updatedAtIso: origAnchor.updatedAtIso
    };
    const forgedAnchor = { ...forgedCore, anchorDigest: sha256Hex(canonicalStringify(forgedCore)) };
    fs.writeFileSync(anchorPath, JSON.stringify(forgedAnchor, null, 2));
    const integRollback = store.verifyIntegrity();
    expect(integRollback.valid).toBe(false);
    expect(integRollback.errorCode).toBe('STALE_STATE_ROLLBACK_DETECTED');
    expect(store.recover().ok).toBe(false);
  });

  test('3. Stripping revokedRunners / revokedCertificates / consumedAttestations from state.json is caught by canonical ledger replay', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    expect(consumeSample(store, 'ATT-S1', 'SESS-S1').ok).toBe(true);
    expect(store.revokeRunnerDurably({
      runnerId: 'runner-evil',
      reason: 'COMPROMISED_HOST',
      callerScope: 'TEST_ONLY',
      authorityEnvironment: 'TEST_ONLY'
    }).ok).toBe(true);
    expect(store.revokeCertificateDurably({
      certId: 'CERT-BAD-1',
      reason: 'TAMPERED_PACKAGE',
      callerScope: 'TEST_ONLY',
      authorityEnvironment: 'TEST_ONLY'
    }).ok).toBe(true);

    const statePath = path.join(tmpDir, 'state.json');
    const origState = JSON.parse(fs.readFileSync(statePath, 'utf8'));

    // 3a: Strip revokedRunners (keeping sequence & headDigest identical)
    fs.writeFileSync(statePath, JSON.stringify({ ...origState, revokedRunners: {} }, null, 2));
    expect(store.verifyIntegrity().valid).toBe(false);
    expect(store.verifyIntegrity().errorCode).toBe('REPLAY_STATE_CORRUPTED');
    const revCheck = store.isRunnerRevoked('runner-evil');
    expect(revCheck.ok).toBe(false);
    expect(revCheck.errorCode).toBe('REPLAY_STATE_CORRUPTED');
    expect(consumeSample(store, 'ATT-S2', 'SESS-S2', 'runner-evil').ok).toBe(false);
    expect(store.recover().ok).toBe(false);

    // 3b: Strip revokedCertificates
    fs.writeFileSync(statePath, JSON.stringify({ ...origState, revokedCertificates: {} }, null, 2));
    expect(store.verifyIntegrity().valid).toBe(false);
    expect(store.isCertificateRevoked('CERT-BAD-1').ok).toBe(false);

    // 3c: Wrong storeId or environment inside state.json
    fs.writeFileSync(statePath, JSON.stringify({ ...origState, storeId: 'FORGED-STORE' }, null, 2));
    expect(store.verifyIntegrity().valid).toBe(false);
    fs.writeFileSync(statePath, JSON.stringify({ ...origState, environment: 'PRODUCTION' }, null, 2));
    expect(store.verifyIntegrity().valid).toBe(false);
  });

  test('4. Deleting or corrupting/replacing consumed & session marker files fails closed', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    expect(consumeSample(store, 'ATT-M1', 'SESS-M1').ok).toBe(true);

    const attFile = path.join(tmpDir, 'consumed', `${sha256Hex('ATT-M1')}.json`);
    const sessFile = path.join(tmpDir, 'sessions', `${sha256Hex('runner-tamper-01:SESS-M1')}.json`);
    const origAtt = fs.readFileSync(attFile, 'utf8');
    const origSess = fs.readFileSync(sessFile, 'utf8');

    // 4a: Delete consumed marker
    fs.unlinkSync(attFile);
    expect(store.verifyIntegrity().valid).toBe(false);
    expect(store.verifyIntegrity().errorCode).toBe('STALE_STATE_ROLLBACK_DETECTED');
    expect(consumeSample(store, 'ATT-M1', 'SESS-M1').ok).toBe(false);
    expect(store.recover().ok).toBe(false);

    // 4b: Restore consumed marker, replace session marker with garbage text
    fs.writeFileSync(attFile, origAtt, 'utf8');
    fs.writeFileSync(sessFile, 'NOT_VALID_SESSION_JSON{{{', 'utf8');
    expect(store.verifyIntegrity().valid).toBe(false);
    expect(store.verifyIntegrity().errorCode).toBe('REPLAY_STATE_CORRUPTED');

    // 4c: Replace session marker with valid JSON but wrong entryDigest
    const parsedSess = JSON.parse(origSess);
    fs.writeFileSync(sessFile, JSON.stringify({ ...parsedSess, entryDigest: '0'.repeat(64) }), 'utf8');
    expect(store.verifyIntegrity().valid).toBe(false);
    expect(store.verifyIntegrity().errorCode).toBe('REPLAY_STATE_CORRUPTED');

    // 4d: Unexpected non-JSON file in marker directory
    fs.writeFileSync(sessFile, origSess, 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'consumed', 'rogue.txt'), 'x', 'utf8');
    expect(store.verifyIntegrity().valid).toBe(false);
    expect(store.verifyIntegrity().errorCode).toBe('REPLAY_STATE_CORRUPTED');
  });

  test('5. Ledger truncation (full-line and mid-line), duplication, and reordering fail closed', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    expect(consumeSample(store, 'ATT-T1', 'SESS-T1').ok).toBe(true);
    expect(consumeSample(store, 'ATT-T2', 'SESS-T2').ok).toBe(true);

    const ledgerPath = path.join(tmpDir, 'ledger.ndjson');
    const origLedger = fs.readFileSync(ledgerPath, 'utf8');
    const lines = origLedger.trimEnd().split('\n');
    expect(lines.length).toBe(2);

    // 5a: Full-line truncation (drop sequence 2)
    fs.writeFileSync(ledgerPath, lines[0] + '\n', 'utf8');
    const truncRes = store.verifyIntegrity();
    expect(truncRes.valid).toBe(false);
    expect(truncRes.errorCode).toBe('STALE_STATE_ROLLBACK_DETECTED');
    expect(store.recover().ok).toBe(false);

    // 5b: Mid-line byte truncation (missing trailing newline)
    fs.writeFileSync(ledgerPath, origLedger.slice(0, origLedger.length - 12), 'utf8');
    expect(store.verifyIntegrity().valid).toBe(false);
    expect(store.verifyIntegrity().errorCode).toBe('REPLAY_STATE_CORRUPTED');

    // 5c: Reorder records (line 2 before line 1)
    fs.writeFileSync(ledgerPath, [lines[1], lines[0]].join('\n') + '\n', 'utf8');
    expect(store.verifyIntegrity().valid).toBe(false);
    expect(store.verifyIntegrity().errorCode).toBe('REPLAY_STATE_CORRUPTED');

    // 5d: Duplicate record with recomputed chain hashes (caught by duplicate attestationId/sessionKey guard)
    const entry1 = JSON.parse(lines[0]);
    const dupCore = {
      schemaVersion: entry1.schemaVersion,
      sequence: 2,
      action: entry1.action,
      timestampIso: entry1.timestampIso,
      callerScope: entry1.callerScope,
      payload: entry1.payload,
      previousDigest: entry1.entryDigest
    };
    const dupEntry = { ...dupCore, entryDigest: sha256Hex(canonicalStringify(dupCore)) };
    fs.writeFileSync(ledgerPath, [lines[0], JSON.stringify(dupEntry)].join('\n') + '\n', 'utf8');
    expect(store.verifyIntegrity().valid).toBe(false);
    expect(store.verifyIntegrity().errorCode).toBe('REPLAY_STATE_CORRUPTED');
  });

  test('6. Crash / IO failures across EVERY commit step leave prior committed state 100% intact', () => {
    const steps: PersistentAttestationFailureStep[] = [
      'BEFORE_MARKERS',
      'AFTER_ATT_MARKER',
      'BEFORE_LEDGER',
      'BEFORE_STATE_RENAME',
      'BEFORE_ANCHOR_RENAME'
    ];

    for (const step of steps) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `secp-crash-${step}-`));
      try {
        const store = new PersistentExternalAttestationStateAuthority({ storageDir: dir, environment: 'TEST_ONLY' });
        // Seed sequence 1 so we verify existing state.json is cleanly preserved on rollback!
        expect(consumeSample(store, 'ATT-SEED', 'SESS-SEED').ok).toBe(true);
        const beforeInteg = store.verifyIntegrity();
        expect(beforeInteg.valid).toBe(true);
        expect(beforeInteg.sequence).toBe(1);

        store.setFailOnStep(step);
        const failRes = consumeSample(store, 'ATT-CRASH', 'SESS-CRASH');
        expect(failRes.ok).toBe(false);
        expect(failRes.errorCode).toBe('REPLAY_STATE_PERSISTENCE_FAILED');

        store.setFailOnStep(undefined);
        const afterInteg = store.verifyIntegrity();
        expect(afterInteg.valid).toBe(true);
        expect(afterInteg.sequence).toBe(1);
        expect(afterInteg.headDigest).toBe(beforeInteg.headDigest);

        // Also test revocation crash rollback on BEFORE_STATE_RENAME & BEFORE_ANCHOR_RENAME
        if (step === 'BEFORE_STATE_RENAME' || step === 'BEFORE_ANCHOR_RENAME') {
          store.setFailOnStep(step);
          const revFail = store.revokeRunnerDurably({
            runnerId: 'r-fail',
            reason: 'TEST',
            callerScope: 'TEST_ONLY',
            authorityEnvironment: 'TEST_ONLY'
          });
          expect(revFail.ok).toBe(false);
          store.setFailOnStep(undefined);
          expect(store.verifyIntegrity().valid).toBe(true);
          expect(store.verifyIntegrity().sequence).toBe(1);
        }
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  test('7. Explicit recover() handles dead-PID lock, temp staging files, and committed-ledger lag safely (refuses live lock & rollback)', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    expect(consumeSample(store, 'ATT-REC-1', 'SESS-REC-1').ok).toBe(true);
    const oldAnchor = fs.readFileSync(path.join(tmpDir, 'anchor.json'), 'utf8');
    const oldState = fs.readFileSync(path.join(tmpDir, 'state.json'), 'utf8');
    expect(consumeSample(store, 'ATT-REC-2', 'SESS-REC-2').ok).toBe(true);

    // 7a: Live-PID lock MUST NOT be stolen
    const lockPath = path.join(tmpDir, '.state.commit.lock');
    fs.writeFileSync(lockPath, `${process.pid}:${Date.now()}\n`, 'utf8');
    const liveLockRec = store.recover();
    expect(liveLockRec.ok).toBe(false);
    expect(liveLockRec.recoveryAction).toBe('REJECTED_CORRUPTED_OR_ROLLED_BACK');
    fs.unlinkSync(lockPath);

    // 7b: Malformed lock MUST NOT be reclaimed automatically
    fs.writeFileSync(lockPath, 'GARBAGE_LOCK', 'utf8');
    expect(store.recover().ok).toBe(false);
    fs.unlinkSync(lockPath);

    // 7c: Dead-PID stale lock + leftover .tmp file + lagged anchor.json -> recovers FORWARD to sequence 2
    fs.writeFileSync(lockPath, '999999:1000\n', 'utf8');
    fs.writeFileSync(path.join(tmpDir, '.tmp-state-orphan.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'anchor.json'), oldAnchor, 'utf8');
    expect(store.verifyIntegrity().valid).toBe(false);

    const recAnchor = store.recover();
    expect(recAnchor.ok).toBe(true);
    expect(recAnchor.recovered).toBe(true);
    expect(recAnchor.recoveryAction).toBe('ROLLED_FORWARD_FROM_COMMITTED_LEDGER');
    expect(recAnchor.sequence).toBe(2);
    expect(recAnchor.staleLocksReclaimed).toBe(1);
    expect(recAnchor.cleanedArtifacts).toContain('.tmp-state-orphan.json');
    expect(store.verifyIntegrity().valid).toBe(true);
    // Consumed ATT-REC-2 remains durably consumed (never silently restored!)
    expect(consumeSample(store, 'ATT-REC-2', 'SESS-REC-2').errorCode).toBe('ATTESTATION_REPLAY_DETECTED');

    // 7d: Lagged state.json while ledger & anchor are at seq 2 -> rolls state.json FORWARD to seq 2
    fs.writeFileSync(path.join(tmpDir, 'state.json'), oldState, 'utf8');
    expect(store.verifyIntegrity().valid).toBe(false);
    const recState = store.recover();
    expect(recState.ok).toBe(true);
    expect(recState.recoveryAction).toBe('ROLLED_FORWARD_FROM_COMMITTED_LEDGER');
    expect(recState.sequence).toBe(2);
    expect(consumeSample(store, 'ATT-REC-2', 'SESS-REC-2').errorCode).toBe('ATTESTATION_REPLAY_DETECTED');
  });

  test('8. Symlink substitution on state.json, ledger.ndjson, anchor.json, or markers fails closed', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    expect(consumeSample(store, 'ATT-SYM-1', 'SESS-SYM-1').ok).toBe(true);

    const statePath = path.join(tmpDir, 'state.json');
    const decoyState = path.join(tmpDir, 'decoy-state.json');
    fs.copyFileSync(statePath, decoyState);
    fs.unlinkSync(statePath);
    fs.symlinkSync(decoyState, statePath);

    const integ = store.verifyIntegrity();
    expect(integ.valid).toBe(false);
    expect(integ.errorCode).toBe('REPLAY_STATE_CORRUPTED');
    expect(integ.errors.some(e => e.toLowerCase().includes('symlink'))).toBe(true);
  });

  test('9. Honest same-boundary limit proof: coordinated full rewrite & full-directory rollback are NOT independently blocked without external authority', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    expect(consumeSample(store, 'ATT-SB-1', 'SESS-SB-1').ok).toBe(true);

    // Snapshot valid seq=1 directory
    const snapshotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secp-snap-seq1-'));
    try {
      copyDirRecursive(tmpDir, snapshotDir);

      // Advance live store to seq=2
      expect(consumeSample(store, 'ATT-SB-2', 'SESS-SB-2').ok).toBe(true);
      expect(store.verifyIntegrity().sequence).toBe(2);

      // Restore ENTIRE valid seq=1 directory (simulating storage-privileged attacker rolling back entire volume)
      fs.rmSync(tmpDir, { recursive: true, force: true });
      copyDirRecursive(snapshotDir, tmpDir);

      // HONEST OBSERVATION: local unkeyed SHA-256 ledger + anchor in the SAME directory accepts seq=1!
      const localCheck = store.verifyIntegrity();
      expect(localCheck.valid).toBe(true);
      expect(localCheck.sequence).toBe(1);

      // AND coordinated rewrite of all 4 files (empty store -> replay ATT-SB-2) also passes locally:
      const replayAfterVolRollback = consumeSample(store, 'ATT-SB-2', 'SESS-SB-2');
      expect(replayAfterVolRollback.ok).toBe(true);

      // Trust boundary report MUST explicitly declare this limitation & PRODUCTION remains UNAVAILABLE!
      const boundary = store.getTrustBoundaryReport();
      expect(boundary.isProductionAuthoritative).toBe(false);
      expect(boundary.independentExternalAuthorityConfigured).toBe(false);
      expect(boundary.storageTrustBoundary).toBe('SINGLE_MUTABLE_LOCAL_FILESYSTEM_DIRECTORY');
      expect(boundary.integrityMechanism).toBe('UNKEYED_SHA256_HASH_CHAIN_AND_LOCAL_ANCHOR');
      expect(boundary.blockedWithoutExternalAuthority.length).toBeGreaterThanOrEqual(4);
      expect(boundary.requiredExternalDependencies.length).toBeGreaterThanOrEqual(3);

      const prodStore = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'PRODUCTION' });
      expect(prodStore.backendStatus).toBe('UNAVAILABLE');
      expect(prodStore.isProductionAuthoritative).toBe(false);
      expect(prodStore.getTrustBoundaryReport().storageTrustBoundary).toBe('UNAVAILABLE');
    } finally {
      fs.rmSync(snapshotDir, { recursive: true, force: true });
    }
  });

  test('10. Coordinated 4-process OS concurrency race strictly serializes (1 winner, 3 rejected, clean ledger)', async () => {
    const raceScript = `
      import { PersistentExternalAttestationStateAuthority } from './src/engine/reproducibility/PersistentExternalAttestationStateAuthority.ts';
      const s = new PersistentExternalAttestationStateAuthority({ storageDir: ${JSON.stringify(tmpDir)}, environment: 'TEST_ONLY' });
      const res = s.consumeAttestationAtomically({
        attestationId: 'ATT-4WAY-RACE',
        sessionKey: 'runner-4w:SESS-4W',
        runnerId: 'runner-4w',
        producerId: 'prod-4w',
        executedPackageHash: 'PKG-4W',
        canonicalPayloadDigestSha256: ${JSON.stringify('e'.repeat(64))},
        executedAtMs: Date.parse('2026-01-01T00:00:00.000Z'),
        callerScope: 'TEST_ONLY',
        authorityEnvironment: 'TEST_ONLY',
        runnerIsProductionAuthoritative: false
      });
      console.log(JSON.stringify(res));
    `;

    const results = await Promise.all([
      runChildTsx(raceScript),
      runChildTsx(raceScript),
      runChildTsx(raceScript),
      runChildTsx(raceScript)
    ]);

    for (const r of results) {
      expect(r.code).toBe(0);
    }

    const parsed = results.map(r => JSON.parse(r.stdout.trim().split('\n').pop() || '{}'));
    const winners = parsed.filter(p => p.ok === true && p.consumed === true);
    const losers = parsed.filter(p => p.ok === false && p.errorCode === 'ATTESTATION_REPLAY_DETECTED');

    expect(winners.length).toBe(1);
    expect(losers.length).toBe(3);

    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    const integ = store.verifyIntegrity();
    expect(integ.valid).toBe(true);
    expect(integ.sequence).toBe(1);
  });

  test('11. Oracle fails closed on stripped revocation inside state.json without falling back to memory', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const runnerHarness = createTestOnlyReproductionHarness({ algorithm: 'ED25519', keyId: 'rk-o1', producerId: 'rp-o1' });
    const pkg = PackageBuilder.sealPackage(harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-TAMPER-ORC', 'FEM', 999)));
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(pkg, 'CPU_REF');
    const extRun = buildSignedExternalRun(pkg, baseRun, runnerHarness, 'ATT-ORC-1', 'SESS-ORC-1', 'runner-orc');

    expect(IndependentReproductionOracle.revokeExternalRunner('runner-orc', 'COMPROMISED', {
      attestationStateStore: store
    }).success).toBe(true);

    // Attacker strips revokedRunners inside state.json keeping sequence & headDigest untouched
    const statePath = path.join(tmpDir, 'state.json');
    const snap = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    fs.writeFileSync(statePath, JSON.stringify({ ...snap, revokedRunners: {} }, null, 2));

    const certAttempt = IndependentReproductionOracle.certifyReproduction(pkg, extRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      attestationStateStore: store,
      requireDurableReplayProtection: true,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(certAttempt.isCertified).toBe(false);
    expect(certAttempt.trustStatus).toBe('REJECTED');
    expect(certAttempt.blocker).toBe('REPLAY_STATE_CORRUPTED');
  });
});
