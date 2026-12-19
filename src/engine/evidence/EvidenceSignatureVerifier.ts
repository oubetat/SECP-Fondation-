/**
 * SECP Industrial OS v2 — Phase 1: Engineering Truth Core
 * PATCH-012: Evidence Signature Verifier
 */

import { EngineeringEvidence } from './EngineeringEvidenceTypes';
import { VerificationCheck } from './EvidenceVerificationTypes';
import type { EvidenceTrustVerificationOptions } from '../trust/TrustedProducerAuthorityTypes';
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority
} from '../trust/TrustedProducerAuthority';

export class EvidenceSignatureVerifier {
  /**
   * Verifies the cryptographic signature of the evidence against an explicit
   * canonical TrustedProducerAuthority. Without a configured trust authority,
   * returns UNPROVEN (fail-closed, zero implicit trust).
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
          reason: 'Rejected non-canonical or spoofed trustAuthority for signature verification',
          method: evidence?.signature?.algorithm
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
          reason: 'Trust authority status consistency check failed during signature verification',
          method: evidence?.signature?.algorithm
        });
      }
      if (requireProd) {
        if (brand.backendStatus === 'UNAVAILABLE') {
          return Object.freeze({
            status: 'UNPROVEN',
            executed: true,
            reason: `Production cryptographic trust backend is UNAVAILABLE (${status.reason})`,
            method: evidence?.signature?.algorithm
          });
        }
        if (brand.environment === 'TEST_ONLY' || brand.backendStatus === 'TEST_ONLY' || !status.isProductionAuthoritative) {
          return Object.freeze({
            status: 'FAIL',
            executed: true,
            reason: `TEST_ONLY or non-authoritative trust authority '${brand.authorityId}' cannot authorize production signature verification`,
            expected: 'PRODUCTION:PROVISIONED',
            observed: `${brand.environment}:${brand.backendStatus}`,
            method: evidence?.signature?.algorithm
          });
        }
      }
    } else if (requireProd) {
      if (!evidence?.signature) {
        return Object.freeze({
          status: 'UNPROVEN',
          executed: false,
          reason: 'No signature present on evidence object'
        });
      }
      return Object.freeze({
        status: 'UNPROVEN',
        executed: true,
        reason: 'Production cryptographic trust authority is not configured (UNAVAILABLE)',
        observed: evidence.signature.publicKeyId,
        method: evidence.signature.algorithm
      });
    }

    if (!evidence?.signature) {
      return Object.freeze({
        status: 'UNPROVEN',
        executed: false,
        reason: 'No signature present on evidence object'
      });
    }

    if (!trustAuthority) {
      return Object.freeze({
        status: 'UNPROVEN',
        executed: true,
        reason: 'No trust authority configured for cryptographic signature verification',
        observed: evidence.signature.publicKeyId,
        method: evidence.signature.algorithm
      });
    }

    return Object.freeze({ ...trustAuthority.verifySignature(evidence, options) });
  }
}
