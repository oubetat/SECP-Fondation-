/**
 * SECP Industrial OS v2 — Forensic Engineering Network
 * SECP-CERTIFICATION-FAIL-OPEN-CONTAINMENT-001
 * Adversarial & Regression Tests for ManufacturingCertificateEngine and SimulationCertificateEngine.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AttestationCanonicalizer } from '../../attestation/AttestationCanonicalizer';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { SigningKeyPair } from '../../attestation/types';
import { ManufacturingCertificateEngine } from '../ManufacturingCertificateEngine';
import { SimulationCertificateEngine } from '../SimulationCertificateEngine';
import { ManufacturingCertificate } from '../manufacturingTypes';
import { SimulationCertificate } from '../simulationTypes';

describe('SECP-CERTIFICATION-FAIL-OPEN-CONTAINMENT-001', () => {
  const invalidEcdsaKey: SigningKeyPair = {
    keyId: 'KEY-BAD-PEM',
    algorithm: 'ECDSA-P256-SHA256',
    publicKey: 'NOT-A-VALID-PEM',
    privateKey: 'NOT-A-VALID-PEM',
  };

  describe('ManufacturingCertificateEngine — fail-closed enforcement', () => {
    let engine: ManufacturingCertificateEngine;
    let keyPair: SigningKeyPair;
    let wrongKeyPair: SigningKeyPair;
    let trustedKeys: Record<string, string>;

    beforeEach(() => {
      engine = ManufacturingCertificateEngine.getInstance();
      engine.resetRegistry();
      keyPair = AttestationSigner.generateTestKeyPair('HMAC-SHA256', 'KEY-MFG-CONT-01');
      wrongKeyPair = AttestationSigner.generateTestKeyPair('HMAC-SHA256', 'KEY-MFG-CONT-01');
      trustedKeys = { [keyPair.keyId]: keyPair.publicKey };
    });

    function buildFixture() {
      const manufacturingId = ManufacturingCertificateEngine.computeManufacturingId({
        designRevisionId: 'REV-1',
        manufacturingDefinitionHash: 'MDH',
        materialHash: 'MAT',
        machineDefinitionHash: 'MCH',
        toolLibraryHash: 'TL',
        camOperationHash: 'CAM',
        postProcessorHash: 'PP',
      });
      const input = engine.buildManufacturingInputManifest({
        manufacturingId,
        projectId: 'PRJ-CONT-1',
        design: { engineeringObjectId: 'OBJ-1', objectRevision: 'REV-1', geometryHash: 'GEO', pmiMetadata: {} },
        material: { materialId: 'M1', materialRevision: '1.0', materialState: 'T6', materialHash: 'MAT' },
        cam: {
          operations: [{ id: 'OP-1' }],
          strategies: ['MILL'],
          cuttingParameters: { feeds: [100], speeds: [1000], stepdown: 1, stepover: 1, tolerances: {} },
          camOperationHash: 'CAM',
        },
        tooling: {
          toolId: 'T1',
          toolGeometry: {},
          holder: 'BT40',
          toolLength: 100,
          toolDiameter: 10,
          toolLibraryHash: 'TL',
        },
        machine: {
          machineId: 'MCH-1',
          machineConfiguration: {},
          axisConfiguration: 'XYZ',
          kinematicModel: '3-AXIS',
          limits: {},
          machineDefinitionHash: 'MCH',
          kinematicsHash: 'KIN',
        },
        postProcessor: { postProcessorId: 'PP-1', version: '1.0', configuration: {}, postProcessorHash: 'PP' },
      });
      const toolpath = engine.buildToolpathManifest({
        toolpathId: 'TP-1',
        manufacturingId,
        operations: [{
          operationId: 'OP-1',
          toolId: 'T1',
          machineId: 'MCH-1',
          kinematicsId: 'KIN-1',
          pathSegments: [{ x: 0, y: 0, z: 0 }],
          toolpathHash: 'TH-1',
        }],
        numberOperations: 1,
        toolChanges: 0,
        rapidMoves: 1,
        cuttingMoves: 1,
        feedRates: [100],
        spindleSpeeds: [1000],
        totalPathLength: 10,
        estimatedCycleTime: 10,
      });
      const collision = {
        collisionVerificationId: 'COL-1',
        manufacturingId,
        status: 'NO_COLLISION_DETECTED' as const,
        checkedItems: {
          toolWorkpiece: true,
          holderWorkpiece: true,
          toolFixture: true,
          machineWorkpiece: true,
          machineFixture: true,
          axisLimitViolations: true,
          kinematicSingularities: true,
        },
      };
      const gcode = engine.buildGCodeVerificationManifest({
        manufacturingId,
        gcodeHash: 'GC-1',
        postProcessorId: 'PP-1',
        isSyntaxValid: true,
        checkedItems: {
          syntax: true,
          toolCalls: true,
          toolNumbers: true,
          coordinates: true,
          feedRates: true,
          spindleCommands: true,
          machineLimits: true,
          unsupportedCommands: true,
          modalState: true,
          programStructure: true,
          postProcessorMatch: true,
        },
        status: 'GCODE_VALID' as const,
      });
      const execution = engine.buildMachineExecutionManifest({
        executionId: 'EX-1',
        manufacturingId,
        machineId: 'MCH-1',
        machineConfigurationHash: 'CFG-1',
        programHash: 'GC-1',
        controllerId: 'CTRL-1',
        executionStart: '2026-01-01T00:00:00Z',
        executionEnd: '2026-01-01T00:00:10Z',
        executionStatus: 'SUCCESS' as const,
        telemetry: {},
        alarmEvents: [],
        toolChanges: 0,
        cycleData: { actualCycleTime: 10 },
      });
      const inspection = engine.buildInspectionManifest({
        inspectionId: 'IN-1',
        manufacturingId,
        inspectionType: 'CMM',
        measurements: [{
          measurementId: 'MS-1',
          instrumentId: 'CMM-1',
          measurementValue: 10,
          unit: 'mm',
          tolerance: 0.1,
          measuredAt: '2026-01-01T00:00:20Z',
          measurementHash: 'MH-1',
          pass: true,
        }],
      });
      const matrix = {
        verificationId: 'VM-1',
        manufacturingId,
        claims: [{ claimId: 'C1', claimType: 'DIMENSIONAL', description: 'OK', passed: true, evidenceId: 'IN-1' }],
      };
      const policy = {
        policyId: 'POL-M1',
        policyVersion: '1.0',
        requiredClaims: ['C1'],
        requireNoCollision: true,
        requireGCodeValidity: true,
        requirePostProcessorMatch: true,
        requireRealMachineExecution: true,
        minCertificationLevel: 5 as const,
      };
      return { input, toolpath, collision, gcode, execution, inspection, matrix, policy };
    }

    it('rejects issuance as UNPROVEN when keyPair is omitted and never emits KEY-INTERNAL', () => {
      const f = buildFixture();
      const res = engine.createManufacturingCertificate({
        ...f,
        engineeringIdentity: 'ENG-1',
      });

      expect(res.success).toBe(false);
      expect(res.certificate?.certificationStatus).toBe('UNPROVEN');
      expect(res.certificate?.certificateLevel).toBe(0);
      expect(res.certificate?.signingKeyId).not.toBe('KEY-INTERNAL');
      expect(res.certificate?.signature).toBe('');
      expect(engine.getManufacturingCertificate(res.certificate!.certificateId)).toBeUndefined();
    });

    it('rejects issuance as UNPROVEN when cryptographic signing fails', () => {
      const f = buildFixture();
      const res = engine.createManufacturingCertificate({
        ...f,
        engineeringIdentity: 'ENG-1',
        keyPair: invalidEcdsaKey,
      });

      expect(res.success).toBe(false);
      expect(res.certificate?.certificationStatus).toBe('UNPROVEN');
      expect(res.certificate?.certificateLevel).toBe(0);
    });

    it('fails closed as INVALID when policy fails and keyPair is missing', () => {
      const f = buildFixture();
      const res = engine.createManufacturingCertificate({
        ...f,
        collision: { ...f.collision, status: 'COLLISION_DETECTED' },
        engineeringIdentity: 'ENG-1',
      });

      expect(res.success).toBe(false);
      expect(res.certificate?.certificationStatus).toBe('INVALID');
      expect(res.certificate?.certificateLevel).toBe(0);
    });

    it('rejects verification as UNPROVEN when trustedPublicKeys is missing or empty', () => {
      const f = buildFixture();
      const issued = engine.createManufacturingCertificate({
        ...f,
        engineeringIdentity: 'ENG-1',
        keyPair,
      });
      expect(issued.success).toBe(true);
      const cert = issued.certificate!;

      const noKeys = engine.verifyManufacturingCertificate(cert, { currentInput: f.input });
      expect(noKeys.verdict).toBe('UNPROVEN');
      expect(noKeys.signatureVerified).toBe('UNPROVEN');
      expect(noKeys.integrityVerified).toBe(false);
      expect(noKeys.provenanceVerified).toBe(false);
      expect(noKeys.certificateLevel).toBe(0);

      const emptyKeys = engine.verifyManufacturingCertificate(cert, {
        currentInput: f.input,
        trustedPublicKeys: {},
      });
      expect(emptyKeys.verdict).toBe('UNPROVEN');
      expect(emptyKeys.signatureVerified).toBe('UNPROVEN');
      expect(emptyKeys.integrityVerified).toBe(false);
      expect(emptyKeys.certificateLevel).toBe(0);
    });

    it('rejects missing signature, KEY-INTERNAL identifier, and wrong public key as INVALID', () => {
      const f = buildFixture();
      const cert = engine.createManufacturingCertificate({
        ...f,
        engineeringIdentity: 'ENG-1',
        keyPair,
      }).certificate!;

      const missingSig: ManufacturingCertificate = { ...cert, signature: '' };
      const rMissing = engine.verifyManufacturingCertificate(missingSig, {
        currentInput: f.input,
        trustedPublicKeys: trustedKeys,
      });
      expect(rMissing.verdict).toBe('INVALID');
      expect(rMissing.signatureVerified).toBe(false);
      expect(rMissing.integrityVerified).toBe(false);

      const internalKeyCert: ManufacturingCertificate = {
        ...cert,
        signingKeyId: 'KEY-INTERNAL',
        signature: 'SIG-0123456789abcdef0123456789abcdef',
      };
      const rInternal = engine.verifyManufacturingCertificate(internalKeyCert, {
        currentInput: f.input,
        trustedPublicKeys: trustedKeys,
      });
      expect(rInternal.verdict).toBe('INVALID');
      expect(rInternal.signatureVerified).toBe(false);
      expect(rInternal.integrityVerified).toBe(false);
      expect(rInternal.certificateLevel).toBe(0);

      const rInternalNoKeys = engine.verifyManufacturingCertificate(internalKeyCert, {
        currentInput: f.input,
      });
      expect(rInternalNoKeys.verdict).toBe('INVALID');
      expect(rInternalNoKeys.signatureVerified).toBe(false);
      expect(rInternalNoKeys.integrityVerified).toBe(false);

      const rWrongKey = engine.verifyManufacturingCertificate(cert, {
        currentInput: f.input,
        trustedPublicKeys: { [wrongKeyPair.keyId]: wrongKeyPair.publicKey },
      });
      expect(rWrongKey.verdict).toBe('INVALID');
      expect(rWrongKey.signatureVerified).toBe(false);
      expect(rWrongKey.integrityVerified).toBe(false);
    });

    it('rejects verification as UNPROVEN when signedMetadata is unavailable (e.g. post-reset certificate)', () => {
      const f = buildFixture();
      const cert = engine.createManufacturingCertificate({
        ...f,
        engineeringIdentity: 'ENG-1',
        keyPair,
      }).certificate!;

      engine.resetRegistry();

      const res = engine.verifyManufacturingCertificate(cert, {
        currentInput: f.input,
        trustedPublicKeys: trustedKeys,
      });
      expect(res.verdict).toBe('UNPROVEN');
      expect(res.signatureVerified).toBe('UNPROVEN');
      expect(res.integrityVerified).toBe(false);
      expect(res.certificateLevel).toBe(0);
    });

    it('preserves legitimate certification and fails on tampered input even with valid signature', () => {
      const f = buildFixture();
      const issued = engine.createManufacturingCertificate({
        ...f,
        engineeringIdentity: 'ENG-1',
        keyPair,
      });
      expect(issued.success).toBe(true);
      expect(issued.certificate?.certificationStatus).toBe('CERTIFIED');
      expect(issued.certificate?.certificateLevel).toBe(6);

      const verified = engine.verifyManufacturingCertificate(issued.certificate!, {
        currentInput: f.input,
        currentToolpath: f.toolpath,
        currentCollision: f.collision,
        currentGCode: f.gcode,
        currentExecution: f.execution,
        currentInspection: f.inspection,
        currentPolicy: f.policy,
        trustedPublicKeys: trustedKeys,
      });
      expect(verified.verdict).toBe('CERTIFIED');
      expect(verified.signatureVerified).toBe(true);
      expect(verified.integrityVerified).toBe(true);
      expect(verified.certificateLevel).toBe(6);

      const tampered = engine.verifyManufacturingCertificate(issued.certificate!, {
        currentInput: { ...f.input, design: { ...f.input.design, objectRevision: 'REV-TAMPERED' } },
        trustedPublicKeys: trustedKeys,
      });
      expect(tampered.verdict).toBe('INVALID');
      expect(tampered.inputVerified).toBe(false);
      expect(tampered.integrityVerified).toBe(false);
    });
  });

  describe('SimulationCertificateEngine — fail-closed enforcement', () => {
    let engine: SimulationCertificateEngine;
    let keyPair: SigningKeyPair;
    let wrongKeyPair: SigningKeyPair;
    let trustedKeys: Record<string, string>;

    beforeEach(() => {
      engine = SimulationCertificateEngine.getInstance();
      engine.resetRegistry();
      keyPair = AttestationSigner.generateTestKeyPair('HMAC-SHA256', 'KEY-SIM-CONT-01');
      wrongKeyPair = AttestationSigner.generateTestKeyPair('HMAC-SHA256', 'KEY-SIM-CONT-01');
      trustedKeys = { [keyPair.keyId]: keyPair.publicKey };
    });

    function buildFixture() {
      const input = engine.buildSimulationInputManifest({
        simulationId: 'SIM-CONT-01',
        simulationType: 'CFD',
        projectId: 'PRJ-CONT-1',
        engineeringObjectId: 'OBJ-1',
        objectRevision: 'REV-1',
        modelHash: 'MOD',
        geometryHash: 'GEO',
        meshHash: 'MSH',
        materialHash: 'MAT',
        boundaryConditionHash: 'BC',
        initialConditionHash: 'IC',
        solverConfigurationHash: 'SC',
      });
      const execution = engine.buildSimulationExecutionManifest({
        executionId: 'SEX-1',
        simulationId: 'SIM-CONT-01',
        solverIdentity: 'S1',
        solverVersion: '1.0',
        runtime: 'node',
        platform: 'linux',
        configuration: {},
        startTime: '',
        endTime: '',
        iterationCount: 10,
        terminationReason: 'CONVERGED',
      });
      const result = engine.buildSimulationResultManifest({
        resultId: 'SR-1',
        executionId: 'SEX-1',
        resultHash: 'SH-1',
        fieldHashes: {},
        scalarResults: { p: 1 },
        residualHistory: [{ c: 1e-6 }],
        convergenceMetrics: { isConverged: true, residualTolerance: 1e-5, finalResiduals: { c: 1e-6 } },
        conservationMetrics: { isConserved: true, massError: 0 },
        solverTerminationState: 'CONVERGED',
      });
      const matrix = engine.buildSimulationVerificationMatrix({
        verificationId: 'SVM-1',
        resultId: 'SR-1',
        claims: [{ claimId: 'CONVERGENCE', claimType: 'CONVERGENCE', description: 'ok', passed: true }],
      });
      const policy = {
        policyId: 'POL-S1',
        policyVersion: '1.0',
        requiredClaims: ['CONVERGENCE'],
        requireConvergence: true,
        requireConservation: true,
      };
      return { input, execution, result, matrix, policy };
    }

    it('rejects issuance as UNPROVEN when keyPair is omitted and never emits KEY-INTERNAL', () => {
      const f = buildFixture();
      const res = engine.createSimulationCertificate(f);

      expect(res.success).toBe(false);
      expect(res.certificate?.certificationStatus).toBe('UNPROVEN');
      expect(res.certificate?.certificationLevel).toBe(0);
      expect(res.certificate?.signingKeyId).not.toBe('KEY-INTERNAL');
      expect(res.certificate?.signature).toBe('');
    });

    it('rejects issuance as REJECTED when cryptographic signing fails with an invalid key', () => {
      const f = buildFixture();
      const res = engine.createSimulationCertificate({ ...f, keyPair: invalidEcdsaKey });

      expect(res.success).toBe(false);
      expect(res.certificate?.certificationStatus).toBe('REJECTED');
      expect(res.certificate?.certificationLevel).toBe(0);
    });

    it('keeps policy failures REJECTED even when keyPair is missing or valid', () => {
      const f = buildFixture();
      const badMatrix = {
        ...f.matrix,
        claims: [{ claimId: 'CONVERGENCE', claimType: 'CONVERGENCE', description: 'failed', passed: false }],
      };

      const noKey = engine.createSimulationCertificate({ ...f, matrix: badMatrix });
      expect(noKey.success).toBe(false);
      expect(noKey.certificate?.certificationStatus).toBe('REJECTED');

      const withKey = engine.createSimulationCertificate({ ...f, matrix: badMatrix, keyPair });
      expect(withKey.success).toBe(false);
      expect(withKey.certificate?.certificationStatus).toBe('REJECTED');
    });

    it('rejects verification as UNPROVEN when trustedPublicKeys is missing or empty', () => {
      const f = buildFixture();
      const cert = engine.createSimulationCertificate({ ...f, keyPair }).certificate!;

      const noKeys = engine.verifySimulationCertificate(cert, {
        currentInput: f.input,
        currentExecution: f.execution,
        currentResult: f.result,
        currentMatrix: f.matrix,
        currentPolicy: f.policy,
      });
      expect(noKeys.verdict).toBe('UNPROVEN');
      expect(noKeys.signatureVerified).toBe('UNPROVEN');
      expect(noKeys.integrityVerified).toBe(false);
      expect(noKeys.certificationLevel).toBe(0);

      const emptyKeys = engine.verifySimulationCertificate(cert, {
        currentInput: f.input,
        currentExecution: f.execution,
        currentResult: f.result,
        currentMatrix: f.matrix,
        currentPolicy: f.policy,
        trustedPublicKeys: {},
      });
      expect(emptyKeys.verdict).toBe('UNPROVEN');
      expect(emptyKeys.signatureVerified).toBe('UNPROVEN');
      expect(emptyKeys.integrityVerified).toBe(false);
      expect(emptyKeys.certificationLevel).toBe(0);
    });

    it('rejects missing signature, KEY-INTERNAL with matching fingerprint prefix, and wrong key as INVALID', () => {
      const f = buildFixture();
      const cert = engine.createSimulationCertificate({ ...f, keyPair }).certificate!;

      const missingSig: SimulationCertificate = { ...cert, signature: '' };
      const rMissing = engine.verifySimulationCertificate(missingSig, {
        currentInput: f.input,
        trustedPublicKeys: trustedKeys,
      });
      expect(rMissing.verdict).toBe('INVALID');
      expect(rMissing.signatureVerified).toBe(false);
      expect(rMissing.integrityVerified).toBe(false);

      const expectedFingerprint = AttestationCanonicalizer.hashObject({
        simulationId: cert.simulationId,
        inputHash: cert.inputHash,
        executionId: cert.executionId,
        resultHash: cert.resultHash,
        verificationId: cert.verificationId,
        attestationId: cert.attestationId,
        policyId: cert.policyId,
      });
      const forgedInternal: SimulationCertificate = {
        ...cert,
        signingKeyId: 'KEY-INTERNAL',
        signature: `SIG-${expectedFingerprint.substring(0, 32)}`,
      };
      const rInternal = engine.verifySimulationCertificate(forgedInternal, {
        currentInput: f.input,
        currentExecution: f.execution,
        currentResult: f.result,
        currentMatrix: f.matrix,
        currentPolicy: f.policy,
        trustedPublicKeys: trustedKeys,
      });
      expect(rInternal.verdict).toBe('INVALID');
      expect(rInternal.signatureVerified).toBe(false);
      expect(rInternal.integrityVerified).toBe(false);
      expect(rInternal.certificationLevel).toBe(0);

      const rWrongKey = engine.verifySimulationCertificate(cert, {
        currentInput: f.input,
        trustedPublicKeys: { [wrongKeyPair.keyId]: wrongKeyPair.publicKey },
      });
      expect(rWrongKey.verdict).toBe('INVALID');
      expect(rWrongKey.signatureVerified).toBe(false);
      expect(rWrongKey.integrityVerified).toBe(false);
    });

    it('cannot mask tampered manifest as UNPROVEN when trustedPublicKeys is missing', () => {
      const f = buildFixture();
      const cert = engine.createSimulationCertificate({ ...f, keyPair }).certificate!;

      const res = engine.verifySimulationCertificate(cert, {
        currentInput: { ...f.input, meshHash: 'TAMPERED-MESH' },
      });
      expect(res.verdict).toBe('INVALID');
      expect(res.inputVerified).toBe(false);
      expect(res.integrityVerified).toBe(false);
      expect(res.signatureVerified).toBe('UNPROVEN');
    });

    it('preserves legitimate certification when signed with valid keyPair and verified with trustedPublicKeys', () => {
      const f = buildFixture();
      const issued = engine.createSimulationCertificate({ ...f, keyPair });
      expect(issued.success).toBe(true);
      expect(issued.certificate?.certificationStatus).toBe('CERTIFIED');
      expect(issued.certificate?.certificationLevel).toBe(5);

      const verified = engine.verifySimulationCertificate(issued.certificate!, {
        currentInput: f.input,
        currentExecution: f.execution,
        currentResult: f.result,
        currentMatrix: f.matrix,
        currentPolicy: f.policy,
        trustedPublicKeys: trustedKeys,
      });
      expect(verified.verdict).toBe('CERTIFIED');
      expect(verified.signatureVerified).toBe(true);
      expect(verified.integrityVerified).toBe(true);
      expect(verified.certificationLevel).toBe(5);
    });
  });
});
