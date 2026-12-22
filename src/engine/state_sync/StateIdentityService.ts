import { EngineeringState, StateDependency } from './types';
import { CanonicalStateSerializer } from './CanonicalStateSerializer';

export class StateIdentityService {
  public static verifyVersionMonotonicity(parentVersion: number, newVersion: number): { valid: boolean; error?: string } {
    if (newVersion !== parentVersion + 1) {
      return { valid: false, error: 'VERSION_NOT_MONOTONIC' };
    }
    return { valid: true };
  }

  public static detectStaleState(state: EngineeringState, currentDependencies: StateDependency[]): { isStale: boolean; error?: string } {
    const currentFingerprint = CanonicalStateSerializer.computeDependencyFingerprint(currentDependencies);
    if (state.dependencyFingerprint !== currentFingerprint && currentDependencies.length > 0) {
      return { isStale: true, error: 'DERIVED_STATE_STALE' };
    }
    return { isStale: false };
  }

  public static verifyStateIdentity(
    state: EngineeringState,
    parentStateHash?: string
  ): { valid: boolean; error?: string } {
    if (!state || !state.stateHash || !state.payloadHash) {
      return { valid: false, error: 'INVALID_STATE_FIELDS' };
    }

    const recomputedPayloadHash = CanonicalStateSerializer.sha256(
      CanonicalStateSerializer.canonicalizePayload(state.payload)
    );
    if (recomputedPayloadHash !== state.payloadHash) {
      return { valid: false, error: 'PAYLOAD_HASH_MISMATCH' };
    }

    if (state.parentStateId && !parentStateHash) {
      return { valid: false, error: 'MISSING_PARENT_STATE_HASH' };
    }

    const resolvedParentHash = state.parentStateId ? (parentStateHash as string) : 'GENESIS';
    const expectedHash = CanonicalStateSerializer.computeStateHash(
      state.payloadHash,
      state.entityId,
      state.stateVersion,
      state.schemaVersion,
      resolvedParentHash,
      state.dependencyFingerprint
    );

    if (expectedHash !== state.stateHash) {
      return { valid: false, error: 'STATE_HASH_MISMATCH' };
    }

    return { valid: true };
  }

  public static detectMissingDependency(expectedDeps: string[], actualDeps: StateDependency[]): { valid: boolean; error?: string } {
    const actualDepIds = new Set(actualDeps.map(d => d.entityId));
    for (const expected of expectedDeps) {
      if (!actualDepIds.has(expected)) {
        return { valid: false, error: 'DEPENDENCY_MISSING' };
      }
    }
    return { valid: true };
  }
}
