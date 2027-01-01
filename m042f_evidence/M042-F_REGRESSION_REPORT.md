# M042-F — Regression, Build & Integrity Verification Report

---

## 1. Test Execution Summary

| Suite / File | Stage | Result | Passed / Total | Notes |
|---|---|---|---:|---|
| `Phase4Mission042FRemediation.test.ts` | Pre-patch repro | Expected Fail (`M42F-01`, `M42F-02`) | 2 / 4 | Confirmed `diagnostics.lambdaTheta === undefined` before `/src` edit |
| `Phase4Mission042FRemediation.test.ts` | Post-patch | **PASS** | **4 / 4** | Exact LM09 $dU/ds$, oblique projection, fixed-point $\lambda_\theta$ convergence, coupling invariants, SST determinism, manifest preservation |
| `Phase4Mission042ERemediation.test.ts` | Post-patch | **PASS** | **4 / 4** | M042-E E1/E2 fixes & boundedness preserved |
| `Phase4Mission042CRemediation.test.ts` | Post-patch | **PASS** | **5 / 5** | M042-C F1/F2/F3 fixes & manifest preservation |
| `Phase4Mission042TransitionModel.test.ts` | Post-patch | **PASS** | **8 / 8** | M042 contract, determinism & zero SST leakage |
| RANS Unit Suite (`src/engine/cfd3d/solvers/rans/__tests__`) | Post-patch | **PASS** | **46 / 46** (6 files) | Foundational & adversarial RANS/SST tests intact |
| Historical Validation Suite (`M040, M038, M037, M036, M035, M032, M031, M030, M025`) | Post-patch | **PASS** | **62 / 62** (9 files) | Zero regressions across SST, GCI, wall treatment, mesh acceptance |
| `FinalClosureAdversarial.test.ts` | Post-patch | **PASS** | **12 / 12** | Fail-closed qualification & gate invariants intact |
| `Phase4Mission041UncertaintyQuantification.test.ts` | Post-patch | Historical `M41-06` fail | 5 / 6 | `M41-01..M41-05` PASS; `M41-06` fails on legacy M040 hash per `M042_M41_06_SUPERSESSION_RECORD.json` |

---

## 2. Build, Lint & Frozen Governance Invariants

- **Build (`compile_applet`) & Lint (`lint_applet`):** Verified co-executed with zero errors.
- **Frozen Invariants:**
  - `productionCapable = false`
  - `physicalQualification = NOT_PROVEN`
  - `thermalQualification = UNPROVEN`
  - `defaultConvectionScheme = FIRST_ORDER_UPWIND`
  - `defaultTurbulenceModel = SST_K_OMEGA`
  - `OGRID_DEFAULT_LIMITS` unchanged
- **Protected Source Files (5 / 5 Byte-Identical to Sealed Baseline):**
  - `src/engine/cfd3d/qualification/ProductionQualificationGate.ts`
  - `src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts`
  - `src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts`
  - `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts`
  - `src/engine/cfd3d/solvers/rans/SstKomegaConstants.ts`
- **Historical Manifests Preserved Unchanged:**
  - `M040_SHA256_MANIFEST.json`, `M041_SHA256_MANIFEST.json`, `M042_SHA256_MANIFEST.json`, `m042c_evidence/M042-C_SHA256_MANIFEST.json`, `m042d_evidence/M042-D_SHA256_MANIFEST.json`, `m042e_evidence/M042-E_SHA256_MANIFEST.json`, and `Phase4Mission041UncertaintyQuantification.test.ts` (`67fbfb03...`).

---

## 3. Final Verdict

**`M042F_PRESSURE_GRADIENT_DEFECT_FIXED_NUMERICAL_CLOSURE_PARTIAL`**
