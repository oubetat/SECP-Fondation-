# SECP CFD — M042-C Regression & Integrity Verification Report

## 1. Test Commands & Exact Results

### Full 12-Suite Regression Run
- **Command:** `npx vitest run Phase4Mission042CRemediation.test.ts Phase4Mission042TransitionModel.test.ts Phase4Mission041UncertaintyQuantification.test.ts Phase4Mission040NumericalRemediation.test.ts Phase4Mission038PhysicalValidationClosure.test.ts Phase4Mission037NearWallAndTrailingEdge.test.ts Phase4Mission036PhysicalValidation.test.ts Phase4Mission035Remediation.test.ts Phase4Mission032MeshSelfSimilarity.test.ts Phase4Mission031CallerMigration.test.ts Phase4Mission030GciContract.test.ts Phase4Mission025MeshAcceptanceFailClosed.test.ts --reporter=verbose --reporter=json --outputFile=/tmp/m42c_reg.json`
- **Legacy Suites Result (11 files, 76 tests):** `75` passed, `1` expected historical hash failure (`M41-06`), `0` skipped, **`0` behavioral regressions**.

### Targeted M042-C Suite Re-Run (After Fixing Test-Only Inputs in `M42C-01`/`M42C-02`)
- **Command:** `npx vitest run src/engine/validation/__tests__/Phase4Mission042CRemediation.test.ts --reporter=verbose --reporter=json --outputFile=/tmp/m42c_new.json`
- **Exit Code:** `0`
- **Result:** **`5/5` passed** (`0` failed, `0` skipped).
- **Combined 12-Suite Total:** **`80/81` passed**, `1` failed (`M41-06` expected sealed-hash supersession), `0` skipped.

| Test Suite | Pass / Total | Status |
|---|---|---|
| `Phase4Mission025MeshAcceptanceFailClosed.test.ts` | `7/7` | PASS |
| `Phase4Mission030GciContract.test.ts` | `7/7` | PASS |
| `Phase4Mission031CallerMigration.test.ts` | `6/6` | PASS |
| `Phase4Mission032MeshSelfSimilarity.test.ts` | `5/5` | PASS |
| `Phase4Mission035Remediation.test.ts` | `6/6` | PASS |
| `Phase4Mission036PhysicalValidation.test.ts` | `10/10` | PASS |
| `Phase4Mission037NearWallAndTrailingEdge.test.ts` | `9/9` | PASS |
| `Phase4Mission038PhysicalValidationClosure.test.ts` | `6/6` | PASS |
| `Phase4Mission040NumericalRemediation.test.ts` | `6/6` | PASS |
| `Phase4Mission041UncertaintyQuantification.test.ts` | `5/6` | EXPECTED (`M41-06` untouched) |
| `Phase4Mission042TransitionModel.test.ts` | `8/8` | PASS |
| `Phase4Mission042CRemediation.test.ts` | `5/5` | PASS |
| **Total** | **`80/81`** | **0 behavioral regressions** |

> Note on initial `Phase4Mission042CRemediation.test.ts` run: `M42C-01` failed on test input `rho=0` (`[SCALAR_TRANSPORT_INVALID_RHO]`) and `M42C-02` failed on test input `gamma=1/ce2` (which sets `term2 = 1.0`, masking `term1`). Fixed strictly in test inputs (`rho=1.0`, `gamma=1.0`) without changing production code; re-ran `5/5` PASS.

## 2. Historical `M41-06` Disclosure
- **File (untouched):** `src/engine/validation/__tests__/Phase4Mission041UncertaintyQuantification.test.ts`
- **SHA-256 unchanged:** `67fbfb0306beb14a1afe476e0dbfc561c767843086d06a5e8933394783f39af6`
- **Exact failure:** `AssertionError: M040 sealed hash altered: src/engine/cfd3d/Fvm3DNavierStokesSolver.ts: expected 'ecf2b3dba5a7e4b5c79cd1bc1d0c321818a8c77e255a3a6c35bece2bb2fe1f76' to be 'cced3b72e10351f8c4e4ba5bdae20ec08822f9fc2502f437df476089317753f0'`
- **Governance status:** Preserved verbatim as tamper-evident proof of authorized M042 opt-in wiring and M042-C Fix F1. See `M042_M41_06_SUPERSESSION_RECORD.json`.

## 3. Baseline & Protected-File Integrity Check
- `M040_SHA256_MANIFEST.json`: UNCHANGED (`59fc0d38381bc1751ff75a667b6d9b17a0270a51b205eadf0c7b04bf1b64c587`)
- `M041_SHA256_MANIFEST.json`: UNCHANGED (`46111c39f62df6e0225c864599a58036789779f82d07227356dcf9ef7202ad50`)
- `M042_SHA256_MANIFEST.json`: UNCHANGED (`904155c3a26cf21da02f54bdacc347633ebba1cbe5901d82b51881f3a4162748`, internal 34/34 verified)
- `M042_FORENSIC_VERIFICATION_REPORT.md`: UNCHANGED (`7cbaa587557f9212d3f918a7bb11dc8b1619deaf0b5aa721d3417fd78c930dba`)
- `M042_M41_06_SUPERSESSION_RECORD.json`: UNCHANGED (`14b81807e44bfef18d850ca700eb0807f168864cf8192a92fb20ccc17156d686`)
- Protected 5 files (`ProductionQualificationGate.ts`, `ScalarTransportDiscretizer.ts`, `AirfoilMeshGenerator.ts`, `SstKomegaModel.ts`, `SstKomegaConstants.ts`): ALL `5/5` verified identical to `postM042Sha256` by `M42C-05`.

## 4. Force Surface Closure Audit (`m042c_evidence/cases/*.json`)
All 9 post-patch runs achieved machine-precision surface force closure:
- `nx=28` (`c_mesh_grt_nx28`, `c_wt_h5e5_*`): `surfaceClosureNormOverArea = 7.97e-19`
- `nx=40` (`c_aoa10_grt_nx40`, `c_mesh_grt_nx40`, `c_aoa0_grt_classic_nx40_it250`): `surfaceClosureNormOverArea = 3.83e-18`
- `nx=60` (`c_aoa0_grt_sharp_nx60`, `c_mesh_grt_nx60`): `surfaceClosureNormOverArea = 3.36e-18` / `3.56e-18`

## 5. Final Verdict
- **Token:** `M042_COMPLETION_VERIFIED_NUMERICAL_REMEDIATION_PARTIAL`
- **Rationale:** Defects F1 and F2 are mathematically verified fixed and all regressions pass (`80/81`, zero behavioral regressions, `M41-06` preserved). However, iterative convergence of `k`/`ω`/`γ`/`Reθt` remains unachieved (`MAX_ITERATIONS_REACHED`, 250-iter `CD` drifts to `0.01120`), `y+` exceeds `1`, premature `AoA=10.12°` separation is reduced (`81.5% → 28.6%`) but not eliminated, and physical validation remains **OPEN** (`physicalQualification = 'NOT_PROVEN'`, `productionCapable = false`).
