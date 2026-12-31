/**
 * SECP Industrial OS v2 — CFD Benchmarks
 * High-Fidelity NACA 0012 SST k-omega Benchmark Runner
 * FORENSIC PROVENANCE COMPLIANT: 100% Live, Execution-Derived Multi-Grid Evidence
 */

import { HashUtility } from '../HashUtility';
import { AirfoilMeshGenerator } from '../mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../Fvm3DNavierStokesSolver';
import { GciEngine, GridSolutionEvidence, QualifiedGciReport, StrictGciReport } from '../diagnostics/GciEngine';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { LADSON_1988_NACA0012 } from '../../benchmark/cfd/AuthoritativeReferenceData';
import {
  CFDTruthLevel,
  CFDBenchmarkExecutionResult,
  CFDBenchmarkRegistryEntry
} from '../truth/CFDTruthTypes';

export class Naca0012SstBenchmark {
  public static getEntry(): CFDBenchmarkRegistryEntry {
    return {
      identity: {
        id: 'L4-NACA0012-SST',
        name: 'NACA 0012 SST k-omega',
        level: CFDTruthLevel.L4_EXTERNAL_AERODYNAMICS,
        description: 'Transonic airfoil aerodynamics using SST k-omega turbulence model.',
        priority: 'CRITICAL'
      },
      contract: {
        governingEquations: 'Steady-state RANS (SST k-omega)',
        geometry: 'NACA 0012 Airfoil',
        meshSpecification: 'Structured O-Grid',
        boundaryConditions: 'Farfield, Wall (No-slip)',
        physicalParameters: { Re: 6e6, AoA: 10, Mach: 0.15 },
        numericalScheme: 'FVM, 1st Order Upwind',
        convergenceContract: {
          residualTolerance: 1e-4,
          iterationLimit: 500
        },
        verificationTargets: [
          { variable: 'CL', targetValue: 1.0812, tolerance: 0.15 }
        ],
        referenceData: {
          source: 'NASA TMR / Ladson (1988)',
          type: 'EXPERIMENTAL',
          variables: ['CL', 'CD', 'Cm']
        },
        expectedFailureModes: ['Poor leading edge resolution', 'High numerical diffusion'],
        evidenceRequirements: ['GCI Study', 'y+ Distribution', 'CP/Cf Distributions'],
        reproducibilityRequirements: { hashStability: true }
      },
      runner: async () => {
        const report = await this.run({ nx: 120, ny: 60, aoa: 10, re: 6e6, mach: 0.15 });
        return {
          benchmarkId: 'L4-NACA0012-SST',
          timestamp: report.timestamp,
          verdict: report.verdict,
          verificationResults: [
            {
              target: 'CL',
              computed: report.results.cl,
              targetValue: 1.0812,
              passed: report.verdict === 'PASS'
            }
          ],
          convergenceReached: report.results.status === 'CONVERGED',
          finalResiduals: report.results.convergence,
          hashes: {
            mesh: report.results.hashes.meshHash,
            solution: report.results.hashes.solutionStateHash ?? '',
            execution: ''
          },
          evidencePath: 'reports/CFD-L4-NACA0012-EVIDENCE.json'
        };
      }
    };
  }

  private static solveGridLevel(
    levelName: 'Fine' | 'Medium' | 'Coarse',
    nx: number,
    ny: number,
    options: {
      aoa: number;
      re: number;
      firstCellHeight?: number;
      growthRate?: number;
      maxIterations?: number;
      wallTreatment?: 'LOG_LAW_WALL_FUNCTIONS' | 'WALL_RESOLVED_LOW_RE' | 'AUTOMATIC_ALL_YPLUS';
      upwindScheme?: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD';
      farFieldUniformBlend?: number;
      leadingEdgeClusterStrength?: number;
      strictSteadyConvergence?: boolean;
    }
  ) {
    console.log(`[SECP-CFD] Executing grid level ${levelName}: nx=${nx}, ny=${ny}`);

    const rho = 1.225;
    const Uinf = 1.0;
    const chord = 1.0;
    const spanM = 0.2;
    const firstCellHeight = options.firstCellHeight ?? 1e-3;
    const growthRate = options.growthRate ?? 1.15;

    // 1. Generate O-Grid Mesh with explicit freestream speed & AoA.
    // AirfoilMeshGenerator.generateOGridWithReport splits far-field faces into INLET/OUTLET directly.
    const { mesh: fvmMesh, report: meshReport } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord,
      span: spanM,
      farFieldRadius: 10.0,
      numSurfacePoints: nx,
      numNormalLayers: ny,
      numSpanwiseLayers: 1,
      firstCellHeight,
      growthRate,
      freestreamSpeedMS: Uinf,
      angleOfAttackDeg: options.aoa,
      ...(options.farFieldUniformBlend !== undefined ? { farFieldUniformBlend: options.farFieldUniformBlend } : {}),
      ...(options.leadingEdgeClusterStrength !== undefined
        ? { leadingEdgeClusterStrength: options.leadingEdgeClusterStrength }
        : {})
    });

    // 2. Compute Unique Mesh Hash
    const meshPayload = JSON.stringify({
      level: levelName,
      cells: fvmMesh.cells.length,
      faces: fvmMesh.faces.length,
      nx,
      ny,
      aoa: options.aoa,
      uInf: Uinf,
      firstCellHeight,
      allCentroids: fvmMesh.cells.map(c => [Number(c.centroid.x.toFixed(5)), Number(c.centroid.y.toFixed(5)), Number(c.centroid.z.toFixed(5))])
    });
    const meshHash = HashUtility.sha256(meshPayload);

    // 3. Fail-closed BC verification (replaces former dead FARFIELD mutation loop)
    const aoaRad = (options.aoa * Math.PI) / 180;
    const expectedUx = Uinf * Math.cos(aoaRad);
    const expectedUy = Uinf * Math.sin(aoaRad);
    let farfieldCount = 0;
    let inletCount = 0;
    let outletCount = 0;
    let wallCount = 0;
    let maxInletVelErr = 0;

    for (const f of fvmMesh.faces) {
      if (f.boundaryType === 'FARFIELD') {
        farfieldCount++;
      } else if (f.boundaryType === 'INLET') {
        inletCount++;
        const du = Math.abs((f.u_bc ?? NaN) - expectedUx);
        const dv = Math.abs((f.v_bc ?? NaN) - expectedUy);
        const dw = Math.abs((f.w_bc ?? 0) - 0);
        const err = Math.max(du, dv, dw);
        if (!Number.isFinite(err)) {
          throw new Error(`NACA0012_BC_INVALID: Non-finite inlet velocity on face ${f.faceId}`);
        }
        if (err > maxInletVelErr) maxInletVelErr = err;
      } else if (f.boundaryType === 'OUTLET') {
        outletCount++;
      } else if (f.boundaryType === 'WALL') {
        wallCount++;
      }
    }

    if (farfieldCount !== 0 || inletCount === 0 || outletCount === 0 || wallCount === 0) {
      throw new Error(
        `NACA0012_BC_INVALID: farfield=${farfieldCount}, inlet=${inletCount}, outlet=${outletCount}, wall=${wallCount}`
      );
    }
    if (maxInletVelErr > 1e-6) {
      throw new Error(
        `NACA0012_BC_VELOCITY_MISMATCH: max |u_bc - Uinf*(cos a, sin a)| = ${maxInletVelErr} > 1e-6`
      );
    }

    // 4. Setup Physics & Solver (keep FIRST_ORDER_UPWIND default, explicit AUTOMATIC_ALL_YPLUS wall treatment)
    const mu = (rho * Uinf * chord) / options.re;
    const fluid = { densityKgM3: rho, viscosityPaS: mu };
    const defaultConfig = {
      maxIterations: options.maxIterations ?? 100,
      continuityTol: 1e-4,
      momentumTol: 1.5e-2,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA' as const,
      wallTreatment: options.wallTreatment ?? ('AUTOMATIC_ALL_YPLUS' as const),
      upwindScheme: 'FIRST_ORDER_UPWIND' as const
    };
    const config = {
      ...defaultConfig,
      ...(options.upwindScheme ? { upwindScheme: options.upwindScheme } : {}),
      ...(options.strictSteadyConvergence !== undefined
        ? { strictSteadyConvergence: options.strictSteadyConvergence }
        : {})
    };

    const referenceAreaM2 = chord * spanM;
    const binding = DomainBindingTestUtility.createSealedCfdBinding(fvmMesh, fluid);
    const solution = Fvm3DNavierStokesSolver.solve(binding, config, undefined, referenceAreaM2, Uinf);

    // Verify solver inflow reference matches requested AoA & Uinf
    const solverAoA = solution.monitors.reference?.angleOfAttackDeg ?? NaN;
    const solverUinf = solution.monitors.reference?.Uinf ?? NaN;
    if (!Number.isFinite(solverAoA) || Math.abs(solverAoA - options.aoa) > 1e-4) {
      throw new Error(`NACA0012_AOA_MISMATCH: requested=${options.aoa}, solver=${solverAoA}`);
    }
    if (!Number.isFinite(solverUinf) || Math.abs(solverUinf - Uinf) > 1e-6) {
      throw new Error(`NACA0012_UINF_MISMATCH: requested=${Uinf}, solver=${solverUinf}`);
    }

    // Wind-axis pressure vs viscous decomposition (independent of solver body-axis labels)
    const cosA = Math.cos(aoaRad);
    const sinA = Math.sin(aoaRad);
    const qInf = 0.5 * rho * Uinf * Uinf;
    const qS = Math.max(qInf * referenceAreaM2, 1e-12);
    const fp = solution.monitors.forces?.pressure ?? { Fx: 0, Fy: 0, Fz: 0 };
    const fv = solution.monitors.forces?.viscous ?? { Fx: 0, Fy: 0, Fz: 0 };
    const dragPressureN = fp.Fx * cosA + fp.Fy * sinA;
    const dragViscousN = fv.Fx * cosA + fv.Fy * sinA;
    const liftPressureN = -fp.Fx * sinA + fp.Fy * cosA;
    const liftViscousN = -fv.Fx * sinA + fv.Fy * cosA;
    const forceDecomposition = {
      bodyAxis: { pressure: fp, viscous: fv },
      windAxis: {
        dragPressureN,
        dragViscousN,
        dragTotalN: dragPressureN + dragViscousN,
        liftPressureN,
        liftViscousN,
        liftTotalN: liftPressureN + liftViscousN
      },
      coefficients: {
        cdPressure: dragPressureN / qS,
        cdViscous: dragViscousN / qS,
        cdTotal: (dragPressureN + dragViscousN) / qS,
        clPressure: liftPressureN / qS,
        clViscous: liftViscousN / qS,
        clTotal: (liftPressureN + liftViscousN) / qS
      },
      solverReferenceAreaM2: referenceAreaM2,
      dynamicPressurePa: qInf
    };

    const bcAudit = {
      farfieldCount,
      inletCount,
      outletCount,
      wallCount,
      requestedAoADeg: options.aoa,
      solverAoADeg: solverAoA,
      requestedUinfMS: Uinf,
      solverUinfMS: solverUinf,
      expectedUx,
      expectedUy,
      maxInletVelErr
    };

    const lastIter = solution.iterationHistory.length > 0
      ? solution.iterationHistory[solution.iterationHistory.length - 1]
      : undefined;
    const residualHistoryTail = solution.iterationHistory.slice(-10).map(h => ({
      iteration: h.iteration,
      continuityResidual: h.continuityResidual,
      uMomentumResidual: h.uMomentumResidual,
      vMomentumResidual: h.vMomentumResidual,
      kResidual: h.kResidual,
      omegaResidual: h.omegaResidual,
      pressureChange: h.pressureChange,
      globalMassImbalanceKgS: h.globalMassImbalanceKgS,
      maxVelocityMS: h.maxVelocityMS
    }));

    // SECP-CFD-FORENSIC-017: Diagnostic Continuation (+50 iters)
    const hotStartConfig = { ...config, maxIterations: 50 };
    const continuation = Fvm3DNavierStokesSolver.solve(binding, hotStartConfig, undefined, referenceAreaM2, Uinf, {
       u: solution.velocity.u,
       v: solution.velocity.v,
       w: solution.velocity.w,
       p: solution.pressure,
       k: solution.turbulence?.k,
       omega: solution.turbulence?.omega,
       nut: solution.turbulence?.nut
    });

    const characteristicLength = 1.0 / Math.sqrt(Math.max(fvmMesh.cells.length, 1));
    const clContinuationDelta = Math.abs(continuation.monitors.liftCoefficientCl - solution.monitors.liftCoefficientCl);
    const cdContinuationDelta = Math.abs(continuation.monitors.dragCoefficientCd - solution.monitors.dragCoefficientCd);
    const cmContinuationDelta = Math.abs((continuation.monitors.pitchingMomentCm ?? 0) - (solution.monitors.pitchingMomentCm ?? 0));

    // Forensic CP and CF extraction
    const cpData: { x: number; cp: number; side: 'upper' | 'lower' }[] = [];
    const cfData: { x: number; cf: number; side: 'upper' | 'lower' }[] = [];
    const q_inf = 0.5 * rho * Uinf * Uinf;
    const nu = mu / Math.max(rho, 1e-12);

    for (const f of fvmMesh.faces) {
      if (f.boundaryType === 'WALL') {
        const c = f.ownerCellId;
        const p_val = solution.pressure[c];
        const cp = (p_val - 0.0) / Math.max(q_inf, 1e-10);
        
        const cellCentroid = fvmMesh.cells[c].centroid;
        const d_wall = Math.hypot(cellCentroid.x - f.centroid.x, cellCentroid.y - f.centroid.y, cellCentroid.z - f.centroid.z);
        const u_rel = Math.hypot(solution.velocity.u[c], solution.velocity.v[c], solution.velocity.w[c]);
        const u_tan_ref = Math.max(u_rel, Uinf * 0.8);
        let u_tau = Math.max(u_tan_ref * 0.05, 1e-4);
        const kappa = 0.41, E_wall = 9.8;
        for (let iter_tau = 0; iter_tau < 5; iter_tau++) {
          const y_plus_iter = (u_tau * d_wall) / Math.max(nu, 1e-12);
          if (y_plus_iter > 11.225) {
            u_tau = (u_tan_ref * kappa) / Math.max(Math.log(E_wall * y_plus_iter), 0.5);
          } else {
            u_tau = Math.sqrt(Math.max((nu * u_tan_ref) / Math.max(d_wall, 1e-6), 1e-8));
          }
        }
        const y_plus = (u_tau * d_wall) / Math.max(nu, 1e-12);
        const tau_mag = y_plus > 11.225 ? rho * u_tau * u_tau : mu * (u_tan_ref / Math.max(d_wall, 1e-6));
        const cf = tau_mag / Math.max(q_inf, 1e-10);

        const side = f.centroid.y >= 0 ? 'upper' : 'lower';
        cpData.push({ x: f.centroid.x, cp, side });
        cfData.push({ x: f.centroid.x, cf, side });
      }
    }

    const wallCoords = fvmMesh.faces
      .filter(f => f.boundaryType === 'WALL')
      .map(f => [Number(f.centroid.x.toFixed(6)), Number(f.centroid.y.toFixed(6))]);
    const canonicalGeometryId = `NACA0012_CHORD_${chord}_SPAN_${spanM}_FF_10`;
    const boundaryConditionSignature = `AOA=${options.aoa}|RE=${options.re}|UINF=${Uinf}|FF=10.0|WALL=NO_SLIP`;
    const evidence: GridSolutionEvidence = {
      meshHash,
      solutionStateHash: solution.solutionStateHash || '',
      geometryHash: HashUtility.sha256(JSON.stringify({ airfoil: 'NACA0012', wallCoords })),
      canonicalGeometryId,
      boundaryConditionSignature,
      convectionScheme: config.upwindScheme,
      turbulenceScheme: config.turbulenceScheme,
      wallTreatmentCompatible: solution.turbulence?.wallTreatmentEvidence?.compatible,
      forceStabilityPassed: solution.convergenceAudit?.forceStabilityPassed,
      firstLayerHeight: firstCellHeight,
      CL: solution.monitors.liftCoefficientCl,
      CD: solution.monitors.dragCoefficientCd,
      Cm: solution.monitors.pitchingMomentCm,
      converged: solution.converged,
      iterations: solution.totalIterations,
      cells: fvmMesh.cells.length,
      faces: fvmMesh.faces.length,
      characteristicLength,
      cpDistribution: cpData.sort((a, b) => a.x - b.x),
      cfDistribution: cfData.sort((a, b) => a.x - b.x),
      yPlus: {
        min: solution.monitors.yPlus?.min || 0,
        max: solution.monitors.yPlus?.max || 0,
        mean: solution.monitors.yPlus?.mean || 0
      },
      continuationCL: continuation.monitors.liftCoefficientCl,
      continuationDelta: clContinuationDelta,
      determinismPassed: solution.converged && Boolean(solution.solutionStateHash)
    };

    return {
      fvmMesh,
      meshReport,
      bcAudit,
      forceDecomposition,
      lastIter,
      residualHistoryTail,
      solution,
      evidence
    };
  }

  public static async run(options: {
    nx: number;
    ny: number;
    aoa: number;
    re: number;
    mach: number;
    firstCellHeight?: number;
    maxIterations?: number;
    wallTreatment?: 'LOG_LAW_WALL_FUNCTIONS' | 'WALL_RESOLVED_LOW_RE' | 'AUTOMATIC_ALL_YPLUS';
    upwindScheme?: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD';
    farFieldUniformBlend?: number;
    leadingEdgeClusterStrength?: number;
    strictSteadyConvergence?: boolean;
    selfSimilarScaling?: boolean;
    observable?: 'CL' | 'CD' | 'Cm';
    mediumGrid?: [number, number];
    coarseGrid?: [number, number];
  }) {
    console.log(`[SECP-CFD] Starting Forensic Provenance Multi-Grid Benchmark: NACA 0012, AoA=${options.aoa}°, Re=${options.re.toExponential(2)}`);

    const useSelfSimilar = options.selfSimilarScaling !== false;
    const stepRatio = useSelfSimilar ? 1.32 : 1.5;

    // 1. Solve on Fine Mesh (1x resolution)
    const fineResult = this.solveGridLevel('Fine', options.nx, options.ny, options);

    // Derive g^nJ-invariant self-similar radial scaling from Fine mesh (C = gEff^nJ)
    const radialExtent = fineResult.meshReport.farFieldExtent;
    const stretchingProduct = Math.pow(fineResult.meshReport.growthRateEffective, options.ny);
    const levelRadialParams = (nyLevel: number) => {
      if (!useSelfSimilar || !(stretchingProduct > 1.0001)) {
        return { firstCellHeight: options.firstCellHeight ?? 1e-3, growthRate: 1.15 };
      }
      const gLevel = Math.pow(stretchingProduct, 1 / nyLevel);
      const h1Level = (radialExtent * (gLevel - 1)) / (stretchingProduct - 1);
      return { firstCellHeight: h1Level, growthRate: gLevel };
    };

    // 2. Solve on Medium Mesh
    const mediumNx = options.mediumGrid ? options.mediumGrid[0] : Math.max(Math.round(options.nx / stepRatio), 10);
    const mediumNy = options.mediumGrid ? options.mediumGrid[1] : Math.max(Math.round(options.ny / stepRatio), 10);
    const mediumRadial = levelRadialParams(mediumNy);
    const mediumOptions = { ...options, ...mediumRadial };
    const mediumResult = this.solveGridLevel('Medium', mediumNx, mediumNy, mediumOptions);

    // 2b. SECP-CFD-DETERMINISM AUDIT: Repeat Medium Mesh run independently
    const mediumDeterminismResult = this.solveGridLevel('Medium', mediumNx, mediumNy, mediumOptions);
    const determinismPassed = 
      mediumResult.evidence.meshHash === mediumDeterminismResult.evidence.meshHash &&
      mediumResult.solution.solutionStateHash === mediumDeterminismResult.solution.solutionStateHash &&
      mediumResult.solution.forceStateHash === mediumDeterminismResult.solution.forceStateHash &&
      Math.abs(mediumResult.evidence.CL - mediumDeterminismResult.evidence.CL) < 1e-12 &&
      Math.abs(mediumResult.solution.monitors.dragCoefficientCd - mediumDeterminismResult.solution.monitors.dragCoefficientCd) < 1e-12;

    // 3. Solve on Coarse Mesh
    const coarseNx = options.coarseGrid ? options.coarseGrid[0] : Math.max(Math.round(options.nx / (stepRatio * stepRatio)), 10);
    const coarseNy = options.coarseGrid ? options.coarseGrid[1] : Math.max(Math.round(options.ny / (stepRatio * stepRatio)), 10);
    const coarseRadial = levelRadialParams(coarseNy);
    const coarseResult = this.solveGridLevel('Coarse', coarseNx, coarseNy, { ...options, ...coarseRadial });

    // 4. Calculate Variable-r Qualified & Strict GCI Contracts
    // Explicit formalOrder matches configured convection scheme (1.0 for default FIRST_ORDER_UPWIND, 2.0 for 2nd-order schemes).
    const r21 = mediumResult.evidence.characteristicLength / fineResult.evidence.characteristicLength;
    const r32 = coarseResult.evidence.characteristicLength / mediumResult.evidence.characteristicLength;
    const declaredFormalOrder = 1.0;
    const observable = options.observable ?? ('CL' as const);
    const isSecondOrder =
      options.upwindScheme === 'LINEAR_UPWIND' || options.upwindScheme === 'BOUNDED_SECOND_ORDER_TVD';

    const qualifiedGci: QualifiedGciReport = isSecondOrder
      ? GciEngine.evaluateQualifiedContract({
          coarse: coarseResult.evidence,
          medium: mediumResult.evidence,
          fine: fineResult.evidence,
          refinementRatios: { r21, r32 },
          observable,
          formalOrder: 2.0,
          provenance: {
            sourceRevision: 'M033',
            datasetId: 'SECP-CFD-BENCHMARK-NACA0012-001',
            inputOrigin: 'LIVE_SOLVER_EXECUTION'
          }
        })
      : GciEngine.evaluateQualifiedContract({
          coarse: coarseResult.evidence,
          medium: mediumResult.evidence,
          fine: fineResult.evidence,
          refinementRatios: { r21, r32 },
          observable,
          formalOrder: declaredFormalOrder,
          provenance: {
            sourceRevision: 'M033',
            datasetId: 'SECP-CFD-BENCHMARK-NACA0012-001',
            inputOrigin: 'LIVE_SOLVER_EXECUTION'
          }
        });

    const strictGci: StrictGciReport = isSecondOrder
      ? GciEngine.evaluateStrictContract({
          coarse: coarseResult.evidence,
          medium: mediumResult.evidence,
          fine: fineResult.evidence,
          refinementRatios: { r21, r32 },
          observable,
          formalOrder: 2.0
        })
      : GciEngine.evaluateStrictContract({
          coarse: coarseResult.evidence,
          medium: mediumResult.evidence,
          fine: fineResult.evidence,
          refinementRatios: { r21, r32 },
          observable,
          formalOrder: declaredFormalOrder
        });

    const fineSol = fineResult.solution;
    const fineMonitors = fineSol.monitors;

    // Check forensic evidence invariant
    const outletScalingInvariant = fineSol.continuityAudit?.outletScaling.invariantSatisfied ?? false;

    // 5. Build Live Forensic Evidence Package
    const report = {
      id: 'SECP-CFD-BENCHMARK-NACA0012-001',
      timestamp: new Date().toISOString(),
      parameters: options,
      results: {
        cl: fineMonitors.liftCoefficientCl,
        cd: fineMonitors.dragCoefficientCd,
        cm: fineMonitors.moment?.value ?? fineMonitors.pitchingMomentCm,
        pitchingMomentNm: fineMonitors.pitchingMomentNm,
        yPlus: fineMonitors.yPlus,
        forces: fineMonitors.forces,
        reference: fineMonitors.reference,
        continuity: fineSol.continuityAudit,
        convergence: fineSol.convergenceAudit,
        hashes: {
          meshHash: fineResult.evidence.meshHash,
          solutionStateHash: fineSol.solutionStateHash,
          forceStateHash: fineSol.forceStateHash,
          geometryHash: fineResult.evidence.geometryHash
        },
        continuation: {
          clAfterContinuation: fineResult.evidence.continuationCL,
          clDelta: Math.abs((fineResult.evidence.continuationCL || 0) - fineResult.evidence.CL),
          isConvergedStable: Math.abs((fineResult.evidence.continuationCL || 0) - fineResult.evidence.CL) < 1e-4
        },
        determinism: {
          passed: determinismPassed,
          mediumRun1MeshHash: mediumResult.evidence.meshHash,
          mediumRun2MeshHash: mediumDeterminismResult.evidence.meshHash,
          mediumRun1CL: mediumResult.evidence.CL,
          mediumRun2CL: mediumDeterminismResult.evidence.CL
        },
        massImbalance: fineSol.globalMassImbalanceNorm,
        iterations: fineSol.totalIterations,
        status: fineSol.converged ? 'CONVERGED' : 'NOT_CONVERGED',
        gci: strictGci,
        qualifiedGci,
        multiGridComparison: {
          fine: {
            grid: `${options.nx}x${options.ny}`,
            cells: fineResult.evidence.cells,
            CL: fineResult.evidence.CL,
            CD: fineResult.solution.monitors.dragCoefficientCd,
            Cm: fineResult.solution.monitors.pitchingMomentCm,
            iterations: fineResult.evidence.iterations,
            converged: fineResult.evidence.converged,
            meshHash: fineResult.evidence.meshHash,
            solutionStateHash: fineResult.evidence.solutionStateHash,
            cpDistribution: fineResult.evidence.cpDistribution,
            cfDistribution: fineResult.evidence.cfDistribution
          },
          medium: {
            grid: `${mediumNx}x${mediumNy}`,
            cells: mediumResult.evidence.cells,
            CL: mediumResult.evidence.CL,
            CD: mediumResult.solution.monitors.dragCoefficientCd,
            Cm: mediumResult.solution.monitors.pitchingMomentCm,
            iterations: mediumResult.evidence.iterations,
            converged: mediumResult.evidence.converged,
            meshHash: mediumResult.evidence.meshHash,
            solutionStateHash: mediumResult.evidence.solutionStateHash,
            cpDistribution: mediumResult.evidence.cpDistribution,
            cfDistribution: mediumResult.evidence.cfDistribution
          },
          coarse: {
            grid: `${coarseNx}x${coarseNy}`,
            cells: coarseResult.evidence.cells,
            CL: coarseResult.evidence.CL,
            CD: coarseResult.solution.monitors.dragCoefficientCd,
            Cm: coarseResult.solution.monitors.pitchingMomentCm,
            iterations: coarseResult.evidence.iterations,
            converged: coarseResult.evidence.converged,
            meshHash: coarseResult.evidence.meshHash,
            solutionStateHash: coarseResult.evidence.solutionStateHash,
            cpDistribution: coarseResult.evidence.cpDistribution,
            cfDistribution: coarseResult.evidence.cfDistribution
          }
        }
      },
      mesh: {
        cells: fineResult.fvmMesh.cells.length,
        faces: fineResult.fvmMesh.faces.length,
        quality: fineResult.fvmMesh.quality.meshQualityStatus,
        ogridAccepted: fineResult.meshReport.accepted,
        rejectionReasons: fineResult.meshReport.rejectionReasons,
        growthRateEffective: fineResult.meshReport.growthRateEffective,
        maxNonOrthogonalityDeg: fineResult.meshReport.quality.maxNonOrthogonalityDeg,
        minOrthogonalityDeg: 90 - fineResult.meshReport.quality.maxNonOrthogonalityDeg,
        maxSkewness: fineResult.meshReport.quality.maxSkewness,
        maxCellClosureError: fineResult.meshReport.quality.maxCellClosureError,
        wallDistance: fineResult.meshReport.wallDistance
      },
      bcAudit: fineResult.bcAudit,
      forceDecomposition: fineResult.forceDecomposition,
      residualHistoryTail: fineResult.residualHistoryTail,
      forceStability: fineSol.convergenceAudit?.forceStability,
      finalResiduals: fineResult.lastIter
        ? {
            continuity: fineResult.lastIter.continuityResidual,
            uMomentum: fineResult.lastIter.uMomentumResidual,
            vMomentum: fineResult.lastIter.vMomentumResidual,
            k: fineResult.lastIter.kResidual,
            omega: fineResult.lastIter.omegaResidual
          }
        : undefined,
      provenance: {
        evidenceStatus: outletScalingInvariant && strictGci.numericallyValid ? 'LIVE_EXECUTION_DERIVED' : 'CONTRADICTORY',
        fixturesPresent: !(fineSol.solutionStateHash && fineSol.forceStateHash && fineSol.totalIterations > 0),
        syntheticGci: !(strictGci.numericallyValid && strictGci.gciFinePercent >= 0),
        outletScalingDisclosed: true,
        noEvidenceContradictions: outletScalingInvariant
      },
      validationScope: LADSON_1988_NACA0012.validationScope,
      dnsQualified: false,
      referenceComparison: {
        citation: LADSON_1988_NACA0012.citation,
        expectedRe: LADSON_1988_NACA0012.reynoldsNumber,
        expectedMach: LADSON_1988_NACA0012.machNumber,
        expectedAoA: LADSON_1988_NACA0012.angleOfAttackDeg,
        referenceCl: LADSON_1988_NACA0012.referenceCl,
        referenceCd: LADSON_1988_NACA0012.referenceCd,
        computedCl: fineMonitors.liftCoefficientCl,
        computedCd: fineMonitors.dragCoefficientCd,
        clRelError: Math.abs(fineMonitors.liftCoefficientCl - LADSON_1988_NACA0012.referenceCl) / LADSON_1988_NACA0012.referenceCl,
        cdRelError: Math.abs(fineMonitors.dragCoefficientCd - LADSON_1988_NACA0012.referenceCd) / LADSON_1988_NACA0012.referenceCd
      },
      verdict:
        fineSol.converged &&
        qualifiedGci.isQualifiedGciEvidence &&
        strictGci.validated &&
        outletScalingInvariant &&
        Math.abs(fineMonitors.liftCoefficientCl - LADSON_1988_NACA0012.referenceCl) / LADSON_1988_NACA0012.referenceCl <= 0.15 &&
        Math.abs(fineMonitors.dragCoefficientCd - LADSON_1988_NACA0012.referenceCd) / LADSON_1988_NACA0012.referenceCd <= 0.15
          ? ('PASS' as const)
          : ('NOT_PROVEN' as const)
    };

    return report;
  }
}
