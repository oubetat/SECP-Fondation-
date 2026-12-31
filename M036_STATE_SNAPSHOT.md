# SECP Phase 4 CFD — Mission M036 State Snapshot

- **Mission ID:** `M036` (`NACA0012-PHYSICAL-VALIDATION-DEFICIT-REMEDIATION`)
- **Predecessor Mission:** `M035` (`REMEDIATION_VERIFIED` / `PERFORMANCE_VERIFIED` / `PHYSICAL_VALIDATION_NOT_PASSED`) — verified `15/15` entries, `0` mismatches prior to M036 edits.
- **Execution Environment:** Linux `4.19.0-gvisor` x86_64, `2` vCPU, `5120` MB RAM (`3730` MB available), `0` swap, Node `v22.24.0`, Vitest `v5.1.0`.
- **Version Control Status:** `.git` is absent in `/app/applet` (`ls: cannot access '.git': No such file or directory`). Integrity tracked strictly via SHA-256 hashes and byte counts.

## Modified Production File (Pre-Edit M035 vs Post-Edit M036)

| File | Pre-Edit Bytes | Pre-Edit SHA-256 | Post-Edit Bytes | Post-Edit SHA-256 |
| --- | ---: | --- | ---: | --- |
| `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts` | 237215 | `6d718ceae54b84d97cce399792031bf52794a3a06d73ab2ebce1e5c54676e042` | 237776 | `c8241906f42c91662aab9fd8a94f0660464925617edea038b22a9b5df1987d42` |

## New M036 Code & Test Files

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `src/engine/benchmark/cfd/NasaTmrLadsonForceReferenceData.ts` | 14397 | `d95bb9114ca86ffdea08527363fbc93a1d17ef4388021a9456af10aa31bfd51d` |
| `src/engine/validation/__tests__/Phase4Mission036PhysicalValidation.test.ts` | 13853 | `033bd11123db763498b38218c910c790fa99d1614413b40f36c82767c617fd44` |

## Protected Unmodified Files

All previously protected production files (`Fvm3DTypes.ts`, `ScalarTransportDiscretizer.ts`, `Naca0012SstBenchmark.ts`, `GciEngine.ts`, `AirfoilMeshGenerator.ts`, `SstKomegaModel.ts`, `UnifiedWallShear.ts`, `ProductionQualificationGate.ts`, `AuthoritativeReferenceData.ts`, `NasaTmrCpReferenceData.ts`) and all M033/M034/M035 manifests and reports were left untouched.

## Frozen Invariants Preserved

- `productionCapable = false`
- `physicalQualification = 'NOT_PROVEN'`
- `thermalQualification = 'UNPROVEN'`
- `defaultConvectionScheme = 'FIRST_ORDER_UPWIND'`
- Zero GCI threshold weakening; zero clamping of observed order `p`; zero NACA0012-specific numerical exceptions.
