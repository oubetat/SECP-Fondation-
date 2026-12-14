import { EngineeringPolicy } from './types';

export const DEFAULT_POLICIES: EngineeringPolicy[] = [
  {
    policyId: 'POLICY-001',
    policyVersion: '1.0.0',
    name: 'Strict Versioning',
    description: 'Enforces semantic versioning for all engineering objects.',
    status: 'ACTIVE',
    priority: 10,
    effect: 'ALLOW',
    conditions: [],
    scope: 'GLOBAL'
  },
  {
    policyId: 'POLICY-002',
    policyVersion: '1.0.0',
    name: 'Integrity Verification',
    description: 'Requires hash verification before object mutation.',
    status: 'ACTIVE',
    priority: 10,
    effect: 'ALLOW',
    conditions: [],
    scope: 'GLOBAL'
  }
];

export const INITIAL_SECP_POLICIES = DEFAULT_POLICIES;

export class DefaultPolicyProvider {
  public static getDefaultPolicies(): EngineeringPolicy[] {
    return DEFAULT_POLICIES;
  }
}
