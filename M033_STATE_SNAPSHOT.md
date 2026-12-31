# M033 Pre-Repair State Snapshot

**Mission:** M033 (`CFD-CLOSURE-REMEDIATION-004`) — Wall-Treatment Compatibility & Self-Similar NACA0012 Mesh Repair  
**Parent Mission:** M032 (`CFD-CLOSURE-REMEDIATION-003` — `NACA0012_GCI_SELF_SIMILARITY_PARTIALLY_VERIFIED`)  
**Policy:** TAMPER-EVIDENT AND FAIL-CLOSED | NO COSMETIC CLOSURE | NO FABRICATED PASS | PRODUCTION QUALIFICATION NOT GRANTED

---

## 1. Pre-M033 Workspace & Hash Baseline Verification

Verified against `M032_EVIDENCE_MANIFEST.json`: **24 / 24 entries matched (`mismatches = 0`)**.

| Artifact | Pre-M033 SHA-256 | Bytes |
| --- | --- | --- |
| `src/engine/cfd3d/diagnostics/GciEngine.ts` | `5fb915159fbb519474d7e40fcfb24a763fa8802c66024855d5a475fc33dd34af` | 55516 |
| `src/engine/cfd3d/solvers/mesh/GciEngine.ts` | `e7f0264e943578942ffaaf2f194e71101a2aae439f8b6471ae5eaa87b7d7ca5e` | 3251 |
| `src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts` | `f76d99307cc52b33e064b50ff15ac94535259d4bcf8f9f1a156c0a005c7cd329` | 24300 |
| `src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts` | `f06374949b97062ac58d66162037a64945cf1e0c41842ede2c167971fd742b32` | 43245 |
| `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` | `7246452978b014b64d2ade945efa6ffc5cacbfb209260f9ad059d7317b0c864a` | 232690 |
| `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts` | `8ab058d828be14314be46ac52e7a7d091245200eba4f672b1d21ac20cc7f696b` | 36131 |
| `src/engine/cfd3d/qualification/ProductionQualificationGate.ts` | `6c8b4fbc2e7890c165050419032e99373f4f212dd6047fbc548a57296c631402` | 6395 |
| `src/engine/validation/__tests__/Phase4Mission032MeshSelfSimilarity.test.ts` | `dba13a09748ad338d3c9e6339d6cc0066713608b479d043bbfe9360af6c57144` | 17580 |

---

## 2. Frozen Invariants at Start of M033

- `productionCapable = false`
- `physicalQualification = 'NOT_PROVEN'`
- `thermalQualification = 'UNPROVEN'`
- Default convection scheme = `'FIRST_ORDER_UPWIND'`

---

## 3. Root-Cause Diagnosis Summary

### A. Root Cause of `wallTreatmentCompatible = false`
1. `Naca0012SstBenchmark.ts:167-176` constructs solver `config` **without** specifying `wallTreatment`.
2. In `UnifiedWallShear.ts:169` (`resolveEffectiveWallTreatmentMode`), omitted `wallTreatment` falls back to `'LOG_LAW_WALL_FUNCTIONS'`.
3. `UnifiedWallShear.ts:191, 593-599` enforces `y+ ∈ [30, 300]` on **100%** of wall faces for `'LOG_LAW_WALL_FUNCTIONS'`. On an airfoil at `Re = 6×10⁶`, stagnation and trailing-edge wall faces inevitably have `u_tan → 0` and `y+ < 5` (`0.02..0.8`), guaranteeing `incompatibleWallFaces >= 1` and `compatible = false`.
4. Passing explicit `wallTreatment: 'AUTOMATIC_ALL_YPLUS'` (Menter's blended wall law in `UnifiedWallShear.ts:317-353, 587-591`, valid across `0 <= y+ <= 300`) resolves wall-treatment compatibility cleanly (`incompatibleWallFaces = 0`, `compatible = true`) without weakening any `UnifiedWallShear.ts` thresholds.

### B. Root Cause of `Naca0012SstBenchmark` Default `NON_SELF_SIMILAR`
1. `Naca0012SstBenchmark.ts:91` holds `const firstCellHeight = options.firstCellHeight ?? 1e-3;` constant across Coarse (`53x27`), Medium (`80x40`), and Fine (`120x60`) levels.
2. Holding `h1` and `H = 9.5` constant while halving `nJ` violates radial geometric self-similarity (`g^nJ` spreads `2.7950×`) and pushes Coarse `53x27` to `gEff = 1.350 > 1.30`, failing the mesh quality gate (`OGRID_QUALITY_REJECTED`) and failing `GciEngine.evaluateQualifiedContract` with `NON_SELF_SIMILAR_FIRST_LAYER_HEIGHT`.

### C. Root Cause of M032 `FIRST_ORDER_UPWIND` Non-Asymptotic GCI
- Under `FIRST_ORDER_UPWIND` (`formalOrder = 1.0`), $O(h)$ numerical diffusion generates excessive artificial pressure drag (`CD ≈ 0.028–0.039` vs `~0.0095`), keeping `AR = |f1/f2| < 0.900` and `GCI_21 > 100%` on tractable grids.
- With `LINEAR_UPWIND` (`formalOrder = 2.0`), pre-asymptotic grids (`30×30` or `LWS stagnationMultiplier=2.8`) exhibit super-convergent nose-drag jumps (`p = 4.09..9.95 > 2.50`). Moving to a cleaner uniform `g^nJ`-invariant self-similar family (`36×34 → 46×44 → Fine`, `C = 1.26^34`, no `LWS`, `leCluster = 1.5`) cuts coarse-to-medium step delta (`eps32 = 0.0001731`) into the asymptotic candidate regime.

---

## 4. Existing Caller Source-Contracts to Preserve

- `M31-05` (`Phase4Mission031CallerMigration.test.ts:304-314`) requires `Naca0012SstBenchmark.ts` to contain `const declaredFormalOrder = 1.0;`, `formalOrder: declaredFormalOrder`, `GciEngine.evaluateQualifiedContract(`, `canonicalGeometryId`, `boundaryConditionSignature`, `wallTreatmentCompatible: solution.turbulence?.wallTreatmentEvidence?.compatible`, `forceStabilityPassed: solution.convergenceAudit?.forceStabilityPassed`, and `qualifiedGci.isQualifiedGciEvidence`.
- `NACA-P0-3` requires `upwindScheme: 'FIRST_ORDER_UPWIND'` in `Naca0012SstBenchmark.ts`.
- `NACA-P1-1`, `Patch006 P5b`, and `BFS-002-P4` call `Naca0012SstBenchmark.run({ nx: 24, ny: 16, aoa: 10, re: 6e6, mach: 0.15, firstCellHeight: 1e-3, maxIterations: 150 })` and expect finite `CL ∈ (0.7, 1.3)`, `CD ∈ (0, 0.5)`, `cdPressure > cdViscous`, `cdRelError > 0.15`, and `verdict === 'NOT_PROVEN'`.
