/**
 * PATCH-SECP-070: Immutable Provenance Package Engine
 * Generates the final, non-mutable trust package for an artifact.
 * Contained: refuses packaging TRUSTED decisions backed by non-PASS / UNPROVEN evidence or empty assertions.
 */

import {
  TrustPackage,
  TrustIdentity,
  TrustArtifact,
  TrustAssertion,
  TrustEvidence,
  TrustDecision,
  ProvenanceChain,
  IntegrityProof
} from './EnterpriseTrustTypes';
import { isCanonicalTrustedProducerAuthority } from '../trust/TrustedProducerAuthority';

const NON_PASS_STATUSES = new Set(['UNPROVEN', 'FAIL', 'FAILED', 'INVALID', 'INCONCLUSIVE', 'REVOKED', 'UNVERIFIED']);

export class ImmutableProvenancePackageEngine {
  public static generatePackage(
    identity: TrustIdentity,
    artifact: TrustArtifact,
    assertions: TrustAssertion[],
    evidence: TrustEvidence[],
    decision: TrustDecision,
    provenance: ProvenanceChain,
    integrityProof: IntegrityProof,
    options?: { readonly trustAuthority?: unknown; readonly requireProductionAuthority?: boolean }
  ): TrustPackage & { readonly isProductionAuthoritative: boolean } {
    if (typeof integrityProof?.signature === 'string' && integrityProof.signature.startsWith('sig-int-')) {
      throw new Error('SECURITY_CONTAINMENT_VIOLATION: Legacy synthetic sig-int-* integrity signature rejected.');
    }

    if (!Array.isArray(evidence) || evidence.length === 0) {
      throw new Error('SECURITY_CONTAINMENT_VIOLATION: ImmutableProvenancePackage requires non-empty evidence.');
    }

    const hasNonPassEvidence = evidence.some((ev) => {
      const raw = ev as unknown as Record<string, unknown>;
      const st = typeof raw.status === 'string' ? raw.status.trim().toUpperCase() : undefined;
      const metaSt =
        ev.metadata && typeof ev.metadata === 'object' && typeof (ev.metadata as Record<string, unknown>).status === 'string'
          ? String((ev.metadata as Record<string, unknown>).status).trim().toUpperCase()
          : undefined;
      return (st && NON_PASS_STATUSES.has(st)) || (metaSt && NON_PASS_STATUSES.has(metaSt));
    });

    if (decision.status === 'TRUSTED' && (hasNonPassEvidence || !Array.isArray(assertions) || assertions.length === 0)) {
      throw new Error(
        'SECURITY_CONTAINMENT_VIOLATION: Cannot package TRUSTED decision with contradictory/UNPROVEN evidence or empty assertions.'
      );
    }

    let isProductionAuthoritative = false;
    if (options?.trustAuthority !== undefined) {
      if (!isCanonicalTrustedProducerAuthority(options.trustAuthority)) {
        throw new Error('SECURITY_CONTAINMENT_VIOLATION: Non-canonical trustAuthority rejected when packaging provenance.');
      }
      isProductionAuthoritative = options.trustAuthority.getStatus().isProductionAuthoritative;
    }

    if (options?.requireProductionAuthority && !isProductionAuthoritative) {
      throw new Error('SECURITY_CONTAINMENT_VIOLATION: Production provenance package requires provisioned canonical TrustedProducerAuthority.');
    }

    return Object.freeze({
      packageId: `pkg-trust-${artifact.id}`,
      identity,
      artifact,
      assertions: [...assertions],
      evidence: [...evidence],
      decision,
      provenance,
      integrityProof,
      isProductionAuthoritative,
      systemManifest: Object.freeze({
        engineVersion: 'SECP-070-CORE',
        policyVersion: '1.0.0',
        baseline: 'Baseline-25'
      })
    });
  }
}
