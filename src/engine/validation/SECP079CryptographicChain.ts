import { pureSha256 } from '../../polyfills/crypto';

export interface SECP079AuditHashChain {
  finalVerdictHash: string;
  isTamperProof: boolean;
}

export class SECP079CryptographicChain {
  public static buildAuditChain(...args: unknown[]): SECP079AuditHashChain {
    const payload = JSON.stringify(args);
    return {
      finalVerdictHash: pureSha256(payload),
      // An unkeyed SHA-256 digest alone is NOT tamper-proof without asymmetric signing and an external anchor.
      isTamperProof: false
    };
  }
}
