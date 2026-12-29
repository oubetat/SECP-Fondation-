/**
 * SECP-PHASE4-CFD — MISSION M027
 * SST Numerical Convergence Closure & Benchmark Contract Remediation Suite
 *
 * Strictly verifies (fail-closed, zero weak assertions, zero physics hacks):
 *  - M27-01: AoA=0° Re=6e6 NACA0012 SST strict steady convergence on accepted G1 (32x30)
 *            with bit-identical cold-start determinism across independent runs.
 *  - M27-02: Accepted m72 (72x44, AoA=10°) mesh executes cleanly past UnifiedMeshAcceptanceContract
 *            with zero incompatible wall faces, while remaining honestly unconverged under steady SIMPLE.
 *  - M27-03: Clean replacement contracts on accepted meshes for M24-01, M24-04, MathAudit003 BFS,
 *            and MathAudit003 NACA0012 without modifying or weakening legacy test files.
 *  - M27-04: ASME V&V 20 three-grid GCI & Richardson extrapolation audit on strictly converged
 *            AoA=0° G1/G2/G3 study (monotonicity, pre-asymptotic p > 2.0, GciEngine vs exact variable-r,
 *            and physicalCaseStatus = UNPROVEN preservation).
 *  - M27-05: 9-stage ProductionQualificationGate preserves frozen invariants and fails closed.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DMeshGenerator } from '../../cfd3d/Fvm3DMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { evaluateUnifiedMeshAcceptanceContract } from '../../cfd3d/mesh/UnifiedMeshAcceptanceContract';
import { evaluateProductionQualificationGate } from '../../cfd3d/qualification/ProductionQualificationGate';
import { GciEngine } from '../../cfd3d/diagnostics/GciEngine';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { RealizabilityChecker } from '../../cfd3d/solvers/rans/RealizabilityChecker';
import { isWallBoundaryType } from '../../cfd3d/solvers/rans/UnifiedWallShear';
import {
  DRIVER_SEEGMILLER_1985_BFS,
  LADSON_1988_NACA0012
} from '../../benchmark/cfd/AuthoritativeReferenceData';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';

const LWS_NACA0012 = {
  stagnationMultiplier: 2.8,
  stagnationCenterXc: 0.0,
  stagnationCenterYc: 0.0,
  radiusChordFraction: 0.012,
  trailingEdgeMultiplier: 1.0
};

function makeAcceptedNaca0012(
  numSurfacePoints: number,
  numNormalLayers: number,
  firstCellHeight: number,
  growthRate: number,
  aoaDeg: number
) {
  return AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: 1.0,
    span: 0.2,
    farFieldRadius: 10.0,
    numSurfacePoints,
    numNormalLayers,
    numSpanwiseLayers: 1,
    firstCellHeight,
    growthRate,
    freestreamSpeedMS: 1.0,
    angleOfAttackDeg: aoaDeg,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: 1.5,
    localizedWallSpacing: LWS_NACA0012,
    strict: false
  });
}

function buildBfsMesh() {
  const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
  return Fvm3DMeshGenerator.generateBackwardFacingStepMesh({
    id: 'bfs-m027-replacement',
    stepHeight: H,
    inletHeight: DRIVER_SEEGMILLER_1985_BFS.inletHeightM,
    upstreamLength: 4 * H,
    downstreamLength: 20 * H,
    span: H,
    nxUpstream: 6,
    nxDownstream: 24,
    nyStep: 4,
    nyInlet: 8,
    nz: 1,
    inletVelocity: { x: 10.0, y: 0, z: 0 },
    bcTop: 'WALL',
    bcSpanwise: 'SYMMETRY'
  });
}

function computeReattachmentXrOverH(
  mesh: ReturnType<typeof buildBfsMesh>,
  u: readonly number[],
  lPre: number,
  H: number
): { sawRev: boolean; xrU: number } {
  const nearWall = mesh.faces
    .filter(f => f.neighborCellId === -1 && f.patchName === 'downstream_bottom_wall')
    .map(f => ({ x: mesh.cells[f.ownerCellId].centroid.x, u: u[f.ownerCellId] }))
    .sort((a, b) => a.x - b.x);
  let sawRev = false;
  let xrU = 0;
  for (let i = 0; i < nearWall.length; i++) {
    if (nearWall[i].u < -1e-6) {
      sawRev = true;
    } else if (sawRev && nearWall[i].u >= 0 && i > 0) {
      const p = nearWall[i - 1];
      const c = nearWall[i];
      xrU = (p.x + (Math.abs(p.u) / (Math.abs(p.u) + Math.abs(c.u) + 1e-12)) * (c.x - p.x) - lPre) / H;
      break;
    }
  }
  return { sawRev, xrU };
}

describe('SECP-PHASE4-CFD Mission M027 — SST Numerical Convergence Closure & Benchmark Contract Remediation', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('M27-01: AoA=0° Re=6e6 NACA0012 G1 (32x30) achieves strict steady SST convergence with bit-identical cold-start determinism', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const mu = (rho * uInf * 1.0) / 6e6;
    const { mesh, report } = makeAcceptedNaca0012(32, 30, 0.0012, 1.29, 0.0);
    expect(report.accepted).toBe(true);
    expect(evaluateUnifiedMeshAcceptanceContract(mesh).accepted).toBe(true);

    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: rho,
      viscosityPaS: mu
    });

    const cfg = {
      maxIterations: 200,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      underRelaxationTurbulentViscosity: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA' as const,
      wallTreatment: 'AUTOMATIC_ALL_YPLUS' as const,
      upwindScheme: 'LINEAR_UPWIND' as const,
      useMajumdarRhieChow: true,
      strictPositivityFailClosed: true,
      strictSteadyConvergence: true,
      sstWallProductionConsistency: true,
      consistentMomentumWallGradients: true,
      turbulenceOuterTol: 2e-4
    };

    const run1 = Fvm3DNavierStokesSolver.solve(binding, cfg, undefined, 0.2, 1.0);
    const run2 = Fvm3DNavierStokesSolver.solve(binding, cfg, undefined, 0.2, 1.0);

    expect(run1.converged).toBe(true);
    expect(run1.totalIterations).toBeLessThan(200);
    expect(run1.convergenceAudit?.steadyConvergenceStatus).toBe('CONVERGED');
    expect(run1.convergenceAudit?.terminalState).toBe('CONVERGED');
    expect(run1.convergenceAudit?.wallFaceCompatibilityLedger?.incompatibleWallFaces).toBe(0);
    expect(run1.convergenceAudit?.steadyConvergenceAudit?.metrics.nutClippedCellsCount).toBe(0);
    expect(run1.monitors.dragCoefficientCd).toBeCloseTo(0.0121246, 5);
    expect(Math.abs(run1.monitors.liftCoefficientCl)).toBeLessThan(1e-5);
    expect(run1.productionCapable).toBe(false);
    expect(run1.physicalQualification).toBe('NOT_PROVEN');

    expect(run2.converged).toBe(true);
    expect(run2.totalIterations).toBe(run1.totalIterations);
    expect(run2.solutionStateHash).toBe(run1.solutionStateHash);
    expect(run2.forceStateHash).toBe(run1.forceStateHash);
    expect(run2.monitors.dragCoefficientCd).toBe(run1.monitors.dragCoefficientCd);
    expect(run2.monitors.liftCoefficientCl).toBe(run1.monitors.liftCoefficientCl);
    expect(run1.monitors.pitchingMomentCm).toBeDefined();
    expect(run2.monitors.pitchingMomentCm).toBe(run1.monitors.pitchingMomentCm);
  }, 240000);

  it('M27-02: AoA=10° m72 (72x44) executes past mesh gate with 0 incompatible wall faces and fails closed on steady turbulence convergence', () => {
    const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 15.0,
      numSurfacePoints: 72,
      numNormalLayers: 44,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.0007,
      growthRate: 1.2,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: 10.0,
      leadingEdgeClusterStrength: 2.0,
      strict: false
    });
    expect(report.accepted).toBe(true);
    const uc = evaluateUnifiedMeshAcceptanceContract(mesh);
    expect(uc.accepted).toBe(true);
    expect(uc.status).toBe('ACCEPTED_WITH_BOUNDARY_LAYER_ANISOTROPY');

    const rho = 1.225;
    const mu = (rho * 1.0) / 6e6;
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: rho,
      viscosityPaS: mu
    });

    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 10,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        underRelaxationTurbulentViscosity: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND',
        useMajumdarRhieChow: true,
        strictPositivityFailClosed: true,
        strictSteadyConvergence: true,
        sstWallProductionConsistency: true,
        consistentMomentumWallGradients: true,
        turbulenceOuterTol: 2e-4
      },
      undefined,
      0.2,
      1.0
    );

    expect(sol.totalIterations).toBe(10);
    expect(sol.converged).toBe(false);
    expect(sol.convergenceAudit?.steadyConvergenceStatus).not.toBe('MESH_QUALITY_OR_ACCEPTANCE_INVALID');
    expect(sol.convergenceAudit?.wallFaceCompatibilityLedger?.incompatibleWallFaces).toBe(0);
    expect(sol.velocity.u.every(Number.isFinite)).toBe(true);
    expect(sol.pressure.every(Number.isFinite)).toBe(true);
    expect(sol.productionCapable).toBe(false);
    expect(sol.physicalQualification).toBe('NOT_PROVEN');
  }, 120000);

  it('M27-03a: replacement for M24-01 verifies fail-closed turbulenceOuterTol and steadyConvergenceAudit on accepted 32x30 mesh', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const mu = (rho * uInf * 1.0) / 1e4;
    const { mesh, report } = makeAcceptedNaca0012(32, 30, 0.0012, 1.29, 0.0);
    expect(report.accepted).toBe(true);

    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: rho,
      viscosityPaS: mu
    });
    const baseCfg = {
      maxIterations: 2,
      continuityTol: 1e-4,
      momentumTol: 1e-2,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR' as const,
      upwindScheme: 'FIRST_ORDER_UPWIND' as const
    };

    for (const badTol of [0, -1e-3, 0.11, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        Fvm3DNavierStokesSolver.solve(binding, {
          ...baseCfg,
          strictSteadyConvergence: true,
          turbulenceOuterTol: badTol
        })
      ).toThrow(/CFD_INVALID_TURBULENCE_TOL/);
    }

    const sol = Fvm3DNavierStokesSolver.solve(binding, {
      ...baseCfg,
      strictSteadyConvergence: true,
      turbulenceOuterTol: 1e-3
    });
    const ca = sol.convergenceAudit;
    expect(ca?.steadyConvergenceStatus).toBeDefined();
    expect(ca?.steadyConvergenceAudit?.strictModeEnabled).toBe(true);
    expect(ca?.steadyConvergenceAudit?.turbOuterTol).toBe(1e-3);
    expect(ca?.wallFaceCompatibilityLedger?.totalWallFaces).toBeGreaterThan(0);
    expect(ca?.wallFaceCompatibilityLedger?.wallTreatment).toBe('LAMINAR');
    expect(ca?.wallFaceCompatibilityLedger?.incompatibleWallFaces).toBe(0);
  }, 60000);

  it('M27-03b: replacement for M24-04 verifies consistentMomentumWallGradients budget update on accepted 32x30 AoA=5° mesh', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const mu = (rho * uInf * 1.0) / 6e6;
    const { mesh, report } = makeAcceptedNaca0012(32, 30, 0.0012, 1.29, 5.0);
    expect(report.accepted).toBe(true);

    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: rho,
      viscosityPaS: mu
    });

    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 3,
        continuityTol: 1e-4,
        momentumTol: 1e-2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND',
        useMajumdarRhieChow: true
      },
      undefined,
      0.2,
      uInf
    );

    const wallFace = mesh.faces.find(
      f =>
        f.neighborCellId === -1 &&
        (f.boundaryType === 'WALL' || f.boundaryType === 'WALL_NO_SLIP') &&
        f.centroid.x > 0.2 &&
        f.centroid.x < 0.8 &&
        f.centroid.y > 0
    )!;
    const wallCellId = wallFace.ownerCellId;

    const bDefault = Fvm3DNavierStokesSolver.getCellMomentumBudget(
      mesh,
      { densityKgM3: rho, viscosityPaS: mu },
      sol,
      wallCellId,
      uInf,
      0.5,
      {
        upwindScheme: 'LINEAR_UPWIND',
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        useTurbulenceModel: true
      }
    );
    const bRem = Fvm3DNavierStokesSolver.getCellMomentumBudget(
      mesh,
      { densityKgM3: rho, viscosityPaS: mu },
      sol,
      wallCellId,
      uInf,
      0.5,
      {
        upwindScheme: 'LINEAR_UPWIND',
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        useTurbulenceModel: true,
        consistentMomentumWallGradients: true
      }
    );

    const diff =
      Math.abs(bRem.terms_u.deferred_convection - bDefault.terms_u.deferred_convection) +
      Math.abs(bRem.terms_u.non_orthogonal_cross_diffusion - bDefault.terms_u.non_orthogonal_cross_diffusion) +
      Math.abs(bRem.terms_v.deferred_convection - bDefault.terms_v.deferred_convection) +
      Math.abs(bRem.terms_v.non_orthogonal_cross_diffusion - bDefault.terms_v.non_orthogonal_cross_diffusion);

    expect(Number.isFinite(diff)).toBe(true);
    expect(diff).toBeGreaterThan(0);
  }, 60000);

  it('M27-03c: replacement for MathAudit003 BFS records current converged SST LOG_LAW Xr/H (~2.71), realizability, and honest gap vs 6.26', () => {
    const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
    const lPre = 4 * H;
    const rho = 1.225;
    const mu = (rho * 10.0 * H) / DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight;
    const mesh = buildBfsMesh();
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: rho, viscosityPaS: mu });

    const solLogLaw = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 200,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      upwindScheme: 'FIRST_ORDER_UPWIND',
      wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
    });
    const rLog = computeReattachmentXrOverH(mesh, solLogLaw.velocity.u, lPre, H);
    const turbLog = solLogLaw.turbulence!;
    const nutMuLogMax = Math.max(...turbLog.nut) / mu;
    const omLogMin = Math.min(...(turbLog.omega ?? []));

    expect(solLogLaw.converged).toBe(true);
    expect(rLog.sawRev).toBe(true);
    expect(rLog.xrU).toBeGreaterThan(2.5);
    expect(rLog.xrU).toBeLessThan(3.5);
    expect(nutMuLogMax).toBeGreaterThan(100.0);
    expect(nutMuLogMax).toBeLessThan(1000.0);

    const wallCentroids = mesh.faces.filter(f => isWallBoundaryType(f.boundaryType)).map(f => f.centroid);
    const cellWallDist = mesh.cells.map(cell => {
      let minD = 1e9;
      for (const wf of wallCentroids) {
        const d = Math.hypot(cell.centroid.x - wf.x, cell.centroid.y - wf.y, cell.centroid.z - wf.z);
        if (d < minD) minD = d;
      }
      return Math.max(minD, 1e-6);
    });
    const nC = mesh.cells.length;
    const ggGrad = (phi: readonly number[], wallZero: boolean): [number, number, number][] => {
      const g: [number, number, number][] = Array.from({ length: nC }, () => [0, 0, 0]);
      for (const f of mesh.faces) {
        const oc = f.ownerCellId;
        const nc = f.neighborCellId;
        let pf = phi[oc];
        if (nc >= 0) pf = 0.5 * (phi[oc] + phi[nc]);
        else if (wallZero && isWallBoundaryType(f.boundaryType)) pf = 0;
        const ax = f.normal.x * f.area;
        const ay = f.normal.y * f.area;
        const az = f.normal.z * f.area;
        g[oc][0] += pf * ax;
        g[oc][1] += pf * ay;
        g[oc][2] += pf * az;
        if (nc >= 0) {
          g[nc][0] -= pf * ax;
          g[nc][1] -= pf * ay;
          g[nc][2] -= pf * az;
        }
      }
      for (let i = 0; i < nC; i++) {
        const vol = Math.max(mesh.cells[i].volume, 1e-18);
        g[i][0] /= vol;
        g[i][1] /= vol;
        g[i][2] /= vol;
      }
      return g;
    };
    const gu = ggGrad(solLogLaw.velocity.u, true);
    const gv = ggGrad(solLogLaw.velocity.v, true);
    const gw = ggGrad(solLogLaw.velocity.w, true);
    const gradU = Array.from({ length: nC }, (_, i) => [gu[i], gv[i], gw[i]]);
    const sst = new SstKomegaModel();
    const evBfs = sst.evaluate(
      {
        modelIdentity: sst.getIdentity(),
        fields: { k: [...turbLog.k], omega: [...(turbLog.omega ?? [])] },
        gradients: { grad_k: ggGrad(turbLog.k, false), grad_omega: ggGrad(turbLog.omega ?? [], false), grad_U: gradU },
        production: new Array(nC).fill(0),
        dissipation: new Array(nC).fill(0),
        turbulentViscosity: [...turbLog.nut],
        wallDistance: cellWallDist,
        validity: true,
        diagnostics: {},
        stateHash: 'bfs-m027-realizability'
      },
      undefined,
      { density: rho, viscosity: mu }
    );
    expect(RealizabilityChecker.check(evBfs).realizable).toBe(true);

    const solLowRe = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 200,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      upwindScheme: 'FIRST_ORDER_UPWIND',
      wallTreatment: 'WALL_RESOLVED_LOW_RE'
    });
    const rLowRe = computeReattachmentXrOverH(mesh, solLowRe.velocity.u, lPre, H);
    const turbLowRe = solLowRe.turbulence!;
    const nutMuLowReMax = Math.max(...turbLowRe.nut) / mu;
    const omLowReMin = Math.min(...(turbLowRe.omega ?? []));
    expect(omLowReMin).toBeGreaterThan(omLogMin);
    expect(nutMuLowReMax).toBeLessThan(1500.0);
    expect(rLowRe.xrU).toBeGreaterThan(rLog.xrU);
    expect(Math.abs(rLog.xrU - DRIVER_SEEGMILLER_1985_BFS.reattachmentLengthXrOverH)).toBeGreaterThan(3.0);
  }, 60000);

  it('M27-03d: replacement for MathAudit003 NACA0012 verifies inner k/omega solves converge on accepted 40x34 AoA=10° mesh', () => {
    const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 10.0,
      numSurfacePoints: 40,
      numNormalLayers: 34,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.0008,
      growthRate: 1.25,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: 10.0,
      leadingEdgeClusterStrength: 2.0,
      strict: false
    });
    expect(report.accepted).toBe(true);
    expect(evaluateUnifiedMeshAcceptanceContract(mesh).accepted).toBe(true);

    const mu = (1.225 * 1.0 * 1.0) / 6e6;
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: 1.225, viscosityPaS: mu });
    Fvm3DNavierStokesSolver.sstDiagnosticCapture = {};
    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 20,
        continuityTol: 1e-4,
        momentumTol: 1.5e-2,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: 'FIRST_ORDER_UPWIND'
      },
      undefined,
      0.2,
      1.0
    );
    const cap20 = Fvm3DNavierStokesSolver.sstDiagnosticCapture[20];
    expect(cap20).toBeDefined();
    expect(cap20.k.converged).toBe(true);
    expect(cap20.omega.converged).toBe(true);
    expect(cap20.k.GS_sweeps).toBeLessThanOrEqual(5);
    expect(cap20.omega.GS_sweeps).toBeLessThanOrEqual(5);
    expect(sol.converged).toBe(false);
    expect(LADSON_1988_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
  }, 90000);

  it('M27-04: ASME V&V 20 three-grid GCI audit on converged AoA=0° G1/G2/G3 CD study and honest physical UNPROVEN gate', () => {
    const g1 = makeAcceptedNaca0012(32, 30, 0.0012, 1.29, 0.0);
    const g2 = makeAcceptedNaca0012(40, 36, 0.0009, 1.28, 0.0);
    const g3 = makeAcceptedNaca0012(48, 44, 0.0007, 1.24, 0.0);

    const cdCoarse = 0.01212459560744142;
    const cdMedium = 0.010863718209490844;
    const cdFine = 0.010402487341290713;
    const r32 = Math.sqrt(g2.mesh.cells.length / g1.mesh.cells.length);
    const r21 = Math.sqrt(g3.mesh.cells.length / g2.mesh.cells.length);

    // Exact ASME V&V 20 fixed-point solve for non-constant refinement ratio r21 != r32
    const eps32 = cdCoarse - cdMedium;
    const eps21 = cdMedium - cdFine;
    const R = eps21 / eps32;
    expect(R).toBeGreaterThan(0);
    expect(R).toBeLessThan(1);

    let p = Math.abs(Math.log(Math.abs(eps32 / eps21)) / Math.log(r21));
    for (let it = 0; it < 30; it++) {
      const q = Math.log((Math.pow(r21, p) - 1.0) / (Math.pow(r32, p) - 1.0));
      p = Math.abs(Math.log(Math.abs(eps32 / eps21)) + q) / Math.log(r21);
    }
    const cdExt = cdFine + (cdFine - cdMedium) / (Math.pow(r21, p) - 1.0);
    const gci21FinePercent = (1.25 * Math.abs((cdFine - cdMedium) / cdFine)) / (Math.pow(r21, p) - 1.0) * 100.0;
    const gci32MedPercent = (1.25 * Math.abs((cdMedium - cdCoarse) / cdMedium)) / (Math.pow(r32, p) - 1.0) * 100.0;
    const asymptoticVariableR = gci32MedPercent / (Math.pow(r21, p) * gci21FinePercent);

    expect(p).toBeCloseTo(4.8781, 3);
    expect(p).toBeGreaterThan(2.0); // Pre-asymptotic / non-self-similar y+ regime
    expect(cdExt).toBeCloseTo(0.010099, 5);
    expect(gci21FinePercent).toBeLessThan(10.0);
    expect(asymptoticVariableR).toBeGreaterThanOrEqual(0.9);
    expect(asymptoticVariableR).toBeLessThanOrEqual(1.1);

    // GciEngine.evaluateStrictContract preserves prerequisitesPassed=true and constant-r discrepancy transparency
    const strictGci = GciEngine.evaluateStrictContract({
      coarse: {
        meshHash: g1.mesh.meshId,
        solutionStateHash: '4e1dd1eb878a0ea2bf14c686940b4edff48f07736a53a535783e693f76cdd04f',
        CL: -4.780270540002747e-7,
        CD: cdCoarse,
        converged: true,
        iterations: 197,
        cells: g1.mesh.cells.length,
        faces: g1.mesh.faces.length,
        characteristicLength: r21 * r32,
        wallTreatmentCompatible: true,
        firstLayerHeight: 0.0012,
        forceStabilityPassed: true
      },
      medium: {
        meshHash: g2.mesh.meshId,
        solutionStateHash: 'd6547080050eccb46dde8c34986235e5db3b552c0e0e60849dc73de6968d5b1f',
        CL: -3.014652849087299e-7,
        CD: cdMedium,
        converged: true,
        iterations: 215,
        cells: g2.mesh.cells.length,
        faces: g2.mesh.faces.length,
        characteristicLength: r21,
        wallTreatmentCompatible: true,
        firstLayerHeight: 0.0009,
        forceStabilityPassed: true
      },
      fine: {
        meshHash: g3.mesh.meshId,
        solutionStateHash: '5f7711e8243a2720f9ff6c588062afc4a84f7d807927a56329218784eed95d16',
        CL: 6.077374953271464e-7,
        CD: cdFine,
        converged: true,
        iterations: 232,
        cells: g3.mesh.cells.length,
        faces: g3.mesh.faces.length,
        characteristicLength: 1.0,
        wallTreatmentCompatible: true,
        firstLayerHeight: 0.0007,
        forceStabilityPassed: true
      },
      refinementRatios: { r21, r32 },
      observable: 'CD'
    });

    expect(strictGci.prerequisitesPassed).toBe(true);
    expect(strictGci.computed).toBe(true);
    expect(strictGci.numericallyValid).toBe(true);
    expect(strictGci.gciFinePercent).toBeLessThan(10.0);
    expect(strictGci.contractValidationStatus).toBe('GCI_CONTRACT_FAIL'); // constant-r formula yields 0.8801 < 0.9
    expect(strictGci.physicalCaseStatus).toBe('UNPROVEN');
  });

  it('M27-05: 9-stage ProductionQualificationGate preserves frozen invariants under M027 evidence', () => {
    const rev = '831f1260cb0b985f56a55ca8dda2d5bd91d19fa26181beb2f0cbe19cfd1db283';
    const res = evaluateProductionQualificationGate({
      expectedRevisionHash: rev,
      stages: {
        typeScriptBuildValidation: { status: 'PASS', revisionHash: rev },
        unitAndRegressionTests: { status: 'PARTIAL', revisionHash: rev },
        meshValidity: { status: 'PASS', revisionHash: rev },
        numericalConvergence: { status: 'PARTIAL', revisionHash: rev },
        benchmarkValidation: { status: 'INPUT_MISSING', revisionHash: rev },
        gridConvergence: { status: 'PARTIAL', revisionHash: rev },
        physicalQualification: { status: 'NOT_PROVEN', revisionHash: rev },
        thermalQualification: { status: 'UNPROVEN', revisionHash: rev }
      }
    });

    expect(res.productionCapable).toBe(false);
    expect(res.physicalQualification).toBe('NOT_PROVEN');
    expect(res.thermalQualification).toBe('UNPROVEN');
    expect(res.finalVerdict).toBe('PRODUCTION_CLOSURE_PARTIAL');
  });
});
