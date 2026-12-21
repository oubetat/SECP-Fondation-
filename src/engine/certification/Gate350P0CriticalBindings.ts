/**
 * SECP Industrial OS v2 — Gate 350 P0 Critical Real Verifier Bindings (Node-only)
 *
 * Mission: SECP-GATE350-CRITICAL-EXECUTOR-IMPLEMENTATION-AND-QUALIFICATION-001
 *
 * IMPORTANT ARCHITECTURAL BOUNDARIES:
 * - Kept strictly separate from browser-bundled `HardAcceptanceGate350.ts` because
 *   several bound real verifiers and SHA-256 execution digesting depend on Node.js
 *   built-in modules (`node:crypto`, `node:fs`, `perf_hooks`).
 * - Leaves `Gate350RealNodeBindings.ts` (4 existing bindings) and
 *   `GATE350_NODE_VERIFIER_CATALOG` completely untouched so existing contract
 *   assertions in `Gate350ExecutorBinding.test.ts` remain 100% intact.
 * - Explicitly DOES NOT bind to pseudo-verifiers (`HardAcceptanceGate347`,
 *   `HardAcceptanceGate348`, `HardAcceptanceGate349`, `SECP084ProductionIntegrationTests`).
 * - Preserves the single canonical trust architecture:
 *   `CanonicalAuthorityBrand` + `CanonicalTrustConsumptionContract`.
 * - NEVER fabricates PASS, CERTIFIED, PROVISIONED, signatures, or synthetic digests.
 * - Because `UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY` reports `backendStatus: 'UNAVAILABLE'`,
 *   every binding has `isProductionAuthoritative: false`. Successful local real verifier
 *   execution returns `UNPROVEN` (with real SHA-256 execution digest captured in diagnostics
 *   and `P0ExecutorRunRecord`), whereas real failures return `FAIL`, and invalid/spoofed
 *   inputs or contradictory authority metadata return `INVALID`.
 */

import { createHash } from 'node:crypto';
import {
  HardAcceptanceGate350,
  type CheckExecutionStatus,
  type Gate350CheckBinding,
  type Gate350ExecutionContext,
  type Gate350ExecutionReport,
  type Gate350VerifierOutput
} from './HardAcceptanceGate350';
import { REJECTED_PSEUDO_VERIFIERS } from './Gate350RealNodeBindings';
import { validateCanonicalAuthorityPort } from '../trust/CanonicalAuthorityBrand';
import { evaluateCanonicalTrustConsumption } from '../trust/CanonicalTrustConsumptionContract';
import { BaselineTruthGate } from '../validation/baseline/BaselineTruthGate';
import type { BaselineTruthReportData } from '../validation/baseline/BaselineTruthTypes';
import { DeterminismGate } from '../validation/DeterminismGate';
import type { DeterminismContract, DeterminismEvaluation } from '../core/DeterminismContract';
import { HardAcceptanceGate183 } from '../reproducibility/HardAcceptanceGate183';
import { DisasterRecoveryProofEngine } from '../validation/DisasterRecoveryProofEngine';
import { HardAcceptanceGate070 } from '../cfd3d/solvers/verification/HardAcceptanceGate070';
import {
  FEAValidationEngine,
  type FEAValidationOptions
} from '../structural-physics/FEAValidationEngine';
import type {
  BoundaryCondition,
  FEAMesh,
  LoadDefinition,
  StructuralAnalysisResults
} from '../structural-physics/StructuralPhysicsTypes';
import { CADKernelQualificationEngine } from '../validation/cad-forensics/CADKernelQualificationEngine';
import {
  CompetitiveCapabilityMatrixEngine,
  CompetitiveCapabilityMatrixGate,
  type MatrixSnapshot
} from './truth/CompetitiveCapabilityMatrix';

export type Gate350FeasibilityStatus =
  | 'EXISTING_LOCAL_BINDING'
  | 'P0_REAL_VERIFIER_BOUND_LOCAL'
  | 'FEASIBLE_EXISTING_ENGINE_NOT_YET_BOUND'
  | 'PARTIAL_LOCAL_CAPABILITY_NEEDS_EXTERNAL_INFRA'
  | 'MISSING_REQUIRED_CAPABILITY_OR_INFRA';

export interface Gate350P0CatalogEntry {
  readonly checkId: string;
  readonly category: 'BASELINE' | 'KERNEL' | 'PHYSICS' | 'MANUFACTURING' | 'HARDWARE' | 'SECURITY' | 'RECOVERY' | 'WORKFLOW' | 'CERTIFICATION';
  readonly severity: 'CRITICAL' | 'HIGH';
  readonly verifierId: string;
  readonly verifierVersion: string;
  readonly authoritySource: string;
  readonly executionMode: 'REAL_LOCAL_ENGINE' | 'REAL_LOCAL_VALIDATOR_REQUIRES_INPUT';
  readonly externalInfraRequired: readonly string[];
  readonly canEmitProductionPass: false;
  readonly notes: string;
}

export interface Gate350FullInventoryEntry {
  readonly checkId: string;
  readonly name: string;
  readonly category: string;
  readonly severity: 'CRITICAL' | 'HIGH';
  readonly bindingStatus: 'EXISTING_NODE_VERIFIER_UNPROVISIONED' | 'P0_BOUND_LOCAL_UNPROVISIONED' | 'UNBOUND';
  readonly feasibility: Gate350FeasibilityStatus;
  readonly verifierId: string;
  readonly authoritySource: string;
  readonly externalInfraRequired: readonly string[];
  readonly priority: 'P0' | 'P1' | 'P2' | 'EXTERNAL_INFRA_BLOCKED';
  readonly notes: string;
}

export interface P0ExecutorRunRecord {
  readonly checkId: string;
  readonly verifierId: string;
  readonly verifierVersion: string;
  readonly authoritySource: string;
  readonly localExecutionOutcome: 'LOCAL_PASS' | 'LOCAL_FAIL' | 'LOCAL_UNPROVEN' | 'LOCAL_INVALID' | 'INPUT_MISSING' | 'EXCEPTION';
  readonly gate350Status: CheckExecutionStatus;
  readonly executionPayloadSha256: string;
  readonly durationMs: number;
  readonly productionBlocker: string;
  readonly summary: string;
}

export interface Gate350P0BindingOptions {
  readonly baselineReportData?: BaselineTruthReportData | null;
  readonly baselineReportPath?: string;
  readonly determinismEvaluations?: DeterminismEvaluation[] | null;
  readonly determinismContracts?: DeterminismContract[];
  readonly feaInput?: {
    readonly results?: StructuralAnalysisResults | null;
    readonly mesh?: FEAMesh | null;
    readonly boundaryConditions?: BoundaryCondition[] | null;
    readonly loads?: LoadDefinition[] | null;
    readonly options?: FEAValidationOptions;
  } | null;
  readonly claimsSnapshot?: MatrixSnapshot | null;
  readonly onRecord?: (record: P0ExecutorRunRecord) => void;
}

export interface Gate350P0BatchResult {
  readonly executedAt: string;
  readonly executionReport: Gate350ExecutionReport;
  readonly p0Records: readonly P0ExecutorRunRecord[];
  readonly rejectedPseudoVerifiers: typeof REJECTED_PSEUDO_VERIFIERS;
}

export const P0_GATE350_EXECUTOR_CATALOG: readonly Gate350P0CatalogEntry[] = Object.freeze([
  {
    checkId: 'PATCH350_BaselineIntegrity',
    category: 'BASELINE',
    severity: 'CRITICAL',
    verifierId: 'BaselineTruthGate',
    verifierVersion: '1.0.0',
    authoritySource: 'src/engine/validation/baseline/BaselineTruthGate.ts',
    executionMode: 'REAL_LOCAL_VALIDATOR_REQUIRES_INPUT',
    externalInfraRequired: [
      'Signed VCS/immutable baseline report (reports/secp-baseline-truth.json)',
      'External PKI/KMS/HSM TrustedProducerAuthority'
    ],
    canEmitProductionPass: false,
    notes: 'Validates JSON schema, enum taxonomy, metric authenticity, evidence traceability, and no-global-PASS prohibition; fails closed on missing/malformed report.'
  },
  {
    checkId: 'PATCH350_DeterministicReproduction',
    category: 'RECOVERY',
    severity: 'CRITICAL',
    verifierId: 'DeterminismGate',
    verifierVersion: '1.0.0',
    authoritySource: 'src/engine/validation/DeterminismGate.ts',
    executionMode: 'REAL_LOCAL_VALIDATOR_REQUIRES_INPUT',
    externalInfraRequired: [
      'Multi-run signed DeterminismEvaluation records',
      'External PKI/KMS/HSM TrustedProducerAuthority'
    ],
    canEmitProductionPass: false,
    notes: 'Evaluates DeterminismEvaluation[] strictly against DeterminismContract[]; rejects empty/missing evidence as UNPROVEN and contract violations as FAIL.'
  },
  {
    checkId: 'PATCH350_IndependentReproduction',
    category: 'RECOVERY',
    severity: 'CRITICAL',
    verifierId: 'HardAcceptanceGate183',
    verifierVersion: '1.0.0',
    authoritySource: 'src/engine/reproducibility/HardAcceptanceGate183.ts',
    executionMode: 'REAL_LOCAL_ENGINE',
    externalInfraRequired: [
      'Clean isolated third-party container runner',
      'External PKI/KMS/HSM signing key for reproduction oracle'
    ],
    canEmitProductionPass: false,
    notes: 'Executes live 30-criterion package build/seal/tamper/CPU/WASM/drift/compare/oracle/revocation battery in-process. Local oracle uses deterministic hashes, not production PKI.'
  },
  {
    checkId: 'PATCH350_DisasterRecovery',
    category: 'RECOVERY',
    severity: 'CRITICAL',
    verifierId: 'DisasterRecoveryProofEngine',
    verifierVersion: '1.0.0',
    authoritySource: 'src/engine/validation/DisasterRecoveryProofEngine.ts',
    executionMode: 'REAL_LOCAL_ENGINE',
    externalInfraRequired: [
      'Real multi-region failover cluster / backup vault',
      'External PKI/KMS/HSM TrustedProducerAuthority'
    ],
    canEmitProductionPass: false,
    notes: 'Executes live 9-layer destroy-restore verification inside SIMULATED_CATASTROPHIC_DISASTER_ENVIRONMENT. Verifies DR logic/regression, NOT real HA failover.'
  },
  {
    checkId: 'PATCH350_CFDQualification',
    category: 'PHYSICS',
    severity: 'CRITICAL',
    verifierId: 'HardAcceptanceGate070',
    verifierVersion: '1.0.0',
    authoritySource: 'src/engine/cfd3d/solvers/verification/HardAcceptanceGate070.ts',
    executionMode: 'REAL_LOCAL_ENGINE',
    externalInfraRequired: [
      'External AIAA/ERCOFTAC blind CFD validation datasets',
      'External PKI/KMS/HSM TrustedProducerAuthority'
    ],
    canEmitProductionPass: false,
    notes: 'Executes real 24-criterion CFD verification (conservation, MMS, spatial/temporal order, mesh independence, formula audit, independent verifier).'
  },
  {
    checkId: 'PATCH350_FEAQualification',
    category: 'PHYSICS',
    severity: 'CRITICAL',
    verifierId: 'FEAValidationEngine',
    verifierVersion: '1.0.0',
    authoritySource: 'src/engine/structural-physics/FEAValidationEngine.ts',
    executionMode: 'REAL_LOCAL_VALIDATOR_REQUIRES_INPUT',
    externalInfraRequired: [
      'NAFEMS/external nonlinear structural benchmark datasets',
      'External PKI/KMS/HSM TrustedProducerAuthority'
    ],
    canEmitProductionPass: false,
    notes: 'Strictly validates finiteness (rejects NaN/Infinity/negative), convergence, residual norm tolerance, BC satisfaction, and equilibrium sanity.'
  },
  {
    checkId: 'PATCH350_KernelQualification',
    category: 'KERNEL',
    severity: 'CRITICAL',
    verifierId: 'CADKernelQualificationEngine',
    verifierVersion: '2.0.0-PATCH-033',
    authoritySource: 'src/engine/validation/cad-forensics/CADKernelQualificationEngine.ts',
    executionMode: 'REAL_LOCAL_ENGINE',
    externalInfraRequired: [
      'External reference CAD kernel cross-validation corpus',
      'External PKI/KMS/HSM TrustedProducerAuthority'
    ],
    canEmitProductionPass: false,
    notes: 'Runs 9 real forensic batteries (Geometry, Topology, Modeling, Assembly, Boolean, GCS, BRep, Tolerance, Interop) via CADForensicRunner.'
  },
  {
    checkId: 'PATCH350_ClaimsRegistry',
    category: 'CERTIFICATION',
    severity: 'HIGH',
    verifierId: 'CompetitiveCapabilityMatrixGate',
    verifierVersion: 'CMP-188-v1.0',
    authoritySource: 'src/engine/certification/truth/CompetitiveCapabilityMatrix.ts',
    executionMode: 'REAL_LOCAL_ENGINE',
    externalInfraRequired: [
      'External PKI/KMS/HSM TrustedProducerAuthority',
      'Independent audit sign-off on competitive records'
    ],
    canEmitProductionPass: false,
    notes: 'Executes Rules 1-8 and Rule 11 (canonical authority WeakMap check, snapshot hash reproducibility, simulated HPC non-promotion guard).'
  }
]);

export const P0_AUTHORIZED_VERIFIER_IDS: ReadonlySet<string> = new Set(
  P0_GATE350_EXECUTOR_CATALOG.map(entry => entry.verifierId)
);

function stableSha256(payload: unknown): string {
  const seen = new WeakSet<object>();
  const json = JSON.stringify(payload, (_key, value) => {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      return `NON_FINITE:${String(value)}`;
    }
    if (value && typeof value === 'object') {
      if (seen.has(value)) return '[CIRCULAR]';
      seen.add(value);
      if (!Array.isArray(value)) {
        const sorted: Record<string, unknown> = {};
        for (const k of Object.keys(value).sort()) {
          sorted[k] = (value as Record<string, unknown>)[k];
        }
        return sorted;
      }
    }
    return value;
  });
  return createHash('sha256').update(json ?? 'undefined').digest('hex');
}

function buildOutput(
  entry: Gate350P0CatalogEntry,
  context: Gate350ExecutionContext,
  status: CheckExecutionStatus,
  details: string,
  evidenceDigest: string,
  passedFlag?: boolean,
  errors?: string[]
): Gate350VerifierOutput {
  return {
    checkId: entry.checkId,
    verifierId: entry.verifierId,
    verifierVersion: entry.verifierVersion,
    canonicalRevision: context.canonicalRevision,
    artifactHash: context.artifactHash,
    status,
    executedAtMs: Date.now(),
    evidenceDigest,
    provenance: `node-p0-executor:${entry.verifierId}@${entry.verifierVersion}`,
    details,
    ...(typeof passedFlag === 'boolean' ? { passed: passedFlag } : {}),
    ...(errors && errors.length > 0 ? { errors } : {})
  };
}

/**
 * Validates runtime execution context against the single canonical trust contract
 * before invoking any real verifier. Returns an error message when spoofed or
 * contradictory metadata is detected.
 */
function validateContextTrustContract(context: Gate350ExecutionContext): {
  valid: boolean;
  reason?: string;
  effectiveAuthorityStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY';
} {
  if (!context || typeof context !== 'object') {
    return { valid: false, reason: 'Execution context is null or malformed.', effectiveAuthorityStatus: 'UNAVAILABLE' };
  }

  let effectiveAuthorityStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY' =
    context.trustBackendStatus === 'PROVISIONED' ||
    context.trustBackendStatus === 'TEST_ONLY' ||
    context.trustBackendStatus === 'UNAVAILABLE'
      ? context.trustBackendStatus
      : 'UNAVAILABLE';

  let portProdAuth = false;

  if (context.trustAuthority !== undefined && context.trustAuthority !== null) {
    const portValidation = validateCanonicalAuthorityPort(context.trustAuthority);
    if (!portValidation.valid) {
      return {
        valid: false,
        reason: `Spoofed or non-canonical trustAuthority rejected: ${portValidation.reason ?? 'UNKNOWN'}`,
        effectiveAuthorityStatus: 'UNAVAILABLE'
      };
    }
    effectiveAuthorityStatus = portValidation.backendStatus;
    portProdAuth = portValidation.isProductionAuthoritative;

    if (context.trustBackendStatus && context.trustBackendStatus !== portValidation.backendStatus) {
      return {
        valid: false,
        reason: `Contradictory trustBackendStatus='${context.trustBackendStatus}' vs canonical authority backendStatus='${portValidation.backendStatus}'.`,
        effectiveAuthorityStatus
      };
    }
  }

  if (context.isProductionAuthoritative === true && !portProdAuth) {
    return {
      valid: false,
      reason: 'Caller claimed isProductionAuthoritative=true without a verified externally anchored PROVISIONED canonical TrustedProducerAuthority.',
      effectiveAuthorityStatus
    };
  }

  const contractDecision = evaluateCanonicalTrustConsumption({
    trustAuthorityStatus: effectiveAuthorityStatus,
    isProductionAuthoritative: context.isProductionAuthoritative === true,
    requireProductionAuthority: true
  });

  if (contractDecision.certificationEligibility === 'INVALID_CONTRADICTION') {
    return {
      valid: false,
      reason: `CanonicalTrustConsumptionContract contradiction: ${contractDecision.contradictions.join('; ')}`,
      effectiveAuthorityStatus
    };
  }

  return { valid: true, effectiveAuthorityStatus };
}

function recordAndReturn(
  entry: Gate350P0CatalogEntry,
  context: Gate350ExecutionContext,
  options: Gate350P0BindingOptions | undefined,
  startedAt: number,
  localOutcome: P0ExecutorRunRecord['localExecutionOutcome'],
  status: CheckExecutionStatus,
  payloadForDigest: unknown,
  summary: string,
  productionBlocker: string,
  errors?: string[]
): Gate350VerifierOutput {
  const durationMs = Math.max(0, Date.now() - startedAt);
  const digest = stableSha256({
    checkId: entry.checkId,
    verifierId: entry.verifierId,
    verifierVersion: entry.verifierVersion,
    canonicalRevision: context.canonicalRevision,
    artifactHash: context.artifactHash,
    localOutcome,
    payload: payloadForDigest
  });

  options?.onRecord?.({
    checkId: entry.checkId,
    verifierId: entry.verifierId,
    verifierVersion: entry.verifierVersion,
    authoritySource: entry.authoritySource,
    localExecutionOutcome: localOutcome,
    gate350Status: status,
    executionPayloadSha256: digest,
    durationMs,
    productionBlocker,
    summary
  });

  const formattedDetails =
    `${status}: ${summary} [localOutcome=${localOutcome}; execSha256=${digest}; blocker=${productionBlocker}]`;

  return buildOutput(
    entry,
    context,
    status,
    formattedDetails,
    status === 'UNPROVEN' ? '' : digest,
    status === 'FAIL' ? false : undefined,
    errors
  );
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateBaselineInput(value: unknown): string | null {
  if (value === undefined) return null;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return 'Baseline report data must be a non-null object.';
  }
  const obj = value as Record<string, unknown>;
  if (!isNonEmptyString(obj.schemaVersion) || !isNonEmptyString(obj.generatedAt)) {
    return 'Baseline report missing required string fields schemaVersion/generatedAt.';
  }
  if (!Array.isArray(obj.capabilities)) {
    return 'Baseline report capabilities must be an array.';
  }
  if (!obj.summary || typeof obj.summary !== 'object') {
    return 'Baseline report missing summary object.';
  }
  return null;
}

function validateDeterminismEvaluations(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) {
    return 'Determinism evaluations must be an array.';
  }
  for (let i = 0; i < value.length; i++) {
    const item = value[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') {
      return `Determinism evaluation[${i}] is null or not an object.`;
    }
    if (!isNonEmptyString(item.componentId) || !isNonEmptyString(item.classification)) {
      return `Determinism evaluation[${i}] missing componentId or classification.`;
    }
    if (typeof item.verified !== 'boolean' || typeof item.exactMatch !== 'boolean' || typeof item.reproducible !== 'boolean') {
      return `Determinism evaluation[${i}] has invalid boolean flags.`;
    }
    if (!Array.isArray(item.differences) || !Array.isArray(item.limitations)) {
      return `Determinism evaluation[${i}] missing differences/limitations arrays.`;
    }
  }
  return null;
}

function validateClaimsSnapshotInput(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    return 'MatrixSnapshot must be a non-null object.';
  }
  const obj = value as Record<string, unknown>;
  if (!Array.isArray(obj.capabilities) || !Array.isArray(obj.auditTrail)) {
    return 'MatrixSnapshot missing capabilities or auditTrail array.';
  }
  if (!isNonEmptyString(obj.evidenceRootHash) || !isNonEmptyString(obj.matrixHash)) {
    return 'MatrixSnapshot missing evidenceRootHash or matrixHash.';
  }
  return null;
}

function guardContextAndUnauthorized(
  entry: Gate350P0CatalogEntry,
  context: Gate350ExecutionContext,
  options: Gate350P0BindingOptions | undefined,
  startedAt: number
): Gate350VerifierOutput | null {
  if (!context?.authorizedVerifierIds || !context.authorizedVerifierIds.has(entry.verifierId)) {
    return recordAndReturn(
      entry,
      context,
      options,
      startedAt,
      'LOCAL_INVALID',
      'INVALID',
      { error: 'UNAUTHORIZED_VERIFIER_INVOCATION', verifierId: entry.verifierId },
      `Verifier '${entry.verifierId}' is not present in authorizedVerifierIds.`,
      'UNAUTHORIZED_VERIFIER',
      [`Unauthorized verifier '${entry.verifierId}'`]
    );
  }

  const trustCheck = validateContextTrustContract(context);
  if (!trustCheck.valid) {
    return recordAndReturn(
      entry,
      context,
      options,
      startedAt,
      'LOCAL_INVALID',
      'INVALID',
      { error: 'TRUST_CONTRACT_VIOLATION', reason: trustCheck.reason },
      trustCheck.reason ?? 'Canonical trust contract rejected execution context.',
      'TRUST_CONTRACT_VIOLATION',
      [trustCheck.reason ?? 'TRUST_CONTRACT_VIOLATION']
    );
  }

  return null;
}

function getCatalogEntry(checkId: string): Gate350P0CatalogEntry {
  const entry = P0_GATE350_EXECUTOR_CATALOG.find(item => item.checkId === checkId);
  if (!entry) {
    throw new Error(`P0_CATALOG_ERROR: Missing catalog entry for ${checkId}`);
  }
  return entry;
}

/**
 * Creates the bounded P0 batch of 8 real fail-closed Gate350 bindings.
 * All bindings keep `isProductionAuthoritative: false` until external PKI/KMS/HSM
 * infrastructure and required domain datasets/infrastructure are provisioned.
 */
export function createP0Gate350NodeBindings(
  options: Gate350P0BindingOptions = {}
): Gate350CheckBinding[] {
  const baselineEntry = getCatalogEntry('PATCH350_BaselineIntegrity');
  const determinismEntry = getCatalogEntry('PATCH350_DeterministicReproduction');
  const reproEntry = getCatalogEntry('PATCH350_IndependentReproduction');
  const drEntry = getCatalogEntry('PATCH350_DisasterRecovery');
  const cfdEntry = getCatalogEntry('PATCH350_CFDQualification');
  const feaEntry = getCatalogEntry('PATCH350_FEAQualification');
  const kernelEntry = getCatalogEntry('PATCH350_KernelQualification');
  const claimsEntry = getCatalogEntry('PATCH350_ClaimsRegistry');

  return [
    {
      checkId: baselineEntry.checkId,
      verifierId: baselineEntry.verifierId,
      verifierVersion: baselineEntry.verifierVersion,
      authoritySource: baselineEntry.authoritySource,
      isProductionAuthoritative: false,
      execute: (context) => {
        const t0 = Date.now();
        const blocked = guardContextAndUnauthorized(baselineEntry, context, options, t0);
        if (blocked) return blocked;

        try {
          if (options.baselineReportData === null) {
            return recordAndReturn(
              baselineEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              { error: 'NULL_BASELINE_REPORT_INPUT' },
              'Baseline report input was explicitly null.',
              'INVALID_BASELINE_INPUT',
              ['Baseline report data is null']
            );
          }

          const inputErr = validateBaselineInput(options.baselineReportData);
          if (inputErr) {
            return recordAndReturn(
              baselineEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              { error: inputErr },
              inputErr,
              'INVALID_BASELINE_INPUT',
              [inputErr]
            );
          }

          const report = BaselineTruthGate.evaluate(
            options.baselineReportData,
            options.baselineReportPath
          );

          if (report.verdict === 'FAIL') {
            return recordAndReturn(
              baselineEntry,
              context,
              options,
              t0,
              'LOCAL_FAIL',
              'FAIL',
              report,
              `BaselineTruthGate failed (${report.checks.filter(c => !c.passed).length}/${report.checks.length} failed checks; findings: ${report.findings.join('; ') || 'see checks'}).`,
              'BASELINE_VALIDATION_FAILED',
              report.findings
            );
          }

          if (report.verdict === 'UNPROVEN') {
            return recordAndReturn(
              baselineEntry,
              context,
              options,
              t0,
              'INPUT_MISSING',
              'UNPROVEN',
              report,
              `BaselineTruthGate returned UNPROVEN (${report.unresolved.join(', ') || 'report missing'}).`,
              'BASELINE_REPORT_MISSING_AND_TRUST_AUTHORITY_UNAVAILABLE'
            );
          }

          return recordAndReturn(
            baselineEntry,
            context,
            options,
            t0,
            'LOCAL_PASS',
            'UNPROVEN',
            report,
            `BaselineTruthGate passed ${report.checks.length}/${report.checks.length} local integrity checks; production certification remains UNPROVEN.`,
            'PRODUCTION_TRUST_AUTHORITY_UNAVAILABLE'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return recordAndReturn(
            baselineEntry,
            context,
            options,
            t0,
            'EXCEPTION',
            'FAIL',
            { error: msg },
            `BaselineTruthGate threw exception: ${msg}`,
            'VERIFIER_EXCEPTION',
            [msg]
          );
        }
      }
    },

    {
      checkId: determinismEntry.checkId,
      verifierId: determinismEntry.verifierId,
      verifierVersion: determinismEntry.verifierVersion,
      authoritySource: determinismEntry.authoritySource,
      isProductionAuthoritative: false,
      execute: (context) => {
        const t0 = Date.now();
        const blocked = guardContextAndUnauthorized(determinismEntry, context, options, t0);
        if (blocked) return blocked;

        try {
          if (options.determinismEvaluations === null) {
            return recordAndReturn(
              determinismEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              { error: 'NULL_DETERMINISM_EVALUATIONS' },
              'Determinism evaluations input was explicitly null.',
              'INVALID_DETERMINISM_INPUT',
              ['determinismEvaluations is null']
            );
          }

          const inputErr = validateDeterminismEvaluations(options.determinismEvaluations);
          if (inputErr) {
            return recordAndReturn(
              determinismEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              { error: inputErr },
              inputErr,
              'INVALID_DETERMINISM_INPUT',
              [inputErr]
            );
          }

          const report = DeterminismGate.evaluate(
            'GATE350-DETERMINISM',
            options.determinismEvaluations ?? [],
            options.determinismContracts ?? []
          );

          if (report.verdict === 'FAIL') {
            return recordAndReturn(
              determinismEntry,
              context,
              options,
              t0,
              'LOCAL_FAIL',
              'FAIL',
              report,
              `DeterminismGate failed (${report.failures.length} contract failure(s): ${report.failures.join('; ')}).`,
              'DETERMINISM_CONTRACT_VIOLATED',
              report.failures
            );
          }

          if (report.verdict === 'INCONCLUSIVE') {
            return recordAndReturn(
              determinismEntry,
              context,
              options,
              t0,
              'LOCAL_UNPROVEN',
              'UNPROVEN',
              report,
              `DeterminismGate returned INCONCLUSIVE across ${report.evaluationsCount} evaluation(s).`,
              'INCONCLUSIVE_DETERMINISM_EVIDENCE'
            );
          }

          if (report.verdict === 'UNPROVEN') {
            return recordAndReturn(
              determinismEntry,
              context,
              options,
              t0,
              options.determinismEvaluations?.length ? 'LOCAL_UNPROVEN' : 'INPUT_MISSING',
              'UNPROVEN',
              report,
              `DeterminismGate returned UNPROVEN (${report.unresolved.join(', ') || 'missing evaluations'}).`,
              'SIGNED_DETERMINISM_EVIDENCE_MISSING'
            );
          }

          return recordAndReturn(
            determinismEntry,
            context,
            options,
            t0,
            'LOCAL_PASS',
            'UNPROVEN',
            report,
            `DeterminismGate verified ${report.evaluationsCount} local evaluation(s); production certification remains UNPROVEN without signed clean-runner attestation.`,
            'PRODUCTION_TRUST_AUTHORITY_UNAVAILABLE'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return recordAndReturn(
            determinismEntry,
            context,
            options,
            t0,
            'EXCEPTION',
            'FAIL',
            { error: msg },
            `DeterminismGate threw exception: ${msg}`,
            'VERIFIER_EXCEPTION',
            [msg]
          );
        }
      }
    },

    {
      checkId: reproEntry.checkId,
      verifierId: reproEntry.verifierId,
      verifierVersion: reproEntry.verifierVersion,
      authoritySource: reproEntry.authoritySource,
      isProductionAuthoritative: false,
      execute: (context) => {
        const t0 = Date.now();
        const blocked = guardContextAndUnauthorized(reproEntry, context, options, t0);
        if (blocked) return blocked;

        try {
          const report = HardAcceptanceGate183.runGateBattery();
          const failed = report.criteriaResults.filter(c => !c.passed);

          if (report.verdict !== 'PASS' || failed.length > 0 || report.passedCriteria !== report.totalCriteria) {
            return recordAndReturn(
              reproEntry,
              context,
              options,
              t0,
              'LOCAL_FAIL',
              'FAIL',
              {
                verdict: report.verdict,
                passedCriteria: report.passedCriteria,
                totalCriteria: report.totalCriteria,
                failed: failed.map(f => f.name)
              },
              `HardAcceptanceGate183 failed (${report.passedCriteria}/${report.totalCriteria} criteria passed).`,
              'REPRODUCIBILITY_BATTERY_FAILED',
              failed.map(f => `${f.id}:${f.name}`)
            );
          }

          return recordAndReturn(
            reproEntry,
            context,
            options,
            t0,
            'LOCAL_PASS',
            'UNPROVEN',
            {
              verdict: report.verdict,
              passedCriteria: report.passedCriteria,
              totalCriteria: report.totalCriteria,
              merkleRoot: report.merkleRoot,
              provenanceLink: report.provenanceLink
            },
            `HardAcceptanceGate183 executed ${report.passedCriteria}/${report.totalCriteria} local criteria OK; in-process oracle uses deterministic hashes without external clean-container runner or PKI.`,
            'EXTERNAL_CLEAN_RUNNER_AND_PKI_UNAVAILABLE'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return recordAndReturn(
            reproEntry,
            context,
            options,
            t0,
            'EXCEPTION',
            'FAIL',
            { error: msg },
            `HardAcceptanceGate183 threw exception: ${msg}`,
            'VERIFIER_EXCEPTION',
            [msg]
          );
        }
      }
    },

    {
      checkId: drEntry.checkId,
      verifierId: drEntry.verifierId,
      verifierVersion: drEntry.verifierVersion,
      authoritySource: drEntry.authoritySource,
      isProductionAuthoritative: false,
      execute: (context) => {
        const t0 = Date.now();
        const blocked = guardContextAndUnauthorized(drEntry, context, options, t0);
        if (blocked) return blocked;

        try {
          const report = DisasterRecoveryProofEngine.executeFullDisasterRecoverySuite();
          const failedLayers = report.layerResults.filter(l => !l.passed || !l.hashMatchVerified);

          if (report.overallP11Status !== 'PASS' || failedLayers.length > 0 || !report.rtoTargetMet || !report.rpoTargetMet) {
            return recordAndReturn(
              drEntry,
              context,
              options,
              t0,
              'LOCAL_FAIL',
              'FAIL',
              {
                overallP11Status: report.overallP11Status,
                drEnvironment: report.drEnvironment,
                totalLayersRestoredPassed: report.totalLayersRestoredPassed,
                totalLayersTested: report.totalLayersTested,
                rtoTargetMet: report.rtoTargetMet,
                rpoTargetMet: report.rpoTargetMet,
                failedLayers: failedLayers.map(l => l.layerId)
              },
              `DisasterRecoveryProofEngine failed (${report.totalLayersRestoredPassed}/${report.totalLayersTested} layers passed).`,
              'DISASTER_RECOVERY_PROOF_FAILED',
              failedLayers.map(l => l.layerId)
            );
          }

          return recordAndReturn(
            drEntry,
            context,
            options,
            t0,
            'LOCAL_PASS',
            'UNPROVEN',
            {
              overallP11Status: report.overallP11Status,
              drEnvironment: report.drEnvironment,
              totalLayersRestoredPassed: report.totalLayersRestoredPassed,
              totalLayersTested: report.totalLayersTested,
              achievedRtoSeconds: report.achievedRtoSeconds,
              achievedRpoSeconds: report.achievedRpoSeconds,
              dataIntegrityPercentage: report.dataIntegrityPercentage,
              p11ProvenanceHash: report.p11ProvenanceHash
            },
            `DisasterRecoveryProofEngine passed ${report.totalLayersRestoredPassed}/${report.totalLayersTested} layers in ${report.drEnvironment} (RTO=${report.achievedRtoSeconds}s, RPO=${report.achievedRpoSeconds}s); real multi-region failover remains UNPROVEN.`,
            'REAL_HA_FAILOVER_INFRASTRUCTURE_AND_TRUST_AUTHORITY_UNAVAILABLE'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return recordAndReturn(
            drEntry,
            context,
            options,
            t0,
            'EXCEPTION',
            'FAIL',
            { error: msg },
            `DisasterRecoveryProofEngine threw exception: ${msg}`,
            'VERIFIER_EXCEPTION',
            [msg]
          );
        }
      }
    },

    {
      checkId: cfdEntry.checkId,
      verifierId: cfdEntry.verifierId,
      verifierVersion: cfdEntry.verifierVersion,
      authoritySource: cfdEntry.authoritySource,
      isProductionAuthoritative: false,
      execute: async (context) => {
        const t0 = Date.now();
        const blocked = guardContextAndUnauthorized(cfdEntry, context, options, t0);
        if (blocked) return blocked;

        try {
          const report = await HardAcceptanceGate070.evaluate();
          const criteriaEntries = Object.entries(report.criteria);
          const failedCriteria = criteriaEntries.filter(([, ok]) => !ok).map(([name]) => name);
          const passedCount = criteriaEntries.length - failedCriteria.length;

          if (!report.passed || failedCriteria.length > 0) {
            return recordAndReturn(
              cfdEntry,
              context,
              options,
              t0,
              'LOCAL_FAIL',
              'FAIL',
              {
                gateId: report.gateId,
                passed: report.passed,
                passedCount,
                totalCount: criteriaEntries.length,
                failedCriteria
              },
              `HardAcceptanceGate070 failed (${passedCount}/${criteriaEntries.length}; failed: ${failedCriteria.join(', ')}).`,
              'CFD_VERIFICATION_FAILED',
              failedCriteria
            );
          }

          return recordAndReturn(
            cfdEntry,
            context,
            options,
            t0,
            'LOCAL_PASS',
            'UNPROVEN',
            {
              gateId: report.gateId,
              passed: report.passed,
              passedCount,
              totalCount: criteriaEntries.length,
              timestamp: report.timestamp
            },
            `HardAcceptanceGate070 passed ${passedCount}/${criteriaEntries.length} local CFD verification criteria; external benchmark datasets and production trust authority remain unavailable.`,
            'EXTERNAL_CFD_BENCHMARKS_AND_TRUST_AUTHORITY_UNAVAILABLE'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return recordAndReturn(
            cfdEntry,
            context,
            options,
            t0,
            'EXCEPTION',
            'FAIL',
            { error: msg },
            `HardAcceptanceGate070 threw exception: ${msg}`,
            'VERIFIER_EXCEPTION',
            [msg]
          );
        }
      }
    },

    {
      checkId: feaEntry.checkId,
      verifierId: feaEntry.verifierId,
      verifierVersion: feaEntry.verifierVersion,
      authoritySource: feaEntry.authoritySource,
      isProductionAuthoritative: false,
      execute: (context) => {
        const t0 = Date.now();
        const blocked = guardContextAndUnauthorized(feaEntry, context, options, t0);
        if (blocked) return blocked;

        try {
          if (options.feaInput === undefined) {
            return recordAndReturn(
              feaEntry,
              context,
              options,
              t0,
              'INPUT_MISSING',
              'UNPROVEN',
              { status: 'NO_FEA_RESULTS_SUPPLIED' },
              'FEAValidationEngine requires real StructuralAnalysisResults input; none supplied.',
              'FEA_RESULTS_INPUT_MISSING'
            );
          }

          if (options.feaInput === null || options.feaInput.results === null) {
            const report = FEAValidationEngine.validateResults(null);
            return recordAndReturn(
              feaEntry,
              context,
              options,
              t0,
              'LOCAL_FAIL',
              'FAIL',
              report,
              `FEAValidationEngine rejected null results: ${report.diagnostics.join('; ')}`,
              'FEA_VALIDATION_REJECTED',
              report.diagnostics
            );
          }

          const report = FEAValidationEngine.validateResults(
            options.feaInput.results,
            options.feaInput.mesh,
            options.feaInput.boundaryConditions,
            options.feaInput.loads,
            options.feaInput.options
          );

          if (!report.isValid || report.verdict !== 'ACCEPT') {
            return recordAndReturn(
              feaEntry,
              context,
              options,
              t0,
              'LOCAL_FAIL',
              'FAIL',
              report,
              `FEAValidationEngine REJECTED results: ${report.diagnostics.join('; ')}`,
              'FEA_VALIDATION_REJECTED',
              report.diagnostics
            );
          }

          return recordAndReturn(
            feaEntry,
            context,
            options,
            t0,
            'LOCAL_PASS',
            'UNPROVEN',
            report,
            `FEAValidationEngine accepted local FEA result (residualNorm=${report.residualNorm}, maxStress=${report.maxStress}, maxDisplacement=${report.maxDisplacement}); external NAFEMS benchmark validation and production trust authority remain unavailable.`,
            'EXTERNAL_FEA_BENCHMARKS_AND_TRUST_AUTHORITY_UNAVAILABLE'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return recordAndReturn(
            feaEntry,
            context,
            options,
            t0,
            'EXCEPTION',
            'FAIL',
            { error: msg },
            `FEAValidationEngine threw exception: ${msg}`,
            'VERIFIER_EXCEPTION',
            [msg]
          );
        }
      }
    },

    {
      checkId: kernelEntry.checkId,
      verifierId: kernelEntry.verifierId,
      verifierVersion: kernelEntry.verifierVersion,
      authoritySource: kernelEntry.authoritySource,
      isProductionAuthoritative: false,
      execute: async (context) => {
        const t0 = Date.now();
        const blocked = guardContextAndUnauthorized(kernelEntry, context, options, t0);
        if (blocked) return blocked;

        try {
          const report = await CADKernelQualificationEngine.runFullQualification();
          const summaryPayload = {
            kernelVersion: report.kernelVersion,
            gateVerdict: report.gateVerdict,
            summary: report.summary,
            findingsCount: report.findings.length
          };

          if (report.gateVerdict === 'FAIL' || report.summary.failedCount > 0) {
            const failedCases = report.findings.filter(f => f.verdict === 'FAILED').map(f => f.caseId);
            return recordAndReturn(
              kernelEntry,
              context,
              options,
              t0,
              'LOCAL_FAIL',
              'FAIL',
              summaryPayload,
              `CADKernelQualificationEngine failed (${report.summary.failedCount} failed, ${report.summary.provenCount}/${report.summary.totalCount} proven).`,
              'CAD_KERNEL_FORENSIC_FAILURE',
              failedCases
            );
          }

          if (report.gateVerdict === 'INVALID') {
            return recordAndReturn(
              kernelEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              summaryPayload,
              `CADKernelQualificationEngine reported INVALID verdict.`,
              'CAD_KERNEL_INVALID_RESULT'
            );
          }

          if (
            report.gateVerdict === 'UNPROVEN' ||
            report.gateVerdict === 'INCONCLUSIVE' ||
            report.summary.unprovenCount > 0 ||
            report.summary.partialCount > 0
          ) {
            return recordAndReturn(
              kernelEntry,
              context,
              options,
              t0,
              'LOCAL_UNPROVEN',
              'UNPROVEN',
              summaryPayload,
              `CADKernelQualificationEngine returned ${report.gateVerdict} (proven=${report.summary.provenCount}, partial=${report.summary.partialCount}, unproven=${report.summary.unprovenCount}, failed=${report.summary.failedCount}, total=${report.summary.totalCount}).`,
              'CAD_KERNEL_INCOMPLETE_PROVEN_COVERAGE_AND_TRUST_AUTHORITY_UNAVAILABLE'
            );
          }

          return recordAndReturn(
            kernelEntry,
            context,
            options,
            t0,
            'LOCAL_PASS',
            'UNPROVEN',
            summaryPayload,
            `CADKernelQualificationEngine passed ${report.summary.provenCount}/${report.summary.totalCount} forensic capabilities locally; production trust authority remains unavailable.`,
            'PRODUCTION_TRUST_AUTHORITY_UNAVAILABLE'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return recordAndReturn(
            kernelEntry,
            context,
            options,
            t0,
            'EXCEPTION',
            'FAIL',
            { error: msg },
            `CADKernelQualificationEngine threw exception: ${msg}`,
            'VERIFIER_EXCEPTION',
            [msg]
          );
        }
      }
    },

    {
      checkId: claimsEntry.checkId,
      verifierId: claimsEntry.verifierId,
      verifierVersion: claimsEntry.verifierVersion,
      authoritySource: claimsEntry.authoritySource,
      isProductionAuthoritative: false,
      execute: (context) => {
        const t0 = Date.now();
        const blocked = guardContextAndUnauthorized(claimsEntry, context, options, t0);
        if (blocked) return blocked;

        try {
          if (options.claimsSnapshot === null) {
            return recordAndReturn(
              claimsEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              { error: 'NULL_CLAIMS_SNAPSHOT' },
              'Claims matrix snapshot was explicitly null.',
              'INVALID_CLAIMS_INPUT',
              ['claimsSnapshot is null']
            );
          }

          const inputErr = validateClaimsSnapshotInput(options.claimsSnapshot);
          if (inputErr) {
            return recordAndReturn(
              claimsEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              { error: inputErr },
              inputErr,
              'INVALID_CLAIMS_INPUT',
              [inputErr]
            );
          }

          const snapshot = options.claimsSnapshot ?? CompetitiveCapabilityMatrixEngine.generateSnapshot(context.canonicalRevision);
          const result = CompetitiveCapabilityMatrixGate.executeGate(snapshot, {
            trustAuthority: context.trustAuthority,
            requireProductionAuthority: true
          });

          if (result.trustStatus === 'INVALID') {
            return recordAndReturn(
              claimsEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              result,
              `CompetitiveCapabilityMatrixGate returned INVALID (Rule 11 authority/non-promotion check failed).`,
              'CLAIMS_AUTHORITY_INVALID',
              result.checks.filter(c => !c.passed).map(c => c.criterion)
            );
          }

          if (result.verdict === 'FAIL') {
            const failedRules = result.checks.filter(c => !c.passed).map(c => c.criterion);
            return recordAndReturn(
              claimsEntry,
              context,
              options,
              t0,
              'LOCAL_FAIL',
              'FAIL',
              result,
              `CompetitiveCapabilityMatrixGate failed (${failedRules.join(', ')}).`,
              'CLAIMS_MATRIX_VALIDATION_FAILED',
              failedRules
            );
          }

          return recordAndReturn(
            claimsEntry,
            context,
            options,
            t0,
            'LOCAL_PASS',
            'UNPROVEN',
            {
              verdict: result.verdict,
              trustStatus: result.trustStatus,
              trustAuthorityStatus: result.trustAuthorityStatus,
              evidenceRootHash: result.evidenceRootHash,
              matrixHash: result.matrixHash,
              passedRules: result.checks.filter(c => c.passed).length,
              totalRules: result.checks.length
            },
            `CompetitiveCapabilityMatrixGate verified ${result.checks.filter(c => c.passed).length}/${result.checks.length} rules (matrixHash=${result.matrixHash}); trustStatus=${result.trustStatus} (${result.trustAuthorityStatus}).`,
            'PRODUCTION_TRUST_AUTHORITY_UNAVAILABLE'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return recordAndReturn(
            claimsEntry,
            context,
            options,
            t0,
            'EXCEPTION',
            'FAIL',
            { error: msg },
            `CompetitiveCapabilityMatrixGate threw exception: ${msg}`,
            'VERIFIER_EXCEPTION',
            [msg]
          );
        }
      }
    }
  ];
}

/**
 * Convenience runner combining the 4 existing Node bindings with the 8 P0 real bindings.
 * Keeps `HardAcceptanceGate350` strictly fail-closed: all remaining 41 unbound checks
 * stay `UNPROVEN`, and zero non-authoritative bindings can emit production `PASS`.
 */
export async function executeP0Gate350Batch(
  baseBindings: Gate350CheckBinding[],
  context: Gate350ExecutionContext,
  options: Omit<Gate350P0BindingOptions, 'onRecord'> = {}
): Promise<Gate350P0BatchResult> {
  const p0Records: P0ExecutorRunRecord[] = [];
  const p0Bindings = createP0Gate350NodeBindings({
    ...options,
    onRecord: (rec) => p0Records.push(rec)
  });

  const combined = [...baseBindings, ...p0Bindings];
  const executionReport = await HardAcceptanceGate350.getInstance().executeWithBindings({
    bindings: combined,
    context
  });

  return {
    executedAt: new Date().toISOString(),
    executionReport,
    p0Records,
    rejectedPseudoVerifiers: REJECTED_PSEUDO_VERIFIERS
  };
}

/**
 * Maps all 53 mandatory Gate350 checks with honest binding and feasibility status.
 */
export function buildFullGate350ExecutorInventory(): Gate350FullInventoryEntry[] {
  const gate = HardAcceptanceGate350.getInstance();
  const baseCatalog = new Map(gate.getBindingCatalog().map(entry => [entry.checkId, entry]));
  const p0Catalog = new Map(P0_GATE350_EXECUTOR_CATALOG.map(entry => [entry.checkId, entry]));

  const knownFeasibility: Record<string, {
    feasibility: Gate350FeasibilityStatus;
    candidate: string;
    externalInfra: string[];
    priority: Gate350FullInventoryEntry['priority'];
    notes: string;
  }> = {
    PATCH350_CAMQualification: {
      feasibility: 'FEASIBLE_EXISTING_ENGINE_NOT_YET_BOUND',
      candidate: 'src/engine/cam/fiveaxis/FiveAxisKinematicsEngine.ts',
      externalInfra: ['Real CNC machine controller / post-processor validation', 'TrustedProducerAuthority'],
      priority: 'P1',
      notes: 'Real 5-axis kinematics engine exists; full G-code/machine tool collision qualification requires external CAM/CNC verifier.'
    },
    PATCH350_InteroperabilityQualification: {
      feasibility: 'FEASIBLE_EXISTING_ENGINE_NOT_YET_BOUND',
      candidate: 'src/engine/validation/SECP080AP242VerificationEngine.ts',
      externalInfra: ['External CAD system STEP AP242 round-trip fixtures (NX/CATIA/SolidWorks)', 'TrustedProducerAuthority'],
      priority: 'P1',
      notes: 'Real AP242 verification engine exists locally; cross-vendor lossless exchange requires external CAD round-trip fixtures.'
    },
    PATCH350_DatabaseQualification: {
      feasibility: 'PARTIAL_LOCAL_CAPABILITY_NEEDS_EXTERNAL_INFRA',
      candidate: 'src/engine/industrial-os/evidence-bus/CanonicalPersistentEvidenceAuthority.ts',
      externalInfra: ['Production RDBMS/ACID cluster & migration runner', 'TrustedProducerAuthority'],
      priority: 'P1',
      notes: 'Local append-only SHA-256 chain store exists; enterprise ACID relational/document database qualification is not provisioned.'
    },
    PATCH350_BackupRestore: {
      feasibility: 'FEASIBLE_EXISTING_ENGINE_NOT_YET_BOUND',
      candidate: 'src/engine/production-continuity/BackupIntegrityEngine.ts',
      externalInfra: ['Off-host immutable backup vault & PITR storage', 'TrustedProducerAuthority'],
      priority: 'P1',
      notes: 'Local backup/restore verification primitives exist; production PITR vault is unavailable.'
    },
    PATCH350_EndToEndEvidence: {
      feasibility: 'PARTIAL_LOCAL_CAPABILITY_NEEDS_EXTERNAL_INFRA',
      candidate: 'src/engine/industrial-os/evidence-bus/CanonicalPersistentEvidenceAuthority.ts',
      externalInfra: ['All 53 check artifacts populated', 'External PKI/KMS/HSM TrustedProducerAuthority'],
      priority: 'P2',
      notes: 'Blocked until all upstream executors exist and produce signed canonical evidence.'
    },
    PATCH350_CertificationManifest: {
      feasibility: 'PARTIAL_LOCAL_CAPABILITY_NEEDS_EXTERNAL_INFRA',
      candidate: 'src/engine/certification/SECPProductionCertificationTypes.ts',
      externalInfra: ['External PKI/KMS/HSM production signing key #350'],
      priority: 'EXTERNAL_INFRA_BLOCKED',
      notes: 'Canonical manifest schema exists, but production signing keypair #350 is unprovisioned.'
    },
    PATCH350_CertificationVerdict: {
      feasibility: 'PARTIAL_LOCAL_CAPABILITY_NEEDS_EXTERNAL_INFRA',
      candidate: 'src/engine/certification/HardAcceptanceGate350.ts',
      externalInfra: ['All 53 checks bound & passing under PROVISIONED authority'],
      priority: 'EXTERNAL_INFRA_BLOCKED',
      notes: 'Engine logic enforces fail-closed verdict; production CERTIFIED verdict blocked by 41 unbound checks and unprovisioned trust authority.'
    },
    PATCH350_ProductionCertification: {
      feasibility: 'MISSING_REQUIRED_CAPABILITY_OR_INFRA',
      candidate: 'NONE',
      externalInfra: ['All 53 checks passing', 'External PKI/KMS/HSM', 'Independent third-party sign-off'],
      priority: 'EXTERNAL_INFRA_BLOCKED',
      notes: 'Terminal certification gate; remains NOT_CERTIFIED / LEVEL_0.'
    },
    PATCH350_GPUCertification: {
      feasibility: 'MISSING_REQUIRED_CAPABILITY_OR_INFRA',
      candidate: 'NONE',
      externalInfra: ['Physical WebGPU-capable hardware & double-precision CPU parity harness'],
      priority: 'EXTERNAL_INFRA_BLOCKED',
      notes: 'No physical GPU qualification hardware available in this runtime.'
    },
    PATCH350_HPCCertification: {
      feasibility: 'MISSING_REQUIRED_CAPABILITY_OR_INFRA',
      candidate: 'NONE',
      externalInfra: ['Real distributed MPI/HPC scheduler cluster'],
      priority: 'EXTERNAL_INFRA_BLOCKED',
      notes: 'HPC execution is simulated only; real distributed scheduler cluster unavailable.'
    },
    PATCH350_Sim2RealQualification: {
      feasibility: 'MISSING_REQUIRED_CAPABILITY_OR_INFRA',
      candidate: 'NONE',
      externalInfra: ['Empirical physical sensor telemetry datasets & uncertainty calibration'],
      priority: 'EXTERNAL_INFRA_BLOCKED',
      notes: 'Requires physical test-bench sensor telemetry unavailable in repository.'
    },
    PATCH350_ExternalValidation: {
      feasibility: 'MISSING_REQUIRED_CAPABILITY_OR_INFRA',
      candidate: 'NONE',
      externalInfra: ['Blind AIAA, NAFEMS, and ERCOFTAC reference benchmark datasets'],
      priority: 'EXTERNAL_INFRA_BLOCKED',
      notes: 'External blind benchmark datasets not bundled or signed.'
    },
    PATCH350_FinalEngineeringReview: {
      feasibility: 'MISSING_REQUIRED_CAPABILITY_OR_INFRA',
      candidate: 'NONE',
      externalInfra: ['Human multi-signatory Chief Engineer PKI signatures'],
      priority: 'EXTERNAL_INFRA_BLOCKED',
      notes: 'Requires authenticated human engineering signatories.'
    },
    PATCH350_IndependentEngineeringReview: {
      feasibility: 'MISSING_REQUIRED_CAPABILITY_OR_INFRA',
      candidate: 'NONE',
      externalInfra: ['Independent third-party engineering audit closure'],
      priority: 'EXTERNAL_INFRA_BLOCKED',
      notes: 'Requires external independent reviewer attestation.'
    },
    PATCH350_FinalIndustrialAudit: {
      feasibility: 'MISSING_REQUIRED_CAPABILITY_OR_INFRA',
      candidate: 'NONE',
      externalInfra: ['Real Gate349 replacement (existing HardAcceptanceGate349 is rejected pseudo-verifier)'],
      priority: 'EXTERNAL_INFRA_BLOCKED',
      notes: 'HardAcceptanceGate349 is explicitly rejected as auto-PASS pseudo-verifier.'
    }
  };

  return gate.getRegistry().map(item => {
    const p0 = p0Catalog.get(item.id);
    if (p0) {
      return {
        checkId: item.id,
        name: item.name,
        category: item.category,
        severity: item.severity,
        bindingStatus: 'P0_BOUND_LOCAL_UNPROVISIONED',
        feasibility: 'P0_REAL_VERIFIER_BOUND_LOCAL',
        verifierId: p0.verifierId,
        authoritySource: p0.authoritySource,
        externalInfraRequired: p0.externalInfraRequired,
        priority: 'P0',
        notes: p0.notes
      };
    }

    const existing = baseCatalog.get(item.id);
    if (existing && existing.bindingStatus === 'NODE_VERIFIER_UNPROVISIONED') {
      const existingVerifierIds: Record<string, string> = {
        PATCH350_SecurityAudit: 'ProductionTrustRegistry',
        PATCH350_DataIntegrityAudit: 'TamperEvidenceVerifier',
        PATCH350_EvidenceBusQualification: 'EvidenceBus+EvidenceVerifier',
        PATCH350_EvidenceImmutability: 'EvidenceBus'
      };
      return {
        checkId: item.id,
        name: item.name,
        category: item.category,
        severity: item.severity,
        bindingStatus: 'EXISTING_NODE_VERIFIER_UNPROVISIONED',
        feasibility: 'EXISTING_LOCAL_BINDING',
        verifierId: existingVerifierIds[item.id] ?? item.id,
        authoritySource: existing.authoritySource,
        externalInfraRequired: ['External PKI/KMS/HSM TrustedProducerAuthority', 'Production WORM ledger'],
        priority: 'P0',
        notes: existing.notes
      };
    }

    const mapped = knownFeasibility[item.id];
    if (mapped) {
      return {
        checkId: item.id,
        name: item.name,
        category: item.category,
        severity: item.severity,
        bindingStatus: 'UNBOUND',
        feasibility: mapped.feasibility,
        verifierId: 'NONE',
        authoritySource: mapped.candidate,
        externalInfraRequired: mapped.externalInfra,
        priority: mapped.priority,
        notes: mapped.notes
      };
    }

    return {
      checkId: item.id,
      name: item.name,
      category: item.category,
      severity: item.severity,
      bindingStatus: 'UNBOUND',
      feasibility: 'MISSING_REQUIRED_CAPABILITY_OR_INFRA',
      verifierId: 'NONE',
      authoritySource: 'NONE',
      externalInfraRequired: ['Dedicated real production verifier implementation', 'External PKI/KMS/HSM TrustedProducerAuthority'],
      priority: item.severity === 'CRITICAL' ? 'P2' : 'EXTERNAL_INFRA_BLOCKED',
      notes: 'No bound production-authoritative verifier exists in this repository.'
    };
  });
}
