# SECP-P4F-F Final Forensic Audit & Remediation Report (`P4F-F-FINAL-CLOSURE-001`)

**Execution Timestamp:** `2026-12-05T08:15:30Z` (UTC)
**Workspace Root:** `/app/applet` (realpath: `/app/applet`)
**VCS & Backup Integrity Status:**
- No `.git` repository exists in `/app/applet` or ancestor directories (`git init` intentionally avoided per policy). Git-based commit/diff inspection against baseline `1030c65` is unavailable.
- The prior backup tarball (`/app/backups/secp_p4f_f_final_closure_20261204T084113Z.tar.gz`) resided outside the persistent `/app/applet` directory and did not survive container reset. A fresh post-remediation backup archive `/app/backups/secp_p4f_f_remediated_20261205T081455Z.tar.gz` (`sha256: 9124f554db3a4c03efb1c3c362822cc9ff623c13059e6313fa7e9971d1b133d3`) was generated and verified `OK` via `sha256sum -c`, alongside live SHA-256 hashes for all 17 closure files and 7 remediation files in `SECP_P4F_F_FINAL_EVIDENCE_MANIFEST.json`.

---

## 1. Executive Remediation Summary

This remediation pass resolves all 5 evidence gaps raised against initial `SECP-P4F-F` closure without weakening any acceptance criteria or deleting negative proofs:
1. **GATE-055 (`HardAcceptanceGate055`):** **PASS (1/1 — Gates A..Q, 6/6 Negative, 3/3 Positive).**
2. **GATE-056 (`HardAcceptanceGate056` / `TP-NEG-011`):** **PASS (1/1 — 24/24 Negative, 8/8 Positive, Matrix PASS).**
3. **Manifest & Arithmetic Reconciliation:** **33/33 suites PASS, 272/272 tests PASS, 0 failed** (`138 + 76 + 47 + 11 = 272`).
4. **TypeScript Diagnostics (`npx tsc --noEmit`):** **1,511** total repo diagnostics (exit code 1 — repo-wide TypeScript build is **not** claimed clean), **0 diagnostics** across all 17 closure files and **0 errors added** on remediated lines.
5. **Production Build (`vite build` / `compile_applet`):** **PASS**.

---

## 2. Gate 055 & Gate 056 Root Causes, Kernel Fixes & Retained Negative Proofs

### A. Root Causes Identified in Production Kernel & Evaluators
1. `DocumentEvaluator.evaluate` (`src/engine/cad-kernel/document/DocumentEvaluator.ts`):
   - `constructTopologyLineage` did not persist `{ geometryHash, topologyHash }` on `doc.topologyMap.hashes`.
   - Failed `DocumentEvaluationResult` omitted `error`, producing opaque `EVALUATION_FAILURE: Unknown` strings in downstream dispatchers.
   - Assemblies resolving `0` components (`{ components: [], mates: [] }`) were treated as truthy, setting `outputStatus = 'VALID'` even with no evaluated solid or resolved component.
2. `FeatureExecution.executeExtrude` (`src/engine/cad-kernel/history/FeatureExecution.ts`):
   - **Critical Finding:** Lines 391–405 synthesized a default `100 x 60` rectangular point loop whenever an empty sketch had zero `entities` and zero `points`, even when no `width`, `height`, or `minX` dimensions existed. Tightened guard to require explicit dimension parameters before constructing rectangular fallback points, so empty/unbacked sketches strictly fail closed with `Invalid sketch profile` without fabricating synthetic B-Rep geometry.
3. `RoundTripCoordinator` & `StateSyncEngine`:
   - `RoundTripCoordinator.ts` updated `afterGeometrySignature` to resolve `updatedDoc.derived?.bRepHash || topologyMap.hashes.geometryHash`.
   - `StateSyncEngine.ts` added public `getDocument(documentId)` accessor.

### B. Gate 055 (`HardAcceptanceGate055`) Proof Evidence
- **Positive Round-Trips (`RoundTripPositiveProofs.ts`):** Base document starts with a valid closed `10x10x10` `SK-1` + `F-1` (`bRepHash = 9058b426...`).
  - `RT-POS-001` (`JOIN`, `depth: 25`): passes round trip (`rev 10 -> 11`), produces real B-Rep solid (`1` solid, `>= 6` faces) and SHA-256 `bRepHash = 08e150f66c14ffc1aecc1189b7768d5c48e0658b61ef46084a02a2ef12a231b1` matching viewport projection.
  - `RT-POS-005` (`SK-2` `30x30x30 JOIN`): produces `bRepHash = 6a129ba153fec2a55adab38fd1f8303719a1bba8e6475d59cd43658babc0da6a` and synced feature tree.
  - `RT-POS-004` (`SK-3` `40x40x40 JOIN`): produces `bRepHash = 362eb798a04348ef947693286d7afb94fb2cf0dbbae03e558f8902242c88c2aa` and synced viewport projection.
- **Negative Proofs (`RoundTripNegativeProofs.ts` — 6/6 PASS):**
  - `RT-NEG-009` fixed to supply a valid closed `SK-1` on stale `rev3Doc` so kernel regeneration completes to rev 4 and `StateSyncEngine.applyMutation` genuinely blocks it (`Sync Engine Rejected Mutation: Out-of-Order event rejected`).
  - **Retained Negative Rejection (`RT-NEG-024`):** Explicitly executes `FEATURE_EXTRUDE` against empty `SK-EMPTY` (`entities: []`) and asserts `roundTripVerdict === 'FAIL'`, `uiStatus === 'FAILED'`, `uiViewportState === null`, and `before.geomHash=EMPTY, after.geomHash=EMPTY`.

### C. Gate 056 (`HardAcceptanceGate056` / `TP-NEG-011`) Proof Evidence
- **`TP-NEG-011` (`ToolNegativeProofs.ts`):**
  - **Part A1 (Unbacked default doc):** `createDefaultDocument` seeded with fake `bRepHash = 'HASH_INIT_001'` strips `bRepHash` to `undefined` with `evaluatedShape === undefined`.
  - **Part A2 (Invalid empty-sketch PART doc):** Seeded with `SK-EMPTY` (`entities: []`) + `F-BAD` (`EXTRUDE`) + `CACHED_FAKE_HASH_011`. With the `FeatureExecution.ts` synthetic fallback removed, `DocumentEvaluator.evaluate` fails closed (`success: false`, `evaluatedShape: undefined`, `bRepHash: undefined`, `outputStatus: 'INVALIDATED'`).
  - **Part B (Valid parametric PART doc):** Seeded with valid closed `40x40` `SK-1`, `depth: 20`, and `CACHED_FAKE_HASH_011`: kernel runs real B-Rep extrusion and replaces the fake hash with SHA-256 `172c46590bdeac5c8f9b528c3f5dc2cc1f8d169434772f250f36e24d2d1140db`; mutating `depth` to `45` produces distinct SHA-256 hash `de5eb352faaa34a900f933b8173fd670619b85218255864050971646a99100a3`.

---

## 3. Evidence Manifest 270 vs 272 / 274 Discrepancy Reconciliation

| Batch | Suites | Pre-Remediation (Passed / Failed / Total) | Post-Remediation (Passed / Failed / Total) | Source of Prior Discrepancy |
|-------|--------|-------------------------------------------|--------------------------------------------|-----------------------------|
| Batch 1 (Core Closure & Integration) | 10 | 138 / 0 / 138 | **138 / 0 / 138** | Exact match |
| Batch 2 (Geometry, STEP, PMI, Graph) | 10 | 76 / 0 / 76 | **76 / 0 / 76** | Exact match |
| Batch 3 (Gates 052–056, Boolean, Validator) | 10 | 45 / 2 / **47** | **47 / 0 / 47** | Batch 3 had 47 total tests (`45 pass + 2 fail`), not `47 pass + 2 fail (= 49)` |
| Extra Geometry Suites | 3 | 11 / 0 / 11 | **11 / 0 / 11** | Exact match |
| **Total** | **33** | **270 / 2 / 272** | **272 / 0 / 272** | `47 - 45 = 2` inflation resolved |

---

## 4. TypeScript Standalone Diagnostics Classification (`npx tsc --noEmit`)

- **Command Status:** Exit code `1` — **1,511** total workspace diagnostics (down from `1,517` pre-remediation, `1,519` pre-P4F-F, `5,648` recovery, `6,647` P3 baseline, `7,087` original pre-repair). The full repository TypeScript check does **not** pass cleanly; remaining errors are concentrated in legacy UI workbench panels and pre-existing simulation/NC modules outside closure scope:
  - **By Directory:** `src/components`: **990**, `src/engine`: **492**, `src/verification`: **29**.
  - **Top Error Codes:** `TS2339` (569), `TS2322` (226), `TS18047` (91), `TS2345` (90), `TS18048` (90), `TS7006` (88), `TS2353` (65), `TS2305` (49).
  - **Closure & Remediation Scope:** **0 diagnostics** across all 17 original closure files (`DocumentEvaluator.ts` included); **0 added diagnostics** in remediation files (`RoundTripCoordinator.ts`: 0, `RoundTripPositiveProofs.ts`: 0, `WP04FeatureQualification.test.ts`: 0; pre-existing only in `StateSyncEngine.ts`: 11, `RoundTripNegativeProofs.ts`: 3, `ToolNegativeProofs.ts`: 3, `FeatureExecution.ts`: 1).
