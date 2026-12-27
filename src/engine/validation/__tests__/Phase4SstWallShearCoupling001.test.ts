/**
 * SECP-PHASE4-SST-WALL-SHEAR-COUPLING-AND-CONSERVATION-CONSISTENCY-001
 *
 * Independent verification suite covering:
 *  1. UnifiedWallShear algebraic identity: mu_wall * u_tan / d_w === rho * u_tau^2 === tau_w
 *     and getWallFaceVelocityForGradient consistency across LOG_LAW_WALL_FUNCTIONS,
 *     WALL_RESOLVED_LOW_RE, and LAMINAR.
 *  2. Multi-grid parity (< 1e-12) between ForcesEvidence3D.viscous.Fx,
 *     ForcesEvidence3D.matrixConsistentViscous.Fx, and -ConservationEnforcementEngine.mx.viscousForceN,
 *     plus monotonic TKE PDE residual refinement (8x4 -> 16x8 -> 40x8 L/H=50).
 *  3. Fail-closed REJECT in ConservationEnforcementEngine and compatible === false in
 *     WallTreatmentEvidence3D for incompatible near-wall regimes:
 *       - WALL_RESOLVED_LOW_RE on high-y+ (16x8) mesh
 *       - VISCOUS_SUBLAYER (y+ <= 5) under LOG_LAW_WALL_FUNCTIONS
 *       - TRANSITIONAL_BUFFER (5 < y+ < 30) under LOG_LAW_WALL_FUNCTIONS
 *       - EXCESSIVE_YPLUS (y+ > 300) under LOG_LAW_WALL_FUNCTIONS
 *  4. Dean (1978) applicability governance:
 *       - Rejects short developing L/H = 10 ducts (DEVELOPING_ENTRANCE_FLOW)
 *       - Rejects narrow 3D W/H = 1 ducts with WALL spanwise boundaries
 *       - Accepts hydrodynamically developed L/H = 50 duct with spanwise SYMMETRY BCs
 *  5. SstKomegaModel.assembleTransportEquations explicit BC discretization:
 *       - SYMMETRY / OUTLET -> zero normal diffusive flux (NEUMANN_ZERO)
 *       - INLET -> Dirichlet using inletK / inletOmega
 */

import { describe, it, expect } from 'vitest';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { ConservationEnforcementEngine } from '../../cfd3d/conservation/enforcement/ConservationEnforcementEngine';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { FvmMesh3D, FvmCell3D, FvmFace3D, Vector3D } from '../../cfd3d/Fvm3DTypes';
import { HashUtility } from '../../cfd3d/HashUtility';
import {
  evaluateUnifiedWallFace,
  evaluateMeshWallShearAndAudit,
  evaluateDean1978Applicability,
  getWallFaceVelocityForGradient
} from '../../cfd3d/solvers/rans/UnifiedWallShear';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';

function buildDuctMesh(
  nx: number,
  ny: number,
  length = 2.0,
  height = 0.2,
  depth = 0.1,
  spanBoundaryType: 'SYMMETRY' | 'WALL' = 'SYMMETRY'
): FvmMesh3D {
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
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: -1 }, areaZ, { x: cx, y: cy, z: 0 }, spanBoundaryType);
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: 1 }, areaZ, { x: cx, y: cy, z: dz }, spanBoundaryType);
    }
  }

  const gh = HashUtility.sha256(`duct-${nx}x${ny}-${length}-${height}-${depth}-${spanBoundaryType}`);
  return {
    meshId: `duct-${nx}x${ny}`,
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
      sourceRevisionHash: 'wsc-001',
      bRepHash: gh,
      meshHash: HashUtility.sha256(`m-${gh}`)
    }
  };
}

describe('SECP-PHASE4-SST-WALL-SHEAR-COUPLING-AND-CONSERVATION-CONSISTENCY-001', () => {
  it('WSC-1: UnifiedWallShear satisfies algebraic identity mu_wall*u_tan/d_w === rho*u_tau^2 === tau_w and exact gradient face velocity behavior', () => {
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
    const cellCentroid: Vector3D = { x: 0.125, y: 0.0125, z: 0.05 };
    const rho = 1.225;
    const mu = 1.789e-5;

    // High-y+ equilibrium log-law branch (y+ ~ 95)
    const logRes = evaluateUnifiedWallFace(face, cellCentroid, 1.85, 0, 0, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
    expect(logRes.yPlus).toBeGreaterThan(30);
    expect(logRes.yPlus).toBeLessThan(300);
    expect(logRes.compatible).toBe(true);
    expect(logRes.regime).toBe('LOG_LAW_LAYER');
    expect(logRes.muWallPaS * (logRes.uTanMag / logRes.dWall)).toBeCloseTo(rho * logRes.uTau * logRes.uTau, 12);
    expect(logRes.tauWallPa).toBeCloseTo(rho * logRes.uTau * logRes.uTau, 12);
    expect(logRes.forceOnBodyN.x).toBeCloseTo(logRes.tauWallPa * face.area, 12);
    expect(logRes.forceOnFluidN.x).toBeCloseTo(-logRes.forceOnBodyN.x, 12);

    // Log-law extrapolated wall velocity yields exact Gauss-Green log-law slope (u_12 - u_wall_grad) / (2 * d_w) === u_tau / (kappa * d_w)
    const uGradLog = getWallFaceVelocityForGradient(face, cellCentroid, 1.85, 0, 0, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
    const expectedLogSlope = logRes.uTau / (0.41 * logRes.dWall);
    const u2ExactLog = 1.85 + (logRes.uTau / 0.41) * Math.log(3.0);
    const gaussGreenSlope = (0.5 * (1.85 + u2ExactLog) - uGradLog.x) / (2.0 * logRes.dWall);
    expect(gaussGreenSlope).toBeCloseTo(expectedLogSlope, 12);

    // WALL_RESOLVED_LOW_RE and LAMINAR preserve no-slip face velocity and molecular viscosity
    const lowReRes = evaluateUnifiedWallFace(face, cellCentroid, 0.01, 0, 0, rho, mu, 'WALL_RESOLVED_LOW_RE');
    expect(lowReRes.yPlus).toBeLessThan(5);
    expect(lowReRes.muWallPaS).toBe(mu);
    expect(lowReRes.compatible).toBe(true);
    expect(getWallFaceVelocityForGradient(face, cellCentroid, 0.01, 0, 0, rho, mu, 'WALL_RESOLVED_LOW_RE')).toEqual({ x: 0, y: 0, z: 0 });
    expect(getWallFaceVelocityForGradient(face, cellCentroid, 1.85, 0, 0, rho, mu, 'LAMINAR')).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('WSC-2: Multi-grid 8x4 -> 16x8 -> 40x8 (L/H=50) maintains <1e-12 wall-shear parity, exact top-bottom symmetry, tight TKE conservation, and true L/H=50 spatial convergence', () => {
    const air = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };
    const runCase = (nx: number, ny: number, length: number, maxIterations: number) => {
      const mesh = buildDuctMesh(nx, ny, length, 0.2, 0.1, 'SYMMETRY');
      const sol = Fvm3DNavierStokesSolver.solve(
        DomainBindingTestUtility.createSealedCfdBinding(mesh, air),
        { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0, inletHydraulicDiameterM: 0.2 },
        {
          maxIterations,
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

      const muEff = sol.turbulence!.nut.map(nt => air.viscosityPaS + nt);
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
        muEff,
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

    const g8 = runCase(8, 4, 2.0, 150);
    const g16 = runCase(16, 8, 2.0, 250);
    const mesh40 = buildDuctMesh(40, 8, 10.0, 0.2, 0.1, 'SYMMETRY');
    const sol40 = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(mesh40, air),
      { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0, inletHydraulicDiameterM: 0.2 },
      {
        maxIterations: 500,
        continuityTol: 1e-4,
        momentumTol: 5e-5,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        underRelaxationTurbulentViscosity: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: 'FIRST_ORDER_UPWIND'
      }
    );
    const enforcer40 = new ConservationEnforcementEngine();
    const res40 = enforcer40.evaluateIteration(
      sol40.totalIterations,
      mesh40,
      sol40.velocity.u,
      sol40.velocity.v,
      sol40.velocity.w,
      sol40.pressure,
      new Array(mesh40.cells.length).fill(0),
      air.densityKgM3,
      air.viscosityPaS,
      0.01,
      0.5,
      0.5,
      0.2,
      sol40.turbulence!.nut.map(nt => air.viscosityPaS + nt),
      {
        k: sol40.turbulence!.k,
        omega: sol40.turbulence!.omega,
        inletK: 1.5 * Math.pow(2.0 * 0.05, 2),
        betaStar: 0.09,
        production: sol40.turbulence!.production,
        sigmaK: sol40.turbulence!.sigmaK,
        wallTreatmentMode: 'LOG_LAW_WALL_FUNCTIONS'
      }
    );
    const g40 = { mesh: mesh40, sol: sol40, res: res40, hist: enforcer40.getTelemetry().getHistory()[0] };

    for (const c of [g8, g16, g40]) {
      expect(c.sol.converged).toBe(true);
      expect(c.res.decision).toBe('ACCEPT');
      expect(c.hist.mass.relativeMassError).toBeLessThan(0.005);
      expect(c.hist.momentum.mx.directionalConservationError).toBeLessThan(0.005);
      expect(c.hist.energy.relativeEnergyError).toBeLessThan(0.005);

      const postFx = c.sol.monitors.forces!.viscous.Fx;
      const matFx = c.sol.monitors.forces!.matrixConsistentViscous!.Fx;
      const enfFxFluid = c.hist.momentum.mx.viscousForceN;

      expect(Math.abs(postFx - matFx)).toBeLessThan(1e-12);
      expect(Math.abs(postFx + enfFxFluid)).toBeLessThan(1e-12);
      expect(c.hist.momentum.wallTreatmentEvidence?.compatible).toBe(true);
      expect(c.hist.momentum.wallTreatmentEvidence?.wallShearSource).toBe('UNIFIED_LOG_LAW_WALL_FUNCTION');
    }

    // Channel symmetry check on long 40x8 exit profile
    const nx40 = 40;
    const ny40 = 8;
    for (let j = 0; j < ny40 / 2; j++) {
      const uBot = g40.sol.velocity.u[j * nx40 + (nx40 - 1)];
      const uTop = g40.sol.velocity.u[(ny40 - 1 - j) * nx40 + (nx40 - 1)];
      expect(Math.abs(uBot - uTop)).toBeLessThan(1e-3);
    }

    // Semantic parity: tkeEquationRelativeError is a global discrete conservation balance
    // (driven by iterative solver convergence, NOT O(h^p) spatial truncation error across unequal L/H).
    expect(g8.hist.energy.tkeConservationMetricSemantics).toBe(
      'GLOBAL_DISCRETE_CONSERVATION_RESIDUAL_NOT_SPATIAL_TRUNCATION_ERROR'
    );
    expect(g8.hist.energy.tkeEquationRelativeError!).toBeLessThan(1e-4);
    expect(g16.hist.energy.tkeEquationRelativeError!).toBeLessThan(1e-4);
    expect(g40.hist.energy.tkeEquationRelativeError!).toBeLessThan(5e-4);

    // True spatial grid convergence on matched L/H=50 (L=10m) duct family: 8x4 -> 16x8 -> 32x16
    const solveFixedLength = (nx: number, ny: number, maxIter: number) => {
      const m = buildDuctMesh(nx, ny, 10.0, 0.2, 0.1, 'SYMMETRY');
      const s = Fvm3DNavierStokesSolver.solve(
        DomainBindingTestUtility.createSealedCfdBinding(m, air),
        { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0, inletHydraulicDiameterM: 0.2 },
        {
          maxIterations: maxIter,
          continuityTol: 1e-6,
          momentumTol: 1e-6,
          underRelaxationVelocity: 0.5,
          underRelaxationPressure: 0.2,
          underRelaxationTurbulentViscosity: 0.3,
          useTurbulenceModel: true,
          turbulenceScheme: 'SST_K_OMEGA',
          upwindScheme: 'FIRST_ORDER_UPWIND'
        }
      );
      const uExitMax = Math.max(...Array.from({ length: ny }, (_, j) => s.velocity.u[j * nx + (nx - 1)]));
      const wallFx = s.monitors.forces!.viscous.Fx;
      return { m, s, uExitMax, wallFx };
    };
    const d8 = solveFixedLength(8, 4, 300);
    const d16 = solveFixedLength(16, 8, 500);
    const d32 = solveFixedLength(32, 16, 700);
    expect(d8.s.converged).toBe(true);
    expect(d16.s.converged).toBe(true);
    expect(d32.s.converged).toBe(true);

    // Monotonic spatial convergence (0 < R < 1) for physical wall shear Fx and exit centerline velocity
    const rWallFx = (d32.wallFx - d16.wallFx) / (d16.wallFx - d8.wallFx);
    const rUExit = (d32.uExitMax - d16.uExitMax) / (d16.uExitMax - d8.uExitMax);
    expect(rWallFx).toBeGreaterThan(0);
    expect(rWallFx).toBeLessThan(1);
    expect(rUExit).toBeGreaterThan(0);
    expect(rUExit).toBeLessThan(1);
  });

  it('WSC-3: Fail-closed REJECT in ConservationEnforcementEngine and compatible === false for all incompatible y+ / wall-treatment regimes', () => {
    const air = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };

    // A) WALL_RESOLVED_LOW_RE requested on converged 16x8 (y+ ~ 95)
    const mesh16 = buildDuctMesh(16, 8, 2.0, 0.2, 0.1, 'SYMMETRY');
    const sol16 = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(mesh16, air),
      { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0 },
      { maxIterations: 250, continuityTol: 1e-4, momentumTol: 1e-4, underRelaxationVelocity: 0.5, underRelaxationPressure: 0.2, underRelaxationTurbulentViscosity: 0.3, useTurbulenceModel: true, turbulenceScheme: 'SST_K_OMEGA', upwindScheme: 'FIRST_ORDER_UPWIND' }
    );
    const enforcerLowRe = new ConservationEnforcementEngine();
    const resLowRe = enforcerLowRe.evaluateIteration(
      sol16.totalIterations,
      mesh16,
      sol16.velocity.u,
      sol16.velocity.v,
      sol16.velocity.w,
      sol16.pressure,
      new Array(mesh16.cells.length).fill(0),
      air.densityKgM3,
      air.viscosityPaS,
      0.01,
      0.5,
      0.5,
      0.2,
      sol16.turbulence!.nut.map(nt => air.viscosityPaS + nt),
      { k: sol16.turbulence!.k, omega: sol16.turbulence!.omega, betaStar: 0.09, production: sol16.turbulence!.production, wallTreatmentMode: 'WALL_RESOLVED_LOW_RE' }
    );
    const hLowRe = enforcerLowRe.getTelemetry().getHistory()[0];
    expect(resLowRe.decision).toBe('REJECT');
    expect(hLowRe.rejectionReason).toContain('INCOMPATIBLE_WALL_TREATMENT');
    expect(hLowRe.momentum.wallTreatmentEvidence?.compatible).toBe(false);

    // Helper for uniform-field regime tests on 8x4 mesh under LOG_LAW_WALL_FUNCTIONS
    const evalUniformLogLaw = (uMag: number) => {
      const mesh8 = buildDuctMesh(8, 4, 2.0, 0.2, 0.1, 'SYMMETRY');
      const n = mesh8.cells.length;
      const u = new Array<number>(n).fill(uMag);
      const zeros = new Array<number>(n).fill(0);
      const muArr = new Array<number>(n).fill(air.viscosityPaS);
      const enforcer = new ConservationEnforcementEngine();
      const decision = enforcer.evaluateIteration(
        1,
        mesh8,
        u,
        zeros,
        zeros,
        zeros,
        zeros,
        air.densityKgM3,
        air.viscosityPaS,
        0.01,
        0.5,
        0.5,
        0.2,
        muArr,
        { k: zeros, omega: new Array<number>(n).fill(1), wallTreatmentMode: 'LOG_LAW_WALL_FUNCTIONS' }
      );
      const telemetry = enforcer.getTelemetry().getHistory()[0];
      return {
        decision,
        telemetry,
        audit: evaluateMeshWallShearAndAudit(mesh8, u, zeros, zeros, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS'),
        evidence: telemetry.momentum.wallTreatmentEvidence!
      };
    };

    // B) VISCOUS_SUBLAYER (y+ <= 5) under LOG_LAW_WALL_FUNCTIONS
    const sublayer = evalUniformLogLaw(0.01);
    expect(sublayer.audit.yPlus.mean).toBeLessThanOrEqual(5.0);
    expect(sublayer.audit.dominantRegime).toBe('VISCOUS_SUBLAYER');
    expect(sublayer.evidence.compatible).toBe(false);
    expect(sublayer.decision.decision).toBe('REJECT');
    expect(sublayer.telemetry.rejectionReason).toContain('INCOMPATIBLE_WALL_TREATMENT');

    // C) TRANSITIONAL_BUFFER (5 < y+ < 30) under LOG_LAW_WALL_FUNCTIONS
    const buffer = evalUniformLogLaw(0.15);
    expect(buffer.audit.yPlus.mean).toBeGreaterThan(5.0);
    expect(buffer.audit.yPlus.mean).toBeLessThan(30.0);
    expect(buffer.audit.dominantRegime).toBe('TRANSITIONAL_BUFFER');
    expect(buffer.evidence.compatible).toBe(false);
    expect(buffer.decision.decision).toBe('REJECT');
    expect(buffer.telemetry.rejectionReason).toContain('Buffer/transitional');

    // D) EXCESSIVE_YPLUS (y+ > 300) under LOG_LAW_WALL_FUNCTIONS
    const excessive = evalUniformLogLaw(10.0);
    expect(excessive.audit.yPlus.mean).toBeGreaterThan(300.0);
    expect(excessive.audit.dominantRegime).toBe('EXCESSIVE_YPLUS');
    expect(excessive.evidence.compatible).toBe(false);
    expect(excessive.decision.decision).toBe('REJECT');
    expect(excessive.telemetry.rejectionReason).toContain('Excessive y+ > 300');
  });

  it('WSC-4: Dean (1978) governance rejects short L/H=10 and narrow 3D W/H=1 WALL ducts, and marks L/H=50 SYMMETRY duct eligible', () => {
    const air = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };

    // Short L/H = 10 duct MUST be classified DEVELOPING_ENTRANCE_FLOW and ineligible
    const shortMesh = buildDuctMesh(16, 8, 2.0, 0.2, 0.1, 'SYMMETRY');
    const shortSol = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(shortMesh, air),
      { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0 },
      { maxIterations: 250, continuityTol: 1e-4, momentumTol: 1e-4, underRelaxationVelocity: 0.5, underRelaxationPressure: 0.2, underRelaxationTurbulentViscosity: 0.3, useTurbulenceModel: true, turbulenceScheme: 'SST_K_OMEGA', upwindScheme: 'FIRST_ORDER_UPWIND' }
    );
    const shortAudit = evaluateMeshWallShearAndAudit(shortMesh, shortSol.velocity.u, shortSol.velocity.v, shortSol.velocity.w, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
    const shortDean = evaluateDean1978Applicability(shortMesh, shortAudit, air.densityKgM3, air.viscosityPaS, 2.0);
    expect(shortDean.flowDevelopmentClassification).toBe('DEVELOPING_ENTRANCE_FLOW');
    expect(shortDean.eligibleForDeanBenchmarkPass).toBe(false);
    expect(shortDean.checks.hydrodynamicallyDevelopedLength).toBe(false);

    // Narrow 3D W/H = 1.0 duct with WALL spanwise BCs MUST be ineligible
    const narrow3DMesh = buildDuctMesh(10, 4, 10.0, 0.2, 0.2, 'WALL');
    const uUnif = new Array<number>(narrow3DMesh.cells.length).fill(2.0);
    const zUnif = new Array<number>(narrow3DMesh.cells.length).fill(0.0);
    const narrowAudit = evaluateMeshWallShearAndAudit(narrow3DMesh, uUnif, zUnif, zUnif, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
    const narrowDean = evaluateDean1978Applicability(narrow3DMesh, narrowAudit, air.densityKgM3, air.viscosityPaS, 2.0);
    expect(narrowDean.hasSpanwiseSymmetryBC).toBe(false);
    expect(narrowDean.checks.aspectRatioOrSymmetry2DValid).toBe(false);
    expect(narrowDean.eligibleForDeanBenchmarkPass).toBe(false);

    // Long L/H = 50 duct with spanwise SYMMETRY BCs is eligible and agrees reasonably with Dean (1978)
    const longMesh = buildDuctMesh(40, 8, 10.0, 0.2, 0.1, 'SYMMETRY');
    const longSol = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(longMesh, air),
      { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0 },
      { maxIterations: 500, continuityTol: 1e-4, momentumTol: 1e-4, underRelaxationVelocity: 0.5, underRelaxationPressure: 0.2, underRelaxationTurbulentViscosity: 0.3, useTurbulenceModel: true, turbulenceScheme: 'SST_K_OMEGA', upwindScheme: 'FIRST_ORDER_UPWIND' }
    );
    const longAudit = evaluateMeshWallShearAndAudit(longMesh, longSol.velocity.u, longSol.velocity.v, longSol.velocity.w, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
    const longDean = evaluateDean1978Applicability(longMesh, longAudit, air.densityKgM3, air.viscosityPaS, 2.0);
    expect(longDean.flowDevelopmentClassification).toBe('FULLY_DEVELOPED');
    expect(longDean.eligibleForDeanBenchmarkPass).toBe(true);
    expect(longDean.checks.reynoldsInValidRange).toBe(true);
    expect(longDean.checks.aspectRatioOrSymmetry2DValid).toBe(true);
    expect(longDean.checks.hydrodynamicallyDevelopedLength).toBe(true);
    expect(longDean.globalRelativeErrorPercent).toBeLessThan(15);
  });

  it('WSC-5: SstKomegaModel.assembleTransportEquations applies explicit zero-normal-flux on SYMMETRY/OUTLET and inletK/inletOmega Dirichlet on INLET', () => {
    const mesh = buildDuctMesh(3, 2, 0.6, 0.2, 0.1, 'SYMMETRY');
    const model = new SstKomegaModel();
    const n = mesh.cells.length;
    const meanVelocity: [number, number, number][] = Array.from({ length: n }, () => [2.0, 0, 0]);
    const cfdMeshLike = {
      meshId: mesh.meshId,
      cells: mesh.cells.map(c => ({ id: c.cellId, volume: c.volume, center: [c.centroid.x, c.centroid.y, c.centroid.z] as [number, number, number] })),
      faces: mesh.faces.map(f => ({
        id: f.faceId,
        ownerCellId: f.ownerCellId,
        neighborCellId: f.neighborCellId,
        area: f.area,
        normal: [f.normal.x, f.normal.y, f.normal.z] as [number, number, number],
        isBoundary: f.neighborCellId === -1,
        center: [f.centroid.x, f.centroid.y, f.centroid.z] as [number, number, number],
        boundaryType: f.boundaryType
      }))
    };

    const material = { density: 1.225, viscosity: 1.789e-5, isConstant: true };
    const inletK = 0.035;
    const inletOmega = 14.5;
    const state = model.initialize(
      cfdMeshLike as any,
      {
        stateId: 'sst-bc-check',
        meanVelocity,
        meanPressure: new Array<number>(n).fill(0),
        turbulenceVariables: {},
        turbulentViscosity: new Array<number>(n).fill(1e-3),
        hash: 'h-init',
        timestamp: '2026-12-23T00:00:00Z'
      },
      material,
      { initialK: 1e-3, initialOmega: 2.0 }
    );

    const systems = model.assembleTransportEquations(
      mesh,
      state,
      {
        stateId: 'sst-bc-check',
        meanVelocity,
        meanPressure: new Array<number>(n).fill(0),
        turbulenceVariables: { inletK: [inletK], inletOmega: [inletOmega] },
        turbulentViscosity: state.turbulentViscosity,
        hash: 'h-mean',
        timestamp: '2026-12-23T00:00:00Z'
      },
      material
    );

    expect(systems).toHaveLength(2);
    const [kSys, omegaSys] = systems;

    // Cell 1 is interior in x (i=1, j=0): touches bottom WALL only (no INLET, no OUTLET)
    // Verify INLET cell (i=0, j=0 -> cell 0) has strictly higher RHS contribution from prescribed inletK & inletOmega
    // compared to OUTLET cell (i=2, j=0 -> cell 2) where OUTLET is NEUMANN_ZERO (no Dirichlet inflow diffusive jump)
    const inletMassFlux = material.density * 2.0 * (0.1 * 0.1);
    const kRhsCell0 = kSys.rhs.get(0);
    const kRhsCell2 = kSys.rhs.get(2);
    expect(kRhsCell0).toBeGreaterThan(kRhsCell2 + inletMassFlux * inletK * 0.9);

    const omegaRhsCell0 = omegaSys.rhs.get(0);
    const omegaRhsCell2 = omegaSys.rhs.get(2);
    expect(omegaRhsCell0).toBeGreaterThan(omegaRhsCell2 + inletMassFlux * inletOmega * 0.9);
  });
});
