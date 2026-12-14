/**
 * Browser-safe Crypto Polyfill for SECP Industrial OS
 * Provides FIPS 180-4 SHA-256/HMAC-SHA256, timing-safe comparison, CSPRNG helpers,
 * and fail-closed asymmetric shims when a secure runtime primitive is unavailable.
 */

import { Buffer } from './buffer';

const SHA256_K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function toUint8Array(data: unknown, encoding?: string): Uint8Array {
  if (typeof data === 'string') {
    if (encoding && encoding !== 'utf8' && encoding !== 'utf-8') {
      return new Uint8Array(Buffer.from(data, encoding as any));
    }
    return new TextEncoder().encode(data);
  }
  if (data instanceof Uint8Array) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  throw new TypeError('CRYPTO_INVALID_INPUT: Expected string or binary buffer input.');
}

function assertSha256Algorithm(algorithm: string, kind: 'hash' | 'hmac'): void {
  const normalized = String(algorithm || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (normalized !== 'sha256') {
    throw new Error(`CRYPTO_UNSUPPORTED_RUNTIME: Unsupported ${kind} algorithm '${algorithm}'. Only SHA-256 is supported.`);
  }
}

// FIPS 180-4 compliant SHA-256 implementation in pure JS/TS
function sha256(input: string | Uint8Array): Uint8Array {
  const bytes = typeof input === 'string'
    ? new TextEncoder().encode(input)
    : (input instanceof Uint8Array ? input : new Uint8Array(input));

  // FIPS 180-4 5.1.1: append 0x80, zero pad, then 64-bit big-endian bit length
  const totalBytes = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(totalBytes);
  padded.set(bytes, 0);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const bitLenHi = Math.floor(bytes.length / 0x20000000) >>> 0;
  const bitLenLo = (bytes.length << 3) >>> 0;
  view.setUint32(totalBytes - 8, bitLenHi, false);
  view.setUint32(totalBytes - 4, bitLenLo, false);

  let h0 = 0x6a09e667 | 0;
  let h1 = 0xbb67ae85 | 0;
  let h2 = 0x3c6ef372 | 0;
  let h3 = 0xa54ff53a | 0;
  let h4 = 0x510e527f | 0;
  let h5 = 0x9b05688c | 0;
  let h6 = 0x1f83d9ab | 0;
  let h7 = 0x5be0cd19 | 0;

  const w = new Int32Array(64);

  for (let blockOffset = 0; blockOffset < totalBytes; blockOffset += 64) {
    for (let t = 0; t < 16; t++) {
      w[t] = view.getInt32(blockOffset + t * 4, false);
    }
    for (let t = 16; t < 64; t++) {
      const w15 = w[t - 15];
      const w2 = w[t - 2];
      const gamma0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const gamma1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[t] = (w[t - 16] + gamma0 + w[t - 7] + gamma1) | 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let j = 0; j < 64; j++) {
      const ch = (e & f) ^ (~e & g);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const sigma0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const sigma1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const temp1 = (h + sigma1 + ch + SHA256_K[j] + w[j]) | 0;
      const temp2 = (sigma0 + maj) | 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }

    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
    h5 = (h5 + f) | 0;
    h6 = (h6 + g) | 0;
    h7 = (h7 + h) | 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setInt32(0, h0, false);
  outView.setInt32(4, h1, false);
  outView.setInt32(8, h2, false);
  outView.setInt32(12, h3, false);
  outView.setInt32(16, h4, false);
  outView.setInt32(20, h5, false);
  outView.setInt32(24, h6, false);
  outView.setInt32(28, h7, false);
  return out;
}

export class Hash {
  private chunks: Uint8Array[] = [];

  constructor(public algorithm: string = 'sha256') {
    assertSha256Algorithm(algorithm, 'hash');
  }

  public update(data: any, encoding?: string): Hash {
    if (
      typeof data === 'string' ||
      data instanceof Uint8Array ||
      ArrayBuffer.isView(data) ||
      data instanceof ArrayBuffer
    ) {
      this.chunks.push(toUint8Array(data, encoding));
    } else if (data && typeof data === 'object') {
      this.chunks.push(new TextEncoder().encode(JSON.stringify(data)));
    }
    return this;
  }

  public digest(encoding: 'hex' | 'binary' | 'base64' | string = 'hex'): any {
    const totalLen = this.chunks.reduce((acc, c) => acc + c.length, 0);
    const combined = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of this.chunks) {
      combined.set(chunk, offset);
      offset += chunk.length;
    }

    const hashed = sha256(combined);

    if (encoding === 'hex') {
      return Array.from(hashed)
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
    }
    if (encoding === 'base64') {
      let binary = '';
      for (let i = 0; i < hashed.length; i++) {
        binary += String.fromCharCode(hashed[i]);
      }
      return btoa(binary);
    }
    return Buffer.from(hashed);
  }
}

export function pureSha256(data: string | Uint8Array): string {
  const hashed = sha256(data);
  return Array.from(hashed).map(b => b.toString(16).padStart(2, '0')).join('');
}

export function createHash(algorithm: string = 'sha256'): Hash {
  return new Hash(algorithm);
}

export class Hmac {
  private ipad: Uint8Array;
  private opad: Uint8Array;
  private chunks: Uint8Array[] = [];

  constructor(key: string | Uint8Array | Buffer) {
    const blockSize = 64; // SHA-256 block size
    let keyBytes = toUint8Array(key);

    if (keyBytes.length > blockSize) {
      keyBytes = sha256(keyBytes);
    }

    const k = new Uint8Array(blockSize);
    k.set(keyBytes);

    this.ipad = new Uint8Array(blockSize);
    this.opad = new Uint8Array(blockSize);

    for (let i = 0; i < blockSize; i++) {
      this.ipad[i] = k[i] ^ 0x36;
      this.opad[i] = k[i] ^ 0x5c;
    }
  }

  public update(data: any, encoding?: string): Hmac {
    this.chunks.push(toUint8Array(data, encoding));
    return this;
  }

  public digest(encoding: 'hex' | 'binary' | 'base64' | string = 'hex'): any {
    const totalLen = this.chunks.reduce((acc, c) => acc + c.length, 0);
    const m = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of this.chunks) {
      m.set(chunk, offset);
      offset += chunk.length;
    }

    const inner = new Uint8Array(this.ipad.length + m.length);
    inner.set(this.ipad);
    inner.set(m, this.ipad.length);
    const innerHash = sha256(inner);

    const outer = new Uint8Array(this.opad.length + innerHash.length);
    outer.set(this.opad);
    outer.set(innerHash, this.opad.length);
    const result = sha256(outer);

    if (encoding === 'hex') {
      return Array.from(result)
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
    }
    if (encoding === 'base64') {
      let binary = '';
      for (let i = 0; i < result.length; i++) {
        binary += String.fromCharCode(result[i]);
      }
      return btoa(binary);
    }
    return Buffer.from(result);
  }
}

export function createHmac(algorithm: string, key: any): Hmac {
  assertSha256Algorithm(algorithm, 'hmac');
  return new Hmac(key);
}

export function timingSafeEqual(a: Buffer | Uint8Array, b: Buffer | Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a[i] ^ b[i];
  }
  return result === 0;
}

export function randomBytes(size: number): Buffer {
  if (!Number.isInteger(size) || size < 0) {
    throw new RangeError(`CRYPTO_INVALID_ARGUMENT: randomBytes size must be a non-negative integer, received ${size}.`);
  }
  if (typeof globalThis === 'undefined' || !globalThis.crypto || typeof globalThis.crypto.getRandomValues !== 'function') {
    throw new Error('CRYPTO_UNSUPPORTED_RUNTIME: Cryptographically secure random source (crypto.getRandomValues) is unavailable.');
  }
  const arr = new Uint8Array(size);
  const maxChunk = 65536;
  for (let offset = 0; offset < size; offset += maxChunk) {
    const slice = arr.subarray(offset, Math.min(offset + maxChunk, size));
    globalThis.crypto.getRandomValues(slice);
  }
  return Buffer.from(arr);
}

export function randomUUID(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(randomBytes(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createSign(algorithm: string): {
  update: (data?: unknown, encoding?: string) => any;
  sign: (...args: unknown[]) => never;
} {
  return {
    update() {
      return this;
    },
    sign(): never {
      throw new Error(`CRYPTO_UNSUPPORTED_RUNTIME: Asymmetric signing ('${algorithm}') is not supported in browser polyfill runtime.`);
    }
  };
}

export function createVerify(algorithm: string): {
  update: (data?: unknown, encoding?: string) => any;
  verify: (...args: unknown[]) => never;
} {
  return {
    update() {
      return this;
    },
    verify(): never {
      throw new Error(`CRYPTO_UNSUPPORTED_RUNTIME: Asymmetric signature verification ('${algorithm}') is not supported in browser polyfill runtime.`);
    }
  };
}

export function generateKeyPairSync(type: string, _options?: unknown): never {
  throw new Error(`CRYPTO_UNSUPPORTED_RUNTIME: Synchronous keypair generation ('${type}') is not supported in browser polyfill runtime.`);
}

const cryptoPolyfill = {
  pureSha256,
  createHash,
  createHmac,
  timingSafeEqual,
  randomBytes,
  randomUUID,
  createSign,
  createVerify,
  generateKeyPairSync,
  Buffer
};

export default cryptoPolyfill;
