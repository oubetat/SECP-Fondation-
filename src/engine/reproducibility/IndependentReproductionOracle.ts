/**
 * SECP Industrial OS v3 — PATCH-183: Independent Reproduction Oracle (Browser-Safe Core)
 *
 * Remediated under SECP-GATE183-INDEPENDENT-REPRODUCTION-ROOT-CAUSE-REMEDIATION-001.
 */

import {
  ReproducibleEngineeringPackage,
  ReproducibilityCertificate,
  CertificationLevel,
  CertificationStatus,
  ComparisonMode,
  RevocationReason,
  ReproductionTrustScope,
  ReproductionExecutionScope,
  ReproductionSignatureAlgorithm,
  ExternalContainerAttestation,
  ExternalAttestationReplayDurabilityMode,
  ExternalAttestationStateStorePort
} from './ReproducibilityTypes';
import { IndependentRunOutput } from './IndependentReproductionEngine';
import { ReproductionCompareEngine } from './ReproductionCompareEngine';
import { PackageBuilder } from './PackageBuilder';
import {
  buildCanonicalEvidenceItemPayload,
  canonicalSerializeRepro,
  hashCanonicalRepro,
  REPRO_CERT_PAYLOAD_VERSION
} from './DeterministicPackageSolver';
import { pureSha256 } from '../../polyfills/crypto';
import { validateCanonicalAuthorityPort } from '../trust/CanonicalAuthorityBrand';
import type { EvidenceTrustAuthorityPort } from '../trust/TrustedProducerAuthorityTypes';
import {
  type ExternalMonotonicStatusSummary,
  type ExternalMonotonicTrustAuthorityPort,
  validateExternalMonotonicAuthorityPort
} from '../trust/ExternalMonotonicTrustAuthorityContract';

const STRICT_BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

export interface ReproductionCryptoVerifierPort {
  readonly verifierId: string;
  readonly environment: 'PRODUCTION' | 'TEST_ONLY';
  readonly backendStatus: 'PROVISIONED' | 'TEST_ONLY' | 'UNAVAILABLE';
  readonly isProductionAuthoritative: boolean;
  verifyCanonicalSignature(input: {
    readonly canonicalString: string;
    readonly payloadDigestSha256: string;
    readonly signatureBase64: string;
    readonly algorithm: ReproductionSignatureAlgorithm;
    readonly publicKeyId: string;
    readonly producerId: string;
    readonly signedAt: string;
    readonly evaluationTimeMs?: number;
  }): { readonly valid: boolean; readonly reason: string; readonly errorCode?: string };
}

export interface ReproductionCryptoSignerPort {
  readonly signerId: string;
  readonly environment: 'PRODUCTION' | 'TEST_ONLY';
  readonly backendStatus: 'PROVISIONED' | 'TEST_ONLY' | 'UNAVAILABLE';
  readonly isProductionAuthoritative: boolean;
  readonly algorithm: ReproductionSignatureAlgorithm;
  readonly publicKeyId: string;
  readonly producerId: string;
  signCanonicalPayload(canonicalString: string): {
    readonly signatureBase64: string;
    readonly signedAt: string;
    readonly algorithm: ReproductionSignatureAlgorithm;
    readonly publicKeyId: string;
    readonly producerId: string;
  };
}

export const EXTERNAL_ATTESTATION_SCHEMA_VERSION = 'SECP-EXT-CONTAINER-ATTEST-V1' as const;

const DISALLOWED_CONTAINER_RUNTIME_KEYWORDS = [
  'simulated',
  'in_process',
  'in-process',
  'mock',
  'fake',
  'stub',
  'node-vm',
  'eval'
] as const;

const SHA256_HEX_STRICT = /^[0-9a-f]{64}$/i;
const DIGEST_SHA256_STRICT = /^(?:sha256:)?[0-9a-f]{64}$/i;

export interface OracleCertificationOptions {
  readonly trustAuthority?: EvidenceTrustAuthorityPort | unknown;
  readonly signatureVerifier?: ReproductionCryptoVerifierPort;
  readonly certificateSigner?: ReproductionCryptoSignerPort;
  readonly externalRunnerTrustAuthority?: EvidenceTrustAuthorityPort | unknown;
  readonly externalRunnerVerifier?: ReproductionCryptoVerifierPort;
  readonly attestationStateStore?: ExternalAttestationStateStorePort;
  readonly externalMonotonicAuthority?: ExternalMonotonicTrustAuthorityPort | unknown;
  readonly requireExternalMonotonicAuthority?: boolean;
  readonly requireDurableReplayProtection?: boolean;
  readonly expectedExecutionSessionId?: string;
  readonly expectedRunnerId?: string;
  readonly executionScope?: ReproductionExecutionScope;
  readonly requireProductionAuthority?: boolean;
  readonly evaluationTimeMs?: number;
}

export interface OracleCertificationResult {
  certificate?: ReproducibilityCertificate;
  isCertified: boolean;
  certificationLevel: CertificationLevel;
  computationalMatchVerified: boolean;
  evidenceSignaturesVerified: boolean;
  trustStatus: ReproductionTrustScope;
  isProductionAuthoritative: boolean;
  executionScope: ReproductionExecutionScope;
  replayProtectionDurability?: ExternalAttestationReplayDurabilityMode;
  externalMonotonicAuthorityStatus?: ExternalMonotonicStatusSummary;
  blocker?: string;
  auditLogs: string[];
}

export interface CertificateVerificationResult {
  readonly valid: boolean;
  readonly revoked: boolean;
  readonly trustStatus: ReproductionTrustScope;
  readonly isProductionAuthoritative: boolean;
  readonly reason: string;
  readonly errorCode?: string;
}

export function buildCanonicalCertificatePayload(cert: {
  certificateId: string;
  caseId: string;
  packageHash: string;
  originalResultHash: string;
  reproducedResultHash: string;
  comparisonMode: ComparisonMode;
  certificationLevel: CertificationLevel;
  runtime: string;
  oracleVersion: string;
  certificationTimestamp: string;
  merkleProofRoot: string;
  trustStatus: ReproductionTrustScope;
  isProductionAuthoritative: boolean;
  executionScope: ReproductionExecutionScope;
  algorithm: ReproductionSignatureAlgorithm;
  publicKeyId: string;
  producerId: string;
}): { canonicalString: string; payloadDigestSha256: string } {
  const payloadObj = {
    payloadVersion: REPRO_CERT_PAYLOAD_VERSION,
    certificateId: cert.certificateId,
    caseId: cert.caseId,
    packageHash: cert.packageHash,
    originalResultHash: cert.originalResultHash,
    reproducedResultHash: cert.reproducedResultHash,
    comparisonMode: cert.comparisonMode,
    certificationLevel: cert.certificationLevel,
    runtime: cert.runtime,
    oracleVersion: cert.oracleVersion,
    certificationTimestamp: cert.certificationTimestamp,
    merkleProofRoot: cert.merkleProofRoot,
    trustStatus: cert.trustStatus,
    isProductionAuthoritative: cert.isProductionAuthoritative,
    executionScope: cert.executionScope,
    signingEnvelope: {
      algorithm: cert.algorithm,
      publicKeyId: cert.publicKeyId,
      producerId: cert.producerId,
      signedAt: cert.certificationTimestamp
    }
  };
  const canonicalString = canonicalSerializeRepro(payloadObj);
  return {
    canonicalString,
    payloadDigestSha256: pureSha256(canonicalString)
  };
}

export function buildCanonicalExternalAttestationPayload(att: {
  schemaVersion: typeof EXTERNAL_ATTESTATION_SCHEMA_VERSION;
  attestationId: string;
  executionSessionId: string;
  runnerId: string;
  producerId: string;
  containerRuntime: string;
  containerId: string;
  imageName: string;
  imageDigestSha256: string;
  dependencyLockHash: string;
  environmentFingerprintHash: string;
  executedPackageId: string;
  executedCaseId: string;
  executedPackageVersion: string;
  executedInputHash: string;
  executedPackageHash: string;
  reproducedResultHash: string;
  reproducedPackageHash: string;
  reproducedEvidenceHash: string;
  reproducedRuntimeHash: string;
  executedAt: string;
  expiresAt?: string;
  isSimulated: false;
  trustStatus: Extract<ReproductionTrustScope, 'PRODUCTION_TRUSTED' | 'TEST_ONLY'>;
  isProductionAuthoritative: boolean;
  signatureAlgorithm: ReproductionSignatureAlgorithm;
  publicKeyId: string;
  signedAt: string;
}): { canonicalString: string; payloadDigestSha256: string } {
  const payloadObj = {
    schemaVersion: att.schemaVersion,
    attestationId: att.attestationId,
    executionSessionId: att.executionSessionId,
    runnerId: att.runnerId,
    producerId: att.producerId,
    containerRuntime: att.containerRuntime,
    containerId: att.containerId,
    imageName: att.imageName,
    imageDigestSha256: att.imageDigestSha256,
    dependencyLockHash: att.dependencyLockHash,
    environmentFingerprintHash: att.environmentFingerprintHash,
    executedPackageId: att.executedPackageId,
    executedCaseId: att.executedCaseId,
    executedPackageVersion: att.executedPackageVersion,
    executedInputHash: att.executedInputHash,
    executedPackageHash: att.executedPackageHash,
    reproducedResultHash: att.reproducedResultHash,
    reproducedPackageHash: att.reproducedPackageHash,
    reproducedEvidenceHash: att.reproducedEvidenceHash,
    reproducedRuntimeHash: att.reproducedRuntimeHash,
    executedAt: att.executedAt,
    ...(att.expiresAt !== undefined ? { expiresAt: att.expiresAt } : {}),
    isSimulated: att.isSimulated,
    trustStatus: att.trustStatus,
    isProductionAuthoritative: att.isProductionAuthoritative,
    signingEnvelope: {
      algorithm: att.signatureAlgorithm,
      publicKeyId: att.publicKeyId,
      producerId: att.producerId,
      signedAt: att.signedAt
    }
  };
  const canonicalString = canonicalSerializeRepro(payloadObj);
  return {
    canonicalString,
    payloadDigestSha256: pureSha256(canonicalString)
  };
}

export class IndependentReproductionOracle {
  private static revocationRegistry: Map<string, { reason: RevocationReason; timestamp: string }> = new Map();
  private static externalRunnerRevocationRegistry: Map<string, { reason: string; timestamp: string }> = new Map();
  private static consumedExternalAttestationIds: Set<string> = new Set();
  private static consumedExternalSessionKeys: Set<string> = new Set();

  public static certifyReproduction(
    originalPkg: ReproducibleEngineeringPackage,
    independentRun: IndependentRunOutput,
    desiredMode: ComparisonMode = 'STRICT',
    options?: OracleCertificationOptions
  ): OracleCertificationResult {
    const auditLogs: string[] = [];
    const requestedScope = options?.executionScope;
    const runScope: ReproductionExecutionScope = independentRun?.executionScope ?? 'IN_PROCESS_SIMULATED';
    const executionScope: ReproductionExecutionScope =
      requestedScope === 'EXTERNAL_CLEAN_CONTAINER' || runScope === 'EXTERNAL_CLEAN_CONTAINER'
        ? requestedScope ?? runScope
        : 'IN_PROCESS_SIMULATED';

    if (!originalPkg || typeof originalPkg !== 'object' || !originalPkg.manifest) {
      auditLogs.push('[ORACLE REJECT] Original package is null or malformed.');
      return {
        isCertified: false,
        certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
        computationalMatchVerified: false,
        evidenceSignaturesVerified: false,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        executionScope: 'IN_PROCESS_SIMULATED',
        blocker: 'MALFORMED_PACKAGE',
        auditLogs
      };
    }
    if (!independentRun || typeof independentRun !== 'object' || !independentRun.success || !independentRun.integrityCheckPassed) {
      auditLogs.push('[ORACLE REJECT] Independent run missing, failed, or failed integrity check.');
      return {
        isCertified: false,
        certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
        computationalMatchVerified: false,
        evidenceSignaturesVerified: false,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        executionScope: runScope,
        blocker: 'INDEPENDENT_RUN_FAILED',
        auditLogs
      };
    }

    if (independentRun.packageId !== originalPkg.manifest.packageId) {
      auditLogs.push(
        `[ORACLE REJECT] Package identity mismatch: original=${originalPkg.manifest.packageId}, run=${independentRun.packageId}.`
      );
      return {
        isCertified: false,
        certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
        computationalMatchVerified: false,
        evidenceSignaturesVerified: false,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        executionScope: runScope,
        blocker: 'PACKAGE_IDENTITY_MISMATCH',
        auditLogs
      };
    }

    if (
      requestedScope === 'EXTERNAL_CLEAN_CONTAINER' &&
      (runScope !== 'EXTERNAL_CLEAN_CONTAINER' || !independentRun.isIsolatedCleanContainer)
    ) {
      auditLogs.push(
        `[ORACLE REJECT] False EXTERNAL_CLEAN_CONTAINER claim: runScope=${runScope}, isIsolatedCleanContainer=${String(independentRun.isIsolatedCleanContainer)}.`
      );
      return {
        isCertified: false,
        certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
        computationalMatchVerified: false,
        evidenceSignaturesVerified: false,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        executionScope: runScope,
        blocker: 'FALSE_EXTERNAL_EXECUTION_CLAIM',
        auditLogs
      };
    }

    const monoValidation =
      options?.externalMonotonicAuthority !== undefined
        ? validateExternalMonotonicAuthorityPort(options.externalMonotonicAuthority)
        : undefined;
    const storeMonoStatus: ExternalMonotonicStatusSummary | undefined =
      options?.attestationStateStore?.getTrustBoundaryReport?.().externalMonotonicAuthorityStatus;
    const externalMonotonicAuthorityStatus: ExternalMonotonicStatusSummary =
      monoValidation?.statusSummary ?? storeMonoStatus ?? 'UNAVAILABLE';

    if (options?.externalMonotonicAuthority !== undefined && !monoValidation?.valid) {
      auditLogs.push(
        `[ORACLE REJECT] Spoofed or non-canonical externalMonotonicAuthority: ${monoValidation?.reason ?? 'INVALID'}`
      );
      return {
        isCertified: false,
        certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
        computationalMatchVerified: false,
        evidenceSignaturesVerified: false,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        executionScope: runScope,
        externalMonotonicAuthorityStatus: 'UNAVAILABLE',
        blocker: 'NON_CANONICAL_MONOTONIC_AUTHORITY',
        auditLogs
      };
    }

    if (
      options?.requireExternalMonotonicAuthority === true &&
      (externalMonotonicAuthorityStatus === 'UNAVAILABLE' ||
        (options?.requireProductionAuthority === true && !monoValidation?.isProductionAuthoritative))
    ) {
      const isTestOnlyMono = monoValidation?.environment === 'TEST_ONLY' && monoValidation.valid;
      const blocker =
        options?.requireProductionAuthority === true && isTestOnlyMono
          ? 'TEST_ONLY_CANNOT_AUTHORIZE_PRODUCTION'
          : 'EXTERNAL_MONOTONIC_AUTHORITY_UNAVAILABLE';
      auditLogs.push(`[ORACLE BLOCKED] External monotonic trust authority required: ${blocker}`);
      return {
        isCertified: false,
        certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
        computationalMatchVerified: false,
        evidenceSignaturesVerified: false,
        trustStatus: isTestOnlyMono && options?.requireProductionAuthority ? 'REJECTED' : 'UNAVAILABLE',
        isProductionAuthoritative: false,
        executionScope: runScope,
        externalMonotonicAuthorityStatus,
        blocker,
        auditLogs
      };
    }

    let attestationIsProductionAuthoritative = false;
    let replayProtectionDurability: ExternalAttestationReplayDurabilityMode = options?.attestationStateStore
      ? options.attestationStateStore.backendStatus === 'PERSISTED_LOCAL_DURABLE'
        ? 'DURABLE_PERSISTED'
        : 'UNAVAILABLE'
      : 'IN_MEMORY_PROCESS_LOCAL_NON_DURABLE';

    if (
      runScope === 'EXTERNAL_CLEAN_CONTAINER' ||
      independentRun.isIsolatedCleanContainer === true ||
      independentRun.containerAttestation !== undefined
    ) {
      const att: ExternalContainerAttestation | undefined = independentRun.containerAttestation;
      const runtimeLower = typeof att?.containerRuntime === 'string' ? att.containerRuntime.toLowerCase() : '';
      const hasDisallowedRuntime = DISALLOWED_CONTAINER_RUNTIME_KEYWORDS.some(k => runtimeLower.includes(k));
      const executedAtMs = typeof att?.executedAt === 'string' ? Date.parse(att.executedAt) : Number.NaN;
      const expiresAtMs = typeof att?.expiresAt === 'string' ? Date.parse(att.expiresAt) : undefined;
      const evalMs = options?.evaluationTimeMs ?? Date.now();
      const MAX_ATTESTATION_CLOCK_SKEW_MS = 5_000;

      if (att && Number.isFinite(executedAtMs) && executedAtMs > evalMs + MAX_ATTESTATION_CLOCK_SKEW_MS) {
        auditLogs.push(`[ORACLE REJECT] External container attestation executedAt (${att.executedAt}) is in the future.`);
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          replayProtectionDurability,
          blocker: 'EXTERNAL_ATTESTATION_FUTURE_TIMESTAMP',
          auditLogs
        };
      }

      if (
        att &&
        att.expiresAt !== undefined &&
        (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs) || !Number.isFinite(executedAtMs) || executedAtMs >= expiresAtMs)
      ) {
        auditLogs.push('[ORACLE REJECT] External container attestation has malformed or non-positive validity window.');
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          replayProtectionDurability,
          blocker: 'UNATTESTED_OR_CONTRADICTORY_EXTERNAL_CONTAINER',
          auditLogs
        };
      }

      if (att && expiresAtMs !== undefined && evalMs >= expiresAtMs) {
        auditLogs.push(`[ORACLE REJECT] External container attestation '${att.attestationId}' expired at '${att.expiresAt}'.`);
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          replayProtectionDurability,
          blocker: 'EXTERNAL_ATTESTATION_EXPIRED',
          auditLogs
        };
      }

      const structurallyValid = Boolean(
        att &&
          typeof att === 'object' &&
          att.schemaVersion === EXTERNAL_ATTESTATION_SCHEMA_VERSION &&
          att.isSimulated === false &&
          runScope === 'EXTERNAL_CLEAN_CONTAINER' &&
          independentRun.isIsolatedCleanContainer === true &&
          typeof att.attestationId === 'string' &&
          att.attestationId.trim().length >= 6 &&
          typeof att.executionSessionId === 'string' &&
          att.executionSessionId.trim().length >= 6 &&
          typeof att.runnerId === 'string' &&
          att.runnerId.trim().length > 0 &&
          typeof att.producerId === 'string' &&
          att.producerId.trim().length > 0 &&
          typeof att.containerRuntime === 'string' &&
          att.containerRuntime.trim().length > 0 &&
          !hasDisallowedRuntime &&
          typeof att.containerId === 'string' &&
          att.containerId.trim().length > 0 &&
          typeof att.imageName === 'string' &&
          att.imageName.trim().length > 0 &&
          typeof att.imageDigestSha256 === 'string' &&
          DIGEST_SHA256_STRICT.test(att.imageDigestSha256) &&
          typeof att.dependencyLockHash === 'string' &&
          SHA256_HEX_STRICT.test(att.dependencyLockHash) &&
          typeof att.environmentFingerprintHash === 'string' &&
          SHA256_HEX_STRICT.test(att.environmentFingerprintHash) &&
          Number.isFinite(executedAtMs)
      );

      if (!structurallyValid || !att) {
        auditLogs.push('[ORACLE REJECT] External container attestation missing, expired, simulated, or structurally invalid.');
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          replayProtectionDurability,
          blocker: 'UNATTESTED_OR_CONTRADICTORY_EXTERNAL_CONTAINER',
          auditLogs
        };
      }

      if (
        att.executedPackageId !== originalPkg.manifest.packageId ||
        att.executedCaseId !== originalPkg.manifest.caseId ||
        att.executedPackageVersion !== originalPkg.manifest.packageVersion ||
        att.executedInputHash !== originalPkg.manifest.inputHash ||
        att.executedPackageHash !== originalPkg.hashes?.packageHash
      ) {
        auditLogs.push('[ORACLE REJECT] External container attestation package identity or revision mismatch.');
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          blocker: 'ATTESTATION_PACKAGE_OR_REVISION_MISMATCH',
          auditLogs
        };
      }

      if (
        att.reproducedResultHash !== independentRun.reproducedResult.resultHash ||
        att.reproducedPackageHash !== independentRun.reproducedHashes.packageHash ||
        att.reproducedEvidenceHash !== independentRun.reproducedHashes.evidenceHash ||
        att.reproducedRuntimeHash !== independentRun.reproducedHashes.runtimeHash
      ) {
        auditLogs.push('[ORACLE REJECT] External container attestation output/result hashes do not match independent run outputs.');
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          blocker: 'ATTESTATION_OUTPUT_HASH_MISMATCH',
          auditLogs
        };
      }

      if (options?.expectedExecutionSessionId && att.executionSessionId !== options.expectedExecutionSessionId) {
        auditLogs.push(
          `[ORACLE REJECT] External attestation session mismatch: expected '${options.expectedExecutionSessionId}', got '${att.executionSessionId}'.`
        );
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          blocker: 'ATTESTATION_SESSION_MISMATCH',
          auditLogs
        };
      }

      if (options?.expectedRunnerId && att.runnerId !== options.expectedRunnerId) {
        auditLogs.push(
          `[ORACLE REJECT] External attestation runnerId mismatch: expected '${options.expectedRunnerId}', got '${att.runnerId}'.`
        );
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          blocker: 'RUNNER_IDENTITY_MISMATCH',
          auditLogs
        };
      }

      const logsJoined = Array.isArray(independentRun.logs) ? independentRun.logs.join('\n') : '';
      if (
        logsJoined.includes('IN_PROCESS_SIMULATED') ||
        logsJoined.includes('Starting in-process reproduction') ||
        independentRun.reproducedRuntime.backend !== independentRun.executionBackend
      ) {
        auditLogs.push('[ORACLE REJECT] Contradictory execution logs or runtime backend on claimed external container run.');
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          blocker: 'CONTRADICTORY_EXTERNAL_EXECUTION_LOGS',
          auditLogs
        };
      }

      const stateStore = options?.attestationStateStore;
      if (stateStore) {
        if (stateStore.environment === 'PRODUCTION' && att.trustStatus === 'TEST_ONLY') {
          auditLogs.push('[ORACLE REJECT] TEST_ONLY attestation cannot inspect or mutate a PRODUCTION durable replay store.');
          return {
            isCertified: false,
            certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
            computationalMatchVerified: false,
            evidenceSignaturesVerified: false,
            trustStatus: 'REJECTED',
            isProductionAuthoritative: false,
            executionScope: 'IN_PROCESS_SIMULATED',
            replayProtectionDurability: 'UNAVAILABLE',
            blocker: 'TEST_ONLY_CANNOT_MUTATE_PRODUCTION_STATE',
            auditLogs
          };
        }
        const revCheck = stateStore.isRunnerRevoked(att.runnerId);
        if (!revCheck.ok) {
          auditLogs.push(`[ORACLE REJECT] Durable attestation state store error on runner revocation check: ${revCheck.reason ?? revCheck.errorCode}`);
          return {
            isCertified: false,
            certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
            computationalMatchVerified: false,
            evidenceSignaturesVerified: false,
            trustStatus: revCheck.errorCode === 'DURABLE_REPLAY_STORE_UNAVAILABLE' ? 'UNAVAILABLE' : 'REJECTED',
            isProductionAuthoritative: false,
            executionScope: 'IN_PROCESS_SIMULATED',
            replayProtectionDurability: revCheck.errorCode === 'DURABLE_REPLAY_STORE_UNAVAILABLE' ? 'UNAVAILABLE' : 'DURABLE_PERSISTED',
            blocker: revCheck.errorCode ?? 'REPLAY_STATE_CORRUPTED',
            auditLogs
          };
        }
        if (revCheck.revoked) {
          auditLogs.push(`[ORACLE REJECT] External runner '${att.runnerId}' is durably REVOKED.`);
          return {
            isCertified: false,
            certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
            computationalMatchVerified: false,
            evidenceSignaturesVerified: false,
            trustStatus: 'REJECTED',
            isProductionAuthoritative: false,
            executionScope: 'IN_PROCESS_SIMULATED',
            replayProtectionDurability: 'DURABLE_PERSISTED',
            blocker: 'EXTERNAL_RUNNER_REVOKED',
            auditLogs
          };
        }
      } else if (this.isExternalRunnerRevoked(att.runnerId).isRevoked) {
        auditLogs.push(`[ORACLE REJECT] External runner '${att.runnerId}' is REVOKED.`);
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          replayProtectionDurability: 'IN_MEMORY_PROCESS_LOCAL_NON_DURABLE',
          blocker: 'EXTERNAL_RUNNER_REVOKED',
          auditLogs
        };
      }

      const sessionKey = `${att.runnerId}:${att.executionSessionId}`;
      if (
        !stateStore &&
        (this.consumedExternalAttestationIds.has(att.attestationId) ||
          this.consumedExternalSessionKeys.has(sessionKey))
      ) {
        auditLogs.push(`[ORACLE REJECT] Replayed external container attestation or execution session detected (${att.attestationId}).`);
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          replayProtectionDurability: 'IN_MEMORY_PROCESS_LOCAL_NON_DURABLE',
          blocker: 'ATTESTATION_REPLAY_DETECTED',
          auditLogs
        };
      }

      if (
        typeof att.signatureBase64 !== 'string' ||
        att.signatureBase64.startsWith('0x') ||
        !STRICT_BASE64_REGEX.test(att.signatureBase64) ||
        !att.signatureAlgorithm ||
        typeof att.publicKeyId !== 'string' ||
        att.publicKeyId.trim().length === 0 ||
        typeof att.signedAt !== 'string' ||
        !Number.isFinite(Date.parse(att.signedAt)) ||
        (att.trustStatus !== 'PRODUCTION_TRUSTED' && att.trustStatus !== 'TEST_ONLY')
      ) {
        auditLogs.push('[ORACLE REJECT] External container attestation missing or malformed asymmetric signature envelope.');
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          blocker: 'UNSIGNED_OR_INVALID_EXTERNAL_ATTESTATION',
          auditLogs
        };
      }

      const canonicalAtt = buildCanonicalExternalAttestationPayload({
        schemaVersion: att.schemaVersion,
        attestationId: att.attestationId,
        executionSessionId: att.executionSessionId,
        runnerId: att.runnerId,
        producerId: att.producerId,
        containerRuntime: att.containerRuntime,
        containerId: att.containerId,
        imageName: att.imageName,
        imageDigestSha256: att.imageDigestSha256,
        dependencyLockHash: att.dependencyLockHash,
        environmentFingerprintHash: att.environmentFingerprintHash,
        executedPackageId: att.executedPackageId,
        executedCaseId: att.executedCaseId,
        executedPackageVersion: att.executedPackageVersion,
        executedInputHash: att.executedInputHash,
        executedPackageHash: att.executedPackageHash,
        reproducedResultHash: att.reproducedResultHash,
        reproducedPackageHash: att.reproducedPackageHash,
        reproducedEvidenceHash: att.reproducedEvidenceHash,
        reproducedRuntimeHash: att.reproducedRuntimeHash,
        executedAt: att.executedAt,
        expiresAt: att.expiresAt,
        isSimulated: false,
        trustStatus: att.trustStatus,
        isProductionAuthoritative: att.isProductionAuthoritative,
        signatureAlgorithm: att.signatureAlgorithm,
        publicKeyId: att.publicKeyId,
        signedAt: att.signedAt
      });

      if (att.canonicalPayloadDigestSha256 !== canonicalAtt.payloadDigestSha256) {
        auditLogs.push('[ORACLE REJECT] External container attestation canonicalPayloadDigestSha256 mismatch.');
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          blocker: 'ATTESTATION_PAYLOAD_DIGEST_MISMATCH',
          auditLogs
        };
      }

      const runnerAuthorityCandidate = options?.externalRunnerTrustAuthority;
      if (runnerAuthorityCandidate !== undefined) {
        const runnerAuthCheck = validateCanonicalAuthorityPort(runnerAuthorityCandidate);
        if (!runnerAuthCheck.valid) {
          auditLogs.push(`[ORACLE REJECT] Spoofed or non-canonical externalRunnerTrustAuthority: ${runnerAuthCheck.reason ?? 'INVALID'}`);
          return {
            isCertified: false,
            certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
            computationalMatchVerified: false,
            evidenceSignaturesVerified: false,
            trustStatus: 'REJECTED',
            isProductionAuthoritative: false,
            executionScope: 'IN_PROCESS_SIMULATED',
            blocker: 'NON_CANONICAL_TRUST_AUTHORITY',
            auditLogs
          };
        }
      }

      const runnerAuthValidated = runnerAuthorityCandidate
        ? validateCanonicalAuthorityPort(runnerAuthorityCandidate)
        : undefined;
      const runnerVerifier = options?.externalRunnerVerifier;

      if (
        !runnerAuthValidated?.valid ||
        runnerAuthValidated.backendStatus === 'UNAVAILABLE' ||
        !runnerVerifier ||
        runnerVerifier.backendStatus === 'UNAVAILABLE'
      ) {
        auditLogs.push('[ORACLE BLOCKED] External runner trust authority or attestation verifier is UNAVAILABLE; cannot trust caller-supplied metadata.');
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'UNAVAILABLE',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          blocker: 'EXTERNAL_RUNNER_AUTHORITY_UNAVAILABLE',
          auditLogs
        };
      }

      const attSigCheck = runnerVerifier.verifyCanonicalSignature({
        canonicalString: canonicalAtt.canonicalString,
        payloadDigestSha256: canonicalAtt.payloadDigestSha256,
        signatureBase64: att.signatureBase64,
        algorithm: att.signatureAlgorithm,
        publicKeyId: att.publicKeyId,
        producerId: att.producerId,
        signedAt: att.signedAt,
        evaluationTimeMs: options?.evaluationTimeMs
      });

      if (!attSigCheck.valid) {
        auditLogs.push(`[ORACLE REJECT] External container attestation signature invalid: ${attSigCheck.reason}`);
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          blocker: attSigCheck.errorCode ?? 'ATTESTATION_SIGNATURE_INVALID',
          auditLogs
        };
      }

      const runnerIsProd =
        runnerAuthValidated.environment === 'PRODUCTION' &&
        runnerAuthValidated.backendStatus === 'PROVISIONED' &&
        runnerAuthValidated.isProductionAuthoritative === true &&
        runnerVerifier.environment === 'PRODUCTION' &&
        runnerVerifier.backendStatus === 'PROVISIONED' &&
        runnerVerifier.isProductionAuthoritative === true;

      if ((att.isProductionAuthoritative || att.trustStatus === 'PRODUCTION_TRUSTED') && !runnerIsProd) {
        auditLogs.push('[ORACLE REJECT] Attestation claims PRODUCTION_TRUSTED without provisioned production runner authority.');
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          blocker: 'CONTRADICTORY_ATTESTATION_TRUST_CLAIM',
          auditLogs
        };
      }

      if (
        options?.requireProductionAuthority === true &&
        (!runnerIsProd || att.trustStatus !== 'PRODUCTION_TRUSTED')
      ) {
        auditLogs.push('[ORACLE BLOCKED] TEST_ONLY external runner attestation cannot authorize production or LEVEL_4 certification.');
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope: 'IN_PROCESS_SIMULATED',
          blocker: 'TEST_ONLY_CANNOT_AUTHORIZE_PRODUCTION',
          auditLogs
        };
      }

      attestationIsProductionAuthoritative =
        runnerIsProd && att.isProductionAuthoritative === true && att.trustStatus === 'PRODUCTION_TRUSTED';

      if (stateStore) {
        const consumeRes = stateStore.consumeAttestationAtomically({
          attestationId: att.attestationId,
          sessionKey,
          runnerId: att.runnerId,
          producerId: att.producerId,
          executedPackageHash: att.executedPackageHash,
          canonicalPayloadDigestSha256: att.canonicalPayloadDigestSha256,
          executedAtMs,
          expiresAtMs,
          callerScope: attestationIsProductionAuthoritative ? 'PRODUCTION' : 'TEST_ONLY',
          authorityEnvironment: stateStore.environment,
          runnerIsProductionAuthoritative: attestationIsProductionAuthoritative
        });
        if (!consumeRes.ok || !consumeRes.consumed) {
          auditLogs.push(
            `[ORACLE REJECT] Durable attestation consumption failed closed: ${consumeRes.errorCode ?? 'REPLAY_STATE_PERSISTENCE_FAILED'} (${consumeRes.reason ?? ''})`
          );
          const isUnavail = consumeRes.errorCode === 'DURABLE_REPLAY_STORE_UNAVAILABLE';
          return {
            isCertified: false,
            certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
            computationalMatchVerified: false,
            evidenceSignaturesVerified: false,
            trustStatus: isUnavail ? 'UNAVAILABLE' : 'REJECTED',
            isProductionAuthoritative: false,
            executionScope: 'IN_PROCESS_SIMULATED',
            replayProtectionDurability: isUnavail ? 'UNAVAILABLE' : 'DURABLE_PERSISTED',
            blocker: consumeRes.errorCode ?? 'REPLAY_STATE_PERSISTENCE_FAILED',
            auditLogs
          };
        }
        replayProtectionDurability = 'DURABLE_PERSISTED';
      } else {
        if (options?.requireDurableReplayProtection === true || attestationIsProductionAuthoritative) {
          auditLogs.push('[ORACLE BLOCKED] Durable replay/revocation state store is UNAVAILABLE; refusing to fall back to process-local memory.');
          return {
            isCertified: false,
            certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
            computationalMatchVerified: false,
            evidenceSignaturesVerified: false,
            trustStatus: 'UNAVAILABLE',
            isProductionAuthoritative: false,
            executionScope: 'IN_PROCESS_SIMULATED',
            replayProtectionDurability: 'UNAVAILABLE',
            blocker: 'DURABLE_REPLAY_STORE_UNAVAILABLE',
            auditLogs
          };
        }
        this.consumedExternalAttestationIds.add(att.attestationId);
        this.consumedExternalSessionKeys.add(sessionKey);
        replayProtectionDurability = 'IN_MEMORY_PROCESS_LOCAL_NON_DURABLE';
        auditLogs.push(
          '[ORACLE NON-DURABLE] Replay and revocation state are process-local in-memory only (TEST_ONLY) and do NOT survive restart or multi-process concurrency.'
        );
      }

      auditLogs.push(
        `[ORACLE PASS] External container attestation '${att.attestationId}' cryptographically verified [${
          attestationIsProductionAuthoritative ? 'PRODUCTION_TRUSTED' : 'TEST_ONLY'
        }, replay=${replayProtectionDurability}].`
      );
    }

    auditLogs.push(`[ORACLE AUDIT] Auditing Case ${originalPkg.manifest.caseId} (Package ${originalPkg.manifest.packageId})`);

    const pkgIntegrity = PackageBuilder.verifyPackageIntegrity(originalPkg);
    if (!pkgIntegrity.isValid) {
      auditLogs.push(`[ORACLE REJECT] Package Integrity Failure: ${pkgIntegrity.reason}`);
      return {
        isCertified: false,
        certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
        computationalMatchVerified: false,
        evidenceSignaturesVerified: false,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        executionScope,
        blocker: 'PACKAGE_INTEGRITY_FAILED',
        auditLogs
      };
    }
    auditLogs.push('[ORACLE PASS] Level 0: Full Sub-Hash & Package Integrity Verified');

    let evidenceSignaturesVerified = false;
    const verifier = options?.signatureVerifier;

    for (const item of originalPkg.evidence.evidenceItems) {
      const canonicalItem = buildCanonicalEvidenceItemPayload({
        caseId: originalPkg.manifest.caseId,
        inputManifestHash: originalPkg.evidence.inputManifestHash,
        item
      });
      if (!item.payloadDigestSha256 || item.payloadDigestSha256 !== canonicalItem.digestSha256) {
        auditLogs.push(`[ORACLE FAIL] Evidence item '${item.evidenceId}' payloadDigestSha256 mismatch.`);
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope,
          blocker: 'EVIDENCE_DIGEST_MISMATCH',
          auditLogs
        };
      }
      if (item.cryptographicSignature && item.cryptographicSignature.startsWith('0x')) {
        auditLogs.push(`[ORACLE REJECT] Legacy unkeyed 0x checksum disguised as signature on '${item.evidenceId}'.`);
        return {
          isCertified: false,
          certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
          computationalMatchVerified: false,
          evidenceSignaturesVerified: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope,
          blocker: 'CHECKSUM_AS_SIGNATURE_REJECTED',
          auditLogs
        };
      }
    }

    if (verifier) {
      if (verifier.backendStatus === 'UNAVAILABLE') {
        auditLogs.push('[ORACLE UNPROVEN] Cryptographic signature verifier backend is UNAVAILABLE.');
      } else {
        let allItemsSigned = originalPkg.evidence.evidenceItems.length > 0;
        for (const item of originalPkg.evidence.evidenceItems) {
          if (
            !item.cryptographicSignature ||
            !STRICT_BASE64_REGEX.test(item.cryptographicSignature) ||
            !item.signatureAlgorithm ||
            !item.publicKeyId ||
            !item.producerId ||
            !item.signedAt
          ) {
            auditLogs.push(`[ORACLE FAIL] Evidence item '${item.evidenceId}' is missing asymmetric signature metadata.`);
            allItemsSigned = false;
            break;
          }
          const canonicalItem = buildCanonicalEvidenceItemPayload({
            caseId: originalPkg.manifest.caseId,
            inputManifestHash: originalPkg.evidence.inputManifestHash,
            item
          });
          const sigRes = verifier.verifyCanonicalSignature({
            canonicalString: canonicalItem.canonicalString,
            payloadDigestSha256: canonicalItem.digestSha256,
            signatureBase64: item.cryptographicSignature,
            algorithm: item.signatureAlgorithm,
            publicKeyId: item.publicKeyId,
            producerId: item.producerId,
            signedAt: item.signedAt,
            evaluationTimeMs: options?.evaluationTimeMs
          });
          if (!sigRes.valid) {
            auditLogs.push(`[ORACLE FAIL] Asymmetric verification failed for '${item.evidenceId}': ${sigRes.reason}`);
            return {
              isCertified: false,
              certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
              computationalMatchVerified: false,
              evidenceSignaturesVerified: false,
              trustStatus: 'REJECTED',
              isProductionAuthoritative: false,
              executionScope,
              blocker: sigRes.errorCode ?? 'EVIDENCE_SIGNATURE_INVALID',
              auditLogs
            };
          }
        }
        evidenceSignaturesVerified = allItemsSigned;
        if (evidenceSignaturesVerified) {
          auditLogs.push(`[ORACLE PASS] Asymmetric evidence signatures verified (${verifier.environment}).`);
        }
      }
    } else {
      auditLogs.push('[ORACLE INFO] Evidence SHA-256 digests verified; cryptographic signatures UNPROVEN (no verifier).');
    }

    const compareReport = ReproductionCompareEngine.compare(originalPkg, independentRun, desiredMode);
    if (!compareReport.overallMatch) {
      auditLogs.push(`[ORACLE REJECT] Divergence detected in stage ${compareReport.divergence.divergenceStage ?? 'UNKNOWN'}`);
      if (compareReport.divergence.nodeOrElementId !== undefined) {
        auditLogs.push(
          `[DIVERGENCE DETAILS] Node ${compareReport.divergence.nodeOrElementId} (${compareReport.divergence.variableName}): Exp=${compareReport.divergence.expectedValue}, Act=${compareReport.divergence.actualValue}`
        );
      }
      return {
        isCertified: false,
        certificationLevel: 'LEVEL_0_PACKAGE_INTEGRITY',
        computationalMatchVerified: false,
        evidenceSignaturesVerified,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        executionScope,
        blocker: 'REPRODUCTION_DIVERGENCE_DETECTED',
        auditLogs
      };
    }

    const computationalLevel: CertificationLevel =
      desiredMode === 'ENGINEERING'
        ? 'LEVEL_3_ENGINEERING_REPRODUCIBILITY'
        : 'LEVEL_2_NUMERICAL_REPRODUCIBILITY';
    auditLogs.push(`[ORACLE PASS] Computational 10-stage ${desiredMode} comparison matched.`);

    if (options?.trustAuthority !== undefined) {
      const authCheck = validateCanonicalAuthorityPort(options.trustAuthority);
      if (!authCheck.valid) {
        auditLogs.push(`[ORACLE REJECT] ${authCheck.reason ?? 'Spoofed or non-canonical trustAuthority.'}`);
        return {
          isCertified: false,
          certificationLevel: computationalLevel,
          computationalMatchVerified: true,
          evidenceSignaturesVerified,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          executionScope,
          blocker: 'NON_CANONICAL_TRUST_AUTHORITY',
          auditLogs
        };
      }
    }

    const signer = options?.certificateSigner;
    const authValidation = options?.trustAuthority ? validateCanonicalAuthorityPort(options.trustAuthority) : undefined;
    const monotonicIsProd = Boolean(
      monoValidation?.valid &&
        monoValidation.environment === 'PRODUCTION' &&
        monoValidation.backendStatus === 'PROVISIONED' &&
        monoValidation.isProductionAuthoritative === true
    );
    const isProdAuthoritative = Boolean(
      authValidation?.valid &&
        authValidation.environment === 'PRODUCTION' &&
        authValidation.backendStatus === 'PROVISIONED' &&
        authValidation.isProductionAuthoritative &&
        verifier?.environment === 'PRODUCTION' &&
        verifier.isProductionAuthoritative &&
        signer?.environment === 'PRODUCTION' &&
        signer.isProductionAuthoritative &&
        executionScope === 'EXTERNAL_CLEAN_CONTAINER' &&
        attestationIsProductionAuthoritative &&
        monotonicIsProd &&
        evidenceSignaturesVerified
    );

    if (options?.requireProductionAuthority === true && !isProdAuthoritative) {
      const isTestOnlyAttempt =
        authValidation?.environment === 'TEST_ONLY' ||
        verifier?.environment === 'TEST_ONLY' ||
        signer?.environment === 'TEST_ONLY' ||
        monoValidation?.environment === 'TEST_ONLY';
      const blocker = isTestOnlyAttempt
        ? 'TEST_ONLY_CANNOT_AUTHORIZE_PRODUCTION'
        : 'PRODUCTION_PKI_AND_EXTERNAL_CLEAN_RUNNER_UNAVAILABLE';
      auditLogs.push(`[ORACLE BLOCKED] Production authority required: ${blocker}`);
      return {
        isCertified: false,
        certificationLevel: computationalLevel,
        computationalMatchVerified: true,
        evidenceSignaturesVerified,
        trustStatus: isTestOnlyAttempt ? 'REJECTED' : 'UNAVAILABLE',
        isProductionAuthoritative: false,
        executionScope,
        externalMonotonicAuthorityStatus,
        blocker,
        auditLogs
      };
    }

    if (!verifier || !signer || !authValidation?.valid || authValidation.backendStatus === 'UNAVAILABLE' || !evidenceSignaturesVerified) {
      auditLogs.push('[ORACLE UNPROVEN] Computational match succeeded locally, but PKI/signer/signatures unavailable for formal certificate issuance.');
      return {
        isCertified: false,
        certificationLevel: computationalLevel,
        computationalMatchVerified: true,
        evidenceSignaturesVerified,
        trustStatus: 'UNAVAILABLE',
        isProductionAuthoritative: false,
        executionScope,
        externalMonotonicAuthorityStatus,
        blocker: 'PRODUCTION_PKI_AND_EXTERNAL_CLEAN_RUNNER_UNAVAILABLE',
        auditLogs
      };
    }

    const issuedLevel: CertificationLevel = isProdAuthoritative
      ? desiredMode === 'STRICT'
        ? 'LEVEL_4_INDEPENDENT_CERTIFICATION'
        : computationalLevel
      : computationalLevel;
    const issuedTrustStatus: ReproductionTrustScope = isProdAuthoritative ? 'PRODUCTION_TRUSTED' : 'TEST_ONLY';

    const certTimestamp = originalPkg.manifest.creationTimestamp;
    const certId = `CERT-SECP183-${hashCanonicalRepro({
      pkg: originalPkg.hashes.packageHash,
      res: independentRun.reproducedResult.resultHash,
      lvl: issuedLevel,
      trust: issuedTrustStatus,
      alg: signer.algorithm,
      keyId: signer.publicKeyId
    }).substring(0, 12)}`;

    const merkleProofRoot = `SHA256-MRK-${hashCanonicalRepro({
      p: originalPkg.hashes.packageHash,
      c: certId,
      l: issuedLevel,
      scope: executionScope
    })}`;

    const canonicalCert = buildCanonicalCertificatePayload({
      certificateId: certId,
      caseId: originalPkg.manifest.caseId,
      packageHash: originalPkg.hashes.packageHash,
      originalResultHash: originalPkg.result.resultHash,
      reproducedResultHash: independentRun.reproducedResult.resultHash,
      comparisonMode: desiredMode,
      certificationLevel: issuedLevel,
      runtime: independentRun.reproducedRuntime.runtimeVersion,
      oracleVersion: 'IndependentReproductionOracle-v3.183',
      certificationTimestamp: certTimestamp,
      merkleProofRoot,
      trustStatus: issuedTrustStatus,
      isProductionAuthoritative: isProdAuthoritative,
      executionScope,
      algorithm: signer.algorithm,
      publicKeyId: signer.publicKeyId,
      producerId: signer.producerId
    });

    const signed = signer.signCanonicalPayload(canonicalCert.canonicalString);

    const certificate: ReproducibilityCertificate = {
      certificateId: certId,
      caseId: originalPkg.manifest.caseId,
      packageHash: originalPkg.hashes.packageHash,
      originalResultHash: originalPkg.result.resultHash,
      reproducedResultHash: independentRun.reproducedResult.resultHash,
      comparisonMode: desiredMode,
      certificationLevel: issuedLevel,
      runtime: independentRun.reproducedRuntime.runtimeVersion,
      oracleVersion: 'IndependentReproductionOracle-v3.183',
      certificationTimestamp: certTimestamp,
      certificationStatus: 'CERTIFIED',
      merkleProofRoot,
      signature: signed.signatureBase64,
      trustStatus: issuedTrustStatus,
      isProductionAuthoritative: isProdAuthoritative,
      executionScope,
      signatureAlgorithm: signed.algorithm,
      publicKeyId: signed.publicKeyId,
      producerId: signed.producerId,
      canonicalPayloadDigestSha256: canonicalCert.payloadDigestSha256
    };

    auditLogs.push(`[ORACLE CERTIFIED:${issuedTrustStatus}] ${issuedLevel} signed with ${signed.algorithm} (${signed.publicKeyId}).`);

    return {
      certificate,
      isCertified: true,
      certificationLevel: issuedLevel,
      computationalMatchVerified: true,
      evidenceSignaturesVerified: true,
      trustStatus: issuedTrustStatus,
      isProductionAuthoritative: isProdAuthoritative,
      executionScope,
      replayProtectionDurability,
      externalMonotonicAuthorityStatus,
      auditLogs
    };
  }

  public static verifyCertificate(
    certificate: ReproducibilityCertificate,
    options?: {
      signatureVerifier?: ReproductionCryptoVerifierPort;
      trustAuthority?: EvidenceTrustAuthorityPort | unknown;
      attestationStateStore?: ExternalAttestationStateStorePort;
      requireProductionAuthority?: boolean;
      evaluationTimeMs?: number;
    }
  ): CertificateVerificationResult {
    if (!certificate || typeof certificate !== 'object') {
      return {
        valid: false,
        revoked: false,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        reason: 'Certificate is null or malformed.',
        errorCode: 'MALFORMED_CERTIFICATE'
      };
    }

    const revStatus = this.isCertificateRevoked(certificate.certificateId, options?.attestationStateStore);
    if (revStatus.errorCode) {
      return {
        valid: false,
        revoked: false,
        trustStatus: revStatus.errorCode === 'DURABLE_REPLAY_STORE_UNAVAILABLE' ? 'UNAVAILABLE' : 'REJECTED',
        isProductionAuthoritative: false,
        reason: revStatus.reason ?? 'Durable certificate revocation check failed closed.',
        errorCode: revStatus.errorCode
      };
    }
    if (revStatus.isRevoked || certificate.certificationStatus === 'REVOKED') {
      return {
        valid: false,
        revoked: true,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        reason: `Certificate '${certificate.certificateId}' is REVOKED (${revStatus.reason ?? certificate.revocationReason ?? 'revoked'}).`,
        errorCode: 'CERTIFICATE_REVOKED'
      };
    }

    if (!certificate.signature || certificate.signature.startsWith('0xSIG_ORACLE_') || certificate.signature.startsWith('0x')) {
      return {
        valid: false,
        revoked: false,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        reason: 'Unkeyed checksum or missing signature on certificate rejected.',
        errorCode: 'CHECKSUM_OR_MISSING_SIGNATURE'
      };
    }

    if (
      !STRICT_BASE64_REGEX.test(certificate.signature) ||
      !certificate.signatureAlgorithm ||
      !certificate.publicKeyId ||
      !certificate.producerId ||
      !certificate.trustStatus ||
      !certificate.executionScope
    ) {
      return {
        valid: false,
        revoked: false,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        reason: 'Certificate is missing required asymmetric signature or trust scope metadata.',
        errorCode: 'MALFORMED_CERTIFICATE_ENVELOPE'
      };
    }

    if (options?.trustAuthority !== undefined) {
      const authCheck = validateCanonicalAuthorityPort(options.trustAuthority);
      if (!authCheck.valid) {
        return {
          valid: false,
          revoked: false,
          trustStatus: 'REJECTED',
          isProductionAuthoritative: false,
          reason: authCheck.reason ?? 'Spoofed or non-canonical trustAuthority.',
          errorCode: 'NON_CANONICAL_TRUST_AUTHORITY'
        };
      }
    }

    const verifier = options?.signatureVerifier;
    if (!verifier) {
      return {
        valid: false,
        revoked: false,
        trustStatus: 'UNAVAILABLE',
        isProductionAuthoritative: false,
        reason: 'No cryptographic verifier available to verify certificate signature.',
        errorCode: 'NO_SIGNATURE_VERIFIER'
      };
    }

    const authCheck = options?.trustAuthority ? validateCanonicalAuthorityPort(options.trustAuthority) : undefined;
    const verifierAllowsProd =
      verifier.environment === 'PRODUCTION' &&
      verifier.isProductionAuthoritative &&
      Boolean(authCheck?.valid && authCheck.isProductionAuthoritative);

    if (options?.requireProductionAuthority && !verifierAllowsProd) {
      return {
        valid: false,
        revoked: false,
        trustStatus: verifier.environment === 'TEST_ONLY' ? 'REJECTED' : 'UNAVAILABLE',
        isProductionAuthoritative: false,
        reason: 'TEST_ONLY or unprovisioned authority cannot validate production certificate.',
        errorCode: verifier.environment === 'TEST_ONLY' ? 'TEST_ONLY_CANNOT_AUTHORIZE_PRODUCTION' : 'TRUST_AUTHORITY_UNAVAILABLE'
      };
    }

    if (
      (certificate.isProductionAuthoritative ||
        certificate.trustStatus === 'PRODUCTION_TRUSTED' ||
        certificate.certificationLevel === 'LEVEL_4_INDEPENDENT_CERTIFICATION') &&
      (!verifierAllowsProd ||
        certificate.trustStatus !== 'PRODUCTION_TRUSTED' ||
        certificate.isProductionAuthoritative !== true ||
        (certificate.certificationLevel === 'LEVEL_4_INDEPENDENT_CERTIFICATION' &&
          certificate.executionScope !== 'EXTERNAL_CLEAN_CONTAINER'))
    ) {
      return {
        valid: false,
        revoked: false,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        reason: 'Contradictory certificate metadata claims production or Level-4 trust without provisioned production authority.',
        errorCode: 'CONTRADICTORY_AUTHORITY_CLAIM'
      };
    }

    const canonical = buildCanonicalCertificatePayload({
      certificateId: certificate.certificateId,
      caseId: certificate.caseId,
      packageHash: certificate.packageHash,
      originalResultHash: certificate.originalResultHash,
      reproducedResultHash: certificate.reproducedResultHash,
      comparisonMode: certificate.comparisonMode,
      certificationLevel: certificate.certificationLevel,
      runtime: certificate.runtime,
      oracleVersion: certificate.oracleVersion,
      certificationTimestamp: certificate.certificationTimestamp,
      merkleProofRoot: certificate.merkleProofRoot,
      trustStatus: certificate.trustStatus,
      isProductionAuthoritative: certificate.isProductionAuthoritative === true,
      executionScope: certificate.executionScope,
      algorithm: certificate.signatureAlgorithm,
      publicKeyId: certificate.publicKeyId,
      producerId: certificate.producerId
    });

    if (
      certificate.canonicalPayloadDigestSha256 &&
      certificate.canonicalPayloadDigestSha256 !== canonical.payloadDigestSha256
    ) {
      return {
        valid: false,
        revoked: false,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        reason: 'Certificate canonical payload digest mismatch.',
        errorCode: 'PAYLOAD_DIGEST_MISMATCH'
      };
    }

    const sigRes = verifier.verifyCanonicalSignature({
      canonicalString: canonical.canonicalString,
      payloadDigestSha256: canonical.payloadDigestSha256,
      signatureBase64: certificate.signature,
      algorithm: certificate.signatureAlgorithm,
      publicKeyId: certificate.publicKeyId,
      producerId: certificate.producerId,
      signedAt: certificate.certificationTimestamp,
      evaluationTimeMs: options?.evaluationTimeMs
    });

    if (!sigRes.valid) {
      return {
        valid: false,
        revoked: false,
        trustStatus: 'REJECTED',
        isProductionAuthoritative: false,
        reason: sigRes.reason,
        errorCode: sigRes.errorCode ?? 'SIGNATURE_INVALID'
      };
    }

    return {
      valid: true,
      revoked: false,
      trustStatus: verifierAllowsProd ? 'PRODUCTION_TRUSTED' : 'TEST_ONLY',
      isProductionAuthoritative: verifierAllowsProd,
      reason: `Certificate verified via ${certificate.signatureAlgorithm} [${certificate.trustStatus}]`
    };
  }

  public static revokeCertificate(
    certId: string,
    reason: RevocationReason,
    options?: {
      attestationStateStore?: ExternalAttestationStateStorePort;
      callerScope?: 'PRODUCTION' | 'TEST_ONLY';
    }
  ): {
    success: boolean;
    certId: string;
    status: CertificationStatus;
    timestamp: string;
    errorCode?: string;
    reason?: string;
  } {
    const timestamp = new Date().toISOString();
    if (options?.attestationStateStore) {
      const store = options.attestationStateStore;
      const res = store.revokeCertificateDurably({
        certId,
        reason,
        callerScope: options.callerScope ?? store.environment,
        authorityEnvironment: store.environment
      });
      if (!res.ok) {
        return {
          success: false,
          certId,
          status: 'FAILED',
          timestamp,
          errorCode: res.errorCode ?? 'REPLAY_STATE_PERSISTENCE_FAILED',
          reason: res.reason
        };
      }
      return {
        success: true,
        certId,
        status: 'REVOKED',
        timestamp
      };
    }

    this.revocationRegistry.set(certId, { reason, timestamp });

    return {
      success: true,
      certId,
      status: 'REVOKED',
      timestamp
    };
  }

  public static isCertificateRevoked(
    certId: string,
    attestationStateStore?: ExternalAttestationStateStorePort
  ): { isRevoked: boolean; reason?: RevocationReason | string; errorCode?: string } {
    if (attestationStateStore) {
      const res = attestationStateStore.isCertificateRevoked(certId);
      if (!res.ok) {
        return {
          isRevoked: false,
          reason: res.reason,
          errorCode: res.errorCode ?? 'REPLAY_STATE_CORRUPTED'
        };
      }
      return res.revoked ? { isRevoked: true, reason: res.reason } : { isRevoked: false };
    }

    const record = this.revocationRegistry.get(certId);
    if (record) {
      return { isRevoked: true, reason: record.reason };
    }
    return { isRevoked: false };
  }

  public static revokeExternalRunner(
    runnerId: string,
    reason: string,
    options?: {
      attestationStateStore?: ExternalAttestationStateStorePort;
      callerScope?: 'PRODUCTION' | 'TEST_ONLY';
    }
  ): {
    success: boolean;
    runnerId: string;
    status: 'REVOKED' | 'REJECTED' | 'UNAVAILABLE';
    timestamp: string;
    errorCode?: string;
    reason?: string;
  } {
    const timestamp = new Date().toISOString();
    if (options?.attestationStateStore) {
      const store = options.attestationStateStore;
      const res = store.revokeRunnerDurably({
        runnerId,
        reason,
        callerScope: options.callerScope ?? store.environment,
        authorityEnvironment: store.environment
      });
      return {
        success: res.ok,
        runnerId,
        status: res.ok ? 'REVOKED' : res.status,
        timestamp,
        errorCode: res.errorCode,
        reason: res.reason
      };
    }

    this.externalRunnerRevocationRegistry.set(runnerId, { reason, timestamp });
    return {
      success: true,
      runnerId,
      status: 'REVOKED',
      timestamp
    };
  }

  public static isExternalRunnerRevoked(
    runnerId: string,
    attestationStateStore?: ExternalAttestationStateStorePort
  ): { isRevoked: boolean; reason?: string; errorCode?: string } {
    if (attestationStateStore) {
      const res = attestationStateStore.isRunnerRevoked(runnerId);
      if (!res.ok) {
        return {
          isRevoked: false,
          reason: res.reason,
          errorCode: res.errorCode ?? 'REPLAY_STATE_CORRUPTED'
        };
      }
      return res.revoked ? { isRevoked: true, reason: res.reason } : { isRevoked: false };
    }

    const record = this.externalRunnerRevocationRegistry.get(runnerId);
    if (record) {
      return { isRevoked: true, reason: record.reason };
    }
    return { isRevoked: false };
  }
}
