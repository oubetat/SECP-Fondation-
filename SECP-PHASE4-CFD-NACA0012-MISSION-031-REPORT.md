# SECP-PHASE4-CFD — NACA0012 MISSION M031 REPORT

**Mission ID:** `CFD-CLOSURE-REMEDIATION-002`  
**Mission Title:** M031 — GCI Qualified Caller Migration & Regression Closure  
**Parent Mission:** `M030 — CFD-CLOSURE-REMEDIATION-001` (`GCI_CONTRACT_PARTIALLY_VERIFIED`)  
**Final Verdict:** **`GCI_CALLER_MIGRATION_PARTIALLY_VERIFIED`**  
**M032 Initiated:** `false` (stopped pending explicit authorization)

`TAMPER-EVIDENT AND FAIL-CLOSED`  
`NO COSMETIC CLOSURE`  
`PRODUCTION QUALIFICATION NOT GRANTED`

---

## 1. Executive Summary

M031 migrated `Naca0012SstBenchmark.ts` onto the fail-closed `evaluateQualifiedContract()` API with explicit `formalOrder = 1.0` (matching its configured `FIRST_ORDER_UPWIND` convection scheme) and complete live mesh/BC/scheme/wall-compatibility/force-stability metadata, hardened the remaining active scalar and UI diagnostic callers (`BackwardFacingStepBenchmark.ts`, `LidDrivenCavityBenchmark.ts`, `InteractiveEngineeringWorkbench.tsx`) with explicit `DIAGNOSTIC_ONLY_NOT_QUALIFIED` / `isQualifiedGciEvidence: false` disclosures, safeguarded secondary `solvers/mesh/GciEngine.ts` with non-formula deprecation and unqualified flags (`legacyConstantR: true`, `isQualifiedGciEvidence: false`), and remediated both superseded variable-`r` assertions (`M28-05:804` and `M29-03:396`, additionally catching a real constant-`r` `phiExt` residual shift `0.010008 → 0.00999707` in `M29-03`).

The verdict remains **`GCI_CALLER_MIGRATION_PARTIALLY_VERIFIED`** (not full verification) because `Naca0012SstBenchmark` honestly fails closed as `UNPROVEN` under constant `firstCellHeight` (`NON_SELF_SIMILAR_FIRST_LAYER_HEIGHT`), three active callers are strictly `DIAGNOSTIC_ONLY`, two legacy rejection-string assertions in `tests/verification/Naca0012AdversarialVV.test.ts` remain out-of-scope mismatches, `qualification-003/**` historical scripts are archived unmigrated, and heavy CFD suites (`M20`, `M21`, `M24–M26`, `M27-01..03d`, `M28-01..04/06`, `M29-01a/01b/02`, `MathAudit003`) are `NOT_RUN`.

No solver, physics, mesh-generation, governing-equation, reference-data, or `diagnostics/GciEngine.ts` formula files were modified.

---

## 2. Complete Repository Caller Inventory & Classification (24 Files)

| File Path | Call Site / Role | Previous API | Classification | M031 Action | Verification |
|---|---|---|---|---|---|
| `src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts` | `run()` L391/405 | `evaluateStrictContract()` (no `formalOrder`, incomplete meta) | **`UNPROVEN`** | Migrated to `evaluateQualifiedContract()` + synchronized `evaluateStrictContract()` with explicit `formalOrder = 1.0` (`FIRST_ORDER_UPWIND`), invariant `canonicalGeometryId`, BC signature, schemes, wall-compat, force-stability, `firstLayerHeight`, provenance; gates `verdict` on `qualifiedGci.isQualifiedGciEvidence`. Fails closed (`NON_SELF_SIMILAR_FIRST_LAYER_HEIGHT`) because `firstCellHeight` is held constant across levels. | `M31-05`, `NACA-P0-3`, `DEF-EUC-04` |
| `src/engine/cfd3d/benchmarks/BackwardFacingStepBenchmark.ts` | `runMeshRefinementStudy()` L311 | `evaluateScalarContract('Xr/H', ...)` (no `formalOrder`) | **`DIAGNOSTIC_ONLY`** | Explicit `formalOrder = 1.0` (`FIRST_ORDER_UPWIND`) + `gciQualificationStatus: 'DIAGNOSTIC_ONLY_NOT_QUALIFIED'`, `isQualifiedGciEvidence: false`. Scalar `'Xr/H'` outside `'CL'\|'CD'\|'Cm'`. | `M31-04`, `M31-05` |
| `src/engine/cfd3d/benchmarks/LidDrivenCavityBenchmark.ts` | `runMeshRefinementStudy()` L264 | `evaluateScalarContract('minU_centerline', ...)` (no `formalOrder`) | **`DIAGNOSTIC_ONLY`** | Explicit `formalOrder = 1.0` (`FIRST_ORDER_UPWIND`) + `gciQualificationStatus: 'DIAGNOSTIC_ONLY_NOT_QUALIFIED'`, `isQualifiedGciEvidence: false`. Scalar `'minU_centerline'` outside `'CL'\|'CD'\|'Cm'`. | `M31-04`, `M31-05`, `DEF-EUC-04` |
| `src/components/InteractiveEngineeringWorkbench.tsx` | `cfdFsiResult` L383 | `evaluateScalarContract('totalPressureDropPa', ...)` + hardcoded `'OSCILLATORY_CONVERGENCE'` | **`DIAGNOSTIC_ONLY`** | `formalOrder` intentionally omitted (hardcoded illustrative vector, no solver provenance); replaced hardcoded string with live `gciReport.classification` (`'GCI_OSCILLATORY'`); exposed `isQualifiedGciEvidence: false`, `qualificationStatus: 'DIAGNOSTIC_ONLY_NOT_QUALIFIED'`. | `M31-01`, `M31-05` |
| `src/engine/cfd3d/solvers/mesh/HardAcceptanceGate069.ts` | `evaluate()` L234–235 | Secondary `solvers/mesh/GciEngine.calculate()` (synthetic constants) | **`DIAGNOSTIC_ONLY`** | Safeguarded via secondary engine flags `legacyConstantR: true`, `isQualifiedGciEvidence: false` (`HardAcceptanceGate069.ts` itself untouched). | `M31-03`, `HardAcceptanceGate069.test.ts` |
| `src/engine/cfd3d/solvers/mesh/GciEngine.ts` | Secondary legacy engine | Constant-`r` PATCH-069 formula | **`DIAGNOSTIC_ONLY`** | Added `@deprecated` JSDoc + `legacyConstantR: true` and `isQualifiedGciEvidence: false` flags. Zero formula changes. | `M31-03`, `MeshFramework`, `MeshAdversarial` |
| `src/engine/cfd3d/solvers/mesh/index.ts` | L8 barrel export | `export * from './GciEngine'` | **`DIAGNOSTIC_ONLY`** | Unmodified (re-export inherits deprecation flags). | `MeshFramework`, `MeshAdversarial` |
| `src/engine/cfd3d/diagnostics/GciEngine.ts` | Primary repaired engine | M030 variable-`r` fail-closed contract | Core Engine | **UNMODIFIED** (SHA-256 identical to M030). | `M30-01..07`, `M31-01..06` |
| `qualification-003/**` (6 historical scripts) | Standalone audit scripts | `evaluateScalarContract()` (5 call sites; 1 unused import) | **`UNPROVEN`** (archived) | Unmodified (outside active runtime). Finding logged: `run_cfd_upgrade_004_acceptance.ts:156` passes `r21=12/8, r32=16/12` (inverted vs `run_multidomain_qualification_002.ts:357`). | `NOT_RUN` |
| 10 test suites (`MeshFramework`, `MeshAdversarial`, `ForensicTruthHardeningProofSuite`, `M020`, `M021`, `M027`, `M028`, `M029`, `M030`, `Naca0012AdversarialVV`) | Verification tests | Mixed | Test Harness | Only `M28-05` and `M29-03` updated (+ new `M031`). | See Section 5 |

*(Zero active callers achieved `QUALIFIED` status without full self-similar mesh-family evidence.)*

---

## 3. Assertion Remediation Record (`M28-05` & `M29-03`)

Both original input vectors were preserved **unchanged** and no tolerances were relaxed.

### A. `M28-05:804` (`Phase4Mission028TargetedRemediation.test.ts`)
- **Original assertion:** `expect(report.asymptoticRange).toBeLessThan(0.9);`
- **Root cause:** Pinned the deprecated constant-`r` bug (omitting Celik/ASME `q(p)`), which produced `p = 5.308072`, `GCI_21 = 3.196771%`, `AR = 0.880078 < 0.9`.
- **Independent variable-`r` recomputation** (`r21 = √(2156/1476) = 1.208596`, `r32 = √(1476/990) = 1.221028`, `q = -0.081457`):
  - `p = 4.878126923799493`, `phiExt = 0.010099020024508866`, `GCI_21 = 3.6465715701629735%`, `GCI_32 = 8.79876219904523%`, **`AR = 0.9575439219514008`** (`=== |f1/f2|`).
- **Remediated assertions:** Asserts exact variable-`r` `p`, `AR`, and `|f1/f2|` identity; preserves deprecated constant-`r` `AR = 0.880078 < 0.9` check; keeps `formalOrder` intentionally omitted (mixed scheme per `M28-02`) → `classification = 'GCI_INPUT_MISSING'`, `GCI_CONTRACT_FAIL`, `validated = false`, `UNPROVEN`. **PASS (exit `0`).**

### B. `M29-03:396` (`Phase4Mission029BenchmarkClosure.test.ts`)
- **Original assertions:** `expect(gci.contractValidationStatus).toBe('GCI_CONTRACT_PASS')` and `expect(gci.extrapolatedObservable).toBeCloseTo(0.010008, 5)`.
- **Root cause:** Legacy `evaluateStrictContract()` lacked `formalOrder` order bounds (returning `PASS` despite `p > 4.0 > formal 2.0`), and the old `phiExt = 0.01000837` came from the constant-`r` formula omitting `q(p)`.
- **Independent variable-`r` recomputation** (using live `l1/l2/l3.hEff` → `r21 = 1.288353`, `r32 = 1.294595`, `q = -0.030705`):
  - Deprecated constant-`r`: `p = 4.281769`, `phiExt = 0.01000837493123979`, `GCI_21 = 2.881663%`, `AR = 0.927493`.
  - Exact variable-`r`: **`p = 4.16058099939173`**, **`phiExt = 0.009997071871907027`**, `GCI_21 = 3.019578%`, `GCI_32 = 8.290327%`, **`AR = 0.9567902069195806`** (`≈ |f1/f2| = 0.9567902069195783`), `phiExt / 0.00805 = 1.241872`.
- **Remediated assertions:** Supplies explicit `formalOrder: 2.0` (matching declared momentum `LINEAR_UPWIND`, noting SST remains `FIRST_ORDER_UPWIND`), asserts `GCI_NON_ASYMPTOTIC`, `GCI_CONTRACT_FAIL`, `validated = false`, `isQualifiedGciEvidence = false`, `UNPROVEN`, exact variable-`r` `p`, `phiExt`, `AR`, and preserves constant-`r` `phiExt = 0.01000837` comparison. **PASS (exit `0`).**

*(Note: `MathAudit003` was NOT modified.)*

---

## 4. Independent Mathematical Verification

`Phase4Mission031CallerMigration.test.ts` implemented an independent Celik (2008) / ASME V&V 20-2009 Section 2-4.1 fixed-point verifier without importing production `GciEngine` to derive expectations. It matched `calculateVariableR()` and `evaluateQualifiedContract()` across:
- Constant-`r` exact `p = 2.0` (`r = 1.5`)
- Variable-`r` exact `p = 2.0` (`r21 = 1.4`, `r32 = 1.6`)
- Variable-`r` with `r21 = 1.6 > r32 = 1.3` (`p = 1.5`, where raw `R > 1.0` yet true signed order confirms monotonic convergence)
- Oscillatory (`R < 0`) and symmetric oscillatory (`R = -1`)
- Divergent (constant-`r` `R > 1.0` and variable-`r` `signedP < 0`)
- Missing `formalOrder`, missing metadata, constant `firstLayerHeight`, `r` vs `h` mismatch, `r <= 1.0`, and non-finite `phi`
- Exact `M28-05` (`0.880078` vs `0.957544`) and `M29-03` (`0.01000837` vs `0.00999707`) reproductions

**ASME V&V 20-2009 Scope Limitation:** Implementing the 3-grid discretization-error equations does **not** establish full ASME V&V 20-2009 compliance; experimental uncertainty (`u_D`), iterative error isolation, and matched-condition physical validation remain unproven.

---

## 5. Sequential Test Execution Log & TypeScript / ESLint Status

Executed strictly **serially** (zero concurrent `tsc` + Vitest or multi-heavy runs):

| # | Command | Exit | Pass / Fail / Skip | Duration |
|---:|---|---:|---|---|
| 1 | `npx vitest run src/engine/validation/__tests__/Phase4Mission030GciContract.test.ts` | `0` | `7 / 0 / 0` | `412ms` |
| 2 | `npx vitest run src/engine/validation/__tests__/Phase4Mission031CallerMigration.test.ts` | `0` | `6 / 0 / 0` | `773ms` |
| 3 | `npx vitest run src/engine/validation/__tests__/Phase4Mission028TargetedRemediation.test.ts -t "M28-05"` | `0` | `1 / 0 / 5` | `1.50s` |
| 4 | `npx vitest run src/engine/validation/__tests__/Phase4Mission029BenchmarkClosure.test.ts -t "M29-03"` | `0` | `1 / 0 / 6` | `1.24s` |
| 5 | `npx vitest run src/engine/cfd3d/solvers/mesh/__tests__/MeshFramework.test.ts` | `0` | `3 / 0 / 0` | `593ms` |
| 6 | `npx vitest run src/engine/cfd3d/solvers/mesh/__tests__/MeshAdversarial.test.ts` | `0` | `5 / 0 / 0` | `358ms` |
| 7 | `npx vitest run src/engine/validation/__tests__/Phase4Mission027NumericalClosure.test.ts -t "M27-04"` | `0` | `1 / 0 / 7` | `807ms` |
| 8 | `npx vitest run src/engine/validation/__tests__/Phase4Mission027NumericalClosure.test.ts -t "M27-05"` | `0` | `1 / 0 / 7` | `623ms` |
| 9 | `npx vitest run src/engine/cfd3d/solvers/mesh/__tests__/HardAcceptanceGate069.test.ts` | `0` | `10 / 0 / 0` | `844ms` |
| 10 | `npx vitest run src/engine/validation/__tests__/Phase4Mission029BenchmarkClosure.test.ts -t "M29-04\|M29-05\|M29-06"` | `0` | `3 / 0 / 4` | `760ms` |
| 11 | `npx vitest run tests/verification/Naca0012AdversarialVV.test.ts` | `1` | `13 / 2 / 0` | `510ms` |
| 12 | `npx vitest run src/engine/forensic/__tests__/ForensicTruthHardeningProofSuite.test.ts` | `0` | `14 / 0 / 0` | `2.82s` |
| 13 | `npx vitest run src/engine/validation/__tests__/Phase4CfdNaca0012RootCauseAndBfs001.test.ts -t "NACA-P0-3"` | `0` | `1 / 0 / 5` | `955ms` |
| 14 | `npx vitest run src/engine/validation/__tests__/Phase4CfdNumericalIntegrityRemediation001.test.ts -t "DEF-EUC-04"` | `0` | `1 / 0 / 5` | `902ms` |
| 15 | `timeout 120 npx tsc --noEmit` | `0` | Type check clean | `~71s` |
| 16 | `compile_applet` (Vite production build) | `0` | Build succeeded | `~6s` |

- **Note on #11 (`Naca0012AdversarialVV.test.ts`):** Both fail-closed guards work (`meshConverged === false`, `validated === false`); lines `62` and `107` fail only because legacy substring checks expect `'Non-monotonic mesh convergence'` / `'failed solver convergence'` instead of `'OSCILLATORY_CONVERGENCE: ...'` / `'GRID_FINE_NOT_CONVERGED'`. Left unmodified (outside approved M28-05/M29-03 scope).
- **ESLint Status:** **NOT CONFIGURED** (`eslint.config.*` / `.eslintrc*` absent; `package.json` `"lint"` runs `"timeout 120 tsc --noEmit"`). ESLint is NOT claimed as passed.
- **Tests `NOT_RUN`:** `Phase4Mission020RepairVerification.test.ts` (`M20-C01/C02` omit `formalOrder`, heavy `beforeAll`), `Phase4Mission021ClosureVerification.test.ts` (`M21-03` omits `formalOrder`, heavy `beforeAll`), `M24–M26`, `M27-01..03d`, `M28-01..04/06`, `M29-01a/01b/02`, `MathAudit003` (unchanged legacy BFS & 36×24 O-grid failures), live `Naca0012SstBenchmark.run()`, `Patch006`, full SST suites, and `qualification-003/**`.

---

## 6. SHA-256 Scope Integrity & Frozen Invariants

- **Modified in approved scope (7 files):**
  - `src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts`: `fe3ea878…fb3` → `f76d9930…329` (24,300 B)
  - `src/engine/cfd3d/benchmarks/BackwardFacingStepBenchmark.ts`: `5e0843b4…35b` → `c386e548…b18` (12,274 B)
  - `src/engine/cfd3d/benchmarks/LidDrivenCavityBenchmark.ts`: `2bc1d826…745` → `348e2898…545` (10,462 B)
  - `src/components/InteractiveEngineeringWorkbench.tsx`: `9c9dbbe8…435` → `d0ad0257…268` (69,098 B)
  - `src/engine/cfd3d/solvers/mesh/GciEngine.ts`: `5d655bf6…f22` → `e7f0264e…a5e` (3,251 B)
  - `src/engine/validation/__tests__/Phase4Mission028TargetedRemediation.test.ts`: `0a55fb0e…b72` → `ffd6e5be…697` (33,766 B)
  - `src/engine/validation/__tests__/Phase4Mission029BenchmarkClosure.test.ts`: `228c1fae…e3b` → `124ddd9c…1b4` (20,711 B)
- **Created in approved scope:** `src/engine/validation/__tests__/Phase4Mission031CallerMigration.test.ts` (`3af8f200…ff7`, 14,740 B) + M031 root deliverables.
- **Protected out-of-scope files:** **17 / 17 exact SHA-256 matches (`OUT_OF_SCOPE_MISMATCHES: 0`)** — including `diagnostics/GciEngine.ts`, `HardAcceptanceGate069.ts`, `Fvm3DNavierStokesSolver.ts`, `SstKomegaModel.ts`, `AirfoilMeshGenerator.ts`, `AirfoilGeometryEngine.ts`, `ProductionQualificationGate.ts`, both reference datasets, `M027`/`M030`/`MathAudit003` tests, and all 5 M030 artifacts.
- **Frozen Invariants Verified Live:** `productionCapable = false` (`5` occurrences, `0` `true`), `physicalQualification = 'NOT_PROVEN'` (`5` occurrences), `thermalQualification = 'UNPROVEN'`, `defaultConvectionScheme = 'FIRST_ORDER_UPWIND'`.

---

## 7. Remaining Blockers & Single Recommended Next Action

**Remaining Blockers:**
1. `Naca0012SstBenchmark.ts` uses constant `firstCellHeight` across grids → `NON_SELF_SIMILAR_FIRST_LAYER_HEIGHT` (`UNPROVEN`).
2. `tests/verification/Naca0012AdversarialVV.test.ts` lines `62` & `107` assert old rejection-message substrings.
3. `M20-C01/C02` and `M21-03` omit `formalOrder` and were `NOT_RUN` (heavy `beforeAll`).
4. `qualification-003/**` historical scripts remain unmigrated (`run_cfd_upgrade_004_acceptance.ts:156` inverts `r21`/`r32`).
5. `MathAudit003` unchanged legacy failures and heavy solver suites remain `NOT_RUN`.
6. Full ASME V&V 20-2009 validation remains unproven (`u_D`, iterative error isolation, matched physical data).

**Single Recommended Next Action:** In a separately authorized mission, update `Naca0012AdversarialVV.test.ts:62,107` legacy message assertions and migrate `M20-C01`/`M21-03` to explicit `formalOrder`, then run a dedicated self-similar radial-spacing NACA0012 GCI study if geometric self-similarity is approved.
