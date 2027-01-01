# M042-E — Equation & Source Change Audit

## 1. Scope of Modifications

- **Only 1 production file modified:** `src/engine/cfd3d/solvers/rans/GammaReThetatModel.ts`
  - Pre-patch SHA-256: `89d4cc0b02ad22d4399b2e9911908b640ea913ba5155440a629fe89254a0bcce`
  - Post-patch SHA-256: `6664d178e5c07fcf536e60e9665596ac624231f56aa5e681dfbadd9e46bb3e32`
- **All 12 other CFD production files:** Byte-identical to `m042e_evidence/M042-E_BASELINE_MANIFEST.json`, including all 5 protected files (`ProductionQualificationGate.ts`, `ScalarTransportDiscretizer.ts`, `AirfoilMeshGenerator.ts`, `SstKomegaModel.ts`, `SstKomegaConstants.ts`).
- **Frozen invariants:** Unchanged (`productionCapable = false`, `physicalQualification = 'NOT_PROVEN'`, `thermalQualification = 'UNPROVEN'`, `defaultConvectionScheme = 'FIRST_ORDER_UPWIND'`, `defaultTurbulenceModel = 'SST_K_OMEGA'`, `OGRID_DEFAULT_LIMITS` unchanged).

---

## 2. Change E1 — `F1_mod` Blending Consistency in $\omega$-Equation Source & Cross-Diffusion

- **Location:** `GammaReThetatModel.ts` `evaluate()` (previously lines 209–306).
- **Reference:** Langtry, R.B. & Menter, F.R. (2009), AIAA Journal 47(12), Eq. (20):
  $$F_{1,\text{mod}} = \max(F_{1,\text{orig}}, F_3), \qquad F_3 = \exp\!\left[-\left(\frac{R_y}{120}\right)^8\right], \qquad R_y = \frac{\rho y \sqrt{k}}{\mu}.$$
- **Pre-Patch Defect:** `this.sstModel.evaluate()` evaluated `omegaProduction` ($\alpha(F_{1,\text{orig}})\dots$), `omegaDissipation` ($\beta(F_{1,\text{orig}})\rho\omega^2$), and `crossDiffusion` ($2(1 - F_{1,\text{orig}})\rho\sigma_{\omega2}\frac{\nabla k\cdot\nabla\omega}{\max(\omega, \omega_{\text{floor}})}$) using $F_{1,\text{orig}}$. `GammaReThetatModel.evaluate()` then overwrote `diagnostics.F1 = f1Mod` without updating those arrays. Downstream `SstKomegaModel.assembleTransportEquationsDetailed()` read `diagnostics.F1` (`f1Mod`) for $\sigma_k, \sigma_\omega, \beta$ while simultaneously using the stale `omegaProduction` ($\alpha(F_{1,\text{orig}})$) and stale `crossDiffusion` ($1 - F_{1,\text{orig}}$).
- **Remediated Equation (exact per-cell rescaling + safe $1-F_1 \to 0$ fallback):**
  $$\alpha_{\text{mod}} = F_{1,\text{mod}}\alpha_1 + (1 - F_{1,\text{mod}})\alpha_2, \qquad P_{\omega,\text{mod}} = \frac{P_{\omega,\text{base}}}{\alpha_{\text{base}}}\,\alpha_{\text{mod}},$$
  $$\beta_{\text{mod}} = F_{1,\text{mod}}\beta_1 + (1 - F_{1,\text{mod}})\beta_2, \qquad D_{\omega,\text{mod}} = \frac{D_{\omega,\text{base}}}{\beta_{\text{base}}}\,\beta_{\text{mod}},$$
  $$CD_{k\omega,\text{mod}} = \begin{cases} CD_{k\omega,\text{base}}\,\dfrac{1 - F_{1,\text{mod}}}{1 - F_{1,\text{orig}}}, & 1 - F_{1,\text{orig}} > 10^{-12}, \\ 2(1 - F_{1,\text{mod}})\rho\sigma_{\omega2}\dfrac{\nabla k\cdot\nabla\omega}{\max(\omega, \omega_{\text{floor}})}, & \text{otherwise.} \end{cases}$$
  Also updates `diagnostics.meanF1` and `diagnostics.meanCD` consistently.
- **Pre-Patch Repro Verification (`M42E-01`):** Failed before patch (`2.1560` vs expected `2.7222`); passes after patch (`2.7222` to `< 1e-6`).

---

## 3. Change E2 — $\widetilde{Re}_{\theta t}$ Molecular Diffusion Coefficient

- **Location:** `GammaReThetatModel.ts` `assembleTransportEquationsDetailed()` (line 448 -> line 484 post-patch).
- **Reference:** Langtry & Menter (2009), AIAA Journal 47(12), Eq. (2):
  $$\frac{\partial(\rho\widetilde{Re}_{\theta t})}{\partial t} + \frac{\partial(\rho U_j\widetilde{Re}_{\theta t})}{\partial x_j} = P_{\theta t} + \frac{\partial}{\partial x_j}\!\left[\sigma_{\theta t}(\mu + \mu_t)\frac{\partial\widetilde{Re}_{\theta t}}{\partial x_j}\right], \qquad \sigma_{\theta t} = 2.0.$$
- **Pre-Patch Defect:** `gamma: state.turbulentViscosity.map((mt) => material.viscosity + this.transConstants.sigmaThetaT * mt)`, omitting $\sigma_{\theta t} = 2.0$ from `material.viscosity` (50% error in laminar/near-wall molecular diffusivity).
- **Remediated Expression:** `this.transConstants.sigmaThetaT * (material.viscosity + mt)`.
- **Pre-Patch Repro Verification (`M42E-02`):** Failed before patch (`-3.7908e-7` off-diagonal diffusion entry vs `-7.5815e-7`); passes after patch to `1e-12` precision.

---

## 4. Audits Left Intentionally Unchanged (Justification)

- **`lambdaTheta` omission (`GammaReThetatModel.ts:246`):** Simplified zero-pressure-gradient correlation (`lambdaTheta = 0`) is documented from M042 baseline; integrating a stable streamwise boundary-layer edge $\lambda_\theta$ scheme requires a dedicated model-development authorization rather than an ad-hoc patch.
- **`ScalarTransportDiscretizer.ts` arithmetic face interpolation (`0.5*(u[c]+u[nb])`):** Protected sealed file; not modified.
- **No model constant tuning:** All constants in `GammaReThetatConstants.ts` and `SstKomegaConstants.ts` remain untouched.
