/**
 * SECP Industrial OS v3 — Persistent External Attestation Replay & Revocation State Authority (Node-only)
 *
 * Mission: SECP-EXTERNAL-ATTESTATION-DURABLE-REPLAY-AND-REVOCATION-QUALIFICATION-001
 *
 * ARCHITECTURAL & SECURITY CONTRACT:
 * - Implements durable, cross-process serialized (`wx` lockfile + `Atomics.wait`),
 *   SHA-256 hash-chained WAL (`ledger.ndjson`), monotonic high-water anti-rollback anchor (`anchor.json`),
 *   immutable `wx` consumed-attestation & session markers (`consumed/`, `sessions/`),
 *   and atomic `state.json` snapshot updates (`write tmp -> fsync -> rename -> dir fsync`).
 * - Strictly separates TEST_ONLY durability from PRODUCTION authority:
 *   - `environment: 'PRODUCTION'` fails closed (`backendStatus: 'UNAVAILABLE'`, `isProductionAuthoritative: false`)
 *     in this unprovisioned environment because shared multi-node consensus / KMS / HSM does not exist.
 *   - `TEST_ONLY` callers can NEVER mutate or consume inside a `PRODUCTION`-scoped store.
 * - Zero silent fallback to in-memory `Set`/`Map`: any storage error, lock timeout,
 *   rollback attempt, truncated ledger, missing marker, or JSON/digest tampering fails closed.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type {
  ExternalAttestationConsumeInput,
  ExternalAttestationRecoveryReport,
  ExternalAttestationStateBackendStatus,
  ExternalAttestationStateStorePort,
  ExternalAttestationTrustBoundaryReport
} from './ReproducibilityTypes';
import {
  EXTERNAL_MONOTONIC_CONTRACT_VERSION,
  validateExternalMonotonicAuthorityPort,
  type ExternalMonotonicStatusSummary,
  type ExternalMonotonicTrustAuthorityPort,
  type SignedMonotonicCheckpointReceipt
} from '../trust/ExternalMonotonicTrustAuthorityContract';

export type PersistentAttestationFailureStep =
  | 'BEFORE_MARKERS'
  | 'AFTER_ATT_MARKER'
  | 'BEFORE_LEDGER'
  | 'BEFORE_STATE_RENAME'
  | 'BEFORE_ANCHOR_RENAME'
  | 'BEFORE_EXTERNAL_RECEIPT_RENAME';

export interface PersistentAttestationStateOptions {
  readonly storageDir: string;
  readonly storeId?: string;
  readonly environment?: 'PRODUCTION' | 'TEST_ONLY';
  readonly simulateUnavailable?: boolean;
  /** Test-only fault-injection hook to simulate crash/IO error mid-commit. */
  readonly failOnStep?: PersistentAttestationFailureStep;
  /** Maximum age (ms) after which an unreadable/malformed lock is NOT auto-reclaimed. Dead-PID locks can be reclaimed explicitly via recover() or acquireLock(). */
  readonly allowDeadPidLockReclaim?: boolean;
  /** Optional canonical external monotonic trust authority (never accepts spoofed duck-typed objects). */
  readonly externalMonotonicAuthority?: ExternalMonotonicTrustAuthorityPort | unknown;
  /** If true, fail closed whenever no operational canonical external monotonic authority is attached. */
  readonly requireExternalMonotonicAuthority?: boolean;
  /** Optional deterministic evaluation clock override for validity/expiry checks. */
  readonly evaluationTimeMs?: number;
}

interface LedgerEntry {
  readonly schemaVersion: 'SECP-ATTEST-STATE-V1';
  readonly sequence: number;
  readonly action: 'CONSUME_ATTESTATION' | 'REVOKE_RUNNER' | 'REVOKE_CERTIFICATE';
  readonly timestampIso: string;
  readonly callerScope: 'PRODUCTION' | 'TEST_ONLY';
  readonly payload: Record<string, unknown>;
  readonly previousDigest: string;
  readonly entryDigest: string;
}

interface ConsumedAttestationRecord {
  readonly attestationId: string;
  readonly sessionKey: string;
  readonly runnerId: string;
  readonly canonicalPayloadDigestSha256: string;
  readonly sequence: number;
  readonly entryDigest: string;
}

interface ConsumedSessionRecord {
  readonly attestationId: string;
  readonly sequence: number;
}

interface RevocationRecord {
  readonly reason: string;
  readonly timestampIso: string;
  readonly sequence: number;
}

interface PersistedReplayStateSnapshot {
  readonly schemaVersion: 'SECP-ATTEST-STATE-V1';
  readonly storeId: string;
  readonly environment: 'PRODUCTION' | 'TEST_ONLY';
  readonly sequence: number;
  readonly headDigest: string;
  readonly updatedAtIso: string;
  readonly consumedAttestations: Record<string, ConsumedAttestationRecord>;
  readonly consumedSessionKeys: Record<string, ConsumedSessionRecord>;
  readonly revokedRunners: Record<string, RevocationRecord>;
  readonly revokedCertificates: Record<string, RevocationRecord>;
}

interface AntiRollbackAnchor {
  readonly schemaVersion: 'SECP-ATTEST-ANCHOR-V1';
  readonly storeId: string;
  readonly highWaterSequence: number;
  readonly headDigest: string;
  readonly consumedCount: number;
  readonly updatedAtIso: string;
  readonly anchorDigest: string;
}

const GENESIS_DIGEST = '0'.repeat(64);
const SHA256_REGEX = /^[0-9a-f]{64}$/;
const ALLOWED_ACTIONS = new Set(['CONSUME_ATTESTATION', 'REVOKE_RUNNER', 'REVOKE_CERTIFICATE']);

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(item => canonicalStringify(item)).join(',') + ']';
  }
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  const pairs: string[] = [];
  for (const k of keys) {
    if (rec[k] !== undefined) {
      pairs.push(`${JSON.stringify(k)}:${canonicalStringify(rec[k])}`);
    }
  }
  return '{' + pairs.join(',') + '}';
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function fsyncDirSafe(dirPath: string): void {
  try {
    const fd = fs.openSync(dirPath, 'r');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // Some virtual filesystems reject fsync on directories; file fsync still applies.
  }
}

function isRegularNonSymlinkFile(filePath: string): { ok: boolean; reason?: string } {
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink()) {
      return { ok: false, reason: `Symlink rejected at '${path.basename(filePath)}'.` };
    }
    if (!st.isFile()) {
      return { ok: false, reason: `Non-regular file rejected at '${path.basename(filePath)}'.` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: `Unable to lstat '${path.basename(filePath)}': ${err instanceof Error ? err.message : String(err)}` };
  }
}

function isProcessAlive(pid: number): boolean | 'UNKNOWN' {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ESRCH') return false;
    if (code === 'EPERM') return true;
    return 'UNKNOWN';
  }
}

export class PersistentExternalAttestationStateAuthority implements ExternalAttestationStateStorePort {
  public readonly storeId: string;
  public readonly backendType: 'NODE_FS_DURABLE_LEDGER' | 'UNAVAILABLE';
  public readonly backendStatus: ExternalAttestationStateBackendStatus;
  public readonly environment: 'PRODUCTION' | 'TEST_ONLY';
  public readonly isProductionAuthoritative: false = false;

  private readonly storageDir: string;
  private readonly consumedDir: string;
  private readonly sessionsDir: string;
  private readonly statePath: string;
  private readonly ledgerPath: string;
  private readonly anchorPath: string;
  private readonly externalCheckpointPath: string;
  private readonly lockPath: string;
  private readonly simulateUnavailable: boolean;
  private readonly allowDeadPidLockReclaim: boolean;
  private readonly externalMonotonicAuthorityCandidate?: ExternalMonotonicTrustAuthorityPort | unknown;
  private readonly requireExternalMonotonicAuthority: boolean;
  private evaluationTimeMs?: number;
  private failOnStep?: PersistentAttestationFailureStep;

  constructor(options: PersistentAttestationStateOptions) {
    if (!options?.storageDir || options.storageDir.trim().length === 0) {
      throw new Error('PersistentExternalAttestationStateAuthority requires explicit storageDir.');
    }
    this.storageDir = path.resolve(options.storageDir);
    this.consumedDir = path.join(this.storageDir, 'consumed');
    this.sessionsDir = path.join(this.storageDir, 'sessions');
    this.statePath = path.join(this.storageDir, 'state.json');
    this.ledgerPath = path.join(this.storageDir, 'ledger.ndjson');
    this.anchorPath = path.join(this.storageDir, 'anchor.json');
    this.externalCheckpointPath = path.join(this.storageDir, 'external_checkpoint.json');
    this.lockPath = path.join(this.storageDir, '.state.commit.lock');

    this.environment = options.environment ?? 'TEST_ONLY';
    this.storeId = options.storeId ?? `SECP-EXT-ATTEST-STORE-${this.environment}`;
    this.simulateUnavailable = options.simulateUnavailable === true;
    this.allowDeadPidLockReclaim = options.allowDeadPidLockReclaim === true;
    this.externalMonotonicAuthorityCandidate = options.externalMonotonicAuthority;
    this.requireExternalMonotonicAuthority = options.requireExternalMonotonicAuthority === true;
    this.evaluationTimeMs = options.evaluationTimeMs;
    this.failOnStep = options.failOnStep;

    // Production trust anchor/shared KMS/HSM/consensus DB does not exist in this workspace:
    // PRODUCTION stores fail closed to UNAVAILABLE unless explicitly provisioned externally.
    if (this.simulateUnavailable || this.environment === 'PRODUCTION') {
      this.backendType = 'UNAVAILABLE';
      this.backendStatus = 'UNAVAILABLE';
    } else {
      this.backendType = 'NODE_FS_DURABLE_LEDGER';
      this.backendStatus = 'PERSISTED_LOCAL_DURABLE';
    }
  }

  public setFailOnStep(step: PersistentAttestationFailureStep | undefined): void {
    this.failOnStep = step;
  }

  public setEvaluationTimeMs(ms: number | undefined): void {
    this.evaluationTimeMs = ms;
  }

  public getStorageDir(): string {
    return this.storageDir;
  }

  private resolveExternalAuthority(): {
    ok: boolean;
    statusSummary: ExternalMonotonicStatusSummary;
    authority?: ExternalMonotonicTrustAuthorityPort;
    errorCode?: string;
    reason?: string;
  } {
    if (this.externalMonotonicAuthorityCandidate === undefined) {
      if (this.requireExternalMonotonicAuthority) {
        return {
          ok: false,
          statusSummary: 'UNAVAILABLE',
          errorCode: 'EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE',
          reason: 'External monotonic trust authority is required but not configured; refusing silent fallback to local filesystem trust.'
        };
      }
      return { ok: true, statusSummary: 'UNAVAILABLE' };
    }

    const validation = validateExternalMonotonicAuthorityPort(this.externalMonotonicAuthorityCandidate);
    if (!validation.valid) {
      return {
        ok: false,
        statusSummary: 'UNAVAILABLE',
        errorCode: 'NON_CANONICAL_MONOTONIC_AUTHORITY',
        reason: validation.reason ?? 'Spoofed or non-canonical external monotonic authority rejected.'
      };
    }

    if (validation.backendStatus === 'UNAVAILABLE') {
      return {
        ok: false,
        statusSummary: 'UNAVAILABLE',
        errorCode: 'EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE',
        reason: 'Configured external monotonic trust authority is UNAVAILABLE; refusing silent fallback to local trust.'
      };
    }

    if (this.environment === 'PRODUCTION' && !validation.isProductionAuthoritative) {
      return {
        ok: false,
        statusSummary: validation.statusSummary,
        errorCode: 'REJECTED_TRUST_ELEVATION',
        reason: 'TEST_ONLY external monotonic authority cannot back a PRODUCTION store.'
      };
    }

    return {
      ok: true,
      statusSummary: validation.statusSummary,
      authority: this.externalMonotonicAuthorityCandidate as ExternalMonotonicTrustAuthorityPort
    };
  }

  private computeRevocationStateDigest(snapshot: PersistedReplayStateSnapshot): string {
    return sha256Hex(canonicalStringify({
      revokedRunners: snapshot.revokedRunners,
      revokedCertificates: snapshot.revokedCertificates
    }));
  }

  private computeStateSnapshotDigest(snapshot: PersistedReplayStateSnapshot): string {
    return sha256Hex(canonicalStringify(snapshot));
  }

  private readExternalReceiptFromDisk(): {
    ok: boolean;
    receipt?: SignedMonotonicCheckpointReceipt;
    error?: string;
  } {
    if (!fs.existsSync(this.externalCheckpointPath)) {
      return { ok: true };
    }
    const reg = isRegularNonSymlinkFile(this.externalCheckpointPath);
    if (!reg.ok) {
      return { ok: false, error: `Invalid external_checkpoint.json: ${reg.reason}` };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.externalCheckpointPath, 'utf8')) as SignedMonotonicCheckpointReceipt;
      if (!parsed || !parsed.payload || typeof parsed.signatureBase64 !== 'string') {
        return { ok: false, error: 'Malformed external_checkpoint.json receipt.' };
      }
      return { ok: true, receipt: parsed };
    } catch (err) {
      return {
        ok: false,
        error: `Corrupted external_checkpoint.json: ${err instanceof Error ? err.message : String(err)}`
      };
    }
  }

  public getTrustBoundaryReport(): ExternalAttestationTrustBoundaryReport {
    const isUnavail = this.backendStatus === 'UNAVAILABLE';
    const ext = this.resolveExternalAuthority();
    return Object.freeze({
      storeId: this.storeId,
      environment: this.environment,
      backendType: this.backendType,
      backendStatus: this.backendStatus,
      isProductionAuthoritative: false,
      storageTrustBoundary: isUnavail ? 'UNAVAILABLE' : 'SINGLE_MUTABLE_LOCAL_FILESYSTEM_DIRECTORY',
      integrityMechanism: isUnavail ? 'NONE' : 'UNKEYED_SHA256_HASH_CHAIN_AND_LOCAL_ANCHOR',
      externalMonotonicAuthorityStatus: ext.statusSummary,
      independentExternalAuthorityConfigured: false,
      protectionsVerifiedLocally: Object.freeze([
        'Cross-process O_EXCL (wx) commit lock serialization within a single local filesystem',
        'Process-restart durable replay and revocation persistence (TEST_ONLY)',
        'Full canonical ledger-to-state replay cross-verification (blocks snapshot stripping)',
        'Marker file JSON schema, digest, sequence, and symlink validation',
        'Single-file tamper, ledger truncation, duplicate/reordered entry, and partial-rollback detection',
        'Atomic temp+fsync+rename with previous-state rollback on mid-commit IO failures',
        'Explicit dead-PID stale lock recovery without un-consuming attestations'
      ]),
      blockedWithoutExternalAuthority: Object.freeze([
        'Coordinated full rewrite of ledger.ndjson + state.json + anchor.json + markers by a filesystem-privileged attacker',
        'Full-directory rollback to an older valid snapshot (no independent monotonic counter outside storageDir)',
        'Multi-node / distributed network filesystem consensus and split-brain prevention',
        'Hardware-backed/KMS/HSM-signed state checkpoints and independent WORM retention',
        'PRODUCTION_TRUSTED external replay/revocation authorization'
      ]),
      requiredExternalDependencies: Object.freeze([
        'External KMS/HSM signing key outside the host filesystem trust boundary',
        'Independent monotonic high-water counter or WORM/append-only external audit ledger',
        'Strongly consistent multi-node consensus database (e.g., Cloud SQL/Spanner/Raft-backed store) with transactional uniqueness',
        'Provisioned PKI root & CRL/OCSP revocation infrastructure'
      ])
    });
  }

  private checkOperational(callerScope?: 'PRODUCTION' | 'TEST_ONLY'): {
    ok: boolean;
    errorCode?: string;
    reason?: string;
  } {
    if (this.environment === 'PRODUCTION') {
      if (callerScope === 'TEST_ONLY') {
        return {
          ok: false,
          errorCode: 'TEST_ONLY_CANNOT_MUTATE_PRODUCTION_STATE',
          reason: 'TEST_ONLY authority cannot mutate or consume inside a PRODUCTION replay/revocation store.'
        };
      }
      return {
        ok: false,
        errorCode: 'DURABLE_REPLAY_STORE_UNAVAILABLE',
        reason: 'Production durable replay/revocation authority is UNAVAILABLE (no external consensus/KMS/HSM infrastructure).'
      };
    }
    if (this.simulateUnavailable || this.backendStatus === 'UNAVAILABLE') {
      return {
        ok: false,
        errorCode: 'DURABLE_REPLAY_STORE_UNAVAILABLE',
        reason: 'Persistent attestation replay/revocation store is UNAVAILABLE.'
      };
    }
    if (callerScope === 'PRODUCTION') {
      return {
        ok: false,
        errorCode: 'TEST_ONLY_CANNOT_AUTHORIZE_PRODUCTION',
        reason: 'TEST_ONLY local filesystem replay store cannot back PRODUCTION_TRUSTED execution.'
      };
    }
    try {
      fs.mkdirSync(this.storageDir, { recursive: true });
      fs.mkdirSync(this.consumedDir, { recursive: true });
      fs.mkdirSync(this.sessionsDir, { recursive: true });
      fs.accessSync(this.storageDir, fs.constants.R_OK | fs.constants.W_OK);
      fs.accessSync(this.consumedDir, fs.constants.R_OK | fs.constants.W_OK);
      fs.accessSync(this.sessionsDir, fs.constants.R_OK | fs.constants.W_OK);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'DURABLE_REPLAY_STORE_UNAVAILABLE',
        reason: `Persistent attestation store unreachable at '${this.storageDir}': ${err instanceof Error ? err.message : String(err)}`
      };
    }
  }

  private tryReclaimDeadPidLock(): boolean {
    try {
      const check = isRegularNonSymlinkFile(this.lockPath);
      if (!check.ok) return false;
      const raw = fs.readFileSync(this.lockPath, 'utf8').trim();
      const match = /^(\d+):(\d+)$/.exec(raw);
      if (!match) return false;
      const pid = Number(match[1]);
      const alive = isProcessAlive(pid);
      if (alive !== false) return false;
      // Re-verify lock content immediately before unlink to avoid deleting a newly acquired lock
      const rawConfirm = fs.readFileSync(this.lockPath, 'utf8').trim();
      if (rawConfirm !== raw) return false;
      fs.unlinkSync(this.lockPath);
      fsyncDirSafe(this.storageDir);
      return true;
    } catch {
      return false;
    }
  }

  private acquireLock(timeoutMs: number = 3_000, reclaimDeadPid: boolean = this.allowDeadPidLockReclaim): boolean {
    const deadline = Date.now() + timeoutMs;
    const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
    while (true) {
      try {
        const fd = fs.openSync(this.lockPath, 'wx');
        fs.writeSync(fd, `${process.pid}:${Date.now()}\n`);
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        return true;
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        if (code === 'EEXIST' && reclaimDeadPid) {
          if (this.tryReclaimDeadPidLock()) {
            continue;
          }
        }
        if (code !== 'EEXIST' || Date.now() >= deadline) {
          return false;
        }
        try {
          Atomics.wait(sleepBuf, 0, 0, 8);
        } catch {
          return false;
        }
      }
    }
  }

  private releaseLock(): void {
    try {
      if (fs.existsSync(this.lockPath)) {
        fs.unlinkSync(this.lockPath);
      }
    } catch {
      // ignore lock unlink race
    }
  }

  private markerPath(dir: string, key: string): string {
    const digest = sha256Hex(key);
    const resolved = path.resolve(dir, `${digest}.json`);
    const prefix = dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`;
    if (!resolved.startsWith(prefix)) {
      throw new Error('Marker path traversal rejected.');
    }
    return resolved;
  }

  private emptySnapshot(): PersistedReplayStateSnapshot {
    return {
      schemaVersion: 'SECP-ATTEST-STATE-V1',
      storeId: this.storeId,
      environment: this.environment,
      sequence: 0,
      headDigest: GENESIS_DIGEST,
      updatedAtIso: new Date(0).toISOString(),
      consumedAttestations: {},
      consumedSessionKeys: {},
      revokedRunners: {},
      revokedCertificates: {}
    };
  }

  private computeAnchorDigest(anchor: Omit<AntiRollbackAnchor, 'anchorDigest'>): string {
    return sha256Hex(canonicalStringify(anchor));
  }

  private reconstructStateFromLedger(entries: LedgerEntry[]): {
    ok: boolean;
    errorCode?: string;
    errors: string[];
    expectedSnapshot: PersistedReplayStateSnapshot;
  } {
    const errors: string[] = [];
    const consumedAttestations: Record<string, ConsumedAttestationRecord> = {};
    const consumedSessionKeys: Record<string, ConsumedSessionRecord> = {};
    const revokedRunners: Record<string, RevocationRecord> = {};
    const revokedCertificates: Record<string, RevocationRecord> = {};
    let headDigest = GENESIS_DIGEST;
    let updatedAtIso = new Date(0).toISOString();

    for (const entry of entries) {
      if (!ALLOWED_ACTIONS.has(entry.action)) {
        errors.push(`Invalid ledger action '${String(entry.action)}' at sequence ${entry.sequence}.`);
        break;
      }
      if (entry.callerScope !== this.environment) {
        errors.push(
          `Ledger callerScope mismatch at sequence ${entry.sequence}: expected '${this.environment}', got '${String(entry.callerScope)}'.`
        );
        break;
      }
      if (typeof entry.timestampIso !== 'string' || !Number.isFinite(Date.parse(entry.timestampIso))) {
        errors.push(`Invalid timestampIso at ledger sequence ${entry.sequence}.`);
        break;
      }
      if (!entry.payload || typeof entry.payload !== 'object' || Array.isArray(entry.payload)) {
        errors.push(`Malformed payload at ledger sequence ${entry.sequence}.`);
        break;
      }

      if (entry.action === 'CONSUME_ATTESTATION') {
        const attestationId = entry.payload.attestationId;
        const sessionKey = entry.payload.sessionKey;
        const runnerId = entry.payload.runnerId;
        const canonicalPayloadDigestSha256 = entry.payload.canonicalPayloadDigestSha256;
        if (
          typeof attestationId !== 'string' || attestationId.trim().length === 0 ||
          typeof sessionKey !== 'string' || sessionKey.trim().length === 0 ||
          typeof runnerId !== 'string' || runnerId.trim().length === 0 ||
          typeof canonicalPayloadDigestSha256 !== 'string' || !SHA256_REGEX.test(canonicalPayloadDigestSha256)
        ) {
          errors.push(`Malformed CONSUME_ATTESTATION payload at sequence ${entry.sequence}.`);
          break;
        }
        if (consumedAttestations[attestationId]) {
          errors.push(`Duplicate consumed attestationId '${attestationId}' in ledger at sequence ${entry.sequence}.`);
          break;
        }
        if (consumedSessionKeys[sessionKey]) {
          errors.push(`Duplicate consumed sessionKey '${sessionKey}' in ledger at sequence ${entry.sequence}.`);
          break;
        }
        consumedAttestations[attestationId] = {
          attestationId,
          sessionKey,
          runnerId,
          canonicalPayloadDigestSha256,
          sequence: entry.sequence,
          entryDigest: entry.entryDigest
        };
        consumedSessionKeys[sessionKey] = {
          attestationId,
          sequence: entry.sequence
        };
      } else if (entry.action === 'REVOKE_RUNNER') {
        const targetId = entry.payload.targetId;
        const reason = entry.payload.reason;
        if (typeof targetId !== 'string' || targetId.trim().length === 0 || typeof reason !== 'string') {
          errors.push(`Malformed REVOKE_RUNNER payload at sequence ${entry.sequence}.`);
          break;
        }
        revokedRunners[targetId] = { reason, timestampIso: entry.timestampIso, sequence: entry.sequence };
      } else if (entry.action === 'REVOKE_CERTIFICATE') {
        const targetId = entry.payload.targetId;
        const reason = entry.payload.reason;
        if (typeof targetId !== 'string' || targetId.trim().length === 0 || typeof reason !== 'string') {
          errors.push(`Malformed REVOKE_CERTIFICATE payload at sequence ${entry.sequence}.`);
          break;
        }
        revokedCertificates[targetId] = { reason, timestampIso: entry.timestampIso, sequence: entry.sequence };
      }

      headDigest = entry.entryDigest;
      updatedAtIso = entry.timestampIso;
    }

    return {
      ok: errors.length === 0,
      errorCode: errors.length === 0 ? undefined : 'REPLAY_STATE_CORRUPTED',
      errors,
      expectedSnapshot: {
        schemaVersion: 'SECP-ATTEST-STATE-V1',
        storeId: this.storeId,
        environment: this.environment,
        sequence: entries.length,
        headDigest,
        updatedAtIso,
        consumedAttestations,
        consumedSessionKeys,
        revokedRunners,
        revokedCertificates
      }
    };
  }

  private verifyMarkersAgainstSnapshot(snapshot: PersistedReplayStateSnapshot): {
    ok: boolean;
    errorCode?: string;
    errors: string[];
  } {
    const errors: string[] = [];

    const existingConsumedFiles = fs.existsSync(this.consumedDir)
      ? fs.readdirSync(this.consumedDir).filter(f => !f.startsWith('.tmp-'))
      : [];
    const existingSessionFiles = fs.existsSync(this.sessionsDir)
      ? fs.readdirSync(this.sessionsDir).filter(f => !f.startsWith('.tmp-'))
      : [];

    for (const f of existingConsumedFiles) {
      if (!f.endsWith('.json')) {
        errors.push(`Unexpected non-JSON file '${f}' in consumed marker directory.`);
      }
    }
    for (const f of existingSessionFiles) {
      if (!f.endsWith('.json')) {
        errors.push(`Unexpected non-JSON file '${f}' in session marker directory.`);
      }
    }
    if (errors.length > 0) {
      return { ok: false, errorCode: 'REPLAY_STATE_CORRUPTED', errors };
    }

    const expectedConsumedIds = Object.keys(snapshot.consumedAttestations);
    const expectedSessionKeys = Object.keys(snapshot.consumedSessionKeys);
    if (
      existingConsumedFiles.length !== expectedConsumedIds.length ||
      existingSessionFiles.length !== expectedSessionKeys.length
    ) {
      return {
        ok: false,
        errorCode: 'STALE_STATE_ROLLBACK_DETECTED',
        errors: [
          `Consumed marker mismatch (files=${existingConsumedFiles.length}/${existingSessionFiles.length}, expected=${expectedConsumedIds.length}/${expectedSessionKeys.length}).`
        ]
      };
    }

    for (const attId of expectedConsumedIds) {
      const expected = snapshot.consumedAttestations[attId];
      const mPath = this.markerPath(this.consumedDir, attId);
      if (!fs.existsSync(mPath)) {
        return {
          ok: false,
          errorCode: 'STALE_STATE_ROLLBACK_DETECTED',
          errors: [`Missing consumed attestation marker for '${attId}'.`]
        };
      }
      const regCheck = isRegularNonSymlinkFile(mPath);
      if (!regCheck.ok) {
        return {
          ok: false,
          errorCode: 'REPLAY_STATE_CORRUPTED',
          errors: [`Invalid consumed attestation marker for '${attId}': ${regCheck.reason}`]
        };
      }
      try {
        const parsed = JSON.parse(fs.readFileSync(mPath, 'utf8')) as Record<string, unknown>;
        if (
          !parsed ||
          parsed.attestationId !== attId ||
          parsed.sequence !== expected.sequence ||
          parsed.entryDigest !== expected.entryDigest
        ) {
          return {
            ok: false,
            errorCode: 'REPLAY_STATE_CORRUPTED',
            errors: [`Consumed attestation marker content mismatch for '${attId}'.`]
          };
        }
      } catch (err) {
        return {
          ok: false,
          errorCode: 'REPLAY_STATE_CORRUPTED',
          errors: [`Corrupted consumed attestation marker for '${attId}': ${err instanceof Error ? err.message : String(err)}`]
        };
      }
    }

    for (const sessKey of expectedSessionKeys) {
      const expected = snapshot.consumedSessionKeys[sessKey];
      const attRec = snapshot.consumedAttestations[expected.attestationId];
      const sPath = this.markerPath(this.sessionsDir, sessKey);
      if (!fs.existsSync(sPath)) {
        return {
          ok: false,
          errorCode: 'STALE_STATE_ROLLBACK_DETECTED',
          errors: [`Missing consumed session marker for '${sessKey}'.`]
        };
      }
      const regCheck = isRegularNonSymlinkFile(sPath);
      if (!regCheck.ok) {
        return {
          ok: false,
          errorCode: 'REPLAY_STATE_CORRUPTED',
          errors: [`Invalid consumed session marker for '${sessKey}': ${regCheck.reason}`]
        };
      }
      try {
        const parsed = JSON.parse(fs.readFileSync(sPath, 'utf8')) as Record<string, unknown>;
        if (
          !parsed ||
          parsed.sessionKey !== sessKey ||
          parsed.attestationId !== expected.attestationId ||
          parsed.sequence !== expected.sequence ||
          !attRec ||
          parsed.entryDigest !== attRec.entryDigest
        ) {
          return {
            ok: false,
            errorCode: 'REPLAY_STATE_CORRUPTED',
            errors: [`Consumed session marker content mismatch for '${sessKey}'.`]
          };
        }
      } catch (err) {
        return {
          ok: false,
          errorCode: 'REPLAY_STATE_CORRUPTED',
          errors: [`Corrupted consumed session marker for '${sessKey}': ${err instanceof Error ? err.message : String(err)}`]
        };
      }
    }

    return { ok: true, errors: [] };
  }

  private loadAndVerifyAllState(): {
    ok: boolean;
    errorCode?: string;
    errors: string[];
    snapshot: PersistedReplayStateSnapshot;
    ledgerEntries: LedgerEntry[];
    reconstructedSnapshot: PersistedReplayStateSnapshot;
    anchor?: AntiRollbackAnchor;
  } {
    const errors: string[] = [];
    const ledgerEntries: LedgerEntry[] = [];

    const hasState = fs.existsSync(this.statePath);
    const hasLedger = fs.existsSync(this.ledgerPath);
    const hasAnchor = fs.existsSync(this.anchorPath);

    const existingConsumedFiles = fs.existsSync(this.consumedDir)
      ? fs.readdirSync(this.consumedDir).filter(f => !f.startsWith('.tmp-'))
      : [];
    const existingSessionFiles = fs.existsSync(this.sessionsDir)
      ? fs.readdirSync(this.sessionsDir).filter(f => !f.startsWith('.tmp-'))
      : [];

    if (!hasState && !hasLedger && !hasAnchor && existingConsumedFiles.length === 0 && existingSessionFiles.length === 0) {
      const empty = this.emptySnapshot();
      const receiptRead = this.readExternalReceiptFromDisk();
      if (!receiptRead.ok) {
        return {
          ok: false,
          errorCode: 'REPLAY_STATE_CORRUPTED',
          errors: [receiptRead.error ?? 'Corrupted external_checkpoint.json'],
          snapshot: empty,
          reconstructedSnapshot: empty,
          ledgerEntries: []
        };
      }
      if (receiptRead.receipt) {
        return {
          ok: false,
          errorCode: 'EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED',
          errors: ['Orphaned external_checkpoint.json exists while local store files are empty (possible wipe/rollback).'],
          snapshot: empty,
          reconstructedSnapshot: empty,
          ledgerEntries: []
        };
      }
      const extEmptyCheck = this.resolveExternalAuthority();
      if (!extEmptyCheck.ok) {
        return {
          ok: false,
          errorCode: extEmptyCheck.errorCode ?? 'EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE',
          errors: [extEmptyCheck.reason ?? 'External monotonic trust authority unavailable or non-canonical.'],
          snapshot: empty,
          reconstructedSnapshot: empty,
          ledgerEntries: []
        };
      }
      if (extEmptyCheck.authority) {
        const extVerify = extEmptyCheck.authority.verifyStateAgainstHighWater({
          schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
          storeId: this.storeId,
          environment: this.environment,
          localSequence: 0,
          localLedgerHeadDigest: empty.headDigest,
          localStateSnapshotDigest: this.computeStateSnapshotDigest(empty),
          localRevocationStateDigest: this.computeRevocationStateDigest(empty),
          localReceipt: undefined,
          evaluationTimeMs: this.evaluationTimeMs
        });
        if (!extVerify.ok) {
          return {
            ok: false,
            errorCode: extVerify.rollbackDetected
              ? 'EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED'
              : extVerify.decisionCode === 'UNAVAILABLE_EXTERNAL_AUTHORITY'
                ? 'EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE'
                : extVerify.decisionCode,
            errors: [extVerify.reason],
            snapshot: empty,
            reconstructedSnapshot: empty,
            ledgerEntries: []
          };
        }
      }
      return {
        ok: true,
        errors: [],
        snapshot: empty,
        reconstructedSnapshot: empty,
        ledgerEntries: []
      };
    }

    // 1. Parse and verify ledger.ndjson SHA-256 chain (including symlink & truncation check)
    if (hasLedger) {
      const ledgerReg = isRegularNonSymlinkFile(this.ledgerPath);
      if (!ledgerReg.ok) {
        errors.push(`Invalid ledger.ndjson: ${ledgerReg.reason}`);
      } else {
        try {
          const rawLedger = fs.readFileSync(this.ledgerPath, 'utf8');
          if (rawLedger.length > 0 && !rawLedger.endsWith('\n')) {
            errors.push('Truncated or incomplete trailing record detected in ledger.ndjson (missing newline terminator).');
          } else {
            const rawLines = rawLedger.split('\n');
            // Drop the single trailing empty string caused by the final '\n'
            const lines = rawLines.length > 0 && rawLines[rawLines.length - 1] === '' ? rawLines.slice(0, -1) : rawLines;
            let expectedPrev = GENESIS_DIGEST;
            let expectedSeq = 1;
            for (const line of lines) {
              if (line.trim().length === 0) {
                errors.push(`Unexpected blank line inside ledger.ndjson at sequence ${expectedSeq}.`);
                break;
              }
              const entry = JSON.parse(line) as LedgerEntry;
              if (
                !entry ||
                entry.schemaVersion !== 'SECP-ATTEST-STATE-V1' ||
                entry.sequence !== expectedSeq ||
                entry.previousDigest !== expectedPrev ||
                !SHA256_REGEX.test(entry.entryDigest || '')
              ) {
                errors.push(`Ledger chain sequence or previousDigest mismatch at line ${expectedSeq}.`);
                break;
              }
              const recomputed = sha256Hex(
                canonicalStringify({
                  schemaVersion: entry.schemaVersion,
                  sequence: entry.sequence,
                  action: entry.action,
                  timestampIso: entry.timestampIso,
                  callerScope: entry.callerScope,
                  payload: entry.payload,
                  previousDigest: entry.previousDigest
                })
              );
              if (recomputed !== entry.entryDigest) {
                errors.push(`Ledger entry digest mismatch at sequence ${entry.sequence}.`);
                break;
              }
              ledgerEntries.push(entry);
              expectedPrev = entry.entryDigest;
              expectedSeq++;
            }
          }
        } catch (err) {
          errors.push(`Corrupted ledger.ndjson: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } else if (hasState || hasAnchor || existingConsumedFiles.length > 0 || existingSessionFiles.length > 0) {
      errors.push('Missing ledger.ndjson while state, anchor, or marker files exist (possible tampering/rollback).');
    }

    const recon = this.reconstructStateFromLedger(ledgerEntries);
    if (!recon.ok) {
      errors.push(...recon.errors);
    }
    const reconstructedSnapshot = recon.expectedSnapshot;
    const ledgerSeq = ledgerEntries.length;
    const ledgerHead = reconstructedSnapshot.headDigest;

    // 2. Parse & verify state.json
    let snapshot: PersistedReplayStateSnapshot = this.emptySnapshot();
    if (hasState) {
      const stateReg = isRegularNonSymlinkFile(this.statePath);
      if (!stateReg.ok) {
        errors.push(`Invalid state.json: ${stateReg.reason}`);
      } else {
        try {
          const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as PersistedReplayStateSnapshot;
          if (
            !parsed ||
            parsed.schemaVersion !== 'SECP-ATTEST-STATE-V1' ||
            parsed.storeId !== this.storeId ||
            parsed.environment !== this.environment ||
            typeof parsed.sequence !== 'number' ||
            !Number.isInteger(parsed.sequence) ||
            parsed.sequence < 0 ||
            !SHA256_REGEX.test(parsed.headDigest || '') ||
            !parsed.consumedAttestations || typeof parsed.consumedAttestations !== 'object' || Array.isArray(parsed.consumedAttestations) ||
            !parsed.consumedSessionKeys || typeof parsed.consumedSessionKeys !== 'object' || Array.isArray(parsed.consumedSessionKeys) ||
            !parsed.revokedRunners || typeof parsed.revokedRunners !== 'object' || Array.isArray(parsed.revokedRunners) ||
            !parsed.revokedCertificates || typeof parsed.revokedCertificates !== 'object' || Array.isArray(parsed.revokedCertificates)
          ) {
            errors.push('state.json failed schema, storeId, or environment validation.');
          } else {
            snapshot = parsed;
          }
        } catch (err) {
          errors.push(`Corrupted state.json: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } else if (ledgerSeq > 0 || hasAnchor || existingConsumedFiles.length > 0 || existingSessionFiles.length > 0) {
      errors.push('Missing state.json while ledger/anchor/markers exist.');
    }

    // 3. Parse & verify anti-rollback anchor.json
    let anchor: AntiRollbackAnchor | undefined;
    if (hasAnchor) {
      const anchorReg = isRegularNonSymlinkFile(this.anchorPath);
      if (!anchorReg.ok) {
        errors.push(`Invalid anchor.json: ${anchorReg.reason}`);
      } else {
        try {
          const parsedAnchor = JSON.parse(fs.readFileSync(this.anchorPath, 'utf8')) as AntiRollbackAnchor;
          const recomputedAnchor = this.computeAnchorDigest({
            schemaVersion: parsedAnchor.schemaVersion,
            storeId: parsedAnchor.storeId,
            highWaterSequence: parsedAnchor.highWaterSequence,
            headDigest: parsedAnchor.headDigest,
            consumedCount: parsedAnchor.consumedCount,
            updatedAtIso: parsedAnchor.updatedAtIso
          });
          if (
            parsedAnchor.schemaVersion !== 'SECP-ATTEST-ANCHOR-V1' ||
            parsedAnchor.storeId !== this.storeId ||
            typeof parsedAnchor.highWaterSequence !== 'number' ||
            !Number.isInteger(parsedAnchor.highWaterSequence) ||
            parsedAnchor.highWaterSequence < 0 ||
            typeof parsedAnchor.consumedCount !== 'number' ||
            !Number.isInteger(parsedAnchor.consumedCount) ||
            parsedAnchor.consumedCount < 0 ||
            !SHA256_REGEX.test(parsedAnchor.headDigest || '') ||
            recomputedAnchor !== parsedAnchor.anchorDigest
          ) {
            errors.push('Anti-rollback anchor.json digest or schema verification failed.');
          } else {
            anchor = parsedAnchor;
          }
        } catch (err) {
          errors.push(`Corrupted anchor.json: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } else if (ledgerSeq > 0 || hasState || existingConsumedFiles.length > 0 || existingSessionFiles.length > 0) {
      errors.push('Missing anti-rollback anchor.json while replay state exists.');
    }

    if (errors.length > 0) {
      return { ok: false, errorCode: 'REPLAY_STATE_CORRUPTED', errors, snapshot, reconstructedSnapshot, ledgerEntries, anchor };
    }

    // 4. Cross-check anti-rollback invariants between state, ledger, and anchor
    if (snapshot.sequence < ledgerSeq || (anchor && snapshot.sequence < anchor.highWaterSequence)) {
      errors.push(
        `Stale state.json rollback detected (state.sequence=${snapshot.sequence}, ledgerSeq=${ledgerSeq}, anchorSeq=${anchor?.highWaterSequence ?? 0}).`
      );
      return { ok: false, errorCode: 'STALE_STATE_ROLLBACK_DETECTED', errors, snapshot, reconstructedSnapshot, ledgerEntries, anchor };
    }
    if (anchor && ledgerSeq < anchor.highWaterSequence) {
      errors.push(
        `Ledger truncation/rollback detected (ledgerSeq=${ledgerSeq}, anchor.highWaterSequence=${anchor.highWaterSequence}).`
      );
      return { ok: false, errorCode: 'STALE_STATE_ROLLBACK_DETECTED', errors, snapshot, reconstructedSnapshot, ledgerEntries, anchor };
    }
    if (snapshot.sequence !== ledgerSeq || snapshot.headDigest !== ledgerHead) {
      errors.push(
        `State/ledger divergence detected (state=${snapshot.sequence}:${snapshot.headDigest}, ledger=${ledgerSeq}:${ledgerHead}).`
      );
      return { ok: false, errorCode: 'STALE_STATE_ROLLBACK_DETECTED', errors, snapshot, reconstructedSnapshot, ledgerEntries, anchor };
    }
    if (
      anchor &&
      (anchor.highWaterSequence !== snapshot.sequence ||
        anchor.headDigest !== snapshot.headDigest ||
        anchor.consumedCount !== Object.keys(reconstructedSnapshot.consumedAttestations).length)
    ) {
      errors.push(
        `Anchor/state divergence detected (anchor=${anchor.highWaterSequence}:${anchor.headDigest}:c=${anchor.consumedCount}, state=${snapshot.sequence}:${snapshot.headDigest}:c=${Object.keys(reconstructedSnapshot.consumedAttestations).length}).`
      );
      return { ok: false, errorCode: 'STALE_STATE_ROLLBACK_DETECTED', errors, snapshot, reconstructedSnapshot, ledgerEntries, anchor };
    }

    // 5. FULL canonical content equality check: state.json MUST match ledger replay bit-for-bit!
    if (canonicalStringify(snapshot) !== canonicalStringify(reconstructedSnapshot)) {
      errors.push(
        'Canonical snapshot/ledger divergence detected: state.json content does not match authoritative ledger.ndjson replay (possible revocation/consumption stripping).'
      );
      return { ok: false, errorCode: 'REPLAY_STATE_CORRUPTED', errors, snapshot, reconstructedSnapshot, ledgerEntries, anchor };
    }

    // 6. Full marker file existence, JSON schema, symlink, sequence, and entryDigest validation
    const markerCheck = this.verifyMarkersAgainstSnapshot(reconstructedSnapshot);
    if (!markerCheck.ok) {
      return {
        ok: false,
        errorCode: markerCheck.errorCode,
        errors: markerCheck.errors,
        snapshot,
        reconstructedSnapshot,
        ledgerEntries,
        anchor
      };
    }

    // 7. External monotonic trust authority verification (blocks coherent full rewrites & volume rollbacks!)
    const extCheck = this.resolveExternalAuthority();
    if (!extCheck.ok) {
      return {
        ok: false,
        errorCode: extCheck.errorCode ?? 'EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE',
        errors: [extCheck.reason ?? 'External monotonic trust authority unavailable or non-canonical.'],
        snapshot,
        reconstructedSnapshot,
        ledgerEntries,
        anchor
      };
    }
    if (extCheck.authority) {
      const receiptRead = this.readExternalReceiptFromDisk();
      if (!receiptRead.ok) {
        return {
          ok: false,
          errorCode: 'REPLAY_STATE_CORRUPTED',
          errors: [receiptRead.error ?? 'Corrupted external_checkpoint.json'],
          snapshot,
          reconstructedSnapshot,
          ledgerEntries,
          anchor
        };
      }
      const extVerify = extCheck.authority.verifyStateAgainstHighWater({
        schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
        storeId: this.storeId,
        environment: this.environment,
        localSequence: snapshot.sequence,
        localLedgerHeadDigest: snapshot.headDigest,
        localStateSnapshotDigest: this.computeStateSnapshotDigest(snapshot),
        localRevocationStateDigest: this.computeRevocationStateDigest(snapshot),
        localReceipt: receiptRead.receipt,
        evaluationTimeMs: this.evaluationTimeMs
      });
      if (!extVerify.ok) {
        return {
          ok: false,
          errorCode: extVerify.rollbackDetected
            ? 'EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED'
            : extVerify.decisionCode === 'UNAVAILABLE_EXTERNAL_AUTHORITY'
              ? 'EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE'
              : extVerify.decisionCode,
          errors: [extVerify.reason],
          snapshot,
          reconstructedSnapshot,
          ledgerEntries,
          anchor
        };
      }
    }

    return { ok: true, errors: [], snapshot, reconstructedSnapshot, ledgerEntries, anchor };
  }

  private writeFileSyncedTemp(targetTmp: string, content: string): void {
    const fd = fs.openSync(targetTmp, 'wx');
    try {
      fs.writeFileSync(fd, content, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }

  private findStagingTempFiles(): string[] {
    const temps: string[] = [];
    for (const dir of [this.storageDir, this.consumedDir, this.sessionsDir]) {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        if (f.startsWith('.tmp-')) {
          temps.push(path.join(dir, f));
        }
      }
    }
    return temps;
  }

  /**
   * Explicit crash recovery routine:
   * - Reclaims provably dead-PID commit lockfiles (never steals live-PID or malformed locks).
   * - Removes uncommitted `.tmp-*` staging artifacts without committing partial work.
   * - Strictly FAILS CLOSED on corrupted ledger, truncated ledger, tampered state.json content,
   *   missing/corrupted markers, or any anchor rollback (anchor.highWaterSequence > ledgerSeq).
   * - Only rolls state.json / anchor.json FORWARD if the committed ledger.ndjson is intact,
   *   every marker matches the ledger, and state/anchor merely lagged behind after a crash.
   *   Never un-consumes attestations or drops revocations.
   */
  public recover(): ExternalAttestationRecoveryReport {
    const op = this.checkOperational();
    if (!op.ok) {
      return {
        ok: false,
        recovered: false,
        recoveryAction: 'UNAVAILABLE',
        sequence: 0,
        headDigest: GENESIS_DIGEST,
        cleanedArtifacts: [],
        staleLocksReclaimed: 0,
        errors: [op.reason ?? 'Store unavailable'],
        errorCode: op.errorCode
      };
    }

    let staleLocksReclaimed = 0;
    if (fs.existsSync(this.lockPath)) {
      if (this.tryReclaimDeadPidLock()) {
        staleLocksReclaimed = 1;
      } else {
        return {
          ok: false,
          recovered: false,
          recoveryAction: 'REJECTED_CORRUPTED_OR_ROLLED_BACK',
          sequence: 0,
          headDigest: GENESIS_DIGEST,
          cleanedArtifacts: [],
          staleLocksReclaimed: 0,
          errors: ['Active or unverified commit lock exists; refusing unsafe lock reclamation.'],
          errorCode: 'REPLAY_STATE_PERSISTENCE_FAILED'
        };
      }
    }

    if (!this.acquireLock(2_000, false)) {
      return {
        ok: false,
        recovered: false,
        recoveryAction: 'REJECTED_CORRUPTED_OR_ROLLED_BACK',
        sequence: 0,
        headDigest: GENESIS_DIGEST,
        cleanedArtifacts: [],
        staleLocksReclaimed,
        errors: ['Could not acquire commit lock during recovery.'],
        errorCode: 'REPLAY_STATE_PERSISTENCE_FAILED'
      };
    }

    const cleanedArtifacts: string[] = [];
    try {
      for (const tmp of this.findStagingTempFiles()) {
        try {
          fs.unlinkSync(tmp);
          cleanedArtifacts.push(path.basename(tmp));
        } catch {
          // ignore if unremovable; integrity check will catch if critical
        }
      }

      const loaded = this.loadAndVerifyAllState();
      if (loaded.ok) {
        return {
          ok: true,
          recovered: true,
          recoveryAction: cleanedArtifacts.length > 0 || staleLocksReclaimed > 0
            ? 'CLEANED_UNCOMMITTED_ARTIFACTS'
            : 'NO_ACTION_CLEAN',
          sequence: loaded.snapshot.sequence,
          headDigest: loaded.snapshot.headDigest,
          cleanedArtifacts,
          staleLocksReclaimed,
          errors: []
        };
      }

      // Narrow, strictly monotonic roll-forward check:
      // Allowed ONLY if ledger.ndjson parsed cleanly with zero errors, marker files match
      // the reconstructed ledger completely, and no file says sequence > ledgerSeq (no rollback).
      const hasLedger = fs.existsSync(this.ledgerPath);
      if (!hasLedger) {
        return {
          ok: false,
          recovered: false,
          recoveryAction: 'REJECTED_CORRUPTED_OR_ROLLED_BACK',
          sequence: 0,
          headDigest: GENESIS_DIGEST,
          cleanedArtifacts,
          staleLocksReclaimed,
          errors: loaded.errors,
          errorCode: loaded.errorCode
        };
      }

      const ledgerEntries: LedgerEntry[] = [];
      const ledgerReg = isRegularNonSymlinkFile(this.ledgerPath);
      if (!ledgerReg.ok) {
        return {
          ok: false,
          recovered: false,
          recoveryAction: 'REJECTED_CORRUPTED_OR_ROLLED_BACK',
          sequence: 0,
          headDigest: GENESIS_DIGEST,
          cleanedArtifacts,
          staleLocksReclaimed,
          errors: loaded.errors,
          errorCode: 'REPLAY_STATE_CORRUPTED'
        };
      }
      const rawLedger = fs.readFileSync(this.ledgerPath, 'utf8');
      if (rawLedger.length > 0 && !rawLedger.endsWith('\n')) {
        return {
          ok: false,
          recovered: false,
          recoveryAction: 'REJECTED_CORRUPTED_OR_ROLLED_BACK',
          sequence: 0,
          headDigest: GENESIS_DIGEST,
          cleanedArtifacts,
          staleLocksReclaimed,
          errors: loaded.errors,
          errorCode: 'REPLAY_STATE_CORRUPTED'
        };
      }
      const rawLines = rawLedger.split('\n');
      const lines = rawLines.length > 0 && rawLines[rawLines.length - 1] === '' ? rawLines.slice(0, -1) : rawLines;
      let expectedPrev = GENESIS_DIGEST;
      let expectedSeq = 1;
      for (const line of lines) {
        const entry = JSON.parse(line) as LedgerEntry;
        if (
          !entry ||
          entry.schemaVersion !== 'SECP-ATTEST-STATE-V1' ||
          entry.sequence !== expectedSeq ||
          entry.previousDigest !== expectedPrev ||
          !SHA256_REGEX.test(entry.entryDigest || '')
        ) {
          return {
            ok: false,
            recovered: false,
            recoveryAction: 'REJECTED_CORRUPTED_OR_ROLLED_BACK',
            sequence: 0,
            headDigest: GENESIS_DIGEST,
            cleanedArtifacts,
            staleLocksReclaimed,
            errors: loaded.errors,
            errorCode: 'REPLAY_STATE_CORRUPTED'
          };
        }
        const recomputed = sha256Hex(
          canonicalStringify({
            schemaVersion: entry.schemaVersion,
            sequence: entry.sequence,
            action: entry.action,
            timestampIso: entry.timestampIso,
            callerScope: entry.callerScope,
            payload: entry.payload,
            previousDigest: entry.previousDigest
          })
        );
        if (recomputed !== entry.entryDigest) {
          return {
            ok: false,
            recovered: false,
            recoveryAction: 'REJECTED_CORRUPTED_OR_ROLLED_BACK',
            sequence: 0,
            headDigest: GENESIS_DIGEST,
            cleanedArtifacts,
            staleLocksReclaimed,
            errors: loaded.errors,
            errorCode: 'REPLAY_STATE_CORRUPTED'
          };
        }
        ledgerEntries.push(entry);
        expectedPrev = entry.entryDigest;
        expectedSeq++;
      }

      const recon = this.reconstructStateFromLedger(ledgerEntries);
      if (!recon.ok) {
        return {
          ok: false,
          recovered: false,
          recoveryAction: 'REJECTED_CORRUPTED_OR_ROLLED_BACK',
          sequence: 0,
          headDigest: GENESIS_DIGEST,
          cleanedArtifacts,
          staleLocksReclaimed,
          errors: recon.errors,
          errorCode: 'REPLAY_STATE_CORRUPTED'
        };
      }
      const targetSnap = recon.expectedSnapshot;
      const anchorHighWater = loaded.anchor?.highWaterSequence ?? 0;
      const stateSeq = loaded.snapshot.sequence;

      // Refuse roll-forward if anchor is ahead of ledger (ledger was rolled back/truncated)
      // or if state/anchor was tampered at the SAME sequence (content stripping, not a crash lag).
      const anchorLagOnly =
        fs.existsSync(this.anchorPath) &&
        loaded.anchor !== undefined &&
        loaded.anchor.highWaterSequence < targetSnap.sequence &&
        stateSeq === targetSnap.sequence &&
        canonicalStringify(loaded.snapshot) === canonicalStringify(targetSnap);

      const stateLagBehindLedgerOnly =
        loaded.anchor !== undefined &&
        loaded.anchor.highWaterSequence === targetSnap.sequence &&
        loaded.anchor.headDigest === targetSnap.headDigest &&
        stateSeq < targetSnap.sequence;

      const markerOk = this.verifyMarkersAgainstSnapshot(targetSnap).ok;

      if (!markerOk || anchorHighWater > targetSnap.sequence || (!anchorLagOnly && !stateLagBehindLedgerOnly)) {
        return {
          ok: false,
          recovered: false,
          recoveryAction: 'REJECTED_CORRUPTED_OR_ROLLED_BACK',
          sequence: targetSnap.sequence,
          headDigest: targetSnap.headDigest,
          cleanedArtifacts,
          staleLocksReclaimed,
          errors: loaded.errors,
          errorCode: loaded.errorCode ?? 'REPLAY_STATE_CORRUPTED'
        };
      }

      const nonce = `${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
      if (stateLagBehindLedgerOnly) {
        const tmpState = path.join(this.storageDir, `.tmp-state-${nonce}.json`);
        this.writeFileSyncedTemp(tmpState, JSON.stringify(targetSnap, null, 2));
        fs.renameSync(tmpState, this.statePath);
        fsyncDirSafe(this.storageDir);
      }
      if (anchorLagOnly) {
        const anchorCore = {
          schemaVersion: 'SECP-ATTEST-ANCHOR-V1' as const,
          storeId: this.storeId,
          highWaterSequence: targetSnap.sequence,
          headDigest: targetSnap.headDigest,
          consumedCount: Object.keys(targetSnap.consumedAttestations).length,
          updatedAtIso: targetSnap.updatedAtIso
        };
        const nextAnchor: AntiRollbackAnchor = {
          ...anchorCore,
          anchorDigest: this.computeAnchorDigest(anchorCore)
        };
        const tmpAnchor = path.join(this.storageDir, `.tmp-anchor-${nonce}.json`);
        this.writeFileSyncedTemp(tmpAnchor, JSON.stringify(nextAnchor, null, 2));
        fs.renameSync(tmpAnchor, this.anchorPath);
        fsyncDirSafe(this.storageDir);
      }

      const recheck = this.loadAndVerifyAllState();
      if (!recheck.ok) {
        return {
          ok: false,
          recovered: false,
          recoveryAction: 'REJECTED_CORRUPTED_OR_ROLLED_BACK',
          sequence: recheck.snapshot.sequence,
          headDigest: recheck.snapshot.headDigest,
          cleanedArtifacts,
          staleLocksReclaimed,
          errors: recheck.errors,
          errorCode: recheck.errorCode
        };
      }

      return {
        ok: true,
        recovered: true,
        recoveryAction: 'ROLLED_FORWARD_FROM_COMMITTED_LEDGER',
        sequence: recheck.snapshot.sequence,
        headDigest: recheck.snapshot.headDigest,
        cleanedArtifacts,
        staleLocksReclaimed,
        errors: []
      };
    } catch (err) {
      return {
        ok: false,
        recovered: false,
        recoveryAction: 'REJECTED_CORRUPTED_OR_ROLLED_BACK',
        sequence: 0,
        headDigest: GENESIS_DIGEST,
        cleanedArtifacts,
        staleLocksReclaimed,
        errors: [err instanceof Error ? err.message : String(err)],
        errorCode: 'REPLAY_STATE_CORRUPTED'
      };
    } finally {
      this.releaseLock();
    }
  }

  public verifyIntegrity(): {
    readonly ok: boolean;
    readonly valid: boolean;
    readonly sequence: number;
    readonly headDigest: string;
    readonly errors: readonly string[];
    readonly errorCode?: string;
  } {
    const op = this.checkOperational();
    if (!op.ok) {
      return {
        ok: false,
        valid: false,
        sequence: 0,
        headDigest: GENESIS_DIGEST,
        errors: [op.reason ?? 'Store unavailable'],
        errorCode: op.errorCode
      };
    }
    const loaded = this.loadAndVerifyAllState();
    return {
      ok: loaded.ok,
      valid: loaded.ok,
      sequence: loaded.snapshot.sequence,
      headDigest: loaded.snapshot.headDigest,
      errors: loaded.errors,
      errorCode: loaded.errorCode
    };
  }

  public isRunnerRevoked(runnerId: string): {
    readonly ok: boolean;
    readonly revoked: boolean;
    readonly reason?: string;
    readonly errorCode?: string;
  } {
    const op = this.checkOperational();
    if (!op.ok) {
      return { ok: false, revoked: false, reason: op.reason, errorCode: op.errorCode };
    }
    const loaded = this.loadAndVerifyAllState();
    if (!loaded.ok) {
      return {
        ok: false,
        revoked: false,
        reason: loaded.errors.join('; '),
        errorCode: loaded.errorCode ?? 'REPLAY_STATE_CORRUPTED'
      };
    }
    const rec = loaded.snapshot.revokedRunners[runnerId];
    if (rec) {
      return { ok: true, revoked: true, reason: rec.reason };
    }
    return { ok: true, revoked: false };
  }

  public isCertificateRevoked(certId: string): {
    readonly ok: boolean;
    readonly revoked: boolean;
    readonly reason?: string;
    readonly errorCode?: string;
  } {
    const op = this.checkOperational();
    if (!op.ok) {
      return { ok: false, revoked: false, reason: op.reason, errorCode: op.errorCode };
    }
    const loaded = this.loadAndVerifyAllState();
    if (!loaded.ok) {
      return {
        ok: false,
        revoked: false,
        reason: loaded.errors.join('; '),
        errorCode: loaded.errorCode ?? 'REPLAY_STATE_CORRUPTED'
      };
    }
    const rec = loaded.snapshot.revokedCertificates[certId];
    if (rec) {
      return { ok: true, revoked: true, reason: rec.reason };
    }
    return { ok: true, revoked: false };
  }

  public consumeAttestationAtomically(input: ExternalAttestationConsumeInput): {
    readonly ok: boolean;
    readonly consumed: boolean;
    readonly duplicate?: boolean;
    readonly errorCode?: string;
    readonly reason?: string;
    readonly sequence?: number;
    readonly recordDigest?: string;
  } {
    const op = this.checkOperational(input.callerScope);
    if (!op.ok) {
      return { ok: false, consumed: false, errorCode: op.errorCode, reason: op.reason };
    }
    if (input.callerScope !== input.authorityEnvironment) {
      return {
        ok: false,
        consumed: false,
        errorCode: 'TEST_ONLY_CANNOT_MUTATE_PRODUCTION_STATE',
        reason: `Scope mismatch: callerScope=${input.callerScope}, authorityEnvironment=${input.authorityEnvironment}.`
      };
    }
    if (input.runnerIsProductionAuthoritative && this.environment !== 'PRODUCTION') {
      return {
        ok: false,
        consumed: false,
        errorCode: 'TEST_ONLY_CANNOT_AUTHORIZE_PRODUCTION',
        reason: 'TEST_ONLY replay store cannot authorize PRODUCTION_TRUSTED execution.'
      };
    }

    if (!this.acquireLock()) {
      return {
        ok: false,
        consumed: false,
        errorCode: 'REPLAY_STATE_PERSISTENCE_FAILED',
        reason: 'Could not acquire cross-process commit lock on attestation state store.'
      };
    }

    const nonce = `${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    const attMarkerPath = this.markerPath(this.consumedDir, input.attestationId);
    const sessMarkerPath = this.markerPath(this.sessionsDir, input.sessionKey);
    const tmpStatePath = path.join(this.storageDir, `.tmp-state-${nonce}.json`);
    const tmpAnchorPath = path.join(this.storageDir, `.tmp-anchor-${nonce}.json`);

    let createdAttMarker = false;
    let createdSessMarker = false;
    let appendedLedger = false;
    let prevLedgerSize = 0;
    let replacedState = false;
    let hadPrevState = false;
    let prevStateContent: string | undefined;
    let replacedAnchor = false;
    let hadPrevAnchor = false;
    let prevAnchorContent: string | undefined;
    let externalErrorCodeOverride: string | undefined;
    const tmpReceiptPath = path.join(this.storageDir, `.tmp-extcp-${nonce}.json`);

    try {
      const loaded = this.loadAndVerifyAllState();
      if (!loaded.ok) {
        return {
          ok: false,
          consumed: false,
          errorCode: loaded.errorCode ?? 'REPLAY_STATE_CORRUPTED',
          reason: loaded.errors.join('; ')
        };
      }

      const snap = loaded.snapshot;
      if (snap.revokedRunners[input.runnerId]) {
        return {
          ok: false,
          consumed: false,
          errorCode: 'EXTERNAL_RUNNER_REVOKED',
          reason: `External runner '${input.runnerId}' is durably REVOKED: ${snap.revokedRunners[input.runnerId].reason}`
        };
      }

      if (
        snap.consumedAttestations[input.attestationId] ||
        snap.consumedSessionKeys[input.sessionKey] ||
        fs.existsSync(attMarkerPath) ||
        fs.existsSync(sessMarkerPath)
      ) {
        return {
          ok: false,
          consumed: false,
          duplicate: true,
          errorCode: 'ATTESTATION_REPLAY_DETECTED',
          reason: `Durable replay detected for attestationId='${input.attestationId}' or sessionKey='${input.sessionKey}'.`
        };
      }

      if (this.failOnStep === 'BEFORE_MARKERS') {
        throw new Error('INJECTED_PERSISTENCE_FAILURE: BEFORE_MARKERS');
      }

      const nowIso = new Date().toISOString();
      const nextSeq = snap.sequence + 1;
      const entryCore = {
        schemaVersion: 'SECP-ATTEST-STATE-V1' as const,
        sequence: nextSeq,
        action: 'CONSUME_ATTESTATION' as const,
        timestampIso: nowIso,
        callerScope: input.callerScope,
        payload: {
          attestationId: input.attestationId,
          sessionKey: input.sessionKey,
          runnerId: input.runnerId,
          producerId: input.producerId,
          executedPackageHash: input.executedPackageHash,
          canonicalPayloadDigestSha256: input.canonicalPayloadDigestSha256,
          executedAtMs: input.executedAtMs,
          ...(input.expiresAtMs !== undefined ? { expiresAtMs: input.expiresAtMs } : {})
        },
        previousDigest: snap.headDigest
      };
      const entryDigest = sha256Hex(canonicalStringify(entryCore));
      const fullEntry: LedgerEntry = { ...entryCore, entryDigest };

      // 1. Exclusive atomic wx marker creation
      const attFd = fs.openSync(attMarkerPath, 'wx');
      try {
        fs.writeFileSync(
          attFd,
          JSON.stringify({ attestationId: input.attestationId, sequence: nextSeq, entryDigest, consumedAtIso: nowIso }),
          'utf8'
        );
        fs.fsyncSync(attFd);
        createdAttMarker = true;
      } finally {
        fs.closeSync(attFd);
      }

      if (this.failOnStep === 'AFTER_ATT_MARKER') {
        throw new Error('INJECTED_PERSISTENCE_FAILURE: AFTER_ATT_MARKER');
      }

      const sessFd = fs.openSync(sessMarkerPath, 'wx');
      try {
        fs.writeFileSync(
          sessFd,
          JSON.stringify({ sessionKey: input.sessionKey, attestationId: input.attestationId, sequence: nextSeq, entryDigest }),
          'utf8'
        );
        fs.fsyncSync(sessFd);
        createdSessMarker = true;
      } finally {
        fs.closeSync(sessFd);
      }

      if (this.failOnStep === 'BEFORE_LEDGER') {
        throw new Error('INJECTED_PERSISTENCE_FAILURE: BEFORE_LEDGER');
      }

      prevLedgerSize = fs.existsSync(this.ledgerPath) ? fs.statSync(this.ledgerPath).size : 0;
      const ledgerFd = fs.openSync(this.ledgerPath, 'a');
      try {
        fs.writeFileSync(ledgerFd, JSON.stringify(fullEntry) + '\n', 'utf8');
        fs.fsyncSync(ledgerFd);
        appendedLedger = true;
      } finally {
        fs.closeSync(ledgerFd);
      }

      const nextConsumedAtts = {
        ...snap.consumedAttestations,
        [input.attestationId]: {
          attestationId: input.attestationId,
          sessionKey: input.sessionKey,
          runnerId: input.runnerId,
          canonicalPayloadDigestSha256: input.canonicalPayloadDigestSha256,
          sequence: nextSeq,
          entryDigest
        }
      };
      const nextConsumedSess = {
        ...snap.consumedSessionKeys,
        [input.sessionKey]: {
          attestationId: input.attestationId,
          sequence: nextSeq
        }
      };
      const nextSnapshot: PersistedReplayStateSnapshot = {
        ...snap,
        sequence: nextSeq,
        headDigest: entryDigest,
        updatedAtIso: nowIso,
        consumedAttestations: nextConsumedAtts,
        consumedSessionKeys: nextConsumedSess
      };

      const anchorCore = {
        schemaVersion: 'SECP-ATTEST-ANCHOR-V1' as const,
        storeId: this.storeId,
        highWaterSequence: nextSeq,
        headDigest: entryDigest,
        consumedCount: Object.keys(nextConsumedAtts).length,
        updatedAtIso: nowIso
      };
      const nextAnchor: AntiRollbackAnchor = {
        ...anchorCore,
        anchorDigest: this.computeAnchorDigest(anchorCore)
      };

      this.writeFileSyncedTemp(tmpStatePath, JSON.stringify(nextSnapshot, null, 2));
      this.writeFileSyncedTemp(tmpAnchorPath, JSON.stringify(nextAnchor, null, 2));

      if (this.failOnStep === 'BEFORE_STATE_RENAME') {
        throw new Error('INJECTED_PERSISTENCE_FAILURE: BEFORE_STATE_RENAME');
      }

      hadPrevState = fs.existsSync(this.statePath);
      if (hadPrevState) {
        prevStateContent = fs.readFileSync(this.statePath, 'utf8');
      }
      fs.renameSync(tmpStatePath, this.statePath);
      replacedState = true;
      fsyncDirSafe(this.storageDir);

      if (this.failOnStep === 'BEFORE_ANCHOR_RENAME') {
        throw new Error('INJECTED_PERSISTENCE_FAILURE: BEFORE_ANCHOR_RENAME');
      }
      hadPrevAnchor = fs.existsSync(this.anchorPath);
      if (hadPrevAnchor) {
        prevAnchorContent = fs.readFileSync(this.anchorPath, 'utf8');
      }
      fs.renameSync(tmpAnchorPath, this.anchorPath);
      replacedAnchor = true;
      fsyncDirSafe(this.storageDir);

      // Commit to canonical external monotonic trust authority if attached.
      // If external commit fails/rejects, cleanly roll back local uncommitted files!
      const extAuth = this.resolveExternalAuthority();
      if (!extAuth.ok) {
        externalErrorCodeOverride = extAuth.errorCode ?? 'EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE';
        throw new Error(extAuth.reason ?? 'External monotonic authority unavailable.');
      }
      if (extAuth.authority) {
        const extRes = extAuth.authority.commitCheckpoint({
          schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
          requestId: `REQ-${this.storeId}-${nextSeq}-${nonce}`,
          storeId: this.storeId,
          environment: this.environment,
          callerScope: input.callerScope,
          monotonicSequence: nextSeq,
          ledgerHeadDigest: entryDigest,
          stateSnapshotDigest: this.computeStateSnapshotDigest(nextSnapshot),
          revocationStateDigest: this.computeRevocationStateDigest(nextSnapshot),
          consumedAttestationId: input.attestationId,
          consumedSessionKey: input.sessionKey,
          requestedAtIso: nowIso,
          evaluationTimeMs: this.evaluationTimeMs
        });
        if (!extRes.ok || !extRes.receipt) {
          externalErrorCodeOverride = extRes.decisionCode === 'UNAVAILABLE_EXTERNAL_AUTHORITY'
            ? 'EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE'
            : extRes.rollbackDetected
              ? 'EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED'
              : extRes.decisionCode;
          throw new Error(extRes.reason || `External monotonic commit rejected: ${extRes.decisionCode}`);
        }
        this.writeFileSyncedTemp(tmpReceiptPath, JSON.stringify(extRes.receipt, null, 2));
        if (this.failOnStep === 'BEFORE_EXTERNAL_RECEIPT_RENAME') {
          // Simulates crash AFTER remote authority committed but BEFORE local receipt was saved:
          // Do NOT roll back local ledger/state here to demonstrate remote high-water catches lag on next read.
          try { if (fs.existsSync(tmpReceiptPath)) fs.unlinkSync(tmpReceiptPath); } catch { /* ignore */ }
          return {
            ok: false,
            consumed: false,
            errorCode: 'REPLAY_STATE_PERSISTENCE_FAILED',
            reason: 'INJECTED_PERSISTENCE_FAILURE: BEFORE_EXTERNAL_RECEIPT_RENAME (external high-water already advanced)'
          };
        }
        fs.renameSync(tmpReceiptPath, this.externalCheckpointPath);
        fsyncDirSafe(this.storageDir);
      }

      return {
        ok: true,
        consumed: true,
        sequence: nextSeq,
        recordDigest: entryDigest
      };
    } catch (err) {
      // Roll back uncommitted partial artifacts cleanly (including restoring prior state.json & anchor.json!)
      try { if (fs.existsSync(tmpStatePath)) fs.unlinkSync(tmpStatePath); } catch { /* ignore */ }
      try { if (fs.existsSync(tmpAnchorPath)) fs.unlinkSync(tmpAnchorPath); } catch { /* ignore */ }
      try { if (fs.existsSync(tmpReceiptPath)) fs.unlinkSync(tmpReceiptPath); } catch { /* ignore */ }
      if (replacedAnchor) {
        try {
          if (hadPrevAnchor && prevAnchorContent !== undefined) {
            const restoreAnchorTmp = path.join(this.storageDir, `.tmp-restore-anchor-${nonce}.json`);
            this.writeFileSyncedTemp(restoreAnchorTmp, prevAnchorContent);
            fs.renameSync(restoreAnchorTmp, this.anchorPath);
          } else if (fs.existsSync(this.anchorPath)) {
            fs.unlinkSync(this.anchorPath);
          }
          fsyncDirSafe(this.storageDir);
        } catch { /* ignore */ }
      }
      if (replacedState) {
        try {
          if (hadPrevState && prevStateContent !== undefined) {
            const restoreTmp = path.join(this.storageDir, `.tmp-restore-${nonce}.json`);
            this.writeFileSyncedTemp(restoreTmp, prevStateContent);
            fs.renameSync(restoreTmp, this.statePath);
          } else if (fs.existsSync(this.statePath)) {
            fs.unlinkSync(this.statePath);
          }
          fsyncDirSafe(this.storageDir);
        } catch { /* ignore */ }
      }
      if (createdAttMarker) {
        try { if (fs.existsSync(attMarkerPath)) fs.unlinkSync(attMarkerPath); } catch { /* ignore */ }
      }
      if (createdSessMarker) {
        try { if (fs.existsSync(sessMarkerPath)) fs.unlinkSync(sessMarkerPath); } catch { /* ignore */ }
      }
      if (appendedLedger) {
        try {
          if (prevLedgerSize === 0 && fs.existsSync(this.ledgerPath)) {
            fs.unlinkSync(this.ledgerPath);
          } else {
            fs.truncateSync(this.ledgerPath, prevLedgerSize);
          }
        } catch { /* ignore */ }
      }
      return {
        ok: false,
        consumed: false,
        errorCode: externalErrorCodeOverride ?? 'REPLAY_STATE_PERSISTENCE_FAILED',
        reason: err instanceof Error ? err.message : String(err)
      };
    } finally {
      this.releaseLock();
    }
  }

  public revokeRunnerDurably(input: {
    readonly runnerId: string;
    readonly reason: string;
    readonly callerScope: 'PRODUCTION' | 'TEST_ONLY';
    readonly authorityEnvironment: 'PRODUCTION' | 'TEST_ONLY';
  }): {
    readonly ok: boolean;
    readonly status: 'REVOKED' | 'REJECTED' | 'UNAVAILABLE';
    readonly errorCode?: string;
    readonly reason?: string;
    readonly sequence?: number;
    readonly recordDigest?: string;
  } {
    return this.appendRevocation('REVOKE_RUNNER', input.runnerId, input.reason, input.callerScope, input.authorityEnvironment);
  }

  public revokeCertificateDurably(input: {
    readonly certId: string;
    readonly reason: string;
    readonly callerScope: 'PRODUCTION' | 'TEST_ONLY';
    readonly authorityEnvironment: 'PRODUCTION' | 'TEST_ONLY';
  }): {
    readonly ok: boolean;
    readonly status: 'REVOKED' | 'REJECTED' | 'UNAVAILABLE';
    readonly errorCode?: string;
    readonly reason?: string;
    readonly sequence?: number;
    readonly recordDigest?: string;
  } {
    return this.appendRevocation('REVOKE_CERTIFICATE', input.certId, input.reason, input.callerScope, input.authorityEnvironment);
  }

  private appendRevocation(
    action: 'REVOKE_RUNNER' | 'REVOKE_CERTIFICATE',
    targetId: string,
    reason: string,
    callerScope: 'PRODUCTION' | 'TEST_ONLY',
    authorityEnvironment: 'PRODUCTION' | 'TEST_ONLY'
  ): {
    readonly ok: boolean;
    readonly status: 'REVOKED' | 'REJECTED' | 'UNAVAILABLE';
    readonly errorCode?: string;
    readonly reason?: string;
    readonly sequence?: number;
    readonly recordDigest?: string;
  } {
    const op = this.checkOperational(callerScope);
    if (!op.ok) {
      return {
        ok: false,
        status: op.errorCode === 'TEST_ONLY_CANNOT_MUTATE_PRODUCTION_STATE' ? 'REJECTED' : 'UNAVAILABLE',
        errorCode: op.errorCode,
        reason: op.reason
      };
    }
    if (callerScope !== authorityEnvironment) {
      return {
        ok: false,
        status: 'REJECTED',
        errorCode: 'TEST_ONLY_CANNOT_MUTATE_PRODUCTION_STATE',
        reason: `Scope mismatch on revocation: caller=${callerScope}, store=${authorityEnvironment}.`
      };
    }
    if (!targetId || targetId.trim().length === 0) {
      return {
        ok: false,
        status: 'REJECTED',
        errorCode: 'INVALID_REVOCATION_TARGET',
        reason: 'Target ID cannot be empty.'
      };
    }
    if (!this.acquireLock()) {
      return {
        ok: false,
        status: 'UNAVAILABLE',
        errorCode: 'REPLAY_STATE_PERSISTENCE_FAILED',
        reason: 'Could not acquire commit lock for durable revocation.'
      };
    }

    const nonce = `${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    const tmpStatePath = path.join(this.storageDir, `.tmp-state-${nonce}.json`);
    const tmpAnchorPath = path.join(this.storageDir, `.tmp-anchor-${nonce}.json`);
    const tmpReceiptPath = path.join(this.storageDir, `.tmp-extcp-${nonce}.json`);
    let appendedLedger = false;
    let prevLedgerSize = 0;
    let replacedState = false;
    let hadPrevState = false;
    let prevStateContent: string | undefined;
    let replacedAnchor = false;
    let hadPrevAnchor = false;
    let prevAnchorContent: string | undefined;
    let externalErrorCodeOverride: string | undefined;

    try {
      const loaded = this.loadAndVerifyAllState();
      if (!loaded.ok) {
        return {
          ok: false,
          status: 'REJECTED',
          errorCode: loaded.errorCode ?? 'REPLAY_STATE_CORRUPTED',
          reason: loaded.errors.join('; ')
        };
      }
      const snap = loaded.snapshot;
      const nowIso = new Date().toISOString();
      const nextSeq = snap.sequence + 1;
      const entryCore = {
        schemaVersion: 'SECP-ATTEST-STATE-V1' as const,
        sequence: nextSeq,
        action,
        timestampIso: nowIso,
        callerScope,
        payload: { targetId, reason },
        previousDigest: snap.headDigest
      };
      const entryDigest = sha256Hex(canonicalStringify(entryCore));
      const fullEntry: LedgerEntry = { ...entryCore, entryDigest };

      prevLedgerSize = fs.existsSync(this.ledgerPath) ? fs.statSync(this.ledgerPath).size : 0;
      const ledgerFd = fs.openSync(this.ledgerPath, 'a');
      try {
        fs.writeFileSync(ledgerFd, JSON.stringify(fullEntry) + '\n', 'utf8');
        fs.fsyncSync(ledgerFd);
        appendedLedger = true;
      } finally {
        fs.closeSync(ledgerFd);
      }

      const nextSnapshot: PersistedReplayStateSnapshot = {
        ...snap,
        sequence: nextSeq,
        headDigest: entryDigest,
        updatedAtIso: nowIso,
        revokedRunners:
          action === 'REVOKE_RUNNER'
            ? { ...snap.revokedRunners, [targetId]: { reason, timestampIso: nowIso, sequence: nextSeq } }
            : snap.revokedRunners,
        revokedCertificates:
          action === 'REVOKE_CERTIFICATE'
            ? { ...snap.revokedCertificates, [targetId]: { reason, timestampIso: nowIso, sequence: nextSeq } }
            : snap.revokedCertificates
      };

      const anchorCore = {
        schemaVersion: 'SECP-ATTEST-ANCHOR-V1' as const,
        storeId: this.storeId,
        highWaterSequence: nextSeq,
        headDigest: entryDigest,
        consumedCount: Object.keys(nextSnapshot.consumedAttestations).length,
        updatedAtIso: nowIso
      };
      const nextAnchor: AntiRollbackAnchor = {
        ...anchorCore,
        anchorDigest: this.computeAnchorDigest(anchorCore)
      };

      this.writeFileSyncedTemp(tmpStatePath, JSON.stringify(nextSnapshot, null, 2));
      this.writeFileSyncedTemp(tmpAnchorPath, JSON.stringify(nextAnchor, null, 2));

      if (this.failOnStep === 'BEFORE_STATE_RENAME') {
        throw new Error('INJECTED_PERSISTENCE_FAILURE: BEFORE_STATE_RENAME');
      }

      hadPrevState = fs.existsSync(this.statePath);
      if (hadPrevState) {
        prevStateContent = fs.readFileSync(this.statePath, 'utf8');
      }
      fs.renameSync(tmpStatePath, this.statePath);
      replacedState = true;
      fsyncDirSafe(this.storageDir);

      if (this.failOnStep === 'BEFORE_ANCHOR_RENAME') {
        throw new Error('INJECTED_PERSISTENCE_FAILURE: BEFORE_ANCHOR_RENAME');
      }
      hadPrevAnchor = fs.existsSync(this.anchorPath);
      if (hadPrevAnchor) {
        prevAnchorContent = fs.readFileSync(this.anchorPath, 'utf8');
      }
      fs.renameSync(tmpAnchorPath, this.anchorPath);
      replacedAnchor = true;
      fsyncDirSafe(this.storageDir);

      const extAuth = this.resolveExternalAuthority();
      if (!extAuth.ok) {
        externalErrorCodeOverride = extAuth.errorCode ?? 'EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE';
        throw new Error(extAuth.reason ?? 'External monotonic authority unavailable.');
      }
      if (extAuth.authority) {
        const extRes = extAuth.authority.commitCheckpoint({
          schemaVersion: EXTERNAL_MONOTONIC_CONTRACT_VERSION,
          requestId: `REQ-REV-${this.storeId}-${nextSeq}-${nonce}`,
          storeId: this.storeId,
          environment: this.environment,
          callerScope,
          monotonicSequence: nextSeq,
          ledgerHeadDigest: entryDigest,
          stateSnapshotDigest: this.computeStateSnapshotDigest(nextSnapshot),
          revocationStateDigest: this.computeRevocationStateDigest(nextSnapshot),
          requestedAtIso: nowIso,
          evaluationTimeMs: this.evaluationTimeMs
        });
        if (!extRes.ok || !extRes.receipt) {
          externalErrorCodeOverride = extRes.decisionCode === 'UNAVAILABLE_EXTERNAL_AUTHORITY'
            ? 'EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE'
            : extRes.rollbackDetected
              ? 'EXTERNAL_ROLLBACK_OR_TAMPER_DETECTED'
              : extRes.decisionCode;
          throw new Error(extRes.reason || `External monotonic commit rejected: ${extRes.decisionCode}`);
        }
        this.writeFileSyncedTemp(tmpReceiptPath, JSON.stringify(extRes.receipt, null, 2));
        if (this.failOnStep === 'BEFORE_EXTERNAL_RECEIPT_RENAME') {
          try { if (fs.existsSync(tmpReceiptPath)) fs.unlinkSync(tmpReceiptPath); } catch { /* ignore */ }
          return {
            ok: false,
            status: 'UNAVAILABLE',
            errorCode: 'REPLAY_STATE_PERSISTENCE_FAILED',
            reason: 'INJECTED_PERSISTENCE_FAILURE: BEFORE_EXTERNAL_RECEIPT_RENAME (external high-water already advanced)'
          };
        }
        fs.renameSync(tmpReceiptPath, this.externalCheckpointPath);
        fsyncDirSafe(this.storageDir);
      }

      return {
        ok: true,
        status: 'REVOKED',
        sequence: nextSeq,
        recordDigest: entryDigest
      };
    } catch (err) {
      try { if (fs.existsSync(tmpStatePath)) fs.unlinkSync(tmpStatePath); } catch { /* ignore */ }
      try { if (fs.existsSync(tmpAnchorPath)) fs.unlinkSync(tmpAnchorPath); } catch { /* ignore */ }
      try { if (fs.existsSync(tmpReceiptPath)) fs.unlinkSync(tmpReceiptPath); } catch { /* ignore */ }
      if (replacedAnchor) {
        try {
          if (hadPrevAnchor && prevAnchorContent !== undefined) {
            const restoreAnchorTmp = path.join(this.storageDir, `.tmp-restore-anchor-${nonce}.json`);
            this.writeFileSyncedTemp(restoreAnchorTmp, prevAnchorContent);
            fs.renameSync(restoreAnchorTmp, this.anchorPath);
          } else if (fs.existsSync(this.anchorPath)) {
            fs.unlinkSync(this.anchorPath);
          }
          fsyncDirSafe(this.storageDir);
        } catch { /* ignore */ }
      }
      if (replacedState) {
        try {
          if (hadPrevState && prevStateContent !== undefined) {
            const restoreTmp = path.join(this.storageDir, `.tmp-restore-${nonce}.json`);
            this.writeFileSyncedTemp(restoreTmp, prevStateContent);
            fs.renameSync(restoreTmp, this.statePath);
          } else if (fs.existsSync(this.statePath)) {
            fs.unlinkSync(this.statePath);
          }
          fsyncDirSafe(this.storageDir);
        } catch { /* ignore */ }
      }
      if (appendedLedger) {
        try {
          if (prevLedgerSize === 0 && fs.existsSync(this.ledgerPath)) {
            fs.unlinkSync(this.ledgerPath);
          } else {
            fs.truncateSync(this.ledgerPath, prevLedgerSize);
          }
        } catch { /* ignore */ }
      }
      return {
        ok: false,
        status: externalErrorCodeOverride && externalErrorCodeOverride !== 'EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE'
          ? 'REJECTED'
          : 'UNAVAILABLE',
        errorCode: externalErrorCodeOverride ?? 'REPLAY_STATE_PERSISTENCE_FAILED',
        reason: err instanceof Error ? err.message : String(err)
      };
    } finally {
      this.releaseLock();
    }
  }
}
