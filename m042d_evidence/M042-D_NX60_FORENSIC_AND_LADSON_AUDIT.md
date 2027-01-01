# SECP CFD — M042-D Forensic `nx=60` Comparison & Traceable Ladson TM-4074 Audit

## 1. Direct Persisted-File Forensic Audit of `nx = 60` (`0.006392` vs `0.007009`)
Comparing all four persisted `nx = 60` JSON evidence files side by side directly from disk:

| File | Stage | Geometry Variant | `teGap` | Iters | `CD` | `CDp` | `CDf` | `CD_teBase` | `CD_nonBase` | `kRes` | `ωRes` | `γRes` | `rRes` | `gU` | `mutU` |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `m042_evidence/forensic/f_aoa0_grt_sharp_nx60.json` | Pre (M042) | `NASA_TMR_REVISED_SHARP_TE` | `2.5e-4` | `120` | **`0.006392`** | `0.000898` | `0.005494` | `0.000065` | `0.000833` | `0.3444` | `0.2015` | `0.0920` | `0.0124` | `0.0569` | `0.4278` |
| `m042_evidence/forensic/f_mesh_grt_nx60.json` | Pre (M042) | `CLASSIC_OPEN_TE` | `null` | `100` | **`0.007009`** | `0.002393` | `0.004616` | `0.001392` | `0.001001` | `0.3925` | `0.2833` | `0.1458` | `0.0146` | `0.0668` | `0.3031` |
| `m042c_evidence/cases/c_aoa0_grt_sharp_nx60.json` | Post (M042-C) | `NASA_TMR_REVISED_SHARP_TE` | `2.5e-4` | `120` | **`0.006770`** | `0.000947` | `0.005824` | `0.000065` | `0.000882` | `0.2393` | `0.1110` | `0.0589` | `0.0153` | `0.0601` | `0.4704` |
| `m042c_evidence/cases/c_mesh_grt_nx60.json` | Post (M042-C) | `CLASSIC_OPEN_TE` | `null` | `100` | **`0.007488`** | `0.002438` | `0.005050` | `0.001388` | `0.001050` | `0.3705` | `0.2982` | `0.0460` | `0.0130` | `0.0702` | `0.3335` |

**Exact pre-patch additive delta (`CLASSIC − SHARP`):**
- `ΔCD_teBase = +0.001327` (`+13.27` cts)
- `ΔCD_nonBase = +0.000168` (`+1.68` cts)
- `ΔCDf = −0.000878` (`−8.78` cts)
- **Sum:** `+13.27 + 1.68 − 8.78 = +6.17 cts` (`0.006392 → 0.007009`)

**Corroboration at `400` iterations (`nx = 40`, M042-D):**
- `d_aoa0_grt_nx40_it400` (`SHARP_TE`): `CD = 0.00932`, `CD_teBase = 0.00011`
- `d_aoa0_grt_classic_nx40_it400` (`CLASSIC_OPEN_TE`): `CD = 0.01110`, `CD_teBase = 0.00193`
- **`ΔCD = +17.8 cts` vs `ΔCD_teBase = +18.2 cts`** — confirming open trailing-edge base pressure drives almost 100% of the `CLASSIC` vs `SHARP` drag offset.

## 2. Traceable Experimental Reference Comparison — Ladson (1988), NASA TM-4074
- **Source File:** `src/engine/benchmark/cfd/NasaTmrLadsonForceReferenceData.ts`
- **Verbatim NASA TMR SHA-256:** `78cd2f6aa4968e80f44cbf6c96f699bd9c6e45681d958ec528a10cf72ed23357`
- **Conditions & Provenance Caveats:**
  - `Re = 6.0e6`, `M = 0.15` (vs solver incompressible `M = 0.0`), **tripped transition** (`80/120/180` grit — differs from free-transition `γ–Reθt`!), `R_farfield = 10c` (vs NASA recommended `500c`).
  - `formalUncertaintyStatus = 'UNCERTAINTY_INPUT_MISSING'` (only empirical multi-grit spread is available).
  - `skinFrictionCfStatus = 'REFERENCE_DATA_UNAVAILABLE'`.

| Case (`M042-D`) | `AoA` | Ladson Mean `CL` | CFD `CL` | Ladson Mean `CD` (80/120/180 grit) | CFD `CD` | `ΔCD` (cts) | `% Error` vs Mean | Gate Status |
|---|---|---|---|---|---|---|---|---|
| `d_aoa0_sst_nx40_it400` | `0°` | `-0.0120` | `0.00000` | `0.00808` | `0.00950` | `+14.27` | `+17.66%` | `REJECTED_UNCONVERGED` |
| `d_aoa0_grt_nx40_it400` | `0°` | `-0.0120` | `-0.00002` | `0.00808` | `0.00932` | `+12.46` | `+15.43%` | `REJECTED_UNCONVERGED` |
| `d_aoa0_grt_classic_nx40_it400` | `0°` | `-0.0120` | `0.00001` | `0.00808` | `0.01110` | `+30.21` | `+37.41%` | `REJECTED_UNCONVERGED` |
| `d_aoa0_grt_sharp_m40_y1_it250` | `0°` | `-0.0120` | `-0.00004` | `0.00808` | `0.00434` | **`-37.36`** | **`-46.26%`** | `REJECTED_UNCONVERGED` |
| `d_aoa4_sst_nx40_it300` | `4.06°` | `0.4359` | `0.47095` | `0.00839` | `0.01230` | `+39.15` | `+46.68%` | `REJECTED_UNCONVERGED` |
| `d_aoa4_grt_nx40_it300` | `4.06°` | `0.4359` | `0.47254` | `0.00839` | `0.01178` | `+33.92` | `+40.45%` | `REJECTED_UNCONVERGED` |
| `d_aoa10_sst_nx40_it300` | `10.12°` | `1.0764` | `1.12536` | `0.01180` | `0.03559` | `+237.85` | `+201.51%` | `REJECTED_UNCONVERGED` |
| `d_aoa10_grt_nx40_it300` | `10.12°` | `1.0764` | `0.98141` | `0.01180` | `0.06467` | **`+528.69`** | **`+447.92%`** | `REJECTED_UNCONVERGED` |

## 3. Final M042-D Verdict
- **Verdict Token:** `M042D_CONVERGENCE_PARTIAL_PHYSICAL_VALIDATION_OPEN`
- **Summary:** F1 relaxation path and F2 Eq. (9)–(10) reference are formally proven; `AoA = 0°/4.06°` force trajectories stabilize at `0.3–0.6` cts over the final 50 iterations (proving earlier `0.008312` and `0.006392` values were early-stopping transients), and `nx=60` forensic reconciliation is closed. However, turbulence residuals remain unconverged across all `γ–Reθt` cases, `AoA = 10.12°` oscillates (`60.85` cts) with `65.5%` chord reversal, `GCI` is invalid, the `y+ ≤ 1` mesh laminarizes (`CD = 0.00434`, `μt/μ = 0`), and experimental validation conditions remain open.
- **Frozen Invariants (Unchanged):** `productionCapable = false`, `physicalQualification = 'NOT_PROVEN'`, `thermalQualification = 'UNPROVEN'`.
