# SECP — P4G-A2 Post-Closure Integrity Register

**Verdict for P4G-A2:** `CLOSED WITH DECLARED LIMITATIONS`  
**Date:** 2026-12-06  
**Snapshot Archive:** `backups/p4g_a2_post_remediation_20261206.tar.gz`  
**Snapshot SHA-256:** `98fb7387366bba2316bcf65aa4c2e9a6cf455ac89d4968e86b87edd7ab1d60b9`  
**Provenance Limitation:** `.git` and the pre-remediation baseline archive are absent in this container; the SHA-256 identifies the post-remediation tarball bytes only and does not independently establish a repository-wide pre/post diff.

---

## 1. Verified Baseline (Do Not Re-Execute Without Code Changes)

| Scope | Result | Notes |
| --- | --- | --- |
| `src/engine/industrial-os/` | **PASS (21/21, 8 files)** | Includes `P4GA2IntegrationProof` (14/14) and `HardAcceptanceGate190–196` |
| `src/engine/sketch/` | **PASS (117/117, 12 files)** | Includes `AuthoritativeSketchCapabilities`, `CanonicalBidirectionalSync`, `ConstraintSolver`, `SketchAdversarial` |
| Regression Suite | **PASS (36/36, 5 files)** | `EngineeringEvidenceLedger`, `AdversarialLedger`, `P6-001-EvidenceAuthority`, `ForensicTruthHardeningProofSuite`, `POST-005-CanonicalTruth` |
| Vite Production Build | **PASS** | `compile_applet` succeeded |
| Scoped TypeScript (`IND_OS`, `EVIDENCE`, `FEATURES`, `SKETCH`, `EngineeringOS.ts`) | **0 errors** | Target remediation scopes clean |
| Modified Prod Files Forbidden Scan | **0 matches** | Zero `: any`, `as any`, `<any>`, `@ts-ignore`, `sk-default` in modified production targets |
| Full-Project TypeScript (`tsc --noEmit`) | **NOT CLEAN (1,450 errors)** | All remaining errors are outside the P4G-A2 target scopes |

---

## 2. Direct Verification Findings on Open Architectural Questions

### A. `EngineeringObjectOS` Persistence Rollback & Restart Recovery (Partial — Gap Confirmed)
Inspection of `src/engine/industrial-os/EngineeringObjectOS.ts` (`captureStateSnapshot` / `restoreStateSnapshot`, lines 846–870) and `src/engine/industrial-os/__tests__/P4GA2IntegrationProof.test.ts` (lines 705–769) confirms:
- **What IS rolled back on `trySaveToPersistence()` failure:** `this.registry`, `this.auditLog`, and `this.revisionLineage`.
- **What is NOT rolled back on `trySaveToPersistence()` failure:**
  1. `EngineeringEventStore.getInstance()` (`eventStore.append(...)` executes before `trySaveToPersistence()` in `register()`, `transitionState()`, `cascadeDependencyInvalidation()`, and `createRevision()`).
  2. `EvidenceBus.getInstance()` (`publishSync(...)` executes before `trySaveToPersistence()` in `register()` and `createRevision()`).
  3. `EngineeringStateMachine.getInstance()` (`initializeState()` / `transition()` execute before `trySaveToPersistence()`).
  4. `this.provenanceGraphBuilder` and `this.identityService` (mutated inside `register()` / `createRevision()` before persistence save).
- **What the current tests verify vs. miss:** `P4GA2IntegrationProof.test.ts` verifies `registry` rollback (`failingOs.get(...) === undefined` on `register()`, status remains `'DRAFT'` on `transitionState()`) and fail-closed rejection of corrupt JSON and non-array `registry` on load. It does **not** yet assert rollback of `revisionLineage`, `auditLog`, `EngineeringEventStore`, `EvidenceBus`, or `EngineeringStateMachine`, nor does `trySaveToPersistence()` use atomic temp-file + `renameSync` or multi-store transactional persistence across restart.

### B. Cryptographic Attestation & Certificate Signing (`ERR_OSSL_UNSUPPORTED` in `P6-001`) — Critical Fail-Open Defect Confirmed
Inspection of `src/verification/p6/P6-001-EvidenceAuthority.test.ts` (lines 643–718), `src/engine/attestation/AttestationSigner.ts` (lines 43–80), `src/engine/attestation/CryptographicAttestationEngine.ts` (lines 179–223), and `src/engine/certification/SimulationCertificateEngine.ts` (lines 334–392, 501–528) confirms:
- `P6-001-H` passes a literal non-PEM placeholder string (`privateKey: 'PRIVATE_KEY_PEM_01'`, `algorithm: 'ECDSA-P256-SHA256'`), causing OpenSSL `ERR_OSSL_UNSUPPORTED` twice (once in `CryptographicAttestationEngine.createAttestation`, once in `SimulationCertificateEngine.createSimulationCertificate`).
- `AttestationSigner.sign()` catches the error and returns `{ signature: '', status: 'UNPROVEN' }`.
- **Fail-open behavior in both engines:**
  1. `CryptographicAttestationEngine.createAttestation()` ignores `signResult.status === 'UNPROVEN'`, records `signature: ''`, sets `status: 'ATTESTED'`, and returns `verdict: 'VALID'`.
  2. `SimulationCertificateEngine.createSimulationCertificate()` ignores `sigRes.status === 'UNPROVEN'`, stores `signature: ''`, and still returns `success: true`, `certificationStatus: 'CERTIFIED'`, `certificationLevel: 5`.
  3. `SimulationCertificateEngine.verifySimulationCertificate()` does not invoke `AttestationSigner.verifySignature()` and **hardcodes `signatureVerified: true`** at line 524.
- **Conclusion:** Certificates/attestations produced in that path are **NOT** cryptographically signed; signing failure currently degrades silently into a trusted `'VALID'` / `'CERTIFIED'` verdict.

### C. CFD Convergence (`MAX_ITERATIONS_REACHED` vs. `forceStabilityPassed=true`)
Inspection of `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` (lines 1549, 1667–1705, 1896) and `src/engine/plm_evidence/IndependentPersistentEvidenceVerifier.ts` (lines 443–466) confirms:
- `forceStabilityPassed` only checks `< 2%` relative change in `Cl` and `Cd` (`clRelChange < 0.02 && cdRelChange < 0.02`), independent of PDE residual convergence (`kResidual`, `epsResidual`, continuity/momentum residuals).
- `IndependentPersistentEvidenceVerifier` and adversarial tests (`CanonicalCadCfdPersistenceAdversarial` T11, `ProcessLevelRecoveryAdversarial` TB-10) explicitly prohibit `MAX_ITERATIONS_REACHED` from receiving `NUMERICAL_QUALIFIED`.
- However, `TurbulenceBattery` / console summaries still print `forceStabilityPassed=true` alongside `MAX_ITERATIONS_REACHED`, and `SimulationCertificateEngine.createSimulationCertificate()` must ensure `convergenceStatus !== 'CONVERGED'` and missing/unconverged PDE residuals cannot be masked by `stabilityStatus: 'STABLE'` (also currently hardcoded `'STABLE'` / `'VERIFIED'` / `'VALIDATED'` at lines 373–375).

---

## 3. Unified Post-Closure Work Queue (Prioritized)

### Priority 1 — Attestation & Certificate Trust Closure (HIGHEST / SECURITY-CRITICAL)
- **Targets:**
  - `src/engine/attestation/CryptographicAttestationEngine.ts`
  - `src/engine/certification/SimulationCertificateEngine.ts`
  - `src/verification/p6/P6-001-EvidenceAuthority.test.ts`
- **Required Closure Criteria:**
  1. When `keyPair` is provided and `AttestationSigner.sign()` returns `status !== 'AVAILABLE'` or empty `signature`, **fail closed**: never return `verdict: 'VALID'` / `status: 'ATTESTED'` or `certificationStatus: 'CERTIFIED'`.
  2. Remove hardcoded `signatureVerified: true` (`SimulationCertificateEngine.ts:524`); verify signature cryptographically via `AttestationSigner.verifySignature(...)` against trusted public keys, returning `false` / `'UNAVAILABLE'` / `'UNPROVEN'` accurately and failing closed on tampered/missing signatures when signature verification is required.
  3. Remove hardcoded `'STABLE'` / `'VERIFIED'` / `'VALIDATED'` certificate fields (`SimulationCertificateEngine.ts:373–375`) and derive them strictly from verified metrics/matrix claims.
  4. Update `P6-001-H` to generate a real ephemeral ECDSA-P256 key pair via `AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', ...)` AND add negative tests proving `ERR_OSSL_UNSUPPORTED` / invalid keys reject certification/attestation.

### Priority 2 — Cross-Component Persistence Transaction & Restart Consistency
- **Targets:** `src/engine/industrial-os/EngineeringObjectOS.ts`, `EngineeringEventStore.ts`, `EvidenceBus.ts`, `EngineeringStateMachine.ts`, `P4GA2IntegrationProof.test.ts`
- **Required Closure Criteria:**
  1. Write persistence updates atomically (write temp file + `fsync`/atomic `renameSync`) or fail closed before emitting irreversible side effects to `EngineeringEventStore`, `EvidenceBus`, `EngineeringStateMachine`, `ProvenanceGraphBuilder`, and `IdentityService` (or provide compensating rollback hooks across all 5 stores).
  2. Add adversarial tests proving that save failure leaves **zero** orphaned events in `EngineeringEventStore`, **zero** orphaned envelopes in `EvidenceBus`, unchanged `EngineeringStateMachine` state, unchanged `revisionLineage`, unchanged `auditLog`, and consistent state upon fresh `new EngineeringObjectOS(...)` restart.

### Priority 3 — CFD Convergence Integrity
- **Targets:** `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts`, `src/engine/benchmark/turbulence/`, `src/engine/certification/SimulationCertificateEngine.ts`, `src/verification/post005/`
- **Required Closure Criteria:**
  1. Maintain strict separation in solver outputs, certificates, and benchmark reports between `forceStabilityPassed` and `numericalConverged` (`terminationReason === 'CONVERGED'`).
  2. Prohibit any report, UI badge, or certificate from elevating `MAX_ITERATIONS_REACHED` to converged/certified status regardless of `forceStabilityPassed`.

### Priority 4 — `CanonicalSketchContract.ts` Type Integrity
- **Target:** `src/engine/sketch/canonical/CanonicalSketchContract.ts` (lines 318–702)
- **Required Closure Criteria:**
  1. Replace `flatEntitiesToAdd: any[]` and all legacy `as any` casts in mirror/pattern/entity construction helpers with discriminated-union type guards (`CanonicalPoint`, `CanonicalLine`, `CanonicalCircle`, `CanonicalArc`, etc.).
  2. Re-run `src/engine/sketch/` suite + `tsc --noEmit` verification (`SKETCH=0`, zero forbidden patterns in `CanonicalSketchContract.ts`).

### Priority 5 — Global TypeScript Forensics (`1,450` Pre-Existing Errors)
Exact distribution measured via `./node_modules/.bin/tsc --noEmit`:

#### Breakdown by Module (Top 20)
| Count | Module / Path | Likely Impact |
| ---: | --- | --- |
| 988 | `src/components` | UI components / props / nullable state (isolated from core kernel runtime gates) |
| 86 | `src/engine/benchmark` | Benchmark harness / turbulence & qualification fixtures |
| 29 | `src/verification` | Verification scripts & legacy test fixtures (`TS2739` missing `derived`/`evidence` on `EngineeringDocument`, `TS18046`/`TS2571` `unknown` metrics) |
| 24 | `src/engine/spc` | Statistical process control types |
| 21 | `src/engine/tool-qualification` | Tool qualification subsystem |
| 20 | `src/engine/trust` | Trust / authority subsystem (review before trust-chain changes) |
| 19 | `src/engine/qif` | QIF interoperability types |
| 18 | `src/engine/collision-authority` | Collision authority types |
| 16 | `src/engine/serialization` | Canonical serialization layer (medium-high impact on determinism) |
| 16 | `src/engine/drone` | EPC drone domain |
| 15 | `src/engine/sync` | Document synchronization |
| 14 | `src/engine/camEngine.ts` | Legacy CAM entry module |
| 12 | `src/engine/simulation` | Simulation manifest / wrapper types (review with Priority 3) |
| 12 | `src/engine/adse` | ADSE subsystem |
| 11 | `src/engine/crossdomain` | Cross-domain contracts |
| 10 | `src/engine/engineering` | Core engineering helpers |
| 10 | `src/engine/custody` | Chain-of-custody subsystem (review with Priority 1) |
| 9 | `src/engine/plugins` | Plugin registry |
| 8 | `src/engine/viewport` | Viewport adapters |
| 8 | `src/engine/interop` | Interop / import-export |
| 106 | Remaining (`closure-audit`, `assembly.ts`, `wiring-harness`, `testRunner.ts`, `session`, `revision`, `qualification`, `digital_thread`, `workflow`, `surface`, etc.) | Mixed domain & legacy helpers |

#### Breakdown by TS Diagnostic Code (Top 15)
| Count | Error Code | Root Pattern |
| ---: | --- | --- |
| 563 | `TS2339` | Missing/renamed properties on interfaces (especially UI & legacy adapters) |
| 216 | `TS2322` | Type assignment mismatches |
| 90 | `TS2345` | Function argument type mismatches |
| 86 | `TS7006` | Implicit `any` parameters |
| 86 | `TS18047` | Object is possibly `null` |
| 66 | `TS18048` | Object is possibly `undefined` |
| 62 | `TS2353` | Excess/unknown object literal properties |
| 48 | `TS2305` | Missing exported symbols in module imports |
| 30 | `TS2304` | Cannot find name |
| 29 | `TS2367` | Unintentional comparison of non-overlapping types |
| 26 | `TS2741` | Missing single required property (e.g., `evidence`) |
| 26 | `TS2739` | Missing multiple required properties (`derived`, `evidence`) |
| 26 | `TS2551` | Misspelled property access |
| 18 | `TS2300` | Duplicate identifier |
| 17 | `TS18046` | Value is of type `unknown` |

**Recommended Forensics Order:** Tackle high-authority engine trust modules first (`trust`, `custody`, `serialization`, `simulation`, `revision`, `qualification`, `verification`), keeping `src/components` (988 errors) as separate UI tracks without weakening types or adding `as any`.
