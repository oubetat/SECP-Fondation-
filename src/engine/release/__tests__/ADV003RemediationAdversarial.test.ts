import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import { HashUtility } from '../../cfd3d/HashUtility';
import { IndependentComparisonEngine } from '../../validation/IndependentComparisonEngine';
import { DeviationAuditor } from '../../manufacturing/simulation/DeviationAuditor';
import { ToolpathSimulationEngine } from '../../manufacturing/simulation/ToolpathSimulationEngine';
import { CertificationEngine } from '../../interop/certification/CertificationEngine';
import { StateIdentityService } from '../../state_sync/StateIdentityService';
import { EvidenceLineageResolver } from '../../evidence/ledger/EvidenceLineageResolver';
import { KOmegaSSTModel } from '../../cfd3d/turbulence/models/rans/KOmegaSSTModel';
import { TurbulenceComparisonEngine } from '../../cfd3d/turbulence/comparison/TurbulenceComparisonEngine';
import { SensorQualityEngine } from '../../digital_twin/SensorIntegrationEngine';
import { ControlRegistry } from '../../adse/p8/ControlRegistry';
import { ControlExecutionEngine } from '../../adse/p8/ControlExecutionEngine';
import { ShaftStandardRegistry } from '../../assembly/shaft/ShaftStandardRegistry';
import { CfdMesh, CfdMeshMetrics } from '../../cfd3d/mesh/CfdMesh';
import { CfdNode, CfdCell, CfdCellType } from '../../cfd3d/mesh/CfdGeneralMeshTypes';
import { MeshQualityEngine } from '../../physics/mesh/MeshQualityEngine';
import { CompressibleShockSensor } from '../../cfd3d/adaptive/CompressibleShockSensor';
import { NURBSReconstructionEngine322 } from '../../reverse_engineering/surfaces/NURBSReconstructionEngine322';
import { EngineeringOptimizationEngine } from '../../fem/core/EngineeringOptimizationEngine';
import { LaminarDiscretization } from '../../cfd3d/solvers/laminar/LaminarDiscretization';
import { RansDiagnostics } from '../../cfd3d/solvers/rans/RansDiagnostics';
import { RansEvidence } from '../../cfd3d/solvers/rans/RansEvidence';
import { RansFormulation, RansSolverVerdict, TurbulenceStateVerdict, RansClosureCapability } from '../../cfd3d/solvers/rans/RansSolverTypes';
import { ConservationVerdict, EnergySolveStatus } from '../../cfd3d/solvers/laminar/LaminarSolverTypes';
import { RootCauseVerificationGate } from '../../engineering_ai/root_cause/RootCauseVerificationGate';
import { ViewportDragController } from '../../gcs3d/ViewportDragController';
import { pureSha256 } from '../../../polyfills/crypto';

describe('ADV-P0-003 Forensic Remediation Adversarial Suite', () => {
  it('1. HashUtility.sha256 matches Node crypto SHA-256 bit-for-bit', () => {
    for (const input of ['', 'test-123', 'SECP-ENGINEERING-TRUTH-Ω', JSON.stringify({ a: 1, b: [2, 3] })]) {
      const expected = crypto.createHash('sha256').update(input, 'utf8').digest('hex');
      expect(HashUtility.sha256(input)).toBe(expected);
      expect(HashUtility.sha256(input)).toHaveLength(64);
    }
  });

  it('2. IndependentComparisonEngine produces deterministic SHA-256 evidence hash independent of wall-clock time', async () => {
    const engine = new IndependentComparisonEngine();
    const pkg: any = {
      manifest: { packageId: 'pkg-1', rootHash: 'r'.repeat(64) },
      result: { metrics: { stress: 100 }, summary: { stress: 100 } },
      expectedReference: { expectedValues: { stress: 101 } },
      toleranceContract: {
        tolerances: [{ metric: 'stress', absoluteTolerance: 5, relativeTolerance: 0.05 }]
      }
    };
    const r1 = await engine.compare(pkg);
    await new Promise(r => setTimeout(r, 15));
    const r2 = await engine.compare(pkg);
    expect(r1.evidenceHash).toBe(r2.evidenceHash);
    expect(r1.evidenceHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('3. DeviationAuditor is deterministic (no Math.random) and sensitive to target mismatch', () => {
    const stock: any = {
      boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 100, z: 50 } },
      volume: 100 * 100 * 50
    };
    const matched: any = { aabb: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 100, z: 50 } } };
    const oversized: any = { aabb: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 100, z: 70 } } };
    const r1 = DeviationAuditor.analyze(stock, oversized);
    const r2 = DeviationAuditor.analyze(stock, oversized);
    const rMatch = DeviationAuditor.analyze(stock, matched);
    expect(r1).toEqual(r2);
    expect(r1.points.length).toBe(100);
    expect(r1.maxDeviation).toBeGreaterThan(rMatch.maxDeviation);
  });

  it('4. ToolpathSimulationEngine failure package fails closed (passed === false)', async () => {
    const contract: any = {
      contractId: 'c-1',
      tolerancePolicy: { gougeToleranceMM: 0.05, excessToleranceMM: 0.05 },
      samplingPolicy: { maxStepMM: 1.0, maxAngleDeg: 5 }
    };
    const model: any = {
      stock: { boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 100, z: 50 } }, volume: 500000 },
      target: { aabb: { min: { x: 10, y: 10, z: 10 }, max: { x: 90, y: 90, z: 40 } } },
      toolpath: { points: [] }
    };
    const engine = new ToolpathSimulationEngine(contract, model);
    const failPkg = await engine.runSimulation();
    expect(failPkg.gateResult.passed).toBe(false);
    expect(failPkg.gateResult.passedChecks).toBeLessThan(failPkg.gateResult.totalChecks);
  });

  it('5. CertificationEngine never emits fake SHA256-RSA-MOCK labels', async () => {
    const cert = await CertificationEngine.certify({
      secpVersion: '3.0.0',
      kernelVersion: '1.0.0',
      formatVersions: { STEP: 'AP242' },
      scope: { formats: ['STEP'], operations: ['ROUND_TRIP'], engineeringDomains: ['GEOMETRY' as any] },
      evidencePackages: [
        {
          packageId: 'pkg-cert-1',
          sourceBaseline: { objectId: 'obj-1', revisionId: 'rev-1' },
          externalKernelIdentity: { vendor: 'OpenCASCADE', product: 'OCCT', version: '7.7' },
          differenceReport: { categories: { GEOMETRY: { fidelityStatus: 'PROVEN' } } }
        } as any
      ]
    });
    expect(cert.signature.signatureAlgorithm).not.toMatch(/MOCK/i);
    expect(cert.signature.signatureAlgorithm).toBe('SHA256-CANONICAL-SEAL');
    expect(cert.signature.signingIdentity).toBe('SECP_LOCAL_INTEGRITY_SEAL_NO_HSM');
    expect(cert.canonicalHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('6. StateIdentityService rejects missing parentStateHash and tampered payloads', async () => {
    const { CanonicalStateSerializer } = await import('../../state_sync/CanonicalStateSerializer');
    const payload = { x: 10, y: 20 };
    const payloadHash = CanonicalStateSerializer.sha256(CanonicalStateSerializer.canonicalizePayload(payload));
    const state: any = {
      entityId: 'ent-1',
      stateVersion: 2,
      schemaVersion: '1.0',
      payload,
      payloadHash,
      parentStateId: 's0',
      dependencyFingerprint: 'dep-0',
      stateHash: 'a'.repeat(64)
    };
    const missingParent = StateIdentityService.verifyStateIdentity(state);
    expect(missingParent.valid).toBe(false);
    expect(missingParent.error).toBe('MISSING_PARENT_STATE_HASH');

    const tampered = StateIdentityService.verifyStateIdentity({ ...state, payload: { x: 999, y: 20 } }, 'b'.repeat(64));
    expect(tampered.valid).toBe(false);
    expect(tampered.error).toBe('PAYLOAD_HASH_MISMATCH');
  });

  it('7. EvidenceLineageResolver delegates cleanly and rejects empty IDs', () => {
    const fakeQuery = {
      getEvidenceLineage: (id: string) => ({ evidenceId: id, parents: ['p1'], children: [], depth: 1 })
    };
    expect(() => EvidenceLineageResolver.resolve('', fakeQuery as any)).toThrow();
    expect(EvidenceLineageResolver.resolve('ev-1', fakeQuery as any).evidenceId).toBe('ev-1');
  });

  it('8. KOmegaSSTModel responds to velocity gradient strength and TurbulenceComparisonEngine runs real residuals', () => {
    const model = new KOmegaSSTModel();
    const mesh: any = {
      meshId: 'm-turb',
      boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 3, y: 1, z: 1 } },
      cells: [0, 1, 2].map(i => ({
        cellId: i, volume: 1, centroid: { x: i + 0.5, y: 0.1 * (i + 1), z: 0.5 }, faceIds: [],
        neighborCellIds: [i > 0 ? i - 1 : -1, i < 2 ? i + 1 : -1],
        boundaryFaceIds: [], skewness: 0, aspectRatio: 1, nonOrthogonalityDeg: 0
      })),
      faces: [],
      boundaries: []
    };
    const fluid: any = { density: 1.225, densityKgM3: 1.225, viscosity: 1.8e-5, viscosityPaS: 1.8e-5 };
    const sLow0 = model.initialize(mesh, fluid, 1.0, 1.0);
    const sHigh0 = model.initialize(mesh, fluid, 10.0, 1.0);
    const velLow = [{ x: 1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }];
    const velHigh = [{ x: 10, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }];
    const gradLow = mesh.cells.map(() => [[0, 1, 0], [0, 0, 0], [0, 0, 0]]);
    const gradHigh = mesh.cells.map(() => [[0, 20, 0], [0, 0, 0], [0, 0, 0]]);
    const sLow1 = model.updateTurbulenceState(sLow0, velLow, gradLow, [0, 0, 0], 1.225, 1.8e-5, mesh, 0.01);
    const sHigh1 = model.updateTurbulenceState(sHigh0, velHigh, gradHigh, [0, 0, 0], 1.225, 1.8e-5, mesh, 0.01);
    expect(sHigh1[0][2]).not.toBe(sLow1[0][2]);
    expect(sHigh1[0][0]).toBeGreaterThan(sLow1[0][0]);

    const cmp = TurbulenceComparisonEngine.compareModels(
      mesh,
      fluid,
      [],
      10,
      1.0,
      ['KOMEGA_SST', 'KEPSILON_STANDARD'],
      5
    );
    expect(cmp.results.length).toBe(2);
    expect(cmp.results[0].meanNut).not.toBe(cmp.results[1].meanNut);
    expect(Number.isFinite(cmp.results[0].massConservationError)).toBe(true);
  });

  it('9. SensorQualityEngine.computeFFTSpectrum accurately recovers multi-tone sine peaks without random noise', () => {
    const sampleRate = 1000;
    const N = 256;
    const signal = Array.from({ length: N }, (_, n) => {
      const t = n / sampleRate;
      return 1.2 * Math.sin(2 * Math.PI * 62.5 * t) + 0.5 * Math.sin(2 * Math.PI * 187.5 * t);
    });
    const spec1 = SensorQualityEngine.computeFFTSpectrum(signal, sampleRate);
    const spec2 = SensorQualityEngine.computeFFTSpectrum(signal, sampleRate);
    expect(spec1).toEqual(spec2);
    let peakIdx = 0;
    for (let i = 1; i < spec1.amplitude.length; i++) {
      if (spec1.amplitude[i] > spec1.amplitude[peakIdx]) peakIdx = i;
    }
    expect(Math.abs(spec1.frequency[peakIdx] - 62.5)).toBeLessThan(5);
    expect(Math.abs(spec1.amplitude[peakIdx] - 1.2)).toBeLessThan(0.15);
  });

  it('10. ControlExecutionEngine responds to PID gains and plant parameters', async () => {
    const plant: any = {
      id: 'p1',
      systemId: 'sys1',
      controlSystemId: 'cs1',
      canonicalArchitectureId: 'arch1',
      plantModelType: 'STATE_SPACE',
      stateVariables: [{ name: 'x', unit: 'm', initialValue: 0, minLimit: -100, maxLimit: 100 }],
      controlInputs: [{ name: 'u', unit: 'N', minLimit: -50, maxLimit: 50, defaultLevel: 0 }],
      measurements: [{ name: 'y', sourceStateVariable: 'x', unit: 'm', samplingRateHz: 10 }],
      parameters: { a: 0.2, b: 1.5 },
      configurationId: 'cfg1',
      revisionId: 'r1'
    };
    const makeController = (id: string, kp: number): any => ({
      id,
      systemId: 'sys1',
      controlSystemId: 'cs1',
      displayName: `PID-${kp}`,
      laws: [{
        id: `law-${kp}`,
        name: 'PID',
        lawType: 'PID',
        parameters: [
          { key: 'setpoint', value: 10, unit: 'm' },
          { key: 'kp', value: kp, unit: '' },
          { key: 'ki', value: 0.2, unit: '' },
          { key: 'kd', value: 0.05, unit: '' }
        ]
      }]
    });
    const controllers: Record<string, any> = {
      cLow: makeController('cLow', 0.5),
      cHigh: makeController('cHigh', 3.0)
    };
    const loops: Record<string, any> = {
      lLow: { id: 'lLow', plantId: 'p1', controllerId: 'cLow' },
      lHigh: { id: 'lHigh', plantId: 'p1', controllerId: 'cHigh' }
    };
    const stubRegistry: any = {
      getLoop: (id: string) => loops[id],
      getPlant: () => plant,
      getController: (id: string) => controllers[id]
    };

    const eng = new ControlExecutionEngine(stubRegistry);
    const rLow = await eng.solve({ requestId: '1', engineeringObjectId: 'arch1', revisionId: 'r1', pluginId: 'p', pluginVersion: '1', executionKind: 'control-simulation', parameters: { loopId: 'lLow', durationSeconds: 0.5, timeStepSeconds: 0.1 } }, {});
    const rHigh = await eng.solve({ requestId: '2', engineeringObjectId: 'arch1', revisionId: 'r1', pluginId: 'p', pluginVersion: '1', executionKind: 'control-simulation', parameters: { loopId: 'lHigh', durationSeconds: 0.5, timeStepSeconds: 0.1 } }, {});
    expect(rHigh.rawResults.inputTrajectories.u[0]).toBeGreaterThan(rLow.rawResults.inputTrajectories.u[0]);
  });

  it('11. ShaftStandardRegistry scales with diameter and rejects non-positive inputs', () => {
    expect(ShaftStandardRegistry.getKeywayForDiameter(25).width).toBe(8);
    expect(ShaftStandardRegistry.getKeywayForDiameter(40).width).toBe(12);
    expect(ShaftStandardRegistry.getKeywayForDiameter(60).width).toBe(18);
    expect(() => ShaftStandardRegistry.getKeywayForDiameter(0)).toThrow();
    expect(() => ShaftStandardRegistry.getSnapRingForDiameter(-5)).toThrow();
  });

  it('12. CfdMeshMetrics computes real hexahedron volume (24) and MeshQualityEngine computes real aspect ratio (10)', () => {
    const m = new CfdMesh('hex-adv');
    [[0, 0, 0], [2, 0, 0], [2, 3, 0], [0, 3, 0], [0, 0, 4], [2, 0, 4], [2, 3, 4], [0, 3, 4]].forEach((p, i) => m.addNode(new CfdNode(`n${i}`, p[0], p[1], p[2])));
    m.addCell(new CfdCell('c0', ['n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7'], CfdCellType.HEXAHEDRON));
    CfdMeshMetrics.calculate(m);
    expect(m.cells.get('c0')!.volume).toBeCloseTo(24, 6);

    const hexNodes = [
      { nodeId: '0', coordinates: [0, 0, 0] }, { nodeId: '1', coordinates: [10, 0, 0] },
      { nodeId: '2', coordinates: [10, 2, 0] }, { nodeId: '3', coordinates: [0, 2, 0] },
      { nodeId: '4', coordinates: [0, 0, 1] }, { nodeId: '5', coordinates: [10, 0, 1] },
      { nodeId: '6', coordinates: [10, 2, 1] }, { nodeId: '7', coordinates: [0, 2, 1] }
    ];
    const report = MeshQualityEngine.computeMeshQuality(hexNodes as any, [{ elementId: 'h1', type: 'HEXAHEDRON', nodeIds: ['0', '1', '2', '3', '4', '5', '6', '7'] }] as any);
    expect(report.maxAspectRatio).toBeCloseTo(10, 6);
  });

  it('13. CompressibleShockSensor yields high Ducros in compression and zero in pure shear', () => {
    const makeChain = () => ({
      meshId: 'shock-test',
      cells: [0, 1, 2].map(i => ({
        cellId: i, volume: 1, centroid: { x: i, y: 0, z: 0 }, faceIds: [],
        neighborCellIds: [i > 0 ? i - 1 : -1, i < 2 ? i + 1 : -1],
        boundaryFaceIds: [], skewness: 0, aspectRatio: 1, nonOrthogonalityDeg: 0
      })),
      faces: [], boundaries: []
    } as any);
    const fluid = { specificHeatRatioGamma: 1.4, specificGasConstantR: 287.05, referenceTemperatureK: 300 };
    const comp = CompressibleShockSensor.detectShocks(makeChain(), [500, 400, 200], [0, 0, 0], [0, 0, 0], [100000, 150000, 200000], fluid);
    const shear = CompressibleShockSensor.detectShocks(makeChain(), [0, 0, 0], [10, 20, 30], [0, 0, 0], [101325, 101325, 101325], fluid);
    expect(comp.maxDucrosSensor).toBeGreaterThan(0.99);
    expect(comp.shockDetected).toBe(true);
    expect(shear.maxDucrosSensor).toBeCloseTo(0, 6);
    expect(shear.shockDetected).toBe(false);
  });

  it('14. NURBSReconstructionEngine322 evaluates real rational tensor-product Cox-de Boor surface', () => {
    const eng = NURBSReconstructionEngine322.getInstance();
    const surf: any = {
      surfaceId: 's-adv', degreeU: 1, degreeV: 1, knotsU: [0, 0, 1, 1], knotsV: [0, 0, 1, 1],
      domainU: [0, 1], domainV: [0, 1], isRational: true, trimLoops: [],
      controlPoints: [
        [{ x: 0, y: 0, z: 0, weight: 1 }, { x: 0, y: 10, z: 0, weight: 1 }],
        [{ x: 10, y: 0, z: 0, weight: 1 }, { x: 10, y: 10, z: 20, weight: 1 }]
      ],
      metrics: { fitRmseMm: 0, maxDeviationMm: 0, parameterizationQuality: 1 },
      provenance: { sourceSurfaceId: 'src', algorithm: 'TEST', timestamp: '', isExact: true },
      status: 'VALIDATED'
    };
    const mid = eng.evaluate(surf, 0.5, 0.5);
    expect(mid.x).toBeCloseTo(5, 6);
    expect(mid.y).toBeCloseTo(5, 6);
    expect(mid.z).toBeCloseTo(5, 6);
  });

  it('15. EngineeringOptimizationEngine computes geometry-scaled mass instead of rho * 1.0', () => {
    const eng = new EngineeringOptimizationEngine() as any;
    const makeModel = (len: number) => ({
      nodes: new Map([['N1', { nodeId: 'N1', x: 0, y: 0, z: 0 }], ['N2', { nodeId: 'N2', x: len, y: 0, z: 0 }]]),
      elements: new Map([['E1', { elementId: 'E1', nodeIds: ['N1', 'N2'], materialId: 'M1', sectionId: 'S1', formulationId: 'BAR_1D' }]]),
      materials: new Map([['M1', { materialId: 'M1', E: 210000, nu: 0.3, density: 7.85e-9 }]]),
      sections: new Map([['S1', { sectionId: 'S1', area: 100 }]]),
      loads: [], boundaryConditions: []
    });
    const m1 = eng.calculateMetric(makeModel(100), {}, 'MASS');
    const m2 = eng.calculateMetric(makeModel(200), {}, 'MASS');
    expect(m2).toBeCloseTo(m1 * 2, 10);
  });

  it('16. LaminarDiscretization, RansDiagnostics, RansEvidence, RootCauseVerificationGate, ViewportDragController', () => {
    const c1 = [{ aP: 0, aN: new Map(), b: 0 }, { aP: 0, aN: new Map(), b: 0 }];
    const c2 = [{ aP: 0, aN: new Map(), b: 0 }, { aP: 0, aN: new Map(), b: 0 }];
    const face = { id: 0, ownerCellId: 0, neighborCellId: 1, area: 2.0, normal: [1, 0, 0] as const, isBoundary: false };
    LaminarDiscretization.assembleFaceFlux(face as any, 1, 0.1, [[0, 0, 0], [0, 0, 0]], [0, 0], c1 as any, 0, [[0, 0, 0], [1, 0, 0]]);
    LaminarDiscretization.assembleFaceFlux(face as any, 1, 0.1, [[0, 0, 0], [0, 0, 0]], [0, 0], c2 as any, 0, [[0, 0, 0], [2, 0, 0]]);
    expect(c1[0].aP).toBeCloseTo(c2[0].aP * 2, 10);

    const d = RansDiagnostics.compute(1.2, 1.8e-5, [0.1], [1e-4], 10, 0.5);
    expect(d.reynoldsNumber).toBeCloseTo((1.2 * 10 * 0.5) / 1.8e-5, 2);

    const ev = RansEvidence.generate({
      runId: 'r-1', solverVersion: '1.0', formulation: RansFormulation.STEADY_INCOMPRESSIBLE_RANS,
      meshHash: 'mh', materialHash: 'math', boundaryConditionHash: 'bh', initialStateHash: 'ih', configHash: 'ch', finalStateHash: 'fh',
      iterationCount: 5, convergenceState: RansSolverVerdict.CONVERGED, turbulenceStateVerdict: TurbulenceStateVerdict.VALID,
      closureCapability: RansClosureCapability.AVAILABLE,
      residualMetrics: { continuity: 0.0023, momentum: [0, 0, 0], turbulence: {}, maxResidual: 0.005 },
      massConservation: ConservationVerdict.CONSERVATIVE, momentumConservation: ConservationVerdict.CONSERVATIVE,
      energyStatus: EnergySolveStatus.NOT_SOLVED, failureCodes: [], diagnostics: [], timestamp: '2026-01-01T00:00:00Z'
    });
    expect(ev.outputHashes.evidence).toMatch(/^[a-f0-9]{64}$/);
    expect(ev.signature).toContain('SECP_LOCAL_INTEGRITY_SEAL_NO_HSM');
    expect(ev.metrics.massImbalance).toBeCloseTo(0.0023, 8);

    const payload = { ok: true };
    const goodHash = pureSha256(JSON.stringify(payload));
    expect(RootCauseVerificationGate.validateEvidenceIntegrity({ payload, evidenceHash: goodHash })).toBe(true);
    expect(RootCauseVerificationGate.validateEvidenceIntegrity({ payload: { ok: false }, evidenceHash: goodHash })).toBe(false);

    const drag = new ViewportDragController(
      {
        p1: { id: 'p1', name: 'P1', type: 'POINT_3D', isFixed: true, geometry: { type: 'POINT_3D', data: { x: 0, y: 0, z: 0, isFixed: true } } } as any,
        p2: { id: 'p2', name: 'P2', type: 'POINT_3D', geometry: { type: 'POINT_3D', data: { x: 50, y: 0, z: 0 } } } as any
      },
      [{ constraintId: 'c1', type: 'DISTANCE', entities: [{ entityId: 'p1' }, { entityId: 'p2' }], parameters: { targetDistance: 50 }, tolerance: 1e-4, priority: 100, driving: true } as any]
    );
    drag.startDrag('p2', { x: 50, y: 0, z: 0 });
    const updated = drag.updateDrag({ x: 30, y: 40, z: 0 });
    const p2Data = (updated.entities.p2.geometry as any).data;
    expect(Math.hypot(p2Data.x, p2Data.y, p2Data.z)).toBeCloseTo(50, 6);
    expect(p2Data.y).toBeCloseTo(40, 6);
  });
});
