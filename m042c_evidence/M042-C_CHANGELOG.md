# SECP CFD — M042-C Changelog

- **Mission:** `M042-C` — Transition Model Forensic Remediation & Engineering Closure
- **Baseline:** Sealed M042 forensic state (`M042_SHA256_MANIFEST.json`: 34/34 verified, `bad=0`, `manifestSha256=f9b69d92c8a376d3c677c5fa77241c09d84c8ba8c0abbd26d4534cb967acd60c`)
- **Verdict:** `M042_COMPLETION_VERIFIED_NUMERICAL_REMEDIATION_PARTIAL`
- **Scope:** Controlled numerical/mathematical remediation of defects F1 and F2 only. No new turbulence models, no M043 created, no qualification gates or frozen invariants modified.

## Authorized Production Source Modifications (2 Files)

### 1. `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` (Defect F1 — Double Under-Relaxation)
- **Lines:** 2865–2868
- **Before (M042):** `const alphaGamma = 0.7; const alphaReThetaT = 0.7;` applied explicitly after `ScalarTransportDiscretizer.assembleWithDiagnostics` had already applied Patankar implicit relaxation `relaxation: 0.7` (inside `GammaReThetatModel.ts:441,456`), producing an effective step factor of `0.7 × 0.7 = 0.49` (inconsistent with `k`/`omega` which use explicit `alpha = 1.0`).
- **After (M042-C):** `const alphaGamma = 1.0; const alphaReThetaT = 1.0;` — single Patankar implicit relaxation `0.7` matching `SST_K_OMEGA` convention.
- **Post-M042-C SHA-256:** `ecf2b3dba5a7e4b5c79cd1bc1d0c321818a8c77e255a3a6c35bece2bb2fe1f76`

### 2. `src/engine/cfd3d/solvers/rans/GammaReThetatCorrelations.ts` (Defect F2 — Spurious 4.5× `delta` Inflation)
- **Lines:** 137–140 (`computeFThetaT`)
- **Before (M042):** Already computed dimensional Langtry–Menter (2009) Eq. (10) `delta = 375*Omega*mu*Re_theta_t*y/(rho*U^2)` [m], then spuriously multiplied by `(0.09/0.15)*7.5 = 4.5` (`y / (4.5 * delta)`), shrinking `(y/delta)^4` by `4.5^4 = 410.06×`.
- **After (M042-C):** `const yOverDelta = clamp(y / Math.max(delta, 1e-12), 0.0, 20.0);` — exact dimensional Eq. (10).
- **Post-M042-C SHA-256:** `94cdabd8bf01883de13b1a2a9c8964f778d8b304c798011689183bbe985aebf9`

## Unmodified Items Documented
- **Defect F3 (`computeFLambda` at `GammaReThetatCorrelations.ts:32`):** Dead/unreachable helper confirmed via repository grep; `evaluateLocalTransition` invokes `computeReThetaTEq(tuPercent, lambdaTheta, c)` directly using live `tu`. Left unmodified to minimize blast radius.
- **Five protected frozen files (unchanged, verified SHA-256 match vs `M042_M41_06_SUPERSESSION_RECORD.json`):**
  1. `src/engine/cfd3d/qualification/ProductionQualificationGate.ts`
  2. `src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts`
  3. `src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts`
  4. `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts`
  5. `src/engine/cfd3d/solvers/rans/SstKomegaConstants.ts`
- **Historical evidence & tests (preserved verbatim):** `M040_SHA256_MANIFEST.json`, `M041_SHA256_MANIFEST.json`, `M042_SHA256_MANIFEST.json`, `M042_FORENSIC_VERIFICATION_REPORT.md`, `M042_M41_06_SUPERSESSION_RECORD.json`, `Phase4Mission041UncertaintyQuantification.test.ts` (`M41-06`), `Phase4Mission042TransitionModel.test.ts`, and all `m042_evidence/*`.

## New M042-C Files Added
- `src/engine/validation/__tests__/Phase4Mission042CRemediation.test.ts` (`M42C-01`..`M42C-05`)
- `scripts/cfd/m042c_run_verification.ts`
- `m042c_evidence/M042-C_BASELINE_MANIFEST.json`
- `m042c_evidence/cases/*.json` (9 post-patch case snapshots)
- `m042c_evidence/M042-C_CHANGELOG.md`, `M042-C_EQUATION_AUDIT.md`, `M042-C_AOA10_ROOT_CAUSE_REPORT.md`, `M042-C_NX60_DRAG_AUDIT.md`, `M042-C_MESH_CONVERGENCE_REPORT.md`, `M042-C_REGRESSION_REPORT.md`, `M042-C_SHA256_MANIFEST.json`

## Frozen Governance Invariants (Unchanged)
- `productionCapable = false`
- `physicalQualification = 'NOT_PROVEN'`
- `thermalQualification = 'UNPROVEN'`
- `defaultConvectionScheme = 'FIRST_ORDER_UPWIND'`
- `defaultTurbulenceModel = 'SST_K_OMEGA'`
- `OGRID_DEFAULT_LIMITS` unchanged
