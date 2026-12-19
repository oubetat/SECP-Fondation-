/**
 * SECP Industrial OS v2 — Legacy Evidence Verification Fail-Closed Parity Tests
 * Mission: SECP-LEGACY-EVIDENCE-VERIFICATION-FAIL-CLOSED-PARITY-001
 *
 * NOTE: Test trust authorities in this file use ephemeral in-process ECDSA key pairs
 * solely to exercise positive verifier contracts. They do NOT represent production PKI/KMS/HSM.
 */

import { describe, it, expect } from 'vitest';
import * as crypto from 'crypto';
import { EvidenceBus } from '../../industrial-os/evidence-bus/EvidenceBus';
import { EvidenceVerifier } from '../../industrial-os/evidence-bus/EvidenceVerifier';
import { HardAcceptanceGate157 } from '../../industrial-os/evidence-bus/HardAcceptanceGate157';
import {
  EvidenceVerificationEngine as EnterpriseTrustEvidenceVerificationEngine,
  TrustAuthorityVerifier
} from '../../enterprise-trust/EvidenceVerificationEngine';
import { TrustEvidence } from '../../enterprise-trust/EnterpriseTrustTypes';
import { HardAcceptanceGate350 } from '../../certification/HardAcceptanceGate350';
import { createRealGate350NodeBindings } from '../../certification/Gate350RealNodeBindings';
import {
  CertificationMaturityLevel,
  ProductionCertificationVerdict
} from '../../certification/SECPProductionCertificationTypes';

function createValidTrustEvidence(overrides?: Partial<TrustEvidence>): {
  evidence: TrustEvidence;
  expectedHash: string;
} {
  const payload = JSON.stringify({ artifact: 'TEST-PART-001', rev: 'A' });
  const digest = crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
  const evidence: TrustEvidence = {
    id: 'TEV-PARITY-001',
    type: 'VERIFICATION_RECORD',
    source: 'SECP-TEST-PRODUCER',
    contentHash: digest,
    metadata: { scope: 'test-only' },
    timestamp: new Date(Date.now() - 5_000).toISOString(),
    ...overrides
  };
  return { evidence, expectedHash: digest };
}

function createEphemeralTestAuthority(): {
  authority: TrustAuthorityVerifier;
  sign: (evidence: TrustEvidence) => string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const sign = (evidence: TrustEvidence) => {
    const message = `${evidence.id}|${evidence.type}|${evidence.source}|${evidence.contentHash}|${evidence.timestamp}`;
    return crypto.sign('sha256', Buffer.from(message, 'utf8'), privateKey).toString('hex');
  };
  const authority: TrustAuthorityVerifier = {
    verify(evidence, expectedHash) {
      const sig = typeof evidence.metadata?.testSignatureHex === 'string'
        ? evidence.metadata.testSignatureHex
        : '';
      if (!sig || evidence.contentHash.toLowerCase() !== expectedHash.toLowerCase()) {
        return { valid: false, verdict: 'FAIL', authorityId: 'EPHEMERAL-TEST-ECDSA', reason: 'Missing or invalid test signature' };
      }
      const message = `${evidence.id}|${evidence.type}|${evidence.source}|${evidence.contentHash}|${evidence.timestamp}`;
      const ok = crypto.verify(
        'sha256',
        Buffer.from(message, 'utf8'),
        publicKey,
        Buffer.from(sig, 'hex')
      );
      return ok
        ? { valid: true, verdict: 'PASS', authorityId: 'EPHEMERAL-TEST-ECDSA' }
        : { valid: false, verdict: 'FAIL', authorityId: 'EPHEMERAL-TEST-ECDSA', reason: 'ECDSA signature mismatch' };
    }
  };
  return { authority, sign };
}

describe('SECP-LEGACY-EVIDENCE-VERIFICATION-FAIL-CLOSED-PARITY-001', () => {
  it('1. Disabled parent verification cannot grant verified parent status (UNVERIFIED, valid=false)', () => {
    const bus = new EvidenceBus();
    const parent = bus.publishSync({
      evidenceType: 'GEOMETRY_EVIDENCE',
      sourceCapability: 'capability:cad.geometry.engine',
      sourceOperation: 'createPart',
      correlationId: 'CORR-PARENT-001',
      payload: { step: 1 }
    });
    const child = bus.publishSync({
      evidenceType: 'MESH_EVIDENCE',
      sourceCapability: 'capability:fem.mesher',
      sourceOperation: 'meshPart',
      correlationId: 'CORR-PARENT-001',
      parentEvidenceId: parent.evidenceId,
      payload: { step: 2 }
    });

    // Root envelope (no parent) preserves legitimate NOT_APPLICABLE semantics
    const rootResult = EvidenceVerifier.verify(parent);
    expect(rootResult.valid).toBe(true);
    expect(rootResult.parentLinkStatus).toBe('NOT_APPLICABLE');
    expect(rootResult.parentEvidenceValid).toBeUndefined();

    // Child envelope with disabled parent verification -> MUST NOT be marked verified
    const skippedResult = EvidenceVerifier.verify(child, { verifyParentExistence: false });
    expect(skippedResult.valid).toBe(false);
    expect(skippedResult.verificationState).toBe('UNVERIFIED');
    expect(skippedResult.parentLinkStatus).toBe('UNVERIFIED');
    expect(skippedResult.parentEvidenceValid).toBeUndefined();
    const parentCheck = skippedResult.checks.find(c => c.checkId === 'CHK-PARENT-LINK');
    expect(parentCheck?.status).toBe('UNPROVEN');

    // Child envelope with omitted options -> MUST ALSO remain UNVERIFIED
    const omittedResult = bus.verify(child);
    expect(omittedResult.valid).toBe(false);
    expect(omittedResult.parentLinkStatus).toBe('UNVERIFIED');

    // Child envelope with real resolver finding parent -> VERIFIED
    const verifiedResult = bus.verify(child, {
      verifyParentExistence: true,
      parentResolver: (id) => bus.getStorage().find(e => e.evidenceId === id)
    });
    expect(verifiedResult.valid).toBe(true);
    expect(verifiedResult.parentLinkStatus).toBe('VERIFIED');
    expect(verifiedResult.parentEvidenceValid).toBe(true);

    // Child envelope with real resolver missing parent -> INVALID
    const missingResult = bus.verify(child, {
      verifyParentExistence: true,
      parentResolver: () => undefined
    });
    expect(missingResult.valid).toBe(false);
    expect(missingResult.verificationState).toBe('REJECTED');
    expect(missingResult.parentLinkStatus).toBe('INVALID');
    expect(missingResult.parentEvidenceValid).toBe(false);
  });

  it('2. Missing or empty expectedHash cannot produce PASS in enterprise-trust engine', () => {
    const { evidence } = createValidTrustEvidence({ contentHash: '' });
    const emptyExpected = EnterpriseTrustEvidenceVerificationEngine.verifyDetailed(evidence, '');
    expect(emptyExpected.valid).toBe(false);
    expect(emptyExpected.verdict).toBe('INVALID');
    expect(EnterpriseTrustEvidenceVerificationEngine.verify(evidence, '')).toBe(false);

    const { evidence: validEv } = createValidTrustEvidence();
    const missingExpected = EnterpriseTrustEvidenceVerificationEngine.verifyDetailed(validEv, '   ');
    expect(missingExpected.valid).toBe(false);
    expect(missingExpected.verdict).toBe('INVALID');
  });

  it('3. Malformed hashes are rejected as INVALID', () => {
    const { evidence } = createValidTrustEvidence({ contentHash: 'not-a-sha256-hash' });
    const res = EnterpriseTrustEvidenceVerificationEngine.verifyDetailed(evidence, 'not-a-sha256-hash');
    expect(res.valid).toBe(false);
    expect(res.verdict).toBe('INVALID');
    expect(res.hashMatch).toBe(false);

    const { evidence: goodEv } = createValidTrustEvidence();
    const badExpected = EnterpriseTrustEvidenceVerificationEngine.verifyDetailed(goodEv, 'abcd1234');
    expect(badExpected.valid).toBe(false);
    expect(badExpected.verdict).toBe('INVALID');
  });

  it('4. UNPROVEN status on evidence cannot grant trust even with valid hash and authority', () => {
    const { authority, sign } = createEphemeralTestAuthority();
    const base = createValidTrustEvidence();
    const ev: TrustEvidence = {
      ...base.evidence,
      metadata: { status: 'UNPROVEN' }
    };
    ev.metadata.testSignatureHex = sign(ev);

    const res = EnterpriseTrustEvidenceVerificationEngine.verifyDetailed(ev, base.expectedHash, {
      trustAuthority: authority
    });
    expect(res.valid).toBe(false);
    expect(res.verdict).toBe('UNPROVEN');
    expect(res.trustAuthorityVerified).toBe(false);
  });

  it('5. Missing trust authority remains UNPROVEN and boolean verify returns false', () => {
    const { evidence, expectedHash } = createValidTrustEvidence();
    const res = EnterpriseTrustEvidenceVerificationEngine.verifyDetailed(evidence, expectedHash);
    expect(res.valid).toBe(false);
    expect(res.verdict).toBe('UNPROVEN');
    expect(res.hashMatch).toBe(true);
    expect(res.timestampValid).toBe(true);
    expect(res.trustAuthorityVerified).toBe(false);
    expect(EnterpriseTrustEvidenceVerificationEngine.verify(evidence, expectedHash)).toBe(false);
  });

  it('6. Invalid or missing timestamps are rejected as INVALID', () => {
    const { evidence: badTs, expectedHash: h1 } = createValidTrustEvidence({ timestamp: 'NOT_A_DATE' });
    const resBad = EnterpriseTrustEvidenceVerificationEngine.verifyDetailed(badTs, h1);
    expect(resBad.valid).toBe(false);
    expect(resBad.verdict).toBe('INVALID');
    expect(resBad.timestampValid).toBe(false);

    const { evidence: emptyTs, expectedHash: h2 } = createValidTrustEvidence({ timestamp: '' });
    const resEmpty = EnterpriseTrustEvidenceVerificationEngine.verifyDetailed(emptyTs, h2);
    expect(resEmpty.valid).toBe(false);
    expect(resEmpty.verdict).toBe('INVALID');
  });

  it('7. Future and stale timestamps cannot bypass freshness policy', () => {
    const nowMs = Date.now();
    const { evidence: futureEv, expectedHash: h1 } = createValidTrustEvidence({
      timestamp: new Date(nowMs + 60_000).toISOString()
    });
    const resFuture = EnterpriseTrustEvidenceVerificationEngine.verifyDetailed(futureEv, h1, { nowMs });
    expect(resFuture.valid).toBe(false);
    expect(resFuture.verdict).toBe('FAIL');
    expect(resFuture.timestampValid).toBe(false);

    const { evidence: staleEv, expectedHash: h2 } = createValidTrustEvidence({
      timestamp: new Date(nowMs - 120_000).toISOString()
    });
    const resStale = EnterpriseTrustEvidenceVerificationEngine.verifyDetailed(staleEv, h2, {
      nowMs,
      maxAgeMs: 30_000
    });
    expect(resStale.valid).toBe(false);
    expect(resStale.verdict).toBe('FAIL');
    expect(resStale.timestampValid).toBe(false);
  });

  it('8. Contradictory trust authority status and validity fields produce INVALID', () => {
    const { evidence, expectedHash } = createValidTrustEvidence();
    const contradictoryAuthority: TrustAuthorityVerifier = {
      verify: () => ({ valid: true, verdict: 'UNPROVEN', authorityId: 'CONTRADICTORY-TEST' })
    };
    const res1 = EnterpriseTrustEvidenceVerificationEngine.verifyDetailed(evidence, expectedHash, {
      trustAuthority: contradictoryAuthority
    });
    expect(res1.valid).toBe(false);
    expect(res1.verdict).toBe('INVALID');
    expect(res1.trustAuthorityVerified).toBe(false);

    const inverseAuthority: TrustAuthorityVerifier = {
      verify: () => ({ valid: false, verdict: 'PASS', authorityId: 'CONTRADICTORY-TEST' })
    };
    const res2 = EnterpriseTrustEvidenceVerificationEngine.verifyDetailed(evidence, expectedHash, {
      trustAuthority: inverseAuthority
    });
    expect(res2.valid).toBe(false);
    expect(res2.verdict).toBe('INVALID');
    expect(res2.trustAuthorityVerified).toBe(false);
  });

  it('9. No downstream caller can authorize certification from skipped parent verification', async () => {
    const bus = EvidenceBus.getInstance();
    const priorLen = bus.getStorage().length;
    const p = bus.publishSync({
      evidenceType: 'GEOMETRY_EVIDENCE',
      sourceCapability: 'capability:cad.geometry.engine',
      sourceOperation: 'seedParent',
      correlationId: 'CORR-GATE350-SKIPPED',
      payload: { idx: 1 }
    });
    bus.publishSync({
      evidenceType: 'MESH_EVIDENCE',
      sourceCapability: 'capability:fem.mesher',
      sourceOperation: 'seedChild',
      correlationId: 'CORR-GATE350-SKIPPED',
      parentEvidenceId: p.evidenceId,
      payload: { idx: 2 }
    });

    const gate = HardAcceptanceGate350.getInstance();
    const bindings = createRealGate350NodeBindings();
    const report = await gate.executeWithBindings({
      bindings,
      context: {
        canonicalRevision: 'UNAVAILABLE',
        artifactHash: 'UNAVAILABLE',
        evaluatedAtMs: Date.now(),
        maxEvidenceAgeMs: 60_000,
        authorizedVerifierIds: new Set(bindings.map(b => b.verifierId)),
        hasValidTrustVerification: false,
        openCriticalRisksCount: 2
      }
    });

    expect(bus.getStorage().length).toBeGreaterThanOrEqual(priorLen + 2);
    expect(report.passed).toBe(false);
    expect(report.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
    expect(report.maturityTier).toBe(CertificationMaturityLevel.LEVEL_0);
    expect(report.passedChecks).toBe(0);
    const busCheck = report.results.find(c => c.id === 'PATCH350_EvidenceBusQualification');
    expect(busCheck?.status).toBe('INVALID');
  });

  it('10. Canonical valid evidence remains accepted under a genuine test ECDSA verifier', () => {
    const { authority, sign } = createEphemeralTestAuthority();
    const { evidence, expectedHash } = createValidTrustEvidence();
    evidence.metadata.testSignatureHex = sign(evidence);

    const res = EnterpriseTrustEvidenceVerificationEngine.verifyDetailed(evidence, expectedHash, {
      trustAuthority: authority,
      maxAgeMs: 60_000
    });
    expect(res.valid).toBe(true);
    expect(res.verdict).toBe('PASS');
    expect(res.hashMatch).toBe(true);
    expect(res.timestampValid).toBe(true);
    expect(res.trustAuthorityVerified).toBe(true);
    expect(res.authorityId).toBe('EPHEMERAL-TEST-ECDSA');
    expect(EnterpriseTrustEvidenceVerificationEngine.verify(evidence, expectedHash, {
      trustAuthority: authority,
      maxAgeMs: 60_000
    })).toBe(true);
  });

  it('11. HardAcceptanceGate157 passes with real parent resolution for chained envelopes', async () => {
    const bus = new EvidenceBus();
    const result = await HardAcceptanceGate157.evaluate(bus);
    expect(result.verdict).toBe('PASS');
    expect(result.checks.cryptographicIntegrityValid).toBe(true);
    expect(result.checks.hashChainingValid).toBe(true);
  });
});
