import {
  BufferUsageType,
  ManagedGPUBuffer,
  WebGPUDeviceLimits,
  WebGPUErrorCode,
} from './WebGPUComputeTypes';

interface CodedError extends Error {
  code: WebGPUErrorCode;
}

function createBufferError(message: string, code: WebGPUErrorCode): CodedError {
  const err = new Error(message) as CodedError;
  err.code = code;
  return err;
}

function toGPUBufferUsageFlags(usage: BufferUsageType[]): number {
  let flags = 0;
  for (const u of usage) {
    switch (u) {
      case 'MAP_READ':
        flags |= 0x0001;
        break;
      case 'MAP_WRITE':
        flags |= 0x0002;
        break;
      case 'COPY_SRC':
        flags |= 0x0004;
        break;
      case 'COPY_DST':
        flags |= 0x0008;
        break;
      case 'UNIFORM':
        flags |= 0x0040;
        break;
      case 'STORAGE':
        flags |= 0x0080;
        break;
    }
  }
  return flags;
}

function isGPUBufferLike(obj: unknown): obj is GPUBuffer {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    'destroy' in obj &&
    typeof (obj as GPUBuffer).destroy === 'function'
  );
}

/**
 * GPUBufferManager: Abstraction for buffer lifecycle bookkeeping and GPU buffer allocation.
 */
export class GPUBufferManager {
  public static readonly DEFAULT_LIMITS: WebGPUDeviceLimits = {
    maxBufferSize: 256 * 1024 * 1024,
    maxStorageBufferBindingSize: 128 * 1024 * 1024,
    maxUniformBufferBindingSize: 64 * 1024,
    maxComputeWorkgroupStorageSize: 16384,
    maxComputeInvocationsPerWorkgroup: 256,
    maxComputeWorkgroupSizeX: 256,
    maxComputeWorkgroupSizeY: 256,
    maxComputeWorkgroupSizeZ: 64,
    maxComputeWorkgroupsPerDimension: 65535,
  };

  private static managedBuffers: Map<string, ManagedGPUBuffer> = new Map();
  private static bufferSeq = 0;

  private buffers: Map<string, { id: string; size: number; realBuffer?: unknown }> = new Map();

  public registerBuffer(id: string, size: number, realBuffer?: unknown): void {
    this.buffers.set(id, { id, size, realBuffer });
  }

  public releaseBuffer(id: string): void {
    const buf = this.buffers.get(id);
    if (buf && isGPUBufferLike(buf.realBuffer)) {
      buf.realBuffer.destroy();
    }
    this.buffers.delete(id);
  }

  public getStats(): { totalAllocatedBytes: number; count: number } {
    let totalAllocatedBytes = 0;
    this.buffers.forEach((b) => {
      totalAllocatedBytes += b.size;
    });
    return { totalAllocatedBytes, count: this.buffers.size };
  }

  public static createManagedBuffer(
    device: GPUDevice | null,
    name: string,
    sizeBytes: number,
    usage: BufferUsageType[],
    ownerJobId?: string
  ): ManagedGPUBuffer {
    if (sizeBytes < 0 || sizeBytes > this.DEFAULT_LIMITS.maxBufferSize) {
      throw createBufferError(
        `Requested buffer size (${sizeBytes} bytes) exceeds device maxBufferSize limit (${this.DEFAULT_LIMITS.maxBufferSize} bytes).`,
        'RESOURCE_LIMIT'
      );
    }

    const alignedSize = Math.max(4, Math.ceil(sizeBytes / 4) * 4);
    let rawBufferRef: GPUBuffer | undefined;

    if (device) {
      rawBufferRef = device.createBuffer({
        label: name,
        size: alignedSize,
        usage: toGPUBufferUsageFlags(usage),
      });
    }

    this.bufferSeq += 1;
    const id = `gpu-buf-${this.bufferSeq}-${name}`;
    const managed: ManagedGPUBuffer = {
      id,
      name,
      sizeBytes,
      elementCount: Math.floor(sizeBytes / 4),
      usage,
      state: 'ALLOCATED',
      ownerJobId,
      createdAt: Date.now(),
      rawBufferRef,
    };

    this.managedBuffers.set(id, managed);
    return managed;
  }

  public static uploadToBuffer(
    device: GPUDevice | null,
    buffer: ManagedGPUBuffer,
    data: ArrayBufferView
  ): void {
    buffer.state = 'IN_USE';
    if (device && isGPUBufferLike(buffer.rawBufferRef)) {
      device.queue.writeBuffer(
        buffer.rawBufferRef,
        0,
        data.buffer,
        data.byteOffset,
        data.byteLength
      );
    }
  }

  public static async readbackBuffer(
    device: GPUDevice | null,
    buffer: ManagedGPUBuffer,
    sizeBytes: number
  ): Promise<Float32Array> {
    if (!device || !isGPUBufferLike(buffer.rawBufferRef)) {
      throw createBufferError(
        `[GPUBufferManager] Cannot readback buffer '${buffer.name}' without active GPUDevice and backing GPUBuffer.`,
        'READBACK_FAILURE'
      );
    }

    const alignedSize = Math.max(4, Math.ceil(sizeBytes / 4) * 4);
    const stagingBuffer = device.createBuffer({
      label: `${buffer.name}-staging`,
      size: alignedSize,
      usage: 0x0008 | 0x0001, // COPY_DST | MAP_READ
    });

    try {
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(buffer.rawBufferRef, 0, stagingBuffer, 0, alignedSize);
      device.queue.submit([encoder.finish()]);

      buffer.state = 'STAGED';
      await stagingBuffer.mapAsync(0x0001);
      buffer.state = 'MAPPED';
      const mapped = stagingBuffer.getMappedRange(0, alignedSize);
      const result = new Float32Array(mapped.slice(0));
      stagingBuffer.unmap();
      return result.subarray(0, Math.floor(sizeBytes / 4));
    } finally {
      stagingBuffer.destroy();
    }
  }

  public static releaseBuffer(id: string): boolean {
    const existing = this.managedBuffers.get(id);
    if (!existing) {
      return false;
    }
    if (isGPUBufferLike(existing.rawBufferRef)) {
      existing.rawBufferRef.destroy();
    }
    existing.state = 'RELEASED';
    existing.releasedAt = Date.now();
    this.managedBuffers.delete(id);
    return true;
  }

  public static releaseJobBuffers(jobId: string): number {
    let released = 0;
    const idsToRelease: string[] = [];
    this.managedBuffers.forEach((buf, id) => {
      if (buf.ownerJobId === jobId) {
        idsToRelease.push(id);
      }
    });
    for (const id of idsToRelease) {
      if (this.releaseBuffer(id)) {
        released += 1;
      }
    }
    return released;
  }

  public static releaseAllBuffers(): void {
    const ids = Array.from(this.managedBuffers.keys());
    for (const id of ids) {
      this.releaseBuffer(id);
    }
  }

  public static getMemoryDiagnostics(): {
    activeBufferCount: number;
    totalAllocatedBytes: number;
    buffers: ManagedGPUBuffer[];
  } {
    const buffers = Array.from(this.managedBuffers.values());
    let totalAllocatedBytes = 0;
    for (const b of buffers) {
      totalAllocatedBytes += b.sizeBytes;
    }
    return {
      activeBufferCount: buffers.length,
      totalAllocatedBytes,
      buffers,
    };
  }
}
