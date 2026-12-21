import { pureSha256 } from '../../polyfills/crypto';

export interface SECP080AuditHashChain {
  finalVerdictHash: string;
  chainValid: boolean;
  linkCount: number;
}

export class SECP080CryptographicChain {
  public static buildChain(inputs: unknown): SECP080AuditHashChain {
    const payload = JSON.stringify(inputs);
    const hasInput = typeof payload === 'string' && payload.length > 0 && payload !== 'undefined' && payload !== 'null';
    const finalVerdictHash = hasInput ? pureSha256(payload) : '';
    const linkCount =
      inputs && typeof inputs === 'object' && !Array.isArray(inputs)
        ? Object.keys(inputs as Record<string, unknown>).length
        : Array.isArray(inputs)
          ? inputs.length
          : hasInput
            ? 1
            : 0;

    return {
      finalVerdictHash,
      chainValid: hasInput && /^[0-9a-f]{64}$/.test(finalVerdictHash),
      linkCount
    };
  }
}
