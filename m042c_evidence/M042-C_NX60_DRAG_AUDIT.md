# SECP CFD — M042-C `nx = 60` Drag Discrepancy & 250-Iteration Convergence Audit

## 1. Resolution of the Reported `nx = 60` Discrepancy (`0.006392` vs `0.007009`)
The `+6.17`-count difference between the two M042 `nx = 60` `GAMMA_RETHETA_SST` runs at `AoA = 0°` was **NOT** a solver bug or non-determinism — it came from comparing two different trailing-edge geometries and iteration counts:

| Run | Geometry Variant | `teGap` | Iters | `CD` | `CD_nonBase` | `CD_teBase` | `CDf` | `kRes` | `γRes` |
|---|---|---|---|---|---|---|---|---|---|
| `f_aoa0_grt_sharp_nx60` (pre-patch) | `NASA_TMR_REVISED_SHARP_TE` | `2.5e-4` | `120` | **`0.006392`** | `0.000833` | `0.000065` | `0.005494` | `0.3444` | `0.0920` |
| `f_mesh_grt_nx60` (pre-patch) | `CLASSIC_OPEN_TE` | `null` | `100` | **`0.007009`** | `0.001001` | `0.001392` | `0.004616` | `0.3925` | `0.1458` |
| **Exact Δ (`CLASSIC − SHARP`)** | — | — | `-20` | **`+0.000617` (+6.17 cts)** | `+1.67` cts | **`+13.27` cts** | **`-8.78` cts** | — | — |

Exact additive reconciliation: `+1.67 + 13.27 − 8.78 = +6.16 cts` (full-precision sum `+6.17 cts`).

## 2. Post-Patch `nx = 60` Results (M042-C)
| Run | Geometry | Iters | `CD` | `CDp` | `CDf` | `CD_teBase` | `CD_nonBase` | `μt/μ` (upper) | `γ` (upper) | `kRes` | `γRes` | `rRes` |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `c_aoa0_grt_sharp_nx60` | `SHARP_TE` | `120` | **`0.006770`** | `0.000947` | `0.005824` | `0.000065` | `0.000882` | `0.4704` | `0.0601` | `0.2393` | `0.0589` | `0.0153` |
| `c_mesh_grt_nx60` | `CLASSIC_OPEN_TE` | `100` | **`0.007488`** | `0.002438` | `0.005050` | `0.001388` | `0.001050` | `0.3335` | `0.0702` | `0.3705` | `0.0460` | `0.0130` |

- On `SHARP_TE`, `CD` rose `+3.8` cts (`0.006392 → 0.006770`), remaining **`-16.2%`** below Ladson NASA TM-4074 (`0.00808`).
- Both runs hit `MAX_ITERATIONS_REACHED` (`kRes = 0.2393 / 0.3705`) with `surfaceClosureNormOverArea = 3.36e-18 / 3.56e-18`.

## 3. Critical 250-Iteration Discovery (`CLASSIC_OPEN_TE`, `nx = 40`, `AoA = 0°`)
Running the post-patch `CLASSIC_OPEN_TE` `nx = 40` case to **`250` iterations** (`c_aoa0_grt_classic_nx40_it250.json`) exposed that the earlier M042 headline `CD = 0.008312` was a **transient, unconverged iteration-count artifact**:

| Case | Patch | Iters | `CD` | `CDp` | `CDf` | `CD_teBase` | `CD_nonBase` | `μt/μ` (upper) | `γ` (upper) | `Reθt` (upper) | `kRes` | `ωRes` | `γRes` | `rRes` |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `f_mesh_grt_nx40` | Pre (M042) | `100` | `0.008312` | `0.002616` | `0.005696` | `0.002151` | `0.000465` | `0.4740` | `0.0861` | `908.6` | `0.2713` | `0.4193` | `0.0709` | `0.0869` |
| `c_mesh_grt_nx40` | Post (M042-C) | `100` | `0.009169` | `0.002700` | `0.006469` | `0.002132` | `0.000568` | `0.5428` | `0.0917` | `808.6` | `0.2094` | `0.2285` | `0.1768` | `0.2082` |
| `c_aoa0_grt_classic_nx40_it250` | Post (M042-C) | **`250`** | **`0.011200`** | `0.00304` | **`0.00816`** | `0.00200` | `0.00104` | **`1.7997`** | **`0.2748`** | `471.9` | `0.3109` | `0.1850` | `0.5390` | `0.1152` |

- At `250` iterations, `CD` drifted to **`0.01120`** — effectively returning toward the baseline `SST_K_OMEGA` value (`~0.01126`) as `γ` climbed `0.0917 → 0.2748`, `μt/μ` tripled `0.5428 → 1.7997`, and `CDf` rose `0.00647 → 0.00816`.
- Residual levels at 250 iterations (`kRes = 0.3109`, `γRes = 0.5390`, `rRes = 0.1152`) confirm the turbulence/transition system is **still not converged**.
- **Conclusion:** Any M042 claim that `γ–Reθt` "matched" Ladson at `0.008312` (`|E|/U_ref = 1.16×`) is **invalidated** as an unconverged 100-iteration transient masked by F1 double under-relaxation and trailing-edge base-drag cancellation.
