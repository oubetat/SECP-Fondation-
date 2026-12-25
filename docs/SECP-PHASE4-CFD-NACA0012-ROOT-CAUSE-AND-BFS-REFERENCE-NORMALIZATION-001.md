# SECP-PHASE4-CFD-NACA0012-ROOT-CAUSE-AND-BFS-REFERENCE-NORMALIZATION-001

**Verdict:** `PARTIAL` — NACA 0012 BC/scaling root cause identified and remediated; BFS reference normalization verified exact; physical qualification remains incomplete (`NACA 0012` CD/GCI and `BFS` `Xr/H` remain honestly `NOT_PROVEN`).  
**Governance:** `productionCapable = false`, `upwindScheme = FIRST_ORDER_UPWIND`, `THERMAL_QUALIFICATION = UNPROVEN`, all read-only guarded files byte-identical.

## 1. Root-Cause Matrix

| ID | Severity | Component | Status | Summary |
|---|---|---|---|---|
| `RC-NACA-01` | P0 | `Naca0012SstBenchmark.ts` | **REMEDIATED** | `generateOGrid()` omitted `freestreamSpeedMS` and `angleOfAttackDeg`. Generator defaults (`10 m/s`, `0°`) pre-converted all `FARFIELD` faces to `INLET`/`OUTLET`, making the benchmark's `FARFIELD` loop 100% dead code (`CL=-0.0145`, `CD=4.0003` from 100× `q_inf` inflation and `Re=6×10⁷`). Fixed via `generateOGridWithReport(...)` + fail-closed BC/reference assertions + `cdRelError <= 0.15` verdict gate. |
| `RC-NACA-02` | P2 | `Fvm3DNavierStokesSolver.ts` (read-only) | DOCUMENTED | Total wind-axis `dragForceN`/`liftForceN` projection and wall normal sign are exact. Monitor labels `pressureDragForceN`/`viscousDragForceN` store body-axis `x` components; benchmark now reports independent wind-axis `forceDecomposition`. |
| `RC-NACA-03` | P1 | NACA 0012 coarse FOU & SST convergence | `NOT_PROVEN` | Post-fix `CL` converges monotonically toward Ladson `1.075` (`0.9207 → 0.9475 → 0.9731`), while `CD` falls (`0.1863 → 0.1561 → 0.1304`) dominated by pressure drag (`cdP=0.1268`, `cdV=0.0036`) under coarse FOU diffusion. Medium/Fine hit `maxIterations=200` on `k`/`omega` residuals (`0.071–0.102 > 0.05`), so strict GCI rejects the ladder. |
| `RC-BFS-01` | P2 | `BackwardFacingStepBenchmark.ts` | VERIFIED | Geometry, `ER=9/8=1.125`, `Re_H=36,000` (`Re_Dh=576,000`), `H=0.0127 m`, `h_inlet=8H`, `L_pre=4H`, `L_post=20H`, and `(x_zero - lPre)/H` match Driver & Seegmiller (1985) exactly. Minor metadata discrepancy noted in `contract.physicalParameters.mu` (`1.789e-5`) vs computed `4.3215e-6 Pa·s`. |
| `RC-BFS-02` | P1 | BFS SST k-ω physics & mesh | `NOT_PROVEN` | Reproduced `Xr/H = 0.9457, 1.4042, 1.5638` vs `6.26 ± 0.10`. Drivers: extreme eddy-viscosity ratio (`maxNutOverMu = 1730.8 → 8595.5`), coarse unclustered `y+` (`mean = 683.25 → 356.40`), uniform plug inlet without calibrated `inletK`/`inletOmega` (vs developed BL `δ/H ≈ 1.5`), and FOU numerical diffusion. |

## 2. NACA 0012 Mesh-Refinement Ladder (Fixed BC, `AoA = 10°`, `Re = 6×10⁶`, `U_inf = 1.0`, `h₁ = 1e-3`)

| Level | Grid | Cells | O-Grid Accepted | `g_eff` | Max Non-Orth / Min Orth | Skew | `y+` (min / mean / max) | Converged (iters) | `CL` | `CD` (`cdP` / `cdV`) | `Cm` | `kRes` / `ωRes` |
|---|---|---:|---|---:|---|---:|---|---|---:|---|---:|---|
| Coarse | 24×16 | 400 | No | 1.7395 | 39.87° / 50.13° | 0.641 | 13.03 / 88.19 / 156.77 | Yes (128) | 0.920711 | 0.186343 (0.1823 / 0.0040) | 0.051661 | 4.75e-2 / 1.34e-2 |
| Medium | 36×24 | 888 | No | 1.4115 | 40.42° / 49.58° | 0.372 | 12.73 / 92.56 / 197.13 | No (200) | 0.947544 | 0.156147 (0.1521 / 0.0041) | 0.049189 | 1.02e-1 / 8.94e-3 |
| Fine | 54×36 | 1980 | **Yes** | 1.2395 | 47.18° / 42.82° | 0.405 | 0.67 / 84.36 / 234.11 | No (200) | 0.973062 | 0.130386 (0.1268 / 0.0036) | 0.049343 | 7.09e-2 / 7.57e-2 |

- **Analytical Checks:** Uniform closed-body pressure (`1234.5 Pa`): `sumFx = 5.88e-15`, `sumFy = -8.22e-15`, `sumFz = 0`. Synthetic rotation (`Fx=2, Fy=10, AoA=10°`): `D = 3.706097`, `L = 9.500781`, `|normErr| = 1.78e-15`.
- **Strict GCI (`CL` & `CD`):** Rejected (`One or more grid levels failed solver convergence.`).
- **Before vs After (`36×18`):** `CL: -0.014467 → 0.9095–0.9874`, `CD: 4.000304 → 0.1304–0.1572` (Ladson 1988 ref: `CL = 1.075`, `CD = 0.0119`).

## 3. BFS Sensitivity Ladder (Driver & Seegmiller 1985, `ER = 1.125`, `Re_H = 36,000`, ref `Xr/H = 6.26 ± 0.10`)

| Case | Cells | `dx/H` | `dy_step/H` | Closure | Converged (iters) | `Xr/H` | `y+` (mean / max) | `nut/μ` (mean / max) |
|---|---:|---:|---:|---:|---|---:|---|---|
| `4+16×2+6` | 152 | 1.250 | 0.500 | 0 | Yes (161) | 0.9457 | 683.25 / 1097.80 | 297.3 / 1730.8 |
| `6+24×3+9` | 342 | 0.833 | 0.333 | 0 | Yes (131) | 1.4042 | 468.23 / 766.93 | 261.0 / 5938.6 |
| `8+32×4+12` | 608 | 0.625 | 0.250 | 0 | Yes (191) | 1.5638 | 356.40 / 594.05 | 224.7 / 8595.5 |
| `6+24×4+8` | 336 | 0.833 | 0.250 | 0 | Yes (193) | 1.5897 | 491.15 / 851.07 | 310.5 / 8403.3 |

## 4. Independent Sequential Verification

1. `npx vitest run src/engine/validation/__tests__/Phase4CfdNaca0012RootCauseAndBfs001.test.ts` → Exit `0` (6/6 passed, 35.99s, post-fix rerun)
2. `npx vitest run src/engine/validation/__tests__/Phase4CfdPhysicalBenchmarkQualification001.test.ts src/engine/validation/__tests__/Phase4CfdNumericalIntegrityRemediation001.test.ts` → Exit `0` (12/12 passed, 36.36s)
3. `npx tsc --noEmit` → Exit `0` (0 errors)
4. `compile_applet` → Succeeded
5. `lint_applet` → Succeeded (`$ timeout 120 tsc --noEmit`)

## 5. SHA-256 Checksums

```text
5b08b51d2865446b64e4cde8ae7d289d86180976891e40c901ab93b9b5521b16  src/engine/certification/HardAcceptanceGate350.ts (READ-ONLY)
24830c5a471d5fa3cc6408cf34797349c98ba3ec0ea5f6378ad0043509e44ca7  src/engine/certification/Gate350RealNodeBindings.ts (READ-ONLY)
8fc76b74124e36b88729773f0eae716fc03881ab179ecf185e8a35d7c1b99c05  src/engine/certification/Gate350P0CriticalBindings.ts (READ-ONLY)
3c10ba76ded5ce910db303fb93817c51d2b23801a6cc58bed9f51ffdf62153da  src/engine/certification/Gate350P1RealBindings.ts (READ-ONLY)
3644a6b9de3472b2ca6f95ce969613a38753c2d49bb63a8c4a2cb5e1a86f4c71  src/engine/release/ProductionArtifactValidator.ts (READ-ONLY)
81e65913447bee052d6fe42692c8b858b1241b5309fec1f155537fa9603f5ad0  src/engine/cfd3d/Fvm3DNavierStokesSolver.ts (READ-ONLY)
39c1335643cab7b605057e4a02cc118671a7bf66127fe1d51a4e226d962103b4  src/engine/cfd3d/solvers/thermal/EnergyEquationSolver.ts (READ-ONLY)
fe3ea878bf315fdd455feb13a7e49c7649642aae5c54f317631b3ed3b2de3fb3  src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts (MODIFIED)
728aa7951274a094fbf02e252880bee05e85590c40e117984cd2759974982cc3  src/engine/cfd3d/benchmarks/BackwardFacingStepBenchmark.ts (UNMODIFIED)
0592fc1c27edcabe5bbfbc10e9f7218646b6ad282d6cb6c6ff4f9864758a953b  src/engine/validation/__tests__/Phase4CfdNaca0012RootCauseAndBfs001.test.ts (NEW)
```
