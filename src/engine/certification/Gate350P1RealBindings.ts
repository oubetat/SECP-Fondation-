/**
 * SECP Industrial OS v2 — Gate 350 P1 Real Verifier Bindings (Node-only)
 *
 * Mission: SECP-GATE350-P1-REAL-EXECUTOR-BINDINGS-AND-QUALIFICATION-001
 *
 * ARCHITECTURAL & SECURITY BOUNDARIES:
 * - Kept strictly separate from browser-bundled `HardAcceptanceGate350.ts` (uses
 *   Node.js `node:crypto`, `node:fs`, `node:path`).
 * - Leaves `Gate350RealNodeBindings.ts` (4 existing bindings),
 *   `Gate350P0CriticalBindings.ts` (8 P0 bindings), and `HardAcceptanceGate350.ts`
 *   completely untouched.
 * - Explicitly REJECTS `BackupIntegrityEngine` and `RestoreVerificationEngine` for
 *   `PATCH350_BackupRestore` because inspection confirmed they are synthetic stubs
 *   (prefix check `sig-bak-` and bare hash equality). `PATCH350_BackupRestore` remains
 *   UNBOUND / UNPROVEN.
 * - Preserves the single canonical trust architecture:
 *   `CanonicalAuthorityBrand` + `CanonicalTrustConsumptionContract`.
 * - NEVER fabricates PASS, CERTIFIED, PROVISIONED, synthetic signatures, or mock
 *   engineering inputs. Computes real `node:crypto` SHA-256 digests on every executed
 *   output payload (ignoring weak FNV-1a pseudo-hashes emitted by legacy engines).
 */

import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  HardAcceptanceGate350,
  type CheckExecutionStatus,
  type Gate350CheckBinding,
  type Gate350ExecutionContext,
  type Gate350ExecutionReport,
  type Gate350VerifierOutput
} from './HardAcceptanceGate350';
import { REJECTED_PSEUDO_VERIFIERS } from './Gate350RealNodeBindings';
import {
  buildFullGate350ExecutorInventory,
  P0_GATE350_EXECUTOR_CATALOG,
  type Gate350FullInventoryEntry
} from './Gate350P0CriticalBindings';
import { validateCanonicalAuthorityPort } from '../trust/CanonicalAuthorityBrand';
import { evaluateCanonicalTrustConsumption } from '../trust/CanonicalTrustConsumptionContract';
import { FiveAxisKinematicsEngine } from '../cam/fiveaxis/FiveAxisKinematicsEngine';
import { SECP080AP242VerificationEngine } from '../validation/SECP080AP242VerificationEngine';
import type { AP242SemanticModel } from '../interop/AP242Types';
import { CanonicalPersistentEvidenceAuthority } from '../industrial-os/evidence-bus/CanonicalPersistentEvidenceAuthority';

export type FiveAxisBenchmarkId =
  | 'BENCHMARK_A'
  | 'BENCHMARK_B'
  | 'BENCHMARK_C'
  | 'BENCHMARK_D'
  | 'BENCHMARK_E';

const ALLOWED_BENCHMARK_IDS: ReadonlySet<string> = new Set<FiveAxisBenchmarkId>([
  'BENCHMARK_A',
  'BENCHMARK_B',
  'BENCHMARK_C',
  'BENCHMARK_D',
  'BENCHMARK_E'
]);

export interface Gate350P1CatalogEntry {
  readonly checkId: string;
  readonly category: 'MANUFACTURING' | 'KERNEL' | 'SECURITY';
  readonly severity: 'CRITICAL' | 'HIGH';
  readonly verifierId: string;
  readonly verifierVersion: string;
  readonly authoritySource: string;
  readonly executionMode: 'REAL_LOCAL_ENGINE' | 'REAL_LOCAL_VALIDATOR_REQUIRES_INPUT' | 'VERIFIABLE_LOCAL_SUBSET_ONLY';
  readonly knownEngineDefects: readonly string[];
  readonly externalInfraRequired: readonly string[];
  readonly canEmitProductionPass: false;
  readonly notes: string;
}

export interface P1RejectedStubEntry {
  readonly checkId: string;
  readonly candidateId: string;
  readonly path: string;
  readonly reason: string;
}

export interface P1ExecutorRunRecord {
  readonly checkId: string;
  readonly verifierId: string;
  readonly verifierVersion: string;
  readonly authoritySource: string;
  readonly localExecutionOutcome: 'LOCAL_PASS' | 'LOCAL_FAIL' | 'LOCAL_UNPROVEN' | 'LOCAL_INVALID' | 'INPUT_MISSING' | 'EXCEPTION';
  readonly gate350Status: CheckExecutionStatus;
  readonly executionPayloadSha256: string;
  readonly durationMs: number;
  readonly knownEngineDefects: readonly string[];
  readonly productionBlocker: string;
  readonly summary: string;
}

export interface Gate350P1BindingOptions {
  readonly camInput?: {
    readonly benchmarkId?: FiveAxisBenchmarkId | string;
    readonly machineId?: string;
  } | null;
  readonly ap242Model?: AP242SemanticModel | null;
  readonly databaseStorageDir?: string | null;
  readonly onRecord?: (record: P1ExecutorRunRecord) => void;
}

export interface Gate350P1BatchResult {
  readonly executedAt: string;
  readonly executionReport: Gate350ExecutionReport;
  readonly p1Records: readonly P1ExecutorRunRecord[];
  readonly rejectedPseudoVerifiers: typeof REJECTED_PSEUDO_VERIFIERS;
  readonly rejectedP1Stubs: readonly P1RejectedStubEntry[];
}

export interface Gate350P1InventoryEntry extends Omit<Gate350FullInventoryEntry, 'bindingStatus'> {
  readonly bindingStatus:
    | 'EXISTING_NODE_VERIFIER_UNPROVISIONED'
    | 'P0_BOUND_LOCAL_UNPROVISIONED'
    | 'P1_BOUND_LOCAL_UNPROVISIONED'
    | 'UNBOUND';
  readonly knownEngineDefects?: readonly string[];
}

export const P1_REJECTED_STUB_VERIFIERS: readonly P1RejectedStubEntry[] = Object.freeze([
  {
    checkId: 'PATCH350_BackupRestore',
    candidateId: 'BackupIntegrityEngine',
    path: 'src/engine/production-continuity/BackupIntegrityEngine.ts',
    reason: "Synthetic stub: verifyBackup() checks only backup.isVerified && backup.integritySignature.startsWith('sig-bak-'); comment explicitly notes real hashing is not implemented."
  },
  {
    checkId: 'PATCH350_BackupRestore',
    candidateId: 'RestoreVerificationEngine',
    path: 'src/engine/production-continuity/RestoreVerificationEngine.ts',
    reason: 'Trivial stub: verifyRestore() executes only originalHash === restoredHash with zero snapshot I/O, PITR, or backup vault verification.'
  }
]);

export const P1_GATE350_EXECUTOR_CATALOG: readonly Gate350P1CatalogEntry[] = Object.freeze([
  {
    checkId: 'PATCH350_CAMQualification',
    category: 'MANUFACTURING',
    severity: 'CRITICAL',
    verifierId: 'FiveAxisKinematicsEngine+KinematicValidator',
    verifierVersion: 'PATCH-258',
    authoritySource: 'src/engine/cam/fiveaxis/FiveAxisKinematicsEngine.ts',
    executionMode: 'REAL_LOCAL_ENGINE',
    knownEngineDefects: [
      'FiveAxisKinematicsEvidenceGenerator.computeHash() uses a repeated 32-bit FNV-1a pseudo-hash prefixed with sha256_ (NOT real SHA-256); binding ignores provenanceSignature and hashes output with node:crypto SHA-256.',
      'Does not verify physical CNC G-code output, post-processor kinematics, or machine-tool collision volumes.'
    ],
    externalInfraRequired: [
      'Verified CNC post-processor & G-code simulation harness',
      'Physical 5-axis machine controller qualification',
      'External PKI/KMS/HSM TrustedProducerAuthority'
    ],
    canEmitProductionPass: false,
    notes: 'Executes real analytical IK/FK closed-loop residual checks, linear/rotary limit enforcement, singularity count, and velocity envelopes.'
  },
  {
    checkId: 'PATCH350_InteroperabilityQualification',
    category: 'KERNEL',
    severity: 'CRITICAL',
    verifierId: 'SECP080AP242VerificationEngine',
    verifierVersion: 'PATCH-SECP-080',
    authoritySource: 'src/engine/validation/SECP080AP242VerificationEngine.ts',
    executionMode: 'REAL_LOCAL_VALIDATOR_REQUIRES_INPUT',
    knownEngineDefects: [
      'computeModelHash() uses 32-bit FNV-1a, NOT cryptographic SHA-256.',
      'stepFileHash only hex-encodes the first 32 characters of stepPart21 instead of hashing the full file.',
      "verifyDatumIntegrity() hardcodes allowed face IDs ('face_bottom', 'face_left', 'face_front') and hardcodes cyclicReferencesDetected: false.",
      'verifyGeometryFidelity() hardcodes boundingBoxDeviationMm: 0.0.'
    ],
    externalInfraRequired: [
      'Canonical AP242SemanticModel inputs with verified provenance',
      'External cross-vendor CAD STEP AP242 round-trip fixtures (NX/CATIA/SolidWorks)',
      'External PKI/KMS/HSM TrustedProducerAuthority'
    ],
    canEmitProductionPass: false,
    notes: 'Executes real AP242 export/import round-trip geometry fidelity, semantic PMI retention, datum, and unit audits. Requires explicit caller-supplied AP242SemanticModel (never fabricates fixtures).'
  },
  {
    checkId: 'PATCH350_DatabaseQualification',
    category: 'SECURITY',
    severity: 'HIGH',
    verifierId: 'CanonicalPersistentEvidenceAuthority',
    verifierVersion: '1.0.0',
    authoritySource: 'src/engine/industrial-os/evidence-bus/CanonicalPersistentEvidenceAuthority.ts',
    executionMode: 'VERIFIABLE_LOCAL_SUBSET_ONLY',
    knownEngineDefects: [
      'Covers local Node filesystem atomic append-only SHA-256 hash chain ONLY; reports externalDatabaseConfigured=false.',
      'Does not verify enterprise ACID relational/document database transactions, multi-node replication, or schema migrations.'
    ],
    externalInfraRequired: [
      'Production ACID RDBMS/document cluster & schema migration runner',
      'External PKI/KMS/HSM TrustedProducerAuthority'
    ],
    canEmitProductionPass: false,
    notes: 'Verifies local on-disk index integrity, SHA-256 chain links, record read-back, and orphan temp/record detection without creating missing directories.'
  }
]);

export const P1_AUTHORIZED_VERIFIER_IDS: ReadonlySet<string> = new Set(
  P1_GATE350_EXECUTOR_CATALOG.map(entry => entry.verifierId)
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

function validateContextTrustContract(context: Gate350ExecutionContext): {
  valid: boolean;
  reason?: string;
} {
  if (!context || typeof context !== 'object') {
    return { valid: false, reason: 'Execution context is null or malformed.' };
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
        reason: `Spoofed or non-canonical trustAuthority rejected: ${portValidation.reason ?? 'UNKNOWN'}`
      };
    }
    effectiveAuthorityStatus = portValidation.backendStatus;
    portProdAuth = portValidation.isProductionAuthoritative;

    if (context.trustBackendStatus && context.trustBackendStatus !== portValidation.backendStatus) {
      return {
        valid: false,
        reason: `Contradictory trustBackendStatus='${context.trustBackendStatus}' vs canonical authority backendStatus='${portValidation.backendStatus}'.`
      };
    }
  }

  if (context.isProductionAuthoritative === true && !portProdAuth) {
    return {
      valid: false,
      reason: 'Caller claimed isProductionAuthoritative=true without a verified externally anchored PROVISIONED canonical TrustedProducerAuthority.'
    };
  }

  const decision = evaluateCanonicalTrustConsumption({
    trustAuthorityStatus: effectiveAuthorityStatus,
    isProductionAuthoritative: context.isProductionAuthoritative === true,
    requireProductionAuthority: true
  });

  if (decision.certificationEligibility === 'INVALID_CONTRADICTION') {
    return {
      valid: false,
      reason: `CanonicalTrustConsumptionContract contradiction: ${decision.contradictions.join('; ')}`
    };
  }

  return { valid: true };
}

function recordAndReturn(
  entry: Gate350P1CatalogEntry,
  context: Gate350ExecutionContext,
  options: Gate350P1BindingOptions | undefined,
  startedAt: number,
  localOutcome: P1ExecutorRunRecord['localExecutionOutcome'],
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
    knownEngineDefects: entry.knownEngineDefects,
    productionBlocker,
    summary
  });

  return {
    checkId: entry.checkId,
    verifierId: entry.verifierId,
    verifierVersion: entry.verifierVersion,
    canonicalRevision: context.canonicalRevision,
    artifactHash: context.artifactHash,
    status,
    executedAtMs: Date.now(),
    evidenceDigest: status === 'UNPROVEN' ? '' : digest,
    provenance: `node-p1-executor:${entry.verifierId}@${entry.verifierVersion}`,
    details: `${status}: ${summary} [localOutcome=${localOutcome}; execSha256=${digest}; blocker=${productionBlocker}]`,
    ...(status === 'FAIL' ? { passed: false } : {}),
    ...(errors && errors.length > 0 ? { errors } : {})
  };
}

function guardContextAndUnauthorized(
  entry: Gate350P1CatalogEntry,
  context: Gate350ExecutionContext,
  options: Gate350P1BindingOptions | undefined,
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

function getCatalogEntry(checkId: string): Gate350P1CatalogEntry {
  const entry = P1_GATE350_EXECUTOR_CATALOG.find(item => item.checkId === checkId);
  if (!entry) {
    throw new Error(`P1_CATALOG_ERROR: Missing catalog entry for ${checkId}`);
  }
  return entry;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateAp242ModelInput(model: unknown): string | null {
  if (!model || typeof model !== 'object' || Array.isArray(model)) {
    return 'AP242SemanticModel must be a non-null object.';
  }
  const m = model as Record<string, unknown>;
  if (!m.header || typeof m.header !== 'object' || typeof (m.header as Record<string, unknown>).fileName !== 'string') {
    return 'AP242SemanticModel missing valid header.fileName.';
  }
  if (!m.unitSystem || typeof m.unitSystem !== 'object') {
    return 'AP242SemanticModel missing unitSystem.';
  }
  const units = m.unitSystem as Record<string, unknown>;
  if (!isFiniteNumber(units.lengthConversionToMm) || units.lengthConversionToMm <= 0) {
    return 'AP242SemanticModel unitSystem.lengthConversionToMm must be a finite positive number.';
  }
  if (!Array.isArray(m.solids) || m.solids.length === 0) {
    return 'AP242SemanticModel solids must be a non-empty array.';
  }
  for (let i = 0; i < m.solids.length; i++) {
    const s = m.solids[i] as Record<string, unknown> | null;
    if (!s || typeof s !== 'object') return `AP242 solid[${i}] is malformed.`;
    if (!isFiniteNumber(s.volumeMm3) || s.volumeMm3 < 0) return `AP242 solid[${i}].volumeMm3 is non-finite or negative.`;
    if (!isFiniteNumber(s.surfaceAreaMm2) || s.surfaceAreaMm2 < 0) return `AP242 solid[${i}].surfaceAreaMm2 is non-finite or negative.`;
    if (!Array.isArray(s.vertices) || !Array.isArray(s.edges) || !Array.isArray(s.faces)) {
      return `AP242 solid[${i}] missing vertices/edges/faces arrays.`;
    }
    for (const v of s.vertices as Array<Record<string, unknown>>) {
      const pt = v?.point as Record<string, unknown> | undefined;
      if (!pt || !isFiniteNumber(pt.x) || !isFiniteNumber(pt.y) || !isFiniteNumber(pt.z)) {
        return `AP242 solid[${i}] contains non-finite vertex coordinate.`;
      }
    }
  }
  if (!Array.isArray(m.dimensions) || !Array.isArray(m.geometricTolerances) || !Array.isArray(m.datums) || !Array.isArray(m.surfaceFinishes)) {
    return 'AP242SemanticModel missing dimensions/geometricTolerances/datums/surfaceFinishes arrays.';
  }
  for (const d of m.dimensions as Array<Record<string, unknown>>) {
    if (!isFiniteNumber(d?.nominalValue)) return 'AP242 dimension contains non-finite nominalValue.';
  }
  for (const g of m.geometricTolerances as Array<Record<string, unknown>>) {
    if (!isFiniteNumber(g?.toleranceValue)) return 'AP242 GD&T contains non-finite toleranceValue.';
  }
  for (const sf of m.surfaceFinishes as Array<Record<string, unknown>>) {
    if (!isFiniteNumber(sf?.raMicrons)) return 'AP242 surfaceFinish contains non-finite raMicrons.';
  }
  return null;
}

/**
 * Creates the bounded P1 batch of 3 real fail-closed Gate350 bindings.
 * Explicitly excludes `PATCH350_BackupRestore` because `BackupIntegrityEngine` and
 * `RestoreVerificationEngine` are synthetic stubs.
 */
export function createP1Gate350NodeBindings(
  options: Gate350P1BindingOptions = {}
): Gate350CheckBinding[] {
  const camEntry = getCatalogEntry('PATCH350_CAMQualification');
  const interopEntry = getCatalogEntry('PATCH350_InteroperabilityQualification');
  const dbEntry = getCatalogEntry('PATCH350_DatabaseQualification');

  return [
    {
      checkId: camEntry.checkId,
      verifierId: camEntry.verifierId,
      verifierVersion: camEntry.verifierVersion,
      authoritySource: camEntry.authoritySource,
      isProductionAuthoritative: false,
      execute: (context) => {
        const t0 = Date.now();
        const blocked = guardContextAndUnauthorized(camEntry, context, options, t0);
        if (blocked) return blocked;

        try {
          if (options.camInput === null) {
            return recordAndReturn(
              camEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              { error: 'NULL_CAM_INPUT' },
              'CAM input was explicitly null.',
              'INVALID_CAM_INPUT',
              ['camInput is null']
            );
          }

          const benchmarkId = options.camInput?.benchmarkId ?? 'BENCHMARK_A';
          if (typeof benchmarkId !== 'string' || !ALLOWED_BENCHMARK_IDS.has(benchmarkId)) {
            return recordAndReturn(
              camEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              { error: 'INVALID_BENCHMARK_ID', benchmarkId },
              `Unsupported CAM benchmarkId '${String(benchmarkId)}'.`,
              'INVALID_CAM_INPUT',
              [`Invalid benchmarkId '${String(benchmarkId)}'`]
            );
          }

          const catalog = FiveAxisKinematicsEngine.getIndustrialMachineCatalog();
          const machineId = options.camInput?.machineId ?? 'HERMLE_C42U_AC';
          if (typeof machineId !== 'string' || !Object.prototype.hasOwnProperty.call(catalog, machineId)) {
            return recordAndReturn(
              camEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              { error: 'UNKNOWN_MACHINE_ID', machineId },
              `Unknown 5-axis machineId '${String(machineId)}'.`,
              'INVALID_CAM_INPUT',
              [`Unknown machineId '${String(machineId)}'`]
            );
          }

          const result = FiveAxisKinematicsEngine.runBenchmark(
            benchmarkId as FiveAxisBenchmarkId,
            machineId
          );
          const v = result.validation;
          const numericOk =
            isFiniteNumber(v.maxPositionResidualMm) &&
            isFiniteNumber(v.meanPositionResidualMm) &&
            isFiniteNumber(v.maxOrientationResidualRad) &&
            isFiniteNumber(v.maxVelocityX) &&
            isFiniteNumber(v.maxVelocityY) &&
            isFiniteNumber(v.maxVelocityZ) &&
            isFiniteNumber(v.maxVelocityRotaryPrimary) &&
            isFiniteNumber(v.maxVelocityRotarySecondary);

          const summaryPayload = {
            benchmarkId,
            machineId,
            totalPoints: v.totalPoints,
            isValid: v.isValid,
            maxPositionResidualMm: v.maxPositionResidualMm,
            meanPositionResidualMm: v.meanPositionResidualMm,
            maxOrientationResidualRad: v.maxOrientationResidualRad,
            linearTravelViolationsCount: v.linearTravelViolationsCount,
            rotaryTravelViolationsCount: v.rotaryTravelViolationsCount,
            singularityCount: v.singularityCount,
            rotaryUnwindsCount: v.rotaryUnwindsCount,
            diagnosticsCount: v.diagnostics.length,
            note: 'Legacy FNV-1a provenanceSignature from FiveAxisKinematicsEvidenceGenerator ignored.'
          };

          if (!numericOk) {
            return recordAndReturn(
              camEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              summaryPayload,
              'FiveAxisKinematicsEngine produced non-finite kinematic validation metrics.',
              'NON_FINITE_KINEMATIC_OUTPUT',
              ['Non-finite kinematic metric detected']
            );
          }

          if (
            !v.isValid ||
            v.totalPoints === 0 ||
            v.linearTravelViolationsCount > 0 ||
            v.rotaryTravelViolationsCount > 0
          ) {
            const errorDiags = v.diagnostics
              .filter(d => d.severity === 'ERROR')
              .map(d => `${d.code}: ${d.message}`);
            return recordAndReturn(
              camEntry,
              context,
              options,
              t0,
              'LOCAL_FAIL',
              'FAIL',
              summaryPayload,
              `FiveAxisKinematicsEngine (${benchmarkId}/${machineId}) failed validation (isValid=${v.isValid}, maxPosErr=${v.maxPositionResidualMm}mm, linearViol=${v.linearTravelViolationsCount}, rotaryViol=${v.rotaryTravelViolationsCount}).`,
              'CAM_KINEMATIC_VALIDATION_FAILED',
              errorDiags.length > 0 ? errorDiags : ['Kinematic validation failed']
            );
          }

          return recordAndReturn(
            camEntry,
            context,
            options,
            t0,
            'LOCAL_PASS',
            'UNPROVEN',
            summaryPayload,
            `FiveAxisKinematicsEngine (${benchmarkId}/${machineId}) validated ${v.totalPoints} points locally (maxPosErr=${v.maxPositionResidualMm}mm, maxOrientErr=${v.maxOrientationResidualRad}rad, singularities=${v.singularityCount}, unwinds=${v.rotaryUnwindsCount}); physical G-code/controller collision qualification & production trust authority remain unavailable.`,
            'PHYSICAL_CNC_POST_PROCESSOR_AND_TRUST_AUTHORITY_UNAVAILABLE'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return recordAndReturn(
            camEntry,
            context,
            options,
            t0,
            'EXCEPTION',
            'FAIL',
            { error: msg },
            `FiveAxisKinematicsEngine threw exception: ${msg}`,
            'VERIFIER_EXCEPTION',
            [msg]
          );
        }
      }
    },

    {
      checkId: interopEntry.checkId,
      verifierId: interopEntry.verifierId,
      verifierVersion: interopEntry.verifierVersion,
      authoritySource: interopEntry.authoritySource,
      isProductionAuthoritative: false,
      execute: (context) => {
        const t0 = Date.now();
        const blocked = guardContextAndUnauthorized(interopEntry, context, options, t0);
        if (blocked) return blocked;

        try {
          if (options.ap242Model === undefined) {
            return recordAndReturn(
              interopEntry,
              context,
              options,
              t0,
              'INPUT_MISSING',
              'UNPROVEN',
              { status: 'NO_AP242_MODEL_SUPPLIED' },
              'SECP080AP242VerificationEngine requires a real canonical AP242SemanticModel input; none supplied (fixtures are not fabricated as production evidence).',
              'CANONICAL_AP242_INPUT_MISSING'
            );
          }

          if (options.ap242Model === null) {
            return recordAndReturn(
              interopEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              { error: 'NULL_AP242_MODEL' },
              'AP242SemanticModel input was explicitly null.',
              'INVALID_AP242_INPUT',
              ['ap242Model is null']
            );
          }

          const inputErr = validateAp242ModelInput(options.ap242Model);
          if (inputErr) {
            return recordAndReturn(
              interopEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              { error: inputErr },
              inputErr,
              'INVALID_AP242_INPUT',
              [inputErr]
            );
          }

          const audit = SECP080AP242VerificationEngine.performFullRoundTripAudit(options.ap242Model);
          const numericOk =
            isFiniteNumber(audit.geometryFidelity.volumeDeviationRelative) &&
            isFiniteNumber(audit.geometryFidelity.surfaceAreaDeviationRelative) &&
            isFiniteNumber(audit.semanticRetention.retentionRatio) &&
            isFiniteNumber(audit.stepFileSizeBytes);

          const summaryPayload = {
            passed: audit.passed,
            stepFileSizeBytes: audit.stepFileSizeBytes,
            geometryFidelity: {
              passed: audit.geometryFidelity.passed,
              volumeDeviationRelative: audit.geometryFidelity.volumeDeviationRelative,
              surfaceAreaDeviationRelative: audit.geometryFidelity.surfaceAreaDeviationRelative,
              vertexCountMatch: audit.geometryFidelity.vertexCountMatch,
              edgeCountMatch: audit.geometryFidelity.edgeCountMatch,
              faceCountMatch: audit.geometryFidelity.faceCountMatch
            },
            semanticRetention: {
              totalExpectedEntities: audit.semanticRetention.totalExpectedEntities,
              preservedEntities: audit.semanticRetention.preservedEntities,
              modifiedEntities: audit.semanticRetention.modifiedEntities,
              lostEntities: audit.semanticRetention.lostEntities,
              retentionRatio: audit.semanticRetention.retentionRatio
            },
            datumIntegrity: {
              passed: audit.datumIntegrity.passed,
              totalDatums: audit.datumIntegrity.totalDatums,
              unresolvedDatumReferences: audit.datumIntegrity.unresolvedDatumReferences
            },
            unitIntegrity: audit.unitIntegrity,
            engineCaveat: 'Legacy FNV-1a computeModelHash and truncated stepFileHash ignored; SHA-256 computed here.'
          };

          if (!numericOk) {
            return recordAndReturn(
              interopEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              summaryPayload,
              'SECP080AP242VerificationEngine returned non-finite round-trip metrics.',
              'NON_FINITE_AP242_OUTPUT',
              ['Non-finite AP242 audit metric detected']
            );
          }

          if (
            !audit.passed ||
            !audit.geometryFidelity.passed ||
            !audit.datumIntegrity.passed ||
            !audit.unitIntegrity.passed ||
            audit.semanticRetention.retentionRatio < 0.9999 ||
            audit.semanticRetention.lostEntities > 0 ||
            audit.semanticRetention.modifiedEntities > 0
          ) {
            const failures: string[] = [];
            if (!audit.geometryFidelity.passed) failures.push(`geometryFidelity: ${audit.geometryFidelity.details}`);
            if (audit.semanticRetention.lostEntities > 0) failures.push(`lostEntities=${audit.semanticRetention.lostEntities}`);
            if (audit.semanticRetention.modifiedEntities > 0) failures.push(`modifiedEntities=${audit.semanticRetention.modifiedEntities}`);
            if (audit.semanticRetention.retentionRatio < 0.9999) failures.push(`retentionRatio=${audit.semanticRetention.retentionRatio}`);
            if (!audit.datumIntegrity.passed) failures.push(`datumIntegrity: ${audit.datumIntegrity.details}`);
            if (!audit.unitIntegrity.passed) failures.push('unitIntegrity failed');
            return recordAndReturn(
              interopEntry,
              context,
              options,
              t0,
              'LOCAL_FAIL',
              'FAIL',
              summaryPayload,
              `SECP080AP242VerificationEngine round-trip FAILED (${failures.join('; ')}).`,
              'AP242_ROUND_TRIP_FAILED',
              failures
            );
          }

          return recordAndReturn(
            interopEntry,
            context,
            options,
            t0,
            'LOCAL_PASS',
            'UNPROVEN',
            summaryPayload,
            `SECP080AP242VerificationEngine passed local round-trip (bytes=${audit.stepFileSizeBytes}, PMI=${audit.semanticRetention.preservedEntities}/${audit.semanticRetention.totalExpectedEntities}); cross-vendor fixtures, engine hash/datum defects, and production trust authority remain unresolved.`,
            'EXTERNAL_CAD_FIXTURES_ENGINE_DEFECTS_AND_TRUST_AUTHORITY_UNAVAILABLE'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return recordAndReturn(
            interopEntry,
            context,
            options,
            t0,
            'EXCEPTION',
            'FAIL',
            { error: msg },
            `SECP080AP242VerificationEngine threw exception: ${msg}`,
            'VERIFIER_EXCEPTION',
            [msg]
          );
        }
      }
    },

    {
      checkId: dbEntry.checkId,
      verifierId: dbEntry.verifierId,
      verifierVersion: dbEntry.verifierVersion,
      authoritySource: dbEntry.authoritySource,
      isProductionAuthoritative: false,
      execute: (context) => {
        const t0 = Date.now();
        const blocked = guardContextAndUnauthorized(dbEntry, context, options, t0);
        if (blocked) return blocked;

        try {
          if (options.databaseStorageDir === null || (typeof options.databaseStorageDir === 'string' && options.databaseStorageDir.trim() === '')) {
            return recordAndReturn(
              dbEntry,
              context,
              options,
              t0,
              'LOCAL_INVALID',
              'INVALID',
              { error: 'INVALID_STORAGE_DIR' },
              'databaseStorageDir was null or empty.',
              'INVALID_DATABASE_INPUT',
              ['Invalid databaseStorageDir']
            );
          }

          const resolvedDir = path.resolve(
            options.databaseStorageDir ?? path.join(process.cwd(), '.secp_evidence_authority')
          );

          // Non-mutating existence check so verifier never creates directories on disk.
          if (!fs.existsSync(resolvedDir)) {
            return recordAndReturn(
              dbEntry,
              context,
              options,
              t0,
              'INPUT_MISSING',
              'UNPROVEN',
              { storageDir: resolvedDir, exists: false },
              `Local evidence authority directory not found at '${resolvedDir}'.`,
              'LOCAL_PERSISTENCE_STORE_MISSING_AND_EXTERNAL_DB_UNAVAILABLE'
            );
          }

          const stat = fs.statSync(resolvedDir);
          if (!stat.isDirectory()) {
            return recordAndReturn(
              dbEntry,
              context,
              options,
              t0,
              'LOCAL_FAIL',
              'FAIL',
              { storageDir: resolvedDir, isDirectory: false },
              `Configured storageDir '${resolvedDir}' is not a directory.`,
              'INVALID_STORAGE_DIRECTORY',
              ['storageDir is not a directory']
            );
          }

          const authority = new CanonicalPersistentEvidenceAuthority({ storageDir: resolvedDir });
          const status = authority.getStatus();

          const summaryPayload = {
            persistenceStatus: status.persistenceStatus,
            backend: status.backend,
            externalDatabaseConfigured: status.externalDatabaseConfigured,
            trustAuthorityConfigured: status.trustAuthorityConfigured,
            storageDir: status.storageDir,
            recordCount: status.recordCount,
            chainValid: status.chainValid,
            orphanedTempFiles: status.orphanedTempFiles,
            errors: status.errors
          };

          if (status.persistenceStatus === 'UNAVAILABLE') {
            return recordAndReturn(
              dbEntry,
              context,
              options,
              t0,
              'LOCAL_UNPROVEN',
              'UNPROVEN',
              summaryPayload,
              `CanonicalPersistentEvidenceAuthority reported UNAVAILABLE (${status.errors.join('; ')}).`,
              'PERSISTENCE_BACKEND_UNAVAILABLE'
            );
          }

          if (status.persistenceStatus === 'FAILED' || !status.chainValid || status.errors.length > 0) {
            return recordAndReturn(
              dbEntry,
              context,
              options,
              t0,
              'LOCAL_FAIL',
              'FAIL',
              summaryPayload,
              `CanonicalPersistentEvidenceAuthority integrity verification FAILED (${status.errors.join('; ') || 'chain invalid'}).`,
              'LOCAL_PERSISTENCE_CHAIN_CORRUPTED',
              [...status.errors]
            );
          }

          // Honest partial-subset classification: local append-only SHA-256 chain != enterprise ACID RDBMS.
          return recordAndReturn(
            dbEntry,
            context,
            options,
            t0,
            'LOCAL_UNPROVEN',
            'UNPROVEN',
            summaryPayload,
            `Local append-only SHA-256 chain valid (records=${status.recordCount}, orphans=${status.orphanedTempFiles}), but externalDatabaseConfigured=${status.externalDatabaseConfigured} and trustAuthorityConfigured=${status.trustAuthorityConfigured}; full ACID/RDBMS/migration qualification remains UNPROVEN.`,
            'ENTERPRISE_ACID_DATABASE_AND_TRUST_AUTHORITY_UNAVAILABLE'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return recordAndReturn(
            dbEntry,
            context,
            options,
            t0,
            'EXCEPTION',
            'FAIL',
            { error: msg },
            `CanonicalPersistentEvidenceAuthority threw exception: ${msg}`,
            'VERIFIER_EXCEPTION',
            [msg]
          );
        }
      }
    }
  ];
}

/**
 * Executes existing (4) + P0 (8) + P1 (3) = 15 real bindings through `HardAcceptanceGate350`.
 */
export async function executeCombinedGate350Batch(
  baseBindings: Gate350CheckBinding[],
  p0Bindings: Gate350CheckBinding[],
  context: Gate350ExecutionContext,
  p1Options: Omit<Gate350P1BindingOptions, 'onRecord'> = {}
): Promise<Gate350P1BatchResult> {
  const p1Records: P1ExecutorRunRecord[] = [];
  const p1Bindings = createP1Gate350NodeBindings({
    ...p1Options,
    onRecord: (rec) => p1Records.push(rec)
  });

  const combined = [...baseBindings, ...p0Bindings, ...p1Bindings];
  const executionReport = await HardAcceptanceGate350.getInstance().executeWithBindings({
    bindings: combined,
    context
  });

  return {
    executedAt: new Date().toISOString(),
    executionReport,
    p1Records,
    rejectedPseudoVerifiers: REJECTED_PSEUDO_VERIFIERS,
    rejectedP1Stubs: P1_REJECTED_STUB_VERIFIERS
  };
}

/**
 * Returns the complete 53-check inventory reflecting 4 existing + 8 P0 + 3 P1 + 38 unbound.
 */
export function buildUpdated53CheckInventoryAfterP1(): Gate350P1InventoryEntry[] {
  const p0Inventory = buildFullGate350ExecutorInventory();
  const p1Map = new Map(P1_GATE350_EXECUTOR_CATALOG.map(entry => [entry.checkId, entry]));
  const rejectedStubByCheck = new Map<string, P1RejectedStubEntry[]>();
  for (const s of P1_REJECTED_STUB_VERIFIERS) {
    const arr = rejectedStubByCheck.get(s.checkId) ?? [];
    arr.push(s);
    rejectedStubByCheck.set(s.checkId, arr);
  }

  return p0Inventory.map(item => {
    const p1 = p1Map.get(item.checkId);
    if (p1) {
      return {
        ...item,
        bindingStatus: 'P1_BOUND_LOCAL_UNPROVISIONED',
        feasibility: 'EXISTING_LOCAL_BINDING',
        verifierId: p1.verifierId,
        authoritySource: p1.authoritySource,
        externalInfraRequired: p1.externalInfraRequired,
        priority: 'P1',
        knownEngineDefects: p1.knownEngineDefects,
        notes: p1.notes
      };
    }

    const rejected = rejectedStubByCheck.get(item.checkId);
    if (rejected) {
      return {
        ...item,
        bindingStatus: 'UNBOUND',
        feasibility: 'MISSING_REQUIRED_CAPABILITY_OR_INFRA',
        verifierId: 'NONE',
        authoritySource: 'NONE',
        priority: 'EXTERNAL_INFRA_BLOCKED',
        notes: `Rejected candidate stub(s): ${rejected.map(r => `${r.candidateId} (${r.reason})`).join(' | ')}`
      };
    }

    return item;
  });
}

export function getCombinedCatalogSummary(): {
  total: number;
  existing: number;
  p0: number;
  p1: number;
  unbound: number;
  p0CountCheck: number;
} {
  const inv = buildUpdated53CheckInventoryAfterP1();
  return {
    total: inv.length,
    existing: inv.filter(i => i.bindingStatus === 'EXISTING_NODE_VERIFIER_UNPROVISIONED').length,
    p0: inv.filter(i => i.bindingStatus === 'P0_BOUND_LOCAL_UNPROVISIONED').length,
    p1: inv.filter(i => i.bindingStatus === 'P1_BOUND_LOCAL_UNPROVISIONED').length,
    unbound: inv.filter(i => i.bindingStatus === 'UNBOUND').length,
    p0CountCheck: P0_GATE350_EXECUTOR_CATALOG.length
  };
}
