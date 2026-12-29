# M031 STATE SNAPSHOT — PRE-PATCH BASELINE

**Mission ID:** `CFD-CLOSURE-REMEDIATION-002` (Mission M031)  
**Parent Mission:** `M030 — CFD-CLOSURE-REMEDIATION-001` (`GCI_CONTRACT_PARTIALLY_VERIFIED`)  
**Workspace Root:** `/app/applet`  
**Git Metadata (`.git`):** `INPUT_MISSING` (absent in sandbox; baseline established by live SHA-256)

---

## 1. M030 Baseline Integrity Verification (Live Disk)

All M030 primary deliverables and protected out-of-scope files were verified live prior to any M031 edit:

| File | Bytes | Live Baseline SHA-256 | Matches M030 |
|---|---:|---|---|
| `src/engine/cfd3d/diagnostics/GciEngine.ts` | 55,516 | `5fb915159fbb519474d7e40fcfb24a763fa8802c66024855d5a475fc33dd34af` | YES |
| `src/engine/cfd3d/solvers/mesh/GciEngine.ts` | 2,674 | `5d655bf6604c9eb85eecae58eb8b0c67d728fa4309b3ba349a81e9c3ca7e2f22` | YES |
| `src/engine/validation/__tests__/Phase4Mission030GciContract.test.ts` | 17,549 | `d97e3d00a384fe31be40124d98b12756d03e652c857c154458b1f05bae8b378c` | YES |
| `M030_STATE_SNAPSHOT.md` | 5,156 | `a103ed9a6dad3fc295f9cc1458040581e23ed1e22b2c5e36dbcf5f3652666209` | YES |
| `SECP-PHASE4-CFD-NACA0012-MISSION-030-REPORT.md` | 10,494 | `88f02a28835f33a5d0697efae634b6b0e8f867aa014ebaa72465f552f6656074` | YES |
| `SECP-PHASE4-CFD-NACA0012-MISSION-030-RESULTS.json` | 12,918 | `16619850ae347b7a7c77e31e111a7aff822539e483fb1d025374d4ab0977cf96` | YES |
| `M030_EVIDENCE_MANIFEST.json` | 8,039 | `a998858f62bfd5f0c34d9a35f8d7ee8f61ecb1c37e0c8fc93b0d43e48f256b2d` | YES |
| `M030_READBACK.md` | 9,185 | `f111e8b281d00febab8bc5b29107ced64c236d867491a560fafd3ed91f260a2e` | YES |

## 2. Pre-Patch SHA-256 of M031 Target Scope Files

| File | Bytes | Pre-Patch SHA-256 |
|---|---:|---|
| `src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts` | 22,752 | `fe3ea878bf315fdd455feb13a7e49c7649642aae5c54f317631b3ed3b2de3fb3` |
| `src/engine/cfd3d/benchmarks/BackwardFacingStepBenchmark.ts` | 11,946 | `5e0843b44a08243632defdc66de8ff690186fd801400e4bb516acc740038035b` |
| `src/engine/cfd3d/benchmarks/LidDrivenCavityBenchmark.ts` | 10,123 | `2bc1d82616b916534c9472773e72c34caca2ea843862e5bbdd8c702d6b945745` |
| `src/components/InteractiveEngineeringWorkbench.tsx` | 68,861 | `9c9dbbe8a525a58a0571d747a350e1073499828bc452f15ac782d1dc9661d435` |
| `src/engine/cfd3d/solvers/mesh/GciEngine.ts` | 2,674 | `5d655bf6604c9eb85eecae58eb8b0c67d728fa4309b3ba349a81e9c3ca7e2f22` |
| `src/engine/cfd3d/solvers/mesh/HardAcceptanceGate069.ts` | 12,347 | `b45efe7f0a97c7d40783dcd60bebd2751180608ec2c5cf5058b7f688bec79000` |
| `src/engine/validation/__tests__/Phase4Mission028TargetedRemediation.test.ts` | 32,869 | `0a55fb0e4c1869476f9b659e9c3af882a0240783b5d8bb57d6594f7b249f3b72` |
| `src/engine/validation/__tests__/Phase4Mission029BenchmarkClosure.test.ts` | 19,698 | `228c1faea1ded4f7992623e1e276de8b469e65c161f708554d992ad8bdc6fe3b` |

## 3. Protected Out-of-Scope Files (MUST Remain Bit-Identical)

| File | Bytes | Pre-Patch SHA-256 |
|---|---:|---|
| `src/engine/cfd3d/diagnostics/GciEngine.ts` | 55,516 | `5fb915159fbb519474d7e40fcfb24a763fa8802c66024855d5a475fc33dd34af` |
| `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` | 232,690 | `7246452978b014b64d2ade945efa6ffc5cacbfb209260f9ad059d7317b0c864a` |
| `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts` | 36,131 | `8ab058d828be14314be46ac52e7a7d091245200eba4f672b1d21ac20cc7f696b` |
| `src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts` | 43,245 | `f06374949b97062ac58d66162037a64945cf1e0c41842ede2c167971fd742b32` |
| `src/engine/cfd3d/geometry/AirfoilGeometryEngine.ts` | 3,386 | `12e161b6c65fc0ce718147f60604e3a5b61d8abc90d687a0ceefb8dedb502aa5` |
| `src/engine/cfd3d/qualification/ProductionQualificationGate.ts` | 6,395 | `6c8b4fbc2e7890c165050419032e99373f4f212dd6047fbc548a57296c631402` |
| `src/engine/benchmark/cfd/NasaTmrCpReferenceData.ts` | 12,525 | `a006a68e72dd8d4e5f2f6f400737846c1ba462463d8e650c7c07048caa96a021` |
| `src/engine/benchmark/cfd/AuthoritativeReferenceData.ts` | 9,765 | `1f2a7fb43b46b1a254b3ab2cd147b45882d4e47f32fa1cba2a34306c44a31d5e` |
| `src/engine/validation/__tests__/Phase4Mission027NumericalClosure.test.ts` | 24,814 | `129e8e3183297bbcc908670752abae2ec993310b4881c007e10953dc64458fdf` |
| `src/engine/validation/__tests__/Phase4Mission030GciContract.test.ts` | 17,549 | `d97e3d00a384fe31be40124d98b12756d03e652c857c154458b1f05bae8b378c` |
| `src/engine/validation/__tests__/Phase4CfdSstKomegaMathAudit003.test.ts` | 26,796 | `fb0f91a96139316ce796f4ce7916f4d66519a2067171c13914098b0f9da86c3b` |

## 4. Complete Repository `GciEngine` Caller Inventory (24 files)

Discovered via full-repo `grep -rlIE` excluding `node_modules`, `dist`, `.git`, `*.md`, `*.json`, `*.txt`:

1. `src/engine/cfd3d/diagnostics/GciEngine.ts` — Primary repaired fail-closed engine (M030; **UNMODIFIED in M031**).
2. `src/engine/cfd3d/solvers/mesh/GciEngine.ts` — Secondary legacy PATCH-069 constant-`r` engine (non-formula unqualified metadata added in M031).
3. `src/engine/cfd3d/solvers/mesh/index.ts` — Barrel re-export of `solvers/mesh/GciEngine.ts`.
4. `src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts` — Production benchmark caller (**UNPROVEN**: constant `firstCellHeight` across grids; migrating to `evaluateQualifiedContract()` with explicit `formalOrder: 1.0` matching `FIRST_ORDER_UPWIND`).
5. `src/engine/cfd3d/benchmarks/BackwardFacingStepBenchmark.ts` — Production benchmark caller (**DIAGNOSTIC_ONLY**: scalar `'Xr/H'` outside `'CL'|'CD'|'Cm'`; explicit `formalOrder: 1.0` matching `FIRST_ORDER_UPWIND`).
6. `src/engine/cfd3d/benchmarks/LidDrivenCavityBenchmark.ts` — Production benchmark caller (**DIAGNOSTIC_ONLY**: scalar `'minU_centerline'` outside `'CL'|'CD'|'Cm'`; explicit `formalOrder: 1.0` matching `FIRST_ORDER_UPWIND`).
7. `src/components/InteractiveEngineeringWorkbench.tsx` — UI diagnostic demo (**DIAGNOSTIC_ONLY**: hardcoded illustrative oscillatory pressure-drop vector; `formalOrder` intentionally omitted).
8. `src/engine/cfd3d/solvers/mesh/HardAcceptanceGate069.ts` — Legacy PATCH-069 synthetic constant-`r` gate (**DIAGNOSTIC_ONLY**; hardcoded inputs).
9–14. `qualification-003/**` (6 historical standalone scripts: `run_cfd_upgrade_004_acceptance.ts`, `run_engine_qualification_002_closure.ts`, `run_engine_qualification_002_final.ts`, `run_engine_qualification_003.ts`, `run_engine_qualification_004.ts`, `run_multidomain_qualification_002.ts`) — **UNPROVEN / Historical** (note `run_cfd_upgrade_004_acceptance.ts:156` passes `12/8, 16/12`, inverted relative to `16/12, 12/8` in `run_multidomain_qualification_002.ts:357`).
15–24. Test suites (10 files): `MeshFramework.test.ts`, `MeshAdversarial.test.ts`, `ForensicTruthHardeningProofSuite.test.ts`, `Phase4Mission020RepairVerification.test.ts`, `Phase4Mission021ClosureVerification.test.ts`, `Phase4Mission027NumericalClosure.test.ts`, `Phase4Mission028TargetedRemediation.test.ts`, `Phase4Mission029BenchmarkClosure.test.ts`, `Phase4Mission030GciContract.test.ts`, `tests/verification/Naca0012AdversarialVV.test.ts`.

## 5. Frozen Engineering Invariants (Locked)

- `productionCapable = false`
- `physicalQualification = 'NOT_PROVEN'`
- `thermalQualification = 'UNPROVEN'`
- `defaultConvectionScheme = 'FIRST_ORDER_UPWIND'`
