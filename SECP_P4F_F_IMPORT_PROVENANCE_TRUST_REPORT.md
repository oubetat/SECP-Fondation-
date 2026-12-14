# SECP-P4F-F Import Provenance & Cryptographic Trust Boundary Report (WP-A)

## 1. Security & Trust Boundary Architecture

Prior to closure, imported geometry relied on static signature literals (`STEP_AP214_TRUSTED_IMPORT_V1`), permissive geometry checks, or raw mesh fallbacks. WP-A establishes a strict cryptographic trust authority in `src/engine/cad-kernel/document/ImportProvenanceAuthority.ts` integrated across `CADInteroperabilityLayer`, `StepAp242Pipeline`, `StepAp242Exporter`, and `DocumentEvaluator`.

## 2. Cryptographic Attestation Binding (`ImportProvenanceRecord`)

Every legitimate imported `EngineeringDocument` is attested via Ed25519 (`AttestationSigner`, `ED25519`) over canonicalized payload `SECP_IMPORT_PROVENANCE_V2` binding:
1. `format`: Restricted to `STEP | IGES | BREP | PARASOLID`.
2. `sourceHash`: Full 64-hex SHA-256 digest of the physical STEP/IGES payload.
3. `importerId` & `importerVersion`: Verified against trusted key bindings (`SECP_STEP_AP242_IMPORTER` `2.4.0`).
4. `documentId` & `revision`: Binds provenance to the exact canonical document and revision, defeating cross-document and cross-revision replay attacks.
5. `canonicalGeometryHash` & `topologyHash`: Computed directly from `BRepHasher.computeEvidence(solid)`.
6. `validationReportHash`: Canonical hash of `BRepValidator` verdict, manifold status, Euler/topology summary, and raw Divergence volume (`volumeM3 > 0`).
7. `keyId`, `algorithm`, `verifierSignature`: Asymmetric Ed25519 signature verified against registered public keys in `trustedKeys`.

## 3. Fail-Closed Trust States

- `ATTESTED`: Valid Ed25519 signature, matching documentId/revision, valid manifold B-Rep solid (`volumeM3 > 0`), matching source/geometry/topology digests.
- `UNATTESTED`: Missing `importProvenance`, missing fields, or non-cryptographic static strings (e.g., `STEP_AP214_TRUSTED_IMPORT_V1`).
- `UNVERIFIED`: Unknown `keyId` not present in the trusted keyring.
- `TAMPERED`: Cross-document replay, cross-revision replay, source content mutation (`metadata.sourceContent`), solid geometry/topology hash mismatch, or invalid Ed25519 signature.

## 4. STEP AP242 Export/Import Orientation Round-Trip Closure

- `StepAp242Exporter.writeLoop` now emits explicit STEP AP242 `ORIENTED_EDGE('',*,*,#<edgeCurveId>,.T.|.F.)` entities preserving `Orientation.FORWARD` / `Orientation.REVERSED`.
- Verified end-to-end in `ADV-01`, `ADV-02`, and `ADV-03`: real closed manifold box exported via `StepAp242Exporter`, imported via `CADInteroperabilityLayer.importSTEPToCanonicalDocument`, cryptographically verified by `ImportProvenanceAuthority.verify(..., { expectedSourceContent })`, and evaluated by `DocumentEvaluator.evaluate` to `IMPORTED_VALID` — while replayed docs, wrong revisions, tampered source text, static signatures, raw WebGL meshes, and open-shell B-Reps fail closed.
