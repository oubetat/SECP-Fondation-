/**
 * SECP Phase 4 — NACA 0012 Root Cause & BFS Reference Normalization Tests
 * Mission: SECP-PHASE4-CFD-NACA0012-ROOT-CAUSE-AND-BFS-REFERENCE-NORMALIZATION-001
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Naca0012SstBenchmark } from '../../cfd3d/benchmarks/Naca0012SstBenchmark';
import { BackwardFacingStepBenchmark } from '../../cfd3d/benchmarks/BackwardFacingStepBenchmark';
import {
  DRIVER_SEEGMILLER_1985_BFS,
  LADSON_1988_NACA0012
} from '../../benchmark/cfd/AuthoritativeReferenceData';

describe('SECP-PHASE4-CFD-NACA0012-ROOT-CAUSE-AND-BFS-REFERENCE-NORMALIZATION-001', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('NACA-P0-1: AirfoilMeshGenerator applies explicit AoA and freestream speed with zero FARFIELD faces', () => {
    const aoaDeg = 10.0;
    const uInf = 1.0;
    const aoaRad = (aoaDeg * Math.PI) / 180;
    const expectedUx = uInf * Math.cos(aoaRad);
    const expectedUy = uInf * Math.sin(aoaRad);

    const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 10.0,
      numSurfacePoints: 36,
      numNormalLayers: 24,
      numSpanwiseLayers: 1,
      firstCellHeight: 1e-3,
      growthRate: 1.15,
      freestreamSpeedMS: uInf,
      angleOfAttackDeg: aoaDeg
    });

    const farfieldFaces = mesh.faces.filter(f => f.boundaryType === 'FARFIELD');
    const inletFaces = mesh.faces.filter(f => f.boundaryType === 'INLET');
    const outletFaces = mesh.faces.filter(f => f.boundaryType === 'OUTLET');

    expect(farfieldFaces.length).toBe(0);
    expect(inletFaces.length).toBeGreaterThan(0);
    expect(outletFaces.length).toBeGreaterThan(0);
    expect(report.freestream.speedMS).toBe(uInf);
    expect(report.freestream.angleOfAttackDeg).toBe(aoaDeg);

    for (const f of inletFaces) {
      expect(Math.abs((f.u_bc ?? NaN) - expectedUx)).toBeLessThan(1e-12);
      expect(Math.abs((f.v_bc ?? NaN) - expectedUy)).toBeLessThan(1e-12);
      expect(f.w_bc ?? 0).toBe(0);
    }
  });

  it('NACA-P0-2: Independent analytical force-projection, closure & dynamic-pressure scaling checks', () => {
    const chord = 1.0;
    const span = 0.2;
    const aoaDeg = 10.0;
    const aoaRad = (aoaDeg * Math.PI) / 180;
    const cosA = Math.cos(aoaRad);
    const sinA = Math.sin(aoaRad);
    const rho = 1.225;

    // 1. Uniform pressure on closed airfoil surface yields zero net force
    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord,
      span,
      farFieldRadius: 10.0,
      numSurfacePoints: 36,
      numNormalLayers: 16,
      numSpanwiseLayers: 1,
      firstCellHeight: 1e-3,
      growthRate: 1.15,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: aoaDeg
    });

    const pConst = 1234.5;
    let sumFx = 0;
    let sumFy = 0;
    let sumFz = 0;
    for (const f of mesh.faces) {
      if (f.boundaryType === 'WALL') {
        sumFx += pConst * f.normal.x * f.area;
        sumFy += pConst * f.normal.y * f.area;
        sumFz += pConst * f.normal.z * f.area;
      }
    }
    expect(Math.abs(sumFx)).toBeLessThan(1e-12);
    expect(Math.abs(sumFy)).toBeLessThan(1e-12);
    expect(Math.abs(sumFz)).toBeLessThan(1e-12);

    // 2. Synthetic body->wind axis rotation preserves norm and is exactly invertible
    const fx = 2.0;
    const fy = 10.0;
    const drag = fx * cosA + fy * sinA;
    const lift = -fx * sinA + fy * cosA;
    expect(Math.abs(Math.hypot(drag, lift) - Math.hypot(fx, fy))).toBeLessThan(1e-14);
    expect(Math.abs(drag * cosA - lift * sinA - fx)).toBeLessThan(1e-14);
    expect(Math.abs(drag * sinA + lift * cosA - fy)).toBeLessThan(1e-14);

    // 3. Root-cause proof: U_inlet=10 normalized by U_ref=1 inflates q_inf by 100x
    const qInlet10 = 0.5 * rho * 10.0 * 10.0;
    const qRef1 = 0.5 * rho * 1.0 * 1.0;
    expect(qInlet10 / qRef1).toBeCloseTo(100.0, 12);
  });

  it('NACA-P0-3: Naca0012SstBenchmark source contract removes dead FARFIELD loop and fails closed on CD', () => {
    const src = readFileSync(resolve('src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts'), 'utf8');
    expect(src).toContain('generateOGridWithReport');
    expect(src).toContain('freestreamSpeedMS: Uinf');
    expect(src).toContain('angleOfAttackDeg: options.aoa');
    expect(src).toContain('NACA0012_BC_INVALID');
    expect(src).toContain('NACA0012_AOA_MISMATCH');
    expect(src).toContain('NACA0012_UINF_MISMATCH');
    expect(src).toContain("upwindScheme: 'FIRST_ORDER_UPWIND'");
    expect(src).toContain('LADSON_1988_NACA0012.referenceCd');
    expect(src).toContain('dnsQualified: false');
    expect(src).not.toContain("if (f.boundaryType === 'FARFIELD') {\n        const dx");
  });

  it('NACA-P1-1: Live fixed-BC NACA 0012 run restores positive CL ~0.9 and removes 100x CD inflation while staying NOT_PROVEN', async () => {
    const report = await Naca0012SstBenchmark.run({
      nx: 24,
      ny: 16,
      aoa: 10,
      re: 6e6,
      mach: 0.15,
      firstCellHeight: 1e-3,
      maxIterations: 150
    });

    // BC & reference integrity verified live
    expect(report.bcAudit.farfieldCount).toBe(0);
    expect(report.bcAudit.inletCount).toBeGreaterThan(0);
    expect(report.bcAudit.outletCount).toBeGreaterThan(0);
    expect(Math.abs(report.bcAudit.solverAoADeg - 10.0)).toBeLessThan(1e-4);
    expect(Math.abs(report.bcAudit.solverUinfMS - 1.0)).toBeLessThan(1e-6);

    // Smoking-gun bug fixed: no longer CL=-0.0145, CD=4.0003
    expect(report.results.cl).toBeGreaterThan(0.7);
    expect(report.results.cl).toBeLessThan(1.3);
    expect(report.results.cd).toBeGreaterThan(0.0);
    expect(report.results.cd).toBeLessThan(0.5);

    // Wind-axis decomposition self-consistent with solver total CL/CD
    expect(Math.abs(report.forceDecomposition.coefficients.clTotal - report.results.cl)).toBeLessThan(1e-10);
    expect(Math.abs(report.forceDecomposition.coefficients.cdTotal - Math.abs(report.results.cd))).toBeLessThan(1e-10);

    // Physical CD (coarse FOU) still exceeds Ladson 0.0119 by >15% -> honest NOT_PROVEN
    expect(report.referenceComparison.referenceCd).toBe(LADSON_1988_NACA0012.referenceCd);
    expect(report.referenceComparison.cdRelError).toBeGreaterThan(0.15);
    expect(report.verdict).toBe('NOT_PROVEN');
    expect(report.dnsQualified).toBe(false);
  }, 60000);

  it('BFS-P2-1: Driver & Seegmiller (1985) geometry, Re_H, ER, and normalization audit are exact', () => {
    const spec = BackwardFacingStepBenchmark.SPEC;
    const hDownstream = spec.stepHeight + spec.inletHeight;
    const er = hDownstream / spec.inletHeight;
    const rho = 1.225;
    const uInf = 10.0;
    const mu = (rho * uInf * spec.stepHeight) / spec.reynoldsStepHeight;
    const reDhInlet = (rho * uInf * (2 * spec.inletHeight)) / mu;

    expect(spec.stepHeight).toBe(DRIVER_SEEGMILLER_1985_BFS.stepHeightM);
    expect(spec.inletHeight).toBeCloseTo(8 * spec.stepHeight, 12);
    expect(hDownstream).toBeCloseTo(9 * spec.stepHeight, 12);
    expect(er).toBeCloseTo(9 / 8, 12);
    expect(spec.expansionRatio).toBe(1.125);
    expect(spec.upstreamLength).toBeCloseTo(4 * spec.stepHeight, 12);
    expect(spec.downstreamLength).toBeCloseTo(20 * spec.stepHeight, 12);
    expect(spec.reynoldsStepHeight).toBe(36000);
    expect(reDhInlet).toBeCloseTo(576000, 6);
    expect(spec.targetXrOverH).toBe(6.26);
  });

  it('BFS-P2-2: Live BFS run reproduces coarse Xr/H ~0.9457 with valid L-topology and honest NOT_PROVEN verdict', async () => {
    const result = await BackwardFacingStepBenchmark.run({
      nxUpstream: 4,
      nxDownstream: 16,
      nyStep: 2,
      nyInlet: 6,
      maxIterations: 200
    });

    const computedXr = result.verificationResults[0]?.computed;
    expect(typeof computedXr).toBe('number');
    expect(computedXr as number).toBeGreaterThan(0.5);
    expect(computedXr as number).toBeLessThan(2.5);
    expect(result.verificationResults[0]?.targetValue).toBe(6.26);
    expect(result.verificationResults[0]?.passed).toBe(false);
    expect(result.verdict).toBe('NOT_PROVEN');
  }, 60000);
});
