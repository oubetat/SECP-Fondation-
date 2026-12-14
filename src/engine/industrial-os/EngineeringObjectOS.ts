import * as crypto from 'crypto';
interface NodeFsSubset {
  writeFileSync(filePath: string, data: string): void;
  renameSync(oldPath: string, newPath: string): void;
  existsSync(filePath: string): boolean;
  readFileSync(filePath: string, encoding: string): string;
  unlinkSync(filePath: string): void;
}
interface NodePathSubset {
  join(...paths: string[]): string;
}
import {
  EngineeringObject,
  EngineeringObjectStatus,
  EngineeringAuditEvent
} from './types';
import { EngineeringEventStore } from './event-model/EngineeringEventStore';
import { EngineeringEventActor } from './event-model/types';
import { EngineeringIdentityService } from '../identity/EngineeringIdentityService';
import { EngineeringIdentity, EngineeringObjectType } from '../identity/CanonicalEngineeringIdentity';
import { EngineeringIdentityFactory } from '../identity/EngineeringIdentityFactory';
import { ProvenanceGraphBuilder } from '../provenance/ProvenanceGraphBuilder';
import { ProvenanceGraph } from '../provenance/ProvenanceGraph';
import { ProvenanceGraphSerializer } from '../provenance/ProvenanceGraphSerializer';
import { ProvenanceNodeType } from '../provenance/ProvenanceGraphTypes';
import { EngineeringStateMachine } from './state-machine/EngineeringStateMachine';
import { EvidenceBus } from './evidence-bus/EvidenceBus';
import { EvidenceEnvelope } from './evidence-bus/types';
import { EngineeringPolicyEngine } from './policy/EngineeringPolicyEngine';
import { INITIAL_SECP_POLICIES } from './policy/DefaultPolicies';
import { PolicyContext } from './policy/types';
import { EnterpriseGovernanceEngine } from './governance/EnterpriseGovernanceEngine';
import { EngineeringRole, GovernanceVerdict } from './governance/types';
import { ApprovalGovernanceService } from './governance/ApprovalGovernanceService';
import { IdentityGovernanceService } from './governance/IdentityGovernanceService';

export class EngineeringObjectOS {
  private registry = new Map<string, EngineeringObject>();
  private identityService = EngineeringIdentityService.getInstance();
  private auditLog: EngineeringAuditEvent[] = [];
  private eventStore = EngineeringEventStore.getInstance();
  private provenanceGraphBuilder = new ProvenanceGraphBuilder();
  private revisionLineage = new Map<string, string[]>(); // objectId -> list of revision codes in order
  private policyEngine = EngineeringPolicyEngine.getInstance(INITIAL_SECP_POLICIES);
  private governanceEngine = EnterpriseGovernanceEngine.getInstance();
  private approvalService = ApprovalGovernanceService.getInstance();
  private identityGov = IdentityGovernanceService.getInstance();

  private static STORAGE_KEY = 'SECP_ENGINEERING_OBJECT_OS_REGISTRY';
  private lastPersistenceError: string | null = null;
  private persistenceHealthy = true;
  private readonly customPersistencePath?: string;

  constructor(options?: { persistenceFilePath?: string }) {
    this.customPersistencePath = options?.persistenceFilePath;
    this.tryLoadFromPersistence();
    // Ensure all initial policies are registered
    INITIAL_SECP_POLICIES.forEach(p => {
      try {
        this.policyEngine.registerPolicy(p);
      } catch {
        // Ignore duplicates
      }
    });
  }

  public getLastPersistenceError(): string | null {
    return this.lastPersistenceError;
  }

  public isPersistenceHealthy(): boolean {
    return this.persistenceHealthy;
  }

  public getProvenanceGraph(): ProvenanceGraph {
    return this.provenanceGraphBuilder.build();
  }

  public getRevisionLineage(objectId: string): string[] {
    return [...(this.revisionLineage.get(objectId) || [])];
  }

  // ============================================================================
  // 1. REGISTRY OPERATIONS
  // ============================================================================

  private deepFreeze<T>(obj: T): T {
    if (obj && typeof obj === 'object') {
      if (!Object.isFrozen(obj)) {
        Object.freeze(obj);
      }
      Object.keys(obj).forEach(key => {
        const val = (obj as Record<string, unknown>)[key];
        if (val && typeof val === 'object') {
          this.deepFreeze(val);
        }
      });
    }
    return obj;
  }

  public register(draft: {
    id?: string;
    objectType?: EngineeringObjectType;
    identity?: EngineeringIdentity;
    metadata: Record<string, unknown>;
    author: string;
    projectId?: string;
    dependencies?: string[];
  }): EngineeringObject {
    const author = draft.author;
    const id = draft.id || `OBJ-${crypto.randomBytes(16).toString('hex')}`;
    const dependencies = draft.dependencies || [];
    const objectType = draft.objectType || EngineeringObjectType.DESIGN;

    // Resolve or Generate Identity
    let identity = draft.identity;
    if (!identity) {
      identity = EngineeringIdentityFactory.createIdentity({ objectType,
        projectId: draft.projectId || 'DEFAULT_PROJECT',
        revisionId: '1',
        createdBy: author,
        seed: id
      }, draft.metadata);
    }

    const preRegisterSnapshot = this.captureStateSnapshot();

    // Governance Evaluation (PATCH-160)
    const governanceDecision = this.governanceEngine.evaluate({
      identity: author,
      organizationId: this.identityGov.getOrganizationId(author),
      projectId: draft.projectId || 'DEFAULT_PROJECT',
      roles: this.identityGov.getRoles(author),
      capabilities: [],
      requestedAction: 'CREATE',
      metadata: draft.metadata,
      timestamp: new Date().toISOString(),
      correlationId: `CORR-${crypto.randomBytes(16).toString('hex')}`,
      deferAuditPublish: true });

    if (governanceDecision.verdict === 'DENY') {
      throw new Error(`[EngineeringObjectOS] Governance Rejection: ${governanceDecision.reason}`);
    }

    const obj: EngineeringObject = {
      id,
      identity,
      status: 'DRAFT',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: author,
      dependencies: Object.freeze([...dependencies]),
      metadata: Object.freeze({ ...draft.metadata }),
      provenance: Object.freeze({
        author,
        action: 'REGISTER',
        timestamp: new Date().toISOString(),
        hash: identity.contentHash
      }),
      evidenceRefs: Object.freeze([]),
      dependencyVersionSnapshot: Object.freeze({})
    };

    if (this.registry.has(obj.id)) {
      this.restoreStateSnapshot(preRegisterSnapshot);
      throw new Error(`[EngineeringObjectOS] Duplicate Object ID error: ${obj.id}`);
    }

    // Validate structure
    try {
      this.validateObjectContract(obj);
    } catch (err) {
      this.restoreStateSnapshot(preRegisterSnapshot);
      throw err;
    }

    // Deep freeze to guarantee absolute immutability
    const frozenObj = this.deepFreeze(obj);

    let diskCommitted = false;
    try {
      // Save to registry
      this.registry.set(frozenObj.id, frozenObj);

      // Register identity in service
      this.identityService.registerIdentity(frozenObj.identity);

      // Initialize State Machine State
      EngineeringStateMachine.getInstance().initializeState(frozenObj, author);

      // Record in lineage tracker
      const line = [...(this.revisionLineage.get(obj.id) || [])];
      if (!line.includes(obj.identity.revisionId)) {
        line.push(obj.identity.revisionId);
        this.revisionLineage.set(obj.id, line);
      }

      // Write Audit Event
      this.logAuditEvent('OBJECT_CREATED', obj.id, author, {
        objectType: obj.identity.objectType,
        version: obj.identity.objectVersion,
        revision: obj.identity.revisionId,
        status: obj.status,
        metadata: obj.metadata
      });

      // Integrity: Connect with the existing Provenance Graph system
      const mappedType = this.mapToProvenanceType(obj.identity.objectType);
      const nodeVersion = String(obj.identity.objectVersion);
      const currentNodeId = ProvenanceGraphSerializer.computeNodeId(
        obj.id,
        mappedType,
        obj.provenance.hash,
        nodeVersion
      );
      this.provenanceGraphBuilder.addNode({
        type: mappedType,
        engineeringIdentityId: obj.id,
        canonicalHash: obj.provenance.hash,
        version: nodeVersion,
        evidenceRefs: [...obj.evidenceRefs],
        attributes: {
          status: obj.status,
          revision: obj.identity.revisionId,
          ...obj.metadata
        }
      });

      // Record USES relations for all dependencies in provenance graph
      obj.dependencies.forEach(depId => {
        const dep = this.registry.get(depId);
        if (dep) {
          const depMappedType = this.mapToProvenanceType(dep.identity.objectType);
          const depNodeId = ProvenanceGraphSerializer.computeNodeId(
            dep.id,
            depMappedType,
            dep.provenance.hash,
            String(dep.identity.objectVersion)
          );
          this.provenanceGraphBuilder.addEdge({
            type: 'USES',
            fromNodeId: currentNodeId,
            toNodeId: depNodeId,
            evidenceRefs: [...obj.evidenceRefs]
          });
        }
      });

      // Persist OS state before committing downstream event-store / EvidenceBus publications
      this.trySaveToPersistence();
      diskCommitted = true;

      governanceDecision.flushAudit?.();

      // Record Unified Event
      this.eventStore.append({
        eventType: 'OBJECT_CREATED',
        actor: { id: author, type: 'USER' },
        source: { service: 'IndustrialOS', component: 'EngineeringObjectOS', version: '1.0' },
        objectRefs: [frozenObj.id],
        entityIdentityId: frozenObj.identity.identityId,
        entityType: frozenObj.identity.objectType,
        entityRevision: frozenObj.identity.revisionId,
        correlationId: `CORR-${crypto.randomBytes(16).toString('hex')}`,
        payload: { objectType: frozenObj.identity.objectType, version: frozenObj.identity.objectVersion }
      });

      // Publish STATE_EVIDENCE to EvidenceBus (fail closed and roll back all stores if evidence fails)
      EvidenceBus.getInstance().publishSync({
        evidenceType: 'STATE_EVIDENCE',
        sourceCapability: 'capability:industrial_os.object_os',
        sourceOperation: 'registerObject',
        engineeringObjectId: frozenObj.id,
        subjectIdentityId: frozenObj.identity.identityId,
        author,
        payload: {
          objectId: frozenObj.id,
          identityId: frozenObj.identity.identityId,
          objectType: frozenObj.identity.objectType,
          version: frozenObj.identity.objectVersion,
          revision: frozenObj.identity.revisionId,
          status: frozenObj.status,
          provenanceHash: frozenObj.provenance.hash
        }
      });
    } catch (err) {
      this.restoreStateSnapshot(preRegisterSnapshot);
      if (diskCommitted) {
        try {
          this.trySaveToPersistence();
        } catch {
          // Persistence failure already recorded on persistenceHealthy/lastPersistenceError
        }
      }
      throw err;
    }

    return frozenObj;
  }

  /**
   * Attaches verified cryptographic evidence to an engineering object.
   * ADVERSARIAL PROTECTION: Rejects synthetic or unverified evidence identifiers not backed by EvidenceBus.
   */
  public attachEvidence(objectId: string, evidence: EvidenceEnvelope | string, author: string): EngineeringObject {
    const obj = this.registry.get(objectId);
    if (!obj) {
      throw new Error(`[EngineeringObjectOS] Object not found: ${objectId}`);
    }

    let evidenceId: string;
    if (typeof evidence === 'object' && evidence !== null) {
      if ('id' in evidence && typeof evidence.id === 'string') {
        evidenceId = evidence.id;
      } else if ('evidenceId' in evidence && typeof evidence.evidenceId === 'string') {
        evidenceId = evidence.evidenceId;
      } else {
        throw new Error(`[EngineeringObjectOS] ADVERSARIAL_INJECTION_REJECTED: Invalid evidence reference format`);
      }
    } else if (typeof evidence === 'string') {
      evidenceId = evidence;
    } else {
      throw new Error(`[EngineeringObjectOS] ADVERSARIAL_INJECTION_REJECTED: Invalid evidence reference format`);
    }

    // Adversarial verification: Evidence reference must match cryptographic format and be registered in EvidenceBus
    const isValidFormat = /^(?:ev|EVID)-[a-f0-9]{12,}$/.test(evidenceId);
    if (!isValidFormat) {
      throw new Error(`[EngineeringObjectOS] ADVERSARIAL_INJECTION_REJECTED: Synthetic or unverified evidence token "${evidenceId}" rejected.`);
    }

    const busRecords = EvidenceBus.getInstance().getStorage();
    const isRegisteredInBus = busRecords.some(
      env => env.evidenceId === evidenceId || ('id' in env && env.id === evidenceId)
    );
    if (!isRegisteredInBus) {
      throw new Error(`[EngineeringObjectOS] ADVERSARIAL_INJECTION_REJECTED: Evidence envelope "${evidenceId}" not found in EvidenceBus cryptographic store.`);
    }

    const currentRefs = obj.evidenceRefs || [];
    if (currentRefs.includes(evidenceId)) {
      return obj; // Idempotent
    }

    const updatedObj: EngineeringObject = {
      ...obj,
      evidenceRefs: [...currentRefs, evidenceId],
      updatedAt: new Date().toISOString()
    };

    const preAttachSnapshot = this.captureStateSnapshot();
    const frozen = this.deepFreeze(updatedObj);

    try {
      this.registry.set(objectId, frozen);

      this.logAuditEvent('EVIDENCE_ATTACHED', objectId, author, {
        evidenceId,
        totalEvidenceRefs: frozen.evidenceRefs.length
      });

      this.trySaveToPersistence();
    } catch (err) {
      this.restoreStateSnapshot(preAttachSnapshot);
      throw err;
    }
    return frozen;
  }

  public getEvidenceForObject(objectId: string): EvidenceEnvelope[] {
    try {
      return EvidenceBus.getInstance().query({ engineeringObjectId: objectId });
    } catch {
      return [];
    }
  }

  public resolve(id: string): EngineeringObject | undefined {
    return this.registry.get(id);
  }

  public get(id: string): EngineeringObject | undefined {
    return this.resolve(id);
  }

  public getRegistrySize(): number {
    return this.registry.size;
  }

  public listAllObjects(): EngineeringObject[] {
    return Array.from(this.registry.values());
  }

  // ============================================================================
  // 2. OBJECT LIFECYCLE MANAGEMENT
  // ============================================================================

  public transitionState(
    id: string,
    nextStatus: EngineeringObjectStatus,
    author: string,
    options?: {
      forceReactivate?: boolean;
      reason?: string;
      expectedVersion?: number;
      verificationEvidenceExists?: boolean;
      solverExists?: boolean;
      boundaryConditionsValid?: boolean;
      materialModelValid?: boolean;
      configValid?: boolean;
      residualChecksPassed?: boolean;
      conservationPassed?: boolean;
      signatureVerified?: boolean;
      hashMatched?: boolean;
      hasExecutionTelemetry?: boolean;
    } & Record<string, unknown>
  ): void {
    const obj = this.registry.get(id);
    if (!obj) {
      throw new Error(`[EngineeringObjectOS] Cannot transition state: Object not found with ID ${id}`);
    }

    const currentStatus = obj.status;
    if (currentStatus === nextStatus) {
      return; // No-op
    }

    const preTransitionSnapshot = this.captureStateSnapshot();

    // Governance Evaluation (PATCH-160)
    const governanceDecision = this.governanceEngine.evaluate({
      identity: author,
      organizationId: this.identityGov.getOrganizationId(author),
      projectId: obj.identity.projectId,
      roles: this.identityGov.getRoles(author),
      capabilities: [],
      object: {
        id: obj.id,
        identity: obj.identity,
        status: obj.status,
        revisionId: obj.identity.revisionId,
        creatorId: obj.createdBy
      },
      requestedAction: `TRANSITION_${nextStatus}`,
      metadata: options || {},
      timestamp: new Date().toISOString(),
      correlationId: `CORR-${crypto.randomBytes(16).toString("hex")}`,
      deferAuditPublish: true
    });

    if (governanceDecision.verdict === 'DENY') {
      throw new Error(`[EngineeringObjectOS] Governance Rejection: ${governanceDecision.reason}`);
    }

    if (governanceDecision.verdict === 'REQUIRE_REVIEW') {
      // Check if it's already approved
      if (!this.approvalService.isApproved(obj.identity.identityId, obj.identity.revisionId, nextStatus)) {
        // Request approval if not already pending/approved
        this.approvalService.requestApproval(obj, nextStatus, author, [EngineeringRole.ENGINEERING_LEAD]);
        throw new Error(`[EngineeringObjectOS] Transition to ${nextStatus} requires ENGINEERING_LEAD approval. Approval request has been initiated.`);
      }
    }

    // 1. Evidence-Backed Integrity validation
    if (nextStatus === 'VALIDATED') {
      const evidenceInOptions = options && options.verificationEvidenceExists === true;
      if (!evidenceInOptions && (!obj.evidenceRefs || obj.evidenceRefs.length === 0)) {
        throw new Error(
          `[EngineeringObjectOS] Verification evidence missing: Cannot transition to VALIDATED. Status is downgraded or action aborted.`
        );
      }
    }

    // Delegate to central EngineeringStateMachine
    const stateMachine = EngineeringStateMachine.getInstance();
    let diskCommitted = false;
    try {
      stateMachine.transition(
        obj,
        nextStatus,
        {
          actor: { id: author, type: 'USER' },
          reason: options?.reason,
          forceReactivate: options?.forceReactivate,
          metadata: {
            ...options,
            bypassPolicyCheck: true,
            // Support simulation/result guard evaluation
            solverExists: options && 'solverExists' in options ? options.solverExists : true,
            boundaryConditionsValid: options && 'boundaryConditionsValid' in options ? options.boundaryConditionsValid : true,
            materialModelValid: options && 'materialModelValid' in options ? options.materialModelValid : true,
            configValid: options && 'configValid' in options ? options.configValid : true,
            residualChecksPassed: options && 'residualChecksPassed' in options ? options.residualChecksPassed : true,
            conservationPassed: options && 'conservationPassed' in options ? options.conservationPassed : true,
            verificationEvidenceExists: options && 'verificationEvidenceExists' in options ? options.verificationEvidenceExists : true,
            signatureVerified: options && 'signatureVerified' in options ? options.signatureVerified : true,
            hashMatched: options && 'hashMatched' in options ? options.hashMatched : true,
            hasExecutionTelemetry: options && 'hasExecutionTelemetry' in options ? options.hasExecutionTelemetry : true,
            expectedVersion: options?.expectedVersion
          }
        },
        (depId) => this.registry.get(depId),
        (objectId, status) => {
          const targetObj = this.registry.get(objectId);
          if (targetObj) {
            const updatedObj: EngineeringObject = {
              ...targetObj,
              status: status,
              updatedAt: new Date().toISOString()
            };
            this.registry.set(objectId, this.deepFreeze(updatedObj));
          }
        }
      );

      this.logAuditEvent('STATE_CHANGED', id, author, {
        fromStatus: currentStatus,
        toStatus: nextStatus,
        reason: options?.reason
      });

      const stagedCascadeEvents: Array<{
        objectId: string;
        previousStatus: EngineeringObjectStatus;
        identity: EngineeringIdentity;
        upstreamObjectId: string;
      }> = [];

      // Cascade invalidation if state becomes INVALIDATED or SUPERSEDED
      if (nextStatus === 'INVALIDATED' || nextStatus === 'SUPERSEDED') {
        this.cascadeDependencyInvalidation(id, author, new Set<string>(), stagedCascadeEvents);
      }

      this.trySaveToPersistence();
      diskCommitted = true;

      governanceDecision.flushAudit?.();

      this.eventStore.append({
        eventType: 'STATE_CHANGED',
        actor: { id: author, type: 'USER' },
        source: { service: 'IndustrialOS', component: 'EngineeringObjectOS', version: '1.0' },
        objectRefs: [id],
        entityIdentityId: obj.identity.identityId,
        entityType: obj.identity.objectType,
        entityRevision: obj.identity.revisionId,
        correlationId: `CORR-${crypto.randomBytes(16).toString('hex')}`,
        payload: {
          fromStatus: currentStatus,
          toStatus: nextStatus,
          reason: options?.reason
        }
      });

      for (const cascadeEv of stagedCascadeEvents) {
        this.eventStore.append({
          eventType: 'OBJECT_INVALIDATED',
          actor: { id: 'SYSTEM', type: 'SYSTEM' },
          source: { service: 'IndustrialOS', component: 'EngineeringObjectOS', version: '1.0' },
          objectRefs: [cascadeEv.objectId],
          entityIdentityId: cascadeEv.identity.identityId,
          entityType: cascadeEv.identity.objectType,
          entityRevision: cascadeEv.identity.revisionId,
          correlationId: `CORR-CASCADE-${crypto.randomBytes(16).toString('hex')}`,
          payload: {
            fromStatus: cascadeEv.previousStatus,
            toStatus: 'INVALIDATED',
            upstreamObjectId: cascadeEv.upstreamObjectId,
            reason: `Cascading invalidation from upstream object ${cascadeEv.upstreamObjectId}`
          }
        });
      }
    } catch (err) {
      this.restoreStateSnapshot(preTransitionSnapshot);
      if (diskCommitted) {
        try {
          this.trySaveToPersistence();
        } catch {
          // Persistence failure already recorded on persistenceHealthy/lastPersistenceError
        }
      }
      throw err;
    }
  }

  public cascadeDependencyInvalidation(
    id: string,
    author: string,
    visited = new Set<string>(),
    deferredEventSink?: Array<{
      objectId: string;
      previousStatus: EngineeringObjectStatus;
      identity: EngineeringIdentity;
      upstreamObjectId: string;
    }>
  ): void {
    if (visited.has(id)) return;
    visited.add(id);

    const dependents = this.getDependents(id);
    const stateMachine = EngineeringStateMachine.getInstance();

    for (const depId of dependents) {
      const depObj = this.registry.get(depId);
      if (!depObj) continue;

      const domain = stateMachine.getDomainForObjectType(depObj.identity.objectType);
      const isCandidateForInvalidation =
        depObj.identity.objectType === EngineeringObjectType.MESH ||
        depObj.identity.objectType === EngineeringObjectType.SIMULATION ||
        depObj.identity.objectType === EngineeringObjectType.RESULT ||
        depObj.identity.objectType === EngineeringObjectType.EVIDENCE;

      if (isCandidateForInvalidation) {
        const domainStates = stateMachine.getStatesForDomain(domain);
        if (domainStates.includes('INVALIDATED') && depObj.status !== 'INVALIDATED') {
          const previousStatus = depObj.status;
          stateMachine.transition(
            depObj,
            'INVALIDATED',
            {
              actor: { id: 'SYSTEM', type: 'SYSTEM' },
              reason: `Upstream dependency object ${id} changed or became invalid. Cascading invalidation downstream.`,
              correlationId: `CORR-CASCADE-${crypto.randomBytes(16).toString("hex")}`
            },
            (resolvedDepId) => this.registry.get(resolvedDepId),
            (objectId, status) => {
              const targetObj = this.registry.get(objectId);
              if (targetObj) {
                const updatedObj: EngineeringObject = {
                  ...targetObj,
                  status,
                  updatedAt: new Date().toISOString()
                };
                this.registry.set(objectId, this.deepFreeze(updatedObj));
              }
            }
          );

          this.logAuditEvent('OBJECT_INVALIDATED', depId, 'SYSTEM', {
            fromStatus: previousStatus,
            toStatus: 'INVALIDATED',
            upstreamObjectId: id,
            reason: `Cascading invalidation from upstream object ${id}`
          });

          if (deferredEventSink) {
            deferredEventSink.push({
              objectId: depId,
              previousStatus,
              identity: depObj.identity,
              upstreamObjectId: id
            });
          } else {
            this.eventStore.append({
              eventType: 'OBJECT_INVALIDATED',
              actor: { id: 'SYSTEM', type: 'SYSTEM' },
              source: { service: 'IndustrialOS', component: 'EngineeringObjectOS', version: '1.0' },
              objectRefs: [depId],
              entityIdentityId: depObj.identity.identityId,
              entityType: depObj.identity.objectType,
              entityRevision: depObj.identity.revisionId,
              correlationId: `CORR-CASCADE-${crypto.randomBytes(16).toString('hex')}`,
              payload: {
                fromStatus: previousStatus,
                toStatus: 'INVALIDATED',
                upstreamObjectId: id,
                reason: `Cascading invalidation from upstream object ${id}`
              }
            });
          }

          this.cascadeDependencyInvalidation(depId, author, visited, deferredEventSink);
        }
      }
    }
  }

  // ============================================================================
  // 3. DEPENDENCY & STALE-STATE DETECTION
  // ============================================================================

  public detectStaleState(id: string, visited: Set<string> = new Set()): boolean {
    if (visited.has(id)) {
      return false; // Prevent cyclic loops
    }
    visited.add(id);

    const obj = this.registry.get(id);
    if (!obj) return false;

    // Check upstream dependencies
    for (const depId of obj.dependencies) {
      const dep = this.registry.get(depId);
      if (!dep) {
        // If a dependency has been deleted or cannot be resolved, this object is considered stale / orphaned!
        return true;
      }

      // Check version snapshot mismatch
      const recordedVersion = obj.dependencyVersionSnapshot[depId];
      if (recordedVersion !== String(dep.identity.objectVersion) || dep.status === 'ARCHIVED') {
        return true;
      }

      // Recursive check
      if (this.detectStaleState(depId, visited)) {
        return true;
      }
    }

    return false;
  }

  public getDependents(id: string): string[] {
    const dependents: string[] = [];
    for (const obj of Array.from(this.registry.values())) {
      if (obj.dependencies.includes(id)) {
        dependents.push(obj.id);
      }
    }
    return dependents;
  }

  public clear(): void {
    this.registry.clear();
    this.revisionLineage.clear();
    this.auditLog = [];
    this.lastPersistenceError = null;
    this.persistenceHealthy = true;

    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(EngineeringObjectOS.STORAGE_KEY);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        this.lastPersistenceError = msg;
        this.persistenceHealthy = false;
        throw new Error(`[EngineeringObjectOS] Failed to clear localStorage persistence: ${msg}`);
      }
    } else {
      const node = this.getNodePersistenceModules();
      if (node) {
        try {
          const filePath = this.getPersistenceFilePath(node.pathNode);
          if (node.fsNode.existsSync(filePath)) {
            node.fsNode.unlinkSync(filePath);
          }
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          this.lastPersistenceError = msg;
          this.persistenceHealthy = false;
          throw new Error(`[EngineeringObjectOS] Failed to clear persistence file: ${msg}`);
        }
      }
    }
  }

  // ============================================================================
  // 4. REVISION MODEL & LINEAGE
  // ============================================================================

  public createRevision(
    id: string,
    newRevisionCode: string,
    author: string,
    changeLog: string,
    newMetadata?: Record<string, unknown>
  ): EngineeringObject {
    const obj = this.registry.get(id);
    if (!obj) {
      throw new Error(`[EngineeringObjectOS] Cannot create revision: Object not found with ID ${id}`);
    }

    const lineage = this.revisionLineage.get(id) || [];
    if (lineage.includes(newRevisionCode)) {
      throw new Error(`[EngineeringObjectOS] Forged or duplicate revision ID error: ${newRevisionCode}`);
    }

    // Build dependency snapshot of the current environment state
    const dependencyVersionSnapshot: Record<string, string> = {};
    obj.dependencies.forEach(depId => {
      const dep = this.registry.get(depId);
      if (dep) {
        dependencyVersionSnapshot[depId] = dep.identity.objectVersion.toString();
      }
    });

    // Compute cryptographic hash of revision payload
    const revisionHash = crypto
      .createHash('sha256')
      .update(`${id}-${newRevisionCode}-${JSON.stringify(newMetadata || obj.metadata)}`)
      .digest('hex');

    const preRevisionSnapshot = this.captureStateSnapshot();

    // Governance Evaluation (PATCH-160)
    const governanceDecision = this.governanceEngine.evaluate({
      identity: author,
      organizationId: this.identityGov.getOrganizationId(author),
      projectId: obj.identity.projectId,
      roles: this.identityGov.getRoles(author),
      capabilities: [],
      object: {
        id: obj.id,
        identity: obj.identity,
        status: obj.status,
        revisionId: obj.identity.revisionId,
        creatorId: obj.createdBy
      },
      requestedAction: 'REVISE',
      metadata: newMetadata || obj.metadata,
      timestamp: new Date().toISOString(),
      correlationId: `CORR-${crypto.randomBytes(16).toString("hex")}`,
      deferAuditPublish: true
    });

    if (governanceDecision.verdict === 'DENY') {
      throw new Error(`[EngineeringObjectOS] Governance Rejection: ${governanceDecision.reason}`);
    }

    let revisedObj: EngineeringObject;
    let diskCommitted = false;
    try {
      const nextIdentity = this.identityService.revisionIdentity(obj.identity.identityId, newMetadata || obj.metadata, newRevisionCode, author);
      revisedObj = {
        ...obj,
        identity: nextIdentity,
        status: 'DRAFT', // Re-verify starting state
        updatedAt: new Date().toISOString(),
        metadata: newMetadata ? Object.freeze({ ...newMetadata }) : obj.metadata,
        dependencyVersionSnapshot: Object.freeze(dependencyVersionSnapshot),
        provenance: {
          author,
          action: `REVISED: ${changeLog}`,
          timestamp: new Date().toISOString(),
          hash: revisionHash,
          parentRevisionId: obj.identity.revisionId
        }
      };

      const frozenRevised = this.deepFreeze(revisedObj);
      this.registry.set(id, frozenRevised);

      // Initialize State Machine State for the new revision
      EngineeringStateMachine.getInstance().initializeState(frozenRevised, author);

      const stagedCascadeEvents: Array<{
        objectId: string;
        previousStatus: EngineeringObjectStatus;
        identity: EngineeringIdentity;
        upstreamObjectId: string;
      }> = [];

      // Trigger cascading dependency invalidation because upstream version has changed
      this.cascadeDependencyInvalidation(id, author, new Set<string>(), stagedCascadeEvents);

      const nextLineageList = [...lineage, newRevisionCode];
      this.revisionLineage.set(id, nextLineageList);

      this.logAuditEvent('OBJECT_REVISED', id, author, {
        parentRevision: obj.identity.revisionId,
        newRevision: newRevisionCode,
        changeLog
      });

      this.trySaveToPersistence();
      diskCommitted = true;

      governanceDecision.flushAudit?.();

      // Record Unified Event after OS persistence commit
      this.eventStore.append({
        eventType: 'OBJECT_REVISED',
        actor: { id: author, type: 'USER' },
        source: { service: 'IndustrialOS', component: 'EngineeringObjectOS', version: '1.0' },
        objectRefs: [id],
        entityIdentityId: nextIdentity.identityId,
        entityType: nextIdentity.objectType,
        entityRevision: nextIdentity.revisionId,
        correlationId: `CORR-${crypto.randomBytes(16).toString("hex")}`,
        payload: { 
          oldRevision: obj.identity.revisionId, 
          newRevision: newRevisionCode, 
          identityId: nextIdentity.identityId,
          version: nextIdentity.objectVersion,
          changeLog 
        }
      });

      for (const cascadeEv of stagedCascadeEvents) {
        this.eventStore.append({
          eventType: 'OBJECT_INVALIDATED',
          actor: { id: 'SYSTEM', type: 'SYSTEM' },
          source: { service: 'IndustrialOS', component: 'EngineeringObjectOS', version: '1.0' },
          objectRefs: [cascadeEv.objectId],
          entityIdentityId: cascadeEv.identity.identityId,
          entityType: cascadeEv.identity.objectType,
          entityRevision: cascadeEv.identity.revisionId,
          correlationId: `CORR-CASCADE-${crypto.randomBytes(16).toString('hex')}`,
          payload: {
            fromStatus: cascadeEv.previousStatus,
            toStatus: 'INVALIDATED',
            upstreamObjectId: cascadeEv.upstreamObjectId,
            reason: `Cascading invalidation from upstream object ${cascadeEv.upstreamObjectId}`
          }
        });
      }

      // Publish REVISION_EVIDENCE to EvidenceBus (fail closed and restore prior object state if evidence contract fails)
      EvidenceBus.getInstance().publishSync({
        evidenceType: 'REVISION_EVIDENCE',
        sourceCapability: 'capability:industrial_os.object_os',
        sourceOperation: 'createRevision',
        engineeringObjectId: revisedObj.id,
        subjectIdentityId: revisedObj.identity.identityId,
        author,
        payload: {
          objectId: revisedObj.id,
          identityId: revisedObj.identity.identityId,
          parentIdentityId: revisedObj.identity.parentIdentityId,
          objectType: revisedObj.identity.objectType,
          version: revisedObj.identity.objectVersion,
          revision: revisedObj.identity.revisionId,
          status: revisedObj.status,
          provenanceHash: revisedObj.provenance.hash,
          changeLog
        }
      });
    } catch (err) {
      this.restoreStateSnapshot(preRevisionSnapshot);
      if (diskCommitted) {
        try {
          this.trySaveToPersistence();
        } catch {
          // Persistence failure already recorded on persistenceHealthy/lastPersistenceError
        }
      }
      throw err;
    }

    return revisedObj;
  }

  // ============================================================================
  // 5. EVENT AUDIT LOG
  // ============================================================================

  public listAuditLog(): EngineeringAuditEvent[] {
    return [...this.auditLog];
  }

  private logAuditEvent(
    eventType: EngineeringAuditEvent['eventType'],
    objectId: string,
    author: string,
    payload: Record<string, unknown>
  ): void {
    const id = `EVENT-${crypto.randomBytes(16).toString("hex")}`;
    const timestamp = new Date().toISOString();
    const signature = crypto
      .createHash('sha256')
      .update(`${id}-${eventType}-${objectId}-${timestamp}-${JSON.stringify(payload)}`)
      .digest('hex');

    const event: EngineeringAuditEvent = Object.freeze({
      id,
      eventType,
      objectId,
      timestamp,
      author,
      payload: Object.freeze(payload),
      signature
    });

    this.auditLog.push(event);
  }

  // ============================================================================
  // 6. PERSISTENCE ENGINE (DECOUPLED FROM BUSINESS LOGIC)
  // ============================================================================

  private captureStateSnapshot(): {
    registry: Map<string, EngineeringObject>;
    auditLog: EngineeringAuditEvent[];
    lineage: Map<string, string[]>;
    eventStore: ReturnType<EngineeringEventStore['captureSnapshot']>;
    evidenceBus: ReturnType<EvidenceBus['captureSnapshot']>;
    stateMachine: ReturnType<EngineeringStateMachine['captureSnapshot']>;
    provenanceGraph: ReturnType<ProvenanceGraphBuilder['captureSnapshot']>;
    identityService: ReturnType<EngineeringIdentityService['captureSnapshot']>;
  } {
    const lineageCopy = new Map<string, string[]>();
    for (const [key, value] of this.revisionLineage.entries()) {
      lineageCopy.set(key, [...value]);
    }
    return {
      registry: new Map(this.registry),
      auditLog: [...this.auditLog],
      lineage: lineageCopy,
      eventStore: this.eventStore.captureSnapshot(),
      evidenceBus: EvidenceBus.getInstance().captureSnapshot(),
      stateMachine: EngineeringStateMachine.getInstance().captureSnapshot(),
      provenanceGraph: this.provenanceGraphBuilder.captureSnapshot(),
      identityService: this.identityService.captureSnapshot()
    };
  }

  private restoreStateSnapshot(snapshot: {
    registry: Map<string, EngineeringObject>;
    auditLog: EngineeringAuditEvent[];
    lineage: Map<string, string[]>;
    eventStore: ReturnType<EngineeringEventStore['captureSnapshot']>;
    evidenceBus: ReturnType<EvidenceBus['captureSnapshot']>;
    stateMachine: ReturnType<EngineeringStateMachine['captureSnapshot']>;
    provenanceGraph: ReturnType<ProvenanceGraphBuilder['captureSnapshot']>;
    identityService: ReturnType<EngineeringIdentityService['captureSnapshot']>;
  }): void {
    this.registry = snapshot.registry;
    this.auditLog = snapshot.auditLog;
    this.revisionLineage = snapshot.lineage;
    this.eventStore.restoreSnapshot(snapshot.eventStore);
    EvidenceBus.getInstance().restoreSnapshot(snapshot.evidenceBus);
    EngineeringStateMachine.getInstance().restoreSnapshot(snapshot.stateMachine);
    this.provenanceGraphBuilder.restoreSnapshot(snapshot.provenanceGraph);
    this.identityService.restoreSnapshot(snapshot.identityService);
  }

  private getNodePersistenceModules(): { fsNode: NodeFsSubset; pathNode: NodePathSubset } | null {
    if (typeof process === 'undefined' || typeof process.cwd !== 'function' || typeof require !== 'function') {
      return null;
    }
    return {
      fsNode: require('fs') as NodeFsSubset,
      pathNode: require('path') as NodePathSubset
    };
  }

  private getPersistenceFilePath(pathNode: NodePathSubset): string {
    return this.customPersistencePath || pathNode.join(process.cwd(), '.os_persistence_sandbox.json');
  }

  public trySaveToPersistence(): void {
    const payload = {
      registry: Array.from(this.registry.entries()),
      auditLog: this.auditLog,
      lineage: Array.from(this.revisionLineage.entries())
    };

    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(EngineeringObjectOS.STORAGE_KEY, JSON.stringify(payload));
        this.lastPersistenceError = null;
        this.persistenceHealthy = true;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        this.lastPersistenceError = msg;
        this.persistenceHealthy = false;
        throw new Error(`[EngineeringObjectOS] Failed to save state to localStorage: ${msg}`);
      }
      return;
    }

    const node = this.getNodePersistenceModules();
    if (node) {
      const filePath = this.getPersistenceFilePath(node.pathNode);
      const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
      try {
        node.fsNode.writeFileSync(tmpPath, JSON.stringify(payload, null, 2));
        node.fsNode.renameSync(tmpPath, filePath);
        this.lastPersistenceError = null;
        this.persistenceHealthy = true;
      } catch (e: unknown) {
        try {
          if (node.fsNode.existsSync(tmpPath)) {
            node.fsNode.unlinkSync(tmpPath);
          }
        } catch {
          // Best-effort cleanup of temp file
        }
        const msg = e instanceof Error ? e.message : String(e);
        this.lastPersistenceError = msg;
        this.persistenceHealthy = false;
        throw new Error(`[EngineeringObjectOS] Failed to save state to persistence file: ${msg}`);
      }
    }
  }

  public tryLoadFromPersistence(): void {
    let raw: string | null = null;
    let sourceLabel = 'persistence';

    if (typeof localStorage !== 'undefined') {
      try {
        raw = localStorage.getItem(EngineeringObjectOS.STORAGE_KEY);
        sourceLabel = 'localStorage';
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        this.registry.clear();
        this.auditLog = [];
        this.revisionLineage.clear();
        this.lastPersistenceError = msg;
        this.persistenceHealthy = false;
        throw new Error(`[EngineeringObjectOS] Failed to read state from localStorage: ${msg}`);
      }
    } else {
      const node = this.getNodePersistenceModules();
      if (node) {
        try {
          const filePath = this.getPersistenceFilePath(node.pathNode);
          if (node.fsNode.existsSync(filePath)) {
            raw = node.fsNode.readFileSync(filePath, 'utf8');
            sourceLabel = filePath;
          }
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          this.registry.clear();
          this.auditLog = [];
          this.revisionLineage.clear();
          this.lastPersistenceError = msg;
          this.persistenceHealthy = false;
          throw new Error(`[EngineeringObjectOS] Failed to read state from persistence file: ${msg}`);
        }
      }
    }

    if (!raw) {
      this.lastPersistenceError = null;
      this.persistenceHealthy = true;
      return;
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Corrupt persistence root: expected object');
      }
      const payload = parsed as {
        registry?: unknown;
        auditLog?: unknown;
        lineage?: unknown;
      };

      const nextRegistry = new Map<string, EngineeringObject>();
      if (payload.registry !== undefined) {
        if (!Array.isArray(payload.registry)) {
          throw new Error('Corrupt persistence registry: expected array of [id, EngineeringObject] tuples');
        }
        for (const tuple of payload.registry) {
          if (!Array.isArray(tuple) || tuple.length !== 2 || typeof tuple[0] !== 'string' || !tuple[1] || typeof tuple[1] !== 'object') {
            throw new Error('Corrupt persistence registry entry');
          }
          const [id, obj] = tuple as [string, EngineeringObject];
          if (obj.id !== id) {
            throw new Error(`Registry key/object ID mismatch: '${id}' vs '${obj.id}'`);
          }
          this.validateObjectContract(obj);
          nextRegistry.set(id, this.deepFreeze(obj));
        }
      }

      const nextAuditLog: EngineeringAuditEvent[] = [];
      if (payload.auditLog !== undefined) {
        if (!Array.isArray(payload.auditLog)) {
          throw new Error('Corrupt persistence auditLog: expected array');
        }
        for (const item of payload.auditLog) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new Error('Corrupt persistence auditLog entry');
          }
          const candidate = item as Partial<EngineeringAuditEvent>;
          if (
            typeof candidate.id !== 'string' ||
            typeof candidate.eventType !== 'string' ||
            typeof candidate.objectId !== 'string' ||
            typeof candidate.timestamp !== 'string'
          ) {
            throw new Error('Corrupt persistence auditLog entry fields');
          }
          nextAuditLog.push(item as EngineeringAuditEvent);
        }
      }

      const nextLineage = new Map<string, string[]>();
      if (payload.lineage !== undefined) {
        if (!Array.isArray(payload.lineage)) {
          throw new Error('Corrupt persistence lineage: expected array');
        }
        for (const tuple of payload.lineage) {
          if (
            !Array.isArray(tuple) ||
            tuple.length !== 2 ||
            typeof tuple[0] !== 'string' ||
            !Array.isArray(tuple[1]) ||
            !tuple[1].every(rev => typeof rev === 'string' && rev.trim() !== '')
          ) {
            throw new Error('Corrupt persistence lineage entry');
          }
          nextLineage.set(tuple[0], [...(tuple[1] as string[])]);
        }
      }

      this.registry = nextRegistry;
      this.auditLog = nextAuditLog;
      this.revisionLineage = nextLineage;
      this.lastPersistenceError = null;
      this.persistenceHealthy = true;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      this.registry.clear();
      this.auditLog = [];
      this.revisionLineage.clear();
      this.lastPersistenceError = msg;
      this.persistenceHealthy = false;
      throw new Error(`[EngineeringObjectOS] Failed to load state from ${sourceLabel}: ${msg}`);
    }
  }

  // ============================================================================
  // 7. HELPER VALIDATIONS
  // ============================================================================

  private validateObjectContract(obj: EngineeringObject): void {
    if (!obj.id || obj.id.trim() === '') {
      throw new Error('[EngineeringObjectOS] Contract violation: missing id');
    }
    if (!obj.identity || !obj.identity.identityId) {
      throw new Error('[EngineeringObjectOS] Contract violation: missing identity');
    }
    if (!obj.status) {
      throw new Error('[EngineeringObjectOS] Contract violation: missing status');
    }
    
    // Verify Identity Integrity (PATCH-158)
    const integrity = EngineeringIdentityFactory.verifyIntegrity(obj.identity, obj.metadata);
    if (!integrity) {
      throw new Error(`[EngineeringObjectOS] Identity Integrity violation: contentHash mismatch for ${obj.id}`);
    }
  }

  private mapToProvenanceType(type: EngineeringObjectType): ProvenanceNodeType {
    const maps: Record<EngineeringObjectType, ProvenanceNodeType> = {
      PROJECT: 'DESIGN',
      DESIGN: 'DESIGN',
      GEOMETRY: 'GEOMETRY',
      BREP: 'GEOMETRY',
      FEATURE: 'GEOMETRY',
      ASSEMBLY: 'DESIGN',
      COMPONENT: 'DESIGN',
      PART: 'DESIGN',
      MATERIAL: 'MATERIAL',
      MESH: 'MESH',
      SIMULATION: 'SIMULATION',
      SOLVER: 'SIMULATION',
      RESULT: 'RESULT',
      TOOLPATH: 'TOOLPATH',
      MACHINE: 'MANUFACTURING',
      INSPECTION: 'INSPECTION',
      DIGITAL_TWIN: 'INSPECTION',
      EVIDENCE: 'EVIDENCE',
      CERTIFICATE: 'EVIDENCE',
      REVISION: 'REVISION',
      CONFIGURATION: 'DESIGN',
      WORKFLOW: 'MANUFACTURING'
    };
    return maps[type] || 'DESIGN';
  }
}
