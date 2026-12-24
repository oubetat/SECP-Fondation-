/**
 * SECP-PHASE4-SST-WALL-BOUNDARY-CONDITION-AND-TURBULENT-FRICTION-REMEDIATION-001
 *
 * Adversarial & regression test suite verifying:
 *   1. DEF-SST-01 / DEF-SST-02: Regime-aware k/omega wall BCs in SstKomegaModel & ScalarTransportDiscretizer
 *      - LOG_LAW_WALL_FUNCTIONS: NEUMANN_ZERO on wall faces for k & omega, exact algebraic
 *        equilibrium override omega_P = u_tau / (sqrt(beta*) * kappa * d_w) using canonical UnifiedWallShear u_tau.
 *      - WALL_RESOLVED_LOW_RE: Dirichlet k_wall = 0 and omega_wall = 60*nu/(beta1*d_w^2) using molecular mu (nut|_wall=0).
 *   2. DEF-SST-03: Solver gradient BC parity (verified via end-to-end solver run & equilibrium omega_P match).
 *   3. DEF-SST-04: Exact zero Gauss-Green log-law velocity slope bias (ratio === 1.0 to 1e-12).
 *   4. DEF-SST-06: Strict evaluateDean1978Applicability gating (Darcy f_D=4Cf, Dh=2H, Uc/Ub,
 *      wallTreatmentCompatible, hydrodynamicEquilibriumVerified).
 *   5. DEF-SST-07: SstWallDistance excludes WALL_SLIP and uses normal-plane projection within face footprint.
 *   6. Adversarial fail-closed contract checks:
 *      - y+ below/above declared regime & transitional buffer (5 < y+ < 30)
 *      - missing/non-positive/non-finite wall distance
 *      - invalid wallTreatmentMode (no silent fallback)
 *      - non-finite wall shear / uTau / material properties
 *      - conflicting BCs (WALL_SLIP / SYMMETRY passed to evaluateUnifiedWallFace)
 *      - invalid cellValueOverrides in ScalarTransportDiscretizer
 *   7. Live 2D turbulent channel regression (Re_H = 5e4, L/H = 60, 32x16):
 *      - Divergence eliminated, |tau_w - (H/2)|dp/dx|| < 3%, Dean exit error < 6%,
 *      - equilibrium omega_P agrees to < 1%, wall-shear parity < 1e-12 N, conservation ACCEPT.
 */

import { describe, it, expect } from 'vitest';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { ConservationEnforcementEngine } from '../../cfd3d/conservation/enforcement/ConservationEnforcementEngine';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { FvmMesh3D, FvmCell3D, FvmFace3D, BoundaryType3D, Vector3D } from '../../cfd3d/Fvm3DTypes';
import { HashUtility } from '../../cfd3d/HashUtility';
import { CFDMesh3D } from '../../cfd3d/mesh/CFDMeshTypes';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';
import { SstWallDistance } from '../../cfd3d/solvers/rans/SstWallDistance';
import { ScalarTransportDiscretizer } from '../../cfd3d/fvm/ScalarTransportDiscretizer';
import {
  assertValidWallTreatmentMode,
  computeNormalWallDistance,
  evaluateDean1978Applicability,
  evaluateMeshWallShearAndAudit,
  evaluateUnifiedWallFace,
  getWallFaceVelocityForGradient,
  KAPPA,
  resolveEffectiveWallTreatmentMode,
  WallTreatmentMode
} from '../../cfd3d/solvers/rans/UnifiedWallShear';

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
    if (neighbor === -1) {
      cells[owner].boundaryFaceIds.push(faceId);
    } else {
      cells[owner].neighborCellIds.push(neighbor);
      cells[neighbor].faceIds.push(faceId);
      cells[neighbor].neighborCellIds.push(owner);
    }
  };

  for (let j = 0; j < ny; j++) {
    const cy = (j + 0.5) * dy;
    const cz = 0.5 * dz;
    const areaX = dy * dz;
    pushFace(idx(0, j), -1, { x: -1, y: 0, z: 0 }, areaX, { x: 0, y: cy, z: cz }, 'INLET');
    for (let i = 0; i < nx - 1; i++) {
      pushFace(idx(i, j), idx(i + 1, j), { x: 1, y: 0, z: 0 }, areaX, { x: (i + 1) * dx, y: cy, z: cz }, 'INTERNAL');
    }
    pushFace(idx(nx - 1, j), -1, { x: 1, y: 0, z: 0 }, areaX, { x: length, y: cy, z: cz }, 'OUTLET');
  }

  for (let i = 0; i < nx; i++) {
    const cx = (i + 0.5) * dx;
    const cz = 0.5 * dz;
    const areaY = dx * dz;
    pushFace(idx(i, 0), -1, { x: 0, y: -1, z: 0 }, areaY, { x: cx, y: 0, z: cz }, 'WALL');
    for (let j = 0; j < ny - 1; j++) {
      pushFace(idx(i, j), idx(i, j + 1), { x: 0, y: 1, z: 0 }, areaY, { x: cx, y: (j + 1) * dy, z: cz }, 'INTERNAL');
    }
    pushFace(idx(i, ny - 1), -1, { x: 0, y: 1, z: 0 }, areaY, { x: cx, y: height, z: cz }, 'WALL');
  }

  const areaZ = dx * dy;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const cx = (i + 0.5) * dx;
      const cy = (j + 0.5) * dy;
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: -1 }, areaZ, { x: cx, y: cy, z: 0 }, spanBC);
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: 1 }, areaZ, { x: cx, y: cy, z: dz }, spanBC);
    }
  }

  const gh = HashUtility.sha256(`wbc-${nx}x${ny}-${length}-${height}-${depth}-${spanBC}`);
  return {
    meshId: `wbc-duct-${nx}x${ny}`,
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
      sourceRevisionHash: 'wbc-remediation-001',
      bRepHash: gh,
      meshHash: HashUtility.sha256(`m-${gh}`)
    }
  };
}

describe('SECP-PHASE4-SST-WALL-BC-REMEDIATION-001', () => {
  const air = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };

  it('WBC-1: DEF-SST-01/02 — LOG_LAW_WALL_FUNCTIONS uses NEUMANN_ZERO for k/omega walls & algebraic equilibrium omega_P; LOW_RE uses molecular mu Dirichlet', () => {
    const mesh = buildDuctMesh(2, 3, 1.0, 0.2, 0.1, 'SYMMETRY');
    const n = mesh.cells.length;
    const model = new SstKomegaModel(SstKomegaConstants);
    const meanFlow = {
      stateId: 'wbc-1',
      meanVelocity: Array.from({ length: n }, () => [3.5, 0, 0] as [number, number, number]),
      meanPressure: new Array<number>(n).fill(0),
      turbulenceVariables: {
        k: new Array<number>(n).fill(0.05),
        omega: new Array<number>(n).fill(50.0),
        inletK: [0.05],
        inletOmega: [50.0]
      },
      turbulentViscosity: new Array<number>(n).fill(1e-3), // >> mu so molecular vs turbulent wall diff is obvious
      gradients: {
        grad_U: Array.from({ length: n }, () => [
          [0, 0, 0] as [number, number, number],
          [0, 0, 0] as [number, number, number],
          [0, 0, 0] as [number, number, number]
        ]),
        grad_k: Array.from({ length: n }, () => [0, 0, 0] as [number, number, number]),
        grad_omega: Array.from({ length: n }, () => [0, 0, 0] as [number, number, number])
      },
      hash: 'h1',
      timestamp: new Date().toISOString()
    };
    const state = {
      modelIdentity: model.getIdentity(),
      fields: { k: new Array<number>(n).fill(0.05), omega: new Array<number>(n).fill(50.0) },
      gradients: meanFlow.gradients,
      turbulentViscosity: new Array<number>(n).fill(1e-3),
      production: new Array<number>(n).fill(0),
      dissipation: new Array<number>(n).fill(0),
      wallDistance: new Array<number>(n).fill(0.033),
      validity: true,
      diagnostics: { F1: new Array<number>(n).fill(1.0) },
      stateHash: 's1'
    };
    const mat = { density: air.densityKgM3, viscosity: air.viscosityPaS, isConstant: true };

    // 1. LOG_LAW_WALL_FUNCTIONS: wall-adjacent cell 0 omega row MUST be exact algebraic override (a_P=1, a_N=0, b=omega_P)
    const [kLog, omLog] = model.assembleTransportEquations(mesh, state, meanFlow, mat, 'LOG_LAW_WALL_FUNCTIONS');
    const bottomWallFace = mesh.faces.find(f => f.ownerCellId === 0 && f.neighborCellId === -1 && f.boundaryType === 'WALL')!;
    const ws = evaluateUnifiedWallFace(bottomWallFace, mesh.cells[0].centroid, 3.5, 0, 0, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
    const expectedOmegaP = ws.uTau / (Math.sqrt(SstKomegaConstants.betaStar) * KAPPA * ws.dWall);

    expect(omLog.matrix.get(0, 0)).toBe(1.0);
    expect(omLog.matrix.rowAccess(0).size).toBe(1);
    expect(omLog.rhs.get(0)).toBeCloseTo(expectedOmegaP, 12);

    // Interior cell 2 (j=1, i=0) MUST NOT be overridden
    expect(omLog.matrix.rowAccess(2).size).toBeGreaterThan(1);

    // k equation under LOG_LAW_WALL_FUNCTIONS has NO wall Dirichlet diffusion term (only interior/inlet/relaxation)
    const [kLowRe, omLowRe] = model.assembleTransportEquations(mesh, state, meanFlow, mat, 'WALL_RESOLVED_LOW_RE');
    // For wall cell 1 (i=1, j=0, touches WALL & OUTLET, no INLET): kLowRe diagonal MUST exceed kLog diagonal
    // by exactly (mu_mol * area / d_w) / relaxation (since kLog uses NEUMANN_ZERO and kLowRe uses molecular mu).
    const wallFace1 = mesh.faces.find(f => f.ownerCellId === 1 && f.neighborCellId === -1 && f.boundaryType === 'WALL')!;
    const dWall1 = computeNormalWallDistance(mesh.cells[1].centroid, wallFace1.centroid, wallFace1.normal);
    const expectedMolDiffContrib = (air.viscosityPaS * wallFace1.area) / dWall1 / 0.7;
    expect(kLowRe.matrix.get(1, 1) - kLog.matrix.get(1, 1)).toBeCloseTo(expectedMolDiffContrib, 12);

    // Under WALL_RESOLVED_LOW_RE, omega wall row is PDE matrix (NOT algebraic override), and RHS includes 60*nu/(beta1*d_w^2)
    expect(omLowRe.matrix.rowAccess(1).size).toBeGreaterThan(1);
    const nu = air.viscosityPaS / air.densityKgM3;
    const expectedOmWall = (60.0 * nu) / (SstKomegaConstants.beta1 * dWall1 * dWall1);
    const expectedOmRhsWallFlux = ((air.viscosityPaS * wallFace1.area) / dWall1) * expectedOmWall;
    expect(omLowRe.rhs.get(1)).toBeGreaterThan(expectedOmRhsWallFlux * 0.99);
  });

  it('WBC-2: DEF-SST-04 — getWallFaceVelocityForGradient produces exact zero Gauss-Green log-law slope bias', () => {
    const face: FvmFace3D = {
      faceId: 0,
      area: 0.025,
      normal: { x: 0, y: -1, z: 0 },
      centroid: { x: 0.125, y: 0, z: 0.05 },
      ownerCellId: 0,
      neighborCellId: -1,
      boundaryType: 'WALL',
      u_bc: 0,
      v_bc: 0,
      w_bc: 0
    };
    const c1: Vector3D = { x: 0.125, y: 0.0125, z: 0.05 };
    for (const u1 of [1.2, 1.85, 3.65, 8.0]) {
      const ws = evaluateUnifiedWallFace(face, c1, u1, 0, 0, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
      const uWallGrad = getWallFaceVelocityForGradient(face, c1, u1, 0, 0, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS').x;
      const u2ExactLog = u1 + (ws.uTau / KAPPA) * Math.log(3.0);
      const ggSlope = (0.5 * (u1 + u2ExactLog) - uWallGrad) / (2.0 * ws.dWall);
      const exactSlope = ws.uTau / (KAPPA * ws.dWall);
      expect(ggSlope / exactSlope).toBeCloseTo(1.0, 12);
    }
  });

  it('WBC-3: DEF-SST-07 — SstWallDistance excludes WALL_SLIP and computes normal-plane distance on stretched near-wall cells', () => {
    const mesh: CFDMesh3D = {
      meshId: 'wall-dist-test',
      cells: [
        { id: 0, center: [0.5, 0.01, 0], volume: 0.02, faceIds: [0, 1] }
      ],
      faces: [
        // Closer WALL_SLIP face MUST be ignored
        { id: 0, ownerCellId: 0, neighborCellId: -1, isBoundary: true, boundaryType: 'WALL_SLIP', center: [0.5, 0.009, 0], normal: [0, -1, 0], area: 1.0 },
        // Stretched/shifted WALL face: Euclidean distance = hypot(0.2, 0.05) = 0.206, normal distance = 0.05
        { id: 1, ownerCellId: 0, neighborCellId: -1, isBoundary: true, boundaryType: 'WALL', center: [0.3, -0.04, 0], normal: [0, 1, 0], area: 1.0 }
      ],
      nodes: [],
      boundaryConditions: []
    };
    const dists = SstWallDistance.compute(mesh);
    expect(dists[0]).toBeCloseTo(0.05, 12);
  });

  it('WBC-4: Adversarial fail-closed contract rejections (invalid mode, missing/bad distance, conflicting BC, non-finite shear, y+ regimes, bad override)', () => {
    // Invalid wall treatment mode throws explicitly (no silent defaulting)
    expect(() => assertValidWallTreatmentMode('HYBRID_MAGIC')).toThrow(/INVALID_WALL_TREATMENT_MODE/);
    expect(() =>
      resolveEffectiveWallTreatmentMode('SST_K_OMEGA', true, 'AUTO_BLEND' as unknown as 'LOG_LAW_WALL_FUNCTIONS')
    ).toThrow(/INVALID_WALL_TREATMENT_MODE/);

    const baseFace: FvmFace3D = {
      faceId: 0,
      area: 0.01,
      normal: { x: 0, y: -1, z: 0 },
      centroid: { x: 0, y: 0, z: 0 },
      ownerCellId: 0,
      neighborCellId: -1,
      boundaryType: 'WALL',
      u_bc: 0,
      v_bc: 0,
      w_bc: 0
    };
    const c1: Vector3D = { x: 0, y: 0.01, z: 0 };

    // Conflicting non-viscous BCs rejected
    expect(() =>
      evaluateUnifiedWallFace({ ...baseFace, boundaryType: 'WALL_SLIP' }, c1, 2, 0, 0, 1.225, 1.789e-5, 'LOG_LAW_WALL_FUNCTIONS')
    ).toThrow(/CONFLICTING_WALL_BC/);
    expect(() =>
      evaluateUnifiedWallFace({ ...baseFace, boundaryType: 'SYMMETRY' }, c1, 2, 0, 0, 1.225, 1.789e-5, 'LOG_LAW_WALL_FUNCTIONS')
    ).toThrow(/CONFLICTING_WALL_BC/);

    // Missing / zero / non-finite wall distance rejected
    expect(() => computeNormalWallDistance({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })).toThrow(/INVALID_WALL_DISTANCE/);
    expect(() => computeNormalWallDistance({ x: 0, y: NaN, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })).toThrow(/INVALID_WALL_DISTANCE/);

    // Invalid material / non-finite velocity yielding non-finite shear rejected
    expect(() => evaluateUnifiedWallFace(baseFace, c1, 2, 0, 0, -1, 1.789e-5, 'LOG_LAW_WALL_FUNCTIONS')).toThrow(/INVALID_MATERIAL_PROPERTIES/);
    expect(() => evaluateUnifiedWallFace(baseFace, c1, NaN, 0, 0, 1.225, 1.789e-5, 'LOG_LAW_WALL_FUNCTIONS')).toThrow(/NON_FINITE_WALL_SHEAR/);

    // Unsupported transitional buffer regime (5 < y+ < 30) incompatible with BOTH modes
    const bufFace: FvmFace3D = { ...baseFace, centroid: { x: 0, y: 0, z: 0 } };
    const cBuf: Vector3D = { x: 0, y: 0.002, z: 0 };
    const logBuf = evaluateUnifiedWallFace(bufFace, cBuf, 1.2, 0, 0, 1.225, 1.789e-5, 'LOG_LAW_WALL_FUNCTIONS');
    expect(logBuf.yPlus).toBeGreaterThan(5);
    expect(logBuf.yPlus).toBeLessThan(30);
    expect(logBuf.regime).toBe('TRANSITIONAL_BUFFER');
    expect(logBuf.compatible).toBe(false);

    const lowReBuf = evaluateUnifiedWallFace(bufFace, cBuf, 1.2, 0, 0, 1.225, 1.789e-5, 'WALL_RESOLVED_LOW_RE');
    expect(lowReBuf.compatible).toBe(false);

    // y+ below LOG_LAW_WALL_FUNCTIONS (< 5) and above (> 300) rejected
    const subRes = evaluateUnifiedWallFace(baseFace, { x: 0, y: 0.0005, z: 0 }, 0.02, 0, 0, 1.225, 1.789e-5, 'LOG_LAW_WALL_FUNCTIONS');
    expect(subRes.yPlus).toBeLessThan(5);
    expect(subRes.compatible).toBe(false);

    const highRes = evaluateUnifiedWallFace(baseFace, { x: 0, y: 0.05, z: 0 }, 15.0, 0, 0, 1.225, 1.789e-5, 'LOG_LAW_WALL_FUNCTIONS');
    expect(highRes.yPlus).toBeGreaterThan(300);
    expect(highRes.regime).toBe('EXCESSIVE_YPLUS');
    expect(highRes.compatible).toBe(false);

    // ScalarTransportDiscretizer rejects invalid wall mode and invalid cell override
    const miniMesh = buildDuctMesh(2, 2, 1.0, 0.2, 0.1, 'SYMMETRY');
    const nMini = miniMesh.cells.length;
    expect(() =>
      ScalarTransportDiscretizer.assemble(
        miniMesh,
        {
          phiName: 'omega',
          rho: new Array(nMini).fill(1.225),
          u: Array.from({ length: nMini }, () => ({ x: 1, y: 0, z: 0 })),
          gamma: new Array(nMini).fill(1e-3),
          source: new Array(nMini).fill(0),
          wallTreatmentMode: 'UNKNOWN_MODE' as unknown as WallTreatmentMode,
          relaxation: 0.5
        },
        new Array(nMini).fill(1.0)
      )
    ).toThrow(/SCALAR_TRANSPORT_INVALID_WALL_MODE/);

    expect(() =>
      ScalarTransportDiscretizer.assemble(
        miniMesh,
        {
          phiName: 'omega',
          rho: new Array(nMini).fill(1.225),
          u: Array.from({ length: nMini }, () => ({ x: 1, y: 0, z: 0 })),
          gamma: new Array(nMini).fill(1e-3),
          source: new Array(nMini).fill(0),
          cellValueOverrides: { 99: 10 },
          relaxation: 0.5
        },
        new Array(nMini).fill(1.0)
      )
    ).toThrow(/SCALAR_TRANSPORT_INVALID_CELL_OVERRIDE/);
  });

  it('WBC-5: DEF-SST-06 — evaluateDean1978Applicability gates on wall compatibility, equilibrium parity, Darcy/Dh/Uc', () => {
    const mesh = buildDuctMesh(16, 8, 10.0, 0.2, 0.1, 'SYMMETRY');
    const n = mesh.cells.length;
    const z = new Array<number>(n).fill(0);
    // Velocity yielding incompatible y+ > 300 on coarse wall cells
    const uHigh = new Array<number>(n).fill(10.0);
    const incompatAudit = evaluateMeshWallShearAndAudit(mesh, uHigh, z, z, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
    expect(incompatAudit.wallTreatmentEvidence.compatible).toBe(false);
    const deanBadWall = evaluateDean1978Applicability(mesh, incompatAudit, air.densityKgM3, air.viscosityPaS, 10.0);
    expect(deanBadWall.checks.wallTreatmentCompatible).toBe(false);
    expect(deanBadWall.eligibleForDeanBenchmarkPass).toBe(false);
    expect(deanBadWall.hydraulicDiameterM).toBeCloseTo(0.4, 12);
    expect(deanBadWall.deanDarcyF).toBeCloseTo(4 * deanBadWall.deanReferenceCf, 12);

    // Compatible velocity, but severely violated force-momentum equilibrium dp/dx
    const uOk = new Array<number>(n).fill(2.5);
    const okAudit = evaluateMeshWallShearAndAudit(mesh, uOk, z, z, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
    expect(okAudit.wallTreatmentEvidence.compatible).toBe(true);
    const deanBadEq = evaluateDean1978Applicability(mesh, okAudit, air.densityKgM3, air.viscosityPaS, 2.5, {
      dpdxExitPaM: 5.0, // Huge fake mismatch vs wall shear
      uCenterExitMS: 2.8,
      maxTauParityRelErr: 0.05
    });
    expect(deanBadEq.checks.hydrodynamicEquilibriumVerified).toBe(false);
    expect(deanBadEq.eligibleForDeanBenchmarkPass).toBe(false);
    expect(deanBadEq.measuredUcOverUb).toBeCloseTo(2.8 / 2.5, 12);
  });

  it('WBC-6: Remediated turbulent 2D channel (Re_H = 5e4, L/H = 60, 32x16) achieves <5% Dean Cf error, <3% force-momentum parity, and exact equilibrium omega_P', () => {
    const H = 0.2;
    const L = 12.0;
    const W = 0.1;
    const nx = 32;
    const ny = 16;
    const Ub = (50000 * air.viscosityPaS) / (air.densityKgM3 * H);
    const mesh = buildDuctMesh(nx, ny, L, H, W, 'SYMMETRY');
    const sol = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(mesh, air),
      { inletVelocityMS: { x: Ub, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0 },
      {
        maxIterations: 900,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        underRelaxationTurbulentViscosity: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: 'FIRST_ORDER_UPWIND',
        wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
      }
    );
    expect(sol.converged).toBe(true);

    const audit = evaluateMeshWallShearAndAudit(mesh, sol.velocity.u, sol.velocity.v, sol.velocity.w, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
    expect(audit.wallTreatmentEvidence.compatible).toBe(true);

    const idx = (i: number, j: number) => j * nx + i;
    const dx = L / nx;
    const pPlane = (i: number) => Array.from({ length: ny }, (_, j) => sol.pressure[idx(i, j)]).reduce((a, b) => a + b, 0) / ny;
    const iExit = Math.floor(0.8 * nx);
    const dpdxExit = (pPlane(iExit) - pPlane(nx - 1)) / ((nx - 1 - iExit) * dx);
    const uCenterExit = Math.max(...Array.from({ length: ny }, (_, j) => sol.velocity.u[idx(nx - 1, j)]));

    const dean = evaluateDean1978Applicability(mesh, audit, air.densityKgM3, air.viscosityPaS, Ub, {
      dpdxExitPaM: dpdxExit,
      uCenterExitMS: uCenterExit,
      maxTauParityRelErr: 0.03
    });
    expect(dean.eligibleForDeanBenchmarkPass).toBe(true);
    expect(dean.exitRelativeErrorPercent).toBeLessThan(5.0);
    expect(dean.tauParityRelErr!).toBeLessThan(0.03);

    // Check equilibrium omega_P at exit bottom wall cell matches u_tau/(sqrt(beta*)*kappa*d_w)
    const wallCell = idx(nx - 1, 0);
    const wFace = mesh.faces.find(f => f.ownerCellId === wallCell && f.neighborCellId === -1 && f.boundaryType === 'WALL')!;
    const ws = evaluateUnifiedWallFace(wFace, mesh.cells[wallCell].centroid, sol.velocity.u[wallCell], sol.velocity.v[wallCell], sol.velocity.w[wallCell], air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
    const omegaPTarget = ws.uTau / (Math.sqrt(SstKomegaConstants.betaStar) * KAPPA * ws.dWall);
    expect(Math.abs(sol.turbulence!.omega![wallCell] - omegaPTarget) / omegaPTarget).toBeLessThan(0.01);

    // Conservation & exact wall-shear parity
    const enf = new ConservationEnforcementEngine();
    const res = enf.evaluateIteration(
      sol.totalIterations, mesh, sol.velocity.u, sol.velocity.v, sol.velocity.w, sol.pressure,
      new Array(mesh.cells.length).fill(0), air.densityKgM3, air.viscosityPaS, 0.01, 0.5, 0.5, 0.2,
      sol.turbulence!.nut.map(nt => air.viscosityPaS + nt),
      { k: sol.turbulence!.k, omega: sol.turbulence!.omega, betaStar: SstKomegaConstants.betaStar, production: sol.turbulence!.production, wallTreatmentMode: 'LOG_LAW_WALL_FUNCTIONS' }
    );
    expect(res.decision).toBe('ACCEPT');
    expect(sol.monitors.forces!.viscous.Fx).toBeCloseTo(-enf.getTelemetry().getHistory()[0].momentum.mx.viscousForceN, 12);
  });
});
