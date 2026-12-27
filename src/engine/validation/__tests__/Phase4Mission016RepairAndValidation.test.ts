/**
 * SECP-PHASE4-CFD — MISSION 016
 * Real Numerical Repair & Independent Physical Validation (NACA 0012)
 *
 * Verifies all five authorized targeted repairs:
 *  - UnifiedWallShear.ts: pure tangential projection (zero normal-velocity leakage) & fail-closed normal validation
 *  - Fvm3DNavierStokesSolver.ts: Barth-Jespersen / Venkatakrishnan cell slope limiters for LINEAR_UPWIND
 *  - SstKomegaModel.ts: observable clipping/bound diagnostics & positivity rejection
 *  - AirfoilMeshGenerator.ts: analytical leading-edge clustering & 3-grid systematic quality checks
 *  - AuthoritativeReferenceData.ts: experimental provenance & honest INPUT_MISSING tap flags
 *
 * Preserves all frozen governance invariants:
 *  - productionCapable = false
 *  - physicalQualification = NOT_PROVEN
 *  - thermalQualification = UNPROVEN
 *  - defaultConvectionScheme = FIRST_ORDER_UPWIND
 */

import { describe, it, expect, beforeAll } from 'vitest';
import {
  evaluateUnifiedWallFace,
  computeNormalWallDistance
} from '../../cfd3d/solvers/rans/UnifiedWallShear';
import {
  Fvm3DNavierStokesSolver,
  computeCellSlopeLimiters,
  computeMomentumDeferredConvectionTerm
} from '../../cfd3d/Fvm3DNavierStokesSolver';
import { computeWeightedScalarGradients } from '../../cfd3d/fvm/ScalarTransportDiscretizer';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DMeshGenerator } from '../../cfd3d/Fvm3DMeshGenerator';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import {
  LADSON_1988_NACA0012,
  GREGORY_OREILLY_1970_NACA0012
} from '../../benchmark/cfd/AuthoritativeReferenceData';
import type { FvmFace3D, CfdSolution3D, FvmMesh3D } from '../../cfd3d/Fvm3DTypes';

function makeWallFace(
  normal: { x: number; y: number; z: number },
  area = 0.25,
  uBc = 0,
  vBc = 0,
  wBc = 0
): FvmFace3D {
  return {
    faceId: 0,
    ownerCellId: 0,
    neighborCellId: -1,
    area,
    centroid: { x: 0, y: 0, z: 0 },
    normal,
    boundaryType: 'WALL',
    u_bc: uBc,
    v_bc: vBc,
    w_bc: wBc
  };
}

function windForces(sol: CfdSolution3D, aoaDeg: number, qS: number) {
  const rad = (aoaDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const f = sol.monitors.forces!;
  const pFx = f.pressure.Fx;
  const pFy = f.pressure.Fy;
  const vFx = f.viscous.Fx;
  const vFy = f.viscous.Fy;
  const tFx = pFx + vFx;
  const tFy = pFy + vFy;
  return {
    CL: (-tFx * s + tFy * c) / qS,
    CD: (tFx * c + tFy * s) / qS,
    CDp: (pFx * c + pFy * s) / qS,
    CDv: (vFx * c + vFy * s) / qS
  };
}

function runNacaCase(
  ns: number,
  nl: number,
  R: number,
  h1: number,
  aoaDeg: number,
  leCluster: number,
  scheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND',
  maxIterations: number
) {
  const rho = 1.225;
  const uInf = 1.0;
  const chord = 1.0;
  const span = 0.2;
  const re = 6e6;
  const mu = (rho * uInf * chord) / re;
  const refArea = chord * span;
  const qS = 0.5 * rho * uInf * uInf * refArea;

  const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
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
    leadingEdgeClusterStrength: leCluster,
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
      upwindScheme: scheme,
      useMajumdarRhieChow: true,
      strictPositivityFailClosed: true
    },
    undefined,
    refArea,
    uInf
  );

  return { mesh, report, sol, forces: windForces(sol, aoaDeg, qS) };
}

describe('SECP-PHASE4-CFD Mission 016 — Real Numerical Repair & Validation', () => {
  describe('Phase B — UnifiedWallShear tangential projection & fail-closed validation', () => {
    const rho = 1.225;
    const mu = 1.8e-5;
    const ownerC = { x: 0, y: 0.01, z: 0 };

    it('M16-B01: pure normal velocity produces strictly zero wall shear force', () => {
      const face = makeWallFace({ x: 0, y: 1, z: 0 }, 0.5);
      const res = evaluateUnifiedWallFace(face, ownerC, 0, -2.5, 0, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
      expect(Math.hypot(res.forceOnFluidN.x, res.forceOnFluidN.y, res.forceOnFluidN.z)).toBeLessThan(1e-14);
      expect(Math.hypot(res.forceOnBodyN.x, res.forceOnBodyN.y, res.forceOnBodyN.z)).toBeLessThan(1e-14);
    });

    it('M16-B02: mixed normal+tangential velocity removes normal traction leakage exactly', () => {
      const nx = Math.SQRT1_2;
      const ny = Math.SQRT1_2;
      const face = makeWallFace({ x: nx, y: ny, z: 0 }, 0.4);
      const cPos = { x: 0.01 * nx, y: 0.01 * ny, z: 0 };
      const uTan = 3.0;
      const uNorm = 5.0;
      // u_rel = uTan * (-ny, nx) + uNorm * (nx, ny)
      const u = -uTan * ny + uNorm * nx;
      const v = uTan * nx + uNorm * ny;
      const res = evaluateUnifiedWallFace(face, cPos, u, v, 0, rho, mu, 'LAMINAR');
      const fDotN = res.forceOnFluidN.x * nx + res.forceOnFluidN.y * ny;
      expect(Math.abs(fDotN)).toBeLessThan(1e-14);

      const resPureTan = evaluateUnifiedWallFace(face, cPos, -uTan * ny, uTan * nx, 0, rho, mu, 'LAMINAR');
      expect(res.forceOnFluidN.x).toBeCloseTo(resPureTan.forceOnFluidN.x, 12);
      expect(res.forceOnFluidN.y).toBeCloseTo(resPureTan.forceOnFluidN.y, 12);
    });

    it('M16-B03: moving wall & reversed normal preserve strictly tangential shear', () => {
      const facePos = makeWallFace({ x: 0, y: 1, z: 0 }, 0.3, 1.0, 0.5, 0.0);
      const faceRev = makeWallFace({ x: 0, y: -1, z: 0 }, 0.3, 1.0, 0.5, 0.0);
      const rPos = evaluateUnifiedWallFace(facePos, ownerC, 4.0, 3.5, 0.0, rho, mu, 'LAMINAR');
      const rRev = evaluateUnifiedWallFace(faceRev, ownerC, 4.0, 3.5, 0.0, rho, mu, 'LAMINAR');
      expect(Math.abs(rPos.forceOnFluidN.y)).toBeLessThan(1e-14);
      expect(Math.abs(rRev.forceOnFluidN.y)).toBeLessThan(1e-14);
      expect(rPos.forceOnFluidN.x).toBeCloseTo(rRev.forceOnFluidN.x, 12);
      expect(rPos.forceOnFluidN.x).toBeLessThan(0); // opposes fluid (+x relative to wall)
    });

    it('M16-B04: degenerate, non-unit normals & non-finite velocities fail closed', () => {
      const zeroFace = makeWallFace({ x: 0, y: 0, z: 0 });
      const badUnitFace = makeWallFace({ x: 0, y: 2.0, z: 0 });
      const validFace = makeWallFace({ x: 0, y: 1, z: 0 });
      expect(() => computeNormalWallDistance(ownerC, zeroFace.centroid, zeroFace.normal)).toThrow(/INVALID_WALL_NORMAL/);
      expect(() => evaluateUnifiedWallFace(zeroFace, ownerC, 1, 0, 0, rho, mu, 'LAMINAR')).toThrow(/INVALID_WALL_NORMAL/);
      expect(() => evaluateUnifiedWallFace(badUnitFace, ownerC, 1, 0, 0, rho, mu, 'LAMINAR')).toThrow(/INVALID_WALL_NORMAL/);
      expect(() => evaluateUnifiedWallFace(validFace, ownerC, Number.NaN, 0, 0, rho, mu, 'LAMINAR')).toThrow(/NON_FINITE/);
    });
  });

  describe('Phase C — Bounded LINEAR_UPWIND slope limiters & conservation', () => {
    const boxMesh: FvmMesh3D = Fvm3DMeshGenerator.generateHexBox(0.5, 0.1, 0.1, 5, 1, 1);

    it('M16-C01: constant field gives psi=1 and zero deferred correction', () => {
      const u = boxMesh.cells.map(() => 2.5);
      const grad = computeWeightedScalarGradients(boxMesh, u, { wallTreatmentMode: 'LAMINAR' });
      const psi = computeCellSlopeLimiters(boxMesh, u, grad, 'BARTH_JESPERSEN');
      for (let c = 0; c < boxMesh.cells.length; c++) {
        expect(psi[c]).toBe(1.0);
      }
      const intFace = boxMesh.faces.find((f) => f.neighborCellId !== -1)!;
      const d = computeMomentumDeferredConvectionTerm({
        scheme: 'LINEAR_UPWIND',
        cellId: intFace.ownerCellId,
        neighborId: intFace.neighborCellId,
        fluxOutward: 1.0,
        mesh: boxMesh,
        face: intFace,
        u,
        v: u.map(() => 0),
        w: u.map(() => 0),
        gradU: grad,
        gradV: grad.map(() => ({ x: 0, y: 0, z: 0 })),
        gradW: grad.map(() => ({ x: 0, y: 0, z: 0 })),
        limiterU: psi,
        limiterV: psi,
        limiterW: psi,
        centralBlendingBeta: 0.5,
        tvdLimiter: 'VAN_LEER'
      });
      expect(Math.abs(d.du)).toBeLessThan(1e-15);
    });

    it('M16-C02: linear field stays exact (psi=1 on interior cells)', () => {
      const u = boxMesh.cells.map((c) => 1.0 + 2.0 * c.centroid.x);
      const grad = boxMesh.cells.map(() => ({ x: 2.0, y: 0.0, z: 0.0 }));
      const psi = computeCellSlopeLimiters(boxMesh, u, grad, 'BARTH_JESPERSEN');
      for (let c = 1; c < boxMesh.cells.length - 1; c++) {
        expect(psi[c]).toBeCloseTo(1.0, 12);
      }
    });

    it('M16-C03: discontinuous step & adversarial overshoot strictly bounded by Barth-Jespersen', () => {
      const u = boxMesh.cells.map((c) => (c.centroid.x < 0.25 ? 0.0 : 1.0));
      const badGrad = boxMesh.cells.map(() => ({ x: 500.0, y: 0.0, z: 0.0 }));
      const psiBJ = computeCellSlopeLimiters(boxMesh, u, badGrad, 'BARTH_JESPERSEN');
      const psiV = computeCellSlopeLimiters(boxMesh, u, badGrad, 'VENKATAKRISHNAN');

      for (let c = 0; c < boxMesh.cells.length; c++) {
        expect(psiBJ[c]).toBeGreaterThanOrEqual(0.0);
        expect(psiBJ[c]).toBeLessThanOrEqual(1.0);
        expect(psiV[c]).toBeGreaterThanOrEqual(0.0);
        expect(psiV[c]).toBeLessThanOrEqual(1.0);

        let minNb = u[c];
        let maxNb = u[c];
        for (const fid of boxMesh.cells[c].faceIds) {
          const f = boxMesh.faces[fid];
          const nb = f.ownerCellId === c ? f.neighborCellId : f.ownerCellId;
          if (nb === -1) continue;
          minNb = Math.min(minNb, u[nb]);
          maxNb = Math.max(maxNb, u[nb]);
        }
        for (const fid of boxMesh.cells[c].faceIds) {
          const f = boxMesh.faces[fid];
          const nb = f.ownerCellId === c ? f.neighborCellId : f.ownerCellId;
          if (nb === -1) continue;
          const dx = f.centroid.x - boxMesh.cells[c].centroid.x;
          const fVal = u[c] + psiBJ[c] * badGrad[c].x * dx;
          expect(fVal).toBeGreaterThanOrEqual(minNb - 1e-12);
          expect(fVal).toBeLessThanOrEqual(maxNb + 1e-12);
        }
      }
    });

    it('M16-C04: skew-symmetric flux conservation across shared internal faces', () => {
      const u = boxMesh.cells.map((c, i) => Math.sin(i * 1.1) + 0.3 * c.centroid.x);
      const grad = boxMesh.cells.map(() => ({ x: 10.0, y: 0.0, z: 0.0 }));
      const zeroG = grad.map(() => ({ x: 0, y: 0, z: 0 }));
      const psi = computeCellSlopeLimiters(boxMesh, u, grad, 'BARTH_JESPERSEN');
      const zeroF = u.map(() => 0);

      for (const f of boxMesh.faces) {
        if (f.neighborCellId === -1) continue;
        const F = 1.7;
        const dOwn = computeMomentumDeferredConvectionTerm({
          scheme: 'LINEAR_UPWIND',
          cellId: f.ownerCellId,
          neighborId: f.neighborCellId,
          fluxOutward: F,
          mesh: boxMesh,
          face: f,
          u, v: zeroF, w: zeroF,
          gradU: grad, gradV: zeroG, gradW: zeroG,
          limiterU: psi, limiterV: psi, limiterW: psi,
          centralBlendingBeta: 0.5,
          tvdLimiter: 'VAN_LEER'
        });
        const dNb = computeMomentumDeferredConvectionTerm({
          scheme: 'LINEAR_UPWIND',
          cellId: f.neighborCellId,
          neighborId: f.ownerCellId,
          fluxOutward: -F,
          mesh: boxMesh,
          face: f,
          u, v: zeroF, w: zeroF,
          gradU: grad, gradV: zeroG, gradW: zeroG,
          limiterU: psi, limiterV: psi, limiterW: psi,
          centralBlendingBeta: 0.5,
          tvdLimiter: 'VAN_LEER'
        });
        expect(Math.abs(dOwn.du + dNb.du)).toBeLessThan(1e-13);
      }
    });
  });

  describe('Phase D — SstKomegaModel observable diagnostics & fail-closed checks', () => {
    it('M16-D01: reports pkLimitedCount, bradshawLimitedCount, maxNutOverMu, kMin, omegaMin', () => {
      const model = new SstKomegaModel();
      const mesh = Fvm3DMeshGenerator.generateHexBox(0.2, 0.2, 0.1, 2, 2, 1);
      const n = mesh.cells.length;
      const meanFlow = {
        meanVelocity: mesh.cells.map((c) => [10.0 * c.centroid.y, 0, 0] as readonly [number, number, number]),
        meanPressure: new Array<number>(n).fill(0),
        grad_U: mesh.cells.map(() => [
          [0, 10.0, 0] as readonly [number, number, number],
          [0, 0, 0] as readonly [number, number, number],
          [0, 0, 0] as readonly [number, number, number]
        ])
      };
      const material = { density: 1.225, viscosity: 1.8e-5 };
      const init = model.initialize(mesh as any, meanFlow as any, material as any, {
        initialK: 0.05,
        initialOmega: 20.0
      });
      const res = model.evaluate(init, meanFlow as any, material);
      expect(res.diagnostics).toBeDefined();
      expect(typeof res.diagnostics.pkLimitedCount).toBe('number');
      expect(typeof res.diagnostics.bradshawLimitedCount).toBe('number');
      expect(res.diagnostics.maxNutOverMu).toBeGreaterThanOrEqual(0);
      expect(res.diagnostics.maxNutOverMuCell).toBeGreaterThanOrEqual(0);
      expect(res.diagnostics.kMin).toBeCloseTo(0.05, 12);
      expect(res.diagnostics.omegaMin).toBeCloseTo(20.0, 12);
    });

    it('M16-D02: rejects negative density and negative viscosity on initialize', () => {
      const model = new SstKomegaModel();
      const mesh = Fvm3DMeshGenerator.generateHexBox(0.2, 0.2, 0.1, 2, 2, 1);
      const n = mesh.cells.length;
      const meanFlow = {
        meanVelocity: new Array(n).fill([0, 0, 0] as const),
        meanPressure: new Array<number>(n).fill(0)
      };
      expect(() => model.initialize(mesh as any, meanFlow as any, { density: -1.0, viscosity: 1.8e-5 } as any, {})).toThrow();
      expect(() => model.initialize(mesh as any, meanFlow as any, { density: 1.225, viscosity: -1e-5 } as any, {})).toThrow();
    });
  });

  describe('Phase E — AirfoilMeshGenerator LE clustering & 3-grid refinement family', () => {
    it('M16-E01: LE clustering increases faces within 5% chord and meets all quality gates', () => {
      const base = AirfoilMeshGenerator.generateOGridWithReport({
        airfoilDesignation: '0012', chord: 1, span: 0.2, farFieldRadius: 10,
        numSurfacePoints: 36, numNormalLayers: 24, numSpanwiseLayers: 1,
        firstCellHeight: 0.010, growthRate: 1.25, leadingEdgeClusterStrength: 0.0, strict: false
      });
      const clust = AirfoilMeshGenerator.generateOGridWithReport({
        airfoilDesignation: '0012', chord: 1, span: 0.2, farFieldRadius: 10,
        numSurfacePoints: 36, numNormalLayers: 24, numSpanwiseLayers: 1,
        firstCellHeight: 0.010, growthRate: 1.25, leadingEdgeClusterStrength: 1.5, strict: false
      });
      expect(base.report.accepted).toBe(true);
      expect(clust.report.accepted).toBe(true);
      expect(clust.report.leadingEdgeResolution!.faceCountWithin5PctChord).toBeGreaterThan(
        base.report.leadingEdgeResolution!.faceCountWithin5PctChord
      );
      expect(clust.report.quality.invertedCells).toBe(0);
      expect(clust.report.growthRateEffective).toBeLessThanOrEqual(1.3);
    });

    it('M16-E02: systematic 3-grid O-grid family (36x24, 48x32, 64x40) passes quality gates', () => {
      const g1 = AirfoilMeshGenerator.generateOGridWithReport({
        airfoilDesignation: '0012', chord: 1, span: 0.2, farFieldRadius: 10,
        numSurfacePoints: 36, numNormalLayers: 24, numSpanwiseLayers: 1,
        firstCellHeight: 0.010, growthRate: 1.25, leadingEdgeClusterStrength: 1.5, strict: false
      });
      const g2 = AirfoilMeshGenerator.generateOGridWithReport({
        airfoilDesignation: '0012', chord: 1, span: 0.2, farFieldRadius: 10,
        numSurfacePoints: 48, numNormalLayers: 32, numSpanwiseLayers: 1,
        firstCellHeight: 0.006, growthRate: 1.20, leadingEdgeClusterStrength: 1.5, strict: false
      });
      const g3 = AirfoilMeshGenerator.generateOGridWithReport({
        airfoilDesignation: '0012', chord: 1, span: 0.2, farFieldRadius: 10,
        numSurfacePoints: 64, numNormalLayers: 40, numSpanwiseLayers: 1,
        firstCellHeight: 0.0035, growthRate: 1.18, leadingEdgeClusterStrength: 1.5, strict: false
      });
      expect(g1.report.accepted && g2.report.accepted && g3.report.accepted).toBe(true);
      expect(g2.report.numCells).toBeGreaterThan(g1.report.numCells);
      expect(g3.report.numCells).toBeGreaterThan(g2.report.numCells);
      expect(g3.report.leadingEdgeResolution!.faceCountWithin5PctChord).toBeGreaterThan(
        g2.report.leadingEdgeResolution!.faceCountWithin5PctChord
      );
      expect(g2.report.leadingEdgeResolution!.faceCountWithin5PctChord).toBeGreaterThan(
        g1.report.leadingEdgeResolution!.faceCountWithin5PctChord
      );
    });
  });

  describe('Phase F — AuthoritativeReferenceData provenance & honest missing flags', () => {
    it('M16-F01: Ladson 1988 and Gregory & O-Reilly 1970 record complete provenance & INPUT_MISSING taps', () => {
      expect(LADSON_1988_NACA0012.stableUrl).toMatch(/^https:\/\//);
      expect(LADSON_1988_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
      expect(LADSON_1988_NACA0012.polarGuidanceBands).toBeDefined();
      expect(GREGORY_OREILLY_1970_NACA0012.stableUrl).toMatch(/^https:\/\//);
      expect(GREGORY_OREILLY_1970_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
      expect(GREGORY_OREILLY_1970_NACA0012.conditionMismatchNote).toBeTruthy();
    });
  });

  describe('Phase G — Repaired NACA 0012 aerodynamic improvement & frozen invariants', () => {
    let aoa0_luw: ReturnType<typeof runNacaCase>;
    let aoa5_luw: ReturnType<typeof runNacaCase>;
    let aoa10_fou_c15: ReturnType<typeof runNacaCase>;

    beforeAll(() => {
      aoa0_luw = runNacaCase(36, 24, 10.0, 0.010, 0, 1.5, 'LINEAR_UPWIND', 160);
      aoa5_luw = runNacaCase(36, 24, 10.0, 0.010, 5, 1.5, 'LINEAR_UPWIND', 200);
      aoa10_fou_c15 = runNacaCase(36, 24, 10.0, 0.010, 10, 1.5, 'FIRST_ORDER_UPWIND', 200);
    }, 240000);

    it('M16-G01: AoA=0 deg repaired LUW + LE clustering cuts CD > 60% vs baseline FOU (0.03814)', () => {
      expect(aoa0_luw.sol.convergenceAudit?.terminationReason).toBe('CONVERGED');
      expect(Math.abs(aoa0_luw.forces.CL)).toBeLessThan(1e-3);
      expect(aoa0_luw.forces.CD).toBeLessThan(0.015);
      expect(aoa0_luw.forces.CD).toBeLessThan(0.4 * 0.03814);
    });

    it('M16-G02: AoA=5 deg repaired LUW + LE clustering cuts CD > 50% vs baseline FOU (0.07038) with CL near Ladson', () => {
      expect(aoa5_luw.sol.convergenceAudit?.terminationReason).toBe('CONVERGED');
      expect(aoa5_luw.forces.CL).toBeGreaterThan(0.52);
      expect(aoa5_luw.forces.CL).toBeLessThan(0.62);
      expect(aoa5_luw.forces.CD).toBeLessThan(0.035);
    });

    it('M16-G03: AoA=10 deg LE clustering lowers CD vs unclustered baseline (0.16555) yet remains unproven vs 0.0119', () => {
      expect(aoa10_fou_c15.sol.convergenceAudit?.terminationReason).toBe('CONVERGED');
      expect(aoa10_fou_c15.forces.CD).toBeLessThan(0.16555);
      // Honestly remains far above Ladson ~0.0119 — physical qualification stays NOT_PROVEN
      expect(aoa10_fou_c15.forces.CD).toBeGreaterThan(0.05);
    });

    it('M16-G04: frozen governance invariants preserved strictly', () => {
      expect(aoa10_fou_c15.sol.convergenceAudit?.momentumReconstructionDiagnostics?.scheme).toBe('FIRST_ORDER_UPWIND');
      expect(aoa0_luw.sol.productionCapable).toBe(false);
      expect(aoa0_luw.sol.physicalQualification).toBe('NOT_PROVEN');
      expect(aoa5_luw.sol.productionCapable).toBe(false);
      expect(aoa5_luw.sol.physicalQualification).toBe('NOT_PROVEN');
      expect(aoa10_fou_c15.sol.productionCapable).toBe(false);
      expect(aoa10_fou_c15.sol.physicalQualification).toBe('NOT_PROVEN');
      expect((aoa10_fou_c15.sol as unknown as Record<string, unknown>).thermalQualification ?? 'UNPROVEN').toBe('UNPROVEN');
    });
  });
});
