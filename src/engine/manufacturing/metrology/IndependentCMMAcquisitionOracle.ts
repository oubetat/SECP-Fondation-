/**
 * SECP-POST-007 PHASE 3 — WP-PHY-01
 * Independent CMM Acquisition Oracle
 *
 * STRICT ARCHITECTURAL CONSTRAINTS:
 * - ZERO imports from CMMHardwareAcquisitionAdapter.
 * - Independent canonical SHA-256 recomputation and asymmetric cryptographic signature
 *   verification (ED25519 / ECDSA-P256-SHA256 via Node crypto).
 * - Zero acceptance of prefix-only or length-only signatures (e.g. SIG_HW_*).
 * - Explicit separation of TEST_ONLY vs PRODUCTION trust authority; fail-closed by default.
 */

import * as crypto from 'crypto';
import type { CanonicalCMMTelemetryEnvelope } from './CMMPhysicalAcquisitionEnvelope';
import type {
  PortalTrustAuthorityStatus,
  PortalTrustedKey,
  PortalTrustPolicy
} from '../../verification/portal/types';

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const HEX_SIG_REGEX = /^[0-9a-f]+$/i;
const SUPPORTED_ASYMMETRIC_ALGS = new Set(['ED25519', 'ECDSA-P256-SHA256']);

export interface OracleEnvelopeInput {
  envelope?: CanonicalCMMTelemetryEnvelope;
  sourceType: string;
  sessionNonce: string;
  deviceSerial: string;
  probeDeviceSerial: string;
  calCertSerial: string;
  calExpiresUtc: string;
  calIssueUtc: string;
  currentTimeUtc: string;
  cryptoSig: string;
  signingKeyId?: string;
  signatureAlgorithm?: string;
  points: { tick: number; x: number; y: number; z: number }[];
  payloadDigest: string;
}

export interface OracleVerificationOptions {
  readonly trustPolicy?: PortalTrustPolicy;
  readonly trustedKeys?: readonly PortalTrustedKey[];
}

export interface OracleAcquisitionAuditResult {
  oracleVerdict: "GENUINE_PHYSICAL_CMM_ACQUISITION" | "SIMULATOR_REJECTED" | "CORRUPTED_OR_TAMPERED";
  discrepancies: string[];
  oracleSampleVarianceX: number;
  cryptoSignatureVerified: boolean;
  signerTrustVerified: boolean;
  productionQualified: boolean;
  trustAuthorityStatus: PortalTrustAuthorityStatus;
  oracleAuditDigest: string;
}

export interface OracleAdapterComparisonReport {
  agreementStatus: "ORACLE_ACQUISITION_AGREEMENT" | "INDEPENDENT_ORACLE_DISAGREEMENT";
  verdict: "ACCEPTED_AS_PHYSICAL_GROUND_TRUTH" | "FAIL_CLOSED_ACQUISITION_REJECTED";
  mismatchDetails: string[];
  comparisonDigest: string;
}

function independentCanonicalJson(val: unknown): string {
  if (val === null) return 'null';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) throw new Error('Non-finite number in canonical payload');
    return Object.is(val, -0) ? '0' : val.toString();
  }
  if (typeof val === 'string') return JSON.stringify(val.normalize('NFC'));
  if (Array.isArray(val)) return `[${val.map(v => independentCanonicalJson(v === undefined ? null : v)).join(',')}]`;
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const keys = Object.keys(obj).filter(k => obj[k] !== undefined).sort();
    return `{${keys.map(k => `${JSON.stringify(k.normalize('NFC'))}:${independentCanonicalJson(obj[k])}`).join(',')}}`;
  }
  throw new Error(`Unsupported canonical value type: ${typeof val}`);
}

export class IndependentCMMAcquisitionOracle {
  private static observedNonces: Set<string> = new Set();

  public static resetOracleState(): void {
    this.observedNonces.clear();
  }

  /**
   * Independently audits CMM envelope inputs without any adapter dependencies.
   * Performs independent canonical SHA-256 hashing and asymmetric crypto verification.
   */
  public static auditAcquisitionIndependently(
    input: OracleEnvelopeInput,
    options?: OracleVerificationOptions
  ): OracleAcquisitionAuditResult {
    const discrepancies: string[] = [];
    const trustPolicy: PortalTrustPolicy = options?.trustPolicy || 'PRODUCTION';
    const trustedKeys: readonly PortalTrustedKey[] = options?.trustedKeys || [];
    const defaultAuthorityStatus: PortalTrustAuthorityStatus =
      trustPolicy === 'TEST_ONLY' && trustedKeys.length > 0
        ? 'TEST_ONLY_AUTHORITY'
        : 'PRODUCTION_AUTHORITY_UNAVAILABLE';

    // 1. Source verification
    if (input.sourceType !== "PHYSICAL_CMM_DEVICE") {
      discrepancies.push(`ORACLE_RULE_01: Source is '${input.sourceType}', simulator cannot establish physical ground truth`);
      return {
        oracleVerdict: "SIMULATOR_REJECTED",
        discrepancies,
        oracleSampleVarianceX: 0,
        cryptoSignatureVerified: false,
        signerTrustVerified: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        oracleAuditDigest: crypto.createHash('sha256').update(`ORACLE_SIM:${input.sessionNonce}`).digest('hex')
      };
    }

    // 2. Replay & Nonce verification
    if (this.observedNonces.has(input.sessionNonce)) {
      discrepancies.push(`ORACLE_RULE_02: Replayed nonce detected '${input.sessionNonce}'`);
    } else {
      this.observedNonces.add(input.sessionNonce);
    }

    // 3. Device Identity Binding
    if (!input.deviceSerial || input.deviceSerial.trim().length === 0) {
      discrepancies.push("ORACLE_RULE_03: Empty device serial number");
    }
    if (input.probeDeviceSerial !== input.deviceSerial) {
      discrepancies.push(`ORACLE_RULE_04: Probe serial binding mismatch: probe='${input.probeDeviceSerial}', device='${input.deviceSerial}'`);
    }
    if (input.calCertSerial !== input.deviceSerial) {
      discrepancies.push(`ORACLE_RULE_05: Calibration serial binding mismatch: cert='${input.calCertSerial}', device='${input.deviceSerial}'`);
    }

    // 4. Calibration currency
    const expMs = Date.parse(input.calExpiresUtc);
    const nowMs = Date.parse(input.currentTimeUtc);
    if (!Number.isFinite(expMs) || !Number.isFinite(nowMs) || nowMs > expMs) {
      discrepancies.push(`ORACLE_RULE_06: Expired or malformed calibration certificate at ${input.calExpiresUtc}`);
    }

    // 5. Independent sample variance & monotonicity
    let varX = 0;
    if (!input.points || input.points.length < 3) {
      discrepancies.push("ORACLE_RULE_08: Insufficient point count (<3)");
    } else {
      for (let i = 1; i < input.points.length; i++) {
        if (input.points[i].tick <= input.points[i - 1].tick) {
          discrepancies.push("ORACLE_RULE_09: Monotonic clock violation in point stream");
          break;
        }
      }

      const xVals = input.points.map(p => p.x);
      const meanX = xVals.reduce((a, b) => a + b, 0) / xVals.length;
      const sumSq = xVals.reduce((acc, v) => acc + (v - meanX) * (v - meanX), 0);
      varX = sumSq / xVals.length;

      if (varX === 0) {
        discrepancies.push("ORACLE_RULE_10: Zero variance detected across touches (flatline mock)");
      }
    }

    // 6. Independent Canonical SHA-256 Digest & Asymmetric Cryptographic Signature Verification
    let cryptoVerified = false;
    let signerTrusted = false;
    let productionQualified = false;
    let authorityStatus: PortalTrustAuthorityStatus = defaultAuthorityStatus;

    const env = input.envelope;
    const sig = env ? env.deviceIdentity.cryptographicDeviceCertificate : input.cryptoSig;
    const alg = env ? env.deviceIdentity.signatureAlgorithm : input.signatureAlgorithm;
    const keyId = env ? env.deviceIdentity.signingKeyId : input.signingKeyId;

    if (!SHA256_HEX_REGEX.test(input.payloadDigest)) {
      discrepancies.push("ORACLE_RULE_11: Payload digest is not a valid 64-char SHA-256 hex digest");
    } else if (!env) {
      discrepancies.push("ORACLE_RULE_11: Missing canonical envelope required for independent cryptographic hash recomputation");
    } else {
      try {
        const recomputedRawHash = crypto
          .createHash('sha256')
          .update(
            independentCanonicalJson({
              acquisitionSessionId: env.acquisitionSessionId,
              sessionNonce: env.sessionNonce,
              acquisitionStartUtc: env.acquisitionStartUtc,
              acquisitionEndUtc: env.acquisitionEndUtc,
              deviceSerialNumber: env.deviceIdentity.deviceSerialNumber,
              hardwareMacOrBusAddress: env.deviceIdentity.hardwareMacOrBusAddress,
              rawTouchPoints: env.rawTouchPoints
            }),
            'utf8'
          )
          .digest('hex');

        if (recomputedRawHash !== env.rawPayloadSha256Digest || input.payloadDigest !== recomputedRawHash) {
          discrepancies.push("ORACLE_RULE_11: Canonical raw payload SHA-256 mismatch (tampered payload or digest)");
        }
      } catch {
        discrepancies.push("ORACLE_RULE_11: Canonical serialization failed for raw CMM payload");
      }
    }

    if (!sig || sig === 'UNSIGNED_NO_PKI_AUTHORITY') {
      discrepancies.push("ORACLE_RULE_07: Unsigned hardware envelope (missing asymmetric signature)");
    } else if (sig.startsWith("SIG_") || !HEX_SIG_REGEX.test(sig) || sig.length < 128) {
      discrepancies.push("ORACLE_RULE_07: Rejected prefix-only or malformed hardware signature");
    } else if (!alg || !SUPPORTED_ASYMMETRIC_ALGS.has(alg)) {
      discrepancies.push(`ORACLE_RULE_07: Unsupported asymmetric algorithm '${String(alg)}'`);
    } else if (!keyId) {
      discrepancies.push("ORACLE_RULE_07: Missing signingKeyId on hardware attestation");
    } else {
      const matchingKeys = trustedKeys.filter(k => k.keyId === keyId);
      if (matchingKeys.length > 1) {
        discrepancies.push(`ORACLE_RULE_07: Trust registry inconsistency detected (duplicate keyId '${keyId}')`);
      } else if (!matchingKeys[0]) {
        discrepancies.push(
          trustPolicy === 'PRODUCTION' && trustedKeys.length === 0
            ? "ORACLE_RULE_07: PRODUCTION_PKI trust authority unavailable"
            : `ORACLE_RULE_07: Unknown or untrusted hardware signer key '${keyId}'`
        );
      } else {
        const key = matchingKeys[0];
        authorityStatus = key.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY';
        const keyExpMs = key.expiresAt !== undefined ? Date.parse(key.expiresAt) : Infinity;
        const keyExpired = key.expiresAt !== undefined && (!Number.isFinite(keyExpMs) || keyExpMs <= nowMs);

        if (key.algorithm !== alg) {
          discrepancies.push(`ORACLE_RULE_07: Algorithm mismatch (${alg} vs ${key.algorithm})`);
        } else if (key.status !== 'ACTIVE' || keyExpired) {
          discrepancies.push(`ORACLE_RULE_07: Signer key '${key.keyId}' is ${keyExpired ? 'EXPIRED' : key.status}`);
        } else if (key.subjectScope && key.subjectScope !== input.deviceSerial) {
          discrepancies.push(`ORACLE_RULE_07: Signer key '${key.keyId}' not authorized for serial '${input.deviceSerial}'`);
        } else if (env) {
          try {
            const attestationDigest = crypto
              .createHash('sha256')
              .update(
                independentCanonicalJson({
                  envelopeVersion: env.envelopeVersion,
                  hardwareSource: env.hardwareSource,
                  acquisitionSessionId: env.acquisitionSessionId,
                  sessionNonce: env.sessionNonce,
                  acquisitionStartUtc: env.acquisitionStartUtc,
                  acquisitionEndUtc: env.acquisitionEndUtc,
                  deviceIdentity: {
                    manufacturer: env.deviceIdentity.manufacturer,
                    model: env.deviceIdentity.model,
                    deviceSerialNumber: env.deviceIdentity.deviceSerialNumber,
                    controllerFirmwareVersion: env.deviceIdentity.controllerFirmwareVersion,
                    hardwareMacOrBusAddress: env.deviceIdentity.hardwareMacOrBusAddress
                  },
                  probeBinding: env.probeBinding,
                  calibrationBinding: env.calibrationBinding,
                  rawPayloadSha256Digest: env.rawPayloadSha256Digest
                }),
                'utf8'
              )
              .digest('hex');

            const data = Buffer.from(attestationDigest, 'utf8');
            let ok = false;
            if (alg === 'ED25519') {
              ok = crypto.verify(null, data, key.publicKeyPem, Buffer.from(sig, 'hex'));
            } else if (alg === 'ECDSA-P256-SHA256') {
              const v = crypto.createVerify('SHA256');
              v.update(attestationDigest, 'utf8');
              v.end();
              ok = v.verify(key.publicKeyPem, sig, 'hex');
            }

            if (!ok) {
              discrepancies.push("ORACLE_RULE_07: Asymmetric cryptographic signature verification failed");
            } else {
              cryptoVerified = true;
              if (trustPolicy === 'PRODUCTION' && key.trustTier !== 'PRODUCTION_PKI') {
                authorityStatus = 'PRODUCTION_AUTHORITY_UNAVAILABLE';
                discrepancies.push("ORACLE_RULE_07: TEST_ONLY signature cannot qualify under PRODUCTION trust policy");
              } else {
                signerTrusted = true;
                productionQualified = key.trustTier === 'PRODUCTION_PKI';
              }
            }
          } catch {
            discrepancies.push("ORACLE_RULE_07: Cryptographic signature verification threw error");
          }
        }
      }
    }

    const isClean = discrepancies.length === 0 && cryptoVerified && signerTrusted;
    const verdict: "GENUINE_PHYSICAL_CMM_ACQUISITION" | "SIMULATOR_REJECTED" | "CORRUPTED_OR_TAMPERED" =
      isClean ? "GENUINE_PHYSICAL_CMM_ACQUISITION" : "CORRUPTED_OR_TAMPERED";

    return {
      oracleVerdict: verdict,
      discrepancies,
      oracleSampleVarianceX: varX,
      cryptoSignatureVerified: cryptoVerified,
      signerTrustVerified: signerTrusted,
      productionQualified,
      trustAuthorityStatus: authorityStatus,
      oracleAuditDigest: crypto.createHash('sha256').update(`ORACLE_CMM:${verdict}:${discrepancies.length}:${authorityStatus}`).digest('hex')
    };
  }

  public static compare(
    adapterResult: {
      isValid: boolean;
      eligibleForPhysicalTelemetryTier: boolean;
      rejectionReason?: string;
      productionQualified?: boolean;
    },
    oracleResult: OracleAcquisitionAuditResult
  ): OracleAdapterComparisonReport {
    const mismatches: string[] = [];

    const adapterPhysical = adapterResult.isValid && adapterResult.eligibleForPhysicalTelemetryTier;
    const oraclePhysical = oracleResult.oracleVerdict === "GENUINE_PHYSICAL_CMM_ACQUISITION";

    if (adapterPhysical !== oraclePhysical) {
      mismatches.push(`Physical telemetry consensus mismatch: Adapter=${adapterPhysical}, Oracle=${oraclePhysical}`);
    }

    if (adapterResult.productionQualified !== undefined && adapterResult.productionQualified !== oracleResult.productionQualified) {
      mismatches.push(`Production qualification mismatch: Adapter=${adapterResult.productionQualified}, Oracle=${oracleResult.productionQualified}`);
    }

    if (adapterResult.rejectionReason === "SIMULATOR_SOURCE_RESTRICTED" && oracleResult.oracleVerdict !== "SIMULATOR_REJECTED") {
      mismatches.push("Simulator rejection classification mismatch");
    }

    const agreed = mismatches.length === 0;
    const finalVerdict = agreed && oraclePhysical
      ? "ACCEPTED_AS_PHYSICAL_GROUND_TRUTH"
      : "FAIL_CLOSED_ACQUISITION_REJECTED";

    return {
      agreementStatus: agreed ? "ORACLE_ACQUISITION_AGREEMENT" : "INDEPENDENT_ORACLE_DISAGREEMENT",
      verdict: finalVerdict,
      mismatchDetails: mismatches,
      comparisonDigest: crypto.createHash('sha256').update(`COMPARE_CMM:${agreed}:${mismatches.length}`).digest('hex')
    };
  }
}
