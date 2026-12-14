import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { EngineeringObjectOS } from '../EngineeringObjectOS';
import { EngineeringEventStore } from '../event-model/EngineeringEventStore';
import { EngineeringStateMachine } from '../state-machine/EngineeringStateMachine';
import { EvidenceBus } from '../evidence-bus/EvidenceBus';
import { EvidenceEnvelopeFactory } from '../evidence-bus/EvidenceEnvelopeFactory';
import { EvidenceVerifier } from '../evidence-bus/EvidenceVerifier';
import { TrustedSourcePolicy } from '../evidence-bus/TrustedSourcePolicy';
import { CapabilityRegistry } from '../capabilities/CapabilityRegistry';
import { CapabilityQualificationService } from '../capabilities/CapabilityQualificationService';
import { CapabilityResolver } from '../capabilities/CapabilityResolver';
import { EngineeringWorkflowEngine } from '../workflows/EngineeringWorkflowEngine';
import { WorkflowRepository } from '../workflows/WorkflowRepository';
import { EngineeringOS } from '../../kernel/EngineeringOS';
import { EngineeringEvidenceLedger } from '../../evidence/ledger/EngineeringEvidenceLedger';
import { EngineeringEvidenceLedgerVerifier } from '../../evidence/ledger/EngineeringEvidenceLedgerVerifier';
import { ParametricFeatureEngine } from '../../features/ParametricFeatureEngine';
import { HardAcceptanceGate195 } from '../HardAcceptanceGate195';
import { ConstraintGraphEngine } from '../../sketch/ConstraintGraphEngine';
import { IndustrialVariationalSolver } from '../../sketch/IndustrialVariationalSolver';
import { SketchSolverDiagnostics } from '../../sketch/diagnostics/SketchSolverDiagnostics';
import { IndustrialSketchDefinition, SketchLine2D } from '../../sketch/IndustrialConstraintTypes';
import { EngineeringObjectType } from '../../identity/CanonicalEngineeringIdentity';
import { EngineeringIdentityFactory } from '../../identity/EngineeringIdentityFactory';
import { EngineeringIdentityService } from '../../identity/EngineeringIdentityService';
import { EnterpriseGovernanceEngine } from '../governance/EnterpriseGovernanceEngine';
import { ApprovalGovernanceService } from '../governance/ApprovalGovernanceService';
import { EngineeringRole } from '../governance/types';

import * as fs from 'fs';
import * as osModule from 'os';
import * as path from 'path';

describe('SECP-P4G-A2: Final Integration Remediation & Closure Proof Suite', () => {
  beforeEach(() => {
    EngineeringOS.getInstance().resetSystem();
    new EngineeringObjectOS().clear();
    EngineeringEventStore.getInstance().clear();
    EvidenceBus.getInstance().clear();
    EngineeringEvidenceLedger.getInstance().reset();
  });

  afterEach(() => {
    EvidenceBus.getInstance().setStrictDelivery(false);
    new EngineeringObjectOS().clear();
    EngineeringEventStore.getInstance().clear();
    EvidenceBus.getInstance().clear();
    EngineeringEvidenceLedger.getInstance().reset();
  });

  describe('WP-A: Canonical State Reconstruction & Negative Event Validation', () => {
    it('appends canonical STATE_CHANGED and OBJECT_INVALIDATED events, persists synchronously, and reconstructs state after reload', () => {
      const os = new EngineeringObjectOS();
      os.clear();
      const eventStore = EngineeringEventStore.getInstance();
      const stateMachine = EngineeringStateMachine.getInstance();

      const parent = os.register({
        id: 'OBJ-WPA-PARENT',
        objectType: EngineeringObjectType.ASSEMBLY,
        author: 'eng-wpa',
        projectId: 'PROJ-WPA',
        metadata: { rev: 'A' }
      });

      os.transitionState(parent.id, 'ACTIVE', 'eng-wpa', { reason: 'Design ready' });

      const auditEvents = os.listAuditLog().filter(a => a.objectId === parent.id);
      expect(auditEvents.map(a => a.eventType)).toEqual(['OBJECT_CREATED', 'STATE_CHANGED']);

      // Reload from synchronous persistence and reconstruct
      eventStore.reloadFromPersistence();
      const reloadedEvents = eventStore.getAll();
      const reconstructedParent = stateMachine.reconstructState(parent.id, reloadedEvents);
      expect(reconstructedParent.stateType).toBe('ACTIVE');

      // Cascade invalidation on downstream MESH object should emit canonical OBJECT_INVALIDATED
      const child = os.register({
        id: 'OBJ-WPA-MESH',
        objectType: EngineeringObjectType.MESH,
        author: 'eng-wpa',
        projectId: 'PROJ-WPA',
        dependencies: [parent.id],
        metadata: { elements: 100 }
      });

      os.createRevision(parent.id, 'REV-B', 'eng-wpa', 'Geometry updated');
      eventStore.reloadFromPersistence();
      const postRevEvents = eventStore.getAll();
      expect(stateMachine.reconstructState(parent.id, postRevEvents).stateType).toBe('DRAFT');
      expect(stateMachine.reconstructState(child.id, postRevEvents).stateType).toBe('INVALIDATED');
    });

    it('writes zero events when transitionState fails validation', () => {
      const os = new EngineeringObjectOS();
      os.clear();
      const eventStore = EngineeringEventStore.getInstance();

      const obj = os.register({
        id: 'OBJ-WPA-FAIL',
        objectType: EngineeringObjectType.DESIGN,
        author: 'eng-wpa',
        projectId: 'PROJ-WPA',
        metadata: { part: 'bracket' }
      });

      const countBefore = eventStore.getAll().length;
      const auditCountBefore = os.listAuditLog().length;

      expect(() => {
        os.transitionState(obj.id, 'VALIDATED', 'eng-wpa', { verificationEvidenceExists: false });
      }).toThrow(/Verification evidence missing/);

      expect(eventStore.getAll().length).toBe(countBefore);
      expect(os.listAuditLog().length).toBe(auditCountBefore);
      expect(os.resolve(obj.id)?.status).toBe('DRAFT');
    });

    it('fails closed on missing, duplicated, out-of-order, non-contiguous, and malformed event streams', () => {
      const stateMachine = EngineeringStateMachine.getInstance();

      // 1. Missing events
      expect(() => stateMachine.reconstructState('OBJ-MISSING', [])).toThrow(/no matching canonical events/);

      // 2. Duplicate event IDs
      expect(() =>
        stateMachine.reconstructState('OBJ-DUP', [
          {
            id: 'EVENT-DUP-1',
            sequence: 1,
            objectRefs: ['OBJ-DUP'],
            timestamp: '2026-01-01T00:00:00.000Z',
            eventType: 'OBJECT_CREATED',
            payload: {}
          },
          {
            id: 'EVENT-DUP-1',
            sequence: 2,
            objectRefs: ['OBJ-DUP'],
            timestamp: '2026-01-01T00:00:01.000Z',
            eventType: 'STATE_CHANGED',
            payload: { fromStatus: 'DRAFT', toStatus: 'ACTIVE' }
          }
        ])
      ).toThrow(/Duplicate event ID/);

      // 3. Out-of-order sequence: STATE_CHANGED before OBJECT_CREATED
      expect(() =>
        stateMachine.reconstructState('OBJ-OOO', [
          {
            id: 'EVENT-1',
            sequence: 1,
            objectRefs: ['OBJ-OOO'],
            timestamp: '2026-01-01T00:00:00.000Z',
            eventType: 'STATE_CHANGED',
            payload: { fromStatus: 'DRAFT', toStatus: 'ACTIVE' }
          }
        ])
      ).toThrow(/before OBJECT_CREATED|missing/);

      // 4. Out-of-order timestamp relative to sequence
      expect(() =>
        stateMachine.reconstructState('OBJ-TS-OOO', [
          {
            id: 'EVENT-1',
            sequence: 1,
            objectRefs: ['OBJ-TS-OOO'],
            timestamp: '2026-01-01T00:00:10.000Z',
            eventType: 'OBJECT_CREATED',
            payload: {}
          },
          {
            id: 'EVENT-2',
            sequence: 2,
            objectRefs: ['OBJ-TS-OOO'],
            timestamp: '2026-01-01T00:00:05.000Z',
            eventType: 'STATE_CHANGED',
            payload: { fromStatus: 'DRAFT', toStatus: 'ACTIVE' }
          }
        ])
      ).toThrow(/Out-of-order event timestamp/);

      // 5. Non-contiguous transition
      expect(() =>
        stateMachine.reconstructState('OBJ-NONCONTIG', [
          {
            id: 'EVENT-1',
            sequence: 1,
            objectRefs: ['OBJ-NONCONTIG'],
            timestamp: '2026-01-01T00:00:00.000Z',
            eventType: 'OBJECT_CREATED',
            payload: {}
          },
          {
            id: 'EVENT-2',
            sequence: 2,
            objectRefs: ['OBJ-NONCONTIG'],
            timestamp: '2026-01-01T00:00:01.000Z',
            eventType: 'STATE_CHANGED',
            payload: { fromStatus: 'VALIDATED', toStatus: 'RELEASED' }
          }
        ])
      ).toThrow(/Non-contiguous STATE_CHANGED transition/);

      // 6. Malformed payload.toStatus
      expect(() =>
        stateMachine.reconstructState('OBJ-BAD-PAYLOAD', [
          {
            id: 'EVENT-1',
            sequence: 1,
            objectRefs: ['OBJ-BAD-PAYLOAD'],
            timestamp: '2026-01-01T00:00:00.000Z',
            eventType: 'OBJECT_CREATED',
            payload: {}
          },
          {
            id: 'EVENT-2',
            sequence: 2,
            objectRefs: ['OBJ-BAD-PAYLOAD'],
            timestamp: '2026-01-01T00:00:01.000Z',
            eventType: 'STATE_CHANGED',
            payload: { toStatus: 'NOT_A_REAL_STATE' }
          }
        ])
      ).toThrow(/invalid or missing payload\.toStatus/);

      // 7. Malformed timestamp
      expect(() =>
        stateMachine.reconstructState('OBJ-BAD-TS', [
          {
            id: 'EVENT-1',
            sequence: 1,
            objectRefs: ['OBJ-BAD-TS'],
            timestamp: 'not-a-date',
            eventType: 'OBJECT_CREATED',
            payload: {}
          }
        ])
      ).toThrow(/invalid timestamp/);
    });
  });

  describe('WP-B: Canonical Solver State Semantics', () => {
    it('distinguishes UNDER_CONSTRAINED, FULLY_CONSTRAINED, REDUNDANT, CONFLICTING, and OVER_CONSTRAINED accurately', () => {
      const solver = new IndustrialVariationalSolver();

      // 1. UNDER_CONSTRAINED
      const skUnder: IndustrialSketchDefinition = {
        id: 'sk-wpb-under',
        name: 'Under',
        plane: 'XY',
        revision: 1,
        entities: {
          p1: { id: 'p1', type: 'POINT', x: 0, y: 0, isFixed: true },
          p2: { id: 'p2', type: 'POINT', x: 50, y: 10 }
        },
        constraints: {}
      };
      expect(solver.solve(skUnder).solutionState).toBe('UNDER_CONSTRAINED');

      // 2. FULLY_CONSTRAINED
      const skFull: IndustrialSketchDefinition = {
        id: 'sk-wpb-full',
        name: 'Full',
        plane: 'XY',
        revision: 1,
        entities: {
          p1: { id: 'p1', type: 'POINT', x: 0, y: 0, isFixed: true },
          p2: { id: 'p2', type: 'POINT', x: 50, y: 10 },
          l1: { id: 'l1', type: 'LINE', startPointId: 'p1', endPointId: 'p2' } as SketchLine2D
        },
        constraints: {
          cH: { id: 'cH', type: 'HORIZONTAL', entityIds: ['l1'] },
          cD: { id: 'cD', type: 'DISTANCE', entityIds: ['p1', 'p2'], value: 100 }
        }
      };
      expect(solver.solve(skFull).solutionState).toBe('FULLY_CONSTRAINED');

      // 3. REDUNDANT (consistent duplicate constraint)
      const skRedundant: IndustrialSketchDefinition = {
        id: 'sk-wpb-red',
        name: 'Redundant',
        plane: 'XY',
        revision: 1,
        entities: {
          p1: { id: 'p1', type: 'POINT', x: 0, y: 0, isFixed: true },
          p2: { id: 'p2', type: 'POINT', x: 100, y: 0 },
          l1: { id: 'l1', type: 'LINE', startPointId: 'p1', endPointId: 'p2' } as SketchLine2D
        },
        constraints: {
          cH1: { id: 'cH1', type: 'HORIZONTAL', entityIds: ['l1'] },
          cH2: { id: 'cH2', type: 'HORIZONTAL', entityIds: ['l1'] },
          cD: { id: 'cD', type: 'DISTANCE', entityIds: ['p1', 'p2'], value: 100 }
        }
      };
      expect(solver.solve(skRedundant).solutionState).toBe('REDUNDANT');

      // 4. CONFLICTING (HORIZONTAL + VERTICAL on same line) + causality report
      const skConflicting: IndustrialSketchDefinition = {
        id: 'sk-wpb-conf',
        name: 'Conflicting',
        plane: 'XY',
        revision: 1,
        entities: {
          p1: { id: 'p1', type: 'POINT', x: 0, y: 0, isFixed: true },
          p2: { id: 'p2', type: 'POINT', x: 100, y: 100 },
          l1: { id: 'l1', type: 'LINE', startPointId: 'p1', endPointId: 'p2' } as SketchLine2D
        },
        constraints: {
          c1: { id: 'c1', type: 'HORIZONTAL', entityIds: ['l1'] },
          c2: { id: 'c2', type: 'VERTICAL', entityIds: ['l1'] }
        }
      };
      const confGraph = new ConstraintGraphEngine(skConflicting);
      expect(confGraph.computeDOFReport().state).toBe('CONFLICTING');
      const causality = confGraph.analyzeConstraintCausality();
      expect(causality.isConflict).toBe(true);
      expect(causality.conflictSet).toEqual(expect.arrayContaining(['c1', 'c2']));
      const confSolve = solver.solve(skConflicting);
      expect(confSolve.solutionState).toBe('CONFLICTING');
      const confDiag = SketchSolverDiagnostics.evaluate(confSolve.sketch, confSolve);
      expect(confDiag.explanation).toContain('Conflicting constraints detected');

      // 5. OVER_CONSTRAINED (full-rank fixed points + unsatisfied incompatible extra constraint, structural pressure < 0)
      const skOver: IndustrialSketchDefinition = {
        id: 'sk-wpb-over',
        name: 'OverConstrained',
        plane: 'XY',
        revision: 1,
        entities: {
          p1: { id: 'p1', type: 'POINT', x: 0, y: 0, isFixed: true },
          p2: { id: 'p2', type: 'POINT', x: 10, y: 0, isFixed: true }
        },
        constraints: {
          cDist: { id: 'cDist', type: 'DISTANCE', entityIds: ['p1', 'p2'], value: 100 }
        }
      };
      const overGraph = new ConstraintGraphEngine(skOver);
      expect(overGraph.computeDOFReport().state).toBe('OVER_CONSTRAINED');
      const overSolve = solver.solve(skOver);
      expect(overSolve.solutionState).toBe('OVER_CONSTRAINED');
    });
  });

  describe('WP-C & WP-D: EvidenceBus, Ledger Integration, Capability Policy, and Error Integrity', () => {
    it('wires EvidenceBus -> EngineeringEvidenceLedger at EngineeringOS.boot() with idempotent single delivery', () => {
      const osKernel = EngineeringOS.getInstance();
      osKernel.boot();
      // Repeated boot/subscribe must not duplicate subscriptions
      osKernel.boot();

      const ledger = EngineeringEvidenceLedger.getInstance();
      const bus = EvidenceBus.getInstance();
      ledger.subscribeToEvidenceBus(bus);

      const featureEngine = new ParametricFeatureEngine('PART-WPC-01', 'eng-wpc');
      const sk: IndustrialSketchDefinition = {
        id: 'sk-wpc',
        name: 'WPC',
        plane: 'XY',
        revision: 1,
        entities: {
          p1: { id: 'p1', type: 'POINT', x: 0, y: 0, isFixed: true },
          p2: { id: 'p2', type: 'POINT', x: 20, y: 0 },
          l1: { id: 'l1', type: 'LINE', startPointId: 'p1', endPointId: 'p2' } as SketchLine2D
        },
        constraints: {}
      };
      featureEngine.createExtrude(sk, { depth: 10 }, 'Boss1');

      const entriesBefore = ledger.getEntries().length;
      const evidence = featureEngine.generateFeatureTreeEvidence();
      expect(evidence.rebuildResult).toBe('SUCCESS');

      const entriesAfterFirst = ledger.getEntries();
      expect(entriesAfterFirst.length).toBe(entriesBefore + 1);

      const routing = bus.getLastRoutingResult();
      expect(routing?.matchedSubscriptions).toBe(1);
      expect(routing?.successfulDeliveries).toBe(1);
      expect(routing?.failedDeliveries).toBe(0);

      // Verify hash chain integrity across all entries
      const chainReport = EngineeringEvidenceLedgerVerifier.verifyLedger(entriesAfterFirst);
      expect(chainReport.status).toBe('VALID');
    });

    it('stops delivering to ledger after unsubscribe and restores delivery on re-subscribe', () => {
      const bus = new EvidenceBus();
      const ledger = new EngineeringEvidenceLedger();
      const unsubscribe = ledger.subscribeToEvidenceBus(bus);

      bus.publishSync({
        evidenceType: 'INPUT_EVIDENCE',
        sourceCapability: 'capability:cad.geometry.engine',
        sourceOperation: 'op1',
        engineeringObjectId: 'OBJ-UNSUB-1',
        producerId: 'cad-1',
        payload: { step: 1 }
      });
      expect(ledger.getEntries().length).toBe(1);

      unsubscribe();
      bus.publishSync({
        evidenceType: 'INPUT_EVIDENCE',
        sourceCapability: 'capability:cad.geometry.engine',
        sourceOperation: 'op2',
        engineeringObjectId: 'OBJ-UNSUB-2',
        producerId: 'cad-1',
        payload: { step: 2 }
      });
      expect(ledger.getEntries().length).toBe(1);

      ledger.subscribeToEvidenceBus(bus);
      bus.publishSync({
        evidenceType: 'INPUT_EVIDENCE',
        sourceCapability: 'capability:cad.geometry.engine',
        sourceOperation: 'op3',
        engineeringObjectId: 'OBJ-UNSUB-3',
        producerId: 'cad-1',
        payload: { step: 3 }
      });
      expect(ledger.getEntries().length).toBe(2);
    });

    it('rejects missing and untrusted sourceCapability without mutating bus storage or ledger', () => {
      const bus = new EvidenceBus();
      const ledger = new EngineeringEvidenceLedger();
      ledger.subscribeToEvidenceBus(bus);

      expect(() =>
        bus.publishSync({
          evidenceType: 'GEOMETRY_EVIDENCE',
          sourceCapability: '',
          sourceOperation: 'badOp',
          payload: { a: 1 }
        })
      ).toThrow(/Missing sourceCapability/);

      expect(() =>
        bus.publishSync({
          evidenceType: 'GEOMETRY_EVIDENCE',
          sourceCapability: 'UNTRUSTED_ROGUE_CAPABILITY',
          sourceOperation: 'badOp',
          payload: { a: 1 }
        })
      ).toThrow(/Untrusted or unregistered sourceCapability/);

      expect(bus.getStorage().length).toBe(0);
      expect(ledger.getEntries().length).toBe(0);

      // Registered custom capability in CapabilityRegistry is allowed
      const registry = new CapabilityRegistry();
      registry.register({
        id: 'capability:custom.validator',
        name: 'Custom Validator',
        version: '1.0.0',
        domain: 'validation',
        description: 'Registered custom capability',
        status: 'PROVEN',
        executionMode: 'LOCAL',
        providerIds: ['prov-custom'],
        requiredCapabilities: [],
        supportedObjectTypes: ['DESIGN'],
        requiredPolicies: [],
        evidenceIds: [],
        enabled: true,
        deterministic: true,
        reproducible: true,
        metadata: {}
      });
      expect(TrustedSourcePolicy.validate('capability:custom.validator', registry).source).toBe('CAPABILITY_REGISTRY');

      bus.setCapabilityRegistry(registry);
      const accepted = bus.publishSync({
        evidenceType: 'VERIFICATION_EVIDENCE',
        sourceCapability: 'capability:custom.validator',
        sourceOperation: 'validateDesign',
        engineeringObjectId: 'OBJ-REG-1',
        payload: { ok: true }
      });
      expect(accepted.evidenceId).toMatch(/^EVID-/);
      expect(bus.getStorage().length).toBe(1);
      expect(ledger.getEntries().length).toBe(1);
    });

    it('records subscriber errors observably without losing healthy deliveries, and propagates failures when strictDelivery or ParametricFeatureEngine fails', async () => {
      const bus = EvidenceBus.getInstance();
      const ledger = EngineeringEvidenceLedger.getInstance();
      ledger.subscribeToEvidenceBus(bus);

      const unsubFail = bus.subscribe({}, () => {
        throw new Error('Injected subscriber failure');
      });

      // Default mode preserves isolation while recording exact failure in routingResult
      const env = bus.publishSync({
        evidenceType: 'GEOMETRY_EVIDENCE',
        sourceCapability: 'GEOMETRY_KERNEL',
        sourceOperation: 'REBUILD',
        engineeringObjectId: 'OBJ-ISO-1',
        payload: { v: 1 }
      });
      expect(ledger.getEntries().length).toBe(1);
      const routing = bus.getRoutingResult(env.evidenceId);
      expect(routing?.failedDeliveries).toBe(1);
      expect(routing?.successfulDeliveries).toBe(1);
      expect(routing?.errors[0].error).toContain('Injected subscriber failure');

      // Strict mode fails closed on subscriber error and propagates out of ParametricFeatureEngine & Gate195
      const featureEngine = new ParametricFeatureEngine('PART-WPD-STRICT', 'eng-wpd');
      bus.setStrictDelivery(true);
      expect(() => featureEngine.generateFeatureTreeEvidence()).toThrow(/Subscriber delivery failed/);
      await expect(HardAcceptanceGate195.evaluate()).rejects.toThrow(/Subscriber delivery failed/);

      // Scoped failure on Gate195 Check 30 specifically must mark check_30_evidence_seal FAILED without synthetic EVID-195-SEALED fallback
      unsubFail();
      bus.subscribe({ sourceOperation: 'Gate195' }, () => {
        throw new Error('Injected Check 30 seal failure');
      });
      const gate195Result = await HardAcceptanceGate195.evaluate();
      const check30 = gate195Result.checks.find(c => c.id === 'check_30_evidence_seal');
      expect(gate195Result.passed).toBe(false);
      expect(check30?.passed).toBe(false);
      expect(check30?.details).toContain('Evidence seal publication failed');
      expect(check30?.details).not.toContain('EVID-195-SEALED');
    });

    it('executes governance & approval evidence publications synchronously without unhandled Promise rejections', () => {
      const bus = EvidenceBus.getInstance();
      const ledger = EngineeringEvidenceLedger.getInstance();
      ledger.subscribeToEvidenceBus(bus);

      const os = new EngineeringObjectOS();
      const gov = EnterpriseGovernanceEngine.getInstance();
      const approval = ApprovalGovernanceService.getInstance();

      const obj = os.register({
        id: 'OBJ-GOV-SYNC',
        objectType: EngineeringObjectType.DESIGN,
        author: 'lead-1',
        projectId: 'PROJ-GOV',
        metadata: { part: 'housing' }
      });

      const decision = gov.evaluate({
        identity: 'lead-1',
        organizationId: 'SECP-ORG',
        projectId: 'PROJ-GOV',
        roles: [EngineeringRole.ENGINEERING_LEAD],
        capabilities: [],
        requestedAction: 'REVIEW_DESIGN',
        object: {
          id: obj.id,
          identity: obj.identity,
          status: obj.status,
          revisionId: obj.identity.revisionId,
          creatorId: obj.createdBy
        },
        metadata: {},
        timestamp: new Date().toISOString(),
        correlationId: 'CORR-GOV-SYNC-1'
      });
      expect(decision.verdict).toBeDefined();

      approval.requestApproval(obj, 'RELEASED', 'lead-1', [EngineeringRole.ENGINEERING_LEAD]);
      const securityEvidence = bus.query({ correlationId: 'CORR-GOV-SYNC-1' });
      expect(securityEvidence.length).toBeGreaterThan(0);
      expect(ledger.getEntries().length).toBeGreaterThan(0);
    });

    it('fails workflow task cleanly when task evidence publication fails', async () => {
      const registry = new CapabilityRegistry();
      const qualService = new CapabilityQualificationService();
      qualService.registerEvidence({
        id: 'EVID-QUAL-WF-1',
        capabilityId: 'capability:workflow.test_task',
        timestamp: new Date().toISOString(),
        verifier: 'test-verifier',
        hash: 'sha256-qual-wf-1',
        metricSnapshots: { verified: true },
        valid: true
      });
      registry.register({
        id: 'capability:workflow.test_task',
        name: 'Workflow Test Task',
        version: '1.0.0',
        domain: 'workflow',
        description: 'Task cap',
        status: 'PROVEN',
        executionMode: 'LOCAL',
        providerIds: ['prov-wf'],
        requiredCapabilities: [],
        supportedObjectTypes: ['GEOMETRY'],
        requiredPolicies: [],
        evidenceIds: ['EVID-QUAL-WF-1'],
        enabled: true,
        deterministic: true,
        reproducible: true,
        metadata: {}
      });

      const resolver = new CapabilityResolver(registry, qualService);
      resolver.registerProvider({
        id: 'prov-wf',
        name: 'WF Provider',
        type: 'CPU',
        canProvide: (id) => id === 'capability:workflow.test_task',
        execute: async () => ({ done: true } as never),
        verify: async () => true
      });

      const repo = new WorkflowRepository();
      const wfEngine = new EngineeringWorkflowEngine(resolver, repo);
      const definition = {
        id: 'wf-fail-evidence',
        version: '1.0.0',
        entryTaskIds: ['t1'],
        outputTaskIds: ['t1'],
        tasks: [
          {
            id: 't1',
            workflowId: 'wf-fail-evidence',
            name: 'Task 1',
            capabilityId: 'capability:workflow.test_task',
            dependsOn: [],
            objectIds: ['OBJ-WF-1'],
            status: 'PENDING' as const,
            evidenceIds: [],
            metadata: {}
          }
        ]
      };

      const bus = EvidenceBus.getInstance();
      bus.subscribe({}, () => {
        throw new Error('Ledger write aborted');
      });
      bus.setStrictDelivery(true);

      const ctx = await wfEngine.executeWorkflow(definition, ['OBJ-WF-1']);
      expect(wfEngine.getWorkflowStatus(ctx.workflowId)).toBe('FAILED');
      expect(wfEngine.getWorkflowVerdict(ctx.executionId)).toBe('FAIL');
      const failedEvents = EngineeringEventStore.getInstance().query({ eventType: 'TASK_FAILED' });
      expect(failedEvents.some(e => String(e.payload?.error || '').includes('Subscriber delivery failed'))).toBe(true);
    });
  });

  describe('WP-E: Determinism, Canonical Payload Hashing, and Tamper Detection', () => {
    it('computes identical SHA-256 payload hashes across key reorderings and detects envelope tampering', () => {
      const hashA = EvidenceEnvelopeFactory.computePayloadHash({
        z: [1, 2, { b: 'two', a: 'one' }],
        a: 100
      });
      const hashB = EvidenceEnvelopeFactory.computePayloadHash({
        a: 100,
        z: [1, 2, { a: 'one', b: 'two' }]
      });
      expect(hashA).toBe(hashB);
      expect(hashA).toMatch(/^[a-f0-9]{64}$/);

      const bus = new EvidenceBus();
      const env1 = bus.publishSync({
        evidenceType: 'GEOMETRY_EVIDENCE',
        sourceCapability: 'GEOMETRY_KERNEL',
        sourceOperation: 'SOLVE',
        payload: { a: 100, b: 200 }
      });
      const env2 = bus.publishSync({
        evidenceType: 'GEOMETRY_EVIDENCE',
        sourceCapability: 'GEOMETRY_KERNEL',
        sourceOperation: 'SOLVE',
        payload: { b: 200, a: 100 }
      });

      // Payload hash is deterministic while envelope identity metadata (evidenceId, sequence, envelopeHash) vary per publication
      expect(env1.integrity.payloadHash).toBe(env2.integrity.payloadHash);
      expect(env1.evidenceId).not.toBe(env2.evidenceId);
      expect(EvidenceVerifier.verify(env1).valid).toBe(true);

      // Tampering with payload triggers QUARANTINED + payloadHashMatch=false
      const tamperedPayloadEnv = {
        ...env1,
        payload: { a: 999, b: 200 }
      };
      const payloadVerify = EvidenceVerifier.verify(tamperedPayloadEnv);
      expect(payloadVerify.valid).toBe(false);
      expect(payloadVerify.payloadHashMatch).toBe(false);
      expect(payloadVerify.verificationState).toBe('QUARANTINED');

      // Tampering with correlation metadata triggers envelopeHashMatch=false
      const tamperedMetaEnv = {
        ...env1,
        correlation: {
          ...env1.correlation,
          engineeringObjectId: 'FORGED-OBJ'
        }
      };
      const metaVerify = EvidenceVerifier.verify(tamperedMetaEnv);
      expect(metaVerify.valid).toBe(false);
      expect(metaVerify.envelopeHashMatch).toBe(false);
      expect(metaVerify.verificationState).toBe('QUARANTINED');
    });
  });

  describe('Post-Closure Integrity Reconciliation: Persistence Failure & Fail-Closed Geometry', () => {
    it('rolls back Registry, Lineage, AuditLog, EventStore, EvidenceBus, Ledger, StateMachine, ProvenanceGraph, and IdentityService at every persistence boundary and across reload', () => {
      const tmpDir = fs.mkdtempSync(path.join(osModule.tmpdir(), 'secp-objos-persist-'));
      const validFilePath = path.join(tmpDir, 'object-os.json');
      const unwritablePath = path.join(tmpDir, 'missing-dir', 'nested', 'object-os.json');

      try {
        EngineeringOS.getInstance().boot();
        const ledger = EngineeringEvidenceLedger.getInstance();
        const identitySvc = EngineeringIdentityService.getInstance();

        // 1. Failing initial save on register() leaves zero traces across ALL OS & forensic stores
        const failingOs = new EngineeringObjectOS({ persistenceFilePath: unwritablePath });
        const initialBusCount = EvidenceBus.getInstance().getStorage().length;
        const initialEventCount = EngineeringEventStore.getInstance().getAll().length;
        const initialLedgerCount = ledger.getEntries().length;
        const expectedUnsavedIdentity = EngineeringIdentityFactory.createIdentity(
          {
            objectType: EngineeringObjectType.DESIGN,
            projectId: 'PROJ-PERSIST',
            revisionId: '1',
            createdBy: 'eng-persist',
            seed: 'OBJ-UNSAVED-1'
          },
          { part: 'bracket' }
        );

        expect(() =>
          failingOs.register({
            id: 'OBJ-UNSAVED-1',
            objectType: EngineeringObjectType.DESIGN,
            author: 'eng-persist',
            projectId: 'PROJ-PERSIST',
            metadata: { part: 'bracket' }
          })
        ).toThrow(/Failed to save state to persistence/);
        expect(failingOs.isPersistenceHealthy()).toBe(false);
        expect(failingOs.getLastPersistenceError()).toBeTruthy();
        expect(failingOs.get('OBJ-UNSAVED-1')).toBeUndefined();
        expect(failingOs.getRevisionLineage('OBJ-UNSAVED-1')).toEqual([]);
        expect(failingOs.listAuditLog()).toEqual([]);
        expect(EngineeringEventStore.getInstance().getAll().length).toBe(initialEventCount);
        expect(EvidenceBus.getInstance().getStorage().length).toBe(initialBusCount);
        expect(ledger.getEntries().length).toBe(initialLedgerCount);
        expect(EngineeringStateMachine.getInstance().getState('OBJ-UNSAVED-1')).toBeUndefined();
        expect(failingOs.getProvenanceGraph().getNodes().some(n => n.engineeringIdentityId === 'OBJ-UNSAVED-1')).toBe(false);
        expect(identitySvc.getIdentity(expectedUnsavedIdentity.identityId)).toBeUndefined();
        EngineeringEventStore.getInstance().reloadFromPersistence();
        expect(EngineeringEventStore.getInstance().getAll().length).toBe(initialEventCount);

        // 2. Successful register on valid path followed by save failure on attachEvidence(), transitionState(), & createRevision()
        const validOs = new EngineeringObjectOS({ persistenceFilePath: validFilePath });
        const registered = validOs.register({
          id: 'OBJ-PERSIST-OK',
          objectType: EngineeringObjectType.DESIGN,
          author: 'eng-persist',
          projectId: 'PROJ-PERSIST',
          metadata: { part: 'shaft' }
        });
        expect(validOs.isPersistenceHealthy()).toBe(true);
        expect(validOs.get('OBJ-PERSIST-OK')?.status).toBe('DRAFT');

        // Publish a legitimate evidence envelope before breaking persistence so attachEvidence has a valid bus reference
        const attachableEnvelope = EvidenceBus.getInstance().publishSync({
          evidenceType: 'VERIFICATION_EVIDENCE',
          sourceCapability: 'capability:industrial_os.object_os',
          sourceOperation: 'verifyDesign',
          engineeringObjectId: 'OBJ-PERSIST-OK',
          subjectIdentityId: registered.identity.identityId,
          author: 'eng-persist',
          payload: { check: 'geometry-bound' }
        });

        const eventsAfterRegister = EngineeringEventStore.getInstance().getAll().length;
        const busAfterRegister = EvidenceBus.getInstance().getStorage().length;
        const ledgerAfterRegister = ledger.getEntries().length;
        const auditAfterRegister = validOs.listAuditLog().length;
        const graphHashAfterRegister = validOs.getProvenanceGraph().getGraphHash();

        // Break persistence path (turn file into directory) while preserving backup of committed JSON
        const committedRaw = fs.readFileSync(validFilePath, 'utf8');
        fs.unlinkSync(validFilePath);
        fs.mkdirSync(validFilePath);

        // 2a. Failure on attachEvidence()
        expect(() =>
          validOs.attachEvidence('OBJ-PERSIST-OK', attachableEnvelope, 'eng-persist')
        ).toThrow(/Failed to save state to persistence/);
        expect(validOs.isPersistenceHealthy()).toBe(false);
        expect(validOs.get('OBJ-PERSIST-OK')?.evidenceRefs).toEqual([]);
        expect(validOs.listAuditLog().length).toBe(auditAfterRegister);
        expect(EngineeringEventStore.getInstance().getAll().length).toBe(eventsAfterRegister);
        expect(EvidenceBus.getInstance().getStorage().length).toBe(busAfterRegister);
        expect(ledger.getEntries().length).toBe(ledgerAfterRegister);

        // 2b. Failure on transitionState()
        expect(() =>
          validOs.transitionState('OBJ-PERSIST-OK', 'ACTIVE', 'eng-persist', { reason: 'Attempt transition on broken store' })
        ).toThrow(/Failed to save state to persistence/);
        expect(validOs.isPersistenceHealthy()).toBe(false);
        expect(validOs.get('OBJ-PERSIST-OK')?.status).toBe('DRAFT');
        expect(EngineeringStateMachine.getInstance().getState('OBJ-PERSIST-OK')).toBe('DRAFT');
        expect(validOs.listAuditLog().length).toBe(auditAfterRegister);
        expect(EngineeringEventStore.getInstance().getAll().length).toBe(eventsAfterRegister);
        expect(EvidenceBus.getInstance().getStorage().length).toBe(busAfterRegister);
        expect(ledger.getEntries().length).toBe(ledgerAfterRegister);
        expect(validOs.getProvenanceGraph().getGraphHash()).toBe(graphHashAfterRegister);

        // 2c. Failure on createRevision()
        expect(() =>
          validOs.createRevision('OBJ-PERSIST-OK', '2', 'eng-persist', 'Attempt revision on broken store', { part: 'shaft-rev2' })
        ).toThrow(/Failed to save state to persistence/);
        expect(validOs.get('OBJ-PERSIST-OK')?.identity.revisionId).toBe('1');
        expect(validOs.getRevisionLineage('OBJ-PERSIST-OK')).toEqual(['1']);
        expect(identitySvc.getIdentity(registered.identity.identityId)?.revisionId).toBe('1');
        expect(identitySvc.getIdentityHistory(registered.identity.identityId).length).toBe(1);
        expect(EngineeringStateMachine.getInstance().getState('OBJ-PERSIST-OK')).toBe('DRAFT');
        expect(validOs.listAuditLog().length).toBe(auditAfterRegister);
        expect(EngineeringEventStore.getInstance().getAll().length).toBe(eventsAfterRegister);
        expect(EvidenceBus.getInstance().getStorage().length).toBe(busAfterRegister);
        expect(ledger.getEntries().length).toBe(ledgerAfterRegister);
        expect(validOs.getProvenanceGraph().getGraphHash()).toBe(graphHashAfterRegister);

        // 3. Simulated restart from last committed persistence recovers ONLY committed state (no partial transition/revision/evidence)
        fs.rmSync(validFilePath, { recursive: true, force: true });
        fs.writeFileSync(validFilePath, committedRaw, 'utf8');
        EngineeringEventStore.getInstance().reloadFromPersistence();
        const restartedOs = new EngineeringObjectOS({ persistenceFilePath: validFilePath });
        expect(restartedOs.isPersistenceHealthy()).toBe(true);
        expect(restartedOs.get('OBJ-PERSIST-OK')?.id).toBe(registered.id);
        expect(restartedOs.get('OBJ-PERSIST-OK')?.status).toBe('DRAFT');
        expect(restartedOs.get('OBJ-PERSIST-OK')?.identity.revisionId).toBe('1');
        expect(restartedOs.get('OBJ-PERSIST-OK')?.evidenceRefs).toEqual([]);
        expect(restartedOs.getRevisionLineage('OBJ-PERSIST-OK')).toEqual(['1']);
        expect(restartedOs.listAuditLog().length).toBe(auditAfterRegister);
        expect(EngineeringEventStore.getInstance().getAll().length).toBe(eventsAfterRegister);

        // 4. Downstream EvidenceBus strict delivery failure after OS commit reverts disk persistence AND all in-memory stores
        EvidenceBus.getInstance().setStrictDelivery(true);
        const failingSub = EvidenceBus.getInstance().subscribeWithReceipt({ evidenceType: 'REVISION_EVIDENCE' }, () => {
          throw new Error('Injected subscriber failure during revision');
        });
        try {
          expect(() =>
            restartedOs.createRevision('OBJ-PERSIST-OK', '2', 'eng-persist', 'Should roll back on bus failure', { part: 'shaft-rev2' })
          ).toThrow(/Subscriber delivery failed/);
          expect(restartedOs.get('OBJ-PERSIST-OK')?.identity.revisionId).toBe('1');
          expect(restartedOs.getRevisionLineage('OBJ-PERSIST-OK')).toEqual(['1']);
          expect(identitySvc.getIdentity(registered.identity.identityId)?.revisionId).toBe('1');
          expect(EngineeringEventStore.getInstance().getAll().length).toBe(eventsAfterRegister);

          // Reload from disk again to confirm disk file was also rolled back
          const reloadedAfterBusFailure = new EngineeringObjectOS({ persistenceFilePath: validFilePath });
          expect(reloadedAfterBusFailure.get('OBJ-PERSIST-OK')?.identity.revisionId).toBe('1');
          expect(reloadedAfterBusFailure.getRevisionLineage('OBJ-PERSIST-OK')).toEqual(['1']);
          expect(reloadedAfterBusFailure.listAuditLog().length).toBe(auditAfterRegister);
        } finally {
          failingSub.unsubscribe();
          EvidenceBus.getInstance().setStrictDelivery(false);
        }
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('fails closed when persisted EngineeringObjectOS state on disk is corrupt JSON or invalid audit/lineage/registry schema', () => {
      const tmpDir = fs.mkdtempSync(path.join(osModule.tmpdir(), 'secp-objos-corrupt-'));
      const corruptPath = path.join(tmpDir, 'corrupt-os.json');

      try {
        fs.writeFileSync(corruptPath, '{not-valid-json', 'utf8');
        expect(() => new EngineeringObjectOS({ persistenceFilePath: corruptPath })).toThrow(
          /Failed to load state from/
        );

        fs.writeFileSync(corruptPath, JSON.stringify({ registry: 'not-an-array' }), 'utf8');
        expect(() => new EngineeringObjectOS({ persistenceFilePath: corruptPath })).toThrow(
          /Corrupt persistence registry/
        );

        fs.writeFileSync(corruptPath, JSON.stringify({ registry: [], auditLog: [{ bad: true }], lineage: [] }), 'utf8');
        expect(() => new EngineeringObjectOS({ persistenceFilePath: corruptPath })).toThrow(
          /Corrupt persistence auditLog/
        );

        fs.writeFileSync(corruptPath, JSON.stringify({ registry: [], auditLog: [], lineage: [['OBJ-1', [123]]] }), 'utf8');
        expect(() => new EngineeringObjectOS({ persistenceFilePath: corruptPath })).toThrow(
          /Corrupt persistence lineage/
        );
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('fails closed on missing authoritative sketch during ParametricFeatureEngine recompute instead of fabricating sk-default', () => {
      const featureEngine = new ParametricFeatureEngine('PART-NO-SKDEFAULT', 'eng-cad');
      const validSketch: IndustrialSketchDefinition = {
        id: 'sk-real-01',
        name: 'Real Profile',
        plane: 'XY',
        revision: 1,
        entities: {
          p1: { id: 'p1', type: 'POINT', x: 0, y: 0 },
          p2: { id: 'p2', type: 'POINT', x: 20, y: 0 },
          p3: { id: 'p3', type: 'POINT', x: 20, y: 20 },
          p4: { id: 'p4', type: 'POINT', x: 0, y: 20 },
          l1: { id: 'l1', type: 'LINE', startPointId: 'p1', endPointId: 'p2' },
          l2: { id: 'l2', type: 'LINE', startPointId: 'p2', endPointId: 'p3' },
          l3: { id: 'l3', type: 'LINE', startPointId: 'p3', endPointId: 'p4' },
          l4: { id: 'l4', type: 'LINE', startPointId: 'p4', endPointId: 'p1' }
        },
        constraints: {}
      };
      const ext = featureEngine.createExtrude(validSketch, { depth: 10 }, 'RealExtrude');
      delete ext.inputGeometry.sketch;

      const report = featureEngine.recomputeAll();
      expect(report.success).toBe(false);
      expect(report.failedFeatureId).toBe(ext.id);
      expect(featureEngine.getTree().getFeature(ext.id)?.status).toBe('FAILED');
      expect(report.errorDiagnostics.some(d => d.message.includes('missing required inputGeometry.sketch'))).toBe(true);
    });
  });
});
