/**
 * SECP-PHASE4-CFD — MISSION M026
 * Production Closure & Engineering Qualification Remediation Suite
 *
 * Verifies:
 *  - M26-01: Root-cause verification of M24-01 / M24-04 rejected meshes vs accepted physical equivalents.
 *  - M26-02: UnifiedMeshAcceptanceContract reconciles m72 quasi-2D BL extrusion anisotropy (14 cells)
 *            while failing closed on tampered metadata, distorted high-AR cells, and rejected O-grids.
 *  - M26-03: MathAudit003 NACA0012 mesh rejection & INPUT_MISSING experimental Cp provenance guard.
 *  - M26-04: m72 AoA=10° solver no longer falsely reports MESH_QUALITY_OR_ACCEPTANCE_INVALID.
 *  - M26-05: 9-stage ProductionQualificationGate fails closed on UNPROVEN/NOT_PROVEN/INPUT_MISSING/stale hashes.
 *  - M26-06: Same-revision cold-start determinism on accepted 40x36 AoA=0° mesh.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DMeshGenerator } from '../../cfd3d/Fvm3DMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { evaluateUnifiedMeshAcceptanceContract } from '../../cfd3d/mesh/UnifiedMeshAcceptanceContract';
import { evaluateProductionQualificationGate } from '../../cfd3d/qualification/ProductionQualificationGate';
import {
  LADSON_1988_NACA0012,
  GREGORY_OREILLY_1970_NACA0012
} from '../../benchmark/cfd/AuthoritativeReferenceData';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';

describe('SECP-PHASE4-CFD Mission M026 — Production Closure & Qualification Gate', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  function makeM72() {
    return AirfoilMeshGenerator.generateOGridWithReport({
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

  it('M26-01: documents M24-01/M24-04 growth-rate rejection and verifies valid accepted equivalents', () => {
    const m2401 = AirfoilMeshGenerator.generateOGridWithReport({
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
      angleOfAttackDeg: 0.0,
      strict: false
    });
    expect(m2401.report.accepted).toBe(false);
    expect(m2401.report.growthRateEffective).toBeGreaterThan(2.0);
    expect(evaluateUnifiedMeshAcceptanceContract(m2401.mesh).accepted).toBe(false);

    const m2404 = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 8.0,
      numSurfacePoints: 24,
      numNormalLayers: 10,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.001,
      growthRate: 1.3,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: 5.0,
      strict: false
    });
    expect(m2404.report.accepted).toBe(false);
    expect(m2404.report.growthRateEffective).toBeGreaterThan(2.0);
    expect(evaluateUnifiedMeshAcceptanceContract(m2404.mesh).accepted).toBe(false);

    // Valid physical equivalent (same chord, span, speed, AoA=0) with sufficient radial layers
    const validEq = makeAcceptedOGrid(0.0);
    expect(validEq.report.accepted).toBe(true);
    expect(evaluateUnifiedMeshAcceptanceContract(validEq.mesh).accepted).toBe(true);
  });

  it('M26-02: UnifiedMeshAcceptanceContract accepts verified m72 BL anisotropy while rejecting distorted/tampered meshes', () => {
    const { mesh, report } = makeM72();
    expect(report.accepted).toBe(true);
    expect(mesh.quality.hasDegenerateCells).toBe(true); // legacy heuristic preserved

    const uc = evaluateUnifiedMeshAcceptanceContract(mesh);
    expect(uc.accepted).toBe(true);
    expect(uc.status).toBe('ACCEPTED_WITH_BOUNDARY_LAYER_ANISOTROPY');
    expect(uc.rejectionReasons).toEqual([]);
    expect(uc.highAspectRatioDiagnostics.count).toBe(14);
    expect(uc.highAspectRatioDiagnostics.wallAdjacentCount).toBe(2);
    expect(uc.highAspectRatioDiagnostics.offWallBoundaryLayerCount).toBe(12);
    expect(uc.highAspectRatioDiagnostics.distortedCount).toBe(0);
    expect(uc.highAspectRatioDiagnostics.allVerifiedQuasi2dBlExtrusion).toBe(true);
    for (const c of uc.highAspectRatioDiagnostics.cells) {
      expect(c.skewness).toBeLessThan(0.06);
      expect(c.nonOrthogonalityDeg).toBeLessThan(1.0);
      expect(c.volume).toBeGreaterThan(0);
      expect(c.classification).toBe('QUASI2D_BL_EXTRUSION_ANISOTROPY');
    }

    // Tampered metadata MUST still fail closed (preserves M25-04 contract)
    const { mesh: cleanMesh } = makeAcceptedOGrid(0.0);
    const tampered = Fvm3DMeshGenerator.cloneMesh(cleanMesh);
    tampered.quality = {
      ...tampered.quality,
      maxAspectRatio: 897.01,
      hasDegenerateCells: true,
      meshQualityStatus: 'DEGENERATE',
      passed: false
    };
    const ucTampered = evaluateUnifiedMeshAcceptanceContract(tampered);
    expect(ucTampered.accepted).toBe(false);
    expect(ucTampered.status).toBe('REJECTED');
    expect(ucTampered.rejectionReasons).toContain('LEGACY_QUALITY_METADATA_MISMATCH');

    // Distorted high-AR cell (high skewness) MUST fail closed
    const distorted = Fvm3DMeshGenerator.cloneMesh(mesh);
    distorted.cells[35].skewness = 0.85;
    const ucDistorted = evaluateUnifiedMeshAcceptanceContract(distorted);
    expect(ucDistorted.accepted).toBe(false);
    expect(ucDistorted.status).toBe('REJECTED');
    expect(ucDistorted.highAspectRatioDiagnostics.distortedCount).toBeGreaterThan(0);

    // Rejected ogridReport MUST fail closed
    const rejected = Fvm3DMeshGenerator.cloneMesh(mesh);
    rejected.ogridReport = { ...mesh.ogridReport!, accepted: false, rejectionReasons: ['forced rejection'] };
    const ucRejected = evaluateUnifiedMeshAcceptanceContract(rejected);
    expect(ucRejected.accepted).toBe(false);
    expect(ucRejected.status).toBe('REJECTED');
    expect(ucRejected.rejectionReasons).toContain('OGRID_REPORT_REJECTED');
  });

  it('M26-03: documents MathAudit003 NACA0012 rejected mesh and INPUT_MISSING experimental Cp provenance', () => {
    const ma = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 10.0,
      numSurfacePoints: 36,
      numNormalLayers: 24,
      numSpanwiseLayers: 1,
      firstCellHeight: 1e-3,
      growthRate: 1.15,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: 10
    });
    expect(ma.report.accepted).toBe(false);
    expect(ma.report.growthRateEffective).toBeGreaterThan(1.3);
    expect(evaluateUnifiedMeshAcceptanceContract(ma.mesh).accepted).toBe(false);

    expect(LADSON_1988_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
    expect(LADSON_1988_NACA0012.pointwisePolarFileStatus).toBe('INPUT_MISSING');
    expect(GREGORY_OREILLY_1970_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
  });

  it('M26-04: m72 AoA=10° executes past mesh acceptance without false MESH_QUALITY_OR_ACCEPTANCE_INVALID', () => {
    const { mesh } = makeM72();
    const mu = (1.225 * 1.0 * 1.0) / 6e6;
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: 1.225,
      viscosityPaS: mu
    });
    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 5,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        underRelaxationTurbulentViscosity: 0.05,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND',
        useMajumdarRhieChow: true,
        strictPositivityFailClosed: true,
        strictSteadyConvergence: true,
        sstWallProductionConsistency: true,
        consistentMomentumWallGradients: true,
        turbulenceOuterTol: 2e-4
      },
      undefined,
      0.2,
      1.0
    );

    expect(sol.totalIterations).toBe(5);
    expect(sol.converged).toBe(false);
    expect(sol.convergenceAudit?.steadyConvergenceStatus).not.toBe('MESH_QUALITY_OR_ACCEPTANCE_INVALID');
    expect(sol.velocity.u.every(Number.isFinite)).toBe(true);
    expect(sol.pressure.every(Number.isFinite)).toBe(true);
    expect(sol.productionCapable).toBe(false);
    expect(sol.physicalQualification).toBe('NOT_PROVEN');
  }, 60000);

  it('M26-05: 9-stage ProductionQualificationGate fails closed on UNPROVEN/NOT_PROVEN/INPUT_MISSING and stale revisions', () => {
    const rev = 'm026-rev-hash-001';
    const partial = evaluateProductionQualificationGate({
      expectedRevisionHash: rev,
      stages: {
        typeScriptBuildValidation: { status: 'PASS', revisionHash: rev },
        unitAndRegressionTests: { status: 'PARTIAL', revisionHash: rev },
        meshValidity: { status: 'PASS', revisionHash: rev },
        numericalConvergence: { status: 'PARTIAL', revisionHash: rev },
        benchmarkValidation: { status: 'INPUT_MISSING', revisionHash: rev },
        gridConvergence: { status: 'UNPROVEN', revisionHash: rev },
        physicalQualification: { status: 'NOT_PROVEN', revisionHash: rev },
        thermalQualification: { status: 'UNPROVEN', revisionHash: rev }
      }
    });
    expect(partial.productionCapable).toBe(false);
    expect(partial.physicalQualification).toBe('NOT_PROVEN');
    expect(partial.thermalQualification).toBe('UNPROVEN');
    expect(partial.finalVerdict).toBe('PRODUCTION_CLOSURE_PARTIAL');
    expect(partial.blockingReasons.some(r => r.includes('UNPROVEN'))).toBe(true);
    expect(partial.blockingReasons.some(r => r.includes('INPUT_MISSING'))).toBe(true);

    // Stale revision hash MUST fail closed even if every stage claims PASS
    const stale = evaluateProductionQualificationGate({
      expectedRevisionHash: rev,
      stages: {
        typeScriptBuildValidation: { status: 'PASS', revisionHash: rev },
        unitAndRegressionTests: { status: 'PASS', revisionHash: rev },
        meshValidity: { status: 'PASS', revisionHash: rev },
        numericalConvergence: { status: 'PASS', revisionHash: 'old-stale-rev' },
        benchmarkValidation: { status: 'PASS', revisionHash: rev },
        gridConvergence: { status: 'PASS', revisionHash: rev },
        physicalQualification: { status: 'PASS', revisionHash: rev },
        thermalQualification: { status: 'PASS', revisionHash: rev }
      }
    });
    expect(stale.productionCapable).toBe(false);
    expect(stale.finalVerdict).toBe('NUMERICAL_VALIDATION_FAIL');
    expect(stale.blockingReasons.some(r => r.includes('REVISION_MISMATCH_OR_STALE:numericalConvergence'))).toBe(true);

    // Only ALL 8 stages PASS on exact revision yields PRODUCTION_QUALIFICATION_PASS
    const allPass = evaluateProductionQualificationGate({
      expectedRevisionHash: rev,
      stages: {
        typeScriptBuildValidation: { status: 'PASS', revisionHash: rev },
        unitAndRegressionTests: { status: 'PASS', revisionHash: rev },
        meshValidity: { status: 'PASS', revisionHash: rev },
        numericalConvergence: { status: 'PASS', revisionHash: rev },
        benchmarkValidation: { status: 'PASS', revisionHash: rev },
        gridConvergence: { status: 'PASS', revisionHash: rev },
        physicalQualification: { status: 'PASS', revisionHash: rev },
        thermalQualification: { status: 'PASS', revisionHash: rev }
      }
    });
    expect(allPass.productionCapable).toBe(true);
    expect(allPass.finalVerdict).toBe('PRODUCTION_QUALIFICATION_PASS');
    expect(allPass.blockingReasons).toEqual([]);
  });

  it('M26-06: proves bit-identical same-revision cold-start determinism on accepted 40x36 AoA=0°', () => {
    const { mesh, report } = makeAcceptedOGrid(0.0);
    expect(report.accepted).toBe(true);
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: 1.225,
      viscosityPaS: (1.225 * 1.0) / 6e6
    });
    const cfg = {
      maxIterations: 10,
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
    const r1 = Fvm3DNavierStokesSolver.solve(binding, cfg, undefined, 0.2, 1.0);
    const r2 = Fvm3DNavierStokesSolver.solve(binding, cfg, undefined, 0.2, 1.0);
    expect(r1.solutionStateHash).toBe(r2.solutionStateHash);
    expect(r1.forceStateHash).toBe(r2.forceStateHash);
    expect(r1.monitors.dragCoefficientCd).toBe(r2.monitors.dragCoefficientCd);
    expect(r1.monitors.liftCoefficientCl).toBe(r2.monitors.liftCoefficientCl);
  }, 60000);
});
