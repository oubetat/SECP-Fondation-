# SECP-CERTIFICATION-FAIL-OPEN-CONTAINMENT-001 — Remediation Report

**Final Status:** **`PARTIALLY_VERIFIED`**
- **Target Engines Containment:** Both P0 fail-open certification defects in `ManufacturingCertificateEngine.ts` and `SimulationCertificateEngine.ts` are contained and proven fail-closed via before/after PoCs, 57/57 targeted tests, HardAcceptanceGate164 (18/18), HardAcceptanceGate165 (26/26), `tsc --noEmit` (0 errors), and `vite build` (success).
- **Why `PARTIALLY_VERIFIED` (and not unrestricted closure):** The unmodified P6 integration suite returned `VITEST_P6_EXIT=1` (22/26 passed, 4 failed across `P6-007`, `P6-008`, and `P6-026`) specifically because those pre-existing test fixtures call `createSimulationCertificate` **without** a `keyPair` and previously relied on the removed synthetic `KEY-INTERNAL`/`SIG-...` fallback. Those test files were intentionally left unmodified rather than weakening security enforcement or altering assertions out of scope.

---

# Security Summary

**Reviewed Files**: 6 (`ManufacturingCertificateEngine.ts`, `SimulationCertificateEngine.ts`, `HardAcceptanceGate164.ts`, `HardAcceptanceGate165.ts`, `manufacturingTypes.ts`, `simulationTypes.ts`)
**Issues Resolved**: 4 (2 P0 verification fail-open defects + 2 synthetic `KEY-INTERNAL` issuance fallbacks)

### Issues Resolved
| Area | File | Original Line(s) | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Default-True Signature Flag | `src/engine/certification/ManufacturingCertificateEngine.ts` | 509–544 | `signatureVerified` initialized to `true`; omitting `trustedPublicKeys` skipped verification and returned `CERTIFIED` (level 6). | Critical (P0) | Fixed | Defaulted `signatureVerified` to `'UNPROVEN'`; rejected missing signature or `KEY-INTERNAL` as `false`; rejected missing/empty `trustedPublicKeys` and missing `signedMetadata` as `'UNPROVEN'`; required `signatureVerified === true` for `CERTIFIED`; set `integrityVerified`/`provenanceVerified` to `false` and `certificateLevel` to `0` otherwise. |
| Synthetic `KEY-INTERNAL` Issuance | `src/engine/certification/ManufacturingCertificateEngine.ts` | 317–325 | Omitting `keyPair` synthesized `SIG-<hash>` with `KEY-INTERNAL` and still returned `CERTIFIED` (level 6). | Critical (P0) | Fixed | Removed synthetic fallback; required real signing via `AttestationSigner.sign()` with `status === 'AVAILABLE'`; returns `UNPROVEN` (or `INVALID` if policy failed), `level: 0`, and skips registry/metadata storage on failure. |
| Permissive `!== false` Verification | `src/engine/certification/SimulationCertificateEngine.ts` | 556–591 | Accepted `signatureVerified === 'UNPROVEN'` (including missing `trustedPublicKeys` and matching `KEY-INTERNAL` prefix) as `CERTIFIED` (level 5) with `integrityVerified: true`. | Critical (P0) | Fixed | Rejected `KEY-INTERNAL` as `false`; rejected missing/empty `trustedPublicKeys` as `'UNPROVEN'`; replaced `signatureVerified !== false` with `signatureVerified === true`; distinguished `INVALID` vs `UNPROVEN`; kept `integrityVerified: false` and `certificationLevel: 0` on non-`CERTIFIED`. |
| Synthetic `KEY-INTERNAL` Issuance | `src/engine/certification/SimulationCertificateEngine.ts` | 340–352 | Omitting `keyPair` synthesized `SIG-<hash>` with `KEY-INTERNAL` and returned `success: true`, `CERTIFIED` (level 5). | Critical (P0) | Fixed | Removed synthetic fallback; missing `keyPair` yields `success: false`, `UNPROVEN`, `level: 0`; failed signing with a supplied key or policy/registry error yields `REJECTED`, `level: 0` (preserving `P6-001:701` contract). |

### Direct Dependency Updated
- **`src/engine/certification/HardAcceptanceGate164.ts:287` (`SEC-164-02`):** Passed `trustedPublicKeys: { [this.keyPair.keyId]: this.keyPair.publicKey }` (already created on line 51 and used to sign on line 268) so legitimate gate verification executes real signature checking. No assertions weakened.

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Real Cryptographic Verification | `src/engine/attestation/AttestationSigner.ts` | Uses Node.js `crypto` HMAC-SHA256 (`timingSafeEqual`), ECDSA-P256-SHA256, and ED25519; no hardcoded keys or synthetic pass paths. |
| Integrity Cannot Override Signature | Both engines | `integrityVerified` is computed strictly as `nonSignatureVerified && signatureVerified === true`. |
| Gate & Adversarial Regression Coverage | `HardAcceptanceGate164`, `HardAcceptanceGate165`, `CertificationFailOpenContainment.test.ts` | 18/18, 26/26, and 14/14 passing. |

---

## PoC Verification (Before vs After)

Full raw JSON outputs preserved in `baseline_before.json` and `after_patch.json`.

| Engine | Scenario | Before Patch | After Patch |
|---|---|---|---|
| `ManufacturingCertificateEngine` | `createManufacturingCertificate` without `keyPair` | `success: true`, `CERTIFIED`, level `6`, `KEY-INTERNAL` | `success: false`, `UNPROVEN`, level `0`, `signingKeyId: ""` |
| `ManufacturingCertificateEngine` | `verifyManufacturingCertificate` without `trustedPublicKeys` | `CERTIFIED`, `signatureVerified: true`, `integrityVerified: true`, level `6` | `UNPROVEN`, `signatureVerified: "UNPROVEN"`, `integrityVerified: false`, level `0` |
| `ManufacturingCertificateEngine` | `verifyManufacturingCertificate` with empty `trustedPublicKeys: {}` | `INVALID`, `signatureVerified: "UNPROVEN"`, `integrityVerified: false` | `UNPROVEN`, `signatureVerified: "UNPROVEN"`, `integrityVerified: false` |
| `ManufacturingCertificateEngine` | `verifyManufacturingCertificate` with valid key & signature | (not isolated in before JSON) | `CERTIFIED`, `signatureVerified: true`, `integrityVerified: true`, level `6` |
| `SimulationCertificateEngine` | `createSimulationCertificate` without `keyPair` | `success: true`, `CERTIFIED`, level `5`, `KEY-INTERNAL` | `success: false`, `UNPROVEN`, level `0`, `signingKeyId: ""` |
| `SimulationCertificateEngine` | `verifySimulationCertificate` without `trustedPublicKeys` | `CERTIFIED`, `signatureVerified: "UNPROVEN"`, `integrityVerified: true`, level `5` | `UNPROVEN`, `signatureVerified: "UNPROVEN"`, `integrityVerified: false`, level `0` |
| `SimulationCertificateEngine` | `verifySimulationCertificate` with `KEY-INTERNAL` + valid trusted key | `CERTIFIED`, `signatureVerified: "UNPROVEN"`, `integrityVerified: true`, level `5` | `INVALID`, `signatureVerified: false`, `integrityVerified: false`, level `0` |
| `SimulationCertificateEngine` | `verifySimulationCertificate` with wrong trusted key | `INVALID`, `signatureVerified: false`, `integrityVerified: false` | `INVALID`, `signatureVerified: false`, `integrityVerified: false` |
| `SimulationCertificateEngine` | `verifySimulationCertificate` with valid key & signature | (not isolated in before JSON) | `CERTIFIED`, `signatureVerified: true`, `integrityVerified: true`, level `5` |

---

## Remaining Limitations & Follow-Up Work (Out of Scope)

1. **Legacy unsigned P6 test fixtures (4 failing assertions, left unmodified):**
   - `src/verification/p6/P6-007-FEMEvidence.test.ts` (`P6-007-A` line 102, `P6-007-D` line 137)
   - `src/verification/p6/P6-008-CFDEvidence.test.ts` (`P6-008-A` line 143)
   - `src/verification/p6/P6-026-ProductionCertification.test.ts` (`P6-026-A` line 73)
   Each must be updated in a separate test-fixture task to supply a real `SigningKeyPair` (matching `P6-001` and `HardAcceptanceGate164`).
2. **Optional non-signature manifest fields in `verifyManufacturingCertificate` / `verifySimulationCertificate`:** Both methods still default individual manifest flags (`inputVerified`, `toolpathVerified`, etc.) to `true` when optional context objects are omitted (note: `signatureVerified` is strictly fail-closed). Tightening optional manifest requirements should be addressed separately if callers always pass complete context.
3. **Previously logged P1/P2 findings remain unchanged (out of scope):**
   - `ResultCertificationEngine.ts`: optional `currentVerification`/`currentAttestation`/`currentPolicy`, hardcoded `'HMAC-SHA256'` verification (line 555), `expectedEvidenceHash` referencing `evidenceId` (lines 616/661), `exportCertificate` returning `'AUTHENTIC'` on signature presence (line 747).
   - `EngineeringTruthCertificateVerifier.ts:59`: direct string comparison `===` (requires signature type and verification design review).
   - `SECPProductionCertificationEngine`: hardcoded values and `gitCommit`.
   - Production PKI/HSM integration absent; tests use ephemeral generated keys.
   - Pre-existing OpenSSL `ERR_OSSL_UNSUPPORTED` stderr warnings in `P6-001`/`P6-002`.
   - `.git` absent in workspace.
