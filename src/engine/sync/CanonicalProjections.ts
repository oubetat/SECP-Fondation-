/**
 * SECP Industrial OS v3 — PROMPT-054: Canonical Projections Layer
 * Pure, deterministic, revision-aware projections derived directly from EngineeringDocument.
 *
 * ARCHITECTURAL RULE:
 * - Projections are READ-ONLY views of the canonical EngineeringDocument.
 * - Zero local React state for engineering parameters or geometry.
 * - Strictly deterministic (zero Math.random()) and tightly bound to canonical evaluation state.
 */

import { EngineeringDocument, CADFeature, TopologyLineage } from '../cad-kernel/document/CADDocument';
import {
  FeatureTreeProjectionItem,
  PropertiesProjection,
  PropertyItem,
  ViewportGeometryProjection,
  SelectionReference,
  SelectionProjection,
  EvidenceProjection,
  DerivedStatusProjection
} from './SyncTypes';

interface ExecutionResultSummary {
  success?: boolean;
  error?: string;
  actionId?: string;
}

export class CanonicalProjections {
  private static parseRev(rev: string | number | undefined): number {
    if (typeof rev === 'number') return rev;
    if (typeof rev === 'string') {
      const p = parseInt(rev, 10);
      return isNaN(p) ? 0 : p;
    }
    return 0;
  }

  /**
   * Derives Feature Tree Projection from canonical document features and sketches.
   */
  public static deriveFeatureTree(doc: EngineeringDocument): FeatureTreeProjectionItem[] {
    const items: FeatureTreeProjectionItem[] = [];

    // 1. Map Sketches
    if (doc.sketches) {
      doc.sketches.forEach(sketch => {
        items.push({
          id: sketch.id,
          featureId: sketch.id,
          documentId: doc.documentId,
          documentRevision: CanonicalProjections.parseRev(doc.revision),
          name: sketch.name || `Sketch_${sketch.id}`,
          type: 'SKETCH',
          suppressed: false,
          active: false,
          children: [],
          dependencies: [],
          regenerationState: 'VALID',
          validationStatus: 'VALID',
          evidenceHash: `EPC-SKT-${sketch.id.substring(0, 4)}`
        });
      });
    }

    // 2. Map Features
    if (doc.features) {
      doc.features.forEach((feature: CADFeature) => {
        const featRecord = feature as Record<string, unknown>;
        const featureId = feature.featureId || feature.id;
        const type = feature.type || 'FEATURE';
        const name = feature.name || `${type}_${featureId.substring(0, 4)}`;
        const suppressed = feature.suppressed ?? false;
        const rawReg = featRecord.regenerationStatus;
        const regState: 'VALID' | 'DIRTY' | 'FAILED' | 'PENDING' =
          rawReg === 'DIRTY' || rawReg === 'FAILED' || rawReg === 'PENDING' ? rawReg : 'VALID';
        const rawVal = featRecord.status;
        const valStatus: 'VALID' | 'INVALID' | 'UNPROVEN' =
          rawVal === 'INVALID' || rawVal === 'UNPROVEN' ? rawVal : 'VALID';
        const children = Array.isArray(featRecord.children)
          ? featRecord.children.filter((c): c is string => typeof c === 'string')
          : [];
        const deps = Array.isArray(featRecord.dependencyIds)
          ? featRecord.dependencyIds.filter((d): d is string => typeof d === 'string')
          : (Array.isArray(featRecord.dependencies)
              ? featRecord.dependencies.filter((d): d is string => typeof d === 'string')
              : []);
        const defHash = typeof featRecord.definitionHash === 'string' ? featRecord.definitionHash : undefined;

        items.push({
          id: featureId,
          featureId,
          documentId: doc.documentId,
          documentRevision: CanonicalProjections.parseRev(doc.revision),
          name,
          type,
          suppressed,
          active: false,
          children,
          dependencies: deps,
          regenerationState: regState,
          validationStatus: valStatus,
          evidenceHash: defHash
            ? `EPC-FEAT-${defHash.substring(0, 6)}`
            : `EPC-FEAT-${featureId.substring(0, 4)}`
        });
      });
    }

    return items;
  }

  /**
   * Derives Properties Projection for selected feature or document parameters.
   */
  public static deriveProperties(
    doc: EngineeringDocument,
    selectedFeatureId?: string
  ): PropertiesProjection {
    const items: PropertyItem[] = [];

    // 1. Add Document Global Driving Parameters deterministically
    if (doc.parameters) {
      doc.parameters.forEach((p, idx) => {
        const deterministicId = p.id || `PARAM-${doc.documentId}-${p.name}-${idx}`;
        items.push({
          id: deterministicId,
          name: p.name,
          value: p.value,
          unit: p.unit || doc.units?.length || 'mm',
          expression: p.expression,
          isDriving: p.isDriving ?? true,
          documentRevision: CanonicalProjections.parseRev(doc.revision)
        });
      });
    }

    // 2. Add Selected Feature Parameters
    if (selectedFeatureId && doc.features) {
      const feat = doc.features.find((f: CADFeature) => (f.featureId || f.id) === selectedFeatureId);
      if (feat) {
        const featRecord = feat as Record<string, unknown>;
        const defObj =
          featRecord.definition && typeof featRecord.definition === 'object' && !Array.isArray(featRecord.definition)
            ? (featRecord.definition as Record<string, unknown>)
            : undefined;
        const params =
          (feat.parameters && typeof feat.parameters === 'object' ? feat.parameters : undefined) ||
          (defObj?.parameters && typeof defObj.parameters === 'object'
            ? (defObj.parameters as Record<string, unknown>)
            : {});

        Object.entries(params).forEach(([key, val]) => {
          const normalizedVal: string | number =
            typeof val === 'number' || typeof val === 'string'
              ? val
              : (typeof val === 'boolean' ? String(val) : JSON.stringify(val));
          items.push({
            id: `PARAM-${selectedFeatureId}-${key}`,
            name: `${feat.name || 'Feature'} -> ${key}`,
            value: normalizedVal,
            unit: doc.units?.length || 'mm',
            documentRevision: CanonicalProjections.parseRev(doc.revision),
            sourceFeatureId: selectedFeatureId
          });
        });
      }
    }

    return {
      documentId: doc.documentId,
      documentRevision: CanonicalProjections.parseRev(doc.revision),
      selectedFeatureId,
      items
    };
  }

  /**
   * Derives Viewport Geometry Projection strictly from canonical evaluated shape / derived state.
   * Clears bRepHash and marks isStale when outputStatus is STALE/INVALIDATED/PENDING,
   * evaluatedRevision mismatches document revision, or latest evidence verdict is INVALID.
   */
  public static deriveViewport(doc: EngineeringDocument): ViewportGeometryProjection {
    const docRevNum = CanonicalProjections.parseRev(doc.revision);
    const latestEvidence = doc.evidence?.[doc.evidence.length - 1];
    const hasEvaluatedRevisionMismatch =
      doc.derived?.evaluatedRevision !== undefined &&
      CanonicalProjections.parseRev(doc.derived.evaluatedRevision) !== docRevNum;

    const isStale =
      doc.derived?.outputStatus === 'INVALIDATED' ||
      doc.derived?.outputStatus === 'STALE' ||
      doc.derived?.outputStatus === 'PENDING' ||
      latestEvidence?.verdict === 'INVALID' ||
      hasEvaluatedRevisionMismatch;

    const mesh = isStale ? undefined : doc.derived?.mesh;
    const topoRecord = doc.topologyMap as (TopologyLineage & { hashes?: { geometryHash?: string } }) | undefined;
    const bRepHash = isStale
      ? undefined
      : (doc.derived?.bRepHash || topoRecord?.hashes?.geometryHash || latestEvidence?.geometryHash || doc.evaluatedShape?.id);

    let faces = 0;
    let edges = 0;
    let vertices = 0;
    const solids = !isStale && doc.evaluatedShape ? 1 : 0;

    if (!isStale && doc.evaluatedShape && doc.evaluatedShape.outerShell) {
      const shell = doc.evaluatedShape.outerShell;
      const orientedFaces = shell.orientedFaces || [];
      faces = orientedFaces.length;
      const edgeIds = new Set<string>();
      const vertexIds = new Set<string>();
      for (const oface of orientedFaces) {
        const face = oface.face;
        const loops = [...(face.outerLoop ? [face.outerLoop] : []), ...(face.innerLoops || [])];
        for (const loop of loops) {
          for (const oe of loop.orientedEdges || []) {
            if (oe.edge?.id) edgeIds.add(oe.edge.id);
            if (oe.edge?.startVertex?.id) vertexIds.add(oe.edge.startVertex.id);
            if (oe.edge?.endVertex?.id) vertexIds.add(oe.edge.endVertex.id);
          }
        }
      }
      edges = edgeIds.size;
      vertices = vertexIds.size;
    }

    return {
      documentId: doc.documentId,
      documentRevision: docRevNum,
      mesh,
      bRepHash,
      isStale,
      topologyCount: {
        solids,
        faces,
        edges,
        vertices
      }
    };
  }

  /**
   * Reconciles UI selection against new canonical document topology.
   */
  public static reconcileSelection(
    doc: EngineeringDocument,
    currentSelection?: SelectionReference
  ): SelectionProjection {
    if (!currentSelection) {
      return {
        documentId: doc.documentId,
        documentRevision: CanonicalProjections.parseRev(doc.revision),
        selectionStatus: 'EMPTY'
      };
    }

    if (currentSelection.entityType === 'FEATURE' && currentSelection.featureId) {
      const featureExists = doc.features?.some(
        (f: CADFeature) => (f.featureId || f.id) === currentSelection.featureId
      );
      if (featureExists) {
        return {
          documentId: doc.documentId,
          documentRevision: CanonicalProjections.parseRev(doc.revision),
          selectedEntity: {
            ...currentSelection,
            documentRevision: CanonicalProjections.parseRev(doc.revision)
          },
          selectionStatus: 'VALID'
        };
      } else {
        return {
          documentId: doc.documentId,
          documentRevision: CanonicalProjections.parseRev(doc.revision),
          selectionStatus: 'INVALIDATED',
          reason: `Target feature '${currentSelection.featureId}' was removed in revision ${doc.revision}.`
        };
      }
    }

    const faceMap = doc.topologyMap?.faceMap || {};
    const edgeMap = doc.topologyMap?.edgeMap || {};
    const vertexMap = doc.topologyMap?.vertexMap || {};

    const isTopologyValid =
      Object.values(faceMap).includes(currentSelection.topologyId) ||
      Object.values(edgeMap).includes(currentSelection.topologyId) ||
      Object.values(vertexMap).includes(currentSelection.topologyId);

    if (isTopologyValid) {
      return {
        documentId: doc.documentId,
        documentRevision: CanonicalProjections.parseRev(doc.revision),
        selectedEntity: {
          ...currentSelection,
          documentRevision: CanonicalProjections.parseRev(doc.revision)
        },
        selectionStatus: 'VALID'
      };
    }

    return {
      documentId: doc.documentId,
      documentRevision: CanonicalProjections.parseRev(doc.revision),
      selectionStatus: 'INVALIDATED',
      reason: `Topology '${currentSelection.topologyId}' deleted or modified in revision ${doc.revision}.`
    };
  }

  /**
   * Reconciles Evidence records against current document revision.
   */
  public static reconcileEvidence(doc: EngineeringDocument): EvidenceProjection {
    const docRevNum = CanonicalProjections.parseRev(doc.revision);
    const records = (doc.evidence || []).map(ev => {
      const evRevNum = CanonicalProjections.parseRev(ev.revision);
      const isStale = evRevNum !== docRevNum;
      return {
        evidenceId: ev.evidenceId,
        stage: ev.stage,
        verdict: ev.verdict || 'VALID',
        evidenceRevision: evRevNum,
        isStale,
        canonicalHash: ev.canonicalHash
      };
    });

    const hasStaleEvidence = records.some(r => r.isStale);

    return {
      documentId: doc.documentId,
      documentRevision: docRevNum,
      records,
      hasStaleEvidence
    };
  }

  /**
   * Derives engineering status strictly from document state and latest execution/evidence.
   */
  public static deriveStatus(
    doc: EngineeringDocument,
    executionResult?: ExecutionResultSummary
  ): DerivedStatusProjection {
    const docRevNum = CanonicalProjections.parseRev(doc.revision);
    if (executionResult && executionResult.success === false) {
      return {
        documentId: doc.documentId,
        documentRevision: docRevNum,
        status: 'FAILED',
        explanation: executionResult.error || 'Engineering operation failed in backend.',
        actionId: executionResult.actionId
      };
    }

    const latestEvidence = doc.evidence?.[doc.evidence.length - 1];
    const latestEvRevNum = latestEvidence ? CanonicalProjections.parseRev(latestEvidence.revision) : -1;
    if (latestEvidence && latestEvidence.verdict === 'VALID' && latestEvRevNum === docRevNum) {
      return {
        documentId: doc.documentId,
        documentRevision: docRevNum,
        status: 'VALIDATED',
        explanation: `Document revision ${doc.revision} mathematically validated with evidence hash ${latestEvidence.canonicalHash.substring(0, 8)}.`,
        evidenceId: latestEvidence.evidenceId
      };
    }

    return {
      documentId: doc.documentId,
      documentRevision: docRevNum,
      status: 'MUTATED',
      explanation: `EngineeringDocument mutated to canonical revision ${doc.revision}.`
    };
  }
}
