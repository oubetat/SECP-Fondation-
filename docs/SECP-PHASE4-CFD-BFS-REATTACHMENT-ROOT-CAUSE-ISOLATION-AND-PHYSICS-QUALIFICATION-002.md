# SECP-PHASE4-CFD-BFS-REATTACHMENT-ROOT-CAUSE-ISOLATION-AND-PHYSICS-QUALIFICATION-002

**Verdict:** `PARTIAL` — Controlled root-cause isolation completed with quantitative OFAT evidence.  
- **Numerical verification:** `PASS` on examined converged cases (mass error `≤ 2.2e-7`, baseline continuity `6.0e-15`, deterministic hash stability verified, `u=0` vs `τ_w=0` consistent within `0.036–0.063 H`).
- **Reference agreement:** `FAIL` (BFS `Xr/H = 1.59` baseline SST / `4.11` algebraic `K_EPSILON+TVD` vs `6.26 ± 0.10`; NACA 0012 `CL = 0.9475` [`-11.9%`] but `CD = 0.1561` [`13.1×` Ladson `0.0119`]).
- **Physical qualification:** `NOT_PROVEN` for both BFS and NACA 0012.
- **Governance:** `productionCapable = false`, `upwindScheme = FIRST_ORDER_UPWIND`, `THERMAL_QUALIFICATION = UNPROVEN`, all 7 read-only guarded files byte-identical.

## 1. Root-Cause Isolation Summary (OFAT, `6+24×4+8`, `ER = 1.125`, `Re_H = 36,000`)

| Factor | Classification | Quantitative Evidence |
|---|---|---|
| `SST_K_OMEGA` internal `k`/`ω` runaway | **PRIMARY** | `k` explodes to `11.39` (`TI≈27.6%`) and `ω` drops `10,630 → 33.58 s⁻¹` (`316×`) in the separated corner (`x/H=0.42, y/H=0.37`), driving `nut/μ` to `8,403` (`FOU`) / `10,000` (`TVD` clipper) and `Xr/H=1.5897`. Replacing with algebraic `K_EPSILON` (mixing-length, not 2-eq PDE) caps `nut/μ=217.5` and jumps `Xr/H` to `3.2356` (`FOU`) / `4.1145` (`TVD`). |
| Spatial convection scheme (`FOU` vs `TVD`) | **SECONDARY** | On `K_EPSILON`: `FOU 3.2356 → TVD 4.1145 (+0.879 H)` / `CDS 4.0388`. On `LAMINAR`: `FOU 3.2810 → TVD 4.1331 (+0.852 H)`. On `SST`: `TVD` gives `1.5660` because `nut/μ=10,000` drowns it out. |
| Wall resolution / `y+` (unstretched mesh) | CONTRIBUTING | Mean `y+` = `491` → `356` → `296`; `KEPS_TVD` shifts `4.1145 → 3.9276 → 3.5569`, `SST_FOU` shifts `1.5638 → 1.9343` (unconverged). |
| Inlet turbulence `I`, `nut/μ`, `ω_inlet` | MINOR / ELIMINATED | Sweeping `I=0.6%–10%`, `nut/μ=0.1–100`, `ω=5000` shifted `Xr/H` only `1.5041–1.6250` (`Δ=0.12 H`), distinct hashes verified. |
| Inlet velocity profile (`1/7th` BL `δ/H=1.5`) | MINOR / ELIMINATED | Shifts `Xr/H` only `1.5897 → 1.6017` (`+0.012 H`). Laminar parabolic inlet failed to converge (`sawRev=false, maxNut/μ=10,000`). |
| Iterations & extraction (`u=0` vs `τ_w=0`) | ELIMINATED | Converges at iter `193` (identical hash at `maxIter=400`): `2.0018 (50) → 1.6049 (100) → 1.5932 (150) → 1.5897 (193)`. `xrU=1.5897`, `xrTau=1.5394` (`Δ=0.050 H`). |
| Contract metadata `mu` | REMEDIATED | Reconciled stale `1.789e-5` metadata in `BackwardFacingStepBenchmark.ts` to exact `Re_H=36,000` value `4.3215e-6 Pa·s`. |

## 2. NACA 0012 Follow-Up (`36×24`, `888` cells, `AoA = 10°`, `Re = 6×10⁶`, `U_inf = 1.0`)

- **BC & Reference Integrity:** `farfield=0`, `inlet=18`, `outlet=19`, `wall=37`, `solverAoA=10°`, `solverUinf=1.0`, `maxInletVelErr=0`.
- **Stability & Determinism:** `forceStability.passed=true` (`ΔCL=0.0018`, `ΔCD=0.00088`), `determinismPassed=true`.
- **Convergence:** `NOT_CONVERGED` at iter `200` (`continuity=8.13e-15`, `momentum=7.07e-7`, `ω=8.94e-3`, **`k=0.1024 > 0.05`**).
- **Coefficients:** `CL=0.947544 (-11.9%)`, `CD=0.156147 (cdP=0.1521, cdV=0.0041, 13.1× Ladson 0.0119)`, `strictGciValidated=false`, **`verdict=NOT_PROVEN`**.

## 3. Sequential Verification

1. `npx vitest run src/engine/validation/__tests__/Phase4CfdBfsRootCauseIsolation002.test.ts` → Exit `0` (4/4 passed, 58.31s)
2. `npx vitest run src/engine/validation/__tests__/Phase4CfdNaca0012RootCauseAndBfs001.test.ts` → Exit `0` (6/6 passed, 34.51s)
3. `npx vitest run src/engine/validation/__tests__/Phase4CfdPhysicalBenchmarkQualification001.test.ts src/engine/validation/__tests__/Phase4CfdNumericalIntegrityRemediation001.test.ts` → Exit `0` (12/12 passed, 38.26s)
4. `npx tsc --noEmit` → Exit `0` (0 errors)
5. `compile_applet` → Succeeded
6. `lint_applet` → Succeeded (`$ timeout 120 tsc --noEmit`)

## 4. SHA-256 Checksums

```text
5b08b51d2865446b64e4cde8ae7d289d86180976891e40c901ab93b9b5521b16  src/engine/certification/HardAcceptanceGate350.ts (READ-ONLY)
24830c5a471d5fa3cc6408cf34797349c98ba3ec0ea5f6378ad0043509e44ca7  src/engine/certification/Gate350RealNodeBindings.ts (READ-ONLY)
8fc76b74124e36b88729773f0eae716fc03881ab179ecf185e8a35d7c1b99c05  src/engine/certification/Gate350P0CriticalBindings.ts (READ-ONLY)
3c10ba76ded5ce910db303fb93817c51d2b23801a6cc58bed9f51ffdf62153da  src/engine/certification/Gate350P1RealBindings.ts (READ-ONLY)
3644a6b9de3472b2ca6f95ce969613a38753c2d49bb63a8c4a2cb5e1a86f4c71  src/engine/release/ProductionArtifactValidator.ts (READ-ONLY)
81e65913447bee052d6fe42692c8b858b1241b5309fec1f155537fa9603f5ad0  src/engine/cfd3d/Fvm3DNavierStokesSolver.ts (READ-ONLY)
39c1335643cab7b605057e4a02cc118671a7bf66127fe1d51a4e226d962103b4  src/engine/cfd3d/solvers/thermal/EnergyEquationSolver.ts (READ-ONLY)
5e0843b44a08243632defdc66de8ff690186fd801400e4bb516acc740038035b  src/engine/cfd3d/benchmarks/BackwardFacingStepBenchmark.ts (MODIFIED - metadata mu)
fe3ea878bf315fdd455feb13a7e49c7649642aae5c54f317631b3ed3b2de3fb3  src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts (UNMODIFIED this mission)
afae8ab63796410d555c114797f68136e27a0f977554a7be075974f7da8cd86e  src/engine/validation/__tests__/Phase4CfdBfsRootCauseIsolation002.test.ts (NEW)
0592fc1c27edcabe5bbfbc10e9f7218646b6ad282d6cb6c6ff4f9864758a953b  src/engine/validation/__tests__/Phase4CfdNaca0012RootCauseAndBfs001.test.ts (UNMODIFIED this mission)
```
