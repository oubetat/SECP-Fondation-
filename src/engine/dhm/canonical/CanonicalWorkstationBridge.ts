/**
 * SECP Human Factors & Ergonomics Engine (HFEE) — TASK 007-002
 * Canonical Workstation Heatmap Integration Bridge
 * 
 * Binds 3D Spatial Workstation Reachability & Ergonomic Field results to SECP EngineeringDocument,
 * enforces document ID and revision integrity, and logs formal evidence entries.
 */

import { EngineeringDocument } from '../../cad-kernel/document/CADDocument';
import { WorkstationAnalysisResult } from '../interaction/WorkstationTypes';

export class CanonicalWorkstationBridge {
  public static readonly VERSION = '1.0.0-PROD';
  public static readonly PERSISTENCE_LIMITATION = 'PERSISTENCE_NOT_PROVEN';

  /**
   * Binds Workstation Heatmap result to EngineeringDocument and logs evidence
   */
  public static attachHeatmapToDocument(
    doc: EngineeringDocument,
    result: WorkstationAnalysisResult
  ): EngineeringDocument {
    if (!doc) {
      throw new Error('[CanonicalWorkstationBridge] Target EngineeringDocument is null.');
    }

    if (!result) {
      throw new Error('[CanonicalWorkstationBridge] Cannot attach null WorkstationAnalysisResult.');
    }

    const validation = this.validateHeatmapBinding(doc, result);
    if (!validation.isValid) {
      throw new Error(`[CanonicalWorkstationBridge] Invalid heatmap binding: ${validation.errors.join('; ')}`);
    }

    // Deep clone document
    const updatedDoc: EngineeringDocument = JSON.parse(JSON.stringify(doc));

    if (!updatedDoc.derived) {
      updatedDoc.derived = {};
    }
    updatedDoc.derived.workstationHeatmap = result;

    if (!updatedDoc.metadata) {
      updatedDoc.metadata = {};
    }
    updatedDoc.metadata.workstationHeatmapProvenanceHash = result.provenanceHash;

    if (!updatedDoc.evidence) {
      updatedDoc.evidence = [];
    }

    const isAcceptable = result.feasibleCount > 0;

    updatedDoc.evidence.push({
      evidenceId: `EVID_HEATMAP_${result.analysisId}`,
      stage: 'WORKSTATION_ERGONOMIC_HEATMAP',
      sourceSystem: 'SECP-HFEE-001',
      documentId: doc.documentId,
      revision: doc.revision,
      canonicalHash: result.provenanceHash,
      timestamp: result.createdAtIso,
      verdict: isAcceptable ? 'PASS' : 'FAIL',
      payload: {
        analysisId: result.analysisId,
        dhmProfileId: result.dhmProfileId,
        selectedEffector: result.selectedEffector,
        totalSamples: result.totalSamples,
        reachableCount: result.reachableCount,
        feasibleCount: result.feasibleCount,
        samplingResolutionMm: result.samplingResolutionMm,
        gridDimensions: result.gridDimensions,
        limitations: result.limitations
      }
    });

    return updatedDoc;
  }

  /**
   * Validates document compatibility and provenance hash integrity
   */
  public static validateHeatmapBinding(
    doc: EngineeringDocument,
    result: WorkstationAnalysisResult
  ): { isValid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (doc && result.documentId !== doc.documentId) {
      errors.push(`Document ID mismatch: result bound to '${result.documentId}' but document ID is '${doc.documentId}'.`);
    }

    if (doc && String(result.revision) !== String(doc.revision)) {
      errors.push(`Revision mismatch: result bound to revision '${result.revision}' but document revision is '${doc.revision}'.`);
    }

    // Provenance Hash Verification (Expanded for TASK007-002-D)
    const hp = result.humanPlacement;
    const hpStr = `${hp.positionWCS.x},${hp.positionWCS.y},${hp.positionWCS.z}:${hp.rotationEulerDeg?.x},${hp.rotationEulerDeg?.y},${hp.rotationEulerDeg?.z}`;
    
    const wb = result.workAreaBounds;
    const wbStr = `${wb.min.x},${wb.min.y},${wb.min.z}:${wb.max.x},${wb.max.y},${wb.max.z}`;
    
    const solverStr = `${result.solverOptions.maxIterations}:${result.solverOptions.positionToleranceMm}`;

    const summaryStr = `${result.analysisId}:${result.documentId}:${result.revision}:${result.dhmProfileId}:${result.selectedEffector}:${result.totalSamples}:${result.reachableCount}:${result.feasibleCount}:${hpStr}:${wbStr}:${result.samplingResolutionMm}:${solverStr}`;
    const recomputedHash = this.hashString(summaryStr);

    if (recomputedHash !== result.provenanceHash) {
      errors.push('Workstation analysis result provenance hash verification failed (mutation detected in results or material inputs).');
    }

    return {
      isValid: errors.length === 0,
      errors
    };
  }

  private static hashString(input: string): string {
    let hash = 0;
    for (let i = 0; i < input.length; i++) {
      const char = input.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash |= 0;
    }
    return Math.abs(hash).toString(16).padStart(8, '0');
  }
}
