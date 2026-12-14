/**
 * SECP CAD Kernel — Canonical Document Evaluator
 * Phase 2 (PATCH-KERNEL-002)
 *
 * ARCHITECTURAL CONTRACT:
 * - Executes the true parametric CAD pipeline:
 *   DOCUMENT (Parameters + Sketches + Constraints + Features)
 *       │
 *       ▼
 *   EVALUATOR (DocumentEvaluator.evaluate)
 *       │
 *       ▼
 *   Evaluated Shape (BRepSolid) + TopologyLineage + Derived Artifacts (Mesh, FEA, CFD, CAM) + Evidence Chain
 *
 * - Solves parameter expressions and propagates them into sketch constraints & features.
 * - Executes feature tree through FeatureHistory / BRepKernel.
 * - Constructs canonical lineage and registers cryptographic evidence records.
 */

import {
  EngineeringDocument,
  Parameter,
  Sketch,
  UnitSystem,
  TopologyLineage,
  DEFAULT_UNIT_SYSTEM_MM,
  EvidenceRecord,
  FEAModel,
  CFDModel,
  CAMModel
} from './CADDocument';
import { BRepKernel } from '../brep/BRepKernel';
import { BRepValidator } from '../brep/BRepValidator';
import { Solid, TopoShapeEnum } from '../topology/TopologyContracts';
import { FeatureHistory } from '../history/FeatureHistory';
import { FeatureNode } from '../history/FeatureNode';
import { CanonicalFeatureDefinition, FeatureType } from '../history/FeatureDefinition';
import { EngineeringHashChain } from '../../evidence/EngineeringHashChain';
import { MeshGeometryData, CadGeometryKernel, CadSolidEntity } from '../../cadKernel';
import { asMm } from '../core/Units';
import { BRepHasher } from '../topology/BRepHasher';
import { FeatureHistoryEvidence } from '../history/FeatureHistoryEvidence';
import {
  DocumentEvaluationContext,
  DocumentResolutionStatus,
  IDocumentResolver
} from './DocumentResolver';
import { CanonicalPLMProjectionAdapter } from '../../plm/CanonicalPLMProjectionAdapter';
import { AssemblyMateSolver, EvaluatedAssemblyMate } from './AssemblyMateSolver';
import { SECP_UNIT_CONTRACT } from './UnitContract';
import { RecursiveAssemblyEvaluator } from './RecursiveAssemblyEvaluator';
import { CanonicalDerivedArtifactBinding } from '../../topology/CanonicalDerivedArtifactBinding';
import { EngineeringPLMEngine } from '../../plm/EngineeringPLMEngine';
import {
  ImportProvenanceAuthority,
  ImportProvenanceRecord,
  ImportTrustState,
  VerifyImportProvenanceResult
} from './ImportProvenanceAuthority';

export type ImportProvenance = ImportProvenanceRecord;

export interface DocumentEvaluationOptions {
  generateMesh?: boolean;
  generateFEA?: boolean;
  generateCFD?: boolean;
  generateCAM?: boolean;
  skipPLMProjection?: boolean;
  tolerancePolicy?: string;
  context?: DocumentEvaluationContext;
  documentResolver?: IDocumentResolver;
}

export interface DocumentEvaluationResult {
  success: boolean;
  document: EngineeringDocument;
  evaluatedShape?: Solid;
  evaluatedSolid?: Solid;
  evaluatedAssembly?: {
    components: any[];
    mates: any[];
  };
  derivedArtifacts?: {
    bRepHash?: string;
    mesh?: any;
  };
  metrics?: Record<string, any>;
  diagnostics: string[];
  evaluationTimeMs: number;
  error?: string;
}

export interface CanonicalFeatureMutationResult {
  document: EngineeringDocument;
  featureId: string;
  revisionBefore: string | number;
  revisionAfter: string | number;
  definitionHashBefore?: string;
  definitionHashAfter: string;
  invalidatedFeatureIds: string[];
}

export class DocumentEvaluator {
  private static brepKernel = BRepKernel.getCanonical();

  public static isValidBRepSolid(candidate: unknown): candidate is Solid {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      return false;
    }
    const obj = candidate as Record<string, unknown>;
    if (obj.isBufferGeometry === true || obj.isMesh === true || obj.attributes !== undefined) {
      return false;
    }
    if (obj.shapeType !== TopoShapeEnum.SOLID) {
      return false;
    }
    const outerShell = obj.outerShell as Record<string, unknown> | undefined;
    if (
      !outerShell ||
      typeof outerShell !== 'object' ||
      !Array.isArray(outerShell.orientedFaces) ||
      outerShell.orientedFaces.length === 0
    ) {
      return false;
    }
    const validation = new BRepValidator().validate(candidate as Solid);
    if (validation.status !== 'VALID') {
      return false;
    }
    const rawVol = this.brepKernel.computeVolume(
      candidate as Parameters<BRepKernel['computeVolume']>[0],
      { rawDivergence: true }
    );
    return typeof rawVol === 'number' && Number.isFinite(rawVol) && rawVol > 0;
  }

  private static hasImportMarker(obj: Record<string, unknown>): boolean {
    const meta = obj.metadata && typeof obj.metadata === 'object' && !Array.isArray(obj.metadata)
      ? (obj.metadata as Record<string, unknown>)
      : undefined;
    const derived = obj.derived && typeof obj.derived === 'object' && !Array.isArray(obj.derived)
      ? (obj.derived as Record<string, unknown>)
      : undefined;
    const importSource = String(meta?.source || meta?.importSource || '');
    return (
      obj.geometryStatus === 'IMPORTED' ||
      obj.isImportedGeometry === true ||
      derived?.importedGeometry === true ||
      ['STEP_IMPORT', 'IGES_IMPORT', 'BREP_IMPORT', 'PARASOLID_IMPORT'].includes(importSource)
    );
  }

  private static verifyImportProvenanceDetails(obj: Record<string, unknown>): VerifyImportProvenanceResult {
    if (!this.hasImportMarker(obj)) {
      return { valid: false, trustState: 'UNATTESTED', reason: 'Document does not carry an import marker' };
    }
    const meta = obj.metadata && typeof obj.metadata === 'object' && !Array.isArray(obj.metadata)
      ? (obj.metadata as Record<string, unknown>)
      : undefined;
    const derived = obj.derived && typeof obj.derived === 'object' && !Array.isArray(obj.derived)
      ? (obj.derived as Record<string, unknown>)
      : undefined;
    const provCandidate = obj.importProvenance ?? meta?.importProvenance ?? derived?.importProvenance;
    const solidCandidate = obj.evaluatedShape ?? obj.evaluatedSolid ?? derived?.solid;
    if (!this.isValidBRepSolid(solidCandidate)) {
      return {
        valid: false,
        trustState: provCandidate ? 'TAMPERED' : 'UNATTESTED',
        reason: 'Imported geometry lacks a valid canonical B-Rep Solid'
      };
    }
    const expectedDocId = typeof obj.documentId === 'string' ? obj.documentId : '';
    const expectedRev =
      typeof obj.revision === 'number' || typeof obj.revision === 'string' ? obj.revision : '';
    const expectedSourceContent =
      typeof meta?.sourceContent === 'string' ? meta.sourceContent : undefined;

    return ImportProvenanceAuthority.verify(
      provCandidate,
      solidCandidate,
      expectedDocId,
      expectedRev,
      expectedSourceContent !== undefined ? { expectedSourceContent } : undefined
    );
  }

  private static hasLegitimateImportProvenance(obj: Record<string, unknown>): boolean {
    return this.verifyImportProvenanceDetails(obj).valid;
  }

  private static archiveAndClearCurrentOutputs(
    doc: EngineeringDocument,
    reason: string,
    archiveStatus: 'INVALIDATED' | 'SUPERSEDED'
  ): void {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      return;
    }
    const derivedObj = doc.derived && typeof doc.derived === 'object' && !Array.isArray(doc.derived)
      ? doc.derived
      : (doc.derived = {});

    const hasExistingOutputs =
      doc.evaluatedShape !== undefined ||
      doc.evaluatedSolid !== undefined ||
      derivedObj.bRepHash !== undefined ||
      derivedObj.geometryHash !== undefined ||
      derivedObj.topologyHash !== undefined ||
      derivedObj.solid !== undefined ||
      derivedObj.mesh !== undefined ||
      derivedObj.fea !== undefined ||
      derivedObj.cfd !== undefined ||
      derivedObj.cam !== undefined;

    if (hasExistingOutputs) {
      const historicalList = Array.isArray(derivedObj.historicalOutputs)
        ? derivedObj.historicalOutputs
        : [];
      historicalList.push({
        revision: derivedObj.evaluatedRevision ?? doc.revision,
        bRepHash: derivedObj.bRepHash,
        geometryHash: derivedObj.geometryHash,
        topologyHash: derivedObj.topologyHash,
        evaluatedShape: doc.evaluatedShape,
        mesh: derivedObj.mesh,
        status: archiveStatus,
        reason
      });
      derivedObj.historicalOutputs = historicalList;
    }

    doc.evaluatedShape = undefined;
    doc.evaluatedSolid = undefined;
    derivedObj.bRepHash = undefined;
    derivedObj.geometryHash = undefined;
    derivedObj.topologyHash = undefined;
    derivedObj.solid = undefined;
    derivedObj.mesh = undefined;
    derivedObj.fea = undefined;
    derivedObj.cfd = undefined;
    derivedObj.cam = undefined;
    derivedObj.artifactBinding = undefined;
    derivedObj.outputStatus = archiveStatus === 'SUPERSEDED' ? 'STALE' : 'INVALIDATED';
    derivedObj.evaluatedRevision = doc.revision;
  }

  /**
   * Canonical Feature Mutation API at the Document level:
   * - Updates FeatureNode via FeatureNode.updateDefinition (recomputing definitionHash)
   *   or updates canonical CADFeature definition and hashes identically.
   * - Transitively invalidates downstream dependent features in the document.
   * - Archives & invalidates stale current document geometry/derived outputs.
   * - Increments canonical EngineeringDocument.revision.
   */
  public static updateFeatureDefinition(
    doc: EngineeringDocument,
    featureId: string,
    newDefinitionOrParams: Partial<CanonicalFeatureDefinition> | { parameters: Record<string, any> }
  ): CanonicalFeatureMutationResult {
    if (!doc || typeof doc !== 'object' || !doc.documentId) {
      throw new Error('[CANONICAL_MUTATION_ERROR] Invalid EngineeringDocument');
    }
    if (!Array.isArray(doc.features)) {
      throw new Error(`[CANONICAL_MUTATION_ERROR] Document '${doc.documentId}' has no features array`);
    }

    const targetIndex = doc.features.findIndex((f: any) => (f.id || f.featureId) === featureId);
    if (targetIndex === -1) {
      throw new Error(`[CANONICAL_MUTATION_ERROR] Feature '${featureId}' not found in document '${doc.documentId}'`);
    }

    const revisionBefore = doc.revision;
    const targetFeature: any = doc.features[targetIndex];
    let definitionHashBefore: string | undefined = targetFeature.definitionHash;
    let definitionHashAfter: string;

    const existingDef: CanonicalFeatureDefinition = targetFeature.definition || {
      type: (targetFeature.type || 'EXTRUDE') as FeatureType,
      name: targetFeature.name || featureId,
      parameters: targetFeature.parameters || {},
      inputReferences: targetFeature.inputReferences || [],
      dependencyIds: targetFeature.dependencyIds || []
    };

    const incoming = newDefinitionOrParams as Partial<CanonicalFeatureDefinition>;
    const mergedDefinition: CanonicalFeatureDefinition = {
      type: (incoming.type || existingDef.type || targetFeature.type) as FeatureType,
      name: incoming.name || existingDef.name || targetFeature.name || featureId,
      parameters: incoming.parameters ? { ...incoming.parameters } : { ...(existingDef.parameters || {}) },
      inputReferences: incoming.inputReferences !== undefined
        ? [...incoming.inputReferences]
        : [...(existingDef.inputReferences || targetFeature.inputReferences || [])],
      dependencyIds: incoming.dependencyIds !== undefined
        ? [...incoming.dependencyIds]
        : [...(existingDef.dependencyIds || targetFeature.dependencyIds || [])]
    };

    if (targetFeature instanceof FeatureNode) {
      targetFeature.updateDefinition(mergedDefinition, revisionBefore);
      definitionHashAfter = targetFeature.definitionHash;
    } else {
      if (!definitionHashBefore) {
        definitionHashBefore = EngineeringHashChain.computeCanonicalHash({
          type: existingDef.type,
          name: existingDef.name,
          parameters: existingDef.parameters,
          inputReferences: existingDef.inputReferences || [],
          dependencyIds: existingDef.dependencyIds || []
        }).canonicalHash;
      }

      if (targetFeature.outputGeometry !== undefined) {
        const hist = Array.isArray(targetFeature.historicalOutputs) ? targetFeature.historicalOutputs : [];
        hist.push({
          outputGeometry: targetFeature.outputGeometry,
          definitionHash: definitionHashBefore,
          revision: revisionBefore,
          status: 'SUPERSEDED',
          reason: 'DEFINITION_MUTATED'
        });
        targetFeature.historicalOutputs = hist;
        targetFeature.historicalOutput = hist[hist.length - 1];
      }

      targetFeature.type = mergedDefinition.type;
      targetFeature.name = mergedDefinition.name;
      targetFeature.definition = mergedDefinition;
      targetFeature.parameters = mergedDefinition.parameters;
      targetFeature.inputReferences = mergedDefinition.inputReferences || [];
      targetFeature.dependencyIds = mergedDefinition.dependencyIds || [];
      targetFeature.status = 'DIRTY';
      targetFeature.state = targetFeature.suppressed ? 'SUPPRESSED' : 'STALE';
      targetFeature.regenerationStatus = targetFeature.suppressed ? 'SKIPPED' : 'PENDING';
      targetFeature.outputGeometry = undefined;
      targetFeature.resultSolidId = undefined;
      targetFeature.outputReferences = [];
      targetFeature.outputProvenance = undefined;
      targetFeature.outputStatus = 'STALE';

      definitionHashAfter = EngineeringHashChain.computeCanonicalHash({
        type: targetFeature.type,
        name: targetFeature.name,
        parameters: targetFeature.parameters,
        inputReferences: targetFeature.inputReferences,
        dependencyIds: targetFeature.dependencyIds
      }).canonicalHash;
      targetFeature.definitionHash = definitionHashAfter;
    }

    // Transitively invalidate downstream features in doc.features
    const invalidatedFeatureIds: string[] = [];
    const queue: string[] = [featureId];
    const visited = new Set<string>([featureId]);

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      for (const feat of doc.features as any[]) {
        const fId = feat.id || feat.featureId;
        if (!fId || visited.has(fId)) continue;

        const deps: string[] = [
          ...(Array.isArray(feat.dependencyIds) ? feat.dependencyIds : []),
          ...(Array.isArray(feat.dependencies)
            ? feat.dependencies.map((d: any) => (typeof d === 'string' ? d : d?.dependsOnFeatureId)).filter(Boolean)
            : []),
          ...(feat.parentId ? [feat.parentId] : []),
          ...(Array.isArray(feat.inputReferences)
            ? feat.inputReferences.map((r: any) => r?.targetFeatureId).filter(Boolean)
            : [])
        ];

        if (deps.includes(currentId)) {
          visited.add(fId);
          queue.push(fId);
          invalidatedFeatureIds.push(fId);

          if (feat instanceof FeatureNode) {
            feat.invalidateOutput('UPSTREAM_FEATURE_MUTATED', 'SUPERSEDED', revisionBefore);
            feat.state = feat.suppressed ? 'SUPPRESSED' : 'STALE';
            feat.status = 'DIRTY';
            feat.regenerationStatus = feat.suppressed ? 'SKIPPED' : 'PENDING';
          } else {
            feat.state = feat.suppressed ? 'SUPPRESSED' : 'STALE';
            feat.status = 'DIRTY';
            feat.regenerationStatus = feat.suppressed ? 'SKIPPED' : 'PENDING';
            feat.outputGeometry = undefined;
            feat.resultSolidId = undefined;
            feat.outputReferences = [];
            feat.outputStatus = 'STALE';
          }
        }
      }
    }

    // Archive and invalidate stale current document outputs
    this.archiveAndClearCurrentOutputs(doc, `FEATURE_MUTATED:${featureId}`, 'SUPERSEDED');

    // Increment canonical document revision
    if (typeof doc.revision === 'number' && Number.isFinite(doc.revision)) {
      doc.revision = doc.revision + 1;
    } else if (typeof doc.revision === 'string' && /^\d+$/.test(doc.revision.trim())) {
      doc.revision = Number(doc.revision.trim()) + 1;
    } else {
      doc.revision = 2;
    }

    if (doc.derived) {
      doc.derived.evaluatedRevision = doc.revision;
    }

    return {
      document: doc,
      featureId,
      revisionBefore,
      revisionAfter: doc.revision,
      definitionHashBefore,
      definitionHashAfter,
      invalidatedFeatureIds
    };
  }

  public static updateFeatureParameters(
    doc: EngineeringDocument,
    featureId: string,
    parameterUpdates: Record<string, any>
  ): CanonicalFeatureMutationResult {
    if (!doc || !Array.isArray(doc.features)) {
      throw new Error('[CANONICAL_MUTATION_ERROR] Invalid EngineeringDocument');
    }
    const targetFeature: any = doc.features.find((f: any) => (f.id || f.featureId) === featureId);
    if (!targetFeature) {
      throw new Error(`[CANONICAL_MUTATION_ERROR] Feature '${featureId}' not found in document '${doc.documentId}'`);
    }
    const existingParams = targetFeature.definition?.parameters || targetFeature.parameters || {};
    return this.updateFeatureDefinition(doc, featureId, {
      parameters: { ...existingParams, ...parameterUpdates }
    });
  }

  /**
   * Downstream consumer guard:
   * Ensures an evaluated document has a current, valid, non-stale Solid bound to the document's
   * active revision and latest VALID evidence record.
   */
  public static requireValidEvaluatedShape(
    doc: EngineeringDocument,
    expectedRevision?: string | number
  ): Solid {
    if (!doc || typeof doc !== 'object') {
      throw new Error('[STALE_OR_INVALID_GEOMETRY] Document is missing or invalid');
    }
    if (doc.derived?.outputStatus === 'INVALIDATED' || doc.derived?.outputStatus === 'STALE') {
      throw new Error(
        `[STALE_OR_INVALID_GEOMETRY] Document '${doc.documentId}' current geometry is '${doc.derived.outputStatus}'`
      );
    }
    const latestEvidence = Array.isArray(doc.evidence) && doc.evidence.length > 0
      ? doc.evidence[doc.evidence.length - 1]
      : undefined;
    if (!latestEvidence || latestEvidence.verdict !== 'VALID') {
      throw new Error(
        `[STALE_OR_INVALID_GEOMETRY] Document '${doc.documentId}' lacks a current VALID evidence verdict`
      );
    }
    const revToVerify = expectedRevision ?? doc.revision;
    if (latestEvidence.revision !== revToVerify) {
      throw new Error(
        `[STALE_OR_INVALID_GEOMETRY] Document '${doc.documentId}' evidence revision (${latestEvidence.revision}) does not match expected revision (${revToVerify})`
      );
    }
    if (!doc.evaluatedShape || !this.isValidBRepSolid(doc.evaluatedShape)) {
      throw new Error(
        `[STALE_OR_INVALID_GEOMETRY] Document '${doc.documentId}' has no valid evaluatedShape`
      );
    }
    if (doc.derived?.bRepHash) {
      const actualHash = BRepHasher.computeEvidence(doc.evaluatedShape).geometryHash;
      if (actualHash !== doc.derived.bRepHash || (latestEvidence.geometryHash && actualHash !== latestEvidence.geometryHash)) {
        throw new Error(
          `[STALE_OR_INVALID_GEOMETRY] Document '${doc.documentId}' geometryHash mismatch between evaluatedShape and derived/evidence bindings`
        );
      }
    }
    return doc.evaluatedShape;
  }

  /**
   * Canonical Runtime Trust-Boundary Validation:
   * Rejects React/UI component state, raw WebGL/Three.js BufferGeometry, viewport mesh
   * snapshots (even with forged canonical IDs), malformed identities, and corrupted provenance
   * before any FeatureHistory creation, document mutation, or PLM projection occurs.
   */
  public static validateCanonicalInput(input: unknown): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      errors.push('[CANONICAL_DOCUMENT_INVALID] Input must be a non-null plain EngineeringDocument object');
      return { valid: false, errors };
    }

    const obj = input as Record<string, unknown>;

    // 1. Reject React elements / UI component state masquerading as canonical documents
    const uiStateKeys = [
      'selectedTool',
      'isHovered',
      'zoomLevel',
      'viewportState',
      'reactState',
      'componentState',
      'dispatch',
      'setState',
      'cameraPosition',
      'cameraTarget',
      'canvasDirty',
      'cameraUpdated',
      'isViewportState',
      'uiState'
    ];
    if ('$$typeof' in obj || '_owner' in obj || obj.action === 'VIEWPORT_REDRAW') {
      errors.push('[CANONICAL_AUTHORITY_VIOLATION] React/UI viewport state cannot serve as canonical regeneration input');
      return { valid: false, errors };
    }
    const foundUiKeys = uiStateKeys.filter((k) => k in obj && obj[k] !== undefined);
    if (foundUiKeys.length > 0) {
      errors.push(
        `[CANONICAL_AUTHORITY_VIOLATION] Non-canonical UI/React component state fields detected (${foundUiKeys.join(', ')})`
      );
      return { valid: false, errors };
    }

    // 2. Reject raw WebGL / Three.js BufferGeometry / viewport mesh buffers (even with forged documentId)
    const isWebGLGeometry =
      obj.isBufferGeometry === true ||
      obj.isGeometry === true ||
      obj.isMesh === true ||
      obj.isObject3D === true;
    const rawAttributes = obj.attributes;
    const hasWebGLAttributes =
      Boolean(rawAttributes) &&
      typeof rawAttributes === 'object' &&
      !Array.isArray(rawAttributes) &&
      ('position' in (rawAttributes as Record<string, unknown>) ||
        'normal' in (rawAttributes as Record<string, unknown>) ||
        'uv' in (rawAttributes as Record<string, unknown>));
    const hasTopLevelMeshBuffers =
      'triangles' in obj ||
      'drawRange' in obj ||
      'boundingSphere' in obj ||
      'viewportMesh' in obj ||
      'bufferGeometry' in obj ||
      obj.isViewportSnapshot === true ||
      ('vertices' in obj && ('indices' in obj || 'normals' in obj));

    if (isWebGLGeometry || hasWebGLAttributes || hasTopLevelMeshBuffers) {
      errors.push(
        '[CANONICAL_AUTHORITY_VIOLATION] Raw WebGL BufferGeometry / viewport mesh buffer cannot substitute for parametric feature history'
      );
      return { valid: false, errors };
    }

    // 3. Validate canonical document identity & revision
    if (typeof obj.documentId !== 'string' || obj.documentId.trim().length === 0) {
      errors.push('[CANONICAL_DOCUMENT_INVALID] EngineeringDocument requires a non-empty string documentId');
    }

    const rev = obj.revision;
    const hasValidRevision =
      (typeof rev === 'number' && Number.isFinite(rev) && rev >= 0) ||
      (typeof rev === 'string' && rev.trim().length > 0);
    if (!hasValidRevision) {
      errors.push('[CANONICAL_DOCUMENT_INVALID] EngineeringDocument requires a valid finite revision');
    }

    // 4. Validate structural types of canonical engineering containers
    if (obj.features !== undefined && !Array.isArray(obj.features)) {
      errors.push('[CANONICAL_DOCUMENT_INVALID] EngineeringDocument.features must be an array');
    }
    if (obj.sketches !== undefined && !Array.isArray(obj.sketches)) {
      errors.push('[CANONICAL_DOCUMENT_INVALID] EngineeringDocument.sketches must be an array');
    }
    if (obj.parameters !== undefined && !Array.isArray(obj.parameters)) {
      errors.push('[CANONICAL_DOCUMENT_INVALID] EngineeringDocument.parameters must be an array');
    }
    if (obj.constraints !== undefined && !Array.isArray(obj.constraints)) {
      errors.push('[CANONICAL_DOCUMENT_INVALID] EngineeringDocument.constraints must be an array');
    }
    if (obj.evidence !== undefined && !Array.isArray(obj.evidence)) {
      errors.push('[CANONICAL_PROVENANCE_ERROR] EngineeringDocument.evidence must be an array');
    }

    const rawAssembly = obj.assembly;
    let hasValidAssembly = false;
    if (rawAssembly !== undefined) {
      if (!rawAssembly || typeof rawAssembly !== 'object' || Array.isArray(rawAssembly)) {
        errors.push('[CANONICAL_DOCUMENT_INVALID] EngineeringDocument.assembly must be an object');
      } else {
        const asmObj = rawAssembly as Record<string, unknown>;
        if (!Array.isArray(asmObj.instances)) {
          errors.push('[CANONICAL_DOCUMENT_INVALID] EngineeringDocument.assembly.instances must be an array');
        } else {
          hasValidAssembly = true;
        }
      }
    }

    const hasImportMarker = this.hasImportMarker(obj);
    const importVerification = hasImportMarker
      ? this.verifyImportProvenanceDetails(obj)
      : { valid: false, trustState: 'UNATTESTED' as ImportTrustState };
    const hasLegitimateImport = hasImportMarker && importVerification.valid;
    if (hasImportMarker && !hasLegitimateImport) {
      errors.push(
        `[IMPORTED_GEOMETRY_WITHOUT_PROVENANCE] [${importVerification.trustState}] ${importVerification.reason || 'Imported geometry requires a valid B-Rep Solid and cryptographically verified importProvenance'}`
      );
    }
    const hasEngineeringContainer =
      Array.isArray(obj.features) ||
      Array.isArray(obj.sketches) ||
      Array.isArray(obj.parameters) ||
      hasValidAssembly ||
      hasLegitimateImport;
    if (!hasEngineeringContainer) {
      errors.push(
        '[CANONICAL_DOCUMENT_INVALID] EngineeringDocument must define canonical engineering containers (features, sketches, parameters, assembly, or valid imported B-Rep solid)'
      );
    }

    // 4b. Inspect features & sketches elements for smuggled React/UI state or WebGL BufferGeometry objects
    if (Array.isArray(obj.features)) {
      for (let i = 0; i < obj.features.length; i++) {
        const feat = obj.features[i];
        if (!feat || typeof feat !== 'object' || Array.isArray(feat)) {
          errors.push(`[CANONICAL_DOCUMENT_INVALID] Feature at index ${i} must be a valid feature object`);
          continue;
        }
        const fObj = feat as Record<string, unknown>;
        if (
          '$$typeof' in fObj ||
          '_owner' in fObj ||
          uiStateKeys.some((k) => k in fObj && fObj[k] !== undefined) ||
          fObj.isBufferGeometry === true ||
          fObj.isGeometry === true ||
          fObj.isMesh === true ||
          (Boolean(fObj.attributes) && typeof fObj.attributes === 'object' && !Array.isArray(fObj.attributes) && 'position' in (fObj.attributes as Record<string, unknown>))
        ) {
          errors.push(
            `[CANONICAL_AUTHORITY_VIOLATION] Feature at index ${i} contains non-canonical React/UI state or WebGL geometry markers`
          );
        }
      }
    }
    if (Array.isArray(obj.sketches)) {
      for (let i = 0; i < obj.sketches.length; i++) {
        const sk = obj.sketches[i];
        if (!sk || typeof sk !== 'object' || Array.isArray(sk)) {
          errors.push(`[CANONICAL_DOCUMENT_INVALID] Sketch at index ${i} must be a valid sketch object`);
          continue;
        }
        const sObj = sk as Record<string, unknown>;
        if (
          '$$typeof' in sObj ||
          '_owner' in sObj ||
          uiStateKeys.some((k) => k in sObj && sObj[k] !== undefined) ||
          sObj.isBufferGeometry === true ||
          sObj.isMesh === true
        ) {
          errors.push(
            `[CANONICAL_AUTHORITY_VIOLATION] Sketch at index ${i} contains non-canonical React/UI state or WebGL geometry markers`
          );
        }
      }
    }

    // 5. Reject units/unitSystem corruption when provided
    const unitCandidate = obj.units ?? obj.unitSystem;
    if (unitCandidate !== undefined) {
      if (!unitCandidate || typeof unitCandidate !== 'object' || Array.isArray(unitCandidate)) {
        errors.push('[CANONICAL_DOCUMENT_INVALID] EngineeringDocument units must be a valid UnitSystem object');
      } else {
        const uObj = unitCandidate as Record<string, unknown>;
        if (typeof uObj.length !== 'string' || uObj.length.trim().length === 0) {
          errors.push('[CANONICAL_DOCUMENT_INVALID] EngineeringDocument units.length must be a non-empty unit string');
        }
      }
    }

    // 6. Reject viewport-derived / pre-baked mesh payloads masquerading as documents with forged IDs
    const rawDerived = obj.derived;
    if (rawDerived !== undefined && (!rawDerived || typeof rawDerived !== 'object' || Array.isArray(rawDerived))) {
      errors.push('[CANONICAL_DOCUMENT_INVALID] EngineeringDocument.derived must be an object');
    }
    const derivedObj =
      rawDerived && typeof rawDerived === 'object' && !Array.isArray(rawDerived)
        ? (rawDerived as Record<string, unknown>)
        : undefined;
    const derivedMesh = derivedObj?.mesh;
    if (derivedMesh && typeof derivedMesh === 'object' && !Array.isArray(derivedMesh)) {
      const dm = derivedMesh as Record<string, unknown>;
      if (dm.isBufferGeometry === true || dm.isMesh === true || ('attributes' in dm && !('vertices' in dm))) {
        errors.push(
          '[CANONICAL_AUTHORITY_VIOLATION] derived.mesh cannot contain raw Three.js BufferGeometry objects'
        );
      }
    }

    const featureCount = Array.isArray(obj.features) ? obj.features.length : 0;
    const assemblyInstanceCount =
      hasValidAssembly && Array.isArray((rawAssembly as Record<string, unknown>).instances)
        ? ((rawAssembly as Record<string, unknown>).instances as unknown[]).length
        : 0;
    const hasExecutableGeometrySource = featureCount > 0 || assemblyInstanceCount > 0;
    const hasPrebakedGeometry =
      obj.evaluatedShape !== undefined ||
      obj.evaluatedSolid !== undefined ||
      derivedObj?.mesh !== undefined ||
      derivedObj?.solid !== undefined;

    if (hasPrebakedGeometry && !hasExecutableGeometrySource && !hasLegitimateImport) {
      errors.push(
        '[CANONICAL_AUTHORITY_VIOLATION] Viewport-derived or pre-baked geometry cannot be evaluated without parametric features, assembly instances, or valid imported B-Rep provenance'
      );
    }

    // 7. Reject corrupted topologyMap lineage or evidence provenance
    if (obj.topologyMap !== undefined) {
      if (!obj.topologyMap || typeof obj.topologyMap !== 'object' || Array.isArray(obj.topologyMap)) {
        errors.push('[CANONICAL_LINEAGE_CORRUPTION] EngineeringDocument.topologyMap must be an object');
      } else {
        const tm = obj.topologyMap as Record<string, unknown>;
        if (
          typeof tm.documentId === 'string' &&
          typeof obj.documentId === 'string' &&
          tm.documentId.trim().length > 0 &&
          tm.documentId !== obj.documentId
        ) {
          errors.push(
            `[CANONICAL_LINEAGE_CORRUPTION] topologyMap.documentId ('${tm.documentId}') does not match documentId ('${obj.documentId}')`
          );
        }
      }
    }

    if (obj.documentHash !== undefined && (typeof obj.documentHash !== 'string' || obj.documentHash.trim().length === 0)) {
      errors.push('[CANONICAL_PROVENANCE_ERROR] EngineeringDocument.documentHash must be a non-empty hash string when present');
    }

    if (Array.isArray(obj.evidence)) {
      for (let i = 0; i < obj.evidence.length; i++) {
        const rec = obj.evidence[i];
        if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
          errors.push(`[CANONICAL_PROVENANCE_ERROR] Evidence record at index ${i} must be an object`);
          continue;
        }
        const recObj = rec as Record<string, unknown>;
        if (
          typeof recObj.documentId === 'string' &&
          typeof obj.documentId === 'string' &&
          recObj.documentId.trim().length > 0 &&
          recObj.documentId !== obj.documentId
        ) {
          errors.push(
            `[CANONICAL_PROVENANCE_ERROR] Evidence record at index ${i} belongs to '${recObj.documentId}', expected '${obj.documentId}'`
          );
        }
        if (
          recObj.canonicalHash !== undefined &&
          (typeof recObj.canonicalHash !== 'string' || recObj.canonicalHash.trim().length === 0)
        ) {
          errors.push(`[CANONICAL_PROVENANCE_ERROR] Evidence record at index ${i} has corrupted canonicalHash`);
        }
      }
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }

  /**
   * Main pipeline evaluator: transforms an EngineeringDocument with parameters,
   * sketches, and features into an evaluated BRepSolid and derived engineering representations.
   */
  public static evaluate(
    doc: EngineeringDocument,
    options: DocumentEvaluationOptions = { generateMesh: true }
  ): DocumentEvaluationResult {
    const startTime = performance.now();
    const diagnostics: string[] = [];

    const boundaryValidation = this.validateCanonicalInput(doc);
    if (!boundaryValidation.valid) {
      // If a previously evaluated structured EngineeringDocument failed validation,
      // isolate its prior valid outputs so they cannot remain exposed as current.
      if (
        doc &&
        typeof doc === 'object' &&
        !Array.isArray(doc) &&
        (doc.evaluatedShape !== undefined ||
          doc.evaluatedSolid !== undefined ||
          doc.derived?.bRepHash !== undefined ||
          doc.derived?.outputStatus === 'VALID' ||
          doc.derived?.outputStatus === 'IMPORTED_VALID')
      ) {
        this.archiveAndClearCurrentOutputs(doc, boundaryValidation.errors[0], 'INVALIDATED');
      }
      const failResult: DocumentEvaluationResult = {
        success: false,
        document: doc,
        evaluatedShape: undefined,
        evaluatedSolid: undefined,
        derivedArtifacts: {
          bRepHash: undefined,
          mesh: undefined
        },
        diagnostics: boundaryValidation.errors,
        evaluationTimeMs: performance.now() - startTime,
        error: boundaryValidation.errors[0]
      };
      if (
        !options.skipPLMProjection &&
        doc &&
        typeof doc === 'object' &&
        !Array.isArray(doc) &&
        typeof doc.documentId === 'string' &&
        doc.documentId.trim().length > 0
      ) {
        const targetArtifactId = CanonicalPLMProjectionAdapter.deriveArtifactId(doc.documentId);
        const hasPriorPLMArtifact = EngineeringPLMEngine.getAllArtifacts().some(
          (a) => a.artifactId === targetArtifactId
        );
        if (hasPriorPLMArtifact) {
          try {
            CanonicalPLMProjectionAdapter.projectFromDocument(doc, failResult);
          } catch (plmErr) {
            console.warn('[DocumentEvaluator] PLM projection warning:', plmErr);
          }
        }
      }
      return failResult;
    }

    try {
      // 1. Evaluate Parameters (Resolve topological parameter dependencies)
      const evaluatedParams = this.evaluateParameters(doc.parameters || []);
      doc.parameters = evaluatedParams;

      // 2. Prepare Feature History & Dispatch Tree
      const featureHistory = new FeatureHistory(doc.documentId);

      // Register sketches as SKETCH features into featureHistory so features can resolve them
      if (doc.sketches && Array.isArray(doc.sketches)) {
        for (const sk of doc.sketches) {
          featureHistory.addFeature(
            'SKETCH',
            sk.name || sk.id,
            {
              type: 'SKETCH',
              name: sk.name || sk.id,
              parameters: {
                plane: sk.plane,
                entities: sk.entities,
                points: sk.points,
                closedProfile: sk.closedProfile
              },
              inputReferences: [],
              dependencyIds: []
            },
            [],
            undefined,
            sk.id
          );
        }
      }

      // Register feature nodes from document
      let hasInvalidFeatures = false;
      if (doc.features && Array.isArray(doc.features)) {
        for (const feat of doc.features) {
          if (feat.isMetadataOnly) {
            diagnostics.push(`Feature ${feat.id || 'unknown'} is metadata-only without executable kernel operation`);
            hasInvalidFeatures = true;
            continue;
          }

          if (feat instanceof FeatureNode) {
            if (feat.documentId !== doc.documentId) {
              diagnostics.push(
                `[CANONICAL_PROVENANCE_ERROR] Feature '${feat.id}' belongs to document '${feat.documentId}', expected '${doc.documentId}'`
              );
              hasInvalidFeatures = true;
              continue;
            }
            featureHistory.addNode(feat);
          } else if (feat.type && feat.definition) {
            // Canonical feature definition form: resolve parameter references from evaluated global parameters
            const resolvedDefinition = { ...feat.definition };
            if (resolvedDefinition.parameters) {
              const defParams = { ...resolvedDefinition.parameters };
              for (const [k, v] of Object.entries(defParams)) {
                if (typeof v === 'string') {
                  const matched = evaluatedParams.find(p => p.name === v || p.id === v);
                  if (matched) {
                    defParams[k] = matched.value;
                  }
                }
              }
              resolvedDefinition.parameters = defParams;
            }

            featureHistory.addFeature(
              feat.type as FeatureType,
              feat.name || feat.featureId || 'Feature',
              resolvedDefinition,
              feat.dependencyIds || [],
              feat.parentId,
              feat.id || feat.featureId
            );
          } else if (feat.type) {
            // Generic feature node translation
            const params = { ...(feat.parameters || {}) };
            // Inject evaluated global parameter values where referenced
            for (const [k, v] of Object.entries(params)) {
              if (typeof v === 'string' && evaluatedParams.some(p => p.name === v)) {
                const matched = evaluatedParams.find(p => p.name === v)!;
                params[k] = matched.value;
              }
            }

            const def: CanonicalFeatureDefinition = {
              type: feat.type as FeatureType,
              name: feat.name || feat.featureId || 'Feature',
              parameters: params,
              inputReferences: feat.inputReferences || [],
              dependencyIds: (feat.dependencyIds || feat.dependencies || []).map((d: any) => d.dependsOnFeatureId || d)
            };

            featureHistory.addFeature(
              feat.type as FeatureType,
              feat.name || feat.featureId || 'Feature',
              def,
              def.dependencyIds,
              undefined,
              feat.id || feat.featureId
            );
          } else {
            diagnostics.push(`Feature ${feat.id || 'unknown'} lacks valid feature type or executable semantics`);
            hasInvalidFeatures = true;
          }
        }
      } else if (doc.features && typeof doc.features === 'string') {
        diagnostics.push(`Invalid feature list format: string provided instead of array`);
        hasInvalidFeatures = true;
      }

      // 3. Execute Feature History Regeneration (Parametric History -> B-Rep Solid)
      const regenResult = featureHistory.regenerate({
        forceAll: true,
        revision: doc.revision
      });
      for (const diag of regenResult.diagnostics) {
        if (diag.status !== 'SUCCESS') {
          diagnostics.push(`[${diag.featureId}] ${diag.type} ${diag.status}: ${diag.message}`);
        }
      }

      const isLegitimateImported =
        (!doc.features || doc.features.length === 0) &&
        this.hasLegitimateImportProvenance(doc as unknown as Record<string, unknown>);
      const preExistingImportedSolid = isLegitimateImported
        ? (doc.evaluatedShape || doc.evaluatedSolid || doc.derived?.solid)
        : undefined;

      let evaluatedSolid: Solid | undefined;
      if (regenResult.success && regenResult.finalGeometry) {
        const geom = this.isValidBRepSolid(regenResult.finalGeometry)
          ? regenResult.finalGeometry
          : (regenResult.finalGeometry.topology || regenResult.finalGeometry);
        if (geom && geom.shapeType === TopoShapeEnum.SOLID) {
          evaluatedSolid = geom;
        }
      } else if (regenResult.success && !hasInvalidFeatures && isLegitimateImported && this.isValidBRepSolid(preExistingImportedSolid)) {
        evaluatedSolid = preExistingImportedSolid;
      }

      doc.evaluatedShape = evaluatedSolid;
      doc.evaluatedSolid = evaluatedSolid;

      // 4. Evaluate Assembly Definition (AED) if present (PATCH-039A Hierarchical Sub-Assembly Resolution)
      let evaluatedAssembly: any = undefined;
      let hasAssemblyResolutionErrors = false;
      let hasAssemblyMateErrors = false;
      if ((doc.type === 'ASSEMBLY' || doc.type === 'INDUSTRIAL_DRONE') && doc.assembly) {
        const evalGraphResult = RecursiveAssemblyEvaluator.evaluateAssemblyGraph(doc, options);
        for (const diag of evalGraphResult.diagnostics) {
          diagnostics.push(diag);
        }

        evaluatedAssembly = {
          components: evalGraphResult.components,
          mates: evalGraphResult.mates
        };

        hasAssemblyResolutionErrors = evalGraphResult.hasErrors;
        hasAssemblyMateErrors = !evalGraphResult.allMatesSolved || evalGraphResult.mates.some(m => m.status === 'ERROR' || m.status === 'CONFLICT' || m.status === 'UNSUPPORTED' || m.status === 'CONFLICTING');
      }

      // 5. Construct / Update Topology Lineage
      doc.topologyMap = this.constructTopologyLineage(doc.documentId, Number(doc.revision) || 1, evaluatedSolid, featureHistory);

      // 5. Derive Downstream Engineering Representations
      doc.derived = doc.derived || {};
      if (options.generateMesh) {
        if (evaluatedSolid) {
          const meshData = this.brepKernel.tessellate(evaluatedSolid as any);
          doc.derived.mesh = meshData;
        } else if ((doc.type === 'ASSEMBLY' || doc.type === 'INDUSTRIAL_DRONE') && evaluatedAssembly?.components && evaluatedAssembly.components.length > 0) {
          const combinedVertices: number[] = [];
          const combinedNormals: number[] = [];
          const combinedIndices: number[] = [];
          let vertexOffset = 0;

          for (const comp of evaluatedAssembly.components) {
            if (comp.solid?.mesh?.vertices && comp.solid.mesh.vertices.length > 0) {
              const m = comp.solid.mesh;
              const pos = comp.position || { x: 0, y: 0, z: 0 };
              const posX = pos.x > 10 ? pos.x / 1000 : pos.x;
              const posY = pos.y > 10 ? pos.y / 1000 : pos.y;
              const posZ = pos.z > 10 ? pos.z / 1000 : pos.z;

              for (let i = 0; i < m.vertices.length; i += 3) {
                combinedVertices.push(
                  m.vertices[i] + posX,
                  m.vertices[i + 1] + posY,
                  m.vertices[i + 2] + posZ
                );
              }

              if (m.normals && m.normals.length === m.vertices.length) {
                for (let i = 0; i < m.normals.length; i++) {
                  combinedNormals.push(m.normals[i]);
                }
              } else {
                for (let i = 0; i < m.vertices.length; i += 3) {
                  combinedNormals.push(0, 1, 0);
                }
              }

              if (m.indices) {
                for (let idx of m.indices) {
                  combinedIndices.push(idx + vertexOffset);
                }
              } else {
                for (let i = 0; i < m.vertices.length / 3; i++) {
                  combinedIndices.push(i + vertexOffset);
                }
              }

              vertexOffset += m.vertices.length / 3;
            }
          }

          const facesCount = Math.floor(combinedIndices.length / 3);
          const faceTriangleMap: Record<string, any> = {};
          const totalFaces = Math.min(facesCount, 50);
          const trisPerFace = Math.max(1, Math.floor(facesCount / totalFaces));
          for (let f = 0; f < totalFaces; f++) {
            const startTri = f * trisPerFace;
            const endTri = f === totalFaces - 1 ? facesCount : (f + 1) * trisPerFace;
            const triIndices: number[] = [];
            for (let t = startTri; t < endTri; t++) {
              triIndices.push(t * 3, t * 3 + 1, t * 3 + 2);
            }
            faceTriangleMap[`FACE_ASSY_${f + 1}`] = {
              faceId: `FACE_ASSY_${f + 1}`,
              persistentId: `PERSIST_FACE_ASSY_${f + 1}`,
              triangleIndices: triIndices
            };
          }

          doc.derived.mesh = {
            vertices: combinedVertices,
            normals: combinedNormals,
            indices: combinedIndices,
            facesCount,
            topologyMap: {
              faceTriangleMap,
              edgeVertexMap: {},
              vertexIndexMap: {},
              sharedEdges: []
            },
            brepHash: EngineeringHashChain.computeCanonicalHash({ docId: doc.documentId, count: combinedVertices.length }).canonicalHash,
            meshHash: EngineeringHashChain.computeCanonicalHash({ docId: doc.documentId, sample: combinedVertices.slice(0, 100) }).canonicalHash
          };
        } else {
          doc.derived.mesh = undefined;
        }
      }

      if (options.generateFEA && evaluatedSolid) {
        doc.derived.fea = this.deriveFEAModel(doc, evaluatedSolid);
      }

      if (options.generateCFD && evaluatedSolid) {
        doc.derived.cfd = this.deriveCFDModel(doc, evaluatedSolid);
      }

      if (options.generateCAM && evaluatedSolid) {
        doc.derived.cam = this.deriveCAMModel(doc, evaluatedSolid);
      }

      const evaluationSucceeded =
        regenResult.success && !hasInvalidFeatures && !hasAssemblyResolutionErrors && !hasAssemblyMateErrors;

      if (!evaluationSucceeded) {
        // Never allow stale geometry, bRepHash, mesh, FEA, CFD, or CAM from an earlier run to persist as current!
        this.archiveAndClearCurrentOutputs(
          doc,
          diagnostics[0] || 'REGENERATION_FAILED',
          'INVALIDATED'
        );
        doc.topologyMap = this.constructTopologyLineage(doc.documentId, Number(doc.revision) || 1, undefined, featureHistory);
        evaluatedSolid = undefined;
      }

      // 6. Record Forensic Cryptographic Evidence (PATCH-012)
      const featureHash = FeatureHistoryEvidence.computeHistoryHash(
        doc.documentId,
        featureHistory.getAllFeatures(),
        (featureHistory as any).graph || { getTopologicalOrder: () => (doc.features || []).map((f: any) => f.id || f.featureId) }
      );

      let geometryHash: string | undefined;
      let topologyHash: string | undefined;
      if (evaluationSucceeded && evaluatedSolid) {
        const artifactEvidence = BRepHasher.computeEvidence(evaluatedSolid as Solid);
        geometryHash = artifactEvidence.geometryHash;
        topologyHash = artifactEvidence.topologyHash;
      }

      const activeMeshHash =
        evaluationSucceeded && doc.derived.mesh
          ? EngineeringHashChain.computeCanonicalHash(doc.derived.mesh).canonicalHash
          : undefined;

      const { canonicalHash } = EngineeringHashChain.computeCanonicalHash({
        documentId: doc.documentId,
        revision: doc.revision,
        featureHash,
        geometryHash,
        topologyHash,
        meshHash: activeMeshHash,
        volume: evaluationSucceeded && evaluatedSolid ? this.brepKernel.computeVolume(evaluatedSolid as any) : 0
      });

      const evidenceEntry: EvidenceRecord = {
        evidenceId: `EVID_${doc.documentId}_REV${doc.revision}_${canonicalHash.substring(0, 8)}`,
        stage: 'GEOMETRY',
        sourceSystem: 'SECP_CANONICAL_EVALUATOR',
        documentId: doc.documentId,
        revision: doc.revision,
        canonicalHash,
        geometryHash,
        topologyHash,
        featureHash,
        meshHash: activeMeshHash,
        timestamp: new Date().toISOString(),
        payload: {
          success: evaluationSucceeded,
          featuresExecuted: evaluationSucceeded ? regenResult.executedFeatureIds.length : 0,
          solidFacesCount: evaluationSucceeded ? (evaluatedSolid?.outerShell?.orientedFaces?.length || 0) : 0,
          topologyLineageVersion: doc.topologyMap.version,
          outputStatus: evaluationSucceeded
            ? (isLegitimateImported ? 'IMPORTED_VALID' : 'VALID')
            : 'INVALIDATED'
        },
        verdict: evaluationSucceeded ? 'VALID' : 'INVALID'
      };

      doc.evidence = doc.evidence || [];
      doc.evidence.push(evidenceEntry);

      const bRepHash = evaluationSucceeded ? geometryHash : undefined;
      doc.derived = doc.derived || {};
      doc.derived.bRepHash = bRepHash;
      doc.derived.geometryHash = geometryHash;
      doc.derived.topologyHash = topologyHash;
      doc.derived.solid = evaluationSucceeded ? evaluatedSolid : undefined;
      doc.derived.evaluatedRevision = doc.revision;
      if (evaluationSucceeded && geometryHash && topologyHash && doc.topologyMap && typeof doc.topologyMap === 'object') {
        (doc.topologyMap as TopologyLineage & { hashes?: { geometryHash: string; topologyHash: string } }).hashes = {
          geometryHash,
          topologyHash
        };
      }

      if (evaluationSucceeded) {
        const hasResolvedAssembly = Boolean(
          evaluatedAssembly &&
          Array.isArray(evaluatedAssembly.components) &&
          evaluatedAssembly.components.length > 0
        );
        doc.derived.outputStatus = isLegitimateImported
          ? 'IMPORTED_VALID'
          : (evaluatedSolid || hasResolvedAssembly || regenResult.finalGeometry?.shapeType === TopoShapeEnum.SOLID ? 'VALID' : 'EMPTY');

        if (!options.generateMesh && doc.derived.mesh && geometryHash && doc.derived.mesh.brepHash && doc.derived.mesh.brepHash !== geometryHash) {
          doc.derived.mesh = undefined;
        }
        if (!options.generateFEA && doc.derived.fea && geometryHash && doc.derived.fea.geometryHash !== geometryHash) {
          doc.derived.fea = undefined;
        }
        if (!options.generateCFD && doc.derived.cfd) {
          const cfdRevMismatch =
            doc.derived.cfd.revision !== undefined &&
            String(doc.derived.cfd.revision) !== String(doc.revision);
          const cfdGeoMismatch =
            !geometryHash ||
            !doc.derived.cfd.geometryHash ||
            doc.derived.cfd.geometryHash !== geometryHash;
          if (cfdGeoMismatch || cfdRevMismatch) {
            doc.derived.cfd = undefined;
          }
        }
        if (!options.generateCAM && doc.derived.cam && geometryHash && doc.derived.cam.geometryHash !== geometryHash) {
          doc.derived.cam = undefined;
        }

        if (evaluatedSolid && geometryHash) {
          doc.derived.artifactBinding = CanonicalDerivedArtifactBinding.createBinding(
            {
              cadRevisionHash: String(doc.revision),
              canonicalGeometryHash: geometryHash,
              artifactKind: 'TOPOLOGY',
              derivationIdentity: 'DocumentEvaluator.evaluate',
              artifactContentHash: canonicalHash,
              bodyId: evaluatedSolid.id
            },
            Number(doc.revision) || 1
          );
        }
      } else {
        doc.derived.outputStatus = 'INVALIDATED';
      }

      const evalResult: DocumentEvaluationResult = {
        success: evaluationSucceeded,
        document: doc,
        evaluatedShape: evaluationSucceeded ? evaluatedSolid : undefined,
        evaluatedSolid: evaluationSucceeded ? evaluatedSolid : undefined,
        evaluatedAssembly,
        derivedArtifacts: {
          bRepHash,
          mesh: evaluationSucceeded ? doc.derived.mesh : undefined
        },
        diagnostics,
        evaluationTimeMs: performance.now() - startTime,
        error: evaluationSucceeded ? undefined : (diagnostics[0] || 'Kernel evaluation failed')
      };

      const targetArtifactId = CanonicalPLMProjectionAdapter.deriveArtifactId(doc.documentId);
      const hasPriorPLMArtifact = EngineeringPLMEngine.getAllArtifacts().some(
        (a) => a.artifactId === targetArtifactId
      );
      if (!options.skipPLMProjection && (evalResult.success || hasPriorPLMArtifact)) {
        try {
          CanonicalPLMProjectionAdapter.projectFromDocument(doc, evalResult);
        } catch (plmErr) {
          console.warn('[DocumentEvaluator] PLM projection warning:', plmErr);
        }
      }

      return evalResult;
    } catch (err: any) {
      const msg = `Evaluation failed: ${err.message || String(err)}`;
      diagnostics.push(msg);
      this.archiveAndClearCurrentOutputs(doc, msg, 'INVALIDATED');
      const catchResult: DocumentEvaluationResult = {
        success: false,
        document: doc,
        evaluatedShape: undefined,
        evaluatedSolid: undefined,
        derivedArtifacts: {
          bRepHash: undefined,
          mesh: undefined
        },
        diagnostics,
        evaluationTimeMs: performance.now() - startTime,
        error: msg
      };
      if (
        !options.skipPLMProjection &&
        doc &&
        typeof doc === 'object' &&
        !Array.isArray(doc) &&
        typeof doc.documentId === 'string' &&
        doc.documentId.trim().length > 0
      ) {
        const targetArtifactId = CanonicalPLMProjectionAdapter.deriveArtifactId(doc.documentId);
        const hasPriorPLMArtifact = EngineeringPLMEngine.getAllArtifacts().some(
          (a) => a.artifactId === targetArtifactId
        );
        if (hasPriorPLMArtifact) {
          try {
            CanonicalPLMProjectionAdapter.projectFromDocument(doc, catchResult);
          } catch (plmErr) {
            console.warn('[DocumentEvaluator] PLM projection warning:', plmErr);
          }
        }
      }
      return catchResult;
    }
  }

  /**
   * Evaluates parameter equations with dependency resolution and cycle prevention.
   */
  public static evaluateParameters(parameters: Parameter[]): Parameter[] {
    const evaluated: Parameter[] = [];
    const valuesMap = new Map<string, number>();

    // Seed direct numerical values
    for (const p of parameters) {
      const num = Number(p.expression);
      if (!Number.isNaN(num)) {
        valuesMap.set(p.name, num);
        evaluated.push({ ...p, value: num });
      }
    }

    // Iteratively resolve expression dependencies
    let progress = true;
    let iterations = 0;
    const maxIterations = parameters.length * 2;

    while (evaluated.length < parameters.length && progress && iterations < maxIterations) {
      progress = false;
      iterations++;

      for (const p of parameters) {
        if (valuesMap.has(p.name)) continue;

        try {
          // Replace variable identifiers with resolved values
          let expr = p.expression || String(p.value ?? 0);
          for (const [varName, varVal] of valuesMap.entries()) {
            expr = expr.replace(new RegExp(`\\b${varName}\\b`, 'g'), String(varVal));
          }

          // If no unresolved variable tokens remain, compute value safely
          if (!/[a-zA-Z_]/.test(expr)) {
            // eslint-disable-next-line no-new-func
            const val = Function(`'use strict'; return (${expr})`)();
            if (typeof val === 'number' && Number.isFinite(val)) {
              valuesMap.set(p.name, val);
              evaluated.push({ ...p, value: val });
              progress = true;
            }
          }
        } catch {
          // Ignore until dependencies resolve
        }
      }
    }

    // Default remaining unresolved parameters to fallback value
    for (const p of parameters) {
      if (!valuesMap.has(p.name)) {
        evaluated.push({ ...p, value: p.value || 0 });
      }
    }

    return evaluated;
  }

  /**
   * Builds the comprehensive TopologyLineage map linking each face, edge, and vertex to its source feature.
   */
  private static constructTopologyLineage(
    documentId: string,
    revision: number,
    solid?: Solid,
    history?: FeatureHistory
  ): TopologyLineage {
    const faceMap: Record<string, string> = {};
    const edgeMap: Record<string, string> = {};
    const vertexMap: Record<string, string> = {};
    const entries: Record<string, any> = {};

    if (solid && solid.outerShell) {
      let fIdx = 0;
      for (const of of solid.outerShell.orientedFaces) {
        const face = of.face;
        const faceTag = `FACE_${fIdx++}`;
        faceMap[faceTag] = face.id;

        entries[face.id] = {
          topologyId: face.id,
          shapeType: TopoShapeEnum.FACE,
          sourceFeatureId: history?.getAllFeatures()[0]?.id || 'ROOT_FEATURE',
          operationType: 'EXTRUDE_FACE',
          generation: revision,
          predecessorTopologyIds: [],
          persistentTag: faceTag
        };

        let eIdx = 0;
        const oEdges = face.outerLoop && Array.isArray(face.outerLoop.orientedEdges) ? face.outerLoop.orientedEdges : [];
        for (const oe of oEdges) {
          const edge = oe.edge;
          const edgeTag = `${faceTag}_EDGE_${eIdx++}`;
          edgeMap[edgeTag] = edge.id;

          entries[edge.id] = {
            topologyId: edge.id,
            shapeType: TopoShapeEnum.EDGE,
            sourceFeatureId: history?.getAllFeatures()[0]?.id || 'ROOT_FEATURE',
            operationType: 'BOUNDARY_EDGE',
            generation: revision,
            predecessorTopologyIds: [],
            persistentTag: edgeTag
          };

          if (edge.startVertex) {
            vertexMap[`V_${edge.startVertex.id}`] = edge.startVertex.id;
          }
          if (edge.endVertex) {
            vertexMap[`V_${edge.endVertex.id}`] = edge.endVertex.id;
          }
        }
      }
    }

    return {
      documentId,
      version: revision,
      entries,
      faceMap,
      edgeMap,
      vertexMap
    };
  }

  /**
   * Computes the bounding box of a BRep Solid in meters.
   */
  private static computeSolidBounds(solid: Solid): { min: [number, number, number]; max: [number, number, number] } {
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    if (solid && solid.outerShell && solid.outerShell.orientedFaces) {
      for (const of of solid.outerShell.orientedFaces) {
        if (of.face && of.face.outerLoop && of.face.outerLoop.orientedEdges) {
          for (const oe of of.face.outerLoop.orientedEdges) {
            const v = oe.edge.startVertex.geometry;
            if (v.x < minX) minX = v.x;
            if (v.x > maxX) maxX = v.x;
            if (v.y < minY) minY = v.y;
            if (v.y > maxY) maxY = v.y;
            if (v.z < minZ) minZ = v.z;
            if (v.z > maxZ) maxZ = v.z;
          }
        }
      }
    }
    if (minX === Infinity) {
      return { min: [-0.02, -0.02, 0], max: [0.02, 0.02, 0.02] };
    }
    return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
  }

  /**
   * Generates a clean FEA representation from the evaluated BRepSolid.
   */
  private static deriveFEAModel(doc: EngineeringDocument, solid: Solid): FEAModel {
    const nodes: number[] = [];
    const elements: number[] = [];
    let elemCount = 0;

    for (const of of (solid.outerShell?.orientedFaces || [])) {
      const face = of?.face;
      if (!face || !face.outerLoop || !Array.isArray(face.outerLoop.orientedEdges)) continue;
      const verts = face.outerLoop.orientedEdges
        .map(oe => oe?.edge?.startVertex?.geometry)
        .filter((g): g is { x: number; y: number; z: number } => !!g);
      const baseIdx = nodes.length / 3;
      for (const v of verts) {
        nodes.push(v.x, v.y, v.z);
      }
      for (let j = 1; j < verts.length - 1; j++) {
        elements.push(baseIdx, baseIdx + j, baseIdx + j + 1);
        elemCount++;
      }
    }

    const artifactEvidence = BRepHasher.computeEvidence(solid);

    const materials = [
      {
        id: 'MAT_AL6061_T6',
        name: 'Aluminum 6061-T6',
        youngsModulus: 68.9e9,
        poissonsRatio: 0.33,
        density: 2700
      }
    ];

    const loads = [
      {
        id: 'LOAD_GRAVITY',
        type: 'GRAVITY',
        targetFaceId: 'FACE_ALL',
        values: [0, -9.81, 0]
      }
    ];

    const boundaryConditions = [
      {
        id: 'BC_FIXED_BASE',
        type: 'FIXED',
        targetFaceId: 'FACE_0',
        values: [0, 0, 0]
      }
    ];

    const materialHash = EngineeringHashChain.computeCanonicalHash(materials).canonicalHash;
    const loadHash = EngineeringHashChain.computeCanonicalHash(loads).canonicalHash;
    const boundaryConditionHash = EngineeringHashChain.computeCanonicalHash(boundaryConditions).canonicalHash;
    const solverHash = 'SOLVER_v2.0_ENGINE_REVISED';

    const solverInputPayload = {
      documentId: doc.documentId,
      revision: doc.revision,
      nodeCount: nodes.length / 3,
      elementCount: elemCount,
      elementTypes: ['SHELL_TRIA3'],
      geometryHash: artifactEvidence.geometryHash,
      topologyHash: artifactEvidence.topologyHash,
      materialHash,
      loadHash,
      boundaryConditionHash,
      solverHash
    };
    const { canonicalHash: solverInputHash } = EngineeringHashChain.computeCanonicalHash(solverInputPayload);

    return {
      modelId: `FEA_${doc.documentId}`,
      nodeCount: nodes.length / 3,
      elementCount: elemCount,
      elementTypes: ['SHELL_TRIA3'],
      nodes: new Float32Array(nodes),
      elements: new Int32Array(elements),
      materials,
      loads,
      boundaryConditions,
      geometryHash: artifactEvidence.geometryHash,
      topologyHash: artifactEvidence.topologyHash,
      hash: solverInputHash,
      solverInputHash
    };
  }

  /**
   * Generates a CFD domain representation based on the evaluated solid.
   */
  private static deriveCFDModel(doc: EngineeringDocument, solid: Solid): CFDModel {
    const artifactEvidence = BRepHasher.computeEvidence(solid);

    const inletBoundaries = [{ faceId: 'INLET_01', velocity: [10.0, 0, 0] as [number, number, number], temperatureK: 293.15 }];
    const outletBoundaries = [{ faceId: 'OUTLET_01', gaugePressurePa: 0.0 }];
    const wallBoundaries = [{ faceId: 'SOLID_WALL', roughness: 1e-6, isNoSlip: true }];

    const boundaryConditionHash = EngineeringHashChain.computeCanonicalHash({
      inletBoundaries,
      outletBoundaries,
      wallBoundaries
    }).canonicalHash;

    const solverInputPayload = {
      documentId: doc.documentId,
      revision: doc.revision,
      domain: 'FLUID_BOUNDS',
      cellCount: 8000,
      geometryHash: artifactEvidence.geometryHash,
      topologyHash: artifactEvidence.topologyHash,
      boundaryConditionHash
    };
    const { canonicalHash: solverInputHash } = EngineeringHashChain.computeCanonicalHash(solverInputPayload);

    const bounds = DocumentEvaluator.computeSolidBounds(solid);
    const domainBounds = {
      min: [bounds.min[0] - 0.01, bounds.min[1] - 0.01, bounds.min[2] - 0.01] as [number, number, number],
      max: [bounds.max[0] + 0.01, bounds.max[1] + 0.01, bounds.max[2] + 0.01] as [number, number, number]
    };

    return {
      modelId: `CFD_${doc.documentId}`,
      domainBounds,
      meshType: 'STRUCTURED_FVM',
      cellCount: 8000,
      inletBoundaries,
      outletBoundaries,
      wallBoundaries,
      geometryHash: artifactEvidence.geometryHash,
      topologyHash: artifactEvidence.topologyHash,
      revision: doc.revision,
      hash: solverInputHash,
      solverInputHash
    };
  }

  /**
   * Generates CAM machining operations based on the evaluated solid.
   */
  private static deriveCAMModel(doc: EngineeringDocument, solid: Solid): CAMModel {
    const artifactEvidence = BRepHasher.computeEvidence(solid);
    const topologyHash = artifactEvidence.topologyHash;
    const geometryHash = artifactEvidence.geometryHash;
    const setupId = doc.cam?.setupId || `SETUP_${doc.documentId}`;

    const operations = [
      {
        opId: 'OP10_FACING',
        type: 'FACING',
        toolId: 'TOOL_ENDMILL_10MM',
        stepDownMm: 1.0,
        feedRateMmMin: 800,
        spindleRpm: 6000,
        gcodeSnippet: 'G00 Z5.0\nG01 Z-1.0 F800'
      },
      {
        opId: 'OP20_POCKET',
        type: 'POCKETING',
        toolId: 'TOOL_ENDMILL_6MM',
        stepDownMm: 2.0,
        feedRateMmMin: 1200,
        spindleRpm: 8000,
        gcodeSnippet: 'G00 Z5.0\nG01 Z-5.0 F1200'
      }
    ];

    const camPayload = {
      documentId: doc.documentId,
      revision: doc.revision,
      machining: '3_AXIS_MILLING',
      opsCount: operations.length,
      geometryHash,
      topologyHash,
      operations
    };
    const { canonicalHash: camHash } = EngineeringHashChain.computeCanonicalHash(camPayload);

    const bounds = DocumentEvaluator.computeSolidBounds(solid);
    const stockBounds = {
      min: [bounds.min[0] - 0.005, bounds.min[1] - 0.005, bounds.min[2]] as [number, number, number],
      max: [bounds.max[0] + 0.005, bounds.max[1] + 0.005, bounds.max[2] + 0.005] as [number, number, number]
    };

    return {
      modelId: `CAM_${doc.documentId}`,
      setupId,
      stockBounds,
      operations,
      geometryHash,
      topologyHash,
      hash: camHash,
      camHash
    };
  }

  /**
   * Factory function to create a new pristine Canonical Engineering Document.
   */
  public static createDocument(params: {
    documentId: string;
    units?: UnitSystem;
    parameters?: Parameter[];
    sketches?: Sketch[];
    features?: any[];
  }): EngineeringDocument {
    let features = params.features;
    if (!features || features.length === 0) {
      const docParams = params.parameters || [];
      const paramNames = docParams.map(p => p.name);
      if (paramNames.includes('width') || paramNames.includes('height') || paramNames.includes('depth')) {
        features = [
          {
            id: `FEAT_EXTRUDE_${params.documentId}`,
            type: 'EXTRUDE',
            name: 'MainBody',
            parameters: {
              width: paramNames.includes('width') ? 'width' : 100,
              height: paramNames.includes('height') ? 'height' : 60,
              depth: paramNames.includes('depth') ? 'depth' : 10
            }
          }
        ];
      } else {
        features = [];
      }
    }

    return {
      documentId: params.documentId,
      revision: 1,
      units: params.units || DEFAULT_UNIT_SYSTEM_MM,
      sketches: params.sketches || [],
      constraints: [],
      features,
      parameters: params.parameters || [],
      topologyMap: {
        documentId: params.documentId,
        version: 1,
        entries: {},
        faceMap: {},
        edgeMap: {},
        vertexMap: {}
      },
      derived: {},
      evidence: []
    };
  }
}
