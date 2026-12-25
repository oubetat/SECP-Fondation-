/**
 * SECP Industrial OS — Hash Utility
 * Provides a portable hash function that works in both Node.js and Browser/Vitest environments.
 * Replaces dependencies on Node.js 'crypto' module for simple integrity checks.
 */

import { pureSha256 } from '../../polyfills/crypto';

export class HashUtility {
  /**
   * Deterministic FIPS 180-4 SHA-256 hash function.
   * Works identically in both Node.js and Browser/Vitest environments.
   */
  public static computeHash(content: string): string {
    return pureSha256(content);
  }

  /**
   * Computes a 64-character lowercase hexadecimal SHA-256 digest.
   */
  public static sha256(content: string): string {
    return pureSha256(content);
  }

  /**
   * Computes a 64-character lowercase hexadecimal SHA-256 digest over raw bytes.
   */
  public static sha256Bytes(bytes: Uint8Array): string {
    return pureSha256(bytes);
  }

  /**
   * Deterministic SHA-256 digest over multiple numeric arrays and optional scalar header.
   * Quantizes finite values cleanly without JSON.stringify overhead.
   */
  public static hashNumericArrays(header: string, arrays: readonly ArrayLike<number>[], scale = 0): string {
    const headerBytes = new TextEncoder().encode(header);
    let totalCount = 0;
    for (let a = 0; a < arrays.length; a++) {
      totalCount += arrays[a].length;
    }
    const buffer = new ArrayBuffer(headerBytes.length + (arrays.length + totalCount) * 8);
    const u8 = new Uint8Array(buffer);
    u8.set(headerBytes, 0);
    const view = new DataView(buffer, headerBytes.length);
    let offset = 0;
    for (let a = 0; a < arrays.length; a++) {
      const arr = arrays[a];
      view.setFloat64(offset, arr.length, true);
      offset += 8;
      for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        const normalized = Number.isFinite(v)
          ? (v === 0 ? 0 : (scale > 0 ? Math.round(v * scale) / scale : v))
          : (Number.isNaN(v) ? Number.NaN : v);
        view.setFloat64(offset, normalized, true);
        offset += 8;
      }
    }
    return pureSha256(u8);
  }
}
