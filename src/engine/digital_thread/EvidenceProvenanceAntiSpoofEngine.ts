/**
 * SECP-POST-007 PHASE 3 — PHASE3-LOSS-ACCOUNTING-003
 * Evidence Provenance & Causality Anti-Spoof Engine
 *
 * CORE INVARIANT:
 * Evidence classification (SYNTHETIC vs ARTIFACT vs PHYSICAL_TELEMETRY vs CAUSALLY_VALIDATED)
 * MUST NEVER BE ACCEPTED FROM CALLER DECLARATION OR PREFIX STRINGS (e.g. SIG_HW_*).
 * It is DERIVED FORENSICALLY from canonical SHA-256 recomputation, genuine asymmetric
 * cryptographic hardware attestation (ED25519 / ECDSA-P256-SHA256), explicit trusted
 * key verification, active calibration, monotonic hardware clocks, raw packet entropy,
 * and physical plausibility.
 */

import * as crypto from 'crypto';
import { LossEvidenceClassification } from "./QuantitativeLossProfiler";
import { CanonicalSerializer } from "../serialization/CanonicalSerializer";
import { AttestationSigner } from "../attestation/AttestationSigner";
import { SigningKeyPair } from "../attestation/types";
import type {
  PortalTrustAuthorityStatus,
  PortalTrustedKey,
  PortalTrustPolicy
} from "../verification/portal/types";

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const HEX_SIG_REGEX = /^[0-9a-f]+$/i;
const SUPPORTED_ASYMMETRIC_ALGS = new Set(['ED25519', 'ECDSA-P256-SHA256']);

export interface HardwareAttestationRecord {
  hardwareDeviceId: string;
  hardwareModel: string;
  deviceSerialNumber: string;
  busOrMacAddress: string;
  hardwareFirmwareVersion: string;
  cryptographicDeviceSignature: string; // Hex asymmetric signature (ED25519 / ECDSA-P256-SHA256) or UNSIGNED_NO_PKI_AUTHORITY
  signingKeyId?: string;
  signatureAlgorithm?: 'ED25519' | 'ECDSA-P256-SHA256' | 'NONE';
}

export interface MetrologyCalibrationCertificate {
  certificateId: string;
  accreditedLaboratory: "DAkkS" | "NIST_ACCREDITED" | "PTB_CAL_SERVICE" | "ISO17025_ACCREDITED";
  issueDateIso: string;
  expirationDateIso: string;
  expandedUncertaintyK2Mm: number;
}

export interface RawHardwareTelemetryPacket {
  packetSequenceNumber: number;
  hardwareClockTickNs: number;
  samplingFrequencyHz: number;
  rawSamplePoints: {
    timestampOffsetMs: number;
    channelValues: { [channelName: string]: number };
  }[];
  rawBinarySha256Digest: string;
}

export interface VerifiablePhysicalTelemetryBundle {
  attestation: HardwareAttestationRecord;
  calibration: MetrologyCalibrationCertificate;
  rawPacket: RawHardwareTelemetryPacket;
  machineId: string;
  workOffsetId: string;
  activeProgramHash: string;
  captureTimestampIso: string;
}

export interface AntiSpoofVerificationOptions {
  readonly trustPolicy?: PortalTrustPolicy;
  readonly trustedKeys?: readonly PortalTrustedKey[];
}

export interface AntiSpoofEvaluationResult {
  derivedEvidenceLevel: LossEvidenceClassification;
  antiSpoofStatus: "PASSED_VERIFIABLE_PHYSICAL" | "DERIVED_SYNTHETIC" | "EVIDENCE_SPOOFING_DETECTED";
  violations: string[];
  entropyScore: number;
  hardwareAuthenticityScore: number;
  cryptographicAttestationVerified: boolean;
  signerTrustVerified: boolean;
  productionQualified: boolean;
  trustAuthorityStatus: PortalTrustAuthorityStatus;
  calibrationValid: boolean;
  monotonicClockVerified: boolean;
  evaluationDigest: string;
}

export class EvidenceProvenanceAntiSpoofEngine {
  public static computeRawPacketSha256(rawPacket: Omit<RawHardwareTelemetryPacket, 'rawBinarySha256Digest'> & { rawBinarySha256Digest?: string }): string {
    const canonical = CanonicalSerializer.serialize({
      packetSequenceNumber: rawPacket.packetSequenceNumber,
      hardwareClockTickNs: rawPacket.hardwareClockTickNs,
      samplingFrequencyHz: rawPacket.samplingFrequencyHz,
      rawSamplePoints: rawPacket.rawSamplePoints
    }).canonicalString;
    return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
  }

  public static computeBundleAttestationHash(bundle: VerifiablePhysicalTelemetryBundle): string {
    const canonical = CanonicalSerializer.serialize({
      attestationIdentity: {
        hardwareDeviceId: bundle.attestation.hardwareDeviceId,
        hardwareModel: bundle.attestation.hardwareModel,
        deviceSerialNumber: bundle.attestation.deviceSerialNumber,
        busOrMacAddress: bundle.attestation.busOrMacAddress,
        hardwareFirmwareVersion: bundle.attestation.hardwareFirmwareVersion
      },
      calibration: bundle.calibration,
      rawPacket: {
        packetSequenceNumber: bundle.rawPacket.packetSequenceNumber,
        hardwareClockTickNs: bundle.rawPacket.hardwareClockTickNs,
        samplingFrequencyHz: bundle.rawPacket.samplingFrequencyHz,
        rawBinarySha256Digest: bundle.rawPacket.rawBinarySha256Digest
      },
      machineId: bundle.machineId,
      workOffsetId: bundle.workOffsetId,
      activeProgramHash: bundle.activeProgramHash,
      captureTimestampIso: bundle.captureTimestampIso
    }).canonicalString;
    return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
  }

  /**
   * Signs an existing bundle using an explicit asymmetric SigningKeyPair after recomputing canonical digests.
   */
  public static signTelemetryBundleInPlace(
    bundle: VerifiablePhysicalTelemetryBundle,
    signingKeyPair: SigningKeyPair
  ): VerifiablePhysicalTelemetryBundle {
    if (!SUPPORTED_ASYMMETRIC_ALGS.has(signingKeyPair.algorithm)) {
      throw new Error(`UNSUPPORTED_SIGNING_ALGORITHM: Expected ED25519 or ECDSA-P256-SHA256, got '${signingKeyPair.algorithm}'.`);
    }
    bundle.rawPacket.rawBinarySha256Digest = this.computeRawPacketSha256(bundle.rawPacket);
    const attestationHash = this.computeBundleAttestationHash(bundle);
    const sigRes = AttestationSigner.sign(attestationHash, signingKeyPair);
    if (sigRes.status !== 'AVAILABLE' || !sigRes.signature) {
      throw new Error(`SIGNING_FAILED: Could not sign physical telemetry bundle with key '${signingKeyPair.keyId}'.`);
    }
    bundle.attestation.cryptographicDeviceSignature = sigRes.signature;
    bundle.attestation.signingKeyId = sigRes.signingKeyId;
    bundle.attestation.signatureAlgorithm = signingKeyPair.algorithm as 'ED25519' | 'ECDSA-P256-SHA256';
    return bundle;
  }

  /**
   * Forensically inspects telemetry evidence and derives the true evidence classification.
   * Defaults strictly to PRODUCTION policy (fail-closed without PRODUCTION_PKI).
   */
  public static evaluateEvidence(
    bundle?: VerifiablePhysicalTelemetryBundle,
    callerClaimedLevel?: LossEvidenceClassification,
    currentTimeIso: string = new Date().toISOString(),
    options?: AntiSpoofVerificationOptions
  ): AntiSpoofEvaluationResult {
    const violations: string[] = [];
    const trustPolicy: PortalTrustPolicy = options?.trustPolicy || 'PRODUCTION';
    const trustedKeys: readonly PortalTrustedKey[] = options?.trustedKeys || [];
    const defaultAuthorityStatus: PortalTrustAuthorityStatus =
      trustPolicy === 'TEST_ONLY' && trustedKeys.length > 0
        ? 'TEST_ONLY_AUTHORITY'
        : 'PRODUCTION_AUTHORITY_UNAVAILABLE';

    if (!bundle) {
      if (callerClaimedLevel === "SUPPORTED_BY_PHYSICAL_TELEMETRY" || callerClaimedLevel === "CAUSALLY_VALIDATED") {
        violations.push("SPOOF_01: Caller claimed PHYSICAL_TELEMETRY but supplied zero hardware attestation bundle");
        return {
          derivedEvidenceLevel: "COMPUTED_FROM_SYNTHETIC_DATA",
          antiSpoofStatus: "EVIDENCE_SPOOFING_DETECTED",
          violations,
          entropyScore: 0.0,
          hardwareAuthenticityScore: 0.0,
          cryptographicAttestationVerified: false,
          signerTrustVerified: false,
          productionQualified: false,
          trustAuthorityStatus: defaultAuthorityStatus,
          calibrationValid: false,
          monotonicClockVerified: false,
          evaluationDigest: crypto.createHash('sha256').update(`SPOOF_NO_BUNDLE:${currentTimeIso}`).digest('hex')
        };
      }

      return {
        derivedEvidenceLevel: "COMPUTED_FROM_SYNTHETIC_DATA",
        antiSpoofStatus: "DERIVED_SYNTHETIC",
        violations: [],
        entropyScore: 0.0,
        hardwareAuthenticityScore: 0.0,
        cryptographicAttestationVerified: false,
        signerTrustVerified: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        calibrationValid: false,
        monotonicClockVerified: false,
        evaluationDigest: crypto.createHash('sha256').update(`HONEST_SYNTHETIC:${currentTimeIso}`).digest('hex')
      };
    }

    const { attestation, calibration, rawPacket } = bundle;
    let hwAuthScore = 1.0;

    // 1. HARDWARE ATTESTATION IDENTITY & BUS/MAC CHECK
    const hasIdentity = Boolean(attestation && attestation.hardwareDeviceId && attestation.deviceSerialNumber);
    if (!hasIdentity) {
      violations.push("SPOOF_02: Hardware attestation identity missing or malformed");
      hwAuthScore -= 0.5;
    }

    if (!attestation || !attestation.busOrMacAddress || attestation.busOrMacAddress.length < 8) {
      violations.push("SPOOF_04: Bus/MAC address missing or spoofed");
      hwAuthScore -= 0.2;
    }

    // 2. METROLOGY CALIBRATION CERTIFICATE VERIFICATION
    let calValid = false;
    const nowMs = Date.parse(currentTimeIso);
    if (!calibration || !calibration.certificateId) {
      violations.push("SPOOF_05: Missing metrology calibration certificate");
    } else {
      const expMs = Date.parse(calibration.expirationDateIso);
      const issueMs = Date.parse(calibration.issueDateIso);

      if (!Number.isFinite(nowMs) || isNaN(expMs) || isNaN(issueMs)) {
        violations.push("SPOOF_06: Calibration dates malformed");
      } else if (nowMs > expMs) {
        violations.push(`SPOOF_07: Calibration certificate EXPIRED on ${calibration.expirationDateIso}`);
      } else if (nowMs < issueMs) {
        violations.push("SPOOF_08: Calibration certificate post-dated (issued in future)");
      } else if (calibration.expandedUncertaintyK2Mm <= 0) {
        violations.push("SPOOF_09: Calibration uncertainty impossible (zero or negative)");
      } else {
        calValid = true;
      }
    }

    // 3. HARDWARE CLOCK & MONOTONIC SEQUENCE VERIFICATION
    let monotonicVerified = false;
    if (!rawPacket || rawPacket.packetSequenceNumber === undefined || rawPacket.hardwareClockTickNs === undefined) {
      violations.push("SPOOF_10: Raw packet header missing clock/sequence metadata");
    } else if (rawPacket.rawSamplePoints.length === 0) {
      violations.push("SPOOF_11: Raw packet contains zero sample points");
    } else {
      let isStrictlyMonotonic = true;
      for (let i = 1; i < rawPacket.rawSamplePoints.length; i++) {
        if (rawPacket.rawSamplePoints[i].timestampOffsetMs <= rawPacket.rawSamplePoints[i - 1].timestampOffsetMs) {
          isStrictlyMonotonic = false;
          break;
        }
      }
      if (!isStrictlyMonotonic) {
        violations.push("SPOOF_12: Packet timestamps are not strictly monotonic (time-jitter/reversal detected)");
      } else {
        monotonicVerified = true;
      }
    }

    // 4. PHYSICAL SAMPLING ENTROPY & NON-FLATLINE VERIFICATION
    let entropyScore = 0.0;
    if (rawPacket && rawPacket.rawSamplePoints.length >= 3) {
      const samples = rawPacket.rawSamplePoints;
      const values = samples.map(s => {
        const ch = Object.values(s.channelValues);
        return ch.length > 0 ? ch[0] : 0;
      });

      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      const variance = values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / values.length;

      if (variance === 0) {
        violations.push("SPOOF_13: Sensor telemetry is completely flatlined (zero variance mock detected)");
        entropyScore = 0.0;
      } else {
        entropyScore = Math.min(1.0, Math.sqrt(variance) / (Math.abs(mean) + 1e-6));
      }

      for (const s of samples) {
        for (const [k, v] of Object.entries(s.channelValues)) {
          if (k.toLowerCase().includes("force") && v < -0.1) {
            violations.push(`SPOOF_14: Impossible physical parameter (negative cutting force: ${v} N)`);
            break;
          }
          if ((k.toLowerCase().includes("power") || k.toLowerCase().includes("kw") || k.toLowerCase().includes("spindle")) && v < -0.01) {
            violations.push(`SPOOF_15: Impossible physical parameter (negative spindle power: ${v} kW)`);
            break;
          }
        }
      }
    } else {
      violations.push("SPOOF_16: Insufficient sample point count to verify physical entropy");
    }

    // 5. CANONICAL RAW BINARY SHA-256 INTEGRITY
    let rawDigestOk = false;
    if (!rawPacket || !rawPacket.rawBinarySha256Digest || !SHA256_HEX_REGEX.test(rawPacket.rawBinarySha256Digest)) {
      violations.push("SPOOF_17: Raw binary payload SHA-256 digest missing or malformed");
    } else {
      try {
        const recomputedPacketSha = this.computeRawPacketSha256(rawPacket);
        if (recomputedPacketSha !== rawPacket.rawBinarySha256Digest) {
          violations.push("SPOOF_17: Raw binary payload SHA-256 digest mismatch (tampered telemetry packet)");
        } else {
          rawDigestOk = true;
        }
      } catch {
        violations.push("SPOOF_17: Raw packet contains non-canonicalizable values");
      }
    }

    // 6. PROGRAM AND WORK OFFSET BINDING
    if (!bundle.machineId || !bundle.workOffsetId || !bundle.activeProgramHash) {
      violations.push("SPOOF_18: Telemetry bundle unbound from physical machine/offset/program");
    }

    // 7. ASYMMETRIC HARDWARE SIGNATURE & TRUST AUTHORITY VERIFICATION (NO SIG_HW_* PREFIX ACCEPTANCE)
    let cryptoVerified = false;
    let signerTrusted = false;
    let productionQualified = false;
    let authorityStatus: PortalTrustAuthorityStatus = defaultAuthorityStatus;

    const sig = attestation?.cryptographicDeviceSignature;
    const alg = attestation?.signatureAlgorithm;
    const keyId = attestation?.signingKeyId;

    if (!sig || sig === 'UNSIGNED_NO_PKI_AUTHORITY') {
      violations.push(
        trustPolicy === 'PRODUCTION' && trustedKeys.length === 0
          ? "SPOOF_03: Telemetry bundle is unsigned and PRODUCTION_PKI authority is unavailable"
          : "SPOOF_03: Missing hardware cryptographic signature"
      );
      hwAuthScore -= 0.5;
    } else if (sig.startsWith("SIG_") || !HEX_SIG_REGEX.test(sig) || sig.length < 128) {
      violations.push("SPOOF_03: Rejected prefix-only or malformed hardware cryptographic signature");
      hwAuthScore -= 0.5;
    } else if (!alg || !SUPPORTED_ASYMMETRIC_ALGS.has(alg)) {
      violations.push(`SPOOF_03: Unsupported or downgraded signature algorithm '${String(alg)}'`);
      hwAuthScore -= 0.5;
    } else if (!keyId) {
      violations.push("SPOOF_03: Signed hardware attestation missing signingKeyId");
      hwAuthScore -= 0.5;
    } else {
      const matchingKeys = trustedKeys.filter(k => k.keyId === keyId);
      if (matchingKeys.length > 1) {
        violations.push(`SPOOF_03: Trust registry inconsistency detected for keyId '${keyId}'`);
        hwAuthScore -= 0.5;
      } else if (!matchingKeys[0]) {
        violations.push(
          trustPolicy === 'PRODUCTION' && trustedKeys.length === 0
            ? "SPOOF_03: PRODUCTION_PKI authority unavailable to verify hardware attestation"
            : `SPOOF_03: Unknown or untrusted hardware signer key '${keyId}'`
        );
        hwAuthScore -= 0.5;
      } else {
        const key = matchingKeys[0];
        authorityStatus = key.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY';
        const keyExpMs = key.expiresAt !== undefined ? Date.parse(key.expiresAt) : Infinity;
        const keyExpired = !Number.isFinite(nowMs) || (key.expiresAt !== undefined && (!Number.isFinite(keyExpMs) || keyExpMs <= nowMs));

        if (key.algorithm !== alg) {
          violations.push(`SPOOF_03: Algorithm mismatch between attestation (${alg}) and key (${key.algorithm})`);
          hwAuthScore -= 0.5;
        } else if (key.status !== 'ACTIVE' || keyExpired) {
          violations.push(`SPOOF_03: Signer key '${key.keyId}' is ${keyExpired ? 'EXPIRED' : key.status}`);
          hwAuthScore -= 0.5;
        } else if (
          key.subjectScope &&
          key.subjectScope !== attestation.deviceSerialNumber &&
          key.subjectScope !== attestation.hardwareDeviceId
        ) {
          violations.push(`SPOOF_03: Signer key '${key.keyId}' scope '${key.subjectScope}' does not authorize device '${attestation.deviceSerialNumber}'`);
          hwAuthScore -= 0.5;
        } else if (hasIdentity && rawDigestOk) {
          try {
            const attestationDigest = this.computeBundleAttestationHash(bundle);
            const sigOk = AttestationSigner.verifySignature(
              attestationDigest,
              sig,
              keyId,
              alg,
              { [key.keyId]: key.publicKeyPem }
            );
            if (sigOk !== true) {
              violations.push("SPOOF_03: Asymmetric hardware signature verification failed against canonical bundle digest");
              hwAuthScore -= 0.5;
            } else {
              cryptoVerified = true;
              if (trustPolicy === 'PRODUCTION' && key.trustTier !== 'PRODUCTION_PKI') {
                authorityStatus = 'PRODUCTION_AUTHORITY_UNAVAILABLE';
                violations.push("SPOOF_03: Cryptographic signature uses TEST_ONLY authority which cannot qualify under PRODUCTION policy");
                hwAuthScore -= 0.5;
              } else {
                signerTrusted = true;
                productionQualified = key.trustTier === 'PRODUCTION_PKI';
              }
            }
          } catch {
            violations.push("SPOOF_03: Canonical serialization failure during hardware attestation check");
            hwAuthScore -= 0.5;
          }
        } else {
          hwAuthScore -= 0.5;
        }
      }
    }

    const hasSpoofViolations = violations.length > 0;
    let derivedLevel: LossEvidenceClassification = "COMPUTED_FROM_SYNTHETIC_DATA";
    let status: "PASSED_VERIFIABLE_PHYSICAL" | "DERIVED_SYNTHETIC" | "EVIDENCE_SPOOFING_DETECTED" = "DERIVED_SYNTHETIC";

    if (!hasSpoofViolations && cryptoVerified && signerTrusted && calValid && monotonicVerified && rawDigestOk && entropyScore > 0.0001) {
      derivedLevel = "SUPPORTED_BY_PHYSICAL_TELEMETRY";
      status = "PASSED_VERIFIABLE_PHYSICAL";
    } else if (callerClaimedLevel === "SUPPORTED_BY_PHYSICAL_TELEMETRY" || callerClaimedLevel === "CAUSALLY_VALIDATED") {
      derivedLevel = "COMPUTED_FROM_SYNTHETIC_DATA";
      status = "EVIDENCE_SPOOFING_DETECTED";
    }

    const evaluationDigest = crypto
      .createHash('sha256')
      .update(`ANTISPOOF:${status}:${violations.length}:${authorityStatus}:${entropyScore.toFixed(6)}`)
      .digest('hex');

    return {
      derivedEvidenceLevel: derivedLevel,
      antiSpoofStatus: status,
      violations,
      entropyScore: Math.round(entropyScore * 1000) / 1000,
      hardwareAuthenticityScore: Math.max(0, Math.round(hwAuthScore * 100) / 100),
      cryptographicAttestationVerified: cryptoVerified && signerTrusted,
      signerTrustVerified: signerTrusted,
      productionQualified,
      trustAuthorityStatus: authorityStatus,
      calibrationValid: calValid,
      monotonicClockVerified: monotonicVerified,
      evaluationDigest
    };
  }

  /**
   * Builds a TEST_ONLY signed physical telemetry bundle using an ephemeral ED25519 keypair.
   * Never qualifies as PRODUCTION_PKI.
   */
  public static createSignedTestPhysicalTelemetryBundle(
    overrides?: Partial<VerifiablePhysicalTelemetryBundle>
  ): {
    bundle: VerifiablePhysicalTelemetryBundle;
    trustedKeys: PortalTrustedKey[];
    signingKeyPair: SigningKeyPair;
  } {
    const bundle = this.createGenuinePhysicalTelemetryBundle(overrides);
    const keyId = `TEST_TELEM_ED25519_${bundle.attestation.deviceSerialNumber}`;
    const signingKeyPair = AttestationSigner.generateTestKeyPair('ED25519', keyId);
    this.signTelemetryBundleInPlace(bundle, signingKeyPair);
    const trustedKeys: PortalTrustedKey[] = [
      {
        keyId: signingKeyPair.keyId,
        algorithm: 'ED25519',
        publicKeyPem: signingKeyPair.publicKey,
        status: 'ACTIVE',
        trustTier: 'TEST_ONLY',
        subjectScope: bundle.attestation.deviceSerialNumber
      }
    ];
    return { bundle, trustedKeys, signingKeyPair };
  }

  /**
   * Constructs a hardware telemetry bundle with real canonical SHA-256 packet digest and
   * honest UNSIGNED_NO_PKI_AUTHORITY certificate (never fabricates SIG_HW_*).
   */
  public static createGenuinePhysicalTelemetryBundle(
    overrides?: Partial<VerifiablePhysicalTelemetryBundle>
  ): VerifiablePhysicalTelemetryBundle {
    const now = new Date();
    const issueDate = new Date(now.getTime() - 30 * 86400000).toISOString();
    const expDate = new Date(now.getTime() + 335 * 86400000).toISOString();

    const rawSamplePoints = [
      { timestampOffsetMs: 0.0, channelValues: { cuttingForceN: 1420.5, vibrationG: 1.84, spindleKw: 12.4 } },
      { timestampOffsetMs: 2.0, channelValues: { cuttingForceN: 1532.1, vibrationG: 2.15, spindleKw: 13.1 } },
      { timestampOffsetMs: 4.0, channelValues: { cuttingForceN: 1388.9, vibrationG: 1.72, spindleKw: 12.2 } },
      { timestampOffsetMs: 6.0, channelValues: { cuttingForceN: 1495.2, vibrationG: 2.01, spindleKw: 12.8 } },
      { timestampOffsetMs: 8.0, channelValues: { cuttingForceN: 1510.8, vibrationG: 2.08, spindleKw: 13.0 } }
    ];

    const rawPacket: RawHardwareTelemetryPacket = {
      packetSequenceNumber: 104859,
      hardwareClockTickNs: 1727078400000000000,
      samplingFrequencyHz: 500,
      rawSamplePoints,
      rawBinarySha256Digest: ''
    };
    rawPacket.rawBinarySha256Digest = this.computeRawPacketSha256(rawPacket);

    const defaultBundle: VerifiablePhysicalTelemetryBundle = {
      attestation: {
        hardwareDeviceId: "RENISHAW_UCC_TNC640_SN99281",
        hardwareModel: "HEIDENHAIN_TNC640_RENISHAW_RMP60",
        deviceSerialNumber: "SN-99281-2026-X1",
        busOrMacAddress: "00:1B:44:11:3A:B7",
        hardwareFirmwareVersion: "FW_v8.4.1_SECURE",
        cryptographicDeviceSignature: "UNSIGNED_NO_PKI_AUTHORITY",
        signatureAlgorithm: "NONE"
      },
      calibration: {
        certificateId: "CAL_CERT_ISO17025_2026_0981",
        accreditedLaboratory: "ISO17025_ACCREDITED",
        issueDateIso: issueDate,
        expirationDateIso: expDate,
        expandedUncertaintyK2Mm: 0.0015
      },
      rawPacket,
      machineId: "HERMLE_C42U_5AXIS_01",
      workOffsetId: "WCS_G54_P1",
      activeProgramHash: crypto.createHash('sha256').update('PROG_BLADE_FINISH_REV_B').digest('hex'),
      captureTimestampIso: now.toISOString()
    };

    const merged: VerifiablePhysicalTelemetryBundle = {
      ...defaultBundle,
      ...overrides
    };
    if (!overrides?.rawPacket) {
      merged.rawPacket.rawBinarySha256Digest = this.computeRawPacketSha256(merged.rawPacket);
    }
    return merged;
  }
}
