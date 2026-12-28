# SECP-PHASE4-CFD — MISSION 021 CLOSURE REPORT

**Mission ID:** `SECP-PHASE4-CFD-NACA0012-M021`  
**Scope:** Architectural Review Closure, Historical Regression Reconciliation, Scalar TVD Positivity Fix, and Empirical Physical Boundary Proof  
**Overall Verdict:** **NUMERICAL CLOSURE & TEST RECONCILIATION COMPLETE — `productionCapable = false`, `physicalQualification = NOT_PROVEN`, `thermalQualification = UNPROVEN`**

---

## 1. Executive Summary & Frozen Invariants

Mission 021 closes every remaining architectural, mathematical, diagnostic, and historical-regression issue flagged after Mission 020 while preserving strict qualification boundaries:

- `productionCapable`: **`false`** (frozen)
- `physicalQualification`: **`NOT_PROVEN`** (frozen)
- `thermalQualification`: **`UNPROVEN`** (frozen)
- `defaultUpwindScheme`: **`FIRST_ORDER_UPWIND`** (frozen)
- `AuthoritativeReferenceData.ts`: `surfaceCpTapTableStatus = "INPUT_MISSING"` (frozen)
- GCI separation: ASME V&V 20 structural verification reports `contractValidationStatus = "GCI_CONTRACT_PASS"` while physical qualification remains `physicalCaseStatus = "UNPROVEN"` unless steady convergence, wall compatibility, and matched experimental reference criteria are all satisfied simultaneously.

---

## 2. Source Code Fixes & Mathematical Clarifications

### 2.1 `ScalarTransportDiscretizer.ts` — Tier-A Positivity TVD Order Restoration (`BSO-3`)
- **Defect:** `cellBudget[i] = Math.max(b[i] + relaxTerm, 0)` collapsed to `0` on any cell with a negative manufactured source (`srcPeak < 0` on the downstream half of `BSO-3 phiPeak`), clamping `tvdTheta = 0` and dropping 2nd-order convergence from `> 1.9` to `0.9515`.
- **Fix:** When `rawRhs = b[i] + relaxTerm < 0`, include incoming M-matrix neighbor inflow `sum_{j != i} (-a_ij) * max(phi[j], 0)` and execute 8 monotone-downward fixed-point passes accumulating positive TVD incoming fluxes (`tvdInflow[i]`) into `(cellBudget[i] + tvdInflow[i]) / tvdOutflow[i]`.
- **Result:** `Phase4SstBoundedSecondOrder001.test.ts` restored **7/7 PASS** (`BSO-3` peak order `> 1.9`; `BSO-7` Dean channel converged at `4.198%` vs `4.091%`) and `Phase4Mission010IndependentVerification.test.ts` stayed **10/10 PASS**.

### 2.2 `Fvm3DNavierStokesSolver.ts` & `Fvm3DTypes.ts` — `fouFallbackFraction` Separation
- **Defect:** `extremaLimitedFaces` mixed genuine `alpha = 0` FOU fallbacks with partial limiters (`0 < psi < 1`) and downwind face-pair clamps (`alpha = 1`), inflating `fouFallbackFraction` to `0.3626` on `M13-T06` and `0.2595` on `M20` NACA0012 LUW.
- **Fix:** Added `isFouFallback` (`alphaAvg <= 1e-12`), `fouFallbackFaces`, and `partiallyLimitedFaces`.
- **Measured Impact:**
  - `M13-T06` (`24x16` `AoA=0°` LUW): `extremaOvershootFaces = 0`, `fouFallbackFraction = 0.0258` (`< 0.05`).
  - `M20` `36x32` `AoA=0°` LUW: `fouFallbackFaces = 21 / 2331` (`0.00901`), `partiallyLimitedFaces = 462`, `extremaOvershootFaces = 0`.
  - `M20` `36x32` `AoA=10°` LUW: `fouFallbackFaces = 22 / 2331` (`0.00944`), `partiallyLimitedFaces = 583`, `extremaOvershootFaces = 0`.

### 2.3 Skewed vs Collinear `LINEAR_UPWIND` Reconstruction (`M21-01`)
- On orthogonal/collinear stretched cells (`u(x,y) = 1 + 2x + 5y`, `fc=(0.10,0.10)`), `phi(fc) = 1.70 ∈ [1.60, 2.00]` reproduces the exact linear profile (`alphaAvg = 0.25`, zero limiting).
- On laterally skewed faces (`fc=(0.10,0.25)`, exact `u(fc) = 2.45 > 2.00`), strict face-pair clamping bounds `phi_face` to `phi_D = 2.00` (`alphaAvg = 1.0`, `isExtremaLimited = true`, `isOvershoot = false`, `isFouFallback = false`), trading linear-field exactness on skewed cross-stream gradients for strict boundedness.

### 2.4 `GciEngine.ts` — Explicit Structural vs Physical Separation (`M21-03`)
- Added `contractValidationStatus` (`GCI_CONTRACT_PASS | GCI_CONTRACT_FAIL`), `physicalCaseStatus` (`GCI_PHYSICAL_CASE_VALIDATED | UNPROVEN`), `physicalQualificationNote`, and optional `physicalEvidence`.
- Verified both positive (`GCI_CONTRACT_PASS` + `UNPROVEN`) and negative fail-closed paths in `M21-03`.

---

## 3. Physical Investigation Results (`AoA=10°`, `y+`, and Regional `Cp`)

### 3.1 `NACA0012 Re=6e6 AoA=10°` Steady RANS Closure (`M21-04`)
| Configuration | Iters | Termination | `CL` | `CD` | `kResidual` | `forceStabilityPassed` |
|---|---|---|---|---|---|---|
| `36x32 FOU` (baseline) | 217 | `CONVERGED` | 1.0198 | 0.1178 | 0.0485 | `true` |
| `36x32 LUW` (u=0.25, p=0.1, nut=0.02) | 250 | `MAX_ITERATIONS_REACHED` | 1.1870 | 0.1352 | 0.3058 | `false` |
| `36x32 TVD_MINMOD` (u=0.25, p=0.1, nut=0.02) | 250 | `MAX_ITERATIONS_REACHED` | 1.2174 | 0.1468 | 0.3535 | `false` |
| `36x32 WARM_TVD` (from FOU) | 120 | `MAX_ITERATIONS_REACHED` | 1.1205 | 0.0836 | 0.4668 | `false` |
| `36x32 WARM_LUW` (from FOU) | 120 | `MAX_ITERATIONS_REACHED` | 1.0899 | 0.0738 | 0.3466 | `false` |
| `48x40 TVD_VAN_LEER` (`h1=0.0014`) | 80 | `MAX_ITERATIONS_REACHED` | 1.0198 | 0.0843 | 16.063 | `false` |

- Warm-start TVD from converged FOU improved leading-edge suction peak from `-2.6943` to `-3.9624` (vs Ladson `-3.6981`) and reduced `rmseLE` by `5.6x` (`0.7739 -> 0.1387`), yet steady-RANS remains honestly non-convergent (no unverified URANS vortex-shedding claims).

### 3.2 Wall Treatment & `y+` Root-Cause Closure (`M21-05`)
- Tight LE localized `40x36` (`h1=0.0009, stagnationMultiplier=2.8, radius=0.012`) eliminates all `excessiveYPlusWallFaces` (`y+ max = 170.59 <= 300`, `maxNonOrth = 46.77° <= 70°`, `CD = 0.0106`), isolating remaining incompatibility solely to 2 LE stagnation faces (`y+=28.75`) and 1 blunt TE face (`xc=1, yc=0, uTan -> 0 => y+=0.19`).
- Contrasted cleanly with the internal Dean channel (`Re_H=5e4`), which converges with `compatible = true` and `0` incompatible wall faces.

### 3.3 Matched-Condition Regional `Cp(x/c)` RMSE (`M21-06`)
| Case vs Experimental Reference | `rmseAll` | `rmseLE` (`<0.1`) | `rmseMid` (`0.1..0.85`) | `rmseTE` (`>0.85`) | `cfdMinCp` / `refMinCp` |
|---|---|---|---|---|---|
| `AoA=0° Re=6e6` vs Ladson (Incomp) | 0.03816 | 0.06279 | 0.02807 | 0.02429 | -0.4252 / -0.3644 |
| `AoA=0° Re=6e6` vs Ladson (PG `M=0.3`) | 0.04970 | 0.07659 | 0.04073 | 0.02182 | -0.4457 / -0.3644 |
| `AoA=0° Re=2.88e6` vs Gregory (Matched) | 0.07445 | 0.12245 | 0.01314 | 0.02155 | -0.4240 / -0.4194 |
| `AoA=10° FOU` vs Ladson (Incomp) | 0.38119 | 0.77386 | 0.11599 | 0.25742 | -2.6943 / -3.6981 |
| `AoA=10° WARM_TVD (120)` vs Ladson (Incomp) | 0.20002 | 0.13870 | 0.20642 | 0.26670 | -3.9624 / -3.6981 |
| `AoA=10° FOU` vs Gregory (`Re` mismatch) | 1.13363 | 1.95043 | — | — | -2.6943 / -5.2407 |

---

## 4. Verification & Build Summary

- **`Phase4Mission021ClosureVerification.test.ts`**: **6/6 PASSED** (`319.30s`)
- **`Phase4Mission020RepairVerification.test.ts`**: **8/8 PASSED** (`343.18s`)
- **`Phase4Mission019ClosureAndVerification.test.ts`**: **5/5 PASSED** (`346.62s`)
- **`Phase4Mission013IndependentVerification.test.ts`**: **10/10 PASSED** (`M13-T01..06` 6/6 in `137.10s`; `M13-T07..10` 4/4 in `187.52s`)
- **`Phase4Mission010IndependentVerification.test.ts`**: **10/10 PASSED** (`143.26s`)
- **`Phase4SstBoundedSecondOrder001.test.ts`**: **7/7 PASSED** (`64.44s`)
- **`Phase4SstWallShearCoupling001.test.ts`**: **PASSED**
- **`Phase4Sst3DMomentumRemediation001.test.ts`**: **6/6 PASSED**
- **`Phase4CfdNumericalIntegrityRemediation001.test.ts`**: **6/6 PASSED**
- **`Phase4SstWallTreatmentCfEnergy001.test.ts`**: **4/4 PASSED** (`WCE-2..4` in 253s batch; `WCE-1` `138.71s` with `--testTimeout=240000`)
- **`compile_applet` & `tsc --noEmit` (`lint_applet`)**: **PASSED**

---

## 5. Verified Artifact & Source Checksums (SHA-256)

| File | SHA-256 |
|---|---|
| `src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts` | `060abf0c46cb5fd0b863de9fa77ffe0c8c6af86275e83333a87ac7e08b02228c` |
| `src/engine/cfd3d/Fvm3DTypes.ts` | `1ee88f47e712b00132345d76e6513ed9e2e548fc8783b22f5d241ccb6ba3f287` |
| `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` | `f7241c8a4375715b46f21432f6e0199bb4004b06353df3ac2018963d3bb11e21` |
| `src/engine/cfd3d/diagnostics/GciEngine.ts` | `d913166c25a13780c1ab33c58d114740f4d1a55aa7ba426c01f81d7fdccb0c3f` |
| `src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts` | `be7e253c91f9b667cb74dc0feda3934134dd414e43a721fdb1059622a2db4ba1` |
| `src/engine/cfd3d/solvers/rans/UnifiedWallShear.ts` | `87531ac893c2e031db22bcf4c61a1bc05f435d1a41e63872f703de3dbfd4689a` |
| `src/engine/benchmark/cfd/AuthoritativeReferenceData.ts` | `1f2a7fb43b46b1a254b3ab2cd147b45882d4e47f32fa1cba2a34306c44a31d5e` |
| `src/engine/benchmark/cfd/NasaTmrCpReferenceData.ts` | `a006a68e72dd8d4e5f2f6f400737846c1ba462463d8e650c7c07048caa96a021` |
| `src/engine/validation/__tests__/Phase4SstBoundedSecondOrder001.test.ts` | `c4f6c3c8fc647e0589b75166abe32cf9e570083841c43ea7c356ec9a26121f42` |
| `src/engine/validation/__tests__/Phase4Mission013IndependentVerification.test.ts` | `c8a2e286c16b049e214440b92d05ade0b5671eacf348039aee613c89370185cc` |
| `src/engine/validation/__tests__/Phase4Mission019ClosureAndVerification.test.ts` | `0eafb54201404ad8272901c1cb5cab88394487d7418180609306c65579e4b510` |
| `src/engine/validation/__tests__/Phase4Mission020RepairVerification.test.ts` | `1215e79971e9983374ac960d1f37f2498be0d6906bb6a0f68386fd8673611ff7` |
| `src/engine/validation/__tests__/Phase4Mission021ClosureVerification.test.ts` | `8c49fefb3d02e7047c61a2d5cfbc379c2280931024825aaf86f1d215bb9e090b` |
