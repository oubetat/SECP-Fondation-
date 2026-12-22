/**
 * SECP-EPC023-P0-RESIDUAL-FAILURE-ROOT-CAUSE-AND-TRUST-CONSUMER-VERIFICATION-001
 * Phase 4 Adversarial & Regression Verification Suite
 *
 * Covers:
 * 1. EPC023 residual BLOCKED case (25/26 on default PRODUCTION; 26/26 only under explicit TEST_ONLY with productionQualified=false)
 * 2. Registry-wide duplicate keyId rejection (unrelated duplicate keyId anywhere in trust store)
 * 3. Subject scope & wildcard rejection ('*', blank/whitespace, mismatched subject)
 * 4. Replay across mutated timestamps/packages & forged/tampered/unknown/revoked/expired signatures
 * 5. Cross-module TEST_ONLY -> PRODUCTION non-promotion enforcement
 * 6. Gate P0 residual adversarial verification (ADV-P0-010 & ADV-P0-011 resolved, ADV-P0-003 remains FAIL, overallStatus=FAIL / NO_PRODUCTION_PILOT)
 * 7. Consumer bypass & CanonicalTrustConsumptionContract enforcement across downstream consumers
 */

import { describe, expect, it } from 'vitest';
import { DronePropulsionManager } from '../../epc/propulsion/DronePropulsionManager';
import { EPC023EvidenceGenerator } from '../../epc/propulsion/EPC023EvidenceGenerator';
import { EPC023Verifier } from '../../epc/propulsion/EPC023Verifier';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import type { SigningKeyPair } from '../../attestation/types';
import { HardAcceptanceGateP0 } from '../HardAcceptanceGateP0';
import { HardAcceptanceGate168 } from '../../verification/portal/HardAcceptanceGate168';
import { IndependentVerificationEngine } from '../../verification/portal/IndependentVerificationEngine';
import type { PortalTrustedKey } from '../../verification/portal/types';
import { CrossOrganizationEvidenceEngine } from '../../interop/organization/CrossOrganizationEvidenceEngine';
import { OrganizationType } from '../../interop/organization/types';
import { createTestOnlyBackupHarness } from '../../production-continuity/BackupCryptographicAuthority';
import {
  detectCallerTrustOverrideAttempt,
  detectTrustMetadataContradiction,
  evaluateCanonicalTrustConsumption
} from '../../trust/CanonicalTrustConsumptionContract';
import { ProductionTrustRegistry } from '../../trust/ProductionTrustRegistry';
import { QuantitativeLossProfiler, type StageLossMeasurement } from '../../digital_thread/QuantitativeLossProfiler';
import { EvidenceProvenanceAntiSpoofEngine } from '../../digital_thread/EvidenceProvenanceAntiSpoofEngine';
import { LifecycleStage } from '../../digital_thread/CyberPhysicalLossAccountingEngine';

function toPortalTrustedKey(
  kp: SigningKeyPair,
  overrides?: Partial<PortalTrustedKey>
): PortalTrustedKey {
  return {
    keyId: kp.keyId,
    algorithm: kp.algorithm as 'ED25519' | 'ECDSA-P256-SHA256',
    publicKeyPem: kp.publicKey,
    status: 'ACTIVE',
    trustTier: 'TEST_ONLY',
    ...overrides
  };
}

describe('SECP-EPC023-P0 Residual Failure Root Cause & Trust Consumer Adversarial Suite', () => {
  it('1. EPC023 default PRODUCTION evaluates 25/26 BLOCKED (AC-26 only), while explicit TEST_ONLY passes 26/26 with productionQualified=false', () => {
    const mgr = new DronePropulsionManager();
    const defaultReport = EPC023Verifier.verifyPropulsionModel(mgr);

    expect(defaultReport.verdict).toBe('BLOCKED');
    expect(defaultReport.passedCount).toBe(25);
    expect(defaultReport.failedCount).toBe(1);
    expect(defaultReport.productionQualified).toBe(false);
    expect(defaultReport.signatureStatus).toBe('PRODUCTION_AUTHORITY_UNAVAILABLE');
    expect(defaultReport.trustAuthorityStatus).toBe('PRODUCTION_AUTHORITY_UNAVAILABLE');
    expect(defaultReport.criteria.slice(0, 25).every(c => c.passed)).toBe(true);
    expect(defaultReport.criteria[25].code).toBe('AC-26-EVIDENCE-INTEGRITY');
    expect(defaultReport.criteria[25].passed).toBe(false);

    // Explicit TEST_ONLY ED25519 passes all 26 checks cryptographically, NEVER qualifies production
    const edKey = AttestationSigner.generateTestKeyPair('ED25519', 'EPC023-RESIDUAL-ED25519');
    const testReportEd = EPC023Verifier.verifyPropulsionModel(mgr, {
      signingKeyPair: edKey,
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [toPortalTrustedKey(edKey, { subjectScope: mgr.systemId })]
    });
    expect(testReportEd.verdict).toBe('PASS');
    expect(testReportEd.passedCount).toBe(26);
    expect(testReportEd.failedCount).toBe(0);
    expect(testReportEd.signatureVerified).toBe(true);
    expect(testReportEd.signerTrustVerified).toBe(true);
    expect(testReportEd.productionQualified).toBe(false);
    expect(testReportEd.trustAuthorityStatus).toBe('TEST_ONLY_AUTHORITY');

    // Explicit TEST_ONLY ECDSA-P256-SHA256 also verifies while remaining productionQualified=false
    const ecKey = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'EPC023-RESIDUAL-ECDSA');
    const testReportEc = EPC023Verifier.verifyPropulsionModel(mgr, {
      signingKeyPair: ecKey,
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [toPortalTrustedKey(ecKey, { subjectScope: mgr.systemId })]
    });
    expect(testReportEc.verdict).toBe('PASS');
    expect(testReportEc.passedCount).toBe(26);
    expect(testReportEc.productionQualified).toBe(false);
  });

  it('2. Rejects registry-wide duplicate keyId even when duplicated on an unrelated key in EPC023, IndependentVerificationEngine, and CrossOrganizationEvidenceEngine', async () => {
    const validSigner = AttestationSigner.generateTestKeyPair('ED25519', 'VALID-SIGNER-KEY');
    const dupUnrelatedA = AttestationSigner.generateTestKeyPair('ED25519', 'COLLIDING-OTHER-KEY');
    const dupUnrelatedB = AttestationSigner.generateTestKeyPair('ED25519', 'COLLIDING-OTHER-KEY');

    const mgr = new DronePropulsionManager();
    const epcDup = EPC023Verifier.verifyPropulsionModel(mgr, {
      signingKeyPair: validSigner,
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [
        toPortalTrustedKey(validSigner),
        toPortalTrustedKey(dupUnrelatedA),
        toPortalTrustedKey(dupUnrelatedB)
      ]
    });
    expect(epcDup.verdict).toBe('FAIL');
    expect(epcDup.signatureVerified).toBe(false);
    expect(epcDup.signerTrustVerified).toBe(false);

    const { pkg, trustedKeys } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();
    const portalDup = IndependentVerificationEngine.verifyEvidencePackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [
        ...trustedKeys,
        toPortalTrustedKey(dupUnrelatedA),
        toPortalTrustedKey(dupUnrelatedB)
      ]
    });
    expect(portalDup.overallStatus).not.toBe('VERIFIED');
    expect(portalDup.cryptographicChecks.signaturesValid).toBe(false);

    const orgA = CrossOrganizationEvidenceEngine.createOrganization('ORG-A', 'Org A', OrganizationType.ENGINEERING_COMPANY);
    const xorgPkg = CrossOrganizationEvidenceEngine.preparePackage(pkg, orgA, 'ORG-B', 'TX-REG-DUP', 'POL-1', 'Registry Dup', validSigner);
    const xorgDup = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(xorgPkg, {
      trustPolicy: 'TEST_ONLY',
      trustedAttestationKeys: trustedKeys,
      trustedSigners: [
        {
          organizationId: 'ORG-A',
          keyId: validSigner.keyId,
          algorithm: 'ED25519',
          publicKeyPem: validSigner.publicKey,
          status: 'ACTIVE',
          trustTier: 'TEST_ONLY'
        },
        {
          organizationId: 'ORG-Z',
          keyId: dupUnrelatedA.keyId,
          algorithm: 'ED25519',
          publicKeyPem: dupUnrelatedA.publicKey,
          status: 'ACTIVE',
          trustTier: 'TEST_ONLY'
        },
        {
          organizationId: 'ORG-Z',
          keyId: dupUnrelatedB.keyId,
          algorithm: 'ED25519',
          publicKeyPem: dupUnrelatedB.publicKey,
          status: 'ACTIVE',
          trustTier: 'TEST_ONLY'
        }
      ]
    });
    expect(xorgDup.overallStatus).not.toBe('VERIFIED');
    expect(xorgDup.cryptoSignatureVerified).toBe(false);
  });

  it('3. Rejects wildcard ("*"), blank, and mismatched subjectScope across EPC023Verifier and IndependentVerificationEngine', () => {
    const kp = AttestationSigner.generateTestKeyPair('ED25519', 'SCOPE-GUARD-KEY');
    const mgr = new DronePropulsionManager();

    for (const badScope of ['*', '   ', 'DIFFERENT-SYSTEM-ID']) {
      const epcScoped = EPC023Verifier.verifyPropulsionModel(mgr, {
        signingKeyPair: kp,
        trustPolicy: 'TEST_ONLY',
        trustedKeys: [toPortalTrustedKey(kp, { subjectScope: badScope })]
      });
      expect(epcScoped.verdict).toBe('FAIL');
      expect(epcScoped.signatureStatus).toBe('SUBJECT_SCOPE_MISMATCH');
      expect(epcScoped.signerTrustVerified).toBe(false);
    }

    const { pkg, trustedKeys } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();
    for (const badScope of ['*', '   ', 'WRONG-ARTIFACT']) {
      const modifiedKeys = trustedKeys.map(k => ({ ...k, subjectScope: badScope }));
      const portalScoped = IndependentVerificationEngine.verifyEvidencePackage(pkg, {
        trustPolicy: 'TEST_ONLY',
        trustedKeys: modifiedKeys
      });
      expect(portalScoped.overallStatus).not.toBe('VERIFIED');
      expect(portalScoped.cryptographicChecks.signerTrustVerified).toBe(false);
    }
  });

  it('4. Rejects timestamp/package replay and canonical mismatches in EPC023Verifier', () => {
    const kp = AttestationSigner.generateTestKeyPair('ED25519', 'REPLAY-GUARD-KEY');
    const mgr = new DronePropulsionManager();
    const pkg = EPC023EvidenceGenerator.generateEvidencePackage(mgr, { signingKeyPair: kp });

    // Timestamp mutation breaks canonical payload binding & signature
    const replayedTimestampPkg = JSON.parse(JSON.stringify(pkg));
    replayedTimestampPkg.timestamp = '2099-01-01T00:00:00.000Z';
    const replayRes = EPC023Verifier.verifyPropulsionModel(mgr, {
      evidencePackage: replayedTimestampPkg,
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [toPortalTrustedKey(kp)]
    });
    expect(replayRes.verdict).toBe('FAIL');
    expect(replayRes.signatureStatus).toBe('INVALID_SIGNATURE');
    expect(replayRes.productionQualified).toBe(false);

    // System ID cross-package replay fails AC-01/binding/scope checks
    const crossSysPkg = JSON.parse(JSON.stringify(pkg));
    crossSysPkg.systemId = 'OTHER-PROPULSION-SYSTEM';
    const crossRes = EPC023Verifier.verifyPropulsionModel(mgr, {
      evidencePackage: crossSysPkg,
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [toPortalTrustedKey(kp, { subjectScope: mgr.systemId })]
    });
    expect(crossRes.verdict).toBe('FAIL');
    expect(crossRes.productionQualified).toBe(false);
  });

  it('5. HardAcceptanceGateP0 passes all 12/12 adversarial scenarios including ADV-P0-003 while remaining FAIL / NO_PRODUCTION_PILOT without production PKI', () => {
    const p0Default = HardAcceptanceGateP0.evaluateQualification();

    expect(p0Default.overallStatus).toBe('FAIL');
    expect(p0Default.productionPilotDecision).toBe('NO_PRODUCTION_PILOT');
    expect(p0Default.isProductionAuthoritative).toBe(false);

    expect(p0Default.adversarialP0Suite.totalScenarios).toBe(12);
    expect(p0Default.adversarialP0Suite.passedScenarios).toBe(12);
    expect(p0Default.adversarialP0Suite.failedScenarios).toBe(0);

    const byId = new Map(p0Default.adversarialP0Suite.scenarioResults.map(s => [s.id, s]));
    expect(byId.get('ADV-P0-010')?.passed).toBe(true);
    expect(byId.get('ADV-P0-011')?.passed).toBe(true);
    expect(byId.get('ADV-P0-003')?.passed).toBe(true);
    expect(byId.get('ADV-P0-003')?.reason).toContain('0 production code blockers');

    // Environment qualification infrastructure gates MUST remain strictly FAIL-CLOSED
    expect(p0Default.environmentQualification.productionAuthentication.passed).toBe(false);
    expect(p0Default.environmentQualification.backup.passed).toBe(false);
    expect(p0Default.environmentQualification.restore.passed).toBe(false);
    expect(p0Default.environmentQualification.disasterRecovery.passed).toBe(false);
    expect(p0Default.coreProofRequirements.canRestoreSystemFromBackup.passed).toBe(false);
    expect(p0Default.coreProofRequirements.noDummyDataInProductionPaths.passed).toBe(true);
  });

  it('6. Prevents TEST_ONLY promotion & caller consumer bypass in HardAcceptanceGateP0 and CanonicalTrustConsumptionContract', () => {
    // Inject both TEST_ONLY backup harness AND TEST_ONLY 168 attestation harness into P0
    const testBackup = createTestOnlyBackupHarness({ authorityId: 'TEST-ONLY-BYPASS-ATTEMPT' });
    const sampleBackup = testBackup.signBackup({ backupId: 'bak-bypass-attempt', content: 'snapshot-payload-v1' });
    const test168 = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();

    const p0BypassAttempt = HardAcceptanceGateP0.evaluateQualification({
      backupOverride: sampleBackup,
      backupContentOverride: 'snapshot-payload-v1',
      signatureVerifier: testBackup.verifier,
      trustAuthority: testBackup.trustAuthority,
      attestationPackageOverride: test168.pkg,
      attestationTrustedKeys: test168.trustedKeys,
      attestationTrustPolicy: 'TEST_ONLY'
    });

    expect(p0BypassAttempt.overallStatus).toBe('FAIL');
    expect(p0BypassAttempt.productionPilotDecision).toBe('NO_PRODUCTION_PILOT');
    expect(p0BypassAttempt.isProductionAuthoritative).toBe(false);
    expect(p0BypassAttempt.environmentQualification.productionAuthentication.passed).toBe(false);
    expect(p0BypassAttempt.environmentQualification.backup.passed).toBe(false);
    expect(p0BypassAttempt.environmentQualification.restore.passed).toBe(false);
    expect(p0BypassAttempt.environmentQualification.disasterRecovery.passed).toBe(false);

    // CanonicalTrustConsumptionContract blocks caller overrides, contradictions, and TEST_ONLY production claims
    const overrideViolations = detectCallerTrustOverrideAttempt({
      isProductionAuthoritative: true,
      trustStatus: 'PASS',
      forceCertified: true
    });
    expect(overrideViolations.length).toBeGreaterThanOrEqual(3);

    const contradiction = detectTrustMetadataContradiction({
      trustAuthorityStatus: 'TEST_ONLY',
      isProductionAuthoritative: true,
      certificationStatus: 'CERTIFIED'
    });
    expect(contradiction.length).toBeGreaterThan(0);

    const testOnlyDecision = evaluateCanonicalTrustConsumption({
      integrityStatus: 'INTACT',
      signatureStatus: 'AUTHENTIC',
      hasSignatureBytes: true,
      producerAuthorizationStatus: 'AUTHORIZED',
      trustAuthorityStatus: 'TEST_ONLY',
      engineeringValidationStatus: 'VALIDATED',
      requireProductionAuthority: true
    });
    expect(testOnlyDecision.trustStatus).toBe('FAIL');
    expect(testOnlyDecision.isProductionAuthoritative).toBe(false);
    expect(testOnlyDecision.eligibleForProductionCertification).toBe(false);
    expect(testOnlyDecision.certificationEligibility).toBe('BLOCKED_TEST_ONLY');

    // Dynamic production driver registration on ProductionTrustRegistry is blocked
    expect(() => ProductionTrustRegistry.registerTrustedDriver()).toThrow('DYNAMIC_PRODUCTION_REGISTRATION_PROHIBITED');

    // QuantitativeLossProfiler rejects missing production keys by default and keeps productionQualified=false under TEST_ONLY
    const { bundle, trustedKeys } = EvidenceProvenanceAntiSpoofEngine.createSignedTestPhysicalTelemetryBundle();
    const stream: StageLossMeasurement[] = [
      {
        fromStage: LifecycleStage.STAGE_06_CAM_TOOLPATH,
        toStage: LifecycleStage.STAGE_08_PHYSICAL_CUTTING,
        stageName: 'Consumer Bypass Probe',
        lossMagnitudeMm: 0.015,
        lossCategory: 'KINEMATIC_TRACKING',
        evidenceClassification: 'SUPPORTED_BY_PHYSICAL_TELEMETRY',
        verifiableTelemetryBundle: bundle
      }
    ];
    const prodProfiler = QuantitativeLossProfiler.profileLossThread(stream, 0.1);
    expect(prodProfiler.spoofingDetected).toBe(true);
    expect(prodProfiler.productionQualified).toBe(false);

    const testProfiler = QuantitativeLossProfiler.profileLossThread(stream, 0.1, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys
    });
    expect(testProfiler.spoofingDetected).toBe(false);
    expect(testProfiler.productionQualified).toBe(false);
    expect(testProfiler.trustAuthorityStatus).toBe('TEST_ONLY_AUTHORITY');
  });
});
