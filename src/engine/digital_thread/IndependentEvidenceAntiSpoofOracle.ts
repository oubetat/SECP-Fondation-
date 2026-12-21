/**
 * SECP-POST-007 PHASE 3 — PHASE3-LOSS-ACCOUNTING-003
 * Independent Evidence Anti-Spoof Oracle
 *
 * STRICT ARCHITECTURAL CONSTRAINTS:
 * - ZERO imports from EvidenceProvenanceAntiSpoofEngine.
 * - Zero reuse of its internal functions or thresholds.
 * - Independent canonical SHA-256 digest computation and asymmetric cryptographic verification.
 * - Rejects SIG_HW_* prefix-only or length-only signatures; fails closed without production PKI.
 */

import * as crypto from 'crypto';
import type {
  PortalTrustAuthorityStatus,
  PortalTrustedKey,
  PortalTrustPolicy
} from '../verification/portal/types';

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const HEX_SIG_REGEX = /^[0-9a-f]+$/i;
const SUPPORTED_ASYMMETRIC_ALGS = new Set(['ED25519', 'ECDSA-P256-SHA256']);

export interface OracleRawBundleInput {
  claimedLevel?: string;
  hardwareRecord?: {
    deviceId: string;
    model?: string;
    serial: string;
    firmwareVersion?: string;
    signature: string;
    signingKeyId?: string;
    signatureAlgorithm?: string;
    busId: string;
  };
  calCert?: {
    certId: string;
    lab: string;
    issueDateUtc?: string;
    expiresUtc: string;
    uncertaintyMm: number;
  };
  sampleStream?: {
    seq: number;
    clockNs: number;
    samplingHz?: number;
    rawSamplePoints?: {
      timestampOffsetMs: number;
      channelValues: { [channelName: string]: number };
    }[];
    points: { t: number; v: number }[];
    payloadDigest: string;
  };
  machineContext?: {
    machineId: string;
    offsetId: string;
    progHash: string;
    captureTimestampUtc?: string;
  };
  currentCheckTimeUtc: string;
}

export interface OracleAntiSpoofOptions {
  readonly trustPolicy?: PortalTrustPolicy;
  readonly trustedKeys?: readonly PortalTrustedKey[];
}

export interface IndependentAntiSpoofAuditResult {
  oracleVerdict: "GENUINE_PHYSICAL_TELEMETRY" | "SYNTHETIC_DATA_CONFIRMED" | "FRAUDULENT_SPOOF_DETECTED";
  independentVariance: number;
  independentEntropyDetected: boolean;
  cryptoSignatureVerified: boolean;
  signerTrustVerified: boolean;
  productionQualified: boolean;
  trustAuthorityStatus: PortalTrustAuthorityStatus;
  tamperingFlags: string[];
  oracleEvidenceDigest: string;
}

export interface AntiSpoofComparisonReport {
  agreementStatus: "ORACLE_ANTISPOOF_AGREEMENT" | "INDEPENDENT_ANTI_SPOOF_ORACLE_DISAGREEMENT";
  discrepancies: string[];
  verdict: "VERIFIED_PHYSICAL_GROUND_TRUTH" | "FAIL_CLOSED_FRAUD_DETECTED";
  comparisonDigest: string;
}

function oracleCanonicalJson(val: unknown): string {
  if (val === null) return 'null';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) throw new Error('Non-finite number in oracle canonical payload');
    return Object.is(val, -0) ? '0' : val.toString();
  }
  if (typeof val === 'string') return JSON.stringify(val.normalize('NFC'));
  if (Array.isArray(val)) return `[${val.map(v => oracleCanonicalJson(v === undefined ? null : v)).join(',')}]`;
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const keys = Object.keys(obj).filter(k => obj[k] !== undefined).sort();
    return `{${keys.map(k => `${JSON.stringify(k.normalize('NFC'))}:${oracleCanonicalJson(obj[k])}`).join(',')}}`;
  }
  throw new Error(`Unsupported canonical value type: ${typeof val}`);
}

export class IndependentEvidenceAntiSpoofOracle {
  /**
   * Independently examines raw bundle inputs and performs independent SHA-256 + asymmetric signature verification.
   */
  public static auditEvidenceIndependently(
    input: OracleRawBundleInput,
    options?: OracleAntiSpoofOptions
  ): IndependentAntiSpoofAuditResult {
    const flags: string[] = [];
    const trustPolicy: PortalTrustPolicy = options?.trustPolicy || 'PRODUCTION';
    const trustedKeys: readonly PortalTrustedKey[] = options?.trustedKeys || [];
    const defaultAuthorityStatus: PortalTrustAuthorityStatus =
      trustPolicy === 'TEST_ONLY' && trustedKeys.length > 0
        ? 'TEST_ONLY_AUTHORITY'
        : 'PRODUCTION_AUTHORITY_UNAVAILABLE';

    const claimedPhysical = input.claimedLevel === "SUPPORTED_BY_PHYSICAL_TELEMETRY" || input.claimedLevel === "CAUSALLY_VALIDATED";

    if (!input.hardwareRecord && !input.sampleStream) {
      if (claimedPhysical) {
        flags.push("ORACLE_FLAG_01: Claimed physical tier with null hardware/sample stream");
        return {
          oracleVerdict: "FRAUDULENT_SPOOF_DETECTED",
          independentVariance: 0,
          independentEntropyDetected: false,
          cryptoSignatureVerified: false,
          signerTrustVerified: false,
          productionQualified: false,
          trustAuthorityStatus: defaultAuthorityStatus,
          tamperingFlags: flags,
          oracleEvidenceDigest: crypto.createHash('sha256').update(`ORACLE_NO_BUNDLE:${input.currentCheckTimeUtc}`).digest('hex')
        };
      }
      return {
        oracleVerdict: "SYNTHETIC_DATA_CONFIRMED",
        independentVariance: 0,
        independentEntropyDetected: false,
        cryptoSignatureVerified: false,
        signerTrustVerified: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        tamperingFlags: [],
        oracleEvidenceDigest: crypto.createHash('sha256').update(`ORACLE_SYNTHETIC:${input.currentCheckTimeUtc}`).digest('hex')
      };
    }

    const curTime = Date.parse(input.currentCheckTimeUtc);

    // 1. Calibration certificate
    const cal = input.calCert;
    if (!cal || !cal.certId) {
      flags.push("ORACLE_FLAG_03: Missing calibration certificate");
    } else {
      const expTime = Date.parse(cal.expiresUtc);
      if (!Number.isFinite(expTime) || !Number.isFinite(curTime) || curTime > expTime) {
        flags.push(`ORACLE_FLAG_04: Calibration certificate expired or malformed at ${cal.expiresUtc}`);
      }
      if (cal.uncertaintyMm <= 0) {
        flags.push("ORACLE_FLAG_05: Impossible zero/negative uncertainty");
      }
    }

    // 2. Sample points & variance
    let variance = 0;
    let entropyDetected = false;
    const stream = input.sampleStream;
    if (!stream || !stream.points || stream.points.length === 0) {
      flags.push("ORACLE_FLAG_06: Empty or missing sample stream");
    } else {
      const pts = stream.points;
      let sum = 0;
      for (let i = 0; i < pts.length; i++) {
        sum += pts[i].v;
      }
      const mean = sum / pts.length;
      let sumSq = 0;
      for (let j = 0; j < pts.length; j++) {
        sumSq += (pts[j].v - mean) * (pts[j].v - mean);
      }
      variance = sumSq / pts.length;

      if (variance === 0 && pts.length > 2) {
        flags.push("ORACLE_FLAG_07: Zero variance detected in sample stream (flatline mock)");
      } else if (variance > 0) {
        entropyDetected = true;
      }

      for (let k = 1; k < pts.length; k++) {
        if (pts[k].t <= pts[k - 1].t) {
          flags.push("ORACLE_FLAG_08: Non-monotonic timestamp in sample points");
          break;
        }
      }
    }

    // 3. Machine context binding
    if (!input.machineContext || !input.machineContext.machineId || !input.machineContext.offsetId) {
      flags.push("ORACLE_FLAG_09: Missing machine/offset binding");
    }

    // 4. Independent Packet Hash & Asymmetric Hardware Attestation Verification
    let cryptoVerified = false;
    let signerTrusted = false;
    let productionQualified = false;
    let authorityStatus: PortalTrustAuthorityStatus = defaultAuthorityStatus;

    const hw = input.hardwareRecord;
    let packetHashValid = false;
    if (!stream || !SHA256_HEX_REGEX.test(stream.payloadDigest || '')) {
      flags.push("ORACLE_FLAG_10: Sample payload digest missing or not a 64-char SHA-256 hex digest");
    } else if (stream.rawSamplePoints && stream.samplingHz !== undefined) {
      try {
        const recomputedPacketSha = crypto
          .createHash('sha256')
          .update(
            oracleCanonicalJson({
              packetSequenceNumber: stream.seq,
              hardwareClockTickNs: stream.clockNs,
              samplingFrequencyHz: stream.samplingHz,
              rawSamplePoints: stream.rawSamplePoints
            }),
            'utf8'
          )
          .digest('hex');
        if (recomputedPacketSha !== stream.payloadDigest) {
          flags.push("ORACLE_FLAG_10: Sample stream SHA-256 mismatch (packet tampered)");
        } else {
          packetHashValid = true;
        }
      } catch {
        flags.push("ORACLE_FLAG_10: Sample stream contains non-canonical values");
      }
    } else {
      flags.push("ORACLE_FLAG_10: Full raw sample structure required for independent SHA-256 verification");
    }

    if (!hw || !hw.deviceId || !hw.serial || !hw.signature || hw.signature === 'UNSIGNED_NO_PKI_AUTHORITY') {
      flags.push("ORACLE_FLAG_02: Hardware attestation missing or unsigned");
    } else if (hw.signature.startsWith("SIG_") || !HEX_SIG_REGEX.test(hw.signature) || hw.signature.length < 128) {
      flags.push("ORACLE_FLAG_02: Hardware attestation rejected (prefix-only or malformed signature)");
    } else if (!hw.signatureAlgorithm || !SUPPORTED_ASYMMETRIC_ALGS.has(hw.signatureAlgorithm)) {
      flags.push(`ORACLE_FLAG_02: Unsupported signature algorithm '${String(hw.signatureAlgorithm)}'`);
    } else if (!hw.signingKeyId) {
      flags.push("ORACLE_FLAG_02: Missing signingKeyId on hardware attestation");
    } else {
      const matchingKeys = trustedKeys.filter(k => k.keyId === hw.signingKeyId);
      if (matchingKeys.length > 1) {
        flags.push(`ORACLE_FLAG_02: Trust registry inconsistency (duplicate keyId '${hw.signingKeyId}')`);
      } else if (!matchingKeys[0]) {
        flags.push(
          trustPolicy === 'PRODUCTION' && trustedKeys.length === 0
            ? "ORACLE_FLAG_02: PRODUCTION_PKI trust authority unavailable"
            : `ORACLE_FLAG_02: Unknown or untrusted signer key '${hw.signingKeyId}'`
        );
      } else {
        const key = matchingKeys[0];
        authorityStatus = key.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY';
        const keyExpMs = key.expiresAt !== undefined ? Date.parse(key.expiresAt) : Infinity;
        const keyExpired = !Number.isFinite(curTime) || (key.expiresAt !== undefined && (!Number.isFinite(keyExpMs) || keyExpMs <= curTime));

        if (key.algorithm !== hw.signatureAlgorithm) {
          flags.push(`ORACLE_FLAG_02: Algorithm mismatch (${hw.signatureAlgorithm} vs ${key.algorithm})`);
        } else if (key.status !== 'ACTIVE' || keyExpired) {
          flags.push(`ORACLE_FLAG_02: Signer key '${key.keyId}' is ${keyExpired ? 'EXPIRED' : key.status}`);
        } else if (key.subjectScope && key.subjectScope !== hw.serial && key.subjectScope !== hw.deviceId) {
          flags.push(`ORACLE_FLAG_02: Signer key '${key.keyId}' scope mismatch for device '${hw.serial}'`);
        } else if (packetHashValid && hw.model && hw.firmwareVersion && cal?.issueDateUtc && stream?.samplingHz !== undefined && input.machineContext?.captureTimestampUtc) {
          try {
            const attestationDigest = crypto
              .createHash('sha256')
              .update(
                oracleCanonicalJson({
                  attestationIdentity: {
                    hardwareDeviceId: hw.deviceId,
                    hardwareModel: hw.model,
                    deviceSerialNumber: hw.serial,
                    busOrMacAddress: hw.busId,
                    hardwareFirmwareVersion: hw.firmwareVersion
                  },
                  calibration: {
                    certificateId: cal.certId,
                    accreditedLaboratory: cal.lab,
                    issueDateIso: cal.issueDateUtc,
                    expirationDateIso: cal.expiresUtc,
                    expandedUncertaintyK2Mm: cal.uncertaintyMm
                  },
                  rawPacket: {
                    packetSequenceNumber: stream.seq,
                    hardwareClockTickNs: stream.clockNs,
                    samplingFrequencyHz: stream.samplingHz,
                    rawBinarySha256Digest: stream.payloadDigest
                  },
                  machineId: input.machineContext.machineId,
                  workOffsetId: input.machineContext.offsetId,
                  activeProgramHash: input.machineContext.progHash,
                  captureTimestampIso: input.machineContext.captureTimestampUtc
                }),
                'utf8'
              )
              .digest('hex');

            const data = Buffer.from(attestationDigest, 'utf8');
            let ok = false;
            if (hw.signatureAlgorithm === 'ED25519') {
              ok = crypto.verify(null, data, key.publicKeyPem, Buffer.from(hw.signature, 'hex'));
            } else if (hw.signatureAlgorithm === 'ECDSA-P256-SHA256') {
              const v = crypto.createVerify('SHA256');
              v.update(attestationDigest, 'utf8');
              v.end();
              ok = v.verify(key.publicKeyPem, hw.signature, 'hex');
            }

            if (!ok) {
              flags.push("ORACLE_FLAG_02: Asymmetric cryptographic verification failed");
            } else {
              cryptoVerified = true;
              if (trustPolicy === 'PRODUCTION' && key.trustTier !== 'PRODUCTION_PKI') {
                authorityStatus = 'PRODUCTION_AUTHORITY_UNAVAILABLE';
                flags.push("ORACLE_FLAG_02: TEST_ONLY signature cannot qualify under PRODUCTION policy");
              } else {
                signerTrusted = true;
                productionQualified = key.trustTier === 'PRODUCTION_PKI';
              }
            }
          } catch {
            flags.push("ORACLE_FLAG_02: Cryptographic verification error");
          }
        } else {
          flags.push("ORACLE_FLAG_02: Incomplete attestation fields for independent canonical signature verification");
        }
      }
    }

    let verdict: "GENUINE_PHYSICAL_TELEMETRY" | "SYNTHETIC_DATA_CONFIRMED" | "FRAUDULENT_SPOOF_DETECTED" = "SYNTHETIC_DATA_CONFIRMED";

    if (flags.length === 0 && entropyDetected && cryptoVerified && signerTrusted) {
      verdict = "GENUINE_PHYSICAL_TELEMETRY";
    } else if (claimedPhysical && flags.length > 0) {
      verdict = "FRAUDULENT_SPOOF_DETECTED";
    }

    const digest = crypto
      .createHash('sha256')
      .update(`ORACLE_AUDIT:${verdict}:${flags.length}:${variance.toFixed(4)}:${authorityStatus}`)
      .digest('hex');

    return {
      oracleVerdict: verdict,
      independentVariance: variance,
      independentEntropyDetected: entropyDetected,
      cryptoSignatureVerified: cryptoVerified,
      signerTrustVerified: signerTrusted,
      productionQualified,
      trustAuthorityStatus: authorityStatus,
      tamperingFlags: flags,
      oracleEvidenceDigest: digest
    };
  }

  public static compareVerdicts(
    engineResult: {
      antiSpoofStatus: string;
      derivedEvidenceLevel: string;
      productionQualified?: boolean;
    },
    oracleResult: IndependentAntiSpoofAuditResult
  ): AntiSpoofComparisonReport {
    const discrepancies: string[] = [];

    const enginePassed = engineResult.antiSpoofStatus === "PASSED_VERIFIABLE_PHYSICAL";
    const oraclePassed = oracleResult.oracleVerdict === "GENUINE_PHYSICAL_TELEMETRY";

    if (enginePassed !== oraclePassed) {
      discrepancies.push(`Physical telemetry acceptance mismatch: Engine=${engineResult.antiSpoofStatus}, Oracle=${oracleResult.oracleVerdict}`);
    }

    if (engineResult.productionQualified !== undefined && engineResult.productionQualified !== oracleResult.productionQualified) {
      discrepancies.push(`Production qualification mismatch: Engine=${engineResult.productionQualified}, Oracle=${oracleResult.productionQualified}`);
    }

    const engineSpoof = engineResult.antiSpoofStatus === "EVIDENCE_SPOOFING_DETECTED";
    const oracleSpoof = oracleResult.oracleVerdict === "FRAUDULENT_SPOOF_DETECTED";

    if (engineSpoof !== oracleSpoof) {
      discrepancies.push(`Spoof detection mismatch: Engine=${engineResult.antiSpoofStatus}, Oracle=${oracleResult.oracleVerdict}`);
    }

    const agreement = discrepancies.length === 0 ? "ORACLE_ANTISPOOF_AGREEMENT" : "INDEPENDENT_ANTI_SPOOF_ORACLE_DISAGREEMENT";
    const verdict = discrepancies.length === 0 && !oracleSpoof
      ? (oraclePassed ? "VERIFIED_PHYSICAL_GROUND_TRUTH" : "FAIL_CLOSED_FRAUD_DETECTED")
      : "FAIL_CLOSED_FRAUD_DETECTED";

    return {
      agreementStatus: agreement,
      discrepancies,
      verdict,
      comparisonDigest: crypto.createHash('sha256').update(`COMPARE_ANTISPOOF:${agreement}:${discrepancies.length}`).digest('hex')
    };
  }
}
