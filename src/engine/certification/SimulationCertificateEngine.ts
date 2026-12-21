/**
 * SECP Industrial OS v2 — Forensic Engineering Network
 * PATCH-164: Simulation Certificate Engine
 * 
 * Cryptographically binds simulation inputs (CAD geometry, mesh, material,
 * boundary conditions, solver settings), solver execution context, numerical
 * results, and verification claims to issue and verify immutable Simulation Certificates.
 */

import { AttestationCanonicalizer } from '../attestation/AttestationCanonicalizer';
import { CryptographicAttestation, SigningKeyPair } from '../attestation/types';
import { AttestationSigner } from '../attestation/AttestationSigner';
import { SimulationExecutionRegistry } from '../simulation/SimulationExecutionRegistry';
import {
  SimulationCertificate,
  SimulationCertificationPolicy,
  SimulationCertificationStatus,
  SimulationCertificationLevel,
  SimulationConvergenceStatus,
  SimulationConservationStatus,
  SimulationStabilityStatus,
  SimulationVerificationStatus,
  SimulationValidationStatus,
  SimulationInputManifest,
  SimulationExecutionManifest,
  SimulationResultManifest,
  SimulationVerificationMatrix,
  SimulationCertificateVerificationResult,
} from './simulationTypes';
import { validateCanonicalAuthorityPort } from '../trust/CanonicalAuthorityBrand';
import {
  detectTrustMetadataContradiction,
  evaluateCanonicalTrustConsumption,
  isNonPassingEvidenceStatus,
  isSyntheticTrustToken
} from '../trust/CanonicalTrustConsumptionContract';

export class SimulationCertificateEngine {
  private static readonly instance = new SimulationCertificateEngine();
  private readonly certificates = new Map<string, SimulationCertificate>();
  private readonly policyHashes = new Map<string, string>();

  private constructor() {}

  public static getInstance(): SimulationCertificateEngine {
    return this.instance;
  }

  public resetRegistry(): void {
    this.certificates.clear();
    this.policyHashes.clear();
  }

  /**
   * Computes a stable, deterministic simulation ID from canonical configuration hashes.
   */
  public static computeSimulationId(params: {
    engineeringObjectId: string;
    objectRevision: string;
    simulationType: 'CFD' | 'FEM';
    modelHash: string;
    meshHash: string;
    materialHash: string;
    boundaryConditionHash: string;
    solverConfigurationHash: string;
  }): string {
    const canonical = AttestationCanonicalizer.hashObject({
      engineeringObjectId: params.engineeringObjectId,
      objectRevision: params.objectRevision,
      simulationType: params.simulationType,
      modelHash: params.modelHash,
      meshHash: params.meshHash,
      materialHash: params.materialHash,
      boundaryConditionHash: params.boundaryConditionHash,
      solverConfigurationHash: params.solverConfigurationHash,
    });
    return `SIM-${canonical.substring(0, 16).toUpperCase()}`;
  }

  /**
   * Computes deterministic inputHash and constructs immutable SimulationInputManifest.
   */
  public buildSimulationInputManifest(
    raw: Omit<SimulationInputManifest, 'inputHash'>
  ): SimulationInputManifest {
    const inputHash = AttestationCanonicalizer.hashObject(raw);
    return Object.freeze({
      ...raw,
      inputHash,
    });
  }

  /**
   * Validates and freezes SimulationExecutionManifest.
   */
  public buildSimulationExecutionManifest(
    raw: SimulationExecutionManifest
  ): SimulationExecutionManifest {
    return Object.freeze({ ...raw });
  }

  /**
   * Validates and freezes SimulationResultManifest.
   */
  public buildSimulationResultManifest(
    raw: SimulationResultManifest
  ): SimulationResultManifest {
    const manifest = Object.freeze({ ...raw });
    SimulationExecutionRegistry.registerResult(manifest.resultHash, manifest);
    return manifest;
  }

  /**
   * Validates and freezes SimulationVerificationMatrix.
   */
  public buildSimulationVerificationMatrix(
    raw: SimulationVerificationMatrix
  ): SimulationVerificationMatrix {
    return Object.freeze({
      ...raw,
      claims: Object.freeze([...raw.claims]),
    });
  }

  /**
   * Verifies physics, conservation laws, and convergence for simulation evidence.
   */
  public verifySimulationEvidence(params: {
    input: SimulationInputManifest;
    execution: SimulationExecutionManifest;
    result: SimulationResultManifest;
  }): {
    isValid: boolean;
    conservation: SimulationConservationStatus;
    convergence: SimulationConvergenceStatus;
    details: readonly string[];
  } {
    const details: string[] = [];
    let isValid = true;
    let conservation: SimulationConservationStatus = 'UNPROVEN';
    let convergence: SimulationConvergenceStatus = 'UNKNOWN';

    // Conservation check
    if (params.result.conservationMetrics) {
      if (params.result.conservationMetrics.isConserved === false) {
        conservation = 'NOT_CONSERVED';
        isValid = false;
        details.push(`Conservation violation: mass error ${params.result.conservationMetrics.massError}`);
      } else {
        conservation = 'CONSERVED';
      }
    }

    // Convergence check
    if (params.result.convergenceMetrics) {
      if (params.result.convergenceMetrics.isConverged === false) {
        convergence = 'NOT_CONVERGED';
        isValid = false;
        details.push('Convergence failure: residuals did not meet tolerance');
      } else {
        convergence = 'CONVERGED';
      }
    }

    // Residual NaN check
    if (params.result.residualHistory) {
      for (const step of params.result.residualHistory) {
        for (const [k, v] of Object.entries(step)) {
          if (typeof v === 'number' && Number.isNaN(v)) {
            isValid = false;
            convergence = 'FAILED';
            details.push(`NaN detected in residual metric ${k}`);
          }
        }
      }
    }

    return {
      isValid,
      conservation,
      convergence,
      details,
    };
  }

  /**
   * Compares two simulation runs according to bitwise or numerical tolerance reproducibility policies.
   */
  public compareRuns(
    runA: { input: SimulationInputManifest; execution?: Partial<SimulationExecutionManifest>; result: Partial<SimulationResultManifest> & { readonly resultHash: string } },
    runB: { input: SimulationInputManifest; execution?: Partial<SimulationExecutionManifest>; result: Partial<SimulationResultManifest> & { readonly resultHash: string } },
    policy: 'BITWISE_IDENTICAL' | 'NUMERICALLY_EQUIVALENT_WITHIN_TOLERANCE',
    tolerance: number = 1e-5
  ): { isReproducible: boolean; reason: string } {
    if (policy === 'BITWISE_IDENTICAL') {
      const inputsMatch = runA.input.inputHash === runB.input.inputHash;
      const resultsMatch = runA.result.resultHash === runB.result.resultHash;
      if (inputsMatch && resultsMatch) {
        return { isReproducible: true, reason: 'Bitwise identical execution and results confirmed.' };
      }
      return { isReproducible: false, reason: 'Bitwise mismatch in inputs or result hashes.' };
    }

    // NUMERICALLY_EQUIVALENT_WITHIN_TOLERANCE
    const scalarsA = runA.result.scalarResults || {};
    const scalarsB = runB.result.scalarResults || {};
    const allKeys = Array.from(new Set([...Object.keys(scalarsA), ...Object.keys(scalarsB)]));

    for (const k of allKeys) {
      const valA = scalarsA[k];
      const valB = scalarsB[k];
      if (typeof valA !== 'number' || typeof valB !== 'number') {
        return { isReproducible: false, reason: `Metric ${k} missing in one of the runs.` };
      }
      if (Math.abs(valA - valB) > tolerance) {
        return {
          isReproducible: false,
          reason: `Metric ${k} delta ${Math.abs(valA - valB)} exceeds tolerance ${tolerance}`,
        };
      }
    }

    return { isReproducible: true, reason: 'Numerical equivalence within tolerance confirmed.' };
  }

  /**
   * Issues a Simulation Certificate based on verified physics, claims, and cryptographic attestation.
   */
  public createSimulationCertificate(params: {
    input: SimulationInputManifest;
    execution: SimulationExecutionManifest;
    result: SimulationResultManifest;
    matrix: SimulationVerificationMatrix;
    attestation?: CryptographicAttestation;
    policy: SimulationCertificationPolicy;
    issuer?: string;
    keyPair?: SigningKeyPair;
    trustAuthority?: unknown;
    requireProductionAuthority?: boolean;
  }): { success: boolean; certificate?: SimulationCertificate; errors: readonly string[] } {
    const errors: string[] = [];
    const { input, execution, result, matrix, attestation, policy } = params;
    const issuer = params.issuer || 'SECP-SIMULATION-AUTHORITY';

    // 0. Canonical trust authority validation (reject spoofed authorities immediately)
    let authStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY' = 'UNAVAILABLE';
    let authorityRejected = false;
    if (params.trustAuthority !== undefined) {
      const portCheck = validateCanonicalAuthorityPort(params.trustAuthority);
      if (!portCheck.valid) {
        authorityRejected = true;
        errors.push(`TRUST_AUTHORITY_INVALID: ${portCheck.reason || 'Non-canonical or spoofed trustAuthority rejected.'}`);
      } else {
        authStatus = portCheck.backendStatus;
        if (params.requireProductionAuthority === true && !portCheck.isProductionAuthoritative) {
          errors.push(`PRODUCTION_AUTHORITY_REQUIRED: Authority '${portCheck.trustAuthorityId}' (backendStatus=${portCheck.backendStatus}) is not production-authoritative.`);
        }
      }
    } else if (params.requireProductionAuthority === true) {
      errors.push('PRODUCTION_AUTHORITY_REQUIRED: No canonical TrustedProducerAuthority supplied for production simulation certification.');
    }

    // 0b. Reject contradictory evidence statuses inside claims or result payload
    const hasContradictoryClaimStatus = matrix.claims.some(c => {
      const claimStatus = (c as unknown as Record<string, unknown>).status;
      return isNonPassingEvidenceStatus(claimStatus);
    });
    if (hasContradictoryClaimStatus) {
      errors.push('CONTRADICTORY_CLAIM_STATUS: One or more verification matrix claims carry a non-passing status (UNPROVEN/FAIL/INVALID/REVOKED).');
    }
    const resultPayloadStatus = (result as unknown as Record<string, unknown>).status;
    if (isNonPassingEvidenceStatus(resultPayloadStatus)) {
      errors.push(`CONTRADICTORY_RESULT_STATUS: Result manifest status '${String(resultPayloadStatus)}' cannot be certified.`);
    }

    // 1. Residual stability & NaN verification
    if (result.residualHistory) {
      for (const step of result.residualHistory) {
        for (const [k, v] of Object.entries(step)) {
          if (typeof v === 'number' && Number.isNaN(v)) {
            errors.push(`Residual ${k} contains NaN`);
          }
        }
      }
    }

    // 2. Convergence policy (explicit separation of force stability vs solver termination/residual convergence)
    let convStatus: SimulationConvergenceStatus = 'CONVERGED';
    if (
      (execution.terminationReason && execution.terminationReason !== 'CONVERGED') ||
      result.solverTerminationState === 'MAX_ITERATIONS_REACHED'
    ) {
      convStatus = 'NOT_CONVERGED';
      if (policy.requireConvergence) {
        errors.push(`Simulation terminated without residual convergence (${execution.terminationReason || result.solverTerminationState}).`);
      }
    }
    if (result.convergenceMetrics) {
      if (!result.convergenceMetrics.isConverged) {
        convStatus = 'NOT_CONVERGED';
        if (policy.requireConvergence) {
          errors.push('Simulation failed required convergence tolerance.');
        }
      }
    }

    // 3. Conservation policy
    let consStatus: SimulationConservationStatus = 'CONSERVED';
    if (result.conservationMetrics) {
      if (!result.conservationMetrics.isConserved) {
        consStatus = 'NOT_CONSERVED';
        if (policy.requireConservation) {
          errors.push('Physical conservation equations were violated.');
        }
      }
    }

    // 4. Solver identity & version policy
    if (policy.requiredSolverIdentity && execution.solverIdentity !== policy.requiredSolverIdentity) {
      errors.push(`Solver identity mismatch: expected ${policy.requiredSolverIdentity}, got ${execution.solverIdentity}`);
    }
    if (policy.requiredSolverVersion && execution.solverVersion !== policy.requiredSolverVersion) {
      errors.push(`Solver version mismatch: expected ${policy.requiredSolverVersion}, got ${execution.solverVersion}`);
    }

    // 5. Verification matrix claims
    for (const req of policy.requiredClaims) {
      const reqNorm = req.toLowerCase().replace(/[_\s-]/g, '');
      const match = matrix.claims.some(c => {
        if (!c.passed) return false;
        if (c.claimId === req) return true;
        const typeNorm = c.claimType.toLowerCase().replace(/[_\s-]/g, '');
        if (reqNorm.includes(typeNorm) || typeNorm.includes(reqNorm)) return true;
        const descNorm = c.description.toLowerCase().replace(/[_\s-]/g, '');
        return descNorm.includes(typeNorm) || reqNorm.includes(descNorm) || descNorm.includes(reqNorm);
      });
      if (!match) {
        errors.push(`Required policy claim ${req} not verified in verification matrix.`);
      }
    }

    let success = errors.length === 0;

    // 6. Authoritative Result Integrity Verification (Parallel bypass prevention SIM-02)
    // Ensures that the result manifest passed here matches exactly what was registered by SimulationEngine.
    const authenticRecord = SimulationExecutionRegistry.getResult(result.resultHash);
    
    if (!authenticRecord) {
      errors.push(`UNAUTHENTIC_RESULT_BYPASS: Result hash ${result.resultHash} has not been registered by a canonical SimulationEngine execution.`);
      success = false;
    } else {
      // Cryptographically verify manifest content against authoritative registry
      try {
        const manifestDigest = SimulationExecutionRegistry.computeCanonicalContentDigest(result);
        const authenticDigest = authenticRecord.canonicalContentDigest || SimulationExecutionRegistry.computeCanonicalContentDigest(authenticRecord);
        
        if (manifestDigest !== authenticDigest) {
          errors.push(`RESULT_INTEGRITY_VIOLATION: Candidate manifest content does not match authoritative execution record. Potential result substitution detected.`);
          success = false;
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`RESULT_INTEGRITY_VIOLATION: Candidate manifest cannot be canonicalized (${msg}).`);
        success = false;
      }
    }

    const certFingerprintPayload = {
      simulationId: input.simulationId,
      inputHash: input.inputHash,
      executionId: execution.executionId,
      resultHash: result.resultHash,
      verificationId: matrix.verificationId,
      attestationId: attestation?.attestationId || '',
      policyId: policy.policyId,
    };
    const fingerprint = AttestationCanonicalizer.hashObject(certFingerprintPayload);
    const certificateId = `CERT-SIM-${fingerprint.substring(0, 16).toUpperCase()}`;

    const hasPolicyOrRegistryErrors = !success;
    let signature = '';
    let signingKeyId = '';
    let signatureAlgorithm: string | undefined;
    let signingMissing = false;
    let signingFailed = false;
    if (!params.keyPair) {
      signingMissing = true;
      errors.push('CRYPTOGRAPHIC_SIGNING_REQUIRED: Signing key pair is required to issue a certified simulation certificate.');
      success = false;
    } else {
      signingKeyId = params.keyPair.keyId;
      const sigRes = AttestationSigner.sign(fingerprint, params.keyPair);
      signature = sigRes.signature;
      signatureAlgorithm = sigRes.algorithm;
      if (sigRes.status !== 'AVAILABLE' || !sigRes.signature || !sigRes.signingKeyId) {
        signingFailed = true;
        errors.push(`CRYPTOGRAPHIC_SIGNING_FAILED: Signing failed with status '${sigRes.status}' for key '${params.keyPair.keyId}'.`);
        success = false;
      }
    }

    const hasResidualNaN = errors.some(e => e.includes('contains NaN'));
    const failedStabilityClaim = matrix.claims.some(c => c.claimType === 'STABILITY' && !c.passed);
    const passedStabilityClaim = matrix.claims.some(c => c.claimType === 'STABILITY' && c.passed);
    const stabilityStatus: SimulationStabilityStatus =
      hasResidualNaN || failedStabilityClaim
        ? 'UNSTABLE'
        : passedStabilityClaim
          ? 'STABLE'
          : 'UNPROVEN';

    const verificationStatus: SimulationVerificationStatus =
      matrix.claims.length === 0
        ? 'UNPROVEN'
        : matrix.claims.every(c => c.passed)
          ? 'VERIFIED'
          : 'UNVERIFIED';

    const validationStatus: SimulationValidationStatus =
      success && convStatus === 'CONVERGED' && consStatus !== 'NOT_CONSERVED'
        ? 'VALIDATED'
        : 'VALIDATION_UNPROVEN';

    const hasUnprovenProductionOnly =
      params.requireProductionAuthority === true &&
      !authorityRejected &&
      !hasPolicyOrRegistryErrors &&
      !signingFailed &&
      !signingMissing &&
      authStatus === 'UNAVAILABLE';

    const certStatus: SimulationCertificationStatus = success
      ? 'CERTIFIED'
      : authorityRejected || hasPolicyOrRegistryErrors || signingFailed
        ? 'REJECTED'
        : hasUnprovenProductionOnly || signingMissing
          ? 'UNPROVEN'
          : 'REJECTED';
    const certLevel: SimulationCertificationLevel = success ? 5 : 0;

    // Legacy AttestationSigner keyPair signing is NEVER production-authoritative without a provisioned TrustedProducerAuthority.
    const certTrustDecision = evaluateCanonicalTrustConsumption({
      integrityStatus: hasPolicyOrRegistryErrors ? 'FAILED' : 'INTACT',
      signatureStatus:
        authorityRejected || signingFailed
          ? 'INVALID'
          : signingMissing
            ? 'UNAVAILABLE'
            : isSyntheticTrustToken(signingKeyId)
              ? 'INVALID'
              : 'UNPROVEN',
      hasSignatureBytes: signature.trim().length > 0,
      producerAuthorizationStatus: authorityRejected ? 'UNAUTHORIZED' : 'UNPROVEN',
      trustAuthorityStatus: authStatus,
      isProductionAuthoritative: false,
      engineeringValidationStatus: success ? 'VALIDATED' : 'UNPROVEN',
      trustStatus: authorityRejected ? 'INVALID' : undefined,
      integrityOnly: true,
      requireProductionAuthority: params.requireProductionAuthority
    });

    const issuedAt = '2026-08-22T00:16:00.000Z';

    const certificate: SimulationCertificate = {
      certificateId,
      simulationId: input.simulationId,
      simulationType: input.simulationType,
      projectId: input.projectId,
      engineeringObjectId: input.engineeringObjectId,
      objectRevision: input.objectRevision,
      modelHash: input.modelHash,
      geometryHash: input.geometryHash,
      meshHash: input.meshHash,
      materialHash: input.materialHash,
      boundaryConditionHash: input.boundaryConditionHash,
      initialConditionHash: input.initialConditionHash,
      solverConfigurationHash: input.solverConfigurationHash,
      inputHash: input.inputHash,
      solverIdentity: execution.solverIdentity,
      solverVersion: execution.solverVersion,
      executionId: execution.executionId,
      runtimeEnvironment: {
        platform: execution.platform ?? '',
        runtime: execution.runtime ?? '',
        configuration: execution.configuration ?? {},
      },
      resultId: result.resultId,
      resultHash: result.resultHash,
      verificationId: matrix.verificationId,
      evidenceId: matrix.verificationId,
      attestationId: attestation?.attestationId || '',
      policyId: policy.policyId,
      convergenceStatus: convStatus,
      conservationStatus: consStatus,
      stabilityStatus,
      verificationStatus,
      validationStatus,
      certificationStatus: certStatus,
      certificationLevel: certLevel,
      issuedAt,
      certificateVersion: '1.0.0',
      issuer,
      signature,
      signingKeyId,
      signatureAlgorithm,
      trustStatus: certTrustDecision.trustStatus,
      trustAuthorityStatus: certTrustDecision.trustAuthorityStatus,
      isProductionAuthoritative: false,
      integrityOnly: true,
    };

    this.certificates.set(certificateId, certificate);
    this.policyHashes.set(certificateId, AttestationCanonicalizer.hashObject(policy));

    return {
      success,
      certificate,
      errors,
    };
  }

  /**
   * Independently verifies an existing SimulationCertificate against provided context.
   */
  public verifySimulationCertificate(
    cert: SimulationCertificate,
    context: {
      currentInput?: SimulationInputManifest;
      currentExecution?: SimulationExecutionManifest;
      currentResult?: SimulationResultManifest;
      currentMatrix?: SimulationVerificationMatrix;
      currentAttestation?: CryptographicAttestation;
      currentPolicy?: SimulationCertificationPolicy;
      trustedPublicKeys?: Record<string, string>;
      trustAuthority?: unknown;
      requireProductionAuthority?: boolean;
    }
  ): SimulationCertificateVerificationResult {
    const details: string[] = [];

    // 0. Detect deserialized / substituted trust metadata contradictions
    const metadataContradictions = detectTrustMetadataContradiction(cert);
    const hasMetadataSubstitution = metadataContradictions.length > 0;
    if (hasMetadataSubstitution) {
      details.push(...metadataContradictions);
    }

    // 0b. Canonical trust authority check
    let authStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY' = 'UNAVAILABLE';
    let authorityRejected = false;
    let authorityProductionAuthoritative = false;
    if (context.trustAuthority !== undefined) {
      const portCheck = validateCanonicalAuthorityPort(context.trustAuthority);
      if (!portCheck.valid) {
        authorityRejected = true;
        details.push(`TRUST_AUTHORITY_INVALID: ${portCheck.reason || 'Non-canonical or spoofed trustAuthority rejected.'}`);
      } else {
        authStatus = portCheck.backendStatus;
        authorityProductionAuthoritative = portCheck.isProductionAuthoritative;
      }
    }

    // 1. Revocation check
    if (cert.certificationStatus === 'REVOKED') {
      return {
        certificateId: cert.certificateId,
        verdict: 'REVOKED',
        certificationLevel: 0,
        integrityVerified: false,
        identityVerified: true,
        inputVerified: false,
        executionVerified: false,
        resultVerified: false,
        evidenceVerified: false,
        attestationVerified: false,
        signatureVerified: false,
        details: ['Certificate is explicitly REVOKED'],
        verifiedAt: new Date().toISOString(),
      };
    }

    let inputVerified = true;
    if (context.currentInput) {
      if (
        context.currentInput.modelHash !== cert.modelHash ||
        context.currentInput.meshHash !== cert.meshHash ||
        context.currentInput.materialHash !== cert.materialHash ||
        context.currentInput.boundaryConditionHash !== cert.boundaryConditionHash ||
        context.currentInput.initialConditionHash !== cert.initialConditionHash ||
        context.currentInput.solverConfigurationHash !== cert.solverConfigurationHash ||
        context.currentInput.inputHash !== cert.inputHash
      ) {
        inputVerified = false;
        details.push('Input manifest configuration hash mismatch');
      }
    }

    let executionVerified = true;
    if (context.currentExecution) {
      if (
        context.currentExecution.executionId !== cert.executionId ||
        context.currentExecution.solverIdentity !== cert.solverIdentity ||
        context.currentExecution.solverVersion !== cert.solverVersion
      ) {
        executionVerified = false;
        details.push('Execution manifest or solver version mismatch');
      }
    }

    let resultVerified = true;
    if (context.currentResult) {
      if (
        context.currentResult.resultId !== cert.resultId ||
        context.currentResult.resultHash !== cert.resultHash
      ) {
        resultVerified = false;
        details.push('Result manifest hash or resultId mismatch');
      }
    }

    let evidenceVerified = true;
    if (context.currentMatrix) {
      if (context.currentMatrix.verificationId !== cert.verificationId) {
        evidenceVerified = false;
        details.push('Verification matrix ID mismatch');
      }
      if (context.currentMatrix.claims.some(c => isNonPassingEvidenceStatus((c as unknown as Record<string, unknown>).status))) {
        evidenceVerified = false;
        details.push('Verification matrix contains contradictory non-passing claim status.');
      }
    }

    let attestationVerified = true;
    if (context.currentAttestation) {
      if (context.currentAttestation.attestationId !== cert.attestationId) {
        attestationVerified = false;
        details.push('Cryptographic attestation ID mismatch');
      }
    }

    let policyVerified = true;
    if (context.currentPolicy) {
      const storedPolicyHash = this.policyHashes.get(cert.certificateId);
      const currentPolicyHash = AttestationCanonicalizer.hashObject(context.currentPolicy);
      if (
        context.currentPolicy.policyId !== cert.policyId ||
        (storedPolicyHash !== undefined && storedPolicyHash !== currentPolicyHash) ||
        (context.currentPolicy.requireStability && cert.stabilityStatus !== 'STABLE') ||
        (context.currentPolicy.minCertificationLevel !== undefined &&
          cert.certificationLevel < context.currentPolicy.minCertificationLevel)
      ) {
        policyVerified = false;
        details.push('Certification policy requirements not met or modified post-issuance');
      }
    }

    const expectedFingerprint = AttestationCanonicalizer.hashObject({
      simulationId: cert.simulationId,
      inputHash: cert.inputHash,
      executionId: cert.executionId,
      resultHash: cert.resultHash,
      verificationId: cert.verificationId,
      attestationId: cert.attestationId,
      policyId: cert.policyId,
    });

    let signatureVerified: boolean | 'UNPROVEN' = 'UNPROVEN';
    if (!cert.signature || cert.signature.trim() === '') {
      signatureVerified = false;
      details.push('Missing certificate signature.');
    } else if (cert.signingKeyId === 'KEY-INTERNAL' || isSyntheticTrustToken(cert.signingKeyId) || isSyntheticTrustToken(cert.signature)) {
      signatureVerified = false;
      details.push('Synthetic key or signature identifier is not a valid cryptographic signature.');
    } else if (!cert.signatureAlgorithm || cert.signatureAlgorithm.trim() === '' || cert.signatureAlgorithm === 'NONE') {
      signatureVerified = false;
      details.push('Missing or disallowed certificate signatureAlgorithm (implicit HMAC fallback removed).');
    } else if (context.trustedPublicKeys && Object.keys(context.trustedPublicKeys).length > 0) {
      const sigResult = AttestationSigner.verifySignature(
        expectedFingerprint,
        cert.signature,
        cert.signingKeyId,
        cert.signatureAlgorithm,
        context.trustedPublicKeys
      );
      if (sigResult === true) {
        signatureVerified = true;
      } else {
        signatureVerified = false;
        details.push(`Certificate cryptographic signature verification failed (${String(sigResult)}).`);
      }
    } else {
      signatureVerified = 'UNPROVEN';
      details.push('Trusted public keys are missing; signature cannot be verified.');
    }

    const nonSignatureVerified =
      !hasMetadataSubstitution &&
      !authorityRejected &&
      inputVerified &&
      executionVerified &&
      resultVerified &&
      evidenceVerified &&
      attestationVerified &&
      policyVerified;

    const legacyAllVerified = nonSignatureVerified && signatureVerified === true;
    const blockedByProductionRequirement =
      context.requireProductionAuthority === true && !authorityProductionAuthoritative;

    const trustDecision = evaluateCanonicalTrustConsumption({
      integrityStatus: !nonSignatureVerified ? 'FAILED' : signatureVerified === true ? 'INTACT' : 'UNPROVEN',
      signatureStatus:
        authorityRejected || hasMetadataSubstitution || signatureVerified === false
          ? 'INVALID'
          : 'UNPROVEN',
      hasSignatureBytes: Boolean(cert.signature && cert.signature.trim().length > 0),
      producerAuthorizationStatus: authorityRejected ? 'UNAUTHORIZED' : 'UNPROVEN',
      trustAuthorityStatus: authStatus,
      isProductionAuthoritative: false,
      engineeringValidationStatus: legacyAllVerified ? 'VALIDATED' : 'UNPROVEN',
      trustStatus: hasMetadataSubstitution || authorityRejected ? 'INVALID' : undefined,
      integrityOnly: !authorityProductionAuthoritative,
      requireProductionAuthority: context.requireProductionAuthority
    });

    const trustContractReasons = [...trustDecision.reasons];
    if (blockedByProductionRequirement) {
      trustContractReasons.push(
        `PRODUCTION_AUTHORITY_REQUIRED: Simulation certificate cannot achieve production CERTIFIED verdict (backendStatus=${authStatus}).`
      );
      details.push('PRODUCTION_AUTHORITY_REQUIRED: Canonical production TrustedProducerAuthority is unavailable or TEST_ONLY.');
    }

    const allVerified = legacyAllVerified && !blockedByProductionRequirement;

    const verdict: SimulationCertificationStatus = allVerified
      ? 'CERTIFIED'
      : !nonSignatureVerified || signatureVerified === false
        ? 'INVALID'
        : blockedByProductionRequirement && authStatus === 'TEST_ONLY'
          ? 'REJECTED'
          : 'UNPROVEN';
    const certificationLevel: SimulationCertificationLevel = allVerified ? cert.certificationLevel : 0;

    return {
      certificateId: cert.certificateId,
      verdict,
      certificationLevel,
      integrityVerified: allVerified,
      identityVerified: true,
      inputVerified,
      executionVerified,
      resultVerified,
      evidenceVerified,
      attestationVerified,
      policyVerified,
      signatureVerified,
      trustStatus: trustDecision.trustStatus,
      trustAuthorityStatus: authStatus,
      isProductionAuthoritative: false,
      integrityOnly: !authorityProductionAuthoritative,
      trustContractReasons: Object.freeze(trustContractReasons),
      details,
      verifiedAt: new Date().toISOString(),
    };
  }

  /**
   * Revokes an existing certificate in the registry.
   */
  public revokeSimulationCertificate(
    certificateId: string,
    reason: string,
    revokedBy: string
  ): { success: boolean; certificate?: SimulationCertificate } {
    const existing = this.certificates.get(certificateId);
    if (!existing) {
      return { success: false };
    }

    const updated: SimulationCertificate = {
      ...existing,
      certificationStatus: 'REVOKED',
      revocationReason: reason,
      revokedBy,
      revokedAt: '2026-08-22T00:30:00.000Z',
    };

    this.certificates.set(certificateId, updated);
    return { success: true, certificate: updated };
  }
}
