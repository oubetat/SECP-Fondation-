# SECP Phase 4 CFD — Mission M035 Final Report

**Mission:** M035 — Solver Defect Remediation, Outer-Loop Acceleration & Physical Reference Validation  
**Predecessor:** M034 (`DIAGNOSTICALLY_INCOMPLETE — HOLD_FOR_EVIDENCE`, unmodified on disk)

## Independent Statuses (Track D)

| Axis | Status | Basis |
| --- | --- | --- |
| **Mission Remediation Verdict** | `REMEDIATION_VERIFIED` | All 4 Track A defects reproduced before patch, fixed with minimal surgical changes, and verified live (`M35-01..M35-06` 6/6 pass, `M33-01..04` 4/4 pass, `M34-01..03` 3/3 pass, `M30–32` & mesh tests 35/35 pass, `tsc --noEmit` exit `0`, `lint_applet` exit `0`, `compile_applet` succeeded). Expected `M34-04` byte-count delta (`237215 !== 232690`) and environment disclosures (`.git` absent, container recycle) recorded explicitly. |
| **Performance Status** | `PERFORMANCE_VERIFIED` | Pre-recycle 3-run benchmarks across `30×30`, `40×39`, `52×51`, and `68×66` measured `1.897×`–`2.404×` median speedup with exact `0` deltas on forces, residuals, and residual histories (IEEE-754 `(effMu * eMag) / dMag` order preserved). Post-recycle live sanity check confirmed `30×30` 50-iter `9491.52 ms` (cold repeat hash match `true`) and `40×39` 50-iter `17000.5 ms`. |
| **Physical-Validation Status** | `PHYSICAL_VALIDATION_NOT_PASSED` | At `Re = 6e6`, `AoA = 0°` `40×39` `CD = 0.009432` (`+17.16%` above Ladson 1988 mid `0.00805`, outside `[0.0078, 0.0083]`) with trailing-edge `Cp` deficit (`cfdTE = -0.232` vs `expTE = +0.097`). `AoA = 4°` reference tap table is `INPUT_MISSING`. `AoA = 10°` `40×39` did not converge within 160 iters (`CD = 0.058635`, `+392.7%` vs Ladson `0.0119`). `productionCapable = false`, `physicalQualification = 'NOT_PROVEN'`. |

---

## Track A — Solver Defect Remediation

1. **P0 `solve()` Parameter Binding & Falsy `||` Defaults (`Fvm3DNavierStokesSolver.ts`):**
   - Overload 1 `(binding, config, bcSpec)` previously dropped argument 3 (`bcSpec`); now bound so `inletVelocityMS` is applied to `INLET` faces. Verified by `M35-01`: throws `MISSING_INLET_BOUNDARY_VELOCITY` without arg 3, binds cleanly with arg 3.
   - Added `normalizeSolverConfig(rawCfg)` using nullish coalescing (`??`) so explicit `0` tolerances/relaxation are preserved instead of shadowed by `||`.
   - Before patch: `momentumTol: 0` reported `0.0001`. After patch: reported **`0`**.
2. **`limiters.pressureClamped` Gating (`Fvm3DTypes.ts`, `Fvm3DNavierStokesSolver.ts`):**
   - Previously dead counter with zero increments. Default SIMPLE pressure update remains unclamped (truthfully reporting `0` without changing default physics).
   - Added optional `pressureLimits?: { minPa: number; maxPa: number }` validated fail-closed (`[CFD_INVALID_PRESSURE_LIMITS]`). When configured, clamps `p[c]`, increments `limiters.pressureClamped`, and marks `steadyConvergenceAudit.checks.zeroVelocityOrPressureClipping = false` (`M35-02`).
3. **`eps` Update Under `SST_K_OMEGA` (`Fvm3DNavierStokesSolver.ts`):**
   - Before patch: `eps` remained frozen at `inletTurb.epsInlet = 0.7593750000000004` (`maxRelErrVsBetaStarKOmega = 12157.873392375792`).
   - After patch: updated per cell via `eps[c] = SstKomegaConstants.betaStar * relaxedK * relaxedOmega`.
   - Verified post-recycle live: `30×30` `eps = [1.1615027055512941e-7, 0.6453905601176364]`, `maxEpsRelErr = 0`; `40×39` `eps = [6.327963399626945e-8, 0.9420052170946531]`, `maxEpsRelErr = 0` (`M35-03`).
4. **Stack-Unsafe `Math.min/max(...arr)` Spreads (`Fvm3DNavierStokesSolver.ts`):**
   - Replaced all spread reductions with bounded `computeMinMax(arr)`. `grep -nE 'Math\.(min|max)\(\.\.\.'` returns `ZERO_SPREAD_CALLS` (`M35-04`).

---

## Track B — Outer-Loop Acceleration & Parity

Changes (zero-math-change, deterministic):
- Precomputed CSR momentum adjacency in exact `cell.faceIds` order, keeping `momNbEMag` and `momNbDMag` separate so `(effMu * eMag) / dMag` preserves IEEE-754 rounding order.
- Hoisted `sstModel`, `sstModelIdentity`, `sstGsSolver`, `sstLinConfig`, and material properties outside the outer loop; reused outer-loop buffers and typed `lastProduction`/`lastDissipation` as `readonly number[]` (cloned once at return).
- Passed precomputed `internalGeomByFace: internalDiffGeom` to all `computeWeightedScalarGradients` calls and reused ping-pong buffers across the 8 skewness-correction passes in `ScalarTransportDiscretizer.ts`.

### Pre-Recycle 3-Run Baseline vs Post-Patch Benchmark (Same Hardware, Identical Code Logic)

| Mesh (Cells, Iters) | Baseline Median ± Std (ms) | Post-Patch Median ± Std (ms) | Speedup | Max Flow/Force/Residual Delta |
| --- | ---: | ---: | ---: | ---: |
| `30×30` (930, 50) | `16876.15 ± 336.42` `[17223.08, 16876.15, 16402.29]` | `8895.61 ± 367.66` `[9621.84, 8895.61, 8797.51]` | **`1.897×`** | `0` |
| `40×39` (1599, 50) | `32227.61 ± 470.66` `[31687.04, 32227.61, 32839.19]` | `16790.16 ± 281.31` `[16790.16, 16891.24, 16250.4]` | **`1.919×`** | `0` |
| `52×51` (2703, 30) | `38591.21 ± 973.14` `[40600.17, 38484.59, 38591.21]` | `18881.13 ± 568.07` `[19611.85, 18220.97, 18881.13]` | **`2.044×`** | `0` |
| `68×66` (4554, 15) | `38393.02 ± 949.18` `[39676.59, 38393.02, 37355.94]` | `15972.14 ± 1681.62` `[19490.73, 15876.72, 15972.14]` | **`2.404×`** | `0` |

### Post-Recycle Live Sanity Verification (Current Container Bytes)

- `30×30` (`AoA=4°`, 50 iters): `9491.52 ms`, `hash = 93768af6b8195d2b689aaa17c1345ed9e5f463531bf9d0cd0b4a3458417d902f`, cold repeat hash match = **`true`**.
- `40×39` (`AoA=4°`, 50 iters): `17000.5 ms`, `hash = c148c62a0c748fd16430336a87bdd9b038ffa86e7f9ea5f92478543228e9ab46`.
- Note: Warm start (25+25) resets `faceFluxes` and outer `iter=1`; pre-recycle cold-vs-warm deltas were `dCL = 0.002655`, `dCD = 0.000592`.
- Baseline CPU profile (`40×39`, 20 iters, 16,454 samples, `672.3 ms/iter`): `solve()` GS/face loops 4,331 samples, `computeWeightedScalarGradients` 1,293 samples, GC 682 samples, `solvePressurePoissonIc0Pcg` 415 samples, `assembleWithDiagnostics` 339 samples, `decomposeInternalFaceDiffusionGeometry` 198 samples, `sst.assemble` `1,229.5 ms` (`9.1%`).

---

## Track C — Physical Reference Validation (Separated from Numerical Verification)

Case setup: `Re = 6e6`, `SST_K_OMEGA`, `AUTOMATIC_ALL_YPLUS`, `LINEAR_UPWIND`.
- `LADSON_1988_NACA0012.surfaceCpTapTableStatus = 'INPUT_MISSING'`
- `GREGORY_OREILLY_1970_NACA0012.surfaceCpTapTableStatus = 'INPUT_MISSING'`

| Case | Status | CFD CL | CFD CD (`cdP` / `cdV` / `cdP_teBase`) | Reference Comparison |
| --- | --- | ---: | --- | --- |
| `AoA=0°`, `30×30` (92 iters) | Converged | `-1.41e-5` | `0.010052` (`0.003450` / `0.006602` / `-0.001658`) | `+24.87%` vs Ladson 1988 mid `0.00805` (`[0.0078, 0.0083]`) |
| `AoA=0°`, `40×39` (116 iters) | Converged | `-4.49e-6` | `0.009432` (`0.002742` / `0.006690` / `-0.001319`) | `+17.16%` vs Ladson mid `0.00805` (`cdWithinBand: false`). `y+=[0.038, 153.19]` (mean `101.42`). Upper `Cp` vs TM-100526 (`M=0.3, AR=1.333`, 23 taps): `rmseCp=0.0403` (PG `0.0492`), `maxAbsDeltaCp=0.1046`, `cfdTE=-0.232` vs `expTE=+0.097`. Lower `Cp`: `rmseCp=0.0199` (PG `0.0289`), `maxAbsDeltaCp=0.0579`, `cfdTE=+0.173` vs `expTE=+0.101`. Upper `Cp` vs Gregory R&M 3726 (`Re=2.88e6`, `REFERENCE_CONDITION_MISMATCH`): `rmseCp=0.1007`, `maxAbsDeltaCp=0.4061`. |
| `AoA=4°`, `40×39` (139 iters) | Converged | `0.46226` | `0.012402` (`0.006014` / `0.006388` / `-0.000951`) | **`INPUT_MISSING`** (no verbatim Ladson 1988 or NASA TMR tap table at `4.0°`). |
| `AoA=10°`, `40×39` (160 iters) | **Not converged** | `1.00139` | `0.058635` (`cdP=0.055155`) | `CL` `-6.85%` vs Ladson `1.075`; `CD` `+392.7%` vs Ladson `0.0119`; upper `Cp` `rmseCp=0.2406` vs TM-100526 (`cfdTE=-0.846` vs `expTE=+0.087`), `0.4612` vs Gregory R&M 3726. |

---

## Regression & Build Matrix (Live Post-Recycle Execution)

| Command / Check | Result | Exit Code | Notes |
| --- | --- | ---: | --- |
| `timeout 120 npx tsc --noEmit` | PASS | `0` | Clean TypeScript check across entire workspace |
| `compile_applet` | PASS | `0` | `Build succeeded - the applet is compiled` |
| `lint_applet` | PASS | `0` | `Linting completed successfully` (`$ timeout 120 tsc --noEmit`) |
| `Phase4Mission035Remediation.test.ts` | PASS (`6/6`) | `0` | `19.65s` |
| `Phase4Mission033TrueClosure.test.ts` | PASS (`4/4`) | `0` | `71.20s` (vs `128.7s` pre-M035 baseline) |
| `Phase4Mission034DragGciClosure.test.ts` | `3/4` (`M34-04` expected fail) | `1` | `180.35s` (vs `297.6s` baseline); `M34-04` asserts historical M033 byte count `232690` vs patched `237215` — frozen M034 test/manifest left untouched |
| `Naca0012AdversarialVV`, `M030`, `M031`, `M032`, 5 mesh tests | PASS (`6/6` files, `35/35` tests) | `0` | `3.29s` |
| `Phase4Mission020RepairVerification.test.ts -t 'M20-C01'` | `TIMEOUT_90S` | `124` | Capped legacy long-running test; pre-existing |
| `Phase4Mission021ClosureVerification.test.ts -t 'M21-03'` | FAIL (legacy fixture) | `1` | `GciEngine.evaluateStrictContract(cleanInput).validated` returned `false` at line 507 because legacy M021 fixture omits `formalOrder` (strict contract from M030/M031); `GciEngine.ts` unmodified |

## Failure & Incident Ledger

1. **Pre-recycle container recycle (`DEADLINE_EXCEEDED`):** Running legacy `M20-C01` concurrently with `compile_applet`/`lint_applet` caused a sandbox recycle to pre-M035 state. Remediated by re-applying all 4 M035 files cleanly and running all verification serially.
2. **Initial post-recycle `tsc` errors (fixed before final tests):** `readonly number[]` assignment for `lastProduction`/`lastDissipation`, `null` vs `undefined` in `internalGeomByFace`, and optional chaining on `convergenceAudit?.` in `Phase4Mission035Remediation.test.ts`. Fixed cleanly; final `tsc --noEmit` exit `0`.
3. **Earlier transient sanity-script path/property typos (fixed):** `/tmp/m035_sanity.ts` required absolute imports, `initializeAuthorityHandshake()`, `generateOGridWithReport`, and `sol.velocity.u`/`sol.pressure`/`sol.turbulence.epsilon`. Fixed and deleted after completion.
4. **`.git` absent:** No `git status`/`git diff` possible in this container; integrity verified strictly via SHA-256 hashes and byte counts.
5. **Earlier `lint_applet` note:** Pre-recycle `lint_applet` reported missing `"lint"` script once; post-recycle `lint_applet` ran `$ timeout 120 tsc --noEmit` and completed cleanly.

## Frozen Invariants

- `productionCapable = false`
- `physicalQualification = 'NOT_PROVEN'`
- `thermalQualification = 'UNPROVEN'`
- `defaultConvectionScheme = 'FIRST_ORDER_UPWIND'`
