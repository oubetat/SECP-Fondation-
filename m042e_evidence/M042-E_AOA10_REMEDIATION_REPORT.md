# M042-E — AoA = 10.12° Instability & Transition-Coupling Report

---

## 1. Controlled Baseline Isolation (`SST_K_OMEGA` vs `GAMMA_RETHETA_SST`)

| Run ID | Scheme | `nx` | `ny` | `h1` | Iters | `CL` | `CD` | `CDp` | `CDf` | `tailCts` | Upper Reversal `x/c` | `forceStabilityPassed` |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| `e_aoa10_sst_auto_h5e6` | `SST_K_OMEGA` | 40 | 72 | `5e-6` | 300 | **1.12982** | **0.03396** | 0.02855 | 0.00540 | ~3.0 | **`null` (attached)** | **`true`** |
| `nx60_sst_probe` | `SST_K_OMEGA` | 60 | 55 | `5e-5` | 300 | ~1.072 | ~0.0358 | — | — | — | **`null` (attached)** | — |
| `e_aoa10_grt_auto_h5e5` (pre) | `GAMMA_RETHETA_SST` | 40 | 55 | `5e-5` | 300 | 0.98141 | 0.06467 | 0.06141 | 0.00327 | 60.85 | `[0.2387, 0.8939]` | `false` |
| `e_aoa10_grt_auto_h5e5_it500` (pre) | `GAMMA_RETHETA_SST` | 40 | 55 | `5e-5` | 500 | 1.06963 | 0.04761 | 0.04372 | 0.00389 | 34.70 | `[0.5049, 0.8940]` | `false` |
| `e_aoa10_grt_auto_h5e6` (pre) | `GAMMA_RETHETA_SST` | 40 | 72 | `5e-6` | 300 | 0.88066 | 0.06454 | 0.06328 | 0.00126 | 47.27 | `[0.2387, 0.8939]` | `false` |

### Post-Patch Verification (`cases_remediated/`, Fixes E1 + E2 Applied)

| Run ID | Scheme | `nx` | `ny` | `h1` | Iters | `CL` | `CD` | `CDp` | `CDf` | `tailCts` | Upper Reversal `x/c` | `gRes` / `rRes` |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| `e_aoa10_grt_auto_h5e5` (post) | `GAMMA_RETHETA_SST` | 40 | 55 | `5e-5` | 300 | 0.78208 | 0.09618 | 0.09424 | 0.00194 | 81.70 | `[0.1730, 0.8939]` | `0.0049` / `0.0089` |
| `e_aoa10_grt_auto_h5e6` (post) | `GAMMA_RETHETA_SST` | 40 | 72 | `5e-6` | 300 | 0.83926 | 0.06854 | 0.06760 | 0.00094 | 40.35 | `[0.2387, 0.8939]` | `0.1983` / `0.5205` |
| `e_aoa10_grt_auto_nx60_h5e5` (post) | `GAMMA_RETHETA_SST` | **60** | 55 | `5e-5` | 300 | 0.73820 | 0.09167 | 0.08987 | 0.00180 | 58.08 | `[0.1441, 0.9500]` | `0.4593` / `0.0105` |

---

## 2. Diagnostic Root Cause of `AoA = 10.12°` Instability

1. **Isolated strictly to `GAMMA_RETHETA_SST` (not a mesh-height `y+` or base-SST bug):**
   - `SST_K_OMEGA` at `h1 = 5e-6` (`y+ < 1`) converges cleanly with `revU = null` and `forceStabilityPassed = true`.
   - `GAMMA_RETHETA_SST` exhibits premature separation and long-period transient oscillation at BOTH `h1 = 5e-5` and `h1 = 5e-6`, and persists even when chordwise resolution increases from `nx = 40` to `nx = 60`.

2. **Leading-Edge Suction-Peak Laminar Separation Mechanism:**
   - Upper-surface suction peak reaches `Cp = -3.62` to `-3.85` at `x/c = 0.006`, followed by a severe adverse pressure gradient (`Cp -> -1.94` by `x/c = 0.049`, `-0.74` by `x/c = 0.239`).
   - Upstream of `x/c ≈ 0.03`, $\gamma \approx 0.02$ (`mut/mu ≈ 0`), and `GammaReThetatModel.evaluate` passes `lambdaTheta = 0.0` (the simplified zero-pressure-gradient correlation choice). Because `reThetaT ≈ 1040–1844` without APG reduction, $f_{\text{onset}} = 0$ until separation forces `uTang -> 0.0045` (`x/c = 0.0276`), after which $\gamma_{\text{sep}}$ triggers rapid eddy-viscosity growth (`mutDomMax` up to `8449–10000` in the shear layer/wake).
   - Across `iter = 50 -> 130 -> 200 -> 300`, `CL` overshoots (`1.35`), collapses (`0.63–0.72`) as the separation bubble forms (`revU = [0.14–0.24, 0.89–0.95]`), and slowly recovers (`0.72 -> 0.84` at `300`, reaching `1.07` by `500` iters on pre-patch `h5e5`).

3. **Why E1 + E2 Did NOT Force-Close `AoA = 10.12°`:**
   - Before E1+E2, `825 / 2255` cells (`36.6%`) at `AoA = 10.12°` had `F1_mod - baseF1 > 0.05` with inconsistent $\alpha_2$ vs $\beta_1$ and spurious cross-diffusion that artificially damped $\omega$ in the outer boundary layer.
   - Fixing E1+E2 restores exact Langtry–Menter (2009) Eq. (20) & Eq. (2) mathematical consistency, which slightly delays suction-peak tripping (`revU` expands transiently during `iter = 130..300`), leaving `tailCts = 40.35–81.70 cts` at `iter = 300`.
   - Achieving steady `GCI` validity and physical closure at `AoA = 10.12°` requires either full $\lambda_\theta$ pressure-gradient onset modeling (`computeFLambda` integration with validated boundary-layer edge extraction) or time-accurate URANS for vortex/bubble shedding — both outside M042-E's authorized remediation scope (`Do NOT create M043`, `Do NOT tune constants`).
