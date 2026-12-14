/**
 * SECP Industrial OS — Authoritative Source Capability Policy
 * Validates evidence producer sourceCapability against a CapabilityRegistry
 * and the declared built-in kernel/OS capability allowlist.
 *
 * TRUST BOUNDARY: Enforces in-process sourceCapability policy checks and fail-closed
 * rejection of unknown/empty callers; does not authenticate external processes via asymmetric keys.
 */

import { CapabilityRegistry } from '../capabilities/CapabilityRegistry';

export const TRUSTED_BUILTIN_SOURCE_CAPABILITIES: ReadonlySet<string> = new Set<string>([
  // Canonical Industrial OS & Engine Capabilities
  'capability:industrial_os.object_os',
  'capability:cad.geometry.engine',
  'capability:fem.mesher',
  'capability:cfd.navier_stokes',
  'capability:security.auditor',
  'capability:state.manager',
  'capability:workflow.engine',
  // Authoritative Kernel / Governance / Gate Modules
  'GEOMETRY_KERNEL',
  'SOLVER_GCS_2D',
  'industrial_os.gate',
  'GOVERNANCE_ENGINE',
  'APPROVAL_SERVICE'
]);

export interface SourceCapabilityValidationResult {
  readonly valid: boolean;
  readonly source: 'CAPABILITY_REGISTRY' | 'TRUSTED_BUILTIN_POLICY' | 'REJECTED';
  readonly reason?: string;
}

export class TrustedSourcePolicy {
  public static validate(
    sourceCapability: string | undefined | null,
    capabilityRegistry?: CapabilityRegistry
  ): SourceCapabilityValidationResult {
    if (!sourceCapability || typeof sourceCapability !== 'string' || sourceCapability.trim() === '') {
      return {
        valid: false,
        source: 'REJECTED',
        reason: 'Missing sourceCapability in evidence request'
      };
    }

    if (capabilityRegistry && capabilityRegistry.has(sourceCapability)) {
      return {
        valid: true,
        source: 'CAPABILITY_REGISTRY'
      };
    }

    if (TRUSTED_BUILTIN_SOURCE_CAPABILITIES.has(sourceCapability)) {
      return {
        valid: true,
        source: 'TRUSTED_BUILTIN_POLICY'
      };
    }

    return {
      valid: false,
      source: 'REJECTED',
      reason: `Untrusted or unregistered sourceCapability: '${sourceCapability}'`
    };
  }
}
