import { pureSha256 } from '../../polyfills/crypto';

export interface SECP078AuditHashChain {
  finalVerdictHash: string;
}

export class SECP078CryptographicChain {
  public static buildAuditChain(parentHash: string, inputs: unknown): SECP078AuditHashChain {
    const payload = `${parentHash}:${JSON.stringify(inputs)}`;
    return {
      finalVerdictHash: pureSha256(payload)
    };
  }

  public static verifyChain(
    chain: SECP078AuditHashChain,
    expectedParentHash?: string,
    expectedInputs?: unknown
  ): boolean {
    if (!chain || typeof chain.finalVerdictHash !== 'string') return false;
    if (!/^[0-9a-f]{64}$/.test(chain.finalVerdictHash)) return false;
    if (expectedParentHash !== undefined && expectedInputs !== undefined) {
      const recomputed = this.buildAuditChain(expectedParentHash, expectedInputs).finalVerdictHash;
      return chain.finalVerdictHash === recomputed;
    }
    return true;
  }
}
