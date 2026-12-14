# Security Summary

This security containment update hardens three core trust and cryptographic boundaries so that test-only, unauthenticated, or tampered inputs fail closed and cannot escalate to production authority:

1. **Cryptographic Polyfill Hardening (`src/polyfills/crypto.ts`, `src/lib/crypto-shim.ts`)**
   - **Resolved Risk**: The browser crypto polyfill previously returned `true` unconditionally from `createVerify().verify()`, produced fake `SECP_SIGNATURE_PROOF_*` tokens from `createSign().sign()`, returned static dummy PEM keys from `generateKeyPairSync()`, fell back to `Math.random()` when `crypto.getRandomValues` or `crypto.randomUUID` was missing, and produced corrupted SHA-256 digests due to sparse schedule arrays and UTF-16 string-length bit counting. An unused sibling module (`src/lib/crypto-shim.ts`) carried the same permissive fallbacks.
   - **Remediation**: Rewrote `sha256()` using dense typed arrays with FIPS 180-4 64-bit big-endian length padding and UTF-8 byte length encoding, rejected unsupported hash/HMAC algorithms, removed all `Math.random()` fallbacks, replaced permissive `createSign`, `createVerify`, and `generateKeyPairSync` shims with fail-closed `CRYPTO_UNSUPPORTED_RUNTIME` errors, and delegated `src/lib/crypto-shim.ts` to the hardened polyfill with matching fail-closed `sign`/`verify` exports.

2. **Metrology Certificate & Release Gate Boundary (`src/engine/quality-metrology/MetrologyEngine.ts`, `src/engine/verification/QualityGate.ts`)**
   - **Resolved Risk**: `MetrologyEngine.issueQualityCertificate()` accepted an unauthenticated `PROD_PHYSICAL` string grade to set `isProdPhysical = true` without an acquisition envelope, instrument calibration record, measured points, or asymmetric signature verification, writing fabricated entries into `authoritativeProductionCertificates`. Downstream, `QualityGate.authorizeRelease()` checked `MetrologyEngine.getCertificate()` rather than the authoritative production store, allowing test-registered certificates (`registerTestCertificateForAdversarialTest`) to pass release checks.
   - **Remediation**: Removed the unauthenticated `PROD_PHYSICAL` fallback, required signed acquisition envelopes, registered calibrated instruments, non-empty measurement points, and verified production trust keys for all physical certificate requests, and enforced `MetrologyEngine.getProductionCertificate()` validation inside `QualityGate.authorizeRelease()`.

3. **Cyber-Physical HIL Harness Cryptographic Verification (`src/engine/trust/CyberPhysicalHILTestHarness.ts`, `src/engine/trust/__tests__/CyberPhysicalHILIntegration.test.ts`)**
   - **Resolved Risk**: `CyberPhysicalHILTestHarness.verifyCyberPhysicalChain()` relied on brittle substring matching (`'FORGED'`, `'UNENROLLED'`, `'UNACCREDITED'`) for signature, machine identity, and certification authority validation, while test pathology checks failed to isolate `TEST_EMULATED` runs from `requireProductionPhysical = true`.
   - **Remediation**: Added real ECDSA keypairs and signature generation/verification across measurement envelopes, machine identities, calibration records, and certification authorities; replaced substring heuristics with cryptographic signature verification, hardware/instrument enrollment checks, key pinning, and CA accreditation/expiry validation; and isolated `TEST_EMULATED` test paths while preserving fail-closed blocking (`NOT_PROVISIONED` / `REJECTED`) whenever production physical authority is requested.

## PoC Verification

Each vulnerability class was verified with automated positive and negative tests before and after remediation:

- **SHA-256 NIST Vector & Permissive Shim PoC**:
  - Verified exact NIST FIPS 180-4 SHA-256 digests across empty string, `"abc"`, `"hello"` (`2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824`), 56-byte and 112-byte multi-block boundaries, multi-byte UTF-8, `Uint8Array`, `Buffer`, and `HMAC-SHA256`.
  - Confirmed `createVerify('SHA256').update('payload').verify(...)`, `createSign('SHA256').update('payload').sign(...)`, `generateKeyPairSync('ec')`, and CSPRNG calls without `globalThis.crypto` all throw `CRYPTO_UNSUPPORTED_RUNTIME`.

- **Unauthenticated Certificate & Gate Bypass PoC**:
  - Confirmed `MetrologyEngine.issueQualityCertificate()` with `evidenceGrade: 'PROD_PHYSICAL'` and no authenticated envelope throws `PROVENANCE_ERROR` and leaves `authoritativeProductionCertificates` empty.
  - Confirmed `MetrologyEngine.registerTestCertificateForAdversarialTest()` with a spoofed `SECP-PROD-*` / `LEVEL_3_PHYSICAL_TELEMETRY` certificate is blocked at `QualityGate.authorizeRelease()` with `RELEASE_DENIED: CERTIFICATE_NOT_AUTHORITATIVE_PRODUCTION`.
  - Confirmed legitimate `LEVEL_3_PHYSICAL_TELEMETRY` sessions backed by provisioned keys in `ProductionTrustRegistry` and ECDSA-signed envelopes authorize cleanly.

- **Non-Substring Forgery, Tampering & Replay PoC**:
  - Confirmed signatures created by an untrusted EC private key (without any `'FORGED'` substring), post-signing point mutations, machine IDs swapped to `'CNC-MILL-EXTERNAL-42'` (without `'UNENROLLED'`), unknown or key-substituted CAs (`'CA-SHADOW-AUTHORITY-99'`, without `'UNACCREDITED'`), `TEST_EMULATED` vs `requireProductionPhysical = true`, unprovisioned `PRODUCTION_PHYSICAL` spoofing, and duplicate acquisition replays are all rejected fail-closed.
