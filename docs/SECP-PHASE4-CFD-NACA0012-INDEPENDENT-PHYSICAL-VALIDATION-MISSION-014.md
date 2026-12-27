# SECP-PHASE4-CFD — Mission 014: Independent Physical Validation of NACA 0012

- **Mission ID:** `SECP-PHASE4-CFD-M014`
- **Execution Mode:** `READ-ONLY FIRST` (no source code patch applied; zero protected or Mission 013 source files modified)
- **Final Classification:** **`PHYSICAL_VALIDATION_FAILED`**
- **Companion Data Report:** `docs/SECP-PHASE4-CFD-NACA0012-INDEPENDENT-PHYSICAL-VALIDATION-MISSION-014.json`
- **Independent Verification Suite:** `src/engine/validation/__tests__/Phase4Mission014IndependentPhysicalValidation.test.ts`

---

## 1. Mandatory Qualification Status Table

| Domain | Status | Evidence Summary |
|---|---|---|
| Software integrity | **PASS** | 9/9 protected files, 2/2 M13 source files, 4/4 M11 source files, and 3/3 historical test files match baseline SHA-256 bit-for-bit; `tsc --noEmit` exit `0`; **39/39** tests pass. |
| Mathematical & operator correctness | **PASS (with secondary finding)** | Pressure-force integration error `0.000e+0 N`; wall normals 100% fluid→wall (Gauss closure `≤ 3.19e-17`); wind-axis rotation parity `≤ 1.11e-16`; `AoA=0°` symmetry `CL = 1e-6`, `symRMS = 0.00000`. **New finding:** `UnifiedWallShear.ts:335-337` uses full `uCell` (including `u·n`) instead of tangential velocity only (~`8.44%` spurious normal-vector leakage at `AoA=10°`). |
| Numerical convergence | **PARTIAL** | All `FOU` accepted cases reach `CONVERGED` (`continuityL1 ≤ 2.72e-14`, `momentumLinf ≤ 2.92e-6`). `SOU` (`LINEAR_UPWIND`) reaches `CONVERGED` at `AoA=0°` and `AoA=2°`, but hits `MAX_ITERATIONS_REACHED` (`200` iters) at `AoA=10°`. |
| Grid convergence | **INVALID** | Sequence `{24×16 (h1=0.015), 36×24 (h1=0.010), 48×24 (h1=0.010)}` fails ASME V&V 20-2009: `r_n(2→1) = 1.0`, `r_h1(2→1) = 1.0`, `r_s = [1.50, 1.333]`, coarsest mesh `accepted = false` (`gEff = 1.3910–1.4174 > 1.30`), and `y+ mean = 799–1700`. |
| Static pressure validation (`Cp(x/c)`) | **`INPUT_MISSING`** | No experimental NACA 0012 surface `Cp(x/c)` tap dataset exists in the repository (no fabricated reference points). Internal `AoA=0°` symmetry passes (`symRMS = 0.00000 FOU / 0.00001 SOU`). |
| `CL` validation (`AoA=10°`, `Re=6e6`) | **PARTIAL (non-qualified)** | `FOU`: `0.9509` (`-11.54%`), `0.9685` (`-9.91%`), `0.9766` (`-9.16%`) vs Ladson `1.075 [1.06–1.09]`, masking severe drag error. `SOU` (`36×24`): `1.4169` (`+31.81%`, non-converged). |
| `CD` validation (`AoA=10°`, `Re=6e6`) | **FAIL** | `FOU`: `0.18881` (`+1,486.6%`), `0.16554` (`+1,291.1%`), `0.15265` (`+1,182.8%`) vs Ladson `0.0119 [0.0117–0.0121]` (**12.8×–15.9× experimental drag**, `97.7%` spurious pressure drag!). `SOU`: `0.26987` (`+2,167.8%`, non-converged). |
| Total pressure validation | **UNPROVEN** | Global mechanical energy dissipates properly (`Pt_out < Pt_in` on all 11/11 runs). However, local leading-edge overshoot persists in **both** cell-centered velocity (`maxCpTotal = 1.159–1.704`) and LSQ face-flux velocity (`1.144–1.997`), proving it is not solely a diagnostic artifact. |
| Physical qualification | **`NOT_PROVEN`** | Frozen governance invariant maintained. |
| Thermal qualification | **`UNPROVEN`** | Frozen governance invariant maintained. |
| Production capability | **`false`** | Frozen governance invariant maintained. |

---

## 2. P0 — Authoritative Reference Data Integrity

- **Primary Dataset:** `LADSON_1988_NACA0012` (`src/engine/benchmark/cfd/AuthoritativeReferenceData.ts`, SHA-256 `6a8672dd2a0c91f7e133c5a0470dadb21e362dec3582a8e5503479664297e13b`)
- **Citation:** Ladson, C. L. (1988), NASA TM-4074 / NASA TMR 2DN00 (`EXPERIMENTAL`, tripped fully turbulent BL)
- **Matched Condition:** `Re = 6 × 10⁶`, `Mach = 0.15`, `AoA = 10.0°`, `CL = 1.075 [1.06–1.09]`, `CD = 0.0119 [0.0117–0.0121]`
- **Surface `Cp(x/c)` Tap Dataset:** **`INPUT_MISSING`** (confirmed absent from `AuthoritativeReferenceData.ts`, `SECP082CfdBenchmarks.ts`, and `src/`).
- **Mach/Compressibility Note:** Prandtl–Glauert factor at `M = 0.15` is `1/√(1 − M²) = 1.01144` (`+1.14%`), `γM²/2 = 0.01575` (`1.58%`) — negligible relative to the `> 1,180%` drag discrepancy.

### Secondary Read-Only Code Audit Findings
1. **`UnifiedWallShear.ts:335-337` (NEW):** `forceOnFluidN` uses `diffusionConductance * (uWall - uCell)` including the wall-normal velocity component `u·n`, introducing a spurious wall-normal viscous force component (`~8.44%` vector discrepancy vs pure tangential shear at `AoA=10°`).
2. **`Fvm3DNavierStokesSolver.ts:1080`:** When callers omit `referenceAreaM2` (or pass `1.0`), it silently defaults to `totalWallArea / 2.0`, creating a `+1.935%` to `+2.050%` bias relative to planform `chord × span`.
3. **`Naca0012SstBenchmark.ts:281, 286, 361-376` (protected):** Uses `p_ref = 0.0` instead of `inletPressureMeanPa`, floors `u_tan_ref = max(u_rel, 0.8 Uinf)` in post-processed `cfData`, and holds `firstCellHeight` constant across grid levels.
4. **`SECP082CfdBenchmarks.ts:386`:** Hardcodes `yPlusActual: 15.4` instead of reading live solver `y+`.

---

## 3. Quantitative Results — Matched Ladson (1988) `AoA = 10.0°`, `Re = 6 × 10⁶` (`R = 10c`)

| Run | Cells | Accepted | State (Iters) | `CL` (Err%) | `CD` (Err%) | `CD_p` (`%`) | `CD_v` (`%`) | `y+` Mean | `max Cp_s0` | `max Cp_t0` | `max Cp_t,LSQ` | `Δp_t/q∞` |
|---|---:|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `24×16 FOU` | 400 | `false` | `CONVERGED_UNQUALIFIED` (68) | `0.9509` (`-11.54%`) | `0.18881` (`+1,486.6%`) | `0.18451` (`97.7%`) | `0.00430` (`2.3%`) | `1,254.1` | `1.0512` | `1.4524` | `1.7738` | `0.00918` |
| `36×24 FOU` | 888 | `true` | `CONVERGED` (119) | `0.9685` (`-9.91%`) | `0.16554` (`+1,291.1%`) | `0.16191` (`97.8%`) | `0.00364` (`2.2%`) | `805.6` | `1.0475` | `1.7043` | `1.9968` | `0.00790` |
| `48×24 FOU` | 1,176 | `true` | `CONVERGED` (143) | `0.9766` (`-9.16%`) | `0.15265` (`+1,182.8%`) | `0.14919` (`97.7%`) | `0.00347` (`2.3%`) | `798.9` | `1.0091` | `1.5649` | `1.7862` | `0.00725` |
| `36×24 SOU` | 888 | `true` | `MAX_ITERATIONS_REACHED` (200) | `1.4169` (`+31.81%`) | `0.26987` (`+2,167.8%`) | `0.26904` (`99.7%`) | `0.00083` (`0.3%`) | `859.1` | `1.0952` | `1.1965` | `1.2675` | `0.00829` |

---

## 4. Symmetry Check (`AoA = 0°`, `36×24`, `R = 8c`, `Re = 6 × 10⁶`)

- **`FOU`:** `CONVERGED` (74 iters), `CL = 0.000001`, `Cm = 0.000001`, `symRMS = 0.00000`, `CD = 0.038136` (`CDp = 0.031378 [82.3%]`, `CDv = 0.006758 [17.7%]`), `maxCpS0 = 0.8138`, `maxCpT0 = 1.3249`, `Δp_t/q∞ = 0.002389`.
- **`SOU`:** `CONVERGED` (93 iters), `CL = -0.000006`, `Cm = 0.000000`, `symRMS = 0.00001`, **`CD = 0.020184`** (`CDp = 0.013726 [68.0%]`, `-56.3%` pressure drag vs FOU; `CDv = 0.006458 [32.0%]`), `maxCpS0 = 0.8724`, `maxCpT0 = 1.1948`, `Δp_t/q∞ = 0.001261`.

---

## 5. `AoA = 2°` Baseline Audit (`R = 8c`, `Re = 6 × 10⁶`)

| Run | State (Iters) | `CL` | `CD` (`CDp` / `CDv`) | `y+` Mean | `max Cp_s0` | `max Cp_t0` | `max Cp_t,LSQ` | `Δp_t/q∞` |
|---|---|---:|---|---:|---:|---:|---:|---:|
| `24×16 FOU` | `CONVERGED_UNQUALIFIED` (61) | `0.20287` | `0.05421` (`0.04726` / `0.00695`) | `1,699.8` | `0.8104` | `1.4713` | `1.3740` | `0.003358` |
| `36×24 FOU` | `CONVERGED` (81) | `0.20751` | `0.04430` (`0.03779` / `0.00650`) | `1,110.5` | `0.9243` | `1.4055` | `1.3646` | `0.002739` |
| `48×24 FOU` | `CONVERGED` (94) | `0.20827` | `0.03844` (`0.03195` / `0.00649`) | `1,117.6` | `0.9456` | `1.3431` | `1.3796` | `0.002377` |
| `36×24 SOU` | `CONVERGED` (105) | `0.21956` | `0.02353` (`0.01750` / `0.00603`) | `1,048.5` | `0.9917` | `1.2042` | `1.2426` | `0.001441` |
| `48×24 SOU` | `CONVERGED` (137) | `0.22103` | `0.01908` (`0.01313` / `0.00595`) | `1,053.1` | `0.9678` | `1.1593` | `1.1708` | `0.001164` |

---

## 6. Minimum Additional Requirements Before Re-Attempting Physical Qualification

1. **Authoritative Experimental `Cp(x/c)` Data:** Import verified NASA TMR 2DN00 / Ladson (1988) or Gregory & O'Reilly (1970) surface pressure tap tables with provenance hashes.
2. **Self-Similar Valid GCI Mesh Triplet:** Refine `ns`, `nl`, **and** `1/h1` simultaneously by constant `r ≥ 1.3` (recommend `r = 1.5`), with `growthRate ≤ 1.25`, `accepted = true` on all levels, `R ≥ 20c–50c`, and proper `y+` (`30 ≤ y+ ≤ 300` for wall functions or `y+ ≤ 1` for Low-Re SST).
3. **Wall Shear Fix (`UnifiedWallShear.ts:335-337`):** Project viscous wall force onto the wall-tangential subspace (`u_tan = u - (u·n)n`) in a future authorized patch.
4. **Leading-Edge Accuracy & `SOU` Convergence:** Resolve the near-stagnation pressure–velocity coupling / flux mismatch (`maxVnFaceMinusVnInterpMS = 0.083–0.308 m/s`) that drives both `maxCpTotal > 1.15` and the `97.7%` spurious pressure drag.

---

## 7. Regression & Integrity Summary

- `npx tsc --noEmit`: **EXIT 0 (0 errors)**
- `Phase4Mission014IndependentPhysicalValidation.test.ts`: **10/10 PASS** (`127.76s`)
- `Phase4Mission013IndependentVerification.test.ts`: **10/10 PASS** (`331.08s`)
- `Phase4CfdWallTreatmentAndRelaxationPatch006.test.ts`: **9/9 PASS** (`81.99s`)
- `Phase4Mission010IndependentVerification.test.ts`: **10/10 PASS** (`179.40s`)
- **Total:** **39/39 PASS**
- **SHA-256 Integrity:** 9/9 protected files, 2/2 Mission 013 source files, 4/4 Mission 011 source files, 3/3 historical test files **unchanged bit-for-bit**.
- **New Test File SHA-256:** `a177cd5f8c27c6a96e6e34642d865e100ac3fd41408d315a80b49cf5addaa06d`
