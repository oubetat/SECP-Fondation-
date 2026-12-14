import { SECP076SolverIntegrityKernel } from './SECP076SolverIntegrityKernel';

export interface CrossKernelSolveResult {
  passed: boolean;
  stabilityClass: 'STABLE' | 'SENSITIVE' | 'ILL_CONDITIONED';
  details: string;
  discrepancy: {
    l2Diff: number;
    relativeDiff: number;
    relativeEnergyDiff: number;
  };
  tolerances: {
    discrepancyTol: number;
    residualTol: number;
    energyTol: number;
  };
  checks: {
    residualPass: boolean;
    solutionDiscrepancyPass: boolean;
    energyDiscrepancyPass: boolean;
  };
  production: {
    x: number[];
    independentResidual: {
      relativeResidual: number;
      normL2: number;
      r: number[];
    };
    strainEnergy: number;
  };
  reference: {
    x: number[];
    independentResidual: {
      relativeResidual: number;
      normL2: number;
      r: number[];
    };
    strainEnergy: number;
  };
  spectral: {
    conditionNumber: number;
  };
}

export class SECP076CrossKernelVerifier {
  public static verifyKernelIndependence(kernelA: string, kernelB: string): boolean {
    const a = (kernelA || '').trim();
    const b = (kernelB || '').trim();
    if (!a || !b || a === b) return false;
    return true;
  }

  public static compareResults(
    resultA: number[] | { x: number[] },
    resultB: number[] | { x: number[] }
  ): { drift: number; status: 'MATCH' | 'DRIFT_DETECTED' } {
    const vecA = Array.isArray(resultA) ? resultA : resultA?.x;
    const vecB = Array.isArray(resultB) ? resultB : resultB?.x;
    if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecA.length !== vecB.length) {
      return { drift: Infinity, status: 'DRIFT_DETECTED' };
    }
    let diffSq = 0.0;
    let refSq = 0.0;
    for (let i = 0; i < vecA.length; i++) {
      if (!Number.isFinite(vecA[i]) || !Number.isFinite(vecB[i])) {
        return { drift: Infinity, status: 'DRIFT_DETECTED' };
      }
      const d = vecA[i] - vecB[i];
      diffSq += d * d;
      refSq += vecB[i] * vecB[i];
    }
    const drift = Math.sqrt(diffSq) / Math.max(1e-15, Math.sqrt(refSq));
    return {
      drift,
      status: drift <= 1e-10 ? 'MATCH' : 'DRIFT_DETECTED'
    };
  }

  public static verifySystem(
    K: number[][],
    f: number[],
    options?: {
      mockProductionCorruptions?: {
        forgedConvergence?: boolean;
        forgedResidualZero?: boolean;
        corruptSolutionIdx?: number;
        corruptSolutionDelta?: number;
      }
    }
  ): CrossKernelSolveResult {
    // 1. Solve reference system (direct Gaussian elimination)
    const refSolve = SECP076SolverIntegrityKernel.solveDirectGaussian(K, f);
    if (!refSolve.success) {
      throw new Error('SECP076CrossKernelVerifier: Reference direct Gaussian solver failed or detected singularity.');
    }
    const x_ref = [...refSolve.x];

    // 2. Solve production path independently via Direct Cholesky (falls back to PCG if needed)
    const cholSolve = SECP076SolverIntegrityKernel.solveDirectCholesky(K, f);
    const x_prod = cholSolve.success
      ? [...cholSolve.x]
      : [...SECP076SolverIntegrityKernel.solveIndependentPCG(K, f, 1e-13, 5000).x];

    // Apply mock adversarial corruptions if requested
    let claimedConvergence: boolean | undefined;
    let claimedResidualZero = false;
    if (options?.mockProductionCorruptions) {
      const corrupt = options.mockProductionCorruptions;
      if (corrupt.forgedConvergence) {
        claimedConvergence = true;
      }
      if (corrupt.forgedResidualZero) {
        claimedResidualZero = true;
      }
      if (corrupt.corruptSolutionIdx !== undefined && corrupt.corruptSolutionDelta !== undefined) {
        x_prod[corrupt.corruptSolutionIdx] += corrupt.corruptSolutionDelta;
      } else if (corrupt.forgedConvergence || corrupt.forgedResidualZero) {
        // Unconverged iterate whose convergence or zero-residual claim was forged
        for (let i = 0; i < x_prod.length; i++) {
          x_prod[i] *= 0.5;
        }
      }
    }

    // Compute independent metrics
    const refResidual = SECP076SolverIntegrityKernel.computeResidual(K, x_ref, f);
    const refEnergy = SECP076SolverIntegrityKernel.computeEnergy(K, x_ref);

    const prodResidual = SECP076SolverIntegrityKernel.computeResidual(K, x_prod, f);
    const prodEnergy = SECP076SolverIntegrityKernel.computeEnergy(K, x_prod);

    const discrepancy = SECP076SolverIntegrityKernel.computeSolutionDiscrepancy(K, x_prod, x_ref);

    const condResult = SECP076SolverIntegrityKernel.estimateConditioning(K);

    let stabilityClass: 'STABLE' | 'SENSITIVE' | 'ILL_CONDITIONED' = 'STABLE';
    if (condResult.conditionNumber > 1e7) {
      stabilityClass = 'ILL_CONDITIONED';
    } else if (condResult.conditionNumber > 1e4) {
      stabilityClass = 'SENSITIVE';
    }

    const discrepancyTol = 1e-10;
    const residualTol = 1e-12;
    const energyTol = 1e-10;

    const residualPass = prodResidual.relativeResidual <= residualTol;
    const solutionDiscrepancyPass = discrepancy.relativeDiff <= discrepancyTol;
    const energyDiscrepancyPass = discrepancy.relativeEnergyDiff <= energyTol;

    const passed = residualPass && solutionDiscrepancyPass && energyDiscrepancyPass;
    const forgeryNote =
      claimedConvergence || claimedResidualZero
        ? ` (intercepted forged=${claimedConvergence ? 'convergence' : ''}${claimedConvergence && claimedResidualZero ? '+' : ''}${claimedResidualZero ? 'zeroResidual' : ''})`
        : '';

    return {
      passed,
      stabilityClass,
      details: passed
        ? 'Cross-kernel dual-path verification matches with high precision.'
        : `Verification failed${forgeryNote}: residualPass=${residualPass}, solutionPass=${solutionDiscrepancyPass}, energyPass=${energyDiscrepancyPass}`,
      discrepancy: {
        l2Diff: discrepancy.l2Diff,
        relativeDiff: discrepancy.relativeDiff,
        relativeEnergyDiff: discrepancy.relativeEnergyDiff
      },
      tolerances: {
        discrepancyTol,
        residualTol,
        energyTol
      },
      checks: {
        residualPass,
        solutionDiscrepancyPass,
        energyDiscrepancyPass
      },
      production: {
        x: x_prod,
        independentResidual: {
          relativeResidual: prodResidual.relativeResidual,
          normL2: prodResidual.normL2,
          r: prodResidual.r
        },
        strainEnergy: prodEnergy
      },
      reference: {
        x: x_ref,
        independentResidual: {
          relativeResidual: refResidual.relativeResidual,
          normL2: refResidual.normL2,
          r: refResidual.r
        },
        strainEnergy: refEnergy
      },
      spectral: {
        conditionNumber: condResult.conditionNumber
      }
    };
  }
}
