import { describe, it, expect, beforeEach } from 'vitest';
import { EngineeringDocument, DEFAULT_UNIT_SYSTEM_MM } from '../../cad-kernel/document/CADDocument';
import { DocumentEvaluator } from '../../cad-kernel/document/DocumentEvaluator';
import {
  ImportProvenanceAuthority,
  ImportProvenanceRecord
} from '../../cad-kernel/document/ImportProvenanceAuthority';
import { MultiDocumentPersistence, PersistedDocumentBundle } from '../../cad-kernel/document/MultiDocumentPersistence';
import { FeatureNode } from '../../cad-kernel/history/FeatureNode';
import { CanonicalDocumentUIAdapter } from '../../cad-kernel/ui/CanonicalDocumentUIAdapter';
import { BRepValidator } from '../../cad-kernel/brep/BRepValidator';
import { BoxFactory } from '../../cad-kernel/boolean/BoxFactory';
import { BRepShell, BRepSolid } from '../../cad-kernel/topology/BRepTopology';
import { EngineeringPLMEngine } from '../../plm/EngineeringPLMEngine';
import { CanonicalPLMProjectionAdapter } from '../../plm/CanonicalPLMProjectionAdapter';
import { CanonicalProjections } from '../../sync/CanonicalProjections';
import { WorkbenchStateOwnershipEngine } from '../../workbench/WorkbenchStateOwnershipEngine';
import { EngineeringHashChain } from '../../evidence/EngineeringHashChain';
import { CADInteroperabilityLayer } from '../../parametric-cad/CADInteroperabilityLayer';
import { StepAp242Exporter } from '../../interop/step-ap242/StepAp242Exporter';

function buildExtrudeDoc(documentId: string, depth: number = 25): EngineeringDocument {
  const doc = DocumentEvaluator.createDocument({ documentId });
  const node = new FeatureNode({
    id: `EXT_${documentId}`,
    documentId,
    type: 'EXTRUDE',
    name: 'BaseExtrude',
    sequence: 1,
    definition: {
      type: 'EXTRUDE',
      name: 'BaseExtrude',
      parameters: { width: 50, height: 30, depth },
      inputReferences: []
    }
  });
  doc.features = [node];
  return doc;
}

describe('SECP-P4F-F Final Closure — 12 Cross-Boundary Adversarial Scenarios', () => {
  beforeEach(() => {
    EngineeringPLMEngine.clear();
    WorkbenchStateOwnershipEngine.getInstance().resetAuditState();
  });

  it('ADV-01: Rejects imported geometry with static verifierSignature or raw viewport mesh fallback', () => {
    const importedSolid = BoxFactory.createBox('ADV01_BOX', 0, 0, 0, 0.05, 0.04, 0.03);
    const staticSigDoc: EngineeringDocument & { importProvenance: Record<string, unknown> } = {
      documentId: 'DOC-ADV-01-STATIC',
      revision: 1,
      type: 'PART',
      geometryStatus: 'IMPORTED',
      units: { ...DEFAULT_UNIT_SYSTEM_MM },
      sketches: [],
      constraints: [],
      features: [],
      parameters: [],
      evaluatedShape: importedSolid,
      derived: {},
      metadata: { source: 'STEP_IMPORT' },
      evidence: [],
      importProvenance: {
        format: 'STEP',
        sourceHash: EngineeringHashChain.computeCanonicalHash({ solidId: importedSolid.id }).canonicalHash,
        verifierSignature: 'STEP_AP214_TRUSTED_IMPORT_V1'
      }
    };

    const resStatic = DocumentEvaluator.evaluate(staticSigDoc as unknown as EngineeringDocument);
    expect(resStatic.success).toBe(false);
    expect(resStatic.evaluatedShape).toBeUndefined();
    expect(resStatic.diagnostics.some(d => d.includes('IMPORTED_GEOMETRY_WITHOUT_PROVENANCE'))).toBe(true);

    const meshOnlyDoc = {
      documentId: 'DOC-ADV-01-MESH',
      revision: 1,
      geometryStatus: 'IMPORTED',
      sketches: [],
      features: [],
      derived: { mesh: { vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] } },
      metadata: { source: 'STEP_IMPORT' },
      evidence: []
    } as unknown as EngineeringDocument;

    const resMesh = DocumentEvaluator.evaluate(meshOnlyDoc);
    expect(resMesh.success).toBe(false);
    expect(resMesh.evaluatedShape).toBeUndefined();
    expect(resMesh.diagnostics.some(d => d.includes('CANONICAL_AUTHORITY_VIOLATION'))).toBe(true);
  });

  it('ADV-02: Enforces ED25519 import attestation and rejects cross-document replay or source/solid tampering', async () => {
    const solid = BoxFactory.createBox('ADV02_SOLID', 0, 0, 0, 0.04, 0.04, 0.04);
    const stepText = new StepAp242Exporter().export([solid], 'adv02_box.stp');
    const attested = ImportProvenanceAuthority.attestImport({
      format: 'STEP',
      sourceContent: stepText,
      importerId: ImportProvenanceAuthority.DEFAULT_IMPORTER_ID,
      importerVersion: ImportProvenanceAuthority.DEFAULT_IMPORTER_VERSION,
      documentId: 'DOC-ADV-02-LEGIT',
      revision: 1,
      solid
    });

    const legitDoc: EngineeringDocument & { importProvenance: ImportProvenanceRecord } = {
      documentId: 'DOC-ADV-02-LEGIT',
      revision: 1,
      type: 'PART',
      geometryStatus: 'IMPORTED',
      importProvenance: attested,
      units: { ...DEFAULT_UNIT_SYSTEM_MM },
      sketches: [],
      constraints: [],
      features: [],
      parameters: [],
      evaluatedShape: solid,
      derived: {},
      metadata: { source: 'STEP_IMPORT', sourceContent: stepText },
      evidence: []
    };

    const okEval = DocumentEvaluator.evaluate(legitDoc);
    expect(okEval.success).toBe(true);
    expect(okEval.document.derived.outputStatus).toBe('IMPORTED_VALID');

    // Replay same attested provenance under a different documentId -> MUST fail closed
    const replayedDoc: EngineeringDocument & { importProvenance: ImportProvenanceRecord } = {
      ...legitDoc,
      documentId: 'DOC-ADV-02-REPLAY',
      evidence: []
    };
    const replayEval = DocumentEvaluator.evaluate(replayedDoc);
    expect(replayEval.success).toBe(false);
    expect(replayEval.diagnostics.some(d => d.includes('[TAMPERED]'))).toBe(true);

    // Replay same provenance at different revision -> MUST fail closed
    const wrongRevDoc: EngineeringDocument & { importProvenance: ImportProvenanceRecord } = {
      ...legitDoc,
      revision: 2,
      evidence: []
    };
    const revEval = DocumentEvaluator.evaluate(wrongRevDoc);
    expect(revEval.success).toBe(false);
    expect(revEval.diagnostics.some(d => d.includes('[TAMPERED]'))).toBe(true);

    // Mutate sourceContent after attestation -> MUST fail closed
    const mutatedSourceDoc: EngineeringDocument & { importProvenance: ImportProvenanceRecord } = {
      ...legitDoc,
      metadata: { source: 'STEP_IMPORT', sourceContent: `${stepText}\n/*TAMPER*/` },
      evidence: []
    };
    const tamperedSourceEval = DocumentEvaluator.evaluate(mutatedSourceDoc);
    expect(tamperedSourceEval.success).toBe(false);
    expect(tamperedSourceEval.diagnostics.some(d => d.includes('[TAMPERED]'))).toBe(true);

    // Also verify CADInteroperabilityLayer.importSTEPToCanonicalDocument produces verifiable canonical doc
    const importedViaLayer = await CADInteroperabilityLayer.importSTEPToCanonicalDocument(stepText, 'DOC-ADV-02-LAYER');
    const provCheck = ImportProvenanceAuthority.verify(
      importedViaLayer.importProvenance,
      importedViaLayer.evaluatedShape,
      'DOC-ADV-02-LAYER',
      1,
      { expectedSourceContent: stepText }
    );
    expect(provCheck.valid).toBe(true);
    expect(provCheck.trustState).toBe('ATTESTED');
    importedViaLayer.metadata = { ...(importedViaLayer.metadata || {}), sourceContent: stepText };
    const layerEval = DocumentEvaluator.evaluate(importedViaLayer);
    expect(layerEval.success).toBe(true);
    expect(layerEval.document.derived.outputStatus).toBe('IMPORTED_VALID');
  });

  it('ADV-03: Rejects non-manifold open-shell B-Rep solid even with forged imported provenance', () => {
    const validSolid = BoxFactory.createBox('ADV03_BASE', 0, 0, 0, 0.05, 0.05, 0.05);
    // Remove one face from outerShell to create a non-manifold open shell
    const brokenShell = new BRepShell(
      'ADV03_BROKEN_SHELL',
      validSolid.outerShell.orientedFaces.slice(0, 5)
    );
    const brokenSolid = new BRepSolid('ADV03_OPEN_SOLID', brokenShell);

    const validation = new BRepValidator().validate(brokenSolid);
    expect(validation.status).toBe('INVALID');
    expect(validation.manifoldStatus).toBe('OPEN');

    expect(DocumentEvaluator.isValidBRepSolid(brokenSolid)).toBe(false);

    // Direct attestImport on open non-manifold solid must also throw fail-closed
    expect(() =>
      ImportProvenanceAuthority.attestImport({
        format: 'STEP',
        sourceContent: 'ISO-10303-21;DATA;ENDSEC;END-ISO-10303-21;',
        importerId: ImportProvenanceAuthority.DEFAULT_IMPORTER_ID,
        importerVersion: ImportProvenanceAuthority.DEFAULT_IMPORTER_VERSION,
        documentId: 'DOC-ADV-03-OPEN',
        revision: 1,
        solid: brokenSolid
      })
    ).toThrow(/IMPORT_PROVENANCE_ERROR/);
  });

  it('ADV-04: Rejects zero-volume collapsed B-Rep solid and fails closed in static benchmark validators', () => {
    const collapsedSolid = BoxFactory.createBox('ADV04_COLLAPSED', 0, 0, 0, 0.05, 0.05, 0);
    expect(DocumentEvaluator.isValidBRepSolid(collapsedSolid)).toBe(false);

    // Static CADBenchmarkRunner manifold & self-intersection helpers must fail closed on degenerate inputs
    const emptyManifold = BRepValidator.validateManifoldness({ vertices: [], faces: [] });
    expect(emptyManifold.isManifold).toBe(false);
    expect(emptyManifold.status).toBe('INVALID');

    const realBox = BoxFactory.createBox('ADV04_REAL', 0, 0, 0, 0.03, 0.03, 0.03);
    const realManifold = BRepValidator.validateManifoldness(realBox);
    expect(realManifold.isManifold).toBe(true);
    expect(realManifold.status).toBe('VALID');

    const bowtie = [
      { x: 0, y: 0, z: 0 },
      { x: 10, y: 10, z: 0 },
      { x: 10, y: 0, z: 0 },
      { x: 0, y: 10, z: 0 }
    ];
    expect(BRepValidator.checkSelfIntersection(bowtie)).toBe(true);
    expect(BRepValidator.checkSelfIntersection([])).toBe(true);
  });

  it('ADV-05: Rejects spring coil interference (pitch < wireDiameter) while proving manifold BRepSolid on valid spring', () => {
    const solidHeightFailDoc = DocumentEvaluator.createDocument({ documentId: 'DOC-ADV-05-SOLID-HEIGHT' });
    solidHeightFailDoc.features = [
      new FeatureNode({
        id: 'SPR_SOLID_HT',
        documentId: 'DOC-ADV-05-SOLID-HEIGHT',
        type: 'SPRING',
        name: 'TooShortSpring',
        sequence: 1,
        definition: {
          type: 'SPRING',
          name: 'TooShortSpring',
          parameters: {
            springType: 'COMPRESSION',
            wireDiameterMm: 5.0,
            meanDiameterMm: 24.0,
            activeCoilsCount: 10,
            freeLengthMm: 20.0,
            helixDirection: 'RIGHT_HAND'
          },
          inputReferences: []
        }
      })
    ];
    const solidHeightFail = DocumentEvaluator.evaluate(solidHeightFailDoc);
    expect(solidHeightFail.success).toBe(false);
    expect(solidHeightFail.evaluatedShape).toBeUndefined();
    expect(solidHeightFail.diagnostics.some(d => d.includes('SOLID_HEIGHT_VIOLATION'))).toBe(true);

    const invalidSpringDoc = DocumentEvaluator.createDocument({ documentId: 'DOC-ADV-05-COIL-INTERF' });
    invalidSpringDoc.features = [
      new FeatureNode({
        id: 'SPR_INTERF',
        documentId: 'DOC-ADV-05-COIL-INTERF',
        type: 'SPRING',
        name: 'InterferingSpring',
        sequence: 1,
        definition: {
          type: 'SPRING',
          name: 'InterferingSpring',
          parameters: {
            springType: 'COMPRESSION',
            wireDiameterMm: 5.0,
            meanDiameterMm: 24.0,
            activeCoilsCount: 10,
            totalCoilsCount: 8,
            freeLengthMm: 45.0,
            helixDirection: 'RIGHT_HAND'
          },
          inputReferences: []
        }
      })
    ];

    const failEval = DocumentEvaluator.evaluate(invalidSpringDoc);
    expect(failEval.success).toBe(false);
    expect(failEval.evaluatedShape).toBeUndefined();
    expect(failEval.diagnostics.some(d => d.includes('SPRING_COIL_INTERFERENCE'))).toBe(true);

    // Valid helical spring yields watertight MANIFOLD BRepSolid with edge incidence === 2
    const validSpringDoc = DocumentEvaluator.createDocument({ documentId: 'DOC-ADV-05-VALID-SPRING' });
    validSpringDoc.features = [
      new FeatureNode({
        id: 'SPR_VALID',
        documentId: 'DOC-ADV-05-VALID-SPRING',
        type: 'SPRING',
        name: 'ManifoldSpring',
        sequence: 1,
        definition: {
          type: 'SPRING',
          name: 'ManifoldSpring',
          parameters: {
            springType: 'COMPRESSION',
            wireDiameterMm: 2.0,
            meanDiameterMm: 18.0,
            activeCoilsCount: 3,
            freeLengthMm: 36.0,
            helixDirection: 'RIGHT_HAND'
          },
          inputReferences: []
        }
      })
    ];

    const okEval = DocumentEvaluator.evaluate(validSpringDoc, { generateMesh: true });
    expect(okEval.success).toBe(true);
    expect(okEval.evaluatedShape).toBeDefined();
    if (okEval.evaluatedShape) {
      const validator = new BRepValidator();
      const report = validator.validate(okEval.evaluatedShape);
      const counts = validator.getValidatedCounts();
      expect(report.status).toBe('VALID');
      expect(report.manifoldStatus).toBe('MANIFOLD');
      expect(counts.manifoldStatus).toBe('MANIFOLD');
      expect(counts.facesCount).toBeGreaterThan(20);
      expect(counts.verticesCount - counts.edgesCount + counts.facesCount).toBe(2);
      expect(report.diagnostics.some(d => d.code === 'EULER_MISMATCH')).toBe(false);
    }
  });

  it('ADV-06: Preserves historical VALID REV-A when REV-B fails while failing closed on default selection', () => {
    const doc = buildExtrudeDoc('DOC-ADV-06-HIST', 25);
    const evalA = DocumentEvaluator.evaluate(doc);
    expect(evalA.success).toBe(true);
    const artA = CanonicalPLMProjectionAdapter.projectFromDocument(doc, evalA);
    expect(artA.status).toBe('VALID');

    DocumentEvaluator.updateFeatureParameters(doc, 'EXT_DOC-ADV-06-HIST', { depth: -10 });
    const evalB = DocumentEvaluator.evaluate(doc);
    expect(evalB.success).toBe(false);
    const artB = CanonicalPLMProjectionAdapter.projectFromDocument(doc, evalB);
    expect(artB.status).toBe('FAILED');
    expect(artB.geometryHash).toBe('');

    // REV-A stays VALID historically
    expect(EngineeringPLMEngine.getArtifact(artA.artifactId, 'REV-A')?.status).toBe('VALID');

    // Default selection without pinned revision fails closed cleanly
    const defaultSel = CanonicalPLMProjectionAdapter.resolveArtifactSelection(artA.artifactId);
    expect(defaultSel.valid).toBe(false);
    expect(defaultSel.latestAttemptedRevision).toBe('REV-B');
    expect(defaultSel.latestValidatedRevision).toBe('REV-A');

    // Explicit rollback selection to historically valid REV-A succeeds
    const rollbackSel = CanonicalPLMProjectionAdapter.resolveArtifactSelection(artA.artifactId, 'REV-A');
    expect(rollbackSel.valid).toBe(true);
    expect(rollbackSel.artifact?.geometryHash).toBe(evalA.derivedArtifacts?.bRepHash);
  });

  it('ADV-07: Blocks assembly release manifest on FAILED/PENDING_VERIFICATION upstream and scopes release transitions strictly', () => {
    const docPart = buildExtrudeDoc('DOC-ADV-07-PART', 20);
    const evalPartA = DocumentEvaluator.evaluate(docPart);
    expect(evalPartA.success).toBe(true);
    const artPartA = CanonicalPLMProjectionAdapter.projectFromDocument(docPart, evalPartA);

    const pendingDoc = buildExtrudeDoc('DOC-ADV-07-PENDING', 20);
    pendingDoc.derived.outputStatus = 'PENDING';
    const artPending = CanonicalPLMProjectionAdapter.projectFromDocument(pendingDoc);
    expect(artPending.status).toBe('PENDING_VERIFICATION');

    // Register an assembly depending on the PENDING_VERIFICATION child
    const asmDoc = DocumentEvaluator.createDocument({
      documentId: 'DOC-ADV-07-ASM'
    });
    asmDoc.type = 'ASSEMBLY';
    asmDoc.assembly = {
      instances: [
        { instanceId: 'I_PENDING', documentId: 'DOC-ADV-07-PENDING', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
      ],
      mates: []
    };
    const artAsm = CanonicalPLMProjectionAdapter.projectFromDocument(asmDoc);
    CanonicalPLMProjectionAdapter.projectBOMArtifact(artAsm, {
      bomId: 'BOM-ADV-07-BLOCKED',
      itemsCount: 1,
      hash: 'BOM_HASH_ADV_07_BLOCKED'
    });
    EngineeringPLMEngine.addDependency(artAsm.artifactId, artAsm.revision, artPending.artifactId, artPending.revision);

    const depCheck = CanonicalPLMProjectionAdapter.verifyArtifactDependencies(artAsm.artifactId, artAsm.revision);
    expect(depCheck.valid).toBe(false);
    expect(depCheck.staleDependencies?.some(d => d.includes('PENDING_VERIFICATION'))).toBe(true);

    // Create ECO and confirm release manifest is blocked while dependency is PENDING_VERIFICATION
    EngineeringPLMEngine.createECO({
      ecoId: 'ECO-ADV-07-BLOCKED',
      title: 'Blocked Release',
      description: 'Test release block on pending dependency',
      reason: 'Trust boundary test',
      author: 'ARCHITECT',
      status: 'APPROVED',
      approvalStatus: 'APPROVED',
      affectedArtifacts: [artAsm.artifactId],
      changeRequests: [],
      validationGates: [],
      createdAt: '2026-01-01T00:00:00.000Z'
    });
    expect(() =>
      EngineeringPLMEngine.generateReleaseManifest('PROD-BLOCKED', 'Blocked Product', 'ECO-ADV-07-BLOCKED')
    ).toThrow(/Release Blocked: Artifact .* depends on stale\/invalidated .* \(PENDING_VERIFICATION\)/);

    // Now test scoped release transition: register VALID REV-A for CAD + ASSEMBLY + BOM, plus FAILED CAD REV-B
    EngineeringPLMEngine.clear();
    const docClean = buildExtrudeDoc('DOC-ADV-07-SCOPED', 30);
    const evalCleanA = DocumentEvaluator.evaluate(docClean);
    const artCleanA = CanonicalPLMProjectionAdapter.projectFromDocument(docClean, evalCleanA);
    DocumentEvaluator.updateFeatureParameters(docClean, 'EXT_DOC-ADV-07-SCOPED', { depth: -5 });
    const evalCleanB = DocumentEvaluator.evaluate(docClean);
    const artCleanB = CanonicalPLMProjectionAdapter.projectFromDocument(docClean, evalCleanB);
    expect(artCleanB.status).toBe('FAILED');

    const asmCleanDoc = DocumentEvaluator.createDocument({
      documentId: 'DOC-ADV-07-ASM-SCOPED'
    });
    asmCleanDoc.type = 'ASSEMBLY';
    asmCleanDoc.assembly = { instances: [], mates: [] };
    const artAsmClean = CanonicalPLMProjectionAdapter.projectFromDocument(asmCleanDoc);
    const artBomClean = CanonicalPLMProjectionAdapter.projectBOMArtifact(artAsmClean, {
      bomId: 'BOM-ADV-07',
      itemsCount: 1,
      hash: 'BOM_HASH_ADV_07'
    });

    EngineeringPLMEngine.transitionArtifactStatus(artCleanA.artifactId, 'REV-A', 'UNDER_REVIEW', 'ENG');
    EngineeringPLMEngine.transitionArtifactStatus(artCleanA.artifactId, 'REV-A', 'APPROVED', 'LEAD');
    EngineeringPLMEngine.createECO({
      ecoId: 'ECO-ADV-07-SCOPED',
      title: 'Scoped Release REV-A',
      description: 'Release only REV-A',
      reason: 'Verify scoped manifest transitions',
      author: 'LEAD',
      status: 'APPROVED',
      approvalStatus: 'APPROVED',
      affectedArtifacts: [artCleanA.artifactId, artAsmClean.artifactId, artBomClean.artifactId],
      changeRequests: [],
      validationGates: [],
      createdAt: '2026-01-01T00:00:00.000Z'
    });

    const manifest = EngineeringPLMEngine.generateReleaseManifest('PROD-SCOPED', 'Scoped Product', 'ECO-ADV-07-SCOPED');
    expect(manifest.revisions.cadRevision).toBe('REV-A');
    expect(EngineeringPLMEngine.getArtifact(artCleanA.artifactId, 'REV-A')?.status).toBe('RELEASED');
    expect(EngineeringPLMEngine.getArtifact(artCleanA.artifactId, 'REV-B')?.status).toBe('FAILED');
  });

  it('ADV-08: Detects tampered provenanceReference or topologyHash on PLM projection even with matching geometryHash', () => {
    const doc = buildExtrudeDoc('DOC-ADV-08-TAMPER', 40);
    const evalRes = DocumentEvaluator.evaluate(doc);
    expect(evalRes.success).toBe(true);
    const art = CanonicalPLMProjectionAdapter.projectFromDocument(doc, evalRes);

    expect(CanonicalPLMProjectionAdapter.verifyArtifactIntegrity(art.artifactId, art.revision, doc).valid).toBe(true);

    const origProv = art.provenanceReference;
    art.provenanceReference = 'FORGED-EVIDENCE-ID';
    const provCheck = CanonicalPLMProjectionAdapter.verifyArtifactIntegrity(art.artifactId, art.revision, doc);
    expect(provCheck.valid).toBe(false);
    expect(provCheck.reason).toContain('Provenance Reference Mismatch');
    art.provenanceReference = origProv;

    const origTopo = art.topologyHash;
    art.topologyHash = 'FORGED-TOPOLOGY-HASH';
    const topoCheck = CanonicalPLMProjectionAdapter.verifyArtifactIntegrity(art.artifactId, art.revision, doc);
    expect(topoCheck.valid).toBe(false);
    expect(topoCheck.reason).toContain('Topology Hash Mismatch');
    art.topologyHash = origTopo;

    expect(CanonicalPLMProjectionAdapter.verifyArtifactIntegrity(art.artifactId, art.revision, doc).valid).toBe(true);
  });

  it('ADV-09: Enforces FeatureNode creation and atomic in-place rollback in CanonicalDocumentUIAdapter on failed mutation', () => {
    const engine = WorkbenchStateOwnershipEngine.getInstance();
    const doc = DocumentEvaluator.createDocument({ documentId: 'DOC-ADV-09-UI-ATOMIC' });
    engine.registerCanonicalDocument(doc);

    // 1. Add valid executable EXTRUDE feature via UI adapter -> constructs genuine FeatureNode
    const addOk = CanonicalDocumentUIAdapter.executeAddFeature(doc, {
      id: 'EXT_UI_VALID',
      name: 'ValidBaseExtrude',
      type: 'EXTRUDE',
      parameters: { width: 40, height: 30, depth: 20 }
    });
    expect(addOk.result.success).toBe(true);
    expect(doc.revision).toBe(2);
    expect(doc.features?.length).toBe(1);
    expect(doc.features?.[0] instanceof FeatureNode).toBe(true);

    const validShapeBefore = doc.evaluatedShape;
    const validHashBefore = doc.derived.bRepHash;
    const validDefHashBefore = (doc.features?.[0] as FeatureNode).definitionHash;

    // 2. Attempt invalid parameter update -> MUST fail and roll back in-place atomically
    const badUpdate = CanonicalDocumentUIAdapter.executeUpdateFeatureParameter(
      doc,
      'EXT_UI_VALID',
      'depth',
      -50
    );
    expect(badUpdate.result.success).toBe(false);
    expect(badUpdate.result.status).toBe('FAILED');
    expect(doc.revision).toBe(2);
    expect(doc.evaluatedShape).toBe(validShapeBefore);
    expect(doc.derived.bRepHash).toBe(validHashBefore);
    const featAfterRollback = doc.features?.[0] as FeatureNode;
    expect(featAfterRollback.definitionHash).toBe(validDefHashBefore);
    expect(featAfterRollback.definition.parameters.depth).toBe(20);
    expect(DocumentEvaluator.requireValidEvaluatedShape(doc, 2)).toBe(validShapeBefore);

    // 3. Attempt adding invalid executable EXTRUDE -> MUST fail and leave feature count & revision unchanged
    const badAdd = CanonicalDocumentUIAdapter.executeAddFeature(doc, {
      name: 'BrokenExtrude',
      type: 'EXTRUDE',
      parameters: { width: 20, height: 20, depth: -15 }
    });
    expect(badAdd.result.success).toBe(false);
    expect(doc.revision).toBe(2);
    expect(doc.features?.length).toBe(1);
  });

  it('ADV-10: Rejects malformed persistence bundles (duplicate IDs, self-dependency, NaN, UI/WebGL injection, missing def)', () => {
    const validDoc = buildExtrudeDoc('DOC-ADV-10-PERSIST', 25);
    DocumentEvaluator.evaluate(validDoc);
    const baseBundle = MultiDocumentPersistence.serialize(validDoc);

    // a. Duplicate documentId
    const dupDocBundle: PersistedDocumentBundle = {
      ...baseBundle,
      documents: [baseBundle.documents[0], { ...baseBundle.documents[0] }]
    };
    expect(() => MultiDocumentPersistence.deserialize(dupDocBundle)).toThrow(/Duplicate documentId/);

    // b. Duplicate feature id
    const dupFeatBundle: PersistedDocumentBundle = JSON.parse(JSON.stringify(baseBundle)) as PersistedDocumentBundle;
    dupFeatBundle.documents[0].features.push(JSON.parse(JSON.stringify(dupFeatBundle.documents[0].features[0])));
    expect(() => MultiDocumentPersistence.deserialize(dupFeatBundle)).toThrow(/duplicate feature id/);

    // c. Self-dependency cycle
    const selfDepBundle: PersistedDocumentBundle = JSON.parse(JSON.stringify(baseBundle)) as PersistedDocumentBundle;
    const f0 = selfDepBundle.documents[0].features[0] as Record<string, unknown>;
    f0.dependencyIds = [f0.id];
    expect(() => MultiDocumentPersistence.deserialize(selfDepBundle)).toThrow(/self-dependency cycle/);

    // d. Non-finite NaN/Infinity parameter
    const nanBundle: PersistedDocumentBundle = JSON.parse(JSON.stringify(baseBundle)) as PersistedDocumentBundle;
    (nanBundle.documents[0].features[0].parameters as Record<string, unknown>).depth = Number.NaN;
    expect(() => MultiDocumentPersistence.deserialize(nanBundle)).toThrow(/non-finite numeric/);

    // e. Nested UI/React/WebGL injection key inside feature
    const uiInjectedBundle: PersistedDocumentBundle = JSON.parse(JSON.stringify(baseBundle)) as PersistedDocumentBundle;
    (uiInjectedBundle.documents[0].features[0] as Record<string, unknown>).isBufferGeometry = true;
    expect(() => MultiDocumentPersistence.deserialize(uiInjectedBundle)).toThrow(/non-canonical UI or WebGL/);

    // f. definitionHash without valid definition object
    const missingDefBundle: PersistedDocumentBundle = JSON.parse(JSON.stringify(baseBundle)) as PersistedDocumentBundle;
    delete (missingDefBundle.documents[0].features[0] as Record<string, unknown>).definition;
    expect(() => MultiDocumentPersistence.deserialize(missingDefBundle)).toThrow(/without definition object/);
  });

  it('ADV-11: Catches tampered persisted parameters via definitionHash, clears stale viewport hashes, and keeps deterministic projections', () => {
    const doc = buildExtrudeDoc('DOC-ADV-11-SYNC', 35);
    doc.parameters = [{ name: 'depthParam', value: 35, unit: 'mm' }];
    const okEval = DocumentEvaluator.evaluate(doc, { generateMesh: true });
    expect(okEval.success).toBe(true);

    // Deterministic deriveProperties across independent calls (no Math.random())
    const props1 = CanonicalProjections.deriveProperties(doc);
    const props2 = CanonicalProjections.deriveProperties(doc);
    expect(props1.items.map(i => i.id)).toEqual(props2.items.map(i => i.id));

    const vpValid = CanonicalProjections.deriveViewport(doc);
    expect(vpValid.isStale).toBe(false);
    expect(vpValid.bRepHash).toBe(okEval.derivedArtifacts?.bRepHash);
    expect(vpValid.topologyCount.faces).toBe(6);
    expect(vpValid.topologyCount.edges).toBe(12);
    expect(vpValid.topologyCount.vertices).toBe(8);

    // Serialize -> tamper feature parameter -> rehydrate -> evaluate fails -> deriveViewport clears bRepHash & marks stale
    const json = MultiDocumentPersistence.serializeToJson(doc);
    const parsed = JSON.parse(json) as {
      documents: Array<{ features: Array<{ definition: { parameters: Record<string, number> } }> }>;
    };
    parsed.documents[0].features[0].definition.parameters.depth = 500;

    const reloaded = MultiDocumentPersistence.deserializeFromJson(JSON.stringify(parsed));
    const tamperedEval = DocumentEvaluator.evaluate(reloaded.rootDocument, { generateMesh: true });
    expect(tamperedEval.success).toBe(false);
    expect(tamperedEval.diagnostics.some(d => d.includes('definitionHash provenance mismatch'))).toBe(true);

    const vpStale = CanonicalProjections.deriveViewport(tamperedEval.document);
    expect(vpStale.isStale).toBe(true);
    expect(vpStale.bRepHash).toBeUndefined();
    expect(vpStale.topologyCount.solids).toBe(0);
  });

  it('ADV-12: Proves 3-run bitwise determinism across CAD -> Persistence -> Rehydration -> PLM -> Viewport chain', () => {
    const runHashes: Array<{
      bRepHash: string | undefined;
      topologyHash: string | undefined;
      preEvalCanonicalJson: string;
      structuralBundleJson: string;
      plmGeometryHash: string;
      viewportHash: string | undefined;
    }> = [];

    for (let run = 0; run < 3; run++) {
      EngineeringPLMEngine.clear();
      const doc = buildExtrudeDoc('DOC-ADV-12-DET', 40);
      const preEvalCanonicalJson = MultiDocumentPersistence.serializeToJson(doc);
      const eval1 = DocumentEvaluator.evaluate(doc, { generateMesh: true });
      expect(eval1.success).toBe(true);

      const canonicalJson = MultiDocumentPersistence.serializeToJson(doc);
      const parsedBundle = JSON.parse(canonicalJson) as {
        documents: Array<{ evidence?: Array<{ timestamp?: string }> }>;
      };
      for (const d of parsedBundle.documents) {
        if (Array.isArray(d.evidence)) {
          d.evidence = d.evidence.map(ev => ({ ...ev, timestamp: 'NORMALIZED' }));
        }
      }
      const structuralBundleJson = JSON.stringify(parsedBundle);

      const rehydrated = MultiDocumentPersistence.deserializeFromJson(canonicalJson);
      const eval2 = DocumentEvaluator.evaluate(rehydrated.rootDocument, { generateMesh: true });
      expect(eval2.success).toBe(true);

      const plmArt = CanonicalPLMProjectionAdapter.projectFromDocument(rehydrated.rootDocument, eval2);
      const viewport = CanonicalProjections.deriveViewport(rehydrated.rootDocument);

      runHashes.push({
        bRepHash: eval2.derivedArtifacts?.bRepHash,
        topologyHash: rehydrated.rootDocument.evidence[rehydrated.rootDocument.evidence.length - 1]?.topologyHash,
        preEvalCanonicalJson,
        structuralBundleJson,
        plmGeometryHash: plmArt.geometryHash,
        viewportHash: viewport.bRepHash
      });
    }

    expect(runHashes[0]).toEqual(runHashes[1]);
    expect(runHashes[1]).toEqual(runHashes[2]);
    expect(runHashes[0].bRepHash).toBeDefined();
    expect(runHashes[0].topologyHash).toBeDefined();
  });
});
