import { describe, it, expect, beforeAll } from 'vitest';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { SstIndependentVerifier } from '../../cfd3d/solvers/rans/SstIndependentVerifier';
import { RealizabilityChecker } from '../../cfd3d/solvers/rans/RealizabilityChecker';
import { TurbulenceModelState } from '../../cfd3d/solvers/rans/TurbulenceModelContract';
import { RansFieldState } from '../../cfd3d/solvers/rans/RansSolverTypes';
import {
  evaluateUnifiedWallFace,
  isWallBoundaryType,
  KAPPA
} from '../../cfd3d/solvers/rans/UnifiedWallShear';
import { Fvm3DMeshGenerator } from '../../cfd3d/Fvm3DMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { DRIVER_SEEGMILLER_1985_BFS } from '../../benchmark/cfd/AuthoritativeReferenceData';

function makeSingleCellState(params: {
  k: number;
  omega: number;
  y: number;
  gradU: [[number, number, number], [number, number, number], [number, number, number]];
  gradK?: [number, number, number];
  gradOmega?: [number, number, number];
  rho: number;
  mu: number;
}): { state: TurbulenceModelState; rans: RansFieldState; model: SstKomegaModel } {
  const model = new SstKomegaModel();
  const gk = params.gradK ?? [0, 0, 0];
  const gom = params.gradOmega ?? [0, 0, 0];
  const state: TurbulenceModelState = {
    modelIdentity: model.getIdentity(),
    fields: { k: [params.k], omega: [params.omega] },
    gradients: { grad_k: [gk], grad_omega: [gom], grad_U: [params.gradU] },
    production: [0],
    dissipation: [0],
    turbulentViscosity: [0],
    wallDistance: [params.y],
    validity: true,
    diagnostics: { density: params.rho, viscosity: params.mu },
    stateHash: 'unit-audit-003'
  };
  const rans: RansFieldState = {
    stateId: 'rans-unit-audit-003',
    meanVelocity: [[1, 0, 0]],
    meanPressure: [0],
    turbulenceVariables: { k: [params.k], omega: [params.omega], inletK: [params.k], inletOmega: [params.omega] },
    turbulentViscosity: [0],
    gradients: { grad_U: [params.gradU], grad_k: [gk], grad_omega: [gom] },
    hash: 'unit-audit-003',
    timestamp: '2026-12-25T00:00:00.000Z'
  };
  return { state, rans, model };
}

function strainMagnitude(gradU: [[number, number, number], [number, number, number], [number, number, number]]): number {
  let s2 = 0;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const sij = 0.5 * (gradU[r][c] + gradU[c][r]);
      s2 += sij * sij;
    }
  }
  return Math.sqrt(2.0 * s2);
}

function buildBfsMesh() {
  const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
  return Fvm3DMeshGenerator.generateBackwardFacingStepMesh({
    id: 'bfs-audit-003-test',
    stepHeight: H,
    inletHeight: DRIVER_SEEGMILLER_1985_BFS.inletHeightM,
    upstreamLength: 4 * H,
    downstreamLength: 20 * H,
    span: H,
    nxUpstream: 6,
    nxDownstream: 24,
    nyStep: 4,
    nyInlet: 8,
    nz: 1,
    inletVelocity: { x: 10.0, y: 0, z: 0 },
    bcTop: 'WALL',
    bcSpanwise: 'SYMMETRY'
  });
}

function computeReattachmentXrOverH(
  mesh: ReturnType<typeof buildBfsMesh>,
  u: readonly number[],
  lPre: number,
  H: number
): { sawRev: boolean; xrU: number } {
  const nearWall = mesh.faces
    .filter(f => f.neighborCellId === -1 && f.patchName === 'downstream_bottom_wall')
    .map(f => ({ x: mesh.cells[f.ownerCellId].centroid.x, u: u[f.ownerCellId] }))
    .sort((a, b) => a.x - b.x);
  let sawRev = false;
  let xrU = 0;
  for (let i = 0; i < nearWall.length; i++) {
    if (nearWall[i].u < -1e-6) {
      sawRev = true;
    } else if (sawRev && nearWall[i].u >= 0 && i > 0) {
      const p = nearWall[i - 1];
      const c = nearWall[i];
      xrU = (p.x + (Math.abs(p.u) / (Math.abs(p.u) + Math.abs(c.u) + 1e-12)) * (c.x - p.x) - lPre) / H;
      break;
    }
  }
  return { sawRev, xrU };
}

describe('SECP-PHASE4-CFD-SST-KOMEGA-MATHEMATICAL-IMPLEMENTATION-AUDIT-003', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('matches canonical Menter (2003) SST k-omega constants exactly', () => {
    expect(SstKomegaConstants.sigmaK1).toBeCloseTo(0.85, 12);
    expect(SstKomegaConstants.sigmaK2).toBeCloseTo(1.00, 12);
    expect(SstKomegaConstants.sigmaOmega1).toBeCloseTo(0.50, 12);
    expect(SstKomegaConstants.sigmaOmega2).toBeCloseTo(0.856, 12);
    expect(SstKomegaConstants.beta1).toBeCloseTo(0.075, 12);
    expect(SstKomegaConstants.beta2).toBeCloseTo(0.0828, 12);
    expect(SstKomegaConstants.betaStar).toBeCloseTo(0.09, 12);
    expect(SstKomegaConstants.alpha1).toBeCloseTo(5.0 / 9.0, 12);
    expect(SstKomegaConstants.alpha2).toBeCloseTo(0.44, 12);
    expect(SstKomegaConstants.gamma1).toBeCloseTo(5.0 / 9.0, 12);
    expect(SstKomegaConstants.gamma2).toBeCloseTo(0.44, 12);
    expect(SstKomegaConstants.a1).toBeCloseTo(0.31, 12);
    expect(SstKomegaConstants.kappa).toBeCloseTo(0.41, 12);
  });

  it('matches independent Menter (2003) formulas term-by-term and obeys dimensional density/viscosity scaling', () => {
    const rho = 1.225;
    const mu = 1.789e-5;
    const k = 0.25;
    const omega = 120.0;
    const y = 0.015;
    const gradU: [[number, number, number], [number, number, number], [number, number, number]] = [
      [0.2, 45.0, 0.0],
      [0.0, -0.2, 0.0],
      [0.0, 0.0, 0.0]
    ];
    const gradK: [number, number, number] = [0.5, 1.2, 0.0];
    const gradOmega: [number, number, number] = [10.0, 25.0, 0.0];

    const { state, rans, model } = makeSingleCellState({ k, omega, y, gradU, gradK, gradOmega, rho, mu });
    const ev = model.evaluate(state, rans, { density: rho, viscosity: mu });
    expect(ev.validity).toBe(true);

    // Independent formula evaluation
    const C = SstKomegaConstants;
    const nu = mu / rho;
    const S = strainMagnitude(gradU);
    const gkDotGom = gradK[0] * gradOmega[0] + gradK[1] * gradOmega[1] + gradK[2] * gradOmega[2];
    const cdKw = Math.max((2 * rho * C.sigmaOmega2 * gkDotGom) / omega, 1e-10);
    const arg1 = Math.min(
      Math.max(Math.sqrt(k) / (C.betaStar * omega * y), (500 * nu) / (y * y * omega)),
      (4 * rho * C.sigmaOmega2 * k) / (cdKw * y * y)
    );
    const expF1 = Math.tanh(arg1 ** 4);
    const arg2 = Math.max((2 * Math.sqrt(k)) / (C.betaStar * omega * y), (500 * nu) / (y * y * omega));
    const expF2 = Math.tanh(arg2 ** 2);
    const expMut = (C.a1 * rho * k) / Math.max(C.a1 * omega, S * expF2);
    const expPk = Math.min(expMut * S * S, 10 * C.betaStar * rho * k * omega);
    const expDk = C.betaStar * rho * k * omega;
    const expAlpha = expF1 * C.alpha1 + (1 - expF1) * C.alpha2;
    const expBeta = expF1 * C.beta1 + (1 - expF1) * C.beta2;
    const expPom = (expAlpha * rho * expPk) / expMut;
    const expDom = expBeta * rho * omega * omega;
    const expCD = 2 * (1 - expF1) * rho * C.sigmaOmega2 * (gkDotGom / omega);

    expect((ev.diagnostics.F1 as number[])[0]).toBeCloseTo(expF1, 12);
    expect((ev.diagnostics.F2 as number[])[0]).toBeCloseTo(expF2, 12);
    expect(ev.turbulentViscosity[0]).toBeCloseTo(expMut, 12);
    expect(ev.production[0]).toBeCloseTo(expPk, 10);
    expect(ev.dissipation[0]).toBeCloseTo(expDk, 10);
    expect((ev.diagnostics.omegaProduction as number[])[0]).toBeCloseTo(expPom, 8);
    expect((ev.diagnostics.omegaDissipation as number[])[0]).toBeCloseTo(expDom, 8);
    expect((ev.diagnostics.crossDiffusion as number[])[0]).toBeCloseTo(expCD, 8);

    // Dimensional scaling: scale (rho, mu) by factor s=3 -> kinematic nu, F1, F2, nu_t, and per-mass source terms stay invariant
    const s = 3.0;
    const evScaled = model.evaluate(state, rans, { density: rho * s, viscosity: mu * s });
    expect((evScaled.diagnostics.F1 as number[])[0]).toBeCloseTo((ev.diagnostics.F1 as number[])[0], 10);
    expect((evScaled.diagnostics.F2 as number[])[0]).toBeCloseTo((ev.diagnostics.F2 as number[])[0], 10);
    expect(evScaled.turbulentViscosity[0] / (rho * s)).toBeCloseTo(ev.turbulentViscosity[0] / rho, 11);
    expect(evScaled.production[0] / (rho * s)).toBeCloseTo(ev.production[0] / rho, 10);
    expect(evScaled.dissipation[0] / (rho * s)).toBeCloseTo(ev.dissipation[0] / rho, 10);
    expect((evScaled.diagnostics.omegaProduction as number[])[0] / (rho * s)).toBeCloseTo(
      (ev.diagnostics.omegaProduction as number[])[0] / rho,
      10
    );
    expect((evScaled.diagnostics.omegaDissipation as number[])[0] / (rho * s)).toBeCloseTo(
      (ev.diagnostics.omegaDissipation as number[])[0] / rho,
      10
    );
    expect((evScaled.diagnostics.crossDiffusion as number[])[0] / (rho * s)).toBeCloseTo(
      (ev.diagnostics.crossDiffusion as number[])[0] / rho,
      10
    );
  });

  it('satisfies positivity, blending bounds [0,1], and near-wall vs freestream asymptotic limits', () => {
    const rho = 1.225;
    const mu = 1.789e-5;
    const zeroGradU: [[number, number, number], [number, number, number], [number, number, number]] = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0]
    ];

    const nearWall = makeSingleCellState({
      k: 0.05,
      omega: 200,
      y: 1e-4,
      gradU: zeroGradU,
      gradK: [0, 1, 0],
      gradOmega: [0, 1, 0],
      rho,
      mu
    });
    const evWall = nearWall.model.evaluate(nearWall.state, nearWall.rans, { density: rho, viscosity: mu });
    expect((evWall.diagnostics.F1 as number[])[0]).toBeGreaterThan(0.999);
    expect((evWall.diagnostics.F2 as number[])[0]).toBeGreaterThan(0.999);
    expect(evWall.turbulentViscosity[0]).toBeGreaterThanOrEqual(0);

    const farField = makeSingleCellState({
      k: 1e-3,
      omega: 100,
      y: 50.0,
      gradU: zeroGradU,
      gradK: [0, 1e-2, 0],
      gradOmega: [0, 1e-2, 0],
      rho,
      mu
    });
    const evFar = farField.model.evaluate(farField.state, farField.rans, { density: rho, viscosity: mu });
    expect((evFar.diagnostics.F1 as number[])[0]).toBeLessThan(1e-6);
    expect((evFar.diagnostics.F2 as number[])[0]).toBeLessThan(1e-4);
    expect(evFar.turbulentViscosity[0]).toBeGreaterThanOrEqual(0);
  });

  it('enforces the Bradshaw eddy-viscosity limiter and 10*betaStar*rho*k*omega production limiter strictly', () => {
    const rho = 1.225;
    const mu = 4.3215e-6;
    const k = 1.0;
    const omega = 50.0;
    const y = 1e-3; // F2 ~ 1

    // Low strain: S * F2 < a1 * omega -> Bradshaw inactive, mu_t = rho * k / omega
    const lowShear: [[number, number, number], [number, number, number], [number, number, number]] = [
      [0, 5.0, 0],
      [0, 0, 0],
      [0, 0, 0]
    ];
    const cLow = makeSingleCellState({ k, omega, y, gradU: lowShear, rho, mu });
    const evLow = cLow.model.evaluate(cLow.state, cLow.rans, { density: rho, viscosity: mu });
    expect(evLow.turbulentViscosity[0]).toBeCloseTo((rho * k) / omega, 12);

    // High strain: S * F2 >> a1 * omega -> Bradshaw active & production capped at 10 * betaStar * rho * k * omega
    const highShear: [[number, number, number], [number, number, number], [number, number, number]] = [
      [0, 5000.0, 0],
      [0, 0, 0],
      [0, 0, 0]
    ];
    const cHigh = makeSingleCellState({ k, omega, y, gradU: highShear, rho, mu });
    const evHigh = cHigh.model.evaluate(cHigh.state, cHigh.rans, { density: rho, viscosity: mu });
    const f2 = (evHigh.diagnostics.F2 as number[])[0];
    const expectedMutBrad = (SstKomegaConstants.a1 * rho * k) / (5000.0 * f2);
    const expectedPkCap = 10.0 * SstKomegaConstants.betaStar * rho * k * omega;
    expect(evHigh.turbulentViscosity[0]).toBeCloseTo(expectedMutBrad, 12);
    expect(evHigh.production[0]).toBeCloseTo(expectedPkCap, 10);
    expect(evHigh.dissipation[0]).toBeCloseTo(SstKomegaConstants.betaStar * rho * k * omega, 10);
  });

  it('produces zero production at zero strain and exact equilibrium Pk == Dk at balanced shear', () => {
    const rho = 1.225;
    const mu = 1.789e-5;
    const k = 0.4;
    const omega = 80.0;
    const y = 0.005;

    const zeroGradU: [[number, number, number], [number, number, number], [number, number, number]] = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0]
    ];
    const cZero = makeSingleCellState({ k, omega, y, gradU: zeroGradU, rho, mu });
    const evZero = cZero.model.evaluate(cZero.state, cZero.rans, { density: rho, viscosity: mu });
    expect(evZero.production[0]).toBe(0);
    expect((evZero.diagnostics.omegaProduction as number[])[0]).toBe(0);
    expect(evZero.dissipation[0]).toBeCloseTo(SstKomegaConstants.betaStar * rho * k * omega, 12);

    // Equilibrium strain where mu_t * S^2 == betaStar * rho * k * omega with Bradshaw inactive (S = sqrt(betaStar) * omega = 0.3 * omega < 0.31 * omega)
    const eqS = Math.sqrt(SstKomegaConstants.betaStar) * omega;
    const eqGradU: [[number, number, number], [number, number, number], [number, number, number]] = [
      [0, eqS, 0],
      [0, 0, 0],
      [0, 0, 0]
    ];
    const cEq = makeSingleCellState({ k, omega, y, gradU: eqGradU, rho, mu });
    const evEq = cEq.model.evaluate(cEq.state, cEq.rans, { density: rho, viscosity: mu });
    expect(evEq.production[0]).toBeCloseTo(evEq.dissipation[0], 10);
  });

  it('preserves cross-diffusion sign symmetry and suppresses cross-diffusion when F1 = 1', () => {
    const rho = 1.225;
    const mu = 1.789e-5;
    const zeroGradU: [[number, number, number], [number, number, number], [number, number, number]] = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0]
    ];

    const pos = makeSingleCellState({
      k: 0.1,
      omega: 100,
      y: 20.0,
      gradU: zeroGradU,
      gradK: [1.0, 2.0, 0],
      gradOmega: [3.0, 4.0, 0],
      rho,
      mu
    });
    const neg = makeSingleCellState({
      k: 0.1,
      omega: 100,
      y: 20.0,
      gradU: zeroGradU,
      gradK: [1.0, 2.0, 0],
      gradOmega: [-3.0, -4.0, 0],
      rho,
      mu
    });
    const wall = makeSingleCellState({
      k: 0.1,
      omega: 100,
      y: 1e-4,
      gradU: zeroGradU,
      gradK: [1.0, 2.0, 0],
      gradOmega: [3.0, 4.0, 0],
      rho,
      mu
    });

    const evPos = pos.model.evaluate(pos.state, pos.rans, { density: rho, viscosity: mu });
    const evNeg = neg.model.evaluate(neg.state, neg.rans, { density: rho, viscosity: mu });
    const evWall = wall.model.evaluate(wall.state, wall.rans, { density: rho, viscosity: mu });

    const cdPos = (evPos.diagnostics.crossDiffusion as number[])[0];
    const cdNeg = (evNeg.diagnostics.crossDiffusion as number[])[0];
    const cdWall = (evWall.diagnostics.crossDiffusion as number[])[0];

    expect(cdPos).toBeGreaterThan(0);
    expect(cdNeg).toBeLessThan(0);
    expect(Math.abs(cdPos + cdNeg) / cdPos).toBeLessThan(1e-10);
    expect(Math.abs(cdWall)).toBeLessThan(1e-12);
  });

  it('locks omega_P algebraically to u_tau / (sqrt(beta*) * kappa * d_w) under LOG_LAW_WALL_FUNCTIONS', () => {
    const mesh = buildBfsMesh();
    const rho = 1.225;
    const mu = (rho * 10.0 * DRIVER_SEEGMILLER_1985_BFS.stepHeightM) / DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight;
    const model = new SstKomegaModel();
    const n = mesh.cells.length;
    const u = mesh.cells.map(() => [5.0, 0.0, 0.0] as [number, number, number]);
    const k = new Array(n).fill(0.1);
    const omega = new Array(n).fill(200.0);
    const gradU = Array.from({ length: n }, () => [
      [0, 0, 0] as readonly [number, number, number],
      [0, 0, 0] as readonly [number, number, number],
      [0, 0, 0] as readonly [number, number, number]
    ]);
    const wallDist = mesh.cells.map(() => 0.005);

    const state: TurbulenceModelState = {
      modelIdentity: model.getIdentity(),
      fields: { k, omega },
      gradients: {
        grad_k: Array.from({ length: n }, () => [0, 0, 0] as [number, number, number]),
        grad_omega: Array.from({ length: n }, () => [0, 0, 0] as [number, number, number]),
        grad_U: gradU
      },
      production: new Array(n).fill(0),
      dissipation: new Array(n).fill(0),
      turbulentViscosity: new Array(n).fill(mu * 10),
      wallDistance: wallDist,
      validity: true,
      diagnostics: { density: rho, viscosity: mu },
      stateHash: 'wall-lock-003'
    };
    const rans: RansFieldState = {
      stateId: 'wall-lock-003',
      meanVelocity: u,
      meanPressure: new Array(n).fill(0),
      turbulenceVariables: { k, omega, inletK: [0.1], inletOmega: [200.0] },
      turbulentViscosity: new Array(n).fill(mu * 10),
      gradients: { grad_U: gradU, grad_k: state.gradients.grad_k!, grad_omega: state.gradients.grad_omega! },
      hash: 'wall-lock-003',
      timestamp: '2026-12-25T00:00:00.000Z'
    };

    const evaluated = model.evaluate(state, rans, { density: rho, viscosity: mu });
    const systems = model.assembleTransportEquations(mesh, evaluated, rans, { density: rho, viscosity: mu, isConstant: true }, 'LOG_LAW_WALL_FUNCTIONS');
    const omegaSys = systems[1];

    // Pick cell 1 (single downstream_bottom_wall face, non-corner)
    const wallFace = mesh.faces.find(f => f.neighborCellId === -1 && f.patchName === 'downstream_bottom_wall' && f.ownerCellId === 1)!;
    const owner = wallFace.ownerCellId;
    const ws = evaluateUnifiedWallFace(wallFace, mesh.cells[owner].centroid, 5.0, 0.0, 0.0, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');
    const expectedOmegaP = ws.uTau / (Math.sqrt(SstKomegaConstants.betaStar) * KAPPA * ws.dWall);

    expect(omegaSys.matrix.get(owner, owner)).toBe(1.0);
    expect(omegaSys.rhs.get(owner)).toBeCloseTo(expectedOmegaP, 6);
    for (const [col, val] of omegaSys.matrix.rowAccess(owner).entries()) {
      if (col !== owner) expect(val).toBe(0);
    }
  });

  it('is deterministic and SstIndependentVerifier detects Boussinesq realizability violations', () => {
    const rho = 1.225;
    const mu = 1.789e-5;
    const gradU: [[number, number, number], [number, number, number], [number, number, number]] = [
      [0, 12.0, 0],
      [0, 0, 0],
      [0, 0, 0]
    ];
    const c1 = makeSingleCellState({ k: 0.5, omega: 50, y: 0.01, gradU, rho, mu });
    const ev1 = c1.model.evaluate(c1.state, c1.rans, { density: rho, viscosity: mu });
    const ev2 = c1.model.evaluate(c1.state, c1.rans, { density: rho, viscosity: mu });
    expect(ev1.stateHash).toBe(ev2.stateHash);
    expect(SstIndependentVerifier.verify(ev1).isValid).toBe(true);

    // Near wall (F2 = 1), Bradshaw limiter bounds 2*mu_t*|dUdx| <= a1*rho*k < (2/3)*rho*k, preserving realizability.
    const extGradU: [[number, number, number], [number, number, number], [number, number, number]] = [
      [100.0, 0, 0],
      [0, -100.0, 0],
      [0, 0, 0]
    ];
    const cExtWall = makeSingleCellState({ k: 1.0, omega: 50.0, y: 0.005, gradU: extGradU, rho, mu });
    const evExtWall = cExtWall.model.evaluate(cExtWall.state, cExtWall.rans, { density: rho, viscosity: mu });
    expect(RealizabilityChecker.check(evExtWall).realizable).toBe(true);

    // Far from wall (F2 -> 0), Bradshaw limiter is inactive so extreme extensional strain forces Rxx = 2/3*rho*k - 2*mu_t*dUdx < 0.
    const cExtFar = makeSingleCellState({ k: 1.0, omega: 50.0, y: 50.0, gradU: extGradU, rho, mu });
    const evExtFar = cExtFar.model.evaluate(cExtFar.state, cExtFar.rans, { density: rho, viscosity: mu });
    expect((evExtFar.diagnostics.F2 as number[])[0]).toBeLessThan(1e-4);
    expect(RealizabilityChecker.check(evExtFar).realizable).toBe(false);
    expect(SstIndependentVerifier.verify(evExtFar).realizabilityPassed).toBe(false);
  });

  it('reproduces controlled BFS SST vs WALL_RESOLVED_LOW_RE vs algebraic K_EPSILON comparison with zero realizability failures', () => {
    const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
    const lPre = 4 * H;
    const rho = 1.225;
    const mu = (rho * 10.0 * H) / DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight;
    const mesh = buildBfsMesh();
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: rho, viscosityPaS: mu });

    const solLogLaw = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 200,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      upwindScheme: 'FIRST_ORDER_UPWIND',
      wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
    });
    const rLog = computeReattachmentXrOverH(mesh, solLogLaw.velocity.u, lPre, H);
    const turbLog = solLogLaw.turbulence!;
    const nutMuLogMax = Math.max(...turbLog.nut) / mu;
    const omLogMin = Math.min(...(turbLog.omega ?? []));
    const kLogMax = Math.max(...turbLog.k);

    expect(solLogLaw.converged).toBe(true);
    expect(rLog.sawRev).toBe(true);
    expect(rLog.xrU).toBeCloseTo(1.5897, 2);
    expect(kLogMax).toBeGreaterThan(10.0);
    expect(omLogMin).toBeLessThan(50.0);
    expect(nutMuLogMax).toBeGreaterThan(7000.0);

    // Check realizability using solver's exact cellWallDist (not SstWallDistance FvmMesh3D fallback)
    const wallCentroids = mesh.faces.filter(f => isWallBoundaryType(f.boundaryType)).map(f => f.centroid);
    const cellWallDist = mesh.cells.map(cell => {
      let minD = 1e9;
      for (const wf of wallCentroids) {
        const d = Math.hypot(cell.centroid.x - wf.x, cell.centroid.y - wf.y, cell.centroid.z - wf.z);
        if (d < minD) minD = d;
      }
      return Math.max(minD, 1e-6);
    });
    const nC = mesh.cells.length;
    const ggGrad = (phi: readonly number[], wallZero: boolean): [number, number, number][] => {
      const g: [number, number, number][] = Array.from({ length: nC }, () => [0, 0, 0]);
      for (const f of mesh.faces) {
        const oc = f.ownerCellId;
        const nc = f.neighborCellId;
        let pf = phi[oc];
        if (nc >= 0) pf = 0.5 * (phi[oc] + phi[nc]);
        else if (wallZero && isWallBoundaryType(f.boundaryType)) pf = 0;
        const ax = f.normal.x * f.area;
        const ay = f.normal.y * f.area;
        const az = f.normal.z * f.area;
        g[oc][0] += pf * ax; g[oc][1] += pf * ay; g[oc][2] += pf * az;
        if (nc >= 0) { g[nc][0] -= pf * ax; g[nc][1] -= pf * ay; g[nc][2] -= pf * az; }
      }
      for (let i = 0; i < nC; i++) {
        const vol = Math.max(mesh.cells[i].volume, 1e-18);
        g[i][0] /= vol; g[i][1] /= vol; g[i][2] /= vol;
      }
      return g;
    };
    const gu = ggGrad(solLogLaw.velocity.u, true);
    const gv = ggGrad(solLogLaw.velocity.v, true);
    const gw = ggGrad(solLogLaw.velocity.w, true);
    const gradU = Array.from({ length: nC }, (_, i) => [gu[i], gv[i], gw[i]]);
    const sst = new SstKomegaModel();
    const evBfs = sst.evaluate({
      modelIdentity: sst.getIdentity(),
      fields: { k: [...turbLog.k], omega: [...(turbLog.omega ?? [])] },
      gradients: { grad_k: ggGrad(turbLog.k, false), grad_omega: ggGrad(turbLog.omega ?? [], false), grad_U: gradU },
      production: new Array(nC).fill(0),
      dissipation: new Array(nC).fill(0),
      turbulentViscosity: [...turbLog.nut],
      wallDistance: cellWallDist,
      validity: true,
      diagnostics: {},
      stateHash: 'bfs-realizability-003'
    }, undefined, { density: rho, viscosity: mu });
    expect(RealizabilityChecker.check(evBfs).realizable).toBe(true);

    // WALL_RESOLVED_LOW_RE on identical mesh raises omMin and cuts max nut/mu sharply
    const solLowRe = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 200,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      upwindScheme: 'FIRST_ORDER_UPWIND',
      wallTreatment: 'WALL_RESOLVED_LOW_RE'
    });
    const rLowRe = computeReattachmentXrOverH(mesh, solLowRe.velocity.u, lPre, H);
    const turbLowRe = solLowRe.turbulence!;
    const nutMuLowReMax = Math.max(...turbLowRe.nut) / mu;
    const omLowReMin = Math.min(...(turbLowRe.omega ?? []));
    expect(omLowReMin).toBeGreaterThan(omLogMin * 5);
    expect(nutMuLowReMax).toBeLessThan(nutMuLogMax * 0.2);
    expect(rLowRe.xrU).toBeGreaterThan(rLog.xrU + 1.0);

    // Algebraic K_EPSILON baseline on identical mesh
    const solKeps = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 200,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'K_EPSILON',
      upwindScheme: 'FIRST_ORDER_UPWIND'
    });
    const rKeps = computeReattachmentXrOverH(mesh, solKeps.velocity.u, lPre, H);
    const nutMuKepsMax = Math.max(...solKeps.turbulence!.nut) / mu;
    expect(solKeps.converged).toBe(true);
    expect(nutMuKepsMax).toBeLessThan(300.0);
    expect(rKeps.xrU).toBeGreaterThan(3.0);
    // Still honestly well below Driver & Seegmiller (1985) Xr/H = 6.26
    expect(Math.abs(rLog.xrU - DRIVER_SEEGMILLER_1985_BFS.reattachmentLengthXrOverH)).toBeGreaterThan(4.0);
  });

  it('proves NACA 0012 inner k/omega linear solves converge cleanly while outer residuals remain elevated', () => {
    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 10.0,
      numSurfacePoints: 36,
      numNormalLayers: 24,
      numSpanwiseLayers: 1,
      firstCellHeight: 1e-3,
      growthRate: 1.15,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: 10
    });
    const mu = (1.225 * 1.0 * 1.0) / 6e6;
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: 1.225, viscosityPaS: mu });
    Fvm3DNavierStokesSolver.sstDiagnosticCapture = {};
    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 100,
        continuityTol: 1e-4,
        momentumTol: 1.5e-2,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: 'FIRST_ORDER_UPWIND'
      },
      undefined,
      0.2,
      1.0
    );
    const cap100 = Fvm3DNavierStokesSolver.sstDiagnosticCapture[100];
    const last = sol.iterationHistory[sol.iterationHistory.length - 1];
    expect(cap100).toBeDefined();
    expect(cap100.k.converged).toBe(true);
    expect(cap100.omega.converged).toBe(true);
    expect(cap100.k.GS_sweeps).toBeLessThanOrEqual(5);
    expect(cap100.omega.GS_sweeps).toBeLessThanOrEqual(5);
    expect(sol.converged).toBe(false);
    expect(last.kResidual).toBeGreaterThan(0.05);
    expect(last.omegaResidual).toBeGreaterThan(0.05);
  });
});
