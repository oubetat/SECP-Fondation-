/**
 * SECP Industrial OS v2 — Canonical Trust Consumption Contract
 *
 * Mission: SECP-CANONICAL-TRUST-CONSUMPTION-CONTRACT-ENFORCEMENT-001
 *
 * Pure TypeScript contract layer (browser-safe; zero Node.js `crypto` imports).
 * Does NOT create a second trust authority or parallel producer registry.
 * Enforces one uniform, fail-closed interpretation of canonical trust metadata
 * across ALL downstream consumers: certification engines, acceptance gates,
 * verifiers, persistence boundaries, APIs, and dashboards.
 *
 * Explicitly separates 6 semantic stages:
 *   1. Integrity verification        (`integrityStatus`)
 *   2. Cryptographic signature check (`signatureStatus`)
 *   3. Producer authorization        (`producerAuthorizationStatus`)
 *   4. Production authority status   (`trustAuthorityStatus`)
 *   5. Engineering validation        (`engineeringValidationStatus`)
 *   6. Certification eligibility     (`certificationEligibility`)
 */

import type { TrustBackendStatus } from './TrustedProducerAuthorityTypes';

export type CanonicalIntegrityStatus = 'INTACT' | 'FAILED' | 'UNPROVEN';
export type CanonicalSignatureStatus = 'AUTHENTIC' | 'INVALID' | 'UNPROVEN' | 'UNAVAILABLE';
export type CanonicalProducerAuthStatus = 'AUTHORIZED' | 'UNAUTHORIZED' | 'REVOKED' | 'UNPROVEN';
export type CanonicalEngineeringValidationStatus = 'VALIDATED' | 'FAILED' | 'UNPROVEN';
export type CanonicalTrustVerdict = 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID';
export type CanonicalCertificationEligibility =
  | 'ELIGIBLE'
  | 'INELIGIBLE'
  | 'BLOCKED_UNPROVISIONED'
  | 'BLOCKED_TEST_ONLY'
  | 'INVALID_CONTRADICTION';

export interface CanonicalTrustConsumptionInput {
  readonly integrityStatus?: CanonicalIntegrityStatus;
  readonly signatureStatus?: CanonicalSignatureStatus;
  readonly hasSignatureBytes?: boolean;
  readonly producerAuthorizationStatus?: CanonicalProducerAuthStatus;
  readonly trustAuthorityStatus?: TrustBackendStatus;
  readonly isProductionAuthoritative?: boolean;
  readonly engineeringValidationStatus?: CanonicalEngineeringValidationStatus;
  readonly trustStatus?: CanonicalTrustVerdict;
  readonly certificationStatus?: string;
  readonly integrityOnly?: boolean;
  readonly requireProductionAuthority?: boolean;
}

export interface CanonicalTrustConsumptionDecision {
  readonly trustStatus: CanonicalTrustVerdict;
  readonly trustAuthorityStatus: TrustBackendStatus;
  readonly isProductionAuthoritative: boolean;
  readonly eligibleForProductionCertification: boolean;
  readonly certificationEligibility: CanonicalCertificationEligibility;
  readonly integrityOnly: boolean;
  readonly contradictions: readonly string[];
  readonly reasons: readonly string[];
}

const SYNTHETIC_TOKEN_PATTERN = /^(?:KEY-INTERNAL|SIG_CERT_|sig-int-|SIG_ECC_|SIG-SHA256-INTEGRITY-ONLY-)/;

const FORBIDDEN_NON_PASS_VALUES = new Set([
  'UNPROVEN',
  'FAIL',
  'FAILED',
  'INVALID',
  'REVOKED',
  'SUSPENDED',
  'REJECTED',
  'TAMPERED',
  'INCONCLUSIVE',
  'UNVERIFIED',
  'PARTIAL'
]);

const CALLER_TRUST_OVERRIDE_KEYS = Object.freeze([
  'isProductionAuthoritative',
  'trustStatus',
  'trustAuthorityStatus',
  'trustBackendStatus',
  'trustVerified',
  'cryptographicTrustVerified',
  'verifiedByExternalAuthority',
  'forceCertified',
  'overrideTrustStatus'
]);

/**
 * Checks whether a status string represents a failed, unproven, invalid, or revoked state.
 */
export function isNonPassingEvidenceStatus(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return FORBIDDEN_NON_PASS_VALUES.has(value.trim().toUpperCase());
}

/**
 * Detects synthetic/legacy pseudo-signature or placeholder key identifiers.
 */
export function isSyntheticTrustToken(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return SYNTHETIC_TOKEN_PATTERN.test(value.trim());
}

/**
 * Detects caller-supplied API/UI/envelope attempts to override canonical trust state.
 */
export function detectCallerTrustOverrideAttempt(payload: unknown): readonly string[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return Object.freeze([]);
  }
  const obj = payload as Record<string, unknown>;
  const violations: string[] = [];

  for (const key of CALLER_TRUST_OVERRIDE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined) {
      violations.push(`CALLER_TRUST_OVERRIDE_REJECTED: Field '${key}' cannot be supplied by untrusted caller.`);
    }
  }

  return Object.freeze(violations);
}

/**
 * Inspects any deserialized certificate, verification report, envelope, or dashboard
 * object for contradictory or substituted canonical trust metadata.
 */
export function detectTrustMetadataContradiction(payload: unknown): readonly string[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return Object.freeze(['PAYLOAD_MALFORMED: Expected object for trust metadata inspection.']);
  }

  const obj = payload as Record<string, unknown>;
  const contradictions: string[] = [];

  const trustStatus = typeof obj.trustStatus === 'string' ? obj.trustStatus.trim().toUpperCase() : undefined;
  const authStatus =
    typeof obj.trustAuthorityStatus === 'string'
      ? obj.trustAuthorityStatus.trim().toUpperCase()
      : typeof obj.trustBackendStatus === 'string'
        ? obj.trustBackendStatus.trim().toUpperCase()
        : undefined;
  const isProdAuth = obj.isProductionAuthoritative;
  const certStatus =
    typeof obj.certificationStatus === 'string'
      ? obj.certificationStatus.trim().toUpperCase()
      : typeof obj.verdict === 'string'
        ? obj.verdict.trim().toUpperCase()
        : undefined;
  const sigStatus = typeof obj.signatureStatus === 'string' ? obj.signatureStatus.trim().toUpperCase() : undefined;
  const sigValue =
    typeof obj.cryptographicSignature === 'string'
      ? obj.cryptographicSignature
      : typeof obj.signature === 'string'
        ? obj.signature
        : typeof obj.certificateSignature === 'string'
          ? obj.certificateSignature
          : undefined;
  const signingKeyId =
    typeof obj.signingKeyId === 'string'
      ? obj.signingKeyId
      : typeof obj.publicKeyId === 'string'
        ? obj.publicKeyId
        : undefined;
  const integrityOnly = obj.integrityOnly === true;

  // Validate recognized trustAuthorityStatus values if present
  if (authStatus !== undefined && authStatus !== 'PROVISIONED' && authStatus !== 'TEST_ONLY' && authStatus !== 'UNAVAILABLE') {
    contradictions.push(`UNKNOWN_TRUST_AUTHORITY_STATUS: '${authStatus}' is not a valid TrustBackendStatus.`);
  }

  // Production authority flag vs backend status
  if (isProdAuth === true) {
    if (authStatus !== 'PROVISIONED') {
      contradictions.push(
        `PRODUCTION_AUTHORITY_WITHOUT_PROVISIONED_BACKEND: isProductionAuthoritative=true conflicts with trustAuthorityStatus='${authStatus ?? 'MISSING'}'.`
      );
    }
    if (trustStatus && trustStatus !== 'PASS') {
      contradictions.push(
        `PRODUCTION_AUTHORITY_WITH_NON_PASS_TRUST: isProductionAuthoritative=true conflicts with trustStatus='${trustStatus}'.`
      );
    }
    if (integrityOnly) {
      contradictions.push('INTEGRITY_ONLY_PRODUCTION_PROMOTION: integrityOnly=true cannot claim isProductionAuthoritative=true.');
    }
  }

  // PROVISIONED backend contradicting non-authoritative or failing trust status
  if (authStatus === 'PROVISIONED' && isProdAuth === false) {
    contradictions.push('PROVISIONED_FLAG_MISMATCH: trustAuthorityStatus=PROVISIONED conflicts with isProductionAuthoritative=false.');
  }

  // Integrity-only paired with PASS trustStatus
  if (integrityOnly && trustStatus === 'PASS') {
    contradictions.push('INTEGRITY_ONLY_TRUST_ESCALATION: integrityOnly=true cannot declare trustStatus=PASS.');
  }

  // Signature status AUTHENTIC with empty signature bytes or synthetic tokens
  if (sigStatus === 'AUTHENTIC' && (sigValue === undefined || sigValue.trim() === '')) {
    contradictions.push('AUTHENTIC_WITHOUT_SIGNATURE_BYTES: signatureStatus=AUTHENTIC requires non-empty signature bytes.');
  }
  if ((isProdAuth === true || trustStatus === 'PASS') && (isSyntheticTrustToken(sigValue) || isSyntheticTrustToken(signingKeyId))) {
    contradictions.push('SYNTHETIC_TOKEN_TRUST_ESCALATION: Synthetic key/signature token cannot produce PASS or production authority.');
  }

  // Contradictory trustStatus vs certificationStatus
  if (
    certStatus === 'CERTIFIED' &&
    trustStatus !== undefined &&
    (trustStatus === 'FAIL' || trustStatus === 'INVALID')
  ) {
    contradictions.push(
      `CONTRADICTORY_CERTIFICATION_STATUS: certificationStatus='${certStatus}' conflicts with trustStatus='${trustStatus}'.`
    );
  }
  if (certStatus === 'CERTIFIED' && authStatus === 'TEST_ONLY' && isProdAuth === true) {
    contradictions.push('TEST_ONLY_CERTIFIED_CONTRADICTION: TEST_ONLY authority cannot grant production-authoritative CERTIFIED status.');
  }

  return Object.freeze(contradictions);
}

/**
 * Evaluates a consumer's trust inputs strictly according to the canonical SECP
 * Trust Consumption Contract. Fails closed on missing, unknown, TEST_ONLY,
 * UNAVAILABLE, REVOKED, integrity-only, or contradictory states.
 */
export function evaluateCanonicalTrustConsumption(
  input: CanonicalTrustConsumptionInput
): CanonicalTrustConsumptionDecision {
  const contradictions: string[] = [];
  const reasons: string[] = [];

  const authStatus: TrustBackendStatus =
    input.trustAuthorityStatus === 'PROVISIONED' ||
    input.trustAuthorityStatus === 'TEST_ONLY' ||
    input.trustAuthorityStatus === 'UNAVAILABLE'
      ? input.trustAuthorityStatus
      : 'UNAVAILABLE';

  const hasExplicitUnknownAuth =
    input.trustAuthorityStatus !== undefined &&
    input.trustAuthorityStatus !== 'PROVISIONED' &&
    input.trustAuthorityStatus !== 'TEST_ONLY' &&
    input.trustAuthorityStatus !== 'UNAVAILABLE';

  if (hasExplicitUnknownAuth) {
    contradictions.push(`UNKNOWN_TRUST_AUTHORITY_STATUS: '${String(input.trustAuthorityStatus)}'.`);
  }

  const integrityOnly = input.integrityOnly === true;

  // Detect internal contradictions across the 6 semantic stages
  if (input.signatureStatus === 'AUTHENTIC' && input.hasSignatureBytes === false) {
    contradictions.push('AUTHENTIC_WITHOUT_SIGNATURE_BYTES: signatureStatus=AUTHENTIC with hasSignatureBytes=false.');
  }

  if (input.isProductionAuthoritative === true && authStatus !== 'PROVISIONED') {
    contradictions.push(
      `PRODUCTION_AUTHORITY_WITHOUT_PROVISIONED_BACKEND: isProductionAuthoritative=true with trustAuthorityStatus='${authStatus}'.`
    );
  }

  if (input.isProductionAuthoritative === true && integrityOnly) {
    contradictions.push('INTEGRITY_ONLY_PRODUCTION_PROMOTION: integrityOnly evidence cannot be production-authoritative.');
  }

  if (input.isProductionAuthoritative === true && input.trustStatus && input.trustStatus !== 'PASS') {
    contradictions.push(
      `PRODUCTION_AUTHORITY_WITH_NON_PASS_TRUST: isProductionAuthoritative=true with trustStatus='${input.trustStatus}'.`
    );
  }

  if (input.trustStatus === 'PASS' && integrityOnly) {
    contradictions.push('INTEGRITY_ONLY_TRUST_ESCALATION: integrityOnly evidence cannot claim trustStatus=PASS.');
  }

  if (
    input.certificationStatus &&
    input.certificationStatus.toUpperCase() === 'CERTIFIED' &&
    (input.trustStatus === 'FAIL' ||
      input.trustStatus === 'INVALID' ||
      input.producerAuthorizationStatus === 'REVOKED' ||
      input.producerAuthorizationStatus === 'UNAUTHORIZED' ||
      input.signatureStatus === 'INVALID' ||
      input.integrityStatus === 'FAILED')
  ) {
    contradictions.push(
      `CONTRADICTORY_CERTIFICATION_STATUS: certificationStatus='${input.certificationStatus}' conflicts with failing prerequisite stage.`
    );
  }

  if (
    input.requireProductionAuthority === true &&
    input.certificationStatus?.toUpperCase() === 'CERTIFIED' &&
    (authStatus !== 'PROVISIONED' || input.trustStatus === 'UNPROVEN')
  ) {
    contradictions.push(
      `PRODUCTION_CERTIFICATION_UNPROVEN_CONFLICT: certificationStatus='CERTIFIED' under requireProductionAuthority=true with trustAuthorityStatus='${authStatus}'.`
    );
  }

  if (contradictions.length > 0) {
    return Object.freeze({
      trustStatus: 'INVALID',
      trustAuthorityStatus: authStatus,
      isProductionAuthoritative: false,
      eligibleForProductionCertification: false,
      certificationEligibility: 'INVALID_CONTRADICTION',
      integrityOnly,
      contradictions: Object.freeze(contradictions),
      reasons: Object.freeze([...contradictions])
    });
  }

  // Hard failure stages (integrity, signature, producer authorization/revocation, engineering validation)
  if (input.integrityStatus === 'FAILED') {
    reasons.push('Integrity verification failed.');
  }
  if (input.signatureStatus === 'INVALID') {
    reasons.push('Cryptographic signature is invalid.');
  }
  if (input.producerAuthorizationStatus === 'REVOKED') {
    reasons.push('Producer or signing key is REVOKED.');
  }
  if (input.producerAuthorizationStatus === 'UNAUTHORIZED') {
    reasons.push('Producer is unauthorized for this evidence scope.');
  }
  if (input.engineeringValidationStatus === 'FAILED') {
    reasons.push('Engineering validation failed.');
  }
  if (input.trustStatus === 'FAIL') {
    reasons.push('Upstream canonical trust verification returned FAIL.');
  }
  if (input.trustStatus === 'INVALID') {
    reasons.push('Upstream canonical trust verification returned INVALID.');
  }

  if (reasons.length > 0) {
    const hasInvalid = input.trustStatus === 'INVALID';
    return Object.freeze({
      trustStatus: hasInvalid ? 'INVALID' : 'FAIL',
      trustAuthorityStatus: authStatus,
      isProductionAuthoritative: false,
      eligibleForProductionCertification: false,
      certificationEligibility: 'INELIGIBLE',
      integrityOnly,
      contradictions: Object.freeze([]),
      reasons: Object.freeze(reasons)
    });
  }

  // Non-production or unprovisioned authority boundaries
  const effectiveProdAuth =
    authStatus === 'PROVISIONED' &&
    input.isProductionAuthoritative === true &&
    !integrityOnly;

  if (authStatus === 'TEST_ONLY') {
    const testReasons = ['TEST_ONLY authority cannot authorize production certification.'];
    if (input.requireProductionAuthority === true) {
      return Object.freeze({
        trustStatus: 'FAIL',
        trustAuthorityStatus: 'TEST_ONLY',
        isProductionAuthoritative: false,
        eligibleForProductionCertification: false,
        certificationEligibility: 'BLOCKED_TEST_ONLY',
        integrityOnly,
        contradictions: Object.freeze([]),
        reasons: Object.freeze(testReasons)
      });
    }
    return Object.freeze({
      trustStatus:
        input.integrityStatus === 'INTACT' &&
        input.signatureStatus === 'AUTHENTIC' &&
        input.producerAuthorizationStatus === 'AUTHORIZED' &&
        input.trustStatus !== 'UNPROVEN'
          ? 'PASS'
          : 'UNPROVEN',
      trustAuthorityStatus: 'TEST_ONLY',
      isProductionAuthoritative: false,
      eligibleForProductionCertification: false,
      certificationEligibility: 'BLOCKED_TEST_ONLY',
      integrityOnly,
      contradictions: Object.freeze([]),
      reasons: Object.freeze(testReasons)
    });
  }

  if (authStatus === 'UNAVAILABLE') {
    return Object.freeze({
      trustStatus: 'UNPROVEN',
      trustAuthorityStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      eligibleForProductionCertification: false,
      certificationEligibility: 'BLOCKED_UNPROVISIONED',
      integrityOnly: integrityOnly || input.signatureStatus !== 'AUTHENTIC',
      contradictions: Object.freeze([]),
      reasons: Object.freeze(['Canonical production trust authority is UNAVAILABLE.'])
    });
  }

  // PROVISIONED authority path: require every single prerequisite stage to pass explicitly
  const missingPass: string[] = [];
  if (input.integrityStatus !== 'INTACT') missingPass.push(`integrityStatus='${input.integrityStatus ?? 'UNPROVEN'}'`);
  if (input.signatureStatus !== 'AUTHENTIC') missingPass.push(`signatureStatus='${input.signatureStatus ?? 'UNPROVEN'}'`);
  if (input.producerAuthorizationStatus !== 'AUTHORIZED') {
    missingPass.push(`producerAuthorizationStatus='${input.producerAuthorizationStatus ?? 'UNPROVEN'}'`);
  }
  if (input.engineeringValidationStatus !== 'VALIDATED') {
    missingPass.push(`engineeringValidationStatus='${input.engineeringValidationStatus ?? 'UNPROVEN'}'`);
  }
  if (!effectiveProdAuth) {
    missingPass.push('isProductionAuthoritative is not true');
  }
  if (input.trustStatus && input.trustStatus !== 'PASS') {
    missingPass.push(`trustStatus='${input.trustStatus}'`);
  }

  if (missingPass.length > 0) {
    return Object.freeze({
      trustStatus: 'UNPROVEN',
      trustAuthorityStatus: authStatus,
      isProductionAuthoritative: false,
      eligibleForProductionCertification: false,
      certificationEligibility: 'INELIGIBLE',
      integrityOnly,
      contradictions: Object.freeze([]),
      reasons: Object.freeze([`Production certification requirements incomplete: ${missingPass.join(', ')}.`])
    });
  }

  return Object.freeze({
    trustStatus: 'PASS',
    trustAuthorityStatus: 'PROVISIONED',
    isProductionAuthoritative: true,
    eligibleForProductionCertification: true,
    certificationEligibility: 'ELIGIBLE',
    integrityOnly: false,
    contradictions: Object.freeze([]),
    reasons: Object.freeze(['All 6 canonical trust consumption stages satisfied under a PROVISIONED authority.'])
  });
}
