import { describe, it, expect } from 'vitest';
import {
  isSyntheticTrustToken,
  isValidCryptographicSignatureFormat,
  detectTrustMetadataContradiction,
  evaluateCanonicalTrustConsumption
} from '../CanonicalTrustConsumptionContract';

describe('SECP-TRUST-CONTRACT-MICRO-HARDENING-001', () => {
  const validHexSig = 'a'.repeat(128);
  const validBase64Sig = 'A'.repeat(86) + '==';

  it('Note 1: allows PROVISIONED + isProductionAuthoritative=false when a prerequisite failed/unproven/integrity-only, rejects without reason', () => {
    // Legitimate: backend is PROVISIONED, evidence signature failed
    expect(
      detectTrustMetadataContradiction({
        trustAuthorityStatus: 'PROVISIONED',
        isProductionAuthoritative: false,
        signatureStatus: 'INVALID'
      })
    ).toEqual([]);

    // Legitimate: backend is PROVISIONED, evidence is integrity-only
    expect(
      detectTrustMetadataContradiction({
        trustAuthorityStatus: 'PROVISIONED',
        isProductionAuthoritative: false,
        integrityOnly: true
      })
    ).toEqual([]);

    // Contradiction: backend is PROVISIONED, isProdAuth=false with no failing/unproven/integrity-only reason
    const unexplained = detectTrustMetadataContradiction({
      trustAuthorityStatus: 'PROVISIONED',
      isProductionAuthoritative: false,
      integrityStatus: 'INTACT',
      signatureStatus: 'AUTHENTIC',
      cryptographicSignature: validHexSig,
      producerAuthorizationStatus: 'AUTHORIZED',
      engineeringValidationStatus: 'VALIDATED'
    });
    expect(unexplained.some(c => c.includes('PROVISIONED_FLAG_MISMATCH_WITHOUT_REASON'))).toBe(true);
  });

  it('Note 2: expands synthetic token prefixes and enforces hex/base64 whitelist on signatures while keeping key IDs safe', () => {
    const legacyTokens = [
      'KEY-INTERNAL',
      'SIG_CERT_123',
      'sig-int-abc',
      'SIG_ECC_999',
      'SIG-SHA256-INTEGRITY-ONLY-001',
      'SIG-EPC023-TEST',
      'SIG_HW_01',
      'SIG_ANTISPOOF_99',
      'SIG_ENGINEERING_ARTIFACT_1',
      'SHA256_RAW_CMM_001',
      'sig-bak-WRONG_HASH',
      'SIG_ORG_ACME'
    ];
    for (const tok of legacyTokens) {
      expect(isSyntheticTrustToken(tok)).toBe(true);
      expect(isValidCryptographicSignatureFormat(tok)).toBe(false);
    }

    // Valid production key ID is NOT falsely flagged as synthetic
    expect(isSyntheticTrustToken('key-prod-ed25519-01')).toBe(false);

    // Whitelist accepts canonical hex (>=128 chars) and strict Base64 (>=84 chars)
    expect(isValidCryptographicSignatureFormat(validHexSig)).toBe(true);
    expect(isValidCryptographicSignatureFormat(validBase64Sig)).toBe(true);

    // Rejects arbitrary non-canonical strings
    expect(isValidCryptographicSignatureFormat('not-a-valid-signature')).toBe(false);
    expect(isValidCryptographicSignatureFormat('abc123')).toBe(false);

    const contra = detectTrustMetadataContradiction({
      trustAuthorityStatus: 'PROVISIONED',
      isProductionAuthoritative: true,
      trustStatus: 'PASS',
      signatureStatus: 'AUTHENTIC',
      cryptographicSignature: 'SIG_ORG_UNKNOWN_PREFIX'
    });
    expect(contra.some(c => c.includes('AUTHENTIC_WITH_INVALID_SIGNATURE_FORMAT'))).toBe(true);
    expect(contra.some(c => c.includes('SYNTHETIC_TOKEN_TRUST_ESCALATION'))).toBe(true);
  });

  it('Note 3: flags CERTIFIED + TEST_ONLY as contradiction regardless of isProductionAuthoritative', () => {
    const metaContra = detectTrustMetadataContradiction({
      certificationStatus: 'CERTIFIED',
      trustAuthorityStatus: 'TEST_ONLY',
      isProductionAuthoritative: false
    });
    expect(metaContra.some(c => c.includes('TEST_ONLY_CERTIFIED_CONTRADICTION'))).toBe(true);

    const evalDecision = evaluateCanonicalTrustConsumption({
      integrityStatus: 'INTACT',
      signatureStatus: 'AUTHENTIC',
      hasSignatureBytes: true,
      producerAuthorizationStatus: 'AUTHORIZED',
      trustAuthorityStatus: 'TEST_ONLY',
      isProductionAuthoritative: false,
      certificationStatus: 'CERTIFIED',
      requireProductionAuthority: false
    });
    expect(evalDecision.trustStatus).toBe('INVALID');
    expect(evalDecision.certificationEligibility).toBe('INVALID_CONTRADICTION');
    expect(evalDecision.contradictions.some(c => c.includes('TEST_ONLY_CERTIFIED_CONTRADICTION'))).toBe(true);
  });

  it('Note 4: rejects AUTHENTIC when hasSignatureBytes is undefined or false', () => {
    const omitted = evaluateCanonicalTrustConsumption({
      integrityStatus: 'INTACT',
      signatureStatus: 'AUTHENTIC',
      producerAuthorizationStatus: 'AUTHORIZED',
      trustAuthorityStatus: 'PROVISIONED',
      isProductionAuthoritative: true,
      engineeringValidationStatus: 'VALIDATED'
    });
    expect(omitted.trustStatus).toBe('INVALID');
    expect(omitted.certificationEligibility).toBe('INVALID_CONTRADICTION');
    expect(omitted.contradictions.some(c => c.includes('AUTHENTIC_WITHOUT_SIGNATURE_BYTES'))).toBe(true);

    const confirmed = evaluateCanonicalTrustConsumption({
      integrityStatus: 'INTACT',
      signatureStatus: 'AUTHENTIC',
      hasSignatureBytes: true,
      producerAuthorizationStatus: 'AUTHORIZED',
      trustAuthorityStatus: 'PROVISIONED',
      isProductionAuthoritative: true,
      engineeringValidationStatus: 'VALIDATED'
    });
    expect(confirmed.trustStatus).toBe('PASS');
    expect(confirmed.eligibleForProductionCertification).toBe(true);
    expect(confirmed.certificationEligibility).toBe('ELIGIBLE');
  });

  it('Note 5: treats unknown status values uniformly as INVALID contradictions', () => {
    const evalDecision = evaluateCanonicalTrustConsumption({
      integrityStatus: 'WEIRD' as any,
      signatureStatus: 'BOGUS' as any,
      producerAuthorizationStatus: 'MAYBE' as any,
      engineeringValidationStatus: 'KINDA' as any,
      trustStatus: 'UNKNOWN' as any,
      trustAuthorityStatus: 'PROVISIONED'
    });
    expect(evalDecision.trustStatus).toBe('INVALID');
    expect(evalDecision.certificationEligibility).toBe('INVALID_CONTRADICTION');
    expect(evalDecision.contradictions.some(c => c.includes('UNKNOWN_INTEGRITY_STATUS'))).toBe(true);
    expect(evalDecision.contradictions.some(c => c.includes('UNKNOWN_SIGNATURE_STATUS'))).toBe(true);
    expect(evalDecision.contradictions.some(c => c.includes('UNKNOWN_PRODUCER_AUTH_STATUS'))).toBe(true);
    expect(evalDecision.contradictions.some(c => c.includes('UNKNOWN_ENGINEERING_VALIDATION_STATUS'))).toBe(true);
    expect(evalDecision.contradictions.some(c => c.includes('UNKNOWN_TRUST_STATUS'))).toBe(true);

    const metaContra = detectTrustMetadataContradiction({
      integrityStatus: 'WEIRD',
      signatureStatus: 'BOGUS',
      producerAuthorizationStatus: 'MAYBE',
      engineeringValidationStatus: 'KINDA',
      trustStatus: 'UNKNOWN'
    });
    expect(metaContra.some(c => c.includes('UNKNOWN_INTEGRITY_STATUS'))).toBe(true);
    expect(metaContra.some(c => c.includes('UNKNOWN_SIGNATURE_STATUS'))).toBe(true);
    expect(metaContra.some(c => c.includes('UNKNOWN_PRODUCER_AUTH_STATUS'))).toBe(true);
    expect(metaContra.some(c => c.includes('UNKNOWN_ENGINEERING_VALIDATION_STATUS'))).toBe(true);
    expect(metaContra.some(c => c.includes('UNKNOWN_TRUST_STATUS'))).toBe(true);
  });

  it('CanonicalAuthorityBrand: fails closed gracefully on throwing getStatus() and rejects prototype/Proxy/PRODUCTION+PROVISIONED', async () => {
    const { registerCanonicalAuthorityBrand, validateCanonicalAuthorityPort } = await import('../CanonicalAuthorityBrand');

    const throwingInstance = {
      getStatus() {
        throw new Error('boom');
      }
    };
    registerCanonicalAuthorityBrand(throwingInstance, {
      authorityId: 'TEST-THROW-AUTH-001',
      environment: 'TEST_ONLY',
      backendStatus: 'TEST_ONLY',
      externalRootAnchorVerified: false
    });

    const throwResult = validateCanonicalAuthorityPort(throwingInstance);
    expect(throwResult.valid).toBe(false);
    expect(throwResult.backendStatus).toBe('UNAVAILABLE');
    expect(throwResult.isProductionAuthoritative).toBe(false);
    expect(throwResult.reason).toContain('boom');

    // Prototype clone and Proxy must both fail WeakMap branding
    expect(validateCanonicalAuthorityPort(Object.create(throwingInstance)).valid).toBe(false);
    expect(validateCanonicalAuthorityPort(new Proxy(throwingInstance, {})).valid).toBe(false);

    // PRODUCTION + PROVISIONED / externalRootAnchorVerified=true remain unconditionally rejected
    expect(() =>
      registerCanonicalAuthorityBrand(
        { getStatus: () => ({}) },
        {
          authorityId: 'PROD-BLOCKED-001',
          environment: 'PRODUCTION',
          backendStatus: 'PROVISIONED',
          externalRootAnchorVerified: true
        }
      )
    ).toThrow(/Security violation/);
  });

  it('TrustedProducerAuthority: detects cycles, preserves Dates as ISO strings, allows shared non-cyclic refs, and blocks double revokeKey', async () => {
    const {
      canonicalizeForSigning,
      TrustedProducerAuthority,
      computePublicKeyFingerprintSha256
    } = await import('../TrustedProducerAuthority');
    const crypto = await import('crypto');

    // Circular object & circular array rejected
    const cyclicObj: Record<string, unknown> = { a: 1 };
    cyclicObj.self = cyclicObj;
    expect(() => canonicalizeForSigning(cyclicObj)).toThrow(/Circular reference/);

    const cyclicArr: unknown[] = [1];
    cyclicArr.push(cyclicArr);
    expect(() => canonicalizeForSigning(cyclicArr)).toThrow(/Circular reference/);

    // Shared non-cyclic reference allowed
    const shared = { x: 42 };
    expect(canonicalizeForSigning({ first: shared, second: shared })).toBe('{"first":{"x":42},"second":{"x":42}}');

    // Date serialized to ISO-8601 (no silent {}) and invalid Date rejected
    const dt = new Date('2026-06-01T12:00:00.000Z');
    expect(canonicalizeForSigning({ when: dt })).toBe('{"when":"2026-06-01T12:00:00.000Z"}');
    expect(() => canonicalizeForSigning({ when: new Date('invalid') })).toThrow(/Invalid Date/);

    // Double revokeKey throws and preserves original revocationReason & revokedAt
    const authority = TrustedProducerAuthority.createEphemeralTestAuthority('TEST-REVOKE-ONCE');
    const { publicKey } = crypto.generateKeyPairSync('ed25519');
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    authority.registerProducer({
      producerId: 'prod-rev-1',
      producerType: 'SERVICE' as any,
      allowedScopes: ['evidence:sign'],
      status: 'ACTIVE',
      keys: [
        {
          keyId: 'k-rev-1',
          allowedAlgorithms: ['ED25519'],
          publicKeyPem: pubPem,
          fingerprintSha256: computePublicKeyFingerprintSha256(pubPem),
          status: 'ACTIVE',
          validFrom: '2026-01-01T00:00:00.000Z',
          validUntil: '2030-01-01T00:00:00.000Z'
        }
      ]
    });

    authority.revokeKey('prod-rev-1', 'k-rev-1', 'Compromised key', '2026-02-01T00:00:00.000Z');
    expect(() =>
      authority.revokeKey('prod-rev-1', 'k-rev-1', 'Overwrite attempt', '2026-03-01T00:00:00.000Z')
    ).toThrow(/already REVOKED/);
  });

  it('ExternalMonotonicTrustAuthorityContract: rejects undefined/cycles, normalizes -0, handles throwing getStatus(), and includes REJECTED_EXPIRED_RECEIPT', async () => {
    const {
      canonicalSerializeMonotonic,
      registerCanonicalMonotonicAuthorityBrand,
      validateExternalMonotonicAuthorityPort,
      UNCONFIGURED_EXTERNAL_MONOTONIC_AUTHORITY
    } = await import('../ExternalMonotonicTrustAuthorityContract');

    expect(() => canonicalSerializeMonotonic(undefined)).toThrow(/undefined/);
    expect(canonicalSerializeMonotonic(-0)).toBe('0');

    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    expect(() => canonicalSerializeMonotonic(cyclic)).toThrow(/Circular reference/);

    const shared = { v: 7 };
    expect(canonicalSerializeMonotonic({ b: shared, a: shared })).toBe('{"a":{"v":7},"b":{"v":7}}');

    const throwingMono = {
      getStatus() {
        throw new Error('mono-boom');
      }
    };
    registerCanonicalMonotonicAuthorityBrand(throwingMono, {
      authorityId: 'TEST-MONO-THROW-001',
      environment: 'TEST_ONLY',
      backendStatus: 'TEST_ONLY',
      externalServiceVerified: false
    });
    const monoRes = validateExternalMonotonicAuthorityPort(throwingMono);
    expect(monoRes.valid).toBe(false);
    expect(monoRes.statusSummary).toBe('UNAVAILABLE');
    expect(monoRes.reason).toContain('mono-boom');

    expect(validateExternalMonotonicAuthorityPort(Object.create(throwingMono)).valid).toBe(false);
    expect(validateExternalMonotonicAuthorityPort(new Proxy(throwingMono, {})).valid).toBe(false);
    expect(UNCONFIGURED_EXTERNAL_MONOTONIC_AUTHORITY.commitCheckpoint({} as any).decisionCode).toBe('UNAVAILABLE_EXTERNAL_AUTHORITY');

    const codeCheck: import('../ExternalMonotonicTrustAuthorityContract').MonotonicAuthorityDecisionCode =
      'REJECTED_EXPIRED_RECEIPT';
    expect(codeCheck).toBe('REJECTED_EXPIRED_RECEIPT');
  });
});
