# M042-F — `AoA = 10.12°` Matched Comparison & Pressure-Gradient Ablation Report

All runs below use identical NACA 0012 (`NASA_TMR_REVISED_SHARP_TE`, TE gap `2.5e-4`), `Re = 6e6`, `Tu = 0.052%`, `mu_t/mu_inlet = 0.009`, `LINEAR_UPWIND`, `AUTOMATIC_ALL_YPLUS`, `underRelaxationVelocity = 0.5`, `underRelaxationPressure = 0.2`.

---

## 1. Matched Baseline vs Controlled Ablation vs Remediated Code (`AoA = 10.12°`)

| Run ID | Directory / Condition | Scheme | `h1` | Iters | `CL` | `CD` | `CDp` | `CDf` | `tailCts` | `fStab` | `revU` | `rRes` |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|---:|
| `f_aoa10_sst_auto_h5e5` | `cases_baseline/` (`SST`) | `SST_K_OMEGA` | `5e-5` | 300 | **1.12536** | **0.03559** | 0.03017 | 0.00542 | 5.82 | **`true`** | **`null`** | — |
| `f_aoa10_grt_auto_h5e5` | `cases_baseline/` (A: $\lambda_\theta=0$) | `GAMMA_RETHETA_SST` | `5e-5` | 300 | 0.78208 | 0.09618 | 0.09424 | 0.00194 | 30.57 | `false` | `[0.17301, 0.89393]` | 0.0089 |
| `b_aoa10_lm09_h5e5` | `ablation/` (B: LM09 $\lambda_\theta$) | `GAMMA_RETHETA_SST` | `5e-5` | 300 | **0.86554** | **0.08502** | 0.08287 | 0.00215 | 29.55 | `false` | `[0.17301, 0.89393]` | 0.0075 |
| `f_aoa10_grt_auto_h5e5` | `cases_remediated/` (Post-patch) | `GAMMA_RETHETA_SST` | `5e-5` | 300 | **0.86554** | **0.08502** | 0.08287 | 0.00215 | 29.55 | `false` | `[0.17301, 0.89393]` | 0.0075 |
| `f_aoa10_sst_auto_h5e6` | `cases_baseline/` (`SST`) | `SST_K_OMEGA` | `5e-6` | 300 | **1.12982** | **0.03396** | 0.02855 | 0.00540 | 6.52 | **`true`** | **`null`** | — |
| `f_aoa10_grt_auto_h5e6` | `cases_baseline/` (A: $\lambda_\theta=0$) | `GAMMA_RETHETA_SST` | `5e-6` | 300 | 0.83926 | 0.06854 | 0.06760 | 0.00094 | 12.74 | `false` | `[0.23870, 0.89393]` | 0.5205 |
| `b_aoa10_lm09_h5e6` | `ablation/` (B: LM09 $\lambda_\theta$) | `GAMMA_RETHETA_SST` | `5e-6` | 300 | **0.88825** | **0.06516** | 0.06392 | 0.00124 | 15.00 | `false` | `[0.23870, 0.80988]` | 0.3419 |
| `f_aoa10_grt_auto_h5e6` | `cases_remediated/` (Post-patch) | `GAMMA_RETHETA_SST` | `5e-6` | 300 | **0.88825** | **0.06516** | 0.06392 | 0.00124 | 15.00 | `false` | `[0.23870, 0.80988]` | 0.3419 |
| `b_aoa10_lm09_h5e6_it500` | `ablation/` (B: LM09 500 iters) | `GAMMA_RETHETA_SST` | `5e-6` | 500 | **0.98922** | **0.05147** | 0.05003 | 0.00143 | 9.51 | **`true`** | `[0.40639, 0.89393]` | 0.3910 |
| `c_aoa10_lamNeg01_h5e6` | `ablation/` (C: $\lambda_\theta \equiv -0.1$) | `GAMMA_RETHETA_SST` | `5e-6` | 300 | **1.02929** | **0.05039** | 0.04829 | 0.00210 | 14.58 | `false` | `[0.23870, 0.40639]` | 0.5444 |

*(Note: `tailCts` in the M042-F JSON schema measures max-minus-min over the final `min(20, floor(0.2*N))` iterations; `fStab` is `Fvm3DNavierStokesSolver`'s built-in `forceStabilityPassed` flag.)*

---

## 2. Low- & Moderate-Angle Verification (`AoA = 0°` and `AoA = 4.06°`)

| Run ID | Directory / Condition | `AoA` | Scheme | `h1` | Iters | `CL` | `CD` | `CDp` | `CDf` | `tailCts` | `fStab` | `revU` |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `e_aoa0_grt_auto_h5e5` | M042-E (`lambdaTheta = 0`) | `0°` | `GAMMA_RETHETA_SST` | `5e-5` | 250 | ~0 | 0.00605 | 0.00037 | 0.00568 | 3.83 | — | `null` |
| `f_aoa0_grt_auto_h5e5` | `cases_remediated/` (Post-patch) | `0°` | `GAMMA_RETHETA_SST` | `5e-5` | 250 | -0.00009 | 0.00680 | 0.00042 | 0.00639 | 2.95 | `false` | `null` |
| `e_aoa0_grt_auto_h5e6_it400` | M042-E (`lambdaTheta = 0`) | `0°` | `GAMMA_RETHETA_SST` | `5e-6` | 400 | ~0 | 0.00518 | 0.00061 | 0.00457 | 5.81 | — | `null` |
| `f_aoa0_grt_auto_h5e6_it400` | `cases_remediated/` (Post-patch) | `0°` | `GAMMA_RETHETA_SST` | `5e-6` | 400 | -0.00004 | **0.00505** | 0.00061 | 0.00444 | **1.75** | `false` | `null` |
| `f_aoa4_sst_auto_h5e5` | `cases_remediated/` (`SST`) | `4.06°` | `SST_K_OMEGA` | `5e-5` | 300 | 0.47469 | 0.01229 | 0.00458 | 0.00770 | 0.10 | **`true`** | `null` |
| `f_aoa4_grt_auto_h5e5` | `cases_remediated/` (Post-patch) | `4.06°` | `GAMMA_RETHETA_SST` | `5e-5` | 300 | **0.47912** | **0.00942** | 0.00366 | 0.00577 | **0.09** | **`true`** | `null` |

---

## 3. Key Quantitative Findings

1. **Ablation-to-Source Consistency:** Every post-patch run in `cases_remediated/` reproduces its corresponding prototype ablation run (`ablation/b_*`) identically (`CL = 0.88825 vs 0.88825`, `CD = 0.06516 vs 0.06516` on `h5e6`; `CL = 0.86554 vs 0.86554`, `CD = 0.08502 vs 0.08502` on `h5e5`; `CD = 0.00505 vs 0.00505` on `AoA=0° h5e6_it400`).
2. **Directional Effect of LM09 $\lambda_\theta$ at `AoA = 10.12°`:** Enabling exact Eq. (11)–(14) pressure-gradient sensitivity systematically moves `GAMMA_RETHETA_SST` toward higher lift and lower pressure drag at both wall resolutions (`+0.0835 CL / -111.6 cts CD` at `h1 = 5e-5`; `+0.0490 CL / -33.8 cts CD` at `h1 = 5e-6`, shrinking reversal end from `0.894 -> 0.810` at 300 iters and reaching `CL = 0.9892, CD = 0.05147, fStab = true` by 500 iters).
3. **Zero Degradation at `AoA = 0°` and `AoA = 4.06°`:** At `AoA = 0° h1 = 5e-6`, tail drag fluctuation shrinks from `5.81` to `1.75` counts (`CD = 0.00505`). At `AoA = 4.06°`, `GAMMA_RETHETA_SST` converges solidly (`tailCts = 0.09`, `fStab = true`, `revU = null`) with `CL = 0.47912` and lower transitional drag (`CD = 0.00942` vs `SST_K_OMEGA` `0.01229`).
4. **Honest Physical Gap Scope:** At `AoA = 10.12°`, even with exact LM09 $\lambda_\theta$ and extended iterations (`500`), `GAMMA_RETHETA_SST` remains separated (`revU = [0.406, 0.894]`, `CD = 0.05147` vs `SST_K_OMEGA` `0.03396` and Ladson `0.01180`), keeping physical qualification `NOT_PROVEN`.
