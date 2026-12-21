/**
 * SECP Industrial OS v2 — Canonical Trust Consumption Contract Adversarial Suite
 * Mission: SECP-CANONICAL-TRUST-CONSUMPTION-CONTRACT-ENFORCEMENT-001
 *
 * Covers all 12 mandatory adversarial consumer-contract scenarios:
 *  1. Integrity-valid but trust-unproven evidence
 *  2. Valid signature from an unauthorized producer
 *  3. TEST_ONLY producer attempting production certification
 *  4. Revoked producer attempting certification
 *  5. UNPROVEN evidence entering each certification engine
 *  6. Caller-supplied isProductionAuthoritative / hasValidTrustVerification bypasses (incl. Gate350 undefined bypass)
 *  7. Contradictory trustStatus and certificationStatus
 *  8. Trust metadata substitution after serialization
 *  9. Trust metadata loss between verifier and consumer
 * 10. API / UI attempts to override canonical trust state
 * 11. Cross-module consumer bypasses (spoofed authority, missing signatureAlgorithm, missing attestationRoot)
 * 12. Regression assertions for Gate350, Gate112, and Gate070
 */

import * as crypto from 'crypto';
import { describe, it, expect } from 'vitest';
import {
  TrustedProducerAuthority,
  UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY,
  computePublicKeyFingerprintSha256,
  signEvidenceWithPrivateKey
} from '../TrustedProducerAuthority';
import {
  validateCanonicalAuthorityPort,
  registerCanonicalAuthorityBrand
} from '../CanonicalAuthorityBrand';
import {
  detectCallerTrustOverrideAttempt,
  detectTrustMetadataContradiction,
  evaluateCanonicalTrustConsumption
} from '../CanonicalTrustConsumptionContract';
import { EngineeringEvidenceFactory } from '../../evidence/EngineeringEvidence';
import { EvidenceVerificationEngine } from '../../evidence/EvidenceVerificationEngine';
import { EngineeringIdentityFactory } from '../../identity/EngineeringIdentityFactory';
import { EngineeringObjectType } from '../../identity/CanonicalEngineeringIdentity';
import { HardAcceptanceGate350, Gate350CheckBinding, Gate350RegistryItem } from '../../certification/HardAcceptanceGate350';
import { HardAcceptanceGate112 } from '../../manufacturing/evidence/HardAcceptanceGate112';
import { HardAcceptanceGate070 } from '../../validation/HardAcceptanceGate070';
import { CertificationMaturityLevel, ProductionCertificationVerdict } from '../../certification/SECPProductionCertificationTypes';
import { SimulationCertificateEngine } from '../../certification/SimulationCertificateEngine';
import { EngineeringTruthCertificateEngine } from '../../certification/truth/EngineeringTruthCertificateEngine';
import { EngineeringTruthCertificateVerifier } from '../../certification/truth/EngineeringTruthCertificateVerifier';
import { CertificationScope, TruthVerdict } from '../../certification/truth/types';
import { DesignCertificateEngine } from '../../certification/DesignCertificateEngine';
import { ResultCertificationEngine } from '../../certification/ResultCertificationEngine';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { EvidenceVerifier } from '../../industrial-os/evidence-bus/EvidenceVerifier';
import { EvidenceEnvelopeFactory } from '../../industrial-os/evidence-bus/EvidenceEnvelopeFactory';
import { CompetitiveCapabilityMatrixEngine } from '../../certification/truth/CompetitiveCapabilityMatrix';

function generateEd25519Pair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const fingerprintSha256 = computePublicKeyFingerprintSha256(publicKeyPem);
  return { publicKeyPem, privateKeyPem, fingerprintSha256 };
}

function makeSignedEvidence(params: {
  id: string;
  producerId: string;
  evidenceType?: 'DESIGN' | 'SIMULATION' | 'GEOMETRY';
  keyId: string;
  privateKeyPem: string;
}) {
  const identity = EngineeringIdentityFactory.createIdentity(
    {
      objectType: EngineeringObjectType.GEOMETRY,
      projectId: 'PRJ-CONTRACT-01',
      revisionId: 'rev-01',
      createdBy: 'test-runner',
      seed: params.id
    },
    {}
  );
  const base: any = {
    evidenceId: params.id,
    evidenceType: params.evidenceType ?? 'DESIGN',
    subject: { identityId: identity.identityId, identityType: identity.objectType },
    artifact: { artifactId: identity.identityId, artifactType: identity.objectType, canonicalHash: 'a'.repeat(64) },
    provenance: { producer: { type: 'ENGINE', id: params.producerId } },
    canonicalization: { serializer: 'PATCH-009', version: '1.0.0', canonicalHash: '' },
    integrity: { hashAlgorithm: 'SHA-256', canonicalHash: '', integrityStatus: 'INTACT' },
    verification: { verdict: 'PASS', checks: [{ checkId: 'C1', name: 'Check', status: 'PASS' }] },
    claims: [{ claimId: 'CL1', statement: 'Claim', claimType: 'IDENTITY', supportedBy: ['C1'] }],
    createdAt: '2026-10-01T00:00:00.000Z'
  };
  const h = EngineeringEvidenceFactory.computeEvidenceHash(base);
  base.canonicalization.canonicalHash = h;
  base.integrity.canonicalHash = h;
  const unsigned = EngineeringEvidenceFactory.createEvidence(base);
  const signature = signEvidenceWithPrivateKey(unsigned, {
    privateKeyPem: params.privateKeyPem,
    algorithm: 'ED25519',
    publicKeyId: params.keyId,
    signedAt: '2026-10-01T00:01:00.000Z',
    producerId: params.producerId
  });
  return EngineeringEvidenceFactory.createEvidence({ ...unsigned, signature });
}

function makeSimulationFixture(engine: SimulationCertificateEngine, suffix: string) {
  const input = engine.buildSimulationInputManifest({
    simulationId: `SIM-CONTRACT-${suffix}`,
    simulationType: 'CFD',
    projectId: 'PRJ-CONTRACT',
    engineeringObjectId: `OBJ-${suffix}`,
    objectRevision: 'REV-1',
    modelHash: 'a'.repeat(64),
    geometryHash: 'b'.repeat(64),
    meshHash: 'c'.repeat(64),
    materialHash: 'd'.repeat(64),
    boundaryConditionHash: 'e'.repeat(64),
    initialConditionHash: 'f'.repeat(64),
    solverConfigurationHash: '1'.repeat(64)
  });
  const execution = engine.buildSimulationExecutionManifest({
    executionId: `EXEC-CONTRACT-${suffix}`,
    simulationId: input.simulationId,
    solverIdentity: 'CFD-SOLVER-CONTRACT',
    solverVersion: '1.0.0',
    terminationReason: 'CONVERGED'
  });
  const result = engine.buildSimulationResultManifest({
    resultId: `RES-CONTRACT-${suffix}`,
    executionId: execution.executionId,
    resultHash: `HASH-CONTRACT-${suffix}`,
    convergenceMetrics: { isConverged: true, residualTolerance: 1e-5, finalResiduals: { continuity: 1e-6 } },
    conservationMetrics: { isConserved: true, massError: 0 },
    solverTerminationState: 'CONVERGED'
  });
  const matrix = engine.buildSimulationVerificationMatrix({
    verificationId: `MAT-CONTRACT-${suffix}`,
    resultId: result.resultId,
    claims: [{ claimId: 'CONVERGENCE', claimType: 'CONVERGENCE', description: 'ok', passed: true }]
  });
  const policy = {
    policyId: `POL-CONTRACT-${suffix}`,
    policyVersion: '1.0',
    requiredClaims: ['CONVERGENCE'],
    requireConvergence: true,
    requireConservation: true
  };
  return { input, execution, result, matrix, policy };
}

describe('SECP-CANONICAL-TRUST-CONSUMPTION-CONTRACT-ENFORCEMENT-001', () => {
  it('1. Integrity-valid but trust-unproven evidence cannot become PASS or production-authoritative', () => {
    const decision = evaluateCanonicalTrustConsumption({
      integrityStatus: 'INTACT',
      signatureStatus: 'UNAVAILABLE',
      producerAuthorizationStatus: 'UNPROVEN',
      trustAuthorityStatus: 'UNAVAILABLE',
      engineeringValidationStatus: 'VALIDATED',
      integrityOnly: true,
      requireProductionAuthority: true
    });
    expect(decision.trustStatus).toBe('UNPROVEN');
    expect(decision.isProductionAuthoritative).toBe(false);
    expect(decision.eligibleForProductionCertification).toBe(false);
    expect(decision.certificationEligibility).toBe('BLOCKED_UNPROVISIONED');

    // Envelope with valid SHA-256 hash but no canonical producer authority
    const env = EvidenceEnvelopeFactory.createEnvelope(
      {
        evidenceType: 'GEOMETRY_EVIDENCE',
        sourceCapability: 'capability:cad.geometry.engine',
        sourceOperation: 'build',
        correlationId: 'CORR-01',
        payload: { geometryHash: 'a'.repeat(64) }
      },
      1,
      1
    );
    const envCheck = EvidenceVerifier.verify(env, {
      trustAuthority: UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY,
      requireTrustedProducer: true,
      requireProductionAuthority: true
    });
    expect(envCheck.integrityValid).toBe(true);
    expect(envCheck.valid).toBe(false);
    expect(envCheck.trustVerified).toBe(false);
    expect(envCheck.isProductionAuthoritative).toBe(false);
    expect(envCheck.trustStatus).toBe('UNPROVEN');
  });

  it('2. Valid asymmetric signature from an unauthorized producer fails closed', () => {
    const kp = generateEd25519Pair();
    const authority = TrustedProducerAuthority.createEphemeralTestAuthority();
    authority.registerProducer({
      producerId: 'AUTHORIZED-DESIGN-ONLY',
      producerType: 'ENGINE',
      allowedScopes: ['DESIGN'],
      status: 'ACTIVE',
      keys: [
        {
          keyId: 'K-AUTH-1',
          publicKeyPem: kp.publicKeyPem,
          fingerprintSha256: kp.fingerprintSha256,
          allowedAlgorithms: ['ED25519'],
          validFrom: '2026-01-01T00:00:00.000Z',
          validUntil: '2028-01-01T00:00:00.000Z',
          status: 'ACTIVE'
        }
      ]
    });

    const outOfScopeEvidence = makeSignedEvidence({
      id: 'EV-SCOPE-DENIED',
      producerId: 'AUTHORIZED-DESIGN-ONLY',
      evidenceType: 'SIMULATION',
      keyId: 'K-AUTH-1',
      privateKeyPem: kp.privateKeyPem
    });

    const res = EvidenceVerificationEngine.verifyEvidence(outOfScopeEvidence, {
      trustAuthority: authority,
      evaluationTimeMs: Date.parse('2026-10-02T00:00:00.000Z')
    });
    expect(res.valid).toBe(false);
    expect(res.verdict).toBe('FAIL');
    expect(res.checks.signature.status).toBe('PASS');
    expect(res.checks.origin.status).toBe('FAIL');
    expect(res.isProductionAuthoritative).toBe(false);
  });

  it('3. TEST_ONLY producer authority is strictly blocked from production certification', () => {
    const kp = generateEd25519Pair();
    const testAuth = TrustedProducerAuthority.createEphemeralTestAuthority();
    testAuth.registerProducer({
      producerId: 'TEST-PRODUCER-1',
      producerType: 'ENGINE',
      allowedScopes: ['DESIGN'],
      status: 'ACTIVE',
      keys: [
        {
          keyId: 'K-TEST-1',
          publicKeyPem: kp.publicKeyPem,
          fingerprintSha256: kp.fingerprintSha256,
          allowedAlgorithms: ['ED25519'],
          validFrom: '2026-01-01T00:00:00.000Z',
          validUntil: '2028-01-01T00:00:00.000Z',
          status: 'ACTIVE'
        }
      ]
    });
    const ev = makeSignedEvidence({
      id: 'EV-TEST-ONLY-PROD-ATTEMPT',
      producerId: 'TEST-PRODUCER-1',
      keyId: 'K-TEST-1',
      privateKeyPem: kp.privateKeyPem
    });
    const strictRes = EvidenceVerificationEngine.verifyProductionEvidence(ev, {
      trustAuthority: testAuth,
      evaluationTimeMs: Date.parse('2026-10-02T00:00:00.000Z')
    });
    expect(strictRes.valid).toBe(false);
    expect(strictRes.verdict).toBe('FAIL');
    expect(strictRes.isProductionAuthoritative).toBe(false);
    expect(strictRes.trustBackendStatus).toBe('TEST_ONLY');

    // SimulationCertificateEngine blocks TEST_ONLY in strict production mode
    const simEngine = SimulationCertificateEngine.getInstance();
    simEngine.resetRegistry();
    const f = makeSimulationFixture(simEngine, 'TEST-ONLY');
    const simKey = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'KEY-SIM-TEST-ONLY');
    const simIssue = simEngine.createSimulationCertificate({
      ...f,
      keyPair: simKey,
      trustAuthority: testAuth,
      requireProductionAuthority: true
    });
    expect(simIssue.success).toBe(false);
    expect(simIssue.certificate?.isProductionAuthoritative).toBe(false);
    expect(simIssue.certificate?.trustAuthorityStatus).toBe('TEST_ONLY');
    expect(simIssue.certificate?.trustStatus).toBe('FAIL');

    // EngineeringTruthCertificateEngine blocks TEST_ONLY in strict production mode
    const truthCert = EngineeringTruthCertificateEngine.issue({
      engineeringObjectId: 'OBJ-TEST-ONLY',
      engineeringObjectType: 'PART',
      projectId: 'PRJ-CONTRACT',
      revisionId: 'REV-1',
      artifactHash: 'a'.repeat(64),
      evidenceRecords: [{ evidenceType: 'CAD', verificationStatus: 'VERIFIED' }],
      verificationSummaries: [{ status: 'VERIFIED' }],
      scope: [CertificationScope.GEOMETRY],
      issuer: 'TEST',
      keyPair: simKey,
      trustAuthority: testAuth,
      requireProductionAuthority: true
    });
    expect(truthCert.verdict).toBe(TruthVerdict.FAIL);
    expect(truthCert.isProductionAuthoritative).toBe(false);
    expect(truthCert.trustAuthorityStatus).toBe('TEST_ONLY');
  });

  it('4. Revoked producer cannot authorize evidence or certification', () => {
    const kp = generateEd25519Pair();
    const testAuth = TrustedProducerAuthority.createEphemeralTestAuthority();
    testAuth.registerProducer({
      producerId: 'REVOKED-PRODUCER',
      producerType: 'ENGINE',
      allowedScopes: ['DESIGN'],
      status: 'ACTIVE',
      keys: [
        {
          keyId: 'K-REV-1',
          publicKeyPem: kp.publicKeyPem,
          fingerprintSha256: kp.fingerprintSha256,
          allowedAlgorithms: ['ED25519'],
          validFrom: '2026-01-01T00:00:00.000Z',
          validUntil: '2028-01-01T00:00:00.000Z',
          status: 'ACTIVE'
        }
      ]
    });
    const ev = makeSignedEvidence({
      id: 'EV-REVOKED-PROD',
      producerId: 'REVOKED-PRODUCER',
      keyId: 'K-REV-1',
      privateKeyPem: kp.privateKeyPem
    });
    testAuth.revokeProducer('REVOKED-PRODUCER', 'Compromised credentials');

    const res = EvidenceVerificationEngine.verifyEvidence(ev, {
      trustAuthority: testAuth,
      evaluationTimeMs: Date.parse('2026-10-02T00:00:00.000Z')
    });
    expect(res.valid).toBe(false);
    expect(res.verdict).toBe('FAIL');
    expect(res.checks.origin.status).toBe('FAIL');
    expect(res.checks.signature.status).toBe('FAIL');
  });

  it('5. UNPROVEN evidence entering certification engines fails closed', () => {
    // SimulationCertificateEngine rejects claim carrying status: UNPROVEN even when passed: true
    const simEngine = SimulationCertificateEngine.getInstance();
    simEngine.resetRegistry();
    const f = makeSimulationFixture(simEngine, 'UNPROVEN');
    const simKey = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'KEY-SIM-UNPROVEN');
    const contradictoryMatrix = {
      ...f.matrix,
      claims: [{ claimId: 'CONVERGENCE', claimType: 'CONVERGENCE', description: 'ok', passed: true, status: 'UNPROVEN' } as any]
    };
    const simRes = simEngine.createSimulationCertificate({
      ...f,
      matrix: contradictoryMatrix,
      keyPair: simKey
    });
    expect(simRes.success).toBe(false);
    expect(simRes.certificate?.certificationStatus).not.toBe('CERTIFIED');
    expect(simRes.errors.some(e => e.includes('CONTRADICTORY_CLAIM_STATUS'))).toBe(true);

    // EngineeringTruthCertificateEngine defaults omitted leaf status to UNPROVEN (never VERIFIED)
    const truthMissingStatus = EngineeringTruthCertificateEngine.issue({
      engineeringObjectId: 'OBJ-NO-STATUS',
      engineeringObjectType: 'PART',
      projectId: 'PRJ-CONTRACT',
      revisionId: 'REV-1',
      artifactHash: 'b'.repeat(64),
      evidenceRecords: [{ evidenceType: 'CAD' }], // status omitted
      verificationSummaries: [{ status: 'VERIFIED' }],
      scope: [CertificationScope.GEOMETRY],
      issuer: 'SECP',
      keyPair: simKey
    });
    expect(truthMissingStatus.verdict).toBe(TruthVerdict.UNPROVEN);
    expect(truthMissingStatus.determinism).toBe(false);
    expect(truthMissingStatus.provenanceIntegrity).toBe(false);
    expect(truthMissingStatus.isProductionAuthoritative).toBe(false);

    // DesignCertificateEngine rejects UNPROVEN claims
    const dsnEngine = DesignCertificateEngine.getInstance();
    dsnEngine.resetRegistry();
    const dsnRes = dsnEngine.createCertificate({
      design: {
        designId: 'DSN-UNP',
        designRevision: 'REV-1',
        geometryHash: 'a'.repeat(64),
        materialReferences: [],
        assemblyReferences: [],
        constraintReferences: [],
        simulationReferences: [],
        manufacturingReferences: [],
        provenanceRoot: 'p'
      },
      engineeringIdentity: { identityId: 'DSN-UNP', revisionId: 'REV-1' } as any,
      verificationResults: [{ claim: 'G', evidence: 'E1', verificationMethod: 'M', result: 'R', status: 'UNPROVEN' }],
      policy: {
        policyId: 'P1',
        policyVersion: '1.0',
        requiredClaims: ['G'],
        requireCanonicalHash: true,
        requireProvenanceRoot: true,
        requireNoConflictingEvidence: true,
        requireAttestations: false
      },
      issuer: 'SECP',
      evidenceReferences: ['E1'],
      targetStatus: 'CERTIFIED'
    });
    expect(dsnRes.status).not.toBe('CERTIFIED');

    // ResultCertificationEngine rejects UNPROVEN evidence payload
    const resEngine = ResultCertificationEngine.getInstance();
    resEngine.resetRegistry();
    const resCreate = resEngine.createCertificate({
      result: {
        resultId: 'RES-UNP-1',
        subjectId: 'SUB-1',
        resultType: 'FEA_RESULT' as any,
        valuePayload: {},
        executionId: 'EX-1',
        solverIdentity: 'S',
        solverVersion: '1',
        inputHash: '1'.repeat(64)
      },
      verificationEvidence: {
        verificationId: 'V1',
        resultId: 'RES-UNP-1',
        isVerified: true,
        verificationChecks: ['CHK'],
        evidenceId: 'EV-1',
        evidencePayload: { status: 'UNPROVEN' },
        evidenceHash: '2'.repeat(64),
        verifiedAt: new Date().toISOString()
      },
      certificationPolicy: {
        policyId: 'POL-R1',
        policyVersion: '1.0',
        requiredEvidence: ['EV-1'],
        requiredVerifications: ['CHK'],
        requiredAttestation: false
      },
      engineeringIdentity: 'ENG-1',
      keyPair: simKey
    });
    expect(resCreate.status).toBe('UNPROVEN');
  });

  it('6. Gate350 rejects caller-supplied isProductionAuthoritative=true, omitted metadata, and empty AUTHENTIC signature', async () => {
    const gate = HardAcceptanceGate350.getInstance();
    const singleRegistry: Gate350RegistryItem[] = [
      { id: 'CHECK_BYPASS_01', name: 'Bypass Test', category: 'SECURITY', severity: 'CRITICAL', description: 'Bypass' }
    ];
    const binding: Gate350CheckBinding = {
      checkId: 'CHECK_BYPASS_01',
      verifierId: 'VERIFIER-1',
      verifierVersion: '1.0.0',
      authoritySource: 'test',
      isProductionAuthoritative: true,
      execute: () => ({
        checkId: 'CHECK_BYPASS_01',
        verifierId: 'VERIFIER-1',
        verifierVersion: '1.0.0',
        canonicalRevision: 'REV-1',
        artifactHash: 'a'.repeat(64),
        status: 'PASS',
        executedAtMs: 1_700_000_000_000,
        evidenceDigest: 'b'.repeat(64),
        provenance: 'test',
        details: 'ok'
      })
    };

    // Previously vulnerable: omitted trustBackendStatus + isProductionAuthoritative with hasValidTrustVerification: true
    const omittedBypass = await gate.executeWithBindings({
      registryOverride: singleRegistry,
      bindings: [binding],
      context: {
        canonicalRevision: 'REV-1',
        artifactHash: 'a'.repeat(64),
        evaluatedAtMs: 1_700_000_000_000,
        maxEvidenceAgeMs: 60_000,
        authorizedVerifierIds: new Set(['VERIFIER-1']),
        hasValidTrustVerification: true,
        openCriticalRisksCount: 0
      }
    });
    expect(omittedBypass.passed).toBe(false);
    expect(omittedBypass.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
    expect(omittedBypass.maturityTier).toBe(CertificationMaturityLevel.LEVEL_0);
    expect(omittedBypass.manifest.signatureStatus).not.toBe('AUTHENTIC');
    expect(omittedBypass.isProductionAuthoritative).toBe(false);

    // Caller self-declares PROVISIONED + isProductionAuthoritative: true + signature without branded authority
    const declaredBypass = await gate.executeWithBindings({
      registryOverride: singleRegistry,
      bindings: [binding],
      context: {
        canonicalRevision: 'REV-1',
        artifactHash: 'a'.repeat(64),
        evaluatedAtMs: 1_700_000_000_000,
        maxEvidenceAgeMs: 60_000,
        authorizedVerifierIds: new Set(['VERIFIER-1']),
        hasValidTrustVerification: true,
        trustBackendStatus: 'PROVISIONED',
        isProductionAuthoritative: true,
        cryptographicSignature: 'fake-sig',
        openCriticalRisksCount: 0
      }
    });
    expect(declaredBypass.passed).toBe(false);
    expect(declaredBypass.trustStatus).toBe('INVALID');
    expect(declaredBypass.isProductionAuthoritative).toBe(false);
    expect(declaredBypass.manifest.signatureStatus).toBe('INVALID');
  });

  it('7. Contradictory trustStatus and certificationStatus pairs are rejected as INVALID', () => {
    const contra = evaluateCanonicalTrustConsumption({
      integrityStatus: 'INTACT',
      signatureStatus: 'AUTHENTIC',
      hasSignatureBytes: false,
      producerAuthorizationStatus: 'AUTHORIZED',
      trustAuthorityStatus: 'UNAVAILABLE',
      isProductionAuthoritative: true,
      trustStatus: 'FAIL',
      certificationStatus: 'CERTIFIED',
      requireProductionAuthority: true
    });
    expect(contra.trustStatus).toBe('INVALID');
    expect(contra.certificationEligibility).toBe('INVALID_CONTRADICTION');
    expect(contra.eligibleForProductionCertification).toBe(false);
    expect(contra.contradictions.length).toBeGreaterThanOrEqual(3);
  });

  it('8. Trust metadata substitution after JSON deserialization is caught and rejected', () => {
    const simEngine = SimulationCertificateEngine.getInstance();
    simEngine.resetRegistry();
    const f = makeSimulationFixture(simEngine, 'SUBST');
    const simKey = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'KEY-SIM-SUBST');
    const issued = simEngine.createSimulationCertificate({ ...f, keyPair: simKey }).certificate!;
    const substituted = JSON.parse(JSON.stringify(issued));
    substituted.isProductionAuthoritative = true;
    substituted.trustStatus = 'PASS';
    substituted.trustAuthorityStatus = 'PROVISIONED';

    const verifySubst = simEngine.verifySimulationCertificate(substituted, {
      currentInput: f.input,
      currentExecution: f.execution,
      currentResult: f.result,
      currentMatrix: f.matrix,
      currentPolicy: f.policy,
      trustedPublicKeys: { [simKey.keyId]: simKey.publicKey }
    });
    expect(verifySubst.verdict).toBe('INVALID');
    expect(verifySubst.trustStatus).toBe('INVALID');
    expect(verifySubst.isProductionAuthoritative).toBe(false);

    // Truth verifier also detects metadata substitution
    const truthCert = EngineeringTruthCertificateEngine.issue({
      engineeringObjectId: 'OBJ-SUBST',
      engineeringObjectType: 'PART',
      projectId: 'PRJ-CONTRACT',
      revisionId: 'REV-1',
      artifactHash: 'c'.repeat(64),
      evidenceRecords: [{ evidenceType: 'CAD', verificationStatus: 'VERIFIED' }],
      verificationSummaries: [{ status: 'VERIFIED' }],
      scope: [CertificationScope.GEOMETRY],
      issuer: 'SECP',
      keyPair: simKey
    });
    const truthSub = JSON.parse(JSON.stringify(truthCert));
    truthSub.isProductionAuthoritative = true;
    truthSub.trustAuthorityStatus = 'PROVISIONED';
    const truthVerify = EngineeringTruthCertificateVerifier.verify(truthSub, undefined, {
      trustedPublicKeys: { [simKey.keyId]: simKey.publicKey }
    });
    expect(truthVerify.overallVerdict).toBe(TruthVerdict.INVALID);
    expect(truthVerify.trustStatus).toBe('INVALID');
    expect(truthVerify.isProductionAuthoritative).toBe(false);
  });

  it('9. Trust metadata loss between verifier and consumer fails closed', () => {
    const decision = evaluateCanonicalTrustConsumption({
      requireProductionAuthority: true
    });
    expect(decision.trustStatus).toBe('UNPROVEN');
    expect(decision.trustAuthorityStatus).toBe('UNAVAILABLE');
    expect(decision.isProductionAuthoritative).toBe(false);
    expect(decision.eligibleForProductionCertification).toBe(false);

    const contradictions = detectTrustMetadataContradiction({
      verdict: 'CERTIFIED',
      signatureStatus: 'AUTHENTIC',
      cryptographicSignature: ''
    });
    expect(contradictions.some(c => c.includes('AUTHENTIC_WITHOUT_SIGNATURE_BYTES'))).toBe(true);
  });

  it('10. API / UI attempts to override canonical trust state are rejected', () => {
    const violations = detectCallerTrustOverrideAttempt({
      isProductionAuthoritative: true,
      trustStatus: 'PASS',
      trustAuthorityStatus: 'PROVISIONED',
      forceCertified: true
    });
    expect(violations.length).toBe(4);
    expect(violations.every(v => v.includes('CALLER_TRUST_OVERRIDE_REJECTED'))).toBe(true);

    expect(() =>
      CompetitiveCapabilityMatrixEngine.registerOverride(
        'API_OVERRIDE',
        'SECP',
        'Cryptographic Attestation',
        'PROVEN',
        'Attempted manual override'
      )
    ).toThrow(/SECURITY_CONTAINMENT_VIOLATION/);
  });

  it('11. Cross-module consumer bypasses (spoofed brand, stripped algorithm, missing attestationRoot) are blocked', () => {
    // Cannot register PROVISIONED production authority in browser-safe brand registry
    expect(() =>
      registerCanonicalAuthorityBrand({}, {
        authorityId: 'FAKE-PROD',
        environment: 'PRODUCTION',
        backendStatus: 'PROVISIONED',
        externalRootAnchorVerified: true
      })
    ).toThrow(/Security violation/);

    const spoofedAuthority = {
      authorityId: 'FAKE-PROD',
      environment: 'PRODUCTION',
      backendStatus: 'PROVISIONED',
      isProductionAuthoritative: true,
      getStatus: () => ({
        authorityId: 'FAKE-PROD',
        environment: 'PRODUCTION',
        backendStatus: 'PROVISIONED',
        isProductionAuthoritative: true
      })
    };
    expect(validateCanonicalAuthorityPort(spoofedAuthority).valid).toBe(false);

    // SimulationCertificateEngine rejects stripped signatureAlgorithm (no HMAC-SHA256 fallback)
    const simEngine = SimulationCertificateEngine.getInstance();
    simEngine.resetRegistry();
    const f = makeSimulationFixture(simEngine, 'STRIP-ALG');
    const hmacKey = AttestationSigner.generateTestKeyPair('HMAC-SHA256', 'KEY-SIM-HMAC-STRIP');
    const cert = simEngine.createSimulationCertificate({ ...f, keyPair: hmacKey }).certificate!;
    const strippedAlgCert = { ...cert, signatureAlgorithm: undefined };
    const stripRes = simEngine.verifySimulationCertificate(strippedAlgCert, {
      currentInput: f.input,
      currentExecution: f.execution,
      currentResult: f.result,
      currentMatrix: f.matrix,
      currentPolicy: f.policy,
      trustedPublicKeys: { [hmacKey.keyId]: hmacKey.publicKey }
    });
    expect(stripRes.verdict).toBe('INVALID');
    expect(stripRes.signatureVerified).toBe(false);

    // EngineeringTruthCertificateVerifier rejects missing attestationRoot
    const truthKey = AttestationSigner.generateTestKeyPair('ECDSA-P256-SHA256', 'KEY-TRUTH-ATT');
    const truthCert = EngineeringTruthCertificateEngine.issue({
      engineeringObjectId: 'OBJ-NO-ATT',
      engineeringObjectType: 'PART',
      projectId: 'PRJ-CONTRACT',
      revisionId: 'REV-1',
      artifactHash: 'd'.repeat(64),
      evidenceRecords: [{ evidenceType: 'CAD', verificationStatus: 'VERIFIED' }],
      verificationSummaries: [{ status: 'VERIFIED' }],
      scope: [CertificationScope.GEOMETRY],
      issuer: 'SECP',
      keyPair: truthKey
    });
    const noAttCert = { ...truthCert, attestationRoot: '' };
    const noAttVerify = EngineeringTruthCertificateVerifier.verify(noAttCert, undefined, {
      trustedPublicKeys: { [truthKey.keyId]: truthKey.publicKey }
    });
    expect(noAttVerify.provenanceVerified).toBe(false);
    expect(noAttVerify.overallVerdict).not.toBe(TruthVerdict.PASS);
  });

  it('12. Regression assertions: Gate350, Gate112, and Gate070 fail closed without production trust anchor', async () => {
    const g350 = HardAcceptanceGate350.getInstance().executeCertificationGate();
    expect(g350.passed).toBe(false);
    expect(g350.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
    expect(g350.maturityTier).toBe(CertificationMaturityLevel.LEVEL_0);
    expect(g350.trustStatus).toBe('UNPROVEN');
    expect(g350.trustAuthorityStatus).toBe('UNAVAILABLE');
    expect(g350.isProductionAuthoritative).toBe(false);

    const g112 = new HardAcceptanceGate112().executeGate();
    expect(g112.passed).toBe(false);
    expect(g112.trustStatus).toBe('UNPROVEN');
    expect(g112.isProductionAuthoritative).toBe(false);

    const g070 = await HardAcceptanceGate070.executeGate();
    expect(g070.isProductionAuthoritative).toBe(false);
    expect(g070.trustAuthorityStatus).toBe('UNAVAILABLE');
  });
});
