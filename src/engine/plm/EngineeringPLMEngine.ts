/**
 * PATCH-SECP-088: Engineering PLM & ECO Engine
 * Orchestrates the full digital thread from CAD to Release, 
 * managing revisions, impact analysis, and state transitions.
 */

import { 
  EngineeringArtifact, 
  ArtifactType, 
  ArtifactStatus, 
  EngineeringChangeOrder, 
  ImpactAnalysisResult,
  ReleaseManifest
} from './PLMTypes';
import { SystemProvenanceEngine } from '../validation/SystemProvenanceEngine';

const NON_PROMOTING_STATUSES: ReadonlySet<ArtifactStatus> = new Set<ArtifactStatus>([
  'DRAFT',
  'PENDING_VERIFICATION',
  'FAILED',
  'INVALIDATED',
  'OUTDATED',
  'REQUIRES_RECALCULATION',
  'WITHDRAWN',
  'SUPERSEDED'
]);

const VALID_ACTIVE_STATUSES: ReadonlySet<ArtifactStatus> = new Set<ArtifactStatus>([
  'VALID',
  'APPROVED',
  'RELEASED'
]);

export interface ArtifactSelectionResolution {
  valid: boolean;
  artifact?: EngineeringArtifact;
  currentSelectionRevision?: string;
  latestAttemptedRevision?: string;
  latestValidatedRevision?: string;
  reason?: string;
}

export class EngineeringPLMEngine {
  private static artifacts: Map<string, EngineeringArtifact[]> = new Map(); // artifactId -> list of revisions
  private static ecos: Map<string, EngineeringChangeOrder> = new Map();
  private static dependencyGraph: Map<string, string[]> = new Map(); // artifactRevisionId -> list of dependent artifactRevisionIds

  private static parseRevisionOrdinal(revision: string): number | null {
    const clean = String(revision || '').trim().toUpperCase();
    const match = clean.match(/^REV-([A-Z]+|\d+)$/);
    if (!match) return null;
    const suffix = match[1];
    if (/^\d+$/.test(suffix)) {
      return parseInt(suffix, 10);
    }
    let val = 0;
    for (let i = 0; i < suffix.length; i++) {
      val = val * 26 + (suffix.charCodeAt(i) - 64);
    }
    return val;
  }

  private static isPriorRevision(
    candidate: EngineeringArtifact,
    incoming: EngineeringArtifact,
    candidateIndex: number,
    incomingExistingIndex: number
  ): boolean {
    const candVer = candidate.version ?? 0;
    const incVer = incoming.version ?? 0;
    if (candVer !== incVer) {
      return candVer < incVer;
    }
    const candOrd = this.parseRevisionOrdinal(candidate.revision);
    const incOrd = this.parseRevisionOrdinal(incoming.revision);
    if (candOrd !== null && incOrd !== null && candOrd !== incOrd) {
      return candOrd < incOrd;
    }
    if (incomingExistingIndex >= 0) {
      return candidateIndex < incomingExistingIndex;
    }
    return true;
  }

  /**
   * Registers a new engineering artifact or a new revision of an existing one.
   * WP-C C2 invariant: Failed, pending, or invalidated revisions NEVER overwrite or supersede
   * prior historically valid revisions (`REV-A`). Only verified promoting revisions supersede
   * older active revisions. Terminal SUPERSEDED/WITHDRAWN revisions cannot be resurrected.
   */
  public static registerArtifact(artifact: EngineeringArtifact): void {
    console.log(`[PLM] Registering ${artifact.artifactId}@${artifact.revision} (${artifact.status})`);
    const revisions = this.artifacts.get(artifact.artifactId) || [];
    const existingIndex = revisions.findIndex(r => r.revision === artifact.revision);

    if (existingIndex >= 0) {
      const prev = revisions[existingIndex];
      if (prev.status === 'SUPERSEDED' || prev.status === 'WITHDRAWN') {
        console.warn(
          `[PLM] Blocked re-registration of terminal ${prev.status} revision ${artifact.artifactId}@${artifact.revision}`
        );
        return;
      }
    }

    const supersedesPrior = !NON_PROMOTING_STATUSES.has(artifact.status);
    const supersededRevs: string[] = [];
    if (supersedesPrior) {
      for (let i = 0; i < revisions.length; i++) {
        const rev = revisions[i];
        if (
          rev.revision !== artifact.revision &&
          rev.status !== 'WITHDRAWN' &&
          rev.status !== 'FAILED' &&
          rev.status !== 'INVALIDATED' &&
          rev.status !== 'SUPERSEDED' &&
          this.isPriorRevision(rev, artifact, i, existingIndex)
        ) {
          rev.status = 'SUPERSEDED';
          supersededRevs.push(rev.revision);
        }
      }
    }

    let hashChanged = false;
    if (existingIndex >= 0) {
      const prev = revisions[existingIndex];
      hashChanged = prev.geometryHash !== artifact.geometryHash || prev.topologyHash !== artifact.topologyHash;
      revisions[existingIndex] = artifact;
    } else {
      revisions.push(artifact);
    }
    this.artifacts.set(artifact.artifactId, revisions);

    // If this specific revision changed hashes or arrived FAILED/INVALIDATED, invalidate its own dependents
    if (hashChanged || artifact.status === 'FAILED' || artifact.status === 'INVALIDATED') {
      this.performInvalidation(artifact.artifactId, artifact.revision);
    }
    // Invalidate downstream dependents that specifically depended on superseded revisions
    for (const oldRev of supersededRevs) {
      this.performInvalidation(artifact.artifactId, oldRev);
    }
  }

  /**
   * Resets all in-memory PLM state (for clean test isolation).
   */
  public static clear(): void {
    this.artifacts.clear();
    this.ecos.clear();
    this.dependencyGraph.clear();
  }

  /**
   * Enforces authoritative PLM lifecycle state transitions with strict gate checks.
   */
  public static transitionArtifactStatus(
    artifactId: string,
    revision: string,
    targetStatus: ArtifactStatus,
    _actor: string,
    _reason?: string
  ): { success: boolean; error?: string; artifact?: EngineeringArtifact } {
    const art = this.getArtifact(artifactId, revision);
    if (!art) {
      return { success: false, error: `Artifact ${artifactId}@${revision} not found` };
    }

    const currentStatus = art.status;
    if (currentStatus === targetStatus) {
      return { success: true, artifact: art };
    }

    // Enforce PLM state transition constraints
    const allowedTransitions: Record<ArtifactStatus, ArtifactStatus[]> = {
      DRAFT: ['UNDER_REVIEW', 'VALID', 'PENDING_VERIFICATION', 'FAILED'],
      PENDING_VERIFICATION: ['VALID', 'FAILED', 'INVALIDATED', 'UNDER_REVIEW', 'DRAFT'],
      VALID: ['UNDER_REVIEW', 'OUTDATED', 'SUPERSEDED', 'APPROVED', 'INVALIDATED'],
      FAILED: ['DRAFT', 'PENDING_VERIFICATION', 'WITHDRAWN'],
      UNDER_REVIEW: ['APPROVED', 'DRAFT', 'OUTDATED', 'FAILED', 'INVALIDATED'],
      APPROVED: ['RELEASED', 'OUTDATED', 'SUPERSEDED', 'UNDER_REVIEW', 'INVALIDATED'],
      RELEASED: ['SUPERSEDED', 'WITHDRAWN', 'OUTDATED', 'INVALIDATED'],
      OUTDATED: ['DRAFT', 'SUPERSEDED', 'WITHDRAWN', 'VALID', 'PENDING_VERIFICATION'],
      SUPERSEDED: ['WITHDRAWN'],
      WITHDRAWN: [],
      INVALIDATED: ['DRAFT', 'WITHDRAWN', 'PENDING_VERIFICATION'],
      REQUIRES_RECALCULATION: ['DRAFT', 'VALID', 'OUTDATED', 'FAILED', 'PENDING_VERIFICATION']
    };

    const allowed = allowedTransitions[currentStatus] || [];
    if (!allowed.includes(targetStatus)) {
      const errorMsg = `Illegal lifecycle transition: Cannot move ${artifactId}@${revision} from ${currentStatus} to ${targetStatus}. Direct jumps or regressions from RELEASED without ECO are forbidden.`;
      return { success: false, error: errorMsg };
    }

    art.status = targetStatus;
    if (
      targetStatus === 'FAILED' ||
      targetStatus === 'OUTDATED' ||
      targetStatus === 'SUPERSEDED' ||
      targetStatus === 'INVALIDATED'
    ) {
      this.performInvalidation(artifactId, revision);
    }

    return { success: true, artifact: art };
  }

  /**
   * Returns the latest attempted revision record (regardless of VALID vs FAILED status).
   */
  public static getLatestAttemptedRevision(artifactId: string): EngineeringArtifact | undefined {
    const revisions = this.artifacts.get(artifactId) || [];
    if (revisions.length === 0) return undefined;
    return revisions[revisions.length - 1];
  }

  /**
   * Returns the most recent historically valid/approved/released revision record.
   */
  public static getLatestValidatedRevision(artifactId: string): EngineeringArtifact | undefined {
    const revisions = this.artifacts.get(artifactId) || [];
    for (let i = revisions.length - 1; i >= 0; i--) {
      if (VALID_ACTIVE_STATUSES.has(revisions[i].status)) {
        return revisions[i];
      }
    }
    return undefined;
  }

  /**
   * Resolves current selection for an artifact, failing closed when the current/requested
   * revision is FAILED, INVALIDATED, PENDING_VERIFICATION, OUTDATED, SUPERSEDED, or WITHDRAWN.
   * Explicitly surfaces latestAttemptedRevision and latestValidatedRevision for rollback/audit clarity.
   */
  public static resolveCurrentSelection(
    artifactId: string,
    requestedRevision?: string
  ): ArtifactSelectionResolution {
    const latestAttempted = this.getLatestAttemptedRevision(artifactId);
    const latestValidated = this.getLatestValidatedRevision(artifactId);

    if (!latestAttempted) {
      return {
        valid: false,
        reason: `Artifact '${artifactId}' not found in PLM registry`
      };
    }

    const target = requestedRevision
      ? this.getArtifact(artifactId, requestedRevision)
      : latestAttempted;

    if (!target) {
      return {
        valid: false,
        currentSelectionRevision: requestedRevision,
        latestAttemptedRevision: latestAttempted.revision,
        latestValidatedRevision: latestValidated?.revision,
        reason: `Requested revision '${artifactId}@${requestedRevision}' does not exist`
      };
    }

    if (!VALID_ACTIVE_STATUSES.has(target.status)) {
      return {
        valid: false,
        artifact: target,
        currentSelectionRevision: target.revision,
        latestAttemptedRevision: latestAttempted.revision,
        latestValidatedRevision: latestValidated?.revision,
        reason: `Selection blocked: '${artifactId}@${target.revision}' has non-valid lifecycle status '${target.status}'`
      };
    }

    return {
      valid: true,
      artifact: target,
      currentSelectionRevision: target.revision,
      latestAttemptedRevision: latestAttempted.revision,
      latestValidatedRevision: latestValidated?.revision
    };
  }

  /**
   * Recursively verifies that an artifact and all its dependencies are in a valid state for release.
   * Blocks if any dependency is SUPERSEDED, OUTDATED, INVALIDATED, FAILED, PENDING_VERIFICATION,
   * WITHDRAWN, or REQUIRES_RECALCULATION.
   */
  private static verifyDependencyIntegrity(artifact: EngineeringArtifact, visited: Set<string> = new Set()): void {
    const key = `${artifact.artifactId}@${artifact.revision}`;
    if (visited.has(key)) return;
    visited.add(key);

    if (!VALID_ACTIVE_STATUSES.has(artifact.status)) {
      throw new Error(`Release Blocked: Artifact ${key} is in ${artifact.status} state.`);
    }

    // Check all direct dependencies via the dependency graph
    const children = this.getDependencies(artifact.artifactId, artifact.revision);
    for (const childKey of children) {
      const [childId, childRev] = childKey.split('@');
      const childArt = this.getArtifact(childId, childRev);

      if (!childArt) {
        throw new Error(`Release Blocked: Dependency ${childKey} of ${key} not found in PLM engine.`);
      }

      if (!VALID_ACTIVE_STATUSES.has(childArt.status)) {
        throw new Error(`Release Blocked: Artifact ${key} depends on stale/invalidated ${childKey} (${childArt.status}).`);
      }

      // Recurse
      this.verifyDependencyIntegrity(childArt, visited);
    }
  }

  /**
   * Queries all downstream dependents registered for a given dependency revision.
   */
  public static getDependents(dependencyId: string, dependencyRev: string): string[] {
    const depKey = `${dependencyId}@${dependencyRev}`;
    return [...(this.dependencyGraph.get(depKey) || [])];
  }

  /**
   * Queries all upstream dependencies for a given dependent artifact revision.
   */
  public static getDependencies(dependentId: string, dependentRev: string): string[] {
    const targetKey = `${dependentId}@${dependentRev}`;
    const result: string[] = [];
    this.dependencyGraph.forEach((dependents, depKey) => {
      if (dependents.includes(targetKey)) {
        result.push(depKey);
      }
    });
    return result;
  }

  /**
   * Establishes a dependency between two specific revisions.
   */
  public static addDependency(dependentId: string, dependentRev: string, dependencyId: string, dependencyRev: string): void {
    const depKey = `${dependencyId}@${dependencyRev}`;
    const dependentKey = `${dependentId}@${dependentRev}`;
    const dependents = this.dependencyGraph.get(depKey) || [];
    if (!dependents.includes(dependentKey)) {
      dependents.push(dependentKey);
      this.dependencyGraph.set(depKey, dependents);
    }
  }

  /**
   * Performs automatic invalidation of downstream artifacts when a dependency changes.
   */
  private static performInvalidation(sourceId: string, sourceRev: string): void {
    const sourceKey = `${sourceId}@${sourceRev}`;
    const dependents = this.dependencyGraph.get(sourceKey) || [];
    for (const depKey of dependents) {
      const [depId, depRev] = depKey.split('@');
      const revisions = this.artifacts.get(depId) || [];
      const artifact = revisions.find(r => r.revision === depRev);

      if (artifact && (artifact.status === 'VALID' || artifact.status === 'RELEASED' || artifact.status === 'APPROVED')) {
        artifact.status = 'OUTDATED';
        console.log(`[PLM] Artifact ${depKey} invalidated by change in ${sourceKey}`);
        // Recursively invalidate
        this.performInvalidation(depId, depRev);
      }
    }
  }

  /**
   * Analyzes the impact of a proposed change in an ECO.
   */
  public static analyzeImpact(ecoId: string): ImpactAnalysisResult[] {
    const eco = this.ecos.get(ecoId);
    if (!eco) throw new Error(`ECO ${ecoId} not found`);

    const results: ImpactAnalysisResult[] = [];

    for (const request of eco.changeRequests) {
      const affectedDownstream: ImpactAnalysisResult['affectedDownstreamArtifacts'] = [];
      const visited = new Set<string>();

      const latest = this.getArtifact(request.artifactId);
      if (!latest) continue;

      const queue = [`${request.artifactId}@${latest.revision}`];

      while (queue.length > 0) {
        const currentKey = queue.shift();
        if (!currentKey || visited.has(currentKey)) continue;
        visited.add(currentKey);

        const dependents = this.dependencyGraph.get(currentKey) || [];
        for (const depKey of dependents) {
          const [depId, depRev] = depKey.split('@');
          const depArtifact = this.getArtifact(depId, depRev);
          if (depArtifact) {
            affectedDownstream.push({
              artifactId: depId,
              type: depArtifact.type,
              reason: `Direct or indirect dependency on ${currentKey}`,
              impactSeverity: this.calculateSeverity(depArtifact.type)
            });
            queue.push(depKey);
          }
        }
      }

      results.push({
        ecoId,
        targetArtifactId: request.artifactId,
        affectedDownstreamArtifacts: affectedDownstream,
        isInvalidationRequired: affectedDownstream.length > 0
      });
    }

    return results;
  }

  private static calculateSeverity(type: ArtifactType): 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' {
    switch (type) {
      case 'CAD_GEOMETRY': return 'CRITICAL';
      case 'ASSEMBLY': return 'HIGH';
      case 'BOM': return 'HIGH';
      case 'CAM_TOOLPATH': return 'CRITICAL';
      case 'FEA_RESULT': return 'MEDIUM';
      case 'MACHINE_SIMULATION': return 'HIGH';
      default: return 'LOW';
    }
  }

  /**
   * Creates a new Engineering Change Order.
   */
  public static createECO(eco: EngineeringChangeOrder): void {
    this.ecos.set(eco.ecoId, eco);
  }

  /**
   * Processes an ECO approval and triggers necessary state updates.
   */
  public static approveECO(ecoId: string, approver: string): void {
    const eco = this.ecos.get(ecoId);
    if (!eco) throw new Error(`ECO ${ecoId} not found`);

    eco.status = 'APPROVED';
    eco.approvalStatus = 'APPROVED';
    eco.approvedBy = approver;
    eco.approvalTimestamp = new Date().toISOString();
  }

  /**
   * Generates a Release Manifest after all gates are passed.
   * Transitions ONLY exact artifact@revision entries verified and included in the manifest.
   */
  public static generateReleaseManifest(
    productId: string,
    productName: string,
    ecoId: string
  ): ReleaseManifest {
    const eco = this.ecos.get(ecoId);
    if (!eco || eco.status !== 'APPROVED') {
      throw new Error(`Cannot release: ECO ${ecoId} is not approved.`);
    }

    const releaseRevisions: ReleaseManifest['revisions'] = {
      cadRevision: '',
      assemblyRevision: '',
      bomRevision: '',
      pmiRevision: ''
    };
    const includedArtifacts: EngineeringArtifact[] = [];
    const includedKeys = new Set<string>();

    const pickLatestValidByType = (artType: ArtifactType): EngineeringArtifact | undefined => {
      const candidates = Array.from(this.artifacts.values())
        .flat()
        .filter(a => a.type === artType && VALID_ACTIVE_STATUSES.has(a.status))
        .sort((a, b) => (b.version || 0) - (a.version || 0));
      return candidates[0];
    };

    // Collect mandatory and optional valid artifacts scoped by artifact identity
    const typeBindings: Array<{ type: ArtifactType; mandatory: boolean; assign: (rev: string) => void }> = [
      { type: 'CAD_GEOMETRY', mandatory: true, assign: rev => { releaseRevisions.cadRevision = rev; } },
      { type: 'ASSEMBLY', mandatory: true, assign: rev => { releaseRevisions.assemblyRevision = rev; } },
      { type: 'BOM', mandatory: true, assign: rev => { releaseRevisions.bomRevision = rev; } },
      { type: 'PMI_GDNT', mandatory: false, assign: rev => { releaseRevisions.pmiRevision = rev; } },
      { type: 'FEA_RESULT', mandatory: false, assign: rev => { releaseRevisions.feaRevision = rev; } },
      { type: 'CFD_RESULT', mandatory: false, assign: rev => { releaseRevisions.cfdRevision = rev; } },
      { type: 'THERMAL_RESULT', mandatory: false, assign: rev => { releaseRevisions.thermalRevision = rev; } },
      { type: 'CAM_TOOLPATH', mandatory: false, assign: rev => { releaseRevisions.camRevision = rev; } },
      { type: 'MACHINE_SIMULATION', mandatory: false, assign: rev => { releaseRevisions.simulationRevision = rev; } },
      { type: 'INSPECTION_PLAN', mandatory: false, assign: rev => { releaseRevisions.inspectionPlanRevision = rev; } },
      { type: 'INSPECTION_REPORT', mandatory: false, assign: rev => { releaseRevisions.inspectionReportRevision = rev; } }
    ];

    for (const binding of typeBindings) {
      const art = pickLatestValidByType(binding.type);
      if (binding.mandatory && !art) {
        throw new Error(`Release Blocked: Missing valid ${binding.type} artifact.`);
      }
      if (art) {
        binding.assign(art.revision);
        const key = `${art.artifactId}@${art.revision}`;
        if (!includedKeys.has(key)) {
          includedKeys.add(key);
          includedArtifacts.push(art);
        }
      }
    }

    // Deep Dependency Validation across all included artifacts
    for (const rootArt of includedArtifacts) {
      this.verifyDependencyIntegrity(rootArt);
    }

    const timestamp = new Date().toISOString();
    const releaseId = `REL-${productId}-${Date.now().toString(36).toUpperCase()}`;

    const prov = SystemProvenanceEngine.recordStage('ENTERPRISE_RELEASE', {
      productId,
      revisions: releaseRevisions,
      ecoId,
      timestamp
    });

    const manifest: ReleaseManifest = {
      releaseId,
      productId,
      productName,
      ecoId,
      timestamp,
      status: 'RELEASED',
      revisions: releaseRevisions,
      provenanceRoot: prov.recordHash,
      releaseHash: `HASH-${prov.recordHash.substring(5)}`,
      approvalSignature: `SIG-REL-${eco.approvedBy}-${Date.now()}`
    };

    // Mark ONLY exact included artifact@revision pairs as RELEASED
    for (const included of includedArtifacts) {
      included.status = 'RELEASED';
    }

    return manifest;
  }

  public static getArtifact(id: string, revision?: string): EngineeringArtifact | undefined {
    const revisions = this.artifacts.get(id) || [];
    if (revision) {
      return revisions.find(r => r.revision === revision);
    }
    // Return latest if no revision specified
    return revisions[revisions.length - 1];
  }

  public static getAllArtifacts(): EngineeringArtifact[] {
    const all: EngineeringArtifact[] = [];
    this.artifacts.forEach(revs => all.push(...revs));
    return all;
  }

  public static getECO(id: string): EngineeringChangeOrder | undefined {
    return this.ecos.get(id);
  }

  public static getAllECOs(): EngineeringChangeOrder[] {
    return Array.from(this.ecos.values());
  }
}
