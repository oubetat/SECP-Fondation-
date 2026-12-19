/**
 * SECP Industrial OS v2 — Forensic Engineering Network
 * SECP-CERTIFICATION-FAIL-CLOSED-REMEDIATION-001
 * Regression & Adversarial Test Suite for ResultCertificationEngine fail-closed behavior.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AttestationCanonicalizer } from '../../attestation/AttestationCanonicalizer';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { CryptographicAttestationEngine } from '../../attestation/CryptographicAttestationEngine';
import { ResultCertificationEngine } from '../ResultCertificationEngine';
import {
  EngineeringResultCertificate,
  ResultCertificationPolicy,
  ResultObject,
  VerificationEvidence,
} from '../types';

describe('SECP-CERTIFICATION-FAIL-CLOSED-REMEDIATION-001', () => {
  let keyPair: ReturnType<typeof AttestationSigner.generateTestKeyPair>;
  let wrongKeyPair: ReturnType<typeof AttestationSigner.generateTestKeyPair>;
  let trustedKeys: Record<string, string>;
  let wrongTrustedKeys: Record<string, string>;
  let baseResult: ResultObject;
  let baseVerification: VerificationEvidence;
  let basePolicy: ResultCertificationPolicy;
  let attestation: NonNullable<ReturnType<typeof CryptographicAttestationEngine.createAttestation>['attestation']>;

  beforeEach(() => {
    keyPair = AttestationSigner.generateTestKeyPair('HMAC-SHA256', 'KEY_SECP_FAIL_CLOSED_01');
    wrongKeyPair = AttestationSigner.generateTestKeyPair('HMAC-SHA256', 'KEY_SECP_WRONG_01');
    trustedKeys = { [keyPair.keyId]: keyPair.publicKey };
    wrongTrustedKeys = { [wrongKeyPair.keyId]: wrongKeyPair.publicKey };
    ResultCertificationEngine.getInstance().resetRegistry();

    const subject = {
      subjectId: 'CAD-VALVE-FC-01',
      subjectType: 'CAD_MODEL',
      revision: '1.0.0',
      artifactData: { boreMm: 50, material: 'SS-316L' },
    };

    const evidence = {
      evidenceId: 'EVID-VALVE-FC-01',
      evidenceType: 'CFD_RESULT',
      payload: { maxPressureBar: 10.0, safetyFactor: 2.0 },
      resultHash: 'HASH_VALVE_FC_01',
    };

    const executionContext = {
      executionId: 'EXEC-VALVE-FC-01',
      solverIdentity: 'SECP-NAVIER-STOKES-V2',
      solverVersion: '2.4.1',
      engineeringIdentity: 'ENG-AUDIT-01',
      inputs: { inletPressureBar: 10.0 },
      outputs: { maxPressureBar: 10.0 },
      inputHash: 'HASH_INPUT_VALVE_FC_01',
    };

    const attRes = CryptographicAttestationEngine.createAttestation({
      subject,
      evidence,
      executionContext,
      keyPair,
    });
    expect(attRes.attestation).toBeDefined();
    attestation = attRes.attestation!;

    baseResult = {
      resultId: 'RES-VALVE-FC-01',
      subjectId: 'CAD-VALVE-FC-01',
      resultType: 'CFD_RESULT',
      valuePayload: { maxPressureBar: 10.0, safetyFactor: 2.0 },
      numericalQualification: {
        residuals: { momentum: 1e-6 },
        convergence: { isConverged: true, iterations: 45, residualTolerance: 1e-5 },
        conservation: { isConserved: true, massError: 1e-7 },
        stability: { isStable: true, courantNumber: 0.6 },
        validationReferences: ['ASME-VV-20', 'ISO-9001-2015'],
      },
      executionId: 'EXEC-VALVE-FC-01',
      solverIdentity: 'SECP-NAVIER-STOKES-V2',
      solverVersion: '2.4.1',
      inputHash: 'HASH_INPUT_VALVE_FC_01',
    };

    baseVerification = {
      verificationId: 'VER-VALVE-FC-01',
      resultId: 'RES-VALVE-FC-01',
      isVerified: true,
      verificationChecks: ['CONVERGENCE_OK', 'CONSERVATION_OK', 'EVID-VALVE-FC-01'],
      evidenceId: 'EVID-VALVE-FC-01',
      evidencePayload: { executionId: 'EXEC-VALVE-FC-01' },
      evidenceHash: 'HASH_VALVE_FC_01',
      verifiedAt: new Date().toISOString(),
    };

    basePolicy = {
      policyId: 'POLICY-VALVE-FC-V1',
      policyVersion: '1.0.0',
      requiredEvidence: ['EVID-VALVE-FC-01'],
      requiredVerifications: ['CONVERGENCE_OK', 'CONSERVATION_OK'],
      requiredTolerances: { maxPressureBar: 12.0, safetyFactor: 1.5 },
      requiredSolverVersion: '2.4.1',
      requiredAttestation: true,
      requiredResidualsMax: { momentum: 1e-5 },
      requireConvergence: true,
      requireConservation: true,
      requireStability: true,
      requiredValidation: ['ASME-VV-20', 'ISO-9001-2015'],
    };
  });

  function issueValidCertificate(): EngineeringResultCertificate {
    const res = ResultCertificationEngine.getInstance().createCertificate({
      result: baseResult,
      verificationEvidence: baseVerification,
      attestation,
      certificationPolicy: basePolicy,
      engineeringIdentity: 'ENG-AUDIT-01',
      keyPair,
    });
    expect(res.status).toBe('CERTIFIED');
    expect(res.certificate).toBeDefined();
    return res.certificate!;
  }

  describe('Missing required validation references fail closed', () => {
    it('rejects certification as UNPROVEN when validationReferences is completely omitted', () => {
      const engine = ResultCertificationEngine.getInstance();
      const resultNoRefs: ResultObject = {
        ...baseResult,
        numericalQualification: {
          ...baseResult.numericalQualification!,
          validationReferences: undefined,
        },
      };

      const res = engine.createCertificate({
        result: resultNoRefs,
        verificationEvidence: baseVerification,
        attestation,
        certificationPolicy: basePolicy,
        engineeringIdentity: 'ENG-AUDIT-01',
        keyPair,
      });

      expect(res.status).toBe('UNPROVEN');
      expect(res.certificate).toBeUndefined();
      expect(res.errors.some(e => e.includes('ASME-VV-20'))).toBe(true);
    });

    it('rejects certification as UNPROVEN when the first requiredValidation reference is missing', () => {
      const engine = ResultCertificationEngine.getInstance();
      const resultPartial: ResultObject = {
        ...baseResult,
        numericalQualification: {
          ...baseResult.numericalQualification!,
          validationReferences: ['ISO-9001-2015'],
        },
      };

      const res = engine.createCertificate({
        result: resultPartial,
        verificationEvidence: baseVerification,
        attestation,
        certificationPolicy: basePolicy,
        engineeringIdentity: 'ENG-AUDIT-01',
        keyPair,
      });

      expect(res.status).toBe('UNPROVEN');
      expect(res.certificate).toBeUndefined();
      expect(res.errors).toContain("Standard validation reference 'ASME-VV-20' required by policy is missing.");
    });

    it('rejects certification as UNPROVEN when a later requiredValidation reference is missing', () => {
      const engine = ResultCertificationEngine.getInstance();
      const resultPartial: ResultObject = {
        ...baseResult,
        numericalQualification: {
          ...baseResult.numericalQualification!,
          validationReferences: ['ASME-VV-20'],
        },
      };

      const res = engine.createCertificate({
        result: resultPartial,
        verificationEvidence: baseVerification,
        attestation,
        certificationPolicy: basePolicy,
        engineeringIdentity: 'ENG-AUDIT-01',
        keyPair,
      });

      expect(res.status).toBe('UNPROVEN');
      expect(res.certificate).toBeUndefined();
      expect(res.errors).toContain("Standard validation reference 'ISO-9001-2015' required by policy is missing.");
    });
  });

  describe('Unproven and invalid signatures never produce CERTIFIED', () => {
    it('rejects verifyResultCertificate as UNPROVEN when skipSignatureVerification is true', () => {
      const engine = ResultCertificationEngine.getInstance();
      const cert = issueValidCertificate();

      const verifyRes = engine.verifyResultCertificate(cert, {
        currentResult: baseResult,
        currentVerification: baseVerification,
        currentAttestation: attestation,
        currentPolicy: basePolicy,
        trustedPublicKeys: trustedKeys,
        skipSignatureVerification: true,
      });

      expect(verifyRes.verdict).toBe('UNPROVEN');
      expect(verifyRes.signatureVerified).toBe('UNPROVEN');
      expect(verifyRes.signatureStatus).toBe('UNPROVEN');
    });

    it('rejects verifyResultCertificate as UNPROVEN when trustedPublicKeys is missing or wrong', () => {
      const engine = ResultCertificationEngine.getInstance();
      const cert = issueValidCertificate();

      const noKeyRes = engine.verifyResultCertificate(cert, {
        currentResult: baseResult,
        currentVerification: baseVerification,
        currentAttestation: attestation,
        currentPolicy: basePolicy,
      });
      expect(noKeyRes.verdict).toBe('UNPROVEN');
      expect(noKeyRes.signatureVerified).toBe('UNPROVEN');
      expect(noKeyRes.signatureStatus).toBe('UNAVAILABLE');

      const wrongKeyRes = engine.verifyResultCertificate(cert, {
        currentResult: baseResult,
        currentVerification: baseVerification,
        currentAttestation: attestation,
        currentPolicy: basePolicy,
        trustedPublicKeys: wrongTrustedKeys,
      });
      expect(wrongKeyRes.verdict).toBe('UNPROVEN');
      expect(wrongKeyRes.signatureVerified).toBe('UNPROVEN');
      expect(wrongKeyRes.signatureStatus).toBe('UNAVAILABLE');
    });

    it('rejects verifyResultCertificate as UNPROVEN when certificate signature is empty', () => {
      const engine = ResultCertificationEngine.getInstance();
      const cert = issueValidCertificate();
      const unsignedCert: EngineeringResultCertificate = { ...cert, signature: '' };

      const verifyRes = engine.verifyResultCertificate(unsignedCert, {
        currentResult: baseResult,
        currentVerification: baseVerification,
        currentAttestation: attestation,
        currentPolicy: basePolicy,
        trustedPublicKeys: trustedKeys,
      });

      expect(verifyRes.verdict).toBe('UNPROVEN');
      expect(verifyRes.signatureVerified).toBe('UNPROVEN');
      expect(verifyRes.signatureStatus).toBe('UNAVAILABLE');
    });

    it('rejects verifyResultCertificate as INVALID when signature is invalid or forged', () => {
      const engine = ResultCertificationEngine.getInstance();
      const cert = issueValidCertificate();
      const forgedCert: EngineeringResultCertificate = {
        ...cert,
        signature: '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff',
      };

      const verifyRes = engine.verifyResultCertificate(forgedCert, {
        currentResult: baseResult,
        currentVerification: baseVerification,
        currentAttestation: attestation,
        currentPolicy: basePolicy,
        trustedPublicKeys: trustedKeys,
      });

      expect(verifyRes.verdict).toBe('INVALID');
      expect(verifyRes.signatureVerified).toBe(false);
      expect(verifyRes.signatureStatus).toBe('UNAVAILABLE');
    });

    it('rejects createCertificate as UNPROVEN when no signing keyPair is provided', () => {
      const engine = ResultCertificationEngine.getInstance();
      const res = engine.createCertificate({
        result: baseResult,
        verificationEvidence: baseVerification,
        attestation,
        certificationPolicy: basePolicy,
        engineeringIdentity: 'ENG-AUDIT-01',
      });

      expect(res.status).toBe('UNPROVEN');
      expect(res.certificate).toBeUndefined();
      expect(res.errors.length).toBeGreaterThan(0);
    });

    it('returns INVALID when data tampering occurs even if skipSignatureVerification is true', () => {
      const engine = ResultCertificationEngine.getInstance();
      const cert = issueValidCertificate();
      const tamperedResult: ResultObject = {
        ...baseResult,
        valuePayload: { ...baseResult.valuePayload, maxPressureBar: 99.0 },
      };

      const verifyRes = engine.verifyResultCertificate(cert, {
        currentResult: tamperedResult,
        currentVerification: baseVerification,
        currentAttestation: attestation,
        currentPolicy: basePolicy,
        skipSignatureVerification: true,
      });

      expect(verifyRes.verdict).toBe('INVALID');
      expect(verifyRes.resultVerified).toBe(false);
      expect(verifyRes.signatureVerified).toBe('UNPROVEN');
    });
  });

  describe('Multiple mandatory policy checks & non-leakage across calls', () => {
    it('fails closed when a mandatory verification check fails', () => {
      const engine = ResultCertificationEngine.getInstance();
      const missingCheckVerification: VerificationEvidence = {
        ...baseVerification,
        verificationChecks: ['CONVERGENCE_OK', 'EVID-VALVE-FC-01'],
      };

      const res = engine.createCertificate({
        result: baseResult,
        verificationEvidence: missingCheckVerification,
        attestation,
        certificationPolicy: basePolicy,
        engineeringIdentity: 'ENG-AUDIT-01',
        keyPair,
      });

      expect(res.status).toBe('INVALID');
      expect(res.certificate).toBeUndefined();
      expect(res.errors.some(e => e.includes('CONSERVATION_OK'))).toBe(true);
    });

    it('preserves early mandatory policy failures when a later requiredValidation check also fails', () => {
      const engine = ResultCertificationEngine.getInstance();
      const badPolicy: ResultCertificationPolicy = {
        ...basePolicy,
        requiredEvidence: ['EVID-VALVE-FC-01', 'EVID-MISSING-EARLY'],
        requiredVerifications: ['CONVERGENCE_OK', 'MISSING_VERIFICATION_EARLY'],
        requiredValidation: ['ASME-VV-20', 'MISSING-STANDARD-REF'],
      };

      const res = engine.createCertificate({
        result: baseResult,
        verificationEvidence: baseVerification,
        attestation,
        certificationPolicy: badPolicy,
        engineeringIdentity: 'ENG-AUDIT-01',
        keyPair,
      });

      expect(res.status).toBe('UNPROVEN');
      expect(res.certificate).toBeUndefined();
      expect(res.errors.some(e => e.includes('EVID-MISSING-EARLY'))).toBe(true);
      expect(res.errors.some(e => e.includes('MISSING_VERIFICATION_EARLY'))).toBe(true);
      expect(res.errors.some(e => e.includes('MISSING-STANDARD-REF'))).toBe(true);
    });

    it('returns INVALID rather than UNPROVEN when a mandatory policy check fails and no keyPair is supplied', () => {
      const engine = ResultCertificationEngine.getInstance();
      const res = engine.createCertificate({
        result: baseResult,
        verificationEvidence: { ...baseVerification, isVerified: false },
        attestation,
        certificationPolicy: basePolicy,
        engineeringIdentity: 'ENG-AUDIT-01',
      });

      expect(res.status).toBe('INVALID');
      expect(res.certificate).toBeUndefined();
    });

    it('does not leak approval after an earlier failure and approves only when all criteria and signature hold', () => {
      const engine = ResultCertificationEngine.getInstance();

      const failed = engine.createCertificate({
        result: {
          ...baseResult,
          numericalQualification: {
            ...baseResult.numericalQualification!,
            validationReferences: [],
          },
        },
        verificationEvidence: baseVerification,
        attestation,
        certificationPolicy: basePolicy,
        engineeringIdentity: 'ENG-AUDIT-01',
        keyPair,
      });
      expect(failed.status).toBe('UNPROVEN');
      expect(failed.certificate).toBeUndefined();

      const approved = issueValidCertificate();
      const verified = engine.verifyResultCertificate(approved, {
        currentResult: baseResult,
        currentVerification: baseVerification,
        currentAttestation: attestation,
        currentPolicy: basePolicy,
        trustedPublicKeys: trustedKeys,
      });

      expect(verified.verdict).toBe('CERTIFIED');
      expect(verified.signatureVerified).toBe(true);
      expect(verified.signatureStatus).toBe('AUTHENTIC');
      expect(verified.integrityVerified).toBe(true);
      expect(verified.resultVerified).toBe(true);

      const failedAgain = engine.verifyResultCertificate(approved, {
        currentResult: baseResult,
        currentVerification: baseVerification,
        currentAttestation: attestation,
        currentPolicy: basePolicy,
        trustedPublicKeys: trustedKeys,
        skipSignatureVerification: true,
      });
      expect(failedAgain.verdict).toBe('UNPROVEN');
    });
  });

  describe('Missing currentResult fails closed', () => {
    it('rejects verifyResultCertificate as INVALID when currentResult is omitted despite valid signature and other fields', () => {
      const engine = ResultCertificationEngine.getInstance();
      const cert = issueValidCertificate();

      const verifyRes = engine.verifyResultCertificate(cert, {
        currentVerification: baseVerification,
        currentAttestation: attestation,
        currentPolicy: basePolicy,
        trustedPublicKeys: trustedKeys,
      });

      expect(verifyRes.verdict).toBe('INVALID');
      expect(verifyRes.verdict).not.toBe('CERTIFIED');
      expect(verifyRes.resultVerified).toBe(false);
      expect(verifyRes.inputVerified).toBe(false);
      expect(verifyRes.solverVerified).toBe(false);
      expect(verifyRes.executionVerified).toBe(false);
      expect(verifyRes.recalculatedHashes.calculatedResultHash).toBe('');
      expect(verifyRes.recalculatedHashes.calculatedInputHash).toBe('');
      expect(verifyRes.details).toContain('Verification failed: currentResult state is missing.');
    });

    it('rejects verifyResultCertificate when both currentResult is omitted and skipSignatureVerification is true', () => {
      const engine = ResultCertificationEngine.getInstance();
      const cert = issueValidCertificate();

      const verifyRes = engine.verifyResultCertificate(cert, {
        currentVerification: baseVerification,
        currentAttestation: attestation,
        currentPolicy: basePolicy,
        skipSignatureVerification: true,
      });

      expect(verifyRes.verdict).toBe('INVALID');
      expect(verifyRes.resultVerified).toBe(false);
      expect(verifyRes.inputVerified).toBe(false);
      expect(verifyRes.solverVerified).toBe(false);
      expect(verifyRes.executionVerified).toBe(false);
      expect(verifyRes.signatureVerified).toBe('UNPROVEN');
    });
  });

  describe('P1 remaining gaps: missing references, algorithm agility, evidenceHash binding, and exportCertificate', () => {
    it('fails closed as INVALID when currentVerification is omitted and uses evidenceHash (not evidenceId)', () => {
      const engine = ResultCertificationEngine.getInstance();
      const cert = issueValidCertificate();

      const verifyRes = engine.verifyResultCertificate(cert, {
        currentResult: baseResult,
        currentAttestation: attestation,
        currentPolicy: basePolicy,
        trustedPublicKeys: trustedKeys,
      });

      expect(verifyRes.verdict).toBe('INVALID');
      expect(verifyRes.evidenceVerified).toBe(false);
      expect(verifyRes.recalculatedHashes.expectedEvidenceHash).toBe(cert.evidenceHash);
      expect(verifyRes.recalculatedHashes.expectedEvidenceHash).not.toBe(cert.evidenceId);
      expect(verifyRes.recalculatedHashes.calculatedEvidenceHash).toBe('');
      expect(verifyRes.details).toContain('Verification failed: currentVerification evidence is missing.');
    });

    it('fails closed as INVALID when currentAttestation is omitted for an attested certificate', () => {
      const engine = ResultCertificationEngine.getInstance();
      const cert = issueValidCertificate();

      const verifyRes = engine.verifyResultCertificate(cert, {
        currentResult: baseResult,
        currentVerification: baseVerification,
        currentPolicy: basePolicy,
        trustedPublicKeys: trustedKeys,
      });

      expect(verifyRes.verdict).toBe('INVALID');
      expect(verifyRes.attestationVerified).toBe(false);
      expect(verifyRes.details).toContain('Verification failed: currentAttestation is missing for an attested certificate.');
    });

    it('fails closed as INVALID when currentPolicy is omitted or policyVersion mismatches', () => {
      const engine = ResultCertificationEngine.getInstance();
      const cert = issueValidCertificate();

      const missingPolicyRes = engine.verifyResultCertificate(cert, {
        currentResult: baseResult,
        currentVerification: baseVerification,
        currentAttestation: attestation,
        trustedPublicKeys: trustedKeys,
      });
      expect(missingPolicyRes.verdict).toBe('INVALID');
      expect(missingPolicyRes.policyVerified).toBe(false);
      expect(missingPolicyRes.details).toContain('Verification failed: currentPolicy is missing.');

      const wrongVersionRes = engine.verifyResultCertificate(cert, {
        currentResult: baseResult,
        currentVerification: baseVerification,
        currentAttestation: attestation,
        currentPolicy: { ...basePolicy, policyVersion: '9.9.9' },
        trustedPublicKeys: trustedKeys,
      });
      expect(wrongVersionRes.verdict).toBe('INVALID');
      expect(wrongVersionRes.policyVerified).toBe(false);
    });

    it('signs and verifies certificates using ECDSA-P256-SHA256 and ED25519 without hardcoded HMAC-SHA256', () => {
      const engine = ResultCertificationEngine.getInstance();

      for (const algo of ['ECDSA-P256-SHA256', 'ED25519'] as const) {
        const algoKey = AttestationSigner.generateTestKeyPair(algo, `KEY-${algo}`);
        const res = engine.createCertificate({
          result: baseResult,
          verificationEvidence: baseVerification,
          attestation,
          certificationPolicy: basePolicy,
          engineeringIdentity: 'ENG-AUDIT-01',
          keyPair: algoKey,
        });
        expect(res.status).toBe('CERTIFIED');
        expect(res.certificate?.signatureAlgorithm).toBe(algo);

        const verifyRes = engine.verifyResultCertificate(res.certificate!, {
          currentResult: baseResult,
          currentVerification: baseVerification,
          currentAttestation: attestation,
          currentPolicy: basePolicy,
          trustedPublicKeys: { [algoKey.keyId]: algoKey.publicKey },
        });
        expect(verifyRes.verdict).toBe('CERTIFIED');
        expect(verifyRes.signatureVerified).toBe(true);
        expect(verifyRes.signatureStatus).toBe('AUTHENTIC');

        // Downgrading algorithm metadata must fail closed
        const downgraded = engine.verifyResultCertificate(
          { ...res.certificate!, signatureAlgorithm: 'HMAC-SHA256' },
          {
            currentResult: baseResult,
            currentVerification: baseVerification,
            currentAttestation: attestation,
            currentPolicy: basePolicy,
            trustedPublicKeys: { [algoKey.keyId]: algoKey.publicKey },
          }
        );
        expect(downgraded.verdict).toBe('INVALID');
        expect(downgraded.integrityVerified).toBe(false);
        expect(downgraded.signatureVerified).toBe(false);
      }
    });

    it('rejects KEY-INTERNAL signingKeyId at issuance and verification and rejects tampered signatureAlgorithm', () => {
      const engine = ResultCertificationEngine.getInstance();
      const internalCreate = engine.createCertificate({
        result: baseResult,
        verificationEvidence: baseVerification,
        attestation,
        certificationPolicy: basePolicy,
        engineeringIdentity: 'ENG-AUDIT-01',
        keyPair: { ...keyPair, keyId: 'KEY-INTERNAL' },
      });
      expect(internalCreate.status).toBe('INVALID');
      expect(internalCreate.certificate).toBeUndefined();

      const cert = issueValidCertificate();

      const internalKeyRes = engine.verifyResultCertificate(
        { ...cert, signingKeyId: 'KEY-INTERNAL' },
        {
          currentResult: baseResult,
          currentVerification: baseVerification,
          currentAttestation: attestation,
          currentPolicy: basePolicy,
          trustedPublicKeys: trustedKeys,
        }
      );
      expect(internalKeyRes.verdict).toBe('INVALID');
      expect(internalKeyRes.signatureVerified).toBe(false);

      const unknownAlgoRes = engine.verifyResultCertificate(
        { ...cert, signatureAlgorithm: 'NONE' },
        {
          currentResult: baseResult,
          currentVerification: baseVerification,
          currentAttestation: attestation,
          currentPolicy: basePolicy,
          trustedPublicKeys: trustedKeys,
        }
      );
      expect(unknownAlgoRes.verdict).toBe('INVALID');
      expect(unknownAlgoRes.integrityVerified).toBe(false);
      expect(unknownAlgoRes.signatureVerified).toBe('UNPROVEN');

      // Stripping signatureAlgorithm from a newly issued cert must fail both integrity and signature checks
      const strippedCert: EngineeringResultCertificate = { ...cert, signatureAlgorithm: undefined };
      const strippedRes = engine.verifyResultCertificate(strippedCert, {
        currentResult: baseResult,
        currentVerification: baseVerification,
        currentAttestation: attestation,
        currentPolicy: basePolicy,
        trustedPublicKeys: trustedKeys,
      });
      expect(strippedRes.verdict).toBe('INVALID');
      expect(strippedRes.integrityVerified).toBe(false);
      expect(strippedRes.signatureVerified).toBe('UNPROVEN');
    });

    it('treats legacy certificates without bound signatureAlgorithm as UNPROVEN (never implicit HMAC-SHA256)', () => {
      const engine = ResultCertificationEngine.getInstance();
      const cert = issueValidCertificate();

      // Recompute a legacy payload & HMAC signature WITHOUT signatureAlgorithm
      const legacyPayload = {
        resultId: cert.resultId,
        subjectId: cert.subjectId,
        resultType: cert.resultType,
        resultHash: cert.resultHash,
        inputHash: cert.inputHash,
        solverIdentity: cert.solverIdentity,
        solverVersion: cert.solverVersion,
        executionId: cert.executionId,
        verificationId: cert.verificationId,
        evidenceId: cert.evidenceId,
        evidenceHash: cert.evidenceHash,
        attestationId: cert.attestationId,
        attestationHash: cert.attestationHash,
        policyId: cert.policyId,
        policyVersion: cert.policyVersion,
        criteria: cert.criteria,
        verificationStatus: cert.verificationStatus,
        certificateVersion: cert.certificateVersion,
        issuer: cert.issuer,
      };
      const legacyCanonicalStr = AttestationCanonicalizer.canonicalize(legacyPayload);
      const legacyHash = AttestationCanonicalizer.sha256(legacyCanonicalStr);
      const legacySig = AttestationSigner.sign(legacyCanonicalStr, keyPair);

      const legacyCert: EngineeringResultCertificate = {
        ...cert,
        signatureAlgorithm: undefined,
        canonicalPayloadHash: legacyHash,
        signature: legacySig.signature,
      };

      const verifyRes = engine.verifyResultCertificate(legacyCert, {
        currentResult: baseResult,
        currentVerification: baseVerification,
        currentAttestation: attestation,
        currentPolicy: basePolicy,
        trustedPublicKeys: trustedKeys,
      });

      expect(verifyRes.integrityVerified).toBe(true);
      expect(verifyRes.signatureVerified).toBe('UNPROVEN');
      expect(verifyRes.verdict).toBe('UNPROVEN');
      expect(verifyRes.verdict).not.toBe('CERTIFIED');
    });

    it('exportCertificate never reports AUTHENTIC from signature presence and exports true hashes and policyVersion', () => {
      const engine = ResultCertificationEngine.getInstance();
      const cert = issueValidCertificate();
      engine.registerCertificate(cert);

      const exported = engine.exportCertificate(cert.certificateId)!;
      expect(exported.signatureStatus.status).toBe('UNPROVEN');
      expect(exported.signatureStatus.status).not.toBe('AUTHENTIC');
      expect(exported.hashes.evidenceHash).toBe(cert.evidenceHash);
      expect(exported.hashes.evidenceHash).not.toBe(cert.evidenceId);
      expect(exported.hashes.attestationHash).toBe(attestation.canonicalPayloadHash);
      expect(exported.auditReferences.policyVersion).toBe(basePolicy.policyVersion);

      engine.revokeCertificate({ certificateId: cert.certificateId, reason: 'AUDIT_TEST', actor: 'AUDITOR' });
      const exportedRevoked = engine.exportCertificate(cert.certificateId)!;
      expect(exportedRevoked.signatureStatus.status).toBe('REVOKED');
    });
  });
});
