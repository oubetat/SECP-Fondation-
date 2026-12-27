# SECP-PHASE4-CFD-BFS-NACA0012-GRID-AND-WALL-RESOLUTION-QUALIFICATION-008

- **Verdict:** `QUALIFICATION_PARTIAL`
- **Mode:** Read-only diagnostic qualification (**0 source files modified**)
- **Preserved Invariants:**
  - `productionCapable = false`
  - `physicalQualification = NOT_PROVEN`
  - `thermalQualification = UNPROVEN`
  - Default convection scheme: `FIRST_ORDER_UPWIND`
  - Protected files: `9/9 SHA-256 MATCH` (vs `BLUEPRINT-005.json`)
  - Patch-006 files: `8/8 SHA-256 MATCH` (vs `PATCH-006.json`)
  - All `11` historical failing tests preserved verbatim without tuning, weakening, or disabling.

---

## P0 — Evidence Integrity

All 9 protected files and all 8 Patch-006 files matched their exact SHA-256 digests both before and after running Mission 008 diagnostics. Prior Mission 006 and Mission 007 JSON/MD reports were verified on disk unchanged.

Two benchmark-runner instrumentation caveats were confirmed read-only:
1. `BackwardFacingStepBenchmark.runMeshRefinementStudy()` line 297 hardcodes `iterations: 0`; Mission 008 measured real iteration counts directly via `Fvm3DNavierStokesSolver.solve()`.
2. `Naca0012SstBenchmark.run()` lines 286–299 compute `cfData` with an approximate `u_tan_ref = Math.max(u_rel, Uinf * 0.8)` formula; Mission 008 extracted solver-consistent `UnifiedWallShear` `tau_w`/`Cf` and performed independent surface force integration.

---

## P1 — Backward-Facing Step (BFS) Mesh Qualification

Reference: Driver & Seegmiller (1985), `ER = 1.125`, `Re_H = 36,000`, `Xr/H = 6.26 ± 0.10`.

Baseline discrepancy resolved: `BackwardFacingStepBenchmark.run()` defaults to `6+24 x 4+8 x 1` (`336` cells -> `Xr/H = 2.6651`), whereas `runMeshRefinementStudy()` uses `4+16 x 2+6` (`152`), `6+24 x 3+9` (`342`), and `8+32 x 4+12` (`608`).

| Mesh | Cells | Conv | Iters | `xrU/H` | `xrTau/H` | Err vs 6.26 | `y+` All [min, med, max] | `y+` Downstream [min, med, max] | `nut/mu` max | Mass rel |
|---|---:|---|---:|---:|---:|---:|---|---|---:|---:|
| `COARSE_4+16x2+6` | 152 | Yes | 74 | 1.3634 | 1.4434 | 76.94% | [77.07, 980.95, 1094.24] | [77.75, 228.31, 257.30] | 364.73 | `5.93e-15` |
| `MEDIUM_6+24x3+9` | 342 | Yes | 96 | 2.4272 | 2.3782 | 62.01% | [28.76, 667.72, 761.17] | [28.76, 157.89, 181.80] | 555.49 | `4.39e-16` |
| `BASELINE_6+24x4+8` | 336 | Yes | 104 | 2.6651 | 2.7546 | 56.00% | [18.56, 745.07, 845.75] | [18.56, 123.14, 141.01] | 554.20 | `4.39e-16` |
| `FINE_8+32x4+12` | 608 | Yes | 120 | 2.9552 | 2.8841 | 53.93% | [11.79, 505.19, 586.61] | [11.79, 122.76, 140.28] | 304.29 | `4.39e-16` |
| `XFINE_12+48x6+18` | 1368 | Yes | 186 | 3.3671 | 3.3887 | 45.87% | [13.49, 336.92, 404.70] | [13.49, 86.96, 97.23] | 245.04 | `4.39e-16` |

- **GCI (`152 -> 342 -> 608`, `xrTau`):** `p = 2.134`, `GCI_fine = 25.86%`, `AR = 0.747` (`REJECTED`, non-asymptotic).
- **GCI (`342 -> 608 -> 1368`, `xrTau`):** `p = 0.0063`, `GCI_fine = 7224.84%`, `AR = 1.657` (`REJECTED`, non-asymptotic; `xrTau` increased by nearly equal steps `+0.506` and `+0.505` despite `r21=1.50 > r32=1.333`).
- Every run satisfied `poissonConverged = true`, `poissonFailureCount = 0`, `omegaBcRes = 0`, and `massRel <= 5.93e-15`.
- **Root cause:** Uniform vertical spacing places excessive `y+` (`median 337–981`, `max 405–1094`) on the top wall and upstream floor while remaining non-asymptotic and strongly damped by `FIRST_ORDER_UPWIND`.

---

## P2 — NACA 0012 Mesh Qualification & Independent Force Audit

Reference: Ladson (1988), `Re = 6e6`, `M = 0.15`, `AoA = 10°`, `CL = 1.075 [1.06–1.09]`, `CD = 0.0119 [0.0117–0.0121]`. Solver is incompressible (`Prandtl-Glauert ~ 1.0114`, ~1.1% difference).

| Grid | Cells | Wall Faces | `accepted` | `gr_eff` | Conv | Iters | `CL` | `CD` (`CD_p` / `CD_v`) | `Cm` | `y+` [min, med, max] |
|---|---:|---:|---|---:|---|---:|---:|---|---:|---|
| `11x10` (`R=10, h1=1e-3`) | 170 | 17 | `false` | 2.623 | Yes | 38 | 0.9006 | 0.2138 (0.2093 / 0.00454) | 0.0672 | [10.73, 101.82, 148.21] |
| `16x11` (`R=10, h1=1e-3`) | 187 | 17 | `false` | 2.365 | Yes | 39 | 0.9020 | 0.2123 (0.2078 / 0.00446) | 0.0677 | [6.80, 101.84, 145.36] |
| `24x16` (`R=10, h1=1e-3`) | 400 | 25 | `false` | 1.739 | Yes | 71 | 0.9239 | 0.1868 (0.1828 / 0.00392) | 0.0610 | [4.59, 106.04, 156.63] |
| `32x24` (`R=10, h1=1e-3`) | 792 | 33 | `false` | 1.411 | Yes | 90 | 0.9486 | 0.1665 (0.1626 / 0.00387) | 0.0596 | [7.41, 111.70, 181.47] |
| `24x52` (`R=10, h1=1e-3`) | 1300 | 25 | **`true`** | **1.150** | Yes | 139 | **0.9897** | 0.1918 (—) | 0.0728 | [7.02, 83.26*, 149.27] |
| `48x16` (`R=10, h1=1e-3`) | 784 | 49 | `false` | 1.739 | Yes | 86 | 0.9398 | **0.1383** (—) | 0.0403 | [18.77, 91.48*, 226.86] |

*\*Mean `y+` reported from `sol.monitors.yPlus` for the two extra resolution runs.*

- **Independent force integration parity:** `dCL <= 2.2e-16`, `dCD <= 5.6e-17` across `11x10`, `16x11`, `24x16`, and `32x24`. Force normalization and surface integration are **ruled out** as the cause of `CD = 0.14–0.21`.
- **Pressure drag dominates:** `97.7%–97.9%` of total `CD` is pressure drag (`CD_p = 0.163–0.209` vs `CD_v = 0.00387–0.00454`).
- **Benchmark triplet degeneracy:** `11x10` and `16x11` produce **identical** 17-face airfoil surface discretizations (`leA = 0.009891`, `teA = 0.000504`), invalidating GCI (`monotonicityRatio = 16.08`). Fine triplet (`16x11 -> 24x16 -> 32x24`) also rejects GCI (`GCI_CL = 26.48%`, `GCI_CD = 59.66%`, `AR = 0.73–0.79`).
- **CRITICAL NEW DEFECT — Incompressible Stagnation Total-Pressure Overshoot (`DEF-M008-NACA-CP-TOTAL-OVERSHOOT`):**
  - Farfield pressure reference is correct (`inlet Cp ∈ [-0.015, +0.024]`, `outlet Cp ∈ [-0.004, +0.004]`).
  - Yet at the leading-edge nose cell, `24x52` produces static `Cp = +1.5486` and **`Cp_total = Cp + (|V|/Uinf)^2 = 2.1582`** (`> 1.000` Bernoulli incompressible limit!), and `48x16` still produces **`Cp_total = 2.1228`** (static `Cp = +1.3058`).
  - Increasing normal layers (`24x16 -> 24x52`, achieving `ogridAccepted = true`) improves `CL` (`0.924 -> 0.990`, `-7.94%` vs `1.075`) but raises `CD` (`0.1868 -> 0.1918`). Doubling surface panels (`24x16 -> 48x16`) cuts `CD` by **25.9%** (`0.1868 -> 0.1383`), yet `Cp_total_max` remains `> 2.12`.

---

## P3 — Wall Treatment Compatibility

**Zero** tested BFS (`0/10`) or NACA 0012 (`0/14`) runs achieved `wallCompatible = true`.
- **BFS `BASELINE` (`336` cells):**
  - `LOG_LAW_WALL_FUNCTIONS`: `conv = true` (`104` iters), `xrTau = 2.7546`, `y+ = [18.56, 845.75]` (`36` excessive-`y+`, `1` buffer).
  - `WALL_RESOLVED_LOW_RE`: `conv = true` (`208` iters), `xrTau = 2.8182`, `y+ = [9.22, 136.59]` (invalid for Low-Re `y+ <= 5`; `nut/muMax = 915.71`).
- **NACA 0012:**
  - `24x16 h1=1e-3 LOW_RE`: **fails convergence** (`MAX_ITERATIONS_REACHED`, `150` iters), `y+ = [15.86, 61.63]`.
  - `24x24 h1=1e-4 LOG_LAW`: `conv = true` (`75` iters), `y+ = [1.22, 15.30]` (buffer layer), `maxNonOrthogonality = 84.4°`, `skew = 3.938` (`DEGENERATE`).
  - `24x24 h1=1e-4 LOW_RE`: **fails convergence** (`MAX_ITERATIONS_REACHED`, `150` iters), `y+ = [1.50, 17.26]`, `maxNonOrthogonality = 84.4°`.

---

## P4 — Numerical Diffusion & Scheme Isolation

`FIRST_ORDER_UPWIND` remains the default scheme.

- **BFS `BASELINE` (`336` cells) OFAT:**
  - `SST + FOU`: `xrTau = 2.7546` (`56.00%` err), `nut/muMax = 554.20`
  - `SST + TVD`: `xrTau = 3.7892` (`39.47%` err), `nut/muMax = 441.25` (**`+1.03 H` shift**)
  - `SST + CENTRAL_DIFFERENCE`: `xrTau = 3.7474` (`40.14%` err), `nut/muMax = 432.78`
  - `K_EPSILON + FOU`: `xrTau = 3.1731` (`49.31%` err), `nut/muMax = 217.46` (note: algebraic `K_EPSILON` emits `kPdeRes = 0, omPdeRes = 0` and uses different inlet-adjacent `k/omega`)
  - `K_EPSILON + TVD`: `xrTau = 4.0784` (`34.85%` err), `nut/muMax = 219.47`
- **NACA 0012 `24x16` OFAT:**
  - `SST + FOU`: `conv = true` (`71` iters), `CL = 0.9239`, `CD = 0.1868`
  - `SST + CENTRAL_DIFFERENCE`: `conv = true` (`138` iters), `CL = 0.8333`, **`CD = 0.1421` (`-23.9%`)**
  - **`SST + TVD` — CRITICAL NEW DEFECT (`DEF-M008-NACA-TVD-OMEGA-EXPLOSION`):** `conv = false` (`150` iters, `MAX_ITERATIONS_REACHED`, **NOT** flagged `DIVERGED` because values stayed finite), **`omega` exploded to `max = 2.41e66` (`median = 1.12e25`, `omPde = 3.98e64`)**, and `k` collapsed to `0` across `>75%` of the domain (onset between iterations 10 and 30).

---

## P5 — Boundary Condition Impact

- **`PRESSURE_INLET` static vs Bernoulli total pressure:** `NON_BLOCKING` for both benchmarks (`0` faces on BFS, `0` faces on NACA 0012).
- **`FARFIELD` outflow turbulence `DIRICHLET`:** `NON_BLOCKING` for both benchmarks (`0` faces on BFS, `0` faces in default NACA 0012). Even when NACA `24x16` outer `OUTLET` faces were explicitly relabeled to `FARFIELD`, exact deltas were `dCL = 0`, `dCD = 0`, `dCm = 0`, `dOutOmMed = +0.0048`.
- **Farfield radius sweep (`NACA 24x16`, `R = 10 -> 20 -> 30`):** `CL` moved `0.9239 -> 0.9388 -> 0.9442` (`+2.19%`), `CD` moved `0.1868 -> 0.1896 -> 0.1908` (`+2.19%`, partly due to `gr_eff` stretching `1.739 -> 1.889` at fixed `ny = 16`). `outOmMed` decayed monotonically `2.195 -> 1.202 -> 0.844`.

---

## P6 — Regression Reconciliation (11 Historical Failures)

- `trueCodeRegressions = 0`, `obsoleteAssertions = 11`.
- **Honest replacement-test coverage audit (4-criterion check):**
  - `COVERED` directly by `Patch006.test.ts` (`6/11`): `MathAudit003:612`, `004:219`, `004:417`, `004:457`, `005:347`, `005:400`.
  - `PARTIAL_COVERAGE` (`3/11`, stability/telemetry only — physical `Xr/H = 6.26` not asserted): `BFS-002-P2A:107`, `MathAudit003:482`, `004:95`.
  - `NO_DIRECT_REPLACEMENT_IN_PATCH006` (`2/11`):
    - `P0-2B` (`ConvergenceProvenanceRemediation001.test.ts:528`): no replacement test for farfield radius invariance of `omega` decay across `R=8` vs `R=32`.
    - `WSC-2` (`Phase4SstWallShearCoupling001.test.ts:335`, plus short-circuited line `336` where `g40 = 2.291e-4 > g16 = 1.701e-4` would also fail): no matched-residual mesh convergence test for TKE balance in `Patch006.test.ts`.

---

## P7 — Final 12-Axis Qualification Matrix

| # | Axis | Status | Key Evidence |
|---:|---|---|---|
| 1 | Source integrity | `PASS` | 9/9 protected + 8/8 Patch-006 SHA-256 match; 0 edits |
| 2 | Mathematical correctness | `PARTIAL` | Parity `<= 2.2e-16`; however NACA `Cp_total = 2.12–2.16 > 1.0` & TVD `omega = 2.41e66` |
| 3 | Numerical stability | `PARTIAL` | Stable under `FOU+LOG_LAW`; fails under `LOW_RE` & explodes under `TVD` on NACA |
| 4 | Linear convergence | `PASS` | `poissonConverged = true`, `poissonFailureCount = 0` on 100% of runs |
| 5 | Outer iteration convergence | `PARTIAL` | All `FOU+LOG_LAW` runs converge; NACA `LOW_RE` and `TVD` hit 150-iter cap |
| 6 | Mass conservation | `PASS` | Scaled imbalance `<= 8.35e-15` (BFS), `<= 1.17e-13` (NACA) |
| 7 | Wall-treatment compatibility | `FAIL_CLOSED_INCOMPATIBLE` | 0/10 BFS and 0/14 NACA runs satisfy `wallCompatible = true` |
| 8 | Mesh convergence | `NOT_PROVEN` | BFS `GCI = 25.86% / 7224.84%`; NACA `11x10/16x11` identical surface panels, fine `GCI_CD = 59.66%` |
| 9 | BFS reference agreement | `NOT_PROVEN` | `Xr/H = 3.39` at 1,368 cells (`45.87%` below `6.26 H`) |
| 10 | NACA 0012 reference agreement | `NOT_PROVEN` | `24x52`: `CL = 0.990` (`-7.94%`), `CD = 0.192` (`16.1x`); `48x16`: `CD = 0.138` (`11.6x`) |
| 11 | Physical qualification | `NOT_PROVEN` | Discretization, `y+`, FOU diffusion, `Cp_total` overshoot, and TVD defect remain open |
| 12 | Production readiness | `FALSE` | `productionCapable = false`, `thermalQualification = UNPROVEN` |
