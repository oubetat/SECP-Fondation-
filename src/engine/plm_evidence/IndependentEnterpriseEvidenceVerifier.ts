import { EnterpriseEvidenceEngine } from './EnterpriseEvidenceEngine';
import { EvidenceVerdict, EnterpriseEvidenceBundle } from './types';
import { EvidenceCanonicalizer } from './EvidenceCanonicalizer';
import {
  evaluateCanonicalTrustConsumption,
  type CanonicalCertificationEligibility,
  type CanonicalTrustVerdict
} from '../trust/CanonicalTrustConsumptionContract';

export interface EnterpriseBundleVerificationResult {
  readonly verdict: EvidenceVerdict;
  readonly details: string[];
  readonly integrityOnly: true;
  readonly trustStatus: CanonicalTrustVerdict;
  readonly trustAuthorityStatus: 'UNAVAILABLE';
  readonly producerAuthorizationStatus: 'UNPROVEN';
  readonly isProductionAuthoritative: false;
  readonly eligibleForProductionCertification: false;
  readonly certificationEligibility: CanonicalCertificationEligibility;
  readonly trustContractReasons: readonly string[];
}

export class IndependentEnterpriseEvidenceVerifier {
  public static verifyBundle(
    bundle: EnterpriseEvidenceBundle
  ): EnterpriseBundleVerificationResult {
    const details: string[] = [];

    // 1. Verify Bundle Hash
    const recomputedBundleHash = EvidenceCanonicalizer.computeBundleHash(bundle);
    if (bundle.bundleHash !== recomputedBundleHash) {
      details.push(`BUNDLE_HASH_MISMATCH: Stored ${bundle.bundleHash} vs Recomputed ${recomputedBundleHash}`);
    }

    // 2. Verify Individual Evidence Items
    for (const item of bundle.evidenceItems) {
      const recomputedItemHash = EvidenceCanonicalizer.computeEvidenceHash(item);
      if (item.evidenceHash !== recomputedItemHash) {
        details.push(`ITEM_HASH_MISMATCH: Evidence ${item.evidenceId} has invalid hash`);
      }
    }

    // 3. Verify Links
    for (const link of bundle.links) {
      const recomputedLinkHash = EvidenceCanonicalizer.computeLinkHash(link);
      if (link.linkHash !== recomputedLinkHash) {
        details.push(`LINK_HASH_MISMATCH: Link ${link.linkId} has invalid hash`);
      }
      
      // Referential Integrity
      const sourceExists = bundle.evidenceItems.some(e => e.evidenceId === link.sourceEvidenceId);
      const targetExists = bundle.evidenceItems.some(e => e.evidenceId === link.targetEvidenceId);
      if (!sourceExists || !targetExists) {
        details.push(`LINK_INTEGRITY_FAILURE: Link ${link.linkId} references missing evidence`);
      }
    }

    // 4. Verify Provenance hash integrity (bundleHash covers provenance object; no producer signature check)
    EvidenceCanonicalizer.sha256(EvidenceCanonicalizer.canonicalize(bundle.provenance));

    const verdict: EvidenceVerdict = details.length === 0 ? 'VALID' : 'CORRUPTED';
    const decision = evaluateCanonicalTrustConsumption({
      integrityStatus: verdict === 'VALID' ? 'INTACT' : 'FAILED',
      signatureStatus: 'UNAVAILABLE',
      producerAuthorizationStatus: 'UNPROVEN',
      trustAuthorityStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      engineeringValidationStatus: verdict === 'VALID' ? 'UNPROVEN' : 'FAILED',
      integrityOnly: true,
      requireProductionAuthority: true
    });

    return {
      verdict,
      details,
      integrityOnly: true,
      trustStatus: decision.trustStatus,
      trustAuthorityStatus: 'UNAVAILABLE',
      producerAuthorizationStatus: 'UNPROVEN',
      isProductionAuthoritative: false,
      eligibleForProductionCertification: false,
      certificationEligibility: decision.certificationEligibility,
      trustContractReasons: Object.freeze([
        ...decision.reasons,
        'INDEPENDENT_PLM_VERIFIER_INTEGRITY_ONLY'
      ])
    };
  }
}
