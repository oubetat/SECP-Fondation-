# SECP-PHASE4-SST-3D-MOMENTUM-CONSERVATION-AND-CONVERGENCE-REMEDIATION-001

- **Mission ID:** `SECP-PHASE4-SST-3D-MOMENTUM-CONSERVATION-AND-CONVERGENCE-REMEDIATION-001`
- **Generated At:** `2026-12-23T09:55:56Z`
- **Mission Verdict:** **`PARTIAL`** *(scoped strictly to this mission; does NOT certify SECP for production)*
- **Doctrine:** `TAMPER-EVIDENT AND FAIL-CLOSED` | `ZERO COSMETIC CLOSURE` | `READ-ONLY GATE350`
- **Production Authority:** `productionCapable = false` | `Gate350 = NOT_CERTIFIED (0/53, truthScore = 0, isProductionAuthoritative = false)`
- **Verification Matrix:** `docs/SECP-PHASE4-SST-3D-MOMENTUM-VERIFICATION-MATRIX-001.json`

---

## 1. Executive Summary

This mission investigated and remediated two concrete defects uncovered by the prior end-to-end SST audit (`SECP-PHASE4-SST-END-TO-END-MANUFACTURED-SOLUTION-AND-CONSERVATION-VERIFICATION-001`) without weakening any solver residual threshold, relaxing any conservation tolerance, clipping any Reynolds stress, or touching any protected certification file:

1. **Missing viscous momentum & dissipation accounting (`viscousForceN = 0`):** `Fvm3DNavierStokesSolver`, `RansMomentumAssembly`, and `MomentumFluxCalculator` already computed viscous fluxes, but `ConservationEnforcementEngine` hardcoded `viscousForceN = 0`, `fx/fy/fz_viscous = 0`, and `viscousDissipationW = 0`, while ignoring `face.p_bc` on `INLET`/`OUTLET` boundaries. It now computes finite-volume wall viscous traction using effective viscosity $\mu_{\text{eff}} = \mu + \mu_t$, honors `face.p_bc`, and computes **volumetric bulk viscous dissipation** $\Phi_v = \sum_c \mu_{\text{eff},c}(2 S_{ij,c} S_{ij,c}) V_c$ via Gauss-Green velocity gradients.
2. **Non-convergence of the 3D `SST_K_OMEGA` duct (`8×4×1`):** Root-cause analysis proved `Fvm3DNavierStokesSolver` initialized `u[owner] = referenceVelocityMS = 2.0 m/s` when `face.u_bc` was undefined and no `bcSpec` was supplied, while the momentum predictor, continuity Poisson equation, face-flux correction, and residual audit all read `face.u_bc ?? 0.0`—silently choking the inlet shut at `0 m/s` and collapsing `globalMomRef` to `1e-6`. A fail-closed guard now throws `MISSING_INLET_BOUNDARY_VELOCITY` instead of silently zeroing the inlet. With an explicit `bcSpec`, the **exact same `8×4×1` `SST_K_OMEGA` duct converges cleanly in 90 iterations** with monotonic streamwise pressure drop and `0.036%` global mass error.

**Why the honest verdict is `PARTIAL` (not `PASS`):**
- On the converged coarse `8×4×1` 3D `SST_K_OMEGA` duct, `ConservationEnforcementEngine` **correctly remains `REJECT`** (`passed: true` for mass and streamwise momentum `mx` at `0.53%`, but `passed: false` for transverse momentum `my` due to near-zero force denominator normalization `2.66e-5 / 1.19e-4 = 22.5%` and `passed: false` for mean mechanical energy balance at `14.7%` because the mesh is coarse and turbulent kinetic energy transport/unresolved near-wall shear are not closed in that balance).
- External DNS/experimental CFD benchmarks remain unverified (`EXTERNAL_CFD_BENCHMARK_UNVERIFIED`).
- The linear Boussinesq closure produces non-realizable normal stresses at high strain rates (flagged fail-closed as `BOUSSINESQ_NON_REALIZABLE` with zero silent clipping; `evaluate()` still returns `validity: true` to distinguish finite PDE evaluation from realizability failure).

---

## 2. Root-Cause Findings & Code Remediations

| File | SHA-256 | Remediation |
|---|---|---|
| `src/engine/cfd3d/conservation/enforcement/ConservationEnforcementEngine.ts` | `324df85b4672c4ac7d0ec911ef3583b664f18214ebad2fa7c2c64e04373c2f3a` | Added optional `effectiveViscosity?: readonly number[]` (defaults to `mu`); honored `face.p_bc` on `INLET`/`OUTLET`; implemented FVM wall viscous traction $\mathbf{F}_{v,f} = \mu_{\text{eff}} \frac{\mathbf{u}_w - \mathbf{u}_{\text{owner}}}{d_{\text{bc}}} A_f$; replaced vanishing $O(\Delta y)$ wall-face dissipation proxy with bulk volumetric viscous dissipation $\Phi_v = \sum_c \mu_{\text{eff},c}(2 S_{ij,c} S_{ij,c}) V_c$ via Gauss-Green gradients. |
| `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` | `65d0829b6ea69b1bd4279ff13871301031da908213acadd78365c5a1700fa929` | Added fail-closed guard after `if (bcSpec)` throwing `MISSING_INLET_BOUNDARY_VELOCITY` when any `INLET` face has `u_bc`, `v_bc`, `w_bc` all undefined and no `BoundaryConditionSpec3D` is provided. |
| `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts` | `b8059e6b682ab3c2dd29fb83c412662c3865eecc31cc85def459eb9577756664` | Added `diagnostics.boussinesqRealizabilityViolated` (`0`/`1`) without clipping Reynolds stresses; appended `'BOUSSINESQ_NON_REALIZABLE'` to `evidence().failureCodes` whenever `!verification.realizabilityPassed` (retaining `capabilityStatus: 'FAILED'`, `verdict: 'FAILED'`, `applicability: 'invalid'`). |

### Key Physics Catch: Bulk vs. Wall Viscous Dissipation
An initial draft computed `viscousDissipationW` from the stationary wall face velocity jump, which vanished as $O(\Delta y)$ under refinement because a stationary wall performs zero mechanical work. Replacing it with volumetric Gauss-Green strain-rate dissipation $\int_V \mu_{\text{eff}}(2 S_{ij} S_{ij})\,dV$ restored physical convergence toward $\Delta p \cdot Q = 0.96000\,\text{W}$ in analytical plane Poiseuille flow.

---

## 3. Analytical Laminar Plane Poiseuille Refinement (`REM-2`)

Domain: $L = 1.0\,\text{m},\ H = 0.2\,\text{m},\ W = 0.1\,\text{m},\ \rho = 1.0\,\text{kg/m}^3,\ \mu = 0.01\,\text{Pa}\cdot\text{s},\ \Delta p = 12.0\,\text{Pa}$ (`nx = 4`).
Exact targets: $F_{p,x} = +0.24000\,\text{N}$, $F_{v,x} = -0.24000\,\text{N}$, $\Delta p \cdot Q = 0.96000\,\text{W}$.

| `ny` | Cells | $F_{p,x}$ (N) | $F_{v,x}$ (N) | Visc. Rel. Err. | `mx` Err. | $W_p$ (W) | $\Phi_v$ (W) | Energy Err. | Mass Err. | Decision |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 4 | 16 | 0.24000 | -0.21000 | 12.500% | 7.786% | 0.99000 | 0.77063 | 22.159% | 0.00 | `REJECT` |
| 8 | 32 | 0.24000 | -0.22500 | 6.250% | 3.905% | 0.96750 | 0.90633 | 6.198% | 0.00 | `ACCEPT` |
| 16 | 64 | 0.24000 | -0.23250 | 3.125% | 1.953% | 0.96188 | 0.94579 | 1.629% | 0.00 | `ACCEPT` |
| 32 | 128 | 0.24000 | -0.23625 | 1.563% | 0.977% | 0.96047 | 0.95635 | 0.417% | 0.00 | `ACCEPT` |

Exact first-order halving of wall shear error (`12.50% → 6.25% → 3.125% → 1.5625%`) and monotonic convergence of volumetric viscous dissipation toward `0.96000 W` (`22.16% → 6.20% → 1.63% → 0.42%`). Mass conservation error is identically zero.

---

## 4. 3D `SST_K_OMEGA` Duct Convergence & Conservation Audit (`REM-4`, `REM-5`)

Mesh: `8×4×1` (`2.0 × 0.2 × 0.1 m`), air ($\rho = 1.225\,\text{kg/m}^3$, $\mu = 1.789\times 10^{-5}\,\text{Pa}\cdot\text{s}$), explicit `bcSpec = { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0 }`, `FIRST_ORDER_UPWIND`.

### Converged Run (`maxIterations = 150`)
- **Termination:** `CONVERGED` at **90 iterations** (`forceStabilityPassed = true`)
- **Continuity residuals:** `L1 = 6.4609e-7`, `L2 = 8.0144e-7`, `Linf = 1.2807e-6` (limit `1e-4`)
- **Momentum residuals:** `L1 = 1.4340e-5`, `L2 = 2.2734e-5`, `Linf = 7.7960e-5` (limit `1e-4`)
- **Turbulence outer/linear residuals:** `kResidual = 3.9474e-3`, `omegaResidual = 2.2640e-4` (limit `5e-2`); `kLinearResidual = 2.5014e-5`, `omegaLinearResidual = 1.2012e-6`
- **Mass balance:** `inlet = 0.049000 kg/s`, `outletRaw = 0.049018 kg/s`, `relativeMassError = 3.5977e-4` (`0.036%`, **`passed: true`**)
- **Eddy viscosity:** $\mu_t \in [2.0178\times 10^{-5},\ 2.3442\times 10^{-3}]\,\text{Pa}\cdot\text{s}$ ($\mu_t/\mu \in [1.13,\ 131.03]$)
- **Velocity / pressure extrema:** `maxVelocity = 2.4767 m/s`, `minPressure = 0.2637 Pa`, `maxPressure = 1.3922 Pa`
- **Mid-row (`j = 1`) streamwise pressure profile (monotonic):**
  `1.3892 → 1.3564 → 1.2969 → 1.2030 → 1.0639 → 0.8711 → 0.6217 → 0.2671 Pa` *(at $x = 0.125 \dots 1.875\,\text{m}$)*
- **Note on $y^+$ export:** `sol.turbulence` exposes `['k', 'epsilon', 'omega', 'nut']` and does not currently surface `yPlus` (`null` in matrix).

### `ConservationEnforcementEngine` Audit on Converged `8×4×1` Duct (using $\mu_{\text{eff}} = \mu + \mu_t$)
| Component | Key Metrics | Status |
|---|---|---|
| Mass | `imbalance = 1.763e-5 kg/s`, `relErr = 0.036%` | `PASS` |
| Streamwise Momentum (`mx`) | `conv = -0.004197 N`, `fxP = +0.027813 N`, `fxV = -0.023076 N`, `net = +0.000540 N`, `err = 0.528%` | `PASS` |
| Transverse Momentum (`my`) | `conv = +9.052e-5 N`, `fyP = -1.186e-4 N`, `fyV = +1.423e-6 N`, `net = -2.663e-5 N`, `err = 22.461%` | `FAIL` |
| Spanwise Momentum (`mz`) | `0.0 N` | `PASS` |
| Energy (mean mechanical) | `conv = -0.012501 W`, `pWork = +0.055625 W`, `viscDiss = 0.026889 W`, `imbal = +0.016235 W`, `relErr = 14.692%` | `FAIL` |
| **Overall Decision** | **`REJECT`** *(fail-closed, thresholds preserved untouched)* | **`REJECT`** |

### Rejected Insufficient-Budget Run (`maxIterations = 5`, `REM-5`)
- `converged = false`, `terminationReason = 'MAX_ITERATIONS_REACHED'`, `continuityLinf = 8.8789e-5`, `momentumResidualLinf = 7.9988e-3` (no synthetic convergence).

### Pure Viscous Diffusion & Laminar Limit Parity (`REM-3`)
- `RansMomentumAssembly` at $\mu_t = 0$ matches `MomentumEquation` (`aP`, `aN`, `b`) to machine precision (`1e-14`), scales linearly with $\mu_{\text{eff}} = \mu + \mu_t$ (`5.0×` at $\mu_t = 4\mu$), and conserves internal face pressure flux (`b[0] + b[1] === 0`).

---

## 5. Linear Boussinesq Realizability Boundary Sweep (`REM-6`)

State: $k = 1.0,\ \omega = 100.0,\ y = 10.0,\ \rho = 1.225\,\text{kg/m}^3$, plane extension $\nabla \mathbf{U} = \operatorname{diag}(a, -a, 0)$.

| $a$ ($\text{s}^{-1}$) | $R_{xx}$ (Pa) | `evaluate().validity` | Realizable | `boussinesqRealizabilityViolated` | `verifier` | `evidence().capabilityStatus` | Failure Codes |
|---:|---:|---|---|---:|---|---|---|
| 0 | +0.8167 | `true` | `true` | 0 | `true` | `IMPLEMENTED_UNPROVEN` | `EXTERNAL_CFD_BENCHMARK_UNVERIFIED` |
| 10 | +0.5717 | `true` | `true` | 0 | `true` | `IMPLEMENTED_UNPROVEN` | `EXTERNAL_CFD_BENCHMARK_UNVERIFIED` |
| 50 | -0.4083 | `true` | `false` | 1 | `false` | `FAILED` | `Independent Verification Failure`, `BOUSSINESQ_NON_REALIZABLE`, `EXTERNAL_CFD_BENCHMARK_UNVERIFIED` |
| 100 | -1.6333 | `true` | `false` | 1 | `false` | `FAILED` | `Independent Verification Failure`, `BOUSSINESQ_NON_REALIZABLE`, `EXTERNAL_CFD_BENCHMARK_UNVERIFIED` |
| 200 | -4.0833 | `true` | `false` | 1 | `false` | `FAILED` | `Independent Verification Failure`, `BOUSSINESQ_NON_REALIZABLE`, `EXTERNAL_CFD_BENCHMARK_UNVERIFIED` |
| 500 | -11.4333 | `true` | `false` | 1 | `false` | `FAILED` | `Independent Verification Failure`, `BOUSSINESQ_NON_REALIZABLE`, `EXTERNAL_CFD_BENCHMARK_UNVERIFIED` |

Non-realizable Reynolds stresses are **never silently clipped**; they propagate directly to `SstIndependentVerifier.verify()`, `model.verify()`, and `model.evidence()` with explicit `BOUSSINESQ_NON_REALIZABLE` failure codes.

---

## 6. Automated Gates, Tests & Protected-File Integrity

- **Vitest (17 test files):** `158/158 PASS` *(including `Phase4Sst3DMomentumRemediation001.test.ts` and updated `Phase4SstEndToEndMms001.test.ts`)*.
- **TypeScript (`tsc --noEmit`) & Build (`npm run build`):** Exit `0` (`1697` modules, `3.58s`).
- **`HardAcceptanceGate063` (RANS):** `passed = true`, `modelStatus = 'UNPROVEN'`, `productionCapable = false`, `pdeDiscretizationComplete = false`.
- **`HardAcceptanceGate064` (SST):** `passed = true`, `modelStatus = 'IMPLEMENTED'`, `productionCapable = false`.
- **`ProductionArtifactValidator` (read-only, `ARTIFACT_CLASSIFICATION_POLICY_V2`):** `scannedFiles = 4633`, `trueProductionBlockers = 297` *(down from 298)*, `defensiveGuardReferences = 114`, `secp101ScopeBlockers = 0`.
- **`HardAcceptanceGate350` (`READ-ONLY GATE350`):** `verdict = 'NOT_CERTIFIED'`, `passed = false`, `0/53` passed (`unprovenChecks = 53`), `truthScore = 0`, `maturityTier = 'LEVEL_0: Architecture Claim'`, `isProductionAuthoritative = false`.

### Test File SHA-256 Digests
- `src/engine/validation/__tests__/Phase4Sst3DMomentumRemediation001.test.ts`: `755e7ef7677745c2760de296e05fa19219fcd0e15c41f45fa525957ab3408cf7`
- `src/engine/validation/__tests__/Phase4SstEndToEndMms001.test.ts`: `91b37386b59fe3e5132956c6a72acfc34fd998977351a0c7faab98f7b191a88c`

### Protected Read-Only File SHA-256 Digests (Byte-for-Byte Unchanged)
- `src/engine/certification/HardAcceptanceGate350.ts`: `5b08b51d2865446b64e4cde8ae7d289d86180976891e40c901ab93b9b5521b16`
- `src/engine/certification/Gate350RealNodeBindings.ts`: `24830c5a471d5fa3cc6408cf34797349c98ba3ec0ea5f6378ad0043509e44ca7`
- `src/engine/certification/Gate350P0CriticalBindings.ts`: `8fc76b74124e36b88729773f0eae716fc03881ab179ecf185e8a35d7c1b99c05`
- `src/engine/certification/Gate350P1RealBindings.ts`: `3c10ba76ded5ce910db303fb93817c51d2b23801a6cc58bed9f51ffdf62153da`
- `src/engine/release/ProductionArtifactValidator.ts`: `3644a6b9de3472b2ca6f95ce969613a38753c2d49bb63a8c4a2cb5e1a86f4c71`

---

## 7. Remaining Gaps Before Any Industrial Claim
1. Extend `ConservationEnforcementEngine` denominator normalization for near-zero transverse momentum directions (without loosening real imbalances) and audit turbulent kinetic energy transport closure in the mechanical energy balance.
2. Perform grid-refinement convergence on a finer 3D turbulent duct and expose computed wall $y^+$ directly in `sol.turbulence`.
3. Validate against external DNS/experimental benchmarks (e.g., Moser-Kim-Mansour turbulent channel flow) to clear `EXTERNAL_CFD_BENCHMARK_UNVERIFIED`.
4. Note: `PoiseuilleFlowBenchmark.ts` (`L0-POISEUILLE-3D`) remains laminar with a loose `0.35` error threshold and should be tightened independently in a follow-up task.
