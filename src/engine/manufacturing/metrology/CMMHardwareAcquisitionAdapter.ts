/**
 * SECP-POST-007 PHASE 3 — WP-PHY-01
 * CMM Hardware Acquisition Adapter (I++ DME & Hardware Boundary Engine)
 *
 * Bridges physical CMM communications to the Canonical Physical Telemetry Envelope.
 * Enforces hardware connection provenance, prevents replay attacks, checks device
 * identity bindings, recomputes canonical SHA-256 digests, and verifies genuine
 * asymmetric cryptographic signatures (ED25519 / ECDSA-P256-SHA256) against
 * explicitly configured trusted hardware keys.
 *
 * Strictly forbids SIG_HW_* prefix shortcuts and defaults to fail-closed PRODUCTION policy.
 */

import * as crypto from 'crypto';
import {
  CanonicalCMMTelemetryEnvelope,
  CMMEnvelopeValidationResult,
  HardwareVerificationOptions,
  RawCMMTouchPoint
} from "./CMMPhysicalAcquisitionEnvelope";
import {
  VerifiablePhysicalTelemetryBundle,
  EvidenceProvenanceAntiSpoofEngine
} from "../../digital_thread/EvidenceProvenanceAntiSpoofEngine";
import { CanonicalSerializer } from "../../serialization/CanonicalSerializer";
import { AttestationSigner } from "../../attestation/AttestationSigner";
import { SigningKeyPair } from "../../attestation/types";
import {
  PortalTrustAuthorityStatus,
  PortalTrustedKey,
  PortalTrustPolicy
} from "../../verification/portal/types";

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const HEX_SIG_REGEX = /^[0-9a-f]+$/i;
const SUPPORTED_ASYMMETRIC_ALGS = new Set(['ED25519', 'ECDSA-P256-SHA256']);

export interface ActiveSessionContext {
  sessionId: string;
  sessionNonce: string;
  expectedDeviceSerial: string;
  startedAtMs: number;
  maxSessionWindowMs: number;
}

export class CMMHardwareAcquisitionAdapter {
  private static registeredNonces: Set<string> = new Set();

  public static resetNonceRegistry(): void {
    this.registeredNonces.clear();
  }

  public static computeRawPayloadSha256(
    envelope: Pick<
      CanonicalCMMTelemetryEnvelope,
      'acquisitionSessionId' | 'sessionNonce' | 'acquisitionStartUtc' | 'acquisitionEndUtc' | 'rawTouchPoints'
    > & { deviceIdentity: Pick<CanonicalCMMTelemetryEnvelope['deviceIdentity'], 'deviceSerialNumber' | 'hardwareMacOrBusAddress'> }
  ): string {
    const canonical = CanonicalSerializer.serialize({
      acquisitionSessionId: envelope.acquisitionSessionId,
      sessionNonce: envelope.sessionNonce,
      acquisitionStartUtc: envelope.acquisitionStartUtc,
      acquisitionEndUtc: envelope.acquisitionEndUtc,
      deviceSerialNumber: envelope.deviceIdentity.deviceSerialNumber,
      hardwareMacOrBusAddress: envelope.deviceIdentity.hardwareMacOrBusAddress,
      rawTouchPoints: envelope.rawTouchPoints
    }).canonicalString;
    return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
  }

  public static computeDeviceAttestationHash(envelope: CanonicalCMMTelemetryEnvelope): string {
    const canonical = CanonicalSerializer.serialize({
      envelopeVersion: envelope.envelopeVersion,
      hardwareSource: envelope.hardwareSource,
      acquisitionSessionId: envelope.acquisitionSessionId,
      sessionNonce: envelope.sessionNonce,
      acquisitionStartUtc: envelope.acquisitionStartUtc,
      acquisitionEndUtc: envelope.acquisitionEndUtc,
      deviceIdentity: {
        manufacturer: envelope.deviceIdentity.manufacturer,
        model: envelope.deviceIdentity.model,
        deviceSerialNumber: envelope.deviceIdentity.deviceSerialNumber,
        controllerFirmwareVersion: envelope.deviceIdentity.controllerFirmwareVersion,
        hardwareMacOrBusAddress: envelope.deviceIdentity.hardwareMacOrBusAddress
      },
      probeBinding: envelope.probeBinding,
      calibrationBinding: envelope.calibrationBinding,
      rawPayloadSha256Digest: envelope.rawPayloadSha256Digest
    }).canonicalString;
    return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
  }

  /**
   * Validates a canonical CMM telemetry envelope against physical authenticity criteria.
   * Defaults strictly to PRODUCTION policy (fails closed when PRODUCTION_PKI is unavailable).
   */
  public static validateEnvelope(
    envelope: CanonicalCMMTelemetryEnvelope,
    currentTimeIso: string = new Date().toISOString(),
    sessionContext?: ActiveSessionContext,
    trustOptions?: HardwareVerificationOptions
  ): CMMEnvelopeValidationResult {
    const violations: string[] = [];
    const trustPolicy: PortalTrustPolicy = trustOptions?.trustPolicy || 'PRODUCTION';
    const trustedKeys: readonly PortalTrustedKey[] = trustOptions?.trustedKeys || [];
    const defaultAuthorityStatus: PortalTrustAuthorityStatus =
      trustPolicy === 'TEST_ONLY' && trustedKeys.length > 0
        ? 'TEST_ONLY_AUTHORITY'
        : 'PRODUCTION_AUTHORITY_UNAVAILABLE';

    const makeFail = (
      rejectionReason: CMMEnvelopeValidationResult['rejectionReason'],
      digestTag: string,
      cryptoVerified = false,
      signerTrusted = false,
      authorityStatus: PortalTrustAuthorityStatus = defaultAuthorityStatus
    ): CMMEnvelopeValidationResult => ({
      isValid: false,
      sourceClassification: envelope.hardwareSource,
      eligibleForPhysicalTelemetryTier: false,
      cryptoSignatureVerified: cryptoVerified,
      signerTrustVerified: signerTrusted,
      productionQualified: false,
      trustAuthorityStatus: authorityStatus,
      rejectionReason,
      violations,
      auditDigest: crypto.createHash('sha256').update(`${digestTag}:${envelope.acquisitionSessionId}:${violations.join('|')}`).digest('hex')
    });

    // 1. SOURCE CLASSIFICATION GATE
    if (envelope.hardwareSource === "SIMULATOR_STAND_IN" || envelope.hardwareSource === "OFFLINE_PLAYBACK_FILE") {
      violations.push(`SOURCE_RULE: Envelope source is marked as '${envelope.hardwareSource}', not physical hardware`);
      return makeFail("SIMULATOR_SOURCE_RESTRICTED", "SIMULATOR_BLOCKED");
    }

    // 2. REPLAY ATTACK GATE (Session Nonce & Window Freshness)
    if (this.registeredNonces.has(envelope.sessionNonce)) {
      violations.push(`REPLAY_RULE: Session nonce '${envelope.sessionNonce}' has already been processed (Replay Attack Detected)`);
      return makeFail("STALE_REPLAY_DETECTED", "REPLAY_REJECTED");
    }

    const nowMs = Date.parse(currentTimeIso);
    const endMs = Date.parse(envelope.acquisitionEndUtc);
    const startMs = Date.parse(envelope.acquisitionStartUtc);

    let nonFatalReason: CMMEnvelopeValidationResult['rejectionReason'] | undefined;
    const setNonFatal = (reason: NonNullable<CMMEnvelopeValidationResult['rejectionReason']>, msg: string) => {
      if (!nonFatalReason) nonFatalReason = reason;
      violations.push(msg);
    };

    if (sessionContext) {
      if (envelope.sessionNonce !== sessionContext.sessionNonce) {
        setNonFatal("STALE_REPLAY_DETECTED", "REPLAY_RULE: Envelope session nonce does not match active acquisition context");
      }
      if (envelope.deviceIdentity.deviceSerialNumber !== sessionContext.expectedDeviceSerial) {
        setNonFatal("HARDWARE_IDENTITY_MISMATCH", `IDENTITY_RULE: Expected device serial '${sessionContext.expectedDeviceSerial}', received '${envelope.deviceIdentity.deviceSerialNumber}'`);
      }
      if (!Number.isFinite(nowMs) || nowMs - sessionContext.startedAtMs > sessionContext.maxSessionWindowMs) {
        setNonFatal("STALE_REPLAY_DETECTED", "REPLAY_RULE: Acquisition session window has expired");
      }
    }

    if (!Number.isFinite(nowMs) || isNaN(endMs) || isNaN(startMs) || startMs > endMs) {
      setNonFatal("STALE_REPLAY_DETECTED", "TIMING_RULE: Invalid acquisition timestamp interval");
    } else if (nowMs - endMs > 86400000 * 7) {
      setNonFatal("STALE_REPLAY_DETECTED", "REPLAY_RULE: Capture is stale (older than active processing window)");
    }

    // 3. HARDWARE IDENTITY CONSISTENCY GATE
    const devSerial = envelope.deviceIdentity.deviceSerialNumber;
    if (!devSerial || devSerial.trim().length === 0) {
      setNonFatal("HARDWARE_IDENTITY_MISMATCH", "IDENTITY_RULE: Missing device serial number");
    }

    if (envelope.probeBinding.qualifiedForDeviceSerial !== devSerial) {
      violations.push(`IDENTITY_RULE: Probe is qualified for '${envelope.probeBinding.qualifiedForDeviceSerial}' but mounted on '${devSerial}'`);
      return makeFail("HARDWARE_IDENTITY_MISMATCH", "IDENTITY_MISMATCH");
    }

    // 4. CALIBRATION BINDING & EXPIRATION GATE
    if (envelope.calibrationBinding.boundDeviceSerialNumber !== devSerial) {
      violations.push(`CALIBRATION_RULE: Calibration certificate '${envelope.calibrationBinding.certificateId}' is bound to serial '${envelope.calibrationBinding.boundDeviceSerialNumber}', not '${devSerial}'`);
      return makeFail("CALIBRATION_IDENTITY_MISMATCH", "CAL_MISMATCH");
    }

    const calExpMs = Date.parse(envelope.calibrationBinding.expirationDateIso);
    if (!Number.isFinite(nowMs) || isNaN(calExpMs) || nowMs > calExpMs) {
      violations.push(`CALIBRATION_RULE: Calibration certificate expired on ${envelope.calibrationBinding.expirationDateIso}`);
      return makeFail("CALIBRATION_EXPIRED", "CAL_EXPIRED");
    }

    // 5. RAW PAYLOAD ENTROPY, MONOTONICITY & CANONICAL SHA-256 INTEGRITY
    const pts = envelope.rawTouchPoints;
    if (!pts || pts.length < 3) {
      setNonFatal("TAMPERED_PAYLOAD_DIGEST", "PAYLOAD_RULE: Insufficient raw touch points (<3 points)");
    } else {
      for (let i = 1; i < pts.length; i++) {
        if (pts[i].clockTickNs <= pts[i - 1].clockTickNs) {
          setNonFatal("TAMPERED_PAYLOAD_DIGEST", "PAYLOAD_RULE: Non-monotonic clock ticks in raw touches");
          break;
        }
      }

      const xVals = pts.map(p => p.rawMcsX);
      const meanX = xVals.reduce((a, b) => a + b, 0) / xVals.length;
      const varX = xVals.reduce((acc, v) => acc + (v - meanX) * (v - meanX), 0) / xVals.length;

      if (varX === 0) {
        violations.push("PAYLOAD_RULE: Zero variance in raw touch points (flatline mock detected)");
        return makeFail("ZERO_VARIANCE_FLATLINE", "ZERO_VARIANCE_FLATLINE");
      }
    }

    let recomputedPayloadDigest = '';
    let attestationDigest = '';
    try {
      recomputedPayloadDigest = this.computeRawPayloadSha256(envelope);
      attestationDigest = this.computeDeviceAttestationHash(envelope);
    } catch {
      violations.push("PAYLOAD_RULE: Envelope contains non-canonicalizable telemetry values");
      return makeFail("TAMPERED_PAYLOAD_DIGEST", "NON_CANONICAL_PAYLOAD");
    }

    if (
      !SHA256_HEX_REGEX.test(envelope.rawPayloadSha256Digest) ||
      envelope.rawPayloadSha256Digest !== recomputedPayloadDigest
    ) {
      violations.push("PAYLOAD_RULE: Raw payload SHA-256 digest does not match recomputed canonical payload digest");
      return makeFail("TAMPERED_PAYLOAD_DIGEST", "TAMPERED_PAYLOAD_DIGEST");
    }

    // 6. REAL ASYMMETRIC HARDWARE SIGNATURE & SIGNER TRUST GATE (NO SIG_HW_* PREFIX SHORTCUTS)
    const sig = envelope.deviceIdentity.cryptographicDeviceCertificate;
    const alg = envelope.deviceIdentity.signatureAlgorithm;
    const keyId = envelope.deviceIdentity.signingKeyId;

    if (!sig || sig === 'UNSIGNED_NO_PKI_AUTHORITY') {
      const noProd = trustPolicy === 'PRODUCTION' && trustedKeys.length === 0;
      violations.push(
        noProd
          ? "CRYPTO_RULE: Device attestation is unsigned and PRODUCTION_PKI trust authority is unavailable"
          : "CRYPTO_RULE: Missing hardware cryptographic signature"
      );
      return makeFail(noProd ? "PRODUCTION_AUTHORITY_UNAVAILABLE" : "UNAUTHENTICATED_HARDWARE_SIGNATURE", "UNSIGNED_DEVICE");
    }

    if (sig.startsWith('SIG_') || !HEX_SIG_REGEX.test(sig) || sig.length < 128) {
      violations.push("CRYPTO_RULE: Rejected prefix-based, mock, or malformed hardware signature");
      return makeFail("UNAUTHENTICATED_HARDWARE_SIGNATURE", "MALFORMED_SIG");
    }

    if (!alg || !SUPPORTED_ASYMMETRIC_ALGS.has(alg)) {
      violations.push(`CRYPTO_RULE: Unsupported or downgraded signature algorithm '${String(alg)}'`);
      return makeFail("UNSUPPORTED_ALGORITHM", "UNSUPPORTED_ALG");
    }

    if (!keyId) {
      violations.push("CRYPTO_RULE: Signed device attestation missing signingKeyId");
      return makeFail("UNAUTHENTICATED_HARDWARE_SIGNATURE", "MISSING_KEY_ID");
    }

    const matchingKeys = trustedKeys.filter(k => k.keyId === keyId);
    if (matchingKeys.length > 1) {
      violations.push(`TRUST_RULE: Trust registry inconsistency detected for keyId '${keyId}'`);
      return makeFail("UNKNOWN_SIGNER", "DUPLICATE_TRUST_KEY");
    }

    const trustedKey = matchingKeys[0];
    if (!trustedKey) {
      const noProd = trustPolicy === 'PRODUCTION' && trustedKeys.length === 0;
      violations.push(
        noProd
          ? "TRUST_RULE: PRODUCTION_PKI authority unavailable to verify hardware device signature"
          : `TRUST_RULE: Unknown or untrusted hardware signer key '${keyId}'`
      );
      return makeFail(noProd ? "PRODUCTION_AUTHORITY_UNAVAILABLE" : "UNKNOWN_SIGNER", "UNTRUSTED_KEY");
    }

    if (trustedKey.algorithm !== alg) {
      violations.push(`TRUST_RULE: Algorithm mismatch between envelope (${alg}) and key (${trustedKey.algorithm})`);
      return makeFail("UNSUPPORTED_ALGORITHM", "ALG_MISMATCH", false, false, trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY');
    }

    const keyExpMs = trustedKey.expiresAt !== undefined ? Date.parse(trustedKey.expiresAt) : Infinity;
    const keyExpired = trustedKey.expiresAt !== undefined && (!Number.isFinite(keyExpMs) || keyExpMs <= nowMs);
    if (trustedKey.status !== 'ACTIVE' || keyExpired) {
      violations.push(`TRUST_RULE: Hardware signer key '${trustedKey.keyId}' is ${keyExpired ? 'EXPIRED' : trustedKey.status}`);
      return makeFail("KEY_REVOKED_OR_EXPIRED", "KEY_REVOKED_EXPIRED", false, false, trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY');
    }

    if (trustedKey.subjectScope && trustedKey.subjectScope !== devSerial) {
      violations.push(`TRUST_RULE: Signer key '${trustedKey.keyId}' scope '${trustedKey.subjectScope}' does not authorize device serial '${devSerial}'`);
      return makeFail("SUBJECT_SCOPE_MISMATCH", "SCOPE_MISMATCH", false, false, trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY');
    }

    const sigVerified = AttestationSigner.verifySignature(
      attestationDigest,
      sig,
      keyId,
      alg,
      { [trustedKey.keyId]: trustedKey.publicKeyPem }
    );

    if (sigVerified !== true) {
      violations.push("CRYPTO_RULE: Asymmetric hardware signature verification failed against canonical envelope digest");
      return makeFail("UNAUTHENTICATED_HARDWARE_SIGNATURE", "INVALID_CRYPTO_SIG", false, false, trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY');
    }

    if (trustPolicy === 'PRODUCTION' && trustedKey.trustTier !== 'PRODUCTION_PKI') {
      violations.push("TRUST_RULE: Cryptographic signature is valid under TEST_ONLY key, but PRODUCTION policy requires PRODUCTION_PKI");
      return makeFail("TEST_ONLY_AUTHORITY_REJECTED", "TEST_ONLY_IN_PROD", true, false, 'PRODUCTION_AUTHORITY_UNAVAILABLE');
    }

    if (violations.length > 0) {
      return makeFail(
        nonFatalReason ?? "HARDWARE_IDENTITY_MISMATCH",
        "VIOLATIONS",
        true,
        true,
        trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY'
      );
    }

    // Register nonce only upon full verification success
    this.registeredNonces.add(envelope.sessionNonce);

    const authorityStatus: PortalTrustAuthorityStatus =
      trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY';
    const productionQualified = trustedKey.trustTier === 'PRODUCTION_PKI';

    return {
      isValid: true,
      sourceClassification: envelope.hardwareSource,
      eligibleForPhysicalTelemetryTier: true,
      cryptoSignatureVerified: true,
      signerTrustVerified: true,
      productionQualified,
      trustAuthorityStatus: authorityStatus,
      violations,
      auditDigest: crypto.createHash('sha256').update(`VERIFIED:${attestationDigest}:${authorityStatus}`).digest('hex')
    };
  }

  /**
   * Adapts a CMM envelope into a VerifiablePhysicalTelemetryBundle.
   * When an explicit asymmetric SigningKeyPair is supplied, signs the canonical bundle digest;
   * otherwise preserves UNSIGNED_NO_PKI_AUTHORITY so fail-closed checks are never bypassed.
   */
  public static toVerifiablePhysicalTelemetryBundle(
    envelope: CanonicalCMMTelemetryEnvelope,
    signingKeyPair?: SigningKeyPair
  ): VerifiablePhysicalTelemetryBundle {
    const rawSamplePoints = envelope.rawTouchPoints.map((pt, idx) => ({
      timestampOffsetMs: idx * 5.0,
      channelValues: {
        touchPositionX_Mm: pt.rawMcsX,
        touchPositionY_Mm: pt.rawMcsY,
        touchPositionZ_Mm: pt.rawMcsZ,
        triggerForce_mN: pt.triggerForceMillinewtons,
        temperatureDegC: pt.temperatureDegC
      }
    }));

    const baseBundle: VerifiablePhysicalTelemetryBundle = {
      attestation: {
        hardwareDeviceId: envelope.deviceIdentity.model,
        hardwareModel: envelope.deviceIdentity.model,
        deviceSerialNumber: envelope.deviceIdentity.deviceSerialNumber,
        busOrMacAddress: envelope.deviceIdentity.hardwareMacOrBusAddress,
        hardwareFirmwareVersion: envelope.deviceIdentity.controllerFirmwareVersion,
        cryptographicDeviceSignature: 'UNSIGNED_NO_PKI_AUTHORITY',
        signatureAlgorithm: 'NONE'
      },
      calibration: {
        certificateId: envelope.calibrationBinding.certificateId,
        accreditedLaboratory: envelope.calibrationBinding.accreditedLaboratory,
        issueDateIso: envelope.calibrationBinding.issueDateIso,
        expirationDateIso: envelope.calibrationBinding.expirationDateIso,
        expandedUncertaintyK2Mm: envelope.calibrationBinding.uncertaintyK2Mm
      },
      rawPacket: {
        packetSequenceNumber: 1,
        hardwareClockTickNs: envelope.rawTouchPoints[0]?.clockTickNs || 1727078400000000000,
        samplingFrequencyHz: 200,
        rawSamplePoints,
        rawBinarySha256Digest: ''
      },
      machineId: envelope.deviceIdentity.model,
      workOffsetId: "PCS_ALIGNMENT_DATUM_A_B_C",
      activeProgramHash: crypto.createHash('sha256').update(`CMM_INSPECT:${envelope.acquisitionSessionId}`).digest('hex'),
      captureTimestampIso: envelope.acquisitionStartUtc
    };

    baseBundle.rawPacket.rawBinarySha256Digest = EvidenceProvenanceAntiSpoofEngine.computeRawPacketSha256(baseBundle.rawPacket);
    if (signingKeyPair) {
      EvidenceProvenanceAntiSpoofEngine.signTelemetryBundleInPlace(baseBundle, signingKeyPair);
    }

    return baseBundle;
  }

  /**
   * Signs an unsigned CMM envelope with an asymmetric key pair (ED25519 / ECDSA-P256-SHA256)
   * over its recomputed canonical payload and device attestation digests.
   */
  public static signEnvelopeWithKeyPair(
    envelope: CanonicalCMMTelemetryEnvelope,
    signingKeyPair: SigningKeyPair
  ): CanonicalCMMTelemetryEnvelope {
    if (!SUPPORTED_ASYMMETRIC_ALGS.has(signingKeyPair.algorithm)) {
      throw new Error(`UNSUPPORTED_SIGNING_ALGORITHM: Expected ED25519 or ECDSA-P256-SHA256, got '${signingKeyPair.algorithm}'.`);
    }
    const updated: CanonicalCMMTelemetryEnvelope = {
      ...envelope,
      deviceIdentity: { ...envelope.deviceIdentity }
    };
    updated.rawPayloadSha256Digest = this.computeRawPayloadSha256(updated);
    const attestationDigest = this.computeDeviceAttestationHash(updated);
    const sigRes = AttestationSigner.sign(attestationDigest, signingKeyPair);
    if (sigRes.status !== 'AVAILABLE' || !sigRes.signature) {
      throw new Error(`SIGNING_FAILED: Could not sign CMM envelope with key '${signingKeyPair.keyId}'.`);
    }
    updated.deviceIdentity.cryptographicDeviceCertificate = sigRes.signature;
    updated.deviceIdentity.signingKeyId = sigRes.signingKeyId;
    updated.deviceIdentity.signatureAlgorithm = signingKeyPair.algorithm as 'ED25519' | 'ECDSA-P256-SHA256';
    return updated;
  }

  /**
   * Builds a TEST_ONLY signed physical CMM envelope using an ephemeral ED25519 keypair.
   * Never qualifies as PRODUCTION_PKI.
   */
  public static createSignedTestPhysicalCMMEnvelope(
    overrides?: Partial<CanonicalCMMTelemetryEnvelope>
  ): {
    envelope: CanonicalCMMTelemetryEnvelope;
    trustedKeys: PortalTrustedKey[];
    signingKeyPair: SigningKeyPair;
  } {
    const unsigned = this.createGenuinePhysicalCMMEnvelope(overrides);
    const keyId = `TEST_CMM_ED25519_${unsigned.deviceIdentity.deviceSerialNumber}`;
    const signingKeyPair = AttestationSigner.generateTestKeyPair('ED25519', keyId);
    const signedEnvelope = this.signEnvelopeWithKeyPair(unsigned, signingKeyPair);
    const trustedKeys: PortalTrustedKey[] = [
      {
        keyId: signingKeyPair.keyId,
        algorithm: 'ED25519',
        publicKeyPem: signingKeyPair.publicKey,
        status: 'ACTIVE',
        trustTier: 'TEST_ONLY',
        subjectScope: unsigned.deviceIdentity.deviceSerialNumber
      }
    ];
    return { envelope: signedEnvelope, trustedKeys, signingKeyPair };
  }

  /**
   * Constructs a base physical CMM envelope with real canonical SHA-256 digests and
   * honest UNSIGNED_NO_PKI_AUTHORITY certificate (no mock SIG_HW_ fabrication).
   */
  public static createGenuinePhysicalCMMEnvelope(
    overrides?: Partial<CanonicalCMMTelemetryEnvelope>
  ): CanonicalCMMTelemetryEnvelope {
    const now = new Date();
    const startIso = new Date(now.getTime() - 120000).toISOString();
    const endIso = now.toISOString();

    const calIssue = new Date(now.getTime() - 60 * 86400000).toISOString();
    const calExp = new Date(now.getTime() + 305 * 86400000).toISOString();

    const serialNumber = "ZEISS_PRISMO_SN9941_2026";
    const sessionId = `SESS_CMM_${serialNumber}_${Date.now()}`;

    const rawTouchPoints: RawCMMTouchPoint[] = [
      { sequenceIndex: 1, clockTickNs: 1727078400000000000, rawMcsX: 120.4502, rawMcsY: 55.1203, rawMcsZ: 10.0021, approachI: 0, approachJ: 0, approachK: 1, temperatureDegC: 20.02, triggerForceMillinewtons: 150 },
      { sequenceIndex: 2, clockTickNs: 1727078400500000000, rawMcsX: 120.4518, rawMcsY: 75.3401, rawMcsZ: 10.0024, approachI: 0, approachJ: 0, approachK: 1, temperatureDegC: 20.03, triggerForceMillinewtons: 152 },
      { sequenceIndex: 3, clockTickNs: 1727078401000000000, rawMcsX: 140.2311, rawMcsY: 65.2205, rawMcsZ: 10.0019, approachI: 0, approachJ: 0, approachK: 1, temperatureDegC: 20.02, triggerForceMillinewtons: 149 },
      { sequenceIndex: 4, clockTickNs: 1727078401500000000, rawMcsX: 160.8894, rawMcsY: 55.0991, rawMcsZ: 10.0023, approachI: 0, approachJ: 0, approachK: 1, temperatureDegC: 20.04, triggerForceMillinewtons: 151 }
    ];

    const defaultEnv: CanonicalCMMTelemetryEnvelope = {
      envelopeVersion: "1.0-WP-PHY-01",
      hardwareSource: "PHYSICAL_CMM_DEVICE",
      readinessStatus: "CAPABILITY_READY_FOR_REAL_HARDWARE",
      executionStatus: "CAPABILITY_READY_FOR_REAL_HARDWARE",
      acquisitionSessionId: sessionId,
      sessionNonce: `NONCE_CMM_${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
      deviceIdentity: {
        manufacturer: "Carl Zeiss IMT GmbH",
        model: "PRISMO_navigator_9_12_7",
        deviceSerialNumber: serialNumber,
        controllerFirmwareVersion: "C99_FW_v4.88_SECURE",
        hardwareMacOrBusAddress: "00:0A:35:02:81:4A",
        cryptographicDeviceCertificate: "UNSIGNED_NO_PKI_AUTHORITY",
        signatureAlgorithm: "NONE"
      },
      probeBinding: {
        probeHeadId: "VAST_gold_active",
        stylusId: "STYLUS_RUBY_3MM_SN441",
        calibratedTipDiameterMm: 2.9998,
        qualificationCertificateId: "QUAL_VAST_2026_091",
        qualificationTimestampUtc: new Date(now.getTime() - 2 * 86400000).toISOString(),
        qualifiedForDeviceSerial: serialNumber
      },
      calibrationBinding: {
        certificateId: "DKD_K_01201_CAL_2026_88",
        accreditedLaboratory: "DAkkS",
        boundDeviceSerialNumber: serialNumber,
        issueDateIso: calIssue,
        expirationDateIso: calExp,
        volumetricAccuracyMpeE_Mm: 0.0012,
        uncertaintyK2Mm: 0.0008
      },
      coordinateTransform: {
        sourceFrame: "MACHINE_COORDINATE_SYSTEM_MCS",
        targetFrame: "PART_COORDINATE_SYSTEM_PCS",
        translationMm: { x: -120.0, y: -50.0, z: 0.0 },
        rotationMatrix3x3: [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1]
        ],
        alignmentDatumFeatureIds: ["PRIMARY_PLANE_A", "SECONDARY_LINE_B", "TERTIARY_POINT_C"]
      },
      acquisitionStartUtc: startIso,
      acquisitionEndUtc: endIso,
      rawTouchPoints,
      rawPayloadSha256Digest: "",
      rawHardwareArtifact: {
        hardware_manufacturer: "Carl Zeiss IMT GmbH",
        hardware_model: "PRISMO_navigator_9_12_7",
        hardware_serial: serialNumber,
        probe_serial: "STYLUS_RUBY_3MM_SN441",
        calibration_certificate_id: "DKD_K_01201_CAL_2026_88",
        calibration_artifact: {
          laboratory: "DAkkS_DE_01201",
          certificateHash: crypto.createHash('sha256').update(`CAL_CERT:DKD_K_01201_CAL_2026_88:${serialNumber}`).digest('hex'),
          validUntilIso: calExp,
          uncertaintyK2Mm: 0.0008
        },
        acquisition_timestamp: startIso,
        hardware_clock: 1727078400000000000,
        raw_measurement_payload: "RAW_TOUCH_STREAM_MCS",
        payload_sha256: "",
        session_id: sessionId,
        protocol: "I++_DME_V2.1",
        machine_identity: "ZEISS_PRISMO_CELL_04",
        coordinate_frame: "MACHINE_COORDINATE_SYSTEM_MCS",
        units: "MILLIMETERS_CELSIUS_NEWTONS",
        acquisition_log: [
          "I++ DME InitSession -> OK",
          "SetCoordSystem(MCS) -> OK",
          "SessionClosed cleanly"
        ]
      }
    };

    const merged: CanonicalCMMTelemetryEnvelope = {
      ...defaultEnv,
      ...overrides
    };
    const digest = this.computeRawPayloadSha256(merged);
    if (!overrides?.rawPayloadSha256Digest) {
      merged.rawPayloadSha256Digest = digest;
    }
    if (merged.rawHardwareArtifact) {
      merged.rawHardwareArtifact.payload_sha256 = merged.rawPayloadSha256Digest;
    }
    return merged;
  }

  public static createProtocolValidSimulatorEnvelope(): CanonicalCMMTelemetryEnvelope {
    const base = this.createGenuinePhysicalCMMEnvelope();
    return {
      ...base,
      hardwareSource: "SIMULATOR_STAND_IN",
      deviceIdentity: {
        ...base.deviceIdentity,
        model: "ZEISS_VIRTUAL_SIMULATOR_V7",
        deviceSerialNumber: "VIRTUAL_SIM_SN0000"
      },
      probeBinding: {
        ...base.probeBinding,
        qualifiedForDeviceSerial: "VIRTUAL_SIM_SN0000"
      },
      calibrationBinding: {
        ...base.calibrationBinding,
        boundDeviceSerialNumber: "VIRTUAL_SIM_SN0000"
      }
    };
  }
}
