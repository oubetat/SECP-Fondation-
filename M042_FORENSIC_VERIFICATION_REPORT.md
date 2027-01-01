# SECP Phase 4 CFD — M042 Forensic Verification & Administrative Closure Audit

- **Timestamp:** `2027-01-01T09:06:23.649Z`
- **Administrative Status:** `CLOSED_PARTIAL_EXPERIMENTAL`
- **Technical Verdict:** `GAMMA_RETHETA_TRANSITION_IMPLEMENTED_PARTIAL`
- **Physical Gap Closed:** `false`
- **Frozen Governance Invariants:** `productionCapable = false`, `physicalQualification = NOT_PROVEN`, `thermalQualification = UNPROVEN`

## 1. Root Cause of Premature Separation at AoA = 10.12°
Paired run (`nx=40, ny=55, h1=5e-5, LINEAR_UPWIND, 100 iters`):
- **SST_K_OMEGA:** `CL=0.86694`, `CD=0.02226` (`CDp=0.01637`, `CDf=0.00589`), upper reversal faces: **0**.
- **GAMMA_RETHETA_SST:** `CL=1.25814`, `CD=0.11759` (`CDp=0.11573`, `CDf=0.00186`), upper reversal faces: **8 faces spanning x/c ∈ [0.0789, 0.8939] (81.5% of chord)**.
- **Exact mechanism:** `γ` collapses from `0.960` at `x/c=0.014` to `0.194` at `x/c=0.049` and `0.043` at `x/c=0.317`. Because the wall-adjacent cell has `Re_v = 0.6–158.5` (far below `3.235 × Re_θc ≈ 3000`), **`γ_sep = 0` everywhere** and **`F_onset ≤ 0.102`**. Pressure fails to recover (`Cp = -0.833` at `x/c=0.810` vs SST `-0.079`), multiplying `CDp` by **7.07×**. Turbulence residuals at iter 100 are unconverged (`kRes=0.307`, `gammaRes=0.111`).

| x/c | Cp | Cf | u_t | y+ | μt/μ | γ | γ_sep | Re_v | Re_θt | F_onset |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 0.014 | -3.931 | 0.01859 | 1.056 | 14.46 | 7.928 | 0.9599 | 0 | 158.5 | 1071.1 | 0.1017 |
| 0.049 | -2.216 | 0.00346 | 0.259 | 6.24 | 2.864 | 0.1935 | 0 | 38.8 | 1051.9 | 0.0254 |
| 0.120 | -1.402 | 0.00206 | -0.154 | 4.82 | 1.282 | 0.1311 | 0 | 23.2 | 1298.4 | 0 |
| 0.173 | -1.109 | 0.00202 | -0.151 | 4.76 | 0.459 | 0.0942 | 0 | 22.7 | 1183.4 | 0 |
| 0.317 | -0.791 | 0.00065 | -0.049 | 2.71 | 0.030 | 0.043 | 0 | 7.4 | 1115 | 0 |
| 0.505 | -0.770 | 0.00018 | -0.013 | 1.41 | 0.068 | 0.1287 | 0 | 2 | 1058.6 | 0 |
| 0.609 | -0.864 | 0.00006 | 0.004 | 0.80 | 0.086 | 0.3042 | 0 | 0.6 | 1038.7 | 0 |
| 0.810 | -0.833 | 0.00010 | 0.007 | 1.06 | 0.111 | 0.1946 | 0 | 1.1 | 999.8 | 0 |
| 0.894 | -0.619 | 0.00010 | -0.007 | 1.06 | 0.051 | 0.262 | 0 | 1.1 | 985 | 0 |
| 0.991 | -0.331 | 0.00590 | 0.430 | 8.15 | 5.256 | 0.5875 | 0 | 70.4 | 1822.8 | 0.0256 |

## 2. Root Cause of Anomalous Sharp-TE nx = 60 Result (CD = 0.006392)
Paired sharp-TE run (`nx=60, ny=55, h1=5e-5, teGap=2.5e-4, LINEAR_UPWIND, 120 iters`):
- **SST_K_OMEGA:** `CD=0.00961` (`CDp=0.00175`, `CDf=0.00786`, `teBase=0.00006`, `μt/μ_upper=2.9284`).
- **GAMMA_RETHETA_SST:** `CD=0.00639` (`CDp=0.00090`, `CDf=0.00549`, `teBase=0.00007`, `μt/μ_upper=0.4278`, **6.85× drop**).
- **Exact mechanism:** Not a TE numerical anomaly (`teBase` is `0.00006` vs `0.00007`). **`γ` locks near the relaminarization floor `1/c_e2 = 0.020` from `x/c = 0.012 → 0.182`**, crushing `μ_t/μ` to `0.000–0.001` and dropping `CDf` by `-23.7` counts. The earlier classic-TE `nx=40` result (`CD=0.008312`, `|E|/U_ref=1.16×`) appeared accurate purely through **cancellation of errors** (classic TE base drag `+21.5` cts masking over-laminarized `CDf` deficit `-21.6` cts).

| x/c | Cf (SST) | Cf (γ–Reθt) | μt/μ (SST) | μt/μ (γ–Reθt) | γ | Re_v | F_onset | γ_sep |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 0.012 | 0.00713 | 0.00425 | 5.534 | 0.000 | 0.0198 | 47.4 | 0 | 0 |
| 0.044 | 0.00705 | 0.00223 | 5.739 | 0.000 | 0.0222 | 25.1 | 0 | 0 |
| 0.112 | 0.00608 | 0.00119 | 5.263 | 0.000 | 0.021 | 13.3 | 0 | 0 |
| 0.182 | 0.00542 | 0.00089 | 4.864 | 0.001 | 0.0201 | 10 | 0 | 0 |
| 0.330 | 0.00453 | 0.00359 | 4.292 | 0.311 | 0.0393 | 40.3 | 0 | 0 |
| 0.522 | 0.00342 | 0.00355 | 1.090 | 0.614 | 0.0543 | 39.8 | 0 | 0 |
| 0.661 | 0.00292 | 0.00315 | 0.356 | 0.535 | 0.0535 | 35.3 | 0 | 0 |
| 0.795 | 0.00257 | 0.00278 | 0.185 | 0.450 | 0.0531 | 31.2 | 0 | 0 |
| 0.908 | 0.00214 | 0.00223 | 0.096 | 0.405 | 0.0563 | 25.1 | 0 | 0 |
| 0.980 | 0.00109 | 0.00074 | 0.034 | 0.332 | 0.0986 | 8.3 | 0 | 0 |

## 3. Matched-Mesh Wall-Treatment Sensitivity vs h1 Sensitivity
On identical `nx=28, ny=50, h1=5e-5, AoA=0°, 60 iters`:
| Mode | CD | CDp | CDf | y+_upper | μt/μ_upper | γ_upper |
|---|---:|---:|---:|---:|---:|---:|
| WALL_RESOLVED_LOW_RE | 0.03149 | 0.02940 | 0.00210 | 3.956 | 0.0213 | 0.0268 |
| AUTOMATIC_ALL_YPLUS | 0.03167 | 0.02942 | 0.00224 | 4.048 | 0.0466 | 0.0272 |
| LOG_LAW_WALL_FUNCTIONS | 0.03165 | 0.02942 | 0.00223 | 4.034 | 0.0435 | 0.027 |
| SST (AUTOMATIC_ALL_YPLUS) | 0.03732 | 0.02984 | 0.00748 | 6.096 | 1.8753 | n/a |

- **Spread across all 3 wall treatments at matched `h1=5e-5`:** only **0.57% (1.8 counts)**.
- **Root cause of the earlier 4.6× `CDf` jump (`0.00137` vs `0.00625`):** changing `h1` from `5e-5` to `5e-4` multiplies `Re_v = ρ y² S / μ` by **100×**, switching the first cell from complete transition lockout (`γ≈0.027`) to immediate triggering (`lamFrac=0.138`).

## 4. Three-Grid Mesh Convergence (Classic TE, AoA = 0°, h1 = 5e-5, 100 iters)
| Grid | CD | CDp | CDf | teBase | y+_upper | μt/μ_upper | γ_upper | F_onset_max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| nx=28 | 0.01091 | 0.00353 | 0.00737 | 0.00289 | 6.067 | 1.2115 | 0.1826 | 0.0832 |
| nx=40 | 0.00831 | 0.00262 | 0.00570 | 0.00215 | 5.395 | 0.474 | 0.0861 | 0.0254 |
| nx=60 | 0.00701 | 0.00239 | 0.00462 | 0.00139 | 4.864 | 0.3031 | 0.0668 | 0.023 |

**Mesh convergence is NOT achieved:** `CDf` drops **37.3%** (`0.00737 → 0.00570 → 0.00462`) as `γ` monotonically collapses toward `1/c_e2 = 0.02` and `μ_t/μ` drops **75%**.

## 5. Additional Code-Audit Findings (Recorded as Technical Debt — No Unapproved Changes)
1. **Double under-relaxation** on `γ` and `Re_θt`: `ScalarTransportDiscretizer` (`relaxation: 0.7`) combined with explicit update (`alphaGamma = 0.7`, `alphaReThetaT = 0.7`) gives effective relaxation `0.49`.
2. **`computeFLambda`** (`GammaReThetatCorrelations.ts:38`) hardcodes `1.0/1.5` instead of `tu` (unused inside `evaluateLocalTransition`, which uses `computeReThetaTEq` directly).
3. **`computeFThetaT`** (`GammaReThetatCorrelations.ts:138`) applies `(0.09/0.15) × 7.5 = 4.5×` factor to `δ`, widening the `F_θt` BL mask.
4. **Wall-adjacent `y+` is `3–14.5`** (transitional buffer layer), not wall-resolved `y+ ≤ 1`.

## 6. M41-06 Historical Test Handling
`Phase4Mission041UncertaintyQuantification.test.ts` is **100% unmodified and unweakened**. Its `M41-06` hash failure is formally documented in `M042_M41_06_SUPERSESSION_RECORD.json` as an expected supersession for the 3 authorized opt-in wiring files; all 5 protected frozen source files remain bit-for-bit identical to M040.
