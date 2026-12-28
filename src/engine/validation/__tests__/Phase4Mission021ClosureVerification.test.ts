/**
 * SECP-PHASE4-CFD — MISSION 021
 * Architectural Review Closure & Independent Physical/Numerical Verification Suite
 *
 * Strictly verifies all Mission 021 remediation and mathematical-clarity items:
 *  - M21-01: Collinear stretched exactness vs skewed-cell face-pair clamping boundedness
 *  - M21-02: Strict separation of fouFallbackFraction (alpha=0) vs partiallyLimitedFaces
 *  - M21-03: Explicit GCI_CONTRACT_PASS vs GCI_PHYSICAL_CASE_VALIDATED (= UNPROVEN) separation
 *  - M21-04: AoA=10° steady RANS & warm-start TVD continuation (Cp peak improved, steady non-convergence preserved)
 *  - M21-05: Realistic wall-treatment closure audit (tight LE localization vs TE cusp & compatible Dean duct)
 *  - M21-06: Condition-matched regional NASA Cp(x/c) error decomposition (LE/Mid/TE, Ladson PG, Gregory Re=2.88e6)
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { AirfoilMeshGenerator, type OGridReport } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import {
  Fvm3DNavierStokesSolver,
  computeMomentumDeferredConvectionTerm
} from '../../cfd3d/Fvm3DNavierStokesSolver';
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
  type AirfoilCpPoint
} from '../../benchmark/cfd/NasaTmrCpReferenceData';

interface AirfoilRunResult {
  mesh: FvmMesh3D;
  report: OGridReport;
  sol: CfdSolution3D;
  qInf: number;
}

function buildDuctMesh(nx: number, ny: number, length = 3.0, height = 0.05, depth = 0.05): FvmMesh3D {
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

  const gh = HashUtility.sha256(`m21-duct-${nx}x${ny}`);
  return {
    meshId: `m21-duct-${nx}x${ny}`,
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
      sourceRevisionHash: 'm21-001',
      bRepHash: gh,
      meshHash: HashUtility.sha256(`m-${gh}`)
    }
  };
}

function buildTwoCellLineMesh(faceCentroid: Vector3D): FvmMesh3D {
  const cells: FvmCell3D[] = [
    {
      cellId: 0,
      volume: 0.1,
      centroid: { x: 0.05, y: 0.1, z: 0.1 },
      faceIds: [0],
      neighborCellIds: [1],
      boundaryFaceIds: [],
      skewness: 0,
      aspectRatio: 1,
      nonOrthogonalityDeg: 0
    },
    {
      cellId: 1,
      volume: 0.3,
      centroid: { x: 0.25, y: 0.1, z: 0.1 },
      faceIds: [0],
      neighborCellIds: [0],
      boundaryFaceIds: [],
      skewness: 0,
      aspectRatio: 3,
      nonOrthogonalityDeg: 0
    }
  ];
  const faces: FvmFace3D[] = [
    {
      faceId: 0,
      area: 0.04,
      normal: { x: 1, y: 0, z: 0 },
      centroid: faceCentroid,
      ownerCellId: 0,
      neighborCellId: 1,
      boundaryType: 'INTERNAL'
    }
  ];
  return {
    meshId: 'm21-2cell',
    cells,
    faces,
    quality: {
      totalCells: 2,
      totalFaces: 1,
      totalBoundaryFaces: 0,
      minCellVolume: 0.1,
      maxCellVolume: 0.3,
      maxSkewness: 0,
      maxAspectRatio: 3,
      maxNonOrthogonalityDeg: 0,
      hasPositiveVolumes: true,
      hasNonzeroAreas: true,
      isClosedTopology: true,
      isNeighborConsistent: true,
      hasDegenerateCells: false,
      meshQualityStatus: 'EXCELLENT',
      passed: true
    },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 0.4, y: 0.2, z: 0.2 } }
  };
}

function runNaca0012Case(
  ns: number,
  nl: number,
  aoaDeg: number,
  reynolds: number,
  scheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD',
  maxIterations: number,
  firstCellHeight = 0.002,
  localizedWallSpacing?: Parameters<typeof AirfoilMeshGenerator.generateOGridWithReport>[0]['localizedWallSpacing'],
  relaxOverride?: { u: number; p: number; nut: number },
  initialFields?: Parameters<typeof Fvm3DNavierStokesSolver.solve>[5]
): AirfoilRunResult {
  const rho = 1.225;
  const uInf = 1.0;
  const chord = 1.0;
  const span = 0.2;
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
      underRelaxationVelocity: relaxOverride?.u ?? 0.5,
      underRelaxationPressure: relaxOverride?.p ?? 0.2,
      underRelaxationTurbulentViscosity: relaxOverride?.nut ?? 0.05,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      wallTreatment: 'LOG_LAW_WALL_FUNCTIONS',
      upwindScheme: scheme,
      useMajumdarRhieChow: true,
      strictPositivityFailClosed: true
    },
    undefined,
    refArea,
    uInf,
    initialFields
  );

  return { mesh, report, sol, qInf };
}

function extractUpperSurfaceCp(run: AirfoilRunResult): AirfoilCpPoint[] {
  const upper: AirfoilCpPoint[] = [];
  for (const f of run.mesh.faces) {
    if (f.neighborCellId !== -1 || f.boundaryType !== 'WALL') continue;
    if (Math.abs(f.centroid.y) < 1e-9 && Math.abs(f.normal.y) < 1e-2) continue;
    if (f.centroid.y > 0) {
      upper.push({ xc: f.centroid.x, cp: run.sol.pressure[f.ownerCellId] / run.qInf });
    }
  }
  return upper.sort((a, b) => a.xc - b.xc);
}

function computeRegionalCpRmse(
  cfdUpper: readonly AirfoilCpPoint[],
  refUpper: readonly AirfoilCpPoint[],
  prandtlGlauertMach = 0.0
) {
  const beta = Math.sqrt(Math.max(1e-6, 1.0 - prandtlGlauertMach * prandtlGlauertMach));
  const interp = (x: number): number => {
    if (x <= cfdUpper[0].xc) return cfdUpper[0].cp;
    if (x >= cfdUpper[cfdUpper.length - 1].xc) return cfdUpper[cfdUpper.length - 1].cp;
    for (let i = 0; i < cfdUpper.length - 1; i++) {
      if (x >= cfdUpper[i].xc && x <= cfdUpper[i + 1].xc) {
        const t = (x - cfdUpper[i].xc) / Math.max(cfdUpper[i + 1].xc - cfdUpper[i].xc, 1e-12);
        return cfdUpper[i].cp + t * (cfdUpper[i + 1].cp - cfdUpper[i].cp);
      }
    }
    return cfdUpper[cfdUpper.length - 1].cp;
  };
  const le: number[] = [];
  const mid: number[] = [];
  const te: number[] = [];
  const all: number[] = [];
  for (const r of refUpper) {
    const err = interp(r.xc) / beta - r.cp;
    all.push(err);
    if (r.xc < 0.1) le.push(err);
    else if (r.xc <= 0.85) mid.push(err);
    else te.push(err);
  }
  const rmse = (arr: number[]) => (arr.length > 0 ? Math.sqrt(arr.reduce((s, v) => s + v * v, 0) / arr.length) : 0);
  return {
    rmseAll: rmse(all),
    rmseLE: rmse(le),
    rmseMid: rmse(mid),
    rmseTE: rmse(te),
    cfdMinCp: Math.min(...cfdUpper.map(p => p.cp / beta)),
    refMinCp: Math.min(...refUpper.map(p => p.cp))
  };
}

function makeCleanSyntheticGrid(overrides: Partial<GridSolutionEvidence> & { level: 'C' | 'M' | 'F' }): GridSolutionEvidence {
  const presets = {
    C: { meshHash: 'm-c', solutionStateHash: 's-c', CL: 0.550, CD: 0.0145, Cm: -0.010, cells: 800, faces: 2400, characteristicLength: 0.04, firstLayerHeight: 0.004 },
    M: { meshHash: 'm-m', solutionStateHash: 's-m', CL: 0.562, CD: 0.0129, Cm: -0.0112, cells: 1800, faces: 5400, characteristicLength: 0.04 / 1.5, firstLayerHeight: 0.004 / 1.5 },
    F: { meshHash: 'm-f', solutionStateHash: 's-f', CL: 0.567333, CD: 0.012189, Cm: -0.011733, cells: 4050, faces: 12150, characteristicLength: 0.04 / 2.25, firstLayerHeight: 0.004 / 2.25 }
  }[overrides.level];
  return {
    ...presets,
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

describe('SECP-PHASE4-CFD Mission 021 — Closure & Verification Matrix', () => {
  let aoa10_36x32_fou: AirfoilRunResult;
  let aoa10_36x32_warmTvd: AirfoilRunResult;

  beforeAll(() => {
    initializeAuthorityHandshake();
    aoa10_36x32_fou = runNaca0012Case(36, 32, 10.0, 6e6, 'FIRST_ORDER_UPWIND', 230);
    aoa10_36x32_warmTvd = runNaca0012Case(
      36,
      32,
      10.0,
      6e6,
      'BOUNDED_SECOND_ORDER_TVD',
      40,
      0.002,
      undefined,
      { u: 0.3, p: 0.12, nut: 0.03 },
      {
        u: aoa10_36x32_fou.sol.velocity.u,
        v: aoa10_36x32_fou.sol.velocity.v,
        w: aoa10_36x32_fou.sol.velocity.w,
        p: aoa10_36x32_fou.sol.pressure,
        k: aoa10_36x32_fou.sol.turbulence?.k,
        omega: aoa10_36x32_fou.sol.turbulence?.omega,
        nut: aoa10_36x32_fou.sol.turbulence?.nut
      }
    );
  }, 240000);

  it('M21-01: distinguishes collinear linear-field exactness from skewed-cell face-pair bounded clamping', () => {
    // 2D linear scalar velocity: u(x, y) = 1.0 + 2.0*x + 5.0*y
    // Cell 0 centroid (0.05, 0.10) => u0 = 1.60
    // Cell 1 centroid (0.25, 0.10) => u1 = 2.00 (dPhi = +0.40)
    // Case A (collinear face centroid at (0.10, 0.10)): exact u(fc) = 1.70 in [1.60, 2.00] -> zero limiting, exact linear reproduction
    const mAligned = buildTwoCellLineMesh({ x: 0.1, y: 0.1, z: 0.1 });
    const uVals = [1.6, 2.0];
    const zVals = [0.0, 0.0];
    const gradLin = [{ x: 2.0, y: 5.0, z: 0.0 }, { x: 2.0, y: 5.0, z: 0.0 }];
    const gradZ = [{ x: 0.0, y: 0.0, z: 0.0 }, { x: 0.0, y: 0.0, z: 0.0 }];

    const alignedRes = computeMomentumDeferredConvectionTerm({
      scheme: 'LINEAR_UPWIND',
      cellId: 0,
      neighborId: 1,
      fluxOutward: 1.0,
      mesh: mAligned,
      face: mAligned.faces[0],
      u: uVals,
      v: zVals,
      w: zVals,
      gradU: gradLin,
      gradV: gradZ,
      gradW: gradZ,
      limiterU: [1, 1],
      limiterV: [1, 1],
      limiterW: [1, 1],
      centralBlendingBeta: 0.5,
      tvdLimiter: 'VAN_LEER'
    });
    expect(alignedRes.isOvershoot).toBe(false);
    expect(alignedRes.isExtremaLimited).toBe(false);
    expect(alignedRes.isFouFallback).toBe(false);
    expect(alignedRes.alphaAvg).toBeCloseTo(0.25, 12);
    expect(alignedRes.du).toBeCloseTo(-0.1, 12); // -1.0 * (1.70 - 1.60)

    // Case B (skewed face centroid laterally offset to (0.10, 0.25)):
    // Exact linear field u(0.10, 0.25) = 1.0 + 0.2 + 1.25 = 2.45 > u1 = 2.00 (legitimately outside [u0, u1]!)
    // Strict face-pair clamping keeps phi_face bounded in [u0, u1] (clamping inc to dPhi => alpha = 1.0, not exact skewed value).
    const mSkewed = buildTwoCellLineMesh({ x: 0.1, y: 0.25, z: 0.1 });
    const skewedRes = computeMomentumDeferredConvectionTerm({
      scheme: 'LINEAR_UPWIND',
      cellId: 0,
      neighborId: 1,
      fluxOutward: 1.0,
      mesh: mSkewed,
      face: mSkewed.faces[0],
      u: uVals,
      v: zVals,
      w: zVals,
      gradU: gradLin,
      gradV: gradZ,
      gradW: gradZ,
      limiterU: [1, 1],
      limiterV: [1, 1],
      limiterW: [1, 1],
      centralBlendingBeta: 0.5,
      tvdLimiter: 'VAN_LEER'
    });
    expect(skewedRes.isOvershoot).toBe(false);
    expect(skewedRes.isExtremaLimited).toBe(true);
    expect(skewedRes.isFouFallback).toBe(false); // Clamped to alpha=1.0 downwind bound, NOT FOU fallback
    expect(skewedRes.alphaAvg).toBeCloseTo(1.0, 12);
    expect(skewedRes.du).toBeCloseTo(-0.4, 12); // Clamped to u1=2.00 instead of 2.45
  });

  it('M21-02: verifies fouFallbackFraction isolates alpha=0 FOU fallbacks from partial/downwind limiting', () => {
    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 8.0,
      numSurfacePoints: 24,
      numNormalLayers: 16,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.015,
      growthRate: 1.25,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: 0.0,
      farFieldUniformBlend: 0.5,
      leadingEdgeClusterStrength: 2.0,
      strict: false
    });
    const sol = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: 1.225, viscosityPaS: 2.0417e-7 }),
      {
        maxIterations: 150,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.7,
        underRelaxationPressure: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'LOG_LAW_WALL_FUNCTIONS',
        upwindScheme: 'LINEAR_UPWIND'
      }
    );
    const md = sol.convergenceAudit!.momentumReconstructionDiagnostics!;
    expect(md.extremaOvershootFaces).toBe(0);
    expect(md.partiallyLimitedFaces ?? 0).toBeGreaterThan(50);
    expect(md.fouFallbackFaces ?? Infinity).toBeLessThan(md.partiallyLimitedFaces!);
    expect(md.fouFallbackFraction).toBeLessThan(0.05);
    expect(md.smoothFaces + md.extremaLimitedFaces + md.flatOrZeroFluxFaces).toBe(md.totalInternalFaces);
  }, 120000);

  it('M21-03: enforces explicit GCI_CONTRACT_PASS vs GCI_PHYSICAL_CASE_VALIDATED (= UNPROVEN) separation', () => {
    const cleanInput = {
      coarse: makeCleanSyntheticGrid({ level: 'C' }),
      medium: makeCleanSyntheticGrid({ level: 'M' }),
      fine: makeCleanSyntheticGrid({ level: 'F' }),
      refinementRatios: { r21: 1.5, r32: 1.5 },
      observable: 'CL' as const
    };
    const contractOnly = GciEngine.evaluateStrictContract(cleanInput);
    expect(contractOnly.validated).toBe(true);
    expect(contractOnly.contractValidationStatus).toBe('GCI_CONTRACT_PASS');
    expect(contractOnly.physicalCaseStatus).toBe('UNPROVEN');
    expect(contractOnly.physicalQualificationNote).toContain('GCI_CONTRACT_PASS only');

    // Partial physical evidence (wall incompatible or reference unmatched) MUST remain UNPROVEN
    const incompletePhys = GciEngine.evaluateStrictContract({
      ...cleanInput,
      physicalEvidence: {
        steadyRansConverged: true,
        wallTreatmentCompatible: false,
        experimentalReferenceMatched: true
      }
    });
    expect(incompletePhys.contractValidationStatus).toBe('GCI_CONTRACT_PASS');
    expect(incompletePhys.physicalCaseStatus).toBe('UNPROVEN');

    // Structural failure forces both contract and physical status to fail/UNPROVEN
    const failedContract = GciEngine.evaluateStrictContract({
      ...cleanInput,
      fine: makeCleanSyntheticGrid({ level: 'F', wallTreatmentCompatible: false })
    });
    expect(failedContract.validated).toBe(false);
    expect(failedContract.contractValidationStatus).toBe('GCI_CONTRACT_FAIL');
    expect(failedContract.physicalCaseStatus).toBe('UNPROVEN');
  });

  it('M21-04: verifies AoA=10° warm-start TVD continuation improves LE Cp while keeping steady RANS honestly unconverged', () => {
    expect(aoa10_36x32_fou.sol.convergenceAudit?.terminationReason).toBe('CONVERGED');

    // Warm-starting BOUNDED_SECOND_ORDER_TVD from converged FOU drastically recovers leading-edge suction Cp
    // without fabricating steady RANS convergence (kResidual remains > 0.1, forceStabilityPassed === false).
    expect(aoa10_36x32_warmTvd.sol.convergenceAudit?.terminationReason).toBe('MAX_ITERATIONS_REACHED');
    expect(aoa10_36x32_warmTvd.sol.convergenceAudit?.forceStabilityPassed).toBe(false);
    expect(aoa10_36x32_warmTvd.sol.convergenceAudit!.turbulence.kResidual).toBeGreaterThan(0.1);
    expect(aoa10_36x32_warmTvd.sol.monitors.dragCoefficientCd).toBeLessThan(aoa10_36x32_fou.sol.monitors.dragCoefficientCd);

    const fouCmp = computeRegionalCpRmse(extractUpperSurfaceCp(aoa10_36x32_fou), NASA_TMR_LADSON_TM100526_RE6M_AOA10.upperSurface, 0);
    const warmCmp = computeRegionalCpRmse(extractUpperSurfaceCp(aoa10_36x32_warmTvd), NASA_TMR_LADSON_TM100526_RE6M_AOA10.upperSurface, 0);
    expect(warmCmp.rmseLE).toBeLessThan(0.25);
    expect(fouCmp.rmseLE).toBeGreaterThan(0.7);
    expect(warmCmp.cfdMinCp).toBeLessThan(-3.5);
  });

  it('M21-05: audits realistic wall-treatment closure on NACA0012 (LE localized vs TE cusp) vs compatible 32x16 Dean channel', () => {
    const tightLocRun = runNaca0012Case(
      40,
      36,
      0.0,
      6e6,
      'LINEAR_UPWIND',
      120,
      0.0009,
      {
        stagnationMultiplier: 2.8,
        stagnationCenterXc: 0.0,
        stagnationCenterYc: 0.0,
        radiusChordFraction: 0.012,
        trailingEdgeMultiplier: 1.0
      }
    );
    const wte = tightLocRun.sol.turbulence!.wallTreatmentEvidence!;
    expect(tightLocRun.report.accepted).toBe(true);
    expect(tightLocRun.report.quality.maxNonOrthogonalityDeg).toBeLessThanOrEqual(70);
    expect(wte.excessiveYPlusWallFaces).toBe(0);
    expect(wte.incompatibleWallFaces).toBeLessThanOrEqual(3); // Isolates only LE stagnation / TE closure cusp
    expect(wte.viscousSublayerWallFaces).toBe(1);             // Single blunt TE base face at uTan -> 0
    expect(wte.compatible).toBe(false);

    // Contrast with fully-developed 2D Dean channel (Re_H = 5e4) where 100% of wall faces satisfy 30 <= y+ <= 300
    const air = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };
    const Ub = (5e4 * air.viscosityPaS) / (air.densityKgM3 * 0.05);
    const duct = buildDuctMesh(24, 16, 3.0, 0.05, 0.05);
    const ductSol = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(duct, air),
      { inletVelocityMS: { x: Ub, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 5.0, inletHydraulicDiameterM: 0.05 },
      {
        maxIterations: 150,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        underRelaxationTurbulentViscosity: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'LOG_LAW_WALL_FUNCTIONS',
        upwindScheme: 'BOUNDED_SECOND_ORDER_TVD'
      }
    );
    expect(ductSol.converged).toBe(true);
    expect(ductSol.turbulence!.wallTreatmentEvidence!.compatible).toBe(true);
    expect(ductSol.turbulence!.wallTreatmentEvidence!.incompatibleWallFaces).toBe(0);
  }, 180000);

  it('M21-06: decomposes Cp(x/c) regional errors under matched Ladson (M=0.3 PG & incomp) and Gregory (Re=2.88e6) conditions while preserving frozen invariants', () => {
    const aoa0_36x32_re6m = runNaca0012Case(36, 32, 0.0, 6e6, 'LINEAR_UPWIND', 110);
    const aoa0_24x22_re288m = runNaca0012Case(24, 22, 0.0, 2.88e6, 'LINEAR_UPWIND', 130);

    const aoa0LadsonIncomp = computeRegionalCpRmse(extractUpperSurfaceCp(aoa0_36x32_re6m), NASA_TMR_LADSON_TM100526_RE6M_AOA0.upperSurface, 0.0);
    const aoa0LadsonPg = computeRegionalCpRmse(extractUpperSurfaceCp(aoa0_36x32_re6m), NASA_TMR_LADSON_TM100526_RE6M_AOA0.upperSurface, 0.3);
    const aoa0GregoryMatched = computeRegionalCpRmse(extractUpperSurfaceCp(aoa0_24x22_re288m), NASA_TMR_GREGORY_RM3726_AOA0.upperSurface, 0.0);
    const aoa10GregoryMismatch = computeRegionalCpRmse(extractUpperSurfaceCp(aoa10_36x32_fou), NASA_TMR_GREGORY_RM3726_AOA10.upperSurface, 0.0);
    const aoa10LadsonWarmTvd = computeRegionalCpRmse(extractUpperSurfaceCp(aoa10_36x32_warmTvd), NASA_TMR_LADSON_TM100526_RE6M_AOA10.upperSurface, 0.0);

    // AoA=0° mid-chord & TE Cp agree within < 0.05; PG M=0.3 adjustment quantifies compressibility offset
    expect(aoa0LadsonIncomp.rmseMid).toBeLessThan(0.04);
    expect(aoa0LadsonIncomp.rmseTE).toBeLessThan(0.04);
    expect(aoa0LadsonPg.rmseAll).toBeLessThan(0.07);
    expect(aoa0GregoryMatched.rmseMid).toBeLessThan(0.03);

    // AoA=10° Re=6e6 warm TVD reduces LE RMSE cleanly, whereas mismatched Re=2.88e6 Gregory LE RMSE exceeds 1.5
    expect(aoa10LadsonWarmTvd.rmseAll).toBeLessThan(0.25);
    expect(aoa10GregoryMismatch.rmseLE).toBeGreaterThan(1.5);

    // Frozen invariants strictly preserved
    expect(LADSON_1988_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
    expect(GREGORY_OREILLY_1970_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
    for (const run of [aoa0_36x32_re6m, aoa0_24x22_re288m, aoa10_36x32_fou, aoa10_36x32_warmTvd]) {
      expect(run.sol.productionCapable).toBe(false);
      expect(run.sol.physicalQualification).toBe('NOT_PROVEN');
      expect((run.sol as unknown as Record<string, unknown>).thermalQualification ?? 'UNPROVEN').toBe('UNPROVEN');
    }
  }, 150000);
});
