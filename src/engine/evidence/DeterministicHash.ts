import { pureSha256 } from '../../polyfills/crypto';

/**
 * Deterministic cryptographic SHA-256 hash utility for engineering evidence and reproducibility.
 * Ensures consistent output for identical object structures regardless of key order.
 */

export function generateDeterministicHashSync(obj: unknown): string {
  const str = stringifyDeterministic(obj);
  return pureSha256(str);
}

function stringifyDeterministic(obj: unknown): string {
  if (obj === null || typeof obj !== 'object') {
    return JSON.stringify(obj);
  }

  if (Array.isArray(obj)) {
    return '[' + obj.map(stringifyDeterministic).join(',') + ']';
  }

  const record = obj as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return '{' + keys.map(k => `${JSON.stringify(k)}:${stringifyDeterministic(record[k])}`).join(',') + '}';
}
