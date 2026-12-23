# SECP Phase 4 Production Blocker Forensic Triage & Prioritization Report

**Mission ID:** `SECP-PHASE4-PRODUCTION-BLOCKER-FORENSIC-TRIAGE-AND-PRIORITIZATION-001`  
**Triage Mission Verdict:** **`PASS`** (All **319/319** blockers across **246/246** files independently extracted, line-inspected, classified with concrete proof, and mapped — `UNPROVEN = 0`)  
**Platform Certification / Gate350 Status (Unchanged):** **`NOT_CERTIFIED`** (`Gate350 = 0/53`, **NO** production readiness granted; `ProductionArtifactValidator` rules and protected `Gate350` files untouched)  
**Validator Policy Verified:** `ARTIFACT_CLASSIFICATION_POLICY_V2` (`4627` scanned files)  
**Machine-Readable Inventory & 246-File SHA-256 Manifest:** [`docs/SECP-PHASE4-BLOCKER-319-INVENTORY-MANIFEST.json`](./SECP-PHASE4-BLOCKER-319-INVENTORY-MANIFEST.json) (SHA-256: `122333cef9b0a8681e8a58e52c143e174d0614bd4b0e3487dec367edabf9072c`)

---

## 1. Executive Forensic Summary

An independent static, AST-contextual, and import-reachability forensic audit was executed across all **319** production blocker entries spanning **246** source files reported by `ProductionArtifactValidator` under `ARTIFACT_CLASSIFICATION_POLICY_V2` (yielding **1,062** triggering lines).

- **Genuine Blocking Findings (`REAL_*`) = 62 entries (19.4%):** **24 P0** critical defects/security/authority gaps + **35 P1** operational/gate/physics gaps + **2 P2** / **1 P3** lower-impact items. These **62** findings represent the *actual* engineering, security, and external PKI/HSM work required.
- **Isolated Test Harnesses Inside Production Tree (`TEST_ONLY`) = 76 entries (23.8%):** Negative-proof tests, benchmarks, and gate fixtures residing inside `src/engine/` rather than `__tests__/`.
- **Proven Non-Blockers = 181 entries (56.7%):** Strictly backed by line-level proof (`118` proven false positives, `33` documentation-only prose, `30` exact multi-token line-subset duplicates).
- **Zero Suppression Guarantee:** Zero validator rules were relaxed, zero files were excluded, and **`24` P0** genuine blockers—including silent browser OCCT mock fallback, hardcoded LEFM fracture parameters, volatile IndexedDB fallback, weak 32-bit FNV hashes masquerading as SHA-256, synthetic provenance hashes, hardcoded `true` gates, and unprovisioned PKI/HSM keys—are exposed cleanly.

---

## 2. Independent Forensic Classification Matrix

| Forensic Classification | Entry Count | % of 319 | Definition & Evidentiary Standard |
| --- | ---: | ---: | --- |
| `REAL_PRODUCTION_DEFECT` | 26 | 8.2% | Runtime mock fallback, hardcoded engineering physics/geometry values, stubbed solvers, or silent volatile storage. |
| `REAL_SECURITY_BLOCKER` | 4 | 1.3% | Weak non-cryptographic hash pretending to be SHA-256, hardcoded `ACTIVE` authz stub, empty SHA-256 placeholder, stub TLS PEM. |
| `REAL_TRUST_OR_AUTHORITY_GAP` | 32 | 10.0% | Fabricated/literal provenance hashes, hardcoded `PASS`/`true` in gates, `MOCK_EVIDENCES` in runtime verifier, unprovisioned PKI/HSM keys. |
| `TEST_ONLY` | 76 | 23.8% | Adversarial negative-proof tests, benchmarks, and test harnesses located under `src/engine/` instead of `__tests__/`. |
| `DOCUMENTATION_ONLY` | 33 | 10.3% | JSDoc comments, section headers, or report prose stating anti-mock policies without mock code. |
| `FALSE_POSITIVE_PROVEN` | 118 | 37.0% | Proven non-defects: CamelCase `ToDo` substring collisions (`8`), PCB `stub trace` (`1`), fail-closed error structs (`3`), anti-spoof regexes/schemas/diagnostics (`106`). |
| `DUPLICATE_PROVEN` | 30 | 9.4% | Secondary token-category entries in the same file whose exact line set is `⊆` the file's primary entry line set. |
| `UNPROVEN` | 0 | 0.0% | Zero entries left unclassified. |
| **TOTAL** | **319** | **100.0%** | **All 319 entries accounted for across 246 unique files.** |

### Priority Distribution
- **`P0` (Direct Engineering / Trust / Security / Data-Loss Risk):** **24** entries
- **`P1` (Prevents Reliable Production Operation / Gate Integrity):** **35** entries
- **`P2` (Significant Engineering / Operational / Test Isolation Debt):** **72** entries
- **`P3` (Non-Blocking Benchmark / Extended Reporting Polish):** **7** entries
- **`N/A` (Non-Blocker: `FALSE_POSITIVE_PROVEN` + `DOCUMENTATION_ONLY` + `DUPLICATE_PROVEN`):** **181** entries

---

## 3. Production Criticality Map

### 3.1 System Impact Distribution Across Critical Domains

| Canonical / Operational Domain | Total Linked Entries | Genuine Blockers (`REAL_*`) | Key P0/P1 Risks |
| --- | ---: | ---: | --- |
| **CanonicalEngineeringRevision** | 35 | **13** | BooleanSplitter.ts, IndependentBRepValidator.ts, FeatureExecution.ts, ParametricRegenerationEngine.ts |
| **Evidence Roots** | 26 | **4** | BOMGraphEngine.ts, IndependentRuntimeVerifier.ts, IndexedDbEngine.ts |
| **ProductionArtifactValidator** | 44 | **3** | None at P0 |
| **Collision Authority** | 6 | **3** | None at P0 |
| **Solver execution** | 265 | **50** | KinematicDOFEngine.ts, BooleanSplitter.ts, IndependentBRepValidator.ts, FeatureExecution.ts |
| **Certification / Attestation** | 211 | **27** | HardAcceptanceGate021.ts, ValidationGate250.ts, HardAcceptanceGate196.ts, EngineeringWorkflowEngine.ts |
| **Persistence / Backup / Recovery** | 26 | **4** | BOMGraphEngine.ts, IndependentRuntimeVerifier.ts, IndexedDbEngine.ts |
| **Production API / UI** | 12 | **6** | IndexedDbEngine.ts |
| **External trust infrastructure** | 8 | **4** | HardAcceptanceGate347.ts |

### 3.2 Direct Catastrophic Failure Modes (Real Blockers Mapped to Failure Vector)

#### Accepts Incorrect Geometry / Physics (**13** real blocker entries)
- `#3` **[`P0` | `DEF-ASM-001`]** `src/engine/assembly/kinematics/KinematicDOFEngine.ts` (L108-116): Lines 108-116 compute synthetic descending mockSingularValues instead of true SVD/Jacobi singular values.
- `#47` **[`P1` | `DEF-CAD-007`]** `src/engine/cad/direct/GeometricIntentRecognizer.ts` (L8-8): Infers geometry intent by entity.id substring match while validatePreservation defaults to true.
- `#48` **[`P1` | `DEF-CAD-006`]** `src/engine/cad/drawing/DrawingEngine.ts` (L103-103): Lines 103-107 hardcode EDGE_WIDTH=50.0, EDGE_HEIGHT=30.0 instead of actual B-Rep geometric measurement.
- `#58` **[`P0` | `DEF-CAD-004`]** `src/engine/cad-kernel/boolean/BooleanSplitter.ts` (L352-352): Line 352 defines linear X-axis dummyCurve placeholder inside split face builder (reachable from Gate350 bindings).
- `#63` **[`P0` | `DEF-CAD-003`]** `src/engine/cad-kernel/brep/IndependentBRepValidator.ts` (L212-218): Lines 214 & 218 return hardcoded volume=1000.0 and surfaceArea=600.0 ("Dummy for test cube").
- `#66` **[`P0` | `DEF-CAD-005`]** `src/engine/cad-kernel/history/FeatureExecution.ts` (L637-657): Lines 637-657 synthesize dummyFace/dummySolid fallback for Hole feature when no target solid exists (reachable from Gate350).
- `#94` **[`P0` | `DEF-CFD-001`]** `src/engine/cfd3d/conservation/enforcement/ConservationEnforcementEngine.ts` (L123-129): Lines 123-138 populate momentumDirDummy & zeroed energyMetrics with passed:true without momentum/energy balance calculation.
- `#97` **[`P0` | `DEF-CFD-002`]** `src/engine/cfd3d/solvers/rans/GenericTurbulenceModel.ts` (L16-106): Returns TransportEquationPlaceholder[], all-zero Reynolds stresses, and unconditional validate():true / verify():true.
- `#127` **[`P0` | `DEF-CAD-009`]** `src/engine/drone/production/Drone001BProductionKernelEngine.ts` (L688-705): Lines 688-705 executeProductionInterop() ignores cadResult argument and exports hardcoded dummyEntities box to STEP.
- `#163` **[`P1` | `DEF-FEM-002`]** `src/engine/fem/bc/LoadAssembler.ts` (L223-223): Lines 223-231 emit INFO issue on THERMAL_STUB without failing closed on unimplemented thermal load.
- `#172` **[`P0` | `DEF-CAD-001`]** `src/engine/geometry/GeometryKernelManager.ts` (L3-37): Catch fallback instantiates createBrowserMockOcInstance() and declares KernelStatus.READY when OCCT WASM fails.
- `#189` **[`P0` | `DEF-CAD-002`]** `src/engine/kernels/occt/loader.ts` (L19-661): Contains 106 lines of MockPnt/MockDir/MockShape JS simulation fallback returned whenever OCCT WASM cannot load.
- `#201` **[`P0` | `DEF-MAT-001`]** `src/engine/materials/SafetyFactorEngine271.ts` (L259-262): Lines 259-262 use hardcoded mockYieldPa and mockCrackLength=0.005 inside FRACTURE_LEFM_MODE_I SSY check.

#### Loss of Cryptographic Provenance (**8** real blocker entries)
- `#46` **[`P0` | `TRUST-PROV-001`]** `src/engine/bom/graph/BOMGraphEngine.ts` (L31-31): Line 31 stamps literal graphHash: MOCK_ASSEMBLY_GRAPH_HASH in canonical BOM snapshot.
- `#68` **[`P0` | `TRUST-PROV-002`]** `src/engine/cad-kernel/parametric/ParametricRegenerationEngine.ts` (L444-461): Lines 444-465 stamp MOCK_PROV_ENTITY / MOCK_HASH_ENTITY / MOCK_PROV_MODEL on regenerated models.
- `#111` **[`P1` | `SEC-HASH-002`]** `src/engine/custody/HardAcceptanceGate167.ts` (L56-56): Line 56 embeds empty SHA-256 placeholder digest e3b0c442... in custody transition test.
- `#190` **[`P0` | `TRUST-PROV-005`]** `src/engine/manufacturing/ProductionDFMDecisionEngine.ts` (L149-159): Lines 149 & 159 fabricate featureId: f-dummy and provenance: p-dummy when features array is empty.
- `#199` **[`P1` | `TRUST-PROV-006`]** `src/engine/materials/ImportPipeline.ts` (L32-32): Line 32 hardcodes sourceHash: TODO_HASH on imported material records.
- `#207` **[`P0` | `TRUST-PROV-004`]** `src/engine/parametric-cad/CADPackageEngine.ts` (L22-32): Lines 22-32 synthesize empty dummyPart to mint assembly provenance.
- `#230` **[`P0` | `TRUST-TEL-001`]** `src/engine/runtime_telemetry/IndependentRuntimeVerifier.ts` (L46-46): Line 46 computes root hash over hardcoded SHA256("MOCK_EVIDENCES") inside production runtime truth verifier (while line 35 is comment).
- `#236` **[`P0` | `TRUST-PROV-003`]** `src/engine/sketch/IndustrialVariationalSolver.ts` (L102-623): Lines 102-199 stamp hardcoded mockProv (prov-01 / hash-01) across 30 sketch entities.

#### Certification / Acceptance Gate Bypass (**26** real blocker entries)
- `#28` **[`P1` | `TRUST-AUDIT-001`]** `src/engine/audit/ZeroHiddenCapabilityAuditEngine.ts` (L24-1597): scanMockStubs() returns static findings with isProductionMock: false instead of performing full dynamic verification.
- `#33` **[`P1` | `TRUST-AUDIT-002`]** `src/engine/audit/ZeroPhantomCapabilityAuditEngine.ts` (L7-891): scanForMockStubs() returns static MOCK-SCAN-001 with isProductionMock: false.
- `#49` **[`P1` | `TRUST-GATE-008`]** `src/engine/cad/fillet/HardAcceptanceGate198.ts` (L51-51): Line 51 marks Edge Propagation test mocked for now.
- `#56` **[`P1` | `TRUST-GATE-014`]** `src/engine/cad/surface/SheetMetalTruthAcceptanceGate.ts` (L113-116): Lines 113-119 hardcode verdict:"PASS" unconditionally on fakeFlatId test.
- `#70` **[`P0` | `TRUST-GATE-002`]** `src/engine/cad-kernel/tolerance/HardAcceptanceGate021.ts` (L150-150): Lines 150-152 hardcode return true in testIntegration() with comment admitting simple mock (reachable from Gate350).
- `#83` **[`P1` | `TRUST-GATE-007`]** `src/engine/certification/HardAcceptanceGate164.ts` (L242-242): Line 242 creates synthetic mock attestation instead of verifying external trust key.
- `#106` **[`P1` | `TRUST-GATE-003`]** `src/engine/collision-authority/HardAcceptanceGateP3.ts` (L51-51): Line 51 supplies brepHash: "MOCK", meshHash: "MOCK" in server-reachable Gate P3.
- `#107` **[`P1` | `TRUST-GATE-004`]** `src/engine/collision-authority/HardAcceptanceGateP4.ts` (L52-52): Line 52 supplies brepHash: "MOCK", meshHash: "MOCK" in server-reachable Gate P4.
- `#108` **[`P1` | `TRUST-GATE-005`]** `src/engine/collision-authority/HardAcceptanceGateP5.ts` (L45-45): Line 45 supplies brepHash: "MOCK", meshHash: "MOCK" in server-reachable Gate P5.
- `#111` **[`P1` | `SEC-HASH-002`]** `src/engine/custody/HardAcceptanceGate167.ts` (L56-56): Line 56 embeds empty SHA-256 placeholder digest e3b0c442... in custody transition test.
- `#138` **[`P1` | `TRUST-AI-001`]** `src/engine/engineering_ai/root_cause/RootCauseEngine.ts` (L132-132): Lines 132-134 hardcode const independentVerified = true to emit VERIFIED_ROOT_CAUSE.
- `#144` **[`P1` | `TRUST-GATE-010`]** `src/engine/engineering_webgpu/HardAcceptanceGate296.ts` (L35-815): Line 815 hardcodes zeroFakeGPUVerified: true alongside DummyReadback buffer test.
- `#145` **[`P1` | `TRUST-GATE-010`]** `src/engine/engineering_webgpu/HardAcceptanceGate296.ts` (L499-500): Line 815 hardcodes zeroFakeGPUVerified: true alongside DummyReadback buffer test.
- `#166` **[`P1` | `TRUST-GATE-012`]** `src/engine/fem/fatigue/HardAcceptanceGate086.ts` (L383-427): Lines 383-427 populate return evidence with static dummyEvidence instead of computed fatigue proof.
- `#180` **[`P0` | `TRUST-GATE-001`]** `src/engine/industrial-os/HardAcceptanceGate196.ts` (L150-150): Lines 150-175 hardcode c17..c22=true for self-intersection and healing checks.
- `#181` **[`P1` | `TRUST-GATE-011`]** `src/engine/industrial-os/capabilities/HardAcceptanceGate155.ts` (L88-266): Lines 88-96, 258-266 register and check mockProvider inside capability gate.
- `#183` **[`P0` | `SEC-AUTHZ-001`]** `src/engine/industrial-os/workflows/EngineeringWorkflowEngine.ts` (L540-547): Lines 540-547 pass synthetic dummyObject = { id: objId, objectType: GEOMETRY, status: ACTIVE } into CapabilityPolicyEvaluator, bypassing canonical object authorization.
- `#217` **[`P1` | `TRUST-CERT-002`]** `src/engine/quality-metrology/MetrologyEngine.ts` (L179-179): Production MetrologyEngine exposes registerMockCertificate() on runtime class.
- `#219` **[`P0` | `TRUST-CERT-001`]** `src/engine/release/IndustrialReadinessEngine.ts` (L96-98): Lines 96-98 supply dummy upstream hashes (secp096Hash/097/098: dummy) in readiness check.
- `#232` **[`P0` | `TRUST-PKI-001`]** `src/engine/security/HardAcceptanceGate347.ts` (L1002-1013): Line 1207 records active reliance on mock/ephemeral keys pending external production KMS/HSM provisioning.
- `#233` **[`P0` | `TRUST-PKI-001`]** `src/engine/security/HardAcceptanceGate347.ts` (L1207-1207): Line 1207 records active reliance on mock/ephemeral keys pending external production KMS/HSM provisioning.
- `#252` **[`P1` | `TRUST-GATE-013`]** `src/engine/validation/HardAcceptanceGate050.ts` (L296-302): Lines 296-300 check zeroMockLeakage via fallback array ["BRep","STEP","IGES"] that always passes.
- `#258` **[`P1` | `TRUST-GATE-006`]** `src/engine/validation/HardAcceptanceGate064.ts` (L42-43): Lines 42-43 register mock metrology certificate inside acceptance gate.
- `#261` **[`P1` | `SEC-TLS-001`]** `src/engine/validation/HardAcceptanceGate079.ts` (L100-100): Line 100 injects stub PEM certificate tlsCaCert: CERT_PEM_STUB_SECURE.
- `#291` **[`P1` | `TRUST-GATE-CONFESSION`]** `src/engine/validation/HardAcceptanceGate102_4.ts` (L12-12): Lines [12] admit mocked/placeholder logic: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.random)
- `#314` **[`P1` | `TRUST-REL-001`]** `src/engine/validation/SystemReleaseManager.ts` (L29-68): Line 68 hardcodes zeroMockCompliant: true unconditionally.

#### Canonical State / Revision Corruption (**10** real blocker entries)
- `#46` **[`P0` | `TRUST-PROV-001`]** `src/engine/bom/graph/BOMGraphEngine.ts` (L31-31): Line 31 stamps literal graphHash: MOCK_ASSEMBLY_GRAPH_HASH in canonical BOM snapshot.
- `#68` **[`P0` | `TRUST-PROV-002`]** `src/engine/cad-kernel/parametric/ParametricRegenerationEngine.ts` (L444-461): Lines 444-465 stamp MOCK_PROV_ENTITY / MOCK_HASH_ENTITY / MOCK_PROV_MODEL on regenerated models.
- `#85` **[`P1` | `DEF-SYNC-001`]** `src/engine/certification/truth/CompetitiveCapabilityMatrix.ts` (L225-225): Line 225 records active architectural gap: state sync uses local mock websocket transport and predictive physics fallbacks.
- `#111` **[`P1` | `SEC-HASH-002`]** `src/engine/custody/HardAcceptanceGate167.ts` (L56-56): Line 56 embeds empty SHA-256 placeholder digest e3b0c442... in custody transition test.
- `#190` **[`P0` | `TRUST-PROV-005`]** `src/engine/manufacturing/ProductionDFMDecisionEngine.ts` (L149-159): Lines 149 & 159 fabricate featureId: f-dummy and provenance: p-dummy when features array is empty.
- `#199` **[`P1` | `TRUST-PROV-006`]** `src/engine/materials/ImportPipeline.ts` (L32-32): Line 32 hardcodes sourceHash: TODO_HASH on imported material records.
- `#207` **[`P0` | `TRUST-PROV-004`]** `src/engine/parametric-cad/CADPackageEngine.ts` (L22-32): Lines 22-32 synthesize empty dummyPart to mint assembly provenance.
- `#230` **[`P0` | `TRUST-TEL-001`]** `src/engine/runtime_telemetry/IndependentRuntimeVerifier.ts` (L46-46): Line 46 computes root hash over hardcoded SHA256("MOCK_EVIDENCES") inside production runtime truth verifier (while line 35 is comment).
- `#236` **[`P0` | `TRUST-PROV-003`]** `src/engine/sketch/IndustrialVariationalSolver.ts` (L102-623): Lines 102-199 stamp hardcoded mockProv (prov-01 / hash-01) across 30 sketch entities.
- `#239` **[`P0` | `DEF-PERSIST-001`]** `src/engine/storage/IndexedDbEngine.ts` (L24-304): Lines 24-38 fall back silently to volatile in-memory __SECP_MOCK_INDEXED_DB__ while isSupported() returns true.

#### Issuance of Untrusted / Unverified Certificate (**26** real blocker entries)
- `#28` **[`P1` | `TRUST-AUDIT-001`]** `src/engine/audit/ZeroHiddenCapabilityAuditEngine.ts` (L24-1597): scanMockStubs() returns static findings with isProductionMock: false instead of performing full dynamic verification.
- `#33` **[`P1` | `TRUST-AUDIT-002`]** `src/engine/audit/ZeroPhantomCapabilityAuditEngine.ts` (L7-891): scanForMockStubs() returns static MOCK-SCAN-001 with isProductionMock: false.
- `#49` **[`P1` | `TRUST-GATE-008`]** `src/engine/cad/fillet/HardAcceptanceGate198.ts` (L51-51): Line 51 marks Edge Propagation test mocked for now.
- `#56` **[`P1` | `TRUST-GATE-014`]** `src/engine/cad/surface/SheetMetalTruthAcceptanceGate.ts` (L113-116): Lines 113-119 hardcode verdict:"PASS" unconditionally on fakeFlatId test.
- `#70` **[`P0` | `TRUST-GATE-002`]** `src/engine/cad-kernel/tolerance/HardAcceptanceGate021.ts` (L150-150): Lines 150-152 hardcode return true in testIntegration() with comment admitting simple mock (reachable from Gate350).
- `#83` **[`P1` | `TRUST-GATE-007`]** `src/engine/certification/HardAcceptanceGate164.ts` (L242-242): Line 242 creates synthetic mock attestation instead of verifying external trust key.
- `#106` **[`P1` | `TRUST-GATE-003`]** `src/engine/collision-authority/HardAcceptanceGateP3.ts` (L51-51): Line 51 supplies brepHash: "MOCK", meshHash: "MOCK" in server-reachable Gate P3.
- `#107` **[`P1` | `TRUST-GATE-004`]** `src/engine/collision-authority/HardAcceptanceGateP4.ts` (L52-52): Line 52 supplies brepHash: "MOCK", meshHash: "MOCK" in server-reachable Gate P4.
- `#108` **[`P1` | `TRUST-GATE-005`]** `src/engine/collision-authority/HardAcceptanceGateP5.ts` (L45-45): Line 45 supplies brepHash: "MOCK", meshHash: "MOCK" in server-reachable Gate P5.
- `#111` **[`P1` | `SEC-HASH-002`]** `src/engine/custody/HardAcceptanceGate167.ts` (L56-56): Line 56 embeds empty SHA-256 placeholder digest e3b0c442... in custody transition test.
- `#138` **[`P1` | `TRUST-AI-001`]** `src/engine/engineering_ai/root_cause/RootCauseEngine.ts` (L132-132): Lines 132-134 hardcode const independentVerified = true to emit VERIFIED_ROOT_CAUSE.
- `#144` **[`P1` | `TRUST-GATE-010`]** `src/engine/engineering_webgpu/HardAcceptanceGate296.ts` (L35-815): Line 815 hardcodes zeroFakeGPUVerified: true alongside DummyReadback buffer test.
- `#145` **[`P1` | `TRUST-GATE-010`]** `src/engine/engineering_webgpu/HardAcceptanceGate296.ts` (L499-500): Line 815 hardcodes zeroFakeGPUVerified: true alongside DummyReadback buffer test.
- `#166` **[`P1` | `TRUST-GATE-012`]** `src/engine/fem/fatigue/HardAcceptanceGate086.ts` (L383-427): Lines 383-427 populate return evidence with static dummyEvidence instead of computed fatigue proof.
- `#180` **[`P0` | `TRUST-GATE-001`]** `src/engine/industrial-os/HardAcceptanceGate196.ts` (L150-150): Lines 150-175 hardcode c17..c22=true for self-intersection and healing checks.
- `#181` **[`P1` | `TRUST-GATE-011`]** `src/engine/industrial-os/capabilities/HardAcceptanceGate155.ts` (L88-266): Lines 88-96, 258-266 register and check mockProvider inside capability gate.
- `#183` **[`P0` | `SEC-AUTHZ-001`]** `src/engine/industrial-os/workflows/EngineeringWorkflowEngine.ts` (L540-547): Lines 540-547 pass synthetic dummyObject = { id: objId, objectType: GEOMETRY, status: ACTIVE } into CapabilityPolicyEvaluator, bypassing canonical object authorization.
- `#217` **[`P1` | `TRUST-CERT-002`]** `src/engine/quality-metrology/MetrologyEngine.ts` (L179-179): Production MetrologyEngine exposes registerMockCertificate() on runtime class.
- `#219` **[`P0` | `TRUST-CERT-001`]** `src/engine/release/IndustrialReadinessEngine.ts` (L96-98): Lines 96-98 supply dummy upstream hashes (secp096Hash/097/098: dummy) in readiness check.
- `#232` **[`P0` | `TRUST-PKI-001`]** `src/engine/security/HardAcceptanceGate347.ts` (L1002-1013): Line 1207 records active reliance on mock/ephemeral keys pending external production KMS/HSM provisioning.
- `#233` **[`P0` | `TRUST-PKI-001`]** `src/engine/security/HardAcceptanceGate347.ts` (L1207-1207): Line 1207 records active reliance on mock/ephemeral keys pending external production KMS/HSM provisioning.
- `#252` **[`P1` | `TRUST-GATE-013`]** `src/engine/validation/HardAcceptanceGate050.ts` (L296-302): Lines 296-300 check zeroMockLeakage via fallback array ["BRep","STEP","IGES"] that always passes.
- `#258` **[`P1` | `TRUST-GATE-006`]** `src/engine/validation/HardAcceptanceGate064.ts` (L42-43): Lines 42-43 register mock metrology certificate inside acceptance gate.
- `#261` **[`P1` | `SEC-TLS-001`]** `src/engine/validation/HardAcceptanceGate079.ts` (L100-100): Line 100 injects stub PEM certificate tlsCaCert: CERT_PEM_STUB_SECURE.
- `#291` **[`P1` | `TRUST-GATE-CONFESSION`]** `src/engine/validation/HardAcceptanceGate102_4.ts` (L12-12): Lines [12] admit mocked/placeholder logic: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.random)
- `#314` **[`P1` | `TRUST-REL-001`]** `src/engine/validation/SystemReleaseManager.ts` (L29-68): Line 68 hardcodes zeroMockCompliant: true unconditionally.

#### Data Loss / Inability to Recover Persisted State (**1** real blocker entries)
- `#239` **[`P0` | `DEF-PERSIST-001`]** `src/engine/storage/IndexedDbEngine.ts` (L24-304): Lines 24-38 fall back silently to volatile in-memory __SECP_MOCK_INDEXED_DB__ while isSupported() returns true.

---

## 4. Prioritized Remediation Backlog (`P0` / `P1` / `P2` / `P3`)

### 4.1 Priority `P0` — Critical Blockers (**24** items)

#### `#3` [`DEF-ASM-001`] `src/engine/assembly/kinematics/KinematicDOFEngine.ts` (REAL_PRODUCTION_DEFECT, L108-116)
- **Root cause:** Lines 108-116 compute synthetic descending mockSingularValues instead of true SVD/Jacobi singular values. (`L108: const mockSingularValues = Array.from({ length: expectedRank }, (_, i) => {`)
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#46` [`TRUST-PROV-001`] `src/engine/bom/graph/BOMGraphEngine.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L31-31)
- **Root cause:** Line 31 stamps literal graphHash: MOCK_ASSEMBLY_GRAPH_HASH in canonical BOM snapshot. (`L31: graphHash: 'MOCK_ASSEMBLY_GRAPH_HASH', // Link to PATCH-113`)
- **Impact:** High-integrity risk across Evidence Roots, Persistence / Backup / Recovery
- **Affected canonical contract:** Evidence Roots + Persistence / Backup / Recovery
- **Required remediation:** Replace literal MOCK/TODO/dummy provenance hashes with deterministic SHA-256 canonical digests bound to actual evaluated B-Rep/model inputs.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#58` [`DEF-CAD-004`] `src/engine/cad-kernel/boolean/BooleanSplitter.ts` (REAL_PRODUCTION_DEFECT, L352-352)
- **Root cause:** Line 352 defines linear X-axis dummyCurve placeholder inside split face builder (reachable from Gate350 bindings). (`L352: const dummyCurve = {`)
- **Impact:** High-integrity risk across CanonicalEngineeringRevision, Solver execution *(Gate350-reachable)*
- **Affected canonical contract:** CanonicalEngineeringRevision + Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Native/WASM OpenCASCADE Kernel

#### `#63` [`DEF-CAD-003`] `src/engine/cad-kernel/brep/IndependentBRepValidator.ts` (REAL_PRODUCTION_DEFECT, L212-218)
- **Root cause:** Lines 214 & 218 return hardcoded volume=1000.0 and surfaceArea=600.0 ("Dummy for test cube"). (`L212: // Here we approximate or return a dummy if complex, but for a cube it's easy.`)
- **Impact:** High-integrity risk across CanonicalEngineeringRevision, Solver execution
- **Affected canonical contract:** CanonicalEngineeringRevision + Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Native/WASM OpenCASCADE Kernel

#### `#66` [`DEF-CAD-005`] `src/engine/cad-kernel/history/FeatureExecution.ts` (REAL_PRODUCTION_DEFECT, L637-657)
- **Root cause:** Lines 637-657 synthesize dummyFace/dummySolid fallback for Hole feature when no target solid exists (reachable from Gate350). (`L637: const dummyFace = {`)
- **Impact:** High-integrity risk across CanonicalEngineeringRevision, Solver execution *(Gate350-reachable)*
- **Affected canonical contract:** CanonicalEngineeringRevision + Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Native/WASM OpenCASCADE Kernel

#### `#68` [`TRUST-PROV-002`] `src/engine/cad-kernel/parametric/ParametricRegenerationEngine.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L444-461)
- **Root cause:** Lines 444-465 stamp MOCK_PROV_ENTITY / MOCK_HASH_ENTITY / MOCK_PROV_MODEL on regenerated models. (`L444: id: 'MOCK_PROV_ENTITY',`)
- **Impact:** High-integrity risk across CanonicalEngineeringRevision, Solver execution
- **Affected canonical contract:** CanonicalEngineeringRevision + Solver execution
- **Required remediation:** Replace literal MOCK/TODO/dummy provenance hashes with deterministic SHA-256 canonical digests bound to actual evaluated B-Rep/model inputs.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#70` [`TRUST-GATE-002`] `src/engine/cad-kernel/tolerance/HardAcceptanceGate021.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L150-150)
- **Root cause:** Lines 150-152 hardcode return true in testIntegration() with comment admitting simple mock (reachable from Gate350). (`L150: // For the gate, we'll do a simple mock or direct check if possible.`)
- **Impact:** High-integrity risk across CanonicalEngineeringRevision, Solver execution, Certification / Attestation *(Gate350-reachable)*
- **Affected canonical contract:** CanonicalEngineeringRevision + Solver execution + Certification / Attestation
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#94` [`DEF-CFD-001`] `src/engine/cfd3d/conservation/enforcement/ConservationEnforcementEngine.ts` (REAL_PRODUCTION_DEFECT, L123-129)
- **Root cause:** Lines 123-138 populate momentumDirDummy & zeroed energyMetrics with passed:true without momentum/energy balance calculation. (`L123: const momentumDirDummy = {`)
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#97` [`DEF-CFD-002`] `src/engine/cfd3d/solvers/rans/GenericTurbulenceModel.ts` (REAL_PRODUCTION_DEFECT, L16-106)
- **Root cause:** Returns TransportEquationPlaceholder[], all-zero Reynolds stresses, and unconditional validate():true / verify():true. (`L16: TransportEquationPlaceholder`)
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#102` [`SEC-HASH-001`] `src/engine/cfd3d/solvers/validation/ValidationGate250.ts` (REAL_SECURITY_BLOCKER, L13-368)
- **Root cause:** getSHA256Mock() uses weak non-cryptographic 32-bit integer hash prefixed secp-hash-250- instead of cryptographic SHA-256. (`L13: function getSHA256Mock(str: string): string {`)
- **Impact:** High-integrity risk across Solver execution, Certification / Attestation
- **Affected canonical contract:** Solver execution + Certification / Attestation
- **Required remediation:** Replace weak/hardcoded crypto/auth/TLS mock with fail-closed WebCrypto/Node crypto SHA-256, real canonical RBAC object lookup, and KMS/CA trust validation.
- **Required independent test:** Adversarial security test asserting tamper, unauthorized actor, or unprovisioned key fails closed without default pass.
- **Acceptance criteria:** Zero hardcoded hashes/objects/certs; 100% fail-closed security gate verification.
- **Dependencies:** Node Crypto / CanonicalRBACRegistry

#### `#127` [`DEF-CAD-009`] `src/engine/drone/production/Drone001BProductionKernelEngine.ts` (REAL_PRODUCTION_DEFECT, L688-705)
- **Root cause:** Lines 688-705 executeProductionInterop() ignores cadResult argument and exports hardcoded dummyEntities box to STEP. (`L688: const dummyEntities: CadSolidEntity[] = [`)
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#172` [`DEF-CAD-001`] `src/engine/geometry/GeometryKernelManager.ts` (REAL_PRODUCTION_DEFECT, L3-37)
- **Root cause:** Catch fallback instantiates createBrowserMockOcInstance() and declares KernelStatus.READY when OCCT WASM fails. (`L3: import { loadOcct, createBrowserMockOcInstance } from '../kernels/occt/loader';`)
- **Impact:** High-integrity risk across CanonicalEngineeringRevision, Solver execution
- **Affected canonical contract:** CanonicalEngineeringRevision + Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Native/WASM OpenCASCADE Kernel

#### `#180` [`TRUST-GATE-001`] `src/engine/industrial-os/HardAcceptanceGate196.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L150-150)
- **Root cause:** Lines 150-175 hardcode c17..c22=true for self-intersection and healing checks. (`L150: // 17. Self-intersection Detection (Placeholder - implementation usually complex)`)
- **Impact:** High-integrity risk across Solver execution, Certification / Attestation
- **Affected canonical contract:** Solver execution + Certification / Attestation
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#183` [`SEC-AUTHZ-001`] `src/engine/industrial-os/workflows/EngineeringWorkflowEngine.ts` (REAL_SECURITY_BLOCKER, L540-547)
- **Root cause:** Lines 540-547 pass synthetic dummyObject = { id: objId, objectType: GEOMETRY, status: ACTIVE } into CapabilityPolicyEvaluator, bypassing canonical object authorization. (`L540: const dummyObject = { id: objId, objectType: 'GEOMETRY', status: 'ACTIVE' };`)
- **Impact:** High-integrity risk across Certification / Attestation
- **Affected canonical contract:** Certification / Attestation
- **Required remediation:** Replace weak/hardcoded crypto/auth/TLS mock with fail-closed WebCrypto/Node crypto SHA-256, real canonical RBAC object lookup, and KMS/CA trust validation.
- **Required independent test:** Adversarial security test asserting tamper, unauthorized actor, or unprovisioned key fails closed without default pass.
- **Acceptance criteria:** Zero hardcoded hashes/objects/certs; 100% fail-closed security gate verification.
- **Dependencies:** Node Crypto / CanonicalRBACRegistry

#### `#189` [`DEF-CAD-002`] `src/engine/kernels/occt/loader.ts` (REAL_PRODUCTION_DEFECT, L19-661)
- **Root cause:** Contains 106 lines of MockPnt/MockDir/MockShape JS simulation fallback returned whenever OCCT WASM cannot load. (`L19: return createBrowserMockOcInstance();`)
- **Impact:** High-integrity risk across CanonicalEngineeringRevision, Solver execution
- **Affected canonical contract:** CanonicalEngineeringRevision + Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Native/WASM OpenCASCADE Kernel

#### `#190` [`TRUST-PROV-005`] `src/engine/manufacturing/ProductionDFMDecisionEngine.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L149-159)
- **Root cause:** Lines 149 & 159 fabricate featureId: f-dummy and provenance: p-dummy when features array is empty. (`L149: featureId: 'f-dummy',`)
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Replace literal MOCK/TODO/dummy provenance hashes with deterministic SHA-256 canonical digests bound to actual evaluated B-Rep/model inputs.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#201` [`DEF-MAT-001`] `src/engine/materials/SafetyFactorEngine271.ts` (REAL_PRODUCTION_DEFECT, L259-262)
- **Root cause:** Lines 259-262 use hardcoded mockYieldPa and mockCrackLength=0.005 inside FRACTURE_LEFM_MODE_I SSY check. (`L259: const mockYieldPa = allowable.value > 1e6 ? 276e6 : 250;`)
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#207` [`TRUST-PROV-004`] `src/engine/parametric-cad/CADPackageEngine.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L22-32)
- **Root cause:** Lines 22-32 synthesize empty dummyPart to mint assembly provenance. (`L22: const dummyPart: CADPart = {`)
- **Impact:** High-integrity risk across CanonicalEngineeringRevision, Solver execution
- **Affected canonical contract:** CanonicalEngineeringRevision + Solver execution
- **Required remediation:** Replace literal MOCK/TODO/dummy provenance hashes with deterministic SHA-256 canonical digests bound to actual evaluated B-Rep/model inputs.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#219` [`TRUST-CERT-001`] `src/engine/release/IndustrialReadinessEngine.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L96-98)
- **Root cause:** Lines 96-98 supply dummy upstream hashes (secp096Hash/097/098: dummy) in readiness check. (`L96: secp096Hash: 'dummy',`)
- **Impact:** High-integrity risk across Certification / Attestation
- **Affected canonical contract:** Certification / Attestation
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** External PKI / HSM / Trusted Key Registry

#### `#230` [`TRUST-TEL-001`] `src/engine/runtime_telemetry/IndependentRuntimeVerifier.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L46-46)
- **Root cause:** Line 46 computes root hash over hardcoded SHA256("MOCK_EVIDENCES") inside production runtime truth verifier (while line 35 is comment). (`L46: const evidenceHashes = CanonicalTelemetrySerializer.sha256('MOCK_EVIDENCES');`)
- **Impact:** High-integrity risk across Evidence Roots, Persistence / Backup / Recovery
- **Affected canonical contract:** Evidence Roots + Persistence / Backup / Recovery
- **Required remediation:** Replace literal MOCK/TODO/dummy provenance hashes with deterministic SHA-256 canonical digests bound to actual evaluated B-Rep/model inputs.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#232` [`TRUST-PKI-001`] `src/engine/security/HardAcceptanceGate347.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L1002-1013)
- **Root cause:** Line 1207 records active reliance on mock/ephemeral keys pending external production KMS/HSM provisioning. (`L1002: name: 'Rogue / Fake Worker Node Detection',`)
- **Impact:** High-integrity risk across Solver execution, Certification / Attestation, External trust infrastructure
- **Affected canonical contract:** Solver execution + Certification / Attestation + External trust infrastructure
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** External PKI / HSM / Trusted Key Registry

#### `#233` [`TRUST-PKI-001`] `src/engine/security/HardAcceptanceGate347.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L1207-1207)
- **Root cause:** Line 1207 records active reliance on mock/ephemeral keys pending external production KMS/HSM provisioning. (`L1207: observed: 'Dev and test environments utilize mock/ephemeral keys; zero production key leakage.',`)
- **Impact:** High-integrity risk across Solver execution, Certification / Attestation, External trust infrastructure
- **Affected canonical contract:** Solver execution + Certification / Attestation + External trust infrastructure
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** External PKI / HSM / Trusted Key Registry

#### `#236` [`TRUST-PROV-003`] `src/engine/sketch/IndustrialVariationalSolver.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L102-623)
- **Root cause:** Lines 102-199 stamp hardcoded mockProv (prov-01 / hash-01) across 30 sketch entities. (`L102: const mockProv: ProvenanceNode = {`)
- **Impact:** High-integrity risk across CanonicalEngineeringRevision, Solver execution
- **Affected canonical contract:** CanonicalEngineeringRevision + Solver execution
- **Required remediation:** Replace literal MOCK/TODO/dummy provenance hashes with deterministic SHA-256 canonical digests bound to actual evaluated B-Rep/model inputs.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#239` [`DEF-PERSIST-001`] `src/engine/storage/IndexedDbEngine.ts` (REAL_PRODUCTION_DEFECT, L24-304)
- **Root cause:** Lines 24-38 fall back silently to volatile in-memory __SECP_MOCK_INDEXED_DB__ while isSupported() returns true. (`L24: private static get mockStore(): Map<string, any> {`)
- **Impact:** High-integrity risk across Evidence Roots, Persistence / Backup / Recovery, Production API / UI
- **Affected canonical contract:** Evidence Roots + Persistence / Backup / Recovery + Production API / UI
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

### 4.2 Priority `P1` — Production Operation & Gate Integrity Blockers (**35** items)

#### `#28` [`TRUST-AUDIT-001`] `src/engine/audit/ZeroHiddenCapabilityAuditEngine.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L24-1597)
- **Root cause:** scanMockStubs() returns static findings with isProductionMock: false instead of performing full dynamic verification.
- **Impact:** High-integrity risk across Certification / Attestation, ProductionArtifactValidator
- **Affected canonical contract:** Certification / Attestation + ProductionArtifactValidator
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#33` [`TRUST-AUDIT-002`] `src/engine/audit/ZeroPhantomCapabilityAuditEngine.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L7-891)
- **Root cause:** scanForMockStubs() returns static MOCK-SCAN-001 with isProductionMock: false.
- **Impact:** High-integrity risk across Certification / Attestation, ProductionArtifactValidator
- **Affected canonical contract:** Certification / Attestation + ProductionArtifactValidator
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#47` [`DEF-CAD-007`] `src/engine/cad/direct/GeometricIntentRecognizer.ts` (REAL_PRODUCTION_DEFECT, L8-8)
- **Root cause:** Infers geometry intent by entity.id substring match while validatePreservation defaults to true.
- **Impact:** High-integrity risk across CanonicalEngineeringRevision, Solver execution
- **Affected canonical contract:** CanonicalEngineeringRevision + Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#48` [`DEF-CAD-006`] `src/engine/cad/drawing/DrawingEngine.ts` (REAL_PRODUCTION_DEFECT, L103-103)
- **Root cause:** Lines 103-107 hardcode EDGE_WIDTH=50.0, EDGE_HEIGHT=30.0 instead of actual B-Rep geometric measurement.
- **Impact:** High-integrity risk across CanonicalEngineeringRevision, Solver execution
- **Affected canonical contract:** CanonicalEngineeringRevision + Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Native/WASM OpenCASCADE Kernel

#### `#49` [`TRUST-GATE-008`] `src/engine/cad/fillet/HardAcceptanceGate198.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L51-51)
- **Root cause:** Line 51 marks Edge Propagation test mocked for now.
- **Impact:** High-integrity risk across CanonicalEngineeringRevision, Solver execution, Certification / Attestation
- **Affected canonical contract:** CanonicalEngineeringRevision + Solver execution + Certification / Attestation
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#56` [`TRUST-GATE-014`] `src/engine/cad/surface/SheetMetalTruthAcceptanceGate.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L113-116)
- **Root cause:** Lines 113-119 hardcode verdict:"PASS" unconditionally on fakeFlatId test.
- **Impact:** High-integrity risk across CanonicalEngineeringRevision, Solver execution
- **Affected canonical contract:** CanonicalEngineeringRevision + Solver execution
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#80` [`DEF-COMMENT-CONFESSION`] `src/engine/certification/CertificateIntegrityEngine.ts` (REAL_PRODUCTION_DEFECT, L31-31)
- **Root cause:** Lines [31] admit mocked/placeholder logic: // 3. Check Manual Revocation (Mocked for now)
- **Impact:** High-integrity risk across Certification / Attestation
- **Affected canonical contract:** Certification / Attestation
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#83` [`TRUST-GATE-007`] `src/engine/certification/HardAcceptanceGate164.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L242-242)
- **Root cause:** Line 242 creates synthetic mock attestation instead of verifying external trust key.
- **Impact:** High-integrity risk across Solver execution, Certification / Attestation, External trust infrastructure
- **Affected canonical contract:** Solver execution + Certification / Attestation + External trust infrastructure
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** External PKI / HSM / Trusted Key Registry

#### `#85` [`DEF-SYNC-001`] `src/engine/certification/truth/CompetitiveCapabilityMatrix.ts` (REAL_PRODUCTION_DEFECT, L225-225)
- **Root cause:** Line 225 records active architectural gap: state sync uses local mock websocket transport and predictive physics fallbacks.
- **Impact:** High-integrity risk across Certification / Attestation *(Gate350-reachable)*
- **Affected canonical contract:** Certification / Attestation
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#100` [`DEF-CFD-003`] `src/engine/cfd3d/solvers/rans/TurbulenceModelContract.ts` (REAL_PRODUCTION_DEFECT, L131-159)
- **Root cause:** Public RANS contract uses TransportEquationPlaceholder instead of resolved PDE equation contracts.
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#106` [`TRUST-GATE-003`] `src/engine/collision-authority/HardAcceptanceGateP3.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L51-51)
- **Root cause:** Line 51 supplies brepHash: "MOCK", meshHash: "MOCK" in server-reachable Gate P3.
- **Impact:** High-integrity risk across Collision Authority, Solver execution, Certification / Attestation, Production API / UI *(Server-reachable)*
- **Affected canonical contract:** Collision Authority + Solver execution + Certification / Attestation + Production API / UI
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#107` [`TRUST-GATE-004`] `src/engine/collision-authority/HardAcceptanceGateP4.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L52-52)
- **Root cause:** Line 52 supplies brepHash: "MOCK", meshHash: "MOCK" in server-reachable Gate P4.
- **Impact:** High-integrity risk across Collision Authority, Solver execution, Certification / Attestation, Production API / UI *(Server-reachable)*
- **Affected canonical contract:** Collision Authority + Solver execution + Certification / Attestation + Production API / UI
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#108` [`TRUST-GATE-005`] `src/engine/collision-authority/HardAcceptanceGateP5.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L45-45)
- **Root cause:** Line 45 supplies brepHash: "MOCK", meshHash: "MOCK" in server-reachable Gate P5.
- **Impact:** High-integrity risk across Collision Authority, Solver execution, Certification / Attestation, Production API / UI *(Server-reachable)*
- **Affected canonical contract:** Collision Authority + Solver execution + Certification / Attestation + Production API / UI
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#111` [`SEC-HASH-002`] `src/engine/custody/HardAcceptanceGate167.ts` (REAL_SECURITY_BLOCKER, L56-56)
- **Root cause:** Line 56 embeds empty SHA-256 placeholder digest e3b0c442... in custody transition test.
- **Impact:** High-integrity risk across Evidence Roots, Persistence / Backup / Recovery, Solver execution, Certification / Attestation, External trust infrastructure
- **Affected canonical contract:** Evidence Roots + Persistence / Backup / Recovery + Solver execution + Certification / Attestation + External trust infrastructure
- **Required remediation:** Replace weak/hardcoded crypto/auth/TLS mock with fail-closed WebCrypto/Node crypto SHA-256, real canonical RBAC object lookup, and KMS/CA trust validation.
- **Required independent test:** Adversarial security test asserting tamper, unauthorized actor, or unprovisioned key fails closed without default pass.
- **Acceptance criteria:** Zero hardcoded hashes/objects/certs; 100% fail-closed security gate verification.
- **Dependencies:** Node Crypto / CanonicalRBACRegistry

#### `#133` [`DEF-AI-001`] `src/engine/engineering_ai/optimization/AIOptimizationService.ts` (REAL_PRODUCTION_DEFECT, L223-239)
- **Root cause:** Lines 223-239 pass dummyCandidate to regressionGuard rather than real evaluated geometry.
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#135` [`TRUST-GATE-009`] `src/engine/engineering_ai/optimization/OptimizationVerificationGate.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L32-32)
- **Root cause:** Line 32 marks Physical Validity check mocked.
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#138` [`TRUST-AI-001`] `src/engine/engineering_ai/root_cause/RootCauseEngine.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L132-132)
- **Root cause:** Lines 132-134 hardcode const independentVerified = true to emit VERIFIED_ROOT_CAUSE.
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Replace literal MOCK/TODO/dummy provenance hashes with deterministic SHA-256 canonical digests bound to actual evaluated B-Rep/model inputs.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#144` [`TRUST-GATE-010`] `src/engine/engineering_webgpu/HardAcceptanceGate296.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L35-815)
- **Root cause:** Line 815 hardcodes zeroFakeGPUVerified: true alongside DummyReadback buffer test.
- **Impact:** High-integrity risk across Solver execution, Certification / Attestation
- **Affected canonical contract:** Solver execution + Certification / Attestation
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#145` [`TRUST-GATE-010`] `src/engine/engineering_webgpu/HardAcceptanceGate296.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L499-500)
- **Root cause:** Line 815 hardcodes zeroFakeGPUVerified: true alongside DummyReadback buffer test.
- **Impact:** High-integrity risk across Solver execution, Certification / Attestation
- **Affected canonical contract:** Solver execution + Certification / Attestation
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#151` [`TRUST-GATE-CONFESSION`] `src/engine/epc/dynamics/EPC027Verifier.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L72-72)
- **Root cause:** Lines [72] admit mocked/placeholder logic: // We'll apply a synthetic force by mocking the propulsion or just checking the engine logic
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Replace literal MOCK/TODO/dummy provenance hashes with deterministic SHA-256 canonical digests bound to actual evaluated B-Rep/model inputs.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#154` [`DEF-SIM-001`] `src/engine/epc/mission/MissionSimulationEngine.ts` (REAL_PRODUCTION_DEFECT, L92-161)
- **Root cause:** Lines 92 & 161 implement mocked flight controller / autopilot loop.
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#162` [`DEF-FEM-001`] `src/engine/fem/bc/BoundaryConditionTypes.ts` (REAL_PRODUCTION_DEFECT, L17-17)
- **Root cause:** Exposes THERMAL_STUB boundary condition type in production enum.
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#163` [`DEF-FEM-002`] `src/engine/fem/bc/LoadAssembler.ts` (REAL_PRODUCTION_DEFECT, L223-223)
- **Root cause:** Lines 223-231 emit INFO issue on THERMAL_STUB without failing closed on unimplemented thermal load.
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#166` [`TRUST-GATE-012`] `src/engine/fem/fatigue/HardAcceptanceGate086.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L383-427)
- **Root cause:** Lines 383-427 populate return evidence with static dummyEvidence instead of computed fatigue proof.
- **Impact:** High-integrity risk across Solver execution, Certification / Attestation
- **Affected canonical contract:** Solver execution + Certification / Attestation
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#181` [`TRUST-GATE-011`] `src/engine/industrial-os/capabilities/HardAcceptanceGate155.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L88-266)
- **Root cause:** Lines 88-96, 258-266 register and check mockProvider inside capability gate.
- **Impact:** High-integrity risk across Solver execution, Certification / Attestation
- **Affected canonical contract:** Solver execution + Certification / Attestation
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#199` [`TRUST-PROV-006`] `src/engine/materials/ImportPipeline.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L32-32)
- **Root cause:** Line 32 hardcodes sourceHash: TODO_HASH on imported material records.
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Replace literal MOCK/TODO/dummy provenance hashes with deterministic SHA-256 canonical digests bound to actual evaluated B-Rep/model inputs.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#205` [`DEF-CAM-001`] `src/engine/nc/NCPostProcessor.ts` (REAL_PRODUCTION_DEFECT, L45-46)
- **Root cause:** Line 45 uses fixed dummyPointsCount=25 trajectory inside NC post-processor.
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#206` [`DEF-CAD-008`] `src/engine/parametric/ParametricEngine.ts` (REAL_PRODUCTION_DEFECT, L46-49)
- **Root cause:** Constructor invokes initializeMockEngine() auto-seeding synthetic features/parameters.
- **Impact:** High-integrity risk across Solver execution
- **Affected canonical contract:** Solver execution
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#217` [`TRUST-CERT-002`] `src/engine/quality-metrology/MetrologyEngine.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L179-179)
- **Root cause:** Production MetrologyEngine exposes registerMockCertificate() on runtime class.
- **Impact:** High-integrity risk across Certification / Attestation
- **Affected canonical contract:** Certification / Attestation
- **Required remediation:** Replace literal MOCK/TODO/dummy provenance hashes with deterministic SHA-256 canonical digests bound to actual evaluated B-Rep/model inputs.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** External PKI / HSM / Trusted Key Registry

#### `#220` [`DEF-UI-001`] `src/engine/rendering/shared/GpuPickingEngine.ts` (REAL_PRODUCTION_DEFECT, L42-68)
- **Root cause:** Lines 42-68 return hardcoded mockResults instead of GPU picking readback.
- **Impact:** High-integrity risk across Production API / UI
- **Affected canonical contract:** Production API / UI
- **Required remediation:** Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement exact physical/B-Rep calculation or throw explicit fail-closed UNIMPLEMENTED/KERNEL_UNAVAILABLE error.
- **Required independent test:** Independent oracle/analytical physics or B-Rep topological invariant test across non-trivial asymmetric geometries and fault-injection scenarios.
- **Acceptance criteria:** Zero mock fallback execution; analytical/oracle residuals within engineering tolerance or explicit fail-closed error.
- **Dependencies:** Domain Physics / Persistence Storage Backend

#### `#252` [`TRUST-GATE-013`] `src/engine/validation/HardAcceptanceGate050.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L296-302)
- **Root cause:** Lines 296-300 check zeroMockLeakage via fallback array ["BRep","STEP","IGES"] that always passes.
- **Impact:** High-integrity risk across Solver execution, Certification / Attestation
- **Affected canonical contract:** Solver execution + Certification / Attestation
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#258` [`TRUST-GATE-006`] `src/engine/validation/HardAcceptanceGate064.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L42-43)
- **Root cause:** Lines 42-43 register mock metrology certificate inside acceptance gate.
- **Impact:** High-integrity risk across Solver execution, Certification / Attestation
- **Affected canonical contract:** Solver execution + Certification / Attestation
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#261` [`SEC-TLS-001`] `src/engine/validation/HardAcceptanceGate079.ts` (REAL_SECURITY_BLOCKER, L100-100)
- **Root cause:** Line 100 injects stub PEM certificate tlsCaCert: CERT_PEM_STUB_SECURE.
- **Impact:** High-integrity risk across Solver execution, Certification / Attestation
- **Affected canonical contract:** Solver execution + Certification / Attestation
- **Required remediation:** Replace weak/hardcoded crypto/auth/TLS mock with fail-closed WebCrypto/Node crypto SHA-256, real canonical RBAC object lookup, and KMS/CA trust validation.
- **Required independent test:** Adversarial security test asserting tamper, unauthorized actor, or unprovisioned key fails closed without default pass.
- **Acceptance criteria:** Zero hardcoded hashes/objects/certs; 100% fail-closed security gate verification.
- **Dependencies:** Node Crypto / CanonicalRBACRegistry

#### `#291` [`TRUST-GATE-CONFESSION`] `src/engine/validation/HardAcceptanceGate102_4.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L12-12)
- **Root cause:** Lines [12] admit mocked/placeholder logic: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.random)
- **Impact:** High-integrity risk across Solver execution, Certification / Attestation, ProductionArtifactValidator
- **Affected canonical contract:** Solver execution + Certification / Attestation + ProductionArtifactValidator
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

#### `#314` [`TRUST-REL-001`] `src/engine/validation/SystemReleaseManager.ts` (REAL_TRUST_OR_AUTHORITY_GAP, L29-68)
- **Root cause:** Line 68 hardcodes zeroMockCompliant: true unconditionally.
- **Impact:** High-integrity risk across Certification / Attestation
- **Affected canonical contract:** Certification / Attestation
- **Required remediation:** Remove hardcoded PASS/true flags, mock certificates, and dummy upstream hashes; bind gate verification directly to live subsystem execution and external PKI/HSM verification.
- **Required independent test:** Independent negative-proof & tamper-injection test verifying 1-bit input mutation changes canonical hash and fails certification when trust root is absent.
- **Acceptance criteria:** Zero hardcoded provenance strings or unconditional true verdicts; canonical hash determinism verified.
- **Dependencies:** CanonicalProvenanceEngine / SHA-256

### 4.3 Priority `P2` — Operational & Test-Isolation Remediation (**72** items)

Contains **2** non-critical `REAL_PRODUCTION_DEFECT` items plus **70** embedded `TEST_ONLY` harnesses/negative-proofs inside `src/engine/` that must be relocated into `__tests__/`:

| # | File Path | Class | Rule ID | Affected Contract | Required Action |
| ---: | --- | --- | --- | --- | --- |
| 4 | `src/engine/assembly/motionLinks/HardAcceptanceGate228.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 7 | `src/engine/audit/FinalEngineeringClosureEngine.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 8 | `src/engine/audit/FinalEngineeringClosureEngine.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 9 | `src/engine/audit/FinalEngineeringClosureEngine.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 21 | `src/engine/audit/PhantomAdversarialQualificationEngine.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 22 | `src/engine/audit/PhantomAdversarialQualificationEngine.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 23 | `src/engine/audit/PhantomAdversarialQualificationEngine.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 24 | `src/engine/audit/PhantomAdversarialQualificationEngine.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 26 | `src/engine/audit/PhantomAdversarialQualificationTypes.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 27 | `src/engine/audit/PhantomAdversarialQualificationTypes.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 38 | `src/engine/benchmark/boolean/AdversarialSolidFactory.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 51 | `src/engine/cad/multibody/HardAcceptanceGate201.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 55 | `src/engine/cad/surface/SheetMetalTruthAcceptanceGate.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 60 | `src/engine/cad-kernel/boolean/HardAcceptanceGate197.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 62 | `src/engine/cad-kernel/brep/HardAcceptanceGate016.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 71 | `src/engine/cam/collision/HardAcceptanceGate259.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 74 | `src/engine/cam/post-processor/PostProcessorWorkspace.tsx` | `REAL_PRODUCTION_DEFECT` | `DEF-UI-002` | Solver execution + Production API / UI | Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement |
| 77 | `src/engine/cam/toolpath/HardAcceptanceGate256.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 79 | `src/engine/capabilities/CapabilityMirrorNegativeProofs.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 88 | `src/engine/cfd3d/benchmarks/MMSBenchmark.ts` | `REAL_PRODUCTION_DEFECT` | `DEF-CFD-004` | Solver execution | Eliminate synthetic JS mock fallbacks, hardcoded scalar/geometry constants, and unimplemented stubs; implement |
| 91 | `src/engine/cfd3d/conservation/MassConservationEvidencePackage.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 92 | `src/engine/cfd3d/conservation/energy/EnergyConservationEvidencePackage.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 96 | `src/engine/cfd3d/conservation/momentum/MomentumConservationEvidencePackage.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 98 | `src/engine/cfd3d/solvers/rans/HardAcceptanceGate063.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 99 | `src/engine/cfd3d/solvers/rans/HardAcceptanceGate064.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 105 | `src/engine/collaboration/HardAcceptanceGate294.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 119 | `src/engine/digital_twin/HardAcceptanceGate329.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 120 | `src/engine/digital_twin/HardAcceptanceGate329.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 123 | `src/engine/drone/Drone001AdversarialFailureEngine.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 125 | `src/engine/drone/production/Drone001BAdversarialEngine.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 136 | `src/engine/engineering_ai/physics/HardAcceptanceGate133.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 137 | `src/engine/engineering_ai/root_cause/HardAcceptanceGate135.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 139 | `src/engine/engineering_distributed/HardAcceptanceGate303.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 140 | `src/engine/engineering_distributed/HardAcceptanceGate303.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 141 | `src/engine/engineering_hpc/HardAcceptanceGate147.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 142 | `src/engine/engineering_hpc/HardAcceptanceGate148.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 143 | `src/engine/engineering_wasm/HardAcceptanceGate302.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 147 | `src/engine/epc/EPC006Verifier.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 158 | `src/engine/evidence/EvidenceVerificationGate.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 159 | `src/engine/evidence/integrity/EvidenceIntegrityProofSuite.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 160 | `src/engine/evidence/integrity/EvidenceIntegrityProofSuite.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 174 | `src/engine/industrial-os/HardAcceptanceGate190.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 175 | `src/engine/industrial-os/HardAcceptanceGate190.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 176 | `src/engine/industrial-os/HardAcceptanceGate190.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 182 | `src/engine/industrial-os/evidence-bus/HardAcceptanceGate157.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 184 | `src/engine/inspection_twin/HardAcceptanceGate126.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 193 | `src/engine/manufacturing/features/HardAcceptanceGate101.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 195 | `src/engine/manufacturing/toolLibrary/HardAcceptanceGate102.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 198 | `src/engine/materials/HardAcceptanceGate269.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 202 | `src/engine/materials/fatigue/HardAcceptanceGate094.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 203 | `src/engine/materials/fracture/HardAcceptanceGate095.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 204 | `src/engine/materials/temperature/HardAcceptanceGate091.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 210 | `src/engine/persistence-proof/PersistenceNegativeProofs.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 211 | `src/engine/persistence-proof/PersistenceNegativeProofs.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 213 | `src/engine/predictive_engineering/HardAcceptanceGate129.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 218 | `src/engine/regeneration-proof/RegenerationNegativeProofs.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 226 | `src/engine/round-trip/RoundTripNegativeProofs.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 227 | `src/engine/runtime_telemetry/HardAcceptanceGate127.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 228 | `src/engine/runtime_telemetry/HardAcceptanceGate127.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 235 | `src/engine/semantics/SuccessSemanticsNegativeProofs.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 237 | `src/engine/state_sync/HardAcceptanceGate128.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 242 | `src/engine/tool-qualification/ToolNegativeProofs.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 243 | `src/engine/topology/TopologyAdversarialRebindingSuite.ts` | `TEST_ONLY` | `TEST-NEGATIVE-PROOF` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 248 | `src/engine/validation/HardAcceptanceGate046.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 259 | `src/engine/validation/HardAcceptanceGate066.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 260 | `src/engine/validation/HardAcceptanceGate073.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 268 | `src/engine/validation/HardAcceptanceGate095.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 300 | `src/engine/validation/HardAcceptanceGate221.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 301 | `src/engine/validation/HardAcceptanceGate222.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 302 | `src/engine/validation/HardAcceptanceGate300.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 311 | `src/engine/validation/SECP076CrossKernelVerifier.ts` | `TEST_ONLY` | `TEST-HOOK-OPT` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |
| 312 | `src/engine/validation/SECP076PerturbationEngine.ts` | `TEST_ONLY` | `TEST-PERTURB` | Test Isolation Boundary (__tests__/ vs src/engine/) | Relocate embedded test fixtures, benchmark mock payloads, and negative-proof suites out of production src/engi |

### 4.4 Priority `P3` — Non-Blocking Enhancements & Benchmark Hygiene (**7** items)

| # | File Path | Class | Rule ID | Notes / Action |
| ---: | --- | --- | --- | --- |
| 40 | `src/engine/benchmark/cfd/AdaptiveCFDBenchmarkSuite.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Embedded test/benchmark/negative-proof fixture or acceptance-gate sample data on lines [139,140,141,142,225,241,243,245] |
| 41 | `src/engine/benchmark/cfd/AdaptiveCFDBenchmarkSuite.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Embedded test/benchmark/negative-proof fixture or acceptance-gate sample data on lines [184,194,207]; isolate into __tes |
| 43 | `src/engine/benchmark/fem/NonlinearFEMBenchmarkBattery177.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Embedded test/benchmark/negative-proof fixture or acceptance-gate sample data on lines [272,287,730,744,749,763,768,782, |
| 73 | `src/engine/cam/post-processor/PostBenchmarks.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Embedded test/benchmark/negative-proof fixture or acceptance-gate sample data on lines [32,111,175,236,297,351,421,422,4 |
| 76 | `src/engine/cam/tool-library/ToolBenchmarks.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Embedded test/benchmark/negative-proof fixture or acceptance-gate sample data on lines [371,372,373,374,387]; isolate in |
| 194 | `src/engine/manufacturing/simulation/generateReports109.ts` | `REAL_PRODUCTION_DEFECT` | `DEF-RPT-001` | Line 89 notes generated manufacturing simulation reports use placeholders for brevity. |
| 196 | `src/engine/materials/FatigueTestBattery269.ts` | `TEST_ONLY` | `TEST-FIXTURE-HARNESS` | Embedded test/benchmark/negative-proof fixture or acceptance-gate sample data on lines [275,278,292,295,309,312]; isolat |

---

## 5. False-Positive, Documentation-Only & Duplicate Evidence Register

Every non-blocker classification below is backed by line-level forensic proof (**zero** speculative exclusions):

| Classification :: Rule ID | Count | Proof Mechanism & Representative Line Evidence |
| --- | ---: | --- |
| `FALSE_POSITIVE_PROVEN :: FP-SCANNER-OR-SCHEMA` | 59 | Audit/scanner/policy contract or typed boolean/counter field (e.g., isMock:false, mockFallback:false, regex li — e.g. `CapabilityTruthMatrixEngine.ts` (L170-170), `CapabilityTruthMatrixEngine.ts` (L939-939) |
| `DUPLICATE_PROVEN :: DUP-MULTI-TOKEN-LINE` | 30 | Triggering lines [24,66,93,1569,1571] are 100% identical to / subset of primary entry (mock) in same file. — e.g. `ZeroHiddenCapabilityAuditEngine.ts` (L24-1571), `ZeroHiddenCapabilityAuditEngine.ts` (L1569-1569) |
| `FALSE_POSITIVE_PROVEN :: FP-AUDIT-SCHEMA-OR-STRING` | 29 | Static policy/audit schema type, regex, or anti-spoof label on lines [298]. — e.g. `HardAcceptanceGate182.ts` (L298-298), `HardAcceptanceGate349.ts` (L112-112) |
| `DOCUMENTATION_ONLY :: DOC-COMMENT-OR-PROSE` | 29 | Comment, docstring, or report prose stating zero-mock design policy on lines [1]. — e.g. `SimulationAuthorityMock.ts` (L1-1), `PhantomAdversarialQualificationEngine.ts` (L351-351) |
| `FALSE_POSITIVE_PROVEN :: FP-SUBSTR-TODO` | 8 | CamelCase identifier attachErgonomicsToDocument matches "ToDo" substring ("To"+"Document"). — e.g. `CanonicalErgonomicsBridge.ts` (L17-17), `CanonicalHumanKinematicsBridge.ts` (L32-32) |
| `FALSE_POSITIVE_PROVEN :: FP-DIAGNOSTIC-MSG` | 7 | Lines 308,323 rejection message for mock SIG_ORG prefix. — e.g. `CrossOrganizationEvidenceEngine.ts` (L308-323), `HardAcceptanceGate112.ts` (L219-219) |
| `DOCUMENTATION_ONLY :: DOC-SPEC` | 4 | Line 122 explanatory comment describing invariant. — e.g. `BRepMutationGate277.ts` (L122-122), `ParametricRegenerationEngine.ts` (L9-9) |
| `FALSE_POSITIVE_PROVEN :: FP-ANTISPOOF-RULE` | 4 | Lines 44,316,321 reject LEGACY_FAKE_PREFIX="sig-bak-". — e.g. `BackupIntegrityEngine.ts` (L44-321), `IndependentReproductionOracle.ts` (L81-81) |
| `FALSE_POSITIVE_PROVEN :: FP-FAILCLOSED-RULE` | 3 | Line 72 returns false when rmsDeviationMm <= 0. — e.g. `ReverseEngineeringTruthGate.ts` (L72-72), `ConflictEngine.ts` (L76-76) |
| `FALSE_POSITIVE_PROVEN :: FP-FAILCLOSED-VAR` | 2 | Lines 464-476 allocate empty dummyBox strictly inside createErrorResult() error handler. — e.g. `AssemblyInterferenceAnalyzer.ts` (L464-476), `LinearStructuralSolver.ts` (L381-436) |
| `FALSE_POSITIVE_PROVEN :: FP-AUDIT-REGISTRY` | 2 | P1_REJECTED_STUB_VERIFIERS metadata array that documents and rejects P1 stubs. — e.g. `Gate350P1RealBindings.ts` (L13-983), `Gate350P1RealBindings.ts` (L18-18) |
| `FALSE_POSITIVE_PROVEN :: FP-SCANNER-RULE` | 2 | Lines 206-220 search test suite for ".todo(" marker. — e.g. `HardAcceptanceGateP7.ts` (L206-220), `HardAcceptanceGateP8.ts` (L566-583) |
| `FALSE_POSITIVE_PROVEN :: FP-MATH-ZERO-VEC` | 1 | Lines 113-115 pass zeroed Float64Array dummyF as unused RHS vector to extract free-DOF stiffness blocks for ge — e.g. `LinearBucklingAnalysis.ts` (L113-115) |
| `FALSE_POSITIVE_PROVEN :: FP-DOMAIN-PCB` | 1 | Line 347 references electrical PCB "stub trace" topology check, not a code stub. — e.g. `PcbHardAcceptanceGate.ts` (L347-347) |

---

## 6. Complete 319-Blocker Forensic Inventory

Full line-level SHA-256 hashes for all **246** affected files are stored in [`docs/SECP-PHASE4-BLOCKER-319-INVENTORY-MANIFEST.json`](./SECP-PHASE4-BLOCKER-319-INVENTORY-MANIFEST.json).

| # | File Path | Token | Lines | Reach (Srv/G350) | Rule ID | Classification | Prio | Forensic Evidence |
| ---: | --- | --- | --- | :---: | --- | --- | :---: | --- |
| 1 | `src/engine/HardAcceptanceGate182.ts` | `stub` | 298-298 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L298: description: 'Guarantees hashes are dynamically computed from real execution me` |
| 2 | `src/engine/__test_helpers__/SimulationAuthorityMock.ts` | `mock` | 1-1 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L1: // src/engine/__test_helpers__/SimulationAuthorityMock.ts` |
| 3 | `src/engine/assembly/kinematics/KinematicDOFEngine.ts` | `mock` | 108-116 | -/- | `DEF-ASM-001` | `REAL_PRODUCTION_DEFECT` | P0 | `L108: const mockSingularValues = Array.from({ length: expectedRank }, (_, i) => {` |
| 4 | `src/engine/assembly/motionLinks/HardAcceptanceGate228.ts` | `dummy` | 124-638 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L124: const dummyComps: ComponentKinematicState[] = [` |
| 5 | `src/engine/audit/CapabilityTruthMatrixEngine.ts` | `mock` | 170-170 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L170: runtimeExecutionProof: 'Continuous pipeline executed without mock, from user ac` |
| 6 | `src/engine/audit/CapabilityTruthMatrixEngine.ts` | `fake` | 939-939 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L939: negativeValidationProof: '1-bit payload modification or fake hash injection rej` |
| 7 | `src/engine/audit/FinalEngineeringClosureEngine.ts` | `mock` | 12-218 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L12: * - 0 Production Mocks` |
| 8 | `src/engine/audit/FinalEngineeringClosureEngine.ts` | `stub` | 173-468 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L173: const productionMocksCount = zhcReport.mockStubFindings.filter(m => m.isProduct` |
| 9 | `src/engine/audit/FinalEngineeringClosureEngine.ts` | `dummy` | 445-470 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L445: const dummyStats = { totalEvaluatedCapabilities: 18, phantomCount: 1, failCount` |
| 10 | `src/engine/audit/FinalEngineeringClosureTypes.ts` | `mock` | 166-166 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L166: productionMocksCount: number;` |
| 11 | `src/engine/audit/FrontendBackendReconciliationAuditEngine.ts` | `fake` | 89-1383 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L89: fakeStubMockFindingsCount: report06.findings.length,` |
| 12 | `src/engine/audit/FrontendBackendReconciliationAuditEngine.ts` | `stub` | 89-1387 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L89: fakeStubMockFindingsCount: report06.findings.length,` |
| 13 | `src/engine/audit/FrontendBackendReconciliationAuditEngine.ts` | `mock` | 89-1386 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L89: fakeStubMockFindingsCount: report06.findings.length,` |
| 14 | `src/engine/audit/FrontendBackendReconciliationAuditEngine.ts` | `placeholder` | 127-413 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L127: isVisualPlaceholderOnly: false,` |
| 15 | `src/engine/audit/FrontendBackendReconciliationAuditEngine.ts` | `TODO` | 1379-1379 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L1379: 'return\\s+true;\\s*//\\s*TODO',` |
| 16 | `src/engine/audit/FrontendBackendReconciliationAuditTypes.ts` | `placeholder` | 77-77 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L77: isVisualPlaceholderOnly: boolean;` |
| 17 | `src/engine/audit/FrontendBackendReconciliationAuditTypes.ts` | `fake` | 79-261 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L79: hasFakeSuccess: boolean;` |
| 18 | `src/engine/audit/FrontendBackendReconciliationAuditTypes.ts` | `mock` | 104-261 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L104: isMockOrStubInProduction: boolean;` |
| 19 | `src/engine/audit/FrontendBackendReconciliationAuditTypes.ts` | `stub` | 104-261 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L104: isMockOrStubInProduction: boolean;` |
| 20 | `src/engine/audit/HardAcceptanceGate349.ts` | `fake` | 112-112 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L112: { id: 'PATCH349_TestIntegrityAudit', name: 'Test Suite Anti-Triviality & No Fak` |
| 21 | `src/engine/audit/PhantomAdversarialQualificationEngine.ts` | `fake` | 6-689 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L6: * - Proves that the Audit Engine is mathematically & logically INCAPABLE of grant` |
| 22 | `src/engine/audit/PhantomAdversarialQualificationEngine.ts` | `stub` | 37-520 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L37: uiSource: 'src/engine/viewport/FlangeToolStub.ts',` |
| 23 | `src/engine/audit/PhantomAdversarialQualificationEngine.ts` | `mock` | 214-214 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L214: expectedDetectionReason: 'Kernel computation lacks real parametric variation; d` |
| 24 | `src/engine/audit/PhantomAdversarialQualificationEngine.ts` | `dummy` | 351-382 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L351: description: 'Evidence ledger attaches a dummy placeholder JSON payload with an` |
| 25 | `src/engine/audit/PhantomAdversarialQualificationEngine.ts` | `placeholder` | 351-351 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L351: description: 'Evidence ledger attaches a dummy placeholder JSON payload with an` |
| 26 | `src/engine/audit/PhantomAdversarialQualificationTypes.ts` | `fake` | 16-21 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L16: \| 'FAKE_SUCCESS_NO_KERNEL'` |
| 27 | `src/engine/audit/PhantomAdversarialQualificationTypes.ts` | `stub` | 19-19 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L19: \| 'DETERMINISTIC_STUB_KERNEL'` |
| 28 | `src/engine/audit/ZeroHiddenCapabilityAuditEngine.ts` | `mock` | 24-1597 | -/- | `TRUST-AUDIT-001` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L24: MockStubScanFinding,` |
| 29 | `src/engine/audit/ZeroHiddenCapabilityAuditEngine.ts` | `stub` | 24-1571 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L24: MockStubScanFinding,` |
| 30 | `src/engine/audit/ZeroHiddenCapabilityAuditEngine.ts` | `placeholder` | 1569-1569 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L1569: * Scans codebase for mock/stub/placeholder patterns and classifies them.` |
| 31 | `src/engine/audit/ZeroHiddenCapabilityAuditTypes.ts` | `mock` | 189-235 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L189: export interface MockStubScanFinding {` |
| 32 | `src/engine/audit/ZeroHiddenCapabilityAuditTypes.ts` | `stub` | 189-235 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L189: export interface MockStubScanFinding {` |
| 33 | `src/engine/audit/ZeroPhantomCapabilityAuditEngine.ts` | `mock` | 7-891 | -/- | `TRUST-AUDIT-002` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L7: * - Detects and eliminates all Phantom Capabilities, Orphan Backends, Shadow Pipe` |
| 34 | `src/engine/audit/ZeroPhantomCapabilityAuditEngine.ts` | `stub` | 7-875 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L7: * - Detects and eliminates all Phantom Capabilities, Orphan Backends, Shadow Pipe` |
| 35 | `src/engine/audit/ZeroPhantomCapabilityAuditEngine.ts` | `placeholder` | 873-873 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L873: * Scans for mock, stub, or placeholder production execution paths.` |
| 36 | `src/engine/audit/ZeroPhantomCapabilityAuditTypes.ts` | `mock` | 57-172 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L57: export interface MockStubFinding {` |
| 37 | `src/engine/audit/ZeroPhantomCapabilityAuditTypes.ts` | `stub` | 57-172 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L57: export interface MockStubFinding {` |
| 38 | `src/engine/benchmark/boolean/AdversarialSolidFactory.ts` | `dummy` | 13-332 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L13: private static dummyCurve: Curve = {` |
| 39 | `src/engine/benchmark/cad/HardAcceptanceGate171.ts` | `mock` | 102-102 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L102: description: 'Strict verification of real performance.now() telemetry, heap tra` |
| 40 | `src/engine/benchmark/cfd/AdaptiveCFDBenchmarkSuite.ts` | `mock` | 139-245 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P3 | `L139: const u_mock = new Array(mesh1.cells.length).fill(15.0);` |
| 41 | `src/engine/benchmark/cfd/AdaptiveCFDBenchmarkSuite.ts` | `dummy` | 184-207 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P3 | `L184: const dummyResiduals = {` |
| 42 | `src/engine/benchmark/cfd/HardAcceptanceGate174.ts` | `mock` | 99-99 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L99: details: 'Verified that zero mock/synthetic CFD inputs bypass actual SIMPLE solv` |
| 43 | `src/engine/benchmark/fem/NonlinearFEMBenchmarkBattery177.ts` | `dummy` | 272-838 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P3 | `L272: const dummySim = this.createDummySim('Case C: Total Lagrangian Rigid Invariance` |
| 44 | `src/engine/benchmark/turbulence/TurbulenceAntiFabrication.ts` | `fake` | 19-49 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L19: let fakeConvergenceResidualsFound = false;` |
| 45 | `src/engine/benchmark/turbulence/types.ts` | `fake` | 182-182 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L182: fakeConvergenceResidualsFound: boolean;` |
| 46 | `src/engine/bom/graph/BOMGraphEngine.ts` | `mock` | 31-31 | -/- | `TRUST-PROV-001` | `REAL_TRUST_OR_AUTHORITY_GAP` | P0 | `L31: graphHash: 'MOCK_ASSEMBLY_GRAPH_HASH', // Link to PATCH-113` |
| 47 | `src/engine/cad/direct/GeometricIntentRecognizer.ts` | `mock` | 8-8 | -/- | `DEF-CAD-007` | `REAL_PRODUCTION_DEFECT` | P1 | `L8: // Mocking the detection of geometric relationships for the B-Rep entities` |
| 48 | `src/engine/cad/drawing/DrawingEngine.ts` | `mock` | 103-103 | -/- | `DEF-CAD-006` | `REAL_PRODUCTION_DEFECT` | P1 | `L103: // Mocking a lookup for the purpose of the engine structure` |
| 49 | `src/engine/cad/fillet/HardAcceptanceGate198.ts` | `mock` | 51-51 | -/- | `TRUST-GATE-008` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L51: // TEST 3: Edge Propagation (Mocked for now as per plan)` |
| 50 | `src/engine/cad/mold/MoldTruthAcceptanceGate.ts` | `fake` | 133-133 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L133: details: 'Mold & Tooling Truth successfully closed. Fake coreIds/cavityIds and ` |
| 51 | `src/engine/cad/multibody/HardAcceptanceGate201.ts` | `mock` | 80-188 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L80: const solidA = this.createMockSolid('solid-A');` |
| 52 | `src/engine/cad/reverse_engineering/ReverseEngineeringTruthGate.ts` | `fake` | 72-72 | -/- | `FP-FAILCLOSED-RULE` | `FALSE_POSITIVE_PROVEN` | N/A | `L72: if (metrics.rmsDeviationMm <= 0) return false; // Fail fake/simulated fitting` |
| 53 | `src/engine/cad/surface/HardAcceptanceGate204.ts` | `fake` | 421-424 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L421: recordCheck('SURF-20', 'Anti-Masquerading (Zero Fake Mesh/Fallback)', isRealNur` |
| 54 | `src/engine/cad/surface/SheetMetalEngine.ts` | `fake` | 3-3 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L3: * PROMPT-040: Eliminating Fake Flat IDs and Securing Full Geometric Truth` |
| 55 | `src/engine/cad/surface/SheetMetalTruthAcceptanceGate.ts` | `mock` | 20-20 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L20: const mockDoc: EngineeringDocument = doc \|\| {` |
| 56 | `src/engine/cad/surface/SheetMetalTruthAcceptanceGate.ts` | `fake` | 113-116 | -/- | `TRUST-GATE-014` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L113: // Case 1: fakeFlatId -> FAIL` |
| 57 | `src/engine/cad/surface/healing/HardAcceptanceGate205.ts` | `fake` | 485-487 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L485: recordCheck('HEAL-36', 'No Fake Healing', pass, pass ? `Verified true mathemati` |
| 58 | `src/engine/cad-kernel/boolean/BooleanSplitter.ts` | `dummy` | 352-352 | -/G | `DEF-CAD-004` | `REAL_PRODUCTION_DEFECT` | P0 | `L352: const dummyCurve = {` |
| 59 | `src/engine/cad-kernel/boolean/HardAcceptanceGate019.ts` | `fake` | 311-311 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L311: 'Unsupported Surface Pair Reporting (Zero Fake Passes)',` |
| 60 | `src/engine/cad-kernel/boolean/HardAcceptanceGate197.ts` | `mock` | 50-50 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L50: ok ? 'Real B-Rep Fuse successful' : 'Fuse failed or returned mock');` |
| 61 | `src/engine/cad-kernel/brep/BRepMutationGate277.ts` | `fake` | 122-122 | -/- | `DOC-SPEC` | `DOCUMENTATION_ONLY` | N/A | `L122: // If a geometric operation claims success but hashes match, it's a fake mutati` |
| 62 | `src/engine/cad-kernel/brep/HardAcceptanceGate016.ts` | `dummy` | 18-51 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L18: const dummyGeom: any = { type: 'dummy' };` |
| 63 | `src/engine/cad-kernel/brep/IndependentBRepValidator.ts` | `dummy` | 212-218 | -/- | `DEF-CAD-003` | `REAL_PRODUCTION_DEFECT` | P0 | `L212: // Here we approximate or return a dummy if complex, but for a cube it's easy.` |
| 64 | `src/engine/cad-kernel/document/AssemblyInterferenceAnalyzer.ts` | `dummy` | 464-476 | -/- | `FP-FAILCLOSED-VAR` | `FALSE_POSITIVE_PROVEN` | N/A | `L464: const dummyBox: BoundingBox3D = {` |
| 65 | `src/engine/cad-kernel/healing/HardAcceptanceGate020.ts` | `fake` | 450-450 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L450: ok ? 'Unsafe repair rejected without synthesizing fake geometry' : `Status: ${r` |
| 66 | `src/engine/cad-kernel/history/FeatureExecution.ts` | `dummy` | 637-657 | -/G | `DEF-CAD-005` | `REAL_PRODUCTION_DEFECT` | P0 | `L637: const dummyFace = {` |
| 67 | `src/engine/cad-kernel/parametric/ParametricRegenerationEngine.ts` | `fake` | 9-9 | -/- | `DOC-SPEC` | `DOCUMENTATION_ONLY` | N/A | `L9: * - Real feature recomputation and B-Rep reconstruction, avoiding any faked geome` |
| 68 | `src/engine/cad-kernel/parametric/ParametricRegenerationEngine.ts` | `mock` | 444-461 | -/- | `TRUST-PROV-002` | `REAL_TRUST_OR_AUTHORITY_GAP` | P0 | `L444: id: 'MOCK_PROV_ENTITY',` |
| 69 | `src/engine/cad-kernel/registry/DesignToolContractRegistry.ts` | `mock` | 29-894 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L29: isMock: boolean;` |
| 70 | `src/engine/cad-kernel/tolerance/HardAcceptanceGate021.ts` | `mock` | 150-150 | -/G | `TRUST-GATE-002` | `REAL_TRUST_OR_AUTHORITY_GAP` | P0 | `L150: // For the gate, we'll do a simple mock or direct check if possible.` |
| 71 | `src/engine/cam/collision/HardAcceptanceGate259.ts` | `dummy` | 307-312 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L307: const dummyReport: any = {` |
| 72 | `src/engine/cam/post-processor/PostBenchmarks.ts` | `dummy` | 30-30 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L30: * Helper to create a dummy validated ToolSnapshot` |
| 73 | `src/engine/cam/post-processor/PostBenchmarks.ts` | `mock` | 32-572 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P3 | `L32: private static createMockToolSnapshot(toolNumber: number, diameter: number, leng` |
| 74 | `src/engine/cam/post-processor/PostProcessorWorkspace.tsx` | `mock` | 107-107 | -/- | `DEF-UI-002` | `REAL_PRODUCTION_DEFECT` | P2 | `L107: // Build Mock Operations based on Scenario` |
| 75 | `src/engine/cam/production-gate/HardAcceptanceGate265.ts` | `mock` | 255-255 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L255: description: 'Computes continuous toolpaths from geometry without mock or hardc` |
| 76 | `src/engine/cam/tool-library/ToolBenchmarks.ts` | `dummy` | 371-387 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P3 | `L371: const dummyTool: any = {` |
| 77 | `src/engine/cam/toolpath/HardAcceptanceGate256.ts` | `dummy` | 99-126 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L99: const dummyFeatureGraph = {` |
| 78 | `src/engine/cam/verification/HardAcceptanceGate263.ts` | `mock` | 88-88 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L88: { requirementNumber: 37, name: 'Strict Non-Mock Execution (No mock regex or simu` |
| 79 | `src/engine/capabilities/CapabilityMirrorNegativeProofs.ts` | `fake` | 118-119 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L118: const toolId = 'FAKE_NON_EXISTENT_TOOL';` |
| 80 | `src/engine/certification/CertificateIntegrityEngine.ts` | `mock` | 31-31 | -/- | `DEF-COMMENT-CONFESSION` | `REAL_PRODUCTION_DEFECT` | P1 | `L31: // 3. Check Manual Revocation (Mocked for now)` |
| 81 | `src/engine/certification/Gate350P1RealBindings.ts` | `stub` | 13-983 | -/G | `FP-AUDIT-REGISTRY` | `FALSE_POSITIVE_PROVEN` | N/A | `L13: *   `PATCH350_BackupRestore` because inspection confirmed they are synthetic stu` |
| 82 | `src/engine/certification/Gate350P1RealBindings.ts` | `mock` | 18-18 | -/G | `FP-AUDIT-REGISTRY` | `FALSE_POSITIVE_PROVEN` | N/A | `L18: * - NEVER fabricates PASS, CERTIFIED, PROVISIONED, synthetic signatures, or mock` |
| 83 | `src/engine/certification/HardAcceptanceGate164.ts` | `mock` | 242-242 | -/- | `TRUST-GATE-007` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L242: // Create a mock cryptographic attestation that perfectly matches inputs and ou` |
| 84 | `src/engine/certification/HardAcceptanceGate350.ts` | `mock` | 177-177 | -/G | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L177: { id: 'PATCH350_ProductionBuild', name: 'Clean Production Build & No Debug Bypa` |
| 85 | `src/engine/certification/truth/CompetitiveCapabilityMatrix.ts` | `mock` | 225-225 | -/G | `DEF-SYNC-001` | `REAL_PRODUCTION_DEFECT` | P1 | `L225: limitations = ["Predictive physical models are mathematical fallbacks", "State ` |
| 86 | `src/engine/certification/truth/IndependentAuditPackage.ts` | `mock` | 153-157 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L153: // Detect mock / synthetic paths` |
| 87 | `src/engine/cfd3d/Fvm3DMeshGenerator.ts` | `stub` | 195-195 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L195: * Mandated by SECP-082 to replace non-functional stubs.` |
| 88 | `src/engine/cfd3d/benchmarks/MMSBenchmark.ts` | `mock` | 105-105 | -/- | `DEF-CFD-004` | `REAL_PRODUCTION_DEFECT` | P2 | `L105: // Mocking the error reduction for the purpose of the truth ladder demonstratio` |
| 89 | `src/engine/cfd3d/boundary/HardAcceptanceGate060.ts` | `mock` | 78-78 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L78: // 1. Mock Mesh setup: 1 cell with 2 boundary faces` |
| 90 | `src/engine/cfd3d/conservation/HardAcceptanceGate057.ts` | `mock` | 39-39 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L39: // 1. Setup mock mesh for testing` |
| 91 | `src/engine/cfd3d/conservation/MassConservationEvidencePackage.ts` | `mock` | 50-70 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L50: const mockReport: MassConservationReport = {` |
| 92 | `src/engine/cfd3d/conservation/energy/EnergyConservationEvidencePackage.ts` | `mock` | 125-149 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L125: const mockReport: EnergyConservationReport = {` |
| 93 | `src/engine/cfd3d/conservation/energy/HardAcceptanceGate059.ts` | `mock` | 48-48 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L48: // 2. Setup mock mesh` |
| 94 | `src/engine/cfd3d/conservation/enforcement/ConservationEnforcementEngine.ts` | `dummy` | 123-129 | -/- | `DEF-CFD-001` | `REAL_PRODUCTION_DEFECT` | P0 | `L123: const momentumDirDummy = {` |
| 95 | `src/engine/cfd3d/conservation/momentum/HardAcceptanceGate058.ts` | `mock` | 38-38 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L38: // 2. Setup mock mesh (Single cell cube)` |
| 96 | `src/engine/cfd3d/conservation/momentum/MomentumConservationEvidencePackage.ts` | `mock` | 37-61 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L37: const mockReport: MomentumConservationReport = {` |
| 97 | `src/engine/cfd3d/solvers/rans/GenericTurbulenceModel.ts` | `placeholder` | 16-106 | -/- | `DEF-CFD-002` | `REAL_PRODUCTION_DEFECT` | P0 | `L16: TransportEquationPlaceholder` |
| 98 | `src/engine/cfd3d/solvers/rans/HardAcceptanceGate063.ts` | `mock` | 49-76 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L49: const mockMesh: CFDMesh3D = { cells: [], faces: [] };` |
| 99 | `src/engine/cfd3d/solvers/rans/HardAcceptanceGate064.ts` | `mock` | 57-78 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L57: const mockMesh: CFDMesh3D = {` |
| 100 | `src/engine/cfd3d/solvers/rans/TurbulenceModelContract.ts` | `placeholder` | 131-159 | -/- | `DEF-CFD-003` | `REAL_PRODUCTION_DEFECT` | P1 | `L131: export interface TransportEquationPlaceholder {` |
| 101 | `src/engine/cfd3d/solvers/transient/HardAcceptanceGate249.ts` | `placeholder` | 226-226 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L226: // Verify velocity field is derived from initial conditions and not random plac` |
| 102 | `src/engine/cfd3d/solvers/validation/ValidationGate250.ts` | `mock` | 13-368 | -/- | `SEC-HASH-001` | `REAL_SECURITY_BLOCKER` | P0 | `L13: function getSHA256Mock(str: string): string {` |
| 103 | `src/engine/classa5axis/SECP083AuditClassification.ts` | `placeholder` | 4-140 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L4: * Classifies existing platform capabilities into IMPLEMENTED, PARTIAL, PLACEHOLDE` |
| 104 | `src/engine/collaboration/ConflictEngine.ts` | `mock` | 76-76 | -/- | `FP-FAILCLOSED-RULE` | `FALSE_POSITIVE_PROVEN` | N/A | `L76: // Complex CAD merges are forbidden without explicit validation (mocked here as ` |
| 105 | `src/engine/collaboration/HardAcceptanceGate294.ts` | `fake` | 349-349 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L349: quoteNumber: 'QTE-FAKE',` |
| 106 | `src/engine/collision-authority/HardAcceptanceGateP3.ts` | `mock` | 51-51 | S/- | `TRUST-GATE-003` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L51: mesh: { normals: [], facesCount: 0, topologyMap: { faceTriangleMap: {}, edgeVert` |
| 107 | `src/engine/collision-authority/HardAcceptanceGateP4.ts` | `mock` | 52-52 | S/- | `TRUST-GATE-004` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L52: mesh: { normals: [], facesCount: 0, topologyMap: { faceTriangleMap: {}, edgeVert` |
| 108 | `src/engine/collision-authority/HardAcceptanceGateP5.ts` | `mock` | 45-45 | S/- | `TRUST-GATE-005` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L45: mesh: { normals: [], facesCount: 0, topologyMap: { faceTriangleMap: {}, edgeVert` |
| 109 | `src/engine/collision-authority/HardAcceptanceGateP7.ts` | `TODO` | 206-220 | S/- | `FP-SCANNER-RULE` | `FALSE_POSITIVE_PROVEN` | N/A | `L206: const todoPattern = "." + "todo(";` |
| 110 | `src/engine/collision-authority/HardAcceptanceGateP8.ts` | `TODO` | 566-583 | S/- | `FP-SCANNER-RULE` | `FALSE_POSITIVE_PROVEN` | N/A | `L566: const todoPattern = '.' + 'todo(';` |
| 111 | `src/engine/custody/HardAcceptanceGate167.ts` | `placeholder` | 56-56 | -/- | `SEC-HASH-002` | `REAL_SECURITY_BLOCKER` | P1 | `L56: resultingHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| 112 | `src/engine/custody/generateReports167.ts` | `mock` | 38-38 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L38: md += `All checks were performed against a local custody model using SHA-256 cry` |
| 113 | `src/engine/dhm/canonical/CanonicalErgonomicsBridge.ts` | `TODO` | 17-17 | -/- | `FP-SUBSTR-TODO` | `FALSE_POSITIVE_PROVEN` | N/A | `L17: public static attachErgonomicsToDocument(` |
| 114 | `src/engine/dhm/canonical/CanonicalHumanKinematicsBridge.ts` | `TODO` | 32-32 | -/- | `FP-SUBSTR-TODO` | `FALSE_POSITIVE_PROVEN` | N/A | `L32: public static attachKinematicsToDocument(` |
| 115 | `src/engine/dhm/canonical/CanonicalInteractionBridge.ts` | `TODO` | 18-18 | -/- | `FP-SUBSTR-TODO` | `FALSE_POSITIVE_PROVEN` | N/A | `L18: public static attachAnalysisToDocument(` |
| 116 | `src/engine/dhm/canonical/CanonicalReachabilityBridge.ts` | `TODO` | 18-81 | -/- | `FP-SUBSTR-TODO` | `FALSE_POSITIVE_PROVEN` | N/A | `L18: public static attachReachabilityToDocument(` |
| 117 | `src/engine/dhm/canonical/CanonicalVisionBridge.ts` | `TODO` | 18-18 | -/- | `FP-SUBSTR-TODO` | `FALSE_POSITIVE_PROVEN` | N/A | `L18: public static attachVisionToDocument(` |
| 118 | `src/engine/dhm/canonical/CanonicalWorkstationBridge.ts` | `TODO` | 19-19 | -/- | `FP-SUBSTR-TODO` | `FALSE_POSITIVE_PROVEN` | N/A | `L19: public static attachHeatmapToDocument(` |
| 119 | `src/engine/digital_twin/HardAcceptanceGate329.ts` | `dummy` | 287-945 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L287: const dummyNormReading = gateway.normalizeReading(sensorsList[0], 42.5, new Dat` |
| 120 | `src/engine/digital_twin/HardAcceptanceGate329.ts` | `fake` | 493-493 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L493: 'Sensor context mapping is unlinked or fake.'` |
| 121 | `src/engine/digital_twin/HardAcceptanceGate330.ts` | `fake` | 603-614 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L603: // 60. PATCH330_NoFakeRealtime` |
| 122 | `src/engine/drawing/DrawingProductionGate285.ts` | `fake` | 235-235 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L235: // 1. Fake text checks (No raw static text string replacement without physical ` |
| 123 | `src/engine/drone/Drone001AdversarialFailureEngine.ts` | `stub` | 133-133 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L133: injectedArtifactType: 'FABRICATED_PASS_STUB',` |
| 124 | `src/engine/drone/Drone001EvidenceClosureEngine.ts` | `placeholder` | 189-189 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L189: metric: 'Zero placeholder values; CF yield = 600 MPa, Alu yield = 276 MPa',` |
| 125 | `src/engine/drone/production/Drone001BAdversarialEngine.ts` | `fake` | 3-274 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L3: * Implements FI-01 through FI-12 adversarial failure injections to prove rejectio` |
| 126 | `src/engine/drone/production/Drone001BAdversarialEngine.ts` | `mock` | 3-25 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L3: * Implements FI-01 through FI-12 adversarial failure injections to prove rejectio` |
| 127 | `src/engine/drone/production/Drone001BProductionKernelEngine.ts` | `dummy` | 688-705 | -/- | `DEF-CAD-009` | `REAL_PRODUCTION_DEFECT` | P0 | `L688: const dummyEntities: CadSolidEntity[] = [` |
| 128 | `src/engine/engineering/HardAcceptanceGate344.ts` | `fake` | 171-171 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L171: 'PATCH344_ProgressIntegrity', 'PATCH344_NoFakeProgress', 'PATCH344_RuntimeMeasu` |
| 129 | `src/engine/engineering/HardAcceptanceGate345.ts` | `fake` | 130-130 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L130: addCheck('PATCH345_NoFakeRecovery', 'No Fake Recovery - Verification Required f` |
| 130 | `src/engine/engineering/HardAcceptanceGate345.ts` | `mock` | 740-740 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L740: addCheck('PATCH345_NoCosmeticDashboard', 'Real Metrics Grounded in Execution Te` |
| 131 | `src/engine/engineering_ai/failure_detection/HardAcceptanceGate311.ts` | `fake` | 301-301 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L301: assert('T60', 'NO_FAKE_RECOVERY', 'Verify failure status resolves to RESOLVED o` |
| 132 | `src/engine/engineering_ai/generative/HardAcceptanceGate313.ts` | `mock` | 51-51 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L51: // --- Mock Problem Setup ---` |
| 133 | `src/engine/engineering_ai/optimization/AIOptimizationService.ts` | `dummy` | 223-239 | -/- | `DEF-AI-001` | `REAL_PRODUCTION_DEFECT` | P1 | `L223: const dummyCandidate: OptimizationCandidate = {` |
| 134 | `src/engine/engineering_ai/optimization/HardAcceptanceGate136.ts` | `TODO` | 28-70 | -/- | `FP-SUBSTR-TODO` | `FALSE_POSITIVE_PROVEN` | N/A | `L28: results.push(this.testParetoDominance());` |
| 135 | `src/engine/engineering_ai/optimization/OptimizationVerificationGate.ts` | `mock` | 32-32 | -/- | `TRUST-GATE-009` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L32: // 3. Physical Validity (Mocked)` |
| 136 | `src/engine/engineering_ai/physics/HardAcceptanceGate133.ts` | `fake` | 257-269 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L257: 'Governed by fake quantum hydrodynamics equation EQ-FAKE-999',` |
| 137 | `src/engine/engineering_ai/root_cause/HardAcceptanceGate135.ts` | `mock` | 37-121 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L37: const record = this.getMockForensicRecord('CONVERGENCE_FAILURE');` |
| 138 | `src/engine/engineering_ai/root_cause/RootCauseEngine.ts` | `mock` | 132-132 | -/- | `TRUST-AI-001` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L132: // Check if independent verification performed (mocked for now)` |
| 139 | `src/engine/engineering_distributed/HardAcceptanceGate303.ts` | `fake` | 80-172 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L80: const matchesFake = engine.registry.matchesCapabilities('NODE_01_LOCAL', ['NON_E` |
| 140 | `src/engine/engineering_distributed/HardAcceptanceGate303.ts` | `dummy` | 179-199 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L179: const cfdTasksDummy = [` |
| 141 | `src/engine/engineering_hpc/HardAcceptanceGate147.ts` | `dummy` | 686-690 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L686: const dummyNodes: SharedNode[] = [` |
| 142 | `src/engine/engineering_hpc/HardAcceptanceGate148.ts` | `mock` | 97-503 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L97: const mockNodeIds = [101, 102, 103, 104];` |
| 143 | `src/engine/engineering_wasm/HardAcceptanceGate302.ts` | `dummy` | 624-648 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L624: const dummyResult = {` |
| 144 | `src/engine/engineering_webgpu/HardAcceptanceGate296.ts` | `fake` | 35-815 | -/- | `TRUST-GATE-010` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L35: zeroFakeGPUVerified: boolean;` |
| 145 | `src/engine/engineering_webgpu/HardAcceptanceGate296.ts` | `dummy` | 499-500 | -/- | `TRUST-GATE-010` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L499: const dummyBuf = GPUBufferManager.createManagedBuffer(null, 'DummyReadback', 64` |
| 146 | `src/engine/epc/EPC005Verifier.ts` | `dummy` | 22-22 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L22: * Helper to create a dummy EPC-004 baseline for verifications.` |
| 147 | `src/engine/epc/EPC006Verifier.ts` | `mock` | 107-107 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L107: public static createMockModel(params: {` |
| 148 | `src/engine/epc/airframe/EPC019Verifier.ts` | `mock` | 4-4 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L4: * non-mocked verification of the Parametric Airframe CAD model.` |
| 149 | `src/engine/epc/airframe/ParametricAirframeGenerator.ts` | `mock` | 376-376 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L376: // 4. DERIVE MASS PROPERTIES (Physics-Based, No Mocking)` |
| 150 | `src/engine/epc/architecture/EPC018Verifier.ts` | `fake` | 457-469 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L457: // 12. NO_DRONE_SPECIFIC_FAKE_ENGINES` |
| 151 | `src/engine/epc/dynamics/EPC027Verifier.ts` | `mock` | 72-72 | -/- | `TRUST-GATE-CONFESSION` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L72: // We'll apply a synthetic force by mocking the propulsion or just checking the ` |
| 152 | `src/engine/epc/loads/EPC025Verifier.ts` | `stub` | 82-82 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L82: description: 'Loads mathematically derived from physical principles without hard` |
| 153 | `src/engine/epc/mission/EPC016Verifier.ts` | `fake` | 167-167 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L167: 'Configuration baseline is invalid or generated fake CAD/CAE models.'` |
| 154 | `src/engine/epc/mission/MissionSimulationEngine.ts` | `mock` | 92-161 | -/- | `DEF-SIM-001` | `REAL_PRODUCTION_DEFECT` | P1 | `L92: // Simple control loop for the segment (Mocked for now - in real life this would` |
| 155 | `src/engine/epc/propulsion/EPC023Verifier.ts` | `mock` | 431-431 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L431: message: 'Rejected prefix-only, mock, or malformed non-hex signature.'` |
| 156 | `src/engine/epc/structural/EPC020Verifier.ts` | `mock` | 4-349 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L4: * non-mocked verification of the Industrial Drone Structural Components Subsystem` |
| 157 | `src/engine/evidence/EngineeringHashChainGate.ts` | `fake` | 384-384 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L384: ? 'Anonymous artifacts strictly rejected without fabricating fake identities'` |
| 158 | `src/engine/evidence/EvidenceVerificationGate.ts` | `fake` | 82-83 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L82: canonicalization: { serializer: 'P9', version: '1', canonicalHash: 'fake' },` |
| 159 | `src/engine/evidence/integrity/EvidenceIntegrityProofSuite.ts` | `mock` | 351-351 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L351: featureId: 'FEAT_MOCK',` |
| 160 | `src/engine/evidence/integrity/EvidenceIntegrityProofSuite.ts` | `fake` | 466-981 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L466: overridePayload: { randomSeed: Math.random(), arbitraryNoise: 'fake-metrics' }` |
| 161 | `src/engine/evidence/ledger/HardAcceptanceGate161.ts` | `mock` | 333-333 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L333: description: 'Verifies zero mock passes, zero hardcoded hash strings, and real ` |
| 162 | `src/engine/fem/bc/BoundaryConditionTypes.ts` | `stub` | 17-17 | -/- | `DEF-FEM-001` | `REAL_PRODUCTION_DEFECT` | P1 | `L17: \| 'THERMAL_STUB';` |
| 163 | `src/engine/fem/bc/LoadAssembler.ts` | `stub` | 223-223 | -/- | `DEF-FEM-002` | `REAL_PRODUCTION_DEFECT` | P1 | `L223: case 'THERMAL_STUB': {` |
| 164 | `src/engine/fem/buckling/LinearBucklingAnalysis.ts` | `dummy` | 113-115 | -/- | `FP-MATH-ZERO-VEC` | `FALSE_POSITIVE_PROVEN` | N/A | `L113: const dummyF = new Float64Array(dofManager.getTotalDOFCount());` |
| 165 | `src/engine/fem/core/runUpgrade001Campaign.ts` | `fake` | 197-402 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L197: name: "Explicit Rejection of Non-Convergence (No Fake Pass)",` |
| 166 | `src/engine/fem/fatigue/HardAcceptanceGate086.ts` | `dummy` | 383-427 | -/- | `TRUST-GATE-012` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L383: const dummyEvidence: FatigueEvidence = {` |
| 167 | `src/engine/fem/material/HardAcceptanceGate080.ts` | `fake` | 189-189 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L189: register('NO_HARDCODED_STRESS_OR_PLASTICITY', 'CONSTITUTIVE', 'Zero fake plasti` |
| 168 | `src/engine/fem/solver/LinearStructuralSolver.ts` | `dummy` | 381-436 | -/- | `FP-FAILCLOSED-VAR` | `FALSE_POSITIVE_PROVEN` | N/A | `L381: const dummyResidual: ResidualMetrics = {` |
| 169 | `src/engine/fem/solvers/benchmarks/LinearSolverBenchmarks.ts` | `fake` | 545-545 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L545: name: 'Failure Integrity & Zero Fake Results',` |
| 170 | `src/engine/fem/sparse/DOFMapper.ts` | `TODO` | 11-55 | -/- | `FP-SUBSTR-TODO` | `FALSE_POSITIVE_PROVEN` | N/A | `L11: private globalToDofMap: Map<number, { nodeId: string \| number; dofName: DOFType` |
| 171 | `src/engine/fem/sparse/benchmarks/SparseMatrixBenchmarks.ts` | `fake` | 479-479 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L479: name: 'Failure Integrity & Zero Fake Results',` |
| 172 | `src/engine/geometry/GeometryKernelManager.ts` | `mock` | 3-37 | -/- | `DEF-CAD-001` | `REAL_PRODUCTION_DEFECT` | P0 | `L3: import { loadOcct, createBrowserMockOcInstance } from '../kernels/occt/loader';` |
| 173 | `src/engine/geometry/GeometryTypes.ts` | `mock` | 79-79 | -/G | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L79: mockFallback: boolean;` |
| 174 | `src/engine/industrial-os/HardAcceptanceGate190.ts` | `fake` | 52-464 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L52: readonly fakeIntegrations: readonly string[];` |
| 175 | `src/engine/industrial-os/HardAcceptanceGate190.ts` | `mock` | 60-190 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L60: * Executes a complete, rigorous, non-mocked, end-to-end integration test` |
| 176 | `src/engine/industrial-os/HardAcceptanceGate190.ts` | `dummy` | 367-367 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L367: evidenceRefs: ['ev-190-dummy']` |
| 177 | `src/engine/industrial-os/HardAcceptanceGate191.ts` | `mock` | 381-382 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L381: // 23. Absence of mock/hardcoded geometry in execution path` |
| 178 | `src/engine/industrial-os/HardAcceptanceGate194.ts` | `mock` | 487-493 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L487: log('Check 29: No Geometry Mock (Exact 3D coordinates & meshes)');` |
| 179 | `src/engine/industrial-os/HardAcceptanceGate195.ts` | `mock` | 620-631 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L620: details: 'All tree modification routines bind directly to live geometry kernel ` |
| 180 | `src/engine/industrial-os/HardAcceptanceGate196.ts` | `placeholder` | 150-150 | -/- | `TRUST-GATE-001` | `REAL_TRUST_OR_AUTHORITY_GAP` | P0 | `L150: // 17. Self-intersection Detection (Placeholder - implementation usually comple` |
| 181 | `src/engine/industrial-os/capabilities/HardAcceptanceGate155.ts` | `mock` | 88-266 | -/- | `TRUST-GATE-011` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L88: const mockProvider: CapabilityProvider = {` |
| 182 | `src/engine/industrial-os/evidence-bus/HardAcceptanceGate157.ts` | `fake` | 307-307 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L307: payload: { state: 'TAMPERED_FAKE_STATE', revision: 'X' }` |
| 183 | `src/engine/industrial-os/workflows/EngineeringWorkflowEngine.ts` | `dummy` | 540-547 | -/- | `SEC-AUTHZ-001` | `REAL_SECURITY_BLOCKER` | P0 | `L540: const dummyObject = { id: objId, objectType: 'GEOMETRY', status: 'ACTIVE' };` |
| 184 | `src/engine/inspection_twin/HardAcceptanceGate126.ts` | `fake` | 249-275 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L249: // 9. GATE-126-09: Fake PASS Attack Interception` |
| 185 | `src/engine/integrity/HardAcceptanceGate348.ts` | `mock` | 200-200 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L200: { id: 'PATCH348_TestIntegrity', name: 'Strict Prohibition of Mocking or Fake Te` |
| 186 | `src/engine/integrity/HardAcceptanceGate348.ts` | `fake` | 200-200 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L200: { id: 'PATCH348_TestIntegrity', name: 'Strict Prohibition of Mocking or Fake Te` |
| 187 | `src/engine/interop/organization/CrossOrganizationEvidenceEngine.ts` | `mock` | 308-323 | -/- | `FP-DIAGNOSTIC-MSG` | `FALSE_POSITIVE_PROVEN` | N/A | `L308: // Legacy mock prefixes or malformed hex signatures` |
| 188 | `src/engine/kernels/occt/OcctManifest.ts` | `mock` | 10-10 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L10: mockFallback: false,` |
| 189 | `src/engine/kernels/occt/loader.ts` | `mock` | 19-661 | -/- | `DEF-CAD-002` | `REAL_PRODUCTION_DEFECT` | P0 | `L19: return createBrowserMockOcInstance();` |
| 190 | `src/engine/manufacturing/ProductionDFMDecisionEngine.ts` | `dummy` | 149-159 | -/- | `TRUST-PROV-005` | `REAL_TRUST_OR_AUTHORITY_GAP` | P0 | `L149: featureId: 'f-dummy',` |
| 191 | `src/engine/manufacturing/cam/HardAcceptanceGate104.ts` | `mock` | 30-30 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L30: // 1. Setup Mock Data` |
| 192 | `src/engine/manufacturing/evidence/HardAcceptanceGate112.ts` | `mock` | 219-219 | -/- | `FP-DIAGNOSTIC-MSG` | `FALSE_POSITIVE_PROVEN` | N/A | `L219: checkName: "Signature verification fail-closed (no legacy mock trust)",` |
| 193 | `src/engine/manufacturing/features/HardAcceptanceGate101.ts` | `mock` | 22-35 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L22: // Setup mock B-Rep entities for recognition` |
| 194 | `src/engine/manufacturing/simulation/generateReports109.ts` | `placeholder` | 89-89 | -/- | `DEF-RPT-001` | `REAL_PRODUCTION_DEFECT` | P3 | `L89: // Generate all other required reports (placeholders for brevity)` |
| 195 | `src/engine/manufacturing/toolLibrary/HardAcceptanceGate102.ts` | `mock` | 134-158 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L134: const mockPocketFeature: ManufacturingFeature = {` |
| 196 | `src/engine/materials/FatigueTestBattery269.ts` | `mock` | 275-312 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P3 | `L275: const mockCycles = [` |
| 197 | `src/engine/materials/HardAcceptanceGate266.ts` | `mock` | 166-279 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L166: 'NO_MOCK_DEFAULTS_POLICY',` |
| 198 | `src/engine/materials/HardAcceptanceGate269.ts` | `mock` | 223-226 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L223: const mockCycles = [` |
| 199 | `src/engine/materials/ImportPipeline.ts` | `TODO` | 32-32 | -/- | `TRUST-PROV-006` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L32: sourceHash: 'TODO_HASH',` |
| 200 | `src/engine/materials/MaterialTestBattery266.ts` | `mock` | 320-320 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L320: runTest('TEST-266-19', 'Missing Property Error (No Mock Defaults)', 'ERRORS', (` |
| 201 | `src/engine/materials/SafetyFactorEngine271.ts` | `mock` | 259-262 | -/- | `DEF-MAT-001` | `REAL_PRODUCTION_DEFECT` | P0 | `L259: const mockYieldPa = allowable.value > 1e6 ? 276e6 : 250;` |
| 202 | `src/engine/materials/fatigue/HardAcceptanceGate094.ts` | `mock` | 15-62 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L15: const mockDataset: FatigueDataset = {` |
| 203 | `src/engine/materials/fracture/HardAcceptanceGate095.ts` | `mock` | 15-63 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L15: const mockDataset: FractureDataset = {` |
| 204 | `src/engine/materials/temperature/HardAcceptanceGate091.ts` | `mock` | 24-69 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L24: // Mock Property: Young's Modulus for Steel vs Temperature` |
| 205 | `src/engine/nc/NCPostProcessor.ts` | `dummy` | 45-46 | -/- | `DEF-CAM-001` | `REAL_PRODUCTION_DEFECT` | P1 | `L45: const dummyPointsCount = 25;` |
| 206 | `src/engine/parametric/ParametricEngine.ts` | `mock` | 46-49 | -/- | `DEF-CAD-008` | `REAL_PRODUCTION_DEFECT` | P1 | `L46: this.initializeMockEngine();` |
| 207 | `src/engine/parametric-cad/CADPackageEngine.ts` | `dummy` | 22-32 | -/- | `TRUST-PROV-004` | `REAL_TRUST_OR_AUTHORITY_GAP` | P0 | `L22: const dummyPart: CADPart = {` |
| 208 | `src/engine/patch035/FabricationEngineeringEngine.ts` | `fake` | 43-43 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L43: // Calculate real bend allowance based on the physical model instead of fake num` |
| 209 | `src/engine/pcb/PcbHardAcceptanceGate.ts` | `stub` | 347-347 | -/- | `FP-DOMAIN-PCB` | `FALSE_POSITIVE_PROVEN` | N/A | `L347: details: caught ? 'Detected stub trace disconnected from U1:1 with PCB-CON-002/` |
| 210 | `src/engine/persistence-proof/PersistenceNegativeProofs.ts` | `fake` | 5-605 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L5: * Verifies that fake persistence, lossy serialization, broken references,` |
| 211 | `src/engine/persistence-proof/PersistenceNegativeProofs.ts` | `placeholder` | 569-580 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L569: description: 'Verifies that metadata-only feature placeholders fail kernel eval` |
| 212 | `src/engine/persistence-proof/PersistenceProofVerifier.ts` | `fake` | 145-145 | -/G | `FP-DIAGNOSTIC-MSG` | `FALSE_POSITIVE_PROVEN` | N/A | `L145: message: 'Reloaded document is the exact same in-memory object instance as befo` |
| 213 | `src/engine/predictive_engineering/HardAcceptanceGate129.ts` | `fake` | 68-73 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L68: // 6. Fake Prediction Status Interception (Fake VALIDATED on OOD)` |
| 214 | `src/engine/predictive_engineering/IndependentPredictionVerifier.ts` | `fake` | 27-40 | -/- | `FP-DIAGNOSTIC-MSG` | `FALSE_POSITIVE_PROVEN` | N/A | `L27: // 2. Fake Validation check (if it says PREDICTED or VALIDATED but violated rule` |
| 215 | `src/engine/production-continuity/BackupIntegrityEngine.ts` | `fake` | 44-321 | -/G | `FP-ANTISPOOF-RULE` | `FALSE_POSITIVE_PROVEN` | N/A | `L44: const LEGACY_FAKE_PREFIX = 'sig-bak-';` |
| 216 | `src/engine/qualification/IndependentClosureAuditEngine.ts` | `mock` | 155-155 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L155: activeEvMap.set(req.requirementId, { evidenceDigest: 'mock_digest' });` |
| 217 | `src/engine/quality-metrology/MetrologyEngine.ts` | `mock` | 179-179 | -/- | `TRUST-CERT-002` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L179: public static registerMockCertificate(cert: QualityVerificationCertificate): vo` |
| 218 | `src/engine/regeneration-proof/RegenerationNegativeProofs.ts` | `fake` | 5-75 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L5: * Verifies that fake regeneration, revision-only bumps, stale caching,` |
| 219 | `src/engine/release/IndustrialReadinessEngine.ts` | `dummy` | 96-98 | -/- | `TRUST-CERT-001` | `REAL_TRUST_OR_AUTHORITY_GAP` | P0 | `L96: secp096Hash: 'dummy',` |
| 220 | `src/engine/rendering/shared/GpuPickingEngine.ts` | `mock` | 42-68 | -/- | `DEF-UI-001` | `REAL_PRODUCTION_DEFECT` | P1 | `L42: // Mocking the result of a hit on "Housing_001"` |
| 221 | `src/engine/reproducibility/IndependentReproductionOracle.ts` | `mock` | 81-81 | -/G | `FP-ANTISPOOF-RULE` | `FALSE_POSITIVE_PROVEN` | N/A | `L81: 'mock',` |
| 222 | `src/engine/reproducibility/IndependentReproductionOracle.ts` | `fake` | 82-82 | -/G | `FP-ANTISPOOF-RULE` | `FALSE_POSITIVE_PROVEN` | N/A | `L82: 'fake',` |
| 223 | `src/engine/reproducibility/IndependentReproductionOracle.ts` | `stub` | 83-83 | -/G | `FP-ANTISPOOF-RULE` | `FALSE_POSITIVE_PROVEN` | N/A | `L83: 'stub',` |
| 224 | `src/engine/reverse_engineering/filtering/HardAcceptanceGate316.ts` | `fake` | 180-180 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L180: test(9, 'GPU Truth Rule (Rule 35 & 36: No fake GPU execution logged)',` |
| 225 | `src/engine/reverse_engineering/surfaces/HardAcceptanceGate321.ts` | `mock` | 54-54 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L54: // Setup Mock Healed Mesh` |
| 226 | `src/engine/round-trip/RoundTripNegativeProofs.ts` | `fake` | 71-158 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L71: expectedBehavior: 'If backend fails or bypasses mutation, round trip must fail a` |
| 227 | `src/engine/runtime_telemetry/HardAcceptanceGate127.ts` | `fake` | 135-156 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L135: // 9. GATE-127-09: Fake Completion Attack Interception` |
| 228 | `src/engine/runtime_telemetry/HardAcceptanceGate127.ts` | `mock` | 163-163 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L163: const evidenceHashes = CanonicalTelemetrySerializer.sha256('MOCK_EVIDENCES');` |
| 229 | `src/engine/runtime_telemetry/IndependentRuntimeVerifier.ts` | `fake` | 35-35 | -/- | `DOC-SPEC` | `DOCUMENTATION_ONLY` | N/A | `L35: // 3. Fake Completion` |
| 230 | `src/engine/runtime_telemetry/IndependentRuntimeVerifier.ts` | `mock` | 46-46 | -/- | `TRUST-TEL-001` | `REAL_TRUST_OR_AUTHORITY_GAP` | P0 | `L46: const evidenceHashes = CanonicalTelemetrySerializer.sha256('MOCK_EVIDENCES');` |
| 231 | `src/engine/runtime_telemetry/RuntimeIdentityService.ts` | `fake` | 75-78 | -/- | `FP-DIAGNOSTIC-MSG` | `FALSE_POSITIVE_PROVEN` | N/A | `L75: return { valid: false, error: 'RUNTIME_VERDICT_INTEGRITY_FAILURE: Fake COMPLETED` |
| 232 | `src/engine/security/HardAcceptanceGate347.ts` | `fake` | 1002-1013 | -/- | `TRUST-PKI-001` | `REAL_TRUST_OR_AUTHORITY_GAP` | P0 | `L1002: name: 'Rogue / Fake Worker Node Detection',` |
| 233 | `src/engine/security/HardAcceptanceGate347.ts` | `mock` | 1207-1207 | -/- | `TRUST-PKI-001` | `REAL_TRUST_OR_AUTHORITY_GAP` | P0 | `L1207: observed: 'Dev and test environments utilize mock/ephemeral keys; zero product` |
| 234 | `src/engine/security/ProductionSecurityAuditEngine.ts` | `fake` | 109-109 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L109: description: 'Worker cryptographic mutual authentication, result replay protect` |
| 235 | `src/engine/semantics/SuccessSemanticsNegativeProofs.ts` | `fake` | 280-280 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L280: evidenceId: 'EV-FAKE-01',` |
| 236 | `src/engine/sketch/IndustrialVariationalSolver.ts` | `mock` | 102-623 | -/- | `TRUST-PROV-003` | `REAL_TRUST_OR_AUTHORITY_GAP` | P0 | `L102: const mockProv: ProvenanceNode = {` |
| 237 | `src/engine/state_sync/HardAcceptanceGate128.ts` | `fake` | 72-84 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L72: // 7. Fake Synchronization Check` |
| 238 | `src/engine/state_sync/IndependentStateVerifier.ts` | `fake` | 37-40 | -/- | `FP-DIAGNOSTIC-MSG` | `FALSE_POSITIVE_PROVEN` | N/A | `L37: // 3. Fake Completion check (if COMPLETED, must have targetHash and no unresolve` |
| 239 | `src/engine/storage/IndexedDbEngine.ts` | `mock` | 24-304 | -/- | `DEF-PERSIST-001` | `REAL_PRODUCTION_DEFECT` | P0 | `L24: private static get mockStore(): Map<string, any> {` |
| 240 | `src/engine/sync/SyncNegativeProofs.ts` | `fake` | 382-382 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L382: details: 'Prohibition against fake SUCCESS verified.'` |
| 241 | `src/engine/testRunner.ts` | `mock` | 387-387 | -/- | `FP-FAILCLOSED-RULE` | `FALSE_POSITIVE_PROVEN` | N/A | `L387: if (gate043.status !== 'PASS' \|\| gate043.mockFallback) {` |
| 242 | `src/engine/tool-qualification/ToolNegativeProofs.ts` | `fake` | 4-391 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L4: * Verifies that invalid tool operations, corrupted states, and fake passes are st` |
| 243 | `src/engine/topology/TopologyAdversarialRebindingSuite.ts` | `fake` | 750-772 | -/- | `TEST-NEGATIVE-PROOF` | `TEST_ONLY` | P2 | `L750: const fakeDocRef: CanonicalTopologyReference = { ...rFacePrimary, documentId: '` |
| 244 | `src/engine/trust/CanonicalTrustConsumptionContract.ts` | `placeholder` | 109-109 | S/G | `DOC-SPEC` | `DOCUMENTATION_ONLY` | N/A | `L109: * Detects synthetic/legacy pseudo-signature or placeholder key identifiers.` |
| 245 | `src/engine/validation/HardAcceptanceGate041.ts` | `mock` | 28-72 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L28: mockFallback: boolean;` |
| 246 | `src/engine/validation/HardAcceptanceGate042.ts` | `mock` | 23-74 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L23: mockFallback: boolean;` |
| 247 | `src/engine/validation/HardAcceptanceGate043.ts` | `mock` | 36-493 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L36: mockFallback: boolean;` |
| 248 | `src/engine/validation/HardAcceptanceGate046.ts` | `mock` | 252-408 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L252: const mockDofReport: DOFReport = {` |
| 249 | `src/engine/validation/HardAcceptanceGate047.ts` | `mock` | 410-415 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L410: stagesLog.push('[Test 24/24] Validating Zero Mock Leakage...');` |
| 250 | `src/engine/validation/HardAcceptanceGate048.ts` | `mock` | 454-460 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L454: stagesLog.push('[Test 20/20] Validating Zero Mock Leakage...');` |
| 251 | `src/engine/validation/HardAcceptanceGate049.ts` | `mock` | 437-443 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L437: stagesLog.push('[Test 20/20] Validating Zero Mock Leakage...');` |
| 252 | `src/engine/validation/HardAcceptanceGate050.ts` | `mock` | 296-302 | -/- | `TRUST-GATE-013` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L296: stagesLog.push('[Test 17/25] Validating Zero Mock Leakage...');` |
| 253 | `src/engine/validation/HardAcceptanceGate052.ts` | `mock` | 101-101 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L101: details: 'Zero mock/dummy validations; Euler-Poincaré, manifoldness, DOF, and r` |
| 254 | `src/engine/validation/HardAcceptanceGate052.ts` | `dummy` | 101-101 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L101: details: 'Zero mock/dummy validations; Euler-Poincaré, manifoldness, DOF, and r` |
| 255 | `src/engine/validation/HardAcceptanceGate052.ts` | `fake` | 106-107 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L106: name: 'GATE D — No Fake Success',` |
| 256 | `src/engine/validation/HardAcceptanceGate057.ts` | `fake` | 157-159 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L157: name: 'Rejection of Fake Persistence Modes',` |
| 257 | `src/engine/validation/HardAcceptanceGate059.ts` | `mock` | 117-117 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L117: // Define standard inventory layout for mock testing (059-F)` |
| 258 | `src/engine/validation/HardAcceptanceGate064.ts` | `mock` | 42-43 | -/- | `TRUST-GATE-006` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L42: // Register mock metrology certificate so CertificateEngine validation passes` |
| 259 | `src/engine/validation/HardAcceptanceGate066.ts` | `mock` | 48-49 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L48: const mockAsset065 = { assetId: 'CNC-066', type: 'MILL', serialNumber: 'SN66', c` |
| 260 | `src/engine/validation/HardAcceptanceGate073.ts` | `dummy` | 68-69 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L68: const dummyPart: CADPart = { id: 'FEA-P1', name: 'AxialRod', sketches: [], featu` |
| 261 | `src/engine/validation/HardAcceptanceGate079.ts` | `stub` | 100-100 | -/- | `SEC-TLS-001` | `REAL_SECURITY_BLOCKER` | P1 | `L100: tlsCaCert: 'CERT_PEM_STUB_SECURE',` |
| 262 | `src/engine/validation/HardAcceptanceGate084.ts` | `mock` | 227-233 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L227: // 16. INV-084-16: Gate-only Execution & Mock Elimination Audit` |
| 263 | `src/engine/validation/HardAcceptanceGate085.ts` | `fake` | 93-93 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L93: criterion: 'No Fake or Mock WASM Execution',` |
| 264 | `src/engine/validation/HardAcceptanceGate085.ts` | `mock` | 93-93 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L93: criterion: 'No Fake or Mock WASM Execution',` |
| 265 | `src/engine/validation/HardAcceptanceGate091.ts` | `mock` | 60-60 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L60: // We'll temporarily mock WasmKernelsEngine.getWasmModuleHash to return a wrong ` |
| 266 | `src/engine/validation/HardAcceptanceGate092.ts` | `mock` | 108-108 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L108: // Temporarily sabotage WasmKernelsEngine.loadRealWasm (mocking unreachable fil` |
| 267 | `src/engine/validation/HardAcceptanceGate093.ts` | `dummy` | 65-68 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L65: // Note: The dummy normal in HpcWorker is [1/sqrt(3), 1/sqrt(3), 1/sqrt(3)]` |
| 268 | `src/engine/validation/HardAcceptanceGate095.ts` | `fake` | 530-533 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L530: // Purposely check if a known invalid result or fake formula can pass.` |
| 269 | `src/engine/validation/HardAcceptanceGate095.ts` | `mock` | 539-539 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L539: details: `Assertion engine verified: Mock values and faulty results diverge out` |
| 270 | `src/engine/validation/HardAcceptanceGate101_5.ts` | `placeholder` | 210-230 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L210: const forbiddenWords = ['placeholder', 'mock', 'fake', 'todo'];` |
| 271 | `src/engine/validation/HardAcceptanceGate101_5.ts` | `mock` | 210-230 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L210: const forbiddenWords = ['placeholder', 'mock', 'fake', 'todo'];` |
| 272 | `src/engine/validation/HardAcceptanceGate101_5.ts` | `fake` | 210-230 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L210: const forbiddenWords = ['placeholder', 'mock', 'fake', 'todo'];` |
| 273 | `src/engine/validation/HardAcceptanceGate101_5.ts` | `TODO` | 210-230 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L210: const forbiddenWords = ['placeholder', 'mock', 'fake', 'todo'];` |
| 274 | `src/engine/validation/HardAcceptanceGate102_1.ts` | `mock` | 81-81 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L81: const forbiddenPattern = /\b(mock\|fake\|placeholder\|TODO)\b/i;` |
| 275 | `src/engine/validation/HardAcceptanceGate102_1.ts` | `fake` | 81-81 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L81: const forbiddenPattern = /\b(mock\|fake\|placeholder\|TODO)\b/i;` |
| 276 | `src/engine/validation/HardAcceptanceGate102_1.ts` | `placeholder` | 81-81 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L81: const forbiddenPattern = /\b(mock\|fake\|placeholder\|TODO)\b/i;` |
| 277 | `src/engine/validation/HardAcceptanceGate102_1.ts` | `TODO` | 81-81 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L81: const forbiddenPattern = /\b(mock\|fake\|placeholder\|TODO)\b/i;` |
| 278 | `src/engine/validation/HardAcceptanceGate102_2.ts` | `mock` | 111-111 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L111: const forbiddenPattern = /\b(mock\|fake\|placeholder\|stub\|TODO\|FIXME)\b\|Mat` |
| 279 | `src/engine/validation/HardAcceptanceGate102_2.ts` | `fake` | 111-111 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L111: const forbiddenPattern = /\b(mock\|fake\|placeholder\|stub\|TODO\|FIXME)\b\|Mat` |
| 280 | `src/engine/validation/HardAcceptanceGate102_2.ts` | `placeholder` | 111-111 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L111: const forbiddenPattern = /\b(mock\|fake\|placeholder\|stub\|TODO\|FIXME)\b\|Mat` |
| 281 | `src/engine/validation/HardAcceptanceGate102_2.ts` | `stub` | 111-111 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L111: const forbiddenPattern = /\b(mock\|fake\|placeholder\|stub\|TODO\|FIXME)\b\|Mat` |
| 282 | `src/engine/validation/HardAcceptanceGate102_2.ts` | `TODO` | 111-111 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L111: const forbiddenPattern = /\b(mock\|fake\|placeholder\|stub\|TODO\|FIXME)\b\|Mat` |
| 283 | `src/engine/validation/HardAcceptanceGate102_2.ts` | `FIXME` | 111-111 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L111: const forbiddenPattern = /\b(mock\|fake\|placeholder\|stub\|TODO\|FIXME)\b\|Mat` |
| 284 | `src/engine/validation/HardAcceptanceGate102_3.ts` | `mock` | 9-126 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L9: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.rand` |
| 285 | `src/engine/validation/HardAcceptanceGate102_3.ts` | `fake` | 9-126 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L9: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.rand` |
| 286 | `src/engine/validation/HardAcceptanceGate102_3.ts` | `placeholder` | 9-126 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L9: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.rand` |
| 287 | `src/engine/validation/HardAcceptanceGate102_3.ts` | `stub` | 9-126 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L9: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.rand` |
| 288 | `src/engine/validation/HardAcceptanceGate102_3.ts` | `TODO` | 9-126 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L9: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.rand` |
| 289 | `src/engine/validation/HardAcceptanceGate102_3.ts` | `FIXME` | 9-126 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L9: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.rand` |
| 290 | `src/engine/validation/HardAcceptanceGate102_3.ts` | `dummy` | 194-361 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L194: const dummyPart: CADPart = {` |
| 291 | `src/engine/validation/HardAcceptanceGate102_4.ts` | `mock` | 12-12 | -/- | `TRUST-GATE-CONFESSION` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L12: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.ran` |
| 292 | `src/engine/validation/HardAcceptanceGate102_4.ts` | `fake` | 12-12 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L12: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.ran` |
| 293 | `src/engine/validation/HardAcceptanceGate102_4.ts` | `placeholder` | 12-12 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L12: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.ran` |
| 294 | `src/engine/validation/HardAcceptanceGate102_4.ts` | `stub` | 12-12 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L12: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.ran` |
| 295 | `src/engine/validation/HardAcceptanceGate102_4.ts` | `TODO` | 12-142 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L12: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.ran` |
| 296 | `src/engine/validation/HardAcceptanceGate102_4.ts` | `FIXME` | 12-138 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L12: * 1. Zero forbidden tokens (mock, fake, placeholder, stub, TODO, FIXME, Math.ran` |
| 297 | `src/engine/validation/HardAcceptanceGate216.ts` | `placeholder` | 28-28 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L28: // Setup default placeholder structures` |
| 298 | `src/engine/validation/HardAcceptanceGate219.ts` | `mock` | 30-30 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L30: // Seed mock components in assembled state` |
| 299 | `src/engine/validation/HardAcceptanceGate220.ts` | `mock` | 3-248 | -/- | `FP-AUDIT-SCHEMA-OR-STRING` | `FALSE_POSITIVE_PROVEN` | N/A | `L3: * Mathematical, topology-preserving, and non-mock industrial acceptance validatio` |
| 300 | `src/engine/validation/HardAcceptanceGate221.ts` | `mock` | 292-296 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L292: const mockFilePayload = {` |
| 301 | `src/engine/validation/HardAcceptanceGate222.ts` | `dummy` | 330-370 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L330: const dummyShaft: AssemblyComponent = new AssemblyComponent({` |
| 302 | `src/engine/validation/HardAcceptanceGate300.ts` | `fake` | 340-412 | -/- | `TEST-FIXTURE-HARNESS` | `TEST_ONLY` | P2 | `L340: checks.push({ name: 'Negative Proof Case A: Only React state changed', status: ` |
| 303 | `src/engine/validation/HardAcceptanceGateFinalCommercialClosure.ts` | `mock` | 59-588 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L59: mock: number;` |
| 304 | `src/engine/validation/HardAcceptanceGateFinalCommercialClosure.ts` | `fake` | 60-589 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L60: fake: number;` |
| 305 | `src/engine/validation/HardAcceptanceGateFinalCommercialClosure.ts` | `placeholder` | 61-590 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L61: placeholder: number;` |
| 306 | `src/engine/validation/HardAcceptanceGateFinalCommercialClosure.ts` | `stub` | 62-591 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L62: stub: number;` |
| 307 | `src/engine/validation/HardAcceptanceGateFinalCommercialClosure.ts` | `TODO` | 63-592 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L63: todo: number;` |
| 308 | `src/engine/validation/HardAcceptanceGateFinalCommercialClosure.ts` | `FIXME` | 64-593 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L64: fixme: number;` |
| 309 | `src/engine/validation/HardAcceptanceGateP0.ts` | `dummy` | 84-774 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L84: noDummyDataInProductionPaths: P0CoreProofItem;` |
| 310 | `src/engine/validation/HardAcceptanceGateP0.ts` | `mock` | 538-538 | -/- | `DUP-MULTI-TOKEN-LINE` | `DUPLICATE_PROVEN` | N/A | `L538: if (!noDummyDataInProductionPaths.passed) criticalFailures.push(`Proof failed: ` |
| 311 | `src/engine/validation/SECP076CrossKernelVerifier.ts` | `mock` | 83-108 | -/- | `TEST-HOOK-OPT` | `TEST_ONLY` | P2 | `L83: mockProductionCorruptions?: {` |
| 312 | `src/engine/validation/SECP076PerturbationEngine.ts` | `mock` | 105-151 | -/- | `TEST-PERTURB` | `TEST_ONLY` | P2 | `L105: mockProductionCorruptions: {` |
| 313 | `src/engine/validation/SECPMasterRoadmapManager.ts` | `mock` | 52-468 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L52: ruleId: 'GOV-002-ZERO-MOCK-POLICY',` |
| 314 | `src/engine/validation/SystemReleaseManager.ts` | `mock` | 29-68 | -/- | `TRUST-REL-001` | `REAL_TRUST_OR_AUTHORITY_GAP` | P1 | `L29: zeroMockCompliant: boolean;` |
| 315 | `src/engine/validation/baseline/BaselineTruthCollector.ts` | `mock` | 1061-1061 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L1061: if (analysis.isSimulatedOrMock) {` |
| 316 | `src/engine/validation/baseline/BaselineTruthEvidence.ts` | `mock` | 82-276 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L82: * Analyze an individual file for genuine logic vs simulation/mock markers.` |
| 317 | `src/engine/validation/baseline/BaselineTruthReport.ts` | `mock` | 123-123 | -/- | `FP-SCANNER-OR-SCHEMA` | `FALSE_POSITIVE_PROVEN` | N/A | `L123: Capabilities containing synthetic workloads, mock fixtures, or demonstration-on` |
| 318 | `src/engine/verification/portal/IndependentVerificationEngine.ts` | `mock` | 365-365 | -/- | `FP-DIAGNOSTIC-MSG` | `FALSE_POSITIVE_PROVEN` | N/A | `L365: message: `Attestation ${attestation.attestationId} signature is malformed or us` |
| 319 | `src/engine/viewport/HardAcceptanceGate280.ts` | `stub` | 9-9 | -/- | `DOC-COMMENT-OR-PROSE` | `DOCUMENTATION_ONLY` | N/A | `L9: * and fails closed whenever measurement computation is stubbed or unimplemented.` |
