# SECP Phase 4 CFD — Mission M036 Final Report

**Mission:** M036 — NACA0012 Physical Validation Deficit Remediation & Evidence-Based Closure  
**Predecessor:** M035 (`REMEDIATION_VERIFIED` / `PERFORMANCE_VERIFIED` / `PHYSICAL_VALIDATION_NOT_PASSED`)

## Mandatory Independent Track Verdicts

| Verdict Track | Status | Basis |
| --- | --- | --- |
| `SOLVER_REMEDIATION_VERDICT` | `REMEDIATION_VERIFIED` | Reproduced and fixed silent drop of turbulence-only `bcSpec` overrides in `Fvm3DNavierStokesSolver.solve()` Overload 1 (`M36-11` failed pre-patch with exit `1`, diff `0`; passed post-patch with exit `0`). |
| `REFERENCE_DATA_VERDICT` | `PARTIALLY_RECOVERED` | Verbatim `CLCD_Ladson_expdata.dat` (NASA TM-4074, `80/120/180` grit, `Re=6e6`, `M=0.15`) downloaded live and SHA-256 verified (`78cd2f6a...`), closing the missing `AoA=4°` force reference. `CP_Ladson.dat` and `CP_Gregory_expdata.dat` hashes verified exact. Surface `Cf` remains `REFERENCE_DATA_UNAVAILABLE`, `AoA=4°` `Cp` remains `REFERENCE_DATA_UNAVAILABLE`, and formal expanded experimental uncertainty remains `UNCERTAINTY_INPUT_MISSING`. |
| `NUMERICAL_VERIFICATION_VERDICT` | `VERIFIED_SEPARATE_FROM_PHYSICAL` | Direct wall pressure integration equals solver `cdP` to `< 1e-12` (`M36-06`); `AoA=0°` `40×39` tight run reached `momLinf=1.81e-9`, `kRes=1.90e-5`, `omRes=3.07e-6`; `AoA=10°` `40×39` converged at `iter=322` when given `maxIter=400`. GCI thresholds untouched; numerical pass never promotes physical validation (`M36-08`/`M36-09`). |
| `PHYSICAL_VALIDATION_VERDICT` | `PHYSICAL_VALIDATION_UNRESOLVED` | Controlled diagnostics isolated the `AoA=0°` `+16.55%` `CD` excess (`0.009413` vs `0.008076`) to `cdP = 0.002728` (vs `cdV = 0.006685` ≈ Prandtl–Schlichting `0.00652`) under coarse O-grid near-wall resolution (`h1=0.000896`, mean `y+=101.4`) and the blunt `0.00252c` TE pressure cliff (`+0.173` → `-0.232`). Lowering `h1` to `2e-4`/`5e-5` on the current O-grid fails the mesh quality gate (`maxNO = 77.3°`/`87.0°`). `AoA=4°` and `AoA=10°` show `+47.9%` and `+203%` `CD` excess vs recovered Ladson TM-4074. |
| `REGRESSION_VERDICT` | `PASS_WITH_EXPECTED_LEGACY_HASH_DELTA` | `compile_applet` PASS, `lint_applet` (`tsc --noEmit`) PASS, `M36` `10/10` PASS, `M35` `6/6` PASS, `M33` `4/4` PASS, `M30–32`/mesh `35/35` PASS. `M34-04` expectedly fails historical M033 byte check (`237776` vs `232690`). |
| `EVIDENCE_INTEGRITY_VERDICT` | `VERIFIED_NO_GIT` | `.git` absent; SHA-256 manifest readback verified live with `0` mismatches. |
| **Overall Mission Verdict** | **`PHYSICAL_VALIDATION_UNRESOLVED`** | Conditional remediation and reference-recovery scope closed honestly; no fabricated PASS and no qualification upgrade. |

---

## Track A — Authoritative Reference Data Recovery

All primary files were downloaded live via HTTPS from `https://tmbwg.github.io/turbmodels/` and SHA-256 hashed (`M036_REFERENCE_DATA_MANIFEST.json`):
- **`CLCD_Ladson_expdata.dat` (NASA TM-4074, Ladson 1988, `Re=6e6`, `M=0.15`, tripped):** `SHA-256: 78cd2f6aa4968e80f44cbf6c96f699bd9c6e45681d958ec528a10cf72ed23357`.
  - `α ≈ 0°`: `CD ∈ [0.00803, 0.00811]`, mean `0.008076` (3-grit empirical spread `0.00008`).
  - `α ≈ 4°` (**recovered verbatim**): 80 grit `(4.04°, CL=0.4316, CD=0.00823)`, 120 grit `(4.11°, CL=0.4397, CD=0.00879)`, 180 grit `(4.06°, CL=0.4365, CD=0.00814)` → mean `CL=0.4359`, `CD=0.008387` (grit spread `0.00065`).
  - `α ≈ 10°`: 80 grit `(10.12°, CL=1.0707, CD=0.01201)`, 120 grit `(10.10°, CL=1.0775, CD=0.01175)`, 180 grit `(10.18°, CL=1.0809, CD=0.01165)` → mean `CL=1.0764`, `CD=0.011803`.
- **`CP_Ladson.dat` (NASA TM-100526, 1987, `M=0.3`, `AR=1.333`, free transition at `Re=6e6`):** `SHA-256: 547e022634a360cd7697813543348cd447ee0038cdbc8f00a5296c7822ec7af8` (matches bundled `NasaTmrCpReferenceData.ts`). `REFERENCE_CONDITIONALLY_MATCHED` due to `M=0.3` and free transition. No `α=4°` zone exists in `CP_Ladson.dat`.
- **`CP_Gregory_expdata.dat` (ARC R&M 3726, 1970, `Re=2.88e6`, upper only, photocopy digitization):** `SHA-256: 38d8474bc67661c3cef5e4cd9eeddb95d4a436d06abc1f58a8518066f510647c` (matches bundled). `REFERENCE_MISMATCHED` vs `Re=6e6`.
- **`Cf` experimental data:** Explicitly `REFERENCE_DATA_UNAVAILABLE` per NASA TMR `naca0012_val.html`.
- **Formal uncertainty:** Explicitly `UNCERTAINTY_INPUT_MISSING` (empirical multi-grit spread is reported separately).

---

## Track B — Live Reproduction & Root-Cause Diagnostics

### B1. `AoA = 0°` (`40×39`, `Re = 6e6`, `SST_K_OMEGA`, `AUTOMATIC_ALL_YPLUS`, `LINEAR_UPWIND`)

| Experiment | Iters | `CL` | `CD` | `cdP` | `cdV` | `teCp` | Mean `y+` | Δ vs Ladson `0.008076` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline (`R=10c`, `h1=8.96e-4`) | 79 | `-0.000041` | `0.009413` | `0.002728` | `0.006685` | `-0.2307` | `101.38` | `+16.55%` |
| Tight convergence (`momTol=1e-5`) | 179 | `0.00000` | `0.009432` | `0.002742` | `0.006690` | `-0.2320` | `101.42` | `+16.79%` |
| TMR SST inflow (`Tu=0.052%, μt/μ=0.009`, w/ vel) | 84 | `-0.000112` | `0.009407` | `0.002723` | `0.006684` | `-0.2305` | `101.37` | `+16.48%` |
| Fixed `h1=8.96e-4`, `R=30c` (`ny=45`) | 78 | `-0.000070` | `0.009441` | `0.002760` | `0.006680` | `-0.2396` | `101.38` | `+16.90%` |
| Streamwise fine (`68×39`) | 85 | `0.00006` | `0.009433` | `0.002786` | `0.006647` | — | `102.35` | `+16.80%` |
| `BOUNDED_SECOND_ORDER_TVD` | 110 | `0.00001` | `0.011087` | `0.004491` | `0.006596` | — | `100.79` | `+37.28%` |
| `sstWallProductionConsistency + consistentWallGrad` | 78 | `-0.00004` | `0.009560` | `0.002708` | `0.006852` | — | `102.67` | `+18.38%` |

- **Exact Chordwise `cdP` Decomposition (`AoA=0°` tight, `cdP_direct = cdP_solver = 0.002742`):**
  - `LE [0, 0.05)`: `+0.010876` (`Cp ∈ [-0.388, +1.008]`)
  - `Front [0.05, 0.25)`: `-0.017386` (`Cp ∈ [-0.421, -0.370]`)
  - `Mid [0.25, 0.75)`: `+0.010158` (`Cp ∈ [-0.329, -0.102]`)
  - `Aft [0.75, 0.95)`: `+0.000412` (`Cp ∈ [-0.042, +0.024]`)
  - `TE [0.95, 0.998)`: `-0.001904` (`Cp ∈ [+0.077, +0.173]`)
  - `TEBase [0.998, 1.01]` (1 face, gap `0.00252c`): **`+0.000585` (`Cp = -0.232`)** — a `ΔCp = 0.405` cliff using zero-gradient wall pressure `p_wall = p[ownerCellId]`.
- **Ruled out:** Force integration bug (`Δ < 1e-12`), iterative convergence (`+0.000019`), streamwise `nx` (`+0.000020`), farfield extent at fixed `h1` (`+0.000028`), inflow turbulence (`-0.000006`).
- **Confirmed geometric blocker:** Shrinking `h1` to `2e-4` (`ny=46`) or `5e-5` (`ny=55`) to resolve the boundary layer below `y+ ≈ 100` fails `AirfoilMeshGenerator`'s quality gate (`maxNO = 77.3° > 70°` / `87.0° > 70°`, `maxSkewness = 8.18 > 4`, `maxAR = 1000 / 4000`). Solving this physically requires a C-grid or sharp-TE high-resolution topology — **not** weakening mesh quality gates or tuning solver constants.

### B2. `AoA = 4°` (`REFERENCE_RECOVERED` — `CLCD_Ladson_expdata.dat`)

- M035 `40×39` (`CL = 0.46226`, `CD = 0.012402`) vs recovered Ladson TM-4074 3-grit mean (`α = 4.04°–4.11°`, `CL = 0.4359`, `CD = 0.008387`, `CD ∈ [0.00814, 0.00879]`): **`CL` `+6.0%`, `CD` `+47.9%`**. Note `α=4°` surface `Cp` remains `REFERENCE_DATA_UNAVAILABLE`.

### B3. `AoA = 10°` (`40×39`) — Root Cause of M035 Non-Convergence

- **Root cause:** Under-iteration at `maxIter = 160`, NOT physical unsteadiness or numerical blow-up (`rawKNegativeCount=0`, `rawOmegaNegativeCount=0`, `numberOfNutClippedCells=0`, `poissonConverged=true`).
- Re-run with `maxIter = 400` converged at **`iter = 322`** (`momLinf = 7.39e-6`, `kRes = 0.0488`, `omRes = 0.0227`, `turbClamped = 0`): **`CL = 1.09892`** (`+2.1%` vs Ladson mean `1.0764`), **`CD = 0.035808`** (`cdP = 0.031555`, `cdV = 0.004253`, **`+203%`** vs Ladson `0.011803`). Under damped relaxation (`ω_u=0.35, ω_p=0.15`, `maxIter=200`), `CL` smoothly rose `1.041 → 1.0615` while `CD` smoothly dropped `0.0703 → 0.0599`. However, `CL`/`CD` were still shifting when `kRes` crossed the loose `0.05` threshold (`activeTurbTol`), confirming the drag deficit remains unresolved.

---

## Track C — Minimal Proven Solver Patch

- **File:** `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` (`lines 1284–1312, 1386–1404`)
- **Pre-edit:** `237215` B, `6d718ceae54b84d97cce399792031bf52794a3a06d73ab2ebce1e5c54676e042`
- **Post-edit:** `237776` B, `c8241906f42c91662aab9fd8a94f0660464925617edea038b22a9b5df1987d42`
- **Defect:** `solve()` Overload 1 checked only `'inletVelocityMS' in configOrRefAreaObj`, silently dropping turbulence-only `bcSpec` objects (`wallTurbulenceIntensity`, `inletEddyViscosityRatio`, `inletK`, `inletOmega`, `inletHydraulicDiameterM`) and falling back to internal-pipe defaults (`Tu=5.0%, μt/μ=10.0`).
- **Pre-patch failing test:** `M36-11` failed (`exit 1`, `received difference is 0`, `3.594255600978422e-7 === 3.594255600978422e-7`).
- **Post-patch passing test:** `M36-11` passed (`exit 0`, `kRes: 1.0808e+1 → 1.8977e+2`, `kTmrOuter < kDefaultOuter * 0.5`).
- **No speculative physics/tuning patches** were made to force drag agreement.

---

## Track F — Regression Matrix (Serial Execution)

| Command / Suite | Status | Exit | Runtime | Notes |
| --- | --- | ---: | ---: | --- |
| `Phase4Mission036PhysicalValidation.test.ts` (pre-patch `M36-11`) | FAIL (expected proof) | `1` | `4.90s` | Reproduced silent drop of turbulence-only `bcSpec` |
| `Phase4Mission036PhysicalValidation.test.ts` (final post-patch) | PASS (`10/10`) | `0` | `22.01s` | All M36-01..M36-12 contracts pass |
| `Phase4Mission035Remediation.test.ts` | PASS (`6/6`) | `0` | `18.45s` | Zero regression |
| `Naca0012AdversarialVV`, `M030–32`, 5 mesh tests | PASS (`6/6` files, `35/35`) | `0` | `2.98s` | Zero regression |
| `Phase4Mission033TrueClosure.test.ts` | PASS (`4/4`) | `0` | `71.90s` | Zero regression |
| `Phase4Mission034DragGciClosure.test.ts` | `3/4` (`M34-04` expected) | `1` | `159.63s` | `M34-04` checks historical M033 byte count `232690` vs `237776` |
| `compile_applet` | PASS | `0` | ~`9s` | `Build succeeded - the applet is compiled` |
| `lint_applet` (`timeout 120 tsc --noEmit`) | PASS | `0` | ~`52s` | `Linting completed successfully` |

## Frozen Invariants

- `productionCapable = false`
- `physicalQualification = 'NOT_PROVEN'`
- `thermalQualification = 'UNPROVEN'`
- `defaultConvectionScheme = 'FIRST_ORDER_UPWIND'`
