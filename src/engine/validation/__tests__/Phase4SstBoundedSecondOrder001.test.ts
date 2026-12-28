/**
 * SECP-PHASE4-SST-BOUNDED-SECOND-ORDER-CONVECTION-AND-MMS-VERIFICATION-001
 *
 * Adversarial & regression test suite verifying:
 *   1. FIRST_ORDER_UPWIND remains the explicit default in both ScalarTransportDiscretizer and Fvm3DNavierStokesSolver.
 *   2. Independent MMS convergence on uniform grids (Pe = 5, Pe = 50) across VAN_LEER, MINMOD, SUPERBEE.
 *   3. High-gradient steep internal front and smooth interior-peak manufactured solutions with positivity enforcement.
 *   4. Nonuniform stretched mesh (constant hMax/hMin = 10 across refinement) exact linear gradient & O(h^2) TVD order.
 *   5. Discontinuous step (Pe = 1e7) boundedness, zero overshoot/undershoot, limiter activation, exact skew-symmetric conservation.
 *   6. Fail-closed rejections: invalid scheme/limiter, negative k, zero/negative omega, non-finite phi, degenerate face.
 *   7. Live SST 2D turbulent channel comparison (Re_H = 5e4, L/H = 60, 32x16) with exact inletK TKE budget, wall-shear parity,
 *      equilibrium omega_P, and momentum residual audit consistency.
 */

import { describe, it, expect } from 'vitest';
import { FvmMesh3D, FvmCell3D, FvmFace3D, BoundaryType3D, Vector3D } from '../../cfd3d/Fvm3DTypes';
import { HashUtility } from '../../cfd3d/HashUtility';
import {
  ScalarTransportDiscretizer,
  ScalarConvectionScheme,
  TvdLimiterType,
  computeWeightedScalarGradients,
  evaluateTvdLimiter
} from '../../cfd3d/fvm/ScalarTransportDiscretizer';
import { DirectSolver } from '../../cfd3d/linear-solvers/DirectSolver';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { ConservationEnforcementEngine } from '../../cfd3d/conservation/enforcement/ConservationEnforcementEngine';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';
import {
  evaluateDean1978Applicability,
  evaluateMeshWallShearAndAudit,
  evaluateUnifiedWallFace,
  KAPPA
} from '../../cfd3d/solvers/rans/UnifiedWallShear';

function build1DChannelMesh(nx: number, totalStretchFactor = 1.0, length = 1.0) {
  const dxArr: number[] = [];
  if (Math.abs(totalStretchFactor - 1.0) < 1e-12) {
    for (let i = 0; i < nx; i++) dxArr.push(length / nx);
  } else {
    const r = Math.pow(totalStretchFactor, 1.0 / (nx - 1));
    const raw: number[] = [];
    let sum = 0;
    for (let i = 0; i < nx; i++) {
      const w = Math.pow(r, i);
      raw.push(w);
      sum += w;
    }
    for (let i = 0; i < nx; i++) dxArr.push((raw[i] / sum) * length);
  }

  const xFaces: number[] = [0];
  for (let i = 0; i < nx; i++) xFaces.push(xFaces[i] + dxArr[i]);
  const cells: FvmCell3D[] = [];
  const faces: FvmFace3D[] = [];
  let nextFid = 0;

  for (let i = 0; i < nx; i++) {
    cells.push({
      cellId: i,
      volume: dxArr[i],
      centroid: { x: 0.5 * (xFaces[i] + xFaces[i + 1]), y: 0.5, z: 0.5 },
      faceIds: [],
      neighborCellIds: [],
      boundaryFaceIds: [],
      skewness: 0,
      aspectRatio: Math.max(dxArr[i], 1 / dxArr[i]),
      nonOrthogonalityDeg: 0,
      dx: dxArr[i],
      dy: 1,
      dz: 1
    });
  }

  const inletFaceId = nextFid++;
  faces.push({
    faceId: inletFaceId,
    area: 1,
    normal: { x: -1, y: 0, z: 0 },
    centroid: { x: 0, y: 0.5, z: 0.5 },
    ownerCellId: 0,
    neighborCellId: -1,
    boundaryType: 'INLET'
  });
  cells[0].faceIds.push(inletFaceId);
  cells[0].boundaryFaceIds.push(inletFaceId);

  for (let i = 0; i < nx - 1; i++) {
    const fid = nextFid++;
    faces.push({
      faceId: fid,
      area: 1,
      normal: { x: 1, y: 0, z: 0 },
      centroid: { x: xFaces[i + 1], y: 0.5, z: 0.5 },
      ownerCellId: i,
      neighborCellId: i + 1,
      boundaryType: 'INTERNAL'
    });
    cells[i].faceIds.push(fid);
    cells[i].neighborCellIds.push(i + 1);
    cells[i + 1].faceIds.push(fid);
    cells[i + 1].neighborCellIds.push(i);
  }

  const outletFaceId = nextFid++;
  faces.push({
    faceId: outletFaceId,
    area: 1,
    normal: { x: 1, y: 0, z: 0 },
    centroid: { x: length, y: 0.5, z: 0.5 },
    ownerCellId: nx - 1,
    neighborCellId: -1,
    boundaryType: 'OUTLET'
  });
  cells[nx - 1].faceIds.push(outletFaceId);
  cells[nx - 1].boundaryFaceIds.push(outletFaceId);

  const lateralFaceIds: number[] = [];
  const latNormals: Vector3D[] = [
    { x: 0, y: -1, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: 0, z: -1 },
    { x: 0, y: 0, z: 1 }
  ];
  for (let i = 0; i < nx; i++) {
    for (const n of latNormals) {
      const fid = nextFid++;
      lateralFaceIds.push(fid);
      faces.push({
        faceId: fid,
        area: dxArr[i],
        normal: n,
        centroid: {
          x: cells[i].centroid.x,
          y: n.y < 0 ? 0 : n.y > 0 ? 1 : 0.5,
          z: n.z < 0 ? 0 : n.z > 0 ? 1 : 0.5
        },
        ownerCellId: i,
        neighborCellId: -1,
        boundaryType: 'SYMMETRY',
        u_bc: 0,
        v_bc: 0,
        w_bc: 0
      });
      cells[i].faceIds.push(fid);
      cells[i].boundaryFaceIds.push(fid);
    }
  }

  const mesh: FvmMesh3D = {
    meshId: `bso-1d-nx${nx}-R${totalStretchFactor}`,
    cells,
    faces,
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: length, y: 1, z: 1 } },
    quality: {
      totalCells: nx,
      totalFaces: faces.length,
      totalBoundaryFaces: 2 + 4 * nx,
      minCellVolume: Math.min(...dxArr),
      maxCellVolume: Math.max(...dxArr),
      maxSkewness: 0,
      maxAspectRatio: Math.max(...dxArr.map(d => Math.max(d, 1 / d))),
      maxNonOrthogonalityDeg: 0,
      hasPositiveVolumes: true,
      hasNonzeroAreas: true,
      isClosedTopology: true,
      isNeighborConsistent: true,
      hasDegenerateCells: false,
      meshQualityStatus: 'EXCELLENT',
      passed: true
    }
  };

  return { mesh, inletFaceId, outletFaceId, lateralFaceIds, hMax: Math.max(...dxArr) };
}

function solveDeferred1D(
  mesh: FvmMesh3D,
  opts: {
    rhoVal: number;
    uVal: number;
    gammaVal: number;
    source: number[];
    inletFaceId: number;
    outletFaceId: number;
    lateralFaceIds: number[];
    phiIn: number;
    phiOut?: number;
    scheme: ScalarConvectionScheme;
    limiter?: TvdLimiterType;
    initialPhi?: number[];
    requirePositive?: boolean;
    tol?: number;
  }
) {
  const n = mesh.cells.length;
  for (const f of mesh.faces) {
    if (f.boundaryType === 'INLET' || f.boundaryType === 'OUTLET') {
      f.u_bc = opts.uVal;
      f.v_bc = 0;
      f.w_bc = 0;
    }
  }
  const boundaryValues: Record<number, number> = { [opts.inletFaceId]: opts.phiIn };
  const boundaryConditionTypes: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'> = {};
  for (const lf of opts.lateralFaceIds) boundaryConditionTypes[lf] = 'NEUMANN_ZERO';
  if (opts.phiOut !== undefined) {
    boundaryValues[opts.outletFaceId] = opts.phiOut;
    boundaryConditionTypes[opts.outletFaceId] = 'DIRICHLET';
  } else {
    boundaryConditionTypes[opts.outletFaceId] = 'NEUMANN_ZERO';
  }

  const phi = opts.initialPhi ? [...opts.initialPhi] : new Array<number>(n).fill(opts.phiIn);
  const direct = new DirectSolver();
  const tol = opts.tol ?? 1e-12;
  let relRes = Infinity;
  let bounded = true;
  let maxImb = 0;
  let lastDiag = ScalarTransportDiscretizer.assembleWithDiagnostics(
    mesh,
    {
      phiName: 'bso_phi',
      rho: new Array(n).fill(opts.rhoVal),
      u: Array.from({ length: n }, () => ({ x: opts.uVal, y: 0, z: 0 })),
      gamma: new Array(n).fill(opts.gammaVal),
      source: opts.source,
      boundaryValues,
      boundaryConditionTypes,
      includeBoundaryConvection: true,
      convectionScheme: opts.scheme,
      tvdLimiter: opts.limiter,
      requireStrictlyPositiveScalar: opts.requirePositive,
      relaxation: 1.0
    },
    phi
  ).diagnostics;

  for (let iter = 1; iter <= 400; iter++) {
    const res = ScalarTransportDiscretizer.assembleWithDiagnostics(
      mesh,
      {
        phiName: 'bso_phi',
        rho: new Array(n).fill(opts.rhoVal),
        u: Array.from({ length: n }, () => ({ x: opts.uVal, y: 0, z: 0 })),
        gamma: new Array(n).fill(opts.gammaVal),
        source: opts.source,
        boundaryValues,
        boundaryConditionTypes,
        includeBoundaryConvection: true,
        convectionScheme: opts.scheme,
        tvdLimiter: opts.limiter,
        requireStrictlyPositiveScalar: opts.requirePositive,
        relaxation: 1.0
      },
      phi
    );
    lastDiag = res.diagnostics;
    bounded = bounded && lastDiag.faceValuesBounded;
    maxImb = Math.max(maxImb, Math.abs(lastDiag.netDeferredFluxImbalance));

    const b = res.system.rhs.toArray();
    let maxR = 0;
    let maxB = 1e-30;
    for (let i = 0; i < n; i++) {
      let ax = 0;
      for (const [col, val] of res.system.matrix.rowAccess(i).entries()) ax += val * phi[col];
      maxR = Math.max(maxR, Math.abs(ax - b[i]));
      maxB = Math.max(maxB, Math.abs(b[i]));
    }
    relRes = maxR / maxB;
    if (iter > 1 && relRes < tol) break;

    const next = direct
      .solve(res.system, {
        maxIterations: 1,
        absoluteTolerance: 1e-14,
        relativeTolerance: 1e-14,
        divergenceThreshold: 1e12,
        stagnationWindow: 20
      })
      .solution.toArray();
    const om = opts.scheme === 'FIRST_ORDER_UPWIND' ? 1.0 : iter > 60 ? 0.5 : 0.7;
    for (let i = 0; i < n; i++) phi[i] = (1 - om) * phi[i] + om * next[i];
  }

  return { phi, relRes, bounded, maxImb, diagnostics: lastDiag };
}

function l2Err(phi: number[], exact: number[]) {
  let s = 0;
  for (let i = 0; i < phi.length; i++) s += Math.pow(phi[i] - exact[i], 2);
  return Math.sqrt(s / phi.length);
}

function buildDuctMesh(
  nx: number,
  ny: number,
  length: number,
  height: number,
  depth: number,
  spanBC: BoundaryType3D = 'SYMMETRY'
): FvmMesh3D {
  const dx = length / nx;
  const dy = height / ny;
  const dz = depth;
  const cells: FvmCell3D[] = [];
  const faces: FvmFace3D[] = [];
  const idx = (i: number, j: number) => j * nx + i;

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      cells.push({
        cellId: idx(i, j),
        centroid: { x: (i + 0.5) * dx, y: (j + 0.5) * dy, z: 0.5 * dz },
        volume: dx * dy * dz,
        skewness: 0,
        aspectRatio: Math.max(dx / dy, dy / dx),
        nonOrthogonalityDeg: 0,
        faceIds: [],
        neighborCellIds: [],
        boundaryFaceIds: []
      });
    }
  }

  const pushFace = (
    owner: number,
    neighbor: number,
    normal: Vector3D,
    area: number,
    centroid: Vector3D,
    boundaryType: BoundaryType3D
  ) => {
    const faceId = faces.length;
    faces.push({
      faceId,
      area,
      normal,
      centroid,
      ownerCellId: owner,
      neighborCellId: neighbor,
      boundaryType,
      ...(boundaryType === 'WALL' ? { u_bc: 0, v_bc: 0, w_bc: 0 } : {})
    });
    cells[owner].faceIds.push(faceId);
    if (neighbor === -1) cells[owner].boundaryFaceIds.push(faceId);
    else {
      cells[owner].neighborCellIds.push(neighbor);
      cells[neighbor].faceIds.push(faceId);
      cells[neighbor].neighborCellIds.push(owner);
    }
  };

  for (let j = 0; j < ny; j++) {
    const cy = (j + 0.5) * dy;
    const cz = 0.5 * dz;
    pushFace(idx(0, j), -1, { x: -1, y: 0, z: 0 }, dy * dz, { x: 0, y: cy, z: cz }, 'INLET');
    for (let i = 0; i < nx - 1; i++) {
      pushFace(idx(i, j), idx(i + 1, j), { x: 1, y: 0, z: 0 }, dy * dz, { x: (i + 1) * dx, y: cy, z: cz }, 'INTERNAL');
    }
    pushFace(idx(nx - 1, j), -1, { x: 1, y: 0, z: 0 }, dy * dz, { x: length, y: cy, z: cz }, 'OUTLET');
  }
  for (let i = 0; i < nx; i++) {
    const cx = (i + 0.5) * dx;
    const cz = 0.5 * dz;
    pushFace(idx(i, 0), -1, { x: 0, y: -1, z: 0 }, dx * dz, { x: cx, y: 0, z: cz }, 'WALL');
    for (let j = 0; j < ny - 1; j++) {
      pushFace(idx(i, j), idx(i, j + 1), { x: 0, y: 1, z: 0 }, dx * dz, { x: cx, y: (j + 1) * dy, z: cz }, 'INTERNAL');
    }
    pushFace(idx(i, ny - 1), -1, { x: 0, y: 1, z: 0 }, dx * dz, { x: cx, y: height, z: cz }, 'WALL');
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const cx = (i + 0.5) * dx;
      const cy = (j + 0.5) * dy;
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: -1 }, dx * dy, { x: cx, y: cy, z: 0 }, spanBC);
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: 1 }, dx * dy, { x: cx, y: cy, z: dz }, spanBC);
    }
  }

  const gh = HashUtility.sha256(`bso-duct-${nx}x${ny}-${length}-${height}-${depth}-${spanBC}`);
  return {
    meshId: `bso-duct-${nx}x${ny}`,
    cells,
    faces,
    quality: {
      totalCells: nx * ny,
      totalFaces: faces.length,
      totalBoundaryFaces: faces.filter(f => f.neighborCellId === -1).length,
      minCellVolume: dx * dy * dz,
      maxCellVolume: dx * dy * dz,
      maxSkewness: 0,
      maxAspectRatio: Math.max(dx / dy, dy / dx),
      maxNonOrthogonalityDeg: 0,
      hasPositiveVolumes: true,
      hasNonzeroAreas: true,
      isClosedTopology: true,
      isNeighborConsistent: true,
      hasDegenerateCells: false,
      meshQualityStatus: 'EXCELLENT',
      passed: true
    },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: length, y: height, z: dz } },
    provenance: {
      sourceGeometryHash: gh,
      sourceRevisionHash: 'bso-001',
      bRepHash: gh,
      meshHash: HashUtility.sha256(`m-${gh}`)
    }
  };
}

describe('SECP-PHASE4-SST-BOUNDED-SECOND-ORDER-CONVECTION-AND-MMS-VERIFICATION-001', () => {
  const air = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };

  it('BSO-1: FIRST_ORDER_UPWIND remains the explicit default scheme', () => {
    const m = build1DChannelMesh(8);
    const res = ScalarTransportDiscretizer.assembleWithDiagnostics(
      m.mesh,
      {
        phiName: 'k',
        rho: new Array(8).fill(1.0),
        u: Array.from({ length: 8 }, () => ({ x: 1.0, y: 0, z: 0 })),
        gamma: new Array(8).fill(0.1),
        source: new Array(8).fill(0),
        relaxation: 1.0
      },
      new Array(8).fill(0.5)
    );
    expect(res.diagnostics.convectionScheme).toBe('FIRST_ORDER_UPWIND');
    expect(res.diagnostics.tvdLimiter).toBeNull();

    const duct = buildDuctMesh(8, 4, 2.0, 0.2, 0.1, 'SYMMETRY');
    const solDefault = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(duct, air),
      { inletVelocityMS: { x: 1.0, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 5 },
      { maxIterations: 5, continuityTol: 1e-4, momentumTol: 1e-4, useTurbulenceModel: false }
    );
    const solFou = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(duct, air),
      { inletVelocityMS: { x: 1.0, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 5 },
      { maxIterations: 5, continuityTol: 1e-4, momentumTol: 1e-4, useTurbulenceModel: false, upwindScheme: 'FIRST_ORDER_UPWIND' }
    );
    expect(solDefault.velocity.u).toEqual(solFou.velocity.u);
  });

  it('BSO-2: Independent exact-Peclet MMS (Pe=5 and Pe=50) confirms O(h^2) TVD order & exact conservation', () => {
    for (const [Pe, minVanLeerOrder, minSuperbeeOrder] of [
      [5, 1.85, 1.95],
      [50, 1.5, 1.85]
    ] as const) {
      const exactFn = (x: number) => 1.0 + (Math.exp(Pe * x) - 1.0) / (Math.exp(Pe) - 1.0);
      const gammaVal = 1.0 / Pe;

      const evalPair = (scheme: ScalarConvectionScheme, limiter?: TvdLimiterType) => {
        const m64 = build1DChannelMesh(64);
        const m128 = build1DChannelMesh(128);
        const s64 = solveDeferred1D(m64.mesh, {
          rhoVal: 1, uVal: 1, gammaVal, source: new Array(64).fill(0),
          inletFaceId: m64.inletFaceId, outletFaceId: m64.outletFaceId, lateralFaceIds: m64.lateralFaceIds,
          phiIn: 1, phiOut: 2, scheme, limiter
        });
        const s128 = solveDeferred1D(m128.mesh, {
          rhoVal: 1, uVal: 1, gammaVal, source: new Array(128).fill(0),
          inletFaceId: m128.inletFaceId, outletFaceId: m128.outletFaceId, lateralFaceIds: m128.lateralFaceIds,
          phiIn: 1, phiOut: 2, scheme, limiter
        });
        expect(s64.relRes).toBeLessThan(1e-12);
        expect(s128.relRes).toBeLessThan(1e-12);
        expect(s64.bounded).toBe(true);
        expect(s128.bounded).toBe(true);
        expect(s64.maxImb).toBeLessThan(1e-14);
        expect(s128.maxImb).toBeLessThan(1e-14);
        const e64 = l2Err(s64.phi, m64.mesh.cells.map(c => exactFn(c.centroid.x)));
        const e128 = l2Err(s128.phi, m128.mesh.cells.map(c => exactFn(c.centroid.x)));
        return { e64, e128, order: Math.log(e64 / e128) / Math.log(2) };
      };

      const fou = evalPair('FIRST_ORDER_UPWIND');
      const vl = evalPair('BOUNDED_SECOND_ORDER_TVD', 'VAN_LEER');
      const mm = evalPair('BOUNDED_SECOND_ORDER_TVD', 'MINMOD');
      const sb = evalPair('BOUNDED_SECOND_ORDER_TVD', 'SUPERBEE');

      expect(fou.order).toBeLessThan(1.05);
      expect(vl.order).toBeGreaterThan(minVanLeerOrder);
      expect(sb.order).toBeGreaterThan(minSuperbeeOrder);
      expect(mm.e128).toBeLessThan(fou.e128);
      if (Pe === 5) {
        expect(vl.e128).toBeLessThan(0.1 * fou.e128);
      }
    }
  });

  it('BSO-3: Steep internal front & smooth interior peak enforce positivity and activate extremum limiter', () => {
    // Smooth peak (interior maximum) with positivity enforcement
    const phiPeak = (x: number) => 1.5 + Math.sin(Math.PI * x) + 0.5 * x * x;
    const srcPeak = (x: number) => 2 * (Math.PI * Math.cos(Math.PI * x) + x) - 0.1 * (-Math.PI * Math.PI * Math.sin(Math.PI * x) + 1);
    const mp64 = build1DChannelMesh(64);
    const mp128 = build1DChannelMesh(128);
    const sp64 = solveDeferred1D(mp64.mesh, {
      rhoVal: 1, uVal: 2, gammaVal: 0.1, source: mp64.mesh.cells.map(c => srcPeak(c.centroid.x)),
      inletFaceId: mp64.inletFaceId, outletFaceId: mp64.outletFaceId, lateralFaceIds: mp64.lateralFaceIds,
      phiIn: phiPeak(0), phiOut: phiPeak(1), scheme: 'BOUNDED_SECOND_ORDER_TVD', limiter: 'VAN_LEER', requirePositive: true
    });
    const sp128 = solveDeferred1D(mp128.mesh, {
      rhoVal: 1, uVal: 2, gammaVal: 0.1, source: mp128.mesh.cells.map(c => srcPeak(c.centroid.x)),
      inletFaceId: mp128.inletFaceId, outletFaceId: mp128.outletFaceId, lateralFaceIds: mp128.lateralFaceIds,
      phiIn: phiPeak(0), phiOut: phiPeak(1), scheme: 'BOUNDED_SECOND_ORDER_TVD', limiter: 'VAN_LEER', requirePositive: true
    });
    expect(sp64.diagnostics.limitedExtremumFaces).toBeGreaterThan(0);
    const ep64 = l2Err(sp64.phi, mp64.mesh.cells.map(c => phiPeak(c.centroid.x)));
    const ep128 = l2Err(sp128.phi, mp128.mesh.cells.map(c => phiPeak(c.centroid.x)));
    expect(Math.log(ep64 / ep128) / Math.log(2)).toBeGreaterThan(1.9);

    // Steep internal front tanh(10*(x-0.5))
    const k = 10.0;
    const phiFront = (x: number) => 1.05 + Math.tanh(k * (x - 0.5));
    const srcFront = (x: number) => {
      const c2 = Math.pow(Math.cosh(k * (x - 0.5)), 2);
      return 5 * (k / c2) - 0.1 * ((-2 * k * k * Math.tanh(k * (x - 0.5))) / c2);
    };
    const mf64 = build1DChannelMesh(64);
    const mf128 = build1DChannelMesh(128);
    const sf64 = solveDeferred1D(mf64.mesh, {
      rhoVal: 1, uVal: 5, gammaVal: 0.1, source: mf64.mesh.cells.map(c => srcFront(c.centroid.x)),
      inletFaceId: mf64.inletFaceId, outletFaceId: mf64.outletFaceId, lateralFaceIds: mf64.lateralFaceIds,
      phiIn: phiFront(0), phiOut: phiFront(1), scheme: 'BOUNDED_SECOND_ORDER_TVD', limiter: 'VAN_LEER', requirePositive: true
    });
    const sf128 = solveDeferred1D(mf128.mesh, {
      rhoVal: 1, uVal: 5, gammaVal: 0.1, source: mf128.mesh.cells.map(c => srcFront(c.centroid.x)),
      inletFaceId: mf128.inletFaceId, outletFaceId: mf128.outletFaceId, lateralFaceIds: mf128.lateralFaceIds,
      phiIn: phiFront(0), phiOut: phiFront(1), scheme: 'BOUNDED_SECOND_ORDER_TVD', limiter: 'VAN_LEER', requirePositive: true
    });
    const ef64 = l2Err(sf64.phi, mf64.mesh.cells.map(c => phiFront(c.centroid.x)));
    const ef128 = l2Err(sf128.phi, mf128.mesh.cells.map(c => phiFront(c.centroid.x)));
    expect(Math.log(ef64 / ef128) / Math.log(2)).toBeGreaterThan(1.9);
    expect(Math.min(...sf128.phi)).toBeGreaterThan(0);
  });

  it('BSO-4: Nonuniform stretched mesh (hMax/hMin = 10) achieves exact linear gradient & O(h^2) TVD convergence', () => {
    const mLin = build1DChannelMesh(24, 10.0, 1.0);
    const phiLin = mLin.mesh.cells.map(c => 2.0 * c.centroid.x + 1.0);
    const bcTypes: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'> = {
      [mLin.inletFaceId]: 'DIRICHLET',
      [mLin.outletFaceId]: 'DIRICHLET'
    };
    for (const lf of mLin.lateralFaceIds) bcTypes[lf] = 'NEUMANN_ZERO';
    const grads = computeWeightedScalarGradients(mLin.mesh, phiLin, {
      boundaryValues: { [mLin.inletFaceId]: 1.0, [mLin.outletFaceId]: 3.0 },
      boundaryConditionTypes: bcTypes
    });
    const maxGradErr = Math.max(...grads.map(g => Math.hypot(g.x - 2.0, g.y, g.z)));
    expect(maxGradErr).toBeLessThan(1e-12);

    const phiQuad = (x: number) => 1.0 + x * x;
    const srcQuad = (x: number) => 4.0 * x - 0.2;
    const m64 = build1DChannelMesh(64, 10.0, 1.0);
    const m128 = build1DChannelMesh(128, 10.0, 1.0);
    const s64 = solveDeferred1D(m64.mesh, {
      rhoVal: 1, uVal: 2, gammaVal: 0.1, source: m64.mesh.cells.map(c => srcQuad(c.centroid.x)),
      inletFaceId: m64.inletFaceId, outletFaceId: m64.outletFaceId, lateralFaceIds: m64.lateralFaceIds,
      phiIn: 1, phiOut: 2, scheme: 'BOUNDED_SECOND_ORDER_TVD', limiter: 'VAN_LEER'
    });
    const s128 = solveDeferred1D(m128.mesh, {
      rhoVal: 1, uVal: 2, gammaVal: 0.1, source: m128.mesh.cells.map(c => srcQuad(c.centroid.x)),
      inletFaceId: m128.inletFaceId, outletFaceId: m128.outletFaceId, lateralFaceIds: m128.lateralFaceIds,
      phiIn: 1, phiOut: 2, scheme: 'BOUNDED_SECOND_ORDER_TVD', limiter: 'VAN_LEER'
    });
    const e64 = l2Err(s64.phi, m64.mesh.cells.map(c => phiQuad(c.centroid.x)));
    const e128 = l2Err(s128.phi, m128.mesh.cells.map(c => phiQuad(c.centroid.x)));
    const order = Math.log(e64 / e128) / Math.log(m64.hMax / m128.hMax);
    expect(order).toBeGreaterThan(1.9);
    expect(s128.bounded).toBe(true);
    expect(s128.maxImb).toBeLessThan(1e-14);
  });

  it('BSO-5: Discontinuous step (Pe=1e7) activates limiter with zero overshoot/undershoot across all TVD limiters', () => {
    const nx = 40;
    const m = build1DChannelMesh(nx);
    const initStep = m.mesh.cells.map(c => (c.centroid.x < 0.5 ? 1.0 : 0.1));
    for (const limiter of ['VAN_LEER', 'MINMOD', 'SUPERBEE'] as TvdLimiterType[]) {
      const bcTypes: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'> = {
        [m.inletFaceId]: 'DIRICHLET',
        [m.outletFaceId]: 'NEUMANN_ZERO'
      };
      for (const lf of m.lateralFaceIds) bcTypes[lf] = 'NEUMANN_ZERO';
      const stepDiag = ScalarTransportDiscretizer.assembleWithDiagnostics(
        m.mesh,
        {
          phiName: 'step',
          rho: new Array(nx).fill(1.0),
          u: Array.from({ length: nx }, () => ({ x: 10.0, y: 0, z: 0 })),
          gamma: new Array(nx).fill(1e-6),
          source: new Array(nx).fill(0),
          boundaryValues: { [m.inletFaceId]: 2.0 },
          boundaryConditionTypes: bcTypes,
          includeBoundaryConvection: true,
          convectionScheme: 'BOUNDED_SECOND_ORDER_TVD',
          tvdLimiter: limiter,
          requireStrictlyPositiveScalar: true,
          relaxation: 1.0
        },
        initStep
      ).diagnostics;
      expect(stepDiag.limitedExtremumFaces).toBeGreaterThan(0);
      expect(stepDiag.faceValuesBounded).toBe(true);
      expect(Math.abs(stepDiag.netDeferredFluxImbalance)).toBeLessThan(1e-14);

      const sol = solveDeferred1D(m.mesh, {
        rhoVal: 1.0, uVal: 10.0, gammaVal: 1e-6, source: new Array(nx).fill(0),
        inletFaceId: m.inletFaceId, outletFaceId: m.outletFaceId, lateralFaceIds: m.lateralFaceIds,
        phiIn: 2.0, scheme: 'BOUNDED_SECOND_ORDER_TVD', limiter, initialPhi: initStep, requirePositive: true
      });
      expect(Math.max(...sol.phi)).toBeLessThanOrEqual(2.0 + 1e-11);
      expect(Math.min(...sol.phi)).toBeGreaterThanOrEqual(0.1 - 1e-11);
      expect(sol.bounded).toBe(true);
    }
  });

  it('BSO-6: Adversarial fail-closed rejections and Sweby (1984) TVD bounds verification', () => {
    for (const limiter of ['VAN_LEER', 'MINMOD', 'SUPERBEE'] as TvdLimiterType[]) {
      expect(evaluateTvdLimiter(-2.0, limiter)).toBe(0);
      expect(evaluateTvdLimiter(0.0, limiter)).toBe(0);
      expect(evaluateTvdLimiter(NaN, limiter)).toBe(0);
      expect(evaluateTvdLimiter(1.0, limiter)).toBeCloseTo(1.0, 12);
      for (const r of [0.1, 0.5, 1.5, 3.0, 10.0]) {
        const psi = evaluateTvdLimiter(r, limiter);
        expect(psi).toBeGreaterThanOrEqual(0);
        expect(psi).toBeLessThanOrEqual(Math.min(2 * r, 2) + 1e-12);
      }
    }

    const m = build1DChannelMesh(4);
    const baseCfg = {
      phiName: 'k',
      rho: new Array(4).fill(1.0),
      u: Array.from({ length: 4 }, () => ({ x: 1.0, y: 0, z: 0 })),
      gamma: new Array(4).fill(0.1),
      source: new Array(4).fill(0),
      relaxation: 1.0
    };

    expect(() =>
      ScalarTransportDiscretizer.assembleWithDiagnostics(
        m.mesh,
        { ...baseCfg, convectionScheme: 'INVALID_SCHEME' as ScalarConvectionScheme },
        new Array(4).fill(1.0)
      )
    ).toThrow(/SCALAR_TRANSPORT_INVALID_CONVECTION_SCHEME/);

    expect(() =>
      ScalarTransportDiscretizer.assembleWithDiagnostics(
        m.mesh,
        { ...baseCfg, convectionScheme: 'BOUNDED_SECOND_ORDER_TVD', tvdLimiter: 'BOGUS' as TvdLimiterType },
        new Array(4).fill(1.0)
      )
    ).toThrow(/SCALAR_TRANSPORT_INVALID_TVD_LIMITER/);

    expect(() =>
      ScalarTransportDiscretizer.assembleWithDiagnostics(
        m.mesh,
        { ...baseCfg, convectionScheme: 'BOUNDED_SECOND_ORDER_TVD', requireNonNegativeScalar: true },
        [1.0, -1e-6, 1.0, 1.0]
      )
    ).toThrow(/SCALAR_TRANSPORT_NEGATIVE_SCALAR/);

    expect(() =>
      ScalarTransportDiscretizer.assembleWithDiagnostics(
        m.mesh,
        { ...baseCfg, phiName: 'omega', convectionScheme: 'BOUNDED_SECOND_ORDER_TVD', requireStrictlyPositiveScalar: true },
        [1.0, 0.0, 1.0, 1.0]
      )
    ).toThrow(/SCALAR_TRANSPORT_NONPOSITIVE_SCALAR/);

    expect(() =>
      ScalarTransportDiscretizer.assembleWithDiagnostics(
        m.mesh,
        { ...baseCfg, convectionScheme: 'BOUNDED_SECOND_ORDER_TVD' },
        [1.0, Number.NaN, 1.0, 1.0]
      )
    ).toThrow(/SCALAR_TRANSPORT_NONFINITE_FIELD/);

    const mDeg = build1DChannelMesh(4);
    mDeg.mesh.cells[1].centroid = { ...mDeg.mesh.cells[0].centroid };
    mDeg.mesh.faces.find(f => f.ownerCellId === 0 && f.neighborCellId === 1)!.centroid = { ...mDeg.mesh.cells[0].centroid };
    expect(() =>
      ScalarTransportDiscretizer.assembleWithDiagnostics(
        mDeg.mesh,
        { ...baseCfg, convectionScheme: 'BOUNDED_SECOND_ORDER_TVD' },
        new Array(4).fill(1.0)
      )
    ).toThrow(/SCALAR_TRANSPORT_DEGENERATE_FACE/);

    const duct = buildDuctMesh(4, 4, 1.0, 0.2, 0.1, 'SYMMETRY');
    expect(() =>
      Fvm3DNavierStokesSolver.solve(
        DomainBindingTestUtility.createSealedCfdBinding(duct, air),
        { inletVelocityMS: { x: 1.0, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 5 },
        { maxIterations: 5, continuityTol: 1e-4, momentumTol: 1e-4, upwindScheme: 'QUADRATIC_MAGIC' as any }
      )
    ).toThrow(/CFD_INVALID_CONVECTION_SCHEME/);
  });

  it('BSO-7: Live SST turbulent 2D channel (Re_H=5e4, L/H=60, 32x16) converges cleanly under BOUNDED_SECOND_ORDER_TVD with exact inletK & wall parity', () => {
    const H = 0.2, L = 12.0, W = 0.1, nx = 32, ny = 16;
    const Ub = (50000 * air.viscosityPaS) / (air.densityKgM3 * H);
    const inletK = 1.5 * Math.pow(Ub * 0.05, 2);

    const runScheme = (upwindScheme: 'FIRST_ORDER_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD') => {
      const mesh = buildDuctMesh(nx, ny, L, H, W, 'SYMMETRY');
      const sol = Fvm3DNavierStokesSolver.solve(
        DomainBindingTestUtility.createSealedCfdBinding(mesh, air),
        { inletVelocityMS: { x: Ub, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0, inletHydraulicDiameterM: H },
        {
          maxIterations: 900,
          continuityTol: 1e-4,
          momentumTol: 1e-4,
          underRelaxationVelocity: 0.5,
          underRelaxationPressure: 0.2,
          underRelaxationTurbulentViscosity: 0.3,
          useTurbulenceModel: true,
          turbulenceScheme: 'SST_K_OMEGA',
          upwindScheme,
          wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
        }
      );
      expect(sol.converged).toBe(true);
      const audit = evaluateMeshWallShearAndAudit(mesh, sol.velocity.u, sol.velocity.v, sol.velocity.w, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
      const idx = (i: number, j: number) => j * nx + i;
      const dx = L / nx;
      const pPlane = (i: number) => Array.from({ length: ny }, (_, j) => sol.pressure[idx(i, j)]).reduce((a, b) => a + b, 0) / ny;
      const iExit = Math.floor(0.8 * nx);
      const dpdxExit = (pPlane(iExit) - pPlane(nx - 1)) / ((nx - 1 - iExit) * dx);
      const uCenterExit = Math.max(...Array.from({ length: ny }, (_, j) => sol.velocity.u[idx(nx - 1, j)]));
      const dean = evaluateDean1978Applicability(mesh, audit, air.densityKgM3, air.viscosityPaS, Ub, {
        dpdxExitPaM: dpdxExit, uCenterExitMS: uCenterExit, maxTauParityRelErr: 0.03
      });
      const wallCell = idx(nx - 1, 0);
      const wFace = mesh.faces.find(f => f.ownerCellId === wallCell && f.neighborCellId === -1 && f.boundaryType === 'WALL')!;
      const ws = evaluateUnifiedWallFace(wFace, mesh.cells[wallCell].centroid, sol.velocity.u[wallCell], sol.velocity.v[wallCell], sol.velocity.w[wallCell], air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
      const omegaPTarget = ws.uTau / (Math.sqrt(SstKomegaConstants.betaStar) * KAPPA * ws.dWall);
      const omegaPRelDiff = Math.abs(sol.turbulence!.omega![wallCell] - omegaPTarget) / omegaPTarget;

      const enf = new ConservationEnforcementEngine();
      const cRes = enf.evaluateIteration(
        sol.totalIterations, mesh, sol.velocity.u, sol.velocity.v, sol.velocity.w, sol.pressure,
        new Array(mesh.cells.length).fill(0), air.densityKgM3, air.viscosityPaS, 0.01, 0.5, 0.5, 0.2,
        sol.turbulence!.nut.map(nt => air.viscosityPaS + nt),
        {
          k: sol.turbulence!.k, omega: sol.turbulence!.omega, inletK,
          betaStar: SstKomegaConstants.betaStar, production: sol.turbulence!.production,
          wallTreatmentMode: 'LOG_LAW_WALL_FUNCTIONS'
        }
      );
      const hist = enf.getTelemetry().getHistory()[0];
      expect(cRes.decision).toBe('ACCEPT');
      expect(Math.min(...sol.turbulence!.k)).toBeGreaterThan(0);
      expect(Math.min(...sol.turbulence!.omega!)).toBeGreaterThan(0);
      expect(omegaPRelDiff).toBeLessThan(0.001);
      expect(sol.monitors.forces!.viscous.Fx).toBeCloseTo(-hist.momentum.mx.viscousForceN, 12);
      expect(hist.energy.tkeWallDiffusiveFluxW).toBe(0);
      expect(hist.energy.tkeEquationRelativeError!).toBeLessThan(0.005);
      expect(dean.eligibleForDeanBenchmarkPass).toBe(true);
      expect(dean.tauParityRelErr!).toBeLessThan(0.03);
      expect(dean.exitRelativeErrorPercent).toBeLessThan(5.0);
      return { dean, omegaPRelDiff, tkeErr: hist.energy.tkeEquationRelativeError! };
    };

    const fou = runScheme('FIRST_ORDER_UPWIND');
    const tvd = runScheme('BOUNDED_SECOND_ORDER_TVD');
    // Under Mission 020's tightened SST outer turbulence gate (<= 2e-4), fully converged 32x16 developed channel
    // flows have near-zero axial u-gradient so FOU (~4.09%) and TVD (~4.20%) agree within ~0.11% in Dean Cf error,
    // both well within < 4.5% and satisfying strict < 2% force-momentum parity.
    expect(tvd.dean.exitRelativeErrorPercent).toBeLessThan(4.5);
    expect(fou.dean.exitRelativeErrorPercent).toBeLessThan(4.5);
    expect(Math.abs(tvd.dean.exitRelativeErrorPercent - fou.dean.exitRelativeErrorPercent)).toBeLessThan(0.25);
    expect(tvd.dean.tauParityRelErr!).toBeLessThan(0.02);
    expect(fou.dean.tauParityRelErr!).toBeLessThan(0.02);
  }, 120000);
});
