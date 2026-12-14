import { CanonicalNormalizer } from './CanonicalNormalizer';
import { CanonicalNode, CanonicalSerializationValidationResult } from './CanonicalSerializationTypes';

function stringifyCanonicalNode(node: CanonicalNode): string {
  if (node === null) {
    return 'null';
  }
  if (typeof node === 'boolean') {
    return node ? 'true' : 'false';
  }
  if (typeof node === 'number') {
    return Object.is(node, -0) ? '0' : node.toString();
  }
  if (typeof node === 'string') {
    return JSON.stringify(node);
  }
  if (Array.isArray(node)) {
    return `[${node.map((item) => stringifyCanonicalNode(item)).join(',')}]`;
  }
  const obj = node as Record<string, CanonicalNode>;
  const keys = Object.keys(obj).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stringifyCanonicalNode(obj[k])}`).join(',')}}`;
}

export class CanonicalSerializationValidator {
  public static validateCanonicalString(canonicalString: string): CanonicalSerializationValidationResult {
    const errors: string[] = [];

    if (typeof canonicalString !== 'string' || canonicalString.length === 0) {
      return {
        valid: false,
        errors: ['Canonical string must be a non-empty string.']
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(canonicalString);
    } catch (err: unknown) {
      return {
        valid: false,
        errors: [`Invalid JSON in canonical string: ${err instanceof Error ? err.message : String(err)}`]
      };
    }

    try {
      const normalized = CanonicalNormalizer.normalize(parsed);
      const expected = stringifyCanonicalNode(normalized);
      if (expected !== canonicalString) {
        errors.push('Canonical string does not match normalized key order, whitespace, or value representation.');
      }
    } catch (err: unknown) {
      errors.push(err instanceof Error ? err.message : String(err));
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }
}
