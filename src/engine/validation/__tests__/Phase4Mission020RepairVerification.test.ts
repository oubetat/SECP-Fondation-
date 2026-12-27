/**
 * SECP-PHASE4-CFD — MISSION 020
 * Direct Numerical Repair & Evidence-Backed Verification Tests (Blockers A, B, C, D, E)
 *
 * Verifies every Mission 020 source repair with:
 *  - Unit / adversarial invariant tests (cross-stream monotonicity, skew-symmetry, linear/constant exactness)
 *  - Live NACA0012 before/after & FOU/TVD/LUW regression comparisons
 *  - Localized O-grid wall spacing & fail-closed wall-treatment mesh contract enforcement
 *  - Strict GCI mathematical contract positive & negative tests
 *  - WSC-2 turbOuterTol + final production/sigmaK + matched-length L=10m spatial refinement
 *  - Automated NASA TMR Cp(x/c) surface comparison with preserved INPUT_MISSING & NOT_PROVEN gates
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { AirfoilMeshGenerator, type OGridReport } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import {
  Fvm3DNavierStokesSolver,
  computeCellSlopeLimiters,
  computeMomentumDeferredConvectionTerm
} from '../../cfd3d/Fvm3DNavierStokesSolver';
import { computeWeightedScalarGradients } from '../../cfd3d/fvm/ScalarTransportDiscretizer';
import { ConservationEnforcementEngine } from '../../cfd3d/conservation/enforcement/ConservationEnforcementEngine';
import { GciEngine, type GridSolutionEvidence } from '../../cfd3d/diagnostics/GciEngine';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { HashUtility } from '../../cfd3d/HashUtility';
import type { FvmMesh3D, FvmCell3D, FvmFace3D, Vector3D, CfdSolution3D } from '../../cfd3d/Fvm3DTypes';
import {
  LADSON_1988_NACA0012,
  GREGORY_OREILLY_1970_NACA0012
} from '../../benchmark/cfd/AuthoritativeReferenceData';
import {
  NASA_TMR_LADSON_TM100526_RE6M_AOA0,
  NASA_TMR_LADSON_TM100526_RE6M_AOA10,
  NASA_TMR_GREGORY_RM3726_AOA0,
  NASA_TMR_GREGORY_RM3726_AOA10,
  compareCfdSurfaceCpAgainstReference,
  type AirfoilCpPoint
} from '../../benchmark/cfd/NasaTmrCpReferenceData';

interface AirfoilRunResult {
  mesh: FvmMesh3D;
  report: OGridReport;
  sol: CfdSolution3D;
  qInf: number;
}

function buildDuctMesh(nx: number, ny: number, length = 2.0, height = 0.2, depth = 0.1): FvmMesh3D {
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
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: -1 }, areaZ, { x: cx, y: cy, z: 0 }, 'SYMMETRY');
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: 1 }, areaZ, { x: cx, y: cy, z: dz }, 'SYMMETRY');
    }
  }

  const gh = HashUtility.sha256(`m20-duct-${nx}x${ny}-L${length}`);
  return {
    meshId: `m20-duct-${nx}x${ny}-L${length}`,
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
      sourceRevisionHash: 'm20-001',
      bRepHash: gh,
      meshHash: HashUtility.sha256(`m-${gh}`)
    }
  };
}

function buildStretchedXMesh(widths: readonly number[]): FvmMesh3D {
  const dy = 0.2;
  const dz = 0.2;
  const cells: FvmCell3D[] = [];
  const faces: FvmFace3D[] = [];
  let xCursor = 0;

  for (let i = 0; i < widths.length; i++) {
    const dx = widths[i];
    cells.push({
      cellId: i,
      volume: dx * dy * dz,
      centroid: { x: xCursor + 0.5 * dx, y: 0.5 * dy, z: 0.5 * dz },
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
    xCursor += dx;
  }

  const pushFace = (owner: number, neighbor: number, normal: Vector3D, area: number, centroid: Vector3D, boundaryType: FvmFace3D['boundaryType']) => {
    const faceId = faces.length;
    faces.push({ faceId, area, normal, centroid, ownerCellId: owner, neighborCellId: neighbor, boundaryType });
    cells[owner].faceIds.push(faceId);
    if (neighbor === -1) {
      cells[owner].boundaryFaceIds.push(faceId);
    } else {
      cells[owner].neighborCellIds.push(neighbor);
      cells[neighbor].faceIds.push(faceId);
      cells[neighbor].neighborCellIds.push(owner);
    }
  };

  pushFace(0, -1, { x: -1, y: 0, z: 0 }, dy * dz, { x: 0, y: 0.5 * dy, z: 0.5 * dz }, 'INLET');
  let xf = widths[0];
  for (let i = 0; i < widths.length - 1; i++) {
    pushFace(i, i + 1, { x: 1, y: 0, z: 0 }, dy * dz, { x: xf, y: 0.5 * dy, z: 0.5 * dz }, 'INTERNAL');
    if (i + 1 < widths.length - 1) xf += widths[i + 1];
  }
  pushFace(widths.length - 1, -1, { x: 1, y: 0, z: 0 }, dy * dz, { x: xCursor, y: 0.5 * dy, z: 0.5 * dz }, 'OUTLET');

  for (let i = 0; i < widths.length; i++) {
    const cx = cells[i].centroid.x;
    const dx = widths[i];
    pushFace(i, -1, { x: 0, y: -1, z: 0 }, dx * dz, { x: cx, y: 0, z: 0.5 * dz }, 'SYMMETRY');
    pushFace(i, -1, { x: 0, y: 1, z: 0 }, dx * dz, { x: cx, y: dy, z: 0.5 * dz }, 'SYMMETRY');
    pushFace(i, -1, { x: 0, y: 0, z: -1 }, dx * dy, { x: cx, y: 0.5 * dy, z: 0 }, 'SYMMETRY');
    pushFace(i, -1, { x: 0, y: 0, z: 1 }, dx * dy, { x: cx, y: 0.5 * dy, z: dz }, 'SYMMETRY');
  }

  return {
    meshId: 'm20-stretched-1d',
    cells,
    faces,
    quality: {
      totalCells: widths.length,
      totalFaces: faces.length,
      totalBoundaryFaces: faces.filter(f => f.neighborCellId === -1).length,
      minCellVolume: Math.min(...cells.map(c => c.volume)),
      maxCellVolume: Math.max(...cells.map(c => c.volume)),
      maxSkewness: 0,
      maxAspectRatio: 4,
      maxNonOrthogonalityDeg: 0,
      hasPositiveVolumes: true,
      hasNonzeroAreas: true,
      isClosedTopology: true,
      isNeighborConsistent: true,
      hasDegenerateCells: false,
      meshQualityStatus: 'EXCELLENT',
      passed: true
    },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: xCursor, y: dy, z: dz } },
    provenance: { sourceGeometryHash: 's', sourceRevisionHash: 's', bRepHash: 's', meshHash: 's' }
  };
}

function runNaca0012Case(
  ns: number,
  nl: number,
  aoaDeg: number,
  scheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD',
  maxIterations: number,
  firstCellHeight = 0.002,
  localizedWallSpacing?: Parameters<typeof AirfoilMeshGenerator.generateOGridWithReport>[0]['localizedWallSpacing']
): AirfoilRunResult {
  const rho = 1.225;
  const uInf = 1.0;
  const chord = 1.0;
  const span = 0.2;
  const reynolds = 6e6;
  const mu = (rho * uInf * chord) / reynolds;
  const refArea = chord * span;
  const qInf = 0.5 * rho * uInf * uInf;

  const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord,
    span,
    farFieldRadius: 10.0,
    numSurfacePoints: ns,
    numNormalLayers: nl,
    numSpanwiseLayers: 1,
    firstCellHeight,
    growthRate: 1.28,
    freestreamSpeedMS: uInf,
    angleOfAttackDeg: aoaDeg,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: 1.5,
    localizedWallSpacing,
    strict: false
  });

  const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
    densityKgM3: rho,
    viscosityPaS: mu
  });

  const sol = Fvm3DNavierStokesSolver.solve(
    binding,
    {
      maxIterations,
      continuityTol: 1e-4,
      momentumTol: 1.5e-2,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      underRelaxationTurbulentViscosity: 0.05,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      wallTreatment: 'LOG_LAW_WALL_FUNCTIONS',
      upwindScheme: scheme,
      useMajumdarRhieChow: true,
      strictPositivityFailClosed: true
    },
    undefined,
    refArea,
    uInf
  );

  return { mesh, report, sol, qInf };
}

function extractUpperLowerCp(run: AirfoilRunResult): { upper: AirfoilCpPoint[]; lower: AirfoilCpPoint[]; excludedBaseFaces: number } {
  const upper: AirfoilCpPoint[] = [];
  const lower: AirfoilCpPoint[] = [];
  let excludedBaseFaces = 0;
  for (const f of run.mesh.faces) {
    if (f.neighborCellId !== -1 || f.boundaryType !== 'WALL') continue;
    // Exclude vertical trailing-edge base face cleanly (do not pollute upper/lower Cp profiles)
    if (Math.abs(f.centroid.y) < 1e-9 && Math.abs(f.normal.y) < 1e-2) {
      excludedBaseFaces++;
      continue;
    }
    const pt: AirfoilCpPoint = {
      xc: f.centroid.x,
      cp: run.sol.pressure[f.ownerCellId] / run.qInf
    };
    if (f.centroid.y > 0) upper.push(pt);
    else lower.push(pt);
  }
  return { upper, lower, excludedBaseFaces };
}

function makeCleanGridEvidence(overrides: Partial<GridSolutionEvidence> & { level: 'C' | 'M' | 'F' }): GridSolutionEvidence {
  const map = {
    C: { meshHash: 'mesh-c', solutionStateHash: 'sol-c', CL: 0.550, CD: 0.0145, Cm: -0.010, cells: 800, faces: 2400, characteristicLength: 0.04, firstLayerHeight: 0.004 },
    M: { meshHash: 'mesh-m', solutionStateHash: 'sol-m', CL: 0.562, CD: 0.0129, Cm: -0.0112, cells: 1800, faces: 5400, characteristicLength: 0.04 / 1.5, firstLayerHeight: 0.004 / 1.5 },
    F: { meshHash: 'mesh-f', solutionStateHash: 'sol-f', CL: 0.567333, CD: 0.012189, Cm: -0.011733, cells: 4050, faces: 12150, characteristicLength: 0.04 / 2.25, firstLayerHeight: 0.004 / 2.25 }
  }[overrides.level];
  return {
    ...map,
    canonicalGeometryId: 'NACA0012_CHORD1',
    boundaryConditionSignature: 'AOA5_RE6E6_VEL1',
    convectionScheme: 'BOUNDED_SECOND_ORDER_TVD',
    turbulenceScheme: 'SST_K_OMEGA',
    wallTreatmentCompatible: true,
    forceStabilityPassed: true,
    converged: true,
    iterations: 120,
    ...overrides
  };
}

describe('SECP-PHASE4-CFD Mission 020 — Direct Numerical Repair & Verification', () => {
  let aoa0_36x32_luw: AirfoilRunResult;
  let aoa10_36x32_luw: AirfoilRunResult;
  let aoa10_36x32_tvd: AirfoilRunResult;
  let aoa10_36x32_fou: AirfoilRunResult;

  beforeAll(() => {
    initializeAuthorityHandshake();
    aoa0_36x32_luw = runNaca0012Case(36, 32, 0.0, 'LINEAR_UPWIND', 120);
    aoa10_36x32_luw = runNaca0012Case(36, 32, 10.0, 'LINEAR_UPWIND', 60);
    aoa10_36x32_tvd = runNaca0012Case(36, 32, 10.0, 'BOUNDED_SECOND_ORDER_TVD', 60);
    aoa10_36x32_fou = runNaca0012Case(36, 32, 10.0, 'FIRST_ORDER_UPWIND', 230);
  }, 300000);

  it('M20-A01 (Blocker A Unit/Adversarial): LINEAR_UPWIND maintains zero face-bound overshoots under cross-stream O-grid anisotropy while preserving constant/linear exactness & skew-symmetry', () => {
    // 1. Anisotropic stretched cross-stream O-grid cell pair (aspect ratio > 50, extreme normal gradient)
    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 10.0,
      numSurfacePoints: 36,
      numNormalLayers: 32,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.002,
      growthRate: 1.28,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: 10.0,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5,
      strict: false
    });

    const n = mesh.cells.length;
    // Inject an adversarial highly oscillatory + cross-stream sheared velocity field
    const uAdv = mesh.cells.map((c, idx) => Math.sin(11 * c.centroid.x) + 4.0 * Math.cos(17 * c.centroid.y) + (idx % 3 === 0 ? 0.8 : -0.3));
    const vAdv = mesh.cells.map((c, idx) => -2.5 * Math.sin(19 * c.centroid.y) + (idx % 2 === 0 ? 0.5 : -0.5));
    const wAdv = new Array(n).fill(0);

    const gradU = computeWeightedScalarGradients(mesh, uAdv);
    const gradV = computeWeightedScalarGradients(mesh, vAdv);
    const gradW = computeWeightedScalarGradients(mesh, wAdv);
    const limU = computeCellSlopeLimiters(mesh, uAdv, gradU, 'BARTH_JESPERSEN', { scaleRef: 1.0 });
    const limV = computeCellSlopeLimiters(mesh, vAdv, gradV, 'BARTH_JESPERSEN', { scaleRef: 1.0 });
    const limW = computeCellSlopeLimiters(mesh, wAdv, gradW, 'BARTH_JESPERSEN', { scaleRef: 1.0 });

    let checkedInternalFaces = 0;
    for (const face of mesh.faces) {
      if (face.neighborCellId === -1) continue;
      checkedInternalFaces++;
      const flux = 0.35;
      const fwd = computeMomentumDeferredConvectionTerm({
        scheme: 'LINEAR_UPWIND',
        cellId: face.ownerCellId,
        neighborId: face.neighborCellId,
        fluxOutward: flux,
        mesh,
        face,
        u: uAdv,
        v: vAdv,
        w: wAdv,
        gradU,
        gradV,
        gradW,
        limiterU: limU,
        limiterV: limV,
        limiterW: limW,
        centralBlendingBeta: 0.5,
        tvdLimiter: 'VAN_LEER'
      });
      const rev = computeMomentumDeferredConvectionTerm({
        scheme: 'LINEAR_UPWIND',
        cellId: face.neighborCellId,
        neighborId: face.ownerCellId,
        fluxOutward: -flux,
        mesh,
        face,
        u: uAdv,
        v: vAdv,
        w: wAdv,
        gradU,
        gradV,
        gradW,
        limiterU: limU,
        limiterV: limV,
        limiterW: limW,
        centralBlendingBeta: 0.5,
        tvdLimiter: 'VAN_LEER'
      });

      expect(fwd.isOvershoot).toBe(false);
      expect(rev.isOvershoot).toBe(false);
      expect(fwd.alphaAvg).toBeGreaterThanOrEqual(-1e-12);
      expect(fwd.alphaAvg).toBeLessThanOrEqual(1.0 + 1e-12);
      expect(Math.abs(fwd.du + rev.du)).toBeLessThan(1e-13);
      expect(Math.abs(fwd.dv + rev.dv)).toBeLessThan(1e-13);
      expect(Math.abs(fwd.dw + rev.dw)).toBeLessThan(1e-13);
    }
    expect(checkedInternalFaces).toBeGreaterThan(2000);

    // 2. Constant field exactness
    const uConst = new Array(n).fill(1.25);
    const vConst = new Array(n).fill(-0.4);
    const wConst = new Array(n).fill(0.2);
    const gZero = mesh.cells.map(() => ({ x: 0, y: 0, z: 0 }));
    for (const face of mesh.faces) {
      if (face.neighborCellId === -1) continue;
      const res = computeMomentumDeferredConvectionTerm({
        scheme: 'LINEAR_UPWIND',
        cellId: face.ownerCellId,
        neighborId: face.neighborCellId,
        fluxOutward: 0.5,
        mesh,
        face,
        u: uConst,
        v: vConst,
        w: wConst,
        gradU: gZero,
        gradV: gZero,
        gradW: gZero,
        limiterU: null,
        limiterV: null,
        limiterW: null,
        centralBlendingBeta: 0.5,
        tvdLimiter: 'VAN_LEER'
      });
      expect(Math.abs(res.du)).toBe(0);
      expect(Math.abs(res.dv)).toBe(0);
      expect(Math.abs(res.dw)).toBe(0);
      expect(res.isFlat).toBe(true);
      expect(res.isOvershoot).toBe(false);
    }

    // 3. Stretched collinear nonuniform linear field exactness: phi(x) = 1 + 2.5*x
    const sMesh = buildStretchedXMesh([0.1, 0.3, 0.9]);
    const uLin = sMesh.cells.map(c => 1.0 + 2.5 * c.centroid.x);
    const vZero = [0, 0, 0];
    const gradLin = sMesh.cells.map(() => ({ x: 2.5, y: 0, z: 0 }));
    const gradZ = sMesh.cells.map(() => ({ x: 0, y: 0, z: 0 }));
    // Interior face between cell 0 (cx=0.05) and cell 1 (cx=0.25), face at x=0.1 -> exact linear weight alpha = 0.05/0.20 = 0.25
    const f01 = sMesh.faces.find(f => f.ownerCellId === 0 && f.neighborCellId === 1)!;
    const linOut = computeMomentumDeferredConvectionTerm({
      scheme: 'LINEAR_UPWIND',
      cellId: 0,
      neighborId: 1,
      fluxOutward: 1.0,
      mesh: sMesh,
      face: f01,
      u: uLin,
      v: vZero,
      w: vZero,
      gradU: gradLin,
      gradV: gradZ,
      gradW: gradZ,
      limiterU: [1, 1, 1],
      limiterV: [1, 1, 1],
      limiterW: [1, 1, 1],
      centralBlendingBeta: 0.5,
      tvdLimiter: 'VAN_LEER'
    });
    const dPhi01 = uLin[1] - uLin[0]; // 2.5 * 0.2 = 0.5
    const expectedAlpha = (f01.centroid.x - sMesh.cells[0].centroid.x) / (sMesh.cells[1].centroid.x - sMesh.cells[0].centroid.x); // 0.25
    expect(linOut.isOvershoot).toBe(false);
    expect(linOut.isExtremaLimited).toBe(false);
    expect(linOut.alphaAvg).toBeCloseTo(expectedAlpha, 12);
    expect(linOut.du).toBeCloseTo(-1.0 * expectedAlpha * dPhi01, 12);
  });

  it('M20-A02 (Blocker A Live Before/After): NACA0012 AoA=0° & AoA=10° LUW eliminate all 378 overshoot faces while preserving honest AoA=10° unsteady status', () => {
    const luw0 = aoa0_36x32_luw.sol.convergenceAudit!.momentumReconstructionDiagnostics!;
    const luw10 = aoa10_36x32_luw.sol.convergenceAudit!.momentumReconstructionDiagnostics!;
    const tvd10 = aoa10_36x32_tvd.sol.convergenceAudit!.momentumReconstructionDiagnostics!;

    // AoA=0° baseline regression: converged, symmetric, zero overshoots
    expect(aoa0_36x32_luw.sol.convergenceAudit!.terminationReason).toBe('CONVERGED');
    expect(Math.abs(aoa0_36x32_luw.sol.monitors.liftCoefficientCl)).toBeLessThan(0.01);
    expect(aoa0_36x32_luw.sol.monitors.dragCoefficientCd).toBeGreaterThan(0.005);
    expect(aoa0_36x32_luw.sol.monitors.dragCoefficientCd).toBeLessThan(0.03);
    expect(luw0.extremaOvershootFaces).toBe(0);
    expect(luw0.alphaMin).toBeGreaterThanOrEqual(0);
    expect(luw0.alphaMax).toBeLessThanOrEqual(1);

    // AoA=10° LUW before -> after proof (M19 had 378 overshoots, alphaMin=-38.94, alphaMax=+125.63)
    expect(luw10.scheme).toBe('LINEAR_UPWIND');
    expect(luw10.extremaOvershootFaces).toBe(0);
    expect(luw10.alphaMin).toBeGreaterThanOrEqual(0);
    expect(luw10.alphaMax).toBeLessThanOrEqual(1);
    expect(Math.abs(luw10.netDeferredFluxImbalance)).toBeLessThan(1e-11);
    expect(aoa10_36x32_luw.sol.convergenceAudit!.continuityPassed).toBe(true);
    expect(aoa10_36x32_luw.sol.convergenceAudit!.continuity.l1).toBeLessThan(1e-9);

    // TVD remains bounded with 0 overshoots
    expect(tvd10.extremaOvershootFaces).toBe(0);
    expect(tvd10.alphaMin).toBeGreaterThanOrEqual(0);
    expect(tvd10.alphaMax).toBeLessThanOrEqual(1);

    // Honesty check: eliminating LUW overshoots must NOT fabricate fake steady convergence at AoA=10° Re=6e6
    expect(aoa10_36x32_luw.sol.convergenceAudit!.terminationReason).toBe('MAX_ITERATIONS_REACHED');
    expect(aoa10_36x32_tvd.sol.convergenceAudit!.terminationReason).toBe('MAX_ITERATIONS_REACHED');
    expect(aoa10_36x32_luw.sol.productionCapable).toBe(false);
    expect(aoa10_36x32_luw.sol.physicalQualification).toBe('NOT_PROVEN');
  });

  it('M20-B01 (Blocker B): supports localized non-uniform h1(i) within O-grid quality limits and reports real TE/separation y+ incompatibility honestly', () => {
    const gentleSpec = {
      stagnationMultiplier: 2.0,
      stagnationCenterXc: 0.015,
      stagnationCenterYc: 0.0,
      radiusChordFraction: 0.06,
      trailingEdgeMultiplier: 1.4
    };
    const localizedRun = runNaca0012Case(40, 36, 0.0, 'FIRST_ORDER_UPWIND', 120, 0.0014, gentleSpec);

    expect(localizedRun.report.accepted).toBe(true);
    expect(localizedRun.report.quality.maxNonOrthogonalityDeg).toBeLessThanOrEqual(70);
    expect(localizedRun.report.quality.maxSkewness).toBeLessThanOrEqual(4);
    expect(localizedRun.report.localizedWallSpacing?.enabled).toBe(true);
    expect(localizedRun.report.localizedWallSpacing!.maxFirstCellHeight).toBeGreaterThan(
      localizedRun.report.localizedWallSpacing!.minFirstCellHeight * 1.3
    );

    // Real solved evidence: blunt TE base face at Re=6e6 keeps y+ < 1 there, so fail-closed contract remains incompatible
    const contract = AirfoilMeshGenerator.validateWallTreatmentMeshContract(
      localizedRun.report,
      localizedRun.sol.turbulence!.wallTreatmentEvidence,
      'LOG_LAW_WALL_FUNCTIONS'
    );
    expect(localizedRun.sol.turbulence!.wallTreatmentEvidence!.compatible).toBe(false);
    expect(contract.compatible).toBe(false);
    expect(contract.rejectionReason).toContain('WALL_TREATMENT_INCOMPATIBLE');
    console.log('[M20_LOCALIZED_WALL_TELEMETRY]', JSON.stringify({
      localizedSpacing: localizedRun.report.localizedWallSpacing,
      maxNonOrthDeg: localizedRun.report.quality.maxNonOrthogonalityDeg,
      maxSkewness: localizedRun.report.quality.maxSkewness,
      yPlus: localizedRun.sol.turbulence!.yPlus,
      wallTreatmentEvidence: localizedRun.sol.turbulence!.wallTreatmentEvidence,
      contract
    }));
  });

  it('M20-B02 (Blocker B Fail-Closed): validateWallTreatmentMeshContract rejects low-Re O-grids, over-skewed localized h1(i) grids, and y+-incompatible grids', () => {
    // 1. Low-Re h1=1.5e-5 O-grid violates O-grid quality limits -> fail closed
    const lowReGrid = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 10.0,
      numSurfacePoints: 48,
      numNormalLayers: 56,
      numSpanwiseLayers: 1,
      firstCellHeight: 1.5e-5,
      growthRate: 1.28,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: 10.0,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5,
      strict: false
    });
    expect(lowReGrid.report.accepted).toBe(false);
    const lowReContract = AirfoilMeshGenerator.validateWallTreatmentMeshContract(
      lowReGrid.report,
      undefined,
      'WALL_RESOLVED_LOW_RE'
    );
    expect(lowReContract.compatible).toBe(false);
    expect(lowReContract.rejectionReason).toContain('OGRID_QUALITY_REJECTED');

    // 2. Overly steep localizedWallSpacing pushing non-orthogonality > 70 deg -> fail closed
    const steepGrid = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 10.0,
      numSurfacePoints: 40,
      numNormalLayers: 36,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.0012,
      growthRate: 1.28,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: 10.0,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5,
      localizedWallSpacing: {
        stagnationMultiplier: 5.0,
        stagnationCenterXc: 0.01,
        stagnationCenterYc: -0.02,
        radiusChordFraction: 0.03,
        trailingEdgeMultiplier: 3.0
      },
      strict: false
    });
    expect(steepGrid.report.accepted).toBe(false);
    expect(steepGrid.report.quality.maxNonOrthogonalityDeg).toBeGreaterThan(70);
    const steepContract = AirfoilMeshGenerator.validateWallTreatmentMeshContract(
      steepGrid.report,
      undefined,
      'LOG_LAW_WALL_FUNCTIONS'
    );
    expect(steepContract.compatible).toBe(false);
    expect(steepContract.rejectionReason).toContain('NON_ORTHOGONALITY_EXCEEDED');

    // 3. Accepted O-grid + compatible evidence -> passes strictly
    const syntheticCompat = AirfoilMeshGenerator.validateWallTreatmentMeshContract(
      aoa0_36x32_luw.report,
      {
        wallTreatment: 'LOG_LAW_WALL_FUNCTIONS',
        effectiveWallMode: 'LOG_LAW_WALL_FUNCTIONS',
        requiredYPlusRegime: 'LOG_LAW_RANGE_30_TO_300',
        measuredYPlus: { min: 40, mean: 95, max: 180, p95: 165 },
        wallRegime: 'LOG_LAW_LAYER',
        incompatibleWallFaces: 0,
        viscousSublayerWallFaces: 0,
        transitionalWallFaces: 0,
        excessiveYPlusWallFaces: 0,
        compatible: true,
        explanation: 'All wall faces in [30, 300]'
      },
      'LOG_LAW_WALL_FUNCTIONS'
    );
    expect(syntheticCompat.compatible).toBe(true);
  });

  it('M20-C01 (Blocker C Positive): GciEngine.evaluateStrictContract accepts valid homogeneous convergent self-similar CD/CL/Cm studies', () => {
    const coarse = makeCleanGridEvidence({ level: 'C' });
    const medium = makeCleanGridEvidence({ level: 'M' });
    const fine = makeCleanGridEvidence({ level: 'F' });

    const cdReport = GciEngine.evaluateStrictContract({
      coarse,
      medium,
      fine,
      refinementRatios: { r21: 1.5, r32: 1.5 },
      observable: 'CD'
    });
    expect(cdReport.prerequisitesPassed).toBe(true);
    expect(cdReport.prerequisiteFailureReasons).toEqual([]);
    expect(cdReport.computed).toBe(true);
    expect(cdReport.numericallyValid).toBe(true);
    expect(cdReport.meshConverged).toBe(true);
    expect(cdReport.validated).toBe(true);
    expect(cdReport.observable).toBe('CD');
    expect(cdReport.observedOrder).toBeCloseTo(2.0, 2);
    expect(cdReport.extrapolatedObservable).toBeCloseTo(0.01162, 3);
    expect(cdReport.gciFinePercent).toBeLessThan(10.0);
    expect(cdReport.asymptoticRange).toBeGreaterThanOrEqual(0.9);
    expect(cdReport.asymptoticRange).toBeLessThanOrEqual(1.1);

    const clReport = GciEngine.evaluateStrictContract({
      coarse,
      medium,
      fine,
      refinementRatios: { r21: 1.5, r32: 1.5 },
      observable: 'CL'
    });
    expect(clReport.validated).toBe(true);
    expect(clReport.extrapolatedObservable).toBeCloseTo(0.5716, 3);
  });

  it('M20-C02 (Blocker C Negative/Adversarial): GciEngine.evaluateStrictContract blocks invalid convergence, y+ incompatibility, constant h1, inhomogeneous configs, and r<1.2', () => {
    const base = {
      coarse: makeCleanGridEvidence({ level: 'C' }),
      medium: makeCleanGridEvidence({ level: 'M' }),
      fine: makeCleanGridEvidence({ level: 'F' }),
      refinementRatios: { r21: 1.5, r32: 1.5 },
      observable: 'CD' as const
    };

    const cases: Array<{ label: string; mutate: () => Parameters<typeof GciEngine.evaluateStrictContract>[0]; expectedReason: string }> = [
      {
        label: 'unconverged fine grid',
        mutate: () => ({ ...base, fine: makeCleanGridEvidence({ level: 'F', converged: false }) }),
        expectedReason: 'GRID_FINE_NOT_CONVERGED'
      },
      {
        label: 'force stability failed',
        mutate: () => ({ ...base, fine: makeCleanGridEvidence({ level: 'F', forceStabilityPassed: false }) }),
        expectedReason: 'FORCE_STABILITY_FAILED'
      },
      {
        label: 'wall treatment incompatible',
        mutate: () => ({ ...base, coarse: makeCleanGridEvidence({ level: 'C', wallTreatmentCompatible: false }) }),
        expectedReason: 'GRID_COARSE_WALL_TREATMENT_INCOMPATIBLE'
      },
      {
        label: 'non-self-similar constant firstLayerHeight',
        mutate: () => ({
          ...base,
          coarse: makeCleanGridEvidence({ level: 'C', firstLayerHeight: 0.002 }),
          medium: makeCleanGridEvidence({ level: 'M', firstLayerHeight: 0.002 }),
          fine: makeCleanGridEvidence({ level: 'F', firstLayerHeight: 0.002 })
        }),
        expectedReason: 'NON_SELF_SIMILAR_FIRST_LAYER_HEIGHT'
      },
      {
        label: 'inhomogeneous convection scheme',
        mutate: () => ({ ...base, fine: makeCleanGridEvidence({ level: 'F', convectionScheme: 'LINEAR_UPWIND' }) }),
        expectedReason: 'INHOMOGENEOUS_CONVECTION_SCHEME'
      },
      {
        label: 'inhomogeneous geometry family',
        mutate: () => ({ ...base, medium: makeCleanGridEvidence({ level: 'M', canonicalGeometryId: 'NACA2412' }) }),
        expectedReason: 'INHOMOGENEOUS_GEOMETRY_FAMILY'
      },
      {
        label: 'insufficient refinement ratio',
        mutate: () => ({ ...base, refinementRatios: { r21: 1.1, r32: 1.5 } }),
        expectedReason: 'INSUFFICIENT_REFINEMENT_RATIO'
      },
      {
        label: 'duplicate mesh hashes',
        mutate: () => ({ ...base, medium: makeCleanGridEvidence({ level: 'M', meshHash: 'mesh-f' }) }),
        expectedReason: 'DUPLICATE_MESH_HASHES'
      }
    ];

    for (const c of cases) {
      const rep = GciEngine.evaluateStrictContract(c.mutate());
      expect(rep.validated).toBe(false);
      expect(rep.valid).toBe(false);
      expect(rep.numericallyValid).toBe(false);
      expect(rep.prerequisitesPassed).toBe(false);
      expect(rep.prerequisiteFailureReasons.join('; ')).toContain(c.expectedReason);
    }

    // Also audit live NACA0012 AoA=10° grids -> must fail strictly
    const liveFail = GciEngine.evaluateStrictContract({
      coarse: {
        meshHash: 'aoa0-c',
        solutionStateHash: 'sol0-c',
        canonicalGeometryId: 'NACA0012',
        boundaryConditionSignature: 'AOA0',
        convectionScheme: 'LINEAR_UPWIND',
        wallTreatmentCompatible: aoa0_36x32_luw.sol.turbulence!.wallTreatmentEvidence!.compatible,
        forceStabilityPassed: aoa0_36x32_luw.sol.convergenceAudit!.forceStabilityPassed,
        firstLayerHeight: 0.002,
        CL: aoa0_36x32_luw.sol.monitors.liftCoefficientCl,
        CD: aoa0_36x32_luw.sol.monitors.dragCoefficientCd,
        converged: aoa0_36x32_luw.sol.converged,
        iterations: aoa0_36x32_luw.sol.totalIterations,
        cells: aoa0_36x32_luw.mesh.cells.length,
        faces: aoa0_36x32_luw.mesh.faces.length,
        characteristicLength: 0.05
      },
      medium: {
        meshHash: 'aoa10-m',
        solutionStateHash: 'sol10-m',
        canonicalGeometryId: 'NACA0012',
        boundaryConditionSignature: 'AOA10',
        convectionScheme: 'FIRST_ORDER_UPWIND',
        wallTreatmentCompatible: aoa10_36x32_fou.sol.turbulence!.wallTreatmentEvidence!.compatible,
        forceStabilityPassed: aoa10_36x32_fou.sol.convergenceAudit!.forceStabilityPassed,
        firstLayerHeight: 0.002,
        CL: aoa10_36x32_fou.sol.monitors.liftCoefficientCl,
        CD: aoa10_36x32_fou.sol.monitors.dragCoefficientCd,
        converged: aoa10_36x32_fou.sol.converged,
        iterations: aoa10_36x32_fou.sol.totalIterations,
        cells: aoa10_36x32_fou.mesh.cells.length + 1,
        faces: aoa10_36x32_fou.mesh.faces.length,
        characteristicLength: 0.04
      },
      fine: {
        meshHash: 'aoa10-f',
        solutionStateHash: 'sol10-f',
        canonicalGeometryId: 'NACA0012',
        boundaryConditionSignature: 'AOA10',
        convectionScheme: 'LINEAR_UPWIND',
        wallTreatmentCompatible: aoa10_36x32_luw.sol.turbulence!.wallTreatmentEvidence!.compatible,
        forceStabilityPassed: aoa10_36x32_luw.sol.convergenceAudit!.forceStabilityPassed,
        firstLayerHeight: 0.002,
        CL: aoa10_36x32_luw.sol.monitors.liftCoefficientCl,
        CD: aoa10_36x32_luw.sol.monitors.dragCoefficientCd,
        converged: aoa10_36x32_luw.sol.converged,
        iterations: aoa10_36x32_luw.sol.totalIterations,
        cells: aoa10_36x32_luw.mesh.cells.length + 2,
        faces: aoa10_36x32_luw.mesh.faces.length,
        characteristicLength: 0.03
      },
      refinementRatios: { r21: 1.33, r32: 1.25 },
      observable: 'CD'
    });
    expect(liveFail.validated).toBe(false);
    expect(liveFail.prerequisitesPassed).toBe(false);
    expect(liveFail.prerequisiteFailureReasons).toContain('GRID_FINE_NOT_CONVERGED');
    expect(liveFail.prerequisiteFailureReasons).toContain('INHOMOGENEOUS_BOUNDARY_CONDITIONS');
    expect(liveFail.prerequisiteFailureReasons).toContain('INHOMOGENEOUS_CONVECTION_SCHEME');
    expect(liveFail.prerequisiteFailureReasons.join('; ')).toContain('NON_SELF_SIMILAR_FIRST_LAYER_HEIGHT');
  });

  it('M20-D01 (Blocker D): verifies turbOuterTol fix, final sigmaK/f1 export, TKE conservation semantics, and matched-geometry L=10m spatial convergence', () => {
    const air = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };
    const runDuct = (nx: number, ny: number, length: number, maxIter: number) => {
      const mesh = buildDuctMesh(nx, ny, length, 0.2, 0.1);
      const sol = Fvm3DNavierStokesSolver.solve(
        DomainBindingTestUtility.createSealedCfdBinding(mesh, air),
        { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0, inletHydraulicDiameterM: 0.2 },
        {
          maxIterations: maxIter,
          continuityTol: 1e-4,
          momentumTol: 1e-4,
          underRelaxationVelocity: 0.5,
          underRelaxationPressure: 0.2,
          underRelaxationTurbulentViscosity: 0.3,
          useTurbulenceModel: true,
          turbulenceScheme: 'SST_K_OMEGA',
          upwindScheme: 'FIRST_ORDER_UPWIND'
        }
      );
      const enforcer = new ConservationEnforcementEngine();
      const res = enforcer.evaluateIteration(
        sol.totalIterations,
        mesh,
        sol.velocity.u,
        sol.velocity.v,
        sol.velocity.w,
        sol.pressure,
        new Array(mesh.cells.length).fill(0),
        air.densityKgM3,
        air.viscosityPaS,
        0.01,
        0.5,
        0.5,
        0.2,
        sol.turbulence!.nut.map(nt => air.viscosityPaS + nt),
        {
          k: sol.turbulence!.k,
          omega: sol.turbulence!.omega,
          inletK: 1.5 * Math.pow(2.0 * 0.05, 2),
          betaStar: 0.09,
          production: sol.turbulence!.production,
          sigmaK: sol.turbulence!.sigmaK,
          wallTreatmentMode: 'LOG_LAW_WALL_FUNCTIONS'
        }
      );
      const hist = enforcer.getTelemetry().getHistory()[0];
      return { mesh, sol, res, hist };
    };

    // 1. Short duct 16x8 no longer exits at kResidual ~ 9e-4 under momentumTol=1e-4
    const short16 = runDuct(16, 8, 2.0, 250);
    expect(short16.sol.turbulence!.sigmaK).toBeDefined();
    expect(short16.sol.turbulence!.f1).toBeDefined();
    for (let i = 0; i < short16.mesh.cells.length; i++) {
      expect(short16.sol.turbulence!.f1![i]).toBeGreaterThanOrEqual(0);
      expect(short16.sol.turbulence!.f1![i]).toBeLessThanOrEqual(1);
      expect(short16.sol.turbulence!.sigmaK![i]).toBeGreaterThanOrEqual(0.5);
      expect(short16.sol.turbulence!.sigmaK![i]).toBeLessThanOrEqual(1.0);
    }
    expect(short16.sol.convergenceAudit!.turbulence.kResidual).toBeLessThanOrEqual(2e-4);
    expect(short16.hist.energy.tkeEquationRelativeError!).toBeLessThan(1e-4);
    expect(short16.hist.energy.tkeConservationMetricSemantics).toBe(
      'GLOBAL_DISCRETE_CONSERVATION_RESIDUAL_NOT_SPATIAL_TRUNCATION_ERROR'
    );

    // 2. Matched-geometry L=10m spatial refinement (8x4 -> 16x8 -> 32x16) exhibits true monotonic spatial convergence
    const l10_c = runDuct(8, 4, 10.0, 300);
    const l10_m = runDuct(16, 8, 10.0, 350);
    const l10_f = runDuct(32, 16, 10.0, 450);

    for (const c of [l10_c, l10_m, l10_f]) {
      expect(c.sol.converged).toBe(true);
      expect(c.res.decision).toBe('ACCEPT');
      expect(c.hist.energy.tkeEquationRelativeError!).toBeLessThan(2e-4);
    }

    const rFx = (l10_m.sol.monitors.forces!.viscous.Fx - l10_f.sol.monitors.forces!.viscous.Fx) /
      (l10_c.sol.monitors.forces!.viscous.Fx - l10_m.sol.monitors.forces!.viscous.Fx);
    expect(rFx).toBeGreaterThan(0);
    expect(rFx).toBeLessThan(1.0);

    const uMax = (r: typeof l10_c) => Math.max(...r.sol.velocity.u);
    const rU = (uMax(l10_m) - uMax(l10_f)) / (uMax(l10_c) - uMax(l10_m));
    expect(rU).toBeGreaterThan(0);
    expect(rU).toBeLessThan(1.0);
    console.log('[M20_WSC_TELEMETRY]', JSON.stringify({
      short16: {
        iterations: short16.sol.totalIterations,
        kResidual: short16.sol.convergenceAudit!.turbulence.kResidual,
        tkeEquationRelativeError: short16.hist.energy.tkeEquationRelativeError,
        semantics: short16.hist.energy.tkeConservationMetricSemantics
      },
      l10_c: { fx: l10_c.sol.monitors.forces!.viscous.Fx, uMax: uMax(l10_c), tkeErr: l10_c.hist.energy.tkeEquationRelativeError },
      l10_m: { fx: l10_m.sol.monitors.forces!.viscous.Fx, uMax: uMax(l10_m), tkeErr: l10_m.hist.energy.tkeEquationRelativeError },
      l10_f: { fx: l10_f.sol.monitors.forces!.viscous.Fx, uMax: uMax(l10_f), tkeErr: l10_f.hist.energy.tkeEquationRelativeError },
      rFx,
      rU
    }));
  });

  it('M20-E01 (Blocker E): executes automated NASA TMR Cp(x/c) surface comparison, separates TE base, and preserves INPUT_MISSING & NOT_PROVEN', () => {
    const cp0 = extractUpperLowerCp(aoa0_36x32_luw);
    expect(cp0.excludedBaseFaces).toBe(1);
    const cmp0UpperLadson = compareCfdSurfaceCpAgainstReference(cp0.upper, NASA_TMR_LADSON_TM100526_RE6M_AOA0.upperSurface);
    const cmp0LowerLadson = compareCfdSurfaceCpAgainstReference(cp0.lower, NASA_TMR_LADSON_TM100526_RE6M_AOA0.lowerSurface);
    const cmp0UpperGregory = compareCfdSurfaceCpAgainstReference(cp0.upper, NASA_TMR_GREGORY_RM3726_AOA0.upperSurface);

    expect(cmp0UpperLadson.rmseCp).toBeLessThan(0.06);
    expect(cmp0LowerLadson.rmseCp).toBeLessThan(0.05);
    expect(cmp0UpperGregory.rmseCp).toBeLessThan(0.09);

    const cp10Luw = extractUpperLowerCp(aoa10_36x32_luw);
    const cp10Tvd = extractUpperLowerCp(aoa10_36x32_tvd);
    const cp10Fou = extractUpperLowerCp(aoa10_36x32_fou);
    expect(cp10Luw.excludedBaseFaces).toBe(1);

    const cmp10LuwLadson = compareCfdSurfaceCpAgainstReference(cp10Luw.upper, NASA_TMR_LADSON_TM100526_RE6M_AOA10.upperSurface);
    const cmp10TvdLadson = compareCfdSurfaceCpAgainstReference(cp10Tvd.upper, NASA_TMR_LADSON_TM100526_RE6M_AOA10.upperSurface);
    const cmp10FouLadson = compareCfdSurfaceCpAgainstReference(cp10Fou.upper, NASA_TMR_LADSON_TM100526_RE6M_AOA10.upperSurface);
    const cmp10LuwGregory = compareCfdSurfaceCpAgainstReference(cp10Luw.upper, NASA_TMR_GREGORY_RM3726_AOA10.upperSurface);

    // Explicitly retain & verify AoA=10° suction-peak and trailing-edge deviations (never hidden)
    for (const cmp of [cmp10LuwLadson, cmp10TvdLadson, cmp10FouLadson]) {
      expect(cmp.rmseCp).toBeGreaterThan(0.15);
      expect(cmp.cfdMinCp).toBeGreaterThan(cmp.expMinCp + 0.5);
      expect(cmp.cfdTrailingEdgeCp).toBeLessThan(0.0);
      expect(cmp.expTrailingEdgeCp).toBeGreaterThan(0.05);
    }
    expect(cmp10LuwGregory.rmseCp).toBeGreaterThan(0.20);

    // Frozen governance invariants MUST remain untouched
    expect(LADSON_1988_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
    expect(GREGORY_OREILLY_1970_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
    for (const r of [aoa0_36x32_luw, aoa10_36x32_luw, aoa10_36x32_tvd, aoa10_36x32_fou]) {
      expect(r.sol.productionCapable).toBe(false);
      expect(r.sol.physicalQualification).toBe('NOT_PROVEN');
      expect((r.sol as unknown as Record<string, unknown>).thermalQualification ?? 'UNPROVEN').toBe('UNPROVEN');
    }
    const telemetry = {
      aoa0_luw: {
        iter: aoa0_36x32_luw.sol.totalIterations,
        term: aoa0_36x32_luw.sol.convergenceAudit?.terminationReason,
        contL1: aoa0_36x32_luw.sol.convergenceAudit?.continuity.l1,
        momLinf: aoa0_36x32_luw.sol.convergenceAudit?.momentumResidualLinf,
        pCorr: aoa0_36x32_luw.sol.convergenceAudit?.pressureCorrection,
        cl: aoa0_36x32_luw.sol.monitors.liftCoefficientCl,
        cd: aoa0_36x32_luw.sol.monitors.dragCoefficientCd,
        diag: aoa0_36x32_luw.sol.convergenceAudit?.momentumReconstructionDiagnostics,
        cpUpperRmseLadson: cmp0UpperLadson.rmseCp,
        cpLowerRmseLadson: cmp0LowerLadson.rmseCp,
        cpUpperRmseGregory: cmp0UpperGregory.rmseCp
      },
      aoa10_luw: {
        iter: aoa10_36x32_luw.sol.totalIterations,
        term: aoa10_36x32_luw.sol.convergenceAudit?.terminationReason,
        contL1: aoa10_36x32_luw.sol.convergenceAudit?.continuity.l1,
        momLinf: aoa10_36x32_luw.sol.convergenceAudit?.momentumResidualLinf,
        pCorr: aoa10_36x32_luw.sol.convergenceAudit?.pressureCorrection,
        cl: aoa10_36x32_luw.sol.monitors.liftCoefficientCl,
        cd: aoa10_36x32_luw.sol.monitors.dragCoefficientCd,
        diag: aoa10_36x32_luw.sol.convergenceAudit?.momentumReconstructionDiagnostics,
        cpUpperRmseLadson: cmp10LuwLadson.rmseCp,
        cpUpperRmseGregory: cmp10LuwGregory.rmseCp,
        cfdMinCp: cmp10LuwLadson.cfdMinCp,
        expMinCp: cmp10LuwLadson.expMinCp,
        cfdTeCp: cmp10LuwLadson.cfdTrailingEdgeCp
      },
      aoa10_tvd: {
        iter: aoa10_36x32_tvd.sol.totalIterations,
        term: aoa10_36x32_tvd.sol.convergenceAudit?.terminationReason,
        contL1: aoa10_36x32_tvd.sol.convergenceAudit?.continuity.l1,
        momLinf: aoa10_36x32_tvd.sol.convergenceAudit?.momentumResidualLinf,
        pCorr: aoa10_36x32_tvd.sol.convergenceAudit?.pressureCorrection,
        cl: aoa10_36x32_tvd.sol.monitors.liftCoefficientCl,
        cd: aoa10_36x32_tvd.sol.monitors.dragCoefficientCd,
        diag: aoa10_36x32_tvd.sol.convergenceAudit?.momentumReconstructionDiagnostics,
        cpUpperRmseLadson: cmp10TvdLadson.rmseCp
      },
      aoa10_fou: {
        iter: aoa10_36x32_fou.sol.totalIterations,
        term: aoa10_36x32_fou.sol.convergenceAudit?.terminationReason,
        contL1: aoa10_36x32_fou.sol.convergenceAudit?.continuity.l1,
        momLinf: aoa10_36x32_fou.sol.convergenceAudit?.momentumResidualLinf,
        pCorr: aoa10_36x32_fou.sol.convergenceAudit?.pressureCorrection,
        cl: aoa10_36x32_fou.sol.monitors.liftCoefficientCl,
        cd: aoa10_36x32_fou.sol.monitors.dragCoefficientCd,
        cpUpperRmseLadson: cmp10FouLadson.rmseCp
      }
    };
    console.log('[M20_TELEMETRY_SUMMARY]', JSON.stringify(telemetry));
  });
});
