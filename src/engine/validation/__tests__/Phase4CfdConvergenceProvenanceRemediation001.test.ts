/**
 * SECP-PHASE4-CFD-CONVERGENCE-PROVENANCE-AUTHORITY-REMEDIATION-001
 *
 * Independent verification & adversarial suite for P0/P1 remediations:
 *   1. P0-1: IC(0)-PCG fail-closed convergence authority (independent of capturePoissonStats)
 *      & unclamped velocity divergence detection.
 *   2. P0-2: Domain-size-invariant SST inlet omega/k derivation & boundary isolation.
 *   3. P0-3: Canonical numericalStatus integrity & turbulence gate/audit threshold alignment.
 *   4. P0-4: Honest fail-closed provenanceIntegrity (rejects auto-sealed & test-utility trust,
 *      detects full-mesh tampering) and full-field solutionStateHash sensitivity past cell #100.
 *   5. P1: getCellMomentumBudget operator parity with non-orthogonal cross-diffusion, TVD,
 *      and WALL_RESOLVED_LOW_RE mode.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import {
  Fvm3DNavierStokesSolver,
  derivePhysicalInletTurbulence,
  computeFullMeshContentHash,
  computeCanonicalNumericalStatus
} from '../../cfd3d/Fvm3DNavierStokesSolver';
import { solvePressurePoissonIc0Pcg } from '../../cfd3d/fvm/PressurePoissonIc0Pcg';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { FvmMesh3D, FvmCell3D, FvmFace3D, Vector3D } from '../../cfd3d/Fvm3DTypes';
import { HashUtility } from '../../cfd3d/HashUtility';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { BRepKernel } from '../../cad-kernel/brep/BRepKernel';
import { CFDAdapter } from '../../cad-kernel/cfd/CFDAdapter';
import { CanonicalDomainBindingEngine } from '../../crossdomain/CanonicalDomainBindingEngine';
import { CfdToCoreBinding } from '../../crossdomain/CanonicalDomainBinding';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { issueSealingCapability } from '../../simulation/SimulationSealingAuthorization';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';

function buildStructuredDuctMesh(opts: {
  nx: number;
  ny: number;
  length?: number;
  height?: number;
  depth?: number;
  skewTan?: number;
}): FvmMesh3D {
  const nx = opts.nx;
  const ny = opts.ny;
  const length = opts.length ?? 1.0;
  const height = opts.height ?? 0.04;
  const depth = opts.depth ?? 0.02;
  const skewTan = opts.skewTan ?? 0.0;
  const dx = length / nx;
  const dy = height / ny;
  const dz = depth;
  const idx = (i: number, j: number) => j * nx + i;

  const cells: FvmCell3D[] = [];
  const faces: FvmFace3D[] = [];

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const cy = (j + 0.5) * dy;
      const cx = (i + 0.5) * dx + skewTan * cy;
      cells.push({
        cellId: idx(i, j),
        volume: dx * dy * dz,
        centroid: { x: cx, y: cy, z: 0.5 * dz },
        faceIds: [],
        neighborCellIds: [],
        boundaryFaceIds: [],
        skewness: skewTan > 0 ? 0.15 : 0,
        aspectRatio: Math.max(dx / dy, dy / dx),
        nonOrthogonalityDeg: (Math.atan(skewTan) * 180) / Math.PI,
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
      ...(boundaryType === 'WALL' ? { u_bc: 0, v_bc: 0, w_bc: 0 } : {}),
      ...(boundaryType === 'INLET' ? { u_bc: 1.0, v_bc: 0, w_bc: 0 } : {})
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

  const nLen = Math.hypot(1, skewTan);
  const nxSkew = 1 / nLen;
  const nySkew = -skewTan / nLen;
  const areaSkew = dy * nLen * dz;

  for (let j = 0; j < ny; j++) {
    const cy = (j + 0.5) * dy;
    const cz = 0.5 * dz;
    pushFace(idx(0, j), -1, { x: -nxSkew, y: -nySkew, z: 0 }, areaSkew, { x: skewTan * cy, y: cy, z: cz }, 'INLET');
    for (let i = 0; i < nx - 1; i++) {
      pushFace(idx(i, j), idx(i + 1, j), { x: nxSkew, y: nySkew, z: 0 }, areaSkew, { x: (i + 1) * dx + skewTan * cy, y: cy, z: cz }, 'INTERNAL');
    }
    pushFace(idx(nx - 1, j), -1, { x: nxSkew, y: nySkew, z: 0 }, areaSkew, { x: length + skewTan * cy, y: cy, z: cz }, 'OUTLET');
  }

  for (let i = 0; i < nx; i++) {
    const cz = 0.5 * dz;
    const areaY = dx * dz;
    pushFace(idx(i, 0), -1, { x: 0, y: -1, z: 0 }, areaY, { x: (i + 0.5) * dx, y: 0, z: cz }, 'WALL');
    for (let j = 0; j < ny - 1; j++) {
      const yf = (j + 1) * dy;
      pushFace(idx(i, j), idx(i, j + 1), { x: 0, y: 1, z: 0 }, areaY, { x: (i + 0.5) * dx + skewTan * yf, y: yf, z: cz }, 'INTERNAL');
    }
    pushFace(idx(i, ny - 1), -1, { x: 0, y: 1, z: 0 }, areaY, { x: (i + 0.5) * dx + skewTan * height, y: height, z: cz }, 'WALL');
  }

  const areaZ = dx * dy;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c = cells[idx(i, j)].centroid;
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: -1 }, areaZ, { x: c.x, y: c.y, z: 0 }, 'SYMMETRY');
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: 1 }, areaZ, { x: c.x, y: c.y, z: dz }, 'SYMMETRY');
    }
  }

  const gh = HashUtility.sha256(`remediation-duct-${nx}x${ny}-${length}-${height}-${skewTan}`);
  const mesh: FvmMesh3D = {
    meshId: `remediation-duct-${nx}x${ny}`,
    cells,
    faces,
    boundingBox: {
      min: { x: 0, y: 0, z: 0 },
      max: { x: length + skewTan * height, y: height, z: depth }
    },
    quality: {
      totalCells: cells.length,
      totalFaces: faces.length,
      totalBoundaryFaces: faces.filter(f => f.neighborCellId === -1).length,
      minCellVolume: dx * dy * dz,
      maxCellVolume: dx * dy * dz,
      maxSkewness: skewTan > 0 ? 0.15 : 0,
      maxAspectRatio: Math.max(dx / dy, dy / dx),
      maxNonOrthogonalityDeg: (Math.atan(skewTan) * 180) / Math.PI,
      hasPositiveVolumes: true,
      hasNonzeroAreas: true,
      isClosedTopology: true,
      isNeighborConsistent: true,
      hasDegenerateCells: false,
      meshQualityStatus: skewTan > 0 ? 'GOOD' : 'EXCELLENT',
      passed: true
    },
    provenance: {
      sourceGeometryHash: gh,
      sourceRevisionHash: 'REV-REM-001',
      bRepHash: gh,
      meshHash: HashUtility.sha256(`mh-${gh}`)
    }
  };
  return mesh;
}

describe('SECP-PHASE4-CFD-CONVERGENCE-PROVENANCE-AUTHORITY-REMEDIATION-001', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  // ---------------------------------------------------------------------------
  // P0-1: IC(0)-PCG Convergence Authority & Dead Divergence Branch
  // ---------------------------------------------------------------------------
  it('P0-1A: solvePressurePoissonIc0Pcg fails closed on exhaustion, non-finite RHS, and invalid SPD matrices', () => {
    // 4x4 2D Poisson grid (16 cells, cell 15 has Dirichlet outlet conductance) so IC(0) requires >1 iteration
    const nx = 4, ny = 4;
    const numCells = nx * ny;
    const cellDiag = new Float64Array(numCells);
    const edgeFaces: { a: number; b: number; w: number }[] = [];
    const adj: [number, number][][] = Array.from({ length: numCells }, () => []);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        if (i + 1 < nx) {
          const fid = edgeFaces.length;
          edgeFaces.push({ a: c, b: c + 1, w: 1.0 });
          adj[c].push([c + 1, fid]);
          adj[c + 1].push([c, fid]);
          cellDiag[c] += 1.0;
          cellDiag[c + 1] += 1.0;
        }
        if (j + 1 < ny) {
          const fid = edgeFaces.length;
          edgeFaces.push({ a: c, b: c + nx, w: 1.0 });
          adj[c].push([c + nx, fid]);
          adj[c + nx].push([c, fid]);
          cellDiag[c] += 1.0;
          cellDiag[c + nx] += 1.0;
        }
      }
    }
    cellDiag[numCells - 1] += 1.0; // outlet boundary face
    const faceOffDiag = new Float64Array(edgeFaces.map(e => e.w));
    const cellNbStart = new Int32Array(numCells + 1);
    const cellLowerStart = new Int32Array(numCells + 1);
    const flatIdx: number[] = [];
    const flatFace: number[] = [];
    for (let c = 0; c < numCells; c++) {
      adj[c].sort((a, b) => a[0] - b[0]);
      cellNbStart[c + 1] = cellNbStart[c] + adj[c].length;
      let lower = 0;
      for (const [nb, fid] of adj[c]) {
        flatIdx.push(nb);
        flatFace.push(fid);
        if (nb < c) lower++;
      }
      cellLowerStart[c + 1] = cellLowerStart[c] + lower;
    }
    const cellNbIdx = new Int32Array(flatIdx);
    const cellNbFace = new Int32Array(flatFace);
    const rhs = new Float64Array(numCells);
    for (let c = 0; c < numCells; c++) rhs[c] = (c % 2 === 0 ? 1.0 : -0.5) * (c + 1);
    const sol = new Array<number>(numCells).fill(0);

    // 1) Exhaustion (maxIterations = 1 on 4x4 2D Laplacian with tol 1e-12)
    const exhausted = solvePressurePoissonIc0Pcg({
      numCells,
      cellDiag,
      faceOffDiag,
      rhs,
      cellNbStart,
      cellNbIdx,
      cellNbFace,
      cellLowerStart,
      hasOutlet: true,
      relTol: 1e-12,
      maxIterations: 1,
      solutionOut: sol
    });
    expect(exhausted.converged).toBe(false);
    expect(exhausted.failureReason).toBe('MAX_ITERATIONS_REACHED');

    // 2) Full convergence with sufficient iterations
    const converged = solvePressurePoissonIc0Pcg({
      numCells,
      cellDiag,
      faceOffDiag,
      rhs,
      cellNbStart,
      cellNbIdx,
      cellNbFace,
      cellLowerStart,
      hasOutlet: true,
      relTol: 1e-10,
      maxIterations: 50,
      solutionOut: sol
    });
    expect(converged.converged).toBe(true);
    expect(converged.failureReason).toBe('NONE');
    expect(converged.relativeResidual).toBeLessThanOrEqual(1e-10);

    // 3) Non-finite RHS
    const nanRhs = new Float64Array([1, Number.NaN, 0, 0]);
    const nonFinite = solvePressurePoissonIc0Pcg({
      numCells,
      cellDiag,
      faceOffDiag,
      rhs: nanRhs,
      cellNbStart,
      cellNbIdx,
      cellNbFace,
      cellLowerStart,
      hasOutlet: true,
      relTol: 1e-8,
      maxIterations: 50,
      solutionOut: sol
    });
    expect(nonFinite.converged).toBe(false);
    expect(nonFinite.failureReason).toBe('NON_FINITE_RESIDUAL');

    // 4) Non-SPD negative diagonal or diagonal smaller than off-diagonal sum
    const badDiag = new Float64Array(cellDiag);
    badDiag[0] = -1;
    const badSpd = solvePressurePoissonIc0Pcg({
      numCells,
      cellDiag: badDiag,
      faceOffDiag,
      rhs,
      cellNbStart,
      cellNbIdx,
      cellNbFace,
      cellLowerStart,
      hasOutlet: true,
      relTol: 1e-8,
      maxIterations: 50,
      solutionOut: sol
    });
    expect(badSpd.converged).toBe(false);
    expect(badSpd.failureReason).toBe('INVALID_SPD_MATRIX');

    const nonDomDiag = new Float64Array(cellDiag);
    nonDomDiag[5] = 1.0; // interior cell 5 has 4 neighbors summing to 4.0 > 1.0
    const badDom = solvePressurePoissonIc0Pcg({
      numCells,
      cellDiag: nonDomDiag,
      faceOffDiag,
      rhs,
      cellNbStart,
      cellNbIdx,
      cellNbFace,
      cellLowerStart,
      hasOutlet: true,
      relTol: 1e-8,
      maxIterations: 50,
      solutionOut: sol
    });
    expect(badDom.converged).toBe(false);
    expect(badDom.failureReason).toBe('INVALID_SPD_MATRIX');
  });

  it('P0-1B: solver fails closed when Poisson PCG fails even with capturePoissonStats = false', () => {
    const prevCapture = Fvm3DNavierStokesSolver.capturePoissonStats;
    Fvm3DNavierStokesSolver.capturePoissonStats = false;
    try {
      const mesh = buildStructuredDuctMesh({ nx: 8, ny: 4 });
      const fluid = { densityKgM3: 1.225, viscosityPaS: 1.8e-5 };
      const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);
      const sol = Fvm3DNavierStokesSolver.solve(
        binding,
        { inletVelocityMS: { x: 1.0, y: 0, z: 0 }, outletPressurePa: 0 },
        {
          maxIterations: 35,
          continuityTol: 1e-2,
          momentumTol: 1e-2,
          useTurbulenceModel: false,
          turbulenceScheme: 'LAMINAR',
          poissonMaxIterations: 1,
          poissonTol: 1e-12
        }
      );

      expect(sol.convergenceAudit?.poissonConverged).toBe(false);
      expect(sol.convergenceAudit?.poissonFailureReason).toBe('MAX_ITERATIONS_REACHED');
      expect((sol.convergenceAudit?.poissonFailureCount ?? 0)).toBeGreaterThan(0);
      expect(sol.convergenceAudit?.pressurePassed).toBe(false);
      expect(sol.converged).toBe(false);
      expect(sol.numericalStatus).toBe('ILL_CONDITIONED');
      expect(sol.iterationHistory[0].poissonConverged).toBe(false);
      expect(sol.iterationHistory[0].poissonFailureReason).toBe('MAX_ITERATIONS_REACHED');
    } finally {
      Fvm3DNavierStokesSolver.capturePoissonStats = prevCapture;
    }
  });

  it('P0-1C: pre-clamp velocity explosion (>100x U_ref) triggers DIVERGED and UNSTABLE instead of dead branch', () => {
    const mesh = buildStructuredDuctMesh({ nx: 6, ny: 3, length: 0.2, height: 0.02 });
    const fluid = { densityKgM3: 1.225, viscosityPaS: 1.8e-5 };
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);

    // Deliberately extreme initial pressure impulse & aggressive over-relaxation to force pre-clamp velocity > 100 * U_ref
    const pBad = mesh.cells.map((_, idx) => (idx % 2 === 0 ? 5e5 : -5e5));
    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      { inletVelocityMS: { x: 1.0, y: 0, z: 0 }, outletPressurePa: 0 },
      {
        maxIterations: 25,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 1.0,
        underRelaxationPressure: 2.0,
        useTurbulenceModel: false,
        turbulenceScheme: 'LAMINAR'
      },
      undefined,
      undefined,
      { p: pBad }
    );

    const lastHist = sol.iterationHistory[sol.iterationHistory.length - 1];
    expect(sol.converged).toBe(false);
    expect(sol.numericalQualification?.terminationReason).toBe('DIVERGED');
    expect(sol.numericalStatus).toBe('UNSTABLE');
    expect((lastHist.maxUnclampedVelocityMS ?? 0) > 100.0 || Math.abs(lastHist.maxPressure ?? 0) > 1e7).toBe(true);
    // Clamped velocity field itself remains bounded at 20x U_ref when triggered via velocity
    if ((lastHist.maxUnclampedVelocityMS ?? 0) > 100.0) {
      expect(lastHist.maxVelocityMS).toBeLessThanOrEqual(20.0 + 1e-9);
    }
  });

  // ---------------------------------------------------------------------------
  // P0-2: SST Inlet omega Authority & Domain-Size Invariance
  // ---------------------------------------------------------------------------
  it('P0-2A: derivePhysicalInletTurbulence is domain-size invariant and responds to explicit physical specs', () => {
    const rho = 1.225;
    const mu = 1.8e-5;
    const uRef = 10.0;

    const defaultTurb = derivePhysicalInletTurbulence(rho, mu, uRef, {
      inletVelocityMS: { x: uRef, y: 0, z: 0 },
      outletPressurePa: 0,
      wallTurbulenceIntensity: 5.0
    });
    expect(defaultTurb.source).toBe('DEFAULT_EDDY_VISCOSITY_RATIO');
    expect(defaultTurb.eddyViscosityRatio).toBeCloseTo(10.0, 8);

    const lowIntensity = derivePhysicalInletTurbulence(rho, mu, uRef, {
      inletVelocityMS: { x: uRef, y: 0, z: 0 },
      outletPressurePa: 0,
      wallTurbulenceIntensity: 1.0
    });
    expect(lowIntensity.kInlet).toBeLessThan(defaultTurb.kInlet);

    const explicitOmega = derivePhysicalInletTurbulence(rho, mu, uRef, {
      inletVelocityMS: { x: uRef, y: 0, z: 0 },
      outletPressurePa: 0,
      wallTurbulenceIntensity: 2.0,
      inletOmega: 250.0
    });
    expect(explicitOmega.source).toBe('EXPLICIT_OMEGA');
    expect(explicitOmega.omegaInlet).toBe(250.0);

    const explicitRatio = derivePhysicalInletTurbulence(rho, mu, uRef, {
      inletVelocityMS: { x: uRef, y: 0, z: 0 },
      outletPressurePa: 0,
      inletEddyViscosityRatio: 2.5
    });
    expect(explicitRatio.source).toBe('EXPLICIT_EDDY_VISCOSITY_RATIO');
    expect(explicitRatio.eddyViscosityRatio).toBeCloseTo(2.5, 8);

    const explicitDh = derivePhysicalInletTurbulence(rho, mu, uRef, {
      inletVelocityMS: { x: uRef, y: 0, z: 0 },
      outletPressurePa: 0,
      inletHydraulicDiameterM: 0.04
    });
    expect(explicitDh.source).toBe('EXPLICIT_HYDRAULIC_DIAMETER');
    expect(explicitDh.omegaInlet).toBeGreaterThan(0);

    expect(() =>
      derivePhysicalInletTurbulence(rho, mu, uRef, {
        inletVelocityMS: { x: uRef, y: 0, z: 0 },
        outletPressurePa: 0,
        inletOmega: -5
      })
    ).toThrow(/INLET_TURBULENCE_INVALID/);
  });

  it('P0-2B: SST freestream omega & nut stay invariant when domain farFieldRadius / boundingBox increases 4x', () => {
    const fluid = { densityKgM3: 1.225, viscosityPaS: 1.8e-5 };
    const { mesh: meshSmall } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.1,
      farFieldRadius: 8.0,
      numSurfacePoints: 16,
      numNormalLayers: 6,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.01,
      growthRate: 1.3,
      freestreamSpeedMS: 15.0
    });
    const { mesh: meshLarge } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.1,
      farFieldRadius: 32.0,
      numSurfacePoints: 16,
      numNormalLayers: 6,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.01,
      growthRate: 1.3,
      freestreamSpeedMS: 15.0
    });

    const solSmall = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(meshSmall, fluid),
      { inletVelocityMS: { x: 15.0, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 1.0 },
      { maxIterations: 2, turbulenceScheme: 'SST_K_OMEGA', useTurbulenceModel: true, wallTreatment: 'LOG_LAW_WALL_FUNCTIONS' }
    );
    const solLarge = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(meshLarge, fluid),
      { inletVelocityMS: { x: 15.0, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 1.0 },
      { maxIterations: 2, turbulenceScheme: 'SST_K_OMEGA', useTurbulenceModel: true, wallTreatment: 'LOG_LAW_WALL_FUNCTIONS' }
    );

    const inletFaceSmall = meshSmall.faces.find(f => f.boundaryType === 'INLET')!;
    const inletFaceLarge = meshLarge.faces.find(f => f.boundaryType === 'INLET')!;
    const farOmegaSmall = solSmall.turbulence!.omega![inletFaceSmall.ownerCellId];
    const farOmegaLarge = solLarge.turbulence!.omega![inletFaceLarge.ownerCellId];
    const farNutSmall = solSmall.turbulence!.nut[inletFaceSmall.ownerCellId];
    const farNutLarge = solLarge.turbulence!.nut[inletFaceLarge.ownerCellId];
    const expectedTurb = derivePhysicalInletTurbulence(fluid.densityKgM3, fluid.viscosityPaS, 15.0, {
      inletVelocityMS: { x: 15.0, y: 0, z: 0 },
      outletPressurePa: 0,
      wallTurbulenceIntensity: 1.0
    });

    // Domain-size invariance 1: identical local duct geometry with 10x enlarged boundingBox -> bit-identical omega & nut
    const ductA = buildStructuredDuctMesh({ nx: 8, ny: 4, length: 0.4, height: 0.04 });
    const ductB = buildStructuredDuctMesh({ nx: 8, ny: 4, length: 0.4, height: 0.04 });
    ductB.boundingBox = { min: { x: -5, y: -20, z: -5 }, max: { x: 25, y: 20, z: 5 } };
    const ductSolA = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(ductA, fluid),
      { inletVelocityMS: { x: 15.0, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 1.0 },
      { maxIterations: 3, turbulenceScheme: 'SST_K_OMEGA', useTurbulenceModel: true }
    );
    const ductSolB = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(ductB, fluid),
      { inletVelocityMS: { x: 15.0, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 1.0 },
      { maxIterations: 3, turbulenceScheme: 'SST_K_OMEGA', useTurbulenceModel: true }
    );
    expect(Math.abs(ductSolA.turbulence!.omega![0] - ductSolB.turbulence!.omega![0])).toBeLessThan(1e-12);
    expect(Math.abs(ductSolA.turbulence!.nut[0] - ductSolB.turbulence!.nut[0])).toBeLessThan(1e-12);

    // Domain-size invariance 2: increasing O-grid farFieldRadius 4x (8 -> 32) must NOT collapse omega by 1/4 or inflate mu_t/mu
    expect(Math.abs(farOmegaSmall - farOmegaLarge) / Math.max(farOmegaSmall, 1e-12)).toBeLessThan(0.20);
    expect(Math.abs(farNutSmall - farNutLarge) / Math.max(farNutSmall, 1e-12)).toBeLessThan(0.20);
    expect(farNutLarge / fluid.viscosityPaS).toBeLessThan(25.0);
    expect(farOmegaLarge).toBeGreaterThan(0.25 * expectedTurb.omegaInlet);

    // SstKomegaModel rejects negative/zero explicit inlet BC
    const sst = new SstKomegaModel();
    expect(() =>
      sst.assembleTransportEquations(
        meshSmall,
        {
          modelIdentity: sst.getIdentity(),
          fields: { k: solSmall.turbulence!.k, omega: solSmall.turbulence!.omega! },
          gradients: {},
          production: new Array(meshSmall.cells.length).fill(0),
          dissipation: new Array(meshSmall.cells.length).fill(0),
          turbulentViscosity: solSmall.turbulence!.nut,
          validity: true,
          diagnostics: {},
          stateHash: 'test'
        },
        {
          stateId: 'bad-inlet',
          meanVelocity: meshSmall.cells.map(() => [1, 0, 0] as [number, number, number]),
          meanPressure: meshSmall.cells.map(() => 0),
          turbulenceVariables: { inletK: [0.01], inletOmega: [-1.0] },
          turbulentViscosity: solSmall.turbulence!.nut,
          hash: 'h',
          timestamp: '2026-12-24T00:00:00Z'
        },
        { density: fluid.densityKgM3, viscosity: fluid.viscosityPaS, isConstant: true }
      )
    ).toThrow(/SST_INVALID_INLET_BC/);
  });

  // ---------------------------------------------------------------------------
  // P0-3: NumericalStatus & Gate/Audit Threshold Consistency
  // ---------------------------------------------------------------------------
  it('P0-3: numericalStatus is non-STABLE on non-converged runs and audit thresholds match active gate', () => {
    expect(
      computeCanonicalNumericalStatus({
        converged: false,
        terminationReason: 'MAX_ITERATIONS_REACHED',
        finalContinuityResidual: 0.01,
        finalMomentumResidual: 0.01,
        poissonConverged: true,
        poissonFailureReason: 'NONE',
        hasNonFiniteFields: false,
        meshValid: true,
        allGatesPassed: false
      })
    ).toBe('SENSITIVE');

    expect(
      computeCanonicalNumericalStatus({
        converged: true,
        terminationReason: 'CONVERGED',
        finalContinuityResidual: 1e-5,
        finalMomentumResidual: 1e-5,
        poissonConverged: true,
        poissonFailureReason: 'NONE',
        hasNonFiniteFields: true,
        meshValid: true,
        allGatesPassed: true
      })
    ).toBe('INVALID');

    const mesh = buildStructuredDuctMesh({ nx: 8, ny: 4 });
    const fluid = { densityKgM3: 1.225, viscosityPaS: 1.8e-5 };
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);

    // Non-converged 3-iteration run must NOT report STABLE
    const nonConvSol = Fvm3DNavierStokesSolver.solve(
      binding,
      { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0 },
      {
        maxIterations: 3,
        continuityTol: 1e-4,
        momentumTol: 1e-3,
        turbulenceScheme: 'SST_K_OMEGA',
        useTurbulenceModel: true
      }
    );
    expect(nonConvSol.converged).toBe(false);
    expect(nonConvSol.numericalStatus).toBe('SENSITIVE');
    // Gate threshold: Math.min(0.05, Math.max(1e-3 * 10, 1e-3)) === 1e-2
    expect(nonConvSol.convergenceAudit?.turbulence.kFieldUpdateDetails?.threshold).toBeCloseTo(1e-2, 12);
    expect(nonConvSol.convergenceAudit?.turbulence.omegaFieldUpdateDetails?.threshold).toBeCloseTo(1e-2, 12);
    expect(nonConvSol.convergenceAudit?.turbulence.kDetails?.threshold).toBeCloseTo(1e-2, 12);
    expect(nonConvSol.convergenceAudit?.turbulence.omegaDetails?.threshold).toBeCloseTo(1e-2, 12);

    // Check threshold parity for tight momentumTol = 1e-4 -> activeTurbTol = 1e-3
    const tightSol = Fvm3DNavierStokesSolver.solve(
      binding,
      { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0 },
      {
        maxIterations: 2,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        turbulenceScheme: 'SST_K_OMEGA',
        useTurbulenceModel: true
      }
    );
    expect(tightSol.convergenceAudit?.turbulence.kFieldUpdateDetails?.threshold).toBeCloseTo(1e-3, 12);
    expect(tightSol.convergenceAudit?.turbulence.omegaFieldUpdateDetails?.threshold).toBeCloseTo(1e-3, 12);
  });

  // ---------------------------------------------------------------------------
  // P0-4: Provenance Integrity & Complete Mesh/Field Hashing
  // ---------------------------------------------------------------------------
  it('P0-4: provenanceIntegrity rejects auto-sealed/test-utility bindings, catches mesh tampering, and hashes cells > 100', () => {
    const meshLarge = buildStructuredDuctMesh({ nx: 20, ny: 8 }); // 160 cells > 100
    const fluid = { densityKgM3: 1.225, viscosityPaS: 1.8e-5 };

    // 1) Raw auto-sealed mesh fails provenance & external trust
    const rawSol = Fvm3DNavierStokesSolver.solve(meshLarge, fluid, {
      maxIterations: 3,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR'
    });
    expect(rawSol.provenanceIntegrity?.valid).toBe(false);
    expect(rawSol.provenanceIntegrity?.externalTrustVerified).toBe(false);
    expect(rawSol.provenanceIntegrity?.bindingSource).toBe('INTERNAL_AUTO_SEALED_TEST_UTILITY');
    expect(rawSol.provenanceIntegrity?.failureReasons.some(r => r.includes('AUTO_SEALED_BY_SOLVER_NOT_AUTHORITATIVE'))).toBe(true);

    // 2) DomainBindingTestUtility binding fails external trust and independent provenance validity
    const testBinding = DomainBindingTestUtility.createSealedCfdBinding(meshLarge, fluid);
    const testSol = Fvm3DNavierStokesSolver.solve(testBinding, {
      maxIterations: 3,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR'
    });
    expect(testSol.provenanceIntegrity?.valid).toBe(false);
    expect(testSol.provenanceIntegrity?.externalTrustVerified).toBe(false);
    expect(testSol.provenanceIntegrity?.bindingSource).toBe('DOMAIN_BINDING_TEST_UTILITY');

    // 3) Perturbation ONLY at cell index >= 120 alters solutionStateHash and full content hash
    const initU1 = new Array<number>(meshLarge.cells.length).fill(1.0);
    const initU2 = [...initU1];
    initU2[125] = 2.75; // beyond first 100 cells!
    const solHashA = Fvm3DNavierStokesSolver.solve(testBinding, {
      maxIterations: 2,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR'
    }, undefined, undefined, { u: initU1 });
    const solHashB = Fvm3DNavierStokesSolver.solve(testBinding, {
      maxIterations: 2,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR'
    }, undefined, undefined, { u: initU2 });
    expect(solHashA.solutionStateHash).not.toBe(solHashB.solutionStateHash);

    // 4) Authoritative CAD-CFD binding succeeds when untouched, and catches cell volume tampering
    const brep = BRepKernel.getCanonical();
    const pipe = brep.createCylinder(0.01, 0.1, 'Pipe_Rem_P04');
    const { mesh: cadMesh, brepHash } = CFDAdapter.meshFromBRep(pipe, {
      nx: 6, ny: 3, nz: 3,
      inletVelocity: { x: 1.0, y: 0, z: 0 },
      cadRevisionHash: 'REV-REM-CAD-01'
    });
    const cap = issueSealingCapability('CAD_CFD_TRUTH_BATTERY', ['CFD'], {
      cadRevisionHash: 'REV-REM-CAD-01',
      canonicalGeometryHash: brepHash
    });
    const authBinding = CanonicalDomainBindingEngine.createBinding(
      'CFD',
      'Pipe_Rem_P04',
      'REV-REM-CAD-01',
      { mesh: cadMesh, fluid },
      brepHash,
      brepHash,
      'MAT-AIR',
      'ENV-STD',
      'PHYS-CFD'
    ) as CfdToCoreBinding;
    CanonicalDomainBindingEngine.sealBinding(authBinding, cap, 'REV-REM-CAD-01');

    const authSol = Fvm3DNavierStokesSolver.solve(authBinding, {
      maxIterations: 3,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR'
    });
    expect(authSol.provenanceIntegrity?.valid).toBe(true);
    expect(authSol.provenanceIntegrity?.externalTrustVerified).toBe(true);
    expect(authSol.provenanceIntegrity?.bindingSource).toBe('EXTERNAL_AUTHORITATIVE_BINDING');
    expect(authSol.provenanceIntegrity?.meshContentHash).toBe(computeFullMeshContentHash(cadMesh));

    // Tamper volume of cell #5 while leaving quality/provenance unchanged
    cadMesh.cells[5].volume *= 1.5;
    const tamperedSol = Fvm3DNavierStokesSolver.solve(authBinding, {
      maxIterations: 3,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR'
    });
    expect(tamperedSol.provenanceIntegrity?.valid).toBe(false);
    expect(tamperedSol.provenanceIntegrity?.externalTrustVerified).toBe(false);
    expect(tamperedSol.provenanceIntegrity?.failureReasons.some(r => r.includes('MESH_CONTENT_VOLUME_TAMPERED'))).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // P1: getCellMomentumBudget Operator Parity
  // ---------------------------------------------------------------------------
  it('P1: getCellMomentumBudget matches assembled solver operator across TVD, non-orthogonal tVec, and WALL_RESOLVED_LOW_RE', () => {
    const mesh = buildStructuredDuctMesh({ nx: 12, ny: 6, length: 0.6, height: 0.03, skewTan: 0.35 });
    const fluid = { densityKgM3: 1.225, viscosityPaS: 1.8e-5 };
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);
    const alphaU = 0.65;

    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 4.0 },
      {
        maxIterations: 150,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: alphaU,
        underRelaxationPressure: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: 'BOUNDED_SECOND_ORDER_TVD',
        wallTreatment: 'WALL_RESOLVED_LOW_RE'
      }
    );

    // Pick an interior cell away from inlet/outlet (i=5, j=2 -> cellId = 2*12 + 5 = 29)
    const interiorCellId = 2 * 12 + 5;
    const budget = Fvm3DNavierStokesSolver.getCellMomentumBudget(
      mesh,
      fluid,
      sol,
      interiorCellId,
      2.0,
      alphaU,
      {
        upwindScheme: 'BOUNDED_SECOND_ORDER_TVD',
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'WALL_RESOLVED_LOW_RE',
        useTurbulenceModel: true
      }
    );

    expect(budget.wallMode).toBe('WALL_RESOLVED_LOW_RE');
    expect(budget.upwindScheme).toBe('BOUNDED_SECOND_ORDER_TVD');
    expect(Math.abs(budget.terms_u.non_orthogonal_cross_diffusion)).toBeGreaterThan(0);
    expect(Math.abs(budget.terms_u.deferred_convection)).toBeGreaterThan(0);
    expect(budget.norm_u).toBeLessThan(1e-3);
    expect(budget.norm_v).toBeLessThan(1e-3);
    expect(budget.norm_w).toBeLessThan(1e-3);

    // Also verify near-wall cell uses WALL_RESOLVED_LOW_RE (not hardcoded LOG_LAW)
    const wallCellId = 5; // j=0, i=5 touches bottom wall
    const wallBudget = Fvm3DNavierStokesSolver.getCellMomentumBudget(
      mesh,
      fluid,
      sol,
      wallCellId,
      2.0,
      alphaU,
      {
        upwindScheme: 'BOUNDED_SECOND_ORDER_TVD',
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'WALL_RESOLVED_LOW_RE',
        useTurbulenceModel: true
      }
    );
    expect(wallBudget.wallMode).toBe('WALL_RESOLVED_LOW_RE');
    expect(Number.isFinite(wallBudget.norm_u)).toBe(true);
    expect(wallBudget.norm_u).toBeLessThan(1e-3);
  });
});
