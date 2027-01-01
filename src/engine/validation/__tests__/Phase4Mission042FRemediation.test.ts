/**
 * SECP CFD — M042-F Pressure-Gradient & Transition Coupling Closure
 * Tests for Langtry-Menter (2009) Eq. (11)-(14) streamline acceleration dU/ds
 * and iterative pressure-gradient parameter lambda_theta in GammaReThetatModel.evaluate(),
 * coupling invariants, zero SST leakage, and sealed baseline preservation.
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
import {
  computeLocalTuPercent,
  computeReThetaTEq
} from '../../cfd3d/solvers/rans/GammaReThetatCorrelations';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const RHO = 1.225;
const MU = 2.041666666666667e-7;
const UINF = 1.0;

function sha(relPath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

function makeTestMesh(nx = 16, ny = 24, h1 = 5e-5, aoaDeg = 0) {
  return AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: 1.0,
    span: 0.2,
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

describe('SECP CFD — M042-F Pressure-Gradient & Transition Coupling Closure', () => {
  it('M42F-01: GammaReThetatModel.evaluate computes exact LM09 dU/ds and iterative lambdaTheta for APG/ZPG/FPG', () => {
    const mesh = makeTestMesh(16, 20, 5e-4, 0);
    const n = mesh.cells.length;
    const mat = { density: RHO, viscosity: MU, isConstant: true };
    const grt = new GammaReThetatModel(SstKomegaConstants, GAMMA_RETHETA_CONSTANTS);

    const kVal = 1.5e-5; // Tu ~ 0.316% at U=1
    const omegaVal = 20.0;
    const meanVel = new Array(n).fill([1.0, 0.0, 0.0]) as [number, number, number][];
    const makeStateAndMean = (dudx: number, gradInMeanOnly = false) => {
      // Continuity-consistent 2D incompressible tensor: du/dx = dudx, dv/dy = -dudx
      const gradU = new Array(n).fill([
        [dudx, 5.0, 0.0],
        [0.0, -dudx, 0.0],
        [0.0, 0.0, 0.0]
      ]) as [number, number, number][][];
      const state = {
        modelIdentity: grt.getIdentity(),
        fields: {
          k: new Array<number>(n).fill(kVal),
          omega: new Array<number>(n).fill(omegaVal),
          gamma: new Array<number>(n).fill(0.05),
          reThetaT: new Array<number>(n).fill(900.0)
        },
        gradients: {
          grad_k: new Array(n).fill([0, 0, 0]) as [number, number, number][],
          grad_omega: new Array(n).fill([0, 0, 0]) as [number, number, number][],
          ...(gradInMeanOnly ? {} : { grad_U: gradU })
        },
        turbulentViscosity: new Array<number>(n).fill(MU * 0.01),
        production: new Array<number>(n).fill(0),
        dissipation: new Array<number>(n).fill(0),
        wallDistance: new Array<number>(n).fill(0.005),
        validity: true,
        diagnostics: { density: RHO, viscosity: MU },
        stateHash: `m42f-pg-${dudx}`
      };
      const meanFlow = {
        stateId: `m42f-${dudx}`,
        meanVelocity: meanVel,
        meanPressure: new Array<number>(n).fill(0),
        turbulenceVariables: { inletOmega: [1.0] },
        turbulentViscosity: new Array<number>(n).fill(MU * 0.01),
        gradients: { grad_U: gradU },
        hash: `m42f-${dudx}`,
        timestamp: new Date().toISOString()
      };
      return { state, meanFlow };
    };

    const apg = makeStateAndMean(-0.2);
    const zpg = makeStateAndMean(0.0);
    const fpg = makeStateAndMean(0.2);
    const apgMeanOnly = makeStateAndMean(-0.2, true);

    const evalApg = grt.evaluate(apg.state, apg.meanFlow, mat);
    const evalZpg = grt.evaluate(zpg.state, zpg.meanFlow, mat);
    const evalFpg = grt.evaluate(fpg.state, fpg.meanFlow, mat);
    const evalApgMeanOnly = grt.evaluate(apgMeanOnly.state, apgMeanOnly.meanFlow, mat);

    const lamApg = (evalApg.diagnostics.lambdaTheta as number[])?.[0];
    const lamZpg = (evalZpg.diagnostics.lambdaTheta as number[])?.[0];
    const lamFpg = (evalFpg.diagnostics.lambdaTheta as number[])?.[0];
    const lamApgMeanOnly = (evalApgMeanOnly.diagnostics.lambdaTheta as number[])?.[0];

    expect(typeof lamApg).toBe('number');
    expect(lamApg).toBeLessThan(-0.01);
    expect(lamApg).toBeGreaterThanOrEqual(-GAMMA_RETHETA_CONSTANTS.lambdaThetaBound);
    expect(lamZpg).toBeCloseTo(0.0, 12);
    expect(lamFpg).toBeGreaterThan(0.01);
    expect(lamFpg).toBeLessThanOrEqual(GAMMA_RETHETA_CONSTANTS.lambdaThetaBound);
    expect(lamApgMeanOnly).toBeCloseTo(lamApg, 12);

    const reApg = (evalApg.diagnostics.reThetaTEq as number[])[0];
    const reZpg = (evalZpg.diagnostics.reThetaTEq as number[])[0];
    const reFpg = (evalFpg.diagnostics.reThetaTEq as number[])[0];

    const tu = computeLocalTuPercent(kVal, 1.0, GAMMA_RETHETA_CONSTANTS);
    const expectedReZpg = computeReThetaTEq(tu, 0.0, GAMMA_RETHETA_CONSTANTS);
    expect(reZpg).toBeCloseTo(expectedReZpg, 8);
    expect(reApg).toBeLessThan(reZpg * 0.85);
    expect(reFpg).toBeGreaterThan(reZpg);

    // Self-consistency check of fixed-point LM09 Eq. (11)-(14): lambda_theta = (theta_t^2 / nu) * (dU/ds)
    const nu = MU / RHO;
    const thetaT = (reApg * nu) / 1.0;
    const impliedLam = Math.max(
      -GAMMA_RETHETA_CONSTANTS.lambdaThetaBound,
      Math.min(GAMMA_RETHETA_CONSTANTS.lambdaThetaBound, ((thetaT * thetaT) / nu) * -0.2)
    );
    expect(lamApg).toBeCloseTo(impliedLam, 5);
  });

  it('M42F-02: oblique velocity vector projects exact tensorial dU/ds = (u_i u_j du_j/dx_i)/U^2 and clamps at +-0.1', () => {
    const mesh = makeTestMesh(16, 20, 5e-4, 0);
    const n = mesh.cells.length;
    const mat = { density: RHO, viscosity: MU, isConstant: true };
    const grt = new GammaReThetatModel(SstKomegaConstants, GAMMA_RETHETA_CONSTANTS);

    const cos = Math.SQRT1_2;
    const sin = Math.SQRT1_2;
    // Pure deceleration along 45-deg streamline: dU/ds = -10.0 (severe APG -> saturates at -0.1)
    const dUdsTarget = -10.0;
    const gradU = new Array(n).fill([
      [dUdsTarget * cos * cos, dUdsTarget * cos * sin, 0],
      [dUdsTarget * sin * cos, dUdsTarget * sin * sin, 0],
      [0, 0, 0]
    ]) as [number, number, number][][];
    const state = {
      modelIdentity: grt.getIdentity(),
      fields: {
        k: new Array<number>(n).fill(1e-6),
        omega: new Array<number>(n).fill(20.0),
        gamma: new Array<number>(n).fill(0.05),
        reThetaT: new Array<number>(n).fill(900.0)
      },
      gradients: {
        grad_k: new Array(n).fill([0, 0, 0]) as [number, number, number][],
        grad_omega: new Array(n).fill([0, 0, 0]) as [number, number, number][],
        grad_U: gradU
      },
      turbulentViscosity: new Array<number>(n).fill(MU * 0.01),
      production: new Array<number>(n).fill(0),
      dissipation: new Array<number>(n).fill(0),
      wallDistance: new Array<number>(n).fill(0.005),
      validity: true,
      diagnostics: { density: RHO, viscosity: MU },
      stateHash: 'm42f-oblique'
    };
    const meanFlow = {
      stateId: 'm42f-oblique',
      meanVelocity: new Array(n).fill([cos, sin, 0]) as [number, number, number][],
      meanPressure: new Array<number>(n).fill(0),
      turbulenceVariables: { inletOmega: [1.0] },
      turbulentViscosity: new Array<number>(n).fill(MU * 0.01),
      gradients: { grad_U: gradU },
      hash: 'm42f-oblique',
      timestamp: new Date().toISOString()
    };

    const res = grt.evaluate(state, meanFlow, mat);
    const lam = (res.diagnostics.lambdaTheta as number[])?.[0];
    expect(lam).toBeCloseTo(-GAMMA_RETHETA_CONSTANTS.lambdaThetaBound, 10);
  });

  it('M42F-03: P~_k, D~_k, F1_mod coupling invariants and SST_K_OMEGA determinism remain intact', () => {
    const mesh = makeTestMesh(24, 50, 5e-5, 0);
    const n = mesh.cells.length;
    const mat = { density: RHO, viscosity: MU, isConstant: true };
    const sst = new SstKomegaModel(SstKomegaConstants);
    const grt = new GammaReThetatModel(SstKomegaConstants, GAMMA_RETHETA_CONSTANTS);

    const gradU = new Array(n).fill([
      [-0.2, 4.0, 0],
      [0, 0.2, 0],
      [0, 0, 0]
    ]) as [number, number, number][][];
    const state = {
      modelIdentity: grt.getIdentity(),
      fields: {
        k: new Array<number>(n).fill(1e-5),
        omega: new Array<number>(n).fill(15.0),
        gamma: new Array<number>(n).fill(0.05),
        reThetaT: new Array<number>(n).fill(800.0)
      },
      gradients: {
        grad_k: new Array(n).fill([0, 1e-4, 0]) as [number, number, number][],
        grad_omega: new Array(n).fill([0, 20.0, 0]) as [number, number, number][],
        grad_U: gradU
      },
      turbulentViscosity: new Array<number>(n).fill(MU * 0.1),
      production: new Array<number>(n).fill(0),
      dissipation: new Array<number>(n).fill(0),
      wallDistance: new Array<number>(n).fill(0.002),
      validity: true,
      diagnostics: { density: RHO, viscosity: MU },
      stateHash: 'm42f-coupling'
    };
    const meanFlow = {
      stateId: 'm42f-coupling',
      meanVelocity: new Array(n).fill([1, 0, 0]) as [number, number, number][],
      meanPressure: new Array<number>(n).fill(0),
      turbulenceVariables: { inletOmega: [1.0] },
      turbulentViscosity: new Array<number>(n).fill(MU * 0.1),
      gradients: { grad_U: gradU },
      hash: 'm42f-coupling',
      timestamp: new Date().toISOString()
    };

    const sstEval = sst.evaluate(state, meanFlow, mat);
    const grtEval = grt.evaluate(state, meanFlow, mat);
    const ge = (grtEval.diagnostics.gammaEff as number[])[0];
    const dFactor = Math.max(ge, GAMMA_RETHETA_CONSTANTS.minDkFactor);

    expect(grtEval.production[0]).toBeCloseTo(ge * sstEval.production[0], 12);
    expect(grtEval.dissipation[0]).toBeCloseTo(dFactor * sstEval.dissipation[0], 12);
    expect((grtEval.diagnostics.kSourceEffective as number[])[0] - sstEval.dissipation[0]).toBeCloseTo(
      grtEval.production[0] - grtEval.dissipation[0],
      12
    );

    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });
    const cfg = {
      turbulenceScheme: 'SST_K_OMEGA' as const,
      useTurbulenceModel: true,
      wallTreatment: 'AUTOMATIC_ALL_YPLUS' as const,
      upwindScheme: 'FIRST_ORDER_UPWIND' as const,
      maxIterations: 8
    };
    const r1 = Fvm3DNavierStokesSolver.solve(binding, cfg, { wallTurbulenceIntensity: 0.052 } as any, 0.2, UINF);
    Fvm3DNavierStokesSolver.solve(
      binding,
      { ...cfg, turbulenceScheme: 'GAMMA_RETHETA_SST' } as any,
      { wallTurbulenceIntensity: 0.052 } as any,
      0.2,
      UINF
    );
    const r2 = Fvm3DNavierStokesSolver.solve(binding, cfg, { wallTurbulenceIntensity: 0.052 } as any, 0.2, UINF);
    expect(r2.monitors.dragCoefficientCd).toBe(r1.monitors.dragCoefficientCd);
    expect(r2.monitors.liftCoefficientCl).toBe(r1.monitors.liftCoefficientCl);
    expect(r2.turbulence!.gamma).toBeUndefined();
  });

  it('M42F-04: sealed baseline manifests, M41-06 historical test, and 5 protected files remain untouched', () => {
    const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'm042f_evidence/M042-F_BASELINE_MANIFEST.json'), 'utf8'));
    expect(sha('M040_SHA256_MANIFEST.json')).toBe(base.priorManifests.m040ManifestSha256);
    expect(sha('M041_SHA256_MANIFEST.json')).toBe(base.priorManifests.m041ManifestSha256);
    expect(sha('M042_SHA256_MANIFEST.json')).toBe(base.priorManifests.m042ManifestSha256);
    expect(sha('m042e_evidence/M042-E_SHA256_MANIFEST.json')).toBe(base.priorManifests.m042eManifestSha256);
    expect(sha('src/engine/validation/__tests__/Phase4Mission041UncertaintyQuantification.test.ts')).toBe(
      base.priorManifests.m41HistoricalTestSha256
    );
    const protectedPaths = [
      'src/engine/cfd3d/qualification/ProductionQualificationGate.ts',
      'src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts',
      'src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts',
      'src/engine/cfd3d/solvers/rans/SstKomegaModel.ts',
      'src/engine/cfd3d/solvers/rans/SstKomegaConstants.ts'
    ];
    for (const rel of protectedPaths) {
      expect(sha(rel)).toBe(base.productionFiles[rel]);
    }
    expect(base.frozenInvariants.productionCapable).toBe(false);
    expect(base.frozenInvariants.physicalQualification).toBe('NOT_PROVEN');
    expect(base.frozenInvariants.thermalQualification).toBe('UNPROVEN');
    expect(base.frozenInvariants.defaultConvectionScheme).toBe('FIRST_ORDER_UPWIND');
    expect(base.frozenInvariants.defaultTurbulenceModel).toBe('SST_K_OMEGA');
  });
});
