/**
 * SECP Phase 4 CFD — Mission M035
 * Solver Defect Remediation, Outer-Loop Acceleration & Physical Reference Validation
 *
 * Verifies Track A (P0 solve() binding, ?? defaults, opt-in pressureLimits, SST eps coupling,
 * stack-safe min/max), Track B (cold-start determinism), and Track C (reference provenance &
 * frozen qualification invariants).
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';
import {
  LADSON_1988_NACA0012,
  GREGORY_OREILLY_1970_NACA0012
} from '../../benchmark/cfd/AuthoritativeReferenceData';
import {
  NASA_TMR_LADSON_TM100526_RE6M_AOA0,
  compareCfdSurfaceCpAgainstReference
} from '../../benchmark/cfd/NasaTmrCpReferenceData';

const RHO = 1.225;
const U_INF = 1.0;
const CHORD = 1.0;
const SPAN = 0.2;
const RE = 6e6;
const MU = (RHO * U_INF * CHORD) / RE;
const H_OUTER = 9.5;
const C_STRECH = Math.pow(1.295, 30);

function buildNacaLevel(nx: number, ny: number, aoaDeg: number) {
  const g = Math.pow(C_STRECH, 1 / ny);
  const h1 = (H_OUTER * (g - 1)) / (C_STRECH - 1);
  const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: CHORD,
    span: SPAN,
    farFieldRadius: 10.0,
    numSurfacePoints: nx,
    numNormalLayers: ny,
    numSpanwiseLayers: 1,
    firstCellHeight: h1,
    growthRate: g,
    freestreamSpeedMS: U_INF,
    angleOfAttackDeg: aoaDeg,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: 1.5
  });
  expect(report.accepted).toBe(true);
  const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
    densityKgM3: RHO,
    viscosityPaS: MU
  });
  return { mesh, binding, report };
}

describe('Phase 4 Mission M035 — Solver Defect Remediation, Acceleration & Physical Reference Validation', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('M35-01: solve() binds Overload 1 (binding, config, bcSpec) and preserves explicit zero tolerances via ??', () => {
    const { mesh, binding } = buildNacaLevel(30, 30, 4.0);

    const zeroTolSol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 3,
        continuityTol: 0,
        momentumTol: 0,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND'
      },
      undefined,
      CHORD * SPAN,
      U_INF
    );
    expect(zeroTolSol.convergenceAudit?.momentumTolerance).toBe(0);
    expect(zeroTolSol.converged).toBe(false);

    const meshWithInlet = structuredClone(mesh);
    const ffFace = meshWithInlet.faces.find(
      f => f.boundaryType === 'INLET' || f.boundaryType === 'FARFIELD' || f.boundaryType === 'PRESSURE_FARFIELD'
    );
    expect(ffFace).toBeDefined();
    ffFace!.boundaryType = 'INLET';
    delete ffFace!.u_bc;
    delete ffFace!.v_bc;
    delete ffFace!.w_bc;
    const inletBinding = DomainBindingTestUtility.createSealedCfdBinding(meshWithInlet, {
      densityKgM3: RHO,
      viscosityPaS: MU
    });

    expect(() =>
      Fvm3DNavierStokesSolver.solve(
        inletBinding,
        {
          maxIterations: 2,
          continuityTol: 1e-4,
          momentumTol: 1e-2,
          useTurbulenceModel: false,
          turbulenceScheme: 'LAMINAR',
          upwindScheme: 'FIRST_ORDER_UPWIND'
        },
        undefined,
        CHORD * SPAN,
        U_INF
      )
    ).toThrow(/MISSING_INLET_BOUNDARY_VELOCITY/);

    const bcArg3Sol = Fvm3DNavierStokesSolver.solve(
      inletBinding,
      {
        maxIterations: 2,
        continuityTol: 1e-4,
        momentumTol: 1e-2,
        useTurbulenceModel: false,
        turbulenceScheme: 'LAMINAR',
        upwindScheme: 'FIRST_ORDER_UPWIND'
      },
      {
        inletVelocityMS: { x: U_INF, y: 0, z: 0 },
        outletPressurePa: 0
      },
      CHORD * SPAN,
      U_INF
    );
    expect(bcArg3Sol.totalIterations).toBe(2);
    expect(ffFace!.u_bc).toBe(U_INF);
  }, 60000);

  it('M35-02: limiters.pressureClamped reports 0 when unclamped and triggers fail-closed under opt-in pressureLimits', () => {
    const { binding } = buildNacaLevel(30, 30, 4.0);

    const unclamped = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 5,
        continuityTol: 1e-4,
        momentumTol: 1e-2,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND'
      },
      undefined,
      CHORD * SPAN,
      U_INF
    );
    expect(unclamped.convergenceAudit?.limiters?.pressureClamped).toBe(0);

    expect(() =>
      Fvm3DNavierStokesSolver.solve(
        binding,
        {
          maxIterations: 2,
          pressureLimits: { minPa: 1.0, maxPa: -1.0 },
          turbulenceScheme: 'LAMINAR',
          useTurbulenceModel: false
        },
        undefined,
        CHORD * SPAN,
        U_INF
      )
    ).toThrow(/CFD_INVALID_PRESSURE_LIMITS/);

    const clamped = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 5,
        continuityTol: 1e-4,
        momentumTol: 1e-2,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND',
        pressureLimits: { minPa: -0.05, maxPa: 0.05 }
      },
      undefined,
      CHORD * SPAN,
      U_INF
    );
    expect(clamped.convergenceAudit?.limiters?.pressureClamped ?? 0).toBeGreaterThan(0);
    expect(clamped.convergenceAudit?.steadyConvergenceAudit?.checks.zeroVelocityOrPressureClipping).toBe(false);
  }, 60000);

  it('M35-03: SST_K_OMEGA updates eps = betaStar * k * omega across all cells (no stale frozen inlet eps)', () => {
    const { binding } = buildNacaLevel(30, 30, 4.0);
    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 10,
        continuityTol: 1e-4,
        momentumTol: 1e-2,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND'
      },
      undefined,
      CHORD * SPAN,
      U_INF
    );
    const eps = sol.turbulence?.epsilon ?? [];
    const k = sol.turbulence?.k ?? [];
    const omega = sol.turbulence?.omega ?? [];
    expect(eps.length).toBeGreaterThan(0);

    let maxRelErr = 0;
    let epsMin = Infinity;
    let epsMax = -Infinity;
    for (let i = 0; i < eps.length; i++) {
      const expected = SstKomegaConstants.betaStar * k[i] * omega[i];
      const rel = Math.abs(eps[i] - expected) / Math.max(Math.abs(expected), 1e-30);
      if (rel > maxRelErr) maxRelErr = rel;
      if (eps[i] < epsMin) epsMin = eps[i];
      if (eps[i] > epsMax) epsMax = eps[i];
    }
    expect(maxRelErr).toBeLessThan(1e-13);
    expect(epsMax).toBeGreaterThan(epsMin);
  }, 60000);

  it('M35-04: Fvm3DNavierStokesSolver.ts contains zero stack-unsafe Math.min/max(...arr) spread calls', () => {
    const src = readFileSync(resolve('src/engine/cfd3d/Fvm3DNavierStokesSolver.ts'), 'utf8');
    const spreadMatches = src.match(/Math\.(min|max)\(\.\.\./g) ?? [];
    expect(spreadMatches).toEqual([]);

    const big = new Array<number>(200_000).fill(1.23);
    big[150_000] = 9.87;
    big[10_000] = -4.56;
    expect(() => Math.max(...big)).toThrow(RangeError);
    let min = big[0];
    let max = big[0];
    for (let i = 1; i < big.length; i++) {
      if (big[i] < min) min = big[i];
      if (big[i] > max) max = big[i];
    }
    expect(min).toBe(-4.56);
    expect(max).toBe(9.87);
  });

  it('M35-05: Cold-start determinism and frozen qualification invariants remain intact', () => {
    const { binding } = buildNacaLevel(30, 30, 4.0);
    const cfg = {
      maxIterations: 20,
      continuityTol: 1e-4,
      momentumTol: 1e-6,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA' as const,
      wallTreatment: 'AUTOMATIC_ALL_YPLUS' as const,
      upwindScheme: 'LINEAR_UPWIND' as const
    };
    const r1 = Fvm3DNavierStokesSolver.solve(binding, cfg, undefined, CHORD * SPAN, U_INF);
    const r2 = Fvm3DNavierStokesSolver.solve(binding, cfg, undefined, CHORD * SPAN, U_INF);
    expect(r1.solutionStateHash).toBe(r2.solutionStateHash);
    expect(r1.monitors.liftCoefficientCl).toBe(r2.monitors.liftCoefficientCl);
    expect(r1.monitors.dragCoefficientCd).toBe(r2.monitors.dragCoefficientCd);
    expect(r1.productionCapable).toBe(false);
    expect(r1.physicalQualification).toBe('NOT_PROVEN');
  }, 60000);

  it('M35-06: Track C reference provenance keeps INPUT_MISSING explicit and never grants physical qualification', () => {
    expect(LADSON_1988_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
    expect(GREGORY_OREILLY_1970_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');

    const { mesh, binding } = buildNacaLevel(30, 30, 0.0);
    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 20,
        continuityTol: 1e-4,
        momentumTol: 1.5e-2,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND'
      },
      undefined,
      CHORD * SPAN,
      U_INF
    );
    const qInf = 0.5 * RHO * U_INF * U_INF;
    const upper = mesh.faces
      .filter(f => (f.boundaryType === 'WALL' || f.boundaryType === 'WALL_NO_SLIP') && f.centroid.y >= 0)
      .map(f => ({ xc: f.centroid.x / CHORD, cp: (sol.pressure[f.ownerCellId] ?? 0) / qInf }));
    const metrics = compareCfdSurfaceCpAgainstReference(upper, NASA_TMR_LADSON_TM100526_RE6M_AOA0.upperSurface);
    expect(metrics.pointCount).toBe(NASA_TMR_LADSON_TM100526_RE6M_AOA0.upperSurface.length);
    expect(Number.isFinite(metrics.rmseCp)).toBe(true);
    expect(sol.productionCapable).toBe(false);
    expect(sol.physicalQualification).toBe('NOT_PROVEN');
  }, 60000);
});
