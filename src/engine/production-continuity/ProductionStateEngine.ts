/**
 * PATCH-SECP-067: Production State Engine
 * Manages real-time snapshots of the production line state with real SHA-256 digests.
 */

import { pureSha256 } from '../../polyfills/crypto';
import { ProductionStateSnapshot, ProductionState } from './ProductionContinuityTypes';

export class ProductionStateEngine {
  public static captureSnapshot(state: ProductionState, workOrders: string[]): ProductionStateSnapshot {
    const timestamp = new Date().toISOString();
    const activeWorkOrders = [...workOrders];
    const machineStates: Record<string, string> = {};
    const controlHash = pureSha256(
      JSON.stringify({ timestamp, state, activeWorkOrders, machineStates })
    );

    return {
      timestamp,
      state,
      activeWorkOrders,
      machineStates,
      controlHash
    };
  }
}
