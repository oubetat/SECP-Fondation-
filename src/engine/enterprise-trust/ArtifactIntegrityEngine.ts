/**
 * PATCH-SECP-070: Artifact Integrity Engine
 * Generates and verifies deterministic SHA-256 integrity digests (non-cryptographic).
 * Contained: sig-int-* pseudo-signatures are rejected and digest integrity never confers cryptographic trust.
 */

import { IntegrityProof } from './EnterpriseTrustTypes';
import { createHash } from 'crypto';
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority
} from '../trust/TrustedProducerAuthority';
import type { TrustedProducerAuthority } from '../trust/TrustedProducerAuthority';

export interface ArtifactProofVerificationResult {
  readonly integrityValid: boolean;
  readonly cryptographicTrustVerified: boolean;
  readonly trustStatus: 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID';
  readonly isProductionAuthoritative: boolean;
  readonly reason: string;
}

export class ArtifactIntegrityEngine {
  private static computeDigest(artifactId: string, contentHash: string): string {
    return createHash('sha256')
      .update(`SECP-INTEGRITY-DIGEST-V2:${artifactId}:${contentHash}`, 'utf8')
      .digest('hex');
  }

  public static generateProof(artifactId: string, contentHash: string): IntegrityProof {
    return {
      proofId: `proof-${artifactId}-${Date.now()}`,
      artifactId,
      hash: contentHash,
      signature: this.computeDigest(artifactId, contentHash),
      algorithm: 'SHA-256-DIGEST-ONLY',
      timestamp: new Date().toISOString()
    };
  }

  public static verifyProofDetailed(
    proof: IntegrityProof,
    actualHash: string,
    trustAuthority?: unknown
  ): ArtifactProofVerificationResult {
    if (!proof || typeof proof !== 'object' || typeof actualHash !== 'string' || actualHash.trim() === '') {
      return Object.freeze({
        integrityValid: false,
        cryptographicTrustVerified: false,
        trustStatus: 'INVALID',
        isProductionAuthoritative: false,
        reason: 'Missing or malformed integrity proof or hash.'
      });
    }

    if (
      typeof proof.signature !== 'string' ||
      proof.signature.startsWith('sig-int-') ||
      proof.signature.startsWith('SIG_SIM_') ||
      proof.signature.startsWith('SIG-DET-')
    ) {
      return Object.freeze({
        integrityValid: false,
        cryptographicTrustVerified: false,
        trustStatus: 'INVALID',
        isProductionAuthoritative: false,
        reason: 'Legacy pseudo-signature token rejected fail-closed.'
      });
    }

    const expectedDigest = this.computeDigest(proof.artifactId, actualHash);
    if (proof.hash !== actualHash || proof.signature !== expectedDigest) {
      return Object.freeze({
        integrityValid: false,
        cryptographicTrustVerified: false,
        trustStatus: 'INVALID',
        isProductionAuthoritative: false,
        reason: 'Artifact content hash or integrity digest mismatch.'
      });
    }

    if (trustAuthority !== undefined) {
      if (!isCanonicalTrustedProducerAuthority(trustAuthority)) {
        return Object.freeze({
          integrityValid: true,
          cryptographicTrustVerified: false,
          trustStatus: 'INVALID',
          isProductionAuthoritative: false,
          reason: 'Non-canonical or spoofed TrustedProducerAuthority rejected.'
        });
      }
      const brand = getCanonicalAuthorityBrand(trustAuthority);
      const status = (trustAuthority as TrustedProducerAuthority).getStatus();
      if (!brand || status.authorityId !== brand.authorityId || status.backendStatus === 'UNAVAILABLE') {
        return Object.freeze({
          integrityValid: true,
          cryptographicTrustVerified: false,
          trustStatus: 'UNPROVEN',
          isProductionAuthoritative: false,
          reason: `Canonical authority '${status.authorityId}' is ${status.backendStatus}; cryptographic trust UNPROVEN.`
        });
      }
    }

    return Object.freeze({
      integrityValid: true,
      cryptographicTrustVerified: false,
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      reason: 'Digest integrity verified, but cryptographic producer trust is UNPROVEN without canonical authority signature.'
    });
  }

  /**
   * Fail-closed boolean trust check: NEVER returns true from digest integrity or sig-int-* alone.
   */
  public static verifyProof(
    proof: IntegrityProof,
    actualHash: string,
    trustAuthority?: unknown
  ): boolean {
    const detailed = this.verifyProofDetailed(proof, actualHash, trustAuthority);
    return detailed.cryptographicTrustVerified === true && detailed.trustStatus === 'PASS';
  }
}
