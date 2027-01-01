# SECP CFD — M042-C Equation & Discretization Audit (F1, F2, F3)

## Summary Matrix

| ID | Location | Classification | Status | Verification Test |
|---|---|---|---|---|
| F1 | `Fvm3DNavierStokesSolver.ts:2865–2868` & `GammaReThetatModel.ts:441,456` | Numerical defect: double under-relaxation (`0.7 × 0.7 = 0.49`) | **FIXED** (`alphaGamma = 1.0`, `alphaReThetaT = 1.0`) | `M42C-01` PASS |
| F2 | `GammaReThetatCorrelations.ts:137–140` (`computeFThetaT`) | Mathematical defect: spurious `4.5×` inflation of `delta` | **FIXED** (`y / max(delta, 1e-12)`) | `M42C-02` PASS |
| F3 | `GammaReThetatCorrelations.ts:32–42` (`computeFLambda`) | Inactive dead code (hardcodes `Tu = 1.0`) | **DOCUMENTED / UNMODIFIED** (zero callers) | `M42C-03` PASS |

---

## F1 — Double Under-Relaxation on `γ` and `Reθt`
- **Mechanism:** `GammaReThetatModel.ts` (lines 441, 456) passes `relaxation: 0.7` to `ScalarTransportDiscretizer.assembleWithDiagnostics`, which embeds Patankar implicit relaxation:
  $$\frac{a_P}{\alpha}\,\phi_P^* = \sum a_{nb}\phi_{nb} + b + \frac{1-\alpha}{\alpha} a_P \phi_P^{old}, \quad \alpha = 0.7.$$
  Pre-patch `Fvm3DNavierStokesSolver.ts` then applied a second explicit blend:
  $$\phi_P^{new} = \alpha_{exp}\,\phi_P^* + (1-\alpha_{exp})\,\phi_P^{old}, \quad \alpha_{exp} = 0.7.$$
  For a decoupled diagonal balance this reduced the effective step to `0.7 × 0.7 = 0.49`, while `k` and `ω` used explicit `1.0` (single implicit Patankar step).
- **Fix:** Set `alphaGamma = 1.0` and `alphaReThetaT = 1.0` at lines 2867–2868 so the single implicit Patankar relaxation (`0.7`) governs both equations.
- **Verification (`M42C-01`):** Diagonal balance check in `ScalarTransportDiscretizer.assembleWithDiagnostics` with `rho=1.0`, `u=0`, `gamma=0`, `relaxation=0.7` confirms exact `effAlpha = 0.7` (to `1e-10`), plus source guard asserting `alphaGamma = 1.0` and `alphaReThetaT = 1.0`.

## F2 — Spurious `4.5×` Length-Scale Factor in `computeFThetaT`
- **Langtry–Menter (2009) Eqs. (9)–(10):**
  $$\delta = \frac{50\,\Omega\,y}{U} \cdot \delta_{BL}, \qquad \delta_{BL} = \frac{15}{2}\theta_{BL} = 7.5\,\frac{\mu\,Re_{\theta t}}{\rho\,U}$$
  $$\implies \delta = \frac{375\,\Omega\,\mu\,Re_{\theta t}\,y}{\rho\,U^2}\;\;[\text{m}]$$
  $$F_{\theta t} = \min\!\left(\max\!\left(F_{wake}\,e^{-(y/\delta)^4},\; 1 - \left(\frac{\gamma - 1/c_{e2}}{1 - 1/c_{e2}}\right)^2\right),\; 1.0\right).$$
- **Pre-patch defect:** `delta` already contained `375` (`50 × 7.5`), yet the denominator applied an extra `(0.09/0.15) × 7.5 = 4.5` multiplier (`y / (4.5 * delta)`), shrinking `(y/δ)^4` by `4.5^4 = 410.06×`.
- **Fix:** Removed the spurious `4.5×` factor: `yOverDelta = clamp(y / Math.max(delta, 1e-12), 0.0, 20.0)`.
- **Verification (`M42C-02`):** Evaluated at `γ = 1.0` (so `term2 = 0`, isolating `term1`) across two test states including `y/δ ≈ 1`, confirming exact match to Eq. (9)–(10) within `1e-12` and `> 0.1` separation from the defective `4.5×` formula.

## F3 — Inactive Dead Code `computeFLambda`
- **Finding:** `computeFLambda` (`GammaReThetatCorrelations.ts:32`) hardcodes `Math.exp(-Math.pow(1.0 / 1.5, 1.5))` instead of using live `Tu`.
- **Reachability audit:** Repository-wide grep shows zero call sites outside its own definition. Active `evaluateLocalTransition` (line 202) calls `computeReThetaTEq(tuPercent, params.lambdaTheta ?? 0.0, c)` directly using live `tu` (`Math.exp(-Math.pow(tu / 1.5, 1.5))` and `Math.exp(-tu / 0.5)`).
- **Decision:** Left unmodified in M042-C (inactive-code debt).
- **Verification (`M42C-03`):** Confirms `computeReThetaTEq` responds directly to live `Tu` (`0.1%` vs `3.0%`).

## Patankar Source Linearization Check
- `evaluateLocalTransition` (`GammaReThetatCorrelations.ts:221–235`) places strictly positive explicit production/redistribution terms in `pGammaExplicit`/`pThetaTExplicit` and strictly non-positive diagonal terms in `sLinGamma`/`sLinThetaT` (`<= 0`), preserving diagonal dominance.
- `M42C-04` verifies bit-for-bit determinism of default `SST_K_OMEGA` and confirms zero transition fields are emitted when `SST_K_OMEGA` is selected.
