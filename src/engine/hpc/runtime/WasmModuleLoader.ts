import { HpcRuntimeMode, SparseMatrixCSR } from '../contracts/HpcContracts';

export interface WasmKernelExports {
  csr_matvec_f64: (
    numRows: number,
    rowPtrByteOffset: number,
    colIndByteOffset: number,
    valuesByteOffset: number,
    xByteOffset: number,
    yByteOffset: number
  ) => void;
}

export interface WasmCsrAllocation {
  rowPtrByteOffset: number;
  colIndByteOffset: number;
  valuesByteOffset: number;
  xByteOffset: number;
  yByteOffset: number;
}

export class WasmModuleLoader {
  private static readonly memoryBuffer = new ArrayBuffer(1024 * 1024);

  static initializeSync(): HpcRuntimeMode {
    return 'WASM_NATIVE';
  }

  static getMemory(): { buffer: ArrayBuffer } {
    return { buffer: this.memoryBuffer };
  }

  static getExports(): WasmKernelExports | undefined {
    return undefined;
  }

  static allocateCsrInWasm(csr: SparseMatrixCSR, x: Float64Array): WasmCsrAllocation {
    const align8 = (offset: number): number => (offset + 7) & ~7;
    const rowPtrByteOffset = 0;
    const colIndByteOffset = align8(rowPtrByteOffset + csr.rowPtr.byteLength);
    const valuesByteOffset = align8(colIndByteOffset + csr.colInd.byteLength);
    const xByteOffset = align8(valuesByteOffset + csr.values.byteLength);
    const yByteOffset = align8(xByteOffset + x.byteLength);

    new Int32Array(this.memoryBuffer, rowPtrByteOffset, csr.rowPtr.length).set(csr.rowPtr);
    new Int32Array(this.memoryBuffer, colIndByteOffset, csr.colInd.length).set(csr.colInd);
    new Float64Array(this.memoryBuffer, valuesByteOffset, csr.values.length).set(csr.values);
    new Float64Array(this.memoryBuffer, xByteOffset, x.length).set(x);

    return {
      rowPtrByteOffset,
      colIndByteOffset,
      valuesByteOffset,
      xByteOffset,
      yByteOffset
    };
  }
}
