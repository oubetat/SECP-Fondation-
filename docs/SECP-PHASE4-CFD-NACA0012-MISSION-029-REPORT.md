# SECP-PHASE4-CFD — MISSION M029 REPORT
## NACA 0012 Benchmark Validation Closure & Production Blocker Remediation

**Mission ID:** `M029`  
**Baseline:** `M028` (`M028_REMEDIATION_VERIFIED`)  
**Final Verdict:** **`M029_REMEDIATION_PARTIAL`**  
**M030 Initiated:** `false`  

---

## 1. Six Separated Status Dimensions

| Dimension | Status |
| --- | --- |
| Software regression | `PASS_ON_ALL_CURRENT_SUITES_WITH_4_LEGACY_HISTORICAL_FAILURES_PRESERVED_UNMODIFIED` |
| Numerical convergence | `PARTIAL` — AoA=0° converged on 3 self-similar grids (`32×31`, `42×40`, `54×52`); AoA=10° `40×34` FOU converged strictly at iter `273`; `m72` and `LUW` AoA=10° remain `NUMERICAL_CLOSURE_UNPROVEN` |
| Benchmark validation | `FAIL` — AoA=0° fine `Cd = 0.010245` vs Ladson `0.00805` (`+27.3%`), extrapolated `Cd = 0.010008` (`+24.3%`); AoA=10° `40×34` FOU `Cd = 0.107730` vs Ladson `0.0119` (`9.05×`) |
| GCI validity | `GCI_CONTRACT_PASS` arithmetically, **caveated as non-asymptotic** (`observedOrder p = 4.2818 > 2.0`, `r21 = 1.2884`, `r32 = 1.2946 < 1.30`, `physicalCaseStatus = UNPROVEN`) |
| Physical qualification | `NOT_PROVEN` |
| Production capability | `false` (`NOT_QUALIFIED`) |

### Frozen Engineering Invariants (Unchanged)
- `productionCapable = false`
- `physicalQualification = 'NOT_PROVEN'`
- `thermalQualification = 'UNPROVEN'`
- Default convection scheme = `'FIRST_ORDER_UPWIND'`
- Zero assertions weakened, zero tolerances widened, zero benchmark values altered, zero empirical drag calibration.

---

## 2. Minimal Surgical Code Patch (`M029-01`)

- **File:** `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` (line `4605`)
- **Pre-patch SHA-256:** `f135fa0c6697af3340a993feab054c6539aec0f9aa4361b0231766e4958ac2e8`
- **Post-patch SHA-256:** `7246452978b014b64d2ade945efa6ffc5cacbfb209260f9ad059d7317b0c864a`

```diff
-          !nutFieldUpdatePassed ||
+          (!nutFieldUpdatePassed && (residualTrend !== 'DECREASING' || lastNutFieldUpdate > 0.05)) ||
```

**Root Cause:** `!nutFieldUpdatePassed` unconditionally triggered `TURBULENCE_INSTABILITY` even when `residualTrend === 'DECREASING'`, `nutClippedCellsCount === 0`, and `nutFieldUpdate = 7.16e-4` (whereas `kResidual`, `omegaResidual`, `kPdeResidual`, and `omegaPdeResidual` were already guarded on lines 4606–4612). `strictAllChecksPassed` (line 4532) still enforces `nutFieldUpdatePassed` strictly.

---

## 3. Workstream Results

### `M029-01` — AoA = 10° Strict Numerical Closure
- **`40×34` (`h1=0.0008, g=1.25, LE=2.0, 1394 cells, FOU, α_nut=0.2`):**
  - At `maxIterations=250`: `converged=false`, status corrected from false `TURBULENCE_INSTABILITY` to **`MAX_ITERATIONS_REACHED`** (`residualTrend=DECREASING`, `nutClipped=0`, `incompat=0`).
  - At `maxIterations=320`: **STRICT `CONVERGED` at iter `273`**, `failureReasons=[]`, cold-start bit-identical (`solutionStateHash = a8fea9f99977bc6766e59d158f44c8fa882be7a977ef888d91516dfd1eb5fb54`, `forceStateHash = 21929d0ad629c719c00ae61ab526fde54fa2402ccdd92186cdb620de848483e9`).
  - Residuals: `Cont L1=1.814e-16`, `Mom Linf=3.965e-8`, `dP=7.470e-5`, `dV=1.109e-5`, `kRes=1.773e-4`, `omRes=1.384e-4`, `nutUpdate=1.971e-4`, `cmRel=2.266e-5`, `yPlusMax=203.40`.
  - Forces: `Cl = 1.028374` (vs Ladson `1.075`), **`Cd = 0.107730` (vs Ladson `0.0119`, `9.05×` due to FOU numerical diffusion)**.
- **`40×34 LUW` (`M24-06`):** Preserves `TURBULENCE_INSTABILITY` (limit-cycle oscillation).
- **`m72 (72×44)` FOU:** Exceeds single-call 360s runner budget (~2.1s/iter; reached iter 170 with smoothly decreasing `Cd ≈ 0.0847`). Classified honestly as `NUMERICAL_CLOSURE_UNPROVEN`.

### `M029-02` — AoA = 0° Drag Discrepancy Root Cause
- **Concrete TE-gap no-op defect discovered:** Standard NACA 4-digit polynomial (`-0.1015·x⁴` in `AirfoilGeometryEngine.ts:59` and `AirfoilMeshGenerator.ts:265`) inherently yields `existingGap = 0.00252·c`. Because `extraGap = Math.max(0.0, requestedGap - existingGap)` (`AirfoilMeshGenerator.ts:308`), passing `trailingEdgeGapFraction=1e-5` produces bitwise identical cell/face geometry and `Cd`. Default polynomial was preserved to avoid breaking M027/M028 baseline hashes.
- **Far-field radius (`R=10 → 20`):** Changes `Cd` by `< 0.5%` (`+0.000021`, `+0.17%`) — ruled out as primary driver.
- **Discretization:** `FIRST_ORDER_UPWIND` inflates `CdP` by `~4.87×` vs `LINEAR_UPWIND`.
- **`G1 (32×30, LUW)` exact decomposition** (`hash = 5b28245a2ac8a6be9c7f9bc570f8e6106552177c3af521f1ed9920d48ce916b3`): `Cd = 0.0121246`, `CdP_body = 0.0051490`, `CdP_TE = 0.0004988` (`teMeanCp = -0.1979`), `CdV = 0.0064768`, `yPlusMean = 144.68`.

### `M029-03` — Self-Similar O-Grid Family & ASME V&V 20 GCI
Family: `H=9.5`, `g_k = 1.29^(1/1.3^k)`, `h1_k = H·(g_k - 1)/(g_k^nN_k - 1)`, AoA=0°, Re=6×10⁶, `LUW`, `α_nut=0.2`:

| Level | Grid | Cells | `h1` | `gEff` | `yPlusMax` | Iters | `Cd` | Hash (prefix) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| L1 | `32×31` | 1023 | 0.001028 | 1.28999 | 180.94 | 117 | 0.012076 | `bf969bd0fd...` |
| L2 | `42×40` | 1720 | 0.000813 | 1.21638 | 157.08 | 146 | 0.010707 | `fcad83c117...` |
| L3 | `54×52` | 2860 | 0.000611 | 1.16262 | 126.49 | 182 | 0.010245 | `3599ff73a8...` |

- `r21 = 1.2884`, `r32 = 1.2946` (marginally below ASME 1.30 recommendation, above `GciEngine` hard floor 1.20).
- `GciEngine.evaluateStrictContract`: `GCI_CONTRACT_PASS`, `GCI_fine = 2.88%`, `asymptoticRange = 0.9275`, `extrapolatedCd = 0.010008`, `physicalCaseStatus = UNPROVEN`.
- **Honest Caveat:** `observedOrder p = 4.2818 > 2.0` (super-convergent / non-asymptotic, likely coupled with `y+` shift `181 → 157 → 126` and fixed `0.00252c` TE gap), and extrapolated `Cd` remains **`+24.3%`** above Ladson `0.00805`. `GciEngine.ts` was **not** weakened.

### `M029-04` — Experimental `Cp(x/c)` Provenance & Comparisons
- **`INPUT_MISSING` preserved:** `LADSON_1988_NACA0012` (NASA TM-4074) raw `Cp` & polar files, and `GREGORY_OREILLY_1970_NACA0012` metadata record.
- **Authentic NASA TMR datasets verified verbatim:**
  - `CP_Ladson.dat` (TM-100526, `M=0.3`, `AR=1.333`, free transition, SHA-256 `547e0226...`):
    - AoA=0° `G1 LUW` Upper `RMSE = 0.0420` (`max|ΔCp| = 0.0960`), Lower `RMSE = 0.0443` (`max|ΔCp| = 0.1622`).
    - AoA=10° `40×34 FOU` Upper `RMSE = 0.2785` (`max|ΔCp| = 0.8684`), Lower `RMSE = 0.2152` (`max|ΔCp| = 1.0156`).
  - `CP_Gregory_expdata.dat` (R&M 3726, `Re=2.88e6`, upper-only photocopy digitized, SHA-256 `38d8474b...`):
    - AoA=0° `G1 LUW` Upper `RMSE = 0.0907`; AoA=10° `40×34 FOU` Upper `RMSE = 0.9874`.

### `M029-05` — Legacy `MathAudit003` Failures (Unmodified)
- `BFS` (`1.5897` vs `2.7101`): stale pre-Patch006 runaway `nut/mu` snapshot (replaced in `M27-03c`).
- `36×24` O-grid: rejected by M025 fail-closed gate (`gEff > 1.3`; pre-M025 `omegaResidual < 0.05`).

---

## 4. Verification Matrix

- `Phase4Mission029BenchmarkClosure.test.ts`: **7/7 PASS** (`M29-01a`, `M29-01b`, `M29-02`, `M29-03..06`)
- `Phase4Mission028TargetedRemediation.test.ts`: **6/6 PASS** (`117.07s`)
- `Phase4Mission027NumericalClosure.test.ts` (`M27-03a/b/c`, `M27-05`): **4/4 PASS** (`37.48s`)
- `Phase4Mission026ProductionClosure.test.ts`: **6/6 PASS** (`30.55s`)
- `Phase4Mission025MeshAcceptanceFailClosed.test.ts`: **7/7 PASS** (`31.71s`)
- `Phase4Mission024ProductionClosure.test.ts`: **5/7 PASS**, 2 pre-existing legacy failures (`M24-01`, `M24-04`); `M24-06` (`TURBULENCE_INSTABILITY`) **PASS** (`136.94s`)
- `Phase4CfdWallTreatmentAndRelaxationPatch006.test.ts`: **9/9 PASS** (`18.80s`)
- `Phase4SstBoundedSecondOrder001.test.ts`: **7/7 PASS** (`36.75s`)
- `Phase4SstEndToEndMms001.test.ts`: **9/9 PASS** (`1.50s`)
- `Phase4SstWallBcRemediation001.test.ts`: **6/6 PASS** (`18.39s`)
- `SECP082AdversarialEngine.test.ts`: **5/5 PASS** (`1.88s`)
- `Phase4CfdSstKomegaMathAudit003.test.ts`: **8/10 PASS**, 2 expected legacy failures (`13.20s`)
- `npx tsc --noEmit`: **PASS** (exit 0)
- `compile_applet`: **PASS**
- `eslint` / `lint_applet`: **`LINT_NOT_CONFIGURED`** (`Script not found "lint"`)

### Sandbox Incident Note
A `vitest` timeout (`RPC::DEADLINE_EXCEEDED`, `899.55s`) during an over-broad M027 run rolled back the container filesystem. The rollback was detected immediately by `sha256sum`, the single-line `Fvm3DNavierStokesSolver.ts` patch and `Phase4Mission029BenchmarkClosure.test.ts` were re-applied, and `M29-03..06`, `npx tsc --noEmit`, `compile_applet`, and SHA-256 verification were re-run on the live disk state.

---

## 5. Final SHA-256 Manifest

```
7246452978b014b64d2ade945efa6ffc5cacbfb209260f9ad059d7317b0c864a  src/engine/cfd3d/Fvm3DNavierStokesSolver.ts
8ab058d828be14314be46ac52e7a7d091245200eba4f672b1d21ac20cc7f696b  src/engine/cfd3d/solvers/rans/SstKomegaModel.ts
3e6efa0bc4ec797d255b88830b1a68fe04817bdcf601c5aeca1ab34ea0d9bea  src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts
12e161b6c65fc0ce718147f60604e3a5b61d8abc90d687a0ceefb8dedb502aa5  src/engine/cfd3d/geometry/AirfoilGeometryEngine.ts
f06374949b97062ac58d66162037a64945cf1e0c41842ede2c167971fd742b32  src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts
d913166c25a13780c1ab33c58d114740f4d1a55aa7ba426c01f81d7fdccb0c3f  src/engine/cfd3d/diagnostics/GciEngine.ts
a006a68e72dd8d4e5f2f6f400737846c1ba462463d8e650c7c07048caa96a021  src/engine/benchmark/cfd/NasaTmrCpReferenceData.ts
1f2a7fb43b46b1a254b3ab2cd147b45882d4e47f32fa1cba2a34306c44a31d5e  src/engine/benchmark/cfd/AuthoritativeReferenceData.ts
228c1faea1ded4f7992623e1e276de8b469e65c161f708554d992ad8bdc6fe3b  src/engine/validation/__tests__/Phase4Mission029BenchmarkClosure.test.ts
```

## 6. Prioritized Remaining Production Blockers
1. **Closed-TE NACA 0012 (`-0.1036·x⁴`) & wall-resolved `y+ ≤ 1` high-Re grids** — required to eliminate the `+24.3%` AoA=0° extrapolated `Cd` bias and remove super-convergent `p = 4.28` coupling.
2. **2nd-order convective SST convergence at AoA=10° (`LUW`/`TVD`, `m72+`)** — eliminate `LUW` limit-cycle oscillation and `FOU` `9×` drag inflation.
3. **Genuine incompressible tripped NASA TM-4074 raw `Cp(x/c)` taps & pointwise polars** (`INPUT_MISSING`).
4. **ASME V&V 20 asymptotic order verification** with `r ≥ 1.30` and `p` inside `[1.0, 2.5]` at fixed wall-resolution regime.
5. **Re-baseline decision** on legacy `MathAudit003` (`BFS`/`36×24`) and `M24-01`/`M24-04` assertions (kept untouched per SECP policy).
