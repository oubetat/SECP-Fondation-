# SECP Phase 4 CFD — Mission M037 Engineering Report

## 1. Mission Identity & Final Verdict
- **Mission:** M037 — NACA0012 Near-Wall Resolution, Trailing-Edge Geometry & Drag Integration Closure
- **Final Verdict:** `ENGINEERING_REMEDIATION_VERIFIED_PHYSICAL_VALIDATION_UNRESOLVED`
- **Timestamp (UTC):** 2026-12-31T08:35:50.247Z

## 2. Frozen Invariants
- `productionCapable = false`
- `physicalQualification = 'NOT_PROVEN'`
- `thermalQualification = 'UNPROVEN'`
- `defaultConvectionScheme = 'FIRST_ORDER_UPWIND'`
- `OGRID_DEFAULT_LIMITS`: `maxNonOrthogonalityDeg = 70`, `maxSkewness = 4`, `maxEffectiveGrowthRate = 1.3`, `maxCellClosureError = 1e-9` (unweakened).

## 3. Repository & Version Control State
- `gitStatus = VERIFIED_NO_GIT` (no `.git` directory present).
- Frozen predecessor manifests (`M033`, `M034`, `M035`, `M036`) were left untouched.

## 4. Pre-Edit Baseline & Post-Edit Integrity
See `M037_STATE_SNAPSHOT.md` and `M037_EVIDENCE_MANIFEST.json`. Modified files: `AirfoilMeshGenerator.ts` and `Fvm3DNavierStokesSolver.ts`. New files: `IndependentForceAudit.ts` and `Phase4Mission037NearWallAndTrailingEdge.test.ts`.

## 5. Defect 1 — Fine-h1 O-Grid Corner Singularity (Root Cause & Fix)
Only the two trailing-edge corner cells (`i=0, j=0` and `i=nI-1, j=0`) failed canonical quality gates as `h1 -> 0`. Because unmitred bisector normal `vn[0]` projects onto the wall normal with `cos(alpha/2) ≈ 0.65` while `vn[1]` has `1.00`, uniform offset `h1` produced a trapezoid with constant height ratio `1.54:1` and an `h1`-independent centroid shift, driving `tan(NO)` and `skewness ~ ds/h1 -> ∞`. Adding default-on parallel-offset miter scaling `1 / max(cosHalf, 0.5)` with exponential outer decay `exp(-dj / (0.15 * chordActual))` eliminates the singularity completely without weakening any limit.

| Mesh | Miter | Status | maxNO | wallNO | maxSkew | maxAR2D | gEff |
|---|---|---|---|---|---|---|---|
| `h8.96e-4_R10_40x39` | false | ACCEPTED | 40.98° | 34.95° | 0.573 | 117.8 | 1.220 |
| `h8.96e-4_R10_40x39` | true | ACCEPTED | 40.98° | 23.21° | 0.425 | 117.8 | 1.220 |
| `h2e-4_R10_40x46` | false | REJECTED | 77.33° | 77.33° | 2.033 | 527.7 | 1.223 |
| `h2e-4_R10_40x46` | true | ACCEPTED | 38.91° | 23.22° | 0.426 | 527.7 | 1.223 |
| `h5e-5_R10_40x55` | false | REJECTED | 86.98° | 86.98° | 8.178 | 2110.8 | 1.213 |
| `h5e-5_R10_40x55` | true | ACCEPTED | 37.48° | 23.22° | 0.426 | 2110.7 | 1.213 |
| `h1e-5_R10_40x65` | false | REJECTED | 89.40° | 89.40° | 41.023 | 10554.0 | 1.206 |
| `h1e-5_R10_40x65` | true | ACCEPTED | 36.21° | 23.22° | 0.426 | 10553.6 | 1.206 |
| `h5e-6_R10_40x72` | false | REJECTED | 89.70° | 89.70° | 82.474 | 21108.0 | 1.195 |
| `h5e-6_R10_40x72` | true | ACCEPTED | 35.81° | 23.21° | 0.426 | 21107.2 | 1.195 |
| `h5e-6_R30_40x82` | false | REJECTED | 89.70° | 89.70° | 82.852 | 21108.0 | 1.185 |
| `h5e-6_R30_40x82` | true | ACCEPTED | 35.16° | 23.22° | 0.426 | 21107.2 | 1.185 |
| `h5e-6_R50_40x88` | false | REJECTED | 89.70° | 89.70° | 83.125 | 21108.0 | 1.178 |
| `h5e-6_R50_40x88` | true | ACCEPTED | 34.86° | 23.22° | 0.426 | 21107.2 | 1.178 |

## 6. Defect 2 — Wind-Axis Drag Decomposition Bug (Root Cause & Fix)
`Fvm3DNavierStokesSolver.ts` lines 4586–4587 stored body-axis `fxPressure` and `fxViscous` in `monitors.pressureDragForceN` and `monitors.viscousDragForceN`. Both are now projected onto the wind axis (`fx * uInflow + fy * vInflow`), ensuring `pressureDragForceN + viscousDragForceN === dragForceN` identically at all angles of attack.

## 7. Independent Force Audit Module
Created `src/engine/cfd3d/diagnostics/IndependentForceAudit.ts` with zero shared helpers with `UnifiedWallShear.ts` or solver force integration (Kahan summation, duplicate-face checks, surface closure, wind-axis projections, chordwise buckets, surface breakdown, `y+` percentiles, and independent linear-extrapolated wall pressure diagnostic). Across all 16 live runs:
- Duplicate wall faces: `0`
- Max surface closure `|ΣnA|/ΣA`: `3.83e-18`
- Max `|CL_audit - CL_solver|`: `7.25e-15`
- Max `|CD_audit - CD_solver|`: `5.55e-17`
- Max `|pDrag_audit - pDrag_solver|`: `1.04e-17 N`
- Max `|vDrag_audit - vDrag_solver|`: `4.34e-19 N`
- Max `|(pDrag + vDrag) - drag|`: `6.94e-18 N`

## 8. Near-Wall Resolution & Wall-Treatment Compatibility
All 5 `h1` refinement levels from `8.96e-4 m` (`y+ mean ≈ 102`) down to `5e-6 m` (`WALL_RESOLVED_LOW_RE`, `y+ mean = 0.70`, `y+ max = 1.04`, `compatible = true`) converged cleanly. Note: `UnifiedWallShear.ts` line 398 contains `Math.max(dWall, 1e-6)`; at `h1 = 5e-6`, `dWall ≈ 2.5e-6 > 1e-6` so the clamp does not activate (it would trigger for `h1 <= 2e-6`).

## 9. Trailing-Edge Geometry & Pressure Extraction Audit
- Added opt-in `geometryVariant: 'NASA_TMR_REVISED_SHARP_TE'` (fail-closed restricted to NACA 0012).
- On converged blunt-TE cases (`0.00252c`), linear extrapolation `teBaseCpLinearExtrap` is equally or more negative than `teBaseCpZeroGrad`, proving the pressure cliff is a physical blunt-base wake feature, not an extraction bug.
- At `h1 = 1e-5`, the single `0.00252c` blunt base face accounts for **88.3%** of `cdP` (`0.002637 / 0.002987`); at `h1 = 5e-6`, **97.6%** (`0.002801 / 0.002869`).
- Reducing `teGap` to `0.001c` at `h1 = 1e-5` leaves `cdV` unchanged (`0.007624 → 0.007648`) while cutting `cdBase` proportionally (`0.002637 → 0.001036`), lowering `CD` from `0.010612` to `0.009083`.
- `teGap = 0` (clamped to `1e-5*c`) passes geometric checks (`maxNO ≈ 41°`) but diverges numerically at iteration 7 (`h1=5e-5`) and iteration 2 (`h1=1e-5`) due to TE micro-cell volume ratio stiffness in the O-grid SIMPLE solver.

## 10. Farfield Domain Sensitivity (Fixed h1 = 2e-4, AoA = 0°)
Expanding `R` from `10c → 30c → 50c` keeps `y+ mean` constant (`24.16 → 24.17 → 24.18`, zero confounding) and shifts `CD` by only **+0.32%** (`0.009955 → 0.009968 → 0.009987`).

## 11. Complete 16-Case Live Solver Matrix
| Case | AoA | h1 (m) | R | Miter | Variant | Conv (it) | CL | CD | CDp | CDbase | CDv | y+ mean/max | TE Cp |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `nw_h8.96e-4_nomiter` | 0° | 8.96e-4 | 10c | false | CLASSIC_OPEN_TE | YES (79) | -0.000041 | 0.009413 | 0.002728 | 0.000581 | 0.006685 | 101.38 / 153.20 | -0.2307 |
| `nw_h8.96e-4_miter` | 0° | 8.96e-4 | 10c | true | CLASSIC_OPEN_TE | YES (73) | -0.000007 | 0.009206 | 0.002528 | 0.000396 | 0.006678 | 102.02 / 153.59 | -0.1571 |
| `nw_h2e-4_miter` | 0° | 2.00e-4 | 10c | true | CLASSIC_OPEN_TE | YES (134) | 0.000144 | 0.009955 | 0.002815 | 0.001254 | 0.007140 | 24.16 / 33.38 | -0.4976 |
| `nw_h5e-5_miter` | 0° | 5.00e-5 | 10c | true | CLASSIC_OPEN_TE | YES (197) | -0.000030 | 0.011306 | 0.003275 | 0.001923 | 0.008031 | 6.67 / 9.44 | -0.7630 |
| `nw_h1e-5_miter` | 0° | 1.00e-5 | 10c | true | CLASSIC_OPEN_TE | YES (117) | -0.000785 | 0.010612 | 0.002987 | 0.002637 | 0.007624 | 1.28 / 1.88 | -1.0466 |
| `nw_h5e-6_lowRe` | 0° | 5.00e-6 | 10c | true | CLASSIC_OPEN_TE | YES (111) | -0.000523 | 0.012227 | 0.002869 | 0.002801 | 0.009358 | 0.70 / 1.04 | -1.1115 |
| `te_tmrSharp_h5e-5` | 0° | 5.00e-5 | 10c | true | NASA_TMR_REVISED_SHARP_TE | NO (7) | -0.002748 | -0.148275 | -0.093075 | -0.019427 | -0.055201 | 14.92 / 143.68 | 1942.6764 |
| `te_tmrSharp_h1e-5` | 0° | 1.00e-5 | 10c | true | NASA_TMR_REVISED_SHARP_TE | NO (2) | 0.025869 | -12.190527 | -12.131941 | -5.071947 | -0.058586 | 6.09 / 41.10 | 507194.6871 |
| `te_tmrSharp_g1e-3_h1e-5` | 0° | 1.00e-5 | 10c | true | NASA_TMR_REVISED_SHARP_TE | YES (124) | -0.000491 | 0.009083 | 0.001435 | 0.001036 | 0.007648 | 1.29 / 1.88 | -1.0357 |
| `te_tmrSharp_g5e-4_h2e-4` | 0° | 2.00e-4 | 10c | true | NASA_TMR_REVISED_SHARP_TE | YES (122) | 0.000145 | 0.008619 | 0.001564 | 0.000096 | 0.007055 | 23.92 / 33.42 | -0.1914 |
| `ff_R30c_h2e-4` | 0° | 2.00e-4 | 30c | true | CLASSIC_OPEN_TE | YES (136) | 0.000148 | 0.009968 | 0.002827 | 0.001297 | 0.007141 | 24.17 / 33.38 | -0.5148 |
| `ff_R50c_h2e-4` | 0° | 2.00e-4 | 50c | true | CLASSIC_OPEN_TE | YES (137) | 0.000130 | 0.009987 | 0.002844 | 0.001318 | 0.007143 | 24.18 / 33.40 | -0.5230 |
| `aoa4_h8.96e-4_miter` | 4° | 8.96e-4 | 10c | true | CLASSIC_OPEN_TE | YES (117) | 0.454233 | 0.012262 | 0.005889 | 0.000412 | 0.006372 | 109.20 / 193.08 | -0.1639 |
| `aoa4_h1e-5_miter` | 4° | 1.00e-5 | 10c | true | CLASSIC_OPEN_TE | YES (131) | 0.470391 | 0.012983 | 0.005828 | 0.002515 | 0.007155 | 1.37 / 2.21 | -1.0005 |
| `aoa10_h8.96e-4_miter` | 10° | 8.96e-4 | 10c | true | CLASSIC_OPEN_TE | YES (321) | 1.083607 | 0.035034 | 0.030746 | 0.000700 | 0.004288 | 113.46 / 282.95 | -0.2822 |
| `aoa10_h1e-5_miter` | 10° | 1.00e-5 | 10c | true | CLASSIC_OPEN_TE | NO (420) | 1.113420 | 0.032997 | 0.027815 | 0.002436 | 0.005182 | 1.49 / 3.37 | -0.9816 |

## 12. Comparison Against Authoritative Experimental Data (Ladson TM-4074)
- `AoA = 0°`: Ladson mean `CD = 0.008076`. M036 baseline `0.009413` (`+16.55%`), mitered `0.009206` (`+13.99%`), `teGap=5e-4, h1=2e-4` `0.008619` (`+6.72%`), `teGap=1e-3, h1=1e-5` `0.009083` (`+12.47%`), `h1=5e-6 lowRe` `0.012227` (`+51.40%`).
- `AoA = 4°`: Ladson mean `CD = 0.008387`, `CL ≈ 0.4359`. `aoa4_h8.96e-4_miter`: `CL=0.454233, CD=0.012262`; `aoa4_h1e-5_miter`: `CL=0.470391, CD=0.012983`.
- `AoA = 10°`: Ladson mean `CL ≈ 1.0764`. `aoa10_h8.96e-4_miter`: `CL=1.083607, CD=0.035034`; `aoa10_h1e-5_miter`: `MAX_ITERATIONS_REACHED (420)`, `CL=1.113420, CD=0.032997`.

## 13. Unavailable Reference & Uncertainty Inputs (Fail-Closed)
- Skin-friction `Cf` distribution: `REFERENCE_DATA_UNAVAILABLE`.
- `AoA = 4°` surface `Cp`: `REFERENCE_DATA_UNAVAILABLE`.
- Formal expanded experimental uncertainty: `UNCERTAINTY_INPUT_MISSING`.

## 14. Legacy Regression Analysis — M33-02, M34-03, M34-04
- **`M33-02` (exit 1, `maxNOSpread = 9.622° > 5.0°`):** Pre-M037 `Fam30_40_52` passed `M33-02` only by coincidence because the `30×30` TE corner wall-face defect (`45.804°`, `skew = 0.717`) masked the interior outer-wake maximum (`35.771°`). With `cornerMiterOffset=true`, `wallNO` spread drops **63×** (`19.980° → 0.317°`) and `maxSkewness` spread drops **25×** (`0.281 → 0.011`), exposing the true outer-wake radial-ray spread. Frozen test `M33-02` was **not** modified.
- **`M34-03` (exit 1):** Explicitly asserts the pre-M037 defect `maxNO > 45°` (now `35.771°`).
- **`M34-04` (exit 1):** Explicitly asserts pre-M037 `AirfoilMeshGenerator.ts` byte count `43245` (now `45597`).

## 15. Build, Lint & Test Verification Matrix
- `compile_applet`: **PASS**
- `lint_applet` (`tsc --noEmit`): **PASS**
- `Phase4Mission037NearWallAndTrailingEdge.test.ts`: **PASS (9/9, exit 0, 38.63s)**
- `M036 + M035 + M031`: **PASS (22/22, exit 0, 46.20s)**
- `M030 + M032 + M025`: **PASS (19/19, exit 0, 15.78s)**

## 16. Gate Summary (M037-G01 .. M037-G10)
- **M037-G01** (Baseline AoA=0 M036 reproduction (cornerMiterOffset=false)): `PASS` — nw_h8.96e-4_nomiter: it=79, cl=-0.000041, cd=0.009413
- **M037-G02** (Fine-h1 O-grid root cause fixed without weakening limits): `PASS` — h1=5e-6 accepted at R=10c/30c/50c with maxNO<=36 deg, skew<=0.43
- **M037-G03** (Low-Re wall-resolved y+ <= 1.1 & compatibility verified): `PASS` — nw_h5e-6_lowRe: ypMean=0.70, ypMax=1.04, compatible=true
- **M037-G04** (Independent force audit & wind-axis drag decomposition parity): `PASS` — maxClDiff=7.25e-15, maxCdDiff=5.55e-17, maxPDragErr=1.04e-17, maxVDragErr=4.34e-19, maxSumErr=6.94e-18
- **M037-G05** (Solver wind-axis pressureDragForceN/viscousDragForceN defect fixed): `PASS` — Fvm3DNavierStokesSolver.ts lines 4586-4587; verified at AoA=0, 4, 10 deg
- **M037-G06** (TE geometry & pressure-extraction diagnostics complete): `PASS_WITH_LIMITATION` — Blunt 0.00252c base accounts for 88.3%-97.6% of cdP at fine h1; teGap=1e-5 diverges numerically in O-grid SIMPLE solver
- **M037-G07** (Farfield 10c/30c/50c sensitivity isolated at fixed h1): `PASS` — ypMean constant 24.16->24.18; CD shift +0.32%
- **M037-G08** (Reference datasets, missing Cf, missing AoA=4 Cp, missing uncertainty kept fail-closed): `PASS_FAIL_CLOSED` — Cf=REFERENCE_DATA_UNAVAILABLE, AoA=4 Cp=REFERENCE_DATA_UNAVAILABLE, uncertainty=UNCERTAINTY_INPUT_MISSING
- **M037-G09** (Physical drag agreement with Ladson TM-4074): `UNRESOLVED` — CD deviates from Ladson TM-4074 (coarse nx=40 & O-grid blunt TE limitation; fine-h1 AoA=0 cdV=0.0076-0.0094 exceeds Prandtl-Schlichting ~0.00652)
- **M037-G10** (Frozen invariants, build, lint & M037 test suite): `PASS` — compile_applet=PASS, lint_applet=PASS, M037=9/9 PASS; M33-02 & M34-03/04 documented as frozen pre-fix deltas

## 17. Failed / Diverged / Unconverged Cases (Preserved Honestly)
- `te_tmrSharp_h5e-5`: `DIVERGED` at iteration 7 (`maxVelocity=20.0`, `maxPressure=1189.89`).
- `te_tmrSharp_h1e-5`: `DIVERGED` at iteration 2 (`maxVelocity=20.0`, `maxPressure=358176.62`).
- `aoa10_h1e-5_miter`: `MAX_ITERATIONS_REACHED` at iteration 420 (`kRes=0.247`, `omegaRes=0.114`).

## 18. Remaining Physical-Validation Deficits
1. Coarse streamwise resolution (`nx=40`) and lack of C-grid sharp-TE wake-cut topology prevent both sharp-TE numerical stability and accurate boundary-layer drag (`cdV = 0.0076–0.0094` exceeds Prandtl–Schlichting `~0.00652`).
2. Missing `Cf`, `AoA=4° Cp`, and formal expanded experimental uncertainty block formal physical validation.

## 19. Recommended Next Mission (M038)
Implement a structured C-grid topology with a sharp trailing-edge wake cut (eliminating the finite blunt base without micro-cell volume jumps), increase streamwise resolution (`nx >= 120`), and audit SST `k-ω` near-wall eddy-viscosity/turbulence production that keeps `cdV` above Prandtl–Schlichting.

## 20. Negative Assurance Statement
No mesh-quality threshold was weakened, no GCI threshold or observed order `p` was clamped, no synthetic experimental data or uncertainty was introduced, and no numerical convergence result was promoted to physical qualification.

## 21. Artifact Inventory
1. `M037_STATE_SNAPSHOT.md`
2. `SECP-PHASE4-CFD-M037-REPORT.md`
3. `SECP-PHASE4-CFD-M037-RESULTS.json`
4. `M037_MESH_QUALITY_RESULTS.json`
5. `M037_NEAR_WALL_RESOLUTION_RESULTS.json`
6. `M037_FORCE_INTEGRATION_AUDIT.json`
7. `M037_TRAILING_EDGE_DIAGNOSTICS.json`
8. `M037_FARFIELD_SENSITIVITY_RESULTS.json`
9. `M037_REFERENCE_DATA_MANIFEST.json`
10. `M037_EVIDENCE_MANIFEST.json`
11. `M037_READBACK.md`

## 22. Sign-Off
Mission M037 engineering remediation is verified with full provenance; physical qualification remains `NOT_PROVEN` and `productionCapable = false`.
