/**
 * SECP CAD Kernel — Canonical Document UI Adapter
 * Phase 2 (PROMPT-004)
 *
 * ARCHITECTURAL CONTRACT:
 * - Serves as the single gatekeeper mapping UI triggers into transactional intents.
 * - Prevents components from storing or modifying parallel engineering truths.
 * - Guarantees revision, FeatureNode construction, and atomic rollback integrity on every executed modification.
 */

import { EngineeringDocument, CADFeature } from '../document/CADDocument';
import { DocumentEvaluator, DocumentEvaluationResult } from '../document/DocumentEvaluator';
import { IDocumentResolver } from '../document/DocumentResolver';
import { CapabilityTruthGate } from '../registry/CapabilityTruthGate';
import { SketchUIIntegration, ExtrudeActionOptions } from '../ui-integration/SketchUIIntegration';
import { AssemblyIntentMutator, AssemblyIntentAction } from '../document/AssemblyIntentMutator';
import { BRepHasher } from '../topology/BRepHasher';
import { WorkbenchStateOwnershipEngine } from '../../workbench/WorkbenchStateOwnershipEngine';
import { FeatureNode } from '../history/FeatureNode';
import {
  FeatureType,
  FEATURE_CAPABILITIES,
  CanonicalParameterSet,
  TopologyReference
} from '../history/FeatureDefinition';
import { EngineeringHashChain } from '../../evidence/EngineeringHashChain';

export interface ExecutionResult {
  success: boolean;
  status: 'SUCCESS' | 'FAILED' | 'REJECTED_BY_TRUTH_GATE' | 'BYPASSED';
  documentId: string;
  documentRevision: number | string;
  actionId: string;
  featureId?: string;
  geometryChanged?: boolean;
  topologyChanged?: boolean;
  verificationStatus?: 'VALID' | 'INVALID' | 'UNPROVEN';
  evidenceId?: string;
  error?: string;
}

export interface AddFeatureInput {
  id?: string;
  name: string;
  type: string;
  parameters?: Record<string, unknown> | unknown[];
  dependencyIds?: string[];
  parentId?: string;
  inputReferences?: TopologyReference[];
  provenance?: {
    algorithm: string;
    timestamp: number;
    evidenceIds: string[];
  };
}

export interface DesignTreeNode {
  id: string;
  name: string;
  type: string;
  visible: boolean;
  active: boolean;
  suppressed?: boolean;
  evidenceHash: string;
}

export interface DerivedFeatureHistoryItem {
  id: string;
  featureId: string;
  type: string;
  name: string;
  parameters: Record<string, unknown>;
  suppressed: boolean;
  regenerationStatus: string;
  state: string;
  validationStatus: string;
  evidenceHash: string;
  active: boolean;
  dependencies: string[];
  parentId?: string;
}

const KERNEL_FEATURE_TYPES: ReadonlySet<string> = new Set(Object.keys(FEATURE_CAPABILITIES));

function parseRevisionNumber(rev: number | string | undefined): number {
  if (typeof rev === 'number' && Number.isFinite(rev)) return rev;
  if (typeof rev === 'string') {
    const parsed = parseInt(rev, 10);
    return Number.isFinite(parsed) ? parsed : 1;
  }
  return 1;
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export class CanonicalDocumentUIAdapter {
  /**
   * Dispatches a parametric sketch action (creating or modifying segments/points).
   * Maps 2D user coords directly to the canonical EngineeringDocument sketch parameters.
   */
  public static executeSketchAction(
    doc: EngineeringDocument,
    sketchEnts: unknown[],
    depth: number,
    options?: ExtrudeActionOptions
  ): { result: ExecutionResult; evaluation?: DocumentEvaluationResult } {
    const toolId = 'SKETCH_LINE';
    const gate = CapabilityTruthGate.resolve(toolId);

    if (gate.truthState === 'NOT_SUPPORTED' || gate.truthState === 'UNAVAILABLE') {
      return {
        result: {
          success: false,
          status: 'REJECTED_BY_TRUTH_GATE',
          documentId: doc.documentId,
          documentRevision: doc.revision,
          actionId: `ACT_SKETCH_${Date.now()}`,
          error: gate.explanation
        }
      };
    }

    const beforeHash = doc.evaluatedShape ? BRepHasher.computeEvidence(doc.evaluatedShape).geometryHash : undefined;

    try {
      const engine = WorkbenchStateOwnershipEngine.getInstance();
      if (!engine.getCanonicalDocument(doc.documentId)) {
        engine.registerCanonicalDocument(doc);
      }

      let evalResult: DocumentEvaluationResult | undefined;

      const { updatedDoc } = engine.mutateCanonicalDocument(
        doc.documentId,
        (targetDoc) => {
          evalResult = SketchUIIntegration.applyExtrudeAction(targetDoc, sketchEnts, depth, options);
          if (!evalResult.success) {
            throw new Error(evalResult.diagnostics?.join(' | ') || 'Sketch operation failed');
          }
          targetDoc.features = evalResult.document.features;
          targetDoc.sketches = evalResult.document.sketches;
          targetDoc.evaluatedShape = evalResult.document.evaluatedShape;
          targetDoc.evaluatedSolid = evalResult.document.evaluatedSolid;
          targetDoc.derived = evalResult.document.derived;
          targetDoc.evidence = evalResult.document.evidence;
        },
        `Sketch Feature Action: depth=${depth}`,
        'DESIGN'
      );

      if (!evalResult) {
        throw new Error('Sketch evaluation did not produce a result');
      }
      evalResult.document = updatedDoc;

      const afterHash = evalResult.document.evaluatedShape
        ? BRepHasher.computeEvidence(evalResult.document.evaluatedShape).geometryHash
        : undefined;
      const latestEvidence = evalResult.document.evidence?.[evalResult.document.evidence.length - 1];

      const verify = CapabilityTruthGate.verifyExecution(toolId, beforeHash, afterHash, Boolean(latestEvidence));

      return {
        result: {
          success: verify.success,
          status: verify.success ? 'SUCCESS' : 'FAILED',
          documentId: evalResult.document.documentId,
          documentRevision: evalResult.document.revision,
          actionId: `ACT_SKETCH_${Date.now()}`,
          featureId: latestEvidence?.payload?.featuresExecuted ? `FEAT_SKETCH_${Date.now()}` : undefined,
          geometryChanged: beforeHash !== afterHash,
          topologyChanged: beforeHash !== afterHash,
          verificationStatus: latestEvidence?.verdict === 'VALID' ? 'VALID' : 'INVALID',
          evidenceId: latestEvidence?.evidenceId,
          error: verify.success ? undefined : verify.diagnostic
        },
        evaluation: evalResult
      };
    } catch (err: unknown) {
      return {
        result: {
          success: false,
          status: 'FAILED',
          documentId: doc.documentId,
          documentRevision: doc.revision,
          actionId: `ACT_SKETCH_${Date.now()}`,
          error: getErrorMessage(err)
        }
      };
    }
  }

  /**
   * Dispatches a 3D solid extrusion feature intent.
   * Modifies the parametric history of the single source of truth document.
   */
  public static executeExtrudeAction(
    doc: EngineeringDocument,
    sketchEnts: unknown[],
    depth: number,
    options?: ExtrudeActionOptions
  ): { result: ExecutionResult; evaluation?: DocumentEvaluationResult } {
    const toolId = 'FEATURE_EXTRUDE';
    const gate = CapabilityTruthGate.resolve(toolId);

    if (gate.truthState === 'NOT_SUPPORTED' || gate.truthState === 'UNAVAILABLE') {
      return {
        result: {
          success: false,
          status: 'REJECTED_BY_TRUTH_GATE',
          documentId: doc.documentId,
          documentRevision: doc.revision,
          actionId: `ACT_EXTRUDE_${Date.now()}`,
          error: gate.explanation
        }
      };
    }

    const beforeHash = doc.evaluatedShape ? BRepHasher.computeEvidence(doc.evaluatedShape).geometryHash : undefined;

    try {
      const engine = WorkbenchStateOwnershipEngine.getInstance();
      if (!engine.getCanonicalDocument(doc.documentId)) {
        engine.registerCanonicalDocument(doc);
      }

      let evalResult: DocumentEvaluationResult | undefined;

      const { updatedDoc } = engine.mutateCanonicalDocument(
        doc.documentId,
        (targetDoc) => {
          evalResult = SketchUIIntegration.applyExtrudeAction(targetDoc, sketchEnts, depth, options);
          if (!evalResult.success) {
            throw new Error(evalResult.diagnostics?.join(' | ') || 'Extrude operation failed');
          }
          targetDoc.features = evalResult.document.features;
          targetDoc.sketches = evalResult.document.sketches;
          targetDoc.evaluatedShape = evalResult.document.evaluatedShape;
          targetDoc.evaluatedSolid = evalResult.document.evaluatedSolid;
          targetDoc.derived = evalResult.document.derived;
          targetDoc.evidence = evalResult.document.evidence;
        },
        `Extrude Feature: depth=${depth}`,
        'DESIGN'
      );

      if (!evalResult) {
        throw new Error('Extrude evaluation did not produce a result');
      }
      evalResult.document = updatedDoc;

      const afterHash = evalResult.document.evaluatedShape
        ? BRepHasher.computeEvidence(evalResult.document.evaluatedShape).geometryHash
        : undefined;
      const latestEvidence = evalResult.document.evidence?.[evalResult.document.evidence.length - 1];

      const verify = CapabilityTruthGate.verifyExecution(toolId, beforeHash, afterHash, Boolean(latestEvidence));

      return {
        result: {
          success: verify.success,
          status: verify.success ? 'SUCCESS' : 'FAILED',
          documentId: evalResult.document.documentId,
          documentRevision: evalResult.document.revision,
          actionId: `ACT_EXTRUDE_${Date.now()}`,
          featureId: latestEvidence?.payload?.featuresExecuted ? `F_EXTRUDE_${Date.now()}` : undefined,
          geometryChanged: beforeHash !== afterHash,
          topologyChanged: beforeHash !== afterHash,
          verificationStatus: latestEvidence?.verdict === 'VALID' ? 'VALID' : 'INVALID',
          evidenceId: latestEvidence?.evidenceId,
          error: verify.success ? undefined : verify.diagnostic
        },
        evaluation: evalResult
      };
    } catch (err: unknown) {
      return {
        result: {
          success: false,
          status: 'FAILED',
          documentId: doc.documentId,
          documentRevision: doc.revision,
          actionId: `ACT_EXTRUDE_${Date.now()}`,
          error: getErrorMessage(err)
        }
      };
    }
  }

  /**
   * Dispatches an assembly intent to modify instances or mates.
   */
  public static executeAssemblyAction(
    doc: EngineeringDocument,
    action: AssemblyIntentAction,
    resolver: IDocumentResolver
  ): { result: ExecutionResult; evaluation?: DocumentEvaluationResult } {
    const toolId = 'ASSEMBLY_MATE_COINCIDENT';
    const gate = CapabilityTruthGate.resolve(toolId);

    if (gate.truthState === 'NOT_SUPPORTED' || gate.truthState === 'UNAVAILABLE') {
      return {
        result: {
          success: false,
          status: 'REJECTED_BY_TRUTH_GATE',
          documentId: doc.documentId,
          documentRevision: doc.revision,
          actionId: `ACT_ASSY_${Date.now()}`,
          error: gate.explanation
        }
      };
    }

    try {
      const engine = WorkbenchStateOwnershipEngine.getInstance();
      if (!engine.getCanonicalDocument(doc.documentId)) {
        engine.registerCanonicalDocument(doc);
      }

      let evalResult: DocumentEvaluationResult | undefined;

      const { updatedDoc } = engine.mutateCanonicalDocument(
        doc.documentId,
        (targetDoc) => {
          const resDoc = AssemblyIntentMutator.apply(targetDoc, action);
          targetDoc.assembly = resDoc.assembly;
          evalResult = DocumentEvaluator.evaluate(targetDoc, {
            generateMesh: true,
            context: { resolver }
          });
          if (!evalResult.success) {
            throw new Error(evalResult.diagnostics?.join(' | ') || 'Assembly evaluation failed');
          }
          targetDoc.evaluatedShape = evalResult.document.evaluatedShape;
          targetDoc.evaluatedSolid = evalResult.document.evaluatedSolid;
          targetDoc.derived = evalResult.document.derived;
          targetDoc.evidence = evalResult.document.evidence;
        },
        `Assembly Action: ${action.type || 'MATE'}`,
        'ASSEMBLY_WORKBENCH'
      );

      if (!evalResult) {
        throw new Error('Assembly evaluation did not produce a result');
      }
      evalResult.document = updatedDoc;

      const latestEvidence = evalResult.document.evidence?.[evalResult.document.evidence.length - 1];

      return {
        result: {
          success: true,
          status: 'SUCCESS',
          documentId: evalResult.document.documentId,
          documentRevision: evalResult.document.revision,
          actionId: `ACT_ASSY_${Date.now()}`,
          verificationStatus: 'VALID',
          evidenceId: latestEvidence?.evidenceId,
          geometryChanged: false,
          topologyChanged: false
        },
        evaluation: evalResult
      };
    } catch (err: unknown) {
      return {
        result: {
          success: false,
          status: 'FAILED',
          documentId: doc.documentId,
          documentRevision: doc.revision,
          actionId: `ACT_ASSY_${Date.now()}`,
          error: getErrorMessage(err)
        }
      };
    }
  }

  /**
   * Bypassed command handler for unavailable tools.
   * Reports truthful unavailable status without creating fake UI states.
   */
  public static executeBypassedAction(toolId: string, docId: string): ExecutionResult {
    const gate = CapabilityTruthGate.resolve(toolId);
    return {
      success: false,
      status: 'BYPASSED',
      documentId: docId,
      documentRevision: 1,
      actionId: `ACT_BYPASS_${Date.now()}`,
      error: gate.explanation
    };
  }

  /**
   * Adds a feature to the canonical document.
   * For executable CAD kernel FeatureTypes, constructs a canonical FeatureNode and enforces atomic
   * rollback if evaluation fails. Non-kernel annotation entries (e.g. MOLD/FEATURE/SURFACE tool logs)
   * retain structured annotation behavior cleanly without fabricating FeatureNode provenance.
   */
  public static executeAddFeature(
    doc: EngineeringDocument,
    featureData: AddFeatureInput
  ): { result: ExecutionResult; evaluation?: DocumentEvaluationResult } {
    const existingFeatures = doc.features || [];
    const nextSequence = existingFeatures.length + 1;
    const isExecutableKernelFeature = KERNEL_FEATURE_TYPES.has(featureData.type);

    const { canonicalHash: idDigest } = EngineeringHashChain.computeCanonicalHash({
      documentId: doc.documentId,
      sequence: nextSequence,
      type: featureData.type,
      name: featureData.name,
      parameters: featureData.parameters ?? {}
    });
    const deterministicFeatureId =
      featureData.id || `FEAT-${featureData.type}-${idDigest.substring(0, 10).toUpperCase()}`;

    const engine = WorkbenchStateOwnershipEngine.getInstance();
    if (!engine.getCanonicalDocument(doc.documentId)) {
      engine.registerCanonicalDocument(doc);
    }

    if (isExecutableKernelFeature) {
      const normalizedParams: CanonicalParameterSet =
        featureData.parameters && typeof featureData.parameters === 'object' && !Array.isArray(featureData.parameters)
          ? (JSON.parse(JSON.stringify(featureData.parameters)) as CanonicalParameterSet)
          : ({} as CanonicalParameterSet);
      const depIds = featureData.dependencyIds ? [...featureData.dependencyIds] : [];
      const inputRefs = featureData.inputReferences ? [...featureData.inputReferences] : [];

      const featureNode = new FeatureNode({
        id: deterministicFeatureId,
        documentId: doc.documentId,
        type: featureData.type as FeatureType,
        name: featureData.name,
        sequence: nextSequence,
        dependencyIds: depIds,
        parentId: featureData.parentId,
        definition: {
          type: featureData.type as FeatureType,
          name: featureData.name,
          parameters: normalizedParams,
          inputReferences: inputRefs,
          dependencyIds: depIds,
          ...(featureData.parentId ? { parentId: featureData.parentId } : {})
        }
      });

      let failedEvaluation: DocumentEvaluationResult | undefined;
      let commitEvaluation: DocumentEvaluationResult | undefined;

      try {
        const { updatedDoc } = engine.mutateCanonicalDocument(
          doc.documentId,
          (targetDoc) => {
            const revBefore = parseRevisionNumber(targetDoc.revision);
            targetDoc.revision = revBefore + 1;
            targetDoc.features = [...(targetDoc.features || []), featureNode];
            const evalRes = DocumentEvaluator.evaluate(targetDoc);
            if (!evalRes.success) {
              failedEvaluation = evalRes;
              throw new Error(evalRes.diagnostics?.join(' | ') || `Feature '${deterministicFeatureId}' evaluation failed`);
            }
            commitEvaluation = evalRes;
            targetDoc.revision = revBefore;
          },
          `Add Canonical Feature: ${featureNode.name} (${featureNode.type})`,
          'FEATURE_TREE_WORKBENCH'
        );

        if (commitEvaluation) {
          commitEvaluation.document = updatedDoc;
        }
        const latestEvidence = updatedDoc.evidence?.[updatedDoc.evidence.length - 1];

        return {
          result: {
            success: true,
            status: 'SUCCESS',
            documentId: updatedDoc.documentId,
            documentRevision: updatedDoc.revision,
            actionId: `ACT_ADD_FEAT_${deterministicFeatureId}`,
            featureId: featureNode.id,
            geometryChanged: true,
            topologyChanged: true,
            verificationStatus: latestEvidence?.verdict === 'VALID' ? 'VALID' : 'INVALID',
            evidenceId: latestEvidence?.evidenceId
          },
          evaluation: commitEvaluation
        };
      } catch (err: unknown) {
        return {
          result: {
            success: false,
            status: 'FAILED',
            documentId: doc.documentId,
            documentRevision: doc.revision,
            actionId: `ACT_ADD_FEAT_${deterministicFeatureId}`,
            featureId: deterministicFeatureId,
            verificationStatus: 'INVALID',
            error: getErrorMessage(err)
          },
          evaluation: failedEvaluation
        };
      }
    }

    const annotationFeature: CADFeature = {
      id: deterministicFeatureId,
      featureId: deterministicFeatureId,
      name: featureData.name,
      type: featureData.type,
      parameters:
        featureData.parameters && typeof featureData.parameters === 'object' && !Array.isArray(featureData.parameters)
          ? (featureData.parameters as Record<string, unknown>)
          : {},
      dependencies: [],
      references: [],
      status: 'RECONSTRUCTED',
      confidence: 'HIGH',
      isSuppressed: false,
      provenance: featureData.provenance || {
        algorithm: 'UI_MANUAL',
        timestamp: 0,
        evidenceIds: []
      }
    };

    const { updatedDoc } = engine.mutateCanonicalDocument(
      doc.documentId,
      (targetDoc) => {
        targetDoc.features = [...(targetDoc.features || []), annotationFeature];
      },
      `Add Feature: ${annotationFeature.name} (${annotationFeature.type})`,
      'FEATURE_TREE_WORKBENCH'
    );

    const evaluation = DocumentEvaluator.evaluate(updatedDoc);

    return {
      result: {
        success: true,
        status: 'SUCCESS',
        documentId: updatedDoc.documentId,
        documentRevision: updatedDoc.revision,
        actionId: `ACT_ADD_FEAT_${deterministicFeatureId}`,
        featureId: annotationFeature.id
      },
      evaluation
    };
  }

  /**
   * Derives a UI-compatible Design Tree from the canonical EngineeringDocument.
   * This ensures the UI reflects the actual feature history and parameters.
   */
  public static getDerivedDesignTree(doc: EngineeringDocument): DesignTreeNode[] {
    const tree: DesignTreeNode[] = [];

    tree.push({ id: 'BASE_MAT', name: 'Material: (Not Specified)', type: 'MATERIAL', visible: true, active: false, evidenceHash: 'EPC-MAT-0000' });
    tree.push({ id: 'BASE_XY', name: 'Front Plane (XY)', type: 'PLANE', visible: true, active: false, evidenceHash: 'EPC-PLN-001A' });
    tree.push({ id: 'BASE_XZ', name: 'Top Plane (XZ)', type: 'PLANE', visible: true, active: false, evidenceHash: 'EPC-PLN-002B' });
    tree.push({ id: 'BASE_YZ', name: 'Right Plane (YZ)', type: 'PLANE', visible: true, active: false, evidenceHash: 'EPC-PLN-003C' });
    tree.push({ id: 'BASE_ORG', name: 'Origin (0,0,0)', type: 'ORIGIN', visible: true, active: false, evidenceHash: 'EPC-ORG-0000' });

    if (doc.sketches) {
      doc.sketches.forEach(sketch => {
        tree.push({
          id: sketch.id,
          name: sketch.name || sketch.id,
          type: 'SKETCH',
          visible: true,
          active: false,
          evidenceHash: `EPC-SKT-${sketch.id.substring(0, 4)}`
        });
      });
    }

    if (doc.features) {
      doc.features.forEach((rawFeat: CADFeature) => {
        const featRecord = rawFeat as Record<string, unknown>;
        const defHash = typeof featRecord.definitionHash === 'string' ? featRecord.definitionHash : undefined;
        tree.push({
          id: rawFeat.id || rawFeat.featureId || 'FEAT_UNKNOWN',
          name: rawFeat.name || rawFeat.type,
          type: 'FEATURE',
          visible: true,
          active: false,
          suppressed: Boolean(rawFeat.suppressed),
          evidenceHash: defHash ? `EPC-FEAT-${defHash.substring(0, 4)}` : 'EPC-FEAT-UNKNOWN'
        });
      });
    }

    return tree;
  }

  /**
   * Derives the Canonical Feature Tree from the engineering document.
   * This is the single source of truth for the Feature History UI.
   */
  public static getDerivedFeatureHistory(doc: EngineeringDocument): DerivedFeatureHistoryItem[] {
    if (!doc.features) return [];

    return doc.features.map((rawFeat: CADFeature) => {
      const featureRecord = rawFeat as Record<string, unknown>;
      const featureId = rawFeat.featureId || rawFeat.id;
      const type = rawFeat.type || 'UNKNOWN';
      const name = rawFeat.name || `${type}_${featureId.substring(0, 4)}`;
      const defObj =
        featureRecord.definition && typeof featureRecord.definition === 'object' && !Array.isArray(featureRecord.definition)
          ? (featureRecord.definition as Record<string, unknown>)
          : undefined;
      const rawParams = rawFeat.parameters || (defObj?.parameters as Record<string, unknown> | undefined) || {};
      const parameters =
        rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams)
          ? (rawParams as Record<string, unknown>)
          : {};
      const suppressed = rawFeat.suppressed ?? false;
      const regenerationStatus =
        typeof featureRecord.regenerationStatus === 'string' ? featureRecord.regenerationStatus : 'PENDING';
      const state = typeof featureRecord.state === 'string' ? featureRecord.state : 'DEFINED';
      const validationStatus =
        typeof featureRecord.status === 'string' ? featureRecord.status : (state === 'VALID' ? 'VALID' : 'DIRTY');

      const defHash = typeof featureRecord.definitionHash === 'string' ? featureRecord.definitionHash : undefined;
      const evidenceHash = defHash
        ? `EPC-FEAT-${defHash.substring(0, 6).toUpperCase()}`
        : `EPC-FEAT-${featureId.substring(0, 4).toUpperCase()}`;

      const deps = Array.isArray(featureRecord.dependencyIds)
        ? (featureRecord.dependencyIds.filter((d): d is string => typeof d === 'string'))
        : (Array.isArray(featureRecord.parents)
            ? featureRecord.parents.filter((d): d is string => typeof d === 'string')
            : []);

      return {
        id: featureId,
        featureId,
        type,
        name,
        parameters,
        suppressed,
        regenerationStatus,
        state,
        validationStatus,
        evidenceHash,
        active: false,
        dependencies: deps,
        parentId: typeof featureRecord.parentId === 'string' ? featureRecord.parentId : undefined
      };
    });
  }

  /**
   * Toggles the suppression state of a canonical feature with atomic rollback on evaluation failure.
   */
  public static executeSuppressFeature(
    doc: EngineeringDocument,
    featureId: string
  ): { result: ExecutionResult; evaluation?: DocumentEvaluationResult } {
    const feature = doc.features?.find((f: CADFeature) => (f.featureId || f.id) === featureId);
    if (!feature) {
      return {
        result: {
          success: false,
          status: 'FAILED',
          documentId: doc.documentId,
          documentRevision: doc.revision,
          actionId: `ACT_SUPPRESS_${featureId}`,
          error: 'Feature not found'
        }
      };
    }

    const engine = WorkbenchStateOwnershipEngine.getInstance();
    if (!engine.getCanonicalDocument(doc.documentId)) {
      engine.registerCanonicalDocument(doc);
    }

    let evalResult: DocumentEvaluationResult | undefined;

    try {
      const { updatedDoc } = engine.mutateCanonicalDocument(
        doc.documentId,
        (targetDoc) => {
          const revBefore = parseRevisionNumber(targetDoc.revision);
          const nextRev = revBefore + 1;
          targetDoc.features = (targetDoc.features || []).map((rawFeat: CADFeature): CADFeature => {
            const fObj = rawFeat as Record<string, unknown>;
            const id = rawFeat.featureId || rawFeat.id;
            if (id === featureId) {
              if (rawFeat instanceof FeatureNode) {
                rawFeat.suppressed = !rawFeat.suppressed;
                rawFeat.invalidateOutput('SUPPRESSION_TOGGLED', 'SUPERSEDED', nextRev);
                rawFeat.state = rawFeat.suppressed ? 'SUPPRESSED' : 'STALE';
                rawFeat.status = 'DIRTY';
                rawFeat.regenerationStatus = rawFeat.suppressed ? 'SKIPPED' : 'PENDING';
                return rawFeat;
              }
              if (
                typeof fObj.definitionHash === 'string' &&
                fObj.definitionHash.trim().length > 0 &&
                fObj.definition &&
                typeof fObj.definition === 'object'
              ) {
                const node = FeatureNode.rehydrate(fObj, targetDoc.documentId);
                node.suppressed = !node.suppressed;
                node.invalidateOutput('SUPPRESSION_TOGGLED', 'SUPERSEDED', nextRev);
                node.state = node.suppressed ? 'SUPPRESSED' : 'STALE';
                node.status = 'DIRTY';
                node.regenerationStatus = node.suppressed ? 'SKIPPED' : 'PENDING';
                return node;
              }
              return { ...rawFeat, suppressed: !Boolean(rawFeat.suppressed) };
            }
            return rawFeat;
          });

          targetDoc.revision = nextRev;
          evalResult = DocumentEvaluator.evaluate(targetDoc);
          if (!evalResult.success) {
            throw new Error(evalResult.diagnostics?.join(' | ') || `Suppression evaluation failed for '${featureId}'`);
          }
          targetDoc.revision = revBefore;
        },
        `Toggle Suppression: Feature ${featureId}`,
        'FEATURE_TREE_WORKBENCH'
      );

      if (evalResult) {
        evalResult.document = updatedDoc;
      }

      return {
        result: {
          success: true,
          status: 'SUCCESS',
          documentId: updatedDoc.documentId,
          documentRevision: updatedDoc.revision,
          actionId: `ACT_SUPPRESS_${featureId}`,
          featureId,
          geometryChanged: true,
          topologyChanged: true
        },
        evaluation: evalResult
      };
    } catch (err: unknown) {
      return {
        result: {
          success: false,
          status: 'FAILED',
          documentId: doc.documentId,
          documentRevision: doc.revision,
          actionId: `ACT_SUPPRESS_${featureId}`,
          featureId,
          error: getErrorMessage(err)
        },
        evaluation: evalResult
      };
    }
  }

  /**
   * Deletes a feature from the canonical history with atomic rollback on evaluation failure.
   */
  public static executeDeleteFeature(
    doc: EngineeringDocument,
    featureId: string
  ): { result: ExecutionResult; evaluation?: DocumentEvaluationResult } {
    const exists = (doc.features || []).some((f: CADFeature) => (f.featureId || f.id) === featureId);
    if (!exists) {
      return {
        result: {
          success: false,
          status: 'FAILED',
          documentId: doc.documentId,
          documentRevision: doc.revision,
          actionId: `ACT_DELETE_${featureId}`,
          error: 'Feature not found'
        }
      };
    }

    const engine = WorkbenchStateOwnershipEngine.getInstance();
    if (!engine.getCanonicalDocument(doc.documentId)) {
      engine.registerCanonicalDocument(doc);
    }

    let evalResult: DocumentEvaluationResult | undefined;

    try {
      const { updatedDoc } = engine.mutateCanonicalDocument(
        doc.documentId,
        (targetDoc) => {
          const revBefore = parseRevisionNumber(targetDoc.revision);
          const nextRev = revBefore + 1;
          targetDoc.features = (targetDoc.features || []).filter(
            (f: CADFeature) => (f.featureId || f.id) !== featureId
          );
          targetDoc.revision = nextRev;
          evalResult = DocumentEvaluator.evaluate(targetDoc);
          if (!evalResult.success) {
            throw new Error(evalResult.diagnostics?.join(' | ') || `Delete feature '${featureId}' broke dependent evaluation`);
          }
          targetDoc.revision = revBefore;
        },
        `Delete Feature: ${featureId}`,
        'FEATURE_TREE_WORKBENCH'
      );

      if (evalResult) {
        evalResult.document = updatedDoc;
      }

      return {
        result: {
          success: true,
          status: 'SUCCESS',
          documentId: updatedDoc.documentId,
          documentRevision: updatedDoc.revision,
          actionId: `ACT_DELETE_${featureId}`,
          geometryChanged: true,
          topologyChanged: true
        },
        evaluation: evalResult
      };
    } catch (err: unknown) {
      return {
        result: {
          success: false,
          status: 'FAILED',
          documentId: doc.documentId,
          documentRevision: doc.revision,
          actionId: `ACT_DELETE_${featureId}`,
          featureId,
          error: getErrorMessage(err)
        },
        evaluation: evalResult
      };
    }
  }

  /**
   * Updates a specific parameter of a canonical feature with atomic rollback on regeneration failure.
   */
  public static executeUpdateFeatureParameter(
    doc: EngineeringDocument,
    featureId: string,
    paramId: string,
    newValue: unknown
  ): { result: ExecutionResult; evaluation?: DocumentEvaluationResult } {
    const feature = (doc.features || []).find((f: CADFeature) => (f.featureId || f.id) === featureId);
    if (!feature) {
      return {
        result: {
          success: false,
          status: 'FAILED',
          documentId: doc.documentId,
          documentRevision: doc.revision,
          actionId: `ACT_UPDATE_PARAM_${featureId}_${paramId}`,
          error: 'Feature not found'
        }
      };
    }

    const engine = WorkbenchStateOwnershipEngine.getInstance();
    if (!engine.getCanonicalDocument(doc.documentId)) {
      engine.registerCanonicalDocument(doc);
    }

    let evalResult: DocumentEvaluationResult | undefined;

    try {
      const { updatedDoc } = engine.mutateCanonicalDocument(
        doc.documentId,
        (targetDoc) => {
          if (Array.isArray(targetDoc.features)) {
            targetDoc.features = targetDoc.features.map((rawFeat: CADFeature): CADFeature => {
              if (rawFeat instanceof FeatureNode) {
                return rawFeat;
              }
              const fObj = rawFeat as Record<string, unknown>;
              if (
                typeof fObj.definitionHash === 'string' &&
                fObj.definitionHash.trim().length > 0 &&
                fObj.definition &&
                typeof fObj.definition === 'object'
              ) {
                return FeatureNode.rehydrate(fObj, targetDoc.documentId);
              }
              return rawFeat;
            });
          }

          const revBefore = parseRevisionNumber(targetDoc.revision);
          DocumentEvaluator.updateFeatureParameters(targetDoc, featureId, { [paramId]: newValue });
          evalResult = DocumentEvaluator.evaluate(targetDoc);
          if (!evalResult.success) {
            throw new Error(
              evalResult.diagnostics?.join(' | ') || `Parameter update ${paramId}=${String(newValue)} failed evaluation`
            );
          }
          targetDoc.revision = revBefore;
          if (targetDoc.derived) {
            targetDoc.derived.evaluatedRevision = revBefore + 1;
          }
        },
        `Update Parameter ${paramId} on Feature ${featureId}`,
        'PARAMETRIC_WORKBENCH'
      );

      if (evalResult) {
        evalResult.document = updatedDoc;
      }

      return {
        result: {
          success: true,
          status: 'SUCCESS',
          documentId: updatedDoc.documentId,
          documentRevision: updatedDoc.revision,
          actionId: `ACT_UPDATE_PARAM_${featureId}_${paramId}`,
          featureId,
          geometryChanged: true,
          topologyChanged: true
        },
        evaluation: evalResult
      };
    } catch (err: unknown) {
      return {
        result: {
          success: false,
          status: 'FAILED',
          documentId: doc.documentId,
          documentRevision: doc.revision,
          actionId: `ACT_UPDATE_PARAM_${featureId}_${paramId}`,
          featureId,
          verificationStatus: 'INVALID',
          error: getErrorMessage(err)
        },
        evaluation: evalResult
      };
    }
  }
}
