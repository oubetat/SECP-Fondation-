# SECP-PHASE4-CFD — Mission M027 Final Engineering Verification Report
## SST Numerical Convergence Closure & Benchmark Contract Remediation

- **Mission ID:** M027 (`Baseline: M026 — PRODUCTION_CLOSURE_PARTIAL`)
- **Target Case:** NACA 0012 / SST $k\text{-}\omega$ / $Re = 6\times 10^6$ (`rho = 1.225 kg/m^3`, `U_inf = 1.0 m/s`)
- **Final Verdict:** `NUMERICAL_CLOSURE_PARTIAL`
- **Frozen Invariants:** `productionCapable = false` | `physicalQualification = NOT_PROVEN` | `thermalQualification = UNPROVEN` | Defaults unchanged (`FIRST_ORDER_UPWIND`, `LOG_LAW_WALL_FUNCTIONS`, steady `SIMPLE`)
- **Solver Source Modification Policy:** Zero files modified under `src/engine/cfd3d/**` (all M026 SHA-256 hashes preserved bit-for-bit). Root causes of M026 `AoA = 0°` non-convergence and `AoA = 10° m72` instability were diagnosed and bounded without tuning physics constants or limiters.

---

## 1. Workstream M027-01 — `AoA = 0°` Strict Steady SST Convergence & Determinism

In M026, `G1/G2/G3` stopped at 120 iterations (`kRes = 2.7e-3..1.1e-2`) strictly because `alpha_nut = 0.05` required ~197–232 iterations to reach `turbulenceOuterTol = 2e-4`. Running with `strictSteadyConvergence = true`, `LINEAR_UPWIND`, `AUTOMATIC_ALL_YPLUS`, `sstWallProductionConsistency = true`, and `consistentMomentumWallGradients = true` (`alpha_u = 0.5, alpha_p = 0.2, alpha_nut = 0.05`) achieves strict steady convergence across all three accepted grids:

| Grid | Cells | Iters | Status | $C_D$ | $C_L$ | $k_{\text{res}}$ | $\omega_{\text{res}}$ | $\Delta \nu_t$ | $\nu_{t,\max}/\mu$ | $\bar{y}^+$ (max) | Incompat |
|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `G1 (32x30)` | 990 | 197 | `CONVERGED` | `0.01212460` | `-4.78e-7` | `6.23e-5` | `2.05e-5` | `1.995e-4` | `281.16` | `144.68` (`208.42`) | `0` |
| `G2 (40x36)` | 1476 | 215 | `CONVERGED` | `0.01086372` | `-3.01e-7` | `2.18e-5` | `1.04e-5` | `1.905e-4` | `277.05` | `111.69` (`171.17`) | `0` |
| `G3 (48x44)` | 2156 | 232 | `CONVERGED` | `0.01040249` | `+6.08e-7` | `3.36e-5` | `1.52e-5` | `1.932e-4` | `288.11` | `88.50` (`138.57`) | `0` |

- **Cold-start Determinism:** Bit-identical `solutionStateHash` (`d6547080050eccb46dde8c34986235e5db3b552c0e0e60849dc73de6968d5b1f`) and `forceStateHash` (`c316239620271d439f2be5a885ed5f0c883016448268ab34d5f6cc61fb929832`) on converged `G2`, and bit-identical across dual `G1 (alpha_nut = 0.2, 117 iters)` cold starts inside `M27-01`.
- **Ladson (1988) Comparison (`AoA = 0°`):** `LADSON_1988_NACA0012` summary band is `[0.0078, 0.0083]` (`Cd_ref = 0.00805`). Monotonic grid convergence (`0.01212 -> 0.01086 -> 0.01040`, `Cd_ext = 0.01010`) remains `+29.2%` (`G3`) / `+25.5%` (extrapolated) above reference, and raw `Cp(x/c)` tap tables remain `INPUT_MISSING` (`physicalQualification = NOT_PROVEN`).

---

## 2. Workstream M027-02 — `AoA = 10°` (`m72`, `72x44`) Root-Cause Isolation Matrix

All runs executed past `UnifiedMeshAcceptanceContract` (`ACCEPTED_WITH_BOUNDARY_LAYER_ANISOTROPY`) with `0/73` incompatible wall faces:

| # | Config | Iters | Status | $C_L$ | $C_D$ | $k_{\text{res}}$ | $\omega_{\text{res}}$ | $\nu_{t,\max}/\mu$ | Clipped Cells | Finding |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---|
| 1 | `LUW, nut=0.05, PT_OFF, TI=5%` | 150 | `TURBULENCE_INSTABILITY` | `1.088` | `0.1215` | `1.186` | `0.489` | `9491.8` | `43` (wake `x=0.82..1.00`) | Limit-cycle vortex shedding after ~iter 60. |
| 2 | `LUW, nut=0.30, PT_OFF, TI=5%` | 120 | `TURBULENCE_INSTABILITY` | `1.115` | `0.1136` | `1.426` | `0.843` | `9990.0` | `19` | Rules out `alpha_nut=0.05` lag as root cause. |
| 3 | `LUW, nut=0.20, PT_OFF, TI=0.1%` | 120 | `TURBULENCE_INSTABILITY` | `1.078` | `0.1019` | `1.524` | `0.986` | `9914.4` | `14` | Rules out inlet `TI=5%` as root cause. |
| 4 | `LUW, nut=0.20, LOCAL_CFL=1.0` | 120 | `TURBULENCE_INSTABILITY` | `0.894` | `0.1355` | `0.374` | `0.637` | `302.0` | `0` | Only slows startup transient; still unconverged. |
| 5 | `FOU, nut=0.20, PT_OFF` (2-stage) | 240 | `TURBULENCE_INSTABILITY` | `1.023` | `0.0813` | `0.213` | `0.111` | `1548.0` | `0` | Numerical viscosity stops `1e4` clipping (`forceStabilityPassed=true`), yet `kRes`, `omRes`, `nutUpdate=0.439`, `dV=3.39e-3` remain above strict steady tolerances. |

---

## 3. Workstream M027-03 — Legacy Audit & Replacement Contracts

Legacy tests remain **100% unmodified**:
- `Phase4Mission024ProductionClosure.test.ts`: **5 passed, 2 failed** (`M24-01` `16x8` & `M24-04` `24x10` O-grids mathematically exceed `growthRateEffective > 2.0` and fail closed at iter `0` under M025).
- `Phase4CfdSstKomegaMathAudit003.test.ts`: **8 passed, 2 failed** (BFS line 482 pins historical `1.5897` vs post-M023/M024 converged `2.7101`, and NACA0012 line 612 uses rejected `36x24` `growthRateEffective=1.411` blocked by M025).
- Clean replacement contracts `M27-03a`, `M27-03b`, `M27-03c`, and `M27-03d` in `Phase4Mission027NumericalClosure.test.ts` pass on accepted grids without weakening assertions.

---

## 4. Workstream M027-04 — ASME V&V 20 Three-Grid GCI (`AoA = 0°` $C_D$)

Using strictly converged `G1/G2/G3` (`r32 = 1.2210`, `r21 = 1.2086`, `R = eps21 / eps32 = 0.3658 in (0, 1)` monotonic):
- **Exact ASME V&V 20 Variable-$r$ Fixed-Point:** `observedOrderP = 4.8781`, `Cd_ext = 0.010099`, `GCI_21 = 3.6466% <= 10%`, `GCI_32 = 8.7988%`, `asymptoticRange = 0.9575 in [0.9, 1.1]`.
- **`GciEngine.evaluateStrictContract(CD)` (constant-$r$ formula):** `prerequisitesPassed = true`, `computed = true`, `numericallyValid = true`, `observedOrder = 5.3081`, `GCI_fine = 3.1968%`, `asymptoticRange = 0.8801` -> honestly emits `GCI_CONTRACT_FAIL` (`0.8801 < 0.9`) because `GciEngine.calculate` assumes constant `r = r21` while `r21 != r32`; `physicalCaseStatus = UNPROVEN`.
- **Why $p \approx 4.88 > 2.0$:** Sub-recommended grid ratios ($r \approx 1.21 < 1.3$) plus non-self-similar mesh scaling shift $\bar{y}^+$ (`144.7 -> 111.7 -> 88.5`) across a pre-asymptotic mixed 2nd-order momentum / 1st-order $k\text{-}\omega$ wall-function regime.

---

## 5. Verification Ledger & Honest Tooling Status

- `Phase4Mission027NumericalClosure.test.ts`: **8 / 8 PASSED** (`208.74s`, exit code `0`)
- `Phase4Mission026` (6/6), `Phase4Mission025` (7/7), `SECP082` (5/5), `Patch006` (9/9): **27 / 27 PASSED** (`94.30s`, exit code `0`)
- `Phase4Mission023PseudoTransientClosure.test.ts`: **3 / 3 PASSED** (`301.37s`, exit code `0`)
- `npx tsc --noEmit`: **PASS** (exit code `0`)
- `lint_applet` / `package.json`: `"lint"` executes `"timeout 120 tsc --noEmit"` only; ESLint is **not configured** (`LINT_NOT_CONFIGURED`).
- **M027 Honest Verdict:** **`NUMERICAL_CLOSURE_PARTIAL`** (`AoA = 0°` strictly converged & deterministic; `AoA = 10° m72` honestly unconverged under steady SIMPLE; experimental taps `INPUT_MISSING`; `productionCapable = false`, `physicalQualification = NOT_PROVEN`, `thermalQualification = UNPROVEN`).
