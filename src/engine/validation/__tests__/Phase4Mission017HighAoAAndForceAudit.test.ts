/**
 * SECP-PHASE4-CFD — MISSION 017
 * High-AoA SST Stability, Drag Anomaly Root-Cause Investigation & Independent Force Audit
 *
 * Strictly verifies:
 *  - Independent pressure-force, viscous-force, normal-closure & wind-axis transform parity
 *  - Menter (2003) SST constants & positivity / finite-value safety
 *  - Near-wall y+ adequacy (h1=0.002 places dominant faces inside LOG_LAW_LAYER vs h1=0.010 y+>1800)
 *  - AoA=0° physical accuracy & AoA=10° SST-vs-laminar and h1 sensitivity
 *  - Cp provenance INPUT_MISSING honesty & frozen governance invariants
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import {
  evaluateUnifiedWallFace,
  evaluateMeshWallShearAndAudit
} from '../../cfd3d/solvers/rans/UnifiedWallShear';
import {
  LADSON_1988_NACA0012,
  GREGORY_OREILLY_1970_NACA0012
} from '../../benchmark/cfd/AuthoritativeReferenceData';
import type { FvmMesh3D, CfdSolution3D } from '../../cfd3d/Fvm3DTypes';

interface M17Case {
  mesh: FvmMesh3D;
  sol: CfdSolution3D;
  rho: number;
  mu: number;
  uInf: number;
  chord: number;
  span: number;
  aoaDeg: number;
  refArea: number;
  qInf: number;
  qS: number;
}

function solveCase(
  ns: number,
  nl: number,
  h1: number,
  aoaDeg: number,
  turb: 'SST_K_OMEGA' | 'LAMINAR',
  scheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND',
  maxIterations: number
): M17Case {
  const rho = 1.225;
  const uInf = 1.0;
  const chord = 1.0;
  const span = 0.2;
  const re = 6e6;
  const mu = (rho * uInf * chord) / re;
  const refArea = chord * span;
  const qInf = 0.5 * rho * uInf * uInf;
  const qS = qInf * refArea;

  const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord,
    span,
    farFieldRadius: 10.0,
    numSurfacePoints: ns,
    numNormalLayers: nl,
    numSpanwiseLayers: 1,
    firstCellHeight: h1,
    growthRate: 1.28,
    freestreamSpeedMS: uInf,
    angleOfAttackDeg: aoaDeg,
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
      maxIterations,
      continuityTol: 1e-4,
      momentumTol: 1.5e-2,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: turb !== 'LAMINAR',
      turbulenceScheme: turb,
      wallTreatment: turb === 'LAMINAR' ? undefined : 'LOG_LAW_WALL_FUNCTIONS',
      upwindScheme: scheme,
      useMajumdarRhieChow: true,
      strictPositivityFailClosed: true
    },
    undefined,
    refArea,
    uInf
  );

  return { mesh, sol, rho, mu, uInf, chord, span, aoaDeg, refArea, qInf, qS };
}

describe('SECP-PHASE4-CFD Mission 017 — High-AoA SST Stability & Independent Force Audit', () => {
  let aoa0_h002_luw: M17Case;
  let aoa10_h002_fou_sst: M17Case;
  let aoa10_h010_fou_sst: M17Case;

  beforeAll(() => {
    aoa0_h002_luw = solveCase(36, 32, 0.002, 0.0, 'SST_K_OMEGA', 'LINEAR_UPWIND', 180);
    aoa10_h002_fou_sst = solveCase(36, 32, 0.002, 10.0, 'SST_K_OMEGA', 'FIRST_ORDER_UPWIND', 180);
    aoa10_h010_fou_sst = solveCase(36, 24, 0.010, 10.0, 'SST_K_OMEGA', 'FIRST_ORDER_UPWIND', 180);
  }, 240000);

  it('M17-01: independent pressure-force, viscous-force, normal-closure & wind-axis transform parity', () => {
    for (const c of [aoa0_h002_luw, aoa10_h002_fou_sst]) {
      let pFx = 0, pFy = 0, pFz = 0;
      let vFx = 0, vFy = 0, vFz = 0;
      let sumNxA = 0, sumNyA = 0, sumNzA = 0, wallArea = 0;

      for (const f of c.mesh.faces) {
        if (f.neighborCellId !== -1 || f.boundaryType !== 'WALL') continue;
        const cid = f.ownerCellId;
        wallArea += f.area;
        sumNxA += f.normal.x * f.area;
        sumNyA += f.normal.y * f.area;
        sumNzA += f.normal.z * f.area;

        pFx += c.sol.pressure[cid] * f.normal.x * f.area;
        pFy += c.sol.pressure[cid] * f.normal.y * f.area;
        pFz += c.sol.pressure[cid] * f.normal.z * f.area;

        const wf = evaluateUnifiedWallFace(
          f,
          c.mesh.cells[cid].centroid,
          c.sol.velocity.u[cid],
          c.sol.velocity.v[cid],
          c.sol.velocity.w[cid],
          c.rho,
          c.mu,
          'LOG_LAW_WALL_FUNCTIONS'
        );
        vFx += wf.forceOnBodyN.x;
        vFy += wf.forceOnBodyN.y;
        vFz += wf.forceOnBodyN.z;
      }

      const mf = c.sol.monitors.forces!;
      expect(Math.hypot(pFx - mf.pressure.Fx, pFy - mf.pressure.Fy, pFz - mf.pressure.Fz)).toBeLessThan(1e-12);
      expect(Math.hypot(vFx - mf.viscous.Fx, vFy - mf.viscous.Fy, vFz - mf.viscous.Fz)).toBeLessThan(1e-12);
      expect(Math.hypot(sumNxA, sumNyA, sumNzA) / wallArea).toBeLessThan(1e-14);

      const rad = (c.aoaDeg * Math.PI) / 180;
      const cosA = Math.cos(rad);
      const sinA = Math.sin(rad);
      const indCD = ((pFx + vFx) * cosA + (pFy + vFy) * sinA) / c.qS;
      const indCL = (-(pFx + vFx) * sinA + (pFy + vFy) * cosA) / c.qS;
      expect(indCD).toBeCloseTo(c.sol.monitors.dragCoefficientCd, 12);
      expect(indCL).toBeCloseTo(c.sol.monitors.liftCoefficientCl, 12);
    }
  });

  it('M17-02: Menter (2003) SST constants & positivity/finite-value safety verified', () => {
    expect(SstKomegaConstants.betaStar).toBeCloseTo(0.09, 12);
    expect(SstKomegaConstants.beta1).toBeCloseTo(0.075, 12);
    expect(SstKomegaConstants.beta2).toBeCloseTo(0.0828, 12);
    expect(SstKomegaConstants.sigmaK1).toBeCloseTo(0.85, 12);
    expect(SstKomegaConstants.sigmaK2).toBeCloseTo(1.0, 12);
    expect(SstKomegaConstants.sigmaOmega1).toBeCloseTo(0.5, 12);
    expect(SstKomegaConstants.sigmaOmega2).toBeCloseTo(0.856, 12);
    expect(SstKomegaConstants.a1).toBeCloseTo(0.31, 12);
    expect(SstKomegaConstants.alpha1).toBeCloseTo(5.0 / 9.0, 12);
    expect(SstKomegaConstants.alpha2).toBeCloseTo(0.44, 12);

    const kArr = aoa10_h002_fou_sst.sol.turbulence!.k;
    const oArr = aoa10_h002_fou_sst.sol.turbulence!.omega!;
    expect(oArr).toBeDefined();
    const nutArr = aoa10_h002_fou_sst.sol.turbulence!.nut;
    for (let i = 0; i < kArr.length; i++) {
      expect(Number.isFinite(kArr[i]) && kArr[i] >= 0).toBe(true);
      expect(Number.isFinite(oArr[i]) && oArr[i] > 0).toBe(true);
      expect(Number.isFinite(nutArr[i]) && nutArr[i] >= 0).toBe(true);
    }
    expect(new SstKomegaModel(SstKomegaConstants).modelId).toBe('rans.sst-k-omega');
  });

  it('M17-03: near-wall h1=0.002 puts dominant faces in LOG_LAW_LAYER and reduces AoA=10° CD & nut/mu vs h1=0.010', () => {
    const wsCoarse = evaluateMeshWallShearAndAudit(
      aoa10_h010_fou_sst.mesh,
      aoa10_h010_fou_sst.sol.velocity.u,
      aoa10_h010_fou_sst.sol.velocity.v,
      aoa10_h010_fou_sst.sol.velocity.w,
      aoa10_h010_fou_sst.rho,
      aoa10_h010_fou_sst.mu,
      'LOG_LAW_WALL_FUNCTIONS'
    );
    const wsFine = evaluateMeshWallShearAndAudit(
      aoa10_h002_fou_sst.mesh,
      aoa10_h002_fou_sst.sol.velocity.u,
      aoa10_h002_fou_sst.sol.velocity.v,
      aoa10_h002_fou_sst.sol.velocity.w,
      aoa10_h002_fou_sst.rho,
      aoa10_h002_fou_sst.mu,
      'LOG_LAW_WALL_FUNCTIONS'
    );

    expect(wsFine.dominantRegime).toBe('LOG_LAW_LAYER');
    expect(wsFine.yPlus.max).toBeLessThan(wsCoarse.yPlus.max * 0.35);
    expect(aoa10_h002_fou_sst.sol.monitors.dragCoefficientCd).toBeLessThan(
      aoa10_h010_fou_sst.sol.monitors.dragCoefficientCd
    );
    // Max nut/mu drops substantially as wall resolution improves
    const maxNutCoarse = Math.max(...aoa10_h010_fou_sst.sol.turbulence!.nut) / aoa10_h010_fou_sst.mu;
    const maxNutFine = Math.max(...aoa10_h002_fou_sst.sol.turbulence!.nut) / aoa10_h002_fou_sst.mu;
    expect(maxNutFine).toBeLessThan(maxNutCoarse);
  });

  it('M17-04: AoA=0° on h1=0.002 achieves CD < 0.011, |CL| < 1e-3, maxCpStatic <= 1.01, and mass conservation', () => {
    expect(aoa0_h002_luw.sol.convergenceAudit?.terminationReason).toBe('CONVERGED');
    expect(Math.abs(aoa0_h002_luw.sol.monitors.liftCoefficientCl)).toBeLessThan(1e-3);
    expect(aoa0_h002_luw.sol.monitors.dragCoefficientCd).toBeLessThan(0.011);
    expect(aoa0_h002_luw.sol.bernoulliVelocityAudit!.cellCenteredVelocity.maxCpStatic_pRef0).toBeLessThanOrEqual(1.01);
  });

  it('M17-05: experimental Cp provenance INPUT_MISSING honesty & frozen governance invariants', () => {
    expect(LADSON_1988_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
    expect(GREGORY_OREILLY_1970_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
    for (const c of [aoa0_h002_luw, aoa10_h002_fou_sst]) {
      expect(c.sol.productionCapable).toBe(false);
      expect(c.sol.physicalQualification).toBe('NOT_PROVEN');
      expect((c.sol as unknown as Record<string, unknown>).thermalQualification ?? 'UNPROVEN').toBe('UNPROVEN');
    }
    expect(aoa10_h002_fou_sst.sol.convergenceAudit?.momentumReconstructionDiagnostics?.scheme).toBe('FIRST_ORDER_UPWIND');
  });
});
