/**
 * SECP-PHASE4-CFD — MISSION 024
 * Strict Production Closure & Root-Cause Remediation Verification Suite
 *
 * Strictly verifies (fail-closed, zero false pass):
 *  - M24-01: Opt-in turbulenceOuterTol validation (CFD_INVALID_TURBULENCE_TOL) and
 *            additive steadyConvergenceAudit / wallFaceCompatibilityLedger contracts.
 *  - M24-02: evaluateWallFaceCompatibilityLedger classifies regimes accurately,
 *            reports incompatibleFaceIds, and orders worstFaces descending by y+.
 *  - M24-03: sstWallProductionConsistency opt-in blends near-wall log-layer k production
 *            (bounded by 10*betaStar*rho*k*omegaP) while preserving default assembly.
 *  - M24-04: consistentMomentumWallGradients opt-in applies physical wall-face velocity
 *            in getCellMomentumBudget rather than NEUMANN_ZERO when wall cells carry shear.
 *  - M24-05: AoA=10° Re=6e6 36x32 h1=0.002 under strictSteadyConvergence fails closed as
 *            WALL_TREATMENT_INCOMPATIBLE with incompatible LE wall faces identified.
 *  - M24-06: AoA=10° Re=6e6 40x34 h1=0.0008 (y+ <= 300, compatible mesh, 0 incompat)
 *            with strictSteadyConvergence + remediations still fails closed honestly
 *            (TURBULENCE_INSTABILITY, elevated pressure drag vs Ladson 0.0119).
 *  - M24-07: Frozen qualification invariants and INPUT_MISSING experimental tap provenance.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { evaluateWallFaceCompatibilityLedger } from '../../cfd3d/solvers/rans/UnifiedWallShear';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { LADSON_1988_NACA0012 } from '../../benchmark/cfd/AuthoritativeReferenceData';
import type { CFDMesh3D } from '../../cfd3d/mesh/CFDMeshTypes';
import type { RansFieldState } from '../../cfd3d/solvers/rans/RansSolverTypes';

describe('SECP-PHASE4-CFD Mission 024 — Strict Production Closure & Root-Cause Remediation', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('M24-01: enforces fail-closed turbulenceOuterTol validation and emits additive steadyConvergenceAudit', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const mu = (rho * uInf * 1.0) / 1e4;
    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 8.0,
      numSurfacePoints: 16,
      numNormalLayers: 8,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.01,
      growthRate: 1.3,
      freestreamSpeedMS: uInf,
      angleOfAttackDeg: 0.0,
      strict: false
    });
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: rho,
      viscosityPaS: mu
    });

    const baseCfg = {
      maxIterations: 2,
      continuityTol: 1e-4,
      momentumTol: 1e-2,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR' as const,
      upwindScheme: 'FIRST_ORDER_UPWIND' as const
    };

    for (const badTol of [0, -1e-3, 0.11, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        Fvm3DNavierStokesSolver.solve(binding, {
          ...baseCfg,
          strictSteadyConvergence: true,
          turbulenceOuterTol: badTol
        })
      ).toThrow(/CFD_INVALID_TURBULENCE_TOL/);
    }

    const sol = Fvm3DNavierStokesSolver.solve(binding, {
      ...baseCfg,
      strictSteadyConvergence: true,
      turbulenceOuterTol: 1e-3
    });

    const ca = sol.convergenceAudit;
    expect(ca?.steadyConvergenceStatus).toBeDefined();
    expect(ca?.steadyConvergenceAudit).toBeDefined();
    expect(ca?.steadyConvergenceAudit?.strictModeEnabled).toBe(true);
    expect(ca?.steadyConvergenceAudit?.turbOuterTol).toBe(1e-3);
    expect(ca?.wallFaceCompatibilityLedger).toBeDefined();
    expect(ca?.wallFaceCompatibilityLedger?.totalWallFaces).toBeGreaterThan(0);
    expect(ca?.wallFaceCompatibilityLedger?.wallTreatment).toBe('LAMINAR');
    expect(ca?.wallFaceCompatibilityLedger?.incompatibleWallFaces).toBe(0);
  });

  it('M24-02: evaluateWallFaceCompatibilityLedger classifies regimes and reports incompatibleFaceIds sorted by y+', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const reynolds = 6e6;
    const mu = (rho * uInf * 1.0) / reynolds;

    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 10.0,
      numSurfacePoints: 36,
      numNormalLayers: 16,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.002,
      growthRate: 1.28,
      freestreamSpeedMS: uInf,
      angleOfAttackDeg: 10.0,
      leadingEdgeClusterStrength: 1.5,
      strict: false
    });

    const n = mesh.cells.length;
    const u = new Array<number>(n).fill(uInf * Math.cos((10 * Math.PI) / 180));
    const v = new Array<number>(n).fill(uInf * Math.sin((10 * Math.PI) / 180));
    const w = new Array<number>(n).fill(0);

    const ledger = evaluateWallFaceCompatibilityLedger(mesh, u, v, w, rho, mu, 'AUTOMATIC_ALL_YPLUS', 10);
    expect(ledger.totalWallFaces).toBeGreaterThan(30);
    expect(ledger.compatibleWallFaces + ledger.incompatibleWallFaces).toBe(ledger.totalWallFaces);
    expect(
      ledger.regimeCounts.viscousSublayer +
        ledger.regimeCounts.transitionalBuffer +
        ledger.regimeCounts.logLawLayer +
        ledger.regimeCounts.excessiveYPlus
    ).toBe(ledger.totalWallFaces);
    expect(ledger.incompatibleWallFaces).toBeGreaterThan(0);
    expect(ledger.compatible).toBe(false);
    expect(ledger.incompatibleFaceIds.length).toBe(ledger.incompatibleWallFaces);
    expect(ledger.worstFaces.length).toBeLessThanOrEqual(10);
    for (let i = 1; i < ledger.worstFaces.length; i++) {
      expect(ledger.worstFaces[i - 1].yPlus).toBeGreaterThanOrEqual(ledger.worstFaces[i].yPlus);
    }
    expect(ledger.yPlusStats.max).toBeGreaterThan(300);
    expect(ledger.yPlusStats.max).toBeCloseTo(ledger.worstFaces[0].yPlus, 10);
  });

  it('M24-03: sstWallProductionConsistency opt-in modifies near-wall log-layer k RHS while preserving default', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const reynolds = 6e6;
    const mu = (rho * uInf * 1.0) / reynolds;

    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 8.0,
      numSurfacePoints: 24,
      numNormalLayers: 10,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.001,
      growthRate: 1.3,
      freestreamSpeedMS: uInf,
      angleOfAttackDeg: 0.0,
      strict: false
    });

    const n = mesh.cells.length;
    const meanFlow: RansFieldState = {
      stateId: 'm24-03-test-state',
      meanVelocity: Array.from({ length: n }, () => [uInf, 0, 0] as [number, number, number]),
      meanPressure: new Array<number>(n).fill(0),
      turbulenceVariables: { k: new Array<number>(n).fill(1e-4), omega: new Array<number>(n).fill(10.0) },
      turbulentViscosity: new Array<number>(n).fill((rho * 1e-4) / 10.0),
      hash: 'm24-03',
      timestamp: '2026-12-28T00:00:00.000Z'
    };
    const material = { density: rho, viscosity: mu, isConstant: true };
    const sst = new SstKomegaModel();
    const state = sst.initialize(mesh as unknown as CFDMesh3D, meanFlow, material, {
      initialK: 1e-4,
      initialOmega: 10.0
    });

    const baseDet = sst.assembleTransportEquationsDetailed(
      mesh,
      state,
      meanFlow,
      material,
      'AUTOMATIC_ALL_YPLUS',
      { convectionScheme: 'FIRST_ORDER_UPWIND' }
    );
    const defaultFalseDet = sst.assembleTransportEquationsDetailed(
      mesh,
      state,
      meanFlow,
      material,
      'AUTOMATIC_ALL_YPLUS',
      { convectionScheme: 'FIRST_ORDER_UPWIND', wallProductionConsistency: false }
    );
    const remDet = sst.assembleTransportEquationsDetailed(
      mesh,
      state,
      meanFlow,
      material,
      'AUTOMATIC_ALL_YPLUS',
      { convectionScheme: 'FIRST_ORDER_UPWIND', wallProductionConsistency: true }
    );

    const wallFace = mesh.faces.find(
      f => f.neighborCellId === -1 && (f.boundaryType === 'WALL' || f.boundaryType === 'WALL_NO_SLIP')
    )!;
    const wallCellId = wallFace.ownerCellId;

    expect(defaultFalseDet.systems[0].rhs.get(wallCellId)).toBe(baseDet.systems[0].rhs.get(wallCellId));
    expect(remDet.systems[0].rhs.get(wallCellId)).toBeGreaterThan(baseDet.systems[0].rhs.get(wallCellId));
  });

  it('M24-04: consistentMomentumWallGradients opt-in updates near-wall momentum gradient budget vs NEUMANN_ZERO default', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const reynolds = 6e6;
    const mu = (rho * uInf * 1.0) / reynolds;

    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 8.0,
      numSurfacePoints: 24,
      numNormalLayers: 10,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.001,
      growthRate: 1.3,
      freestreamSpeedMS: uInf,
      angleOfAttackDeg: 5.0,
      strict: false
    });

    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: rho,
      viscosityPaS: mu
    });

    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 3,
        continuityTol: 1e-4,
        momentumTol: 1e-2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND',
        useMajumdarRhieChow: true
      },
      undefined,
      0.2,
      uInf
    );

    const wallFace = mesh.faces.find(
      f =>
        f.neighborCellId === -1 &&
        (f.boundaryType === 'WALL' || f.boundaryType === 'WALL_NO_SLIP') &&
        f.centroid.x > 0.2 &&
        f.centroid.x < 0.8 &&
        f.centroid.y > 0
    )!;
    const wallCellId = wallFace.ownerCellId;

    const bDefault = Fvm3DNavierStokesSolver.getCellMomentumBudget(
      mesh,
      { densityKgM3: rho, viscosityPaS: mu },
      sol,
      wallCellId,
      uInf,
      0.5,
      {
        upwindScheme: 'LINEAR_UPWIND',
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        useTurbulenceModel: true
      }
    );
    const bRem = Fvm3DNavierStokesSolver.getCellMomentumBudget(
      mesh,
      { densityKgM3: rho, viscosityPaS: mu },
      sol,
      wallCellId,
      uInf,
      0.5,
      {
        upwindScheme: 'LINEAR_UPWIND',
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        useTurbulenceModel: true,
        consistentMomentumWallGradients: true
      }
    );

    const diff =
      Math.abs(bRem.terms_u.deferred_convection - bDefault.terms_u.deferred_convection) +
      Math.abs(bRem.terms_u.non_orthogonal_cross_diffusion - bDefault.terms_u.non_orthogonal_cross_diffusion) +
      Math.abs(bRem.terms_v.deferred_convection - bDefault.terms_v.deferred_convection) +
      Math.abs(bRem.terms_v.non_orthogonal_cross_diffusion - bDefault.terms_v.non_orthogonal_cross_diffusion);

    expect(Number.isFinite(diff)).toBe(true);
    expect(diff).toBeGreaterThan(0);
  });

  it('M24-05: rejects AoA=10° 36x32 h1=0.002 under strictSteadyConvergence as WALL_TREATMENT_INCOMPATIBLE', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const chord = 1.0;
    const span = 0.2;
    const mu = (rho * uInf * chord) / 6e6;

    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord,
      span,
      farFieldRadius: 10.0,
      numSurfacePoints: 36,
      numNormalLayers: 32,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.002,
      growthRate: 1.28,
      freestreamSpeedMS: uInf,
      angleOfAttackDeg: 10.0,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5,
      strict: false
    });
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: rho,
      viscosityPaS: mu
    });

    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 40,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        underRelaxationTurbulentViscosity: 0.05,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'FIRST_ORDER_UPWIND',
        useMajumdarRhieChow: true,
        strictPositivityFailClosed: true,
        strictSteadyConvergence: true,
        sstWallProductionConsistency: true,
        consistentMomentumWallGradients: true
      },
      undefined,
      chord * span,
      uInf
    );

    expect(sol.converged).toBe(false);
    expect(sol.convergenceAudit?.steadyConvergenceStatus).toBe('WALL_TREATMENT_INCOMPATIBLE');
    expect(sol.convergenceAudit?.wallFaceCompatibilityLedger?.compatible).toBe(false);
    expect(sol.convergenceAudit?.wallFaceCompatibilityLedger?.incompatibleWallFaces).toBeGreaterThan(0);
    expect(sol.convergenceAudit?.steadyConvergenceAudit?.checks.wallTreatmentCompatible).toBe(false);
    expect(sol.convergenceAudit?.steadyConvergenceAudit?.failureReasons.some(r => r.startsWith('WALL_TREATMENT_INCOMPATIBLE:'))).toBe(true);
    expect(sol.productionCapable).toBe(false);
    expect(sol.physicalQualification).toBe('NOT_PROVEN');
  }, 120000);

  it('M24-06: fails closed on compatible y+ <= 300 AoA=10° 40x34 mesh due to unresolved SST oscillation & separation drag', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const chord = 1.0;
    const span = 0.2;
    const mu = (rho * uInf * chord) / 6e6;

    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord,
      span,
      farFieldRadius: 10.0,
      numSurfacePoints: 40,
      numNormalLayers: 34,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.0008,
      growthRate: 1.25,
      freestreamSpeedMS: uInf,
      angleOfAttackDeg: 10.0,
      leadingEdgeClusterStrength: 2.0,
      strict: false
    });
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: rho,
      viscosityPaS: mu
    });

    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 150,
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
        pseudoTransient: { enabled: true, mode: 'LOCAL_CFL', cfl: 1.0 },
        strictSteadyConvergence: true,
        sstWallProductionConsistency: true,
        consistentMomentumWallGradients: true
      },
      undefined,
      chord * span,
      uInf
    );

    const ledger = sol.convergenceAudit?.wallFaceCompatibilityLedger;
    const sc = sol.convergenceAudit?.steadyConvergenceAudit;
    expect(ledger?.compatible).toBe(true);
    expect(ledger?.incompatibleWallFaces).toBe(0);
    expect(ledger?.yPlusStats.max).toBeLessThanOrEqual(300);
    expect(sol.converged).toBe(false);
    expect(sol.convergenceAudit?.steadyConvergenceStatus).toBe('TURBULENCE_INSTABILITY');
    expect(sc?.metrics.nutClippedCellsCount).toBe(0);
    expect(sc?.checks.turbulenceResidualsPassed).toBe(false);
    expect(sc?.checks.nutFieldUpdatePassed).toBe(false);
    expect(sol.monitors.dragCoefficientCd).toBeGreaterThan(LADSON_1988_NACA0012.referenceCd * 3.0);
    expect(sol.productionCapable).toBe(false);
    expect(sol.physicalQualification).toBe('NOT_PROVEN');
  }, 240000);

  it('M24-07: preserves frozen qualification invariants and INPUT_MISSING experimental tap provenance', () => {
    expect(LADSON_1988_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
    expect(LADSON_1988_NACA0012.pointwisePolarFileStatus).toBe('INPUT_MISSING');
    expect(LADSON_1988_NACA0012.referenceCd).toBe(0.0119);
    expect(LADSON_1988_NACA0012.clRange).toEqual([1.06, 1.09]);
    expect(LADSON_1988_NACA0012.cdRange).toEqual([0.0117, 0.0121]);
  });
});
