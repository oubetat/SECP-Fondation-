/**
 * SECP-PHASE4-CFD — MISSION 018
 * NACA0012 Controlled Ablation, Wall-Treatment Compatibility, Force Parity & Governance Tests
 *
 * Zero production source modifications. Strictly verifies:
 *  - M18-01: Single-variable h1 ablation (h1=0.010 -> h1=0.002 with all other params fixed)
 *  - M18-02: Single-variable leading-edge clustering (c=0 -> c=1.5) with all other params fixed
 *  - M18-03: Wall-treatment y+ compatibility (LOG_LAW requires [30,300], LOW_RE requires <=5; NOT universal 1-30)
 *  - M18-04: Independent pressure/viscous/normal-closure/wind-axis force parity
 *  - M18-05: Experimental Cp INPUT_MISSING honesty, AoA=0° convergence & frozen invariants
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import {
  evaluateMeshWallShearAndAudit,
  evaluateUnifiedWallFace,
  isYPlusCompatibleWithMode
} from '../../cfd3d/solvers/rans/UnifiedWallShear';
import {
  LADSON_1988_NACA0012,
  GREGORY_OREILLY_1970_NACA0012
} from '../../benchmark/cfd/AuthoritativeReferenceData';
import type { FvmMesh3D, CfdSolution3D } from '../../cfd3d/Fvm3DTypes';

interface M18Run {
  mesh: FvmMesh3D;
  sol: CfdSolution3D;
  rho: number;
  mu: number;
  aoaDeg: number;
  qS: number;
}

function runControlled(
  ns: number,
  nl: number,
  h1: number,
  c: number,
  aoaDeg: number,
  scheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND',
  maxIterations: number
): M18Run {
  const rho = 1.225;
  const uInf = 1.0;
  const chord = 1.0;
  const span = 0.2;
  const mu = (rho * uInf * chord) / 6e6;
  const refArea = chord * span;
  const qS = 0.5 * rho * uInf * uInf * refArea;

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
    leadingEdgeClusterStrength: c,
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
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      wallTreatment: 'LOG_LAW_WALL_FUNCTIONS',
      upwindScheme: scheme,
      useMajumdarRhieChow: true,
      strictPositivityFailClosed: true
    },
    undefined,
    refArea,
    uInf
  );

  return { mesh, sol, rho, mu, aoaDeg, qS };
}

describe('SECP-PHASE4-CFD Mission 018 — Controlled Validation & Forensics', () => {
  let anchor_h002_c15: M18Run;
  let abl_h010_c15: M18Run;
  let abl_h002_c0: M18Run;
  let aoa0_36x32_luw: M18Run;

  beforeAll(() => {
    anchor_h002_c15 = runControlled(36, 24, 0.002, 1.5, 10.0, 'FIRST_ORDER_UPWIND', 200);
    abl_h010_c15 = runControlled(36, 24, 0.010, 1.5, 10.0, 'FIRST_ORDER_UPWIND', 200);
    abl_h002_c0 = runControlled(36, 24, 0.002, 0.0, 10.0, 'FIRST_ORDER_UPWIND', 200);
    aoa0_36x32_luw = runControlled(36, 32, 0.002, 1.5, 0.0, 'LINEAR_UPWIND', 200);
  }, 300000);

  it('M18-01: isolating h1 (0.010 -> 0.002, all else fixed) reproduces converged CD reduction', () => {
    expect(anchor_h002_c15.sol.converged).toBe(true);
    expect(abl_h010_c15.sol.converged).toBe(true);
    expect(anchor_h002_c15.sol.monitors.dragCoefficientCd).toBeCloseTo(0.11803, 3);
    expect(abl_h010_c15.sol.monitors.dragCoefficientCd).toBeCloseTo(0.13980, 3);
    expect(anchor_h002_c15.sol.monitors.dragCoefficientCd).toBeLessThan(
      abl_h010_c15.sol.monitors.dragCoefficientCd
    );
  });

  it('M18-02: isolating LE clustering (c=0.0 -> c=1.5, all else fixed) reproduces converged CD reduction', () => {
    expect(abl_h002_c0.sol.converged).toBe(true);
    expect(abl_h002_c0.sol.monitors.dragCoefficientCd).toBeCloseTo(0.15836, 3);
    expect(anchor_h002_c15.sol.monitors.dragCoefficientCd).toBeLessThan(
      abl_h002_c0.sol.monitors.dragCoefficientCd - 0.03
    );
  });

  it('M18-03: enforces mode-specific y+ validity (rejects universal 1-30 buffer assumption)', () => {
    // Buffer region y+=15 is incompatible with BOTH WALL_RESOLVED_LOW_RE and LOG_LAW_WALL_FUNCTIONS
    expect(isYPlusCompatibleWithMode('WALL_RESOLVED_LOW_RE', 1.0)).toBe(true);
    expect(isYPlusCompatibleWithMode('WALL_RESOLVED_LOW_RE', 15.0)).toBe(false);
    expect(isYPlusCompatibleWithMode('LOG_LAW_WALL_FUNCTIONS', 15.0)).toBe(false);
    expect(isYPlusCompatibleWithMode('LOG_LAW_WALL_FUNCTIONS', 100.0)).toBe(true);
    expect(isYPlusCompatibleWithMode('LOG_LAW_WALL_FUNCTIONS', 450.0)).toBe(false);

    const audit = evaluateMeshWallShearAndAudit(
      anchor_h002_c15.mesh,
      anchor_h002_c15.sol.velocity.u,
      anchor_h002_c15.sol.velocity.v,
      anchor_h002_c15.sol.velocity.w,
      anchor_h002_c15.rho,
      anchor_h002_c15.mu,
      'LOG_LAW_WALL_FUNCTIONS'
    );
    // Honest fail-closed compatibility flag: some faces lie outside [30, 300]
    expect(audit.wallTreatmentEvidence.compatible).toBe(false);
    expect(audit.incompatibleWallFaces).toBeGreaterThan(0);
  });

  it('M18-04: independent pressure/viscous/normal-closure/wind-axis force parity holds to machine precision', () => {
    for (const c of [anchor_h002_c15, aoa0_36x32_luw]) {
      let pFx = 0, pFy = 0, vFx = 0, vFy = 0;
      let nxSum = 0, nySum = 0, areaSum = 0;
      for (const f of c.mesh.faces) {
        if (f.neighborCellId !== -1 || f.boundaryType !== 'WALL') continue;
        const cid = f.ownerCellId;
        areaSum += f.area;
        nxSum += f.normal.x * f.area;
        nySum += f.normal.y * f.area;
        pFx += c.sol.pressure[cid] * f.normal.x * f.area;
        pFy += c.sol.pressure[cid] * f.normal.y * f.area;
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
      }
      const mf = c.sol.monitors.forces!;
      expect(Math.hypot(pFx - mf.pressure.Fx, pFy - mf.pressure.Fy)).toBeLessThan(1e-12);
      expect(Math.hypot(vFx - mf.viscous.Fx, vFy - mf.viscous.Fy)).toBeLessThan(1e-12);
      expect(Math.hypot(nxSum, nySum) / areaSum).toBeLessThan(1e-14);
      const rad = (c.aoaDeg * Math.PI) / 180;
      const indCD = ((pFx + vFx) * Math.cos(rad) + (pFy + vFy) * Math.sin(rad)) / c.qS;
      expect(indCD).toBeCloseTo(c.sol.monitors.dragCoefficientCd, 12);
    }
  });

  it('M18-05: reproduces AoA=0° baseline, preserves INPUT_MISSING Cp provenance & frozen invariants', () => {
    expect(aoa0_36x32_luw.sol.convergenceAudit?.terminationReason).toBe('CONVERGED');
    expect(aoa0_36x32_luw.sol.monitors.dragCoefficientCd).toBeCloseTo(0.00946, 4);
    expect(Math.abs(aoa0_36x32_luw.sol.monitors.liftCoefficientCl)).toBeLessThan(1e-3);
    expect(LADSON_1988_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
    expect(GREGORY_OREILLY_1970_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
    for (const c of [anchor_h002_c15, aoa0_36x32_luw]) {
      expect(c.sol.productionCapable).toBe(false);
      expect(c.sol.physicalQualification).toBe('NOT_PROVEN');
      expect((c.sol as unknown as Record<string, unknown>).thermalQualification ?? 'UNPROVEN').toBe('UNPROVEN');
    }
    expect(anchor_h002_c15.sol.convergenceAudit?.momentumReconstructionDiagnostics?.scheme).toBe('FIRST_ORDER_UPWIND');
  });
});
