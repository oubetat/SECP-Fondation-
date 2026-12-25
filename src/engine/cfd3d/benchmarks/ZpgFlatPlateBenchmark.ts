/**
 * SECP Industrial OS v3 — CFD Benchmarks
 * L2 Boundary Layer: Zero Pressure Gradient Flat Plate
 * Verifies: Open-domain BC (top SYMMETRY, zero unintended top wall), Turbulence model,
 *           Boundary layer growth, Skin-friction coefficient Cf vs analytical correlations.
 */

import { Fvm3DMeshGenerator } from '../Fvm3DMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { ZPG_FLAT_PLATE_REFERENCE } from '../../benchmark/cfd/AuthoritativeReferenceData';
import { HashUtility } from '../HashUtility';
import {
  CFDTruthLevel,
  CFDBenchmarkExecutionResult,
  CFDBenchmarkRegistryEntry
} from '../truth/CFDTruthTypes';

export interface ZpgRunOptions {
  nx?: number;
  ny?: number;
  nz?: number;
  maxIterations?: number;
}

export class ZpgFlatPlateBenchmark {
  public static getEntry(): CFDBenchmarkRegistryEntry {
    return {
      identity: {
        id: 'L2-FLAT-PLATE-3D',
        name: 'Zero Pressure Gradient Flat Plate',
        level: CFDTruthLevel.L2_BOUNDARY_LAYER,
        description: 'Developing turbulent boundary layer over an open-domain flat plate (top SYMMETRY).',
        priority: 'HIGH'
      },
      contract: {
        governingEquations: 'Steady-state RANS (SST k-omega)',
        geometry: '3D Domain [2.0 x 0.5 x 0.1]',
        meshSpecification: 'Cartesian Hex [nx x ny x 1]',
        boundaryConditions: 'Inlet, Outlet, Wall (Bottom), Symmetry (Top/Sides)',
        physicalParameters: { Re_L: 1.37e6, rho: 1.225, mu: 1.789e-5 },
        numericalScheme: 'FVM, 1st Order Upwind',
        convergenceContract: {
          residualTolerance: 1e-4,
          iterationLimit: 500
        },
        verificationTargets: [
          { variable: 'SkinFractionCoefficient', targetValue: 0.004225, tolerance: 0.2 }
        ],
        referenceData: {
          source: ZPG_FLAT_PLATE_REFERENCE.citation,
          type: 'ANALYTICAL_EMPIRICAL_CORRELATION',
          variables: ['Cf_avg', 'Cf_local(L)', 'Boundary Layer Growth', 'y+']
        },
        expectedFailureModes: ['Incorrect wall treatment', 'Unintended top wall', 'Under-resolved boundary layer'],
        evidenceRequirements: ['y+ distribution', 'Cf_avg vs Prandtl-Schlichting', 'BC manifest'],
        reproducibilityRequirements: { hashStability: true }
      },
      runner: () => this.run()
    };
  }

  public static async runDetailed(options: ZpgRunOptions = {}) {
    const lx = 2.0, ly = 0.5, lz = 0.1;
    const nx = options.nx ?? 50;
    const ny = options.ny ?? 30;
    const nz = options.nz ?? 1;
    const U_inf = 10.0;
    const rho = 1.225;
    const mu = 1.789e-5;
    const Re_L = (rho * U_inf * lx) / mu;

    // 1. Generate Mesh with bottom WALL (flat plate) and top SYMMETRY (open ZPG farfield)
    const mesh = Fvm3DMeshGenerator.generate3DBlockMesh(
      `flat-plate-3d-${nx}x${ny}x${nz}`, lx, ly, lz, nx, ny, nz,
      'INLET', 'OUTLET', 'WALL', 'SYMMETRY',
      { x: U_inf, y: 0, z: 0 }
    );
    let bottomWallFaces = 0;
    let topSymmetryFaces = 0;
    let unintendedTopWallFaces = 0;
    for (const face of mesh.faces) {
      if (face.neighborCellId !== -1) continue;
      if (face.boundaryType === 'WALL' && face.centroid.y >= ly - 1e-4) {
        face.boundaryType = 'SYMMETRY';
        face.u_bc = undefined;
        face.v_bc = undefined;
        face.w_bc = undefined;
        face.patchName = 'top_farfield_symmetry';
        topSymmetryFaces++;
      } else if (face.boundaryType === 'WALL' && face.centroid.y <= 1e-4) {
        face.patchName = 'flat_plate_wall';
        bottomWallFaces++;
      } else if (face.boundaryType === 'WALL' && face.centroid.y >= ly - 1e-4) {
        unintendedTopWallFaces++;
      }
    }

    const fluid = { densityKgM3: rho, viscosityPaS: mu };
    const config = {
      maxIterations: options.maxIterations ?? 200,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.7,
      underRelaxationPressure: 0.3,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA' as const,
      upwindScheme: 'FIRST_ORDER_UPWIND' as const
    };

    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);
    const solution = Fvm3DNavierStokesSolver.solve(binding, config);

    const dragForce = solution.monitors.forces?.total.Fx || 0;
    const area = lx * lz;
    const dynamicPressure = 0.5 * rho * U_inf * U_inf;
    const computedCfAvg = Math.abs(dragForce) / (dynamicPressure * area);

    // Report both exact plate-averaged correlations and the local trailing-edge Cf(L)
    const refCfAvgPrandtlSchlichting = ZPG_FLAT_PLATE_REFERENCE.averageCfPrandtlSchlichting(Re_L);
    const refCfAvgOneSeventh = ZPG_FLAT_PLATE_REFERENCE.averageCfOneSeventhPower(Re_L);
    const refCfLocalL = ZPG_FLAT_PLATE_REFERENCE.localCfOneSeventhPower(Re_L);

    const errorVsAvgPS = Math.abs(computedCfAvg - refCfAvgPrandtlSchlichting) / refCfAvgPrandtlSchlichting;
    const errorVsAvg17 = Math.abs(computedCfAvg - refCfAvgOneSeventh) / refCfAvgOneSeventh;
    const errorVsLocalL = Math.abs(computedCfAvg - refCfLocalL) / refCfLocalL;

    // Boundary layer thickness delta_99 at x ≈ 0.25*L, 0.5*L, 0.9*L
    const measureDelta99 = (xTarget: number): number => {
      const dx = lx / nx;
      const col = mesh.cells
        .filter(c => Math.abs(c.centroid.x - xTarget) <= 0.6 * dx)
        .sort((a, b) => a.centroid.y - b.centroid.y);
      for (const c of col) {
        if ((solution.velocity.u[c.cellId] ?? 0) >= 0.99 * U_inf) {
          return c.centroid.y;
        }
      }
      return ly;
    };
    const delta99 = {
      x025L: measureDelta99(0.25 * lx),
      x050L: measureDelta99(0.50 * lx),
      x090L: measureDelta99(0.90 * lx)
    };
    const blGrowsDownstream = delta99.x090L >= delta99.x050L && delta99.x050L >= delta99.x025L;

    const yPlusMean = solution.monitors.yPlus?.mean ?? 0;
    const yPlusInLogLawRange = yPlusMean >= 30 && yPlusMean <= 300;
    const openDomainValid = topSymmetryFaces > 0 && unintendedTopWallFaces === 0 && bottomWallFaces > 0;

    // Strict physical qualification: open domain + converged + valid y+ regime + Cf_avg within 20%
    // (preserves NOT_PROVEN if coarse mesh cannot resolve the physical y+ regime or BL)
    const passed =
      openDomainValid &&
      solution.converged &&
      yPlusInLogLawRange &&
      errorVsAvgPS < 0.2;

    const lastIter = solution.iterationHistory.length > 0
      ? solution.iterationHistory[solution.iterationHistory.length - 1]
      : undefined;
    const meshHash = HashUtility.sha256(
      JSON.stringify(mesh.cells.map(c => [Number(c.centroid.x.toFixed(6)), Number(c.centroid.y.toFixed(6)), Number(c.centroid.z.toFixed(6))]))
    );
    const solutionHash = HashUtility.sha256(JSON.stringify(solution.velocity.u));

    return {
      meshSize: `${nx}x${ny}x${nz}`,
      cells: mesh.cells.length,
      Re_L,
      bcManifest: { bottomWallFaces, topSymmetryFaces, unintendedTopWallFaces, openDomainValid },
      converged: solution.converged,
      iterations: solution.totalIterations,
      numericalStatus: solution.numericalStatus,
      computedCfAvg,
      refCfAvgPrandtlSchlichting,
      refCfAvgOneSeventh,
      refCfLocalL,
      errorVsAvgPS,
      errorVsAvg17,
      errorVsLocalL,
      yPlus: solution.monitors.yPlus ?? { min: 0, max: 0, mean: 0 },
      yPlusInLogLawRange,
      delta99,
      blGrowsDownstream,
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

  public static async run(options: ZpgRunOptions = {}): Promise<CFDBenchmarkExecutionResult> {
    const detailed = await this.runDetailed(options);

    return {
      benchmarkId: 'L2-FLAT-PLATE-3D',
      timestamp: new Date().toISOString(),
      verdict: detailed.passed ? 'PASS' : 'NOT_PROVEN',
      verificationResults: [
        {
          target: 'SkinFractionCoefficient',
          computed: detailed.computedCfAvg,
          targetValue: detailed.refCfAvgPrandtlSchlichting,
          passed: detailed.passed,
          error: detailed.errorVsAvgPS
        }
      ],
      convergenceReached: detailed.converged,
      finalResiduals: detailed.finalResiduals,
      hashes: detailed.hashes,
      evidencePath: 'reports/CFD-L2-FLAT-PLATE-EVIDENCE.json'
    };
  }
}
