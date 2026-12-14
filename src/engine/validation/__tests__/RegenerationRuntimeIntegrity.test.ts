/**
 * PHASE 4F-F-R — Regeneration Runtime Integrity Adversarial & Regression Suite
 *
 * Exercises REAL runtime paths (DocumentEvaluator, FeatureHistory, FeatureHistoryValidator,
 * FeatureRegenerator, MultiDocumentPersistence, RegenerationProofVerifier) without mocking
 * the acceptance boundary.
 */

import { describe, it, expect } from 'vitest';
import { DocumentEvaluator } from '../../cad-kernel/document/DocumentEvaluator';
import {
  ImportProvenanceAuthority,
  ImportProvenanceRecord
} from '../../cad-kernel/document/ImportProvenanceAuthority';
import {
  CADFeature,
  DEFAULT_UNIT_SYSTEM_MM,
  EngineeringDocument
} from '../../cad-kernel/document/CADDocument';
import { MultiDocumentPersistence } from '../../cad-kernel/document/MultiDocumentPersistence';
import { FeatureHistory } from '../../cad-kernel/history/FeatureHistory';
import { FeatureNode } from '../../cad-kernel/history/FeatureNode';
import { FeatureRegenerator } from '../../cad-kernel/history/FeatureRegenerator';
import { FeatureHistoryValidator } from '../../cad-kernel/history/FeatureHistoryValidator';
import { FeatureDependencyGraph } from '../../cad-kernel/history/FeatureDependency';
import { RegenerationProofVerifier } from '../../regeneration-proof/RegenerationProofVerifier';
import { BoxFactory } from '../../cad-kernel/boolean/BoxFactory';
import { CanonicalPLMProjectionAdapter } from '../../plm/CanonicalPLMProjectionAdapter';
import { CanonicalDerivedArtifactBinding } from '../../topology/CanonicalDerivedArtifactBinding';
import { EngineeringHashChain } from '../../evidence/EngineeringHashChain';
import { EngineeringPLMEngine } from '../../plm/EngineeringPLMEngine';
import { CanonicalDocumentUIAdapter } from '../../cad-kernel/ui/CanonicalDocumentUIAdapter';
import { ParametricRegenerationEngine } from '../../cad-kernel/parametric/ParametricRegenerationEngine';
import { CanonicalProjections } from '../../sync/CanonicalProjections';
import { WorkbenchStateOwnershipEngine } from '../../workbench/WorkbenchStateOwnershipEngine';

function buildValidParametricDoc(documentId = 'DOC-CANON-VALID-001'): EngineeringDocument {
  return DocumentEvaluator.createDocument({
    documentId,
    units: { ...DEFAULT_UNIT_SYSTEM_MM },
    parameters: [
      { id: 'p_w', name: 'width', expression: '80', value: 80 },
      { id: 'p_h', name: 'height', expression: '50', value: 50 },
      { id: 'p_d', name: 'depth', expression: 'width * 0.25', value: 0 }
    ],
    sketches: [
      {
        id: 'SK_BASE',
        name: 'BaseProfile',
        plane: 'XY',
        closedProfile: true,
        points: [
          { id: 'P1', x: 0, y: 0 },
          { id: 'P2', x: 80, y: 0 },
          { id: 'P3', x: 80, y: 50 },
          { id: 'P4', x: 0, y: 50 }
        ],
        entities: [
          { id: 'L1', type: 'LINE', points: [{ x: 0, y: 0 }, { x: 80, y: 0 }] },
          { id: 'L2', type: 'LINE', points: [{ x: 80, y: 0 }, { x: 80, y: 50 }] },
          { id: 'L3', type: 'LINE', points: [{ x: 80, y: 50 }, { x: 0, y: 50 }] },
          { id: 'L4', type: 'LINE', points: [{ x: 0, y: 50 }, { x: 0, y: 0 }] }
        ]
      }
    ],
    features: [
      {
        id: 'EXT_BASE',
        type: 'EXTRUDE',
        name: 'BaseExtrude',
        parameters: { width: 'width', height: 'height', depth: 'depth', sketchId: 'SK_BASE' },
        inputReferences: [{ targetFeatureId: 'SK_BASE', entityId: 'PROFILE', type: 'SKETCH' }],
        dependencyIds: ['SK_BASE']
      }
    ]
  });
}

describe('PHASE 4F-F-R — Regeneration Runtime Integrity & Adversarial Proofs', () => {
  describe('1. React Component State Masquerading as Canonical Document', () => {
    it('rejects raw React UI state and React element/fiber objects', () => {
      const uiState = { selectedTool: 'EXTRUDE', isHovered: true, zoomLevel: 1.5 };
      const res1 = DocumentEvaluator.evaluate(uiState as unknown as EngineeringDocument);
      expect(res1.success).toBe(false);
      expect(res1.evaluatedShape).toBeUndefined();
      expect(res1.diagnostics.some(d => d.includes('CANONICAL_AUTHORITY_VIOLATION'))).toBe(true);

      const reactElement = {
        $$typeof: Symbol.for('react.element'),
        _owner: { tag: 1 },
        type: 'div',
        props: { children: [] }
      };
      const res2 = DocumentEvaluator.evaluate(reactElement as unknown as EngineeringDocument);
      expect(res2.success).toBe(false);
      expect(res2.evaluatedShape).toBeUndefined();
      expect(res2.diagnostics.some(d => d.includes('CANONICAL_AUTHORITY_VIOLATION'))).toBe(true);
    });

    it('rejects React/UI state even when forged with canonical documentId, revision, and features array', () => {
      const forgedReactDoc = {
        documentId: 'DOC-FORGED-REACT',
        revision: 4,
        units: { ...DEFAULT_UNIT_SYSTEM_MM },
        selectedTool: 'FILLET',
        viewportState: { zoom: 2.0 },
        cameraPosition: [10, 10, 10],
        sketches: [],
        features: [
          {
            id: 'F1',
            type: 'EXTRUDE',
            name: 'ForgedExtrude',
            parameters: { width: 40, height: 40, depth: 10 }
          }
        ],
        evidence: []
      };

      const res = DocumentEvaluator.evaluate(forgedReactDoc as unknown as EngineeringDocument);
      expect(res.success).toBe(false);
      expect(res.evaluatedShape).toBeUndefined();
      expect(forgedReactDoc.evidence.length).toBe(0);
    });

    it('rejects React/UI state smuggled inside doc.features', () => {
      const docWithUiFeature = {
        documentId: 'DOC-SMUGGLED-UI-FEAT',
        revision: 1,
        units: { ...DEFAULT_UNIT_SYSTEM_MM },
        sketches: [],
        features: [{ selectedTool: 'EXTRUDE', isHovered: true, type: 'EXTRUDE' }],
        evidence: []
      };
      const res = DocumentEvaluator.evaluate(docWithUiFeature as unknown as EngineeringDocument);
      expect(res.success).toBe(false);
      expect(res.diagnostics.some(d => d.includes('CANONICAL_AUTHORITY_VIOLATION'))).toBe(true);
    });
  });

  describe('2. Raw WebGL BufferGeometry Masquerading as Parametric History', () => {
    it('rejects raw Three.js BufferGeometry and raw vertex/normal buffers', () => {
      const bufGeom = {
        isBufferGeometry: true,
        attributes: { position: { array: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), itemSize: 3 } }
      };
      const res1 = DocumentEvaluator.evaluate(bufGeom as unknown as EngineeringDocument);
      expect(res1.success).toBe(false);
      expect(res1.evaluatedShape).toBeUndefined();
      expect(res1.diagnostics.some(d => d.includes('CANONICAL_AUTHORITY_VIOLATION'))).toBe(true);

      const forgedBufGeom = {
        documentId: 'DOC-FORGED-WEBGL',
        revision: 1,
        isBufferGeometry: true,
        attributes: { position: [0, 0, 0, 1, 1, 1] },
        features: [],
        sketches: [],
        evidence: []
      };
      const res2 = DocumentEvaluator.evaluate(forgedBufGeom as unknown as EngineeringDocument);
      expect(res2.success).toBe(false);
      expect(forgedBufGeom.evidence.length).toBe(0);
    });

    it('rejects Three.js BufferGeometry placed in derived.mesh or persisted bundle', () => {
      const docWithThreeDerived = buildValidParametricDoc('DOC-THREE-DERIVED');
      docWithThreeDerived.derived = {
        mesh: {
          isBufferGeometry: true,
          attributes: { position: [0, 0, 0] }
        } as unknown as EngineeringDocument['derived']['mesh']
      };
      const res = DocumentEvaluator.evaluate(docWithThreeDerived);
      expect(res.success).toBe(false);
      expect(res.diagnostics.some(d => d.includes('CANONICAL_AUTHORITY_VIOLATION'))).toBe(true);

      expect(() =>
        MultiDocumentPersistence.deserializeBundle({
          schemaVersion: '1.0.0',
          rootDocumentId: 'DOC-FORGED-MESH-BUNDLE',
          documents: [
            {
              documentId: 'DOC-FORGED-MESH-BUNDLE',
              revision: 1,
              units: { ...DEFAULT_UNIT_SYSTEM_MM },
              sketches: [],
              constraints: [],
              features: [],
              parameters: [],
              isBufferGeometry: true,
              attributes: { position: [0, 0, 0] }
            } as any
          ]
        })
      ).toThrow();
    });
  });

  describe('3. Viewport-Derived Payloads with Forged Canonical Identifiers', () => {
    it('rejects viewport mesh snapshots with forged documentId, revision, and dummy parameters', () => {
      const forgedViewportPayload = {
        documentId: 'DOC-FORGED-VIEWPORT-01',
        revision: 3,
        units: { ...DEFAULT_UNIT_SYSTEM_MM },
        parameters: [{ id: 'p1', name: 'width', expression: '50', value: 50 }],
        sketches: [],
        features: [],
        derived: {
          mesh: {
            vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0],
            indices: [0, 1, 2]
          }
        },
        evidence: []
      };

      const res = DocumentEvaluator.evaluate(forgedViewportPayload as unknown as EngineeringDocument);
      expect(res.success).toBe(false);
      expect(res.evaluatedShape).toBeUndefined();
      expect(forgedViewportPayload.evidence.length).toBe(0);
      expect(res.diagnostics.some(d => d.includes('CANONICAL_AUTHORITY_VIOLATION'))).toBe(true);
    });

    it('rejects viewport redraw events even with forged documentId and revision', () => {
      const redrawPayload = {
        action: 'VIEWPORT_REDRAW',
        canvasDirty: false,
        cameraUpdated: true,
        documentId: 'DOC-REDRAW-FORGED',
        revision: 9,
        features: [],
        sketches: []
      };
      const res = DocumentEvaluator.evaluate(redrawPayload as unknown as EngineeringDocument);
      expect(res.success).toBe(false);
      expect(res.diagnostics.some(d => d.includes('CANONICAL_AUTHORITY_VIOLATION'))).toBe(true);
    });
  });

  describe('4. Invalid or Incomplete Feature History', () => {
    it('rejects incomplete, metadata-only, or negatively dimensioned features in DocumentEvaluator', () => {
      type IncompleteFeaturePayload = Omit<CADFeature, 'type'> & { type?: string };
      type IncompleteDocumentPayload = Omit<EngineeringDocument, 'features'> & {
        features: IncompleteFeaturePayload[];
      };

      const incompleteDoc: IncompleteDocumentPayload = {
        documentId: 'DOC-INCOMPLETE-01',
        revision: 1,
        units: { ...DEFAULT_UNIT_SYSTEM_MM },
        sketches: [],
        constraints: [],
        features: [{ id: 'F_HOLLOW', name: 'HollowFeature' }],
        parameters: [],
        topologyMap: { documentId: 'DOC-INCOMPLETE-01', version: 1, entries: {}, faceMap: {}, edgeMap: {}, vertexMap: {} },
        derived: {},
        evidence: []
      };

      const res1 = DocumentEvaluator.evaluate(incompleteDoc as unknown as EngineeringDocument);
      expect(res1.success).toBe(false);
      expect(res1.document.evidence.length).toBe(1);
      expect(res1.document.evidence[0].verdict).toBe('INVALID');

      const metaOnlyDoc: EngineeringDocument = {
        documentId: 'DOC-METAONLY-01',
        revision: 1,
        units: { ...DEFAULT_UNIT_SYSTEM_MM },
        sketches: [],
        constraints: [],
        parameters: [],
        topologyMap: { documentId: 'DOC-METAONLY-01', version: 1, entries: {}, faceMap: {}, edgeMap: {}, vertexMap: {} },
        derived: {},
        evidence: [],
        features: [{ id: 'F_META', type: 'EXTRUDE', isMetadataOnly: true, parameters: { width: 10, height: 10, depth: 10 } }]
      };
      const res2 = DocumentEvaluator.evaluate(metaOnlyDoc);
      expect(res2.success).toBe(false);
      expect(res2.document.evidence[0].verdict).toBe('INVALID');
    });

    it('rejects FeatureNode with mismatched documentId in FeatureHistory and DocumentEvaluator', () => {
      const history = new FeatureHistory('DOC-OWNER-A');
      const foreignNode = new FeatureNode({
        id: 'FEAT_FOREIGN',
        documentId: 'DOC-OWNER-B',
        type: 'EXTRUDE',
        name: 'ForeignExtrude',
        definition: {
          type: 'EXTRUDE',
          name: 'ForeignExtrude',
          parameters: { width: 20, height: 20, depth: 10 },
          inputReferences: [],
          dependencyIds: []
        },
        sequence: 1
      });

      expect(() => history.addNode(foreignNode)).toThrow(/provenance mismatch/i);

      const docWithForeignNode = DocumentEvaluator.createDocument({
        documentId: 'DOC-OWNER-A',
        features: [foreignNode]
      });
      const evalRes = DocumentEvaluator.evaluate(docWithForeignNode);
      expect(evalRes.success).toBe(false);
      expect(evalRes.diagnostics.some(d => d.includes('CANONICAL_PROVENANCE_ERROR'))).toBe(true);
    });
  });

  describe('5. Missing or Corrupted Provenance', () => {
    it('rejects empty documentHash, mismatched evidence documentId, or empty evidence canonicalHash', () => {
      const docCorruptHash = buildValidParametricDoc('DOC-CORRUPT-HASH');
      (docCorruptHash as EngineeringDocument & { documentHash?: string }).documentHash = '   ';
      const resHash = DocumentEvaluator.evaluate(docCorruptHash);
      expect(resHash.success).toBe(false);
      expect(resHash.diagnostics.some(d => d.includes('CANONICAL_PROVENANCE_ERROR'))).toBe(true);

      const docForeignEvidence = buildValidParametricDoc('DOC-FOREIGN-EVID');
      docForeignEvidence.evidence = [
        {
          evidenceId: 'EVID-X',
          stage: 'GEOMETRY',
          documentId: 'OTHER-DOC-ID',
          canonicalHash: 'abc123',
          timestamp: new Date().toISOString(),
          payload: {},
          verdict: 'VALID'
        }
      ];
      const resEv = DocumentEvaluator.evaluate(docForeignEvidence);
      expect(resEv.success).toBe(false);
      expect(resEv.diagnostics.some(d => d.includes('CANONICAL_PROVENANCE_ERROR'))).toBe(true);

      const docEmptyEvHash = buildValidParametricDoc('DOC-EMPTY-EVHASH');
      docEmptyEvHash.evidence = [
        {
          evidenceId: 'EVID-Y',
          stage: 'GEOMETRY',
          documentId: 'DOC-EMPTY-EVHASH',
          canonicalHash: '',
          timestamp: new Date().toISOString(),
          payload: {},
          verdict: 'VALID'
        }
      ];
      const resEvHash = DocumentEvaluator.evaluate(docEmptyEvHash);
      expect(resEvHash.success).toBe(false);
      expect(resEvHash.diagnostics.some(d => d.includes('CANONICAL_PROVENANCE_ERROR'))).toBe(true);
    });

    it('rejects tampered FeatureNode.definitionHash in FeatureHistoryValidator and RegenerationProofVerifier', () => {
      const history = new FeatureHistory('DOC-PROV-HASH');
      const featA = history.addFeature('SKETCH', 'SK_A', {
        type: 'SKETCH',
        name: 'SK_A',
        parameters: { width: 50, height: 30 },
        inputReferences: [],
        dependencyIds: []
      });
      const featB = history.addFeature(
        'EXTRUDE',
        'EXT_B',
        {
          type: 'EXTRUDE',
          name: 'EXT_B',
          parameters: { width: 50, height: 30, depth: 20 },
          inputReferences: [{ targetFeatureId: featA.id, entityId: 'P', type: 'SKETCH' }],
          dependencyIds: [featA.id]
        },
        [featA.id]
      );
      history.regenerate({ forceAll: true });
      const historyBefore = history.clone();

      // Bypass updateFeatureDefinition and tamper definitionHash directly
      featA.definitionHash = 'FORGED_DEAD_BEEF_HASH';
      const val = history.validate();
      expect(val.isValid).toBe(false);
      expect(val.errors.some(e => e.includes('definitionHash provenance mismatch'))).toBe(true);

      const regen = history.regenerate();
      expect(regen.success).toBe(false);

      // Even if a fake regeneration result claims success, verifier must fail on provenance mismatch
      const verif = RegenerationProofVerifier.verifyRegeneration(featA.id, historyBefore, history, {
        success: true,
        finalGeometry: featB.outputGeometry,
        executedFeatureIds: [featA.id, featB.id],
        skippedFeatureIds: [],
        failedFeatureIds: [],
        diagnostics: [],
        totalFeatures: 2
      });
      expect(verif.passed).toBe(false);
      expect(verif.differences.some(d => d.category === 'PROVENANCE' || d.category === 'HISTORY_INTEGRITY')).toBe(true);
    });
  });

  describe('6. Dependency Inconsistency', () => {
    it('rejects VALID child with STALE parent, VALID node without geometry, and cyclic graphs', () => {
      const history = new FeatureHistory('DOC-DEP-INCONSISTENT');
      const featA = history.addFeature('SKETCH', 'SK_1', {
        type: 'SKETCH',
        name: 'SK_1',
        parameters: { width: 40, height: 40 },
        inputReferences: [],
        dependencyIds: []
      });
      const featB = history.addFeature(
        'EXTRUDE',
        'EXT_1',
        {
          type: 'EXTRUDE',
          name: 'EXT_1',
          parameters: { width: 40, height: 40, depth: 20 },
          inputReferences: [{ targetFeatureId: featA.id, entityId: 'P', type: 'SKETCH' }],
          dependencyIds: [featA.id]
        },
        [featA.id]
      );
      expect(history.regenerate({ forceAll: true }).success).toBe(true);

      // Corrupt state: parent STALE while child claims VALID
      featA.state = 'STALE';
      featB.state = 'VALID';
      const val = history.validate();
      expect(val.isValid).toBe(false);
      expect(val.errors.some(e => e.includes('Dependency state inconsistency'))).toBe(true);

      // Incremental regeneration rejects inconsistent state rather than trusting VALID child
      const incRegen = history.regenerate({ forceAll: false });
      expect(incRegen.success).toBe(false);

      // Corrupt state: VALID without outputGeometry
      featA.state = 'VALID';
      featA.outputGeometry = undefined;
      expect(history.validate().isValid).toBe(false);

      // Cyclic dependency
      const cycHistory = new FeatureHistory('DOC-CYCLE');
      const c1 = new FeatureNode({
        id: 'C1',
        documentId: 'DOC-CYCLE',
        type: 'EXTRUDE',
        name: 'C1',
        definition: { type: 'EXTRUDE', name: 'C1', parameters: { width: 10, height: 10, depth: 10 }, inputReferences: [], dependencyIds: ['C2'] },
        sequence: 1,
        dependencyIds: ['C2']
      });
      const c2 = new FeatureNode({
        id: 'C2',
        documentId: 'DOC-CYCLE',
        type: 'EXTRUDE',
        name: 'C2',
        definition: { type: 'EXTRUDE', name: 'C2', parameters: { width: 10, height: 10, depth: 10 }, inputReferences: [], dependencyIds: ['C1'] },
        sequence: 2,
        dependencyIds: ['C1']
      });
      cycHistory.addNode(c1);
      cycHistory.addNode(c2);
      expect(cycHistory.validate().isValid).toBe(false);
      expect(FeatureRegenerator.regenerate('DOC-CYCLE', [c1, c2], cycHistory.getGraph()).success).toBe(false);
    });
  });

  describe('7. Invalid Regeneration Lineage', () => {
    it('rejects topologyMap.documentId mismatch at DocumentEvaluator boundary', () => {
      const doc = buildValidParametricDoc('DOC-LINEAGE-REAL');
      if (!doc.topologyMap) throw new Error('Expected doc.topologyMap to be initialized');
      doc.topologyMap.documentId = 'DOC-SPOOFED-OTHER';
      const res = DocumentEvaluator.evaluate(doc);
      expect(res.success).toBe(false);
      expect(res.diagnostics.some(d => d.includes('CANONICAL_LINEAGE_CORRUPTION'))).toBe(true);
    });

    it('rejects cross-document history comparison and forged/missing outputReferences lineage in Verifier', () => {
      const historyBefore = new FeatureHistory('DOC-ORIG-1');
      const featA = historyBefore.addFeature('SKETCH', 'SK', {
        type: 'SKETCH',
        name: 'SK',
        parameters: { width: 40, height: 30 },
        inputReferences: [],
        dependencyIds: []
      });
      const featB = historyBefore.addFeature(
        'EXTRUDE',
        'EXT',
        {
          type: 'EXTRUDE',
          name: 'EXT',
          parameters: { width: 40, height: 30, depth: 20 },
          inputReferences: [{ targetFeatureId: featA.id, entityId: 'P', type: 'SKETCH' }],
          dependencyIds: [featA.id]
        },
        [featA.id]
      );
      historyBefore.regenerate({ forceAll: true });

      const historyCrossDoc = new FeatureHistory('DOC-OTHER-2');
      const crossVerif = RegenerationProofVerifier.verifyRegeneration(
        featA.id,
        historyBefore,
        historyCrossDoc,
        {
          success: true,
          executedFeatureIds: [],
          skippedFeatureIds: [],
          failedFeatureIds: [],
          diagnostics: [],
          totalFeatures: 0
        }
      );
      expect(crossVerif.passed).toBe(false);
      expect(crossVerif.differences.some(d => d.category === 'PROVENANCE')).toBe(true);

      // Strip outputReferences lineage from solid feature after valid regeneration
      const historyAfter = historyBefore.clone();
      historyAfter.updateFeatureDefinition(featA.id, {
        type: 'SKETCH',
        name: 'SK',
        parameters: { width: 70, height: 45 },
        inputReferences: [],
        dependencyIds: []
      });
      const r2 = historyAfter.regenerate();
      expect(r2.success).toBe(true);

      const extAfter = historyAfter.getFeature(featB.id)!;
      extAfter.outputReferences = [];
      const strippedLineageVerif = RegenerationProofVerifier.verifyRegeneration(
        featA.id,
        historyBefore,
        historyAfter,
        r2
      );
      expect(strippedLineageVerif.passed).toBe(false);
      expect(strippedLineageVerif.lineageMaintained).toBe(false);
      expect(strippedLineageVerif.differences.some(d => d.category === 'LINEAGE')).toBe(true);
    });
  });

  describe('8. Legitimate Canonical Regeneration Regression', () => {
    it('evaluates canonical EngineeringDocument and persists/rehydrates cleanly', () => {
      const doc = buildValidParametricDoc('DOC-LEGIT-001');
      const eval1 = DocumentEvaluator.evaluate(doc, { generateMesh: true });
      expect(eval1.success).toBe(true);
      expect(eval1.evaluatedShape).toBeDefined();
      expect(eval1.derivedArtifacts?.bRepHash).toBeDefined();
      expect(eval1.derivedArtifacts?.mesh?.vertices?.length).toBeGreaterThan(0);
      expect(eval1.document.topologyMap).toBeDefined();
      if (!eval1.document.topologyMap) throw new Error('Expected eval1.document.topologyMap to be defined');
      expect(eval1.document.topologyMap.documentId).toBe('DOC-LEGIT-001');
      expect(eval1.document.evidence[0].verdict).toBe('VALID');

      const bundle = MultiDocumentPersistence.serialize(eval1.document);
      const { evaluationResult: eval2 } = MultiDocumentPersistence.rehydrateAndEvaluate(bundle, {
        generateMesh: true
      });
      expect(eval2.success).toBe(true);
      expect(eval2.derivedArtifacts?.bRepHash).toBe(eval1.derivedArtifacts?.bRepHash);
    });

    it('verifies full 4-tier Sketch -> Extrude -> Fillet -> Hole regeneration with consistent lineage ownership', () => {
      const history = new FeatureHistory('DOC-LEGIT-4TIER');
      const sk = history.addFeature('SKETCH', 'SK', {
        type: 'SKETCH',
        name: 'SK',
        parameters: { width: 80, height: 60 },
        inputReferences: [],
        dependencyIds: []
      });
      const ext = history.addFeature(
        'EXTRUDE',
        'EXT',
        {
          type: 'EXTRUDE',
          name: 'EXT',
          parameters: { width: 80, height: 60, depth: 35 },
          inputReferences: [{ targetFeatureId: sk.id, entityId: 'PROF', type: 'SKETCH' }],
          dependencyIds: [sk.id]
        },
        [sk.id]
      );
      const fil = history.addFeature(
        'FILLET',
        'FIL',
        {
          type: 'FILLET',
          name: 'FIL',
          parameters: { radius: 4, edges: ['TOP'] },
          inputReferences: [{ targetFeatureId: ext.id, entityId: 'EDGES', type: 'EDGE' }],
          dependencyIds: [ext.id]
        },
        [ext.id]
      );
      const hole = history.addFeature(
        'HOLE',
        'HOL',
        {
          type: 'HOLE',
          name: 'HOL',
          parameters: { diameter: 12, depth: 20, center: { x: 40, y: 30 } },
          inputReferences: [{ targetFeatureId: fil.id, entityId: 'FACE_TOP', type: 'FACE' }],
          dependencyIds: [fil.id]
        },
        [fil.id]
      );

      expect(history.regenerate({ forceAll: true }).success).toBe(true);
      const before = history.clone();

      history.updateFeatureDefinition(sk.id, {
        type: 'SKETCH',
        name: 'SK',
        parameters: { width: 120, height: 90 },
        inputReferences: [],
        dependencyIds: []
      });
      const r2 = history.regenerate();
      expect(r2.success).toBe(true);
      expect(r2.executedFeatureIds).toEqual([sk.id, ext.id, fil.id, hole.id]);

      const verif = RegenerationProofVerifier.verifyRegeneration(sk.id, before, history, r2);
      expect(verif.passed).toBe(true);
      expect(verif.score).toBe(100);
      expect(verif.differences).toEqual([]);
      expect(verif.lineageMaintained).toBe(true);
      expect(verif.topologyValid).toBe(true);
    });
  });

  describe('9. SECP-P4F-F-R3.3 — Mutation Provenance & Stale Geometry Isolation', () => {
    it('1. Parametric mutation through canonical DocumentEvaluator API updates definitionHash, revision, and regenerates new geometry', () => {
      const doc = DocumentEvaluator.createDocument({ documentId: 'DOC-MUT-CANON-01' });
      const springFeat = new FeatureNode({
        id: 'FEAT_SPRING_CANON',
        documentId: 'DOC-MUT-CANON-01',
        type: 'SPRING',
        name: 'CanonicalSpring',
        sequence: 1,
        definition: {
          type: 'SPRING',
          name: 'CanonicalSpring',
          parameters: {
            springType: 'COMPRESSION',
            wireDiameterMm: 2.0,
            meanDiameterMm: 20.0,
            activeCoilsCount: 6,
            freeLengthMm: 50.0,
            helixDirection: 'RIGHT_HAND'
          },
          inputReferences: []
        }
      });
      doc.features = [springFeat];

      const eval1 = DocumentEvaluator.evaluate(doc);
      expect(eval1.success).toBe(true);
      const hash1 = springFeat.outputProvenance?.geometryHash;
      const evHash1 = eval1.document.evidence[0]?.canonicalHash;
      const sig1 = springFeat.outputGeometry?.signature;
      const defHash1 = springFeat.definitionHash;
      expect(hash1).toBeDefined();
      expect(evHash1).toBeDefined();

      const mutation = DocumentEvaluator.updateFeatureParameters(doc, 'FEAT_SPRING_CANON', {
        wireDiameterMm: 3.0,
        meanDiameterMm: 28.0,
        activeCoilsCount: 8,
        freeLengthMm: 72.0
      });

      expect(mutation.revisionBefore).toBe(1);
      expect(mutation.revisionAfter).toBe(2);
      expect(mutation.definitionHashAfter).not.toBe(defHash1);
      expect(springFeat.state).toBe('STALE');
      expect(springFeat.getCurrentValidOutput()).toBeUndefined();

      const eval2 = DocumentEvaluator.evaluate(doc);
      expect(eval2.success).toBe(true);
      expect(doc.derived.outputStatus).toBe('VALID');
      expect(springFeat.outputProvenance?.geometryHash).toBeDefined();
      expect(springFeat.outputProvenance?.geometryHash).not.toBe(hash1);
      expect(eval2.document.evidence[1]?.canonicalHash).not.toBe(evHash1);
      expect(springFeat.outputGeometry?.signature).not.toBe(sig1);
      expect(springFeat.outputGeometry?.signature).toContain('Wire(3.000)');
    });

    it('2 & 3. Direct mutation bypassing canonical API and definitionHash mismatch prevent execution and isolate prior geometry', () => {
      const doc = DocumentEvaluator.createDocument({ documentId: 'DOC-BYPASS-REJECT-01' });
      const springFeat = new FeatureNode({
        id: 'FEAT_SPRING_BYPASS',
        documentId: 'DOC-BYPASS-REJECT-01',
        type: 'SPRING',
        name: 'BypassSpring',
        sequence: 1,
        definition: {
          type: 'SPRING',
          name: 'BypassSpring',
          parameters: {
            springType: 'COMPRESSION',
            wireDiameterMm: 2.0,
            meanDiameterMm: 20.0,
            activeCoilsCount: 5,
            freeLengthMm: 50.0
          },
          inputReferences: []
        }
      });
      doc.features = [springFeat];

      const eval1 = DocumentEvaluator.evaluate(doc);
      expect(eval1.success).toBe(true);
      const rev1Hash = springFeat.outputProvenance?.geometryHash;
      const rev1Sig = springFeat.outputGeometry?.signature;
      expect(rev1Hash).toBeDefined();
      expect(rev1Sig).toContain('Wire(2.000)');

      // Direct property mutation bypassing updateDefinition
      springFeat.definition.parameters = {
        ...springFeat.definition.parameters,
        wireDiameterMm: 4.0,
        meanDiameterMm: 35.0
      };
      springFeat.parameters = springFeat.definition.parameters;
      springFeat.state = 'STALE';

      const evalBypass = DocumentEvaluator.evaluate(doc);
      expect(evalBypass.success).toBe(false);
      expect(evalBypass.evaluatedShape).toBeUndefined();
      expect(evalBypass.evaluatedSolid).toBeUndefined();
      expect(evalBypass.derivedArtifacts?.bRepHash).toBeUndefined();
      expect(doc.evaluatedShape).toBeUndefined();
      expect(doc.derived.bRepHash).toBeUndefined();
      expect(doc.derived.outputStatus).toBe('INVALIDATED');
      expect(springFeat.outputGeometry).toBeUndefined();
      expect(springFeat.getCurrentValidOutput()).toBeUndefined();
      expect(springFeat.state).toBe('FAILED');
      expect(evalBypass.diagnostics.some(d => d.includes('definitionHash provenance mismatch'))).toBe(true);

      // Direct FeatureHistory.regenerate with definitionHash mismatch also prevents execution
      const history = new FeatureHistory('DOC-HASH-MISMATCH-EXEC');
      const sk = history.addFeature('SKETCH', 'SK', {
        type: 'SKETCH',
        name: 'SK',
        parameters: { width: 40, height: 30 },
        inputReferences: [],
        dependencyIds: []
      });
      expect(history.regenerate({ forceAll: true }).success).toBe(true);
      sk.definitionHash = 'TAMPERED_HASH';
      const failedRegen = history.regenerate();
      expect(failedRegen.success).toBe(false);
      expect(failedRegen.executedFeatureIds).toEqual([]);
      expect(failedRegen.finalGeometry).toBeUndefined();
      expect(sk.outputGeometry).toBeUndefined();
      expect(sk.historicalOutput?.outputGeometry).toBeDefined();
    });

    it('4 & 5. Failed regeneration after prior success isolates stale geometry while preserving historical evidence/traceability', () => {
      // Full B-Rep Solid + Derived Cache (Mesh, FEA, CFD, CAM) failure isolation
      const doc = DocumentEvaluator.createDocument({ documentId: 'DOC-FAIL-ISOLATE-01' });
      const skNode = new FeatureNode({
        id: 'FEAT_SKETCH_FAIL_ISO',
        documentId: 'DOC-FAIL-ISOLATE-01',
        type: 'SKETCH',
        name: 'BaseSketch',
        sequence: 1,
        definition: {
          type: 'SKETCH',
          name: 'BaseSketch',
          parameters: { width: 60, height: 40 },
          inputReferences: [],
          dependencyIds: []
        }
      });
      const extNode = new FeatureNode({
        id: 'FEAT_EXTRUDE_FAIL_ISO',
        documentId: 'DOC-FAIL-ISOLATE-01',
        type: 'EXTRUDE',
        name: 'BaseExtrude',
        sequence: 2,
        dependencyIds: [skNode.id],
        definition: {
          type: 'EXTRUDE',
          name: 'BaseExtrude',
          parameters: { width: 60, height: 40, depth: 25 },
          inputReferences: [{ targetFeatureId: skNode.id, entityId: 'PROFILE', type: 'SKETCH' }],
          dependencyIds: [skNode.id]
        }
      });
      doc.features = [skNode, extNode];

      const eval1 = DocumentEvaluator.evaluate(doc, {
        generateMesh: true,
        generateFEA: true,
        generateCFD: true,
        generateCAM: true
      });
      expect(eval1.success).toBe(true);
      const rev1BRepHash = eval1.derivedArtifacts?.bRepHash;
      const rev1SolidId = extNode.outputGeometry?.id;
      expect(rev1BRepHash).toBeDefined();
      expect(doc.derived.mesh).toBeDefined();
      expect(doc.derived.fea).toBeDefined();
      expect(doc.derived.cfd).toBeDefined();
      expect(doc.derived.cam).toBeDefined();

      // Mutate canonically with physically invalid negative extrusion depth
      DocumentEvaluator.updateFeatureParameters(doc, extNode.id, { depth: -20 });

      const evalFail = DocumentEvaluator.evaluate(doc, { generateMesh: true });
      expect(evalFail.success).toBe(false);
      expect(evalFail.evaluatedShape).toBeUndefined();
      expect(evalFail.evaluatedSolid).toBeUndefined();
      expect(evalFail.derivedArtifacts?.bRepHash).toBeUndefined();
      expect(evalFail.derivedArtifacts?.mesh).toBeUndefined();

      // Current geometry and derived caches must NOT remain accessible as current
      expect(doc.evaluatedShape).toBeUndefined();
      expect(doc.derived.bRepHash).toBeUndefined();
      expect(doc.derived.mesh).toBeUndefined();
      expect(doc.derived.fea).toBeUndefined();
      expect(doc.derived.cfd).toBeUndefined();
      expect(doc.derived.cam).toBeUndefined();
      expect(doc.derived.outputStatus).toBe('INVALIDATED');
      expect(extNode.outputGeometry).toBeUndefined();
      expect(extNode.getCurrentValidOutput()).toBeUndefined();

      // Historical evidence and traceability remain intact and explicitly distinguishable
      expect(doc.evidence.length).toBe(2);
      expect(doc.evidence[0].verdict).toBe('VALID');
      expect(doc.evidence[0].geometryHash).toBe(rev1BRepHash);
      expect(doc.evidence[1].verdict).toBe('INVALID');
      expect(doc.evidence[1].geometryHash).toBeUndefined();

      expect(extNode.historicalOutputs.length).toBeGreaterThan(0);
      expect(extNode.historicalOutput?.outputGeometry?.id).toBe(rev1SolidId);
      expect(extNode.historicalOutput?.status).toBe('SUPERSEDED');
      expect(Array.isArray(doc.derived.historicalOutputs)).toBe(true);
      expect(doc.derived.historicalOutputs[0].bRepHash).toBe(rev1BRepHash);

      // Spring failure isolation as well (solid height violation after prior valid sweep)
      const springDoc = DocumentEvaluator.createDocument({ documentId: 'DOC-FAIL-SPRING-01' });
      const springFeat = new FeatureNode({
        id: 'FEAT_SPRING_FAIL',
        documentId: 'DOC-FAIL-SPRING-01',
        type: 'SPRING',
        name: 'FailingSpring',
        sequence: 1,
        definition: {
          type: 'SPRING',
          name: 'FailingSpring',
          parameters: {
            springType: 'COMPRESSION',
            wireDiameterMm: 2.0,
            meanDiameterMm: 20.0,
            activeCoilsCount: 6,
            freeLengthMm: 60.0
          },
          inputReferences: []
        }
      });
      springDoc.features = [springFeat];
      expect(DocumentEvaluator.evaluate(springDoc).success).toBe(true);
      const rev1SpringSig = springFeat.outputGeometry?.signature;
      expect(rev1SpringSig).toContain('Wire(2.000)');

      DocumentEvaluator.updateFeatureParameters(springDoc, springFeat.id, {
        wireDiameterMm: 10.0,
        meanDiameterMm: 30.0,
        activeCoilsCount: 10,
        freeLengthMm: 40.0
      });
      const springFail = DocumentEvaluator.evaluate(springDoc);
      expect(springFail.success).toBe(false);
      expect(springFeat.outputGeometry).toBeUndefined();
      expect(springFeat.getCurrentValidOutput()).toBeUndefined();
      expect(springFeat.historicalOutput?.outputGeometry?.signature).toBe(rev1SpringSig);
      expect(springDoc.derived.outputStatus).toBe('INVALIDATED');
    });

    it('6. Downstream consumer guards reject stale or invalidated geometry', () => {
      const history = new FeatureHistory('DOC-CONSUMER-GUARD-01');
      const sk = history.addFeature('SKETCH', 'SK', {
        type: 'SKETCH',
        name: 'SK',
        parameters: { width: 50, height: 30 },
        inputReferences: [],
        dependencyIds: []
      });
      const ext = history.addFeature(
        'EXTRUDE',
        'EXT',
        {
          type: 'EXTRUDE',
          name: 'EXT',
          parameters: { width: 50, height: 30, depth: 20 },
          inputReferences: [{ targetFeatureId: sk.id, entityId: 'P', type: 'SKETCH' }],
          dependencyIds: [sk.id]
        },
        [sk.id]
      );
      expect(history.regenerate({ forceAll: true }).success).toBe(true);
      expect(history.getFeatureCurrentOutput(ext.id)).toBeDefined();

      // Mutate upstream -> child becomes STALE and rejected by consumer guard
      history.updateFeatureDefinition(sk.id, {
        type: 'SKETCH',
        name: 'SK',
        parameters: { width: 90, height: 40 },
        inputReferences: [],
        dependencyIds: []
      });
      expect(() => history.getFeatureCurrentOutput(ext.id)).toThrow(/STALE_OR_INVALID_GEOMETRY/);

      // DocumentEvaluator consumer guard and PLM integrity verifier reject invalidated document
      const doc = buildValidParametricDoc('DOC-CONSUMER-GUARD-02');
      const okEval = DocumentEvaluator.evaluate(doc);
      expect(okEval.success).toBe(true);
      expect(DocumentEvaluator.requireValidEvaluatedShape(doc)).toBeDefined();

      DocumentEvaluator.updateFeatureParameters(doc, 'EXT_BASE', { depth: -25 });
      const failEval = DocumentEvaluator.evaluate(doc);
      expect(failEval.success).toBe(false);
      expect(() => DocumentEvaluator.requireValidEvaluatedShape(doc)).toThrow(/STALE_OR_INVALID_GEOMETRY/);

      const plmArt = CanonicalPLMProjectionAdapter.projectFromDocument(doc, failEval);
      expect(plmArt.status).toBe('FAILED');
      const integrity = CanonicalPLMProjectionAdapter.verifyArtifactIntegrity(plmArt.artifactId, plmArt.revision, doc);
      expect(integrity.valid).toBe(false);
    });

    it('7 & 8. Valid regeneration replaces previous output and binds revision and hash provenance cleanly', () => {
      const doc = buildValidParametricDoc('DOC-PROVENANCE-REPLACE-01');
      const eval1 = DocumentEvaluator.evaluate(doc);
      expect(eval1.success).toBe(true);
      const hash1 = eval1.derivedArtifacts?.bRepHash;
      expect(hash1).toBeDefined();
      expect(DocumentEvaluator.requireValidEvaluatedShape(doc, 1)).toBeDefined();

      // Mutate via canonical API and regenerate rev 2
      DocumentEvaluator.updateFeatureParameters(doc, 'EXT_BASE', { width: 120, height: 75, depth: 45 });
      const eval2 = DocumentEvaluator.evaluate(doc);
      expect(eval2.success).toBe(true);
      const hash2 = eval2.derivedArtifacts?.bRepHash;

      expect(hash2).toBeDefined();
      expect(hash2).not.toBe(hash1);
      expect(doc.revision).toBe(2);
      expect(doc.derived.evaluatedRevision).toBe(2);
      expect(doc.derived.outputStatus).toBe('VALID');
      expect(doc.topologyMap?.version).toBe(2);

      const latestEvidence = doc.evidence[doc.evidence.length - 1];
      expect(latestEvidence.verdict).toBe('VALID');
      expect(latestEvidence.revision).toBe(2);
      expect(latestEvidence.geometryHash).toBe(hash2);

      expect(doc.derived.artifactBinding).toBeDefined();
      const bindingCheck = CanonicalDerivedArtifactBinding.verifyBinding(
        doc.derived.artifactBinding,
        '2',
        hash2
      );
      expect(bindingCheck.isValid).toBe(true);
      expect(DocumentEvaluator.requireValidEvaluatedShape(doc, 2)).toBeDefined();

      // Previous output archived as SUPERSEDED
      expect(doc.derived.historicalOutputs.some((h: any) => h.bRepHash === hash1 && h.status === 'SUPERSEDED')).toBe(true);
    });

    it('9. Legitimate imported B-Rep geometry with cryptographic attestation remains supported while static signatures and raw viewport meshes are rejected', () => {
      const importedSolid = BoxFactory.createBox('IMP_STEP_BOX_01', 0, 0, 0, 0.06, 0.04, 0.02);
      const sourceContent = 'ISO-10303-21;\nHEADER;\nFILE_SCHEMA((\'AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF\'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;';
      const attestedProv = ImportProvenanceAuthority.attestImport({
        format: 'STEP',
        sourceContent,
        importerId: ImportProvenanceAuthority.DEFAULT_IMPORTER_ID,
        importerVersion: ImportProvenanceAuthority.DEFAULT_IMPORTER_VERSION,
        documentId: 'DOC-IMPORTED-STEP-01',
        revision: 1,
        solid: importedSolid
      });
      const importedDoc: EngineeringDocument & {
        importProvenance: ImportProvenanceRecord;
      } = {
        documentId: 'DOC-IMPORTED-STEP-01',
        revision: 1,
        type: 'PART',
        geometryStatus: 'IMPORTED',
        importProvenance: attestedProv,
        units: { ...DEFAULT_UNIT_SYSTEM_MM },
        sketches: [],
        constraints: [],
        features: [],
        parameters: [],
        evaluatedShape: importedSolid,
        derived: {},
        metadata: {
          source: 'STEP_IMPORT',
          name: 'Imported Bracket',
          sourceContent
        },
        evidence: []
      };

      const evalImported = DocumentEvaluator.evaluate(importedDoc, { generateMesh: true });
      expect(evalImported.success).toBe(true);
      expect(evalImported.evaluatedShape).toBe(importedSolid);
      expect(evalImported.derivedArtifacts?.bRepHash).toBeDefined();
      expect(evalImported.derivedArtifacts?.mesh?.vertices?.length).toBeGreaterThan(0);
      expect(evalImported.document.derived.outputStatus).toBe('IMPORTED_VALID');

      // Static/non-cryptographic signature strings must be REJECTED (WP-A trust boundary)
      const staticSigDoc = {
        ...importedDoc,
        documentId: 'DOC-STATIC-SIG-IMPORT',
        importProvenance: {
          format: 'STEP',
          sourceHash: EngineeringHashChain.computeCanonicalHash({ solidId: importedSolid.id }).canonicalHash,
          verifierSignature: 'STEP_AP214_TRUSTED_IMPORT_V1'
        }
      };
      const evalStaticSig = DocumentEvaluator.evaluate(staticSigDoc as unknown as EngineeringDocument);
      expect(evalStaticSig.success).toBe(false);
      expect(evalStaticSig.diagnostics.some(d => d.includes('IMPORTED_GEOMETRY_WITHOUT_PROVENANCE'))).toBe(true);

      // Forged import marker with only viewport mesh (no valid B-Rep Solid) must STILL fail
      const forgedImportedMesh = {
        documentId: 'DOC-FORGED-IMPORT-MESH',
        revision: 1,
        geometryStatus: 'IMPORTED',
        metadata: { source: 'STEP_IMPORT' },
        features: [],
        sketches: [],
        derived: {
          mesh: { vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] }
        },
        evidence: []
      };
      const evalForged = DocumentEvaluator.evaluate(forgedImportedMesh as unknown as EngineeringDocument);
      expect(evalForged.success).toBe(false);
      expect(evalForged.diagnostics.some(d => d.includes('CANONICAL_AUTHORITY_VIOLATION'))).toBe(true);
    });

    it('10. Multi-feature dependency invalidation and downstream failure isolation remain correct', () => {
      const history = new FeatureHistory('DOC-MULTI-FAIL-ISOLATE');
      const sk = history.addFeature('SKETCH', 'SK', {
        type: 'SKETCH',
        name: 'SK',
        parameters: { width: 60, height: 40 },
        inputReferences: [],
        dependencyIds: []
      });
      const ext = history.addFeature(
        'EXTRUDE',
        'EXT',
        {
          type: 'EXTRUDE',
          name: 'EXT',
          parameters: { width: 60, height: 40, depth: 30 },
          inputReferences: [{ targetFeatureId: sk.id, entityId: 'P', type: 'SKETCH' }],
          dependencyIds: [sk.id]
        },
        [sk.id]
      );
      const hole = history.addFeature(
        'HOLE',
        'HOL',
        {
          type: 'HOLE',
          name: 'HOL',
          parameters: { diameter: 10, depth: 15, center: { x: 30, y: 20 } },
          inputReferences: [{ targetFeatureId: ext.id, entityId: 'F', type: 'FACE' }],
          dependencyIds: [ext.id]
        },
        [ext.id]
      );

      const r1 = history.regenerate({ forceAll: true });
      expect(r1.success).toBe(true);
      expect(ext.getCurrentValidOutput()).toBeDefined();
      expect(hole.getCurrentValidOutput()).toBeDefined();

      // Mutate middle feature (EXTRUDE) with invalid depth -> invalidates both EXTRUDE and HOLE
      history.updateFeatureDefinition(ext.id, {
        type: 'EXTRUDE',
        name: 'EXT',
        parameters: { width: 60, height: 40, depth: -10 },
        inputReferences: [{ targetFeatureId: sk.id, entityId: 'P', type: 'SKETCH' }],
        dependencyIds: [sk.id]
      });

      expect(ext.state).toBe('STALE');
      expect(hole.state).toBe('STALE');
      expect(ext.outputGeometry).toBeUndefined();
      expect(hole.outputGeometry).toBeUndefined();

      const r2 = history.regenerate();
      expect(r2.success).toBe(false);
      expect(r2.finalGeometry).toBeUndefined();
      expect(ext.getCurrentValidOutput()).toBeUndefined();
      expect(hole.getCurrentValidOutput()).toBeUndefined();

      // Recover via valid canonical mutation -> full downstream rebuild succeeds
      history.updateFeatureDefinition(ext.id, {
        type: 'EXTRUDE',
        name: 'EXT',
        parameters: { width: 60, height: 40, depth: 50 },
        inputReferences: [{ targetFeatureId: sk.id, entityId: 'P', type: 'SKETCH' }],
        dependencyIds: [sk.id]
      });
      const r3 = history.regenerate();
      expect(r3.success).toBe(true);
      expect(r3.executedFeatureIds).toEqual([ext.id, hole.id]);
      expect(ext.getCurrentValidOutput()).toBeDefined();
      expect(hole.getCurrentValidOutput()).toBeDefined();
    });
  });

  describe('10.A1 — FeatureNode.updateDefinition dependencyIds & hash sync', () => {
    it('syncs newDef.dependencyIds and recomputes definitionHash while preserving omitted dependencyIds', () => {
      const node = new FeatureNode({
        id: 'EXT_DEP_SYNC',
        documentId: 'DOC-A1-01',
        type: 'EXTRUDE',
        name: 'ExtrudeDepSync',
        sequence: 1,
        dependencyIds: ['SK_1'],
        definition: {
          type: 'EXTRUDE',
          name: 'ExtrudeDepSync',
          parameters: { width: 40, height: 30, depth: 20 },
          inputReferences: [{ targetFeatureId: 'SK_1', entityId: 'PROFILE', type: 'SKETCH' }],
          dependencyIds: ['SK_1']
        }
      });

      const hashBefore = node.definitionHash;
      expect(node.dependencyIds).toEqual(['SK_1']);

      node.updateDefinition({
        type: 'EXTRUDE',
        name: 'ExtrudeDepSync',
        parameters: { width: 40, height: 30, depth: 20 },
        inputReferences: [{ targetFeatureId: 'SK_2', entityId: 'PROFILE', type: 'SKETCH' }],
        dependencyIds: ['SK_2'],
        parentId: 'SK_2'
      }, 1);

      expect(node.dependencyIds).toEqual(['SK_2']);
      expect(node.parentId).toBe('SK_2');
      expect(node.definitionHash).not.toBe(hashBefore);

      const hashWithSk2 = node.definitionHash;
      // Omitting dependencyIds in a subsequent update preserves existing ['SK_2']
      node.updateDefinition({
        type: 'EXTRUDE',
        name: 'ExtrudeDepSync',
        parameters: { width: 40, height: 30, depth: 25 },
        inputReferences: [{ targetFeatureId: 'SK_2', entityId: 'PROFILE', type: 'SKETCH' }]
      }, 2);
      expect(node.dependencyIds).toEqual(['SK_2']);
      expect(node.definitionHash).not.toBe(hashWithSk2);

      // Runtime evaluation through DocumentEvaluator succeeds with updated SK_2 dependency
      const doc = DocumentEvaluator.createDocument({
        documentId: 'DOC-A1-01',
        sketches: [
          { id: 'SK_1', name: 'SK_1', plane: 'XY', closedProfile: true, entities: [] },
          { id: 'SK_2', name: 'SK_2', plane: 'XY', closedProfile: true, entities: [] }
        ],
        features: [node]
      });
      const evalRes = DocumentEvaluator.evaluate(doc);
      expect(evalRes.success).toBe(true);
      expect(node.state).toBe('VALID');
    });
  });

  describe('10.A2 — Forged VALID state without outputProvenance & strict definitionHash check', () => {
    it('rejects VALID/VALID/VALID FeatureNode missing outputProvenance in validator, regenerator, and DocumentEvaluator', () => {
      const fakeSolid = BoxFactory.createBox('FAKE_UNPROVEN_BOX', 0, 0, 0, 0.05, 0.05, 0.05);
      const forgedNode = new FeatureNode({
        id: 'EXT_FORGED_PROV',
        documentId: 'DOC-A2-FORGE',
        type: 'EXTRUDE',
        name: 'ForgedValidNode',
        sequence: 1,
        definition: {
          type: 'EXTRUDE',
          name: 'ForgedValidNode',
          parameters: { width: 50, height: 50, depth: 50 },
          inputReferences: []
        }
      });

      // Forge runtime states directly without FeatureRegenerator producing outputProvenance
      forgedNode.state = 'VALID';
      forgedNode.status = 'VALID';
      forgedNode.regenerationStatus = 'UP_TO_DATE';
      forgedNode.outputGeometry = fakeSolid;
      forgedNode.outputProvenance = undefined;

      const graph = new FeatureDependencyGraph();
      graph.addNode(forgedNode);

      const validation = FeatureHistoryValidator.validateHistory([forgedNode], graph, 'DOC-A2-FORGE');
      expect(validation.isValid).toBe(false);
      expect(validation.errors.some(e => e.includes('outputProvenance'))).toBe(true);

      const regen = FeatureRegenerator.regenerate('DOC-A2-FORGE', [forgedNode], graph);
      expect(regen.success).toBe(false);
      expect(regen.finalGeometry).toBeUndefined();
      expect(regen.failedFeatureIds).toContain('EXT_FORGED_PROV');
      expect(regen.skippedFeatureIds).not.toContain('EXT_FORGED_PROV');
      expect(forgedNode.state).toBe('FAILED');
      expect(forgedNode.outputGeometry).toBeUndefined();

      // Re-forge and pass to DocumentEvaluator.evaluate with a pre-existing forged node
      const forgedNode2 = new FeatureNode({
        id: 'EXT_FORGED_PROV_2',
        documentId: 'DOC-A2-EVAL',
        type: 'EXTRUDE',
        name: 'ForgedValidNode2',
        sequence: 1,
        definition: {
          type: 'EXTRUDE',
          name: 'ForgedValidNode2',
          parameters: { width: 50, height: 50, depth: 50 },
          inputReferences: []
        }
      });
      forgedNode2.state = 'VALID';
      forgedNode2.status = 'VALID';
      forgedNode2.regenerationStatus = 'UP_TO_DATE';
      forgedNode2.outputGeometry = fakeSolid;
      forgedNode2.outputProvenance = undefined;

      const doc = DocumentEvaluator.createDocument({
        documentId: 'DOC-A2-EVAL',
        features: [forgedNode2]
      });
      const evalRes = DocumentEvaluator.evaluate(doc);
      expect(evalRes.success).toBe(false);
      expect(evalRes.evaluatedShape).toBeUndefined();
      expect(forgedNode2.state).toBe('FAILED');
    });

    it('detects direct mutation of shared definition parameters even when caller omits updateDefinition', () => {
      const history = new FeatureHistory('DOC-A2-DEFHASH');
      const feat = history.addFeature('EXTRUDE', 'Box', {
        type: 'EXTRUDE',
        name: 'Box',
        parameters: { width: 30, height: 30, depth: 10 },
        inputReferences: []
      });
      const r1 = history.regenerate({ forceAll: true });
      expect(r1.success).toBe(true);

      // Direct bypass mutation on shared definition parameters
      feat.definition.parameters.depth = 99;

      const val = FeatureHistoryValidator.validateHistory(
        history.getAllFeatures(),
        history.getGraph(),
        'DOC-A2-DEFHASH',
        { allowDirtyStateConsistency: true }
      );
      expect(val.isValid).toBe(false);
      expect(val.errors.some(e => e.includes('definitionHash provenance mismatch'))).toBe(true);

      const r2 = history.regenerate({ forceAll: true });
      expect(r2.success).toBe(false);
      expect(r2.failedFeatureIds).toContain(feat.id);
      expect(feat.state).toBe('FAILED');
      expect(feat.outputGeometry).toBeUndefined();
    });
  });

  describe('10.C1 — Imported geometry trust boundary requires verified importProvenance', () => {
    it('rejects pre-baked B-Rep solid disguised with geometryStatus=IMPORTED without verified importProvenance', () => {
      const forgedSolid = BoxFactory.createBox('FORGED_IMP_SOLID', 0, 0, 0, 0.05, 0.05, 0.05);

      // Missing importProvenance completely
      const noProvDoc: EngineeringDocument = {
        documentId: 'DOC-C1-NO-PROV',
        revision: 1,
        type: 'PART',
        geometryStatus: 'IMPORTED',
        units: { ...DEFAULT_UNIT_SYSTEM_MM },
        sketches: [],
        constraints: [],
        features: [],
        parameters: [],
        evaluatedShape: forgedSolid,
        derived: {},
        metadata: { source: 'STEP_IMPORT' },
        evidence: []
      };
      const rNoProv = DocumentEvaluator.evaluate(noProvDoc);
      expect(rNoProv.success).toBe(false);
      expect(rNoProv.evaluatedShape).toBeUndefined();
      expect(rNoProv.diagnostics.some(d => d.includes('IMPORTED_GEOMETRY_WITHOUT_PROVENANCE'))).toBe(true);

      // Malformed / weak importProvenance fields
      const badProvDoc = {
        ...noProvDoc,
        documentId: 'DOC-C1-BAD-PROV',
        importProvenance: {
          format: 'GLTF',
          sourceHash: 'short',
          verifierSignature: 'ok'
        }
      };
      const rBadProv = DocumentEvaluator.evaluate(badProvDoc as unknown as EngineeringDocument);
      expect(rBadProv.success).toBe(false);
      expect(rBadProv.diagnostics.some(d => d.includes('IMPORTED_GEOMETRY_WITHOUT_PROVENANCE'))).toBe(true);
    });
  });

  describe('10.B1 — SpringEvaluator produces real swept BRepSolid end-to-end', () => {
    it('evaluates SPRING feature into BRepSolid with outerShell, tessellated mesh, bRepHash, and requireValidEvaluatedShape', () => {
      const doc = DocumentEvaluator.createDocument({ documentId: 'DOC-B1-SPRING-BREP' });
      const springNode = new FeatureNode({
        id: 'FEAT_SPRING_B1',
        documentId: 'DOC-B1-SPRING-BREP',
        type: 'SPRING',
        name: 'RealBRepSpring',
        sequence: 1,
        definition: {
          type: 'SPRING',
          name: 'RealBRepSpring',
          parameters: {
            springType: 'COMPRESSION',
            wireDiameterMm: 2.5,
            meanDiameterMm: 22.0,
            activeCoilsCount: 4,
            freeLengthMm: 45.0,
            helixDirection: 'RIGHT_HAND'
          },
          inputReferences: []
        }
      });
      doc.features = [springNode];

      const eval1 = DocumentEvaluator.evaluate(doc, { generateMesh: true });
      expect(eval1.success).toBe(true);
      expect(eval1.evaluatedShape).toBeDefined();
      expect(eval1.evaluatedShape?.shapeType).toBe('SOLID');
      expect(eval1.evaluatedShape?.outerShell.orientedFaces.length).toBeGreaterThan(20);
      expect(eval1.derivedArtifacts?.bRepHash).toBeDefined();
      expect(eval1.derivedArtifacts?.mesh?.vertices?.length).toBeGreaterThan(0);
      expect(DocumentEvaluator.requireValidEvaluatedShape(doc, 1)).toBe(eval1.evaluatedShape);

      DocumentEvaluator.updateFeatureParameters(doc, springNode.id, {
        wireDiameterMm: 4.0,
        meanDiameterMm: 30.0,
        activeCoilsCount: 6,
        freeLengthMm: 60.0
      });
      const eval2 = DocumentEvaluator.evaluate(doc, { generateMesh: true });
      expect(eval2.success).toBe(true);
      expect(eval2.evaluatedShape).toBeDefined();
      expect(eval2.derivedArtifacts?.bRepHash).toBeDefined();
      expect(eval2.derivedArtifacts?.bRepHash).not.toBe(eval1.derivedArtifacts?.bRepHash);
      expect(DocumentEvaluator.requireValidEvaluatedShape(doc, 2)).toBe(eval2.evaluatedShape);
    });
  });

  describe('10.D1 — Failed revision PLM projection preserves historical REV-A and fails closed on current selection', () => {
    it('projects failed REV-B/REV-C as FAILED, preserves prior VALID REV-A, exposes selection pointers, and supports explicit cascade policy', () => {
      EngineeringPLMEngine.clear();

      const doc = DocumentEvaluator.createDocument({ documentId: 'DOC-D1-PLM-FAIL' });
      const node = new FeatureNode({
        id: 'EXT_D1',
        documentId: 'DOC-D1-PLM-FAIL',
        type: 'EXTRUDE',
        name: 'BaseExtrude',
        sequence: 1,
        definition: {
          type: 'EXTRUDE',
          name: 'BaseExtrude',
          parameters: { width: 40, height: 30, depth: 20 },
          inputReferences: []
        }
      });
      doc.features = [node];

      // REV-A succeeds -> PLM REV-A is VALID
      const evalA = DocumentEvaluator.evaluate(doc);
      expect(evalA.success).toBe(true);
      const revA = EngineeringPLMEngine.getArtifact('ART-DOC-D1-PLM-FAIL', 'REV-A');
      expect(revA).toBeDefined();
      expect(revA?.status).toBe('VALID');
      expect(EngineeringPLMEngine.getLatestValidatedRevision('ART-DOC-D1-PLM-FAIL')?.revision).toBe('REV-A');
      expect(CanonicalPLMProjectionAdapter.resolveArtifactSelection('ART-DOC-D1-PLM-FAIL').valid).toBe(true);

      // Mutate canonically to REV-B with invalid negative depth -> evaluation fails
      DocumentEvaluator.updateFeatureParameters(doc, 'EXT_D1', { depth: -15 });
      expect(doc.revision).toBe(2);
      const evalB = DocumentEvaluator.evaluate(doc);
      expect(evalB.success).toBe(false);

      const revB = EngineeringPLMEngine.getArtifact('ART-DOC-D1-PLM-FAIL', 'REV-B');
      expect(revB).toBeDefined();
      expect(revB?.status).toBe('FAILED');
      expect(revB?.geometryHash).toBe('');

      // Default PRESERVE_HISTORICAL_VALIDITY keeps REV-A historically VALID while failing closed on current selection
      const revAAfter = EngineeringPLMEngine.getArtifact('ART-DOC-D1-PLM-FAIL', 'REV-A');
      expect(revAAfter?.status).toBe('VALID');
      expect(EngineeringPLMEngine.getLatestAttemptedRevision('ART-DOC-D1-PLM-FAIL')?.revision).toBe('REV-B');
      expect(EngineeringPLMEngine.getLatestValidatedRevision('ART-DOC-D1-PLM-FAIL')?.revision).toBe('REV-A');
      const currentSelAfterB = CanonicalPLMProjectionAdapter.resolveArtifactSelection('ART-DOC-D1-PLM-FAIL');
      expect(currentSelAfterB.valid).toBe(false);
      expect(currentSelAfterB.latestAttemptedRevision).toBe('REV-B');
      expect(currentSelAfterB.latestValidatedRevision).toBe('REV-A');
      const explicitRevASel = CanonicalPLMProjectionAdapter.resolveArtifactSelection('ART-DOC-D1-PLM-FAIL', 'REV-A');
      expect(explicitRevASel.valid).toBe(true);

      // Early boundary rejection at REV-C with prior artifact in PLM also projects REV-C FAILED and keeps REV-A VALID
      const poisonedRevC = {
        ...doc,
        revision: 3,
        selectedTool: 'FORGED_UI_STATE'
      } as unknown as EngineeringDocument;
      const evalC = DocumentEvaluator.evaluate(poisonedRevC);
      expect(evalC.success).toBe(false);
      const revC = EngineeringPLMEngine.getArtifact('ART-DOC-D1-PLM-FAIL', 'REV-C');
      expect(revC).toBeDefined();
      expect(revC?.status).toBe('FAILED');
      expect(EngineeringPLMEngine.getLatestAttemptedRevision('ART-DOC-D1-PLM-FAIL')?.revision).toBe('REV-C');
      expect(EngineeringPLMEngine.getArtifact('ART-DOC-D1-PLM-FAIL', 'REV-A')?.status).toBe('VALID');

      // Explicit CASCADE_INVALIDATE_PRIOR opt-in invalidates prior REV-A when configured
      CanonicalPLMProjectionAdapter.projectFromDocument(doc, evalB, {
        invalidationPolicy: 'CASCADE_INVALIDATE_PRIOR'
      });
      expect(EngineeringPLMEngine.getArtifact('ART-DOC-D1-PLM-FAIL', 'REV-A')?.status).toBe('INVALIDATED');

      // Fresh broken doc with NO prior artifact must NOT pollute PLM
      const freshBrokenDoc = DocumentEvaluator.createDocument({
        documentId: 'DOC-D1-FRESH-FAIL',
        features: [
          new FeatureNode({
            id: 'EXT_FRESH_FAIL',
            documentId: 'DOC-D1-FRESH-FAIL',
            type: 'EXTRUDE',
            name: 'BrokenExtrude',
            sequence: 1,
            definition: {
              type: 'EXTRUDE',
              name: 'BrokenExtrude',
              parameters: { width: 40, height: 30, depth: -10 },
              inputReferences: []
            }
          })
        ]
      });
      const evalFresh = DocumentEvaluator.evaluate(freshBrokenDoc);
      expect(evalFresh.success).toBe(false);
      expect(EngineeringPLMEngine.getArtifact('ART-DOC-D1-FRESH-FAIL', 'REV-A')).toBeUndefined();
    });
  });

  describe('10.E1 — Persistence rehydration, UI adapter, ParametricRegenerationEngine & Projection sync', () => {
    it('rehydrates FeatureNode instances in MultiDocumentPersistence without masking tampered definitionHash', () => {
      const doc = DocumentEvaluator.createDocument({ documentId: 'DOC-E1-PERSIST' });
      const node = new FeatureNode({
        id: 'EXT_PERSIST_1',
        documentId: 'DOC-E1-PERSIST',
        type: 'EXTRUDE',
        name: 'PersistExtrude',
        sequence: 1,
        definition: {
          type: 'EXTRUDE',
          name: 'PersistExtrude',
          parameters: { width: 50, height: 40, depth: 25 },
          inputReferences: []
        }
      });
      doc.features = [node];
      const eval1 = DocumentEvaluator.evaluate(doc);
      expect(eval1.success).toBe(true);
      const origHash = node.definitionHash;

      const json = MultiDocumentPersistence.serializeToJson(doc);
      const { rootDocument } = MultiDocumentPersistence.deserializeFromJson(json);
      expect(rootDocument.features?.length).toBe(1);
      const rehydratedFeat = rootDocument.features?.[0];
      expect(rehydratedFeat instanceof FeatureNode).toBe(true);
      if (rehydratedFeat instanceof FeatureNode) {
        expect(rehydratedFeat.definitionHash).toBe(origHash);
      }

      const evalRehydrated = DocumentEvaluator.evaluate(rootDocument);
      expect(evalRehydrated.success).toBe(true);
      expect(evalRehydrated.derivedArtifacts?.bRepHash).toBe(eval1.derivedArtifacts?.bRepHash);

      // Tampering persisted JSON parameter without updating definitionHash must still fail evaluation
      const parsedBundle = JSON.parse(json) as {
        schemaVersion: '1.0.0';
        rootDocumentId: string;
        documents: Array<{
          documentId: string;
          features: Array<{ definition: { parameters: Record<string, number> }; parameters: Record<string, number> }>;
        }>;
      };
      parsedBundle.documents[0].features[0].definition.parameters.depth = 999;
      parsedBundle.documents[0].features[0].parameters.depth = 999;

      const tampered = MultiDocumentPersistence.deserializeFromJson(JSON.stringify(parsedBundle));
      const tamperedFeat = tampered.rootDocument.features?.[0];
      expect(tamperedFeat instanceof FeatureNode).toBe(true);
      const evalTampered = DocumentEvaluator.evaluate(tampered.rootDocument);
      expect(evalTampered.success).toBe(false);
      expect(evalTampered.diagnostics.some(d => d.includes('definitionHash provenance mismatch'))).toBe(true);
    });

    it('preserves FeatureNode prototype and recomputes definitionHash in CanonicalDocumentUIAdapter.executeUpdateFeatureParameter', () => {
      const engine = WorkbenchStateOwnershipEngine.getInstance();
      engine.resetAuditState();

      const doc = DocumentEvaluator.createDocument({ documentId: 'DOC-E1-UI-ADAPTER' });
      const node = new FeatureNode({
        id: 'EXT_UI_1',
        documentId: 'DOC-E1-UI-ADAPTER',
        type: 'EXTRUDE',
        name: 'UIExtrude',
        sequence: 1,
        definition: {
          type: 'EXTRUDE',
          name: 'UIExtrude',
          parameters: { width: 40, height: 30, depth: 15 },
          inputReferences: []
        }
      });
      doc.features = [node];
      const evalBefore = DocumentEvaluator.evaluate(doc);
      expect(evalBefore.success).toBe(true);
      const hashBefore = node.definitionHash;
      const bRepHashBefore = evalBefore.derivedArtifacts?.bRepHash;

      engine.registerCanonicalDocument(doc);
      const { result, evaluation } = CanonicalDocumentUIAdapter.executeUpdateFeatureParameter(
        doc,
        'EXT_UI_1',
        'depth',
        45
      );

      expect(result.success).toBe(true);
      expect(result.documentRevision).toBe(2);
      const updatedNode = evaluation?.document.features?.[0];
      expect(updatedNode instanceof FeatureNode).toBe(true);
      if (updatedNode instanceof FeatureNode) {
        expect(updatedNode.definitionHash).not.toBe(hashBefore);
        expect(updatedNode.outputProvenance?.definitionHash).toBe(updatedNode.definitionHash);
        expect(updatedNode.getCurrentValidOutput()).toBeDefined();
      }
      expect(evaluation?.derivedArtifacts?.bRepHash).toBeDefined();
      expect(evaluation?.derivedArtifacts?.bRepHash).not.toBe(bRepHashBefore);
    });

    it('maintains outputProvenance, definitionHash, and rollback integrity in ParametricRegenerationEngine and viewport isStale projection', () => {
      const history = new FeatureHistory('DOC-E1-PARAMETRIC');
      const box = history.addFeature('EXTRUDE', 'ParamBox', {
        type: 'EXTRUDE',
        name: 'ParamBox',
        parameters: { width: 20, height: 20, depth: 10 },
        inputReferences: []
      });

      const ok1 = ParametricRegenerationEngine.regenerate(history, {
        modelId: 'DOC-E1-PARAMETRIC',
        rootChange: 'Initial build',
        currentModelRevision: 1,
        regenerationMode: 'FULL'
      });
      expect(ok1.finalStatus).toBe('SUCCESS');
      const validHash = box.definitionHash;
      const validProv = box.outputProvenance;
      expect(validProv?.definitionHash).toBe(validHash);
      expect(box.status).toBe('VALID');
      expect(box.outputStatus).toBe('VALID');

      // Failed parameter update rolls back definitionHash and outputProvenance cleanly
      const failRes = ParametricRegenerationEngine.regenerate(history, {
        modelId: 'DOC-E1-PARAMETRIC',
        rootChange: 'Invalid negative width',
        changedEntityId: box.id,
        targetParameter: 'width',
        newValue: -50,
        currentModelRevision: 2,
        regenerationMode: 'FULL'
      });
      expect(failRes.finalStatus).toBe('GEOMETRY_FAILURE');
      expect(box.definitionHash).toBe(validHash);
      expect(box.outputProvenance?.definitionHash).toBe(validHash);
      expect((box.parameters as Record<string, unknown>).width).toBe(20);
      expect(box.status).toBe('VALID');
      expect(box.outputStatus).toBe('VALID');

      // CanonicalProjections.deriveViewport reflects stale/invalidated outputStatus faithfully
      const doc = buildValidParametricDoc('DOC-E1-PROJECTION');
      const evalValid = DocumentEvaluator.evaluate(doc, { generateMesh: true });
      expect(evalValid.success).toBe(true);
      expect(CanonicalProjections.deriveViewport(doc).isStale).toBe(false);

      DocumentEvaluator.updateFeatureParameters(doc, 'EXT_BASE', { depth: -10 });
      expect(doc.derived.outputStatus).toBe('STALE');
      expect(CanonicalProjections.deriveViewport(doc).isStale).toBe(true);

      const evalFail = DocumentEvaluator.evaluate(doc, { generateMesh: true });
      expect(evalFail.success).toBe(false);
      expect(doc.derived.outputStatus).toBe('INVALIDATED');
      expect(CanonicalProjections.deriveViewport(doc).isStale).toBe(true);
    });
  });
});




