/**
 * SECP Industrial OS v3 — CFD Benchmarks
 * L3 Separation: 3D Backward-Facing Step (Conformal L-Shaped Multi-Block Hex Mesh)
 * Reference: Driver & Seegmiller (1985), AIAA J. 23(2), 163-171 (NASA TM-86221)
 *            ER = 9/8 = 1.125, Re_H = 36,000, Xr/H = 6.26 +/- 0.10
 */

import { Fvm3DMeshGenerator } from '../Fvm3DMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../Fvm3DNavierStokesSolver';
import { FvmMesh3D } from '../Fvm3DTypes';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { DRIVER_SEEGMILLER_1985_BFS } from '../../benchmark/cfd/AuthoritativeReferenceData';
import { GciEngine } from '../diagnostics/GciEngine';
import {
  CFDTruthLevel,
  CFDBenchmarkExecutionResult,
  CFDBenchmarkRegistryEntry
} from '../truth/CFDTruthTypes';
import { HashUtility } from '../HashUtility';

export interface BfsRunOptions {
  nxUpstream?: number;
  nxDownstream?: number;
  nyStep?: number;
  nyInlet?: number;
  nz?: number;
  maxIterations?: number;
  overrideMesh?: FvmMesh3D;
}

export class BackwardFacingStepBenchmark {
  public static readonly SPEC = {
    stepHeight: DRIVER_SEEGMILLER_1985_BFS.stepHeightM,
    inletHeight: DRIVER_SEEGMILLER_1985_BFS.inletHeightM,
    upstreamLength: 4 * DRIVER_SEEGMILLER_1985_BFS.stepHeightM,
    downstreamLength: 20 * DRIVER_SEEGMILLER_1985_BFS.stepHeightM,
    span: DRIVER_SEEGMILLER_1985_BFS.stepHeightM,
    expansionRatio: DRIVER_SEEGMILLER_1985_BFS.expansionRatio,
    reynoldsStepHeight: DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight,
    targetXrOverH: DRIVER_SEEGMILLER_1985_BFS.reattachmentLengthXrOverH,
    referenceUncertaintyXrOverH: DRIVER_SEEGMILLER_1985_BFS.reattachmentUncertaintyXrOverH
  };

  public static getEntry(): CFDBenchmarkRegistryEntry {
    return {
      identity: {
        id: 'L3-BFS-3D',
        name: '3D Backward-Facing Step',
        level: CFDTruthLevel.L3_SEPARATION,
        description: 'Turbulent flow over a genuine L-shaped backward-facing step (ER=1.125, Re_H=36,000).',
        priority: 'CRITICAL'
      },
      contract: {
        governingEquations: 'Steady-state RANS (SST k-omega)',
        geometry: 'Conformal L-Shaped Step [Upstream: 4H, Downstream: 20H, h_inlet: 8H, ER: 1.125]',
        meshSpecification: 'Multi-Block Conformal Hex Mesh (zero cells inside solid step void)',
        boundaryConditions: 'Inlet (Velocity, y>=H), Outlet (Pressure), Walls (Upstream floor, Step vertical face, Downstream floor, Top), Spanwise (Symmetry)',
        physicalParameters: {
          Re_h: DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight,
          ER: DRIVER_SEEGMILLER_1985_BFS.expansionRatio,
          rho: 1.225,
          mu: (1.225 * 10.0 * DRIVER_SEEGMILLER_1985_BFS.stepHeightM) / DRIVER_SEEGMILLER_1985_BFS.reynoldsStepHeight
        },
        numericalScheme: 'FVM, 1st Order Upwind',
        convergenceContract: {
          residualTolerance: 1e-4,
          iterationLimit: 500
        },
        verificationTargets: [
          {
            variable: 'ReattachmentLength',
            targetValue: DRIVER_SEEGMILLER_1985_BFS.reattachmentLengthXrOverH,
            tolerance: 1.5
          }
        ],
        referenceData: {
          source: DRIVER_SEEGMILLER_1985_BFS.citation,
          type: 'EXPERIMENTAL',
          variables: ['Xr/H', 'Pressure profiles']
        },
        expectedFailureModes: ['Incorrect separation point', 'Under-predicted recirculation', 'Rectangular-duct substitution'],
        evidenceRequirements: ['L-shaped topology audit', 'Velocity magnitude contours', 'Near-wall reattachment zero-crossing'],
        reproducibilityRequirements: { hashStability: true }
      },
      runner: () => this.run()
    };
  }

  public static evaluateMeshGeometry(mesh: FvmMesh3D) {
    return Fvm3DMeshGenerator.validateBackwardFacingStepTopology(mesh, {
      stepHeight: this.SPEC.stepHeight,
      inletHeight: this.SPEC.inletHeight,
      upstreamLength: this.SPEC.upstreamLength,
      downstreamLength: this.SPEC.downstreamLength
    });
  }

  public static async run(options: BfsRunOptions = {}): Promise<CFDBenchmarkExecutionResult> {
    const H = this.SPEC.stepHeight;
    const hInlet = this.SPEC.inletHeight;
    const lPre = this.SPEC.upstreamLength;
    const lPost = this.SPEC.downstreamLength;
    const lz = this.SPEC.span;
    const U_inf = 10.0;
    const rho = 1.225;
    const mu = (rho * U_inf * H) / this.SPEC.reynoldsStepHeight;

    const nxPre = options.nxUpstream ?? 6;
    const nxPost = options.nxDownstream ?? 24;
    const nyStep = options.nyStep ?? 4;
    const nyUpper = options.nyInlet ?? 8;
    const nz = options.nz ?? 1;

    const mesh = options.overrideMesh ?? Fvm3DMeshGenerator.generateBackwardFacingStepMesh({
      id: `bfs-lshaped-er1125-${nxPre}+${nxPost}x${nyStep}+${nyUpper}x${nz}`,
      stepHeight: H,
      inletHeight: hInlet,
      upstreamLength: lPre,
      downstreamLength: lPost,
      span: lz,
      nxUpstream: nxPre,
      nxDownstream: nxPost,
      nyStep,
      nyInlet: nyUpper,
      nz,
      inletVelocity: { x: U_inf, y: 0, z: 0 },
      bcTop: 'WALL',
      bcSpanwise: 'SYMMETRY'
    });

    // Strict fail-closed topology validation (rejects rectangular-duct substitutions)
    const topologyAudit = this.evaluateMeshGeometry(mesh);
    if (!topologyAudit.valid || !topologyAudit.isLShaped) {
      return {
        benchmarkId: 'L3-BFS-3D',
        timestamp: new Date().toISOString(),
        verdict: 'NOT_PROVEN',
        verificationResults: [
          {
            target: 'ReattachmentLength',
            computed: 'UNSUPPORTED_GEOMETRY_NO_STEP',
            targetValue: this.SPEC.targetXrOverH,
            passed: false
          }
        ],
        convergenceReached: false,
        finalResiduals: {
          continuity: Number.POSITIVE_INFINITY,
          uMomentum: Number.POSITIVE_INFINITY
        },
        hashes: {
          mesh: HashUtility.sha256(JSON.stringify(mesh.cells.map(c => [c.centroid.x, c.centroid.y, c.centroid.z]))),
          solution: '',
          execution: ''
        },
        evidencePath: 'reports/CFD-L3-BFS-EVIDENCE.json'
      };
    }

    const fluid = { densityKgM3: rho, viscosityPaS: mu };
    const config = {
      maxIterations: options.maxIterations ?? 200,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA' as const,
      upwindScheme: 'FIRST_ORDER_UPWIND' as const
    };

    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);
    const solution = Fvm3DNavierStokesSolver.solve(binding, config);

    // Measure Xr/H directly from the first cell row adjacent to downstream_bottom_wall
    const nearWallCells = mesh.faces
      .filter(f => f.neighborCellId === -1 && f.patchName === 'downstream_bottom_wall')
      .map(f => ({
        x: mesh.cells[f.ownerCellId].centroid.x,
        u: solution.velocity.u[f.ownerCellId] ?? 0
      }))
      .sort((a, b) => a.x - b.x);

    let reattachX = 0;
    let sawReverseFlow = false;
    for (let k = 0; k < nearWallCells.length; k++) {
      const curr = nearWallCells[k];
      if (curr.u < -1e-6) {
        sawReverseFlow = true;
      } else if (sawReverseFlow && curr.u >= 0 && k > 0) {
        const prev = nearWallCells[k - 1];
        const frac = Math.abs(prev.u) / (Math.abs(prev.u) + Math.abs(curr.u) + 1e-12);
        reattachX = prev.x + frac * (curr.x - prev.x) - lPre;
        break;
      }
    }

    const xr_h = sawReverseFlow && reattachX > 0
      ? Number((reattachX / H).toFixed(4))
      : 0;
    const errorAbs = Math.abs(xr_h - this.SPEC.targetXrOverH);
    const passed =
      topologyAudit.valid &&
      solution.converged &&
      sawReverseFlow &&
      xr_h > 0 &&
      errorAbs <= 1.5;

    const lastIter = solution.iterationHistory.length > 0
      ? solution.iterationHistory[solution.iterationHistory.length - 1]
      : undefined;
    const meshHash = HashUtility.sha256(
      JSON.stringify(mesh.cells.map(c => [Number(c.centroid.x.toFixed(6)), Number(c.centroid.y.toFixed(6)), Number(c.centroid.z.toFixed(6))]))
    );
    const solutionHash = HashUtility.sha256(JSON.stringify(solution.velocity.u));

    return {
      benchmarkId: 'L3-BFS-3D',
      timestamp: new Date().toISOString(),
      verdict: passed ? 'PASS' : 'NOT_PROVEN',
      verificationResults: [
        {
          target: 'ReattachmentLength',
          computed: xr_h,
          targetValue: this.SPEC.targetXrOverH,
          passed,
          error: errorAbs / this.SPEC.targetXrOverH
        }
      ],
      convergenceReached: solution.converged,
      finalResiduals: {
        continuity: lastIter?.continuityResidual ?? Number.POSITIVE_INFINITY,
        uMomentum: lastIter?.uMomentumResidual ?? Number.POSITIVE_INFINITY
      },
      hashes: {
        mesh: meshHash,
        solution: solutionHash,
        execution: solution.solutionStateHash || ''
      },
      evidencePath: 'reports/CFD-L3-BFS-EVIDENCE.json'
    };
  }

  /**
   * Executes a 3-level L-shaped BFS mesh refinement study and evaluates ASME V&V 20 GCI.
   */
  public static async runMeshRefinementStudy() {
    const levels = [
      { name: 'COARSE', nxUpstream: 4, nxDownstream: 16, nyStep: 2, nyInlet: 6 },
      { name: 'MEDIUM', nxUpstream: 6, nxDownstream: 24, nyStep: 3, nyInlet: 9 },
      { name: 'FINE', nxUpstream: 8, nxDownstream: 32, nyStep: 4, nyInlet: 12 }
    ];

    const results: {
      level: string;
      cells: number;
      xrOverH: number;
      converged: boolean;
      iterations: number;
      meshHash: string;
      solutionHash: string;
      continuityResidual: number;
      uMomentumResidual: number;
      topologyValid: boolean;
      maxCellClosureError: number;
    }[] = [];

    for (const lvl of levels) {
      const H = this.SPEC.stepHeight;
      const mesh = Fvm3DMeshGenerator.generateBackwardFacingStepMesh({
        id: `bfs-ref-${lvl.name}`,
        stepHeight: H,
        inletHeight: this.SPEC.inletHeight,
        upstreamLength: this.SPEC.upstreamLength,
        downstreamLength: this.SPEC.downstreamLength,
        span: this.SPEC.span,
        nxUpstream: lvl.nxUpstream,
        nxDownstream: lvl.nxDownstream,
        nyStep: lvl.nyStep,
        nyInlet: lvl.nyInlet,
        nz: 1,
        inletVelocity: { x: 10.0, y: 0, z: 0 },
        bcTop: 'WALL',
        bcSpanwise: 'SYMMETRY'
      });
      const topo = this.evaluateMeshGeometry(mesh);
      const res = await this.run({ overrideMesh: mesh, maxIterations: 200 });
      const xrVal = typeof res.verificationResults[0]?.computed === 'number'
        ? res.verificationResults[0].computed
        : 0;
      const finalRes = (res.finalResiduals ?? {}) as { continuity?: number; uMomentum?: number };
      results.push({
        level: lvl.name,
        cells: mesh.cells.length,
        xrOverH: xrVal,
        converged: res.convergenceReached,
        iterations: 0,
        meshHash: res.hashes.mesh,
        solutionHash: res.hashes.solution,
        continuityResidual: finalRes.continuity ?? Number.POSITIVE_INFINITY,
        uMomentumResidual: finalRes.uMomentum ?? Number.POSITIVE_INFINITY,
        topologyValid: topo.valid,
        maxCellClosureError: topo.maxCellClosureError
      });
    }

    const r21 = Math.sqrt(results[2].cells / results[1].cells);
    const r32 = Math.sqrt(results[1].cells / results[0].cells);
    // Explicit formalOrder = 1.0 matches configured convection scheme FIRST_ORDER_UPWIND.
    // Scalar observable 'Xr/H' is outside evaluateQualifiedContract ('CL' | 'CD' | 'Cm'): DIAGNOSTIC_ONLY.
    const gci = GciEngine.evaluateScalarContract(
      'Xr/H',
      results[2].xrOverH,
      results[1].xrOverH,
      results[0].xrOverH,
      r21,
      r32,
      results[2].converged && results[2].xrOverH > 0,
      results[1].converged && results[1].xrOverH > 0,
      results[0].converged && results[0].xrOverH > 0,
      1.0
    );

    return {
      reference: DRIVER_SEEGMILLER_1985_BFS,
      levels: results,
      gciQualificationStatus: 'DIAGNOSTIC_ONLY_NOT_QUALIFIED' as const,
      isQualifiedGciEvidence: false as const,
      gci
    };
  }
}
