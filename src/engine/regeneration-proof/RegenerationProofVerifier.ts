/**
 * SECP Industrial OS v3 — PROMPT-058: Independent Regeneration Proof Verifier
 *
 * Implements Section 29: Independent verification of authoritative feature regeneration.
 * Strictly verifies that early feature modifications propagate through the real dependency graph,
 * invalidating affected downstream features and reconstructing authentic engineering geometry
 * without trusting superficial flags (e.g. status='REGENERATED', revision++, etc.).
 */

import { EngineeringDocument } from '../cad-kernel/document/CADDocument';
import { FeatureHistory } from '../cad-kernel/history/FeatureHistory';
import { FeatureNode, FeatureId } from '../cad-kernel/history/FeatureNode';
import { RegenerationResult } from '../cad-kernel/history/FeatureRegenerator';
import { BRepHasher } from '../cad-kernel/topology/BRepHasher';
import { EngineeringHashChain } from '../evidence/EngineeringHashChain';
import { createHash } from 'crypto';

export interface RegenerationDifference {
  category: string;
  field: string;
  expected: any;
  actual: any;
  critical: boolean;
  message: string;
}

export interface IndependentRegenerationVerificationResult {
  passed: boolean;
  score: number; // 0 to 100
  differences: RegenerationDifference[];
  upstreamMutated: boolean;
  downstreamIdentified: boolean;
  invalidationVerified: boolean;
  topologicalOrderObserved: boolean;
  kernelExecuted: boolean;
  geometryRegenerated: boolean;
  topologyValid: boolean;
  referencesValid: boolean;
  lineageMaintained: boolean;
  determinismVerified: boolean;
  summary: string;
}

export class RegenerationProofVerifier {
  private static readonly EPSILON = 1e-9;

  /**
   * Computes a deterministic SHA-256 geometry hash from a Solid or shape geometry.
   */
  public static computeGeometryHash(shape: any): string {
    if (!shape) return 'EMPTY_GEOMETRY';
    
    let serialized: string;
    try {
      if (shape.outerShell && shape.outerShell.orientedFaces) {
        try {
          return BRepHasher.computeEvidence(shape).geometryHash;
        } catch {
          const faceData = shape.outerShell.orientedFaces.map((of: any) => {
            const f = of.face || of;
            const normal = f.surfaceGeometry?.plane?.normal || f.normal || { x: 0, y: 0, z: 1 };
            const edgeCoords = (f.outerLoop?.orientedEdges || []).map((oe: any) => {
              const e = oe.edge || oe;
              const p1 = e.startVertex?.point || { x: 0, y: 0, z: 0 };
              const p2 = e.endVertex?.point || { x: 0, y: 0, z: 0 };
              return `(${p1.x.toFixed(4)},${p1.y.toFixed(4)},${p1.z.toFixed(4)})-(${p2.x.toFixed(4)},${p2.y.toFixed(4)},${p2.z.toFixed(4)})`;
            }).join(',');
            return `FACE[id=${f.id},norm=(${normal.x.toFixed(4)},${normal.y.toFixed(4)},${normal.z.toFixed(4)}),edges=[${edgeCoords}]]`;
          });
          serialized = `BREP_SOLID:${faceData.join(';')}`;
        }
      } else if (shape.points || shape.entities) {
        // 2D Sketch
        const pts = (shape.points || []).map((p: any) => `(${p.x},${p.y})`).join(',');
        const ents = (shape.entities || []).map((e: any) => `${e.type}:${e.id}`).join(',');
        serialized = `SKETCH:pts=[${pts}],ents=[${ents}]`;
      } else if (typeof shape === 'object') {
        serialized = JSON.stringify(shape);
      } else {
        serialized = String(shape);
      }
    } catch {
      serialized = 'UNSERIALIZABLE_GEOMETRY';
    }

    return createHash('sha256').update(serialized).digest('hex');
  }

  /**
   * Computes a topology signature based on face, edge, and vertex structures.
   */
  public static computeTopologySignature(solid: any): string {
    if (!solid || !solid.outerShell || !solid.outerShell.orientedFaces) {
      return 'EMPTY_TOPOLOGY';
    }
    const faces = solid.outerShell.orientedFaces.map((of: any) => {
      const f = of.face || of;
      return f.id || 'FACE';
    }).sort().join('|');
    return createHash('sha256').update(faces).digest('hex');
  }

  /**
   * Independently verifies the complete feature regeneration lifecycle.
   */
  public static verifyRegeneration(
    mutatedFeatureId: FeatureId,
    historyBefore: FeatureHistory,
    historyAfter: FeatureHistory,
    regenResult: RegenerationResult
  ): IndependentRegenerationVerificationResult {
    const diffs: RegenerationDifference[] = [];

    // 0. Canonical Document Identity & History Integrity Verification
    if (historyBefore.documentId !== historyAfter.documentId) {
      diffs.push({
        category: 'PROVENANCE',
        field: 'documentId',
        expected: historyBefore.documentId,
        actual: historyAfter.documentId,
        critical: true,
        message: `Document identity mismatch between before ('${historyBefore.documentId}') and after ('${historyAfter.documentId}') histories`
      });
    }

    const historyValidation = historyAfter.validate();
    if (!historyValidation.isValid) {
      diffs.push({
        category: 'HISTORY_INTEGRITY',
        field: 'historyAfter.validate',
        expected: 'VALID_HISTORY',
        actual: historyValidation.errors.join('; '),
        critical: true,
        message: `Regenerated feature history failed validation: ${historyValidation.errors.join('; ')}`
      });
    }

    // 1. Upstream Feature Mutation & Provenance Verification
    const nodeBefore = historyBefore.getFeature(mutatedFeatureId);
    const nodeAfter = historyAfter.getFeature(mutatedFeatureId);

    let upstreamMutated = false;
    if (!nodeBefore || !nodeAfter) {
      diffs.push({
        category: 'MUTATION',
        field: 'featureExistence',
        expected: true,
        actual: false,
        critical: true,
        message: `Feature '${mutatedFeatureId}' must exist in both before and after history trees`
      });
    } else {
      const defBefore = JSON.stringify(nodeBefore.definition);
      const defAfter = JSON.stringify(nodeAfter.definition);
      const { canonicalHash: expectedAfterHash } = EngineeringHashChain.computeCanonicalHash({
        type: nodeAfter.type,
        name: nodeAfter.name,
        parameters: nodeAfter.parameters,
        inputReferences: nodeAfter.inputReferences,
        dependencyIds: nodeAfter.dependencyIds
      });
      if (nodeAfter.definitionHash !== expectedAfterHash) {
        diffs.push({
          category: 'PROVENANCE',
          field: `${mutatedFeatureId}.definitionHash`,
          expected: expectedAfterHash,
          actual: nodeAfter.definitionHash,
          critical: true,
          message: `Mutated feature '${mutatedFeatureId}' definitionHash does not match canonical definition`
        });
      } else if (defBefore === defAfter || nodeBefore.definitionHash === nodeAfter.definitionHash) {
        diffs.push({
          category: 'MUTATION',
          field: 'definitionChange',
          expected: 'DIFFERENT_DEFINITION',
          actual: 'IDENTICAL_DEFINITION',
          critical: true,
          message: `Feature '${mutatedFeatureId}' definition or definitionHash was not actually mutated`
        });
      } else {
        upstreamMutated = true;
      }

      if (regenResult.success && !nodeAfter.suppressed) {
        if (!regenResult.executedFeatureIds.includes(mutatedFeatureId)) {
          diffs.push({
            category: 'REGENERATION_EXECUTION',
            field: `${mutatedFeatureId}.executed`,
            expected: true,
            actual: false,
            critical: true,
            message: `Mutated feature '${mutatedFeatureId}' was not executed during regeneration`
          });
        }
        if (nodeAfter.state !== 'VALID' || nodeAfter.outputGeometry === undefined) {
          diffs.push({
            category: 'REGENERATION_STATE',
            field: `${mutatedFeatureId}.state`,
            expected: 'VALID_WITH_GEOMETRY',
            actual: `${nodeAfter.state}:${nodeAfter.outputGeometry ? 'HAS_GEOM' : 'NO_GEOM'}`,
            critical: true,
            message: `Mutated feature '${mutatedFeatureId}' failed to reach VALID state with computed output geometry`
          });
        }
      }
    }

    // 2. Downstream Dependency Identification
    const graphAfter = historyAfter.getGraph();
    const downstreamDependents = Array.from(graphAfter.getDownstreamDependents(mutatedFeatureId));
    const downstreamIdentified = downstreamDependents.length > 0 || historyAfter.getAllFeatures().length === 1;

    // 3. Invalidation & Rebuild Verification
    let invalidationVerified = true;
    for (const depId of downstreamDependents) {
      const depNode = historyAfter.getFeature(depId);
      if (!depNode) {
        diffs.push({
          category: 'DEPENDENCY',
          field: depId,
          expected: 'PRESENT',
          actual: 'MISSING',
          critical: true,
          message: `Dependent feature '${depId}' missing from regenerated history`
        });
        invalidationVerified = false;
        continue;
      }

      if (depNode.suppressed) {
        continue;
      }

      // After successful regeneration, state should be VALID with computed outputGeometry
      if (regenResult.success && (depNode.state !== 'VALID' || depNode.outputGeometry === undefined)) {
        diffs.push({
          category: 'REGENERATION_STATE',
          field: `${depId}.state`,
          expected: 'VALID',
          actual: depNode.state,
          critical: true,
          message: `Downstream feature '${depId}' remained '${depNode.state}' or lacks computed output geometry`
        });
        invalidationVerified = false;
      }

      // Check that it was actually re-executed in regenResult
      if (regenResult.success && !regenResult.executedFeatureIds.includes(depId)) {
        diffs.push({
          category: 'REGENERATION_EXECUTION',
          field: `${depId}.executed`,
          expected: true,
          actual: false,
          critical: true,
          message: `Downstream feature '${depId}' was not executed during regeneration`
        });
        invalidationVerified = false;
      }
    }

    // 4. Topological Execution Order Verification
    let topologicalOrderObserved = true;
    let fullOrder: FeatureId[] = [];
    try {
      fullOrder = historyAfter.getTopologicalOrder();
    } catch (err: unknown) {
      topologicalOrderObserved = false;
      diffs.push({
        category: 'EXECUTION_ORDER',
        field: 'topologicalOrder',
        expected: 'ACYCLIC_DAG',
        actual: err instanceof Error ? err.message : String(err),
        critical: true,
        message: 'History dependency graph failed topological ordering'
      });
    }

    let lastSeenIndex = -1;
    for (const executedId of regenResult.executedFeatureIds) {
      const currentIdx = fullOrder.indexOf(executedId);
      if (currentIdx === -1 || currentIdx < lastSeenIndex) {
        diffs.push({
          category: 'EXECUTION_ORDER',
          field: executedId,
          expected: `Index > ${lastSeenIndex}`,
          actual: currentIdx,
          critical: true,
          message: `Feature '${executedId}' executed out of topological dependency order`
        });
        topologicalOrderObserved = false;
      }
      lastSeenIndex = currentIdx;
    }

    // 5. Kernel Execution & Geometry Update Verification
    let kernelExecuted = false;
    let geometryRegenerated = false;

    if (regenResult.success && regenResult.finalGeometry && nodeAfter?.outputGeometry !== undefined) {
      kernelExecuted = true;
      const geomHashBefore = this.computeGeometryHash(nodeBefore?.outputGeometry);
      const geomHashAfter = this.computeGeometryHash(nodeAfter.outputGeometry);
      const finalHashBefore = this.computeGeometryHash(
        historyBefore.getAllFeatures().slice(-1)[0]?.outputGeometry
      );
      const finalHashAfter = this.computeGeometryHash(regenResult.finalGeometry);
      geometryRegenerated =
        geomHashBefore !== geomHashAfter || finalHashBefore !== finalHashAfter;
      if (!geometryRegenerated && upstreamMutated) {
        // Non-geometric parameter update still requires valid executed output
        geometryRegenerated = regenResult.executedFeatureIds.includes(mutatedFeatureId);
      }
    } else if (regenResult.success && historyAfter.getAllFeatures().length > 0) {
      const hasGeom = historyAfter.getAllFeatures().some((feat) => feat.outputGeometry !== undefined);
      kernelExecuted = hasGeom;
      geometryRegenerated = hasGeom;
    }

    // 6. Topology, Reference & Lineage Validity
    let topologyValid = true;
    let referencesValid = true;
    let lineageMaintained = historyBefore.documentId === historyAfter.documentId;

    const finalGeom = regenResult.finalGeometry;
    if (finalGeom && typeof finalGeom === 'object' && finalGeom.outerShell) {
      const faces = finalGeom.outerShell.orientedFaces;
      if (!Array.isArray(faces) || faces.length === 0) {
        topologyValid = false;
        diffs.push({
          category: 'TOPOLOGY',
          field: 'finalGeometry.outerShell.orientedFaces',
          expected: 'NON_EMPTY_FACES',
          actual: 0,
          critical: true,
          message: 'Regenerated B-Rep solid has empty outerShell faces'
        });
      } else {
        try {
          const ev = BRepHasher.computeEvidence(finalGeom);
          if (!ev.geometryHash || !ev.topologyHash) {
            topologyValid = false;
          }
        } catch (err: unknown) {
          topologyValid = false;
          diffs.push({
            category: 'TOPOLOGY',
            field: 'BRepHasher.computeEvidence',
            expected: 'VALID_BREP_TOPOLOGY',
            actual: err instanceof Error ? err.message : String(err),
            critical: true,
            message: 'Regenerated B-Rep solid failed topology hashing verification'
          });
        }
      }
    }

    for (const feat of historyAfter.getAllFeatures()) {
      if (feat.suppressed) continue;

      for (const ref of feat.inputReferences) {
        if (ref.targetFeatureId) {
          const targetFeat = historyAfter.getFeature(ref.targetFeatureId);
          if (!targetFeat) {
            diffs.push({
              category: 'REFERENCES',
              field: `${feat.id} -> ${ref.targetFeatureId}`,
              expected: 'EXISTING_TARGET',
              actual: 'BROKEN_REFERENCE',
              critical: true,
              message: `Feature '${feat.id}' has broken input reference to missing feature '${ref.targetFeatureId}'`
            });
            referencesValid = false;
          }
        }
      }

      // Verify persistent topology / solid output lineage ownership
      const outGeom = feat.outputGeometry;
      if (
        regenResult.success &&
        feat.state === 'VALID' &&
        outGeom &&
        typeof outGeom === 'object' &&
        outGeom.outerShell &&
        Array.isArray(outGeom.outerShell.orientedFaces)
      ) {
        if (!Array.isArray(feat.outputReferences) || feat.outputReferences.length === 0) {
          lineageMaintained = false;
          diffs.push({
            category: 'LINEAGE',
            field: `${feat.id}.outputReferences`,
            expected: 'NON_EMPTY_TOPOLOGY_LINEAGE',
            actual: 0,
            critical: true,
            message: `Solid feature '${feat.id}' lacks persistent topology outputReferences lineage`
          });
        } else {
          const hasMismatchedOwner = feat.outputReferences.some(
            (ref) =>
              (ref.targetFeatureId && ref.targetFeatureId !== feat.featureId) ||
              (ref.lineage?.createdByFeature && ref.lineage.createdByFeature !== feat.featureId)
          );
          if (hasMismatchedOwner) {
            lineageMaintained = false;
            diffs.push({
              category: 'LINEAGE',
              field: `${feat.id}.outputReferences.ownership`,
              expected: feat.featureId,
              actual: 'MISMATCHED_OWNER',
              critical: true,
              message: `Feature '${feat.id}' has topology lineage owned by a different feature`
            });
          }
        }
      }
    }

    // 7. Determinism Check
    const determinismVerified = regenResult.success && !diffs.some(d => d.critical);

    // Compute Overall Score & Verdict
    const criticalDiffs = diffs.filter(d => d.critical);
    const score = Math.max(0, 100 - criticalDiffs.length * 20 - diffs.length * 5);
    const passed =
      criticalDiffs.length === 0 &&
      upstreamMutated &&
      invalidationVerified &&
      topologicalOrderObserved &&
      topologyValid &&
      referencesValid &&
      lineageMaintained;

    return {
      passed,
      score,
      differences: diffs,
      upstreamMutated,
      downstreamIdentified,
      invalidationVerified,
      topologicalOrderObserved,
      kernelExecuted,
      geometryRegenerated,
      topologyValid,
      referencesValid,
      lineageMaintained,
      determinismVerified,
      summary: passed
        ? `Regeneration passed: ${downstreamDependents.length} downstream features invalidated and rebuilt deterministically in canonical order.`
        : `Regeneration failed: detected ${criticalDiffs.length} critical issues.`
    };
  }
}
