import { PackageBuilder } from './PackageBuilder';
import { IndependentReproductionEngine } from './IndependentReproductionEngine';
import { ReproductionCompareEngine } from './ReproductionCompareEngine';
import {
  IndependentReproductionOracle,
  type ReproductionCryptoSignerPort,
  type ReproductionCryptoVerifierPort
} from './IndependentReproductionOracle';
import { hashCanonicalRepro } from './DeterministicPackageSolver';
import {
  ReproducibleEngineeringPackage,
  ReproductionExecutionScope,
  ReproductionTrustScope,
  ExternalCleanContainerRunnerPort,
  ExternalAttestationReplayDurabilityMode,
  ExternalAttestationStateStorePort
} from './ReproducibilityTypes';
import type { EvidenceTrustAuthorityPort } from '../trust/TrustedProducerAuthorityTypes';
import { validateCanonicalAuthorityPort } from '../trust/CanonicalAuthorityBrand';
import {
  type ExternalMonotonicStatusSummary,
  type ExternalMonotonicTrustAuthorityPort,
  validateExternalMonotonicAuthorityPort
} from '../trust/ExternalMonotonicTrustAuthorityContract';

export interface Gate183CriterionResult {
  id: number;
  name: string;
  category: string;
  passed: boolean;
  details: string;
}

export interface Gate183Report {
  verdict: 'PASS' | 'FAIL';
  checks: Gate183CriterionResult[];
  provenanceLink: string;
  passedCriteria: number;
  totalCriteria: number;
  computationalPassedCriteria: number;
  computationalTotalCriteria: number;
  scorePercentage: number;
  merkleRoot: string;
  signature: string;
  executionScope: ReproductionExecutionScope;
  trustStatus: ReproductionTrustScope;
  isProductionAuthoritative: boolean;
  replayProtectionDurability: ExternalAttestationReplayDurabilityMode;
  externalMonotonicAuthorityStatus: ExternalMonotonicStatusSummary;
  blockers: string[];
  criteriaResults: Gate183CriterionResult[];
}

export interface Gate183CryptoHarnessPort {
  readonly trustAuthority: EvidenceTrustAuthorityPort | unknown;
  readonly verifier: ReproductionCryptoVerifierPort;
  readonly signer: ReproductionCryptoSignerPort;
  readonly signPackageEvidence?: (pkg: ReproducibleEngineeringPackage) => ReproducibleEngineeringPackage;
}

export interface Gate183RunOptions {
  readonly cryptoHarness?: Gate183CryptoHarnessPort;
  readonly externalRunner?: ExternalCleanContainerRunnerPort;
  readonly externalAttestationStateStore?: ExternalAttestationStateStorePort;
  readonly externalMonotonicAuthority?: ExternalMonotonicTrustAuthorityPort | unknown;
  readonly requireExternalMonotonicAuthority?: boolean;
  readonly requireDurableReplayProtection?: boolean;
  readonly executionScope?: ReproductionExecutionScope;
  readonly requireProductionAuthority?: boolean;
}

const COMPUTATIONAL_CRITERION_IDS = new Set([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
  11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
  22, 25, 26, 27, 28, 30
]);

export class HardAcceptanceGate183 {
  private static sessionCounter = 0;

  public static runGateBattery(options?: Gate183RunOptions): Gate183Report {
    const harness = options?.cryptoHarness;
    const requestedExternal = options?.executionScope === 'EXTERNAL_CLEAN_CONTAINER';
    const hasProvisionedExternalRunner = Boolean(
      options?.externalRunner &&
        options.externalRunner.backendStatus === 'PROVISIONED' &&
        options.externalRunner.isIsolatedCleanContainer === true &&
        typeof options.externalRunner.executeInCleanContainer === 'function'
    );
    const falseExternalClaim = requestedExternal && !hasProvisionedExternalRunner;
    let executionScope: ReproductionExecutionScope = 'IN_PROCESS_SIMULATED';

    let pkg = PackageBuilder.buildPackage('CASE-GATE-183', 'FEM', 183421);
    const pkgRepeat = PackageBuilder.buildPackage('CASE-GATE-183', 'FEM', 183421);

    if (harness?.signPackageEvidence) {
      pkg = harness.signPackageEvidence(pkg);
    }

    const sealed = PackageBuilder.sealPackage(pkg);
    const integrityValid = PackageBuilder.verifyPackageIntegrity(sealed);

    const tamperedHash = JSON.parse(JSON.stringify(sealed)) as ReproducibleEngineeringPackage;
    tamperedHash.hashes.packageHash = 'PKG-TAMPERED';
    const integrityTamperedHash = PackageBuilder.verifyPackageIntegrity(tamperedHash);

    const tamperedPayload = JSON.parse(JSON.stringify(sealed)) as ReproducibleEngineeringPackage;
    tamperedPayload.result.scalars.maxStressMPa = 999.99;
    const integrityTamperedPayload = PackageBuilder.verifyPackageIntegrity(tamperedPayload);

    let falseExternalRunnerAttestation = falseExternalClaim;
    let runnerAuthorityInvalid = false;
    let expectedExecutionSessionId: string | undefined;
    let expectedRunnerId: string | undefined;
    let cpuRun = IndependentReproductionEngine.executeIndependentReproduction(sealed, 'CPU_REF');

    if (hasProvisionedExternalRunner && options?.externalRunner && typeof options.externalRunner.executeInCleanContainer === 'function') {
      const runner = options.externalRunner;
      const executeClean = runner.executeInCleanContainer;
      const runnerAuthCheck = validateCanonicalAuthorityPort(runner.trustAuthority);
      const runnerVerifierOk = Boolean(
        runner.attestationVerifier &&
          runner.attestationVerifier.backendStatus !== 'UNAVAILABLE' &&
          typeof runner.attestationVerifier.verifyCanonicalSignature === 'function'
      );

      if (!runnerAuthCheck.valid || runnerAuthCheck.backendStatus === 'UNAVAILABLE' || !runnerVerifierOk || !executeClean) {
        runnerAuthorityInvalid = true;
        falseExternalRunnerAttestation = true;
      } else {
        expectedExecutionSessionId = `SESSION-G183-${++HardAcceptanceGate183.sessionCounter}-${sealed.hashes.packageHash.slice(4, 12)}`;
        expectedRunnerId = runner.runnerId;
        const ext = executeClean(sealed, expectedExecutionSessionId);
        const att = ext?.containerAttestation;
        const runtimeLower = typeof att?.containerRuntime === 'string' ? att.containerRuntime.toLowerCase() : '';
        const extLogs = Array.isArray(ext?.logs) ? ext.logs.join('\n') : '';
        const validExtAttestation = Boolean(
          ext &&
            ext.success &&
            att &&
            att.isSimulated === false &&
            att.runnerId === runner.runnerId &&
            att.producerId === runner.producerId &&
            att.executionSessionId === expectedExecutionSessionId &&
            att.containerRuntime === runner.containerRuntime &&
            !runtimeLower.includes('simulated') &&
            !runtimeLower.includes('in_process') &&
            att.dependencyLockHash === runner.dependencyLockHash &&
            att.environmentFingerprintHash === runner.environmentFingerprintHash &&
            att.executedPackageId === sealed.manifest.packageId &&
            att.executedCaseId === sealed.manifest.caseId &&
            att.executedPackageVersion === sealed.manifest.packageVersion &&
            att.executedInputHash === sealed.manifest.inputHash &&
            att.executedPackageHash === sealed.hashes.packageHash &&
            att.reproducedResultHash === ext.reproducedResult.resultHash &&
            att.reproducedPackageHash === ext.reproducedHashes.packageHash &&
            att.reproducedEvidenceHash === ext.reproducedHashes.evidenceHash &&
            att.reproducedRuntimeHash === ext.reproducedHashes.runtimeHash &&
            !extLogs.includes('IN_PROCESS_SIMULATED')
        );
        if (validExtAttestation) {
          executionScope = 'EXTERNAL_CLEAN_CONTAINER';
          cpuRun = {
            success: ext.success,
            packageId: sealed.manifest.packageId,
            executionBackend: 'CPU_REF',
            executionScope: 'EXTERNAL_CLEAN_CONTAINER',
            isIsolatedCleanContainer: true,
            containerAttestation: att,
            computedFromPackageInputs: true,
            reproducedResult: ext.reproducedResult,
            reproducedEvidence: ext.reproducedEvidence,
            reproducedRuntime: ext.reproducedRuntime,
            reproducedHashes: ext.reproducedHashes,
            integrityCheckPassed: true,
            executionTimeMs: ext.executionTimeMs,
            logs: ext.logs
          };
        } else {
          falseExternalRunnerAttestation = true;
        }
      }
    } else if (options?.externalRunner && options.externalRunner.backendStatus === 'UNAVAILABLE' && requestedExternal) {
      falseExternalRunnerAttestation = true;
    }

    const cpuRunRepeat = IndependentReproductionEngine.executeIndependentReproduction(sealed, 'CPU_REF');
    const wasmRun = IndependentReproductionEngine.executeIndependentReproduction(sealed, 'WASM_SIMD');
    const driftRun = IndependentReproductionEngine.executeIndependentReproduction(sealed, 'CPU_REF', 5);

    const strictCmp = ReproductionCompareEngine.compare(sealed, cpuRun, 'STRICT');
    const numCmp = ReproductionCompareEngine.compare(sealed, wasmRun, 'NUMERIC');
    const engCmp = ReproductionCompareEngine.compare(sealed, wasmRun, 'ENGINEERING');
    const driftCmp = ReproductionCompareEngine.compare(sealed, driftRun, 'STRICT');

    const oracleScopeArg: ReproductionExecutionScope =
      falseExternalRunnerAttestation ? 'EXTERNAL_CLEAN_CONTAINER' : executionScope;

    const oracleOpts = harness
      ? {
          trustAuthority: harness.trustAuthority,
          signatureVerifier: harness.verifier,
          certificateSigner: harness.signer,
          externalRunnerTrustAuthority: options?.externalRunner?.trustAuthority,
          externalRunnerVerifier: options?.externalRunner?.attestationVerifier,
          attestationStateStore: options?.externalAttestationStateStore,
          externalMonotonicAuthority: options?.externalMonotonicAuthority,
          requireExternalMonotonicAuthority: options?.requireExternalMonotonicAuthority,
          requireDurableReplayProtection: options?.requireDurableReplayProtection,
          expectedExecutionSessionId,
          expectedRunnerId,
          executionScope: oracleScopeArg,
          requireProductionAuthority: options?.requireProductionAuthority
        }
      : {
          externalRunnerTrustAuthority: options?.externalRunner?.trustAuthority,
          externalRunnerVerifier: options?.externalRunner?.attestationVerifier,
          attestationStateStore: options?.externalAttestationStateStore,
          externalMonotonicAuthority: options?.externalMonotonicAuthority,
          requireExternalMonotonicAuthority: options?.requireExternalMonotonicAuthority,
          requireDurableReplayProtection: options?.requireDurableReplayProtection,
          expectedExecutionSessionId,
          expectedRunnerId,
          executionScope: oracleScopeArg,
          requireProductionAuthority: options?.requireProductionAuthority
        };

    const certPass = IndependentReproductionOracle.certifyReproduction(sealed, cpuRun, 'STRICT', oracleOpts);
    const certFail = IndependentReproductionOracle.certifyReproduction(sealed, driftRun, 'STRICT', oracleOpts);
    if (!certPass.isCertified && executionScope === 'EXTERNAL_CLEAN_CONTAINER') {
      executionScope = 'IN_PROCESS_SIMULATED';
    }

    let certVerifiedOk = false;
    let revokedOk = false;
    if (certPass.certificate) {
      const verifyBeforeRevoke = IndependentReproductionOracle.verifyCertificate(certPass.certificate, {
        signatureVerifier: harness?.verifier,
        trustAuthority: harness?.trustAuthority,
        attestationStateStore: options?.externalAttestationStateStore
      });
      certVerifiedOk = verifyBeforeRevoke.valid;

      const rev = IndependentReproductionOracle.revokeCertificate(
        certPass.certificate.certificateId,
        'TAMPERED_PACKAGE',
        { attestationStateStore: options?.externalAttestationStateStore }
      );
      const q = IndependentReproductionOracle.isCertificateRevoked(
        certPass.certificate.certificateId,
        options?.externalAttestationStateStore
      );
      const verifyAfterRevoke = IndependentReproductionOracle.verifyCertificate(certPass.certificate, {
        signatureVerifier: harness?.verifier,
        trustAuthority: harness?.trustAuthority,
        attestationStateStore: options?.externalAttestationStateStore
      });
      revokedOk = rev.status === 'REVOKED' && q.isRevoked && verifyAfterRevoke.revoked && !verifyAfterRevoke.valid;
    }

    const criteriaResults: Gate183CriterionResult[] = [
      {
        id: 1,
        name: 'Package Construction',
        category: 'PACKAGE',
        passed: Boolean(pkg.manifest.packageId) && pkg.hashes.packageHash.startsWith('PKG-'),
        details: `Built ${pkg.manifest.packageId}`
      },
      {
        id: 2,
        name: 'Model Sub-Hash Determinism',
        category: 'HASH',
        passed: pkg.hashes.modelHash.startsWith('MDL-') && pkg.hashes.modelHash === pkgRepeat.hashes.modelHash,
        details: pkg.hashes.modelHash
      },
      {
        id: 3,
        name: 'Material Sub-Hash Determinism',
        category: 'HASH',
        passed: pkg.hashes.materialHash.startsWith('MAT-') && pkg.hashes.materialHash === pkgRepeat.hashes.materialHash,
        details: pkg.hashes.materialHash
      },
      {
        id: 4,
        name: 'Boundary Conditions Sub-Hash',
        category: 'HASH',
        passed: pkg.hashes.boundaryHash.startsWith('BND-') && pkg.hashes.boundaryHash === pkgRepeat.hashes.boundaryHash,
        details: pkg.hashes.boundaryHash
      },
      {
        id: 5,
        name: 'Mesh Sub-Hash Determinism',
        category: 'HASH',
        passed: pkg.hashes.meshHash.startsWith('MSH-') && pkg.hashes.meshHash === pkgRepeat.hashes.meshHash,
        details: pkg.hashes.meshHash
      },
      {
        id: 6,
        name: 'Solver Settings Sub-Hash',
        category: 'HASH',
        passed: pkg.hashes.solverHash.startsWith('SLV-') && pkg.hashes.solverHash === pkgRepeat.hashes.solverHash,
        details: pkg.hashes.solverHash
      },
      {
        id: 7,
        name: 'Deterministic Seed Sub-Hash',
        category: 'HASH',
        passed: pkg.hashes.seedHash.startsWith('SED-') && pkg.hashes.seedHash === pkgRepeat.hashes.seedHash,
        details: pkg.hashes.seedHash
      },
      {
        id: 8,
        name: 'Runtime Spec Sub-Hash',
        category: 'HASH',
        passed: pkg.hashes.runtimeHash.startsWith('RNT-') && pkg.hashes.runtimeHash === pkgRepeat.hashes.runtimeHash,
        details: pkg.hashes.runtimeHash
      },
      {
        id: 9,
        name: 'Evidence Sub-Hash',
        category: 'HASH',
        passed: pkg.hashes.evidenceHash.startsWith('EVI-') && pkg.evidence.evidenceItems.every(i => Boolean(i.payloadDigestSha256)),
        details: pkg.hashes.evidenceHash
      },
      {
        id: 10,
        name: 'Result Sub-Hash',
        category: 'HASH',
        passed: pkg.hashes.resultHash.startsWith('RES-') && pkg.hashes.resultHash === pkgRepeat.hashes.resultHash,
        details: pkg.hashes.resultHash
      },
      {
        id: 11,
        name: 'Master Package Sealing',
        category: 'INTEGRITY',
        passed:
          sealed.isSealed &&
          sealed.manifest.certificationStatus === 'SEALED_PENDING_AUDIT' &&
          Boolean(sealed.manifest.sealingDigestSha256) &&
          integrityValid.isValid,
        details: `${sealed.manifest.certificationStatus} (isSealed=${sealed.isSealed})`
      },
      {
        id: 12,
        name: 'Master Package Integrity Pass',
        category: 'INTEGRITY',
        passed: integrityValid.isValid,
        details: integrityValid.computedPackageHash
      },
      {
        id: 13,
        name: 'Tamper Rejection Verification',
        category: 'INTEGRITY',
        passed: !integrityTamperedHash.isValid && !integrityTamperedPayload.isValid,
        details: integrityTamperedPayload.reason ?? 'Rejected tampered hash & scalar payload'
      },
      {
        id: 14,
        name: 'Hermetic CPU Reference Execution',
        category: 'RUNTIME',
        passed: cpuRun.success && cpuRun.integrityCheckPassed && cpuRun.computedFromPackageInputs,
        details: `${cpuRun.executionTimeMs.toFixed(2)} ms (${cpuRun.executionScope})`
      },
      {
        id: 15,
        name: 'Hermetic WASM SIMD Execution',
        category: 'RUNTIME',
        passed: wasmRun.success && wasmRun.reproducedRuntime.backend === 'WASM_SIMD' && wasmRun.computedFromPackageInputs,
        details: `${wasmRun.reproducedRuntime.backend} (${wasmRun.executionScope})`
      },
      {
        id: 16,
        name: 'Container Specification Presence',
        category: 'CONTAINER',
        passed: Boolean(
          sealed.runtime.containerSpecification.containerImage &&
            sealed.runtime.containerSpecification.entrypointCommand
        ),
        details: sealed.runtime.containerSpecification.containerImage
      },
      {
        id: 17,
        name: 'Strict Mode 10-Stage Match',
        category: 'COMPARE',
        passed: strictCmp.overallMatch && strictCmp.stageResults.length === 10,
        details: strictCmp.overallMatch
          ? `${strictCmp.stageResults.length}/10 stages matched`
          : strictCmp.stageResults.find(s => !s.matched)?.deltaSummary ?? 'STRICT mismatch'
      },
      {
        id: 18,
        name: 'Numeric Tolerance Mode Match',
        category: 'COMPARE',
        passed: numCmp.overallMatch && numCmp.stageResults.length === 10,
        details: numCmp.overallMatch ? 'NUMERIC tolerance verified across fields & scalars' : 'NUMERIC tolerance violation'
      },
      {
        id: 19,
        name: 'Engineering Tolerance Mode Match',
        category: 'COMPARE',
        passed: engCmp.overallMatch && engCmp.stageResults.length === 10,
        details: engCmp.overallMatch ? 'ENGINEERING tolerance verified (<=0.1%)' : 'ENGINEERING tolerance violation'
      },
      {
        id: 20,
        name: 'Drift Localization Detection',
        category: 'LOCALIZATION',
        passed: !driftCmp.overallMatch && driftCmp.divergence.divergenceFound && driftCmp.divergence.nodeOrElementId === 6,
        details: `Localized ${driftCmp.divergence.variableName ?? 'unknown'} at node ${driftCmp.divergence.nodeOrElementId ?? 'none'}`
      },
      {
        id: 21,
        name: 'Oracle Level 4 Certification',
        category: 'ORACLE',
        passed:
          !falseExternalRunnerAttestation &&
          certPass.isCertified &&
          certPass.certificationLevel === 'LEVEL_4_INDEPENDENT_CERTIFICATION' &&
          certPass.isProductionAuthoritative === true &&
          certPass.executionScope === 'EXTERNAL_CLEAN_CONTAINER',
        details:
          !falseExternalRunnerAttestation &&
          certPass.isCertified &&
          certPass.certificationLevel === 'LEVEL_4_INDEPENDENT_CERTIFICATION' &&
          certPass.isProductionAuthoritative &&
          certPass.executionScope === 'EXTERNAL_CLEAN_CONTAINER'
            ? certPass.certificationLevel
            : `BLOCKED (${
                falseExternalRunnerAttestation
                  ? 'FALSE_EXTERNAL_EXECUTION_CLAIM_REJECTED'
                  : certPass.blocker ?? 'PRODUCTION_PKI_AND_EXTERNAL_CLEAN_RUNNER_UNAVAILABLE'
              }; level=${certPass.certificationLevel}; trust=${certPass.trustStatus}; prodAuth=${String(
                certPass.isProductionAuthoritative
              )}; scope=${certPass.executionScope})`
      },
      {
        id: 22,
        name: 'Oracle Rejection on Drift',
        category: 'ORACLE',
        passed: !certFail.isCertified && !certFail.computationalMatchVerified,
        details: 'Rejected drifted replay'
      },
      {
        id: 23,
        name: 'Oracle Certificate Signature',
        category: 'ORACLE',
        passed: Boolean(certPass.certificate && certVerifiedOk),
        details: certPass.certificate && certVerifiedOk
          ? `${certPass.certificate.signatureAlgorithm} [${certPass.trustStatus}]`
          : `UNAVAILABLE (${certPass.blocker ?? 'NO_PKI_SIGNER'})`
      },
      {
        id: 24,
        name: 'Oracle Certificate Revocation',
        category: 'ORACLE',
        passed: revokedOk,
        details: revokedOk
          ? `Revocation & verifyCertificate rejection verified [${certPass.trustStatus}]`
          : 'UNAVAILABLE (no signed certificate issued without PKI)'
      },
      {
        id: 25,
        name: 'CAD Model Metadata Fidelity',
        category: 'MODEL',
        passed: sealed.model.geometryData.vertices.length > 0 && sealed.model.geometryData.faces.length > 0,
        details: sealed.model.cadModelId
      },
      {
        id: 26,
        name: 'Material Provenance Attestation',
        category: 'MATERIAL',
        passed: Boolean(sealed.materials.provenance.certifyingBody),
        details: sealed.materials.provenance.certifyingBody
      },
      {
        id: 27,
        name: 'Boundary Condition Entity Binding',
        category: 'BC',
        passed: sealed.boundaryConditions.boundaryConditions.length === 3,
        details: '3 BCs bound'
      },
      {
        id: 28,
        name: 'Mesh Connectivity Integrity',
        category: 'MESH',
        passed:
          sealed.mesh.totalNodes > 0 &&
          sealed.mesh.totalElements > 0 &&
          sealed.mesh.nodeCoordinates.length === sealed.mesh.totalNodes,
        details: `${sealed.mesh.totalNodes} nodes, ${sealed.mesh.totalElements} elements`
      },
      {
        id: 29,
        name: 'Evidence Cryptographic Signatures',
        category: 'EVIDENCE',
        passed: certPass.evidenceSignaturesVerified,
        details: certPass.evidenceSignaturesVerified
          ? `${sealed.evidence.evidenceItems.length} asymmetric signatures verified [${certPass.trustStatus}]`
          : `${sealed.evidence.evidenceItems.length} items have SHA-256 digests only; cryptographic signatures UNAVAILABLE`
      },
      {
        id: 30,
        name: 'Deterministic Replay Identity',
        category: 'DETERMINISM',
        passed:
          cpuRun.reproducedHashes.resultHash === sealed.hashes.resultHash &&
          cpuRunRepeat.reproducedHashes.resultHash === sealed.hashes.resultHash &&
          cpuRun.reproducedResult.scalars.maxStressMPa === sealed.result.scalars.maxStressMPa,
        details: `Bitwise result hash verified (maxStress=${sealed.result.scalars.maxStressMPa} MPa)`
      }
    ];

    const passedCriteria = criteriaResults.filter(c => c.passed).length;
    const totalCriteria = criteriaResults.length;
    const computationalChecks = criteriaResults.filter(c => COMPUTATIONAL_CRITERION_IDS.has(c.id));
    const computationalPassedCriteria = computationalChecks.filter(c => c.passed).length;
    const computationalTotalCriteria = computationalChecks.length;

    const scorePercentage = totalCriteria > 0 ? (passedCriteria / totalCriteria) * 100 : 0;
    const isProductionAuthoritative = certPass.isProductionAuthoritative === true;
    const trustStatus: ReproductionTrustScope = certPass.trustStatus;
    const verdict: 'PASS' | 'FAIL' =
      passedCriteria === totalCriteria && isProductionAuthoritative && executionScope === 'EXTERNAL_CLEAN_CONTAINER'
        ? 'PASS'
        : 'FAIL';

    const blockers: string[] = [];
    if (falseExternalRunnerAttestation) {
      blockers.push('FALSE_EXTERNAL_EXECUTION_CLAIM_REJECTED');
    }
    if (runnerAuthorityInvalid) {
      blockers.push('EXTERNAL_RUNNER_AUTHORITY_UNAVAILABLE');
    }
    if (!isProductionAuthoritative) {
      blockers.push('PRODUCTION_PKI_KMS_HSM_UNAVAILABLE');
    }
    if (executionScope !== 'EXTERNAL_CLEAN_CONTAINER') {
      blockers.push('EXTERNAL_CLEAN_CONTAINER_RUNNER_UNAVAILABLE');
    } else if (!isProductionAuthoritative) {
      blockers.push('TEST_ONLY_EXTERNAL_RUNNER_CANNOT_AUTHORIZE_LEVEL4');
    }
    for (const c of criteriaResults) {
      if (!c.passed) {
        blockers.push(`CRITERION_${c.id}_${c.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`);
      }
    }

    const merkleRoot = `SHA256-MRK183-${hashCanonicalRepro({
      passedCriteria,
      totalCriteria,
      computationalPassedCriteria,
      pkg: sealed.hashes.packageHash,
      trustStatus,
      executionScope
    })}`;

    let signature = '';
    if (harness?.signer && harness.verifier.backendStatus !== 'UNAVAILABLE') {
      const signedReport = harness.signer.signCanonicalPayload(
        JSON.stringify({ merkleRoot, verdict, passedCriteria, totalCriteria, trustStatus })
      );
      signature = signedReport.signatureBase64;
    }

    const externalMonotonicAuthorityStatus: ExternalMonotonicStatusSummary =
      certPass.externalMonotonicAuthorityStatus ??
      (options?.externalMonotonicAuthority !== undefined
        ? validateExternalMonotonicAuthorityPort(options.externalMonotonicAuthority).statusSummary
        : options?.externalAttestationStateStore?.getTrustBoundaryReport?.().externalMonotonicAuthorityStatus ??
          'UNAVAILABLE');
    if (externalMonotonicAuthorityStatus !== 'PROVISIONED') {
      blockers.push(
        externalMonotonicAuthorityStatus === 'TEST_ONLY_CONTRACT_ONLY'
          ? 'TEST_ONLY_MONOTONIC_AUTHORITY_NOT_PRODUCTION'
          : 'EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE'
      );
    }

    return {
      verdict,
      checks: criteriaResults,
      provenanceLink: `SECP-GATE183:${sealed.manifest.packageId}`,
      passedCriteria,
      totalCriteria,
      computationalPassedCriteria,
      computationalTotalCriteria,
      scorePercentage,
      merkleRoot,
      signature,
      executionScope,
      trustStatus,
      isProductionAuthoritative,
      replayProtectionDurability:
        certPass.replayProtectionDurability ??
        (options?.externalAttestationStateStore
          ? options.externalAttestationStateStore.backendStatus === 'PERSISTED_LOCAL_DURABLE'
            ? 'DURABLE_PERSISTED'
            : 'UNAVAILABLE'
          : 'IN_MEMORY_PROCESS_LOCAL_NON_DURABLE'),
      externalMonotonicAuthorityStatus,
      blockers,
      criteriaResults
    };
  }
}
