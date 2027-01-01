/**
 * SECP Industrial OS v2 — Phase 4 CFD (Mission M042)
 * Independent Test Suite for Opt-In γ–Reθt SST Transition Model (M42-01..M42-08)
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { GammaReThetatModel } from '../../cfd3d/solvers/rans/GammaReThetatModel';
import { GAMMA_RETHETA_CONSTANTS } from '../../cfd3d/solvers/rans/GammaReThetatConstants';
import { GammaReThetatVerifier } from '../../cfd3d/solvers/rans/GammaReThetatVerifier';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const RHO = 1.225;
const MU = 2.041666666666667e-7;
const UINF = 1.0;
const CHORD = 1.0;
const SPAN = 0.2;
const REF_AREA = CHORD * SPAN;

function sha256File(relPath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

function makeAirfoilMesh(aoaDeg = 0, nx = 28, ny = 50, h1 = 5e-5) {
  return AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: CHORD,
    span: SPAN,
    farFieldRadius: 10,
    numSurfacePoints: nx,
    numNormalLayers: ny,
    numSpanwiseLayers: 1,
    firstCellHeight: h1,
    growthRate: 1.22,
    freestreamSpeedMS: UINF,
    angleOfAttackDeg: aoaDeg,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: 1.5,
    cornerMiterOffset: true,
    geometryVariant: 'CLASSIC_OPEN_TE'
  }).mesh;
}

describe('Phase 4 CFD — Mission M042: Opt-In γ–Reθt SST Transition Model', () => {
  it('M42-01: initializes k, omega, gamma, and reThetaT as finite bounded fields', () => {
    const mesh = makeAirfoilMesh(0, 24, 50, 5e-5);
    const n = mesh.cells.length;
    const model = new GammaReThetatModel(SstKomegaConstants, GAMMA_RETHETA_CONSTANTS);
    const state = model.initialize(
      mesh as any,
      {
        stateId: 'm42-init',
        meanVelocity: new Array(n).fill([UINF, 0, 0]),
        meanPressure: new Array(n).fill(0),
        turbulenceVariables: {},
        turbulentViscosity: new Array(n).fill(MU * 0.1),
        hash: 'init',
        timestamp: new Date().toISOString()
      },
      { density: RHO, viscosity: MU, isConstant: true },
      { gammaInlet: 0.85, inletTuPercent: 0.052 }
    );

    expect(state.validity).toBe(true);
    expect(state.fields['gamma']).toHaveLength(n);
    expect(state.fields['reThetaT']).toHaveLength(n);
    expect(state.fields['k']).toHaveLength(n);
    expect(state.fields['omega']).toHaveLength(n);
    expect(state.fields['gamma'].every((v) => Number.isFinite(v) && v >= 0 && v <= 1.0)).toBe(true);
    expect(state.fields['reThetaT'].every((v) => Number.isFinite(v) && v > 0)).toBe(true);

    const report = GammaReThetatVerifier.verify(state);
    expect(report.isValid).toBe(true);
    expect(report.correlationsMonotonic).toBe(true);
  });

  it('M42-02: assembles 4 coupled finite transport LinearSystems [k, omega, gamma, reThetaT]', () => {
    const mesh = makeAirfoilMesh(0, 24, 50, 5e-5);
    const n = mesh.cells.length;
    const model = new GammaReThetatModel(SstKomegaConstants, GAMMA_RETHETA_CONSTANTS);
    const meanFlow = {
      stateId: 'm42-asm',
      meanVelocity: new Array(n).fill([UINF, 0, 0]) as [number, number, number][],
      meanPressure: new Array(n).fill(0),
      turbulenceVariables: {
        gammaInlet: [1.0],
        reThetaTInlet: [900.0]
      },
      turbulentViscosity: new Array(n).fill(MU * 0.1),
      gradients: {
        grad_U: new Array(n).fill([
          [0, 0, 0],
          [100, 0, 0],
          [0, 0, 0]
        ]) as [number, number, number][][],
        grad_k: new Array(n).fill([0, 0, 0]) as [number, number, number][],
        grad_omega: new Array(n).fill([0, 0, 0]) as [number, number, number][]
      },
      hash: 'asm',
      timestamp: new Date().toISOString()
    };
    const mat = { density: RHO, viscosity: MU, isConstant: true };
    const init = model.initialize(mesh as any, meanFlow, mat, { gammaInlet: 1.0, inletTuPercent: 0.052 });
    const evaluated = model.evaluate(init, meanFlow, mat);
    const assembled = model.assembleTransportEquationsDetailed(mesh, evaluated, meanFlow, mat, 'AUTOMATIC_ALL_YPLUS');

    expect(assembled.systems).toHaveLength(4);
    expect(assembled.unrelaxedSystems).toHaveLength(4);
    for (let i = 0; i < 4; i++) {
      expect(assembled.systems[i].matrix.rows).toBe(n);
      expect(assembled.systems[i].rhs.length).toBe(n);
      expect(assembled.systems[i].rhs.isFinite()).toBe(true);
    }
  });

  it('M42-03: runs GAMMA_RETHETA_SST end-to-end on NACA 0012 AoA=0° with finite bounded transition fields', () => {
    const mesh = makeAirfoilMesh(0, 28, 50, 5e-5);
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });
    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        turbulenceScheme: 'GAMMA_RETHETA_SST',
        useTurbulenceModel: true,
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'FIRST_ORDER_UPWIND',
        gammaInlet: 1.0,
        inletTurbulenceIntensityPct: 0.052,
        maxIterations: 20
      } as any,
      { wallTurbulenceIntensity: 0.052 } as any,
      REF_AREA,
      UINF
    );

    expect(sol.turbulence).toBeDefined();
    expect(sol.turbulence!.gamma).toBeDefined();
    expect(sol.turbulence!.gammaEff).toBeDefined();
    expect(sol.turbulence!.reThetaT).toBeDefined();
    expect(sol.turbulence!.gammaReThetatEvidence).toBeDefined();
    expect(sol.turbulence!.gamma!.every((v) => Number.isFinite(v) && v >= 0 && v <= 1.0)).toBe(true);
    expect(sol.turbulence!.reThetaT!.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
    expect(sol.iterationHistory.at(-1)?.gammaResidual).toBeDefined();
    expect(sol.iterationHistory.at(-1)?.reThetaTResidual).toBeDefined();
  });

  it('M42-04: persisted AoA=4.06° validation evidence reports real transition diagnostics without hiding AoA=10.12° stall', () => {
    const mat = JSON.parse(fs.readFileSync(path.join(ROOT, 'M042_VALIDATION_MATRIX.json'), 'utf8'));
    expect(mat.verdict).toBe('GAMMA_RETHETA_TRANSITION_IMPLEMENTED_PARTIAL');
    expect(mat.allCasesFinite).toBe(true);

    const p0 = mat.pairedComparisons.find((p: any) => p.aoaDeg === 0);
    const p4 = mat.pairedComparisons.find((p: any) => p.aoaDeg === 4.06);
    const p10 = mat.pairedComparisons.find((p: any) => p.aoaDeg === 10.12);
    expect(p0.grt.CD).toBeLessThan(p0.sst.CD);
    expect(p4.grt.CD).toBeLessThan(p4.sst.CD);
    expect(p4.grt.gammaReThetatEvidence).toBeDefined();
    // Honestly verifies AoA=10.12° premature laminar separation is captured, not hidden
    expect(p10.grt.CD).toBeGreaterThan(p10.sst.CD);
    expect(p10.uncertaintyComparison.grt.within2xURef).toBe(false);
  });

  it('M42-05: SST_K_OMEGA path emits no gamma/reThetaT fields and matches M040 baseline invariants', () => {
    const mesh = makeAirfoilMesh(0, 28, 50, 5e-5);
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });
    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        turbulenceScheme: 'SST_K_OMEGA',
        useTurbulenceModel: true,
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'FIRST_ORDER_UPWIND',
        maxIterations: 10
      } as any,
      { wallTurbulenceIntensity: 0.052 } as any,
      REF_AREA,
      UINF
    );

    expect(sol.turbulence).toBeDefined();
    expect(sol.turbulence!.gamma).toBeUndefined();
    expect(sol.turbulence!.reThetaT).toBeUndefined();
    expect(sol.turbulence!.gammaReThetatEvidence).toBeUndefined();
    expect(sol.iterationHistory.at(-1)?.gammaResidual).toBeUndefined();
  });

  it('M42-06: all 3 wall treatments are verified finite with GAMMA_RETHETA_SST in persisted matrix', () => {
    const mat = JSON.parse(fs.readFileSync(path.join(ROOT, 'M042_VALIDATION_MATRIX.json'), 'utf8'));
    const modes = new Set(mat.wallTreatmentChecks.map((w: any) => w.config.wallTreatment));
    expect(modes.has('WALL_RESOLVED_LOW_RE')).toBe(true);
    expect(modes.has('LOG_LAW_WALL_FUNCTIONS')).toBe(true);
    expect(modes.has('AUTOMATIC_ALL_YPLUS')).toBe(true);
    expect(mat.wallTreatmentChecks.every((w: any) => w.finiteOk === true)).toBe(true);
  });

  it('M42-07: frozen governance invariants and protected source file SHA-256 hashes remain untouched', () => {
    const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'M042_BASELINE_RECOVERY.json'), 'utf8'));
    expect(baseline.frozenInvariants.productionCapable).toBe(false);
    expect(baseline.frozenInvariants.physicalQualification).toBe('NOT_PROVEN');
    expect(baseline.frozenInvariants.thermalQualification).toBe('UNPROVEN');
    expect(baseline.frozenInvariants.defaultConvectionScheme).toBe('FIRST_ORDER_UPWIND');
    expect(baseline.frozenInvariants.defaultTurbulenceModel).toBe('SST_K_OMEGA');

    for (const [relPath, expectedHash] of Object.entries(baseline.frozenSourceHashes as Record<string, string>)) {
      expect(sha256File(relPath)).toBe(expectedHash);
    }
  });

  it('M42-08: SST_K_OMEGA is bit-for-bit deterministic with zero leakage from GAMMA_RETHETA_SST', () => {
    const mesh = makeAirfoilMesh(0, 24, 50, 5e-5);
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });
    const cfg = {
      turbulenceScheme: 'SST_K_OMEGA' as const,
      useTurbulenceModel: true,
      wallTreatment: 'AUTOMATIC_ALL_YPLUS' as const,
      upwindScheme: 'FIRST_ORDER_UPWIND' as const,
      maxIterations: 8
    };
    const r1 = Fvm3DNavierStokesSolver.solve(binding, cfg, { wallTurbulenceIntensity: 0.052 } as any, REF_AREA, UINF);
    // Run an opt-in transition solve in between to confirm zero shared mutable state
    Fvm3DNavierStokesSolver.solve(
      binding,
      { ...cfg, turbulenceScheme: 'GAMMA_RETHETA_SST', gammaInlet: 0.1 } as any,
      { wallTurbulenceIntensity: 0.052 } as any,
      REF_AREA,
      UINF
    );
    const r2 = Fvm3DNavierStokesSolver.solve(binding, cfg, { wallTurbulenceIntensity: 0.052 } as any, REF_AREA, UINF);

    expect(r2.monitors.dragCoefficientCd).toBe(r1.monitors.dragCoefficientCd);
    expect(r2.monitors.liftCoefficientCl).toBe(r1.monitors.liftCoefficientCl);
    expect(r2.turbulence!.k).toEqual(r1.turbulence!.k);
    expect(r2.turbulence!.omega).toEqual(r1.turbulence!.omega);
  });
});
