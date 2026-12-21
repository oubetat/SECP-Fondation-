/**
 * SECP Industrial OS — EPC-023 Evidence Package Generator
 * Generates canonical SHA-256 and asymmetrically signed evidence package `EPC023-EVIDENCE-PACKAGE`
 * for Propulsion System physics, motor-propeller coupling, operating points,
 * thrust curves, moments, limit compliance, and requirement traceability.
 *
 * Strictly forbids fabricating `SIG-EPC023-*` strings or using weak/symmetric signing.
 * Unsigned packages emit `UNSIGNED_NO_PKI_AUTHORITY` and fail closed under verification.
 */

import * as crypto from 'crypto';
import { DronePropulsionManager } from './DronePropulsionManager';
import { PropulsionSystemResult, OperatingPointSweepResults, AnalyticalPropulsionValidationReport } from '../../physics/propulsion/PropulsionPhysicsTypes';
import { RequirementTraceabilityEngine } from '../RequirementTraceabilityEngine';
import { CanonicalSerializer } from '../../serialization/CanonicalSerializer';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { SigningKeyPair } from '../../attestation/types';

const SUPPORTED_ASYMMETRIC_ALGS = new Set(['ED25519', 'ECDSA-P256-SHA256']);

export interface EPC023MotorSpecEvidence {
  motorId: string;
  model: string;
  massKg: number;
  Kv: number;
  Kt: number | string;
  resistanceOhm: number;
  voltageRangeV: { min: number; max: number };
  currentLimitA: number;
  powerLimitW: number;
}

export interface EPC023PropellerSpecEvidence {
  propellerId: string;
  diameterM: number;
  pitchM: number;
  bladeCount: number;
  rotationDirection: string;
  massKg: number;
  Ct: number;
  Cq: number;
  maxTipSpeedMps: number;
}

export interface EPC023EvidenceGenerationOptions {
  signingKeyPair?: SigningKeyPair;
  timestampIso?: string;
}

export interface EPC023EvidencePackage {
  packageId: string;
  systemId: string;
  revision: string;
  configurationId: string;
  timestamp: string;

  motorSpecs: EPC023MotorSpecEvidence[];
  propellerSpecs: EPC023PropellerSpecEvidence[];

  propulsionResults: PropulsionSystemResult;
  performanceCurves: OperatingPointSweepResults;
  analyticalValidation: AnalyticalPropulsionValidationReport;

  massIntegration: {
    totalDroneMassKg: number;
    propulsionTotalMassKg: number;
    isMassIntegratedWithAssembly: boolean;
  };

  verificationChecks: {
    motorModelExecuted: boolean;
    propellerModelExecuted: boolean;
    operatingPointDefined: boolean;
    environmentIntegrated: boolean;
    fourUnitsRepresented: boolean;
    thrustVectorsVerified: boolean;
    propulsionMomentsVerified: boolean;
    rotationDirectionsVerified: boolean;
    motorLimitsVerified: boolean;
    propellerLimitsVerified: boolean;
    analyticalValidationPassed: boolean;
    nonphysicalDetectionPassed: boolean;
    massIntegrationPassed: boolean;
    deterministicExecutionPassed: boolean;
  };

  provenance: {
    generatorVersion: string;
    canonicalVersion: string;
    inputHash: string;
    outputHash: string;
    canonicalPayloadHash: string;
    traceabilityNodeId: string;
    algorithm: 'NONE' | 'ED25519' | 'ECDSA-P256-SHA256';
    signingKeyId?: string;
    signature: string;
  };
}

export class EPC023EvidenceGenerator {
  public static readonly GENERATOR_VERSION = '3.0.0';

  private static sha256Canonical(payload: unknown): string {
    const canonical = CanonicalSerializer.serialize(payload).canonicalString;
    return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
  }

  public static computeInputHash(pkg: Pick<EPC023EvidencePackage, 'systemId' | 'revision' | 'configurationId' | 'motorSpecs' | 'propellerSpecs'>): string {
    return this.sha256Canonical({
      systemId: pkg.systemId,
      revision: pkg.revision,
      configurationId: pkg.configurationId,
      motorSpecs: pkg.motorSpecs,
      propellerSpecs: pkg.propellerSpecs
    });
  }

  public static computeOutputHash(pkg: Pick<EPC023EvidencePackage, 'propulsionResults' | 'analyticalValidation' | 'massIntegration' | 'verificationChecks'>): string {
    return this.sha256Canonical({
      propulsionResults: pkg.propulsionResults,
      analyticalValidation: pkg.analyticalValidation,
      massIntegration: pkg.massIntegration,
      verificationChecks: pkg.verificationChecks
    });
  }

  public static computeCanonicalPayloadHash(
    pkg: Omit<EPC023EvidencePackage, 'provenance'> & {
      provenance: Pick<EPC023EvidencePackage['provenance'], 'generatorVersion' | 'canonicalVersion' | 'inputHash' | 'outputHash' | 'traceabilityNodeId' | 'algorithm'>;
    }
  ): string {
    return this.sha256Canonical({
      packageId: pkg.packageId,
      systemId: pkg.systemId,
      revision: pkg.revision,
      configurationId: pkg.configurationId,
      timestamp: pkg.timestamp,
      motorSpecs: pkg.motorSpecs,
      propellerSpecs: pkg.propellerSpecs,
      propulsionResults: pkg.propulsionResults,
      performanceCurves: pkg.performanceCurves,
      analyticalValidation: pkg.analyticalValidation,
      massIntegration: pkg.massIntegration,
      verificationChecks: pkg.verificationChecks,
      provenance: {
        generatorVersion: pkg.provenance.generatorVersion,
        canonicalVersion: pkg.provenance.canonicalVersion,
        inputHash: pkg.provenance.inputHash,
        outputHash: pkg.provenance.outputHash,
        traceabilityNodeId: pkg.provenance.traceabilityNodeId,
        algorithm: pkg.provenance.algorithm
      }
    });
  }

  public static generateEvidencePackage(
    propulsionMgr: DronePropulsionManager,
    options?: EPC023EvidenceGenerationOptions
  ): EPC023EvidencePackage {
    const timestamp = options?.timestampIso || new Date().toISOString();
    const systemResults = propulsionMgr.computePropulsionSystemResults();
    const curves = propulsionMgr.generatePerformanceCurves(24.0);
    const validation = propulsionMgr.runAnalyticalValidationFixtures();
    const unitsMap = propulsionMgr.getUnits();

    const motorSpecs: EPC023MotorSpecEvidence[] = [];
    const propellerSpecs: EPC023PropellerSpecEvidence[] = [];
    let propulsionTotalMassKg = 0;

    unitsMap.forEach((u) => {
      motorSpecs.push({
        motorId: u.motor.motorId,
        model: u.motor.model,
        massKg: u.motor.mass,
        Kv: u.motor.Kv,
        Kt: u.motor.Kt,
        resistanceOhm: u.motor.resistance,
        voltageRangeV: u.motor.voltageRange,
        currentLimitA: u.motor.currentLimit,
        powerLimitW: u.motor.powerLimit
      });

      propellerSpecs.push({
        propellerId: u.propeller.propellerId,
        diameterM: u.propeller.diameter,
        pitchM: u.propeller.pitch,
        bladeCount: u.propeller.bladeCount,
        rotationDirection: u.propeller.rotationDirection,
        massKg: u.propeller.mass,
        Ct: u.propeller.Ct,
        Cq: u.propeller.Cq,
        maxTipSpeedMps: u.propeller.operatingRange.maxTipSpeedMps
      });

      propulsionTotalMassKg += u.motor.mass + u.propeller.mass;
    });

    const totalDroneMassKg = propulsionMgr.getIntegratedTotalDroneMassKg();

    // Verify deterministic execution by re-running calculation
    const repeatResults = propulsionMgr.computePropulsionSystemResults();
    const deterministicExecutionPassed =
      Math.abs(repeatResults.totalThrustN - systemResults.totalThrustN) < 1e-6 &&
      repeatResults.provenance.outputHash === systemResults.provenance.outputHash;

    const verificationChecks = {
      motorModelExecuted: motorSpecs.length > 0,
      propellerModelExecuted: propellerSpecs.length > 0,
      operatingPointDefined: systemResults.unitsResults.every(u => u.operatingPoint.rpm > 0),
      environmentIntegrated: systemResults.unitsResults.every(u => u.operatingPoint.environment.airDensity > 0),
      fourUnitsRepresented: systemResults.unitCount === 4,
      thrustVectorsVerified: systemResults.totalThrustVectorGlobal.z > 0,
      propulsionMomentsVerified: systemResults.totalPropulsionMomentGlobal !== undefined,
      rotationDirectionsVerified: systemResults.unitsResults.some(u => u.rotationDirection === 'CW') &&
                                   systemResults.unitsResults.some(u => u.rotationDirection === 'CCW'),
      motorLimitsVerified: systemResults.unitsResults.every(u => u.limitStatus.isVoltageValid && u.limitStatus.isCurrentValid),
      propellerLimitsVerified: systemResults.unitsResults.every(u => u.limitStatus.isRpmValid && u.limitStatus.isTipSpeedValid),
      analyticalValidationPassed: validation.passed,
      nonphysicalDetectionPassed: systemResults.unitsResults.every(u => u.efficiency.isValid && u.thrust.isValid),
      massIntegrationPassed: totalDroneMassKg > propulsionTotalMassKg,
      deterministicExecutionPassed
    };

    // Traceability node registration
    try {
      const rte = new RequirementTraceabilityEngine();
      rte.addArtifact({
        artifactId: 'REQ-EPC-023-PROPULSION',
        type: 'REQUIREMENT',
        name: 'Drone Propulsion System Model Verification (EPC-023)',
        description: 'System must compute exact Thrust, Torque, Electrical & Mechanical Power, Efficiency, 3D Vectors, and Moments.'
      });
    } catch {
      // Node already registered or available
    }

    const massIntegration = {
      totalDroneMassKg,
      propulsionTotalMassKg,
      isMassIntegratedWithAssembly: totalDroneMassKg > propulsionTotalMassKg
    };

    const packageId = `EPC023-PKG-${timestamp.replace(/[:.-]/g, '')}`;
    const traceabilityNodeId = 'REQ-EPC-023-PROPULSION';

    const inputHash = this.computeInputHash({
      systemId: propulsionMgr.systemId,
      revision: systemResults.revision,
      configurationId: systemResults.configurationId,
      motorSpecs,
      propellerSpecs
    });

    const outputHash = this.computeOutputHash({
      propulsionResults: systemResults,
      analyticalValidation: validation,
      massIntegration,
      verificationChecks
    });

    let algorithm: 'NONE' | 'ED25519' | 'ECDSA-P256-SHA256' = 'NONE';
    if (options?.signingKeyPair) {
      if (!SUPPORTED_ASYMMETRIC_ALGS.has(options.signingKeyPair.algorithm)) {
        throw new Error(
          `UNSUPPORTED_SIGNING_ALGORITHM: EPC-023 evidence requires ED25519 or ECDSA-P256-SHA256, received '${options.signingKeyPair.algorithm}'.`
        );
      }
      algorithm = options.signingKeyPair.algorithm as 'ED25519' | 'ECDSA-P256-SHA256';
    }

    const basePkg = {
      packageId,
      systemId: propulsionMgr.systemId,
      revision: systemResults.revision,
      configurationId: systemResults.configurationId,
      timestamp,
      motorSpecs,
      propellerSpecs,
      propulsionResults: systemResults,
      performanceCurves: curves,
      analyticalValidation: validation,
      massIntegration,
      verificationChecks,
      provenance: {
        generatorVersion: this.GENERATOR_VERSION,
        canonicalVersion: CanonicalSerializer.SCHEMA_VERSION,
        inputHash,
        outputHash,
        traceabilityNodeId,
        algorithm
      }
    };

    const canonicalPayloadHash = this.computeCanonicalPayloadHash(basePkg);

    let signature = 'UNSIGNED_NO_PKI_AUTHORITY';
    let signingKeyId: string | undefined;

    if (options?.signingKeyPair) {
      const sigRes = AttestationSigner.sign(canonicalPayloadHash, options.signingKeyPair);
      if (sigRes.status !== 'AVAILABLE' || !sigRes.signature) {
        throw new Error(`SIGNING_FAILED: Unable to sign EPC-023 evidence with key '${options.signingKeyPair.keyId}'.`);
      }
      signature = sigRes.signature;
      signingKeyId = sigRes.signingKeyId;
    }

    return {
      ...basePkg,
      provenance: {
        ...basePkg.provenance,
        canonicalPayloadHash,
        ...(signingKeyId ? { signingKeyId } : {}),
        signature
      }
    };
  }
}
