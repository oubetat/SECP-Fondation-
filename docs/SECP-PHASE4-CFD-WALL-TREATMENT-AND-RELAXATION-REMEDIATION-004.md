# SECP-PHASE4-CFD-WALL-TREATMENT-AND-RELAXATION-REMEDIATION-004

**Verdict:** `PARTIAL` — Wall-treatment and double-relaxation defects proven with isolated mathematical and numerical tests; all 13 production, solver, benchmark, and certification files kept strictly **read-only** pending explicit P4 patch authorization.

- **Mathematical Correctness:** `VERIFIED_WITH_PROVEN_RELAXATION_AND_WALL_DEFECTS`
- **Numerical Convergence:** `CONVERGED_DESPITE_DOUBLE_RELAXATION_LAG_AND_MIXED_RESIDUAL_REPORTING`
- **Reference Agreement:** `NOT_PROVEN`
- **Physical Qualification:** `NOT_PROVEN`
- **Preserved Invariants:** `productionCapable = false`, `upwindScheme = FIRST_ORDER_UPWIND`, `THERMAL_QUALIFICATION = UNPROVEN`

---

## 1. P0 — Frozen Baselines

### Backward-Facing Step (`6+24×4+8`, `ER = 1.125`, `Re_H = 36,000`)
- Mesh centroid hash prefix: `ac328dbd78d78e00` (`rho = 1.225`, `mu = 4.3215278e-6`, `k_inlet = 0.375`, `omega_inlet = 10629.92`, `nut/mu_inlet = 10.0`)
- `LOG_LAW_WALL_FUNCTIONS`: `converged = true` (`193` iters), hash `b76dafae2cc50db6`, `Xr/H = 1.5897`, `y+ ∈ [20.15, 851.07]` (`mean = 491.15`, `p95 = 824.15`), `compatible = false` (`25/64` compatible, `3` transitionalBuffer, `36` excessiveYPlus), `nut/mu` mean `310.47` (max `8403.34`).
- `WALL_RESOLVED_LOW_RE`: `converged = false` (`200` iters), hash `8e38b5dc7fa46a7f`, `Xr/H = 2.8350`, `y+ ∈ [8.37, 136.58]` (`mean = 92.46`), `compatible = false` (`0/64` compatible), `nut/mu` mean `103.75` (max `880.55`).
- Positivity/finiteness holds across every cell (`k >= 1e-10`, `omega >= 1e-10`, `nut >= 0`).

### NACA 0012 (`36×24` O-grid, `AoA = 10°`, `U_inf = 1.0`, `Re = 6e6`)
- Mesh centroid hash prefix: `ecf6da553c12edaf` (`rho = 1.225`, `mu = 2.0416667e-7`)
- At `maxIterations = 100`: `converged = false` (`MAX_ITERATIONS_REACHED`), hash `6af187223579f783`, `CL = 0.9490`, `CD = 0.1577`, `kResidual = 0.16144`, `omegaResidual = 0.086945`, `kLinearResidual < 1e-3`, `omegaLinearResidual < 1e-4`, `y+ ∈ [5.14, 197.09]` (`mean = 91.27`), `compatible = false` (`8` transitionalBuffer faces). Euclidean vs projected normal `d_w` parity on first-layer cells is `< 2%` (`0.84%` max, `0.06%` mean).
- At `maxIterations = 250`: `converged = true` at **iteration 217** (`kResidual = 0.048851 < 0.05`, `omegaResidual = 0.008121 < 0.05`, `momentumLinf = 3.566e-7`, `continuityL1 = 3.920e-15`, `CL = 0.94885`, `CD = 0.15627`).

---

## 2. P1 & P2 — Proven Defect Statements & Proposed Minimal Patches (Awaiting P4 Authorization)

| Defect ID | Severity | Exact Code Location | Proven Finding | Minimal Proposed Patch (NOT Applied) |
| --- | --- | --- | --- | --- |
| `DEF-SST-WALL-01` | HIGH | `UnifiedWallShear.ts:290-308`, `SstKomegaModel.ts:461-470` | `u_tau` depends solely on `u_tan`; at stagnation (`u_tan = 1e-7`) with `k = 10.0`, `u_tau < 1e-4` and wall `omega_P` collapses to `< 1.0 s^-1` (`1e-4` floor) instead of Menter `sqrt(omega_vis^2 + omega_log^2)` / `k^{1/2}` scaling (`~8870 s^-1`). | Add automatic blended Menter `omega_P` with `u_tau* = max(u_tau_vel, C_mu^0.25 * k^0.5)` upon explicit P4 authorization. |
| `DEF-SST-WALL-02` | MEDIUM | `UnifiedWallShear.ts` | Dual-branch `y+` (`<= 5` or `[30, 300]`) rejects all current coarse BFS/NACA runs (`compatible = false`), and gradient wall-velocity BC jumps at `y+ <= 11.225`. | Keep fail-closed audit intact; pair refined low-Re meshes or continuous buffer-layer blending under separate authorized patch. |
| `DEF-SST-RELAX-01` | HIGH | `Fvm3DNavierStokesSolver.ts:1145-1168`, `SstKomegaModel.ts:488,518`, `ScalarTransportDiscretizer.ts:776-797` | `SstKomegaModel` applies exact Patankar implicit relaxation (`0.7` for `k`, `0.5` for `omega`) **before** `cellValueOverrides` sets exact `omega_P`; then `Fvm3DNavierStokesSolver` applies **double explicit relaxation** (`alpha_k = 0.6`, `alpha_omega = 0.6`), shrinking interior updates to `0.6x` and creating a `4.0%` Dirichlet lag on `omega_P`. | Set explicit outer `alpha_k = 1.0`, `alpha_omega = 1.0` in `Fvm3DNavierStokesSolver.ts:1145-1168` when Patankar implicit relaxation is already applied, preserving the exact fixed point and eliminating Dirichlet wall-BC lag. |
| `DEF-SST-RES-02` | MEDIUM | `Fvm3DNavierStokesSolver.ts:1068,1235-1243,2171-2213,2622-2689` | Linear residuals (`kLinearResidual`, `omegaLinearResidual`) measure the implicitly relaxed system `(A_impl * x - b_impl)` (`< 1e-3`) while the unrelaxed PDE residual `||A_unrel * x - b_unrel|| / ||b_unrel||` exceeds `1.0` (`6.407` after implicit, `13.91` after double explicit on 10% perturbation). `kLinearResidual` is also omitted from `iterationHistory` records. | Log unrelaxed linear PDE residuals alongside solver residuals and populate per-iteration `iterationHistory` fields. |

---

## 3. P5 — Sequential Verification Ledger

| Check | Command | Exit Code | Outcome |
| --- | --- | --- | --- |
| Focused Mission 004 Audit | `npx vitest run src/engine/validation/__tests__/Phase4CfdWallTreatmentAndRelaxation004.test.ts` | `0` | **4 / 4 PASS** |
| SST Math Audit 003 Regression | `npx vitest run src/engine/validation/__tests__/Phase4CfdSstKomegaMathAudit003.test.ts` | `0` | **10 / 10 PASS** |
| BFS Root Cause 002 Regression | `npx vitest run src/engine/validation/__tests__/Phase4CfdBfsRootCauseIsolation002.test.ts` | `0` | **4 / 4 PASS** |
| NACA & BFS 001 Regression | `npx vitest run src/engine/validation/__tests__/Phase4CfdNaca0012RootCauseAndBfs001.test.ts` | `0` | **6 / 6 PASS** |
| Benchmark & Numerical Integrity 001 | `npx vitest run src/engine/validation/__tests__/Phase4CfdPhysicalBenchmarkQualification001.test.ts src/engine/validation/__tests__/Phase4CfdNumericalIntegrityRemediation001.test.ts` | `0` | **12 / 12 PASS** |
| TypeScript Check | `npx tsc --noEmit` | `0` | **0 Errors** |
| Build & Lint | `compile_applet` + `lint_applet` | `0` | **Succeeded** |
| Integrity Checksum Audit | `sha256sum` (13 protected files + new test) | `0` | **13 / 13 Protected Unchanged** |

---

## 4. SHA-256 Integrity Manifest

- `5b08b51d2865446b64e4cde8ae7d289d86180976891e40c901ab93b9b5521b16` — `src/engine/certification/HardAcceptanceGate350.ts`
- `24830c5a471d5fa3cc6408cf34797349c98ba3ec0ea5f6378ad0043509e44ca7` — `src/engine/certification/Gate350RealNodeBindings.ts`
- `8fc76b74124e36b88729773f0eae716fc03881ab179ecf185e8a35d7c1b99c05` — `src/engine/certification/Gate350P0CriticalBindings.ts`
- `3c10ba76ded5ce910db303fb93817c51d2b23801a6cc58bed9f51ffdf62153da` — `src/engine/certification/Gate350P1RealBindings.ts`
- `3644a6b9de3472b2ca6f95ce969613a38753c2d49bb63a8c4a2cb5e1a86f4c71` — `src/engine/release/ProductionArtifactValidator.ts`
- `81e65913447bee052d6fe42692c8b858b1241b5309fec1f155537fa9603f5ad0` — `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts`
- `39c1335643cab7b605057e4a02cc118671a7bf66127fe1d51a4e226d962103b4` — `src/engine/cfd3d/solvers/thermal/EnergyEquationSolver.ts`
- `53bb203bf6a9bcd8e941ed19a8aa54cf9c3a523ca18cddd54be792986a42b88c` — `src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts`
- `9edba75888312edb81fc136878f4a6400e927ecaabdbadc0d3103ddf97a98747` — `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts`
- `381d5199bd19e3555a0e0e014ed8cff2cb84ca75f26762ee293ca743f72824a4` — `src/engine/cfd3d/solvers/rans/SstKomegaConstants.ts`
- `f1d382e79a65e814f52b03be33a985690c77feb6773b1af493608808d69f0e89` — `src/engine/cfd3d/solvers/rans/UnifiedWallShear.ts`
- `5e0843b44a08243632defdc66de8ff690186fd801400e4bb516acc740038035b` — `src/engine/cfd3d/benchmarks/BackwardFacingStepBenchmark.ts`
- `fe3ea878bf315fdd455feb13a7e49c7649642aae5c54f317631b3ed3b2de3fb3` — `src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts`
- `369528c473d3c11d57491c4b9df832d2e41c5447ed1dd943f05733d45984639a` — `src/engine/validation/__tests__/Phase4CfdWallTreatmentAndRelaxation004.test.ts`
