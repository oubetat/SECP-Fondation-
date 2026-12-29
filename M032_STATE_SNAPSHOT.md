# M032 State Snapshot — NACA0012 GCI Mesh Self-Similarity & Regression Evidence Closure

**Mission ID:** `CFD-CLOSURE-REMEDIATION-003`  
**Parent Mission:** M031 (`CFD-CLOSURE-REMEDIATION-002` — `GCI_CALLER_MIGRATION_PARTIALLY_VERIFIED`)  
**Prior Mission:** M030 (`CFD-CLOSURE-REMEDIATION-001` — `GCI_CONTRACT_PARTIALLY_VERIFIED`)  
**Workspace Root:** `/app/applet`  
**Git Metadata:** `.git` absent (`INPUT_MISSING`)  
**Snapshot Type:** Pre-edit live baseline capture + root-cause diagnosis  

---

## 1. Frozen Invariants (Locked — Must Not Change)

| Invariant | Frozen Value |
| --- | --- |
| `productionCapable` | `false` |
| `physicalQualification` | `'NOT_PROVEN'` |
| `thermalQualification` | `'UNPROVEN'` |
| `defaultConvectionScheme` | `'FIRST_ORDER_UPWIND'` |

Required audit phrases: `TAMPER-EVIDENT AND FAIL-CLOSED`, `NO COSMETIC CLOSURE`, `PRODUCTION QUALIFICATION NOT GRANTED`.

---

## 2. Pre-Edit Live SHA-256 Baseline (Verified M030/M031 Post-State)

| File | SHA-256 | Bytes |
| --- | --- | ---: |
| `src/engine/cfd3d/diagnostics/GciEngine.ts` | `5fb915159fbb519474d7e40fcfb24a763fa8802c66024855d5a475fc33dd34af` | 55516 |
| `src/engine/cfd3d/solvers/mesh/GciEngine.ts` | `e7f0264e943578942ffaaf2f194e71101a2aae439f8b6471ae5eaa87b7d7ca5e` | 3251 |
| `src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts` | `f76d99307cc52b33e064b50ff15ac94535259d4bcf8f9f1a156c0a005c7cd329` | 24300 |
| `tests/verification/Naca0012AdversarialVV.test.ts` | `4c8a3c30dae84138474c178b02199db37c6a547d675b59bc16e8ff40647835f4` | 11395 |
| `src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts` | `f06374949b97062ac58d66162037a64945cf1e0c41842ede2c167971fd742b32` | 43245 |
| `src/engine/cfd3d/geometry/AirfoilGeometryEngine.ts` | `12e161b6c65fc0ce718147f60604e3a5b61d8abc90d687a0ceefb8dedb502aa5` | 3386 |
| `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` | `7246452978b014b64d2ade945efa6ffc5cacbfb209260f9ad059d7317b0c864a` | 232690 |
| `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts` | `8ab058d828be14314be46ac52e7a7d091245200eba4f672b1d21ac20cc7f696b` | 36131 |
| `src/engine/cfd3d/qualification/ProductionQualificationGate.ts` | `6c8b4fbc2e7890c165050419032e99373f4f212dd6047fbc548a57296c631402` | 6395 |
| `src/engine/benchmark/cfd/NasaTmrCpReferenceData.ts` | `a006a68e72dd8d4e5f2f6f400737846c1ba462463d8e650c7c07048caa96a021` | 12525 |
| `src/engine/benchmark/cfd/AuthoritativeReferenceData.ts` | `1f2a7fb43b46b1a254b3ab2cd147b45882d4e47f32fa1cba2a34306c44a31d5e` | 9765 |
| `src/engine/cfd3d/benchmarks/BackwardFacingStepBenchmark.ts` | `c386e54884ed66aeb1b7ae857545b6b75fa24a1364c868663d88c517c987fb18` | 12274 |
| `src/engine/cfd3d/benchmarks/LidDrivenCavityBenchmark.ts` | `348e2898aa5a973b4f219223579d26c9f8d483f3cf3fb162a604d7194da04545` | 10462 |
| `src/components/InteractiveEngineeringWorkbench.tsx` | `d0ad0257d1dcc345f4d89bf724633c554ef8ee1cd160b4f2cd5f235a3e10d268` | 69098 |
| `src/engine/validation/__tests__/Phase4Mission027NumericalClosure.test.ts` | `129e8e3183297bbcc908670752abae2ec993310b4881c007e10953dc64458fdf` | 24814 |
| `src/engine/validation/__tests__/Phase4Mission028TargetedRemediation.test.ts` | `ffd6e5be124e007b82a649ebff5a8ae1bd1d954ff65b911ccd40fdbb6a77a697` | 33766 |
| `src/engine/validation/__tests__/Phase4Mission029BenchmarkClosure.test.ts` | `124ddd9cb2a4835fe235fe78ee2681178ccb2d1d2660cc94518767207d3751b4` | 20711 |
| `src/engine/validation/__tests__/Phase4Mission030GciContract.test.ts` | `d97e3d00a384fe31be40124d98b12756d03e652c857c154458b1f05bae8b378c` | 17549 |
| `src/engine/validation/__tests__/Phase4Mission031CallerMigration.test.ts` | `3af8f200a5c7e37cf3d612fea86c2e30f77f617905fcc4b59eb9bdb16ada1ff7` | 14740 |
| `src/engine/validation/__tests__/Phase4CfdSstKomegaMathAudit003.test.ts` | `fb0f91a96139316ce796f4ce7916f4d66519a2067171c13914098b0f9da86c3b` | 26796 |

---

## 3. Root Cause of Constant `firstCellHeight`

1. `Naca0012SstBenchmark.ts:91` sets `const firstCellHeight = options.firstCellHeight ?? 1e-3;`.
2. `Naca0012SstBenchmark.ts:367, 372, 375, 386` pass the exact same `options` object to Fine (`120x60`), Medium (`80x40`), and Coarse (`53x27`).
3. Inside `AirfoilMeshGenerator.ts:383–402`, radial domain extent `H = farFieldRadius - 0.5 * chordActual` (`9.5` for `farFieldRadius=10`, `chord=1.0`) is spanned via `hLocal * geomSum(epsLocal, nJ) = H`.
4. Holding `h1` constant while changing `nJ` breaks radial self-similarity (`g^nJ` drifts `2.7950×` on the default family and forces `55x27` coarse growth rate `1.350 > 1.3`, rejected!).
5. Exact radial self-similarity requires holding `C = g_0^nJ_0` invariant across actual integer `nJ_k`, i.e., `g_k = C^(1/nJ_k)` and `h1_k = H * (g_k - 1) / (C - 1)`.

---

## 4. Baseline Mesh-Family Geometric Measurements

| Family | Grids (Actual) | All Accepted | `r32` / `r21` | `h1` Ratio (32 / 21) | `g^nJ` Spread | `maxNO` Spread | Classification |
| --- | --- | :---: | :---: | :---: | ---: | ---: | --- |
| Default `Naca0012SstBenchmark` | `55x27 → 81x40 → 121x60` | NO (`55x27` `gEff=1.350 > 1.3`) | `1.4761 / 1.4965` | `1.0000 / 1.0000` | `2.7950×` | `11.17°` | `NON_SELF_SIMILAR` |
| M027 G1/G2/G3 | `33x30 → 41x36 → 49x44` | YES | `1.2196 / 1.2078` | `1.3333 / 1.2857` | `1.1408×` | — | `NON_SELF_SIMILAR` |
| M029 L1/L2/L3 (with `LWS`) | `33x31 → 43x40 → 55x52` | YES | `1.2946 / 1.2884` | `1.2637 / 1.3306` | `1.0605×` | `0.36°` | `SELF_SIMILARITY_PARTIALLY_VERIFIED` |
| Clean Uniform `S1/S2/S3` | `41x32 → 61x48 → 91x72` | YES | `1.4918 / 1.4950` | `1.5586 / 1.5384` | `1.000000×` | `12.03°` | `SELF_SIMILARITY_PARTIALLY_VERIFIED` |
| **Candidate Family C (exact `C=1.28^30`)** | **`33x30 → 43x39 → 57x51`** | **YES** | **`1.3015 / 1.3166`** | **`1.3389 / 1.3381`** | **`1.000000×`** | **`8.87°`** | **`SELF_SIMILARITY_PARTIALLY_VERIFIED`** |

---

## 5. Planned Bounded Modifications

1. `tests/verification/Naca0012AdversarialVV.test.ts` — remediate obsolete rejection-message substrings at lines `62` & `107` with stricter semantic contract assertions.
2. `src/engine/validation/__tests__/Phase4Mission032MeshSelfSimilarity.test.ts` — new dedicated M032 mesh self-similarity & independent variable-`r` verifier suite.
3. Root M032 deliverables (`M032_STATE_SNAPSHOT.md`, `SECP-PHASE4-CFD-NACA0012-MISSION-032-REPORT.md`, `SECP-PHASE4-CFD-NACA0012-MISSION-032-RESULTS.json`, `M032_EVIDENCE_MANIFEST.json`, `M032_READBACK.md`).
4. Zero changes to solver physics, `AirfoilMeshGenerator.ts`, `diagnostics/GciEngine.ts`, `Naca0012SstBenchmark.ts`, `ProductionQualificationGate.ts`, or historical M030/M031 artifacts.
