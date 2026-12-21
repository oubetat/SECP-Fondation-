/**
 * SECP Industrial OS v2 — Gate 350 P1 Real Verifier Bindings Adversarial & Qualification Suite
 *
 * Mission: SECP-GATE350-P1-REAL-BINDINGS-ADVERSARIAL-QUALIFICATION-COMPLETION-001
 *
 * Expanded to 17 independently identifiable `it()` test cases:
 *  - Inventory & stub-rejection contract check
 *  - Combined 15-binding live execution check (4 existing + 8 P0 + 3 P1)
 *  - All 14 required independent adversarial & regression tests (#1–#14)
 *  - BackupIntegrityEngine root-cause defect proof (non-repairing diagnostic assertion)
 */

import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  HardAcceptanceGate350,
  type Gate350CheckBinding,
  type Gate350ExecutionContext,
  type Gate350RegistryItem
} from '../HardAcceptanceGate350';
import {
  createRealGate350NodeBindings,
  REJECTED_PSEUDO_VERIFIERS
} from '../Gate350RealNodeBindings';
import {
  createP0Gate350NodeBindings,
  P0_AUTHORIZED_VERIFIER_IDS
} from '../Gate350P0CriticalBindings';
import {
  buildUpdated53CheckInventoryAfterP1,
  createP1Gate350NodeBindings,
  executeCombinedGate350Batch,
  getCombinedCatalogSummary,
  P1_AUTHORIZED_VERIFIER_IDS,
  P1_GATE350_EXECUTOR_CATALOG,
  P1_REJECTED_STUB_VERIFIERS
} from '../Gate350P1RealBindings';
import {
  TrustedProducerAuthority,
  UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY
} from '../../trust/TrustedProducerAuthority';
import { AP242TestFixtures } from '../../interop/AP242TestFixtures';
import { CanonicalPersistentEvidenceAuthority } from '../../industrial-os/evidence-bus/CanonicalPersistentEvidenceAuthority';
import { EvidenceEnvelopeFactory } from '../../industrial-os/evidence-bus/EvidenceEnvelopeFactory';
import { BackupIntegrityEngine } from '../../production-continuity/BackupIntegrityEngine';

const VALID_SHA256 = createHash('sha256').update('secp-gate350-p1-artifact').digest('hex');

function makeAuthorizedSet(): Set<string> {
  return new Set<string>([
    'ProductionTrustRegistry',
    'TamperEvidenceVerifier',
    'EvidenceBus+EvidenceVerifier',
    'EvidenceBus',
    ...P0_AUTHORIZED_VERIFIER_IDS,
    ...P1_AUTHORIZED_VERIFIER_IDS
  ]);
}

function makeContext(overrides: Partial<Gate350ExecutionContext> = {}): Gate350ExecutionContext {
  return {
    canonicalRevision: 'SECP-REV-GATE350-P1',
    artifactHash: VALID_SHA256,
    evaluatedAtMs: Date.now(),
    maxEvidenceAgeMs: 60_000,
    authorizedVerifierIds: makeAuthorizedSet(),
    hasValidTrustVerification: false,
    trustAuthority: UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY,
    trustBackendStatus: 'UNAVAILABLE',
    isProductionAuthoritative: false,
    openCriticalRisksCount: 0,
    ...overrides
  };
}

describe('Gate 350 P1 Real Verifier Bindings — Adversarial Qualification Suite (17 cases)', () => {
  it('maintains exact 53-check inventory (4 existing + 8 P0 + 3 P1 + 38 unbound) and rejects BackupIntegrityEngine stub', () => {
    const summary = getCombinedCatalogSummary();
    expect(summary.total).toBe(53);
    expect(summary.existing).toBe(4);
    expect(summary.p0).toBe(8);
    expect(summary.p1).toBe(3);
    expect(summary.unbound).toBe(38);

    const inventory = buildUpdated53CheckInventoryAfterP1();
    const backup = inventory.find(i => i.checkId === 'PATCH350_BackupRestore')!;
    expect(backup.bindingStatus).toBe('UNBOUND');
    expect(backup.verifierId).toBe('NONE');
    expect(P1_REJECTED_STUB_VERIFIERS.some(s => s.candidateId === 'BackupIntegrityEngine')).toBe(true);
    expect(P1_REJECTED_STUB_VERIFIERS.some(s => s.candidateId === 'RestoreVerificationEngine')).toBe(true);

    const rejectedIds = new Set([
      ...REJECTED_PSEUDO_VERIFIERS.map(r => r.id),
      ...P1_REJECTED_STUB_VERIFIERS.map(r => r.candidateId)
    ]);
    for (const entry of inventory) {
      expect(rejectedIds.has(entry.verifierId)).toBe(false);
    }
    for (const entry of P1_GATE350_EXECUTOR_CATALOG) {
      expect(entry.canEmitProductionPass).toBe(false);
    }
  });

  it('executes combined 15 bindings (4 existing + 8 P0 + 3 P1) without fabricating production PASS', async () => {
    const batch = await executeCombinedGate350Batch(
      createRealGate350NodeBindings(),
      createP0Gate350NodeBindings(),
      makeContext(),
      {
        camInput: { benchmarkId: 'BENCHMARK_A', machineId: 'HERMLE_C42U_AC' },
        ap242Model: AP242TestFixtures.getFixtureA()
      }
    );

    expect(batch.p1Records.length).toBe(3);
    expect(batch.executionReport.coverageIntegrity.boundChecks).toBe(15);
    expect(batch.executionReport.coverageIntegrity.missingChecks.length).toBe(38);
    expect(batch.executionReport.coverageIntegrity.complete).toBe(false);
    expect(batch.executionReport.passedChecks).toBe(0);
    expect(batch.executionReport.isProductionAuthoritative).toBe(false);
    expect(batch.executionReport.maturityTier).toBe('LEVEL_0: Architecture Claim');
    expect(batch.executionReport.verdict).toBe('NOT_CERTIFIED');

    for (const rec of batch.p1Records) {
      expect(rec.executionPayloadSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(rec.gate350Status).not.toBe('PASS');
      expect(rec.knownEngineDefects.length).toBeGreaterThan(0);
    }
  });

  // #1: Missing executor
  it('adversarial #1: missing executor leaves all 53 mandatory checks UNPROVEN and NOT_CERTIFIED', async () => {
    const report = await HardAcceptanceGate350.getInstance().executeWithBindings({
      bindings: [],
      context: makeContext()
    });
    expect(report.coverageIntegrity.boundChecks).toBe(0);
    expect(report.unprovenChecks).toBe(53);
    expect(report.passedChecks).toBe(0);
    expect(report.verdict).toBe('NOT_CERTIFIED');
  });

  // #2: Missing canonical inputs
  it('adversarial #2: missing canonical inputs return UNPROVEN without fabricating fixtures or directories', async () => {
    const missingDir = path.join(os.tmpdir(), `secp-nonexistent-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    expect(fs.existsSync(missingDir)).toBe(false);

    const records: string[] = [];
    const bindings = createP1Gate350NodeBindings({
      ap242Model: undefined,
      databaseStorageDir: missingDir,
      onRecord: r => records.push(`${r.checkId}:${r.localExecutionOutcome}`)
    });
    const ctx = makeContext();

    const interopOut = await bindings.find(b => b.checkId === 'PATCH350_InteroperabilityQualification')!.execute(ctx);
    const dbOut = await bindings.find(b => b.checkId === 'PATCH350_DatabaseQualification')!.execute(ctx);

    expect(interopOut.status).toBe('UNPROVEN');
    expect(dbOut.status).toBe('UNPROVEN');
    expect(records).toContain('PATCH350_InteroperabilityQualification:INPUT_MISSING');
    expect(records).toContain('PATCH350_DatabaseQualification:INPUT_MISSING');
    expect(fs.existsSync(missingDir)).toBe(false);
  });

  // #3: Wrong check ID
  it('adversarial #3: rejects wrong checkId binding mismatch as INVALID', async () => {
    const regItem: Gate350RegistryItem = {
      id: 'PATCH350_CAMQualification',
      name: 'CAM',
      category: 'MANUFACTURING',
      severity: 'CRITICAL',
      description: 'CAM checkId mismatch test'
    };
    const wrongBinding: Gate350CheckBinding = {
      checkId: 'PATCH350_CAMQualification',
      verifierId: 'FiveAxisKinematicsEngine+KinematicValidator',
      verifierVersion: 'PATCH-258',
      authoritySource: 'src/engine/cam/fiveaxis/FiveAxisKinematicsEngine.ts',
      isProductionAuthoritative: false,
      execute: (c) => ({
        checkId: 'PATCH350_InteroperabilityQualification',
        verifierId: 'FiveAxisKinematicsEngine+KinematicValidator',
        verifierVersion: 'PATCH-258',
        canonicalRevision: c.canonicalRevision,
        artifactHash: c.artifactHash,
        status: 'UNPROVEN',
        executedAtMs: Date.now(),
        evidenceDigest: '',
        provenance: 'mismatch',
        details: 'mismatch'
      })
    };
    const report = await HardAcceptanceGate350.getInstance().executeWithBindings({
      bindings: [wrongBinding],
      context: makeContext(),
      registryOverride: [regItem]
    });
    expect(report.results[0].status).toBe('INVALID');
    expect(report.passedChecks).toBe(0);
  });

  // #4: Unauthorized invocation
  it('adversarial #4: rejects unauthorized verifier invocation across all P1 bindings as INVALID', async () => {
    const ctx = makeContext({ authorizedVerifierIds: new Set(['OnlyOtherVerifier']) });
    const bindings = createP1Gate350NodeBindings();
    for (const b of bindings) {
      const out = await b.execute(ctx);
      expect(out.status).toBe('INVALID');
    }
  });

  // #5: Null and malformed inputs
  it('adversarial #5: rejects null, empty, unknown benchmark/machine, and malformed inputs as INVALID', async () => {
    const ctx = makeContext();

    const nullBindings = createP1Gate350NodeBindings({
      camInput: null,
      ap242Model: null,
      databaseStorageDir: null
    });
    expect((await nullBindings.find(b => b.checkId === 'PATCH350_CAMQualification')!.execute(ctx)).status).toBe('INVALID');
    expect((await nullBindings.find(b => b.checkId === 'PATCH350_InteroperabilityQualification')!.execute(ctx)).status).toBe('INVALID');
    expect((await nullBindings.find(b => b.checkId === 'PATCH350_DatabaseQualification')!.execute(ctx)).status).toBe('INVALID');

    const badBindings = createP1Gate350NodeBindings({
      camInput: { benchmarkId: 'BENCHMARK_UNKNOWN', machineId: 'FAKE_MACHINE_999' },
      ap242Model: { malformed: true } as unknown as ReturnType<typeof AP242TestFixtures.getFixtureA>,
      databaseStorageDir: '   '
    });
    expect((await badBindings.find(b => b.checkId === 'PATCH350_CAMQualification')!.execute(ctx)).status).toBe('INVALID');
    expect((await badBindings.find(b => b.checkId === 'PATCH350_InteroperabilityQualification')!.execute(ctx)).status).toBe('INVALID');
    expect((await badBindings.find(b => b.checkId === 'PATCH350_DatabaseQualification')!.execute(ctx)).status).toBe('INVALID');
  });

  // #6: NaN and Infinity
  it('adversarial #6: rejects NaN and Infinity numeric fields in AP242SemanticModel as INVALID', async () => {
    const ctx = makeContext();
    const nanModel = AP242TestFixtures.getFixtureA();
    nanModel.solids[0].volumeMm3 = Number.NaN;

    const infModel = AP242TestFixtures.getFixtureA();
    infModel.dimensions[0].nominalValue = Number.POSITIVE_INFINITY;

    const nanOut = await createP1Gate350NodeBindings({ ap242Model: nanModel })
      .find(b => b.checkId === 'PATCH350_InteroperabilityQualification')!.execute(ctx);
    const infOut = await createP1Gate350NodeBindings({ ap242Model: infModel })
      .find(b => b.checkId === 'PATCH350_InteroperabilityQualification')!.execute(ctx);

    expect(nanOut.status).toBe('INVALID');
    expect(infOut.status).toBe('INVALID');
  });

  // #7: Exception during verifier execution
  it('adversarial #7: turns verifier exceptions into FAIL and never PASS', async () => {
    const regItem: Gate350RegistryItem = {
      id: 'PATCH350_CAMQualification',
      name: 'CAM',
      category: 'MANUFACTURING',
      severity: 'CRITICAL',
      description: 'CAM exception test'
    };
    const throwingBinding: Gate350CheckBinding = {
      checkId: 'PATCH350_CAMQualification',
      verifierId: 'FiveAxisKinematicsEngine+KinematicValidator',
      verifierVersion: 'PATCH-258',
      authoritySource: 'src/engine/cam/fiveaxis/FiveAxisKinematicsEngine.ts',
      isProductionAuthoritative: false,
      execute: () => { throw new Error('SIMULATED_CAM_CRASH'); }
    };
    const failReport = await HardAcceptanceGate350.getInstance().executeWithBindings({
      bindings: [throwingBinding],
      context: makeContext(),
      registryOverride: [regItem]
    });
    expect(failReport.results[0].status).toBe('FAIL');
    expect(failReport.failedChecks).toBe(1);
    expect(failReport.passedChecks).toBe(0);
  });

  // #8: Fabricated PASS from an untrusted result
  it('adversarial #8: rejects fabricated PASS output from non-authoritative binding as INVALID', async () => {
    const regItem: Gate350RegistryItem = {
      id: 'PATCH350_CAMQualification',
      name: 'CAM',
      category: 'MANUFACTURING',
      severity: 'CRITICAL',
      description: 'CAM fabricated PASS test'
    };
    const fabricatedBinding: Gate350CheckBinding = {
      checkId: 'PATCH350_CAMQualification',
      verifierId: 'FiveAxisKinematicsEngine+KinematicValidator',
      verifierVersion: 'PATCH-258',
      authoritySource: 'src/engine/cam/fiveaxis/FiveAxisKinematicsEngine.ts',
      isProductionAuthoritative: false,
      execute: (ctx) => ({
        checkId: 'PATCH350_CAMQualification',
        verifierId: 'FiveAxisKinematicsEngine+KinematicValidator',
        verifierVersion: 'PATCH-258',
        canonicalRevision: ctx.canonicalRevision,
        artifactHash: ctx.artifactHash,
        status: 'PASS',
        executedAtMs: Date.now(),
        evidenceDigest: VALID_SHA256,
        provenance: 'fake',
        details: 'fabricated PASS'
      })
    };
    const invalidReport = await HardAcceptanceGate350.getInstance().executeWithBindings({
      bindings: [fabricatedBinding],
      context: makeContext(),
      registryOverride: [regItem]
    });
    expect(invalidReport.results[0].status).toBe('INVALID');
    expect(invalidReport.passedChecks).toBe(0);
  });

  // #9: TEST_ONLY authority
  it('adversarial #9: keeps TEST_ONLY authority UNPROVEN and rejects escalation to production as INVALID', async () => {
    const testAuth = TrustedProducerAuthority.createEphemeralTestAuthority('SECP-TEST-P1');
    const camBinding = createP1Gate350NodeBindings({
      camInput: { benchmarkId: 'BENCHMARK_A', machineId: 'HERMLE_C42U_AC' }
    }).find(b => b.checkId === 'PATCH350_CAMQualification')!;

    const testOut = await camBinding.execute(makeContext({
      trustAuthority: testAuth,
      trustBackendStatus: 'TEST_ONLY',
      isProductionAuthoritative: false
    }));
    expect(testOut.status).toBe('UNPROVEN');

    const escOut = await camBinding.execute(makeContext({
      trustAuthority: testAuth,
      trustBackendStatus: 'TEST_ONLY',
      isProductionAuthoritative: true
    }));
    expect(escOut.status).toBe('INVALID');
  });

  // #10: Integrity-only evidence
  it('adversarial #10: keeps integrity-only execution (no trust authority) UNPROVEN and non-authoritative', async () => {
    const camBinding = createP1Gate350NodeBindings({
      camInput: { benchmarkId: 'BENCHMARK_A', machineId: 'HERMLE_C42U_AC' }
    }).find(b => b.checkId === 'PATCH350_CAMQualification')!;

    const integrityOnlyOut = await camBinding.execute(makeContext({
      trustAuthority: undefined,
      trustBackendStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false
    }));
    expect(integrityOnlyOut.status).toBe('UNPROVEN');
    expect(integrityOnlyOut.evidenceDigest).toBe('');
  });

  // #11: Contradictory trust metadata
  it('adversarial #11: rejects spoofed duck-typed trustAuthority and contradictory trustBackendStatus as INVALID', async () => {
    const camBinding = createP1Gate350NodeBindings({
      camInput: { benchmarkId: 'BENCHMARK_A', machineId: 'HERMLE_C42U_AC' }
    }).find(b => b.checkId === 'PATCH350_CAMQualification')!;

    const spoofed = {
      getStatus: () => ({
        authorityId: 'SPOOF',
        environment: 'PRODUCTION',
        backendStatus: 'PROVISIONED',
        isProductionAuthoritative: true
      })
    };
    const spoofOut = await camBinding.execute(makeContext({
      trustAuthority: spoofed,
      trustBackendStatus: 'PROVISIONED',
      isProductionAuthoritative: true
    }));
    expect(spoofOut.status).toBe('INVALID');

    const contraOut = await camBinding.execute(makeContext({
      trustAuthority: UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY,
      trustBackendStatus: 'PROVISIONED',
      isProductionAuthoritative: false
    }));
    expect(contraOut.status).toBe('INVALID');
  });

  // #12: Evidence substitution or artifactHash mismatch
  it('adversarial #12: rejects artifactHash substitution and detects corrupted local persistence index', async () => {
    const regItem: Gate350RegistryItem = {
      id: 'PATCH350_InteroperabilityQualification',
      name: 'Interop',
      category: 'KERNEL',
      severity: 'CRITICAL',
      description: 'Interop substitution'
    };
    const subHash = createHash('sha256').update('substituted').digest('hex');
    const subBinding: Gate350CheckBinding = {
      checkId: 'PATCH350_InteroperabilityQualification',
      verifierId: 'SECP080AP242VerificationEngine',
      verifierVersion: 'PATCH-SECP-080',
      authoritySource: 'src/engine/validation/SECP080AP242VerificationEngine.ts',
      isProductionAuthoritative: false,
      execute: (ctx) => ({
        checkId: 'PATCH350_InteroperabilityQualification',
        verifierId: 'SECP080AP242VerificationEngine',
        verifierVersion: 'PATCH-SECP-080',
        canonicalRevision: ctx.canonicalRevision,
        artifactHash: subHash,
        status: 'PASS',
        executedAtMs: Date.now(),
        evidenceDigest: VALID_SHA256,
        provenance: 'sub',
        details: 'substituted artifactHash'
      })
    };
    const subReport = await HardAcceptanceGate350.getInstance().executeWithBindings({
      bindings: [subBinding],
      context: makeContext({ isProductionAuthoritative: undefined }),
      registryOverride: [regItem]
    });
    expect(subReport.results[0].status).toBe('INVALID');

    // Also prove corrupted index.json on disk yields FAIL
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secp-p1-tamper-'));
    try {
      const auth = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
      const env = EvidenceEnvelopeFactory.createEnvelope({
        evidenceId: 'EVID-P1-TAMPER-001',
        evidenceType: 'SECURITY_EVIDENCE',
        sourceCapability: 'capability:security.auditor',
        sourceOperation: 'p1_tamper_test',
        payload: { ok: true }
      }, 1, 1);
      expect(auth.persist({
        envelope: env,
        binding: { canonicalRevision: 'REV-P1-TEST', canonicalArtifactHash: VALID_SHA256 }
      }).ok).toBe(true);
      fs.writeFileSync(path.join(tmpDir, 'index.json'), '{CORRUPTED_JSON', 'utf8');
      const corruptOut = await createP1Gate350NodeBindings({ databaseStorageDir: tmpDir })
        .find(b => b.checkId === 'PATCH350_DatabaseQualification')!.execute(makeContext());
      expect(corruptOut.status).toBe('FAIL');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // #13: Partial result promotion to PASS
  it('adversarial #13: never promotes partial local DB append-only subset to LOCAL_PASS or PASS', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secp-p1-partial-'));
    try {
      const auth = new CanonicalPersistentEvidenceAuthority({ storageDir: tmpDir });
      const env = EvidenceEnvelopeFactory.createEnvelope({
        evidenceId: 'EVID-P1-PARTIAL-001',
        evidenceType: 'SECURITY_EVIDENCE',
        sourceCapability: 'capability:security.auditor',
        sourceOperation: 'p1_partial_test',
        payload: { subsetOnly: true }
      }, 1, 1);
      expect(auth.persist({
        envelope: env,
        binding: { canonicalRevision: 'REV-P1-PARTIAL', canonicalArtifactHash: VALID_SHA256 }
      }).ok).toBe(true);

      const records: string[] = [];
      const out = await createP1Gate350NodeBindings({
        databaseStorageDir: tmpDir,
        onRecord: r => records.push(r.localExecutionOutcome)
      }).find(b => b.checkId === 'PATCH350_DatabaseQualification')!.execute(makeContext());

      expect(records[0]).toBe('LOCAL_UNPROVEN');
      expect(out.status).toBe('UNPROVEN');
      expect(out.details).toContain('externalDatabaseConfigured=false');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // #14: Regression of existing Gate350 bindings
  it('adversarial #14: preserves all 4 existing base bindings and 8 P0 bindings as non-authoritative', () => {
    const base = createRealGate350NodeBindings();
    const p0 = createP0Gate350NodeBindings();
    expect(base.length).toBe(4);
    expect(p0.length).toBe(8);
    for (const b of [...base, ...p0]) {
      expect(b.isProductionAuthoritative).toBe(false);
    }
  });

  // Updated post-remediation check: prefix-only sig-bak- defect is now rejected while PATCH350_BackupRestore remains UNBOUND pending production PKI/vault
  it('rejects legacy BackupIntegrityEngine prefix-only signature while keeping PATCH350_BackupRestore UNBOUND', () => {
    const acceptedForged = BackupIntegrityEngine.verifyBackup({
      backupId: 'bak-diag',
      timestamp: '2026-12-20T00:00:00.000Z',
      snapshotHash: 'abc',
      integritySignature: 'sig-bak-WRONG_HASH',
      isVerified: true
    });
    expect(acceptedForged).toBe(false);
    expect(buildUpdated53CheckInventoryAfterP1().find(i => i.checkId === 'PATCH350_BackupRestore')!.bindingStatus).toBe('UNBOUND');
  });
});
