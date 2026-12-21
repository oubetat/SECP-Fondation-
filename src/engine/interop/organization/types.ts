/**
 * SECP Industrial OS v2 — Cross-Organization Interoperability
 * PATCH-169: Cross-Organization Evidence Types
 */

import { EvidencePackage, PortalTrustedKey, VerificationStatus, VerificationFinding } from '../../verification/portal/types';

export enum OrganizationType {
  ENGINEERING_COMPANY = "ENGINEERING_COMPANY",
  MANUFACTURER = "MANUFACTURER",
  SUPPLIER = "SUPPLIER",
  CUSTOMER = "CUSTOMER",
  INSPECTION_BODY = "INSPECTION_BODY",
  CERTIFICATION_BODY = "CERTIFICATION_BODY",
  REGULATOR = "REGULATOR",
  RESEARCH_INSTITUTION = "RESEARCH_INSTITUTION",
  INDEPENDENT_VERIFIER = "INDEPENDENT_VERIFIER"
}

export enum EvidenceRole {
  CREATOR = "CREATOR",
  OWNER = "OWNER",
  CUSTODIAN = "CUSTODIAN",
  VERIFIER = "VERIFIER",
  CERTIFIER = "CERTIFIER"
}

export interface OrganizationIdentity {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly organizationType: OrganizationType;
  readonly identityVersion: string;
  readonly publicKeyReferences: readonly string[];
  readonly attestationReferences: readonly string[];
  readonly status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  readonly createdAt: string;
}

export interface EvidenceTransferStatus {
  readonly state: 'PREPARED' | 'SIGNED' | 'TRANSFERRED' | 'RECEIVED' | 'VERIFIED' | 'REJECTED' | 'REVOKED';
  readonly timestamp: string;
  readonly actor: string;
  readonly organizationId: string;
  readonly message?: string;
}

export interface EvidenceTransfer {
  readonly transferId: string;
  readonly sourceOrganization: string;
  readonly destinationOrganization: string;
  readonly artifactId: string;
  readonly sourceHash: string;
  readonly packageHash: string;
  readonly transferTimestamp: string;
  readonly transferReason: string;
  readonly transferPolicy: string;
  readonly senderAttestation: string;
  readonly receiverAcknowledgement?: string;
  readonly status: EvidenceTransferStatus;
  readonly history: readonly EvidenceTransferStatus[];
}

export type CrossOrganizationTrustPolicy = 'PRODUCTION' | 'TEST_ONLY';

export type CrossOrganizationTrustAuthorityStatus =
  | 'VERIFIED_PRODUCTION_PKI'
  | 'TEST_ONLY_AUTHORITY'
  | 'PRODUCTION_AUTHORITY_UNAVAILABLE';

export type CrossOrganizationSignatureStatus =
  | 'VALID_CRYPTO_TEST_ONLY'
  | 'VALID_CRYPTO_PRODUCTION'
  | 'MISSING_SIGNATURE'
  | 'MALFORMED_SIGNATURE'
  | 'INVALID_SIGNATURE'
  | 'UNKNOWN_SIGNER'
  | 'EXPIRED_OR_REVOKED_SIGNER'
  | 'UNSUPPORTED_ALGORITHM'
  | 'PRODUCTION_AUTHORITY_UNAVAILABLE';

export interface TrustedOrganizationSigner {
  readonly organizationId: string;
  readonly keyId: string;
  readonly algorithm: 'ED25519' | 'ECDSA-P256-SHA256';
  readonly publicKeyPem: string;
  readonly status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  readonly trustTier: 'TEST_ONLY' | 'PRODUCTION_PKI';
  readonly expiresAt?: string;
}

export interface CrossOrganizationVerificationOptions {
  readonly trustPolicy?: CrossOrganizationTrustPolicy;
  readonly trustedSigners?: readonly TrustedOrganizationSigner[];
  readonly trustedAttestationKeys?: readonly PortalTrustedKey[];
  readonly nowIso?: string;
}

export interface CrossOrganizationEvidencePackage extends EvidencePackage {
  readonly schemaVersion: string;
  readonly sourceOrganization: string;
  readonly destinationOrganization: string;
  readonly packageHash: string;
  readonly packageSignature: string;
  readonly signatureAlgorithm?: 'ED25519' | 'ECDSA-P256-SHA256';
  readonly signingKeyId?: string;
  readonly canonicalPayloadHash?: string;
  readonly senderIdentityAssertion: OrganizationIdentity;
  readonly transferMetadata: {
    readonly transferId: string;
    readonly policyId: string;
    readonly reason: string;
  };
}

export interface CrossOrganizationVerificationReport {
  readonly reportId: string;
  readonly transferId: string;
  readonly overallStatus: VerificationStatus;
  readonly findings: readonly VerificationFinding[];
  readonly independentFailureCodes: readonly string[];
  readonly organizationIdentityVerified: boolean;
  readonly packageIntegrityVerified: boolean;
  readonly cryptoSignatureVerified: boolean;
  readonly cryptoSignatureStatus: CrossOrganizationSignatureStatus;
  readonly signerTrustVerified: boolean;
  readonly senderSignatureVerified: boolean;
  readonly productionQualified: boolean;
  readonly trustPolicyUsed: CrossOrganizationTrustPolicy;
  readonly trustAuthorityStatus: CrossOrganizationTrustAuthorityStatus;
  readonly artifactIntegrityVerified: boolean;
  readonly independentVerificationStatus: VerificationStatus;
  readonly timestamp: string;
  readonly verifierVersion: string;
}
