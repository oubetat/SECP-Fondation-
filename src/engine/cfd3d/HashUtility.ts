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
}
