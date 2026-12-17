import { EvidenceHasher } from '../evidence/ledger/EvidenceHasher';
import { CanonicalSerializer } from '../serialization/CanonicalSerializer';
import { CustodyEventType } from './types';

export interface CustodyEventSummary {
  eventId?: string;
  eventType?: CustodyEventType | string;
  operation?: string;
  actorId?: string;
  actorType?: string;
  artifactId?: string;
  engineeringIdentity?: string;
  sourceHash?: string;
  resultingHash?: string;
  previousCustodyHash: string;
  custodyHash: string;
  timestamp: string;
  processIdentity?: string;
  softwareVersion?: string;
  environmentFingerprint?: string;
  reason?: string;
}

export interface CustodyRecordSummary {
  custodyId: string;
  artifactId?: string;
  finalHash: string;
  events: CustodyEventSummary[];
}

export class ChainOfCustodyService {
  public static computeEventHash(event: Partial<CustodyEventSummary>): string {
    const canonicalPayload = {
      eventId: event.eventId || '',
      eventType: event.eventType || '',
      operation: event.operation || '',
      actorId: event.actorId || '',
      actorType: event.actorType || '',
      artifactId: event.artifactId || '',
      sourceHash: event.sourceHash || '',
      resultingHash: event.resultingHash || '',
      previousCustodyHash: event.previousCustodyHash || 'GENESIS',
      timestamp: event.timestamp || '',
      reason: event.reason || ''
    };
    const serialized = CanonicalSerializer.serialize(canonicalPayload);
    return EvidenceHasher.sha256(serialized.canonicalString);
  }

  public static createRecord(args: any): CustodyRecordSummary {
    const timestamp = args?.clock?.iso ? args.clock.iso() : new Date().toISOString();
    const eventBase: Partial<CustodyEventSummary> = {
      eventId: args?.eventId || `EV-CUST-0`,
      eventType: args?.eventType || CustodyEventType.CREATED,
      operation: args?.operation || 'CREATED',
      actorId: args?.actorId || 'system',
      actorType: args?.actorType || 'SYSTEM',
      artifactId: args?.artifactId || '',
      engineeringIdentity: args?.engineeringIdentity || '',
      resultingHash: args?.resultingHash || '',
      previousCustodyHash: 'GENESIS',
      timestamp,
      processIdentity: args?.processIdentity,
      softwareVersion: args?.softwareVersion,
      environmentFingerprint: args?.environmentFingerprint
    };
    const custodyHash = this.computeEventHash(eventBase);
    const fullEvent: CustodyEventSummary = {
      ...(eventBase as CustodyEventSummary),
      previousCustodyHash: 'GENESIS',
      custodyHash
    };
    return {
      custodyId: args?.custodyId || `CUST-${custodyHash.slice(0, 12)}`,
      artifactId: args?.artifactId,
      finalHash: custodyHash,
      events: [fullEvent]
    };
  }

  public static appendEvent(record: CustodyRecordSummary, args: any): CustodyRecordSummary {
    const timestamp = args?.clock?.iso ? args.clock.iso() : new Date().toISOString();
    const prevEvents = record?.events ?? [];
    const previousCustodyHash =
      prevEvents.length > 0 ? prevEvents[prevEvents.length - 1].custodyHash : 'GENESIS';

    const eventBase: Partial<CustodyEventSummary> = {
      eventId: args?.eventId || `EV-CUST-${prevEvents.length}`,
      eventType: args?.eventType || CustodyEventType.MODIFIED,
      operation: args?.operation || 'MODIFIED',
      actorId: args?.actorId || 'system',
      actorType: args?.actorType || 'SYSTEM',
      artifactId: args?.artifactId || record?.artifactId || '',
      sourceHash: args?.sourceHash || previousCustodyHash,
      resultingHash: args?.resultingHash || '',
      previousCustodyHash,
      timestamp,
      processIdentity: args?.processIdentity,
      softwareVersion: args?.softwareVersion,
      environmentFingerprint: args?.environmentFingerprint,
      reason: args?.reason
    };
    const custodyHash = this.computeEventHash(eventBase);
    const fullEvent: CustodyEventSummary = {
      ...(eventBase as CustodyEventSummary),
      previousCustodyHash,
      custodyHash
    };
    return {
      ...record,
      finalHash: custodyHash,
      events: [...prevEvents, fullEvent]
    };
  }

  public static revoke(record: CustodyRecordSummary, args: any): CustodyRecordSummary {
    return this.appendEvent(record, {
      ...args,
      eventType: CustodyEventType.REVOKED,
      operation: 'REVOKE',
      reason: args?.reason || 'REVOKED'
    });
  }
}
