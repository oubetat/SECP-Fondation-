import { EngineeringCapability, AuthorizationDecision } from './types';
import { EngineeringPolicyEngine } from '../policy/EngineeringPolicyEngine';
import { INITIAL_SECP_POLICIES } from '../policy/DefaultPolicies';

export class CapabilityPolicyEvaluator {
  private static policyEngine = EngineeringPolicyEngine.getInstance(INITIAL_SECP_POLICIES);

  /**
   * Evaluates if an actor is authorized to run a capability on a specific engineering object.
   */
  public static evaluate(
    actor: string,
    capability: EngineeringCapability,
    object: unknown,
    additionalPolicies: string[] = []
  ): AuthorizationDecision {
    const objRecord = object && typeof object === 'object' ? (object as Record<string, unknown>) : undefined;
    const identityCandidate = objRecord?.identity;
    const subject =
      identityCandidate &&
      typeof identityCandidate === 'object' &&
      'identityId' in identityCandidate &&
      typeof identityCandidate.identityId === 'string' &&
      'objectType' in identityCandidate &&
      typeof identityCandidate.objectType === 'string'
        ? (identityCandidate as { identityId: string; objectType: string; [key: string]: unknown })
        : {
            identityId: typeof objRecord?.id === 'string' ? objRecord.id : 'ANONYMOUS',
            objectType: typeof objRecord?.objectType === 'string' ? objRecord.objectType : 'OBJECT'
          };

    const context = {
      subject,
      operation: `EXECUTE_${capability.id}`,
      actor: { id: actor, type: 'USER', capabilities: [] },
      metadata: { capability },
      environment: { timestamp: new Date().toISOString(), stage: 'PRODUCTION' }
    };

    const decision = this.policyEngine.evaluate(context);

    if (decision.overallEffect === 'DENY' || decision.overallEffect === 'BLOCK') {
      return {
        allowed: false,
        reason: `POLICY_REJECTION: ${decision.reason}`
      };
    }

    return {
      allowed: true,
      reason: 'CAPABILITY_AUTHORIZED'
    };
  }
}
