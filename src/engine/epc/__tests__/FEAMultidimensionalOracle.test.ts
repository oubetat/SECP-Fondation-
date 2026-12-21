/**
 * Independent Multidimensional FEA Analytical Oracle Suite:
 * QUAD_2D (plane stress), TET_3D (3D constant-strain tet), HEX_3D (8-node brick).
 * Mission: SECP-INDEPENDENT-VERIFICATION-CRYPTOGRAPHIC-AND-MULTIDIMENSIONAL-FEA-ORACLE-001
 *
 * All reference displacements, stresses, strains, and reactions are derived
 * analytically from linear continuum elasticity independently of
 * ElementFormulationEngine / GlobalAssemblyEngine stiffness assembly.
 */

import { describe, it, expect } from 'vitest';
import { GlobalAssemblyEngine } from '../../structural-physics/GlobalAssemblyEngine';
import { LinearSolverAbstraction } from '../../structural-physics/LinearSolverAbstraction';
import { ElementFormulationEngine } from '../../structural-physics/ElementFormulationEngine';
import { ConstitutiveMatrixEngine } from '../../structural-physics/ConstitutiveMatrixEngine';
import { ShapeFunctionIsoparametricEngine } from '../../structural-physics/ShapeFunctionIsoparametricEngine';
import { FEAMesh, MaterialProperties, BoundaryCondition, LoadDefinition } from '../../structural-physics/StructuralPhysicsTypes';

function makeMaterial(id: string, E: number, nu: number): MaterialProperties {
  return { id, name: id, youngsModulus: E, poissonsRatio: nu, yieldStrength: 350e6, density: 7850 };
}

function matVec(A: number[][], v: number[]): number[] {
  return A.map(row => row.reduce((sum, a, j) => sum + a * v[j], 0));
}

describe('Multidimensional FEA Independent Analytical Oracles (QUAD_2D, TET_3D, HEX_3D)', () => {
  it('QUAD_2D Oracle 1 (Plane Stress Uniaxial Tension Patch Test): exact displacements, stress, reactions, equilibrium', () => {
    const E = 200e9;
    const nu = 0.30;
    const t = 0.01; // m
    const sigmaX = 100e6; // Pa
    const mat = makeMaterial('QUAD-MAT', E, nu);
    const matMap = new Map([[mat.id, mat]]);

    // Independent analytical reference (Plane Stress Hooke's Law on unit square [0,1]x[0,1])
    const epsXExact = sigmaX / E; // 5e-4
    const epsYExact = (-nu * sigmaX) / E; // -1.5e-4
    const nodalForceRight = (sigmaX * t * 1.0) / 2.0; // 500,000 N per node on x=1

    const mesh: FEAMesh = {
      nodes: [
        { id: 1, x: 0, y: 0, z: 0, dofIndices: [0, 1] },
        { id: 2, x: 1, y: 0, z: 0, dofIndices: [2, 3] },
        { id: 3, x: 1, y: 1, z: 0, dofIndices: [4, 5] },
        { id: 4, x: 0, y: 1, z: 0, dofIndices: [6, 7] }
      ],
      elements: [{ id: 1, type: 'QUAD_2D', nodeIds: [1, 2, 3, 4], materialId: mat.id, thickness: t }],
      qualityMetrics: { aspectRatioMin: 1, aspectRatioMax: 1, jacobianDeterminantMin: 0.25, isValid: true }
    };
    const bcs: BoundaryCondition[] = [
      { id: 'BC-1', nodeId: 1, type: 'PINNED', constrainedDOFs: [true, true] },
      { id: 'BC-4', nodeId: 4, type: 'ROLLER', constrainedDOFs: [true, false] }
    ];
    const loads: LoadDefinition[] = [
      { id: 'L-2', nodeId: 2, forceVector: { x: nodalForceRight, y: 0, z: 0 } },
      { id: 'L-3', nodeId: 3, forceVector: { x: nodalForceRight, y: 0, z: 0 } }
    ];

    const unconstrained = GlobalAssemblyEngine.assembleSystemWithoutBoundaryPenalty(mesh, loads, matMap);
    const reduced = GlobalAssemblyEngine.assembleReducedSystem(mesh, bcs, loads, matMap);
    const diag = LinearSolverAbstraction.solveWithDiagnostics(reduced.K, reduced.F);
    expect(diag.converged).toBe(true);
    expect(diag.relativeResidual).toBeLessThan(1e-12);

    const u = new Array(8).fill(0);
    reduced.freeDOFs.forEach((gDof, i) => { u[gDof] = diag.x[i]; });

    // Analytical displacements
    const uExact = [0, 0, epsXExact, 0, epsXExact, epsYExact, 0, epsYExact];
    const maxDispRelErr = Math.max(
      ...uExact.map((ref, i) => (Math.abs(ref) > 0 ? Math.abs(u[i] - ref) / Math.abs(ref) : Math.abs(u[i])))
    );
    expect(maxDispRelErr).toBeLessThan(1e-11);

    // Recover stress at element center (0, 0) via B*u -> D*eps
    const { B } = ShapeFunctionIsoparametricEngine.evaluateQuad4(0, 0, mesh.nodes);
    const D = ConstitutiveMatrixEngine.getPlaneStressMatrix(mat);
    const sigma = matVec(D, matVec(B, u));
    expect(Math.abs(sigma[0] - sigmaX) / sigmaX).toBeLessThan(1e-11);
    expect(Math.abs(sigma[1]) / sigmaX).toBeLessThan(1e-11);
    expect(Math.abs(sigma[2]) / sigmaX).toBeLessThan(1e-11);

    // Reaction recovery R = K_unconstrained * u - F_applied
    const Ku = unconstrained.K.multiplyVector(u);
    const R = Ku.map((v, i) => v - unconstrained.F[i]);
    const totalRx = R[0] + R[6];
    const totalRy = R[1];
    expect(Math.abs(totalRx + 2 * nodalForceRight) / (2 * nodalForceRight)).toBeLessThan(1e-11);
    expect(Math.abs(totalRy) / (2 * nodalForceRight)).toBeLessThan(1e-11);
  });

  it('QUAD_2D Oracle 2 (Pure Shear Patch Test): exact shear strain gamma_xy = tau / G', () => {
    const E = 200e9;
    const nu = 0.25;
    const G = E / (2 * (1 + nu));
    const t = 0.01;
    const tau = 50e6; // Pa
    const gammaExact = tau / G; // 6.25e-4
    const mat = makeMaterial('QUAD-SHEAR', E, nu);
    const matMap = new Map([[mat.id, mat]]);
    const fSide = (tau * t * 1.0) / 2.0; // 250,000 N

    const mesh: FEAMesh = {
      nodes: [
        { id: 1, x: 0, y: 0, z: 0, dofIndices: [0, 1] },
        { id: 2, x: 1, y: 0, z: 0, dofIndices: [2, 3] },
        { id: 3, x: 1, y: 1, z: 0, dofIndices: [4, 5] },
        { id: 4, x: 0, y: 1, z: 0, dofIndices: [6, 7] }
      ],
      elements: [{ id: 1, type: 'QUAD_2D', nodeIds: [1, 2, 3, 4], materialId: mat.id, thickness: t }],
      qualityMetrics: { aspectRatioMin: 1, aspectRatioMax: 1, jacobianDeterminantMin: 0.25, isValid: true }
    };
    const bcs: BoundaryCondition[] = [
      { id: 'BC-1', nodeId: 1, type: 'PINNED', constrainedDOFs: [true, true] },
      { id: 'BC-2', nodeId: 2, type: 'ROLLER', constrainedDOFs: [false, true] }
    ];
    // Pure shear nodal force distribution: top +X, bottom -X, right +Y, left -Y
    const loads: LoadDefinition[] = [
      { id: 'L-1', nodeId: 1, forceVector: { x: -fSide, y: -fSide, z: 0 } },
      { id: 'L-2', nodeId: 2, forceVector: { x: -fSide, y: fSide, z: 0 } },
      { id: 'L-3', nodeId: 3, forceVector: { x: fSide, y: fSide, z: 0 } },
      { id: 'L-4', nodeId: 4, forceVector: { x: fSide, y: -fSide, z: 0 } }
    ];

    const reduced = GlobalAssemblyEngine.assembleReducedSystem(mesh, bcs, loads, matMap);
    const diag = LinearSolverAbstraction.solveWithDiagnostics(reduced.K, reduced.F);
    expect(diag.converged).toBe(true);

    const u = new Array(8).fill(0);
    reduced.freeDOFs.forEach((gDof, i) => { u[gDof] = diag.x[i]; });

    // For bottom edge fixed in y (u1=(0,0), u2y=0): pure simple shear u = (gamma*y, 0)
    expect(Math.abs(u[6] - gammaExact) / gammaExact).toBeLessThan(1e-11);
    expect(Math.abs(u[4] - gammaExact) / gammaExact).toBeLessThan(1e-11);
    expect(Math.abs(u[2])).toBeLessThan(1e-14);
    expect(Math.abs(u[5])).toBeLessThan(1e-14);
    expect(Math.abs(u[7])).toBeLessThan(1e-14);
  });

  it('TET_3D Oracle (Unit Corner Tetrahedron Uniaxial Tension + Rigid-Body Zero Strain)', () => {
    const E = 200e9;
    const nu = 0.25;
    const sigmaX = 100e6;
    const V = 1 / 6; // m^3 for unit right-corner tet
    const mat = makeMaterial('TET-MAT', E, nu);
    const matMap = new Map([[mat.id, mat]]);

    // Independent analytical derivation by Gauss divergence theorem:
    // eps_xx = sigmaX / E, eps_yy = eps_zz = -nu * sigmaX / E
    // Nodal force f_1x = V * sigmaX = 100e6 / 6 N
    const epsXExact = sigmaX / E;
    const epsYZExact = (-nu * sigmaX) / E;
    const f1x = V * sigmaX;

    const mesh: FEAMesh = {
      nodes: [
        { id: 1, x: 0, y: 0, z: 0, dofIndices: [0, 1, 2] },
        { id: 2, x: 1, y: 0, z: 0, dofIndices: [3, 4, 5] },
        { id: 3, x: 0, y: 1, z: 0, dofIndices: [6, 7, 8] },
        { id: 4, x: 0, y: 0, z: 1, dofIndices: [9, 10, 11] }
      ],
      elements: [{ id: 1, type: 'TET_3D', nodeIds: [1, 2, 3, 4], materialId: mat.id }],
      qualityMetrics: { aspectRatioMin: 1, aspectRatioMax: 1.5, jacobianDeterminantMin: 1, isValid: true }
    };
    // Exact 6-DOF minimal constraints permitting full 3D Poisson contraction
    const bcs: BoundaryCondition[] = [
      { id: 'BC-1', nodeId: 1, type: 'FIXED', constrainedDOFs: [true, true, true] },
      { id: 'BC-3', nodeId: 3, type: 'ROLLER', constrainedDOFs: [true, false, true] },
      { id: 'BC-4', nodeId: 4, type: 'ROLLER', constrainedDOFs: [true, true, false] }
    ];
    const loads: LoadDefinition[] = [{ id: 'L-2', nodeId: 2, forceVector: { x: f1x, y: 0, z: 0 } }];

    const unconstrained = GlobalAssemblyEngine.assembleSystemWithoutBoundaryPenalty(mesh, loads, matMap);
    const reduced = GlobalAssemblyEngine.assembleReducedSystem(mesh, bcs, loads, matMap);
    const diag = LinearSolverAbstraction.solveWithDiagnostics(reduced.K, reduced.F);
    expect(diag.converged).toBe(true);
    expect(diag.relativeResidual).toBeLessThan(1e-12);

    const u = new Array(12).fill(0);
    reduced.freeDOFs.forEach((gDof, i) => { u[gDof] = diag.x[i]; });

    // Analytical displacements: u2=(epsX,0,0), u3=(0,epsYZ,0), u4=(0,0,epsYZ)
    expect(Math.abs(u[3] - epsXExact) / epsXExact).toBeLessThan(1e-11);
    expect(Math.abs(u[7] - epsYZExact) / Math.abs(epsYZExact)).toBeLessThan(1e-11);
    expect(Math.abs(u[11] - epsYZExact) / Math.abs(epsYZExact)).toBeLessThan(1e-11);
    expect(Math.abs(u[4])).toBeLessThan(1e-14);
    expect(Math.abs(u[5])).toBeLessThan(1e-14);

    // Reaction balance R = K * u - F
    const Ku = unconstrained.K.multiplyVector(u);
    const R = Ku.map((v, i) => v - unconstrained.F[i]);
    const totalRx = R[0] + R[6] + R[9];
    expect(Math.abs(totalRx + f1x) / f1x).toBeLessThan(1e-11);
    expect(Math.abs(R[0] + f1x) / f1x).toBeLessThan(1e-11);

    // Rigid-body translation mode must produce zero force (K * u_rigid = 0)
    const uRigid = [1.5, -2.3, 0.7, 1.5, -2.3, 0.7, 1.5, -2.3, 0.7, 1.5, -2.3, 0.7];
    const fRigid = unconstrained.K.multiplyVector(uRigid);
    const maxEntry = 200e9 * V;
    const rigidNorm = Math.sqrt(fRigid.reduce((s, v) => s + v * v, 0));
    expect(rigidNorm / maxEntry).toBeLessThan(1e-13);

    // Inverted tetrahedron (swap coordinates of nodes 2 and 3 so vol = -1/6 < 0)
    const badTetNodes = mesh.nodes.map(n => {
      if (n.id === 2) return { ...n, x: 0, y: 1, z: 0 };
      if (n.id === 3) return { ...n, x: 1, y: 0, z: 0 };
      return n;
    });
    expect(() => ElementFormulationEngine.formulateElementStiffness(mesh.elements[0], badTetNodes, matMap)).toThrow(
      /Invalid TET_3D Element/
    );
  });

  it('HEX_3D Oracle (Unit Cube Uniaxial Tension Patch Test + Rigid-Body Zero Strain + Inverted Jacobian Rejection)', () => {
    const E = 200e9;
    const nu = 0.25;
    const sigmaX = 100e6;
    const mat = makeMaterial('HEX-MAT', E, nu);
    const matMap = new Map([[mat.id, mat]]);

    const epsXExact = sigmaX / E; // 5e-4
    const epsYZExact = (-nu * sigmaX) / E; // -1.25e-4
    const fNodeRight = (sigmaX * 1.0 * 1.0) / 4.0; // 25e6 N per node on x=1

    const mesh: FEAMesh = {
      nodes: [
        { id: 1, x: 0, y: 0, z: 0, dofIndices: [0, 1, 2] },
        { id: 2, x: 1, y: 0, z: 0, dofIndices: [3, 4, 5] },
        { id: 3, x: 1, y: 1, z: 0, dofIndices: [6, 7, 8] },
        { id: 4, x: 0, y: 1, z: 0, dofIndices: [9, 10, 11] },
        { id: 5, x: 0, y: 0, z: 1, dofIndices: [12, 13, 14] },
        { id: 6, x: 1, y: 0, z: 1, dofIndices: [15, 16, 17] },
        { id: 7, x: 1, y: 1, z: 1, dofIndices: [18, 19, 20] },
        { id: 8, x: 0, y: 1, z: 1, dofIndices: [21, 22, 23] }
      ],
      elements: [{ id: 1, type: 'HEX_3D', nodeIds: [1, 2, 3, 4, 5, 6, 7, 8], materialId: mat.id }],
      qualityMetrics: { aspectRatioMin: 1, aspectRatioMax: 1, jacobianDeterminantMin: 0.125, isValid: true }
    };

    // Exact minimal constraints preventing rigid-body modes while permitting free Poisson contraction
    const bcs: BoundaryCondition[] = [
      { id: 'BC-1', nodeId: 1, type: 'FIXED', constrainedDOFs: [true, true, true] },
      { id: 'BC-4', nodeId: 4, type: 'ROLLER', constrainedDOFs: [true, false, true] },
      { id: 'BC-5', nodeId: 5, type: 'ROLLER', constrainedDOFs: [true, false, false] },
      { id: 'BC-8', nodeId: 8, type: 'ROLLER', constrainedDOFs: [true, false, false] }
    ];
    const loads: LoadDefinition[] = [2, 3, 6, 7].map(nid => ({
      id: `L-${nid}`,
      nodeId: nid,
      forceVector: { x: fNodeRight, y: 0, z: 0 }
    }));

    const unconstrained = GlobalAssemblyEngine.assembleSystemWithoutBoundaryPenalty(mesh, loads, matMap);
    const reduced = GlobalAssemblyEngine.assembleReducedSystem(mesh, bcs, loads, matMap);
    const diag = LinearSolverAbstraction.solveWithDiagnostics(reduced.K, reduced.F);
    expect(diag.converged).toBe(true);
    expect(diag.relativeResidual).toBeLessThan(1e-12);

    const u = new Array(24).fill(0);
    reduced.freeDOFs.forEach((gDof, i) => { u[gDof] = diag.x[i]; });

    // Every node (x, y, z) must match analytical field (epsX*x, epsYZ*y, epsYZ*z)
    mesh.nodes.forEach((n, idx) => {
      const uxRef = epsXExact * n.x;
      const uyRef = epsYZExact * n.y;
      const uzRef = epsYZExact * n.z;
      expect(Math.abs(u[idx * 3 + 0] - uxRef)).toBeLessThan(1e-14);
      expect(Math.abs(u[idx * 3 + 1] - uyRef)).toBeLessThan(1e-14);
      expect(Math.abs(u[idx * 3 + 2] - uzRef)).toBeLessThan(1e-14);
    });

    // Recover 3D stress at element center (0, 0, 0)
    const { B } = ShapeFunctionIsoparametricEngine.evaluateHex8(0, 0, 0, mesh.nodes);
    const D = ConstitutiveMatrixEngine.getIsotropic3DMatrix(mat);
    const sigma = matVec(D, matVec(B, u));
    expect(Math.abs(sigma[0] - sigmaX) / sigmaX).toBeLessThan(1e-11);
    for (let c = 1; c < 6; c++) {
      expect(Math.abs(sigma[c]) / sigmaX).toBeLessThan(1e-11);
    }

    // Equilibrium reaction check
    const Ku = unconstrained.K.multiplyVector(u);
    const R = Ku.map((v, i) => v - unconstrained.F[i]);
    const totalRx = R[0] + R[9] + R[12] + R[21];
    expect(Math.abs(totalRx + sigmaX) / sigmaX).toBeLessThan(1e-11);

    // Rigid-body zero-strain check
    const uRigid = mesh.nodes.flatMap(() => [0.5, -1.2, 3.4]);
    const fRigid = unconstrained.K.multiplyVector(uRigid);
    const rigidNorm = Math.sqrt(fRigid.reduce((s, v) => s + v * v, 0));
    expect(rigidNorm / E).toBeLessThan(1e-13);

    // Inverted Hex8 (swap z=0 and z=1 coordinates while keeping node IDs so detJ < 0)
    const invertedNodes = mesh.nodes.map(n => ({ ...n, z: n.z === 0 ? 1 : 0 }));
    expect(() => ElementFormulationEngine.formulateElementStiffness(mesh.elements[0], invertedNodes, matMap)).toThrow(
      /Invalid Hex8 Element/
    );
  });
});
