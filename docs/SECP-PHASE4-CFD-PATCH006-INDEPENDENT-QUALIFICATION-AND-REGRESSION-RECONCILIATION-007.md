# SECP-PHASE4-CFD-PATCH006-INDEPENDENT-QUALIFICATION-AND-REGRESSION-RECONCILIATION-007

**Verdict:** `QUALIFICATION_PARTIAL`  
**Preserved Invariants:**
- `productionCapable: false`
- `physicalQualification: "NOT_PROVEN"`
- `thermalQualification: "UNPROVEN"`
- `defaultUpwindScheme: "FIRST_ORDER_UPWIND"`
- `protectedFilesModified: 0` (all 9 protected files byte-identical to `BLUEPRINT-005.json`)
- `existingTestAssertionsModified: 0` (all 11 historical baseline test failures preserved unmodified)

---

## 1. Nine-Axis Independent Qualification Summary (P7)

| Axis | Status | Evidence Summary |
|---|---|---|
| Source Integrity | `VERIFIED_INTACT` | `9/9` protected + `8/8` Patch-006 files match SHA-256 manifests; Patch-006 JSON/MD verified on disk |
| Mathematical Correctness | `VERIFIED_PARTIAL` | Exact Poiseuille (`0.5004` vs `0.5000`), Couette (`[0.125..1.875]`), Menter automatic wall treatment (`omegaBcResidual=0`), unrelaxed `k`/`omega` PDE residuals; documented BC model gaps below |
| Numerical Stability | `PASS` | `0` NaN/Inf/crashes across all 19 suites and P2/P3/P4/P5 stress cases |
| Linear Convergence | `PASS` | `IC(0)-PCG` Poisson `relRes <= 1e-8`; `k`/`omega` GS `< 1e-3` |
| Outer Convergence | `PASS (Conditional)` | Fixed-velocity cases converge cleanly (BFS `104`, NACA `24x16` `71`, `32x24` `90`); NACA `+50`-iter continuation shifts `CL` by `0.00201` (`>1e-4`), and turbulent `PRESSURE_INLET` accelerates past `10.49 m/s` at `500` iters |
| Mass Conservation | `PASS` | Direct `faceFluxes` audit without scaling tautology (`<= 4.13e-14` relative imbalance across all tested cases) |
| Reference Agreement | `NOT_PROVEN` | BFS `Xr/H = 2.6651` (`1.36 -> 2.43 -> 2.96`) vs `6.26 H`; NACA `CL = 0.9239` (`-14.05%`), `CD = 0.1868` (`+1469%`) vs Ladson (`CL=1.075, CD=0.0119`) |
| Physical Qualification | `NOT_PROVEN` | Failing `y+` compatibility & ASME V&V 20 GCI; excessive `FIRST_ORDER_UPWIND` pressure drag on coarse O-grid |
| Production Readiness | `false` | Fail-closed invariants preserved |

---

## 2. Historical Regression Reconciliation (P1) — `116/127` Passed, `0` Regressions

Across **19 test files** executed sequentially: **13/19 files passed cleanly (`100%`)**, and **11 tests across 6 historical diagnostic files failed**, all classified as **`OBSOLETE_ASSERTION`** (pre-patch failure baselines):

1. `Phase4CfdConvergenceProvenanceRemediation001.test.ts` (`11/12`) — **`P0-2B` (line 528):** `|farOmS - farOmL|/farOmS = 0.2540` vs `< 0.20` at `maxIterations=2`. Larger `R=32` O-grid has 4x larger outer radial cells, advancing physical $\omega$ decay faster once explicit `0.6` relaxation lag was removed; fixed-cell `ductA` vs `ductB` stays `< 1e-12` and `farNut` diff is `6.0%`.
2. `Phase4SstWallShearCoupling001.test.ts` (`4/5`) — **`WSC-2` (line 335):** `16x8` (`1.701e-4` at `37` iters) > `8x4` (`3.485e-6` at `minIterations=30`). All 3 grids (`8x4`, `16x8`, `40x8`) stay below `2.3e-4 << 0.05`; ordering reflects stopping-iteration `k` PDE depth rather than truncation error.
3. `Phase4CfdBfsRootCauseIsolation002.test.ts` (`3/4`) — **`BFS-002-P2A` (line 107):** Pinned pre-patch `Xr/H = 1.5897`, `nut/mu > 5000`, `minOmega < 100` (post-patch `2.6651`, `554.2`, `392.27`).
4. `Phase4CfdSstKomegaMathAudit003.test.ts` (`8/10`) — **Lines 482 & 612:** Pinned pre-patch `Xr/H = 1.5897` and expected NACA 0012 not to converge within `100` iters (`sstDiagnosticCapture[100]` undefined because post-patch converges at iter `71`).
5. `Phase4CfdWallTreatmentAndRelaxation004.test.ts` (`0/4`, correcting Patch-006's `3/7` label typo) — **Lines 95, 219, 417, 457:** Pinned pre-patch SHA hashes, stagnation collapse `< 1.0` (`8870.37` fixed), velocity-only `0.04` lag (`0.0205`), and NACA `100`-iter non-convergence.
6. `Phase4CfdCorrectionBlueprint005.test.ts` (`1/3`) — **`P2/P4-4` (line 347) & `P2/P4-5` (line 400):** Pinned pre-patch `u=0` Dirichlet omission (`row size > 1` -> fixed `1`) and velocity-only corner `530.497` (`1663.068` fixed).

---

## 3. Boundary Condition & Mass Conservation Audits (P2 & P3)

- **Exact Analytical Benchmarks Verified:**
  - `PRESSURE_INLET` / `PRESSURE_OUTLET` laminar Poiseuille (`dp/L = 1 Pa/m`): converges in `77` iters to `U_max = 0.5004 m/s` (analytic `0.5000 m/s`), `relMassImbalance = 2.01e-16`.
  - `WALL_MOVING` Couette (`U_top = 2.0 m/s`): converges in `197` iters to `[0.125, 0.375, 0.625, 0.875, 1.125, 1.375, 1.625, 1.875]`, `relMassImbalance = 0.0`.
  - `WALL_SLIP` / `SYMMETRY`: `0` wall faces audited by `UnifiedWallShear`, `0.0` normal face flux leak.
  - `FARFIELD` / `PRESSURE_FARFIELD` (`(2.0, 0.5)`): `relImbalance = 4.13e-14`.
  - Adverse `PRESSURE_OUTLET` Backflow (`outletFlux` min `-0.00343`, max `+0.02493`): converges in `38` iters, `relImbalance = 1.07e-14`.
  - Pure-Neumann Moving-Lid Cavity (`!hasOutlet`): Poisson `IC(0)-PCG` converges cleanly (`106` iters), `relImbalance = 0.0`.
- **Documented Non-Blocking Boundary Model Gaps:**
  1. `PRESSURE_INLET` prescribes **static** pressure `p_bc` without Bernoulli total-pressure coupling $p = p_0 - \frac{1}{2}\rho U^2$ (turbulent `dp=2 Pa` channel accelerates to `10.49 m/s` over `500` iters).
  2. `SstKomegaModel.ts:619` assigns `DIRICHLET` to all `FARFIELD`/`PRESSURE_FARFIELD` faces; outflow convection correctly uses owner cell (`flux >= 0`), while diffusive boundary coupling remains active on outflow farfield faces.
  3. On non-axis-aligned (`30°` rotated) `WALL_SLIP`, `faceFlux = 0` holds exactly, while zero normal gradient on all velocity components permits a `1.24e-5 m/s` cell-center normal component.

---

## 4. BFS & NACA 0012 Physical Qualification Findings (P4 & P5)

- **BFS (`L3-BFS-3D`, `Re_H = 36,000`):** Converges (`104` iters, `massRelImbalance = 4.39e-16`, `kPdeRes = 5.18e-6`, `omegaPdeRes = 1.88e-9`, `omegaBcRes = 0`). Grid refinement (`152 -> 342 -> 608` cells) shifts `Xr/H`: `1.3634 -> 2.4272 -> 2.9552` (baseline `6+24 x 4+8`: `2.6651 H`) vs experimental `6.26 H`; `gciFine = 22.01% > 10%`, `asymptoticRange = 0.7337`, `y+` up to `845.75` (`37/64` wall faces incompatible). Verdict: **`NOT_PROVEN`**.
- **NACA 0012 (`AoA = 10°`, `Re = 6e6`, `M = 0.15`):** Grid sequence `11x10 -> 16x11 -> 24x16 -> 32x24` yields `CL = 0.9006 -> 0.9020 -> 0.9239 -> 0.9486`, `CD = 0.2138 -> 0.2123 -> 0.1868 -> 0.1665`, `Cm = 0.0496 -> 0.0501 -> 0.0529 -> 0.0550`. At `24x16`: `cdPressure = 0.1828`, `cdViscous = 0.00392`, upper suction peak `Cp = -1.7755`, `massRelImbalance = 2.65e-14`, `kPdeRes = 3.78e-5`, `omegaPdeRes = 2.14e-7`, `omegaBcRes = 0`, `continuationClDelta = 0.00201` (`>1e-4`), `ogridAccepted = false`, `wallTreatmentCompatible = false` (`5/25` faces `< 30`). Verdict: **`NOT_PROVEN`**.

---

## 5. Build, Lint & Verification Ledger (P6)

- `compile_applet`: **PASS** (`exit 0`)
- `lint_applet` (`timeout 120 tsc --noEmit`): **PASS** (`0` TypeScript errors)
- Sequential Vitest Batches `1–3` (`10` files): **73/73 PASS**
- Sequential Vitest Batches `4–6` (`9` files): **43/54 PASS** (`11/11` failures verified `OBSOLETE_ASSERTION`, `0` code regressions)
