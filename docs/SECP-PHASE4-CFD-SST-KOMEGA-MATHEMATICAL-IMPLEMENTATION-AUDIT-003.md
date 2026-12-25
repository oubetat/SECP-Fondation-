# SECP-PHASE4-CFD-SST-KOMEGA-MATHEMATICAL-IMPLEMENTATION-AUDIT-003

**Overall Verdict:** `PARTIAL` — Menter (2003) SST k-ω equations verified mathematically exact; BFS/NACA anomalies isolated to wall-function formulation, mesh regime, and outer relaxation — physical qualification remains `NOT_PROVEN`.

## Separate Dimension Verdicts

| Dimension | Verdict |
|---|---|
| Mathematical implementation correctness | `PASS_MENTER_2003_EXACT` |
| Numerical stability | `PARTIAL` |
| Solver convergence | `PARTIAL` |
| Reference agreement | `FAIL_NOT_PROVEN` |
| Physical qualification | `NOT_PROVEN` |

Preserved invariants: `productionCapable = false`, `DEFAULT_UPWIND_SCHEME = FIRST_ORDER_UPWIND`, `THERMAL_QUALIFICATION = UNPROVEN`, zero edits to production/guarded files, zero tuning to experimental references.

## Mathematical Term-by-Term Audit

| Term | Source Location | Units | Status |
|---|---|---|---|
| Constants (`σk1, σk2, σω1, σω2, β1, β2, β*, α1, α2, a1, κ`) | `SstKomegaConstants.ts:23-38` | `—` | Exact Menter (2003) |
| Strain rate invariant `S = √(2 S_ij S_ij)` | `SstKomegaModel.ts:282-295` | `s⁻¹` | Exact Menter (2003) |
| `CD_kω = max(2 ρ σω2 ∇k·∇ω / max(ω, 1e-10), 1e-10)` | `SstKomegaModel.ts:300-307` | `kg/(m³·s²)` | Exact Menter (2003) |
| Blending `F1, F2 ∈ [0,1]` | `SstKomegaModel.ts:309-320` | `—` | Exact Menter (2003) |
| Eddy viscosity `μ_t = a1 ρ k / max(a1 ω, S F2)` | `SstKomegaModel.ts:322-324` | `Pa·s` | Exact (outer `1e4·μ` cap in `Fvm3DNavierStokesSolver.ts:1197`) |
| `P_k = min(μ_t S², 10 β* ρ k ω)`, `D_k = β* ρ k ω` | `SstKomegaModel.ts:326-332` | `W/m³` | Exact Menter (2003) |
| Cross-diffusion `CD` (Patankar split) | `SstKomegaModel.ts:334-336, 505, 511` | `kg/(m³·s²)` | Exact (`max(cd,0)` RHS, `min(cd,0)/ω` diagonal) |
| `P_ω = α ρ P̃_k / μ_t`, `D_ω = β ρ ω²` | `SstKomegaModel.ts:338-344` | `kg/(m³·s²)` | Exact (clipped `P̃_k` form) |
| Diffusivities `γ_k = μ + σ_k μ_t`, `γ_ω = μ + σ_ω μ_t` | `SstKomegaModel.ts:476-480, 497-501` | `Pa·s` | Exact Menter (2003) |
| Wall-function `ω_P = u_τ / (√β* κ d_w)` | `SstKomegaModel.ts:570-621` | `s⁻¹` | Exact on non-corner cells (`relErr 6.2e-5..1.4e-4`); area-weighted on corner cell 0 |
| `cellValueOverrides` ordering | `ScalarTransportDiscretizer.ts:760-797` | `—` | Correct (applied after implicit under-relaxation) |

## Key Root-Cause Findings (No Unauthorized Edits Made)

1. **Wall-treatment sensitivity on BFS (`6+24×4+8`, `ER=1.125`, `Re_H=36,000`):** Changing *only* `wallTreatment` from `LOG_LAW_WALL_FUNCTIONS` to `WALL_RESOLVED_LOW_RE` raises `ω_min` **11.6×** (`33.58 → 391.25 s⁻¹`), drops `max(μ_t/μ)` **9.5×** (`8,403 → 881`), and shifts `Xr/H` from `1.5897 → 2.8350`. Under `LOG_LAW_WALL_FUNCTIONS`, `ω_P` uses velocity-based `u_τ` (rather than `k`-based `u_τ*`), allowing low `ω` near separation/reattachment while the coarse grid (`y+ ≈ 20–121`) sits outside both valid log-law and wall-resolved regimes.
2. **Realizability verified clean (`336/336` cells):** Evaluating `SstKomegaModel` with the solver's exact `cellWallDist` yields **0** realizability violations on BFS (earlier probe hit `SstWallDistance.compute`'s `0.1` fallback on `FvmMesh3D`). Near walls (`F2 = 1`), the Bradshaw limiter guarantees `R_xx = (2/3 - a1) ρ k > 0` even under extreme extensional strain.
3. **NACA 0012 (`36×24`, `AoA=10°`) double under-relaxation:** Inner `k`/`ω` linear solves converge in **1 Gauss-Seidel sweep** (`kRes_lin = 1.34e-4`, `ωRes_lin = 1.10e-6` at iter 100), yet outer residuals remain elevated (`kRes = 0.1614`, `ωRes = 0.0869`) due to implicit (`0.7/0.5`) + explicit (`0.6/0.6`) double under-relaxation and `nut` under-relaxation (`0.3`).
4. **Corner cell 0 averaging:** Area-weighted averaging between `step_wall` and `downstream_bottom_wall` sets cell 0 `ω_P = 272.19 s⁻¹` vs `346.18 s⁻¹` from the bottom wall alone (`21.4%` difference).
5. **Model naming note:** `K_EPSILON` in `Fvm3DNavierStokesSolver.ts:836-886` is an algebraic equilibrium mixing-length closure, not a two-equation `k-ε` PDE.

## Controlled BFS Comparison (`ER=1.125`, `Re_H=36,000`, target `Xr/H = 6.26 ± 0.10`)

| Case | Conv (iter) | `Xr/H` (`u`) | `k_max` | `ω_min` | Mean `μ_t/μ` | Max `μ_t/μ` |
|---|---|---|---|---|---|---|
| `SST_K_OMEGA` + `FOU` + `LOG_LAW` (`6+24×4+8`) | `true (193)` | `1.5897` | `11.39` | `33.58` | `310.47` | `8,403.34` |
| `SST_K_OMEGA` + `FOU` + `LOW_RE` (`6+24×4+8`) | `false (200)` | `2.8350` | `17.62` | `391.25` | `103.75` | `880.55` |
| `SST_K_OMEGA` + `FOU` + `LOG_LAW` (`8+32×4+12`) | `true (191)` | `1.5638` | `12.91` | `11.17` | `224.66` | `8,595.46` |
| `SST_K_OMEGA` + `FOU` + `LOG_LAW` (`10+40×6+14`) | `false (200)` | `2.0079` | `11.31` | `75.86` | `190.79` | `6,803.65` |
| `K_EPSILON` (alg.) + `FOU` (`6+24×4+8`) | `true (112)` | `3.2356` | `0.73` | `—` | `95.09` | `217.46` |
| `K_EPSILON` (alg.) + `TVD` (`6+24×4+8`) | `true (114)` | `4.1144` | `0.71` | `—` | `95.15` | `219.47` |

## Sequential Verification Results

- `npx vitest run src/engine/validation/__tests__/Phase4CfdSstKomegaMathAudit003.test.ts` — exit `0` (**10/10 passed**)
- `npx vitest run src/engine/validation/__tests__/Phase4CfdBfsRootCauseIsolation002.test.ts` — exit `0` (**4/4 passed**)
- `npx vitest run src/engine/validation/__tests__/Phase4CfdNaca0012RootCauseAndBfs001.test.ts` — exit `0` (**6/6 passed**)
- `npx vitest run src/engine/validation/__tests__/Phase4CfdPhysicalBenchmarkQualification001.test.ts src/engine/validation/__tests__/Phase4CfdNumericalIntegrityRemediation001.test.ts` — exit `0` (**12/12 passed**)
- `npx tsc --noEmit` — exit `0`
- `compile_applet` — **Build succeeded**
- `lint_applet` — **Linting completed successfully**

## New Files Added
- `src/engine/validation/__tests__/Phase4CfdSstKomegaMathAudit003.test.ts`
- `docs/SECP-PHASE4-CFD-SST-KOMEGA-MATHEMATICAL-IMPLEMENTATION-AUDIT-003.json`
- `docs/SECP-PHASE4-CFD-SST-KOMEGA-MATHEMATICAL-IMPLEMENTATION-AUDIT-003.md`
