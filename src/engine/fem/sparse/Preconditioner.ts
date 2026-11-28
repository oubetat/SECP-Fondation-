import { SparseMatrix } from "./SparseMatrix";

export type PreconditionerType = 'NONE' | 'JACOBI' | 'INCOMPLETE_CHOLESKY' | 'INCOMPLETE_LU';

export interface IPreconditioner {
  readonly type: PreconditionerType;
  apply(r: Float64Array, out?: Float64Array): Float64Array;
}

export class IdentityPreconditioner implements IPreconditioner {
  public readonly type: PreconditionerType = 'NONE';

  public apply(r: Float64Array, out?: Float64Array): Float64Array {
    const res = out ?? new Float64Array(r.length);
    res.set(r);
    return res;
  }
}

export class JacobiPreconditioner implements IPreconditioner {
  public readonly type: PreconditionerType = 'JACOBI';
  private readonly invDiag: Float64Array;

  constructor(matrix: SparseMatrix) {
    const n = matrix.rows;
    this.invDiag = new Float64Array(n);
    const diag = matrix.diagonal();
    for (let i = 0; i < n; i++) {
      this.invDiag[i] = Math.abs(diag[i]) > 1e-15 ? 1.0 / diag[i] : 1.0;
    }
  }

  public apply(r: Float64Array, out?: Float64Array): Float64Array {
    const n = r.length;
    const res = out ?? new Float64Array(n);
    for (let i = 0; i < n; i++) {
      res[i] = this.invDiag[i] * r[i];
    }
    return res;
  }
}

export class IncompleteCholeskyPreconditioner implements IPreconditioner {
  public readonly type: PreconditionerType = 'INCOMPLETE_CHOLESKY';
  private readonly n: number;
  private readonly lRowPtr: Int32Array;
  private readonly lColIdx: Int32Array;
  private readonly lValues: Float64Array;
  private readonly lDiag: Float64Array;

  constructor(matrix: SparseMatrix) {
    const n = matrix.rows;
    this.n = n;
    const csr = matrix.storage.isCanonical ? matrix.storage : matrix.storage.canonicalize();

    // Extract lower-triangular pattern of A (strictly lower indices + diagonal separated into lDiag)
    const rowCols: number[][] = Array.from({ length: n }, () => []);
    const rowVals: number[][] = Array.from({ length: n }, () => []);
    const diag = new Float64Array(n);

    let lowerNnz = 0;
    for (let r = 0; r < n; r++) {
      const start = csr.rowPointers[r];
      const end = csr.rowPointers[r + 1];
      for (let p = start; p < end; p++) {
        const c = csr.columnIndices[p];
        const v = csr.values[p];
        if (c < r) {
          rowCols[r].push(c);
          rowVals[r].push(v);
          lowerNnz++;
        } else if (c === r) {
          diag[r] = v;
        }
      }
    }

    const lRowPtr = new Int32Array(n + 1);
    const lColIdx = new Int32Array(lowerNnz);
    const lValues = new Float64Array(lowerNnz);
    const lDiag = new Float64Array(n);

    // Map (r, c) -> flat index in L for fast lookup during IC(0)
    const rowMaps: Array<Map<number, number>> = Array.from({ length: n }, () => new Map<number, number>());

    let cursor = 0;
    for (let r = 0; r < n; r++) {
      lRowPtr[r] = cursor;
      const cols = rowCols[r];
      const vals = rowVals[r];
      for (let idx = 0; idx < cols.length; idx++) {
        const c = cols[idx];
        lColIdx[cursor] = c;
        lValues[cursor] = vals[idx];
        rowMaps[r].set(c, cursor);
        cursor++;
      }
    }
    lRowPtr[n] = cursor;

    // Zero-fill Incomplete Cholesky IC(0) factorization
    for (let r = 0; r < n; r++) {
      const rStart = lRowPtr[r];
      const rEnd = lRowPtr[r + 1];
      let diagSum = 0;

      for (let p = rStart; p < rEnd; p++) {
        const c = lColIdx[p];
        let sum = lValues[p];

        const cStart = lRowPtr[c];
        const cEnd = lRowPtr[c + 1];
        for (let q = cStart; q < cEnd; q++) {
          const k = lColIdx[q];
          const rPos = rowMaps[r].get(k);
          if (rPos !== undefined) {
            sum -= lValues[rPos] * lValues[q];
          }
        }

        const lrc = sum / lDiag[c];
        lValues[p] = lrc;
        diagSum += lrc * lrc;
      }

      const pivot = diag[r] - diagSum;
      if (pivot > 1e-14 && Number.isFinite(pivot)) {
        lDiag[r] = Math.sqrt(pivot);
      } else {
        // Safe diagonal safeguard to guarantee non-singular SPD preconditioner
        lDiag[r] = diag[r] > 1e-14 ? Math.sqrt(diag[r]) : 1.0;
      }
    }

    this.lRowPtr = lRowPtr;
    this.lColIdx = lColIdx;
    this.lValues = lValues;
    this.lDiag = lDiag;
  }

  public apply(r: Float64Array, out?: Float64Array): Float64Array {
    const n = this.n;
    const y = new Float64Array(n);

    // Forward substitution: L * y = r
    for (let i = 0; i < n; i++) {
      let sum = r[i];
      const start = this.lRowPtr[i];
      const end = this.lRowPtr[i + 1];
      for (let p = start; p < end; p++) {
        sum -= this.lValues[p] * y[this.lColIdx[p]];
      }
      y[i] = sum / this.lDiag[i];
    }

    // Backward substitution: L^T * z = y (accumulating transpose contributions backward)
    const z = out ?? new Float64Array(n);
    z.set(y);
    for (let i = n - 1; i >= 0; i--) {
      z[i] = z[i] / this.lDiag[i];
      const zi = z[i];
      const start = this.lRowPtr[i];
      const end = this.lRowPtr[i + 1];
      for (let p = start; p < end; p++) {
        z[this.lColIdx[p]] -= this.lValues[p] * zi;
      }
    }

    return z;
  }
}
