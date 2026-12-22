import {
  pgTable,
  serial,
  text,
  integer,
  timestamp,
  jsonb,
  index
} from 'drizzle-orm/pg-core';

/**
 * Authenticated application users linked to Firebase Auth UID.
 * Roles are server-controlled and never trusted from client claims.
 */
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  role: text('role').notNull().default('VIEWER'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Append-only, SHA-256 hash-chained immutable evidence ledger.
 * Note: Database persistence NEVER escalates cryptographic trustStatus beyond 'UNPROVEN'
 * until verified by an external PKI/KMS/HSM authority.
 */
export const evidenceRecords = pgTable(
  'evidence_records',
  {
    id: serial('id').primaryKey(),
    sequence: integer('sequence').notNull().unique(),
    evidenceId: text('evidence_id').notNull().unique(),
    evidenceType: text('evidence_type').notNull(),
    canonicalRevision: text('canonical_revision').notNull(),
    canonicalArtifactHash: text('canonical_artifact_hash').notNull(),
    verificationState: text('verification_state').notNull(),
    trustStatus: text('trust_status').notNull().default('UNPROVEN'),
    evidenceDigest: text('evidence_digest').notNull(),
    previousRecordDigest: text('previous_record_digest').notNull(),
    recordDigest: text('record_digest').notNull().unique(),
    envelopeJson: jsonb('envelope_json').notNull(),
    createdByUid: text('created_by_uid').notNull(),
    persistedAtIso: text('persisted_at_iso').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_evidence_revision').on(table.canonicalRevision),
    index('idx_evidence_artifact_hash').on(table.canonicalArtifactHash),
  ]
);

/**
 * Durable history of collision acceptance gate evaluations.
 */
export const gateReports = pgTable(
  'gate_reports',
  {
    id: serial('id').primaryKey(),
    reportKey: text('report_key').notNull().unique(),
    phase: text('phase').notNull(),
    resultsJson: jsonb('results_json').notNull(),
    sha256: text('sha256').notNull(),
    persistenceStatus: text('persistence_status').notNull().default('PERSISTED'),
    executedByUid: text('executed_by_uid').notNull(),
    savedAtIso: text('saved_at_iso').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_gate_reports_phase').on(table.phase)]
);

/**
 * Durable collision evaluation execution records.
 */
export const collisionRecords = pgTable(
  'collision_records',
  {
    id: serial('id').primaryKey(),
    executionId: text('execution_id').notNull().unique(),
    domain: text('domain').notNull(),
    documentId: text('document_id').notNull(),
    documentRevision: integer('document_revision').notNull(),
    provenanceHash: text('provenance_hash').notNull(),
    inputJson: jsonb('input_json').notNull(),
    resultJson: jsonb('result_json').notNull(),
    createdByUid: text('created_by_uid').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_collision_document').on(table.documentId)]
);

/**
 * Verifiable SHA-256 backup/snapshot manifests supporting idempotent restore and audit trails.
 * trustStatus stays strictly 'UNPROVEN' until signed externally via KMS/HSM.
 */
export const backupManifests = pgTable('backup_manifests', {
  id: serial('id').primaryKey(),
  backupId: text('backup_id').notNull().unique(),
  manifestSha256: text('manifest_sha256').notNull(),
  recordCount: integer('record_count').notNull(),
  headDigest: text('head_digest').notNull(),
  gateReportCount: integer('gate_report_count').notNull(),
  collisionRecordCount: integer('collision_record_count').notNull(),
  signatureAlgorithm: text('signature_algorithm').notNull().default('UNSIGNED_SHA256_INTEGRITY_ONLY'),
  signatureEnvelopeJson: jsonb('signature_envelope_json'),
  trustStatus: text('trust_status').notNull().default('UNPROVEN'),
  payloadJson: jsonb('payload_json').notNull(),
  createdByUid: text('created_by_uid').notNull(),
  createdAtIso: text('created_at_iso').notNull(),
  verifiedAtIso: text('verified_at_iso'),
  verificationStatus: text('verification_status').notNull().default('CREATED_UNVERIFIED'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Registry of asymmetric public keys (SPKI PEM only — NEVER private keys).
 * Revocation is strictly monotonic: once REVOKED, a key can never return to ACTIVE or ROTATED.
 */
export const trustedSigningKeys = pgTable(
  'trusted_signing_keys',
  {
    id: serial('id').primaryKey(),
    keyId: text('key_id').notNull().unique(),
    algorithm: text('algorithm').notNull(),
    publicKeyPem: text('public_key_pem').notNull(),
    keyFingerprintSha256: text('key_fingerprint_sha256').notNull().unique(),
    environment: text('environment').notNull(),
    status: text('status').notNull().default('ACTIVE'),
    externalAnchorVerified: text('external_anchor_verified').notNull().default('false'),
    registeredByUid: text('registered_by_uid').notNull(),
    registeredAtIso: text('registered_at_iso').notNull(),
    revokedAtIso: text('revoked_at_iso'),
    revocationReason: text('revocation_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_signing_keys_env_status').on(table.environment, table.status)]
);

/**
 * Anti-rollback monotonic checkpoint ledger aligned with SECP-MONOTONIC-CHECKPOINT-V1.
 * Backed by PostgreSQL transactions + advisory locking; trustStatus stays UNPROVEN until
 * signed by an externally anchored KMS/HSM authority on an independent trust boundary.
 */
export const monotonicCheckpoints = pgTable(
  'monotonic_checkpoints',
  {
    id: serial('id').primaryKey(),
    storeId: text('store_id').notNull(),
    environment: text('environment').notNull(),
    monotonicSequence: integer('monotonic_sequence').notNull(),
    requestId: text('request_id').notNull().unique(),
    ledgerHeadDigest: text('ledger_head_digest').notNull(),
    stateSnapshotDigest: text('state_snapshot_digest').notNull(),
    revocationStateDigest: text('revocation_state_digest').notNull(),
    payloadDigestSha256: text('payload_digest_sha256').notNull(),
    receiptJson: jsonb('receipt_json'),
    trustStatus: text('trust_status').notNull().default('UNPROVEN'),
    committedByUid: text('committed_by_uid').notNull(),
    issuedAtIso: text('issued_at_iso').notNull(),
    validUntilIso: text('valid_until_iso').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_monotonic_store_seq').on(table.storeId, table.environment, table.monotonicSequence),
  ]
);

/**
 * Persistent ledger of signed certificates bound to evidence head digests and registered public keys.
 */
export const signedCertificates = pgTable('signed_certificates', {
  id: serial('id').primaryKey(),
  certificateId: text('certificate_id').notNull().unique(),
  subjectHash: text('subject_hash').notNull(),
  canonicalRevision: text('canonical_revision').notNull(),
  verdict: text('verdict').notNull(),
  evidenceHeadDigest: text('evidence_head_digest').notNull(),
  keyId: text('key_id').notNull(),
  algorithm: text('algorithm').notNull(),
  trustStatus: text('trust_status').notNull().default('UNPROVEN'),
  envelopeJson: jsonb('envelope_json').notNull(),
  issuedByUid: text('issued_by_uid').notNull(),
  issuedAtIso: text('issued_at_iso').notNull(),
  validUntilIso: text('valid_until_iso').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
