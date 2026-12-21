/**
 * SECP Industrial OS v2 — Forensic Engineering Network
 * PATCH-168: Independent Verification Portal Types
 */

import { EngineeringEvidenceRecord, EvidenceLedgerEntry } from '../../evidence/ledger/types';
import { CryptographicAttestation } from '../../attestation/types';
import { EngineeringResultCertificate, ResultCertificateDocument } from '../../certification/types';
import { CustodyRecord } from '../../custody/types';
import { ProvenanceNode, ProvenanceEdge } from '../../provenance/ProvenanceGraphTypes';

export enum VerificationStatus {
  VERIFIED = "VERIFIED",
  FAILED = "FAILED",
  UNPROVEN = "UNPROVEN",
  INCOMPLETE = "INCOMPLETE",
  INVALID = "INVALID",
  TAMPERED = "TAMPERED",
  SIGNATURE_INVALID = "SIGNATURE_INVALID",
  PROVENANCE_BROKEN = "PROVENANCE_BROKEN",
  CHAIN_OF_CUSTODY_BROKEN = "CHAIN_OF_CUSTODY_BROKEN",
  DEPENDENCY_MISMATCH = "DEPENDENCY_MISMATCH",
  SCHEMA_INVALID = "SCHEMA_INVALID",
  INTEGRITY_FAILURE = "INTEGRITY_FAILURE"
}

export interface VerificationFinding {
  readonly code: string;
  readonly message: string;
  readonly severity: 'CRITICAL' | 'WARNING' | 'INFO';
  readonly targetId?: string;
  readonly details?: any;
}

export interface EvidencePackage {
  readonly packageId: string;
  readonly certificate?: ResultCertificateDocument | EngineeringResultCertificate;
  readonly attestations: readonly CryptographicAttestation[];
  readonly evidenceRecords: readonly EngineeringEvidenceRecord[];
  readonly ledgerEntries: readonly EvidenceLedgerEntry[];
  readonly custodyRecords: readonly CustodyRecord[];
  readonly provenanceNodes: readonly ProvenanceNode[];
  readonly provenanceEdges: readonly ProvenanceEdge[];
  readonly artifactIdentities: readonly string[];
  readonly metadata: Record<string, any>;
  readonly manifest: {
    readonly rootArtifactId: string;
    readonly totalEvidenceItems: number;
    readonly timestamp: string;
    readonly sourceSystem: string;
  };
}

export type PortalTrustPolicy = 'PRODUCTION' | 'TEST_ONLY';

export type PortalTrustAuthorityStatus =
  | 'VERIFIED_PRODUCTION_PKI'
  | 'TEST_ONLY_AUTHORITY'
  | 'PRODUCTION_AUTHORITY_UNAVAILABLE';

export type PortalAttestationSignatureStatus =
  | 'VALID_CRYPTO_TEST_ONLY'
  | 'VALID_CRYPTO_PRODUCTION'
  | 'MISSING_SIGNATURE'
  | 'MALFORMED_SIGNATURE'
  | 'INVALID_SIGNATURE'
  | 'UNSUPPORTED_ALGORITHM'
  | 'UNKNOWN_SIGNER'
  | 'EXPIRED_OR_REVOKED_SIGNER'
  | 'SUBJECT_SCOPE_MISMATCH'
  | 'REPLAY_OBJECT_MISMATCH'
  | 'PRODUCTION_AUTHORITY_UNAVAILABLE';

export interface PortalTrustedKey {
  readonly keyId: string;
  readonly algorithm: 'ED25519' | 'ECDSA-P256-SHA256';
  readonly publicKeyPem: string;
  readonly status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  readonly trustTier: 'TEST_ONLY' | 'PRODUCTION_PKI';
  readonly subjectScope?: string;
  readonly expiresAt?: string;
}

export interface PortalVerificationOptions {
  readonly trustPolicy?: PortalTrustPolicy;
  readonly trustedKeys?: readonly PortalTrustedKey[];
  readonly nowIso?: string;
}

export interface AttestationSignatureDetail {
  readonly attestationId: string;
  readonly status: PortalAttestationSignatureStatus;
  readonly cryptoSignatureVerified: boolean;
  readonly signerTrustVerified: boolean;
  readonly productionQualified: boolean;
  readonly trustAuthorityStatus: PortalTrustAuthorityStatus;
  readonly signingKeyId?: string;
  readonly algorithm?: string;
}

export interface IndependentVerificationResult {
  readonly verificationId: string;
  readonly packageId: string;
  readonly overallStatus: VerificationStatus;
  readonly verifiedArtifacts: readonly string[];
  readonly findings: readonly VerificationFinding[];
  readonly cryptographicChecks: {
    readonly hashesMatch: boolean;
    readonly signaturesValid: boolean;
    readonly attestationsVerified: boolean;
    readonly signerTrustVerified: boolean;
    readonly productionQualified: boolean;
  };
  readonly attestationSignatureDetails: readonly AttestationSignatureDetail[];
  readonly trustPolicyUsed: PortalTrustPolicy;
  readonly trustAuthorityStatus: PortalTrustAuthorityStatus;
  readonly productionQualified: boolean;
  readonly provenanceChecks: {
    readonly lineageIntact: boolean;
    readonly dependenciesResolved: boolean;
  };
  readonly chainOfCustodyChecks: {
    readonly chainIntact: boolean;
    readonly transitionsValid: boolean;
  };
  readonly certificateChecks: {
    readonly certificateAuthentic: boolean;
    readonly criteriaMet: boolean;
  };
  readonly timestamp: string;
  readonly verifierVersion: string;
  readonly reportHash: string;
}

export interface IndependentVerificationRequest {
  readonly package: EvidencePackage;
  readonly options?: {
    readonly enforceFullProvenance?: boolean;
    readonly trustPolicy?: PortalTrustPolicy;
    readonly trustedKeys?: readonly PortalTrustedKey[];
  };
}
