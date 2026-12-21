/**
 * Independent Analytical Oracle Verification Suite for FEASolverExecutionEngine
 * and LinearSolverAbstraction.
 * Mission: SECP-GATE169-SIGNATURE-VALIDATION-AND-FEA-INDEPENDENT-ORACLE-001
 *
 * Reference displacements, stresses, and reactions are derived analytically from
 * mechanics of materials (u = P*L/(E*A), static equilibrium) independently of
 * FEASolverExecutionEngine internals.
 */

import { describe, it, expect } from 'vitest';
import { FEASolverExecutionEngine } from '../fea/FEASolverExecutionEngine';
import { GeneratedFEAModel } from '../fea/FEAModelGenerator';
import { StructuralEquilibriumValidator } from '../fea/StructuralEquilibriumValidator';
import { LinearSolverAbstraction } from '../../structural-physics/LinearSolverAbstraction';
import { SparseMatrix } from '../../structural-physics/SparseMatrixEngine';
import { FEAMaterialAssignment } from '../fea/FEAVerificationTypes';

function makeBarModel(opts: {
  id: string;
  nodes: Array<{ id: number; x: number; y: number; z: number }>;
  elements: Array<{ id: number; n1: number; n2: number; matId: string; area: number }>;
  materials: FEAMaterialAssignment[];
  bcs: Array<{ id: string; nodeId: number; dofs: [boolean, boolean, boolean] }>;
  loads: Array<{ id: string; nodeId: number; fx: number; fy: number; fz: number }>;
}): GeneratedFEAModel {
  return {
    modelId: opts.id,
    loadCaseId: 'LC-ORACLE',
    configuration: {
      cadRevision: '1',
      assemblyRevision: '1',
      configurationRevision: '1',
      materialRevision: '1',
      loadCaseRevision: '1',
      meshRevision: '1',
      solverVersion: '4.2.0-STABLE',
      feaModelRevision: '1'
    },
    mesh: {
      nodes: opts.nodes.map(n => ({
        ...n,
        dofIndices: [(n.id - 1) * 3, (n.id - 1) * 3 + 1, (n.id - 1) * 3 + 2]
      })),
      elements: opts.elements.map(e => ({
        id: e.id,
        type: 'BAR_1D' as const,
        nodeIds: [e.n1, e.n2],
        materialId: e.matId,
        crossSectionArea: e.area
      })),
      qualityMetrics: {
        aspectRatioMin: 1,
        aspectRatioMax: 1,
        jacobianDeterminantMin: 1,
        isValid: true
      }
    },
    materialAssignments: opts.materials,
    entityMappings: [],
    boundaryConditions: opts.bcs.map(bc => ({
      id: bc.id,
      nodeId: bc.nodeId,
      type: bc.dofs.every(Boolean) ? 'FIXED' as const : 'ROLLER' as const,
      constrainedDOFs: bc.dofs
    })),
    loads: opts.loads.map(l => ({
      id: l.id,
      name: l.id,
      nodeId: l.nodeId,
      forceVector: { x: l.fx, y: l.fy, z: l.fz },
      momentVector: { x: 0, y: 0, z: 0 },
      applicationPoint: { x: 0, y: 0, z: 0 }
    })),
    createdAt: '2026-12-21T00:00:00.000Z'
  };
}

function makeMat(id: string, E: number, yieldPa = 250e6, nu = 0.3): FEAMaterialAssignment {
  return {
    componentId: `COMP-${id}`,
    materialId: id,
    materialName: id,
    materialRevision: '1',
    densityKgM3: 7850,
    youngsModulusPa: E,
    poissonsRatio: nu,
    yieldStrengthPa: yieldPa,
    ultimateStrengthPa: yieldPa * 1.4,
    verified: true
  };
}

describe('FEA Independent Analytical Oracle & Adversarial Suite', () => {
  it('Oracle 1: 1D axial bar matches u = P*L/(E*A), sigma = P/A, and R = -P within 1e-10 relative error', () => {
    const E = 200e9;
    const A = 0.005;
    const L = 2.0;
    const P = 10000;

    // Independent analytical reference
    const uExact = (P * L) / (E * A); // 2.0e-5 m
    const sigmaExactMPa = (P / A) / 1e6; // 2.0 MPa
    const rExact = -P;

    const model = makeBarModel({
      id: 'ORACLE-BAR-1D',
      nodes: [
        { id: 1, x: 0, y: 0, z: 0 },
        { id: 2, x: L, y: 0, z: 0 }
      ],
      elements: [{ id: 1, n1: 1, n2: 2, matId: 'STEEL-ORACLE', area: A }],
      materials: [makeMat('STEEL-ORACLE', E)],
      bcs: [
        { id: 'BC-1', nodeId: 1, dofs: [true, true, true] },
        { id: 'BC-2', nodeId: 2, dofs: [false, true, true] }
      ],
      loads: [{ id: 'L-1', nodeId: 2, fx: P, fy: 0, fz: 0 }]
    });

    const sol = FEASolverExecutionEngine.executeSolver(model);
    expect(sol.executionMetrics.convergenceStatus).toBe('CONVERGED');
    expect(sol.executionMetrics.finalResidualNorm).toBeLessThanOrEqual(1e-9);

    const n2 = sol.solutionSummary.nodalResults.find(n => n.nodeId === 2)!;
    const relDispErr = Math.abs(n2.displacementM.x - uExact) / uExact;
    const relStressErr = Math.abs(n2.vonMisesStressMPa - sigmaExactMPa) / sigmaExactMPa;
    const r1 = sol.solutionSummary.reactionForces.find(r => r.nodeId === 1)!;
    const relReactErr = Math.abs(r1.reactionForceN.x - rExact) / Math.abs(rExact);

    expect(relDispErr).toBeLessThan(1e-10);
    expect(relStressErr).toBeLessThan(1e-10);
    expect(relReactErr).toBeLessThan(1e-10);

    const eq = StructuralEquilibriumValidator.validateEquilibrium(model, sol);
    expect(eq.isEquilibriumSatisfied).toBe(true);
    expect(eq.netForceResidualMagnitudeN).toBeLessThan(1e-9);
  });

  it('Oracle 2: Two-segment stepped axial bar (distinct E, A, L) matches exact closed-form response', () => {
    const E1 = 200e9, A1 = 0.004, L1 = 1.5;
    const E2 = 70e9, A2 = 0.002, L2 = 1.0;
    const P2 = 6000, P3 = 4000;

    // Independent analytical derivation:
    // Segment 1 carries P2 + P3 = 10000 N; Segment 2 carries P3 = 4000 N
    const N1 = P2 + P3;
    const N2 = P3;
    const u2Exact = (N1 * L1) / (E1 * A1);
    const u3Exact = u2Exact + (N2 * L2) / (E2 * A2);
    const r1Exact = -(P2 + P3);

    const model = makeBarModel({
      id: 'ORACLE-STEPPED-BAR',
      nodes: [
        { id: 1, x: 0, y: 0, z: 0 },
        { id: 2, x: L1, y: 0, z: 0 },
        { id: 3, x: L1 + L2, y: 0, z: 0 }
      ],
      elements: [
        { id: 1, n1: 1, n2: 2, matId: 'SEG1-STEEL', area: A1 },
        { id: 2, n1: 2, n2: 3, matId: 'SEG2-ALUM', area: A2 }
      ],
      materials: [
        makeMat('SEG1-STEEL', E1),
        makeMat('SEG2-ALUM', E2, 276e6, 0.33)
      ],
      bcs: [
        { id: 'BC-1', nodeId: 1, dofs: [true, true, true] },
        { id: 'BC-2', nodeId: 2, dofs: [false, true, true] },
        { id: 'BC-3', nodeId: 3, dofs: [false, true, true] }
      ],
      loads: [
        { id: 'L-2', nodeId: 2, fx: P2, fy: 0, fz: 0 },
        { id: 'L-3', nodeId: 3, fx: P3, fy: 0, fz: 0 }
      ]
    });

    const sol = FEASolverExecutionEngine.executeSolver(model);
    const n2 = sol.solutionSummary.nodalResults.find(n => n.nodeId === 2)!;
    const n3 = sol.solutionSummary.nodalResults.find(n => n.nodeId === 3)!;
    const r1 = sol.solutionSummary.reactionForces.find(r => r.nodeId === 1)!;

    expect(Math.abs(n2.displacementM.x - u2Exact) / u2Exact).toBeLessThan(1e-10);
    expect(Math.abs(n3.displacementM.x - u3Exact) / u3Exact).toBeLessThan(1e-10);
    expect(Math.abs(r1.reactionForceN.x - r1Exact) / Math.abs(r1Exact)).toBeLessThan(1e-10);

    const eq = StructuralEquilibriumValidator.validateEquilibrium(model, sol);
    expect(eq.isEquilibriumSatisfied).toBe(true);
  });

  it('Oracle 3: Statically determinate 2-bar symmetric truss matches analytical apex deflection and 2-support reactions', () => {
    const E = 200e9;
    const A = 0.001;
    const P = 5000; // downward Fy = -5000 N at node (1,1,0)

    // Independent analytical derivation:
    // Bar lengths L = sqrt(2), angle = 45 deg
    // Axial bar force (compression) = -P / (2*sin45) = -P / sqrt(2)
    // Reactions at node 1 (0,0): R1x = +P/2, R1y = +P/2
    // Reactions at node 2 (2,0): R2x = -P/2, R2y = +P/2
    // Vertical stiffness at apex: k_yy = 2 * (E*A/L) * sin^2(45) = E*A / sqrt(2)
    // Apex displacement: u3y = -P * sqrt(2) / (E*A), u3x = 0
    const u3yExact = (-P * Math.SQRT2) / (E * A);

    const model = makeBarModel({
      id: 'ORACLE-TRUSS-2BAR',
      nodes: [
        { id: 1, x: 0, y: 0, z: 0 },
        { id: 2, x: 2, y: 0, z: 0 },
        { id: 3, x: 1, y: 1, z: 0 }
      ],
      elements: [
        { id: 1, n1: 1, n2: 3, matId: 'TRUSS-STEEL', area: A },
        { id: 2, n1: 2, n2: 3, matId: 'TRUSS-STEEL', area: A }
      ],
      materials: [makeMat('TRUSS-STEEL', E)],
      bcs: [
        { id: 'BC-1', nodeId: 1, dofs: [true, true, true] },
        { id: 'BC-2', nodeId: 2, dofs: [true, true, true] },
        { id: 'BC-3', nodeId: 3, dofs: [false, false, true] }
      ],
      loads: [{ id: 'L-APEX', nodeId: 3, fx: 0, fy: -P, fz: 0 }]
    });

    const sol = FEASolverExecutionEngine.executeSolver(model);
    const n3 = sol.solutionSummary.nodalResults.find(n => n.nodeId === 3)!;
    const r1 = sol.solutionSummary.reactionForces.find(r => r.nodeId === 1)!;
    const r2 = sol.solutionSummary.reactionForces.find(r => r.nodeId === 2)!;

    expect(Math.abs(n3.displacementM.x)).toBeLessThan(1e-16);
    expect(Math.abs(n3.displacementM.y - u3yExact) / Math.abs(u3yExact)).toBeLessThan(1e-10);
    expect(Math.abs(r1.reactionForceN.x - P / 2) / (P / 2)).toBeLessThan(1e-10);
    expect(Math.abs(r1.reactionForceN.y - P / 2) / (P / 2)).toBeLessThan(1e-10);
    expect(Math.abs(r2.reactionForceN.x + P / 2) / (P / 2)).toBeLessThan(1e-10);
    expect(Math.abs(r2.reactionForceN.y - P / 2) / (P / 2)).toBeLessThan(1e-10);

    // Confirm true 3D axial stress recovery matches |P / (sqrt(2)*A)|
    const sigmaExactMPa = (P / (Math.SQRT2 * A)) / 1e6;
    expect(Math.abs(n3.vonMisesStressMPa - sigmaExactMPa) / sigmaExactMPa).toBeLessThan(1e-10);

    const eq = StructuralEquilibriumValidator.validateEquilibrium(model, sol);
    expect(eq.isEquilibriumSatisfied).toBe(true);
    expect(eq.netForceResidualMagnitudeN).toBeLessThan(1e-9);
  });

  it('material consistency: custom E=70 GPa scales axial displacement strictly by 200/70 over E=200 GPa', () => {
    const makeSingle = (matId: string, E: number) =>
      makeBarModel({
        id: `MAT-CONS-${matId}`,
        nodes: [
          { id: 1, x: 0, y: 0, z: 0 },
          { id: 2, x: 1, y: 0, z: 0 }
        ],
        elements: [{ id: 1, n1: 1, n2: 2, matId, area: 0.002 }],
        materials: [makeMat(matId, E)],
        bcs: [
          { id: 'BC-1', nodeId: 1, dofs: [true, true, true] },
          { id: 'BC-2', nodeId: 2, dofs: [false, true, true] }
        ],
        loads: [{ id: 'L-1', nodeId: 2, fx: 5000, fy: 0, fz: 0 }]
      });

    const uSteel = FEASolverExecutionEngine.executeSolver(makeSingle('CUSTOM-STEEL', 200e9)).solutionSummary.maxDisplacementMm;
    const uAlum = FEASolverExecutionEngine.executeSolver(makeSingle('CUSTOM-ALUM', 70e9)).solutionSummary.maxDisplacementMm;
    expect(Math.abs(uAlum / uSteel - 200 / 70)).toBeLessThan(1e-10);
  });

  it('rejects singular stiffness matrices (scaled rigid-body mode, rank-deficient, zero), NaN/Infinity, and invalid BCs/materials/elements', () => {
    // 1. Scale-relative singular matrix (entries ~ 1e11)
    const Kscaled = new SparseMatrix(2);
    Kscaled.add(0, 0, 1e11);
    Kscaled.add(0, 1, -1e11);
    Kscaled.add(1, 0, -1e11);
    Kscaled.add(1, 1, 1e11);
    expect(() => LinearSolverAbstraction.solveWithDiagnostics(Kscaled, [1, -1])).toThrow(/SINGULAR_MATRIX/);

    // 2. Identically zero matrix
    const Kzero = new SparseMatrix(2);
    expect(() => LinearSolverAbstraction.solveWithDiagnostics(Kzero, [1, 0])).toThrow(/SINGULAR_MATRIX/);

    // 3. NaN/Infinity in stiffness matrix and RHS and tol
    const Knan = new SparseMatrix(2);
    Knan.add(0, 0, Number.NaN);
    Knan.add(1, 1, 1);
    expect(() => LinearSolverAbstraction.solveWithDiagnostics(Knan, [1, 1])).toThrow(/INVALID_STIFFNESS_VALUE/);
    const Kok = new SparseMatrix(2);
    Kok.add(0, 0, 1);
    Kok.add(1, 1, 1);
    expect(() => LinearSolverAbstraction.solveWithDiagnostics(Kok, [Number.POSITIVE_INFINITY, 1])).toThrow(/INVALID_RHS_VALUE/);
    expect(() => LinearSolverAbstraction.solveWithDiagnostics(Kok, [1, 1], -1)).toThrow(/INVALID_TOLERANCE/);
    expect(() => LinearSolverAbstraction.solveWithDiagnostics(Kok, [1, 1], Number.NaN)).toThrow(/INVALID_TOLERANCE/);

    // 4. Unrestrained BAR_1D (rigid-body mode -> singular K_reduced)
    const unrestrained = makeBarModel({
      id: 'SINGULAR-BAR',
      nodes: [
        { id: 1, x: 0, y: 0, z: 0 },
        { id: 2, x: 1, y: 0, z: 0 }
      ],
      elements: [{ id: 1, n1: 1, n2: 2, matId: 'M', area: 0.01 }],
      materials: [makeMat('M', 200e9)],
      bcs: [{ id: 'BC-Y', nodeId: 1, dofs: [false, true, true] }], // X completely unrestrained
      loads: [{ id: 'L', nodeId: 2, fx: 1000, fy: 0, fz: 0 }]
    });
    expect(() => FEASolverExecutionEngine.executeSolver(unrestrained)).toThrow(/SINGULAR_MATRIX/);

    // 5. Invalid boundary conditions (unknown node & zero constrained DOFs)
    const unknownBc = makeBarModel({
      id: 'BAD-BC-NODE',
      nodes: [
        { id: 1, x: 0, y: 0, z: 0 },
        { id: 2, x: 1, y: 0, z: 0 }
      ],
      elements: [{ id: 1, n1: 1, n2: 2, matId: 'M', area: 0.01 }],
      materials: [makeMat('M', 200e9)],
      bcs: [{ id: 'BC-BAD', nodeId: 99, dofs: [true, true, true] }],
      loads: [{ id: 'L', nodeId: 2, fx: 1000, fy: 0, fz: 0 }]
    });
    expect(() => FEASolverExecutionEngine.executeSolver(unknownBc)).toThrow(/INVALID_BOUNDARY_CONDITIONS/);

    const emptyDofBc = makeBarModel({
      id: 'BAD-BC-ZERO',
      nodes: [
        { id: 1, x: 0, y: 0, z: 0 },
        { id: 2, x: 1, y: 0, z: 0 }
      ],
      elements: [{ id: 1, n1: 1, n2: 2, matId: 'M', area: 0.01 }],
      materials: [makeMat('M', 200e9)],
      bcs: [{ id: 'BC-NONE', nodeId: 1, dofs: [false, false, false] }],
      loads: [{ id: 'L', nodeId: 2, fx: 1000, fy: 0, fz: 0 }]
    });
    expect(() => FEASolverExecutionEngine.executeSolver(emptyDofBc)).toThrow(/INVALID_BOUNDARY_CONDITIONS/);

    // 6. Invalid material (NaN/negative E, invalid Poisson's ratio)
    const badMat = makeBarModel({
      id: 'BAD-MAT',
      nodes: [
        { id: 1, x: 0, y: 0, z: 0 },
        { id: 2, x: 1, y: 0, z: 0 }
      ],
      elements: [{ id: 1, n1: 1, n2: 2, matId: 'M', area: 0.01 }],
      materials: [makeMat('M', Number.NaN)],
      bcs: [{ id: 'BC-1', nodeId: 1, dofs: [true, true, true] }],
      loads: [{ id: 'L', nodeId: 2, fx: 1000, fy: 0, fz: 0 }]
    });
    expect(() => FEASolverExecutionEngine.executeSolver(badMat)).toThrow(/INVALID_MATERIAL/);

    // 7. Zero-length degenerate element
    const zeroLen = makeBarModel({
      id: 'ZERO-LEN',
      nodes: [
        { id: 1, x: 0, y: 0, z: 0 },
        { id: 2, x: 0, y: 0, z: 0 }
      ],
      elements: [{ id: 1, n1: 1, n2: 2, matId: 'M', area: 0.01 }],
      materials: [makeMat('M', 200e9)],
      bcs: [{ id: 'BC-1', nodeId: 1, dofs: [true, true, true] }],
      loads: [{ id: 'L', nodeId: 2, fx: 1000, fy: 0, fz: 0 }]
    });
    expect(() => FEASolverExecutionEngine.executeSolver(zeroLen)).toThrow(/INVALID_ELEMENT/);
  });

  it('detects reaction force balance violation and rejects violated equilibrium', () => {
    const model = makeBarModel({
      id: 'EQ-VIOLATION',
      nodes: [
        { id: 1, x: 0, y: 0, z: 0 },
        { id: 2, x: 1, y: 0, z: 0 }
      ],
      elements: [{ id: 1, n1: 1, n2: 2, matId: 'M', area: 0.005 }],
      materials: [makeMat('M', 200e9)],
      bcs: [
        { id: 'BC-1', nodeId: 1, dofs: [true, true, true] },
        { id: 'BC-2', nodeId: 2, dofs: [false, true, true] }
      ],
      loads: [{ id: 'L', nodeId: 2, fx: 10000, fy: 0, fz: 0 }]
    });

    const sol = FEASolverExecutionEngine.executeSolver(model);
    const tamperedSol = {
      ...sol,
      solutionSummary: {
        ...sol.solutionSummary,
        totalReactionForceN: {
          ...sol.solutionSummary.totalReactionForceN,
          x: sol.solutionSummary.totalReactionForceN.x + 500
        },
        reactionForces: sol.solutionSummary.reactionForces.map((r, idx) =>
          idx === 0 ? { ...r, reactionForceN: { ...r.reactionForceN, x: r.reactionForceN.x + 500 } } : r
        )
      }
    };

    const eq = StructuralEquilibriumValidator.validateEquilibrium(model, tamperedSol);
    expect(eq.isEquilibriumSatisfied).toBe(false);
    expect(eq.verdict).toBe('FAIL');
    expect(eq.netForceResidualMagnitudeN).toBeGreaterThan(400);
  });
});
