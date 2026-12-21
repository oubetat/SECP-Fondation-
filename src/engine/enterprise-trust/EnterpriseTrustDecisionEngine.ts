/**
 * PATCH-SECP-070: Enterprise Trust Decision Engine
 * Final authority for deterministic trust decisions based on verified evidence and canonical trust authority.
 */

import { TrustStatus, TrustDecision } from './EnterpriseTrustTypes';
import { TrustPolicyEngine } from './TrustPolicyEngine';
import { DecisionProvenanceEngine } from './DecisionProvenanceEngine';
import type { EnterpriseTrustEvidenceVerificationResult } from './EvidenceVerificationEngine';
import type { EvidenceTrustVerificationOptions } from '../trust/TrustedProducerAuthorityTypes';

export interface EnterpriseTrustEvaluationOptions extends EvidenceTrustVerificationOptions {
  readonly evidenceVerifications?: readonly EnterpriseTrustEvidenceVerificationResult[];
}

export class EnterpriseTrustDecisionEngine {
  public static evaluateTrust(
    subjectType: string,
    action: string,
    evidenceIds: string[],
    integrityVerified: boolean,
    options?: EnterpriseTrustEvaluationOptions
  ): TrustDecision & {
    readonly isProductionAuthoritative: boolean;
    readonly trustStatus: 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID';
  } {
    let status: TrustStatus;
    let reason: string;
    let isProductionAuthoritative = false;

    if (!integrityVerified) {
      status = 'UNTRUSTED';
      reason = 'Integrity check failed.';
    } else if (options?.evidenceVerifications) {
      const policyRes = TrustPolicyEngine.evaluateWithVerification(
        subjectType,
        action,
        options.evidenceVerifications,
        options
      );
      status = policyRes.status;
      reason = policyRes.reason;
      isProductionAuthoritative = policyRes.isProductionAuthoritative;
    } else {
      status = TrustPolicyEngine.evaluate(subjectType, action, evidenceIds.length, integrityVerified);
      reason =
        'Cryptographic producer trust UNPROVEN: caller-supplied boolean cannot grant TRUSTED without verified EvidenceVerificationEngine + TrustedProducerAuthority proofs.';
    }

    const decision = DecisionProvenanceEngine.recordDecision(
      `subj-${subjectType}`,
      status,
      reason,
      evidenceIds,
      'POL-070-V2-CONTAINED'
    );

    const trustStatus: 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID' =
      status === 'TRUSTED'
        ? 'PASS'
        : status === 'UNTRUSTED' || status === 'REVOKED'
          ? 'FAIL'
          : 'UNPROVEN';

    return Object.freeze({
      ...decision,
      isProductionAuthoritative,
      trustStatus
    });
  }
}
