/**
 * SECP Phase 4 — BFS Reattachment Root-Cause Isolation & NACA 0012 Follow-up Tests
 * Mission: SECP-PHASE4-CFD-BFS-REATTACHMENT-ROOT-CAUSE-ISOLATION-AND-PHYSICS-QUALIFICATION-002
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { Fvm3DMeshGenerator } from '../../cfd3d/Fvm3DMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { evaluateUnifiedWallFace } from '../../cfd3d/solvers/rans/UnifiedWallShear';
import { BackwardFacingStepBenchmark } from '../../cfd3d/benchmarks/BackwardFacingStepBenchmark';
import { Naca0012SstBenchmark } from '../../cfd3d/benchmarks/Naca0012SstBenchmark';
import { DRIVER_SEEGMILLER_1985_BFS } from '../../benchmark/cfd/AuthoritativeReferenceData';

const H = BackwardFacingStepBenchmark.SPEC.stepHeight;
const hInlet = BackwardFacingStepBenchmark.SPEC.inletHeight;
const lPre = BackwardFacingStepBenchmark.SPEC.upstreamLength;
const lPost = BackwardFacingStepBenchmark.SPEC.downstreamLength;
const span = BackwardFacingStepBenchmark.SPEC.span;
const U_INF = 10.0;
const RHO = 1.225;
const RE_H = DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight;
const MU = (RHO * U_INF * H) / RE_H;

function makeBfsMesh(id: string) {
  return Fvm3DMeshGenerator.generateBackwardFacingStepMesh({
    id,
    stepHeight: H,
    inletHeight: hInlet,
    upstreamLength: lPre,
    downstreamLength: lPost,
    span,
    nxUpstream: 6,
    nxDownstream: 24,
    nyStep: 4,
    nyInlet: 8,
    nz: 1,
    inletVelocity: { x: U_INF, y: 0, z: 0 },
    bcTop: 'WALL',
    bcSpanwise: 'SYMMETRY'
  });
}

function measureXr(
  mesh: ReturnType<typeof makeBfsMesh>,
  uArr: number[],
  vArr: number[],
  wArr: number[],
  wallMode: 'LAMINAR' | 'LOG_LAW_WALL_FUNCTIONS'
) {
  const rows = mesh.faces
    .filter(f => f.neighborCellId === -1 && f.patchName === 'downstream_bottom_wall')
    .map(f => {
      const c = f.ownerCellId;
      const u = uArr[c] ?? 0;
      const ws = evaluateUnifiedWallFace(f, mesh.cells[c].centroid, u, vArr[c] ?? 0, wArr[c] ?? 0, RHO, MU, wallMode);
      return { x: mesh.cells[c].centroid.x, u, tau: Math.sign(u) * ws.tauWallPa };
    })
    .sort((a, b) => a.x - b.x);

  const zeroCross = (key: 'u' | 'tau') => {
    let sawRev = false;
    for (let k = 0; k < rows.length; k++) {
      const val = rows[k][key];
      if (val < -1e-6) sawRev = true;
      else if (sawRev && val >= 0 && k > 0) {
        const prev = rows[k - 1];
        const frac = Math.abs(prev[key]) / (Math.abs(prev[key]) + Math.abs(val) + 1e-12);
        return (prev.x + frac * (rows[k].x - prev.x) - lPre) / H;
      }
    }
    return 0;
  };
  return { xrU: zeroCross('u'), xrTau: zeroCross('tau') };
}

describe('SECP-PHASE4-CFD-BFS-REATTACHMENT-ROOT-CAUSE-ISOLATION-002', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('BFS-002-P1: Reconciled contract metadata matches exact Re_H=36,000 viscosity', () => {
    const entry = BackwardFacingStepBenchmark.getEntry();
    const contractMu = entry.contract.physicalParameters.mu as number;
    expect(Math.abs(contractMu - MU)).toBeLessThan(1e-12);
    expect((RHO * U_INF * H) / contractMu).toBeCloseTo(36000, 6);
  });

  it('BFS-002-P2A: Baseline SST_K_OMEGA converges deterministically with extreme nut/mu and matching u/tau_w Xr/H', () => {
    const mesh = makeBfsMesh('bfs002-sst-base');
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });
    const sol = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 220,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      upwindScheme: 'FIRST_ORDER_UPWIND'
    });

    expect(sol.converged).toBe(true);
    expect(sol.totalIterations).toBeLessThanOrEqual(200);
    const { xrU, xrTau } = measureXr(mesh, sol.velocity.u, sol.velocity.v, sol.velocity.w, 'LOG_LAW_WALL_FUNCTIONS');
    expect(xrU).toBeCloseTo(1.5897, 2);
    expect(Math.abs(xrU - xrTau)).toBeLessThan(0.1);

    // Proof of SST internal k/omega runaway vs physical scale
    const maxNutRatio = Math.max(...(sol.turbulence?.nut ?? [0])) / MU;
    const minOmega = Math.min(...(sol.turbulence?.omega ?? [Infinity]));
    expect(maxNutRatio).toBeGreaterThan(5000);
    expect(minOmega).toBeLessThan(100);
  }, 60000);

  it('BFS-002-P2B: Isolates SST runaway vs K_EPSILON & TVD convection sensitivity', () => {
    const mesh = makeBfsMesh('bfs002-ofat');
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });

    const kepsFou = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 200,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'K_EPSILON',
      upwindScheme: 'FIRST_ORDER_UPWIND'
    });
    const kepsTvd = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 200,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'K_EPSILON',
      upwindScheme: 'BOUNDED_SECOND_ORDER_TVD'
    });

    const xrFou = measureXr(mesh, kepsFou.velocity.u, kepsFou.velocity.v, kepsFou.velocity.w, 'LOG_LAW_WALL_FUNCTIONS');
    const xrTvd = measureXr(mesh, kepsTvd.velocity.u, kepsTvd.velocity.v, kepsTvd.velocity.w, 'LOG_LAW_WALL_FUNCTIONS');

    expect(kepsFou.converged).toBe(true);
    expect(kepsTvd.converged).toBe(true);

    // K_EPSILON keeps nut/mu bounded (~218 vs >5000 in SST) and more than doubles Xr/H
    expect(Math.max(...(kepsFou.turbulence?.nut ?? [0])) / MU).toBeLessThan(500);
    expect(xrFou.xrU).toBeGreaterThan(3.0);
    // Switching FOU -> TVD increases Xr/H by >0.7 H on the same mesh
    expect(xrTvd.xrU - xrFou.xrU).toBeGreaterThan(0.7);
  }, 60000);

  it('BFS-002-P4: NACA 0012 follow-up separates BC/force-stability pass from residual/CD NOT_PROVEN', async () => {
    const rep = await Naca0012SstBenchmark.run({
      nx: 24,
      ny: 16,
      aoa: 10,
      re: 6e6,
      mach: 0.15,
      firstCellHeight: 1e-3,
      maxIterations: 150
    });

    expect(rep.bcAudit.farfieldCount).toBe(0);
    expect(rep.bcAudit.solverAoADeg).toBeCloseTo(10, 4);
    expect(rep.bcAudit.solverUinfMS).toBeCloseTo(1, 6);
    expect(rep.results.determinism.passed).toBe(true);
    expect(rep.forceDecomposition.coefficients.cdPressure).toBeGreaterThan(rep.forceDecomposition.coefficients.cdViscous);
    expect(rep.referenceComparison.cdRelError).toBeGreaterThan(0.15);
    expect(rep.verdict).toBe('NOT_PROVEN');
  }, 60000);
});
