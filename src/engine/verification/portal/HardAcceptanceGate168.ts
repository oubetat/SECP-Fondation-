import { IndependentVerificationEngine } from './IndependentVerificationEngine';
import { EvidencePackage, VerificationStatus } from './types';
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
   * Builds a genuine, self-consistent, cryptographically linked EvidencePackage.
   */
  public static buildVerifiedPackage(): EvidencePackage {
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
      algorithm: 'HMAC-SHA256'
    };
    const canonicalPayloadHash = AttestationCanonicalizer.hashObject(attPayload);
    const signingKeys = AttestationSigner.generateTestKeyPair('HMAC-SHA256', 'SECP_GATE168_KEY');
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

    return {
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
  }

  public static evaluate() {
    const checks: Gate168Check[] = [];
    const basePkg = this.buildVerifiedPackage();

    // 1. Positive verification of intact cryptographically sealed EvidencePackage
    const intactResult = IndependentVerificationEngine.verifyEvidencePackage(basePkg);
    checks.push({
      id: 'CHECK-01-VALID-PACKAGE',
      name: 'Intact Evidence Package Verification',
      description: 'Verifies hashes, ledger chain, custody chain, provenance, and certificate independently',
      passed:
        intactResult.overallStatus === VerificationStatus.VERIFIED &&
        intactResult.cryptographicChecks.hashesMatch &&
        intactResult.chainOfCustodyChecks.chainIntact &&
        intactResult.provenanceChecks.lineageIntact,
      verdict: intactResult.overallStatus
    });

    // 2. Adversarial: tampered payload must be rejected
    const tamperedPayloadPkg = JSON.parse(JSON.stringify(basePkg)) as EvidencePackage;
    (tamperedPayloadPkg.evidenceRecords[0] as any).payload.temperature = 9999;
    const tamperedPayloadRes = IndependentVerificationEngine.verifyEvidencePackage(tamperedPayloadPkg);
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
    const brokenLedgerRes = IndependentVerificationEngine.verifyEvidencePackage(brokenLedgerPkg);
    checks.push({
      id: 'CHECK-03-LEDGER-CHAIN-TAMPER',
      name: 'Ledger Chain Continuity Check',
      description: 'Detects broken previousEntryHash linkage in evidence ledger',
      passed: brokenLedgerRes.overallStatus === VerificationStatus.INTEGRITY_FAILURE,
      verdict: brokenLedgerRes.overallStatus
    });

    // 4. Adversarial: custody event tamper must be rejected via real ChainOfCustodyService
    const tamperedCustodyPkg = JSON.parse(JSON.stringify(basePkg)) as EvidencePackage;
    (tamperedCustodyPkg.custodyRecords[0].events[0] as any).operation = 'FORGED_SEAL';
    const tamperedCustodyRes = IndependentVerificationEngine.verifyEvidencePackage(tamperedCustodyPkg);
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
      verdict: (allPassed ? 'PASS' : 'FAIL') as 'PASS' | 'FAIL',
      evaluatedAt: new Date().toISOString(),
      totalChecks: checks.length,
      passedChecks,
      summary: allPassed
        ? 'Verified Independent Verification Gate 168 with positive & adversarial zero-trust checks.'
        : 'Gate 168 verification failed one or more cryptographic or provenance assertions.',
      checks
    };
  }

  public validate(): { verdict: 'PASS' | 'FAIL' } {
    return { verdict: HardAcceptanceGate168.evaluate().verdict };
  }
}
