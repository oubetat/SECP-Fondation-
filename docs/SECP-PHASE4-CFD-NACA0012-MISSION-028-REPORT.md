# SECP-PHASE4-CFD — MISSION M028 REPORT
**SST Farfield Boundary Audit, Discretization Consistency & Drag Root-Cause Investigation**

- **Baseline:** M027 (`NUMERICAL_CLOSURE_PARTIAL`)
- **Final Verdict:** `M028_REMEDIATION_VERIFIED` *(Targeted numerical remediation & root-cause verification only; does NOT grant physical or production certification)*
- **Frozen Invariants Preserved:** `productionCapable = false`, `physicalQualification = NOT_PROVEN`, `thermalQualification = UNPROVEN`, `gciValidity = INVALID`
- **Default Solver Settings Preserved:** `FIRST_ORDER_UPWIND`, `LOG_LAW_WALL_FUNCTIONS`, `STEADY_SIMPLE`

---

## 1. Workstream Findings & Remediations

### M028-01 — SST `FARFIELD` / `PRESSURE_FARFIELD` Boundary Audit (`DEFECT_CONFIRMED_AND_PATCHED_VERIFIED`)
- **Finding:** `AirfoilMeshGenerator` O-grids split outer faces into `INLET`/`OUTLET` (0 `FARFIELD` faces), leaving M027 O-grid solutions unaffected. However, on meshes carrying `FARFIELD` or `PRESSURE_FARFIELD` boundaries, `Fvm3DNavierStokesSolver` treated outflow faces as `NEUMANN_ZERO`, whereas `SstKomegaModel` forced `DIRICHLET` (`inletK`/`inletOmega`) on **all** farfield faces, and `ScalarTransportDiscretizer` read `face.u_bc` on outflow faces instead of `config.u[owner]`.
- **Surgical Patches (Zero temporary or unrelated edits):**
  1. `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts` (lines 507, 530, 680–706): Routes `FARFIELD`/`PRESSURE_FARFIELD` outflow faces (`(u · n) > 1e-9`) to `NEUMANN_ZERO` without Dirichlet `k`/`omega` overrides.
  2. `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` (lines 2333–2339): Passes `farfieldVelocity` to `sstModel.assembleTransportEquationsDetailed`.
  3. `src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts` (lines 586–602): Uses `config.u[owner]` for convective flux on non-wall `NEUMANN_ZERO` outflow/farfield-outflow faces (`OUTLET`, `PRESSURE_OUTLET`, `FARFIELD`, `PRESSURE_FARFIELD`).
- **Verification:**
  - `+x` and `-x` flow reversals on `FARFIELD` and `PRESSURE_FARFIELD` match `INLET/OUTLET` bitwise (`maxRhsDiff = 0`, `maxDiagDiff = 0`) and preserve positive outflow gradient reconstruction.
  - Zero-flow (`u = 0`) and tangential (`u · n = 0`) on `FARFIELD` / `PRESSURE_FARFIELD` evaluate cleanly without NaN (`DIRICHLET`, zero convective flux), explicit face-normal flip (`n -> -n`) cleanly toggles `NEUMANN_ZERO <-> DIRICHLET`, and mixed `INLET + OUTLET + WALL + WALL_NO_SLIP` meshes remain bitwise unaffected.
  - `G1 (32×30, AoA = 0°)` relabeled `FARFIELD` matches `INLET/OUTLET` bitwise across all solved fields (`u, v, w, p, k, omega, nut` `maxAbsDiff = 0`, `forceStateHash` identical, `Cd = 0.01212460183562272`, `117` iters), preserving M027 hash `5b28245a2ac8a6be9c7f9bc570f8e6106552177c3af521f1ed9920d48ce916b3`.

### M028-02 — Discretization Consistency (`VERIFIED_INTENTIONAL_STABILIZATION_RETAINED`)
- `Mom=LUW + SST=FOU` (baseline): **CONVERGED in 117 iters**, `Cd = 0.012125` (`CD_p = 0.005648`, `CD_v = 0.006477`).
- `Mom=LUW + SST=TVD(VAN_LEER)` (isolated): **TURBULENCE_INSTABILITY (250 iters)**, `Cd = 0.012102` (`-0.19%`), `224` TVD-limited faces.
- `Mom=TVD + SST=TVD(VAN_LEER)`: **TURBULENCE_INSTABILITY (250 iters)**, `Cd = 0.014507` (`+19.65%`).
- `FIRST_ORDER_UPWIND` for `k, ω` under `LINEAR_UPWIND` momentum (`Fvm3DNavierStokesSolver.ts:2329`) is retained as intentional stabilization; TVD is **not** promoted.

### M028-03 — `AoA = 0°` Drag Root-Cause vs Ladson `0.00805` (`ROOT_CAUSE_DECOMPOSED_AND_VERIFIED`)
Raw force & nondimensional decomposition (`q_ref * S_ref = 0.1225 N`, `alpha_nut = 0.05`, `Re = 6×10⁶`):
- `G1 (32×30, 990 cells, 197 iters)`: `CD = 0.012125` (`fxPressure = 6.9185e-4 N` [`CD_p = 0.005648`], `fxPressureTE = 6.113e-5 N` [`CD_p_TE = 0.000499`], `fxPressureBodyNoTE = 6.308e-4 N` [`CD_p_body = 0.005149`], `fxViscous = 7.9341e-4 N` [`CD_v = 0.006477`]), `Cf_wetted = 0.003173`.
- `G2 (40×36, 1476 cells, 215 iters)`: `CD = 0.010864` (`fxPressure = 5.2212e-4 N` [`CD_p = 0.004262`], `fxPressureTE = 6.738e-5 N` [`CD_p_TE = 0.000550`], `fxPressureBodyNoTE = 4.548e-4 N` [`CD_p_body = 0.003713`], `fxViscous = 8.0869e-4 N` [`CD_v = 0.006602`]), `Cf_wetted = 0.003234`.
- `G3 (48×44, 2156 cells, 232 iters)`: `CD = 0.010402` (`fxPressure = 4.5619e-4 N` [`CD_p = 0.003724`], `fxPressureTE = 7.632e-5 N` [`CD_p_TE = 0.000623`], `fxPressureBodyNoTE = 3.800e-4 N` [`CD_p_body = 0.003102`], `fxViscous = 8.1806e-4 N` [`CD_v = 0.006678`]), `Cf_wetted = 0.003271` (**+0.21%** vs Schlichting `0.003264`), zero reversed wall faces, wall closure `~2.3e-18`.
- **Conclusion:** Nearly 100% of the `+0.00235` excess over Ladson (`0.00805`) comes from pressure drag (**26.5%** blunt TE base `trailingEdgeGapFraction = 0.0025`; **73.5%** coarse O-grid body pressure & cell-center wall pressure `p[owner]`). Root-cause attribution is **not** experimental validation (`LADSON_1988_NACA0012.surfaceCpTapTableStatus = INPUT_MISSING`).
- `m96 (96×56, 5432 cells)` benchmarked at `13.28s / 3 iters` (~`1107s` projected for 250 iters) — infeasible within tool timeout; no full `m96` solve fabricated.

### M028-04 — `alpha_nut` Provenance (`VERIFIED`)
- `Fvm3DTypes.ts:131` comment (`1.0`) is stale; `Fvm3DNavierStokesSolver.ts:2649` runtime fallback is `0.3`; M018–M027 studies explicitly pass `0.05`; `M27-01` explicitly passes `0.2` (`Cd` agrees within `6.2e-9`).

### M028-05 — GCI & Mesh-Family Validity (`VERIFIED_GCI_INVALID_DOCUMENTED`)
- `G1/G2/G3` violates ASME V&V 20 self-similarity (anisotropic `N_s`/`N_n`, `h1` ratios `≠ r`, changing `g_eff`, fixed `trailingEdgeGapFraction`/`farFieldRadius`/`localizedWallSpacing`, shifting near-wall regimes). `GciEngine` returns `GCI_CONTRACT_FAIL`, `physicalCaseStatus = UNPROVEN`, and M027's `p = 4.8781 / 3.65%` is classified **`INVALID`** as an asymptotic proof.

---

## 2. Exact Verification & Regression Ledger
- `src/engine/validation/__tests__/Phase4Mission028TargetedRemediation.test.ts`: **6/6 PASS** (`116.42s`, `exitCode=0`)
- `src/engine/validation/__tests__/Phase4Mission027NumericalClosure.test.ts`: **8/8 PASS** (`218.08s`, `exitCode=0`)
- `src/engine/validation/__tests__/Phase4Mission026ProductionClosure.test.ts`: **6/6 PASS** (`exitCode=0`)
- `src/engine/validation/__tests__/Phase4Mission025MeshAcceptanceFailClosed.test.ts`: **7/7 PASS** (`exitCode=0`)
- `src/engine/validation/__tests__/Phase4CfdWallTreatmentAndRelaxationPatch006.test.ts`: **9/9 PASS** (`exitCode=0`)
- `src/engine/validation/__tests__/Phase4SstBoundedSecondOrder001.test.ts`: **9/9 PASS** (`exitCode=0`)
- `src/engine/validation/__tests__/Phase4SstEndToEndMms001.test.ts`: **7/7 PASS** (`exitCode=0`)
- `src/engine/validation/__tests__/Phase4SstWallBcRemediation001.test.ts`: **6/6 PASS** (`exitCode=0`)
- `src/engine/cfd3d/__tests__/SECP082AdversarialEngine.test.ts`: **5/5 PASS** (`exitCode=0`)
- `src/engine/validation/__tests__/Phase4CfdSstKomegaMathAudit003.test.ts`: **8/10 PASS, 2 FAIL** (`exitCode=1`, exact M025/M027 legacy baseline behavior)
- `npx tsc --noEmit`: **PASS (`exitCode=0`)**; `compile_applet`: **PASS**; ESLint: **`LINT_NOT_CONFIGURED`** (`package.json` `"lint": "timeout 120 tsc --noEmit"`).

## 3. SHA-256 Manifest
- `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts`: `8ab058d828be14314be46ac52e7a7d091245200eba4f672b1d21ac20cc7f696b` *(pre-M028: `3b83a792...`)*
- `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts`: `f135fa0c6697af3340a993feab054c6539aec0f9aa4361b0231766e4958ac2e8` *(pre-M028: `831f1260...`)*
- `src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts`: `3e6efa0bc4ec797d255b02dfd69f138aea110682045a03fcbca7d7addd636db9` *(pre-M028: `4ce5e57e...`)*
- `src/engine/validation/__tests__/Phase4Mission028TargetedRemediation.test.ts`: `0a55fb0e4c1869476f9b659e9c3af882a0240783b5d8bb57d6594f7b249f3b72`
