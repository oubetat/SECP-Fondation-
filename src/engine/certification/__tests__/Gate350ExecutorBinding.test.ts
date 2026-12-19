/**
 * SECP Industrial OS v2 — Gate 350 Executor Binding Tests
 * Mission: SECP-PRODUCTION-GATE350-REAL-EXECUTOR-BINDING-001
 *
 * NOTE:
 * - Section A executes the REAL repository fail-closed verifiers via createRealGate350NodeBindings().
 * - Section B contains ISOLATED CONTRACT-LEVEL ADVERSARIAL TESTS using local test doubles
 *   strictly to prove Gate 350 rejects bad/forged/incomplete verifier outputs.
 *   These test doubles are NOT production verification evidence.
 */

import { describe, it, expect } from 'vitest';
import {
  HardAcceptanceGate350,
  Gate350CheckBinding,
  Gate350ExecutionContext,
  Gate350RegistryItem,
  Gate350VerifierOutput
} from '../HardAcceptanceGate350';
import { createRealGate350NodeBindings, REJECTED_PSEUDO_VERIFIERS } from '../Gate350RealNodeBindings';
import {
  CertificationMaturityLevel,
  ProductionCertificationVerdict
} from '../SECPProductionCertificationTypes';

const CONTRACT_DIGEST = 'a'.repeat(64);
const CONTRACT_REV = 'CONTRACT-TEST-REV-001';
const CONTRACT_HASH = 'b'.repeat(64);
const CONTRACT_VERIFIER_ID = 'ISOLATED-CONTRACT-TEST-DOUBLE';

const SINGLE_CHECK_REGISTRY: Gate350RegistryItem[] = [
  {
    id: 'CONTRACT_CHECK_01',
    name: 'Isolated Contract Check 01',
    category: 'BASELINE',
    severity: 'CRITICAL',
    description: 'Isolated test-only contract check.'
  }
];

function makeContext(overrides?: Partial<Gate350ExecutionContext>): Gate350ExecutionContext {
  return {
    canonicalRevision: CONTRACT_REV,
    artifactHash: CONTRACT_HASH,
    evaluatedAtMs: 1_700_000_000_000,
    maxEvidenceAgeMs: 60_000,
    authorizedVerifierIds: new Set([CONTRACT_VERIFIER_ID]),
    hasValidTrustVerification: true,
    openCriticalRisksCount: 0,
    defaultTimeoutMs: 200,
    ...overrides
  };
}

function makeOutput(overrides?: Partial<Gate350VerifierOutput>): Gate350VerifierOutput {
  return {
    checkId: 'CONTRACT_CHECK_01',
    verifierId: CONTRACT_VERIFIER_ID,
    verifierVersion: '1.0.0',
    canonicalRevision: CONTRACT_REV,
    artifactHash: CONTRACT_HASH,
    status: 'PASS',
    executedAtMs: 1_700_000_000_000 - 1_000,
    evidenceDigest: CONTRACT_DIGEST,
    provenance: 'isolated-contract-test-double',
    details: 'Contract test output',
    ...overrides
  };
}

function makeBinding(
  fn: Gate350CheckBinding['execute'],
  overrides?: Partial<Gate350CheckBinding>
): Gate350CheckBinding {
  return {
    checkId: 'CONTRACT_CHECK_01',
    verifierId: CONTRACT_VERIFIER_ID,
    verifierVersion: '1.0.0',
    authoritySource: 'isolated-contract-test',
    isProductionAuthoritative: true,
    execute: fn,
    ...overrides
  };
}

describe('Section A: Real Gate 350 Node verifier bindings (no mocks, no fabricated PASS)', () => {
  it('binds only to real non-stub fail-closed verifiers and explicitly excludes pseudo-gates 347/348/349/084', () => {
    const gate = HardAcceptanceGate350.getInstance();
    const catalog = gate.getBindingCatalog();
    const bindings = createRealGate350NodeBindings();

    expect(catalog.length).toBe(53);
    expect(bindings.length).toBe(4);
    expect(catalog.filter(c => c.bindingStatus === 'NODE_VERIFIER_UNPROVISIONED').length).toBe(4);
    expect(catalog.filter(c => c.bindingStatus === 'UNBOUND').length).toBe(49);

    for (const pseudo of REJECTED_PSEUDO_VERIFIERS) {
      expect(bindings.some(b => b.authoritySource === pseudo.path || b.verifierId.includes(pseudo.id))).toBe(false);
    }
  });

  it('executes the 4 real Node verifiers and fails closed to NOT_CERTIFIED / LEVEL_0 / UNPROVEN', async () => {
    const gate = HardAcceptanceGate350.getInstance();
    const bindings = createRealGate350NodeBindings();
    const report = await gate.executeWithBindings({
      bindings,
      context: {
        canonicalRevision: 'UNAVAILABLE',
        artifactHash: 'UNAVAILABLE',
        evaluatedAtMs: Date.now(),
        maxEvidenceAgeMs: 60_000,
        authorizedVerifierIds: new Set(bindings.map(b => b.verifierId)),
        hasValidTrustVerification: false,
        openCriticalRisksCount: 2
      }
    });

    expect(report.passed).toBe(false);
    expect(report.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
    expect(report.maturityTier).toBe(CertificationMaturityLevel.LEVEL_0);
    expect(report.totalChecks).toBe(53);
    expect(report.coverageIntegrity.boundChecks).toBe(4);
    expect(report.coverageIntegrity.executedChecks).toBe(4);
    expect(report.coverageIntegrity.missingChecks.length).toBe(49);
    expect(report.coverageIntegrity.complete).toBe(false);
    expect(report.passedChecks).toBe(0);
    expect(report.failedChecks).toBe(0);
    expect(report.invalidChecks).toBe(0);
    expect(report.unprovenChecks).toBe(53);
    expect(report.persistenceStatus).toBe('UNAVAILABLE');
    expect(report.manifest.persistenceStatus).toBe('UNAVAILABLE');
  });
});

describe('Section B: Isolated contract-level adversarial tests (17 mandatory failure modes)', () => {
  const gate = HardAcceptanceGate350.getInstance();

  it('1. Missing verifier fails closed as UNPROVEN', async () => {
    const report = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [],
      context: makeContext()
    });
    expect(report.passed).toBe(false);
    expect(report.results[0].status).toBe('UNPROVEN');
    expect(report.unprovenChecks).toBe(1);
    expect(report.coverageIntegrity.missingChecks).toEqual(['CONTRACT_CHECK_01']);
  });

  it('2. Verifier returning UNPROVEN remains UNPROVEN and blocks certification', async () => {
    const report = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput({ status: 'UNPROVEN' }))],
      context: makeContext()
    });
    expect(report.passed).toBe(false);
    expect(report.results[0].status).toBe('UNPROVEN');
    expect(report.results[0].evidenceDigest).toBe('');
    expect(report.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
  });

  it('3. Verifier returning FAIL remains FAIL and blocks certification', async () => {
    const report = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput({ status: 'FAIL' }))],
      context: makeContext()
    });
    expect(report.passed).toBe(false);
    expect(report.failedChecks).toBe(1);
    expect(report.results[0].status).toBe('FAIL');
    expect(report.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
  });

  it('4. Verifier throwing an exception fails closed as FAIL (never PASS)', async () => {
    const report = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => { throw new Error('BOOM_VERIFIER_CRASH'); })],
      context: makeContext()
    });
    expect(report.passed).toBe(false);
    expect(report.failedChecks).toBe(1);
    expect(report.results[0].status).toBe('FAIL');
    expect(report.results[0].details).toContain('BOOM_VERIFIER_CRASH');
  });

  it('5. Verifier timeout fails closed as UNPROVEN (never PASS)', async () => {
    const report = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(
        () => new Promise(resolve => setTimeout(() => resolve(makeOutput()), 200)),
        { timeoutMs: 20 }
      )],
      context: makeContext()
    });
    expect(report.passed).toBe(false);
    expect(report.unprovenChecks).toBe(1);
    expect(report.results[0].status).toBe('UNPROVEN');
    expect(report.results[0].details).toContain('VERIFIER_TIMEOUT');
    expect(report.coverageIntegrity.complete).toBe(false);
  });

  it('6. Missing evidenceDigest rejects PASS as UNPROVEN', async () => {
    const report = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput({ evidenceDigest: '' }))],
      context: makeContext()
    });
    expect(report.passed).toBe(false);
    expect(report.unprovenChecks).toBe(1);
    expect(report.results[0].status).toBe('UNPROVEN');
  });

  it('7. Revision mismatch rejects PASS as INVALID', async () => {
    const report = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput({ canonicalRevision: 'WRONG-REV' }))],
      context: makeContext()
    });
    expect(report.passed).toBe(false);
    expect(report.invalidChecks).toBe(1);
    expect(report.results[0].status).toBe('INVALID');
  });

  it('8. Artifact hash mismatch rejects PASS as INVALID', async () => {
    const report = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput({ artifactHash: 'f'.repeat(64) }))],
      context: makeContext()
    });
    expect(report.passed).toBe(false);
    expect(report.invalidChecks).toBe(1);
    expect(report.results[0].status).toBe('INVALID');
  });

  it('9. Stale evidence rejects PASS as UNPROVEN', async () => {
    const report = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput({ executedAtMs: 1_700_000_000_000 - 120_000 }))],
      context: makeContext({ maxEvidenceAgeMs: 60_000 })
    });
    expect(report.passed).toBe(false);
    expect(report.unprovenChecks).toBe(1);
    expect(report.results[0].status).toBe('UNPROVEN');
    expect(report.results[0].details).toContain('Stale evidence');
  });

  it('10. Duplicate check identifiers mark INVALID and invalidate coverageIntegrity', async () => {
    const duplicateRegistry: Gate350RegistryItem[] = [
      SINGLE_CHECK_REGISTRY[0],
      { ...SINGLE_CHECK_REGISTRY[0] }
    ];
    const report = await gate.executeWithBindings({
      registryOverride: duplicateRegistry,
      bindings: [makeBinding(() => makeOutput())],
      context: makeContext()
    });
    expect(report.passed).toBe(false);
    expect(report.coverageIntegrity.valid).toBe(false);
    expect(report.coverageIntegrity.duplicateCheckIds).toContain('CONTRACT_CHECK_01');
    expect(report.invalidChecks).toBe(2);
  });

  it('11. Mandatory check omitted from execution stays UNPROVEN and incomplete', async () => {
    const twoChecks: Gate350RegistryItem[] = [
      SINGLE_CHECK_REGISTRY[0],
      {
        id: 'CONTRACT_CHECK_02',
        name: 'Isolated Contract Check 02',
        category: 'SECURITY',
        severity: 'CRITICAL',
        description: 'Second isolated check.'
      }
    ];
    const report = await gate.executeWithBindings({
      registryOverride: twoChecks,
      bindings: [makeBinding(() => makeOutput())],
      context: makeContext()
    });
    expect(report.passed).toBe(false);
    expect(report.passedChecks).toBe(1);
    expect(report.unprovenChecks).toBe(1);
    expect(report.coverageIntegrity.complete).toBe(false);
    expect(report.coverageIntegrity.missingChecks).toEqual(['CONTRACT_CHECK_02']);
  });

  it('12. Unauthorized verifier identity rejects PASS as INVALID', async () => {
    const report = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput({ verifierId: 'ROGUE-VERIFIER' }), { verifierId: 'ROGUE-VERIFIER' })],
      context: makeContext({ authorizedVerifierIds: new Set([CONTRACT_VERIFIER_ID]) })
    });
    expect(report.passed).toBe(false);
    expect(report.invalidChecks).toBe(1);
    expect(report.results[0].status).toBe('INVALID');
  });

  it('13. Forged PASS result (non-authoritative verifier / malformed digest / future timestamp) rejected as INVALID', async () => {
    const nonAuth = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput(), { isProductionAuthoritative: false })],
      context: makeContext()
    });
    expect(nonAuth.passed).toBe(false);
    expect(nonAuth.results[0].status).toBe('INVALID');

    const badDigest = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput({ evidenceDigest: 'not-a-sha256-hash' }))],
      context: makeContext()
    });
    expect(badDigest.passed).toBe(false);
    expect(badDigest.results[0].status).toBe('INVALID');

    const futureTs = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput({ executedAtMs: 1_700_000_000_000 + 60_000 }))],
      context: makeContext()
    });
    expect(futureTs.passed).toBe(false);
    expect(futureTs.results[0].status).toBe('INVALID');
  });

  it('14. Contradictory verifier outputs reject as INVALID', async () => {
    const contraBool = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput({ status: 'PASS', passed: false }))],
      context: makeContext()
    });
    expect(contraBool.passed).toBe(false);
    expect(contraBool.results[0].status).toBe('INVALID');

    const contraErrors = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput({ status: 'PASS', errors: ['failure'] }))],
      context: makeContext()
    });
    expect(contraErrors.passed).toBe(false);
    expect(contraErrors.results[0].status).toBe('INVALID');

    const contraFail = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput({ status: 'FAIL', passed: true }))],
      context: makeContext()
    });
    expect(contraFail.passed).toBe(false);
    expect(contraFail.results[0].status).toBe('INVALID');
  });

  it('15. Empty registry fails closed as NOT_CERTIFIED / LEVEL_0', async () => {
    const report = await gate.executeWithBindings({
      registryOverride: [],
      bindings: [],
      context: makeContext()
    });
    expect(report.passed).toBe(false);
    expect(report.totalChecks).toBe(0);
    expect(report.coverageIntegrity.valid).toBe(false);
    expect(report.coverageIntegrity.complete).toBe(false);
    expect(report.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
    expect(report.maturityTier).toBe(CertificationMaturityLevel.LEVEL_0);
  });

  it('16. Partial execution of the mandatory 53-check registry cannot grant certification', async () => {
    const singleRealCheckBinding = makeBinding(
      () => makeOutput({ checkId: 'PATCH350_BaselineIntegrity' }),
      { checkId: 'PATCH350_BaselineIntegrity' }
    );
    const report = await gate.executeWithBindings({
      bindings: [singleRealCheckBinding],
      context: makeContext()
    });
    expect(report.passed).toBe(false);
    expect(report.totalChecks).toBe(53);
    expect(report.passedChecks).toBe(1);
    expect(report.unprovenChecks).toBe(52);
    expect(report.coverageIntegrity.executedChecks).toBe(1);
    expect(report.coverageIntegrity.missingChecks.length).toBe(52);
    expect(report.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
    expect(report.maturityTier).toBe(CertificationMaturityLevel.LEVEL_0);
  });

  it('17. Attempted certification with unresolved critical risks fails closed even if check passed', async () => {
    const report = await gate.executeWithBindings({
      registryOverride: SINGLE_CHECK_REGISTRY,
      bindings: [makeBinding(() => makeOutput())],
      context: makeContext({ openCriticalRisksCount: 2 })
    });
    expect(report.passedChecks).toBe(1);
    expect(report.passed).toBe(false);
    expect(report.verdict).toBe(ProductionCertificationVerdict.NOT_CERTIFIED);
    expect(report.maturityTier).toBe(CertificationMaturityLevel.LEVEL_0);
  });
});
