import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import { BooleanSplitter } from '../../cad-kernel/boolean/BooleanSplitter';
import { GeometricTolerance } from '../../cad-kernel/predicates/GeometricTolerance';
import { Orientation, TopoShapeEnum, Solid, Face, Edge, Vertex, Loop, Shell } from '../../cad-kernel/topology/TopologyContracts';
import { ConservationEnforcementEngine } from '../../cfd3d/conservation/enforcement/ConservationEnforcementEngine';
import { GenericTurbulenceModel } from '../../cfd3d/solvers/rans/GenericTurbulenceModel';
import { FailureAnalysisEngine270 } from '../../materials/FailureAnalysisEngine270';
import { SafetyTestBattery271 } from '../../materials/SafetyTestBattery271';
import { HardAcceptanceGate196 } from '../../industrial-os/HardAcceptanceGate196';
import * as occtLoader from '../../kernels/occt/loader';
import { IndustrialReadinessEngine } from '../../release/IndustrialReadinessEngine';
import { QualityGate } from '../../verification/QualityGate';
import { HardAcceptanceGate347 } from '../../security/HardAcceptanceGate347';
import { IndexedDbEngine } from '../../storage/IndexedDbEngine';

const SHA256_RE = /^[a-f0-9]{64}$/i;

function makeChannelMesh(opts: {
  inletNormal?: [number, number, number];
  outletNormal?: [number, number, number];
  inletU?: number;
  inletV?: number;
  inletW?: number;
  inletArea?: number;
  outletArea?: number;
}) {
  const [inx, iny, inz] = opts.inletNormal ?? [-1, 0, 0];
  const [onx, ony, onz] = opts.outletNormal ?? [1, 0, 0];
  return {
    cells: [{ id: 0, volume: 1.0, centroid: { x: 0.5, y: 0, z: 0 }, faceIds: [0, 1] }],
    faces: [
      {
        id: 0,
        ownerCellId: 0,
        neighborCellId: -1,
        boundaryType: 'INLET',
        normal: { x: inx, y: iny, z: inz },
        area: opts.inletArea ?? 1.0,
        u_bc: opts.inletU ?? 10,
        v_bc: opts.inletV ?? 0,
        w_bc: opts.inletW ?? 0
      },
      {
        id: 1,
        ownerCellId: 0,
        neighborCellId: -1,
        boundaryType: 'OUTLET',
        normal: { x: onx, y: ony, z: onz },
        area: opts.outletArea ?? 1.0
      }
    ]
  } as any;
}

function makePeriodicFace(id: string, opts: { validUv: boolean; degenerateSeamEdge?: boolean; edgeCount?: number }): Face {
  const tol = GeometricTolerance.DEFAULT.absoluteLength;
  const vA: Vertex = { id: `${id}_vA`, shapeType: TopoShapeEnum.VERTEX, geometry: { x: 1, y: 0, z: 0 }, tolerance: tol };
  const vB: Vertex = { id: `${id}_vB`, shapeType: TopoShapeEnum.VERTEX, geometry: { x: 1, y: 0, z: 1 }, tolerance: tol };
  const vBdup: Vertex = { id: `${id}_vB_seam`, shapeType: TopoShapeEnum.VERTEX, geometry: { x: 1 + 1e-10, y: 0, z: 1 }, tolerance: tol };
  const vC: Vertex = { id: `${id}_vC`, shapeType: TopoShapeEnum.VERTEX, geometry: { x: 0, y: 1, z: 1 }, tolerance: tol };
  const vD: Vertex = { id: `${id}_vD`, shapeType: TopoShapeEnum.VERTEX, geometry: { x: 0, y: 1, z: 0 }, tolerance: tol };

  const mkEdge = (eid: string, s: Vertex, e: Vertex): Edge => ({
    id: eid,
    shapeType: TopoShapeEnum.EDGE,
    startVertex: s,
    endVertex: e,
    tolerance: tol,
    geometry: {
      evaluate: (t: number) => ({
        x: s.geometry.x + t * (e.geometry.x - s.geometry.x),
        y: s.geometry.y + t * (e.geometry.y - s.geometry.y),
        z: s.geometry.z + t * (e.geometry.z - s.geometry.z)
      }),
      domain: () => ({ uMin: 0, uMax: 1 })
    }
  });

  const orientedEdges =
    opts.edgeCount === 2
      ? [
          { edge: mkEdge(`${id}_e1`, vA, vB), orientation: Orientation.FORWARD },
          { edge: mkEdge(`${id}_e2`, vB, vA), orientation: Orientation.FORWARD }
        ]
      : [
          { edge: mkEdge(`${id}_e1`, vA, vB), orientation: Orientation.FORWARD },
          ...(opts.degenerateSeamEdge ? [{ edge: mkEdge(`${id}_seam`, vB, vBdup), orientation: Orientation.FORWARD }] : []),
          { edge: mkEdge(`${id}_e2`, vBdup, vC), orientation: Orientation.FORWARD },
          { edge: mkEdge(`${id}_e3`, vC, vD), orientation: Orientation.FORWARD },
          { edge: mkEdge(`${id}_e4`, vD, vA), orientation: Orientation.FORWARD }
        ];

  const loop: Loop = { id: `${id}_loop`, shapeType: TopoShapeEnum.LOOP, orientedEdges };
  const geometry = opts.validUv
    ? {
        type: 'CYLINDER',
        isPeriodic: true,
        evaluate: (u: number, v: number) => ({ x: Math.cos(u), y: Math.sin(u), z: v }),
        domain: () => ({ uMin: 0, uMax: 2 * Math.PI, vMin: 0, vMax: 1 })
      }
    : ({
        type: 'CYLINDER',
        isPeriodic: true,
        evaluate: () => ({ x: 0, y: 0, z: 0 }),
        domain: () => ({ uMin: 0, uMax: 0, vMin: NaN, vMax: 1 })
      } as any);

  return {
    id,
    shapeType: TopoShapeEnum.FACE,
    geometry,
    outerLoop: loop,
    innerLoops: []
  };
}

function makeSolidFromFaces(id: string, faces: Face[]): Solid {
  const shell: Shell = {
    id: `${id}_shell`,
    shapeType: TopoShapeEnum.SHELL,
    orientedFaces: faces.map(face => ({ face, orientation: Orientation.FORWARD }))
  };
  return { id, shapeType: TopoShapeEnum.SOLID, outerShell: shell, innerShells: [] };
}

describe('SECP Phase 4 — P0 Partial Closure Remediation & Reverification (002)', () => {
  it('#58 DEF-CAD-004: BooleanSplitter reconciles periodic seams, collapses degenerate seam edges, and flags unsupported periodic topology', () => {
    const facePeriodic = makePeriodicFace('cyl_face_1', { validUv: true, degenerateSeamEdge: true });
    const faceNoUv = makePeriodicFace('cyl_face_nouv', { validUv: false });
    const faceSub3 = makePeriodicFace('cyl_face_sub3', { validUv: true, edgeCount: 2 });

    const solidA = makeSolidFromFaces('solidA', [facePeriodic, faceNoUv]);
    const solidB = makeSolidFromFaces('solidB', [faceSub3]);

    const res = BooleanSplitter.splitSolids(solidA, solidB, [], GeometricTolerance.DEFAULT);
    const codes = res.diagnostics.map(d => d.code);

    expect(codes).toContain('PERIODIC_SEAM_EDGE_COLLAPSED');
    expect(codes).toContain('UNSUPPORTED_PERIODIC_TOPOLOGY');

    const collapsed = res.diagnostics.filter(d => d.code === 'PERIODIC_SEAM_EDGE_COLLAPSED' && d.entityId === 'cyl_face_1');
    expect(collapsed.length).toBe(1);
    expect(collapsed[0].details?.collapsedSeamEdgeCount).toBe(1);
    expect(collapsed[0].details?.remainingEdges).toBe(4);

    // Planar face split runtime check
    const tol = GeometricTolerance.DEFAULT.absoluteLength;
    const p1 = { x: 0, y: 0, z: 0 }, p2 = { x: 10, y: 0, z: 0 }, p3 = { x: 10, y: 10, z: 0 }, p4 = { x: 0, y: 10, z: 0 };
    const vs: Vertex[] = [p1, p2, p3, p4].map((p, i) => ({ id: `pv${i}`, shapeType: TopoShapeEnum.VERTEX, geometry: p, tolerance: tol }));
    const planarFace: Face = {
      id: 'pf1',
      shapeType: TopoShapeEnum.FACE,
      geometry: {
        type: 'PLANE',
        origin: p1,
        normal: { x: 0, y: 0, z: 1 },
        xDir: { x: 1, y: 0, z: 0 },
        evaluate: (u: number, v: number) => ({ x: u, y: v, z: 0 }),
        domain: () => ({ uMin: 0, uMax: 10, vMin: 0, vMax: 10 })
      },
      outerLoop: {
        id: 'ploop',
        shapeType: TopoShapeEnum.LOOP,
        orientedEdges: vs.map((v, i) => {
          const vn = vs[(i + 1) % vs.length];
          return {
            orientation: Orientation.FORWARD,
            edge: {
              id: `pe${i}`,
              shapeType: TopoShapeEnum.EDGE,
              startVertex: v,
              endVertex: vn,
              tolerance: tol,
              geometry: { evaluate: (t: number) => ({ x: v.geometry.x + t * (vn.geometry.x - v.geometry.x), y: v.geometry.y + t * (vn.geometry.y - v.geometry.y), z: 0 }), domain: () => ({ uMin: 0, uMax: 1 }) }
            }
          };
        })
      },
      innerLoops: []
    };
    const splitPlanar = BooleanSplitter.splitFaceByCurves(planarFace, 'sPlanar', [
      {
        id: 'ic1',
        sourceSurfaceAId: 'pf1',
        sourceSurfaceBId: 'pf2',
        curve3d: { evaluate: (t: number) => ({ x: 5, y: t * 10, z: 0 }), domain: () => ({ uMin: 0, uMax: 1 }) },
        points3d: [{ x: 5, y: 0, z: 0 }, { x: 5, y: 10, z: 0 }],
        intersectionType: 'PLANE_PLANE',
        tolerance: 1e-7,
        provenance: 'test'
      }
    ]);
    expect(splitPlanar.splitFaces.length).toBe(2);
  });

  it('#94 DEF-CFD-001: ConservationEnforcementEngine fails closed on finite mass/momentum/energy imbalances and edge cases', () => {
    const engine = new ConservationEnforcementEngine();

    // 1. Valid steady 1D channel -> ACCEPT
    const balanced = makeChannelMesh({ inletU: 10, inletArea: 1.0, outletArea: 1.0 });
    const rOk = engine.evaluateIteration(1, balanced, [10], [0], [0], [100], [0], 1.2, 1.8e-5, 0.01, 0.5, 0.7, 0.3);
    expect(rOk.decision).toBe('ACCEPT');
    expect(rOk.telemetry.mass.passed).toBe(true);

    // 2. Finite 400% mass creation error (inlet=12 kg/s, outlet=60 kg/s) -> REJECT
    const massErrorMesh = makeChannelMesh({ inletU: 10, inletArea: 1.0, outletArea: 5.0 });
    const rMass = engine.evaluateIteration(2, massErrorMesh, [10], [0], [0], [100], [0], 1.2, 1.8e-5, 0.01, 0.5, 0.7, 0.3);
    expect(rMass.decision).toBe('REJECT');
    expect(rMass.telemetry.mass.passed).toBe(false);
    const hMass = engine.getTelemetry().getHistory()[1];
    expect(hMass.mass.inletMassFluxKgS).toBeCloseTo(12, 6);
    expect(hMass.mass.outletMassFluxKgS).toBeCloseTo(60, 6);
    expect(hMass.mass.massImbalanceKgS).toBeCloseTo(48, 6);

    // 3. Balanced mass (12 kg/s in/out) but momentum & energy imbalance (lateral velocity jump at outlet) -> REJECT
    const momEnergyMesh = makeChannelMesh({ inletU: 10, inletV: 0, inletArea: 1.0, outletArea: 1.0 });
    const rMom = engine.evaluateIteration(3, momEnergyMesh, [10], [8], [0], [100], [0], 1.2, 1.8e-5, 0.01, 0.5, 0.7, 0.3);
    expect(rMom.decision).toBe('REJECT');
    const hMom = engine.getTelemetry().getHistory()[2];
    expect(hMom.mass.passed).toBe(true);
    expect(hMom.momentum.passed).toBe(false);
    expect(hMom.energy.passed).toBe(false);

    // 4. Zero-flow steady state -> ACCEPT
    const rZero = engine.evaluateIteration(4, makeChannelMesh({ inletU: 0 }), [0], [0], [0], [0], [0], 1.2, 1.8e-5, 0.01, 0.5, 0.7, 0.3);
    expect(rZero.decision).toBe('ACCEPT');

    // 5. NaN mass residual -> REJECT
    const rNan = engine.evaluateIteration(5, balanced, [10], [0], [0], [100], [NaN], 1.2, 1.8e-5, 0.01, 0.5, 0.7, 0.3);
    expect(rNan.decision).toBe('REJECT');

    // 6. Negative viscosity -> REJECT
    const rNegMu = engine.evaluateIteration(6, balanced, [10], [0], [0], [100], [0], 1.2, -1e-5, 0.01, 0.5, 0.7, 0.3);
    expect(rNegMu.decision).toBe('REJECT');

    // 7. Tolerance boundary: 4% mass error (passes mass/mom/energy) vs 6% mass error (fails mass -> REJECT)
    const mesh4pct = makeChannelMesh({ inletU: 10, inletArea: 1.0, outletArea: 1.04 });
    const r4 = engine.evaluateIteration(7, mesh4pct, [10], [0], [0], [100], [0], 1.2, 1.8e-5, 0.01, 0.5, 0.7, 0.3);
    expect(r4.telemetry.mass.passed).toBe(true);

    const mesh6pct = makeChannelMesh({ inletU: 10, inletArea: 1.0, outletArea: 1.06 });
    const r6 = engine.evaluateIteration(8, mesh6pct, [10], [0], [0], [100], [0], 1.2, 1.8e-5, 0.01, 0.5, 0.7, 0.3);
    expect(r6.telemetry.mass.passed).toBe(false);
    expect(r6.decision).toBe('REJECT');
  });

  it('#97 DEF-CFD-002: GenericTurbulenceModel maintains rho*k/omega parity, validates grad_U, computes Boussinesq P_k, and stays UNPROVEN', () => {
    const model = new GenericTurbulenceModel();

    // Invalid density in initialize fails closed
    expect(() =>
      model.initialize({ id: 'm' } as any, { meanVelocity: [[1, 0, 0]] } as any, { density: 0, viscosity: 1e-5 } as any, {})
    ).toThrow(/TURBULENCE_INVALID_MATERIAL/);
    expect(() =>
      model.initialize({ id: 'm' } as any, { meanVelocity: [[1, 0, 0]] } as any, { density: NaN, viscosity: 1e-5 } as any, {})
    ).toThrow(/TURBULENCE_INVALID_MATERIAL/);

    // Parity between initialize() and evaluate() at rho = 1.225
    const init = model.initialize(
      { id: 'm-air' } as any,
      { meanVelocity: [[1, 0, 0]] } as any,
      { density: 1.225, viscosity: 1.8e-5 } as any,
      { initialK: 3.0, initialOmega: 1.5 }
    );
    expect(init.turbulentViscosity[0]).toBeCloseTo(2.45, 10);
    expect(init.dissipation[0]).toBeCloseTo(0.09 * 1.225 * 3.0 * 1.5, 10);

    const evalNoMat = model.evaluate(init);
    expect(evalNoMat.validity).toBe(true);
    expect(evalNoMat.turbulentViscosity[0]).toBeCloseTo(init.turbulentViscosity[0], 10);
    expect(evalNoMat.dissipation[0]).toBeCloseTo(init.dissipation[0], 10);

    // Invalid material density in evaluate fails closed
    const badEval = model.evaluate(init, undefined, { density: -1, viscosity: 1.8e-5 } as any);
    expect(badEval.validity).toBe(false);

    // grad_U dimension & NaN validation
    const badGradLen = { ...init, gradients: { grad_U: [] } };
    expect(model.validate(badGradLen).valid).toBe(false);
    const badGradNan = {
      ...init,
      gradients: { grad_U: [[[0, NaN, 0] as const, [0, 0, 0] as const, [0, 0, 0] as const]] }
    };
    expect(model.validate(badGradNan).valid).toBe(false);

    // Analytic Boussinesq shear production oracle: rho=1.0, k=3, omega=1.5 => mu_t=2.0, dU/dy=4 => S12=S21=2 => P_k=32
    const shearInit = model.initialize(
      { id: 'm-shear' } as any,
      { meanVelocity: [[1, 0, 0]] } as any,
      { density: 1.0, viscosity: 1e-5 } as any,
      { initialK: 3.0, initialOmega: 1.5 }
    );
    const shearEval = model.evaluate({
      ...shearInit,
      gradients: { grad_U: [[[0, 4, 0] as const, [0, 0, 0] as const, [0, 0, 0] as const]] }
    });
    expect(shearEval.validity).toBe(true);
    expect(shearEval.reynoldsStress?.Rxx[0]).toBeCloseTo(2.0, 8);
    expect(shearEval.reynoldsStress?.Rxy[0]).toBeCloseTo(-8.0, 8);
    expect(shearEval.production[0]).toBeCloseTo(32.0, 8);

    // Incomplete PDE discretization & UNPROVEN verdict
    const eqs = model.assembleTransportEquations({ cells: [], faces: [] } as any, shearEval);
    expect(eqs.every(e => (e as any).status === 'INCOMPLETE_NO_PDE_DISCRETIZATION')).toBe(true);
    const ev = model.evidence(shearEval);
    expect(ev.capabilityStatus).toBe('UNPROVEN');
    expect(ev.verdict).toBe('UNPROVEN');
    expect(ev.failureCodes).toContain('PDE_DISCRETIZATION_INCOMPLETE');
  });

  it('FailureAnalysisEngine270 Cardano cubic oracle & SafetyTestBattery271 TEST-03', () => {
    const checkEigen = (t: { sigma_xx: number; sigma_yy: number; sigma_zz: number; tau_xy: number; tau_yz: number; tau_xz: number }, expected: [number, number, number]) => {
      const res = FailureAnalysisEngine270.calculatePrincipalStresses({
        ...t, coordinateSystem: 'GLOBAL', elementId: 'E', loadCaseId: 'LC'
      });
      expect(res.sigma1).toBeCloseTo(expected[0], 6);
      expect(res.sigma2).toBeCloseTo(expected[1], 6);
      expect(res.sigma3).toBeCloseTo(expected[2], 6);
      // Verify characteristic invariants
      expect(res.sigma1 + res.sigma2 + res.sigma3).toBeCloseTo(res.invariants.I1, 4);
      expect(res.sigma1 * res.sigma2 + res.sigma2 * res.sigma3 + res.sigma3 * res.sigma1).toBeCloseTo(res.invariants.I2, 2);
      expect(res.sigma1 * res.sigma2 * res.sigma3).toBeCloseTo(res.invariants.I3, 0);
    };

    checkEigen({ sigma_xx: 0, sigma_yy: -250, sigma_zz: 0, tau_xy: 0, tau_yz: 0, tau_xz: 0 }, [0, 0, -250]);
    checkEigen({ sigma_xx: 1, sigma_yy: 2, sigma_zz: 3, tau_xy: 0, tau_yz: 0, tau_xz: 0 }, [3, 2, 1]);
    checkEigen({ sigma_xx: -50, sigma_yy: -50, sigma_zz: -50, tau_xy: 0, tau_yz: 0, tau_xz: 0 }, [-50, -50, -50]);

    // Dense symmetric 3x3 with shear: check det(A - lambda*I) == 0 for each root
    const dense = {
      sigma_xx: 100, sigma_yy: -50, sigma_zz: 25, tau_xy: 40, tau_yz: -20, tau_xz: 30,
      coordinateSystem: 'GLOBAL' as const, elementId: 'ED', loadCaseId: 'LC'
    };
    const dr = FailureAnalysisEngine270.calculatePrincipalStresses(dense);
    for (const lam of [dr.sigma1, dr.sigma2, dr.sigma3]) {
      const a = dense.sigma_xx - lam, b = dense.sigma_yy - lam, c = dense.sigma_zz - lam;
      const det = a * (b * c - dense.tau_yz ** 2) - dense.tau_xy * (dense.tau_xy * c - dense.tau_yz * dense.tau_xz) + dense.tau_xz * (dense.tau_xy * dense.tau_yz - b * dense.tau_xz);
      expect(Math.abs(det)).toBeLessThan(1e-5);
    }

    const battery = SafetyTestBattery271.runAllTests();
    const test03 = battery.results.find(r => r.testId === 'TEST-03');
    expect(test03?.passed).toBe(true);
  });

  it('#180 TRUST-GATE-001: HardAcceptanceGate196 executes live checks 30-32 without hardcoded true', async () => {
    const src = fs.readFileSync('src/engine/industrial-os/HardAcceptanceGate196.ts', 'utf8');
    expect(src).not.toMatch(/const\s+c30\s*=\s*true/);
    expect(src).not.toMatch(/const\s+c31\s*=\s*true/);
    expect(src).not.toMatch(/const\s+c32\s*=\s*true/);

    const result = await HardAcceptanceGate196.evaluate();
    expect(result.passed).toBe(true);
    expect(result.totalScore).toBe(32);
    expect(result.maxScore).toBe(32);
    expect(result.checks.find(c => c.id === 'check_30_feature_tree')?.details).toContain('Live FeatureHistory');
    expect(result.checks.find(c => c.id === 'check_31_os_integration')?.details).toContain('duplicateRejected=true');
    expect(result.checks.find(c => c.id === 'check_32_evidence')?.details).toContain('tamperDetected=true');
  });

  it('#189 DEF-CAD-002: OCCT loader removes createBrowserMockOcInstance and fails closed', async () => {
    expect('createBrowserMockOcInstance' in occtLoader).toBe(false);
    const src = fs.readFileSync('src/engine/kernels/occt/loader.ts', 'utf8');
    expect(src).not.toContain('createBrowserMockOcInstance');
    await expect(occtLoader.loadOcct()).rejects.toThrow(/OCCT_WASM_UNAVAILABLE/);
  });

  it('#219 TRUST-CERT-001: IndustrialReadinessEngine requires mandatory valid 64-hex upstreamHashes without fallback', async () => {
    const src = fs.readFileSync('src/engine/release/IndustrialReadinessEngine.ts', 'utf8');
    expect(src).not.toContain('derivedSecp096Hash');
    expect(src).not.toContain('derivedSecp097Hash');

    const engine = new IndustrialReadinessEngine();
    const spy = vi.spyOn(QualityGate, 'authorizeRelease').mockReturnValue(true);
    const validHash = 'a'.repeat(64);
    try {
      await expect(engine.executePipeline('P1', 'rev1', { mockCertObj: true })).rejects.toThrow(/Missing required canonical upstream hashes/);
      await expect(engine.executePipeline('P1', 'rev1', { mockCertObj: true }, {} as any)).rejects.toThrow(/RELEASE_DENIED/);
      await expect(
        engine.executePipeline('P1', 'rev1', { mockCertObj: true }, { secp096Hash: 'bad', secp097Hash: validHash, secp098Hash: validHash })
      ).rejects.toThrow(/Invalid or missing upstream hash for secp096Hash/);
      await expect(
        engine.executePipeline('P1', 'rev1', { mockCertObj: true }, { secp096Hash: validHash, secp097Hash: validHash, secp098Hash: '' })
      ).rejects.toThrow(/Invalid or missing upstream hash for secp098Hash/);
    } finally {
      spy.mockRestore();
    }
  });

  it('#232/#233 TRUST-PKI-001: HardAcceptanceGate347 fails closed on unprovisioned external trust infra and prod secret leaks', async () => {
    const report = await HardAcceptanceGate347.executeAuditGate();
    const byId = new Map(report.tests.map(r => [r.testId, r]));

    for (const id of ['PATCH347_ResultIntegrity', 'PATCH347_WorkerSpoofing', 'PATCH347_ResultInjection', 'PATCH347_ReplayProtection']) {
      const check = byId.get(id);
      expect(check).toBeDefined();
      expect(check!.status).toBe('FAILED');
    }

    // Verify PROD_* secret leak fails closed in non-production runtime
    const key = 'PROD_PROBE_TEST_SECRET';
    const prev = process.env[key];
    process.env[key] = 'synthetic-leak-probe';
    try {
      const leakReport = await HardAcceptanceGate347.executeAuditGate();
      const secretCheck = leakReport.tests.find(r => r.testId === 'PATCH347_NoProductionSecretReuse');
      expect(secretCheck?.status).toBe('FAILED');
    } finally {
      if (prev === undefined) delete process.env[key];
      else process.env[key] = prev;
    }
  });

  it('#239 DEF-PERSIST-001 (reconciliation: already CLOSED_VERIFIED): IndexedDbEngine stays fail-closed in Node', async () => {
    expect(IndexedDbEngine.isSupported()).toBe(false);
    expect(await IndexedDbEngine.saveProject({ projectId: 'probe' } as any)).toBe(false);
    expect(await IndexedDbEngine.getProject('probe')).toBeNull();
    expect(await IndexedDbEngine.getProducts()).toEqual([]);
    expect(await IndexedDbEngine.setKeyValue('k', 'v')).toBe(false);
    expect(await IndexedDbEngine.getKeyValue('k')).toBeNull();
  });
});
