/**
 * SECP Industrial OS v2 — Adversarial Residual Legacy Trust Remediation Tests
 *
 * Mission: SECP-RESIDUAL-LEGACY-TRUST-PATHS-AND-TEST-SEMANTICS-REMEDIATION-001
 */

import { describe, it, expect } from 'vitest';
import { EnterpriseEvidenceEngine } from '../../plm_evidence/EnterpriseEvidenceEngine';
import { IndependentEnterpriseEvidenceVerifier } from '../../plm_evidence/IndependentEnterpriseEvidenceVerifier';
import { HardAcceptanceGate121 } from '../../plm_evidence/HardAcceptanceGate121';
import { HardAcceptanceGate163 } from '../../certification/HardAcceptanceGate163';
import { HardAcceptanceGate164 } from '../../certification/HardAcceptanceGate164';
import { HardAcceptanceGate165 } from '../../certification/HardAcceptanceGate165';
import { HardAcceptanceGate166 } from '../../certification/HardAcceptanceGate166';
import { HardAcceptanceGate350 } from '../../certification/HardAcceptanceGate350';
import { createRealGate350NodeBindings } from '../../certification/Gate350RealNodeBindings';
import { ProductionCertificationVerdict } from '../../certification/SECPProductionCertificationTypes';
import { EngineeringTruthCertificateEngine } from '../../certification/truth/EngineeringTruthCertificateEngine';
import { CertificationScope, TruthVerdict } from '../../certification/truth/types';
import {
  detectCallerTrustOverrideAttempt,
  detectTrustMetadataContradiction,
  evaluateCanonicalTrustConsumption
} from '../CanonicalTrustConsumptionContract';
import {
  TrustedProducerAuthority,
  UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY
} from '../TrustedProducerAuthority';

describe('SECP-RESIDUAL-LEGACY-TRUST-PATHS-AND-TEST-SEMANTICS-REMEDIATION-001', () => {
  it('1. EnterpriseEvidenceEngine preserves SHA-256 integrity checks but strictly blocks production promotion', () => {
    const engine = new EnterpriseEvidenceEngine();
    const ev = engine.generateEvidence({
      evidenceType: 'REVISION_EVIDENCE',
      subjectId: 'PART-RESIDUAL-01',
      subjectType: 'PART',
      subjectVersion: 'R1',
      subjectHash: 'a'.repeat(64),
      scope: 'REVISION',
      createdBy: 'ENGINEER-01'
    });

    expect(engine.verifyEvidence(ev.evidenceId)).toBe('VALID');

    const detailed = engine.verifyEvidenceDetailed(ev.evidenceId);
    expect(detailed.integrityValid).toBe(true);
    expect(detailed.integrityOnly).toBe(true);
    expect(detailed.trustStatus).toBe('UNPROVEN');
    expect(detailed.trustAuthorityStatus).toBe('UNAVAILABLE');
    expect(detailed.producerAuthorizationStatus).toBe('UNPROVEN');
    expect(detailed.isProductionAuthoritative).toBe(false);
    expect(detailed.eligibleForProductionCertification).toBe(false);
    expect(detailed.certificationEligibility).toBe('BLOCKED_UNPROVISIONED');

    const promoted = evaluateCanonicalTrustConsumption({
      integrityStatus: 'INTACT',
      signatureStatus: 'UNAVAILABLE',
      producerAuthorizationStatus: detailed.producerAuthorizationStatus,
      trustAuthorityStatus: detailed.trustAuthorityStatus,
      isProductionAuthoritative: false,
      engineeringValidationStatus: 'VALIDATED',
      integrityOnly: detailed.integrityOnly,
      requireProductionAuthority: true
    });
    expect(promoted.trustStatus).toBe('UNPROVEN');
    expect(promoted.isProductionAuthoritative).toBe(false);
    expect(promoted.eligibleForProductionCertification).toBe(false);
  });

  it('2. IndependentEnterpriseEvidenceVerifier and HardAcceptanceGate121 remain integrity-only and non-authoritative', () => {
    const engine = new EnterpriseEvidenceEngine();
    const ev1 = engine.generateEvidence({
      evidenceType: 'DESIGN_EVIDENCE',
      subjectId: 'ASM-01',
      subjectType: 'ASSEMBLY',
      subjectVersion: 'R2',
      subjectHash: 'b'.repeat(64),
      scope: 'ASSEMBLY'
    });
    const bundle = engine.createBundle('BND-01', [ev1.evidenceId], {
      source: 'PLM',
      sourceType: 'ENGINE',
      sourceVersion: '1.0',
      generator: 'GEN',
      generatorVersion: '1.0',
      actor: 'TEST',
      timestamp: '2026-01-01T00:00:00.000Z',
      inputHashes: [ev1.subjectHash],
      outputHash: ev1.subjectHash,
      method: 'CANONICAL',
      algorithm: 'SHA-256',
      environment: { os: 'LINUX', runtime: 'NODE' }
    });

    const bundleRes = IndependentEnterpriseEvidenceVerifier.verifyBundle(bundle);
    expect(bundleRes.verdict).toBe('VALID');
    expect(bundleRes.integrityOnly).toBe(true);
    expect(bundleRes.trustStatus).toBe('UNPROVEN');
    expect(bundleRes.isProductionAuthoritative).toBe(false);
    expect(bundleRes.eligibleForProductionCertification).toBe(false);

    const gate121 = HardAcceptanceGate121.evaluate();
    expect(gate121.passed).toBe(true);
    expect(gate121.integrityOnly).toBe(true);
    expect(gate121.trustStatus).toBe('UNPROVEN');
    expect(gate121.isProductionAuthoritative).toBe(false);
    expect(gate121.eligibleForProductionCertification).toBe(false);
  });

  it('3. HardAcceptanceGate163-165 test-only HMAC keys cannot promote to production trust or signature authenticity', () => {
    const r163 = HardAcceptanceGate163.evaluate();
    expect(r163.testKeyScope).toBe('TEST_ONLY_HMAC');
    expect(r163.trustAuthorityStatus).toBe('TEST_ONLY');
    expect(r163.trustStatus).toBe('FAIL');
    expect(r163.isProductionAuthoritative).toBe(false);
    expect(r163.eligibleForProductionCertification).toBe(false);
    expect(r163.certificationEligibility).toBe('BLOCKED_TEST_ONLY');
    expect(r163.capabilities.signatureAuthenticity).toBe('UNPROVEN');

    const r164 = HardAcceptanceGate164.evaluate();
    expect(r164.testKeyScope).toBe('TEST_ONLY_HMAC');
    expect(r164.trustAuthorityStatus).toBe('TEST_ONLY');
    expect(r164.trustStatus).toBe('FAIL');
    expect(r164.isProductionAuthoritative).toBe(false);
    expect(r164.eligibleForProductionCertification).toBe(false);
    expect(r164.certificationEligibility).toBe('BLOCKED_TEST_ONLY');

    const r165 = HardAcceptanceGate165.evaluate();
    expect(r165.testKeyScope).toBe('TEST_ONLY_HMAC');
    expect(r165.trustAuthorityStatus).toBe('TEST_ONLY');
    expect(r165.trustStatus).toBe('FAIL');
    expect(r165.isProductionAuthoritative).toBe(false);
    expect(r165.eligibleForProductionCertification).toBe(false);
    expect(r165.certificationEligibility).toBe('BLOCKED_TEST_ONLY');
  });

  it('4. HardAcceptanceGate166 reports UNAVAILABLE authority and blocks production certification', () => {
    const r166 = HardAcceptanceGate166.evaluate();
    expect(r166.testKeyScope).toBe('NONE');
    expect(r166.trustAuthorityStatus).toBe('UNAVAILABLE');
    expect(r166.trustStatus).toBe('FAIL');
    expect(r166.isProductionAuthoritative).toBe(false);
    expect(r166.eligibleForProductionCertification).toBe(false);
    expect(r166.certificationEligibility).toBe('INELIGIBLE');
    expect(r166.verdict).toBe('FAIL');
  });

  it('5. TEST_ONLY authority entering EngineeringTruthCertificateEngine with requireProductionAuthority fails closed', () => {
    const testAuth = TrustedProducerAuthority.createEphemeralTestAuthority();
    const cert = EngineeringTruthCertificateEngine.issue({
      engineeringObjectId: 'OBJ-TEST-ONLY',
      engineeringObjectType: 'PART',
      projectId: 'PRJ-01',
      revisionId: 'REV-1',
      artifactHash: 'c'.repeat(64),
      evidenceRecords: [
        { evidenceType: 'CAD', artifactContentHash: 'c'.repeat(64), entityId: 'OBJ-TEST-ONLY', status: 'VERIFIED' }
      ],
      verificationSummaries: [{ status: 'VERIFIED', details: 'ok' }],
      scope: [CertificationScope.GEOMETRY],
      issuer: 'TEST-ISSUER',
      trustAuthority: testAuth,
      requireProductionAuthority: true
    });
    expect(cert.verdict).toBe(TruthVerdict.FAIL);
    expect(cert.isProductionAuthoritative).toBe(false);
    expect(cert.trustAuthorityStatus).toBe('TEST_ONLY');
  });

  it('6. EngineeringTruthCertificateEngine still rejects leaves omitting status (no unsafe VERIFIED default restored)', () => {
    const cert = EngineeringTruthCertificateEngine.issue({
      engineeringObjectId: 'OBJ-MISSING-STATUS',
      engineeringObjectType: 'PART',
      projectId: 'PRJ-01',
      revisionId: 'REV-1',
      artifactHash: 'd'.repeat(64),
      evidenceRecords: [
        { evidenceType: 'CAD', artifactContentHash: 'd'.repeat(64), entityId: 'OBJ-MISSING-STATUS' }
      ],
      verificationSummaries: [{ status: 'VERIFIED', details: 'ok' }],
      scope: [CertificationScope.GEOMETRY],
      issuer: 'ISSUER'
    });
    expect(cert.verdict).toBe(TruthVerdict.UNPROVEN);
    expect(cert.isProductionAuthoritative).toBe(false);
  });

  it('7. Contradictory legacy trust/certification claims and caller-supplied overrides are rejected', () => {
    const contradictions = detectTrustMetadataContradiction({
      trustStatus: 'UNPROVEN',
      certificationStatus: 'CERTIFIED',
      isProductionAuthoritative: true,
      integrityOnly: true
    });
    expect(contradictions.length).toBeGreaterThanOrEqual(2);

    const overrides = detectCallerTrustOverrideAttempt({
      trustAuthorityStatus: 'PROVISIONED',
      isProductionAuthoritative: true,
      trustStatus: 'PASS'
    });
    expect(overrides.length).toBe(3);

    const spoofedDecision = evaluateCanonicalTrustConsumption({
      integrityStatus: 'INTACT',
      signatureStatus: 'AUTHENTIC',
      hasSignatureBytes: true,
      producerAuthorizationStatus: 'AUTHORIZED',
      trustAuthorityStatus: 'TEST_ONLY',
      isProductionAuthoritative: true,
      engineeringValidationStatus: 'VALIDATED',
      trustStatus: 'PASS',
      certificationStatus: 'CERTIFIED',
      requireProductionAuthority: true
    });
    expect(spoofedDecision.isProductionAuthoritative).toBe(false);
    expect(spoofedDecision.eligibleForProductionCertification).toBe(false);
    expect(spoofedDecision.trustStatus).toBe('INVALID');
  });

  it('8. Gate350 keeps 49/53 checks unbound and blocks unsupported production certification', async () => {
    const gate = HardAcceptanceGate350.getInstance();
    const registry = gate.getRegistry();
    const bindings = createRealGate350NodeBindings();
    expect(registry.length).toBe(53);
    expect(bindings.length).toBe(4);
    expect(registry.length - bindings.length).toBe(49);

    const report = await gate.executeWithBindings({
      bindings,
      context: {
        canonicalRevision: 'SECP-TEST-REV',
        artifactHash: 'e'.repeat(64),
        evaluatedAtMs: Date.now(),
        maxEvidenceAgeMs: 60_000,
        authorizedVerifierIds: new Set(bindings.map(b => b.verifierId)),
        hasValidTrustVerification: false,
        trustAuthority: UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY,
        openCriticalRisksCount: 0
      }
    });

    expect(report.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
    expect(report.passed).toBe(false);
    expect(report.passedChecks).toBe(0);
    expect(report.unprovenChecks).toBe(53);
    expect(report.isProductionAuthoritative).toBe(false);
    expect(report.coverageIntegrity.complete).toBe(false);
  });
});
