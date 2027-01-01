# M042-F — Pressure-Gradient Equation Audit (Langtry–Menter 2009)

Every empirical correlation and pressure-gradient relation in `src/engine/cfd3d/solvers/rans/GammaReThetatCorrelations.ts` and `GammaReThetatModel.ts` was audited equation-by-equation against Langtry & Menter (2009), *AIAA Journal* 47(12):2894–2906.

---

## 1. Equation-by-Equation Audit Matrix

| Eq. / Symbol | Langtry & Menter (2009) Reference | Pre-Patch Implementation | Audit Status | Post-Patch Code Path |
|---|---|---|---|---|
| $Tu$ (Eq. 14a) | $Tu = \max\!\left(100\frac{\sqrt{2k/3}}{U},\, 0.027\right)$ | `computeLocalTuPercent`: `clamp(100 * sqrt((2/3)*k) / max(U, 1e-6), 0.027, 20.0)` | **MATCHES** | Unchanged |
| $\frac{dU}{ds}$ (Eq. 14) | $\frac{dU}{ds} = \frac{1}{U^2}\sum_{i,j=1}^3 u_i u_j \frac{\partial u_j}{\partial x_i}$ | **MISSING** in `GammaReThetatModel.evaluate()` | **DEFECT FOUND & FIXED** | `computeStreamwiseVelocityGradient(gradU, uVec)` in `GammaReThetatCorrelations.ts` |
| $\lambda_\theta$ (Eq. 11) | $\lambda_\theta = \mathrm{clamp}\!\left(\frac{\rho \theta_t^2}{\mu}\frac{dU}{ds},\, -0.1,\, 0.1\right)$, $\theta_t = \frac{Re_{\theta t,eq}\mu}{\rho U}$ | **HARDCODED `0.0`** via omitted `lambdaTheta` argument in `GammaReThetatModel.evaluate():264` | **DEFECT FOUND & FIXED** | `solvePressureGradientLambdaTheta(...)` damped fixed-point solver (max 24 iters, tol `1e-6`) |
| $F(\lambda_\theta)$ ($\lambda_\theta \le 0$, Eq. 13a) | $1 - (-12.986\lambda_\theta - 123.66\lambda_\theta^2 - 405.689\lambda_\theta^3) e^{-(Tu/1.5)^{1.5}}$ | Exact in `computeReThetaTEq()` (`GammaReThetatCorrelations.ts:57–61`) | **MATCHES** | Used live via `evaluateLocalTransition({ lambdaTheta })` |
| $F(\lambda_\theta)$ ($\lambda_\theta > 0$, Eq. 13b) | $1 + 0.275(1 - e^{-35\lambda_\theta}) e^{-Tu/0.5}$ | Exact in `computeReThetaTEq()` (`GammaReThetatCorrelations.ts:62–64`) | **MATCHES** | Used live via `evaluateLocalTransition({ lambdaTheta })` |
| $Re_{\theta t,eq}(Tu,\lambda_\theta)$ (Eq. 12) | $(1173.51 - 589.428\,Tu + 0.2196/Tu^2)F(\lambda_\theta)$ ($Tu\le 1.3$); $331.5(Tu - 0.5658)^{-0.671}F(\lambda_\theta)$ ($Tu > 1.3$) | Exact in `computeReThetaTEq()` (`GammaReThetatCorrelations.ts:67–72`) | **MATCHES** | Clamped `[20, 2500]` |
| $Re_{\theta c}(Re_{\theta t})$ (Eq. 16) | Polynomial for $Re_{\theta t} \le 1870$, linear branch $r - (593.11 + 0.482(r - 1870))$ for $r > 1870$ | Exact in `computeReThetaC()` (`lines 79–90`) | **MATCHES** | Unchanged |
| $F_{\text{length}}(Re_{\theta t})$ (Eq. 15) | 4-piecewise polynomial (`<400`, `<596`, `<1200`, `0.3188`) | Exact in `computeFLength()` (`lines 96–111`) | **MATCHES** | Unchanged |
| $F_{\theta t}$ & $\delta$ (Eq. 9–10) | $\delta = 375\Omega\mu \widetilde{Re}_{\theta t} y / (\rho U^2)$ (`M042-C` Fix F2) | Exact in `computeFThetaT()` (`lines 117–146`) | **MATCHES** | Unchanged |
| $P_{\theta t}$ time scale $\tau$ (Eq. 8) | $t = 500\mu / (\rho U^2)$, $P_{\theta t} = c_{\theta t}\frac{\rho}{t}(Re_{\theta t,eq} - \widetilde{Re}_{\theta t})(1 - F_{\theta t})$ | Exact in `evaluateLocalTransition()` (`lines 232–235`) | **MATCHES** | Unchanged |
| Dead helper `computeFLambda()` (`line 32`) | Unused export hardcoding `1.0/1.5` instead of `Tu/1.5` | Never imported/called anywhere in `/src`; audited in M042-C (`F3`) | **ISOLATED DEAD CODE** | Left untouched to preserve M042-C F3 audit scope |

---

## 2. Verification of Fixed-Point Solver & Gradient Tensor Indexing

1. **Velocity Gradient Indexing Verified in `Fvm3DNavierStokesSolver.ts:2419–2422`:**
   - `gU[0] = [du/dx, du/dy, du/dz]`, `gU[1] = [dv/dx, dv/dy, dv/dz]`, `gU[2] = [dw/dx, dw/dy, dw/dz]`, i.e. `g[j][i] = du_j/dx_i`.
   - `computeStreamwiseVelocityGradient` computes $(u_i u_j g_{ji}) / |\mathbf{u}|^2$, verified on oblique 45° vectors in `M42F-02`.
2. **Gradient Source Consistency (`GammaReThetatModel.ts:212–214, 254`):**
   - `GammaReThetatModel.evaluate()` now resolves `const g = gradUMean?.[i] ?? gradUState?.[i];` matching `SstKomegaModel.evaluate()`, eliminating silent zero gradients when callers supply `meanFlow.gradients.grad_U` only (`M42F-01`).
3. **Convergence of $\lambda_\theta$ Fixed-Point Loop:**
   - Damped fixed-point update ($\lambda_{n+1} = 0.5\lambda_n + 0.5\,\mathrm{clamp}(\frac{\theta_t^2}{\nu}\frac{dU}{ds}, -0.1, 0.1)$, max 24 iterations, `tol = 1e-6`) converges monotonically to machine tolerance (`|err| < 1e-6` even when saturating at `+-0.1`) and emits `diagnostics.lambdaTheta`.
