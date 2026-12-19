/**
 * SECP Industrial OS v2 — Forensic Engineering Network
 * P2 Fail-Closed Tests for SECPProductionCertificationEngine & HardAcceptanceGate350.
 */

import { describe, it, expect } from 'vitest';
import { SECPProductionCertificationEngine } from '../SECPProductionCertificationEngine';
import { HardAcceptanceGate350 } from '../HardAcceptanceGate350';
import {
  CertificationMaturityLevel,
  CertificationStateMachine,
  ProductionCertificationVerdict,
} from '../SECPProductionCertificationTypes';

describe('P2: SECPProductionCertificationEngine & HardAcceptanceGate350 fail-closed integrity', () => {
  it('SECPProductionCertificationEngine does not emit hardcoded CERTIFIED status, fake git commit, or synthetic Merkle hashes', () => {
    const engine = SECPProductionCertificationEngine.getInstance();
    expect(engine.getCurrentState()).toBe(CertificationStateMachine.PREPARING);
    expect(engine.getCurrentState()).not.toBe(CertificationStateMachine.CERTIFIED);

    const baseline = engine.getBaselineDetails();
    expect(baseline.commit).toBe('UNAVAILABLE');
    expect(baseline.commit).not.toBe('e729a4c88b0113f8902d33451ea9401bfd781190');
    expect(baseline.certifiedTimestamp).toBeNull();

    const scopes = engine.getCertifiedScopes();
    expect(scopes.length).toBeGreaterThan(0);
    expect(scopes.every(s => s.validationStatus === 'UNPROVEN')).toBe(true);
    expect(scopes.every(s => s.verificationEvidenceId === 'UNVERIFIED')).toBe(true);

    const proofCases = engine.getProofCases();
    expect(proofCases.length).toBeGreaterThan(0);
    expect(proofCases.every(p => p.workflowStatus === 'UNPROVEN')).toBe(true);
    expect(proofCases.every(p => p.evidenceMerkle === '')).toBe(true);

    const risks = engine.getRiskRegister();
    expect(risks.some(r => r.riskId === 'RISK-SECP-PKI-01' && r.severity === 'CRITICAL' && r.status === 'OPEN')).toBe(true);
    expect(risks.some(r => r.riskId === 'RISK-SECP-GATE350-01' && r.severity === 'CRITICAL' && r.status === 'OPEN')).toBe(true);
    expect(risks.every(r => r.status === 'OPEN' && r.residualRisk === 'REJECTED')).toBe(true);
  });

  it('HardAcceptanceGate350 never auto-passes unexecuted checks or emits synthetic CERTIFIED / LEVEL_7 / signatures', () => {
    const report = HardAcceptanceGate350.getInstance().executeCertificationGate();

    expect(report.passed).toBe(false);
    expect(report.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
    expect(report.maturityTier).toBe(CertificationMaturityLevel.LEVEL_0);
    expect(report.passedChecks).toBe(0);
    expect(report.unprovenChecks).toBe(report.totalChecks);
    expect(report.truthScore).toBe(0);
    expect(report.results.every(r => r.status === 'UNPROVEN')).toBe(true);
    expect(report.results.every(r => r.evidenceDigest === '')).toBe(true);

    expect(report.manifest.gitCommitHash).toBe('UNAVAILABLE');
    expect(report.manifest.cryptographicSignature).toBe('');
    expect(report.manifest.signatureStatus).toBe('UNAVAILABLE');
    expect(report.manifest.evidenceBusBlockHeight).toBe(0);
    expect(report.manifest.certifiedDomainsCount).toBe(0);
    expect(report.manifest.proofCasesCompleted).toBe(0);
  });
});
