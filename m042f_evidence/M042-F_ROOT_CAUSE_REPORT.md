# M042-F — Root-Cause Investigation Report

- **Mission:** SECP CFD — M042-F (Pressure-Gradient and Transition Coupling Closure)
- **Date:** 2027-01-01
- **Status / Verdict:** `M042F_PRESSURE_GRADIENT_DEFECT_FIXED_NUMERICAL_CLOSURE_PARTIAL`
- **Modified CFD Production Files:**
  - `src/engine/cfd3d/solvers/rans/GammaReThetatCorrelations.ts`
  - `src/engine/cfd3d/solvers/rans/GammaReThetatModel.ts`
- **Protected Frozen Files Modified:** **0 / 5** (`ProductionQualificationGate.ts`, `ScalarTransportDiscretizer.ts`, `AirfoilMeshGenerator.ts`, `SstKomegaModel.ts`, `SstKomegaConstants.ts` all byte-identical to sealed baseline)
- **Empirical Constant Tuning:** **None** (`GAMMA_RETHETA_CONSTANTS` unchanged)

---

## 1. Executive Summary

M042-F audited every transition and SST-coupling equation against Langtry & Menter (2009), *AIAA Journal* 47(12):2894–2906, and investigated why `GAMMA_RETHETA_SST` exhibits premature separation, reduced lift, elevated drag, and slow oscillatory convergence at `AoA = 10.12°` (`Re = 6e6, Tu = 0.052%`), while `SST_K_OMEGA` converges stably and attached on identical meshes.

1. **Confirmed Mathematical & Implementation Defect (`lambdaTheta` silently omitted):**
   - Although `GammaReThetatConstants.ts` defined `lambdaThetaBound = 0.1` and `GammaReThetatCorrelations.ts` implemented Langtry–Menter Eq. (12)–(13) `computeReThetaTEq(tuPercent, lambdaTheta)` and `evaluateLocalTransition({ lambdaTheta })`, `GammaReThetatModel.evaluate()` **never computed streamwise velocity gradient $dU/ds$ or $\lambda_\theta$**, defaulting `lambdaTheta = 0.0` in 100% of cells.
   - `GammaReThetatModel.evaluate()` also read `state.gradients?.grad_U` without checking `meanFlow?.gradients?.grad_U` (unlike `SstKomegaModel.evaluate()`), and omitted `lambdaTheta` from `diagnostics`.

2. **All Other Transition & Coupling Equations Verified Against Langtry–Menter (2009):**
   - `computeLocalTuPercent`, `computeReThetaTEq` (Eq. 12–13), `computeReThetaC` (Eq. 16), `computeFLength` (Eq. 15), `computeFThetaT` (Eq. 9–10), $F_{\text{onset}}$ (Eq. 5–6), $F_{\text{turb}}$, $F_{\text{reattach}}$, $F_3$ (Eq. 19–20), $\gamma_{\text{sep}}$ (Eq. 21), Patankar source linearizations ($P_\gamma - E_\gamma$, $P_{\theta t}$), effective $k$ coupling ($\tilde{P}_k = \gamma_{\text{eff}} P_k$, $\tilde{D}_k = \max(\gamma_{\text{eff}}, 0.1) D_k$), diffusivities ($\mu + \mu_t/\sigma_f$, $\sigma_{\theta t}(\mu + \mu_t)$), and $F_{1,\text{mod}} = \max(F_{1,\text{orig}}, F_3)$ with consistent $\alpha(F_1)/\beta(F_1)/\text{CD}(F_1)$ (post-M042-E) are mathematically exact.
   - Dead exported helper `computeFLambda()` in `GammaReThetatCorrelations.ts:32` (never called in `/src`, audited as F3 in M042-C) remains unused and isolated.

3. **Controlled Pressure-Gradient Ablation & Post-Patch Quantification (`AoA = 10.12°`):**
   - **Pre-patch baseline (`lambdaTheta = 0`):**
     - `h1 = 5e-5` (300 iters): `CL = 0.78208, CD = 0.09618, revU = [0.17301, 0.89393], fStab = false`
     - `h1 = 5e-6` (300 iters): `CL = 0.83926, CD = 0.06854, revU = [0.23870, 0.89393], fStab = false`
   - **Post-patch LM09 $dU/ds$ + iterative $\lambda_\theta$:**
     - `h1 = 5e-5` (300 iters): `CL = 0.86554 (+0.08346), CD = 0.08502 (-111.6 cts), revU = [0.17301, 0.89393], fStab = false`
     - `h1 = 5e-6` (300 iters): `CL = 0.88825 (+0.04899), CD = 0.06516 (-33.8 cts), revU = [0.23870, 0.80988], rRes: 0.5205 -> 0.3419, fStab = false`
     - `h1 = 5e-6` (500 iters, ablation B): `CL = 0.98922, CD = 0.05147, revU = [0.40639, 0.89393], tailCts = 9.51, fStab = true`
   - **Reference limiting ablation (`lambdaTheta = -0.1` everywhere, `h1 = 5e-6`, 300 iters):**
     - `CL = 1.02929, CD = 0.05039, revU = [0.23870, 0.40639], fStab = false` (bubble shrinks to `[0.24, 0.41]` with clean reattachment, still recovering).

4. **Why `AoA = 10.12°` Still Separates / Recovers Slowly Under Steady SIMPLE Even After Fixing $\lambda_\theta$:**
   - Radial diagnostics at `x/c = 0.0139` (`f_aoa10_grt_auto_h5e6.json`) confirm that around the nose suction peak (`Cp = -3.88` at `x/c = 0.006`), `Tu` decays to the freestream floor (`0.027%`) and upstream favorable acceleration (`x/c < 0.006`, $dU/ds > 0 \implies \lambda_\theta = +0.1$) convects elevated $\widetilde{Re}_{\theta t} \approx 1002\text{–}2288$ into the adverse pressure gradient region.
   - Downstream of `x/c = 0.006`, $dU/ds < 0 \implies \lambda_\theta = -0.10$ halves $Re_{\theta t,eq}$ from `1458.8` to `778.2`, accelerating transition recovery (`CD` drops `111.6 cts` on `h5e5` and `33.8 cts` on `h5e6`, shifting separation aft/recovering faster), yet inside the thin pre-transition nose boundary layer ($Re_v \le 849 < 2.193\,Re_{\theta c}$ at `x/c = 0.014`), natural onset $F_{\text{onset}}$ triggers downstream (`x/c ≈ 0.049`, where $\gamma \to 0.907, \mu_t/\mu \to 31.1$), leaving a transient mid-chord separation bubble (`revU = [0.239, 0.810]` at 300 iters, `[0.406, 0.894]` at 500 iters) that steady SIMPLE relaxes slowly (`500+` iterations) while `SST_K_OMEGA` stays fully attached (`CL = 1.1298, CD = 0.03396, fStab = true`).

---

## 2. Causality & Closure Matrix

| Issue | Proven Cause | Action Taken | Remaining Boundary |
|---|---|---|---|
| Missing pressure-gradient parameter $\lambda_\theta$ in `GAMMA_RETHETA_SST` | `GammaReThetatModel.evaluate()` never computed LM09 Eq. (14) $dU/ds$ or Eq. (11)–(13) $\lambda_\theta$, silently defaulting `lambdaTheta = 0.0` | Implemented `computeStreamwiseVelocityGradient` and `solvePressureGradientLambdaTheta` in `GammaReThetatCorrelations.ts`; wired into `GammaReThetatModel.evaluate()` with `diagnostics.lambdaTheta` and `meanFlow.gradients.grad_U` fallback | **FIXED & VERIFIED** (`M42F-01`, `M42F-02` failed pre-patch, passed post-patch) |
| `AoA = 10.12°` `GAMMA_RETHETA_SST` stall & slow SIMPLE convergence | Combination of omitted $\lambda_\theta$ (fixed) plus genuine steep-APG laminar-separation-bubble physics at `Tu = 0.052%` and steady-SIMPLE relaxation lag (`CL` climbs `0.69 -> 0.89 -> 0.99` over iters `170 -> 300 -> 500`) | Quantified via matched `SST_K_OMEGA` vs `GAMMA_RETHETA_SST` baselines, controlled ablations (`B_LM09`, `C_LAM_NEG01`, `it500`), and post-patch verification | **PARTIAL NUMERICAL CLOSURE** (`AoA = 10.12°` at 300 iters remains `forceStabilityPassed = false`; steady `AoA = 10.12°` physical qualification remains `NOT_PROVEN`) |
