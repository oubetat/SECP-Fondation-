/**
 * SECP CAD Kernel — Feature History Regenerator
 * Phase 2 (PATCH-022)
 *
 * ARCHITECTURAL CONTRACT:
 * - Deterministic, dependency-aware regeneration of the parametric history tree.
 * - Incremental invalidation: unchanged upstream features are preserved without redundant execution.
 * - Logical rollback capability without mutating history structure.
 * - Strict tolerance integration: passes explicit ToleranceContext to each feature execution.
 * - Explicit suppression handling and state transition tracking.
 */

import { FeatureNode, FeatureId } from './FeatureNode';
import { FeatureDependencyGraph } from './FeatureDependency';
import { FeatureHistoryValidator } from './FeatureHistoryValidator';
import { FeatureExecutor, FeatureExecutionContext } from './FeatureExecution';
import { FeatureStateMachine } from './FeatureState';
import { ToleranceContext, ToleranceOperation } from '../tolerance';

import { EngineeringHashChain } from '../../evidence/EngineeringHashChain';
import { BRepHasher } from '../topology/BRepHasher';

export interface RegenerationOptions {
  toleranceContext?: ToleranceContext;
  rollbackTargetId?: FeatureId;
  forceAll?: boolean;
  revision?: string | number;
}

export interface FeatureDiagnostic {
  featureId: FeatureId;
  type: string;
  status: 'SUCCESS' | 'FAILED' | 'SKIPPED' | 'UNSUPPORTED' | 'UNPROVEN';
  message: string;
}

export interface RegenerationResult {
  success: boolean;
  finalGeometry?: any;
  executedFeatureIds: FeatureId[];
  skippedFeatureIds: FeatureId[];
  failedFeatureIds: FeatureId[];
  diagnostics: FeatureDiagnostic[];
  totalFeatures: number;
}

export class FeatureRegenerator {
  /**
   * Regenerates the feature history tree deterministically.
   */
  public static regenerate(
    documentId: string,
    nodes: FeatureNode[],
    graph: FeatureDependencyGraph,
    options: RegenerationOptions = {}
  ): RegenerationResult {
    const diagnostics: FeatureDiagnostic[] = [];
    const executedFeatureIds: FeatureId[] = [];
    const skippedFeatureIds: FeatureId[] = [];
    const failedFeatureIds: FeatureId[] = [];

    const nodeMap = new Map<FeatureId, FeatureNode>();
    for (const node of nodes) {
      nodeMap.set(node.id, node);
    }

    // 1. Structural History & Provenance Validation
    const validation = FeatureHistoryValidator.validateHistory(nodes, graph, documentId, {
      allowDirtyStateConsistency: Boolean(options.forceAll)
    });
    if (!validation.isValid) {
      for (const err of validation.errors) {
        diagnostics.push({
          featureId: 'HISTORY_ROOT',
          type: 'VALIDATION',
          status: 'FAILED',
          message: err
        });
      }

      // Isolate any invalid, dirty, or downstream-affected nodes so failed validation
      // never exposes stale geometry while preserving clean unrelated upstream features.
      let isolatedAnyNode = false;
      for (const node of nodes) {
        if (node.suppressed) continue;

        let nodeInvalid = false;
        if (!node.documentId || node.documentId !== documentId || !node.type || !node.definition || !node.definitionHash) {
          nodeInvalid = true;
        } else {
          const { canonicalHash: defHash } = EngineeringHashChain.computeCanonicalHash({
            type: node.definition.type || node.type,
            name: node.definition.name || node.name,
            parameters: node.definition.parameters,
            inputReferences: node.definition.inputReferences || [],
            dependencyIds: node.definition.dependencyIds || node.dependencyIds
          });
          if (node.definitionHash !== defHash) {
            nodeInvalid = true;
          }
          const paramCheck = FeatureExecutor.validateParameters(node.type, node.parameters);
          if (!paramCheck.isValid) {
            nodeInvalid = true;
          }
          if (
            node.state === 'VALID' &&
            (node.outputGeometry === undefined ||
              node.outputStatus === 'INVALIDATED' ||
              node.outputStatus === 'STALE' ||
              !node.outputProvenance ||
              node.outputProvenance.definitionHash !== node.definitionHash)
          ) {
            nodeInvalid = true;
          }
        }

        if (nodeInvalid) {
          node.markFailed('HISTORY_VALIDATION_FAILED', 'FAILED');
          if (!failedFeatureIds.includes(node.id)) {
            failedFeatureIds.push(node.id);
          }
          this.invalidateDownstreamNodes(node.id, nodeMap, graph, 'UPSTREAM_VALIDATION_FAILED');
          isolatedAnyNode = true;
        } else if (node.state !== 'VALID' || node.status !== 'VALID') {
          node.invalidateOutput('HISTORY_VALIDATION_FAILED', 'INVALIDATED', options.revision);
          this.invalidateDownstreamNodes(node.id, nodeMap, graph, 'UPSTREAM_VALIDATION_FAILED');
          isolatedAnyNode = true;
        }
      }

      if (!isolatedAnyNode) {
        for (const node of nodes) {
          if (node.suppressed) continue;
          node.invalidateOutput('HISTORY_VALIDATION_FAILED', 'INVALIDATED', options.revision);
          if (node.state === 'VALID') {
            node.state = 'STALE';
            node.status = 'DIRTY';
            node.regenerationStatus = 'PENDING';
          }
        }
      }

      return {
        success: false,
        finalGeometry: undefined,
        executedFeatureIds,
        skippedFeatureIds,
        failedFeatureIds,
        diagnostics,
        totalFeatures: nodes.length
      };
    }

    // 2. Resolve Deterministic Topological Execution Order
    let fullOrder: FeatureId[];
    try {
      fullOrder = graph.getTopologicalOrder();
    } catch (e: any) {
      for (const node of nodes) {
        if (!node.suppressed) {
          node.invalidateOutput('TOPOLOGY_ORDER_FAILED', 'INVALIDATED', options.revision);
        }
      }
      diagnostics.push({
        featureId: 'TOPOLOGY_SORT',
        type: 'ORDERING',
        status: 'FAILED',
        message: e.message || 'Failed to determine topological order'
      });
      return {
        success: false,
        finalGeometry: undefined,
        executedFeatureIds,
        skippedFeatureIds,
        failedFeatureIds,
        diagnostics,
        totalFeatures: nodes.length
      };
    }

    // 3. Apply Rollback Boundary if specified
    let targetOrder = fullOrder;
    if (options.rollbackTargetId) {
      const idx = fullOrder.indexOf(options.rollbackTargetId);
      if (idx === -1) {
        for (const node of nodes) {
          if (!node.suppressed) {
            node.invalidateOutput('ROLLBACK_FAILED', 'INVALIDATED', options.revision);
          }
        }
        diagnostics.push({
          featureId: options.rollbackTargetId,
          type: 'ROLLBACK',
          status: 'FAILED',
          message: `Rollback target '${options.rollbackTargetId}' not found in execution order`
        });
        return {
          success: false,
          finalGeometry: undefined,
          executedFeatureIds,
          skippedFeatureIds,
          failedFeatureIds,
          diagnostics,
          totalFeatures: nodes.length
        };
      }
      targetOrder = fullOrder.slice(0, idx + 1);
    }

    // 4. Prepare Execution Environment

    const resolvedOutputs = new Map<string, any>();
    let lastValidGeometry: any = undefined;

    const defaultTolerance: ToleranceContext = options.toleranceContext || {
      operation: ToleranceOperation.BOOLEAN,
      geometryScale: 1.0,
      unitSystem: 'mm',
      requestedTolerance: 1e-7,
      policy: 'STRICT_INDUSTRIAL'
    };

    // 5. Execute in Topological Order
    for (const featureId of targetOrder) {
      const feature = nodeMap.get(featureId)!;

      // Handle Feature Suppression
      if (feature.suppressed) {
        feature.state = 'SUPPRESSED';
        feature.regenerationStatus = 'SKIPPED';
        skippedFeatureIds.push(featureId);
        diagnostics.push({
          featureId,
          type: feature.type,
          status: 'SKIPPED',
          message: `Feature '${feature.name || featureId}' is suppressed`
        });
        continue;
      }

      // Check Incremental Execution:
      // If the feature is already VALID, not forced, has valid output, and matches current definitionHash, reuse it.
      const hasValidProvenance =
        feature.outputProvenance !== undefined &&
        feature.outputProvenance.definitionHash === feature.definitionHash &&
        feature.outputStatus !== 'INVALIDATED' &&
        feature.outputStatus !== 'STALE';
      if (!options.forceAll && feature.state === 'VALID' && feature.status === 'VALID' && feature.outputGeometry !== undefined && hasValidProvenance) {
        resolvedOutputs.set(featureId, feature.outputGeometry);
        lastValidGeometry = feature.outputGeometry;
        skippedFeatureIds.push(featureId);
        continue;
      }

      // Transition to REGENERATING
      const transitionToRegen = FeatureStateMachine.canTransition(
        feature.state,
        'REGENERATING',
        'EXECUTION_STARTED'
      );
      if (!transitionToRegen.allowed) {
        feature.markFailed(transitionToRegen.errorMessage || 'Illegal state transition to REGENERATING', 'FAILED');
        this.invalidateDownstreamNodes(featureId, nodeMap, graph, 'UPSTREAM_TRANSITION_FAILED');
        failedFeatureIds.push(featureId);
        diagnostics.push({
          featureId,
          type: feature.type,
          status: 'FAILED',
          message: transitionToRegen.errorMessage || 'Illegal state transition to REGENERATING'
        });
        return {
          success: false,
          finalGeometry: undefined,
          executedFeatureIds,
          skippedFeatureIds,
          failedFeatureIds,
          diagnostics,
          totalFeatures: nodes.length
        };
      }
      feature.state = 'REGENERATING';

      // Check if required upstream inputs exist, are not suppressed, and have valid current output
      let invalidDepReason: string | undefined;
      for (const depId of feature.dependencyIds) {
        const depNode = nodeMap.get(depId);
        if (!depNode) {
          invalidDepReason = `Upstream dependency '${depId}' is missing`;
          break;
        }
        if (depNode.suppressed) {
          invalidDepReason = `Upstream dependency '${depId}' is suppressed`;
          break;
        }
        if (depNode.state !== 'VALID' || depNode.getCurrentValidOutput() === undefined) {
          invalidDepReason = `Upstream dependency '${depId}' does not have valid current output (state=${depNode.state})`;
          break;
        }
      }
      if (invalidDepReason) {
        feature.markFailed(invalidDepReason, 'FAILED');
        this.invalidateDownstreamNodes(featureId, nodeMap, graph, 'UPSTREAM_DEPENDENCY_INVALID');
        failedFeatureIds.push(featureId);
        diagnostics.push({
          featureId,
          type: feature.type,
          status: 'FAILED',
          message: invalidDepReason
        });
        return {
          success: false,
          finalGeometry: undefined,
          executedFeatureIds,
          skippedFeatureIds,
          failedFeatureIds,
          diagnostics,
          totalFeatures: nodes.length
        };
      }

      // Execute Feature
      feature.markEvaluating();
      const execContext: FeatureExecutionContext = {
        documentId,
        toleranceContext: defaultTolerance,
        resolvedInputs: resolvedOutputs
      };

      const execResult = FeatureExecutor.execute(feature, execContext);

      if (execResult.status === 'SUCCESS') {
        let geometryHash: string | undefined;
        try {
          if (execResult.outputGeometry && execResult.outputGeometry.outerShell && Array.isArray(execResult.outputGeometry.outerShell.orientedFaces)) {
            geometryHash = BRepHasher.computeEvidence(execResult.outputGeometry).geometryHash;
          } else if (execResult.outputGeometry) {
            geometryHash = EngineeringHashChain.computeCanonicalHash(execResult.outputGeometry).canonicalHash;
          }
        } catch {
          // Non-hashable intermediate outputs leave geometryHash undefined
        }
        feature.markValid(
          execResult.outputGeometry,
          execResult.outputGeometry?.id,
          { revision: options.revision, geometryHash }
        );
        resolvedOutputs.set(featureId, execResult.outputGeometry);
        lastValidGeometry = execResult.outputGeometry;
        executedFeatureIds.push(featureId);

        diagnostics.push({
          featureId,
          type: feature.type,
          status: 'SUCCESS',
          message: execResult.diagnostics.join('; ') || 'Regeneration succeeded'
        });
      } else {
        const failureMsg = execResult.diagnostics.join('; ') || 'Execution failed';
        feature.markFailed(failureMsg, execResult.status === 'UNSUPPORTED' ? 'INVALID' : 'FAILED');
        this.invalidateDownstreamNodes(featureId, nodeMap, graph, 'UPSTREAM_FEATURE_FAILED');
        failedFeatureIds.push(featureId);

        diagnostics.push({
          featureId,
          type: feature.type,
          status: execResult.status,
          message: failureMsg
        });

        // Abort on first failure and never expose stale or partial finalGeometry
        return {
          success: false,
          finalGeometry: undefined,
          executedFeatureIds,
          skippedFeatureIds,
          failedFeatureIds,
          diagnostics,
          totalFeatures: nodes.length
        };
      }
    }

    return {
      success: true,
      finalGeometry: lastValidGeometry,
      executedFeatureIds,
      skippedFeatureIds,
      failedFeatureIds,
      diagnostics,
      totalFeatures: nodes.length
    };
  }

  private static invalidateDownstreamNodes(
    rootId: FeatureId,
    nodeMap: Map<FeatureId, FeatureNode>,
    graph: FeatureDependencyGraph,
    reason: string
  ): void {
    const visited = new Set<FeatureId>();
    const downstreamIds = graph.getDownstreamDependents(rootId);
    for (const depId of downstreamIds) {
      if (visited.has(depId)) continue;
      visited.add(depId);
      const depNode = nodeMap.get(depId);
      if (depNode) {
        depNode.invalidateOutput(reason, 'INVALIDATED');
        if (!depNode.suppressed) {
          depNode.state = 'STALE';
          depNode.status = 'DIRTY';
          depNode.regenerationStatus = 'PENDING';
        }
      }
    }
  }
}
