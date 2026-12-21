/**
 * PATCH-SECP-067: Production Continuity & Disaster Recovery Types
 * Defines the core models for industrial state recovery and continuity governance.
 */

export type ProductionState = 'NOMINAL' | 'DEGRADED' | 'SUSPENDED' | 'CRITICAL_OUTAGE' | 'RECOVERING' | 'FAILOVER_ACTIVE';

export type IncidentSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type RecoveryStrategy = 'WARM_BOOT' | 'COLD_BOOT' | 'FAILOVER' | 'ROLLBACK' | 'MANUAL_INTERVENTION';

export type ContinuityDecision = 'CONTINUE_NOMINAL' | 'TRIGGER_FAILOVER' | 'INITIATE_RECOVERY' | 'SUSPEND_PRODUCTION' | 'ESCALATE_TO_ENGINEERING';

export type BackupPayloadVersion = 'SECP-BACKUP-PAYLOAD-V1';

export type BackupHashAlgorithm = 'SHA-256';

export type BackupSignatureAlgorithm = 'ED25519' | 'ECDSA-P256-SHA256';

export type BackupTrustScope = 'PRODUCTION_TRUSTED' | 'TEST_ONLY' | 'UNPROVEN' | 'UNAVAILABLE' | 'REJECTED';

export interface ProductionStateSnapshot {
  timestamp: string;
  state: ProductionState;
  activeWorkOrders: string[];
  machineStates: Record<string, string>;
  controlHash: string; // FIPS 180-4 SHA-256 hex digest of the control logic state
}

export interface ContinuityPlan {
  planId: string;
  name: string;
  version: string;
  rtoTargetSeconds: number; // Recovery Time Objective
  rpoTargetSeconds: number; // Recovery Point Objective
  strategies: Record<string, RecoveryStrategy>;
  lastTestedAt: string;
}

export interface ContinuityTrigger {
  triggerId: string;
  source: string;
  severity: IncidentSeverity;
  incidentType: 'HARDWARE_FAILURE' | 'SOFTWARE_CORRUPTION' | 'TELEMETRY_LOSS' | 'POWER_OUTAGE' | 'CYBER_SECURITY';
  detectedAt: string;
  evidenceHash: string;
}

export interface RecoveryExecutionRecord {
  executionId: string;
  triggerId: string;
  strategy: RecoveryStrategy;
  startTime: string;
  endTime?: string;
  stepsExecuted: string[];
  backupReference?: string;
  success: boolean;
  actualRtoSeconds?: number;
}

export interface BackupMetadata {
  backupId: string;
  timestamp: string;
  snapshotHash: string;
  integritySignature: string;
  /**
   * Informational caller-visible flag only. BackupIntegrityEngine NEVER trusts
   * caller-supplied `isVerified: true` as proof of cryptographic validity.
   */
  isVerified: boolean;
  formatVersion?: BackupPayloadVersion | string;
  hashAlgorithm?: BackupHashAlgorithm | string;
  signatureAlgorithm?: BackupSignatureAlgorithm | string;
  publicKeyId?: string;
  producerId?: string;
  signedAt?: string;
  payloadDigestSha256?: string;
  metadata?: Record<string, unknown>;
  trustScope?: BackupTrustScope;
  isProductionAuthoritative?: boolean;
}

export interface ContinuityProvenanceRecord {
  recordId: string;
  incidentId: string;
  recoveryId: string;
  evidenceRootHash: string;
  signedBy: string;
  immutableSignature: string;
  timestamp: string;
}

export interface ContinuityPackage {
  packageId: string;
  snapshot: ProductionStateSnapshot;
  trigger: ContinuityTrigger;
  recovery: RecoveryExecutionRecord;
  backup: BackupMetadata;
  provenance: ContinuityProvenanceRecord;
}
