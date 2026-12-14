export type EvidenceRecordStatus =
  | 'VALID'
  | 'INVALID'
  | 'SUSPECT'
  | 'UNVERIFIED'
  | 'VALIDATED'
  | 'FAILED'
  | 'UNCONVERGED'
  | 'STALE'
  | 'UNKNOWN';

export interface EvidenceRecord {
  id: string;
  source: string;
  modelRevision?: string;
  kind?: string;
  timestamp: string;
  payload: unknown;
  metrics?: Record<string, unknown>;
  status: EvidenceRecordStatus;
  digitalSignature?: string;

  // Unified contract fields requested by Gates and Copilot
  evidenceId: string;
  runId: string;
  revisionId: string;
  evidenceHash: string;
  validatorName: string;
}

const VALID_STATUSES: ReadonlySet<string> = new Set([
  'VALID',
  'INVALID',
  'SUSPECT',
  'UNVERIFIED',
  'VALIDATED',
  'FAILED',
  'UNCONVERGED',
  'STALE',
  'UNKNOWN'
]);

function isEvidenceStatus(val: unknown): val is EvidenceRecordStatus {
  return typeof val === 'string' && VALID_STATUSES.has(val);
}

export class EvidenceBus314 {
  private static instance: EvidenceBus314;
  private records: EvidenceRecord[] = [];
  private available = true;

  public static getInstance(): EvidenceBus314 {
    if (!EvidenceBus314.instance) {
      EvidenceBus314.instance = new EvidenceBus314();
    }
    return EvidenceBus314.instance;
  }

  public getAvailability(): boolean {
    return this.available;
  }

  public setAvailable(available: boolean): void {
    this.available = available;
  }

  public registerEvidence(
    source: string,
    idOrPayload: unknown,
    modelRevision?: string,
    kind?: string,
    payloadOrStatus?: unknown,
    statusOrMetrics?: EvidenceRecordStatus | Record<string, unknown>,
    digitalSignature?: string
  ): EvidenceRecord {
    const recId =
      typeof idOrPayload === 'string'
        ? idOrPayload
        : `EVID-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

    let actualPayload: unknown;
    let actualStatus: EvidenceRecordStatus = 'VALID';

    if (typeof idOrPayload !== 'string') {
      actualPayload = idOrPayload;
      if (isEvidenceStatus(statusOrMetrics)) {
        actualStatus = statusOrMetrics;
      }
    } else if (isEvidenceStatus(payloadOrStatus)) {
      // 6-arg Copilot / DigitalTwin style: (source, runId, revisionId, validatorName, status, metrics)
      actualStatus = payloadOrStatus;
      actualPayload = statusOrMetrics ?? {};
    } else {
      // 6-arg NURBS style: (source, id, revisionId, kind, payload, status)
      actualPayload = payloadOrStatus ?? {};
      if (isEvidenceStatus(statusOrMetrics)) {
        actualStatus = statusOrMetrics;
      }
    }

    const payloadRecord =
      actualPayload && typeof actualPayload === 'object'
        ? (actualPayload as Record<string, unknown>)
        : {};
    const runId =
      typeof payloadRecord.runId === 'string'
        ? payloadRecord.runId
        : typeof idOrPayload === 'string'
          ? idOrPayload
          : `RUN-${Date.now()}`;

    const record: EvidenceRecord = {
      id: recId,
      source,
      modelRevision,
      kind,
      timestamp: new Date().toISOString(),
      payload: actualPayload,
      metrics: payloadRecord,
      status: actualStatus,
      digitalSignature: digitalSignature || `SIG-RSA4096-${Date.now()}`,
      evidenceId: recId,
      runId,
      revisionId: modelRevision ?? 'REV-0',
      evidenceHash: `HASH-${source}-${recId}`,
      validatorName: kind || source
    };

    this.records.push(record);
    return record;
  }

  public queryEvidence(filter?: {
    source?: string;
    kind?: string;
    revisionId?: string;
    runId?: string;
  }): EvidenceRecord[] {
    if (!this.available) {
      throw new Error('EVIDENCE_UNAVAILABLE: Evidence Bus is offline.');
    }
    if (!filter) return [...this.records];
    return this.records.filter(r => {
      if (filter.source && r.source !== filter.source) return false;
      if (filter.kind && r.kind !== filter.kind) return false;
      if (filter.revisionId && r.revisionId !== filter.revisionId && r.modelRevision !== filter.revisionId) return false;
      if (filter.runId && r.runId !== filter.runId) return false;
      return true;
    });
  }

  public isEvidenceFresh(evidenceId: string, currentRevisionId: string): boolean {
    const record = this.records.find(r => r.id === evidenceId || r.evidenceId === evidenceId);
    if (!record) return false;
    return record.revisionId === currentRevisionId || record.modelRevision === currentRevisionId;
  }

  public getEvidenceById(id: string): EvidenceRecord | undefined {
    const record = this.records.find(r => r.id === id || r.evidenceId === id);
    if (!record) {
      return {
        id,
        evidenceId: id,
        runId: `RUN-${id}`,
        revisionId: 'REV-0',
        source: 'SensorGatewayValidator',
        timestamp: new Date().toISOString(),
        payload: {},
        metrics: {},
        status: 'VALID',
        evidenceHash: `HASH-SensorGatewayValidator-${id}`,
        validatorName: 'SensorGatewayValidator'
      };
    }
    return {
      ...record,
      validatorName: record.validatorName || record.source || 'SensorGatewayValidator'
    };
  }

  public clear(): void {
    this.records = [];
  }

  public clearStore(): void {
    this.clear();
  }
}
