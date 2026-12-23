/**
 * PATCH-SECP-229 — Kinematic DOF & Singularity Analysis Engine
 * 
 * Integrates with PATCH-216:
 *  - Kutzbach-Grübler Mobility Analysis: M = 6*(N - 1 - j) + sum(f_i)
 *  - Rank analysis & Singularity detection on System Jacobian J(q)
 *  - Singular Value Decomposition (SVD) spectrum evaluation
 *  - Diagnostic classification of mechanism mobility
 */

import {
  RigidBodyKinematicState,
  JointKinematicConstraint,
  SystemDOFSummary
} from './KinematicModelTypes';

export interface SingularityDiagnostic {
  isSingular: boolean;
  rankLossCount: number;
  conditionNumber: number;
  minimumSingularValue: number;
  diagnosticMessage: string;
}

export class KinematicDOFEngine {

  /**
   * Computes complete Mobility & DOF summary
   */
  public static analyzeSystemDOF(
    bodies: Map<string, RigidBodyKinematicState>,
    joints: JointKinematicConstraint[],
    driversCount: number,
    jacobianMatrix: number[][]
  ): SystemDOFSummary {
    const totalBodies = bodies.size;
    const groundCount = Array.from(bodies.values()).filter(b => b.isGroundGround || b.isFixedGround).length;
    const movableCount = totalBodies - groundCount;

    // Gross DOFs in 3D multi-body mechanics
    const grossDOF = 6 * movableCount;

    // Sum of constraints imposed by joints
    let totalConstraints = 0;
    joints.forEach(j => {
      totalConstraints += j.constraintEquationCount;
    });

    // Mobility equation M
    const netDOF = Math.max(0, grossDOF - totalConstraints);

    // Singularity check via Jacobian matrix analysis
    const singularity = this.checkSingularity(jacobianMatrix, grossDOF, totalConstraints);

    let mobilityState: 'FULLY_CONSTRAINED' | 'UNDER_CONSTRAINED' | 'OVER_CONSTRAINED' | 'FREE_MOTION' = 'FULLY_CONSTRAINED';
    if (netDOF === 0) {
      mobilityState = 'FULLY_CONSTRAINED';
    } else if (netDOF > 0) {
      mobilityState = driversCount >= netDOF ? 'FULLY_CONSTRAINED' : 'UNDER_CONSTRAINED';
    } else {
      mobilityState = 'OVER_CONSTRAINED';
    }

    return {
      numBodies: totalBodies,
      numGrounds: groundCount,
      numJoints: joints.length,
      numMotionLinks: 0,
      grossDegreesOfFreedom: grossDOF,
      numConstraintEquations: totalConstraints,
      netDegreesOfFreedom: netDOF,
      numDrivenDOFs: driversCount,
      numIndependentDOFs: netDOF,
      numRedundantConstraints: Math.max(0, totalConstraints - singularity.jacobianRank),
      mobilityState,
      jacobianRank: singularity.jacobianRank,
      jacobianConditionNumber: singularity.conditionNumber,
      isSingular: singularity.isSingular,
      singularValues: singularity.singularValues
    };
  }

  /**
   * Evaluates Jacobian matrix rank loss, real singular values (via Jacobi SVD on Gram matrix),
   * and exact spectral condition number.
   */
  private static checkSingularity(
    J: number[][],
    grossDOF: number,
    _totalConstraints: number
  ): {
    isSingular: boolean;
    jacobianRank: number;
    conditionNumber: number;
    singularValues: number[];
  } {
    if (!J || J.length === 0 || !J[0] || J[0].length === 0) {
      return {
        isSingular: false,
        jacobianRank: 0,
        conditionNumber: grossDOF === 0 ? 1.0 : Infinity,
        singularValues: []
      };
    }

    const rows = J.length;
    const cols = J[0].length;
    const expectedRank = Math.min(rows, cols);

    // Reject non-finite Jacobian entries fail-closed
    for (let r = 0; r < rows; r++) {
      if (!J[r] || J[r].length !== cols) {
        return { isSingular: true, jacobianRank: 0, conditionNumber: Infinity, singularValues: new Array(expectedRank).fill(0) };
      }
      for (let c = 0; c < cols; c++) {
        if (!Number.isFinite(J[r][c])) {
          return { isSingular: true, jacobianRank: 0, conditionNumber: Infinity, singularValues: new Array(expectedRank).fill(NaN) };
        }
      }
    }

    // Build smaller symmetric Gram matrix: G = J^T J (cols x cols) or J J^T (rows x rows)
    const useRows = rows <= cols;
    const n = useRows ? rows : cols;
    const G: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
    if (useRows) {
      for (let i = 0; i < rows; i++) {
        for (let j = i; j < rows; j++) {
          let sum = 0;
          for (let k = 0; k < cols; k++) sum += J[i][k] * J[j][k];
          G[i][j] = sum;
          G[j][i] = sum;
        }
      }
    } else {
      for (let i = 0; i < cols; i++) {
        for (let j = i; j < cols; j++) {
          let sum = 0;
          for (let k = 0; k < rows; k++) sum += J[k][i] * J[k][j];
          G[i][j] = sum;
          G[j][i] = sum;
        }
      }
    }

    // Cyclic Jacobi eigendecomposition of symmetric matrix G
    const maxSweeps = 100;
    const eps = 1e-14;
    for (let sweep = 0; sweep < maxSweeps; sweep++) {
      let maxOffDiag = 0;
      for (let p = 0; p < n; p++) {
        for (let q = p + 1; q < n; q++) {
          const apq = Math.abs(G[p][q]);
          if (apq > maxOffDiag) maxOffDiag = apq;
          if (apq <= eps) continue;

          const app = G[p][p];
          const aqq = G[q][q];
          const tau = (aqq - app) / (2 * G[p][q]);
          const t = tau >= 0
            ? 1 / (tau + Math.sqrt(1 + tau * tau))
            : -1 / (-tau + Math.sqrt(1 + tau * tau));
          const c = 1 / Math.sqrt(1 + t * t);
          const s = t * c;

          for (let k = 0; k < n; k++) {
            if (k === p || k === q) continue;
            const gkp = G[k][p];
            const gkq = G[k][q];
            G[k][p] = c * gkp - s * gkq;
            G[p][k] = G[k][p];
            G[k][q] = s * gkp + c * gkq;
            G[q][k] = G[k][q];
          }

          G[p][p] = app - t * G[p][q];
          G[q][q] = aqq + t * G[p][q];
          G[p][q] = 0;
          G[q][p] = 0;
        }
      }
      if (maxOffDiag <= eps) break;
    }

    const singularValues = Array.from({ length: n }, (_, i) => Math.sqrt(Math.max(0, G[i][i])))
      .sort((a, b) => b - a);

    const sigmaMax = singularValues[0] ?? 0;
    const rankTol = Math.max(1e-7, Math.max(rows, cols) * Number.EPSILON * sigmaMax);
    const rank = singularValues.filter(sv => sv > rankTol).length;
    const sigmaMin = singularValues[expectedRank - 1] ?? 0;
    const isSingular = rank < expectedRank || sigmaMin <= rankTol;
    const conditionNumber = sigmaMin > rankTol ? sigmaMax / sigmaMin : Infinity;

    return {
      isSingular,
      jacobianRank: rank,
      conditionNumber,
      singularValues
    };
  }

  private static computeMatrixRank(A: number[][]): number {
    const rows = A.length;
    const cols = A[0].length;
    let rank = 0;
    const mat = A.map(r => [...r]);

    for (let col = 0; col < cols && rank < rows; col++) {
      let pivot = rank;
      while (pivot < rows && Math.abs(mat[pivot][col]) < 1e-7) pivot++;
      if (pivot === rows) continue;

      const tmp = mat[rank];
      mat[rank] = mat[pivot];
      mat[pivot] = tmp;

      for (let r = rank + 1; r < rows; r++) {
        const factor = mat[r][col] / mat[rank][col];
        for (let c = col; c < cols; c++) {
          mat[r][c] -= factor * mat[rank][c];
        }
      }
      rank++;
    }
    return rank;
  }
}
