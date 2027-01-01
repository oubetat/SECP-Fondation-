# SECP CFD — M042-D Three-Grid Refinement, `y+` Distribution & Low-Re Test Report

## 1. Geometrically Self-Similar 3-Grid Family (`NASA_TMR_REVISED_SHARP_TE`, `teGap = 2.5e-4`, `AoA = 0°`, `h1 = 5e-5`, `LINEAR_UPWIND`)

| Grid | `(nx, ny)` | Total Cells | Area Ratio / `r_eff` | Growth Rate | Max Skew / Max NO° | Warnings | `CD(100)` | `CD(150)` | `CD(final)` (iter) | Tail `CD` Range (cts) | `gU` | `mutU` | Final `(kRes, ωRes, γRes, rRes)` |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Coarse `c30` | `(30, 54)` | `1674` | — | `1.22` | `0.417 / 40.5°` | `0` | `0.00971` | **`0.01163`** | **`0.01002`** (`300`) | `4.55` | `0.3806` | `2.0863` | `(0.0739, 0.0095, 0.0235, 0.0060)` |
| Medium `m40` | `(40, 72)` | `2952` | `1.763 / 1.328` | `1.16` | `0.425 / 40.1°` | `0` | `0.00523` | **`0.00793`** | **`0.00912`** (`250`) | `1.03` | `0.2692` | `1.8933` | `(0.1553, 0.1547, 0.3194, 0.2363)` |
| Fine `f54` | `(54, 96)` | `5280` | `1.789 / 1.337` | `1.12` | `0.429 / 42.9°` | `0` | `0.00355` | **`0.00629`** | **`0.00629`** (`150`) | **`10.49`** | `0.0899` | `0.6126` | `(0.2676, 0.1944, 0.0663, 0.0591)` |

### GCI Validity Decision (Fail-Closed)
- **Status:** **`GCI_NOT_VALID_ITERATIVE_NONCONVERGENCE`**.
- **Proof:** At the matched checkpoint `it = 150`, `CD` drops monotonically (`0.01163 → 0.00793 → 0.00629`), **only** because finer grids take longer for `γ` to propagate and wake up (`gU = 0.3806` on `c30` at `300`, `0.2692` on `m40` at `250`, vs only `0.0899` on `f54` at `150`). On `m40`, `CD` rose **`+38.9` cts** between `it=100` (`0.00523`) and `it=250` (`0.00912`), and on `f54` it rose **`+27.4` cts** between `it=100` (`0.00355`) and `it=150` (`0.00629`) with `tailCdRange = 10.49` cts.
- No Grid Independence claim is scientifically defensible until all three grids satisfy strict iterative convergence (`kRes, ωRes, γRes, rRes < 5e-3` and `tailCdRange < 0.1` cts).

## 2. Full `y+` Distribution Quantiles Across All M042-D Runs
Langtry–Menter (2009) `γ–Reθt` is a low-Reynolds-number correlation model requiring **`y+ ≤ 1`** (`fracLt1 ≈ 1.0`) along the boundary layer.

| Case | `h1` | `min` | `p10` | `median` | `mean` | `p95` | `max` | `% y+ < 1` | `% y+ ≥ 5` | Low-Re Met? |
|---|---|---|---|---|---|---|---|---|---|---|
| `d_aoa0_sst_nx40_it400` | `5e-5` | `0.02` | `3.70` | `7.01` | `6.60` | `9.06` | `9.44` | `2.4%` | `78.1%` | NO |
| `d_aoa0_grt_nx40_it400` | `5e-5` | `0.05` | `3.90` | `6.46` | `6.22` | `8.61` | `8.99` | `2.4%` | `82.9%` | NO |
| `d_aoa0_grt_classic_nx40_it400` | `5e-5` | `0.20` | `3.66` | `6.47` | `6.25` | `8.94` | `9.00` | `2.4%` | `82.9%` | NO |
| `d_aoa4_sst_nx40_it300` | `5e-5` | `1.19` | `4.28` | `7.28` | `7.19` | `11.85` | `12.70` | `0.0%` | `80.5%` | NO |
| `d_aoa4_grt_nx40_it300` | `5e-5` | `1.22` | `3.82` | `6.55` | `6.60` | `9.90` | `11.80` | `0.0%` | `68.3%` | NO |
| `d_aoa10_sst_nx40_it300` | `5e-5` | `0.83` | `2.29` | `5.84` | `7.66` | `17.71` | `18.02` | `2.4%` | `65.9%` | NO |
| `d_aoa10_grt_nx40_it300` | `5e-5` | `1.12` | `2.33` | `4.85` | `6.38` | `13.81` | `15.03` | `0.0%` | `48.8%` | NO |
| `d_mesh_sharp_c30_it300` | `5e-5` | `0.08` | `1.30` | `6.55` | `5.79` | `9.11` | `9.29` | `9.7%` | `77.4%` | NO |
| `d_mesh_sharp_m40_it250` | `5e-5` | `0.17` | `3.77` | `6.52` | `6.20` | `8.43` | `8.70` | `2.4%` | `78.1%` | NO |
| `d_mesh_sharp_f54_it150` | `5e-5` | `0.17` | `3.05` | `5.75` | `5.25` | `7.14` | `9.11` | `1.8%` | `63.6%` | NO |
| **`d_aoa0_grt_sharp_m40_y1_it250`** | **`5e-6`** | **`0.004`** | **`0.26`** | **`0.47`** | **`0.47`** | **`0.72`** | **`0.85`** | **`100.0%`** | **`0.0%`** | **YES** |

## 3. Critical `y+ ≤ 1` Near-Wall Finding (`d_aoa0_grt_sharp_m40_y1_it250`)
Testing identical topology `(nx=40, ny=72)` with `h1` reduced `10×` (`5e-5 → 5e-6`) and `WALL_RESOLVED_LOW_RE`:
- **Mesh target met perfectly:** `100%` of surface faces satisfy `y+ < 1` (`median = 0.4704`, `max = 0.8525`).
- **Physical response:**
  - `CD` collapsed from `0.00912` → **`0.00434`** (`−46.3%` below tripped Ladson `0.00808`).
  - Upper-wall `μt/μ` dropped from `1.8933` → **`0.0000`**, `γ_upper = 0.0266` — the boundary layer remained **laminar** at the wall.
  - Drag oscillated sharply (`0.00694 [50] → 0.00361 [100] → 0.00268 [150] → 0.00257 [200] → 0.00434 [250]`, `tailCdRange = 17.49` cts, `kRes = 0.2447, gRes = 0.1239, rRes = 0.1095`).
- **Root-cause implication:** Because $Re_v = \rho y^2 S / \mu \propto y^2$, cutting `h1` by `10×` drops wall-adjacent `Re_v` by `100×`, suppressing onset while the system remains unconverged and the outer domain (`R = 10c`) and wall-normal transition coupling remain unresolved. This confirms that `h1 = 5e-5` (`y+ ≈ 6.5`) was masking laminarization rather than delivering physical qualification.
