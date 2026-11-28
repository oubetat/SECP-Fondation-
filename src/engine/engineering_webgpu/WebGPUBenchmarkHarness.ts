import {
  BenchmarkCaseResult,
  KernelCategory,
  WebGPUAdapterInfo,
  WebGPUCapabilityMatrix,
  WebGPUDeviceLimits,
} from './WebGPUComputeTypes';
import { BackendSelector } from './ComputeBackend';

export interface BenchmarkReport {
  backend: 'CPU' | 'WEBGPU' | 'UNAVAILABLE';
  workloadType:
    | 'GENERIC_WEBGPU_COMPUTE'
    | 'GENERIC_VECTOR_ADD'
    | 'FEM_STIFFNESS'
    | 'CFD_FLUX'
    | 'HPC_NUMERICAL';
  cpuTimeMs: number;
  gpuTimeMs?: number;
  kernelTimeMs?: number;
  uploadTimeMs?: number;
  readbackTimeMs?: number;
  speedup?: number;
  equivalenceCheckPassed: boolean;
  maxResidual: number;
  status: 'EXECUTED' | 'UNAVAILABLE' | 'FAILED';
  error?: string;
  timestamp: string;
}

export class WebGPUBenchmarkHarness {
  public static generateTestVector(length: number, seed: number = 1.0): Float32Array {
    const arr = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      arr[i] = Math.sin(i * 0.017 + seed) * seed + (i % 13) * 0.25;
    }
    return arr;
  }

  public static generateMatrix(rows: number, cols: number, seed: number = 1.0): Float32Array {
    const arr = new Float32Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        arr[r * cols + c] = Math.cos((r * cols + c) * 0.013 + seed) * 0.5 + 1.0;
      }
    }
    return arr;
  }

  public static async runBenchmarkCase(
    workloadName: string,
    kernelId: string,
    category: KernelCategory,
    inputs: Record<string, Float32Array>,
    dataSize: number,
    uniforms?: Record<string, number>
  ): Promise<BenchmarkCaseResult> {
    const cpuBackend = BackendSelector.getCPUBackend();
    const cpuResult = await cpuBackend.executeKernel({
      jobId: `bench-cpu-${kernelId.toLowerCase()}-${dataSize}`,
      kernelId,
      requestedBackend: 'CPU',
      inputs,
      uniforms,
      elementCount: dataSize,
      validateAgainstCPU: false,
    });

    const gpuResult = await BackendSelector.executeJob({
      jobId: `bench-gpu-${kernelId.toLowerCase()}-${dataSize}`,
      kernelId,
      requestedBackend: 'AUTO',
      inputs,
      uniforms,
      elementCount: dataSize,
      validateAgainstCPU: true,
      fallbackAllowed: true,
    });

    const cpuTotalMs = Number(cpuResult.timing.totalMs.toFixed(4));
    const gpuTotalMs = Number(gpuResult.timing.totalMs.toFixed(4));
    const gpuSpeedup =
      gpuTotalMs > 0 ? Number((cpuTotalMs / gpuTotalMs).toFixed(2)) : 1.0;
    const isActualGpu = gpuResult.actualBackend === 'WEBGPU';

    return {
      workloadName,
      category,
      dataSize,
      gpuResult,
      cpuResult,
      gpuSpeedup,
      transferOverheadPercent: Number(gpuResult.timing.transferOverheadPercent.toFixed(2)),
      numericallyEquivalent: gpuResult.verification.passedTolerance,
      maxAbsDiff: gpuResult.verification.maxAbsoluteError,
      timingBreakdown: {
        gpuUploadMs: Number(gpuResult.timing.uploadMs.toFixed(4)),
        gpuComputeOnlyMs: Number(gpuResult.timing.computeMs.toFixed(4)),
        gpuReadbackMs: Number(gpuResult.timing.readbackMs.toFixed(4)),
        gpuTotalMs,
        cpuTotalMs,
      },
      notes: isActualGpu
        ? 'Executed on hardware WebGPU adapter with full transfer latency accounting.'
        : 'WebGPU unavailable in runtime; executed honestly via CPU fallback provenance.',
    };
  }

  public static async runFullBenchmarkSuite(): Promise<BenchmarkCaseResult[]> {
    const cases: BenchmarkCaseResult[] = [];

    cases.push(
      await this.runBenchmarkCase(
        'Vector Add (10k)',
        'VECTOR_ADD',
        'VECTOR_MATH',
        {
          inputA: this.generateTestVector(10000, 1.0),
          inputB: this.generateTestVector(10000, 2.0),
        },
        10000
      )
    );

    cases.push(
      await this.runBenchmarkCase(
        'Vector Add (100k)',
        'VECTOR_ADD',
        'VECTOR_MATH',
        {
          inputA: this.generateTestVector(100000, 1.5),
          inputB: this.generateTestVector(100000, 2.5),
        },
        100000
      )
    );

    cases.push(
      await this.runBenchmarkCase(
        'Vector Scale (50k)',
        'VECTOR_SCALE',
        'VECTOR_MATH',
        {
          inputA: this.generateTestVector(50000, 3.0),
        },
        50000,
        { scaleFactor: 3.14159, count: 50000 }
      )
    );

    cases.push(
      await this.runBenchmarkCase(
        'Element-wise Mul (50k)',
        'ELEMENT_WISE_MUL',
        'ELEMENT_WISE',
        {
          inputA: this.generateTestVector(50000, 2.0),
          inputB: this.generateTestVector(50000, 4.0),
        },
        50000
      )
    );

    cases.push(
      await this.runBenchmarkCase(
        'Parallel Tree Reduction (64k)',
        'PARALLEL_REDUCTION',
        'PARALLEL_REDUCTION',
        {
          inputData: this.generateTestVector(65536, 0.5),
        },
        65536,
        { count: 65536 }
      )
    );

    cases.push(
      await this.runBenchmarkCase(
        'Dense MatMul (64x64)',
        'MATRIX_MUL',
        'MATRIX_MATH',
        {
          matrixA: this.generateMatrix(64, 64, 1.1),
          matrixB: this.generateMatrix(64, 64, 2.2),
        },
        64 * 64,
        { dimM: 64, dimK: 64, dimN: 64 }
      )
    );

    cases.push(
      await this.runBenchmarkCase(
        'Nonlinear Transform (25k)',
        'TRANSFORM_NONLINEAR',
        'TRANSFORMATION',
        {
          inputData: this.generateTestVector(25000, 7.7),
        },
        25000,
        { multiplier: 2.5, count: 25000 }
      )
    );

    return cases;
  }

  /**
   * Detects real WebGPU availability and capabilities.
   */
  public static async getWebGPUCapability(): Promise<WebGPUCapabilityMatrix | null> {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
      return null;
    }

    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return null;

      const device = await adapter.requestDevice();
      if (!device) return null;

      const rawInfo = (adapter as unknown as { info?: Partial<WebGPUAdapterInfo> }).info;
      const adapterInfo: WebGPUAdapterInfo = {
        vendor: rawInfo?.vendor || 'Unknown GPU Vendor',
        architecture: rawInfo?.architecture || 'Unknown Architecture',
        device: rawInfo?.device || 'WebGPU Adapter',
        description: rawInfo?.description || 'WebGPU Hardware Adapter',
        isSoftwareRenderer: rawInfo?.isSoftwareRenderer,
      };

      const limits: WebGPUDeviceLimits = {
        maxBufferSize: device.limits.maxBufferSize,
        maxStorageBufferBindingSize: device.limits.maxStorageBufferBindingSize,
        maxUniformBufferBindingSize: device.limits.maxUniformBufferBindingSize,
        maxComputeWorkgroupStorageSize: device.limits.maxComputeWorkgroupStorageSize,
        maxComputeInvocationsPerWorkgroup: device.limits.maxComputeInvocationsPerWorkgroup,
        maxComputeWorkgroupSizeX: device.limits.maxComputeWorkgroupSizeX,
        maxComputeWorkgroupSizeY: device.limits.maxComputeWorkgroupSizeY,
        maxComputeWorkgroupSizeZ: device.limits.maxComputeWorkgroupSizeZ,
        maxComputeWorkgroupsPerDimension: device.limits.maxComputeWorkgroupsPerDimension,
      };

      const capability: WebGPUCapabilityMatrix = {
        isAvailable: true,
        adapterAvailable: true,
        deviceCreated: true,
        adapterInfo,
        features: Array.from(adapter.features),
        limits,
        supportedPrecisions: ['FP32'],
        runtimeEnvironment: 'BROWSER_WEBGPU',
        timestamp: new Date().toISOString(),
      };

      return capability;
    } catch {
      return null;
    }
  }

  /**
   * Runs a real benchmark. If WebGPU is unavailable, it reports UNAVAILABLE without fabricating results.
   */
  public static async runBenchmark(
    vectorSize: number = 100000,
    workload: BenchmarkReport['workloadType'] = 'GENERIC_VECTOR_ADD'
  ): Promise<BenchmarkReport> {
    const inputX = new Float32Array(vectorSize).fill(1.0).map((_, i) => Math.sin(i));
    const inputY = new Float32Array(vectorSize).fill(2.0).map((_, i) => Math.cos(i));

    const cpuStart = performance.now();
    const cpuOutput = new Float32Array(vectorSize);
    for (let i = 0; i < vectorSize; i++) {
      cpuOutput[i] = inputX[i] + inputY[i];
    }
    const cpuEnd = performance.now();
    const cpuTime = cpuEnd - cpuStart;

    if (typeof navigator === 'undefined' || !('gpu' in navigator) || !navigator.gpu) {
      return {
        backend: 'UNAVAILABLE',
        workloadType: workload,
        cpuTimeMs: cpuTime,
        equivalenceCheckPassed: false,
        maxResidual: 0,
        status: 'UNAVAILABLE',
        error: 'WebGPU not available in this environment',
        timestamp: new Date().toISOString(),
      };
    }

    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) throw new Error('WebGPU Adapter not found');

      const device = await adapter.requestDevice();
      if (!device) throw new Error('WebGPU Device creation failed');

      const tSetupStart = performance.now();
      const size = vectorSize * 4;
      const bufferX = device.createBuffer({ size, usage: 0x0080 | 0x0008 });
      const bufferY = device.createBuffer({ size, usage: 0x0080 | 0x0008 });
      const bufferOut = device.createBuffer({ size, usage: 0x0080 | 0x0004 });

      const tUploadStart = performance.now();
      device.queue.writeBuffer(bufferX, 0, inputX);
      device.queue.writeBuffer(bufferY, 0, inputY);
      const tUploadEnd = performance.now();

      const shaderCode = `
        @group(0) @binding(0) var<storage, read> x: array<f32>;
        @group(0) @binding(1) var<storage, read> y: array<f32>;
        @group(0) @binding(2) var<storage, read_write> out: array<f32>;
        @compute @workgroup_size(64)
        fn main(@builtin(global_invocation_id) global_id: vec3<u32>) {
          if (global_id.x < arrayLength(&out)) {
            out[global_id.x] = x[global_id.x] + y[global_id.x];
          }
        }
      `;

      const shaderModule = device.createShaderModule({ code: shaderCode });
      const pipeline = await device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module: shaderModule, entryPoint: 'main' },
      });

      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufferX } },
          { binding: 1, resource: { buffer: bufferY } },
          { binding: 2, resource: { buffer: bufferOut } },
        ],
      });

      const tComputeStart = performance.now();
      const commandEncoder = device.createCommandEncoder();
      const passEncoder = commandEncoder.beginComputePass();
      passEncoder.setPipeline(pipeline);
      passEncoder.setBindGroup(0, bindGroup);
      passEncoder.dispatchWorkgroups(Math.ceil(vectorSize / 64));
      passEncoder.end();

      const readBuffer = device.createBuffer({ size, usage: 0x0008 | 0x0001 });
      commandEncoder.copyBufferToBuffer(bufferOut, 0, readBuffer, 0, size);

      device.queue.submit([commandEncoder.finish()]);
      const tComputeEnd = performance.now();

      const tReadbackStart = performance.now();
      await readBuffer.mapAsync(1);
      const gpuOutput = new Float32Array(readBuffer.getMappedRange());
      const tReadbackEnd = performance.now();

      const gpuTotalEnd = performance.now();
      const gpuTime = gpuTotalEnd - tSetupStart;

      let maxResidual = 0;
      for (let i = 0; i < vectorSize; i++) {
        const diff = Math.abs(gpuOutput[i] - cpuOutput[i]);
        if (diff > maxResidual) maxResidual = diff;
      }

      const equivalenceCheckPassed = maxResidual < 1e-6;
      readBuffer.unmap();

      return {
        backend: 'WEBGPU',
        workloadType: workload,
        cpuTimeMs: cpuTime,
        gpuTimeMs: gpuTime,
        uploadTimeMs: tUploadEnd - tUploadStart,
        kernelTimeMs: tComputeEnd - tComputeStart,
        readbackTimeMs: tReadbackEnd - tReadbackStart,
        speedup: gpuTime > 0 ? cpuTime / gpuTime : 0,
        equivalenceCheckPassed,
        maxResidual,
        status: 'EXECUTED',
        timestamp: new Date().toISOString(),
      };
    } catch (e: unknown) {
      return {
        backend: 'WEBGPU',
        workloadType: workload,
        cpuTimeMs: cpuTime,
        equivalenceCheckPassed: false,
        maxResidual: 0,
        status: 'FAILED',
        error: e instanceof Error ? e.message : String(e),
        timestamp: new Date().toISOString(),
      };
    }
  }
}
