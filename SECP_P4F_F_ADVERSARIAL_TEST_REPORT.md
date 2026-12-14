# SECP-P4F-F Cross-Boundary Adversarial Verification Report (WP-E)

**Test File:** `src/engine/validation/__tests__/FinalClosureAdversarial.test.ts`
**Execution Command:** `npx vitest run --no-file-parallelism --maxWorkers=1 src/engine/validation/__tests__/FinalClosureAdversarial.test.ts`
**Result:** **12 / 12 PASSED** (1.41s in WP-F final pass; zero mocks of `DocumentEvaluator`, `FeatureNode`, `FeatureHistory`, `ImportProvenanceAuthority`, `BRepKernel`, `EngineeringPLMEngine`, or `MultiDocumentPersistence`).

---

## Scenario-by-Scenario Matrix (`ADV-01` .. `ADV-12`)

| Scenario | Attack / Invariant Under Test | Verified Runtime Behavior | Verdict |
|----------|-------------------------------|---------------------------|---------|
| `ADV-01` | Static `STEP_AP214_TRUSTED_IMPORT_V1` signature & raw viewport `derived.mesh` fallback | Both fail closed (`evaluatedShape === undefined`), diagnostics emit `IMPORTED_GEOMETRY_WITHOUT_PROVENANCE` / `CANONICAL_AUTHORITY_VIOLATION` | **PASS** |
| `ADV-02` | Real STEP export/import Ed25519 attestation + cross-document replay + cross-revision replay + `sourceContent` tampering | Valid `StepAp242Exporter` -> `importSTEPToCanonicalDocument` -> `ImportProvenanceAuthority.verify` passes as `ATTESTED` and `IMPORTED_VALID`; replayed `documentId`, changed `revision`, and mutated STEP source fail closed as `[TAMPERED]` | **PASS** |
| `ADV-03` | Open non-manifold shell (`5` of `6` box faces) passed into `BRepValidator`, `DocumentEvaluator.isValidBRepSolid`, and `ImportProvenanceAuthority.attestImport` | `BRepValidator` returns `INVALID` / `OPEN`, `isValidBRepSolid` returns `false`, `attestImport` throws `IMPORT_PROVENANCE_ERROR` | **PASS** |
| `ADV-04` | Zero-volume collapsed box + static `BRepValidator.validateManifoldness` / `checkSelfIntersection` benchmark guards | Collapsed box rejected (`false`); empty `{vertices:[], faces:[]}` rejected (`isManifold: false`, `INVALID`); real box `VALID` / `MANIFOLD`; bowtie/empty polylines flag `checkSelfIntersection === true` | **PASS** |
| `ADV-05` | Helical `SPRING` physical infeasibility + manifold `BRepSolid` Euler proof | `freeLengthMm: 20` throws `SOLID_HEIGHT_VIOLATION`; `activeCoils > totalCoils` throws `SPRING_COIL_INTERFERENCE`; valid helical spring yields `VALID` / `MANIFOLD`, `facesCount > 20`, Euler `V - E + F = 2`, zero `EULER_MISMATCH` | **PASS** |
| `ADV-06` | Failed `REV-B` following `VALID REV-A` in PLM | `REV-B` marked `FAILED` (`geometryHash === ''`), historical `REV-A` stays `VALID`, default unpinned `resolveArtifactSelection` fails closed, explicit `REV-A` selection returns valid `bRepHash` | **PASS** |
| `ADV-07` | Blocked release on `PENDING_VERIFICATION` dependency + scoped `REV-A` release vs `FAILED REV-B` | `generateReleaseManifest` throws `Release Blocked` on `PENDING_VERIFICATION` upstream; approved `REV-A` release promotes only `REV-A` to `RELEASED` while leaving `REV-B` as `FAILED` | **PASS** |
| `ADV-08` | Forged `provenanceReference` or `topologyHash` on PLM projection while preserving `geometryHash` | `verifyArtifactIntegrity` rejects forged provenance (`Provenance Reference Mismatch`) and forged topology hash (`Topology Hash Mismatch`), restores `valid: true` when un-tampered | **PASS** |
| `ADV-09` | Direct UI adapter feature add & invalid update rollback | Valid `EXTRUDE` constructs `FeatureNode` (`rev: 2`); invalid update (`depth: -50`) fails (`FAILED`) and restores exact pre-mutation `revision === 2`, `evaluatedShape`, `bRepHash`, `definitionHash`, and `parameters.depth === 20`; invalid add leaves `features.length === 1` | **PASS** |
| `ADV-10` | Malformed persistence bundle battery (duplicate `documentId`, duplicate `feature.id`, self-dependency loop, `NaN` parameter, `isBufferGeometry` injection, missing `definition`) | All 6 corrupted bundles rejected at `MultiDocumentPersistence.deserialize` with explicit diagnostic errors | **PASS** |
| `ADV-11` | Tampered persisted `definition.parameters.depth`, deterministic `deriveProperties`, and stale viewport clearing | Reloaded tampered bundle fails `DocumentEvaluator` with `definitionHash provenance mismatch`; `CanonicalProjections.deriveViewport` sets `isStale: true`, clears `bRepHash` (`undefined`), zeroes `topologyCount.solids` | **PASS** |
| `ADV-12` | 3-run bitwise determinism across full pipeline (`DocumentEvaluator` -> `MultiDocumentPersistence` serialize/deserialize -> `DocumentEvaluator` -> `CanonicalPLMProjectionAdapter` -> `CanonicalProjections`) | Exact equality of `preEvalCanonicalJson`, `structuralBundleJson` (timestamp normalized), `bRepHash`, `topologyHash`, `plmGeometryHash`, and `viewportHash` across all 3 runs | **PASS** |
