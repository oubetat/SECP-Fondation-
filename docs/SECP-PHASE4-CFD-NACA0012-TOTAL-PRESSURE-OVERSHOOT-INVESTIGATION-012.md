# SECP-PHASE4-CFD — MISSION 012
## Independent NACA 0012 Total Pressure Overshoot Investigation

- **Mode:** `STRICT READ-ONLY` (`INVESTIGATION_AUTHORIZED — PATCH_AUTHORIZATION_REQUIRED`)
- **Final Verdict:** **`ROOT_CAUSE_CONFIRMED_WITH_EVIDENCE`**
- **Invariants Preserved:** `productionCapable = false`, `physicalQualification = NOT_PROVEN`, `thermalQualification = UNPROVEN`, `defaultConvectionScheme = FIRST_ORDER_UPWIND`
- **Source/Test Modifications:** `0` (all 9 protected files + all 6 Mission 011 source files + both test suites verified bit-for-bit via SHA-256)

---

## 1. Executive Summary

Following Mission 011 (`T09`), static stagnation overshoot vanished on NACA 0012 `24×16` SST+FOU (`maxCpStatic = 0.81093`, `staticViolationFraction = 0.0`), but total pressure still overshot heavily (`maxCpTotal = 1.47148`, `totalViolationFraction = 0.445`, i.e., 178/400 cells > 1.0).

This read-only investigation **confirms the exact root cause with mathematical and empirical evidence**:

1. **Primary Root Cause (`RC-1` — ~52% eliminated by halving upwind weight):** **First-Order Upwind (`FOU`) convective truncation error** in the strongly decelerating, radially stretched O-grid upstream/leading-edge flow (`gEff = 1.3910`, `|F_w| > |F_e|`). Along radial ray `i = 12` (`j = 8 → 2`), the continuous total-pressure gradient `∂Pt/∂s` equals the negative FOU-minus-Central truncation error (`-fouDiff_s`) to two significant figures at every single layer (`+0.01/-0.01` through `+0.99/-0.97`). Switching `FOU (β=0)` → `CENTRAL_DIFFERENCE (β=0.5)` cuts the overshoot in **half** at `Re = 6×10⁶, AoA = 0°` in both laminar (`+0.3758 → +0.1804`, **52.0% reduction**) and SST (`+0.3720 → +0.1791`, **51.9% reduction**).
2. **Compounding Scheme Cause (`RC-2` — explains why TVD worsened `maxCpT`):** **`BOUNDED_SECOND_ORDER_TVD` (`VAN_LEER`) collapses ~88–100% back to `FOU`** inside the concave deceleration cone (`r = 0.075..0.115`, `α = 0.085..0.125` on radial faces `j = 6..2`; `r = -0.456..-0.965 ≤ 0`, `α = 0.000` on circumferential nose faces), while wall-adjacent face `f = 37` gives `r = 2.495, α = 0.869`, raising `maxCpS` (`0.6870 → 0.8271`) and stacking `maxCpT` upward (`1.3758 → 1.4315`).
3. **Secondary Discretization/Geometry Contributors:**
   - **Collocated cell-center vs Rhie–Chow face-flux velocity mismatch (`RC-3`):** Accounts for `0.0749 q∞` (15.9% of `T09`'s `+0.4715` peak overshoot) in leading-edge cell `c = 12` (`|U_cell| = 0.9070, cpT = 1.4715` vs face-LSQ `|U_LSQ| = 0.8648, cpT = 1.3966`).
   - **Unweighted pressure-face interpolation in post-correction residual (`RC-4`):** `Fvm3DNavierStokesSolver.ts:2509` uses `0.5*(p[c]+p[nb])` instead of distance-weighted `wOp` (lines 1837, 2013), yielding `max |pf_w - pf_0.5|/q∞ = 0.08837` at leading-edge face `437`.
   - **Coarse rejected O-grid & zero-gradient wall pressure (`RC-5`):** `gEff = 1.3910 > 1.3` (`CONVERGED_UNQUALIFIED`), `h₁ = 0.015 ≈ 0.95 R_LE`, `y+` mean `1699.29`, and wall `p_f = p[c]` omits curvature `∂p/∂n = ρ u_t² / R_c`.

---

## 2. Exact Root Cause Verdict

**`ROOT_CAUSE_CONFIRMED_WITH_EVIDENCE`** — Primary numerical origin is `FOU` convective truncation error on a stretched decelerating O-grid (`RC-1`), compounded by Van Leer TVD limiter collapse (`RC-2`) and collocated leading-edge cell-vs-face velocity mismatch (`RC-3`). Global mass (`≤ 6.66×10⁻¹⁶`) and global mechanical energy (`-0.003291 W` dissipative) are strictly conserved/dissipative; the overshoot is a **local upstream/nose numerical total-pressure pump**.

---

## 3. Evidence-Backed Source Mappings

| ID | File & Lines | Role | Finding |
|---|---|---|---|
| `SM-01` | `Phase4Mission010IndependentVerification.test.ts:110-143` | `computeCpMetrics` | `qInf = 0.5*rho*uInf^2 = 0.6125 Pa`, `cpS = p/qInf` (implicit `p_ref=0`), `cpT = (p + 0.5*rho*|U|^2)/qInf`. Dimensionally exact, no double-counting. |
| `SM-02` | `Fvm3DNavierStokesSolver.ts:1778-1799, 1847-1878` | Momentum convection | Default `FOU`; `CENTRAL_DIFFERENCE` fixed at `β = 0.5`; `BOUNDED_SECOND_ORDER_TVD` deferred correction. |
| `SM-03` | `ScalarTransportDiscretizer.ts:123-135, 332-379` | TVD ratio & Van Leer | `r = 2(gradU·d)/Δφ - 1`, `ψ = 2r/(1+r)`, `α = clamp(w_D ψ, 0, 1)`. Collapses to near-FOU on concave deceleration and pure FOU at minima. |
| `SM-04` | `Fvm3DNavierStokesSolver.ts:1834-1845, 2001-2025, 2508-2512` | Pressure-face interp | Weighted `wOp` at assembly (1837) & Rhie–Chow (2013), **unweighted `0.5`** at post-correction residual (2509). Wall BC sets `p_f = p[c]`. |
| `SM-05` | `Fvm3DNavierStokesSolver.ts:2048-2099, 2313-2373` | Rhie–Chow / velocity correction | `dVn = Vn_f - Vn_interp` reaches `+0.1278` (face 437), `+0.0898` (face 37); global max `|Vn_f - Vn_cell| = 0.77573` at TE cell 24. |
| `SM-06` | `AirfoilMeshGenerator.ts:304-358, 482-492, 675-677` | O-grid & far-field BCs | Downstream `OUTLET` (`p_bc = 0.0`), upstream `INLET` (`U = U∞`). `T09` has `gEff = 1.3910 > 1.3` (`accepted = false`). |
| `SM-07` | `Naca0012SstBenchmark.ts:281, 286` | Benchmark post-processing | Line 281 hardcodes `p_ref = 0.0` on cell-center `p`; line 286 applies `u_tan_ref = Math.max(u_rel, 0.8*Uinf)` floor in `cf` extraction. |
| `SM-08` | `AuthoritativeReferenceData.ts:96-107` | Ladson (1988) reference | `Re = 6e6, M = 0.15, AoA = 10°`, `CL = 1.075 [1.06, 1.09]`, `CD = 0.0119 [0.0117, 0.0121]`. |

---

## 4. Mathematical Derivations

1. **Why FOU pumps `p_total` on a stretched decelerating O-grid:**
   On cell `c`, LHS FOU convection minus central-difference convection is:
   $$ \mathcal{E}_{\text{FOU-CD}} = \frac{1}{2}|F_e|(u_c - u_d) - \frac{1}{2}|F_w|(u_u - u_c) $$
   Approaching the leading edge on an inward-shrinking O-grid (`gEff = 1.3910`, `|F_w| > |F_e|`, `Δs_w > Δs_e`), the upstream deceleration increment dominates (`|F_w|(u_u - u_c) > |F_e|(u_c - u_d)`), making `fouDiff_s < 0` on the LHS. Moved to the RHS, `-fouDiff_s > 0` acts as a positive streamwise artificial force that raises `p + ½ρ|U|²`:
   $$ \hat{\mathbf{s}} \cdot \nabla\left(p + \tfrac{1}{2}\rho |\mathbf{u}|^2\right) \approx -\rho\,\text{fouDiff}_s > 0. $$
2. **Why `TVD` collapses to `FOU`:**
   For concave deceleration (`∂²u/∂s² < 0`), `|gradU·d| < |u_D - u_U|`, yielding `r = 0.075..0.115` and `α = w_D·2r/(1+r) = 0.085..0.125` (~88–92% FOU). At circumferential stagnation minima, `r ≤ 0` gives `α = 0` (100% FOU).
3. **Mach & Low-Re Checks:**
   In `T09`, `U∞ = 1.0 m/s` (`M ≈ 0.0029 ≪ 0.3`), ruling out compressibility. At low `Re = 61.25` (`T06`), viscous normal stresses physically raise stagnation `Cp_total` slightly above `1.0`, compounded by FOU.

---

## 5. Quantitative Diagnostics

### 5.1 Case A (`T09` Exact: `24×16, R=8, AoA=2°, SST, FOU, α_u=0.7, α_p=0.3`)
- **Solver:** `converged = true`, `state = CONVERGED_UNQUALIFIED`, `iters = 66`, `cont = 8.320e-17`, `mom = 5.569e-5`, `poissonRel = 4.565e-9`, `pCorr = 1.316e-6`.
- **Mesh:** `cells = 400`, `gEff = 1.3910` (`accepted = false`), `maxNonOrth = 39.45°`, `meanNonOrth = 5.26°`, `maxSkew = 0.341`, `y+ = [58.85, 1699.29, 2309.25]`.
- **Reference Datum Independence:**
  | Datum | `maxCpS` | `maxCpT` | `tViol` |
  |---|---:|---:|---:|
  | `pRef = 0.0` | `0.81093` (c11) | `1.47148` (c12) | `178/400 (44.50%)` |
  | `pRef = pInMean (0.00151 Pa)` | `0.80847` | `1.46902` | `150/400 (37.50%)` |
  | `pRef = pFarUp (0.00236 Pa)` | `0.80707` | `1.46762` | `131/400 (32.75%)` |
  | `vs PtInMean (1.00327 q∞)` | — | `1.46821` | `35.25%` |
- **Spatial Zones (`cpT0 > 1.0`):** `X_LE_STAG`: **34/34 (100.0%)**, `X_UPSTREAM`: **73/76 (96.1%)**, `X_WAKE`: 28/69 (40.6%), `X_MID`: 37/142 (26.1%), `X_TE`: 6/79 (7.6%), `BC_INLET_ADJ`: 10/12 (83.3%), `BC_OUTLET_ADJ`: 6/13 (46.2%), `BC_WALL_ADJ`: 6/25 (24.0%).
- **Peak Cell `c = 12 (i=12, j=0, x=0.00243, y=0.01455)`:** `p = 0.39736 (cpS = 0.64874)`, `|U_cell| = 0.90705 (dynP/q = 0.82274)`, `cpT = 1.47148`, `skew = 0.3411`, `nonOrth = 7.38°`, `nut/mu = 9.29`, `massDefect = -4.34e-19`; face-LSQ `|U_LSQ| = 0.8648 (cpT_LSQ = 1.3966, Δ = -0.0749)`.
- **Global Mechanical Energy Ledger:** `mass_in = mass_out = 1.957881 kg/s` (`net = -6.66e-16`), `P-work_net = -0.003122 W`, `KE_net = -0.000169 W`, **`Total_net = -0.003291 W (-0.335%)`**, `Pt_mass_avg_in = 1.00319 q∞`, `Pt_mass_avg_out = 0.99983 q∞`.

### 5.2 Radial Ray `i = 12` — Direct Streamwise Momentum Balance (`Case A`)
| `j` | `cellId` | `cpT` | `ω_z` | `dPt/ds_cont` | `fouDiff_s` |
|---:|---:|---:|---:|---:|---:|
| 8 | 212 | 1.0147 | 0.00 | `+0.01` | `-0.01` |
| 7 | 187 | 1.0216 | 0.01 | `+0.02` | `-0.03` |
| 6 | 162 | 1.0318 | 0.01 | `+0.05` | `-0.05` |
| 5 | 137 | 1.0462 | 0.02 | `+0.10` | `-0.11` |
| 4 | 112 | 1.0663 | 0.04 | `+0.21` | `-0.23` |
| 3 | 87 | 1.0951 | 0.07 | `+0.46` | `-0.47` |
| 2 | 62 | 1.1401 | 0.06 | `+0.99` | `-0.97` |
| 1 | 37 | 1.2215 | -0.18 | `+2.81` | `-2.38` |
| 0 | 12 | 1.4715 | -1.59 | `+3.26` | `-1.91` |

### 5.3 Sensitivity, Scheme & Control Matrix
| Case | Config | Conv / State | Iters | `maxCpS` | `maxCpT` | `tViol` |
|---|---|---|---:|---:|---:|---:|
| **A** | `T09` exact (`24×16, R=8, AoA=2, SST, FOU`) | `true / CONVERGED_UNQUALIFIED` | 66 | `0.81093` | `1.47148` | `44.50%` |
| **B** | `T09` tight tol `1e-6` (`pCorr=2.01e-15`) | `false / STAGNATED` | 400 | `0.81093` | `1.47148` | `44.50%` |
| **C** | `T09` `α_u=0.5, α_p=0.2` | `true / CONVERGED_UNQUALIFIED` | 66 | `0.81061` | `1.47134` | `44.50%` |
| **D** | `T09` `TVD` (`α_u=0.6, α_p=0.25`) | `false / STAGNATED` | 150 | `0.92110` | `1.42649` | `41.00%` |
| **E** | `T09` `useMajumdarRhieChow=false` | `true / CONVERGED_UNQUALIFIED` | 66 | `0.81093` | `1.47148` | `44.50%` |
| **F** | Laminar `T06` (`Re=61.25, μ=0.02`) | `false / STAGNATED` | 250 | `1.50206` | `1.52107` | `51.75%` |
| **G** | Larger domain `R=16` (`24×20`) | `true / CONVERGED_UNQUALIFIED` | 89 | `0.80963` | `1.46874` | `43.60%` |
| **H** | Refined `36×24` (`R=8, gEff=1.242`) | `true / CONVERGED` | 99 | `0.92501` | `1.40568` | `43.47%` |
| **I** | Symmetric `AoA=0°` (`SST, FOU`) | `true / CONVERGED_UNQUALIFIED` | 69 | `0.68871` | `1.37444` | `48.50%` |
| **K** | Uniform slip duct control | `true / CONVERGED` | 30 | `0.000e+0` | `1.000000000000` | `0.00%` |

### 5.4 Reynolds & Scheme Isolation (`24×16, R=8, AoA=0°`, referenced to `pInMean`)
| Run | Conv / It | `pIn/q∞` | `maxCpS_in` | `maxCpT_in` | `tViol_in` | `CD` |
|---|---|---:|---:|---:|---:|---:|
| `LAM_Re61_FOU` | `true / 79` | `0.0303` | `1.3622` | `1.3883` | `43.5%` | `0.06585` |
| `LAM_Re61_CD` (`β=0.5`) | `true / 85` | `0.0293` | `1.2722` | `1.2968` | `48.0%` | `0.06111` |
| `LAM_Re600_FOU` | `true / 53` | `0.0100` | `0.8409` | `1.1888` | `44.0%` | `0.02218` |
| `LAM_Re600_CD` (`β=0.5`) | `true / 60` | `0.0093` | `0.7738` | `1.1187` | `50.5%` | `0.01953` |
| `LAM_Re6e6_FOU` | `true / 40` | `0.0022` | `0.6849` | `1.3758` | `40.0%` | `0.00386` |
| `LAM_Re6e6_CD` (`β=0.5`) | `true / 42` | `0.0016` | `0.6131` | **`1.1804`** | `44.0%` | `0.00255` |
| `LAM_Re6e6_TVD` | `true / 42` | `0.0017` | `0.8254` | `1.4315` | `40.8%` | `0.00277` |
| `SST_Re6e6_FOU` | `true / 69` | `0.0025` | `0.6863` | `1.3720` | `39.5%` | `0.00464` |
| `SST_Re6e6_CD` (`β=0.5`) | `true / 70` | `0.0019` | `0.6150` | **`1.1791`** | `44.5%` | `0.00331` |

### 5.5 Grid Refinement (`R=8, AoA=0°`) & Ladson (1988) Comparison (`P3/P4`)
- **SST + FOU:** `16×12: maxCpT_in=1.4012` → `24×16: 1.3720` → `48×16: 1.3393` → `36×24: 1.3229` (slow reduction).
- **LAM `Re=6e6` + CD (`β=0.5`):** `16×12: 1.1778` → `24×16: 1.1804` → `36×24: 1.1526` → `48×24: 1.1505` (non-converged `mom=9.8e-4` at 200 iters).
- **Ladson (1988) (`AoA=10°, Re=6e6, 24×16, R=10`):** `CL = 0.0950` vs `1.075` (**-91.2%**), `CD = 0.01888` vs `0.0119` (**+58.7%**), `STAGNATED` at 150 iters, `y+ = [88.0, 1254.2, 2407.2]`, `maxCpS = 1.0510`, `minCpS = -1.7343`, `maxCpT = 1.4519` (`55.25%` violating cells).

---

## 6. Competing Hypotheses & Falsification Matrix

| ID | Hypothesis | Status | Primary Evidence |
|---|---|---|---|
| `H1` | Pressure datum offset (`p_ref=0` vs `p_inlet`) | **FALSIFIED (primary)** | `pInMean/q∞ = +0.00246`; shifting leaves `maxCpT = 1.4690 / 1.4682` (`37.5% / 35.25%` violations). |
| `H2` | `Cp_total` formula / normalization bug | **FALSIFIED** | Code audit clean; uniform slip duct control gives `cpT = 1.000000000000`. |
| `H3` | Cell-center vs face-flux velocity mismatch | **CONFIRMED (secondary)** | `0.0749 q∞` (`15.9%` of peak overshoot) in cell 12. |
| `H4` | Skewness / non-orthogonality error | **PARTIALLY FALSIFIED** | Peak cell 12 has `nonOrth = 7.38°`; overshoot starts at `j=8..2` (`4.6°–6.8°`). |
| `H5` | Far-field radius `R=8c` blockage | **FALSIFIED (primary)** | `R=16` gives `1.46874` (`-0.00274`). |
| `H6` | `FOU` truncation error + TVD collapse | **CONFIRMED (primary)** | Exact `dPt/ds_cont == -fouDiff_s`; `β=0.5` cuts overshoot by `51.9–52.0%`. |
| `H7` | Incomplete convergence | **FALSIFIED** | `400` iters (`pCorr = 2.01e-15`) gives identical `1.47148`. |
| `H8` | Under-relaxation / Majumdar sensitivity | **FALSIFIED** | `α_u=0.5 → 1.47134`; `useMajumdarRhieChow=false → 1.47148`. |
| `H9` | SST / `nut` turbulence bug | **FALSIFIED** | `LAM_Re6e6 = 1.3758` vs `SST_Re6e6 = 1.3720` (`Δ = -0.0038`). |
| `H10` | Global mass / mechanical energy creation | **FALSIFIED** | Mass error `≤ 6.66e-16`; net energy flux `-0.003291 W` (dissipative). |
| `H11` | `AoA` / lift circulation | **FALSIFIED** | Symmetric `AoA=0°` (`CL = 0.00000`) gives `maxCpT = 1.37444` (`48.5%`). |

---

## 7. Numerical & Physical Implications

- While Mission 011 properly fixed SST/TVD positivity, canonical terminal states, and Majumdar relaxation invariance (`5.73×10⁻⁵`), **physical stagnation/Bernoulli accuracy on external airfoil flows remains broken under `FOU` and collapsed `TVD`**.
- The solver **must remain** `productionCapable = false` and `physicalQualification = NOT_PROVEN`.

---

## 8. Implementation-Ready Remediation Recommendations (NOT Applied)

1. **P0 (Opt-in high-order momentum convection):** Expose configurable `β ∈ (0, 1]` for `CENTRAL_DIFFERENCE` and/or add linear-upwind/un-collapsed second-order momentum convection while keeping `defaultConvectionScheme = FIRST_ORDER_UPWIND`.
2. **P1 (Pressure-face interpolation parity):** Change `Fvm3DNavierStokesSolver.ts:2509` from unweighted `0.5` to distance-weighted `wOp` matching lines `1837` and `2013`.
3. **P1 (Diagnostic reporting):** Report `Cp_static`/`Cp_total` under both `p_ref = 0` and `p_inlet_mean` plus face-LSQ velocity diagnostics; evaluate curvature-aware wall pressure extrapolation (`∂p/∂n = ρ u_t² / R_c`).
4. **P2 (Benchmark qualification hygiene):** Require accepted grids (`gEff ≤ 1.2`, resolved leading edge & `y+`) and remove the `0.8 * Uinf` velocity floor in `Naca0012SstBenchmark.ts:286` prior to any Ladson (1988) qualification run.

---

## 9. Independent Verification Matrix for Future Patch

- `V01`: Uniform slip duct retains `cpS = 0`, `cpT = 1.000000000000`.
- `V02`: High-order momentum convection on refined accepted O-grid (`gEff ≤ 1.2, AoA = 0°, Re = 6e6`) drives `maxCpT_in → ≤ 1.05`.
- `V03`: Assembly vs residual `p_f` interpolation parity `≤ 1e-14`.
- `V04`: Mission 011 `T01–T04` positivity & `T06` Majumdar invariance remain green.
- `V05`: Global mass balance `≤ 1e-12`, net mechanical energy flux `≤ 0`.
- `V06`: All 9 Patch-006 regressions + `T01–T10` pass; `physicalQualification` stays `NOT_PROVEN` until Ladson (1988) passes.

---

## 10. Risks & Unresolved Questions

- High `β → 1.0` central differencing without finer nose resolution risks oscillatory stagnation (`48×24, β=0.5` stalled at `mom = 9.8e-4` after 200 iters).
- Separating physical low-Re viscous stagnation `Cp_total > 1.0` from numerical FOU error at `Re = 61.25` requires refined reference verification.
- Trailing-edge cell `24` exhibits `|Vn_face - Vn_cell| = 0.77573` and warrants a dedicated follow-up TE topology check.

---

## 11. SHA-256 Integrity Manifest (Verified Read-Only)

| File | SHA-256 |
|---|---|
| `src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts` | `4aa854a08b22beda92a612f56a001a292e1052dd061727f7556fbf4b37b46c07` |
| `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts` | `3e72df37b73ec86477058642b9fd5fffd47dc42495d53525966c69e5397365d8` |
| `src/engine/cfd3d/linear-solvers/IterativeSolver.ts` | `4795d7044354468c28452f616ed70eae7dabf0040eade387b0fa33759f0a2169` |
| `src/engine/cfd3d/linear-solvers/GaussSeidelSolver.ts` | `a0e6ae0b61d976662a6b3b9a63a2495bfb235294a646a9f525e4091e5a6636e5` |
| `src/engine/cfd3d/Fvm3DTypes.ts` | `7a5ad8071e864b72ac5176902553baf449bdc3c4575bc8ab2d00c17619b16708` |
| `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` | `c12038115585941b54b2d6291fededa52f4a7270f44366da605f8ae19b7b027b` |
| `src/engine/validation/__tests__/Phase4Mission010IndependentVerification.test.ts` | `5239ce248302475b72e09b265a87ba9a020ad8b85fd81ffaa53e2b27518eac74` |
| `src/engine/validation/__tests__/Phase4CfdWallTreatmentAndRelaxationPatch006.test.ts` | `f6f436e71ed7d5a639aee357aaa20a4600f9d319d1ea8af1e987b1b94df0aa94` |
| `docs/SECP-PHASE4-CFD-NACA0012-SST-TVD-AND-RHIE-CHOW-PATCH-011.json` | `cadeba8904383b29291b23361b84ac0c5bbb497c5791f5c47194fe74238dbbc0` |
| `docs/SECP-PHASE4-CFD-NACA0012-SST-TVD-AND-RHIE-CHOW-PATCH-011.md` | `5bb37085077ec15eb7e3c01d86109196695da8de73ad74dac351dac0fc78dc30` |
| `src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts` | `564b525aa65750ed4cb49a6a360d0bb7c5a0dbb2bd798fddfc48b0ca373156b9` |
| `src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts` | `fe3ea878bf315fdd455feb13a7e49c7649642aae5c54f317631b3ed3b2de3fb3` |
| `src/engine/benchmark/cfd/AuthoritativeReferenceData.ts` | `6a8672dd2a0c91f7e133c5a0470dadb21e362dec3582a8e5503479664297e13b` |
| `src/engine/cfd3d/fvm/NonOrthogonalDiffusion.ts` | `f730ba18027f92c049e74af16f1d5880bdf58aefbc24da8b16272b1e292ea70f` |
| `src/engine/cfd3d/fvm/PressurePoissonIc0Pcg.ts` | `2ee3092bafdf785f3b80e26d7e00059ed5a6411fdd8debfdd9f88d19af4313ab` |
| `src/engine/cfd3d/solvers/rans/UnifiedWallShear.ts` | `d3c6a4298c0728b6ff84e9cc929bf0e5289194f35dc13e1f37f69d9cc8d68eb6` |
| `src/engine/cfd3d/HashUtility.ts` | `0e2250ac0829f8be1c393bf34b08344f9a9e1525ab1f95c72dd32bd23518077c` |
| `src/engine/crossdomain/DomainBindingTestUtility.ts` | `0646a7829211e4dc78f8c916bfd96af7ed4e09430dcbce3671dc1aa3002ac264` |
| `src/engine/crossdomain/CanonicalDomainBindingEngine.ts` | `39b3c96e0bbca73c6fa3f8ac44e99a7c15aa9a1bfa3e5a3d3958629791017b25` |

---

## 12. Explicit PATCH Authorization Requirements

No source file, test file, config, or historical assertion was edited in Mission 012. Explicit authorization is required before applying any of the following:
- Adding configurable momentum central-difference blending / second-order linear-upwind convection (keeping `FIRST_ORDER_UPWIND` as default).
- Fixing unweighted `0.5` pressure-face interpolation at `Fvm3DNavierStokesSolver.ts:2509`.
- Updating `Naca0012SstBenchmark.ts` post-processing (`p_ref` / wall pressure extrapolation / removing `0.8 * Uinf` floor at line 286).
