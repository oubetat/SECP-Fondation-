/**
 * SECP Industrial OS v2 — Adversarial Test Suite
 * Mission: SECP-TRUSTED-PRODUCER-AND-CRYPTOGRAPHIC-TRUST-AUTHORITY-IMPLEMENTATION-001
 *
 * Uses strictly isolated, ephemeral in-memory ECDSA-P256 and Ed25519 key pairs
 * inside TEST_ONLY authorities. Zero hardcoded production keys; zero promotion to
 * production trust or certification.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { EngineeringEvidenceFactory } from '../../evidence/EngineeringEvidence';
import { EvidenceVerificationEngine } from '../../evidence/EvidenceVerificationEngine';
import { EvidenceSignatureVerifier } from '../../evidence/EvidenceSignatureVerifier';
import { EvidenceOriginVerifier } from '../../evidence/EvidenceOriginVerifier';
import type { EngineeringEvidence, EngineeringEvidenceType } from '../../evidence/EngineeringEvidenceTypes';
import { CanonicalPersistentEvidenceAuthority } from '../../industrial-os/evidence-bus/CanonicalPersistentEvidenceAuthority';
import { EvidenceEnvelopeFactory } from '../../industrial-os/evidence-bus/EvidenceEnvelopeFactory';
import { HardAcceptanceGate350 } from '../../certification/HardAcceptanceGate350';
import { createRealGate350NodeBindings } from '../../certification/Gate350RealNodeBindings';
import {
  TrustedProducerAuthority,
  UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY,
  computePublicKeyFingerprintSha256,
  signEvidenceWithPrivateKey
} from '../TrustedProducerAuthority';
import type { AllowedProducerAlgorithm } from '../TrustedProducerAuthorityTypes';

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

function buildUnsignedEvidence(overrides?: {
  evidenceId?: string;
  evidenceType?: EngineeringEvidenceType;
  producerId?: string;
  producerType?: EngineeringEvidence['provenance']['producer']['type'];
  artifactHash?: string;
  revision?: string;
  createdAt?: string;
  metadata?: Record<string, unknown>;
  claimStatement?: string;
}): EngineeringEvidence {
  const evidenceId = overrides?.evidenceId ?? 'EVID-TRUST-TEST-001';
  const evidenceType = overrides?.evidenceType ?? 'VERIFICATION';
  const producerId = overrides?.producerId ?? 'PRODUCER-VERIFIER-ALPHA';
  const producerType = overrides?.producerType ?? 'VERIFIER';
  const artifactHash = overrides?.artifactHash ?? sha256Hex('canonical-artifact-v1');
  const createdAt = overrides?.createdAt ?? '2026-06-15T12:00:00.000Z';

  const draft: Partial<EngineeringEvidence> = {
    evidenceId,
    evidenceType,
    schemaVersion: '1.0.0',
    subject: {
      identityId: 'ID-SUBJ-001',
      identityType: 'COMPONENT',
      revision: overrides?.revision ?? 'REV-1'
    },
    artifact: {
      artifactId: 'ART-001',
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
          name: 'deterministic-integrity-check',
          status: 'PASS'
        }
      ]
    },
    claims: [
      {
        claimId: 'CLM-1',
        statement: overrides?.claimStatement ?? 'Artifact hash verified deterministically',
        claimType: 'INTEGRITY',
        supportedBy: ['ART-001']
      }
    ],
    createdAt,
    metadata: overrides?.metadata
  };

  const canonicalHash = EngineeringEvidenceFactory.computeEvidenceHash(draft);

  return EngineeringEvidenceFactory.createEvidence({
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

describe('SECP Trusted Producer Registry & Cryptographic Trust Authority (Adversarial Suite)', () => {
  let ecdsaKeyA: EphemeralKeyPair;
  let ecdsaKeyA2: EphemeralKeyPair;
  let ed25519KeyB: EphemeralKeyPair;
  let attackerKey: EphemeralKeyPair;
  let tempStorageDir: string;

  const evalTimeMs = Date.parse('2026-06-15T12:30:00.000Z');
  const validFrom = '2026-01-01T00:00:00.000Z';
  const validUntil = '2027-01-01T00:00:00.000Z';
  const signedAt = '2026-06-15T12:00:00.000Z';

  beforeEach(() => {
    ecdsaKeyA = generateEphemeralKey('ECDSA-P256-SHA256');
    ecdsaKeyA2 = generateEphemeralKey('ECDSA-P256-SHA256');
    ed25519KeyB = generateEphemeralKey('ED25519');
    attackerKey = generateEphemeralKey('ECDSA-P256-SHA256');
    tempStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secp-trust-auth-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempStorageDir, { recursive: true, force: true });
  });

  function createPopulatedTestAuthority() {
    const auth = TrustedProducerAuthority.createEphemeralTestAuthority();
    auth.registerProducer({
      producerId: 'PRODUCER-VERIFIER-ALPHA',
      producerType: 'VERIFIER',
      allowedScopes: ['VERIFICATION', 'VALIDATION'],
      status: 'ACTIVE',
      keys: [
        {
          keyId: 'KEY-ALPHA-001',
          publicKeyPem: ecdsaKeyA.publicKeyPem,
          fingerprintSha256: ecdsaKeyA.fingerprintSha256,
          allowedAlgorithms: ['ECDSA-P256-SHA256'],
          validFrom,
          validUntil,
          status: 'ACTIVE'
        }
      ]
    });
    auth.registerProducer({
      producerId: 'PRODUCER-SOLVER-BETA',
      producerType: 'SOLVER',
      allowedScopes: ['SIMULATION', 'RESULT'],
      status: 'ACTIVE',
      keys: [
        {
          keyId: 'KEY-BETA-ED25519-001',
          publicKeyPem: ed25519KeyB.publicKeyPem,
          fingerprintSha256: ed25519KeyB.fingerprintSha256,
          allowedAlgorithms: ['ED25519'],
          validFrom,
          validUntil,
          status: 'ACTIVE'
        }
      ]
    });
    return auth;
  }

  // 1. Valid signature from an authorized producer (ECDSA-P256 and Ed25519)
  it('T01: accepts valid asymmetric signatures from authorized producers (still marked TEST_ONLY / non-production)', () => {
    const auth = createPopulatedTestAuthority();

    const unsignedEcdsa = buildUnsignedEvidence();
    const sigEcdsa = signEvidenceWithPrivateKey(unsignedEcdsa, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt
    });
    const signedEcdsa = attachSignature(unsignedEcdsa, sigEcdsa);

    const resEcdsa = EvidenceVerificationEngine.verifyEvidence(signedEcdsa, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });

    expect(resEcdsa.verdict).toBe('PASS');
    expect(resEcdsa.valid).toBe(true);
    expect(resEcdsa.checks.hash.status).toBe('PASS');
    expect(resEcdsa.checks.signature.status).toBe('PASS');
    expect(resEcdsa.checks.origin.status).toBe('PASS');
    expect(resEcdsa.trustBackendStatus).toBe('TEST_ONLY');
    expect(resEcdsa.isProductionAuthoritative).toBe(false);

    // Ed25519
    const unsignedEd = buildUnsignedEvidence({
      evidenceId: 'EVID-TRUST-ED25519-001',
      evidenceType: 'SIMULATION',
      producerId: 'PRODUCER-SOLVER-BETA',
      producerType: 'SOLVER'
    });
    const sigEd = signEvidenceWithPrivateKey(unsignedEd, {
      privateKeyPem: ed25519KeyB.privateKeyPem,
      algorithm: 'ED25519',
      publicKeyId: 'KEY-BETA-ED25519-001',
      signedAt
    });
    const signedEd = attachSignature(unsignedEd, sigEd);
    const resEd = EvidenceVerificationEngine.verifyEvidence(signedEd, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(resEd.verdict).toBe('PASS');
    expect(resEd.valid).toBe(true);
    expect(resEd.checks.signature.method).toBe('ED25519');
    expect(resEd.isProductionAuthoritative).toBe(false);
  });

  // 2. Signature tampering
  it('T02: rejects tampered signature bytes with FAIL', () => {
    const auth = createPopulatedTestAuthority();
    const unsigned = buildUnsignedEvidence();
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt
    });
    const raw = Buffer.from(sig.signature, 'base64');
    raw[0] = raw[0] ^ 0xff;
    const tampered = attachSignature(unsigned, { ...sig, signature: raw.toString('base64') });

    const res = EvidenceVerificationEngine.verifyEvidence(tampered, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(res.valid).toBe(false);
    expect(res.verdict).toBe('FAIL');
    expect(res.checks.signature.status).toBe('FAIL');
  });

  // 3. Payload tampering (claim, artifactHash, revision, metadata, verification metadata)
  it('T03: rejects payload tampering even if signature and origin claim look intact', () => {
    const auth = createPopulatedTestAuthority();
    const unsigned = buildUnsignedEvidence({ revision: 'REV-1', metadata: { gate: 'TEST' } });
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt
    });
    const signed = attachSignature(unsigned, sig);

    // Tamper metadata (note: metadata changes canonical payload & hash)
    const tamperedMeta: EngineeringEvidence = {
      ...signed,
      metadata: { gate: 'PRODUCTION_FORGED' }
    };
    const resMeta = EvidenceVerificationEngine.verifyEvidence(tamperedMeta, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(resMeta.valid).toBe(false);
    expect(resMeta.checks.signature.status).toBe('FAIL');

    // Tamper revision
    const tamperedRev: EngineeringEvidence = {
      ...signed,
      subject: { ...signed.subject, revision: 'REV-999' }
    };
    const resRev = EvidenceVerificationEngine.verifyEvidence(tamperedRev, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(resRev.valid).toBe(false);
    expect(resRev.checks.signature.status).toBe('FAIL');

    // Tamper verification verdict metadata
    const tamperedVerif: EngineeringEvidence = {
      ...signed,
      verification: { ...signed.verification, verifierId: 'SPOOFED-VERIFIER' }
    };
    const resVerif = EvidenceVerificationEngine.verifyEvidence(tamperedVerif, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(resVerif.valid).toBe(false);
    expect(resVerif.checks.signature.status).toBe('FAIL');
  });

  // 4. Unknown producer
  it('T04: rejects unknown/unregistered producer on both signature and origin checks', () => {
    const auth = createPopulatedTestAuthority();
    const unsigned = buildUnsignedEvidence({ producerId: 'PRODUCER-ROGUE-UNKNOWN' });
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: attackerKey.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ROGUE-001',
      signedAt
    });
    const signed = attachSignature(unsigned, sig);

    const res = EvidenceVerificationEngine.verifyEvidence(signed, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(res.valid).toBe(false);
    expect(res.verdict).toBe('FAIL');
    expect(res.checks.origin.status).toBe('FAIL');
    expect(res.checks.signature.status).toBe('FAIL');
  });

  // 5. Unknown public key
  it('T05: rejects signature referencing an unknown publicKeyId under a registered producer', () => {
    const auth = createPopulatedTestAuthority();
    const unsigned = buildUnsignedEvidence();
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: attackerKey.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-UNREGISTERED-999',
      signedAt
    });
    const signed = attachSignature(unsigned, sig);

    const res = EvidenceVerificationEngine.verifyEvidence(signed, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(res.valid).toBe(false);
    expect(res.verdict).toBe('FAIL');
    expect(res.checks.origin.status).toBe('PASS');
    expect(res.checks.signature.status).toBe('FAIL');
    expect(res.checks.signature.reason).toContain('Unknown public key');
  });

  // 6. Revoked key (including verifying current revocation overrides historical verification!)
  it('T06: rejects revoked key AND revocation overrides allowHistoricalRotatedKey=true', () => {
    const auth = createPopulatedTestAuthority();
    const unsigned = buildUnsignedEvidence();
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt: '2026-06-15T12:00:00.000Z'
    });
    const signed = attachSignature(unsigned, sig);

    // Revoke AFTER signedAt
    auth.revokeKey('PRODUCER-VERIFIER-ALPHA', 'KEY-ALPHA-001', 'Key compromise detected', '2026-06-16T00:00:00.000Z');

    const resCurrent = EvidenceVerificationEngine.verifyEvidence(signed, {
      trustAuthority: auth,
      evaluationTimeMs: Date.parse('2026-06-16T01:00:00.000Z')
    });
    expect(resCurrent.valid).toBe(false);
    expect(resCurrent.checks.signature.status).toBe('FAIL');
    expect(resCurrent.checks.signature.reason).toContain('REVOKED');

    // Historical verification MUST NOT override current revocation
    const resHistorical = EvidenceVerificationEngine.verifyEvidence(signed, {
      trustAuthority: auth,
      evaluationTimeMs: Date.parse('2026-06-16T01:00:00.000Z'),
      allowHistoricalRotatedKey: true
    });
    expect(resHistorical.valid).toBe(false);
    expect(resHistorical.checks.signature.status).toBe('FAIL');
    expect(resHistorical.checks.signature.reason).toContain('REVOKED');
  });

  // 7. Expired key (and not-yet-valid key)
  it('T07: rejects expired key at verification time and signature outside key validity window', () => {
    const auth = createPopulatedTestAuthority();
    const unsigned = buildUnsignedEvidence();
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt
    });
    const signed = attachSignature(unsigned, sig);

    // Verification after validUntil
    const resExpired = EvidenceVerificationEngine.verifyEvidence(signed, {
      trustAuthority: auth,
      evaluationTimeMs: Date.parse('2028-01-01T00:00:00.000Z')
    });
    expect(resExpired.valid).toBe(false);
    expect(resExpired.checks.signature.status).toBe('FAIL');
    expect(resExpired.checks.signature.reason).toContain('EXPIRED');

    // Signature timestamp before validFrom
    const backdatedSig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt: '2025-01-01T00:00:00.000Z'
    });
    const backdated = attachSignature(unsigned, backdatedSig);
    const resBackdated = EvidenceVerificationEngine.verifyEvidence(backdated, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(resBackdated.valid).toBe(false);
    expect(resBackdated.checks.signature.status).toBe('FAIL');
    expect(resBackdated.checks.signature.reason).toContain('outside key');
  });

  // 8. Unauthorized producer scope (separates signature validity from producer authorization!)
  it('T08: rejects valid signature from producer lacking authorization for evidenceType scope', () => {
    const auth = createPopulatedTestAuthority();
    // ALPHA is authorized only for VERIFICATION & VALIDATION, NOT MANUFACTURING
    const unsigned = buildUnsignedEvidence({
      evidenceType: 'MANUFACTURING',
      producerId: 'PRODUCER-VERIFIER-ALPHA'
    });
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt
    });
    const signed = attachSignature(unsigned, sig);

    const res = EvidenceVerificationEngine.verifyEvidence(signed, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(res.checks.signature.status).toBe('PASS');
    expect(res.checks.origin.status).toBe('FAIL');
    expect(res.checks.origin.reason).toContain('not authorized for evidence scope');
    expect(res.verdict).toBe('FAIL');
    expect(res.valid).toBe(false);
  });

  // 9. Algorithm downgrade (HMAC-SHA256, NONE, wrong asymmetric algorithm)
  it('T09: rejects algorithm downgrade attempts (HMAC-SHA256, NONE, cross-algorithm mismatch)', () => {
    const auth = createPopulatedTestAuthority();
    const unsigned = buildUnsignedEvidence();

    for (const downgradedAlg of ['HMAC-SHA256', 'HS256', 'NONE', 'RSA-SHA1', 'ED25519']) {
      const forged = attachSignature(unsigned, {
        signature: Buffer.from('forged-signature-bytes').toString('base64'),
        algorithm: downgradedAlg,
        publicKeyId: 'KEY-ALPHA-001',
        signedAt
      });
      const res = EvidenceVerificationEngine.verifyEvidence(forged, {
        trustAuthority: auth,
        evaluationTimeMs: evalTimeMs
      });
      expect(res.valid).toBe(false);
      expect(res.checks.signature.status).toBe('FAIL');
    }
  });

  // 10. Metadata mismatch (fingerprint, producerId metadata spoof)
  it('T10: rejects signature metadata mismatch (fingerprint mismatch and producerId mismatch)', () => {
    const auth = createPopulatedTestAuthority();
    const unsigned = buildUnsignedEvidence({
      metadata: { publicKeyFingerprint: '0'.repeat(64) }
    });
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt
    });
    const signedBadFp = attachSignature(unsigned, sig);
    const resFp = EvidenceVerificationEngine.verifyEvidence(signedBadFp, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(resFp.valid).toBe(false);
    expect(resFp.checks.signature.status).toBe('FAIL');
    expect(resFp.checks.signature.reason).toContain('fingerprint metadata mismatch');

    const unsigned2 = buildUnsignedEvidence();
    const sig2 = signEvidenceWithPrivateKey(unsigned2, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt
    });
    const signedBadProdMeta: EngineeringEvidence = {
      ...unsigned2,
      signature: {
        ...sig2,
        producerId: 'PRODUCER-SOLVER-BETA'
      } as EngineeringEvidence['signature']
    };
    const resProdMeta = EvidenceVerificationEngine.verifyEvidence(signedBadProdMeta, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(resProdMeta.valid).toBe(false);
    expect(resProdMeta.checks.signature.status).toBe('FAIL');
    expect(resProdMeta.checks.signature.reason).toContain('producerId mismatch');
  });

  // 11. Key rotation (new ACTIVE passes; ROTATED rejected by default, accepted only with explicit historical opt-in within window)
  it('T11: enforces key rotation lifecycle and explicit historical verification opt-in', () => {
    const auth = createPopulatedTestAuthority();
    const unsignedOld = buildUnsignedEvidence({ evidenceId: 'EVID-ROT-OLD' });
    const sigOld = signEvidenceWithPrivateKey(unsignedOld, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt: '2026-06-01T00:00:00.000Z'
    });
    const signedOld = attachSignature(unsignedOld, sigOld);

    // Rotate KEY-ALPHA-001 -> KEY-ALPHA-002
    auth.rotateKey('PRODUCER-VERIFIER-ALPHA', 'KEY-ALPHA-001', {
      keyId: 'KEY-ALPHA-002',
      publicKeyPem: ecdsaKeyA2.publicKeyPem,
      fingerprintSha256: ecdsaKeyA2.fingerprintSha256,
      allowedAlgorithms: ['ECDSA-P256-SHA256'],
      validFrom: '2026-06-10T00:00:00.000Z',
      validUntil: '2027-06-10T00:00:00.000Z',
      status: 'ACTIVE'
    });

    // Old rotated key rejected when historical flag omitted
    const resNoHist = EvidenceVerificationEngine.verifyEvidence(signedOld, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(resNoHist.valid).toBe(false);
    expect(resNoHist.checks.signature.status).toBe('FAIL');
    expect(resNoHist.checks.signature.reason).toContain('ROTATED');

    // Old rotated key accepted ONLY with explicit historical opt-in (unrevoked & in window)
    const resHist = EvidenceVerificationEngine.verifyEvidence(signedOld, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs,
      allowHistoricalRotatedKey: true
    });
    expect(resHist.valid).toBe(true);
    expect(resHist.verdict).toBe('PASS');

    // New active key passes normally
    const unsignedNew = buildUnsignedEvidence({ evidenceId: 'EVID-ROT-NEW' });
    const sigNew = signEvidenceWithPrivateKey(unsignedNew, {
      privateKeyPem: ecdsaKeyA2.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-002',
      signedAt
    });
    const signedNew = attachSignature(unsignedNew, sigNew);
    const resNew = EvidenceVerificationEngine.verifyEvidence(signedNew, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(resNew.valid).toBe(true);
    expect(resNew.verdict).toBe('PASS');

    // Revoking the rotated key overrides historical opt-in immediately
    auth.revokeKey('PRODUCER-VERIFIER-ALPHA', 'KEY-ALPHA-001', 'Historical key later compromised');
    const resHistRevoked = EvidenceVerificationEngine.verifyEvidence(signedOld, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs,
      allowHistoricalRotatedKey: true
    });
    expect(resHistRevoked.valid).toBe(false);
    expect(resHistRevoked.checks.signature.status).toBe('FAIL');
  });

  // 12. Producer identity substitution (and cross-producer key reuse rejection)
  it('T12: rejects producer identity substitution and cross-producer key fingerprint reuse', () => {
    const auth = createPopulatedTestAuthority();
    const unsigned = buildUnsignedEvidence({ producerId: 'PRODUCER-VERIFIER-ALPHA', producerType: 'VERIFIER' });
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt
    });
    const signed = attachSignature(unsigned, sig);

    // Substitute producer identity from ALPHA to BETA
    const substituted: EngineeringEvidence = {
      ...signed,
      provenance: {
        ...signed.provenance,
        producer: { type: 'SOLVER', id: 'PRODUCER-SOLVER-BETA', version: '1.0.0' }
      }
    };
    const resSub = EvidenceVerificationEngine.verifyEvidence(substituted, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(resSub.valid).toBe(false);
    expect(resSub.checks.signature.status).toBe('FAIL');

    // Attempt to register BETA's existing public key fingerprint under a third producer
    expect(() =>
      auth.registerProducer({
        producerId: 'PRODUCER-IMPERSONATOR',
        producerType: 'ENGINE',
        allowedScopes: ['RESULT'],
        status: 'ACTIVE',
        keys: [
          {
            keyId: 'KEY-STOLEN',
            publicKeyPem: ed25519KeyB.publicKeyPem,
            fingerprintSha256: ed25519KeyB.fingerprintSha256,
            allowedAlgorithms: ['ED25519'],
            validFrom,
            validUntil,
            status: 'ACTIVE'
          }
        ]
      })
    ).toThrow(/already bound/);

    // Wildcard scope must be rejected fail-closed
    expect(() =>
      auth.registerProducer({
        producerId: 'PRODUCER-WILDCARD',
        producerType: 'ENGINE',
        allowedScopes: ['*'],
        status: 'ACTIVE',
        keys: [
          {
            keyId: 'KEY-WC',
            publicKeyPem: attackerKey.publicKeyPem,
            fingerprintSha256: attackerKey.fingerprintSha256,
            allowedAlgorithms: ['ECDSA-P256-SHA256'],
            validFrom,
            validUntil,
            status: 'ACTIVE'
          }
        ]
      })
    ).toThrow(/wildcard/);
  });

  // 13. Trust backend unavailable (UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY)
  it('T13: returns UNPROVEN and valid=false when production trust backend is UNAVAILABLE', () => {
    const status = UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY.getStatus();
    expect(status.backendStatus).toBe('UNAVAILABLE');
    expect(status.isProductionAuthoritative).toBe(false);
    expect(status.producerCount).toBe(0);

    const unsigned = buildUnsignedEvidence();
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt
    });
    const signed = attachSignature(unsigned, sig);

    const res = EvidenceVerificationEngine.verifyEvidence(signed, {
      trustAuthority: UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY,
      evaluationTimeMs: evalTimeMs
    });
    expect(res.valid).toBe(false);
    expect(res.verdict).toBe('UNPROVEN');
    expect(res.checks.signature.status).toBe('UNPROVEN');
    expect(res.checks.origin.status).toBe('UNPROVEN');
    expect(res.trustBackendStatus).toBe('UNAVAILABLE');
    expect(res.isProductionAuthoritative).toBe(false);
  });

  // 14. Missing trust configuration (no options passed)
  it('T14: returns UNPROVEN and valid=false when no trust authority configuration is provided', () => {
    const unsigned = buildUnsignedEvidence();
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt
    });
    const signed = attachSignature(unsigned, sig);

    const sigCheck = EvidenceSignatureVerifier.verify(signed);
    const originCheck = EvidenceOriginVerifier.verify(signed);
    const res = EvidenceVerificationEngine.verifyEvidence(signed);

    expect(sigCheck.status).toBe('UNPROVEN');
    expect(originCheck.status).toBe('UNPROVEN');
    expect(res.valid).toBe(false);
    expect(res.verdict).toBe('UNPROVEN');
    expect(res.trustBackendStatus).toBe('UNAVAILABLE');
    expect(res.isProductionAuthoritative).toBe(false);
  });

  // 15. Persisted evidence without trusted producer stays UNPROVEN
  it('T15: persisted evidence in CanonicalPersistentEvidenceAuthority without trusted producer remains UNPROVEN', () => {
    const store = new CanonicalPersistentEvidenceAuthority({ storageDir: tempStorageDir });
    const artifactHash = sha256Hex('persisted-unsigned-artifact');
    const envelope = EvidenceEnvelopeFactory.createEnvelope(
      {
        evidenceId: 'EVID-PERSIST-UNTRUSTED-001',
        evidenceType: 'VERIFICATION_EVIDENCE',
        sourceCapability: 'capability:security.auditor',
        sourceOperation: 'TRUST_AUTHORITY_TEST_PERSIST',
        engineeringObjectId: 'OBJ-1',
        payload: { note: 'persisted without trusted producer signature' }
      },
      1,
      1
    );

    const persisted = store.persist({
      envelope,
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: artifactHash }
    });
    expect(persisted.ok).toBe(true);
    expect(persisted.persistenceStatus).toBe('PERSISTED');
    expect(persisted.trustStatus).toBe('UNPROVEN');
    expect(store.getStatus().trustAuthorityConfigured).toBe(false);

    const readBack = store.getById('EVID-PERSIST-UNTRUSTED-001');
    expect(readBack.ok).toBe(true);
    expect(readBack.status).toBe('VERIFIED_INTEGRITY_UNPROVEN_TRUST');
    expect(readBack.record?.trustStatus).toBe('UNPROVEN');
  });

  // 16. Persisted evidence with valid signature from unauthorized producer stays rejected
  it('T16: persisted evidence carrying valid signature from unauthorized producer fails trust verification', () => {
    const auth = createPopulatedTestAuthority();
    const store = new CanonicalPersistentEvidenceAuthority({ storageDir: tempStorageDir });

    const unsigned = buildUnsignedEvidence({
      evidenceId: 'EVID-PERSIST-UNAUTH-001',
      evidenceType: 'MANUFACTURING',
      producerId: 'PRODUCER-VERIFIER-ALPHA'
    });
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt
    });
    const signed = attachSignature(unsigned, sig);

    const envelope = EvidenceEnvelopeFactory.createEnvelope(
      {
        evidenceId: 'EVID-PERSIST-UNAUTH-001',
        evidenceType: 'VERIFICATION_EVIDENCE',
        sourceCapability: 'capability:security.auditor',
        sourceOperation: 'TRUST_AUTHORITY_TEST_PERSIST_UNAUTH',
        engineeringObjectId: signed.subject.identityId,
        payload: { engineeringEvidence: JSON.parse(JSON.stringify(signed)) }
      },
      1,
      1
    );

    const persisted = store.persist({
      envelope,
      binding: { canonicalRevision: 'REV-1', canonicalArtifactHash: signed.artifact.canonicalHash }
    });
    expect(persisted.ok).toBe(true);
    expect(persisted.trustStatus).toBe('UNPROVEN');

    const loaded = (store.getById('EVID-PERSIST-UNAUTH-001').record?.envelope.payload as any)
      .engineeringEvidence as EngineeringEvidence;
    const verification = EvidenceVerificationEngine.verifyEvidence(loaded, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(verification.checks.signature.status).toBe('PASS');
    expect(verification.checks.origin.status).toBe('FAIL');
    expect(verification.valid).toBe(false);
    expect(verification.verdict).toBe('FAIL');
  });

  // 17. Gate350 cannot promote UNPROVEN or TEST_ONLY signed evidence to PASS
  it('T17: Gate350 cannot promote UNPROVEN or TEST_ONLY authority evidence to production PASS', async () => {
    const auth = createPopulatedTestAuthority();
    const unsigned = buildUnsignedEvidence();
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt
    });
    const signed = attachSignature(unsigned, sig);

    // Even when TEST_ONLY verification passes, it is explicitly NOT production authoritative
    const verifyRes = EvidenceVerificationEngine.verifyEvidence(signed, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(verifyRes.valid).toBe(true);
    expect(verifyRes.isProductionAuthoritative).toBe(false);

    const gate = HardAcceptanceGate350.getInstance();
    const bindings = createRealGate350NodeBindings();
    const report = await gate.executeWithBindings({
      bindings,
      context: {
        canonicalRevision: 'REV-TRUST-TEST-001',
        artifactHash: signed.artifact.canonicalHash,
        evaluatedAtMs: evalTimeMs,
        maxEvidenceAgeMs: 60_000,
        authorizedVerifierIds: new Set(bindings.map(b => b.verifierId)),
        hasValidTrustVerification: false,
        openCriticalRisksCount: 0
      }
    });

    expect(report.verdict).toBe('NOT_CERTIFIED');
    expect(report.maturityTier).toBe('LEVEL_0: Architecture Claim');
    expect(report.passedChecks).toBe(0);
    expect(report.unprovenChecks).toBe(53);
    expect(report.passed).toBe(false);
  });

  // Extra lifecycle test: producer revocation and suspension immediately reject both checks
  it('T18: revoked or suspended producer fails both origin and signature checks even with valid key', () => {
    const auth = createPopulatedTestAuthority();
    const unsigned = buildUnsignedEvidence();
    const sig = signEvidenceWithPrivateKey(unsigned, {
      privateKeyPem: ecdsaKeyA.privateKeyPem,
      algorithm: 'ECDSA-P256-SHA256',
      publicKeyId: 'KEY-ALPHA-001',
      signedAt
    });
    const signed = attachSignature(unsigned, sig);

    auth.suspendProducer('PRODUCER-VERIFIER-ALPHA', 'Maintenance audit');
    const resSuspended = EvidenceVerificationEngine.verifyEvidence(signed, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs
    });
    expect(resSuspended.valid).toBe(false);
    expect(resSuspended.checks.origin.status).toBe('FAIL');
    expect(resSuspended.checks.signature.status).toBe('FAIL');

    auth.revokeProducer('PRODUCER-VERIFIER-ALPHA', 'Permanent revocation');
    const resRevoked = EvidenceVerificationEngine.verifyEvidence(signed, {
      trustAuthority: auth,
      evaluationTimeMs: evalTimeMs,
      allowHistoricalRotatedKey: true
    });
    expect(resRevoked.valid).toBe(false);
    expect(resRevoked.checks.origin.status).toBe('FAIL');
    expect(resRevoked.checks.signature.status).toBe('FAIL');
  });
});
