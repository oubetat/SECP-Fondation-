/**
 * SECP Industrial OS v2 — Manufacturing Evidence Engine
 * Core Evidence Chain Management (Contained: non-authoritative integrity digest only)
 */

import {
  ManufacturingEvidenceRecord,
  ManufacturingEvidenceContract,
  EvidenceType,
  EvidenceSourceType,
  SourceIdentity,
  EventIdentity,
  ManufacturingEvidenceStatus,
  EvidenceAttestation,
  SignatureStatus,
} from "./types";
import { ManufacturingEvidenceHashPolicy } from "./ManufacturingEvidenceHashPolicy";
import { EvidenceSignatureVerifier } from "./EvidenceSignatureVerifier";

export class ManufacturingEvidenceEngine {
  private records: Map<string, ManufacturingEvidenceRecord> = new Map();
  private chainSequenceCounter = 0;
  private lastEvidenceHash = "GENESIS_EVIDENCE_HASH_0000000000000000000000000000000000000000";
  private signatureVerifier: EvidenceSignatureVerifier;

  constructor(signatureVerifier?: EvidenceSignatureVerifier) {
    this.signatureVerifier = signatureVerifier || new EvidenceSignatureVerifier();
  }

  public getRecordCount(): number {
    return this.records.size;
  }

  public getAllRecords(): ManufacturingEvidenceRecord[] {
    return Array.from(this.records.values()).sort(
      (a, b) => a.contract.chainSequence - b.contract.chainSequence
    );
  }

  public getRecordById(evidenceId: string): ManufacturingEvidenceRecord | undefined {
    return this.records.get(evidenceId);
  }

  /**
   * Capture, normalize, hash, digest-bind, and append an evidence record to the chain.
   * Note: Legacy SHA-256 bindings keep trustStatus='UNPROVEN' and isProductionAuthoritative=false.
   */
  public captureEvidence(params: {
    evidenceId: string;
    evidenceType: EvidenceType;
    evidenceVersion?: string;
    sourceIdentity: SourceIdentity;
    eventIdentity: EventIdentity;
    sourceArtifactId: string;
    sourceRevision: string;
    producerId: string;
    producerType: EvidenceSourceType;
    payload: any;
    context?: any;
    signingKeyRef?: string;
    recordingMode?: "ORIGINAL" | "RETROSPECTIVE";
    forcedChainSequence?: number;
    forcedPreviousHash?: string;
  }): ManufacturingEvidenceRecord {
    if (this.records.has(params.evidenceId)) {
      throw new Error(`Duplicate evidenceId '${params.evidenceId}' is strictly prohibited.`);
    }

    const sequence = params.forcedChainSequence !== undefined
      ? params.forcedChainSequence
      : this.chainSequenceCounter + 1;
    this.chainSequenceCounter = Math.max(this.chainSequenceCounter, sequence);

    const normalizedPayload = ManufacturingEvidenceHashPolicy.normalizeValue(params.payload || {});
    const normalizedContext = ManufacturingEvidenceHashPolicy.normalizeValue(params.context || {});
    const contentHash = ManufacturingEvidenceHashPolicy.computeHash(normalizedPayload);

    const canonicalStructure = {
      evidenceId: params.evidenceId,
      evidenceType: params.evidenceType,
      sourceIdentity: params.sourceIdentity,
      eventIdentity: params.eventIdentity,
      payload: normalizedPayload,
      context: normalizedContext,
    };

    const canonicalHash = ManufacturingEvidenceHashPolicy.computeHash(canonicalStructure);
    const previousHash = params.forcedPreviousHash !== undefined
      ? params.forcedPreviousHash
      : this.lastEvidenceHash;
    const chainHash = ManufacturingEvidenceHashPolicy.computeChainHash(previousHash, canonicalHash, sequence);

    let signature: string | undefined;
    let signingIdentity: string | undefined;
    if (params.signingKeyRef) {
      signingIdentity = params.signingKeyRef;
      signature = EvidenceSignatureVerifier.generateSignature(chainHash, params.signingKeyRef);
    }

    const contract: ManufacturingEvidenceContract = {
      evidenceId: params.evidenceId,
      evidenceType: params.evidenceType,
      evidenceVersion: params.evidenceVersion || "1.0",
      sourceArtifactId: params.sourceArtifactId,
      sourceRevision: params.sourceRevision,
      eventId: params.eventIdentity.eventId,
      eventType: params.eventIdentity.eventType,
      eventTimestamp: params.eventIdentity.eventTimestamp,
      recordedTimestamp: params.eventIdentity.recordedTimestamp || Date.now(),
      producerId: params.producerId,
      producerType: params.producerType,
      contentHash,
      canonicalHash: chainHash,
      previousEvidenceHash: previousHash,
      chainSequence: sequence,
      signature,
      signingIdentity,
      signatureScheme: signature ? "LEGACY_SHA256_INTEGRITY_DIGEST_NON_CRYPTO" : undefined,
      verificationStatus: signature
        ? ManufacturingEvidenceStatus.AUTHENTICITY_UNPROVEN
        : ManufacturingEvidenceStatus.COMPLETE,
      trustStatus: "UNPROVEN",
      isProductionAuthoritative: false,
      cryptographicTrustVerified: false,
      recordingMode: params.recordingMode || "ORIGINAL",
    };

    const record: ManufacturingEvidenceRecord = {
      contract,
      sourceIdentity: params.sourceIdentity,
      eventIdentity: params.eventIdentity,
      payload: normalizedPayload,
      context: normalizedContext,
      attestations: [],
    };

    if (signature) {
      const sigRes = this.signatureVerifier.verifySignature(record);
      if (sigRes.status === SignatureStatus.INVALID || sigRes.status === SignatureStatus.EXPIRED_KEY) {
        contract.verificationStatus = ManufacturingEvidenceStatus.AUTHENTICITY_FAILURE;
        contract.trustStatus = sigRes.trustStatus;
      } else if (sigRes.status !== SignatureStatus.VALID) {
        contract.verificationStatus = ManufacturingEvidenceStatus.AUTHENTICITY_UNPROVEN;
        contract.trustStatus = "UNPROVEN";
      }
    }

    if (params.eventIdentity.eventTimestamp > (params.eventIdentity.recordedTimestamp + 60000)) {
      contract.verificationStatus = ManufacturingEvidenceStatus.INVALID;
      contract.trustStatus = "INVALID";
    }

    this.records.set(params.evidenceId, record);
    this.lastEvidenceHash = chainHash;

    return record;
  }

  public addAttestation(evidenceId: string, attestation: Omit<EvidenceAttestation, "evidenceId">): boolean {
    const record = this.records.get(evidenceId);
    if (!record) return false;

    const fullAttestation: EvidenceAttestation = {
      ...attestation,
      evidenceId,
    };
    record.attestations.push(fullAttestation);
    return true;
  }
}
