/**
 * SECP Industrial OS v2 — Adversarial Canonical Trust Integration & Bypass Audit Suite
 *
 * Mission: SECP-TRUST-AUTHORITY-CANONICAL-INTEGRATION-AND-BYPASS-AUDIT-001
 *
 * Covers:
 * - All 10 Section 3 adversarial bypass scenarios across canonical & downstream consumers
 * - Section 4 key lifecycle invariants consistently across EvidenceVerificationEngine,
 *   EvidenceSignatureVerifier, EvidenceOriginVerifier, TamperEvidenceVerifier,
 *   ProvenanceGraphVerifier, EvidenceBus, and HardAcceptanceGate350
 */

import * as crypto from 'crypto';
import { describe, it, expect, beforeEach } from 'vitest';
import { EngineeringEvidenceFactory } from '../../evidence/EngineeringEvidence';
import { EvidenceVerificationEngine } from '../../evidence/EvidenceVerificationEngine';
import { EvidenceSignatureVerifier } from '../../evidence/EvidenceSignatureVerifier';
import { EvidenceOriginVerifier } from '../../evidence/EvidenceOriginVerifier';
import type { EngineeringEvidence, EngineeringEvidenceType } from '../../evidence/EngineeringEvidenceTypes';
import { TamperEvidenceVerifier } from '../../verification/TamperEvidenceVerifier';
import { CanonicalSerializer } from '../../serialization/CanonicalSerializer';
import { ProvenanceGraph } from '../../provenance/ProvenanceGraph';
import { ProvenanceGraphSerializer } from '../../provenance/ProvenanceGraphSerializer';
import { ProvenanceGraphVerifier } from '../../provenance/ProvenanceGraphVerifier';
import { EvidenceBus } from '../../industrial-os/evidence-bus/EvidenceBus';
import { EvidenceEnvelopeFactory } from '../../industrial-os/evidence-bus/EvidenceEnvelopeFactory';
import { EvidenceVerifier } from '../../industrial-os/evidence-bus/EvidenceVerifier';
import { HardAcceptanceGate350, type Gate350CheckBinding, type Gate350ExecutionContext, type Gate350RegistryItem } from '../../certification/HardAcceptanceGate350';
import { createRealGate350NodeBindings } from '../../certification/Gate350RealNodeBindings';
import {
  ProductionCertificationVerdict,
  CertificationMaturityLevel
} from '../../certification/SECPProductionCertificationTypes';
import {
  TrustedProducerAuthority,
  UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY,
  computePublicKeyFingerprintSha256,
  signEvidenceWithPrivateKey
} from '../TrustedProducerAuthority';
import type { AllowedProducerAlgorithm, EvidenceTrustAuthorityPort } from '../TrustedProducerAuthorityTypes';

interface EphemeralKeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
  fingerprintSha256: string;
}

function generateEphemeralKey(algorithm: AllowedProducerAlgorithm): EphemeralKeyPair {
  if (algorithm === 'ED25519') {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    return {
      publicKeyPem,
      privateKeyPem,
      fingerprintSha256: computePublicKeyFingerprintSha256(publicKeyPem)
    };
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return {
    publicKeyPem,
    privateKeyPem,
    fingerprintSha256: computePublicKeyFingerprintSha256(publicKeyPem)
  };
}

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function buildCanonicalArtifactAndEvidence(overrides?: {
  evidenceId?: string;
  evidenceType?: EngineeringEvidenceType;
  producerId?: string;
  producerType?: EngineeringEvidence['provenance']['producer']['type'];
  createdAt?: string;
  metadata?: Record<string, unknown>;
}) {
  const artifact = {
    artifactId: 'ART-CANON-001',
    engineeringIdentityId: 'ID-SUBJ-CANON-001',
    geometryRevision: 'REV-CANON-1',
    toleranceMm: 0.001
  };
  const serialized = CanonicalSerializer.serialize(artifact);
  const artifactHash = sha256Hex(serialized.canonicalString);
  const evidenceId = overrides?.evidenceId ?? 'EVID-BYPASS-AUDIT-001';
  const evidenceType = overrides?.evidenceType ?? 'VERIFICATION';
  const producerId = overrides?.producerId ?? 'PRODUCER-ALPHA';
  const producerType = overrides?.producerType ?? 'VERIFIER';
  const createdAt = overrides?.createdAt ?? '2026-06-15T12:00:00.000Z';

  const draft: Partial<EngineeringEvidence> = {
    evidenceId,
    evidenceType,
    schemaVersion: '1.0.0',
    subject: {
      identityId: 'ID-SUBJ-CANON-001',
      identityType: 'COMPONENT',
      revision: 'REV-CANON-1'
    },
    artifact: {
      artifactId: artifact.artifactId,
      artifactType: 'VERIFICATION_REPORT',
      canonicalHash: artifactHash
    },
    provenance: {
      producer: {
        type: producerType,
        id: producerId,
        version: '1.0.0'
      },
      runtime: {
        environment: 'TEST_ONLY'
      }
    },
    verification: {
      verdict: 'PASS',
      verifierId: producerId,
      verifierVersion: '1.0.0',
      verifiedAt: createdAt,
      checks: [
        {
          checkId: 'CHK-1',
          name: 'canonical-hash-check',
          status: 'PASS'
        }
      ]
    },
    claims: [
      {
        claimId: 'CLM-1',
        statement: 'Canonical artifact verified',
        claimType: 'INTEGRITY',
        supportedBy: [artifact.artifactId]
      }
    ],
    createdAt,
    metadata: overrides?.metadata
  };

  const canonicalHash = EngineeringEvidenceFactory.computeEvidenceHash(draft);
  const unsigned = EngineeringEvidenceFactory.createEvidence({
    ...draft,
    canonicalization: {
      serializer: 'CanonicalSerializer',
      version: '1.0.0',
      canonicalHash
    },
    integrity: {
      hashAlgorithm: 'SHA-256',
      canonicalHash,
      integrityStatus: 'INTACT'
    }
  });

  return { artifact, artifactHash, unsigned };
}

function attachSignature(
  evidence: EngineeringEvidence,
  signature: EngineeringEvidence['signature']
): EngineeringEvidence {
  return EngineeringEvidenceFactory.createEvidence({
    ...evidence,
    signature
  });
}

describe('SECP Canonical Trust Authority Integration & Bypass Audit', () => {
  const validFrom = '2026-01-01T00:00:00.000Z';
  const validUntil = '2027-01-01T00:00:00.000Z';
  const signedAt = '2026-06-15T12:00:00.000Z';
  const evalTimeMs = Date.parse('2026-06-15T12:30:00.000Z');

  let ecdsaKey1: EphemeralKeyPair;
  let ecdsaKey2: EphemeralKeyPair;
  let edKey: EphemeralKeyPair;

  beforeEach(() => {
    ecdsaKey1 = generateEphemeralKey('ECDSA-P256-SHA256');
    ecdsaKey2 = generateEphemeralKey('ECDSA-P256-SHA256');
    edKey = generateEphemeralKey('ED25519');
  });

  // =========================================================================
  // SECTION 3 — ALL 10 MANDATORY BYPASS SCENARIOS
  // =========================================================================

  it('Bypass 1: Legacy caller-asserted isTrustedSourceVerified=true raw hash bypass is blocked in TamperEvidenceVerifier', () => {
    const { artifact, artifactHash } = buildCanonicalArtifactAndEvidence();

    const result = TamperEvidenceVerifier.verifyArtifact(artifact, {
      trustedExpectedHash: artifactHash,
      isTrustedSourceVerified: true
    });

    expect(result.verdict).toBe('UNPROVEN');
    expect(result.evidenceValid).toBe(false);
    expect(result.evidencePresent).toBe(false);
    expect(result.reasons.join(' ')).toMatch(/Unauthenticated caller-supplied hash rejected/);
  });

  it('Bypass 2: EvidenceVerificationEngine called without trust configuration stays fail-closed UNPROVEN across standard and production paths', () => {
    const { unsigned } = buildCanonicalArtifactAndEvidence();
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKey1.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ECDSA-1',
      signedAt
    });
    const signed = attachSignature(unsigned, sig);

    const stdRes = EvidenceVerificationEngine.verifyEvidence(signed);
    expect(stdRes.valid).toBe(false);
    expect(stdRes.verdict).toBe('UNPROVEN');
    expect(stdRes.isProductionAuthoritative).toBe(false);
    expect(stdRes.trustBackendStatus).toBe('UNAVAILABLE');

    const prodRes = EvidenceVerificationEngine.verifyProductionEvidence(signed);
    expect(prodRes.valid).toBe(false);
    expect(prodRes.verdict).toBe('UNPROVEN');
    expect(prodRes.isProductionAuthoritative).toBe(false);
    expect(prodRes.trustBackendStatus).toBe('UNAVAILABLE');
  });

  it('Bypass 3: TEST_ONLY trust authority is blocked from production verification paths (Engine, Verifiers, TamperVerifier, ProvenanceVerifier, Gate350)', async () => {
    const testAuthority = TrustedProducerAuthority.createEphemeralTestAuthority('TEST-ONLY-BYPASS-CHECK');
    testAuthority.registerProducer({
      producerId: 'PRODUCER-ALPHA',
      producerType: 'VERIFIER',
      allowedScopes: ['VERIFICATION'],
      status: 'ACTIVE',
      keys: [
        {
          keyId: 'KEY-ECDSA-1',
          publicKeyPem: ecdsaKey1.publicKeyPem,
          fingerprintSha256: ecdsaKey1.fingerprintSha256,
          allowedAlgorithms: ['ECDSA-P256-SHA256'],
          validFrom,
          validUntil,
          status: 'ACTIVE'
        }
      ]
    });

    const { artifact, artifactHash, unsigned } = buildCanonicalArtifactAndEvidence();
    const signed = attachSignature(
      unsigned,
      signEvidenceWithPrivateKey(unsigned, {
        privateKeyPem: ecdsaKey1.privateKeyPem,
        algorithm: 'ECDSA-P256-SHA256',
        publicKeyId: 'KEY-ECDSA-1',
        signedAt
      })
    );

    // Passes ONLY in explicit non-production TEST_ONLY mode
    const testModeRes = EvidenceVerificationEngine.verifyEvidence(signed, {
      trustAuthority: testAuthority,
      evaluationTimeMs: evalTimeMs
    });
    expect(testModeRes.valid).toBe(true);
    expect(testModeRes.isProductionAuthoritative).toBe(false);
    expect(testModeRes.trustBackendStatus).toBe('TEST_ONLY');

    // Rejected in ALL production enforcement entrypoints
    const prodRes = EvidenceVerificationEngine.verifyProductionEvidence(signed, {
      trustAuthority: testAuthority,
      evaluationTimeMs: evalTimeMs
    });
    expect(prodRes.valid).toBe(false);
    expect(prodRes.verdict).toBe('FAIL');
    expect(prodRes.checks.signature.status).toBe('FAIL');
    expect(prodRes.checks.origin.status).toBe('FAIL');
    expect(prodRes.isProductionAuthoritative).toBe(false);

    const directSigProd = EvidenceSignatureVerifier.verify(signed, {
      trustAuthority: testAuthority,
      requireProductionAuthority: true,
      evaluationTimeMs: evalTimeMs
    });
    expect(directSigProd.status).toBe('FAIL');

    const directOrigProd = EvidenceOriginVerifier.verify(signed, {
      trustAuthority: testAuthority,
      requireProductionAuthority: true
    });
    expect(directOrigProd.status).toBe('FAIL');

    // TamperEvidenceVerifier defaults requireProductionAuthority=true
    const tamperRes = TamperEvidenceVerifier.verifyArtifact(artifact, {
      trustedEvidence: signed,
      trustVerificationOptions: { trustAuthority: testAuthority, evaluationTimeMs: evalTimeMs }
    });
    expect(tamperRes.verdict).toBe('INVALID');
    expect(tamperRes.evidenceValid).toBe(false);

    // ProvenanceGraphVerifier defaults requireProductionAuthority=true
    const nodeHash = artifactHash;
    const nodeId = ProvenanceGraphSerializer.computeNodeId('ID-SUBJ-CANON-001', 'DESIGN', nodeHash, '1.0.0');
    const graph = new ProvenanceGraph([
      {
        id: nodeId,
        type: 'DESIGN',
        engineeringIdentityId: 'ID-SUBJ-CANON-001',
        canonicalHash: nodeHash,
        version: '1.0.0',
        createdAt: signedAt,
        evidenceRefs: [signed.evidenceId]
      }
    ]);
    const evStore = new Map<string, EngineeringEvidence>([[signed.evidenceId, signed]]);
    const provRes = ProvenanceGraphVerifier.verifyGraph(graph, evStore, {
      trustAuthority: testAuthority,
      evaluationTimeMs: evalTimeMs
    });
    expect(provRes.status).toBe('FAIL');

    // Gate350 rejects TEST_ONLY trust context even if hasValidTrustVerification=true
    const singleRegistry: Gate350RegistryItem[] = [
      { id: 'PATCH350_SecurityAudit', name: 'SecAudit', category: 'SECURITY', severity: 'CRITICAL', description: 'Sec' }
    ];
    const forgedBinding: Gate350CheckBinding = {
      checkId: 'PATCH350_SecurityAudit',
      verifierId: 'FORGED-VERIFIER',
      verifierVersion: '1.0.0',
      authoritySource: 'test',
      isProductionAuthoritative: true,
      execute: (ctx) => ({
        checkId: 'PATCH350_SecurityAudit',
        verifierId: 'FORGED-VERIFIER',
        verifierVersion: '1.0.0',
        canonicalRevision: ctx.canonicalRevision,
        artifactHash: ctx.artifactHash,
        status: 'PASS',
        executedAtMs: ctx.evaluatedAtMs,
        evidenceDigest: artifactHash,
        provenance: 'test',
        details: 'PASS'
      })
    };
    const gateReport = await HardAcceptanceGate350.getInstance().executeWithBindings({
      registryOverride: singleRegistry,
      bindings: [forgedBinding],
      context: {
        canonicalRevision: 'REV-CANON-1',
        artifactHash,
        evaluatedAtMs: evalTimeMs,
        maxEvidenceAgeMs: 60_000,
        authorizedVerifierIds: new Set(['FORGED-VERIFIER']),
        hasValidTrustVerification: true,
        trustBackendStatus: 'TEST_ONLY',
        isProductionAuthoritative: false,
        openCriticalRisksCount: 0
      }
    });
    expect(gateReport.passed).toBe(false);
    expect(gateReport.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
    expect(gateReport.maturityTier).toBe(CertificationMaturityLevel.LEVEL_0);
    expect(gateReport.results[0].status).toBe('INVALID');
  });

  it('Bypass 4: Duck-typed / plain-object producer registry substitution is rejected as INVALID across Engine, Verifiers, and EvidenceBus', () => {
    const { unsigned } = buildCanonicalArtifactAndEvidence();
    const signed = attachSignature(
      unsigned,
      signEvidenceWithPrivateKey(unsigned, {
        privateKeyPem: ecdsaKey1.privateKeyPem,
        algorithm: 'ECDSA-P256-SHA256',
        publicKeyId: 'KEY-ECDSA-1',
        signedAt
      })
    );

    const spoofedAuthority: EvidenceTrustAuthorityPort = {
      authorityId: 'SPOOFED-PROD-HSM',
      environment: 'PRODUCTION',
      backendStatus: 'PROVISIONED',
      isProductionAuthoritative: true,
      verifyOrigin: () => ({ status: 'PASS', executed: true, reason: 'spoofed pass' }),
      verifySignature: () => ({ status: 'PASS', executed: true, reason: 'spoofed pass' }),
      getStatus: () => ({
        authorityId: 'SPOOFED-PROD-HSM',
        environment: 'PRODUCTION',
        backendStatus: 'PROVISIONED',
        isProductionAuthoritative: true,
        producerCount: 1,
        activeKeyCount: 1,
        rotatedKeyCount: 0,
        revokedKeyCount: 0,
        reason: 'spoofed'
      })
    };

    const engineRes = EvidenceVerificationEngine.verifyProductionEvidence(signed, {
      trustAuthority: spoofedAuthority
    });
    expect(engineRes.valid).toBe(false);
    expect(engineRes.verdict).toBe('INVALID');
    expect(engineRes.checks.signature.status).toBe('INVALID');
    expect(engineRes.checks.origin.status).toBe('INVALID');
    expect(engineRes.isProductionAuthoritative).toBe(false);

    expect(EvidenceSignatureVerifier.verify(signed, { trustAuthority: spoofedAuthority }).status).toBe('INVALID');
    expect(EvidenceOriginVerifier.verify(signed, { trustAuthority: spoofedAuthority }).status).toBe('INVALID');

    const envelope = EvidenceEnvelopeFactory.createEnvelope(
      {
        evidenceType: 'VERIFICATION_EVIDENCE',
        sourceCapability: 'capability:security.auditor',
        sourceOperation: 'verify',
        producerId: 'PRODUCER-ALPHA',
        payload: { engineeringEvidence: signed }
      },
      1,
      1
    );
    const busRes = EvidenceVerifier.verify(envelope, {
      trustAuthority: spoofedAuthority,
      requireTrustedProducer: true
    });
    expect(busRes.valid).toBe(false);
    expect(busRes.trustVerified).toBe(false);
    expect(busRes.trustStatus).toBe('INVALID');
    expect(busRes.isProductionAuthoritative).toBe(false);
  });

  it('Bypass 5: Forged self-declared PRODUCTION+PROVISIONED / externalRootAnchorVerified constructor flags throw fail-closed and frozen authorities resist mutation', () => {
    expect(
      () =>
        new TrustedProducerAuthority({
          authorityId: 'FORGED-PROD-AUTH',
          environment: 'PRODUCTION',
          backendStatus: 'PROVISIONED',
          externalRootAnchorVerified: true
        })
    ).toThrow(/Security violation/);

    expect(
      () =>
        new TrustedProducerAuthority({
          authorityId: 'FORGED-EXT-ANCHOR',
          environment: 'PRODUCTION',
          backendStatus: 'UNAVAILABLE',
          externalRootAnchorVerified: true
        })
    ).toThrow(/Security violation/);

    const testAuth = TrustedProducerAuthority.createEphemeralTestAuthority('FROZEN-TEST-AUTH');
    expect(Object.isFrozen(testAuth)).toBe(true);
    expect(() => {
      (testAuth as unknown as Record<string, unknown>).backendStatus = 'PROVISIONED';
    }).toThrow(TypeError);
    expect(UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY.isProductionAuthoritative).toBe(false);
    expect(UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY.backendStatus).toBe('UNAVAILABLE');
  });

  it('Bypass 6: EvidenceBus cannot report canonical trust without TrustedProducerAuthority verification; verifyCanonicalTrust fails closed', () => {
    const bus = new EvidenceBus();
    const { unsigned } = buildCanonicalArtifactAndEvidence();
    const signed = attachSignature(
      unsigned,
      signEvidenceWithPrivateKey(unsigned, {
        privateKeyPem: ecdsaKey1.privateKeyPem,
        algorithm: 'ECDSA-P256-SHA256',
        publicKeyId: 'KEY-ECDSA-1',
        signedAt
      })
    );

    const env = bus.publishSync({
      evidenceType: 'VERIFICATION_EVIDENCE',
      sourceCapability: 'capability:security.auditor',
      sourceOperation: 'verify',
      producerId: 'PRODUCER-ALPHA',
      payload: { engineeringEvidence: signed }
    });

    const integrityOnly = bus.verify(env);
    expect(integrityOnly.integrityValid).toBe(true);
    expect(integrityOnly.trustVerified).toBe(false);
    expect(integrityOnly.trustStatus).toBe('UNPROVEN');
    expect(integrityOnly.isProductionAuthoritative).toBe(false);

    const canonicalProd = bus.verifyCanonicalTrust(env);
    expect(canonicalProd.valid).toBe(false);
    expect(canonicalProd.trustVerified).toBe(false);
    expect(canonicalProd.trustStatus).toBe('UNPROVEN');
    expect(canonicalProd.verificationState).toBe('UNVERIFIED');

    const testAuth = TrustedProducerAuthority.createEphemeralTestAuthority('BUS-TEST-AUTH');
    testAuth.registerProducer({
      producerId: 'PRODUCER-ALPHA',
      producerType: 'VERIFIER',
      allowedScopes: ['VERIFICATION'],
      status: 'ACTIVE',
      keys: [
        {
          keyId: 'KEY-ECDSA-1',
          publicKeyPem: ecdsaKey1.publicKeyPem,
          fingerprintSha256: ecdsaKey1.fingerprintSha256,
          allowedAlgorithms: ['ECDSA-P256-SHA256'],
          validFrom,
          validUntil,
          status: 'ACTIVE'
        }
      ]
    });

    const busTestAsProd = bus.verifyCanonicalTrust(env, {
      trustAuthority: testAuth,
      evaluationTimeMs: evalTimeMs
    });
    expect(busTestAsProd.valid).toBe(false);
    expect(busTestAsProd.trustVerified).toBe(false);
    expect(busTestAsProd.trustStatus).toBe('FAIL');

    const busTestAllowed = bus.verifyCanonicalTrust(env, {
      trustAuthority: testAuth,
      requireProductionAuthority: false,
      evaluationTimeMs: evalTimeMs
    });
    expect(busTestAllowed.valid).toBe(true);
    expect(busTestAllowed.trustVerified).toBe(true);
    expect(busTestAllowed.trustStatus).toBe('PASS');
    expect(busTestAllowed.isProductionAuthoritative).toBe(false);
  });

  it('Bypass 7: Gate350 rejects contradictory UNPROVEN/INVALID outputs claiming passed=true and stays NOT_CERTIFIED with real bindings', async () => {
    const registry: Gate350RegistryItem[] = [
      { id: 'CHK-CONTRA-1', name: 'Contra 1', category: 'SECURITY', severity: 'CRITICAL', description: 'Contra 1' },
      { id: 'CHK-CONTRA-2', name: 'Contra 2', category: 'SECURITY', severity: 'CRITICAL', description: 'Contra 2' }
    ];
    const hash = sha256Hex('contra-test');
    const context: Gate350ExecutionContext = {
      canonicalRevision: 'REV-1',
      artifactHash: hash,
      evaluatedAtMs: evalTimeMs,
      maxEvidenceAgeMs: 60_000,
      authorizedVerifierIds: new Set(['V1']),
      hasValidTrustVerification: true,
      openCriticalRisksCount: 0
    };

    const report = await HardAcceptanceGate350.getInstance().executeWithBindings({
      registryOverride: registry,
      context,
      bindings: [
        {
          checkId: 'CHK-CONTRA-1',
          verifierId: 'V1',
          verifierVersion: '1.0.0',
          authoritySource: 'test',
          isProductionAuthoritative: true,
          execute: () => ({
            checkId: 'CHK-CONTRA-1',
            verifierId: 'V1',
            verifierVersion: '1.0.0',
            canonicalRevision: 'REV-1',
            artifactHash: hash,
            status: 'UNPROVEN',
            passed: true,
            executedAtMs: evalTimeMs,
            evidenceDigest: '',
            provenance: 'test',
            details: 'Contradictory UNPROVEN + passed=true'
          })
        },
        {
          checkId: 'CHK-CONTRA-2',
          verifierId: 'V1',
          verifierVersion: '1.0.0',
          authoritySource: 'test',
          isProductionAuthoritative: true,
          execute: () => ({
            checkId: 'CHK-CONTRA-2',
            verifierId: 'V1',
            verifierVersion: '1.0.0',
            canonicalRevision: 'REV-1',
            artifactHash: hash,
            status: 'INVALID',
            passed: true,
            executedAtMs: evalTimeMs,
            evidenceDigest: '',
            provenance: 'test',
            details: 'Contradictory INVALID + passed=true'
          })
        }
      ]
    });

    expect(report.passed).toBe(false);
    expect(report.invalidChecks).toBe(2);
    expect(report.results.every(r => r.status === 'INVALID')).toBe(true);

    const realReport = await HardAcceptanceGate350.getInstance().executeWithBindings({
      bindings: createRealGate350NodeBindings(),
      context: {
        ...context,
        hasValidTrustVerification: false,
        trustBackendStatus: UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY.backendStatus,
        isProductionAuthoritative: UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY.isProductionAuthoritative
      }
    });
    expect(realReport.passed).toBe(false);
    expect(realReport.passedChecks).toBe(0);
    expect(realReport.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
  });

  it('Bypass 8: Verification results are frozen against caller UNPROVEN -> PASS mutation', () => {
    const { unsigned } = buildCanonicalArtifactAndEvidence();
    const res = EvidenceVerificationEngine.verifyProductionEvidence(unsigned);

    expect(res.verdict).toBe('UNPROVEN');
    expect(res.valid).toBe(false);
    expect(Object.isFrozen(res)).toBe(true);
    expect(Object.isFrozen(res.checks)).toBe(true);
    expect(() => {
      (res as unknown as Record<string, unknown>).verdict = 'PASS';
    }).toThrow(TypeError);
    expect(() => {
      (res as unknown as Record<string, unknown>).valid = true;
    }).toThrow(TypeError);

    const bus = new EvidenceBus();
    const env = bus.publishSync({
      evidenceType: 'VERIFICATION_EVIDENCE',
      sourceCapability: 'capability:security.auditor',
      sourceOperation: 'verify',
      payload: { summary: 'test' }
    });
    const busRes = bus.verifyCanonicalTrust(env);
    expect(Object.isFrozen(busRes)).toBe(true);
    expect(() => {
      (busRes as unknown as Record<string, unknown>).trustVerified = true;
    }).toThrow(TypeError);
  });

  it('Bypass 9: Revoked producer or key fails across canonical, EvidenceBus, TamperEvidenceVerifier, and ProvenanceGraphVerifier', () => {
    const auth = TrustedProducerAuthority.createEphemeralTestAuthority('REVOCATION-PROPAGATION');
    auth.registerProducer({
      producerId: 'PRODUCER-ALPHA',
      producerType: 'VERIFIER',
      allowedScopes: ['VERIFICATION'],
      status: 'ACTIVE',
      keys: [
        {
          keyId: 'KEY-ECDSA-1',
          publicKeyPem: ecdsaKey1.publicKeyPem,
          fingerprintSha256: ecdsaKey1.fingerprintSha256,
          allowedAlgorithms: ['ECDSA-P256-SHA256'],
          validFrom,
          validUntil,
          status: 'ACTIVE'
        }
      ]
    });

    const { artifact, artifactHash, unsigned } = buildCanonicalArtifactAndEvidence();
    const signed = attachSignature(
      unsigned,
      signEvidenceWithPrivateKey(unsigned, {
        privateKeyPem: ecdsaKey1.privateKeyPem,
        algorithm: 'ECDSA-P256-SHA256',
        publicKeyId: 'KEY-ECDSA-1',
        signedAt
      })
    );

    const bus = new EvidenceBus();
    const env = bus.publishSync({
      evidenceType: 'VERIFICATION_EVIDENCE',
      sourceCapability: 'capability:security.auditor',
      sourceOperation: 'verify',
      producerId: 'PRODUCER-ALPHA',
      payload: { engineeringEvidence: signed }
    });

    const nodeId = ProvenanceGraphSerializer.computeNodeId('ID-SUBJ-CANON-001', 'DESIGN', artifactHash, '1.0.0');
    const graph = new ProvenanceGraph([
      {
        id: nodeId,
        type: 'DESIGN',
        engineeringIdentityId: 'ID-SUBJ-CANON-001',
        canonicalHash: artifactHash,
        version: '1.0.0',
        createdAt: signedAt,
        evidenceRefs: [signed.evidenceId]
      }
    ]);
    const evStore = new Map<string, EngineeringEvidence>([[signed.evidenceId, signed]]);

    expect(EvidenceVerificationEngine.verifyEvidence(signed, { trustAuthority: auth, evaluationTimeMs: evalTimeMs }).valid).toBe(true);

    auth.revokeKey('PRODUCER-ALPHA', 'KEY-ECDSA-1', 'Compromised signing key');

    const engAfter = EvidenceVerificationEngine.verifyEvidence(signed, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs,
      allowHistoricalRotatedKey: true
    });
    expect(engAfter.valid).toBe(false);
    expect(engAfter.verdict).toBe('FAIL');

    const busAfter = bus.verifyCanonicalTrust(env, {
      trustAuthority: auth,
      requireProductionAuthority: false,
      evaluationTimeMs: evalTimeMs,
      allowHistoricalRotatedKey: true
    });
    expect(busAfter.valid).toBe(false);
    expect(busAfter.trustVerified).toBe(false);
    expect(busAfter.trustStatus).toBe('FAIL');

    const tamperAfter = TamperEvidenceVerifier.verifyArtifact(artifact, {
      trustedEvidence: signed,
      trustVerificationOptions: {
        trustAuthority: auth,
        requireProductionAuthority: false,
        evaluationTimeMs: evalTimeMs
      }
    });
    expect(tamperAfter.evidenceValid).toBe(false);
    expect(tamperAfter.verdict).toBe('INVALID');

    const provAfter = ProvenanceGraphVerifier.verifyGraph(graph, evStore, {
      trustAuthority: auth,
      requireProductionAuthority: false,
      evaluationTimeMs: evalTimeMs
    });
    expect(provAfter.status).toBe('FAIL');
  });

  it('Bypass 10: Trust metadata mismatch across JSON serialization/deserialization is detected fail-closed', () => {
    const auth = TrustedProducerAuthority.createEphemeralTestAuthority('JSON-ROUNDTRIP-AUTH');
    auth.registerProducer({
      producerId: 'PRODUCER-ALPHA',
      producerType: 'VERIFIER',
      allowedScopes: ['VERIFICATION'],
      status: 'ACTIVE',
      keys: [
        {
          keyId: 'KEY-ECDSA-1',
          publicKeyPem: ecdsaKey1.publicKeyPem,
          fingerprintSha256: ecdsaKey1.fingerprintSha256,
          allowedAlgorithms: ['ECDSA-P256-SHA256'],
          validFrom,
          validUntil,
          status: 'ACTIVE'
        }
      ]
    });

    const { unsigned } = buildCanonicalArtifactAndEvidence({
      metadata: { publicKeyFingerprint: ecdsaKey1.fingerprintSha256 }
    });
    const signed = attachSignature(
      unsigned,
      signEvidenceWithPrivateKey(unsigned, {
        privateKeyPem: ecdsaKey1.privateKeyPem,
        algorithm: 'ECDSA-P256-SHA256',
        publicKeyId: 'KEY-ECDSA-1',
        signedAt
      })
    );

    const serialized = JSON.stringify(signed);
    const deserializedClean = JSON.parse(serialized) as EngineeringEvidence;
    const cleanRes = EvidenceVerificationEngine.verifyEvidence(deserializedClean, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(cleanRes.valid).toBe(true);

    const deserializedMutatedProducer = JSON.parse(serialized) as Record<string, any>;
    deserializedMutatedProducer.signature.producerId = 'PRODUCER-SPOOFED';
    const mutProdRes = EvidenceVerificationEngine.verifyEvidence(
      deserializedMutatedProducer as unknown as EngineeringEvidence,
      { trustAuthority: auth, evaluationTimeMs: evalTimeMs }
    );
    expect(mutProdRes.valid).toBe(false);
    expect(mutProdRes.verdict).toBe('FAIL');

    const mismatchedEnvelope = EvidenceEnvelopeFactory.createEnvelope(
      {
        evidenceType: 'VERIFICATION_EVIDENCE',
        sourceCapability: 'capability:security.auditor',
        sourceOperation: 'verify',
        producerId: 'PRODUCER-SPOOFED',
        metadata: { producerId: 'PRODUCER-SPOOFED' },
        payload: { engineeringEvidence: deserializedClean }
      },
      1,
      1
    );
    const bus = new EvidenceBus();
    const mismatchRes = bus.verifyCanonicalTrust(mismatchedEnvelope, {
      trustAuthority: auth,
      requireProductionAuthority: false,
      evaluationTimeMs: evalTimeMs
    });
    expect(mismatchRes.valid).toBe(false);
    expect(mismatchRes.trustVerified).toBe(false);
    expect(mismatchRes.trustStatus).toBe('INVALID');
  });

  // =========================================================================
  // SECTION 4 — KEY LIFECYCLE CONSISTENCY ACROSS ENTRYPOINTS
  // =========================================================================

  it('Key Lifecycle Consistency: rotation, historical opt-in, revocation override, expiry, suspension, scope change, algorithm allowlist across all entrypoints', () => {
    const auth = TrustedProducerAuthority.createEphemeralTestAuthority('LIFECYCLE-CONSISTENCY');
    auth.registerProducer({
      producerId: 'PRODUCER-ALPHA',
      producerType: 'VERIFIER',
      allowedScopes: ['VERIFICATION'],
      status: 'ACTIVE',
      keys: [
        {
          keyId: 'KEY-ECDSA-1',
          publicKeyPem: ecdsaKey1.publicKeyPem,
          fingerprintSha256: ecdsaKey1.fingerprintSha256,
          allowedAlgorithms: ['ECDSA-P256-SHA256'],
          validFrom,
          validUntil,
          status: 'ACTIVE'
        }
      ]
    });

    const { unsigned } = buildCanonicalArtifactAndEvidence();
    const oldSigned = attachSignature(
      unsigned,
      signEvidenceWithPrivateKey(unsigned, {
        privateKeyPem: ecdsaKey1.privateKeyPem,
        algorithm: 'ECDSA-P256-SHA256',
        publicKeyId: 'KEY-ECDSA-1',
        signedAt
      })
    );

    const bus = new EvidenceBus();
    const oldEnvelope = bus.publishSync({
      evidenceType: 'VERIFICATION_EVIDENCE',
      sourceCapability: 'capability:security.auditor',
      sourceOperation: 'verify',
      producerId: 'PRODUCER-ALPHA',
      payload: { engineeringEvidence: oldSigned }
    });

    auth.rotateKey('PRODUCER-ALPHA', 'KEY-ECDSA-1', {
      keyId: 'KEY-ECDSA-2',
      publicKeyPem: ecdsaKey2.publicKeyPem,
      fingerprintSha256: ecdsaKey2.fingerprintSha256,
      allowedAlgorithms: ['ECDSA-P256-SHA256'],
      validFrom,
      validUntil,
      status: 'ACTIVE'
    });

    expect(EvidenceSignatureVerifier.verify(oldSigned, { trustAuthority: auth, evaluationTimeMs: evalTimeMs }).status).toBe('FAIL');
    expect(EvidenceVerificationEngine.verifyEvidence(oldSigned, { trustAuthority: auth, evaluationTimeMs: evalTimeMs }).verdict).toBe('FAIL');
    expect(bus.verifyCanonicalTrust(oldEnvelope, { trustAuthority: auth, requireProductionAuthority: false, evaluationTimeMs: evalTimeMs }).valid).toBe(false);

    expect(EvidenceSignatureVerifier.verify(oldSigned, { trustAuthority: auth, evaluationTimeMs: evalTimeMs, allowHistoricalRotatedKey: true }).status).toBe('PASS');
    expect(EvidenceVerificationEngine.verifyEvidence(oldSigned, { trustAuthority: auth, evaluationTimeMs: evalTimeMs, allowHistoricalRotatedKey: true }).verdict).toBe('PASS');
    expect(bus.verifyCanonicalTrust(oldEnvelope, { trustAuthority: auth, requireProductionAuthority: false, evaluationTimeMs: evalTimeMs, allowHistoricalRotatedKey: true }).valid).toBe(true);

    const newSigned = attachSignature(
      unsigned,
      signEvidenceWithPrivateKey(unsigned, {
        privateKeyPem: ecdsaKey2.privateKeyPem,
        algorithm: 'ECDSA-P256-SHA256',
        publicKeyId: 'KEY-ECDSA-2',
        signedAt
      })
    );
    expect(EvidenceVerificationEngine.verifyEvidence(newSigned, { trustAuthority: auth, evaluationTimeMs: evalTimeMs }).valid).toBe(true);

    const pastExpiryEvalMs = Date.parse('2028-01-01T00:00:00.000Z');
    expect(EvidenceSignatureVerifier.verify(newSigned, { trustAuthority: auth, evaluationTimeMs: pastExpiryEvalMs }).status).toBe('FAIL');
    expect(EvidenceVerificationEngine.verifyEvidence(newSigned, { trustAuthority: auth, evaluationTimeMs: pastExpiryEvalMs }).verdict).toBe('FAIL');

    const downgraded = attachSignature(unsigned, {
      ...oldSigned.signature!,
      algorithm: 'HS256'
    });
    expect(EvidenceSignatureVerifier.verify(downgraded, { trustAuthority: auth, evaluationTimeMs: evalTimeMs }).status).toBe('FAIL');

    expect(() =>
      auth.registerProducer({
        producerId: 'PRODUCER-BAD-ALG',
        producerType: 'VERIFIER',
        allowedScopes: ['VERIFICATION'],
        status: 'ACTIVE',
        keys: [
          {
            keyId: 'KEY-MISMATCH',
            publicKeyPem: edKey.publicKeyPem,
            fingerprintSha256: edKey.fingerprintSha256,
            allowedAlgorithms: ['ECDSA-P256-SHA256'],
            validFrom,
            validUntil,
            status: 'ACTIVE'
          }
        ]
      })
    ).toThrow();

    auth.suspendProducer('PRODUCER-ALPHA', 'Scheduled security audit');
    expect(EvidenceOriginVerifier.verify(newSigned, { trustAuthority: auth }).status).toBe('FAIL');
    expect(EvidenceSignatureVerifier.verify(newSigned, { trustAuthority: auth, evaluationTimeMs: evalTimeMs }).status).toBe('FAIL');
    expect(EvidenceVerificationEngine.verifyEvidence(newSigned, { trustAuthority: auth, evaluationTimeMs: evalTimeMs }).verdict).toBe('FAIL');
  });
});
