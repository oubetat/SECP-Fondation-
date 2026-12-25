/**
 * IC(0)-Preconditioned Conjugate Gradient solver for the pressure-correction Poisson system.
 * Fail-closed: rejects non-finite inputs, invalid/indefinite SPD matrices, breakdown,
 * and iteration cap exhaustion instead of reporting silent convergence.
 */

export type PoissonFailureReason =
  | 'NONE'
  | 'MAX_ITERATIONS_REACHED'
  | 'NON_FINITE_RESIDUAL'
  | 'INVALID_SPD_MATRIX'
  | 'BREAKDOWN';

export interface PressurePoissonSolveResult {
  converged: boolean;
  iterations: number;
  rhsNormL2: number;
  residualNormL2: number;
  relativeResidual: number;
  failureReason: PoissonFailureReason;
}

export interface PressurePoissonScratch {
  icCol: Int32Array;
  icVal: Float64Array;
  icDiag: Float64Array;
  icMap: Int32Array;
  r: Float64Array;
  z: Float64Array;
  p: Float64Array;
  ap: Float64Array;
}

export interface PressurePoissonMatrixInput {
  numCells: number;
  cellDiag: Float64Array | ArrayLike<number>;
  faceOffDiag: Float64Array | ArrayLike<number>;
  rhs: Float64Array | ArrayLike<number>;
  cellNbStart: Int32Array;
  cellNbIdx: Int32Array;
  cellNbFace: Int32Array;
  cellLowerStart: Int32Array;
  hasOutlet: boolean;
  relTol: number;
  maxIterations: number;
  solutionOut: number[] | Float64Array;
  scratch?: PressurePoissonScratch;
}

export function solvePressurePoissonIc0Pcg(input: PressurePoissonMatrixInput): PressurePoissonSolveResult {
  const {
    numCells,
    cellDiag,
    faceOffDiag,
    rhs,
    cellNbStart,
    cellNbIdx,
    cellNbFace,
    cellLowerStart,
    hasOutlet,
    relTol,
    maxIterations,
    solutionOut
  } = input;

  if (!Number.isInteger(numCells) || numCells <= 0) {
    return {
      converged: false,
      iterations: 0,
      rhsNormL2: NaN,
      residualNormL2: NaN,
      relativeResidual: Infinity,
      failureReason: 'INVALID_SPD_MATRIX'
    };
  }
  if (!Number.isFinite(relTol) || relTol <= 0 || !Number.isFinite(maxIterations) || maxIterations < 0) {
    return {
      converged: false,
      iterations: 0,
      rhsNormL2: NaN,
      residualNormL2: NaN,
      relativeResidual: Infinity,
      failureReason: 'INVALID_SPD_MATRIX'
    };
  }

  for (let c = 0; c < numCells; c++) {
    solutionOut[c] = 0.0;
    const rhsC = rhs[c];
    if (!Number.isFinite(rhsC)) {
      return {
        converged: false,
        iterations: 0,
        rhsNormL2: NaN,
        residualNormL2: NaN,
        relativeResidual: Infinity,
        failureReason: 'NON_FINITE_RESIDUAL'
      };
    }
    const diagC = cellDiag[c];
    if (!Number.isFinite(diagC) || diagC <= 0) {
      return {
        converged: false,
        iterations: 0,
        rhsNormL2: NaN,
        residualNormL2: NaN,
        relativeResidual: Infinity,
        failureReason: 'INVALID_SPD_MATRIX'
      };
    }

    const start = cellNbStart[c];
    const end = cellNbStart[c + 1];
    let sumOffDiag = 0.0;
    for (let k = start; k < end; k++) {
      const aN = faceOffDiag[cellNbFace[k]];
      if (!Number.isFinite(aN) || aN < 0) {
        return {
          converged: false,
          iterations: 0,
          rhsNormL2: NaN,
          residualNormL2: NaN,
          relativeResidual: Infinity,
          failureReason: 'INVALID_SPD_MATRIX'
        };
      }
      sumOffDiag += aN;
    }
    if (sumOffDiag > diagC * (1.0 + 1e-9) + 1e-18) {
      return {
        converged: false,
        iterations: 0,
        rhsNormL2: NaN,
        residualNormL2: NaN,
        relativeResidual: Infinity,
        failureReason: 'INVALID_SPD_MATRIX'
      };
    }
  }

  const totalLower = cellLowerStart[numCells];
  const scratch = input.scratch;
  const icCol = scratch?.icCol ?? new Int32Array(totalLower);
  const icVal = scratch?.icVal ?? new Float64Array(totalLower);
  const icDiag = scratch?.icDiag ?? new Float64Array(numCells);
  const icMap = scratch?.icMap ?? new Int32Array(numCells).fill(-1);
  const pcgR = scratch?.r ?? new Float64Array(numCells);
  const pcgZ = scratch?.z ?? new Float64Array(numCells);
  const pcgP = scratch?.p ?? new Float64Array(numCells);
  const pcgAp = scratch?.ap ?? new Float64Array(numCells);

  let bpNormSq = 0.0;
  for (let c = 0; c < numCells; c++) {
    const r0 = rhs[c];
    pcgR[c] = r0;
    bpNormSq += r0 * r0;
  }
  const bpNorm = Math.sqrt(bpNormSq);
  if (!Number.isFinite(bpNorm)) {
    return {
      converged: false,
      iterations: 0,
      rhsNormL2: bpNorm,
      residualNormL2: bpNorm,
      relativeResidual: Infinity,
      failureReason: 'NON_FINITE_RESIDUAL'
    };
  }

  if (bpNorm === 0.0) {
    return {
      converged: true,
      iterations: 0,
      rhsNormL2: 0.0,
      residualNormL2: 0.0,
      relativeResidual: 0.0,
      failureReason: 'NONE'
    };
  }

  const invBpNorm = 1.0 / bpNorm;
  if (!Number.isFinite(invBpNorm)) {
    // Subnormal IEEE-754 underflow below ~1e-308: treat as numerically zero RHS.
    return {
      converged: true,
      iterations: 0,
      rhsNormL2: bpNorm,
      residualNormL2: bpNorm,
      relativeResidual: 0.0,
      failureReason: 'NONE'
    };
  }

  // Unit-norm RHS scaling: solve A * y = rhs / ||rhs||_2, then x = ||rhs||_2 * y.
  // Eliminates spurious underflow of r^T z and p^T A p for small non-zero RHS
  // (e.g. machine-precision continuity residuals) while preserving condition number,
  // SPD properties, and relative residual ||r_k||_2 / ||b||_2 identically.
  for (let c = 0; c < numCells; c++) {
    pcgR[c] = rhs[c] * invBpNorm;
  }

  const maxItersInt = Math.floor(maxIterations);
  if (maxItersInt <= 0) {
    return {
      converged: false,
      iterations: 0,
      rhsNormL2: bpNorm,
      residualNormL2: bpNorm,
      relativeResidual: 1.0,
      failureReason: 'MAX_ITERATIONS_REACHED'
    };
  }

  // Compute IC(0) factor L such that A_p ~ L * L^T
  icMap.fill(-1);
  for (let c = 0; c < numCells; c++) {
    let diag = cellDiag[c];
    const adjStart = cellNbStart[c];
    const adjEnd = cellNbStart[c + 1];
    let lPtr = cellLowerStart[c];
    for (let k = adjStart; k < adjEnd; k++) {
      const j = cellNbIdx[k];
      if (j >= c) break; // sorted ascending
      let s = -faceOffDiag[cellNbFace[k]];
      const jLStart = cellLowerStart[j];
      const jLEnd = cellLowerStart[j + 1];
      for (let m = jLStart; m < jLEnd; m++) icMap[icCol[m]] = m;
      const cLStart = cellLowerStart[c];
      for (let m = cLStart; m < lPtr; m++) {
        const mj = icMap[icCol[m]];
        if (mj !== -1) s -= icVal[m] * icVal[mj];
      }
      for (let m = jLStart; m < jLEnd; m++) icMap[icCol[m]] = -1;
      const dJ = icDiag[j];
      if (!Number.isFinite(dJ) || dJ <= 0) {
        return {
          converged: false,
          iterations: 0,
          rhsNormL2: bpNorm,
          residualNormL2: bpNorm,
          relativeResidual: 1.0,
          failureReason: 'INVALID_SPD_MATRIX'
        };
      }
      const lij = s / dJ;
      if (!Number.isFinite(lij)) {
        return {
          converged: false,
          iterations: 0,
          rhsNormL2: bpNorm,
          residualNormL2: bpNorm,
          relativeResidual: 1.0,
          failureReason: 'INVALID_SPD_MATRIX'
        };
      }
      icCol[lPtr] = j;
      icVal[lPtr] = lij;
      lPtr++;
      diag -= lij * lij;
    }
    const minSafeDiag = 1e-12 * Math.max(cellDiag[c], 1e-18);
    icDiag[c] = diag > minSafeDiag ? Math.sqrt(diag) : Math.sqrt(Math.max(cellDiag[c], 1e-18));
    if (!Number.isFinite(icDiag[c]) || icDiag[c] <= 0) {
      return {
        converged: false,
        iterations: 0,
        rhsNormL2: bpNorm,
        residualNormL2: bpNorm,
        relativeResidual: 1.0,
        failureReason: 'INVALID_SPD_MATRIX'
      };
    }
  }

  const applyIc0 = (vecRhs: Float64Array, out: Float64Array): void => {
    for (let c = 0; c < numCells; c++) {
      let s = vecRhs[c];
      const start = cellLowerStart[c];
      const end = cellLowerStart[c + 1];
      for (let k = start; k < end; k++) {
        s -= icVal[k] * out[icCol[k]];
      }
      out[c] = s / icDiag[c];
    }
    for (let c = numCells - 1; c >= 0; c--) {
      const zc = out[c] / icDiag[c];
      out[c] = zc;
      const start = cellLowerStart[c];
      const end = cellLowerStart[c + 1];
      for (let k = start; k < end; k++) {
        out[icCol[k]] -= icVal[k] * zc;
      }
    }
  };

  applyIc0(pcgR, pcgZ);
  if (!hasOutlet) {
    let avgZ = 0.0;
    for (let c = 0; c < numCells; c++) avgZ += pcgZ[c];
    avgZ /= numCells;
    for (let c = 0; c < numCells; c++) pcgZ[c] -= avgZ;
  }

  const epsSq = Number.EPSILON * Number.EPSILON;
  let rNormHat = 1.0;
  let zNormSq = 0.0;
  let rzOld = 0.0;
  for (let c = 0; c < numCells; c++) {
    const zc = pcgZ[c];
    pcgP[c] = zc;
    zNormSq += zc * zc;
    rzOld += pcgR[c] * zc;
  }
  const zNorm = Math.sqrt(zNormSq);
  if (!Number.isFinite(rzOld) || !Number.isFinite(zNorm)) {
    return {
      converged: false,
      iterations: 0,
      rhsNormL2: bpNorm,
      residualNormL2: NaN,
      relativeResidual: Infinity,
      failureReason: 'NON_FINITE_RESIDUAL'
    };
  }
  const rz0Scale = rNormHat * zNorm;
  if (rzOld < -1e-12 * rz0Scale) {
    return {
      converged: false,
      iterations: 0,
      rhsNormL2: bpNorm,
      residualNormL2: bpNorm,
      relativeResidual: 1.0,
      failureReason: 'INVALID_SPD_MATRIX'
    };
  }
  if (rzOld <= 0.0 || rzOld <= epsSq * rz0Scale) {
    return {
      converged: false,
      iterations: 0,
      rhsNormL2: bpNorm,
      residualNormL2: bpNorm,
      relativeResidual: 1.0,
      failureReason: 'BREAKDOWN'
    };
  }

  let pcgIters = 0;
  const unscaleSolution = (): void => {
    if (!hasOutlet) {
      let avgP = 0.0;
      for (let c = 0; c < numCells; c++) avgP += solutionOut[c];
      avgP /= numCells;
      for (let c = 0; c < numCells; c++) solutionOut[c] = (solutionOut[c] - avgP) * bpNorm;
    } else {
      for (let c = 0; c < numCells; c++) solutionOut[c] *= bpNorm;
    }
  };

  for (let pIter = 1; pIter <= maxItersInt; pIter++) {
    pcgIters = pIter;
    let pNormSq = 0.0;
    let apNormSq = 0.0;
    let pAp = 0.0;
    for (let c = 0; c < numCells; c++) {
      const pc = pcgP[c];
      let val = cellDiag[c] * pc;
      const start = cellNbStart[c];
      const end = cellNbStart[c + 1];
      for (let k = start; k < end; k++) {
        val -= faceOffDiag[cellNbFace[k]] * pcgP[cellNbIdx[k]];
      }
      pcgAp[c] = val;
      pNormSq += pc * pc;
      apNormSq += val * val;
      pAp += pc * val;
    }

    const pApScale = Math.sqrt(pNormSq * apNormSq);
    if (!Number.isFinite(pAp) || !Number.isFinite(pApScale)) {
      unscaleSolution();
      return {
        converged: false,
        iterations: pcgIters,
        rhsNormL2: bpNorm,
        residualNormL2: NaN,
        relativeResidual: Infinity,
        failureReason: 'NON_FINITE_RESIDUAL'
      };
    }
    if (pAp < -1e-12 * pApScale) {
      unscaleSolution();
      return {
        converged: false,
        iterations: pcgIters,
        rhsNormL2: bpNorm,
        residualNormL2: rNormHat * bpNorm,
        relativeResidual: rNormHat,
        failureReason: 'INVALID_SPD_MATRIX'
      };
    }
    if (pAp <= 0.0 || pAp <= epsSq * pApScale) {
      unscaleSolution();
      return {
        converged: false,
        iterations: pcgIters,
        rhsNormL2: bpNorm,
        residualNormL2: rNormHat * bpNorm,
        relativeResidual: rNormHat,
        failureReason: 'BREAKDOWN'
      };
    }

    const alphaC = rzOld / pAp;
    if (!Number.isFinite(alphaC)) {
      unscaleSolution();
      return {
        converged: false,
        iterations: pcgIters,
        rhsNormL2: bpNorm,
        residualNormL2: NaN,
        relativeResidual: Infinity,
        failureReason: 'NON_FINITE_RESIDUAL'
      };
    }

    let rNormSq = 0.0;
    for (let c = 0; c < numCells; c++) {
      solutionOut[c] += alphaC * pcgP[c];
      pcgR[c] -= alphaC * pcgAp[c];
      rNormSq += pcgR[c] * pcgR[c];
    }
    rNormHat = Math.sqrt(rNormSq);
    if (!Number.isFinite(rNormHat)) {
      unscaleSolution();
      return {
        converged: false,
        iterations: pcgIters,
        rhsNormL2: bpNorm,
        residualNormL2: NaN,
        relativeResidual: Infinity,
        failureReason: 'NON_FINITE_RESIDUAL'
      };
    }

    // Check convergence BEFORE computing next preconditioner step / rzNew so a
    // converged iterate whose residual approaches machine zero never trips BREAKDOWN.
    if (rNormHat <= relTol) {
      unscaleSolution();
      return {
        converged: true,
        iterations: pcgIters,
        rhsNormL2: bpNorm,
        residualNormL2: rNormHat * bpNorm,
        relativeResidual: rNormHat,
        failureReason: 'NONE'
      };
    }

    applyIc0(pcgR, pcgZ);
    if (!hasOutlet) {
      let avgZ = 0.0;
      for (let c = 0; c < numCells; c++) avgZ += pcgZ[c];
      avgZ /= numCells;
      for (let c = 0; c < numCells; c++) pcgZ[c] -= avgZ;
    }

    let rzNew = 0.0;
    let zNewNormSq = 0.0;
    for (let c = 0; c < numCells; c++) {
      const zc = pcgZ[c];
      zNewNormSq += zc * zc;
      rzNew += pcgR[c] * zc;
    }
    const rzNewScale = rNormHat * Math.sqrt(zNewNormSq);
    if (!Number.isFinite(rzNew) || !Number.isFinite(rzNewScale)) {
      unscaleSolution();
      return {
        converged: false,
        iterations: pcgIters,
        rhsNormL2: bpNorm,
        residualNormL2: NaN,
        relativeResidual: Infinity,
        failureReason: 'NON_FINITE_RESIDUAL'
      };
    }
    if (rzNew < -1e-12 * rzNewScale) {
      unscaleSolution();
      return {
        converged: false,
        iterations: pcgIters,
        rhsNormL2: bpNorm,
        residualNormL2: rNormHat * bpNorm,
        relativeResidual: rNormHat,
        failureReason: 'INVALID_SPD_MATRIX'
      };
    }
    if (rzOld <= 0.0 || rzNew <= 0.0 || rzNew <= epsSq * rzNewScale) {
      unscaleSolution();
      return {
        converged: false,
        iterations: pcgIters,
        rhsNormL2: bpNorm,
        residualNormL2: rNormHat * bpNorm,
        relativeResidual: rNormHat,
        failureReason: 'BREAKDOWN'
      };
    }

    const betaC = rzNew / rzOld;
    for (let c = 0; c < numCells; c++) {
      pcgP[c] = pcgZ[c] + betaC * pcgP[c];
    }
    rzOld = rzNew;
  }

  unscaleSolution();
  return {
    converged: false,
    iterations: pcgIters,
    rhsNormL2: bpNorm,
    residualNormL2: rNormHat * bpNorm,
    relativeResidual: rNormHat,
    failureReason: 'MAX_ITERATIONS_REACHED'
  };
}
