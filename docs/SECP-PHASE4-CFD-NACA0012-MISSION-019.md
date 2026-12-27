# SECP-PHASE4-CFD — MISSION 019: Focused Numerical Closure Remediation & Evidence-Based Exit Review

**Verdict:** `NUMERICAL_CLOSURE_INCOMPLETE`  
**Closure Review:** Final mission in the SECP-PHASE4-CFD NACA0012 series.  
**Frozen Invariants:** `productionCapable = false` | `physicalQualification = NOT_PROVEN` | `thermalQualification = UNPROVEN` | `defaultConvectionScheme = FIRST_ORDER_UPWIND`

---

## Executive Summary

Mission 019 audited all five open blockers (`A`–`E`) under strict anti-fabrication governance: zero cosmetic patches, zero forced `CONVERGED` flags, zero weakened historical tests, and zero changes to `AuthoritativeReferenceData.ts` (`INPUT_MISSING` preserved for M18-05). Authentic NASA TMR raw pressure datasets (`CP_Ladson.dat` and `CP_Gregory_expdata.dat`) were acquired and quantitatively compared against CFD `Cp(x/c)`, while controlled numerical experiments isolated exact root causes for `AoA=10°` non-convergence, wall `y+` contract failure, invalid GCI prerequisites, and the `WSC-2` regression. Because second-order steady `AoA=10°` closure, compliant `y+` wall resolution, valid three-grid GCI, and `WSC-2` monotonicity remain structurally unresolved without genuine solver/mesh architecture redesign, the strictly truthful verdict is `NUMERICAL_CLOSURE_INCOMPLETE`.

---

## Blocker-by-Blocker Findings

### Blocker A — AoA = 10° Second-Order Non-Convergence (`36x32, h1 = 0.002, c = 1.5, Re = 6e6`)
- **`FIRST_ORDER_UPWIND` (`alphaNut = 0.05`):** Converges at iteration `217` (`forceStabilityPassed = true`, `Cl = 1.019766`, `Cd = 0.117806`) via artificial numerical diffusion; near leading-edge suction side, `nut/mu` remains `0.1–1.6` (near-laminar).
- **`LINEAR_UPWIND` (`alphaNut = 0.3` and `0.05`):** Exits `MAX_ITERATIONS_REACHED`. Forensic inspection identified a concrete defect in `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` (line 2355): cross-stream `BARTH_JESPERSEN` cell-wise limiting on `AR ~ 104` boundary-layer cells generates `336–378 / 2331` (`14–16%`) `extremaOvershootFaces` with deferred weights `alpha in [-38.9, +125.6]`.
- **`BOUNDED_SECOND_ORDER_TVD` (Van Leer):** Eliminates 100% of overshoot faces (`0 / 2331`, `alpha in [0, 0.655]`), yet still enters an unsteady limit cycle across `250–300` iterations even under heavy under-relaxation (`0.25 / 0.08 / 0.05`), frozen `nut`, refined `60x32`, and elevated inlet eddy viscosity (`nut_in/mu = 180`).
- **Laminar Control (`Re = 500`, identical `36x32` O-grid, `LINEAR_UPWIND`):** Converges cleanly in `165` iterations (`momLinf = 8.35e-6`, `forceStabilityPassed = true`).
- **No-Cosmetic-Patch Decision:** Production source was left untouched rather than tuning parameters or patching `BARTH_JESPERSEN` alone, which does not close steady `Re=6e6 AoA=10°` (`TVD` with 0 overshoots also oscillates) while risking regression of `M16–M18` `AoA=0°` baselines.

### Blocker B — Wall-Treatment & `y+` Contract Compatibility
- **`WALL_RESOLVED_LOW_RE` (`y+ <= 5`, `h1 = 1.0e-5..1.5e-5`):** Rejected by `AirfoilMeshGenerator` quality gates across `36x56`, `48x56`, and `72x60` O-grids (`maxNonOrthogonalityDeg = 88.1–89.3° > 70°`, `maxSkewness = 12.78–33.13 > 4`, `maxAR = 13,333–20,000`).
- **`LOG_LAW_WALL_FUNCTIONS` (`30 <= y+ <= 300` all-face strict check):** Fails (`compatible === false`) on every tested O-grid (`h1 = 0.002` and `h1 = 0.0012` at both `AoA=0°` and `AoA=10°`) because leading-edge stagnation (`y+ ~ 0.14..22.5`) and peak suction (`y+ ~ 194..474`) span `12.5x–2270x > 10x`.

### Blocker C — Three-Grid Refinement & GCI (`24x30 -> 36x32 -> 48x42`)
- **Measured `AoA=10° FOU` (`alphaNut=0.05`):** All 3 grids converged (`Cd = 0.141282 -> 0.117806 -> 0.103575`; `Cl ~ 1.02`), extrapolating diagnostically to `Cd_ext = 0.0912` (still `7.7x` experimental `0.0119`).
- **Measured `AoA=0° LUW` (`alphaNut=0.05`):** All 3 grids converged (`Cd = 0.011204 -> 0.009471 -> 0.009244`).
- **GCI Status:** **`INVALID`** — prerequisites fail because `wallTreatmentEvidence.compatible === false` on every grid, `h1 = 0.002` is constant across radial refinements, refinement ratios vary (`1.2565` vs `1.3184`), and second-order `AoA=10°` does not reach steady convergence.

### Blocker D — `WSC-2` Non-Monotonicity Audit
- Reproduced `Phase4SstWallShearCoupling001.test.ts` line 335 failure (`1.6915e-4 !< 2.8157e-6`): `8x4` hits the `minIterations = 30` floor and over-converges `kResidual` (`1.829e-5`), whereas `16x8` (iter `37`) and `40x8` (iter `74`) terminate immediately upon crossing fixed `turbOuterTol = max(10 * momentumTol, 1e-3) = 1e-3` (`kResidual = 7.94e-4 / 8.00e-4`).
- Even at tight `momentumTol = 1e-8`, global coupling differences (`ConservationEnforcementEngine.ts:197` hardcoded `sigmaKWall = 0.85`, lagging `lastProduction` in `Fvm3DNavierStokesSolver.ts:2225`, cell-center outlet `u`) leave an `O(1e-6)` non-monotonic residual floor, >45x below physical `0.01` limits. The historical test was preserved unmodified.

### Blocker E — Authentic NASA TMR `Cp(x/c)` Ingestion & Comparison
- Ingested verbatim raw datasets into `src/engine/benchmark/cfd/NasaTmrCpReferenceData.ts`:
  - `CP_Ladson.dat` (`NASA TM-100526`, SHA-256 `547e0226...`, `Re=6e6, M=0.3`, `AR=1.333` caveat)
  - `CP_Gregory_expdata.dat` (`NASA R&M 3726`, SHA-256 `38d8474b...`, `Re=2.88e6` mismatch, photocopy digitization, upper surface only)
- Preserved `AuthoritativeReferenceData.ts` (`surfaceCpTapTableStatus = 'INPUT_MISSING'`) so `M18-05` stays green.
- **`AoA=0° LUW` vs Ladson:** `RMSE = 0.0410` (upper), `0.0318` (lower).
- **`AoA=10° FOU` vs Ladson:** `RMSE = 0.3812` (upper); suction peak truncated (`-2.694` vs `-3.698`) and upper TE fails to recover (`-0.2165` vs `+0.0870`), directly causing the pressure-drag excess (`Cd = 0.1178` vs `0.0119`).

---

## Independent Verification Summary
- `Phase4Mission019ClosureAndVerification.test.ts`: **5/5 PASSED**
- `Phase4Mission018ControlledValidation.test.ts`: **5/5 PASSED**
- `Phase4Mission017HighAoAAndForceAudit.test.ts`: **5/5 PASSED**
- `Phase4Mission016RepairAndValidation.test.ts`: **17/17 PASSED**
- `Phase4CfdWallTreatmentAndRelaxationPatch006.test.ts`: **9/9 PASSED**
- `Phase4SstWallTreatmentCfEnergy001.test.ts`: **4/4 PASSED**
- `Phase4SstEnergyYPlusBenchmark001.test.ts`: **4/4 PASSED**
- `Phase4SstWallShearCoupling001.test.ts`: **4/5 PASSED, 1 FAILED** (`WSC-2` lines 335–336 reproduced & root-caused)
