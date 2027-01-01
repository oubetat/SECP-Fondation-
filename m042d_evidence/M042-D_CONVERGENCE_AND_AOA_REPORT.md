# SECP CFD — M042-D Post-Remediation Convergence & AoA Sweep Report

## Test Baseline (All Cases Saved With Full Iteration Histories)
- Geometry: NACA 0012, `NASA_TMR_REVISED_SHARP_TE` (`teGap = 2.5e-4`), `nx=40, ny=55, h1=5e-5, g=1.22` (`2255` cells), `R_farfield = 10c`, `LINEAR_UPWIND`, `AUTOMATIC_ALL_YPLUS`, `Re = 6.0e6` (`rho=1.225, mu=2.0416667e-7, U=1.0`).
- Separate `CLASSIC_OPEN_TE` drift check: `d_aoa0_grt_classic_nx40_it400.json`.

## 1. Final-State Comparison Across `AoA = 0°, 4.06°, 10.12°`

| Case | Model | `AoA` | Iters | `CL` | `CD` | `CDp` | `CDf` | `CD_teBase` | Tail `CD` Range (cts) | `γ` (upper) | `μt/μ` (upper) | `revU` | `kRes` | `ωRes` | `γRes` | `rRes` |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `d_aoa0_sst_nx40_it400` | `SST` | `0°` | `400` | `0.00000` | `0.00950` | `0.00154` | `0.00797` | `0.00011` | **`0.03`** | — | `3.0521` | `null` | `0.0078` | `0.0020` | — | — |
| `d_aoa0_grt_nx40_it400` | `γ–Reθt` | `0°` | `400` | `-0.00002` | `0.00932` | `0.00142` | `0.00791` | `0.00011` | `0.61` | `0.3612` | `2.0058` | `null` | `0.0739` | `0.2243` | `0.4979` | `0.1054` |
| `d_aoa0_grt_classic_nx40_it400` | `γ–Reθt` (`CLASSIC`) | `0°` | `400` | `0.00001` | `0.01110` | `0.00315` | `0.00795` | `0.00193` | `0.53` | `0.3298` | `1.9563` | `null` | `0.0725` | `0.5266` | `0.1039` | `0.1107` |
| `d_aoa4_sst_nx40_it300` | `SST` | `4.06°` | `300` | `0.47095` | `0.01230` | `0.00459` | `0.00771` | `0.00011` | `0.39` | — | `3.9754` | `null` | `0.0064` | `0.0044` | — | — |
| `d_aoa4_grt_nx40_it300` | `γ–Reθt` | `4.06°` | `300` | `0.47254` | `0.01178` | `0.00441` | `0.00737` | `0.00012` | `0.32` | `0.4263` | `2.5442` | `null` | `0.0337` | `0.0480` | `0.0114` | `0.0071` |
| `d_aoa10_sst_nx40_it300` | `SST` | `10.12°` | `300` | `1.12536` | `0.03559` | `0.03017` | `0.00542` | `0.00015` | **`17.76`** | — | `3.3617` | `null` | `0.0287` | `0.0250` | — | — |
| `d_aoa10_grt_nx40_it300` | `γ–Reθt` | `10.12°` | `300` | `0.98141` | `0.06467` | `0.06141` | `0.00327` | `0.00030` | **`60.85`** | `0.3158` | `1.9295` | **`[0.2387, 0.8939]`** | `0.0516` | `0.1035` | `0.0146` | `0.0075` |

All 7 runs terminated at `MAX_ITERATIONS_REACHED` with `surfaceClosureNormOverArea = 3.21e-18` (`CLASSIC`: `3.83e-18`).

## 2. Full Drag-Evolution Checkpoints (`CD` vs Iteration) — Proof Against Early Stopping

| Case | `it=50` | `it=100` | `it=150` | `it=200` | `it=250` | `it=300` | `it=400` | Behavior |
|---|---|---|---|---|---|---|---|---|
| `d_aoa0_sst_nx40_it400` | `0.00778` | `0.00940` | `0.00948` | `0.00947` | `0.00949` | `0.00949` | `0.00950` | Force-steady (`0.03` ct tail) |
| `d_aoa0_grt_nx40_it400` | `0.00200` | `0.00705` | `0.00899` | `0.00940` | `0.00934` | `0.00944` | `0.00932` | Approaches SST (`−1.8` ct); `γRes=0.498` oscillating |
| `d_aoa0_grt_classic_nx40_it400` | `0.00384` | `0.00917` | `0.01099` | `0.01131` | `0.01120` | `0.01124` | `0.01110` | Plateaus `+17.8` cts above sharp (`+18.2` ct `teBase`) |
| `d_aoa4_sst_nx40_it300` | `0.01106` | `0.01327` | `0.01254` | `0.01239` | `0.01234` | `0.01230` | — | Smooth decay (`0.39` ct tail) |
| `d_aoa4_grt_nx40_it300` | `0.00588` | `0.01148` | `0.01174` | `0.01187` | `0.01181` | `0.01178` | — | Smoothly tracks SST (`−5.2` ct, `0.32` ct tail) |
| `d_aoa10_sst_nx40_it300` | `0.05187` | `0.02026` | `0.05271` | `0.04073` | `0.03741` | `0.03559` | — | **Unsteady/slow drift (`17.76` ct tail)** |
| `d_aoa10_grt_nx40_it300` | `0.05629` | `0.11030` | `0.06524` | `0.07774` | `0.07090` | `0.06467` | — | **Large oscillation (`60.85` ct tail), 65.5% chord reversal** |

## 3. Key Engineering Conclusions
1. **Early-stopping artifact definitively exposed:** At `AoA = 0°` (`SHARP_TE`), stopping `γ–Reθt` at `it=100` reports `0.00705` (deceptively close to Ladson `0.00808`), whereas by `it=200–400` it converges in force to `0.00932–0.00944` — essentially identical to `SST_K_OMEGA` (`0.00950`). On `CLASSIC_OPEN_TE`, the entire `+17.8` ct gap vs `SHARP_TE` at `it=400` (`0.01110` vs `0.00932`) is accounted for by the open trailing-edge base pressure (`+18.2` cts: `0.00193` vs `0.00011`).
2. **Turbulence residual convergence remains incomplete:** Only `SST` at `AoA = 0°/4.06°` approaches the `5e-3` tolerance (`kRes=0.0078/0.0064`, `ωRes=0.0020/0.0044`). `GAMMA_RETHETA_SST` still fails strict residual convergence across all three AoAs (`kRes=0.034–0.074`, `γRes=0.011–0.498`, `ωRes=0.048–0.224`).
3. **`AoA = 10.12°` fails both stability and physical accuracy:** Both `SST` (`CD=0.03559`, `tail=17.76` cts) and `γ–Reθt` (`CD=0.06467`, `tail=60.85` cts, reversal `[0.2387, 0.8939]`) fail to converge and massively over-predict drag relative to Ladson (`CD=0.01180`).
