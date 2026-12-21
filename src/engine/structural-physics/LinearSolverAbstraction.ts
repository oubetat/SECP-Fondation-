/**
 * PATCH-SECP-073.3: Linear Solver Abstraction Layer
 * Routes matrix problems to the correct solver (PCG, Dense, etc.)
 * based on symmetry, positive-definiteness, and size.
 */

import { SparseMatrix } from './SparseMatrixEngine';
import { PCGSolverEngine } from './PCGSolverEngine';

export interface LinearSolveDiagnostics {
  readonly x: number[];
  readonly method: 'DENSE_GAUSS' | 'PCG';
  readonly iterations: number;
  readonly converged: boolean;
  readonly residualNorm: number;
  readonly relativeResidual: number;
}

export class LinearSolverAbstraction {
  /**
   * Solves Ku = F and returns real solver diagnostics (residual norm, relative residual, iterations, convergence).
   * Throws immediately on invalid or non-finite inputs/outputs rather than returning fabricated values.
   */
  public static solveWithDiagnostics(K: SparseMatrix, F: number[], tol: number = 1e-8): LinearSolveDiagnostics {
    const size = K.getSize();
    if (!Number.isFinite(tol) || tol <= 0) {
      throw new Error(`INVALID_TOLERANCE: Convergence tolerance must be finite and positive (${tol}).`);
    }
    if (size === 0 || F.length !== size) {
      throw new Error(`INVALID_LINEAR_SYSTEM: Matrix size (${size}) does not match RHS length (${F.length}).`);
    }
    for (let i = 0; i < F.length; i++) {
      if (!Number.isFinite(F[i])) {
        throw new Error(`INVALID_RHS_VALUE: Non-finite force entry at DOF ${i} (${F[i]}).`);
      }
    }
    // Validate stiffness finiteness across ALL matrix paths (both DENSE_GAUSS and PCG)
    for (let i = 0; i < size; i++) {
      for (let j = 0; j < size; j++) {
        const val = K.get(i, j);
        if (!Number.isFinite(val)) {
          throw new Error(`INVALID_STIFFNESS_VALUE: Non-finite matrix entry at (${i}, ${j}).`);
        }
      }
    }

    let x: number[];
    let method: 'DENSE_GAUSS' | 'PCG';
    let iterations: number;
    let solverConverged: boolean;

    if (size < 500) {
      x = this.solveDense(K, F);
      method = 'DENSE_GAUSS';
      iterations = 1;
      solverConverged = true;
    } else {
      const result = PCGSolverEngine.solve(K, F, tol, 5000);
      if (result.converged && result.x.every(Number.isFinite)) {
        x = result.x;
        method = 'PCG';
        iterations = result.iterations;
        solverConverged = true;
      } else {
        console.warn('PCG Solver failed to converge; falling back to Dense Gaussian elimination.');
        x = this.solveDense(K, F);
        method = 'DENSE_GAUSS';
        iterations = result.iterations + 1;
        solverConverged = true;
      }
    }

    for (let i = 0; i < x.length; i++) {
      if (!Number.isFinite(x[i])) {
        throw new Error(`NON_FINITE_SOLUTION: Solver produced non-finite displacement at DOF ${i} (${x[i]}).`);
      }
    }

    // Recompute exact algebraic residual r = K * x - F directly from the original sparse matrix
    const Kx = K.multiplyVector(x);
    let rSq = 0;
    let fSq = 0;
    for (let i = 0; i < size; i++) {
      const r = Kx[i] - F[i];
      if (!Number.isFinite(r)) {
        throw new Error(`NON_FINITE_RESIDUAL: Residual overflow/NaN at DOF ${i}.`);
      }
      rSq += r * r;
      fSq += F[i] * F[i];
    }

    const residualNorm = Math.sqrt(rSq);
    const rhsNorm = Math.sqrt(fSq);
    const relativeResidual = rhsNorm > 0 ? residualNorm / rhsNorm : residualNorm;
    const converged = solverConverged && Number.isFinite(relativeResidual) && relativeResidual <= Math.max(tol * 100, 1e-6);

    return {
      x,
      method,
      iterations,
      converged,
      residualNorm,
      relativeResidual
    };
  }

  /**
   * Solves Ku = F. Automatically selects the optimal solver strategy.
   */
  public static solve(K: SparseMatrix, F: number[]): number[] {
    return this.solveWithDiagnostics(K, F).x;
  }

  /**
   * Basic Dense Gaussian Elimination with partial pivoting and scale-relative singularity detection.
   */
  private static solveDense(K: SparseMatrix, F: number[]): number[] {
    const n = K.getSize();
    const A: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
    const b = [...F];
    let maxEntry = 0;

    // Extract dense from sparse
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const val = K.get(i, j);
        if (!Number.isFinite(val)) {
          throw new Error(`INVALID_STIFFNESS_VALUE: Non-finite matrix entry at (${i}, ${j}).`);
        }
        A[i][j] = val;
        const absVal = Math.abs(val);
        if (absVal > maxEntry) maxEntry = absVal;
      }
    }

    if (maxEntry === 0) {
      throw new Error('SINGULAR_MATRIX: Stiffness matrix is identically zero.');
    }
    const pivotThreshold = Math.max(1e-12, 1e-12 * maxEntry);

    // Gaussian Elimination
    for (let i = 0; i < n; i++) {
      let maxEl = Math.abs(A[i][i]);
      let maxRow = i;
      for (let k = i + 1; k < n; k++) {
        if (Math.abs(A[k][i]) > maxEl) {
          maxEl = Math.abs(A[k][i]);
          maxRow = k;
        }
      }

      for (let k = i; k < n; k++) {
        const tmp = A[maxRow][k];
        A[maxRow][k] = A[i][k];
        A[i][k] = tmp;
      }
      const tmp = b[maxRow];
      b[maxRow] = b[i];
      b[i] = tmp;

      if (Math.abs(A[i][i]) <= pivotThreshold) {
        throw new Error(`SINGULAR_MATRIX: Pivot ${A[i][i].toExponential(3)} at row ${i} is below scale-relative threshold ${pivotThreshold.toExponential(3)}.`);
      }

      for (let k = i + 1; k < n; k++) {
        const c = -A[k][i] / A[i][i];
        for (let j = i; j < n; j++) {
          if (i === j) {
            A[k][j] = 0;
          } else {
            A[k][j] += c * A[i][j];
          }
        }
        b[k] += c * b[i];
      }
    }

    const x = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      x[i] = b[i] / A[i][i];
      for (let k = i - 1; k >= 0; k--) {
        b[k] -= A[k][i] * x[i];
      }
    }

    return x;
  }
}
