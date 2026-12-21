/**
 * SECP Industrial OS v3 — Gate 183 Adversarial & Regression Remediation Test Suite
 *
 * Mission: SECP-GATE183-INDEPENDENT-REPRODUCTION-ROOT-CAUSE-REMEDIATION-001
 */

import { describe, test, expect } from 'vitest';
import { PackageBuilder } from '../PackageBuilder';
import { IndependentReproductionEngine } from '../IndependentReproductionEngine';
import { ReproductionCompareEngine } from '../ReproductionCompareEngine';
import {
  IndependentReproductionOracle,
  buildCanonicalExternalAttestationPayload,
  EXTERNAL_ATTESTATION_SCHEMA_VERSION
} from '../IndependentReproductionOracle';
import { HardAcceptanceGate183 } from '../HardAcceptanceGate183';
import {
  createTestOnlyReproductionHarness,
  type TestOnlyReproductionHarness
} from '../ReproductionCryptographicAuthority';
import { solveDeterministicPackagePhysics, canonicalSerializeRepro } from '../DeterministicPackageSolver';
import {
  TrustedProducerAuthority,
  UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY
} from '../../trust/TrustedProducerAuthority';
import type {
  ReproducibleEngineeringPackage,
  ReproducibilityCertificate,
  ExternalContainerAttestation
} from '../ReproducibilityTypes';
import type { IndependentRunOutput } from '../IndependentReproductionEngine';

let testAttestCounter = 0;

function buildSignedTestOnlyExternalRun(
  pkg: ReproducibleEngineeringPackage,
  baseRun: IndependentRunOutput,
  runnerHarness: TestOnlyReproductionHarness,
  overrides?: {
    attestationId?: string;
    executionSessionId?: string;
    runnerId?: string;
    containerRuntime?: string;
    containerId?: string;
    imageDigestSha256?: string;
    dependencyLockHash?: string;
    environmentFingerprintHash?: string;
    executedPackageId?: string;
    executedCaseId?: string;
    executedPackageVersion?: string;
    executedInputHash?: string;
    executedPackageHash?: string;
    reproducedResultHash?: string;
    reproducedPackageHash?: string;
    reproducedEvidenceHash?: string;
    reproducedRuntimeHash?: string;
    trustStatus?: 'TEST_ONLY' | 'PRODUCTION_TRUSTED';
    isProductionAuthoritative?: boolean;
    logs?: string[];
  }
): IndependentRunOutput {
  const n = ++testAttestCounter;
  const attestationId = overrides?.attestationId ?? `ATTEST-TEST-${n}`;
  const executionSessionId = overrides?.executionSessionId ?? `SESSION-TEST-${n}`;
  const runnerId = overrides?.runnerId ?? 'test-only-container-runner-01';
  const executedAt = '2026-01-01T00:00:00.000Z';
  const unsigned = {
    schemaVersion: EXTERNAL_ATTESTATION_SCHEMA_VERSION,
    attestationId,
    executionSessionId,
    runnerId,
    producerId: runnerHarness.producerId,
    containerRuntime: overrides?.containerRuntime ?? 'containerd/runc',
    containerId: overrides?.containerId ?? `ctr-test-${n}`,
    imageName: 'secp-os/reproducible-runner:v3.183-standalone',
    imageDigestSha256: overrides?.imageDigestSha256 ?? 'sha256:' + 'e'.repeat(64),
    dependencyLockHash: overrides?.dependencyLockHash ?? 'f'.repeat(64),
    environmentFingerprintHash: overrides?.environmentFingerprintHash ?? '1'.repeat(64),
    executedPackageId: overrides?.executedPackageId ?? pkg.manifest.packageId,
    executedCaseId: overrides?.executedCaseId ?? pkg.manifest.caseId,
    executedPackageVersion: overrides?.executedPackageVersion ?? pkg.manifest.packageVersion,
    executedInputHash: overrides?.executedInputHash ?? pkg.manifest.inputHash,
    executedPackageHash: overrides?.executedPackageHash ?? pkg.hashes.packageHash,
    reproducedResultHash: overrides?.reproducedResultHash ?? baseRun.reproducedResult.resultHash,
    reproducedPackageHash: overrides?.reproducedPackageHash ?? baseRun.reproducedHashes.packageHash,
    reproducedEvidenceHash: overrides?.reproducedEvidenceHash ?? baseRun.reproducedHashes.evidenceHash,
    reproducedRuntimeHash: overrides?.reproducedRuntimeHash ?? baseRun.reproducedHashes.runtimeHash,
    executedAt,
    isSimulated: false as const,
    trustStatus: overrides?.trustStatus ?? ('TEST_ONLY' as const),
    isProductionAuthoritative: overrides?.isProductionAuthoritative ?? false,
    signatureAlgorithm: runnerHarness.algorithm,
    publicKeyId: runnerHarness.keyId,
    signedAt: executedAt
  };
  const canonical = buildCanonicalExternalAttestationPayload(unsigned);
  const sig = runnerHarness.signer.signCanonicalPayload(canonical.canonicalString);
  const containerAttestation: ExternalContainerAttestation = {
    ...unsigned,
    canonicalPayloadDigestSha256: canonical.payloadDigestSha256,
    signatureBase64: sig.signatureBase64
  };
  return {
    ...baseRun,
    executionScope: 'EXTERNAL_CLEAN_CONTAINER',
    isIsolatedCleanContainer: true,
    containerAttestation,
    logs: overrides?.logs ?? [`[EXTERNAL CONTAINER] Isolated run ${executionSessionId}`]
  };
}

describe('Gate 183 Independent Reproduction Root-Cause Remediation (Adversarial Suite)', () => {
  test('1. Deterministic package build uses BND- prefix, eliminates hardcoded 333.8 scalar, and stays identical across runs', () => {
    const pkgA = PackageBuilder.buildPackage('CASE-REM-001', 'FEM', 777123);
    const pkgB = PackageBuilder.buildPackage('CASE-REM-001', 'FEM', 777123);

    expect(pkgA.hashes.boundaryHash.startsWith('BND-')).toBe(true);
    expect(pkgA.hashes.packageHash).toBe(pkgB.hashes.packageHash);
    expect(pkgA.hashes.resultHash).toBe(pkgB.hashes.resultHash);
    expect(pkgA.manifest.creationTimestamp).toBe(pkgB.manifest.creationTimestamp);
    expect(pkgA.manifest.isProductionAuthoritative).toBe(false);
    expect(pkgA.manifest.trustStatus).toBe('UNPROVEN');

    const computedMax = Math.max(...pkgA.result.fieldData.vonMisesStressMPa);
    expect(pkgA.result.scalars.maxStressMPa).toBe(computedMax);
    expect(pkgA.result.scalars.maxStressMPa).not.toBe(333.8);

    const sealed = PackageBuilder.sealPackage(pkgA);
    expect(sealed.isSealed).toBe(true);
    expect(sealed.manifest.certificationStatus).toBe('SEALED_PENDING_AUDIT');
    expect(sealed.manifest.isProductionAuthoritative).toBe(false);
    expect(PackageBuilder.verifyPackageIntegrity(sealed).isValid).toBe(true);
  });

  test('2. Solver couples output strictly to model, materials, boundary conditions, and seed inputs', () => {
    const basePkg = PackageBuilder.buildPackage('CASE-COUPLE-001', 'FEM', 1001);

    const higherPressure = JSON.parse(JSON.stringify(basePkg)) as ReproducibleEngineeringPackage;
    higherPressure.boundaryConditions.boundaryConditions[1].values = [4.5];
    const higherPressureRes = solveDeterministicPackagePhysics(higherPressure);

    const stifferMaterial = JSON.parse(JSON.stringify(basePkg)) as ReproducibleEngineeringPackage;
    stifferMaterial.materials.properties.youngsModulusGPa.value = 310.0;
    const stifferMaterialRes = solveDeterministicPackagePhysics(stifferMaterial);

    const differentSeed = PackageBuilder.buildPackage('CASE-COUPLE-001', 'FEM', 9009);

    expect(higherPressureRes.resultHash).not.toBe(basePkg.result.resultHash);
    expect(higherPressureRes.scalars.maxStressMPa).toBeGreaterThan(basePkg.result.scalars.maxStressMPa);
    expect(stifferMaterialRes.resultHash).not.toBe(basePkg.result.resultHash);
    expect(stifferMaterialRes.scalars.maxDisplacementMM).toBeLessThan(basePkg.result.scalars.maxDisplacementMM);
    expect(differentSeed.hashes.resultHash).not.toBe(basePkg.hashes.resultHash);
  });

  test('3. Raw payload tampering without updating hashes is caught by integrity verification and independent replay fails closed', () => {
    const pkg = PackageBuilder.sealPackage(PackageBuilder.buildPackage('CASE-TAMPER-001', 'FEM', 5555));

    const scalarTamper = JSON.parse(JSON.stringify(pkg)) as ReproducibleEngineeringPackage;
    scalarTamper.result.scalars.maxStressMPa = 999.99;
    expect(PackageBuilder.verifyPackageIntegrity(scalarTamper).isValid).toBe(false);

    const bcTamper = JSON.parse(JSON.stringify(pkg)) as ReproducibleEngineeringPackage;
    bcTamper.boundaryConditions.boundaryConditions[1].values = [9.99];
    expect(PackageBuilder.verifyPackageIntegrity(bcTamper).isValid).toBe(false);

    const materialTamper = JSON.parse(JSON.stringify(pkg)) as ReproducibleEngineeringPackage;
    materialTamper.materials.properties.youngsModulusGPa.value = 999;
    expect(PackageBuilder.verifyPackageIntegrity(materialTamper).isValid).toBe(false);

    const failedRun = IndependentReproductionEngine.executeIndependentReproduction(scalarTamper, 'CPU_REF');
    expect(failedRun.success).toBe(false);
    expect(failedRun.integrityCheckPassed).toBe(false);
    expect(failedRun.computedFromPackageInputs).toBe(false);

    const cmpOnFailed = ReproductionCompareEngine.compare(scalarTamper, failedRun, 'STRICT');
    expect(cmpOnFailed.overallMatch).toBe(false);
    expect(cmpOnFailed.divergence.divergenceFound).toBe(true);
    expect(cmpOnFailed.stageResults[0].stageName).toBe('IntegrityGuard');
  });

  test('4. Canonical serializer and package builder reject malformed inputs (NaN, Infinity, empty caseId, negative seed, null objects)', () => {
    expect(() => canonicalSerializeRepro({ bad: Number.NaN })).toThrow();
    expect(() => canonicalSerializeRepro({ bad: Number.POSITIVE_INFINITY })).toThrow();
    expect(() => PackageBuilder.buildPackage('', 'FEM', 100)).toThrow('INVALID_CASE_ID');
    expect(() => PackageBuilder.buildPackage('CASE-NEG', 'FEM', -1)).toThrow('INVALID_SEED');

    expect(PackageBuilder.verifyPackageIntegrity(null as unknown as ReproducibleEngineeringPackage).isValid).toBe(false);
    const badRun = IndependentReproductionEngine.executeIndependentReproduction(null as unknown as ReproducibleEngineeringPackage);
    expect(badRun.success).toBe(false);
    expect(badRun.integrityCheckPassed).toBe(false);
  });

  test('5. 10-Stage compare matches STRICT, NUMERIC, ENGINEERING and pinpoints node vs scalar divergences accurately', () => {
    const pkg = PackageBuilder.sealPackage(PackageBuilder.buildPackage('CASE-CMP-001', 'FEM', 2026));
    const cpuRun = IndependentReproductionEngine.executeIndependentReproduction(pkg, 'CPU_REF');
    const wasmRun = IndependentReproductionEngine.executeIndependentReproduction(pkg, 'WASM_SIMD');
    const driftRun = IndependentReproductionEngine.executeIndependentReproduction(pkg, 'CPU_REF', 5);

    const strictCmp = ReproductionCompareEngine.compare(pkg, cpuRun, 'STRICT');
    expect(strictCmp.overallMatch).toBe(true);
    expect(strictCmp.stageResults).toHaveLength(10);

    const wasmNumeric = ReproductionCompareEngine.compare(pkg, wasmRun, 'NUMERIC');
    const wasmEng = ReproductionCompareEngine.compare(pkg, wasmRun, 'ENGINEERING');
    expect(wasmNumeric.overallMatch).toBe(true);
    expect(wasmEng.overallMatch).toBe(true);

    const driftCmp = ReproductionCompareEngine.compare(pkg, driftRun, 'STRICT');
    expect(driftCmp.overallMatch).toBe(false);
    expect(driftCmp.divergence.divergenceFound).toBe(true);
    expect(driftCmp.divergence.variableName).toBe('vonMisesStressMPa');
    expect(driftCmp.divergence.nodeOrElementId).toBe(6);

    const scalarDriftRun = JSON.parse(JSON.stringify(cpuRun)) as typeof cpuRun;
    scalarDriftRun.reproducedResult.scalars.strainEnergyJ += 5;
    const scalarCmp = ReproductionCompareEngine.compare(pkg, scalarDriftRun, 'STRICT');
    expect(scalarCmp.overallMatch).toBe(false);
    expect(scalarCmp.divergence.variableName).toBe('scalars.strainEnergyJ');
    expect(scalarCmp.divergence.nodeOrElementId).toBeUndefined();
  });

  test('6. Unprovisioned Oracle verifies local computational match yet refuses to issue a certificate without PKI', () => {
    const pkg = PackageBuilder.sealPackage(PackageBuilder.buildPackage('CASE-NOPKI-001', 'FEM', 3030));
    const run = IndependentReproductionEngine.executeIndependentReproduction(pkg, 'CPU_REF');

    const res = IndependentReproductionOracle.certifyReproduction(pkg, run, 'STRICT');
    expect(res.computationalMatchVerified).toBe(true);
    expect(res.evidenceSignaturesVerified).toBe(false);
    expect(res.isCertified).toBe(false);
    expect(res.certificate).toBeUndefined();
    expect(res.trustStatus).toBe('UNAVAILABLE');
    expect(res.isProductionAuthoritative).toBe(false);
    expect(res.blocker).toBe('PRODUCTION_PKI_AND_EXTERNAL_CLEAN_RUNNER_UNAVAILABLE');
  });

  test('7. Legacy unkeyed 0x checksum strings disguised as cryptographic signatures are explicitly rejected', () => {
    const pkg = PackageBuilder.buildPackage('CASE-0X-001', 'FEM', 4040);
    pkg.evidence.evidenceItems[0].cryptographicSignature = '0xFAKECHECKSUMSIG';
    const recomputed = PackageBuilder.recomputeHashes(pkg);
    const sealed = PackageBuilder.sealPackage(recomputed);
    const run = IndependentReproductionEngine.executeIndependentReproduction(sealed, 'CPU_REF');

    const oracleRes = IndependentReproductionOracle.certifyReproduction(sealed, run, 'STRICT');
    expect(oracleRes.isCertified).toBe(false);
    expect(oracleRes.trustStatus).toBe('REJECTED');
    expect(oracleRes.blocker).toBe('CHECKSUM_AS_SIGNATURE_REJECTED');

    const verifyLegacyCert = IndependentReproductionOracle.verifyCertificate({
      certificateId: 'CERT-LEGACY',
      caseId: 'CASE-0X-001',
      packageHash: sealed.hashes.packageHash,
      originalResultHash: sealed.result.resultHash,
      reproducedResultHash: run.reproducedResult.resultHash,
      comparisonMode: 'STRICT',
      certificationLevel: 'LEVEL_4_INDEPENDENT_CERTIFICATION',
      runtime: 'CPU_REF',
      oracleVersion: 'v3',
      certificationTimestamp: '2026-01-01T00:00:00.000Z',
      merkleProofRoot: 'SHA256-MRK-FAKE',
      certificationStatus: 'CERTIFIED',
      signature: '0xSIG_ORACLE_123456'
    } as ReproducibilityCertificate);
    expect(verifyLegacyCert.valid).toBe(false);
    expect(verifyLegacyCert.trustStatus).toBe('REJECTED');
    expect(verifyLegacyCert.errorCode).toBe('CHECKSUM_OR_MISSING_SIGNATURE');
  });

  test('8. ED25519 TEST_ONLY cryptographic harness signs evidence & certificate and detects certificate payload tampering', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const rawPkg = PackageBuilder.buildPackage('CASE-ED25519-001', 'FEM', 5050);
    const signedPkg = PackageBuilder.sealPackage(harness.signPackageEvidence(rawPkg));
    const run = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');

    const certRes = IndependentReproductionOracle.certifyReproduction(signedPkg, run, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      executionScope: 'IN_PROCESS_SIMULATED'
    });

    expect(certRes.isCertified).toBe(true);
    expect(certRes.trustStatus).toBe('TEST_ONLY');
    expect(certRes.isProductionAuthoritative).toBe(false);
    expect(certRes.evidenceSignaturesVerified).toBe(true);
    expect(certRes.certificationLevel).toBe('LEVEL_2_NUMERICAL_REPRODUCIBILITY');
    expect(certRes.certificate?.signatureAlgorithm).toBe('ED25519');

    const verified = IndependentReproductionOracle.verifyCertificate(certRes.certificate!, {
      signatureVerifier: harness.verifier,
      trustAuthority: harness.trustAuthority
    });
    expect(verified.valid).toBe(true);
    expect(verified.trustStatus).toBe('TEST_ONLY');
    expect(verified.isProductionAuthoritative).toBe(false);

    // Tamper certificate field without re-signing -> verifyCertificate rejects
    const tamperedCert: ReproducibilityCertificate = {
      ...certRes.certificate!,
      reproducedResultHash: 'RES-TAMPERED'
    };
    const tamperedVerify = IndependentReproductionOracle.verifyCertificate(tamperedCert, {
      signatureVerifier: harness.verifier,
      trustAuthority: harness.trustAuthority
    });
    expect(tamperedVerify.valid).toBe(false);
    expect(tamperedVerify.trustStatus).toBe('REJECTED');
  });

  test('9. ECDSA-P256-SHA256 TEST_ONLY harness signs and verifies evidence & certificates cleanly', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ECDSA-P256-SHA256' });
    const signedPkg = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-ECDSA-001', 'FEM', 6060))
    );
    const run = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');

    const certRes = IndependentReproductionOracle.certifyReproduction(signedPkg, run, 'ENGINEERING', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer
    });

    expect(certRes.isCertified).toBe(true);
    expect(certRes.trustStatus).toBe('TEST_ONLY');
    expect(certRes.isProductionAuthoritative).toBe(false);
    expect(certRes.certificationLevel).toBe('LEVEL_3_ENGINEERING_REPRODUCIBILITY');
    expect(certRes.certificate?.signatureAlgorithm).toBe('ECDSA-P256-SHA256');

    const verifyOk = IndependentReproductionOracle.verifyCertificate(certRes.certificate!, {
      signatureVerifier: harness.verifier,
      trustAuthority: harness.trustAuthority
    });
    expect(verifyOk.valid).toBe(true);
  });

  test('10. Spoofed trustAuthority objects and TEST_ONLY-to-PRODUCTION escalation attempts fail closed', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const signedPkg = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-SPOOF-001', 'FEM', 7070))
    );
    const run = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');

    // Spoofed plain-object trustAuthority bypassing CanonicalAuthorityBrand
    const fakeAuthority = {
      authorityId: 'FAKE-PROD',
      environment: 'PRODUCTION',
      backendStatus: 'PROVISIONED',
      isProductionAuthoritative: true,
      verifySignature: () => ({ valid: true, reason: 'spoofed' })
    };
    const spoofedRes = IndependentReproductionOracle.certifyReproduction(signedPkg, run, 'STRICT', {
      trustAuthority: fakeAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer
    });
    expect(spoofedRes.isCertified).toBe(false);
    expect(spoofedRes.trustStatus).toBe('REJECTED');
    expect(spoofedRes.blocker).toBe('NON_CANONICAL_TRUST_AUTHORITY');

    // Canonical TEST_ONLY harness cannot pass requireProductionAuthority: true
    const escalateRes = IndependentReproductionOracle.certifyReproduction(signedPkg, run, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      requireProductionAuthority: true
    });
    expect(escalateRes.isCertified).toBe(false);
    expect(escalateRes.isProductionAuthoritative).toBe(false);
    expect(escalateRes.trustStatus).toBe('REJECTED');
    expect(escalateRes.blocker).toBe('TEST_ONLY_CANNOT_AUTHORIZE_PRODUCTION');

    // Claiming EXTERNAL_CLEAN_CONTAINER on an in-process run fails closed even earlier
    const falseScopeEscalate = IndependentReproductionOracle.certifyReproduction(signedPkg, run, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER',
      requireProductionAuthority: true
    });
    expect(falseScopeEscalate.isCertified).toBe(false);
    expect(falseScopeEscalate.trustStatus).toBe('REJECTED');
    expect(falseScopeEscalate.blocker).toBe('FALSE_EXTERNAL_EXECUTION_CLAIM');

    // Even with a cryptographically signed TEST_ONLY external container attestation, TEST_ONLY cannot pass requireProductionAuthority: true
    const runnerHarness = createTestOnlyReproductionHarness({
      algorithm: 'ED25519',
      keyId: 'runner-test-only-key',
      producerId: 'secp-test-container-runner'
    });
    const attestedExternalRun = buildSignedTestOnlyExternalRun(signedPkg, run, runnerHarness);
    const attestedTestOnlyProd = IndependentReproductionOracle.certifyReproduction(
      signedPkg,
      attestedExternalRun,
      'STRICT',
      {
        trustAuthority: harness.trustAuthority,
        signatureVerifier: harness.verifier,
        certificateSigner: harness.signer,
        externalRunnerTrustAuthority: runnerHarness.trustAuthority,
        externalRunnerVerifier: runnerHarness.verifier,
        executionScope: 'EXTERNAL_CLEAN_CONTAINER',
        requireProductionAuthority: true
      }
    );
    expect(attestedTestOnlyProd.isCertified).toBe(false);
    expect(attestedTestOnlyProd.isProductionAuthoritative).toBe(false);
    expect(attestedTestOnlyProd.trustStatus).toBe('REJECTED');
    expect(attestedTestOnlyProd.blocker).toBe('TEST_ONLY_CANNOT_AUTHORIZE_PRODUCTION');

    // Unprovisioned canonical production authority also cannot certify
    const unprovRes = IndependentReproductionOracle.certifyReproduction(signedPkg, run, 'STRICT', {
      trustAuthority: UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY,
      requireProductionAuthority: true
    });
    expect(unprovRes.isCertified).toBe(false);
    expect(unprovRes.trustStatus).toBe('UNAVAILABLE');

    // Self-declaring PROVISIONED PRODUCTION authority is blocked by constructor guard
    expect(
      () =>
        new TrustedProducerAuthority({
          authorityId: 'FORGED-PROD',
          environment: 'PRODUCTION',
          backendStatus: 'PROVISIONED',
          externalRootAnchorVerified: true
        })
    ).toThrow(/Security violation/i);
  });

  test('11. Revocation-first checks invalidate revoked certificates and revoked signing keys', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const signedPkg = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-REV-001', 'FEM', 8080))
    );
    const run = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');
    const certRes = IndependentReproductionOracle.certifyReproduction(signedPkg, run, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer
    });
    const cert = certRes.certificate!;

    // Revoke key -> verification fails with KEY_REVOKED
    harness.revokeKey();
    const keyRevokedCheck = IndependentReproductionOracle.verifyCertificate(cert, {
      signatureVerifier: harness.verifier,
      trustAuthority: harness.trustAuthority
    });
    expect(keyRevokedCheck.valid).toBe(false);
    expect(keyRevokedCheck.errorCode).toBe('KEY_REVOKED');

    // Fresh harness + certificate revocation -> verification returns revoked=true
    const harness2 = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const signedPkg2 = PackageBuilder.sealPackage(
      harness2.signPackageEvidence(PackageBuilder.buildPackage('CASE-REV-002', 'FEM', 8081))
    );
    const run2 = IndependentReproductionEngine.executeIndependentReproduction(signedPkg2, 'CPU_REF');
    const cert2 = IndependentReproductionOracle.certifyReproduction(signedPkg2, run2, 'STRICT', {
      trustAuthority: harness2.trustAuthority,
      signatureVerifier: harness2.verifier,
      certificateSigner: harness2.signer
    }).certificate!;

    IndependentReproductionOracle.revokeCertificate(cert2.certificateId, 'SOLVER_REGRESSION');
    const certRevokedCheck = IndependentReproductionOracle.verifyCertificate(cert2, {
      signatureVerifier: harness2.verifier,
      trustAuthority: harness2.trustAuthority
    });
    expect(certRevokedCheck.valid).toBe(false);
    expect(certRevokedCheck.revoked).toBe(true);
    expect(certRevokedCheck.errorCode).toBe('CERTIFICATE_REVOKED');
  });

  test('12. Gate 183 default unprovisioned battery passes 26/26 computational checks and honestly reports 26/30 FAIL (UNAVAILABLE)', () => {
    const report = HardAcceptanceGate183.runGateBattery();

    expect(report.totalCriteria).toBe(30);
    expect(report.computationalTotalCriteria).toBe(26);
    expect(report.computationalPassedCriteria).toBe(26);
    expect(report.passedCriteria).toBe(26);
    expect(report.verdict).toBe('FAIL');
    expect(report.trustStatus).toBe('UNAVAILABLE');
    expect(report.executionScope).toBe('IN_PROCESS_SIMULATED');
    expect(report.isProductionAuthoritative).toBe(false);
    expect(report.signature).toBe('');

    const failedIds = report.criteriaResults.filter(c => !c.passed).map(c => c.id);
    expect(failedIds).toEqual([21, 23, 24, 29]);
  });

  test('13. Gate 183 with TEST_ONLY crypto harness achieves 29/30 while keeping Criterion #21 and Gate verdict FAIL', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const report = HardAcceptanceGate183.runGateBattery({
      cryptoHarness: harness,
      executionScope: 'IN_PROCESS_SIMULATED'
    });

    expect(report.computationalPassedCriteria).toBe(26);
    expect(report.passedCriteria).toBe(29);
    expect(report.totalCriteria).toBe(30);
    expect(report.verdict).toBe('FAIL');
    expect(report.trustStatus).toBe('TEST_ONLY');
    expect(report.isProductionAuthoritative).toBe(false);
    expect(report.signature.length).toBeGreaterThan(20);

    const failedIds = report.criteriaResults.filter(c => !c.passed).map(c => c.id);
    expect(failedIds).toEqual([21]);

    // Even claiming EXTERNAL_CLEAN_CONTAINER with a TEST_ONLY harness keeps #21 blocked and verdict FAIL
    const cleanScopeAttempt = HardAcceptanceGate183.runGateBattery({
      cryptoHarness: harness,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(cleanScopeAttempt.verdict).toBe('FAIL');
    expect(cleanScopeAttempt.isProductionAuthoritative).toBe(false);
    expect(cleanScopeAttempt.criteriaResults.find(c => c.id === 21)?.passed).toBe(false);
  });

  test('14. Contradictory certificate claiming PRODUCTION_TRUSTED fails verification under TEST_ONLY verifier', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const signedPkg = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-CONTRA-001', 'FEM', 9191))
    );
    const run = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');
    const cert = IndependentReproductionOracle.certifyReproduction(signedPkg, run, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer
    }).certificate!;

    const escalatedCert: ReproducibilityCertificate = {
      ...cert,
      trustStatus: 'PRODUCTION_TRUSTED',
      isProductionAuthoritative: true
    };
    const res = IndependentReproductionOracle.verifyCertificate(escalatedCert, {
      signatureVerifier: harness.verifier,
      trustAuthority: harness.trustAuthority
    });
    expect(res.valid).toBe(false);
    expect(res.trustStatus).toBe('REJECTED');
    expect(res.errorCode).toBe('CONTRADICTORY_AUTHORITY_CLAIM');
  });

  test('15. Criterion #21 under TEST_ONLY exposes exact Level-4 prerequisites without cosmetic PASS', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const report = HardAcceptanceGate183.runGateBattery({
      cryptoHarness: harness,
      executionScope: 'IN_PROCESS_SIMULATED'
    });
    const c21 = report.criteriaResults.find(c => c.id === 21)!;

    expect(c21.passed).toBe(false);
    expect(c21.details).toContain('BLOCKED');
    expect(c21.details).toContain('level=LEVEL_2_NUMERICAL_REPRODUCIBILITY');
    expect(c21.details).toContain('trust=TEST_ONLY');
    expect(c21.details).toContain('prodAuth=false');
    expect(c21.details).toContain('scope=IN_PROCESS_SIMULATED');
  });

  test('16. False claims of EXTERNAL_CLEAN_CONTAINER execution and unattested container objects fail closed', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });

    // 16a: Gate183 refuses unbacked EXTERNAL_CLEAN_CONTAINER option & records blocker
    const falseClaimGate = HardAcceptanceGate183.runGateBattery({
      cryptoHarness: harness,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(falseClaimGate.verdict).toBe('FAIL');
    expect(falseClaimGate.executionScope).toBe('IN_PROCESS_SIMULATED');
    expect(falseClaimGate.blockers).toContain('FALSE_EXTERNAL_EXECUTION_CLAIM_REJECTED');
    expect(falseClaimGate.blockers).toContain('EXTERNAL_CLEAN_CONTAINER_RUNNER_UNAVAILABLE');
    expect(falseClaimGate.criteriaResults.find(c => c.id === 21)?.passed).toBe(false);

    // 16b: Direct Oracle call rejects EXTERNAL_CLEAN_CONTAINER over in-process run
    const signedPkg = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-EXT-FALSE', 'FEM', 9292))
    );
    const inProcRun = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');
    const oracleRejectInProc = IndependentReproductionOracle.certifyReproduction(signedPkg, inProcRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(oracleRejectInProc.isCertified).toBe(false);
    expect(oracleRejectInProc.trustStatus).toBe('REJECTED');
    expect(oracleRejectInProc.blocker).toBe('FALSE_EXTERNAL_EXECUTION_CLAIM');

    // 16c: Spoofed run claiming EXTERNAL_CLEAN_CONTAINER without non-simulated attestation fails closed
    const spoofedExternalRun = {
      ...inProcRun,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER' as const,
      isIsolatedCleanContainer: true
    };
    const oracleRejectUnattested = IndependentReproductionOracle.certifyReproduction(
      signedPkg,
      spoofedExternalRun,
      'STRICT',
      {
        trustAuthority: harness.trustAuthority,
        signatureVerifier: harness.verifier,
        certificateSigner: harness.signer,
        executionScope: 'EXTERNAL_CLEAN_CONTAINER'
      }
    );
    expect(oracleRejectUnattested.isCertified).toBe(false);
    expect(oracleRejectUnattested.trustStatus).toBe('REJECTED');
    expect(oracleRejectUnattested.blocker).toBe('UNATTESTED_OR_CONTRADICTORY_EXTERNAL_CONTAINER');

    // 16d: Unprovisioned externalRunner port fails closed
    const unprovisionedRunnerReport = HardAcceptanceGate183.runGateBattery({
      cryptoHarness: harness,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER',
      externalRunner: {
        runnerId: 'secp-unprovisioned-docker',
        producerId: 'secp-unprovisioned-producer',
        backendStatus: 'UNAVAILABLE',
        containerRuntime: 'docker-none',
        isIsolatedCleanContainer: false,
        environmentFingerprintHash: '',
        dependencyLockHash: ''
      }
    });
    expect(unprovisionedRunnerReport.executionScope).toBe('IN_PROCESS_SIMULATED');
    expect(unprovisionedRunnerReport.blockers).toContain('FALSE_EXTERNAL_EXECUTION_CLAIM_REJECTED');
    expect(unprovisionedRunnerReport.verdict).toBe('FAIL');
  });

  test('17. Package identity substitution and evidence item substitution fail closed across Oracle and integrity checks', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const pkgA = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-SUB-A', 'FEM', 1111))
    );
    const pkgB = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-SUB-B', 'FEM', 2222))
    );
    const runA = IndependentReproductionEngine.executeIndependentReproduction(pkgA, 'CPU_REF');

    // Run from Package A submitted to certify Package B -> rejected
    const crossRunRes = IndependentReproductionOracle.certifyReproduction(pkgB, runA, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer
    });
    expect(crossRunRes.isCertified).toBe(false);
    expect(crossRunRes.trustStatus).toBe('REJECTED');
    expect(crossRunRes.blocker).toBe('PACKAGE_IDENTITY_MISMATCH');

    // Substituting an evidence item from Package A into Package B breaks integrity / evidence digest
    const substitutedPkg = JSON.parse(JSON.stringify(pkgB)) as ReproducibleEngineeringPackage;
    substitutedPkg.evidence.evidenceItems[0] = pkgA.evidence.evidenceItems[0];
    expect(PackageBuilder.verifyPackageIntegrity(substitutedPkg).isValid).toBe(false);

    const runSub = IndependentReproductionEngine.executeIndependentReproduction(substitutedPkg, 'CPU_REF');
    expect(runSub.success).toBe(false);
    expect(runSub.integrityCheckPassed).toBe(false);
  });

  test('18. Nondeterministic result perturbation and wrong packageHash in external attestation fail closed', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const runnerHarness = createTestOnlyReproductionHarness({
      algorithm: 'ED25519',
      keyId: 'runner-k18',
      producerId: 'runner-p18'
    });
    const signedPkg = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-NONDET-001', 'FEM', 3333))
    );
    const nondetRun = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF', 4);
    const certRes = IndependentReproductionOracle.certifyReproduction(signedPkg, nondetRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer
    });
    expect(certRes.isCertified).toBe(false);
    expect(certRes.computationalMatchVerified).toBe(false);
    expect(certRes.trustStatus).toBe('REJECTED');
    expect(certRes.blocker).toBe('REPRODUCTION_DIVERGENCE_DETECTED');

    // External attestation claiming mismatched executedPackageHash is rejected before signature verification
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');
    const badAttestationRun = buildSignedTestOnlyExternalRun(signedPkg, baseRun, runnerHarness, {
      executedPackageHash: 'PKG-WRONG-SUBSTITUTED'
    });
    const subContainerCert = IndependentReproductionOracle.certifyReproduction(signedPkg, badAttestationRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(subContainerCert.isCertified).toBe(false);
    expect(subContainerCert.trustStatus).toBe('REJECTED');
    expect(subContainerCert.blocker).toBe('ATTESTATION_PACKAGE_OR_REVISION_MISMATCH');
  });

  test('19. Caller-constructed metadata object with isSimulated=false and no authenticated authority or signature fails closed', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const signedPkg = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-CALLER-FORGE', 'FEM', 4141))
    );
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');

    // 19a: Caller builds full attestation metadata + fake base64 signature without real authority -> FAIL CLOSED
    const callerForgedUnsigned: IndependentRunOutput = {
      ...baseRun,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER',
      isIsolatedCleanContainer: true,
      logs: ['[EXTERNAL CONTAINER] caller claimed clean run'],
      containerAttestation: {
        schemaVersion: EXTERNAL_ATTESTATION_SCHEMA_VERSION,
        attestationId: 'ATTEST-CALLER-FORGED-01',
        executionSessionId: 'SESSION-CALLER-FORGED-01',
        runnerId: 'caller-runner',
        producerId: 'caller-producer',
        containerRuntime: 'containerd/runc',
        containerId: 'ctr-forged-01',
        imageName: 'secp-os/runner:v1',
        imageDigestSha256: 'sha256:' + 'a'.repeat(64),
        dependencyLockHash: 'b'.repeat(64),
        environmentFingerprintHash: 'c'.repeat(64),
        executedPackageId: signedPkg.manifest.packageId,
        executedCaseId: signedPkg.manifest.caseId,
        executedPackageVersion: signedPkg.manifest.packageVersion,
        executedInputHash: signedPkg.manifest.inputHash,
        executedPackageHash: signedPkg.hashes.packageHash,
        reproducedResultHash: baseRun.reproducedResult.resultHash,
        reproducedPackageHash: baseRun.reproducedHashes.packageHash,
        reproducedEvidenceHash: baseRun.reproducedHashes.evidenceHash,
        reproducedRuntimeHash: baseRun.reproducedHashes.runtimeHash,
        executedAt: '2026-01-01T00:00:00.000Z',
        isSimulated: false,
        trustStatus: 'PRODUCTION_TRUSTED',
        isProductionAuthoritative: true,
        signatureAlgorithm: 'ED25519',
        publicKeyId: 'fake-key',
        signedAt: '2026-01-01T00:00:00.000Z',
        canonicalPayloadDigestSha256: 'd'.repeat(64),
        signatureBase64: Buffer.from('forged-bytes').toString('base64')
      }
    };
    const resDigest = IndependentReproductionOracle.certifyReproduction(signedPkg, callerForgedUnsigned, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(resDigest.isCertified).toBe(false);
    expect(resDigest.trustStatus).toBe('REJECTED');
    expect(resDigest.blocker).toBe('ATTESTATION_PAYLOAD_DIGEST_MISMATCH');

    // 19b: Even if caller computes the real canonicalPayloadDigestSha256, absence of authenticated runner authority fails closed
    const attFields = callerForgedUnsigned.containerAttestation!;
    const realCanon = buildCanonicalExternalAttestationPayload(attFields);
    const callerWithRealDigest: IndependentRunOutput = {
      ...callerForgedUnsigned,
      containerAttestation: {
        ...attFields,
        canonicalPayloadDigestSha256: realCanon.payloadDigestSha256
      }
    };
    const resNoAuth = IndependentReproductionOracle.certifyReproduction(signedPkg, callerWithRealDigest, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(resNoAuth.isCertified).toBe(false);
    expect(resNoAuth.executionScope).toBe('IN_PROCESS_SIMULATED');
    expect(resNoAuth.blocker).toBe('EXTERNAL_RUNNER_AUTHORITY_UNAVAILABLE');
  });

  test('20. Spoofed externalRunnerTrustAuthority and forged Gate183 externalRunner without canonical authority fail closed', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const runnerHarness = createTestOnlyReproductionHarness({
      algorithm: 'ED25519',
      keyId: 'runner-k20',
      producerId: 'runner-p20'
    });
    const signedPkg = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-SPOOF-RUNNER', 'FEM', 4242))
    );
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');
    const signedExtRun = buildSignedTestOnlyExternalRun(signedPkg, baseRun, runnerHarness);

    // Spoofed duck-typed runnerTrustAuthority -> rejected by CanonicalAuthorityBrand
    const fakeRunnerAuth = {
      authorityId: 'FAKE-RUNNER-PROD',
      environment: 'PRODUCTION',
      backendStatus: 'PROVISIONED',
      isProductionAuthoritative: true,
      getStatus: () => ({
        authorityId: 'FAKE-RUNNER-PROD',
        environment: 'PRODUCTION',
        backendStatus: 'PROVISIONED',
        isProductionAuthoritative: true
      })
    };
    const spoofAuthRes = IndependentReproductionOracle.certifyReproduction(signedPkg, signedExtRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: fakeRunnerAuth,
      externalRunnerVerifier: runnerHarness.verifier,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(spoofAuthRes.isCertified).toBe(false);
    expect(spoofAuthRes.trustStatus).toBe('REJECTED');
    expect(spoofAuthRes.blocker).toBe('NON_CANONICAL_TRUST_AUTHORITY');

    // Gate183 rejects provisioned-looking externalRunner that lacks canonical trustAuthority
    const gateSpoofRunner = HardAcceptanceGate183.runGateBattery({
      cryptoHarness: harness,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER',
      externalRunner: {
        runnerId: 'fake-gate-runner',
        producerId: 'fake-producer',
        backendStatus: 'PROVISIONED',
        containerRuntime: 'containerd/runc',
        isIsolatedCleanContainer: true,
        environmentFingerprintHash: '1'.repeat(64),
        dependencyLockHash: 'f'.repeat(64),
        trustAuthority: fakeRunnerAuth,
        attestationVerifier: runnerHarness.verifier,
        executeInCleanContainer: (_p, sessionId) => ({
          success: true,
          reproducedResult: baseRun.reproducedResult,
          reproducedEvidence: baseRun.reproducedEvidence,
          reproducedRuntime: baseRun.reproducedRuntime,
          reproducedHashes: baseRun.reproducedHashes,
          executionTimeMs: 1,
          logs: [`[EXTERNAL] ${sessionId}`],
          containerAttestation: signedExtRun.containerAttestation
        })
      }
    });
    expect(gateSpoofRunner.verdict).toBe('FAIL');
    expect(gateSpoofRunner.executionScope).toBe('IN_PROCESS_SIMULATED');
    expect(gateSpoofRunner.blockers).toContain('EXTERNAL_RUNNER_AUTHORITY_UNAVAILABLE');
    expect(gateSpoofRunner.blockers).toContain('FALSE_EXTERNAL_EXECUTION_CLAIM_REJECTED');
  });

  test('21. Signature tampering, 0x checksum signatures, and mismatched image/output hashes fail closed', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const runnerHarness = createTestOnlyReproductionHarness({
      algorithm: 'ECDSA-P256-SHA256',
      keyId: 'runner-ecdsa-21',
      producerId: 'runner-p21'
    });
    const signedPkg = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-SIG-TAMPER', 'FEM', 4343))
    );
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');
    const signedExtRun = buildSignedTestOnlyExternalRun(signedPkg, baseRun, runnerHarness);

    // 21a: Flip one character in signatureBase64
    const badSigRun: IndependentRunOutput = {
      ...signedExtRun,
      containerAttestation: {
        ...signedExtRun.containerAttestation!,
        signatureBase64:
          signedExtRun.containerAttestation!.signatureBase64.slice(0, -4) +
          (signedExtRun.containerAttestation!.signatureBase64.endsWith('AA==') ? 'BB==' : 'AA==')
      }
    };
    const sigTamperRes = IndependentReproductionOracle.certifyReproduction(signedPkg, badSigRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(sigTamperRes.isCertified).toBe(false);
    expect(sigTamperRes.trustStatus).toBe('REJECTED');
    expect(sigTamperRes.blocker).toBe('SIGNATURE_MISMATCH');

    // 21b: Legacy 0x checksum disguised as signature -> rejected
    const hexSigRun: IndependentRunOutput = {
      ...signedExtRun,
      containerAttestation: {
        ...signedExtRun.containerAttestation!,
        signatureBase64: '0xDEADBEEF123456'
      }
    };
    const hexSigRes = IndependentReproductionOracle.certifyReproduction(signedPkg, hexSigRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(hexSigRes.isCertified).toBe(false);
    expect(hexSigRes.blocker).toBe('UNSIGNED_OR_INVALID_EXTERNAL_ATTESTATION');

    // 21c: Mutating reproducedResult after signing -> rejected as ATTESTATION_OUTPUT_HASH_MISMATCH
    const tamperedOutputRun: IndependentRunOutput = {
      ...signedExtRun,
      reproducedResult: {
        ...signedExtRun.reproducedResult,
        resultHash: 'RES-SUBSTITUTED-999'
      }
    };
    const outMismatchRes = IndependentReproductionOracle.certifyReproduction(signedPkg, tamperedOutputRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(outMismatchRes.isCertified).toBe(false);
    expect(outMismatchRes.blocker).toBe('ATTESTATION_OUTPUT_HASH_MISMATCH');
  });

  test('22. Package identity, revision, session, and runner identity substitutions all fail closed', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const runnerHarness = createTestOnlyReproductionHarness({
      algorithm: 'ED25519',
      keyId: 'runner-k22',
      producerId: 'runner-p22'
    });
    const signedPkg = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-REV-SUB', 'FEM', 4444))
    );
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');

    // Revision mismatch (executedPackageVersion differs)
    const revMismatchRun = buildSignedTestOnlyExternalRun(signedPkg, baseRun, runnerHarness, {
      executedPackageVersion: 'v9.99-OLD-REVISION'
    });
    const revRes = IndependentReproductionOracle.certifyReproduction(signedPkg, revMismatchRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(revRes.isCertified).toBe(false);
    expect(revRes.blocker).toBe('ATTESTATION_PACKAGE_OR_REVISION_MISMATCH');

    // Session mismatch
    const sessionMismatchRun = buildSignedTestOnlyExternalRun(signedPkg, baseRun, runnerHarness, {
      executionSessionId: 'SESSION-OLD-123'
    });
    const sessionRes = IndependentReproductionOracle.certifyReproduction(signedPkg, sessionMismatchRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      expectedExecutionSessionId: 'SESSION-CURRENT-999',
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(sessionRes.isCertified).toBe(false);
    expect(sessionRes.blocker).toBe('ATTESTATION_SESSION_MISMATCH');

    // Runner ID substitution
    const runnerMismatchRun = buildSignedTestOnlyExternalRun(signedPkg, baseRun, runnerHarness, {
      runnerId: 'rogue-runner-id'
    });
    const runnerRes = IndependentReproductionOracle.certifyReproduction(signedPkg, runnerMismatchRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      expectedRunnerId: 'trusted-runner-id',
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(runnerRes.isCertified).toBe(false);
    expect(runnerRes.blocker).toBe('RUNNER_IDENTITY_MISMATCH');
  });

  test('23. Attestation replay and revoked external runner / revoked key fail closed', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const runnerHarness = createTestOnlyReproductionHarness({
      algorithm: 'ED25519',
      keyId: 'runner-k23',
      producerId: 'runner-p23'
    });
    const signedPkg = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-REPLAY-REV', 'FEM', 4545))
    );
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');

    // 23a: First use succeeds ONLY in TEST_ONLY (never LEVEL_4); second use (replay) is rejected
    const replayRun = buildSignedTestOnlyExternalRun(signedPkg, baseRun, runnerHarness, {
      attestationId: 'ATTEST-REPLAY-UNIQUE-23',
      executionSessionId: 'SESSION-REPLAY-UNIQUE-23',
      runnerId: 'runner-replay-23'
    });
    const firstUse = IndependentReproductionOracle.certifyReproduction(signedPkg, replayRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(firstUse.trustStatus).toBe('TEST_ONLY');
    expect(firstUse.isProductionAuthoritative).toBe(false);
    expect(firstUse.certificationLevel).not.toBe('LEVEL_4_INDEPENDENT_CERTIFICATION');

    const secondReplay = IndependentReproductionOracle.certifyReproduction(signedPkg, replayRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(secondReplay.isCertified).toBe(false);
    expect(secondReplay.trustStatus).toBe('REJECTED');
    expect(secondReplay.blocker).toBe('ATTESTATION_REPLAY_DETECTED');

    // 23b: Revoked runnerId is rejected
    const revokedRunnerRun = buildSignedTestOnlyExternalRun(signedPkg, baseRun, runnerHarness, {
      runnerId: 'runner-to-revoke-23'
    });
    IndependentReproductionOracle.revokeExternalRunner('runner-to-revoke-23', 'COMPROMISED_RUNNER_HOST');
    const revokedRunnerRes = IndependentReproductionOracle.certifyReproduction(signedPkg, revokedRunnerRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(revokedRunnerRes.isCertified).toBe(false);
    expect(revokedRunnerRes.blocker).toBe('EXTERNAL_RUNNER_REVOKED');

    // 23c: Revoked runner signing key is rejected
    const keyRevokeRun = buildSignedTestOnlyExternalRun(signedPkg, baseRun, runnerHarness, {
      runnerId: 'runner-key-revoke-23'
    });
    runnerHarness.revokeKey();
    const keyRevRes = IndependentReproductionOracle.certifyReproduction(signedPkg, keyRevokeRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(keyRevRes.isCertified).toBe(false);
    expect(keyRevRes.blocker).toBe('KEY_REVOKED');
  });

  test('24. Contradictory logs, disallowed runtime names, and TEST_ONLY claim escalation fail closed', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const runnerHarness = createTestOnlyReproductionHarness({
      algorithm: 'ED25519',
      keyId: 'runner-k24',
      producerId: 'runner-p24'
    });
    const signedPkg = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-CONTRA-EXT', 'FEM', 4646))
    );
    const baseRun = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');

    // 24a: Logs claim IN_PROCESS_SIMULATED while run claims EXTERNAL_CLEAN_CONTAINER
    const contraLogsRun = buildSignedTestOnlyExternalRun(signedPkg, baseRun, runnerHarness, {
      logs: ['[INFO] Execution Scope: IN_PROCESS_SIMULATED | Backend: CPU_REF']
    });
    const contraLogsRes = IndependentReproductionOracle.certifyReproduction(signedPkg, contraLogsRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(contraLogsRes.isCertified).toBe(false);
    expect(contraLogsRes.blocker).toBe('CONTRADICTORY_EXTERNAL_EXECUTION_LOGS');

    // 24b: Disallowed runtime string (node-vm / mock)
    const mockRuntimeRun = buildSignedTestOnlyExternalRun(signedPkg, baseRun, runnerHarness, {
      containerRuntime: 'node-vm-simulated-sandbox'
    });
    const mockRtRes = IndependentReproductionOracle.certifyReproduction(signedPkg, mockRuntimeRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(mockRtRes.isCertified).toBe(false);
    expect(mockRtRes.blocker).toBe('UNATTESTED_OR_CONTRADICTORY_EXTERNAL_CONTAINER');

    // 24c: TEST_ONLY signed attestation claiming trustStatus: PRODUCTION_TRUSTED fails closed
    const escalatedAttRun = buildSignedTestOnlyExternalRun(signedPkg, baseRun, runnerHarness, {
      trustStatus: 'PRODUCTION_TRUSTED',
      isProductionAuthoritative: true
    });
    const escAttRes = IndependentReproductionOracle.certifyReproduction(signedPkg, escalatedAttRun, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer,
      externalRunnerTrustAuthority: runnerHarness.trustAuthority,
      externalRunnerVerifier: runnerHarness.verifier,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER'
    });
    expect(escAttRes.isCertified).toBe(false);
    expect(escAttRes.trustStatus).toBe('REJECTED');
    expect(escAttRes.blocker).toBe('CONTRADICTORY_ATTESTATION_TRUST_CLAIM');
  });

  test('25. HardAcceptanceGate183 keeps Criterion #21 BLOCKED and verdict FAIL even with TEST_ONLY signed external runner', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const runnerHarness = createTestOnlyReproductionHarness({
      algorithm: 'ED25519',
      keyId: 'runner-k25',
      producerId: 'runner-p25'
    });

    const report = HardAcceptanceGate183.runGateBattery({
      cryptoHarness: harness,
      executionScope: 'EXTERNAL_CLEAN_CONTAINER',
      externalRunner: {
        runnerId: 'secp-test-only-ext-runner-25',
        producerId: runnerHarness.producerId,
        backendStatus: 'PROVISIONED',
        containerRuntime: 'containerd/runc',
        isIsolatedCleanContainer: true,
        environmentFingerprintHash: '1'.repeat(64),
        dependencyLockHash: 'f'.repeat(64),
        trustAuthority: runnerHarness.trustAuthority,
        attestationVerifier: runnerHarness.verifier,
        executeInCleanContainer: (p, sessionId) => {
          const r = IndependentReproductionEngine.executeIndependentReproduction(p, 'CPU_REF');
          const signedExt = buildSignedTestOnlyExternalRun(p, r, runnerHarness, {
            runnerId: 'secp-test-only-ext-runner-25',
            executionSessionId: sessionId
          });
          return {
            success: true,
            containerAttestation: signedExt.containerAttestation,
            reproducedResult: r.reproducedResult,
            reproducedEvidence: r.reproducedEvidence,
            reproducedRuntime: r.reproducedRuntime,
            reproducedHashes: r.reproducedHashes,
            executionTimeMs: r.executionTimeMs,
            logs: ['[EXTERNAL CONTAINER] Clean isolated execution OK']
          };
        }
      }
    });

    expect(report.isProductionAuthoritative).toBe(false);
    expect(report.trustStatus).toBe('TEST_ONLY');
    expect(report.verdict).toBe('FAIL');
    expect(report.blockers).toContain('TEST_ONLY_EXTERNAL_RUNNER_CANNOT_AUTHORIZE_LEVEL4');
    const c21 = report.criteriaResults.find(c => c.id === 21)!;
    expect(c21.passed).toBe(false);
    expect(c21.details).toContain('BLOCKED');
    expect(c21.details).toContain('prodAuth=false');
  });

  test('26. verifyCertificate rejects LEVEL_4_INDEPENDENT_CERTIFICATION forged with TEST_ONLY or IN_PROCESS_SIMULATED', () => {
    const harness = createTestOnlyReproductionHarness({ algorithm: 'ED25519' });
    const signedPkg = PackageBuilder.sealPackage(
      harness.signPackageEvidence(PackageBuilder.buildPackage('CASE-L4-FORGE', 'FEM', 4747))
    );
    const run = IndependentReproductionEngine.executeIndependentReproduction(signedPkg, 'CPU_REF');
    const cert = IndependentReproductionOracle.certifyReproduction(signedPkg, run, 'STRICT', {
      trustAuthority: harness.trustAuthority,
      signatureVerifier: harness.verifier,
      certificateSigner: harness.signer
    }).certificate!;

    const forgedLevel4Cert: ReproducibilityCertificate = {
      ...cert,
      certificationLevel: 'LEVEL_4_INDEPENDENT_CERTIFICATION'
    };
    const res = IndependentReproductionOracle.verifyCertificate(forgedLevel4Cert, {
      signatureVerifier: harness.verifier,
      trustAuthority: harness.trustAuthority
    });
    expect(res.valid).toBe(false);
    expect(res.trustStatus).toBe('REJECTED');
    expect(res.errorCode).toBe('CONTRADICTORY_AUTHORITY_CLAIM');
  });
});
