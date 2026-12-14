/**
 * Fail-closed compatibility shim delegating to hardened browser crypto polyfill.
 * Asymmetric signing, verification, and key generation always throw CRYPTO_UNSUPPORTED_RUNTIME.
 */

import { Buffer } from '../polyfills/buffer';
import cryptoPolyfill, {
  Hash,
  Hmac,
  createHash,
  createHmac,
  createSign,
  createVerify,
  generateKeyPairSync,
  pureSha256,
  randomBytes,
  randomUUID,
  timingSafeEqual
} from '../polyfills/crypto';

export function sign(algorithm: unknown, _data?: unknown, _key?: unknown): never {
  throw new Error(
    `CRYPTO_UNSUPPORTED_RUNTIME: One-shot asymmetric signing ('${String(algorithm)}') is not supported in browser shim runtime.`
  );
}

export function verify(algorithm: unknown, _data?: unknown, _key?: unknown, _signature?: unknown): never {
  throw new Error(
    `CRYPTO_UNSUPPORTED_RUNTIME: One-shot asymmetric verification ('${String(algorithm)}') is not supported in browser shim runtime.`
  );
}

export {
  Buffer,
  Hash,
  Hmac,
  createHash,
  createHmac,
  createSign,
  createVerify,
  generateKeyPairSync,
  pureSha256,
  randomBytes,
  randomUUID,
  timingSafeEqual
};

export default {
  ...cryptoPolyfill,
  sign,
  verify
};
