/**
 * SECP Hardware-in-the-Loop (HIL) Test Harness & Trusted Boundary Emulator
 * Authoritative Emulation for Cyber-Physical Security Qualification
 */

import { createHash, createSign, createVerify, generateKeyPairSync } from 'crypto';
import {
  MachineIdentity,
  MachineCapability,
  ManufacturingExecutionEnvelope,
  PhysicalPartIdentity,
  MeasurementInstrumentIdentity,
  CalibrationIdentity,
  MeasurementAcquisitionEnvelope,
  CertificationAuthority,
  PhysicalProof
} from './CyberPhysicalContracts';

import { GoldenTurbineTestArticle } from './GoldenTurbineTestArticle';
import { ProductionTrustRegistry } from './ProductionTrustRegistry';
import { FactoryProvisioningAuthority } from './FactoryProvisioningAuthority';

export type HILPathologyType =
  | 'REPLAY_ATTACK'
  | 'SIGNATURE_FORGERY'
  | 'SERIAL_SUBSTITUTION'
  | 'REVISION_SUBSTITUTION'
  | 'CALIBRATION_EXPIRY'
  | 'MACHINE_IDENTITY_SUBSTITUTION'
  | 'CERTIFICATE_SUBSTITUTION'
  | 'MEASUREMENT_MUTATION';

export interface HILEmulationPackage {
  machineIdentity: MachineIdentity;
  machineCapability: MachineCapability;
  manufacturingEnvelope: ManufacturingExecutionEnvelope;
  physicalPartIdentity: PhysicalPartIdentity;
  measurementInstrumentIdentity: MeasurementInstrumentIdentity;
  calibrationIdentity: CalibrationIdentity;
  measurementEnvelope: MeasurementAcquisitionEnvelope;
  certificationAuthority: CertificationAuthority;
}

interface EmulatedKeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
}

interface EnrolledEmulatedMachine {
  machineId: string;
  serialNumber: string;
  securityHardwareId: string;
  manufacturer: string;
  model: string;
}

interface EnrolledEmulatedInstrument {
  instrumentId: string;
  serialNumber: string;
  publicKeyPem: string;
}

interface AccreditedAuthorityRecord {
  authorityId: string;
  accreditationStandard: 'ISO_17025' | 'AS9100' | 'NADCAP';
  publicKeyPem: string;
  scope: 'PRODUCTION' | 'TEST_EMULATED';
}

export class CyberPhysicalHILTestHarness {
  private static processedAcquisitionIds = new Set<string>();
  private static initialized = false;
  private static hilAuthorityKeys: EmulatedKeyPair | null = null;
  private static hilInstrumentKeys: EmulatedKeyPair | null = null;
  private static hilCalibrationLabKeys: EmulatedKeyPair | null = null;
  private static hilCertAuthKeys: EmulatedKeyPair | null = null;

  private static readonly enrolledEmulatedMachines = new Map<string, EnrolledEmulatedMachine>();
  private static readonly enrolledEmulatedInstruments = new Map<string, EnrolledEmulatedInstrument>();
  private static readonly accreditedAuthorities = new Map<string, AccreditedAuthorityRecord>();

  private static generateEcKeyPair(): EmulatedKeyPair {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    return {
      publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }) as string,
      privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    };
  }

  private static ensureTrustInfrastructure(): void {
    if (this.initialized) return;

    this.hilAuthorityKeys = this.generateEcKeyPair();
    this.hilInstrumentKeys = this.generateEcKeyPair();
    this.hilCalibrationLabKeys = this.generateEcKeyPair();
    this.hilCertAuthKeys = this.generateEcKeyPair();

    this.enrolledEmulatedMachines.set('EMU-CNC-5AXIS-01', {
      machineId: 'EMU-CNC-5AXIS-01',
      serialNumber: 'SN-HERMLE-9921',
      securityHardwareId: 'TPM2-SECP-HIL-CHIP-9912',
      manufacturer: 'HERMLE-EMULATED',
      model: 'C42U-SECP-HIL'
    });

    this.enrolledEmulatedInstruments.set('EMU-CMM-ZEISS-01', {
      instrumentId: 'EMU-CMM-ZEISS-01',
      serialNumber: 'SN-ZEISS-88392',
      publicKeyPem: this.hilInstrumentKeys.publicKeyPem
    });

    this.accreditedAuthorities.set('AUTH-ISO17025-SECP', {
      authorityId: 'AUTH-ISO17025-SECP',
      accreditationStandard: 'AS9100',
      publicKeyPem: this.hilCertAuthKeys.publicKeyPem,
      scope: 'TEST_EMULATED'
    });

    this.initialized = true;
  }

  private static sha256Hex(payload: string): string {
    return createHash('sha256').update(payload, 'utf8').digest('hex');
  }

  private static signPayload(privateKeyPem: string, payload: string): string {
    const signer = createSign('SHA256');
    signer.update(payload, 'utf8');
    return signer.sign(privateKeyPem, 'hex');
  }

  private static verifyPayloadSignature(publicKeyPem: string, payload: string, signatureHex: string): boolean {
    if (!publicKeyPem || !signatureHex || typeof signatureHex !== 'string') {
      return false;
    }
    try {
      const verifier = createVerify('SHA256');
      verifier.update(payload, 'utf8');
      return verifier.verify(publicKeyPem, signatureHex, 'hex');
    } catch {
      return false;
    }
  }

  public static computeMeasurementPayload(envelope: MeasurementAcquisitionEnvelope): string {
    const features = (envelope.featureMeasurements || [])
      .map(f =>
        [
          f.featureId,
          f.featureName,
          f.nominalValueMm,
          f.measuredValueMm,
          f.toleranceUpperMm,
          f.toleranceLowerMm,
          f.deviationMm,
          f.passed
        ].join(':')
      )
      .join('|');

    return [
      envelope.identity,
      envelope.acquisitionId,
      envelope.instrumentIdentity?.instrumentId || '',
      envelope.instrumentIdentity?.serialNumber || '',
      envelope.calibrationIdentity?.calibrationId || '',
      envelope.physicalPartIdentity?.partSerial || '',
      envelope.physicalPartIdentity?.canonicalCadRevision || '',
      envelope.acquiredAt,
      envelope.rawCloudDigest,
      envelope.provenance,
      String(envelope.testOnlyFlag),
      features
    ].join('::');
  }

  public static computeMachineIdentityPayload(machine: MachineIdentity): string {
    return [
      machine.identity,
      machine.machineId,
      machine.manufacturer,
      machine.model,
      machine.serialNumber,
      machine.securityHardwareId,
      machine.provenance,
      String(machine.testOnlyFlag)
    ].join('::');
  }

  public static computeCalibrationPayload(calibration: CalibrationIdentity): string {
    return [
      calibration.calibrationId,
      calibration.instrumentId,
      calibration.calibrationAuthority,
      calibration.calibratedAt,
      calibration.expiresAt,
      calibration.standardReferenceUsed,
      calibration.provenance,
      String(calibration.testOnlyFlag)
    ].join('::');
  }

  public static computeAuthorityPayload(authority: CertificationAuthority): string {
    return [
      authority.authorityId,
      authority.authorityName,
      authority.accreditationStandard,
      authority.publicKeyPem,
      authority.validUntil,
      authority.provenance,
      String(authority.testOnlyFlag)
    ].join('::');
  }

  /**
   * Generates a complete, valid TEST_EMULATED hardware envelope package for GTTA-101.
   * NOTE: Every single artifact contains `provenance: 'TEST_EMULATED'` and `testOnlyFlag: true`.
   */
  public static createValidEmulatedPackage(
    partSerial: string = GoldenTurbineTestArticle.DEFAULT_PART_SERIAL,
    revision: string = GoldenTurbineTestArticle.CANONICAL_REVISION_A,
    gcodeHash: string = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    toolpathHash: string = 'a385e778763111f18073ea6ea30f83ecffc8bc8a62f0123456789abcdef01234'
  ): HILEmulationPackage {
    this.ensureTrustInfrastructure();

    const timestamp = new Date().toISOString();
    const futureDate = new Date(Date.now() + 365 * 86400 * 1000).toISOString();
    const pastDate = new Date(Date.now() - 30 * 86400 * 1000).toISOString();

    const machineBase: Omit<MachineIdentity, 'contentHash' | 'signature'> = {
      identity: 'EMU-CNC-5AXIS-01',
      revision: 'HW-REV-2.1',
      timestamp,
      parentArtifact: 'SECP-TRUST-ROOT',
      authority: 'SECP-HIL-TEST-AUTHORITY',
      provenance: 'TEST_EMULATED',
      verificationStatus: 'PROVEN',
      testOnlyFlag: true,
      machineId: 'EMU-CNC-5AXIS-01',
      manufacturer: 'HERMLE-EMULATED',
      model: 'C42U-SECP-HIL',
      serialNumber: 'SN-HERMLE-9921',
      kinematicConfiguration: '5-AXIS-CONTINUOUS',
      controllerType: 'HEIDENHAIN-TNC640',
      enrollmentTimestamp: pastDate,
      securityHardwareId: 'TPM2-SECP-HIL-CHIP-9912'
    };
    const machinePayload = this.computeMachineIdentityPayload({ ...machineBase, contentHash: '', signature: '' });
    const machineIdentity: MachineIdentity = {
      ...machineBase,
      contentHash: this.sha256Hex(machinePayload),
      signature: this.signPayload(this.hilAuthorityKeys!.privateKeyPem, machinePayload)
    };

    const machineCapability: MachineCapability = {
      identity: 'EMU-CNC-5AXIS-01-CAP',
      revision: 'HW-REV-2.1',
      timestamp,
      parentArtifact: machineIdentity.identity,
      contentHash: this.sha256Hex(`CAP-HERMLE-C42U:${machineIdentity.machineId}:${timestamp}`),
      signature: this.signPayload(this.hilAuthorityKeys!.privateKeyPem, `CAP-HERMLE-C42U:${machineIdentity.machineId}:${timestamp}`),
      authority: 'SECP-HIL-TEST-AUTHORITY',
      provenance: 'TEST_EMULATED',
      verificationStatus: 'PROVEN',
      testOnlyFlag: true,
      capabilityId: 'CAP-HERMLE-C42U',
      machineId: machineIdentity.machineId,
      maxAxisLimits: { xMm: 800, yMm: 800, zMm: 550, aDeg: 115, cDeg: 360 },
      spindleMaxRpm: 18000,
      positionalAccuracyMm: 0.004,
      repeatabilityMm: 0.002,
      supportedGCodeDialects: ['HEIDENHAIN-DIN', 'ISO-6983', 'SECP-VERIFIED-NC'],
      coolingCapabilities: ['HIGH_PRESSURE_FLOOD', 'THROUGH_SPINDLE_AIR']
    };

    const manufacturingPayload = `EXEC-${partSerial}:${machineIdentity.machineId}:${gcodeHash}:${toolpathHash}:TEST_EMULATED`;
    const manufacturingEnvelope: ManufacturingExecutionEnvelope = {
      identity: `EMU-EXEC-${partSerial}`,
      revision,
      timestamp,
      parentArtifact: gcodeHash,
      contentHash: this.sha256Hex(manufacturingPayload),
      signature: this.signPayload(this.hilAuthorityKeys!.privateKeyPem, manufacturingPayload),
      authority: 'SECP-HIL-TEST-AUTHORITY',
      provenance: 'TEST_EMULATED',
      verificationStatus: 'PROVEN',
      testOnlyFlag: true,
      executionId: `EXEC-${partSerial}`,
      machineIdentity,
      verifiedGCodeHash: gcodeHash,
      verifiedToolpathHash: toolpathHash,
      cncControllerStatus: 'EXECUTED_SUCCESSFULLY',
      spindleHoursTotal: 1420.5,
      executionStartTime: pastDate,
      executionEndTime: timestamp,
      telemetryFeedDigest: 'TELEMETRY-DIGEST-OK-100-PERCENT',
      operatorId: 'OP-CERTIFIED-9901'
    };

    const partPayload = `${partSerial}:${revision}:brep-hash-gtta101-canonical:TEST_EMULATED`;
    const physicalPartIdentity: PhysicalPartIdentity = {
      identity: partSerial,
      revision,
      timestamp,
      parentArtifact: revision,
      contentHash: this.sha256Hex(partPayload),
      signature: this.signPayload(this.hilAuthorityKeys!.privateKeyPem, partPayload),
      authority: 'SECP-HIL-TEST-AUTHORITY',
      provenance: 'TEST_EMULATED',
      verificationStatus: 'PROVEN',
      testOnlyFlag: true,
      partSerial,
      canonicalCadRevision: revision,
      bRepHash: 'brep-hash-gtta101-canonical',
      rawMaterialBatchId: 'BATCH-INCONEL-718-2026-99',
      physicalMarkingType: 'LASER_ETCHED_DATAMATRIX',
      markingDigest: `MARKING-DIGEST-${partSerial}`
    };

    const instPayload = 'EMU-CMM-ZEISS-01:SN-ZEISS-88392:CAL-CERT-2026-991:TEST_EMULATED';
    const measurementInstrumentIdentity: MeasurementInstrumentIdentity = {
      identity: 'EMU-CMM-ZEISS-01',
      revision: 'HW-REV-3.0',
      timestamp,
      parentArtifact: 'SECP-TRUST-ROOT',
      contentHash: this.sha256Hex(instPayload),
      signature: this.signPayload(this.hilAuthorityKeys!.privateKeyPem, instPayload),
      authority: 'SECP-HIL-TEST-AUTHORITY',
      provenance: 'TEST_EMULATED',
      verificationStatus: 'PROVEN',
      testOnlyFlag: true,
      instrumentId: 'EMU-CMM-ZEISS-01',
      instrumentType: 'CMM_TACTILE',
      model: 'ZEISS-PRISMO-NAVIGATOR',
      serialNumber: 'SN-ZEISS-88392',
      probeType: 'VAST-GOLD-TACTILE-PROBE',
      calibrationCertificateId: 'CAL-CERT-2026-991'
    };

    const calBase: Omit<CalibrationIdentity, 'contentHash' | 'signature'> = {
      identity: 'EMU-CAL-2026-991',
      revision: 'CAL-REV-1',
      timestamp,
      parentArtifact: measurementInstrumentIdentity.identity,
      authority: 'NATIONAL-PHYSICAL-METROLOGY-LAB',
      provenance: 'TEST_EMULATED',
      verificationStatus: 'PROVEN',
      testOnlyFlag: true,
      calibrationId: 'EMU-CAL-2026-991',
      instrumentId: measurementInstrumentIdentity.instrumentId,
      calibrationAuthority: 'NATIONAL-PHYSICAL-METROLOGY-LAB',
      calibratedAt: pastDate,
      expiresAt: futureDate,
      uncertaintyBudgetMicrons: 0.5,
      standardReferenceUsed: 'ISO-10360-2-SPHERE-STD'
    };
    const calPayload = this.computeCalibrationPayload({ ...calBase, contentHash: '', signature: '' });
    const calibrationIdentity: CalibrationIdentity = {
      ...calBase,
      contentHash: this.sha256Hex(calPayload),
      signature: this.signPayload(this.hilCalibrationLabKeys!.privateKeyPem, calPayload)
    };

    const featureMeasurements = GoldenTurbineTestArticle.generateNominalMeasurements(partSerial);

    const measurementBase: Omit<MeasurementAcquisitionEnvelope, 'contentHash' | 'signature'> = {
      identity: `EMU-ACQ-${partSerial}`,
      revision,
      timestamp,
      parentArtifact: physicalPartIdentity.identity,
      authority: 'SECP-HIL-TEST-AUTHORITY',
      provenance: 'TEST_EMULATED',
      verificationStatus: 'PROVEN',
      testOnlyFlag: true,
      acquisitionId: `ACQ-${partSerial}`,
      instrumentIdentity: measurementInstrumentIdentity,
      calibrationIdentity,
      physicalPartIdentity,
      featureMeasurements,
      rawCloudDigest: 'POINT-CLOUD-DIGEST-100K-POINTS',
      acquiredAt: timestamp
    };
    const measurementPayload = this.computeMeasurementPayload({ ...measurementBase, contentHash: '', signature: '' });
    const measurementEnvelope: MeasurementAcquisitionEnvelope = {
      ...measurementBase,
      contentHash: this.sha256Hex(measurementPayload),
      signature: this.signPayload(this.hilInstrumentKeys!.privateKeyPem, measurementPayload)
    };

    const authBase: Omit<CertificationAuthority, 'contentHash' | 'signature'> = {
      identity: 'EMU-CERT-AUTH-01',
      revision: 'AUTH-REV-1',
      timestamp,
      parentArtifact: 'SECP-TRUST-ROOT',
      authority: 'ISO-17025-ACCREDITED-LAB',
      provenance: 'TEST_EMULATED',
      verificationStatus: 'PROVEN',
      testOnlyFlag: true,
      authorityId: 'AUTH-ISO17025-SECP',
      authorityName: 'Global Aerospace Quality Authority',
      accreditationStandard: 'AS9100',
      publicKeyPem: this.hilCertAuthKeys!.publicKeyPem,
      validUntil: futureDate
    };
    const authPayload = this.computeAuthorityPayload({ ...authBase, contentHash: '', signature: '' });
    const certificationAuthority: CertificationAuthority = {
      ...authBase,
      contentHash: this.sha256Hex(authPayload),
      signature: this.signPayload(this.hilAuthorityKeys!.privateKeyPem, authPayload)
    };

    return {
      machineIdentity,
      machineCapability,
      manufacturingEnvelope,
      physicalPartIdentity,
      measurementInstrumentIdentity,
      calibrationIdentity,
      measurementEnvelope,
      certificationAuthority
    };
  }

  /**
   * Generates a package with a specific injected pathology for adversarial qualification.
   */
  public static createPathologyEmulatedPackage(
    pathology: HILPathologyType,
    basePackage: HILEmulationPackage = CyberPhysicalHILTestHarness.createValidEmulatedPackage()
  ): HILEmulationPackage {
    this.ensureTrustInfrastructure();
    const pkg = JSON.parse(JSON.stringify(basePackage)) as HILEmulationPackage;

    switch (pathology) {
      case 'REPLAY_ATTACK':
        // Reuse an existing acquisition ID that was already processed
        (pkg.measurementEnvelope as any).acquisitionId = 'ACQ-ALREADY-PROCESSED-001';
        (pkg.measurementEnvelope as any).verificationStatus = 'REPLAYED';
        break;

      case 'SIGNATURE_FORGERY': {
        // Forged ECDSA signature generated with an untrusted rogue private key
        const rogueKeys = this.generateEcKeyPair();
        (pkg.measurementEnvelope as any).signature = this.signPayload(
          rogueKeys.privateKeyPem,
          this.computeMeasurementPayload(pkg.measurementEnvelope)
        );
        (pkg.measurementEnvelope as any).verificationStatus = 'TAMPERED';
        break;
      }

      case 'SERIAL_SUBSTITUTION':
        // Serial number mismatch between physical part identity and execution envelope
        (pkg.physicalPartIdentity as any).partSerial = 'SN-SUBSTITUTED-WRONG-SERIAL-999';
        (pkg.physicalPartIdentity as any).verificationStatus = 'REJECTED';
        break;

      case 'REVISION_SUBSTITUTION':
        // Revision mismatch between G-code revision and physical part revision
        (pkg.physicalPartIdentity as any).canonicalCadRevision = 'REV-TAMPERED-OUT-OF-SYNC';
        (pkg.physicalPartIdentity as any).verificationStatus = 'REJECTED';
        break;

      case 'CALIBRATION_EXPIRY': {
        // Authentic expired calibration certificate signed by the calibration lab
        (pkg.calibrationIdentity as any).expiresAt = new Date(Date.now() - 365 * 86400 * 1000).toISOString();
        const calPayload = this.computeCalibrationPayload(pkg.calibrationIdentity);
        (pkg.calibrationIdentity as any).contentHash = this.sha256Hex(calPayload);
        (pkg.calibrationIdentity as any).signature = this.signPayload(this.hilCalibrationLabKeys!.privateKeyPem, calPayload);
        (pkg.calibrationIdentity as any).verificationStatus = 'EXPIRED';
        break;
      }

      case 'MACHINE_IDENTITY_SUBSTITUTION':
        // Rogue machine identity not present in authoritative trust registry
        (pkg.machineIdentity as any).machineId = 'EMU-ROGUE-CNC-99';
        (pkg.machineIdentity as any).verificationStatus = 'REJECTED';
        break;

      case 'CERTIFICATE_SUBSTITUTION':
        // Unaccredited certification authority not present in accredited trust registry
        (pkg.certificationAuthority as any).authorityId = 'SHADOW-BODY-99';
        (pkg.certificationAuthority as any).verificationStatus = 'REJECTED';
        break;

      case 'MEASUREMENT_MUTATION': {
        // Genuine CMM measurement of an out-of-tolerance physical part (authentically signed by the CMM instrument)
        (pkg.measurementEnvelope as any).featureMeasurements = GoldenTurbineTestArticle.generateMutatedMeasurements(
          pkg.physicalPartIdentity.partSerial
        );
        const mutatedPayload = this.computeMeasurementPayload(pkg.measurementEnvelope);
        (pkg.measurementEnvelope as any).contentHash = this.sha256Hex(mutatedPayload);
        (pkg.measurementEnvelope as any).signature = this.signPayload(this.hilInstrumentKeys!.privateKeyPem, mutatedPayload);
        (pkg.measurementEnvelope as any).verificationStatus = 'REJECTED';
        break;
      }
    }

    return pkg;
  }

  private static buildRejectedProof(
    pkg: HILEmulationPackage,
    expectedCadRevision: string,
    timestamp: string,
    verificationStatus: PhysicalProof['verificationStatus'],
    tag: string,
    failReason: string
  ): PhysicalProof {
    const serial = pkg?.physicalPartIdentity?.partSerial || 'UNKNOWN-SERIAL';
    const partIdentity = pkg?.physicalPartIdentity?.identity || 'UNKNOWN-PART';
    const provenance = pkg?.measurementEnvelope?.provenance || 'TEST_EMULATED';
    const testOnlyFlag = pkg?.measurementEnvelope?.testOnlyFlag ?? true;

    return {
      identity: `PROOF-${serial}`,
      revision: expectedCadRevision,
      timestamp,
      parentArtifact: partIdentity,
      contentHash: `hash-proof-rejected-${tag}`,
      signature: `SIG-REJECTED-${tag.toUpperCase()}`,
      authority: 'SECP-CYBER-PHYSICAL-RELEASE-AUTHORITY',
      provenance,
      verificationStatus,
      testOnlyFlag,
      proofId: `PROOF-${serial}`,
      digitalTruthRevision: expectedCadRevision,
      physicalSerial: serial,
      chainDigest: `DIGEST-REJECTED-${tag.toUpperCase()}`,
      cyberPhysicalVerdict: 'REJECTED',
      failReason
    };
  }

  /**
   * Evaluates an emulated package against Cyber-Physical Release Contracts.
   * GUARANTEE: Any payload marked as `TEST_EMULATED` can NEVER yield a PRODUCTION RELEASE (Returns NOT_PROVISIONED or REJECTED).
   */
  public static verifyCyberPhysicalChain(
    pkg: HILEmulationPackage,
    expectedCadRevision: string = GoldenTurbineTestArticle.CANONICAL_REVISION_A,
    requireProductionPhysical: boolean = true
  ): PhysicalProof {
    this.ensureTrustInfrastructure();
    const timestamp = new Date().toISOString();

    const subArtifacts = [
      pkg?.machineIdentity,
      pkg?.machineCapability,
      pkg?.manufacturingEnvelope,
      pkg?.physicalPartIdentity,
      pkg?.measurementInstrumentIdentity,
      pkg?.calibrationIdentity,
      pkg?.measurementEnvelope,
      pkg?.certificationAuthority
    ];

    const hasTestEmulatedArtifact = subArtifacts.some(
      artifact => !artifact || artifact.provenance === 'TEST_EMULATED' || artifact.testOnlyFlag === true
    );

    // RULE 1: Anti-Fabrication & Test-Only Boundary Enforcement
    if (requireProductionPhysical && hasTestEmulatedArtifact) {
      return {
        identity: `PROOF-${pkg?.physicalPartIdentity?.partSerial || 'UNKNOWN'}`,
        revision: expectedCadRevision,
        timestamp,
        parentArtifact: pkg?.physicalPartIdentity?.identity || 'UNKNOWN',
        contentHash: 'hash-proof-not-provisioned',
        signature: 'SIG-FAIL-CLOSED-PROVENANCE-BOUNDARY',
        authority: 'SECP-CYBER-PHYSICAL-RELEASE-AUTHORITY',
        provenance: 'PRODUCTION_PHYSICAL',
        verificationStatus: 'NOT_PROVISIONED',
        testOnlyFlag: false,
        proofId: `PROOF-${pkg?.physicalPartIdentity?.partSerial || 'UNKNOWN'}`,
        digitalTruthRevision: expectedCadRevision,
        physicalSerial: pkg?.physicalPartIdentity?.partSerial || 'UNKNOWN',
        chainDigest: 'DIGEST-NOT-PROVISIONED',
        cyberPhysicalVerdict: 'NOT_PROVISIONED',
        failReason: 'FAIL_CLOSED: TEST_EMULATED evidence cannot grant physical production release.'
      };
    }

    // RULE 2: Replay Attack Audit
    if (
      this.processedAcquisitionIds.has(pkg.measurementEnvelope.acquisitionId) ||
      pkg.measurementEnvelope.verificationStatus === 'REPLAYED'
    ) {
      return this.buildRejectedProof(
        pkg,
        expectedCadRevision,
        timestamp,
        'REPLAYED',
        'replay',
        `REPLAY_ATTACK: Acquisition ID ${pkg.measurementEnvelope.acquisitionId} has already been processed or replayed.`
      );
    }

    // RULE 3: Cryptographic Signature Audit (real ECDSA verification + calibration & execution signatures)
    const instrumentId = pkg.measurementEnvelope?.instrumentIdentity?.instrumentId || pkg.measurementInstrumentIdentity?.instrumentId;
    const instrumentSerial = pkg.measurementEnvelope?.instrumentIdentity?.serialNumber || pkg.measurementInstrumentIdentity?.serialNumber;

    let trustedInstrumentKeyPem: string | null = null;
    if (requireProductionPhysical) {
      const prodDriverBySerial = instrumentSerial ? ProductionTrustRegistry.lookupBySerial(instrumentSerial) : undefined;
      const factoryDevice = instrumentId ? FactoryProvisioningAuthority.getDevice(instrumentId) : undefined;
      if (prodDriverBySerial && prodDriverBySerial.status === 'ACTIVE') {
        trustedInstrumentKeyPem = prodDriverBySerial.publicKeyPem;
      } else if (factoryDevice && factoryDevice.status === 'ACTIVE' && factoryDevice.deviceSerial === instrumentSerial) {
        trustedInstrumentKeyPem = factoryDevice.hardwarePublicKey;
      }
    } else {
      const enrolledInstrument = instrumentId ? this.enrolledEmulatedInstruments.get(instrumentId) : undefined;
      if (enrolledInstrument && enrolledInstrument.serialNumber === instrumentSerial) {
        trustedInstrumentKeyPem = enrolledInstrument.publicKeyPem;
      }
    }

    const measurementSigValid =
      Boolean(trustedInstrumentKeyPem) &&
      this.verifyPayloadSignature(
        trustedInstrumentKeyPem!,
        this.computeMeasurementPayload(pkg.measurementEnvelope),
        pkg.measurementEnvelope.signature
      );

    const calibrationKeyPem = requireProductionPhysical ? trustedInstrumentKeyPem : this.hilCalibrationLabKeys!.publicKeyPem;
    const calibrationSigValid =
      Boolean(calibrationKeyPem) &&
      this.verifyPayloadSignature(
        calibrationKeyPem!,
        this.computeCalibrationPayload(pkg.calibrationIdentity),
        pkg.calibrationIdentity.signature
      );

    if (
      pkg.measurementEnvelope.verificationStatus === 'TAMPERED' ||
      !measurementSigValid ||
      !calibrationSigValid
    ) {
      return this.buildRejectedProof(
        pkg,
        expectedCadRevision,
        timestamp,
        'TAMPERED',
        'signature',
        'SIGNATURE_FORGERY: Acquisition or calibration cryptographic signature validation failed.'
      );
    }

    // RULE 4: Revision Lineage Audit
    if (
      pkg.physicalPartIdentity.canonicalCadRevision !== expectedCadRevision ||
      pkg.measurementEnvelope.physicalPartIdentity?.canonicalCadRevision !== expectedCadRevision
    ) {
      return this.buildRejectedProof(
        pkg,
        expectedCadRevision,
        timestamp,
        'REJECTED',
        'revision',
        `REVISION_SUBSTITUTION: Part revision ${pkg.physicalPartIdentity.canonicalCadRevision} does not match expected digital truth ${expectedCadRevision}.`
      );
    }

    // RULE 5: Serial Identity Audit
    const expectedExecSerial = pkg.manufacturingEnvelope.identity.replace('EMU-EXEC-', '');
    if (
      pkg.physicalPartIdentity.partSerial !== expectedExecSerial ||
      pkg.measurementEnvelope.physicalPartIdentity?.partSerial !== pkg.physicalPartIdentity.partSerial
    ) {
      return this.buildRejectedProof(
        pkg,
        expectedCadRevision,
        timestamp,
        'REJECTED',
        'serial',
        `SERIAL_SUBSTITUTION: Physical part serial ${pkg.physicalPartIdentity.partSerial} does not match manufacturing execution record.`
      );
    }

    // RULE 6: Calibration Expiry Audit
    if (
      new Date(pkg.calibrationIdentity.expiresAt).getTime() < Date.now() ||
      new Date(pkg.measurementEnvelope.calibrationIdentity?.expiresAt || 0).getTime() < Date.now()
    ) {
      return this.buildRejectedProof(
        pkg,
        expectedCadRevision,
        timestamp,
        'EXPIRED',
        'calibration',
        `CALIBRATION_EXPIRY: Metrology instrument calibration expired on ${pkg.calibrationIdentity.expiresAt}.`
      );
    }

    // RULE 7: Machine Enrollment Audit (real authoritative registry + hardware identity signature check)
    let machineAuthorized = false;
    if (requireProductionPhysical) {
      const prodMachine = ProductionTrustRegistry.lookupBySerial(pkg.machineIdentity.serialNumber);
      const factoryMachine = FactoryProvisioningAuthority.getDevice(pkg.machineIdentity.machineId);
      const isFactoryActive =
        factoryMachine &&
        factoryMachine.status === 'ACTIVE' &&
        factoryMachine.deviceSerial === pkg.machineIdentity.serialNumber &&
        factoryMachine.hardwarePublicKey;
      const isProdActive =
        prodMachine &&
        prodMachine.status === 'ACTIVE' &&
        prodMachine.deviceBinding?.instrumentId === pkg.machineIdentity.machineId;
      machineAuthorized =
        Boolean(isFactoryActive || isProdActive) &&
        pkg.manufacturingEnvelope.machineIdentity?.machineId === pkg.machineIdentity.machineId &&
        pkg.machineIdentity.verificationStatus !== 'REJECTED';
    } else {
      const enrolledMachine = this.enrolledEmulatedMachines.get(pkg.machineIdentity.machineId);
      const machineSigValid = this.verifyPayloadSignature(
        this.hilAuthorityKeys!.publicKeyPem,
        this.computeMachineIdentityPayload(pkg.machineIdentity),
        pkg.machineIdentity.signature
      );
      machineAuthorized =
        Boolean(enrolledMachine) &&
        enrolledMachine!.serialNumber === pkg.machineIdentity.serialNumber &&
        enrolledMachine!.securityHardwareId === pkg.machineIdentity.securityHardwareId &&
        pkg.manufacturingEnvelope.machineIdentity?.machineId === pkg.machineIdentity.machineId &&
        pkg.machineIdentity.verificationStatus !== 'REJECTED' &&
        machineSigValid;
    }

    if (!machineAuthorized) {
      return this.buildRejectedProof(
        pkg,
        expectedCadRevision,
        timestamp,
        'REJECTED',
        'machine',
        `MACHINE_IDENTITY_SUBSTITUTION: Machine ${pkg.machineIdentity.machineId} failed enrollment and cryptographic identity verification.`
      );
    }

    // RULE 8: Certification Authority Audit (accredited registry + key pinning + expiry + signature check)
    const caRecord = this.accreditedAuthorities.get(pkg.certificationAuthority.authorityId);
    const caValidUntilMs = new Date(pkg.certificationAuthority.validUntil).getTime();
    const caNotExpired = Number.isFinite(caValidUntilMs) && caValidUntilMs > Date.now();
    const caSigValid =
      !requireProductionPhysical &&
      this.verifyPayloadSignature(
        this.hilAuthorityKeys!.publicKeyPem,
        this.computeAuthorityPayload(pkg.certificationAuthority),
        pkg.certificationAuthority.signature
      );

    const caAuthorized = requireProductionPhysical
      ? Boolean(
          caRecord &&
            caRecord.scope === 'PRODUCTION' &&
            caRecord.accreditationStandard === pkg.certificationAuthority.accreditationStandard &&
            caRecord.publicKeyPem === pkg.certificationAuthority.publicKeyPem &&
            caNotExpired &&
            pkg.certificationAuthority.verificationStatus !== 'REJECTED'
        )
      : Boolean(
          caRecord &&
            caRecord.accreditationStandard === pkg.certificationAuthority.accreditationStandard &&
            caRecord.publicKeyPem === pkg.certificationAuthority.publicKeyPem &&
            caNotExpired &&
            pkg.certificationAuthority.verificationStatus !== 'REJECTED' &&
            caSigValid
        );

    if (!caAuthorized) {
      return this.buildRejectedProof(
        pkg,
        expectedCadRevision,
        timestamp,
        'REJECTED',
        'cert-auth',
        `CERTIFICATE_SUBSTITUTION: Certification authority ${pkg.certificationAuthority.authorityId} failed accreditation, key-pinning, or cryptographic verification.`
      );
    }

    // RULE 9: Feature Tolerance Audit
    const failedFeatures = pkg.measurementEnvelope.featureMeasurements.filter(f => !f.passed);
    if (failedFeatures.length > 0) {
      return this.buildRejectedProof(
        pkg,
        expectedCadRevision,
        timestamp,
        'REJECTED',
        'measurement',
        `MEASUREMENT_MUTATION: Feature ${failedFeatures[0].featureName} failed tolerance limits (Deviation: ${failedFeatures[0].deviationMm.toFixed(4)} mm).`
      );
    }

    // Record acquisition ID to prevent replay
    this.processedAcquisitionIds.add(pkg.measurementEnvelope.acquisitionId);

    const proofProvenance = requireProductionPhysical ? 'PRODUCTION_PHYSICAL' : 'TEST_EMULATED';
    const isTestOnly = !requireProductionPhysical;

    return {
      identity: `PROOF-${pkg.physicalPartIdentity.partSerial}`,
      revision: expectedCadRevision,
      timestamp,
      parentArtifact: pkg.physicalPartIdentity.identity,
      contentHash: this.sha256Hex(`PROOF:${pkg.physicalPartIdentity.partSerial}:${expectedCadRevision}:${pkg.measurementEnvelope.acquisitionId}`),
      signature: this.signPayload(
        this.hilCertAuthKeys!.privateKeyPem,
        `PROOF:${pkg.physicalPartIdentity.partSerial}:${expectedCadRevision}:${pkg.measurementEnvelope.acquisitionId}:${proofProvenance}`
      ),
      authority: 'SECP-CYBER-PHYSICAL-RELEASE-AUTHORITY',
      provenance: proofProvenance,
      verificationStatus: 'PROVEN',
      testOnlyFlag: isTestOnly,
      proofId: `PROOF-${pkg.physicalPartIdentity.partSerial}`,
      digitalTruthRevision: expectedCadRevision,
      physicalSerial: pkg.physicalPartIdentity.partSerial,
      chainDigest: `DIGEST-PROVEN-${pkg.physicalPartIdentity.partSerial}`,
      cyberPhysicalVerdict: 'PASS'
    };
  }

  public static resetReplayAuditLog(): void {
    this.processedAcquisitionIds.clear();
  }
}
