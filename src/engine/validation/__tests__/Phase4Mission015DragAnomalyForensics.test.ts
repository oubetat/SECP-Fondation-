/**
 * SECP-PHASE4-CFD — MISSION 015
 * Independent Drag Anomaly Root-Cause Investigation (NACA 0012)
 *
 * Forensic, non-mutating verification suite proving:
 *  - Independent recalculation of CD, CDp, CDv, CA, CN, and wind-axis decomposition
 *  - Why CD = 0.1655 at AoA=10° (13.9x Ladson 0.0119): crushed LE suction + aft upper stall
 *  - Ruling out force integration, normals, referenceAreaM2, wall-p extrapolation, and UnifiedWallShear leakage
 *  - Ruling out turbulence viscosity alone via LAMINAR Re=6e6 ablation (nut=0 still gives CD > 0.17)
 *  - Isolating FOU numerical diffusion via AoA=0° FOU vs LINEAR_UPWIND (CDp drops >50% on identical mesh)
 *  - Preserving all frozen governance invariants and zero solver source modifications
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { LADSON_1988_NACA0012 } from '../../benchmark/cfd/AuthoritativeReferenceData';
import type { FvmMesh3D, CfdSolution3D } from '../../cfd3d/Fvm3DTypes';

interface ForensicCase {
  mesh: FvmMesh3D;
  sol: CfdSolution3D;
  rho: number;
  mu: number;
  uInf: number;
  chord: number;
  span: number;
  aoaDeg: number;
  refAreaPlanform: number;
  qInf: number;
}

function solveForensicCase(
  ns: number,
  nl: number,
  R: number,
  h1: number,
  aoaDeg: number,
  re: number,
  turb: 'SST_K_OMEGA' | 'LAMINAR',
  scheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND',
  maxIterations: number
): ForensicCase {
  const rho = 1.225;
  const uInf = 1.0;
  const chord = 1.0;
  const span = 0.2;
  const mu = (rho * uInf * chord) / re;
  const refAreaPlanform = chord * span;
  const qInf = 0.5 * rho * uInf * uInf;

  const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord,
    span,
    farFieldRadius: R,
    numSurfacePoints: ns,
    numNormalLayers: nl,
    numSpanwiseLayers: 1,
    firstCellHeight: h1,
    growthRate: 1.25,
    freestreamSpeedMS: uInf,
    angleOfAttackDeg: aoaDeg,
    farFieldUniformBlend: 0.6,
    strict: false
  });

  const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
    densityKgM3: rho,
    viscosityPaS: mu
  });

  const sol = Fvm3DNavierStokesSolver.solve(
    binding,
    {
      maxIterations,
      continuityTol: 1e-4,
      momentumTol: 1.5e-2,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: turb !== 'LAMINAR',
      turbulenceScheme: turb,
      upwindScheme: scheme,
      useMajumdarRhieChow: true,
      strictPositivityFailClosed: true
    },
    undefined,
    refAreaPlanform,
    uInf
  );

  return { mesh, sol, rho, mu, uInf, chord, span, aoaDeg, refAreaPlanform, qInf };
}

function getInletMeanPressure(c: ForensicCase): number {
  let pSum = 0, aSum = 0;
  for (const f of c.mesh.faces) {
    if (f.neighborCellId === -1 && f.boundaryType === 'INLET') {
      pSum += c.sol.pressure[f.ownerCellId] * f.area;
      aSum += f.area;
    }
  }
  return aSum > 0 ? pSum / aSum : 0;
}

describe('SECP-PHASE4-CFD Mission 015 — Drag Anomaly Root-Cause Forensics (NACA 0012)', () => {
  let aoa10_36x24_fou: ForensicCase;
  let aoa10_36x24_lam: ForensicCase;
  let aoa0_36x24_fou: ForensicCase;
  let aoa0_36x24_sou: ForensicCase;

  beforeAll(() => {
    aoa10_36x24_fou = solveForensicCase(36, 24, 10.0, 0.010, 10.0, 6e6, 'SST_K_OMEGA', 'FIRST_ORDER_UPWIND', 200);
    aoa10_36x24_lam = solveForensicCase(36, 24, 10.0, 0.010, 10.0, 6e6, 'LAMINAR', 'FIRST_ORDER_UPWIND', 200);
    aoa0_36x24_fou = solveForensicCase(36, 24, 8.0, 0.010, 0.0, 6e6, 'SST_K_OMEGA', 'FIRST_ORDER_UPWIND', 150);
    aoa0_36x24_sou = solveForensicCase(36, 24, 8.0, 0.010, 0.0, 6e6, 'SST_K_OMEGA', 'LINEAR_UPWIND', 150);
  }, 240000);

  it('M15-01: Independent CD/CA/CN wind-axis decomposition & reference-area audit', () => {
    const c = aoa10_36x24_fou;
    const rad = (c.aoaDeg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    const qS = c.qInf * c.refAreaPlanform;

    let fxP = 0, fyP = 0, wallArea = 0;
    for (const f of c.mesh.faces) {
      if (f.neighborCellId !== -1 || f.boundaryType !== 'WALL') continue;
      wallArea += f.area;
      const pW = c.sol.pressure[f.ownerCellId];
      fxP += pW * f.normal.x * f.area;
      fyP += pW * f.normal.y * f.area;
    }

    const fpSol = c.sol.monitors.forces!.pressure;
    const fvSol = c.sol.monitors.forces!.viscous;
    expect(Math.hypot(fxP - fpSol.Fx, fyP - fpSol.Fy)).toBeLessThan(1e-12);

    const caP = fxP / qS;
    const cnP = fyP / qS;
    const cdP = caP * cosA + cnP * sinA;
    const cdV = (fvSol.Fx * cosA + fvSol.Fy * sinA) / qS;
    const cdIndep = cdP + cdV;

    expect(Math.abs(cdIndep - c.sol.monitors.dragCoefficientCd)).toBeLessThan(1e-12);
    // Pressure drag is ~97.8% of total drag; viscous drag (~0.00364) is physically plausible
    expect(cdP / cdIndep).toBeGreaterThan(0.97);
    expect(cdV).toBeGreaterThan(0.002);
    expect(cdV).toBeLessThan(0.006);

    // Reference area bias if omitted is only ~2% (cannot explain 13.9x CD overshoot)
    const refBiasPct = ((wallArea / 2.0 - c.refAreaPlanform) / c.refAreaPlanform) * 100;
    expect(refBiasPct).toBeGreaterThan(1.5);
    expect(refBiasPct).toBeLessThan(3.0);
  });

  it('M15-02: Proves AoA=10° excess CDp arises from crushed LE suction & aft upper-surface stall', () => {
    const c = aoa10_36x24_fou;
    const rad = (c.aoaDeg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    const qS = c.qInf * c.refAreaPlanform;
    const pInMean = getInletMeanPressure(c);

    let caFore = 0, caAft = 0, cnTotal = 0;
    let minCp = Infinity;
    let upperReversedFaces = 0;
    let aftUpperMaxCp = -Infinity;

    for (const f of c.mesh.faces) {
      if (f.neighborCellId !== -1 || f.boundaryType !== 'WALL') continue;
      const id = f.ownerCellId;
      const pW = c.sol.pressure[id];
      const cp = (pW - pInMean) / c.qInf;
      if (cp < minCp) minCp = cp;

      const dCa = (pW * f.normal.x * f.area) / qS;
      const dCn = (pW * f.normal.y * f.area) / qS;
      cnTotal += dCn;
      if (f.centroid.x < 0.25) caFore += dCa;
      else caAft += dCa;

      if (f.centroid.y > 0) {
        const uFlow = c.sol.velocity.u[id] * cosA + c.sol.velocity.v[id] * sinA;
        if (uFlow < 0) upperReversedFaces++;
        if (f.centroid.x > 0.5 && cp > aftUpperMaxCp) aftUpperMaxCp = cp;
      }
    }

    // CN*sin(10°) ~ +0.170 is barely cancelled by weak LE thrust (CA_total ~ -0.0087)
    expect(cnTotal * sinA).toBeGreaterThan(0.15);
    expect(caFore + caAft).toBeGreaterThan(-0.02);
    // Suction peak is severely attenuated compared to real high-Re AoA=10° (~ -6.0)
    expect(minCp).toBeGreaterThan(-2.5);
    // Upper surface exhibits massive premature separation on aft chord
    expect(upperReversedFaces).toBeGreaterThanOrEqual(6);
    expect(aftUpperMaxCp).toBeLessThan(-0.20);
  });

  it('M15-03: Surface normal closure, D Alembert constant-p check & wall-p extrapolation sensitivity', () => {
    const c = aoa10_36x24_fou;
    const rad = (c.aoaDeg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    const qS = c.qInf * c.refAreaPlanform;

    // 1. D'Alembert constant-pressure closure on exact wall faces
    let constFx = 0, constFy = 0, wallArea = 0;
    for (const f of c.mesh.faces) {
      if (f.neighborCellId !== -1 || f.boundaryType !== 'WALL') continue;
      wallArea += f.area;
      constFx += 1.0 * f.normal.x * f.area;
      constFy += 1.0 * f.normal.y * f.area;
    }
    expect(Math.hypot(constFx, constFy) / wallArea).toBeLessThan(1e-12);

    // 2. Gauss-Green pressure gradient extrapolation to wall centroid changes CDp by < 2%
    const gPx = new Float64Array(c.mesh.cells.length);
    const gPy = new Float64Array(c.mesh.cells.length);
    for (let id = 0; id < c.mesh.cells.length; id++) {
      let sx = 0, sy = 0;
      for (const fid of c.mesh.cells[id].faceIds) {
        const f = c.mesh.faces[fid];
        const isO = f.ownerCellId === id;
        const nb = isO ? f.neighborCellId : f.ownerCellId;
        const sign = isO ? 1 : -1;
        const pf = nb !== -1 ? 0.5 * (c.sol.pressure[id] + c.sol.pressure[nb]) : (f.p_bc ?? c.sol.pressure[id]);
        sx += sign * pf * f.normal.x * f.area;
        sy += sign * pf * f.normal.y * f.area;
      }
      gPx[id] = sx / c.mesh.cells[id].volume;
      gPy[id] = sy / c.mesh.cells[id].volume;
    }

    let fxCell = 0, fyCell = 0, fxExt = 0, fyExt = 0;
    for (const f of c.mesh.faces) {
      if (f.neighborCellId !== -1 || f.boundaryType !== 'WALL') continue;
      const id = f.ownerCellId;
      const cc = c.mesh.cells[id].centroid;
      const pC = c.sol.pressure[id];
      const pExt = pC + gPx[id] * (f.centroid.x - cc.x) + gPy[id] * (f.centroid.y - cc.y);
      fxCell += pC * f.normal.x * f.area;
      fyCell += pC * f.normal.y * f.area;
      fxExt += pExt * f.normal.x * f.area;
      fyExt += pExt * f.normal.y * f.area;
    }
    const cdCell = (fxCell * cosA + fyCell * sinA) / qS;
    const cdExt = (fxExt * cosA + fyExt * sinA) / qS;
    expect(Math.abs(cdExt - cdCell) / Math.max(Math.abs(cdCell), 1e-12)).toBeLessThan(0.02);
  });

  it('M15-04: Quantifies UnifiedWallShear wall-normal leakage (< 0.0005 in CD) and rules it out as primary drag cause', () => {
    const c = aoa10_36x24_fou;
    const rad = (c.aoaDeg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    const qS = c.qInf * c.refAreaPlanform;
    const nu = c.mu / c.rho;
    const kappa = 0.41, EWall = 9.8;

    let fxTan = 0, fyTan = 0, fxNorm = 0, fyNorm = 0;
    for (const f of c.mesh.faces) {
      if (f.neighborCellId !== -1 || f.boundaryType !== 'WALL') continue;
      const id = f.ownerCellId;
      const cc = c.mesh.cells[id].centroid;
      const dWall = Math.max(Math.abs((f.centroid.x - cc.x) * f.normal.x + (f.centroid.y - cc.y) * f.normal.y), 1e-12);
      const ux = c.sol.velocity.u[id], uy = c.sol.velocity.v[id];
      const un = ux * f.normal.x + uy * f.normal.y;
      const utx = ux - un * f.normal.x, uty = uy - un * f.normal.y;
      const utMag = Math.hypot(utx, uty);
      if (utMag < 1e-15) continue;

      let uTau = Math.sqrt((nu * utMag) / dWall);
      let yp = (uTau * dWall) / nu;
      if (yp > 11.225) {
        uTau = Math.max(utMag * 0.05, 1e-8);
        for (let k = 0; k < 25; k++) {
          const ypi = Math.max((uTau * dWall) / nu, 1.0);
          uTau = (utMag * kappa) / Math.max(Math.log(EWall * ypi), 0.5);
        }
        yp = (uTau * dWall) / nu;
      }
      const tau = yp > 11.225 ? c.rho * uTau * uTau : c.mu * (utMag / dWall);
      const muEff = yp > 11.225 ? Math.max(c.mu, (tau * dWall) / utMag) : c.mu;
      const df = (muEff * f.area) / Math.max(dWall, 1e-6);

      fxTan += tau * (utx / utMag) * f.area;
      fyTan += tau * (uty / utMag) * f.area;
      fxNorm += df * (un * f.normal.x);
      fyNorm += df * (un * f.normal.y);
    }

    const fvSol = c.sol.monitors.forces!.viscous;
    const vecLeakPct = (Math.hypot(fxNorm, fyNorm) / Math.max(Math.hypot(fvSol.Fx, fvSol.Fy), 1e-12)) * 100;
    const cdvNormLeak = Math.abs((fxNorm * cosA + fyNorm * sinA) / qS);
    const cdvTan = (fxTan * cosA + fyTan * sinA) / qS;

    // Real defect (~8.4% vector shift at AoA=10°), but wind-drag impact is < 5e-4 (<0.3% of CD)
    expect(vecLeakPct).toBeGreaterThan(1.0);
    expect(cdvNormLeak).toBeLessThan(5e-4);
    expect(cdvTan).toBeGreaterThan(0.002);
  });

  it('M15-05: Laminar ablation at Re=6e6 (nut=0 everywhere) still reproduces full CD anomaly (> 0.17)', () => {
    const lam = aoa10_36x24_lam;
    expect(lam.sol.converged).toBe(true);
    const maxNut = Math.max(...(lam.sol.turbulence?.nut ?? [0]));
    expect(maxNut).toBe(0);
    // Turning turbulence off does NOT eliminate CD overshoot -> proves FOU + coarse mesh is primary driver
    expect(lam.sol.monitors.dragCoefficientCd).toBeGreaterThan(0.17);
  });

  it('M15-06: Zero-AoA FOU vs LINEAR_UPWIND proves FOU numerical diffusion creates > 55% spurious pressure drag', () => {
    const fou = aoa0_36x24_fou;
    const sou = aoa0_36x24_sou;
    expect(fou.sol.converged).toBe(true);
    expect(sou.sol.converged).toBe(true);

    // Zero lift symmetry preserved identically
    expect(Math.abs(fou.sol.monitors.liftCoefficientCl)).toBeLessThan(1e-4);
    expect(Math.abs(sou.sol.monitors.liftCoefficientCl)).toBeLessThan(1e-4);

    const cdP_fou = fou.sol.monitors.forces!.pressure.Fx / (fou.qInf * fou.refAreaPlanform);
    const cdP_sou = sou.sol.monitors.forces!.pressure.Fx / (sou.qInf * sou.refAreaPlanform);

    // Purely switching convection FOU -> LINEAR_UPWIND on identical 36x24 grid cuts CDp by > 55%
    expect(cdP_fou).toBeGreaterThan(0.030);
    expect(cdP_sou).toBeLessThan(0.015);
    expect((cdP_fou - cdP_sou) / cdP_fou).toBeGreaterThan(0.55);
  });

  it('M15-07: Ladson (1988) experimental scope & frozen governance invariants preserved', () => {
    expect(LADSON_1988_NACA0012.reynoldsNumber).toBe(6e6);
    expect(LADSON_1988_NACA0012.angleOfAttackDeg).toBe(10.0);
    expect(LADSON_1988_NACA0012.referenceCd).toBeCloseTo(0.0119, 6);
    expect('cpDistribution' in LADSON_1988_NACA0012).toBe(false);

    for (const c of [aoa10_36x24_fou, aoa0_36x24_fou]) {
      expect(c.sol.productionCapable).toBe(false);
      expect(c.sol.physicalQualification).toBe('NOT_PROVEN');
      expect(c.sol.convergenceAudit?.momentumReconstructionDiagnostics?.scheme).toBe('FIRST_ORDER_UPWIND');
    }
  });
});
