# SECP CFD — M042-D Relaxation Path Proof & Equation Reference Audit

- **Mission:** `M042-D` — Post-Remediation Convergence & Physical Consistency Verification
- **Source Code Changes:** **ZERO** (no edits to solver equations, constants, discretization, qualification gates, or historical tests).

## 1. End-to-End F1 Under-Relaxation Path Proof
The M042-C review correctly requested direct proof that setting `alphaGamma = 1.0` and `alphaReThetaT = 1.0` did **not** remove necessary under-relaxation from the `γ–Reθt` transport equations.

| Stage | `SST_K_OMEGA` (`k`, `ω`) | `GAMMA_RETHETA_SST` (`γ`, `Reθt`) | Relaxation Factor Applied |
|---|---|---|---|
| Model assembly config | `SstKomegaModel.ts:603` (`k`), `:636` (`ω`) | `GammaReThetatModel.ts:441` (`γ`), `:456` (`Reθt`) | `k=0.7`, `ω=0.5`, **`γ=0.7`, `Reθt=0.7`** |
| Implicit Patankar embedding | `ScalarTransportDiscretizer.ts:979–984` | `ScalarTransportDiscretizer.ts:979–984` | $(a_P/\alpha)\phi_P^* + \sum a_N\phi_N = b + ((1-\alpha)/\alpha)a_P\phi_P^{old}$ |
| Linear-system selection | `systems[0]`, `systems[1]` (relaxed) | `GammaReThetatModel.ts:464–470` (`systems[2]`, `systems[3]`) | `unrelaxedSystems[*]` used only for PDE residuals |
| Explicit post-solve blend | `Fvm3DNavierStokesSolver.ts:2716–2718` (`alpha_k = 1.0`, `alpha_om = 1.0`) | `Fvm3DNavierStokesSolver.ts:2865–2868` (`alphaGamma = 1.0`, `alphaReThetaT = 1.0`) | **`1.0` (no double relaxation)** |
| **Effective single-step factor** | `k=0.7`, `ω=0.5` | **`γ=0.7`, `Reθt=0.7`** (was `0.7×0.7=0.49`) | **Exact match to SST convention** |

**Conclusion:** Setting `alphaGamma = 1.0` and `alphaReThetaT = 1.0` did **not** remove relaxation; Patankar implicit relaxation `α = 0.7` remains active inside every assembled linear system via `ScalarTransportDiscretizer.ts:979–984`. All 11 extended M042-D runs (up to `400` iterations, including `AoA = 10.12°` and `y+ ≤ 1`) remained finite and bounded with zero `INVALID_SYSTEM`/`BREAKDOWN` events.

## 2. F2 Reference Proof (`computeFThetaT`)
- **Primary Reference:** Langtry, R. B., & Menter, F. R. (2009), *"Correlation-Based Transition Modeling for Unstructured Parallelized Computational Fluid Dynamics Codes"*, *AIAA Journal*, Vol. 47, No. 12, pp. 2894–2906, **Eqs. (9)–(10)**.
- **Exact Formulation:**
  $$\delta_{BL} = \frac{15}{2}\,\theta_{BL} = 7.5\,\frac{\mu\,Re_{\theta t}}{\rho\,U}, \qquad \delta = \frac{50\,\Omega\,y}{U}\,\delta_{BL} = \frac{375\,\Omega\,\mu\,Re_{\theta t}\,y}{\rho\,U^2}\;\;[\text{m}]$$
  $$F_{\theta t} = \min\!\left(\max\!\left(F_{wake}\,e^{-(y/\delta)^4},\; 1 - \left(\frac{\gamma - 1/c_{e2}}{1 - 1/c_{e2}}\right)^2\right),\; 1.0\right).$$
- **Code Implementation (`GammaReThetatCorrelations.ts:138–145`):**
  `delta = (375.0 * Math.max(vorticity, 0.0) * safeMu * rT * y) / (safeRho * safeU2);`
  `yOverDelta = clamp(y / Math.max(delta, 1e-12), 0.0, 20.0);`
- **Status:** Verified dimensionally (`[s⁻¹][Pa·s][m] / ([kg/m³][m²/s²]) = [m]`) and numerically to `1e-12` against analytical Eq. (9)–(10) in `Phase4Mission042CRemediation.test.ts` (`M42C-02`).

## 3. F3 (`computeFLambda`) Status
- Remains documented as inactive dead code (zero callers in production or scripts) and intentionally untouched.
