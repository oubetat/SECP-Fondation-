/**
 * SECP Industrial OS v3 — CFD Benchmarks
 * L1 Fundamental Numerical: Lid-Driven Cavity Re=100
 * Reference: Ghia, Ghia & Shin (1982), J. Comput. Phys. 48(3), 387-411
 *
 * Strictly rejects convergence-only qualification: requires quantitative agreement
 * against Ghia et al. (1982) u(y) and v(x) centerline velocity profiles.
 */

import { Fvm3DMeshGenerator } from '../Fvm3DMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import {
  GHIA_1982_CAVITY_RE100,
  ReferencePoint1D,
  evaluateProfileAgainstReference
} from '../../benchmark/cfd/AuthoritativeReferenceData';
import { GciEngine } from '../diagnostics/GciEngine';
import {
  CFDTruthLevel,
  CFDBenchmarkExecutionResult,
  CFDBenchmarkRegistryEntry
} from '../truth/CFDTruthTypes';
import { HashUtility } from '../HashUtility';

export interface CavityRunOptions {
  n?: number;
  nz?: number;
  maxIterations?: number;
  continuityTol?: number;
  momentumTol?: number;
}

export class LidDrivenCavityBenchmark {
  public static getEntry(): CFDBenchmarkRegistryEntry {
    return {
      identity: {
        id: 'L1-LID-CAVITY-3D',
        name: 'Lid-Driven Cavity Re=100 (Ghia 1982)',
        level: CFDTruthLevel.L1_FUNDAMENTAL_NUMERICAL,
        description: 'Incompressible Re=100 lid-driven square cavity validated quantitatively against Ghia et al. (1982) u/v centerline profiles.',
        priority: 'CRITICAL'
      },
      contract: {
        governingEquations: 'Steady-state Laminar Navier-Stokes',
        geometry: 'Square Cavity [0.1 x 0.1 x 0.01] (SYMMETRY Z)',
        meshSpecification: 'Cartesian Hex [n x n x 1]',
        boundaryConditions: 'Top Wall (Moving u=1.0), Left/Right/Bottom Walls (No-slip), Spanwise (Symmetry)',
        physicalParameters: { Re: 100, rho: 1.0, mu: 0.001 },
        numericalScheme: 'FVM, 1st Order Upwind',
        convergenceContract: {
          residualTolerance: 1e-4,
          iterationLimit: 500
        },
        verificationTargets: [
          { variable: 'GhiaCenterlineU_RelL2Pct', targetValue: 0, tolerance: 10.0 },
          { variable: 'GhiaCenterlineV_RelL2Pct', targetValue: 0, tolerance: 10.0 }
        ],
        referenceData: {
          source: GHIA_1982_CAVITY_RE100.citation,
          type: 'NUMERICAL_BENCHMARK',
          variables: ['u(x=0.5, y)', 'v(x, y=0.5)']
        },
        expectedFailureModes: ['Pressure checkerboarding', 'Lack of conservation', 'Excessive numerical diffusion on coarse grids'],
        evidenceRequirements: ['u/v centerline comparison vs Ghia 1982', 'Mesh refinement GCI'],
        reproducibilityRequirements: { hashStability: true }
      },
      runner: () => this.run()
    };
  }

  public static async runDetailed(options: CavityRunOptions = {}) {
    const l = 0.1;
    const lz = 0.01;
    const n = options.n ?? 20;
    const nz = options.nz ?? 1;
    const U_lid = 1.0;
    const rho = 1.0;
    const mu = 0.001; // Re = rho * U * l / mu = 1 * 1 * 0.1 / 0.001 = 100

    const mesh = Fvm3DMeshGenerator.generate3DBlockMesh(
      `lid-cavity-re100-${n}x${n}x${nz}`,
      l, l, lz,
      n, n, nz,
      'WALL', 'WALL', 'WALL', 'SYMMETRY',
      { x: 0, y: 0, z: 0 }
    );

    let movingLidFaces = 0;
    let stationaryWallFaces = 0;
    let symmetryFaces = 0;
    for (const face of mesh.faces) {
      if (face.neighborCellId !== -1) continue;
      if (face.boundaryType === 'WALL' && face.normal.y > 0.99 && Math.abs(face.centroid.y - l) < 1e-6) {
        face.u_bc = U_lid;
        face.v_bc = 0;
        face.w_bc = 0;
        face.patchName = 'top_lid';
        movingLidFaces++;
      } else if (face.boundaryType === 'WALL') {
        face.u_bc = 0;
        face.v_bc = 0;
        face.w_bc = 0;
        face.patchName = 'stationary_walls';
        stationaryWallFaces++;
      } else if (face.boundaryType === 'SYMMETRY') {
        symmetryFaces++;
      }
    }

    const fluid = { densityKgM3: rho, viscosityPaS: mu };
    const config = {
      maxIterations: options.maxIterations ?? 400,
      continuityTol: options.continuityTol ?? 1e-4,
      momentumTol: options.momentumTol ?? 1e-4,
      underRelaxationVelocity: 0.6,
      underRelaxationPressure: 0.3,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR' as const,
      upwindScheme: 'FIRST_ORDER_UPWIND' as const
    };

    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);
    const solution = Fvm3DNavierStokesSolver.solve(binding, config);

    // Extract vertical centerline u(y) at x/L ≈ 0.5 (average closest column pair symmetrically)
    const uByRow = new Map<number, { sum: number; count: number; yNorm: number }>();
    const vByCol = new Map<number, { sum: number; count: number; xNorm: number }>();
    const dx = l / n;
    const dy = l / n;
    const mid = 0.5 * l;

    for (const cell of mesh.cells) {
      const xc = cell.centroid.x;
      const yc = cell.centroid.y;
      if (Math.abs(xc - mid) <= 0.51 * dx) {
        const key = Math.round(yc / dy);
        const entry = uByRow.get(key) ?? { sum: 0, count: 0, yNorm: yc / l };
        entry.sum += solution.velocity.u[cell.cellId] / U_lid;
        entry.count++;
        uByRow.set(key, entry);
      }
      if (Math.abs(yc - mid) <= 0.51 * dy) {
        const key = Math.round(xc / dx);
        const entry = vByCol.get(key) ?? { sum: 0, count: 0, xNorm: xc / l };
        entry.sum += solution.velocity.v[cell.cellId] / U_lid;
        entry.count++;
        vByCol.set(key, entry);
      }
    }

    const uSamples: ReferencePoint1D[] = Array.from(uByRow.values())
      .map(e => ({ coord: e.yNorm, value: e.sum / e.count }))
      .sort((a, b) => a.coord - b.coord);
    const vSamples: ReferencePoint1D[] = Array.from(vByCol.values())
      .map(e => ({ coord: e.xNorm, value: e.sum / e.count }))
      .sort((a, b) => a.coord - b.coord);

    const uComparison = evaluateProfileAgainstReference(uSamples, GHIA_1982_CAVITY_RE100.uVerticalCenterline);
    const vComparison = evaluateProfileAgainstReference(vSamples, GHIA_1982_CAVITY_RE100.vHorizontalCenterline);

    let minU = 0;
    let yAtMinU = 0;
    for (const s of uSamples) {
      if (s.value < minU) {
        minU = s.value;
        yAtMinU = s.coord;
      }
    }
    let minV = 0;
    let maxV = 0;
    for (const s of vSamples) {
      if (s.value < minV) minV = s.value;
      if (s.value > maxV) maxV = s.value;
    }

    const vortexExisted = minV < -0.05 && minU < -0.05;
    const uPassed = uComparison.relativeL2Percent <= 10.0;
    const vPassed = vComparison.relativeL2Percent <= 10.0;
    const bcValid = movingLidFaces > 0 && stationaryWallFaces > 0 && symmetryFaces > 0;
    // Reject convergence-only qualification: must satisfy BOTH convergence and Ghia profile accuracy
    const passed = bcValid && vortexExisted && solution.converged && uPassed && vPassed;

    const lastIter = solution.iterationHistory.length > 0
      ? solution.iterationHistory[solution.iterationHistory.length - 1]
      : undefined;
    const meshHash = HashUtility.sha256(
      JSON.stringify(mesh.cells.map(c => [Number(c.centroid.x.toFixed(6)), Number(c.centroid.y.toFixed(6)), Number(c.centroid.z.toFixed(6))]))
    );
    const solutionHash = HashUtility.sha256(JSON.stringify(solution.velocity.u));

    return {
      meshSize: `${n}x${n}x${nz}`,
      cells: mesh.cells.length,
      bcManifest: { movingLidFaces, stationaryWallFaces, symmetryFaces, bcValid },
      converged: solution.converged,
      iterations: solution.totalIterations,
      numericalStatus: solution.numericalStatus,
      poissonConverged: solution.convergenceAudit?.poissonConverged ?? false,
      poissonFailureReason: solution.convergenceAudit?.poissonFailureReason ?? 'UNKNOWN',
      minU,
      yAtMinU,
      refMinU: GHIA_1982_CAVITY_RE100.minU.u,
      minV,
      maxV,
      vortexExisted,
      uComparison,
      vComparison,
      uPassed,
      vPassed,
      passed,
      finalResiduals: {
        continuity: lastIter?.continuityResidual ?? Number.POSITIVE_INFINITY,
        uMomentum: lastIter?.uMomentumResidual ?? Number.POSITIVE_INFINITY
      },
      hashes: {
        mesh: meshHash,
        solution: solutionHash,
        execution: solution.solutionStateHash || ''
      }
    };
  }

  public static async run(options: CavityRunOptions = {}): Promise<CFDBenchmarkExecutionResult> {
    const detailed = await this.runDetailed(options);

    return {
      benchmarkId: 'L1-LID-CAVITY-3D',
      timestamp: new Date().toISOString(),
      verdict: detailed.passed ? 'PASS' : 'NOT_PROVEN',
      verificationResults: [
        {
          target: 'GhiaCenterlineU_RelL2Pct',
          computed: Number(detailed.uComparison.relativeL2Percent.toFixed(4)),
          targetValue: 0,
          passed: detailed.uPassed,
          error: detailed.uComparison.relativeL2Percent / 100
        },
        {
          target: 'GhiaCenterlineV_RelL2Pct',
          computed: Number(detailed.vComparison.relativeL2Percent.toFixed(4)),
          targetValue: 0,
          passed: detailed.vPassed,
          error: detailed.vComparison.relativeL2Percent / 100
        }
      ],
      convergenceReached: detailed.converged,
      finalResiduals: detailed.finalResiduals,
      hashes: detailed.hashes,
      evidencePath: 'reports/CFD-L1-LID-CAVITY-EVIDENCE.json'
    };
  }

  public static async runMeshRefinementStudy() {
    const gridSizes = [10, 20, 30];
    const levels = [];
    for (const n of gridSizes) {
      levels.push(await this.runDetailed({ n, nz: 1, maxIterations: 500 }));
    }
    const r21 = gridSizes[2] / gridSizes[1];
    const r32 = gridSizes[1] / gridSizes[0];
    // Explicit formalOrder = 1.0 matches configured convection scheme FIRST_ORDER_UPWIND.
    // Scalar observable 'minU_centerline' is outside evaluateQualifiedContract ('CL' | 'CD' | 'Cm'): DIAGNOSTIC_ONLY.
    const gciMinU = GciEngine.evaluateScalarContract(
      'minU_centerline',
      levels[2].minU,
      levels[1].minU,
      levels[0].minU,
      r21,
      r32,
      levels[2].converged,
      levels[1].converged,
      levels[0].converged,
      1.0
    );
    return {
      reference: GHIA_1982_CAVITY_RE100.citation,
      levels,
      gciQualificationStatus: 'DIAGNOSTIC_ONLY_NOT_QUALIFIED' as const,
      isQualifiedGciEvidence: false as const,
      gciMinU
    };
  }
}
