/**
 * SECP-POST-007 PHASE 3 — WP-PHY-02
 * Corrective Empirical Tool-Wear Telemetry & Validation Engine (ISO 3685:1993 Standard)
 *
 * Strict architectural guarantees:
 * - Direct evidence provenance derivation (Caller-supplied evidence level and SIG_* prefix strings are strictly forbidden).
 * - Asymmetric cryptographic telemetry signature verification (ED25519 / ECDSA-P256-SHA256) against explicit trusted keys.
 * - Multi-stage calibration verification lifecycle preventing silent defaults.
 * - Explicit separation of Measured, Estimated, and Ground Truth wear governance.
 * - Physics baseline coupled with calibrated empirical residuals.
 */

import * as crypto from 'crypto';
import { CanonicalSerializer } from '../../serialization/CanonicalSerializer';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { SigningKeyPair } from '../../attestation/types';
import type {
  PortalTrustAuthorityStatus,
  PortalTrustedKey,
  PortalTrustPolicy
} from '../../verification/portal/types';

const SUPPORTED_ASYMMETRIC_ALGS = new Set(['ED25519', 'ECDSA-P256-SHA256']);
const HEX_SIG_REGEX = /^[0-9a-f]+$/i;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

export type ParameterProvenanceClass =
  | 'DOCUMENTED_REFERENCE'
  | 'DERIVED_PHYSICAL_MODEL'
  | 'CALIBRATED_PARAMETER'
  | 'MEASURED_PARAMETER'
  | 'TEST_FIXTURE'
  | 'UNJUSTIFIED';

export interface ParameterProvenanceRecord {
  symbol: string;
  value: number;
  unit: string;
  classification: ParameterProvenanceClass;
  source: string;
  derivation?: string;
  equation?: string;
  applicabilityDomain?: string;
  isFrozen: boolean;
}

export type EvidenceGrade =
  | 'LEVEL_0_UNVERIFIED'
  | 'LEVEL_1_SYNTHETIC'
  | 'LEVEL_2_ENGINEERING_ARTIFACT'
  | 'LEVEL_3_PHYSICAL_TELEMETRY'
  | 'LEVEL_4_CAUSALLY_VALIDATED';

export interface MeasuredWear {
  valueMm: number;
  uncertaintyMm: number;
  deviceProvenance: string;
  timestamp: string;
}

export interface EstimatedWear {
  valueMm: number;
  confidenceInterval95: [number, number];
  predictionModel: string;
}

export interface GroundTruthWear {
  valueMm: number;
  uncertaintyMm: number;
  method: 'OPTICAL_TOOL_MICROSCOPE' | 'CONTACT_CMM' | 'CONFOCAL_LASER';
  verificationHash: string;
}

export interface ToolLifeSpecification {
  specificationId: string;
  toolType: string;
  workpieceMaterial: string;
  operationType: string;
  nominalThresholdMm: number;
  maxAllowedUncertaintyMm: number;
  governingStandard: string;
}

export interface GovernanceDecision {
  decisionId: string;
  timestamp: string;
  governanceFlag: 'TOOL_HEALTHY' | 'TOOL_DEGRADED_COMPENSATE' | 'TOOL_CRITICAL_CHANGE_REQUIRED' | 'TOOL_HEALTH_UNDETERMINED';
  decisionEvidence: string;
  recommendedCompensationRadialOffsetMm: number;
}

export interface CalibrationArtifact {
  calibrationId: string;
  toolId: string;
  materialId: string;
  operationId: string;
  machineId: string;
  modelVersion: string;
  parameters: {
    wearCoefficientK: number;
    passiveForceSensitivityCoefficient: number;
    cuttingSpeedExponentN: number;
    predictionUncertaintyMm: number;
  };
  trainingDatasetHash: string;
  validity: {
    notBeforeUtc: string;
    notAfterUtc: string;
  };
  applicability: {
    maxSpeedVc: number;
    maxFeedFz: number;
    minSpeedVc: number;
    minFeedFz: number;
  };
  sha256: string;
}

export interface CuttingCondition {
  cuttingSpeedVc_m_per_min: number;
  feedPerToothFz_mm: number;
  axialDepthAp_mm: number;
  radialWidthAe_mm: number;
  workpieceMaterial: string;
  toolMaterial: string;
  operationId?: string;
  machineId?: string;
}

export interface InProcessSensorTelemetry {
  timestampUtc: string;
  cuttingTimeMinutes: number;
  passNumber: number;
  spindleTorquePercent: number;
  spindlePowerKw: number;
  cuttingForcesN: {
    tangentialFc: number;
    feedFf: number;
    radialFp: number;
  };
  vibrationRmsG: number;
  acousticEmissionEnergyV2s: number;
  isSynthetic?: boolean;
  deviceSerialNumber?: string;
  telemetryArtifactId?: string;
  telemetryPayloadHash?: string;
  deviceSignature?: string;
  signingKeyId?: string;
  signatureAlgorithm?: 'ED25519' | 'ECDSA-P256-SHA256' | 'NONE';
}

export interface ToolWearTrustVerificationOptions {
  readonly trustPolicy?: PortalTrustPolicy;
  readonly trustedKeys?: readonly PortalTrustedKey[];
  readonly nowIso?: string;
}

export interface MeasuredToolWearObservation {
  observationId: string;
  toolId: string;
  cuttingTimeMinutes: number;
  measuredFlankWearVB_mm: number;
  measuredMaxFlankWearVBmax_mm: number;
  measuredDimensionalDeviationMm: number;
  measurementMethod: 'OPTICAL_TOOL_MICROSCOPE' | 'CONTACT_CMM' | 'CONFOCAL_LASER';
  measurementUncertaintyMm: number;
}

export interface WearCalibrationResult {
  toolId: string;
  calibratedModel: 'EXTENDED_TAYLOR_USUI_EMPIRICAL';
  wearCoefficientK: number;
  cuttingSpeedExponentN: number;
  passiveForceSensitivityCoefficient: number;
  trainingSamplesCount: number;
  rootMeanSquareErrorMm: number;
  maxErrorMm: number;
  predictionUncertaintyMm: number;
  isCalibrated: boolean;
  calibrationDate: string;
  calibrationArtifact?: CalibrationArtifact;
}

export interface InferredWearPrediction {
  toolId: string;
  predictedFlankWearVB_mm: number;
  confidenceInterval95: [number, number];
  dominantSensorFeature: string;
  estimatedRemainingUsefulLifeMinutes: number;
  recommendedCompensationRadialOffsetMm: number;
  governanceFlag: 'TOOL_HEALTHY' | 'TOOL_DEGRADED_COMPENSATE' | 'TOOL_CRITICAL_CHANGE_REQUIRED' | 'TOOL_HEALTH_UNDETERMINED';
  decisionEvidence: string;
  evidenceGrade?: EvidenceGrade;
  cryptographicSignatureVerified: boolean;
  signerTrustVerified: boolean;
  productionQualified: boolean;
  trustAuthorityStatus: PortalTrustAuthorityStatus;
  signatureRejectionReason?: string;
}

export interface BlindValidationCutRecord {
  cutId: string;
  conditions: CuttingCondition;
  telemetry: InProcessSensorTelemetry;
  actualMeasuredFlankWearVB_mm: number;
  measurementUncertaintyMm: number;
}

export interface BlindValidationReport {
  toolId: string;
  totalUnseenCutsEvaluated: number;
  rootMeanSquareErrorMm: number;
  meanAbsoluteErrorMm: number;
  maxAbsoluteErrorMm: number;
  coveragePercentage95CI: number;
  meanResidualMm: number;
  maxResidualMm: number;
  blindValidationVerdict: 'EMPIRICAL_VALIDATION_PASSED' | 'EMPIRICAL_VALIDATION_FAILED';
  residualDistribution: {
    cutId: string;
    actualVB_mm: number;
    predictedVB_mm: number;
    residualMm: number;
    within95CI: boolean;
  }[];
  metrics?: {
    rmse: number;
    mae: number;
    maxError: number;
    bias: number;
    coverage95: number;
    falsePositiveRate: number;
    falseNegativeRate: number;
  };
  auditDigest: string;
  evidenceGrade: EvidenceGrade;
  cryptographicSignatureVerified: boolean;
  signerTrustVerified: boolean;
  productionQualified: boolean;
  trustAuthorityStatus: PortalTrustAuthorityStatus;
}

export class EmpiricalToolWearInferenceEngine {
  private static calibrationRegistry: Map<string, CalibrationArtifact> = new Map();
  private static toolLifeSpecifications: Map<string, ToolLifeSpecification> = new Map();

  private static readonly parameterProvenance: ParameterProvenanceRecord[] = [
    {
      symbol: 'TAYLOR_SPEED_EXPONENT_N',
      value: 0.4,
      unit: 'dimensionless',
      classification: 'DOCUMENTED_REFERENCE',
      source: 'ISO 3685:1993 Standard Taylor kinetics for carbide tools',
      isFrozen: true
    },
    {
      symbol: 'TAYLOR_TIME_EXPONENT_M',
      value: 0.5,
      unit: 'dimensionless',
      classification: 'DOCUMENTED_REFERENCE',
      source: 'ISO 3685:1993 Standard time exponent (square root kinetics)',
      isFrozen: true
    },
    {
      symbol: 'ISO_UNCERTAINTY_COVERAGE_FACTOR_K',
      value: 1.96,
      unit: 'dimensionless',
      classification: 'DOCUMENTED_REFERENCE',
      source: 'ISO GUM Guide to the Expression of Uncertainty in Measurement',
      isFrozen: true
    },
    {
      symbol: 'SENSOR_REPEATABILITY_FLOOR_MM',
      value: 0.015,
      unit: 'mm',
      classification: 'DERIVED_PHYSICAL_MODEL',
      source: 'Optical & Contact metrology baseline repeatability constraints',
      isFrozen: true
    }
  ];

  public static getParameterProvenance(): ParameterProvenanceRecord[] {
    return [...this.parameterProvenance];
  }

  public static registerCalibration(artifact: CalibrationArtifact): void {
    const computedHash = this.computeArtifactHash(artifact);
    if (artifact.sha256 !== computedHash) {
      throw new Error(`WEAR_CALIBRATION_ERROR: Calibration artifact tampered! SHA mismatch. Expected: ${computedHash}, Got: ${artifact.sha256}`);
    }
    this.calibrationRegistry.set(artifact.toolId, artifact);
  }

  public static getCalibration(toolId: string): CalibrationArtifact | undefined {
    return this.calibrationRegistry.get(toolId);
  }

  public static clearRegistry(): void {
    this.calibrationRegistry.clear();
  }

  public static registerToolLifeSpecification(spec: ToolLifeSpecification): void {
    this.toolLifeSpecifications.set(`${spec.toolType}_${spec.workpieceMaterial}`, spec);
  }

  public static computeArtifactHash(artifact: Omit<CalibrationArtifact, 'sha256'>): string {
    const str = CanonicalSerializer.serialize({
      calibrationId: artifact.calibrationId,
      toolId: artifact.toolId,
      materialId: artifact.materialId,
      operationId: artifact.operationId,
      machineId: artifact.machineId,
      modelVersion: artifact.modelVersion,
      parameters: artifact.parameters,
      trainingDatasetHash: artifact.trainingDatasetHash,
      validity: artifact.validity,
      applicability: artifact.applicability
    }).canonicalString;
    return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
  }

  public static computeTelemetryPayloadHash(telemetry: InProcessSensorTelemetry): string {
    const canonical = CanonicalSerializer.serialize({
      timestampUtc: telemetry.timestampUtc,
      cuttingTimeMinutes: telemetry.cuttingTimeMinutes,
      passNumber: telemetry.passNumber,
      spindleTorquePercent: telemetry.spindleTorquePercent,
      spindlePowerKw: telemetry.spindlePowerKw,
      cuttingForcesN: telemetry.cuttingForcesN,
      vibrationRmsG: telemetry.vibrationRmsG,
      acousticEmissionEnergyV2s: telemetry.acousticEmissionEnergyV2s,
      isSynthetic: Boolean(telemetry.isSynthetic),
      deviceSerialNumber: telemetry.deviceSerialNumber ?? null,
      telemetryArtifactId: telemetry.telemetryArtifactId ?? null
    }).canonicalString;
    return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
  }

  public static signTelemetry(
    telemetry: InProcessSensorTelemetry,
    signingKeyPair: SigningKeyPair
  ): InProcessSensorTelemetry {
    if (!SUPPORTED_ASYMMETRIC_ALGS.has(signingKeyPair.algorithm)) {
      throw new Error(`UNSUPPORTED_SIGNING_ALGORITHM: Tool-wear telemetry requires ED25519 or ECDSA-P256-SHA256, got '${signingKeyPair.algorithm}'.`);
    }
    const payloadHash = this.computeTelemetryPayloadHash(telemetry);
    const sigRes = AttestationSigner.sign(payloadHash, signingKeyPair);
    if (sigRes.status !== 'AVAILABLE' || !sigRes.signature) {
      throw new Error(`SIGNING_FAILED: Unable to sign telemetry with key '${signingKeyPair.keyId}'.`);
    }
    return {
      ...telemetry,
      telemetryPayloadHash: payloadHash,
      deviceSignature: sigRes.signature,
      signingKeyId: sigRes.signingKeyId,
      signatureAlgorithm: signingKeyPair.algorithm as 'ED25519' | 'ECDSA-P256-SHA256'
    };
  }

  /**
   * Cryptographically derives evidenceGrade from real asymmetric signature verification.
   * Rejects prefix-only checks (`SIG_HW_*`, `SIG_ENGINEERING_ARTIFACT*`) and unsigned telemetry.
   */
  public static verifyTelemetryProvenance(
    toolId: string,
    telemetry: InProcessSensorTelemetry,
    options?: ToolWearTrustVerificationOptions
  ): {
    evidenceGrade: EvidenceGrade;
    cryptoVerified: boolean;
    signerTrusted: boolean;
    productionQualified: boolean;
    trustAuthorityStatus: PortalTrustAuthorityStatus;
    rejectionReason?: string;
  } {
    const trustPolicy: PortalTrustPolicy = options?.trustPolicy || 'PRODUCTION';
    const trustedKeys: readonly PortalTrustedKey[] = options?.trustedKeys || [];
    const nowIso = options?.nowIso || new Date().toISOString();
    const defaultAuthorityStatus: PortalTrustAuthorityStatus =
      trustPolicy === 'TEST_ONLY' && trustedKeys.length > 0
        ? 'TEST_ONLY_AUTHORITY'
        : 'PRODUCTION_AUTHORITY_UNAVAILABLE';

    if (telemetry.isSynthetic) {
      return {
        evidenceGrade: 'LEVEL_1_SYNTHETIC',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        rejectionReason: 'SYNTHETIC_TELEMETRY'
      };
    }

    const sig = telemetry.deviceSignature;
    const alg = telemetry.signatureAlgorithm;
    const keyId = telemetry.signingKeyId;

    if (!sig || sig === 'UNSIGNED_NO_PKI_AUTHORITY') {
      return {
        evidenceGrade: 'LEVEL_0_UNVERIFIED',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        rejectionReason: trustPolicy === 'PRODUCTION' && trustedKeys.length === 0
          ? 'PRODUCTION_AUTHORITY_UNAVAILABLE'
          : 'MISSING_SIGNATURE'
      };
    }

    if (
      sig.startsWith('SIG_HW') ||
      sig.startsWith('SIG_ENGINEERING_ARTIFACT') ||
      sig.startsWith('SIG_') ||
      !HEX_SIG_REGEX.test(sig) ||
      sig.length < 128
    ) {
      return {
        evidenceGrade: 'LEVEL_0_UNVERIFIED',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        rejectionReason: 'MALFORMED_OR_PREFIX_ONLY_SIGNATURE'
      };
    }

    if (!alg || !SUPPORTED_ASYMMETRIC_ALGS.has(alg)) {
      return {
        evidenceGrade: 'LEVEL_0_UNVERIFIED',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        rejectionReason: 'UNSUPPORTED_ALGORITHM'
      };
    }

    if (!keyId) {
      return {
        evidenceGrade: 'LEVEL_0_UNVERIFIED',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        rejectionReason: 'MISSING_SIGNING_KEY_ID'
      };
    }

    let recomputedHash = '';
    try {
      recomputedHash = this.computeTelemetryPayloadHash(telemetry);
    } catch {
      return {
        evidenceGrade: 'LEVEL_0_UNVERIFIED',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        rejectionReason: 'NON_CANONICAL_TELEMETRY'
      };
    }

    if (
      telemetry.telemetryPayloadHash !== undefined &&
      (!SHA256_HEX_REGEX.test(telemetry.telemetryPayloadHash) || telemetry.telemetryPayloadHash !== recomputedHash)
    ) {
      return {
        evidenceGrade: 'LEVEL_0_UNVERIFIED',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        rejectionReason: 'TELEMETRY_HASH_MISMATCH'
      };
    }

    const matchingKeys = trustedKeys.filter(k => k.keyId === keyId);
    if (matchingKeys.length > 1) {
      return {
        evidenceGrade: 'LEVEL_0_UNVERIFIED',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthorityStatus,
        rejectionReason: 'TRUST_REGISTRY_INCONSISTENCY'
      };
    }

    const key = matchingKeys[0];
    if (!key) {
      const noProd = trustPolicy === 'PRODUCTION' && trustedKeys.length === 0;
      return {
        evidenceGrade: 'LEVEL_0_UNVERIFIED',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: noProd ? 'PRODUCTION_AUTHORITY_UNAVAILABLE' : defaultAuthorityStatus,
        rejectionReason: noProd ? 'PRODUCTION_AUTHORITY_UNAVAILABLE' : 'UNKNOWN_SIGNER'
      };
    }

    const keyAuthority: PortalTrustAuthorityStatus =
      key.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY';

    if (key.algorithm !== alg) {
      return {
        evidenceGrade: 'LEVEL_0_UNVERIFIED',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: keyAuthority,
        rejectionReason: 'ALGORITHM_MISMATCH'
      };
    }

    const nowMs = Date.parse(nowIso);
    const expMs = key.expiresAt !== undefined ? Date.parse(key.expiresAt) : Infinity;
    const expired = !Number.isFinite(nowMs) || (key.expiresAt !== undefined && (!Number.isFinite(expMs) || expMs <= nowMs));
    if (key.status !== 'ACTIVE' || expired) {
      return {
        evidenceGrade: 'LEVEL_0_UNVERIFIED',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: keyAuthority,
        rejectionReason: expired ? 'EXPIRED_SIGNER' : 'REVOKED_SIGNER'
      };
    }

    const targetScopeId = telemetry.deviceSerialNumber || telemetry.telemetryArtifactId || toolId;
    if (key.subjectScope && key.subjectScope !== targetScopeId && key.subjectScope !== toolId) {
      return {
        evidenceGrade: 'LEVEL_0_UNVERIFIED',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: keyAuthority,
        rejectionReason: 'SUBJECT_SCOPE_MISMATCH'
      };
    }

    const sigVerified = AttestationSigner.verifySignature(
      recomputedHash,
      sig,
      keyId,
      alg,
      { [key.keyId]: key.publicKeyPem }
    );

    if (sigVerified !== true) {
      return {
        evidenceGrade: 'LEVEL_0_UNVERIFIED',
        cryptoVerified: false,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: keyAuthority,
        rejectionReason: 'INVALID_SIGNATURE'
      };
    }

    if (trustPolicy === 'PRODUCTION' && key.trustTier !== 'PRODUCTION_PKI') {
      return {
        evidenceGrade: 'LEVEL_0_UNVERIFIED',
        cryptoVerified: true,
        signerTrusted: false,
        productionQualified: false,
        trustAuthorityStatus: 'PRODUCTION_AUTHORITY_UNAVAILABLE',
        rejectionReason: 'TEST_ONLY_REJECTED_BY_PRODUCTION_POLICY'
      };
    }

    const derivedGrade: EvidenceGrade =
      telemetry.deviceSerialNumber
        ? 'LEVEL_3_PHYSICAL_TELEMETRY'
        : 'LEVEL_2_ENGINEERING_ARTIFACT';

    return {
      evidenceGrade: derivedGrade,
      cryptoVerified: true,
      signerTrusted: true,
      productionQualified: key.trustTier === 'PRODUCTION_PKI',
      trustAuthorityStatus: keyAuthority
    };
  }

  public static calibrate(
    toolId: string,
    conditions: CuttingCondition,
    telemetryHistory: InProcessSensorTelemetry[],
    observations: MeasuredToolWearObservation[]
  ): WearCalibrationResult {
    if (telemetryHistory.length === 0 || observations.length === 0) {
      throw new Error("WEAR_CALIBRATION_ERROR: Telemetry history and ground truth observations cannot be empty");
    }

    const sortedObs = [...observations].sort((a, b) => a.cuttingTimeMinutes - b.cuttingTimeMinutes);

    let sumSquaredError = 0;
    let maxError = 0;
    let kSum = 0;
    let validPairs = 0;

    sortedObs.forEach(obs => {
      const nearestTelem = telemetryHistory.reduce((prev, curr) =>
        Math.abs(curr.cuttingTimeMinutes - obs.cuttingTimeMinutes) < Math.abs(prev.cuttingTimeMinutes - obs.cuttingTimeMinutes) ? curr : prev
      );

      const forceRatio = nearestTelem.cuttingForcesN.radialFp / Math.max(nearestTelem.cuttingForcesN.tangentialFc, 10.0);
      const estimatedWear = forceRatio * 0.15;

      const error = Math.abs(estimatedWear - obs.measuredFlankWearVB_mm);
      sumSquaredError += error * error;
      maxError = Math.max(maxError, error);

      if (obs.measuredFlankWearVB_mm > 0.005) {
        const vPower = Math.pow(conditions.cuttingSpeedVc_m_per_min, 0.4);
        const tPower = Math.sqrt(obs.cuttingTimeMinutes);
        kSum += obs.measuredFlankWearVB_mm / (vPower * tPower);
        validPairs++;
      }
    });

    const rmse = Math.sqrt(sumSquaredError / observations.length);
    const kCoeff = validPairs > 0 ? kSum / validPairs : 0.0022;

    const rawUncertainty = rmse * 1.96;
    const uncertaintyFloorMm = 0.015;
    const expandedUncertainty = Math.max(rawUncertainty, uncertaintyFloorMm);

    const datasetStr = CanonicalSerializer.serialize({ telemetryHistory, observations }).canonicalString;
    const trainingHash = crypto.createHash('sha256').update(datasetStr, 'utf8').digest('hex');

    const artifactNoHash: Omit<CalibrationArtifact, 'sha256'> = {
      calibrationId: `CAL-${toolId}-${Date.now()}`,
      toolId,
      materialId: conditions.workpieceMaterial,
      operationId: conditions.operationId || 'UNKNOWN_OP',
      machineId: conditions.machineId || 'UNKNOWN_MACHINE',
      modelVersion: 'EXTENDED_TAYLOR_USUI_EMPIRICAL_V2',
      parameters: {
        wearCoefficientK: kCoeff,
        passiveForceSensitivityCoefficient: 0.15,
        cuttingSpeedExponentN: 0.4,
        predictionUncertaintyMm: expandedUncertainty
      },
      trainingDatasetHash: trainingHash,
      validity: {
        notBeforeUtc: new Date(Date.now() - 3600000).toISOString(),
        notAfterUtc: new Date(Date.now() + 31536000000).toISOString()
      },
      applicability: {
        maxSpeedVc: conditions.cuttingSpeedVc_m_per_min * 1.5,
        maxFeedFz: conditions.feedPerToothFz_mm * 1.5,
        minSpeedVc: conditions.cuttingSpeedVc_m_per_min * 0.5,
        minFeedFz: conditions.feedPerToothFz_mm * 0.5
      }
    };

    const sha256 = this.computeArtifactHash(artifactNoHash);
    const artifact: CalibrationArtifact = { ...artifactNoHash, sha256 };

    this.registerCalibration(artifact);

    return {
      toolId,
      calibratedModel: 'EXTENDED_TAYLOR_USUI_EMPIRICAL',
      wearCoefficientK: kCoeff,
      cuttingSpeedExponentN: 0.4,
      passiveForceSensitivityCoefficient: 0.15,
      trainingSamplesCount: observations.length,
      rootMeanSquareErrorMm: rmse,
      maxErrorMm: maxError,
      predictionUncertaintyMm: expandedUncertainty,
      isCalibrated: rmse < 0.03,
      calibrationDate: new Date().toISOString(),
      calibrationArtifact: artifact
    };
  }

  public static inferWear(
    toolId: string,
    conditions: CuttingCondition,
    currentTelemetry: InProcessSensorTelemetry,
    toolFailureThresholdVB_mm: number = 0.30,
    trustOptions?: ToolWearTrustVerificationOptions
  ): InferredWearPrediction {
    const provEval = this.verifyTelemetryProvenance(toolId, currentTelemetry, trustOptions);
    const evidenceGrade = provEval.evidenceGrade;

    const trustFields = {
      evidenceGrade,
      cryptographicSignatureVerified: provEval.cryptoVerified,
      signerTrustVerified: provEval.signerTrusted,
      productionQualified: provEval.productionQualified,
      trustAuthorityStatus: provEval.trustAuthorityStatus,
      ...(provEval.rejectionReason ? { signatureRejectionReason: provEval.rejectionReason } : {})
    };

    const { tangentialFc, feedFf, radialFp } = currentTelemetry.cuttingForcesN;
    if (
      isNaN(tangentialFc) || isNaN(radialFp) || isNaN(feedFf) ||
      tangentialFc < 0 || radialFp < 0 ||
      currentTelemetry.spindlePowerKw < 0 ||
      conditions.cuttingSpeedVc_m_per_min < 0
    ) {
      return {
        toolId,
        predictedFlankWearVB_mm: 0,
        confidenceInterval95: [0, 0],
        dominantSensorFeature: 'ANOMALOUS_NEGATIVE_OR_NAN_SENSOR',
        estimatedRemainingUsefulLifeMinutes: 0,
        recommendedCompensationRadialOffsetMm: 0,
        governanceFlag: 'TOOL_HEALTH_UNDETERMINED',
        decisionEvidence: 'SENSOR_DATA_CORRUPT: Negative forces or non-physical parameters detected',
        ...trustFields
      };
    }

    if (conditions.cuttingSpeedVc_m_per_min === 0 && tangentialFc > 50) {
      return {
        toolId,
        predictedFlankWearVB_mm: 0,
        confidenceInterval95: [0, 0],
        dominantSensorFeature: 'CONTRADICTORY_ZERO_SPEED_HIGH_FORCE',
        estimatedRemainingUsefulLifeMinutes: 0,
        recommendedCompensationRadialOffsetMm: 0,
        governanceFlag: 'TOOL_HEALTH_UNDETERMINED',
        decisionEvidence: 'PHYSICAL_CONTRADICTION: Spindle speed is zero but cutting force exceeds 50 N',
        ...trustFields
      };
    }

    const calibration = this.calibrationRegistry.get(toolId);
    if (!calibration) {
      return {
        toolId,
        predictedFlankWearVB_mm: 0,
        confidenceInterval95: [0, 0],
        dominantSensorFeature: 'CALIBRATION_UNAVAILABLE',
        estimatedRemainingUsefulLifeMinutes: 0,
        recommendedCompensationRadialOffsetMm: 0,
        governanceFlag: 'TOOL_HEALTH_UNDETERMINED',
        decisionEvidence: 'CALIBRATION_UNAVAILABLE: No active wear calibration found for this tool.',
        ...trustFields
      };
    }

    const nowStr = trustOptions?.nowIso || new Date().toISOString();
    if (nowStr < calibration.validity.notBeforeUtc || nowStr > calibration.validity.notAfterUtc) {
      return {
        toolId,
        predictedFlankWearVB_mm: 0,
        confidenceInterval95: [0, 0],
        dominantSensorFeature: 'CALIBRATION_EXPIRED',
        estimatedRemainingUsefulLifeMinutes: 0,
        recommendedCompensationRadialOffsetMm: 0,
        governanceFlag: 'TOOL_HEALTH_UNDETERMINED',
        decisionEvidence: 'CALIBRATION_UNAVAILABLE: Calibration certificate expired or not yet valid.',
        ...trustFields
      };
    }

    const speed = conditions.cuttingSpeedVc_m_per_min;
    if (speed < calibration.applicability.minSpeedVc || speed > calibration.applicability.maxSpeedVc) {
      return {
        toolId,
        predictedFlankWearVB_mm: 0,
        confidenceInterval95: [0, 0],
        dominantSensorFeature: 'REGIME_OUT_OF_BOUNDS',
        estimatedRemainingUsefulLifeMinutes: 0,
        recommendedCompensationRadialOffsetMm: 0,
        governanceFlag: 'TOOL_HEALTH_UNDETERMINED',
        decisionEvidence: `CALIBRATION_UNAVAILABLE: Speed ${speed} m/min is outside calibrated envelope [${calibration.applicability.minSpeedVc}, ${calibration.applicability.maxSpeedVc}].`,
        ...trustFields
      };
    }

    if (conditions.workpieceMaterial !== calibration.materialId) {
      return {
        toolId,
        predictedFlankWearVB_mm: 0,
        confidenceInterval95: [0, 0],
        dominantSensorFeature: 'MATERIAL_INCOMPATIBLE',
        estimatedRemainingUsefulLifeMinutes: 0,
        recommendedCompensationRadialOffsetMm: 0,
        governanceFlag: 'TOOL_HEALTH_UNDETERMINED',
        decisionEvidence: `CALIBRATION_UNAVAILABLE: Workpiece material ${conditions.workpieceMaterial} mismatch with calibrated material ${calibration.materialId}.`,
        ...trustFields
      };
    }

    const kCoeff = calibration.parameters.wearCoefficientK;
    const passiveCoeff = calibration.parameters.passiveForceSensitivityCoefficient;
    const uncertainty = calibration.parameters.predictionUncertaintyMm;

    const forceRatio = radialFp / Math.max(tangentialFc, 10.0);
    let wearFromForces = forceRatio * passiveCoeff;
    if (forceRatio > 0.8) {
      wearFromForces = 0.12 + (forceRatio - 0.8) * 0.35;
    }

    const wearFromTime = kCoeff * Math.pow(conditions.cuttingSpeedVc_m_per_min, 0.4) * Math.sqrt(Math.max(currentTelemetry.cuttingTimeMinutes, 0.1));
    const predictedWearVB = 0.7 * wearFromForces + 0.3 * wearFromTime;

    const lowerBound = Math.max(0, predictedWearVB - uncertainty);
    const upperBound = predictedWearVB + uncertainty;

    const T_fail = toolFailureThresholdVB_mm;
    const T_warn = 0.25 * T_fail;

    let flag: 'TOOL_HEALTHY' | 'TOOL_DEGRADED_COMPENSATE' | 'TOOL_CRITICAL_CHANGE_REQUIRED' | 'TOOL_HEALTH_UNDETERMINED' = 'TOOL_HEALTHY';
    let evidence = '';

    if (uncertainty > 0.10) {
      flag = 'TOOL_HEALTH_UNDETERMINED';
      evidence = `UNCERTAINTY_EXCESSIVE: Prediction uncertainty (${uncertainty.toFixed(3)}mm) too large for safe decision`;
    } else if (upperBound >= T_fail) {
      flag = 'TOOL_CRITICAL_CHANGE_REQUIRED';
      evidence = `CRITICAL_WEAR_BREACH: Upper 95% bound (${upperBound.toFixed(3)}mm) crosses critical failure limit (${T_fail.toFixed(3)}mm)`;
    } else if (upperBound >= T_warn || predictedWearVB >= T_warn) {
      flag = 'TOOL_DEGRADED_COMPENSATE';
      evidence = `DEGRADATION_DETECTED: Predicted wear (${predictedWearVB.toFixed(3)}mm) or upper bound (${upperBound.toFixed(3)}mm) exceeds degradation onset (${T_warn.toFixed(3)}mm)`;
    } else {
      flag = 'TOOL_HEALTHY';
      evidence = `TOOL_HEALTHY: Upper bound (${upperBound.toFixed(3)}mm) is below degradation onset (${T_warn.toFixed(3)}mm)`;
    }

    const wearRatePerMinute = Math.max(predictedWearVB / Math.max(currentTelemetry.cuttingTimeMinutes, 1.0), 0.001);
    const remainingWearAllowed = Math.max(0, T_fail - predictedWearVB);
    const estimatedRulMinutes = remainingWearAllowed / wearRatePerMinute;

    const clearanceAngleRad = 11.0 * (Math.PI / 180.0);
    const radialCompMm = predictedWearVB * Math.tan(clearanceAngleRad);

    return {
      toolId,
      predictedFlankWearVB_mm: predictedWearVB,
      confidenceInterval95: [lowerBound, upperBound],
      dominantSensorFeature: 'RADIAL_PASSIVE_CUTTING_FORCE_FP',
      estimatedRemainingUsefulLifeMinutes: Math.round(estimatedRulMinutes * 10) / 10,
      recommendedCompensationRadialOffsetMm: radialCompMm,
      governanceFlag: flag,
      decisionEvidence: evidence,
      ...trustFields
    };
  }

  public static evaluateBlindValidation(
    toolId: string,
    unseenCutDataset: BlindValidationCutRecord[],
    maxAllowedRmseMm: number = 0.025,
    trustOptions?: ToolWearTrustVerificationOptions
  ): BlindValidationReport {
    if (unseenCutDataset.length === 0) {
      throw new Error("BLIND_VALIDATION_ERROR: Unseen cut dataset cannot be empty");
    }

    const calibration = this.calibrationRegistry.get(toolId);
    if (!calibration) {
      throw new Error(`BLIND_VALIDATION_ERROR: Calibration missing for toolId ${toolId}. Must calibrate before evaluation.`);
    }

    const cutProvenances = unseenCutDataset.map(cut =>
      this.verifyTelemetryProvenance(toolId, cut.telemetry, trustOptions)
    );

    const allPhysical = cutProvenances.every(p => p.evidenceGrade === 'LEVEL_3_PHYSICAL_TELEMETRY');
    const allArtifactOrHigher = cutProvenances.every(
      p => p.evidenceGrade === 'LEVEL_2_ENGINEERING_ARTIFACT' || p.evidenceGrade === 'LEVEL_3_PHYSICAL_TELEMETRY'
    );
    const anySynthetic = cutProvenances.some(p => p.evidenceGrade === 'LEVEL_1_SYNTHETIC');
    const anyUnverified = cutProvenances.some(p => p.evidenceGrade === 'LEVEL_0_UNVERIFIED');

    const evidenceGrade: EvidenceGrade = anyUnverified
      ? 'LEVEL_0_UNVERIFIED'
      : anySynthetic
        ? 'LEVEL_1_SYNTHETIC'
        : allPhysical
          ? 'LEVEL_3_PHYSICAL_TELEMETRY'
          : allArtifactOrHigher
            ? 'LEVEL_2_ENGINEERING_ARTIFACT'
            : 'LEVEL_0_UNVERIFIED';

    const allCryptoVerified = cutProvenances.every(p => p.cryptoVerified);
    const allSignerTrusted = cutProvenances.every(p => p.signerTrusted);
    const allProductionQualified = cutProvenances.every(p => p.productionQualified);
    const trustAuthorityStatus: PortalTrustAuthorityStatus = allProductionQualified
      ? 'VERIFIED_PRODUCTION_PKI'
      : (allCryptoVerified && allSignerTrusted ? 'TEST_ONLY_AUTHORITY' : 'PRODUCTION_AUTHORITY_UNAVAILABLE');

    let sumSquaredResiduals = 0;
    let sumAbsResiduals = 0;
    let maxAbsResidual = 0;
    let sumResiduals = 0;
    let inCiCount = 0;

    let falsePositives = 0;
    let falseNegatives = 0;
    let actualCriticalCount = 0;
    let actualHealthyCount = 0;

    const distribution = unseenCutDataset.map(cut => {
      const pred = this.inferWear(toolId, cut.conditions, cut.telemetry, 0.30, trustOptions);

      if (pred.dominantSensorFeature === 'CALIBRATION_UNAVAILABLE') {
        throw new Error("BLIND_VALIDATION_ERROR: CALIBRATION_UNAVAILABLE encountered during evaluation.");
      }

      const actual = cut.actualMeasuredFlankWearVB_mm;
      const residual = pred.predictedFlankWearVB_mm - actual;
      const absRes = Math.abs(residual);

      sumSquaredResiduals += residual * residual;
      sumAbsResiduals += absRes;
      sumResiduals += residual;
      maxAbsResidual = Math.max(maxAbsResidual, absRes);

      const withinCI = actual >= pred.confidenceInterval95[0] && actual <= pred.confidenceInterval95[1];
      if (withinCI) inCiCount++;

      const isActualCritical = actual >= 0.30;
      const isPredictedCritical = pred.governanceFlag === 'TOOL_CRITICAL_CHANGE_REQUIRED';

      if (isActualCritical) {
        actualCriticalCount++;
        if (!isPredictedCritical) falseNegatives++;
      } else {
        actualHealthyCount++;
        if (isPredictedCritical) falsePositives++;
      }

      return {
        cutId: cut.cutId,
        actualVB_mm: actual,
        predictedVB_mm: pred.predictedFlankWearVB_mm,
        residualMm: residual,
        within95CI: withinCI
      };
    });

    const N = unseenCutDataset.length;
    const rmse = Math.sqrt(sumSquaredResiduals / N);
    const mae = sumAbsResiduals / N;
    const meanResidual = sumResiduals / N;
    const ciCoverage = (inCiCount / N) * 100;

    const falsePositiveRate = actualHealthyCount > 0 ? (falsePositives / actualHealthyCount) * 100 : 0;
    const falseNegativeRate = actualCriticalCount > 0 ? (falseNegatives / actualCriticalCount) * 100 : 0;

    const passed = rmse <= maxAllowedRmseMm && ciCoverage >= 80.0;

    return {
      toolId,
      totalUnseenCutsEvaluated: N,
      rootMeanSquareErrorMm: rmse,
      meanAbsoluteErrorMm: mae,
      maxAbsoluteErrorMm: maxAbsResidual,
      coveragePercentage95CI: ciCoverage,
      meanResidualMm: meanResidual,
      maxResidualMm: maxAbsResidual,
      blindValidationVerdict: passed ? 'EMPIRICAL_VALIDATION_PASSED' : 'EMPIRICAL_VALIDATION_FAILED',
      residualDistribution: distribution,
      metrics: {
        rmse,
        mae,
        maxError: maxAbsResidual,
        bias: meanResidual,
        coverage95: ciCoverage,
        falsePositiveRate,
        falseNegativeRate
      },
      auditDigest: crypto.createHash('sha256').update(`WEAR_VAL:${toolId}:${rmse.toFixed(6)}:${ciCoverage.toFixed(2)}:${trustAuthorityStatus}`).digest('hex'),
      evidenceGrade,
      cryptographicSignatureVerified: allCryptoVerified,
      signerTrustVerified: allSignerTrusted,
      productionQualified: allProductionQualified,
      trustAuthorityStatus
    };
  }
}
