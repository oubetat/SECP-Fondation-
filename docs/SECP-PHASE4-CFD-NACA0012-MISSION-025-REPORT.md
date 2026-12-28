# SECP-PHASE4-CFD — MISSION M025 REPORT
## Mesh Acceptance Fail-Closed & Numerical Failure Root-Cause Isolation

**Target:** NACA 0012 — SST `k-ω` — `Re = 6×10⁶` — Primary Case: `AoA = 10°`, `m72` mesh  
**Verdict:** **`M025_PATCH_VERIFIED`** *(NOT Production Qualified)*

---

## 1. Frozen Engineering Invariants (Unchanged)

- `productionCapable = false`
- `physicalQualification = "NOT_PROVEN"`
- `thermalQualification = "UNPROVEN"`
- Default scheme: `FIRST_ORDER_UPWIND`
- Default wall treatment: `LOG_LAW_WALL_FUNCTIONS`
- Default solver mode: steady `SIMPLE`

No speculative SST/physics changes were made, no tolerances were weakened, and `Phase4CfdSstKomegaMathAudit003.test.ts` and M024 tests were left unmodified.

---

## 2. Primary Question Answered: `m72` `ogridReport.accepted`

**`m72` (`72×44`, `3212` cells, `12921` faces, `h1=0.0007`, `R=15`, `growth=1.20`, `leCluster=2.0`, `AoA=10°`) has `ogridReport.accepted === true` (NOT `false`).**

| Metric | Measured Value | Limit | Status |
| --- | ---: | ---: | --- |
| `accepted` | `true` | `true` | PASS |
| `rejectionReasons` | `[]` | `[]` | PASS |
| `maxNonOrthogonalityDeg` | `49.1279°` | `< 70°` | PASS |
| `maxSkewness` | `0.3786` | `< 4` | PASS |
| `growthRateEffective` | `1.2097` | `< 1.3` | PASS |
| `maxCellClosureError` | `9.5009e-17` | `< 1e-9` | PASS |
| `minVolume` | `3.1213e-8` | `> 0` | PASS |
| `invertedCells` / `nonFiniteMetrics` | `0 / 0` | `0 / 0` | PASS |

**Actual trigger for `meshValid = false`:** legacy heuristic `maxAspectRatio > 500` in `Fvm3DMeshGenerator.ts:85–95`. Exactly **`14 / 3212`** leading-edge cells exceed `500` (max **`897.0087`** at cells `35` & `36`, where `skewness = 0.01333` and `nonOrth = 0.552°`), setting `mesh.quality.hasDegenerateCells = true`, `meshQualityStatus = "DEGENERATE"`, and `passed = false`.

---

## 3. Confirmed Solver Defects Fixed in M025

1. **Pre-Iteration Fail-Closed Acceptance Gate (`Fvm3DNavierStokesSolver.ts`):**
   - Previously, `mesh.ogridReport.accepted` was checked only post-loop, allowing rejected meshes to execute full iteration loops.
   - Now returns a zero-iteration `CfdSolution3D` (`totalIterations = 0`, `iterationHistory = []`, `converged = false`, `numericalStatus = 'INVALID'`, `terminalState = 'INVALID_NUMERICAL_STATE'`, `steadyConvergenceStatus = 'MESH_QUALITY_OR_ACCEPTANCE_INVALID'`, preserved `rejectionReasons`, and fully typed `monitors.reference` populated from inflow BCs) **before** field initialization or iteration 1.
2. **Explicit Failure Classifier Precedence (`Fvm3DTypes.ts`, `Fvm3DNavierStokesSolver.ts`):**
   - Added `'MESH_QUALITY_OR_ACCEPTANCE_INVALID'` to `SteadyConvergenceStatus3D` and moved `!meshValid` ahead of `NUMERICAL_DIVERGENCE`.
   - Emits explicit sub-reasons: `OGRID_REPORT_REJECTED`, `MESH_NON_POSITIVE_VOLUMES`, `MESH_ZERO_FACE_AREAS`, `MESH_OPEN_TOPOLOGY`, `MESH_INCONSISTENT_NEIGHBORS`, and `LEGACY_HAS_DEGENERATE_CELLS:maxAspectRatio=...,maxSkewness=...`.
3. **Warm-Start (`initialFields`) Compatibility Validation (`Fvm3DNavierStokesSolver.ts`):**
   - Added optional `InitialFlowFields3D.meshHash`.
   - Throws `[CFD_WARM_START_MESH_MISMATCH]` on hash mismatch and `[CFD_WARM_START_INCOMPATIBLE]` on length mismatch or non-finite mean-flow arrays (`u`, `v`, `w`, `p`).
   - Turbulence arrays (`k`, `omega`, `nut`, `eps`) remain fail-closed via the solver's existing positivity/finiteness guard (returning `FAILED / INVALID`) to preserve the `Patch006` `P4` return contract.

**Historical Warm-Start Provenance:** `/tmp/m72_110.json` and temporary M024 scripts were cleaned up after M024 closure; exact byte-level provenance between `m72` iter 1–110 and 111–230 is honestly **`NOT_RETROACTIVELY_VERIFIABLE`**.

---

## 4. Test Verification Summary

| Suite | Result | Duration / Exit | Notes |
| --- | --- | --- | --- |
| `Phase4Mission025MeshAcceptanceFailClosed.test.ts` | **7/7 PASS** | `33.13s` / `0` | Covers `M25-01`..`M25-07` including bit-identical cold-start determinism |
| `Phase4CfdWallTreatmentAndRelaxationPatch006.test.ts` | **9/9 PASS** | `16.14s` / `0` | `P4` and `P5b` pass cleanly; `P5b` small grids now stop at `0` iters |
| `Phase4Mission024ProductionClosure.test.ts` *(unmodified)* | **5/7 PASS, 2/7 FAIL** | `136.64s` / `1` | `M24-02/03/05/06/07` PASS; `M24-01` & `M24-04` rejected at `0` iters (see below) |

### Real Rejected O-Grids Caught by the New Pre-Iteration Gate

| Case | Cells | `accepted` | `rejectionReasons` |
| --- | ---: | --- | --- |
| `M24-01` (`16×8 h1=0.01 g=1.3 AoA=0`) | `136` | `false` | `effective growth rate 2.382 > 1.3 (numNormalLayers >= 21 gives ~1.3)` |
| `M24-04` (`24×10 h1=0.005 g=1.25 AoA=0`) | `250` | `false` | `effective growth rate 2.159 > 1.3 (numNormalLayers >= 28 gives ~1.25)` |
| `P5b Fine` (`24×16 h1=1e-3 g=1.15 AoA=10`) | `400` | `false` | `effective growth rate 1.739 > 1.3 (numNormalLayers >= 52 gives ~1.15)` |
| `P5b Medium` (`16×11 h1=1e-3 g=1.15 AoA=10`) | `187` | `false` | `max non-orthogonality 75.3 deg > 70`, `effective growth rate 2.365 > 1.3` |
| `P5b Coarse` (`11×10 h1=1e-3 g=1.15 AoA=10`) | `170` | `false` | `max non-orthogonality 75.3 deg > 70`, `effective growth rate 2.623 > 1.3` |

`M24-01` and `M24-04` were **intentionally left unmodified** to avoid weakening historical assertions; their failures directly confirm the pre-M025 defect where the solver iterated on rejected O-grids.

---

## 5. Same-Revision Cold-Start Determinism & `1.71 ppm` Clarification

- **`M25-06` (`40×36` accepted O-grid, `AoA=0°`, `Re=6×10⁶`, `15` iterations, back-to-back on identical revision):**
  - Run 1 & Run 2 **bit-identical**: `cd = 0.008722042944788748`, `cl = -0.00004761203492437711`
  - `solutionStateHash = 302153532d41276a69dd517e19b34f2b4bfd2be25f5d1f71b8f393acd72067d8`
  - `forceStateHash = ff87de0cadd3e8b106ca7a782b7ad6b3f67aae216c7deecc083869d7428dd8f0`
- **M024 `1.71 ppm` observation:** Classified honestly as **`CROSS-REVISION VARIANCE`** (`0.010863718209490844` vs earlier cached `0.0108637367948622`, `Δcd = -1.8585e-8`).

---

## 6. `MathAudit003` Assertion Audit (Unmodified)

Pre-M025 baseline: **8/10 PASS, 2/10 FAIL** (attribution `UNVERIFIED` — workspace is not a git repo):
- **BFS (line 482):** `expect(rLog.xrU).toBeCloseTo(1.5897, 2)` pins a **stale historical solver snapshot** (`1.5897`), not experimental Driver & Seegmiller (1985) `Xr/H = 6.26`; current solver produces `2.7100895374132508`.
- **NACA0012 (line 619):** `expect(last.omegaResidual).toBeGreaterThan(0.05)` literally asserts an older **failure mode** (`> 0.05`); current solver produces `0.03613144277748532` while `kResidual = 0.05098 > 0.05` and `sol.converged === false`.

---

## 7. Diff Hunks & SHA-256 Manifest

- `src/engine/cfd3d/Fvm3DTypes.ts` — hunk `@@ -211,6 +211,7 @@`
- `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` — hunks `@@ -88,6 +88,7 @@`, `@@ -1435,6 +1436,234 @@`, `@@ -1582,6 +1811,49 @@`, `@@ -4274,7 +4546,21 @@`, `@@ -4306,6 +4592,9 @@`, `@@ -4313,7 +4602,6 @@`

| File | Role | SHA-256 |
| --- | --- | --- |
| `src/engine/cfd3d/Fvm3DTypes.ts` | Modified | `d9bb05e0fbf474ab079bdede9fd230a8f19976bdad25e2ef0e35bd444ea6a2af` |
| `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` | Modified | `ff56b736f8f42c8be1724235e97e22949fba991336d33dd68a2b903c73be9454` |
| `src/engine/validation/__tests__/Phase4Mission025MeshAcceptanceFailClosed.test.ts` | Added | `b5762528daf8b194f41623e9b784373b36a9ec77a0cd8824a9b1153fb4ce0bf5` |
| `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts` | Unchanged | `3b83a7922400ec014e55b88830b1a68fe04817bdcf601c5aeca1ab34ea0d9bea` |
| `src/engine/cfd3d/solvers/rans/UnifiedWallShear.ts` | Unchanged | `66f05786e53443651e9e13ddafd6f53f433dbff87ec1ee350e1330ee4f1eb6b1` |
| `/tmp/m025_backup/Fvm3DTypes.ts` | Pre-M025 backup | `d420948e0e9b3989f1c5ccdbc850861e6b72bd8850a150b23ad5bf6699e22211` |
| `/tmp/m025_backup/Fvm3DNavierStokesSolver.ts` | Pre-M025 backup | `eb678bec5a4de7329e2e3e6ae7d4c0d8a11fa2fed62ad2169e2f3a7c2e790811` |
