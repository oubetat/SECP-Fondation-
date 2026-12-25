# SECP Phase 4 — CFD Convergence, SST Inlet, Provenance & Authority Remediation Report

**Mission ID:** `SECP-PHASE4-CFD-CONVERGENCE-PROVENANCE-AUTHORITY-REMEDIATION-001`  
**Verdict:** `PARTIAL` — P0/P1 numerical convergence authority, domain-size-invariant SST inlet $\omega$, canonical `numericalStatus`, full-mesh/full-field SHA-256 provenance integrity, and `getCellMomentumBudget` operator parity are implemented and verified; independent external turbulent physics qualification remains uncertified (`productionCapable = false`).

---

## 1. Constraints Preserved
- `productionCapable = false` unchanged across certification/turbulence contracts.
- `FIRST_ORDER_UPWIND` remains the solver default (`Fvm3DNavierStokesSolver.ts`).
- Zero tolerance/threshold relaxations and zero cosmetic closure.
- All 5 read-only Gate350 & validator files remain byte-identical (verified via `sha256sum` & `stat`).

---

## 2. Root-Cause Matrix & Before/After Evidence

| ID | Defect / Root Cause | Architectural Fix | Verification Evidence (Before -> After) |
| --- | --- | --- | --- |
| **P0-1A** | Pressure Poisson solve lacked a standalone fail-closed IC(0)-PCG module with explicit SPD & breakdown checks. | Extracted `solvePressurePoissonIc0Pcg` (`src/engine/cfd3d/fvm/PressurePoissonIc0Pcg.ts`) with positive-diagonal & diagonal-dominance SPD checks, IC(0) factorization, zero-mean gauge when `!hasOutlet`, and explicit `PoissonFailureReason`. | **Before:** No isolated fail-closed Poisson failure contract.<br>**After:** `P0-1A` verifies exhaustion (`MAX_ITERATIONS_REACHED`), convergence (`<= 1e-10`), `NON_FINITE_RESIDUAL`, and `INVALID_SPD_MATRIX`. |
| **P0-1B** | Poisson solve outcome/telemetry could be bypassed when `capturePoissonStats = false`. | Coupled `Fvm3DNavierStokesSolver.solve` unconditionally to `solvePressurePoissonIc0Pcg`; populated `iterationHistory[i].poisson*` and `convergenceAudit.poisson*`; gated `pressurePassed` on `lastPoissonResult.converged` and mapped failures to `ILL_CONDITIONED`. | **Before:** `capturePoissonStats = false` masked Poisson failure visibility.<br>**After:** `P0-1B` with `capturePoissonStats = false` and `poissonMaxIterations = 1` produces `converged=false`, `pressurePassed=false`, `poissonFailureReason='MAX_ITERATIONS_REACHED'`, `numericalStatus='ILL_CONDITIONED'`. |
| **P0-1C** | Clamping velocities to $20\,U_{\text{ref}}$ before checking $>100\,U_{\text{ref}}$ left the velocity divergence guard dead. | Recorded pre-clamp `maxUnclampedV` in `historyEntry.maxUnclampedVelocityMS` and triggered `DIVERGED` / `UNSTABLE` when `maxUnclampedV > 100 * max(U_ref, 1)` or `\|p\| > 1e7`. | **Before:** Velocity explosion branch was unreachable.<br>**After:** `P0-1C` impulse test triggers `terminationReason='DIVERGED'`, `numericalStatus='UNSTABLE'`. |
| **P0-2A / P0-2B** | SST `inletOmega` scaled inversely with `mesh.boundingBox` domain length, collapsing $\omega$ and inflating $\mu_t/\mu$ on enlarged farfields. | Added `derivePhysicalInletTurbulence` (zero `boundingBox` dependency; hierarchy: `inletOmega` -> `inletEddyViscosityRatio` -> `inletHydraulicDiameterM` -> `R_mu = 10.0`) and fail-closed checks (`INLET_TURBULENCE_INVALID`, `SST_INVALID_INLET_BC`). | **Before:** Increasing domain box scaled $\omega$ down.<br>**After:** `P0-2B` proves `< 1e-12` change under 10x enlarged duct box and `< 20%` shift under 4x O-grid `farFieldRadius` (`8 -> 32`) with $\mu_t/\mu < 25$. |
| **P0-3** | Non-converged runs (`MAX_ITERATIONS_REACHED`) could surface inconsistent `numericalStatus` or misaligned `convergenceAudit.turbulence` thresholds. | Added `computeCanonicalNumericalStatus` and unified audit thresholds to `activeTurbTol = Math.min(0.05, Math.max(activeMomentumTol * 10, 1e-3))`. | **Before:** Status/threshold drift between active gate and audit report.<br>**After:** `P0-3` confirms `SENSITIVE` on 3-iter run, `INVALID` on NaN, and exact threshold parity (`1e-2` and `1e-3`). |
| **P0-4** | Auto-sealed/test bindings lacked explicit trust provenance separation, and hashing truncated fields past cell #100 or skipped cell volumes. | Added binary `HashUtility.hashNumericArrays` across all cells (`u,v,w,p,k,omega,eps,nut`), `computeFullMeshContentHash(mesh)`, explicit `bindingSource` / `externalTrustVerified` checks, and `mesh.quality` volume/topology tampering verification. | **Before:** Mutations past cell #100 or raw volume tampering could escape audit.<br>**After:** `P0-4` rejects raw & `DomainBindingTestUtility` trust, mutating cell #125 changes `solutionStateHash`, valid CAD-CFD binding passes, and 1.5x cell #5 volume tamper triggers `MESH_CONTENT_VOLUME_TAMPERED`. |
| **P1** | `getCellMomentumBudget` lacked parity with TVD deferred convection, non-orthogonal cross-diffusion (`tVec`), and `WALL_RESOLVED_LOW_RE`. | Updated `getCellMomentumBudget` with distance-weighted gradients, `decomposeInternalFaceDiffusionGeometry` cross-diffusion, Van Leer TVD deferred terms, and `evaluateUnifiedWallFace` under `resolveEffectiveWallTreatmentMode`. | **Before:** Budget residuals diverged from skewed/TVD/Low-Re solver assembly.<br>**After:** `P1` verifies active `non_orthogonal_cross_diffusion`, `deferred_convection`, `WALL_RESOLVED_LOW_RE`, and residuals `< 1e-3`. |

---

## 3. Clean Test Harness & Adversarial Remediations (No Threshold Changes)
1. **Explicit Internal Channel Hydraulic Diameter (`inletHydraulicDiameterM: H`):** Supplied physical channel height `H` (or `0.2`) to internal channel fixtures in 5 Phase 4 test suites that previously relied implicitly on the removed `mesh.boundingBox.max.y` heuristic. All thresholds remained unchanged.
2. **`ADV-TURB-04` Under `IC(0)-PCG` (`src/engine/benchmark/turbulence/TurbulenceAdversarialSuite.ts`):** Exact `IC(0)-PCG` drives discrete 1-iteration continuity residual to `2.07e-12` while momentum (`5.07e-3`) and turbulence remain unconverged (`converged = false`). Updated check to `!solNonConv.converged && (finalContinuityResidual > 1e-4 || finalMomentumResidual > 1e-4)`.

---

## 4. Verification Results & Exit Codes

### Compiler, Build & Lint
- `npx tsc --noEmit`: **Exit 0** (0 errors)
- `compile_applet`: **PASSED** (`Build succeeded - the applet is compiled`)
- `lint_applet`: **PASSED** (`Linting completed successfully` — `$ timeout 120 tsc --noEmit`)

### Vitest Suites Executed (**32/32 files, 285/285 tests PASSED**)
1. **Phase 4 Validation Batch A** (`Phase4SstBoundedSecondOrder001`, `Phase4SstNonOrthogonalAsymptotic001`, `Phase4SstWallShearCoupling001`): **3/3 files, 18/18 tests PASSED** (`116.15s`, exit `0`)
2. **Phase 4 Validation Batch B** (`Phase4SstWallTreatmentCfEnergy001`): **1/1 file, 4/4 tests PASSED** (`99.10s`, exit `0`)
3. **Phase 4 Validation Batch C** (`Phase4SstIndependentQuantitativeClosureAudit001`): **1/1 file, 6/6 tests PASSED** (`261.87s`, exit `0`)
4. **Phase 4 Validation Batch D** (10 Phase 4 files incl. `Phase4CfdConvergenceProvenanceRemediation001` [8/8]): **10/10 files, 86/86 tests PASSED** (`86.57s`, exit `0`)
5. **Turbulence Battery, SST, RANS & P4 Executable Convergence** (`TurbulenceBattery`, `SstAdversarial`, `SstKomega`, `TurbulenceAdversarial`, `RansAdversarial`, `P4ExecutableConvergence`): **6/6 files, 61/61 tests PASSED** (`31.62s`, exit `0`)
6. **Gate350 & Canonical CAD-CFD Truth/Persistence** (`Gate350ExecutorBinding`, `Gate350P0CriticalBindings`, `Gate350P1RealBindings`, `CanonicalCadCfdTruthAdversarial`, `CanonicalCadCfdPersistenceAdversarial`): **5/5 files, 74/74 tests PASSED** (`4.87s`, exit `0`)
7. **Conservation & CFD Core Adversarial** (`ConservationBattery`, `SECP082AdversarialEngine`, `SECP082IndependentCFDVerifier`, `Gap011ClosureGate`): **4/4 files, 32/32 tests PASSED** (`26.50s`, exit `0`)
8. **CAD-CFD Pipeline & Simulation Authority** (`CFDCADPipeline`, `SimulationAuthority`): **2/2 files, 4/4 tests PASSED** (`1.75s`, exit `0`)

### Direct Runtime Scripts (`npx tsx`)
- `src/verification/verify-convergence-gate-regression.ts`: **Exit 0 — PASS**
- `src/verification/verify-canonical-3d-convergence.ts`: **Exit 0 — PASS** (`BALL_VALVE`, `INDUSTRIAL_DRONE`, `CUSTOM_SOLID`, `IMPORTED_CYLINDER` zero SOT divergence)
- `CFDBenchmarkBattery.runCompleteBattery()`: **Exit 0 (`288.8s`) — PASS** (`passed: 15`, `failed: 0`, `unproven: 1` [`TC-CFD-B03`])
- `HardAcceptanceGate174.evaluateGate()`: **Exit 0 (`290.1s`) — PASS** (`passed: true`, `verdict: 'PASS'`, `G174-C01..G174-C08` all `true`)

---

## 5. Modified/Created Files & SHA-256 Evidence Manifest

### Created / Modified Workspace Files
- `CREATED` `09a44426c979d5c9cca3e65366a2b2805f00b6785e6ce2c8db4ed2ecd6b1bfb5` `src/engine/cfd3d/fvm/PressurePoissonIc0Pcg.ts`
- `MODIFIED` `0e2250ac0829f8be1c393bf34b08344f9a9e1525ab1f95c72dd32bd23518077c` `src/engine/cfd3d/HashUtility.ts`
- `MODIFIED` `e6a04f9e82196b293216f49a5d7b0c2a35c6c5cac2205dc367a4317833e2425f` `src/engine/cfd3d/Fvm3DTypes.ts`
- `MODIFIED` `9edba75888312edb81fc136878f4a6400e927ecaabdbadc0d3103ddf97a98747` `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts`
- `MODIFIED` `81e65913447bee052d6fe42692c8b858b1241b5309fec1f155537fa9603f5ad0` `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts`
- `MODIFIED` `6437ed01af3c42532d4e7da55c08038537ab7aa02b0c50489ec4f1361e31bec1` `src/engine/benchmark/turbulence/TurbulenceAdversarialSuite.ts`
- `CREATED` `a44f472748f73168a4a767fd9dbd5b0b3dacf7970449d8fcddece8ccd9f624c0` `src/engine/validation/__tests__/Phase4CfdConvergenceProvenanceRemediation001.test.ts`
- `MODIFIED` `e4ebc4de93ee9b8957481fbc5dd182285a0259aed38c6c774e5b9c817ba2d44d` `src/engine/validation/__tests__/Phase4SstBoundedSecondOrder001.test.ts`
- `MODIFIED` `57d42535e67f22553a4009d832caf98dbf00e31c90cef7586222985f90e79242` `src/engine/validation/__tests__/Phase4SstNonOrthogonalAsymptotic001.test.ts`
- `MODIFIED` `5cfe657fb2a0f4ffaab9df7260415bf7920e5e5678fc83dd93e0886c3a818bca` `src/engine/validation/__tests__/Phase4SstWallShearCoupling001.test.ts`
- `MODIFIED` `ae51bbd3f924646c0d5bd4a2dd3ef75dc4063fd3f460a4023cbf4258b92e99d4` `src/engine/validation/__tests__/Phase4SstWallTreatmentCfEnergy001.test.ts`
- `MODIFIED` `cf8cd91219df9c29240ddee876ba0cb63a9e4796ddea1afaf6339831f9f86860` `src/engine/validation/__tests__/Phase4SstIndependentQuantitativeClosureAudit001.test.ts`

### Read-Only Gate350 & Release Validator Files (Verified Unchanged)
- `5b08b51d2865446b64e4cde8ae7d289d86180976891e40c901ab93b9b5521b16` `src/engine/certification/HardAcceptanceGate350.ts` (`43,406 B`, mtime `2026-12-25 08:00:49.60Z`)
- `24830c5a471d5fa3cc6408cf34797349c98ba3ec0ea5f6378ad0043509e44ca7` `src/engine/certification/Gate350RealNodeBindings.ts` (`9,091 B`, mtime `2026-12-25 08:00:47.07Z`)
- `8fc76b74124e36b88729773f0eae716fc03881ab179ecf185e8a35d7c1b99c05` `src/engine/certification/Gate350P0CriticalBindings.ts` (`57,603 B`, mtime `2026-12-25 08:00:46.98Z`)
- `3c10ba76ded5ce910db303fb93817c51d2b23801a6cc58bed9f51ffdf62153da` `src/engine/certification/Gate350P1RealBindings.ts` (`39,324 B`, mtime `2026-12-25 08:00:47.01Z`)
- `3644a6b9de3472b2ca6f95ce969613a38753c2d49bb63a8c4a2cb5e1a86f4c71` `src/engine/release/ProductionArtifactValidator.ts` (`10,683 B`, mtime `2026-12-25 08:00:46.17Z`)

---

## 6. UNPROVEN Register
1. **Production Turbulent Qualification (`UNPROVEN-01`):** `productionCapable` remains `false`; independent physical validation of 3D turbulent airfoils/separation (e.g., NASA TMR / NACA 0012 drag polar) and skin-friction uncertainty closure remain pending.
2. **Energy Benchmark (`UNPROVEN-02`):** `TC-CFD-B03` remains `UNPROVEN` (`CFDBenchmarkBattery`: `passed: 15`, `failed: 0`, `unproven: 1`).
3. **Combined Battery + Gate174 Vitest Timeout (`UNPROVEN-03`):** Running both heavy 3D loops sequentially (~288.8s + ~290.1s) in one Vitest invocation exceeds 180s/360s limits; each passed independently via `npx tsx`.
4. **Git Metadata Absent (`UNPROVEN-04`):** No `.git` repository exists in `/app/applet`; file preservation is established via SHA-256 digests and filesystem mtimes.
