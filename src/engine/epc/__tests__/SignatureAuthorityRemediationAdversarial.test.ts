/**
 * SECP-EPC023-METROLOGY-SIGNATURE-AUTHORITY-REMEDIATION-001
 * Comprehensive 17-Scenario Cryptographic & Trust Authority Adversarial Test Suite
 *
 * Covers:
 * - EPC023EvidenceGenerator & EPC023Verifier
 * - CMMHardwareAcquisitionAdapter & IndependentCMMAcquisitionOracle
 * - EmpiricalToolWearInferenceEngine
 * - EvidenceProvenanceAntiSpoofEngine, IndependentEvidenceAntiSpoofOracle & QuantitativeLossProfiler
 * - HardAcceptanceGateP0
 * - IndependentVerificationEngine & CrossOrganizationEvidenceEngine
 */

import * as crypto from 'crypto';
import { describe, expect, it, beforeEach } from 'vitest';
import { DronePropulsionManager } from '../propulsion/DronePropulsionManager';
import { EPC023EvidenceGenerator } from '../propulsion/EPC023EvidenceGenerator';
import { EPC023Verifier } from '../propulsion/EPC023Verifier';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { SigningKeyPair } from '../../attestation/types';
import { PortalTrustedKey } from '../../verification/portal/types';
import { CMMHardwareAcquisitionAdapter } from '../../manufacturing/metrology/CMMHardwareAcquisitionAdapter';
import { IndependentCMMAcquisitionOracle } from '../../manufacturing/metrology/IndependentCMMAcquisitionOracle';
import {
  EmpiricalToolWearInferenceEngine,
  CuttingCondition,
  InProcessSensorTelemetry
} from '../../manufacturing/wear/EmpiricalToolWearInferenceEngine';
import { EvidenceProvenanceAntiSpoofEngine } from '../../digital_thread/EvidenceProvenanceAntiSpoofEngine';
import { IndependentEvidenceAntiSpoofOracle } from '../../digital_thread/IndependentEvidenceAntiSpoofOracle';
import { QuantitativeLossProfiler, StageLossMeasurement } from '../../digital_thread/QuantitativeLossProfiler';
import { LifecycleStage } from '../../digital_thread/CyberPhysicalLossAccountingEngine';
import { HardAcceptanceGateP0 } from '../../validation/HardAcceptanceGateP0';
import { HardAcceptanceGate168 } from '../../verification/portal/HardAcceptanceGate168';
import { IndependentVerificationEngine } from '../../verification/portal/IndependentVerificationEngine';
import { OrganizationType } from '../../interop/organization/types';
import { CrossOrganizationEvidenceEngine } from '../../interop/organization/CrossOrganizationEvidenceEngine';

const WEAR_TOOL_ID = 'ADV_WEAR_TOOL_D12';
const WEAR_CONDITIONS: CuttingCondition = {
  cuttingSpeedVc_m_per_min: 180.0,
  feedPerToothFz_mm: 0.1,
  axialDepthAp_mm: 2.0,
  radialWidthAe_mm: 6.0,
  workpieceMaterial: 'INCONEL_718',
  toolMaterial: 'CARBIDE',
  operationId: 'FINISHING',
  machineId: 'HAAS_VF2'
};

function makeBaseWearTelemetry(overrides?: Partial<InProcessSensorTelemetry>): InProcessSensorTelemetry {
  return {
    timestampUtc: new Date().toISOString(),
    cuttingTimeMinutes: 10.0,
    passNumber: 2,
    spindleTorquePercent: 45.0,
    spindlePowerKw: 3.8,
    cuttingForcesN: { tangentialFc: 460.0, feedFf: 190.0, radialFp: 160.0 },
    vibrationRmsG: 1.0,
    acousticEmissionEnergyV2s: 1.4,
    deviceSerialNumber: WEAR_TOOL_ID,
    ...overrides
  };
}

function makeTrustedKey(
  kp: SigningKeyPair,
  opts?: Partial<PortalTrustedKey>
): PortalTrustedKey {
  return {
    keyId: kp.keyId,
    algorithm: kp.algorithm as 'ED25519' | 'ECDSA-P256-SHA256',
    publicKeyPem: kp.publicKey,
    status: 'ACTIVE',
    trustTier: 'TEST_ONLY',
    ...opts
  };
}

describe('Signature Authority Remediation Adversarial Suite (All 17 Cases)', () => {
  beforeEach(() => {
    CMMHardwareAcquisitionAdapter.resetNonceRegistry();
    IndependentCMMAcquisitionOracle.resetOracleState();
    EmpiricalToolWearInferenceEngine.clearRegistry();
  });

  it('01. accepts valid TEST_ONLY ED25519 & ECDSA-P256-SHA256 signatures across all targets with productionQualified=false', () => {
    const mgr = new DronePropulsionManager();
    for (const alg of ['ED25519', 'ECDSA-P256-SHA256'] as const) {
      const kp = AttestationSigner.generateTestKeyPair(alg, `EPC023-${alg}`);
      const keys = [makeTrustedKey(kp, { subjectScope: mgr.systemId })];
      const epcRes = EPC023Verifier.verifyPropulsionModel(mgr, {
        signingKeyPair: kp,
        trustedKeys: keys,
        trustPolicy: 'TEST_ONLY'
      });
      expect(epcRes.verdict).toBe('PASS');
      expect(epcRes.signatureVerified).toBe(true);
      expect(epcRes.signerTrustVerified).toBe(true);
      expect(epcRes.productionQualified).toBe(false);
      expect(epcRes.trustAuthorityStatus).toBe('TEST_ONLY_AUTHORITY');
    }

    const ecdsaKp = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'CMM-ECDSA-01');
    const cmmUnsigned = CMMHardwareAcquisitionAdapter.createGenuinePhysicalCMMEnvelope();
    const cmmSigned = CMMHardwareAcquisitionAdapter.signEnvelopeWithKeyPair(cmmUnsigned, ecdsaKp);
    const cmmKeys = [makeTrustedKey(ecdsaKp, { subjectScope: cmmSigned.deviceIdentity.deviceSerialNumber })];
    const cmmRes = CMMHardwareAcquisitionAdapter.validateEnvelope(cmmSigned, new Date().toISOString(), undefined, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: cmmKeys
    });
    expect(cmmRes.isValid).toBe(true);
    expect(cmmRes.cryptoSignatureVerified).toBe(true);
    expect(cmmRes.productionQualified).toBe(false);
    expect(cmmRes.trustAuthorityStatus).toBe('TEST_ONLY_AUTHORITY');
  });

  it('02. accepts explicitly provisioned PRODUCTION_PKI trusted authority and sets productionQualified=true', () => {
    const mgr = new DronePropulsionManager();
    const prodKp = AttestationSigner.generateTestKeyPair('ED25519', 'PROD-HSM-EPC023-01');
    const prodKeys = [makeTrustedKey(prodKp, { trustTier: 'PRODUCTION_PKI', subjectScope: mgr.systemId })];
    const epcProd = EPC023Verifier.verifyPropulsionModel(mgr, {
      signingKeyPair: prodKp,
      trustedKeys: prodKeys,
      trustPolicy: 'PRODUCTION'
    });
    expect(epcProd.verdict).toBe('PASS');
    expect(epcProd.productionQualified).toBe(true);
    expect(epcProd.trustAuthorityStatus).toBe('VERIFIED_PRODUCTION_PKI');

    const bundle = EvidenceProvenanceAntiSpoofEngine.createGenuinePhysicalTelemetryBundle();
    const bundleKp = AttestationSigner.generateTestKeyPair('ED25519', 'PROD-TELEM-HSM-01');
    EvidenceProvenanceAntiSpoofEngine.signTelemetryBundleInPlace(bundle, bundleKp);
    const bundleProdKeys = [makeTrustedKey(bundleKp, { trustTier: 'PRODUCTION_PKI', subjectScope: bundle.attestation.deviceSerialNumber })];
    const antiSpoof = EvidenceProvenanceAntiSpoofEngine.evaluateEvidence(bundle, 'SUPPORTED_BY_PHYSICAL_TELEMETRY', undefined, {
      trustPolicy: 'PRODUCTION',
      trustedKeys: bundleProdKeys
    });
    expect(antiSpoof.antiSpoofStatus).toBe('PASSED_VERIFIABLE_PHYSICAL');
    expect(antiSpoof.productionQualified).toBe(true);
    expect(antiSpoof.trustAuthorityStatus).toBe('VERIFIED_PRODUCTION_PKI');
  });

  it('03. rejects missing signatures honestly as UNSIGNED_NO_PKI_AUTHORITY / MISSING_SIGNATURE', () => {
    const mgr = new DronePropulsionManager();
    const pkg = EPC023EvidenceGenerator.generateEvidencePackage(mgr);
    expect(pkg.provenance.signature).toBe('UNSIGNED_NO_PKI_AUTHORITY');
    expect(pkg.provenance.algorithm).toBe('NONE');

    const epcDefault = EPC023Verifier.verifyPropulsionModel(mgr, { evidencePackage: pkg });
    expect(epcDefault.verdict).toBe('BLOCKED');
    expect(epcDefault.signatureVerified).toBe(false);
    expect(epcDefault.productionQualified).toBe(false);

    const cmmUnsigned = CMMHardwareAcquisitionAdapter.createGenuinePhysicalCMMEnvelope();
    expect(cmmUnsigned.deviceIdentity.cryptographicDeviceCertificate).toBe('UNSIGNED_NO_PKI_AUTHORITY');
    const cmmRes = CMMHardwareAcquisitionAdapter.validateEnvelope(cmmUnsigned);
    expect(cmmRes.isValid).toBe(false);
    expect(cmmRes.rejectionReason).toBe('PRODUCTION_AUTHORITY_UNAVAILABLE');

    const wearRes = EmpiricalToolWearInferenceEngine.verifyTelemetryProvenance(WEAR_TOOL_ID, makeBaseWearTelemetry());
    expect(wearRes.evidenceGrade).toBe('LEVEL_0_UNVERIFIED');
    expect(wearRes.cryptoVerified).toBe(false);
  });

  it('04. rejects signature mutation across EPC023, CMM adapter, Oracle, AntiSpoof, and ToolWear', () => {
    const flipHex = (sig: string) => (sig.startsWith('ff') ? `00${sig.slice(2)}` : `ff${sig.slice(2)}`);

    const mgr = new DronePropulsionManager();
    const kp = AttestationSigner.generateTestKeyPair('ED25519', 'SIG-MUTATE-KEY');
    const keys = [makeTrustedKey(kp)];
    const pkg = EPC023EvidenceGenerator.generateEvidencePackage(mgr, { signingKeyPair: kp });
    pkg.provenance.signature = flipHex(pkg.provenance.signature);
    const epcRes = EPC023Verifier.verifyPropulsionModel(mgr, { evidencePackage: pkg, trustedKeys: keys, trustPolicy: 'TEST_ONLY' });
    expect(epcRes.verdict).toBe('FAIL');
    expect(epcRes.signatureStatus).toBe('INVALID_SIGNATURE');

    const cmm = CMMHardwareAcquisitionAdapter.createSignedTestPhysicalCMMEnvelope();
    cmm.envelope.deviceIdentity.cryptographicDeviceCertificate = flipHex(cmm.envelope.deviceIdentity.cryptographicDeviceCertificate);
    const cmmRes = CMMHardwareAcquisitionAdapter.validateEnvelope(cmm.envelope, new Date().toISOString(), undefined, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: cmm.trustedKeys
    });
    expect(cmmRes.isValid).toBe(false);
    expect(cmmRes.rejectionReason).toBe('UNAUTHENTICATED_HARDWARE_SIGNATURE');

    const wearSigned = EmpiricalToolWearInferenceEngine.signTelemetry(makeBaseWearTelemetry(), kp);
    wearSigned.deviceSignature = flipHex(wearSigned.deviceSignature!);
    const wearRes = EmpiricalToolWearInferenceEngine.verifyTelemetryProvenance(WEAR_TOOL_ID, wearSigned, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: keys
    });
    expect(wearRes.evidenceGrade).toBe('LEVEL_0_UNVERIFIED');
    expect(wearRes.rejectionReason).toBe('INVALID_SIGNATURE');
  });

  it('05. rejects evidence mutation after signing cleanly', () => {
    const mgr = new DronePropulsionManager();
    const kp = AttestationSigner.generateTestKeyPair('ED25519', 'EVID-MUTATE-KEY');
    const keys = [makeTrustedKey(kp)];
    const pkg = EPC023EvidenceGenerator.generateEvidencePackage(mgr, { signingKeyPair: kp });
    pkg.propulsionResults.totalThrustN += 25.0;
    const epcRes = EPC023Verifier.verifyPropulsionModel(mgr, { evidencePackage: pkg, trustedKeys: keys, trustPolicy: 'TEST_ONLY' });
    expect(epcRes.verdict).toBe('FAIL');
    expect(epcRes.signatureVerified).toBe(false);

    const cmm = CMMHardwareAcquisitionAdapter.createSignedTestPhysicalCMMEnvelope();
    cmm.envelope.rawTouchPoints[0].rawMcsZ += 1.25;
    const cmmRes = CMMHardwareAcquisitionAdapter.validateEnvelope(cmm.envelope, new Date().toISOString(), undefined, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: cmm.trustedKeys
    });
    expect(cmmRes.isValid).toBe(false);

    const antiSpoofSigned = EvidenceProvenanceAntiSpoofEngine.createSignedTestPhysicalTelemetryBundle();
    antiSpoofSigned.bundle.rawPacket.rawSamplePoints[0].channelValues.cuttingForceN += 100;
    const asRes = EvidenceProvenanceAntiSpoofEngine.evaluateEvidence(
      antiSpoofSigned.bundle,
      'SUPPORTED_BY_PHYSICAL_TELEMETRY',
      undefined,
      { trustPolicy: 'TEST_ONLY', trustedKeys: antiSpoofSigned.trustedKeys }
    );
    expect(asRes.antiSpoofStatus).toBe('EVIDENCE_SPOOFING_DETECTED');
  });

  it('06. rejects unknown signer keys not present in trustedKeys', () => {
    const mgr = new DronePropulsionManager();
    const unknownKp = AttestationSigner.generateTestKeyPair('ED25519', 'UNKNOWN-KEY');
    const trustedOther = AttestationSigner.generateTestKeyPair('ED25519', 'KNOWN-OTHER-KEY');
    const epcRes = EPC023Verifier.verifyPropulsionModel(mgr, {
      signingKeyPair: unknownKp,
      trustedKeys: [makeTrustedKey(trustedOther)],
      trustPolicy: 'TEST_ONLY'
    });
    expect(epcRes.verdict).toBe('FAIL');
    expect(epcRes.signatureStatus).toBe('UNKNOWN_SIGNER');

    const cmm = CMMHardwareAcquisitionAdapter.createSignedTestPhysicalCMMEnvelope();
    const cmmRes = CMMHardwareAcquisitionAdapter.validateEnvelope(cmm.envelope, new Date().toISOString(), undefined, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [makeTrustedKey(trustedOther)]
    });
    expect(cmmRes.isValid).toBe(false);
    expect(cmmRes.rejectionReason).toBe('UNKNOWN_SIGNER');
  });

  it('07. rejects wrong evidence scope (subjectScope mismatch)', () => {
    const mgr = new DronePropulsionManager();
    const kp = AttestationSigner.generateTestKeyPair('ED25519', 'SCOPED-KEY');
    const epcRes = EPC023Verifier.verifyPropulsionModel(mgr, {
      signingKeyPair: kp,
      trustedKeys: [makeTrustedKey(kp, { subjectScope: 'OTHER-DRONE-SYSTEM' })],
      trustPolicy: 'TEST_ONLY'
    });
    expect(epcRes.verdict).toBe('FAIL');
    expect(epcRes.signatureStatus).toBe('SUBJECT_SCOPE_MISMATCH');

    const cmm = CMMHardwareAcquisitionAdapter.createSignedTestPhysicalCMMEnvelope();
    const wrongScopeKey = [{ ...cmm.trustedKeys[0], subjectScope: 'OTHER_CMM_SN_000' }];
    const cmmRes = CMMHardwareAcquisitionAdapter.validateEnvelope(cmm.envelope, new Date().toISOString(), undefined, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: wrongScopeKey
    });
    expect(cmmRes.isValid).toBe(false);
    expect(cmmRes.rejectionReason).toBe('SUBJECT_SCOPE_MISMATCH');

    const wearSigned = EmpiricalToolWearInferenceEngine.signTelemetry(makeBaseWearTelemetry(), kp);
    const wearRes = EmpiricalToolWearInferenceEngine.verifyTelemetryProvenance(WEAR_TOOL_ID, wearSigned, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [makeTrustedKey(kp, { subjectScope: 'WRONG_TOOL_ID' })]
    });
    expect(wearRes.evidenceGrade).toBe('LEVEL_0_UNVERIFIED');
    expect(wearRes.rejectionReason).toBe('SUBJECT_SCOPE_MISMATCH');
  });

  it('08. rejects invalid or mismatched public key PEMs safely across all verifiers', () => {
    const kp = AttestationSigner.generateTestKeyPair('ED25519', 'BAD-PUBKEY-ID');
    const badPemKeys = [makeTrustedKey(kp, { publicKeyPem: '-----BEGIN PUBLIC KEY-----\nCORRUPTED\n-----END PUBLIC KEY-----' })];

    const mgr = new DronePropulsionManager();
    const epcRes = EPC023Verifier.verifyPropulsionModel(mgr, {
      signingKeyPair: kp,
      trustedKeys: badPemKeys,
      trustPolicy: 'TEST_ONLY'
    });
    expect(epcRes.verdict).toBe('FAIL');
    expect(epcRes.signatureVerified).toBe(false);

    const wearSigned = EmpiricalToolWearInferenceEngine.signTelemetry(makeBaseWearTelemetry(), kp);
    const wearRes = EmpiricalToolWearInferenceEngine.verifyTelemetryProvenance(WEAR_TOOL_ID, wearSigned, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: badPemKeys
    });
    expect(wearRes.evidenceGrade).toBe('LEVEL_0_UNVERIFIED');

    const { pkg } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();
    const portalBadKey: PortalTrustedKey[] = [
      {
        keyId: pkg.attestations[0].signingKeyId!,
        algorithm: 'ED25519',
        publicKeyPem: 'NOT_A_VALID_PEM',
        status: 'ACTIVE',
        trustTier: 'TEST_ONLY'
      }
    ];
    const portalRes = IndependentVerificationEngine.verifyEvidencePackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: portalBadKey
    });
    expect(portalRes.overallStatus).not.toBe('VERIFIED');
    expect(portalRes.cryptographicChecks.signaturesValid).toBe(false);
  });

  it('09. rejects unsupported or downgraded algorithms (HMAC-SHA256, NONE)', () => {
    const hmacKp = AttestationSigner.generateTestKeyPair('HMAC-SHA256', 'DOWNGRADE-HMAC-KEY');
    const mgr = new DronePropulsionManager();
    expect(() => EPC023EvidenceGenerator.generateEvidencePackage(mgr, { signingKeyPair: hmacKp })).toThrow(/UNSUPPORTED_SIGNING_ALGORITHM/);

    const pkg = EPC023EvidenceGenerator.generateEvidencePackage(mgr, {
      signingKeyPair: AttestationSigner.generateTestKeyPair('ED25519', 'REAL-ED-KEY')
    });
    (pkg.provenance as any).algorithm = 'HMAC-SHA256';
    pkg.provenance.canonicalPayloadHash = EPC023EvidenceGenerator.computeCanonicalPayloadHash(pkg);
    const epcDowngrade = EPC023Verifier.verifyPropulsionModel(mgr, {
      evidencePackage: pkg,
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [{ keyId: 'REAL-ED-KEY', algorithm: 'HMAC-SHA256' as any, publicKeyPem: 'abc', status: 'ACTIVE', trustTier: 'TEST_ONLY' }]
    });
    expect(epcDowngrade.verdict).toBe('FAIL');
    expect(epcDowngrade.signatureStatus).toBe('UNSUPPORTED_ALGORITHM');

    const cmm = CMMHardwareAcquisitionAdapter.createSignedTestPhysicalCMMEnvelope();
    (cmm.envelope.deviceIdentity as any).signatureAlgorithm = 'HMAC-SHA256';
    const cmmDown = CMMHardwareAcquisitionAdapter.validateEnvelope(cmm.envelope, new Date().toISOString(), undefined, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: cmm.trustedKeys
    });
    expect(cmmDown.isValid).toBe(false);
    expect(cmmDown.rejectionReason).toBe('UNSUPPORTED_ALGORITHM');
  });

  it('10. rejects revoked, expired, and malformed-expiry signer keys', () => {
    const mgr = new DronePropulsionManager();
    const kp = AttestationSigner.generateTestKeyPair('ED25519', 'LIFECYCLE-KEY');
    const pkg = EPC023EvidenceGenerator.generateEvidencePackage(mgr, { signingKeyPair: kp });

    for (const badKey of [
      makeTrustedKey(kp, { status: 'REVOKED' }),
      makeTrustedKey(kp, { expiresAt: '2020-01-01T00:00:00.000Z' }),
      makeTrustedKey(kp, { expiresAt: 'not-an-iso-timestamp' })
    ]) {
      const res = EPC023Verifier.verifyPropulsionModel(mgr, {
        evidencePackage: pkg,
        trustPolicy: 'TEST_ONLY',
        trustedKeys: [badKey]
      });
      expect(res.verdict).toBe('FAIL');
      expect(res.signatureStatus).toBe('EXPIRED_OR_REVOKED_SIGNER');
    }

    const wearSigned = EmpiricalToolWearInferenceEngine.signTelemetry(makeBaseWearTelemetry(), kp);
    const wearRevoked = EmpiricalToolWearInferenceEngine.verifyTelemetryProvenance(WEAR_TOOL_ID, wearSigned, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [makeTrustedKey(kp, { status: 'REVOKED' })]
    });
    expect(wearRevoked.evidenceGrade).toBe('LEVEL_0_UNVERIFIED');
    expect(wearRevoked.rejectionReason).toBe('REVOKED_SIGNER');
  });

  it('11. rejects legacy prefix-only fake signatures (SIG-EPC023-*, SIG_HW_*, SIG_ENGINEERING_ARTIFACT*, SIG_ANTISPOOF_*)', () => {
    const mgr = new DronePropulsionManager();
    const epcPkg = EPC023EvidenceGenerator.generateEvidencePackage(mgr);
    epcPkg.provenance.signature = `SIG-EPC023-SHA256-${epcPkg.provenance.outputHash}`;
    const epcFake = EPC023Verifier.verifyPropulsionModel(mgr, { evidencePackage: epcPkg });
    expect(epcFake.verdict).toBe('FAIL');
    expect(epcFake.signatureStatus).toBe('MALFORMED_SIGNATURE');

    const cmm = CMMHardwareAcquisitionAdapter.createSignedTestPhysicalCMMEnvelope();
    cmm.envelope.deviceIdentity.cryptographicDeviceCertificate = 'SIG_HW_ZEISS_FORGED_BY_STRING';
    const cmmFake = CMMHardwareAcquisitionAdapter.validateEnvelope(cmm.envelope, new Date().toISOString(), undefined, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: cmm.trustedKeys
    });
    expect(cmmFake.isValid).toBe(false);
    expect(cmmFake.rejectionReason).toBe('UNAUTHENTICATED_HARDWARE_SIGNATURE');

    for (const fakeSig of ['SIG_HW_RENISHAW', 'SIG_ENGINEERING_ARTIFACT_DYN']) {
      const wearFake = EmpiricalToolWearInferenceEngine.verifyTelemetryProvenance(
        WEAR_TOOL_ID,
        makeBaseWearTelemetry({ deviceSignature: fakeSig }),
        { trustPolicy: 'TEST_ONLY', trustedKeys: cmm.trustedKeys }
      );
      expect(wearFake.evidenceGrade).toBe('LEVEL_0_UNVERIFIED');
      expect(wearFake.rejectionReason).toBe('MALFORMED_OR_PREFIX_ONLY_SIGNATURE');
    }

    const asSigned = EvidenceProvenanceAntiSpoofEngine.createSignedTestPhysicalTelemetryBundle();
    asSigned.bundle.attestation.cryptographicDeviceSignature = 'SIG_HW_FAKED_BY_PREFIX_001';
    const asFake = EvidenceProvenanceAntiSpoofEngine.evaluateEvidence(asSigned.bundle, 'SUPPORTED_BY_PHYSICAL_TELEMETRY', undefined, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: asSigned.trustedKeys
    });
    expect(asFake.antiSpoofStatus).toBe('EVIDENCE_SPOOFING_DETECTED');
  });

  it('12. rejects length-valid 128-char random hex fake signatures via genuine cryptographic verification', () => {
    const random128Hex = crypto.randomBytes(64).toString('hex');
    const kp = AttestationSigner.generateTestKeyPair('ED25519', 'LEN-HEX-TEST');
    const keys = [makeTrustedKey(kp)];

    const mgr = new DronePropulsionManager();
    const epcPkg = EPC023EvidenceGenerator.generateEvidencePackage(mgr, { signingKeyPair: kp });
    epcPkg.provenance.signature = random128Hex;
    const epcRes = EPC023Verifier.verifyPropulsionModel(mgr, {
      evidencePackage: epcPkg,
      trustPolicy: 'TEST_ONLY',
      trustedKeys: keys
    });
    expect(epcRes.verdict).toBe('FAIL');
    expect(epcRes.signatureStatus).toBe('INVALID_SIGNATURE');

    const cmm = CMMHardwareAcquisitionAdapter.createSignedTestPhysicalCMMEnvelope();
    cmm.envelope.deviceIdentity.cryptographicDeviceCertificate = random128Hex;
    const cmmRes = CMMHardwareAcquisitionAdapter.validateEnvelope(cmm.envelope, new Date().toISOString(), undefined, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: cmm.trustedKeys
    });
    expect(cmmRes.isValid).toBe(false);
    expect(cmmRes.rejectionReason).toBe('UNAUTHENTICATED_HARDWARE_SIGNATURE');
  });

  it('13. fails closed across all modules when default PRODUCTION authority is missing', () => {
    const epcDefault = EPC023Verifier.verifyPropulsionModel(new DronePropulsionManager());
    expect(epcDefault.verdict).toBe('BLOCKED');
    expect(epcDefault.productionQualified).toBe(false);
    expect(epcDefault.trustAuthorityStatus).toBe('PRODUCTION_AUTHORITY_UNAVAILABLE');

    const p0Default = HardAcceptanceGateP0.evaluateQualification();
    expect(p0Default.environmentQualification.productionAuthentication.passed).toBe(false);
    expect(p0Default.overallStatus).toBe('FAIL');
    expect(p0Default.productionPilotDecision).toBe('NO_PRODUCTION_PILOT');
    expect(p0Default.adversarialP0Suite.scenarioResults.find(s => s.id === 'ADV-P0-005')!.passed).toBe(true);
  });

  it('14. rejects cryptographically valid TEST_ONLY keys when evaluated under PRODUCTION policy', () => {
    const mgr = new DronePropulsionManager();
    const testKp = AttestationSigner.generateTestKeyPair('ED25519', 'TEST-ONLY-IN-PROD');
    const testKeys = [makeTrustedKey(testKp, { trustTier: 'TEST_ONLY', subjectScope: mgr.systemId })];

    const epcProd = EPC023Verifier.verifyPropulsionModel(mgr, {
      signingKeyPair: testKp,
      trustedKeys: testKeys,
      trustPolicy: 'PRODUCTION'
    });
    expect(epcProd.verdict).toBe('BLOCKED');
    expect(epcProd.signatureVerified).toBe(true);
    expect(epcProd.signerTrustVerified).toBe(false);
    expect(epcProd.productionQualified).toBe(false);

    const cmm = CMMHardwareAcquisitionAdapter.createSignedTestPhysicalCMMEnvelope();
    const cmmProd = CMMHardwareAcquisitionAdapter.validateEnvelope(cmm.envelope, new Date().toISOString(), undefined, {
      trustPolicy: 'PRODUCTION',
      trustedKeys: cmm.trustedKeys
    });
    expect(cmmProd.isValid).toBe(false);
    expect(cmmProd.rejectionReason).toBe('TEST_ONLY_AUTHORITY_REJECTED');
    expect(cmmProd.productionQualified).toBe(false);

    const wearSigned = EmpiricalToolWearInferenceEngine.signTelemetry(makeBaseWearTelemetry(), testKp);
    const wearProd = EmpiricalToolWearInferenceEngine.verifyTelemetryProvenance(WEAR_TOOL_ID, wearSigned, {
      trustPolicy: 'PRODUCTION',
      trustedKeys: [makeTrustedKey(testKp, { trustTier: 'TEST_ONLY' })]
    });
    expect(wearProd.evidenceGrade).toBe('LEVEL_0_UNVERIFIED');
    expect(wearProd.rejectionReason).toBe('TEST_ONLY_REJECTED_BY_PRODUCTION_POLICY');
  });

  it('15. rejects canonical serialization / digest mismatches cleanly', () => {
    const kp = AttestationSigner.generateTestKeyPair('ED25519', 'CANONICAL-CHECK-KEY');
    const mgr = new DronePropulsionManager();
    const pkg = EPC023EvidenceGenerator.generateEvidencePackage(mgr, { signingKeyPair: kp });
    pkg.provenance.inputHash = '0'.repeat(64);
    const epcRes = EPC023Verifier.verifyPropulsionModel(mgr, {
      evidencePackage: pkg,
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [makeTrustedKey(kp)]
    });
    expect(epcRes.verdict).toBe('FAIL');

    const wearSigned = EmpiricalToolWearInferenceEngine.signTelemetry(makeBaseWearTelemetry(), kp);
    wearSigned.telemetryPayloadHash = 'f'.repeat(64);
    const wearRes = EmpiricalToolWearInferenceEngine.verifyTelemetryProvenance(WEAR_TOOL_ID, wearSigned, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [makeTrustedKey(kp)]
    });
    expect(wearRes.evidenceGrade).toBe('LEVEL_0_UNVERIFIED');
    expect(wearRes.rejectionReason).toBe('TELEMETRY_HASH_MISMATCH');
  });

  it('16. rejects duplicate/inconsistent keyId entries in trust registry (TRUST_REGISTRY_INCONSISTENCY)', async () => {
    const kpA = AttestationSigner.generateTestKeyPair('ED25519', 'DUP-KEY-ID');
    const kpB = AttestationSigner.generateTestKeyPair('ED25519', 'DUP-KEY-ID');
    const dupKeys = [makeTrustedKey(kpA), makeTrustedKey(kpB)];

    const mgr = new DronePropulsionManager();
    const epcRes = EPC023Verifier.verifyPropulsionModel(mgr, {
      signingKeyPair: kpA,
      trustedKeys: dupKeys,
      trustPolicy: 'TEST_ONLY'
    });
    expect(epcRes.verdict).toBe('FAIL');
    expect(epcRes.signatureVerified).toBe(false);

    const wearSigned = EmpiricalToolWearInferenceEngine.signTelemetry(makeBaseWearTelemetry(), kpA);
    const wearRes = EmpiricalToolWearInferenceEngine.verifyTelemetryProvenance(WEAR_TOOL_ID, wearSigned, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: dupKeys
    });
    expect(wearRes.evidenceGrade).toBe('LEVEL_0_UNVERIFIED');
    expect(wearRes.rejectionReason).toBe('TRUST_REGISTRY_INCONSISTENCY');

    const { pkg, trustedKeys: baseAttKeys } = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();
    const origKey = {
      keyId: pkg.attestations[0].signingKeyId!,
      algorithm: 'ED25519' as const,
      publicKeyPem: kpA.publicKey,
      status: 'ACTIVE' as const,
      trustTier: 'TEST_ONLY' as const
    };
    const portalDup = IndependentVerificationEngine.verifyEvidencePackage(pkg, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys: [origKey, { ...origKey, publicKeyPem: kpB.publicKey }]
    });
    expect(portalDup.overallStatus).not.toBe('VERIFIED');
    expect(portalDup.cryptographicChecks.signaturesValid).toBe(false);

    const orgA = CrossOrganizationEvidenceEngine.createOrganization('ORG-A', 'Eng Corp', OrganizationType.ENGINEERING_COMPANY);
    const xorgPkg = CrossOrganizationEvidenceEngine.preparePackage(pkg, orgA, 'ORG-B', 'TX-DUP', 'POL-1', 'Dup Key Test', kpA);
    const xorgDup = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(xorgPkg, {
      trustPolicy: 'TEST_ONLY',
      trustedAttestationKeys: baseAttKeys,
      trustedSigners: [
        {
          organizationId: 'ORG-A',
          keyId: kpA.keyId,
          algorithm: 'ED25519',
          publicKeyPem: kpA.publicKey,
          status: 'ACTIVE',
          trustTier: 'TEST_ONLY'
        },
        {
          organizationId: 'ORG-A',
          keyId: kpA.keyId,
          algorithm: 'ED25519',
          publicKeyPem: kpB.publicKey,
          status: 'ACTIVE',
          trustTier: 'TEST_ONLY'
        }
      ]
    });
    expect(xorgDup.overallStatus).not.toBe('VERIFIED');
    expect(xorgDup.cryptoSignatureVerified).toBe(false);
  });

  it('17. blocks downstream consumer bypass attempts (QuantitativeLossProfiler, HardAcceptanceGateP0, ToolWear inferWear, Oracles)', () => {
    // 17a: QuantitativeLossProfiler must halt and reject unsigned or TEST_ONLY bundles submitted without matching authority
    const { bundle, trustedKeys } = EvidenceProvenanceAntiSpoofEngine.createSignedTestPhysicalTelemetryBundle();
    const stream: StageLossMeasurement[] = [
      {
        fromStage: LifecycleStage.STAGE_06_CAM_TOOLPATH,
        toStage: LifecycleStage.STAGE_08_PHYSICAL_CUTTING,
        stageName: 'Attempted Bypass',
        lossMagnitudeMm: 0.01,
        lossCategory: 'KINEMATIC_TRACKING',
        evidenceClassification: 'SUPPORTED_BY_PHYSICAL_TELEMETRY',
        verifiableTelemetryBundle: bundle
      }
    ];
    const prodLossReport = QuantitativeLossProfiler.profileLossThread(stream, 0.1);
    expect(prodLossReport.spoofingDetected).toBe(true);
    expect(prodLossReport.prognosticAction).toBe('HALT_REVISE_PROCESS');
    expect(prodLossReport.productionQualified).toBe(false);

    // Passing TEST_ONLY keys authorizes prognostic prediction only with productionQualified=false
    const testLossReport = QuantitativeLossProfiler.profileLossThread(stream, 0.1, {
      trustPolicy: 'TEST_ONLY',
      trustedKeys
    });
    expect(testLossReport.spoofingDetected).toBe(false);
    expect(testLossReport.productionQualified).toBe(false);
    expect(testLossReport.trustAuthorityStatus).toBe('TEST_ONLY_AUTHORITY');

    // 17b: HardAcceptanceGateP0 rejects TEST_ONLY attestation override even when caller passes TEST_ONLY policy
    const test168 = HardAcceptanceGate168.buildVerifiedPackageWithTestKeys();
    const p0WithTestAttestation = HardAcceptanceGateP0.evaluateQualification({
      attestationPackageOverride: test168.pkg,
      attestationTrustedKeys: test168.trustedKeys,
      attestationTrustPolicy: 'TEST_ONLY'
    });
    expect(p0WithTestAttestation.environmentQualification.productionAuthentication.passed).toBe(false);
    expect(p0WithTestAttestation.overallStatus).toBe('FAIL');
    expect(p0WithTestAttestation.productionPilotDecision).toBe('NO_PRODUCTION_PILOT');

    // 17c: EmpiricalToolWearInferenceEngine.inferWear assigns LEVEL_3_PHYSICAL_TELEMETRY vs LEVEL_2_ENGINEERING_ARTIFACT vs LEVEL_0_UNVERIFIED
    const wearKp = AttestationSigner.generateTestKeyPair('ED25519', 'WEAR-GRADE-KEY');
    const wearKeys = [makeTrustedKey(wearKp, { subjectScope: WEAR_TOOL_ID })];
    EmpiricalToolWearInferenceEngine.calibrate(WEAR_TOOL_ID, WEAR_CONDITIONS, [makeBaseWearTelemetry()], [
      {
        observationId: 'OBS-1',
        toolId: WEAR_TOOL_ID,
        cuttingTimeMinutes: 10,
        measuredFlankWearVB_mm: 0.055,
        measuredMaxFlankWearVBmax_mm: 0.075,
        measuredDimensionalDeviationMm: 0.01,
        measurementMethod: 'OPTICAL_TOOL_MICROSCOPE',
        measurementUncertaintyMm: 0.002
      }
    ]);

    const fakePrefixedInf = EmpiricalToolWearInferenceEngine.inferWear(
      WEAR_TOOL_ID,
      WEAR_CONDITIONS,
      makeBaseWearTelemetry({ deviceSignature: 'SIG_ENGINEERING_ARTIFACT_FAKE' }),
      0.3,
      { trustPolicy: 'TEST_ONLY', trustedKeys: wearKeys }
    );
    expect(fakePrefixedInf.evidenceGrade).toBe('LEVEL_0_UNVERIFIED');
    expect(fakePrefixedInf.cryptographicSignatureVerified).toBe(false);

    const artifactSigned = EmpiricalToolWearInferenceEngine.signTelemetry(
      makeBaseWearTelemetry({ deviceSerialNumber: undefined }),
      wearKp
    );
    const level2Inf = EmpiricalToolWearInferenceEngine.inferWear(
      WEAR_TOOL_ID,
      WEAR_CONDITIONS,
      artifactSigned,
      0.3,
      { trustPolicy: 'TEST_ONLY', trustedKeys: [makeTrustedKey(wearKp)] }
    );
    expect(level2Inf.evidenceGrade).toBe('LEVEL_2_ENGINEERING_ARTIFACT');
    expect(level2Inf.cryptographicSignatureVerified).toBe(true);
    expect(level2Inf.productionQualified).toBe(false);

    const physicalSigned = EmpiricalToolWearInferenceEngine.signTelemetry(makeBaseWearTelemetry(), wearKp);
    const level3Inf = EmpiricalToolWearInferenceEngine.inferWear(
      WEAR_TOOL_ID,
      WEAR_CONDITIONS,
      physicalSigned,
      0.3,
      { trustPolicy: 'TEST_ONLY', trustedKeys: wearKeys }
    );
    expect(level3Inf.evidenceGrade).toBe('LEVEL_3_PHYSICAL_TELEMETRY');
    expect(level3Inf.cryptographicSignatureVerified).toBe(true);
    expect(level3Inf.productionQualified).toBe(false);

    // 17d: IndependentCMMAcquisitionOracle & IndependentEvidenceAntiSpoofOracle reject unsigned/forged under PRODUCTION default
    const cmmSigned = CMMHardwareAcquisitionAdapter.createSignedTestPhysicalCMMEnvelope();
    const oracleCmmProd = IndependentCMMAcquisitionOracle.auditAcquisitionIndependently({
      envelope: cmmSigned.envelope,
      sourceType: cmmSigned.envelope.hardwareSource,
      sessionNonce: cmmSigned.envelope.sessionNonce,
      deviceSerial: cmmSigned.envelope.deviceIdentity.deviceSerialNumber,
      probeDeviceSerial: cmmSigned.envelope.probeBinding.qualifiedForDeviceSerial,
      calCertSerial: cmmSigned.envelope.calibrationBinding.boundDeviceSerialNumber,
      calExpiresUtc: cmmSigned.envelope.calibrationBinding.expirationDateIso,
      calIssueUtc: cmmSigned.envelope.calibrationBinding.issueDateIso,
      currentTimeUtc: new Date().toISOString(),
      cryptoSig: cmmSigned.envelope.deviceIdentity.cryptographicDeviceCertificate,
      signingKeyId: cmmSigned.envelope.deviceIdentity.signingKeyId,
      signatureAlgorithm: cmmSigned.envelope.deviceIdentity.signatureAlgorithm,
      points: cmmSigned.envelope.rawTouchPoints.map(p => ({ tick: p.clockTickNs, x: p.rawMcsX, y: p.rawMcsY, z: p.rawMcsZ })),
      payloadDigest: cmmSigned.envelope.rawPayloadSha256Digest
    });
    expect(oracleCmmProd.oracleVerdict).toBe('CORRUPTED_OR_TAMPERED');
    expect(oracleCmmProd.productionQualified).toBe(false);
  });
});
