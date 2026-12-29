# SECP Phase 4 CFD — Mission M032 Report
## NACA0012 GCI Mesh Self-Similarity & Regression Evidence Closure

**Mission ID:** `CFD-CLOSURE-REMEDIATION-003`  
**Parent Mission:** M031 (`CFD-CLOSURE-REMEDIATION-002` — `GCI_CALLER_MIGRATION_PARTIALLY_VERIFIED`)  
**Verdict:** **`NACA0012_GCI_SELF_SIMILARITY_PARTIALLY_VERIFIED`**  
**Audit Posture:** `TAMPER-EVIDENT AND FAIL-CLOSED` | `NO COSMETIC CLOSURE` | `PRODUCTION QUALIFICATION NOT GRANTED`

---

## 1. Frozen Invariants

- `productionCapable = false`
- `physicalQualification = 'NOT_PROVEN'`
- `thermalQualification = 'UNPROVEN'`
- `defaultConvectionScheme = 'FIRST_ORDER_UPWIND'`

No solver physics, turbulence model, boundary condition, force coefficient, `AirfoilMeshGenerator.ts`, `diagnostics/GciEngine.ts`, `Naca0012SstBenchmark.ts`, `ProductionQualificationGate.ts`, or historical M030/M031 artifact was modified (`0` mismatches across `19` protected files).

---

## 2. Executive Summary

M032 investigated why `firstCellHeight` remains constant across NACA0012 grids, evaluated geometric self-similarity across baseline and candidate O-grid families, executed a live 3-grid solver study on an exact `g^nJ`-invariant self-similar family (Family C, `AoA = 0°`, `Re = 6×10⁶`, `FIRST_ORDER_UPWIND`), cross-checked `GciEngine.evaluateQualifiedContract()` against an independent variable-`r` verifier, remediated the two legacy rejection-message substring assertions in `tests/verification/Naca0012AdversarialVV.test.ts`, and ran the bounded serial regression matrix plus build/typecheck verification.

**Why the honest verdict is `NACA0012_GCI_SELF_SIMILARITY_PARTIALLY_VERIFIED` (not `VERIFIED`):**
1. Exact radial stretching invariance (`g^nJ` spread `1.0000000000000082`, `r32 = 1.3015`, `r21 = 1.3166`, all 3 meshes `accepted: true`) **was achieved** on Family C without modifying `AirfoilMeshGenerator.ts`, producing monotonic `CD` convergence (`0.03888 → 0.03315 → 0.02815`) and machine-precision agreement with an independent variable-`r` verifier.
2. However, the **default** `Naca0012SstBenchmark` family (`55x27 → 81x40 → 121x60`) remains `NON_SELF_SIMILAR` (`firstCellHeight = 1e-3` constant, `55x27` rejected at `gEff = 1.350 > 1.3`, `g^nJ` spread `2.7950×`).
3. Uniform Family C exhibits `maxNO` drift (`+8.87°`, `39.41° → 44.04° → 48.28°`), **fails live wall-treatment compatibility** (`wallTreatmentCompatible = false` on all 3 levels due to stagnation `y+ < 1` vs main-body `y+ ~ 103–257`), and even in a counterfactual diagnostic with `wallTreatmentCompatible = true` is classified **`GCI_NON_ASYMPTOTIC`** (`p = 0.6665`, `GCI_21 = 110.30% > 10.00%`, `AR = 0.8492` outside `[0.900, 1.100]`).

---

## 3. Live Family C Solver & GCI Results (`AoA = 0°`, `Re = 6×10⁶`, `FIRST_ORDER_UPWIND`)

| Level | Cells (`nI×nJ`) | `h1` | `gEff` | `g^nJ` | `maxNO` | Iters | `CD` | `CL` | `y+` `[min, mean, max]` | `wallTreatmentCompatible` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | :---: |
| C1 | `990` (`33×30`) | `1.6175e-3` | `1.280000` | `1645.5046` | `39.41°` | `50` | `0.03888183` | `-1.470e-4` | `[0.30, 180.97, 256.98]` | `false` |
| C2 | `1677` (`43×39`) | `1.2080e-3` | `1.209119` | `1645.5046` | `44.04°` | `62` | `0.03315173` | `-1.200e-4` | `[0.37, 136.45, 193.66]` | `false` |
| C3 | `2907` (`57×51`) | `9.0283e-4` | `1.156284` | `1645.5046` | `48.28°` | `75` | `0.02815302` | `-7.909e-5` | `[0.79, 102.69, 145.61]` | `false` |

- **Live `evaluateQualifiedContract(observable='CD', formalOrder=1.0)`:** **`GCI_INVALID`** (`isQualifiedGciEvidence = false`, `prerequisitesPassed = false`, `physicalCaseStatus = 'UNPROVEN'`), failing on `GRID_{COARSE,MEDIUM,FINE}_WALL_TREATMENT_INCOMPATIBLE`.
- **Diagnostic counterfactual (`wallTreatmentCompatible = true`, math verification only):** **`GCI_NON_ASYMPTOTIC`** (`p = 0.666520`, `R = 0.872358`, `phiExt = 0.00331008`, `gci21 = 110.3032%`, `gci32 = 112.5192%`, `AR = 0.849217`, identity residual `2.33e-15`).
- **Independent variable-`r` verifier agreement:** `Δp = 0`, `ΔphiExt = 3.0e-18`, `Δgci21% = 0`, `ΔAR = 1.1e-16`.

---

## 4. Adversarial Test Remediation & Serial Regression Matrix

`tests/verification/Naca0012AdversarialVV.test.ts` lines `62` & `107` were updated to assert exact semantic contract failure fields (`classification`, `contractValidationStatus`, `isQualifiedGciEvidence`, `monotonicityRatio < 0`, `prerequisitesPassed`, `prerequisiteFailureReasons`, exact `rejectionReason` codes) instead of superseded message substrings.

All 14 executed Vitest runs passed with exit code `0`, and `compile_applet` + `lint_applet` (`timeout 120 tsc --noEmit`; ESLint is not installed/configured) succeeded:

- `Naca0012AdversarialVV.test.ts`: `15/15 PASS` (`622ms`)
- `Phase4Mission032MeshSelfSimilarity.test.ts`: `5/5 PASS` (`1.35s`)
- `Phase4Mission031CallerMigration.test.ts`: `6/6 PASS` (`405ms`)
- `Phase4Mission030GciContract.test.ts`: `7/7 PASS` (`404ms`)
- `Phase4Mission028TargetedRemediation.test.ts -t M28-05`: `1/1 PASS`, `5 skipped` (`759ms`)
- `Phase4Mission029BenchmarkClosure.test.ts -t M29-03`: `1/1 PASS`, `6 skipped` (`960ms`)
- `MeshFramework.test.ts`: `3/3 PASS` (`483ms`)
- `MeshAdversarial.test.ts`: `5/5 PASS` (`418ms`)
- `HardAcceptanceGate069.test.ts`: `10/10 PASS` (`648ms`)
- `Phase4Mission027NumericalClosure.test.ts -t M27-04`: `1/1 PASS`, `7 skipped` (`1.12s`)
- `Phase4Mission027NumericalClosure.test.ts -t M27-05`: `1/1 PASS`, `7 skipped` (`1.01s`)
- `Phase4CfdNaca0012RootCauseAndBfs001.test.ts -t NACA-P0-3`: `1/1 PASS`, `5 skipped` (`574ms`)
- `Phase4CfdNumericalIntegrityRemediation001.test.ts -t DEF-EUC-04`: `1/1 PASS`, `5 skipped` (`617ms`)
- `Phase4Mission029BenchmarkClosure.test.ts -t M29-04|M29-05|M29-06`: `3/3 PASS`, `4 skipped` (`565ms`)
- `compile_applet`: `PASS` | `lint_applet` (`timeout 120 tsc --noEmit`): `PASS`

**Explicitly `NOT_RUN`:**
- `Phase4Mission020RepairVerification.test.ts -t M20-C01` (heavy `beforeAll` solver loop)
- `Phase4Mission021ClosureVerification.test.ts -t M21-03` (heavy `beforeAll` solver loop)

---

## 5. Single Recommended Next Action

Design and verify a finer, wall-treatment-compatible, localized-spacing self-similar NACA0012 O-grid family (or controlled higher-order convection study) in a dedicated follow-up mission before attempting to declare `GCI_VALID`.

**M033 was NOT initiated.**
