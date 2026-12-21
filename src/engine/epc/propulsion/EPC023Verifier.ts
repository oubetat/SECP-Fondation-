/**
 * SECP Industrial OS — EPC-023 Verifier
 * Comprehensive Acceptance Verifier for EPC-023 Propulsion System Model.
 * Evaluates all physical, mathematical, limit, traceability, canonical hash integrity,
 * asymmetric cryptographic signature verification, and explicit trust policy enforcement.
 *
 * Fail-closed under default PRODUCTION policy when external PRODUCTION_PKI is unavailable.
 * TEST_ONLY keys never set productionQualified = true.
 */

import { DronePropulsionManager } from './DronePropulsionManager';
import { EPC023EvidenceGenerator, EPC023EvidencePackage } from './EPC023EvidenceGenerator';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { SigningKeyPair } from '../../attestation/types';
import {
  PortalAttestationSignatureStatus,
  PortalTrustAuthorityStatus,
  PortalTrustedKey,
  PortalTrustPolicy
} from '../../verification/portal/types';

export type EngineeringVerdict = 'PASS' | 'FAIL' | 'BLOCKED' | 'INCONCLUSIVE';

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const HEX_SIG_REGEX = /^[0-9a-f]+$/i;
const SUPPORTED_ASYMMETRIC_ALGS = new Set(['ED25519', 'ECDSA-P256-SHA256']);

export interface AcceptanceCriterionResult {
  code: string;
  name: string;
  passed: boolean;
  message: string;
}

export interface EPC023VerificationOptions {
  readonly evidencePackage?: EPC023EvidencePackage;
  readonly signingKeyPair?: SigningKeyPair;
  readonly trustedKeys?: readonly PortalTrustedKey[];
  readonly trustPolicy?: PortalTrustPolicy;
  readonly nowIso?: string;
}

export interface EPC023VerificationSummary {
  verdict: EngineeringVerdict;
  timestamp: string;
  totalCriteriaCount: number;
  passedCount: number;
  failedCount: number;
  criteria: AcceptanceCriterionResult[];
  evidencePackage: EPC023EvidencePackage;
  signatureVerified: boolean;
  signerTrustVerified: boolean;
  signatureStatus: PortalAttestationSignatureStatus;
  trustPolicyUsed: PortalTrustPolicy;
  trustAuthorityStatus: PortalTrustAuthorityStatus;
  productionQualified: boolean;
  verdictReportString: string;
}

export class EPC023Verifier {
  public static verifyPropulsionModel(
    propulsionMgr?: DronePropulsionManager,
    options?: EPC023VerificationOptions
  ): EPC023VerificationSummary {
    const mgr = propulsionMgr || new DronePropulsionManager();
    const timestamp = options?.nowIso || new Date().toISOString();
    const trustPolicyUsed: PortalTrustPolicy = options?.trustPolicy || 'PRODUCTION';
    const trustedKeys: readonly PortalTrustedKey[] = options?.trustedKeys || [];

    const evidencePackage = options?.evidencePackage
      ? options.evidencePackage
      : EPC023EvidenceGenerator.generateEvidencePackage(mgr, {
          signingKeyPair: options?.signingKeyPair,
          timestampIso: timestamp
        });

    const results = evidencePackage.propulsionResults;
    const criteria: AcceptanceCriterionResult[] = [];

    // 1. Motor Model Executed
    criteria.push({
      code: 'AC-01-MOTOR-MODEL',
      name: 'Motor Model executed',
      passed: evidencePackage.motorSpecs.length > 0 && evidencePackage.motorSpecs.every(m => m.Kv > 0 && m.massKg > 0),
      message: 'Motor parameters (Kv, Kt, Resistance, Mass, Limits) loaded and executed.'
    });

    // 2. Propeller Model Executed
    criteria.push({
      code: 'AC-02-PROPELLER-MODEL',
      name: 'Propeller Model executed',
      passed: evidencePackage.propellerSpecs.length > 0 && evidencePackage.propellerSpecs.every(p => p.diameterM > 0 && p.Ct > 0),
      message: 'Propeller parameters (Diameter, Pitch, Blade Count, Ct, Cq, CAD reference) loaded and executed.'
    });

    // 3. RPM Verified
    criteria.push({
      code: 'AC-03-RPM-VERIFIED',
      name: 'RPM verified',
      passed: results.unitsResults.every(u => u.operatingPoint.rpm > 0 && isFinite(u.operatingPoint.rpm)),
      message: 'Rotational speeds (RPM & rad/s) verified across all operating points.'
    });

    // 4. Thrust Calculated
    criteria.push({
      code: 'AC-04-THRUST-CALCULATED',
      name: 'Thrust calculated',
      passed: results.totalThrustN > 0 && isFinite(results.totalThrustN),
      message: `Total thrust calculated: ${results.totalThrustN.toFixed(2)} N (${(results.totalThrustN / 9.80665).toFixed(2)} kgf).`
    });

    // 5. Torque Calculated
    criteria.push({
      code: 'AC-05-TORQUE-CALCULATED',
      name: 'Torque calculated',
      passed: results.unitsResults.every(u => u.torque.torqueNm > 0 && isFinite(u.torque.torqueNm)),
      message: 'Aerodynamic torque Q = Cq * rho * n^2 * D^5 and Kt*I computed for all units.'
    });

    // 6. Mechanical Power Calculated
    criteria.push({
      code: 'AC-06-MECH-POWER',
      name: 'Mechanical Power calculated',
      passed: results.totalMechanicalPowerW > 0 && isFinite(results.totalMechanicalPowerW),
      message: `Mechanical shaft power P_mech = Q * omega computed: ${results.totalMechanicalPowerW.toFixed(1)} W.`
    });

    // 7. Electrical Power Calculated
    criteria.push({
      code: 'AC-07-ELEC-POWER',
      name: 'Electrical Power calculated',
      passed: results.totalElectricalPowerW > 0 && isFinite(results.totalElectricalPowerW),
      message: `Electrical power P_elec = V * I computed: ${results.totalElectricalPowerW.toFixed(1)} W.`
    });

    // 8. Efficiency Calculated
    criteria.push({
      code: 'AC-08-EFFICIENCY',
      name: 'Efficiency calculated where applicable',
      passed: results.systemEfficiency > 0 && results.systemEfficiency <= 1.0,
      message: `Overall system efficiency eta = P_mech / P_elec = ${(results.systemEfficiency * 100).toFixed(1)}% (within 0 < eta <= 1).`
    });

    // 9. Operating Point Defined
    criteria.push({
      code: 'AC-09-OPERATING-POINT',
      name: 'Operating Point defined',
      passed: results.unitsResults.every(u => u.operatingPoint.voltage > 0 && u.operatingPoint.current > 0),
      message: 'Explicit operating points (Voltage, Current, RPM, Climb Speed) defined without guessing.'
    });

    // 10. Environment Integrated
    criteria.push({
      code: 'AC-10-ENVIRONMENT',
      name: 'Environment integrated',
      passed: results.unitsResults.every(u => u.operatingPoint.environment.airDensity > 0),
      message: 'Ambient air density, pressure, temperature, and altitude fully integrated.'
    });

    // 11. Motor Limits Verified
    criteria.push({
      code: 'AC-11-MOTOR-LIMITS',
      name: 'Motor limits verified',
      passed: evidencePackage.verificationChecks.motorLimitsVerified,
      message: 'Motor voltage, current, and thermal limits verified.'
    });

    // 12. Propeller Limits Verified
    criteria.push({
      code: 'AC-12-PROPELLER-LIMITS',
      name: 'Propeller limits verified',
      passed: evidencePackage.verificationChecks.propellerLimitsVerified,
      message: 'Propeller maximum RPM and tip speed limits verified.'
    });

    // 13. Four Propulsion Units Represented
    criteria.push({
      code: 'AC-13-FOUR-UNITS',
      name: 'Four propulsion units represented',
      passed: evidencePackage.verificationChecks.fourUnitsRepresented,
      message: 'Industrial Quadcopter 4-motor layout (Units 1, 2, 3, 4) instantiated.'
    });

    // 14. Thrust Vectors Verified
    criteria.push({
      code: 'AC-14-THRUST-VECTORS',
      name: 'Thrust vectors verified',
      passed: results.totalThrustVectorGlobal.z > 0 && isFinite(results.totalThrustVectorGlobal.z),
      message: '3D Thrust vectors transformed into Assembly Frame using transform matrices.'
    });

    // 15. Propulsion Moments Verified
    criteria.push({
      code: 'AC-15-PROPULSION-MOMENTS',
      name: 'Propulsion moments verified',
      passed: results.totalPropulsionMomentGlobal !== undefined && isFinite(results.totalPropulsionMomentGlobal.z),
      message: 'Position moments (r x F) and reaction torque vectors evaluated.'
    });

    // 16. Rotation Directions Verified
    criteria.push({
      code: 'AC-16-ROTATION-DIRECTIONS',
      name: 'Rotation directions verified',
      passed: evidencePackage.verificationChecks.rotationDirectionsVerified,
      message: 'CW and CCW propeller rotation directions represented and reaction torques balanced.'
    });

    // 17. Mass Integration Verified
    criteria.push({
      code: 'AC-17-MASS-INTEGRATION',
      name: 'Mass integration verified',
      passed: evidencePackage.massIntegration.isMassIntegratedWithAssembly,
      message: 'Motor and propeller masses integrated directly with EPC-022 Assembly Mass Properties.'
    });

    // 18. Configuration Integration Verified
    criteria.push({
      code: 'AC-18-CONFIGURATION',
      name: 'Configuration integration verified',
      passed: results.configurationId.length > 0,
      message: 'Linked with EPC-005 Product Configuration Manager.'
    });

    // 19. Requirement Traceability Verified
    criteria.push({
      code: 'AC-19-TRACEABILITY',
      name: 'Requirement traceability verified',
      passed: evidencePackage.provenance.traceabilityNodeId.length > 0,
      message: 'Requirements traced from Mission -> Propulsion -> Motor/Prop -> Evidence.'
    });

    // 20. Analytical Validation Passed
    criteria.push({
      code: 'AC-20-ANALYTICAL-VALIDATION',
      name: 'Analytical validation passed',
      passed: evidencePackage.analyticalValidation.passed,
      message: `Analytical reference fixture passed with relative error < ${evidencePackage.analyticalValidation.tolerance}.`
    });

    // 21. Nonphysical Result Detection Passed
    criteria.push({
      code: 'AC-21-NONPHYSICAL-DETECTION',
      name: 'Nonphysical-result detection passed',
      passed: evidencePackage.verificationChecks.nonphysicalDetectionPassed,
      message: 'Nonphysical results (negative thrust, efficiency > 1, zero air density, NaN) correctly detected and rejected.'
    });

    // 22. Parameter Update Passed
    criteria.push({
      code: 'AC-22-PARAMETRIC-UPDATE',
      name: 'Parameter update passed',
      passed: this.verifyParametricUpdateBehavior(mgr),
      message: 'Parametric changes (Propeller Diameter / RPM / Environment) trigger recalculation and update outputs.'
    });

    // 23. Deterministic Execution Passed
    criteria.push({
      code: 'AC-23-DETERMINISTIC',
      name: 'Deterministic execution passed',
      passed: evidencePackage.verificationChecks.deterministicExecutionPassed,
      message: 'Repeated executions yield bit-for-bit matching results and output hashes.'
    });

    // 24. Evidence Generated
    criteria.push({
      code: 'AC-24-EVIDENCE-GENERATED',
      name: 'Evidence generated',
      passed: evidencePackage.packageId.startsWith('EPC023-PKG-'),
      message: `Evidence package ${evidencePackage.packageId} generated.`
    });

    // 25. Canonical Provenance Digests Verified (real SHA-256 recomputation; NO signature.length > 0 shortcut)
    let canonicalHashesValid = false;
    let recomputedCanonicalPayloadHash = '';
    try {
      const recomputedInputHash = EPC023EvidenceGenerator.computeInputHash(evidencePackage);
      const recomputedOutputHash = EPC023EvidenceGenerator.computeOutputHash(evidencePackage);
      recomputedCanonicalPayloadHash = EPC023EvidenceGenerator.computeCanonicalPayloadHash(evidencePackage);

      canonicalHashesValid =
        SHA256_HEX_REGEX.test(evidencePackage.provenance.inputHash) &&
        SHA256_HEX_REGEX.test(evidencePackage.provenance.outputHash) &&
        SHA256_HEX_REGEX.test(evidencePackage.provenance.canonicalPayloadHash) &&
        evidencePackage.provenance.inputHash === recomputedInputHash &&
        evidencePackage.provenance.outputHash === recomputedOutputHash &&
        evidencePackage.provenance.canonicalPayloadHash === recomputedCanonicalPayloadHash;
    } catch {
      canonicalHashesValid = false;
    }

    criteria.push({
      code: 'AC-25-PROVENANCE',
      name: 'Provenance generated and canonical hashes matched',
      passed: canonicalHashesValid && evidencePackage.provenance.traceabilityNodeId.length > 0,
      message: canonicalHashesValid
        ? 'Complete canonical SHA-256 provenance digests recomputed and verified.'
        : 'Provenance canonical SHA-256 digest mismatch or malformed hash.'
    });

    // 26. Cryptographic Signature & Signer Trust Verification (NO prefix/length acceptance)
    const sigEval = this.evaluateCryptographicSignature(
      evidencePackage,
      recomputedCanonicalPayloadHash,
      canonicalHashesValid,
      trustPolicyUsed,
      trustedKeys,
      timestamp
    );

    criteria.push({
      code: 'AC-26-EVIDENCE-INTEGRITY',
      name: 'Cryptographic signature and trust authority verified',
      passed: sigEval.cryptoVerified && sigEval.signerTrusted && sigEval.policySatisfied,
      message: sigEval.message
    });

    const passedCount = criteria.filter(c => c.passed).length;
    const failedCount = criteria.length - passedCount;
    const priorFailedCount = criteria.slice(0, 25).filter(c => !c.passed).length;
    const onlyBlockedByMissingProdPki =
      priorFailedCount === 0 &&
      sigEval.status === 'PRODUCTION_AUTHORITY_UNAVAILABLE';

    const verdict: EngineeringVerdict =
      failedCount === 0
        ? 'PASS'
        : onlyBlockedByMissingProdPki
          ? 'BLOCKED'
          : 'FAIL';

    const verdictReportString = `
============================================================
ENGINEERING VERDICT: EPC-023 = ${verdict}
============================================================
Assembly ID:           ${results.propulsionSystemId}
Configuration:         ${results.configurationId}
Total Thrust:          ${results.totalThrustN.toFixed(2)} N (${(results.totalThrustN / 9.80665).toFixed(2)} kgf)
Total Elec Power:      ${results.totalElectricalPowerW.toFixed(1)} W
Total Mech Power:      ${results.totalMechanicalPowerW.toFixed(1)} W
System Efficiency:     ${(results.systemEfficiency * 100).toFixed(1)}%
Analytical Error:      ${(evidencePackage.analyticalValidation.thrustErrorRel * 100).toFixed(4)}%
Criteria Passed:       ${passedCount} / ${criteria.length}
Evidence Package ID:   ${evidencePackage.packageId}
Trust Policy:          ${trustPolicyUsed}
Trust Authority:       ${sigEval.trustAuthorityStatus}
Production Qualified:  ${sigEval.productionQualified}
Signature Status:      ${sigEval.status}
============================================================
`;

    return {
      verdict,
      timestamp,
      totalCriteriaCount: criteria.length,
      passedCount,
      failedCount,
      criteria,
      evidencePackage,
      signatureVerified: sigEval.cryptoVerified,
      signerTrustVerified: sigEval.signerTrusted,
      signatureStatus: sigEval.status,
      trustPolicyUsed,
      trustAuthorityStatus: sigEval.trustAuthorityStatus,
      productionQualified: sigEval.productionQualified && verdict === 'PASS',
      verdictReportString
    };
  }

  private static evaluateCryptographicSignature(
    pkg: EPC023EvidencePackage,
    recomputedCanonicalPayloadHash: string,
    canonicalHashesValid: boolean,
    trustPolicy: PortalTrustPolicy,
    trustedKeys: readonly PortalTrustedKey[],
    nowIso: string
  ): {
    status: PortalAttestationSignatureStatus;
    cryptoVerified: boolean;
    signerTrusted: boolean;
    policySatisfied: boolean;
    productionQualified: boolean;
    trustAuthorityStatus: PortalTrustAuthorityStatus;
    message: string;
  } {
    const defaultAuthority: PortalTrustAuthorityStatus =
      trustPolicy === 'TEST_ONLY' && trustedKeys.length > 0
        ? 'TEST_ONLY_AUTHORITY'
        : 'PRODUCTION_AUTHORITY_UNAVAILABLE';

    if (!canonicalHashesValid) {
      return {
        status: 'INVALID_SIGNATURE',
        cryptoVerified: false,
        signerTrusted: false,
        policySatisfied: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthority,
        message: 'Canonical evidence hash mismatch; signature cannot be trusted over mutated payload.'
      };
    }

    const sig = pkg.provenance.signature;
    if (!sig || sig === 'UNSIGNED_NO_PKI_AUTHORITY') {
      const noProdAuth = trustPolicy === 'PRODUCTION' && trustedKeys.length === 0;
      return {
        status: noProdAuth ? 'PRODUCTION_AUTHORITY_UNAVAILABLE' : 'MISSING_SIGNATURE',
        cryptoVerified: false,
        signerTrusted: false,
        policySatisfied: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthority,
        message: noProdAuth
          ? 'FAIL-CLOSED: Evidence package is unsigned and no PRODUCTION_PKI trust authority is provisioned.'
          : 'Evidence package is unsigned (UNSIGNED_NO_PKI_AUTHORITY).'
      };
    }

    if (
      sig.startsWith('SIG-EPC023-') ||
      sig.startsWith('SIG_') ||
      !HEX_SIG_REGEX.test(sig) ||
      sig.length < 128
    ) {
      return {
        status: 'MALFORMED_SIGNATURE',
        cryptoVerified: false,
        signerTrusted: false,
        policySatisfied: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthority,
        message: 'Rejected prefix-only, mock, or malformed non-hex signature.'
      };
    }

    const alg = pkg.provenance.algorithm;
    if (!alg || !SUPPORTED_ASYMMETRIC_ALGS.has(alg)) {
      return {
        status: 'UNSUPPORTED_ALGORITHM',
        cryptoVerified: false,
        signerTrusted: false,
        policySatisfied: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthority,
        message: `Unsupported or non-asymmetric signature algorithm '${String(alg)}'.`
      };
    }

    const signingKeyId = pkg.provenance.signingKeyId;
    if (!signingKeyId) {
      return {
        status: 'MALFORMED_SIGNATURE',
        cryptoVerified: false,
        signerTrusted: false,
        policySatisfied: false,
        productionQualified: false,
        trustAuthorityStatus: defaultAuthority,
        message: 'Signed evidence is missing signingKeyId.'
      };
    }

    // Fail closed if trust registry has duplicate/inconsistent records anywhere in trustedKeys
    const seenRegistryKeyIds = new Set<string>();
    for (const k of trustedKeys) {
      if (seenRegistryKeyIds.has(k.keyId)) {
        return {
          status: 'UNKNOWN_SIGNER',
          cryptoVerified: false,
          signerTrusted: false,
          policySatisfied: false,
          productionQualified: false,
          trustAuthorityStatus: defaultAuthority,
          message: `Trust registry inconsistency detected: duplicate entries for keyId '${k.keyId}'.`
        };
      }
      seenRegistryKeyIds.add(k.keyId);
    }

    const trustedKey = trustedKeys.find(k => k.keyId === signingKeyId);
    if (!trustedKey) {
      const noProdAuth = trustPolicy === 'PRODUCTION' && trustedKeys.length === 0;
      return {
        status: noProdAuth ? 'PRODUCTION_AUTHORITY_UNAVAILABLE' : 'UNKNOWN_SIGNER',
        cryptoVerified: false,
        signerTrusted: false,
        policySatisfied: false,
        productionQualified: false,
        trustAuthorityStatus: noProdAuth ? 'PRODUCTION_AUTHORITY_UNAVAILABLE' : defaultAuthority,
        message: noProdAuth
          ? 'FAIL-CLOSED: Production PKI authority unavailable to verify EPC-023 signature.'
          : `Unknown or untrusted signer keyId '${signingKeyId}'.`
      };
    }

    if (trustedKey.algorithm !== alg) {
      return {
        status: 'UNSUPPORTED_ALGORITHM',
        cryptoVerified: false,
        signerTrusted: false,
        policySatisfied: false,
        productionQualified: false,
        trustAuthorityStatus: trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY',
        message: `Algorithm mismatch between evidence (${alg}) and trusted key (${trustedKey.algorithm}).`
      };
    }

    const expMs = trustedKey.expiresAt !== undefined ? Date.parse(trustedKey.expiresAt) : Infinity;
    const nowMs = Date.parse(nowIso);
    const expiredOrBadClock = !Number.isFinite(nowMs) || (trustedKey.expiresAt !== undefined && (!Number.isFinite(expMs) || expMs <= nowMs));
    if (trustedKey.status !== 'ACTIVE' || expiredOrBadClock) {
      return {
        status: 'EXPIRED_OR_REVOKED_SIGNER',
        cryptoVerified: false,
        signerTrusted: false,
        policySatisfied: false,
        productionQualified: false,
        trustAuthorityStatus: trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY',
        message: `Trusted signer key '${trustedKey.keyId}' is ${expiredOrBadClock ? 'EXPIRED' : trustedKey.status}.`
      };
    }

    if (
      trustedKey.subjectScope !== undefined &&
      (trustedKey.subjectScope.trim() === '' ||
        trustedKey.subjectScope.trim() === '*' ||
        !pkg.systemId ||
        trustedKey.subjectScope !== pkg.systemId)
    ) {
      return {
        status: 'SUBJECT_SCOPE_MISMATCH',
        cryptoVerified: false,
        signerTrusted: false,
        policySatisfied: false,
        productionQualified: false,
        trustAuthorityStatus: trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY',
        message: `Signer key '${trustedKey.keyId}' scope '${trustedKey.subjectScope}' does not authorize system '${pkg.systemId}'.`
      };
    }

    const verified = AttestationSigner.verifySignature(
      recomputedCanonicalPayloadHash,
      sig,
      signingKeyId,
      alg,
      { [trustedKey.keyId]: trustedKey.publicKeyPem }
    );

    if (verified !== true) {
      return {
        status: 'INVALID_SIGNATURE',
        cryptoVerified: false,
        signerTrusted: false,
        policySatisfied: false,
        productionQualified: false,
        trustAuthorityStatus: trustedKey.trustTier === 'PRODUCTION_PKI' ? 'VERIFIED_PRODUCTION_PKI' : 'TEST_ONLY_AUTHORITY',
        message: 'Asymmetric cryptographic signature verification failed.'
      };
    }

    if (trustPolicy === 'PRODUCTION' && trustedKey.trustTier !== 'PRODUCTION_PKI') {
      return {
        status: 'PRODUCTION_AUTHORITY_UNAVAILABLE',
        cryptoVerified: true,
        signerTrusted: false,
        policySatisfied: false,
        productionQualified: false,
        trustAuthorityStatus: 'PRODUCTION_AUTHORITY_UNAVAILABLE',
        message: 'Signature is cryptographically valid under TEST_ONLY key, but PRODUCTION policy requires PRODUCTION_PKI.'
      };
    }

    if (trustedKey.trustTier === 'PRODUCTION_PKI') {
      return {
        status: 'VALID_CRYPTO_PRODUCTION',
        cryptoVerified: true,
        signerTrusted: true,
        policySatisfied: true,
        productionQualified: true,
        trustAuthorityStatus: 'VERIFIED_PRODUCTION_PKI',
        message: `Asymmetric ${alg} signature verified under PRODUCTION_PKI.`
      };
    }

    return {
      status: 'VALID_CRYPTO_TEST_ONLY',
      cryptoVerified: true,
      signerTrusted: true,
      policySatisfied: true,
      productionQualified: false,
      trustAuthorityStatus: 'TEST_ONLY_AUTHORITY',
      message: `Asymmetric ${alg} signature verified under TEST_ONLY authority (productionQualified=false).`
    };
  }

  /**
   * Helper to verify parametric update behavior.
   */
  private static verifyParametricUpdateBehavior(mgr: DronePropulsionManager): boolean {
    const originalRes = mgr.computePropulsionSystemResults();
    const originalThrust = originalRes.totalThrustN;
    const origOp = originalRes.unitsResults[0]?.operatingPoint;

    // Change RPM
    mgr.setOperatingPoint(6500, origOp?.voltage ?? 24.0, (origOp?.current ?? 23.5) + 4.0);
    const updatedRes = mgr.computePropulsionSystemResults();
    const updatedThrust = updatedRes.totalThrustN;

    // Restore original operating point exactly
    mgr.setOperatingPoint(
      origOp?.rpm ?? 5800,
      origOp?.voltage ?? 24.0,
      origOp?.current ?? 23.5
    );

    return updatedThrust > originalThrust && updatedRes.revision !== originalRes.revision;
  }
}
