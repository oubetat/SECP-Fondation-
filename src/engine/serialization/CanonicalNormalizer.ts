import {
  BigIntRepresentation,
  CanonicalNode
} from './CanonicalSerializationTypes';
import {
  CircularReferenceError,
  InvalidCanonicalStructureError,
  NonFiniteNumberError,
  PrototypePollutionAttemptError,
  UndefinedInArrayError,
  UnsupportedTypeError
} from './CanonicalSerializationErrors';

const FORBIDDEN_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);
const MAX_NORMALIZATION_DEPTH = 512;

export class CanonicalNormalizer {
  public static normalize(input: unknown): CanonicalNode {
    if (input === undefined) {
      throw new UnsupportedTypeError('Root value cannot be undefined in canonical serialization.');
    }
    const ancestors = new Set<object>();
    return this.normalizeNode(input, ancestors, 0);
  }

  private static normalizeNode(
    value: unknown,
    ancestors: Set<object>,
    depth: number
  ): CanonicalNode {
    if (depth > MAX_NORMALIZATION_DEPTH) {
      throw new InvalidCanonicalStructureError(
        `Maximum canonical normalization depth (${MAX_NORMALIZATION_DEPTH}) exceeded.`
      );
    }

    if (value === null) {
      return null;
    }

    if (typeof value === 'boolean') {
      return value;
    }

    if (typeof value === 'string') {
      return value.normalize('NFC');
    }

    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        throw new NonFiniteNumberError(`Non-finite number (${String(value)}) is forbidden in canonical output.`);
      }
      return Object.is(value, -0) ? 0 : value;
    }

    if (typeof value === 'bigint') {
      const marker: BigIntRepresentation = {
        $type: 'bigint',
        $value: value.toString(10)
      };
      return Object.freeze(marker);
    }

    if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'undefined') {
      throw new UnsupportedTypeError(`Unsupported value type '${typeof value}' in canonical serialization.`);
    }

    if (value instanceof Date) {
      const time = value.getTime();
      if (!Number.isFinite(time)) {
        throw new NonFiniteNumberError('Invalid Date instance cannot be canonicalized.');
      }
      return value.toISOString().normalize('NFC');
    }

    if (
      value instanceof RegExp ||
      value instanceof Map ||
      value instanceof Set ||
      value instanceof WeakMap ||
      value instanceof WeakSet ||
      value instanceof Error ||
      value instanceof Promise ||
      value instanceof ArrayBuffer ||
      ArrayBuffer.isView(value)
    ) {
      throw new UnsupportedTypeError(
        `Unsupported built-in object type '${value.constructor?.name ?? 'Object'}' in canonical serialization.`
      );
    }

    if (typeof value !== 'object') {
      throw new UnsupportedTypeError(`Unsupported value type '${typeof value}' in canonical serialization.`);
    }

    if (ancestors.has(value)) {
      throw new CircularReferenceError('Circular reference detected during canonical normalization.');
    }

    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        const normalizedItems: CanonicalNode[] = [];
        for (let i = 0; i < value.length; i++) {
          if (!(i in value) || value[i] === undefined) {
            throw new UndefinedInArrayError(`Undefined or sparse element at array index ${i} is forbidden.`);
          }
          normalizedItems.push(this.normalizeNode(value[i], ancestors, depth + 1));
        }
        return Object.freeze(normalizedItems);
      }

      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) {
        throw new UnsupportedTypeError(
          `Unsupported class instance '${proto?.constructor?.name ?? 'Unknown'}' in canonical serialization.`
        );
      }

      const ownNames = Object.getOwnPropertyNames(value);
      for (const rawKey of ownNames) {
        const nfcKey = rawKey.normalize('NFC');
        if (FORBIDDEN_KEYS.has(rawKey) || FORBIDDEN_KEYS.has(nfcKey)) {
          throw new PrototypePollutionAttemptError(`Forbidden property key '${rawKey}' blocked.`);
        }
      }

      const record = value as Record<string, unknown>;
      const keyMap = new Map<string, string>();
      for (const rawKey of Object.keys(record)) {
        const nfcKey = rawKey.normalize('NFC');
        if (FORBIDDEN_KEYS.has(rawKey) || FORBIDDEN_KEYS.has(nfcKey)) {
          throw new PrototypePollutionAttemptError(`Forbidden property key '${rawKey}' blocked.`);
        }
        if (keyMap.has(nfcKey)) {
          throw new InvalidCanonicalStructureError(`Duplicate property key after NFC normalization: '${nfcKey}'.`);
        }
        if (record[rawKey] !== undefined) {
          keyMap.set(nfcKey, rawKey);
        }
      }

      const sortedNormalizedKeys = Array.from(keyMap.keys()).sort((a, b) =>
        a < b ? -1 : a > b ? 1 : 0
      );

      const normalizedObj: Record<string, CanonicalNode> = {};
      for (const normKey of sortedNormalizedKeys) {
        const rawKey = keyMap.get(normKey)!;
        const normalizedVal = this.normalizeNode(record[rawKey], ancestors, depth + 1);
        Object.defineProperty(normalizedObj, normKey, {
          value: normalizedVal,
          enumerable: true,
          configurable: true,
          writable: true
        });
      }

      return Object.freeze(normalizedObj);
    } finally {
      ancestors.delete(value);
    }
  }
}
