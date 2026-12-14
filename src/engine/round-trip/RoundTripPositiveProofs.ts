/**
 * SECP Industrial OS v3 — PROMPT-055: UI-to-Backend Round Trip Positive Proofs
 * Proves that valid engineering operations complete a full loop:
 * UI Intent -> Dispatcher -> Kernel -> Validation -> Sync Projection -> UI Truth.
 */

import { EngineeringDocument } from '../cad-kernel/document/CADDocument';
import { DocumentEvaluator } from '../cad-kernel/document/DocumentEvaluator';
import { StateSyncEngine } from '../sync/StateSyncEngine';
import { ExtrudeIntent } from '../viewport/EngineeringIntent277';
import { RoundTripCoordinator } from './RoundTripCoordinator';

export interface RoundTripPositiveProofResult {
  proofId: string;
  name: string;
  passed: boolean;
  expectedBehavior: string;
  actualBehavior: string;
  details: string;
}

export interface RoundTripPositiveProofReport {
  timestamp: string;
  totalCount: number;
  passCount: number;
  allPassed: boolean;
  results: RoundTripPositiveProofResult[];
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

export class RoundTripPositiveProofs {
  public static async executeAllPositiveProofs(): Promise<RoundTripPositiveProofReport> {
    const timestamp = new Date().toISOString();
    const results: RoundTripPositiveProofResult[] = [];
    const syncEngine = StateSyncEngine.getInstance();

    const initialBaseDoc: EngineeringDocument = {
      documentId: 'DOC-RT-POS',
      revision: 10,
      units: { system: 'SI_MM', length: 'mm', mass: 'kg', force: 'N', pressure: 'MPa', angle: 'deg' },
      sketches: [{
        id: 'SK-1',
        name: 'Profile',
        plane: 'XY',
        closedProfile: true,
        entities: [
          { type: 'LINE', id: 'E0', data: { x1: 0, y1: 0, x2: 10, y2: 0 } },
          { type: 'LINE', id: 'E1', data: { x1: 10, y1: 0, x2: 10, y2: 10 } },
          { type: 'LINE', id: 'E2', data: { x1: 10, y1: 10, x2: 0, y2: 10 } },
          { type: 'LINE', id: 'E3', data: { x1: 0, y1: 10, x2: 0, y2: 0 } }
        ]
      }],
      constraints: [],
      features: [{
        id: 'F-1',
        featureId: 'F-1',
        name: 'Base',
        type: 'EXTRUDE',
        parentId: 'SK-1',
        dependencyIds: ['SK-1'],
        parameters: { sketchId: 'SK-1', depth: 10 }
      }],
      parameters: [{ id: 'P-1', name: 'Depth', value: 10, unit: 'mm' }],
      topologyMap: { version: 10, faceMap: {} },
      derived: {},
      evidence: []
    };

    const initialEval = DocumentEvaluator.evaluate(initialBaseDoc, { generateMesh: true, skipPLMProjection: true });
    const baseDoc = initialEval.document;

    syncEngine.reset();
    syncEngine.registerDocument(baseDoc);

    // 1. RT-POS-001: Full Round Trip with real closed sketch -> B-Rep -> SHA-256 hash -> UI projections
    await (async () => {
      const intent: ExtrudeIntent = {
        intentId: 'INTENT-RT-POS-001',
        timestamp,
        toolId: 'FEATURE_EXTRUDE',
        documentId: 'DOC-RT-POS',
        parameters: {
          sketchId: 'SK-1',
          depth: 25,
          operation: 'JOIN'
        }
      };
      const res = await RoundTripCoordinator.executeRoundTrip('RT-POS-001', intent, baseDoc);

      const hasRealHash = SHA256_HEX_RE.test(res.afterGeometrySignature);
      const hasValidViewport =
        Boolean(res.uiViewportState) &&
        res.uiViewportState.bRepHash === res.afterGeometrySignature &&
        res.uiViewportState.topologyCount?.solids === 1 &&
        (res.uiViewportState.topologyCount?.faces ?? 0) >= 6;

      const passed =
        initialEval.success &&
        res.roundTripVerdict === 'PASS' &&
        res.afterRevision === 11 &&
        res.uiProjectionRevision === 11 &&
        res.uiStatus === 'VALIDATED' &&
        hasRealHash &&
        hasValidViewport;

      results.push({
        proofId: 'RT-POS-001',
        name: 'Full Canonical Round Trip (Intent -> Projection)',
        passed,
        expectedBehavior: 'Valid extrusion intent must complete round trip, produce real B-Rep solid + SHA-256 hash, and synchronize UI projections.',
        actualBehavior: `verdict=${res.roundTripVerdict}, rev=${res.afterRevision}, status=${res.uiStatus}, hash=${res.afterGeometrySignature}, err=${res.errorMessage}`,
        details: passed
          ? `Extrude capability completed end-to-end round trip with B-Rep hash ${res.afterGeometrySignature}.`
          : `Failed: ${res.errorMessage || 'Projection or hash check failed'}`
      });
    })();

    // 2. RT-POS-005: Feature Tree Round Trip
    await (async () => {
      const prevDoc = syncEngine.getDocument('DOC-RT-POS') || baseDoc;
      const activeDoc: EngineeringDocument = {
        ...prevDoc,
        sketches: [
          ...(prevDoc.sketches || []),
          {
            id: 'SK-2',
            name: 'Profile2',
            plane: 'XY',
            closedProfile: true,
            entities: [
              { type: 'LINE', id: 'E2_0', data: { x1: 100, y1: 100, x2: 130, y2: 100 } },
              { type: 'LINE', id: 'E2_1', data: { x1: 130, y1: 100, x2: 130, y2: 130 } },
              { type: 'LINE', id: 'E2_2', data: { x1: 130, y1: 130, x2: 100, y2: 130 } },
              { type: 'LINE', id: 'E2_3', data: { x1: 100, y1: 130, x2: 100, y2: 100 } }
            ]
          }
        ]
      };
      const intent: ExtrudeIntent = {
        intentId: 'INTENT-RT-POS-005',
        timestamp,
        toolId: 'FEATURE_EXTRUDE',
        documentId: 'DOC-RT-POS',
        parameters: {
          sketchId: 'SK-2',
          depth: 30,
          operation: 'JOIN'
        }
      };
      const res = await RoundTripCoordinator.executeRoundTrip('RT-POS-005', intent, activeDoc);

      const hasRealHash = SHA256_HEX_RE.test(res.afterGeometrySignature);
      const passed =
        res.roundTripVerdict === 'PASS' &&
        Array.isArray(res.uiFeatureState) &&
        res.uiFeatureState.length > (activeDoc.features?.length ?? 0) &&
        res.uiFeatureState[res.uiFeatureState.length - 1].type === 'EXTRUDE' &&
        hasRealHash &&
        res.uiViewportState?.bRepHash === res.afterGeometrySignature;

      results.push({
        proofId: 'RT-POS-005',
        name: 'Feature Tree Projection Matches Canonical Output',
        passed,
        expectedBehavior: 'UI Feature Tree must perfectly reflect canonical features generated by kernel alongside valid B-Rep hash.',
        actualBehavior: `features=${res.uiFeatureState?.length}, verdict=${res.roundTripVerdict}, hash=${res.afterGeometrySignature}, err=${res.errorMessage}`,
        details: passed ? 'Feature tree and B-Rep hash synced perfectly.' : `Failed: ${res.errorMessage}`
      });
    })();

    // 3. RT-POS-004: Viewport Geometry Round Trip
    await (async () => {
      const prevDoc = syncEngine.getDocument('DOC-RT-POS') || baseDoc;
      const activeDoc: EngineeringDocument = {
        ...prevDoc,
        sketches: [
          ...(prevDoc.sketches || []),
          {
            id: 'SK-3',
            name: 'Profile3',
            plane: 'XY',
            closedProfile: true,
            entities: [
              { type: 'LINE', id: 'E3_0', data: { x1: 200, y1: 200, x2: 240, y2: 200 } },
              { type: 'LINE', id: 'E3_1', data: { x1: 240, y1: 200, x2: 240, y2: 240 } },
              { type: 'LINE', id: 'E3_2', data: { x1: 240, y1: 240, x2: 200, y2: 240 } },
              { type: 'LINE', id: 'E3_3', data: { x1: 200, y1: 240, x2: 200, y2: 200 } }
            ]
          }
        ]
      };
      const intent: ExtrudeIntent = {
        intentId: 'INTENT-RT-POS-004',
        timestamp,
        toolId: 'FEATURE_EXTRUDE',
        documentId: 'DOC-RT-POS',
        parameters: {
          sketchId: 'SK-3',
          depth: 40,
          operation: 'JOIN'
        }
      };
      const res = await RoundTripCoordinator.executeRoundTrip('RT-POS-004', intent, activeDoc);

      const hasRealHash = SHA256_HEX_RE.test(res.afterGeometrySignature);
      const passed =
        res.roundTripVerdict === 'PASS' &&
        Boolean(res.uiViewportState) &&
        res.uiViewportState.documentRevision === res.afterRevision &&
        res.uiViewportState.bRepHash === res.afterGeometrySignature &&
        hasRealHash &&
        res.uiViewportState.topologyCount?.solids === 1 &&
        (res.uiViewportState.topologyCount?.faces ?? 0) >= 6;

      results.push({
        proofId: 'RT-POS-004',
        name: 'Viewport Matches Canonical Geometry Projection',
        passed,
        expectedBehavior: 'Viewport state must securely bind to the canonical SHA-256 B-Rep geometry hash produced by the kernel.',
        actualBehavior: `viewportRev=${res.uiViewportState?.documentRevision}, hash=${res.uiViewportState?.bRepHash}, afterGeom=${res.afterGeometrySignature}, err=${res.errorMessage}`,
        details: passed
          ? `Viewport perfectly matched canonical B-Rep geometry (${res.uiViewportState?.topologyCount?.faces} faces).`
          : `Failed: ${res.errorMessage}`
      });
    })();

    const passCount = results.filter(r => r.passed).length;
    const totalCount = results.length;

    return {
      timestamp,
      totalCount,
      passCount,
      allPassed: passCount === totalCount,
      results
    };
  }
}
