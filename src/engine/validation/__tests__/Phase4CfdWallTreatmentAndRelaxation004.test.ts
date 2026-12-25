import { describe, it, expect, beforeAll } from 'vitest';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { Fvm3DMeshGenerator } from '../../cfd3d/Fvm3DMeshGenerator';
import { Fvm3DNavierStokesSolver, derivePhysicalInletTurbulence } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import {
  evaluateMeshWallShearAndAudit,
  evaluateUnifiedWallFace,
  isWallBoundaryType,
  KAPPA
} from '../../cfd3d/solvers/rans/UnifiedWallShear';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';
import { TurbulenceModelState } from '../../cfd3d/solvers/rans/TurbulenceModelContract';
import { RansFieldState } from '../../cfd3d/solvers/rans/RansSolverTypes';
import { ScalarTransportDiscretizer } from '../../cfd3d/fvm/ScalarTransportDiscretizer';
import { GaussSeidelSolver } from '../../cfd3d/linear-solvers/GaussSeidelSolver';
import { IterativeSolverUtils } from '../../cfd3d/linear-solvers/IterativeSolver';
import { SparseVector } from '../../cfd3d/linear-solvers/SparseVector';
import { DRIVER_SEEGMILLER_1985_BFS } from '../../benchmark/cfd/AuthoritativeReferenceData';
import { HashUtility } from '../../cfd3d/HashUtility';

function buildBfsMesh() {
  const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
  return Fvm3DMeshGenerator.generateBackwardFacingStepMesh({
    id: 'bfs-004-audit',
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

function buildNacaMesh() {
  return AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: 1.0,
    span: 0.2,
    farFieldRadius: 10.0,
    numSurfacePoints: 36,
    numNormalLayers: 24,
    numSpanwiseLayers: 1,
    firstCellHeight: 1e-3,
    growthRate: 1.15,
    freestreamSpeedMS: 1.0,
    angleOfAttackDeg: 10
  }).mesh;
}

describe('SECP-PHASE4-CFD-WALL-TREATMENT-AND-RELAXATION-REMEDIATION-004', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('P0/P1: freezes BFS baseline and audits y+ incompatibility, positivity, and reattachment trends across wall modes', () => {
    const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
    const lPre = 4 * H;
    const rho = 1.225;
    const mu = (rho * 10.0 * H) / DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight;
    const mesh = buildBfsMesh();
    const meshHash = HashUtility.sha256(
      JSON.stringify(mesh.cells.map(c => [Number(c.centroid.x.toFixed(6)), Number(c.centroid.y.toFixed(6)), Number(c.centroid.z.toFixed(6))]))
    );
    expect(meshHash.startsWith('ac328dbd78d78e00')).toBe(true);

    const inletTurb = derivePhysicalInletTurbulence(rho, mu, 10.0);
    expect(inletTurb.kInlet).toBeCloseTo(0.375, 10);
    expect(inletTurb.eddyViscosityRatio).toBeCloseTo(10.0, 10);

    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: rho, viscosityPaS: mu });

    // 1) LOG_LAW_WALL_FUNCTIONS baseline
    const solLog = Fvm3DNavierStokesSolver.solve(binding, {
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
    expect(solLog.converged).toBe(true);
    expect(solLog.solutionStateHash!.startsWith('b76dafae2cc50db6')).toBe(true);

    const auditLog = evaluateMeshWallShearAndAudit(mesh, solLog.velocity.u, solLog.velocity.v, solLog.velocity.w, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
    expect(auditLog.wallTreatmentEvidence.compatible).toBe(false);
    expect(auditLog.compatibleWallFaces).toBe(25);
    expect(auditLog.incompatibleWallFaces).toBe(39);
    expect(auditLog.regimeCounts.transitionalBuffer).toBe(3);
    expect(auditLog.regimeCounts.excessiveYPlus).toBe(36);
    expect(auditLog.yPlus.min).toBeGreaterThan(20.0);
    expect(auditLog.yPlus.max).toBeGreaterThan(800.0);

    // Boundedness & positivity
    const turbLog = solLog.turbulence!;
    expect(turbLog.k.every(v => Number.isFinite(v) && v >= 1e-10)).toBe(true);
    expect((turbLog.omega ?? []).every(v => Number.isFinite(v) && v >= 1e-10)).toBe(true);
    expect(turbLog.nut.every(v => Number.isFinite(v) && v >= 0)).toBe(true);

    // 2) WALL_RESOLVED_LOW_RE baseline on the same coarse mesh (honestly fails y+ <= 5 compatibility)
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
    expect(solLowRe.converged).toBe(false);
    expect(solLowRe.solutionStateHash!.startsWith('8e38b5dc7fa46a7f')).toBe(true);

    const auditLowRe = evaluateMeshWallShearAndAudit(mesh, solLowRe.velocity.u, solLowRe.velocity.v, solLowRe.velocity.w, rho, mu, 'WALL_RESOLVED_LOW_RE');
    expect(auditLowRe.wallTreatmentEvidence.compatible).toBe(false);
    expect(auditLowRe.incompatibleWallFaces).toBe(64);
    expect(auditLowRe.yPlus.min).toBeGreaterThan(5.0);

    const turbLowRe = solLowRe.turbulence!;
    expect(turbLowRe.k.every(v => Number.isFinite(v) && v >= 1e-10)).toBe(true);
    expect((turbLowRe.omega ?? []).every(v => Number.isFinite(v) && v >= 1e-10)).toBe(true);
    expect(turbLowRe.nut.every(v => Number.isFinite(v) && v >= 0)).toBe(true);
    expect(Math.min(...(turbLowRe.omega ?? []))).toBeGreaterThan(Math.min(...(turbLog.omega ?? [])) * 5);

    // Xr/H shift (neither proves Driver & Seegmiller 6.26)
    const getXr = (u: readonly number[]) => {
      const nw = mesh.faces
        .filter(f => f.neighborCellId === -1 && f.patchName === 'downstream_bottom_wall')
        .map(f => ({ x: mesh.cells[f.ownerCellId].centroid.x, u: u[f.ownerCellId] }))
        .sort((a, b) => a.x - b.x);
      let rev = false;
      for (let i = 0; i < nw.length; i++) {
        if (nw[i].u < -1e-6) rev = true;
        else if (rev && nw[i].u >= 0 && i > 0) {
          return (nw[i - 1].x + (Math.abs(nw[i - 1].u) / (Math.abs(nw[i - 1].u) + Math.abs(nw[i].u) + 1e-12)) * (nw[i].x - nw[i - 1].x) - lPre) / H;
        }
      }
      return 0;
    };
    const xrLog = getXr(solLog.velocity.u);
    const xrLowRe = getXr(solLowRe.velocity.u);
    expect(xrLog).toBeCloseTo(1.5897, 2);
    expect(xrLowRe).toBeCloseTo(2.8350, 2);
    expect(Math.abs(xrLowRe - DRIVER_SEEGMILLER_1985_BFS.reattachmentLengthXrOverH)).toBeGreaterThan(3.0);
  });

  it('P1: proves velocity-derived u_tau stagnation collapse, multi-wall corner averaging, and y+ regime boundaries', () => {
    const mesh = buildBfsMesh();
    const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
    const rho = 1.225;
    const mu = (rho * 10.0 * H) / DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight;

    // 1) Velocity-based u_tau vanishes as u_tan -> 0 (independent of high near-wall k), collapsing wall-function omega_P
    const bottomFace = mesh.faces.find(f => f.neighborCellId === -1 && f.patchName === 'downstream_bottom_wall' && f.ownerCellId === 1)!;
    const cell1 = mesh.cells[1];
    const wsActive = evaluateUnifiedWallFace(bottomFace, cell1.centroid, 5.0, 0, 0, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
    const wsStagnant = evaluateUnifiedWallFace(bottomFace, cell1.centroid, 1e-7, 0, 0, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
    expect(wsActive.uTau).toBeGreaterThan(0.1);
    expect(wsStagnant.uTau).toBeLessThan(1e-4);
    expect(wsStagnant.tauWallPa).toBeLessThan(1e-8);

    const omegaStagnantRaw = wsStagnant.uTau / (Math.sqrt(SstKomegaConstants.betaStar) * KAPPA * wsStagnant.dWall);
    const omegaActiveRaw = wsActive.uTau / (Math.sqrt(SstKomegaConstants.betaStar) * KAPPA * wsActive.dWall);
    expect(omegaStagnantRaw).toBeLessThan(omegaActiveRaw * 1e-3);

    // Confirm SstKomegaModel hits its 1e-4 omega_P floor on separation stagnation even when k is large (k = 10)
    const model = new SstKomegaModel(SstKomegaConstants);
    const n = mesh.cells.length;
    const uZero = mesh.cells.map(() => [1e-7, 0, 0] as [number, number, number]);
    const kHigh = new Array(n).fill(10.0);
    const omArr = new Array(n).fill(200.0);
    const gradU = Array.from({ length: n }, () => [
      [0, 0, 0] as readonly [number, number, number],
      [0, 0, 0] as readonly [number, number, number],
      [0, 0, 0] as readonly [number, number, number]
    ]);
    const state: TurbulenceModelState = {
      modelIdentity: model.getIdentity(),
      fields: { k: kHigh, omega: omArr },
      gradients: {
        grad_k: Array.from({ length: n }, () => [0, 0, 0] as [number, number, number]),
        grad_omega: Array.from({ length: n }, () => [0, 0, 0] as [number, number, number]),
        grad_U: gradU
      },
      production: new Array(n).fill(0),
      dissipation: new Array(n).fill(0),
      turbulentViscosity: new Array(n).fill(mu * 10),
      wallDistance: mesh.cells.map(() => 0.005),
      validity: true,
      diagnostics: { density: rho, viscosity: mu },
      stateHash: 'stagnant-check'
    };
    const rans: RansFieldState = {
      stateId: 'stagnant-check',
      meanVelocity: uZero,
      meanPressure: new Array(n).fill(0),
      turbulenceVariables: { k: kHigh, omega: omArr, inletK: [0.375], inletOmega: [1000] },
      turbulentViscosity: new Array(n).fill(mu * 10),
      gradients: { grad_U: gradU, grad_k: state.gradients.grad_k!, grad_omega: state.gradients.grad_omega! },
      hash: 'stagnant-check',
      timestamp: '2026-12-25T00:00:00.000Z'
    };
    const evStag = model.evaluate(state, rans, { density: rho, viscosity: mu });
    const sysStag = model.assembleTransportEquations(mesh, evStag, rans, { density: rho, viscosity: mu, isConstant: true }, 'LOG_LAW_WALL_FUNCTIONS');
    // Compare against k-based friction velocity u_tau* = C_mu^(1/4) * k^(1/2) ~ 1.732 m/s -> omega_P ~ 8870 s^-1
    expect(sysStag[1].rhs.get(1)).toBeLessThan(1.0);

    // 2) Multi-wall corner cell 0 area-weighted omega_P verification
    const uUniform = mesh.cells.map(() => [2.0, 1.0, 0.0] as [number, number, number]);
    const ransCorner: RansFieldState = { ...rans, meanVelocity: uUniform };
    const sysCorner = model.assembleTransportEquations(mesh, evStag, ransCorner, { density: rho, viscosity: mu, isConstant: true }, 'LOG_LAW_WALL_FUNCTIONS');
    const cornerFaces = mesh.faces.filter(f => f.neighborCellId === -1 && isWallBoundaryType(f.boundaryType) && f.ownerCellId === 0);
    expect(cornerFaces.length).toBe(2);
    const sqrtBetaStar = Math.sqrt(SstKomegaConstants.betaStar);
    let wSum = 0;
    let aSum = 0;
    const singleWallOmegas: number[] = [];
    for (const cf of cornerFaces) {
      const ws = evaluateUnifiedWallFace(cf, mesh.cells[0].centroid, 2.0, 1.0, 0.0, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
      const omF = ws.uTau / (sqrtBetaStar * KAPPA * ws.dWall);
      singleWallOmegas.push(omF);
      wSum += omF * ws.area;
      aSum += ws.area;
    }
    expect(Math.abs(singleWallOmegas[0] - singleWallOmegas[1])).toBeGreaterThan(10.0);
    expect(sysCorner[1].rhs.get(0)).toBeCloseTo(wSum / aSum, 8);

    // 3) UnifiedWallShear compatibility gate verifies both true low-Re (y+<=5) and true log-law (30<=y+<=300)
    const uLowReCompat = new Array(n).fill(0.002);
    const zeros = new Array(n).fill(0);
    const auditCompatLowRe = evaluateMeshWallShearAndAudit(mesh, uLowReCompat, zeros, zeros, rho, mu, 'WALL_RESOLVED_LOW_RE');
    expect(auditCompatLowRe.wallTreatmentEvidence.compatible).toBe(true);
    expect(auditCompatLowRe.yPlus.max).toBeLessThanOrEqual(5.0);

    const uLogCompat = new Array(n).fill(2.0);
    const auditIncompatMixed = evaluateMeshWallShearAndAudit(mesh, uLogCompat, zeros, zeros, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
    expect(auditIncompatMixed.regimeCounts.logLawLayer).toBeGreaterThan(0);
  });

  it('P2: proves Patankar implicit relaxation invariance, override order, explicit double-relaxation defect (DEF-SST-RELAX-01), and residual definition mismatch (DEF-SST-RES-02)', () => {
    const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
    const rho = 1.225;
    const mu = (rho * 10.0 * H) / DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight;
    const mesh = buildBfsMesh();
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: rho, viscosityPaS: mu });

    const sol = Fvm3DNavierStokesSolver.solve(binding, {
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

    // Perturb converged k and omega by 0.9x and trace exact matrices & updates
    const nC = mesh.cells.length;
    const kPert = sol.turbulence!.k.map(v => v * 0.9);
    const omPert = sol.turbulence!.omega!.map(v => v * 0.9);
    const zeroGradU = Array.from({ length: nC }, () => [
      [0, 0, 0] as readonly [number, number, number],
      [0, 0, 0] as readonly [number, number, number],
      [0, 0, 0] as readonly [number, number, number]
    ]);
    const zeroVec = Array.from({ length: nC }, () => [0, 0, 0] as [number, number, number]);
    const wallCentroids = mesh.faces.filter(f => isWallBoundaryType(f.boundaryType)).map(f => f.centroid);
    const cellWallDist = mesh.cells.map(c =>
      Math.max(Math.min(...wallCentroids.map(w => Math.hypot(c.centroid.x - w.x, c.centroid.y - w.y, c.centroid.z - w.z))), 1e-6)
    );

    const ransP: RansFieldState = {
      stateId: 'p2-audit',
      meanVelocity: sol.velocity.u.map((ux, i) => [ux, sol.velocity.v[i], sol.velocity.w[i]]),
      meanPressure: sol.pressure,
      turbulenceVariables: { k: kPert, omega: omPert, inletK: [0.375], inletOmega: [10629.92] },
      turbulentViscosity: [...sol.turbulence!.nut],
      gradients: { grad_U: zeroGradU, grad_k: zeroVec, grad_omega: zeroVec },
      hash: 'p2-audit',
      timestamp: '2026-12-25T00:00:00.000Z'
    };

    const sst = new SstKomegaModel(SstKomegaConstants);
    const evP = sst.evaluate(
      {
        modelIdentity: sst.getIdentity(),
        fields: { k: kPert, omega: omPert },
        gradients: { grad_k: zeroVec, grad_omega: zeroVec, grad_U: zeroGradU },
        production: new Array(nC).fill(0),
        dissipation: new Array(nC).fill(0),
        turbulentViscosity: [...sol.turbulence!.nut],
        wallDistance: cellWallDist,
        validity: true,
        diagnostics: {},
        stateHash: 'p2-audit'
      },
      ransP,
      { density: rho, viscosity: mu }
    );

    const [kImplSys, omImplSys] = sst.assembleTransportEquations(
      mesh,
      evP,
      ransP,
      { density: rho, viscosity: mu, isConstant: true },
      'LOG_LAW_WALL_FUNCTIONS'
    );

    const uVec = sol.velocity.u.map((ux, i) => ({ x: ux, y: sol.velocity.v[i], z: sol.velocity.w[i] }));
    const F1a = evP.diagnostics.F1 as number[];
    const kUnrelSys = ScalarTransportDiscretizer.assemble(
      mesh,
      {
        phiName: 'k',
        rho: new Array(nC).fill(rho),
        u: uVec,
        gamma: evP.turbulentViscosity.map((mt, i) => mu + mt * (F1a[i] * SstKomegaConstants.sigmaK1 + (1 - F1a[i]) * SstKomegaConstants.sigmaK2)),
        source: [...evP.production],
        sourceLinear: omPert.map(oi => -SstKomegaConstants.betaStar * rho * oi),
        laminarViscosity: new Array(nC).fill(mu),
        wallTreatmentMode: 'LOG_LAW_WALL_FUNCTIONS',
        convectionScheme: 'FIRST_ORDER_UPWIND',
        relaxation: 1.0,
        includeBoundaryConvection: true,
        boundaryConditionTypes: Object.fromEntries(
          mesh.faces.filter(f => f.neighborCellId === -1).map(f => [f.faceId, f.boundaryType === 'INLET' ? 'DIRICHLET' : 'NEUMANN_ZERO'])
        ),
        boundaryValues: Object.fromEntries(
          mesh.faces.filter(f => f.neighborCellId === -1 && f.boundaryType === 'INLET').map(f => [f.faceId, 0.375])
        )
      },
      kPert
    );

    // Verify exact Patankar implicit relaxation algebra: aP_impl = aP_unrel / 0.7 and b_impl - b_unrel = ((1-0.7)/0.7)*aP_unrel*k_prev
    for (const idx of [1, 50]) {
      const aP_unrel = kUnrelSys.matrix.get(idx, idx);
      const aP_impl = kImplSys.matrix.get(idx, idx);
      expect(aP_unrel / aP_impl).toBeCloseTo(0.7, 10);
      const expectedRhsDelta = ((1.0 - 0.7) / 0.7) * aP_unrel * kPert[idx];
      expect(kImplSys.rhs.get(idx) - kUnrelSys.rhs.get(idx)).toBeCloseTo(expectedRhsDelta, 12);
    }

    // Verify fixed-point invariance algebraically and at tight solution:
    // For any phi used as phi_prev, (A_impl(phi)*phi - b_impl(phi)) === (A_unrel*phi - b_unrel) identically
    const kPertVec = new SparseVector(kPert);
    const rPertImpl = IterativeSolverUtils.computeResidual(kImplSys.matrix, kImplSys.rhs, kPertVec).r;
    const rPertUnrel = IterativeSolverUtils.computeResidual(kUnrelSys.matrix, kUnrelSys.rhs, kPertVec).r;
    let maxAlgDiff = 0;
    for (let i = 0; i < nC; i++) {
      maxAlgDiff = Math.max(maxAlgDiff, Math.abs(rPertImpl.get(i) - rPertUnrel.get(i)));
    }
    expect(maxAlgDiff).toBeLessThan(1e-11);

    const gs = new GaussSeidelSolver();
    const tightCfg = { absoluteTolerance: 1e-14, relativeTolerance: 1e-12, maxIterations: 2500, divergenceThreshold: 1e8, stagnationWindow: 100 };
    const solUnrelTight = gs.solve(kUnrelSys, tightCfg);
    const kExactArr = Array.from({ length: nC }, (_, i) => solUnrelTight.solution.get(i));
    const sysFixedPt = ScalarTransportDiscretizer.assemble(
      mesh,
      {
        phiName: 'k',
        rho: new Array(nC).fill(rho),
        u: uVec,
        gamma: evP.turbulentViscosity.map((mt, i) => mu + mt * (F1a[i] * SstKomegaConstants.sigmaK1 + (1 - F1a[i]) * SstKomegaConstants.sigmaK2)),
        source: [...evP.production],
        sourceLinear: omPert.map(oi => -SstKomegaConstants.betaStar * rho * oi),
        laminarViscosity: new Array(nC).fill(mu),
        wallTreatmentMode: 'LOG_LAW_WALL_FUNCTIONS',
        convectionScheme: 'FIRST_ORDER_UPWIND',
        relaxation: 0.7,
        includeBoundaryConvection: true,
        boundaryConditionTypes: Object.fromEntries(
          mesh.faces.filter(f => f.neighborCellId === -1).map(f => [f.faceId, f.boundaryType === 'INLET' ? 'DIRICHLET' : 'NEUMANN_ZERO'])
        ),
        boundaryValues: Object.fromEntries(
          mesh.faces.filter(f => f.neighborCellId === -1 && f.boundaryType === 'INLET').map(f => [f.faceId, 0.375])
        )
      },
      kExactArr
    );
    const unrelTightRes = IterativeSolverUtils.computeResidual(kUnrelSys.matrix, kUnrelSys.rhs, solUnrelTight.solution).norms.normalized;
    const fixedPtRes = IterativeSolverUtils.computeResidual(sysFixedPt.matrix, sysFixedPt.rhs, solUnrelTight.solution).norms.normalized;
    expect(unrelTightRes).toBeLessThan(1e-9);
    expect(fixedPtRes).toBeLessThan(1e-9);

    // Prove DEF-SST-RELAX-01: explicit alpha_k=0.6 & alpha_om=0.6 on top of implicit relaxation shrinks step AND lags Dirichlet omega_P override!
    const solverLinCfg = { absoluteTolerance: 1e-12, relativeTolerance: 1e-3, maxIterations: 25, divergenceThreshold: 1e8, stagnationWindow: 20 };
    const kLinRes = gs.solve(kImplSys, solverLinCfg);
    const omLinRes = gs.solve(omImplSys, solverLinCfg);

    const kDoubleVec = new SparseVector(Array.from({ length: nC }, (_, i) => 0.6 * kLinRes.solution.get(i) + 0.4 * kPert[i]));
    const dImplCell50 = Math.abs(kLinRes.solution.get(50) - kPert[50]);
    const dDoubleCell50 = Math.abs(kDoubleVec.get(50) - kPert[50]);
    expect(dDoubleCell50 / dImplCell50).toBeCloseTo(0.6, 8);

    // Exact Dirichlet override cell 1 for omega_P: GS hits target exactly, explicit 0.6 creates 4% lag from perturbed prior
    const targetOm1 = omImplSys.rhs.get(1);
    expect(omImplSys.matrix.get(1, 1)).toBe(1.0);
    expect(omLinRes.solution.get(1)).toBeCloseTo(targetOm1, 10);
    const om1AfterDouble = 0.6 * omLinRes.solution.get(1) + 0.4 * omPert[1];
    expect(Math.abs(om1AfterDouble - targetOm1) / targetOm1).toBeCloseTo(0.04, 3);

    // Prove DEF-SST-RES-02: inner linear solver residual is evaluated on A_impl (0.7 relaxed) while unrelaxed residual stays > 1.0!
    const implNormalized = kLinRes.finalResidual.normalized;
    const unrelAfterImplNormalized = IterativeSolverUtils.computeResidual(kUnrelSys.matrix, kUnrelSys.rhs, kLinRes.solution).norms.normalized;
    const unrelAfterDoubleNormalized = IterativeSolverUtils.computeResidual(kUnrelSys.matrix, kUnrelSys.rhs, kDoubleVec).norms.normalized;
    expect(implNormalized).toBeLessThan(1e-3);
    expect(unrelAfterImplNormalized).toBeGreaterThan(1.0);
    expect(unrelAfterDoubleNormalized).toBeGreaterThan(unrelAfterImplNormalized);
  });

  it('P0/P3: freezes NACA 0012 baseline, confirms y+ incompatibility & wallDist parity, and proves convergence by iter 217 despite double relaxation', () => {
    const mesh = buildNacaMesh();
    const meshHash = HashUtility.sha256(
      JSON.stringify(mesh.cells.map(c => [Number(c.centroid.x.toFixed(5)), Number(c.centroid.y.toFixed(5)), Number(c.centroid.z.toFixed(5))]))
    );
    expect(meshHash.startsWith('ecf6da553c12edaf')).toBe(true);

    const rho = 1.225;
    const mu = (rho * 1.0 * 1.0) / 6e6;
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: rho, viscosityPaS: mu });

    // 1) Baseline 100 iters: fails convergence purely on outer kResidual / omegaResidual while inner GS solves converge in 1 sweep
    Fvm3DNavierStokesSolver.sstDiagnosticCapture = {};
    const sol100 = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 100,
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
    expect(sol100.converged).toBe(false);
    expect(sol100.solutionStateHash!.startsWith('6af187223579f783')).toBe(true);
    expect(sol100.convergenceAudit!.turbulence!.kLinearResidual).toBeLessThan(1e-3);
    expect(sol100.convergenceAudit!.turbulence!.omegaLinearResidual).toBeLessThan(1e-4);
    expect(sol100.convergenceAudit!.turbulence!.kResidual).toBeGreaterThan(0.10);
    expect(sol100.convergenceAudit!.turbulence!.omegaResidual).toBeGreaterThan(0.05);

    const auditNaca = evaluateMeshWallShearAndAudit(mesh, sol100.velocity.u, sol100.velocity.v, sol100.velocity.w, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
    expect(auditNaca.wallTreatmentEvidence.compatible).toBe(false);
    expect(auditNaca.regimeCounts.transitionalBuffer).toBe(8);
    expect(auditNaca.yPlus.min).toBeGreaterThan(5.0);
    expect(auditNaca.yPlus.max).toBeLessThan(300.0);

    // Wall distance parity on NACA first-layer cells (<1% difference between Euclidean and normal projection)
    const wallCentroids = mesh.faces.filter(f => isWallBoundaryType(f.boundaryType)).map(f => f.centroid);
    let maxRelDiff = 0;
    for (const fr of auditNaca.faces) {
      const cc = mesh.cells[fr.ownerCellId].centroid;
      const minEuclid = Math.min(...wallCentroids.map(wc => Math.hypot(cc.x - wc.x, cc.y - wc.y, cc.z - wc.z)));
      const rd = Math.abs(minEuclid - fr.dWall) / Math.max(fr.dWall, 1e-12);
      if (rd > maxRelDiff) maxRelDiff = rd;
    }
    expect(maxRelDiff).toBeLessThan(0.02);

    // 2) Extended run to 250 iters: outer kResidual decays monotonically from 4.28 -> 0.161 -> 0.0489 and converges at iter 217
    const sol250 = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 250,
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
    expect(sol250.converged).toBe(true);
    expect(sol250.iterationHistory.length).toBe(217);
    expect(sol250.convergenceAudit!.turbulence!.kResidual).toBeLessThan(0.05);
    expect(sol250.convergenceAudit!.turbulence!.omegaResidual).toBeLessThan(0.05);
    expect(sol250.monitors.liftCoefficientCl).toBeCloseTo(0.9488, 3);
    expect(sol250.monitors.dragCoefficientCd).toBeCloseTo(0.1563, 3);
    expect(sol250.turbulence!.k.every(v => Number.isFinite(v) && v >= 1e-10)).toBe(true);
    expect((sol250.turbulence!.omega ?? []).every(v => Number.isFinite(v) && v >= 1e-10)).toBe(true);
    expect(sol250.turbulence!.nut.every(v => Number.isFinite(v) && v >= 0)).toBe(true);
  });
});
