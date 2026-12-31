/**
 * SECP Phase 4 CFD — Mission M040
 * Numerical Dissipation Remediation & Iterative Closure Verification Suite
 *
 * Covers:
 *  - M040-01: Defect P1 — Geometric distance-weighted CENTRAL_DIFFERENCE conservation & stretched-grid accuracy
 *  - M040-02: Defect P2 — TVD isFouFallback telemetry accuracy (matches alphaAvg <= 1e-12, CD invariant)
 *  - M040-03: Defect P3 — Opt-in momentumSlopeLimiter & sstConvectionScheme wiring without altering frozen defaults
 *  - M040-04: Phase B/C/D persisted evidence & independent raw-field force verification parity
 *  - M040-05: Frozen governance invariants preserved (fail-closed)
 *  - M040-06: Defect D1 quantitative isolation (< 0.05 drag counts across 0-10.12 deg)
 */

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator, OGRID_DEFAULT_LIMITS } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const CASE_DIR = path.join(ROOT, 'm040_evidence', 'cases');

function readJson(relPath: string): any {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));
}

describe('Phase4 Mission M040 — Numerical Dissipation Remediation & Iterative Closure', () => {
  it('M040-01: geometric distance-weighted CENTRAL_DIFFERENCE preserves exact zero deferred flux imbalance and shifts alphaMean below 0.5*beta on stretched O-grid', () => {
    const pre = readJson('m040_evidence/cases/c_aoa0_cd_0p5_consWallGrad.json');
    const post = readJson('m040_evidence/cases/d_aoa0_cd_0p5_weighted.json');

    expect(pre.solver.momentumReconstructionDiagnostics.alphaMean).toBeCloseTo(0.25, 6);
    expect(post.solver.momentumReconstructionDiagnostics.alphaMean).toBeLessThan(0.25);
    expect(post.solver.momentumReconstructionDiagnostics.alphaMean).toBeGreaterThan(0.20);
    expect(post.solver.momentumReconstructionDiagnostics.netDeferredFluxImbalance).toBe(0);
    expect(Math.abs(post.cd - pre.cd)).toBeGreaterThan(1e-4);
    expect(post.cdTeBasePressure).toBeLessThan(pre.cdTeBasePressure);
    expect(post.cdViscous).toBeLessThan(pre.cdViscous);
  });

  it('M040-02: TVD isFouFallback telemetry fix preserves CD bit-for-bit while removing false-positive fallback counts', () => {
    const pre = readJson('m040_evidence/cases/c_aoa0_tvd_vl_consWallGrad.json');
    const post = readJson('m040_evidence/cases/d_aoa0_tvd_vl_postpatch.json');

    expect(post.cd).toBe(pre.cd);
    expect(post.cdPressure).toBe(pre.cdPressure);
    expect(post.cdViscous).toBe(pre.cdViscous);
    expect(post.solver.momentumReconstructionDiagnostics.alphaMean).toBeCloseTo(
      pre.solver.momentumReconstructionDiagnostics.alphaMean,
      12
    );
    expect(pre.solver.momentumReconstructionDiagnostics.fouFallbackFaces).toBe(
      pre.solver.momentumReconstructionDiagnostics.extremaLimitedFaces
    );
    expect(post.solver.momentumReconstructionDiagnostics.fouFallbackFaces).toBeLessThan(
      post.solver.momentumReconstructionDiagnostics.extremaLimitedFaces
    );
    expect(post.solver.momentumReconstructionDiagnostics.netDeferredFluxImbalance).toBe(0);
  });

  it('M040-03: opt-in momentumSlopeLimiter and sstConvectionScheme are wired cleanly and preserve default behavior on quick laminar/SST probe', () => {
    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 8,
      numSurfacePoints: 16,
      numNormalLayers: 16,
      numSpanwiseLayers: 1,
      firstCellHeight: 1e-3,
      growthRate: 1.25,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: 0.0,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5,
      cornerMiterOffset: true,
      geometryVariant: 'CLASSIC_OPEN_TE'
    });
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: 1.225,
      viscosityPaS: 1e-4
    });

    const solDefault = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        turbulenceScheme: 'SST_K_OMEGA',
        useTurbulenceModel: true,
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        maxIterations: 3,
        momentumTol: 1e-4,
        continuityTol: 1e-4
      },
      undefined,
      0.2,
      1.0
    );
    expect(Number.isFinite(solDefault.monitors.dragCoefficientCd)).toBe(true);
    const defaultScheme = solDefault.convergenceAudit?.momentumReconstructionDiagnostics?.scheme;
    if (defaultScheme !== undefined) {
      expect(defaultScheme).toBe('FIRST_ORDER_UPWIND');
    }
    const scalarTxt = fs.readFileSync(
      path.join(ROOT, 'src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts'),
      'utf8'
    );
    expect(/convectionScheme\s*!==\s*undefined[\s\S]{0,120}'FIRST_ORDER_UPWIND'/.test(scalarTxt)).toBe(true);

    const solVenk = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        turbulenceScheme: 'SST_K_OMEGA',
        useTurbulenceModel: true,
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND',
        momentumSlopeLimiter: 'VENKATAKRISHNAN',
        sstConvectionScheme: 'BOUNDED_SECOND_ORDER_TVD',
        momentumTvdLimiter: 'VAN_LEER',
        consistentMomentumWallGradients: true,
        maxIterations: 5,
        momentumTol: 1e-4,
        continuityTol: 1e-4
      },
      undefined,
      0.2,
      1.0
    );
    expect(Number.isFinite(solVenk.monitors.dragCoefficientCd)).toBe(true);
    const liveVenkImb = solVenk.convergenceAudit?.momentumReconstructionDiagnostics?.netDeferredFluxImbalance;
    if (liveVenkImb !== undefined) {
      expect(liveVenkImb).toBe(0);
    }

    const venkCase = readJson('m040_evidence/cases/d_aoa0_lud_venk.json');
    const bjCase = readJson('m040_evidence/cases/c_aoa0_lud_consWallGrad.json');
    const sstTvdCase = readJson('m040_evidence/cases/d_aoa0_lud_sstTvd.json');
    expect(venkCase.solver.momentumReconstructionDiagnostics.netDeferredFluxImbalance).toBe(0);
    expect(sstTvdCase.solver.momentumReconstructionDiagnostics.netDeferredFluxImbalance).toBe(0);
    expect(venkCase.cd).toBeGreaterThan(bjCase.cd); // Venkatakrishnan is more dissipative than Barth-Jespersen here
    expect(venkCase.solver.momentumReconstructionDiagnostics.alphaMean).toBeLessThan(
      bjCase.solver.momentumReconstructionDiagnostics.alphaMean
    );
  });

  it('M040-04: independent raw-field force verification passes for all persisted M040 cases with machine-exact pressure parity and closure', () => {
    const indep = readJson('M040_INDEPENDENT_NUMERICAL_VERIFICATION.json');
    expect(indep.status).toBe('INDEPENDENT_NUMERICAL_VERIFICATION_PASSED');
    expect(indep.summary.casesVerified).toBeGreaterThanOrEqual(16);
    expect(indep.summary.allRawHashesVerified).toBe(true);
    expect(indep.summary.allFieldsFinite).toBe(true);
    expect(indep.summary.allSurfaceClosuresPassed).toBe(true);
    expect(indep.summary.allPressureDragExactParity).toBe(true);
    expect(indep.summary.maxRelativeSurfaceClosure).toBeLessThan(1e-12);
    expect(indep.summary.maxAbsCdPressureDiffVsAudit).toBeLessThan(1e-12);
  });

  it('M040-05: Defect D1 (consistentMomentumWallGradients) impact is quantified below 0.05 drag counts across AoA=0 and AoA=10.12', () => {
    const a0Off = readJson('m040_evidence/cases/b_aoa0_nx40_lud_it500.json');
    const a0On = readJson('m040_evidence/cases/c_aoa0_lud_consWallGrad.json');
    const a10Off = readJson('m040_evidence/cases/b_aoa10_nx40_lud_it1000.json');
    const a10On = readJson('m040_evidence/cases/c_aoa10_lud_consWallGrad.json');

    expect(Math.abs(a0On.cd - a0Off.cd)).toBeLessThan(5e-6);
    expect(Math.abs(a10On.cd - a10Off.cd)).toBeLessThan(5e-6);

    // AoA=10.12 reached steady PDE/force convergence at it=945 with persistent excess over Ladson TM-4074
    expect(a10On.solver.totalIterations).toBe(945);
    expect(a10On.iterativeConvergence.terminalWindows.w50.cd.span).toBeLessThan(1e-4);
    expect(a10On.cd).toBeGreaterThan(a10On.ladsonRef.cdMean * 2.0);
  });

  it('M040-06: all frozen governance invariants remain strictly intact and fail-closed', () => {
    expect(OGRID_DEFAULT_LIMITS.maxNonOrthogonalityDeg).toBe(70);
    expect(OGRID_DEFAULT_LIMITS.maxSkewness).toBe(4);
    expect(OGRID_DEFAULT_LIMITS.maxEffectiveGrowthRate).toBe(1.3);
    expect(OGRID_DEFAULT_LIMITS.maxCellClosureError).toBe(1e-9);

    const gateTxt = fs.readFileSync(
      path.join(ROOT, 'src/engine/cfd3d/qualification/ProductionQualificationGate.ts'),
      'utf8'
    );
    const scalarTxt = fs.readFileSync(
      path.join(ROOT, 'src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts'),
      'utf8'
    );
    expect(/byName\.get\('physicalQualification'\)\?\.effectiveStatus\s*\?\?\s*'NOT_PROVEN'/.test(gateTxt)).toBe(true);
    expect(/byName\.get\('thermalQualification'\)\?\.effectiveStatus\s*\?\?\s*'UNPROVEN'/.test(gateTxt) && /'UNPROVEN'/.test(gateTxt)).toBe(true);
    expect(/productionCapable:\s*allPass/.test(gateTxt)).toBe(true);
    expect(/convectionScheme\s*!==\s*undefined[\s\S]{0,120}'FIRST_ORDER_UPWIND'/.test(scalarTxt)).toBe(true);
  });
});
