import { pureSha256 } from '../../../polyfills/crypto';
import { EngineeringEvidenceRecord } from './types';
import { EvidenceCanonicalizer } from './EvidenceCanonicalizer';

/**
 * Cryptographic SHA-256 hashing utilities for the Engineering Evidence Ledger.
 * Note: SHA-256 digests establish content integrity only — NOT asymmetric PKI signatures.
 */
export class EvidenceHasher {
  public static readonly GENESIS_PREVIOUS_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

  public static sha256(input: string): string {
    return pureSha256(input);
  }

  public static generateStableEvidenceId(
    engineeringObjectId: string,
    objectRevision: string,
    evidenceType: string,
    producerIdentity: string,
    payloadHash: string
  ): string {
    const payload = `${engineeringObjectId}:${objectRevision}:${evidenceType}:${producerIdentity}:${payloadHash}`;
    return `EVID-${this.sha256(payload)}`;
  }

  public static hashPayload(payload: unknown): string {
    const canon = EvidenceCanonicalizer.canonicalize(payload);
    return `sha256-payload-${this.sha256(canon)}`;
  }

  public static hashRecord(record: EngineeringEvidenceRecord): string {
    const payload = `${record.evidenceType}|${record.engineeringObjectId}|${record.objectRevision}|${record.payloadHash}`;
    return `sha256-record-${this.sha256(payload)}`;
  }

  public static hashEntry(entryHashInput: string): string {
    return `sha256-entry-${this.sha256(entryHashInput)}`;
  }

  public static hashObject(payload: unknown): string {
    return this.hashPayload(payload);
  }

  public static hashCanonicalRecord(record: EngineeringEvidenceRecord): string {
    return this.hashRecord(record);
  }

  public static hashLedgerEntry(
    sequenceNumber: number,
    evidenceId: string,
    canonicalRecordHash: string,
    previousEntryHash: string
  ): string {
    const input = `${sequenceNumber}|${evidenceId}|${canonicalRecordHash}|${previousEntryHash}`;
    return this.hashEntry(input);
  }
}
