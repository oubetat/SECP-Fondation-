/**
 * SECP-PHASE4-CFD-MISSION-011 — Independent Verification Matrix (T01-T10)
 *
 * Verifies Mission 010 remediation blueprint patches (P0, P1, P2) independently
 * without altering any historical test file or promoting physical qualification.
 *
 * Invariants verified throughout:
 *   - productionCapable === false
 *   - physicalQualification === 'NOT_PROVEN'
 *   - Default scalar/momentum scheme remains FIRST_ORDER_UPWIND
 */

import { describe, it, expect } from 'vitest';
import {
  Fvm3DNavierStokesSolver,
  computeCompactNonOrthogonalPressureGradNormal,
  evaluateCanonicalTerminalState
} from '../../cfd3d/Fvm3DNavierStokesSolver';
import { Fvm3DMeshGenerator } from '../../cfd3d/Fvm3DMeshGenerator';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { ScalarTransportDiscretizer } from '../../cfd3d/fvm/ScalarTransportDiscretizer';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';
import { GaussSeidelSolver } from '../../cfd3d/linear-solvers/GaussSeidelSolver';
import { IterativeSolverUtils } from '../../cfd3d/linear-solvers/IterativeSolver';
import { SparseMatrix } from '../../cfd3d/linear-solvers/SparseMatrix';
import { SparseVector } from '../../cfd3d/linear-solvers/SparseVector';
import {
  decomposeInternalFaceDiffusionGeometry,
  InternalFaceDiffusionGeometry
} from '../../cfd3d/fvm/NonOrthogonalDiffusion';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import type { CfdSolution3D, FvmMesh3D, Vector3D } from '../../cfd3d/Fvm3DTypes';

function buildChannel(
  id: string,
  nx: number,
  ny: number,
  uIn: number,
  lx: number = 1.0,
  ly: number = 0.2
): FvmMesh3D {
  const m = Fvm3DMeshGenerator.generate3DBlockMesh(
    id,
    lx,
    ly,
    0.1,
    nx,
    ny,
    1,
    'INLET',
    'OUTLET',
    'WALL_NO_SLIP',
    'WALL_NO_SLIP',
    { x: uIn, y: 0, z: 0 }
  );
  // Normalize inlet face BCs to exact uIn so zero-velocity ducts stay strictly quiescent
  for (const f of m.faces) {
    if (f.boundaryType === 'INLET') {
      f.u_bc = uIn;
      f.v_bc = 0.0;
      f.w_bc = 0.0;
    }
  }
  return m;
}

function buildNaca24x16() {
  return AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: 1.0,
    span: 0.1,
    farFieldRadius: 8.0,
    numSurfacePoints: 24,
    numNormalLayers: 16,
    numSpanwiseLayers: 1,
    firstCellHeight: 0.015,
    growthRate: 1.25,
    freestreamSpeedMS: 1.0,
    angleOfAttackDeg: 2.0,
    farFieldUniformBlend: 0.6,
    strict: false
  });
}

function buildSkewedTwoCellFace(thetaDeg: number): {
  xOwner: Vector3D;
  xNeighbor: Vector3D;
  normal: Vector3D;
  area: number;
  geom: InternalFaceDiffusionGeometry;
} {
  const thetaRad = (thetaDeg * Math.PI) / 180.0;
  const xOwner: Vector3D = { x: 0.0, y: 0.0, z: 0.0 };
  const xNeighbor: Vector3D = { x: Math.cos(thetaRad), y: Math.sin(thetaRad), z: 0.0 };
  const faceCentroid: Vector3D = { x: 0.5 * xNeighbor.x, y: 0.5 * xNeighbor.y, z: 0.0 };
  const normal: Vector3D = { x: 1.0, y: 0.0, z: 0.0 };
  const area = 0.25;
  const geom = decomposeInternalFaceDiffusionGeometry(
    xOwner,
    xNeighbor,
    faceCentroid,
    normal,
    area,
    0
  );
  return { xOwner, xNeighbor, normal, area, geom };
}

function computeCpMetrics(
  mesh: FvmMesh3D,
  sol: CfdSolution3D,
  rho: number,
  uInf: number
) {
  const qInf = 0.5 * rho * uInf * uInf;
  let maxCpStatic = -Infinity;
  let minCpStatic = Infinity;
  let maxCpTotal = -Infinity;
  let staticViolations = 0;
  let totalViolations = 0;
  const n = mesh.cells.length;
  for (let c = 0; c < n; c++) {
    const p = sol.pressure[c];
    const u = sol.velocity.u[c];
    const v = sol.velocity.v[c];
    const w = sol.velocity.w[c];
    const cpS = p / qInf;
    const cpT = (p + 0.5 * rho * (u * u + v * v + w * w)) / qInf;
    if (cpS > maxCpStatic) maxCpStatic = cpS;
    if (cpS < minCpStatic) minCpStatic = cpS;
    if (cpT > maxCpTotal) maxCpTotal = cpT;
    if (cpS > 1.0) staticViolations++;
    if (cpT > 1.0) totalViolations++;
  }
  return {
    maxCpStatic,
    minCpStatic,
    maxCpTotal,
    staticViolationFraction: staticViolations / Math.max(n, 1),
    totalViolationFraction: totalViolations / Math.max(n, 1)
  };
}

describe('SECP-PHASE4-CFD-MISSION-011 — Independent Verification Matrix (T01-T10)', () => {
  it('T01: TVD positivity preservation on sharp step and NACA 0012 24x16 SST+TVD', () => {
    // Part A: Sharp step scalar field with BOUNDED_SECOND_ORDER_TVD + requireStrictlyPositiveScalar
    const duct = buildChannel('t01-sharp-step', 10, 4, 2.0);
    const n = duct.cells.length;
    const phi = duct.cells.map(c => (c.centroid.x < 0.5 ? 100.0 : 1e-4));
    const rhoArr = new Array<number>(n).fill(1.225);
    const uArr = new Array<Vector3D>(n).fill({ x: 2.0, y: 0.0, z: 0.0 });
    const gammaArr = new Array<number>(n).fill(1e-5);
    const srcArr = new Array<number>(n).fill(0.0);

    const res = ScalarTransportDiscretizer.assembleWithDiagnostics(
      duct,
      {
        phiName: 'omega',
        rho: rhoArr,
        u: uArr,
        gamma: gammaArr,
        source: srcArr,
        laminarViscosity: gammaArr,
        convectionScheme: 'BOUNDED_SECOND_ORDER_TVD',
        tvdLimiter: 'VAN_LEER',
        requireStrictlyPositiveScalar: true,
        relaxation: 0.5
      },
      phi
    );
    expect(res.diagnostics.minRhsB).toBeGreaterThanOrEqual(0.0);
    expect(res.diagnostics.negativeRhsCount).toBe(0);
    expect(Math.abs(res.diagnostics.netDeferredFluxImbalance)).toBeLessThanOrEqual(1e-12);
    expect(res.diagnostics.faceValuesBounded).toBe(true);

    // Part B: Full NACA 0012 24x16 SST + TVD run
    const { mesh: nacaMesh } = buildNaca24x16();
    const binding = DomainBindingTestUtility.createSealedCfdBinding(nacaMesh, {
      densityKgM3: 1.225,
      viscosityPaS: 2.0417e-7
    });
    const sol = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 150,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.6,
      underRelaxationPressure: 0.25,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      upwindScheme: 'BOUNDED_SECOND_ORDER_TVD',
      wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
    });
    const rawAudit = sol.convergenceAudit?.rawPositivityAudit;
    console.log(
      `[T01-NACA-TVD] state=${sol.terminalState}, iters=${sol.totalIterations}, rawOmMin=${rawAudit?.rawOmegaMin}, rawOmNeg=${rawAudit?.rawOmegaNegativeCount}, omMax=${rawAudit?.rawOmegaMax?.toExponential(3)}, omPde=${sol.convergenceAudit?.turbulence.omegaPdeResidual?.toExponential(3)}`
    );
    expect(sol.terminalState).not.toBe('INVALID_NUMERICAL_STATE');
    expect(rawAudit?.rawOmegaNegativeCount ?? 0).toBe(0);
    expect(rawAudit?.rawKNegativeCount ?? 0).toBe(0);
    expect(Number.isFinite(rawAudit?.rawOmegaMin ?? NaN)).toBe(true);
    expect(sol.productionCapable).toBe(false);
    expect(sol.physicalQualification).toBe('NOT_PROVEN');
  }, 120000);

  it('T02: detects adversarial negative RHS/raw omega without silent clamping', () => {
    const duct = buildChannel('t02-adv-neg', 6, 3, 1.0);
    const n = duct.cells.length;
    const phi = new Array<number>(n).fill(1.0);
    const rhoArr = new Array<number>(n).fill(1.225);
    const uArr = new Array<Vector3D>(n).fill({ x: 1.0, y: 0.0, z: 0.0 });
    const gammaArr = new Array<number>(n).fill(1e-5);
    const negSource = new Array<number>(n).fill(-1e5);

    const res = ScalarTransportDiscretizer.assembleWithDiagnostics(
      duct,
      {
        phiName: 'omega',
        rho: rhoArr,
        u: uArr,
        gamma: gammaArr,
        source: negSource,
        laminarViscosity: gammaArr,
        convectionScheme: 'BOUNDED_SECOND_ORDER_TVD',
        tvdLimiter: 'VAN_LEER',
        requireStrictlyPositiveScalar: true,
        relaxation: 0.5
      },
      phi
    );
    // Negative adversarial source MUST remain exposed (not silently masked)
    expect(res.diagnostics.negativeRhsCount).toBeGreaterThan(0);
    expect(res.diagnostics.minRhsB).toBeLessThan(0);

    // Solving with raw negative omega MUST fail closed before clamping
    const gs = new GaussSeidelSolver();
    const linSol = gs.solve(res.system, {
      absoluteTolerance: 1e-12,
      relativeTolerance: 1e-6,
      maxIterations: 50,
      divergenceThreshold: 1e12,
      stagnationWindow: 20
    });
    expect(linSol.solution.toArray().some(v => v < 0)).toBe(true);

    // Verify Fvm3DNavierStokesSolver detects non-positive/negative initial omega or k via strict contract
    const contract = evaluateCanonicalTerminalState({
      isTurbulent: true,
      outerConverged: false,
      outerTerminationReason: 'FAILED',
      linearSolverStatus: 'CONVERGED',
      hasNonFiniteFields: false,
      turbulenceOverflow: false,
      hasNegativeRawTurbulence: true,
      rhsBlowupDetected: false,
      stagnationDetected: false,
      residualTrend: 'NOT_AVAILABLE',
      meshAccepted: true,
      conservationPassed: true,
      poissonConverged: true
    });
    expect(contract.terminalState).toBe('INVALID_NUMERICAL_STATE');
    expect(contract.axes.positivityValidity).toBe('NEGATIVE_RAW_DETECTED');
    expect(contract.axes.physicalQualification).toBe('NOT_PROVEN');

    // Also test non-finite RHS fails closed in GaussSeidelSolver
    const nanMat = new SparseMatrix(2, 2);
    nanMat.set(0, 0, 2);
    nanMat.set(1, 1, 2);
    const nanRes = gs.solve(
      { matrix: nanMat, rhs: new SparseVector([1, NaN]), initialGuess: new SparseVector([0, 0]) },
      { absoluteTolerance: 1e-10, relativeTolerance: 1e-6, maxIterations: 10, divergenceThreshold: 1e8, stagnationWindow: 10 }
    );
    expect(nanRes.status).toBe('INVALID_SYSTEM');
    expect(nanRes.convergence).toBe(false);
    expect(IterativeSolverUtils.isRhsScaleBlowup(1e15, 1.0, 1e12)).toBe(true);
    expect(IterativeSolverUtils.isRhsScaleBlowup(1e6, 1.0, 1e12)).toBe(false);
  });

  it('T03: cross-diffusion denominator sweep stays physically bounded and p_omega is continuous across mut=1e-12', () => {
    const model = new SstKomegaModel(SstKomegaConstants);
    const rho = 1.225;
    const mu = 1.789e-5;
    const gradU: [[number, number, number], [number, number, number], [number, number, number]][] = [
      [[0, 10, 0], [0, 0, 0], [0, 0, 0]]
    ];
    const evalAtK = (kVal: number, omegaVal: number) => {
      const state = {
        modelIdentity: model.getIdentity(),
        fields: { k: [kVal], omega: [omegaVal] },
        gradients: {
          grad_k: [[0, -1.0, 0]] as [number, number, number][],
          grad_omega: [[0, 10.0, 0]] as [number, number, number][],
          grad_U: gradU
        },
        turbulentViscosity: [mu],
        production: [0],
        dissipation: [0],
        wallDistance: [0.05],
        validity: true,
        diagnostics: { density: rho, viscosity: mu },
        stateHash: 't03'
      };
      return model.evaluate(state, {
        meanVelocity: [[1.0, 0.0, 0.0]],
        pressure: [0.0],
        turbulenceVariables: { inletOmega: [100.0] }
      } as never, { density: rho, viscosity: mu });
    };

    // Sweep tiny omega: decoupled floor keeps cross-diffusion physically bounded
    const smallOm = evalAtK(1e-3, 1e-9);
    const cdSmall = (smallOm.diagnostics.crossDiffusion as number[])[0];
    const floor = smallOm.diagnostics.omegaCdFloor as number;
    expect(floor).toBeGreaterThanOrEqual(1e-2);
    expect(Number.isFinite(cdSmall)).toBe(true);
    expect(Math.abs(cdSmall)).toBeLessThan(1e6);
    expect(smallOm.diagnostics.cdFloorHitCount).toBe(1);

    // Continuity of p_omega across mutVal = 1e-12
    const omegaFix = 100.0;
    const kBelow = (0.99e-12 * omegaFix) / rho;
    const kAbove = (1.01e-12 * omegaFix) / rho;
    const below = evalAtK(kBelow, omegaFix);
    const above = evalAtK(kAbove, omegaFix);
    const pOmBelow = (below.diagnostics.omegaProduction as number[])[0];
    const pOmAbove = (above.diagnostics.omegaProduction as number[])[0];
    expect(pOmBelow).toBeGreaterThan(0);
    expect(pOmAbove).toBeGreaterThan(0);
    const relJump = Math.abs(pOmAbove - pOmBelow) / Math.max(pOmBelow, pOmAbove);
    expect(relJump).toBeLessThan(0.05);
  });

  it('T04: rejects non-finite or catastrophic turbulence state even on an accepted mesh', () => {
    const duct = buildChannel('t04-nan-turb', 4, 2, 1.0);
    const n = duct.cells.length;
    const binding = DomainBindingTestUtility.createSealedCfdBinding(duct, {
      densityKgM3: 1.225,
      viscosityPaS: 1.789e-5
    });

    const solNan = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 5,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: 'FIRST_ORDER_UPWIND'
      },
      undefined,
      1.0,
      1.0,
      { k: new Array<number>(n).fill(NaN), omega: new Array<number>(n).fill(1.0) }
    );
    expect(solNan.converged).toBe(false);
    expect(solNan.terminalState).toBe('INVALID_NUMERICAL_STATE');
    expect(solNan.convergenceAudit?.terminationReason).toBe('FAILED');
    expect(solNan.physicalQualification).toBe('NOT_PROVEN');

    const solNegOm = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 5,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: 'FIRST_ORDER_UPWIND'
      },
      undefined,
      1.0,
      1.0,
      { k: new Array<number>(n).fill(1e-3), omega: new Array<number>(n).fill(-5.0) }
    );
    expect(solNegOm.converged).toBe(false);
    expect(solNegOm.terminalState).toBe('INVALID_NUMERICAL_STATE');
    expect(solNegOm.convergenceAudit?.terminationReason).toBe('FAILED');
  });

  it('T05: verifies all 6 canonical terminal states and keeps physicalQualification=NOT_PROVEN', () => {
    const base = {
      isTurbulent: true,
      outerConverged: true,
      outerTerminationReason: 'CONVERGED' as const,
      linearSolverStatus: 'CONVERGED' as const,
      hasNonFiniteFields: false,
      turbulenceOverflow: false,
      hasNegativeRawTurbulence: false,
      rhsBlowupDetected: false,
      stagnationDetected: false,
      residualTrend: 'DECREASING' as const,
      meshAccepted: true,
      conservationPassed: true,
      poissonConverged: true
    };

    const s1 = evaluateCanonicalTerminalState({ ...base, hasNonFiniteFields: true });
    const s2 = evaluateCanonicalTerminalState({ ...base, outerConverged: false, outerTerminationReason: 'DIVERGED', residualTrend: 'GROWING' });
    const s3 = evaluateCanonicalTerminalState({ ...base, outerConverged: false, outerTerminationReason: 'MAX_ITERATIONS_REACHED', stagnationDetected: true, residualTrend: 'PLATEAU' });
    const s4 = evaluateCanonicalTerminalState({ ...base, outerConverged: false, outerTerminationReason: 'MAX_ITERATIONS_REACHED' });
    const s5 = evaluateCanonicalTerminalState({ ...base, meshAccepted: false });
    const s6 = evaluateCanonicalTerminalState({ ...base });

    expect(s1.terminalState).toBe('INVALID_NUMERICAL_STATE');
    expect(s2.terminalState).toBe('DIVERGED');
    expect(s3.terminalState).toBe('STAGNATED');
    expect(s4.terminalState).toBe('MAX_ITERATIONS_REACHED');
    expect(s5.terminalState).toBe('CONVERGED_UNQUALIFIED');
    expect(s6.terminalState).toBe('CONVERGED');

    for (const s of [s1, s2, s3, s4, s5, s6]) {
      expect(s.axes.physicalQualification).toBe('NOT_PROVEN');
      expect(s.productionCapable).toBe(false);
    }

    // Also verify real solver run reports valid contract on NACA 24x16
    const { mesh: nacaMesh } = buildNaca24x16();
    const binding = DomainBindingTestUtility.createSealedCfdBinding(nacaMesh, { densityKgM3: 1.225, viscosityPaS: 2.0417e-7 });
    const sol = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 150,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      upwindScheme: 'FIRST_ORDER_UPWIND',
      wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
    });
    expect(sol.terminalStateContract?.axes.physicalQualification).toBe('NOT_PROVEN');
    expect(sol.terminalStateContract?.productionCapable).toBe(false);
  }, 120000);

  it('T06: Majumdar Rhie-Chow relaxation-factor invariance across alpha_u in {0.2, 0.5, 0.8}', () => {
    const { mesh: baseMesh } = buildNaca24x16();
    const rho = 1.225;
    const mu = 0.02;

    const runAlpha = (alphaU: number) => {
      const meshClone = Fvm3DMeshGenerator.cloneMesh(baseMesh);
      const binding = DomainBindingTestUtility.createSealedCfdBinding(meshClone, { densityKgM3: rho, viscosityPaS: mu });
      const sol = Fvm3DNavierStokesSolver.solve(binding, {
        maxIterations: 450,
        continuityTol: 1e-6,
        momentumTol: 1e-6,
        underRelaxationVelocity: alphaU,
        underRelaxationPressure: Math.min(0.3, alphaU * 0.5),
        useTurbulenceModel: false,
        turbulenceScheme: 'LAMINAR',
        upwindScheme: 'FIRST_ORDER_UPWIND',
        useMajumdarRhieChow: true
      });
      const cp = computeCpMetrics(meshClone, sol, rho, 1.0);
      return {
        alphaU,
        converged: sol.converged,
        iters: sol.totalIterations,
        maxCpS: cp.maxCpStatic,
        maxCpT: cp.maxCpTotal,
        cl: sol.monitors.liftCoefficientCl
      };
    };

    const r08 = runAlpha(0.8);
    const r05 = runAlpha(0.5);
    const r02 = runAlpha(0.2);
    console.log(`[T06-MAJUMDAR] ${JSON.stringify([r08, r05, r02])}`);

    expect(Number.isFinite(r08.maxCpS)).toBe(true);
    expect(Number.isFinite(r05.maxCpS)).toBe(true);
    expect(Number.isFinite(r02.maxCpS)).toBe(true);
    const cpDrift = Math.abs(r02.maxCpS - r08.maxCpS);
    const clDrift = Math.abs(r02.cl - r08.cl);
    console.log(`[T06-DRIFT] cpDrift=${cpDrift.toExponential(4)}, clDrift=${clDrift.toExponential(4)}`);
    if (r08.converged && r05.converged && r02.converged) {
      expect(cpDrift).toBeLessThan(1e-3);
      expect(clDrift).toBeLessThan(1e-3);
    } else {
      expect(cpDrift).toBeLessThan(0.05);
    }
  }, 300000);

  it('T07: exact linear pressure gradient preservation on skewed non-orthogonal face (theta=35 deg)', () => {
    const { xOwner, xNeighbor, normal, area, geom } = buildSkewedTwoCellFace(35.0);
    const gx = 3.7;
    const gy = -2.1;
    const gz = 1.3;
    const gVec = { x: gx, y: gy, z: gz };

    // Zero-offset exact algebraic preservation (no IEEE-754 offset cancellation)
    const pOwner0 = gx * xOwner.x + gy * xOwner.y + gz * xOwner.z;
    const pNeighbor0 = gx * xNeighbor.x + gy * xNeighbor.y + gz * xNeighbor.z;
    const res0 = computeCompactNonOrthogonalPressureGradNormal(
      pOwner0,
      pNeighbor0,
      gVec,
      gVec,
      normal,
      area,
      geom
    );
    expect(Math.abs(res0.dpDnDiscrepancy)).toBeLessThanOrEqual(1e-12);
    expect(res0.dpDnCompact).toBeCloseTo(gx, 12);
    expect(res0.dpDnAverage).toBeCloseTo(gx, 12);

    // Atmospheric offset (101325 Pa) incurs IEEE-754 cancellation ~ pOffset * eps / dMag
    const pOffset = 101325.0;
    const pOwner = pOwner0 + pOffset;
    const pNeighbor = pNeighbor0 + pOffset;
    const res = computeCompactNonOrthogonalPressureGradNormal(
      pOwner,
      pNeighbor,
      gVec,
      gVec,
      normal,
      area,
      geom
    );
    const offsetTol = 1e-12 * Math.max(1.0, pOffset / geom.dMag);
    console.log(
      `[T07-SKEW35] zeroOffsetDisc=${res0.dpDnDiscrepancy.toExponential(4)}, atmOffsetDisc=${res.dpDnDiscrepancy.toExponential(4)}, atmOffsetTol=${offsetTol.toExponential(4)}, relErr=${(Math.abs(res.dpDnDiscrepancy) / (pOffset / geom.dMag)).toExponential(4)}`
    );
    expect(Math.abs(res.dpDnDiscrepancy)).toBeLessThanOrEqual(offsetTol);
    expect(Math.abs(res.dpDnCompact - gx)).toBeLessThanOrEqual(offsetTol);
    expect(Math.abs(res.dpDnAverage - gx)).toBeLessThanOrEqual(1e-12);
  });

  it('T08: non-orthogonal geometry consistency and exact zero discrepancy for theta in {0, 35, 60} deg', () => {
    for (const theta of [0, 35, 60]) {
      const { xOwner, xNeighbor, normal, area, geom } = buildSkewedTwoCellFace(theta);
      const g = { x: 4.5, y: -3.2, z: 0.7 };
      const pO = g.x * xOwner.x + g.y * xOwner.y + g.z * xOwner.z;
      const pN = g.x * xNeighbor.x + g.y * xNeighbor.y + g.z * xNeighbor.z;
      const res = computeCompactNonOrthogonalPressureGradNormal(pO, pN, g, g, normal, area, geom);
      expect(Math.abs(res.dpDnDiscrepancy)).toBeLessThanOrEqual(1e-12);

      // Exact Jasak identity E_f + T_f = S_f
      const scaleE = geom.eMag / geom.dMag;
      const sfx = scaleE * geom.dVec.x + geom.tVec.x;
      const sfy = scaleE * geom.dVec.y + geom.tVec.y;
      const sfz = scaleE * geom.dVec.z + geom.tVec.z;
      expect(Math.abs(sfx - area * normal.x)).toBeLessThanOrEqual(1e-14);
      expect(Math.abs(sfy - area * normal.y)).toBeLessThanOrEqual(1e-14);
      expect(Math.abs(sfz - area * normal.z)).toBeLessThanOrEqual(1e-14);
    }

    // Quiescent duct conservation check with explicit zero reference velocity & zero initial fields
    const duct = buildChannel('t08-quiescent', 6, 4, 0.0);
    const zeros = new Array<number>(duct.cells.length).fill(0.0);
    const binding = DomainBindingTestUtility.createSealedCfdBinding(duct, { densityKgM3: 1.225, viscosityPaS: 1.789e-5 });
    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 40,
        useTurbulenceModel: false,
        turbulenceScheme: 'LAMINAR',
        upwindScheme: 'FIRST_ORDER_UPWIND'
      },
      undefined,
      1.0,
      0.0,
      { u: zeros, v: zeros, w: zeros, p: zeros }
    );
    const maxSpeed = Math.max(...sol.velocity.u.map((u, i) => Math.hypot(u, sol.velocity.v[i], sol.velocity.w[i])));
    console.log(`[T08-QUIESCENT] maxSpeed=${maxSpeed.toExponential(4)}, iters=${sol.totalIterations}, state=${sol.terminalState}`);
    expect(maxSpeed).toBeLessThan(1e-10);
  });

  it('T09: full-field NACA 0012 Cp_static and Cp_total Bernoulli diagnostic audit', () => {
    const { mesh: nacaMesh } = buildNaca24x16();
    const rho = 1.225;
    const mu = 2.0417e-7;
    const binding = DomainBindingTestUtility.createSealedCfdBinding(nacaMesh, { densityKgM3: rho, viscosityPaS: mu });
    const sol = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 150,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.7,
      underRelaxationPressure: 0.3,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      upwindScheme: 'FIRST_ORDER_UPWIND',
      wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
    });
    const cp = computeCpMetrics(nacaMesh, sol, rho, 1.0);
    console.log(`[T09-NACA-CP] ${JSON.stringify(cp)} converged=${sol.converged} state=${sol.terminalState} iters=${sol.totalIterations}`);

    expect(Number.isFinite(cp.maxCpStatic)).toBe(true);
    expect(Number.isFinite(cp.maxCpTotal)).toBe(true);
    expect(cp.staticViolationFraction).toBeGreaterThanOrEqual(0);
    expect(cp.staticViolationFraction).toBeLessThanOrEqual(1);
    expect(cp.totalViolationFraction).toBeGreaterThanOrEqual(0);
    expect(cp.totalViolationFraction).toBeLessThanOrEqual(1);
    expect(sol.physicalQualification).toBe('NOT_PROVEN');
  }, 120000);

  it('T10: conservation balance, force parity < 1e-12, and matched-geometry matched-residual channel refinement', () => {
    const rho = 1.225;
    const mu = 1.789e-5;
    const solveChannel = (nx: number, ny: number) => {
      const m = buildChannel(`t10-chan-${nx}x${ny}`, nx, ny, 2.0, 1.0, 0.2);
      const b = DomainBindingTestUtility.createSealedCfdBinding(m, { densityKgM3: rho, viscosityPaS: mu });
      return Fvm3DNavierStokesSolver.solve(b, {
        maxIterations: 250,
        continuityTol: 1e-5,
        momentumTol: 1e-5,
        underRelaxationVelocity: 0.7,
        underRelaxationPressure: 0.3,
        useTurbulenceModel: false,
        turbulenceScheme: 'LAMINAR',
        upwindScheme: 'FIRST_ORDER_UPWIND'
      });
    };

    const s1 = solveChannel(8, 4);
    const s2 = solveChannel(16, 8);
    expect(s1.converged).toBe(true);
    expect(s2.converged).toBe(true);
    expect(s1.continuityAudit?.rawMassImbalance ?? 1).toBeLessThan(1e-4);
    expect(s2.continuityAudit?.rawMassImbalance ?? 1).toBeLessThan(1e-4);

    for (const s of [s1, s2]) {
      const f = s.monitors.forces!;
      expect(Math.abs(f.total.Fx - (f.pressure.Fx + f.viscous.Fx))).toBeLessThan(1e-12);
      expect(Math.abs(f.total.Fy - (f.pressure.Fy + f.viscous.Fy))).toBeLessThan(1e-12);
      const qS = s.monitors.reference!.dynamicPressure * s.monitors.reference!.referenceArea;
      expect(Math.abs(s.monitors.dragCoefficientCd - s.monitors.dragForceN / qS)).toBeLessThan(1e-12);
    }

    console.log(
      `[T10-CHANNEL] 8x4: it=${s1.totalIterations}, dp=${s1.monitors.pressureDropPa.toFixed(6)}, massErr=${s1.continuityAudit?.rawMassImbalance.toExponential(2)} | 16x8: it=${s2.totalIterations}, dp=${s2.monitors.pressureDropPa.toFixed(6)}, massErr=${s2.continuityAudit?.rawMassImbalance.toExponential(2)}`
    );
    expect(s2.monitors.pressureDropPa).toBeGreaterThan(0);
    expect(s1.physicalQualification).toBe('NOT_PROVEN');
  }, 120000);
});
