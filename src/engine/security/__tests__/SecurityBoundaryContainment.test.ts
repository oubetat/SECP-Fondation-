import { describe, it, expect, beforeEach } from 'vitest';
import * as nodeCrypto from 'crypto';
import * as polyfillCrypto from '../../../polyfills/crypto';
import { MetrologyEngine } from '../../quality-metrology/MetrologyEngine';
import { QualityGate } from '../../verification/QualityGate';
import { ProductionTrustRegistry } from '../../trust/ProductionTrustRegistry';
import { TrustTestFixtures } from '../../trust/TrustTestFixtures';

describe('SECP-SECURITY-BOUNDARY-CONTAINMENT-001 Independent Verification', () => {
  describe('Scope A: Crypto Polyfill NIST SHA-256 Vectors & Fail-Closed Guarantees', () => {
    const nistVectors: { label: string; input: string; expectedHex: string }[] = [
      {
        label: 'empty string',
        input: '',
        expectedHex: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      },
      {
        label: 'abc',
        input: 'abc',
        expectedHex: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
      },
      {
        label: 'hello',
        input: 'hello',
        expectedHex: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
      },
      {
        label: '448-bit 56-byte boundary (2 blocks)',
        input: 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
        expectedHex: '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
      },
      {
        label: '896-bit 112-byte boundary (2 blocks)',
        input: 'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu',
        expectedHex: 'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1'
      }
    ];

    nistVectors.forEach(({ label, input, expectedHex }) => {
      it(`matches NIST FIPS 180-4 SHA-256 vector for ${label}`, () => {
        expect(polyfillCrypto.pureSha256(input)).toBe(expectedHex);
        expect(polyfillCrypto.createHash('sha256').update(input).digest('hex')).toBe(expectedHex);
        expect(nodeCrypto.createHash('sha256').update(input, 'utf8').digest('hex')).toBe(expectedHex);
      });
    });

    it('handles multi-byte UTF-8, Uint8Array, Buffer, and HMAC-SHA256 identically to Node crypto', () => {
      const utf8Payload = 'héllo-🚀-SECP-Δ-€';
      expect(polyfillCrypto.pureSha256(utf8Payload)).toBe(
        nodeCrypto.createHash('sha256').update(utf8Payload, 'utf8').digest('hex')
      );

      const rawBytes = new Uint8Array([0, 1, 2, 127, 128, 255]);
      expect(polyfillCrypto.createHash('sha256').update(rawBytes).digest('hex')).toBe(
        nodeCrypto.createHash('sha256').update(rawBytes).digest('hex')
      );

      const nodeBuf = Buffer.from('binary-buffer-check', 'utf8');
      expect(polyfillCrypto.createHash('sha256').update(nodeBuf).digest('hex')).toBe(
        nodeCrypto.createHash('sha256').update(nodeBuf).digest('hex')
      );

      const hmacKey = 'secp-hmac-test-key';
      expect(polyfillCrypto.createHmac('sha256', hmacKey).update(utf8Payload).digest('hex')).toBe(
        nodeCrypto.createHmac('sha256', hmacKey).update(utf8Payload, 'utf8').digest('hex')
      );
    });

    it('fails closed for createVerify, createSign, generateKeyPairSync, and unsupported algorithms', () => {
      const verifier = polyfillCrypto.createVerify('SHA256');
      verifier.update('payload');
      expect(() => verifier.verify('publicKey', 'deadbeef')).toThrow(/CRYPTO_UNSUPPORTED_RUNTIME/);

      const signer = polyfillCrypto.createSign('SHA256');
      signer.update('payload');
      expect(() => signer.sign('privateKey')).toThrow(/CRYPTO_UNSUPPORTED_RUNTIME/);

      expect(() => polyfillCrypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })).toThrow(
        /CRYPTO_UNSUPPORTED_RUNTIME/
      );

      expect(() => polyfillCrypto.createHash('sha512')).toThrow(/CRYPTO_UNSUPPORTED_RUNTIME/);
      expect(() => polyfillCrypto.createHmac('sha1', 'key')).toThrow(/CRYPTO_UNSUPPORTED_RUNTIME/);
    });

    it('ensures src/lib/crypto-shim fails closed with CRYPTO_UNSUPPORTED_RUNTIME', async () => {
      const shim = await import('../../../lib/crypto-shim');
      expect(() => shim.createVerify('SHA256').update('payload').verify('pub', 'sig')).toThrow(
        /CRYPTO_UNSUPPORTED_RUNTIME/
      );
      expect(() => shim.verify('SHA256', 'payload', 'pub', 'sig')).toThrow(/CRYPTO_UNSUPPORTED_RUNTIME/);
      expect(() => shim.createSign('SHA256').update('payload').sign('priv')).toThrow(
        /CRYPTO_UNSUPPORTED_RUNTIME/
      );
      expect(() => shim.sign('SHA256', 'payload', 'priv')).toThrow(/CRYPTO_UNSUPPORTED_RUNTIME/);
      expect(() => shim.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })).toThrow(
        /CRYPTO_UNSUPPORTED_RUNTIME/
      );
    });

    it('fails closed on randomBytes and randomUUID when WebCrypto CSPRNG is absent (no Math.random fallback)', () => {
      const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
      Object.defineProperty(globalThis, 'crypto', {
        value: undefined,
        configurable: true,
        writable: true
      });
      try {
        expect(() => polyfillCrypto.randomBytes(16)).toThrow(/CRYPTO_UNSUPPORTED_RUNTIME/);
        expect(() => polyfillCrypto.randomUUID()).toThrow(/CRYPTO_UNSUPPORTED_RUNTIME/);
      } finally {
        if (originalDescriptor) {
          Object.defineProperty(globalThis, 'crypto', originalDescriptor);
        }
      }
    });
  });

  describe('Scope B: Metrology Production Certificate & QualityGate Containment', () => {
    beforeEach(() => {
      MetrologyEngine.clearAuthoritativeState();
      ProductionTrustRegistry.resetForTestHarnessOnly();
    });

    it('rejects unauthenticated PROD_PHYSICAL session and never writes to authoritativeProductionCertificates', () => {
      const plan: any = { planId: 'PLAN-SEC-B1', partRevision: 'REV-A', specifications: [], pointsPerFeature: {} };
      const session: any = {
        sessionId: 'SESS-UNAUTH-PROD-PHYSICAL',
        partInstanceSerialNumber: 'SN-B1',
        measuredFeatures: [],
        evidenceGrade: 'PROD_PHYSICAL'
      };

      expect(() =>
        MetrologyEngine.issueQualityCertificate(session, plan, 'CAD-HASH-B1', 'JOB-B1', true)
      ).toThrow(/PROVENANCE_ERROR/);

      expect(MetrologyEngine.getProductionCertificate('cert-quality-SESS-UNAUTH-PROD-PHYSICAL')).toBeUndefined();
      expect(MetrologyEngine.getCertificate('cert-quality-SESS-UNAUTH-PROD-PHYSICAL')).toBeUndefined();
    });

    it('rejects PROD_PHYSICAL session with signed envelope when measuredFeatures are empty', () => {
      const authorityKeys = TrustTestFixtures.generateEcKeyPair();
      ProductionTrustRegistry.setAuthorityPublicKey(authorityKeys.publicKeyPem);
      const deviceKeys = TrustTestFixtures.generateEcKeyPair();
      const driverId = 'DRV-SEC-B2';
      const instId = 'INST-SEC-B2';
      const driverRecord = TrustTestFixtures.createDriverRecord({
        driverId,
        publicKeyPem: deviceKeys.publicKeyPem,
        deviceSerial: 'SN-SEC-B2',
        instrumentId: instId
      });
      ProductionTrustRegistry.loadProvisionedTrust(
        TrustTestFixtures.createSignedTestManifest([driverRecord], authorityKeys)
      );

      const inst = MetrologyEngine.createInstrument(instId, 'ZEISS-B2', 'ZEISS_CMM_PROBE', 0.001);
      const sessionId = 'SESS-EMPTY-B2';
      const acquiredAt = new Date().toISOString();
      const nonce = 202;
      const points = [{ pointId: 'pt-live-PLAN-B2-F1-1', measuredCoordinates: { x: 1, y: 2, z: 3 } }];
      const payload = [
        'ACQ-SEC-B2',
        sessionId,
        driverId,
        instId,
        inst.calibration.calibrationId,
        acquiredAt,
        nonce,
        points.map(p => `${p.pointId}:${p.measuredCoordinates.x},${p.measuredCoordinates.y},${p.measuredCoordinates.z}`).join('|')
      ].join(':');
      const signer = nodeCrypto.createSign('SHA256');
      signer.update(payload);

      MetrologyEngine.submitAcquisitionEnvelope({
        acquisitionId: 'ACQ-SEC-B2',
        sessionId,
        driverId,
        instrumentId: instId,
        calibrationId: inst.calibration.calibrationId,
        acquiredAt,
        nonce,
        points,
        signature: signer.sign(deviceKeys.privateKeyPem, 'hex')
      });

      const plan: any = { planId: 'PLAN-B2', partRevision: 'REV-A', specifications: [], pointsPerFeature: {} };
      const emptySession: any = {
        sessionId,
        partInstanceSerialNumber: 'SN-SEC-B2',
        instrumentId: instId,
        measuredFeatures: [],
        evidenceGrade: 'PROD_PHYSICAL'
      };

      expect(() =>
        MetrologyEngine.issueQualityCertificate(emptySession, plan, 'CAD-HASH-B2', 'JOB-B2', driverId)
      ).toThrow(/PROVENANCE_ERROR/);
    });

    it('blocks QualityGate.authorizeRelease even if an adversarial SECP-PROD certificate was registered in test map', () => {
      const spoofedAdversarialCert: any = {
        certificateId: 'cert-adv-bypass-01',
        measurementSessionId: 'sess-adv-01',
        partInstanceSerialNumber: 'SN-ADV-01',
        partRevision: 'REV-A',
        cadRevisionHash: 'CAD-HASH-ADV',
        jobId: 'JOB-ADV',
        overallStatus: 'PASS',
        disposition: 'ACCEPTED',
        evaluationTimestamp: new Date().toISOString(),
        rawMeasurementHash: 'NONEMPTYRAWTELEMETRYHASH1234567890ABCDEF',
        evaluationHash: 'NONEMPTYEVALHASH1234567890ABCDEF',
        provenanceHash: 'SECP-PROD-ADVERSARIAL-BYPASS-ATTEMPT',
        evidenceGrade: 'LEVEL_3_PHYSICAL_TELEMETRY'
      };

      MetrologyEngine.registerTestCertificateForAdversarialTest(spoofedAdversarialCert);

      expect(() =>
        QualityGate.authorizeRelease('PART-ADV', 'CAD-HASH-ADV', spoofedAdversarialCert)
      ).toThrow(/RELEASE_DENIED: CERTIFICATE_NOT_AUTHORITATIVE_PRODUCTION/);
    });
  });
});
