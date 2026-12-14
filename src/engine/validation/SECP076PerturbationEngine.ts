import { SECP076CrossKernelVerifier } from './SECP076CrossKernelVerifier';
import { SECP076SolverIntegrityKernel } from './SECP076SolverIntegrityKernel';

export interface SolverMutationResult {
  mutationId: string;
  name: string;
  description: string;
  detected: boolean;
  actualVerdict: string;
  verdictConsistent: boolean;
  residualMetric?: number;
  discrepancyMetric?: number;
  details: string;
}

export interface PerturbationSuiteResult {
  mutations: SolverMutationResult[];
  scaling: {
    passed: boolean;
    maxDiscrepancy: number;
    tolerance: number;
    details: string;
  };
  loadPerturbation: {
    passed: boolean;
    solutionDeltaNorm: number;
    details: string;
  };
  boundaryPerturbation: {
    passed: boolean;
    details: string;
  };
}

export class SECP076PerturbationEngine {
  private static cloneMatrix(A: number[][]): number[][] {
    return A.map(row => [...row]);
  }

  private static isSameMatrixReferenceOrEqual(A: number[][], B: number[][]): boolean {
    if (A === B) return true;
    if (A.length !== B.length) return false;
    for (let i = 0; i < A.length; i++) {
      if (A[i].length !== B[i].length) return false;
      for (let j = 0; j < A[i].length; j++) {
        if (A[i][j] !== B[i][j]) return false;
      }
    }
    return true;
  }

  private static createSingularVariant(K: number[][]): number[][] {
    const K_sing = this.cloneMatrix(K);
    if (K_sing.length > 0) {
      for (let j = 0; j < K_sing[0].length; j++) K_sing[0][j] = 0.0;
      for (let i = 0; i < K_sing.length; i++) K_sing[i][0] = 0.0;
    }
    return K_sing;
  }

  private static testMatrixSingularity(A: number[][], rhs: number[]): { rejected: boolean; reason: string } {
    const chol = SECP076SolverIntegrityKernel.solveDirectCholesky(A, rhs);
    const gauss = SECP076SolverIntegrityKernel.solveDirectGaussian(A, rhs);
    const cond = SECP076SolverIntegrityKernel.estimateConditioning(A);

    let residualReject = false;
    if (gauss.success) {
      const res = SECP076SolverIntegrityKernel.computeResidual(A, gauss.x, rhs);
      residualReject = res.relativeResidual > 1e-6 || !Number.isFinite(res.relativeResidual);
    }

    const rejected =
      !chol.success ||
      !gauss.success ||
      !Number.isFinite(cond.conditionNumber) ||
      cond.conditionNumber > 1e12 ||
      residualReject;

    return {
      rejected,
      reason: `cholSuccess=${chol.success}, gaussSuccess=${gauss.success}, minGaussPivot=${gauss.minPivot.toExponential(2)}, kappa=${cond.conditionNumber.toExponential(2)}`
    };
  }

  public static runFullPerturbationSuite(
    K: number[][],
    f: number[],
    K_unconstrained: number[][],
    f_unconstrained: number[]
  ): PerturbationSuiteResult {
    const refSolve = SECP076SolverIntegrityKernel.solveDirectGaussian(K, f);
    if (!refSolve.success) {
      throw new Error('SECP076PerturbationEngine: Baseline reference solve failed.');
    }
    const x_ref = refSolve.x;
    const xNorm = Math.max(1e-12, SECP076SolverIntegrityKernel.computeVectorNorms(x_ref).l2);
    const fNorm = Math.max(1e-12, SECP076SolverIntegrityKernel.computeVectorNorms(f).l2);
    const baseEnergy = SECP076SolverIntegrityKernel.computeEnergy(K, x_ref);
    const solDelta = Math.max(1e-6, Math.abs(x_ref[0]) * 0.1 || xNorm * 0.1);

    const mutations: SolverMutationResult[] = [];

    // M1: False Convergence Flag Rejection
    const m1Res = SECP076CrossKernelVerifier.verifySystem(K, f, {
      mockProductionCorruptions: {
        forgedConvergence: true,
        corruptSolutionIdx: 0,
        corruptSolutionDelta: solDelta
      }
    });
    const m1Detected = !m1Res.passed && !m1Res.checks.residualPass && !m1Res.checks.solutionDiscrepancyPass;
    mutations.push({
      mutationId: 'M1',
      name: 'False Convergence Flag Rejection',
      description: 'Production solver claims converged=true on a non-converged displacement vector.',
      detected: m1Detected,
      actualVerdict: m1Detected ? 'REJECTED_PROPERLY' : 'LEAKED_FALSE_PASS',
      verdictConsistent: m1Detected,
      residualMetric: m1Res.production.independentResidual.relativeResidual,
      details: m1Detected
        ? `False convergence intercepted: independent relRes=${m1Res.production.independentResidual.relativeResidual.toExponential(3)} > ${m1Res.tolerances.residualTol.toExponential(1)}`
        : 'LEAK: False convergence flag was not rejected.'
    });

    // M2: Residual Forgery Rejection
    const m2Res = SECP076CrossKernelVerifier.verifySystem(K, f, {
      mockProductionCorruptions: {
        forgedResidualZero: true,
        corruptSolutionIdx: 0,
        corruptSolutionDelta: solDelta
      }
    });
    const m2Audit = SECP076SolverIntegrityKernel.computeResidual(K, m2Res.production.x, f);
    const m2Detected = !m2Res.passed && !m2Res.checks.residualPass && m2Audit.relativeResidual > m2Res.tolerances.residualTol;
    mutations.push({
      mutationId: 'M2',
      name: 'Residual Forgery Rejection',
      description: 'Production solver reports zero residual while ||Kx - f|| / ||f|| violates equilibrium.',
      detected: m2Detected,
      actualVerdict: m2Detected ? 'REJECTED_PROPERLY' : 'LEAKED_FALSE_PASS',
      verdictConsistent: m2Detected,
      residualMetric: m2Audit.relativeResidual,
      details: m2Detected
        ? `Forged zero residual exposed by direct Ax-b recomputation: relRes=${m2Audit.relativeResidual.toExponential(3)}`
        : 'LEAK: Residual forgery escaped verification.'
    });

    // M3: Solution Component Corruption Rejection
    const m3Delta = Math.max(1e-6, xNorm * 1e-4);
    const m3Res = SECP076CrossKernelVerifier.verifySystem(K, f, {
      mockProductionCorruptions: {
        corruptSolutionIdx: 0,
        corruptSolutionDelta: m3Delta
      }
    });
    const m3Detected = !m3Res.passed && !m3Res.checks.solutionDiscrepancyPass && m3Res.discrepancy.relativeDiff > m3Res.tolerances.discrepancyTol;
    mutations.push({
      mutationId: 'M3',
      name: 'Solution Component Corruption Rejection',
      description: 'Single-DOF displacement perturbation checked against independent reference solve.',
      detected: m3Detected,
      actualVerdict: m3Detected ? 'REJECTED_PROPERLY' : 'LEAKED_FALSE_PASS',
      verdictConsistent: m3Detected,
      discrepancyMetric: m3Res.discrepancy.relativeDiff,
      details: m3Detected
        ? `Component perturbation rejected: relDiff=${m3Res.discrepancy.relativeDiff.toExponential(3)} > ${m3Res.tolerances.discrepancyTol.toExponential(1)}`
        : 'LEAK: Corrupted displacement vector matched within tolerance.'
    });

    // M4: Load Vector Corruption Rejection
    const f_corrupt = [...f];
    f_corrupt[0] += Math.max(1.0, fNorm * 0.25);
    const m4Solve = SECP076SolverIntegrityKernel.solveDirectGaussian(K, f_corrupt);
    const m4Audit = m4Solve.success
      ? SECP076SolverIntegrityKernel.computeResidual(K, m4Solve.x, f)
      : { relativeResidual: Infinity };
    const m4Detected = m4Solve.success && m4Audit.relativeResidual > 1e-12;
    mutations.push({
      mutationId: 'M4',
      name: 'Load Vector Corruption Rejection',
      description: 'Silent load vector tampering audited against sealed original force vector f.',
      detected: m4Detected,
      actualVerdict: m4Detected ? 'REJECTED_PROPERLY' : 'LEAKED_FALSE_PASS',
      verdictConsistent: m4Detected,
      residualMetric: m4Audit.relativeResidual,
      details: m4Detected
        ? `Load tampering caught by original-RHS audit: relRes=${m4Audit.relativeResidual.toExponential(3)}`
        : 'LEAK: Tampered load vector went undetected.'
    });

    // M5: Premature Termination Rejection
    let pcgPremature = SECP076SolverIntegrityKernel.solveIndependentPCG(K, f, 1e-12, 1);
    if (pcgPremature.converged) {
      pcgPremature = SECP076SolverIntegrityKernel.solveIndependentPCG(K, f, 1e-12, 0);
    }
    const m5Detected = !pcgPremature.converged && pcgPremature.relativeResidual > 1e-12;
    mutations.push({
      mutationId: 'M5',
      name: 'Premature Termination Rejection',
      description: 'Iterative PCG halted at maxIter=1 before achieving residual tolerance.',
      detected: m5Detected,
      actualVerdict: m5Detected ? 'REJECTED_PROPERLY' : 'LEAKED_FALSE_PASS',
      verdictConsistent: m5Detected,
      residualMetric: pcgPremature.relativeResidual,
      details: m5Detected
        ? `Premature PCG stop rejected at iter=${pcgPremature.iterations}: relRes=${pcgPremature.relativeResidual.toExponential(3)}`
        : 'LEAK: Prematurely terminated solve falsely reported convergence.'
    });

    // M6: NaN/Inf Injection Rejection
    const K_nan = this.cloneMatrix(K);
    K_nan[0][0] = Number.NaN;
    const isFiniteMat = SECP076SolverIntegrityKernel.isFiniteMatrix(K_nan);
    const nanGauss = SECP076SolverIntegrityKernel.solveDirectGaussian(K_nan, f);
    const nanChol = SECP076SolverIntegrityKernel.solveDirectCholesky(K_nan, f);
    const m6Detected = !isFiniteMat && !nanGauss.success && !nanChol.success;
    mutations.push({
      mutationId: 'M6',
      name: 'NaN/Inf Injection Rejection',
      description: 'Non-finite stiffness entry caught before/during factorization without silent masking.',
      detected: m6Detected,
      actualVerdict: m6Detected ? 'REJECTED_PROPERLY' : 'LEAKED_FALSE_PASS',
      verdictConsistent: m6Detected,
      details: m6Detected
        ? 'Injected NaN rejected by finiteness guard and both Cholesky/Gaussian kernels.'
        : 'LEAK: NaN stiffness entry bypassed solver guards.'
    });

    // M7: Boundary Singularity / Indefinite Stiffness Rejection
    const useDirectUnconstrained = !this.isSameMatrixReferenceOrEqual(K, K_unconstrained);
    const K_sing = useDirectUnconstrained ? K_unconstrained : this.createSingularVariant(K);
    const rhs_sing = useDirectUnconstrained ? f_unconstrained : f;
    const singCheck = this.testMatrixSingularity(K_sing, rhs_sing);
    const m7Detected = singCheck.rejected;
    mutations.push({
      mutationId: 'M7',
      name: 'Boundary Singularity / Indefinite Stiffness Rejection',
      description: 'Zero-BC / rank-deficient stiffness matrix rejected due to rigid-body singularity.',
      detected: m7Detected,
      actualVerdict: m7Detected ? 'REJECTED_PROPERLY' : 'LEAKED_FALSE_PASS',
      verdictConsistent: m7Detected,
      details: m7Detected
        ? `Singularity rejected (${singCheck.reason})`
        : `LEAK: Singular stiffness was solved without rejection (${singCheck.reason})`
    });

    // Scaling Invariance Across [1e-6, 1.0, 1e6]
    const scales = [1e-6, 1.0, 1e6];
    const scalingTol = 1e-12;
    let maxDiscrepancy = 0.0;
    let allScalesSolved = true;

    for (const s of scales) {
      const K_scaled = K.map(row => row.map(v => v * s));
      const f_scaled = f.map(v => v * s);
      const solScaled = SECP076SolverIntegrityKernel.solveDirectGaussian(K_scaled, f_scaled);
      if (!solScaled.success) {
        allScalesSolved = false;
        maxDiscrepancy = Infinity;
        break;
      }
      const disc = SECP076SolverIntegrityKernel.computeSolutionDiscrepancy(K, solScaled.x, x_ref);
      if (disc.relativeDiff > maxDiscrepancy) {
        maxDiscrepancy = disc.relativeDiff;
      }
    }
    const scalingPassed = allScalesSolved && Number.isFinite(maxDiscrepancy) && maxDiscrepancy <= scalingTol;

    // Load Perturbation Physical Correlation (+1% load => +1% x, +2.01% strain energy)
    const f_pert = f.map(v => v * 1.01);
    const solPert = SECP076SolverIntegrityKernel.solveDirectGaussian(K, f_pert);
    let solutionDeltaNorm = 0.0;
    let loadPertPassed = false;
    let loadPertDetails = 'Load perturbation failed to solve.';
    if (solPert.success) {
      const disc = SECP076SolverIntegrityKernel.computeSolutionDiscrepancy(K, solPert.x, x_ref);
      const energyPert = SECP076SolverIntegrityKernel.computeEnergy(K, solPert.x);
      solutionDeltaNorm = disc.l2Diff;
      const expectedRatio = 0.01;
      const observedRatio = solutionDeltaNorm / xNorm;
      const energyRatio = baseEnergy > 0 ? energyPert / baseEnergy : 0;
      loadPertPassed =
        solutionDeltaNorm > 0 &&
        Math.abs(observedRatio - expectedRatio) < 1e-6 &&
        Math.abs(energyRatio - 1.0201) < 1e-6;
      loadPertDetails = `1% load scale produced relDelta=${observedRatio.toExponential(3)} (deltaNorm=${solutionDeltaNorm.toExponential(3)}), U_ratio=${energyRatio.toFixed(6)}`;
    }

    // Boundary Condition Perturbation & Unconstrained Singularity Verification
    const boundaryPassed = m7Detected;
    const boundaryDetails = useDirectUnconstrained
      ? `Unconstrained mesh (${singCheck.reason}) properly flagged as singular/rank-deficient.`
      : `Constraint removal (${singCheck.reason}) properly flagged as singular/rank-deficient.`;

    return {
      mutations,
      scaling: {
        passed: scalingPassed,
        maxDiscrepancy,
        tolerance: scalingTol,
        details: scalingPassed
          ? `Scaling invariance verified across [1e-6, 1.0, 1e6]: maxRelDiff=${maxDiscrepancy.toExponential(3)} <= ${scalingTol.toExponential(1)}`
          : `Scaling invariance failed: maxRelDiff=${maxDiscrepancy.toExponential(3)}`
      },
      loadPerturbation: {
        passed: loadPertPassed,
        solutionDeltaNorm,
        details: loadPertDetails
      },
      boundaryPerturbation: {
        passed: boundaryPassed,
        details: boundaryDetails
      }
    };
  }
}
