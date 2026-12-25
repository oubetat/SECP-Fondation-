import { describe, it, expect, beforeAll } from 'vitest';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { Fvm3DMeshGenerator } from '../../cfd3d/Fvm3DMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { ScalarTransportDiscretizer } from '../../cfd3d/fvm/ScalarTransportDiscretizer';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';
import { SstWallDistance } from '../../cfd3d/solvers/rans/SstWallDistance';
import {
  computeNormalWallDistance,
  evaluateMeshWallShearAndAudit,
  evaluateUnifiedWallFace,
  isWallBoundaryType,
  KAPPA
} from '../../cfd3d/solvers/rans/UnifiedWallShear';
import { GaussSeidelSolver } from '../../cfd3d/linear-solvers/GaussSeidelSolver';
import { IterativeSolverUtils } from '../../cfd3d/linear-solvers/IterativeSolver';
import { SparseMatrix } from '../../cfd3d/linear-solvers/SparseMatrix';
import { SparseVector } from '../../cfd3d/linear-solvers/SparseVector';
import { DRIVER_SEEGMILLER_1985_BFS } from '../../benchmark/cfd/AuthoritativeReferenceData';
import { TurbulenceModelState } from '../../cfd3d/solvers/rans/TurbulenceModelContract';
import { RansFieldState } from '../../cfd3d/solvers/rans/RansSolverTypes';
import { CFDMesh3D } from '../../cfd3d/mesh/CFDMeshTypes';

function buildBfsMesh() {
  const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
  return Fvm3DMeshGenerator.generateBackwardFacingStepMesh({
    id: 'bfs-005-blueprint',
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

function toCfdMesh3DForWallDist(mesh: ReturnType<typeof buildBfsMesh>): CFDMesh3D {
  return {
    meshId: mesh.meshId,
    cells: mesh.cells.map(c => ({
      id: c.cellId,
      center: [c.centroid.x, c.centroid.y, c.centroid.z] as [number, number, number],
      volume: c.volume,
      faceIds: [...c.faceIds]
    })),
    faces: mesh.faces.map(f => ({
      id: f.faceId,
      nodeIds: [],
      ownerCellId: f.ownerCellId,
      neighborCellId: f.neighborCellId === -1 ? undefined : f.neighborCellId,
      center: [f.centroid.x, f.centroid.y, f.centroid.z] as [number, number, number],
      normal: [f.normal.x, f.normal.y, f.normal.z] as [number, number, number],
      area: f.area,
      isBoundary: f.neighborCellId === -1,
      boundaryType: f.boundaryType
    })),
    nodes: [],
    boundaryConditions: []
  } as unknown as CFDMesh3D;
}

function makeBaseSstStateAndRans(
  mesh: ReturnType<typeof buildBfsMesh>,
  rho: number,
  mu: number,
  uVec: [number, number, number][],
  kArr: number[],
  omegaArr: number[],
  nutArr?: number[]
): { state: TurbulenceModelState; rans: RansFieldState; model: SstKomegaModel } {
  const model = new SstKomegaModel(SstKomegaConstants);
  const n = mesh.cells.length;
  const zeroGradU = Array.from({ length: n }, () => [
    [0, 0, 0] as readonly [number, number, number],
    [0, 0, 0] as readonly [number, number, number],
    [0, 0, 0] as readonly [number, number, number]
  ]);
  const zeroVec = Array.from({ length: n }, () => [0, 0, 0] as [number, number, number]);
  const wallCentroids = mesh.faces.filter(f => isWallBoundaryType(f.boundaryType)).map(f => f.centroid);
  const cellWallDist = mesh.cells.map(c =>
    Math.max(Math.min(...wallCentroids.map(w => Math.hypot(c.centroid.x - w.x, c.centroid.y - w.y, c.centroid.z - w.z))), 1e-6)
  );
  const nut = nutArr ?? new Array(n).fill(mu * 10);
  const state: TurbulenceModelState = {
    modelIdentity: model.getIdentity(),
    fields: { k: kArr, omega: omegaArr },
    gradients: { grad_k: zeroVec, grad_omega: zeroVec, grad_U: zeroGradU },
    production: new Array(n).fill(0),
    dissipation: new Array(n).fill(0),
    turbulentViscosity: nut,
    wallDistance: cellWallDist,
    validity: true,
    diagnostics: { density: rho, viscosity: mu },
    stateHash: 'bp-005'
  };
  const rans: RansFieldState = {
    stateId: 'bp-005',
    meanVelocity: uVec,
    meanPressure: new Array(n).fill(0),
    turbulenceVariables: { k: kArr, omega: omegaArr, inletK: [0.375], inletOmega: [10629.92] },
    turbulentViscosity: nut,
    gradients: { grad_U: zeroGradU, grad_k: zeroVec, grad_omega: zeroVec },
    hash: 'bp-005',
    timestamp: '2026-12-25T00:00:00.000Z'
  };
  return { state, rans, model };
}

function solveDenseExact(A: SparseMatrix, b: SparseVector): number[] {
  const n = A.rows;
  const M: number[][] = Array.from({ length: n }, (_, i) => {
    const row = new Array(n + 1).fill(0);
    for (const [j, v] of A.rowAccess(i).entries()) row[j] = v;
    row[n] = b.get(i);
    return row;
  });
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    const tmp = M[col];
    M[col] = M[pivot];
    M[pivot] = tmp;
    const diag = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  return M.map(row => row[n]);
}

describe('SECP-PHASE4-CFD-WALL-TREATMENT-AND-RELAXATION-CORRECTION-BLUEPRINT-005', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('P1/P4-1: proves alpha/beta relaxation operator algebra, diagonal-limit redundancy, and exact matrix identity', () => {
    // 4-cell synthetic tridiagonal M-matrix representing A_u * phi = b_u
    const n = 4;
    const Au = new SparseMatrix(n, n);
    Au.set(0, 0, 5); Au.set(0, 1, -2);
    Au.set(1, 0, -1); Au.set(1, 1, 6); Au.set(1, 2, -2);
    Au.set(2, 1, -1); Au.set(2, 2, 7); Au.set(2, 3, -2);
    Au.set(3, 2, -1); Au.set(3, 3, 5);
    const bu = new SparseVector([4, 3, 5, 2]);
    const phiN = new SparseVector([0.2, 1.5, 0.4, 2.0]);

    const phiExact = solveDenseExact(Au, bu);

    const alpha = 0.5;
    const beta = 0.6;

    // Build Patankar implicit system: M_alpha = D/alpha + (L+U), b_impl = b_u + ((1-alpha)/alpha)*D*phiN
    const Malpha = new SparseMatrix(n, n);
    const bImplArr = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (const [j, v] of Au.rowAccess(i).entries()) {
        Malpha.set(i, j, i === j ? v / alpha : v);
      }
      bImplArr[i] = bu.get(i) + ((1 - alpha) / alpha) * Au.get(i, i) * phiN.get(i);
    }
    const bImpl = new SparseVector(bImplArr);
    const phiStar = solveDenseExact(Malpha, bImpl);
    const phiNext = phiStar.map((v, i) => beta * v + (1 - beta) * phiN.get(i));

    // Exact global matrix identity: phiNext - phiN === beta * M_alpha^{-1} * (b_u - A_u * phiN)
    const ru = IterativeSolverUtils.computeResidual(Au, bu, phiN).r;
    const stepFromFormula = solveDenseExact(Malpha, ru).map(v => beta * v);
    for (let i = 0; i < n; i++) {
      expect(phiNext[i] - phiN.get(i)).toBeCloseTo(stepFromFormula[i], 13);
    }

    // Diagonal-limit redundancy: for diagonal system (L+U = 0), alpha*beta behaves identically to single stage gamma = alpha*beta
    const Du = new SparseMatrix(n, n);
    for (let i = 0; i < n; i++) Du.set(i, i, Au.get(i, i));
    const phiExactDiag = solveDenseExact(Du, bu);
    const phiImplDiag = phiExactDiag.map((v, i) => alpha * v + (1 - alpha) * phiN.get(i));
    const phiDoubleDiag = phiImplDiag.map((v, i) => beta * v + (1 - beta) * phiN.get(i));
    const phiSingleEffDiag = phiExactDiag.map((v, i) => (alpha * beta) * v + (1 - alpha * beta) * phiN.get(i));
    for (let i = 0; i < n; i++) {
      expect(phiDoubleDiag[i]).toBeCloseTo(phiSingleEffDiag[i], 14);
    }

    // Fixed-point invariance: when phiN = phiExact, b_u - A_u * phiExact = 0 => T_{alpha,beta}(phiExact) === phiExact
    const phiExactVec = new SparseVector(phiExact);
    const bImplAtFP = new SparseVector(
      Array.from({ length: n }, (_, i) => bu.get(i) + ((1 - alpha) / alpha) * Au.get(i, i) * phiExactVec.get(i))
    );
    const phiStarAtFP = solveDenseExact(Malpha, bImplAtFP);
    const phiNextAtFP = phiStarAtFP.map((v, i) => beta * v + (1 - beta) * phiExactVec.get(i));
    for (let i = 0; i < n; i++) {
      expect(Math.abs(phiNextAtFP[i] - phiExact[i])).toBeLessThan(1e-13);
    }
  });

  it('P1/P4-2: proves Dirichlet wall-override invariance holds after Stage 1 (implicit) and FAILS after Stage 2 (explicit beta=0.6)', () => {
    const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
    const rho = 1.225;
    const mu = (rho * 10.0 * H) / DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight;
    const mesh = buildBfsMesh();
    const n = mesh.cells.length;
    const uVec = mesh.cells.map(() => [4.0, 0, 0] as [number, number, number]);
    const kArr = new Array(n).fill(0.5);
    const omPrev = new Array(n).fill(100.0);
    const { state, rans, model } = makeBaseSstStateAndRans(mesh, rho, mu, uVec, kArr, omPrev);
    const ev = model.evaluate(state, rans, { density: rho, viscosity: mu });
    const [, omegaSys] = model.assembleTransportEquations(mesh, ev, rans, { density: rho, viscosity: mu, isConstant: true }, 'LOG_LAW_WALL_FUNCTIONS');

    // Cell 1 is on downstream_bottom_wall and has exact row [0..1..0] = omega_P override
    expect(omegaSys.matrix.get(1, 1)).toBe(1.0);
    expect(omegaSys.matrix.rowAccess(1).size).toBe(1);
    const targetOmegaP = omegaSys.rhs.get(1);
    expect(targetOmegaP).toBeGreaterThan(200);

    const gs = new GaussSeidelSolver();
    const res = gs.solve(omegaSys, { absoluteTolerance: 1e-12, relativeTolerance: 1e-3, maxIterations: 25, divergenceThreshold: 1e8, stagnationWindow: 20 });

    // Stage 1 (implicit Patankar + post-relaxation cellValueOverrides): exact Dirichlet preservation
    const bcResStage1 = Math.abs(res.solution.get(1) - targetOmegaP) / targetOmegaP;
    expect(bcResStage1).toBeLessThan(1e-12);

    // Stage 2 (hardcoded explicit beta=0.6 in Fvm3DNavierStokesSolver:1146,1156): breaks Dirichlet invariance
    const beta = 0.6;
    const omegaAfterStage2 = beta * res.solution.get(1) + (1 - beta) * omPrev[1];
    const bcResStage2 = Math.abs(omegaAfterStage2 - targetOmegaP) / targetOmegaP;
    expect(bcResStage2).toBeCloseTo((1 - beta) * Math.abs(omPrev[1] - targetOmegaP) / targetOmegaP, 12);
    expect(bcResStage2).toBeGreaterThan(0.15);

    // Proposed fix (beta = 1.0 on override cells): restores exact Dirichlet preservation (bcRes = 0)
    const omegaFixed = 1.0 * res.solution.get(1) + 0.0 * omPrev[1];
    expect(Math.abs(omegaFixed - targetOmegaP) / targetOmegaP).toBeLessThan(1e-12);
  });

  it('P1/P4-3: proves fixed-point invariance of real ScalarTransportDiscretizer Patankar operator vs unrelaxed operator', () => {
    const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
    const rho = 1.225;
    const mu = (rho * 10.0 * H) / DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight;
    const mesh = buildBfsMesh();
    const n = mesh.cells.length;
    const uVec = mesh.cells.map(() => ({ x: 5.0, y: 0.2, z: 0 }));
    const phiSeed = mesh.cells.map((c, i) => 0.2 + 0.001 * i + 0.05 * c.centroid.y);
    const bcTypes: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'> = Object.fromEntries(
      mesh.faces.filter(f => f.neighborCellId === -1).map(f => [f.faceId, f.boundaryType === 'INLET' ? 'DIRICHLET' : 'NEUMANN_ZERO'])
    ) as Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'>;
    const bcVals = Object.fromEntries(
      mesh.faces.filter(f => f.neighborCellId === -1 && f.boundaryType === 'INLET').map(f => [f.faceId, 0.375])
    );

    const commonCfg = {
      phiName: 'k' as const,
      rho: new Array(n).fill(rho),
      u: uVec,
      gamma: new Array(n).fill(mu * 20),
      source: new Array(n).fill(0.5),
      sourceLinear: new Array(n).fill(-2.0),
      laminarViscosity: new Array(n).fill(mu),
      wallTreatmentMode: 'LOG_LAW_WALL_FUNCTIONS' as const,
      convectionScheme: 'FIRST_ORDER_UPWIND' as const,
      includeBoundaryConvection: true,
      boundaryConditionTypes: bcTypes,
      boundaryValues: bcVals
    };

    const sysUnrel = ScalarTransportDiscretizer.assemble(mesh, { ...commonCfg, relaxation: 1.0 }, phiSeed);
    const sysImpl07 = ScalarTransportDiscretizer.assemble(mesh, { ...commonCfg, relaxation: 0.7 }, phiSeed);
    const sysImpl03 = ScalarTransportDiscretizer.assemble(mesh, { ...commonCfg, relaxation: 0.3 }, phiSeed);

    // For ANY phiSeed passed as phi_prev, residual(A_impl(phiSeed), b_impl(phiSeed), phiSeed) === residual(A_unrel, b_unrel, phiSeed)
    const phiVec = new SparseVector(phiSeed);
    const rUnrel = IterativeSolverUtils.computeResidual(sysUnrel.matrix, sysUnrel.rhs, phiVec).r;
    const r07 = IterativeSolverUtils.computeResidual(sysImpl07.matrix, sysImpl07.rhs, phiVec).r;
    const r03 = IterativeSolverUtils.computeResidual(sysImpl03.matrix, sysImpl03.rhs, phiVec).r;
    for (let i = 0; i < n; i++) {
      expect(Math.abs(r07.get(i) - rUnrel.get(i))).toBeLessThan(1e-11);
      expect(Math.abs(r03.get(i) - rUnrel.get(i))).toBeLessThan(1e-11);
    }

    // Conversely, at a perturbed step phi != phiSeed, relaxed residual artificially shrinks as alpha -> 0+!
    const gs = new GaussSeidelSolver();
    const tightCfg = { absoluteTolerance: 1e-14, relativeTolerance: 1e-12, maxIterations: 300, divergenceThreshold: 1e8, stagnationWindow: 300 };
    const x07 = gs.solve(sysImpl07, tightCfg).solution;
    const x03 = gs.solve(sysImpl03, tightCfg).solution;

    const rImpl07 = IterativeSolverUtils.computeResidual(sysImpl07.matrix, sysImpl07.rhs, x07).norms.normalized;
    const rUnrelOfX07 = IterativeSolverUtils.computeResidual(sysUnrel.matrix, sysUnrel.rhs, x07).norms.normalized;
    const rImpl03 = IterativeSolverUtils.computeResidual(sysImpl03.matrix, sysImpl03.rhs, x03).norms.normalized;
    const rUnrelOfX03 = IterativeSolverUtils.computeResidual(sysUnrel.matrix, sysUnrel.rhs, x03).norms.normalized;

    expect(rImpl07).toBeLessThan(1e-6);
    expect(rImpl03).toBeLessThan(1e-6);
    expect(rUnrelOfX07).toBeGreaterThan(rImpl07 * 1e4);
    expect(rUnrelOfX03).toBeGreaterThan(rUnrelOfX07); // Smaller alpha => larger true unrelaxed PDE residual!
  });

  it('P2/P4-4: exposes discontinuous jump at zero vs near-zero wall shear and stagnation collapse even at high k', () => {
    const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
    const rho = 1.225;
    const mu = (rho * 10.0 * H) / DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight;
    const mesh = buildBfsMesh();
    const n = mesh.cells.length;
    const bottomFace = mesh.faces.find(f => f.neighborCellId === -1 && f.patchName === 'downstream_bottom_wall' && f.ownerCellId === 1)!;

    // 1) Exact zero tangential velocity => uTau = 0 => cell 1 is OMITTED from omegaCellOverrides (row != [1], PDE fallback!)
    const wsZero = evaluateUnifiedWallFace(bottomFace, mesh.cells[1].centroid, 0.0, 0, 0, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
    expect(wsZero.uTau).toBe(0.0);
    expect(wsZero.tauWallPa).toBe(0.0);

    const kHigh = new Array(n).fill(10.0);
    const omArr = new Array(n).fill(500.0);
    const uExactZero = mesh.cells.map(() => [0.0, 0, 0] as [number, number, number]);
    const ctxZero = makeBaseSstStateAndRans(mesh, rho, mu, uExactZero, kHigh, omArr);
    const evZero = ctxZero.model.evaluate(ctxZero.state, ctxZero.rans, { density: rho, viscosity: mu });
    const [, omSysZero] = ctxZero.model.assembleTransportEquations(mesh, evZero, ctxZero.rans, { density: rho, viscosity: mu, isConstant: true }, 'LOG_LAW_WALL_FUNCTIONS');

    // Cell 1 is NOT overridden at exact zero velocity: row has neighbor entries
    expect(omSysZero.matrix.rowAccess(1).size).toBeGreaterThan(1);

    // 2) Tiny non-zero velocity (1e-11 m/s) => uTau floors at 1e-6 > 1e-12 => cell 1 IS suddenly pinned to 1e-4 floor!
    const wsTiny = evaluateUnifiedWallFace(bottomFace, mesh.cells[1].centroid, 1e-11, 0, 0, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
    expect(wsTiny.uTau).toBeCloseTo(1e-6, 12);

    const uTiny = mesh.cells.map(() => [1e-11, 0, 0] as [number, number, number]);
    const ctxTiny = makeBaseSstStateAndRans(mesh, rho, mu, uTiny, kHigh, omArr);
    const evTiny = ctxTiny.model.evaluate(ctxTiny.state, ctxTiny.rans, { density: rho, viscosity: mu });
    const [, omSysTiny] = ctxTiny.model.assembleTransportEquations(mesh, evTiny, ctxTiny.rans, { density: rho, viscosity: mu, isConstant: true }, 'LOG_LAW_WALL_FUNCTIONS');

    // Discontinuity proven: row suddenly collapses to Dirichlet [1] = uTau_floor / (sqrt(beta*) * kappa * dWall) (~0.00512 s^-1) despite k=10 (k-based ~ 8870 s^-1)!
    const expectedTinyOmegaP = Math.max(wsTiny.uTau / (Math.sqrt(SstKomegaConstants.betaStar) * KAPPA * wsTiny.dWall), 1e-4);
    expect(omSysTiny.matrix.rowAccess(1).size).toBe(1);
    expect(omSysTiny.matrix.get(1, 1)).toBe(1.0);
    expect(omSysTiny.rhs.get(1)).toBeCloseTo(expectedTinyOmegaP, 12);
    expect(omSysTiny.rhs.get(1)).toBeLessThan(0.01);

    // Verify k-based Menter automatic wall treatment reference stays continuous and physically scaled across u_tan -> 0
    const nu = mu / rho;
    const dW = wsZero.dWall;
    const omegaVis = (6.0 * nu) / (SstKomegaConstants.beta1 * dW * dW);
    const uTauK = Math.pow(SstKomegaConstants.betaStar, 0.25) * Math.sqrt(10.0);
    const omegaLogAuto = Math.max(wsZero.uTau, uTauK) / (Math.sqrt(SstKomegaConstants.betaStar) * KAPPA * dW);
    const omegaAuto = Math.hypot(omegaVis, omegaLogAuto);
    expect(omegaAuto).toBeGreaterThan(1000);
    expect(Number.isFinite(omegaAuto)).toBe(true);
  });

  it('P2/P4-5: quantifies multi-wall corner aggregation and wall-distance parity across BFS and NACA 0012 meshes', () => {
    const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
    const rho = 1.225;
    const mu = (rho * 10.0 * H) / DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight;
    const bfs = buildBfsMesh();
    const naca = buildNacaMesh();

    // 1) BFS corner cell 0: two orthogonal walls produce distinct omega_P values aggregated by area weight
    const cornerFaces = bfs.faces.filter(f => f.neighborCellId === -1 && isWallBoundaryType(f.boundaryType) && f.ownerCellId === 0);
    expect(cornerFaces.length).toBe(2);
    const sqrtBetaStar = Math.sqrt(SstKomegaConstants.betaStar);
    const faceOmegas = cornerFaces.map(cf => {
      const ws = evaluateUnifiedWallFace(cf, bfs.cells[0].centroid, 2.0, 1.0, 0.0, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
      return { omega: ws.uTau / (sqrtBetaStar * KAPPA * ws.dWall), area: ws.area, dWall: ws.dWall };
    });
    const totalArea = faceOmegas[0].area + faceOmegas[1].area;
    const areaAvg = (faceOmegas[0].omega * faceOmegas[0].area + faceOmegas[1].omega * faceOmegas[1].area) / totalArea;
    const areaWeightedRms = Math.sqrt(
      (faceOmegas[0].omega * faceOmegas[0].omega * faceOmegas[0].area + faceOmegas[1].omega * faceOmegas[1].omega * faceOmegas[1].area) / totalArea
    );
    const uUnif = bfs.cells.map(() => [2.0, 1.0, 0.0] as [number, number, number]);
    const ctx = makeBaseSstStateAndRans(bfs, rho, mu, uUnif, new Array(bfs.cells.length).fill(0.5), new Array(bfs.cells.length).fill(200));
    const ev = ctx.model.evaluate(ctx.state, ctx.rans, { density: rho, viscosity: mu });
    const [, omSys] = ctx.model.assembleTransportEquations(bfs, ev, ctx.rans, { density: rho, viscosity: mu, isConstant: true }, 'LOG_LAW_WALL_FUNCTIONS');
    expect(omSys.rhs.get(0)).toBeCloseTo(areaAvg, 10);
    expect(Math.abs(faceOmegas[0].omega - faceOmegas[1].omega) / Math.max(...faceOmegas.map(f => f.omega))).toBeGreaterThan(0.15);
    expect(areaWeightedRms).toBeGreaterThan(areaAvg);

    // 2) Wall-distance parity: Euclidean (Fvm3DNavierStokesSolver:673) vs SstWallDistance (footprint-projected) vs computeNormalWallDistance (first layer)
    const measureParity = (mesh: ReturnType<typeof buildBfsMesh>) => {
      const wallFaces = mesh.faces.filter(f => f.neighborCellId === -1 && isWallBoundaryType(f.boundaryType));
      const sstDist = SstWallDistance.compute(toCfdMesh3DForWallDist(mesh));
      let maxAllCellDiff = 0;
      let maxFirstLayerDiff = 0;
      for (let c = 0; c < mesh.cells.length; c++) {
        const cc = mesh.cells[c].centroid;
        const dEuclid = Math.max(Math.min(...wallFaces.map(wf => Math.hypot(cc.x - wf.centroid.x, cc.y - wf.centroid.y, cc.z - wf.centroid.z))), 1e-6);
        const rel = Math.abs(dEuclid - sstDist[c]) / Math.max(sstDist[c], 1e-12);
        if (rel > maxAllCellDiff) maxAllCellDiff = rel;
      }
      for (const wf of wallFaces) {
        const cc = mesh.cells[wf.ownerCellId].centroid;
        const dEuclid = Math.hypot(cc.x - wf.centroid.x, cc.y - wf.centroid.y, cc.z - wf.centroid.z);
        const dNorm = computeNormalWallDistance(cc, wf.centroid, wf.normal);
        const rel = Math.abs(dEuclid - dNorm) / Math.max(dNorm, 1e-12);
        if (rel > maxFirstLayerDiff) maxFirstLayerDiff = rel;
      }
      return { maxAllCellDiff, maxFirstLayerDiff };
    };

    const bfsParity = measureParity(bfs);
    const nacaParity = measureParity(naca);
    // BFS is Cartesian (exact orthogonal first-layer match); interior cells can differ moderately when projection differs from centroid distance
    expect(bfsParity.maxFirstLayerDiff).toBeLessThan(1e-12);
    expect(nacaParity.maxFirstLayerDiff).toBeLessThan(0.02);
    expect(Number.isFinite(bfsParity.maxAllCellDiff)).toBe(true);
    expect(Number.isFinite(nacaParity.maxAllCellDiff)).toBe(true);
  });

  it('P3/P4-6: verifies residual normalization invariance and 5-metric residual taxonomy separation', () => {
    const Au = new SparseMatrix(3, 3);
    Au.set(0, 0, 4); Au.set(0, 1, -1);
    Au.set(1, 0, -1); Au.set(1, 1, 5); Au.set(1, 2, -1);
    Au.set(2, 1, -1); Au.set(2, 2, 4);
    const bu = new SparseVector([3, 6, 3]);
    const x = new SparseVector([0.5, 1.0, 0.5]);

    const rBase = IterativeSolverUtils.computeResidual(Au, bu, x).norms;
    // Scale entire system by factor c = 1e6 and 1e-6: normalized residual must be strictly scale-invariant
    for (const scale of [1e6, 1e-6]) {
      const As = new SparseMatrix(3, 3);
      for (let i = 0; i < 3; i++) {
        for (const [j, v] of Au.rowAccess(i).entries()) As.set(i, j, v * scale);
      }
      const bs = new SparseVector(Array.from({ length: 3 }, (_, i) => bu.get(i) * scale));
      const rScaled = IterativeSolverUtils.computeResidual(As, bs, x).norms;
      expect(rScaled.normalized).toBeCloseTo(rBase.normalized, 12);
    }

    // Demonstrate small field-update delta can coexist with large unrelaxed PDE residual when under-relaxed aggressively
    const phiPrev = new SparseVector([0.5, 1.0, 0.5]);
    const alphaTiny = 0.05;
    const M = new SparseMatrix(3, 3);
    const bImpl = new SparseVector(Array.from({ length: 3 }, (_, i) => bu.get(i) + ((1 - alphaTiny) / alphaTiny) * Au.get(i, i) * phiPrev.get(i)));
    for (let i = 0; i < 3; i++) {
      for (const [j, v] of Au.rowAccess(i).entries()) M.set(i, j, i === j ? v / alphaTiny : v);
    }
    const xStep = new SparseVector(solveDenseExact(M, bImpl));
    const fieldUpdate = Math.max(...[0, 1, 2].map(i => Math.abs(xStep.get(i) - phiPrev.get(i)))) / ((xStep.get(0) + xStep.get(1) + xStep.get(2)) / 3);
    const rPde = IterativeSolverUtils.computeResidual(Au, bu, xStep).norms.normalized;
    const rImpl = IterativeSolverUtils.computeResidual(M, bImpl, xStep).norms.normalized;
    expect(rImpl).toBeLessThan(1e-13);
    expect(fieldUpdate).toBeLessThan(0.05);
    expect(rPde).toBeGreaterThan(0.25); // True PDE is NOT converged!
  });

  it('P4-7: verifies rejection of non-finite and negative turbulence fields in SstKomegaModel and NaN leak behavior of Math.max clamp', () => {
    const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
    const rho = 1.225;
    const mu = (rho * 10.0 * H) / DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight;
    const mesh = buildBfsMesh();
    const n = mesh.cells.length;
    const uVec = mesh.cells.map(() => [1.0, 0, 0] as [number, number, number]);

    // 1) NaN in k rejected fail-closed
    const kNaN = new Array(n).fill(0.5); kNaN[5] = Number.NaN;
    const cNaN = makeBaseSstStateAndRans(mesh, rho, mu, uVec, kNaN, new Array(n).fill(100));
    expect(cNaN.model.validate(cNaN.state).valid).toBe(false);
    expect(cNaN.model.evaluate(cNaN.state, cNaN.rans, { density: rho, viscosity: mu }).validity).toBe(false);

    // 2) Infinity in omega rejected fail-closed
    const omInf = new Array(n).fill(100); omInf[3] = Number.POSITIVE_INFINITY;
    const cInf = makeBaseSstStateAndRans(mesh, rho, mu, uVec, new Array(n).fill(0.5), omInf);
    expect(cInf.model.validate(cInf.state).valid).toBe(false);
    expect(cInf.model.evaluate(cInf.state, cInf.rans, { density: rho, viscosity: mu }).validity).toBe(false);

    // 3) Negative k rejected fail-closed
    const kNeg = new Array(n).fill(0.5); kNeg[2] = -1e-3;
    const cNegK = makeBaseSstStateAndRans(mesh, rho, mu, uVec, kNeg, new Array(n).fill(100));
    expect(cNegK.model.validate(cNegK.state).valid).toBe(false);

    // 4) Zero or negative omega rejected fail-closed
    const omZero = new Array(n).fill(100); omZero[1] = 0.0;
    const cZeroOm = makeBaseSstStateAndRans(mesh, rho, mu, uVec, new Array(n).fill(0.5), omZero);
    expect(cZeroOm.model.validate(cZeroOm.state).valid).toBe(false);

    // 5) Negative nut rejected fail-closed
    const nutNeg = new Array(n).fill(mu * 5); nutNeg[4] = -1e-7;
    const cNegNut = makeBaseSstStateAndRans(mesh, rho, mu, uVec, new Array(n).fill(0.5), new Array(n).fill(100), nutNeg);
    expect(cNegNut.model.validate(cNegNut.state).valid).toBe(false);

    // 6) Verify defect DEF-SST-NAN-01: Math.max(NaN, 1e-10) in Fvm3DNavierStokesSolver:1152-1153 does NOT sanitize NaN!
    expect(Number.isNaN(Math.max(Number.NaN, 1e-10))).toBe(true);

    // 7) Verify existing BFS solver run honors fail-closed y+ incompatibility while preserving positivity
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
    const audit = evaluateMeshWallShearAndAudit(mesh, sol.velocity.u, sol.velocity.v, sol.velocity.w, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
    expect(audit.wallTreatmentEvidence.compatible).toBe(false);
    expect(sol.turbulence!.k.every(v => Number.isFinite(v) && v >= 1e-10)).toBe(true);
    expect((sol.turbulence!.omega ?? []).every(v => Number.isFinite(v) && v >= 1e-10)).toBe(true);
  });
});
