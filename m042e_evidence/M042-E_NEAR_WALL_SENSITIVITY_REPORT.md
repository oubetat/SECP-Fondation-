# M042-E — Near-Wall Sensitivity Report (`AoA = 0°`, `Re = 6e6`, `Tu = 0.052%`)

All runs below use identical topology (`nx = 40, ny = 72`), geometry (`NASA_TMR_REVISED_SHARP_TE`, TE gap `2.5e-4`), convection (`LINEAR_UPWIND`), and solver tolerances (`underRelaxationVelocity = 0.5, underRelaxationPressure = 0.2`), isolating first-cell height `h1` and iteration count.

---

## 1. Pre-Patch Baseline Matrix (`cases_baseline/`)

| Case | Scheme | Wall Mode | `h1` | Iters | `y+_med` | `frac(y+<1)` | `CD` | `CDp` | `CDf` | `tailCts` | First `Cf` Rise (`x/c`) | `x_0.50` Peak `mut/mu` | `x_0.50` (`y ≈ 1.1e-4`) `mut/mu` |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `e_aoa0_grt_auto_h5e5` | `GAMMA_RETHETA_SST` | `AUTO` | `5e-5` | 250 | 6.52 | 2.4% | **0.00912** | 0.00083 | 0.00830 | 1.03 | **0.079** | 149.5 | 11.22 (`j=2, y=1.41e-4`) |
| `e_aoa0_grt_auto_h2e5` | `GAMMA_RETHETA_SST` | `AUTO` | `2e-5` | 250 | 2.20 | 7.3% | **0.00586** | 0.00055 | 0.00531 | 3.68 | 0.317 | 85.6 | 7.05 (`j=4, y=1.22e-4`) |
| `e_aoa0_grt_auto_h1e5` | `GAMMA_RETHETA_SST` | `AUTO` | `1e-5` | 250 | 1.08 | 41.5% | **0.00562** | 0.00058 | 0.00503 | 9.82 | — | 82.5 | 7.68 (`j=6, y=1.09e-4`) |
| `e_aoa0_grt_auto_h5e6` | `GAMMA_RETHETA_SST` | `AUTO` | `5e-6` | 250 | 0.47 | 100.0% | **0.00433** | 0.00059 | 0.00374 | **17.36** | — | 57.0 | 5.24 (`j=9, y=1.14e-4`) |
| `e_aoa0_grt_lowre_h5e6` | `GAMMA_RETHETA_SST` | `LOW_RE` | `5e-6` | 250 | 0.47 | 100.0% | **0.00434** | 0.00059 | 0.00375 | **17.49** | — | — | — |
| `e_aoa0_grt_auto_h5e6_it400` | `GAMMA_RETHETA_SST` | `AUTO` | `5e-6` | **400** | 0.52 | 100.0% | **0.00567** | 0.00071 | 0.00495 | **0.98** | **0.406** | 76.8 | 7.90 (`j=9, y=1.14e-4`) |
| `e_aoa0_sst_auto_h5e6` | `SST_K_OMEGA` | `AUTO` | `5e-6` | 250 | 0.66 | 100.0% | **0.00847** | 0.00101 | 0.00745 | 1.34 | — | 86.2 | 6.58 (`j=9, y=1.14e-4`) |

### Key Baseline Observations
1. `AUTOMATIC_ALL_YPLUS` and `WALL_RESOLVED_LOW_RE` at `h1 = 5e-6` are virtually identical (`0.00433` vs `0.00434`).
2. `SST_K_OMEGA` at `h1 = 5e-6` (`y+ < 1` everywhere) ALSO gives `mut/mu = 0.000` at `j = 0`, confirming viscous-sublayer damping is normal physics, not a transition collapse.
3. Extending `h1 = 5e-6` from `250 -> 400` iterations eliminates the `17.36 cts` transient lag (`tailCts -> 0.98`), raising `CD` from `0.00433 -> 0.00567`, matching `h1 = 1e-5` (`0.00562`) and `h1 = 2e-5` (`0.00586`) within `2.4 counts`, with tight boundary-layer profile collapse at `y ≈ 1.1e-4` m (`mut/mu = 7.05–7.90`, `gamma = 0.66–0.68`).

---

## 2. Post-Patch Verification Matrix (`cases_remediated/`, Fixes E1 + E2 Applied)

| Case | `h1` | Iters | Pre-Patch `CD` | Post-Patch `CD` | Post `CDp` | Post `CDf` | Post `tailCts` | Pre `firstCfRise` | Post `firstCfRise` | Post `x_0.50` `mut/mu` (`y≈1.1e-4`) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `e_aoa0_grt_auto_h5e5` | `5e-5` | 250 | `0.00912` | **`0.00605`** | 0.00037 | 0.00568 | 3.83 | `0.079` | **`0.406`** | 12.61 (`j=2, g=0.900`) |
| `e_aoa0_grt_auto_h2e5` | `2e-5` | 250 | `0.00586` | `0.00460` | 0.00040 | 0.00420 | 6.54 | `0.317` | `0.505` | 5.03 (`j=4, g=0.597`) |
| `e_aoa0_grt_auto_h5e6_it400` | `5e-6` | 400 | `0.00567` | `0.00518` | 0.00061 | 0.00457 | 5.81 | `0.406` | `0.505` | 8.23 (`j=9, g=0.679`) |

### Impact of Defects E1 & E2 on Near-Wall Sensitivity
- **Eliminated `h5e5` outlier (`0.00912 -> 0.00605`, `-30.7 counts`):** Before remediation, inconsistent `F1_mod` vs `omegaProduction`/`crossDiffusion` (E1) plus `0.5x` molecular diffusion in `reThetaT` (E2) prematurely tripped transition at `x/c ≈ 0.08–0.14` on `h5e5`. After E1+E2, `h5e5` keeps the leading edge laminar (`x_0.25 max mut/mu = 0.44` vs `77.2` pre-patch) and transitions around `x/c ≈ 0.41`, joining the `h2e5`/`h5e6` free-transition family.
- **Residual iterative lag on finer near-wall grids:** Fixing E1 removes spurious outer cross-diffusion of $\omega$, so on `h2e5` (`250 iters`) and `h5e6` (`400 iters`) transition onset shifts cleanly downstream (`x/c ≈ 0.505`) and requires slightly more outer SIMPLE iterations to settle (`CD(400) = 0.00518` with `tailCts = 5.81`).
- **Overall sensitivity spread across `[5e-5, 2e-5, 5e-6]`:** Reduced from **34.5 counts (`0.00912` to `0.00567`)** before remediation to **8.7–14.5 counts** (`0.00605` to `0.00518` at 400 iters) without changing any model constants.
