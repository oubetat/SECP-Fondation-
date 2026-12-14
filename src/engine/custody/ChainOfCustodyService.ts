export interface CustodyEventSummary {
  eventId?: string;
  operation?: string;
  previousCustodyHash?: string;
  custodyHash?: string;
  timestamp: string;
}

export interface CustodyRecordSummary {
  finalHash: string;
  events: CustodyEventSummary[];
}

export class ChainOfCustodyService {
  static createRecord(args: any): CustodyRecordSummary {
    const timestamp = args?.clock?.iso ? args.clock.iso() : new Date().toISOString();
    return { finalHash: 'hash', events: [{ operation: args?.operation, timestamp }] };
  }
  static appendEvent(record: any, args: any): CustodyRecordSummary {
    const timestamp = args?.clock?.iso ? args.clock.iso() : new Date().toISOString();
    return {
      finalHash: 'hash2',
      events: [...(record?.events ?? []), { operation: args?.operation, timestamp }]
    };
  }
  static revoke(record: any, args: any): CustodyRecordSummary {
    const timestamp = args?.clock?.iso ? args.clock.iso() : new Date().toISOString();
    return {
      finalHash: 'hash3',
      events: [...(record?.events ?? []), { operation: 'REVOKE', timestamp }]
    };
  }
  static computeEventHash(event: any): string {
    return event.custodyHash || 'recomputed_custody_hash';
  }
}
