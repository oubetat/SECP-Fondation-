/**
 * SECP CFD — M042-E Controlled Transition Model Corrective Remediation
 * Verification tests for Defect E1 (F1 blending inconsistency in omega equations),
 * Defect E2 (sigmaThetaT * (mu + mu_t) molecular diffusion), zero SST leakage,
 * and sealed baseline preservation.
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
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';
import { ScalarTransportDiscretizer } from '../../cfd3d/fvm/ScalarTransportDiscretizer';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const RHO = 1.225;
const MU = 2.041666666666667e-7;
const UINF = 1.0;

function sha(relPath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

function makeTestMesh(nx = 24, ny = 50, h1 = 5e-5, aoaDeg = 0) {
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

describe('SECP CFD — M042-E Corrective Remediation Verification', () => {
  it('M42E-01 (Defect E1): omegaProduction, omegaDissipation, and crossDiffusion use F1_mod = max(F1_orig, F3)', () => {
    // Construct a state where baseF1 is small (e.g. outer laminar edge) while R_y < 120 forces F3 ~ 1.0,
    // and pkRaw <= pkCap so omegaProduction = alpha(F1) * rho * S^2.
    const mesh = makeTestMesh(16, 20, 5e-4, 0);
    const n = mesh.cells.length;
    const mat = { density: RHO, viscosity: MU, isConstant: true };
    const sst = new SstKomegaModel(SstKomegaConstants);
    const grt = new GammaReThetatModel(SstKomegaConstants, GAMMA_RETHETA_CONSTANTS);

    const kVal = 1e-7;
    const omegaVal = 10.0;
    const wallDist = new Array<number>(n).fill(0.01); // R_y ~ 18.97 (< 120 => F3 = 1.0), baseF1 << 1
    const gradU = new Array(n).fill([
      [0, 2.0, 0],
      [0, 0, 0],
      [0, 0, 0]
    ]) as [number, number, number][][];
    const gradK = new Array(n).fill([0, 1e-4, 0]) as [number, number, number][];
    const gradOmega = new Array(n).fill([0, 50.0, 0]) as [number, number, number][];
    const meanVel = new Array(n).fill([UINF, 0, 0]) as [number, number, number][];

    const state = {
      modelIdentity: grt.getIdentity(),
      fields: {
        k: new Array<number>(n).fill(kVal),
        omega: new Array<number>(n).fill(omegaVal),
        gamma: new Array<number>(n).fill(0.05),
        reThetaT: new Array<number>(n).fill(900)
      },
      gradients: { grad_k: gradK, grad_omega: gradOmega, grad_U: gradU },
      turbulentViscosity: new Array<number>(n).fill(MU * 0.01),
      production: new Array<number>(n).fill(0),
      dissipation: new Array<number>(n).fill(0),
      wallDistance: wallDist,
      validity: true,
      diagnostics: { density: RHO, viscosity: MU },
      stateHash: 'm42e-e1-repro'
    };
    const meanFlow = {
      stateId: 'm42e-e1',
      meanVelocity: meanVel,
      meanPressure: new Array<number>(n).fill(0),
      turbulenceVariables: { inletOmega: [1.0] },
      turbulentViscosity: new Array<number>(n).fill(MU * 0.01),
      gradients: { grad_U: gradU, grad_k: gradK, grad_omega: gradOmega },
      hash: 'm42e-e1',
      timestamp: new Date().toISOString()
    };

    const sstEval = sst.evaluate(state, meanFlow, mat);
    const grtEval = grt.evaluate(state, meanFlow, mat);

    const baseF1 = (sstEval.diagnostics.F1 as number[])[0];
    const modF1 = (grtEval.diagnostics.F1 as number[])[0];
    const f3 = (grtEval.diagnostics.f3 as number[])[0];

    expect(baseF1).toBeLessThan(0.05);
    expect(f3).toBeGreaterThan(0.99);
    expect(modF1).toBeCloseTo(1.0, 6);

    // S = 2 => S^2 = 4, pkRaw < pkCap
    const alphaMod = modF1 * SstKomegaConstants.alpha1 + (1.0 - modF1) * SstKomegaConstants.alpha2;
    const betaMod = modF1 * SstKomegaConstants.beta1 + (1.0 - modF1) * SstKomegaConstants.beta2;
    const expectedOmegaProd = alphaMod * RHO * 4.0;
    const expectedOmegaDiss = betaMod * RHO * omegaVal * omegaVal;
    const omegaCdFloor = grtEval.diagnostics.omegaCdFloor as number;
    const expectedCD =
      2.0 *
      (1.0 - modF1) *
      RHO *
      SstKomegaConstants.sigmaOmega2 *
      ((1e-4 * 50.0) / Math.max(omegaVal, omegaCdFloor));

    expect((grtEval.diagnostics.omegaProduction as number[])[0]).toBeCloseTo(expectedOmegaProd, 6);
    expect((grtEval.diagnostics.omegaDissipation as number[])[0]).toBeCloseTo(expectedOmegaDiss, 8);
    expect((grtEval.diagnostics.crossDiffusion as number[])[0]).toBeCloseTo(expectedCD, 8);
    expect(grtEval.diagnostics.meanF1).toBeCloseTo(modF1, 6);
    expect(grtEval.diagnostics.meanCD).toBeCloseTo(expectedCD, 8);
  });

  it('M42E-02 (Defect E2): ReThetaT transport equation uses Langtry-Menter Eq. (2) diffusivity sigmaThetaT * (mu + mu_t)', () => {
    const mesh = makeTestMesh(16, 20, 5e-5, 0);
    const n = mesh.cells.length;
    const mat = { density: RHO, viscosity: MU, isConstant: true };
    const grt = new GammaReThetatModel(SstKomegaConstants, GAMMA_RETHETA_CONSTANTS);

    const meanFlow = {
      stateId: 'm42e-e2',
      meanVelocity: new Array(n).fill([0, 0, 0]) as [number, number, number][],
      meanPressure: new Array<number>(n).fill(0),
      turbulenceVariables: { gammaInlet: [1.0], reThetaTInlet: [900.0] },
      turbulentViscosity: new Array<number>(n).fill(0),
      gradients: {
        grad_U: new Array(n).fill([
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0]
        ]) as [number, number, number][][],
        grad_k: new Array(n).fill([0, 0, 0]) as [number, number, number][],
        grad_omega: new Array(n).fill([0, 0, 0]) as [number, number, number][]
      },
      hash: 'm42e-e2',
      timestamp: new Date().toISOString()
    };

    const init = grt.initialize(mesh as any, meanFlow, mat, { gammaInlet: 1.0, inletTuPercent: 0.052 });
    // Force turbulentViscosity = 0 everywhere to isolate laminar molecular diffusion
    const zeroMtState = { ...init, turbulentViscosity: new Array<number>(n).fill(0) };
    const assembled = grt.assembleTransportEquationsDetailed(mesh, zeroMtState, meanFlow, mat, 'AUTOMATIC_ALL_YPLUS');
    const reThetaTUnrelaxed = assembled.unrelaxedSystems[3];

    // Control diffusion assembly with exact 2.0 * mu (sigmaThetaT * (mu + 0)) vs buggy 1.0 * mu
    const ctrl2x = ScalarTransportDiscretizer.assembleWithDiagnostics(
      mesh,
      {
        phiName: 'reThetaT_ctrl2x',
        rho: new Array<number>(n).fill(RHO),
        u: new Array(n).fill({ x: 0, y: 0, z: 0 }),
        gamma: new Array<number>(n).fill(GAMMA_RETHETA_CONSTANTS.sigmaThetaT * MU),
        source: new Array<number>(n).fill(0),
        sourceLinear: new Array<number>(n).fill(0),
        laminarViscosity: new Array<number>(n).fill(MU),
        wallTreatmentMode: 'AUTOMATIC_ALL_YPLUS',
        requireStrictlyPositiveScalar: true,
        relaxation: 1.0
      },
      [...zeroMtState.fields['reThetaT']]
    ).unrelaxedSystem;

    // Pick an interior cell row and compare off-diagonal diffusion entries
    const probeCell = Math.floor(n / 2);
    const rowActual = reThetaTUnrelaxed.matrix.rowAccess(probeCell);
    const rowExpected = ctrl2x.matrix.rowAccess(probeCell);
    let checkedOffDiag = 0;
    for (const [col, expectedVal] of rowExpected.entries()) {
      if (col === probeCell) continue;
      expect(rowActual.get(col)).toBeCloseTo(expectedVal, 12);
      checkedOffDiag++;
    }
    expect(checkedOffDiag).toBeGreaterThan(0);
  });

  it('M42E-03: end-to-end GAMMA_RETHETA_SST solve with patched coupling remains finite and bounded', () => {
    const mesh = makeTestMesh(24, 72, 5e-6, 0);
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
        maxIterations: 25
      } as any,
      { wallTurbulenceIntensity: 0.052 } as any,
      0.2,
      UINF
    );

    expect(sol.turbulence?.gamma).toBeDefined();
    expect(sol.turbulence?.reThetaT).toBeDefined();
    expect(sol.turbulence!.gamma!.every((v) => Number.isFinite(v) && v >= 0 && v <= 1.0)).toBe(true);
    expect(sol.turbulence!.reThetaT!.every((v) => Number.isFinite(v) && v > 0)).toBe(true);
    expect(Number.isFinite(sol.monitors.dragCoefficientCd)).toBe(true);
  });

  it('M42E-04: SST_K_OMEGA determinism and sealed baseline manifests / protected files remain untouched', () => {
    const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'm042e_evidence/M042-E_BASELINE_MANIFEST.json'), 'utf8'));
    expect(sha('M040_SHA256_MANIFEST.json')).toBe(base.manifests.m040ManifestFileSha256);
    expect(sha('M041_SHA256_MANIFEST.json')).toBe(base.manifests.m041ManifestFileSha256);
    expect(sha('M042_SHA256_MANIFEST.json')).toBe(base.manifests.m042ManifestFileSha256);
    expect(sha('src/engine/validation/__tests__/Phase4Mission041UncertaintyQuantification.test.ts')).toBe(
      base.manifests.m41HistoricalTestSha256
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
