/**
 * SECP-PHASE4-SST-3D-MOMENTUM-CONSERVATION-AND-CONVERGENCE-REMEDIATION-001
 *
 * Independent verification suite covering:
 *  1. Fail-closed guard against silent missing INLET velocity boundary condition
 *  2. Analytical Laminar Plane Poiseuille momentum & viscous force balance across refined grids
 *  3. Pure viscous momentum diffusion: RansMomentumAssembly laminar limit & internal face conservation
 *  4. Genuine 3D SST_K_OMEGA duct convergence with explicit bcSpec, monotonic pressure drop, and ConservationEnforcementEngine audit
 *  5. Explicit rejection of non-converged 3D SST case (no synthetic convergence)
 *  6. Strict downstream propagation of non-realizable linear Boussinesq states (no silent clipping)
 */

import { describe, it, expect } from 'vitest';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { ConservationEnforcementEngine } from '../../cfd3d/conservation/enforcement/ConservationEnforcementEngine';
import { RansMomentumAssembly } from '../../cfd3d/solvers/rans/RansMomentumAssembly';
import { MomentumEquation } from '../../cfd3d/solvers/laminar/MomentumEquation';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';
import { SstIndependentVerifier } from '../../cfd3d/solvers/rans/SstIndependentVerifier';
import { RealizabilityChecker } from '../../cfd3d/solvers/rans/RealizabilityChecker';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { FvmMesh3D, FvmCell3D, FvmFace3D, Vector3D } from '../../cfd3d/Fvm3DTypes';
import { CFDMesh3D, BoundaryType } from '../../cfd3d/mesh/CFDMeshTypes';
import { FVMEquationCoefficients } from '../../cfd3d/fvm/FVMTypes';
import { HashUtility } from '../../cfd3d/HashUtility';

function buildDuctMesh(
  nx: number,
  ny: number,
  length = 2.0,
  height = 0.2,
  depth = 0.1,
  inletU?: number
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
      ...(boundaryType === 'WALL' ? { u_bc: 0, v_bc: 0, w_bc: 0 } : {}),
      ...(boundaryType === 'INLET' && inletU !== undefined ? { u_bc: inletU, v_bc: 0, w_bc: 0 } : {})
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

  const gh = HashUtility.sha256(`duct-${nx}x${ny}-${length}-${height}-${depth}`);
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
      sourceRevisionHash: 'remediation-rev-1',
      bRepHash: gh,
      meshHash: HashUtility.sha256(`mesh-${gh}`)
    }
  };
}

describe('SECP-PHASE4-SST-3D-MOMENTUM-CONSERVATION-AND-CONVERGENCE-REMEDIATION-001', () => {
  it('REM-1: Fvm3DNavierStokesSolver fails closed when INLET lacks velocity BC instead of choking inlet to 0 m/s', () => {
    const mesh = buildDuctMesh(4, 2, 1.0, 0.2, 0.1); // no inletU
    const fluid = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };
    expect(() =>
      Fvm3DNavierStokesSolver.solve(
        mesh,
        fluid,
        { maxIterations: 5, continuityTol: 1e-4, momentumTol: 1e-4, useTurbulenceModel: true, turbulenceScheme: 'SST_K_OMEGA', upwindScheme: 'FIRST_ORDER_UPWIND' },
        0.2,
        2.0
      )
    ).toThrow(/MISSING_INLET_BOUNDARY_VELOCITY/);
  });

  it('REM-2: Analytical Laminar Plane Poiseuille verifies exact pressure-vs-viscous momentum balance across grid refinement', () => {
    const L = 1.0;
    const H = 0.2;
    const W = 0.1;
    const rho = 1.0;
    const mu = 0.01;
    const deltaP = 12.0; // Pa
    const expectedPressureForceN = deltaP * H * W; // 0.24 N
    const expectedViscousForceN = -expectedPressureForceN; // -0.24 N

    const relErrors: number[] = [];

    for (const ny of [4, 8, 16, 32]) {
      const nx = 4;
      const mesh = buildDuctMesh(nx, ny, L, H, W);
      const u: number[] = [];
      const v: number[] = [];
      const w: number[] = [];
      const p: number[] = [];

      // Exact analytical laminar Poiseuille profile: u(y) = (dp / (2*mu*L)) * y * (H - y)
      const uFn = (y: number) => (deltaP / (2 * mu * L)) * y * (H - y);
      for (const cell of mesh.cells) {
        u.push(uFn(cell.centroid.y));
        v.push(0);
        w.push(0);
        p.push(deltaP * (1 - cell.centroid.x / L));
      }
      // Assign exact analytical boundary values on INLET/OUTLET faces
      for (const face of mesh.faces) {
        if (face.boundaryType === 'INLET') {
          face.u_bc = uFn(face.centroid.y);
          face.v_bc = 0;
          face.w_bc = 0;
          face.p_bc = deltaP;
        } else if (face.boundaryType === 'OUTLET') {
          face.p_bc = 0;
        }
      }
      // Analytical inlet pressure at x = 0: adjust owner cell pressure to exact face value check
      const enforcer = new ConservationEnforcementEngine();
      const massResiduals = new Array<number>(mesh.cells.length).fill(0);
      const res = enforcer.evaluateIteration(
        1, mesh, u, v, w, p, massResiduals, rho, mu, 0.01, 0.5, 0.7, 0.3
      );
      const h = enforcer.getTelemetry().getHistory()[0];

      // Mass is identically conserved
      expect(h.mass.relativeMassError).toBeLessThan(1e-12);
      // Wall viscous force opposes +x pressure force and approaches exact -deltaP*H*W as dy -> 0
      expect(h.momentum.mx.viscousForceN).toBeLessThan(0);
      const viscRelErr = Math.abs(h.momentum.mx.viscousForceN - expectedViscousForceN) / expectedPressureForceN;
      relErrors.push(viscRelErr);
      expect(h.energy.viscousDissipationW).toBeGreaterThan(0);
      if (ny === 32) {
        expect(res.decision).toBe('ACCEPT');
        expect(viscRelErr).toBeLessThan(0.05);
      }
    }

    // Verify monotonic convergence of wall viscous shear force toward analytical Poiseuille value
    for (let k = 1; k < relErrors.length; k++) {
      expect(relErrors[k]).toBeLessThan(relErrors[k - 1]);
    }
  });

  it('REM-3: RansMomentumAssembly matches laminar limit (mu_t=0), scales with mu_eff=mu+mu_t, and conserves internal face flux', () => {
    const mesh: CFDMesh3D = {
      meshId: 'mom-2cell',
      cells: [
        { id: 0, volume: 1.0, center: [0.5, 0, 0] },
        { id: 1, volume: 1.0, center: [1.5, 0, 0] }
      ],
      faces: [
        { id: 0, ownerCellId: 0, neighborCellId: 1, area: 2.0, normal: [1, 0, 0], isBoundary: false, center: [1.0, 0, 0], boundaryType: BoundaryType.UNKNOWN }
      ]
    };
    const rho = 1.2;
    const mu = 0.02;
    const makeCoeffs = (): { x: FVMEquationCoefficients[]; y: FVMEquationCoefficients[]; z: FVMEquationCoefficients[] } => ({
      x: [{ aP: 0, aN: new Map(), b: 0 }, { aP: 0, aN: new Map(), b: 0 }],
      y: [{ aP: 0, aN: new Map(), b: 0 }, { aP: 0, aN: new Map(), b: 0 }],
      z: [{ aP: 0, aN: new Map(), b: 0 }, { aP: 0, aN: new Map(), b: 0 }]
    });

    const lam = makeCoeffs();
    MomentumEquation.assemble(
      mesh,
      { velocity: [[0, 0, 0], [0, 0, 0]], pressure: [10, 4] } as any,
      { density: rho, viscosity: mu, isConstant: true },
      lam
    );

    const ransZero = makeCoeffs();
    RansMomentumAssembly.assemble(
      mesh,
      {
        stateId: 'lam-limit',
        meanVelocity: [[0, 0, 0], [0, 0, 0]],
        meanPressure: [10, 4],
        turbulenceVariables: {},
        turbulentViscosity: [0, 0],
        hash: 'h',
        timestamp: '2026-01-01T00:00:00Z'
      },
      { density: rho, viscosity: mu, isConstant: true },
      ransZero
    );

    // Exact laminar limit parity
    expect(ransZero.x[0].aP).toBeCloseTo(lam.x[0].aP, 14);
    expect(ransZero.x[0].aN.get(1)).toBeCloseTo(lam.x[0].aN.get(1)!, 14);
    expect(ransZero.x[0].b).toBeCloseTo(lam.x[0].b, 14);
    // Internal face pressure conservation: b[0] + b[1] === 0
    expect(ransZero.x[0].b + ransZero.x[1].b).toBeCloseTo(0, 14);

    // Pure viscous diffusion with mu_t = 0.08 => mu_eff = 0.10 = 5 * mu
    const ransTurb = makeCoeffs();
    RansMomentumAssembly.assemble(
      mesh,
      {
        stateId: 'turb-visc',
        meanVelocity: [[0, 0, 0], [0, 0, 0]],
        meanPressure: [10, 4],
        turbulenceVariables: {},
        turbulentViscosity: [0.08, 0.08],
        hash: 'h2',
        timestamp: '2026-01-01T00:00:00Z'
      },
      { density: rho, viscosity: mu, isConstant: true },
      ransTurb
    );
    expect(ransTurb.x[0].aP / lam.x[0].aP).toBeCloseTo(5.0, 12);
    expect(ransTurb.x[0].aN.get(1)!).toBeCloseTo(-ransTurb.x[0].aP, 14);
    expect(ransTurb.x[1].aN.get(0)!).toBeCloseTo(-ransTurb.x[1].aP, 14);
  });

  it('REM-4: 3D SST_K_OMEGA duct converges legitimately with bcSpec, preserves mass, computes viscous wall drag, and drops pressure monotonically', () => {
    const nx = 8, ny = 4;
    const mesh = buildDuctMesh(nx, ny, 2.0, 0.2, 0.1);
    const fluid = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);

    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0 },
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
      }
    );

    expect(sol.converged).toBe(true);
    expect(sol.convergenceAudit?.terminationReason).toBe('CONVERGED');
    expect(sol.convergenceAudit?.continuity?.linf).toBeLessThan(1e-4);
    expect(sol.convergenceAudit?.momentumResidualLinf).toBeLessThan(1e-4);
    expect(sol.convergenceAudit?.turbulence?.kResidual).toBeLessThan(0.05);
    expect(sol.convergenceAudit?.turbulence?.omegaResidual).toBeLessThan(0.05);

    const mIn = sol.continuityAudit!.globalBoundaryBalance!.inletMassFlow;
    const mOut = sol.continuityAudit!.globalBoundaryBalance!.outletMassFlowRaw;
    expect(mIn).toBeCloseTo(1.225 * 2.0 * 0.2 * 0.1, 8);
    expect(Math.abs(mIn - mOut) / mIn).toBeLessThan(0.005);

    // Monotonic streamwise pressure drop along mid-channel row j = 1
    const idx = (i: number, j: number) => j * nx + i;
    expect(sol.pressure[idx(0, 1)]).toBeGreaterThan(sol.pressure[idx(3, 1)]);
    expect(sol.pressure[idx(3, 1)]).toBeGreaterThan(sol.pressure[idx(7, 1)]);
    expect(sol.pressure[idx(7, 1)]).toBeGreaterThan(0);

    // Non-trivial turbulent eddy viscosity
    const nut = sol.turbulence!.nut;
    expect(Math.min(...nut)).toBeGreaterThan(0);
    expect(Math.max(...nut)).toBeGreaterThan(fluid.viscosityPaS);

    // ConservationEnforcementEngine audit with real effective viscosity
    const muEff = nut.map(nt => fluid.viscosityPaS + nt);
    const enforcer = new ConservationEnforcementEngine();
    enforcer.evaluateIteration(
      sol.totalIterations,
      mesh,
      sol.velocity.u,
      sol.velocity.v,
      sol.velocity.w,
      sol.pressure,
      new Array(mesh.cells.length).fill(0),
      fluid.densityKgM3,
      fluid.viscosityPaS,
      0.01,
      0.5,
      0.5,
      0.2,
      muEff
    );
    const h = enforcer.getTelemetry().getHistory()[0];
    expect(h.mass.passed).toBe(true);
    expect(h.momentum.mx.viscousForceN).toBeLessThan(0);
    expect(h.energy.viscousDissipationW).toBeGreaterThan(0);
  });

  it('REM-5: Insufficient iteration budget explicitly reports UNCONVERGED (no synthetic convergence)', () => {
    const mesh = buildDuctMesh(8, 4, 2.0, 0.2, 0.1);
    const fluid = { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);

    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0.0, wallTurbulenceIntensity: 5.0 },
      {
        maxIterations: 5,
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

    expect(sol.converged).toBe(false);
    expect(sol.convergenceAudit?.terminationReason).toBe('MAX_ITERATIONS_REACHED');
  });

  it('REM-6: Non-realizable linear Boussinesq state is NOT clipped and fails downstream verifier & evidence()', () => {
    const model = new SstKomegaModel(SstKomegaConstants);
    const material = { density: 1.225, viscosity: 1.789e-5, isConstant: true };

    const evaluated = model.evaluate(
      {
        modelIdentity: model.getIdentity(),
        fields: { k: [1.0], omega: [100.0] },
        gradients: { grad_U: [[[500, 0, 0], [0, -500, 0], [0, 0, 0]]], grad_k: [[0, 0, 0]], grad_omega: [[0, 0, 0]] },
        production: [0],
        dissipation: [0],
        turbulentViscosity: [0],
        wallDistance: [10.0],
        validity: true,
        diagnostics: {},
        stateHash: 'non-realizable-ext'
      },
      undefined,
      material
    );

    // Must NOT silently clip Reynolds stress Rxx
    expect(evaluated.reynoldsStress!.Rxx[0]).toBeLessThan(0);
    expect(RealizabilityChecker.check(evaluated).realizable).toBe(false);
    expect(evaluated.diagnostics.reynoldsStressRealizable).toBe(0);
    expect(evaluated.diagnostics.boussinesqRealizabilityViolated).toBe(1);

    // Downstream verification and evidence must FAIL CLOSED
    const verified = SstIndependentVerifier.verify(evaluated);
    expect(verified.realizabilityPassed).toBe(false);
    expect(verified.isValid).toBe(false);
    expect(model.verify(evaluated)).toBe(false);

    const evidence = model.evidence(evaluated);
    expect(evidence.applicability).toBe('invalid');
    expect(evidence.capabilityStatus).toBe('FAILED');
    expect(evidence.verdict).toBe('FAILED');
    expect(evidence.failureCodes).toContain('BOUSSINESQ_NON_REALIZABLE');
  });
});
