/**
 * SECP Industrial OS v2 — Canonical Persistent Evidence Authority (Node-only)
 *
 * Mission: SECP-CANONICAL-PERSISTENT-EVIDENCE-AUTHORITY-001
 *
 * ARCHITECTURAL CONTRACT:
 * - Single authoritative persistent evidence repository backed by atomic, append-only,
 *   SHA-256 hash-chained Node.js filesystem storage (`write tmp -> fsync -> atomic link/rename -> dir fsync`).
 * - NO silent in-memory fallback. If storage is unavailable or unwritable, returns explicit
 *   persistenceStatus='UNAVAILABLE' or 'FAILED' and refuses to report persistence success.
 * - Does NOT confer cryptographic trust or PKI certification:
 *   persisted evidence retains its actual verification state (never auto-upgraded to PASS),
 *   and trustStatus remains 'UNPROVEN' without an external PKI/KMS/HSM authority.
 * - Keep separate from browser-bundled `evidence-bus/index.ts` because this module uses Node `fs`/`path`.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import {
  ControlledEvidenceType,
  EvidenceEnvelope,
  EvidenceVerificationState,
  isControlledEvidenceType
} from './types';
import { EvidenceEnvelopeFactory } from './EvidenceEnvelopeFactory';
import { EvidenceVerifier, EvidenceVerificationOptions } from './EvidenceVerifier';

export type CanonicalPersistenceStatus = 'PERSISTED' | 'UNAVAILABLE' | 'FAILED';

export type PersistedEvidenceTrustStatus = 'UNPROVEN';

export type PersistedRecordStatus =
  | 'VERIFIED_INTEGRITY_UNPROVEN_TRUST'
  | 'UNPROVEN'
  | 'MISSING'
  | 'CORRUPTED'
  | 'REVISION_MISMATCH'
  | 'ARTIFACT_HASH_MISMATCH'
  | 'UNAVAILABLE';

export interface CanonicalEvidenceBinding {
  readonly canonicalRevision: string;
  readonly canonicalArtifactHash: string;
}

export interface PersistedEvidenceRecord {
  readonly schemaVersion: '1.0.0';
  readonly sequence: number;
  readonly evidenceId: string;
  readonly evidenceType: ControlledEvidenceType;
  readonly canonicalRevision: string;
  readonly canonicalArtifactHash: string;
  readonly provenance: EvidenceEnvelope['provenance'];
  readonly verificationState: EvidenceVerificationState;
  readonly trustStatus: PersistedEvidenceTrustStatus;
  readonly evidenceDigest: string;
  readonly previousRecordDigest: string;
  readonly recordDigest: string;
  readonly persistedAtIso: string;
  readonly envelope: EvidenceEnvelope;
}

export interface PersistentIndexEntry {
  readonly sequence: number;
  readonly evidenceId: string;
  readonly evidenceType: ControlledEvidenceType;
  readonly canonicalRevision: string;
  readonly canonicalArtifactHash: string;
  readonly verificationState: EvidenceVerificationState;
  readonly trustStatus: PersistedEvidenceTrustStatus;
  readonly evidenceDigest: string;
  readonly previousRecordDigest: string;
  readonly recordDigest: string;
  readonly persistedAtIso: string;
}

export interface PersistentEvidenceIndex {
  readonly schemaVersion: '1.0.0';
  readonly backend: 'NODE_FS_ATOMIC_APPEND_ONLY';
  readonly recordCount: number;
  readonly headDigest: string;
  readonly updatedAtIso: string;
  readonly entries: readonly PersistentIndexEntry[];
}

export type PersistErrorCode =
  | 'UNAVAILABLE'
  | 'INVALID_ENVELOPE'
  | 'INVALID_BINDING'
  | 'DUPLICATE_EVIDENCE_ID'
  | 'REVISION_CONFLICT'
  | 'ARTIFACT_HASH_CONFLICT'
  | 'PARTIAL_COMMIT_FAILURE'
  | 'READBACK_VERIFICATION_FAILED'
  | 'INDEX_CORRUPTED'
  | 'WRITE_FAILED';

export interface PersistEvidenceRequest {
  readonly envelope: EvidenceEnvelope;
  readonly binding: CanonicalEvidenceBinding;
  readonly verificationOptions?: EvidenceVerificationOptions;
  /** Optional explicit timestamp override (ISO string). Defaults to new Date().toISOString(). */
  readonly persistedAtIso?: string;
}

export interface PersistEvidenceResult {
  readonly ok: boolean;
  readonly persistenceStatus: CanonicalPersistenceStatus;
  readonly errorCode?: PersistErrorCode;
  readonly errorMessage?: string;
  readonly record?: PersistedEvidenceRecord;
  readonly trustStatus: PersistedEvidenceTrustStatus;
}

export interface ReadEvidenceResult {
  readonly ok: boolean;
  readonly persistenceStatus: CanonicalPersistenceStatus;
  readonly status: PersistedRecordStatus;
  readonly record?: PersistedEvidenceRecord;
  readonly errors: readonly string[];
  readonly trustStatus: PersistedEvidenceTrustStatus;
}

export interface ChainVerificationReport {
  readonly persistenceStatus: CanonicalPersistenceStatus;
  readonly valid: boolean;
  readonly recordCount: number;
  readonly headDigest: string;
  readonly errors: readonly string[];
  readonly orphanedRecordFiles: readonly string[];
  readonly orphanedTempFiles: readonly string[];
}

export interface RecoveryReport {
  readonly persistenceStatus: CanonicalPersistenceStatus;
  readonly cleanedTempFiles: readonly string[];
  readonly chainReport: ChainVerificationReport;
}

export interface AuthorityStatusReport {
  readonly persistenceStatus: CanonicalPersistenceStatus;
  readonly backend: 'NODE_FS_ATOMIC_APPEND_ONLY';
  readonly externalDatabaseConfigured: false;
  readonly trustAuthorityConfigured: false;
  readonly storageDir: string;
  readonly recordCount: number;
  readonly chainValid: boolean;
  readonly orphanedTempFiles: number;
  readonly errors: readonly string[];
}

export interface CanonicalPersistentAuthorityOptions {
  readonly storageDir?: string;
  /** Test-only hook to simulate interrupted/partial writes before committing index.json. */
  readonly onBeforeIndexCommit?: (evidenceId: string, tmpIndexPath: string) => void;
  /** Test-only hook to force unavailable backend state. */
  readonly simulateUnavailable?: boolean;
}

const GENESIS_DIGEST = '0'.repeat(64);
const SHA256_HEX_REGEX = /^[a-fA-F0-9]{64}$/;
const SAFE_EVIDENCE_ID_REGEX = /^EVID-(?!.*\.\.)[A-Za-z0-9._-]+$/;

function sha256Hex(canonicalInput: string): string {
  return crypto.createHash('sha256').update(canonicalInput, 'utf8').digest('hex');
}

function fsyncDirectorySafe(dirPath: string): void {
  try {
    const fd = fs.openSync(dirPath, 'r');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // Some container/virtual filesystems do not support fsync on directory descriptors.
  }
}

export class CanonicalPersistentEvidenceAuthority {
  private readonly storageDir: string;
  private readonly recordsDir: string;
  private readonly indexPath: string;
  private readonly lockPath: string;
  private readonly onBeforeIndexCommit?: (evidenceId: string, tmpIndexPath: string) => void;
  private readonly simulateUnavailable: boolean;

  constructor(options: CanonicalPersistentAuthorityOptions = {}) {
    const configured =
      options.storageDir ||
      (typeof process !== 'undefined' ? process.env.SECP_EVIDENCE_STORAGE_DIR : undefined) ||
      path.join(process.cwd(), '.secp_evidence_authority');

    this.storageDir = path.resolve(configured);
    this.recordsDir = path.join(this.storageDir, 'records');
    this.indexPath = path.join(this.storageDir, 'index.json');
    this.lockPath = path.join(this.storageDir, '.commit.lock');
    this.onBeforeIndexCommit = options.onBeforeIndexCommit;
    this.simulateUnavailable = options.simulateUnavailable === true;
  }

  public getStorageDir(): string {
    return this.storageDir;
  }

  private ensureAvailable(): { ok: true } | { ok: false; reason: string } {
    if (this.simulateUnavailable) {
      return { ok: false, reason: 'Persistent evidence backend is unavailable (simulated/disabled).' };
    }
    if (!fs || typeof fs.mkdirSync !== 'function' || typeof fs.writeFileSync !== 'function') {
      return { ok: false, reason: 'Node.js filesystem backend is unavailable in this runtime.' };
    }
    try {
      if (!fs.existsSync(this.storageDir)) {
        fs.mkdirSync(this.storageDir, { recursive: true });
      }
      const stat = fs.statSync(this.storageDir);
      if (!stat.isDirectory()) {
        return { ok: false, reason: `Storage path is not a directory: '${this.storageDir}'.` };
      }
      if (!fs.existsSync(this.recordsDir)) {
        fs.mkdirSync(this.recordsDir, { recursive: true });
      }
      const recStat = fs.statSync(this.recordsDir);
      if (!recStat.isDirectory()) {
        return { ok: false, reason: `Records path is not a directory: '${this.recordsDir}'.` };
      }
      fs.accessSync(this.storageDir, fs.constants.R_OK | fs.constants.W_OK);
      fs.accessSync(this.recordsDir, fs.constants.R_OK | fs.constants.W_OK);
      return { ok: true };
    } catch (err: unknown) {
      return {
        ok: false,
        reason: `Persistent evidence backend unavailable at '${this.storageDir}': ${err instanceof Error ? err.message : String(err)}`
      };
    }
  }

  private recordPathFor(evidenceId: string): string {
    if (!SAFE_EVIDENCE_ID_REGEX.test(evidenceId)) {
      throw new Error(`Unsafe evidenceId rejected: '${String(evidenceId)}'.`);
    }
    const resolved = path.resolve(this.recordsDir, `${evidenceId}.json`);
    const prefix = this.recordsDir.endsWith(path.sep) ? this.recordsDir : `${this.recordsDir}${path.sep}`;
    if (!resolved.startsWith(prefix)) {
      throw new Error(`Path traversal rejected for evidenceId: '${evidenceId}'.`);
    }
    return resolved;
  }

  private computeEvidenceDigest(fields: {
    evidenceId: string;
    evidenceType: ControlledEvidenceType;
    canonicalRevision: string;
    canonicalArtifactHash: string;
    provenance: EvidenceEnvelope['provenance'];
    verificationState: EvidenceVerificationState;
    trustStatus: PersistedEvidenceTrustStatus;
    envelopeHash: string;
    payloadHash: string;
  }): string {
    return sha256Hex(EvidenceEnvelopeFactory.canonicalJsonStringify(fields));
  }

  private computeRecordDigest(fields: {
    sequence: number;
    previousRecordDigest: string;
    evidenceDigest: string;
    persistedAtIso: string;
    envelope: EvidenceEnvelope;
  }): string {
    return sha256Hex(EvidenceEnvelopeFactory.canonicalJsonStringify(fields));
  }

  private readIndexFromDisk():
    | { ok: true; index: PersistentEvidenceIndex }
    | { ok: false; error: string } {
    if (!fs.existsSync(this.indexPath)) {
      return {
        ok: true,
        index: {
          schemaVersion: '1.0.0',
          backend: 'NODE_FS_ATOMIC_APPEND_ONLY',
          recordCount: 0,
          headDigest: GENESIS_DIGEST,
          updatedAtIso: new Date(0).toISOString(),
          entries: []
        }
      };
    }

    try {
      const raw = fs.readFileSync(this.indexPath, 'utf8');
      const parsed = JSON.parse(raw) as PersistentEvidenceIndex;
      if (
        !parsed ||
        parsed.schemaVersion !== '1.0.0' ||
        parsed.backend !== 'NODE_FS_ATOMIC_APPEND_ONLY' ||
        !Array.isArray(parsed.entries) ||
        typeof parsed.recordCount !== 'number' ||
        parsed.recordCount !== parsed.entries.length ||
        typeof parsed.headDigest !== 'string' ||
        !SHA256_HEX_REGEX.test(parsed.headDigest)
      ) {
        return { ok: false, error: 'Persistent index.json failed structural validation.' };
      }
      return { ok: true, index: parsed };
    } catch (err: unknown) {
      return {
        ok: false,
        error: `Failed to read or parse persistent index.json: ${err instanceof Error ? err.message : String(err)}`
      };
    }
  }

  private acquireLock(timeoutMs: number = 2_000): boolean {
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
        if (code !== 'EEXIST' || Date.now() >= deadline) {
          return false;
        }
        try {
          Atomics.wait(sleepBuf, 0, 0, 10);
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
      // ignore lock cleanup failure
    }
  }

  private writeTempFileSynced(tmpPath: string, content: string): void {
    const fd = fs.openSync(tmpPath, 'wx');
    try {
      fs.writeFileSync(fd, content, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }

  private validateRecordIntegrity(record: PersistedEvidenceRecord): string[] {
    const errors: string[] = [];
    if (!record || typeof record !== 'object') {
      return ['Persisted record is missing or malformed.'];
    }
    if (record.schemaVersion !== '1.0.0') {
      errors.push(`Unsupported schemaVersion: '${String(record.schemaVersion)}'.`);
    }
    if (!SAFE_EVIDENCE_ID_REGEX.test(record.evidenceId || '')) {
      errors.push(`Invalid evidenceId: '${String(record.evidenceId)}'.`);
    }
    if (!isControlledEvidenceType(record.evidenceType)) {
      errors.push(`Invalid evidenceType: '${String(record.evidenceType)}'.`);
    }
    if (typeof record.canonicalRevision !== 'string' || record.canonicalRevision.trim().length === 0) {
      errors.push('Missing canonicalRevision binding.');
    }
    if (typeof record.canonicalArtifactHash !== 'string' || !SHA256_HEX_REGEX.test(record.canonicalArtifactHash)) {
      errors.push('Invalid canonicalArtifactHash binding (must be 64-char SHA-256 hex).');
    }
    if (typeof record.sequence !== 'number' || !Number.isInteger(record.sequence) || record.sequence < 1) {
      errors.push(`Invalid sequence number: '${String(record.sequence)}'.`);
    }
    if (record.trustStatus !== 'UNPROVEN') {
      errors.push(`Illegal trustStatus escalation detected: '${String(record.trustStatus)}'.`);
    }
    if (!record.envelope || typeof record.envelope !== 'object') {
      errors.push('Missing embedded EvidenceEnvelope.');
      return errors;
    }

    const envCheck = EvidenceVerifier.verify(record.envelope);
    if (!envCheck.payloadHashMatch || !envCheck.envelopeHashMatch) {
      errors.push(`Embedded envelope cryptographic integrity failed: ${envCheck.errors.join('; ')}`);
    }
    if (record.envelope.evidenceId !== record.evidenceId) {
      errors.push(`Envelope evidenceId '${record.envelope.evidenceId}' mismatches record evidenceId '${record.evidenceId}'.`);
    }
    if (record.envelope.evidenceType !== record.evidenceType) {
      errors.push(`Envelope evidenceType '${record.envelope.evidenceType}' mismatches record evidenceType '${record.evidenceType}'.`);
    }

    const expectedEvidenceDigest = this.computeEvidenceDigest({
      evidenceId: record.evidenceId,
      evidenceType: record.evidenceType,
      canonicalRevision: record.canonicalRevision,
      canonicalArtifactHash: record.canonicalArtifactHash,
      provenance: record.provenance,
      verificationState: record.verificationState,
      trustStatus: record.trustStatus,
      envelopeHash: record.envelope.integrity?.envelopeHash || '',
      payloadHash: record.envelope.integrity?.payloadHash || ''
    });
    if (expectedEvidenceDigest !== record.evidenceDigest) {
      errors.push(`evidenceDigest mismatch (stored '${record.evidenceDigest}', computed '${expectedEvidenceDigest}').`);
    }

    const expectedRecordDigest = this.computeRecordDigest({
      sequence: record.sequence,
      previousRecordDigest: record.previousRecordDigest,
      evidenceDigest: record.evidenceDigest,
      persistedAtIso: record.persistedAtIso,
      envelope: record.envelope
    });
    if (expectedRecordDigest !== record.recordDigest) {
      errors.push(`recordDigest mismatch (stored '${record.recordDigest}', computed '${expectedRecordDigest}').`);
    }

    return errors;
  }

  /**
   * Atomically persists an EvidenceEnvelope bound to canonicalRevision and canonicalArtifactHash.
   * Never overwrites existing records, never falls back to memory, and never escalates trust to PASS.
   */
  public persist(request: PersistEvidenceRequest): PersistEvidenceResult {
    const avail = this.ensureAvailable();
    if (!avail.ok) {
      return {
        ok: false,
        persistenceStatus: 'UNAVAILABLE',
        errorCode: 'UNAVAILABLE',
        errorMessage: avail.reason,
        trustStatus: 'UNPROVEN'
      };
    }

    const envelope = request?.envelope;
    const binding = request?.binding;

    if (!envelope || typeof envelope !== 'object') {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        errorCode: 'INVALID_ENVELOPE',
        errorMessage: 'Evidence envelope is missing or malformed.',
        trustStatus: 'UNPROVEN'
      };
    }
    if (!SAFE_EVIDENCE_ID_REGEX.test(envelope.evidenceId || '')) {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        errorCode: 'INVALID_ENVELOPE',
        errorMessage: `Invalid evidenceId format: '${String(envelope.evidenceId)}'.`,
        trustStatus: 'UNPROVEN'
      };
    }
    if (!isControlledEvidenceType(envelope.evidenceType)) {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        errorCode: 'INVALID_ENVELOPE',
        errorMessage: `Invalid controlled evidenceType: '${String(envelope.evidenceType)}'.`,
        trustStatus: 'UNPROVEN'
      };
    }

    const canonicalRevision = typeof binding?.canonicalRevision === 'string'
      ? binding.canonicalRevision.trim()
      : '';
    const canonicalArtifactHash = typeof binding?.canonicalArtifactHash === 'string'
      ? binding.canonicalArtifactHash.trim().toLowerCase()
      : '';

    if (canonicalRevision.length === 0) {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        errorCode: 'INVALID_BINDING',
        errorMessage: 'canonicalRevision binding is required and must be non-empty.',
        trustStatus: 'UNPROVEN'
      };
    }
    if (!SHA256_HEX_REGEX.test(canonicalArtifactHash)) {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        errorCode: 'INVALID_BINDING',
        errorMessage: 'canonicalArtifactHash binding must be a valid 64-character SHA-256 hex digest.',
        trustStatus: 'UNPROVEN'
      };
    }

    // Verify envelope integrity before persistence (parent existence resolved from disk if not overridden)
    const defaultOptions: EvidenceVerificationOptions = request.verificationOptions ?? {
      verifyParentExistence: true,
      parentResolver: (parentId: string) => {
        const res = this.getById(parentId);
        return res.ok && res.record ? res.record.envelope : undefined;
      }
    };
    const verifyRes = EvidenceVerifier.verify(envelope, defaultOptions);
    if (!verifyRes.payloadHashMatch || !verifyRes.envelopeHashMatch) {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        errorCode: 'INVALID_ENVELOPE',
        errorMessage: `Envelope integrity verification failed before persist: ${verifyRes.errors.join('; ')}`,
        trustStatus: 'UNPROVEN'
      };
    }

    if (!this.acquireLock()) {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        errorCode: 'WRITE_FAILED',
        errorMessage: 'Could not acquire atomic commit lock on persistent evidence store.',
        trustStatus: 'UNPROVEN'
      };
    }

    const finalRecordPath = this.recordPathFor(envelope.evidenceId);
    const nonce = `${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    const tmpRecordPath = path.join(this.recordsDir, `.tmp-${envelope.evidenceId}-${nonce}.json`);
    const tmpIndexPath = path.join(this.storageDir, `.tmp-index-${nonce}.json`);
    let recordCommittedToDisk = false;

    try {
      const idxRes = this.readIndexFromDisk();
      if (!idxRes.ok) {
        return {
          ok: false,
          persistenceStatus: 'FAILED',
          errorCode: 'INDEX_CORRUPTED',
          errorMessage: idxRes.error,
          trustStatus: 'UNPROVEN'
        };
      }
      const currentIndex = idxRes.index;

      // Reject duplicate evidenceId and surface conflicting revision / artifact hash explicitly
      const existingEntry = currentIndex.entries.find(e => e.evidenceId === envelope.evidenceId);
      if (existingEntry || fs.existsSync(finalRecordPath)) {
        if (existingEntry) {
          if (existingEntry.canonicalRevision !== canonicalRevision) {
            return {
              ok: false,
              persistenceStatus: 'FAILED',
              errorCode: 'REVISION_CONFLICT',
              errorMessage: `Duplicate evidenceId '${envelope.evidenceId}' conflicts with canonicalRevision '${existingEntry.canonicalRevision}' (attempted '${canonicalRevision}').`,
              trustStatus: 'UNPROVEN'
            };
          }
          if (existingEntry.canonicalArtifactHash !== canonicalArtifactHash) {
            return {
              ok: false,
              persistenceStatus: 'FAILED',
              errorCode: 'ARTIFACT_HASH_CONFLICT',
              errorMessage: `Duplicate evidenceId '${envelope.evidenceId}' conflicts with canonicalArtifactHash '${existingEntry.canonicalArtifactHash}' (attempted '${canonicalArtifactHash}').`,
              trustStatus: 'UNPROVEN'
            };
          }
        }
        return {
          ok: false,
          persistenceStatus: 'FAILED',
          errorCode: 'DUPLICATE_EVIDENCE_ID',
          errorMessage: `Canonical evidence record '${envelope.evidenceId}' already exists and cannot be overwritten.`,
          trustStatus: 'UNPROVEN'
        };
      }

      const sequence = currentIndex.recordCount + 1;
      const previousRecordDigest = currentIndex.headDigest;
      const persistedAtIso = request.persistedAtIso || new Date().toISOString();

      // Persistence NEVER confers cryptographic trust: trustStatus is strictly UNPROVEN.
      const verificationState: EvidenceVerificationState = verifyRes.verificationState;
      const trustStatus: PersistedEvidenceTrustStatus = 'UNPROVEN';

      const evidenceDigest = this.computeEvidenceDigest({
        evidenceId: envelope.evidenceId,
        evidenceType: envelope.evidenceType,
        canonicalRevision,
        canonicalArtifactHash,
        provenance: envelope.provenance,
        verificationState,
        trustStatus,
        envelopeHash: envelope.integrity.envelopeHash,
        payloadHash: envelope.integrity.payloadHash
      });

      const persistedEnvelope: EvidenceEnvelope = EvidenceEnvelopeFactory.deepFreeze(
        JSON.parse(JSON.stringify(envelope)) as EvidenceEnvelope
      );

      const recordDigest = this.computeRecordDigest({
        sequence,
        previousRecordDigest,
        evidenceDigest,
        persistedAtIso,
        envelope: persistedEnvelope
      });

      const record: PersistedEvidenceRecord = EvidenceEnvelopeFactory.deepFreeze({
        schemaVersion: '1.0.0',
        sequence,
        evidenceId: envelope.evidenceId,
        evidenceType: envelope.evidenceType,
        canonicalRevision,
        canonicalArtifactHash,
        provenance: persistedEnvelope.provenance,
        verificationState,
        trustStatus,
        evidenceDigest,
        previousRecordDigest,
        recordDigest,
        persistedAtIso,
        envelope: persistedEnvelope
      });

      const newEntry: PersistentIndexEntry = {
        sequence,
        evidenceId: record.evidenceId,
        evidenceType: record.evidenceType,
        canonicalRevision: record.canonicalRevision,
        canonicalArtifactHash: record.canonicalArtifactHash,
        verificationState: record.verificationState,
        trustStatus: record.trustStatus,
        evidenceDigest: record.evidenceDigest,
        previousRecordDigest: record.previousRecordDigest,
        recordDigest: record.recordDigest,
        persistedAtIso: record.persistedAtIso
      };

      const nextIndex: PersistentEvidenceIndex = {
        schemaVersion: '1.0.0',
        backend: 'NODE_FS_ATOMIC_APPEND_ONLY',
        recordCount: sequence,
        headDigest: recordDigest,
        updatedAtIso: persistedAtIso,
        entries: [...currentIndex.entries, newEntry]
      };

      // Stage 1: Write and fsync record temp file
      this.writeTempFileSynced(tmpRecordPath, JSON.stringify(record, null, 2));

      // Stage 2: Atomic exclusive hard-link commit (fails with EEXIST on race — never overwrites!)
      fs.linkSync(tmpRecordPath, finalRecordPath);
      recordCommittedToDisk = true;
      fs.unlinkSync(tmpRecordPath);
      fsyncDirectorySafe(this.recordsDir);

      // Stage 3: Write and fsync index temp file
      this.writeTempFileSynced(tmpIndexPath, JSON.stringify(nextIndex, null, 2));

      // Optional fault-injection hook for testing interrupted/partial writes
      if (this.onBeforeIndexCommit) {
        this.onBeforeIndexCommit(envelope.evidenceId, tmpIndexPath);
      }

      // Stage 4: Atomic rename of index.json
      fs.renameSync(tmpIndexPath, this.indexPath);
      fsyncDirectorySafe(this.storageDir);

      // Stage 5: Mandatory read-back verification from disk
      const readBack = this.getById(envelope.evidenceId, {
        canonicalRevision,
        canonicalArtifactHash
      });
      if (!readBack.ok || !readBack.record || readBack.record.recordDigest !== record.recordDigest) {
        return {
          ok: false,
          persistenceStatus: 'FAILED',
          errorCode: 'READBACK_VERIFICATION_FAILED',
          errorMessage: `Post-commit read-back verification failed: ${readBack.errors.join('; ')}`,
          trustStatus: 'UNPROVEN'
        };
      }

      return {
        ok: true,
        persistenceStatus: 'PERSISTED',
        record: readBack.record,
        trustStatus: 'UNPROVEN'
      };
    } catch (err: unknown) {
      // Roll back uncommitted staging files and unindexed record file to prevent partial commit state
      try {
        if (fs.existsSync(tmpRecordPath)) {
          fs.unlinkSync(tmpRecordPath);
        }
      } catch {
        // ignore cleanup error
      }
      try {
        if (fs.existsSync(tmpIndexPath)) {
          fs.unlinkSync(tmpIndexPath);
        }
      } catch {
        // ignore cleanup error
      }
      if (recordCommittedToDisk) {
        try {
          if (fs.existsSync(finalRecordPath)) {
            fs.unlinkSync(finalRecordPath);
            fsyncDirectorySafe(this.recordsDir);
          }
        } catch {
          return {
            ok: false,
            persistenceStatus: 'FAILED',
            errorCode: 'PARTIAL_COMMIT_FAILURE',
            errorMessage: `Partial commit failure (rollback failed) for '${envelope.evidenceId}': ${err instanceof Error ? err.message : String(err)}`,
            trustStatus: 'UNPROVEN'
          };
        }
      }
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        errorCode: recordCommittedToDisk ? 'PARTIAL_COMMIT_FAILURE' : 'WRITE_FAILED',
        errorMessage: err instanceof Error ? err.message : String(err),
        trustStatus: 'UNPROVEN'
      };
    } finally {
      this.releaseLock();
    }
  }

  /**
   * Reads a record directly from disk (no memory cache) and verifies integrity and optional bindings.
   */
  public getById(
    evidenceId: string,
    expectedBinding?: Partial<CanonicalEvidenceBinding>
  ): ReadEvidenceResult {
    const avail = this.ensureAvailable();
    if (!avail.ok) {
      return {
        ok: false,
        persistenceStatus: 'UNAVAILABLE',
        status: 'UNAVAILABLE',
        errors: Object.freeze([avail.reason]),
        trustStatus: 'UNPROVEN'
      };
    }

    if (!SAFE_EVIDENCE_ID_REGEX.test(evidenceId || '')) {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        status: 'CORRUPTED',
        errors: Object.freeze([`Invalid evidenceId format: '${String(evidenceId)}'.`]),
        trustStatus: 'UNPROVEN'
      };
    }

    const idxRes = this.readIndexFromDisk();
    if (!idxRes.ok) {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        status: 'CORRUPTED',
        errors: Object.freeze([idxRes.error]),
        trustStatus: 'UNPROVEN'
      };
    }

    const indexEntry = idxRes.index.entries.find(e => e.evidenceId === evidenceId);
    const filePath = this.recordPathFor(evidenceId);

    if (!indexEntry) {
      return {
        ok: false,
        persistenceStatus: 'PERSISTED',
        status: 'MISSING',
        errors: Object.freeze([`Canonical evidence record '${evidenceId}' not found in persistent index.`]),
        trustStatus: 'UNPROVEN'
      };
    }

    if (!fs.existsSync(filePath)) {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        status: 'CORRUPTED',
        errors: Object.freeze([`Index references '${evidenceId}' but record file is missing on disk.`]),
        trustStatus: 'UNPROVEN'
      };
    }

    try {
      const lstat = fs.lstatSync(filePath);
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        return {
          ok: false,
          persistenceStatus: 'FAILED',
          status: 'CORRUPTED',
          errors: Object.freeze([`Unsafe record file entry for '${evidenceId}' (symlink or non-regular file rejected).`]),
          trustStatus: 'UNPROVEN'
        };
      }
    } catch (err: unknown) {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        status: 'CORRUPTED',
        errors: Object.freeze([`Failed to inspect record file for '${evidenceId}': ${err instanceof Error ? err.message : String(err)}`]),
        trustStatus: 'UNPROVEN'
      };
    }

    let parsed: PersistedEvidenceRecord;
    try {
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as PersistedEvidenceRecord;
    } catch (err: unknown) {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        status: 'CORRUPTED',
        errors: Object.freeze([`Corrupted record JSON for '${evidenceId}': ${err instanceof Error ? err.message : String(err)}`]),
        trustStatus: 'UNPROVEN'
      };
    }

    const integrityErrors = this.validateRecordIntegrity(parsed);
    if (parsed.recordDigest !== indexEntry.recordDigest) {
      integrityErrors.push(`Record digest disagrees with canonical index for '${evidenceId}'.`);
    }
    if (parsed.evidenceDigest !== indexEntry.evidenceDigest) {
      integrityErrors.push(`Evidence digest disagrees with canonical index for '${evidenceId}'.`);
    }
    if (parsed.sequence !== indexEntry.sequence) {
      integrityErrors.push(`Record sequence disagrees with canonical index for '${evidenceId}'.`);
    }
    if (parsed.canonicalRevision !== indexEntry.canonicalRevision) {
      integrityErrors.push(`Record canonicalRevision disagrees with canonical index for '${evidenceId}'.`);
    }
    if (parsed.canonicalArtifactHash !== indexEntry.canonicalArtifactHash) {
      integrityErrors.push(`Record canonicalArtifactHash disagrees with canonical index for '${evidenceId}'.`);
    }

    if (integrityErrors.length > 0) {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        status: 'CORRUPTED',
        errors: Object.freeze(integrityErrors),
        trustStatus: 'UNPROVEN'
      };
    }

    if (
      expectedBinding?.canonicalRevision !== undefined &&
      parsed.canonicalRevision !== expectedBinding.canonicalRevision.trim()
    ) {
      return {
        ok: false,
        persistenceStatus: 'PERSISTED',
        status: 'REVISION_MISMATCH',
        errors: Object.freeze([
          `Revision mismatch for '${evidenceId}': stored '${parsed.canonicalRevision}', expected '${expectedBinding.canonicalRevision}'.`
        ]),
        trustStatus: 'UNPROVEN'
      };
    }

    if (
      expectedBinding?.canonicalArtifactHash !== undefined &&
      parsed.canonicalArtifactHash !== expectedBinding.canonicalArtifactHash.trim().toLowerCase()
    ) {
      return {
        ok: false,
        persistenceStatus: 'PERSISTED',
        status: 'ARTIFACT_HASH_MISMATCH',
        errors: Object.freeze([
          `Artifact hash mismatch for '${evidenceId}': stored '${parsed.canonicalArtifactHash}', expected '${expectedBinding.canonicalArtifactHash}'.`
        ]),
        trustStatus: 'UNPROVEN'
      };
    }

    return {
      ok: true,
      persistenceStatus: 'PERSISTED',
      status:
        parsed.verificationState === 'VERIFIED'
          ? 'VERIFIED_INTEGRITY_UNPROVEN_TRUST'
          : 'UNPROVEN',
      record: EvidenceEnvelopeFactory.deepFreeze(parsed),
      errors: Object.freeze([]),
      trustStatus: 'UNPROVEN'
    };
  }

  public listEntries(): {
    ok: boolean;
    persistenceStatus: CanonicalPersistenceStatus;
    entries: readonly PersistentIndexEntry[];
    errors: readonly string[];
  } {
    const avail = this.ensureAvailable();
    if (!avail.ok) {
      return {
        ok: false,
        persistenceStatus: 'UNAVAILABLE',
        entries: Object.freeze([]),
        errors: Object.freeze([avail.reason])
      };
    }
    const idxRes = this.readIndexFromDisk();
    if (!idxRes.ok) {
      return {
        ok: false,
        persistenceStatus: 'FAILED',
        entries: Object.freeze([]),
        errors: Object.freeze([idxRes.error])
      };
    }
    return {
      ok: true,
      persistenceStatus: 'PERSISTED',
      entries: Object.freeze([...idxRes.index.entries]),
      errors: Object.freeze([])
    };
  }

  private findOrphanedTempFiles(): string[] {
    const temps: string[] = [];
    try {
      if (fs.existsSync(this.storageDir)) {
        for (const f of fs.readdirSync(this.storageDir)) {
          if (f.startsWith('.tmp-')) {
            temps.push(path.join(this.storageDir, f));
          }
        }
      }
      if (fs.existsSync(this.recordsDir)) {
        for (const f of fs.readdirSync(this.recordsDir)) {
          if (f.startsWith('.tmp-')) {
            temps.push(path.join(this.recordsDir, f));
          }
        }
      }
    } catch {
      // ignore read errors
    }
    return temps;
  }

  /**
   * Verifies the entire on-disk hash chain, every persisted record, and detects orphans/temp artifacts.
   */
  public verifyChain(): ChainVerificationReport {
    const avail = this.ensureAvailable();
    if (!avail.ok) {
      return {
        persistenceStatus: 'UNAVAILABLE',
        valid: false,
        recordCount: 0,
        headDigest: GENESIS_DIGEST,
        errors: Object.freeze([avail.reason]),
        orphanedRecordFiles: Object.freeze([]),
        orphanedTempFiles: Object.freeze([])
      };
    }

    const errors: string[] = [];
    const orphanedTempFiles = this.findOrphanedTempFiles();
    const idxRes = this.readIndexFromDisk();
    if (!idxRes.ok) {
      return {
        persistenceStatus: 'FAILED',
        valid: false,
        recordCount: 0,
        headDigest: GENESIS_DIGEST,
        errors: Object.freeze([idxRes.error]),
        orphanedRecordFiles: Object.freeze([]),
        orphanedTempFiles: Object.freeze(orphanedTempFiles)
      };
    }

    const index = idxRes.index;
    const indexedIds = new Set<string>();
    let expectedPrevious = GENESIS_DIGEST;

    for (let i = 0; i < index.entries.length; i++) {
      const entry = index.entries[i];
      const expectedSeq = i + 1;
      if (entry.sequence !== expectedSeq) {
        errors.push(`Sequence break at position ${i}: expected ${expectedSeq}, got ${entry.sequence}.`);
      }
      if (entry.previousRecordDigest !== expectedPrevious) {
        errors.push(`Chain break at '${entry.evidenceId}': expected previousRecordDigest '${expectedPrevious}', got '${entry.previousRecordDigest}'.`);
      }
      if (indexedIds.has(entry.evidenceId)) {
        errors.push(`Duplicate evidenceId '${entry.evidenceId}' in index.json.`);
      }
      indexedIds.add(entry.evidenceId);

      const recRes = this.getById(entry.evidenceId);
      if (!recRes.ok) {
        errors.push(`Record '${entry.evidenceId}' failed verification: ${recRes.errors.join('; ')}`);
      }
      expectedPrevious = entry.recordDigest;
    }

    if (index.headDigest !== expectedPrevious) {
      errors.push(`Index headDigest mismatch: stored '${index.headDigest}', computed '${expectedPrevious}'.`);
    }

    const orphanedRecordFiles: string[] = [];
    try {
      for (const f of fs.readdirSync(this.recordsDir)) {
        if (f.startsWith('.tmp-') || !f.endsWith('.json')) {
          continue;
        }
        const id = f.slice(0, -'.json'.length);
        if (!indexedIds.has(id)) {
          orphanedRecordFiles.push(f);
          errors.push(`Orphaned unindexed record file detected: '${f}'.`);
        }
      }
    } catch (err: unknown) {
      errors.push(`Failed to scan records directory: ${err instanceof Error ? err.message : String(err)}`);
    }

    return {
      persistenceStatus: errors.length === 0 ? 'PERSISTED' : 'FAILED',
      valid: errors.length === 0,
      recordCount: index.recordCount,
      headDigest: index.headDigest,
      errors: Object.freeze(errors),
      orphanedRecordFiles: Object.freeze(orphanedRecordFiles),
      orphanedTempFiles: Object.freeze(orphanedTempFiles)
    };
  }

  /**
   * Cleans up stale temp staging files left behind by interrupted writes and re-verifies the committed chain.
   * Never commits or promotes partial temp files.
   */
  public recover(): RecoveryReport {
    const avail = this.ensureAvailable();
    if (!avail.ok) {
      return {
        persistenceStatus: 'UNAVAILABLE',
        cleanedTempFiles: Object.freeze([]),
        chainReport: {
          persistenceStatus: 'UNAVAILABLE',
          valid: false,
          recordCount: 0,
          headDigest: GENESIS_DIGEST,
          errors: Object.freeze([avail.reason]),
          orphanedRecordFiles: Object.freeze([]),
          orphanedTempFiles: Object.freeze([])
        }
      };
    }

    const temps = this.findOrphanedTempFiles();
    const cleanedTempFiles: string[] = [];
    for (const tmp of temps) {
      try {
        fs.unlinkSync(tmp);
        cleanedTempFiles.push(path.basename(tmp));
      } catch {
        // leave if unremovable; verifyChain will report it
      }
    }

    const chainReport = this.verifyChain();
    return {
      persistenceStatus: chainReport.persistenceStatus,
      cleanedTempFiles: Object.freeze(cleanedTempFiles),
      chainReport
    };
  }

  public getStatus(): AuthorityStatusReport {
    const chain = this.verifyChain();
    return {
      persistenceStatus: chain.persistenceStatus,
      backend: 'NODE_FS_ATOMIC_APPEND_ONLY',
      externalDatabaseConfigured: false,
      trustAuthorityConfigured: false,
      storageDir: this.storageDir,
      recordCount: chain.recordCount,
      chainValid: chain.valid,
      orphanedTempFiles: chain.orphanedTempFiles.length,
      errors: chain.errors
    };
  }
}
