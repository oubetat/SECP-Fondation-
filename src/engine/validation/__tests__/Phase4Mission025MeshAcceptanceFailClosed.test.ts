/**
 * SECP-PHASE4-CFD — MISSION M025
 * Mesh Acceptance Fail-Closed & Numerical Failure Root-Cause Isolation Suite
 *
 * Verifies:
 *  - M25-01: m72 O-grid report acceptance (accepted === true) vs legacy aspectRatio > 500 flag.
 *  - M25-02: Rejected ogridReport (accepted === false) fails closed at zero iterations with
 *            explicit status MESH_QUALITY_OR_ACCEPTANCE_INVALID and preserved rejection reasons.
 *  - M25-03: Non-positive / NaN cell volume pre-initialization guard remains intact.
 *  - M25-04: Classifier precedence separates MESH_QUALITY_OR_ACCEPTANCE_INVALID from
 *            NUMERICAL_DIVERGENCE and records LEGACY_HAS_DEGENERATE_CELLS diagnostics.
 *  - M25-05: Warm-start validation rejects meshHash mismatch, array length mismatch, and NaN,
 *            while allowing valid matching warm-start arrays.
 *  - M25-06: Same-revision cold-start determinism produces bit-identical hashes & histories.
 *  - M25-07: Accepted mesh preserves normal iteration execution and frozen invariants.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DMeshGenerator } from '../../cfd3d/Fvm3DMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';

describe('SECP-PHASE4-CFD Mission M025 — Mesh Acceptance Fail-Closed & Root-Cause Isolation', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  function makeSmallOGrid(aoaDeg: number = 0.0) {
    return AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 8.0,
      numSurfacePoints: 16,
      numNormalLayers: 8,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.01,
      growthRate: 1.3,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: aoaDeg,
      strict: false
    });
  }

  function makeAcceptedOGrid(aoaDeg: number = 0.0) {
    return AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 10.0,
      numSurfacePoints: 40,
      numNormalLayers: 36,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.0009,
      growthRate: 1.28,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: aoaDeg,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5,
      localizedWallSpacing: {
        stagnationMultiplier: 2.8,
        stagnationCenterXc: 0.0,
        stagnationCenterYc: 0.0,
        radiusChordFraction: 0.012,
        trailingEdgeMultiplier: 1.0
      },
      strict: false
    });
  }

  it('M25-01: documents exact m72 ogridReport.accepted === true vs legacy maxAspectRatio > 500 degeneracy flag', () => {
    const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 15.0,
      numSurfacePoints: 72,
      numNormalLayers: 44,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.0007,
      growthRate: 1.2,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: 10.0,
      leadingEdgeClusterStrength: 2.0,
      strict: false
    });

    expect(report.accepted).toBe(true);
    expect(report.rejectionReasons).toEqual([]);
    expect(report.quality.maxNonOrthogonalityDeg).toBeLessThan(70);
    expect(report.quality.maxSkewness).toBeLessThan(4);
    expect(report.growthRateEffective).toBeLessThan(1.3);
    expect(report.quality.maxCellClosureError).toBeLessThan(1e-9);
    expect(report.quality.invertedCells).toBe(0);
    expect(report.quality.nonFiniteMetrics).toBe(0);

    expect(mesh.quality.hasPositiveVolumes).toBe(true);
    expect(mesh.quality.hasNonzeroAreas).toBe(true);
    expect(mesh.quality.isClosedTopology).toBe(true);
    expect(mesh.quality.isNeighborConsistent).toBe(true);
    expect(mesh.quality.maxAspectRatio).toBeGreaterThan(500);
    expect(mesh.quality.hasDegenerateCells).toBe(true);
    expect(mesh.quality.meshQualityStatus).toBe('DEGENERATE');
  });

  it('M25-02: rejects ogridReport.accepted === false before iteration 1 with MESH_QUALITY_OR_ACCEPTANCE_INVALID', () => {
    const { mesh } = makeSmallOGrid(0.0);
    const rejectedMesh = Fvm3DMeshGenerator.cloneMesh(mesh);
    rejectedMesh.ogridReport = {
      ...mesh.ogridReport!,
      accepted: false,
      rejectionReasons: ['max non-orthogonality 82.0 deg > 70']
    };

    const rho = 1.225;
    const mu = (rho * 1.0 * 1.0) / 1e4;
    const binding = DomainBindingTestUtility.createSealedCfdBinding(rejectedMesh, {
      densityKgM3: rho,
      viscosityPaS: mu
    });

    const sol = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 10,
      continuityTol: 1e-4,
      momentumTol: 1e-2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      upwindScheme: 'FIRST_ORDER_UPWIND',
      strictSteadyConvergence: true
    });

    expect(sol.totalIterations).toBe(0);
    expect(sol.iterationHistory).toEqual([]);
    expect(sol.converged).toBe(false);
    expect(sol.numericalStatus).toBe('INVALID');
    expect(sol.terminalState).toBe('INVALID_NUMERICAL_STATE');
    expect(sol.productionCapable).toBe(false);
    expect(sol.physicalQualification).toBe('NOT_PROVEN');
    expect(sol.convergenceAudit?.steadyConvergenceStatus).toBe('MESH_QUALITY_OR_ACCEPTANCE_INVALID');
    expect(sol.convergenceAudit?.steadyConvergenceAudit?.failureReasons).toContain('OGRID_REPORT_REJECTED');
    expect(sol.convergenceAudit?.steadyConvergenceAudit?.failureReasons).toContain('max non-orthogonality 82.0 deg > 70');
  });

  it('M25-03: preserves non-positive and NaN cell volume pre-initialization guards', () => {
    const { mesh } = makeSmallOGrid(0.0);
    const badMesh = Fvm3DMeshGenerator.cloneMesh(mesh);
    badMesh.cells[0].volume = 0;
    const bindingZero = DomainBindingTestUtility.createSealedCfdBinding(badMesh, {
      densityKgM3: 1.225,
      viscosityPaS: 1.789e-5
    });
    expect(() =>
      Fvm3DNavierStokesSolver.solve(bindingZero, {
        maxIterations: 2,
        useTurbulenceModel: false,
        turbulenceScheme: 'LAMINAR'
      })
    ).toThrow(/NUMERICAL_FAILURE/);

    const nanMesh = Fvm3DMeshGenerator.cloneMesh(mesh);
    nanMesh.cells[0].volume = Number.NaN;
    const bindingNan = DomainBindingTestUtility.createSealedCfdBinding(nanMesh, {
      densityKgM3: 1.225,
      viscosityPaS: 1.789e-5
    });
    expect(() =>
      Fvm3DNavierStokesSolver.solve(bindingNan, {
        maxIterations: 2,
        useTurbulenceModel: false,
        turbulenceScheme: 'LAMINAR'
      })
    ).toThrow(/NUMERICAL_FAILURE/);
  });

  it('M25-04: classifies legacy hasDegenerateCells mesh as MESH_QUALITY_OR_ACCEPTANCE_INVALID (not NUMERICAL_DIVERGENCE)', () => {
    const { mesh, report } = makeAcceptedOGrid(0.0);
    expect(report.accepted).toBe(true);
    const degMesh = Fvm3DMeshGenerator.cloneMesh(mesh);
    degMesh.quality = {
      ...degMesh.quality,
      maxAspectRatio: 897.01,
      hasDegenerateCells: true,
      meshQualityStatus: 'DEGENERATE',
      passed: false
    };
    const binding = DomainBindingTestUtility.createSealedCfdBinding(degMesh, {
      densityKgM3: 1.225,
      viscosityPaS: (1.225 * 1.0) / 1e4
    });

    const sol = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 2,
      continuityTol: 1e-4,
      momentumTol: 1e-2,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR',
      upwindScheme: 'FIRST_ORDER_UPWIND',
      strictSteadyConvergence: true
    });

    expect(sol.converged).toBe(false);
    expect(sol.numericalStatus).toBe('INVALID');
    expect(sol.convergenceAudit?.steadyConvergenceStatus).toBe('MESH_QUALITY_OR_ACCEPTANCE_INVALID');
    const reasons = sol.convergenceAudit?.steadyConvergenceAudit?.failureReasons ?? [];
    expect(reasons).toContain('MESH_QUALITY_OR_ACCEPTANCE_INVALID');
    expect(reasons.some(r => r.startsWith('LEGACY_HAS_DEGENERATE_CELLS:maxAspectRatio=897.01'))).toBe(true);
  });

  it('M25-05: rejects incompatible warm-start meshHash, length mismatch, and NaN while accepting valid fields', () => {
    const { mesh, report } = makeAcceptedOGrid(0.0);
    expect(report.accepted).toBe(true);
    const n = mesh.cells.length;
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: 1.225,
      viscosityPaS: (1.225 * 1.0) / 1e4
    });
    const baseCfg = {
      maxIterations: 2,
      continuityTol: 1e-4,
      momentumTol: 1e-2,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR' as const,
      upwindScheme: 'FIRST_ORDER_UPWIND' as const
    };

    expect(() =>
      Fvm3DNavierStokesSolver.solve(binding, baseCfg, undefined, 0.2, 1.0, {
        meshHash: 'wrong-mesh-hash-000',
        u: new Array<number>(n).fill(1.0)
      })
    ).toThrow(/CFD_WARM_START_MESH_MISMATCH/);

    expect(() =>
      Fvm3DNavierStokesSolver.solve(binding, baseCfg, undefined, 0.2, 1.0, {
        u: new Array<number>(n - 1).fill(1.0)
      })
    ).toThrow(/CFD_WARM_START_INCOMPATIBLE/);

    const nanU = new Array<number>(n).fill(1.0);
    nanU[0] = Number.NaN;
    expect(() =>
      Fvm3DNavierStokesSolver.solve(binding, baseCfg, undefined, 0.2, 1.0, {
        u: nanU
      })
    ).toThrow(/CFD_WARM_START_INCOMPATIBLE/);

    const validMeshHash = (mesh.provenance ?? mesh.meshProvenance)!.meshHash;
    const validSol = Fvm3DNavierStokesSolver.solve(binding, baseCfg, undefined, 0.2, 1.0, {
      meshHash: validMeshHash,
      u: new Array<number>(n).fill(1.0),
      v: new Array<number>(n).fill(0.0),
      w: new Array<number>(n).fill(0.0),
      p: new Array<number>(n).fill(0.0)
    });
    expect(validSol.totalIterations).toBe(2);
    expect(validSol.numericalStatus).not.toBe('INVALID');
  });

  it('M25-06: produces bit-identical cold-start output across repeated runs on identical revision', () => {
    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 10.0,
      numSurfacePoints: 40,
      numNormalLayers: 36,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.0009,
      growthRate: 1.28,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: 0.0,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5,
      localizedWallSpacing: {
        stagnationMultiplier: 2.8,
        stagnationCenterXc: 0.0,
        stagnationCenterYc: 0.0,
        radiusChordFraction: 0.012,
        trailingEdgeMultiplier: 1.0
      },
      strict: false
    });
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: 1.225,
      viscosityPaS: (1.225 * 1.0) / 6e6
    });
    const cfg = {
      maxIterations: 15,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      underRelaxationTurbulentViscosity: 0.05,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA' as const,
      wallTreatment: 'AUTOMATIC_ALL_YPLUS' as const,
      upwindScheme: 'LINEAR_UPWIND' as const,
      useMajumdarRhieChow: true,
      strictPositivityFailClosed: true,
      strictSteadyConvergence: true,
      sstWallProductionConsistency: true,
      consistentMomentumWallGradients: true,
      turbulenceOuterTol: 2e-4
    };

    const s1 = Fvm3DNavierStokesSolver.solve(binding, cfg, undefined, 0.2, 1.0);
    const s2 = Fvm3DNavierStokesSolver.solve(binding, cfg, undefined, 0.2, 1.0);

    expect(s1.totalIterations).toBe(15);
    expect(s2.totalIterations).toBe(s1.totalIterations);
    expect(s2.monitors.dragCoefficientCd).toBe(s1.monitors.dragCoefficientCd);
    expect(s2.monitors.liftCoefficientCl).toBe(s1.monitors.liftCoefficientCl);
    expect(s2.solutionStateHash).toBe(s1.solutionStateHash);
    expect(s2.forceStateHash).toBe(s1.forceStateHash);
    expect(s2.iterationHistory.map(h => h.momentumLinf)).toEqual(s1.iterationHistory.map(h => h.momentumLinf));
    expect(s2.iterationHistory.map(h => h.kResidual)).toEqual(s1.iterationHistory.map(h => h.kResidual));
    expect(s2.iterationHistory.map(h => h.omegaResidual)).toEqual(s1.iterationHistory.map(h => h.omegaResidual));
  }, 120000);

  it('M25-07: preserves normal iteration execution and frozen invariants on accepted mesh', () => {
    const { mesh, report } = makeAcceptedOGrid(0.0);
    expect(report.accepted).toBe(true);
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: 1.225,
      viscosityPaS: (1.225 * 1.0) / 1e4
    });
    const sol = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 3,
      continuityTol: 1e-4,
      momentumTol: 1e-2,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR',
      upwindScheme: 'FIRST_ORDER_UPWIND'
    });
    expect(sol.totalIterations).toBe(3);
    expect(sol.numericalStatus).not.toBe('INVALID');
    expect(sol.productionCapable).toBe(false);
    expect(sol.physicalQualification).toBe('NOT_PROVEN');
  });
});
