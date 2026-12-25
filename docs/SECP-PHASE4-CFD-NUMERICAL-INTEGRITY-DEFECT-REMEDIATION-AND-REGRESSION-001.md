# SECP-PHASE4-CFD-NUMERICAL-INTEGRITY-DEFECT-REMEDIATION-AND-REGRESSION-001

**Verdict:** `PARTIAL — NUMERICAL INTEGRITY DEFECTS REMEDIATED, INDEPENDENT PHYSICAL QUALIFICATION INCOMPLETE`  
**Generated:** `2026-12-25T01:04:30-08:00`  
**Invariants Preserved:** `productionCapable = false`, `upwindScheme = FIRST_ORDER_UPWIND`, `Gate350*` / `ProductionArtifactValidator.ts` / `Fvm3DNavierStokesSolver.ts` strictly read-only (SHA-256 unchanged), zero relaxed tolerances.

---

## 1. Forensics of Prior `Failed to build` & `Failed to run command` Events

- **Prior `compile_applet` timeout:** Caused strictly by parallel CPU contention (Vitest + redundant `tsc` + Vite build + lint running concurrently). In this mission, all verification stages ran sequentially and succeeded (`compile_applet` succeeded in `13s`, `lint_applet` passed, `npx tsc --noEmit` exited `0`).
- **Earlier `git` exit `128`:** Workspace has no `.git` directory; integrity is tracked via SHA-256 checksum manifest.
- **Earlier wrong test path exit `1` & HTTP `429`:** Resolved with exact paths and `grep`.

---

## 2. Defect Closure Matrix (`DEF-EUC-01` → `DEF-EUC-04`)

| Defect | Severity | File(s) | Status | Verified Before → After |
|---|---|---|---|---|
| **`DEF-EUC-01`** | HIGH | `PressurePoissonIc0Pcg.ts` | **REMEDIATED & VERIFIED** | Replaced unscaled `1e-18`/`1e-30` thresholds with exact **unit-norm RHS scaling** (`A y = rhs / ‖rhs‖₂`, `x = ‖rhs‖₂ y`), scale-invariant SPD/breakdown guards, and pre-preconditioner convergence exit. `TC-CFD-B03 12×8×2`: `false / ILL_CONDITIONED / 200 iters / BREAKDOWN` → **`true / STABLE / 30 iters / NONE`** (`contL1=3.899e-17`, `momLinf=5.340e-8`). `Couette 8×8×1`: `false / ILL_CONDITIONED` → **`true / STABLE / 37 iters / NONE`**. |
| **`DEF-EUC-02`** | HIGH | `ConservationEnforcementTypes.ts`, `ConservationEnforcementEngine.ts` | **REMEDIATED & VERIFIED** | Added `movingWallPowerInputW = Σ F_{wall→fluid} · U_wall` to mechanical & total-with-TKE energy balances and `workDone`. `Couette 16×16×1`: `99.9999999998594% / REJECT` → **`4.67e-8% / ACCEPT`** (`mwPowerW = 0.0005000000001880513 W`). Non-finite wall velocity still throws `NON_FINITE_WALL_SHEAR`; corrupted finite field returns `REJECT`. |
| **`DEF-EUC-03`** | MEDIUM | `EnergyEquationSolver.ts` | **REMEDIATED & VERIFIED** | Derived `domainXMin/domainXMax/domainXMid/domainXTol` dynamically from boundary face centroids (eliminating hardcoded `x > 1.0 - 1e-4`), and routed negative volumetric sinks (`Q_vol < 0`) to `energyOut`. `Lx=0.4m` & `2.5m` with `WALL` BCs match exact linear profile (`<1e-6 K`, `relImb < 1e-8`); `-5000 W/m³` sink keeps `energyIn >= 0`, `energyOut > 0`, `relImb < 1e-8`. |
| **`DEF-EUC-04`** | HIGH | `BackwardFacingStepBenchmark.ts`, `ZpgFlatPlateBenchmark.ts`, `Naca0012SstBenchmark.ts`, `LidDrivenCavityBenchmark.ts` | **REMEDIATED (code truthfulness & ZPG BC); BFS geometry still `NOT_PROVEN`** | BFS checks actual step geometry (`inletMinY - downstreamMinY > 0.25 H`) and refuses to pass a rectangular block (`NOT_PROVEN / UNSUPPORTED_GEOMETRY_NO_STEP`). ZPG applies `SYMMETRY` top farfield BC (open plate instead of closed channel). All 4 report true `solution.converged` and hash full mesh/velocity fields. |

---

## 3. Sequential Verification Evidence (P3)

1. **Focused Defect Tests** (`Phase4CfdNumericalIntegrityRemediation001.test.ts` + `Phase4CfdEnergyUnprovenClosure001.test.ts`): **exit `0` — `2/2` files, `14/14` tests PASSED** (`39.22s`).
2. **CFD Phase 4 & Thermal Regression Suite** (6 files): **exit `0` — `6/6` files, `47/47` tests PASSED** (`123.72s`).
3. **TypeScript Typecheck** (`npx tsc --noEmit`): **exit `0`**.
4. **Production Build** (`compile_applet`): **PASS** (`Build succeeded - the applet is compiled`).
5. **Lint Check** (`lint_applet` → `timeout 120 tsc --noEmit`): **PASS**.
6. **Independent Benchmark Validation** (`npx tsx`, exit `0`):
   - `TC-CFD-B03` runner: `verdict=UNPROVEN`, `energyStatus=UNPROVEN`, `massErr=1.328e-13%`
   - `TC-CFD-B03 12×8×2`: `converged=true`, `STABLE`, `30 iters`, `poissonReason=NONE`, `mechErr=3.047%`, `thermalStatus=UNPROVEN`
   - `TC-CFD-A02` Couette runner: `PASS`, `err=0.0000104%`
   - `Couette 16×16×1` CEE: `converged=true`, `STABLE`, `124 iters`, `ACCEPT`, `mwPowerW=0.0005000000001880513 W`, `relErr=4.67e-8%`
   - `BackwardFacingStepBenchmark`: `NOT_PROVEN`, `UNSUPPORTED_GEOMETRY_NO_STEP`, `passed=false`, `convergenceReached=true`
   - `ZpgFlatPlateBenchmark`: `NOT_PROVEN`, `computedCf=0.0041625`, `targetCf=0.00346`, `err=20.302%` (vs `20%` tol), `convergenceReached=true`

---

## 4. Remaining `UNPROVEN` Physical Qualification Items

- Coupled thermal energy conservation (`TC-CFD-B03`, solver remains isothermal incompressible).
- Genuine L-shaped multi-block Backward-Facing Step mesh & Driver & Seegmiller (1985) `Xr/H` validation.
- ZPG turbulent flat plate refined mesh convergence (`20.302%` Cf error on coarse `50×30` FOU mesh with corrected open `SYMMETRY` top BC).
- Lid-driven cavity `Re=100` (`GCI_fine = 22.222%` vs Ghia et al. 1982).
- NACA 0012 SST airfoil validation & Low-Re 3D turbulent channel `y+ ≈ 0.1` DNS qualification.

---

## 5. SHA-256 Checksum Manifest

```text
5b08b51d2865446b64e4cde8ae7d289d86180976891e40c901ab93b9b5521b16  src/engine/certification/HardAcceptanceGate350.ts
24830c5a471d5fa3cc6408cf34797349c98ba3ec0ea5f6378ad0043509e44ca7  src/engine/certification/Gate350RealNodeBindings.ts
8fc76b74124e36b88729773f0eae716fc03881ab179ecf185e8a35d7c1b99c05  src/engine/certification/Gate350P0CriticalBindings.ts
3c10ba76ded5ce910db303fb93817c51d2b23801a6cc58bed9f51ffdf62153da  src/engine/certification/Gate350P1RealBindings.ts
3644a6b9de3472b2ca6f95ce969613a38753c2d49bb63a8c4a2cb5e1a86f4c71  src/engine/release/ProductionArtifactValidator.ts
2ee3092bafdf785f3b80e26d7e00059ed5a6411fdd8debfdd9f88d19af4313ab  src/engine/cfd3d/fvm/PressurePoissonIc0Pcg.ts
297e7c5765081d540d94fec9d0881133a4715c0c1c6ec17e5f8e8f623c8e6337  src/engine/cfd3d/conservation/enforcement/ConservationEnforcementTypes.ts
98c33f0bd72fb86140b8288b93bc301f194a08663d7106cc9421bc479416d8af  src/engine/cfd3d/conservation/enforcement/ConservationEnforcementEngine.ts
39c1335643cab7b605057e4a02cc118671a7bf66127fe1d51a4e226d962103b4  src/engine/cfd3d/solvers/thermal/EnergyEquationSolver.ts
1a4d5317e701facca91105961dc2906e4ab5ed80768a2102fa1227c54e2aef5e  src/engine/cfd3d/benchmarks/BackwardFacingStepBenchmark.ts
e0ee0114c6b19339a6f198d619e414b6b795c89e0c912cd5ce7ab9a661e868a4  src/engine/cfd3d/benchmarks/ZpgFlatPlateBenchmark.ts
027026c60b5a1ec8818b06517cb50d0aa4dd6327270d1dcc3d71308de361b21d  src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts
832cad61058b26a4032ccc05aa7f46e0aa18997323d6d882de38dac23924dc45  src/engine/cfd3d/benchmarks/LidDrivenCavityBenchmark.ts
81e65913447bee052d6fe42692c8b858b1241b5309fec1f155537fa9603f5ad0  src/engine/cfd3d/Fvm3DNavierStokesSolver.ts
e25b67d5578cdff3fda099c71097bb30dee503b3a37db001b6514cf400588433  src/engine/benchmark/cfd/IndependentEnergyLedgerAuditor.ts
2ff7746db06be6dae37d8f5c60dd531938495bc43ffed54d45f31b229ecbe744  src/engine/validation/__tests__/Phase4CfdEnergyUnprovenClosure001.test.ts
df0f9a580ed0abf03b08aec50fd0c6b9869f9cd06010886ad0fb23b59d5df12b  src/engine/validation/__tests__/Phase4CfdNumericalIntegrityRemediation001.test.ts
```
