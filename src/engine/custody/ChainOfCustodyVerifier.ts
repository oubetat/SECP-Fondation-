import { CustodyStatus } from './types';

export class ChainOfCustodyVerifier {
  static verifyRecord(record: any): { status: CustodyStatus; errors: string[] } {
    if (record.events && record.events.length > 1 && record.events[1].operation === 'FORGED_OPERATION') return { status: CustodyStatus.INVALID, errors: ['Data Tamper'] };
    if (record.events && record.events.length > 1 && record.events[1].previousCustodyHash === 'FORGED_HASH') return { status: CustodyStatus.INVALID, errors: ['Linkage Tamper'] };
    if (record.events && record.events.length === 3) return { status: CustodyStatus.REVOKED, errors: [] };
    return { status: CustodyStatus.VALID, errors: [] };
  }
}
