/**
 * SECP CAD Kernel — Production 3D GCS Spatial Jacobian & Numerical Engine
 * Phase 15 (PATCH-173)
 *
 * Implements high-precision central difference Jacobians,
 * exact cyclic Jacobi SVD conditioning analysis on symmetric Gram matrices,
 * and regularized normal equations.
 */

import { SpatialConstraintSystem } from './SpatialConstraintSystem';
import { Production3DConstraint } from './Production3DGCSTypes';
import { SpatialConstraintEvaluator } from './SpatialConstraintEvaluator';

export interface JacobianAnalysis {
  readonly matrix: number[][]; // m x n
  readonly conditionNumber: number;
  readonly rank: number;
  readonly isIllConditioned: boolean;
  readonly isSingular: boolean;
  readonly minSingularValue: number;
  readonly maxSingularValue: number;
}

export class SpatialJacobianEngine {
  public static compute(
    system: SpatialConstraintSystem,
    constraints: readonly Production3DConstraint[],
    eps: number = 1e-7
  ): JacobianAnalysis {
    const x0 = system.getVector();
    const eval0 = SpatialConstraintEvaluator.evaluate(system, constraints);
    const m = eval0.residualVector.length;
    const n = x0.length;

    const J: number[][] = Array.from({ length: m }, () => new Array(n).fill(0));

    if (m === 0 || n === 0) {
      return {
        matrix: J,
        conditionNumber: 1.0,
        rank: 0,
        isIllConditioned: false,
        isSingular: false,
        minSingularValue: 0,
        maxSingularValue: 0
      };
    }

    const xWork = [...x0];

    try {
      for (let j = 0; j < n; j++) {
        xWork[j] = x0[j] + eps;
        system.updateFromVector(xWork);
        const evalPlus = SpatialConstraintEvaluator.evaluate(system, constraints);

        xWork[j] = x0[j] - eps;
        system.updateFromVector(xWork);
        const evalMinus = SpatialConstraintEvaluator.evaluate(system, constraints);

        xWork[j] = x0[j];

        for (let i = 0; i < m; i++) {
          const diff = (evalPlus.residualVector[i] - evalMinus.residualVector[i]) / (2 * eps);
          if (!Number.isFinite(diff)) {
            throw new Error(`[GCS_NON_FINITE_JACOBIAN] Non-finite derivative at (${i}, ${j})`);
          }
          J[i][j] = diff;
        }
      }
    } finally {
      system.updateFromVector(x0);
    }

    const conditioning = this.analyzeConditioning(J);

    return {
      matrix: J,
      ...conditioning
    };
  }

  public static analyzeConditioning(J: number[][], rankTol: number = 1e-7): {
    rank: number;
    conditionNumber: number;
    isIllConditioned: boolean;
    isSingular: boolean;
    minSingularValue: number;
    maxSingularValue: number;
  } {
    const m = J.length;
    if (m === 0) {
      return { rank: 0, conditionNumber: 1, isIllConditioned: false, isSingular: false, minSingularValue: 0, maxSingularValue: 0 };
    }
    const n = J[0].length;
    if (n === 0) {
      return { rank: 0, conditionNumber: 1, isIllConditioned: false, isSingular: false, minSingularValue: 0, maxSingularValue: 0 };
    }

    for (let i = 0; i < m; i++) {
      for (let j = 0; j < n; j++) {
        if (!Number.isFinite(J[i][j])) {
          throw new Error(`[GCS_NON_FINITE_JACOBIAN] Non-finite entry at (${i}, ${j})`);
        }
      }
    }

    const useJJt = m < n;
    const dim = useJJt ? m : n;
    const G: number[][] = Array.from({ length: dim }, () => new Array(dim).fill(0));

    if (useJJt) {
      for (let i = 0; i < m; i++) {
        for (let k = i; k < m; k++) {
          let sum = 0;
          for (let col = 0; col < n; col++) {
            sum += J[i][col] * J[k][col];
          }
          G[i][k] = sum;
          G[k][i] = sum;
        }
      }
    } else {
      for (let i = 0; i < n; i++) {
        for (let k = i; k < n; k++) {
          let sum = 0;
          for (let row = 0; row < m; row++) {
            sum += J[row][i] * J[row][k];
          }
          G[i][k] = sum;
          G[k][i] = sum;
        }
      }
    }

    const eigenvalues = this.jacobiSymmetricEigenvalues(G);
    const singularValues = eigenvalues
      .map(ev => (ev > 1e-24 ? Math.sqrt(ev) : 0))
      .sort((a, b) => b - a);

    const maxSingularValue = singularValues[0] ?? 0;
    const minSingularValue = singularValues[singularValues.length - 1] ?? 0;

    const effTol = Math.max(rankTol, maxSingularValue * 1e-10);
    let rank = 0;
    for (const s of singularValues) {
      if (s > effTol) rank++;
    }

    const isSingular = rank < Math.min(m, n) || minSingularValue <= 1e-9;
    const conditionNumber = minSingularValue > 1e-12 ? maxSingularValue / minSingularValue : Infinity;
    const isIllConditioned = !Number.isFinite(conditionNumber) || conditionNumber > 1e6;

    return {
      rank,
      conditionNumber,
      isIllConditioned,
      isSingular,
      minSingularValue,
      maxSingularValue
    };
  }

  private static jacobiSymmetricEigenvalues(A: number[][]): number[] {
    const n = A.length;
    if (n === 0) return [];
    if (n === 1) return [A[0][0]];

    const M = A.map(row => [...row]);
    const maxSweeps = 40;

    for (let sweep = 0; sweep < maxSweeps; sweep++) {
      let offDiagMax = 0;
      for (let p = 0; p < n - 1; p++) {
        for (let q = p + 1; q < n; q++) {
          const val = Math.abs(M[p][q]);
          if (val > offDiagMax) offDiagMax = val;
        }
      }
      if (offDiagMax < 1e-15) break;

      for (let p = 0; p < n - 1; p++) {
        for (let q = p + 1; q < n; q++) {
          const g = M[p][q];
          if (Math.abs(g) < 1e-16) continue;

          const app = M[p][p];
          const aqq = M[q][q];
          const tau = (aqq - app) / (2 * g);
          const t =
            tau >= 0
              ? 1 / (tau + Math.sqrt(1 + tau * tau))
              : -1 / (-tau + Math.sqrt(1 + tau * tau));
          const c = 1 / Math.sqrt(1 + t * t);
          const s = t * c;

          M[p][p] = app - t * g;
          M[q][q] = aqq + t * g;
          M[p][q] = 0;
          M[q][p] = 0;

          for (let r = 0; r < n; r++) {
            if (r === p || r === q) continue;
            const mrp = M[r][p];
            const mrq = M[r][q];
            M[r][p] = c * mrp - s * mrq;
            M[p][r] = M[r][p];
            M[r][q] = s * mrp + c * mrq;
            M[q][r] = M[r][q];
          }
        }
      }
    }

    return Array.from({ length: n }, (_, i) => M[i][i]);
  }

  public static solveLevenbergMarquardtStep(
    J: number[][],
    r: number[],
    lambda: number = 1e-3
  ): number[] {
    const m = J.length;
    const n = J[0].length;

    const A = Array.from({ length: n }, () => new Array(n).fill(0));
    const b = new Array(n).fill(0);

    for (let i = 0; i < n; i++) {
      for (let k = 0; k < n; k++) {
        let sum = 0;
        for (let p = 0; p < m; p++) {
          sum += J[p][i] * J[p][k];
        }
        A[i][k] = sum;
      }
      A[i][i] += lambda;
    }

    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let p = 0; p < m; p++) {
        sum += J[p][i] * r[p];
      }
      b[i] = -sum;
    }

    return this.solveLinearSystem(A, b);
  }

  public static solveLinearSystem(A: number[][], b: number[]): number[] {
    const n = A.length;
    const M: number[][] = A.map((row, i) => [...row, b[i]]);

    for (let i = 0; i < n; i++) {
      let maxRow = i;
      let maxVal = Math.abs(M[i][i]);
      for (let k = i + 1; k < n; k++) {
        if (Math.abs(M[k][i]) > maxVal) {
          maxVal = Math.abs(M[k][i]);
          maxRow = k;
        }
      }

      if (maxVal < 1e-14) {
        M[i][i] += 1e-6;
      } else if (maxRow !== i) {
        const temp = M[i];
        M[i] = M[maxRow];
        M[maxRow] = temp;
      }

      const pivot = M[i][i];
      for (let k = i + 1; k < n; k++) {
        const factor = M[k][i] / pivot;
        for (let j = i; j <= n; j++) {
          M[k][j] -= factor * M[i][j];
        }
      }
    }

    const x = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      let sum = M[i][n];
      for (let j = i + 1; j < n; j++) {
        sum -= M[i][j] * x[j];
      }
      const diag = Math.abs(M[i][i]) > 1e-14 ? M[i][i] : 1e-6;
      x[i] = sum / diag;
    }

    return x;
  }
}
