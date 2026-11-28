export type ParallelismBackend = 'CPU_SINGLE_THREAD' | 'WEBGPU' | 'WASM_SIMD';

export interface ParallelismVerdict {
  backend: ParallelismBackend;
  supported: boolean;
  implemented: boolean;
  active: boolean;
  verdict: 'PROVEN' | 'UNAVAILABLE';
  notes: string;
}

export class ParallelismBoundary {
  static getWorkers() { return []; }

  static inspectBackend(backend: ParallelismBackend): ParallelismVerdict {
    if (backend === 'CPU_SINGLE_THREAD') {
      return {
        backend,
        supported: true,
        implemented: true,
        active: true,
        verdict: 'PROVEN',
        notes: 'Deterministic single-threaded TypeScript Float64Array execution.'
      };
    }
    if (backend === 'WEBGPU') {
      return {
        backend,
        supported: false,
        implemented: false,
        active: false,
        verdict: 'UNAVAILABLE',
        notes: 'WebGPU sparse compute backend is not enabled in this runtime.'
      };
    }
    return {
      backend,
      supported: false,
      implemented: false,
      active: false,
      verdict: 'UNAVAILABLE',
      notes: 'WASM SIMD sparse compute backend is not enabled in this runtime.'
    };
  }
}
