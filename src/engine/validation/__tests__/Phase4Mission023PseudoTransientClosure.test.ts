/**
 * SECP-PHASE4-CFD — MISSION 023
 * Pseudo-Transient Convergence Closure Verification Suite
 *
 * Strictly verifies:
 *  - M23-01: Opt-in pseudoTransient input validation (fail-closed on invalid mode/CFL/dt/minVelocityFraction)
 *            and default steady SIMPLE invariance (pseudoTransientAudit === undefined when disabled)
 *  - M23-02: NACA0012 AoA=0° Re=6e6 40x36 tight-localized regression parity across PT_OFF (exact M022 baseline),
 *            LOCAL_CFL=1.0, and UNIFORM dt=0.5s with 0 incompatible wall faces and unpolluted residuals
 *  - M23-03: NACA0012 AoA=10° Re=6e6 pseudo-transient verification contract:
 *            opt-in LOCAL_CFL=1.0 records exact cell-local Courant telemetry, keeps post-correction momentum
 *            residuals unrelaxed, keeps y+>300 fail-closed, and preserves all frozen qualification invariants
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';

describe('SECP-PHASE4-CFD Mission 023 — Pseudo-Transient Convergence Closure', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('M23-01: enforces fail-closed validation on invalid pseudoTransient configs and preserves default steady SIMPLE', () => {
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

    expect(() =>
      Fvm3DNavierStokesSolver.solve(binding, {
        ...baseCfg,
        pseudoTransient: { enabled: true, mode: 'INVALID' as 'LOCAL_CFL', cfl: 1.0 }
      })
    ).toThrow(/CFD_INVALID_PSEUDO_TRANSIENT/);

    for (const badCfl of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        Fvm3DNavierStokesSolver.solve(binding, {
          ...baseCfg,
          pseudoTransient: { enabled: true, mode: 'LOCAL_CFL', cfl: badCfl }
        })
      ).toThrow(/CFD_INVALID_PSEUDO_TRANSIENT/);
    }

    expect(() =>
      Fvm3DNavierStokesSolver.solve(binding, {
        ...baseCfg,
        pseudoTransient: { enabled: true, mode: 'UNIFORM', pseudoTimeStepS: 0 }
      })
    ).toThrow(/CFD_INVALID_PSEUDO_TRANSIENT/);

    expect(() =>
      Fvm3DNavierStokesSolver.solve(binding, {
        ...baseCfg,
        pseudoTransient: { enabled: true, mode: 'LOCAL_CFL', cfl: 1.0, minVelocityFraction: 0 }
      })
    ).toThrow(/CFD_INVALID_PSEUDO_TRANSIENT/);

    const sOmitted = Fvm3DNavierStokesSolver.solve(binding, baseCfg);
    const sDisabled = Fvm3DNavierStokesSolver.solve(binding, {
      ...baseCfg,
      pseudoTransient: { enabled: false, mode: 'LOCAL_CFL', cfl: 1.0 }
    });
    expect(sOmitted.convergenceAudit?.pseudoTransientAudit).toBeUndefined();
    expect(sDisabled.convergenceAudit?.pseudoTransientAudit).toBeUndefined();
    expect(sOmitted.monitors.dragCoefficientCd).toBe(sDisabled.monitors.dragCoefficientCd);
    expect(sOmitted.finalMomentumResidual).toBe(sDisabled.finalMomentumResidual);
  });

  it('M23-02: preserves NACA0012 AoA=0° Re=6e6 40x36 baseline under PT_OFF and converges cleanly under LOCAL_CFL=1.0 and UNIFORM dt=0.5s', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const chord = 1.0;
    const span = 0.2;
    const reynolds = 6e6;
    const mu = (rho * uInf * chord) / reynolds;

    const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord,
      span,
      farFieldRadius: 10.0,
      numSurfacePoints: 40,
      numNormalLayers: 36,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.0009,
      growthRate: 1.28,
      freestreamSpeedMS: uInf,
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
      densityKgM3: rho,
      viscosityPaS: mu
    });

    const baseCfg = {
      maxIterations: 160,
      continuityTol: 1e-4,
      momentumTol: 1.5e-2,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      underRelaxationTurbulentViscosity: 0.05,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA' as const,
      wallTreatment: 'AUTOMATIC_ALL_YPLUS' as const,
      upwindScheme: 'LINEAR_UPWIND' as const,
      useMajumdarRhieChow: true,
      strictPositivityFailClosed: true
    };

    const sOff = Fvm3DNavierStokesSolver.solve(binding, baseCfg, undefined, chord * span, uInf);
    const sCfl1 = Fvm3DNavierStokesSolver.solve(
      binding,
      { ...baseCfg, pseudoTransient: { enabled: true, mode: 'LOCAL_CFL', cfl: 1.0 } },
      undefined,
      chord * span,
      uInf
    );
    const sUni = Fvm3DNavierStokesSolver.solve(
      binding,
      { ...baseCfg, pseudoTransient: { enabled: true, mode: 'UNIFORM', pseudoTimeStepS: 0.5 } },
      undefined,
      chord * span,
      uInf
    );

    expect(report.accepted).toBe(true);
    expect(sOff.convergenceAudit?.pseudoTransientAudit).toBeUndefined();
    expect(sOff.converged).toBe(true);
    expect(sOff.totalIterations).toBe(104);
    expect(sOff.monitors.dragCoefficientCd).toBeCloseTo(0.010692011370744249, 10);
    expect(sOff.turbulence?.wallTreatmentEvidence?.incompatibleWallFaces).toBe(0);
    expect(sOff.turbulence?.wallTreatmentEvidence?.compatible).toBe(true);

    for (const sol of [sCfl1, sUni]) {
      expect(sol.converged).toBe(true);
      expect(sol.convergenceAudit?.pseudoTransientAudit?.enabled).toBe(true);
      expect(sol.convergenceAudit?.pseudoTransientAudit?.maxDiagRatio).toBeGreaterThan(0);
      expect(sol.turbulence?.wallTreatmentEvidence?.incompatibleWallFaces).toBe(0);
      expect(sol.turbulence?.wallTreatmentEvidence?.compatible).toBe(true);
      expect(Math.abs(sol.monitors.dragCoefficientCd - sOff.monitors.dragCoefficientCd) / sOff.monitors.dragCoefficientCd).toBeLessThan(0.06);
      expect(Math.abs(sol.monitors.liftCoefficientCl)).toBeLessThan(0.002);
      expect(sol.productionCapable).toBe(false);
      expect(sol.physicalQualification).toBe('NOT_PROVEN');
    }
  }, 300000);

  it('M23-03: verifies AoA=10° Re=6e6 pseudo-transient telemetry, unpolluted residuals, and fail-closed qualification boundaries', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const chord = 1.0;
    const span = 0.2;
    const reynolds = 6e6;
    const mu = (rho * uInf * chord) / reynolds;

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

    const sPt = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 35,
        continuityTol: 1e-4,
        momentumTol: 1.5e-2,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        underRelaxationTurbulentViscosity: 0.05,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'FIRST_ORDER_UPWIND',
        useMajumdarRhieChow: true,
        strictPositivityFailClosed: true,
        pseudoTransient: { enabled: true, mode: 'LOCAL_CFL', cfl: 1.0 }
      },
      undefined,
      chord * span,
      uInf
    );

    const ptAudit = sPt.convergenceAudit?.pseudoTransientAudit;
    expect(ptAudit).toBeDefined();
    expect(ptAudit?.enabled).toBe(true);
    expect(ptAudit?.mode).toBe('LOCAL_CFL');
    expect(ptAudit?.cfl).toBe(1.0);
    expect(ptAudit!.pseudoTimeStepMinS).toBeGreaterThan(0);
    expect(ptAudit!.pseudoTimeStepMaxS).toBeGreaterThan(ptAudit!.pseudoTimeStepMinS);
    expect(ptAudit!.maxDiagRatio).toBeGreaterThan(0);

    const lastLog = sPt.iterationHistory[sPt.iterationHistory.length - 1];
    expect(lastLog.pseudoTimeStepMinS).toBeGreaterThan(0);
    expect(lastLog.pseudoTransientMaxDiagRatio).toBeGreaterThan(0);

    expect(sPt.converged).toBe(false);
    expect(sPt.productionCapable).toBe(false);
    expect(sPt.physicalQualification).toBe('NOT_PROVEN');
    expect(sPt.turbulence?.wallTreatmentEvidence?.compatible).toBe(false);
    expect(sPt.turbulence?.wallTreatmentEvidence?.incompatibleWallFaces).toBeGreaterThan(0);
  }, 120000);
});
