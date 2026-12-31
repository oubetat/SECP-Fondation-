# SECP Phase 4 CFD — Mission M033 Report
## NACA0012 GCI True Closure: Wall-Treatment Compatibility & Self-Similar Mesh Repair

**Mission ID:** `CFD-CLOSURE-REMEDIATION-004`  
**Parent Mission:** M032 (`CFD-CLOSURE-REMEDIATION-003` — `NACA0012_GCI_SELF_SIMILARITY_PARTIALLY_VERIFIED`)  
**Verdict:** **`NACA0012_GCI_TRUE_CLOSURE_VERIFIED`**  
**Audit Posture:** `TAMPER-EVIDENT AND FAIL-CLOSED | NO COSMETIC CLOSURE | NO FABRICATED PASS | PRODUCTION QUALIFICATION NOT GRANTED`

---

## 1. Frozen Invariants

- `productionCapable = false`
- `physicalQualification = 'NOT_PROVEN'`
- `thermalQualification = 'UNPROVEN'`
- `defaultConvectionScheme = 'FIRST_ORDER_UPWIND'`

No solver physics, governing equations, turbulence model (`SstKomegaModel.ts`), wall-law thresholds (`UnifiedWallShear.ts`), mesh generator (`AirfoilMeshGenerator.ts`), GCI engine (`diagnostics/GciEngine.ts`), qualification gate (`ProductionQualificationGate.ts`), or historical M027–M032 artifact was modified (`0` mismatches across `23` checked baseline files). Only `src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts` was modified in production code, alongside the new verification suite `src/engine/validation/__tests__/Phase4Mission033TrueClosure.test.ts`.

---

## 2. Executive Summary & Root-Cause Repairs

M033 resolved the two production root causes preventing genuine live `GCI_VALID` on `Naca0012SstBenchmark` without weakening any fail-closed checks:

1. **Wall-Treatment Compatibility Repair (`src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts:191`):**
   - **Root Cause:** `solveGridLevel()` omitted `wallTreatment` from `defaultConfig`, causing `UnifiedWallShear.ts:169` (`resolveEffectiveWallTreatmentMode`) to fall back to `'LOG_LAW_WALL_FUNCTIONS'`. Because `'LOG_LAW_WALL_FUNCTIONS'` requires `y+ ∈ [30, 300]` on 100% of wall faces while airfoil stagnation and trailing-edge faces inevitably have `y+ < 5` (`0.02–0.8`), `wallTreatmentCompatible` always evaluated to `false`.
   - **Fix:** Passed explicit `wallTreatment: options.wallTreatment ?? ('AUTOMATIC_ALL_YPLUS' as const)` (Menter's blended viscous/log-law formulation already implemented in `UnifiedWallShear.ts:317-353`). Live `M33-01` comparison on the identical `30×30` O-grid proves omitted `wallTreatment` fails (`LOG_LAW_WALL_FUNCTIONS`, `incompatibleWallFaces > 0`, `compatible = false`) while `AUTOMATIC_ALL_YPLUS` converges with `incompatibleWallFaces = 0`, `compatible = true`, and bit-identical repeat hashes (`solutionStateHash = 27d76777ef9f41b6ba8bb5a4b7104b8cea91052ce72f4d62bd1356b656748b9d`).

2. **Self-Similar O-Grid Scaling Repair (`src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts:399-437`):**
   - **Root Cause:** `Naca0012SstBenchmark.run()` previously held `firstCellHeight = 1e-3` constant across Fine/Medium/Coarse grids with `stepRatio = 1.5`, breaking geometric stretching similarity (`g^nJ` spread `2.7950×`) and pushing Coarse (`53×27`) to `gEff = 1.350 > 1.30` (rejected by `AirfoilMeshGenerator` & `Fvm3DNavierStokesSolver`).
   - **Fix:** Replaced constant `firstCellHeight` with `g^nJ`-invariant radial scaling (`stretchingProduct = gEff_fine ^ ny_fine`, `g_level = C^(1/ny_level)`, `h1_level = H * (g_level - 1) / (C - 1)`) and default `stepRatio = 1.32` (preserving an opt-out `selfSimilarScaling: false` and optional `mediumGrid`/`coarseGrid`/`upwindScheme`/`observable` parameters, while keeping `FIRST_ORDER_UPWIND` and `declaredFormalOrder = 1.0` as the default contract).

3. **Explicit `formalOrder` Routing (`src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts:443-492`):**
   - Retains `const declaredFormalOrder = 1.0` for default `FIRST_ORDER_UPWIND` and passes explicit `formalOrder = 2.0` only when `LINEAR_UPWIND` or `BOUNDED_SECOND_ORDER_TVD` is configured. Updated provenance `sourceRevision` to `'M033'`.

---

## 3. Live Self-Similar Solver & GCI Closure (`Fam30_40_52`)

**Case Parameters:** `NACA 0012`, `chord = 1.0`, `span = 0.2`, `farFieldRadius = 10.0` (`H = 9.5`), `C = 1.295^30 = 2333.958085700723`, `farFieldUniformBlend = 0.6`, `leadingEdgeClusterStrength = 1.5`, `AoA = 4.0°`, `Re = 6×10⁶`, `Uinf = 1.0 m/s`, `upwindScheme = 'LINEAR_UPWIND'`, `wallTreatment = 'AUTOMATIC_ALL_YPLUS'`, `strictSteadyConvergence = true`.

| Level | `nI×nJ` | Cells | Faces | `h1` | `gEff` | `maxNO` | `accepted` | Iters | `converged` | `wallCompat` | `y+ [min, mean, max]` | `CL` | `CD` | `Cm` |
| --- | :---: | ---: | ---: | ---: | ---: | ---: | :---: | ---: | :---: | :---: | --- | ---: | ---: | ---: |
| Coarse | `30×30` | `930` | `3751` | `0.0012012646` | `1.295000` | `45.8037°` | `true` | `113` | `true` | `true` | `[7.00, 139.62, 251.73]` | `0.4658868290` | `0.0137207893` | `0.0081785726` |
| Medium | `40×39` | `1599` | `6437` | `0.0008958759` | `1.220004` | `40.9802°` | `true` | `139` | `true` | `true` | `[7.62, 108.66, 192.56]` | `0.4622597326` | `0.0124017235` | `0.0076394802` |
| Fine | `52×51` | `2703` | `10865` | `0.0006687829` | `1.164236` | `45.3932°` | `true` | `197` | `true` | `true` | `[6.10, 82.90, 146.24]` | `0.4595370153` | `0.0119573169` | `0.0070021076` |

- **Geometric Self-Similarity Metrics:** `r32 = 1.311241716355027 >= 1.30`, `r21 = 1.3001659585221466 >= 1.30`, `g^nJ` spread = `1.000000000000003`, `maxNOSpread = 4.8235° <= 5.0°`.
- **Cold-Start Determinism:** `30×30` and `40×39` reproduced bit-identically across independent cold starts (`M33-01` also verifies live `30×30` determinism within Vitest).
- **`GciEngine.evaluateQualifiedContract` (`observable = 'CL'`, `formalOrder = 2.0`, `provenance.sourceRevision = 'M033'`):**
  - `classification = 'GCI_VALID'`, `valid = true`, `isQualifiedGciEvidence = true`, `prerequisitesPassed = true`, `failureReasons = []`
  - `physicalCaseStatus = 'UNPROVEN'` (numeric contract only; physical qualification remains NOT_PROVEN)
  - `observedOrder p = 0.9553569272418891` (`∈ [0.50, 2.50]`), `R = 0.7506603299269428`, `phiExtrapolated = 0.44998425641141276`
  - `gci21Percent = 2.598473720552553%` (`<= 10.0%`), `gci32Percent = 3.3194207081353615%`, `AR = 0.9941099836783329` (`∈ [0.900, 1.100]`), asymptotic identity residual `7.77e-16`
- **Independent Celik (2008) / ASME V&V 20 Variable-`r` Verifier Parity (`CL`):**
  - `|p_gci - p_indep| = 3.33e-15`, `|phiExt_gci - phiExt_indep| = 1.11e-16`, `|gci21_gci - gci21_indep| = 9.77e-15`, `|AR_gci - AR_indep| = 1.55e-15` (`M33-03` asserts `< 1e-12`).
- **Honest Out-of-Contract Scope Boundaries (Fail-Closed Verified):**
  - `CD` on the exact same `Fam30_40_52` (`AoA = 4°`, `formalOrder = 2.0`) evaluates to **`GCI_NON_ASYMPTOTIC`** (`isQualifiedGciEvidence = false`, `p = 3.9486922748359965 > 2.50`, `gci21 = 2.5536%`, `AR = 0.9642`).
  - Default `FIRST_ORDER_UPWIND` (`formalOrder = 1.0`) remains `GCI_NON_ASYMPTOTIC` on coarse/medium O-grids due to $O(h)$ numerical drag; `AoA = 10°` under `LINEAR_UPWIND` remains unconverged; Ladson `surfaceCpTapTableStatus` remains `'INPUT_MISSING'`.

---

## 4. Verification, Legacy Caller Status & Full Regression Matrix

All commands were executed serially and observed live with actual exit codes:

| Command / Suite | Result | Passed / Skipped | Exit Code | Duration |
| --- | --- | :---: | :---: | ---: |
| `npx vitest run src/engine/validation/__tests__/Phase4Mission033TrueClosure.test.ts` | **PASS** | `4 / 0` | `0` | `177.15s` |
| `npx vitest run src/engine/validation/__tests__/Phase4Mission032MeshSelfSimilarity.test.ts Phase4Mission030GciContract.test.ts tests/verification/Naca0012AdversarialVV.test.ts` | **PASS** | `27 / 0` (`5+7+15`) | `0` | `2.67s` |
| `npx vitest run src/engine/validation/__tests__/Phase4Mission031CallerMigration.test.ts` | **PASS** | `6 / 0` | `0` | `21ms` (test) |
| `npx vitest run src/engine/validation/__tests__/Phase4Mission028TargetedRemediation.test.ts -t "M28-05"` | **PASS** | `1 / 5` | `0` | `982ms` |
| `npx vitest run src/engine/validation/__tests__/Phase4Mission029BenchmarkClosure.test.ts -t "M29-03"` | **PASS** | `1 / 6` | `0` | `986ms` |
| `npx vitest run src/engine/validation/__tests__/Phase4Mission027NumericalClosure.test.ts -t "M27-04\|M27-05"` | **PASS** | `2 / 6` | `0` | `935ms` |
| `npx vitest run src/engine/validation/__tests__/Phase4CfdNumericalIntegrityRemediation001.test.ts -t "DEF-EUC-04"` | **PASS** | `1 / 5` | `0` | `1.00s` |
| `npx vitest run src/engine/cfd3d/solvers/mesh/__tests__/MeshFramework.test.ts HardAcceptanceGate069.test.ts MeshAdversarial.test.ts` | **PASS** | `18 / 0` (`3+10+5`) | `0` | `1.34s` |
| `npx vitest run src/engine/cfd3d/mesh/__tests__/MeshAdversarial.test.ts src/engine/physics/mesh/__tests__/MeshAdversarial.test.ts` | **PASS** | `11 / 0` (`4+7`) | `0` | `957ms` |
| `npx vitest run src/engine/validation/__tests__/Phase4CfdWallTreatmentAndRelaxationPatch006.test.ts -t "P5a\|P6"` | **PASS** | `2 / 7` | `0` | `14.18s` |
| `npx vitest run src/engine/validation/__tests__/Phase4CfdNaca0012RootCauseAndBfs001.test.ts` | **5 PASS / 1 FAIL** | `5 / 0` (`NACA-P1-1` failed) | `1` | — |
| `npx vitest run src/engine/validation/__tests__/Phase4Mission020RepairVerification.test.ts -t "M20-C01"` | **FAIL (expected legacy)** | `0 / —` (line `694`) | `1` | `248.56s` |
| `npx vitest run src/engine/validation/__tests__/Phase4Mission021ClosureVerification.test.ts -t "M21-03"` | **FAIL (expected legacy)** | `0 / —` (line `507`) | `1` | `158.38s` |
| `npx tsc --noEmit` | **PASS** | `0 errors` | `0` | `67s` |
| `compile_applet` | **PASS** | Compiled | `0` | `9s` |
| `lint_applet` (`timeout 120 tsc --noEmit`) | **PASS** | `0 errors` | `0` | `64s` |

### Transparent Explanation of Legacy Test Failures (No Gate Weakening)
- **`M20-C01` (`Phase4Mission020RepairVerification.test.ts:694`) & `M21-03` (`Phase4Mission021ClosureVerification.test.ts:507`):** Both legacy pre-M030 tests invoke `GciEngine.evaluateStrictContract` **without** `formalOrder`, which fail-closed rejects per M030 (`FORMAL_ORDER_REQUIRED`). Confirmed live; tests were not modified.
- **`NACA-P1-1` (`Phase4CfdNaca0012RootCauseAndBfs001.test.ts:148`):** This pre-M025 test runs `24×16, h1 = 1e-3`, which has `gEff = 1.61 > 1.30` and is rejected pre-iteration (`cl = 0`, `MESH_QUALITY_OR_ACCEPTANCE_INVALID`) by the protected M025 gate in `Fvm3DNavierStokesSolver.ts:1442` — independent of M033 (`NACA-P0-1, P0-2, P0-3, BFS-P2-1, BFS-P2-2` all passed).

---

## 5. Production Qualification Posture

Production qualification remains **NOT GRANTED** (`productionCapable = false`, `physicalQualification = 'NOT_PROVEN'`, `thermalQualification = 'UNPROVEN'`). M033 closes the numerical wall-treatment compatibility and self-similar GCI blockers (`GCI_VALID` achieved on `CL`), while physical drag accuracy, experimental surface-Cp tap ingestion (`INPUT_MISSING`), and thermal qualification remain open for separate future authorization.

**M034 was NOT initiated.**
