# M042-E — Regression & Integrity Verification Report

---

## 1. Test Execution Summary

| Suite / File | Command Result | Passed / Total | Notes |
|---|---|---:|---|
| `Phase4Mission042ERemediation.test.ts` (pre-patch repro) | Expected Fail (2/4) | 2 / 4 | `M42E-01` (`2.156` vs `2.722`) & `M42E-02` (`-3.79e-7` vs `-7.58e-7`) reproduced exact pre-patch defects |
| `Phase4Mission042ERemediation.test.ts` (post-patch) | **PASS** | **4 / 4** | Verifies Fix E1, Fix E2, finite `h1=5e-6` end-to-end solve, SST determinism, and baseline SHA-256 preservation |
| `Phase4Mission042TransitionModel.test.ts` | **PASS** | **8 / 8** | Full M042 opt-in contract & determinism preserved |
| `Phase4Mission042CRemediation.test.ts` | **PASS** | **5 / 5** | Full M042-C Fixes F1/F2/F3 & manifest checks preserved |
| Historical CFD Validation Suite (`M040, M038, M037, M036, M035, M032, M031, M030, M025`) | **PASS** | **62 / 62** (9 files) | Zero regressions across `SST_K_OMEGA`, GCI, wall treatment, and mesh acceptance |
| RANS Unit Suite (`src/engine/cfd3d/solvers/rans/__tests__`) | **PASS** | **46 / 46** (6 files) | Zero regressions across RANS/SST foundational & adversarial tests |
| `Phase4Mission041UncertaintyQuantification.test.ts` | Historical M41-06 expected fail | 5 / 6 | `M41-01..M41-05` PASS; `M41-06` fails identically on sealed M040 `Fvm3DNavierStokesSolver.ts` hash per `M042_M41_06_SUPERSESSION_RECORD.json` |

---

## 2. Sealed Baseline & Protected File Verification

- **M040 manifest (`M040_SHA256_MANIFEST.json`):** Untouched (`sha256 = 59fc0d38...`).
- **M041 manifest (`M041_SHA256_MANIFEST.json`):** Untouched (`sha256 = 46111c39...`).
- **M042 manifest (`M042_SHA256_MANIFEST.json`):** Untouched (`sha256 = 904155c3...`).
- **M042-C manifest (`m042c_evidence/M042-C_SHA256_MANIFEST.json`):** `20 / 20 ok, 0 bad`.
- **M042-D manifest (`m042d_evidence/M042-D_SHA256_MANIFEST.json`):** `16 / 16 ok, 0 bad`.
- **5 Protected Frozen Files:** `5 / 5` byte-identical to `M042-E_BASELINE_MANIFEST.json`.
- **12 Unmodified CFD Production Files:** `12 / 12` byte-identical (`GammaReThetatModel.ts` only modified).

---

## 3. Honest Final Verdict

**`M042E_NUMERICAL_REMEDIATION_PARTIAL`**

Rationale:
- Both mathematical defects (`E1` `F1_mod` omega-source/CD inconsistency, `E2` `sigmaThetaT*(mu+mu_t)` diffusion) were rigorously proven via failing unit repro tests, patched cleanly, and verified with `125 / 125` passing regression tests across M042-E, M042, M042-C, RANS unit tests, and M025–M040 suites.
- The `y+ < 1` (`0.00434`) phenomenon is fully explained (normal sublayer `mut_wall = 0` + incomplete 250-iter transient lag), and the `h5e5` spurious `0.00912` tripping jump is eliminated (`0.00605`).
- However, `AoA = 10.12°` remains unconverged and oscillatory (`tailCts = 40.35–81.70`, GCI invalid) due to suction-peak laminar separation under steep APG (`lambdaTheta = 0`) and slow steady SIMPLE bubble recovery, so physical qualification remains `NOT_PROVEN` and `productionCapable` remains `false`.
