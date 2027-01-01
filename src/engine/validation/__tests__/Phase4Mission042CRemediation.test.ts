/**
 * SECP CFD — M042-C Regression Tests for Defects F1, F2, F3 & Baseline Preservation
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { computeFThetaT, computeReThetaTEq } from '../../cfd3d/solvers/rans/GammaReThetatCorrelations';
import { GAMMA_RETHETA_CONSTANTS } from '../../cfd3d/solvers/rans/GammaReThetatConstants';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { ScalarTransportDiscretizer } from '../../cfd3d/fvm/ScalarTransportDiscretizer';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const sha = (rel: string) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');

describe('SECP CFD — M042-C Forensic Remediation Verification', () => {
  it('M42C-01 (Fix F1): single Patankar implicit relaxation yields exact 0.7 effective step, not 0.49', () => {
    // 1-cell diagonal linear balance: a_P = 2, b = 2 => phi_unrelaxed = 1.0; phi_prev = 0.2
    const mesh = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1,
      span: 0.2,
      farFieldRadius: 10,
      numSurfacePoints: 24,
      numNormalLayers: 50,
      numSpanwiseLayers: 1,
      firstCellHeight: 5e-5,
      growthRate: 1.22,
      freestreamSpeedMS: 1,
      angleOfAttackDeg: 0,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5,
      cornerMiterOffset: true,
      geometryVariant: 'CLASSIC_OPEN_TE'
    }).mesh;
    const n = mesh.cells.length;
    const phiPrev = new Array<number>(n).fill(0.2);
    const vol0 = mesh.cells[0].volume;
    const targetSrc = 2.0 / vol0; // S_u * V = 2.0; S_p * V = -2.0 => phi_unrelaxed = 1.0
    const sys = ScalarTransportDiscretizer.assembleWithDiagnostics(
      mesh,
      {
        phiName: 'gamma_relax_check',
        rho: new Array<number>(n).fill(1.0), // positive rho required; u=0 and gamma=0 isolate diagonal balance
        u: new Array(n).fill({ x: 0, y: 0, z: 0 }),
        gamma: new Array<number>(n).fill(0.0),
        source: new Array<number>(n).fill(targetSrc),
        sourceLinear: new Array<number>(n).fill(-targetSrc),
        relaxation: 0.7
      },
      phiPrev
    ).system;

    const aPRelaxed = sys.matrix.get(0, 0);
    const bRelaxed = sys.rhs.get(0);
    const phiStar = bRelaxed / aPRelaxed;
    const effAlpha = (phiStar - 0.2) / (1.0 - 0.2);
    expect(effAlpha).toBeCloseTo(0.7, 10);

    // Confirm solver source applies alphaGamma=1.0 and alphaReThetaT=1.0 (zero double explicit relaxation)
    const solverSrc = fs.readFileSync(path.join(ROOT, 'src/engine/cfd3d/Fvm3DNavierStokesSolver.ts'), 'utf8');
    expect(solverSrc).toContain('const alphaGamma = 1.0;');
    expect(solverSrc).toContain('const alphaReThetaT = 1.0;');
    expect(solverSrc).not.toContain('const alphaGamma = 0.7;');
    expect(solverSrc).not.toContain('const alphaReThetaT = 0.7;');
  });

  it('M42C-02 (Fix F2): computeFThetaT matches exact Langtry-Menter (2009) Eq. (9)-(10) without 4.5x delta inflation', () => {
    const rho = 1.225;
    const mu = 2.041666666666667e-7;
    const speed = 1.0;
    const omega = 50.0;
    const vorticity = 200.0;
    const reThetaT = 800.0;
    const gamma = 1.0; // ratio = 1 => term2 = 0, isolates term1 cleanly!
    const y = 1e-4;
    const exactDelta = (375.0 * vorticity * mu * reThetaT * y) / (rho * speed * speed);
    const reOmega = (rho * omega * y * y) / mu;
    const fWake = Math.exp(-Math.pow(reOmega / 1e5, 2));
    const expectedExact = fWake * Math.exp(-Math.pow(Math.min(y / exactDelta, 20.0), 4));
    const buggyInflated = fWake * Math.exp(-Math.pow(Math.min(y / (4.5 * exactDelta), 20.0), 4));

    const actual = computeFThetaT(rho, mu, speed, omega, vorticity, y, gamma, reThetaT, GAMMA_RETHETA_CONSTANTS);
    expect(actual).toBeCloseTo(expectedExact, 12);
    // Confirm the test point clearly separates exact Eq. (10) from the old 4.5x inflated formula
    if (Math.abs(expectedExact - buggyInflated) > 1e-3) {
      expect(Math.abs(actual - buggyInflated)).toBeGreaterThan(1e-3);
    }
    // Also test a point where y / delta ~ 1.0 so the 4.5x difference is massive!
    const omegaSmall = 10.0;
    const vortSmall = 16.0; // makes delta ~ y
    const y2 = 5e-4;
    const d2 = (375.0 * vortSmall * mu * reThetaT * y2) / (rho * speed * speed);
    const fWake2 = Math.exp(-Math.pow(((rho * omegaSmall * y2 * y2) / mu) / 1e5, 2));
    const exact2 = fWake2 * Math.exp(-Math.pow(Math.min(y2 / d2, 20.0), 4));
    const old2 = fWake2 * Math.exp(-Math.pow(Math.min(y2 / (4.5 * d2), 20.0), 4));
    const actual2 = computeFThetaT(rho, mu, speed, omegaSmall, vortSmall, y2, gamma, reThetaT, GAMMA_RETHETA_CONSTANTS);
    expect(actual2).toBeCloseTo(exact2, 12);
    expect(Math.abs(actual2 - old2)).toBeGreaterThan(0.1);
  });

  it('M42C-03 (Audit F3): computeReThetaTEq responds directly to live Tu (does not hardcode 1.0/1.5)', () => {
    const rLowTu = computeReThetaTEq(0.1, -0.05, GAMMA_RETHETA_CONSTANTS);
    const rHighTu = computeReThetaTEq(3.0, -0.05, GAMMA_RETHETA_CONSTANTS);
    expect(rLowTu).not.toBe(rHighTu);
    // Verify negative pressure-gradient sensitivity shrinks exponentially with Tu
    const deltaLowTu = computeReThetaTEq(0.1, -0.05) - computeReThetaTEq(0.1, 0.0);
    const deltaHighTu = computeReThetaTEq(3.0, -0.05) - computeReThetaTEq(3.0, 0.0);
    expect(Math.abs(deltaLowTu)).toBeGreaterThan(Math.abs(deltaHighTu) * 2.0);
  });

  it('M42C-04: SST_K_OMEGA default execution remains deterministic and emits zero transition fields', () => {
    const mesh = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1,
      span: 0.2,
      farFieldRadius: 10,
      numSurfacePoints: 24,
      numNormalLayers: 50,
      numSpanwiseLayers: 1,
      firstCellHeight: 5e-5,
      growthRate: 1.22,
      freestreamSpeedMS: 1,
      angleOfAttackDeg: 0,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5,
      cornerMiterOffset: true,
      geometryVariant: 'CLASSIC_OPEN_TE'
    }).mesh;
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: 1.225, viscosityPaS: 2.041666666666667e-7 });
    const cfg = {
      turbulenceScheme: 'SST_K_OMEGA' as const,
      useTurbulenceModel: true,
      wallTreatment: 'AUTOMATIC_ALL_YPLUS' as const,
      upwindScheme: 'FIRST_ORDER_UPWIND' as const,
      maxIterations: 8
    };
    const r1 = Fvm3DNavierStokesSolver.solve(binding, cfg, { wallTurbulenceIntensity: 0.052 } as any, 0.2, 1.0);
    Fvm3DNavierStokesSolver.solve(binding, { ...cfg, turbulenceScheme: 'GAMMA_RETHETA_SST' } as any, { wallTurbulenceIntensity: 0.052 } as any, 0.2, 1.0);
    const r2 = Fvm3DNavierStokesSolver.solve(binding, cfg, { wallTurbulenceIntensity: 0.052 } as any, 0.2, 1.0);

    expect(r1.turbulence!.gamma).toBeUndefined();
    expect(r2.monitors.dragCoefficientCd).toBe(r1.monitors.dragCoefficientCd);
    expect(r2.monitors.liftCoefficientCl).toBe(r1.monitors.liftCoefficientCl);
    expect(r2.turbulence!.k).toEqual(r1.turbulence!.k);
    expect(r2.turbulence!.omega).toEqual(r1.turbulence!.omega);
  });

  it('M42C-05: baseline manifests (M040/M041/M042), protected files, and M41-06 historical test remain untouched', () => {
    const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'm042c_evidence/M042-C_BASELINE_MANIFEST.json'), 'utf8'));
    expect(sha('M040_SHA256_MANIFEST.json')).toBe(base.m040ManifestSha256);
    expect(sha('M041_SHA256_MANIFEST.json')).toBe(base.m041ManifestSha256);
    expect(sha('M042_SHA256_MANIFEST.json')).toBe(base.m042ManifestFileSha256);
    expect(sha('M042_FORENSIC_VERIFICATION_REPORT.md')).toBe(base.m042ForensicReportSha256);
    expect(sha('M042_M41_06_SUPERSESSION_RECORD.json')).toBe(base.m041SupersessionRecordSha256);
    expect(sha('src/engine/validation/__tests__/Phase4Mission041UncertaintyQuantification.test.ts')).toBe(base.m041HistoricalTestSha256);
    const sup = JSON.parse(fs.readFileSync(path.join(ROOT, 'M042_M41_06_SUPERSESSION_RECORD.json'), 'utf8'));
    expect(sup.protectedFrozenFilesUnchanged.length).toBe(5);
    for (const f of sup.protectedFrozenFilesUnchanged) {
      expect(f.unchanged).toBe(true);
      expect(sha(f.path)).toBe(f.postM042Sha256);
    }
    for (const f of base.protectedFrozenFiles) {
      expect(f.ok).toBe(true);
    }
  });
});
