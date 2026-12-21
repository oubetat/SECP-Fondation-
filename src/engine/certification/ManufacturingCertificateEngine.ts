/**
 * SECP Industrial OS v2 — Forensic Engineering Network
 * PATCH-165: Manufacturing Certificate Engine
 */

import { AttestationCanonicalizer } from '../attestation/AttestationCanonicalizer';
import { AttestationSigner } from '../attestation/AttestationSigner';
import { CryptographicAttestation, SigningKeyPair } from '../attestation/types';
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority
} from '../trust/TrustedProducerAuthority';
import type { TrustBackendStatus } from '../trust/TrustedProducerAuthorityTypes';
import {
  GCodeVerificationResult,
  MachineExecutionEvidence,
  ManufacturingCertificate,
  ManufacturingCertificateVerificationResult,
  ManufacturingCertificationLevel,
  ManufacturingCertificationPolicy,
  ManufacturingCertificationStatus,
  ManufacturingCollisionVerification,
  ManufacturingInputManifest,
  ManufacturingInspectionEvidence,
  ManufacturingToolpathManifest,
  ManufacturingVerificationMatrix,
} from './manufacturingTypes';

interface SignedCertificateMetadata {
  readonly payload: string;
  readonly algorithm: string;
}

function resolveManufacturingTrustAuthority(
  trustAuthority?: unknown,
  requireProductionAuthority?: boolean
): {
  validCanonical: boolean;
  trustAuthorityStatus: TrustBackendStatus;
  isProductionAuthoritative: boolean;
  reason?: string;
} {
  if (trustAuthority === undefined) {
    return {
      validCanonical: true,
      trustAuthorityStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      reason: requireProductionAuthority
        ? 'Production manufacturing certification requires a PROVISIONED PRODUCTION canonical TrustedProducerAuthority.'
        : undefined
    };
  }
  if (!isCanonicalTrustedProducerAuthority(trustAuthority)) {
    return {
      validCanonical: false,
      trustAuthorityStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      reason: 'Non-canonical or spoofed trustAuthority rejected by ManufacturingCertificateEngine.'
    };
  }
  const brand = getCanonicalAuthorityBrand(trustAuthority);
  const status = trustAuthority.getStatus();
  if (
    !brand ||
    status.authorityId !== brand.authorityId ||
    status.environment !== brand.environment ||
    status.backendStatus !== brand.backendStatus ||
    (status.isProductionAuthoritative && !brand.externalRootAnchorVerified)
  ) {
    return {
      validCanonical: false,
      trustAuthorityStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      reason: 'Canonical trust authority consistency verification failed.'
    };
  }
  const isProd =
    brand.environment === 'PRODUCTION' &&
    brand.backendStatus === 'PROVISIONED' &&
    brand.externalRootAnchorVerified &&
    status.isProductionAuthoritative;
  return {
    validCanonical: true,
    trustAuthorityStatus: brand.backendStatus,
    isProductionAuthoritative: isProd,
    reason:
      requireProductionAuthority && !isProd
        ? `Production certification requires PROVISIONED PRODUCTION TrustedProducerAuthority (got ${brand.environment}/${brand.backendStatus}).`
        : undefined
  };
}

export class ManufacturingCertificateEngine {
  private static readonly instance = new ManufacturingCertificateEngine();
  private readonly certificates = new Map<string, ManufacturingCertificate>();
  private readonly collisions = new Map<string, ManufacturingCollisionVerification>();
  private readonly verificationMatrices = new Map<string, ManufacturingVerificationMatrix>();
  private readonly signedMetadata = new Map<string, SignedCertificateMetadata>();

  private constructor() {}

  public static getInstance(): ManufacturingCertificateEngine {
    return this.instance;
  }

  public static issueCertificate(_data: unknown): never {
    throw new Error(
      'SECURITY_CONTAINMENT_VIOLATION: ManufacturingCertificateEngine.issueCertificate() is disabled because unverified static issuance violates canonical certification contracts. Use createManufacturingCertificate() with verified evidence and cryptographic signing.'
    );
  }

  public resetRegistry(): void {
    this.certificates.clear();
    this.collisions.clear();
    this.verificationMatrices.clear();
    this.signedMetadata.clear();
  }

  public static computeManufacturingId(params: {
    designRevisionId: string;
    manufacturingDefinitionHash: string;
    materialHash: string;
    machineDefinitionHash: string;
    toolLibraryHash: string;
    camOperationHash: string;
    postProcessorHash: string;
  }): string {
    const hash = AttestationCanonicalizer.hashObject(params);
    return `MFG-${hash.substring(0, 16).toUpperCase()}`;
  }

  private static computeManufacturingDefinitionHash(
    raw: Pick<
      ManufacturingInputManifest,
      'design' | 'material' | 'cam' | 'tooling' | 'machine' | 'postProcessor'
    >
  ): string {
    return AttestationCanonicalizer.hashObject({
      design: raw.design,
      material: raw.material,
      cam: raw.cam,
      tooling: raw.tooling,
      machine: raw.machine,
      postProcessor: raw.postProcessor,
    });
  }

  public buildManufacturingInputManifest(
    raw: Omit<ManufacturingInputManifest, 'inputHash' | 'manufacturingDefinitionHash'>
  ): ManufacturingInputManifest {
    const manufacturingDefinitionHash =
      ManufacturingCertificateEngine.computeManufacturingDefinitionHash(raw);
    const inputHash = AttestationCanonicalizer.hashObject({
      manufacturingId: raw.manufacturingId,
      projectId: raw.projectId,
      design: raw.design,
      material: raw.material,
      cam: raw.cam,
      tooling: raw.tooling,
      machine: raw.machine,
      postProcessor: raw.postProcessor,
      manufacturingDefinitionHash,
    });
    return Object.freeze({
      ...raw,
      manufacturingDefinitionHash,
      inputHash,
    });
  }

  public buildToolpathManifest(
    raw: Omit<ManufacturingToolpathManifest, 'manifestHash'>
  ): ManufacturingToolpathManifest {
    const manifestHash = AttestationCanonicalizer.hashObject(raw);
    return Object.freeze({
      ...raw,
      manifestHash,
    });
  }

  public registerCollisionVerification(collision: ManufacturingCollisionVerification): void {
    this.collisions.set(collision.collisionVerificationId, collision);
  }

  public buildGCodeVerificationManifest(
    raw: Omit<GCodeVerificationResult, 'gcodeVerificationId'> & {
      gcodeVerificationId?: string;
    }
  ): GCodeVerificationResult {
    const idHash = AttestationCanonicalizer.hashObject(raw).substring(0, 12).toUpperCase();
    const gcodeVerificationId = raw.gcodeVerificationId || `GCODE-VER-${idHash}`;
    return Object.freeze({
      ...raw,
      gcodeVerificationId,
    });
  }

  public buildMachineExecutionManifest(
    raw: Omit<MachineExecutionEvidence, 'evidenceHash'>
  ): MachineExecutionEvidence {
    const evidenceHash = AttestationCanonicalizer.hashObject(raw);
    return Object.freeze({
      ...raw,
      evidenceHash,
    });
  }

  public buildInspectionManifest(
    raw: Omit<ManufacturingInspectionEvidence, 'evidenceHash'>
  ): ManufacturingInspectionEvidence {
    const evidenceHash = AttestationCanonicalizer.hashObject(raw);
    return Object.freeze({
      ...raw,
      evidenceHash,
    });
  }

  public registerVerificationMatrix(matrix: ManufacturingVerificationMatrix): void {
    this.verificationMatrices.set(matrix.verificationId, matrix);
  }

  public createManufacturingCertificate(params: {
    input: ManufacturingInputManifest;
    toolpath: ManufacturingToolpathManifest;
    collision: ManufacturingCollisionVerification;
    gcode: GCodeVerificationResult;
    execution?: MachineExecutionEvidence;
    inspection: ManufacturingInspectionEvidence;
    matrix: ManufacturingVerificationMatrix;
    attestation?: CryptographicAttestation;
    policy: ManufacturingCertificationPolicy;
    engineeringIdentity: string;
    keyPair?: SigningKeyPair;
    trustAuthority?: unknown;
    requireProductionAuthority?: boolean;
  }): {
    success: boolean;
    certificate?: ManufacturingCertificate;
    errors: readonly string[];
  } {
    const errors: string[] = [];
    const {
      input,
      toolpath,
      collision,
      gcode,
      execution,
      inspection,
      matrix,
      attestation,
      policy,
      engineeringIdentity,
      keyPair,
    } = params;
    const trustCheck = resolveManufacturingTrustAuthority(params.trustAuthority, params.requireProductionAuthority);
    if (!trustCheck.validCanonical) {
      errors.push(trustCheck.reason || 'Non-canonical trustAuthority rejected.');
    }

    let stageLevel: ManufacturingCertificationLevel = 1;

    // 1. Toolpath checks
    const toolpathValid =
      toolpath.manufacturingId === input.manufacturingId &&
      toolpath.operations.length > 0 &&
      toolpath.numberOperations > 0;
    if (!toolpathValid) {
      errors.push('Toolpath manifest is invalid or mismatched.');
    }

    // 2. Collision checks
    const collisionValid =
      collision.manufacturingId === input.manufacturingId &&
      collision.status === 'NO_COLLISION_DETECTED';
    if (policy.requireNoCollision && !collisionValid) {
      errors.push(`Collision verification failed with status ${collision.status}.`);
    }

    if (toolpathValid && collisionValid) {
      stageLevel = 2;
    }

    // 3. G-Code checks
    const postMatch =
      !policy.requirePostProcessorMatch ||
      gcode.postProcessorId === input.postProcessor.postProcessorId;
    const gcodeValid =
      gcode.manufacturingId === input.manufacturingId &&
      gcode.isSyntaxValid &&
      gcode.status === 'GCODE_VALID' &&
      postMatch;
    if (policy.requireGCodeValidity && !gcodeValid) {
      errors.push('G-Code verification or post-processor match failed.');
    }

    if (stageLevel === 2 && gcodeValid) {
      stageLevel = 3;
    }

    // 4. Machine execution checks
    let executionValid = false;
    if (!execution) {
      if (policy.requireRealMachineExecution) {
        errors.push('Missing machine execution evidence.');
      }
    } else {
      if (execution.executionStatus !== 'SUCCESS') {
        errors.push(`Machine execution failed with status ${execution.executionStatus}.`);
      } else if (execution.machineId !== input.machine.machineId) {
        errors.push(
          `Machine execution identity mismatch: expected ${input.machine.machineId}, got ${execution.machineId}.`
        );
      } else if (execution.manufacturingId !== input.manufacturingId) {
        errors.push('Machine execution manufacturingId mismatch.');
      } else if (execution.programHash !== gcode.gcodeHash) {
        errors.push('Machine execution programHash does not match verified G-Code hash.');
      } else {
        executionValid = true;
      }
    }

    if (stageLevel === 3 && executionValid) {
      stageLevel = 4;
    }

    // 5. Inspection checks
    let inspectionValid = false;
    if (inspection.manufacturingId !== input.manufacturingId) {
      errors.push('Inspection evidence manufacturingId mismatch.');
    } else if (
      inspection.measurements.length === 0 ||
      inspection.measurements.some((m) => !m.pass)
    ) {
      errors.push('Inspection measurement exceeded engineering tolerance.');
    } else {
      inspectionValid = true;
    }

    if (stageLevel === 4 && inspectionValid) {
      stageLevel = 5;
    }

    // 6. Matrix verification claims check (including contradictory status metadata)
    const failedClaims = matrix.claims.filter((c) => {
      const claimStatus = typeof (c as unknown as Record<string, unknown>).status === 'string'
        ? String((c as unknown as Record<string, unknown>).status).trim().toUpperCase()
        : undefined;
      return !c.passed || claimStatus === 'UNPROVEN' || claimStatus === 'FAIL' || claimStatus === 'INVALID';
    });
    if (failedClaims.length > 0) {
      errors.push(
        `Verification matrix contains failed or unproven claims: ${failedClaims.map((c) => c.claimId).join(', ')}.`
      );
    }

    // 7. Policy minimum stage check (pre-promotion stage 5 < 6 fails strict policy requiring level 6)
    if (stageLevel < policy.minCertificationLevel) {
      errors.push(
        `Achieved verification level ${stageLevel} is below policy minimum ${policy.minCertificationLevel}.`
      );
    }

    let trustRequirementMissing = false;
    if (params.requireProductionAuthority === true && !trustCheck.isProductionAuthoritative) {
      trustRequirementMissing = true;
      errors.push(trustCheck.reason || 'Production certification requires a PROVISIONED PRODUCTION TrustedProducerAuthority.');
    }

    const hasPolicyErrors = errors.length > 0 && !trustRequirementMissing;
    const toolpathHash =
      toolpath.operations[0]?.toolpathHash || toolpath.manifestHash;

    const fingerprintPayload = AttestationCanonicalizer.hashObject({
      manufacturingId: input.manufacturingId,
      projectId: input.projectId,
      designRevisionId: input.design.objectRevision,
      inputHash: input.inputHash,
      manufacturingDefinitionHash: input.manufacturingDefinitionHash,
      toolpathManifestHash: toolpath.manifestHash,
      gcodeHash: gcode.gcodeHash,
      executionId: execution?.executionId || 'NONE',
      inspectionId: inspection.inspectionId,
      verificationId: matrix.verificationId,
      attestationId: attestation?.attestationId || '',
      policyId: policy.policyId,
    });
    const certificateId = `CERT-MFG-${fingerprintPayload.substring(0, 16).toUpperCase()}`;

    let signature = '';
    let signingKeyId = '';
    let signingAlgorithm = '';
    let signingMissingOrUnproven = false;
    if (!keyPair) {
      signingMissingOrUnproven = true;
      errors.push('Cryptographic signing key pair is required to issue a certified manufacturing certificate.');
    } else {
      const sigRes = AttestationSigner.sign(fingerprintPayload, keyPair);
      signature = sigRes.signature;
      signingKeyId = sigRes.signingKeyId;
      signingAlgorithm = sigRes.algorithm;
      if (sigRes.status !== 'AVAILABLE' || !sigRes.signature || !sigRes.signingKeyId) {
        signingMissingOrUnproven = true;
        errors.push(`Cryptographic signing failed with status '${sigRes.status}' for key '${keyPair.keyId}'.`);
      }
    }

    const success = errors.length === 0;
    const certificationStatus: ManufacturingCertificationStatus = success
      ? 'CERTIFIED'
      : hasPolicyErrors || !trustCheck.validCanonical
        ? 'INVALID'
        : signingMissingOrUnproven || trustRequirementMissing
          ? 'UNPROVEN'
          : 'INVALID';
    const certificateLevel: ManufacturingCertificationLevel = success ? 6 : 0;

    const certificate: ManufacturingCertificate = Object.freeze({
      certificateId,
      manufacturingId: input.manufacturingId,
      projectId: input.projectId,
      engineeringObjectId: input.design.engineeringObjectId,
      designRevisionId: input.design.objectRevision,
      manufacturingRevisionId: input.design.objectRevision,
      geometryHash: input.design.geometryHash,
      designHash: input.inputHash,
      materialHash: input.material.materialHash,
      manufacturingDefinitionHash: input.manufacturingDefinitionHash,
      camOperationHash: input.cam.camOperationHash,
      toolLibraryHash: input.tooling.toolLibraryHash,
      machineDefinitionHash: input.machine.machineDefinitionHash,
      kinematicsHash: input.machine.kinematicsHash,
      toolpathHash: toolpath.manifestHash,
      postProcessorHash: input.postProcessor.postProcessorHash,
      gcodeHash: gcode.gcodeHash,
      simulationId: attestation?.executionId || 'NONE',
      toolpathVerificationId: toolpathHash,
      gcodeVerificationId: gcode.gcodeVerificationId,
      collisionVerificationId: collision.collisionVerificationId,
      inspectionId: inspection.inspectionId,
      executionId: execution?.executionId || 'NONE',
      evidenceId: matrix.verificationId,
      attestationId: attestation?.attestationId || '',
      policyId: policy.policyId,
      toolpathStatus: toolpathValid ? 'VERIFIED' : 'MUTATED',
      collisionStatus: collision.status,
      gcodeStatus: gcodeValid ? 'GCODE_VALID' : 'INVALID',
      machineExecutionStatus: executionValid ? 'VERIFIED' : execution ? 'FAILED' : 'UNPROVEN',
      inspectionStatus: inspectionValid ? 'VERIFIED' : 'OUT_OF_TOLERANCE',
      verificationStatus: success,
      validationStatus: success && inspectionValid,
      certificationStatus,
      certificateLevel,
      certificateVersion: '1.0.0',
      issuedAt: new Date().toISOString(),
      issuer: engineeringIdentity,
      signingKeyId,
      signature,
      isProductionAuthoritative: trustCheck.isProductionAuthoritative,
      trustStatus: !trustCheck.validCanonical
        ? 'INVALID'
        : trustCheck.isProductionAuthoritative && success
          ? 'PASS'
          : 'UNPROVEN',
      trustAuthorityStatus: trustCheck.trustAuthorityStatus,
    });

    if (success) {
      this.certificates.set(certificateId, certificate);
      this.signedMetadata.set(certificateId, {
        payload: fingerprintPayload,
        algorithm: signingAlgorithm,
      });
    }

    return {
      success,
      certificate,
      errors,
    };
  }

  public verifyManufacturingCertificate(
    cert: ManufacturingCertificate,
    context: {
      currentInput?: ManufacturingInputManifest;
      currentToolpath?: ManufacturingToolpathManifest;
      currentCollision?: ManufacturingCollisionVerification;
      currentGCode?: GCodeVerificationResult;
      currentExecution?: MachineExecutionEvidence;
      currentInspection?: ManufacturingInspectionEvidence;
      currentMatrix?: ManufacturingVerificationMatrix;
      currentAttestation?: CryptographicAttestation;
      currentPolicy?: ManufacturingCertificationPolicy;
      trustedPublicKeys?: Record<string, string>;
      trustAuthority?: unknown;
      requireProductionAuthority?: boolean;
    }
  ): ManufacturingCertificateVerificationResult {
    const details: string[] = [];
    const trustCheck = resolveManufacturingTrustAuthority(context.trustAuthority, context.requireProductionAuthority);

    if (!trustCheck.validCanonical) {
      return Object.freeze({
        certificateId: cert.certificateId,
        verdict: 'INVALID',
        certificateLevel: 0,
        integrityVerified: false,
        identityVerified: false,
        inputVerified: false,
        toolpathVerified: false,
        gcodeVerified: false,
        collisionVerified: false,
        executionVerified: false,
        inspectionVerified: false,
        attestationVerified: false,
        provenanceVerified: false,
        policyVerified: false,
        signatureVerified: false,
        isProductionAuthoritative: false,
        trustStatus: 'INVALID',
        trustAuthorityStatus: trustCheck.trustAuthorityStatus,
        details: Object.freeze([trustCheck.reason || 'Non-canonical trustAuthority rejected.']),
        verifiedAt: new Date().toISOString(),
      });
    }

    if (cert.certificationStatus === 'REVOKED') {
      return Object.freeze({
        certificateId: cert.certificateId,
        verdict: 'REVOKED',
        certificateLevel: 0,
        integrityVerified: false,
        identityVerified: true,
        inputVerified: false,
        toolpathVerified: false,
        gcodeVerified: false,
        collisionVerified: false,
        executionVerified: false,
        inspectionVerified: false,
        attestationVerified: false,
        provenanceVerified: false,
        policyVerified: false,
        signatureVerified: false,
        isProductionAuthoritative: false,
        trustStatus: 'INVALID',
        trustAuthorityStatus: trustCheck.trustAuthorityStatus,
        details: Object.freeze(['Certificate is REVOKED']),
        verifiedAt: new Date().toISOString(),
      });
    }

    let inputVerified = true;
    if (context.currentInput) {
      const recomputedDefHash =
        ManufacturingCertificateEngine.computeManufacturingDefinitionHash(context.currentInput);
      if (
        recomputedDefHash !== cert.manufacturingDefinitionHash ||
        context.currentInput.manufacturingDefinitionHash !== cert.manufacturingDefinitionHash ||
        context.currentInput.inputHash !== cert.designHash ||
        context.currentInput.design.objectRevision !== cert.designRevisionId ||
        context.currentInput.design.geometryHash !== cert.geometryHash ||
        context.currentInput.material.materialHash !== cert.materialHash
      ) {
        inputVerified = false;
        details.push('Manufacturing input manifest hash mismatch');
      }
    }

    let toolpathVerified = true;
    if (context.currentToolpath) {
      if (
        context.currentToolpath.manifestHash !== cert.toolpathHash ||
        context.currentToolpath.operations.length === 0
      ) {
        toolpathVerified = false;
        details.push('Toolpath manifest mismatch or operations missing');
      }
    }

    let collisionVerified = true;
    if (context.currentCollision) {
      if (
        context.currentCollision.collisionVerificationId !== cert.collisionVerificationId ||
        context.currentCollision.status !== 'NO_COLLISION_DETECTED'
      ) {
        collisionVerified = false;
        details.push('Collision verification failed or modified');
      }
    }

    let gcodeVerified = true;
    if (context.currentGCode) {
      if (
        context.currentGCode.gcodeHash !== cert.gcodeHash ||
        !context.currentGCode.isSyntaxValid ||
        context.currentGCode.status !== 'GCODE_VALID'
      ) {
        gcodeVerified = false;
        details.push('G-Code hash or validity mismatch');
      }
    }

    let executionVerified = true;
    if (context.currentExecution) {
      if (
        context.currentExecution.executionId !== cert.executionId ||
        context.currentExecution.executionStatus !== 'SUCCESS'
      ) {
        executionVerified = false;
        details.push('Machine execution evidence mismatch or failure');
      }
    }

    let inspectionVerified = true;
    if (context.currentInspection) {
      if (
        context.currentInspection.inspectionId !== cert.inspectionId ||
        context.currentInspection.measurements.some((m) => !m.pass)
      ) {
        inspectionVerified = false;
        details.push('Inspection evidence mismatch or out of tolerance');
      }
    }

    let attestationVerified = true;
    if (context.currentAttestation && context.currentAttestation.attestationId !== cert.attestationId) {
      attestationVerified = false;
      details.push('Attestation ID mismatch');
    }

    let policyVerified = true;
    if (context.currentPolicy && context.currentPolicy.policyId !== cert.policyId) {
      policyVerified = false;
      details.push('Certification policy ID mismatch');
    }

    let signatureVerified: boolean | 'UNPROVEN' = 'UNPROVEN';
    if (!cert.signature || cert.signature.trim() === '') {
      signatureVerified = false;
      details.push('Missing certificate signature.');
    } else if (cert.signingKeyId === 'KEY-INTERNAL') {
      signatureVerified = false;
      details.push('KEY-INTERNAL identifier is not a valid cryptographic signature.');
    } else if (!context.trustedPublicKeys || Object.keys(context.trustedPublicKeys).length === 0) {
      signatureVerified = 'UNPROVEN';
      details.push('Trusted public keys are missing; signature cannot be verified.');
    } else {
      const meta = this.signedMetadata.get(cert.certificateId);
      if (!meta) {
        signatureVerified = 'UNPROVEN';
        details.push('Signed metadata unavailable for signature verification.');
      } else {
        const sigCheck = AttestationSigner.verifySignature(
          meta.payload,
          cert.signature,
          cert.signingKeyId,
          meta.algorithm,
          context.trustedPublicKeys
        );
        if (sigCheck === true) {
          signatureVerified = true;
        } else if (sigCheck === false) {
          signatureVerified = false;
          details.push('Cryptographic certificate signature verification failed');
        } else {
          signatureVerified = 'UNPROVEN';
          details.push(`Cryptographic certificate signature verification status: ${String(sigCheck)}.`);
        }
      }
    }

    const nonSignatureVerified =
      inputVerified &&
      toolpathVerified &&
      collisionVerified &&
      gcodeVerified &&
      executionVerified &&
      inspectionVerified &&
      attestationVerified &&
      policyVerified;

    let integrityVerified = nonSignatureVerified && signatureVerified === true;

    let verdict: ManufacturingCertificationStatus = integrityVerified
      ? 'CERTIFIED'
      : !nonSignatureVerified || signatureVerified === false
        ? 'INVALID'
        : 'UNPROVEN';

    if (context.requireProductionAuthority === true && !trustCheck.isProductionAuthoritative) {
      details.push(trustCheck.reason || 'Production certification requires a PROVISIONED PRODUCTION TrustedProducerAuthority.');
      integrityVerified = false;
      if (verdict === 'CERTIFIED') {
        verdict = trustCheck.trustAuthorityStatus === 'UNAVAILABLE' ? 'UNPROVEN' : 'INVALID';
      }
    }

    return Object.freeze({
      certificateId: cert.certificateId,
      verdict,
      certificateLevel: integrityVerified ? cert.certificateLevel : 0,
      integrityVerified,
      identityVerified: true,
      inputVerified,
      toolpathVerified,
      gcodeVerified,
      collisionVerified,
      executionVerified,
      inspectionVerified,
      attestationVerified,
      provenanceVerified: integrityVerified,
      policyVerified,
      signatureVerified,
      isProductionAuthoritative: trustCheck.isProductionAuthoritative && integrityVerified,
      trustStatus: !trustCheck.validCanonical
        ? 'INVALID'
        : trustCheck.isProductionAuthoritative && integrityVerified
          ? 'PASS'
          : 'UNPROVEN',
      trustAuthorityStatus: trustCheck.trustAuthorityStatus,
      details: Object.freeze(details),
      verifiedAt: new Date().toISOString(),
    });
  }

  public getManufacturingCertificate(certificateId: string): ManufacturingCertificate | undefined {
    return this.certificates.get(certificateId);
  }

  public getCertificatesForDesignRevision(designRevisionId: string): ManufacturingCertificate[] {
    return Array.from(this.certificates.values()).filter(
      (cert) => cert.designRevisionId === designRevisionId
    );
  }

  public revokeManufacturingCertificate(
    certificateId: string,
    reason: string,
    revokedBy: string
  ): boolean {
    const existing = this.certificates.get(certificateId);
    if (!existing) {
      return false;
    }
    const revoked: ManufacturingCertificate = {
      ...existing,
      certificationStatus: 'REVOKED',
      revocationReason: reason,
      revokedBy,
      revokedAt: new Date().toISOString(),
    };
    this.certificates.set(certificateId, revoked);
    return true;
  }
}
