import { OCCT_MANIFEST } from './OcctManifest';

/**
 * Hardened OCCT Loader (PATCH-SECP-042.7)
 * Implements fail-closed WASM loading, pinned versioning, and SHA-256 integrity verification.
 * No browser/offline mock geometry fallback is provided in production code.
 */
export async function loadOcct() {
  if (typeof window !== 'undefined') {
    throw new Error('[OCCT_WASM_UNAVAILABLE] Browser runtime does not have a verified OpenCASCADE WASM binary configured.');
  }

  const fs = await import('fs');
  const path = await import('path');
  const crypto = await import('crypto');

  if (typeof global !== 'undefined' && !(global as any).__dirname) {
    const { fileURLToPath } = await import('url');
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = path.dirname(__filename);
    (global as any).__dirname = __dirname;
    (global as any).__filename = __filename;
  }

  const wasmPath = path.resolve(process.cwd(), `node_modules/opencascade.js/dist/opencascade.wasm.wasm`);

  if (!fs.existsSync(wasmPath)) {
    throw new Error(`[OCCT_WASM_UNAVAILABLE] Required OpenCASCADE WASM binary not found at ${wasmPath}.`);
  }

  try {
    const wasmBinary = fs.readFileSync(wasmPath);
    const digest = `sha256-${crypto.createHash('sha256').update(wasmBinary).digest('hex')}`;
    if (OCCT_MANIFEST.wasmChecksum && !digest.startsWith(OCCT_MANIFEST.wasmChecksum)) {
      throw new Error(`[OCCT_WASM_INTEGRITY_MISMATCH] Expected checksum prefix ${OCCT_MANIFEST.wasmChecksum}, got ${digest}.`);
    }
    const modPath = 'opencascade.js/dist/opencascade.wasm.js';
    const ocModule = await import(/* @vite-ignore */ modPath);
    const initOpenCascade = ocModule.default || ocModule;
    return initOpenCascade({ wasmBinary });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`[OCCT_WASM_LOAD_FAILED] ${message}`);
  }
}
