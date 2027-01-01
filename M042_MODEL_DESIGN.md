# M042 Model Design — Langtry–Menter (2009) / Menter–Langtry (2015) γ–Reθt SST Transition Model

## 1. Mission Context & Precondition
- **Mission ID:** `CFD-CLOSURE-REMEDIATION-007`
- **Predecessor:** M041 (`CFD_HAS_REAL_PHYSICAL_GAP`) → **GO**
- **Mode:** Opt-in extension (`turbulenceScheme: 'GAMMA_RETHETA_SST'`). Default `SST_K_OMEGA` remains untouched and frozen.

## 2. Governing Transport Equations

### 2.1 Intermittency (`γ`)
```text
∂(ργ)/∂t + ∇·(ρu γ) = P_γ − E_γ + ∇·[(μ + μ_t / σ_f) ∇γ]

P_γ = F_length · c_a1 · ρ S [γ F_onset]^0.5 · (1 − c_e1 γ)
E_γ = c_a2 · ρ Ω γ · F_turb · (c_e2 γ − 1)
```
Patankar implicit split keeps `γ ∈ [0, 1]`:
- `S_exp(γ) = F_length · c_a1 · ρ S [γ F_onset]^0.5 + c_a2 · ρ Ω γ · F_turb`
- `S_lin(γ) = −F_length · c_a1 · ρ S [γ F_onset]^0.5 · c_e1 − c_a2 · ρ Ω γ · F_turb · c_e2`

### 2.2 Transition Momentum-Thickness Reynolds Number (`Re_θt`)
```text
∂(ρ Re_θt)/∂t + ∇·(ρu Re_θt) = P_θt + ∇·[σ_θt (μ + μ_t) ∇Re_θt]

P_θt = c_θt · (ρ / t) · (Re_θt_eq − Re_θt) · (1 − F_θt)
t    = 500 μ / (ρ U²)
```
Patankar implicit split:
- `S_exp(Re_θt) = c_θt · (ρ / t) · Re_θt_eq · (1 − F_θt)`
- `S_lin(Re_θt) = −c_θt · (ρ / t) · (1 − F_θt)`

### 2.3 Coupling to SST `k–ω`
```text
P̃_k = γ_eff · P_k
D̃_k = min(max(γ_eff, 0.1), 1.0) · D_k
F_1 = max(F_1_orig, F_3),   F_3 = exp(−(R_y / 120)^8),   R_y = ρ y √k / μ
γ_eff = max(γ, γ_sep)
γ_sep = min(s1 · max(0, Re_v / (3.235 Re_θc) − 1) · F_reattach, 2.0) · F_θt
```
Eddy viscosity `μ_t` retains the Bradshaw-limited SST law using transition-modulated `k` and `ω`.

## 3. Constants (Langtry & Menter 2009 / Menter & Langtry 2015)
| Constant | Value | Role |
|---|---:|---|
| `ca1` | `2.0` | Transition production coefficient |
| `ca2` | `0.06` | Transition destruction/relaminarization coefficient |
| `ce1` | `1.0` | Production saturation (`γ ≤ 1/ce1 = 1`) |
| `ce2` | `50.0` | Destruction threshold (`1/ce2 = 0.02`) |
| `cThetaT` | `0.03` | `Re_θt` relaxation coefficient |
| `sigmaF` | `1.0` | Turbulent Prandtl number for `γ` |
| `sigmaThetaT` | `2.0` | Turbulent Prandtl number for `Re_θt` |
| `s1` | `2.0` | Separation-induced transition scaling |
| `fOnsetDiv` | `2.193` | `Re_v / (2.193 Re_θc)` onset denominator |
| `sepDiv` | `3.235` | `Re_v / (3.235 Re_θc)` separation denominator |

## 4. Boundary Conditions & Wall Treatment Compatibility
- **Wall (`γ`, `Re_θt`):** Standard zero normal flux (`NEUMANN_ZERO`) per Langtry–Menter (2009).
- **Inlet/Farfield inflow:** Configurable `γ_inlet` (default `1.0`, standard turbulent freestream) and `Re_θt_inlet = Re_θt_eq(Tu_inlet, λ_θ=0)`.
- **Farfield outflow / outlet / symmetry:** `NEUMANN_ZERO`.
- **Wall treatments:** Supported across `LOG_LAW_WALL_FUNCTIONS`, `WALL_RESOLVED_LOW_RE`, and `AUTOMATIC_ALL_YPLUS`.

## 5. Module Layout (all < 400 lines)
- `src/engine/cfd3d/solvers/rans/GammaReThetatConstants.ts`
- `src/engine/cfd3d/solvers/rans/GammaReThetatCorrelations.ts`
- `src/engine/cfd3d/solvers/rans/GammaReThetatState.ts`
- `src/engine/cfd3d/solvers/rans/GammaReThetatVerifier.ts`
- `src/engine/cfd3d/solvers/rans/GammaReThetatModel.ts`

## 6. Known Limitations
- Steady SIMPLE only (no URANS time-stepping in M042).
- Existing O-grid topology unchanged; C-grid is out of scope for M042.
- Ladson TM-4074 is boundary-layer tripped (80/120/180 grit), so transition modeling is expected to have stronger effect on free-transition data (e.g., TM-100526 Cp) than on tripped TM-4074 drag.
- `physicalQualification` remains `NOT_PROVEN` regardless of M042 outcome.
