# SECP-PHASE4-CFD-WALL-TREATMENT-AND-RELAXATION-CORRECTION-BLUEPRINT-005

**Final Verdict:** `BLUEPRINT_COMPLETE — PATCH_AUTHORIZATION_REQUIRED`

- **Preserved Invariants:** `productionCapable = false`, default `FIRST_ORDER_UPWIND`, `physicalQualification = NOT_PROVEN`, `thermalQualification = UNPROVEN`
- **Protected Production Files Modified:** **0** (all 13 baseline files verified byte-identical + `SstWallDistance.ts` added to manifest)

---

## P0 — Exact Numerical Pipeline (Verified Line-by-Line)

1. `Fvm3DNavierStokesSolver.ts:670-677` — `cellWallDist[c]` computed as **raw Euclidean centroid-to-wall-centroid distance** (does **not** call `SstWallDistance.compute`).
2. `Fvm3DNavierStokesSolver.ts:892-1003` — Gauss-Green gradients: `gradU` via `getWallFaceVelocityForGradient` (`UnifiedWallShear.ts:358-395`); `gradK` (`wallZero = isLowReWallMode`); `gradOmega` (`min(60*nu/(beta1*max(dWall,1e-5)^2), 1e8)` in low-Re, zero-gradient in log-law).
3. `Fvm3DNavierStokesSolver.ts:1038-1040` → `SstKomegaModel.ts:208-432` — Snapshots `k_prev`, `omega_prev`, evaluates `F1`, `F2`, `nut` (Bradshaw limiter), `P_k`, `D_k`, `P_omega`, `D_omega`, cross-diffusion.
4. `SstKomegaModel.ts:434-627` — Sets `kConfig.relaxation = 0.7`, `omegaConfig.relaxation = 0.5`; under `LOG_LAW_WALL_FUNCTIONS` assigns `NEUMANN_ZERO` wall faces and populates `cellValueOverrides` **only when `ws.uTau > 1e-12 && ws.dWall > 0`**.
5. `ScalarTransportDiscretizer.ts:549-640, 761-797` — Applies Patankar implicit relaxation (`aP_impl = aP_u / alpha`, `b_impl = b_u + ((1-alpha)/alpha)*aP_u*phi_n`) **before** `cellValueOverrides` sets row `i` to `[1] = omega_P`. (Line `633` hardcodes `0.075` instead of `SstKomegaConstants.beta1`.)
6. `Fvm3DNavierStokesSolver.ts:1058-1073` → `GaussSeidelSolver.ts:129` → `IterativeSolver.ts:17-48` — Solves `(A_impl, b_impl)` (`relTol = 1e-3`, `maxIter = 25`); accepts convergence on either `l2/initialL2 <= 1e-3` or `l2/rhsNorm <= 1e-3` of the **relaxed** system.
7. `Fvm3DNavierStokesSolver.ts:1145-1168` — Applies **hardcoded explicit post-solve relaxation** `beta_k = 0.6`, `beta_om = 0.6` to **all cells including Dirichlet wall overrides** after `Math.max(rawPhi, 1e-10)` (note `Math.max(NaN, 1e-10) === NaN`).
8. `Fvm3DNavierStokesSolver.ts:1171-1210` — Recomputes `grad_k`, `grad_omega`, calls `sstModel.evaluate` (**without checking `reEvaluated.validity`**), clips `nut <= 1e4*mu`, applies `alpha_nut = 0.3`.
9. `Fvm3DNavierStokesSolver.ts:1230-1243, 2171-2230` — Aliases outer field deltas to `lastKResidual`/`lastOmegaResidual`, omits linear residuals from `iterationHistory`, and does **not** check `kSolveConverged`/`omegaSolveConverged` inside `turbulenceConverged`.

---

## P1 — Exact Double-Relaxation Algebraic Proof

Let $A_u = D + (L+U)$, $M_\alpha = \frac{1}{\alpha}D + (L+U)$. The two-stage map is identically:

$$T_{\alpha,\beta}(\phi^n) = (1-\beta)\phi^n + \beta M_\alpha^{-1}\!\left(b_u + \frac{1-\alpha}{\alpha} D\phi^n\right) = \phi^n + \beta M_\alpha^{-1}(b_u - A_u \phi^n)$$

- **Interior fixed-point invariance:** **Preserved** ($T_{\alpha,\beta}(\phi) = \phi \iff A_u\phi = b_u$ for frozen coefficients).
- **Interior damping:** **Redundant** in the diagonal limit ($\alpha\beta$: `0.42` for `k`, `0.30` for `omega`). Only implicit $\alpha$ strengthens M-matrix diagonal dominance.
- **Dirichlet wall overrides:** **Inconsistent per iteration** — Stage 1 hits exact `omega_P` ($r_{\text{BC}} < 10^{-12}$); Stage 2 blends $\omega_i^{n+1} = 0.6\omega_{P,i} + 0.4\omega_i^n$, leaving persistent geometric lag ($>15\%$ on perturbed test).

---

## P2 — Wall Treatment & Wall-Distance Audit Findings

- **Stagnation discontinuity (`DEF-SST-WALL-01`):** On BFS cell 1 (`k = 10.0`, `d_w = 0.0015875 m`), `u_tan = 0` yields `uTau = 0` ⇒ cell omitted from `omegaCellOverrides` (PDE fallback); `u_tan = 1e-11 m/s` floors `uTau = 1e-6 > 1e-12` ⇒ cell pinned to `0.005121 s^-1` (vs k-based Menter automatic `omega_P > 1000 s^-1`).
- **Multi-wall corner (`BFS cell 0`):** `step_wall` (`omega_P = 92.79`) and `downstream_bottom_wall` (`omega_P = 661.81`) produce area-weighted mean `530.50` vs area-weighted RMS `582.15`.
- **Newly discovered latent bug (`DEF-SST-WDIST-01`):** `SstWallDistance.ts:75` footprint heuristic collapses **NACA 0012 wake cell 221** (`x = 1.0107, y = 0`) to `6.28e-6 m` (**1,707×** smaller than true Euclidean `0.01072 m` — `170,645.6%` error!) and **BFS cell 72** to `0.00159 m` (**3.33×** smaller than `0.00529 m`). `Fvm3DNavierStokesSolver.ts:673` avoids this bug by using raw Euclidean distance, while first-layer parity is `0.000%` (BFS) and `0.836%` max (NACA 0012).

---

## P3 — Authoritative 5-Metric Residual Taxonomy

1. **Unrelaxed PDE residual:** $r_{\text{PDE}} = \|b_u - A_u\phi\|_2 / \|b_u\|_2$ *(authoritative for discrete PDE equilibrium)*.
2. **Relaxed linear residual:** $r_{\text{lin,impl}} = \|b_{\text{impl}} - A_{\text{impl}}\phi^*\|_2 / \|b_{\text{impl}}\|_2$ *(inner solver step accuracy only)*.
3. **Field-update residual:** $r_{\Delta\phi} = \|\phi^{n+1}-\phi^n\|_\infty / \max(\overline{\phi^{n+1}},\epsilon)$ *(movement rate only; proven `< 0.05` while `r_PDE > 0.25` at `alpha = 0.05`)*.
4. **Boundary-condition residual:** $r_{\text{BC}} = \max_{i \in \mathcal{W}} |\phi_i^{n+1}-\omega_{P,i}| / \max(|\omega_{P,i}|,\epsilon)$.
5. **Outer turbulence convergence gate:** requires ALL of `r_PDE_k`, `r_PDE_omega`, `r_BC_omega`, inner solver `converged`, and `r_delta_phi`.

---

## P5 — Correction Authorization Matrix (NO Patches Applied)

| Defect ID | Pri | Protected File & Lines | Minimal Proposed Patch | Risk |
| --- | --- | --- | --- | --- |
| `DEF-SST-RELAX-01` | P0 | `Fvm3DNavierStokesSolver.ts:1145-1168` | Set explicit `beta_k = 1.0`, `beta_om = 1.0` when implicit Patankar relaxation is active; preserves exact Dirichlet `omega_P`. | Low-Med |
| `DEF-SST-RES-02` | P0 | `Fvm3DNavierStokesSolver.ts:1058-1073,1230-1243,2171-2230` | Compute & log `r_PDE`, `r_BC` alongside `r_lin_impl`, populate `iterationHistory`, enforce inner-solve & `r_BC` in gate. | Medium |
| `DEF-SST-WALL-01` | P1 | `SstKomegaModel.ts:590-601`, `UnifiedWallShear.ts:282-309` | Continuous Menter automatic wall treatment using $u_\tau^* = \max(u_{\tau,\text{vel}}, \beta^{*1/4}\sqrt{k})$ and $\sqrt{\omega_{\text{vis}}^2 + \omega_{\log}^2}$. | High (physics) |
| `DEF-SST-WDIST-01` | P1 | `SstWallDistance.ts:64-79` | Restrict normal-plane projection to owned wall faces (`ownerCellId === cell.id`) or exact point-to-polygon distance. | Low |
| `DEF-SST-NAN-01` | P1 | `Fvm3DNavierStokesSolver.ts:1152-1153,1185` | Fail closed on `!Number.isFinite(rawK/rawOmega)` or `!reEvaluated.validity` before `Math.max`. | Low |
| `DEF-SST-CONST-01` | P2 | `ScalarTransportDiscretizer.ts:633` | Replace hardcoded `0.075` with `SstKomegaConstants.beta1`. | Minimal |

---

## P6 — Verification & SHA-256 Integrity

- `npx vitest run src/engine/validation/__tests__/Phase4CfdCorrectionBlueprint005.test.ts` — exit `0` (**7/7 PASS**)
- `npx tsc --noEmit` — exit `0` (**0 errors**)
- `compile_applet` + `lint_applet` — exit `0` (**Succeeded**)
- `sha256sum` — exit `0` (**13/13 baseline protected files byte-identical + `SstWallDistance.ts` hashed**)

### SHA-256 Manifest
- `5b08b51d2865446b64e4cde8ae7d289d86180976891e40c901ab93b9b5521b16` — `src/engine/certification/HardAcceptanceGate350.ts`
- `24830c5a471d5fa3cc6408cf34797349c98ba3ec0ea5f6378ad0043509e44ca7` — `src/engine/certification/Gate350RealNodeBindings.ts`
- `8fc76b74124e36b88729773f0eae716fc03881ab179ecf185e8a35d7c1b99c05` — `src/engine/certification/Gate350P0CriticalBindings.ts`
- `3c10ba76ded5ce910db303fb93817c51d2b23801a6cc58bed9f51ffdf62153da` — `src/engine/certification/Gate350P1RealBindings.ts`
- `3644a6b9de3472b2ca6f95ce969613a38753c2d49bb63a8c4a2cb5e1a86f4c71` — `src/engine/release/ProductionArtifactValidator.ts`
- `81e65913447bee052d6fe42692c8b858b1241b5309fec1f155537fa9603f5ad0` — `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts`
- `39c1335643cab7b605057e4a02cc118671a7bf66127fe1d51a4e226d962103b4` — `src/engine/cfd3d/solvers/thermal/EnergyEquationSolver.ts`
- `53bb203bf6a9bcd8e941ed19a8aa54cf9c3a523ca18cddd54be792986a42b88c` — `src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts`
- `9edba75888312edb81fc136878f4a6400e927ecaabdbadc0d3103ddf97a98747` — `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts`
- `381d5199bd19e3555a0e0e014ed8cff2cb84ca75f26762ee293ca743f72824a4` — `src/engine/cfd3d/solvers/rans/SstKomegaConstants.ts`
- `f1d382e79a65e814f52b03be33a985690c77feb6773b1af493608808d69f0e89` — `src/engine/cfd3d/solvers/rans/UnifiedWallShear.ts`
- `8b15ec65675011f7199e5d53331bc62f875b5c021a9c3cfeb1edefd94d551a89` — `src/engine/cfd3d/solvers/rans/SstWallDistance.ts`
- `5e0843b44a08243632defdc66de8ff690186fd801400e4bb516acc740038035b` — `src/engine/cfd3d/benchmarks/BackwardFacingStepBenchmark.ts`
- `fe3ea878bf315fdd455feb13a7e49c7649642aae5c54f317631b3ed3b2de3fb3` — `src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts`
- `382a3a85663c10bb1b7bd5765218fa1a92ec790e185ef65256864009d04fa9d3` — `src/engine/validation/__tests__/Phase4CfdCorrectionBlueprint005.test.ts`
