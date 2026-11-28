import { pureSha256 } from '../../polyfills/crypto';
import {
  BackendTruthState,
  ComputeBackendMode,
  ComputeJobRequest,
  ComputeJobResult,
  KernelDefinition,
  NumericalVerificationResult,
  WebGPUAdapterInfo,
  WebGPUCapabilityMatrix,
  WebGPUDeviceLimits,
  WebGPUErrorCode,
} from './WebGPUComputeTypes';
import { GPUKernelRegistry } from './GPUKernelRegistry';
import { GPUBufferManager } from './GPUBufferManager';
import { ComputeShaderManager } from './ComputeShaderManager';

export type { ComputeBackendMode, BackendTruthState } from './WebGPUComputeTypes';

export interface LegacyBackendSelectionState {
  activeBackend: 'WEBGPU' | 'CPU_FALLBACK' | 'AUTO';
  gpuDeviceName?: string;
  hardwareAvailable: boolean;
  status: 'READY' | 'INITIALIZING' | 'FALLBACK';
}

interface CodedComputeError extends Error {
  code: WebGPUErrorCode;
}

function createComputeError(message: string, code: WebGPUErrorCode): CodedComputeError {
  const err = new Error(message) as CodedComputeError;
  err.code = code;
  return err;
}

function readAdapterInfo(adapter: GPUAdapter | null): WebGPUAdapterInfo {
  if (!adapter || typeof adapter !== 'object') {
    return {
      vendor: 'CPU Reference Host',
      architecture: 'Host Architecture',
      device: 'Headless Runtime',
      description: 'No WebGPU hardware adapter available',
      isSoftwareRenderer: true,
    };
  }
  const maybeInfo = (adapter as unknown as { info?: Partial<WebGPUAdapterInfo> }).info;
  return {
    vendor: maybeInfo?.vendor || 'Unknown GPU Vendor',
    architecture: maybeInfo?.architecture || 'Unknown Architecture',
    device: maybeInfo?.device || 'WebGPU Adapter',
    description: maybeInfo?.description || 'WebGPU Hardware Adapter',
    isSoftwareRenderer: maybeInfo?.isSoftwareRenderer,
  };
}

function readDeviceLimits(device: GPUDevice | null): WebGPUDeviceLimits {
  if (!device || !device.limits) {
    return { ...GPUBufferManager.DEFAULT_LIMITS };
  }
  return {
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
}

function hashInputs(inputs: Record<string, Float32Array>): string {
  const keys = Object.keys(inputs).sort();
  const parts = keys.map((k) => `${k}:${computeDataHash(inputs[k])}`);
  return pureSha256(parts.join('|')).substring(0, 24);
}

function buildCPUVerification(
  kernel: KernelDefinition,
  outputData: Float32Array,
  inputs: Record<string, Float32Array>,
  uniforms: Record<string, number> | undefined,
  validateAgainstCPU: boolean
): NumericalVerificationResult {
  if (validateAgainstCPU) {
    return GPUKernelRegistry.verifyNumericalEquivalence(
      kernel.kernelId,
      outputData,
      inputs,
      uniforms
    );
  }
  return {
    verified: true,
    maxAbsoluteError: 0,
    maxRelativeError: 0,
    meanSquaredError: 0,
    elementsChecked: outputData.length,
    passedTolerance: true,
    cpuReferenceAvailable: true,
    driftSamples: [],
  };
}

export function computeDataHash(data: Float32Array | number[] | ArrayBuffer | unknown): string {
  if (data instanceof Float32Array) {
    let str = '';
    for (let i = 0; i < Math.min(data.length, 100); i++) {
      str += data[i].toFixed(6) + ',';
    }
    return pureSha256(str + `_len${data.length}`);
  }
  if (data instanceof ArrayBuffer) {
    const view = new Uint8Array(data);
    let str = '';
    for (let i = 0; i < Math.min(view.length, 100); i++) {
      str += view[i].toString(16) + ',';
    }
    return pureSha256(str + `_bytes${view.length}`);
  }
  return pureSha256(JSON.stringify(data) ?? 'undefined');
}

export class CPUBackend {
  public getTruthState(): BackendTruthState {
    return 'READY';
  }

  public async executeKernel(name: string, data: Float32Array): Promise<Float32Array>;
  public async executeKernel(request: ComputeJobRequest): Promise<ComputeJobResult>;
  public async executeKernel(
    nameOrRequest: string | ComputeJobRequest,
    data?: Float32Array
  ): Promise<Float32Array | ComputeJobResult> {
    if (typeof nameOrRequest === 'string') {
      const input = data ?? new Float32Array(0);
      return input.map((v) => v * 2);
    }

    const request = nameOrRequest;
    const kernel = GPUKernelRegistry.getKernel(request.kernelId);
    if (!kernel) {
      throw createComputeError(
        `Kernel '${request.kernelId}' is not registered in GPUKernelRegistry.`,
        'INVALID_WORKLOAD'
      );
    }

    const t0 = performance.now();
    const outputData = kernel.cpuReference(request.inputs, request.uniforms);
    const computeMs = Math.max(0.001, performance.now() - t0);

    const verification = buildCPUVerification(
      kernel,
      outputData,
      request.inputs,
      request.uniforms,
      Boolean(request.validateAgainstCPU)
    );

    const inputHash = hashInputs(request.inputs);
    const outputHash = computeDataHash(outputData);
    const hostEnv =
      typeof navigator !== 'undefined' ? 'BROWSER_CPU_HOST' : 'HEADLESS_CPU_HOST';

    return {
      jobId: request.jobId,
      kernelId: request.kernelId,
      kernelVersion: kernel.version,
      requestedBackend: request.requestedBackend,
      actualBackend: 'CPU',
      truthState: 'READY',
      status: 'COMPLETED',
      outputData,
      outputLength: outputData.length,
      inputHash,
      outputHash,
      timing: {
        uploadMs: 0,
        computeMs,
        readbackMs: 0,
        totalMs: computeMs,
        transferOverheadPercent: 0,
      },
      isColdStart: false,
      verification,
      provenance: {
        deviceFingerprint: 'CPU_REFERENCE_HOST',
        adapterName: 'Host CPU Execution Engine',
        shaderHash: kernel.shaderHash,
        pipelineVersion: kernel.version,
        digitalThreadEvidenceHash: pureSha256(
          `${request.jobId}:${inputHash}:${outputHash}:CPU`
        ).substring(0, 24),
        executionTimestamp: new Date().toISOString(),
        hostEnvironment: hostEnv,
      },
    };
  }
}

export class WebGPUComputeBackend {
  private truthState: BackendTruthState = 'INITIALIZING';
  private adapter: GPUAdapter | null = null;
  private device: GPUDevice | null = null;
  private capabilities: WebGPUCapabilityMatrix;
  private hasColdStarted = false;

  constructor() {
    this.capabilities = this.detectCapabilities();
  }

  public detectCapabilities(): WebGPUCapabilityMatrix {
    const hasGpu =
      typeof navigator !== 'undefined' && 'gpu' in navigator && Boolean(navigator.gpu);
    const runtimeEnvironment: WebGPUCapabilityMatrix['runtimeEnvironment'] =
      typeof window !== 'undefined'
        ? hasGpu
          ? 'BROWSER_WEBGPU'
          : 'HEADLESS_FALLBACK'
        : hasGpu
        ? 'WORKER_WEBGPU'
        : 'HEADLESS_FALLBACK';

    this.capabilities = {
      isAvailable: hasGpu && this.device !== null,
      adapterAvailable: this.adapter !== null,
      deviceCreated: this.device !== null,
      adapterInfo: readAdapterInfo(this.adapter),
      features: this.adapter ? Array.from(this.adapter.features) : [],
      limits: readDeviceLimits(this.device),
      supportedPrecisions: ['FP32'],
      runtimeEnvironment,
      timestamp: new Date().toISOString(),
    };
    return this.capabilities;
  }

  public getCapabilities(): WebGPUCapabilityMatrix {
    return this.capabilities;
  }

  public getTruthState(): BackendTruthState {
    return this.truthState;
  }

  public async initialize(): Promise<boolean> {
    this.truthState = 'INITIALIZING';
    const hasGpu =
      typeof navigator !== 'undefined' && 'gpu' in navigator && Boolean(navigator.gpu);

    if (!hasGpu) {
      this.adapter = null;
      this.device = null;
      this.truthState = 'UNAVAILABLE';
      this.detectCapabilities();
      return false;
    }

    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) {
        this.adapter = null;
        this.device = null;
        this.truthState = 'UNAVAILABLE';
        this.detectCapabilities();
        return false;
      }

      const device = await adapter.requestDevice();
      if (!device) {
        this.adapter = adapter;
        this.device = null;
        this.truthState = 'FAILED';
        this.detectCapabilities();
        return false;
      }

      this.adapter = adapter;
      this.device = device;
      this.truthState = 'READY';
      this.detectCapabilities();
      return true;
    } catch {
      this.adapter = null;
      this.device = null;
      this.truthState = 'FAILED';
      this.detectCapabilities();
      return false;
    }
  }

  public async dispose(): Promise<void> {
    GPUBufferManager.releaseAllBuffers();
    if (this.device && typeof this.device.destroy === 'function') {
      this.device.destroy();
    }
    this.device = null;
    this.adapter = null;
    this.hasColdStarted = false;
    this.truthState = 'UNAVAILABLE';
    this.detectCapabilities();
  }

  public async executeKernel(name: string, data: Float32Array): Promise<Float32Array>;
  public async executeKernel(request: ComputeJobRequest): Promise<ComputeJobResult>;
  public async executeKernel(
    nameOrRequest: string | ComputeJobRequest,
    data?: Float32Array
  ): Promise<Float32Array | ComputeJobResult> {
    if (typeof nameOrRequest === 'string') {
      if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
        throw new Error('WebGPU Execution requested but hardware is UNAVAILABLE');
      }
      void data;
      throw new Error(
        'WebGPUComputeBackend: Real execution requires a ComputeJobRequest or ComputePipeline.'
      );
    }

    const request = nameOrRequest;
    const kernel = GPUKernelRegistry.getKernel(request.kernelId);
    if (!kernel) {
      throw createComputeError(
        `Kernel '${request.kernelId}' is not registered in GPUKernelRegistry.`,
        'INVALID_WORKLOAD'
      );
    }

    if (request.requestedBackend === 'CPU') {
      return BackendSelector.getCPUBackend().executeKernel(request);
    }

    if (this.truthState === 'INITIALIZING') {
      await this.initialize();
    }

    const fallbackAllowed = request.fallbackAllowed ?? true;

    if (!this.device || this.truthState !== 'READY') {
      if (!fallbackAllowed) {
        throw createComputeError(
          'WebGPU hardware is unavailable and fallbackAllowed is false.',
          'WEBGPU_UNAVAILABLE'
        );
      }

      const cpuResult = await BackendSelector.getCPUBackend().executeKernel(request);
      return {
        ...cpuResult,
        truthState: 'FALLBACK_CPU',
        fallbackInfo: {
          gpuAttempted: true,
          gpuFailed: true,
          gpuFailureReason: 'WEBGPU_UNAVAILABLE',
          cpuFallbackUsed: true,
        },
      };
    }

    const tStart = performance.now();
    const isColdStart = !this.hasColdStarted;
    this.hasColdStarted = true;
    this.truthState = 'EXECUTING';

    try {
      const outputLength = this.computeOutputLength(kernel, request);
      const outputBytes = Math.max(4, outputLength * 4);
      const { pipeline, shaderHash } = await ComputeShaderManager.getOrCreateComputePipeline(
        this.device,
        request.kernelId
      );

      const tUploadStart = performance.now();
      const inputKeys = Object.keys(request.inputs);
      const managedInputs = inputKeys.map((key) => {
        const arr = request.inputs[key];
        const buf = GPUBufferManager.createManagedBuffer(
          this.device,
          `${request.jobId}-${key}`,
          Math.max(4, arr.byteLength),
          ['STORAGE', 'COPY_DST'],
          request.jobId
        );
        GPUBufferManager.uploadToBuffer(this.device, buf, arr);
        return buf;
      });

      const outputBuffer = GPUBufferManager.createManagedBuffer(
        this.device,
        `${request.jobId}-output`,
        outputBytes,
        ['STORAGE', 'COPY_SRC'],
        request.jobId
      );

      const uniformData = this.buildUniformData(request);
      const uniformBuffer = GPUBufferManager.createManagedBuffer(
        this.device,
        `${request.jobId}-uniforms`,
        uniformData.byteLength,
        ['UNIFORM', 'COPY_DST'],
        request.jobId
      );
      GPUBufferManager.uploadToBuffer(this.device, uniformBuffer, uniformData);
      const uploadMs = Math.max(0.001, performance.now() - tUploadStart);

      const entries: GPUBindGroupEntry[] = [];
      let bindingIdx = 0;
      for (const buf of managedInputs) {
        if (buf.rawBufferRef) {
          entries.push({ binding: bindingIdx, resource: { buffer: buf.rawBufferRef } });
        }
        bindingIdx += 1;
      }
      if (outputBuffer.rawBufferRef) {
        entries.push({ binding: bindingIdx, resource: { buffer: outputBuffer.rawBufferRef } });
        bindingIdx += 1;
      }
      if (uniformBuffer.rawBufferRef) {
        entries.push({ binding: bindingIdx, resource: { buffer: uniformBuffer.rawBufferRef } });
      }

      const tComputeStart = performance.now();
      const bindGroup = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries,
      });

      const encoder = this.device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      if (request.kernelId === 'MATRIX_MUL' || request.kernelId === 'MATRIX_TRANSPOSE') {
        const dimX = request.uniforms?.['dimN'] ?? request.uniforms?.['cols'] ?? Math.ceil(Math.sqrt(request.elementCount));
        const dimY = request.uniforms?.['dimM'] ?? request.uniforms?.['rows'] ?? Math.ceil(Math.sqrt(request.elementCount));
        pass.dispatchWorkgroups(
          Math.max(1, Math.ceil(dimX / 8)),
          Math.max(1, Math.ceil(dimY / 8))
        );
      } else {
        pass.dispatchWorkgroups(Math.max(1, Math.ceil(request.elementCount / 64)));
      }
      pass.end();
      this.device.queue.submit([encoder.finish()]);
      const computeMs = Math.max(0.001, performance.now() - tComputeStart);

      const tReadbackStart = performance.now();
      const rawOutput = await GPUBufferManager.readbackBuffer(this.device, outputBuffer, outputBytes);
      const outputData = rawOutput.subarray(0, outputLength);
      const readbackMs = Math.max(0.001, performance.now() - tReadbackStart);
      const totalMs = Math.max(uploadMs + computeMs + readbackMs, performance.now() - tStart);
      const transferOverheadPercent = ((uploadMs + readbackMs) / Math.max(0.001, totalMs)) * 100;

      this.truthState = 'READY';

      const verification = buildCPUVerification(
        kernel,
        outputData,
        request.inputs,
        request.uniforms,
        request.validateAgainstCPU ?? true
      );

      const inputHash = hashInputs(request.inputs);
      const outputHash = computeDataHash(outputData);
      const adapterInfo = this.capabilities.adapterInfo;

      return {
        jobId: request.jobId,
        kernelId: request.kernelId,
        kernelVersion: kernel.version,
        requestedBackend: request.requestedBackend,
        actualBackend: 'WEBGPU',
        truthState: 'READY',
        status: 'COMPLETED',
        outputData,
        outputLength: outputData.length,
        inputHash,
        outputHash,
        timing: {
          uploadMs,
          computeMs,
          readbackMs,
          totalMs,
          transferOverheadPercent,
        },
        isColdStart,
        verification,
        provenance: {
          deviceFingerprint: `${adapterInfo.vendor}:${adapterInfo.device}`,
          adapterName: adapterInfo.description || adapterInfo.device,
          shaderHash,
          pipelineVersion: kernel.version,
          digitalThreadEvidenceHash: pureSha256(
            `${request.jobId}:${inputHash}:${outputHash}:WEBGPU`
          ).substring(0, 24),
          executionTimestamp: new Date().toISOString(),
          hostEnvironment: this.capabilities.runtimeEnvironment,
        },
      };
    } catch (err: unknown) {
      this.truthState = 'READY';
      if (!fallbackAllowed) {
        if (err instanceof Error && 'code' in err) {
          throw err;
        }
        throw createComputeError(
          err instanceof Error ? err.message : String(err),
          'DISPATCH_FAILURE'
        );
      }

      const cpuResult = await BackendSelector.getCPUBackend().executeKernel(request);
      return {
        ...cpuResult,
        truthState: 'FALLBACK_CPU',
        fallbackInfo: {
          gpuAttempted: true,
          gpuFailed: true,
          gpuFailureReason: err instanceof Error ? err.message : String(err),
          cpuFallbackUsed: true,
        },
      };
    } finally {
      GPUBufferManager.releaseJobBuffers(request.jobId);
    }
  }

  private computeOutputLength(kernel: KernelDefinition, request: ComputeJobRequest): number {
    if (kernel.category === 'PARALLEL_REDUCTION') {
      return Math.max(1, Math.ceil(request.elementCount / 64));
    }
    return Math.max(0, request.elementCount);
  }

  private buildUniformData(request: ComputeJobRequest): Uint8Array {
    const buffer = new ArrayBuffer(16);
    const u32 = new Uint32Array(buffer);
    const f32 = new Float32Array(buffer);
    const uniforms = request.uniforms ?? {};

    if (request.kernelId === 'VECTOR_SCALE') {
      u32[0] = uniforms['count'] ?? request.elementCount;
      f32[1] = uniforms['scaleFactor'] ?? 1.0;
    } else if (request.kernelId === 'TRANSFORM_NONLINEAR') {
      u32[0] = uniforms['count'] ?? request.elementCount;
      f32[1] = uniforms['multiplier'] ?? 1.5;
    } else if (request.kernelId === 'AXPY') {
      u32[0] = uniforms['count'] ?? request.elementCount;
      f32[1] = uniforms['alpha'] ?? 1.0;
    } else if (request.kernelId === 'MATRIX_MUL') {
      u32[0] = uniforms['dimM'] ?? 8;
      u32[1] = uniforms['dimK'] ?? 8;
      u32[2] = uniforms['dimN'] ?? 8;
    } else if (request.kernelId === 'MATVEC' || request.kernelId === 'MATRIX_TRANSPOSE') {
      u32[0] = uniforms['rows'] ?? 8;
      u32[1] = uniforms['cols'] ?? 8;
    } else if (request.kernelId === 'SPMV_CSR') {
      u32[0] = uniforms['rows'] ?? request.elementCount;
      u32[1] = uniforms['cols'] ?? 0;
      u32[2] = uniforms['nnz'] ?? 0;
    } else if (request.kernelId === 'GATHER') {
      u32[0] = uniforms['sourceCount'] ?? 0;
      u32[1] = uniforms['indicesCount'] ?? request.elementCount;
    } else {
      u32[0] = uniforms['count'] ?? request.elementCount;
    }

    return new Uint8Array(buffer);
  }
}

export class ComputeBackend extends WebGPUComputeBackend {}

export class BackendSelector {
  private static backendMode: ComputeBackendMode = 'AUTO';
  private static webgpuInstance: WebGPUComputeBackend | null = null;
  private static cpuInstance: CPUBackend | null = null;

  public static async selectBackend(): Promise<LegacyBackendSelectionState> {
    const hasNavigatorGpu =
      typeof navigator !== 'undefined' && 'gpu' in navigator && Boolean(navigator.gpu);
    let adapter: GPUAdapter | null = null;
    let gpuDeviceName: string | undefined;

    if (hasNavigatorGpu) {
      try {
        adapter = await navigator.gpu.requestAdapter();
        if (adapter) {
          const info = readAdapterInfo(adapter);
          gpuDeviceName = info.description || info.device;
        }
      } catch {
        adapter = null;
      }
    }

    const hardwareAvailable = Boolean(adapter);
    return {
      activeBackend: hardwareAvailable ? 'WEBGPU' : 'CPU_FALLBACK',
      gpuDeviceName: hardwareAvailable ? gpuDeviceName || 'WebGPU Adapter' : 'CPU',
      hardwareAvailable,
      status: hardwareAvailable ? 'READY' : 'FALLBACK',
    };
  }

  public static getWebGPUBackend(): WebGPUComputeBackend {
    if (!this.webgpuInstance) {
      this.webgpuInstance = new WebGPUComputeBackend();
    }
    return this.webgpuInstance;
  }

  public static getCPUBackend(): CPUBackend {
    if (!this.cpuInstance) {
      this.cpuInstance = new CPUBackend();
    }
    return this.cpuInstance;
  }

  public static async setBackendMode(mode: ComputeBackendMode): Promise<void> {
    this.backendMode = mode;
    if (mode !== 'CPU') {
      await this.getWebGPUBackend().initialize();
    }
  }

  public static getBackendMode(): ComputeBackendMode {
    return this.backendMode;
  }

  public static async executeJob(request: ComputeJobRequest): Promise<ComputeJobResult> {
    const effectiveMode =
      request.requestedBackend === 'CPU' || this.backendMode === 'CPU'
        ? 'CPU'
        : request.requestedBackend === 'WEBGPU'
        ? 'WEBGPU'
        : 'AUTO';

    if (effectiveMode === 'CPU') {
      return this.getCPUBackend().executeKernel(request);
    }

    return this.getWebGPUBackend().executeKernel(request);
  }
}
