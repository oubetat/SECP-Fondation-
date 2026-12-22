import { RootCauseRecord, RootCauseVerdict, EvidenceStrength } from './types';
import { pureSha256 } from '../../../polyfills/crypto';

export class RootCauseVerificationGate {
  /**
   * Level 0: AI hypothesis only
   * Level 1: Observed correlation
   * Level 2: Reproduced failure
   * Level 3: Controlled intervention
   * Level 4: Counterfactual support
   * Level 5: Independent verification
   */
  public static evaluateLevel(record: RootCauseRecord, evidence: any): number {
    let level = 0;

    if (record.candidateCauses.length > 0) level = 0;
    if (record.supportingEvidence.length > 0) level = 1;
    if (evidence.reproduced) level = 2;
    if (evidence.controlledIntervention) level = 3;
    if (evidence.counterfactualSupported) level = 4;
    if (evidence.independentVerification) level = 5;

    return level;
  }

  public static getFinalVerdict(level: number, hasConfounding: boolean): RootCauseVerdict {
    if (hasConfounding) return 'CAUSAL_IDENTIFICATION_INSUFFICIENT';

    switch (level) {
      case 5: return 'VERIFIED_ROOT_CAUSE';
      case 4: return 'SUPPORTED_ROOT_CAUSE';
      case 3: return 'SUPPORTED_ROOT_CAUSE';
      case 2: return 'LIKELY_ROOT_CAUSE';
      case 1: return 'UNVERIFIED_ROOT_CAUSE';
      default: return 'NO_ROOT_CAUSE_ESTABLISHED';
    }
  }

  public static validateEvidenceIntegrity(bundle: any): boolean {
    if (!bundle || typeof bundle.evidenceHash !== 'string' || bundle.evidenceHash.trim().length < 16) {
      return false;
    }
    const content = bundle.payload ?? bundle.diagnostics ?? bundle.evidence;
    if (content !== undefined) {
      const canonical = typeof content === 'string' ? content : JSON.stringify(content);
      const digest = pureSha256(canonical);
      if (/^[a-f0-9]{64}$/i.test(bundle.evidenceHash)) {
        return bundle.evidenceHash.toLowerCase() === digest.toLowerCase();
      }
      return false;
    }
    return /^[a-f0-9]{64}$/i.test(bundle.evidenceHash);
  }
}
