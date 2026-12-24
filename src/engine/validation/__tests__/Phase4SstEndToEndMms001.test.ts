/**
 * SECP-PHASE4-SST-END-TO-END-MANUFACTURED-SOLUTION-AND-CONSERVATION-VERIFICATION-001
 *
 * Independent verification suite covering:
 *  1. Pure-diffusion Method of Manufactured Solutions (MMS) — O(h^2) grid convergence
 *  2. Convection-diffusion exact Peclet MMS — O(h) upwind grid convergence & discrete flux conservation
 *  3. Coupled reaction-convection-diffusion MMS with Patankar negative sourceLinear (Sp < 0)
 *  4. End-to-end Fvm3DNavierStokesSolver SST_K_OMEGA execution + ConservationEnforcementEngine audit
 *  5. Live Gauss-Green grad_k / grad_omega / CD_komega verification
 *  6. Wall-distance (SstWallDistance), y+ (SstYPlus), and omega_wall ~ 1/y1^2 sensitivity
 *  7. Multi-density & multi-viscosity independence against Menter (2003) oracle
 *  8. SST linear Boussinesq realizability boundary sweep (honest limitation characterization)
 *  9. Honest productionCapable = false / UNPROVEN governance invariants
 */

import { describe, it, expect } from 'vitest';
import { ScalarTransportDiscretizer } from '../../cfd3d/fvm/ScalarTransportDiscretizer';
import { FvmMesh3D, FvmCell3D, FvmFace3D, Vector3D } from '../../cfd3d/Fvm3DTypes';
import { GaussSeidelSolver } from '../../cfd3d/linear-solvers/GaussSeidelSolver';
import { LinearSystem } from '../../cfd3d/linear-solvers/LinearSystem';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { ConservationEnforcementEngine } from '../../cfd3d/conservation/enforcement/ConservationEnforcementEngine';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';
import { SstWallDistance } from '../../cfd3d/solvers/rans/SstWallDistance';
import { SstYPlus } from '../../cfd3d/solvers/rans/SstYPlus';
import { RealizabilityChecker } from '../../cfd3d/solvers/rans/RealizabilityChecker';
import { HardAcceptanceGate064 } from '../../cfd3d/solvers/rans/HardAcceptanceGate064';
import { BoundaryType, CFDMesh3D } from '../../cfd3d/mesh/CFDMeshTypes';
import { HashUtility } from '../../cfd3d/HashUtility';

/** Independent exact tridiagonal solver (Thomas algorithm) for 1D-aligned verification */
function solveTridiagonalFromSystem(system: LinearSystem): number[] {
  const n = system.matrix.rows;
  const a = new Array<number>(n).fill(0);
  const b = new Array<number>(n).fill(0);
  const c = new Array<number>(n).fill(0);
  const d = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    b[i] = system.matrix.get(i, i);
    d[i] = system.rhs.get(i);
    if (i > 0) a[i] = system.matrix.get(i, i - 1);
    if (i < n - 1) c[i] = system.matrix.get(i, i + 1);
  }

  for (let i = 1; i < n; i++) {
    const w = a[i] / b[i - 1];
    b[i] -= w * c[i - 1];
    d[i] -= w * d[i - 1];
  }
  const x = new Array<number>(n).fill(0);
  x[n - 1] = d[n - 1] / b[n - 1];
  for (let i = n - 2; i >= 0; i--) {
    x[i] = (d[i] - c[i] * x[i + 1]) / b[i];
  }
  return x;
}

/** Build a uniform 1D-aligned 3D FV mesh along x in [0, L] with N cells */
function build1DMesh(n: number, length = 1.0, area = 1.0): {
  mesh: FvmMesh3D;
  inletFaceId: number;
  outletFaceId: number;
} {
  const h = length / n;
  const cells: FvmCell3D[] = [];
  const faces: FvmFace3D[] = [];

  for (let i = 0; i < n; i++) {
    cells.push({
      cellId: i,
      volume: h * area,
      centroid: { x: (i + 0.5) * h, y: 0.5, z: 0.5 },
      faceIds: [],
      neighborCellIds: [],
      boundaryFaceIds: [],
      skewness: 0,
      aspectRatio: Math.max(h, 1 / h),
      nonOrthogonalityDeg: 0,
      dx: h,
      dy: 1.0,
      dz: 1.0
    });
  }

  // Left boundary (inlet at x = 0, outward normal = (-1, 0, 0))
  const inletFaceId = faces.length;
  faces.push({
    faceId: inletFaceId,
    area,
    normal: { x: -1, y: 0, z: 0 },
    centroid: { x: 0, y: 0.5, z: 0.5 },
    ownerCellId: 0,
    neighborCellId: -1,
    boundaryType: 'INLET'
  });
  cells[0].faceIds.push(inletFaceId);
  cells[0].boundaryFaceIds.push(inletFaceId);

  // Internal faces between cell i and i+1 (normal pointing +x)
  for (let i = 0; i < n - 1; i++) {
    const fId = faces.length;
    faces.push({
      faceId: fId,
      area,
      normal: { x: 1, y: 0, z: 0 },
      centroid: { x: (i + 1) * h, y: 0.5, z: 0.5 },
      ownerCellId: i,
      neighborCellId: i + 1,
      boundaryType: 'INTERNAL'
    });
    cells[i].faceIds.push(fId);
    cells[i].neighborCellIds.push(i + 1);
    cells[i + 1].faceIds.push(fId);
    cells[i + 1].neighborCellIds.push(i);
  }

  // Right boundary (outlet at x = L, outward normal = (+1, 0, 0))
  const outletFaceId = faces.length;
  faces.push({
    faceId: outletFaceId,
    area,
    normal: { x: 1, y: 0, z: 0 },
    centroid: { x: length, y: 0.5, z: 0.5 },
    ownerCellId: n - 1,
    neighborCellId: -1,
    boundaryType: 'OUTLET'
  });
  cells[n - 1].faceIds.push(outletFaceId);
  cells[n - 1].boundaryFaceIds.push(outletFaceId);

  const mesh: FvmMesh3D = {
    meshId: `mms-1d-${n}`,
    cells,
    faces,
    quality: {
      totalCells: n,
      totalFaces: faces.length,
      totalBoundaryFaces: 2,
      minCellVolume: h * area,
      maxCellVolume: h * area,
      maxSkewness: 0,
      maxAspectRatio: Math.max(h, 1 / h),
      maxNonOrthogonalityDeg: 0,
      hasPositiveVolumes: true,
      hasNonzeroAreas: true,
      isClosedTopology: true,
      isNeighborConsistent: true,
      hasDegenerateCells: false,
      meshQualityStatus: 'EXCELLENT',
      passed: true
    },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: length, y: 1, z: 1 } }
  };

  return { mesh, inletFaceId, outletFaceId };
}

/** Build a genuine 3D structured hexahedral channel/duct mesh with INLET, OUTLET, WALL, and SYMMETRY patches */
function build3DChannelMesh(nx: number, ny: number, length = 2.0, height = 0.2, depth = 0.1): FvmMesh3D {
  const dx = length / nx;
  const dy = height / ny;
  const dz = depth;
  const idx = (i: number, j: number) => j * nx + i;

  const cells: FvmCell3D[] = [];
  const faces: FvmFace3D[] = [];

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      cells.push({
        cellId: idx(i, j),
        volume: dx * dy * dz,
        centroid: { x: (i + 0.5) * dx, y: (j + 0.5) * dy, z: 0.5 * dz },
        faceIds: [],
        neighborCellIds: [],
        boundaryFaceIds: [],
        skewness: 0,
        aspectRatio: Math.max(dx / dy, dy / dx),
        nonOrthogonalityDeg: 0,
        dx,
        dy,
        dz
      });
    }
  }

  const pushFace = (
    owner: number,
    neighbor: number,
    normal: Vector3D,
    area: number,
    centroid: Vector3D,
    boundaryType: FvmFace3D['boundaryType']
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
    if (neighbor === -1) {
      cells[owner].boundaryFaceIds.push(faceId);
    } else {
      cells[owner].neighborCellIds.push(neighbor);
      cells[neighbor].faceIds.push(faceId);
      cells[neighbor].neighborCellIds.push(owner);
    }
  };

  // x-faces (inlet, internal, outlet)
  for (let j = 0; j < ny; j++) {
    const cy = (j + 0.5) * dy;
    const cz = 0.5 * dz;
    const areaX = dy * dz;
    // Inlet at i = 0
    pushFace(idx(0, j), -1, { x: -1, y: 0, z: 0 }, areaX, { x: 0, y: cy, z: cz }, 'INLET');
    // Internal x-faces
    for (let i = 0; i < nx - 1; i++) {
      pushFace(idx(i, j), idx(i + 1, j), { x: 1, y: 0, z: 0 }, areaX, { x: (i + 1) * dx, y: cy, z: cz }, 'INTERNAL');
    }
    // Outlet at i = nx - 1
    pushFace(idx(nx - 1, j), -1, { x: 1, y: 0, z: 0 }, areaX, { x: length, y: cy, z: cz }, 'OUTLET');
  }

  // y-faces (bottom wall, internal, top wall)
  for (let i = 0; i < nx; i++) {
    const cx = (i + 0.5) * dx;
    const cz = 0.5 * dz;
    const areaY = dx * dz;
    // Bottom wall j = 0
    pushFace(idx(i, 0), -1, { x: 0, y: -1, z: 0 }, areaY, { x: cx, y: 0, z: cz }, 'WALL');
    // Internal y-faces
    for (let j = 0; j < ny - 1; j++) {
      pushFace(idx(i, j), idx(i, j + 1), { x: 0, y: 1, z: 0 }, areaY, { x: cx, y: (j + 1) * dy, z: cz }, 'INTERNAL');
    }
    // Top wall j = ny - 1
    pushFace(idx(i, ny - 1), -1, { x: 0, y: 1, z: 0 }, areaY, { x: cx, y: height, z: cz }, 'WALL');
  }

  // z-faces (front/back symmetry)
  const areaZ = dx * dy;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const cx = (i + 0.5) * dx;
      const cy = (j + 0.5) * dy;
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: -1 }, areaZ, { x: cx, y: cy, z: 0 }, 'SYMMETRY');
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: 1 }, areaZ, { x: cx, y: cy, z: dz }, 'SYMMETRY');
    }
  }

  const totalBoundaryFaces = faces.filter(f => f.neighborCellId === -1).length;
  const geomHash = HashUtility.sha256(`channel-${nx}x${ny}-${length}-${height}-${depth}`);

  return {
    meshId: `channel-3d-${nx}x${ny}`,
    cells,
    faces,
    quality: {
      totalCells: nx * ny,
      totalFaces: faces.length,
      totalBoundaryFaces,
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
      sourceGeometryHash: geomHash,
      sourceRevisionHash: 'mms-rev-1',
      bRepHash: geomHash,
      meshHash: HashUtility.sha256(`mesh-${geomHash}`)
    }
  };
}

function errorNorms(computed: number[], exact: number[]): { l2: number; linf: number } {
  let sumSq = 0;
  let maxErr = 0;
  for (let i = 0; i < exact.length; i++) {
    const e = Math.abs(computed[i] - exact[i]);
    sumSq += e * e;
    if (e > maxErr) maxErr = e;
  }
  return {
    l2: Math.sqrt(sumSq / exact.length),
    linf: maxErr
  };
}

describe('SECP-PHASE4-SST-END-TO-END-MANUFACTURED-SOLUTION-AND-CONSERVATION-VERIFICATION-001', () => {
  it('MMS-1: Pure diffusion phi(x)=sin(pi*x) exhibits O(h^2) grid convergence and flux balance', () => {
    const gamma = 0.025;
    const grids = [8, 16, 32, 64];
    const results: { n: number; h: number; l2: number; linf: number; fluxBalanceRel: number }[] = [];

    for (const n of grids) {
      const { mesh, inletFaceId, outletFaceId } = build1DMesh(n, 1.0, 1.0);
      const exact = mesh.cells.map(c => Math.sin(Math.PI * c.centroid.x));
      const source = mesh.cells.map(c => gamma * Math.PI * Math.PI * Math.sin(Math.PI * c.centroid.x));

      const sys = ScalarTransportDiscretizer.assemble(
        mesh,
        {
          phiName: 'mms_diff',
          rho: new Array(n).fill(1.225),
          u: new Array(n).fill({ x: 0, y: 0, z: 0 }),
          gamma: new Array(n).fill(gamma),
          source,
          boundaryValues: { [inletFaceId]: 0.0, [outletFaceId]: 0.0 },
          relaxation: 1.0
        },
        new Array(n).fill(0)
      );

      const sol = solveTridiagonalFromSystem(sys);
      const { l2, linf } = errorNorms(sol, exact);

      // Discrete global flux balance: outflow diffusive flux at x=0 & x=1 must balance integrated source
      const h = 1.0 / n;
      const fluxLeftOut = gamma * (sol[0] - 0.0) / (h / 2);
      const fluxRightOut = gamma * (sol[n - 1] - 0.0) / (h / 2);
      const integratedSource = source.reduce((acc, s) => acc + s * h, 0);
      const fluxBalanceRel = Math.abs((fluxLeftOut + fluxRightOut) - integratedSource) / integratedSource;

      results.push({ n, h, l2, linf, fluxBalanceRel });
      expect(fluxBalanceRel).toBeLessThan(1e-12);
    }

    for (let k = 1; k < results.length; k++) {
      expect(results[k].l2).toBeLessThan(results[k - 1].l2);
      expect(results[k].linf).toBeLessThan(results[k - 1].linf);
      const orderL2 = Math.log2(results[k - 1].l2 / results[k].l2);
      const orderLinf = Math.log2(results[k - 1].linf / results[k].linf);
      expect(orderL2).toBeGreaterThan(1.9);
      expect(orderLinf).toBeGreaterThan(1.9);
    }

    // Cross-check GaussSeidelSolver against exact Thomas oracle on N=16
    const { mesh: m16, inletFaceId: in16, outletFaceId: out16 } = build1DMesh(16, 1.0, 1.0);
    const sys16 = ScalarTransportDiscretizer.assemble(
      m16,
      {
        phiName: 'mms_diff',
        rho: new Array(16).fill(1.225),
        u: new Array(16).fill({ x: 0, y: 0, z: 0 }),
        gamma: new Array(16).fill(gamma),
        source: m16.cells.map(c => gamma * Math.PI * Math.PI * Math.sin(Math.PI * c.centroid.x)),
        boundaryValues: { [in16]: 0.0, [out16]: 0.0 },
        relaxation: 1.0
      },
      new Array(16).fill(0)
    );
    const exactThomas = solveTridiagonalFromSystem(sys16);
    const gsRes = new GaussSeidelSolver().solve(sys16, {
      absoluteTolerance: 1e-13,
      relativeTolerance: 1e-12,
      maxIterations: 5000,
      divergenceThreshold: 1e8,
      stagnationWindow: 100
    });
    expect(gsRes.convergence).toBe(true);
    const gsArr = Array.from({ length: 16 }, (_, i) => gsRes.solution.get(i));
    expect(errorNorms(gsArr, exactThomas).linf).toBeLessThan(1e-9);
  });

  it('MMS-2: Convection-diffusion exact Peclet solution (Pe=5) exhibits O(h) upwind convergence and exact global flux conservation', () => {
    const rho = 1.0;
    const uVel = 1.0;
    const L = 1.0;
    const Pe = 5.0;
    const gamma = (rho * uVel * L) / Pe;
    const denom = Math.exp(Pe) - 1.0;
    const exactFn = (x: number) => (Math.exp(Pe * x / L) - 1.0) / denom;

    const grids = [8, 16, 32, 64, 128];
    const results: { n: number; l2: number; linf: number; fluxErr: number }[] = [];

    for (const n of grids) {
      const { mesh, inletFaceId, outletFaceId } = build1DMesh(n, L, 1.0);
      const exact = mesh.cells.map(c => exactFn(c.centroid.x));
      const h = L / n;

      const sys = ScalarTransportDiscretizer.assemble(
        mesh,
        {
          phiName: 'mms_conv_diff',
          rho: new Array(n).fill(rho),
          u: new Array(n).fill({ x: uVel, y: 0, z: 0 }),
          gamma: new Array(n).fill(gamma),
          source: new Array(n).fill(0),
          boundaryValues: { [inletFaceId]: 0.0, [outletFaceId]: 1.0 },
          includeBoundaryConvection: true,
          relaxation: 1.0
        },
        new Array(n).fill(0)
      );

      const sol = solveTridiagonalFromSystem(sys);
      const { l2, linf } = errorNorms(sol, exact);

      // Global flux conservation: total net flux leaving domain (inlet + outlet) must equal 0
      const jInOutward = -rho * uVel * 0.0 + gamma * (sol[0] - 0.0) / (h / 2);
      const jOutOutward = rho * uVel * sol[n - 1] + gamma * (sol[n - 1] - 1.0) / (h / 2);
      const fluxErr = Math.abs(jInOutward + jOutOutward);

      results.push({ n, l2, linf, fluxErr });
      expect(fluxErr).toBeLessThan(1e-12);
    }

    for (let k = 1; k < results.length; k++) {
      expect(results[k].l2).toBeLessThan(results[k - 1].l2);
      expect(results[k].linf).toBeLessThan(results[k - 1].linf);
    }
    // Verify asymptotic first-order upwind convergence on fine grids (N >= 32, Pe_h <= 0.16)
    const asymptoticOrderL2 = Math.log2(results[3].l2 / results[4].l2);
    const asymptoticOrderLinf = Math.log2(results[3].linf / results[4].linf);
    expect(asymptoticOrderL2).toBeGreaterThan(0.9);
    expect(asymptoticOrderL2).toBeLessThan(1.15);
    expect(asymptoticOrderLinf).toBeGreaterThan(0.9);
    expect(asymptoticOrderLinf).toBeLessThan(1.15);
  });

  it('MMS-3: Coupled reaction-convection-diffusion with Patankar implicit negative sink Sp < 0 converges cleanly', () => {
    const rho = 1.225;
    const uVel = 0.4;
    const gamma = 0.1;
    const omega = 12.0;
    const sp = -SstKomegaConstants.betaStar * rho * omega; // Negative linearized SST k-equation sink

    const grids = [8, 16, 32, 64];
    const errors: number[] = [];

    for (const n of grids) {
      const { mesh, inletFaceId, outletFaceId } = build1DMesh(n, 1.0, 1.0);
      const phiFn = (x: number) => 1.0 + 0.5 * Math.sin(Math.PI * x);
      const dphiFn = (x: number) => 0.5 * Math.PI * Math.cos(Math.PI * x);
      const d2phiFn = (x: number) => -0.5 * Math.PI * Math.PI * Math.sin(Math.PI * x);

      const exact = mesh.cells.map(c => phiFn(c.centroid.x));
      // Steady PDE: rho*u*phi' - gamma*phi'' = Sc + Sp*phi  =>  Sc = rho*u*phi' - gamma*phi'' - Sp*phi
      const sc = mesh.cells.map(c => rho * uVel * dphiFn(c.centroid.x) - gamma * d2phiFn(c.centroid.x) - sp * phiFn(c.centroid.x));

      const sys = ScalarTransportDiscretizer.assemble(
        mesh,
        {
          phiName: 'mms_k_sink',
          rho: new Array(n).fill(rho),
          u: new Array(n).fill({ x: uVel, y: 0, z: 0 }),
          gamma: new Array(n).fill(gamma),
          source: sc,
          sourceLinear: new Array(n).fill(sp),
          boundaryValues: { [inletFaceId]: 1.0, [outletFaceId]: 1.0 },
          includeBoundaryConvection: true,
          relaxation: 1.0
        },
        new Array(n).fill(0.5)
      );

      // Verify M-matrix strict diagonal dominance
      for (let i = 0; i < n; i++) {
        const diag = sys.matrix.get(i, i);
        let offSum = 0;
        sys.matrix.rowAccess(i).forEach((val, j) => {
          if (i !== j) {
            expect(val).toBeLessThanOrEqual(0);
            offSum += Math.abs(val);
          }
        });
        expect(diag).toBeGreaterThan(offSum);
      }

      const sol = solveTridiagonalFromSystem(sys);
      for (const val of sol) expect(val).toBeGreaterThan(0);
      errors.push(errorNorms(sol, exact).l2);
    }

    expect(errors[1]).toBeLessThan(errors[0]);
    expect(errors[2]).toBeLessThan(errors[1]);
    expect(errors[3]).toBeLessThan(errors[2]);
    expect(Math.log2(errors[2] / errors[3])).toBeGreaterThan(0.9);
  });

  it('END-TO-END-4: Fvm3DNavierStokesSolver rejects omitted INLET u_bc, runs SST_K_OMEGA with bcSpec, and ConservationEnforcementEngine computes real viscous forces', () => {
    const mesh = build3DChannelMesh(8, 4, 2.0, 0.2, 0.1);
    const fluid = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };

    // 1. Fail-closed: omitting both face.u_bc and BoundaryConditionSpec3D must throw instead of silently choking inlet to 0 m/s
    expect(() =>
      Fvm3DNavierStokesSolver.solve(
        mesh,
        fluid,
        {
          maxIterations: 5,
          continuityTol: 1e-4,
          momentumTol: 1e-4,
          underRelaxationVelocity: 0.5,
          underRelaxationPressure: 0.2,
          useTurbulenceModel: true,
          turbulenceScheme: 'SST_K_OMEGA',
          upwindScheme: 'FIRST_ORDER_UPWIND'
        },
        0.2,
        2.0
      )
    ).toThrow(/MISSING_INLET_BOUNDARY_VELOCITY/);

    // 2. Explicit inlet/outlet boundary conditions run cleanly and converge genuinely
    const solution = Fvm3DNavierStokesSolver.solve(
      mesh,
      fluid,
      {
        inletVelocityMS: { x: 2.0, y: 0.0, z: 0.0 },
        outletPressurePa: 0.0,
        wallTurbulenceIntensity: 5.0
      } as any,
      {
        maxIterations: 150,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        underRelaxationTurbulentViscosity: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: 'FIRST_ORDER_UPWIND'
      } as any
    );

    const n = mesh.cells.length;
    expect(solution.velocity.u.length).toBe(n);
    expect(solution.turbulence).toBeDefined();
    const turb = solution.turbulence!;
    expect(turb.k.length).toBe(n);
    expect(turb.omega!.length).toBe(n);
    expect(turb.nut.length).toBe(n);

    for (let c = 0; c < n; c++) {
      expect(Number.isFinite(solution.velocity.u[c])).toBe(true);
      expect(Number.isFinite(turb.k[c])).toBe(true);
      expect(Number.isFinite(turb.omega![c])).toBe(true);
      expect(Number.isFinite(turb.nut[c])).toBe(true);
      expect(turb.k[c]).toBeGreaterThan(0);
      expect(turb.omega![c]).toBeGreaterThan(0);
      expect(turb.nut[c]).toBeGreaterThanOrEqual(0);
    }

    expect(solution.converged).toBe(true);
    expect(solution.convergenceAudit?.turbulence?.sstAssemblyCount).toBeGreaterThan(0);
    expect(solution.convergenceAudit?.turbulence?.kSolveCount).toBeGreaterThan(0);
    expect(solution.convergenceAudit?.turbulence?.omegaSolveCount).toBeGreaterThan(0);
    expect(solution.convergenceAudit?.turbulence?.nuTUpdateCount).toBeGreaterThan(0);

    // Evaluate cell-level continuity defects and pass to ConservationEnforcementEngine with mu_eff = mu + nut
    const massResiduals = new Array<number>(n).fill(0);
    for (const face of mesh.faces) {
      const o = face.ownerCellId;
      const nb = face.neighborCellId;
      const ux = nb === -1 ? (face.u_bc ?? solution.velocity.u[o]) : 0.5 * (solution.velocity.u[o] + solution.velocity.u[nb]);
      const uy = nb === -1 ? (face.v_bc ?? solution.velocity.v[o]) : 0.5 * (solution.velocity.v[o] + solution.velocity.v[nb]);
      const uz = nb === -1 ? (face.w_bc ?? solution.velocity.w[o]) : 0.5 * (solution.velocity.w[o] + solution.velocity.w[nb]);
      const mdot = fluid.densityKgM3 * (ux * face.normal.x + uy * face.normal.y + uz * face.normal.z) * face.area;
      massResiduals[o] += mdot;
      if (nb !== -1) massResiduals[nb] -= mdot;
    }

    const muEff = turb.nut.map(nt => fluid.viscosityPaS + nt);
    const enforcer = new ConservationEnforcementEngine();
    const enforcement = enforcer.evaluateIteration(
      solution.totalIterations,
      mesh,
      solution.velocity.u,
      solution.velocity.v,
      solution.velocity.w,
      solution.pressure,
      massResiduals,
      fluid.densityKgM3,
      fluid.viscosityPaS,
      0.01,
      0.5,
      0.5,
      0.2,
      muEff
    );
    const hist = enforcer.getTelemetry().getHistory()[0];
    expect(hist.mass.passed).toBe(true);
    expect(hist.mass.relativeMassError).toBeLessThan(0.01);
    expect(hist.momentum.mx.viscousForceN).toBeLessThan(0);
    expect(hist.energy.viscousDissipationW).toBeGreaterThan(0);
    expect(['ACCEPT', 'REJECT']).toContain(enforcement.decision);
  });

  it('CROSS-DIFF-5: Live grad_k and grad_omega activate CD_komega and affect F1 blending', () => {
    const model = new SstKomegaModel(SstKomegaConstants);
    const material = { density: 1.225, viscosity: 1.789e-5, isConstant: true };
    const mesh: CFDMesh3D = {
      meshId: 'cd-mesh',
      cells: [{ id: 0, volume: 1.0, center: [0, 0.5, 0] }],
      faces: [{ id: 0, area: 1.0, normal: [0, -1, 0], ownerCellId: 0, neighborCellId: null, isBoundary: true, center: [0, 0, 0], boundaryType: BoundaryType.WALL }]
    };

    const base = model.initialize(mesh, { meanVelocity: [[5, 0, 0]] } as any, material, { initialK: 0.5, initialOmega: 10.0 });
    const zeroGradEval = model.evaluate(
      { ...base, gradients: { grad_U: [[[0, 20, 0], [0, 0, 0], [0, 0, 0]]], grad_k: [[0, 0, 0]], grad_omega: [[0, 0, 0]] } },
      undefined,
      material
    );
    const activeGradEval = model.evaluate(
      { ...base, gradients: { grad_U: [[[0, 20, 0], [0, 0, 0], [0, 0, 0]]], grad_k: [[0, 2.5, 0]], grad_omega: [[0, 80.0, 0]] } },
      undefined,
      material
    );

    const cdZero = (zeroGradEval.diagnostics.crossDiffusion as number[])[0];
    const cdActive = (activeGradEval.diagnostics.crossDiffusion as number[])[0];
    const f1Zero = (zeroGradEval.diagnostics.F1 as number[])[0];
    const f1Active = (activeGradEval.diagnostics.F1 as number[])[0];

    expect(cdZero).toBe(0);
    expect(cdActive).toBeGreaterThan(0);
    expect(f1Active).toBeLessThan(f1Zero);
    expect(activeGradEval.stateHash).not.toBe(zeroGradEval.stateHash);
  });

  it('WALL-SENSITIVITY-6: SstWallDistance ignores non-wall boundaries, uses exact face.center, omega_wall scales as 1/y1^2, and SstYPlus supports low viscosity & tau_w', () => {
    const mesh: CFDMesh3D = {
      meshId: 'wall-dist-check',
      cells: [
        { id: 0, volume: 0.01, center: [0.05, 0.025, 0] },
        { id: 1, volume: 0.01, center: [0.05, 0.075, 0] }
      ],
      faces: [
        // Inlet is MUCH closer to cell 1 than the wall, so it MUST be ignored!
        { id: 0, area: 0.05, normal: [-1, 0, 0], ownerCellId: 1, neighborCellId: null, isBoundary: true, center: [0.04, 0.075, 0], boundaryType: BoundaryType.INLET },
        // Exact bottom wall at y = 0
        { id: 1, area: 0.1, normal: [0, -1, 0], ownerCellId: 0, neighborCellId: null, isBoundary: true, center: [0.05, 0.0, 0], boundaryType: BoundaryType.WALL }
      ]
    };

    const y = SstWallDistance.compute(mesh);
    expect(y[0]).toBeCloseTo(0.025, 12);
    expect(y[1]).toBeCloseTo(0.075, 12);

    // Wall omega BC scaling: halving y1 quadruples omega_wall
    const rho = 1.225;
    const mu = 1.789e-5;
    const nu = mu / rho;
    const y1Set = [0.02, 0.01, 0.005, 0.0025];
    const omegaWalls: number[] = [];

    for (const y1 of y1Set) {
      const m = build1DMesh(1, 2 * y1, 1.0);
      // Mark face 0 as WALL so omega wall BC applies
      m.mesh.faces[0].boundaryType = 'WALL';
      m.mesh.faces[1].boundaryType = 'OUTLET';
      const gammaVal = 1.0;
      const sys = ScalarTransportDiscretizer.assemble(
        m.mesh,
        {
          phiName: 'omega',
          rho: [rho],
          u: [{ x: 0, y: 0, z: 0 }],
          gamma: [gammaVal],
          laminarViscosity: [mu],
          source: [0],
          relaxation: 1.0
        },
        [10.0]
      );
      // Extract implied omega_wall from RHS: WALL face uses molecular mu (nut|_wall=0), OUTLET uses gammaVal
      const diffFluxWall = mu / y1;
      const diffFluxOutlet = gammaVal / y1;
      const impliedOmegaWall = (sys.rhs.get(0) - diffFluxOutlet * 10.0) / diffFluxWall;
      const analyticalOmegaWall = (60.0 * nu) / (0.075 * y1 * y1);
      expect(impliedOmegaWall).toBeCloseTo(analyticalOmegaWall, 4);
      omegaWalls.push(impliedOmegaWall);
    }

    for (let k = 1; k < omegaWalls.length; k++) {
      expect(omegaWalls[k] / omegaWalls[k - 1]).toBeCloseTo(4.0, 8);
    }

    // SstYPlus: low-viscosity accuracy (no 1e-6 clamp) & exact tau_w support
    const ypLowMu = SstYPlus.compute([0.001], [[1, 0, 0]], 1.0, 5e-7);
    expect(ypLowMu[0]).toBeCloseTo((1.0 * 0.001 * 0.05) / 5e-7, 8);

    const tauW = 0.09; // Pa => u_tau = sqrt(0.09 / 1.0) = 0.3
    const ypTauW = SstYPlus.compute([0.001], [[10, 0, 0]], 1.0, 1e-5, [tauW]);
    expect(ypTauW[0]).toBeCloseTo((1.0 * 0.001 * 0.3) / 1e-5, 10);
  });

  it('MULTI-FLUID-7: Menter (2003) oracle matches SstKomegaModel across air, water, rarefied gas, and heavy oil', () => {
    const fluids = [
      { name: 'RarefiedGas', density: 0.01, viscosity: 1.5e-5 },
      { name: 'Air', density: 1.225, viscosity: 1.789e-5 },
      { name: 'Water', density: 998.2, viscosity: 1.002e-3 },
      { name: 'HeavyOil', density: 890.0, viscosity: 0.1 }
    ];

    const model = new SstKomegaModel(SstKomegaConstants);
    const kVal = 0.25;
    const oVal = 15.0;
    const yVal = 0.05;
    const dUdy = 25.0;
    const gradK: [number, number, number] = [0, 1.2, 0];
    const gradOmega: [number, number, number] = [0, 30.0, 0];

    for (const f of fluids) {
      const nu = f.viscosity / f.density;
      const S = Math.abs(dUdy);
      const gkgo = gradK[1] * gradOmega[1];
      const CD = Math.max((2 * f.density * SstKomegaConstants.sigmaOmega2 * gkgo) / oVal, 1e-10);
      const arg1 = Math.min(
        Math.max(Math.sqrt(kVal) / (SstKomegaConstants.betaStar * oVal * yVal), (500 * nu) / (yVal * yVal * oVal)),
        (4 * f.density * SstKomegaConstants.sigmaOmega2 * kVal) / (CD * yVal * yVal)
      );
      const f1Ref = Math.tanh(Math.pow(arg1, 4));
      const arg2 = Math.max((2 * Math.sqrt(kVal)) / (SstKomegaConstants.betaStar * oVal * yVal), (500 * nu) / (yVal * yVal * oVal));
      const f2Ref = Math.tanh(Math.pow(arg2, 2));
      const mutRef = (SstKomegaConstants.a1 * f.density * kVal) / Math.max(SstKomegaConstants.a1 * oVal, S * f2Ref);
      const pkRef = Math.min(mutRef * S * S, 10 * SstKomegaConstants.betaStar * f.density * kVal * oVal);
      const dkRef = SstKomegaConstants.betaStar * f.density * kVal * oVal;
      const rxyRef = -mutRef * dUdy;

      const state = model.evaluate(
        {
          modelIdentity: model.getIdentity(),
          fields: { k: [kVal], omega: [oVal] },
          gradients: { grad_U: [[[0, dUdy, 0], [0, 0, 0], [0, 0, 0]]], grad_k: [gradK], grad_omega: [gradOmega] },
          production: [0],
          dissipation: [0],
          turbulentViscosity: [0],
          wallDistance: [yVal],
          validity: true,
          diagnostics: {},
          stateHash: 'oracle'
        },
        undefined,
        f
      );

      expect(state.validity).toBe(true);
      expect((state.diagnostics.F1 as number[])[0]).toBeCloseTo(f1Ref, 12);
      expect((state.diagnostics.F2 as number[])[0]).toBeCloseTo(f2Ref, 12);
      expect(state.turbulentViscosity[0]).toBeCloseTo(mutRef, 11);
      expect(state.production[0]).toBeCloseTo(pkRef, 11);
      expect(state.dissipation[0]).toBeCloseTo(dkRef, 11);
      expect(state.reynoldsStress!.Rxy[0]).toBeCloseTo(rxyRef, 11);
    }
  });

  it('REALIZABILITY-SWEEP-8: Characterizes SST linear Boussinesq realizability boundary honestly across shear and plane extension', () => {
    const model = new SstKomegaModel(SstKomegaConstants);
    const material = { density: 1.225, viscosity: 1.789e-5, isConstant: true };
    const kVal = 1.0;
    const oVal = 10.0;
    const yVal = 0.05;

    // 1. Simple shear with Bradshaw limiter active stays realizable across wide S*k/omega sweep
    for (const eta of [0.5, 1.0, 2.0, 5.0, 10.0, 50.0]) {
      const dUdy = (eta * oVal) / kVal;
      const st = model.evaluate(
        {
          modelIdentity: model.getIdentity(),
          fields: { k: [kVal], omega: [oVal] },
          gradients: { grad_U: [[[0, dUdy, 0], [0, 0, 0], [0, 0, 0]]], grad_k: [[0, 0, 0]], grad_omega: [[0, 0, 0]] },
          production: [0],
          dissipation: [0],
          turbulentViscosity: [0],
          wallDistance: [yVal],
          validity: true,
          diagnostics: {},
          stateHash: 'shear-sweep'
        },
        undefined,
        material
      );
      const rz = RealizabilityChecker.check(st);
      // Bradshaw limiter bounds |Rxy| <= a1 * rho * k = 0.31 * rho * k < (2/3) * rho * k!
      expect(rz.realizable).toBe(true);
    }

    // 2. Plane extension (du/dx = +a, dv/dy = -a) at high strain:
    //    Linear Boussinesq gives Rxx = (2/3)*rho*k - 2*mu_t*a; with S = 2*a and mu_t = a1*rho*k / (S*F2) =>
    //    2*mu_t*a = a1*rho*k / F2. When F2 < 1.5*a1 = 0.465 (e.g. far from wall with low F2), Rxx can turn negative!
    const stFarWallExt = model.evaluate(
      {
        modelIdentity: model.getIdentity(),
        fields: { k: [1.0], omega: [100.0] },
        gradients: { grad_U: [[[500, 0, 0], [0, -500, 0], [0, 0, 0]]], grad_k: [[0, 0, 0]], grad_omega: [[0, 0, 0]] },
        production: [0],
        dissipation: [0],
        turbulentViscosity: [0],
        wallDistance: [10.0], // Far from wall => small F2
        validity: true,
        diagnostics: {},
        stateHash: 'ext-far-wall'
      },
      undefined,
      material
    );
    const rzExt = RealizabilityChecker.check(stFarWallExt);
    expect(stFarWallExt.reynoldsStress!.Rxx[0]).toBeLessThan(0);
    expect(rzExt.realizable).toBe(false);
    expect(stFarWallExt.diagnostics.reynoldsStressRealizable).toBe(0);
  });

  it('GOVERNANCE-9: Evidence and HardAcceptanceGate064 remain honest (productionCapable=false, verdict=UNPROVEN)', async () => {
    const model = new SstKomegaModel();
    const mesh: CFDMesh3D = {
      meshId: 'gov-mesh',
      cells: [{ id: 0, volume: 1.0, center: [0.5, 0.5, 0] }],
      faces: [{ id: 0, area: 1.0, normal: [0, -1, 0], ownerCellId: 0, neighborCellId: null, isBoundary: true, center: [0.5, 0, 0], boundaryType: BoundaryType.WALL }]
    };
    const mat = { density: 1.225, viscosity: 1.789e-5, isConstant: true };
    const init = model.initialize(mesh, { meanVelocity: [[2, 0, 0]] } as any, mat, { initialK: 0.1, initialOmega: 10 });
    const ev = model.evidence(model.evaluate(
      { ...init, gradients: { grad_U: [[[0, 10, 0], [0, 0, 0], [0, 0, 0]]], grad_k: [[0, 0, 0]], grad_omega: [[0, 0, 0]] } },
      undefined,
      mat
    ));
    expect(ev.capabilityStatus).toBe('IMPLEMENTED_UNPROVEN');
    expect(ev.verdict).toBe('UNPROVEN');
    expect(ev.failureCodes).toContain('EXTERNAL_CFD_BENCHMARK_UNVERIFIED');

    const gate64 = await HardAcceptanceGate064.evaluate();
    expect(gate64.passed).toBe(true);
    expect(gate64.productionCapable).toBe(false);
    expect(gate64.modelStatus).toBe('IMPLEMENTED');
  });
});
