import { IndependentVerificationEngine } from './IndependentVerificationEngine';
import { EvidencePackage, PortalTrustedKey, PortalVerificationOptions, VerificationStatus } from './types';
import { EvidenceHasher } from '../../evidence/ledger/EvidenceHasher';
import { AttestationCanonicalizer } from '../../attestation/AttestationCanonicalizer';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { ChainOfCustodyService } from '../../custody/ChainOfCustodyService';
import { CustodyArtifactType, CustodyActorType } from '../../custody/types';

export interface Gate168Check {
  id: string;
  name: string;
  description: string;
  passed: boolean;
  verdict: string;
}

export class HardAcceptanceGate168 {
  /**
   * Builds a cryptographically linked EvidencePackage signed with a real ephemeral ED25519 key
   * and returns the matching TEST_ONLY trusted key entry so verifiers can check it authentically.
   */
  public static buildVerifiedPackageWithTestKeys(): {
    pkg: EvidencePackage;
    trustedKeys: PortalTrustedKey[];
  } {
    const timestamp = new Date().toISOString();
    const artifactId = 'SEC-CORE-V2';
    const evidenceId = 'EVID-PORTAL-001';
    const payload = {
      component: 'TurbineRotor_A1',
      temperature: 293.15,
      maxVonMisesStressMpa: 184.2,
      safetyFactor: 2.35
    };
    const payloadHash = EvidenceHasher.hashObject(payload);

    const record: any = {
      evidenceId,
      evidenceType: 'FEA_STRESS_RESULT',
      engineeringObjectId: artifactId,
      objectRevision: 'REV-01',
      payload,
      payloadHash,
      dependencyEvidence: [],
      createdAt: timestamp
    };

    const canonicalRecordHash = EvidenceHasher.hashCanonicalRecord(record);
    const entryHash = EvidenceHasher.hashLedgerEntry(1, evidenceId, canonicalRecordHash, 'GENESIS');
    const ledgerEntry: any = {
      entryId: 'LEDGER-001',
      sequenceNumber: 1,
      evidenceId,
      record,
      canonicalRecordHash,
      previousEntryHash: 'GENESIS',
      entryHash,
      timestamp
    };

    const custodyRecord = ChainOfCustodyService.createRecord({
      custodyId: 'CUST-PORTAL-001',
      artifactId,
      artifactType: CustodyArtifactType.VERIFICATION,
      actorId: 'ENG-VERIFIER-01',
      actorType: CustodyActorType.SYSTEM,
      operation: 'EVIDENCE_SEALED',
      resultingHash: payloadHash,
      clock: { iso: () => timestamp }
    });

    const signingKeys = AttestationSigner.generateTestKeyPair('ED25519', 'SECP_GATE168_TEST_ED25519');
    const attPayload: any = {
      attestationId: 'ATT-PORTAL-001',
      subjectId: artifactId,
      subjectType: 'DESIGN',
      artifactHash: payloadHash,
      evidenceHash: entryHash,
      provenanceHash: EvidenceHasher.sha256(artifactId),
      executionId: 'EXEC-PORTAL-001',
      engineeringIdentity: 'SECP:DESIGN:SEC-CORE-V2:REV1',
      solverIdentity: 'SECP-FEA-SOLVER',
      solverVersion: '2.0.0',
      inputHash: EvidenceHasher.sha256('input-mesh'),
      outputHash: payloadHash,
      verificationHash: entryHash,
      policyHash: EvidenceHasher.sha256('POL-ISO-9001'),
      createdAt: timestamp,
      attestationVersion: '1.0.0',
      algorithm: 'ED25519'
    };
    const canonicalPayloadHash = AttestationCanonicalizer.hashObject(attPayload);
    const sig = AttestationSigner.sign(canonicalPayloadHash, signingKeys);

    const certBase = {
      certificateId: 'CERT-PORTAL-001',
      resultId: 'RES-PORTAL-001',
      subjectId: artifactId,
      engineeringIdentity: 'SECP:DESIGN:SEC-CORE-V2:REV1',
      resultHash: payloadHash,
      issuedAt: timestamp,
      certificateVersion: '1.0.0'
    };
    const certificate: any = {
      ...certBase,
      evidenceId,
      canonicalPayloadHash: EvidenceHasher.hashObject(certBase),
      certificationStatus: 'CERTIFIED'
    };

    const packageId = `PKG-${EvidenceHasher.sha256(`${artifactId}:${entryHash}`).slice(0, 12).toUpperCase()}`;

    const pkg: EvidencePackage = {
      packageId,
      certificate,
      attestations: [
        {
          ...attPayload,
          canonicalPayloadHash,
          signature: sig.signature,
          signingKeyId: sig.signingKeyId
        }
      ],
      evidenceRecords: [record],
      ledgerEntries: [ledgerEntry],
      custodyRecords: [custodyRecord as any],
      provenanceNodes: [
        { id: artifactId, nodeType: 'ARTIFACT', label: artifactId, timestamp } as any
      ],
      provenanceEdges: [],
      artifactIdentities: [artifactId],
      metadata: { portalVersion: '2.0.0' },
      manifest: {
        rootArtifactId: artifactId,
        totalEvidenceItems: 1,
        timestamp,
        sourceSystem: 'SECP-PLATFORM'
      }
    };

    const trustedKeys: PortalTrustedKey[] = [
      {
        keyId: signingKeys.keyId,
        algorithm: 'ED25519',
        publicKeyPem: signingKeys.publicKey,
        status: 'ACTIVE',
        trustTier: 'TEST_ONLY',
        subjectScope: artifactId
      }
    ];

    return { pkg, trustedKeys };
  }

  /**
   * Backwards-compatible package builder (uses real ED25519 signing instead of HMAC-SHA256).
   */
  public static buildVerifiedPackage(): EvidencePackage {
    return this.buildVerifiedPackageWithTestKeys().pkg;
  }

  /**
   * Default strict PRODUCTION evaluation (fails closed without PRODUCTION_PKI).
   */
  public static evaluate() {
    const { pkg } = this.buildVerifiedPackageWithTestKeys();
    return this.runChecks(pkg, { trustPolicy: 'PRODUCTION', trustedKeys: [] });
  }

  /**
   * Explicit TEST_ONLY evaluation with real ephemeral ED25519 key verification.
   */
  public static evaluateTestOnly() {
    const { pkg, trustedKeys } = this.buildVerifiedPackageWithTestKeys();
    return this.runChecks(pkg, { trustPolicy: 'TEST_ONLY', trustedKeys });
  }

  private static runChecks(basePkg: EvidencePackage, options: PortalVerificationOptions) {
    const checks: Gate168Check[] = [];

    // 1. Positive verification of intact cryptographically sealed EvidencePackage
    const intactResult = IndependentVerificationEngine.verifyEvidencePackage(basePkg, options);
    checks.push({
      id: 'CHECK-01-VALID-PACKAGE',
      name: 'Intact Evidence Package Verification',
      description: 'Verifies hashes, asymmetric attestation signature, ledger chain, custody chain, provenance, and certificate independently',
      passed:
        intactResult.overallStatus === VerificationStatus.VERIFIED &&
        intactResult.cryptographicChecks.hashesMatch &&
        intactResult.cryptographicChecks.signaturesValid &&
        intactResult.chainOfCustodyChecks.chainIntact &&
        intactResult.provenanceChecks.lineageIntact,
      verdict: intactResult.overallStatus
    });

    // 2. Adversarial: tampered payload must be rejected
    const tamperedPayloadPkg = JSON.parse(JSON.stringify(basePkg)) as EvidencePackage;
    (tamperedPayloadPkg.evidenceRecords[0] as any).payload.temperature = 9999;
    const tamperedPayloadRes = IndependentVerificationEngine.verifyEvidencePackage(tamperedPayloadPkg, options);
    checks.push({
      id: 'CHECK-02-PAYLOAD-TAMPER-REJECTION',
      name: 'Payload Tamper Detection',
      description: 'Detects unauthorized modification inside evidence record payload',
      passed:
        tamperedPayloadRes.overallStatus !== VerificationStatus.VERIFIED &&
        !tamperedPayloadRes.cryptographicChecks.hashesMatch,
      verdict: tamperedPayloadRes.overallStatus
    });

    // 3. Adversarial: broken ledger hash link must be rejected
    const brokenLedgerPkg = JSON.parse(JSON.stringify(basePkg)) as EvidencePackage;
    (brokenLedgerPkg.ledgerEntries[0] as any).previousEntryHash = 'FORGED_PREV_HASH';
    const brokenLedgerRes = IndependentVerificationEngine.verifyEvidencePackage(brokenLedgerPkg, options);
    checks.push({
      id: 'CHECK-03-LEDGER-CHAIN-TAMPER',
      name: 'Ledger Chain Continuity Check',
      description: 'Detects broken previousEntryHash linkage in evidence ledger',
      passed:
        options.trustPolicy === 'PRODUCTION'
          ? brokenLedgerRes.overallStatus !== VerificationStatus.VERIFIED && !brokenLedgerRes.cryptographicChecks.hashesMatch
          : brokenLedgerRes.overallStatus === VerificationStatus.INTEGRITY_FAILURE,
      verdict: brokenLedgerRes.overallStatus
    });

    // 4. Adversarial: custody event tamper must be rejected via real ChainOfCustodyService
    const tamperedCustodyPkg = JSON.parse(JSON.stringify(basePkg)) as EvidencePackage;
    (tamperedCustodyPkg.custodyRecords[0].events[0] as any).operation = 'FORGED_SEAL';
    const tamperedCustodyRes = IndependentVerificationEngine.verifyEvidencePackage(tamperedCustodyPkg, options);
    checks.push({
      id: 'CHECK-04-CUSTODY-TAMPER-REJECTION',
      name: 'Custody Event Tamper Detection',
      description: 'Detects mutation in chain-of-custody event metadata',
      passed:
        tamperedCustodyRes.overallStatus === VerificationStatus.TAMPERED &&
        !tamperedCustodyRes.chainOfCustodyChecks.transitionsValid,
      verdict: tamperedCustodyRes.overallStatus
    });

    const passedChecks = checks.filter(c => c.passed).length;
    const allPassed = passedChecks === checks.length;

    return {
      trustPolicy: options.trustPolicy || 'PRODUCTION',
      productionQualified: intactResult.productionQualified,
      verdict: (allPassed ? 'PASS' : 'FAIL') as 'PASS' | 'FAIL',
      evaluatedAt: new Date().toISOString(),
      totalChecks: checks.length,
      passedChecks,
      summary: allPassed
        ? 'Verified Independent Verification Gate 168 under explicit trust policy.'
        : 'Gate 168 verification failed closed or detected cryptographic/provenance defects.',
      checks
    };
  }

  public validate(): { verdict: 'PASS' | 'FAIL' } {
    return { verdict: HardAcceptanceGate168.evaluate().verdict };
  }
}
