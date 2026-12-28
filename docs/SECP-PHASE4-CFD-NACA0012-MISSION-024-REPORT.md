# SECP-PHASE4-CFD — Mission M024 Report
**Strict Production Closure & Root-Cause Remediation (`NACA0012 / SST_K_OMEGA / AoA=10° / Re=6,000,000`)**

## Verdict

**`PRODUCTION_CLOSURE_FAIL`**

Mode: `FAIL_CLOSED` — No cosmetic closure, no weakened historical assertions, no false pass.

While Mission M024 implemented and independently verified real source-level numerical remediations (strict outer-loop convergence enforcement, per-face wall compatibility ledger, opt-in SST log-layer wall production consistency, and opt-in consistent momentum wall gradients), **AoA=10° Re=6,000,000 remains neither strictly steady-converged nor physically validated** against Ladson (1988) NASA TM-4074 (`CD = 0.0119`, band `[0.0117, 0.0121]`).

---

## Frozen Qualification Invariants (Preserved Unchanged)

- `productionCapable = false`
- `physicalQualification = "NOT_PROVEN"`
- `thermalQualification = "UNPROVEN"`
- `defaultConvectionScheme = "FIRST_ORDER_UPWIND"`
- `defaultWallTreatment = "LOG_LAW_WALL_FUNCTIONS"`
- `defaultSolver = "steady SIMPLE"` (`pseudoTransient` disabled by default)
- All new M024 remediation flags default to `false` (opt-in), preserving exact M022/M023 regression locks (`104` iterations, `Cd = 0.010692011370744249`).

---

## Source Remediations Implemented

1. **`src/engine/cfd3d/Fvm3DTypes.ts`**
   - Added opt-in `SolverConfig3D` flags: `strictSteadyConvergence`, `sstWallProductionConsistency`, `consistentMomentumWallGradients`, `turbulenceOuterTol`.
   - Added 8-state `SteadyConvergenceStatus3D`, `SteadyConvergenceAudit3D`, `WallFaceCompatibilityLedgerEntry3D`, and `WallFaceCompatibilityLedger3D`, plus additive fields on `ConvergenceAudit3D`.
2. **`src/engine/cfd3d/solvers/rans/UnifiedWallShear.ts`**
   - Exported `buildWallFaceCompatibilityLedger` and `evaluateWallFaceCompatibilityLedger` reporting per-face `y+`, regime counts, `incompatibleFaceIds`, and `worstFaces` sorted descending by `y+`.
3. **`src/engine/cfd3d/solvers/rans/SstKomegaModel.ts`**
   - Added opt-in `wallProductionConsistency` on `assembleTransportEquations` / `assembleTransportEquationsDetailed`, blending `Pk_wall = (tau_w * u_tau) / (kappa * dWall)` weighted by `wLog` (`AUTOMATIC_ALL_YPLUS`: `y+^4 / (y+^4 + 11.225^4)`, `LOG_LAW_WALL_FUNCTIONS`: step at `11.225`) bounded by `10 * betaStar * rho * k * omegaP`.
4. **`src/engine/cfd3d/Fvm3DNavierStokesSolver.ts`**
   - Added fail-closed `CFD_INVALID_TURBULENCE_TOL` validation (`(0, 0.1]`).
   - Added `buildMomentumWallGradientBoundaryValues` (using `getWallFaceVelocityForGradient`) applied at momentum gradient and `getCellMomentumBudget` sites when `consistentMomentumWallGradients === true`.
   - Enforced strict outer-loop gate when `strictSteadyConvergence === true`: `cmStabilityPassed`, `nutFieldUpdate < turbOuterTol`, zero nut/velocity/pressure clipping, non-growing residual trend, and live `wallTreatmentEvidence.compatible === true`.
   - Added additive `wallFaceCompatibilityLedger`, `steadyConvergenceAudit`, and 8-state `steadyConvergenceStatus` classification across all runs (monotonically decreasing tails `<= 0.05` with zero clipping and converged `nutUpdate` classify as `MAX_ITERATIONS_REACHED`).

---

## Measured Numerical Results

| Case | Iter | Status | CL | CD | cdP | cdV | kRes | omRes | nutUpd | nutMax/mu | Incomp | y+ max | Cp RMSE (TM-100526*) | TE Cp | Rev Upper |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline `36×32 h1=0.002` FOU (`AoA=10°`) | 195 | `CONVERGED` (legacy non-strict) | 0.20190 | 0.02314 | — | — | 0.0478 | 0.0117 | 0.1597 | 1356.3 | 9/37 | 447.33 | — | — | — |
| Baseline `36×32 h1=0.002` LUW (`AoA=10°`) | 150 | `MAX_ITERATIONS_REACHED` | 0.23600 | 0.02671 | — | — | — | — | 0.1909 | 7158.7 | 8/37 | 508.58 | — | — | — |
| `40×36` strict+rem (`AoA=0°`) | 215 | **`CONVERGED`** | -3.02e-7 | 0.01086 | 0.00426 | 0.00660 | 2.18e-5 | 1.04e-5 | 1.90e-4 | 277.0 | 0/41 | 171.17 | 0.0394 | -0.2181 | — |
| `40×36` strict base (`AoA=0°`) | 220 | `MAX_ITERATIONS_REACHED` | -1.58e-7 | 0.01070 | 0.00426 | 0.00643 | 1.21e-3 | 2.01e-4 | 1.18e-4 | 272.1 | 0/41 | 170.97 | 0.0395 | -0.2183 | — |
| `36×32` FOU strict+rem (`AoA=10°`, `momTol=1.5e-2`) | 240 | `WALL_TREATMENT_INCOMPATIBLE` | 0.96395 | 0.15925 | 0.15577 | 0.00348 | 0.0572 | 0.0414 | 0.0526 | 2232.6 | 3/37 | 371.72 | — | — | — |
| `36×32` LUW+PT(1.0) strict+rem (`AoA=10°`) | 120 | `WALL_TREATMENT_INCOMPATIBLE` | 1.04273 | 0.09407 | 0.09094 | 0.00313 | 1.8648 | 0.4735 | 0.6276 | 1110.0 | 2/37 | 420.62 | — | — | — |
| `36×32` TVD+PT(1.0) strict+rem (`AoA=10°`) | 120 | `WALL_TREATMENT_INCOMPATIBLE` | 1.05084 | 0.11823 | 0.11493 | 0.00330 | 1.9028 | 0.3819 | 0.7682 | 1204.4 | 2/37 | 406.44 | — | — | — |
| `40×34 h1=0.0008` FOU strict+rem (`AoA=10°`) | 150 | `TURBULENCE_INSTABILITY` | 1.02254 | 0.11115 | 0.10674 | 0.00441 | 0.3405 | 0.0861 | 0.4696 | 318.5 | 0 | 202.65 | 0.2952 | -0.7852 | — |
| `40×34 h1=0.0008` LUW strict+rem (`AoA=10°`) | 150 | `TURBULENCE_INSTABILITY` | 1.05500 | 0.06134 | 0.05728 | 0.00406 | 0.8656 | 0.3105 | 1.0317 | 1174.0 | 0 | 257.89 | 0.2162 | -0.9543 | — |
| `40×34 h1=0.0008` TVD strict+rem (`AoA=10°`) | 150 | `TURBULENCE_INSTABILITY` | 1.08943 | 0.07094 | 0.06683 | 0.00411 | 1.1072 | 0.2202 | 1.4958 | 1098.2 | 0 | 256.91 | 0.2326 | -0.9835 | — |
| `52×40 h1=0.0007` LUW base (`AoA=10°`) | 180 | `TURBULENCE_INSTABILITY` | 1.04924 | 0.05977 | 0.05598 | 0.00380 | 2.2253 | 0.2856 | 1.2152 | 1072.2 | 0 | 232.75 | 0.2400 | -0.9777 | 6 (`min uTan=-0.2567`) |
| `52×40 h1=0.0007` LUW rem (`AoA=10°`) | 180 | `TURBULENCE_INSTABILITY` | 1.04786 | 0.05866 | 0.05462 | 0.00404 | 0.8861 | 0.3068 | 1.1073 | 1128.5 | 0 | 231.71 | 0.2463 | -0.9795 | 4 (`min uTan=-0.0804`) |
| `72×44 h1=0.0007` LUW rem warm110+120 (`AoA=10°`) | 230 | `NUMERICAL_DIVERGENCE` | 1.05432 | 0.06712 | 0.06355 | 0.00357 | 1.3216 | 0.2813 | 0.9510 | 1825.6 | 0/73 | 237.50 | 0.2884 | -1.0309 | 10 (`min uTan=-0.2884`) |

*\*Caveat: `NASA_TMR_LADSON_TM100526` is at `M=0.3`, `AR=1.333`, free transition. Authoritative NASA TM-4074 (`M=0.15`) surface `Cp(x/c)` tap table and pointwise polar remain `INPUT_MISSING`.*

### `52×40` Ablation Impact (Opt-In Remediations)
- `kRes`: `2.2253 → 0.8861` (-60.2%)
- Reversed upper-surface wall faces: `6 → 4` (`min uTan`: `-0.2567 → -0.0804`)
- Leading-edge suction peak `Cp`: `-4.6641 → -4.7352` (at `x/c = 0.0024`)
- Viscous drag `cdV`: `0.00380 → 0.00404`, pressure drag `cdP`: `0.05598 → 0.05462`
- Yet aft shear-layer oscillation and `CD = 0.05866` (vs Ladson `0.0119`) remain unresolved.

### `72×44` Fine-Mesh Wake Trajectory (Warm-Started from iter 110)
- Effective iter `130`: `cl=0.9705, cd=0.1332, kRes=0.4798, nutMax/mu=311.9`
- Effective iter `190`: `cl=1.0473, cd=0.0574, kRes=0.8995, nutMax/mu=307.7`
- Effective iter `210`: `cl=1.0459, cd=0.0554, kRes=1.3684, nutMax/mu=652.8`
- Effective iter `230`: `cl=1.0543, cd=0.0671, kRes=1.3216, nutMax/mu=1825.6` at `(x=0.9926, y=0.0617, z=0.1)` — zero nut clipping (`nutClippedCells=0`), trailing-edge `Cp = -1.0309` vs experimental `+0.087`.

---

## Remaining Blockers

1. **B1 (CRITICAL) — Aft boundary-layer separation & pressure drag at `AoA=10°`:** Compatible `y+ <= 300` meshes (`40×34`, `52×40`, `72×44`) produce `CD = 0.05866–0.11115` vs Ladson `0.0119` (`4.9×–9.3×` high) with collapsed TE pressure recovery (`Cp ≈ -0.785` to `-1.031`).
2. **B2 (CRITICAL) — Unresolved SST oscillation at `AoA=10°`:** `kRes = 0.341–1.903`, `omRes = 0.086–0.474`, `nutUpdate = 0.470–1.496` (vs `tol = 2e-4`), and late wake `nutMax/mu` surge (`1825.6` on `72×44`).
3. **B3 (HIGH) — Legacy `36×32 h1=0.002` mesh incompatible at LE:** `2–3/37` wall faces exceed `y+ = 300` (`[312.56, 420.62]`); strict mode correctly rejects it as `WALL_TREATMENT_INCOMPATIBLE`.
4. **B4 (HIGH) — Reference tap provenance:** NASA TM-4074 `M=0.15` surface `Cp(x/c)` tap table and pointwise polar remain `INPUT_MISSING`.
5. **B5 (MEDIUM) — `72×44` mesh acceptance flag:** `MESH_QUALITY_OR_ACCEPTANCE_INVALID` triggers `NUMERICAL_DIVERGENCE` classification under strict mode alongside unresolved turbulence/momentum residuals.

---

## Test Verification

- `npx vitest run src/engine/validation/__tests__/Phase4Mission024ProductionClosure.test.ts`: **7/7 PASS** (`124.30s`)
- `npx vitest run src/engine/validation/__tests__/Phase4Mission023PseudoTransientClosure.test.ts`: **3/3 PASS** (`232.22s`, exact M022/M023 baseline lock confirmed: `104` iters, `Cd = 0.010692011370744249`).

---

## SHA-256 Manifest

| File | Status | SHA-256 | Baseline SHA-256 |
| --- | --- | --- | --- |
| `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` | MODIFIED | `eb678bec5a4de7329e2e3e6ae7d4c0d8a11fa2fed62ad2169e2f3a7c2e790811` | `30e4a173531a4ec9723d1cf96cf39ab89d6688b3a37999f6d5acc6a53adbb976` |
| `src/engine/cfd3d/Fvm3DTypes.ts` | MODIFIED | `d420948e0e9b3989f1c5ccdbc850861e6b72bd8850a150b23ad5bf6699e22211` | `a3eeb8dfc89fe076314c2196cbe01b61230379dd0e444550748ee5a13fff43d2` |
| `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts` | MODIFIED | `3b83a7922400ec014e55b88830b1a68fe04817bdcf601c5aeca1ab34ea0d9bea` | `f313b68e4a7af74b0f3dda80f6e892c74eb6250f251d2d8d3f176f1a821f0b30` |
| `src/engine/cfd3d/solvers/rans/UnifiedWallShear.ts` | MODIFIED | `66f05786e53443651e9e13ddafd6f53f433dbff87ec1ee350e1330ee4f1eb6b1` | `0f1e2f6ec22130483202b9e1d9e26b1c8f300c62548953f7170b74b691c9b90a` |
| `src/engine/validation/__tests__/Phase4Mission024ProductionClosure.test.ts` | CREATED | `451473f8ee5690a2f202c36d237c7351bb50b602593333780bd2dc25e37d2176` | — |
| `src/engine/cfd3d/solvers/rans/SstKomegaConstants.ts` | UNCHANGED | `381d5199bd19e3555a0e0e014ed8cff2cb84ca75f26762ee293ca743f72824a4` | `381d5199bd19e3555a0e0e014ed8cff2cb84ca75f26762ee293ca743f72824a4` |
| `src/engine/cfd3d/solvers/rans/SstWallDistance.ts` | UNCHANGED | `71ffa2c9e0d6cb4f1da840f37a289792613debb3dfddb6c7bf36db4839d64127` | `71ffa2c9e0d6cb4f1da840f37a289792613debb3dfddb6c7bf36db4839d64127` |
| `src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts` | UNCHANGED | `4ce5e57ecca9ed2dd361eb92f9cd442093e6ab469854f81dcd81209e00ebcbf9` | `4ce5e57ecca9ed2dd361eb92f9cd442093e6ab469854f81dcd81209e00ebcbf9` |
| `src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts` | UNCHANGED | `f06374949b97062ac58d66162037a64945cf1e0c41842ede2c167971fd742b32` | `f06374949b97062ac58d66162037a64945cf1e0c41842ede2c167971fd742b32` |
| `src/engine/benchmark/cfd/NasaTmrCpReferenceData.ts` | UNCHANGED | `a006a68e72dd8d4e5f2f6f400737846c1ba462463d8e650c7c07048caa96a021` | `a006a68e72dd8d4e5f2f6f400737846c1ba462463d8e650c7c07048caa96a021` |
| `docs/SECP-PHASE4-CFD-NACA0012-MISSION-022-RESULTS.json` | UNCHANGED | `14144e31f1262b1defdd199c9d0e4f1bbc854d796a321443975c29d6cc3d7a51` | `14144e31f1262b1defdd199c9d0e4f1bbc854d796a321443975c29d6cc3d7a51` |
| `docs/SECP-PHASE4-CFD-NACA0012-MISSION-022-REPORT.md` | UNCHANGED | `9b938704a9e6963c28a22e5e9226a716a04b0f6875aa48278cf1c393c7111754` | `9b938704a9e6963c28a22e5e9226a716a04b0f6875aa48278cf1c393c7111754` |
| `docs/SECP-PHASE4-CFD-NACA0012-MISSION-023-RESULTS.json` | UNCHANGED | `41a286fd45072a6bc52a370d29e9956faa1a6a32989f0105907911cc60fec7d5` | `41a286fd45072a6bc52a370d29e9956faa1a6a32989f0105907911cc60fec7d5` |
| `docs/SECP-PHASE4-CFD-NACA0012-MISSION-023-REPORT.md` | UNCHANGED | `9c0dd161ecf7dd9c6ed1c9c802be1afd8e85343524f7556479619cb647f5f3f2` | `9c0dd161ecf7dd9c6ed1c9c802be1afd8e85343524f7556479619cb647f5f3f2` |
