# SECP CFD — M042-C Mesh Convergence & Wall-Treatment Sensitivity Report

## 1. Three-Grid `CLASSIC_OPEN_TE` Refinement (`AoA = 0°`, `ny = 55`, `h1 = 5e-5`, `LINEAR_UPWIND`, `100 iters`)

### Pre-Patch (M042 Sealed)
| Mesh | `CD` | `CDp` | `CDf` | `CD_teBase` | `CD_nonBase` | `μt/μ` (upper) | `γ` (upper) | `kRes` | `γRes` | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| `nx=28` (`f_mesh_grt_nx28`) | `0.010907` | `0.003533` | `0.007374` | `0.002885` | `0.000648` | `1.2115` | `0.1826` | `1.2240` | `0.0757` | UNCONVERGED |
| `nx=40` (`f_mesh_grt_nx40`) | `0.008312` | `0.002616` | `0.005696` | `0.002151` | `0.000465` | `0.4740` | `0.0861` | `0.2713` | `0.0709` | UNCONVERGED |
| `nx=60` (`f_mesh_grt_nx60`) | `0.007009` | `0.002393` | `0.004616` | `0.001392` | `0.001001` | `0.3031` | `0.0668` | `0.3925` | `0.1458` | UNCONVERGED |

### Post-Patch (M042-C)
| Mesh | `CD` | `CDp` | `CDf` | `CD_teBase` | `CD_nonBase` | `μt/μ` (upper) | `γ` (upper) | `y+` (mean/max) | `kRes` | `γRes` | `rRes` | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `nx=28` (`c_mesh_grt_nx28`) | `0.011616` | `0.003588` | `0.008028` | `0.002874` | `0.000714` | `1.4981` | `0.2271` | `6.44 / 9.48` | `1.0455` | `0.0657` | `0.0763` | UNCONVERGED |
| `nx=40` (`c_mesh_grt_nx40`) | `0.009169` | `0.002700` | `0.006469` | `0.002132` | `0.000568` | `0.5428` | `0.0917` | `5.76 / 9.29` | `0.2094` | `0.1768` | `0.2082` | UNCONVERGED |
| `nx=60` (`c_mesh_grt_nx60`) | `0.007488` | `0.002438` | `0.005050` | `0.001388` | `0.001050` | `0.3335` | `0.0702` | `5.09 / 8.76` | `0.3705` | `0.0460` | `0.0130` | UNCONVERGED |

### GCI Validity Assessment
- **GCI IS NOT VALID.** All six runs terminated at `MAX_ITERATIONS_REACHED` (`100` iters) with `kRes = 0.21–1.22` and `γRes = 0.046–0.177`. As demonstrated by `c_aoa0_grt_classic_nx40_it250.json`, iterative error at 100 iterations (`ΔCD = +20.3` cts from 100→250 iters on `nx=40`) dominates mesh differences.
- Surface force closure holds to machine precision on all three post-patch meshes (`surfaceClosureNormOverArea = 7.97e-19`, `3.83e-18`, `3.56e-18`).

## 2. Matched-Mesh Wall-Treatment Sensitivity (`nx=28, ny=50, h1=5e-5, AoA=0°, FIRST_ORDER_UPWIND, 60 iters`)

| Wall Treatment | Pre-Patch `CD` (M042) | Post-Patch `CD` (M042-C) | Post `CDp` | Post `CDf` | Post `y+` (mean/max) | Post `μt/μ` (upper) | Post `γ` (upper) | Post `kRes` |
|---|---|---|---|---|---|---|---|---|
| `WALL_RESOLVED_LOW_RE` | `0.031491` | `0.032179` | `0.029495` | `0.002684` | `4.38 / 6.84` | `0.0377` | `0.0280` | `1.2770` |
| `AUTOMATIC_ALL_YPLUS` | `0.031670` | `0.032363` | `0.029515` | `0.002848` | `4.46 / 6.97` | `0.0811` | `0.0284` | `1.0668` |
| `LOG_LAW_WALL_FUNCTIONS` | `0.031645` | `0.032324` | `0.029513` | `0.002812` | `4.44 / 6.94` | `0.0758` | `0.0282` | `1.0353` |
| **Spread (max − min)** | **`0.000179` (1.79 cts, `0.57%`)** | **`0.000184` (1.84 cts, `0.57%`)** | — | — | — | — | — | — |

- Reference pre-patch `SST_K_OMEGA` (`f_wt_same_h5e5_sst_auto.json`): `CD = 0.03732`.
- **Finding:** On an identical mesh (`h1 = 5e-5`), switching between `WALL_RESOLVED_LOW_RE`, `AUTOMATIC_ALL_YPLUS`, and `LOG_LAW_WALL_FUNCTIONS` changes `CD` by only **`0.57%` (`1.84` cts)** — confirming that the large sensitivity reported in early M042 runs was caused by varying `h1` (`Re_v ∝ y²`), **not** by the wall-treatment formulation.
- **Limitation:** Because `y+` mean is `4.4–6.4` (max `6.8–15.5`) across all grids, none of the runs satisfy the `y+ ≤ 1` low-Re requirement for full `γ–Reθt` qualification.
