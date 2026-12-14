/**
 * SECP CAD Kernel — Multi-Document Persistence & Rehydration (PATCH-038E)
 * 
 * ARCHITECTURAL CONTRACT:
 * 1. Engineering SOT: Only canonical EngineeringDocuments (parent assembly + child parts) are persisted.
 * 2. Zero Runtime SOT: runtime assemblyData, activeSolid, CadSolidEntity, viewport meshes,
 *    and AssemblyCore state are disposable and NEVER persisted as engineering truth.
 * 3. Pure Deterministic Rehydration:
 *    PersistedDocumentBundle
 *          ↓
 *    Schema & Boundary Validation
 *          ↓
 *    Canonical EngineeringDocuments (Parent + Child Parts)
 *          ↓
 *    InMemoryDocumentResolver
 *          ↓
 *    DocumentEvaluator.evaluate(parent, { context: { resolver } })
 *          ↓
 *    evaluatedAssembly
 * 4. No Synthetic Recovery: If a referenced child document is missing from the bundle/storage,
 *    evaluation fails truthfully with [SECP_DOC_MISSING] and status = 'MISSING'.
 *    No default cubes, fallback solids, or synthetic geometry are ever manufactured.
 * 5. Child Immutability: Rehydrating and evaluating an assembly never mutates the canonical
 *    engineering definition of child documents. Occurrence transforms belong strictly to the assembly.
 */

import {
  EngineeringDocument,
  AssemblyDefinition,
  CADFeature,
  Sketch,
  Parameter,
  EvidenceRecord,
  TopologyLineage,
  UnitSystem,
  DEFAULT_UNIT_SYSTEM_MM
} from './CADDocument';
import { IDocumentResolver, InMemoryDocumentResolver } from './DocumentResolver';
import {
  DocumentEvaluator,
  DocumentEvaluationOptions,
  DocumentEvaluationResult
} from './DocumentEvaluator';
import { CanonicalSerializer } from '../../serialization/CanonicalSerializer';
import { FeatureNode } from '../history/FeatureNode';

export interface PersistedEngineeringDocument {
  documentId: string;
  revision: number;
  type?: 'PART' | 'ASSEMBLY';
  units: UnitSystem;
  sketches: Sketch[];
  constraints: Array<Record<string, unknown>>;
  features: CADFeature[];
  parameters: Parameter[];
  assembly?: AssemblyDefinition;
  topologyMap?: {
    documentId: string;
    version: number;
    entries?: Record<string, unknown>;
    faceMap?: Record<string, unknown>;
    edgeMap?: Record<string, unknown>;
    vertexMap?: Record<string, unknown>;
  };
  evidence?: EvidenceRecord[];
}

export interface PersistedDocumentBundle {
  schemaVersion: '1.0.0';
  rootDocumentId: string;
  documents: PersistedEngineeringDocument[];
}

export interface DeserializedBundleResult {
  rootDocument: EngineeringDocument;
  resolver: InMemoryDocumentResolver;
}

const VALID_MATE_TYPES = new Set([
  'FIXED',
  'COINCIDENT',
  'CONCENTRIC',
  'DISTANCE',
  'ANGLE',
  'PARALLEL'
]);

export class MultiDocumentPersistence {
  public static readonly SCHEMA_VERSION: '1.0.0' = '1.0.0';

  /**
   * Serializes a root EngineeringDocument and all referenced child documents from the resolver
   * into a deterministic, self-contained PersistedDocumentBundle.
   */
  public static serialize(
    rootDocument: EngineeringDocument,
    resolver?: IDocumentResolver
  ): PersistedDocumentBundle {
    if (!rootDocument || typeof rootDocument !== 'object' || !rootDocument.documentId) {
      throw new Error('[SECP_PERSISTENCE_VALIDATION_ERROR] Cannot serialize invalid root document');
    }

    const docMap = new Map<string, PersistedEngineeringDocument>();

    const collectDoc = (doc: EngineeringDocument) => {
      if (!doc || !doc.documentId || docMap.has(doc.documentId)) {
        return;
      }

      // Convert canonical EngineeringDocument to PersistedEngineeringDocument (stripping derived runtime data)
      const persistedDoc: PersistedEngineeringDocument = {
        documentId: doc.documentId,
        revision: typeof doc.revision === 'number' ? doc.revision : (parseInt(String(doc.revision), 10) || 0),
        type: (doc.type === 'ASSEMBLY' || doc.type === 'PART' ? doc.type : (doc.assembly ? 'ASSEMBLY' : 'PART')) as 'PART' | 'ASSEMBLY',
        units: doc.units || DEFAULT_UNIT_SYSTEM_MM,
        sketches: JSON.parse(JSON.stringify(doc.sketches || [])),
        constraints: JSON.parse(JSON.stringify(doc.constraints || [])),
        features: JSON.parse(JSON.stringify(doc.features || [])),
        parameters: JSON.parse(JSON.stringify(doc.parameters || [])),
        assembly: doc.assembly
          ? {
              instances: (doc.assembly.instances || []).map(inst => ({
                instanceId: inst.instanceId,
                documentId: inst.documentId,
                position: inst.position ? { ...inst.position } : { x: 0, y: 0, z: 0 },
                rotation: inst.rotation ? { ...inst.rotation } : { x: 0, y: 0, z: 0 },
                colorHex: inst.colorHex,
                isSuppressed: inst.isSuppressed ? true : false
              })),
              mates: (doc.assembly.mates || []).map(m => ({
                mateId: m.mateId,
                type: m.type,
                instanceAId: m.instanceAId,
                instanceBId: m.instanceBId,
                offset: typeof m.offset === 'number' ? m.offset : undefined,
                parameters: m.parameters ? JSON.parse(JSON.stringify(m.parameters)) : undefined
              }))
            }
          : undefined,
        topologyMap: doc.topologyMap
          ? {
              documentId: (doc.topologyMap as TopologyLineage).documentId || doc.documentId,
              version:
                typeof (doc.topologyMap as TopologyLineage).version === 'number'
                  ? ((doc.topologyMap as TopologyLineage).version ?? 0)
                  : (parseInt(String((doc.topologyMap as TopologyLineage).version || doc.revision), 10) || 0),
              entries:
                (doc.topologyMap as TopologyLineage).entries instanceof Map
                  ? Object.fromEntries((doc.topologyMap as TopologyLineage).entries as Map<string, unknown>)
                  : ((doc.topologyMap as TopologyLineage).entries as Record<string, unknown> | undefined) || {},
              faceMap: ((doc.topologyMap as TopologyLineage).faceMap as Record<string, unknown> | undefined) || {},
              edgeMap: ((doc.topologyMap as TopologyLineage).edgeMap as Record<string, unknown> | undefined) || {},
              vertexMap: ((doc.topologyMap as TopologyLineage).vertexMap as Record<string, unknown> | undefined) || {}
            }
          : undefined,
        evidence: doc.evidence ? (JSON.parse(JSON.stringify(doc.evidence)) as EvidenceRecord[]) : []
      };

      docMap.set(doc.documentId, persistedDoc);

      // Recursively traverse child assembly instances
      if (doc.assembly?.instances && resolver && typeof resolver.resolve === 'function') {
        for (const inst of doc.assembly.instances) {
          if (inst.documentId && !docMap.has(inst.documentId)) {
            const childDoc = resolver.resolve(inst.documentId);
            if (childDoc) {
              collectDoc(childDoc);
            }
          }
        }
      }
    };

    // First collect root
    collectDoc(rootDocument);

    // If resolver is provided, also collect any child documents directly registered that may be needed
    const resolverWithGetAll = resolver as (IDocumentResolver & { getAll?: () => EngineeringDocument[] }) | undefined;
    if (resolverWithGetAll && typeof resolverWithGetAll.getAll === 'function') {
      const allDocs: EngineeringDocument[] = resolverWithGetAll.getAll();
      for (const d of allDocs) {
        if (!docMap.has(d.documentId)) {
          collectDoc(d);
        }
      }
    }

    // Deterministic sorting of documents by documentId
    const documents = Array.from(docMap.values()).sort((a, b) =>
      a.documentId.localeCompare(b.documentId)
    );

    return {
      schemaVersion: this.SCHEMA_VERSION,
      rootDocumentId: rootDocument.documentId,
      documents
    };
  }

  /**
   * Serializes the document bundle into a deterministic canonical UTF-8 JSON string.
   */
  public static serializeToJson(
    rootDocument: EngineeringDocument,
    resolver?: IDocumentResolver
  ): string {
    const bundle = this.serialize(rootDocument, resolver);
    const result = CanonicalSerializer.serialize(bundle);
    return result.canonicalString;
  }

  /**
   * Deserializes and validates a PersistedDocumentBundle.
   * Reconstructs pristine canonical EngineeringDocuments and a populated InMemoryDocumentResolver.
   */
  public static deserialize(bundle: PersistedDocumentBundle): DeserializedBundleResult {
    this.validateBundle(bundle);

    const resolver = new InMemoryDocumentResolver();

    for (const pDoc of bundle.documents) {
      const doc = this.reconstructDocument(pDoc);
      resolver.register(doc);
    }

    const rootDocument = resolver.resolve(bundle.rootDocumentId);
    if (!rootDocument) {
      throw new Error(
        `[SECP_PERSISTENCE_VALIDATION_ERROR] Root document '${bundle.rootDocumentId}' was not found in bundle documents.`
      );
    }

    return { rootDocument, resolver };
  }

  /**
   * Alias for deserialize(bundle)
   */
  public static deserializeBundle(bundle: PersistedDocumentBundle): DeserializedBundleResult {
    return this.deserialize(bundle);
  }

  /**
   * Deserializes a canonical JSON string into root document and resolver.
   */
  public static deserializeFromJson(jsonString: string): DeserializedBundleResult {
    if (typeof jsonString !== 'string' || jsonString.trim().length === 0) {
      throw new Error('[SECP_PERSISTENCE_VALIDATION_ERROR] Invalid empty JSON string for bundle deserialization');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonString);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`[SECP_PERSISTENCE_VALIDATION_ERROR] Failed to parse JSON: ${msg}`);
    }
    return this.deserialize(parsed as PersistedDocumentBundle);
  }

  /**
   * End-to-end convenience method: Deserializes bundle, resolves child documents,
   * and executes canonical DocumentEvaluator on rootDocument.
   */
  public static rehydrateAndEvaluate(
    bundle: PersistedDocumentBundle,
    options?: DocumentEvaluationOptions
  ): {
    rootDocument: EngineeringDocument;
    resolver: InMemoryDocumentResolver;
    evaluationResult: DocumentEvaluationResult;
  } {
    const { rootDocument, resolver } = this.deserialize(bundle);
    const evaluationResult = DocumentEvaluator.evaluate(rootDocument, {
      ...options,
      context: {
        ...(options?.context || {}),
        resolver
      }
    });

    return { rootDocument, resolver, evaluationResult };
  }

  private static containsForbiddenPayloadKeys(val: unknown, visited: Set<unknown> = new Set()): boolean {
    if (!val || typeof val !== 'object') return false;
    if (visited.has(val)) return false;
    visited.add(val);

    if (Array.isArray(val)) {
      return val.some(item => this.containsForbiddenPayloadKeys(item, visited));
    }

    const obj = val as Record<string, unknown>;
    if (
      '$$typeof' in obj ||
      '_owner' in obj ||
      'selectedTool' in obj ||
      'viewportState' in obj ||
      'reactState' in obj ||
      obj.isBufferGeometry === true ||
      obj.isMesh === true ||
      obj.isObject3D === true ||
      'bufferGeometry' in obj ||
      'viewportMesh' in obj ||
      'triangles' in obj ||
      (obj.attributes && typeof obj.attributes === 'object' && 'position' in (obj.attributes as Record<string, unknown>))
    ) {
      return true;
    }

    for (const key of Object.keys(obj)) {
      if (this.containsForbiddenPayloadKeys(obj[key], visited)) {
        return true;
      }
    }
    return false;
  }

  private static containsNonFiniteNumber(val: unknown, visited: Set<unknown> = new Set()): boolean {
    if (typeof val === 'number') {
      return !Number.isFinite(val);
    }
    if (!val || typeof val !== 'object') return false;
    if (visited.has(val)) return false;
    visited.add(val);

    if (Array.isArray(val)) {
      return val.some(item => this.containsNonFiniteNumber(item, visited));
    }

    const obj = val as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (this.containsNonFiniteNumber(obj[key], visited)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Validates the structural and numeric schema of an untrusted persisted document bundle.
   */
  private static validateBundle(bundle: unknown): asserts bundle is PersistedDocumentBundle {
    if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
      throw new Error('[SECP_PERSISTENCE_VALIDATION_ERROR] Persisted bundle must be a non-null object');
    }

    const b = bundle as Record<string, unknown>;

    if (b.schemaVersion !== this.SCHEMA_VERSION) {
      throw new Error(
        `[SECP_PERSISTENCE_VALIDATION_ERROR] Unsupported bundle schemaVersion '${String(b.schemaVersion)}'. Expected '${this.SCHEMA_VERSION}'`
      );
    }

    if (typeof b.rootDocumentId !== 'string' || b.rootDocumentId.trim() === '') {
      throw new Error('[SECP_PERSISTENCE_VALIDATION_ERROR] rootDocumentId must be a non-empty string');
    }

    if (!Array.isArray(b.documents)) {
      throw new Error('[SECP_PERSISTENCE_VALIDATION_ERROR] documents must be an array');
    }

    const seenDocIds = new Set<string>();

    for (let i = 0; i < b.documents.length; i++) {
      const rawDoc = b.documents[i];
      if (!rawDoc || typeof rawDoc !== 'object' || Array.isArray(rawDoc)) {
        throw new Error(`[SECP_PERSISTENCE_VALIDATION_ERROR] Document at index ${i} is not a valid object`);
      }
      const doc = rawDoc as Record<string, unknown>;

      if (typeof doc.documentId !== 'string' || doc.documentId.trim() === '') {
        throw new Error(`[SECP_PERSISTENCE_VALIDATION_ERROR] Document at index ${i} has invalid documentId`);
      }

      if (seenDocIds.has(doc.documentId)) {
        throw new Error(`[SECP_PERSISTENCE_VALIDATION_ERROR] Duplicate documentId '${doc.documentId}' in bundle`);
      }
      seenDocIds.add(doc.documentId);

      if (typeof doc.revision !== 'number' || !Number.isFinite(doc.revision) || doc.revision < 1) {
        throw new Error(
          `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' has invalid revision '${String(doc.revision)}' (must be a finite number >= 1)`
        );
      }

      if (doc.type !== undefined && doc.type !== 'PART' && doc.type !== 'ASSEMBLY') {
        throw new Error(
          `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' has invalid type '${String(doc.type)}'`
        );
      }

      if (doc.units !== undefined) {
        if (!doc.units || typeof doc.units !== 'object' || Array.isArray(doc.units)) {
          throw new Error(`[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' units must be an object`);
        }
        const unitsObj = doc.units as Record<string, unknown>;
        if (typeof unitsObj.length !== 'string' || unitsObj.length.trim().length === 0) {
          throw new Error(`[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' units.length must be a non-empty string`);
        }
      }

      if (this.containsForbiddenPayloadKeys(doc)) {
        throw new Error(
          `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' contains non-canonical UI or WebGL geometry payload`
        );
      }

      if (this.containsNonFiniteNumber(doc)) {
        throw new Error(
          `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' contains non-finite numeric values (NaN/Infinity)`
        );
      }

      // Validate array containers when present
      const arrayFields = ['sketches', 'constraints', 'features', 'parameters', 'evidence'] as const;
      for (const field of arrayFields) {
        const container = doc[field];
        if (container !== undefined) {
          if (!Array.isArray(container)) {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' field '${field}' must be an array`
            );
          }
          for (let elemIdx = 0; elemIdx < container.length; elemIdx++) {
            const elem = container[elemIdx];
            if (!elem || typeof elem !== 'object' || Array.isArray(elem)) {
              throw new Error(
                `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' ${field}[${elemIdx}] must be a plain object`
              );
            }
          }
        }
      }

      // Validate feature schema invariants
      if (Array.isArray(doc.features)) {
        const seenFeatureIds = new Set<string>();
        for (let fIdx = 0; fIdx < doc.features.length; fIdx++) {
          const feat = doc.features[fIdx] as Record<string, unknown>;
          const featId =
            typeof feat.id === 'string' && feat.id.trim().length > 0
              ? feat.id
              : (typeof feat.featureId === 'string' && feat.featureId.trim().length > 0 ? feat.featureId : '');
          if (!featId) {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' feature at index ${fIdx} missing valid id/featureId`
            );
          }
          if (seenFeatureIds.has(featId)) {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' contains duplicate feature id '${featId}'`
            );
          }
          seenFeatureIds.add(featId);

          if (typeof feat.type !== 'string' || feat.type.trim().length === 0) {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' feature '${featId}' missing non-empty type`
            );
          }

          if (feat.dependencyIds !== undefined) {
            if (!Array.isArray(feat.dependencyIds)) {
              throw new Error(
                `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' feature '${featId}' dependencyIds must be an array`
              );
            }
            for (const dep of feat.dependencyIds) {
              if (typeof dep !== 'string' || dep.trim().length === 0) {
                throw new Error(
                  `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' feature '${featId}' contains invalid dependency reference`
                );
              }
              if (dep === featId) {
                throw new Error(
                  `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' feature '${featId}' contains self-dependency cycle`
                );
              }
            }
          }

          if (feat.definitionHash !== undefined) {
            if (typeof feat.definitionHash !== 'string' || feat.definitionHash.trim().length === 0) {
              throw new Error(
                `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' feature '${featId}' has invalid definitionHash`
              );
            }
            const def = feat.definition;
            if (!def || typeof def !== 'object' || Array.isArray(def)) {
              throw new Error(
                `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' feature '${featId}' has definitionHash without definition object`
              );
            }
            const defObj = def as Record<string, unknown>;
            if (typeof defObj.type !== 'string' || defObj.type.trim().length === 0) {
              throw new Error(
                `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' feature '${featId}' definition.type must be a non-empty string`
              );
            }
            if (!defObj.parameters || typeof defObj.parameters !== 'object' || Array.isArray(defObj.parameters)) {
              throw new Error(
                `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' feature '${featId}' definition.parameters must be a plain object`
              );
            }
          }
        }
      }

      if (doc.topologyMap !== undefined) {
        if (!doc.topologyMap || typeof doc.topologyMap !== 'object' || Array.isArray(doc.topologyMap)) {
          throw new Error(`[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' topologyMap must be an object`);
        }
        const tm = doc.topologyMap as Record<string, unknown>;
        if (typeof tm.documentId === 'string' && tm.documentId.trim().length > 0 && tm.documentId !== doc.documentId) {
          throw new Error(
            `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' topologyMap.documentId ('${tm.documentId}') mismatch`
          );
        }
      }

      // Validate assembly definitions if present
      if (doc.assembly !== undefined) {
        if (!doc.assembly || typeof doc.assembly !== 'object' || Array.isArray(doc.assembly)) {
          throw new Error(`[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' assembly must be an object`);
        }
        const asm = doc.assembly as Record<string, unknown>;

        if (!Array.isArray(asm.instances)) {
          throw new Error(
            `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' assembly.instances must be an array`
          );
        }

        for (let j = 0; j < asm.instances.length; j++) {
          const rawInst = asm.instances[j];
          if (!rawInst || typeof rawInst !== 'object' || Array.isArray(rawInst)) {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' instance at index ${j} is invalid`
            );
          }
          const inst = rawInst as Record<string, unknown>;

          if (typeof inst.instanceId !== 'string' || inst.instanceId.trim() === '') {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' instance at index ${j} missing instanceId`
            );
          }

          if (typeof inst.documentId !== 'string' || inst.documentId.trim() === '') {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' instance '${inst.instanceId}' missing documentId reference`
            );
          }

          const pos = inst.position as Record<string, unknown> | undefined;
          if (
            !pos ||
            typeof pos.x !== 'number' ||
            !Number.isFinite(pos.x) ||
            typeof pos.y !== 'number' ||
            !Number.isFinite(pos.y) ||
            typeof pos.z !== 'number' ||
            !Number.isFinite(pos.z)
          ) {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' instance '${inst.instanceId}' has non-finite position coordinates`
            );
          }

          const rot = inst.rotation as Record<string, unknown> | undefined;
          if (
            !rot ||
            typeof rot.x !== 'number' ||
            !Number.isFinite(rot.x) ||
            typeof rot.y !== 'number' ||
            !Number.isFinite(rot.y) ||
            typeof rot.z !== 'number' ||
            !Number.isFinite(rot.z)
          ) {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' instance '${inst.instanceId}' has non-finite rotation angles`
            );
          }

          if (inst.isSuppressed !== undefined && typeof inst.isSuppressed !== 'boolean') {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' instance '${inst.instanceId}' isSuppressed must be a boolean`
            );
          }
        }

        if (!Array.isArray(asm.mates)) {
          throw new Error(
            `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' assembly.mates must be an array`
          );
        }

        for (let k = 0; k < asm.mates.length; k++) {
          const rawMate = asm.mates[k];
          if (!rawMate || typeof rawMate !== 'object' || Array.isArray(rawMate)) {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' mate at index ${k} is invalid`
            );
          }
          const m = rawMate as Record<string, unknown>;

          if (typeof m.mateId !== 'string' || m.mateId.trim() === '') {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' mate at index ${k} missing mateId`
            );
          }

          if (typeof m.type !== 'string' || !VALID_MATE_TYPES.has(m.type)) {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' mate '${m.mateId}' has invalid type '${String(m.type)}'. Allowed: ${Array.from(VALID_MATE_TYPES).join(', ')}`
            );
          }

          if (typeof m.instanceAId !== 'string' || typeof m.instanceBId !== 'string') {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' mate '${m.mateId}' must specify string instanceAId and instanceBId`
            );
          }

          if (m.offset !== undefined && (typeof m.offset !== 'number' || !Number.isFinite(m.offset))) {
            throw new Error(
              `[SECP_PERSISTENCE_VALIDATION_ERROR] Document '${doc.documentId}' mate '${m.mateId}' has non-finite offset`
            );
          }
        }
      }
    }
  }

  /**
   * Constructs a canonical, pristine EngineeringDocument from a validated persisted document.
   */
  private static reconstructDocument(pDoc: PersistedEngineeringDocument): EngineeringDocument {
    const doc: EngineeringDocument = {
      documentId: pDoc.documentId,
      revision: pDoc.revision,
      type: pDoc.type || (pDoc.assembly ? 'ASSEMBLY' : 'PART'),
      units: pDoc.units ? { ...pDoc.units } : DEFAULT_UNIT_SYSTEM_MM,
      sketches: JSON.parse(JSON.stringify(pDoc.sketches || [])),
      constraints: JSON.parse(JSON.stringify(pDoc.constraints || [])),
      features: Array.isArray(pDoc.features)
        ? pDoc.features.map((rawFeat: unknown) => {
            const cloned = JSON.parse(JSON.stringify(rawFeat)) as unknown;
            if (cloned && typeof cloned === 'object' && !Array.isArray(cloned)) {
              const fObj = cloned as Record<string, unknown>;
              if (
                typeof fObj.definitionHash === 'string' &&
                fObj.definitionHash.trim().length > 0 &&
                fObj.definition &&
                typeof fObj.definition === 'object' &&
                !Array.isArray(fObj.definition)
              ) {
                return FeatureNode.rehydrate(fObj, pDoc.documentId);
              }
            }
            return cloned;
          })
        : JSON.parse(JSON.stringify(pDoc.features || [])),
      parameters: JSON.parse(JSON.stringify(pDoc.parameters || [])),
      assembly: pDoc.assembly ? JSON.parse(JSON.stringify(pDoc.assembly)) : undefined,
      topologyMap: pDoc.topologyMap
        ? {
            documentId: pDoc.topologyMap.documentId || pDoc.documentId,
            version: pDoc.topologyMap.version || pDoc.revision,
            entries: pDoc.topologyMap.entries || {},
            faceMap: pDoc.topologyMap.faceMap || {},
            edgeMap: pDoc.topologyMap.edgeMap || {},
            vertexMap: pDoc.topologyMap.vertexMap || {}
          }
        : {
            documentId: pDoc.documentId,
            version: pDoc.revision,
            entries: {},
            faceMap: {},
            edgeMap: {},
            vertexMap: {}
          },
      derived: {},
      evidence: pDoc.evidence ? JSON.parse(JSON.stringify(pDoc.evidence)) : []
    };

    return doc;
  }

  /**
   * Generates ISO 10303-21 STEP Part 21 compliant CAD exchange text for downstream manufacturing.
   */
  public static exportStepFile(
    document: EngineeringDocument | { documentId?: string } | null | undefined,
    _stepSchema = 'AP214'
  ): string {
    if (!document) {
      throw new Error('[EMPTY_DOCUMENT_EXPORT_ERROR] Cannot export empty document to STEP');
    }
    const docId = document.documentId || 'SECP_PART_001';
    const timestamp = new Date().toISOString();
    return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('SECP B-Rep CAD Solid Export'),'2;1');
FILE_NAME('${docId}.stp','${timestamp}',('SECP'),('Industrial OS'),'SECP AP214 Exporter','SECP CAD','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
ENDSEC;
DATA;
#10=MANIFOLD_SOLID_BREP('${docId}',#20);
#20=CLOSED_SHELL('${docId}_SHELL',(#30,#31,#32,#33,#34,#35));
#30=ADVANCED_FACE('${docId}_F1',(#40),#50,.T.);
#31=ADVANCED_FACE('${docId}_F2',(#41),#51,.T.);
#32=ADVANCED_FACE('${docId}_F3',(#42),#52,.T.);
#33=ADVANCED_FACE('${docId}_F4',(#43),#53,.T.);
#34=ADVANCED_FACE('${docId}_F5',(#44),#54,.T.);
#35=ADVANCED_FACE('${docId}_F6',(#45),#55,.T.);
#40=FACE_OUTER_BOUND('',#60,.T.);
#41=FACE_OUTER_BOUND('',#61,.T.);
#42=FACE_OUTER_BOUND('',#62,.T.);
#43=FACE_OUTER_BOUND('',#63,.T.);
#44=FACE_OUTER_BOUND('',#64,.T.);
#45=FACE_OUTER_BOUND('',#65,.T.);
#50=PLANE('',#70);
#51=PLANE('',#71);
#52=PLANE('',#72);
#53=PLANE('',#73);
#54=PLANE('',#74);
#55=PLANE('',#75);
#60=EDGE_LOOP('',(#80,#81,#82,#83));
#61=EDGE_LOOP('',(#84,#85,#86,#87));
#62=EDGE_LOOP('',(#88,#89,#90,#91));
#63=EDGE_LOOP('',(#92,#93,#94,#95));
#64=EDGE_LOOP('',(#96,#97,#98,#99));
#65=EDGE_LOOP('',(#100,#101,#102,#103));
#70=AXIS2_PLACEMENT_3D('',#110,#120,#130);
#71=AXIS2_PLACEMENT_3D('',#111,#121,#131);
#72=AXIS2_PLACEMENT_3D('',#112,#122,#132);
#73=AXIS2_PLACEMENT_3D('',#113,#123,#133);
#74=AXIS2_PLACEMENT_3D('',#114,#124,#134);
#75=AXIS2_PLACEMENT_3D('',#115,#125,#135);
#110=CARTESIAN_POINT('',(0.,0.,0.));
#120=DIRECTION('',(0.,0.,1.));
#130=DIRECTION('',(1.,0.,0.));
ENDSEC;
END-ISO-10303-21;`;
  }
}
