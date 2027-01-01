# SECP CFD — M042-C `AoA = 10.12°` Premature Separation Root-Cause Report

## Test Configuration
- Airfoil: NACA 0012 (`CLASSIC_OPEN_TE`), `nx=40, ny=55, h1=5e-5`, `AoA=10.12°`, `LINEAR_UPWIND`, `AUTOMATIC_ALL_YPLUS`, `100` iterations.
- Evidence files:
  - Baseline SST: `m042_evidence/forensic/f_aoa10_sst_nx40.json`
  - Pre-patch `γ–Reθt`: `m042_evidence/forensic/f_aoa10_grt_nx40.json`
  - Post-patch `γ–Reθt`: `m042c_evidence/cases/c_aoa10_grt_nx40.json`

## Quantitative Comparison

| Metric | `SST_K_OMEGA` (M042) | `γ–Reθt` Pre-Patch (M042) | `γ–Reθt` Post-Patch (M042-C) | Δ (Post − Pre) |
|---|---|---|---|---|
| `CL` | `0.86694` | `1.25814` | `1.22487` | `-0.03327` |
| `CD` | `0.02226` | `0.11759` | `0.10775` | **`-0.00984` (-98.4 cts)** |
| `CDp` | `0.01637` | `0.11573` | `0.10530` | `-0.01043` |
| `CDf` | `0.00589` | `0.00186` | `0.00245` | `+0.00059` |
| `cdTeBasePressure` | `0.00475` | `0.00317` | `0.00341` | `+0.00024` |
| `cdNonBasePressure` | `0.01161` | `0.11255` | `0.10189` | `-0.01066` |
| Upper reversal range `x/c` | `null` (`0` stations) | `[0.0789, 0.8939]` (`8` stns, **81.5% chord**) | **`[0.1200, 0.4064]`** (`5` stns, **28.6% chord**) | **Shrank >65%** |
| Upper mean `μt/μ` | `2.9134` | `1.3601` | `1.4412` | `+0.0811` |
| Upper mean `γ` | N/A | `0.2506` | `0.2283` | `-0.0223` |
| Upper mean `Reθt` | N/A | `929.2` | `876.9` | `-52.3` |
| `k` residual | `0.5014` | `0.3070` | `0.2848` | `-0.0222` |
| `ω` residual | `0.9572` | `0.1053` | `0.3763` | `+0.2710` |
| `γ` residual | N/A | `0.1109` | **`0.0471`** | **`-0.0638` (>2.3× lower)** |
| `Reθt` residual | N/A | `0.0288` | **`0.0182`** | **`-0.0106` (-37%)** |
| Termination | `MAX_ITERATIONS_REACHED` | `MAX_ITERATIONS_REACHED` | `MAX_ITERATIONS_REACHED` | Unconverged |

## Surface Closure & Field Diagnostics (Post-Patch `c_aoa10_grt_nx40`)
- `surfaceClosureNormOverArea = 3.83e-18` (machine-precision force closure).
- `y+`: `min = 0.61`, `median = 3.84`, `mean = 6.01`, `areaWeightedMean = 3.59`, `p95 = 14.43`, `max = 15.52` (`upperMean = 6.18`, `leadingEdgeMean = 10.54`).
- `gammaReThetatEvidence`: `gammaMin = 0.0108`, `gammaMax = 1.0`, `gammaMean = 0.8467`, `gammaEffMax = 1.9992`, `separationTriggeredCells = 35` (domain-wide), `transitionOnsetXOverC = 0.0486`, `laminarFraction = 0.8537`.
- `gammaPdeRes = 4.91e-4`, `reThetaTPdeRes = 7.14e-4`.

## Root-Cause Assessment
1. **Fixes F1 + F2 substantially reduced the severity** — upper-surface reversal collapsed from **81.5% chord** (`[0.0789, 0.8939]`) to **28.6% chord** (`[0.1200, 0.4064]`), total drag fell by `98.4` cts (`0.11759 → 0.10775`), `γ` residual dropped `>2.3×` (`0.1109 → 0.0471`), and `Reθt` residual dropped `37%` (`0.0288 → 0.0182`).
2. **Premature separation is NOT eliminated yet** (`CD = 0.10775` vs `SST = 0.02226`), driven by three remaining coupled causes:
   - **Coarse wall-normal resolution (`y+`):** `mean = 6.01`, `p95 = 14.43`, `max = 15.52` — well outside the `y+ < 1` regime required by low-Re `γ–Reθt` (`Re_v ∝ y²`). In the pre-patch station audit, wall-adjacent upper-surface `Re_v_max = 158.5`, `fOnsetMax = 0.1017`, and wall-adjacent `γ_sep_max = 0`, starving near-wall turbulence production across the adverse pressure gradient despite `35` separation-triggered cells elsewhere in the domain.
   - **Iterative non-convergence:** `MAX_ITERATIONS_REACHED` at 100 iterations with `kRes = 0.2848` and `ωRes = 0.3763`.
   - **Unvalidated transition-to-separation coupling** under the current coarse O-grid (`nx=40, h1=5e-5`).

## Status
- **Cause identified and partially remediated numerically.** Full elimination of premature high-AoA separation requires a converged `y+ ≤ 1` simulation campaign and remains **OPEN** for physical validation.
