# SECP-PHASE4-CFD-ENERGY-UNPROVEN-CLOSURE-AND-INDEPENDENT-PHYSICAL-QUALIFICATION-001

**Verdict:** `PARTIAL — NUMERICAL CLOSURE VERIFIED, PHYSICAL QUALIFICATION INCOMPLETE`  
**Generated:** `2026-12-25T00:49:10-08:00`  
**Solver Modified:** `false` (`Fvm3DNavierStokesSolver.ts`, `Gate350*`, `ProductionArtifactValidator.ts` remain untouched)  
**Defaults Preserved:** `productionCapable = false`, `upwindScheme = FIRST_ORDER_UPWIND`, no relaxed tolerances

---

## 1. Forensic Explanation of Prior Turn's 3 Failed Commands

1. `git status -s && git diff ...` → exit `128`: No `.git` directory exists in the workspace (not a code or test failure).
2. `npx vitest run src/engine/simulation/__tests__/SimulationAuthority.test.ts src/engine/cfd3d/__tests__/CFDCADPipeline.test.ts` → exit `1`: Wrong paths passed. Actual paths (`src/engine/crossdomain/__tests__/SimulationAuthority.test.ts` and `src/engine/cad-kernel/cfd/__tests__/CFDCADPipeline.test.ts`) subsequently ran cleanly (`2/2 files, 4/4 tests`, exit `0`).
3. `find src -name "*SimulationAuthority*" ...` → HTTP `429 RESOURCE_EXHAUSTED` transient control-plane error; retried with `grep -rnE ... -l`, exit `0`.

---

## 2. P0 — `TC-CFD-B03` Energy Verification & Independent Quantitative Ledger

### Root Cause of `UNPROVEN`
- **Primary:** `Fvm3DNavierStokesSolver` is strictly **isothermal incompressible** (no temperature, enthalpy, conductivity, or buoyancy PDE). `EnergyEquationAdapter.assemble()` is an empty stub, and `EnergyEquationSolver.ts` is uncoupled.
- **Gate Contract:** `HardAcceptanceGate174` check `G174-C04` explicitly enforces `scores.energyConservationScore === 0 && unprovenCount >= 1`. `TC-CFD-B03` must remain `UNPROVEN` for thermal energy.
- **Secondary Gaps:** (a) `TC-CFD-B03` runs `maxIterations = 20 < effectiveMinIterations = 30`, guaranteeing non-convergence; (b) `CFDConservationAuditor.auditEnergyConservation()` returned qualitative `UNPROVEN` with zero quantitative mechanical energy metrics.

### Independent Quantitative Ledger (`IndependentEnergyLedgerAuditor.ts`)
Built directly on raw `FvmMesh3D` and `CfdSolution3D` fields without reusing `ConservationEnforcementEngine`. Includes SHA-256 integrity hashing and fail-closed `validateEnergyLedger()` (hardened to require **both** `thermalEquationCoupled === true` and `thermalStatus === 'VERIFIED'` before allowing `qualificationAccepted` when thermal closure is required).

#### Exact `TC-CFD-B03` (`6×4×2`, `maxIterations=20`)
- Solver status: `converged=false`, `numericalStatus='SENSITIVE'`, `terminationReason='MAX_ITERATIONS_REACHED'`
- Continuity `4.2873e-15` (PASS), Momentum `1.9077e-5` (PASS), Velocity `1.2287e-5` (PASS), Pressure (PASS), Force stability (FAIL), Turbulence (PASS)
- Mechanical energy ledger (W):
  - `inletKineticEnergyW = 0.00098000`, `outletKineticEnergyW = 0.00130219`, `netKineticEnergyFluxW = -0.00032219`
  - `inletPressureWorkCellCenterW = 0.00469050` (`inletPressureWorkExtrapolatedW = 0.00531216`), `outletPressureWorkW = 0`
  - `wallShearPowerTotalW = 0.00314221`, `movingWallPowerInputW = 0`
  - `interiorMolecularDissipationW = 0.00107427`, `totalEffectiveDissipationCellCenterW = 0.00421648`
  - `volumetricSourcesW = 0`, `volumetricSinksW = 0`, `storageRateW = 0`
  - `mechanicalResidualW = 0.00015183` (**`3.237%`** cell-center; **`14.561%`** extrapolated `p_in`)
- Thermal ledger: `thermalEquationCoupled = false`, `thermalStatus = 'UNPROVEN'`
- Validation: `verifyIntegrityHash=true` → `valid=true`; `requireThermalClosure=true` → `valid=false` (`THERMAL_ENERGY_CLOSURE_REQUIRED_BUT_UNPROVEN`).

#### `TC-CFD-B03` Mesh Refinement (`maxIterations=200`)

| Mesh | Cells | Converged | Iters | Cont L1 | Mom Linf | ΔP (Pa) | Mass Err (%) | Mech Err cell-ctr (%) | Mech Err extrap p (%) | Note |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---|
| `6×4×2` | 48 | true | 30 | `1.5459e-16` | `3.1073e-7` | `2.9314` | `0.0` | `3.233%` | `14.559%` | — |
| `12×8×2` | 192 | **false** | 200 | `2.5471e-16` | `1.6595e-16` | `3.3400` | `5.93e-12` | `3.047%` | `11.763%` | `DEF-EUC-01` false PCG `BREAKDOWN` |
| `18×12×2` | 432 | true | 30 | `7.1386e-17` | `5.6410e-7` | `3.4238` | `4.43e-14` | `2.833%` | `10.488%` | — |

#### Moving-Wall Mechanical Energy Fix (Independent Auditor vs Legacy Engine)
- **Planar Couette `16×16×1`:** `movingWallPowerInputW = 0.0005000000000003141 W`, `wallShearPower = 0.0000312500000000381 W`, `intMolDiss = 0.00046874999999996204 W`, `residual = 1.017e-15 W` (**`2.034e-10%`**). Legacy `ConservationEnforcementEngine`: **`99.9999999998594%` → `REJECT`** (`DEF-EUC-02`).
- **Lid-Driven Cavity `20×20×1`:** `movingWallPower = 0.00147274 W`, `wallShearPower = 0.00083059 W`, `intMolDiss = 0.00045032 W`, `residual = 0.00019183 W` (**`13.025%`**, down from `100%` in legacy engine).

#### Uncoupled `EnergyEquationSolver.assembleAndSolve` Checks
- `1D conduction Lx=1.0m`: `converged=true`, `maxAbsErrorK=6.52e-11`, `energyIn=20.0`, `energyOut=20.0`, `relImb=3.51e-12`.
- `1D conduction Lx=0.4m`: `converged=true`, `maxAbsErrorK=3.13e-11`, `energyIn=50.0`, `energyOut=50.0`, `relImb=1.71e-12` (only passes because `boundaryType === 'OUTLET'` short-circuits hardcoded `x > 1.0 - 1e-4`, `DEF-EUC-03`).
- `negativeSink (-5000 W/m³)`: `energyIn=-4.69e-11`, `energyOut=0`, `relImb=4.69e-11` (line 555 misclassifies negative sink into `energyIn`, `DEF-EUC-03`).

---

## 3. P1 — Independent Quantitative Qualification Matrix

| Case | Reference | Mesh / Config | Observable & Rel Error | GCI (`Fs=1.25`) | Classification |
|---|---|---|---|---|---|
| 2D Plane Poiseuille (`Re_H=20`, `SYMMETRY` Z) | Exact analytical (`Uc=1.5`, `dpdx=3.0`) | `16×8×1` / `32×16×1` / `48×24×1` | `Uc`: `3.030%` → `0.784%` → `0.384%`; `dpdx`: `3.030%` → `0.759%` → `0.273%` | `Uc`: `p=2.0677`, `GCI_fine=0.3819%`, `AR=1.0040`; `dpdx`: `p=1.7603`, `GCI_fine=0.5841%`, `AR=1.0049` | `VERIFIED AGAINST REFERENCE` |
| 3D Rectangular Duct 2:1 (`Re_H=20`, `WALL` Z) | Shah & London (1978) (`Uc/Ub=1.9918`) | `20×10×5` / `30×15×6` | `Uc=1.8651` (`6.363%`) / `1.8665` (`6.289%`); `mechErr=1.147%` / `1.086%` | — | `VERIFIED NUMERICAL PROPERTY` |
| Planar Couette (`Re_H=61.25`) | Exact linear shear (`tauW=0.02 Pa`) | `8×8×1` / `16×16×1` / `24×24×1` | `tauErr`: `7.41e-12%` / `6.28e-11%` / `0.00100%`; `converged=false` (`DEF-EUC-01`) | — | `VERIFIED NUMERICAL PROPERTY` |
| Lid-Driven Cavity (`Re=100`, `SYMMETRY` Z) | Ghia, Ghia & Shin (1982) (`minU=-0.21090`) | `10×10×1` / `20×20×1` / `30×30×1` | `minU`: `-0.1484` / `-0.1755` / `-0.1863` (`L2`: `18.74%` / `12.16%` / `9.06%`); `converged=false` | `p=0.6952`, `GCI_fine=22.222%`, `AR=1.0614` | `UNPROVEN` |
| Turbulent SST Channel (`Re_H=50,011`, `L/H=60`, `FOU`) | Dean (1978) (`Cf=0.0048815`, `Uc/Ub=1.1290`) | `LogLaw 32×16` (`y+=76.09`) / `LogLaw 32×32` (`y+=38.13`) / `LowRe 32×40` (`y+=0.90`) | `Cf`: `-2.745%` / `-2.297%` / `-6.326%`; `mechErr`: `0.225%` / `0.244%` / `0.732%`; `tkeErr`: `0.055%` / `0.191%` / `0.212%` | — | `VERIFIED AGAINST REFERENCE` |
| `TC-CFD-B03` thermal, `NACA 0012`, `ZPG Flat Plate`, `BFS`, `Low-Re 3D y+≈0.1` | Published benchmarks | — | Blocked by uncoupled thermal PDE or `DEF-EUC-04` | — | `UNPROVEN` |

---

## 4. P2 — Independent Adversarial Review & Defect Register

- **Pressure cannot mask momentum/turbulence failure (`P2-1`):** Verified (`poissonConverged=true`, `relRes<1e-8`, `contL1<1e-4`, while `momentumPassed=false`, `turbulencePassed=false`, `converged=false`, `numericalStatus=SENSITIVE`).
- **Energy residual cannot be omitted (`P0-3`):** Verified — missing ledger, omitted residual, `NaN` storage rate, forged zero residual, fabricated `thermalStatus='VERIFIED'`, and tampered hash are all rejected.
- **Mesh refinement preserves physical BCs (`P2-3`):** Verified — `kInlet`, `omegaInlet`, and mass inflow rate invariant (`<1e-12`).
- **Provenance ≠ physical correctness (`P2-4`):** Verified — valid `externalTrustVerified` provenance does not force `converged=true` or `STABLE`.

### Open Verified Defects (Solver Unmodified by Design)
- **`DEF-EUC-01` (HIGH) — `PressurePoissonIc0Pcg.ts` (lines 170, 298):** `bpNorm <= 1e-18` vs `rzOld <= 1e-30` mismatch triggers false `BREAKDOWN` / `ILL_CONDITIONED` at machine-zero residuals.
- **`DEF-EUC-02` (HIGH) — `ConservationEnforcementEngine.ts`:** Omits moving-wall power `F_{wall->fluid} · U_wall`, rejecting exact Couette (`99.9999999998594%` false error) and Cavity (`100%`).
- **`DEF-EUC-03` (MEDIUM) — `EnergyEquationSolver.ts` (lines 338–339, 555):** Hardcodes `fCentroid.x > 1.0 - 1e-4` and adds negative volumetric sinks into `energyIn`.
- **`DEF-EUC-04` (HIGH) — Benchmark Suite:** `BackwardFacingStepBenchmark.ts` lacks step geometry; `ZpgFlatPlateBenchmark.ts` uses `bcSide='WALL'` (closed channel); `Naca0012SstBenchmark.ts` & `LidDrivenCavityBenchmark.ts` derive `convergenceReached` from iteration count instead of `solution.converged`; `Naca0012SstBenchmark.ts` hashes `cells.slice(0, 10)`.

---

## 5. Verification Results

- **Vitest (`Phase4CfdEnergyUnprovenClosure001.test.ts`):** `1/1` files, **`8/8` tests PASSED**, exit `0` (`40.58s`).
- **Typecheck / Lint (`lint_applet` → `timeout 120 tsc --noEmit`):** **PASSED**.
- **Production Build (`compile_applet`):** **PASSED** (`Build succeeded - the applet is compiled`). Note: an earlier concurrent run timed out under parallel CPU contention with Vitest and redundant `tsc`; clean co-executed `compile_applet` + `lint_applet` both succeeded.

---

## 6. SHA-256 Integrity Manifest

```text
5b08b51d2865446b64e4cde8ae7d289d86180976891e40c901ab93b9b5521b16  src/engine/certification/HardAcceptanceGate350.ts
24830c5a471d5fa3cc6408cf34797349c98ba3ec0ea5f6378ad0043509e44ca7  src/engine/certification/Gate350RealNodeBindings.ts
8fc76b74124e36b88729773f0eae716fc03881ab179ecf185e8a35d7c1b99c05  src/engine/certification/Gate350P0CriticalBindings.ts
3c10ba76ded5ce910db303fb93817c51d2b23801a6cc58bed9f51ffdf62153da  src/engine/certification/Gate350P1RealBindings.ts
3644a6b9de3472b2ca6f95ce969613a38753c2d49bb63a8c4a2cb5e1a86f4c71  src/engine/release/ProductionArtifactValidator.ts
e25b67d5578cdff3fda099c71097bb30dee503b3a37db001b6514cf400588433  src/engine/benchmark/cfd/IndependentEnergyLedgerAuditor.ts
294bedc1440e2cbf8efd7842b8a2ebd5ed4387b59bc5c94562ce155e998743c8  src/engine/validation/__tests__/Phase4CfdEnergyUnprovenClosure001.test.ts
eeb8949f1cfa9210e986740d0a68fa2b91c243a145599a017b5d1f82508bdafe  src/engine/benchmark/cfd/CFDBenchmarkCaseRegistry.ts
8e6d8d85155678629c5dd697ccb568aa48b093faf16b8ccb9f7b026e586d7666  src/engine/benchmark/cfd/CFDConservationAuditor.ts
3c934d7b0195bcdbc5aa3860e3570fb07916b39fdbd557eaced0710d7bd25f9b  src/engine/benchmark/cfd/CFDRunner.ts
6b3f25a2b0731df212ac2e98e97f37577647112c5b1cb6a3085c35b83d9b7f4c  src/engine/benchmark/cfd/HardAcceptanceGate174.ts
09a44426c979d5c9cca3e65366a2b2805f00b6785e6ce2c8db4ed2ecd6b1bfb5  src/engine/cfd3d/fvm/PressurePoissonIc0Pcg.ts
a76827473bf21375ad5f3aa9a3ecaace008aabdfb22efa4e31c54e84a8313287  src/engine/cfd3d/conservation/enforcement/ConservationEnforcementEngine.ts
9a5cbab61fc7308878af400aead40b9f056b2f4dfa28d4bef8660f19e4e8fa52  src/engine/cfd3d/solvers/thermal/EnergyEquationSolver.ts
81e65913447bee052d6fe42692c8b858b1241b5309fec1f155537fa9603f5ad0  src/engine/cfd3d/Fvm3DNavierStokesSolver.ts
```
