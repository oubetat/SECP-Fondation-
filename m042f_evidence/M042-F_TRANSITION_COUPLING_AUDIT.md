# M042-F — Transition & SST Coupling Audit

Audit of all coupling paths between $\gamma$, $\widetilde{Re}_{\theta t}$, $k$, $\omega$, and $\mu_t$ in `GammaReThetatModel.ts`, `GammaReThetatCorrelations.ts`, and `Fvm3DNavierStokesSolver.ts` against Langtry & Menter (2009) Eq. (1)–(21).

---

## 1. Audited Coupling Mechanisms

| Coupling Term | Langtry–Menter (2009) Formula | Implementation Location | Verification Result |
|---|---|---|---|
| Effective intermittency $\gamma_{\text{eff}}$ | $\gamma_{\text{eff}} = \max(\gamma, \gamma_{\text{sep}})$, $\gamma_{\text{sep}} = \min\!\left(s_1\max(0, \frac{Re_v}{3.235 Re_{\theta c}} - 1)F_{\text{reattach}}, 2\right)F_{\theta t}$ | `GammaReThetatCorrelations.ts:216–219` | **EXACT MATCH** (`s1=2.0`, `sepDiv=3.235`, `gammaEffMax=2.0`) |
| $k$-production modification $\tilde{P}_k$ | $\tilde{P}_k = \gamma_{\text{eff}} P_{k,\text{SST}}$ | `GammaReThetatModel.ts:331` (`loc.gammaEff * baseEval.production[i]`) | **EXACT MATCH** (`M42F-03`) |
| $k$-dissipation modification $\tilde{D}_k$ | $\tilde{D}_k = \min(\max(\gamma_{\text{eff}}, 0.1), 1.0) D_{k,\text{SST}}$ | `GammaReThetatModel.ts:330–334` (`kSourceEffective = prodMod + (1 - dFactor)*baseEval.dissipation`, keeping full implicit SST diagonal while yielding exact net $\tilde{P}_k - \tilde{D}_k$) | **EXACT MATCH** (`M42F-03`) |
| $F_1$ transition blending | $F_3 = e^{-(R_y/120)^8}$, $F_{1,\text{mod}} = \max(F_{1,\text{orig}}, F_3)$ | `GammaReThetatCorrelations.ts:214`, `GammaReThetatModel.ts:297–299` | **EXACT MATCH** |
| $\omega$ $\alpha/\beta/\text{CD}$ consistency | $\alpha(F_{1,\text{mod}})$, $\beta(F_{1,\text{mod}})$, $2(1 - F_{1,\text{mod}})\rho\sigma_{\omega 2}\frac{\nabla k\cdot\nabla\omega}{\omega}$ | `GammaReThetatModel.ts:300–322` (`M042-E` Fix E1) | **EXACT MATCH** (`M42E-01`) |
| $\gamma$ diffusion coefficient | $\Gamma_\gamma = \mu + \mu_t/\sigma_f$, $\sigma_f = 1.0$ | `GammaReThetatModel.ts:496` | **EXACT MATCH** |
| $\widetilde{Re}_{\theta t}$ diffusion coefficient | $\Gamma_{\theta t} = \sigma_{\theta t}(\mu + \mu_t)$, $\sigma_{\theta t} = 2.0$ | `GammaReThetatModel.ts:512` (`M042-E` Fix E2) | **EXACT MATCH** (`M42E-02`) |
| Patankar linearization ($P_\gamma - E_\gamma$) | $P_\gamma = F_{\text{length}}c_{a1}\rho S\sqrt{\gamma F_{\text{onset}}}(1 - c_{e1}\gamma)$, $E_\gamma = c_{a2}\rho\Omega F_{\text{turb}}\gamma(c_{e2}\gamma - 1)$ | `GammaReThetatCorrelations.ts:225–228` | **EXACT MATCH** (positive RHS / negative linear diagonal) |
| Solver outer relaxation ($\gamma, \widetilde{Re}_{\theta t}$) | Single implicit Patankar relaxation (`0.7` in `ScalarTransportDiscretizer`), explicit step `alpha=1.0` | `Fvm3DNavierStokesSolver.ts:2867–2888` (`M042-C` Fix F1) | **EXACT MATCH** (`M42C-01`) |
| Eddy viscosity $\mu_t$ & `SST_K_OMEGA` isolation | $\mu_t = \rho k / \max(\omega, S F_2/a_1)$ evaluated in isolated `SstKomegaModel` helper; `SST_K_OMEGA` emits zero transition fields | `GammaReThetatModel.ts:195`, `Fvm3DNavierStokesSolver.ts:2530–2532` | **EXACT MATCH** (`M42-05`, `M42-08`, `M42F-03`) |

---

## 2. Boundary-Layer Eddy Viscosity & Transition Onset Coupling at `AoA = 10.12°`

Inspecting `f_aoa10_grt_auto_h5e6.json` radial profiles clarifies how coupling actually evolves across the suction-side boundary layer:
- At `x/c = 0.0139` (`x_0.02`), `y+ = 0.59` (`j = 0`): `gamma = 0.0201`, `mut/mu = 0.0`, `reV` peaks at `2095` at `j = 17` (`y = 5.5e-4 m`), while `reThetaT` convected from the accelerating nose (`0..0.006`) keeps `fOnset = 0` inside the viscous/buffer sublayer (`j = 0..16`).
- By `x/c = 0.0486` (`x_0.05`), `fOnset` activates (`0.022 -> 0.454` across `j = 5..15`), `gamma` reaches `0.9067`, and `mut/mu` grows to `31.05` at `j = 15` (`k = 0.0238`), while wall-adjacent `j = 0` remains in the viscous sublayer (`y+ = 0.81`, `mut/mu = 0.0013`).
- Between `x/c = 0.2387` and `0.8099`, the decelerated near-wall flow still forms a thin reversed bubble (`uTang` down to `-0.0081`), confirming that coupling equations are consistent and bounded (`gamma in [0.0168, 1.0]`, `gammaEff <= 1.982`), and the remaining `AoA = 10.12°` sensitivity stems from low freestream `Tu = 0.052%` delaying leading-edge onset relative to fully turbulent `SST_K_OMEGA`.
