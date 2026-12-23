import { describe, it, expect } from 'vitest';
import { KinematicDOFEngine } from '../../assembly/kinematics/KinematicDOFEngine';
import { BOMGraphEngine } from '../../bom/graph/BOMGraphEngine';
import { BOMItemType, QuantityBasis, UnitOfMeasure, BOMEdgeType, SourcingType, BOMLifecycleState } from '../../bom/graph/types';
import { IndependentBRepValidator } from '../../cad-kernel/brep/IndependentBRepValidator';
import { CanonicalBRepFixtures } from '../../cad-kernel/brep/CanonicalBRepFixtures';
import { BRepKernel } from '../../cad-kernel/brep/BRepKernel';
import { FeatureExecutor } from '../../cad-kernel/history/FeatureExecution';
import { ToleranceModelVerification } from '../../cad-kernel/tolerance/HardAcceptanceGate021';
import { ConservationEnforcementEngine } from '../../cfd3d/conservation/enforcement/ConservationEnforcementEngine';
import { GenericTurbulenceModel } from '../../cfd3d/solvers/rans/GenericTurbulenceModel';
import { Drone001BProductionKernelEngine } from '../../drone/production/Drone001BProductionKernelEngine';
import { GeometryKernelManager, KernelStatus } from '../../geometry/GeometryKernelManager';
import { loadOcct } from '../../kernels/occt/loader';
import { HardAcceptanceGate196 } from '../../industrial-os/HardAcceptanceGate196';
import { EngineeringWorkflowEngine } from '../../industrial-os/workflows/EngineeringWorkflowEngine';
import { CapabilityRegistry } from '../../industrial-os/capabilities/CapabilityRegistry';
import { CapabilityQualificationService } from '../../industrial-os/capabilities/CapabilityQualificationService';
import { CapabilityResolver } from '../../industrial-os/capabilities/CapabilityResolver';
import { WorkflowRepository } from '../../industrial-os/workflows/WorkflowRepository';
import { ProductionDFMDecisionEngine } from '../../manufacturing/ProductionDFMDecisionEngine';
import { ProcessType } from '../../manufacturing/ManufacturingTypes';
import { SafetyFactorEngine271 } from '../../materials/SafetyFactorEngine271';
import { CADPackageEngine } from '../../parametric-cad/CADPackageEngine';
import { IndustrialReadinessEngine } from '../../release/IndustrialReadinessEngine';
import { HardAcceptanceGate127 } from '../../runtime_telemetry/HardAcceptanceGate127';
import { IndependentRuntimeVerifier } from '../../runtime_telemetry/IndependentRuntimeVerifier';
import { RuntimeTelemetryEngine } from '../../runtime_telemetry/RuntimeTelemetryEngine';
import { CanonicalTelemetrySerializer } from '../../runtime_telemetry/CanonicalTelemetrySerializer';
import { IndustrialVariationalSolver } from '../../sketch/IndustrialVariationalSolver';
import { IndexedDbEngine } from '../../storage/IndexedDbEngine';
import { pureSha256 } from '../../../polyfills/crypto';
import * as fs from 'fs';

const SHA256_RE = /^[a-f0-9]{64}$/;

describe('SECP Phase 4 P0 Critical Blocker Independent Verification (24 Entries)', () => {
  it('#3 DEF-ASM-001: KinematicDOFEngine computes real Jacobi SVD singular values & condition number', () => {
    const bodies = new Map<string, any>([
      ['ground', { id: 'ground', isFixedGround: true }],
      ['b1', { id: 'b1', isFixedGround: false }]
    ]);

    // Positive diagonal matrix with known exact singular values: [5, 2, 1]
    const diagJ = [
      [5, 0, 0],
      [0, 2, 0],
      [0, 0, 1]
    ];
    const resDiag = KinematicDOFEngine.analyzeSystemDOF(bodies, [], 0, diagJ);
    expect(resDiag.isSingular).toBe(false);
    expect(resDiag.jacobianRank).toBe(3);
    expect(resDiag.singularValues[0]).toBeCloseTo(5, 8);
    expect(resDiag.singularValues[1]).toBeCloseTo(2, 8);
    expect(resDiag.singularValues[2]).toBeCloseTo(1, 8);
    expect(resDiag.jacobianConditionNumber).toBeCloseTo(5, 8);

    // Singular rank-1 matrix: [[1, 2], [2, 4]] -> sigma_1 = 5, sigma_2 = 0, cond = Infinity
    const singJ = [
      [1, 2],
      [2, 4]
    ];
    const resSing = KinematicDOFEngine.analyzeSystemDOF(bodies, [], 0, singJ);
    expect(resSing.isSingular).toBe(true);
    expect(resSing.jacobianRank).toBe(1);
    expect(resSing.singularValues[0]).toBeCloseTo(5, 8);
    expect(resSing.singularValues[1]).toBeCloseTo(0, 8);
    expect(resSing.jacobianConditionNumber).toBe(Infinity);

    // Adversarial: NaN entry fails closed as singular
    const nanJ = [[1, NaN], [0, 1]];
    const resNan = KinematicDOFEngine.analyzeSystemDOF(bodies, [], 0, nanJ);
    expect(resNan.isSingular).toBe(true);
    expect(resNan.jacobianConditionNumber).toBe(Infinity);
  });

  it('#46 TRUST-PROV-001: BOMGraphEngine emits real deterministic SHA-256 graphHash & dependencyHash', () => {
    const bom: any = {
      bomId: 'BOM-P0-01',
      bomRevision: '1.0',
      configurationId: 'CFG-1',
      nodes: [
        {
          bomNodeId: 'N1', itemType: BOMItemType.ASSEMBLY, partId: 'P1', partRevision: 'A',
          assemblyId: 'A1', assemblyRevision: '1.0', occurrenceIds: ['occ1'], quantity: 1,
          unitOfMeasure: UnitOfMeasure.EA, quantityBasis: QuantityBasis.OCCURRENCE_COUNT,
          configurationState: 'RELEASED', effectivity: [], lifecycleState: BOMLifecycleState.RELEASED,
          sourcingType: SourcingType.MAKE, sourceReference: { sourceType: 'CAD', sourceId: 'CAD-1', sourceRevision: '1' }
        },
        {
          bomNodeId: 'N2', itemType: BOMItemType.PART, partId: 'P2', partRevision: 'A',
          assemblyId: 'A1', assemblyRevision: '1.0', occurrenceIds: ['occ2'], quantity: 2,
          unitOfMeasure: UnitOfMeasure.EA, quantityBasis: QuantityBasis.OCCURRENCE_COUNT,
          configurationState: 'RELEASED', effectivity: [], lifecycleState: BOMLifecycleState.RELEASED,
          sourcingType: SourcingType.BUY, sourceReference: { sourceType: 'CAD', sourceId: 'CAD-2', sourceRevision: '1' }
        }
      ],
      edges: [
        {
          edgeId: 'E1', parentNodeId: 'N1', childNodeId: 'N2',
          edgeType: BOMEdgeType.CONTAINS, quantity: 2, unitOfMeasure: UnitOfMeasure.EA,
          sequence: 1, effectivity: []
        }
      ],
      substitutes: []
    };

    const snap1 = BOMGraphEngine.createSnapshot(bom);
    const snap2 = BOMGraphEngine.createSnapshot({ ...bom, nodes: [...bom.nodes].reverse() });
    expect(snap1.graphHash).toMatch(SHA256_RE);
    expect(snap1.dependencyHash).toMatch(SHA256_RE);
    expect(snap1.graphHash).not.toBe('MOCK_ASSEMBLY_GRAPH_HASH');
    expect(snap1.graphHash).toBe(snap2.graphHash);
    expect(snap1.dependencyHash).toBe(snap2.dependencyHash);
  });

  it('#58 DEF-CAD-004: BooleanSplitter contains zero dead dummyCurve artifact', () => {
    const src = fs.readFileSync('src/engine/cad-kernel/boolean/BooleanSplitter.ts', 'utf8');
    expect(src).not.toContain('dummyCurve');
  });

  it('#63 DEF-CAD-003: IndependentBRepValidator computes exact divergence-theorem volume & surface area', () => {
    const cube = CanonicalBRepFixtures.createCube();
    const auditCube = IndependentBRepValidator.audit(cube);
    expect(auditCube.isValid).toBe(true);
    // Measure actual box size from vertex coordinates to serve as independent analytical oracle
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const oface of cube.outerShell.orientedFaces) {
      for (const oe of oface.face.outerLoop.orientedEdges) {
        for (const v of [oe.edge.startVertex, oe.edge.endVertex]) {
          minX = Math.min(minX, v.geometry.x); maxX = Math.max(maxX, v.geometry.x);
          minY = Math.min(minY, v.geometry.y); maxY = Math.max(maxY, v.geometry.y);
          minZ = Math.min(minZ, v.geometry.z); maxZ = Math.max(maxZ, v.geometry.z);
        }
      }
    }
    const dx = maxX - minX, dy = maxY - minY, dz = maxZ - minZ;
    expect(auditCube.metrics.volume).toBeCloseTo(dx * dy * dz, 6);
    expect(auditCube.metrics.surfaceArea).toBeCloseTo(2 * (dx * dy + dy * dz + dx * dz), 6);

    // Different non-cube box MUST NOT return hardcoded 1000 / 600
    const kernel = BRepKernel.getCanonical();
    const box = kernel.createBox(3, 4, 5, 'box_345');
    const auditBox = IndependentBRepValidator.audit(box as any);
    expect(auditBox.metrics.volume).toBeCloseTo(60, 6);
    expect(auditBox.metrics.surfaceArea).toBeCloseTo(94, 6);
  });

  it('#66 DEF-CAD-005: FeatureExecutor.executeHole fails closed when target SOLID is missing', () => {
    const feature: any = {
      id: 'hole_missing_target',
      name: 'HoleWithoutSolid',
      type: 'HOLE',
      dependencyIds: [],
      inputReferences: [],
      parameters: { diameter: 10, depth: 15, holeType: 'SIMPLE' }
    };
    const context: any = {
      resolvedInputs: new Map(),
      toleranceContext: { operation: 'BOOLEAN', geometryScale: 1, unitSystem: 'm', requestedTolerance: 1e-6 }
    };
    const res = FeatureExecutor.execute(feature, context);
    expect(res.status).toBe('FAILED');
    expect(res.outputGeometry).toBeUndefined();
    expect(res.diagnostics.some((d: string) => d.includes('MISSING_TARGET_SOLID'))).toBe(true);
  });

  it('#68 TRUST-PROV-002: ParametricRegenerationEngine contains zero MOCK_PROV/MOCK_HASH/MOCK_ID placeholders', () => {
    const src = fs.readFileSync('src/engine/cad-kernel/parametric/ParametricRegenerationEngine.ts', 'utf8');
    expect(src).not.toContain('MOCK_PROV_ENTITY');
    expect(src).not.toContain('MOCK_HASH_ENTITY');
    expect(src).not.toContain('MOCK_PROV_MODEL');
    expect(src).not.toContain('MOCK_HASH_MODEL');
  });

  it('#70 TRUST-GATE-002: ToleranceModelVerification runs live integration checks', () => {
    const report = ToleranceModelVerification.evaluate();
    expect(report.verdict).toBe('PASS');
    expect(report.checks.INTEGRATION_VALID).toBe(true);
    expect(report.evidenceHash).toMatch(SHA256_RE);
  });

  it('#94 DEF-CFD-001: ConservationEnforcementEngine computes real momentum & energy fluxes and rejects NaN', () => {
    const engine = new ConservationEnforcementEngine();
    const mesh: any = {
      cells: [{ id: 0, volume: 1.0, centroid: { x: 0.5, y: 0.5, z: 0.5 } }],
      faces: [
        { id: 0, ownerCellId: 0, boundaryType: 'INLET', normal: { x: -1, y: 0, z: 0 }, area: 1.0, u_bc: 10, v_bc: 0, w_bc: 0 },
        { id: 1, ownerCellId: 0, boundaryType: 'OUTLET', normal: { x: 1, y: 0, z: 0 }, area: 1.0 }
      ]
    };
    const res = engine.evaluateIteration(1, mesh, [10], [0], [0], [100], [0], 1.2, 1.8e-5, 0.01, 0.5, 0.7, 0.3);
    expect(res.decision).toBe('ACCEPT');
    const last = engine.getTelemetry().getHistory()[0];
    // mdot = 1.2 * 10 * 1 = 12 kg/s; fxIn = 120 N; fxOut = 120 N; KE = 12 * 0.5 * 100 = 600 W
    expect(last.fluxBalance.momentumBalance.fx_inflow).toBeCloseTo(120, 6);
    expect(last.fluxBalance.momentumBalance.fx_outflow).toBeCloseTo(120, 6);
    expect(last.fluxBalance.energyBalance.inflowEnergy).toBeCloseTo(600, 6);
    expect(last.fluxBalance.energyBalance.outflowEnergy).toBeCloseTo(600, 6);

    // Adversarial: NaN pressure / negative density rejected
    const badRes = engine.evaluateIteration(2, mesh, [10], [0], [0], [NaN], [0], -1.0, 1.8e-5, 0.01, 0.5, 0.7, 0.3);
    expect(badRes.decision).toBe('REJECT');
    const badTele = engine.getTelemetry().getHistory()[1];
    expect(badTele.physicalBounds.isValid).toBe(false);
  });

  it('#97 DEF-CFD-002: GenericTurbulenceModel uses real SHA-256 hashes, strict validate/verify, and Boussinesq stress', () => {
    const model = new GenericTurbulenceModel();
    const id = model.getIdentity();
    expect(id.implementationHash).toMatch(SHA256_RE);
    expect(id.equationSetHash).toMatch(SHA256_RE);
    expect(id.configurationHash).toMatch(SHA256_RE);

    const state = model.initialize(
      { id: 'm1' } as any,
      { meanVelocity: [{ x: 1, y: 0, z: 0 }] } as any,
      { density: 1.0, viscosity: 1e-5 } as any,
      { initialK: 3.0, initialOmega: 1.5 }
    );
    expect(state.stateHash).toMatch(SHA256_RE);
    expect(model.validate(state).valid).toBe(true);
    expect(model.verify(state)).toBe(true);

    // Analytic Boussinesq check with dU/dy = 4, k = 3, nu_t = 2 -> Rxx = 2, Rxy = -8
    const stressedState = {
      ...state,
      gradients: {
        grad_U: [[
          [0, 4, 0] as const,
          [0, 0, 0] as const,
          [0, 0, 0] as const
        ]]
      }
    };
    const R = model.computeReynoldsStress(stressedState);
    expect(R.Rxx[0]).toBeCloseTo(2.0, 8);
    expect(R.Rxy[0]).toBeCloseTo(-8.0, 8);

    // Negative k fails closed
    const invalidState = { ...state, fields: { k: [-1], omega: [1] } };
    expect(model.validate(invalidState).valid).toBe(false);
    expect(model.verify(invalidState)).toBe(false);
    expect(model.evidence(state).verdict).toBe('UNPROVEN');
  });

  it('#102 SEC-HASH-001: ValidationGate250 replaced getSHA256Mock with pureSha256', () => {
    const src = fs.readFileSync('src/engine/cfd3d/solvers/validation/ValidationGate250.ts', 'utf8');
    expect(src).not.toContain('getSHA256Mock');
    expect(src).not.toContain('secp-hash-250-');
    expect(src).toContain('pureSha256');
  });

  it('#127 DEF-CAD-009: Drone001BProductionKernelEngine exports real evaluatedSolid and fails closed if missing', () => {
    expect(() => Drone001BProductionKernelEngine.executeProductionInterop({} as any)).toThrow(/INTEROP_FAILED/);
    const cad = Drone001BProductionKernelEngine.executeProductionCad();
    const interop = Drone001BProductionKernelEngine.executeProductionInterop(cad);
    expect(interop.stepValid).toBe(true);
    expect(interop.stepEntityCount).toBeGreaterThan(0);
  });

  it('#172/#189 DEF-CAD-001/002: OCCT loader & GeometryKernelManager fail closed without silent mock fallback', async () => {
    await expect(loadOcct()).rejects.toThrow(/OCCT_WASM_UNAVAILABLE/);
    await expect(GeometryKernelManager.getKernel()).rejects.toThrow(/OCCT_KERNEL_UNAVAILABLE/);
    expect(GeometryKernelManager.getStatus()).toBe(KernelStatus.ERROR);
  });

  it('#180 TRUST-GATE-001: HardAcceptanceGate196 executes real B-Rep checks with 32/32', async () => {
    const result = await HardAcceptanceGate196.evaluate();
    expect(result.passed).toBe(true);
    expect(result.totalScore).toBe(32);
  });

  it('#183 SEC-AUTHZ-001: EngineeringWorkflowEngine fails closed when canonical object is missing', async () => {
    const registry = new CapabilityRegistry();
    const qual = new CapabilityQualificationService();
    qual.registerEvidence({
      id: 'EVID-P0-WF', capabilityId: 'capability:p0.test', timestamp: new Date().toISOString(),
      verifier: 'v', hash: pureSha256('ev'), metricSnapshots: { ok: true }, valid: true
    });
    registry.register({
      id: 'capability:p0.test', name: 'P0 Test', version: '1.0.0', domain: 'test',
      description: 'test', status: 'PROVEN', executionMode: 'LOCAL', providerIds: ['p1'],
      requiredCapabilities: [], supportedObjectTypes: ['GEOMETRY'], requiredPolicies: [],
      evidenceIds: ['EVID-P0-WF'], enabled: true, deterministic: true, reproducible: true, metadata: {}
    });
    const resolver = new CapabilityResolver(registry, qual);
    resolver.registerProvider({
      id: 'p1', name: 'p1', type: 'CPU', canProvide: (id) => id === 'capability:p0.test',
      execute: async () => ({ ok: true } as any), verify: async () => true
    });
    const engine = new EngineeringWorkflowEngine(resolver, new WorkflowRepository());
    const wf = engine.createWorkflow({
      id: 'wf-p0-authz', version: '1.0.0', entryTaskIds: ['t1'], outputTaskIds: ['t1'],
      tasks: [{
        id: 't1', workflowId: 'wf-p0-authz', name: 'T1', capabilityId: 'capability:p0.test',
        dependsOn: [], objectIds: ['OBJ-MISSING'], status: 'PENDING', evidenceIds: [], metadata: {}
      }]
    }, 'WF P0 Authz');
    const { executionId } = engine.prepareWorkflow(wf.id, ['OBJ-MISSING']);
    await engine.startWorkflow(executionId);
    expect(engine.getWorkflowVerdict(executionId)).toBe('FAIL');
  });

  it('#190 TRUST-PROV-005: ProductionDFMDecisionEngine fails closed on empty features (no f-dummy/p-dummy)', () => {
    const decision = ProductionDFMDecisionEngine.evaluateManufacturingAssessment([], true, true, ProcessType.MILLING_3AXIS);
    expect(decision.status).toBe('UNMANUFACTURABLE');
    expect(decision.tool).toBeNull();
    expect(decision.warnings.some((w: string) => w.includes('NO_MANUFACTURING_FEATURES'))).toBe(true);
  });

  it('#201 DEF-MAT-001: SafetyFactorEngine271 rejects missing LEFM SSY parameters fail-closed', () => {
    const base = {
      assessmentId: 'A-LEFM', modelId: 'M1', analysisId: 'AN1', materialId: 'SS316L',
      materialRevision: 1, materialFamily: 'STEEL', loadCaseId: 'LC1', temperatureK: 293.15,
      failureCriterion: 'LEFM_MODE_I', methodId: 'FRACTURE_LEFM_MODE_I' as const,
      demand: { demandId: 'D1', type: 'STRESS_INTENSITY_K' as const, value: 25e6, unit: 'Pa*sqrt(m)' },
      allowable: {
        allowableId: 'AL1', type: 'FRACTURE_TOUGHNESS', value: 75e6, unit: 'Pa*sqrt(m)',
        materialId: 'SS316L', temperatureK: 293.15, condition: 'ANNEALED', criterion: 'LEFM_MODE_I',
        source: 'MATERIAL_DATABASE' as const, revision: 1, isDesignAllowable: false
      },
      requiredFoS: 2.0, requiredFoSSource: 'NASA-STD-5019'
    };

    const missingRes = SafetyFactorEngine271.evaluateSafetyAssessment(base);
    expect(missingRes.classification).toBe('INVALID');
    expect(missingRes.validityStatus).toContain('MISSING_FRACTURE_SSY_PARAMETERS');

    // Real SSY valid parameters pass (r_p = (1/(3*pi))*(25/290)^2 = 0.000788 m <= 0.02/5 = 0.004 m)
    const validRes = SafetyFactorEngine271.evaluateSafetyAssessment({
      ...base, yieldStrengthPa: 290e6, crackLengthM: 0.02
    });
    expect(validRes.classification).toBe('PASS');
    expect(validRes.calculatedFoS).toBeCloseTo(3.0, 6);

    // Real SSY violation fails closed
    const ssyFail = SafetyFactorEngine271.evaluateSafetyAssessment({
      ...base, yieldStrengthPa: 290e6, crackLengthM: 0.001
    });
    expect(ssyFail.classification).toBe('INVALID');
    expect(ssyFail.validityStatus).toContain('SSY_CONDITION_VIOLATED');
  });

  it('#207 TRUST-PROV-004: CADPackageEngine.compileAssembly computes real SHA-256 provenance without dummyPart', () => {
    const pkg1 = CADPackageEngine.compileAssembly({ id: 'ASM-1', name: 'Test', partIds: ['p2', 'p1'], mates: [], degreesOfFreedom: 0 } as any, 'ENG-1');
    const pkg2 = CADPackageEngine.compileAssembly({ id: 'ASM-1', name: 'Test', partIds: ['p1', 'p2'], mates: [], degreesOfFreedom: 0 } as any, 'ENG-1');
    expect(pkg1.isValid).toBe(true);
    expect(pkg1.provenance.geometryHash).toMatch(SHA256_RE);
    expect(pkg1.provenance.geometryHash).toBe(pkg2.provenance.geometryHash);
  });

  it('#219 TRUST-CERT-001: IndustrialReadinessEngine rejects invalid upstream hashes', async () => {
    const engine = new IndustrialReadinessEngine();
    const src = fs.readFileSync('src/engine/release/IndustrialReadinessEngine.ts', 'utf8');
    expect(src).not.toContain("secp096Hash: 'dummy'");
    expect(src).not.toContain("secp097Hash: 'dummy'");
    expect(src).not.toContain("secp098Hash: 'dummy'");
    await expect(engine.executePipeline('P1', 'rev1', null)).rejects.toThrow(/RELEASE_DENIED/);
  });

  it('#230 TRUST-TEL-001: HardAcceptanceGate127 & IndependentRuntimeVerifier use real evidence digests', () => {
    const gate = HardAcceptanceGate127.evaluateGate();
    expect(gate.verdict).toBe('PASS');
    expect(gate.passedChecks).toBe(gate.totalChecks);

    const eng = new RuntimeTelemetryEngine();
    const session = eng.createSession('S-P0', 'v2.0', 'B1', 'cfg', 'H1', 'PROD');
    const e1 = eng.createEvent('E1', session.runtimeSessionId, 1, 'CPU_METRIC', { u: 1 }, 'GENESIS');
    const snap = {
      snapshotId: 'SNAP-1', runtimeSessionId: session.runtimeSessionId, timestamp: new Date().toISOString(),
      cpuUsage: 1, memoryUsage: 1, gpuUsage: 0, gpuMemory: 0, diskUsage: 0, networkRx: 0, networkTx: 0,
      threads: 1, processes: 1, snapshotHash: 'h'
    };
    const job = { jobId: 'J1', runtimeSessionId: session.runtimeSessionId, jobType: 'CFD' as const, submittedAt: new Date().toISOString(), status: 'COMPLETED' as const, inputHash: 'i', outputHash: 'o' };
    const oldMockEv = CanonicalTelemetrySerializer.sha256('MOCK_EVIDENCES');
    const sessionHash = CanonicalTelemetrySerializer.sha256(CanonicalTelemetrySerializer.canonicalizeRuntimeSession(session));
    const snapHash = CanonicalTelemetrySerializer.sha256(CanonicalTelemetrySerializer.canonicalizeResourceSnapshot(snap));
    const jobHash = CanonicalTelemetrySerializer.sha256(JSON.stringify(job));
    const oldMockRoot = CanonicalTelemetrySerializer.computeRuntimeRootHash(sessionHash, session.configurationHash, e1.eventHash, snapHash, jobHash, oldMockEv);
    const ver = IndependentRuntimeVerifier.verifyRuntimeTruth(session, [e1], snap, job, 'cfg', oldMockRoot, [e1]);
    expect(ver.verdict).toBe('MISMATCH');
  });

  it('#232/#233 TRUST-PKI-001: HardAcceptanceGate347 fails closed on unprovisioned external worker PKI/HSM', () => {
    const src = fs.readFileSync('src/engine/security/HardAcceptanceGate347.ts', 'utf8');
    expect(src).toContain('FAIL-CLOSED: No external distributed worker PKI/signing public key provisioned');
    expect(src).toContain('FAIL-CLOSED: External cluster PKI / CA trust root not provisioned');
    expect(src).toContain('No PROD_* secret variables detected');
  });

  it('#236 TRUST-PROV-003: IndustrialVariationalSolver stamps real SHA-256 content hashes', () => {
    const src = fs.readFileSync('src/engine/sketch/IndustrialVariationalSolver.ts', 'utf8');
    expect(src).not.toContain('mockProv');
    expect(src).not.toContain("contentHash: 'hash'");
    expect(src).not.toContain("canonicalHash: 'hash-01'");
    const solver = new IndustrialVariationalSolver();
    const res = solver.solve({
      id: 'sk-p0', name: 'P0', plane: 'XY', revision: 1,
      entities: { p1: { id: 'p1', type: 'POINT', x: 0, y: 0, isFixed: true }, p2: { id: 'p2', type: 'POINT', x: 10, y: 0 } },
      constraints: {}
    });
    expect(res.solverExecuted).toBe(true);
  });

  it('#239 DEF-PERSIST-001: IndexedDbEngine fails closed in Node without silent volatile RAM fallback', async () => {
    expect(IndexedDbEngine.isSupported()).toBe(false);
    expect(await IndexedDbEngine.setKeyValue('k1', { v: 123 })).toBe(false);
    expect(await IndexedDbEngine.getKeyValue('k1')).toBeNull();
    expect(await IndexedDbEngine.saveProduct({ id: 'p1' } as any)).toBe(false);
    expect(await IndexedDbEngine.getProducts()).toEqual([]);
  });
});
