/**
 * SECP Industrial OS v2 — Evidence Verification Fail-Closed Remediation Tests
 * Mission: SECP-EVIDENCE-VERIFICATION-UNPROVEN-FAIL-CLOSED-REMEDIATION-001
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import * as crypto from 'crypto';
import { EvidenceVerificationEngine } from '../EvidenceVerificationEngine';
import { EngineeringEvidenceFactory } from '../EngineeringEvidence';
import { EngineeringEvidence } from '../EngineeringEvidenceTypes';
import { EngineeringIdentityFactory } from '../../identity/EngineeringIdentityFactory';
import { EngineeringObjectType } from '../../identity/CanonicalEngineeringIdentity';
import { TamperEvidenceVerifier } from '../../verification/TamperEvidenceVerifier';
import { CanonicalSerializer } from '../../serialization/CanonicalSerializer';
import { ProvenanceGraphBuilder } from '../../provenance/ProvenanceGraphBuilder';
import { ProvenanceGraphVerifier } from '../../provenance/ProvenanceGraphVerifier';
import { EvidenceBus } from '../../industrial-os/evidence-bus/EvidenceBus';
import { EvidenceVerifier } from '../../industrial-os/evidence-bus/EvidenceVerifier';
import { HardAcceptanceGate350 } from '../../certification/HardAcceptanceGate350';
import { createRealGate350NodeBindings } from '../../certification/Gate350RealNodeBindings';
import {
  CertificationMaturityLevel,
  ProductionCertificationVerdict
} from '../../certification/SECPProductionCertificationTypes';

afterEach(() => {
  vi.restoreAllMocks();
});

function createArtifact() {
  return {
    artifactId: 'SECP:GEOMETRY:UNPROVEN-TEST-001',
    name: 'Fail-Closed Evidence Bracket',
    version: '1.0.0',
    thicknessMm: 10
  };
}

function createEvidenceFor(artifact: ReturnType<typeof createArtifact>, overrides?: Partial<EngineeringEvidence>): EngineeringEvidence {
  const artHash = crypto
    .createHash('sha256')
    .update(CanonicalSerializer.serialize(artifact).canonicalString, 'utf8')
    .digest('hex');

  const artId = EngineeringIdentityFactory.createIdentity(
    {
      objectType: EngineeringObjectType.GEOMETRY,
      projectId: 'PRJ-FAIL-CLOSED-EVID',
      revisionId: 'rev-01',
      createdBy: 'system',
      seed: 'seed-01'
    },
    {}
  );

  const base: any = {
    evidenceId: 'EV-FAIL-CLOSED-001',
    evidenceType: 'DESIGN',
    schemaVersion: '1.0.0',
    subject: { identityId: artId.identityId, identityType: artId.objectType },
    artifact: { artifactId: artifact.artifactId, artifactType: 'GEOMETRY', canonicalHash: artHash, version: '1.0.0' },
    provenance: { producer: { type: 'ENGINE', id: 'SECP-TEST-ENGINE' } },
    canonicalization: { serializer: 'PATCH-009', version: '1.0.0', canonicalHash: '' },
    integrity: { hashAlgorithm: 'SHA-256', canonicalHash: '', integrityStatus: 'INTACT' },
    verification: { verdict: 'PASS', checks: [{ checkId: 'C1', name: 'HASH', status: 'PASS' }] },
    claims: [{ claimId: 'CL1', statement: 'Test claim', claimType: 'IDENTITY', supportedBy: ['C1'] }],
    createdAt: '2026-08-18T08:00:00Z',
    ...overrides
  };

  const h = EngineeringEvidenceFactory.computeEvidenceHash(base);
  base.canonicalization = { ...base.canonicalization, canonicalHash: overrides?.canonicalization?.canonicalHash ?? h };
  base.integrity = { ...base.integrity, canonicalHash: overrides?.integrity?.canonicalHash ?? h };
  return EngineeringEvidenceFactory.createEvidence(base);
}

describe('SECP-EVIDENCE-VERIFICATION-UNPROVEN-FAIL-CLOSED-REMEDIATION-001', () => {
  it('1. UNPROVEN evidence cannot be accepted as valid', () => {
    const ev = createEvidenceFor(createArtifact());
    const result = EvidenceVerificationEngine.verifyEvidence(ev);

    expect(result.verdict).toBe('UNPROVEN');
    expect(result.valid).toBe(false);
    expect(result.checks.signature.status).toBe('UNPROVEN');
    expect(result.checks.origin.status).toBe('UNPROVEN');
  });

  it('2. Missing verifier (signature/origin unimplemented) cannot grant trust', () => {
    const ev = createEvidenceFor(createArtifact());
    const result = EvidenceVerificationEngine.verifyEvidence(ev);

    expect(result.valid).toBe(false);
    expect(result.verdict).not.toBe('PASS');
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it('3. Missing evidence digest cannot grant trust', () => {
    const ev = createEvidenceFor(createArtifact(), {
      canonicalization: { serializer: 'PATCH-009', version: '1.0.0', canonicalHash: '' }
    });
    const result = EvidenceVerificationEngine.verifyEvidence(ev);

    expect(result.checks.hash.status).toBe('UNPROVEN');
    expect(result.valid).toBe(false);
    expect(result.verdict).toBe('UNPROVEN');
  });

  it('4. Invalid digest is rejected as FAIL and valid=false', () => {
    const ev = createEvidenceFor(createArtifact(), {
      canonicalization: { serializer: 'PATCH-009', version: '1.0.0', canonicalHash: '0'.repeat(64) }
    });
    const result = EvidenceVerificationEngine.verifyEvidence(ev);

    expect(result.checks.hash.status).toBe('FAIL');
    expect(result.valid).toBe(false);
    expect(result.verdict).toBe('FAIL');
  });

  it('5. Contradictory status and validity fields produce INVALID in TamperEvidenceVerifier', () => {
    const artifact = createArtifact();
    const ev = createEvidenceFor(artifact);

    vi.spyOn(EvidenceVerificationEngine, 'verifyEvidence').mockReturnValue({
      valid: true,
      evidenceId: ev.evidenceId,
      verdict: 'UNPROVEN',
      checks: {
        hash: { status: 'PASS', executed: true, reason: 'ok' },
        signature: { status: 'UNPROVEN', executed: false, reason: 'missing' },
        origin: { status: 'UNPROVEN', executed: true, reason: 'missing' },
        version: { status: 'PASS', executed: true, reason: 'ok' },
        timestamp: { status: 'PASS', executed: true, reason: 'ok' },
        dependencies: { status: 'PASS', executed: true, reason: 'ok' }
      },
      verifiedAt: new Date().toISOString(),
      verifierVersion: '1.0.0',
      errors: [],
      warnings: ['unproven']
    });

    const tamperRes = TamperEvidenceVerifier.verifyArtifact(artifact, { trustedEvidence: ev });
    expect(tamperRes.evidenceValid).toBe(false);
    expect(tamperRes.verdict).toBe('INVALID');
  });

  it('6. Valid PASS with valid=true from authoritative verification remains accepted (isolated contract check)', () => {
    const artifact = createArtifact();
    const ev = createEvidenceFor(artifact);

    vi.spyOn(EvidenceVerificationEngine, 'verifyEvidence').mockReturnValue({
      valid: true,
      evidenceId: ev.evidenceId,
      verdict: 'PASS',
      checks: {
        hash: { status: 'PASS', executed: true, reason: 'ok' },
        signature: { status: 'PASS', executed: true, reason: 'contract-test-only' },
        origin: { status: 'PASS', executed: true, reason: 'contract-test-only' },
        version: { status: 'PASS', executed: true, reason: 'ok' },
        timestamp: { status: 'PASS', executed: true, reason: 'ok' },
        dependencies: { status: 'PASS', executed: true, reason: 'ok' }
      },
      verifiedAt: new Date().toISOString(),
      verifierVersion: '1.0.0',
      errors: [],
      warnings: []
    });

    const tamperRes = TamperEvidenceVerifier.verifyArtifact(artifact, { trustedEvidence: ev });
    expect(tamperRes.evidenceValid).toBe(true);
    expect(tamperRes.hashMatch).toBe(true);
    expect(tamperRes.verdict).toBe('PASS');
  });

  it('7. FAIL remains rejected with valid=false and null/malformed evidence returns INVALID', () => {
    const ev = createEvidenceFor(createArtifact());
    const tampered = { ...ev, evidenceType: 'SIMULATION' as any };
    const failRes = EvidenceVerificationEngine.verifyEvidence(tampered);

    expect(failRes.verdict).toBe('FAIL');
    expect(failRes.valid).toBe(false);

    const nullRes = EvidenceVerificationEngine.verifyEvidence(null as any);
    expect(nullRes.verdict).toBe('INVALID');
    expect(nullRes.valid).toBe(false);
  });

  it('8. Legacy UNPROVEN evidence cannot authorize TamperEvidenceVerifier or ProvenanceGraphVerifier PASS', () => {
    const artifact = createArtifact();
    const ev = createEvidenceFor(artifact);

    const tamperRes = TamperEvidenceVerifier.verifyArtifact(artifact, { trustedEvidence: ev });
    expect(tamperRes.evidenceValid).toBe(false);
    expect(tamperRes.verdict).toBe('UNPROVEN');

    const builder = new ProvenanceGraphBuilder();
    builder.addNode({
      type: 'GEOMETRY',
      engineeringIdentityId: 'SECP:IDENTITY:UNPROVEN-001',
      canonicalHash: ev.artifact.canonicalHash,
      version: '1.0.0',
      evidenceRefs: [ev.evidenceId]
    });
    const graph = builder.build();
    const store = new Map([[ev.evidenceId, ev]]);

    const provRes = ProvenanceGraphVerifier.verifyGraph(graph, store);
    expect(provRes.status).toBe('UNPROVEN');
    expect(provRes.missingEvidence.some(e => e.includes(ev.evidenceId) && e.includes('UNPROVEN'))).toBe(true);
  });

  it('9. EvidenceBus records cannot bypass verification when tampered', () => {
    const bus = new EvidenceBus();
    const envelope = bus.publishSync({
      evidenceType: 'VERIFICATION_EVIDENCE',
      sourceCapability: 'capability:cad.geometry.engine',
      sourceOperation: 'TEST_OP',
      correlationId: 'CORR-FAIL-CLOSED-001',
      payload: { result: 'INITIAL' }
    });

    const cleanCheck = EvidenceVerifier.verify(envelope);
    expect(cleanCheck.valid).toBe(true);

    const tamperedEnvelope = {
      ...envelope,
      payload: { result: 'TAMPERED' }
    };
    const tamperedCheck = EvidenceVerifier.verify(tamperedEnvelope as any);
    expect(tamperedCheck.valid).toBe(false);
    expect(tamperedCheck.payloadHashMatch).toBe(false);
  });

  it('10. Gate 350 integration remains fail-closed after EvidenceVerificationEngine remediation', async () => {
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

    expect(report.passed).toBe(false);
    expect(report.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
    expect(report.maturityTier).toBe(CertificationMaturityLevel.LEVEL_0);
    expect(report.passedChecks).toBe(0);
    expect(report.unprovenChecks).toBe(53);
  });
});
