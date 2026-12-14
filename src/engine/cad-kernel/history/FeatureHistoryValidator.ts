/**
 * SECP CAD Kernel — Feature History Validator
 * Phase 2 (PATCH-022)
 *
 * ARCHITECTURAL CONTRACT:
 * - Validates complete feature history integrity before and during regeneration.
 * - Detects broken dependencies, duplicate IDs, self-dependencies, cycles, invalid references.
 * - Enforces parameter validity (no NaN / Infinity, valid bounds).
 */

import { FeatureNode } from './FeatureNode';
import { FeatureDependencyGraph, DependencyValidationResult } from './FeatureDependency';
import { FeatureExecutor } from './FeatureExecution';
import { EngineeringHashChain } from '../../evidence/EngineeringHashChain';

export interface HistoryValidationReport {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  dependencyResult: DependencyValidationResult;
  checkedFeaturesCount: number;
}

export class FeatureHistoryValidator {
  /**
   * Validates a collection of FeatureNodes and their dependency graph.
   */
  public static validateHistory(
    nodes: FeatureNode[],
    graph: FeatureDependencyGraph,
    expectedDocumentId?: string,
    options?: { allowDirtyStateConsistency?: boolean }
  ): HistoryValidationReport {
    const errors: string[] = [];
    const warnings: string[] = [];

    // 1. Check for duplicate Feature IDs and build lookup map
    const seenIds = new Set<string>();
    const nodeMap = new Map<string, FeatureNode>();
    for (const node of nodes) {
      if (seenIds.has(node.id)) {
        errors.push(`Duplicate Feature ID detected: '${node.id}'`);
      }
      seenIds.add(node.id);
      nodeMap.set(node.id, node);
    }

    // 2. Validate individual feature definitions, provenance, state consistency, and parameters
    for (const node of nodes) {
      if (!node.documentId || typeof node.documentId !== 'string' || node.documentId.trim().length === 0) {
        errors.push(`Feature '${node.id}' is missing canonical documentId provenance`);
      } else if (expectedDocumentId && node.documentId !== expectedDocumentId) {
        errors.push(
          `Feature '${node.id}' documentId ('${node.documentId}') does not match history documentId ('${expectedDocumentId}')`
        );
      }

      if (!node.type) {
        errors.push(`Feature '${node.id}' has undefined or empty type`);
      }

      if (!node.definition) {
        errors.push(`Feature '${node.id}' is missing canonical definition`);
      } else {
        if (!node.definitionHash || typeof node.definitionHash !== 'string' || node.definitionHash.trim().length === 0) {
          errors.push(`Feature '${node.id}' is missing canonical definitionHash provenance`);
        } else {
          const { canonicalHash: defHash } = EngineeringHashChain.computeCanonicalHash({
            type: node.definition.type || node.type,
            name: node.definition.name || node.name,
            parameters: node.definition.parameters,
            inputReferences: node.definition.inputReferences || [],
            dependencyIds: node.definition.dependencyIds || node.dependencyIds
          });
          if (node.definitionHash !== defHash) {
            errors.push(`Feature '${node.id}' definitionHash provenance mismatch (corrupted or bypassed mutation)`);
          }
        }
      }

      if (!node.suppressed && node.state === 'VALID') {
        if (!node.outputProvenance) {
          errors.push(
            `Feature '${node.id}' claims VALID state without outputProvenance (unproven or forged output state)`
          );
        } else if (node.outputProvenance.definitionHash !== node.definitionHash) {
          errors.push(
            `Feature '${node.id}' output provenance definitionHash mismatch (stale geometry for current definition)`
          );
        }
        if (!options?.allowDirtyStateConsistency) {
          if (node.outputGeometry === undefined) {
            errors.push(`Feature '${node.id}' claims VALID state without computed outputGeometry`);
          }
          if (node.outputStatus === 'INVALIDATED' || node.outputStatus === 'STALE') {
            errors.push(`Feature '${node.id}' claims VALID state while outputStatus is '${node.outputStatus}'`);
          }
          for (const depId of node.dependencyIds) {
            const depNode = nodeMap.get(depId);
            if (depNode && !depNode.suppressed && depNode.state !== 'VALID') {
              errors.push(
                `Dependency state inconsistency: Feature '${node.id}' is VALID while upstream dependency '${depId}' is '${depNode.state}'`
              );
            }
          }
        }
      }

      const paramCheck = FeatureExecutor.validateParameters(node.type, node.parameters);
      if (!paramCheck.isValid) {
        errors.push(`Feature '${node.id}' (${node.type}) parameter errors: ${paramCheck.errors.join('; ')}`);
      }

      // Check input references
      for (const ref of node.inputReferences) {
        if (!ref.targetFeatureId) {
          errors.push(`Feature '${node.id}' has input reference with missing targetFeatureId`);
        }
      }
    }

    // 3. Validate Dependency Graph (cycles, missing deps, self deps)
    const dependencyResult = graph.validate();
    if (!dependencyResult.isValid) {
      for (const issue of dependencyResult.issues) {
        errors.push(`Dependency issue: ${issue.message}`);
      }
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings,
      dependencyResult,
      checkedFeaturesCount: nodes.length
    };
  }
}
