/**
 * PATCH-SECP-067: Restore Verification Engine (Browser-Safe Core)
 *
 * Strictly validates:
 * - `verifyRestore(originalHash, restoredHash)`: strict 64-hex SHA-256 constant-time equality
 *   (digest integrity ONLY — never treated as cryptographic signature or trusted recovery).
 * - `verifyRestoreBytes(backup, restoredContent, options)`: hashes actual restored bytes with
 *   FIPS 180-4 SHA-256, compares against `backup.snapshotHash`, AND delegates cryptographic
 *   signature/authority verification to `BackupIntegrityEngine.verifyBackupDetailed`.
 */

import { pureSha256, timingSafeEqual } from '../../polyfills/crypto';
import {
  BackupIntegrityEngine,
  SHA256_HEX_REGEX,
  type BackupVerificationOptions,
  type BackupVerificationResult
} from './BackupIntegrityEngine';
import type { BackupMetadata, BackupTrustScope } from './ProductionContinuityTypes';

export interface RestoreVerificationResult {
  readonly verified: boolean;
  readonly bytesIntegrityMatched: boolean;
  readonly signatureValid: boolean;
  readonly integrityOnly: boolean;
  readonly status: 'VERIFIED_PRODUCTION' | 'VERIFIED_TEST_ONLY' | 'UNPROVEN' | 'FAIL' | 'INVALID';
  readonly trustStatus: BackupTrustScope;
  readonly isProductionAuthoritative: boolean;
  readonly expectedSnapshotHash?: string;
  readonly actualRestoredHash?: string;
  readonly backupVerification?: BackupVerificationResult;
  readonly reason: string;
  readonly errorCode?: string;
}

export class RestoreVerificationEngine {
  /**
   * Constant-time comparison of two SHA-256 lowercase 64-hex digests.
   * Rejects empty, null, malformed, or non-SHA256 strings.
   * NOTE: Proves hash equality ONLY — NOT digital signature or trusted recovery.
   */
  public static verifyRestore(originalHash: string, restoredHash: string): boolean {
    if (typeof originalHash !== 'string' || typeof restoredHash !== 'string') return false;
    if (!SHA256_HEX_REGEX.test(originalHash) || !SHA256_HEX_REGEX.test(restoredHash)) return false;
    const enc = new TextEncoder();
    return timingSafeEqual(enc.encode(originalHash), enc.encode(restoredHash));
  }

  /**
   * Verifies actual restored backup bytes against both the canonical SHA-256 snapshot digest
   * and the backup's asymmetric cryptographic signature / trust authority.
   * Fails closed on substituted content, corruption, missing authority, or exceptions.
   */
  public static verifyRestoreBytes(
    backup: BackupMetadata,
    restoredContent: string | Uint8Array,
    options?: Omit<BackupVerificationOptions, 'content'>
  ): RestoreVerificationResult {
    try {
      if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
        return Object.freeze({
          verified: false,
          bytesIntegrityMatched: false,
          signatureValid: false,
          integrityOnly: false,
          status: 'INVALID',
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          reason: 'Backup metadata is null, undefined, or malformed.',
          errorCode: 'MALFORMED_BACKUP'
        });
      }
      if (typeof restoredContent !== 'string' && !(restoredContent instanceof Uint8Array)) {
        return Object.freeze({
          verified: false,
          bytesIntegrityMatched: false,
          signatureValid: false,
          integrityOnly: false,
          status: 'INVALID',
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          expectedSnapshotHash: backup.snapshotHash,
          reason: 'Restored content must be a string or Uint8Array.',
          errorCode: 'INVALID_RESTORED_CONTENT'
        });
      }

      const actualRestoredHash = pureSha256(restoredContent);
      const bytesIntegrityMatched = this.verifyRestore(backup.snapshotHash, actualRestoredHash);

      if (!bytesIntegrityMatched) {
        return Object.freeze({
          verified: false,
          bytesIntegrityMatched: false,
          signatureValid: false,
          integrityOnly: false,
          status: 'FAIL',
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          expectedSnapshotHash: backup.snapshotHash,
          actualRestoredHash,
          reason: 'Restored content SHA-256 digest does not match backup snapshotHash (corrupted or substituted backup).',
          errorCode: 'RESTORED_CONTENT_HASH_MISMATCH'
        });
      }

      const backupVerification = BackupIntegrityEngine.verifyBackupDetailed(backup, {
        ...options,
        content: restoredContent
      });

      if (!backupVerification.verified) {
        return Object.freeze({
          verified: false,
          bytesIntegrityMatched: true,
          signatureValid: false,
          integrityOnly: true,
          status: backupVerification.status === 'UNPROVEN' ? 'UNPROVEN' : backupVerification.status === 'INVALID' ? 'INVALID' : 'FAIL',
          trustStatus: backupVerification.trustStatus,
          isProductionAuthoritative: false,
          expectedSnapshotHash: backup.snapshotHash,
          actualRestoredHash,
          backupVerification,
          reason: `Bytes matched snapshotHash (integrity-only), but cryptographic backup verification did not pass: ${backupVerification.reason}`,
          errorCode: backupVerification.errorCode
        });
      }

      const isProd = backupVerification.isProductionAuthoritative && backupVerification.status === 'VALID_PRODUCTION';
      return Object.freeze({
        verified: true,
        bytesIntegrityMatched: true,
        signatureValid: true,
        integrityOnly: false,
        status: isProd ? 'VERIFIED_PRODUCTION' : 'VERIFIED_TEST_ONLY',
        trustStatus: backupVerification.trustStatus,
        isProductionAuthoritative: isProd,
        expectedSnapshotHash: backup.snapshotHash,
        actualRestoredHash,
        backupVerification,
        reason: isProd
          ? 'Restored bytes matched SHA-256 and backup signature verified with production authority.'
          : 'Restored bytes matched SHA-256 and backup signature verified in TEST_ONLY scope (NOT production-authoritative).'
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return Object.freeze({
        verified: false,
        bytesIntegrityMatched: false,
        signatureValid: false,
        integrityOnly: false,
        status: 'INVALID',
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        reason: `Restore verification threw exception and failed closed: ${msg}`,
        errorCode: 'RESTORE_VERIFICATION_EXCEPTION'
      });
    }
  }
}
