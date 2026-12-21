/**
 * SECP Industrial OS v2 — Gate 350 P0 Critical Real Bindings Adversarial & Regression Suite
 *
 * Mission: SECP-GATE350-CRITICAL-EXECUTOR-IMPLEMENTATION-AND-QUALIFICATION-001
 */

import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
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
  buildFullGate350ExecutorInventory,
  createP0Gate350NodeBindings,
  executeP0Gate350Batch,
  P0_AUTHORIZED_VERIFIER_IDS,
  P0_GATE350_EXECUTOR_CATALOG
} from '../Gate350P0CriticalBindings';
import {
  TrustedProducerAuthority,
  UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY
} from '../../trust/TrustedProducerAuthority';
import { CompetitiveCapabilityMatrixEngine } from '../truth/CompetitiveCapabilityMatrix';
import type { BaselineTruthReportData } from '../../validation/baseline/BaselineTruthTypes';
import type { StructuralAnalysisResults } from '../../structural-physics/StructuralPhysicsTypes';
import type { DeterminismContract, DeterminismEvaluation } from '../../core/DeterminismContract';

const VALID_SHA256 = createHash('sha256').update('secp-gate350-p0-artifact-baseline').digest('hex');

function makeAuthorizedSet(extra: string[] = []): Set<string> {
  return new Set<string>([
    'ProductionTrustRegistry',
    'TamperEvidenceVerifier',
    'EvidenceBus+EvidenceVerifier',
    'EvidenceBus',
    ...P0_AUTHORIZED_VERIFIER_IDS,
    ...extra
  ]);
}

function makeContext(overrides: Partial<Gate350ExecutionContext> = {}): Gate350ExecutionContext {
  return {
    canonicalRevision: 'SECP-REV-GATE350-P0',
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

function makeValidBaselineReport(): BaselineTruthReportData {
  return {
    schemaVersion: '1.0.0',
    generatedAt: '2026-12-20T00:00:00.000Z',
    summary: {
      working: 1,
      failed: 0,
      unproven: 1,
      simulated: 0,
      productionReady: 0
    },
    capabilities: [
      {
        id: 'CAP-1',
        domain: 'CAD',
        capability: 'Geometry',
        status: 'WORKING',
        implementationEvidence: [{ id: 'EV-1', type: 'SOURCE', reference: 'src/engine/cadKernel.ts', description: 'kernel', verified: true }],
        executionEvidence: [],
        testEvidence: [],
        adversarialEvidence: [],
        limitations: ['Local only'],
        confidence: 'MEDIUM',
        provenance: { sourceFiles: ['src/engine/cadKernel.ts'], tests: [], gates: [] },
        timestamp: '2026-12-20T00:00:00.000Z'
      },
      {
        id: 'CAP-2',
        domain: 'HPC',
        capability: 'MPI',
        status: 'UNPROVEN',
        implementationEvidence: [],
        executionEvidence: [],
        testEvidence: [],
        adversarialEvidence: [],
        limitations: ['No cluster'],
        confidence: 'NONE',
        provenance: { sourceFiles: [], tests: [], gates: [] },
        timestamp: '2026-12-20T00:00:00.000Z'
      }
    ],
    criticalFindings: [],
    limitations: ['Unprovisioned production authority'],
    evidenceCoverage: { implementation: 1, execution: 0, tests: 0, adversarial: 0, externalValidation: 0 }
  };
}

function makeValidFeaResults(): StructuralAnalysisResults {
  return {
    partId: 'PART-P0-001',
    nodes: [
      {
        nodeId: 1,
        displacement: { x: 0, y: 0, z: 0 },
        strain: { xx: 0, yy: 0, zz: 0, xy: 0, yz: 0, xz: 0 },
        stress: { xx: 1e6, yy: 0, zz: 0, xy: 0, yz: 0, xz: 0 },
        vonMises: 1e6,
        safetyFactor: 2.5
      },
      {
        nodeId: 2,
        displacement: { x: 1e-4, y: 0, z: 0 },
        strain: { xx: 1e-4, yy: 0, zz: 0, xy: 0, yz: 0, xz: 0 },
        stress: { xx: 2e7, yy: 0, zz: 0, xy: 0, yz: 0, xz: 0 },
        vonMises: 2e7,
        safetyFactor: 2.0
      }
    ],
    maxDisplacement: 1e-4,
    maxStress: 2e7,
    yieldExceeded: false,
    converged: true,
    residualNorm: 1e-7
  };
}

describe('Gate 350 P0 Critical Real Verifier Bindings — Qualification & Adversarial Suite', () => {
  it('maintains exact 53-check inventory breakdown (4 existing + 8 P0 + 41 unbound) with zero pseudo-verifiers', () => {
    const inventory = buildFullGate350ExecutorInventory();
    expect(inventory.length).toBe(53);

    const existing = inventory.filter(i => i.bindingStatus === 'EXISTING_NODE_VERIFIER_UNPROVISIONED');
    const p0Bound = inventory.filter(i => i.bindingStatus === 'P0_BOUND_LOCAL_UNPROVISIONED');
    const unbound = inventory.filter(i => i.bindingStatus === 'UNBOUND');

    expect(existing.length).toBe(4);
    expect(p0Bound.length).toBe(8);
    expect(unbound.length).toBe(41);

    const rejectedIds = new Set(REJECTED_PSEUDO_VERIFIERS.map(v => v.id));
    for (const entry of inventory) {
      expect(rejectedIds.has(entry.verifierId)).toBe(false);
    }
    for (const entry of P0_GATE350_EXECUTOR_CATALOG) {
      expect(entry.canEmitProductionPass).toBe(false);
      expect(rejectedIds.has(entry.verifierId)).toBe(false);
    }
  });

  it('executes all 8 real P0 bindings plus 4 existing bindings honestly without fabricating production PASS', async () => {
    const baseBindings = createRealGate350NodeBindings();
    const detEval: DeterminismEvaluation = {
      componentId: 'SOLVER-A',
      classification: 'DETERMINISTIC',
      verified: true,
      exactMatch: true,
      reproducible: true,
      replayable: true,
      inputsHash: VALID_SHA256,
      configurationHash: VALID_SHA256,
      executionFingerprint: VALID_SHA256,
      differences: [],
      evidence: ['local-run'],
      limitations: ['in-process only']
    };
    const detContract: DeterminismContract = {
      componentId: 'SOLVER-A',
      contractVersion: '1.0',
      level: 'DETERMINISTIC',
      inputsHash: VALID_SHA256,
      configurationHash: VALID_SHA256,
      declaredDependencies: [],
      verified: true,
      reasons: []
    };

    const batch = await executeP0Gate350Batch(baseBindings, makeContext(), {
      baselineReportData: makeValidBaselineReport(),
      determinismEvaluations: [detEval],
      determinismContracts: [detContract],
      feaInput: {
        results: makeValidFeaResults(),
        boundaryConditions: [{ id: 'BC-1', nodeId: 1, type: 'FIXED', constrainedDOFs: [true, true, true] }],
        loads: [{ id: 'LOAD-1', nodeId: 2, forceVector: { x: 1000, y: 0, z: 0 } }]
      },
      claimsSnapshot: CompetitiveCapabilityMatrixEngine.generateSnapshot('SECP-REV-GATE350-P0')
    });

    expect(batch.p0Records.length).toBe(8);
    expect(batch.executionReport.totalChecks).toBe(53);
    expect(batch.executionReport.coverageIntegrity.boundChecks).toBe(12);
    expect(batch.executionReport.coverageIntegrity.missingChecks.length).toBe(41);
    expect(batch.executionReport.coverageIntegrity.complete).toBe(false);
    expect(batch.executionReport.passedChecks).toBe(0);
    expect(batch.executionReport.isProductionAuthoritative).toBe(false);
    expect(batch.executionReport.maturityTier).toBe('LEVEL_0: Architecture Claim');
    expect(batch.executionReport.verdict).toBe('NOT_CERTIFIED');

    for (const rec of batch.p0Records) {
      expect(rec.executionPayloadSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(rec.gate350Status).not.toBe('PASS');
      expect(rec.productionBlocker.length).toBeGreaterThan(0);
    }
  });

  // Scenario 1: Missing executor -> UNPROVEN
  it('adversarial #1: treats missing executor as UNPROVEN and blocks certification', async () => {
    const gate = HardAcceptanceGate350.getInstance();
    const report = await gate.executeWithBindings({
      bindings: [],
      context: makeContext()
    });
    expect(report.unprovenChecks).toBe(53);
    expect(report.passedChecks).toBe(0);
    expect(report.verdict).toBe('NOT_CERTIFIED');
  });

  // Scenario 2: Incorrect executor binding (checkId mismatch) -> INVALID
  it('adversarial #2: rejects mismatched checkId binding as INVALID', async () => {
    const registryItem: Gate350RegistryItem = {
      id: 'PATCH350_CFDQualification',
      name: 'CFD',
      category: 'PHYSICS',
      severity: 'CRITICAL',
      description: 'CFD test'
    };
    const wrongBinding: Gate350CheckBinding = {
      checkId: 'PATCH350_CFDQualification',
      verifierId: 'HardAcceptanceGate070',
      verifierVersion: '1.0.0',
      authoritySource: 'src/engine/cfd3d/solvers/verification/HardAcceptanceGate070.ts',
      isProductionAuthoritative: false,
      execute: (ctx) => ({
        checkId: 'PATCH350_FEAQualification', // mismatch!
        verifierId: 'HardAcceptanceGate070',
        verifierVersion: '1.0.0',
        canonicalRevision: ctx.canonicalRevision,
        artifactHash: ctx.artifactHash,
        status: 'UNPROVEN',
        executedAtMs: Date.now(),
        evidenceDigest: '',
        provenance: 'test',
        details: 'mismatched'
      })
    };

    const report = await HardAcceptanceGate350.getInstance().executeWithBindings({
      bindings: [wrongBinding],
      context: makeContext(),
      registryOverride: [registryItem]
    });
    expect(report.results[0].status).toBe('INVALID');
    expect(report.invalidChecks).toBe(1);
    expect(report.passedChecks).toBe(0);
  });

  // Scenario 3: Invalid / null / malformed / non-finite inputs
  it('adversarial #3: fails closed on null, malformed, missing, and non-finite (NaN/Infinity) inputs', async () => {
    const ctx = makeContext();

    // FEA NaN & Infinity
    const badFea = makeValidFeaResults();
    badFea.nodes[1].displacement.x = Number.NaN;
    badFea.residualNorm = Number.POSITIVE_INFINITY;

    const bindings = createP0Gate350NodeBindings({
      baselineReportData: null,
      determinismEvaluations: null,
      feaInput: { results: badFea },
      claimsSnapshot: { invalid: true } as unknown as ReturnType<typeof CompetitiveCapabilityMatrixEngine.generateSnapshot>
    });

    const baselineRes = await bindings.find(b => b.checkId === 'PATCH350_BaselineIntegrity')!.execute(ctx);
    const detRes = await bindings.find(b => b.checkId === 'PATCH350_DeterministicReproduction')!.execute(ctx);
    const feaRes = await bindings.find(b => b.checkId === 'PATCH350_FEAQualification')!.execute(ctx);
    const claimsRes = await bindings.find(b => b.checkId === 'PATCH350_ClaimsRegistry')!.execute(ctx);

    expect(baselineRes.status).toBe('INVALID');
    expect(detRes.status).toBe('INVALID');
    expect(feaRes.status).toBe('FAIL');
    expect(claimsRes.status).toBe('INVALID');

    // Empty DeterminismGate and missing BaselineTruthGate file -> UNPROVEN
    const missingBindings = createP0Gate350NodeBindings({
      baselineReportPath: 'reports/definitely-does-not-exist-gate350.json',
      determinismEvaluations: [],
      feaInput: undefined
    });
    const missingBaseline = await missingBindings.find(b => b.checkId === 'PATCH350_BaselineIntegrity')!.execute(ctx);
    const emptyDet = await missingBindings.find(b => b.checkId === 'PATCH350_DeterministicReproduction')!.execute(ctx);
    const missingFea = await missingBindings.find(b => b.checkId === 'PATCH350_FEAQualification')!.execute(ctx);

    expect(missingBaseline.status).toBe('UNPROVEN');
    expect(emptyDet.status).toBe('UNPROVEN');
    expect(missingFea.status).toBe('UNPROVEN');
  });

  // Scenario 4: Executor exception -> FAIL
  it('adversarial #4: turns executor exceptions into FAIL (never PASS)', async () => {
    const registryItem: Gate350RegistryItem = {
      id: 'PATCH350_KernelQualification',
      name: 'Kernel',
      category: 'KERNEL',
      severity: 'CRITICAL',
      description: 'Kernel test'
    };
    const throwingBinding: Gate350CheckBinding = {
      checkId: 'PATCH350_KernelQualification',
      verifierId: 'CADKernelQualificationEngine',
      verifierVersion: '2.0.0-PATCH-033',
      authoritySource: 'src/engine/validation/cad-forensics/CADKernelQualificationEngine.ts',
      isProductionAuthoritative: false,
      execute: () => {
        throw new Error('SIMULATED_KERNEL_CRASH');
      }
    };
    const report = await HardAcceptanceGate350.getInstance().executeWithBindings({
      bindings: [throwingBinding],
      context: makeContext(),
      registryOverride: [registryItem]
    });
    expect(report.results[0].status).toBe('FAIL');
    expect(report.failedChecks).toBe(1);
    expect(report.passedChecks).toBe(0);
  });

  // Scenario 5: Fabricated PASS output -> INVALID
  it('adversarial #5: rejects fabricated PASS from non-authoritative binding as INVALID', async () => {
    const registryItem: Gate350RegistryItem = {
      id: 'PATCH350_ClaimsRegistry',
      name: 'Claims',
      category: 'CERTIFICATION',
      severity: 'HIGH',
      description: 'Claims test'
    };
    const fabricatedBinding: Gate350CheckBinding = {
      checkId: 'PATCH350_ClaimsRegistry',
      verifierId: 'CompetitiveCapabilityMatrixGate',
      verifierVersion: 'CMP-188-v1.0',
      authoritySource: 'src/engine/certification/truth/CompetitiveCapabilityMatrix.ts',
      isProductionAuthoritative: false,
      execute: (ctx) => ({
        checkId: 'PATCH350_ClaimsRegistry',
        verifierId: 'CompetitiveCapabilityMatrixGate',
        verifierVersion: 'CMP-188-v1.0',
        canonicalRevision: ctx.canonicalRevision,
        artifactHash: ctx.artifactHash,
        status: 'PASS',
        executedAtMs: Date.now(),
        evidenceDigest: VALID_SHA256,
        provenance: 'fake-pass',
        details: 'fabricated PASS'
      })
    };
    const report = await HardAcceptanceGate350.getInstance().executeWithBindings({
      bindings: [fabricatedBinding],
      context: makeContext(),
      registryOverride: [registryItem]
    });
    expect(report.results[0].status).toBe('INVALID');
    expect(report.passedChecks).toBe(0);
  });

  // Scenario 6 & 7: Integrity-only evidence & TEST_ONLY authority cannot authorize production PASS
  it('adversarial #6 & #7: blocks integrity-only snapshots and TEST_ONLY authority from production PASS', async () => {
    const testAuth = TrustedProducerAuthority.createEphemeralTestAuthority('SECP-TEST-GATE350-P0');
    const claimsSnap = CompetitiveCapabilityMatrixEngine.generateSnapshot('SECP-REV-GATE350-P0');
    const bindings = createP0Gate350NodeBindings({ claimsSnapshot: claimsSnap });
    const claimsBinding = bindings.find(b => b.checkId === 'PATCH350_ClaimsRegistry')!;

    // Integrity-only (no authority)
    const integrityOnlyOut = await claimsBinding.execute(
      makeContext({ trustAuthority: undefined, trustBackendStatus: 'UNAVAILABLE' })
    );
    expect(integrityOnlyOut.status).toBe('UNPROVEN');

    // TEST_ONLY canonical authority
    const testOnlyOut = await claimsBinding.execute(
      makeContext({ trustAuthority: testAuth, trustBackendStatus: 'TEST_ONLY', isProductionAuthoritative: false })
    );
    expect(testOnlyOut.status).toBe('UNPROVEN');

    // TEST_ONLY attempting to claim production authority -> INVALID
    const escalatedOut = await claimsBinding.execute(
      makeContext({ trustAuthority: testAuth, trustBackendStatus: 'TEST_ONLY', isProductionAuthoritative: true })
    );
    expect(escalatedOut.status).toBe('INVALID');
  });

  // Scenario 8: UNPROVEN evidence blocks certification
  it('adversarial #8: keeps UNPROVEN determinism evidence non-passing and blocks certification', async () => {
    const unprovenEval: DeterminismEvaluation = {
      componentId: 'SOLVER-U',
      classification: 'UNPROVEN',
      verified: false,
      exactMatch: false,
      reproducible: false,
      replayable: false,
      inputsHash: VALID_SHA256,
      configurationHash: VALID_SHA256,
      executionFingerprint: VALID_SHA256,
      differences: [],
      evidence: [],
      limitations: ['No replay data']
    };
    const bindings = createP0Gate350NodeBindings({ determinismEvaluations: [unprovenEval] });
    const detBinding = bindings.find(b => b.checkId === 'PATCH350_DeterministicReproduction')!;
    const out = await detBinding.execute(makeContext());
    expect(out.status).toBe('UNPROVEN');
  });

  // Scenario 9: Contradictory verification metadata & spoofed authority -> INVALID
  it('adversarial #9: rejects contradictory metadata and spoofed duck-typed trustAuthority', async () => {
    const spoofedAuthority = {
      getStatus: () => ({
        authorityId: 'SPOOFED',
        environment: 'PRODUCTION',
        backendStatus: 'PROVISIONED',
        isProductionAuthoritative: true
      })
    };
    const bindings = createP0Gate350NodeBindings({
      claimsSnapshot: CompetitiveCapabilityMatrixEngine.generateSnapshot('SECP-REV-GATE350-P0')
    });
    const claimsBinding = bindings.find(b => b.checkId === 'PATCH350_ClaimsRegistry')!;
    const spoofOut = await claimsBinding.execute(
      makeContext({ trustAuthority: spoofedAuthority, trustBackendStatus: 'PROVISIONED', isProductionAuthoritative: true })
    );
    expect(spoofOut.status).toBe('INVALID');

    // Contradictory passed: false with status: 'PASS'
    const registryItem: Gate350RegistryItem = {
      id: 'PATCH350_BaselineIntegrity',
      name: 'Baseline',
      category: 'BASELINE',
      severity: 'CRITICAL',
      description: 'Baseline test'
    };
    const contradictoryBinding: Gate350CheckBinding = {
      checkId: 'PATCH350_BaselineIntegrity',
      verifierId: 'BaselineTruthGate',
      verifierVersion: '1.0.0',
      authoritySource: 'src/engine/validation/baseline/BaselineTruthGate.ts',
      isProductionAuthoritative: false,
      execute: (ctx) => ({
        checkId: 'PATCH350_BaselineIntegrity',
        verifierId: 'BaselineTruthGate',
        verifierVersion: '1.0.0',
        canonicalRevision: ctx.canonicalRevision,
        artifactHash: ctx.artifactHash,
        status: 'PASS',
        passed: false,
        executedAtMs: Date.now(),
        evidenceDigest: VALID_SHA256,
        provenance: 'contradictory',
        details: 'contradictory output'
      })
    };
    const report = await HardAcceptanceGate350.getInstance().executeWithBindings({
      bindings: [contradictoryBinding],
      context: makeContext(),
      registryOverride: [registryItem]
    });
    expect(report.results[0].status).toBe('INVALID');
  });

  // Scenario 10: Evidence substitution (artifactHash mismatch & tampered MatrixSnapshot)
  it('adversarial #10: detects tampered MatrixSnapshot hash and artifactHash substitution', async () => {
    const tamperedSnap = CompetitiveCapabilityMatrixEngine.generateSnapshot('SECP-REV-GATE350-P0');
    const mutableCaps = tamperedSnap.capabilities.map(c => ({ ...c }));
    mutableCaps[0].status = 'PROVEN'; // invalidates cell hash and root hash without recomputing
    const bindings = createP0Gate350NodeBindings({
      claimsSnapshot: { ...tamperedSnap, capabilities: mutableCaps }
    });
    const out = await bindings.find(b => b.checkId === 'PATCH350_ClaimsRegistry')!.execute(makeContext());
    expect(out.status).toBe('FAIL');

    // Artifact hash substitution on gate output
    const registryItem: Gate350RegistryItem = {
      id: 'PATCH350_CFDQualification',
      name: 'CFD',
      category: 'PHYSICS',
      severity: 'CRITICAL',
      description: 'CFD substitution test'
    };
    const substitutedHash = createHash('sha256').update('other-artifact').digest('hex');
    const substitutedBinding: Gate350CheckBinding = {
      checkId: 'PATCH350_CFDQualification',
      verifierId: 'HardAcceptanceGate070',
      verifierVersion: '1.0.0',
      authoritySource: 'src/engine/cfd3d/solvers/verification/HardAcceptanceGate070.ts',
      isProductionAuthoritative: false,
      execute: (ctx) => ({
        checkId: 'PATCH350_CFDQualification',
        verifierId: 'HardAcceptanceGate070',
        verifierVersion: '1.0.0',
        canonicalRevision: ctx.canonicalRevision,
        artifactHash: substitutedHash,
        status: 'PASS',
        executedAtMs: Date.now(),
        evidenceDigest: VALID_SHA256,
        provenance: 'substituted',
        details: 'substituted artifactHash'
      })
    };
    const report = await HardAcceptanceGate350.getInstance().executeWithBindings({
      bindings: [substitutedBinding],
      context: makeContext({ isProductionAuthoritative: undefined }),
      registryOverride: [registryItem]
    });
    expect(report.results[0].status).toBe('INVALID');
  });

  // Scenario 11: Unauthorized executor invocation -> INVALID
  it('adversarial #11: rejects unauthorized verifier invocation as INVALID', async () => {
    const bindings = createP0Gate350NodeBindings();
    const drBinding = bindings.find(b => b.checkId === 'PATCH350_DisasterRecovery')!;
    const out = await drBinding.execute(
      makeContext({ authorizedVerifierIds: new Set(['SomeOtherVerifier']) })
    );
    expect(out.status).toBe('INVALID');
  });

  // Scenario 12: Regression of existing 4 Gate350 bindings
  it('adversarial #12: keeps existing 4 real Node bindings intact, non-authoritative, and UNPROVEN', async () => {
    const baseBindings = createRealGate350NodeBindings();
    expect(baseBindings.length).toBe(4);
    for (const binding of baseBindings) {
      expect(binding.isProductionAuthoritative).toBe(false);
    }

    const report = await HardAcceptanceGate350.getInstance().executeWithBindings({
      bindings: baseBindings,
      context: makeContext()
    });
    expect(report.coverageIntegrity.boundChecks).toBe(4);
    expect(report.coverageIntegrity.missingChecks.length).toBe(49);
    expect(report.passedChecks).toBe(0);
    expect(report.verdict).toBe('NOT_CERTIFIED');
    expect(report.maturityTier).toBe('LEVEL_0: Architecture Claim');
  });
});
