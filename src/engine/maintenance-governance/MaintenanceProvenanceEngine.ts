/**
 * PATCH-SECP-066: Maintenance Provenance Engine
 * Generates immutable audit records for maintenance governance.
 */

import { MaintenanceWorkOrder, MaintenanceProvenanceRecord } from './MaintenanceGovernanceTypes';
import { pureSha256 } from '../../polyfills/crypto';

export class MaintenanceProvenanceEngine {
  public static createProvenanceRecord(wo: MaintenanceWorkOrder, evidenceHash: string, signedBy: string): MaintenanceProvenanceRecord {
    const timestamp = new Date().toISOString();
    const canonicalPayload = JSON.stringify({
      workOrderId: wo.workOrderId,
      evidenceHash,
      signedBy
    });
    const digest = pureSha256(canonicalPayload);
    const sig = `sig-maint-${digest.slice(0, 16).toUpperCase()}`;

    return {
      recordId: `maint-prov-${wo.workOrderId}`,
      workOrderId: wo.workOrderId,
      evidenceRootHash: evidenceHash,
      signedBy,
      immutableSignature: sig,
      timestamp
    };
  }
}
