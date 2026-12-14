/**
 * SECP CAD Kernel — Feature Node & Deterministic Identity
 * Phase 2 (PATCH-KERNEL-003)
 *
 * ARCHITECTURAL CONTRACT:
 * - Feature identity is strictly deterministic, replay-stable, independent of array position,
 *   and free of wall-clock time (zero Date.now()) or random numbers.
 * - Derived from (documentId + featureType + sequence + canonical definition hash).
 * - Full canonical contract:
 *   interface FeatureNode {
 *       featureId: StableFeatureId;
 *       type: FeatureType;
 *       parameters: Record<string, number | string>;
 *       parents: FeatureId[];
 *       inputs: TopologyReference[];
 *       outputs: TopologyReference[];
 *       resultSolidId?: SolidId;
 *       status: "DIRTY" | "EVALUATING" | "VALID" | "FAILED";
 *   }
 */

import { EngineeringIdentityFactory } from '../../identity/EngineeringIdentityFactory';
import { EngineeringHashChain } from '../../evidence/EngineeringHashChain';
import {
  FeatureType,
  CanonicalFeatureDefinition,
  GeometryReference,
  TopologyReference,
  CanonicalParameterSet
} from './FeatureDefinition';
import { PersistentTopologyNaming } from '../topology/PersistentTopologyNaming';
import { FeatureState, RegenerationStatus } from './FeatureState';
import type {
  FeatureNode as IFeatureNode,
  FeatureNodeStatus,
  StableFeatureId,
  FeatureId,
  SolidId
} from './HistoryContracts';

export { FeatureId, StableFeatureId, SolidId, FeatureNodeStatus };

export interface FeatureNodeParams {
  id?: FeatureId;
  documentId: string;
  type: FeatureType;
  name: string;
  definition: CanonicalFeatureDefinition;
  sequence: number;
  dependencyIds?: FeatureId[];
  parentId?: FeatureId;
  suppressed?: boolean;
}

export type FeatureOutputStatus = 'NONE' | 'VALID' | 'STALE' | 'INVALIDATED';

export interface FeatureOutputProvenance {
  documentId: string;
  featureId: FeatureId;
  definitionHash: string;
  revision?: string | number;
  geometryHash?: string;
}

export interface HistoricalFeatureOutput {
  outputGeometry: any;
  resultSolidId?: SolidId;
  outputReferences: TopologyReference[];
  definitionHash: string;
  revision?: string | number;
  geometryHash?: string;
  status: 'SUPERSEDED' | 'INVALIDATED';
  reason: string;
}

export class FeatureNode implements IFeatureNode {
  public readonly id: FeatureId;
  public readonly featureId: StableFeatureId;
  public readonly documentId: string;
  public type: FeatureType;
  public name: string;
  public definition: CanonicalFeatureDefinition;
  public parameters: CanonicalParameterSet;
  public inputReferences: TopologyReference[];
  public dependencyIds: FeatureId[];
  public outputReferences: TopologyReference[];
  public parentId?: FeatureId;
  public sequence: number;
  public state: FeatureState;
  public suppressed: boolean;
  public regenerationStatus: RegenerationStatus;
  public provenanceReference?: string;
  public outputGeometry?: any;
  public outputStatus: FeatureOutputStatus = 'NONE';
  public outputProvenance?: FeatureOutputProvenance;
  public historicalOutput?: HistoricalFeatureOutput;
  public historicalOutputs: HistoricalFeatureOutput[] = [];
  public definitionHash: string;

  // Canonical Phase 2 (PATCH-KERNEL-003) Properties
  public resultSolidId?: SolidId;
  public status: FeatureNodeStatus;

  public get parents(): FeatureId[] {
    if (this.dependencyIds && this.dependencyIds.length > 0) {
      return this.dependencyIds;
    }
    return this.parentId ? [this.parentId] : [];
  }

  public set parents(ids: FeatureId[]) {
    this.dependencyIds = [...ids];
    if (ids.length > 0) {
      this.parentId = ids[0];
    }
  }

  public get inputs(): TopologyReference[] {
    return this.inputReferences;
  }

  public set inputs(refs: TopologyReference[]) {
    this.inputReferences = refs;
  }

  public get outputs(): TopologyReference[] {
    return this.outputReferences;
  }

  public set outputs(refs: TopologyReference[]) {
    this.outputReferences = refs;
  }

  // Compatibility getter for legacy dependencies
  public get dependencies(): Array<{ dependsOnFeatureId: string }> {
    return this.parents.map(depId => ({ dependsOnFeatureId: depId }));
  }

  constructor(params: FeatureNodeParams) {
    this.documentId = params.documentId;
    this.type = params.type;
    this.name = params.name;
    this.definition = params.definition;
    this.parameters = params.definition.parameters;
    this.inputReferences = params.definition.inputReferences ? [...params.definition.inputReferences] : [];
    this.dependencyIds = params.dependencyIds ? [...params.dependencyIds] : [];
    this.outputReferences = [];
    this.parentId = params.parentId;
    this.sequence = params.sequence;
    this.suppressed = params.suppressed ?? false;
    this.state = this.suppressed ? 'SUPPRESSED' : 'DEFINED';
    this.regenerationStatus = 'PENDING';
    this.status = 'DIRTY';

    // Compute canonical definition hash
    const { canonicalHash } = EngineeringHashChain.computeCanonicalHash({
      type: this.type,
      name: this.name,
      parameters: this.parameters,
      inputReferences: this.inputReferences,
      dependencyIds: this.dependencyIds
    });
    this.definitionHash = canonicalHash;

    // Generate or assign deterministic identity
    if (params.id) {
      this.id = params.id;
    } else {
      this.id = FeatureNode.generateDeterministicId(
        this.documentId,
        this.type,
        this.sequence,
        this.definitionHash
      );
    }
    this.featureId = this.id;
  }

  /**
   * Generates a deterministic, stable, unit-testable Feature ID.
   * Conforms to SECP Canonical Identity pattern (SECP:GEOMETRY:feat_...).
   */
  public static generateDeterministicId(
    documentId: string,
    type: FeatureType,
    sequence: number,
    definitionHash: string
  ): FeatureId {
    const shortHash = definitionHash.substring(0, 12);
    const rawArtifactId = `feat_${type.toLowerCase()}_${String(sequence).padStart(3, '0')}_${shortHash}`;
    
    // Create canonical identity via factory
    const canonical = EngineeringIdentityFactory.createIdentity({
      objectType: 'GEOMETRY',
      projectId: rawArtifactId,
      parentId: documentId,
      sourceSystem: 'SECP_CAD_KERNEL',
      revisionId: 'rev-01',
      createdBy: 'system',
      seed: 'seed'
    }, {});

    return EngineeringIdentityFactory.formatCanonicalIdentity(canonical);
  }

  /**
   * Rehydrates a serialized FeatureNode object back into a real FeatureNode instance
   * while preserving recorded definitionHash and provenance (never masking tampering).
   */
  public static rehydrate(raw: unknown, fallbackDocumentId: string = 'DOC_UNKNOWN'): FeatureNode {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('[CANONICAL_REHYDRATION_ERROR] FeatureNode.rehydrate requires a plain object');
    }
    const obj = raw as Record<string, unknown>;

    const id =
      typeof obj.id === 'string' && obj.id.trim().length > 0
        ? obj.id
        : (typeof obj.featureId === 'string' && obj.featureId.trim().length > 0 ? obj.featureId : undefined);
    const documentId =
      typeof obj.documentId === 'string' && obj.documentId.trim().length > 0
        ? obj.documentId
        : fallbackDocumentId;
    const type: FeatureType =
      typeof obj.type === 'string' && obj.type.trim().length > 0
        ? (obj.type as FeatureType)
        : 'EXTRUDE';
    const name =
      typeof obj.name === 'string' && obj.name.trim().length > 0
        ? obj.name
        : (id || 'Feature');
    const sequence =
      typeof obj.sequence === 'number' && Number.isFinite(obj.sequence)
        ? obj.sequence
        : 1;
    const dependencyIds: FeatureId[] = Array.isArray(obj.dependencyIds)
      ? obj.dependencyIds.filter((d): d is string => typeof d === 'string')
      : [];
    const parentId = typeof obj.parentId === 'string' ? obj.parentId : undefined;
    const suppressed = typeof obj.suppressed === 'boolean' ? obj.suppressed : false;

    const rawDef =
      obj.definition && typeof obj.definition === 'object' && !Array.isArray(obj.definition)
        ? (obj.definition as Record<string, unknown>)
        : {};
    const rawDefParams =
      rawDef.parameters && typeof rawDef.parameters === 'object' && !Array.isArray(rawDef.parameters)
        ? rawDef.parameters
        : (obj.parameters && typeof obj.parameters === 'object' && !Array.isArray(obj.parameters)
            ? obj.parameters
            : {});
    const rawInputRefs = Array.isArray(rawDef.inputReferences)
      ? rawDef.inputReferences
      : (Array.isArray(obj.inputReferences) ? obj.inputReferences : []);
    const rawDefDeps = Array.isArray(rawDef.dependencyIds)
      ? rawDef.dependencyIds.filter((d): d is string => typeof d === 'string')
      : [...dependencyIds];

    const definition: CanonicalFeatureDefinition = {
      type: typeof rawDef.type === 'string' && rawDef.type.trim().length > 0 ? (rawDef.type as FeatureType) : type,
      name: typeof rawDef.name === 'string' && rawDef.name.trim().length > 0 ? rawDef.name : name,
      parameters: JSON.parse(JSON.stringify(rawDefParams)) as CanonicalParameterSet,
      inputReferences: JSON.parse(JSON.stringify(rawInputRefs)) as TopologyReference[],
      dependencyIds: rawDefDeps,
      ...(typeof rawDef.parentId === 'string' ? { parentId: rawDef.parentId } : {})
    };

    const node = new FeatureNode({
      id,
      documentId,
      type,
      name,
      definition,
      sequence,
      dependencyIds,
      parentId,
      suppressed
    });

    if (typeof obj.definitionHash === 'string' && obj.definitionHash.trim().length > 0) {
      node.definitionHash = obj.definitionHash;
    }

    const validStates: ReadonlySet<string> = new Set([
      'DEFINED', 'EVALUATING', 'REGENERATING', 'VALID', 'INVALID', 'FAILED', 'STALE', 'SUPPRESSED'
    ]);
    if (typeof obj.state === 'string' && validStates.has(obj.state)) {
      node.state = obj.state as FeatureState;
    }

    const validStatuses: ReadonlySet<string> = new Set(['DIRTY', 'EVALUATING', 'VALID', 'FAILED']);
    if (typeof obj.status === 'string' && validStatuses.has(obj.status)) {
      node.status = obj.status as FeatureNodeStatus;
    }

    const validRegenStatuses: ReadonlySet<string> = new Set([
      'PENDING', 'EXECUTING', 'UP_TO_DATE', 'FAILED', 'SKIPPED'
    ]);
    if (typeof obj.regenerationStatus === 'string' && validRegenStatuses.has(obj.regenerationStatus)) {
      node.regenerationStatus = obj.regenerationStatus as RegenerationStatus;
    }

    const validOutputStatuses: ReadonlySet<string> = new Set(['NONE', 'VALID', 'STALE', 'INVALIDATED']);
    if (typeof obj.outputStatus === 'string' && validOutputStatuses.has(obj.outputStatus)) {
      node.outputStatus = obj.outputStatus as FeatureOutputStatus;
    }

    if (typeof obj.provenanceReference === 'string') {
      node.provenanceReference = obj.provenanceReference;
    }
    if (obj.outputGeometry !== undefined) {
      node.outputGeometry = obj.outputGeometry;
    }
    if (typeof obj.resultSolidId === 'string') {
      node.resultSolidId = obj.resultSolidId;
    }
    if (Array.isArray(obj.outputReferences)) {
      node.outputReferences = JSON.parse(JSON.stringify(obj.outputReferences)) as TopologyReference[];
    }
    if (obj.outputProvenance && typeof obj.outputProvenance === 'object' && !Array.isArray(obj.outputProvenance)) {
      node.outputProvenance = JSON.parse(JSON.stringify(obj.outputProvenance)) as FeatureOutputProvenance;
    }
    if (obj.historicalOutput && typeof obj.historicalOutput === 'object' && !Array.isArray(obj.historicalOutput)) {
      node.historicalOutput = JSON.parse(JSON.stringify(obj.historicalOutput)) as HistoricalFeatureOutput;
    }
    if (Array.isArray(obj.historicalOutputs)) {
      node.historicalOutputs = JSON.parse(JSON.stringify(obj.historicalOutputs)) as HistoricalFeatureOutput[];
    }

    return node;
  }

  /**
   * Archives any previously computed output geometry for traceability/evidence and clears
   * current output fields so stale geometry can never masquerade as current valid output.
   */
  public invalidateOutput(
    reason: string = 'INVALIDATED',
    archiveStatus: 'SUPERSEDED' | 'INVALIDATED' = 'INVALIDATED',
    revision?: string | number
  ): void {
    if (this.outputGeometry !== undefined || this.resultSolidId !== undefined) {
      const snapshot: HistoricalFeatureOutput = {
        outputGeometry: this.outputGeometry,
        resultSolidId: this.resultSolidId,
        outputReferences: [...this.outputReferences],
        definitionHash: this.outputProvenance?.definitionHash || this.definitionHash,
        revision: this.outputProvenance?.revision ?? revision,
        geometryHash: this.outputProvenance?.geometryHash,
        status: archiveStatus,
        reason
      };
      this.historicalOutput = snapshot;
      this.historicalOutputs.push(snapshot);
    }

    this.outputGeometry = undefined;
    this.resultSolidId = undefined;
    this.outputReferences = [];
    this.outputProvenance = undefined;
    this.outputStatus = archiveStatus === 'SUPERSEDED' ? 'STALE' : 'INVALIDATED';
  }

  /**
   * Returns current output geometry ONLY when this feature is VALID, un-suppressed,
   * and proven against its current definitionHash. Returns undefined if stale or invalidated.
   */
  public getCurrentValidOutput(): any {
    if (
      this.suppressed ||
      this.state !== 'VALID' ||
      this.status !== 'VALID' ||
      this.outputStatus !== 'VALID' ||
      this.outputGeometry === undefined
    ) {
      return undefined;
    }
    if (!this.outputProvenance || this.outputProvenance.definitionHash !== this.definitionHash) {
      return undefined;
    }
    return this.outputGeometry;
  }

  /**
   * Downstream consumer guard: throws explicitly if no valid current geometry exists.
   */
  public requireCurrentValidOutput(): any {
    const current = this.getCurrentValidOutput();
    if (current === undefined) {
      throw new Error(
        `[STALE_OR_INVALID_GEOMETRY] Feature '${this.id}' does not have valid current output geometry (state=${this.state}, status=${this.status}, outputStatus=${this.outputStatus})`
      );
    }
    return current;
  }

  /**
   * Updates definition, invalidates prior output, marks feature STALE/DIRTY, and recomputes definition hash.
   */
  public updateDefinition(newDef: CanonicalFeatureDefinition, revision?: string | number): void {
    this.invalidateOutput('DEFINITION_MUTATED', 'SUPERSEDED', revision);

    this.definition = newDef;
    this.type = newDef.type || this.type;
    this.name = newDef.name || this.name;
    this.parameters = newDef.parameters;
    this.inputReferences = newDef.inputReferences ? [...newDef.inputReferences] : [];
    if (Array.isArray(newDef.dependencyIds)) {
      this.dependencyIds = [...newDef.dependencyIds];
    }
    if (typeof newDef.parentId === 'string') {
      this.parentId = newDef.parentId;
    }
    this.status = 'DIRTY';
    this.state = this.suppressed ? 'SUPPRESSED' : 'STALE';
    this.regenerationStatus = this.suppressed ? 'SKIPPED' : 'PENDING';

    const { canonicalHash } = EngineeringHashChain.computeCanonicalHash({
      type: this.type,
      name: this.name,
      parameters: this.parameters,
      inputReferences: this.inputReferences,
      dependencyIds: this.dependencyIds
    });
    this.definitionHash = canonicalHash;
  }

  /**
   * Marks the feature as currently evaluating.
   */
  public markEvaluating(): void {
    this.status = 'EVALUATING';
    this.regenerationStatus = 'EXECUTING';
  }

  /**
   * Marks the feature as successfully validated with output geometry, solid ID, and provenance.
   */
  public markValid(
    outputGeometry: any,
    solidId?: SolidId,
    context?: { revision?: string | number; geometryHash?: string }
  ): void {
    this.status = 'VALID';
    this.state = 'VALID';
    this.regenerationStatus = 'UP_TO_DATE';
    this.outputStatus = 'VALID';
    this.outputGeometry = outputGeometry;
    this.resultSolidId = solidId || (outputGeometry && typeof outputGeometry === 'object' && outputGeometry.id ? outputGeometry.id : undefined);
    this.outputProvenance = {
      documentId: this.documentId,
      featureId: this.featureId,
      definitionHash: this.definitionHash,
      revision: context?.revision,
      geometryHash: context?.geometryHash
    };

    // If output is a Solid with outer shell, populate output persistent topology references
    if (outputGeometry && outputGeometry.outerShell && Array.isArray(outputGeometry.outerShell.orientedFaces)) {
      PersistentTopologyNaming.assignPersistentTopology(outputGeometry, this.featureId);
      this.outputReferences = PersistentTopologyNaming.extractOutputReferences(outputGeometry, this.featureId);
    } else if (this.resultSolidId) {
      this.outputReferences = [{
        entityType: 'SOLID',
        persistentId: `${this.featureId}:SOLID:Main`,
        lineage: {
          createdByFeature: this.featureId,
          sourceEntities: ['Solid'],
          geometricSignature: `SOLID|ID:${this.resultSolidId}`
        },
        type: 'SOLID',
        targetFeatureId: this.featureId,
        entityId: this.resultSolidId,
        persistentTag: `${this.featureId}:SOLID:Main`
      }];
    }
  }

  /**
   * Marks the feature evaluation as failed and isolates any previous valid output as historical.
   */
  public markFailed(reason: string = 'REGENERATION_FAILED', targetState: 'FAILED' | 'INVALID' = 'FAILED'): void {
    this.invalidateOutput(reason, 'INVALIDATED');
    this.status = 'FAILED';
    this.state = targetState;
    this.regenerationStatus = 'FAILED';
  }
}
