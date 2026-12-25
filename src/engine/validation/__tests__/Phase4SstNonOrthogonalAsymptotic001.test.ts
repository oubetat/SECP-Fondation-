/**
 * SECP-PHASE4-SST-NONORTHOGONAL-DIFFUSION-AND-ASYMPTOTIC-GRID-QUALIFICATION-001
 *
 * Adversarial & regression test suite verifying:
 *   NOA-1: Exact linear reproduction (theta = 0, 15, 30, 45 deg), orthogonal bit-for-bit identity,
 *          and machine-precision internal-face cross-diffusion conservation.
 *   NOA-2: Smooth 2D non-orthogonal MMS convergence (ON recovers O(h^2); OFF stalls at O(1)).
 *   NOA-3: Nonuniform stretched skewed mesh (theta = 30 deg, R = 4) and gradient-angle sensitivity.
 *   NOA-4: Diffusion-dominated (Pe = 0.01) & convection-dominated (Pe = 100) transport on skewed
 *          meshes with mixed Dirichlet/Neumann BCs and exact internal-face conservation.
 *   NOA-5: Fail-closed rejections for inverted faces, theta > 85 deg, degenerate faces, invalid
 *          unit normals, non-finite coordinates, and unmasked MAX_ITERATIONS_REACHED non-convergence.
 *   NOA-6: Live SST 32x32 convergence regression under IC(0)-PCG (100% Poisson relRes < 1e-8) for
 *          both FIRST_ORDER_UPWIND (default) and BOUNDED_SECOND_ORDER_TVD, with exact wall-shear
 *          parity, ACCEPT conservation, exact inletK TKE budget, and complete final telemetry.
 */

import { describe, it, expect } from 'vitest';
import { FvmMesh3D, FvmCell3D, FvmFace3D, Vector3D, BoundaryType3D } from '../../cfd3d/Fvm3DTypes';
import { HashUtility } from '../../cfd3d/HashUtility';
import {
  decomposeInternalFaceDiffusionGeometry,
  decomposeBoundaryFaceDiffusionGeometry,
  MAX_SUPPORTED_NON_ORTHOGONALITY_DEG
} from '../../cfd3d/fvm/NonOrthogonalDiffusion';
import { ScalarTransportDiscretizer } from '../../cfd3d/fvm/ScalarTransportDiscretizer';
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

const air = {
  densityKgM3: 1.225,
  viscosityPaS: 1.7894e-5,
  specificHeatJkgK: 1005,
  thermalConductivityWmK: 0.0242,
  isIncompressible: true
};

function buildSkewedHexMesh2D(
  nx: number,
  ny: number,
  thetaDeg: number,
  Lx = 1.0,
  Ly = 1.0,
  stretchX = 1.0
): FvmMesh3D {
  const tanT = Math.tan((thetaDeg * Math.PI) / 180);
  const cosT = Math.cos((thetaDeg * Math.PI) / 180);
  const sinT = Math.sin((thetaDeg * Math.PI) / 180);
  const secT = 1.0 / cosT;

  const xiNodes: number[] = [0];
  if (Math.abs(stretchX - 1.0) < 1e-12) {
    for (let i = 1; i <= nx; i++) xiNodes.push((i / nx) * Lx);
  } else {
    const r = Math.pow(stretchX, 1.0 / (nx - 1));
    const w: number[] = [];
    let s = 0;
    for (let i = 0; i < nx; i++) {
      const wi = Math.pow(r, i);
      w.push(wi);
      s += wi;
    }
    for (let i = 0; i < nx; i++) xiNodes.push(xiNodes[i] + (w[i] / s) * Lx);
  }
  const etaNodes: number[] = [];
  for (let j = 0; j <= ny; j++) etaNodes.push((j / ny) * Ly);

  const pt = (xi: number, eta: number, z: number): Vector3D => ({
    x: xi + eta * tanT,
    y: eta,
    z
  });

  const idx = (i: number, j: number) => j * nx + i;
  const cells: FvmCell3D[] = [];
  const faces: FvmFace3D[] = [];
  let fid = 0;

  for (let j = 0; j < ny; j++) {
    const dy = etaNodes[j + 1] - etaNodes[j];
    const etaC = 0.5 * (etaNodes[j] + etaNodes[j + 1]);
    for (let i = 0; i < nx; i++) {
      const dx = xiNodes[i + 1] - xiNodes[i];
      const xiC = 0.5 * (xiNodes[i] + xiNodes[i + 1]);
      cells.push({
        cellId: idx(i, j),
        volume: dx * dy,
        centroid: pt(xiC, etaC, 0.5),
        faceIds: [],
        neighborCellIds: [],
        boundaryFaceIds: [],
        skewness: 0,
        aspectRatio: Math.max(dx / dy, dy / dx),
        nonOrthogonalityDeg: Math.abs(thetaDeg)
      });
    }
  }

  const nPlusXi: Vector3D = { x: cosT, y: -sinT, z: 0 };
  const nMinusXi: Vector3D = { x: -cosT, y: sinT, z: 0 };

  for (let j = 0; j < ny; j++) {
    const dy = etaNodes[j + 1] - etaNodes[j];
    const etaC = 0.5 * (etaNodes[j] + etaNodes[j + 1]);
    for (let i = 0; i <= nx; i++) {
      const area = dy * secT;
      const fc = pt(xiNodes[i], etaC, 0.5);
      const f = fid++;
      if (i === 0) {
        faces.push({ faceId: f, area, normal: nMinusXi, centroid: fc, ownerCellId: idx(0, j), neighborCellId: -1, boundaryType: 'INLET' });
        cells[idx(0, j)].faceIds.push(f);
        cells[idx(0, j)].boundaryFaceIds.push(f);
      } else if (i === nx) {
        faces.push({ faceId: f, area, normal: nPlusXi, centroid: fc, ownerCellId: idx(nx - 1, j), neighborCellId: -1, boundaryType: 'OUTLET' });
        cells[idx(nx - 1, j)].faceIds.push(f);
        cells[idx(nx - 1, j)].boundaryFaceIds.push(f);
      } else {
        const o = idx(i - 1, j), nb = idx(i, j);
        faces.push({ faceId: f, area, normal: nPlusXi, centroid: fc, ownerCellId: o, neighborCellId: nb, boundaryType: 'INTERNAL' });
        cells[o].faceIds.push(f); cells[o].neighborCellIds.push(nb);
        cells[nb].faceIds.push(f); cells[nb].neighborCellIds.push(o);
      }
    }
  }

  for (let i = 0; i < nx; i++) {
    const dx = xiNodes[i + 1] - xiNodes[i];
    const xiC = 0.5 * (xiNodes[i] + xiNodes[i + 1]);
    for (let j = 0; j <= ny; j++) {
      const fc = pt(xiC, etaNodes[j], 0.5);
      const f = fid++;
      if (j === 0) {
        faces.push({ faceId: f, area: dx, normal: { x: 0, y: -1, z: 0 }, centroid: fc, ownerCellId: idx(i, 0), neighborCellId: -1, boundaryType: 'WALL' });
        cells[idx(i, 0)].faceIds.push(f);
        cells[idx(i, 0)].boundaryFaceIds.push(f);
      } else if (j === ny) {
        faces.push({ faceId: f, area: dx, normal: { x: 0, y: 1, z: 0 }, centroid: fc, ownerCellId: idx(i, ny - 1), neighborCellId: -1, boundaryType: 'WALL' });
        cells[idx(i, ny - 1)].faceIds.push(f);
        cells[idx(i, ny - 1)].boundaryFaceIds.push(f);
      } else {
        const o = idx(i, j - 1), nb = idx(i, j);
        faces.push({ faceId: f, area: dx, normal: { x: 0, y: 1, z: 0 }, centroid: fc, ownerCellId: o, neighborCellId: nb, boundaryType: 'INTERNAL' });
        cells[o].faceIds.push(f); cells[o].neighborCellIds.push(nb);
        cells[nb].faceIds.push(f); cells[nb].neighborCellIds.push(o);
      }
    }
  }

  for (let j = 0; j < ny; j++) {
    const dy = etaNodes[j + 1] - etaNodes[j];
    const etaC = 0.5 * (etaNodes[j] + etaNodes[j + 1]);
    for (let i = 0; i < nx; i++) {
      const dx = xiNodes[i + 1] - xiNodes[i];
      const xiC = 0.5 * (xiNodes[i] + xiNodes[i + 1]);
      const c = idx(i, j);
      for (const z of [0, 1]) {
        const f = fid++;
        faces.push({
          faceId: f, area: dx * dy,
          normal: { x: 0, y: 0, z: z === 0 ? -1 : 1 },
          centroid: pt(xiC, etaC, z),
          ownerCellId: c, neighborCellId: -1, boundaryType: 'SYMMETRY'
        });
        cells[c].faceIds.push(f);
        cells[c].boundaryFaceIds.push(f);
      }
    }
  }

  const gh = HashUtility.sha256(`noa-skew-${nx}x${ny}-${thetaDeg}-${stretchX}`);
  return {
    meshId: `noa-skew-${nx}x${ny}-t${thetaDeg}-s${stretchX}`,
    cells,
    faces,
    boundingBox: { min: { x: Ly * Math.min(0, tanT), y: 0, z: 0 }, max: { x: Lx + Ly * Math.max(0, tanT), y: Ly, z: 1 } },
    quality: {
      totalCells: cells.length,
      totalFaces: faces.length,
      totalBoundaryFaces: faces.filter(f => f.neighborCellId === -1).length,
      minCellVolume: Math.min(...cells.map(c => c.volume)),
      maxCellVolume: Math.max(...cells.map(c => c.volume)),
      maxSkewness: 0,
      maxAspectRatio: Math.max(...cells.map(c => c.aspectRatio)),
      maxNonOrthogonalityDeg: Math.abs(thetaDeg),
      hasPositiveVolumes: true,
      hasNonzeroAreas: true,
      isClosedTopology: true,
      isNeighborConsistent: true,
      hasDegenerateCells: false,
      meshQualityStatus: Math.abs(thetaDeg) <= 45 ? 'ACCEPTABLE' : 'DEGENERATE',
      passed: true
    },
    provenance: {
      sourceGeometryHash: gh,
      sourceRevisionHash: 'noa-001',
      bRepHash: gh,
      meshHash: HashUtility.sha256(`m-${gh}`)
    }
  };
}

function buildDuctMesh(nx: number, ny: number, L: number, H: number, W: number, spanBC: BoundaryType3D = 'SYMMETRY'): FvmMesh3D {
  const dx = L / nx, dy = H / ny, dz = W;
  const idx = (i: number, j: number) => j * nx + i;
  const cells: FvmCell3D[] = [];
  const faces: FvmFace3D[] = [];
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
  const pf = (o: number, nb: number, normal: Vector3D, area: number, centroid: Vector3D, boundaryType: BoundaryType3D) => {
    const faceId = faces.length;
    faces.push({
      faceId, area, normal, centroid, ownerCellId: o, neighborCellId: nb, boundaryType,
      ...(boundaryType === 'WALL' ? { u_bc: 0, v_bc: 0, w_bc: 0 } : {})
    });
    cells[o].faceIds.push(faceId);
    if (nb === -1) cells[o].boundaryFaceIds.push(faceId);
    else {
      cells[o].neighborCellIds.push(nb);
      cells[nb].faceIds.push(faceId);
      cells[nb].neighborCellIds.push(o);
    }
  };
  for (let j = 0; j < ny; j++) {
    const cy = (j + 0.5) * dy, cz = 0.5 * dz;
    pf(idx(0, j), -1, { x: -1, y: 0, z: 0 }, dy * dz, { x: 0, y: cy, z: cz }, 'INLET');
    for (let i = 0; i < nx - 1; i++) pf(idx(i, j), idx(i + 1, j), { x: 1, y: 0, z: 0 }, dy * dz, { x: (i + 1) * dx, y: cy, z: cz }, 'INTERNAL');
    pf(idx(nx - 1, j), -1, { x: 1, y: 0, z: 0 }, dy * dz, { x: L, y: cy, z: cz }, 'OUTLET');
  }
  for (let i = 0; i < nx; i++) {
    const cx = (i + 0.5) * dx, cz = 0.5 * dz;
    pf(idx(i, 0), -1, { x: 0, y: -1, z: 0 }, dx * dz, { x: cx, y: 0, z: cz }, 'WALL');
    for (let j = 0; j < ny - 1; j++) pf(idx(i, j), idx(i, j + 1), { x: 0, y: 1, z: 0 }, dx * dz, { x: cx, y: (j + 1) * dy, z: cz }, 'INTERNAL');
    pf(idx(i, ny - 1), -1, { x: 0, y: 1, z: 0 }, dx * dz, { x: cx, y: H, z: cz }, 'WALL');
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const cx = (i + 0.5) * dx, cy = (j + 0.5) * dy;
      pf(idx(i, j), -1, { x: 0, y: 0, z: -1 }, dx * dy, { x: cx, y: cy, z: 0 }, spanBC);
      pf(idx(i, j), -1, { x: 0, y: 0, z: 1 }, dx * dy, { x: cx, y: cy, z: dz }, spanBC);
    }
  }
  const gh = HashUtility.sha256(`noa-duct-${nx}x${ny}-${L}-${H}-${W}-${spanBC}`);
  return {
    meshId: `noa-duct-${nx}x${ny}`,
    cells, faces,
    quality: {
      totalCells: nx * ny, totalFaces: faces.length,
      totalBoundaryFaces: faces.filter(f => f.neighborCellId === -1).length,
      minCellVolume: dx * dy * dz, maxCellVolume: dx * dy * dz,
      maxSkewness: 0, maxAspectRatio: Math.max(dx / dy, dy / dx),
      maxNonOrthogonalityDeg: 0, hasPositiveVolumes: true, hasNonzeroAreas: true,
      isClosedTopology: true, isNeighborConsistent: true, hasDegenerateCells: false,
      meshQualityStatus: 'EXCELLENT', passed: true
    },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: L, y: H, z: dz } },
    provenance: {
      sourceGeometryHash: gh, sourceRevisionHash: 'noa-001',
      bRepHash: gh, meshHash: HashUtility.sha256(`m-${gh}`)
    }
  };
}

function solvePureDiffusion(
  mesh: FvmMesh3D,
  phiExact: (p: Vector3D) => number,
  sourceFn: (p: Vector3D) => number,
  enableNonOrth: boolean,
  maxDeferred = 120,
  gammaVal = 1.0
) {
  const n = mesh.cells.length;
  const bcVals: Record<number, number> = {};
  const bcTypes: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'> = {};
  for (const f of mesh.faces) {
    if (f.neighborCellId === -1) {
      if (f.boundaryType === 'SYMMETRY') bcTypes[f.faceId] = 'NEUMANN_ZERO';
      else { bcTypes[f.faceId] = 'DIRICHLET'; bcVals[f.faceId] = phiExact(f.centroid); }
    }
  }
  const rho = new Array(n).fill(1.0);
  const u = Array.from({ length: n }, () => ({ x: 0, y: 0, z: 0 }));
  const gamma = new Array(n).fill(gammaVal);
  const source = mesh.cells.map(c => sourceFn(c.centroid));
  let phi = new Array(n).fill(0.0);
  let lastDiag: any = null;
  const direct = new DirectSolver();

  for (let it = 1; it <= maxDeferred; it++) {
    const { system, diagnostics } = ScalarTransportDiscretizer.assembleWithDiagnostics(
      mesh,
      {
        phiName: 'mms',
        rho, u, gamma, source,
        boundaryValues: bcVals,
        boundaryConditionTypes: bcTypes,
        enableNonOrthogonalCorrection: enableNonOrth,
        relaxation: 1.0
      },
      phi
    );
    lastDiag = diagnostics;
    const next = direct.solve(system, {
      maxIterations: 1, absoluteTolerance: 1e-14, relativeTolerance: 1e-14,
      divergenceThreshold: 1e12, stagnationWindow: 5
    }).solution.toArray();
    let maxD = 0;
    for (let i = 0; i < n; i++) maxD = Math.max(maxD, Math.abs(next[i] - phi[i]));
    phi = Array.from(next);
    if (maxD < 1e-12) break;
  }

  let l2 = 0, linf = 0;
  for (let i = 0; i < n; i++) {
    const e = Math.abs(phi[i] - phiExact(mesh.cells[i].centroid));
    l2 += e * e;
    linf = Math.max(linf, e);
  }
  return { l2: Math.sqrt(l2 / n), linf, diagnostics: lastDiag };
}

describe('SECP-PHASE4-SST-NONORTHOGONAL-DIFFUSION-AND-ASYMPTOTIC-GRID-QUALIFICATION-001', () => {
  it('NOA-1: Exact linear field reproduction on orthogonal and skewed meshes (0, 15, 30, 45 deg) with exact flux conservation', () => {
    const linPhi = (p: Vector3D) => 1.0 + 2.0 * p.x + 3.0 * p.y;

    const m0 = buildSkewedHexMesh2D(8, 8, 0);
    const off0 = solvePureDiffusion(m0, linPhi, () => 0, false, 1);
    const on0 = solvePureDiffusion(m0, linPhi, () => 0, true, 10);
    expect(on0.l2).toBeCloseTo(off0.l2, 14);
    expect(on0.diagnostics.nonOrthogonalFaces).toBe(0);
    expect(on0.diagnostics.nonOrthogonalCorrectionLinf).toBe(0);

    for (const theta of [15, 30, 45]) {
      const m = buildSkewedHexMesh2D(8, 8, theta);
      const off = solvePureDiffusion(m, linPhi, () => 0, false, 1);
      const on = solvePureDiffusion(m, linPhi, () => 0, true, 120);
      expect(off.l2).toBeGreaterThan(1e-3);
      expect(on.l2).toBeLessThan(1e-12);
      expect(on.linf).toBeLessThan(1e-11);
      expect(on.diagnostics.maxNonOrthogonalityDeg).toBeCloseTo(theta, 6);
      expect(Math.abs(on.diagnostics.netNonOrthogonalFluxImbalance)).toBeLessThan(1e-14);
    }
  });

  it('NOA-2: Smooth 2D non-orthogonal MMS recovers O(h^2) with correction ON vs stalled O(1) error with correction OFF', () => {
    const smPhi = (p: Vector3D) => 2.0 + Math.sin(Math.PI * p.x) * Math.cos(Math.PI * p.y);
    const smSrc = (p: Vector3D) => 2.0 * Math.PI * Math.PI * Math.sin(Math.PI * p.x) * Math.cos(Math.PI * p.y);

    for (const theta of [15, 30, 45]) {
      const c8 = buildSkewedHexMesh2D(8, 8, theta);
      const c16 = buildSkewedHexMesh2D(16, 16, theta);
      const off8 = solvePureDiffusion(c8, smPhi, smSrc, false, 1);
      const off16 = solvePureDiffusion(c16, smPhi, smSrc, false, 1);
      const on8 = solvePureDiffusion(c8, smPhi, smSrc, true, 120);
      const on16 = solvePureDiffusion(c16, smPhi, smSrc, true, 120);

      const pOff = Math.log(off8.l2 / off16.l2) / Math.log(2);
      const pOn = Math.log(on8.l2 / on16.l2) / Math.log(2);
      expect(pOff).toBeLessThan(0.15);
      expect(pOn).toBeGreaterThan(1.8);
      expect(on16.l2).toBeLessThan(off16.l2 * 0.1);
      expect(Math.abs(on16.diagnostics.netNonOrthogonalFluxImbalance)).toBeLessThan(1e-14);
    }
  });

  it('NOA-3: Nonuniform stretched skewed mesh (theta=30 deg, R=4) and gradient-angle sensitivity', () => {
    const linPhi = (p: Vector3D) => 1.0 + 2.0 * p.x + 3.0 * p.y;
    const mStretch = buildSkewedHexMesh2D(8, 8, 30, 1.0, 1.0, 4.0);
    const offS = solvePureDiffusion(mStretch, linPhi, () => 0, false, 1);
    const onS = solvePureDiffusion(mStretch, linPhi, () => 0, true, 120);
    expect(offS.l2).toBeGreaterThan(1e-2);
    expect(onS.l2).toBeLessThan(1e-12);

    const m16 = buildSkewedHexMesh2D(16, 16, 30);
    const alongY = solvePureDiffusion(m16, p => p.y, () => 0, true, 120);
    const alongX = solvePureDiffusion(m16, p => p.x, () => 0, true, 120);
    expect(alongY.l2).toBeLessThan(1e-12);
    expect(alongX.l2).toBeLessThan(1e-12);
    expect(alongY.diagnostics.nonOrthogonalCorrectionLinf).toBeGreaterThan(1e-3);
    expect(alongX.diagnostics.nonOrthogonalCorrectionLinf).toBeGreaterThan(1e-3);
  });

  it('NOA-4: Diffusion-dominated (Pe=0.01) and convection-dominated (Pe=100) transport on skewed mesh with mixed Dirichlet/Neumann BCs', () => {
    const m = buildSkewedHexMesh2D(12, 12, 30);
    const n = m.cells.length;
    const bcTypes: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'> = {};
    const bcVals: Record<number, number> = {};
    for (const f of m.faces) {
      if (f.neighborCellId !== -1) continue;
      if (f.boundaryType === 'INLET') { bcTypes[f.faceId] = 'DIRICHLET'; bcVals[f.faceId] = 2.0; }
      else if (f.boundaryType === 'OUTLET' || f.boundaryType === 'SYMMETRY' || f.boundaryType === 'WALL') {
        bcTypes[f.faceId] = 'NEUMANN_ZERO';
      }
    }
    const direct = new DirectSolver();
    for (const [uMag, gammaVal] of [[0.01, 1.0], [10.0, 0.1]] as const) {
      let phi = new Array(n).fill(1.0);
      let lastDiag: any = null;
      for (let it = 0; it < 20; it++) {
        const res = ScalarTransportDiscretizer.assembleWithDiagnostics(
          m,
          {
            phiName: 'mixed',
            rho: new Array(n).fill(1.0),
            u: Array.from({ length: n }, () => ({ x: uMag, y: 0, z: 0 })),
            gamma: new Array(n).fill(gammaVal),
            source: new Array(n).fill(0),
            boundaryValues: bcVals,
            boundaryConditionTypes: bcTypes,
            includeBoundaryConvection: true,
            convectionScheme: 'FIRST_ORDER_UPWIND',
            enableNonOrthogonalCorrection: true,
            requireStrictlyPositiveScalar: true,
            relaxation: 1.0
          },
          phi
        );
        lastDiag = res.diagnostics;
        phi = Array.from(direct.solve(res.system, {
          maxIterations: 1, absoluteTolerance: 1e-14, relativeTolerance: 1e-14,
          divergenceThreshold: 1e12, stagnationWindow: 5
        }).solution.toArray());
      }
      expect(Math.min(...phi)).toBeGreaterThan(0);
      expect(Math.max(...phi)).toBeLessThanOrEqual(2.0 + 1e-9);
      expect(Math.abs(lastDiag.netNonOrthogonalFluxImbalance)).toBeLessThan(1e-14);
      expect(lastDiag.nonOrthogonalFaces).toBeGreaterThan(0);
    }
  });

  it('NOA-5: Fail-closed rejections for inverted, extreme (>85 deg), degenerate, invalid-normal, non-finite geometry, and unmasked non-convergence', () => {
    expect(() =>
      decomposeInternalFaceDiffusionGeometry(
        { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0.5, y: 0, z: 0 },
        { x: -1, y: 0, z: 0 }, 1.0, 0
      )
    ).toThrow(/NON_ORTHOGONAL_INVERTED_FACE/);

    const badAngRad = ((MAX_SUPPORTED_NON_ORTHOGONALITY_DEG + 2) * Math.PI) / 180;
    expect(() =>
      decomposeInternalFaceDiffusionGeometry(
        { x: 0, y: 0, z: 0 }, { x: Math.cos(badAngRad), y: Math.sin(badAngRad), z: 0 },
        { x: 0.5, y: 0.5, z: 0 }, { x: 1, y: 0, z: 0 }, 1.0, 1
      )
    ).toThrow(/NON_ORTHOGONAL_UNSUPPORTED_GEOMETRY/);

    expect(() =>
      decomposeInternalFaceDiffusionGeometry(
        { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 }, 1.0, 2
      )
    ).toThrow(/NON_ORTHOGONAL_DEGENERATE_FACE/);

    expect(() =>
      decomposeInternalFaceDiffusionGeometry(
        { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0.5, y: 0, z: 0 },
        { x: 2, y: 0, z: 0 }, 1.0, 3
      )
    ).toThrow(/NON_ORTHOGONAL_INVALID_NORMAL/);

    expect(() =>
      decomposeInternalFaceDiffusionGeometry(
        { x: NaN, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0.5, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 }, 1.0, 4
      )
    ).toThrow(/NON_ORTHOGONAL_NONFINITE_GEOMETRY/);

    expect(() =>
      decomposeBoundaryFaceDiffusionGeometry(
        { x: 0, y: 0, z: 0 }, { x: Infinity, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 5
      )
    ).toThrow(/NON_ORTHOGONAL_NONFINITE_GEOMETRY/);

    // Non-convergence must remain explicitly unmasked (converged === false, MAX_ITERATIONS_REACHED)
    const mesh = buildDuctMesh(8, 4, 2.0, 0.2, 0.1, 'SYMMETRY');
    const sol = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(mesh, air),
      { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 5 },
      { maxIterations: 5, continuityTol: 1e-4, momentumTol: 1e-4, useTurbulenceModel: true, turbulenceScheme: 'SST_K_OMEGA' }
    );
    expect(sol.converged).toBe(false);
    expect(sol.convergenceAudit?.terminationReason).toBe('MAX_ITERATIONS_REACHED');
  });

  it('NOA-6: Live SST 32x32 converges cleanly under IC(0)-PCG (100% relRes < 1e-8) with complete telemetry, wall parity & ACCEPT conservation', () => {
    const H = 0.2, L = 12.0, W = 0.1, nx = 32, ny = 32;
    const Ub = (50000 * air.viscosityPaS) / (air.densityKgM3 * H);
    const inletK = 1.5 * Math.pow(Ub * 0.05, 2);

    for (const scheme of ['FIRST_ORDER_UPWIND', 'BOUNDED_SECOND_ORDER_TVD'] as const) {
      const mesh = buildDuctMesh(nx, ny, L, H, W, 'SYMMETRY');
      Fvm3DNavierStokesSolver.capturePoissonStats = true;
      const sol = Fvm3DNavierStokesSolver.solve(
        DomainBindingTestUtility.createSealedCfdBinding(mesh, air),
        { inletVelocityMS: { x: Ub, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 5.0, inletHydraulicDiameterM: H },
        {
          maxIterations: 1500,
          continuityTol: 1e-4,
          momentumTol: 1e-4,
          underRelaxationVelocity: 0.5,
          underRelaxationPressure: 0.2,
          underRelaxationTurbulentViscosity: 0.3,
          useTurbulenceModel: true,
          turbulenceScheme: 'SST_K_OMEGA',
          upwindScheme: scheme,
          wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
        }
      );
      const pStats = [...Fvm3DNavierStokesSolver.poissonDiagnosticCapture];
      Fvm3DNavierStokesSolver.capturePoissonStats = false;

      expect(sol.converged).toBe(true);
      expect(sol.convergenceAudit?.terminationReason).toBe('CONVERGED');
      expect(sol.totalIterations).toBeLessThan(300);
      expect(pStats.length).toBe(sol.totalIterations);
      expect(pStats.every(s => s.method === 'IC0_PCG' && s.converged && s.relativeResidual < 1e-8)).toBe(true);

      const lastH = sol.iterationHistory[sol.iterationHistory.length - 1];
      expect(lastH.continuityL1).toBeDefined();
      expect(lastH.momentumLinf).toBeDefined();
      expect(lastH.kResidual).toBeDefined();
      expect(lastH.omegaResidual).toBeDefined();
      expect(lastH.kResidual!).toBeLessThan(1e-3);
      expect(lastH.omegaResidual!).toBeLessThan(1e-3);

      const audit = evaluateMeshWallShearAndAudit(mesh, sol.velocity.u, sol.velocity.v, sol.velocity.w, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
      expect(Math.abs(sol.monitors.forces!.viscous.Fx - sol.monitors.forces!.matrixConsistentViscous!.Fx)).toBeLessThan(1e-12);

      const idx = (i: number, j: number) => j * nx + i;
      const dx = L / nx;
      const pPlane = (i: number) => Array.from({ length: ny }, (_, j) => sol.pressure[idx(i, j)]).reduce((a, b) => a + b, 0) / ny;
      const iExit = Math.floor(0.8 * nx);
      const dpdxExit = (pPlane(iExit) - pPlane(nx - 1)) / ((nx - 1 - iExit) * dx);
      const uCenterExit = Math.max(...Array.from({ length: ny }, (_, j) => sol.velocity.u[idx(nx - 1, j)]));
      const dean = evaluateDean1978Applicability(mesh, audit, air.densityKgM3, air.viscosityPaS, Ub, {
        dpdxExitPaM: dpdxExit, uCenterExitMS: uCenterExit, maxTauParityRelErr: 0.03
      });
      expect(dean.tauParityRelErr!).toBeLessThan(0.03);

      const wallCell = idx(nx - 1, 0);
      const wFace = mesh.faces.find(f => f.ownerCellId === wallCell && f.neighborCellId === -1 && f.boundaryType === 'WALL')!;
      const ws = evaluateUnifiedWallFace(wFace, mesh.cells[wallCell].centroid, sol.velocity.u[wallCell], sol.velocity.v[wallCell], sol.velocity.w[wallCell], air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
      const omegaPTarget = ws.uTau / (Math.sqrt(SstKomegaConstants.betaStar) * KAPPA * ws.dWall);
      expect(Math.abs(sol.turbulence!.omega![wallCell] - omegaPTarget) / omegaPTarget).toBeLessThan(0.001);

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
      expect(hist.energy.tkeWallDiffusiveFluxW).toBe(0);
      expect(sol.monitors.forces!.viscous.Fx).toBeCloseTo(-hist.momentum.mx.viscousForceN, 12);
    }
  }, 180000);
});
