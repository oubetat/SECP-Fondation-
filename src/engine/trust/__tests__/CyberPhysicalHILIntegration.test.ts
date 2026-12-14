import { describe, it, expect, beforeEach } from 'vitest';
import { generateKeyPairSync, createSign } from 'crypto';
import { CyberPhysicalHILTestHarness, HILPathologyType } from '../CyberPhysicalHILTestHarness';
import { GoldenTurbineTestArticle } from '../GoldenTurbineTestArticle';

describe('SECP Cyber-Physical HIL Test Harness & Boundary Qualification', () => {
  beforeEach(() => {
    CyberPhysicalHILTestHarness.resetReplayAuditLog();
  });

  it('should generate and verify a valid GTTA-101 emulated package under TEST_EMULATED scope', () => {
    const pkg = CyberPhysicalHILTestHarness.createValidEmulatedPackage();
    expect(pkg.measurementEnvelope.provenance).toBe('TEST_EMULATED');
    expect(pkg.measurementEnvelope.testOnlyFlag).toBe(true);

    const proof = CyberPhysicalHILTestHarness.verifyCyberPhysicalChain(pkg, GoldenTurbineTestArticle.CANONICAL_REVISION_A, false);
    expect(proof.cyberPhysicalVerdict).toBe('PASS');
    expect(proof.verificationStatus).toBe('PROVEN');
    expect(proof.provenance).toBe('TEST_EMULATED');
    expect(proof.testOnlyFlag).toBe(true);
  });

  it('should enforce FAIL-CLOSED rule and refuse production release for TEST_EMULATED evidence', () => {
    const pkg = CyberPhysicalHILTestHarness.createValidEmulatedPackage();
    
    // Attempt to request production release requiring physical production evidence
    const proof = CyberPhysicalHILTestHarness.verifyCyberPhysicalChain(pkg, GoldenTurbineTestArticle.CANONICAL_REVISION_A, true);
    expect(proof.cyberPhysicalVerdict).toBe('NOT_PROVISIONED');
    expect(proof.verificationStatus).toBe('NOT_PROVISIONED');
    expect(proof.failReason).toContain('FAIL_CLOSED');
  });

  it('should block a PRODUCTION_PHYSICAL package when hardware keys are not provisioned in production trust registries', () => {
    const pkg = CyberPhysicalHILTestHarness.createValidEmulatedPackage();
    const spoofedProdPkg = JSON.parse(JSON.stringify(pkg));
    for (const key of Object.keys(spoofedProdPkg)) {
      spoofedProdPkg[key].provenance = 'PRODUCTION_PHYSICAL';
      spoofedProdPkg[key].testOnlyFlag = false;
    }

    const proof = CyberPhysicalHILTestHarness.verifyCyberPhysicalChain(
      spoofedProdPkg,
      GoldenTurbineTestArticle.CANONICAL_REVISION_A,
      true
    );
    expect(proof.cyberPhysicalVerdict).toBe('REJECTED');
    expect(proof.failReason).toContain('SIGNATURE_FORGERY');
  });

  const pathologies: { type: HILPathologyType; expectedReasonSubstring: string }[] = [
    { type: 'REPLAY_ATTACK', expectedReasonSubstring: 'REPLAY_ATTACK' },
    { type: 'SIGNATURE_FORGERY', expectedReasonSubstring: 'SIGNATURE_FORGERY' },
    { type: 'SERIAL_SUBSTITUTION', expectedReasonSubstring: 'SERIAL_SUBSTITUTION' },
    { type: 'REVISION_SUBSTITUTION', expectedReasonSubstring: 'REVISION_SUBSTITUTION' },
    { type: 'CALIBRATION_EXPIRY', expectedReasonSubstring: 'CALIBRATION_EXPIRY' },
    { type: 'MACHINE_IDENTITY_SUBSTITUTION', expectedReasonSubstring: 'MACHINE_IDENTITY_SUBSTITUTION' },
    { type: 'CERTIFICATE_SUBSTITUTION', expectedReasonSubstring: 'CERTIFICATE_SUBSTITUTION' },
    { type: 'MEASUREMENT_MUTATION', expectedReasonSubstring: 'MEASUREMENT_MUTATION' }
  ];

  pathologies.forEach(({ type, expectedReasonSubstring }) => {
    it(`should detect and block 100% of injected pathology under TEST_EMULATED scope: ${type}`, () => {
      const basePkg = CyberPhysicalHILTestHarness.createValidEmulatedPackage();

      if (type === 'REPLAY_ATTACK') {
        const firstProof = CyberPhysicalHILTestHarness.verifyCyberPhysicalChain(
          basePkg,
          GoldenTurbineTestArticle.CANONICAL_REVISION_A,
          false
        );
        expect(firstProof.cyberPhysicalVerdict).toBe('PASS');
      }

      const pathologyPkg = CyberPhysicalHILTestHarness.createPathologyEmulatedPackage(type, basePkg);
      const proof = CyberPhysicalHILTestHarness.verifyCyberPhysicalChain(
        pathologyPkg,
        GoldenTurbineTestArticle.CANONICAL_REVISION_A,
        false
      );

      expect(proof.cyberPhysicalVerdict).toBe('REJECTED');
      expect(proof.failReason).toBeDefined();
      expect(proof.failReason).toContain(expectedReasonSubstring);
    });
  });

  it('blocks replay of an identical valid package without any REPLAYED status flag', () => {
    const validPkg = CyberPhysicalHILTestHarness.createValidEmulatedPackage();
    const first = CyberPhysicalHILTestHarness.verifyCyberPhysicalChain(
      validPkg,
      GoldenTurbineTestArticle.CANONICAL_REVISION_A,
      false
    );
    expect(first.cyberPhysicalVerdict).toBe('PASS');

    const replay = CyberPhysicalHILTestHarness.verifyCyberPhysicalChain(
      JSON.parse(JSON.stringify(validPkg)),
      GoldenTurbineTestArticle.CANONICAL_REVISION_A,
      false
    );
    expect(replay.cyberPhysicalVerdict).toBe('REJECTED');
    expect(replay.failReason).toContain('REPLAY_ATTACK');
  });

  it('blocks cryptographic signature forgery without any sentinel substring in signature or status', () => {
    const validPkg = CyberPhysicalHILTestHarness.createValidEmulatedPackage();
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const signer = createSign('SHA256');
    signer.update(CyberPhysicalHILTestHarness.computeMeasurementPayload(validPkg.measurementEnvelope), 'utf8');

    const tamperedPkg = {
      ...validPkg,
      measurementEnvelope: {
        ...validPkg.measurementEnvelope,
        signature: signer.sign(privateKey, 'hex'),
        verificationStatus: 'PROVEN' as const
      }
    };

    const proof = CyberPhysicalHILTestHarness.verifyCyberPhysicalChain(
      tamperedPkg,
      GoldenTurbineTestArticle.CANONICAL_REVISION_A,
      false
    );
    expect(proof.cyberPhysicalVerdict).toBe('REJECTED');
    expect(proof.failReason).toContain('SIGNATURE_FORGERY');
  });

  it('blocks post-signing payload mutation of measurement values even when signature bytes are untouched', () => {
    const validPkg = CyberPhysicalHILTestHarness.createValidEmulatedPackage();
    const tamperedFeatures = validPkg.measurementEnvelope.featureMeasurements.map((f, idx) =>
      idx === 0 ? { ...f, measuredValueMm: f.measuredValueMm + 0.0001 } : f
    );

    const mutatedPkg = {
      ...validPkg,
      measurementEnvelope: {
        ...validPkg.measurementEnvelope,
        featureMeasurements: tamperedFeatures,
        verificationStatus: 'PROVEN' as const
      }
    };

    const proof = CyberPhysicalHILTestHarness.verifyCyberPhysicalChain(
      mutatedPkg,
      GoldenTurbineTestArticle.CANONICAL_REVISION_A,
      false
    );
    expect(proof.cyberPhysicalVerdict).toBe('REJECTED');
    expect(proof.failReason).toContain('SIGNATURE_FORGERY');
  });

  it('blocks unenrolled machine identities without relying on UNENROLLED substring', () => {
    const validPkg = CyberPhysicalHILTestHarness.createValidEmulatedPackage();
    const swappedMachinePkg = {
      ...validPkg,
      machineIdentity: {
        ...validPkg.machineIdentity,
        machineId: 'CNC-MILL-EXTERNAL-42',
        verificationStatus: 'PROVEN' as const
      }
    };

    const proof = CyberPhysicalHILTestHarness.verifyCyberPhysicalChain(
      swappedMachinePkg,
      GoldenTurbineTestArticle.CANONICAL_REVISION_A,
      false
    );
    expect(proof.cyberPhysicalVerdict).toBe('REJECTED');
    expect(proof.failReason).toContain('MACHINE_IDENTITY_SUBSTITUTION');
  });

  it('blocks unknown, key-substituted, or expired certification authorities without relying on UNACCREDITED substring', () => {
    const basePkg = CyberPhysicalHILTestHarness.createValidEmulatedPackage();

    const unknownCaPkg = {
      ...basePkg,
      certificationAuthority: {
        ...basePkg.certificationAuthority,
        authorityId: 'CA-SHADOW-AUTHORITY-99',
        verificationStatus: 'PROVEN' as const
      }
    };
    const unknownProof = CyberPhysicalHILTestHarness.verifyCyberPhysicalChain(
      unknownCaPkg,
      GoldenTurbineTestArticle.CANONICAL_REVISION_A,
      false
    );
    expect(unknownProof.cyberPhysicalVerdict).toBe('REJECTED');
    expect(unknownProof.failReason).toContain('CERTIFICATE_SUBSTITUTION');

    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const pinnedKeySpoofPkg = {
      ...basePkg,
      certificationAuthority: {
        ...basePkg.certificationAuthority,
        publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }) as string,
        verificationStatus: 'PROVEN' as const
      }
    };
    const keySpoofProof = CyberPhysicalHILTestHarness.verifyCyberPhysicalChain(
      pinnedKeySpoofPkg,
      GoldenTurbineTestArticle.CANONICAL_REVISION_A,
      false
    );
    expect(keySpoofProof.cyberPhysicalVerdict).toBe('REJECTED');
    expect(keySpoofProof.failReason).toContain('CERTIFICATE_SUBSTITUTION');
  });
});
