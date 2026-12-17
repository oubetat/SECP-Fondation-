import { CustodyEventType, CustodyStatus } from './types';
import { ChainOfCustodyService } from './ChainOfCustodyService';

export class ChainOfCustodyVerifier {
  public static verifyRecord(record: any): { status: CustodyStatus; errors: string[] } {
    const errors: string[] = [];
    if (!record || !Array.isArray(record.events) || record.events.length === 0) {
      return { status: CustodyStatus.INVALID, errors: ['Missing or empty custody event chain'] };
    }

    let expectedPrevHash = 'GENESIS';
    let isRevoked = false;

    for (let i = 0; i < record.events.length; i++) {
      const ev = record.events[i];
      if (!ev || typeof ev !== 'object') {
        errors.push(`Event at index ${i} is malformed`);
        continue;
      }

      if (ev.previousCustodyHash !== expectedPrevHash) {
        errors.push(
          `Linkage mismatch at event ${i}: expected previousCustodyHash=${expectedPrevHash}, got ${ev.previousCustodyHash}`
        );
      }

      const recomputedHash = ChainOfCustodyService.computeEventHash(ev);
      if (ev.custodyHash !== recomputedHash) {
        errors.push(
          `Hash mismatch at event ${i}: expected ${recomputedHash}, stored ${ev.custodyHash}`
        );
      }

      if (ev.eventType === CustodyEventType.REVOKED || ev.operation === 'REVOKE') {
        isRevoked = true;
      }

      expectedPrevHash = ev.custodyHash;
    }

    if (record.finalHash && record.finalHash !== expectedPrevHash) {
      errors.push(`Final hash mismatch: expected ${expectedPrevHash}, got ${record.finalHash}`);
    }

    if (errors.length > 0) {
      return { status: CustodyStatus.INVALID, errors };
    }

    return {
      status: isRevoked ? CustodyStatus.REVOKED : CustodyStatus.VALID,
      errors: []
    };
  }
}
