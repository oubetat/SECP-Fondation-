# SECP Phase 4 CFD — Mission M038 Engineering & Physical Validation Closure Report

## 1. Mission Identity & Final Canonical Verdict
- **Mission:** SECP-PHASE4-CFD-M038 — Physical Model Validation Closure, Experimental Evidence Recovery & Uncertainty-Quantified CFD Qualification
- **Predecessor:** SECP-PHASE4-CFD-M037 (`ENGINEERING_REMEDIATION_VERIFIED_PHYSICAL_VALIDATION_UNRESOLVED`)
- **Final Canonical Verdict:** `PHYSICAL_MODEL_DISCREPANCY_CONFIRMED`
- **Independent Audit Verdict (`M038_INDEPENDENT_AUDIT_REPORT.json`):** `PHYSICAL_MODEL_DISCREPANCY_CONFIRMED` (`9/9` checks PASS, `verdictMatches: true`)
- **Execution Date (UTC):** `2026-12-31`

---

## 2. Frozen Governance Invariants (Strictly Unmodified)
| Invariant / Parameter | Canonical Value | Status |
|---|---|---|
| `productionCapable` | `false` | FROZEN_PRESERVED |
| `physicalQualification` | `'NOT_PROVEN'` | FROZEN_PRESERVED |
| `thermalQualification` | `'UNPROVEN'` | FROZEN_PRESERVED |
| `defaultConvectionScheme` | `'FIRST_ORDER_UPWIND'` | FROZEN_PRESERVED |
| `OGRID_DEFAULT_LIMITS.maxNonOrthogonalityDeg` | `70` | FROZEN_PRESERVED |
| `OGRID_DEFAULT_LIMITS.maxSkewness` | `4` | FROZEN_PRESERVED |
| `OGRID_DEFAULT_LIMITS.maxEffectiveGrowthRate` | `1.3` | FROZEN_PRESERVED |
| `OGRID_DEFAULT_LIMITS.maxCellClosureError` | `1e-9` | FROZEN_PRESERVED |

---

## 3. Experimental Reference Provenance & Missing-Input Audit (Fail-Closed)
### 3.1 Retrieval Environment Disclosure
- Outbound HTTPS via `curl` failed in the sandboxed runtime (`CURL_FAILED`). All reference evidence used in M038 comes from SHA-256 verified verbatim NASA Langley Turbulence Modeling Resource (TMR) datasets already persisted in repository source (`NasaTmrLadsonForceReferenceData.ts`, `NasaTmrCpReferenceData.ts`) cross-checked via web search for NASA TM-4074 repeatability bounds and NASA TMR NACA 0012 sharp-TE coordinates, and persisted into `m038_evidence/reference_data/`.

### 3.2 Dataset Inventory & Applicability Classification
| Dataset | Observables | Condition & Source SHA-256 | Applicability |
|---|---|---|---|
| **NASA TM-4074 (Ladson 1988)** `CLCD_Ladson_expdata.dat` | `CL(alpha)`, `CD(alpha)` (80/120/180 grit, tripped) | `Re = 6.0e6`, `M = 0.15`; raw SHA-256 `78cd2f6a...23357` | `REFERENCE_CONDITIONALLY_MATCHED` |
| **NASA TM-100526 (Ladson et al. 1987)** `CP_Ladson.dat` | `Cp(x/c)` upper & lower at `alpha = 0.0169°`, `10.0254°` | `Re = 6.0e6`, `M = 0.30`, free transition, `AR = 1.333`; raw SHA-256 `547e0226...c7af8` | `REFERENCE_CONDITIONALLY_MATCHED` |
| **ARC R&M 3726 (Gregory & O'Reilly 1970)** `CP_Gregory_expdata.dat` | `Cp(x/c)` upper surface only at `alpha = 0°`, `10°` | `Re = 2.88e6`, unknown `M`, photocopy digitized; raw SHA-256 `38d8474b...0647c` | `REFERENCE_MISMATCHED` (auxiliary only) |
| **NASA TMR NACA 0012 Cf** | None | `naca0012_val.html` states no known experimental `Cf` dataset exists | `REFERENCE_DATA_UNAVAILABLE` |
| **NASA TMR SSTm Context (CFL3D / FUN3D)** | `897x257` C-grid SSTm `CL`, `CD` at `AoA = 10°` | `Re = 6.0e6`, `M = 0.15` | `SECONDARY_CFD_REFERENCE_ONLY` |

### 3.3 Mandatory Missing-Input Tokens
- `experimentalCfData`: `REFERENCE_DATA_UNAVAILABLE` (Prandtl–Schlichting & Schoenherr flat-plate formulas used strictly as `AUXILIARY_PHYSICAL_SANITY_INDICATOR_ONLY`, never validation ground truth)
- `experimentalCpAlpha4`: `REFERENCE_DATA_UNAVAILABLE` (absent in both TM-100526 and RM 3726)
- `experimentalPressureVsViscousDragSplit`: `REFERENCE_DATA_UNAVAILABLE`
- `formalExperimentalUncertaintyBudget`: `UNCERTAINTY_INPUT_MISSING` (provisional RSS of TM-4074 repeat bounds and grit spread used only for diagnostic bounding)
- `validationAcceptanceCriterion`: `VALIDATION_ACCEPTANCE_CRITERION_UNDEFINED` (no arbitrary numeric pass/fail gate invented)

See `M038_REFERENCE_TO_CFD_MAPPING.json` for full 17-parameter matching, applicability, and mismatch quantification (e.g., `M = 0` incompressible vs TM-4074 `M = 0.15` `sqrt(1-M^2)=0.9887` and TM-100526 `M = 0.30` `sqrt(1-M^2)=0.9539`; classic `0.00252c` blunt TE vs `NASA_TMR_REVISED_SHARP_TE`; missing 3D wind-tunnel sidewall & blockage corrections).

---

## 4. Production Code Root-Cause Fix & Verification (Low-Re Wall Closure)
### 4.1 Root Cause
In `ScalarTransportDiscretizer.ts` and `Fvm3DNavierStokesSolver.ts` (`lowReOmegaWallFn`, `lowReOmegaFinalFn`), the wall-adjacent cell center distance was clamped at `Math.max(d_bc, 1e-5)` (`diffFlux` `1e-5`) and wall `omega` was capped at `1e8`. For fine low-Re meshes (`h1 = 5e-6 m`, `dWall = 2.5e-6 m`), this inflated effective `d_bc` by `4x`, reducing Menter's analytical wall value `omega_wall = 60*nu/(beta1*d^2)` by **`16x`** (`~2.04e5..2.24e5` pre-patch at `h1=1e-5`), corrupting near-wall eddy viscosity and inflating `WALL_RESOLVED_LOW_RE` viscous drag by `+24%` (`0.009358` in M037 -> `0.007522` post-patch).

### 4.2 Production Patches & Exact SHA-256 Trail
1. **`src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts`**
   - Pre-edit SHA-256: `7caa0f5152f00c262c5bb691fe2a6c7dabd97b8909c2fa4fb62d1911ffb8a9f6`
   - Post-edit SHA-256: `0215bb226a21ee23f9e136e53536ae6719211ad768780286bc9dacbb81a6a5eb`
   - Change: Lowered `d_bc` wall floor from `1e-5` to `1e-8` (`diffFlux` `1e-9`) and raised `omegaWall` cap from `1e8` to `1e12`.
2. **`src/engine/cfd3d/Fvm3DNavierStokesSolver.ts`**
   - Pre-edit SHA-256: `0519767870ddcdd31ce35c3e76c4b3f552d880476aa43f52d65c9dab3e65a6c4`
   - Post-edit SHA-256: `6093b9b997bcbd9df87fb02b549f08abc6d202dfbf68694831a52ad2c249f9bf`
   - Change: Aligned `lowReOmegaWallFn` and `lowReOmegaFinalFn` with `1e-8` distance floor and `1e12` omega cap.

### 4.3 Post-Patch Verification (`h1 = 5e-6`, `y+Mean = 0.641`, `y+Max = 0.925`)
| Wall Treatment | `wallOmega` Range | `CDv` | `CD` | Relative `CDv` Diff |
|---|---|---|---|---|
| `WALL_RESOLVED_LOW_RE` (post-patch) | `1.818e6 .. 1.833e6` | `0.007522` | `0.010691` | **0.79%** |
| `AUTOMATIC_ALL_YPLUS` (post-patch) | `2.131e6 .. 2.133e6` | `0.007463` | `0.010629` | baseline |

**Discovered Contract Mismatch (`M038_ROOT_CAUSE_AND_PATCHES.json`):** At `h1 = 5e-6`, `nx = 40`, `Fvm3DNavierStokesSolver` flags `LEGACY_HAS_DEGENERATE_CELLS:maxAspectRatio=39999.77` even when `AirfoilMeshGenerator` accepts the mesh under `OGRID_DEFAULT_LIMITS`, returning `numericalStatus = INVALID` under `strictSteadyConvergence`.

---

## 5. Quantitative CFD vs. Experimental Comparison (27 Runs + 3 Diagnostics)

### 5.1 Integral Forces (`CL`, `CD`, Drag Decomposition) vs. Ladson NASA TM-4074 (`Re=6M, M=0.15`)
| Case ID | AoA | Grid / Variant | `CL` (CFD) | `CL` (Exp) | `CL` Err | `CD` (CFD) | `CD` (Exp) | `CD` Err | `CDp` (`TE_base`) | `CDv` |
|---|---|---|---|---|---|---|---|---|---|---|
| `nx_aoa0_nx60_h5e-5` | `0°` | `60x55`, Open TE, LUD+TMR | `-0.00006` | `~0` | — | `0.011053` | `0.008077` | **+36.85%** | `0.003253` (`0.001325`) | `0.007800` |
| `nx_aoa0_nx80_h5e-5` | `0°` | `80x55`, Open TE, LUD+TMR | `-0.00009` | `~0` | — | `0.010959` | `0.008077` | **+35.69%** | `0.003250` (`0.001036`) | `0.007710` |
| `te_aoa0_sharp_g2p5e-4_nx60` | `0°` | `60x55`, Sharp `2.5e-4c` | `-0.00004` | `~0` | — | `0.009557` | `0.008077` | **+18.33%** | `0.001797` (`0.000061`) | `0.007761` |
| `nw_h5e-6_lowRe_post` | `0°` | `40x72`, Low-Re `h1=5e-6` | `-0.00006` | `~0` | — | `0.010691` | `0.008077` | **+32.36%** | `0.003169` (`0.002562`) | `0.007522` |
| `sens_aoa0_fou_defaultBc` | `0°` | `40x55`, Frozen **FOU** | `+0.00003` | `~0` | — | `0.030709` | `0.008077` | **+280.2%** | `0.023053` (`0.002259`) | `0.007656` |
| `polar_aoa4p06_nx60` | `4.06°` | `60x55`, Open TE, LUD+TMR | `0.45986` | `0.43593` | **+5.49%** | `0.013399` | `0.008387` | **+59.76%** | `0.005865` (`0.001347`) | `0.007534` |
| `te_aoa4p06_sharp_g5e-4_nx60` | `4.06°` | `60x55`, Sharp `5e-4c` | `0.46029` | `0.43593` | **+5.59%** | `0.012046` | `0.008387` | **+43.63%** | `0.004538` (`0.000175`) | `0.007508` |
| `sens_aoa4p06_fou_tmrBc` | `4.06°` | `40x55`, Frozen **FOU** | `0.44317` | `0.43593` | `+1.66%` | `0.042175` | `0.008387` | **+402.9%** | `0.035184` (`0.002118`) | `0.006992` |
| `polar_aoa10p12_nx60` | `10.12°` | `60x55`, Open TE, LUD+TMR | `1.06301` | `1.07637` | **-1.24%** | **`0.036720`** | `0.011803` | **+211.10%** | `0.031434` (`0.002222`) | `0.005286` |

- **Machine-precision drag conservation (`AUD-05`):** Across all 27 cases, `max |(CDp + CDv) - CD| = 4.163e-17` and `max |(CD_TE_base + CD_nonBase) - CDp| = 6.939e-18`.
- **Secondary CFD comparison at `AoA = 10°`:** NASA TMR `897x257` C-grid SSTm (CFL3D/FUN3D) reports `CL = 1.0778..1.0840`, `CD = 0.01236..0.01253`, whereas our `nx=60` O-grid solver produces `CD = 0.036720` (`CD_nonBase = 0.029212`), nearly **`3x`** both experiment and reference SSTm CFD.

### 5.2 Surface Pressure `Cp(x/c)` vs. NASA TM-100526 (`Re=6M, M=0.30`) & Auxiliary RM 3726
- **`AoA = 0.0169°` (`polar_aoa0p0169_nx60` vs TM-100526):**
  - Upper RMSE `= 0.03577` (Prandtl–Glauert `M=0.3`: `0.04482`, Kármán–Tsien: `0.04831`), Lower RMSE `= 0.00879` (PG: `0.0201`, KT: `0.0218`).
  - Trailing-edge `Cp`: CFD `+0.3311` (Open TE) / `+0.2732` (Sharp `2.5e-4c`) vs TM-100526 `0.0973..0.1008` at `x/c = 0.949`.
- **`AoA = 4.06°`:** `REFERENCE_DATA_UNAVAILABLE` (CFD `upperMinCp = -1.4690`, `teCp = +0.2776`).
- **`AoA = 10.0254°` (`polar_aoa10p0254_nx60` vs TM-100526):**
  - Upper RMSE `= 0.26650` (PG: `0.32050`, KT: `0.47497`), Lower RMSE `= 0.17007`.
  - Suction peak: Incompressible CFD `minCp = -5.1002` vs TM-100526 `M=0.30` `-3.6981` (note: low-speed Gregory RM 3726 `Re=2.88M` is `-5.2407` — auxiliary mismatched-Re context only).

### 5.3 Skin Friction `Cf(x/c)` & Boundary-Layer Diagnostics
- Experimental `Cf` status: **`REFERENCE_DATA_UNAVAILABLE`**.
- Auxiliary sanity comparison (`nx_aoa0_nx60_h5e-5`): CFD `CDv = 0.007800` vs two-sided Prandtl–Schlichting turbulent flat-plate `0.006528` (`+19.5%`) and Schoenherr `0.005946` (`+31.2%`); local mean `Cf_CFD / Cf_Prandtl058 = 1.251`.

---

## 6. Grid Convergence (Unclamped GCI) & Combined Uncertainty Budget

### 6.1 Unclamped Roache GCI Studies (`M038_GRID_CONVERGENCE_AND_GCI.json`)
| Study ID | Observable | Grids `(f3 -> f2 -> f1)` | `r32 / r21` | `p` (Unclamped) | `GCI_fine` | Status |
|---|---|---|---|---|---|---|
| `SELF_SIMILAR_OGRID_AOA0_CD` | `CD` | `0.010467 -> 0.010189 -> 0.010701` (`32x38 -> 45x54 -> 64x76`) | `1.423 / 1.395` | `null` | `null` (`spread = 2.56e-4`) | `OSCILLATORY_CONVERGENCE` / `GCI_INVALID` |
| `STREAMWISE_NX_H5E5_AOA0_CD` | `CD` | `0.011244 -> 0.011053 -> 0.010959` (`nx=40 -> 60 -> 80`) | `1.220 / 1.152` | **`2.194`** | **`2.923%`** (`0.000320`) | `MONOTONIC_CONVERGING` / `GCI_VALID` |
| `STREAMWISE_NX_H5E5_AOA0_CDV` | `CDv` | `0.007999 -> 0.007800 -> 0.007710` | `1.220 / 1.152` | `2.660` | `3.183%` (`0.000245`) | `MONOTONIC_CONVERGING` / `GCI_NON_ASYMPTOTIC` |
| `STREAMWISE_NX_H5E5_AOA0_TE_BASE` | `CD_TE` | `0.001880 -> 0.001325 -> 0.001036` | `1.220 / 1.152` | **`1.827`** | `118.2%` (`phiExt=5.6e-5`) | `MONOTONIC_CONVERGING` / `GCI_VALID` |

### 6.2 Farfield Sweep at Lifting `AoA = 10.12°` (`nx = 40`, `h1 = 2e-4`)
- `R = 10c -> 30c -> 50c`: `CD` **worsens monotonically** (`0.036903 -> 0.042275 -> 0.048186`, `+30.6%`) and `CL` drops (`1.09590 -> 1.08577 -> 1.06386`) because O-grid radial stretching without a point-vortex farfield BC or wake-aligned C-grid degrades outer circulation and increases numerical dissipation.

### 6.3 Combined Uncertainty Budget (`U_val_prov = sqrt(U_num^2 + U_exp_prov^2)`)
*(Formal GUM budget = `UNCERTAINTY_INPUT_MISSING`; `E/U_val_prov` uses provisional repeatability + grit bands.)*

| Case | Obs | `S` (CFD) | `D` (Ladson) | `|E| = |S - D|` | `U_num` | `U_exp_prov` | `U_val_prov` | `|E| / U_val_prov` | Within `U_val_prov`? |
|---|---|---|---|---|---|---|---|---|---|
| `nx_aoa0_nx60_h5e-5` | `CD` | `0.011053` | `0.008077` | `0.002976` | `0.000328` | `0.000204` | `0.000386` | **`7.71`** | **NO** |
| `te_aoa0_sharp_g2p5e-4_nx60` | `CD` | `0.009557` | `0.008077` | `0.001481` | `0.000328` | `0.000204` | `0.000386` | **`3.83`** | **NO** |
| `nw_h5e-6_lowRe_post` | `CD` | `0.010691` | `0.008077` | `0.002614` | `0.000328` | `0.000204` | `0.000386` | **`6.77`** | **NO** |
| `polar_aoa4p06_nx60` | `CL` | `0.45986` | `0.43593` | `0.02393` | `0.01441` | `0.00569` | `0.01550` | **`1.54`** | **NO** |
| `polar_aoa4p06_nx60` | `CD` | `0.013399` | `0.008387` | `0.005012` | `0.000870` | `0.000382` | `0.000950` | **`5.28`** | **NO** |
| `te_aoa4p06_sharp_g5e-4_nx60` | `CD` | `0.012046` | `0.008387` | `0.003659` | `0.000870` | `0.000382` | `0.000950` | **`3.85`** | **NO** |
| `polar_aoa10p12_nx60` | `CL` | `1.06301` | `1.07637` | `0.01335` | `0.07318` | `0.00648` | `0.07347` | **`0.18`** | YES |
| `polar_aoa10p12_nx60` | `CD` | `0.036720` | `0.011803` | `0.024917` | `0.011293` | `0.000269` | `0.011297` | **`2.21`** | **NO** |

---

## 7. Trailing-Edge Geometry & Micro-Cell Stiffness Investigation
- Blunt `0.00252c` TE contributes **`+13.25` drag counts** (`CD_TE_base = 0.001325`, `40.7%` of `CDp`) at `AoA=0°, nx=60`, and **`+25.6` counts** (`80.8%` of `CDp`) at `h1=5e-6, nx=40`.
- `NASA_TMR_REVISED_SHARP_TE` at `gap = 2.5e-4c` eliminates almost all base drag (`CD_TE_base = 0.000061`, `0.61` counts), lowering `CD` from `0.011053` to `0.009557` (`teBaseCpLinearExtrap = -0.285`).
- Forensics on `gap = 1e-5c` (`diag_batch1.json` / `M038_TRAILING_EDGE_INVESTIGATION.json`) prove why `1e-5` fails: despite valid geometry (`maxNO = 40.85°`, `maxSkew = 0.423`), the TE micro-cell has `teOwnerVolume = 5.347e-10` vs `meshMaxVol = 0.7086` (`volRatio = 1.325e9`), driving `pressureCorrection` spikes to `6.45`, `kResidual` to `32.1`, and `omegaResidual` to `61.9`.

---

## 8. Serial Regression Suite Summary (`M038_REGRESSION_RESULTS.json`)
Executed serially across all **11** test suites (**74** tests total: **68 pass / 6 pre-existing legacy deltas**, **`0` M038-introduced failures**):
- **Passed 100% (8/11 suites):** `M038` (`6/6`), `M037` (`9/9`), `M036` (`10/10`), `M035` (`6/6`), `M032` (`5/5`), `M031` (`6/6`), `M030` (`7/7`), `M025` (`7/7`).
- **Pre-existing Legacy Baseline Deltas (Frozen tests NOT modified):**
  - `Phase4Mission034DragGciClosure.test.ts` (`1/4` pass; `M34-02` passed; `M34-01` `111 vs 113` iters on `30x30` mesh with `minDWall=5.8e-4m` unaffected by M038 `1e-8` floor and driven by M037 `cornerMiterOffset=true`; `M34-03` asserts pre-M037 `maxNO > 45°` vs `35.77°`; `M34-04` asserts M033 byte count).
  - `Phase4Mission033TrueClosure.test.ts` (`3/4` pass; `M33-02` asserts pre-M037 `maxNO` spread `<= 5°` vs `9.62°`).
  - `Phase4CfdSstKomegaMathAudit003.test.ts` (`8/10` pass; unchanged since M029/M030: BFS line 482 `2.7101 vs 1.5897` and M025-rejected `36x24` O-grid missing `sstDiagnosticCapture[100]`).
- **Build & TypeScript Lint:** `compile_applet` PASS; `lint_applet` (`tsc --noEmit`) exit `0`.

---

## 9. Root-Cause Conclusion & Prioritized Roadmap for M039+
Because observed drag discrepancies (`+18.3%` sharp-TE `AoA=0°`, `+43.6..59.8%` `AoA=4.06°`, `+211.1%` / `3.11x` at `AoA=10.12°`, with `|E|/U_val_prov = 2.21 .. 7.71`) cleanly exceed combined numerical and provisional experimental uncertainties even after fixing the low-Re `omega_wall` floor, the canonical M038 verdict is **`PHYSICAL_MODEL_DISCREPANCY_CONFIRMED`**.

**Prioritized Remediation Actions (Future M039+):**
1. **P0 — C-Grid Wake-Cut Topology:** Eliminate O-grid blunt TE micro-cell volume ratios (`1.3e9`) and align wake cells with lifting streamlines (`AoA=10°` `CD` drop target `0.0367 -> ~0.0124`).
2. **P0 — Point-Vortex Farfield Circulation BC:** Fix lifting farfield degradation (`R=10c->50c` `CD` drift `0.0369->0.0482`).
3. **P1 — Unify `AirfoilMeshGenerator` & `Fvm3DNavierStokesSolver` Aspect-Ratio Acceptance Contract:** Eliminate `LEGACY_HAS_DEGENERATE_CELLS` contradiction on valid low-Re `h1=5e-6` meshes.
4. **P1 — Compressibility (`M=0.15/0.30`) & Transition/SST Production Calibration:** Address `+19%` flat-plate `CDv` overshoot and high-`AoA` suction peak/non-base pressure drag.
5. **P2 — Formal Governance Review of Frozen `FIRST_ORDER_UPWIND` Default** (not altered in M038).
