import { CSRStorage } from './CSRStorage';

export class COOBuilder {
  readonly rows: number;
  readonly cols: number;
  private entries: Map<string, number> = new Map();

  constructor(rows: number, cols: number, _estimatedNNZ: number = 0) {
    this.rows = rows;
    this.cols = cols;
  }

  public reserve(_capacity: number): void {
    // Dynamic map backing reserves entries on demand
  }

  public add(row: number, col: number, val: number): void {
    if (row < 0 || row >= this.rows || col < 0 || col >= this.cols) return;
    const key = `${row},${col}`;
    const curr = this.entries.get(key) || 0;
    this.entries.set(key, curr + val);
  }

  public addBlock(rowIndices: number[], colIndices: number[], block: number[][] | Float64Array | number[]): void {
    const numCols = colIndices.length;
    const isFlat = block instanceof Float64Array || (Array.isArray(block) && block.length > 0 && typeof block[0] === 'number');

    for (let i = 0; i < rowIndices.length; i++) {
      const r = rowIndices[i];
      if (r < 0 || r >= this.rows) continue;

      if (isFlat) {
        const flatBlock = block as Float64Array | number[];
        for (let j = 0; j < numCols; j++) {
          const c = colIndices[j];
          if (c < 0 || c >= this.cols) continue;
          const val = flatBlock[i * numCols + j];
          if (val !== undefined && val !== 0) {
            this.add(r, c, val);
          }
        }
      } else {
        const rowBlock = (block as number[][])[i];
        if (!rowBlock) continue;
        for (let j = 0; j < numCols; j++) {
          const c = colIndices[j];
          if (c < 0 || c >= this.cols) continue;
          const val = rowBlock[j];
          if (val !== undefined && val !== 0) {
            this.add(r, c, val);
          }
        }
      }
    }
  }

  public toCSR(policy: 'RETAIN' | 'PRUNE' = 'RETAIN', tol: number = 0.0): CSRStorage {
    // Sort keys by row then col for canonical CSR
    const sortedKeys = Array.from(this.entries.keys())
      .map(k => {
        const [r, c] = k.split(',').map(Number);
        return { r, c, val: this.entries.get(k) ?? 0 };
      })
      .filter(item => {
        if (policy === 'PRUNE') {
          return Math.abs(item.val) > tol;
        }
        return true;
      })
      .sort((a, b) => a.r - b.r || a.c - b.c);

    const nnz = sortedKeys.length;
    const values = new Float64Array(nnz);
    const columnIndices = new Int32Array(nnz);
    const rowPointers = new Int32Array(this.rows + 1);

    let currentPtr = 0;
    let currentRow = 0;
    rowPointers[0] = 0;

    for (const item of sortedKeys) {
      while (currentRow < item.r) {
        currentRow++;
        rowPointers[currentRow] = currentPtr;
      }
      values[currentPtr] = item.val;
      columnIndices[currentPtr] = item.c;
      currentPtr++;
    }

    while (currentRow < this.rows) {
      currentRow++;
      rowPointers[currentRow] = currentPtr;
    }

    return new CSRStorage({
      rows: this.rows,
      cols: this.cols,
      nnz,
      values,
      columnIndices,
      rowPointers,
      isCanonical: true
    });
  }
}
