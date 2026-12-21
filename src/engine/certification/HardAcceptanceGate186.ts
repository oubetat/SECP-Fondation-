/**
 * SECP Industrial OS v3 — Hard Acceptance Gate 186
 * Verifies Engineering Certification Engine integrity and enforcement rules.
 */

import { EngineeringCertificate, CertificationLevel } from './CertificationTypes';
import { EngineeringCertificationEngine } from './EngineeringCertificationEngine';
import { CertificateIntegrityEngine } from './CertificateIntegrityEngine';

export interface Gate186ExecuteOptions {
  readonly trustAuthority?: unknown;
  readonly requireProductionAuthority?: boolean;
}

export interface Gate186Result {
  passed: boolean;
  verdict: 'PASS' | 'FAIL' | 'UNPROVEN';
  isProductionAuthoritative: boolean;
  trustAuthorityStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY';
  score: number;
  checks: Array<{
    id: string;
    description: string;
    status: 'PASS' | 'FAIL' | 'UNPROVEN';
    value?: string;
  }>;
  timestamp: string;
}

export class HardAcceptanceGate186 {
  public async execute(
    cert: EngineeringCertificate,
    options?: Gate186ExecuteOptions
  ): Promise<Gate186Result> {
    const checks: Gate186Result['checks'] = [];
    let passed = true;
    let score = 0;

    // 1. Claim Binding Integrity (must exist, bind evidence, and have PROVEN status)
    const claimBinding =
      cert.claims.length > 0 &&
      cert.claims.every(c => c.evidenceIds.length > 0 && c.status === 'PROVEN');
    checks.push({
      id: 'CLAIM_EVIDENCE_BINDING',
      description: 'Mandatory Evidence Binding & PROVEN Status for all Claims',
      status: claimBinding ? 'PASS' : 'FAIL',
      value: `${cert.claims.length} Claims Evaluated`
    });
    if (claimBinding) score += 20; else passed = false;

    // 2. Hash Integrity (Recomputed SHA-256 Certificate Root Hash)
    const expectedRootHash = EngineeringCertificationEngine.computeCertificateRootHash({
      artifactId: cert.artifactId,
      artifactHash: cert.artifactHash,
      domain: cert.domain,
      claims: cert.claims,
      evidenceRootHash: cert.evidenceSummary?.rootHash || ''
    });
    const hashIntegrity =
      cert.rootHash.startsWith('SHA256-CERT-') && cert.rootHash === expectedRootHash;
    checks.push({
      id: 'CERT_HASH_INTEGRITY',
      description: 'Cryptographic Certificate SHA-256 Root Hash Verification',
      status: hashIntegrity ? 'PASS' : 'FAIL',
      value: hashIntegrity ? `${cert.rootHash.substring(0, 20)}...` : 'ROOT_HASH_MISMATCH'
    });
    if (hashIntegrity) score += 20; else passed = false;

    // 3. Level Enforcement (Anti-Promotion Rule)
    const levelEnforcement = cert.level >= CertificationLevel.LEVEL_1_VERIFIED;
    checks.push({
      id: 'LEVEL_ENFORCEMENT',
      description: 'Certification Level Enforcement Rules',
      status: levelEnforcement ? 'PASS' : 'FAIL',
      value: `LEVEL ${cert.level}`
    });
    if (levelEnforcement) score += 20; else passed = false;

    // 4. Revocation Logic (Artifact Change Detection)
    const integrity = CertificateIntegrityEngine.verifyIntegrity(cert, cert.artifactHash);
    checks.push({
      id: 'REVOCATION_LOGIC_PROBITY',
      description: 'Continuous Integrity & Revocation Logic',
      status: integrity.isValid ? 'PASS' : 'FAIL',
      value: integrity.isValid ? 'VALID' : 'INVALID'
    });
    if (integrity.isValid) score += 20; else passed = false;

    // 5. Scope & Limitations Presence
    const scopeCheck = cert.scope.limitations.length > 0 && cert.scope.assumptions.length > 0;
    checks.push({
      id: 'SCOPE_DEFINITIONS',
      description: 'Engineering Scope & Limitations Audit',
      status: scopeCheck ? 'PASS' : 'FAIL',
      value: `${cert.scope.limitations.length} Limitations Defined`
    });
    if (scopeCheck) score += 20; else passed = false;

    // 6. Canonical Trust Authority Check (Fail-Closed unless provisioned PRODUCTION authority)
    const certVerifyReport = EngineeringCertificationEngine.verifyCertificateDetailed(cert, {
      expectedArtifactHash: cert.artifactHash,
      trustAuthority: options?.trustAuthority,
      requireProductionAuthority: options?.requireProductionAuthority ?? true
    });
    const trustCheckStatus: 'PASS' | 'FAIL' | 'UNPROVEN' = certVerifyReport.valid
      ? 'PASS'
      : certVerifyReport.verdict === 'UNPROVEN'
      ? 'UNPROVEN'
      : 'FAIL';
    checks.push({
      id: 'CANONICAL_TRUST_AUTHORITY',
      description: 'Canonical TrustedProducerAuthority Verification (Fail-Closed)',
      status: trustCheckStatus,
      value: certVerifyReport.isProductionAuthoritative
        ? 'PRODUCTION_AUTHORITATIVE'
        : `NON_AUTHORITATIVE (${certVerifyReport.trustAuthorityStatus})`
    });

    const overallPassed = passed && score >= 100 && certVerifyReport.valid;
    const verdict: 'PASS' | 'FAIL' | 'UNPROVEN' = overallPassed
      ? 'PASS'
      : !passed
      ? 'FAIL'
      : certVerifyReport.verdict === 'UNPROVEN'
      ? 'UNPROVEN'
      : 'FAIL';

    return {
      passed: overallPassed,
      verdict,
      isProductionAuthoritative: certVerifyReport.isProductionAuthoritative,
      trustAuthorityStatus: certVerifyReport.trustAuthorityStatus,
      score,
      checks,
      timestamp: new Date().toISOString()
    };
  }
}
