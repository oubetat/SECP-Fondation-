/**
 * SECP Industrial OS v3 — Adversarial Contract Qualification Suite
 * Mission: SECP-EXTERNAL-MONOTONIC-TRUST-AUTHORITY-CONTRACT-AND-QUALIFICATION-001
 *
 * IMPORTANT BOUNDARY DISCLOSURE:
 * - `TestOnlyReferenceMonotonicAuthorityHarness` lives EXCLUSIVELY inside this test file.
 * - It is branded strictly with `environment: 'TEST_ONLY'`, `backendStatus: 'TEST_ONLY'`,
 *   `externalServiceVerified: false`, and `isProductionAuthoritative: false`.
 * - It validates the behavioral contract (`SECP-MONOTONIC-CHECKPOINT-V1`) using real
 *   Node.js `crypto` ED25519 / ECDSA-P256-SHA256 signatures.
 * - It does NOT constitute or simulate real external KMS/HSM/WORM/consensus infrastructure.
 *   Production external authority remains UNAVAILABLE, Gate183 remains FAIL, Criterion #21
 *   remains BLOCKED, and Gate350 remains NOT_CERTIFIED.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EXTERNAL_MONOTONIC_CONTRACT_VERSION,
  UNCONFIGURED_EXTERNAL_MONOTONIC_AUTHORITY,
  computeMonotonicPayloadDigest,
  isValidSha256Hex,
  registerCanonicalMonotonicAuthorityBrand,
  validateExternalMonotonicAuthorityPort,
  type ExternalMonotonicAuthorityStatusReport,
  type ExternalMonotonicTrustAuthorityPort,
  type MonotonicAuthorityCommitRequest,
  type MonotonicAuthorityCommitResponse,
  type MonotonicAuthorityDecisionCode,
  type MonotonicAuthorityVerifyRequest,
  type MonotonicAuthorityVerifyResponse,
  type MonotonicCheckpointPayload,
  type MonotonicSignatureAlgorithm,
  type SignedMonotonicCheckpointReceipt
} from '../ExternalMonotonicTrustAuthorityContract';
import { PersistentExternalAttestationStateAuthority } from '../../reproducibility/PersistentExternalAttestationStateAuthority';
import { HardAcceptanceGate183 } from '../../reproducibility/HardAcceptanceGate183';
import { PackageBuilder } from '../../reproducibility/PackageBuilder';
import { IndependentReproductionEngine } from '../../reproducibility/IndependentReproductionEngine';
import { IndependentReproductionOracle } from '../../reproducibility/IndependentReproductionOracle';
import { HardAcceptanceGate350 } from '../../certification/HardAcceptanceGate350';

interface AuthorityKeyEntry {
  readonly keyId: string;
  readonly algorithm: MonotonicSignatureAlgorithm;
  readonly publicKey: crypto.KeyObject;
  readonly privateKey: crypto.KeyObject;
  readonly notBeforeMs: number;
  readonly notAfterMs: number;
  revoked: boolean;
  retired: boolean;
}

interface StoreHighWaterRecord {
  readonly storeId: string;
  readonly environment: 'PRODUCTION' | 'TEST_ONLY';
  sequence: number;
  ledgerHeadDigest: string;
  stateSnapshotDigest: string;
  revocationStateDigest: string;
  receipt: SignedMonotonicCheckpointReceipt;
  history: Map<number, { ledgerHeadDigest: string; stateSnapshotDigest: string; revocationStateDigest: string }>;
}

function generateKeyEntry(
  keyId: string,
  algorithm: MonotonicSignatureAlgorithm,
  notBeforeMs = Date.now() - 60_000,
  notAfterMs = Date.now() + 3_600_000
): AuthorityKeyEntry {
  if (algorithm === 'ED25519') {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    return { keyId, algorithm, publicKey, privateKey, notBeforeMs, notAfterMs, revoked: false, retired: false };
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { keyId, algorithm, publicKey, privateKey, notBeforeMs, notAfterMs, revoked: false, retired: false };
}

function signCanonical(entry: AuthorityKeyEntry, canonicalString: string): string {
  const buf = Buffer.from(canonicalString, 'utf8');
  if (entry.algorithm === 'ED25519') {
    return crypto.sign(null, buf, entry.privateKey).toString('base64');
  }
  return crypto.sign('sha256', buf, entry.privateKey).toString('base64');
}

function verifyCanonical(entry: AuthorityKeyEntry, canonicalString: string, signatureBase64: string): boolean {
  try {
    const buf = Buffer.from(canonicalString, 'utf8');
    const sig = Buffer.from(signatureBase64, 'base64');
    if (entry.algorithm === 'ED25519') {
      return crypto.verify(null, buf, entry.publicKey, sig);
    }
    return crypto.verify('sha256', buf, entry.publicKey, sig);
  } catch {
    return false;
  }
}

/**
 * TEST_ONLY reference harness validating the SECP-MONOTONIC-CHECKPOINT-V1 contract.
 * Never exported from src/engine/ and never claims production authority.
 */
class TestOnlyReferenceMonotonicAuthorityHarness implements ExternalMonotonicTrustAuthorityPort {
  public readonly authorityId: string;
  public readonly contractVersion = EXTERNAL_MONOTONIC_CONTRACT_VERSION;
  public readonly environment = 'TEST_ONLY' as const;
  public readonly backendStatus = 'TEST_ONLY' as const;
  public readonly isProductionAuthoritative = false;

  private readonly keys = new Map<string, AuthorityKeyEntry>();
  private activeKeyId: string;
  private readonly stores = new Map<string, StoreHighWaterRecord>();
  private readonly seenRequestIds = new Set<string>();
  private unavailable = false;
  private readonly validityWindowMs: number;

  constructor(authorityId: string, initialAlgorithm: MonotonicSignatureAlgorithm = 'ED25519', validityWindowMs = 600_000) {
    this.authorityId = authorityId;
    this.validityWindowMs = validityWindowMs;
    const key = generateKeyEntry(`KEY-${authorityId}-V1`, initialAlgorithm);
    this.keys.set(key.keyId, key);
    this.activeKeyId = key.keyId;

    registerCanonicalMonotonicAuthorityBrand(this, {
      authorityId: this.authorityId,
      environment: this.environment,
      backendStatus: this.backendStatus,
      externalServiceVerified: false
    });
  }

  public setUnavailable(flag: boolean): void {
    this.unavailable = flag;
  }

  public getActiveKeyId(): string {
    return this.activeKeyId;
  }

  public rotateKey(newKeyId: string, algorithm: MonotonicSignatureAlgorithm = 'ECDSA-P256-SHA256'): void {
    const current = this.keys.get(this.activeKeyId);
    if (current) {
      current.retired = true;
    }
    const next = generateKeyEntry(newKeyId, algorithm);
    this.keys.set(next.keyId, next);
    this.activeKeyId = next.keyId;
  }

  public revokeKey(keyId: string): void {
    const k = this.keys.get(keyId);
    if (k) {
      k.revoked = true;
    }
  }

  public expireKey(keyId: string, pastMs: number): void {
    const k = this.keys.get(keyId);
    if (k) {
      this.keys.set(keyId, { ...k, notAfterMs: pastMs });
    }
  }

  public getStatus(): ExternalMonotonicAuthorityStatusReport {
    return Object.freeze({
      authorityId: this.authorityId,
      contractVersion: this.contractVersion,
      environment: this.environment,
      backendStatus: this.backendStatus,
      externalServiceVerified: false,
      isProductionAuthoritative: false,
      independentTrustBoundary: false,
      activeKeyId: this.activeKeyId,
      reason: 'TEST_ONLY in-test reference contract harness (NOT an external production authority).'
    });
  }

  public commitCheckpoint(request: MonotonicAuthorityCommitRequest): MonotonicAuthorityCommitResponse {
    if (this.unavailable) {
      return {
        ok: false,
        decisionCode: 'UNAVAILABLE_EXTERNAL_AUTHORITY',
        rollbackDetected: false,
        reason: 'External monotonic authority temporarily unavailable.'
      };
    }

    if (
      !request ||
      request.schemaVersion !== EXTERNAL_MONOTONIC_CONTRACT_VERSION ||
      typeof request.requestId !== 'string' ||
      request.requestId.trim().length < 4 ||
      typeof request.storeId !== 'string' ||
      request.storeId.trim().length < 1 ||
      !Number.isInteger(request.monotonicSequence) ||
      request.monotonicSequence < 1 ||
      !isValidSha256Hex(request.ledgerHeadDigest) ||
      !isValidSha256Hex(request.stateSnapshotDigest) ||
      !isValidSha256Hex(request.revocationStateDigest)
    ) {
      return {
        ok: false,
        decisionCode: 'REJECTED_MALFORMED_REQUEST',
        rollbackDetected: false,
        reason: 'Malformed monotonic checkpoint commit request.'
      };
    }

    if (request.environment !== 'TEST_ONLY' || request.callerScope !== 'TEST_ONLY') {
      return {
        ok: false,
        decisionCode: 'REJECTED_TRUST_ELEVATION',
        rollbackDetected: false,
        reason: `TEST_ONLY authority rejects PRODUCTION scope request (env=${request.environment}, caller=${request.callerScope}).`
      };
    }

    const activeKey = this.keys.get(this.activeKeyId);
    const evalMs = request.evaluationTimeMs ?? Date.now();
    if (!activeKey || activeKey.revoked || activeKey.retired || evalMs < activeKey.notBeforeMs || evalMs >= activeKey.notAfterMs) {
      return {
        ok: false,
        decisionCode: 'REJECTED_REVOKED_OR_EXPIRED_CREDENTIAL',
        rollbackDetected: false,
        reason: 'Active authority signing credential is revoked, retired, or expired.'
      };
    }

    if (this.seenRequestIds.has(request.requestId)) {
      return {
        ok: false,
        decisionCode: 'REJECTED_REPLAYED_REQUEST',
        rollbackDetected: false,
        reason: `Replayed requestId '${request.requestId}'.`
      };
    }

    const existing = this.stores.get(request.storeId);
    if (existing) {
      if (existing.environment !== request.environment) {
        return {
          ok: false,
          decisionCode: 'REJECTED_STORE_OR_ENV_MISMATCH',
          rollbackDetected: false,
          reason: `Store environment mismatch for '${request.storeId}'.`
        };
      }
      if (request.monotonicSequence < existing.sequence) {
        return {
          ok: false,
          decisionCode: 'REJECTED_STALE_SEQUENCE',
          rollbackDetected: true,
          remoteHighWaterSequence: existing.sequence,
          remoteHeadDigest: existing.ledgerHeadDigest,
          reason: `Stale sequence ${request.monotonicSequence} < remote high-water ${existing.sequence}.`
        };
      }
      if (request.monotonicSequence === existing.sequence) {
        return {
          ok: false,
          decisionCode: 'REJECTED_CONFLICTING_SEQUENCE_DIGEST',
          rollbackDetected: true,
          remoteHighWaterSequence: existing.sequence,
          remoteHeadDigest: existing.ledgerHeadDigest,
          reason: `Duplicate/conflicting commit at already-committed sequence ${request.monotonicSequence}.`
        };
      }
      if (request.monotonicSequence !== existing.sequence + 1) {
        return {
          ok: false,
          decisionCode: 'REJECTED_MALFORMED_REQUEST',
          rollbackDetected: false,
          remoteHighWaterSequence: existing.sequence,
          remoteHeadDigest: existing.ledgerHeadDigest,
          reason: `Non-contiguous sequence ${request.monotonicSequence}; expected ${existing.sequence + 1}.`
        };
      }
    } else if (request.monotonicSequence !== 1) {
      return {
        ok: false,
        decisionCode: 'REJECTED_STALE_SEQUENCE',
        rollbackDetected: false,
        reason: `Initial checkpoint for store '${request.storeId}' must start at sequence 1, got ${request.monotonicSequence}.`
      };
    }

    const issuedAtIso = new Date(evalMs).toISOString();
    const validUntilIso = new Date(evalMs + this.validityWindowMs).toISOString();
    const payload: MonotonicCheckpointPayload = {
      schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
      storeId: request.storeId,
      environment: 'TEST_ONLY',
      authorityId: this.authorityId,
      keyId: activeKey.keyId,
      requestId: request.requestId,
      monotonicSequence: request.monotonicSequence,
      ledgerHeadDigest: request.ledgerHeadDigest,
      stateSnapshotDigest: request.stateSnapshotDigest,
      revocationStateDigest: request.revocationStateDigest,
      ...(request.consumedAttestationId !== undefined ? { consumedAttestationId: request.consumedAttestationId } : {}),
      ...(request.consumedSessionKey !== undefined ? { consumedSessionKey: request.consumedSessionKey } : {}),
      issuedAtIso,
      validUntilIso
    };

    const { canonicalString, payloadDigestSha256 } = computeMonotonicPayloadDigest(payload);
    const signatureBase64 = signCanonical(activeKey, canonicalString);
    const receipt: SignedMonotonicCheckpointReceipt = {
      payload,
      payloadDigestSha256,
      algorithm: activeKey.algorithm,
      signatureBase64,
      trustScope: 'TEST_ONLY',
      isProductionAuthoritative: false
    };

    this.seenRequestIds.add(request.requestId);
    if (existing) {
      existing.sequence = request.monotonicSequence;
      existing.ledgerHeadDigest = request.ledgerHeadDigest;
      existing.stateSnapshotDigest = request.stateSnapshotDigest;
      existing.revocationStateDigest = request.revocationStateDigest;
      existing.receipt = receipt;
      existing.history.set(request.monotonicSequence, {
        ledgerHeadDigest: request.ledgerHeadDigest,
        stateSnapshotDigest: request.stateSnapshotDigest,
        revocationStateDigest: request.revocationStateDigest
      });
    } else {
      const history = new Map<number, { ledgerHeadDigest: string; stateSnapshotDigest: string; revocationStateDigest: string }>();
      history.set(request.monotonicSequence, {
        ledgerHeadDigest: request.ledgerHeadDigest,
        stateSnapshotDigest: request.stateSnapshotDigest,
        revocationStateDigest: request.revocationStateDigest
      });
      this.stores.set(request.storeId, {
        storeId: request.storeId,
        environment: 'TEST_ONLY',
        sequence: request.monotonicSequence,
        ledgerHeadDigest: request.ledgerHeadDigest,
        stateSnapshotDigest: request.stateSnapshotDigest,
        revocationStateDigest: request.revocationStateDigest,
        receipt,
        history
      });
    }

    return {
      ok: true,
      decisionCode: 'ACCEPTED',
      rollbackDetected: false,
      reason: `Checkpoint sequence ${request.monotonicSequence} accepted and signed by TEST_ONLY reference harness.`,
      remoteHighWaterSequence: request.monotonicSequence,
      remoteHeadDigest: request.ledgerHeadDigest,
      receipt
    };
  }

  public verifyStateAgainstHighWater(request: MonotonicAuthorityVerifyRequest): MonotonicAuthorityVerifyResponse {
    if (this.unavailable) {
      return {
        ok: false,
        decisionCode: 'UNAVAILABLE_EXTERNAL_AUTHORITY',
        rollbackDetected: false,
        reason: 'External monotonic authority unavailable during verification.'
      };
    }

    if (request.environment !== 'TEST_ONLY') {
      return {
        ok: false,
        decisionCode: 'REJECTED_STORE_OR_ENV_MISMATCH',
        rollbackDetected: false,
        reason: `Environment mismatch: authority is TEST_ONLY, request is ${request.environment}.`
      };
    }

    const existing = this.stores.get(request.storeId);
    if (!existing) {
      if (request.localSequence === 0 && !request.localReceipt) {
        return {
          ok: true,
          decisionCode: 'ACCEPTED',
          rollbackDetected: false,
          remoteHighWaterSequence: 0,
          reason: 'Empty store initialized cleanly at sequence 0.'
        };
      }
      return {
        ok: false,
        decisionCode: 'REJECTED_STORE_OR_ENV_MISMATCH',
        rollbackDetected: true,
        reason: `Local store '${request.storeId}' claims sequence ${request.localSequence} with no remote checkpoint.`
      };
    }

    if (request.localSequence < existing.sequence) {
      return {
        ok: false,
        decisionCode: 'REJECTED_STALE_SEQUENCE',
        rollbackDetected: true,
        remoteHighWaterSequence: existing.sequence,
        remoteHeadDigest: existing.ledgerHeadDigest,
        reason: `Rollback detected: local sequence ${request.localSequence} < remote high-water ${existing.sequence}.`
      };
    }

    if (
      request.localSequence > existing.sequence ||
      request.localLedgerHeadDigest !== existing.ledgerHeadDigest ||
      request.localStateSnapshotDigest !== existing.stateSnapshotDigest ||
      request.localRevocationStateDigest !== existing.revocationStateDigest
    ) {
      return {
        ok: false,
        decisionCode: 'REJECTED_CONFLICTING_SEQUENCE_DIGEST',
        rollbackDetected: true,
        remoteHighWaterSequence: existing.sequence,
        remoteHeadDigest: existing.ledgerHeadDigest,
        reason: 'Local state digests/sequence diverge from external monotonic high-water checkpoint.'
      };
    }

    if (!request.localReceipt) {
      return {
        ok: false,
        decisionCode: 'REJECTED_INVALID_SIGNATURE',
        rollbackDetected: true,
        remoteHighWaterSequence: existing.sequence,
        remoteHeadDigest: existing.ledgerHeadDigest,
        reason: 'Missing local signed external_checkpoint.json receipt.'
      };
    }

    const receiptCheck = this.verifyReceipt(request.localReceipt, request.evaluationTimeMs);
    if (!receiptCheck.valid) {
      return {
        ok: false,
        decisionCode: receiptCheck.decisionCode,
        rollbackDetected: receiptCheck.decisionCode !== 'REJECTED_REVOKED_OR_EXPIRED_CREDENTIAL',
        remoteHighWaterSequence: existing.sequence,
        remoteHeadDigest: existing.ledgerHeadDigest,
        reason: receiptCheck.reason
      };
    }

    if (
      request.localReceipt.payload.storeId !== request.storeId ||
      request.localReceipt.payload.environment !== request.environment ||
      request.localReceipt.payload.monotonicSequence !== existing.sequence ||
      request.localReceipt.payload.ledgerHeadDigest !== existing.ledgerHeadDigest ||
      request.localReceipt.payload.stateSnapshotDigest !== existing.stateSnapshotDigest ||
      request.localReceipt.payload.revocationStateDigest !== existing.revocationStateDigest
    ) {
      return {
        ok: false,
        decisionCode: 'REJECTED_STORE_OR_ENV_MISMATCH',
        rollbackDetected: true,
        remoteHighWaterSequence: existing.sequence,
        remoteHeadDigest: existing.ledgerHeadDigest,
        reason: 'Signed checkpoint receipt does not bind to this store/environment/high-water state.'
      };
    }

    return {
      ok: true,
      decisionCode: 'ACCEPTED',
      rollbackDetected: false,
      remoteHighWaterSequence: existing.sequence,
      remoteHeadDigest: existing.ledgerHeadDigest,
      reason: 'Local state matches external monotonic checkpoint.'
    };
  }

  public verifyReceipt(
    receipt: SignedMonotonicCheckpointReceipt,
    evaluationTimeMs?: number
  ): {
    readonly valid: boolean;
    readonly decisionCode: MonotonicAuthorityDecisionCode;
    readonly reason: string;
  } {
    if (this.unavailable) {
      return {
        valid: false,
        decisionCode: 'UNAVAILABLE_EXTERNAL_AUTHORITY',
        reason: 'External monotonic authority unavailable.'
      };
    }
    if (!receipt || !receipt.payload || receipt.payload.authorityId !== this.authorityId) {
      return {
        valid: false,
        decisionCode: 'REJECTED_INVALID_SIGNATURE',
        reason: 'Receipt authorityId mismatch or malformed receipt.'
      };
    }
    const key = this.keys.get(receipt.payload.keyId);
    if (!key) {
      return {
        valid: false,
        decisionCode: 'REJECTED_INVALID_SIGNATURE',
        reason: `Unknown signing keyId '${receipt.payload.keyId}'.`
      };
    }
    if (key.revoked) {
      return {
        valid: false,
        decisionCode: 'REJECTED_REVOKED_OR_EXPIRED_CREDENTIAL',
        reason: `Signing key '${key.keyId}' is REVOKED.`
      };
    }
    const evalMs = evaluationTimeMs ?? Date.now();
    const validUntilMs = Date.parse(receipt.payload.validUntilIso);
    if (evalMs >= key.notAfterMs || !Number.isFinite(validUntilMs) || evalMs >= validUntilMs) {
      return {
        valid: false,
        decisionCode: 'REJECTED_REVOKED_OR_EXPIRED_CREDENTIAL',
        reason: 'Signing key or receipt validity window has expired.'
      };
    }
    const { canonicalString, payloadDigestSha256 } = computeMonotonicPayloadDigest(receipt.payload);
    if (payloadDigestSha256 !== receipt.payloadDigestSha256) {
      return {
        valid: false,
        decisionCode: 'REJECTED_INVALID_SIGNATURE',
        reason: 'Receipt canonical payloadDigestSha256 mismatch.'
      };
    }
    if (!verifyCanonical(key, canonicalString, receipt.signatureBase64)) {
      return {
        valid: false,
        decisionCode: 'REJECTED_INVALID_SIGNATURE',
        reason: 'Asymmetric signature verification failed.'
      };
    }
    return {
      valid: true,
      decisionCode: 'ACCEPTED',
      reason: 'Receipt cryptographically verified against TEST_ONLY reference key.'
    };
  }
}

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function copyDirRecursive(src: string, dst: string): void {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function sha256(str: string): string {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function consumeSample(
  store: PersistentExternalAttestationStateAuthority,
  suffix: string,
  runnerId = 'RUNNER-QUAL-01'
) {
  return store.consumeAttestationAtomically({
    attestationId: `ATT-${suffix}`,
    sessionKey: `${runnerId}:SESS-${suffix}`,
    runnerId,
    producerId: 'PRODUCER-QUAL-01',
    executedPackageHash: `PKG-${sha256(`pkg-${suffix}`).slice(0, 16)}`,
    canonicalPayloadDigestSha256: sha256(`payload-${suffix}`),
    executedAtMs: Date.now() - 1_000,
    callerScope: 'TEST_ONLY',
    authorityEnvironment: 'TEST_ONLY',
    runnerIsProductionAuthoritative: false
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('SECP-EXTERNAL-MONOTONIC-TRUST-AUTHORITY-CONTRACT-AND-QUALIFICATION-001', () => {
  it('1. default unconfigured external monotonic authority fails closed as UNAVAILABLE', () => {
    const validation = validateExternalMonotonicAuthorityPort(UNCONFIGURED_EXTERNAL_MONOTONIC_AUTHORITY);
    expect(validation.valid).toBe(true);
    expect(validation.environment).toBe('PRODUCTION');
    expect(validation.backendStatus).toBe('UNAVAILABLE');
    expect(validation.isProductionAuthoritative).toBe(false);
    expect(validation.statusSummary).toBe('UNAVAILABLE');

    const commitRes = UNCONFIGURED_EXTERNAL_MONOTONIC_AUTHORITY.commitCheckpoint({
      schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
      requestId: 'REQ-UNCONF-1',
      storeId: 'STORE-A',
      environment: 'PRODUCTION',
      callerScope: 'PRODUCTION',
      monotonicSequence: 1,
      ledgerHeadDigest: sha256('h1'),
      stateSnapshotDigest: sha256('s1'),
      revocationStateDigest: sha256('r1'),
      requestedAtIso: new Date().toISOString()
    });
    expect(commitRes.ok).toBe(false);
    expect(commitRes.decisionCode).toBe('UNAVAILABLE_EXTERNAL_AUTHORITY');

    const dir = createTempDir('secp-mono-unconf-');
    const store = new PersistentExternalAttestationStateAuthority({
      storageDir: dir,
      storeId: 'STORE-UNCONF',
      environment: 'TEST_ONLY',
      requireExternalMonotonicAuthority: true
    });
    const res = consumeSample(store, 'UNCONF-1');
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE');
    expect(store.getTrustBoundaryReport().externalMonotonicAuthorityStatus).toBe('UNAVAILABLE');
  });

  it('2. detects coherent full rewrite of ledger.ndjson + state.json + anchor.json + markers + receipt', () => {
    const auth = new TestOnlyReferenceMonotonicAuthorityHarness('AUTH-REWRITE-1', 'ED25519');
    const dir = createTempDir('secp-mono-rewrite-');
    const store = new PersistentExternalAttestationStateAuthority({
      storageDir: dir,
      storeId: 'STORE-REWRITE',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true
    });

    expect(consumeSample(store, 'ONE').ok).toBe(true);
    expect(consumeSample(store, 'TWO').ok).toBe(true);

    // Save attacker's clean rewrite with seq=1 only (coherent local files!)
    const backup = createTempDir('secp-mono-rewrite-snap-');
    const storeAlt = new PersistentExternalAttestationStateAuthority({
      storageDir: backup,
      storeId: 'STORE-REWRITE',
      environment: 'TEST_ONLY'
    });
    expect(consumeSample(storeAlt, 'FORGED-ONE').ok).toBe(true);

    // Replace all local files in dir with attacker's coherent seq=1 directory
    fs.rmSync(dir, { recursive: true, force: true });
    copyDirRecursive(backup, dir);

    // Even if attacker copies old external_checkpoint.json or omits it, external high-water rejects!
    const reopened = new PersistentExternalAttestationStateAuthority({
      storageDir: dir,
      storeId: 'STORE-REWRITE',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true
    });
    const verifyRes = reopened.verifyIntegrity();
    expect(verifyRes.ok).toBe(false);
    expect(verifyRes.errorCode).toBe('EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED');

    const replayAttempt = consumeSample(reopened, 'ONE');
    expect(replayAttempt.ok).toBe(false);
    expect(replayAttempt.errorCode).toBe('EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED');
  });

  it('3. detects full-directory restoration to a valid historical snapshot', () => {
    const auth = new TestOnlyReferenceMonotonicAuthorityHarness('AUTH-SNAP-1', 'ED25519');
    const dir = createTempDir('secp-mono-snap-live-');
    const snapshotDir = createTempDir('secp-mono-snap-v1-');
    const store = new PersistentExternalAttestationStateAuthority({
      storageDir: dir,
      storeId: 'STORE-SNAP',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true
    });

    expect(consumeSample(store, 'S1').ok).toBe(true);
    // Take exact valid snapshot at seq=1 (including valid signed external_checkpoint.json!)
    copyDirRecursive(dir, snapshotDir);

    // Advance live store to seq=2 via revocation
    const rev = store.revokeRunnerDurably({
      runnerId: 'RUNNER-REV-ME',
      reason: 'COMPROMISED_KEY',
      callerScope: 'TEST_ONLY',
      authorityEnvironment: 'TEST_ONLY'
    });
    expect(rev.ok).toBe(true);
    expect(rev.sequence).toBe(2);

    // Restore historical snapshot (seq=1) completely over dir
    fs.rmSync(dir, { recursive: true, force: true });
    copyDirRecursive(snapshotDir, dir);

    const check = store.isRunnerRevoked('RUNNER-REV-ME');
    expect(check.ok).toBe(false);
    expect(check.errorCode).toBe('EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED');

    const consumeAfterRollback = consumeSample(store, 'S2', 'RUNNER-REV-ME');
    expect(consumeAfterRollback.ok).toBe(false);
    expect(consumeAfterRollback.errorCode).toBe('EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED');
  });

  it('4. detects rollback to completely empty / deleted local store directory', () => {
    const auth = new TestOnlyReferenceMonotonicAuthorityHarness('AUTH-EMPTY-1', 'ED25519');
    const dir = createTempDir('secp-mono-empty-');
    const store = new PersistentExternalAttestationStateAuthority({
      storageDir: dir,
      storeId: 'STORE-EMPTY',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true
    });

    expect(consumeSample(store, 'E1').ok).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });

    const integrity = store.verifyIntegrity();
    expect(integrity.ok).toBe(false);
    expect(integrity.errorCode).toBe('EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED');
  });

  it('5. rejects stale sequence, conflicting duplicate sequence digest, and replayed requestId', () => {
    const auth = new TestOnlyReferenceMonotonicAuthorityHarness('AUTH-SEQ-1', 'ED25519');
    const h1 = sha256('h1');
    const s1 = sha256('s1');
    const r1 = sha256('r1');
    const now = new Date().toISOString();

    const c1 = auth.commitCheckpoint({
      schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
      requestId: 'REQ-SEQ-001',
      storeId: 'STORE-SEQ',
      environment: 'TEST_ONLY',
      callerScope: 'TEST_ONLY',
      monotonicSequence: 1,
      ledgerHeadDigest: h1,
      stateSnapshotDigest: s1,
      revocationStateDigest: r1,
      requestedAtIso: now
    });
    expect(c1.ok).toBe(true);

    // Replayed requestId
    const replayReq = auth.commitCheckpoint({
      schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
      requestId: 'REQ-SEQ-001',
      storeId: 'STORE-SEQ',
      environment: 'TEST_ONLY',
      callerScope: 'TEST_ONLY',
      monotonicSequence: 2,
      ledgerHeadDigest: sha256('h2'),
      stateSnapshotDigest: sha256('s2'),
      revocationStateDigest: sha256('r2'),
      requestedAtIso: now
    });
    expect(replayReq.ok).toBe(false);
    expect(replayReq.decisionCode).toBe('REJECTED_REPLAYED_REQUEST');

    // Duplicate sequence with different digest
    const dupSeq = auth.commitCheckpoint({
      schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
      requestId: 'REQ-SEQ-002',
      storeId: 'STORE-SEQ',
      environment: 'TEST_ONLY',
      callerScope: 'TEST_ONLY',
      monotonicSequence: 1,
      ledgerHeadDigest: sha256('forged-h1'),
      stateSnapshotDigest: s1,
      revocationStateDigest: r1,
      requestedAtIso: now
    });
    expect(dupSeq.ok).toBe(false);
    expect(dupSeq.decisionCode).toBe('REJECTED_CONFLICTING_SEQUENCE_DIGEST');
    expect(dupSeq.rollbackDetected).toBe(true);

    // Advance to seq 2, then submit stale seq 1
    expect(
      auth.commitCheckpoint({
        schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
        requestId: 'REQ-SEQ-003',
        storeId: 'STORE-SEQ',
        environment: 'TEST_ONLY',
        callerScope: 'TEST_ONLY',
        monotonicSequence: 2,
        ledgerHeadDigest: sha256('h2'),
        stateSnapshotDigest: sha256('s2'),
        revocationStateDigest: sha256('r2'),
        requestedAtIso: now
      }).ok
    ).toBe(true);

    const stale = auth.commitCheckpoint({
      schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
      requestId: 'REQ-SEQ-004',
      storeId: 'STORE-SEQ',
      environment: 'TEST_ONLY',
      callerScope: 'TEST_ONLY',
      monotonicSequence: 1,
      ledgerHeadDigest: h1,
      stateSnapshotDigest: s1,
      revocationStateDigest: r1,
      requestedAtIso: now
    });
    expect(stale.ok).toBe(false);
    expect(stale.decisionCode).toBe('REJECTED_STALE_SEQUENCE');
  });

  it('6. handles concurrent conflicting authority updates at same sequence: only 1 wins & loser rolls back locally', () => {
    const auth = new TestOnlyReferenceMonotonicAuthorityHarness('AUTH-CONC-1', 'ED25519');
    const dirA = createTempDir('secp-mono-conc-a-');
    const dirB = createTempDir('secp-mono-conc-b-');

    const storeA = new PersistentExternalAttestationStateAuthority({
      storageDir: dirA,
      storeId: 'SHARED-STORE-ID',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true
    });
    const storeB = new PersistentExternalAttestationStateAuthority({
      storageDir: dirB,
      storeId: 'SHARED-STORE-ID',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true
    });

    const winA = consumeSample(storeA, 'WINNER-A');
    expect(winA.ok).toBe(true);
    expect(winA.sequence).toBe(1);

    // storeB tries to commit conflicting seq=1 under same storeId -> rejected by authority & rolled back locally!
    const loseB = consumeSample(storeB, 'LOSER-B');
    expect(loseB.ok).toBe(false);
    expect(loseB.errorCode).toBe('EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED');

    // Confirm storeB cleanly rolled back local artifacts (no orphaned marker / ledger / state / anchor)
    expect(fs.existsSync(path.join(dirB, 'ledger.ndjson'))).toBe(false);
    expect(fs.existsSync(path.join(dirB, 'state.json'))).toBe(false);
    expect(fs.existsSync(path.join(dirB, 'anchor.json'))).toBe(false);
    expect(fs.readdirSync(path.join(dirB, 'consumed'))).toHaveLength(0);
    expect(fs.readdirSync(path.join(dirB, 'sessions'))).toHaveLength(0);
  });

  it('7. fails closed on authority outage with zero silent fallback to local trust', () => {
    const auth = new TestOnlyReferenceMonotonicAuthorityHarness('AUTH-OUTAGE-1', 'ED25519');
    const dir = createTempDir('secp-mono-outage-');
    const store = new PersistentExternalAttestationStateAuthority({
      storageDir: dir,
      storeId: 'STORE-OUTAGE',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true
    });

    expect(consumeSample(store, 'BEFORE-OUTAGE').ok).toBe(true);

    auth.setUnavailable(true);
    const verifyDuringOutage = store.verifyIntegrity();
    expect(verifyDuringOutage.ok).toBe(false);
    expect(verifyDuringOutage.errorCode).toBe('EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE');

    const consumeDuringOutage = consumeSample(store, 'DURING-OUTAGE');
    expect(consumeDuringOutage.ok).toBe(false);
    expect(consumeDuringOutage.errorCode).toBe('EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE');

    auth.setUnavailable(false);
    expect(store.verifyIntegrity().ok).toBe(true);
  });

  it('8. rejects invalid signature and tampered external_checkpoint.json receipt', () => {
    const auth = new TestOnlyReferenceMonotonicAuthorityHarness('AUTH-SIG-1', 'ED25519');
    const dir = createTempDir('secp-mono-sig-');
    const store = new PersistentExternalAttestationStateAuthority({
      storageDir: dir,
      storeId: 'STORE-SIG',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true
    });

    expect(consumeSample(store, 'SIG-1').ok).toBe(true);

    const cpPath = path.join(dir, 'external_checkpoint.json');
    const receipt = JSON.parse(fs.readFileSync(cpPath, 'utf8')) as SignedMonotonicCheckpointReceipt;

    // Tamper signatureBase64
    const tamperedSig = { ...receipt, signatureBase64: Buffer.from('forged-signature').toString('base64') };
    fs.writeFileSync(cpPath, JSON.stringify(tamperedSig, null, 2));
    const checkSig = store.verifyIntegrity();
    expect(checkSig.ok).toBe(false);
    expect(checkSig.errorCode).toBe('EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED');

    // Corrupt JSON
    fs.writeFileSync(cpPath, '{bad-json');
    const checkCorrupt = store.verifyIntegrity();
    expect(checkCorrupt.ok).toBe(false);
    expect(checkCorrupt.errorCode).toBe('REPLAY_STATE_CORRUPTED');
  });

  it('9. supports ED25519->ECDSA-P256-SHA256 key rotation and rejects revoked/expired credentials', () => {
    const auth = new TestOnlyReferenceMonotonicAuthorityHarness('AUTH-ROT-1', 'ED25519');
    const v1KeyId = auth.getActiveKeyId();
    const dir = createTempDir('secp-mono-rot-');
    const store = new PersistentExternalAttestationStateAuthority({
      storageDir: dir,
      storeId: 'STORE-ROT',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true
    });

    // Commit under ED25519 key v1
    expect(consumeSample(store, 'ROT-1').ok).toBe(true);
    const v1Receipt = JSON.parse(
      fs.readFileSync(path.join(dir, 'external_checkpoint.json'), 'utf8')
    ) as SignedMonotonicCheckpointReceipt;
    expect(v1Receipt.algorithm).toBe('ED25519');
    expect(v1Receipt.payload.keyId).toBe(v1KeyId);

    // Rotate to ECDSA-P256-SHA256 key v2
    auth.rotateKey(`KEY-AUTH-ROT-1-V2`, 'ECDSA-P256-SHA256');
    // Historical receipt still verifies while v1 is retired (not revoked)
    expect(auth.verifyReceipt(v1Receipt).valid).toBe(true);

    // New commit uses ECDSA-P256-SHA256 key v2
    expect(consumeSample(store, 'ROT-2').ok).toBe(true);
    const v2Receipt = JSON.parse(
      fs.readFileSync(path.join(dir, 'external_checkpoint.json'), 'utf8')
    ) as SignedMonotonicCheckpointReceipt;
    expect(v2Receipt.algorithm).toBe('ECDSA-P256-SHA256');
    expect(v2Receipt.payload.keyId).toBe('KEY-AUTH-ROT-1-V2');

    // Revoking v1 invalidates historical v1 receipt immediately
    auth.revokeKey(v1KeyId);
    const revCheck = auth.verifyReceipt(v1Receipt);
    expect(revCheck.valid).toBe(false);
    expect(revCheck.decisionCode).toBe('REJECTED_REVOKED_OR_EXPIRED_CREDENTIAL');

    // Expiring v2 rejects both verification and new commits
    auth.expireKey('KEY-AUTH-ROT-1-V2', Date.now() - 10_000);
    const expVerify = auth.verifyReceipt(v2Receipt);
    expect(expVerify.valid).toBe(false);
    expect(expVerify.decisionCode).toBe('REJECTED_REVOKED_OR_EXPIRED_CREDENTIAL');

    const expCommit = consumeSample(store, 'ROT-3');
    expect(expCommit.ok).toBe(false);
    expect(expCommit.errorCode).toBe('REJECTED_REVOKED_OR_EXPIRED_CREDENTIAL');
  });

  it('10. prevents replay across stores and environment scopes', () => {
    const auth = new TestOnlyReferenceMonotonicAuthorityHarness('AUTH-CROSS-1', 'ED25519');
    const dirA = createTempDir('secp-mono-cross-a-');
    const storeA = new PersistentExternalAttestationStateAuthority({
      storageDir: dirA,
      storeId: 'STORE-ALPHA',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true
    });
    expect(consumeSample(storeA, 'ALPHA-1').ok).toBe(true);

    const receiptA = JSON.parse(
      fs.readFileSync(path.join(dirA, 'external_checkpoint.json'), 'utf8')
    ) as SignedMonotonicCheckpointReceipt;

    // Cross-store verification fails
    const crossVerify = auth.verifyStateAgainstHighWater({
      schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
      storeId: 'STORE-BETA',
      environment: 'TEST_ONLY',
      localSequence: 1,
      localLedgerHeadDigest: receiptA.payload.ledgerHeadDigest,
      localStateSnapshotDigest: receiptA.payload.stateSnapshotDigest,
      localRevocationStateDigest: receiptA.payload.revocationStateDigest,
      localReceipt: receiptA
    });
    expect(crossVerify.ok).toBe(false);
    expect(crossVerify.decisionCode).toBe('REJECTED_STORE_OR_ENV_MISMATCH');

    // Cross-environment commit rejected
    const prodEnvReq = auth.commitCheckpoint({
      schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
      requestId: 'REQ-ENV-ESC',
      storeId: 'STORE-BETA',
      environment: 'PRODUCTION',
      callerScope: 'PRODUCTION',
      monotonicSequence: 1,
      ledgerHeadDigest: sha256('h'),
      stateSnapshotDigest: sha256('s'),
      revocationStateDigest: sha256('r'),
      requestedAtIso: new Date().toISOString()
    });
    expect(prodEnvReq.ok).toBe(false);
    expect(prodEnvReq.decisionCode).toBe('REJECTED_TRUST_ELEVATION');
  });

  it('11. blocks spoofed duck-typed monotonic authorities and self-declared PRODUCTION branding', () => {
    const spoof = {
      authorityId: 'FAKE-PROD-AUTH',
      contractVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
      environment: 'PRODUCTION',
      backendStatus: 'PROVISIONED',
      isProductionAuthoritative: true,
      getStatus: () => ({
        authorityId: 'FAKE-PROD-AUTH',
        contractVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
        environment: 'PRODUCTION',
        backendStatus: 'PROVISIONED',
        externalServiceVerified: true,
        isProductionAuthoritative: true,
        independentTrustBoundary: true,
        reason: 'spoofed'
      }),
      commitCheckpoint: () => ({ ok: true, decisionCode: 'ACCEPTED', rollbackDetected: false, reason: 'spoof' }),
      verifyStateAgainstHighWater: () => ({ ok: true, decisionCode: 'ACCEPTED', rollbackDetected: false, reason: 'spoof' }),
      verifyReceipt: () => ({ valid: true, decisionCode: 'ACCEPTED', reason: 'spoof' })
    };

    const validation = validateExternalMonotonicAuthorityPort(spoof);
    expect(validation.valid).toBe(false);
    expect(validation.statusSummary).toBe('UNAVAILABLE');
    expect(validation.isProductionAuthoritative).toBe(false);

    // Self-declared PRODUCTION + PROVISIONED throws hard Security violation
    expect(() =>
      registerCanonicalMonotonicAuthorityBrand(
        {},
        {
          authorityId: 'ROGUE-PROD',
          environment: 'PRODUCTION',
          backendStatus: 'PROVISIONED',
          externalServiceVerified: false
        }
      )
    ).toThrow(/Security violation/);

    expect(() =>
      registerCanonicalMonotonicAuthorityBrand(
        {},
        {
          authorityId: 'ROGUE-VERIFIED',
          environment: 'PRODUCTION',
          backendStatus: 'UNAVAILABLE',
          externalServiceVerified: true
        }
      )
    ).toThrow(/Security violation/);

    // TEST_ONLY authority cannot attach to a PRODUCTION store
    const testAuth = new TestOnlyReferenceMonotonicAuthorityHarness('AUTH-ELEV-1', 'ED25519');
    const dir = createTempDir('secp-mono-elev-');
    const prodStore = new PersistentExternalAttestationStateAuthority({
      storageDir: dir,
      storeId: 'PROD-STORE',
      environment: 'PRODUCTION',
      externalMonotonicAuthority: testAuth
    });
    expect(prodStore.getTrustBoundaryReport().isProductionAuthoritative).toBe(false);
    expect(prodStore.verifyIntegrity().ok).toBe(false);

    // Spoofed authority rejected inside store
    const testStore = new PersistentExternalAttestationStateAuthority({
      storageDir: createTempDir('secp-mono-spoof-'),
      storeId: 'TEST-SPOOF',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: spoof
    });
    const res = consumeSample(testStore, 'SPOOF-1');
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('NON_CANONICAL_MONOTONIC_AUTHORITY');
  });

  it('12. handles crash between remote commit and local receipt write fail-closed without replay', () => {
    const auth = new TestOnlyReferenceMonotonicAuthorityHarness('AUTH-CRASH-1', 'ED25519');
    const dir = createTempDir('secp-mono-crash-');

    const baseStore = new PersistentExternalAttestationStateAuthority({
      storageDir: dir,
      storeId: 'STORE-CRASH',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true
    });
    expect(consumeSample(baseStore, 'C1').ok).toBe(true);

    // Simulate crash AFTER external authority committed seq=2, BEFORE external_checkpoint.json renamed locally
    const crashingStore = new PersistentExternalAttestationStateAuthority({
      storageDir: dir,
      storeId: 'STORE-CRASH',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true,
      failOnStep: 'BEFORE_EXTERNAL_RECEIPT_RENAME'
    });
    const crashedConsume = consumeSample(crashingStore, 'C2');
    expect(crashedConsume.ok).toBe(false);
    expect(crashedConsume.errorCode).toBe('REPLAY_STATE_PERSISTENCE_FAILED');

    // Subsequent reads/writes fail closed because local receipt lags behind remote high-water!
    const reopened = new PersistentExternalAttestationStateAuthority({
      storageDir: dir,
      storeId: 'STORE-CRASH',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true
    });
    const integrity = reopened.verifyIntegrity();
    expect(integrity.ok).toBe(false);
    expect(integrity.errorCode).toBe('EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED');

    const replayC2 = consumeSample(reopened, 'C2');
    expect(replayC2.ok).toBe(false);
    expect(replayC2.errorCode).toBe('EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED');
  });

  it('13. rolls back revocation cleanly if external commit fails on outage', () => {
    const auth = new TestOnlyReferenceMonotonicAuthorityHarness('AUTH-REV-RB-1', 'ED25519');
    const dir = createTempDir('secp-mono-rev-rb-');
    const store = new PersistentExternalAttestationStateAuthority({
      storageDir: dir,
      storeId: 'STORE-REV-RB',
      environment: 'TEST_ONLY',
      externalMonotonicAuthority: auth,
      requireExternalMonotonicAuthority: true
    });

    expect(consumeSample(store, 'R1').ok).toBe(true);
    const stateBefore = fs.readFileSync(path.join(dir, 'state.json'), 'utf8');
    const anchorBefore = fs.readFileSync(path.join(dir, 'anchor.json'), 'utf8');
    const ledgerBefore = fs.readFileSync(path.join(dir, 'ledger.ndjson'), 'utf8');

    // Inject revocation failure at BEFORE_EXTERNAL_RECEIPT_RENAME vs conflicting authority rejection
    auth.rotateKey('KEY-AUTH-REV-RB-V2', 'ECDSA-P256-SHA256');
    auth.expireKey('KEY-AUTH-REV-RB-V2', Date.now() - 5_000);
    const revFail = store.revokeRunnerDurably({
      runnerId: 'RUNNER-ROLLBACK',
      reason: 'TEST_FAIL',
      callerScope: 'TEST_ONLY',
      authorityEnvironment: 'TEST_ONLY'
    });
    expect(revFail.ok).toBe(false);
    expect(revFail.errorCode).toBe('REJECTED_REVOKED_OR_EXPIRED_CREDENTIAL');

    // Local files MUST be byte-for-byte identical to sequence 1!
    expect(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).toBe(stateBefore);
    expect(fs.readFileSync(path.join(dir, 'anchor.json'), 'utf8')).toBe(anchorBefore);
    expect(fs.readFileSync(path.join(dir, 'ledger.ndjson'), 'utf8')).toBe(ledgerBefore);
  });

  it('14. preserves Gate183 FAIL, Criterion #21 BLOCKED, Oracle fail-closed, and Gate350 NOT_CERTIFIED', () => {
    // Gate183 default (unconfigured external authority)
    const g183Default = HardAcceptanceGate183.runGateBattery();
    expect(g183Default.verdict).toBe('FAIL');
    expect(g183Default.passedCriteria).toBe(26);
    expect(g183Default.totalCriteria).toBe(30);
    expect(g183Default.isProductionAuthoritative).toBe(false);
    expect(g183Default.externalMonotonicAuthorityStatus).toBe('UNAVAILABLE');
    const c21Default = g183Default.criteriaResults.find(c => c.id === 21);
    expect(c21Default?.passed).toBe(false);
    expect(c21Default?.details).toContain('BLOCKED');

    // Gate183 with TEST_ONLY monotonic authority STILL fails & keeps #21 BLOCKED
    const testMono = new TestOnlyReferenceMonotonicAuthorityHarness('AUTH-G183-TEST', 'ED25519');
    const g183TestMono = HardAcceptanceGate183.runGateBattery({
      externalMonotonicAuthority: testMono
    });
    expect(g183TestMono.verdict).toBe('FAIL');
    expect(g183TestMono.isProductionAuthoritative).toBe(false);
    expect(g183TestMono.externalMonotonicAuthorityStatus).toBe('TEST_ONLY_CONTRACT_ONLY');
    expect(g183TestMono.criteriaResults.find(c => c.id === 21)?.passed).toBe(false);

    // Oracle rejects spoofed monotonic authority & unavailable required authority
    const pkg = PackageBuilder.sealPackage(PackageBuilder.buildPackage('CASE-MONO-ORACLE', 'FEM', 183421));
    const run = IndependentReproductionEngine.executeIndependentReproduction(pkg, 'CPU_REF');
    const spoofRes = IndependentReproductionOracle.certifyReproduction(pkg, run, 'STRICT', {
      externalMonotonicAuthority: { authorityId: 'FAKE', getStatus: () => ({}) }
    });
    expect(spoofRes.isCertified).toBe(false);
    expect(spoofRes.blocker).toBe('NON_CANONICAL_MONOTONIC_AUTHORITY');

    const reqMissing = IndependentReproductionOracle.certifyReproduction(pkg, run, 'STRICT', {
      requireExternalMonotonicAuthority: true
    });
    expect(reqMissing.isCertified).toBe(false);
    expect(reqMissing.blocker).toBe('EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE');

    const reqTestOnlyProd = IndependentReproductionOracle.certifyReproduction(pkg, run, 'STRICT', {
      externalMonotonicAuthority: testMono,
      requireExternalMonotonicAuthority: true,
      requireProductionAuthority: true
    });
    expect(reqTestOnlyProd.isCertified).toBe(false);
    expect(reqTestOnlyProd.blocker).toBe('TEST_ONLY_CANNOT_AUTHORIZE_PRODUCTION');

    // Gate350 remains strictly NOT_CERTIFIED
    const g350 = HardAcceptanceGate350.getInstance().executeCertificationGate();
    expect(g350.verdict).toBe('NOT_CERTIFIED');
  });
});
