/**
 * SECP-PHASE4-CFD-NUMERICAL-INTEGRITY-DEFECT-REMEDIATION-AND-REGRESSION-001
 *
 * Focused positive, negative, and adversarial tests for:
 *   - DEF-EUC-01: PressurePoissonIc0Pcg unit-norm RHS scaling & scale-invariant checks
 *   - DEF-EUC-02: ConservationEnforcementEngine moving-wall shaft/shear power input
 *   - DEF-EUC-03: EnergyEquationSolver dynamic domain X bounds & negative sink routing
 *   - DEF-EUC-04: Benchmark validity, honest convergence flags, and full-field hashes
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { solvePressurePoissonIc0Pcg } from '../../cfd3d/fvm/PressurePoissonIc0Pcg';
import { Fvm3DMeshGenerator } from '../../cfd3d/Fvm3DMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { ConservationEnforcementEngine } from '../../cfd3d/conservation/enforcement/ConservationEnforcementEngine';
import { EnergyEquationSolver, ThermalBCKind, ThermalMaterialProperties } from '../../cfd3d/solvers/thermal/EnergyEquationSolver';
import { BackwardFacingStepBenchmark } from '../../cfd3d/benchmarks/BackwardFacingStepBenchmark';
import { CFDBenchmarkCaseRegistry } from '../../benchmark/cfd/CFDBenchmarkCaseRegistry';
import { Naca0012SstBenchmark } from '../../cfd3d/benchmarks/Naca0012SstBenchmark';
import { ZpgFlatPlateBenchmark } from '../../cfd3d/benchmarks/ZpgFlatPlateBenchmark';
import { LidDrivenCavityBenchmark } from '../../cfd3d/benchmarks/LidDrivenCavityBenchmark';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function build2DPoissonGrid(nx: number, ny: number, kx: number, ky: number, dirichletAtLast: boolean) {
  const numCells = nx * ny;
  const idx = (i: number, j: number) => j * nx + i;
  const cellDiag = new Float64Array(numCells);
  const nbrs: { j: number; f: number }[][] = Array.from({ length: numCells }, () => []);
  const faceVals: number[] = [];

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c = idx(i, j);
      if (i + 1 < nx) {
        const nb = idx(i + 1, j);
        const f = faceVals.length;
        faceVals.push(kx);
        nbrs[c].push({ j: nb, f });
        nbrs[nb].push({ j: c, f });
        cellDiag[c] += kx;
        cellDiag[nb] += kx;
      }
      if (j + 1 < ny) {
        const nb = idx(i, j + 1);
        const f = faceVals.length;
        faceVals.push(ky);
        nbrs[c].push({ j: nb, f });
        nbrs[nb].push({ j: c, f });
        cellDiag[c] += ky;
        cellDiag[nb] += ky;
      }
    }
  }
  if (dirichletAtLast) {
    cellDiag[numCells - 1] += kx;
  }

  const faceOffDiag = new Float64Array(faceVals);
  const cellNbStart = new Int32Array(numCells + 1);
  const cellLowerStart = new Int32Array(numCells + 1);
  const nbIdxList: number[] = [];
  const nbFaceList: number[] = [];

  for (let c = 0; c < numCells; c++) {
    nbrs[c].sort((a, b) => a.j - b.j);
    cellNbStart[c] = nbIdxList.length;
    let lower = 0;
    for (const e of nbrs[c]) {
      nbIdxList.push(e.j);
      nbFaceList.push(e.f);
      if (e.j < c) lower++;
    }
    cellLowerStart[c + 1] = cellLowerStart[c] + lower;
  }
  cellNbStart[numCells] = nbIdxList.length;

  return {
    numCells,
    cellDiag,
    faceOffDiag,
    cellNbStart,
    cellNbIdx: new Int32Array(nbIdxList),
    cellNbFace: new Int32Array(nbFaceList),
    cellLowerStart
  };
}

function computeResidualNorm(g: ReturnType<typeof build2DPoissonGrid>, rhs: Float64Array, x: Float64Array): number {
  let sq = 0;
  for (let c = 0; c < g.numCells; c++) {
    let ax = g.cellDiag[c] * x[c];
    for (let k = g.cellNbStart[c]; k < g.cellNbStart[c + 1]; k++) {
      ax -= g.faceOffDiag[g.cellNbFace[k]] * x[g.cellNbIdx[k]];
    }
    const r = rhs[c] - ax;
    sq += r * r;
  }
  return Math.sqrt(sq);
}

describe('SECP-PHASE4-CFD-NUMERICAL-INTEGRITY-DEFECT-REMEDIATION-AND-REGRESSION-001', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  // ---------------------------------------------------------------------------
  // P0 — DEF-EUC-01: IC(0)-PCG machine-zero & adversarial matrix suite
  // ---------------------------------------------------------------------------
  it('DEF-EUC-01A: handles zero RHS, near-machine-zero RHS (1e-16, 1e-22), and scaled exact solutions without BREAKDOWN', () => {
    const g = build2DPoissonGrid(4, 4, 100.0, 100.0, true);

    // 1) Exact zero RHS
    const zeroRhs = new Float64Array(g.numCells);
    const xZero = new Float64Array(g.numCells);
    const rZero = solvePressurePoissonIc0Pcg({
      ...g, rhs: zeroRhs, hasOutlet: true, relTol: 1e-10, maxIterations: 50, solutionOut: xZero
    });
    expect(rZero.converged).toBe(true);
    expect(rZero.iterations).toBe(0);
    expect(rZero.relativeResidual).toBe(0);
    expect(rZero.failureReason).toBe('NONE');

    // 2) Near-machine-zero RHS with large diagonal (old rzOld = O(1e-34) tripped BREAKDOWN)
    for (const scale of [1e-16, 1e-22, 1.0]) {
      const rhs = new Float64Array(g.numCells);
      for (let c = 0; c < g.numCells; c++) rhs[c] = scale * (c % 2 === 0 ? 1.0 : -0.75);
      const rhsNorm = Math.sqrt(rhs.reduce((acc, v) => acc + v * v, 0));
      const x = new Float64Array(g.numCells);
      const res = solvePressurePoissonIc0Pcg({
        ...g, rhs, hasOutlet: true, relTol: 1e-10, maxIterations: 100, solutionOut: x
      });
      expect(res.converged).toBe(true);
      expect(res.failureReason).toBe('NONE');
      expect(res.relativeResidual).toBeLessThanOrEqual(1e-10);
      const trueRelRes = computeResidualNorm(g, rhs, x) / rhsNorm;
      expect(trueRelRes).toBeLessThanOrEqual(1e-9);
    }

    // 3) Exact solution verification: A * xExact = rhs
    const xExact = new Float64Array(g.numCells);
    for (let c = 0; c < g.numCells; c++) xExact[c] = 1e-16 * (c + 1);
    const rhsExact = new Float64Array(g.numCells);
    for (let c = 0; c < g.numCells; c++) {
      let ax = g.cellDiag[c] * xExact[c];
      for (let k = g.cellNbStart[c]; k < g.cellNbStart[c + 1]; k++) {
        ax -= g.faceOffDiag[g.cellNbFace[k]] * xExact[g.cellNbIdx[k]];
      }
      rhsExact[c] = ax;
    }
    const xSol = new Float64Array(g.numCells);
    const resExact = solvePressurePoissonIc0Pcg({
      ...g, rhs: rhsExact, hasOutlet: true, relTol: 1e-12, maxIterations: 100, solutionOut: xSol
    });
    expect(resExact.converged).toBe(true);
    expect(resExact.failureReason).toBe('NONE');
    for (let c = 0; c < g.numCells; c++) {
      expect(Math.abs(xSol[c] - xExact[c]) / Math.abs(xExact[c])).toBeLessThan(1e-9);
    }
  });

  it('DEF-EUC-01B: converges on anisotropic ill-conditioned SPD and fails closed on non-SPD, nullspace, non-finite, and exhaustion', () => {
    // 1) Anisotropic SPD (kx / ky = 1e4)
    const gAniso = build2DPoissonGrid(5, 5, 1e4, 1.0, true);
    const rhsAniso = new Float64Array(gAniso.numCells).fill(1.0);
    const xAniso = new Float64Array(gAniso.numCells);
    const rAniso = solvePressurePoissonIc0Pcg({
      ...gAniso, rhs: rhsAniso, hasOutlet: true, relTol: 1e-8, maxIterations: 200, solutionOut: xAniso
    });
    expect(rAniso.converged).toBe(true);
    expect(rAniso.failureReason).toBe('NONE');

    // 2) Pure Neumann constant nullspace RHS -> genuine BREAKDOWN
    const gNeu = build2DPoissonGrid(4, 4, 1.0, 1.0, false);
    const constRhs = new Float64Array(gNeu.numCells).fill(1.0);
    const xNeu = new Float64Array(gNeu.numCells);
    const rNeu = solvePressurePoissonIc0Pcg({
      ...gNeu, rhs: constRhs, hasOutlet: false, relTol: 1e-8, maxIterations: 50, solutionOut: xNeu
    });
    expect(rNeu.converged).toBe(false);
    expect(rNeu.failureReason).toBe('BREAKDOWN');

    // 3) Non-SPD matrix (negative diagonal & non-dominant diagonal)
    const gBad = build2DPoissonGrid(4, 4, 1.0, 1.0, true);
    const badDiag = new Float64Array(gBad.cellDiag);
    badDiag[0] = -2.0;
    const rhs = new Float64Array(gBad.numCells).fill(1.0);
    const xBad = new Float64Array(gBad.numCells);
    const rBad = solvePressurePoissonIc0Pcg({
      ...gBad, cellDiag: badDiag, rhs, hasOutlet: true, relTol: 1e-8, maxIterations: 50, solutionOut: xBad
    });
    expect(rBad.converged).toBe(false);
    expect(rBad.failureReason).toBe('INVALID_SPD_MATRIX');

    // 4) Non-finite RHS
    const nanRhs = new Float64Array(gBad.numCells);
    nanRhs[3] = Number.NaN;
    const rNan = solvePressurePoissonIc0Pcg({
      ...gBad, rhs: nanRhs, hasOutlet: true, relTol: 1e-8, maxIterations: 50, solutionOut: xBad
    });
    expect(rNan.converged).toBe(false);
    expect(rNan.failureReason).toBe('NON_FINITE_RESIDUAL');

    // 5) Iteration exhaustion
    const rExh = solvePressurePoissonIc0Pcg({
      ...gBad, rhs, hasOutlet: true, relTol: 1e-12, maxIterations: 1, solutionOut: xBad
    });
    expect(rExh.converged).toBe(false);
    expect(rExh.failureReason).toBe('MAX_ITERATIONS_REACHED');
  });

  it('DEF-EUC-01C: TC-CFD-B03 12x8x2 (200 iters) and Couette 16x16x1 converge cleanly without false BREAKDOWN', () => {
    // TC-CFD-B03 refined 12x8x2
    const b03 = CFDBenchmarkCaseRegistry.getCaseById('TC-CFD-B03')!.setup();
    const b03Mesh12 = Fvm3DMeshGenerator.generate3DBlockMesh(
      'b03_12x8x2', 0.4, 0.04, 0.04, 12, 8, 2,
      'INLET', 'OUTLET', 'WALL', 'SYMMETRY', { x: 1.0, y: 0, z: 0 }, 0.0
    );
    const b03Sol = Fvm3DNavierStokesSolver.solve(b03Mesh12, b03.fluid, {
      ...b03.config, maxIterations: 200
    }, b03.referenceAreaM2, b03.referenceVelocityMS);
    expect(b03Sol.convergenceAudit?.poissonConverged).toBe(true);
    expect(b03Sol.convergenceAudit?.poissonFailureReason).toBe('NONE');
    expect(b03Sol.converged).toBe(true);
    expect(b03Sol.numericalStatus).toBe('STABLE');

    // Couette 16x16x1
    const Lx = 0.5, Ly = 0.05, Lz = 0.05, Uwall = 1.0;
    const cMesh = Fvm3DMeshGenerator.generate3DBlockMesh(
      'couette_16x16x1', Lx, Ly, Lz, 16, 16, 1,
      'INLET', 'OUTLET', 'WALL', 'SYMMETRY', { x: 0, y: 0, z: 0 }, 0.0
    );
    for (const face of cMesh.faces) {
      if (face.boundaryType === 'WALL' && face.centroid.y >= Ly - 1e-4) face.u_bc = Uwall;
      if (face.boundaryType === 'INLET') face.u_bc = Uwall * (face.centroid.y / Ly);
    }
    const cSol = Fvm3DNavierStokesSolver.solve(cMesh, { densityKgM3: 1.225, viscosityPaS: 0.001 }, {
      maxIterations: 200, continuityTol: 1e-4, momentumTol: 1e-4,
      underRelaxationVelocity: 0.7, underRelaxationPressure: 0.3,
      useTurbulenceModel: false, turbulenceScheme: 'LAMINAR', upwindScheme: 'FIRST_ORDER_UPWIND'
    }, Ly * Lz, Uwall);
    expect(cSol.convergenceAudit?.poissonConverged).toBe(true);
    expect(cSol.convergenceAudit?.poissonFailureReason).toBe('NONE');
    expect(cSol.converged).toBe(true);
    expect(cSol.numericalStatus).toBe('STABLE');
  });

  // ---------------------------------------------------------------------------
  // P1 — DEF-EUC-02: ConservationEnforcementEngine moving-wall power input
  // ---------------------------------------------------------------------------
  it('DEF-EUC-02: ConservationEnforcementEngine accepts exact planar Couette via movingWallPowerInputW and still rejects non-finite fields', () => {
    const Lx = 0.5, Ly = 0.05, Lz = 0.05, Uwall = 1.0;
    const fluid = { densityKgM3: 1.225, viscosityPaS: 0.001 };
    const mesh = Fvm3DMeshGenerator.generate3DBlockMesh(
      'cee_couette_16', Lx, Ly, Lz, 16, 16, 1,
      'INLET', 'OUTLET', 'WALL', 'SYMMETRY', { x: 0, y: 0, z: 0 }, 0.0
    );
    for (const face of mesh.faces) {
      if (face.boundaryType === 'WALL' && face.centroid.y >= Ly - 1e-4) face.u_bc = Uwall;
      if (face.boundaryType === 'INLET') face.u_bc = Uwall * (face.centroid.y / Ly);
    }
    const sol = Fvm3DNavierStokesSolver.solve(mesh, fluid, {
      maxIterations: 200, continuityTol: 1e-10, momentumTol: 1e-10,
      underRelaxationVelocity: 0.7, underRelaxationPressure: 0.3,
      useTurbulenceModel: false, turbulenceScheme: 'LAMINAR', upwindScheme: 'FIRST_ORDER_UPWIND'
    }, Ly * Lz, Uwall);

    const engine = new ConservationEnforcementEngine();
    const zeroMassRes = new Array(mesh.cells.length).fill(0);
    const out = engine.evaluateIteration(
      sol.totalIterations, mesh,
      sol.velocity.u, sol.velocity.v, sol.velocity.w, sol.pressure,
      zeroMassRes, fluid.densityKgM3, fluid.viscosityPaS, 0.01, 0.5, 0.7, 0.3
    );
    const hist = engine.getTelemetry().getHistory();
    expect(out.decision).toBe('ACCEPT');
    expect(hist[0].energy.movingWallPowerInputW).toBeCloseTo(0.0005, 8);
    expect(hist[0].energy.relativeEnergyError).toBeLessThan(1e-8);

    // Negative adversarial test 1: non-finite wall-adjacent velocity MUST fail closed (throw)
    const badU = [...sol.velocity.u];
    badU[0] = Number.NaN;
    expect(() =>
      engine.evaluateIteration(
        sol.totalIterations + 1, mesh,
        badU, sol.velocity.v, sol.velocity.w, sol.pressure,
        zeroMassRes, fluid.densityKgM3, fluid.viscosityPaS, 0.01, 0.5, 0.7, 0.3
      )
    ).toThrow(/NON_FINITE_WALL_SHEAR/);

    // Negative adversarial test 2: corrupted finite velocity violating energy/momentum balance MUST REJECT
    const corruptU = [...sol.velocity.u];
    corruptU[Math.floor(corruptU.length / 2)] += 50.0;
    const outCorrupt = engine.evaluateIteration(
      sol.totalIterations + 2, mesh,
      corruptU, sol.velocity.v, sol.velocity.w, sol.pressure,
      zeroMassRes, fluid.densityKgM3, fluid.viscosityPaS, 0.01, 0.5, 0.7, 0.3
    );
    expect(outCorrupt.decision).toBe('REJECT');
  });

  // ---------------------------------------------------------------------------
  // P1 — DEF-EUC-03: EnergyEquationSolver domain X bounds & negative sink routing
  // ---------------------------------------------------------------------------
  it('DEF-EUC-03: handles arbitrary domain lengths with WALL BCs and routes negative volumetric sinks into energyOut', () => {
    const mat = new ThermalMaterialProperties({
      thermalConductivity: 1.0,
      density: 1.0,
      specificHeat: 1000.0
    });

    // 1) Non-unit domain lengths (0.4m and 2.5m) with NO 'OUTLET' boundaryType shortcut
    for (const Lx of [0.4, 2.5]) {
      const mesh = Fvm3DMeshGenerator.generate3DBlockMesh(
        `cond_wall_${Lx}`, Lx, 0.2, 0.2, 10, 1, 1,
        'WALL', 'WALL', 'SYMMETRY', 'SYMMETRY', { x: 0, y: 0, z: 0 }
      );
      const bcs = [
        { id: 'left', kind: ThermalBCKind.FIXED_TEMPERATURE, value: 400.0, patchId: 'left' },
        { id: 'right', kind: ThermalBCKind.FIXED_TEMPERATURE, value: 300.0, patchId: 'right' }
      ];
      const res = EnergyEquationSolver.assembleAndSolve(
        mesh, mat, new Array(mesh.cells.length).fill(350.0), bcs,
        new Array(mesh.cells.length).fill(0.0), undefined, true
      );
      expect(res.converged).toBe(true);
      expect(res.energyBalance.relativeImbalance).toBeLessThan(1e-8);
      for (const cell of mesh.cells) {
        const tExact = 400.0 - 100.0 * (cell.centroid.x / Lx);
        expect(Math.abs(res.temperature[cell.cellId] - tExact)).toBeLessThan(1e-6);
      }
    }

    // 2) Negative volumetric sink (-5000 W/m^3) must go into energyOut, leaving energyIn >= 0
    const sinkMesh = Fvm3DMeshGenerator.generate3DBlockMesh(
      'sink_check', 1.0, 0.2, 0.2, 10, 1, 1,
      'INLET', 'OUTLET', 'SYMMETRY', 'SYMMETRY', { x: 0, y: 0, z: 0 }
    );
    const sinkBcs = [
      { id: 'inlet', kind: ThermalBCKind.FIXED_TEMPERATURE, value: 300.0, patchId: 'inlet' },
      { id: 'outlet', kind: ThermalBCKind.FIXED_TEMPERATURE, value: 300.0, patchId: 'outlet' }
    ];
    const sinkRes = EnergyEquationSolver.assembleAndSolve(
      sinkMesh, mat, new Array(sinkMesh.cells.length).fill(300.0), sinkBcs,
      new Array(sinkMesh.cells.length).fill(-5000.0), undefined, true
    );
    expect(sinkRes.converged).toBe(true);
    expect(sinkRes.energyBalance.energyIn).toBeGreaterThanOrEqual(0);
    expect(sinkRes.energyBalance.energyOut).toBeGreaterThan(0);
    expect(sinkRes.energyBalance.relativeImbalance).toBeLessThan(1e-8);
  });

  // ---------------------------------------------------------------------------
  // P2 — DEF-EUC-04 & Benchmark Geometry / Convergence Validity
  // ---------------------------------------------------------------------------
  it('DEF-EUC-04: BFS refuses to pass rectangular block, ZPG/Cavity/NACA enforce truthful convergence flags and full hashes', async () => {
    const rectBlock = Fvm3DMeshGenerator.generate3DBlockMesh(
      'rect_sub', 24 * 0.0127, 9 * 0.0127, 0.0127, 12, 6, 1,
      'INLET', 'OUTLET', 'WALL', 'SYMMETRY', { x: 10.0, y: 0, z: 0 }
    );
    const bfsResult = await BackwardFacingStepBenchmark.run({ overrideMesh: rectBlock });
    expect(bfsResult.verdict).toBe('NOT_PROVEN');
    expect(bfsResult.verificationResults[0].computed).toBe('UNSUPPORTED_GEOMETRY_NO_STEP');
    expect(bfsResult.verificationResults[0].passed).toBe(false);

    // Static contract integrity checks on the 3 benchmark modules
    const zpgSrc = readFileSync(resolve('src/engine/cfd3d/benchmarks/ZpgFlatPlateBenchmark.ts'), 'utf8');
    expect(zpgSrc).toContain("face.boundaryType = 'SYMMETRY'");
    expect(zpgSrc).toContain('converged: solution.converged');
    expect(zpgSrc).toContain('convergenceReached: detailed.converged');
    expect(zpgSrc).not.toContain('solution.velocity.u.slice(0, 100)');

    const nacaSrc = readFileSync(resolve('src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts'), 'utf8');
    expect(nacaSrc).toContain("convergenceReached: report.results.status === 'CONVERGED'");
    expect(nacaSrc).not.toContain('fvmMesh.cells.slice(0, 10)');

    const cavSrc = readFileSync(resolve('src/engine/cfd3d/benchmarks/LidDrivenCavityBenchmark.ts'), 'utf8');
    expect(cavSrc).toContain('converged: solution.converged');
    expect(cavSrc).toContain('convergenceReached: detailed.converged');
    expect(cavSrc).not.toContain('solution.velocity.u.slice(0, 100)');

    // Confirm modules remain importable and preserve declared entries
    expect(ZpgFlatPlateBenchmark.getEntry().identity.id).toBe('L2-FLAT-PLATE-3D');
    expect(Naca0012SstBenchmark.getEntry().identity.id).toBe('L4-NACA0012-SST');
    expect(LidDrivenCavityBenchmark.getEntry().identity.id).toBe('L1-LID-CAVITY-3D');
  });
});
