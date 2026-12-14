# SECP-P4F-F Persistence Integrity, Atomic UI Rollback & Projection Determinism Report (WP-D)

## 1. Persistence Structural Boundary (`MultiDocumentPersistence.ts`)

`MultiDocumentPersistence.validateBundle` enforces structural and provenance integrity before deserialization/rehydration:
- Rejects non-array document containers, missing `rootDocumentId`, or duplicate `documentId` entries (`Duplicate documentId`).
- Rejects malformed features (missing string `id` / `type`, duplicate feature `id`, non-finite `NaN`/`Infinity` parameters, self-dependency cycles `dependencyIds` containing own `id`).
- Rejects nested React/UI/WebGL keys (`$$typeof`, `_owner`, `isBufferGeometry`, `isMesh`, `viewportState`, `uiState`) anywhere inside feature trees or sketches.
- Rejects features declaring a `definitionHash` without a valid canonical `definition` (`type` + `parameters`).
- Removed all `any`, `as any`, and non-null `!` operators.

## 2. Atomic UI Adapter Transactional Rollback (`CanonicalDocumentUIAdapter.ts`)

- Kernel-executable feature types (`FEATURE_CAPABILITIES`) construct genuine `FeatureNode` instances on `executeAddFeature`; UI annotation types (`MOLD`, `FEATURE`, `SURFACE`) remain cleanly separated.
- Replaced all `Math.random()` feature/parameter IDs with deterministic `EngineeringHashChain`-derived IDs.
- Wrapped `executeAddFeature`, `executeSuppressFeature`, `executeDeleteFeature`, and `executeUpdateFeatureParameter` in atomic transactional evaluation with **in-place rollback** via `WorkbenchStateOwnershipEngine.mutateCanonicalDocument` so failed evaluations restore exact pre-mutation `revision`, `features`, `evaluatedShape`, `derived.bRepHash`, and `definitionHash` without exposing corrupted state.

## 3. Canonical Projection Determinism (`CanonicalProjections.ts`)

- Replaced `Math.random()` in `deriveProperties` with deterministic canonical parameter IDs (`PARAM-${documentId}-${name}-${idx}`).
- Hardened `deriveViewport` to clear `bRepHash`, `mesh`, and solid counts and set `isStale = true` whenever `outputStatus` is `INVALIDATED` / `STALE` / `PENDING`, latest evidence verdict is `INVALID`, or `derived.evaluatedRevision !== doc.revision`.
- Computes exact topology counts (`faces`, `edges`, `vertices`) from the evaluated `BRepSolid` and enforces literal union narrowing without `any`.

## 4. Verification Results

- `PATCH-038E-MultiDocumentPersistence.test.ts`: **17 / 17 passed** (986ms)
- `WorkbenchProductionGovernanceForensics.test.ts`: **12 / 12 passed** (1.09s)
- `HardAcceptanceGate057.test.ts`: **5 / 5 passed** (894ms)
- `HardAcceptanceGate058.test.ts`: **4 / 4 passed** (18.14s)
- `StateSyncEngine.test.ts`: **7 / 7 passed** (363ms)
- `ADV-09`, `ADV-10`, `ADV-11`, `ADV-12` in `FinalClosureAdversarial.test.ts`: Verified `FeatureNode` instantiation, atomic UI rollback, malformed persistence bundle rejection, tampered parameter `definitionHash` detection + viewport clearing, and 3-run bitwise determinism.
