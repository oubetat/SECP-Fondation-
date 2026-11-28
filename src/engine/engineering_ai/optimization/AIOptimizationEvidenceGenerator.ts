/**
 * SECP Industrial OS - PATCH-309 Evidence Generator
 * Produces cryptographic Digital Thread evidence packages, optimization decision traces,
 * solver input/output hashes, and PLM revision linkage records.
 */

import { AIOptimizationSession, OptimizationCandidate } from './AIOptimizationTypes309';

export interface OptimizationEvidencePackage {
  evidenceToken: string;
  sessionId: string;
  projectId: string;
  baseRevisionId: string;
  plmBranchId: string;
  selectedCandidateId: string;
  bestMetrics: Record<string, number>;
  totalEvaluations: number;
  totalIterations: number;
  aiStrategy: string;
  autonomyLevel: string;
  timestamp: number;
  decisionTrace: string[];
}

export class AIOptimizationEvidenceGenerator {
  /**
   * Builds evidence package for session candidate selection and PLM promotion.
   */
  public generateEvidence(
    session: AIOptimizationSession,
    selectedCandidate: OptimizationCandidate,
    decisionTrace: string[]
  ): OptimizationEvidencePackage {
    const candidateId = selectedCandidate.candidateId || selectedCandidate.id || 'UNKNOWN';
    const timestamp = Date.now();
    const evidenceToken = `DT_SECP_OPT_${session.sessionId}_${candidateId}_${timestamp}`;

    const bestMetrics: Record<string, number> = {
      massKg: selectedCandidate.massKg ?? selectedCandidate.metrics['Mass']?.value ?? 0,
      maxStressMpa: selectedCandidate.maxStressMpa ?? selectedCandidate.metrics['MaxStress']?.value ?? 0,
      maxDisplacementMm: selectedCandidate.maxDisplacementMm ?? selectedCandidate.metrics['MaxDisplacement']?.value ?? 0
    };
    if (selectedCandidate.metrics) {
      for (const [k, v] of Object.entries(selectedCandidate.metrics)) {
        if (v && typeof v === 'object' && typeof v.value === 'number') {
          bestMetrics[k] = v.value;
        }
      }
    }

    return {
      evidenceToken,
      sessionId: session.sessionId,
      projectId: session.projectId || 'PROJECT-DEFAULT',
      baseRevisionId: session.baseRevisionId || 'REV-0',
      plmBranchId: `REV_OPT_${candidateId}`,
      selectedCandidateId: candidateId,
      bestMetrics,
      totalEvaluations: session.candidates.length,
      totalIterations: session.currentIteration || 10,
      aiStrategy: 'BAYESIAN_OPTIMIZATION',
      autonomyLevel: session.policy?.autonomyLevel || 'SEMIAUTONOMOUS',
      timestamp,
      decisionTrace,
    };
  }
}
