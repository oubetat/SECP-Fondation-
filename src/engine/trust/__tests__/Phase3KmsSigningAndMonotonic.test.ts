import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import {
  GoogleCloudKmsSignerAdapter,
  LocalTestOnlyPemSignerAdapter,
  validateAndFingerprintPublicKey,
} from '../ExternalKmsSignerAdapter.ts';
import {
  signBackupManifestEnvelope,
  verifySignedBackupEnvelope,
  signCertificateEnvelope,
  verifySignedCertificateEnvelope,
  type RegisteredPublicKeyDescriptor,
} from '../PkcsBackupAndCertificateSigner.ts';
import { UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY } from '../TrustedProducerAuthority.ts';
import { evaluateMonotonicCheckpointCommit } from '../../../db/trustRepository.ts';

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

describe('Phase 3 — External KMS/HSM Adapter, Asymmetric Signing & Anti-Rollback Monotonic Ledger', () => {
  it('GoogleCloudKmsSignerAdapter fails closed when unconfigured and stays non-authoritative when configured without root anchor', async () => {
    const unconfigured = new GoogleCloudKmsSignerAdapter({ keyVersionName: '', accessToken: '' });
    expect(unconfigured.getStatus().configured).toBe(false);
    expect(unconfigured.getStatus().provider).toBe('UNCONFIGURED');
    expect(unconfigured.getStatus().isProductionAuthoritative).toBe(false);

    const signAttempt = await unconfigured.signCanonicalBytes('test-payload');
    expect(signAttempt.ok).toBe(false);
    expect(signAttempt.status).toBe('UNAVAILABLE');
    expect(signAttempt.errorCode).toBe('KMS_NOT_CONFIGURED');

    // Mocked Cloud KMS HTTP endpoint with a real generated ECDSA-P256 key pair
    const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const pubPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/publicKey')) {
        return new Response(JSON.stringify({ pem: pubPem, algorithm: 'EC_SIGN_P256_SHA256' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith(':asymmetricSign')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { digest: { sha256: string } };
        expect(body.digest.sha256).toMatch(/^[A-Za-z0-9+/=]+$/);
        const sig = crypto.sign('sha256', Buffer.from('canonical-kms-payload', 'utf8'), pair.privateKey);
        return new Response(JSON.stringify({ signature: sig.toString('base64') }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const kms = new GoogleCloudKmsSignerAdapter({
      keyVersionName:
        'projects/named-optics-c5xj8/locations/europe-west1/keyRings/secp-ring/cryptoKeys/secp-signer/cryptoKeyVersions/1',
      accessToken: 'ephemeral-runtime-token-test',
      fetchFn: mockFetch,
    });
    expect(kms.getStatus().configured).toBe(true);
    expect(kms.getStatus().externalAnchorVerified).toBe(false);
    expect(kms.getStatus().isProductionAuthoritative).toBe(false);

    const signed = await kms.signCanonicalBytes('canonical-kms-payload');
    expect(signed.ok).toBe(true);
    expect(signed.status).toBe('SIGNED');
    expect(signed.provider).toBe('GOOGLE_CLOUD_KMS');
    expect(signed.algorithm).toBe('ECDSA-P256-SHA256');
    expect(signed.isProductionAuthoritative).toBe(false);
  });

  it('rejects disallowed algorithms and mismatched key types/curves', () => {
    const edPair = crypto.generateKeyPairSync('ed25519');
    const edPub = edPair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

    expect(validateAndFingerprintPublicKey(edPub, 'ED25519').ok).toBe(true);
    expect(validateAndFingerprintPublicKey(edPub, 'ECDSA-P256-SHA256').ok).toBe(false);
    expect(validateAndFingerprintPublicKey(edPub, 'HMAC-SHA256' as any).ok).toBe(false);
    expect(validateAndFingerprintPublicKey('not-a-pem', 'ED25519').ok).toBe(false);
  });

  it('signs and verifies backup manifests with Ed25519 and blocks tampering, revocation, and TEST_ONLY elevation', async () => {
    const signer = new LocalTestOnlyPemSignerAdapter({ keyId: 'KEY-BKP-ED25519-01', algorithm: 'ED25519' });
    const keyDesc: RegisteredPublicKeyDescriptor = {
      keyId: signer.keyId,
      algorithm: signer.algorithm,
      publicKeyPem: signer.publicKeyPem,
      keyFingerprintSha256: signer.keyFingerprintSha256,
      environment: 'TEST_ONLY',
      status: 'ACTIVE',
    };

    const signed = await signBackupManifestEnvelope(
      {
        backupId: 'BKP-2026-001',
        manifestSha256: sha256('manifest-body'),
        recordCount: 12,
        headDigest: sha256('head-digest'),
        createdAtIso: '2026-12-22T08:00:00.000Z',
        signedAtIso: '2026-12-22T08:00:01.000Z',
      },
      signer
    );
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;

    const valid = verifySignedBackupEnvelope({ envelope: signed.envelope, key: keyDesc });
    expect(valid.valid).toBe(true);
    expect(valid.code).toBe('VALID_SIGNATURE_UNPROVEN_ANCHOR');
    expect(valid.trustStatus).toBe('UNPROVEN');
    expect(valid.isProductionAuthoritative).toBe(false);

    // Reject TEST_ONLY key under requireProduction
    const elevated = verifySignedBackupEnvelope({
      envelope: signed.envelope,
      key: keyDesc,
      requireProduction: true,
    });
    expect(elevated.valid).toBe(false);
    expect(elevated.code).toBe('REJECTED_TRUST_ELEVATION');

    // Revocation ALWAYS overrides valid signature
    const revoked = verifySignedBackupEnvelope({
      envelope: signed.envelope,
      key: { ...keyDesc, status: 'REVOKED' },
    });
    expect(revoked.valid).toBe(false);
    expect(revoked.code).toBe('REJECTED_REVOKED_KEY');

    // Tampered manifestSha256 fails
    const tampered = verifySignedBackupEnvelope({
      envelope: {
        ...signed.envelope,
        payload: { ...signed.envelope.payload, recordCount: 999 },
      },
      key: keyDesc,
    });
    expect(tampered.valid).toBe(false);
    expect(tampered.code).toBe('REJECTED_DIGEST_MISMATCH');
  });

  it('signs and verifies certificates with ECDSA-P256-SHA256 and rejects expired certificates and revoked keys', async () => {
    const signer = new LocalTestOnlyPemSignerAdapter({
      keyId: 'KEY-CERT-P256-01',
      algorithm: 'ECDSA-P256-SHA256',
    });
    const keyDesc: RegisteredPublicKeyDescriptor = {
      keyId: signer.keyId,
      algorithm: signer.algorithm,
      publicKeyPem: signer.publicKeyPem,
      keyFingerprintSha256: signer.keyFingerprintSha256,
      environment: 'TEST_ONLY',
      status: 'ACTIVE',
    };

    const signed = await signCertificateEnvelope(
      {
        certificateId: 'CERT-2026-001',
        subjectHash: sha256('subject'),
        canonicalRevision: 'REV-3',
        verdict: 'UNPROVEN',
        evidenceHeadDigest: sha256('ev-head'),
        issuedAtIso: '2026-12-22T08:00:00.000Z',
        validUntilIso: '2026-12-23T08:00:00.000Z',
      },
      signer
    );
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;

    const ok = verifySignedCertificateEnvelope({
      envelope: signed.envelope,
      key: keyDesc,
      evaluationTimeMs: Date.parse('2026-12-22T12:00:00.000Z'),
    });
    expect(ok.valid).toBe(true);
    expect(ok.code).toBe('VALID_SIGNATURE_UNPROVEN_ANCHOR');

    const expired = verifySignedCertificateEnvelope({
      envelope: signed.envelope,
      key: keyDesc,
      evaluationTimeMs: Date.parse('2026-12-24T00:00:00.000Z'),
    });
    expect(expired.valid).toBe(false);
    expect(expired.code).toBe('REJECTED_EXPIRED_CERTIFICATE');

    const unknownKey = verifySignedCertificateEnvelope({
      envelope: signed.envelope,
      key: null,
    });
    expect(unknownKey.valid).toBe(false);
    expect(unknownKey.code).toBe('REJECTED_UNKNOWN_KEY');
  });

  it('enforces all monotonic anti-rollback checkpoint rejection rules', () => {
    const baseInput = {
      requestId: 'REQ-CP-002',
      storeId: 'SECP-MAIN-STORE',
      environment: 'PRODUCTION' as const,
      callerScope: 'PRODUCTION' as const,
      monotonicSequence: 5,
      ledgerHeadDigest: sha256('head-5'),
      stateSnapshotDigest: sha256('state-5'),
      revocationStateDigest: sha256('rev-5'),
      issuedAtIso: '2026-12-22T08:00:00.000Z',
      validUntilIso: '2026-12-23T08:00:00.000Z',
      evaluationTimeMs: Date.parse('2026-12-22T09:00:00.000Z'),
    };

    const accepted = evaluateMonotonicCheckpointCommit({
      input: baseInput,
      existingByRequestId: null,
      existingAtSequence: null,
      highWater: { monotonicSequence: 4, ledgerHeadDigest: sha256('head-4') },
    });
    expect(accepted.ok).toBe(true);
    expect(accepted.decisionCode).toBe('ACCEPTED');

    const replayed = evaluateMonotonicCheckpointCommit({
      input: baseInput,
      existingByRequestId: { payloadDigestSha256: sha256('old') },
      existingAtSequence: null,
      highWater: { monotonicSequence: 4, ledgerHeadDigest: sha256('head-4') },
    });
    expect(replayed.ok).toBe(false);
    expect(replayed.decisionCode).toBe('REJECTED_REPLAYED_REQUEST');

    const conflict = evaluateMonotonicCheckpointCommit({
      input: baseInput,
      existingByRequestId: null,
      existingAtSequence: {
        ledgerHeadDigest: sha256('other-head'),
        stateSnapshotDigest: sha256('state-5'),
        revocationStateDigest: sha256('rev-5'),
      },
      highWater: { monotonicSequence: 5, ledgerHeadDigest: sha256('other-head') },
    });
    expect(conflict.ok).toBe(false);
    expect(conflict.decisionCode).toBe('REJECTED_CONFLICTING_SEQUENCE_DIGEST');

    const stale = evaluateMonotonicCheckpointCommit({
      input: { ...baseInput, monotonicSequence: 3 },
      existingByRequestId: null,
      existingAtSequence: null,
      highWater: { monotonicSequence: 4, ledgerHeadDigest: sha256('head-4') },
    });
    expect(stale.ok).toBe(false);
    expect(stale.decisionCode).toBe('REJECTED_STALE_SEQUENCE');

    const trustElev = evaluateMonotonicCheckpointCommit({
      input: { ...baseInput, callerScope: 'TEST_ONLY' },
      existingByRequestId: null,
      existingAtSequence: null,
      highWater: null,
    });
    expect(trustElev.ok).toBe(false);
    expect(trustElev.decisionCode).toBe('REJECTED_TRUST_ELEVATION');

    const expired = evaluateMonotonicCheckpointCommit({
      input: { ...baseInput, evaluationTimeMs: Date.parse('2026-12-25T00:00:00.000Z') },
      existingByRequestId: null,
      existingAtSequence: null,
      highWater: null,
    });
    expect(expired.ok).toBe(false);
    expect(expired.decisionCode).toBe('REJECTED_EXPIRED_RECEIPT');
  });

  it('preserves fail-closed UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY invariant', () => {
    const status = UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY.getStatus();
    expect(status.backendStatus).toBe('UNAVAILABLE');
    expect(status.isProductionAuthoritative).toBe(false);
  });
});
