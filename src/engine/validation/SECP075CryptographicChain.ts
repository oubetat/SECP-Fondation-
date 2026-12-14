import { pureSha256 } from '../../polyfills/crypto';

export interface SECPChainBlock {
  index: number;
  timestamp: string;
  step: string;
  payloadDescription: string;
  data: any;
  previousHash: string;
  stepHash: string;
  hash: string;
  cumulativeChainHash: string;
}

export interface SECP075AuditHashChain {
  isValidChain: boolean;
  finalChainHash: string;
  links: SECPChainBlock[];
}

export class SECP075CryptographicChain {
  private chain: SECPChainBlock[] = [];

  constructor() {
    const step = 'GENESIS';
    const data = 'Genesis Block';
    const previousHash = '0';
    const stepHash = SECP075CryptographicChain.hashString(
      SECP075CryptographicChain.canonicalStringify({ index: 0, step, data })
    );
    const hash = SECP075CryptographicChain.hashString(`${previousHash}->${step}:${stepHash}`);
    this.chain = [
      {
        index: 0,
        timestamp: '2026-01-01T00:00:00.000Z',
        step,
        payloadDescription: 'Genesis block',
        data,
        previousHash,
        stepHash,
        hash,
        cumulativeChainHash: hash
      }
    ];
  }

  public addBlock(data: any): SECPChainBlock {
    const previousBlock = this.chain[this.chain.length - 1];
    const index = this.chain.length;
    const step = `BLOCK_${index}`;
    const stepHash = SECP075CryptographicChain.hashString(
      SECP075CryptographicChain.canonicalStringify({ index, step, data })
    );
    const hash = SECP075CryptographicChain.hashString(
      `${previousBlock.hash}->${step}:${stepHash}`
    );
    const newBlock: SECPChainBlock = {
      index,
      timestamp: new Date().toISOString(),
      step,
      payloadDescription: `Chain block ${index}`,
      data,
      previousHash: previousBlock.hash,
      stepHash,
      hash,
      cumulativeChainHash: hash
    };
    this.chain.push(newBlock);
    return newBlock;
  }

  public getLatestBlock(): SECPChainBlock {
    return this.chain[this.chain.length - 1];
  }

  public validateChain(): boolean {
    if (!Array.isArray(this.chain) || this.chain.length === 0) return false;
    let prevHash = '0';
    for (let i = 0; i < this.chain.length; i++) {
      const block = this.chain[i];
      if (!block || block.index !== i || block.previousHash !== prevHash) return false;
      const expectedStepHash = SECP075CryptographicChain.hashString(
        SECP075CryptographicChain.canonicalStringify({ index: i, step: block.step, data: block.data })
      );
      if (block.stepHash !== expectedStepHash) return false;
      const expectedHash = SECP075CryptographicChain.hashString(
        `${prevHash}->${block.step}:${expectedStepHash}`
      );
      if (block.hash !== expectedHash || block.cumulativeChainHash !== expectedHash) return false;
      prevHash = expectedHash;
    }
    return true;
  }

  private static canonicalStringify(value: unknown): string {
    if (value === null) return 'null';
    if (value === undefined) return 'null';
    if (typeof value === 'number') {
      if (Object.is(value, -0)) return '0';
      return Number.isFinite(value) ? JSON.stringify(value) : JSON.stringify(String(value));
    }
    if (typeof value === 'boolean' || typeof value === 'string') {
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
      return '[' + value.map(item => this.canonicalStringify(item)).join(',') + ']';
    }
    if (typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj)
        .filter(k => obj[k] !== undefined)
        .sort();
      return (
        '{' +
        keys.map(k => JSON.stringify(k) + ':' + this.canonicalStringify(obj[k])).join(',') +
        '}'
      );
    }
    return JSON.stringify(String(value));
  }

  // Cryptographic SHA-256 helper
  public static hashString(str: string): string {
    return pureSha256(String(str));
  }

  public static buildHashChain(payload: any): SECP075AuditHashChain {
    const links: SECPChainBlock[] = [];
    let prevHash = '0';
    const stages = [
      {
        step: 'INPUTS',
        payloadDescription: 'Stage 1: Inputs verification',
        data: payload?.inputs ?? payload ?? null
      },
      {
        step: 'MESH',
        payloadDescription: 'Stage 2: Mesh topology check',
        data: payload?.mesh ?? null
      },
      {
        step: 'MATERIAL',
        payloadDescription: 'Stage 3: Material compliance check',
        data: payload?.material ?? null
      },
      {
        step: 'BCS',
        payloadDescription: 'Stage 4: Boundary conditions audit',
        data: payload?.bcs ?? null
      },
      {
        step: 'MATRIX_SUMMARY',
        payloadDescription: 'Stage 5: Matrix summary recomputation',
        data: payload?.matrixSummary ?? null
      },
      {
        step: 'METRICS',
        payloadDescription: 'Stage 6: Spectral metrics check',
        data: payload?.metrics ?? null
      },
      {
        step: 'VERDICT',
        payloadDescription: 'Stage 7: Forensic verdict seal',
        data: payload?.verdict ?? null
      }
    ];

    for (let i = 0; i < stages.length; i++) {
      const stage = stages[i];
      const stepHash = this.hashString(
        this.canonicalStringify({ index: i, step: stage.step, data: stage.data })
      );
      const cumulativeChainHash = this.hashString(`${prevHash}->${stage.step}:${stepHash}`);
      links.push({
        index: i,
        timestamp: new Date().toISOString(),
        step: stage.step,
        payloadDescription: stage.payloadDescription,
        data: stage.data,
        previousHash: prevHash,
        stepHash,
        hash: cumulativeChainHash,
        cumulativeChainHash
      });
      prevHash = cumulativeChainHash;
    }

    const finalChainHash = `SECP075-CHAIN-${prevHash}`;
    const chain: SECP075AuditHashChain = {
      isValidChain: false,
      finalChainHash,
      links
    };
    chain.isValidChain = this.verifyChainIntegrity(chain);
    return chain;
  }

  public static verifyChainIntegrity(chain: SECP075AuditHashChain): boolean {
    if (!chain || !Array.isArray(chain.links) || chain.links.length !== 7) return false;
    let prevHash = '0';
    for (let i = 0; i < 7; i++) {
      const block = chain.links[i];
      if (!block || typeof block !== 'object') return false;
      if (block.index !== i) return false;
      if (typeof block.step !== 'string' || block.step.length === 0) return false;
      if (block.previousHash !== prevHash) return false;

      const expectedStepHash = this.hashString(
        this.canonicalStringify({ index: i, step: block.step, data: block.data })
      );
      if (block.stepHash !== expectedStepHash) return false;

      const expectedCumulative = this.hashString(`${prevHash}->${block.step}:${expectedStepHash}`);
      if (block.hash !== expectedCumulative) return false;
      if (block.cumulativeChainHash !== expectedCumulative) return false;

      prevHash = expectedCumulative;
    }
    return chain.finalChainHash === `SECP075-CHAIN-${prevHash}`;
  }
}
