# SECP-PHASE4-CFD — Mission 023 Report
## Pseudo-Transient Convergence Closure (`NACA0012`, `Re = 6×10⁶`)

- **Mission Verdict:** **`STEADY_CONVERGENCE_NOT_ESTABLISHED`**
- **URANS Decision:** **Deferred** — current evidence does **not** prove periodic vortex shedding or justify jumping to full time-accurate URANS before addressing stiff SST coupling and coarse near-wall resolution.
- **Frozen Qualification Status (Unchanged):**
  - `productionCapable = false`
  - `physicalQualification = "NOT_PROVEN"`
  - `thermalQualification = "UNPROVEN"`
  - `defaultUpwindScheme = "FIRST_ORDER_UPWIND"`
  - `defaultWallTreatment = "LOG_LAW_WALL_FUNCTIONS"`
  - `defaultTimeStepping = STEADY SIMPLE` (pseudo-transient strictly opt-in)
  - `surfaceCpTapTableStatus = "INPUT_MISSING"` (NASA TM-4074 force-only)

---

## 1. Stage 1 — Mission 022 Baseline Lock
All M022 persisted artifacts and source checksums matched bit-for-bit prior to M023 edits:
- `docs/SECP-PHASE4-CFD-NACA0012-MISSION-022-RESULTS.json`: `14144e31f1262b1defdd199c9d0e4f1bbc854d796a321443975c29d6cc3d7a51`
- `docs/SECP-PHASE4-CFD-NACA0012-MISSION-022-REPORT.md`: `9b938704a9e6963c28a22e5e9226a716a04b0f6875aa48278cf1c393c7111754`
- `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` (pre-M023): `f7241c8a4375715b46f21432f6e0199bb4004b06353df3ac2018963d3bb11e21`
- `src/engine/cfd3d/Fvm3DTypes.ts` (pre-M023): `29933174eac247930c0d2b3edf1a9b1143a825f10d8a8d6276e92624a72f2adf`

## 2. Stage 2 — `AoA=10°` Oscillation & Residual History Forensics
Case: `NACA0012 AoA=10° Re=6×10⁶`, `36×32` O-grid (`1184` cells), `h1=0.002`, `AUTOMATIC_ALL_YPLUS`.

- **Not high-frequency vortex shedding:** Last-40-iteration sign reversals were only `clRev=2, cdRev=1, kRev=7` (warm `LUW`, 80 iter) and `clRev=0, cdRev=1, kRev=5` (warm `TVD`, 80 iter).
- **Actual failure mode without pseudo-transient (`PT_OFF`):** Warm `LINEAR_UPWIND` over 300 iterations underwent a monotonic **SST eddy-viscosity runaway** (`nutMax/mu` climbed from `~1,400` to `8,958.6` with `9` clipped cells, `CL` climbed to `1.2822`, `CD` climbed to `0.1585`, `residualTrend = "GROWING"`).
- **Hotspot location:** `maxNut` at cell `329` `(x/c = 0.878, y/c = 0.062)` aft upper suction shear layer; `maxK = 0.0845` at cell `363` `(x/c = 0.549, y/c = 0.108)`.
- **Eliminated hypotheses:**
  - *Inlet freestream turbulence alone:* Lowering `Tu=5%, nutRatio=10` to `Tu=0.1%, nutRatio=0.1` produced the exact same `FOU` solution (`CL=1.0195, CD=0.1178`) and the exact same `LUW` runaway (`nutMax/mu = 4,042.6` at iter 150, `CD = 0.0806`, `forceStab = false`).
  - *SST TVD positivity limiter chattering:* `LUW` ran SST with `FOU` (`tvdPositivityLimitedFaces = 0`) and still ran away identically.
  - *Pressure Poisson breakdown:* IC(0)-PCG converged cleanly in ~46–48 iterations every step.

## 3. Stage 3 — Opt-In Pseudo-Transient Stabilization
Added `config.pseudoTransient` (`PseudoTransientConfig3D`) with fail-closed validation (`CFD_INVALID_PSEUDO_TRANSIENT`), strictly disabled by default:
- `LOCAL_CFL`: `fluxScale = max(0.5·Σ|F_f|, ρ·0.5·ΣA_f·minVelFrac·U_ref)`, `a_tau_c = fluxScale / cfl`, `dt_c = ρ·V_c / a_tau_c`.
- `UNIFORM`: `dt_c = pseudoTimeStepS`, `a_tau_c = ρ·V_c / dt_c`.
- Consistent momentum diagonal (`aP_eff = aP + a_tau_c`), RHS (`+ a_tau_c·u^n`), and Rhie-Chow/Poisson coefficient (`d_c = α_u·V_c / (aP_unrel_c + a_tau_c)`).
- **Unpolluted residual invariant:** Post-correction physical momentum residual continues to use `aP_u_unrelaxed[c]` with **zero** `a_tau` contribution.

## 4. Stages 4 & 5 — Controlled CFL Sweep & Scheme Comparison (`AoA=10° Re=6×10⁶`)

| Tag | Scheme | Pseudo-Transient | `momTol` | Iters | Termination | Trend | `CL` | `CD` | `momLinf` | `kRes` | `nutMax/μ` | `forceStab` |
|---|---|---|---|---:|---|---|---:|---:|---:|---:|---:|---|
| `FOU_PT_OFF` | `FOU` | OFF | `1.5e-2` | 217 | `CONVERGED` | `DECREASING` | 1.01975 | 0.11782 | `2.03e-6` | 0.04866 | 1378.6 | `true` |
| `FOU_CFL_1.0` | `FOU` | `LOCAL_CFL=1.0` | `1.5e-2` | 253 | `CONVERGED` | — | 1.03483 | 0.11817 | `9.50e-6` | 0.04883 | 1372.8 | `true` |
| `LUW_PT_OFF_300` | `LUW` | OFF | `1.5e-2` | 300 | `MAX_ITER` | `GROWING` | 1.28219 | 0.15849 | `8.41e-5` | 0.24400 | 8958.6 (9 clip) | `false` |
| `LUW_CFL_0.5` | `LUW` | `LOCAL_CFL=0.5` | `1.5e-2` | 150 | `MAX_ITER` | `GROWING` | 1.08211 | 0.06442 | `6.52e-5` | 0.09218 | 2277.6 | `true` |
| `LUW_CFL_1.0_LOOSE` | `LUW` | `LOCAL_CFL=1.0` | `1.5e-2` | 277 | `CONVERGED` | `DECREASING` | 1.11740 | 0.06034 | `1.39e-5` | 0.04993 | 4039.7 | `true` |
| **`LUW_CFL_1.0_TIGHT`** | `LUW` | `LOCAL_CFL=1.0` | **`1.0e-3`** | **450** | **`MAX_ITER`** | **`DECREASING`** | **1.10809** | **0.05402** | **`6.34e-6`** | **0.03330** | **3709.6** | `true` |
| `LUW_CFL_2.0_LOOSE` | `LUW` | `LOCAL_CFL=2.0` | `1.5e-2` | 282 | `CONVERGED` | `GROWING` | 1.12991 | 0.07263 | `1.09e-5` | 0.04615 | 4825.9 | `true` (`cdRel=0.01995`) |
| `TVD_CFL_1.0_LOOSE` | `TVD` | `LOCAL_CFL=1.0` | `1.5e-2` | 221 | `CONVERGED` | `OSCILLATING` | 1.12986 | 0.07023 | `1.44e-5` | 0.04984 | 4600.9 | `true` (`fouFB=0.2364`) |

### Critical Engineering Findings
1. **Pseudo-transient reversed the SST `nut` runaway:** Under `LOCAL_CFL=1.0`, `nutMax` peaked at `8.27e-4` (iters 291–316) and turned back down to `7.65e-4` (`nutMax/μ = 3,709.6`, `0` clipped cells), while `CD` dropped from `0.1585` (`PT_OFF`) to `0.0540` and `CL` moved toward `1.108`.
2. **Why M023 verdict is strictly `STEADY_CONVERGENCE_NOT_ESTABLISHED`:** Under loose `momentumTol = 1.5e-2` (`turbOuterTol = 0.05`), `LUW_CFL_1.0` (`CD=0.0603`), `LUW_CFL_2.0` (`CD=0.0726`, `trend=GROWING`), and `TVD_CFL_1.0` (`CD=0.0702`, `trend=OSCILLATING`) tripped `CONVERGED` prematurely while `k/nut/CD` were still drifting. Tightening to `momentumTol = 1e-3` (`turbOuterTol = 0.01`) exposed continued evolution at iteration 450 (`kRes = 0.0333`, `CD` still falling). Furthermore, `8` suction-shoulder faces on the coarse `h1=0.002` mesh exceed `y+ = 300` (`max y+ = 558–575`, fail-closed).

## 5. Stage 6 — `AoA=0°` Regression (`40×36` tight-localized, `LINEAR_UPWIND`, `AUTOMATIC_ALL_YPLUS`)
- `PT_OFF` (exact M022 parity): `104` iters, `CONVERGED`, `CL = 0.00006101`, `CD = 0.01069201`, `cont = 1.174e-14`, `momLinf = 6.481e-7`, `incompatible = 0`, `compatible = true`, `pseudoTransientAudit = undefined`.
- `LOCAL_CFL = 1.0`: `115` iters, `CONVERGED`, `CL = -0.00017814`, `CD = 0.01117116`, `cont = 2.877e-14`, `momLinf = 1.786e-5`, `incompatible = 0`, `compatible = true`.
- `UNIFORM dt = 0.5s`: `94` iters, `CONVERGED`, `CL = -0.00002086`, `CD = 0.01073741`, `cont = 1.523e-14`, `momLinf = 2.378e-5`, `incompatible = 0`, `compatible = true`.

## 6. Verification, Build & Checksums
Note: an initial parallel `compile_applet + lint_applet + vitest` run hit `RPC::DEADLINE_EXCEEDED` and rolled the container back to M022 hashes. All three M023 files were cleanly re-applied and verified sequentially:
- `compile_applet`: **PASSED**
- `tsc --noEmit`: **PASSED** (exit 0; no `lint` script configured in `package.json`)
- `Phase4Mission023PseudoTransientClosure.test.ts`: **3/3 PASSED** (`M23-01` `330ms`, `M23-02` `221.06s`, `M23-03` `20.65s`)

| File | SHA-256 |
|---|---|
| `src/engine/cfd3d/Fvm3DTypes.ts` | `a3eeb8dfc89fe076314c2196cbe01b61230379dd0e444550748ee5a13fff43d2` |
| `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` | `30e4a173531a4ec9723d1cf96cf39ab89d6688b3a37999f6d5acc6a53adbb976` |
| `src/engine/validation/__tests__/Phase4Mission023PseudoTransientClosure.test.ts` | `1300aaf0ef3fb8d12935ae75712525c797951071472cf11fae9905cadb087700` |
| `src/engine/cfd3d/solvers/rans/UnifiedWallShear.ts` | `0f1e2f6ec22130483202b9e1d9e26b1c8f300c62548953f7170b74b691c9b90a` |
| `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts` | `f313b68e4a7af74b0f3dda80f6e892c74eb6250f251d2d8d3f176f1a821f0b30` |
| `src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts` | `4ce5e57ecca9ed2dd361eb92f9cd442093e6ab469854f81dcd81209e00ebcbf9` |
| `src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts` | `f06374949b97062ac58d66162037a64945cf1e0c41842ede2c167971fd742b32` |

## 7. Next Engineering Decision (Why Not Jump to URANS)
Do **not** launch a full URANS solver yet. The next targeted remediation should address: (1) stiff SST `k-ω-ν_t` coupling and loose `turbOuterTol = 0.05` premature exit criteria, and (2) `AoA=10°` wall-compatible mesh refinement (`y+ ≤ 300`, finer suction-shoulder resolution to reduce `CD = 0.054` discretization error toward experimental `~0.0119`). Only if periodic unsteadiness persists after tight-tolerance steady convergence attempts on a compatible mesh would URANS become evidence-justified.
