/**
 * PATCH-SECP-070: Trust Boundary Engine
 * Defines and enforces the perimeter between SECP Core and external entities.
 * Contained: prefix-only string matching without canonical producer authentication fails closed to UNTRUSTED_EXTERNAL.
 */

import { isCanonicalTrustedProducerAuthority } from '../trust/TrustedProducerAuthority';

export type BoundaryZone = 'TRUSTED_INTERNAL' | 'CONTROLLED_EXTERNAL' | 'UNTRUSTED_EXTERNAL' | 'QUARANTINED';

export interface TrustBoundaryContext {
  readonly authenticatedProducerVerified?: boolean;
  readonly trustAuthority?: unknown;
}

export class TrustBoundaryEngine {
  public static getZone(source: string, context?: TrustBoundaryContext): BoundaryZone {
    if (typeof source !== 'string' || source.trim() === '') return 'UNTRUSTED_EXTERNAL';
    if (source.startsWith('QUARANTINE_')) return 'QUARANTINED';

    const hasVerifiedAuth =
      context?.authenticatedProducerVerified === true &&
      isCanonicalTrustedProducerAuthority(context.trustAuthority) &&
      context.trustAuthority.getStatus().backendStatus !== 'UNAVAILABLE';

    if (!hasVerifiedAuth) {
      return 'UNTRUSTED_EXTERNAL';
    }

    if (source.startsWith('SECP_CORE')) return 'TRUSTED_INTERNAL';
    if (source.startsWith('PARTNER_')) return 'CONTROLLED_EXTERNAL';
    return 'UNTRUSTED_EXTERNAL';
  }
}
