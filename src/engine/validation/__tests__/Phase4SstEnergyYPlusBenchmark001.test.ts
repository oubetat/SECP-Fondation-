/**
 * SECP-PHASE4-SST-ENERGY-BALANCE-YPLUS-AND-REFERENCE-BENCHMARK-VERIFICATION-001
 *
 * Independent verification suite covering:
 *  1. Live y+ and wallTreatmentEvidence mirrored onto solution.turbulence (matching monitors.yPlus)
 *  2. Transparent momentum reference-scale & opposing-wall cancellation diagnostics (thresholds preserved)
 *  3. Energy balance & TKE decomposition convergence across SST 3D duct refinement (8x4 -> 16x8)
 *  4. Unified matrix-consistent viscous force parity with ConservationEnforcementEngine
 *  5. Live laminar plane Poiseuille analytical verification (Uc = 1.5*Ub, dp/dx = 12*mu*Ub/H^2)
 *  6. Fail-closed REJECT preserved for incompatible wall treatment on coarse 8x4 SST duct (no weakened thresholds)
 */

import { describe, it, expect } from 'vitest';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { ConservationEnforcementEngine } from '../../cfd3d/conservation/enforcement/ConservationEnforcementEngine';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { FvmMesh3D, FvmCell3D, FvmFace3D, Vector3D } from '../../cfd3d/Fvm3DTypes';
import { HashUtility } from '../../cfd3d/HashUtility';

function buildDuctMesh(nx: number, ny: number, length = 2.0, height = 0.2, depth = 0.1): FvmMesh3D {
  const dx = length / nx, dy = height / ny, dz = depth;
  const idx = (i: number, j: number) => j * nx + i;
  const cells: FvmCell3D[] = [], faces: FvmFace3D[] = [];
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
        dx, dy, dz
      });
    }
  }
  const pushFace = (owner: number, neighbor: number, normal: Vector3D, area: number, centroid: Vector3D, boundaryType: FvmFace3D['boundaryType']) => {
    const faceId = faces.length;
    faces.push({
      faceId, area, normal, centroid, ownerCellId: owner, neighborCellId: neighbor, boundaryType,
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
    const cy = (j + 0.5) * dy, cz = 0.5 * dz, areaX = dy * dz;
    pushFace(idx(0, j), -1, { x: -1, y: 0, z: 0 }, areaX, { x: 0, y: cy, z: cz }, 'INLET');
    for (let i = 0; i < nx - 1; i++) pushFace(idx(i, j), idx(i + 1, j), { x: 1, y: 0, z: 0 }, areaX, { x: (i + 1) * dx, y: cy, z: cz }, 'INTERNAL');
    pushFace(idx(nx - 1, j), -1, { x: 1, y: 0, z: 0 }, areaX, { x: length, y: cy, z: cz }, 'OUTLET');
  }
  for (let i = 0; i < nx; i++) {
    const cx = (i + 0.5) * dx, cz = 0.5 * dz, areaY = dx * dz;
    pushFace(idx(i, 0), -1, { x: 0, y: -1, z: 0 }, areaY, { x: cx, y: 0, z: cz }, 'WALL');
    for (let j = 0; j < ny - 1; j++) pushFace(idx(i, j), idx(i, j + 1), { x: 0, y: 1, z: 0 }, areaY, { x: cx, y: (j + 1) * dy, z: cz }, 'INTERNAL');
    pushFace(idx(i, ny - 1), -1, { x: 0, y: 1, z: 0 }, areaY, { x: cx, y: height, z: cz }, 'WALL');
  }
  const areaZ = dx * dy;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const cx = (i + 0.5) * dx, cy = (j + 0.5) * dy;
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: -1 }, areaZ, { x: cx, y: cy, z: 0 }, 'SYMMETRY');
      pushFace(idx(i, j), -1, { x: 0, y: 0, z: 1 }, areaZ, { x: cx, y: cy, z: dz }, 'SYMMETRY');
    }
  }
  const gh = HashUtility.sha256(`duct-${nx}x${ny}-${length}-${height}-${depth}`);
  return {
    meshId: `duct-${nx}x${ny}`, cells, faces,
    quality: {
      totalCells: nx * ny, totalFaces: faces.length, totalBoundaryFaces: faces.filter(f => f.neighborCellId === -1).length,
      minCellVolume: dx * dy * dz, maxCellVolume: dx * dy * dz, maxSkewness: 0, maxAspectRatio: Math.max(dx / dy, dy / dx),
      maxNonOrthogonalityDeg: 0, hasPositiveVolumes: true, hasNonzeroAreas: true, isClosedTopology: true,
      isNeighborConsistent: true, hasDegenerateCells: false, meshQualityStatus: 'EXCELLENT', passed: true
    },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: length, y: height, z: dz } },
    provenance: { sourceGeometryHash: gh, sourceRevisionHash: 'eb-yplus-001', bRepHash: gh, meshHash: HashUtility.sha256(`m-${gh}`) }
  };
}

describe('SECP-PHASE4-SST-ENERGY-BALANCE-YPLUS-AND-REFERENCE-BENCHMARK-VERIFICATION-001', () => {
  it('EBY-1: Live y+ and wallTreatmentEvidence are exported on solution.turbulence matching monitors.yPlus', () => {
    const mesh = buildDuctMesh(8, 4, 2.0, 0.2, 0.1);
    const air = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };
    const sol = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(mesh, air),
      { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0 },
      { maxIterations: 150, continuityTol: 1e-4, momentumTol: 1e-4, underRelaxationVelocity: 0.5, underRelaxationPressure: 0.2, underRelaxationTurbulentViscosity: 0.3, useTurbulenceModel: true, turbulenceScheme: 'SST_K_OMEGA', upwindScheme: 'FIRST_ORDER_UPWIND' }
    );

    expect(sol.converged).toBe(true);
    expect(sol.turbulence?.yPlus).toBeDefined();
    expect(sol.turbulence?.yPlus).toEqual(sol.monitors.yPlus);
    expect(sol.turbulence?.yPlus?.source).toBe('LIVE_WALL_SOLUTION');
    expect(sol.turbulence?.yPlus?.wallFaceCount).toBe(16);
    expect(sol.turbulence?.yPlus?.mean).toBeGreaterThan(30);
    expect(sol.turbulence?.yPlus?.mean).toBeLessThan(300);
    expect(sol.turbulence?.wallTreatmentEvidence).toBeDefined();
    expect(sol.turbulence?.wallTreatmentEvidence).toEqual(sol.convergenceAudit?.wallTreatmentEvidence);
    expect(sol.turbulence?.wallTreatmentEvidence?.compatible).toBe(true);
  });

  it('EBY-2: Coarse 8x4 SST duct closes unified mechanical energy & parity under LOG_LAW_WALL_FUNCTIONS while REJECTING incompatible WALL_RESOLVED_LOW_RE', () => {
    const mesh = buildDuctMesh(8, 4, 2.0, 0.2, 0.1);
    const air = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };
    const sol = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(mesh, air),
      { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0 },
      { maxIterations: 150, continuityTol: 1e-4, momentumTol: 1e-4, underRelaxationVelocity: 0.5, underRelaxationPressure: 0.2, underRelaxationTurbulentViscosity: 0.3, useTurbulenceModel: true, turbulenceScheme: 'SST_K_OMEGA', upwindScheme: 'FIRST_ORDER_UPWIND' }
    );

    const muEff = sol.turbulence!.nut.map(nt => air.viscosityPaS + nt);
    const enforcer = new ConservationEnforcementEngine();
    const res = enforcer.evaluateIteration(
      sol.totalIterations, mesh, sol.velocity.u, sol.velocity.v, sol.velocity.w, sol.pressure,
      new Array(mesh.cells.length).fill(0), air.densityKgM3, air.viscosityPaS, 0.01, 0.5, 0.5, 0.2,
      muEff,
      { k: sol.turbulence!.k, omega: sol.turbulence!.omega, betaStar: 0.09, production: sol.turbulence!.production, wallTreatmentMode: 'LOG_LAW_WALL_FUNCTIONS' }
    );
    const h = enforcer.getTelemetry().getHistory()[0];

    expect(res.decision).toBe('ACCEPT');
    expect(h.mass.passed).toBe(true);
    expect(h.momentum.mx.passed).toBe(true);
    expect(h.energy.passed).toBe(true);
    expect(h.energy.relativeEnergyError).toBeLessThan(0.01);

    // Transparent low-denominator diagnostics for transverse momentum my
    expect(h.momentum.my.lowReferenceDenominator).toBe(true);
    expect(h.momentum.my.globalScaleRelativeError).toBeLessThan(0.005);
    expect(h.momentum.my.wallForceCancellationRatio).toBeLessThan(0.01);

    // TKE decomposition is present and physically non-negative
    expect(h.energy.molecularViscousDissipationW).toBeGreaterThan(0);
    expect(h.energy.turbulentViscousDissipationW).toBeGreaterThan(0);
    expect(h.energy.tkeDissipationW).toBeGreaterThan(0);
    expect(h.energy.relativeEnergyErrorWithTke).toBeDefined();

    // Matrix-consistent viscous force matches ConservationEnforcementEngine magnitude exactly
    const matDrag = sol.monitors.forces?.matrixConsistentViscous?.Fx;
    expect(matDrag).toBeDefined();
    expect(Math.abs(matDrag! + h.momentum.mx.viscousForceN)).toBeLessThan(1e-10);

    // Fail-closed rejection when WALL_RESOLVED_LOW_RE is requested on high-y+ (y+ ~ 183) coarse mesh
    const incompatEnforcer = new ConservationEnforcementEngine();
    const incompatRes = incompatEnforcer.evaluateIteration(
      sol.totalIterations, mesh, sol.velocity.u, sol.velocity.v, sol.velocity.w, sol.pressure,
      new Array(mesh.cells.length).fill(0), air.densityKgM3, air.viscosityPaS, 0.01, 0.5, 0.5, 0.2,
      muEff,
      { k: sol.turbulence!.k, omega: sol.turbulence!.omega, betaStar: 0.09, production: sol.turbulence!.production, wallTreatmentMode: 'WALL_RESOLVED_LOW_RE' }
    );
    expect(incompatRes.decision).toBe('REJECT');
  });

  it('EBY-3: Refining SST 3D duct (8x4 -> 16x8) reduces TKE PDE balance error & relativeEnergyErrorWithTke and maintains live mass/mx/energy conservation', () => {
    const air = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };
    const run = (nx: number, ny: number, maxIterations: number) => {
      const mesh = buildDuctMesh(nx, ny, 2.0, 0.2, 0.1);
      const sol = Fvm3DNavierStokesSolver.solve(
        DomainBindingTestUtility.createSealedCfdBinding(mesh, air),
        { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0 },
        { maxIterations, continuityTol: 1e-4, momentumTol: 1e-4, underRelaxationVelocity: 0.5, underRelaxationPressure: 0.2, underRelaxationTurbulentViscosity: 0.3, useTurbulenceModel: true, turbulenceScheme: 'SST_K_OMEGA', upwindScheme: 'FIRST_ORDER_UPWIND' }
      );
      const muEff = sol.turbulence!.nut.map(nt => air.viscosityPaS + nt);
      const enforcer = new ConservationEnforcementEngine();
      enforcer.evaluateIteration(
        sol.totalIterations, mesh, sol.velocity.u, sol.velocity.v, sol.velocity.w, sol.pressure,
        new Array(mesh.cells.length).fill(0), air.densityKgM3, air.viscosityPaS, 0.01, 0.5, 0.5, 0.2,
        muEff,
        { k: sol.turbulence!.k, omega: sol.turbulence!.omega, betaStar: 0.09, production: sol.turbulence!.production }
      );
      return { sol, h: enforcer.getTelemetry().getHistory()[0] };
    };

    const coarse = run(8, 4, 150);
    const fine = run(16, 8, 250);

    expect(coarse.sol.converged).toBe(true);
    expect(fine.sol.converged).toBe(true);
    expect(fine.h.energy.relativeEnergyError).toBeLessThan(0.005);
    expect(fine.h.energy.passed).toBe(true);
    expect(fine.h.energy.relativeEnergyErrorWithTke!).toBeLessThan(coarse.h.energy.relativeEnergyErrorWithTke!);
    expect(fine.h.energy.tkeEquationRelativeError!).toBeLessThan(coarse.h.energy.tkeEquationRelativeError!);
    expect(fine.h.mass.relativeMassError).toBeLessThan(0.001);
    expect(fine.h.momentum.mx.directionalConservationError).toBeLessThan(0.005);
    expect(fine.sol.turbulence?.yPlus?.mean).toBeLessThan(coarse.sol.turbulence!.yPlus!.mean);
  });

  it('EBY-4: Live laminar plane Poiseuille (SYMMETRY Z-faces) converges to analytical Uc=1.5*Ub, dp/dx=3.0 Pa/m and PASSES ConservationEnforcementEngine', () => {
    const lamFluid = { densityKgM3: 1.0, viscosityPaS: 0.01 };
    const nx = 32, ny = 16, L = 2.0, H = 0.2, W = 0.1, Ub = 1.0;
    const mesh = buildDuctMesh(nx, ny, L, H, W);
    const sol = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(mesh, lamFluid),
      { inletVelocityMS: { x: Ub, y: 0, z: 0 }, outletPressurePa: 0.0 },
      { maxIterations: 250, continuityTol: 1e-4, momentumTol: 1e-4, underRelaxationVelocity: 0.6, underRelaxationPressure: 0.25, useTurbulenceModel: false, turbulenceScheme: 'LAMINAR', upwindScheme: 'FIRST_ORDER_UPWIND' }
    );

    expect(sol.converged).toBe(true);

    let maxU = 0;
    for (let j = 0; j < ny; j++) {
      maxU = Math.max(maxU, sol.velocity.u[j * nx + Math.floor(nx * 0.75)]);
    }
    const pMid = (i: number) => Array.from({ length: ny }, (_, j) => sol.pressure[j * nx + i]).reduce((a, b) => a + b, 0) / ny;
    const i1 = Math.floor(nx * 0.6), i2 = nx - 2;
    const dpdx = (pMid(i1) - pMid(i2)) / ((i2 - i1) * (L / nx));

    expect(Math.abs(maxU - 1.5) / 1.5).toBeLessThan(0.02);
    expect(Math.abs(dpdx - 3.0) / 3.0).toBeLessThan(0.02);

    const enforcer = new ConservationEnforcementEngine();
    const res = enforcer.evaluateIteration(
      sol.totalIterations, mesh, sol.velocity.u, sol.velocity.v, sol.velocity.w, sol.pressure,
      new Array(mesh.cells.length).fill(0), lamFluid.densityKgM3, lamFluid.viscosityPaS, 0.01, 0.5, 0.6, 0.25
    );
    const h = enforcer.getTelemetry().getHistory()[0];
    expect(res.decision).toBe('ACCEPT');
    expect(h.mass.relativeMassError).toBeLessThan(0.005);
    expect(h.momentum.mx.directionalConservationError).toBeLessThan(0.01);
    expect(h.energy.relativeEnergyError).toBeLessThan(0.05);
  });
});
