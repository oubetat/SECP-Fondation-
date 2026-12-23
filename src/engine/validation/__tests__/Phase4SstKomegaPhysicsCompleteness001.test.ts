/**
 * SECP-PHASE4-SST-KOMEGA-PHYSICS-AND-TRANSPORT-COMPLETENESS-001
 * Independent analytical, FVM PDE, momentum-assembly, eigensolver-realizability,
 * adversarial, determinism, and anti-fabrication verification suite for:
 *   - SstKomegaModel (Menter 2003)
 *   - ScalarTransportDiscretizer (boundary RHS preservation, molecular wall omega, Patankar Sp)
 *   - RansMomentumAssembly (effective viscosity mu + mu_t)
 *   - RealizabilityChecker (exhaustively cross-checked against 3x3 Jacobi eigensolver)
 *   - SstFormulaAudit, SstIndependentVerifier, SstSolverReplay, HardAcceptanceGate064
 *
 * Notice: Every analytical expectation is derived independently in SI units.
 * Passing this suite verifies internal mathematical & contract integrity — it does
 * NOT constitute external experimental/DNS benchmark certification or Gate350 closure.
 */

import { describe, it, expect } from 'vitest';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';
import { ScalarTransportDiscretizer } from '../../cfd3d/fvm/ScalarTransportDiscretizer';
import { RansMomentumAssembly } from '../../cfd3d/solvers/rans/RansMomentumAssembly';
import { RealizabilityChecker } from '../../cfd3d/solvers/rans/RealizabilityChecker';
import { SstFormulaAudit } from '../../cfd3d/solvers/rans/SstFormulaAudit';
import { SstIndependentVerifier } from '../../cfd3d/solvers/rans/SstIndependentVerifier';
import { SstSolverReplay } from '../../cfd3d/solvers/rans/SstSolverReplay';
import { HardAcceptanceGate064 } from '../../cfd3d/solvers/rans/HardAcceptanceGate064';
import { CFDMesh3D } from '../../cfd3d/mesh/CFDMeshTypes';
import { FvmMesh3D } from '../../cfd3d/Fvm3DTypes';
import { FVMEquationCoefficients } from '../../cfd3d/fvm/FVMTypes';
import { RansFieldState } from '../../cfd3d/solvers/rans/RansSolverTypes';
import { BoundaryConditionSet } from '../../cfd3d/boundary/BoundaryConditionSet';

const SHA256_RE = /^[a-f0-9]{64}$/i;

/** Independent cyclic Jacobi eigensolver for real symmetric 3x3 matrices. */
function minEigenvalue3x3(xx: number, yy: number, zz: number, xy: number, xz: number, yz: number): number {
  const A = [
    [xx, xy, xz],
    [xy, yy, yz],
    [xz, yz, zz]
  ];
  for (let sweep = 0; sweep < 50; sweep++) {
    let p = 0, q = 1, maxOff = Math.abs(A[0][1]);
    if (Math.abs(A[0][2]) > maxOff) { maxOff = Math.abs(A[0][2]); p = 0; q = 2; }
    if (Math.abs(A[1][2]) > maxOff) { maxOff = Math.abs(A[1][2]); p = 1; q = 2; }
    if (maxOff < 1e-14 * Math.max(1, Math.abs(A[0][0]) + Math.abs(A[1][1]) + Math.abs(A[2][2]))) break;
    const apqInit = A[p][q];
    if (Math.abs(apqInit) === 0) break;
    const tau = (A[q][q] - A[p][p]) / (2 * apqInit);
    const t = tau >= 0
      ? 1 / (tau + Math.hypot(1, tau))
      : -1 / (-tau + Math.hypot(1, tau));
    const c = 1 / Math.hypot(1, t);
    const s = t * c;
    const r = 3 - p - q;
    const app = A[p][p], aqq = A[q][q], apq = A[p][q];
    const arp = A[r][p], arq = A[r][q];
    A[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    A[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    A[p][q] = 0; A[q][p] = 0;
    A[r][p] = c * arp - s * arq; A[p][r] = A[r][p];
    A[r][q] = s * arp + c * arq; A[q][r] = A[r][q];
  }
  const residual = Math.max(Math.abs(A[0][1]), Math.abs(A[0][2]), Math.abs(A[1][2]));
  if (residual > 1e-10 * Math.max(1, Math.abs(A[0][0]) + Math.abs(A[1][1]) + Math.abs(A[2][2]))) {
    throw new Error(`Jacobi eigensolver did not converge: residual=${residual}`);
  }
  return Math.min(A[0][0], A[1][1], A[2][2]);
}

function make2CellMeshes(): { cfd: CFDMesh3D; fvm: FvmMesh3D } {
  return {
    cfd: {
      meshId: 'sst-indep-2cell',
      cells: [
        { id: 0, volume: 1.0, center: [0.5, 0.5, 0.5] },
        { id: 1, volume: 1.0, center: [1.5, 0.5, 0.5] }
      ],
      faces: [
        { id: 0, ownerCellId: 0, neighborCellId: 1, area: 1.0, normal: [1, 0, 0], isBoundary: false, center: [1.0, 0.5, 0.5] },
        { id: 1, ownerCellId: 0, neighborCellId: null, area: 1.0, normal: [0, -1, 0], isBoundary: true, center: [0.5, 0.0, 0.5], boundaryType: 'WALL' }
      ],
      boundaryConditions: []
    },
    fvm: {
      meshId: 'sst-indep-fvm-2cell',
      cells: [
        { cellId: 0, centroid: { x: 0.5, y: 0.5, z: 0.5 }, volume: 1.0, faceIds: [0, 1], neighborCellIds: [1], boundaryFaceIds: [1], skewness: 0, aspectRatio: 1, nonOrthogonalityDeg: 0 },
        { cellId: 1, centroid: { x: 1.5, y: 0.5, z: 0.5 }, volume: 1.0, faceIds: [0], neighborCellIds: [0], boundaryFaceIds: [], skewness: 0, aspectRatio: 1, nonOrthogonalityDeg: 0 }
      ],
      faces: [
        { faceId: 0, ownerCellId: 0, neighborCellId: 1, area: 1.0, normal: { x: 1, y: 0, z: 0 }, centroid: { x: 1.0, y: 0.5, z: 0.5 }, boundaryType: 'INTERNAL' },
        { faceId: 1, ownerCellId: 0, neighborCellId: -1, area: 1.0, normal: { x: 0, y: -1, z: 0 }, centroid: { x: 0.5, y: 0.0, z: 0.5 }, boundaryType: 'WALL' }
      ],
      quality: { totalCells: 2, totalFaces: 2, totalBoundaryFaces: 1, minCellVolume: 1, maxCellVolume: 1, maxSkewness: 0, maxAspectRatio: 1, maxNonOrthogonalityDeg: 0, hasPositiveVolumes: true, hasNonzeroAreas: true, isClosedTopology: true, isNeighborConsistent: true, hasDegenerateCells: false, meshQualityStatus: 'EXCELLENT', passed: true },
      boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 2, y: 1, z: 1 } }
    }
  };
}

describe('SECP Phase 4 — SST k-omega Physics, FVM Transport & Momentum Completeness (001)', () => {
  describe('1. Independent Menter (2003) SST k-omega Analytical Oracles', () => {
    it('matches exact hand-derived CD_komega, F1, F2, Bradshaw-clipped mu_t, production limiter, omega production consistency, and dynamic Reynolds stress', () => {
      const model = new SstKomegaModel();
      const rho = 1.225;
      const mu = 1.8e-5;
      const nu = mu / rho;
      const kVal = 2.0;
      const omVal = 10.0;
      const y = 0.05;
      const S_shear = 50.0; // Pure simple shear dU/dy = 50 -> S = 50 (triggers BOTH Bradshaw and 10*betaStar*rho*k*omega limiters!)
      const gradK: [number, number, number] = [0.2, 0.3, 0];
      const gradOm: [number, number, number] = [1.0, 2.0, 0];

      const mesh: CFDMesh3D = {
        meshId: 'menter-oracle',
        cells: [{ id: 0, volume: 1.0, center: [0.5, y, 0.5] }],
        faces: [],
        boundaryConditions: []
      };
      const meanFlow: RansFieldState = {
        stateId: 'm',
        meanVelocity: [[10, 0, 0]],
        meanPressure: [101325],
        turbulenceVariables: {},
        turbulentViscosity: [0],
        gradients: { grad_U: [[[0, S_shear, 0], [0, 0, 0], [0, 0, 0]]] },
        hash: 'h',
        timestamp: '2026-12-23T00:00:00.000Z'
      };
      const mat = { density: rho, viscosity: mu, isConstant: true };
      const init = model.initialize(mesh, meanFlow, mat, { initialK: kVal, initialOmega: omVal });
      const state = {
        ...init,
        wallDistance: [y],
        gradients: {
          grad_k: [gradK],
          grad_omega: [gradOm],
          grad_U: meanFlow.gradients!.grad_U
        }
      };
      const out = model.evaluate(state, meanFlow, mat);

      // Independent hand-derived Menter (2003) formulas
      const dot = gradK[0] * gradOm[0] + gradK[1] * gradOm[1];
      const cdKOm = Math.max((2 * rho * 0.856 * dot) / omVal, 1e-10);
      const t1 = Math.sqrt(kVal) / (0.09 * omVal * y);
      const t2 = (500 * nu) / (y * y * omVal);
      const t3 = (4 * rho * 0.856 * kVal) / (cdKOm * y * y);
      const expF1 = Math.tanh(Math.pow(Math.min(Math.max(t1, t2), t3), 4));
      const expF2 = Math.tanh(Math.pow(Math.max((2 * Math.sqrt(kVal)) / (0.09 * omVal * y), t2), 2));
      const expMuT = (0.31 * rho * kVal) / Math.max(0.31 * omVal, S_shear * expF2);
      const expDk = 0.09 * rho * kVal * omVal;
      const expPk = Math.min(expMuT * S_shear * S_shear, 10 * expDk);
      const expAlpha = expF1 * (5 / 9) + (1 - expF1) * 0.44;
      const expBeta = expF1 * 0.075 + (1 - expF1) * 0.0828;
      const expPOmega = (expAlpha * rho * expPk) / expMuT;
      const expDOmega = expBeta * rho * omVal * omVal;
      const expCD = 2 * (1 - expF1) * rho * 0.856 * (1 / omVal) * dot;

      expect(out.validity).toBe(true);
      expect((out.diagnostics.F1 as number[])[0]).toBeCloseTo(expF1, 10);
      expect((out.diagnostics.F2 as number[])[0]).toBeCloseTo(expF2, 10);
      // Confirm Bradshaw limiter actually engaged (mu_t < rho*k/omega)
      expect(out.turbulentViscosity[0]).toBeCloseTo(expMuT, 10);
      expect(out.turbulentViscosity[0]).toBeLessThan((rho * kVal) / omVal);
      // Confirm 10*betaStar*rho*k*omega production limiter actually engaged
      expect(out.production[0]).toBeCloseTo(expPk, 10);
      expect(out.production[0]).toBeLessThan(expMuT * S_shear * S_shear);
      expect(out.dissipation[0]).toBeCloseTo(expDk, 10);
      // Confirm omega production uses clipped P_k_tilde (not unbounded S^2)
      expect((out.diagnostics.omegaProduction as number[])[0]).toBeCloseTo(expPOmega, 10);
      expect((out.diagnostics.omegaProduction as number[])[0]).toBeLessThan(expAlpha * rho * S_shear * S_shear);
      expect((out.diagnostics.omegaDissipation as number[])[0]).toBeCloseTo(expDOmega, 10);
      expect((out.diagnostics.crossDiffusion as number[])[0]).toBeCloseTo(expCD, 10);
      // Dynamic Reynolds stress in Pa
      expect(out.reynoldsStress!.Rxx[0]).toBeCloseTo((2 / 3) * rho * kVal, 10);
      expect(out.reynoldsStress!.Rxy[0]).toBeCloseTo(-expMuT * S_shear, 10);
    });

    it('produces EXACT zero production and records missingGradUCount when grad_U is absent (no fabricated S=100 fallback)', () => {
      const model = new SstKomegaModel();
      const { cfd } = make2CellMeshes();
      const mat = { density: 1.2, viscosity: 1.8e-5, isConstant: true };
      const meanFlow: RansFieldState = {
        stateId: 'm0',
        meanVelocity: [[1, 0, 0], [1, 0, 0]],
        meanPressure: [0, 0],
        turbulenceVariables: {},
        turbulentViscosity: [0, 0],
        hash: 'h',
        timestamp: '2026-12-23T00:00:00.000Z'
      };
      const init = model.initialize(cfd, meanFlow, mat, { initialK: 1e-3, initialOmega: 1.0 });
      const noGradState = { ...init, gradients: { grad_k: init.gradients.grad_k, grad_omega: init.gradients.grad_omega } };
      const out = model.evaluate(noGradState, undefined, mat);
      expect(out.validity).toBe(true);
      expect(out.production).toEqual([0, 0]);
      expect(out.diagnostics.missingGradUCount).toBe(2);
      expect((out.diagnostics.omegaProduction as number[])).toEqual([0, 0]);
    });
  });

  describe('2. ScalarTransportDiscretizer FVM Exactness (Bug Fixes Verification)', () => {
    it('preserves Dirichlet wall omega RHS and uses molecular laminarViscosity instead of effective gamma', () => {
      const d_bc = 0.25;
      const rho = 1.2;
      const muMol = 1.8e-5; // Molecular viscosity [Pa*s]
      const gammaEff = 0.05; // Huge turbulent effective diffusivity (mu + sigma*mu_t >> mu!)
      const mesh: FvmMesh3D = {
        meshId: 'wall-omega-1cell',
        cells: [{ cellId: 0, centroid: { x: 0.5, y: d_bc, z: 0.5 }, volume: 1.0, faceIds: [0], neighborCellIds: [], boundaryFaceIds: [0], skewness: 0, aspectRatio: 1, nonOrthogonalityDeg: 0 }],
        faces: [
          {
            faceId: 0,
            ownerCellId: 0,
            neighborCellId: -1,
            area: 2.0,
            normal: { x: 0, y: -1, z: 0 },
            centroid: { x: 0.5, y: 0.0, z: 0.5 },
            boundaryType: 'WALL'
          }
        ],
        quality: { totalCells: 1, totalFaces: 1, totalBoundaryFaces: 1, minCellVolume: 1, maxCellVolume: 1, maxSkewness: 0, maxAspectRatio: 1, maxNonOrthogonalityDeg: 0, hasPositiveVolumes: true, hasNonzeroAreas: true, isClosedTopology: true, isNeighborConsistent: true, hasDegenerateCells: false, meshQualityStatus: 'EXCELLENT', passed: true },
        boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: d_bc * 2, z: 1 } }
      };

      const sys = ScalarTransportDiscretizer.assemble(
        mesh,
        {
          phiName: 'omega',
          rho: [rho],
          u: [{ x: 0, y: 0, z: 0 }],
          gamma: [gammaEff],
          laminarViscosity: [muMol],
          source: [0],
          relaxation: 1.0
        },
        [1.0]
      );

      // Analytical solution for pure Dirichlet cell with zero source: phi = omega_wall
      const expectedNu = muMol / rho;
      const expectedOmegaWall = (60.0 * expectedNu) / (0.075 * d_bc * d_bc);
      const solvedPhi = sys.rhs.get(0) / sys.matrix.get(0, 0);
      expect(solvedPhi).toBeCloseTo(expectedOmegaWall, 8);
      expect(solvedPhi).toBeGreaterThan(0);

      // Confirm wrong value using gammaEff would have been > 2000x larger!
      const wrongOmegaWall = (60.0 * (gammaEff / rho)) / (0.075 * d_bc * d_bc);
      expect(Math.abs(solvedPhi - wrongOmegaWall)).toBeGreaterThan(100);
    });

    it('solves 2-cell upwind convection-diffusion + Patankar implicit negative sink sourceLinear exactly and preserves M-matrix dominance', () => {
      const { fvm } = make2CellMeshes();
      const rho = 2.0;
      const u = [{ x: 3.0, y: 0, z: 0 }, { x: 3.0, y: 0, z: 0 }];
      const gamma = [0.5, 0.5];
      const sc = [10.0, 2.0];
      const sp = [-4.0, -4.0]; // Negative linearized sink moved implicitly to diagonal!
      const sys = ScalarTransportDiscretizer.assemble(
        fvm,
        {
          phiName: 'k',
          rho: [rho, rho],
          u,
          gamma,
          source: sc,
          sourceLinear: sp,
          relaxation: 1.0
        },
        [0, 0]
      );

      // Hand-derived coefficients:
      // Internal face: flux = 2 * 3 * 1 = 6; diff = 0.5 * 1 / 1.0 = 0.5
      // Cell 0 also has WALL face (d_bc = 0.5, area = 1): diff_bc = 0.5 * 1 / 0.5 = 1.0 (k_wall = 0)
      // Cell 0: a00 = (6 + 0.5) + 1.0 + (-(-4)*1) = 11.5; a01 = -0.5; b0 = 10.0
      // Cell 1: a11 = 0.5 + (-(-4)*1) = 4.5; a10 = -(6 + 0.5) = -6.5; b1 = 2.0
      // Wait: check strict conservation on internal face!
      expect(sys.matrix.get(0, 0)).toBeCloseTo(11.5, 10);
      expect(sys.matrix.get(0, 1)).toBeCloseTo(-0.5, 10);
      expect(sys.matrix.get(1, 0)).toBeCloseTo(-6.5, 10);
      expect(sys.matrix.get(1, 1)).toBeCloseTo(4.5, 10);
      expect(sys.rhs.get(0)).toBeCloseTo(10.0, 10);
      expect(sys.rhs.get(1)).toBeCloseTo(2.0, 10);
      // Confirm positive off-diagonal negative sign (Z-matrix) and strictly positive diagonal
      expect(sys.matrix.get(0, 1)).toBeLessThan(0);
      expect(sys.matrix.get(1, 0)).toBeLessThan(0);
    });

    it('rejects invalid relaxation, non-finite inputs, field mismatches, and zero-distance faces', () => {
      const { fvm } = make2CellMeshes();
      const base = {
        phiName: 'k',
        rho: [1, 1],
        u: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }],
        gamma: [1e-4, 1e-4],
        source: [0, 0],
        relaxation: 0.7
      };
      for (const badAlpha of [0, -0.5, 1.5, NaN]) {
        expect(() => ScalarTransportDiscretizer.assemble(fvm, { ...base, relaxation: badAlpha }, [1, 1])).toThrow(/INVALID_RELAXATION/);
      }
      expect(() => ScalarTransportDiscretizer.assemble(fvm, { ...base, gamma: [NaN, 1e-4] }, [1, 1])).toThrow(/INVALID_GAMMA/);
      expect(() => ScalarTransportDiscretizer.assemble(fvm, base, [1])).toThrow(/FIELD_MISMATCH/);

      const degenMesh: FvmMesh3D = {
        meshId: 'degen-2cell',
        cells: [
          { cellId: 0, centroid: { x: 0, y: 0, z: 0 }, volume: 1, faceIds: [0], neighborCellIds: [1], boundaryFaceIds: [], skewness: 0, aspectRatio: 1, nonOrthogonalityDeg: 0 },
          { cellId: 1, centroid: { x: 0, y: 0, z: 0 }, volume: 1, faceIds: [0], neighborCellIds: [0], boundaryFaceIds: [], skewness: 0, aspectRatio: 1, nonOrthogonalityDeg: 0 }
        ],
        faces: [
          { faceId: 0, ownerCellId: 0, neighborCellId: 1, area: 1, normal: { x: 1, y: 0, z: 0 }, centroid: { x: 0, y: 0, z: 0 }, boundaryType: 'INTERNAL' }
        ],
        quality: { totalCells: 2, totalFaces: 1, totalBoundaryFaces: 0, minCellVolume: 1, maxCellVolume: 1, maxSkewness: 0, maxAspectRatio: 1, maxNonOrthogonalityDeg: 0, hasPositiveVolumes: true, hasNonzeroAreas: true, isClosedTopology: false, isNeighborConsistent: true, hasDegenerateCells: true, meshQualityStatus: 'DEGENERATE', passed: false },
        boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } }
      };
      expect(() => ScalarTransportDiscretizer.assemble(degenMesh, base, [1, 1])).toThrow(/DEGENERATE_FACE/);
    });
  });

  describe('3. RansMomentumAssembly Effective Viscosity Coupling', () => {
    it('assembles exact upwind convection, mu_eff = mu + mu_t diffusion, and pressure force on a 2-cell mesh', () => {
      const { cfd } = make2CellMeshes();
      const rho = 1.2;
      const mu = 0.01;
      const muT = [0.05, 0.15]; // face mu_t = 0.10 -> mu_eff = 0.11 Pa*s
      const meanFlow: RansFieldState = {
        stateId: 'rm',
        meanVelocity: [[4, 0, 0], [6, 0, 0]], // u_face = 5 -> massFlux = 1.2 * 5 * 1 = 6.0
        meanPressure: [200, 150], // p_face = 175 -> pressureForce = -175 * 1 * 1 = -175
        turbulenceVariables: {},
        turbulentViscosity: muT,
        hash: 'h',
        timestamp: '2026-12-23T00:00:00.000Z'
      };
      const mk = (): FVMEquationCoefficients[] => [
        { aP: 0, aN: new Map(), b: 0 },
        { aP: 0, aN: new Map(), b: 0 }
      ];
      const coeffs = { x: mk(), y: mk(), z: mk() };
      RansMomentumAssembly.assemble(cfd, meanFlow, { density: rho, viscosity: mu, isConstant: true }, coeffs);

      // dist = 1.0, area = 1.0, muEff = 0.11 -> D = 0.11, F = 6.0
      expect(coeffs.x[0].aP).toBeCloseTo(6.11, 10);
      expect(coeffs.x[0].aN.get(1)).toBeCloseTo(-0.11, 10);
      expect(coeffs.x[1].aP).toBeCloseTo(0.11, 10);
      expect(coeffs.x[1].aN.get(0)).toBeCloseTo(-6.11, 10);
      expect(coeffs.x[0].b).toBeCloseTo(-175, 10);
      expect(coeffs.x[1].b).toBeCloseTo(175, 10);

      // Fail closed on negative mu_t or invalid density
      expect(() =>
        RansMomentumAssembly.assemble(cfd, { ...meanFlow, turbulentViscosity: [-0.01, 0.1] }, { density: rho, viscosity: mu, isConstant: true }, { x: mk(), y: mk(), z: mk() })
      ).toThrow(/RANS_MOMENTUM_INVALID_MUT/);
      expect(() =>
        RansMomentumAssembly.assemble(cfd, meanFlow, { density: 0, viscosity: mu, isConstant: true }, { x: mk(), y: mk(), z: mk() })
      ).toThrow(/RANS_MOMENTUM_INVALID_DENSITY/);
    });
  });

  describe('4. Exhaustive Mathematical Proof: RealizabilityChecker vs. Independent 3x3 Jacobi Eigensolver', () => {
    it('agrees 100% with true minimum eigenvalue >= 0 across analytical edge cases and 500 seeded random symmetric 3x3 tensors', () => {
      const checkTensor = (xx: number, yy: number, zz: number, xy: number, xz: number, yz: number) =>
        RealizabilityChecker.check({
          modelIdentity: new SstKomegaModel().getIdentity(),
          fields: {},
          gradients: {},
          turbulentViscosity: [1],
          production: [0],
          dissipation: [0],
          reynoldsStress: { Rxx: [xx], Ryy: [yy], Rzz: [zz], Rxy: [xy], Rxz: [xz], Ryz: [yz] },
          diagnostics: {},
          validity: true,
          stateHash: 'eig'
        }).realizable;

      // Exact analytical cases
      expect(checkTensor(0, 0, 0, 0, 0, 0)).toBe(true); // zero tensor
      expect(checkTensor(1, 4, 9, 2, -3, -6)).toBe(true); // rank-1 PSD: v = [1, 2, -3]^T
      expect(checkTensor(2, 2, 0, 0, 0, 0)).toBe(true); // rank-2 PSD
      expect(checkTensor(2, -1, -1, 0, 0, 0)).toBe(false); // 2 negative eigenvalues, det > 0
      expect(checkTensor(-1, -1, -1, 0, 0, 0)).toBe(false); // 3 negative eigenvalues
      expect(checkTensor(1, 1, 1, 0.8, -0.8, 0.8)).toBe(false); // passes all 2x2 Schwarz, det < 0

      // Deterministic PRNG (Mulberry32) across 500 symmetric 3x3 tensors (mix of guaranteed PSD and general symmetric)
      let seed = 0x5ec92026;
      const rand = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };

      let mismatches = 0;
      for (let i = 0; i < 500; i++) {
        let xx: number, yy: number, zz: number, xy: number, xz: number, yz: number;
        if (i < 200) {
          // Construct guaranteed PSD matrix A * A^T (including rank-deficient cases)
          const r = i < 50 ? 1 : i < 100 ? 2 : 3;
          const M = Array.from({ length: 3 }, () => Array.from({ length: r }, () => rand() * 4 - 2));
          const dot = (a: number, b: number) => M[a].reduce((s, v, k) => s + v * M[b][k], 0);
          xx = dot(0, 0); yy = dot(1, 1); zz = dot(2, 2);
          xy = dot(0, 1); xz = dot(0, 2); yz = dot(1, 2);
        } else {
          // General symmetric matrix with positive diagonals near boundary
          xx = rand() * 5; yy = rand() * 5; zz = rand() * 5;
          xy = (rand() * 2 - 1) * Math.sqrt(xx * yy) * 1.1;
          xz = (rand() * 2 - 1) * Math.sqrt(xx * zz) * 1.1;
          yz = (rand() * 2 - 1) * Math.sqrt(yy * zz) * 1.1;
        }
        const lamMin = minEigenvalue3x3(xx, yy, zz, xy, xz, yz);
        const scale = Math.max(Math.abs(xx) + Math.abs(yy) + Math.abs(zz), 1e-12);
        // Skip only matrices strictly inside the 1e-10 rounding band around zero
        if (Math.abs(lamMin) < 1e-9 * scale) continue;
        const checkerSays = checkTensor(xx, yy, zz, xy, xz, yz);
        const eigSays = lamMin >= 0;
        if (checkerSays !== eigSays) mismatches++;
      }
      expect(mismatches).toBe(0);
    });
  });

  describe('5. Anti-Fabrication, Determinism & Gate064 Integrity', () => {
    it('replaces hardcoded stubs across SstFormulaAudit, SstSolverReplay, SstIndependentVerifier, SstKomegaModel.evidence, and HardAcceptanceGate064', async () => {
      const audit = SstFormulaAudit.audit();
      expect(audit.auditPassed).toBe(true);
      expect(audit.hasMomentumCoupling).toBe(true);

      const { cfd } = make2CellMeshes();
      const meanFlow: RansFieldState = {
        stateId: 'det',
        meanVelocity: [[2, 0, 0], [2, 0, 0]],
        meanPressure: [101325, 101320],
        turbulenceVariables: {},
        turbulentViscosity: [0, 0],
        gradients: { grad_U: [[[0, 0.01, 0], [0, 0, 0], [0, 0, 0]], [[0, 0.01, 0], [0, 0, 0], [0, 0, 0]]] },
        hash: 'h',
        timestamp: '2026-12-23T00:00:00.000Z'
      };
      const replay = SstSolverReplay.replaySstSolve(cfd, { density: 1.2, viscosity: 1.8e-5, isConstant: true }, {} as BoundaryConditionSet, meanFlow, {});
      expect(replay.determinismPassed).toBe(true);
      expect(replay.hash).toMatch(SHA256_RE);

      const verifierBad = SstIndependentVerifier.verify({
        ...replay.finalState,
        fields: { k: [NaN, 1], omega: [1, 1] }
      });
      expect(verifierBad.isValid).toBe(false);
      expect(verifierBad.massImbalance).toBeNull();

      const model = new SstKomegaModel();
      const ev = model.evidence(replay.finalState);
      expect(ev.implementationHash).toMatch(SHA256_RE);
      expect(ev.equationSetHash).toMatch(SHA256_RE);
      expect(ev.turbulenceStateHash).toMatch(SHA256_RE);
      expect(ev.verificationHash).toMatch(SHA256_RE);
      expect(ev.replayHash).toMatch(SHA256_RE);
      expect(ev.verdict).toBe('UNPROVEN');
      expect(ev.capabilityStatus).toBe('IMPLEMENTED_UNPROVEN');
      expect(ev.failureCodes).toContain('EXTERNAL_CFD_BENCHMARK_UNVERIFIED');

      const g64 = await HardAcceptanceGate064.evaluate();
      expect(g64.passed).toBe(true);
      expect(g64.productionCapable).toBe(false);
      expect(g64.criteria.meanFlowCouplingReal).toBe(true);
      expect(g64.criteria.determinismVerified).toBe(true);
      expect(g64.criteria.evidenceComplete).toBe(true);
      expect(SstKomegaConstants.betaStar).toBe(0.09);
    });
  });
});
