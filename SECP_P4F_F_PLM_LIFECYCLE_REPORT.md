# SECP-P4F-F PLM Lifecycle & Historical Validity Report (WP-C)

## 1. PLM State Machine & Historical Preservation Invariants

1. **Non-Promoting Failure & Pending States (`PLMTypes.ts`, `EngineeringPLMEngine.ts`):**
   - Added explicit `PENDING_VERIFICATION` and `FAILED` statuses alongside typed `metadata` (`Record<string, unknown>`).
   - Non-promoting statuses (`DRAFT`, `PENDING_VERIFICATION`, `FAILED`, `INVALIDATED`, `OUTDATED`, `REQUIRES_RECALCULATION`, `WITHDRAWN`, `SUPERSEDED`) **never overwrite or supersede prior historically valid revisions (`REV-A`)** unless opt-in `invalidationPolicy: 'CASCADE_INVALIDATE_PRIOR'` is explicitly specified.
2. **Fail-Closed Default Revision Selection vs. Explicit Historical Rollback:**
   - Added `EngineeringPLMEngine.getLatestAttemptedRevision`, `getLatestValidatedRevision`, and `resolveCurrentSelection` plus `CanonicalPLMProjectionAdapter.resolveArtifactSelection(artifactId, requestedRevision?)`.
   - When `REV-A` is `VALID` and `REV-B` is `FAILED`:
     - `REV-A` remains `VALID` in historical revision history (`getArtifact(id, 'REV-A').status === 'VALID'`).
     - Unpinned `resolveArtifactSelection(id)` fails closed (`valid: false`, reporting `latestAttemptedRevision: 'REV-B'` and `latestValidatedRevision: 'REV-A'`).
     - Pinned rollback `resolveArtifactSelection(id, 'REV-A')` succeeds with verified `REV-A` geometry hash.
3. **Cryptographic Integrity & Dependency Verification Ordering (`CanonicalPLMProjectionAdapter.ts`):**
   - `verifyArtifactIntegrity` checks in strict diagnostic order: artifact presence, empty/`TAMPERED` hash blocking, **canonicalGeometryHash mismatch** (`Cryptographic Geometry Hash Mismatch`), active status gating (`VALID`/`APPROVED`/`RELEASED`), `outputStatus` consistency, `topologyHash`, and `provenanceReference` (`evidenceId`).
   - `verifyArtifactDependencies` blocks on all non-active upstream statuses (`FAILED`, `PENDING_VERIFICATION`, `INVALIDATED`, `SUPERSEDED`, `OUTDATED`, `REQUIRES_RECALCULATION`, `WITHDRAWN`).
4. **Release Manifest Scoped Transitions (`EngineeringPLMEngine.generateReleaseManifest`):**
   - Validates mandatory `CAD_GEOMETRY`, `ASSEMBLY`, and `BOM` artifacts, runs deep `verifyDependencyIntegrity` across all included artifacts, and transitions **only** the exact `includedArtifacts` (`artifactId@revision`) to `RELEASED` — leaving un-included `FAILED` `REV-B` artifacts untouched.

## 2. Verification Results

- `RegenerationRuntimeIntegrity.test.ts`: **32 / 32 passed** (5.51s)
- `PATCH-065-CanonicalPLMProjection.test.ts`: **11 / 11 passed** (866ms)
- `PATCH-065-FinalEngineeringClosure.test.ts`: **30 / 30 passed** (521ms)
- `P5-005-CrossDomainDependencyGraph.test.ts`: **9 / 9 passed** (870ms)
- `P6-011-RevisionInvalidation.test.ts`: **1 / 1 passed** (743ms)
- `ADV-06`, `ADV-07`, `ADV-08` in `FinalClosureAdversarial.test.ts`: Proven historical `REV-A` retention, `PENDING_VERIFICATION` release blocking, scoped `REV-A` release vs untouched `FAILED REV-B`, and immediate tamper detection on forged `provenanceReference` or `topologyHash`.
