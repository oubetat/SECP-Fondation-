import { KernelAdapter } from '../kernels/KernelAdapter';
import { OcctKernelAdapter } from '../kernels/occt/OcctKernelAdapter';
import { loadOcct } from '../kernels/occt/loader';

export enum KernelStatus {
  READY = 'READY',
  INITIALIZING = 'INITIALIZING',
  ACTIVE = 'ACTIVE',
  ERROR = 'ERROR',
  DEGRADED = 'DEGRADED'
}

export class GeometryKernelManager {
  private static instance: GeometryKernelManager;
  private static kernelInstance: KernelAdapter | null = null;
  private static kernelStatus: KernelStatus = KernelStatus.INITIALIZING;

  public static getInstance(): GeometryKernelManager {
    if (!GeometryKernelManager.instance) {
      GeometryKernelManager.instance = new GeometryKernelManager();
    }
    return GeometryKernelManager.instance;
  }

  public static getStatus(): KernelStatus {
    return GeometryKernelManager.kernelStatus;
  }

  public static async getKernel(): Promise<KernelAdapter> {
    if (!GeometryKernelManager.kernelInstance) {
      GeometryKernelManager.kernelStatus = KernelStatus.INITIALIZING;
      try {
        const oc = await loadOcct();
        GeometryKernelManager.kernelInstance = new OcctKernelAdapter(oc);
        GeometryKernelManager.kernelStatus = KernelStatus.READY;
      } catch (e) {
        GeometryKernelManager.kernelInstance = null;
        GeometryKernelManager.kernelStatus = KernelStatus.ERROR;
        const message = e instanceof Error ? e.message : String(e);
        throw new Error(`[OCCT_KERNEL_UNAVAILABLE] Real OpenCASCADE WASM kernel failed to load: ${message}`);
      }
    }
    return GeometryKernelManager.kernelInstance;
  }

  public getActiveKernel() {
    return { name: 'OpenCASCADE Kernel (SECP Production)', version: '7.8.1-SECP', status: GeometryKernelManager.kernelStatus };
  }

  public getKernelStatus(): KernelStatus {
    return GeometryKernelManager.kernelStatus;
  }
}
