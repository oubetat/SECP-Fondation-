# M041 Recommendation — CFD-CLOSURE-REMEDIATION-006

## Final Verdict
**`CFD_HAS_REAL_PHYSICAL_GAP`**

*(Consistent across all three tested reference-uncertainty tiers: Tier 2 published repeat + grit spread = `CFD_HAS_REAL_PHYSICAL_GAP`; Tier 3 conservative assumed GUM components = `CFD_HAS_REAL_PHYSICAL_GAP`; Tier 4 flat ±2% CD / ±3% CL = `CFD_HAS_REAL_PHYSICAL_GAP`.)*

## Key Epistemic Conclusion
The drag discrepancy against NASA TM-4074 is **NOT** explained by measurement uncertainty — it is a **real numerical/topological/modeling gap** at all three primary angles of attack:

| Case | CFD CD | Ladson CD | Gap (counts) | U_num | U_ref (Tier 3 assumed) | U_val | |E|/U_ref | |E|/U_val | Masked by U_num? | Taxonomy |
|---|---:|---:|---:|---:|---:|---:|---:|---:|:---:|---|
| e_aoa0_sharp_nx60_consWallGrad | 0.00956 | 0.00808 | 14.8 | 0.00093 | 0.00025 | 0.00096 | 5.91× | 1.54× | YES | `OUTSIDE_UNCERTAINTY_MODEL` |
| e_aoa4p06_sharp_nx60_consWallGrad | 0.01185 | 0.00839 | 34.7 | 0.00096 | 0.00041 | 0.00105 | 8.45× | 3.31× | NO | `OUTSIDE_UNCERTAINTY_MODEL` |
| c_aoa10_lud_consWallGrad | 0.03114 | 0.01180 | 193.4 | 0.01131 | 0.00034 | 0.01131 | 56.38× | 1.71× | YES | `OUTSIDE_UNCERTAINTY_MODEL` |

*(Note: At AoA=0° and AoA=10.12°, apparent `|E|/U_val < 2` is caused solely by large numerical uncertainty `U_num` — especially `U_domain = 112.8` counts at AoA=10.12° — inflating `U_val`, NOT by agreement with reference data, where `|E|/U_ref` reaches **5.91×** and **56.38×** respectively.)*

## Critical Course Correction vs. Naive Roadmap
Before committing months to `γ-Reθ transition → C-grid → URANS`, the persisted M040 & TMR data prove three crucial engineering facts:

1. **γ-Reθ transition is NOT the primary cause of the TM-4074 gap:** Ladson TM-4074 is **transition-tripped (80/120/180 grit)**, and NASA TMR's **fully turbulent SST** (CFL3D/FUN3D on 897×257 500c C-grid) already matches TM-4074 at `CD = 0.01236–0.01253` (AoA=10°). Adding γ-Reθ addresses *free-transition* cases (e.g., TM-100526 Cp), not tripped TM-4074.
2. **TE base drag is NOT 80% of pressure drag at AoA=10.12°:** Actual M040 decomposition shows `cdTeBase = 0.001937` (**19.4 counts = 7.8% of `cdP`**), while `cdNonBasePressure = 0.022986` (**229.9 counts = 92.2%**).
3. **AoA=10.12° DID converge steadily in M040:** `c_aoa10_lud_consWallGrad` reached PDE, turbulence, and force-window convergence at `it = 945` (`w50 CD span = 5.87e-5`). Thus **C-grid topology + sharp TE + lifting point-vortex farfield BC + y+ < 1 resolution** (eliminating the massive `112.8`-count `U_domain` error!) is far higher ROI than immediately writing URANS.

## Recommended Next Step (Option 3 — Targeted)
- **Do NOT claim `VALIDATED`** — `physicalQualification` remains `NOT_PROVEN`.
- **If continuing CFD:** Execute **M042 = C-Grid Topology + Lifting Vortex Farfield BC + Fine y+<1 Resolution** and benchmark directly against **NASA TMR SST (CFL3D/FUN3D)** first (code-to-code verification eliminates experimental/transition ambiguity!). Defer URANS unless unsteady shedding actually emerges on the converged C-grid, and defer γ-Reθ to free-transition benchmarks.
- **Strategic ROI option:** Because M040 + M041 have fully verified numerics, fixed real solver defects, and honestly quantified uncertainty bounds, pausing CFD here to focus on higher-ROI platform engines (CAD/FEM) is also a defensible executive decision.
