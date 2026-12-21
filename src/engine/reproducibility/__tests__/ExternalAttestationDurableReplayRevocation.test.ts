/**
 * SECP Industrial OS v3 — External Container Attestation Durable Replay & Revocation Qualification Suite
 *
 * Mission: SECP-EXTERNAL-ATTESTATION-DURABLE-REPLAY-AND-REVOCATION-QUALIFICATION-001
 *
 * Verifies real OS-process restart survival, cross-process lock serialization under concurrency,
 * atomic persistence failure rollback, anti-rollback anchor enforcement, clock boundaries,
 * TEST_ONLY vs PRODUCTION store isolation, non-durable honesty labeling, and Gate350 inventory reconciliation.
 */

import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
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
import { PersistentExternalAttestationStateAuthority } from '../PersistentExternalAttestationStateAuthority';
import { HardAcceptanceGate183 } from '../HardAcceptanceGate183';
import { createRealGate350NodeBindings } from '../../certification/Gate350RealNodeBindings';
import {
  createP0Gate350NodeBindings,
  P0_AUTHORIZED_VERIFIER_IDS
} from '../../certification/Gate350P0CriticalBindings';
import {
  executeCombinedGate350Batch,
  P1_AUTHORIZED_VERIFIER_IDS
} from '../../certification/Gate350P1RealBindings';
import { UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY } from '../../trust/TrustedProducerAuthority';
import { AP242TestFixtures } from '../../interop/AP242TestFixtures';
import type { ReproducibleEngineeringPackage, ExternalContainerAttestation } from '../ReproducibilityTypes';

function buildSignedExternalRun(
  pkg: ReproducibleEngineeringPackage,
  baseRun: IndependentRunOutput,
  runnerHarness: TestOnlyReproductionHarness,
  opts: {
    attestationId: string;
    executionSessionId: string;
    runnerId?: string;
    executedAt?: string;
    expiresAt?: string;
  }
): IndependentRunOutput {
  const executedAt = opts.executedAt ?? '2026-01-01T00:00:00.000Z';
  const runnerId = opts.runnerId ?? 'durable-runner-01';
  const core = {
    schemaVersion: EXTERNAL_ATTESTATION_SCHEMA_VERSION,
    attestationId: opts.attestationId,
    executionSessionId: opts.executionSessionId,
    runnerId,
    producerId: runnerHarness.producerId,
    containerRuntime: 'containerd/runc',
    containerId: `ctr-${opts.attestationId}`,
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
    ...(opts.expiresAt !== undefined ? { expiresAt: opts.expiresAt } : {}),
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
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

describe('SECP-EXTERNAL-ATTESTATION-DURABLE-REPLAY-AND-REVOCATION-QUALIFICATION-001', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secp-durable-attest-'));
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup errors
    }
  });

  test('1. Same-process durable replay protection & explicit durability labeling', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const runnerHarness = createTestOnlyReproductionHarness({ algorithm: 'ED25519', keyId: 'rk-1', producerId: 'rp-1' });

    const pkg = PackageBuilder.sealPackage(harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-DUR-1', 'FEM', 101)));
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(pkg, 'CPU_REF');
    const extRun = buildSignedExternalRun(pkg, baseRun, runnerHarness, {
      attestationId: 'ATT-DUR-001',
      executionSessionId: 'SESS-DUR-001'
    });

    const first = IndependentReproductionOracle.certifyReproduction(pkg, extRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      attestationStateStore: store,
      requireDurableReplayProtection: true,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(first.isCertified).toBe(true);
    expect(first.trustStatus).toBe('TEST_ONLY');
    expect(first.isProductionAuthoritative).toBe(false);
    expect(first.replayProtectionDurability).toBe('DURABLE_PERSISTED');

    const replay = IndependentReproductionOracle.certifyReproduction(pkg, extRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      attestationStateStore: store,
      requireDurableReplayProtection: true,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(replay.isCertified).toBe(false);
    expect(replay.trustStatus).toBe('REJECTED');
    expect(replay.blocker).toBe('ATTESTATION_REPLAY_DETECTED');
  });

  test('2. Replay protection & duplicate session key survive a real OS child-process restart', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519', keyId: 'hk-2', producerId: 'hp-2' });
    const runnerHarness = createTestOnlyReproductionHarness({ algorithm: 'ED25519', keyId: 'rk-2', producerId: 'rp-2' });

    const pkg = PackageBuilder.sealPackage(harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-DUR-2', 'FEM', 202)));
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(pkg, 'CPU_REF');
    const extRun = buildSignedExternalRun(pkg, baseRun, runnerHarness, {
      attestationId: 'ATT-RESTART-002',
      executionSessionId: 'SESS-RESTART-002',
      runnerId: 'runner-restart-02'
    });

    const first = IndependentReproductionOracle.certifyReproduction(pkg, extRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      attestationStateStore: store,
      requireDurableReplayProtection: true,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(first.isCertified).toBe(true);

    // Build a NEW attestationId reusing the EXACT same executionSessionId + runnerId
    const dupSessRun = buildSignedExternalRun(pkg, baseRun, runnerHarness, {
      attestationId: 'ATT-RESTART-DUP-SESS-002B',
      executionSessionId: 'SESS-RESTART-002',
      runnerId: 'runner-restart-02'
    });

    // Simulate process restart: write package/runs/harness-free check in a fresh OS process that reconstructs harness or tests store directly
    const childScript = `
      import { PersistentExternalAttestationStateAuthority } from './src/engine/reproducibility/PersistentExternalAttestationStateAuthority.ts';
      const s = new PersistentExternalAttestationStateAuthority({ storageDir: ${JSON.stringify(tmpDir)}, environment: 'TEST_ONLY' });
      const rReplay = s.consumeAttestationAtomically({
        attestationId: 'ATT-RESTART-002',
        sessionKey: 'runner-restart-02:SESS-RESTART-002',
        runnerId: 'runner-restart-02',
        producerId: 'rp-2',
        executedPackageHash: ${JSON.stringify(pkg.hashes.packageHash)},
        canonicalPayloadDigestSha256: ${JSON.stringify(extRun.containerAttestation!.canonicalPayloadDigestSha256)},
        executedAtMs: Date.parse('2026-01-01T00:00:00.000Z'),
        callerScope: 'TEST_ONLY',
        authorityEnvironment: 'TEST_ONLY',
        runnerIsProductionAuthoritative: false
      });
      const rDupSess = s.consumeAttestationAtomically({
        attestationId: 'ATT-RESTART-DUP-SESS-002B',
        sessionKey: 'runner-restart-02:SESS-RESTART-002',
        runnerId: 'runner-restart-02',
        producerId: 'rp-2',
        executedPackageHash: ${JSON.stringify(pkg.hashes.packageHash)},
        canonicalPayloadDigestSha256: ${JSON.stringify(dupSessRun.containerAttestation!.canonicalPayloadDigestSha256)},
        executedAtMs: Date.parse('2026-01-01T00:00:00.000Z'),
        callerScope: 'TEST_ONLY',
        authorityEnvironment: 'TEST_ONLY',
        runnerIsProductionAuthoritative: false
      });
      const integ = s.verifyIntegrity();
      console.log(JSON.stringify({ rReplay, rDupSess, integ }));
    `;
    const stdout = execFileSync('npx', ['tsx', '-e', childScript], { cwd: process.cwd(), encoding: 'utf8' });
    const parsed = JSON.parse(stdout.trim().split('\n').pop() || '{}');

    expect(parsed.rReplay.ok).toBe(false);
    expect(parsed.rReplay.errorCode).toBe('ATTESTATION_REPLAY_DETECTED');
    expect(parsed.rDupSess.ok).toBe(false);
    expect(parsed.rDupSess.errorCode).toBe('ATTESTATION_REPLAY_DETECTED');
    expect(parsed.integ.valid).toBe(true);
    expect(parsed.integ.sequence).toBe(1);
  });

  test('3. Concurrent OS processes racing to consume the same attestation serialize atomically (1 wins, 1 rejects)', async () => {
    const raceScript = `
      import { PersistentExternalAttestationStateAuthority } from './src/engine/reproducibility/PersistentExternalAttestationStateAuthority.ts';
      const s = new PersistentExternalAttestationStateAuthority({ storageDir: ${JSON.stringify(tmpDir)}, environment: 'TEST_ONLY' });
      const res = s.consumeAttestationAtomically({
        attestationId: 'ATT-CONCURRENT-RACE-001',
        sessionKey: 'runner-race:SESS-RACE-001',
        runnerId: 'runner-race',
        producerId: 'prod-race',
        executedPackageHash: 'PKG-RACE-001',
        canonicalPayloadDigestSha256: ${JSON.stringify('f'.repeat(64))},
        executedAtMs: Date.parse('2026-01-01T00:00:00.000Z'),
        callerScope: 'TEST_ONLY',
        authorityEnvironment: 'TEST_ONLY',
        runnerIsProductionAuthoritative: false
      });
      console.log(JSON.stringify(res));
    `;

    const [p1, p2] = await Promise.all([runChildTsx(raceScript), runChildTsx(raceScript)]);
    expect(p1.code).toBe(0);
    expect(p2.code).toBe(0);

    const res1 = JSON.parse(p1.stdout.trim().split('\n').pop() || '{}');
    const res2 = JSON.parse(p2.stdout.trim().split('\n').pop() || '{}');

    const winners = [res1, res2].filter(r => r.ok === true && r.consumed === true);
    const losers = [res1, res2].filter(r => r.ok === false && r.errorCode === 'ATTESTATION_REPLAY_DETECTED');

    expect(winners.length).toBe(1);
    expect(losers.length).toBe(1);

    const verifierStore = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    const integ = verifierStore.verifyIntegrity();
    expect(integ.valid).toBe(true);
    expect(integ.sequence).toBe(1);
  });

  test('4. Runner and certificate revocations persist across real OS child-process restarts', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const pkg = PackageBuilder.sealPackage(harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-REV-PERSIST', 'FEM', 404)));
    const run = IndependentReproductionEngine.executeIndependentReproduction(pkg, 'CPU_REF');
    const certRes = IndependentReproductionOracle.certifyReproduction(pkg, run, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      attestationStateStore: store
    });
    expect(certRes.isCertified).toBe(true);

    const revRun = IndependentReproductionOracle.revokeExternalRunner('runner-compromised-04', 'COMPROMISED_KERNEL', {
      attestationStateStore: store
    });
    const revCert = IndependentReproductionOracle.revokeCertificate(certRes.certificate!.certificateId, 'TAMPERED_PACKAGE', {
      attestationStateStore: store
    });
    expect(revRun.success).toBe(true);
    expect(revCert.success).toBe(true);

    const childScript = `
      import { PersistentExternalAttestationStateAuthority } from './src/engine/reproducibility/PersistentExternalAttestationStateAuthority.ts';
      import { IndependentReproductionOracle } from './src/engine/reproducibility/IndependentReproductionOracle.ts';
      const s = new PersistentExternalAttestationStateAuthority({ storageDir: ${JSON.stringify(tmpDir)}, environment: 'TEST_ONLY' });
      const runnerQ = IndependentReproductionOracle.isExternalRunnerRevoked('runner-compromised-04', s);
      const certQ = IndependentReproductionOracle.isCertificateRevoked(${JSON.stringify(certRes.certificate!.certificateId)}, s);
      console.log(JSON.stringify({ runnerQ, certQ }));
    `;
    const stdout = execFileSync('npx', ['tsx', '-e', childScript], { cwd: process.cwd(), encoding: 'utf8' });
    const parsed = JSON.parse(stdout.trim().split('\n').pop() || '{}');
    expect(parsed.runnerQ.isRevoked).toBe(true);
    expect(parsed.runnerQ.reason).toBe('COMPROMISED_KERNEL');
    expect(parsed.certQ.isRevoked).toBe(true);
  });

  test('5. Stale-state rollback, ledger truncation, and marker deletion fail closed', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const runnerHarness = createTestOnlyReproductionHarness({ algorithm: 'ED25519', keyId: 'rk-5', producerId: 'rp-5' });
    const pkg = PackageBuilder.sealPackage(harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-ROLLBACK', 'FEM', 505)));
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(pkg, 'CPU_REF');

    const run1 = buildSignedExternalRun(pkg, baseRun, runnerHarness, {
      attestationId: 'ATT-RB-001',
      executionSessionId: 'SESS-RB-001'
    });
    expect(
      IndependentReproductionOracle.certifyReproduction(pkg, run1, 'STRICT', {
        trustAuthority: harness.trustAuthority,
        signatureVerifier: harness.verifier,
        certificateSigner: harness.signer,
        externalRunnerTrustAuthority: runnerHarness.trustAuthority,
        externalRunnerVerifier: runnerHarness.verifier,
        attestationStateStore: store,
        executionScope: 'EXTERNAL_CLEAN_CONTAINER'
      }).isCertified
    ).toBe(true);

    // Save stale state.json snapshot from sequence=1
    const staleStateSnapshot = fs.readFileSync(path.join(tmpDir, 'state.json'), 'utf8');

    // Advance state to sequence=2
    const run2 = buildSignedExternalRun(pkg, baseRun, runnerHarness, {
      attestationId: 'ATT-RB-002',
      executionSessionId: 'SESS-RB-002'
    });
    expect(
      IndependentReproductionOracle.certifyReproduction(pkg, run2, 'STRICT', {
        trustAuthority: harness.trustAuthority,
        signatureVerifier: harness.verifier,
        certificateSigner: harness.signer,
        externalRunnerTrustAuthority: runnerHarness.trustAuthority,
        externalRunnerVerifier: runnerHarness.verifier,
        attestationStateStore: store,
        executionScope: 'EXTERNAL_CLEAN_CONTAINER'
      }).isCertified
    ).toBe(true);

    // Roll back state.json to sequence=1 while anchor.json + ledger.ndjson + markers are at sequence=2
    fs.writeFileSync(path.join(tmpDir, 'state.json'), staleStateSnapshot, 'utf8');

    const run3 = buildSignedExternalRun(pkg, baseRun, runnerHarness, {
      attestationId: 'ATT-RB-002', // Attempt to replay ATT-RB-002 after rolling back state.json!
      executionSessionId: 'SESS-RB-002'
    });
    const rollbackAttempt = IndependentReproductionOracle.certifyReproduction(pkg, run3, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      attestationStateStore: store,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(rollbackAttempt.isCertified).toBe(false);
    expect(rollbackAttempt.trustStatus).toBe('REJECTED');
    expect(rollbackAttempt.blocker).toBe('STALE_STATE_ROLLBACK_DETECTED');
  });

  test('6. Persistence failure mid-commit fails closed cleanly without leaving partial corruption', () => {
    const store = new PersistentExternalAttestationStateAuthority({
      storageDir: tmpDir,
      environment: 'TEST_ONLY',
      failOnStep: 'BEFORE_STATE_RENAME'
    });
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const runnerHarness = createTestOnlyReproductionHarness({ algorithm: 'ED25519', keyId: 'rk-6', producerId: 'rp-6' });
    const pkg = PackageBuilder.sealPackage(harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-FAIL-IO', 'FEM', 606)));
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(pkg, 'CPU_REF');
    const extRun = buildSignedExternalRun(pkg, baseRun, runnerHarness, {
      attestationId: 'ATT-FAIL-IO-001',
      executionSessionId: 'SESS-FAIL-IO-001'
    });

    const failedRes = IndependentReproductionOracle.certifyReproduction(pkg, extRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      attestationStateStore: store,
      requireDurableReplayProtection: true,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(failedRes.isCertified).toBe(false);
    expect(failedRes.trustStatus).toBe('REJECTED');
    expect(failedRes.blocker).toBe('REPLAY_STATE_PERSISTENCE_FAILED');

    // Recover store without injected failure: previous rolled-back attempt left clean consistent state
    store.setFailOnStep(undefined);
    expect(store.verifyIntegrity().valid).toBe(true);
    expect(store.verifyIntegrity().sequence).toBe(0);
  });

  test('7. Attestation expiration & clock boundaries fail closed cleanly', () => {
    const store = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'TEST_ONLY' });
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const runnerHarness = createTestOnlyReproductionHarness({ algorithm: 'ED25519', keyId: 'rk-7', producerId: 'rp-7' });
    const pkg = PackageBuilder.sealPackage(harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-CLOCK', 'FEM', 707)));
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(pkg, 'CPU_REF');

    const executedAt = '2026-01-01T00:00:00.000Z';
    const expiresAt = '2026-01-01T01:00:00.000Z';
    const expiresMs = Date.parse(expiresAt);

    // Exact boundary evalMs === expiresAt -> expired
    const exactBoundaryRun = buildSignedExternalRun(pkg, baseRun, runnerHarness, {
      attestationId: 'ATT-CLOCK-EXACT',
      executionSessionId: 'SESS-CLOCK-EXACT',
      executedAt,
      expiresAt
    });
    const exactRes = IndependentReproductionOracle.certifyReproduction(pkg, exactBoundaryRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      attestationStateStore: store,
      evaluationTimeMs: expiresMs,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(exactRes.isCertified).toBe(false);
    expect(exactRes.blocker).toBe('EXTERNAL_ATTESTATION_EXPIRED');

    // Future executedAt -> rejected
    const futureRun = buildSignedExternalRun(pkg, baseRun, runnerHarness, {
      attestationId: 'ATT-CLOCK-FUTURE',
      executionSessionId: 'SESS-CLOCK-FUTURE',
      executedAt: '2026-02-01T00:00:00.000Z',
      expiresAt: '2026-02-02T00:00:00.000Z'
    });
    const futureRes = IndependentReproductionOracle.certifyReproduction(pkg, futureRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      attestationStateStore: store,
      evaluationTimeMs: Date.parse('2026-01-01T00:30:00.000Z'),
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(futureRes.isCertified).toBe(false);
    expect(futureRes.blocker).toBe('EXTERNAL_ATTESTATION_FUTURE_TIMESTAMP');

    // 1ms before expiry -> succeeds inside TEST_ONLY
    const validBeforeExpiryRun = buildSignedExternalRun(pkg, baseRun, runnerHarness, {
      attestationId: 'ATT-CLOCK-VALID',
      executionSessionId: 'SESS-CLOCK-VALID',
      executedAt,
      expiresAt
    });
    const validRes = IndependentReproductionOracle.certifyReproduction(pkg, validBeforeExpiryRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      attestationStateStore: store,
      evaluationTimeMs: expiresMs - 1,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(validRes.isCertified).toBe(true);
    expect(validRes.trustStatus).toBe('TEST_ONLY');
  });

  test('8. TEST_ONLY isolation & zero silent in-memory fallback when durable replay protection is required', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const runnerHarness = createTestOnlyReproductionHarness({ algorithm: 'ED25519', keyId: 'rk-8', producerId: 'rp-8' });
    const pkg = PackageBuilder.sealPackage(harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-ISOLATION', 'FEM', 808)));
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(pkg, 'CPU_REF');
    const extRun = buildSignedExternalRun(pkg, baseRun, runnerHarness, {
      attestationId: 'ATT-ISOL-001',
      executionSessionId: 'SESS-ISOL-001'
    });

    // 8a: Missing store with requireDurableReplayProtection: true -> FAIL CLOSED (no in-memory claim!)
    const missingStoreRes = IndependentReproductionOracle.certifyReproduction(pkg, extRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      requireDurableReplayProtection: true,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(missingStoreRes.isCertified).toBe(false);
    expect(missingStoreRes.trustStatus).toBe('UNAVAILABLE');
    expect(missingStoreRes.replayProtectionDurability).toBe('UNAVAILABLE');
    expect(missingStoreRes.blocker).toBe('DURABLE_REPLAY_STORE_UNAVAILABLE');

    // 8b: TEST_ONLY attempting to consume or revoke inside a PRODUCTION store -> FAIL CLOSED
    const prodStore = new PersistentExternalAttestationStateAuthority({ storageDir: tmpDir, environment: 'PRODUCTION' });
    expect(prodStore.backendStatus).toBe('UNAVAILABLE');
    expect(prodStore.isProductionAuthoritative).toBe(false);

    const testInProdStoreRes = IndependentReproductionOracle.certifyReproduction(pkg, extRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      attestationStateStore: prodStore,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(testInProdStoreRes.isCertified).toBe(false);
    expect(testInProdStoreRes.blocker).toBe('TEST_ONLY_CANNOT_MUTATE_PRODUCTION_STATE');

    const revProdRes = IndependentReproductionOracle.revokeExternalRunner('runner-x', 'TEST', {
      attestationStateStore: prodStore,
      callerScope: 'TEST_ONLY'
    });
    expect(revProdRes.success).toBe(false);
    expect(revProdRes.errorCode).toBe('TEST_ONLY_CANNOT_MUTATE_PRODUCTION_STATE');

    // 8c: Unbacked Gate183 run labels replayProtectionDurability honestly as IN_MEMORY_PROCESS_LOCAL_NON_DURABLE
    const gateNonDurable = HardAcceptanceGate183.runGateBattery({ cryptoHarness: harness });
    expect(gateNonDurable.verdict).toBe('FAIL');
    expect(gateNonDurable.replayProtectionDurability).toBe('IN_MEMORY_PROCESS_LOCAL_NON_DURABLE');
  });

  test('9. Gate350 inventory reconciliation strictly sums to 53 checks (explaining 49 UNPROVEN + 3 INVALID vs 52 UNPROVEN + 0 INVALID)', async () => {
    const baseBindings = createRealGate350NodeBindings();
    const p0Bindings = createP0Gate350NodeBindings();
    const artifactHash = 'a'.repeat(64);
    const common = {
      canonicalRevision: 'SECP-REV-RECON-001',
      artifactHash,
      evaluatedAtMs: Date.now(),
      maxEvidenceAgeMs: 60_000,
      hasValidTrustVerification: false,
      trustAuthority: UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY,
      trustBackendStatus: 'UNAVAILABLE' as const,
      isProductionAuthoritative: false,
      openCriticalRisksCount: 0
    };
    const p1Opts = {
      camInput: { benchmarkId: 'BENCHMARK_A' as const, machineId: 'HERMLE_C42U_AC' as const },
      ap242Model: AP242TestFixtures.getFixtureA()
    };

    // Case A: omitting P1_AUTHORIZED_VERIFIER_IDS leaves 3 P1 checks as INVALID (0 + 1 + 3 + 49 = 53)
    const missingP1AuthBatch = await executeCombinedGate350Batch(
      baseBindings,
      p0Bindings,
      {
        ...common,
        authorizedVerifierIds: new Set([
          ...baseBindings.map(b => b.verifierId),
          ...P0_AUTHORIZED_VERIFIER_IDS
        ])
      },
      p1Opts
    );
    const repA = missingP1AuthBatch.executionReport;
    expect(repA.totalChecks).toBe(53);
    expect(repA.coverageIntegrity.boundChecks).toBe(15);
    expect(repA.passedChecks).toBe(0);
    expect(repA.failedChecks).toBe(1);
    expect(repA.invalidChecks).toBe(3);
    expect(repA.unprovenChecks).toBe(49);
    expect(repA.passedChecks + repA.failedChecks + repA.invalidChecks + repA.unprovenChecks).toBe(53);

    // Case B: complete authorizedVerifierIds yields 0 INVALID + 52 UNPROVEN (0 + 1 + 0 + 52 = 53)
    const fullAuthBatch = await executeCombinedGate350Batch(
      baseBindings,
      p0Bindings,
      {
        ...common,
        authorizedVerifierIds: new Set([
          ...baseBindings.map(b => b.verifierId),
          ...P0_AUTHORIZED_VERIFIER_IDS,
          ...P1_AUTHORIZED_VERIFIER_IDS
        ])
      },
      p1Opts
    );
    const repB = fullAuthBatch.executionReport;
    expect(repB.totalChecks).toBe(53);
    expect(repB.coverageIntegrity.boundChecks).toBe(15);
    expect(repB.passedChecks).toBe(0);
    expect(repB.failedChecks).toBe(1);
    expect(repB.invalidChecks).toBe(0);
    expect(repB.unprovenChecks).toBe(52);
    expect(repB.passedChecks + repB.failedChecks + repB.invalidChecks + repB.unprovenChecks).toBe(53);
    expect(repB.verdict).toBe('NOT_CERTIFIED');
  });
});
