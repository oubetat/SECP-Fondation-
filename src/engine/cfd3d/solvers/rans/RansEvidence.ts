/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-062: RANS Evidence Model
 */

import { RansSolverResultData } from './RansSolverResult';
import { RansSolverVerdict, TurbulenceStateVerdict, RansClosureCapability } from './RansSolverTypes';
import { pureSha256 } from '../../../../polyfills/crypto';

export interface RansSolverEvidenceData {
  readonly runId: string;
  readonly solverVersion: string;
  readonly formulation: string;
  readonly inputHashes: {
    readonly mesh: string;
    readonly material: string;
    readonly boundaryConditions: string;
    readonly initialState: string;
    readonly configuration: string;
  };
  readonly outputHashes: {
    readonly finalState: string;
    readonly evidence: string;
  };
  readonly metrics: {
    readonly iterationCount: number;
    readonly finalResidual: number;
    readonly massImbalance: number;
  };
  readonly verdicts: {
    readonly convergence: RansSolverVerdict;
    readonly turbulenceState: TurbulenceStateVerdict;
    readonly closureCapability: RansClosureCapability;
  };
  readonly timestamp: string;
  readonly signature: string;
}

export class RansEvidence {
  public static generate(result: RansSolverResultData, evaluatedMassImbalance?: number): RansSolverEvidenceData {
    const timestamp = new Date().toISOString();
    const inputHashes = {
      mesh: result.meshHash,
      material: result.materialHash,
      boundaryConditions: result.boundaryConditionHash,
      initialState: result.initialStateHash,
      configuration: result.configHash
    };
    const massImbalance = evaluatedMassImbalance !== undefined && Number.isFinite(evaluatedMassImbalance)
      ? evaluatedMassImbalance
      : result.residualMetrics.continuity;
    const metrics = {
      iterationCount: result.iterationCount,
      finalResidual: result.residualMetrics.maxResidual,
      massImbalance
    };
    const verdicts = {
      convergence: result.convergenceState,
      turbulenceState: result.turbulenceStateVerdict,
      closureCapability: result.closureCapability
    };
    const canonicalPayload = JSON.stringify({
      runId: result.runId,
      solverVersion: result.solverVersion,
      formulation: result.formulation,
      inputHashes,
      finalStateHash: result.finalStateHash,
      metrics,
      verdicts
    });
    const evidenceHash = pureSha256(canonicalPayload);
    return {
      runId: result.runId,
      solverVersion: result.solverVersion,
      formulation: result.formulation,
      inputHashes,
      outputHashes: {
        finalState: result.finalStateHash,
        evidence: evidenceHash
      },
      metrics,
      verdicts,
      timestamp,
      signature: `SECP_LOCAL_INTEGRITY_SEAL_NO_HSM:${evidenceHash}`
    };
  }
}
