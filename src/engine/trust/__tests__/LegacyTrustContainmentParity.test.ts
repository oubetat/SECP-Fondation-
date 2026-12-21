/**
 * SECP Industrial OS — Legacy Trust Paths Containment & Canonical Parity Adversarial Suite
 * Mission: SECP-LEGACY-TRUST-PATHS-CONTAINMENT-AND-CANONICAL-PARITY-001
 *
 * Covers all 10 mandatory adversarial scenarios across:
 * 1. Manufacturing Evidence (`EvidenceSignatureVerifier`, `HardAcceptanceGate112`, `ManufacturingEvidenceVerifier`)
 * 2. Enterprise Trust (`ArtifactIntegrityEngine`, `EnterpriseTrustDecisionEngine`, `ImmutableProvenancePackageEngine`, `HardAcceptanceGate070`, `EvidenceVerificationEngine`)
 * 3. Engineering Evidence Ledger (`EngineeringEvidenceLedger`, `EngineeringEvidenceLedgerVerifier`, `EvidenceQueryService`)
 * 4. PLM Persistent Evidence Chain (`IndependentPersistentEvidenceVerifier`)
 * 5. Certification Engines & Legacy Gates/UI (`DesignCertificateEngine`, `DesignCertificateVerifier`, `ResultCertificationEngine`, `ManufacturingCertificateEngine`, `EngineeringCertificationEngine`, `HardAcceptanceGate186`, `CertificationEngine`, `CertificationFramework`, `CompetitiveCapabilityMatrix`)
 */

import { describe, it, expect } from 'vitest';
import {
  TrustedProducerAuthority,
  UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY
} from '../TrustedProducerAuthority';

// Domain 1: Manufacturing Evidence
import { EvidenceSignatureVerifier } from '../../manufacturing/evidence/EvidenceSignatureVerifier';
import { ManufacturingEvidenceEngine } from '../../manufacturing/evidence/ManufacturingEvidenceEngine';
import { ManufacturingEvidenceVerifier } from '../../manufacturing/evidence/ManufacturingEvidenceVerifier';
import { HardAcceptanceGate112 } from '../../manufacturing/evidence/HardAcceptanceGate112';
import {
  EvidenceType,
  EvidenceSourceType,
  EventType,
  SignatureStatus,
  ManufacturingEvidenceStatus
} from '../../manufacturing/evidence/types';

// Domain 2: Enterprise Trust & Gate 070
import { ArtifactIntegrityEngine } from '../../enterprise-trust/ArtifactIntegrityEngine';
import { EvidenceVerificationEngine } from '../../enterprise-trust/EvidenceVerificationEngine';
import { EnterpriseTrustDecisionEngine } from '../../enterprise-trust/EnterpriseTrustDecisionEngine';
import { ImmutableProvenancePackageEngine } from '../../enterprise-trust/ImmutableProvenancePackageEngine';
import { HardAcceptanceGate070 } from '../../validation/HardAcceptanceGate070';

// Domain 3: Evidence Ledger
import { EngineeringEvidenceLedger } from '../../evidence/ledger/EngineeringEvidenceLedger';
import { EngineeringEvidenceLedgerVerifier } from '../../evidence/ledger/EngineeringEvidenceLedgerVerifier';

// Domain 4: PLM Persistent Evidence
import {
  IndependentPersistentEvidenceVerifier,
  PersistentEvidenceChain
} from '../../plm_evidence/IndependentPersistentEvidenceVerifier';
import {
  initializeAuthorityHandshake,
  computeHMACSealToken,
  revokeAuthorityState
} from '../../simulation/SimulationAuthorityInternal';
import { issueSealingCapability } from '../../simulation/SimulationSealingAuthorization';

// Domain 5: Certification & Legacy Gates
import {
  DesignCertificateEngine,
  DesignCertificateVerifier
} from '../../certification/DesignCertificateEngine';
import { ResultCertificationEngine } from '../../certification/ResultCertificationEngine';
import { ManufacturingCertificateEngine } from '../../certification/ManufacturingCertificateEngine';
import { EngineeringCertificationEngine } from '../../certification/EngineeringCertificationEngine';
import { HardAcceptanceGate186 } from '../../certification/HardAcceptanceGate186';
import { CertificationLevel } from '../../certification/CertificationTypes';
import { CertificationEngine } from '../../certificationEngine';
import {
  EngineeringTruthCertificationGate,
  EvaluationContext
} from '../../certification/truth/CertificationFramework';
import {
  CompetitiveCapabilityMatrixEngine,
  CompetitiveCapabilityMatrixGate
} from '../../certification/truth/CompetitiveCapabilityMatrix';
import { AttestationSigner } from '../../attestation/AttestationSigner';

describe('SECP-LEGACY-TRUST-PATHS-CONTAINMENT-AND-CANONICAL-PARITY-001', () => {
  // Scenario 1: Legacy pseudo-signatures (SHA-256 unkeyed/SIG_ECC/SIG-DET) cannot produce TRUSTED/PASS production trust
  it('1. Legacy pseudo-signatures cannot yield VALID/PASS or production trust', () => {
    const mfgEngine = new ManufacturingEvidenceEngine();
    const sigVerifier = new EvidenceSignatureVerifier();
    const record = mfgEngine.captureEvidence({
      evidenceId: 'EV-PSEUDO-01',
      evidenceType: EvidenceType.DESIGN_EVIDENCE,
      sourceIdentity: {
        sourceType: EvidenceSourceType.CAD,
        sourceId: 'CAD-01',
        sourceRevision: '1.0',
        sourceFingerprint: 'FP-01'
      },
      eventIdentity: {
        eventId: 'EVT-01',
        eventType: EventType.JOB_CREATED,
        eventSequence: 1,
        eventTimestamp: 1700000000000,
        sourceTimestamp: 1700000000000,
        recordedTimestamp: 1700000000000
      },
      sourceArtifactId: 'ART-01',
      sourceRevision: '1.0',
      producerId: 'CAD_PRODUCER',
      producerType: EvidenceSourceType.CAD,
      payload: { geometryHash: 'g1' },
      signingKeyRef: 'KEY_CAD_RELEASE_01'
    });

    const sigRes = sigVerifier.verifySignature(record);
    expect(sigRes.status).not.toBe(SignatureStatus.VALID);
    expect(sigRes.trustStatus).toBe('UNPROVEN');
    expect(sigRes.isProductionAuthoritative).toBe(false);

    // Legacy CertificationFramework SIG_ECC fails production authority requirement
    const ctx: EvaluationContext = {
      subjectId: 'SUBJ-01',
      capabilityVersion: '1.0.0',
      implementationEvidence: true,
      requiredTests: [{ id: 'T1', name: 'Unit', passed: true, isMandatory: true }],
      benchmarks: [{ id: 'B1', name: 'Bench', passed: true, isSimulationOnly: false }],
      adversarialTests: [{ id: 'A1', name: 'Adv', passed: true }],
      independentVerification: true,
      tamperDetected: false,
      isSimulationOnly: false,
      dependencies: []
    };
    const frameworkCert = EngineeringTruthCertificationGate.evaluateCapability('CAD', ctx);
    expect(frameworkCert.isProductionAuthoritative).toBe(false);
    expect(frameworkCert.trustStatus).toBe('UNPROVEN');
    const frameworkStrictVerify = EngineeringTruthCertificationGate.verifyCertificate(frameworkCert, {
      requireProductionAuthority: true
    });
    expect(frameworkStrictVerify.isValid).toBe(false);
    expect(frameworkStrictVerify.verdict).toBe('UNPROVEN');
    expect(frameworkStrictVerify.isProductionAuthoritative).toBe(false);
  });

  // Scenario 2: Missing signatures / unauthenticated evidence fail closed
  it('2. Missing signatures and unauthenticated evidence fail closed across legacy paths', () => {
    const mfgEngine = new ManufacturingEvidenceEngine();
    const sigVerifier = new EvidenceSignatureVerifier();
    const record = mfgEngine.captureEvidence({
      evidenceId: 'EV-NOSIG-01',
      evidenceType: EvidenceType.DESIGN_EVIDENCE,
      sourceIdentity: {
        sourceType: EvidenceSourceType.CAD,
        sourceId: 'CAD-01',
        sourceRevision: '1.0',
        sourceFingerprint: 'FP-01'
      },
      eventIdentity: {
        eventId: 'EVT-02',
        eventType: EventType.JOB_CREATED,
        eventSequence: 1,
        eventTimestamp: 1700000000000,
        sourceTimestamp: 1700000000000,
        recordedTimestamp: 1700000000000
      },
      sourceArtifactId: 'ART-01',
      sourceRevision: '1.0',
      producerId: 'CAD_PRODUCER',
      producerType: EvidenceSourceType.CAD,
      payload: { geometryHash: 'g1' }
    });
    const unsignedRecord = {
      ...record,
      contract: {
        ...record.contract,
        signature: undefined,
        signingIdentity: undefined
      }
    };
    const missingSigRes = sigVerifier.verifySignature(unsignedRecord);
    expect(missingSigRes.status).toBe(SignatureStatus.MISSING);
    expect(missingSigRes.isProductionAuthoritative).toBe(false);

    // EngineeringCertificationEngine rejects forged rootHash
    const forgedCert = {
      certificateId: 'CERT-FORGED',
      version: '1.0',
      artifactId: 'ART-01',
      artifactHash: 'hash-01',
      level: CertificationLevel.LEVEL_3_REPRODUCIBLE,
      domain: 'ENGINEERING_FULL' as const,
      status: 'ACTIVE' as const,
      issuer: 'FORGED',
      issuedAt: '2026-08-15T00:00:00.000Z',
      scope: {
        modelId: 'ART-01',
        revision: '1',
        solverVersion: '1',
        meshId: 'M1',
        materialId: 'MAT1',
        operatingConditions: 'nominal',
        limitations: ['test limitation'],
        assumptions: ['test assumption'],
        validRange: { min: {}, max: {} }
      },
      claims: [
        {
          claimId: 'C1',
          domain: 'GEOMETRY' as const,
          description: 'Claim',
          requirementId: 'R1',
          status: 'PROVEN' as const,
          evidenceIds: ['E1'],
          testIds: ['T1'],
          validatorVersion: '1',
          timestamp: '2026-08-15T00:00:00.000Z',
          hash: 'h1'
        }
      ],
      evidenceSummary: { count: 1, rootHash: 'ev-root', hashes: {} },
      confidenceScore: 1,
      rootHash: 'SHA256-CERT-FORGED',
      signature: 'SIG-FORGED'
    };
    expect(EngineeringCertificationEngine.verifyCertificate(forgedCert)).toBe(false);

    // CertificationEngine.verifyCompliance fails closed for null/corrupted/unverified input
    expect(CertificationEngine.verifyCompliance(null).certified).toBe(false);
    expect(CertificationEngine.verifyCompliance({ corrupted: true }).certified).toBe(false);
    expect(CertificationEngine.verifyCompliance({ id: 'MODEL-1' }).certified).toBe(false);
    expect(CertificationEngine.verifyCompliance({ id: 'MODEL-1' }).verdict).toBe('UNPROVEN');
  });

  // Scenario 3: Hardcoded key strings (PUB_*, sig-int-*, etc.) are rejected for cryptographic trust
  it('3. Hardcoded key identifiers and sig-int-* tokens cannot yield cryptographic trust', () => {
    const hash = 'b'.repeat(64);
    const proof = ArtifactIntegrityEngine.generateProof('art-hardcoded-01', hash);
    expect(proof.signature.startsWith('sig-int-')).toBe(false);

    const detailed = ArtifactIntegrityEngine.verifyProofDetailed(proof, hash);
    expect(detailed.integrityValid).toBe(true);
    expect(detailed.cryptographicTrustVerified).toBe(false);
    expect(detailed.trustStatus).toBe('UNPROVEN');

    const legacyProof = { ...proof, signature: `sig-int-${hash}` };
    expect(ArtifactIntegrityEngine.verifyProof(legacyProof, hash)).toBe(false);
    expect(() =>
      ImmutableProvenancePackageEngine.generatePackage(
        {
          id: 'eng-1',
          type: 'ENGINEER',
          displayName: 'Lead Engineer',
          metadata: {},
          createdAt: new Date().toISOString()
        },
        {
          id: 'art-hardcoded-01',
          identityId: 'eng-1',
          version: '1',
          hash,
          type: 'CAD_MODEL',
          timestamp: new Date().toISOString()
        },
        [],
        [],
        {
          decisionId: 'dec-1',
          subjectId: 's',
          status: 'REVIEW_REQUIRED',
          reason: 'r',
          policyVersion: '2.0.0',
          evidenceIds: [],
          systemVersion: 'SECP-070',
          timestamp: new Date().toISOString()
        },
        { chainId: 'c1', rootArtifactId: 'art-hardcoded-01', nodes: [] },
        legacyProof
      )
    ).toThrow(/sig-int-/);
  });

  // Scenario 4: Integrity-only SHA-256 verification cannot be promoted to TRUSTED / PRODUCTION CERTIFIED
  it('4. Integrity-only SHA-256 verification (Ledger & Artifact & Gate186) stays UNPROVEN / non-authoritative', async () => {
    const ledger = new EngineeringEvidenceLedger();
    const entry = ledger.registerEvidence({
      evidenceType: 'CAD',
      engineeringObjectId: 'OBJ-LEDGER-01',
      objectRevision: 'REV-1',
      projectId: 'PRJ-01',
      organizationId: 'ORG-01',
      producerIdentity: 'ENG-01',
      producerType: 'SYSTEM',
      sourceSystem: 'CAD_KERNEL',
      sourceVersion: '1.0',
      payload: { volume: 100 }
    });

    const ledgerReport = EngineeringEvidenceLedgerVerifier.verifyLedger(ledger.getEntries());
    expect(ledgerReport.status).toBe('VALID');
    expect(ledgerReport.integrityOnly).toBe(true);
    expect(ledgerReport.trustVerified).toBe(false);
    expect(ledgerReport.trustStatus).toBe('UNPROVEN');
    expect(ledgerReport.isProductionAuthoritative).toBe(false);

    const strictLedgerReport = EngineeringEvidenceLedgerVerifier.verifyLedger(ledger.getEntries(), {
      requireProductionAuthority: true
    });
    expect(strictLedgerReport.status).toBe('UNPROVEN');
    expect(strictLedgerReport.isProductionAuthoritative).toBe(false);

    const strictRecordVerify = ledger.query.verifyEvidence(entry.evidenceId, {
      requireProductionAuthority: true
    });
    expect(strictRecordVerify.verdict).toBe('UNPROVEN');
    expect(strictRecordVerify.isProductionAuthoritative).toBe(false);

    // Gate 186 without provisioned production trust authority must not return passed=true under production check
    const claims = [
      {
        claimId: 'C1',
        domain: 'GEOMETRY' as const,
        description: 'Valid geometry',
        requirementId: 'REQ-1',
        status: 'PROVEN' as const,
        evidenceIds: ['EV-1'],
        testIds: ['T-1'],
        validatorVersion: '1.0',
        timestamp: '2026-08-15T00:00:00.000Z',
        hash: 'h1'
      }
    ];
    const rootHash = EngineeringCertificationEngine.computeCertificateRootHash({
      artifactId: 'ART-186',
      artifactHash: 'c'.repeat(64),
      domain: 'ENGINEERING_FULL',
      claims,
      evidenceRootHash: 'd'.repeat(64)
    });
    const gate186 = new HardAcceptanceGate186();
    const g186Res = await gate186.execute(
      {
        certificateId: 'CERT-186',
        version: '1.0',
        artifactId: 'ART-186',
        artifactHash: 'c'.repeat(64),
        level: CertificationLevel.LEVEL_3_REPRODUCIBLE,
        domain: 'ENGINEERING_FULL',
        status: 'VERIFIED',
        issuer: 'SECP',
        issuedAt: '2026-08-15T00:00:00.000Z',
        scope: {
          modelId: 'ART-186',
          revision: '1',
          solverVersion: '3.0',
          meshId: 'M1',
          materialId: 'AL',
          operatingConditions: 'Nominal',
          limitations: ['Non-authoritative sandbox'],
          assumptions: ['Isotropic linear'],
          validRange: { min: {}, max: {} }
        },
        claims,
        evidenceSummary: { count: 1, rootHash: 'd'.repeat(64), hashes: {} },
        confidenceScore: 1,
        rootHash,
        signature: 'SIG-SHA256-INTEGRITY-ONLY-ABC'
      },
      { requireProductionAuthority: true }
    );
    expect(g186Res.passed).toBe(false);
    expect(g186Res.verdict).toBe('UNPROVEN');
    expect(g186Res.isProductionAuthoritative).toBe(false);
  });

  // Scenario 5: HardAcceptanceGate112 running without canonical authority cannot produce production-certified PASS
  it('5. HardAcceptanceGate112 without canonical TrustedProducerAuthority returns UNPROVEN / non-authoritative', () => {
    const gate112 = new HardAcceptanceGate112();
    const result = gate112.executeGate();
    expect(result.passed).toBe(false);
    expect(result.trustStatus).toBe('UNPROVEN');
    expect(result.isProductionAuthoritative).toBe(false);
    expect(result.verdict).not.toBe(ManufacturingEvidenceStatus.MANUFACTURING_VERIFIED);

    const strictResult = gate112.executeGate({
      trustAuthority: UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY,
      requireProductionAuthority: true
    });
    expect(strictResult.passed).toBe(false);
    expect(strictResult.trustStatus).toBe('UNPROVEN');
    expect(strictResult.isProductionAuthoritative).toBe(false);
    expect(strictResult.verdict).not.toBe(ManufacturingEvidenceStatus.MANUFACTURING_VERIFIED);

    // Ephemeral TEST_ONLY authority cannot promote Gate 112 to production-authoritative either
    const testAuthority = TrustedProducerAuthority.createEphemeralTestAuthority();
    const mfgVerifier = new ManufacturingEvidenceVerifier();
    const chainRes = mfgVerifier.verifyEvidenceChain([], 'JOB_EMPTY', {
      trustAuthority: testAuthority
    });
    expect(chainRes.isProductionAuthoritative).toBe(false);
  });

  // Scenario 6: HardAcceptanceGate070 without producer authorization cannot assert production trust
  it('6. HardAcceptanceGate070 and EvidenceVerificationEngine refuse production authority without provisioned canonical authority', async () => {
    const gate070 = await HardAcceptanceGate070.executeGate();
    expect(gate070.isProductionAuthoritative).toBe(false);
    expect(gate070.trustAuthorityStatus).toBe('UNAVAILABLE');
    expect(gate070.verifications.vIntegrityAndTamperDetection).toBe('PASS');
    expect(gate070.verifications.vTrustPolicyAndScoring).toBe('PASS');
    expect(gate070.verifications.vSystemProvenanceAndPackage).toBe('PASS');

    const testAuthority = TrustedProducerAuthority.createEphemeralTestAuthority();
    const evVerify = EvidenceVerificationEngine.verifyDetailed(
      {
        id: 'ev-070-test',
        type: 'CAD',
        source: 'SECP',
        contentHash: 'e'.repeat(64),
        metadata: {},
        timestamp: new Date(Date.now() - 1000).toISOString()
      },
      'e'.repeat(64),
      {
        trustAuthority: {
          verify: () => ({ valid: true, verdict: 'PASS', authorityId: 'TEST' })
        },
        canonicalTrustAuthority: testAuthority,
        requireProductionAuthority: true
      }
    );
    expect(evVerify.valid).toBe(false);
    expect(evVerify.verdict).toBe('FAIL');
    expect(evVerify.isProductionAuthoritative).toBe(false);
  });

  // Scenario 7: EnterpriseTrustDecisionEngine receiving boolean `integrityVerified = true` alone or contradictory non-PASS status
  it('7. EnterpriseTrustDecisionEngine blocks raw boolean promotion and contradictory non-PASS evidence', () => {
    const booleanOnlyDecision = EnterpriseTrustDecisionEngine.evaluateTrust(
      'ENGINEER',
      'RELEASE',
      ['ev-1', 'ev-2'],
      true
    );
    expect(booleanOnlyDecision.status).not.toBe('TRUSTED');
    expect(booleanOnlyDecision.isProductionAuthoritative).toBe(false);
    expect(booleanOnlyDecision.trustStatus).toBe('UNPROVEN');

    const contradictoryEv = EvidenceVerificationEngine.verifyDetailed(
      {
        id: 'ev-contradict',
        type: 'FEA',
        source: 'SECP',
        contentHash: 'f'.repeat(64),
        metadata: { status: 'UNPROVEN' },
        timestamp: new Date(Date.now() - 1000).toISOString()
      },
      'f'.repeat(64),
      {
        trustAuthority: {
          verify: () => ({ valid: true, verdict: 'PASS', authorityId: 'AUTH-1' })
        }
      }
    );
    expect(contradictoryEv.valid).toBe(false);
    expect(contradictoryEv.verdict).toBe('UNPROVEN');

    const decisionFromContradictory = EnterpriseTrustDecisionEngine.evaluateTrust(
      'ENGINEER',
      'RELEASE',
      ['ev-contradict'],
      true,
      { evidenceVerifications: [contradictoryEv] }
    );
    expect(decisionFromContradictory.status).not.toBe('TRUSTED');
    expect(decisionFromContradictory.isProductionAuthoritative).toBe(false);
  });

  // Scenario 8: Certification engines receiving UNPROVEN / PARTIAL evidence or spoofed authority
  it('8. Certification consumers reject UNPROVEN/PARTIAL evidence, static bypasses, and spoofed trustAuthority', () => {
    const designEngine = DesignCertificateEngine.getInstance();
    designEngine.resetRegistry();

    const designModel = {
      designId: 'DSN-CONT-01',
      designRevision: 'REV-A',
      geometryHash: 'a'.repeat(64),
      materialReferences: ['MAT-1'],
      assemblyReferences: ['ASM-1'],
      constraintReferences: ['CON-1'],
      simulationReferences: ['SIM-1'],
      manufacturingReferences: ['MFG-1'],
      provenanceRoot: 'PROV-1'
    };

    const dsnCreated = designEngine.createCertificate({
      design: designModel,
      engineeringIdentity: {
        identityId: 'DSN-CONT-01',
        revisionId: 'REV-A',
        type: 'CAD_MODEL',
        version: 1,
        timestamp: '2026-08-15T00:00:00.000Z',
        createdBy: 'eng-1',
        contentHash: 'a'.repeat(64),
        classification: 'INTERNAL',
        tags: []
      } as any,
      verificationResults: [
        {
          claim: 'GEOMETRY_VALID',
          evidence: 'EV-1',
          verificationMethod: 'CHECK',
          result: 'No trust source',
          status: 'UNPROVEN'
        }
      ],
      policy: {
        policyId: 'POL-DSN',
        policyVersion: '1.0',
        requiredClaims: ['GEOMETRY_VALID'],
        requiredEvidence: ['EV-1'],
        minimumSimulationPassed: 0,
        requireManufacturingValidation: false,
        allowPartialEvidence: false
      } as any,
      issuer: 'SECP',
      evidenceReferences: ['EV-1'],
      targetStatus: 'CERTIFIED'
    });

    expect(dsnCreated.status).not.toBe('CERTIFIED');
    if (dsnCreated.certificate) {
      const dsnReport = DesignCertificateVerifier.verify(dsnCreated.certificate, designModel);
      expect(dsnReport.evidenceCompletenessVerdict).not.toBe('PROVEN');
      expect(dsnReport.isProductionAuthoritative).toBe(false);

      const dsnSpoofed = DesignCertificateVerifier.verify(
        dsnCreated.certificate,
        designModel,
        undefined,
        {
          trustAuthority: { getStatus: () => ({ isProductionAuthoritative: true }) }
        }
      );
      expect(dsnSpoofed.tamperDetected).toBe(true);
      expect(dsnSpoofed.trustStatus).toBe('INVALID');
    }

    // ManufacturingCertificateEngine static issueCertificate() bypass throws
    expect(() => ManufacturingCertificateEngine.issueCertificate({ any: 'bypass' })).toThrow(
      /SECURITY_CONTAINMENT_VIOLATION/
    );

    // ResultCertificationEngine rejects UNPROVEN verificationEvidence payload
    const resultEngine = ResultCertificationEngine.getInstance();
    resultEngine.resetRegistry();
    const keyPair = AttestationSigner.generateTestKeyPair('HMAC-SHA256', 'KEY-RES-CONT');
    const resCreate = resultEngine.createCertificate({
      result: {
        resultId: 'RES-UNPROVEN-01',
        subjectId: 'SUBJ-RES-01',
        resultType: 'FEA_SIMULATION' as any,
        valuePayload: { maxStress: 100 },
        executionId: 'EXEC-01',
        solverIdentity: 'FEM',
        solverVersion: '1.0.0',
        inputHash: '1'.repeat(64)
      },
      verificationEvidence: {
        verificationId: 'VER-01',
        resultId: 'RES-UNPROVEN-01',
        isVerified: true,
        verificationChecks: ['STRESS'],
        evidenceId: 'EV-1',
        evidencePayload: { status: 'UNPROVEN' },
        evidenceHash: '2'.repeat(64),
        verifiedAt: new Date().toISOString()
      },
      certificationPolicy: {
        policyId: 'POL-RES',
        policyVersion: '1.0',
        requiredEvidence: ['EV-1'],
        requiredVerifications: ['STRESS'],
        requiredAttestation: false
      },
      engineeringIdentity: 'ENG-01',
      keyPair
    });
    expect(resCreate.status).toBe('UNPROVEN');
    expect(resCreate.certificate).toBeUndefined();
  });

  // Scenario 9: Legacy UI/API manual override or hardcoded certification state cannot override trust status
  it('9. Legacy manual overrides (CompetitiveCapabilityMatrix) and matrix audits cannot promote trust status', () => {
    CompetitiveCapabilityMatrixEngine.clearOverrides();

    expect(() =>
      CompetitiveCapabilityMatrixEngine.registerOverride(
        'UI_ADMIN_OVERRIDE',
        'SECP',
        'Cryptographic Attestation',
        'PROVEN',
        'Manual UI toggle trying to force cryptographic truth'
      )
    ).toThrow(/SECURITY_CONTAINMENT_VIOLATION/);

    const snapshot = CompetitiveCapabilityMatrixEngine.generateSnapshot();
    expect(snapshot.isProductionAuthoritative).toBe(false);
    expect(snapshot.trustStatus).toBe('UNPROVEN');

    const strictMatrixGate = CompetitiveCapabilityMatrixGate.executeGate(snapshot, {
      requireProductionAuthority: true
    });
    expect(strictMatrixGate.passed).toBe(false);
    expect(strictMatrixGate.verdict).toBe('UNPROVEN');
    expect(strictMatrixGate.isProductionAuthoritative).toBe(false);

    // Spoofed snapshot isProductionAuthoritative=true is rejected as INVALID
    const spoofedMatrixGate = CompetitiveCapabilityMatrixGate.executeGate({
      ...snapshot,
      isProductionAuthoritative: true
    });
    expect(spoofedMatrixGate.passed).toBe(false);
    expect(spoofedMatrixGate.trustStatus).toBe('INVALID');

    // Legacy V-Model audit detects out-of-order / arbitrary title tampering
    const vMatrix = CertificationEngine.getCertificationMatrix();
    expect(vMatrix.isProductionAuthoritative).toBe(false);
    expect(vMatrix.trustStatus).toBe('UNPROVEN');
    const tamperedV = JSON.parse(JSON.stringify(vMatrix));
    tamperedV.chain[1].title = 'Quietly Replaced Backdoor';
    const vAudit = CertificationEngine.auditCertificationMatrix(tamperedV);
    expect(vAudit.isValid).toBe(false);
    expect(vAudit.brokenLinkIndices).toContain(1);
    expect(vAudit.trustStatus).toBe('INVALID');
  });

  // Scenario 10: Deserialization / JSON payload tampering substituting canonical trust metadata is caught & rejected
  it('10. Deserialized JSON payload injecting canonical trust metadata is rejected fail-closed', () => {
    revokeAuthorityState();
    const keyVersion = initializeAuthorityHandshake({ forceSecret: 'CONTAINMENT-TEST-SECRET-01' });
    const domain = 'CFD';
    const entityId = 'ENTITY-CONT-01';
    const revHash = 'a'.repeat(64);
    const geoHash = 'b'.repeat(64);
    const meshHash = 'c'.repeat(64);
    const cap = issueSealingCapability('CAD_CFD_TRUTH_BATTERY', [domain], {
      cadRevisionHash: revHash,
      canonicalGeometryHash: geoHash
    });
    const { sealToken } = computeHMACSealToken(cap, domain, entityId, revHash, geoHash, keyVersion);

    const meshProvDigest = IndependentPersistentEvidenceVerifier.sha256(`${meshHash}:${geoHash}:${revHash}`);
    const baseChain: PersistentEvidenceChain = {
      canonicalRevision: { revisionHash: revHash, entityName: 'Plate' },
      bRepGeometry: { geometryHash: geoHash, faceCount: 1, topologyFaceIds: ['F1'] },
      meshProvenance: {
        meshHash,
        sourceGeometryHash: geoHash,
        sourceRevisionHash: revHash,
        elementCount: 100,
        nodeCount: 50,
        provenanceDigest: meshProvDigest
      },
      executionAuthority: {
        isAuthoritative: true,
        executionSealToken: sealToken,
        timestamp: new Date().toISOString(),
        originatingCoreRevision: revHash,
        keyVersion,
        executionContext: 'CAD_CFD_TRUTH_BATTERY',
        domain,
        canonicalEntityId: entityId
      },
      executionRecord: {
        executionId: 'EXEC-CONT-01',
        domain,
        bindingId: entityId,
        cadRevisionHash: revHash,
        canonicalGeometryHash: geoHash,
        inputHash: 'd'.repeat(64),
        resultHash: 'e'.repeat(64),
        timestamp: new Date().toISOString()
      },
      cfdResult: {
        converged: true,
        iterations: 40,
        terminationReason: 'CONVERGED',
        forceStabilityPassed: true,
        residuals: { continuity: 1e-6 }
      }
    };
    baseChain.contentDigest = IndependentPersistentEvidenceVerifier.computeChainDigest(baseChain);

    // Baseline verification proves structural/ephemeral HMAC works ONLY under PROCESS_EPHEMERAL_HMAC_ONLY
    const baseline = IndependentPersistentEvidenceVerifier.verifySerializedChain(JSON.stringify(baseChain));
    expect(baseline.isValid).toBe(true);
    expect(baseline.trustAuthorityScope).toBe('PROCESS_EPHEMERAL_HMAC_ONLY');
    expect(baseline.isProductionAuthoritative).toBe(false);
    expect(baseline.trustStatus).toBe('UNPROVEN');

    // Requiring production authority fails closed because ephemeral HMAC cannot replace canonical TrustedProducerAuthority
    const strictBaseline = IndependentPersistentEvidenceVerifier.verifySerializedChain(
      JSON.stringify(baseChain),
      { requireProductionAuthority: true }
    );
    expect(strictBaseline.isValid).toBe(false);
    expect(strictBaseline.outcome).toBe('PROVENANCE_REJECTED');
    expect(strictBaseline.isProductionAuthoritative).toBe(false);

    // Attacker injects forged production trust metadata into JSON string before deserialization
    const injectedJson = JSON.stringify({
      ...baseChain,
      isProductionAuthoritative: true,
      trustStatus: 'PASS',
      trustAuthorityStatus: 'PROVISIONED',
      executionAuthority: {
        ...baseChain.executionAuthority,
        isProductionAuthoritative: true,
        trustAuthorityStatus: 'PROVISIONED'
      }
    });

    const injectedResult = IndependentPersistentEvidenceVerifier.verifySerializedChain(injectedJson);
    expect(injectedResult.isValid).toBe(false);
    expect(injectedResult.outcome).toBe('PROVENANCE_REJECTED');
    expect(injectedResult.trustStatus).toBe('INVALID');
    expect(injectedResult.details.integrityViolations).toContain('UNTRUSTED_METADATA_SUBSTITUTION');
    expect(injectedResult.isProductionAuthoritative).toBe(false);

    revokeAuthorityState();
  });
});
