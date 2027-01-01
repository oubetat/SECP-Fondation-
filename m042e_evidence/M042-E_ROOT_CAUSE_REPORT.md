# M042-E — Root-Cause Investigation Report

- **Mission:** SECP CFD — M042-E (Controlled Transition Model Corrective Remediation)
- **Date:** 2027-01-01
- **Status / Verdict:** `M042E_NUMERICAL_REMEDIATION_PARTIAL`
- **Modified Production Files:** `src/engine/cfd3d/solvers/rans/GammaReThetatModel.ts` ONLY (zero edits to `SstKomegaModel.ts`, `SstKomegaConstants.ts`, `AirfoilMeshGenerator.ts`, `ScalarTransportDiscretizer.ts`, `ProductionQualificationGate.ts`, or `Fvm3DNavierStokesSolver.ts`).

---

## 1. Executive Summary

M042-E investigated two critical issues exposed in M042-D:
1. Near-wall `y+ < 1` (`h1 = 5e-6`): apparent collapse of wall-adjacent `mut/mu -> 0` and drag dropping to `CD = 0.00434` (`-46.3%` below Ladson `0.00808`).
2. `AoA = 10.12°`: persistent flow instability, large force oscillations, and invalid GCI across all M042-D configurations.

Our forensic source audit and matched numerical experiments proved:

1. **The `y+ < 1` "`0.00434` collapse" was NOT a viscous collapse or over-laminarization bug.**
   - Wall-adjacent `mut/mu ≈ 0` at `j = 0` (`y+ ≈ 0.47`) is exact viscous-sublayer behavior (`y+ < 1`), identically exhibited by the `SST_K_OMEGA` control (`e_aoa0_sst_auto_h5e6`: `j=0 mut/mu = 0.000`, boundary-layer peak `mut/mu = 86.2` at `x/c = 0.50`, domain peak `220.3`).
   - `CD = 0.00433–0.00434` at `iter = 250` was an **unconverged transient lag**: `CD(100)=0.00361 -> CD(200)=0.00257 -> CD(250)=0.00433 -> CD(300)=0.00561 -> CD(400)=0.00567` (`tail = 0.98 cts`).
   - The true anomaly in the M042-D `h1` sweep was the **+34.5-count upward jump at `h1 = 5e-5` (`CD = 0.00912`, spurious early tripping at `x/c ≈ 0.08–0.14`)**, NOT the `0.0052–0.0057` free-transition branch!

2. **Two concrete mathematical defects in `GammaReThetatModel.ts` were identified and repaired:**
   - **Defect E1 (`GammaReThetatModel.ts` `evaluate`):** `f1Mod = Math.max(baseF1, f3)` overwrote `diagnostics.F1` without updating `omegaProduction` ($\alpha(F_1)$), `omegaDissipation` ($\beta(F_1)$), `crossDiffusion` ($2(1-F_1)\dots$), `meanF1`, or `meanCD`. At `AoA = 10.12°`, **825 / 2255 cells (36.6%)** had `|F1_mod - baseF1| > 0.05`, coupling $\beta_1$ destruction with $\alpha_2$ production and spurious non-zero cross-diffusion inside the laminar/transitional boundary layer. Fixing E1 & E2 eliminated the `h1 = 5e-5` spurious early transition (`CD: 0.00912 -> 0.00605`, shifting `firstCfRise` from `0.079` to `0.406`, matching the `h2e5/h1e5/h5e6` transitional branch).
   - **Defect E2 (`GammaReThetatModel.ts` line 448):** $\widetilde{Re}_{\theta t}$ diffusion used `mu + sigmaThetaT * mu_t` instead of Langtry–Menter (2009) Eq. (2) $\sigma_{\theta t}(\mu + \mu_t)$ with $\sigma_{\theta t} = 2.0$, underestimating molecular diffusion in laminar/near-wall regions by `2.0x`.

3. **The `-30%` to `-36%` offset from Ladson (`0.00808`) at `AoA = 0°` is physical, not numerical.**
   - Ladson (NASA TM-4074) tripped the NACA 0012 boundary layer with Carborundum grit near the leading edge (producing nearly fully turbulent flow, matching `SST_K_OMEGA` `CD = 0.00847`).
   - Free-transition $\gamma$–$Re_{\theta t}$ at `Tu = 0.052%` transitions naturally near `x/c ≈ 0.35–0.50`, yielding lower skin-friction drag (`CD ≈ 0.0052–0.0061`).

4. **`AoA = 10.12°` instability root cause is isolated to transition-stall coupling under steep adverse pressure gradient (NOT solved by E1+E2 alone).**
   - `SST_K_OMEGA` stays completely attached (`revU = null`, `forceStabilityPassed = true`, `CL = 1.1298, CD = 0.03396`) at both `h5e5` and `h5e6`.
   - `GAMMA_RETHETA_SST` keeps the suction peak (`x/c = 0.006..0.028`, `Cp = -3.85`) nearly laminar ($\gamma \approx 0.02$, `lambdaTheta = 0`), causing `uTang -> 0` near `x/c = 0.028` before $\gamma_{\text{sep}}$ trips around `x/c = 0.049`, seeding a large transient separation bubble (`revU = [0.14–0.24, 0.89–0.95]`) and slow oscillatory shear-layer recovery (`tailCts = 40–82 cts` at 300 iters, confirmed across `h5e5`, `h5e6`, and `nx=60`).

---

## 2. Causality Matrix

| Symptom Observed in M042-D | Proven Root Cause | Status |
|---|---|---|
| Wall-adjacent `mut/mu = 0` at `h1 = 5e-6` (`y+ < 1`) | Normal viscous-sublayer physics (`y+ ≈ 0.47`); `SST_K_OMEGA` control also gives `j=0 mut/mu = 0.000` with `mutDomMax = 220.3` | **PROVEN NON-BUG** |
| `CD = 0.00434` at `h1 = 5e-6`, 250 iters | Unconverged iterative transient lag (`CD` climbs smoothly to `0.00567` pre-patch / `0.00518` post-patch at 400 iters) | **PROVEN ITERATIVE LAG** |
| `h1 = 5e-5` jump to `CD = 0.00912` (`x_tr ≈ 0.08–0.14`) | **Defects E1 + E2** in `GammaReThetatModel.ts` causing inconsistent $\omega$ source/CD and $0.5\times$ molecular diffusion of $\widetilde{Re}_{\theta t}$ | **REMEDIATED (`0.00912 -> 0.00605`)** |
| `CD ≈ 0.0052–0.0061` vs Ladson `0.00808` | Free transition at `Tu = 0.052%` vs grit-tripped Ladson wind-tunnel data | **PHYSICAL DIFFERENCE (DO NOT TUNE)** |
| `AoA = 10.12°` stall & `40–82 cts` oscillation | Steep suction-peak APG (`Cp = -3.85`) without $\lambda_\theta$ pressure-gradient onset + slow steady SIMPLE separation-bubble recovery (persists even at `nx=60`) | **OPEN (Honest Partial Remediation)** |
