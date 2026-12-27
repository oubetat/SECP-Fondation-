# SECP-PHASE4-CFD — Mission 013 Report
## Targeted Numerical Remediation & Independent Qualification (NACA 0012 Total-Pressure Overshoot)

- **Mission ID:** `SECP-PHASE4-CFD-NACA0012-TOTAL-PRESSURE-REMEDIATION-PATCH-013`
- **Authorization:** `EXPLICIT_PATCH_AUTHORIZATION_GRANTED`
- **Predecessor:** `SECP-PHASE4-CFD-NACA0012-TOTAL-PRESSURE-OVERSHOOT-INVESTIGATION-012`
- **Final Verdict:** **`PATCH_PARTIALLY_VERIFIED`**

### Qualification Separation
| Axis | Status | Summary |
| --- | --- | --- |
| Software Verification | **PASS** | `tsc --noEmit` (0 errors), `compile_applet` PASS, `lint_applet` PASS, **29/29 tests PASS** (`M13` 10/10, `Patch-006` 9/9, `M11` 10/10). |
| Numerical Verification | **PARTIAL** | **P0** pressure interpolation & Rhie–Chow parity exact (`0.0 Pa` / `<= 4.44e-16 kg/s`). **P2** cell-centered vs face-flux separation exact. **P3** mesh sensitivity complete. **P1** `LINEAR_UPWIND` cuts overshoot **45.2%–53.6%** across `24×16 → 48×24`, but `maxCpTotal` remains `1.1593 > 1.0` on `48×24`, `TVD` hits 150 iters on `T09`, and high-`beta` `CD` is unstable on fine high-Re O-grids. |
| Physical Qualification | **`NOT_PROVEN`** | Hard invariant preserved (`productionCapable = false`, `thermalQualification = UNPROVEN`, `defaultConvectionScheme = FIRST_ORDER_UPWIND`). |

---

## 1. Files Modified & Created
- **Modified (2 source files only):**
  - `src/engine/cfd3d/Fvm3DTypes.ts` (`4e7be457925fb8522c43ce5a1fc61293a2150913892ce43749c86c3e20ad6d2e`)
  - `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` (`b1501cfc5023097c7fa4e11a74e1824a4fb9e62546b398fe1ec08460391748c8`)
- **Created (1 new test suite):**
  - `src/engine/validation/__tests__/Phase4Mission013IndependentVerification.test.ts` (`a8d06c5e56713440b295b8f050aa100ab5e7498211186d49b7e8ead8fe462144`)
- **Protected files (9/9 unchanged)** and **historical test files (2/2 unchanged)** verified bit-for-bit against Mission 011.
- **Unchanged Mission 011 source files (4/4):** `ScalarTransportDiscretizer.ts`, `SstKomegaModel.ts`, `IterativeSolver.ts`, `GaussSeidelSolver.ts`.

---

## 2. P0 — Pressure Interpolation & Rhie–Chow Consistency (`PASS_EXACT`)
- Exported `computeInterpolatedFacePressure(...)` and `computeInterpolatedFacePressureCorrection(...)` using exact distance-weighted `geom.interpWeightOwner` and unified fixed-pressure boundary rules.
- Wired identically across: momentum assembly, Rhie–Chow `gradP`, post-correction momentum residual (eliminating the unweighted `0.5*(p[c]+p[nb])` bug), `getCellMomentumBudget`, non-orthogonal `p'` gradient, and post-Poisson cell velocity correction.
- Fixed dropped config forwarding of `useMajumdarRhieChow` and `strictPositivityFailClosed` in `solve()` normalization.
- Measured parity across all runs:
  - `assemblyVsResidualMaxDiffPa = 0.0`
  - `assemblyVsRhieChowGradMaxDiffPa = 0.0`
  - `pPrimeGradParityMaxDiffPa = 0.0`
  - `poissonToFluxParityMaxDiffKgS <= 4.44e-16`
  - Legacy unweighted-`0.5` error eliminated: `0.0547 Pa` (`T09 FOU`), `0.0767 Pa` (`T09 TVD`), `0.0325 Pa` (`36×24 FOU`), `0.0251 Pa` (`48×24 FOU`).
- **Impact on Mission 011 `T06` (Majumdar):** Removing the phantom unweighted-`0.5` residual floor unlocked convergence for **`alphaU = 0.8` (43 iters, was 450 non-converged)** and **`alphaU = 0.5` (137 iters, was 450 non-converged)**, reduced `cpDrift` from `5.7345e-5` to `5.0859e-5` (-11.3%), reduced `clDrift` from `7.8619e-6` to `7.3414e-6` (-6.6%), and halved test runtime (`233.9s → 117.9s`).

---

## 3. P1 — High-Order Momentum Reconstruction & TVD Fallback (`PARTIAL`)
- Kept `FIRST_ORDER_UPWIND` as global default. Added opt-in `centralDifferenceBlendingFactor` in `(0, 1]` (default `0.5`), `momentumTvdLimiter` (`VAN_LEER | MINMOD | SUPERBEE`, default `VAN_LEER`), and `LINEAR_UPWIND` (unbounded exact-linear second-order upwind on momentum; turbulence scalars remain strictly on positivity-preserving `FIRST_ORDER_UPWIND`).
- Exact skew-symmetric conservation verified: **`netDeferredFluxImbalance = 0.0`** on every run.
- **T09 (`24×16, R=8, h1=0.015, AoA=2°, SST, Re=6e6`):**

| Scheme | Terminal State | Iters | `maxCpS` | `maxCpT` | `maxCpT_lsq` | `CL` | `CD` | FOU Fallback | Overshoot Faces |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `FIRST_ORDER_UPWIND` | `CONVERGED_UNQUALIFIED` | 66 | 0.81093 | 1.47148 | 1.37479 | 0.02040 | 0.00542 | 100.0% | 0 |
| `CENTRAL_DIFFERENCE (β=0.5)` | `CONVERGED_UNQUALIFIED` | 78 | 0.73175 | 1.21610 | 1.22953 | 0.02048 | 0.00386 | 0.0% | 0 |
| `CENTRAL_DIFFERENCE (β=0.85)` | `CONVERGED_UNQUALIFIED` | 102 | 0.68411 | 1.09945 | 1.12518 | 0.01874 | 0.00267 | 0.0% | 0 |
| `CENTRAL_DIFFERENCE (β=1.0)` | `MAX_ITERATIONS_REACHED` | 150 | 0.86288 | 3.24640 | 2.05698 | -0.00202 | 0.00199 | 0.0% | 0 |
| `TVD (VAN_LEER)` | `MAX_ITERATIONS_REACHED` | 150 | 0.92110 | 1.42649 | 1.49024 | 0.02127 | 0.00412 | 36.3% | 0 |
| `TVD (MINMOD)` | `MAX_ITERATIONS_REACHED` | 150 | 0.90172 | 1.45049 | 1.47900 | 0.02095 | 0.00437 | 35.1% | 0 |
| `TVD (SUPERBEE)` | `MAX_ITERATIONS_REACHED` | 150 | 0.94782 | 1.41196 | 1.51458 | 0.02189 | 0.00383 | 38.5% | 0 |
| `LINEAR_UPWIND` | `CONVERGED_UNQUALIFIED` | 68 | 0.90353 | **1.25837** | 1.31865 | 0.02152 | 0.00340 | 0.0% | 229 |

---

## 4. P2 — Explicit Velocity & Pressure Diagnostic Separation (`PASS_EXACT`)
- Added read-only `computeBernoulliAndVelocityConsistencyAudit(...)` and `solution.bernoulliVelocityAudit` separating `cellCenteredVelocity` from least-squares `faceFluxVelocity` (`explicitlySeparated: true`) without modifying `solution.velocity` or `solution.pressure`.
- Exposes `pRef = 0` and `pRef = inletPressureMeanPa`, mass-averaged boundary total pressure, net mechanical energy flux, `maxVnFaceMinusVnInterpMS`, and `peakCellCpTotalDelta`.

---

## 5. P3 — Mesh Sensitivity (`AoA=2°, SST, Re=6e6`)

| Mesh | Cells | `gEff` | Accepted | `y+ mean` | Scheme | State | Iters | `maxCpS` | `maxCpT` | `maxCpT_lsq` | `CD` |
| --- | ---: | ---: | --- | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `16×12 (R=8, h1=0.015)` | 204 | 1.6115 | `false` | 1685.3 | `FOU` | `CONVERGED_UNQUALIFIED` | 62 | 0.70409 | 1.51284 | 1.48365 | 0.00650 |
| `24×16 (R=8, h1=0.015)` | 400 | 1.3910 | `false` | 1699.3 | `FOU` | `CONVERGED_UNQUALIFIED` | 66 | 0.81093 | 1.47148 | 1.37479 | 0.00542 |
| `24×16 (R=8, h1=0.015)` | 400 | 1.3910 | `false` | — | `LINEAR_UPWIND` | `CONVERGED_UNQUALIFIED` | 68 | 0.90353 | **1.25837** | 1.31865 | 0.00340 |
| `24×16 (R=16, h1=0.015)` | 400 | 1.4727 | `false` | 1708.0 | `FOU` | `CONVERGED_UNQUALIFIED` | 90 | 0.82008 | 1.48882 | 1.39141 | 0.00548 |
| `48×16 (R=8, h1=0.015)` | 784 | 1.3910 | `false` | 1730.8 | `FOU` | `CONVERGED_UNQUALIFIED` | 90 | 0.89138 | 1.35976 | 1.40142 | 0.00391 |
| `36×24 (R=8, h1=0.010)` | 888 | 1.2424 | `true` | 1109.7 | `FOU` | `CONVERGED` | 99 | 0.92501 | 1.40568 | 1.36288 | 0.00443 |
| `36×24 (R=8, h1=0.010)` | 888 | 1.2424 | `true` | 1048.0 | `LINEAR_UPWIND` | `CONVERGED` | 114 | **0.99189** | **1.20422** | 1.24272 | 0.00235 |
| `36×24 (R=8, h1=0.010)` | 888 | 1.2424 | `true` | 1089.9 | `CD (β=0.85)` | `MAX_ITERATIONS_REACHED` | 150 | 3.73025 | 14.45868 | 10.55632 | -0.00670 |
| `36×24 (R=8, h1=0.010)` | 888 | 1.2424 | `true` | 3942.9 | `CD (β=1.0)` | `MAX_ITERATIONS_REACHED` | 150 | 360.08 | 675.38 | 686.12 | 0.26258 |
| `48×24 (R=8, h1=0.010)` | 1176 | 1.2424 | `true` | 1116.5 | `FOU` | `CONVERGED` | 107 | 0.94626 | 1.34335 | 1.37822 | 0.00384 |
| `48×24 (R=8, h1=0.010)` | 1176 | 1.2424 | `true` | 1052.7 | `LINEAR_UPWIND` | `CONVERGED` | 131 | 0.96782 | **1.15930** | **1.17094** | 0.00191 |
| `48×24 (R=8, h1=0.010)` | 1176 | 1.2424 | `true` | 1007.3 | `CD (β=0.5)` | `MAX_ITERATIONS_REACHED` | 150 | 0.86543 | 1.20510 | 1.93254 | 0.00254 |

---

## 6. Verification & Remaining Limitations
- `tsc --noEmit`: exit `0`
- `compile_applet`: `Build succeeded - the applet is compiled`
- `lint_applet`: `Linting completed successfully`
- `Phase4Mission013IndependentVerification.test.ts`: **10/10 PASS** (`195.78s`)
- `Phase4CfdWallTreatmentAndRelaxationPatch006.test.ts`: **9/9 PASS** (`79.84s`)
- `Phase4Mission010IndependentVerification.test.ts`: **10/10 PASS** (`178.38s`)
- **Remaining limitations preventing full physical qualification:** residual `maxCpTotal = 1.1593 > 1.0` on `48×24` (`LINEAR_UPWIND`), unbounded local face overshoots under `LINEAR_UPWIND`, `TVD` 35–39% FOU fallback & 150-iter stop on `T09`, dispersive instability of high-`beta` `CD` on fine `Re=6e6` O-grids, coarse wall-normal spacing (`y+ mean ~ 1053`), and unproven external Ladson/GCI validation.
