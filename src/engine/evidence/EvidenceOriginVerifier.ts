/**
 * SECP Industrial OS v2 — Phase 1: Engineering Truth Core
 * PATCH-012: Evidence Origin Verifier
 */

import { EngineeringEvidence } from './EngineeringEvidenceTypes';
import { VerificationCheck } from './EvidenceVerificationTypes';
import type { EvidenceTrustVerificationOptions } from '../trust/TrustedProducerAuthorityTypes';
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority
} from '../trust/TrustedProducerAuthority';

export class EvidenceOriginVerifier {
  /**
   * Verifies producer registration, lifecycle status, revocation, and scope authorization
   * against an explicit canonical TrustedProducerAuthority.
   * Strictly separated from cryptographic signature validity.
   */
  public static verify(
    evidence: EngineeringEvidence,
    options?: EvidenceTrustVerificationOptions
  ): VerificationCheck {
    const requireProd = options?.requireProductionAuthority === true;
    const trustAuthority = options?.trustAuthority;

    if (trustAuthority !== undefined) {
      if (!isCanonicalTrustedProducerAuthority(trustAuthority)) {
        return Object.freeze({
          status: 'INVALID',
          executed: true,
          reason: 'Rejected non-canonical or spoofed trustAuthority for origin verification',
          method: 'TRUSTED_PRODUCER_REGISTRY'
        });
      }
      const brand = getCanonicalAuthorityBrand(trustAuthority);
      const status = trustAuthority.getStatus();
      if (
        !brand ||
        status.authorityId !== brand.authorityId ||
        status.environment !== brand.environment ||
        status.backendStatus !== brand.backendStatus ||
        (status.isProductionAuthoritative && !brand.externalRootAnchorVerified)
      ) {
        return Object.freeze({
          status: 'INVALID',
          executed: true,
          reason: 'Trust authority status consistency check failed during origin verification',
          method: 'TRUSTED_PRODUCER_REGISTRY'
        });
      }
      if (requireProd) {
        if (brand.backendStatus === 'UNAVAILABLE') {
          return Object.freeze({
            status: 'UNPROVEN',
            executed: true,
            reason: `Production origin trust backend is UNAVAILABLE (${status.reason})`,
            method: 'TRUSTED_PRODUCER_REGISTRY'
          });
        }
        if (brand.environment === 'TEST_ONLY' || brand.backendStatus === 'TEST_ONLY' || !status.isProductionAuthoritative) {
          return Object.freeze({
            status: 'FAIL',
            executed: true,
            reason: `TEST_ONLY or non-authoritative trust authority '${brand.authorityId}' cannot authorize production origin verification`,
            expected: 'PRODUCTION:PROVISIONED',
            observed: `${brand.environment}:${brand.backendStatus}`,
            method: 'TRUSTED_PRODUCER_REGISTRY'
          });
        }
      }
    }

    const producer = evidence?.provenance?.producer;

    if (!producer || !producer.id || producer.id.trim() === '') {
      return Object.freeze({
        status: 'FAIL',
        executed: true,
        reason: 'Missing producer identity',
        method: 'TRUSTED_PRODUCER_REGISTRY'
      });
    }

    if (producer.type === 'UNKNOWN') {
      return Object.freeze({
        status: 'UNPROVEN',
        executed: true,
        reason: 'Producer type is UNKNOWN; origin cannot be verified',
        observed: `${producer.type}:${producer.id}`,
        method: 'TRUSTED_PRODUCER_REGISTRY'
      });
    }

    if (!trustAuthority) {
      return Object.freeze({
        status: 'UNPROVEN',
        executed: true,
        reason: 'No trusted producer registry configured for origin verification',
        observed: `${producer.type}:${producer.id}`,
        method: 'TRUSTED_PRODUCER_REGISTRY'
      });
    }

    return Object.freeze({ ...trustAuthority.verifyOrigin(evidence, options) });
  }
}
