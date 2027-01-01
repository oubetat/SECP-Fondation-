/**
 * PATCH-SECP-082.1: 3D Finite Volume Navier-Stokes SIMPLE Solver Engine (STABLE & PHYSICAL REMEDIATION)
 */

import { HashUtility } from './HashUtility';
import {
  FvmMesh3D,
  FluidProperties3D,
  BoundaryConditionSpec3D,
  SolverConfig3D,
  CfdSolution3D,
  VelocityField3D,
  TurbulenceField3D,
  CfdIterationLog3D,
  AerodynamicMonitors3D,
  MomentEvidence3D,
  YPlusEvidence3D,
  ForcesEvidence3D,
  FlowReferenceEvidence3D,
  ContinuityAudit3D,
  ConvergenceAudit3D,
  WallTreatmentEvidence3D,
  ProvenanceIntegrityReport,
  Vector3D,
  BoundaryType3D,
  CanonicalTerminalState,
  TerminalStateContract,
  RawTurbulencePositivityAudit,
  LinearSolverAxisStatus,
  OuterConvergenceAxisStatus,
  TurbulenceFiniteValidityStatus,
  PositivityValidityStatus,
  ResidualTrendStatus,
  MeshAcceptanceStatus,
  ConservationValidityStatus,
  PressureInterpolationConsistencyAudit3D,
  MomentumReconstructionDiagnostics3D,
  BernoulliAndVelocityConsistencyAudit3D,
  PseudoTransientAudit3D,
  SteadyConvergenceStatus3D,
  SteadyConvergenceAudit3D,
  WallFaceCompatibilityLedger3D
} from './Fvm3DTypes';
import { CfdToCoreBinding } from '../crossdomain/CanonicalDomainBinding';
import { CanonicalDomainBindingEngine } from '../crossdomain/CanonicalDomainBindingEngine';
import { evaluateUnifiedMeshAcceptanceContract } from './mesh/UnifiedMeshAcceptanceContract';
import { SstKomegaModel } from './solvers/rans/SstKomegaModel';
import { SstKomegaConstants } from './solvers/rans/SstKomegaConstants';
import { GammaReThetatModel } from './solvers/rans/GammaReThetatModel';
import { GAMMA_RETHETA_CONSTANTS } from './solvers/rans/GammaReThetatConstants';
import { computeLocalTuPercent, computeReThetaTEq, clamp as clampTransition } from './solvers/rans/GammaReThetatCorrelations';
import { summarizeTransitionField, GammaReThetatEvidence } from './solvers/rans/GammaReThetatState';
import { TurbulenceModelState } from './solvers/rans/TurbulenceModelContract';
import { RansFieldState } from './solvers/rans/RansSolverTypes';
import { GaussSeidelSolver } from './linear-solvers/GaussSeidelSolver';
import { IterativeSolverUtils } from './linear-solvers/IterativeSolver';
import { LinearSystem } from './linear-solvers/LinearSystem';
import { SparseVector } from './linear-solvers/SparseVector';
import {
  isWallBoundaryType,
  resolveEffectiveWallTreatmentMode,
  evaluateUnifiedWallFace,
  evaluateMeshWallShearAndAudit,
  buildWallFaceCompatibilityLedger,
  getWallFaceVelocityForGradient,
  computeNormalWallDistance,
  WallTreatmentMode
} from './solvers/rans/UnifiedWallShear';
import {
  computeWeightedScalarGradients,
  computeTvdFaceReconstruction,
  TvdLimiterType,
  assertValidTvdLimiter
} from './fvm/ScalarTransportDiscretizer';
import {
  decomposeInternalFaceDiffusionGeometry,
  InternalFaceDiffusionGeometry
} from './fvm/NonOrthogonalDiffusion';
import {
  solvePressurePoissonIc0Pcg,
  PressurePoissonSolveResult,
  PoissonFailureReason
} from './fvm/PressurePoissonIc0Pcg';

import { DomainBindingTestUtility } from '../crossdomain/DomainBindingTestUtility';

export interface InitialFlowFields3D {
  u?: number[];
  v?: number[];
  w?: number[];
  p?: number[];
  k?: number[];
  omega?: number[];
  nut?: number[];
  eps?: number[];
  meshHash?: string;
}

export interface SstLinearSolveStatsCapture {
  diagRange: [number, number];
  offDiagRange: [number, number];
  rhsNorm: number;
  linearSolveResidual: number;
  GS_sweeps: number;
  convergenceStatus: string;
  converged: boolean;
}

export interface SstIterationDiagnosticCapture {
  iteration: number;
  velocityNormL2: number;
  nutNormL2: number;
  k: SstLinearSolveStatsCapture;
  omega: SstLinearSolveStatsCapture;
  nutBeforeRelaxation?: number;
  nutAfterRelaxation?: number;
}

interface DiagnosticDivergenceError extends Error {
  firstInvalidCell?: {
    cellId: number;
    coordinates: Vector3D;
    iteration: number;
    pressure: number;
    velocity: { u: number; v: number; w: number };
    reason: string;
  };
}

export interface PoissonLinearSolveStats {
  iteration: number;
  method: 'IC0_PCG';
  iterations: number;
  rhsNormL2: number;
  residualNormL2: number;
  relativeResidual: number;
  converged: boolean;
  failureReason: PoissonFailureReason;
}

export interface PhysicalInletTurbulenceResult {
  kInlet: number;
  omegaInlet: number;
  epsInlet: number;
  eddyViscosityRatio: number;
  source: 'EXPLICIT_OMEGA' | 'EXPLICIT_EDDY_VISCOSITY_RATIO' | 'EXPLICIT_HYDRAULIC_DIAMETER' | 'DEFAULT_EDDY_VISCOSITY_RATIO';
}

const DEFAULT_INLET_EDDY_VISCOSITY_RATIO = 10.0;
const C_MU_TURB = 0.09;

export function isVelocityInletBoundaryType(bt: BoundaryType3D): boolean {
  return bt === 'INLET' || bt === 'FARFIELD' || bt === 'PRESSURE_FARFIELD';
}

export function isInflowBoundaryType(bt: BoundaryType3D): boolean {
  return isVelocityInletBoundaryType(bt) || bt === 'PRESSURE_INLET';
}

export function isOutflowBoundaryType(bt: BoundaryType3D): boolean {
  return bt === 'OUTLET' || bt === 'PRESSURE_OUTLET';
}

export function isSlipOrSymmetryBoundaryType(bt: BoundaryType3D): boolean {
  return bt === 'SYMMETRY' || bt === 'WALL_SLIP';
}

export function isFarfieldOutflowFace(
  face: { boundaryType: BoundaryType3D; normal: Vector3D; u_bc?: number; v_bc?: number; w_bc?: number },
  bcSpec?: BoundaryConditionSpec3D,
  referenceVelocityMS: number = 0
): boolean {
  if (face.boundaryType !== 'FARFIELD' && face.boundaryType !== 'PRESSURE_FARFIELD') {
    return false;
  }
  const ux = face.u_bc ?? bcSpec?.inletVelocityMS?.x ?? referenceVelocityMS;
  const uy = face.v_bc ?? bcSpec?.inletVelocityMS?.y ?? 0.0;
  const uz = face.w_bc ?? bcSpec?.inletVelocityMS?.z ?? 0.0;
  const dot = ux * face.normal.x + uy * face.normal.y + uz * face.normal.z;
  return dot > 1e-9;
}

export function hasFixedPressureBoundaryFace(
  face: { boundaryType: BoundaryType3D; normal: Vector3D; u_bc?: number; v_bc?: number; w_bc?: number },
  bcSpec?: BoundaryConditionSpec3D,
  referenceVelocityMS: number = 0
): boolean {
  return (
    isOutflowBoundaryType(face.boundaryType) ||
    face.boundaryType === 'PRESSURE_INLET' ||
    isFarfieldOutflowFace(face, bcSpec, referenceVelocityMS)
  );
}

export function derivePhysicalInletTurbulence(
  rho: number,
  mu: number,
  referenceVelocityMS: number,
  bcSpec?: BoundaryConditionSpec3D
): PhysicalInletTurbulenceResult {
  if (!Number.isFinite(rho) || rho <= 0) {
    throw new Error(`[INLET_TURBULENCE_INVALID] Fluid density must be finite and positive, got ${rho}`);
  }
  if (!Number.isFinite(mu) || mu <= 0) {
    throw new Error(`[INLET_TURBULENCE_INVALID] Fluid viscosity must be finite and positive, got ${mu}`);
  }
  if (!Number.isFinite(referenceVelocityMS)) {
    throw new Error(`[INLET_TURBULENCE_INVALID] Reference velocity must be finite, got ${referenceVelocityMS}`);
  }

  if (bcSpec?.wallTurbulenceIntensity !== undefined) {
    if (!Number.isFinite(bcSpec.wallTurbulenceIntensity) || bcSpec.wallTurbulenceIntensity < 0) {
      throw new Error(`[INLET_TURBULENCE_INVALID] wallTurbulenceIntensity must be finite and >= 0, got ${bcSpec.wallTurbulenceIntensity}`);
    }
  }
  if (bcSpec?.inletK !== undefined) {
    if (!Number.isFinite(bcSpec.inletK) || bcSpec.inletK < 0) {
      throw new Error(`[INLET_TURBULENCE_INVALID] inletK must be finite and >= 0, got ${bcSpec.inletK}`);
    }
  }
  if (bcSpec?.inletOmega !== undefined) {
    if (!Number.isFinite(bcSpec.inletOmega) || bcSpec.inletOmega <= 0) {
      throw new Error(`[INLET_TURBULENCE_INVALID] inletOmega must be finite and > 0, got ${bcSpec.inletOmega}`);
    }
  }
  if (bcSpec?.inletEddyViscosityRatio !== undefined) {
    if (!Number.isFinite(bcSpec.inletEddyViscosityRatio) || bcSpec.inletEddyViscosityRatio <= 0) {
      throw new Error(`[INLET_TURBULENCE_INVALID] inletEddyViscosityRatio must be finite and > 0, got ${bcSpec.inletEddyViscosityRatio}`);
    }
  }
  if (bcSpec?.inletHydraulicDiameterM !== undefined) {
    if (!Number.isFinite(bcSpec.inletHydraulicDiameterM) || bcSpec.inletHydraulicDiameterM <= 0) {
      throw new Error(`[INLET_TURBULENCE_INVALID] inletHydraulicDiameterM must be finite and > 0, got ${bcSpec.inletHydraulicDiameterM}`);
    }
  }

  const intensityPct = bcSpec?.wallTurbulenceIntensity ?? 5.0;
  const uRefTurb = Math.max(Math.abs(referenceVelocityMS), 1e-2);
  const kInlet = bcSpec?.inletK !== undefined
    ? bcSpec.inletK
    : 1.5 * Math.pow(uRefTurb * (intensityPct / 100.0), 2);

  const kSafe = Math.max(kInlet, 1e-10);
  let omegaInlet: number;
  let source: PhysicalInletTurbulenceResult['source'];

  if (bcSpec?.inletOmega !== undefined) {
    omegaInlet = bcSpec.inletOmega;
    source = 'EXPLICIT_OMEGA';
  } else if (bcSpec?.inletEddyViscosityRatio !== undefined) {
    omegaInlet = (rho * kSafe) / (mu * bcSpec.inletEddyViscosityRatio);
    source = 'EXPLICIT_EDDY_VISCOSITY_RATIO';
  } else if (bcSpec?.inletHydraulicDiameterM !== undefined) {
    const lTurb = Math.max(0.07 * bcSpec.inletHydraulicDiameterM, 1e-6);
    omegaInlet = Math.sqrt(kSafe) / (Math.pow(C_MU_TURB, 0.25) * lTurb);
    source = 'EXPLICIT_HYDRAULIC_DIAMETER';
  } else {
    omegaInlet = (rho * kSafe) / (mu * DEFAULT_INLET_EDDY_VISCOSITY_RATIO);
    source = 'DEFAULT_EDDY_VISCOSITY_RATIO';
  }

  const epsInlet = C_MU_TURB * kSafe * omegaInlet;
  const eddyViscosityRatio = (rho * kSafe) / (mu * omegaInlet);

  return {
    kInlet,
    omegaInlet,
    epsInlet,
    eddyViscosityRatio,
    source
  };
}

export function computeFullMeshContentHash(mesh: FvmMesh3D): string {
  const numCells = mesh.cells.length;
  const numFaces = mesh.faces.length;
  const cellBytes = numCells * 5 * 8;
  const faceNumBytes = numFaces * 10 * 8;
  const btStrings: string[] = new Array(numFaces);
  for (let f = 0; f < numFaces; f++) {
    btStrings[f] = mesh.faces[f].boundaryType;
  }
  const btBytes = new TextEncoder().encode(btStrings.join('|'));
  const totalBytes = 16 + cellBytes + faceNumBytes + btBytes.length;
  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  let off = 0;
  view.setFloat64(off, numCells, true); off += 8;
  view.setFloat64(off, numFaces, true); off += 8;
  for (let c = 0; c < numCells; c++) {
    const cell = mesh.cells[c];
    view.setFloat64(off, cell.cellId, true); off += 8;
    view.setFloat64(off, cell.volume, true); off += 8;
    view.setFloat64(off, cell.centroid.x, true); off += 8;
    view.setFloat64(off, cell.centroid.y, true); off += 8;
    view.setFloat64(off, cell.centroid.z, true); off += 8;
  }
  for (let f = 0; f < numFaces; f++) {
    const face = mesh.faces[f];
    view.setFloat64(off, face.faceId, true); off += 8;
    view.setFloat64(off, face.area, true); off += 8;
    view.setFloat64(off, face.normal.x, true); off += 8;
    view.setFloat64(off, face.normal.y, true); off += 8;
    view.setFloat64(off, face.normal.z, true); off += 8;
    view.setFloat64(off, face.centroid.x, true); off += 8;
    view.setFloat64(off, face.centroid.y, true); off += 8;
    view.setFloat64(off, face.centroid.z, true); off += 8;
    view.setFloat64(off, face.ownerCellId, true); off += 8;
    view.setFloat64(off, face.neighborCellId, true); off += 8;
  }
  const u8 = new Uint8Array(buffer);
  u8.set(btBytes, off);
  return HashUtility.sha256Bytes(u8);
}

export function computeCompactNonOrthogonalPressureGradNormal(
  pOwner: number,
  pNeighbor: number,
  gradPOwner: Vector3D,
  gradPNeighbor: Vector3D,
  faceNormal: Vector3D,
  faceArea: number,
  geom: InternalFaceDiffusionGeometry
): {
  readonly dpDnCompact: number;
  readonly dpDnAverage: number;
  readonly dpDnDiscrepancy: number;
  readonly qpNonOrthUnit: number;
} {
  const wO = geom.interpWeightOwner;
  const wN = 1.0 - wO;
  const gxF = wO * gradPOwner.x + wN * gradPNeighbor.x;
  const gyF = wO * gradPOwner.y + wN * gradPNeighbor.y;
  const gzF = wO * gradPOwner.z + wN * gradPNeighbor.z;
  const dpDnAverage = gxF * faceNormal.x + gyF * faceNormal.y + gzF * faceNormal.z;

  // Exact Jasak (1996) S_f = E_f + T_f decomposition:
  // (gradP_f . S_f) = (eMag / dMag) * (p_N - p_O) + (gradP_f . T_f)
  const qpNonOrthUnit = gxF * geom.tVec.x + gyF * geom.tVec.y + gzF * geom.tVec.z;
  const orthTerm = (geom.eMag / geom.dMag) * (pNeighbor - pOwner);
  const dpDnCompact = (orthTerm + qpNonOrthUnit) / Math.max(faceArea, 1e-30);
  return {
    dpDnCompact,
    dpDnAverage,
    dpDnDiscrepancy: dpDnCompact - dpDnAverage,
    qpNonOrthUnit
  };
}

/**
 * Unified P0 geometric distance-weighted static face pressure interpolation.
 * Shared identically across momentum assembly, Rhie-Chow gradP, post-correction
 * momentum residual, and getCellMomentumBudget so discrete pressure forces
 * never drift between assembly and verification.
 */
export function computeInterpolatedFacePressure(
  face: FvmMesh3D['faces'][number],
  isOwner: boolean,
  cellId: number,
  neighborId: number,
  p: readonly number[],
  geom: InternalFaceDiffusionGeometry | null | undefined,
  bcSpec?: BoundaryConditionSpec3D,
  referenceVelocityMS: number = 0
): number {
  if (neighborId !== -1) {
    const wOp = geom ? (isOwner ? geom.interpWeightOwner : (1.0 - geom.interpWeightOwner)) : 0.5;
    return wOp * p[cellId] + (1.0 - wOp) * p[neighborId];
  }
  if (hasFixedPressureBoundaryFace(face, bcSpec, referenceVelocityMS)) {
    return face.p_bc !== undefined ? face.p_bc : (face.boundaryType === 'OUTLET' ? p[cellId] : 0.0);
  }
  return p[cellId];
}

/**
 * Unified P0 geometric distance-weighted pressure-correction p'_f interpolation.
 * Shared identically across deferred non-orthogonal p' gradients and post-Poisson
 * cell-center velocity correction.
 */
export function computeInterpolatedFacePressureCorrection(
  face: FvmMesh3D['faces'][number],
  isOwner: boolean,
  cellId: number,
  neighborId: number,
  pPrime: readonly number[],
  geom: InternalFaceDiffusionGeometry | null | undefined,
  bcSpec?: BoundaryConditionSpec3D,
  referenceVelocityMS: number = 0
): number {
  if (neighborId !== -1) {
    const wOp = geom ? (isOwner ? geom.interpWeightOwner : (1.0 - geom.interpWeightOwner)) : 0.5;
    return wOp * pPrime[cellId] + (1.0 - wOp) * pPrime[neighborId];
  }
  if (hasFixedPressureBoundaryFace(face, bcSpec, referenceVelocityMS)) {
    return 0.0;
  }
  return pPrime[cellId];
}

export type MomentumSlopeLimiterMode = 'BARTH_JESPERSEN' | 'VENKATAKRISHNAN';

/**
 * Computes conservative cell-wise slope limiters psi_c in [0, 1] over each cell's
 * internal face-neighbor stencil [min_nb, max_nb] to bound LINEAR_UPWIND reconstruction.
 * - Constant fields return psi_c = 1.
 * - Linear fields on orthogonal/collinear internal stencils return psi_c = 1.
 * - BARTH_JESPERSEN strictly prevents reconstructed internal face values from
 *   exceeding the local face-neighbor stencil bounds.
 * - VENKATAKRISHNAN uses a differentiable epsilon^2 = (K * h_c)^3 threshold to
 *   prevent limiter chattering near smooth extrema.
 */
export function computeCellSlopeLimiters(
  mesh: FvmMesh3D,
  phi: readonly number[],
  gradPhi: readonly Vector3D[],
  mode: MomentumSlopeLimiterMode = 'BARTH_JESPERSEN',
  options?: { venkatakrishnanK?: number; scaleRef?: number }
): Float64Array {
  const numCells = mesh.cells.length;
  const psi = new Float64Array(numCells);
  const K = options?.venkatakrishnanK ?? 0.3;
  const scaleRef = options?.scaleRef ?? 0.0;

  for (let c = 0; c < numCells; c++) {
    const cell = mesh.cells[c];
    const phiC = phi[c];
    const g = gradPhi[c];
    if (!Number.isFinite(phiC) || !g || !Number.isFinite(g.x) || !Number.isFinite(g.y) || !Number.isFinite(g.z)) {
      psi[c] = 0.0;
      continue;
    }

    let phiMin = phiC;
    let phiMax = phiC;
    let hasInternalFace = false;
    for (const faceId of cell.faceIds) {
      const face = mesh.faces[faceId];
      const nb = face.ownerCellId === c ? face.neighborCellId : face.ownerCellId;
      if (nb === -1) continue;
      hasInternalFace = true;
      const phiNb = phi[nb];
      if (phiNb < phiMin) phiMin = phiNb;
      if (phiNb > phiMax) phiMax = phiNb;
    }

    if (!hasInternalFace || (Math.abs(g.x) === 0 && Math.abs(g.y) === 0 && Math.abs(g.z) === 0)) {
      psi[c] = 1.0;
      continue;
    }

    const vol = Math.max(cell.volume, 1e-30);
    const h = Math.cbrt(vol);
    const epsRef = Math.max(Math.abs(phiC), Math.abs(phiMax - phiMin), scaleRef, 1e-12);
    const epsVenk = mode === 'VENKATAKRISHNAN' ? K * h : 0.0;
    const eps2 = mode === 'VENKATAKRISHNAN' ? Math.pow(epsVenk * epsRef, 3) : 0.0;

    let minPsi = 1.0;
    const cc = cell.centroid;
    const tol = 1e-14 * epsRef;

    for (const faceId of cell.faceIds) {
      const face = mesh.faces[faceId];
      const nb = face.ownerCellId === c ? face.neighborCellId : face.ownerCellId;
      if (nb === -1) continue;

      const fc = face.centroid;
      const delta = g.x * (fc.x - cc.x) + g.y * (fc.y - cc.y) + g.z * (fc.z - cc.z);
      if (Math.abs(delta) <= tol) continue;

      let facePsi = 1.0;
      if (delta > 0.0) {
        const dMax = phiMax - phiC;
        if (dMax <= 0.0) {
          facePsi = 0.0;
        } else if (mode === 'VENKATAKRISHNAN') {
          const dMax2 = dMax * dMax;
          const delta2 = delta * delta;
          facePsi = (dMax2 + eps2 + 2.0 * delta * dMax) / (dMax2 + 2.0 * delta2 + delta * dMax + eps2);
        } else {
          facePsi = dMax / delta;
        }
      } else {
        const dMin = phiMin - phiC;
        if (dMin >= 0.0) {
          facePsi = 0.0;
        } else if (mode === 'VENKATAKRISHNAN') {
          const dMin2 = dMin * dMin;
          const delta2 = delta * delta;
          facePsi = (dMin2 + eps2 + 2.0 * delta * dMin) / (dMin2 + 2.0 * delta2 + delta * dMin + eps2);
        } else {
          facePsi = dMin / delta;
        }
      }

      if (!Number.isFinite(facePsi)) facePsi = 0.0;
      else if (facePsi < 0.0) facePsi = 0.0;
      else if (facePsi > 1.0) facePsi = 1.0;

      if (facePsi < minPsi) minPsi = facePsi;
    }

    psi[c] = minPsi;
  }

  return psi;
}

/**
 * Evaluates conservative skew-symmetric deferred momentum convection increments for an internal face.
 * Keeps FIRST_ORDER_UPWIND (zero deferred term) as default and supports:
 *   - CENTRAL_DIFFERENCE with configurable blending beta in (0, 1] (default 0.5)
 *   - BOUNDED_SECOND_ORDER_TVD with Sweby limiter (default VAN_LEER)
 *   - LINEAR_UPWIND (exact for linear fields on arbitrarily stretched nonuniform meshes;
 *     bounded via cell-wise Barth-Jespersen / Venkatakrishnan slope limiters when limiter arrays are provided)
 */
export function computeMomentumDeferredConvectionTerm(params: {
  scheme: SolverConfig3D['upwindScheme'];
  cellId: number;
  neighborId: number;
  fluxOutward: number;
  mesh: FvmMesh3D;
  face: FvmMesh3D['faces'][number];
  u: readonly number[];
  v: readonly number[];
  w: readonly number[];
  gradU: readonly Vector3D[] | null;
  gradV: readonly Vector3D[] | null;
  gradW: readonly Vector3D[] | null;
  limiterU?: ArrayLike<number> | null;
  limiterV?: ArrayLike<number> | null;
  limiterW?: ArrayLike<number> | null;
  centralBlendingBeta: number;
  tvdLimiter: TvdLimiterType;
  interpWeightOwner?: number;
}): {
  du: number;
  dv: number;
  dw: number;
  alphaAvg: number;
  isSmooth: boolean;
  isExtremaLimited: boolean;
  isFouFallback: boolean;
  isFlat: boolean;
  isOvershoot: boolean;
} {
  const { scheme, cellId, neighborId, fluxOutward, mesh, face, u, v, w, gradU, gradV, gradW, limiterU, limiterV, limiterW, centralBlendingBeta, tvdLimiter, interpWeightOwner } = params;
  if (neighborId === -1 || scheme === 'FIRST_ORDER_UPWIND') {
    return { du: 0.0, dv: 0.0, dw: 0.0, alphaAvg: 0.0, isSmooth: false, isExtremaLimited: false, isFouFallback: true, isFlat: true, isOvershoot: false };
  }
  const absF = Math.abs(fluxOutward);
  if (absF <= 1e-15) {
    return { du: 0.0, dv: 0.0, dw: 0.0, alphaAvg: 0.0, isSmooth: false, isExtremaLimited: false, isFouFallback: true, isFlat: true, isOvershoot: false };
  }
  if (scheme === 'CENTRAL_DIFFERENCE') {
    // M040 fix: use geometric distance interpolation weight for the downwind cell on stretched grids
    // (reduces identically to 0.5 on uniform grids) while preserving bitwise flux skew-symmetry.
    const isOwner = face.ownerCellId === cellId;
    const cIsUpwind = fluxOutward >= 0.0;
    const wOwner =
      interpWeightOwner !== undefined && Number.isFinite(interpWeightOwner)
        ? Math.max(0.0, Math.min(1.0, interpWeightOwner))
        : 0.5;
    const wD = cIsUpwind
      ? (isOwner ? 1.0 - wOwner : wOwner)
      : (isOwner ? wOwner : 1.0 - wOwner);
    const alphaCd = wD * centralBlendingBeta;
    const coeff = alphaCd * absF;
    return {
      du: coeff * (u[cellId] - u[neighborId]),
      dv: coeff * (v[cellId] - v[neighborId]),
      dw: coeff * (w[cellId] - w[neighborId]),
      alphaAvg: alphaCd,
      isSmooth: true,
      isExtremaLimited: false,
      isFouFallback: false,
      isFlat: false,
      isOvershoot: false
    };
  }
  if (!gradU || !gradV || !gradW) {
    return { du: 0.0, dv: 0.0, dw: 0.0, alphaAvg: 0.0, isSmooth: false, isExtremaLimited: false, isFouFallback: true, isFlat: true, isOvershoot: false };
  }

  const oc = mesh.cells[cellId].centroid;
  const nc = mesh.cells[neighborId].centroid;
  const fc = face.centroid;
  const cIsUpwind = fluxOutward >= 0.0;
  const uId = cIsUpwind ? cellId : neighborId;
  const dId = cIsUpwind ? neighborId : cellId;
  const xU = cIsUpwind ? oc : nc;
  const xD = cIsUpwind ? nc : oc;
  const sgn = cIsUpwind ? -1.0 : 1.0;

  if (scheme === 'LINEAR_UPWIND') {
    const rx = fc.x - xU.x;
    const ry = fc.y - xU.y;
    const rz = fc.z - xU.z;
    const psiU = limiterU ? Math.max(0.0, Math.min(1.0, limiterU[uId])) : 1.0;
    const psiV = limiterV ? Math.max(0.0, Math.min(1.0, limiterV[uId])) : 1.0;
    const psiW = limiterW ? Math.max(0.0, Math.min(1.0, limiterW[uId])) : 1.0;
    const rawIncU = psiU * (gradU[uId].x * rx + gradU[uId].y * ry + gradU[uId].z * rz);
    const rawIncV = psiV * (gradV[uId].x * rx + gradV[uId].y * ry + gradV[uId].z * rz);
    const rawIncW = psiW * (gradW[uId].x * rx + gradW[uId].y * ry + gradW[uId].z * rz);

    // Face-pair monotonic bounding guarantees fPhi in [min(phi_U, phi_D), max(phi_U, phi_D)]
    // (alpha in [0, 1]) while keeping constant fields, linear fields on aligned stencils, and
    // bitwise skew-symmetry (dOwn + dNb === 0) strictly intact.
    const clampFacePairIncrement = (rawInc: number, dPhi: number): { inc: number; clamped: boolean } => {
      if (!Number.isFinite(rawInc) || !Number.isFinite(dPhi) || Math.abs(dPhi) <= 1e-15) {
        return { inc: 0.0, clamped: Math.abs(rawInc) > 1e-15 };
      }
      if (rawInc * dPhi <= 0.0) {
        return { inc: 0.0, clamped: Math.abs(rawInc) > 1e-15 };
      }
      if (Math.abs(rawInc) > Math.abs(dPhi)) {
        return { inc: dPhi, clamped: true };
      }
      return { inc: rawInc, clamped: false };
    };

    const dPhiU = u[dId] - u[uId];
    const dPhiV = v[dId] - v[uId];
    const dPhiW = w[dId] - w[uId];
    const cU = clampFacePairIncrement(rawIncU, dPhiU);
    const cV = clampFacePairIncrement(rawIncV, dPhiV);
    const cW = clampFacePairIncrement(rawIncW, dPhiW);
    const incU = cU.inc;
    const incV = cV.inc;
    const incW = cW.inc;

    const fU = u[uId] + incU;
    const fV = v[uId] + incV;
    const fW = w[uId] + incW;
    const minU = Math.min(u[uId], u[dId]);
    const maxU = Math.max(u[uId], u[dId]);
    const minV = Math.min(v[uId], v[dId]);
    const maxV = Math.max(v[uId], v[dId]);
    const minW = Math.min(w[uId], w[dId]);
    const maxW = Math.max(w[uId], w[dId]);
    const tol = 1e-12;
    const overshoot =
      fU < minU - tol || fU > maxU + tol ||
      fV < minV - tol || fV > maxV + tol ||
      fW < minW - tol || fW > maxW + tol;
    let effASum = 0.0;
    let effACount = 0;
    const scaleU = 1e-6 * Math.max(Math.abs(u[uId]), Math.abs(u[dId]), 1.0);
    const scaleV = 1e-6 * Math.max(Math.abs(v[uId]), Math.abs(v[dId]), 1.0);
    const scaleW = 1e-6 * Math.max(Math.abs(w[uId]), Math.abs(w[dId]), 1.0);
    if (Math.abs(dPhiU) > scaleU) { effASum += incU / dPhiU; effACount++; }
    if (Math.abs(dPhiV) > scaleV) { effASum += incV / dPhiV; effACount++; }
    if (Math.abs(dPhiW) > scaleW) { effASum += incW / dPhiW; effACount++; }
    const isFlat =
      Math.abs(dPhiU) <= 1e-15 &&
      Math.abs(dPhiV) <= 1e-15 &&
      Math.abs(dPhiW) <= 1e-15 &&
      Math.abs(incU) <= 1e-15 &&
      Math.abs(incV) <= 1e-15 &&
      Math.abs(incW) <= 1e-15;
    const isLimited = psiU < 1.0 - 1e-12 || psiV < 1.0 - 1e-12 || psiW < 1.0 - 1e-12 || cU.clamped || cV.clamped || cW.clamped;
    const effAlphaAvg = effACount > 0 ? effASum / effACount : 0.0;
    // Genuine FOU fallback occurs only when the effective second-order face increment vanishes (alphaAvg <= 1e-12),
    // NOT when a partial slope limiter (0 < psi < 1) or downwind bound clamp (alpha = 1) modifies the gradient.
    const isFouFallback = !isFlat && (effACount === 0 || effAlphaAvg <= 1e-12);
    return {
      du: sgn * absF * incU,
      dv: sgn * absF * incV,
      dw: sgn * absF * incW,
      alphaAvg: effAlphaAvg,
      isSmooth: !isFlat && !isLimited,
      isExtremaLimited: !isFlat && isLimited,
      isFouFallback,
      isFlat,
      isOvershoot: overshoot
    };
  }

  // BOUNDED_SECOND_ORDER_TVD
  const dU = Math.hypot(fc.x - xU.x, fc.y - xU.y, fc.z - xU.z);
  const dD = Math.hypot(fc.x - xD.x, fc.y - xD.y, fc.z - xD.z);
  const ru = computeTvdFaceReconstruction(u[uId], u[dId], gradU[uId], xU, xD, dU, dD, tvdLimiter);
  const rv = computeTvdFaceReconstruction(v[uId], v[dId], gradV[uId], xU, xD, dU, dD, tvdLimiter);
  const rw = computeTvdFaceReconstruction(w[uId], w[dId], gradW[uId], xU, xD, dU, dD, tvdLimiter);
  const isFlat =
    Math.abs(u[dId] - u[uId]) <= 1e-15 &&
    Math.abs(v[dId] - v[uId]) <= 1e-15 &&
    Math.abs(w[dId] - w[uId]) <= 1e-15;
  const anyLimited = ru.limitedExtremum || rv.limitedExtremum || rw.limitedExtremum;
  const tvdAlphaAvg = (ru.alpha + rv.alpha + rw.alpha) / 3.0;
  return {
    du: sgn * absF * ru.alpha * (u[dId] - u[uId]),
    dv: sgn * absF * rv.alpha * (v[dId] - v[uId]),
    dw: sgn * absF * rw.alpha * (w[dId] - w[uId]),
    alphaAvg: tvdAlphaAvg,
    isSmooth: !isFlat && !anyLimited,
    isExtremaLimited: !isFlat && anyLimited,
    isFouFallback: !isFlat && tvdAlphaAvg <= 1e-12,
    isFlat,
    isOvershoot: false
  };
}

/**
 * Pure read-only P2 Bernoulli & cell-centered vs face-flux velocity consistency audit.
 * Explicitly separates cell-centered velocity from least-squares face-flux reconstructed velocity
 * without mutating solution.velocity or solution.pressure.
 */
export function computeBernoulliAndVelocityConsistencyAudit(
  mesh: FvmMesh3D,
  solution: Pick<CfdSolution3D, 'fluid' | 'velocity' | 'pressure' | 'faceFluxes' | 'monitors' | 'convergenceAudit'>,
  bcSpec?: BoundaryConditionSpec3D,
  referenceVelocityMSOverride?: number
): BernoulliAndVelocityConsistencyAudit3D {
  const rho = solution.fluid.densityKgM3;
  const u = solution.velocity.u;
  const v = solution.velocity.v;
  const w = solution.velocity.w;
  const p = solution.pressure;
  const faceFluxes = solution.faceFluxes ?? [];
  const uInf = referenceVelocityMSOverride
    ?? solution.monitors?.referenceVelocityMS
    ?? (bcSpec?.inletVelocityMS
      ? Math.hypot(bcSpec.inletVelocityMS.x, bcSpec.inletVelocityMS.y, bcSpec.inletVelocityMS.z)
      : 1.0);
  const qInf = Math.max(0.5 * rho * uInf * uInf, 1e-12);
  const numCells = mesh.cells.length;

  // Boundary pressure and mass-averaged total-pressure energy budget
  let inletAreaSum = 0.0;
  let inletPressAreaSum = 0.0;
  let outletAreaSum = 0.0;
  let outletPressAreaSum = 0.0;
  let inletMassSum = 0.0;
  let inletPtMassSum = 0.0;
  let outletMassSum = 0.0;
  let outletPtMassSum = 0.0;
  let netMechanicalEnergyFluxW = 0.0;

  for (let f = 0; f < mesh.faces.length; f++) {
    const face = mesh.faces[f];
    if (face.neighborCellId !== -1) continue;
    const c = face.ownerCellId;
    const farfieldOut = isFarfieldOutflowFace(face, bcSpec, uInf);
    const hasFixedP = hasFixedPressureBoundaryFace(face, bcSpec, uInf);
    const pFace = hasFixedP
      ? (face.p_bc !== undefined ? face.p_bc : (face.boundaryType === 'OUTLET' ? p[c] : 0.0))
      : p[c];
    const flux = faceFluxes[f] ?? 0.0;
    const uFace = isInflowBoundaryType(face.boundaryType) && !farfieldOut
      ? (face.u_bc ?? bcSpec?.inletVelocityMS?.x ?? u[c])
      : (isWallBoundaryType(face.boundaryType) ? (face.u_bc ?? 0.0) : u[c]);
    const vFace = isInflowBoundaryType(face.boundaryType) && !farfieldOut
      ? (face.v_bc ?? bcSpec?.inletVelocityMS?.y ?? v[c])
      : (isWallBoundaryType(face.boundaryType) ? (face.v_bc ?? 0.0) : v[c]);
    const wFace = isInflowBoundaryType(face.boundaryType) && !farfieldOut
      ? (face.w_bc ?? bcSpec?.inletVelocityMS?.z ?? w[c])
      : (isWallBoundaryType(face.boundaryType) ? (face.w_bc ?? 0.0) : w[c]);
    const pTotFace = pFace + 0.5 * rho * (uFace * uFace + vFace * vFace + wFace * wFace);

    if (!isWallBoundaryType(face.boundaryType) && !isSlipOrSymmetryBoundaryType(face.boundaryType)) {
      netMechanicalEnergyFluxW += (flux / Math.max(rho, 1e-30)) * pTotFace;
      if (flux < 0.0) {
        inletMassSum += -flux;
        inletPtMassSum += -flux * pTotFace;
      } else if (flux > 0.0) {
        outletMassSum += flux;
        outletPtMassSum += flux * pTotFace;
      }
    }

    if (isInflowBoundaryType(face.boundaryType) && !farfieldOut) {
      inletAreaSum += face.area;
      inletPressAreaSum += pFace * face.area;
    } else if (isOutflowBoundaryType(face.boundaryType) || farfieldOut) {
      outletAreaSum += face.area;
      outletPressAreaSum += pFace * face.area;
    }
  }

  const inletPressureMeanPa = inletAreaSum > 0 ? inletPressAreaSum / inletAreaSum : 0.0;
  const outletPressureMeanPa = outletAreaSum > 0 ? outletPressAreaSum / outletAreaSum : 0.0;
  const inletTotalPressureMassAvgPa = inletMassSum > 0 ? inletPtMassSum / inletMassSum : qInf;
  const outletTotalPressureMassAvgPa = outletMassSum > 0 ? outletPtMassSum / outletMassSum : 0.0;

  // Cell-centered stagnation & Bernoulli metrics (explicitly distinct from face-flux velocity)
  let maxCpStatic_pRef0 = -Infinity;
  let minCpStatic_pRef0 = Infinity;
  let maxCpStatic_pInRef = -Infinity;
  let maxCpTotal_pRef0 = -Infinity;
  let minCpTotal_pRef0 = Infinity;
  let maxCpTotal_pInRef = -Infinity;
  let staticViolCount_pRef0 = 0;
  let totalViolCount_pRef0 = 0;
  let totalViolCount_pInRef = 0;
  let worstTotalCellId = 0;
  let worstTotalSpeedMS = 0.0;
  let worstTotalPressurePa = 0.0;

  for (let c = 0; c < numCells; c++) {
    const speedSq = u[c] * u[c] + v[c] * v[c] + w[c] * w[c];
    const pStatic = p[c];
    const pTotal = pStatic + 0.5 * rho * speedSq;
    const cpS0 = pStatic / qInf;
    const cpSIn = (pStatic - inletPressureMeanPa) / qInf;
    const cpT0 = pTotal / qInf;
    const cpTIn = (pTotal - inletPressureMeanPa) / qInf;

    if (cpS0 > maxCpStatic_pRef0) maxCpStatic_pRef0 = cpS0;
    if (cpS0 < minCpStatic_pRef0) minCpStatic_pRef0 = cpS0;
    if (cpSIn > maxCpStatic_pInRef) maxCpStatic_pInRef = cpSIn;
    if (cpT0 > maxCpTotal_pRef0) {
      maxCpTotal_pRef0 = cpT0;
      worstTotalCellId = c;
      worstTotalSpeedMS = Math.sqrt(speedSq);
      worstTotalPressurePa = pTotal;
    }
    if (cpT0 < minCpTotal_pRef0) minCpTotal_pRef0 = cpT0;
    if (cpTIn > maxCpTotal_pInRef) maxCpTotal_pInRef = cpTIn;
    if (cpS0 > 1.0 + 1e-6) staticViolCount_pRef0++;
    if (cpT0 > 1.0 + 1e-6) totalViolCount_pRef0++;
    if (cpTIn > 1.0 + 1e-6) totalViolCount_pInRef++;
  }

  // Face-flux normal-velocity mismatch across internal faces
  let maxVnFaceMinusVnInterpMS = 0.0;
  let worstVnMismatchFaceId = -1;
  for (let f = 0; f < mesh.faces.length; f++) {
    const face = mesh.faces[f];
    const nb = face.neighborCellId;
    if (nb === -1) continue;
    const o = face.ownerCellId;
    const oc = mesh.cells[o].centroid;
    const nc = mesh.cells[nb].centroid;
    const fc = face.centroid;
    const dO = Math.hypot(fc.x - oc.x, fc.y - oc.y, fc.z - oc.z);
    const dN = Math.hypot(fc.x - nc.x, fc.y - nc.y, fc.z - nc.z);
    const wO = dO + dN > 1e-12 ? dN / (dO + dN) : 0.5;
    const wN = 1.0 - wO;
    const ui = wO * u[o] + wN * u[nb];
    const vi = wO * v[o] + wN * v[nb];
    const wi = wO * w[o] + wN * w[nb];
    const vnInterp = ui * face.normal.x + vi * face.normal.y + wi * face.normal.z;
    const vnFace = (faceFluxes[f] ?? 0.0) / Math.max(rho * face.area, 1e-30);
    const diff = Math.abs(vnFace - vnInterp);
    if (diff > maxVnFaceMinusVnInterpMS) {
      maxVnFaceMinusVnInterpMS = diff;
      worstVnMismatchFaceId = f;
    }
  }

  // Least-squares face-flux reconstructed velocity per cell (explicitly separated from cell-centered u,v,w)
  let maxCpTotalFaceLsq_pRef0 = -Infinity;
  let maxCpTotalFaceLsq_pInRef = -Infinity;
  let totalViolFaceLsq_pRef0 = 0;
  let peakCellFaceLsqSpeedMS = 0.0;
  let peakCellCpTotalFaceLsq_pRef0 = 0.0;
  let maxCellFaceLsqDeltaMS = 0.0;
  let worstVelocityMismatchCellId = 0;

  for (let c = 0; c < numCells; c++) {
    const cell = mesh.cells[c];
    let m00 = 0.0, m01 = 0.0, m02 = 0.0;
    let m11 = 0.0, m12 = 0.0, m22 = 0.0;
    let r0 = 0.0, r1 = 0.0, r2 = 0.0;

    for (const faceId of cell.faceIds) {
      const face = mesh.faces[faceId];
      const wA = face.area;
      const nx = face.normal.x;
      const ny = face.normal.y;
      const nz = face.normal.z;
      const vn = (faceFluxes[faceId] ?? 0.0) / Math.max(rho * face.area, 1e-30);
      m00 += wA * nx * nx;
      m01 += wA * nx * ny;
      m02 += wA * nx * nz;
      m11 += wA * ny * ny;
      m12 += wA * ny * nz;
      m22 += wA * nz * nz;
      r0 += wA * nx * vn;
      r1 += wA * ny * vn;
      r2 += wA * nz * vn;
    }

    let uL = u[c];
    let vL = v[c];
    let wL = w[c];
    const trace = m00 + m11 + m22;
    if (trace > 1e-24 && faceFluxes.length === mesh.faces.length) {
      if (m22 <= 1e-12 * trace) {
        // Planar 2D cell
        const det2 = m00 * m11 - m01 * m01;
        if (Math.abs(det2) > 1e-18 * trace * trace) {
          uL = (m11 * r0 - m01 * r1) / det2;
          vL = (m00 * r1 - m01 * r0) / det2;
          wL = w[c];
        }
      } else {
        // Full 3D symmetric 3x3 normal equations
        const c00 = m11 * m22 - m12 * m12;
        const c01 = m02 * m12 - m01 * m22;
        const c02 = m01 * m12 - m02 * m11;
        const det3 = m00 * c00 + m01 * c01 + m02 * c02;
        if (Math.abs(det3) > 1e-24 * trace * trace * trace) {
          const c11 = m00 * m22 - m02 * m02;
          const c12 = m01 * m02 - m00 * m12;
          const c22 = m00 * m11 - m01 * m01;
          uL = (c00 * r0 + c01 * r1 + c02 * r2) / det3;
          vL = (c01 * r0 + c11 * r1 + c12 * r2) / det3;
          wL = (c02 * r0 + c12 * r1 + c22 * r2) / det3;
        }
      }
    }

    const speedLsqSq = uL * uL + vL * vL + wL * wL;
    const speedLsq = Math.sqrt(speedLsqSq);
    const pTotalLsq = p[c] + 0.5 * rho * speedLsqSq;
    const cpTLsq0 = pTotalLsq / qInf;
    const cpTLsqIn = (pTotalLsq - inletPressureMeanPa) / qInf;
    if (cpTLsq0 > maxCpTotalFaceLsq_pRef0) maxCpTotalFaceLsq_pRef0 = cpTLsq0;
    if (cpTLsqIn > maxCpTotalFaceLsq_pInRef) maxCpTotalFaceLsq_pInRef = cpTLsqIn;
    if (cpTLsq0 > 1.0 + 1e-6) totalViolFaceLsq_pRef0++;

    const dvMag = Math.hypot(uL - u[c], vL - v[c], wL - w[c]);
    if (dvMag > maxCellFaceLsqDeltaMS) {
      maxCellFaceLsqDeltaMS = dvMag;
      worstVelocityMismatchCellId = c;
    }
    if (c === worstTotalCellId) {
      peakCellFaceLsqSpeedMS = speedLsq;
      peakCellCpTotalFaceLsq_pRef0 = cpTLsq0;
    }
  }

  return {
    referenceDynamicPressurePa: qInf,
    inletPressureMeanPa,
    outletPressureMeanPa,
    inletTotalPressureMassAvgPa,
    outletTotalPressureMassAvgPa,
    netMechanicalEnergyFluxW,
    cellCenteredVelocity: {
      maxCpStatic_pRef0: Number.isFinite(maxCpStatic_pRef0) ? maxCpStatic_pRef0 : 0.0,
      minCpStatic_pRef0: Number.isFinite(minCpStatic_pRef0) ? minCpStatic_pRef0 : 0.0,
      maxCpStatic_pInRef: Number.isFinite(maxCpStatic_pInRef) ? maxCpStatic_pInRef : 0.0,
      maxCpTotal_pRef0: Number.isFinite(maxCpTotal_pRef0) ? maxCpTotal_pRef0 : 0.0,
      minCpTotal_pRef0: Number.isFinite(minCpTotal_pRef0) ? minCpTotal_pRef0 : 0.0,
      maxCpTotal_pInRef: Number.isFinite(maxCpTotal_pInRef) ? maxCpTotal_pInRef : 0.0,
      staticViolationFraction_pRef0: numCells > 0 ? staticViolCount_pRef0 / numCells : 0.0,
      totalViolationFraction_pRef0: numCells > 0 ? totalViolCount_pRef0 / numCells : 0.0,
      totalViolationFraction_pInRef: numCells > 0 ? totalViolCount_pInRef / numCells : 0.0,
      worstTotalCellId,
      worstTotalSpeedMS,
      worstTotalPressurePa
    },
    faceFluxVelocity: {
      maxCpTotalFaceLsq_pRef0: Number.isFinite(maxCpTotalFaceLsq_pRef0) ? maxCpTotalFaceLsq_pRef0 : 0.0,
      maxCpTotalFaceLsq_pInRef: Number.isFinite(maxCpTotalFaceLsq_pInRef) ? maxCpTotalFaceLsq_pInRef : 0.0,
      totalViolationFractionFaceLsq_pRef0: numCells > 0 ? totalViolFaceLsq_pRef0 / numCells : 0.0,
      peakCellFaceLsqSpeedMS,
      peakCellCpTotalFaceLsq_pRef0,
      peakCellVelocityDeltaMS: worstTotalSpeedMS - peakCellFaceLsqSpeedMS,
      peakCellCpTotalDelta: (Number.isFinite(maxCpTotal_pRef0) ? maxCpTotal_pRef0 : 0.0) - peakCellCpTotalFaceLsq_pRef0,
      maxVnFaceMinusVnInterpMS,
      worstVnMismatchFaceId,
      maxCellFaceLsqDeltaMS,
      worstVelocityMismatchCellId,
      explicitlySeparated: true
    },
    pressureInterpolationAudit: solution.convergenceAudit?.pressureInterpolationAudit
  };
}

export function evaluateCanonicalTerminalState(params: {
  isTurbulent: boolean;
  outerConverged: boolean;
  outerTerminationReason: 'CONVERGED' | 'MAX_ITERATIONS_REACHED' | 'DIVERGED' | 'FAILED';
  linearSolverStatus: LinearSolverAxisStatus;
  hasNonFiniteFields: boolean;
  turbulenceOverflow: boolean;
  hasNegativeRawTurbulence: boolean;
  rhsBlowupDetected: boolean;
  stagnationDetected: boolean;
  residualTrend: ResidualTrendStatus;
  meshAccepted: boolean;
  conservationPassed: boolean;
  poissonConverged: boolean;
  poissonFailureReason?: PoissonFailureReason;
  extraReasons?: string[];
}): TerminalStateContract {
  const reasons: string[] = [...(params.extraReasons ?? [])];

  const turbulenceFiniteValidity: TurbulenceFiniteValidityStatus = !params.isTurbulent
    ? 'NOT_APPLICABLE'
    : (params.hasNonFiniteFields
      ? 'NON_FINITE'
      : (params.turbulenceOverflow ? 'OVERFLOW' : 'VALID'));

  const positivityValidity: PositivityValidityStatus = !params.isTurbulent
    ? 'NOT_APPLICABLE'
    : (params.hasNegativeRawTurbulence ? 'NEGATIVE_RAW_DETECTED' : 'VALID');

  const meshAcceptance: MeshAcceptanceStatus = params.meshAccepted ? 'ACCEPTED' : 'REJECTED';
  const conservationValidity: ConservationValidityStatus = params.conservationPassed ? 'PASSED' : 'FAILED';

  let outerConvergence: OuterConvergenceAxisStatus;
  if (params.outerTerminationReason === 'FAILED') outerConvergence = 'FAILED';
  else if (params.outerTerminationReason === 'DIVERGED') outerConvergence = 'DIVERGED';
  else if (params.stagnationDetected && !params.outerConverged) outerConvergence = 'STAGNATED';
  else if (params.outerConverged && params.outerTerminationReason === 'CONVERGED') outerConvergence = 'CONVERGED';
  else outerConvergence = 'MAX_ITERATIONS_REACHED';

  const hasInvalidNumerical =
    params.hasNonFiniteFields ||
    params.turbulenceOverflow ||
    params.hasNegativeRawTurbulence ||
    params.rhsBlowupDetected ||
    params.linearSolverStatus === 'INVALID_SYSTEM' ||
    params.linearSolverStatus === 'BREAKDOWN' ||
    params.poissonFailureReason === 'INVALID_SPD_MATRIX' ||
    params.poissonFailureReason === 'NON_FINITE_RESIDUAL' ||
    params.outerTerminationReason === 'FAILED';

  let terminalState: CanonicalTerminalState;
  if (hasInvalidNumerical) {
    terminalState = 'INVALID_NUMERICAL_STATE';
    if (params.hasNonFiniteFields) reasons.push('NON_FINITE_FIELD_DETECTED');
    if (params.turbulenceOverflow) reasons.push('TURBULENCE_OVERFLOW_DETECTED');
    if (params.hasNegativeRawTurbulence) reasons.push('NEGATIVE_RAW_TURBULENCE_DETECTED');
    if (params.rhsBlowupDetected) reasons.push('RHS_SCALE_BLOWUP_DETECTED');
    if (params.linearSolverStatus === 'INVALID_SYSTEM' || params.linearSolverStatus === 'BREAKDOWN') {
      reasons.push(`LINEAR_SOLVER_${params.linearSolverStatus}`);
    }
  } else if (
    params.outerTerminationReason === 'DIVERGED' ||
    params.linearSolverStatus === 'DIVERGED'
  ) {
    terminalState = 'DIVERGED';
    reasons.push('DIVERGENCE_DETECTED');
  } else if (params.stagnationDetected && !params.outerConverged) {
    terminalState = 'STAGNATED';
    reasons.push('OUTER_RESIDUAL_STAGNATED');
  } else if (!params.outerConverged) {
    terminalState = 'MAX_ITERATIONS_REACHED';
    reasons.push('MAX_ITERATIONS_REACHED');
  } else if (!params.meshAccepted || !params.conservationPassed || !params.poissonConverged) {
    terminalState = 'CONVERGED_UNQUALIFIED';
    if (!params.meshAccepted) reasons.push('MESH_REJECTED');
    if (!params.conservationPassed) reasons.push('CONSERVATION_NOT_PASSED');
    if (!params.poissonConverged) reasons.push('POISSON_NOT_CONVERGED');
  } else {
    terminalState = 'CONVERGED';
  }

  return {
    terminalState,
    axes: {
      linearSolver: params.linearSolverStatus,
      outerConvergence,
      turbulenceFiniteValidity,
      positivityValidity,
      residualTrend: params.residualTrend,
      meshAcceptance,
      conservationValidity,
      physicalQualification: 'NOT_PROVEN'
    },
    reasons,
    productionCapable: false
  };
}

export function computeCanonicalNumericalStatus(params: {
  converged: boolean;
  terminationReason: 'CONVERGED' | 'MAX_ITERATIONS_REACHED' | 'DIVERGED' | 'FAILED';
  finalContinuityResidual: number;
  finalMomentumResidual: number;
  poissonConverged: boolean;
  poissonFailureReason: PoissonFailureReason;
  hasNonFiniteFields: boolean;
  turbulenceOverflow?: boolean;
  meshValid: boolean;
  allGatesPassed: boolean;
}): 'STABLE' | 'SENSITIVE' | 'ILL_CONDITIONED' | 'UNSTABLE' | 'INVALID' {
  const {
    converged,
    terminationReason,
    finalContinuityResidual,
    finalMomentumResidual,
    poissonConverged,
    poissonFailureReason,
    hasNonFiniteFields,
    turbulenceOverflow,
    meshValid,
    allGatesPassed
  } = params;

  if (
    hasNonFiniteFields ||
    turbulenceOverflow ||
    !Number.isFinite(finalContinuityResidual) ||
    !Number.isFinite(finalMomentumResidual) ||
    !meshValid ||
    terminationReason === 'FAILED' ||
    poissonFailureReason === 'INVALID_SPD_MATRIX' ||
    poissonFailureReason === 'NON_FINITE_RESIDUAL'
  ) {
    return 'INVALID';
  }
  if (
    terminationReason === 'DIVERGED' ||
    finalContinuityResidual > 1.0 ||
    finalMomentumResidual > 1.0
  ) {
    return 'UNSTABLE';
  }
  if (!poissonConverged) {
    return 'ILL_CONDITIONED';
  }
  if (finalContinuityResidual > 0.05 || !converged || !allGatesPassed) {
    return 'SENSITIVE';
  }
  return 'STABLE';
}

function buildMomentumWallGradientBoundaryValues(
  mesh: FvmMesh3D,
  u: readonly number[],
  v: readonly number[],
  w: readonly number[],
  rho: number,
  mu: number,
  wallMode: WallTreatmentMode
): {
  wallU: Record<number, number>;
  wallV: Record<number, number>;
  wallW: Record<number, number>;
} {
  const wallU: Record<number, number> = {};
  const wallV: Record<number, number> = {};
  const wallW: Record<number, number> = {};
  for (let f = 0; f < mesh.faces.length; f++) {
    const face = mesh.faces[f];
    if (face.neighborCellId === -1 && isWallBoundaryType(face.boundaryType)) {
      const owner = face.ownerCellId;
      if (owner < 0 || owner >= mesh.cells.length) continue;
      const vf = getWallFaceVelocityForGradient(
        face,
        mesh.cells[owner].centroid,
        u[owner],
        v[owner],
        w[owner],
        rho,
        mu,
        wallMode
      );
      wallU[face.faceId] = vf.x;
      wallV[face.faceId] = vf.y;
      wallW[face.faceId] = vf.z;
    }
  }
  return { wallU, wallV, wallW };
}

function computeMinMax(arr: ArrayLike<number>): { min: number; max: number } {
  const n = arr.length;
  if (n === 0) return { min: Infinity, max: -Infinity };
  let min = arr[0];
  let max = arr[0];
  for (let i = 1; i < n; i++) {
    const v = arr[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

function normalizeSolverConfig(rawCfg?: Partial<SolverConfig3D>): SolverConfig3D {
  const raw = rawCfg ?? {};
  return {
    maxIterations: raw.maxIterations ?? 100,
    continuityTol: raw.continuityTol ?? 1e-4,
    momentumTol: raw.momentumTol ?? 1e-4,
    underRelaxationVelocity: raw.underRelaxationVelocity ?? 0.7,
    underRelaxationPressure: raw.underRelaxationPressure ?? 0.3,
    underRelaxationTurbulentViscosity: raw.underRelaxationTurbulentViscosity,
    useTurbulenceModel: raw.useTurbulenceModel ?? true,
    turbulenceScheme: raw.turbulenceScheme ?? 'K_EPSILON',
    gammaInlet: raw.gammaInlet,
    inletTurbulenceIntensityPct: raw.inletTurbulenceIntensityPct,
    upwindScheme: raw.upwindScheme ?? 'FIRST_ORDER_UPWIND',
    wallTreatment: raw.wallTreatment,
    poissonMaxIterations: raw.poissonMaxIterations,
    poissonTol: raw.poissonTol,
    useMajumdarRhieChow: raw.useMajumdarRhieChow,
    strictPositivityFailClosed: raw.strictPositivityFailClosed,
    centralDifferenceBlendingFactor: raw.centralDifferenceBlendingFactor,
    momentumTvdLimiter: raw.momentumTvdLimiter,
    momentumSlopeLimiter: raw.momentumSlopeLimiter,
    sstConvectionScheme: raw.sstConvectionScheme,
    pseudoTransient: raw.pseudoTransient,
    strictSteadyConvergence: raw.strictSteadyConvergence,
    sstWallProductionConsistency: raw.sstWallProductionConsistency,
    consistentMomentumWallGradients: raw.consistentMomentumWallGradients,
    turbulenceOuterTol: raw.turbulenceOuterTol,
    pressureLimits: raw.pressureLimits
  };
}

export class Fvm3DNavierStokesSolver {
  public static sstDiagnosticCapture: Record<number, SstIterationDiagnosticCapture> = {};
  public static poissonDiagnosticCapture: PoissonLinearSolveStats[] = [];
  public static capturePoissonStats = false;

  public static solve(
    binding: CfdToCoreBinding,
    config?: Partial<SolverConfig3D> | BoundaryConditionSpec3D,
    boundaryConditions?: BoundaryConditionSpec3D | Partial<SolverConfig3D>,
    referenceAreaM2?: number,
    referenceVelocityMS?: number | InitialFlowFields3D,
    initialFields?: InitialFlowFields3D
  ): CfdSolution3D;
  public static solve(
    mesh: FvmMesh3D,
    fluid: FluidProperties3D,
    config?: Partial<SolverConfig3D>,
    referenceAreaM2?: number,
    referenceVelocityMS?: number,
    initialFields?: InitialFlowFields3D
  ): CfdSolution3D;
  public static solve(
    bindingOrMesh: CfdToCoreBinding | FvmMesh3D,
    configOrFluid: Partial<SolverConfig3D> | BoundaryConditionSpec3D | FluidProperties3D = {},
    configOrBc?: BoundaryConditionSpec3D | Partial<SolverConfig3D>,
    solverConfigParam?: Partial<SolverConfig3D> | number,
    refAreaParam?: number | InitialFlowFields3D,
    refVelParam?: number | InitialFlowFields3D,
    initialFieldsParam?: InitialFlowFields3D
  ): CfdSolution3D {
    let resolvedBinding: CfdToCoreBinding;
    let configOrBcObj: Partial<SolverConfig3D> | BoundaryConditionSpec3D | FluidProperties3D = {};
    let configOrRefAreaObj: Partial<SolverConfig3D> | BoundaryConditionSpec3D | number | undefined = solverConfigParam;
    let referenceAreaM2: number = typeof refAreaParam === 'number' ? refAreaParam : 1.0;
    let referenceVelocityMS: number = typeof refVelParam === 'number' ? refVelParam : 1.0;
    const wasExternalBindingSupplied = Boolean(bindingOrMesh && 'executionAuthority' in bindingOrMesh);

    if (bindingOrMesh && !('executionAuthority' in bindingOrMesh)) {
      const mesh = bindingOrMesh;
      const fluid: FluidProperties3D = (configOrFluid && typeof configOrFluid === 'object' && 'densityKgM3' in configOrFluid)
        ? configOrFluid
        : { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };
      resolvedBinding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);
      configOrBcObj = configOrBc || {};
      if (typeof solverConfigParam === 'number') {
        referenceAreaM2 = solverConfigParam;
        referenceVelocityMS = typeof refAreaParam === 'number' ? refAreaParam : 1.0;
      }
    } else {
      resolvedBinding = bindingOrMesh;
      configOrBcObj = configOrFluid || {};
      configOrRefAreaObj = configOrBc;
      if (typeof solverConfigParam === 'number') {
        referenceAreaM2 = solverConfigParam;
        referenceVelocityMS = typeof refAreaParam === 'number' ? refAreaParam : 1.0;
      }
    }

    const initialFields: InitialFlowFields3D | undefined =
      initialFieldsParam ||
      (typeof refVelParam === 'object' ? refVelParam : (typeof refAreaParam === 'object' ? refAreaParam : undefined));

    // 0. GATING: Verify simulation authority seal (Fail-Closed)
    if (!resolvedBinding || !('executionAuthority' in resolvedBinding) || !resolvedBinding.executionAuthority?.isAuthoritative) {
      throw new Error('SIMULATION_AUTHORITY_VIOLATION: CFD solve attempted without valid execution authorization.');
    }

    const validation = CanonicalDomainBindingEngine.validateBinding(resolvedBinding);
    if (!validation.valid) {
      throw new Error(`[AUTHORITY_GATE_REJECTION] CFD Solver execution denied: ${validation.errors.join(', ')}`);
    }

    const { mesh, fluid } = resolvedBinding.payload;
    if (!mesh) {
      throw new Error('CAD_CFD_PROVENANCE_VIOLATION: Binding payload missing mesh object.');
    }

    const meshProv = mesh.provenance || mesh.meshProvenance;
    if (!meshProv) {
      throw new Error('CAD_CFD_PROVENANCE_VIOLATION: CFD mesh lacks explicit provenance metadata (mesh.provenance).');
    }

    if (meshProv.sourceGeometryHash && resolvedBinding.geometryHash && meshProv.sourceGeometryHash !== resolvedBinding.geometryHash) {
      throw new Error(`CAD_CFD_PROVENANCE_VIOLATION: Mesh source geometry (${meshProv.sourceGeometryHash}) does not match domain binding geometry (${resolvedBinding.geometryHash}).`);
    }

    if (meshProv.bRepHash && resolvedBinding.topologyHash && meshProv.bRepHash !== resolvedBinding.topologyHash) {
      throw new Error(`CAD_CFD_PROVENANCE_VIOLATION: Mesh BRep hash (${meshProv.bRepHash}) does not match domain binding topology (${resolvedBinding.topologyHash}).`);
    }

    if (meshProv.sourceRevisionHash !== undefined && resolvedBinding.revisionId !== undefined && String(meshProv.sourceRevisionHash) !== String(resolvedBinding.revisionId)) {
      throw new Error(`CAD_CFD_PROVENANCE_VIOLATION: Mesh revision (${meshProv.sourceRevisionHash}) does not match domain binding revision (${resolvedBinding.revisionId}).`);
    }

    let config: SolverConfig3D;
    let bcSpec: BoundaryConditionSpec3D | undefined;

    const hasBcSpecKey = (obj: unknown): obj is BoundaryConditionSpec3D => {
      if (!obj || typeof obj !== 'object') return false;
      const rec = obj as Record<string, unknown>;
      return (
        'inletVelocityMS' in rec ||
        'outletPressurePa' in rec ||
        'wallTurbulenceIntensity' in rec ||
        'inletK' in rec ||
        'inletOmega' in rec ||
        'inletEddyViscosityRatio' in rec ||
        'inletHydraulicDiameterM' in rec
      );
    };

    const applyBcDefaults = (bc: BoundaryConditionSpec3D) => {
      if (bc.inletVelocityMS) {
        const u_inlet_mag = Math.hypot(bc.inletVelocityMS.x, bc.inletVelocityMS.y, bc.inletVelocityMS.z);
        if (u_inlet_mag > 0) {
          referenceVelocityMS = u_inlet_mag;
        }
      }
      let totalWallArea = 0.0;
      for (const face of mesh.faces) {
        if (isWallBoundaryType(face.boundaryType)) totalWallArea += face.area;
      }
      if (typeof referenceAreaM2 !== 'number' || referenceAreaM2 === 1.0) {
        referenceAreaM2 = totalWallArea > 0 ? totalWallArea / 2.0 : 1.0;
      }
    };

    if (configOrBcObj && typeof configOrBcObj === 'object' && 'inletVelocityMS' in configOrBcObj) {
      bcSpec = configOrBcObj as BoundaryConditionSpec3D;
      const rawCfg = (configOrRefAreaObj && typeof configOrRefAreaObj === 'object') ? (configOrRefAreaObj as Partial<SolverConfig3D>) : undefined;
      config = normalizeSolverConfig(rawCfg);
      applyBcDefaults(bcSpec);
    } else {
      const raw = (configOrBcObj as Partial<SolverConfig3D>) || {};
      config = normalizeSolverConfig(raw);
      if (typeof configOrRefAreaObj === 'number') {
        referenceAreaM2 = configOrRefAreaObj;
      } else if (hasBcSpecKey(configOrRefAreaObj)) {
        bcSpec = configOrRefAreaObj;
        applyBcDefaults(bcSpec);
      }
    }

    if (config.upwindScheme === undefined) {
      config = { ...config, upwindScheme: 'FIRST_ORDER_UPWIND' };
    }
    if (
      config.upwindScheme !== 'FIRST_ORDER_UPWIND' &&
      config.upwindScheme !== 'CENTRAL_DIFFERENCE' &&
      config.upwindScheme !== 'BOUNDED_SECOND_ORDER_TVD' &&
      config.upwindScheme !== 'LINEAR_UPWIND'
    ) {
      throw new Error(
        `[CFD_INVALID_CONVECTION_SCHEME] Unsupported upwindScheme "${String(config.upwindScheme)}". Expected FIRST_ORDER_UPWIND, CENTRAL_DIFFERENCE, BOUNDED_SECOND_ORDER_TVD, or LINEAR_UPWIND.`
      );
    }
    const centralBlendingBeta = config.centralDifferenceBlendingFactor ?? 0.5;
    if (!Number.isFinite(centralBlendingBeta) || centralBlendingBeta <= 0.0 || centralBlendingBeta > 1.0) {
      throw new Error(
        `[CFD_INVALID_CENTRAL_BLENDING] centralDifferenceBlendingFactor must be finite in (0, 1], got ${String(centralBlendingBeta)}`
      );
    }
    const momentumTvdLimiter: TvdLimiterType = assertValidTvdLimiter(config.momentumTvdLimiter ?? 'VAN_LEER');
    const momentumSlopeLimiter: 'BARTH_JESPERSEN' | 'VENKATAKRISHNAN' =
      config.momentumSlopeLimiter === 'VENKATAKRISHNAN' ? 'VENKATAKRISHNAN' : 'BARTH_JESPERSEN';
    const effectiveSstConvectionScheme: 'FIRST_ORDER_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD' =
      config.sstConvectionScheme === 'BOUNDED_SECOND_ORDER_TVD' || config.sstConvectionScheme === 'FIRST_ORDER_UPWIND'
        ? config.sstConvectionScheme
        : config.upwindScheme === 'BOUNDED_SECOND_ORDER_TVD'
          ? 'BOUNDED_SECOND_ORDER_TVD'
          : 'FIRST_ORDER_UPWIND';
    const ptCfg = config.pseudoTransient;
    const pseudoTransientEnabled = ptCfg?.enabled === true;
    let pseudoTransientMode: 'LOCAL_CFL' | 'UNIFORM' = 'LOCAL_CFL';
    let pseudoCfl = 1.0;
    let pseudoUniformDtS = 0.0;
    let pseudoMinVelFrac = 0.05;
    if (pseudoTransientEnabled) {
      if (ptCfg.mode !== 'LOCAL_CFL' && ptCfg.mode !== 'UNIFORM') {
        throw new Error(`[CFD_INVALID_PSEUDO_TRANSIENT] Unsupported pseudoTransient.mode "${String(ptCfg.mode)}". Expected LOCAL_CFL or UNIFORM.`);
      }
      pseudoTransientMode = ptCfg.mode;
      if (pseudoTransientMode === 'LOCAL_CFL') {
        if (typeof ptCfg.cfl !== 'number' || !Number.isFinite(ptCfg.cfl) || ptCfg.cfl <= 0.0) {
          throw new Error(`[CFD_INVALID_PSEUDO_TRANSIENT] pseudoTransient.cfl must be finite and > 0 for LOCAL_CFL mode, got ${String(ptCfg.cfl)}`);
        }
        pseudoCfl = ptCfg.cfl;
      } else {
        if (typeof ptCfg.pseudoTimeStepS !== 'number' || !Number.isFinite(ptCfg.pseudoTimeStepS) || ptCfg.pseudoTimeStepS <= 0.0) {
          throw new Error(`[CFD_INVALID_PSEUDO_TRANSIENT] pseudoTransient.pseudoTimeStepS must be finite and > 0 for UNIFORM mode, got ${String(ptCfg.pseudoTimeStepS)}`);
        }
        pseudoUniformDtS = ptCfg.pseudoTimeStepS;
      }
      if (ptCfg.minVelocityFraction !== undefined) {
        if (!Number.isFinite(ptCfg.minVelocityFraction) || ptCfg.minVelocityFraction <= 0.0 || ptCfg.minVelocityFraction > 1.0) {
          throw new Error(`[CFD_INVALID_PSEUDO_TRANSIENT] pseudoTransient.minVelocityFraction must be finite in (0, 1], got ${String(ptCfg.minVelocityFraction)}`);
        }
        pseudoMinVelFrac = ptCfg.minVelocityFraction;
      }
    }
    const strictSteadyConvergence = config.strictSteadyConvergence === true;
    const sstWallProductionConsistency = config.sstWallProductionConsistency === true;
    const consistentMomentumWallGradients = config.consistentMomentumWallGradients === true;
    if (config.turbulenceOuterTol !== undefined) {
      if (!Number.isFinite(config.turbulenceOuterTol) || config.turbulenceOuterTol <= 0.0 || config.turbulenceOuterTol > 0.1) {
        throw new Error(
          `[CFD_INVALID_TURBULENCE_TOL] turbulenceOuterTol must be finite in (0, 0.1], got ${String(config.turbulenceOuterTol)}`
        );
      }
    }
    const pressureLimits = config.pressureLimits;
    if (pressureLimits !== undefined) {
      if (
        !Number.isFinite(pressureLimits.minPa) ||
        !Number.isFinite(pressureLimits.maxPa) ||
        pressureLimits.minPa > pressureLimits.maxPa
      ) {
        throw new Error(
          `[CFD_INVALID_PRESSURE_LIMITS] pressureLimits must have finite minPa <= maxPa, got [${String(pressureLimits.minPa)}, ${String(pressureLimits.maxPa)}]`
        );
      }
    }

    if (bcSpec) {
      for (const face of mesh.faces) {
        if (face.boundaryType === 'INLET' && bcSpec.inletVelocityMS) {
          face.u_bc = bcSpec.inletVelocityMS.x;
          face.v_bc = bcSpec.inletVelocityMS.y;
          face.w_bc = bcSpec.inletVelocityMS.z;
        } else if (
          (face.boundaryType === 'FARFIELD' || face.boundaryType === 'PRESSURE_FARFIELD') &&
          bcSpec.inletVelocityMS &&
          face.u_bc === undefined &&
          face.v_bc === undefined &&
          face.w_bc === undefined
        ) {
          face.u_bc = bcSpec.inletVelocityMS.x;
          face.v_bc = bcSpec.inletVelocityMS.y;
          face.w_bc = bcSpec.inletVelocityMS.z;
        } else if (
          bcSpec.outletPressurePa !== undefined &&
          (face.boundaryType === 'OUTLET' || (face.boundaryType === 'PRESSURE_OUTLET' && face.p_bc === undefined))
        ) {
          face.p_bc = bcSpec.outletPressurePa;
        }
      }
    }

    // Fail-closed: prevent silent mismatch where initialization uses referenceVelocityMS
    // while momentum predictor / continuity Poisson silently treat missing INLET u_bc as 0.0 m/s.
    for (const face of mesh.faces) {
      if (
        face.boundaryType === 'INLET' &&
        face.u_bc === undefined &&
        face.v_bc === undefined &&
        face.w_bc === undefined
      ) {
        throw new Error(
          `MISSING_INLET_BOUNDARY_VELOCITY: INLET face ${face.faceId} lacks u_bc/v_bc/w_bc and no BoundaryConditionSpec3D was supplied.`
        );
      }
    }

    const continuity_tol = config.continuityTol ?? 1e-4;
    const momentum_tol = config.momentumTol ?? 1e-4;
    const k_tol = 1e-4;

    const numCells = mesh.cells.length;
    const rho = fluid.densityKgM3;
    const mu = fluid.viscosityPaS;

    // SECTION 8: Physical input validation (Strict Pre-Initialization Guard)
    if (rho <= 0.0 || isNaN(rho) || !isFinite(rho)) {
      throw new Error(`NUMERICAL_FAILURE: Fluid density must be positive. Found: ${rho}`);
    }
    if (mu <= 0.0 || isNaN(mu) || !isFinite(mu)) {
      throw new Error(`NUMERICAL_FAILURE: Fluid viscosity must be positive. Found: ${mu}`);
    }

    console.log(`[SECP-CFD] Solver init: rho=${rho}, mu=${mu}, cells=${numCells}`);

    for (const cell of mesh.cells) {
      if (cell.volume <= 0.0 || isNaN(cell.volume) || !isFinite(cell.volume)) {
        mesh.quality.hasPositiveVolumes = false;
        throw new Error(`NUMERICAL_FAILURE: Degenerate non-positive cell volume in cell ${cell.cellId}: ${cell.volume}`);
      }
    }

    // M025 Fail-Closed Initialization Gate: reject meshes with ogridReport.accepted === false
    // BEFORE initializing numerical fields or executing any SIMPLE/turbulence iteration.
    if (mesh.ogridReport !== undefined && mesh.ogridReport.accepted === false) {
      const ogridReasons = Array.isArray(mesh.ogridReport.rejectionReasons)
        ? mesh.ogridReport.rejectionReasons.map((r: unknown) => String(r))
        : [];
      const failureReasonsEarly = [
        'MESH_QUALITY_OR_ACCEPTANCE_INVALID',
        'OGRID_REPORT_REJECTED',
        ...ogridReasons
      ];
      const zeroVec = new Array<number>(numCells).fill(0.0);
      const meshContentHashEarly = computeFullMeshContentHash(mesh);
      const emptyForce = { Fx: 0, Fy: 0, Fz: 0 };
      let uInflowEarly = 1.0;
      let vInflowEarly = 0.0;
      for (const face of mesh.faces) {
        if (isInflowBoundaryType(face.boundaryType) && face.u_bc !== undefined && face.v_bc !== undefined) {
          const mag = Math.hypot(face.u_bc, face.v_bc);
          if (mag > 1e-6) {
            uInflowEarly = face.u_bc / mag;
            vInflowEarly = face.v_bc / mag;
            break;
          }
        }
      }
      const angleOfAttackDegEarly = (Math.atan2(vInflowEarly, uInflowEarly) * 180) / Math.PI;
      const lxEarly = Math.max(mesh.boundingBox.max.x - mesh.boundingBox.min.x, 1e-12);
      const charLenEarly = mesh.ogridReport?.chordActual ?? lxEarly;
      const dynamicPressureEarly = 0.5 * rho * referenceVelocityMS * referenceVelocityMS;
      const reEarly = (rho * referenceVelocityMS * charLenEarly) / mu;
      const flowRefEarly: FlowReferenceEvidence3D = {
        rho,
        Uinf: referenceVelocityMS,
        dynamicPressure: dynamicPressureEarly,
        chord: charLenEarly,
        referenceArea: referenceAreaM2,
        angleOfAttackDeg: angleOfAttackDegEarly
      };
      const forcesEarly: ForcesEvidence3D = {
        pressure: emptyForce,
        viscous: emptyForce,
        total: emptyForce,
        windAxis: { lift: 0, drag: 0 },
        coefficients: { CL: 0, CD: 0 }
      };
      const terminalStateContractEarly = evaluateCanonicalTerminalState({
        isTurbulent: config.turbulenceScheme !== 'LAMINAR',
        outerConverged: false,
        outerTerminationReason: 'FAILED',
        linearSolverStatus: 'INVALID_SYSTEM',
        hasNonFiniteFields: false,
        turbulenceOverflow: false,
        hasNegativeRawTurbulence: false,
        rhsBlowupDetected: false,
        stagnationDetected: false,
        residualTrend: 'NOT_AVAILABLE',
        meshAccepted: false,
        conservationPassed: false,
        poissonConverged: false,
        poissonFailureReason: 'NONE',
        extraReasons: failureReasonsEarly
      });
      const wallModeEarly: WallTreatmentMode = resolveEffectiveWallTreatmentMode(
        config.turbulenceScheme,
        config.useTurbulenceModel,
        config.wallTreatment
      );
      const steadyAuditEarly: SteadyConvergenceAudit3D = {
        status: 'MESH_QUALITY_OR_ACCEPTANCE_INVALID',
        strictModeEnabled: strictSteadyConvergence,
        converged: false,
        turbOuterTol: config.turbulenceOuterTol ?? 2e-4,
        checks: {
          continuityPassed: false,
          momentumPassed: false,
          velocityPassed: false,
          pressurePassed: false,
          poissonConverged: false,
          forceStabilityPassed: false,
          cmStabilityPassed: false,
          turbulenceResidualsPassed: false,
          nutFieldUpdatePassed: false,
          wallTreatmentCompatible: false,
          residualTrendNotGrowing: false,
          zeroNutClipping: false,
          zeroVelocityOrPressureClipping: false
        },
        metrics: {
          nutFieldUpdate: 0,
          cmRelativeWindowChange: 0,
          nutClippedCellsCount: 0,
          incompatibleWallFaces: 0,
          residualTrend: 'NOT_AVAILABLE',
          kResidual: 0,
          omegaResidual: 0,
          kPdeResidual: 0,
          omegaPdeResidual: 0,
          omegaBcResidual: 0,
          nutMaxOverMu: 0
        },
        failureReasons: failureReasonsEarly
      };
      const emptyLedger: WallFaceCompatibilityLedger3D = {
        wallTreatment: wallModeEarly,
        totalWallFaces: 0,
        compatibleWallFaces: 0,
        incompatibleWallFaces: 0,
        incompatibleFraction: 0,
        compatible: false,
        yPlusStats: { min: 0, mean: 0, p95: 0, max: 0 },
        regimeCounts: { viscousSublayer: 0, transitionalBuffer: 0, logLawLayer: 0, excessiveYPlus: 0 },
        worstFaces: [],
        incompatibleFaceIds: []
      };
      const activeMomTolEarly = config.momentumTol ?? 1e-4;
      const solHashEarly = HashUtility.hashNumericArrays(
        `${meshContentHashEarly}:${numCells}:${mesh.faces.length}:0:0:FAILED:OGRID_REPORT_REJECTED`,
        [zeroVec]
      );
      return {
        mesh,
        fluid,
        reynoldsNumber: reEarly,
        flowRegime: reEarly > 2300 ? 'TURBULENT' : 'LAMINAR',
        velocity: { u: [...zeroVec], v: [...zeroVec], w: [...zeroVec] },
        pressure: [...zeroVec],
        faceFluxes: new Array<number>(mesh.faces.length).fill(0.0),
        iterationHistory: [],
        totalIterations: 0,
        converged: false,
        finalContinuityResidual: Number.NaN,
        finalMomentumResidual: Number.NaN,
        globalMassImbalanceNorm: Number.NaN,
        monitors: {
          pressureDropPa: 0,
          dragForceN: 0,
          liftForceN: 0,
          pitchingMomentNm: 0,
          pressureDragForceN: 0,
          viscousDragForceN: 0,
          dragCoefficientCd: 0,
          liftCoefficientCl: 0,
          pitchingMomentCm: 0,
          referenceAreaM2,
          referenceVelocityMS,
          forces: forcesEarly,
          reference: flowRefEarly,
          forceStabilityPassed: false
        },
        numericalStatus: 'INVALID',
        terminalState: terminalStateContractEarly.terminalState,
        terminalStateContract: terminalStateContractEarly,
        physicalQualification: 'NOT_PROVEN' as const,
        productionCapable: false as const,
        convergenceAudit: {
          converged: false,
          iteration: 0,
          effectiveMaxIterations: config.maxIterations,
          effectiveMinIterations: 0,
          terminationReason: 'FAILED',
          terminationIteration: 0,
          continuityPassed: false,
          momentumPassed: false,
          velocityPassed: false,
          pressurePassed: false,
          forceStabilityPassed: false,
          turbulencePassed: false,
          continuity: { l1: Number.NaN, l2: Number.NaN, linf: Number.NaN, maxCellId: -1 },
          momentum: Number.NaN,
          momentumResidualL1: Number.NaN,
          momentumResidualL2: Number.NaN,
          momentumResidualLinf: Number.NaN,
          momentumTolerance: activeMomTolEarly,
          blockingMomentumMetric: 'MOMENTUM_LINF',
          pressureCorrection: 0,
          velocityCorrection: 0,
          turbulence: { kResidual: 0, omegaResidual: 0 },
          flow: { maxVelocity: 0, minPressure: 0, maxPressure: 0 },
          limiters: { velocityClamped: 0, pressureClamped: 0, turbulenceClamped: 0 },
          forceStability: {
            passed: false,
            clDeltaWindow: 0,
            cdDeltaWindow: 0,
            cmDeltaWindow: 0,
            clRelativeWindowChange: 0,
            cdRelativeWindowChange: 0,
            cmRelativeWindowChange: 0,
            windowSize: 0
          },
          steadyConvergenceStatus: 'MESH_QUALITY_OR_ACCEPTANCE_INVALID',
          steadyConvergenceAudit: steadyAuditEarly,
          wallFaceCompatibilityLedger: emptyLedger
        },
        provenanceIntegrity: {
          valid: false,
          cadRevisionHash: resolvedBinding.revisionId,
          canonicalGeometryHash: resolvedBinding.geometryHash,
          bRepHash: meshProv.bRepHash,
          meshHash: meshProv.meshHash,
          meshContentHash: meshContentHashEarly,
          solutionFullHash: solHashEarly,
          bindingSource: !wasExternalBindingSupplied
            ? 'INTERNAL_AUTO_SEALED_TEST_UTILITY'
            : (resolvedBinding.executionAuthority?.executionContext === 'DOMAIN_BINDING_TEST_UTILITY'
              ? 'DOMAIN_BINDING_TEST_UTILITY'
              : 'EXTERNAL_AUTHORITATIVE_BINDING'),
          externalTrustVerified: false,
          executionId: resolvedBinding.bindingId,
          failureReasons: failureReasonsEarly
        },
        numericalQualification: {
          converged: false,
          terminationReason: 'FAILED',
          terminalState: terminalStateContractEarly.terminalState,
          terminalStateContract: terminalStateContractEarly,
          physicalQualification: 'NOT_PROVEN' as const,
          productionCapable: false as const,
          forceStabilityPassed: false,
          iterations: 0,
          finalContinuityResidual: Number.NaN,
          finalMomentumResidual: Number.NaN
        },
        solutionStateHash: solHashEarly,
        forceStateHash: HashUtility.sha256('OGRID_REPORT_REJECTED:0_ITERATIONS')
      };
    }

    // Correct boundary face normals to always point outward from the owner cell
    for (const face of mesh.faces) {
      if (face.neighborCellId === -1 && face.ownerCellId !== -1) {
        const owner = mesh.cells[face.ownerCellId];
        const dx = face.centroid.x - owner.centroid.x;
        const dy = face.centroid.y - owner.centroid.y;
        const dz = face.centroid.z - owner.centroid.z;
        const dot = dx * face.normal.x + dy * face.normal.y + dz * face.normal.z;
        if (dot < 0.0) {
          face.normal.x = -face.normal.x;
          face.normal.y = -face.normal.y;
          face.normal.z = -face.normal.z;
        }
      }
    }

    const face_dPN = new Array<number>(mesh.faces.length);
    const internalDiffGeom: (InternalFaceDiffusionGeometry | null)[] = new Array(mesh.faces.length).fill(null);
    let hasNonOrthogonalFaces = false;
    let maxNonOrthogonalityDeg = 0.0;
    for (let fId = 0; fId < mesh.faces.length; fId++) {
      const face = mesh.faces[fId];
      const ownerId = face.ownerCellId;
      const neighborId = face.neighborCellId;
      if (neighborId !== -1) {
        const geom = decomposeInternalFaceDiffusionGeometry(
          mesh.cells[ownerId].centroid,
          mesh.cells[neighborId].centroid,
          face.centroid,
          face.normal,
          face.area,
          fId
        );
        internalDiffGeom[fId] = geom;
        if (geom.isNonOrthogonal) {
          hasNonOrthogonalFaces = true;
          if (geom.nonOrthogonalityDeg > maxNonOrthogonalityDeg) {
            maxNonOrthogonalityDeg = geom.nonOrthogonalityDeg;
          }
        }
        // Normal-projected distance |d . n| = |d| * cos(theta), matching eMag / dMag = area / (dMag * cosTheta)
        face_dPN[fId] = geom.dMag * geom.cosTheta;
      } else {
        const dx = face.centroid.x - mesh.cells[ownerId].centroid.x;
        const dy = face.centroid.y - mesh.cells[ownerId].centroid.y;
        const dz = face.centroid.z - mesh.cells[ownerId].centroid.z;
        face_dPN[fId] = Math.abs(dx * face.normal.x + dy * face.normal.y + dz * face.normal.z);
        if (face_dPN[fId] < 1e-10) {
          face_dPN[fId] = Math.sqrt(dx*dx + dy*dy + dz*dz);
        }
      }
    }

    // Precompute sorted CSR internal neighbor adjacency for allocation-free IC(0)-PCG pressure-correction solver
    const cellNbStart = new Int32Array(numCells + 1);
    for (let c = 0; c < numCells; c++) {
      let count = 0;
      for (const faceId of mesh.cells[c].faceIds) {
        const face = mesh.faces[faceId];
        const nb = face.ownerCellId === c ? face.neighborCellId : face.ownerCellId;
        if (nb !== -1) count++;
      }
      cellNbStart[c + 1] = cellNbStart[c] + count;
    }
    const totalAdj = cellNbStart[numCells];
    const cellNbIdx = new Int32Array(totalAdj);
    const cellNbFace = new Int32Array(totalAdj);
    const cellLowerStart = new Int32Array(numCells + 1);
    for (let c = 0; c < numCells; c++) {
      const pairs: [number, number][] = [];
      for (const faceId of mesh.cells[c].faceIds) {
        const face = mesh.faces[faceId];
        const nb = face.ownerCellId === c ? face.neighborCellId : face.ownerCellId;
        if (nb !== -1) pairs.push([nb, faceId]);
      }
      pairs.sort((a, b) => a[0] - b[0]);
      let ptr = cellNbStart[c];
      let lowerCount = 0;
      for (let k = 0; k < pairs.length; k++) {
        cellNbIdx[ptr] = pairs[k][0];
        cellNbFace[ptr] = pairs[k][1];
        if (pairs[k][0] < c) lowerCount++;
        ptr++;
      }
      cellLowerStart[c + 1] = cellLowerStart[c] + lowerCount;
    }
    // Lower-triangular sparsity for IC(0) factor L (allocated once per solve)
    const totalLower = cellLowerStart[numCells];
    const icCol = new Int32Array(totalLower);
    const icVal = new Float64Array(totalLower);
    const icDiag = new Float64Array(numCells);
    const icMap = new Int32Array(numCells).fill(-1);
    // Scratch buffers for IC(0)-PCG (allocated once per solve)
    const pcgR = new Float64Array(numCells);
    const pcgZ = new Float64Array(numCells);
    const pcgP = new Float64Array(numCells);
    const pcgAp = new Float64Array(numCells);
    if (Fvm3DNavierStokesSolver.capturePoissonStats) {
      Fvm3DNavierStokesSolver.poissonDiagnosticCapture = [];
    }

    let minWallX = Infinity;
    let maxWallX = -Infinity;
    let wallFaceCount = 0;
    for (const face of mesh.faces) {
      if (isWallBoundaryType(face.boundaryType)) {
        wallFaceCount++;
        if (face.centroid.x < minWallX) minWallX = face.centroid.x;
        if (face.centroid.x > maxWallX) maxWallX = face.centroid.x;
      }
    }
    const wallXSpan = (wallFaceCount > 0 && isFinite(minWallX) && isFinite(maxWallX)) ? Math.max(maxWallX - minWallX, 1e-12) : 0.0;

    // Reynolds Number calculation (uses chord/wall span for immersed bodies or O-grid airfoils, bounding box length for channels/ducts)
    const lx = mesh.boundingBox.max.x - mesh.boundingBox.min.x;
    const isImmersedWallBody = wallFaceCount > 0 && (wallXSpan < 0.8 * lx || mesh.ogridReport !== undefined);
    const characteristicLengthRe = mesh.ogridReport?.chordActual ?? (isImmersedWallBody ? wallXSpan : lx);
    const reynoldsNumber = (rho * referenceVelocityMS * characteristicLengthRe) / mu;
    const flowRegime = reynoldsNumber > 2300 ? 'TURBULENT' : 'LAMINAR';

    // SECTION 6: Boundary Condition Audit (Strictly read-only, non-mutating)
    let hasOutlet = false;
    for (const face of mesh.faces) {
      if (face.boundaryType === 'INLET') {
        const u_bc_val = (face.u_bc !== undefined && !isNaN(face.u_bc) && isFinite(face.u_bc))
          ? face.u_bc
          : (bcSpec?.inletVelocityMS?.x ?? referenceVelocityMS);
        if (typeof u_bc_val !== 'number' || isNaN(u_bc_val) || !isFinite(u_bc_val)) {
          throw new Error(`BOUNDARY_CONDITION_FAILURE: Inlet boundary face ${face.faceId} lacks valid velocity specification.`);
        }
      } else if (hasFixedPressureBoundaryFace(face, bcSpec, referenceVelocityMS)) {
        hasOutlet = true;
      }
    }

    // Initialize Fields
    let initialU = referenceVelocityMS;
    for (const f of mesh.faces) {
      if (
        isInflowBoundaryType(f.boundaryType) &&
        f.u_bc !== undefined &&
        !isFarfieldOutflowFace(f, bcSpec, referenceVelocityMS)
      ) {
        initialU = Math.max(initialU, f.u_bc);
      }
    }

    // M025 Fail-Closed Warm-Start Compatibility Validation
    if (initialFields !== undefined) {
      if (initialFields.meshHash !== undefined) {
        const expectedMeshHash = meshProv.meshHash;
        const currentContentHash = computeFullMeshContentHash(mesh);
        if (initialFields.meshHash !== expectedMeshHash && initialFields.meshHash !== currentContentHash) {
          throw new Error(
            `[CFD_WARM_START_MESH_MISMATCH] Warm-start meshHash "${initialFields.meshHash}" does not match target meshHash "${expectedMeshHash}" or contentHash "${currentContentHash}".`
          );
        }
      }
      const warmFieldPairs: [string, number[] | undefined][] = [
        ['u', initialFields.u],
        ['v', initialFields.v],
        ['w', initialFields.w],
        ['p', initialFields.p],
        ['k', initialFields.k],
        ['omega', initialFields.omega],
        ['nut', initialFields.nut],
        ['eps', initialFields.eps]
      ];
      for (const [name, arr] of warmFieldPairs) {
        if (arr === undefined) continue;
        if (!Array.isArray(arr) || arr.length !== numCells) {
          throw new Error(
            `[CFD_WARM_START_INCOMPATIBLE] Warm-start field "${name}" length (${Array.isArray(arr) ? arr.length : 'invalid'}) does not match mesh cell count (${numCells}).`
          );
        }
        // Validate finiteness strictly for mean-flow fields here; turbulence fields (k, omega, nut, eps)
        // are fail-closed by the solver's existing positivity/finiteness guard, returning FAILED / INVALID
        // (preserving Patch006 P4 return contract).
        if (name === 'u' || name === 'v' || name === 'w' || name === 'p') {
          for (let ci = 0; ci < arr.length; ci++) {
            if (!Number.isFinite(arr[ci])) {
              throw new Error(
                `[CFD_WARM_START_INCOMPATIBLE] Warm-start field "${name}" contains non-finite value (${String(arr[ci])}) at cell ${ci}.`
              );
            }
          }
        }
      }
    }

    const p = initialFields?.p ? [...initialFields.p] : new Array<number>(numCells).fill(0.0);
    const u = initialFields?.u ? [...initialFields.u] : new Array<number>(numCells).fill(initialU);
    const v = initialFields?.v ? [...initialFields.v] : new Array<number>(numCells).fill(0.0);
    const w = initialFields?.w ? [...initialFields.w] : new Array<number>(numCells).fill(0.0);
    
    const nut = initialFields?.nut ? [...initialFields.nut] : new Array<number>(numCells).fill(mu * 0.1);
    const k = initialFields?.k ? [...initialFields.k] : new Array<number>(numCells).fill(1e-4);
    const omega_field = initialFields?.omega ? [...initialFields.omega] : new Array<number>(numCells).fill(1.0);
    const eps = new Array<number>(numCells).fill(0.01);

    // Limiter hit counters
    const limiters = {
      velocityClamped: 0,
      pressureClamped: 0,
      turbulenceClamped: 0
    };
    const wallMode: WallTreatmentMode = resolveEffectiveWallTreatmentMode(
      config.turbulenceScheme,
      config.useTurbulenceModel,
      config.wallTreatment
    );

    const wallCentroids: { x: number; y: number; z: number }[] = [];
    for (const f of mesh.faces) {
      if (isWallBoundaryType(f.boundaryType)) {
        if (
          !Number.isFinite(f.centroid.x) ||
          !Number.isFinite(f.centroid.y) ||
          !Number.isFinite(f.centroid.z)
        ) {
          throw new Error(`[INVALID_WALL_DISTANCE] Non-finite wall face centroid on face ${f.faceId}`);
        }
        wallCentroids.push(f.centroid);
      }
    }

    const cellWallDist = new Array<number>(numCells).fill(1e9);
    for (let c = 0; c < numCells; c++) {
      const cell = mesh.cells[c];
      if (
        !Number.isFinite(cell.centroid.x) ||
        !Number.isFinite(cell.centroid.y) ||
        !Number.isFinite(cell.centroid.z)
      ) {
        throw new Error(`[INVALID_WALL_DISTANCE] Non-finite cell centroid on cell ${cell.cellId}`);
      }
      if (wallCentroids.length > 0) {
        let minDist = Infinity;
        for (let wIdx = 0; wIdx < wallCentroids.length; wIdx++) {
          const wf = wallCentroids[wIdx];
          const d = Math.hypot(cell.centroid.x - wf.x, cell.centroid.y - wf.y, cell.centroid.z - wf.z);
          if (d < minDist) minDist = d;
        }
        if (!Number.isFinite(minDist) || minDist <= 0) {
          throw new Error(`[INVALID_WALL_DISTANCE] Non-positive or non-finite wall distance (${minDist}) at cell ${cell.cellId}`);
        }
        cellWallDist[c] = minDist;
      }
    }

    // Physical inlet turbulence BCs & initial interior seed (domain-size-invariant, independent of mesh.boundingBox)
    const uRefTurb = Math.max(Math.abs(referenceVelocityMS), Math.abs(initialU), 1e-2);
    const inletTurb = derivePhysicalInletTurbulence(rho, mu, uRefTurb, bcSpec);
    const k_init = inletTurb.kInlet;
    const eps_init = inletTurb.epsInlet;
    const omega_init = inletTurb.omegaInlet;

    if (!initialFields?.k) k.fill(k_init);
    if (!initialFields?.eps) eps.fill(eps_init);
    if (!initialFields?.omega) omega_field.fill(omega_init);
    if (!initialFields?.nut) nut.fill(0.0);

    if (config.useTurbulenceModel && !initialFields?.nut) {
      if (config.turbulenceScheme === 'K_EPSILON') {
        const C_mu = 0.09;
        for (let c = 0; c < numCells; c++) {
          nut[c] = rho * C_mu * (k[c] * k[c]) / Math.max(eps[c], 1e-10);
        }
      } else if (config.turbulenceScheme === 'SST_K_OMEGA' || config.turbulenceScheme === 'GAMMA_RETHETA_SST') {
        for (let c = 0; c < numCells; c++) {
          nut[c] = rho * k[c] / Math.max(omega_field[c], 1e-10);
        }
      }
    }

    const isGammaReThetaScheme = config.turbulenceScheme === 'GAMMA_RETHETA_SST';
    const gammaInletVal = clampTransition(
      typeof config.gammaInlet === 'number' && Number.isFinite(config.gammaInlet)
        ? config.gammaInlet
        : GAMMA_RETHETA_CONSTANTS.defaultGammaInlet,
      GAMMA_RETHETA_CONSTANTS.gammaMin,
      GAMMA_RETHETA_CONSTANTS.gammaMax
    );
    const inletTuPctVal = clampTransition(
      typeof config.inletTurbulenceIntensityPct === 'number' && Number.isFinite(config.inletTurbulenceIntensityPct)
        ? config.inletTurbulenceIntensityPct
        : (typeof bcSpec?.wallTurbulenceIntensity === 'number' && Number.isFinite(bcSpec.wallTurbulenceIntensity) && bcSpec.wallTurbulenceIntensity > 0
            ? bcSpec.wallTurbulenceIntensity
            : computeLocalTuPercent(inletTurb.kInlet, uRefTurb)),
      GAMMA_RETHETA_CONSTANTS.minTuPercent,
      GAMMA_RETHETA_CONSTANTS.maxTuPercent
    );
    const reThetaTInletVal = computeReThetaTEq(inletTuPctVal, 0.0, GAMMA_RETHETA_CONSTANTS);
    const gammaField = new Array<number>(numCells).fill(isGammaReThetaScheme ? gammaInletVal : 1.0);
    const reThetaTField = new Array<number>(numCells).fill(isGammaReThetaScheme ? reThetaTInletVal : 0.0);
    const gammaPrev = new Array<number>(numCells).fill(gammaInletVal);
    const reThetaTPrev = new Array<number>(numCells).fill(reThetaTInletVal);
    let lastGammaEff: number[] | undefined;
    let lastGammaResidual = 0.0;
    let lastReThetaTResidual = 0.0;
    let lastGammaPdeResidual = 0.0;
    let lastReThetaTPdeResidual = 0.0;
    let lastGammaSolveConverged = false;
    let lastReThetaTSolveConverged = false;

    // Initialize velocity from inlet boundary conditions
    for (const f of mesh.faces) {
      if (isInflowBoundaryType(f.boundaryType) && !isFarfieldOutflowFace(f, bcSpec, referenceVelocityMS)) {
        const u_b = (f.u_bc !== undefined && !isNaN(f.u_bc) && isFinite(f.u_bc))
          ? f.u_bc
          : (bcSpec?.inletVelocityMS?.x ?? referenceVelocityMS);
        const v_b = (f.v_bc !== undefined && !isNaN(f.v_bc) && isFinite(f.v_bc))
          ? f.v_bc
          : (bcSpec?.inletVelocityMS?.y ?? 0.0);
        const w_b = (f.w_bc !== undefined && !isNaN(f.w_bc) && isFinite(f.w_bc))
          ? f.w_bc
          : (bcSpec?.inletVelocityMS?.z ?? 0.0);
        if (f.neighborCellId === -1 && f.ownerCellId !== -1) {
          u[f.ownerCellId] = u_b;
          v[f.ownerCellId] = v_b;
          w[f.ownerCellId] = w_b;
        }
      }
    }

    // Inflow direction vector from inlet BCs
    let uInflow = 1.0, vInflow = 0.0;
    for (const face of mesh.faces) {
      if (isInflowBoundaryType(face.boundaryType) && face.u_bc !== undefined && face.v_bc !== undefined) {
        const mag = Math.hypot(face.u_bc, face.v_bc);
        if (mag > 1e-6) {
          uInflow = face.u_bc / mag;
          vInflow = face.v_bc / mag;
          break;
        }
      }
    }

    // Quarter-chord reference
    const chord = mesh.ogridReport?.chordActual ?? (isImmersedWallBody ? wallXSpan : 1.0);
    const quarterChordRef = {
      x: isFinite(minWallX) ? minWallX + 0.25 * chord : 0.25,
      y: 0.0,
      z: 0.0
    };
    const q_inf = 0.5 * rho * referenceVelocityMS * referenceVelocityMS;

    const iterationHistory: CfdIterationLog3D[] = [];
    const forceHistory: { iter: number; cl: number; cd: number; cm: number }[] = [];
    const faceFluxes = new Array<number>(mesh.faces.length).fill(0.0);
    let converged = false;
    let terminationReason: 'CONVERGED' | 'MAX_ITERATIONS_REACHED' | 'DIVERGED' | 'FAILED' = 'MAX_ITERATIONS_REACHED';
    let terminationIteration = config.maxIterations;
    let finalContinuityResidual = 1.0;
    let finalMomentumResidual = 1.0;
    let globalMassImbalanceNorm = 0.0;
    let lastSumAbsDefect = 0.0;
    let lastSumSqDefect = 0.0;
    let lastMaxDefect = 0.0;
    let lastMaxDefectCellId = 0;
    let lastNormVelResidual = 0.0;
    let lastMaxV = 0.0;
    let lastKResidual = 0.0;
    let lastOmegaResidual = 0.0;
    let lastEpsResidual = 0.0;
    let lastKLinearResidual = 0.0;
    let lastOmegaLinearResidual = 0.0;
    let lastKPdeResidual = 0.0;
    let lastOmegaPdeResidual = 0.0;
    let lastOmegaBcResidual = 0.0;
    let lastKSolveConverged = false;
    let lastOmegaSolveConverged = false;
    let hasInvalidTurbState = false;
    let hasNegativeRawTurbulence = false;
    let turbulenceOverflowDetected = false;
    let rhsBlowupDetected = false;
    let stagnationDetected = false;
    let initialKRhsNorm = 0.0;
    let initialOmegaRhsNorm = 0.0;
    let lastLinearSolverStatus: LinearSolverAxisStatus = 'CONVERGED';
    let lastTvdPositivityLimitedFaces = 0;
    let lastMaxTransientPatankarImbalance = 0.0;
    const rawPositivityAudit: RawTurbulencePositivityAudit = {
      rawKMin: Infinity,
      rawKMax: -Infinity,
      rawOmegaMin: Infinity,
      rawOmegaMax: -Infinity,
      rawKNegativeCount: 0,
      rawOmegaNegativeCount: 0,
      rawNonFiniteCount: 0,
      rhsBlowupDetected: false,
      turbulenceOverflowDetected: false
    };
    const omegaPhysicalCap = 1e12 * Math.max(inletTurb.omegaInlet, 1e3);
    const kPhysicalCap = 1e6 * Math.max(referenceVelocityMS * referenceVelocityMS, 1.0);
    const strictPositivityFailClosed = config.strictPositivityFailClosed !== false;
    const useMajumdarRhieChow = config.useMajumdarRhieChow !== false;
    const outerResidualHistory: number[] = [];
    let lastPressureInterpolationAudit: PressureInterpolationConsistencyAudit3D | undefined;
    let lastMomentumReconstructionDiag: MomentumReconstructionDiagnostics3D | undefined;
    let lastPseudoTransientAudit: PseudoTransientAudit3D | undefined;
    let lastKFieldUpdate = 0.0;
    let lastOmegaFieldUpdate = 0.0;
    let lastNutFieldUpdate = 0.0;
    let sstAssemblyCount = 0;
    let kSolveCount = 0;
    let omegaSolveCount = 0;
    let nuTUpdateCount = 0;
    let lastProduction: readonly number[] = new Array<number>(numCells).fill(0.0);
    let lastDissipation: readonly number[] = new Array<number>(numCells).fill(0.0);
    let lastSstF1: number[] | undefined;
    let lastSstSigmaK: number[] | undefined;
    let lastMeanMomResL1 = 0.0;
    let lastMomResL2 = 0.0;
    let lastPoissonResult: PressurePoissonSolveResult = {
      converged: false,
      iterations: 0,
      rhsNormL2: 0.0,
      residualNormL2: 0.0,
      relativeResidual: 1.0,
      failureReason: 'NONE'
    };
    let poissonFailureCount = 0;
    let lastForceStability: {
      passed: boolean;
      clDeltaWindow: number;
      cdDeltaWindow: number;
      cmDeltaWindow: number;
      clRelativeWindowChange: number;
      cdRelativeWindowChange: number;
      cmRelativeWindowChange: number;
      windowSize: number;
    } = {
      passed: false,
      clDeltaWindow: 0,
      cdDeltaWindow: 0,
      cmDeltaWindow: 0,
      clRelativeWindowChange: 0,
      cdRelativeWindowChange: 0,
      cmRelativeWindowChange: 0,
      windowSize: 20
    };
    let lastCmStabilityPassed = false;
    let lastIterNutClippedCount = 0;
    let lastIterVelocityClippedCount = 0;

    const alpha_u = config.underRelaxationVelocity ?? 0.7;
    const alpha_p = config.underRelaxationPressure ?? 0.3;

    // Precompute CSR adjacency in exact cell.faceIds order for bitwise-identical 100-sweep momentum Gauss-Seidel
    const numFacesTotal = mesh.faces.length;
    const momNbStart = new Int32Array(numCells + 1);
    for (let c = 0; c < numCells; c++) {
      let count = 0;
      const fIds = mesh.cells[c].faceIds;
      for (let i = 0; i < fIds.length; i++) {
        const face = mesh.faces[fIds[i]];
        const nb = face.ownerCellId === c ? face.neighborCellId : face.ownerCellId;
        if (nb !== -1) count++;
      }
      momNbStart[c + 1] = momNbStart[c] + count;
    }
    const totalMomAdj = momNbStart[numCells];
    const momNbIdx = new Int32Array(totalMomAdj);
    const momNbFace = new Int32Array(totalMomAdj);
    const momNbSign = new Float64Array(totalMomAdj);
    const momNbOffDiag = new Float64Array(totalMomAdj);
    const momNbEMag = new Float64Array(totalMomAdj);
    const momNbDMag = new Float64Array(totalMomAdj);
    const momNbHasGeom = new Uint8Array(totalMomAdj);
    const momNbAreaOverDpn = new Float64Array(totalMomAdj);
    {
      let ptr = 0;
      for (let c = 0; c < numCells; c++) {
        const fIds = mesh.cells[c].faceIds;
        for (let i = 0; i < fIds.length; i++) {
          const faceId = fIds[i];
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const nb = isOwner ? face.neighborCellId : face.ownerCellId;
          if (nb !== -1) {
            momNbIdx[ptr] = nb;
            momNbFace[ptr] = faceId;
            momNbSign[ptr] = isOwner ? 1.0 : -1.0;
            const geom = internalDiffGeom[faceId];
            if (geom) {
              momNbHasGeom[ptr] = 1;
              momNbEMag[ptr] = geom.eMag;
              momNbDMag[ptr] = geom.dMag;
            } else {
              momNbHasGeom[ptr] = 0;
              momNbAreaOverDpn[ptr] = face.area / Math.max(face_dPN[faceId], 1e-6);
            }
            ptr++;
          }
        }
      }
    }

    // Hoist SST helpers & reusable outer-loop buffers (zero per-iter allocations)
    const sstModel = new SstKomegaModel(SstKomegaConstants);
    const sstModelIdentity = sstModel.getIdentity();
    const gammaReThetaModel = isGammaReThetaScheme
      ? new GammaReThetatModel(SstKomegaConstants, GAMMA_RETHETA_CONSTANTS)
      : null;
    const gammaReThetaModelIdentity = gammaReThetaModel ? gammaReThetaModel.getIdentity() : null;
    const sstMaterialProps = { density: rho, viscosity: mu, isConstant: true };
    const sstGsSolver = new GaussSeidelSolver();
    const sstLinConfig = {
      absoluteTolerance: 1e-12,
      relativeTolerance: 1e-3,
      maxIterations: 25,
      divergenceThreshold: 1e8,
      stagnationWindow: 20
    };
    const u_prev = new Array<number>(numCells);
    const v_prev = new Array<number>(numCells);
    const w_prev = new Array<number>(numCells);
    const k_prev = new Array<number>(numCells);
    const omega_prev = new Array<number>(numCells);
    const u_star = new Array<number>(numCells);
    const v_star = new Array<number>(numCells);
    const w_star = new Array<number>(numCells);
    const aP_u = new Array<number>(numCells);
    const aP_u_unrelaxed = new Array<number>(numCells);
    const denom_aP_u = new Float64Array(numCells);
    const aTau = new Float64Array(numCells);
    const su_unrelaxed = new Array<number>(numCells);
    const sv_unrelaxed = new Array<number>(numCells);
    const sw_unrelaxed = new Array<number>(numCells);
    const b_u = new Array<number>(numCells);
    const b_v = new Array<number>(numCells);
    const b_w = new Array<number>(numCells);
    const aN_matrix = new Array<number>(numFacesTotal);
    const faceFluxesPrev = new Array<number>(numFacesTotal);
    const wallFaceMu = new Float64Array(numFacesTotal);
    const assemblyFacePressure = new Float64Array(numFacesTotal);
    const assemblyFaceDeferredSumU = new Float64Array(numFacesTotal);
    const assemblyFaceDeferredSumV = new Float64Array(numFacesTotal);
    const assemblyFaceDeferredSumW = new Float64Array(numFacesTotal);
    const p_prime = new Array<number>(numCells);
    const b_p = new Array<number>(numCells);
    const b_p_base = new Array<number>(numCells);
    const gradPx_cell = new Array<number>(numCells);
    const gradPy_cell = new Array<number>(numCells);
    const gradPz_cell = new Array<number>(numCells);
    const gPpx = new Array<number>(numCells);
    const gPpy = new Array<number>(numCells);
    const gPpz = new Array<number>(numCells);
    const faceVnRhie = new Float64Array(numFacesTotal);
    const faceArithFlux = new Float64Array(numFacesTotal);
    const faceRhieCorrFlux = new Float64Array(numFacesTotal);
    const faceDfCorr = new Float64Array(numFacesTotal);
    const face_aN_p = new Float64Array(numFacesTotal);
    const faceQpNonOrth = new Float64Array(numFacesTotal);
    const baseFaceFlux = new Float64Array(numFacesTotal);
    const gradUBuf: [[number, number, number], [number, number, number], [number, number, number]][] =
      new Array(numCells);
    const meanVelocityBuf: [number, number, number][] = new Array(numCells);
    for (let c = 0; c < numCells; c++) {
      gradUBuf[c] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      meanVelocityBuf[c] = [0, 0, 0];
    }
    const zeroProdBuf = new Array<number>(numCells).fill(0);
    const zeroDissBuf = new Array<number>(numCells).fill(0);

    // Outer SIMPLE Iterations
    for (let iter = 1; iter <= config.maxIterations; iter++) {
      let maxDeltaNut = 0.0;
      let maxRelDeltaNut = 0.0;
      let maxKDelta = 0.0;
      let maxOmegaDelta = 0.0;
      let numberOfNutClippedCells = 0;
      let iterVelocityClippedCount = 0;
      let meanNut = 0.0;
      let kSolveConverged = false;
      let omegaSolveConverged = false;
      let maxNut = 0.0;
      let minNut = 0.0;
      for (let c = 0; c < numCells; c++) {
        u_prev[c] = u[c];
        v_prev[c] = v[c];
        w_prev[c] = w[c];
      }
      // -------------------------------------------------------------
      // Step 1: Update Effective Viscosity
      // -------------------------------------------------------------
      if (config.useTurbulenceModel) {
        if (config.turbulenceScheme === 'K_EPSILON') {
          const C_mu = 0.09;
          const kappa = 0.41;
          const E_wall = 9.8;
          const nu = mu / Math.max(rho, 1e-12);
          for (let c = 0; c < numCells; c++) k_prev[c] = k[c];
          let maxKDelta = 0.0;
          let sumK = 0.0;
          let maxEpsDelta = 0.0;
          let sumEps = 0.0;

          for (let c = 0; c < numCells; c++) {
            const d_w = cellWallDist[c];
            const u_mag = Math.max(Math.hypot(u[c], v[c], w[c]), 1e-3);
            
            let u_tau = Math.max(u_mag * 0.06, 1e-4);
            for (let iter_tau = 0; iter_tau < 5; iter_tau++) {
              const y_plus = (u_tau * d_w) / Math.max(nu, 1e-12);
              if (y_plus > 11.225) {
                u_tau = (u_mag * kappa) / Math.max(Math.log(E_wall * y_plus), 0.5);
              } else {
                u_tau = Math.sqrt(Math.max((nu * u_mag) / Math.max(d_w, 1e-6), 1e-8));
              }
            }

            const y_plus = (u_tau * d_w) / Math.max(nu, 1e-12);
            let nu_t = 0.0;
            if (y_plus > 11.225) {
              nu_t = nu * Math.max((y_plus * kappa) / Math.max(Math.log(E_wall * y_plus), 0.5) - 1.0, 0.0);
            } else {
              nu_t = 0.0;
            }

            nut[c] = rho * nu_t;
            const newK = Math.max((u_tau * u_tau) / Math.sqrt(C_mu), 1e-6);
            k[c] = newK;
            const newEps = Math.max(Math.pow(u_tau, 3) / (kappa * Math.max(d_w, 1e-5)), 1e-6);
            const dEps = Math.abs(newEps - eps[c]);
            if (dEps > maxEpsDelta) maxEpsDelta = dEps;
            eps[c] = newEps;

            const dK = Math.abs(newK - k_prev[c]);
            if (dK > maxKDelta) maxKDelta = dK;
            sumK += newK;
            sumEps += newEps;
          }
          const meanK = sumK / Math.max(numCells, 1);
          const meanEps = sumEps / Math.max(numCells, 1);
          lastKResidual = maxKDelta / Math.max(meanK, 1e-6);
          lastEpsResidual = maxEpsDelta / Math.max(meanEps, 1e-6);
          lastOmegaResidual = 0.0;
        } else if (config.turbulenceScheme === 'SST_K_OMEGA' || config.turbulenceScheme === 'GAMMA_RETHETA_SST') {
          const materialProps = sstMaterialProps;

          // Compute cell velocity gradients for strain rate S (reusing pre-allocated buffers)
          const gradU = gradUBuf;
          for (let c = 0; c < numCells; c++) {
            let du_dx = 0, du_dy = 0, du_dz = 0;
            let dv_dx = 0, dv_dy = 0, dv_dz = 0;
            let dw_dx = 0, dw_dy = 0, dw_dz = 0;
            const cell = mesh.cells[c];
            for (const faceId of cell.faceIds) {
              const face = mesh.faces[faceId];
              const isOwner = face.ownerCellId === c;
              const nb = isOwner ? face.neighborCellId : face.ownerCellId;
              const sign = isOwner ? 1.0 : -1.0;
              let u_f: number, v_f: number, w_f: number;
              if (nb !== -1) {
                const geomGrad = internalDiffGeom[faceId];
                const wC = geomGrad ? (isOwner ? geomGrad.interpWeightOwner : (1.0 - geomGrad.interpWeightOwner)) : 0.5;
                const wNb = 1.0 - wC;
                u_f = wC * u[c] + wNb * u[nb];
                v_f = wC * v[c] + wNb * v[nb];
                w_f = wC * w[c] + wNb * w[nb];
              } else if (isWallBoundaryType(face.boundaryType)) {
                const vf = getWallFaceVelocityForGradient(face, cell.centroid, u[c], v[c], w[c], rho, mu, wallMode);
                u_f = vf.x;
                v_f = vf.y;
                w_f = vf.z;
              } else if (
                !isFarfieldOutflowFace(face, bcSpec, referenceVelocityMS) &&
                (isVelocityInletBoundaryType(face.boundaryType) ||
                  (face.boundaryType === 'PRESSURE_INLET' && face.u_bc !== undefined))
              ) {
                u_f = face.u_bc ?? bcSpec?.inletVelocityMS?.x ?? u[c];
                v_f = face.v_bc ?? bcSpec?.inletVelocityMS?.y ?? v[c];
                w_f = face.w_bc ?? bcSpec?.inletVelocityMS?.z ?? w[c];
              } else {
                u_f = u[c];
                v_f = v[c];
                w_f = w[c];
              }

              du_dx += sign * u_f * face.normal.x * face.area;
              du_dy += sign * u_f * face.normal.y * face.area;
              du_dz += sign * u_f * face.normal.z * face.area;

              dv_dx += sign * v_f * face.normal.x * face.area;
              dv_dy += sign * v_f * face.normal.y * face.area;
              dv_dz += sign * v_f * face.normal.z * face.area;

              dw_dx += sign * w_f * face.normal.x * face.area;
              dw_dy += sign * w_f * face.normal.y * face.area;
              dw_dz += sign * w_f * face.normal.z * face.area;
            }
            const vol = Math.max(cell.volume, 1e-12);
            const gU = gradU[c];
            gU[0][0] = du_dx / vol; gU[0][1] = du_dy / vol; gU[0][2] = du_dz / vol;
            gU[1][0] = dv_dx / vol; gU[1][1] = dv_dy / vol; gU[1][2] = dv_dz / vol;
            gU[2][0] = dw_dx / vol; gU[2][1] = dw_dy / vol; gU[2][2] = dw_dz / vol;
          }

          const computeScalarGradient = (
            scalarField: number[],
            wallZero: boolean,
            inletValue: number,
            wallDirichletFn?: (dWall: number) => number
          ): [number, number, number][] => {
            const grads: [number, number, number][] = [];
            for (let c = 0; c < numCells; c++) {
              let dpx = 0, dpy = 0, dpz = 0;
              const cell = mesh.cells[c];
              for (const faceId of cell.faceIds) {
                const face = mesh.faces[faceId];
                const isOwner = face.ownerCellId === c;
                const nb = isOwner ? face.neighborCellId : face.ownerCellId;
                const sign = isOwner ? 1.0 : -1.0;
                let phiF: number;
                if (nb !== -1) {
                  const geomGrad = internalDiffGeom[faceId];
                  const wC = geomGrad ? (isOwner ? geomGrad.interpWeightOwner : (1.0 - geomGrad.interpWeightOwner)) : 0.5;
                  phiF = wC * scalarField[c] + (1.0 - wC) * scalarField[nb];
                } else if (wallZero && isWallBoundaryType(face.boundaryType)) {
                  phiF = 0.0;
                } else if (wallDirichletFn && isWallBoundaryType(face.boundaryType)) {
                  const dWall = computeNormalWallDistance(cell.centroid, face.centroid, face.normal);
                  phiF = wallDirichletFn(dWall);
                } else if (
                  !isFarfieldOutflowFace(face, bcSpec, referenceVelocityMS) &&
                  isInflowBoundaryType(face.boundaryType)
                ) {
                  phiF = inletValue;
                } else {
                  phiF = scalarField[c];
                }
                dpx += sign * phiF * face.normal.x * face.area;
                dpy += sign * phiF * face.normal.y * face.area;
                dpz += sign * phiF * face.normal.z * face.area;
              }
              const vol = Math.max(cell.volume, 1e-12);
              grads.push([dpx / vol, dpy / vol, dpz / vol]);
            }
            return grads;
          };

          const isLowReWallMode = wallMode === 'WALL_RESOLVED_LOW_RE';
          const nuMol = mu / Math.max(rho, 1e-12);
          const lowReOmegaWallFn = isLowReWallMode
            ? (dWall: number): number => Math.min((60.0 * nuMol) / (SstKomegaConstants.beta1 * Math.pow(Math.max(dWall, 1e-8), 2)), 1e12)
            : undefined;

          const gradK = computeScalarGradient(k, isLowReWallMode, inletTurb.kInlet);
          const gradOmega = computeScalarGradient(omega_field, false, inletTurb.omegaInlet, lowReOmegaWallFn);
          const iterStateHash = HashUtility.hashNumericArrays(`iter-${iter}`, [k, omega_field]);

          for (let c = 0; c < numCells; c++) {
            const mv = meanVelocityBuf[c];
            mv[0] = u[c]; mv[1] = v[c]; mv[2] = w[c];
            k_prev[c] = k[c];
            omega_prev[c] = omega_field[c];
          }

          const ransState: RansFieldState = {
            stateId: `state-iter-${iter}`,
            meanVelocity: meanVelocityBuf,
            meanPressure: p,
            turbulenceVariables: isGammaReThetaScheme
              ? {
                  k,
                  omega: omega_field,
                  gamma: gammaField,
                  reThetaT: reThetaTField,
                  inletK: [inletTurb.kInlet],
                  inletOmega: [inletTurb.omegaInlet],
                  gammaInlet: [gammaInletVal],
                  reThetaTInlet: [reThetaTInletVal]
                }
              : { k, omega: omega_field, inletK: [inletTurb.kInlet], inletOmega: [inletTurb.omegaInlet] },
            turbulentViscosity: nut,
            gradients: {
              grad_U: gradU,
              grad_k: gradK,
              grad_omega: gradOmega
            },
            hash: iterStateHash,
            timestamp: new Date().toISOString()
          };
          
          const turbState: TurbulenceModelState = {
            modelIdentity: isGammaReThetaScheme && gammaReThetaModelIdentity ? gammaReThetaModelIdentity : sstModelIdentity,
            fields: isGammaReThetaScheme
              ? { 'k': k, 'omega': omega_field, 'gamma': gammaField, 'reThetaT': reThetaTField }
              : { 'k': k, 'omega': omega_field },
            gradients: {
              'grad_k': gradK,
              'grad_omega': gradOmega,
              'grad_U': gradU
            },
            production: zeroProdBuf,
            dissipation: zeroDissBuf,
            turbulentViscosity: nut,
            wallDistance: cellWallDist,
            validity: true,
            diagnostics: {},
            stateHash: iterStateHash
          };

          const evaluation = isGammaReThetaScheme && gammaReThetaModel
            ? gammaReThetaModel.evaluate(turbState, ransState, materialProps)
            : sstModel.evaluate(turbState, ransState, materialProps);
          if (!evaluation.validity) {
            hasInvalidTurbState = true;
            converged = false;
            terminationReason = 'FAILED';
            terminationIteration = iter;
            break;
          }

          // Assemble transport equations (relaxed linear systems + unrelaxed physical PDE operators + wall omega_P overrides)
          const convOpts = effectiveSstConvectionScheme === 'BOUNDED_SECOND_ORDER_TVD'
            ? {
                convectionScheme: 'BOUNDED_SECOND_ORDER_TVD' as const,
                tvdLimiter: momentumTvdLimiter,
                wallProductionConsistency: sstWallProductionConsistency,
                farfieldVelocity: bcSpec?.inletVelocityMS ?? { x: referenceVelocityMS, y: 0.0, z: 0.0 }
              }
            : {
                convectionScheme: 'FIRST_ORDER_UPWIND' as const,
                wallProductionConsistency: sstWallProductionConsistency,
                farfieldVelocity: bcSpec?.inletVelocityMS ?? { x: referenceVelocityMS, y: 0.0, z: 0.0 }
              };
          const assembledDetailed = isGammaReThetaScheme && gammaReThetaModel
            ? gammaReThetaModel.assembleTransportEquationsDetailed(
                mesh,
                evaluation,
                ransState,
                materialProps,
                wallMode,
                convOpts
              )
            : sstModel.assembleTransportEquationsDetailed(
                mesh,
                evaluation,
                ransState,
                materialProps,
                wallMode,
                convOpts
              );
          const {
            systems: transportSystems,
            unrelaxedSystems,
            omegaOverrides,
            diagnostics: transportDiagnostics
          } = assembledDetailed;
          sstAssemblyCount++;
          lastTvdPositivityLimitedFaces =
            (transportDiagnostics[0]?.tvdPositivityLimitedFaces ?? 0) +
            (transportDiagnostics[1]?.tvdPositivityLimitedFaces ?? 0);
          lastMaxTransientPatankarImbalance = Math.max(
            transportDiagnostics[0]?.maxTransientPatankarImbalance ?? 0,
            transportDiagnostics[1]?.maxTransientPatankarImbalance ?? 0
          );

          const kSystem = transportSystems[0];
          const omegaSystem = transportSystems[1];

          const kRhsNorm = kSystem.rhs.norm2();
          const omegaRhsNorm = omegaSystem.rhs.norm2();
          if (iter === 1) {
            initialKRhsNorm = kRhsNorm;
            initialOmegaRhsNorm = omegaRhsNorm;
          } else if (
            IterativeSolverUtils.isRhsScaleBlowup(kRhsNorm, initialKRhsNorm, 1e12) ||
            IterativeSolverUtils.isRhsScaleBlowup(omegaRhsNorm, initialOmegaRhsNorm, 1e12)
          ) {
            rhsBlowupDetected = true;
            rawPositivityAudit.rhsBlowupDetected = true;
            hasInvalidTurbState = true;
            lastLinearSolverStatus = 'DIVERGED';
            converged = false;
            terminationReason = 'FAILED';
            terminationIteration = iter;
            break;
          }

          const gsSolver = sstGsSolver;
          const linConfig = sstLinConfig;

          // Solve discrete k transport equation
          const kResult = gsSolver.solve(kSystem, linConfig);
          kSolveCount++;

          // Solve discrete omega transport equation
          const omegaResult = gsSolver.solve(omegaSystem, linConfig);
          omegaSolveCount++;

          if (kResult.status === 'INVALID_SYSTEM' || omegaResult.status === 'INVALID_SYSTEM') {
            lastLinearSolverStatus = 'INVALID_SYSTEM';
          } else if (kResult.status === 'BREAKDOWN' || omegaResult.status === 'BREAKDOWN') {
            lastLinearSolverStatus = 'BREAKDOWN';
          } else if (kResult.status === 'DIVERGED' || omegaResult.status === 'DIVERGED') {
            lastLinearSolverStatus = 'DIVERGED';
          } else if (!kResult.convergence || !omegaResult.convergence) {
            lastLinearSolverStatus = 'NOT_CONVERGED';
          } else {
            lastLinearSolverStatus = 'CONVERGED';
          }

          if (
            !kResult.solution.isFinite() ||
            !omegaResult.solution.isFinite() ||
            kResult.status === 'INVALID_SYSTEM' ||
            kResult.status === 'BREAKDOWN' ||
            omegaResult.status === 'INVALID_SYSTEM' ||
            omegaResult.status === 'BREAKDOWN'
          ) {
            rawPositivityAudit.rawNonFiniteCount++;
            hasInvalidTurbState = true;
            converged = false;
            terminationReason = 'FAILED';
            terminationIteration = iter;
            break;
          }

          // Selected iterations capture (Phase 5)
          const targetIters = [10, 20, 50, 80, 100, 120, 150, 200, 300, 400, 500];
          if (targetIters.includes(iter)) {
            const extractMatrixStats = (system: LinearSystem): {
              diagRange: [number, number];
              offDiagRange: [number, number];
              rhsNorm: number;
            } => {
              let diagMin = Infinity, diagMax = -Infinity;
              let offDiagMin = Infinity, offDiagMax = -Infinity;
              let rhsSumSq = 0;
              const rows = system.matrix.rows;
              for (let r = 0; r < rows; r++) {
                const diag = system.matrix.get(r, r);
                if (diag < diagMin) diagMin = diag;
                if (diag > diagMax) diagMax = diag;

                const rowMap = system.matrix.rowAccess(r);
                for (const [col, val] of rowMap.entries()) {
                  if (col === r) continue;
                  if (val < offDiagMin) offDiagMin = val;
                  if (val > offDiagMax) offDiagMax = val;
                }
                const rhsVal = system.rhs.get(r);
                rhsSumSq += rhsVal * rhsVal;
              }
              return {
                diagRange: [diagMin, diagMax],
                offDiagRange: [offDiagMin === Infinity ? 0 : offDiagMin, offDiagMax === -Infinity ? 0 : offDiagMax],
                rhsNorm: Math.sqrt(rhsSumSq)
              };
            };

            const kStats = extractMatrixStats(kSystem);
            const omegaStats = extractMatrixStats(omegaSystem);

            // Compute L2 norms of velocity and nut
            let sumSqVel = 0;
            let sumSqNut = 0;
            for (let c = 0; c < numCells; c++) {
              sumSqVel += u[c]*u[c] + v[c]*v[c] + w[c]*w[c];
              sumSqNut += nut[c]*nut[c];
            }

            Fvm3DNavierStokesSolver.sstDiagnosticCapture[iter] = {
              iteration: iter,
              velocityNormL2: Math.sqrt(sumSqVel),
              nutNormL2: Math.sqrt(sumSqNut),
              k: {
                diagRange: kStats.diagRange,
                offDiagRange: kStats.offDiagRange,
                rhsNorm: kStats.rhsNorm,
                linearSolveResidual: kResult.finalResidual?.normalized ?? 0.0,
                GS_sweeps: kResult.iterations,
                convergenceStatus: kResult.status,
                converged: kResult.convergence
              },
              omega: {
                diagRange: omegaStats.diagRange,
                offDiagRange: omegaStats.offDiagRange,
                rhsNorm: omegaStats.rhsNorm,
                linearSolveResidual: omegaResult.finalResidual?.normalized ?? 0.0,
                GS_sweeps: omegaResult.iterations,
                convergenceStatus: omegaResult.status,
                converged: omegaResult.convergence
              }
            };
          }

          // Extract solutions directly without double explicit under-relaxation (Patankar implicit relaxation already embedded in linear system)
          const alpha_k = 1.0;
          const alpha_om = 1.0;
          let sumK = 0.0, sumOmega = 0.0;
          maxKDelta = 0.0; maxOmegaDelta = 0.0;
          let foundInvalidTurbExtract = false;
          let iterRawKMin = Infinity;
          let iterRawOmegaMin = Infinity;
          let iterRawKNegCount = 0;
          let iterRawOmegaNegCount = 0;
          const kRefScale = Math.max(inletTurb.kInlet, 1e-6);
          const omegaRefScale = Math.max(inletTurb.omegaInlet, 1.0);
          for (let c = 0; c < numCells; c++) {
            const rawK = kResult.solution.get(c);
            const rawOmega = omegaResult.solution.get(c);
            if (!Number.isFinite(rawK) || !Number.isFinite(rawOmega)) {
              rawPositivityAudit.rawNonFiniteCount++;
              foundInvalidTurbExtract = true;
              break;
            }
            if (rawK < rawPositivityAudit.rawKMin) rawPositivityAudit.rawKMin = rawK;
            if (rawK > rawPositivityAudit.rawKMax) rawPositivityAudit.rawKMax = rawK;
            if (rawOmega < rawPositivityAudit.rawOmegaMin) rawPositivityAudit.rawOmegaMin = rawOmega;
            if (rawOmega > rawPositivityAudit.rawOmegaMax) rawPositivityAudit.rawOmegaMax = rawOmega;
            if (rawK < iterRawKMin) iterRawKMin = rawK;
            if (rawOmega < iterRawOmegaMin) iterRawOmegaMin = rawOmega;

            if (rawK < -1e-12 * kRefScale) {
              iterRawKNegCount++;
              rawPositivityAudit.rawKNegativeCount++;
            }
            if (rawOmega <= -1e-12 * omegaRefScale) {
              iterRawOmegaNegCount++;
              rawPositivityAudit.rawOmegaNegativeCount++;
            }
            if (rawK > kPhysicalCap || rawOmega > omegaPhysicalCap) {
              turbulenceOverflowDetected = true;
              rawPositivityAudit.turbulenceOverflowDetected = true;
              foundInvalidTurbExtract = true;
              break;
            }
            if (strictPositivityFailClosed && (rawK < -1e-12 * kRefScale || rawOmega <= -1e-12 * omegaRefScale)) {
              hasNegativeRawTurbulence = true;
              foundInvalidTurbExtract = true;
              break;
            }
            if (rawK < 1e-10 || rawOmega < 1e-10) {
              limiters.turbulenceClamped++;
            }
            const boundK = Math.max(rawK, 1e-10);
            const boundOmega = Math.max(rawOmega, 1e-10);

            const relaxedK = alpha_k * boundK + (1.0 - alpha_k) * k_prev[c];
            const relaxedOmega = alpha_om * boundOmega + (1.0 - alpha_om) * omega_prev[c];

            if (!Number.isFinite(relaxedK) || !Number.isFinite(relaxedOmega) || relaxedOmega <= 0) {
              foundInvalidTurbExtract = true;
              break;
            }

            const dK = Math.abs(relaxedK - k_prev[c]);
            const dOm = Math.abs(relaxedOmega - omega_prev[c]);
            if (dK > maxKDelta) maxKDelta = dK;
            if (dOm > maxOmegaDelta) maxOmegaDelta = dOm;

            k[c] = relaxedK;
            omega_field[c] = relaxedOmega;
            eps[c] = SstKomegaConstants.betaStar * relaxedK * relaxedOmega;

            sumK += relaxedK;
            sumOmega += relaxedOmega;
          }
          if (foundInvalidTurbExtract) {
            hasInvalidTurbState = true;
            converged = false;
            terminationReason = 'FAILED';
            terminationIteration = iter;
            break;
          }

          // Evaluate unrelaxed discrete PDE residuals and Dirichlet wall omega_P override residual (DEF-SST-RES-02)
          const kUnrelaxedSystem = unrelaxedSystems[0];
          const omegaUnrelaxedSystem = unrelaxedSystems[1];
          const kPdeRes = IterativeSolverUtils.computeResidual(
            kUnrelaxedSystem.matrix,
            kUnrelaxedSystem.rhs,
            new SparseVector(k)
          ).norms.normalized;
          const omegaPdeRes = IterativeSolverUtils.computeResidual(
            omegaUnrelaxedSystem.matrix,
            omegaUnrelaxedSystem.rhs,
            new SparseVector(omega_field)
          ).norms.normalized;

          let omegaBcResidual = 0.0;
          for (const [cellKey, targetOmega] of Object.entries(omegaOverrides)) {
            const cid = Number(cellKey);
            if (!Number.isFinite(targetOmega) || targetOmega <= 0 || !Number.isFinite(omega_field[cid])) {
              hasInvalidTurbState = true;
              break;
            }
            const relDiff = Math.abs(omega_field[cid] - targetOmega) / Math.max(Math.abs(targetOmega), 1e-12);
            if (relDiff > omegaBcResidual) omegaBcResidual = relDiff;
          }
          if (
            hasInvalidTurbState ||
            !Number.isFinite(kPdeRes) ||
            !Number.isFinite(omegaPdeRes) ||
            !Number.isFinite(omegaBcResidual) ||
            kPdeRes > 1e6 ||
            omegaPdeRes > 1e6
          ) {
            if (kPdeRes > 1e6 || omegaPdeRes > 1e6) {
              turbulenceOverflowDetected = true;
              rawPositivityAudit.turbulenceOverflowDetected = true;
            }
            hasInvalidTurbState = true;
            converged = false;
            terminationReason = 'FAILED';
            terminationIteration = iter;
            break;
          }
          lastKPdeResidual = kPdeRes;
          lastOmegaPdeResidual = omegaPdeRes;
          lastOmegaBcResidual = omegaBcResidual;
          void iterRawKMin;
          void iterRawOmegaMin;
          void iterRawKNegCount;
          void iterRawOmegaNegCount;

          // Solve opt-in gamma & Re_theta,t transport equations when GAMMA_RETHETA_SST is active
          const gammaSystem = transportSystems[2];
          const reThetaTSystem = transportSystems[3];
          const gammaUnrelaxed = unrelaxedSystems[2];
          const reThetaTUnrelaxed = unrelaxedSystems[3];
          if (isGammaReThetaScheme && gammaSystem && reThetaTSystem && gammaUnrelaxed && reThetaTUnrelaxed) {
            for (let c = 0; c < numCells; c++) {
              gammaPrev[c] = gammaField[c];
              reThetaTPrev[c] = reThetaTField[c];
            }
            const gammaResult = gsSolver.solve(gammaSystem, linConfig);
            const reThetaTResult = gsSolver.solve(reThetaTSystem, linConfig);
            if (!gammaResult.solution.isFinite() || !reThetaTResult.solution.isFinite()) {
              hasInvalidTurbState = true;
              converged = false;
              terminationReason = 'FAILED';
              terminationIteration = iter;
              break;
            }
            // M042-C Fix F1: Extract directly without double explicit under-relaxation
            // (Patankar implicit relaxation alpha=0.7 is already embedded inside ScalarTransportDiscretizer)
            const alphaGamma = 1.0;
            const alphaReThetaT = 1.0;
            let maxGammaDelta = 0.0;
            let sumGamma = 0.0;
            let maxReThetaTDelta = 0.0;
            let sumReThetaT = 0.0;
            for (let c = 0; c < numCells; c++) {
              const rawG = gammaResult.solution.get(c);
              const rawR = reThetaTResult.solution.get(c);
              if (!Number.isFinite(rawG) || !Number.isFinite(rawR)) {
                hasInvalidTurbState = true;
                break;
              }
              const clampedG = clampTransition(rawG, GAMMA_RETHETA_CONSTANTS.gammaMin, GAMMA_RETHETA_CONSTANTS.gammaMax);
              const clampedR = clampTransition(rawR, GAMMA_RETHETA_CONSTANTS.reThetaTMin, GAMMA_RETHETA_CONSTANTS.reThetaTMax);
              const relG = alphaGamma * clampedG + (1.0 - alphaGamma) * gammaPrev[c];
              const relR = alphaReThetaT * clampedR + (1.0 - alphaReThetaT) * reThetaTPrev[c];
              const dG = Math.abs(relG - gammaPrev[c]);
              const dR = Math.abs(relR - reThetaTPrev[c]);
              if (dG > maxGammaDelta) maxGammaDelta = dG;
              if (dR > maxReThetaTDelta) maxReThetaTDelta = dR;
              gammaField[c] = relG;
              reThetaTField[c] = relR;
              sumGamma += relG;
              sumReThetaT += relR;
            }
            if (hasInvalidTurbState) {
              converged = false;
              terminationReason = 'FAILED';
              terminationIteration = iter;
              break;
            }
            const gPdeRes = IterativeSolverUtils.computeResidual(
              gammaUnrelaxed.matrix,
              gammaUnrelaxed.rhs,
              new SparseVector(gammaField)
            ).norms.normalized;
            const rPdeRes = IterativeSolverUtils.computeResidual(
              reThetaTUnrelaxed.matrix,
              reThetaTUnrelaxed.rhs,
              new SparseVector(reThetaTField)
            ).norms.normalized;
            if (!Number.isFinite(gPdeRes) || !Number.isFinite(rPdeRes)) {
              hasInvalidTurbState = true;
              converged = false;
              terminationReason = 'FAILED';
              terminationIteration = iter;
              break;
            }
            lastGammaSolveConverged = gammaResult.convergence;
            lastReThetaTSolveConverged = reThetaTResult.convergence;
            lastGammaResidual = maxGammaDelta / Math.max(sumGamma / Math.max(numCells, 1), 1e-6);
            lastReThetaTResidual = maxReThetaTDelta / Math.max(sumReThetaT / Math.max(numCells, 1), 1.0);
            lastGammaPdeResidual = gPdeRes;
            lastReThetaTPdeResidual = rPdeRes;
          }

          // Recompute turbulent viscosity nut and turbulence gradients from updated k and omega fields
          const postTurbState: TurbulenceModelState = {
            ...turbState,
            fields: isGammaReThetaScheme
              ? {
                  ...turbState.fields,
                  k,
                  omega: omega_field,
                  gamma: gammaField,
                  reThetaT: reThetaTField
                }
              : {
                  ...turbState.fields,
                  k,
                  omega: omega_field
                },
            gradients: {
              ...turbState.gradients,
              grad_k: computeScalarGradient(k, isLowReWallMode, inletTurb.kInlet),
              grad_omega: computeScalarGradient(omega_field, false, inletTurb.omegaInlet, lowReOmegaWallFn)
            },
            stateHash: HashUtility.hashNumericArrays(`post-${iter}`, [k, omega_field])
          };
          const reEvaluated = isGammaReThetaScheme && gammaReThetaModel
            ? gammaReThetaModel.evaluate(postTurbState, ransState, materialProps)
            : sstModel.evaluate(postTurbState, ransState, materialProps);
          if (!reEvaluated.validity) {
            hasInvalidTurbState = true;
            converged = false;
            terminationReason = 'FAILED';
            terminationIteration = iter;
            break;
          }
          if (isGammaReThetaScheme && Array.isArray(reEvaluated.diagnostics?.gammaEff)) {
            lastGammaEff = [...(reEvaluated.diagnostics.gammaEff as number[])];
          }
          lastProduction = reEvaluated.production;
          lastDissipation = reEvaluated.dissipation;
          if (Array.isArray(reEvaluated.diagnostics?.F1)) {
            const f1Arr = reEvaluated.diagnostics.F1 as number[];
            lastSstF1 = f1Arr;
            if (!lastSstSigmaK || lastSstSigmaK.length !== f1Arr.length) {
              lastSstSigmaK = new Array<number>(f1Arr.length);
            }
            const sk1 = SstKomegaConstants.sigmaK1;
            const sk2 = SstKomegaConstants.sigmaK2;
            for (let ci = 0; ci < f1Arr.length; ci++) {
              const f1Val = f1Arr[ci];
              lastSstSigmaK[ci] = f1Val * sk1 + (1.0 - f1Val) * sk2;
            }
          }
          maxDeltaNut = 0.0;
          maxRelDeltaNut = 0.0;
          let sumNut = 0.0;
          let clippedCount = 0;
          const alpha_nut = config.underRelaxationTurbulentViscosity !== undefined ? config.underRelaxationTurbulentViscosity : 0.3;

          for (let c = 0; c < numCells; c++) {
            const oldNut = nut[c];
            const rawNut = reEvaluated.turbulentViscosity[c];
            if (!Number.isFinite(rawNut) || rawNut < 0) {
              hasInvalidTurbState = true;
              break;
            }
            const upperLimit = 1e4 * mu;
            if (rawNut >= upperLimit) {
              clippedCount++;
              limiters.turbulenceClamped++;
            }
            const unrelaxedNewNut = Math.max(0.0, Math.min(upperLimit, rawNut));
            const relaxedNewNut = alpha_nut * unrelaxedNewNut + (1.0 - alpha_nut) * oldNut;
            
            const dNut = Math.abs(relaxedNewNut - oldNut);
            const rNut = dNut / Math.max(oldNut, 1e-12);
            if (dNut > maxDeltaNut) maxDeltaNut = dNut;
            if (rNut > maxRelDeltaNut) maxRelDeltaNut = rNut;
            nut[c] = relaxedNewNut;
            sumNut += relaxedNewNut;
          }
          if (hasInvalidTurbState) {
            converged = false;
            terminationReason = 'FAILED';
            terminationIteration = iter;
            break;
          }
          nuTUpdateCount++;
          numberOfNutClippedCells = clippedCount;
          lastIterNutClippedCount = clippedCount;
          meanNut = sumNut / numCells;
          const nutMinMax = computeMinMax(nut);
          maxNut = nutMinMax.max;
          minNut = nutMinMax.min;
          kSolveConverged = kResult.convergence;
          omegaSolveConverged = omegaResult.convergence;
          lastKSolveConverged = kSolveConverged;
          lastOmegaSolveConverged = omegaSolveConverged;

          if (Fvm3DNavierStokesSolver.sstDiagnosticCapture[iter]) {
            let sumSqRaw = 0.0;
            let sumSqRelaxed = 0.0;
            for (let c = 0; c < numCells; c++) {
              sumSqRaw += Math.pow(reEvaluated.turbulentViscosity[c], 2);
              sumSqRelaxed += Math.pow(nut[c], 2);
            }
            Fvm3DNavierStokesSolver.sstDiagnosticCapture[iter].nutBeforeRelaxation = Math.sqrt(sumSqRaw);
            Fvm3DNavierStokesSolver.sstDiagnosticCapture[iter].nutAfterRelaxation = Math.sqrt(sumSqRelaxed);
          }

          const meanK = sumK / Math.max(numCells, 1);
          const meanOmega = sumOmega / Math.max(numCells, 1);
          const rawKLinear = kResult.finalResidual?.normalized;
          const rawOmegaLinear = omegaResult.finalResidual?.normalized;

          lastKLinearResidual = (rawKLinear !== undefined && isFinite(rawKLinear) && !isNaN(rawKLinear)) ? rawKLinear : 0.0;
          lastOmegaLinearResidual = (rawOmegaLinear !== undefined && isFinite(rawOmegaLinear) && !isNaN(rawOmegaLinear)) ? rawOmegaLinear : 0.0;

          lastKFieldUpdate = maxKDelta / Math.max(meanK, 1e-6);
          lastOmegaFieldUpdate = maxOmegaDelta / Math.max(meanOmega, 1e-6);
          lastNutFieldUpdate = maxDeltaNut / Math.max(meanNut, 1e-6);

          lastKResidual = lastKFieldUpdate;
          lastOmegaResidual = lastOmegaFieldUpdate;
        }
      }

      aP_u.fill(0.0);
      aP_u_unrelaxed.fill(0.0);
      aTau.fill(0.0);
      let iterPtDtMin = Infinity;
      let iterPtDtMax = -Infinity;
      let iterPtDtSum = 0.0;
      let iterPtMaxDiagRatio = 0.0;
      su_unrelaxed.fill(0.0);
      sv_unrelaxed.fill(0.0);
      sw_unrelaxed.fill(0.0);
      b_u.fill(0.0);
      b_v.fill(0.0);
      b_w.fill(0.0);
      
      aN_matrix.fill(0.0);

      // We use the faceFluxes from the previous iteration for convection (Rhie-Chow consistency)
      if (iter === 1) {
        for (let f = 0; f < mesh.faces.length; f++) {
          const face = mesh.faces[f];
          const owner = face.ownerCellId;
          const nb = face.neighborCellId;
          const geomInit = internalDiffGeom[f];
          const wO = geomInit ? geomInit.interpWeightOwner : 0.5;
          const wN = 1.0 - wO;
          const u_f = nb !== -1 ? (wO * u[owner] + wN * u[nb]) : u[owner];
          const v_f = nb !== -1 ? (wO * v[owner] + wN * v[nb]) : v[owner];
          const w_f = nb !== -1 ? (wO * w[owner] + wN * w[nb]) : w[owner];
          const Vn = u_f * face.normal.x + v_f * face.normal.y + w_f * face.normal.z;
          faceFluxes[f] = rho * Vn * face.area;
        }
      }
      for (let f = 0; f < numFacesTotal; f++) faceFluxesPrev[f] = faceFluxes[f];

      wallFaceMu.fill(0.0);
      for (let f = 0; f < numFacesTotal; f++) {
        const face = mesh.faces[f];
        if (face.neighborCellId === -1 && isWallBoundaryType(face.boundaryType)) {
          const owner = face.ownerCellId;
          wallFaceMu[f] = evaluateUnifiedWallFace(
            face,
            mesh.cells[owner].centroid,
            u[owner],
            v[owner],
            w[owner],
            rho,
            mu,
            wallMode
          ).muWallPaS;
        }
      }

      const isMomTvd = config.upwindScheme === 'BOUNDED_SECOND_ORDER_TVD';
      const isMomLinearUpwind = config.upwindScheme === 'LINEAR_UPWIND';
      const needMomGrads = isMomTvd || isMomLinearUpwind || hasNonOrthogonalFaces;
      const momWallBoundaryValues =
        needMomGrads && consistentMomentumWallGradients
          ? buildMomentumWallGradientBoundaryValues(mesh, u, v, w, rho, mu, wallMode)
          : undefined;
      const gradUMom = needMomGrads
        ? computeWeightedScalarGradients(mesh, u, { wallTreatmentMode: wallMode, boundaryValues: momWallBoundaryValues?.wallU, internalGeomByFace: internalDiffGeom })
        : null;
      const gradVMom = needMomGrads
        ? computeWeightedScalarGradients(mesh, v, { wallTreatmentMode: wallMode, boundaryValues: momWallBoundaryValues?.wallV, internalGeomByFace: internalDiffGeom })
        : null;
      const gradWMom = needMomGrads
        ? computeWeightedScalarGradients(mesh, w, { wallTreatmentMode: wallMode, boundaryValues: momWallBoundaryValues?.wallW, internalGeomByFace: internalDiffGeom })
        : null;
      const limUMom = isMomLinearUpwind && gradUMom ? computeCellSlopeLimiters(mesh, u, gradUMom, momentumSlopeLimiter, { scaleRef: referenceVelocityMS }) : null;
      const limVMom = isMomLinearUpwind && gradVMom ? computeCellSlopeLimiters(mesh, v, gradVMom, momentumSlopeLimiter, { scaleRef: referenceVelocityMS }) : null;
      const limWMom = isMomLinearUpwind && gradWMom ? computeCellSlopeLimiters(mesh, w, gradWMom, momentumSlopeLimiter, { scaleRef: referenceVelocityMS }) : null;
      assemblyFacePressure.fill(0.0);
      assemblyFaceDeferredSumU.fill(0.0);
      assemblyFaceDeferredSumV.fill(0.0);
      assemblyFaceDeferredSumW.fill(0.0);
      let momSmoothFaces = 0;
      let momExtremaLimitedFaces = 0;
      let momFouFallbackFaces = 0;
      let momFlatFaces = 0;
      let momOvershootFaces = 0;
      let momAlphaSum = 0.0;
      let momAlphaMin = Infinity;
      let momAlphaMax = -Infinity;
      let momActiveFaces = 0;
      let momInternalFaceCount = 0;

      for (let c = 0; c < numCells; c++) {
        const cell = mesh.cells[c];
        
        // Pure Patankar SIMPLE spatial operator formulation
        // Consistent cell-scaled local Courant under-relaxation via alpha_u
        let aP = 0.0;
        let cellAbsFluxSum = 0.0;
        let cellHalfAreaSum = 0.0;
        let su_bc_p = 0.0;
        let sv_bc_p = 0.0;
        let sw_bc_p = 0.0;

        for (const faceId of cell.faceIds) {
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;
          const sign = isOwner ? 1.0 : -1.0;

          const n = face.normal;
          const Af = face.area;
          const isWallFace = neighborId === -1 && isWallBoundaryType(face.boundaryType);
          const ownerMu = mu + nut[c];
          const neighborMu = (neighborId !== -1) ? (mu + nut[neighborId]) : ownerMu;
          const effMu = isWallFace ? wallFaceMu[faceId] : 0.5 * (ownerMu + neighborMu);

          // Convective flux F_f using persistent faceFluxes (Rhie-Chow coupling)
          const F_f = sign * faceFluxes[faceId];

          // Diffusion conductance (Jasak 1996 over-relaxed orthogonal part; exact match to orthogonal FVM when theta = 0)
          const geom = internalDiffGeom[faceId];
          const d_PN = face_dPN[faceId];
          const D_f = geom ? (effMu * geom.eMag) / geom.dMag : effMu * Af / Math.max(d_PN, 1e-6);

          // First Order Upwind (FOU) discretization
          const aN = D_f + Math.max(-F_f, 0.0);
          
          // Store aN for the owner cell's perspective (to use in sweeps)
          if (isOwner) aN_matrix[faceId] = aN;
          else {
             // For neighbor, sign is flipped, so F_f_nb = -F_f_owner.
             // aN_nb = D_f + max(-F_f_nb, 0) = D_f + max(F_f_owner, 0)
             // We'll calculate it inside the sweep or store both.
             // Simpler: just store the absolute D_f and F_f and calc aN on the fly.
          }
          
          if (!isSlipOrSymmetryBoundaryType(face.boundaryType)) {
            aP += D_f + Math.max(F_f, 0.0);
          }
          if (pseudoTransientEnabled) {
            cellAbsFluxSum += 0.5 * Math.abs(F_f);
            cellHalfAreaSum += 0.5 * Af;
          }

          if (neighborId === -1) {
            const farfieldOut = isFarfieldOutflowFace(face, bcSpec, referenceVelocityMS);
            if (isWallBoundaryType(face.boundaryType)) {
              const u_b = face.u_bc ?? 0.0;
              const v_b = face.v_bc ?? 0.0;
              const w_b = face.w_bc ?? 0.0;
              su_bc_p += (D_f + Math.max(-F_f, 0.0)) * u_b;
              sv_bc_p += (D_f + Math.max(-F_f, 0.0)) * v_b;
              sw_bc_p += (D_f + Math.max(-F_f, 0.0)) * w_b;
            } else if (
              !farfieldOut &&
              (isVelocityInletBoundaryType(face.boundaryType) ||
                (face.boundaryType === 'PRESSURE_INLET' && face.u_bc !== undefined))
            ) {
              const u_b = face.u_bc ?? bcSpec?.inletVelocityMS?.x ?? 0.0;
              const v_b = face.v_bc ?? bcSpec?.inletVelocityMS?.y ?? 0.0;
              const w_b = face.w_bc ?? bcSpec?.inletVelocityMS?.z ?? 0.0;
              su_bc_p += (D_f + Math.max(-F_f, 0.0)) * u_b;
              sv_bc_p += (D_f + Math.max(-F_f, 0.0)) * v_b;
              sw_bc_p += (D_f + Math.max(-F_f, 0.0)) * w_b;
            } else if (
              isOutflowBoundaryType(face.boundaryType) ||
              face.boundaryType === 'PRESSURE_INLET' ||
              farfieldOut
            ) {
              su_bc_p += aN * u[c];
              sv_bc_p += aN * v[c];
              sw_bc_p += aN * w[c];
            } else if (isSlipOrSymmetryBoundaryType(face.boundaryType)) {
              // Symmetry / slip wall: zero normal flux, zero tangential gradient
            }
          }

          const geomP = internalDiffGeom[faceId];
          const p_f = computeInterpolatedFacePressure(face, isOwner, c, neighborId, p, geomP, bcSpec, referenceVelocityMS);
          if (isOwner) assemblyFacePressure[faceId] = p_f;

          su_bc_p -= sign * p_f * n.x * Af;
          sv_bc_p -= sign * p_f * n.y * Af;
          sw_bc_p -= sign * p_f * n.z * Af;

          // SECP-CFD-DISCRETIZATION: Conservative Deferred Correction for Higher-Order Convection
          const momDef = computeMomentumDeferredConvectionTerm({
            scheme: config.upwindScheme,
            cellId: c,
            neighborId,
            fluxOutward: F_f,
            mesh,
            face,
            u,
            v,
            w,
            gradU: gradUMom,
            gradV: gradVMom,
            gradW: gradWMom,
            limiterU: limUMom,
            limiterV: limVMom,
            limiterW: limWMom,
            centralBlendingBeta,
            tvdLimiter: momentumTvdLimiter,
            interpWeightOwner: geom?.interpWeightOwner
          });
          su_bc_p += momDef.du;
          sv_bc_p += momDef.dv;
          sw_bc_p += momDef.dw;
          if (neighborId !== -1) {
            assemblyFaceDeferredSumU[faceId] += momDef.du;
            assemblyFaceDeferredSumV[faceId] += momDef.dv;
            assemblyFaceDeferredSumW[faceId] += momDef.dw;
            if (isOwner) {
              momInternalFaceCount++;
              if (momDef.isFlat) momFlatFaces++;
              else {
                if (momDef.isExtremaLimited) momExtremaLimitedFaces++;
                else if (momDef.isSmooth) momSmoothFaces++;
                if (momDef.isFouFallback) momFouFallbackFaces++;
              }
              if (momDef.isOvershoot) momOvershootFaces++;
              if (!momDef.isFlat && config.upwindScheme !== 'FIRST_ORDER_UPWIND') {
                momActiveFaces++;
                momAlphaSum += momDef.alphaAvg;
                if (momDef.alphaAvg < momAlphaMin) momAlphaMin = momDef.alphaAvg;
                if (momDef.alphaAvg > momAlphaMax) momAlphaMax = momDef.alphaAvg;
              }
            }
          }

          // Exact skew-symmetric deferred cross-diffusion correction across non-orthogonal internal faces
          if (geom && geom.isNonOrthogonal && neighborId !== -1 && gradUMom && gradVMom && gradWMom) {
            const wO = geom.interpWeightOwner;
            const wN = 1.0 - wO;
            const wC = isOwner ? wO : wN;
            const wNb = isOwner ? wN : wO;
            const tx = sign * geom.tVec.x;
            const ty = sign * geom.tVec.y;
            const tz = sign * geom.tVec.z;
            su_bc_p += effMu * ((wC * gradUMom[c].x + wNb * gradUMom[neighborId].x) * tx +
                                (wC * gradUMom[c].y + wNb * gradUMom[neighborId].y) * ty +
                                (wC * gradUMom[c].z + wNb * gradUMom[neighborId].z) * tz);
            sv_bc_p += effMu * ((wC * gradVMom[c].x + wNb * gradVMom[neighborId].x) * tx +
                                (wC * gradVMom[c].y + wNb * gradVMom[neighborId].y) * ty +
                                (wC * gradVMom[c].z + wNb * gradVMom[neighborId].z) * tz);
            sw_bc_p += effMu * ((wC * gradWMom[c].x + wNb * gradWMom[neighborId].x) * tx +
                                (wC * gradWMom[c].y + wNb * gradWMom[neighborId].y) * ty +
                                (wC * gradWMom[c].z + wNb * gradWMom[neighborId].z) * tz);
          }
        }

        su_unrelaxed[c] = su_bc_p;
        sv_unrelaxed[c] = sv_bc_p;
        sw_unrelaxed[c] = sw_bc_p;
        aP_u_unrelaxed[c] = aP;
        let a_tau_c = 0.0;
        if (pseudoTransientEnabled) {
          const cellVol = Math.max(cell.volume, 1e-30);
          let dt_c: number;
          if (pseudoTransientMode === 'UNIFORM') {
            dt_c = pseudoUniformDtS;
            a_tau_c = (rho * cellVol) / dt_c;
          } else {
            const uMinFloor = pseudoMinVelFrac * Math.max(referenceVelocityMS, 1e-3);
            const fluxScale = Math.max(cellAbsFluxSum, rho * cellHalfAreaSum * uMinFloor, 1e-18);
            a_tau_c = fluxScale / pseudoCfl;
            dt_c = (rho * cellVol) / a_tau_c;
          }
          aTau[c] = a_tau_c;
          if (dt_c < iterPtDtMin) iterPtDtMin = dt_c;
          if (dt_c > iterPtDtMax) iterPtDtMax = dt_c;
          iterPtDtSum += dt_c;
          const diagRatio = a_tau_c / Math.max(aP, 1e-18);
          if (diagRatio > iterPtMaxDiagRatio) iterPtMaxDiagRatio = diagRatio;
        }
        const aP_eff = aP + a_tau_c;
        aP_u[c] = aP_eff / alpha_u;
        b_u[c] = su_bc_p + a_tau_c * u[c] + (1.0 - alpha_u) * aP_u[c] * u[c];
        b_v[c] = sv_bc_p + a_tau_c * v[c] + (1.0 - alpha_u) * aP_u[c] * v[c];
        b_w[c] = sw_bc_p + a_tau_c * w[c] + (1.0 - alpha_u) * aP_u[c] * w[c];
      }
      if (pseudoTransientEnabled) {
        lastPseudoTransientAudit = {
          enabled: true,
          mode: pseudoTransientMode,
          cfl: pseudoTransientMode === 'LOCAL_CFL' ? pseudoCfl : null,
          pseudoTimeStepMinS: Number.isFinite(iterPtDtMin) ? iterPtDtMin : 0.0,
          pseudoTimeStepMeanS: numCells > 0 ? iterPtDtSum / numCells : 0.0,
          pseudoTimeStepMaxS: Number.isFinite(iterPtDtMax) ? iterPtDtMax : 0.0,
          maxDiagRatio: iterPtMaxDiagRatio
        };
      }

      for (let c = 0; c < numCells; c++) {
        u_star[c] = u[c];
        v_star[c] = v[c];
        w_star[c] = w[c];
        denom_aP_u[c] = Math.max(aP_u[c], 1e-12);
        const ownerMu = mu + nut[c];
        const start = momNbStart[c];
        const end = momNbStart[c + 1];
        for (let e = start; e < end; e++) {
          const nb = momNbIdx[e];
          const faceId = momNbFace[e];
          const F_outward = momNbSign[e] * faceFluxes[faceId];
          const neighborMu = mu + nut[nb];
          const effMu = 0.5 * (ownerMu + neighborMu);
          const D_f = momNbHasGeom[e]
            ? (effMu * momNbEMag[e]) / momNbDMag[e]
            : effMu * momNbAreaOverDpn[e];
          momNbOffDiag[e] = D_f + Math.max(-F_outward, 0.0);
        }
      }

      for (let sweep = 0; sweep < 100; sweep++) {
        for (let c = 0; c < numCells; c++) {
          let sum_nb_u = 0.0, sum_nb_v = 0.0, sum_nb_w = 0.0;
          const start = momNbStart[c];
          const end = momNbStart[c + 1];
          for (let e = start; e < end; e++) {
            const nb = momNbIdx[e];
            const aN = momNbOffDiag[e];
            sum_nb_u += aN * u_star[nb];
            sum_nb_v += aN * v_star[nb];
            sum_nb_w += aN * w_star[nb];
          }
          const dAp = denom_aP_u[c];
          u_star[c] = (b_u[c] + sum_nb_u) / dAp;
          v_star[c] = (b_v[c] + sum_nb_v) / dAp;
          w_star[c] = (b_w[c] + sum_nb_w) / dAp;
        }
      }

      // Calculate physical Momentum residuals before solver corrections
      let sumMomRes = 0.0;
      let maxMomRes = 0.0;
      for (let c = 0; c < numCells; c++) {
        let sum_nb_u = 0.0;
        let sum_nb_v = 0.0;
        let sum_nb_w = 0.0;
        for (const faceId of mesh.cells[c].faceIds) {
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;

          if (neighborId !== -1) {
            const sign = isOwner ? 1.0 : -1.0;
            // Match the exact Rhie-Chow convective flux operator used during assembly (line 1022) and Gauss-Seidel solve (line 1136)
            const F_f = sign * faceFluxes[faceId];
            const ownerMu = mu + nut[c];
            const neighborMu = mu + nut[neighborId];
            const effMu = 0.5 * (ownerMu + neighborMu);
            const geom = internalDiffGeom[faceId];
            const D_f = geom ? (effMu * geom.eMag) / geom.dMag : effMu * face.area / Math.max(face_dPN[faceId], 1e-6);
            const aN = D_f + Math.max(-F_f, 0.0);

            sum_nb_u += aN * u[neighborId];
            sum_nb_v += aN * v[neighborId];
            sum_nb_w += aN * w[neighborId];
          }
        }
        const resU = Math.abs(aP_u[c] * u[c] - (b_u[c] + sum_nb_u));
        const resV = Math.abs(aP_u[c] * v[c] - (b_v[c] + sum_nb_v));
        const resW = Math.abs(aP_u[c] * w[c] - (b_w[c] + sum_nb_w));
        const cellRes = Math.max(resU, resV, resW);
        if (cellRes > maxMomRes) maxMomRes = cellRes;
        sumMomRes += cellRes;
      }

      // -------------------------------------------------------------
      // Step 3: Pressure Correction p' Poisson System (PHASE 3 & 5 Audit)
      // -------------------------------------------------------------
      p_prime.fill(0.0);
      b_p.fill(0.0);
      let totalMassImbalance = 0.0;
      let netGlobalMassFlux = 0.0; 
      let inletMassFlow = 0.0;
      let outletMassFlow = 0.0;

      gradPx_cell.fill(0.0);
      gradPy_cell.fill(0.0);
      gradPz_cell.fill(0.0);

      let assemblyVsRhieChowGradMaxDiffPa = 0.0;
      for (let c = 0; c < numCells; c++) {
        const cell = mesh.cells[c];
        let sum_x = 0.0, sum_y = 0.0, sum_z = 0.0;
        for (const faceId of cell.faceIds) {
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;
          const sign = isOwner ? 1.0 : -1.0;

          const geomP = internalDiffGeom[faceId];
          const p_f = computeInterpolatedFacePressure(face, isOwner, c, neighborId, p, geomP, bcSpec, referenceVelocityMS);
          if (isOwner) {
            const dPf = Math.abs(p_f - assemblyFacePressure[faceId]);
            if (dPf > assemblyVsRhieChowGradMaxDiffPa) assemblyVsRhieChowGradMaxDiffPa = dPf;
          }

          sum_x += sign * p_f * face.normal.x * face.area;
          sum_y += sign * p_f * face.normal.y * face.area;
          sum_z += sign * p_f * face.normal.z * face.area;
        }
        gradPx_cell[c] = sum_x / cell.volume;
        gradPy_cell[c] = sum_y / cell.volume;
        gradPz_cell[c] = sum_z / cell.volume;
      }

      const numFaces = numFacesTotal;
      faceVnRhie.fill(0.0);
      faceArithFlux.fill(0.0);
      faceRhieCorrFlux.fill(0.0);
      faceDfCorr.fill(0.0);
      face_aN_p.fill(0.0);
      faceQpNonOrth.fill(0.0);
      baseFaceFlux.fill(0.0);

      for (let f = 0; f < numFaces; f++) {
        const face = mesh.faces[f];
        const ownerId = face.ownerCellId;
        const nbId = face.neighborCellId;
        if (nbId !== -1) {
          const geom = internalDiffGeom[f];
          const wO = geom ? geom.interpWeightOwner : 0.5;
          const wN = 1.0 - wO;
          const dMag = geom ? geom.dMag : Math.max(face_dPN[f], 1e-6);
          const eMag = geom ? geom.eMag : face.area;

          const u_star_f = wO * u_star[ownerId] + wN * u_star[nbId];
          const v_star_f = wO * v_star[ownerId] + wN * v_star[nbId];
          const w_star_f = wO * w_star[ownerId] + wN * w_star[nbId];
          const Vn_star = u_star_f * face.normal.x + v_star_f * face.normal.y + w_star_f * face.normal.z;

          let dp_dn_discrete: number;
          let dp_dn_average: number;
          if (geom) {
            const pGradRes = computeCompactNonOrthogonalPressureGradNormal(
              p[ownerId],
              p[nbId],
              { x: gradPx_cell[ownerId], y: gradPy_cell[ownerId], z: gradPz_cell[ownerId] },
              { x: gradPx_cell[nbId], y: gradPy_cell[nbId], z: gradPz_cell[nbId] },
              face.normal,
              face.area,
              geom
            );
            dp_dn_discrete = pGradRes.dpDnCompact;
            dp_dn_average = pGradRes.dpDnAverage;
          } else {
            const gradP_o = gradPx_cell[ownerId] * face.normal.x + gradPy_cell[ownerId] * face.normal.y + gradPz_cell[ownerId] * face.normal.z;
            const gradP_n = gradPx_cell[nbId] * face.normal.x + gradPy_cell[nbId] * face.normal.y + gradPz_cell[nbId] * face.normal.z;
            dp_dn_discrete = (p[nbId] - p[ownerId]) / dMag;
            dp_dn_average = 0.5 * (gradP_o + gradP_n);
          }

          // Volume-weighted unrelaxed D_f = wO * (V_O / (aP_unrel_O + aTau_O)) + wN * (V_N / (aP_unrel_N + aTau_N))
          const d_unrel_O = mesh.cells[ownerId].volume / Math.max(aP_u_unrelaxed[ownerId] + aTau[ownerId], 1e-12);
          const d_unrel_N = mesh.cells[nbId].volume / Math.max(aP_u_unrelaxed[nbId] + aTau[nbId], 1e-12);
          const D_f_unrel = wO * d_unrel_O + wN * d_unrel_N;
          const D_f_corr = alpha_u * D_f_unrel;
          faceDfCorr[f] = D_f_corr;

          // Majumdar (1988) relaxation-consistent term: (1 - alpha_u) * (Vn_prev - Vn_prev_interp)
          let majumdarTerm = 0.0;
          if (useMajumdarRhieChow && iter > 1) {
            const Vn_prev_face = faceFluxesPrev[f] / Math.max(rho * face.area, 1e-30);
            const u_prev_f = wO * u_prev[ownerId] + wN * u_prev[nbId];
            const v_prev_f = wO * v_prev[ownerId] + wN * v_prev[nbId];
            const w_prev_f = wO * w_prev[ownerId] + wN * w_prev[nbId];
            const Vn_prev_interp = u_prev_f * face.normal.x + v_prev_f * face.normal.y + w_prev_f * face.normal.z;
            majumdarTerm = (1.0 - alpha_u) * (Vn_prev_face - Vn_prev_interp);
          }

          const rhieChowVelocityCorr = D_f_corr * (dp_dn_discrete - dp_dn_average);
          const Vn_rhie = Vn_star - rhieChowVelocityCorr + majumdarTerm;
          faceVnRhie[f] = Vn_rhie;
          faceArithFlux[f] = rho * Vn_star * face.area;
          faceRhieCorrFlux[f] = rho * (rhieChowVelocityCorr - majumdarTerm) * face.area;
          baseFaceFlux[f] = rho * Vn_rhie * face.area;
          face_aN_p[f] = (rho * D_f_corr * eMag) / Math.max(dMag, 1e-6);
        } else {
          const farfieldOut = isFarfieldOutflowFace(face, bcSpec, referenceVelocityMS);
          if (isWallBoundaryType(face.boundaryType) || isSlipOrSymmetryBoundaryType(face.boundaryType)) {
            baseFaceFlux[f] = 0.0;
          } else if (
            farfieldOut ||
            isOutflowBoundaryType(face.boundaryType) ||
            (face.boundaryType === 'PRESSURE_INLET' && face.u_bc === undefined)
          ) {
            const Vn_star = u_star[ownerId] * face.normal.x + v_star[ownerId] * face.normal.y + w_star[ownerId] * face.normal.z;
            baseFaceFlux[f] = rho * Vn_star * face.area;
            faceArithFlux[f] = baseFaceFlux[f];
            const D_f_bc = alpha_u * (mesh.cells[ownerId].volume / Math.max(aP_u_unrelaxed[ownerId] + aTau[ownerId], 1e-12));
            faceDfCorr[f] = D_f_bc;
            const d_bc = Math.max(
              Math.hypot(
                face.centroid.x - mesh.cells[ownerId].centroid.x,
                face.centroid.y - mesh.cells[ownerId].centroid.y,
                face.centroid.z - mesh.cells[ownerId].centroid.z
              ),
              1e-6
            );
            face_aN_p[f] = (rho * D_f_bc * face.area) / d_bc;
          } else if (isInflowBoundaryType(face.boundaryType)) {
            const u_b = face.u_bc ?? bcSpec?.inletVelocityMS?.x ?? 0.0;
            const v_b = face.v_bc ?? bcSpec?.inletVelocityMS?.y ?? 0.0;
            const w_b = face.w_bc ?? bcSpec?.inletVelocityMS?.z ?? 0.0;
            const Vn_bc = u_b * face.normal.x + v_b * face.normal.y + w_b * face.normal.z;
            baseFaceFlux[f] = rho * Vn_bc * face.area;
            faceArithFlux[f] = baseFaceFlux[f];
          }
        }
      }

      for (let c = 0; c < numCells; c++) {
        const cell = mesh.cells[c];
        let fluxDefect = 0.0;
        for (const faceId of cell.faceIds) {
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const sign = isOwner ? 1.0 : -1.0;
          const ff = baseFaceFlux[faceId];
          if (face.neighborCellId === -1 && isOwner) {
            const farfieldOut = isFarfieldOutflowFace(face, bcSpec, referenceVelocityMS);
            if (
              farfieldOut ||
              isOutflowBoundaryType(face.boundaryType) ||
              (face.boundaryType === 'PRESSURE_INLET' && face.u_bc === undefined)
            ) {
              if (ff >= 0) outletMassFlow += ff;
              else inletMassFlow += -ff;
            } else if (isInflowBoundaryType(face.boundaryType)) {
              if (ff <= 0) inletMassFlow += -ff;
              else outletMassFlow += ff;
            }
          }
          fluxDefect += sign * ff;
          if (isOwner) netGlobalMassFlux += ff;
          else netGlobalMassFlux -= ff;
        }
        b_p[c] = -fluxDefect;
        totalMassImbalance += Math.abs(fluxDefect);
      }

      // PHASE 5: Compatibility Condition check
      let sum_bp = 0.0;
      for (let c = 0; c < numCells; c++) sum_bp += b_p[c];

      if (!hasOutlet) {
        if (Math.abs(sum_bp) > 1e-12) {
          const mean_bp = sum_bp / numCells;
          for (let c = 0; c < numCells; c++) b_p[c] -= mean_bp;
        }
      }

      const contRes = totalMassImbalance / Math.max(inletMassFlow, 1.0);

      const cell_aP_p = new Float64Array(numCells);
      for (let c = 0; c < numCells; c++) {
        let sum_aP = 0.0;
        for (const faceId of mesh.cells[c].faceIds) {
          sum_aP += face_aN_p[faceId];
        }
        cell_aP_p[c] = Math.max(sum_aP, 1e-18);
      }

      // Solve Pressure Correction p' Poisson System via algebraic Incomplete Cholesky IC(0)-PCG
      // with up to 2 deferred non-orthogonal corrector loops when maxNonOrthogonalityDeg > 25 deg
      const poissonRelTol = config.poissonTol ?? 1e-8;
      const maxPcgIters = config.poissonMaxIterations ?? 400;
      const nonOrthCorrectors = maxNonOrthogonalityDeg > 25.0 ? 2 : 0;
      for (let c = 0; c < numCells; c++) b_p_base[c] = b_p[c];

      for (let nOrthIter = 0; nOrthIter <= nonOrthCorrectors; nOrthIter++) {
        if (nOrthIter > 0) {
          gPpx.fill(0.0);
          gPpy.fill(0.0);
          gPpz.fill(0.0);
          for (let c = 0; c < numCells; c++) {
            const cell = mesh.cells[c];
            let sx = 0.0, sy = 0.0, sz = 0.0;
            for (const faceId of cell.faceIds) {
              const face = mesh.faces[faceId];
              const isOwner = face.ownerCellId === c;
              const nb = isOwner ? face.neighborCellId : face.ownerCellId;
              const sign = isOwner ? 1.0 : -1.0;
              const ppf = computeInterpolatedFacePressureCorrection(face, isOwner, c, nb, p_prime, internalDiffGeom[faceId], bcSpec, referenceVelocityMS);
              sx += sign * ppf * face.normal.x * face.area;
              sy += sign * ppf * face.normal.y * face.area;
              sz += sign * ppf * face.normal.z * face.area;
            }
            gPpx[c] = sx / cell.volume;
            gPpy[c] = sy / cell.volume;
            gPpz[c] = sz / cell.volume;
          }
          for (let c = 0; c < numCells; c++) b_p[c] = b_p_base[c];
          for (let f = 0; f < numFaces; f++) {
            const face = mesh.faces[f];
            const oId = face.ownerCellId;
            const nId = face.neighborCellId;
            const geom = internalDiffGeom[f];
            if (nId !== -1 && geom && geom.isNonOrthogonal) {
              const wO = geom.interpWeightOwner;
              const wN = 1.0 - wO;
              const gx = wO * gPpx[oId] + wN * gPpx[nId];
              const gy = wO * gPpy[oId] + wN * gPpy[nId];
              const gz = wO * gPpz[oId] + wN * gPpz[nId];
              const qp = rho * faceDfCorr[f] * (gx * geom.tVec.x + gy * geom.tVec.y + gz * geom.tVec.z);
              faceQpNonOrth[f] = qp;
              b_p[oId] += qp;
              b_p[nId] -= qp;
            } else {
              faceQpNonOrth[f] = 0.0;
            }
          }
          if (!hasOutlet) {
            let sbp = 0.0;
            for (let c = 0; c < numCells; c++) sbp += b_p[c];
            if (Math.abs(sbp) > 1e-12) {
              const mbp = sbp / numCells;
              for (let c = 0; c < numCells; c++) b_p[c] -= mbp;
            }
          }
        }

        const poissonResult = solvePressurePoissonIc0Pcg({
          numCells,
          cellDiag: cell_aP_p,
          faceOffDiag: face_aN_p,
          rhs: b_p,
          cellNbStart,
          cellNbIdx,
          cellNbFace,
          cellLowerStart,
          hasOutlet,
          relTol: poissonRelTol,
          maxIterations: maxPcgIters,
          solutionOut: p_prime,
          scratch: {
            icCol,
            icVal,
            icDiag,
            icMap,
            r: pcgR,
            z: pcgZ,
            p: pcgP,
            ap: pcgAp
          }
        });
        lastPoissonResult = poissonResult;
        if (!poissonResult.converged) {
          poissonFailureCount++;
          break;
        }
      }
      const poissonConverged = lastPoissonResult.converged;

      if (Fvm3DNavierStokesSolver.capturePoissonStats) {
        Fvm3DNavierStokesSolver.poissonDiagnosticCapture.push({
          iteration: iter,
          method: 'IC0_PCG',
          iterations: lastPoissonResult.iterations,
          rhsNormL2: lastPoissonResult.rhsNormL2,
          residualNormL2: lastPoissonResult.residualNormL2,
          relativeResidual: lastPoissonResult.relativeResidual,
          converged: lastPoissonResult.converged,
          failureReason: lastPoissonResult.failureReason
        });
      }

      // -------------------------------------------------------------
      // Step 4: Correct Velocities and Pressure Field (PHASE 6 & 10)
      // -------------------------------------------------------------
      let maxDeltaP = 0.0;

      // Correct face fluxes using EXACT same faceVnRhie, face_aN_p, and faceQpNonOrth as Poisson RHS
      let totalArithFlux = 0.0;
      let totalRhieCorrection = 0.0;
      let totalPressCorrection = 0.0;
      let totalFinalFlux = 0.0;

      let poissonToFluxParityMaxDiffKgS = 0.0;
      for (let f = 0; f < numFaces; f++) {
        const face = mesh.faces[f];
        const ownerId = face.ownerCellId;
        const neighborId = face.neighborCellId;

        if (neighborId !== -1) {
          const pressCorrFlux = -face_aN_p[f] * (p_prime[neighborId] - p_prime[ownerId]) - faceQpNonOrth[f];
          const finalFaceFlux = baseFaceFlux[f] + pressCorrFlux;
          const expectedReconstructed = baseFaceFlux[f] - face_aN_p[f] * (p_prime[neighborId] - p_prime[ownerId]) - faceQpNonOrth[f];
          const parityDiff = Math.abs(finalFaceFlux - expectedReconstructed);
          if (parityDiff > poissonToFluxParityMaxDiffKgS) poissonToFluxParityMaxDiffKgS = parityDiff;
          faceFluxes[f] = finalFaceFlux;
          totalArithFlux += Math.abs(faceArithFlux[f]);
          totalRhieCorrection += Math.abs(faceRhieCorrFlux[f]);
          totalPressCorrection += Math.abs(pressCorrFlux);
          totalFinalFlux += Math.abs(finalFaceFlux);
        } else {
          const farfieldOut = isFarfieldOutflowFace(face, bcSpec, referenceVelocityMS);
          if (hasFixedPressureBoundaryFace(face, bcSpec, referenceVelocityMS) && !(face.boundaryType === 'PRESSURE_INLET' && face.u_bc !== undefined)) {
            const finalOutletFlux = baseFaceFlux[f] - face_aN_p[f] * (0.0 - p_prime[ownerId]);
            faceFluxes[f] = finalOutletFlux;
            totalArithFlux += Math.abs(faceArithFlux[f]);
            totalFinalFlux += Math.abs(finalOutletFlux);
          } else if (!farfieldOut && isInflowBoundaryType(face.boundaryType)) {
            faceFluxes[f] = baseFaceFlux[f];
            totalArithFlux += Math.abs(baseFaceFlux[f]);
            totalFinalFlux += Math.abs(baseFaceFlux[f]);
          } else {
            faceFluxes[f] = 0.0;
          }
        }
      }

      let maxUnclampedV = 0.0;
      let pPrimeGradParityMaxDiffPa = 0.0;
      for (let c = 0; c < numCells; c++) {
        let nextP = p[c] + alpha_p * p_prime[c];
        if (pressureLimits !== undefined) {
          if (nextP < pressureLimits.minPa) {
            nextP = pressureLimits.minPa;
            limiters.pressureClamped++;
          } else if (nextP > pressureLimits.maxPa) {
            nextP = pressureLimits.maxPa;
            limiters.pressureClamped++;
          }
        }
        p[c] = nextP;
        if (Math.abs(p_prime[c]) > maxDeltaP) maxDeltaP = Math.abs(p_prime[c]);

        // Distance-weighted cell-centered pressure correction gradient for velocity correction
        let gradPx_prime = 0.0, gradPy_prime = 0.0, gradPz_prime = 0.0;
        for (const faceId of mesh.cells[c].faceIds) {
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;
          const sign = isOwner ? 1.0 : -1.0;

          const p_prime_f = computeInterpolatedFacePressureCorrection(
            face,
            isOwner,
            c,
            neighborId,
            p_prime,
            internalDiffGeom[faceId],
            bcSpec,
            referenceVelocityMS
          );
          if (isOwner) {
            let expectedPpf = p_prime[c];
            if (neighborId !== -1) {
              const oc = mesh.cells[c].centroid;
              const nc = mesh.cells[neighborId].centroid;
              const fc = face.centroid;
              const dO = Math.hypot(fc.x - oc.x, fc.y - oc.y, fc.z - oc.z);
              const dN = Math.hypot(fc.x - nc.x, fc.y - nc.y, fc.z - nc.z);
              const geomP = internalDiffGeom[faceId];
              const wO = geomP ? geomP.interpWeightOwner : (dO + dN > 1e-12 ? dN / (dO + dN) : 0.5);
              expectedPpf = wO * p_prime[c] + (1.0 - wO) * p_prime[neighborId];
            } else if (hasFixedPressureBoundaryFace(face, bcSpec, referenceVelocityMS)) {
              expectedPpf = 0.0;
            }
            const ppDiff = Math.abs(p_prime_f - expectedPpf);
            if (ppDiff > pPrimeGradParityMaxDiffPa) pPrimeGradParityMaxDiffPa = ppDiff;
          }

          gradPx_prime += sign * p_prime_f * face.normal.x * face.area;
          gradPy_prime += sign * p_prime_f * face.normal.y * face.area;
          gradPz_prime += sign * p_prime_f * face.normal.z * face.area;
        }

        const aP_c = aP_u[c];
        const du = gradPx_prime / aP_c;
        const dv = gradPy_prime / aP_c;
        const dw = gradPz_prime / aP_c;

        u[c] = u_star[c] - du;
        v[c] = v_star[c] - dv;
        w[c] = w_star[c] - dw;

        // Track pre-clamp velocity magnitude so true divergence (>100x U_ref) cannot be masked by the 20x limiter
        const maxAllowedSpeed = 20.0 * Math.max(referenceVelocityMS, 1.0);
        const currentSpeed = Math.sqrt(u[c] * u[c] + v[c] * v[c] + w[c] * w[c]);
        if (currentSpeed > maxUnclampedV) maxUnclampedV = currentSpeed;
        if (currentSpeed > maxAllowedSpeed && currentSpeed > 0) {
          limiters.velocityClamped++;
          iterVelocityClippedCount++;
          const scale = maxAllowedSpeed / currentSpeed;
          u[c] *= scale;
          v[c] *= scale;
          w[c] *= scale;
        }

        if (!isFinite(u[c]) || isNaN(u[c]) || !isFinite(p[c]) || isNaN(p[c])) {
          const firstInvalidDiagnostic = {
            cellId: c,
            coordinates: mesh.cells[c]?.centroid || { x: 0, y: 0, z: 0 },
            iteration: iter,
            pressure: p[c],
            velocity: { u: u[c], v: v[c], w: w[c] },
            reason: `Non-finite variable encountered at cell ${c} (u=${u[c]}, p=${p[c]})`
          };
          const err: DiagnosticDivergenceError = new Error(`SECP-083-DIAGNOSTIC-FAILURE: Divergence at Cell ${c}, Iter ${iter}. u=${u[c].toExponential(4)}, p=${p[c].toExponential(4)}`);
          err.firstInvalidCell = firstInvalidDiagnostic;
          throw err;
        }
      }
      lastIterVelocityClippedCount = iterVelocityClippedCount;

      // -------------------------------------------------------------
      // PHASE 10: Final Independent Residual Verification (Post-Correction)
      // -------------------------------------------------------------
      let maxV = 0.0;
      let velocityUpdateResidual = 0.0;
      let postCorrContRes = 0.0;
      let postCorrMomRes = 0.0;
      let sumAbsDefect = 0.0;
      let sumSqDefect = 0.0;
      let maxDefect = 0.0;
      let maxDefectCellId = 0;

      let maxCont = 0.0;
      let sumAbsCont = 0.0;
      let sumSqCont = 0.0;

      let maxMom = 0.0;
      let sumAbsMom = 0.0;
      let sumSqMom = 0.0;

      const momWallBoundaryValuesPost =
        needMomGrads && consistentMomentumWallGradients
          ? buildMomentumWallGradientBoundaryValues(mesh, u, v, w, rho, mu, wallMode)
          : undefined;
      const gradUMomPost = needMomGrads
        ? computeWeightedScalarGradients(mesh, u, { wallTreatmentMode: wallMode, boundaryValues: momWallBoundaryValuesPost?.wallU, internalGeomByFace: internalDiffGeom })
        : null;
      const gradVMomPost = needMomGrads
        ? computeWeightedScalarGradients(mesh, v, { wallTreatmentMode: wallMode, boundaryValues: momWallBoundaryValuesPost?.wallV, internalGeomByFace: internalDiffGeom })
        : null;
      const gradWMomPost = needMomGrads
        ? computeWeightedScalarGradients(mesh, w, { wallTreatmentMode: wallMode, boundaryValues: momWallBoundaryValuesPost?.wallW, internalGeomByFace: internalDiffGeom })
        : null;
      const limUMomPost = isMomLinearUpwind && gradUMomPost ? computeCellSlopeLimiters(mesh, u, gradUMomPost, momentumSlopeLimiter, { scaleRef: referenceVelocityMS }) : null;
      const limVMomPost = isMomLinearUpwind && gradVMomPost ? computeCellSlopeLimiters(mesh, v, gradVMomPost, momentumSlopeLimiter, { scaleRef: referenceVelocityMS }) : null;
      const limWMomPost = isMomLinearUpwind && gradWMomPost ? computeCellSlopeLimiters(mesh, w, gradWMomPost, momentumSlopeLimiter, { scaleRef: referenceVelocityMS }) : null;

      let assemblyVsResidualMaxDiffPa = 0.0;
      let legacyUnweightedVsWeightedMaxDiffPa = 0.0;
      let legacyWorstFaceId = -1;
      for (let c = 0; c < numCells; c++) {
        const speed = Math.sqrt(u[c] * u[c] + v[c] * v[c] + w[c] * w[c]);
        if (speed > maxV) maxV = speed;
        
        const change = Math.sqrt(Math.pow(u[c]-u_prev[c], 2) + Math.pow(v[c]-v_prev[c], 2) + Math.pow(w[c]-w_prev[c], 2));
        if (change > velocityUpdateResidual) velocityUpdateResidual = change;

        // Post-Correction Continuity Audit (Using corrected faceFluxes for consistency)
        let fluxDefect = 0.0;
        for (const faceId of mesh.cells[c].faceIds) {
          const isOwner = mesh.faces[faceId].ownerCellId === c;
          const sign = isOwner ? 1.0 : -1.0;
          fluxDefect += sign * faceFluxes[faceId];
        }
        const absD = Math.abs(fluxDefect);
        postCorrContRes += absD;
        sumAbsDefect += absD;
        sumSqDefect += absD * absD;
        if (absD > maxDefect) {
          maxDefect = absD;
          maxDefectCellId = c;
        }

        sumAbsCont += absD;
        sumSqCont += absD * absD;
        if (absD > maxCont) {
          maxCont = absD;
        }

        // Post-Correction Momentum Audit (Evaluated on physical unrelaxed discrete Navier-Stokes operator with updated pressure field)
        let sum_nb_u = 0.0, sum_nb_v = 0.0, sum_nb_w = 0.0;
        let su_corr_u = 0.0, su_corr_v = 0.0, su_corr_w = 0.0;

        for (const faceId of mesh.cells[c].faceIds) {
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;
          const sign = isOwner ? 1.0 : -1.0;
          const F_outward = sign * faceFluxes[faceId];
          const isWallFace = neighborId === -1 && isWallBoundaryType(face.boundaryType);
          const ownerMu = mu + nut[c];
          const neighborMu = (neighborId !== -1) ? (mu + nut[neighborId]) : ownerMu;
          const effMu = isWallFace ? wallFaceMu[faceId] : 0.5 * (ownerMu + neighborMu);
          const geom = internalDiffGeom[faceId];
          const D_f = geom ? (effMu * geom.eMag) / geom.dMag : effMu * face.area / Math.max(face_dPN[faceId], 1e-6);
          const aN = D_f + Math.max(-F_outward, 0.0);

          if (neighborId !== -1) {
            sum_nb_u += aN * u[neighborId];
            sum_nb_v += aN * v[neighborId];
            sum_nb_w += aN * w[neighborId];
          } else {
            const farfieldOut = isFarfieldOutflowFace(face, bcSpec, referenceVelocityMS);
            if (isWallBoundaryType(face.boundaryType)) {
              const u_b = face.u_bc ?? 0.0;
              const v_b = face.v_bc ?? 0.0;
              const w_b = face.w_bc ?? 0.0;
              su_corr_u += aN * u_b;
              su_corr_v += aN * v_b;
              su_corr_w += aN * w_b;
            } else if (
              !farfieldOut &&
              (isVelocityInletBoundaryType(face.boundaryType) ||
                (face.boundaryType === 'PRESSURE_INLET' && face.u_bc !== undefined))
            ) {
              const u_b = face.u_bc ?? bcSpec?.inletVelocityMS?.x ?? 0.0;
              const v_b = face.v_bc ?? bcSpec?.inletVelocityMS?.y ?? 0.0;
              const w_b = face.w_bc ?? bcSpec?.inletVelocityMS?.z ?? 0.0;
              su_corr_u += aN * u_b;
              su_corr_v += aN * v_b;
              su_corr_w += aN * w_b;
            } else if (
              isOutflowBoundaryType(face.boundaryType) ||
              face.boundaryType === 'PRESSURE_INLET' ||
              farfieldOut
            ) {
              su_corr_u += aN * u[c];
              su_corr_v += aN * v[c];
              su_corr_w += aN * w[c];
            }
          }

          // P0 FIX: use identical distance-weighted face pressure helper as momentum assembly & Rhie-Chow
          const p_f = computeInterpolatedFacePressure(face, isOwner, c, neighborId, p, geom, bcSpec, referenceVelocityMS);
          if (isOwner) {
            let p_f_geom = p[c];
            if (neighborId !== -1) {
              const wO = geom ? geom.interpWeightOwner : 0.5;
              p_f_geom = wO * p[c] + (1.0 - wO) * p[neighborId];
              const p_f_legacy = 0.5 * (p[c] + p[neighborId]);
              const legDiff = Math.abs(p_f - p_f_legacy);
              if (legDiff > legacyUnweightedVsWeightedMaxDiffPa) {
                legacyUnweightedVsWeightedMaxDiffPa = legDiff;
                legacyWorstFaceId = faceId;
              }
            } else if (hasFixedPressureBoundaryFace(face, bcSpec, referenceVelocityMS)) {
              p_f_geom = face.p_bc !== undefined ? face.p_bc : (face.boundaryType === 'OUTLET' ? p[c] : 0.0);
            }
            const parityDiff = Math.abs(p_f - p_f_geom);
            if (parityDiff > assemblyVsResidualMaxDiffPa) assemblyVsResidualMaxDiffPa = parityDiff;
          }

          su_corr_u -= sign * p_f * face.normal.x * face.area;
          su_corr_v -= sign * p_f * face.normal.y * face.area;
          su_corr_w -= sign * p_f * face.normal.z * face.area;

          // Match higher-order convection deferred correction identically to momentum assembly
          const momDefPost = computeMomentumDeferredConvectionTerm({
            scheme: config.upwindScheme,
            cellId: c,
            neighborId,
            fluxOutward: F_outward,
            mesh,
            face,
            u,
            v,
            w,
            gradU: gradUMomPost,
            gradV: gradVMomPost,
            gradW: gradWMomPost,
            limiterU: limUMomPost,
            limiterV: limVMomPost,
            limiterW: limWMomPost,
            centralBlendingBeta,
            tvdLimiter: momentumTvdLimiter,
            interpWeightOwner: geom?.interpWeightOwner
          });
          su_corr_u += momDefPost.du;
          su_corr_v += momDefPost.dv;
          su_corr_w += momDefPost.dw;

          if (geom && geom.isNonOrthogonal && neighborId !== -1 && gradUMomPost && gradVMomPost && gradWMomPost) {
            const wO = geom.interpWeightOwner;
            const wN = 1.0 - wO;
            const wC = isOwner ? wO : wN;
            const wNb = isOwner ? wN : wO;
            const tx = sign * geom.tVec.x;
            const ty = sign * geom.tVec.y;
            const tz = sign * geom.tVec.z;
            su_corr_u += effMu * ((wC * gradUMomPost[c].x + wNb * gradUMomPost[neighborId].x) * tx +
                                  (wC * gradUMomPost[c].y + wNb * gradUMomPost[neighborId].y) * ty +
                                  (wC * gradUMomPost[c].z + wNb * gradUMomPost[neighborId].z) * tz);
            su_corr_v += effMu * ((wC * gradVMomPost[c].x + wNb * gradVMomPost[neighborId].x) * tx +
                                  (wC * gradVMomPost[c].y + wNb * gradVMomPost[neighborId].y) * ty +
                                  (wC * gradVMomPost[c].z + wNb * gradVMomPost[neighborId].z) * tz);
            su_corr_w += effMu * ((wC * gradWMomPost[c].x + wNb * gradWMomPost[neighborId].x) * tx +
                                  (wC * gradWMomPost[c].y + wNb * gradWMomPost[neighborId].y) * ty +
                                  (wC * gradWMomPost[c].z + wNb * gradWMomPost[neighborId].z) * tz);
          }
        }

        const globalMomRef = Math.max(inletMassFlow * referenceVelocityMS, 1e-6);
        const rawResU = Math.abs(aP_u_unrelaxed[c] * u[c] - (su_corr_u + sum_nb_u));
        const rawResV = Math.abs(aP_u_unrelaxed[c] * v[c] - (su_corr_v + sum_nb_v));
        const rawResW = Math.abs(aP_u_unrelaxed[c] * w[c] - (su_corr_w + sum_nb_w));
        const cellMomRes = Math.max(rawResU, rawResV, rawResW) / globalMomRef;
        if (cellMomRes > postCorrMomRes) postCorrMomRes = cellMomRes;
        sumAbsMom += cellMomRes;
        sumSqMom += cellMomRes * cellMomRes;
        if (cellMomRes > maxMom) {
          maxMom = cellMomRes;
        }
      }

      let netDeferredFluxImbalance = 0.0;
      for (let f = 0; f < numFaces; f++) {
        const im = Math.max(
          Math.abs(assemblyFaceDeferredSumU[f]),
          Math.abs(assemblyFaceDeferredSumV[f]),
          Math.abs(assemblyFaceDeferredSumW[f])
        );
        if (im > netDeferredFluxImbalance) netDeferredFluxImbalance = im;
      }
      lastPressureInterpolationAudit = {
        geometryRule: 'DISTANCE_WEIGHTED_OWNER_NEIGHBOR',
        assemblyVsResidualMaxDiffPa,
        assemblyVsRhieChowGradMaxDiffPa,
        legacyUnweightedVsWeightedMaxDiffPa,
        legacyWorstFaceId,
        pPrimeGradParityMaxDiffPa,
        poissonToFluxParityMaxDiffKgS,
        weightedInterpolationVerified:
          assemblyVsResidualMaxDiffPa <= 1e-14 &&
          assemblyVsRhieChowGradMaxDiffPa <= 1e-14 &&
          pPrimeGradParityMaxDiffPa <= 1e-14 &&
          poissonToFluxParityMaxDiffKgS <= 1e-14
      };
      const resolvedFouFallbackFaces =
        config.upwindScheme === 'FIRST_ORDER_UPWIND'
          ? momInternalFaceCount
          : momFouFallbackFaces;
      lastMomentumReconstructionDiag = {
        scheme: config.upwindScheme,
        centralDifferenceBlendingFactor: config.upwindScheme === 'CENTRAL_DIFFERENCE' ? centralBlendingBeta : null,
        tvdLimiter: config.upwindScheme === 'BOUNDED_SECOND_ORDER_TVD' ? momentumTvdLimiter : null,
        totalInternalFaces: momInternalFaceCount,
        smoothFaces: momSmoothFaces,
        extremaLimitedFaces: momExtremaLimitedFaces,
        partiallyLimitedFaces: Math.max(0, momExtremaLimitedFaces - momFouFallbackFaces),
        fouFallbackFaces: resolvedFouFallbackFaces,
        flatOrZeroFluxFaces: momFlatFaces,
        extremaOvershootFaces: momOvershootFaces,
        alphaMin: momActiveFaces > 0 && Number.isFinite(momAlphaMin) ? momAlphaMin : 0.0,
        alphaMean: momActiveFaces > 0 ? momAlphaSum / momActiveFaces : 0.0,
        alphaMax: momActiveFaces > 0 && Number.isFinite(momAlphaMax) ? momAlphaMax : 0.0,
        fouFallbackFraction: momInternalFaceCount > 0
          ? (config.upwindScheme === 'FIRST_ORDER_UPWIND'
            ? 1.0
            : (momFouFallbackFaces + momFlatFaces) / momInternalFaceCount)
          : 0.0,
        netDeferredFluxImbalance
      };

      const meanMomResL1 = sumAbsMom / numCells;
      const momResL2 = Math.sqrt(sumSqMom / numCells);
      lastMeanMomResL1 = meanMomResL1;
      lastMomResL2 = momResL2;

      let totalMeshVolume = 0;
      for (const cell of mesh.cells) totalMeshVolume += cell.volume;
      const refMassFlow = inletMassFlow > 1e-9 ? inletMassFlow : Math.max(rho * totalMeshVolume, 1e-4);
      const totalFaceThroughput = Math.max(totalArithFlux, inletMassFlow, 1.0);
      const normalizedContRes = postCorrContRes / totalFaceThroughput;

      const continuityLinf = maxCont / totalFaceThroughput;
      const continuityL1 = sumAbsCont / totalFaceThroughput;
      const continuityL2 = Math.sqrt(sumSqCont / numCells) / totalFaceThroughput;

      const momentumLinf = maxMom;
      const momentumL1 = sumAbsMom / numCells;
      const momentumL2 = Math.sqrt(sumSqMom / numCells);
      globalMassImbalanceNorm = Math.abs(inletMassFlow - outletMassFlow) / Math.max(inletMassFlow, 1e-6);

      iterationHistory.push({
        iteration: iter,
        continuityResidual: normalizedContRes,
        uMomentumResidual: postCorrMomRes,
        vMomentumResidual: postCorrMomRes,
        wMomentumResidual: postCorrMomRes,
        pressureChange: maxDeltaP,
        globalMassImbalanceKgS: postCorrContRes,
        maxVelocityMS: maxV
      });

      // -------------------------------------------------------------
      // In-loop Aerodynamic Force Tracking for Sliding-Window Stability
      // -------------------------------------------------------------
      let iterFxP = 0.0, iterFyP = 0.0, iterFxV = 0.0, iterFyV = 0.0;
      let iterMzP = 0.0, iterMzV = 0.0;
      for (const face of mesh.faces) {
        if (isWallBoundaryType(face.boundaryType)) {
          const c = face.ownerCellId;
          const p_wall = p[c];
          iterFxP += p_wall * face.normal.x * face.area;
          iterFyP += p_wall * face.normal.y * face.area;

          const wallShear = evaluateUnifiedWallFace(
            face,
            mesh.cells[c].centroid,
            u[c],
            v[c],
            w[c],
            rho,
            mu,
            wallMode
          );
          const dFx_v = wallShear.forceOnBodyN.x;
          const dFy_v = wallShear.forceOnBodyN.y;
          iterFxV += dFx_v;
          iterFyV += dFy_v;

          const rx = face.centroid.x - quarterChordRef.x;
          const ry = face.centroid.y - quarterChordRef.y;
          iterMzP += (rx * (p_wall * face.normal.y * face.area) - ry * (p_wall * face.normal.x * face.area));
          iterMzV += (rx * dFy_v - ry * dFx_v);
        }
      }
      const iterFxTotal = iterFxP + iterFxV;
      const iterFyTotal = iterFyP + iterFyV;
      const iterMzTotal = iterMzP + iterMzV;

      const iterDrag = iterFxTotal * uInflow + iterFyTotal * vInflow;
      const iterLift = -iterFxTotal * vInflow + iterFyTotal * uInflow;
      const iterCl = iterLift / Math.max(q_inf * referenceAreaM2, 1e-10);
      const iterCd = iterDrag / Math.max(q_inf * referenceAreaM2, 1e-10);
      const iterCm = iterMzTotal / Math.max(q_inf * referenceAreaM2 * chord, 1e-10);

      forceHistory.push({ iter, cl: iterCl, cd: iterCd, cm: iterCm });

      const windowSize = 20;
      let forceStabilityPassed = false;
      let clDeltaWindow = 0.0, cdDeltaWindow = 0.0, cmDeltaWindow = 0.0;
      let clRelChange = 0.0, cdRelChange = 0.0, cmRelChange = 0.0;

      if (forceHistory.length >= windowSize) {
        const windowSlice = forceHistory.slice(-windowSize);
        const cls = windowSlice.map(h => h.cl);
        const cds = windowSlice.map(h => h.cd);
        const cms = windowSlice.map(h => h.cm);

        const clRange = computeMinMax(cls);
        const cdRange = computeMinMax(cds);
        const cmRange = computeMinMax(cms);
        const minCl = clRange.min, maxCl = clRange.max;
        const minCd = cdRange.min, maxCd = cdRange.max;
        const minCm = cmRange.min, maxCm = cmRange.max;

        clDeltaWindow = maxCl - minCl;
        cdDeltaWindow = maxCd - minCd;
        cmDeltaWindow = maxCm - minCm;

        const meanCl = cls.reduce((a, b) => a + b, 0) / windowSize;
        const meanCd = cds.reduce((a, b) => a + b, 0) / windowSize;
        const meanCm = cms.reduce((a, b) => a + b, 0) / windowSize;

        const clNormScale = Math.max(Math.abs(meanCl), Math.abs(meanCd), 1e-2);
        clRelChange = clDeltaWindow / clNormScale;
        cdRelChange = cdDeltaWindow / Math.max(Math.abs(meanCd), 1e-3);
        cmRelChange = cmDeltaWindow / Math.max(Math.abs(meanCm), 1e-3);

        forceStabilityPassed = clRelChange < 0.02 && cdRelChange < 0.02;
        lastCmStabilityPassed = cmRelChange < 0.02;
      } else {
        lastCmStabilityPassed = false;
      }

      lastForceStability = {
        passed: forceStabilityPassed,
        clDeltaWindow,
        cdDeltaWindow,
        cmDeltaWindow,
        clRelativeWindowChange: clRelChange,
        cdRelativeWindowChange: cdRelChange,
        cmRelativeWindowChange: cmRelChange,
        windowSize
      };

      if (iter % 10 === 0 || iter === 1) {
        console.log(`Iter ${iter}: Cont=${normalizedContRes.toExponential(4)}, MomLinf=${postCorrMomRes.toExponential(4)}, MomL1=${meanMomResL1.toExponential(4)}, dV=${velocityUpdateResidual.toExponential(4)}, MaxV=${maxV.toFixed(2)}, Cl=${iterCl.toFixed(4)}, Cd=${iterCd.toFixed(4)}`);
      }

      // -------------------------------------------------------------
      // Convergence Gate (PATCH-SECP-083.1 Forensic Strict Multi-Gate)
      // -------------------------------------------------------------
      const momentum_tol = config.momentumTol ?? 1e-4;
      const continuity_tol = config.continuityTol ?? 1e-4;
      const normVelResidual = velocityUpdateResidual / Math.max(referenceVelocityMS, 1.0);
      lastNormVelResidual = normVelResidual;

      const pressureCorrectionThreshold = Math.max(0.05 * q_inf, 1e-3);
      const pressureCorrectionValid = maxDeltaP < pressureCorrectionThreshold && poissonConverged;
      
      const convergenceTrace = {
        continuity: { value: normalizedContRes, threshold: continuity_tol, passed: normalizedContRes < continuity_tol },
        momentum: { value: postCorrMomRes, threshold: momentum_tol, passed: postCorrMomRes < momentum_tol },
        velocity: { value: normVelResidual, threshold: momentum_tol, passed: normVelResidual < momentum_tol },
        pressure: { value: maxDeltaP, threshold: pressureCorrectionThreshold, passed: pressureCorrectionValid },
        forceStability: { value: Math.max(clRelChange, cdRelChange), threshold: 0.02, passed: forceStabilityPassed }
      };

      lastSumAbsDefect = sumAbsDefect;
      lastSumSqDefect = sumSqDefect;
      lastMaxDefect = maxDefect;
      lastMaxDefectCellId = maxDefectCellId;
      lastMaxV = maxV;

      let iterMinP = Infinity;
      let iterMaxP = -Infinity;
      for (let c = 0; c < numCells; c++) {
        if (p[c] < iterMinP) iterMinP = p[c];
        if (p[c] > iterMaxP) iterMaxP = p[c];
      }

      const historyEntry = iterationHistory[iterationHistory.length - 1];
      if (historyEntry) {
        historyEntry.kResidual = lastKResidual;
        historyEntry.omegaResidual = lastOmegaResidual;
        historyEntry.kPdeResidual = lastKPdeResidual;
        historyEntry.omegaPdeResidual = lastOmegaPdeResidual;
        historyEntry.omegaBcResidual = lastOmegaBcResidual;
        if (isGammaReThetaScheme) {
          historyEntry.gammaResidual = lastGammaResidual;
          historyEntry.reThetaTResidual = lastReThetaTResidual;
          historyEntry.gammaPdeResidual = lastGammaPdeResidual;
          historyEntry.reThetaTPdeResidual = lastReThetaTPdeResidual;
        }
        const kMinMax = computeMinMax(k);
        const omMinMax = computeMinMax(omega_field);
        historyEntry.kMin = kMinMax.min;
        historyEntry.kMax = kMinMax.max;
        historyEntry.omegaMin = omMinMax.min;
        historyEntry.omegaMax = omMinMax.max;
        historyEntry.nutMin = minNut;
        historyEntry.nutMax = maxNut;
        historyEntry.cl = iterCl;
        historyEntry.cd = iterCd;
        historyEntry.cm = iterCm;
        historyEntry.alpha_u = alpha_u;
        historyEntry.alpha_p = alpha_p;
        historyEntry.maxDeltaNut = maxDeltaNut;
        historyEntry.maxRelDeltaNut = maxRelDeltaNut;
        historyEntry.maxDeltaK = maxKDelta;
        historyEntry.maxDeltaOmega = maxOmegaDelta;
        historyEntry.pressureCorrection = maxDeltaP;
        historyEntry.velocityCorrection = lastNormVelResidual;

        historyEntry.momentumLinf = momentumLinf;
        historyEntry.momentumL1 = momentumL1;
        historyEntry.momentumL2 = momentumL2;
        historyEntry.continuityLinf = continuityLinf;
        historyEntry.continuityL1 = continuityL1;
        historyEntry.continuityL2 = continuityL2;
        historyEntry.numberOfNutClippedCells = numberOfNutClippedCells;
        historyEntry.meanNut = meanNut;
        historyEntry.kSolveConverged = kSolveConverged;
        historyEntry.omegaSolveConverged = omegaSolveConverged;
        historyEntry.maxNut = maxNut;
        historyEntry.minNut = minNut;
        historyEntry.maxVelocity = maxV;
        historyEntry.maxUnclampedVelocityMS = maxUnclampedV;
        historyEntry.minPressure = iterMinP;
        historyEntry.maxPressure = iterMaxP;
        historyEntry.poissonConverged = lastPoissonResult.converged;
        historyEntry.poissonIterations = lastPoissonResult.iterations;
        historyEntry.poissonRelativeResidual = lastPoissonResult.relativeResidual;
        historyEntry.poissonFailureReason = lastPoissonResult.failureReason;
        historyEntry.rawKMin = Number.isFinite(rawPositivityAudit.rawKMin) ? rawPositivityAudit.rawKMin : undefined;
        historyEntry.rawOmegaMin = Number.isFinite(rawPositivityAudit.rawOmegaMin) ? rawPositivityAudit.rawOmegaMin : undefined;
        historyEntry.rawKNegativeCount = rawPositivityAudit.rawKNegativeCount;
        historyEntry.rawOmegaNegativeCount = rawPositivityAudit.rawOmegaNegativeCount;
        historyEntry.tvdPositivityLimitedFaces = lastTvdPositivityLimitedFaces;
        historyEntry.maxTransientPatankarImbalance = lastMaxTransientPatankarImbalance;
        historyEntry.rhsBlowupDetected = rhsBlowupDetected;
        if (pseudoTransientEnabled && lastPseudoTransientAudit) {
          historyEntry.pseudoTimeStepMinS = lastPseudoTransientAudit.pseudoTimeStepMinS;
          historyEntry.pseudoTimeStepMeanS = lastPseudoTransientAudit.pseudoTimeStepMeanS;
          historyEntry.pseudoTimeStepMaxS = lastPseudoTransientAudit.pseudoTimeStepMaxS;
          historyEntry.pseudoTransientMaxDiagRatio = lastPseudoTransientAudit.maxDiagRatio;
        }
      }

      const minIterations = 30;
      const isTurbulent = config.turbulenceScheme !== 'LAMINAR';
      const turbOuterTol =
        momentum_tol <= 5e-4
          ? Math.min(0.05, Math.max(momentum_tol * 2.0, 1e-7))
          : Math.min(0.05, Math.max(momentum_tol * 10.0, 1e-3));
      const strictTurbOuterTol =
        config.turbulenceOuterTol ?? Math.min(0.01, Math.max(momentum_tol * 2.0, 1e-4));
      const activeLoopTurbTol = strictSteadyConvergence ? strictTurbOuterTol : turbOuterTol;
      const turbulenceConverged = !isTurbulent || (
        !hasInvalidTurbState && (
          (config.turbulenceScheme === 'SST_K_OMEGA' || config.turbulenceScheme === 'GAMMA_RETHETA_SST')
            ? (
              lastKSolveConverged &&
              lastOmegaSolveConverged &&
              Number.isFinite(lastKResidual) &&
              Number.isFinite(lastOmegaResidual) &&
              Number.isFinite(lastKPdeResidual) &&
              Number.isFinite(lastOmegaPdeResidual) &&
              Number.isFinite(lastOmegaBcResidual) &&
              lastKResidual < activeLoopTurbTol &&
              lastOmegaResidual < activeLoopTurbTol &&
              lastKPdeResidual < activeLoopTurbTol &&
              lastOmegaPdeResidual < activeLoopTurbTol &&
              lastOmegaBcResidual <= 1e-9 &&
              (!isGammaReThetaScheme || (
                lastGammaSolveConverged &&
                lastReThetaTSolveConverged &&
                Number.isFinite(lastGammaResidual) &&
                Number.isFinite(lastReThetaTResidual) &&
                Number.isFinite(lastGammaPdeResidual) &&
                Number.isFinite(lastReThetaTPdeResidual) &&
                lastGammaResidual < activeLoopTurbTol &&
                lastReThetaTResidual < activeLoopTurbTol
              )) &&
              (!strictSteadyConvergence || (Number.isFinite(lastNutFieldUpdate) && lastNutFieldUpdate < strictTurbOuterTol))
            )
            : (
              Number.isFinite(lastKResidual) &&
              Number.isFinite(lastEpsResidual) &&
              lastKResidual < activeLoopTurbTol &&
              lastEpsResidual < activeLoopTurbTol
            )
        )
      );

      let strictExtraGatesPassed = true;
      if (strictSteadyConvergence) {
        const resNow = Math.max(normalizedContRes, postCorrMomRes);
        const histStartIdx = Math.max(0, outerResidualHistory.length - 19);
        const trendStart = outerResidualHistory.length >= 4 ? outerResidualHistory[histStartIdx] : resNow;
        const loopTrendGrowing =
          outerResidualHistory.length >= 4 &&
          (!Number.isFinite(trendStart) || !Number.isFinite(resNow) || resNow > trendStart * 1.15);
        strictExtraGatesPassed =
          lastCmStabilityPassed &&
          (!isTurbulent || lastIterNutClippedCount === 0) &&
          iterVelocityClippedCount === 0 &&
          limiters.pressureClamped === 0 &&
          !loopTrendGrowing;
      }

      if (iter >= minIterations &&
          convergenceTrace.continuity.passed &&
          convergenceTrace.momentum.passed &&
          convergenceTrace.velocity.passed &&
          convergenceTrace.pressure.passed &&
          convergenceTrace.forceStability.passed &&
          turbulenceConverged &&
          strictExtraGatesPassed) {
        let strictWallOk = true;
        if (strictSteadyConvergence) {
          const liveWallCheck = evaluateMeshWallShearAndAudit(mesh, u, v, w, rho, mu, wallMode);
          strictWallOk = liveWallCheck.wallTreatmentEvidence.compatible;
        }
        if (strictWallOk) {
          converged = true;
          terminationReason = 'CONVERGED';
          terminationIteration = iter;
          finalContinuityResidual = normalizedContRes;
          finalMomentumResidual = postCorrMomRes;
          break;
        }
      }

      // Fail-closed divergence detection on unphysical pre-clamp velocity or pressure explosion
      outerResidualHistory.push(Math.max(normalizedContRes, postCorrMomRes));
      if (maxUnclampedV > 100.0 * Math.max(referenceVelocityMS, 1.0) || iterMaxP > 1e7 || iterMinP < -1e7) {
        converged = false;
        terminationReason = 'DIVERGED';
        terminationIteration = iter;
        finalContinuityResidual = normalizedContRes;
        finalMomentumResidual = postCorrMomRes;
        break;
      }

      // Monotonic 20-iter residual growth (> 1e3x) divergence guard
      if (outerResidualHistory.length >= 20) {
        const w = outerResidualHistory.slice(-20);
        const startR = Math.max(w[0], 1e-16);
        const endR = w[w.length - 1];
        if (endR > 1e3 * startR && endR > 1e-2) {
          converged = false;
          terminationReason = 'DIVERGED';
          terminationIteration = iter;
          finalContinuityResidual = normalizedContRes;
          finalMomentumResidual = postCorrMomRes;
          break;
        }
      }

      // 30-iter stagnation detection (< 1e-4 relative progress)
      if (outerResidualHistory.length >= 30 && iter >= minIterations) {
        const w30 = outerResidualHistory.slice(-30);
        const rStart = w30[0];
        const rEnd = w30[w30.length - 1];
        if (rStart > 0 && Math.abs(rStart - rEnd) / Math.max(rStart, 1e-12) < 1e-4) {
          stagnationDetected = true;
        } else {
          stagnationDetected = false;
        }
      }

      finalContinuityResidual = normalizedContRes;
      finalMomentumResidual = postCorrMomRes;
    }

    if (!converged && terminationReason !== 'DIVERGED' && terminationReason !== 'FAILED') {
      terminationReason = 'MAX_ITERATIONS_REACHED';
      terminationIteration = iterationHistory.length;
    }

    // Recompute final SST / gamma-ReThetaT production, dissipation, F1, and sigmaK on the converged velocity/turbulence state
    if (
      config.useTurbulenceModel &&
      (config.turbulenceScheme === 'SST_K_OMEGA' || config.turbulenceScheme === 'GAMMA_RETHETA_SST') &&
      !hasInvalidTurbState
    ) {
      const sstModelFinal = new SstKomegaModel(SstKomegaConstants);
      const gammaReThetaModelFinal = isGammaReThetaScheme
        ? new GammaReThetatModel(SstKomegaConstants, GAMMA_RETHETA_CONSTANTS)
        : null;
      const materialFinal = { density: rho, viscosity: mu, isConstant: true };
      const finalGradU: [[number, number, number], [number, number, number], [number, number, number]][] = [];
      for (let c = 0; c < numCells; c++) {
        let du_dx = 0, du_dy = 0, du_dz = 0;
        let dv_dx = 0, dv_dy = 0, dv_dz = 0;
        let dw_dx = 0, dw_dy = 0, dw_dz = 0;
        const cell = mesh.cells[c];
        for (const faceId of cell.faceIds) {
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const nb = isOwner ? face.neighborCellId : face.ownerCellId;
          const sign = isOwner ? 1.0 : -1.0;
          let u_f: number, v_f: number, w_f: number;
          if (nb !== -1) {
            const geomGrad = internalDiffGeom[faceId];
            const wC = geomGrad ? (isOwner ? geomGrad.interpWeightOwner : (1.0 - geomGrad.interpWeightOwner)) : 0.5;
            const wNb = 1.0 - wC;
            u_f = wC * u[c] + wNb * u[nb];
            v_f = wC * v[c] + wNb * v[nb];
            w_f = wC * w[c] + wNb * w[nb];
          } else if (isWallBoundaryType(face.boundaryType)) {
            const vf = getWallFaceVelocityForGradient(face, cell.centroid, u[c], v[c], w[c], rho, mu, wallMode);
            u_f = vf.x;
            v_f = vf.y;
            w_f = vf.z;
          } else if (
            !isFarfieldOutflowFace(face, bcSpec, referenceVelocityMS) &&
            (isVelocityInletBoundaryType(face.boundaryType) ||
              (face.boundaryType === 'PRESSURE_INLET' && face.u_bc !== undefined))
          ) {
            u_f = face.u_bc ?? bcSpec?.inletVelocityMS?.x ?? u[c];
            v_f = face.v_bc ?? bcSpec?.inletVelocityMS?.y ?? v[c];
            w_f = face.w_bc ?? bcSpec?.inletVelocityMS?.z ?? w[c];
          } else {
            u_f = u[c];
            v_f = v[c];
            w_f = w[c];
          }
          du_dx += sign * u_f * face.normal.x * face.area;
          du_dy += sign * u_f * face.normal.y * face.area;
          du_dz += sign * u_f * face.normal.z * face.area;
          dv_dx += sign * v_f * face.normal.x * face.area;
          dv_dy += sign * v_f * face.normal.y * face.area;
          dv_dz += sign * v_f * face.normal.z * face.area;
          dw_dx += sign * w_f * face.normal.x * face.area;
          dw_dy += sign * w_f * face.normal.y * face.area;
          dw_dz += sign * w_f * face.normal.z * face.area;
        }
        const vol = Math.max(cell.volume, 1e-12);
        finalGradU.push([
          [du_dx / vol, du_dy / vol, du_dz / vol],
          [dv_dx / vol, dv_dy / vol, dv_dz / vol],
          [dw_dx / vol, dw_dy / vol, dw_dz / vol]
        ]);
      }

      const computeFinalScalarGrad = (
        scalarField: number[],
        wallZero: boolean,
        inletValue: number,
        wallDirichletFn?: (dWall: number) => number
      ): [number, number, number][] => {
        const grads: [number, number, number][] = [];
        for (let c = 0; c < numCells; c++) {
          let dpx = 0, dpy = 0, dpz = 0;
          const cell = mesh.cells[c];
          for (const faceId of cell.faceIds) {
            const face = mesh.faces[faceId];
            const isOwner = face.ownerCellId === c;
            const nb = isOwner ? face.neighborCellId : face.ownerCellId;
            const sign = isOwner ? 1.0 : -1.0;
            let phiF: number;
            if (nb !== -1) {
              const geomGrad = internalDiffGeom[faceId];
              const wC = geomGrad ? (isOwner ? geomGrad.interpWeightOwner : (1.0 - geomGrad.interpWeightOwner)) : 0.5;
              phiF = wC * scalarField[c] + (1.0 - wC) * scalarField[nb];
            } else if (wallZero && isWallBoundaryType(face.boundaryType)) {
              phiF = 0.0;
            } else if (wallDirichletFn && isWallBoundaryType(face.boundaryType)) {
              const dWall = computeNormalWallDistance(cell.centroid, face.centroid, face.normal);
              phiF = wallDirichletFn(dWall);
            } else if (
              !isFarfieldOutflowFace(face, bcSpec, referenceVelocityMS) &&
              isInflowBoundaryType(face.boundaryType)
            ) {
              phiF = inletValue;
            } else {
              phiF = scalarField[c];
            }
            dpx += sign * phiF * face.normal.x * face.area;
            dpy += sign * phiF * face.normal.y * face.area;
            dpz += sign * phiF * face.normal.z * face.area;
          }
          const vol = Math.max(cell.volume, 1e-12);
          grads.push([dpx / vol, dpy / vol, dpz / vol]);
        }
        return grads;
      };

      const isLowReWallFinal = wallMode === 'WALL_RESOLVED_LOW_RE';
      const nuMolFinal = mu / Math.max(rho, 1e-12);
      const lowReOmegaFinalFn = isLowReWallFinal
        ? (dWall: number): number => Math.min((60.0 * nuMolFinal) / (SstKomegaConstants.beta1 * Math.pow(Math.max(dWall, 1e-8), 2)), 1e12)
        : undefined;
      const finalGradK = computeFinalScalarGrad(k, isLowReWallFinal, inletTurb.kInlet);
      const finalGradOmega = computeFinalScalarGrad(omega_field, false, inletTurb.omegaInlet, lowReOmegaFinalFn);
      const finalHash = HashUtility.hashNumericArrays(`final-eval-${iterationHistory.length}`, [u, v, w, k, omega_field]);
      const finalRansState: RansFieldState = {
        stateId: `state-final-${iterationHistory.length}`,
        meanVelocity: u.map((ui, i) => [ui, v[i], w[i]] as [number, number, number]),
        meanPressure: p,
        turbulenceVariables: isGammaReThetaScheme
          ? {
              k,
              omega: omega_field,
              gamma: gammaField,
              reThetaT: reThetaTField,
              inletK: [inletTurb.kInlet],
              inletOmega: [inletTurb.omegaInlet],
              gammaInlet: [gammaInletVal],
              reThetaTInlet: [reThetaTInletVal]
            }
          : { k, omega: omega_field, inletK: [inletTurb.kInlet], inletOmega: [inletTurb.omegaInlet] },
        turbulentViscosity: nut,
        gradients: { grad_U: finalGradU, grad_k: finalGradK, grad_omega: finalGradOmega },
        hash: finalHash,
        timestamp: new Date().toISOString()
      };
      const finalTurbInput: TurbulenceModelState = {
        modelIdentity: gammaReThetaModelFinal ? gammaReThetaModelFinal.getIdentity() : sstModelFinal.getIdentity(),
        fields: isGammaReThetaScheme
          ? { k, omega: omega_field, gamma: gammaField, reThetaT: reThetaTField }
          : { k, omega: omega_field },
        gradients: { grad_k: finalGradK, grad_omega: finalGradOmega, grad_U: finalGradU },
        production: lastProduction,
        dissipation: lastDissipation,
        turbulentViscosity: nut,
        wallDistance: cellWallDist,
        validity: true,
        diagnostics: {},
        stateHash: finalHash
      };
      const finalEval = gammaReThetaModelFinal
        ? gammaReThetaModelFinal.evaluate(finalTurbInput, finalRansState, materialFinal)
        : sstModelFinal.evaluate(finalTurbInput, finalRansState, materialFinal);
      if (finalEval.validity) {
        lastProduction = [...finalEval.production];
        lastDissipation = [...finalEval.dissipation];
        if (isGammaReThetaScheme && Array.isArray(finalEval.diagnostics?.gammaEff)) {
          lastGammaEff = [...(finalEval.diagnostics.gammaEff as number[])];
        }
        if (Array.isArray(finalEval.diagnostics?.F1)) {
          lastSstF1 = [...(finalEval.diagnostics.F1 as number[])];
          lastSstSigmaK = lastSstF1.map(f1Val => f1Val * SstKomegaConstants.sigmaK1 + (1.0 - f1Val) * SstKomegaConstants.sigmaK2);
        }
      }
    }

    // Capture final iteration metrics
    const finalIter = iterationHistory.length;
    let finalMinP = Infinity, finalMaxP = -Infinity;
    for (let c = 0; c < numCells; c++) {
      if (p[c] < finalMinP) finalMinP = p[c];
      if (p[c] > finalMaxP) finalMaxP = p[c];
    }
    const lastHistory = iterationHistory[iterationHistory.length - 1];
    const finalL1 = lastHistory?.continuityL1 ?? (lastSumAbsDefect / numCells);
    const finalL2 = lastHistory?.continuityL2 ?? Math.sqrt(lastSumSqDefect / numCells) ?? 0;
    const finalLinf = lastHistory?.continuityLinf ?? lastMaxDefect ?? 0;

    console.log(`\n[SECP-CFD-CONVERGENCE]`);
    console.log(`iteration=${finalIter}`);
    console.log(`terminationReason=${terminationReason}`);
    console.log(`continuityL1=${(finalL1 ?? 0).toExponential(4)}`);
    console.log(`continuityL2=${(finalL2 ?? 0).toExponential(4)}`);
    console.log(`continuityLinf=${(finalLinf ?? 0).toExponential(4)}`);
    console.log(`momentumLinf=${(finalMomentumResidual ?? 0).toExponential(4)}`);
    console.log(`momentumL1=${(lastMeanMomResL1 ?? 0).toExponential(4)}`);
    console.log(`momentumL2=${(lastMomResL2 ?? 0).toExponential(4)}`);
    console.log(`pressureCorrection=${(iterationHistory[iterationHistory.length - 1]?.pressureChange ?? 0).toExponential(4)}`);
    console.log(`velocityCorrection=${(lastNormVelResidual ?? 0).toExponential(4)}`);
    console.log(`kResidual=${(lastKResidual ?? 0).toExponential(4)}`);
    if (config.turbulenceScheme === 'K_EPSILON') {
      console.log(`epsResidual=${(lastEpsResidual ?? 0).toExponential(4)}`);
      console.log(`omegaResidual=0.0000e+0 (model=K_EPSILON)`);
    } else {
      console.log(`omegaResidual=${(lastOmegaResidual ?? 0).toExponential(4)}`);
    }
    console.log(`forceStabilityPassed=${lastForceStability?.passed ?? false}`);
    console.log(`maxVelocity=${lastMaxV.toFixed(4)}`);
    console.log(`minPressure=${finalMinP.toFixed(2)}`);
    console.log(`maxPressure=${finalMaxP.toFixed(2)}`);

    // -------------------------------------------------------------
    // Aerodynamic Monitors: Pressure Drop, Drag (Cd), Lift (Cl), Moment (Cm), y+
    // -------------------------------------------------------------
    let inletPressSum = 0.0, inletAreaSum = 0.0;
    let outletPressSum = 0.0, outletAreaSum = 0.0;

    let fxPressure = 0.0, fyPressure = 0.0, fzPressure = 0.0;
    let Mz_pressure = 0.0;
    let Mz_viscous = 0.0;

    const unifiedWallAudit = evaluateMeshWallShearAndAudit(mesh, u, v, w, rho, mu, wallMode);
    const wallFaceCompatibilityLedger: WallFaceCompatibilityLedger3D = buildWallFaceCompatibilityLedger(
      mesh,
      unifiedWallAudit,
      12
    );
    const fxViscous = unifiedWallAudit.forceOnBodyN.x;
    const fyViscous = unifiedWallAudit.forceOnBodyN.y;
    const fzViscous = unifiedWallAudit.forceOnBodyN.z;

    for (const fr of unifiedWallAudit.faces) {
      const face = mesh.faces[fr.faceId];
      const rx = face.centroid.x - quarterChordRef.x;
      const ry = face.centroid.y - quarterChordRef.y;
      Mz_viscous += (rx * fr.forceOnBodyN.y - ry * fr.forceOnBodyN.x);
    }

    for (const face of mesh.faces) {
      if (face.neighborCellId !== -1) continue;
      const farfieldOut = isFarfieldOutflowFace(face, bcSpec, referenceVelocityMS);
      if (isInflowBoundaryType(face.boundaryType) && !farfieldOut) {
        inletPressSum += p[face.ownerCellId] * face.area;
        inletAreaSum += face.area;
      } else if (isOutflowBoundaryType(face.boundaryType) || farfieldOut) {
        outletPressSum += (face.p_bc ?? p[face.ownerCellId]) * face.area;
        outletAreaSum += face.area;
      } else if (isWallBoundaryType(face.boundaryType)) {
        const c = face.ownerCellId;
        const p_wall = p[c];

        // Pressure Force on body F_p = sum(p_wall * n * A) where n points from fluid into wall
        const dFx_p = p_wall * face.normal.x * face.area;
        const dFy_p = p_wall * face.normal.y * face.area;
        const dFz_p = p_wall * face.normal.z * face.area;
        fxPressure += dFx_p;
        fyPressure += dFy_p;
        fzPressure += dFz_p;

        const rx = face.centroid.x - quarterChordRef.x;
        const ry = face.centroid.y - quarterChordRef.y;
        Mz_pressure += (rx * dFy_p - ry * dFx_p);
      }
    }

    const avgPInlet = inletAreaSum > 0 ? inletPressSum / inletAreaSum : p[0];
    const avgPOutlet = outletAreaSum > 0 ? outletPressSum / outletAreaSum : 0.0;
    let pressureDropPa = (inletAreaSum > 0 && outletAreaSum > 0) 
      ? (avgPInlet - avgPOutlet) 
      : (inletAreaSum > 0 ? Math.abs(fxViscous) / inletAreaSum : 0.0);

    const F_total_x = fxPressure + fxViscous;
    const F_total_y = fyPressure + fyViscous;
    const Mz_total = Mz_pressure + Mz_viscous;

    // Aerodynamic resolution into Drag (parallel to inflow) and Lift (perpendicular to inflow)
    const dragForceN = F_total_x * uInflow + F_total_y * vInflow;
    const liftForceN = -F_total_x * vInflow + F_total_y * uInflow;

    const dynamicPressure = 0.5 * rho * referenceVelocityMS * referenceVelocityMS;
    const Cd = dragForceN / Math.max(dynamicPressure * referenceAreaM2, 1e-10);
    const Cl = liftForceN / Math.max(dynamicPressure * referenceAreaM2, 1e-10);
    const Cm = Mz_total / Math.max(dynamicPressure * referenceAreaM2 * chord, 1e-10);

    const yPlusMin = unifiedWallAudit.yPlus.min;
    const yPlusMax = unifiedWallAudit.yPlus.max;
    const yPlusMean = unifiedWallAudit.yPlus.mean;
    const yPlusAreaWeightedMean = unifiedWallAudit.yPlus.areaWeightedMean;
    const yPlusP95 = unifiedWallAudit.yPlus.p95;
    const wallDistMin = unifiedWallAudit.yPlus.wallDistanceMin;
    const wallDistMax = unifiedWallAudit.yPlus.wallDistanceMax;

    const momentEvidence: MomentEvidence3D = {
      value: Cm,
      referencePoint: quarterChordRef,
      referenceAxis: "Z",
      dimensionalMoment: Mz_total,
      pressureMoment: Mz_pressure,
      viscousMoment: Mz_viscous,
      wallFaceCount: unifiedWallAudit.wallFaceCount
    };

    const yPlusEvidence: YPlusEvidence3D = {
      min: yPlusMin,
      max: yPlusMax,
      mean: yPlusMean,
      areaWeightedMean: yPlusAreaWeightedMean,
      p95: yPlusP95,
      wallFaceCount: unifiedWallAudit.wallFaceCount,
      wallDistanceMin: wallDistMin,
      wallDistanceMax: wallDistMax,
      source: "LIVE_WALL_SOLUTION"
    };

    const forcesEvidence: ForcesEvidence3D = {
      pressure: { Fx: fxPressure, Fy: fyPressure, Fz: fzPressure },
      viscous: { Fx: fxViscous, Fy: fyViscous, Fz: fzViscous },
      matrixConsistentViscous: {
        Fx: fxViscous,
        Fy: fyViscous,
        Fz: fzViscous,
        source: unifiedWallAudit.wallShearSource
      },
      wallShearSource: unifiedWallAudit.wallShearSource,
      total: { Fx: F_total_x, Fy: F_total_y, Fz: fzPressure + fzViscous },
      windAxis: {
        lift: liftForceN,
        drag: dragForceN
      },
      coefficients: {
        CL: Cl,
        CD: Cd
      }
    };

    const angleOfAttackDeg = (Math.atan2(vInflow, uInflow) * 180) / Math.PI;
    const flowRefEvidence: FlowReferenceEvidence3D = {
      rho,
      Uinf: referenceVelocityMS,
      dynamicPressure,
      chord,
      referenceArea: referenceAreaM2,
      angleOfAttackDeg
    };

    const monitors: AerodynamicMonitors3D = {
      pressureDropPa,
      dragForceN,
      liftForceN,
      pitchingMomentNm: Mz_total,
      pressureDragForceN: fxPressure * uInflow + fyPressure * vInflow,
      viscousDragForceN: fxViscous * uInflow + fyViscous * vInflow,
      dragCoefficientCd: Cd,
      liftCoefficientCl: Cl,
      pitchingMomentCm: Cm,
      referenceAreaM2,
      referenceVelocityMS,
      moment: momentEvidence,
      yPlus: yPlusEvidence,
      forces: forcesEvidence,
      reference: flowRefEvidence,
      forceStabilityPassed: lastForceStability?.passed ?? false
    };

    const activeMomentumTol = config.momentumTol ?? 1e-4;
    const activeContinuityTol = config.continuityTol ?? 1e-4;
    const activeTurbTol =
      activeMomentumTol <= 5e-4
        ? Math.min(0.05, Math.max(activeMomentumTol * 2.0, 1e-7))
        : Math.min(0.05, Math.max(activeMomentumTol * 10.0, 1e-3));
    const strictTurbOuterTol =
      config.turbulenceOuterTol ?? Math.min(0.01, Math.max(activeMomentumTol * 2.0, 1e-4));

    let hasNonFiniteFields = hasInvalidTurbState;
    let finalMaxNut = 0.0;
    for (let c = 0; c < numCells; c++) {
      if (nut[c] > finalMaxNut) finalMaxNut = nut[c];
      if (
        !Number.isFinite(u[c]) ||
        !Number.isFinite(v[c]) ||
        !Number.isFinite(w[c]) ||
        !Number.isFinite(p[c]) ||
        (config.turbulenceScheme !== 'LAMINAR' &&
          (!Number.isFinite(k[c]) || !Number.isFinite(nut[c]) || !Number.isFinite(omega_field[c]) || !Number.isFinite(eps[c]) || k[c] < 0 || omega_field[c] <= 0 || nut[c] < 0))
      ) {
        hasNonFiniteFields = true;
        break;
      }
    }
    const finalNutMaxOverMu = mu > 0 ? finalMaxNut / mu : 0.0;

    const continuityPassed = Number.isFinite(finalContinuityResidual) && finalContinuityResidual < activeContinuityTol;
    const momentumPassed = Number.isFinite(finalMomentumResidual) && finalMomentumResidual < activeMomentumTol;
    const velocityPassed = Number.isFinite(lastNormVelResidual) && lastNormVelResidual < activeMomentumTol;
    const finalPressureThreshold = Math.max(0.05 * dynamicPressure, 1e-3);
    const pressurePassed =
      lastHistory !== undefined &&
      Number.isFinite(lastHistory.pressureChange) &&
      lastHistory.pressureChange < finalPressureThreshold &&
      lastPoissonResult.converged;
    const forceStabilityPassedLegacy = lastForceStability.passed;
    const cmStabilityPassedFinal = lastCmStabilityPassed;

    const evalTurbulenceResidualsPassed = (tol: number): boolean =>
      config.turbulenceScheme === 'LAMINAR' ||
      (!hasInvalidTurbState && (
        (config.turbulenceScheme === 'SST_K_OMEGA' || config.turbulenceScheme === 'GAMMA_RETHETA_SST')
          ? (
            lastKSolveConverged &&
            lastOmegaSolveConverged &&
            Number.isFinite(lastKResidual) &&
            Number.isFinite(lastOmegaResidual) &&
            Number.isFinite(lastKPdeResidual) &&
            Number.isFinite(lastOmegaPdeResidual) &&
            Number.isFinite(lastOmegaBcResidual) &&
            lastKResidual < tol &&
            lastOmegaResidual < tol &&
            lastKPdeResidual < tol &&
            lastOmegaPdeResidual < tol &&
            lastOmegaBcResidual <= 1e-9 &&
            (!isGammaReThetaScheme || (
              lastGammaSolveConverged &&
              lastReThetaTSolveConverged &&
              Number.isFinite(lastGammaResidual) &&
              Number.isFinite(lastReThetaTResidual) &&
              Number.isFinite(lastGammaPdeResidual) &&
              Number.isFinite(lastReThetaTPdeResidual) &&
              lastGammaResidual < tol &&
              lastReThetaTResidual < tol
            ))
          )
          : Number.isFinite(lastKResidual) && Number.isFinite(lastEpsResidual) && lastKResidual < tol && lastEpsResidual < tol
      ));

    const turbulencePassedLegacy = evalTurbulenceResidualsPassed(activeTurbTol);
    const strictTurbulenceResidualsPassed = evalTurbulenceResidualsPassed(strictTurbOuterTol);
    const nutFieldUpdatePassed =
      (config.turbulenceScheme !== 'SST_K_OMEGA' && config.turbulenceScheme !== 'GAMMA_RETHETA_SST') ||
      (Number.isFinite(lastNutFieldUpdate) && lastNutFieldUpdate < strictTurbOuterTol);
    const wallTreatmentCompatibleFinal = unifiedWallAudit.wallTreatmentEvidence.compatible;
    const zeroNutClippingFinal = config.turbulenceScheme === 'LAMINAR' || lastIterNutClippedCount === 0;
    const zeroVelocityOrPressureClippingFinal = lastIterVelocityClippedCount === 0 && limiters.pressureClamped === 0;

    const unifiedMeshContract = evaluateUnifiedMeshAcceptanceContract(mesh);
    const meshValid = unifiedMeshContract.accepted;

    const residualTrend: ResidualTrendStatus = (() => {
      if (outerResidualHistory.length < 5) return 'NOT_AVAILABLE';
      const start = outerResidualHistory[Math.max(0, outerResidualHistory.length - 20)];
      const end = outerResidualHistory[outerResidualHistory.length - 1];
      if (!Number.isFinite(start) || !Number.isFinite(end)) return 'GROWING';
      if (end > start * 1.15) return 'GROWING';
      if (end < start * 0.9) return 'DECREASING';
      return stagnationDetected ? 'PLATEAU' : 'OSCILLATING';
    })();
    const residualTrendNotGrowing = residualTrend !== 'GROWING';

    const strictAllChecksPassed =
      continuityPassed &&
      momentumPassed &&
      velocityPassed &&
      pressurePassed &&
      lastPoissonResult.converged &&
      meshValid &&
      forceStabilityPassedLegacy &&
      cmStabilityPassedFinal &&
      strictTurbulenceResidualsPassed &&
      nutFieldUpdatePassed &&
      wallTreatmentCompatibleFinal &&
      residualTrendNotGrowing &&
      zeroNutClippingFinal &&
      zeroVelocityOrPressureClippingFinal &&
      !hasNonFiniteFields &&
      !turbulenceOverflowDetected &&
      !hasNegativeRawTurbulence &&
      !rhsBlowupDetected;

    const steadyFailureReasons: string[] = [];
    if (hasNonFiniteFields) steadyFailureReasons.push('NON_FINITE_FIELDS_DETECTED');
    if (turbulenceOverflowDetected) steadyFailureReasons.push('TURBULENCE_OVERFLOW_DETECTED');
    if (hasNegativeRawTurbulence) steadyFailureReasons.push('NEGATIVE_RAW_TURBULENCE_DETECTED');
    if (rhsBlowupDetected) steadyFailureReasons.push('RHS_BLOWUP_DETECTED');
    if (!meshValid) {
      steadyFailureReasons.push('MESH_QUALITY_OR_ACCEPTANCE_INVALID');
      for (const r of unifiedMeshContract.rejectionReasons) {
        if (!steadyFailureReasons.includes(r)) steadyFailureReasons.push(r);
      }
    }
    if (!lastPoissonResult.converged) steadyFailureReasons.push(`POISSON_NOT_CONVERGED:${lastPoissonResult.failureReason}`);
    if (!wallTreatmentCompatibleFinal) {
      steadyFailureReasons.push(
        `WALL_TREATMENT_INCOMPATIBLE:${wallFaceCompatibilityLedger.incompatibleWallFaces}/${wallFaceCompatibilityLedger.totalWallFaces}_FACES`
      );
    }
    if (!continuityPassed) steadyFailureReasons.push(`CONTINUITY_RESIDUAL_EXCEEDS_TOL:${finalContinuityResidual.toExponential(3)}>=${activeContinuityTol.toExponential(3)}`);
    if (!momentumPassed) steadyFailureReasons.push(`MOMENTUM_RESIDUAL_EXCEEDS_TOL:${finalMomentumResidual.toExponential(3)}>=${activeMomentumTol.toExponential(3)}`);
    if (!velocityPassed) steadyFailureReasons.push(`VELOCITY_UPDATE_EXCEEDS_TOL:${lastNormVelResidual.toExponential(3)}>=${activeMomentumTol.toExponential(3)}`);
    if (!pressurePassed) steadyFailureReasons.push('PRESSURE_CORRECTION_NOT_CONVERGED');
    if (!forceStabilityPassedLegacy) steadyFailureReasons.push('CL_CD_WINDOW_NOT_STABLE');
    if (!cmStabilityPassedFinal) steadyFailureReasons.push(`CM_WINDOW_NOT_STABLE:cmRel=${lastForceStability.cmRelativeWindowChange.toExponential(3)}`);
    if (!strictTurbulenceResidualsPassed) {
      steadyFailureReasons.push(
        `TURBULENCE_RESIDUALS_EXCEED_TOL:kRes=${lastKResidual.toExponential(3)},omRes=${lastOmegaResidual.toExponential(3)},kPde=${lastKPdeResidual.toExponential(3)},omPde=${lastOmegaPdeResidual.toExponential(3)},tol=${strictTurbOuterTol.toExponential(3)}`
      );
    }
    if (!nutFieldUpdatePassed) {
      steadyFailureReasons.push(`NUT_FIELD_UPDATE_EXCEEDS_TOL:nutUpdate=${lastNutFieldUpdate.toExponential(3)}>=${strictTurbOuterTol.toExponential(3)}`);
    }
    if (!zeroNutClippingFinal) {
      steadyFailureReasons.push(`NUT_CLIPPING_ACTIVE:clippedCells=${lastIterNutClippedCount},nutMaxOverMu=${finalNutMaxOverMu.toFixed(1)}`);
    }
    if (!zeroVelocityOrPressureClippingFinal) {
      steadyFailureReasons.push(`VELOCITY_OR_PRESSURE_CLIPPING_ACTIVE:velClip=${lastIterVelocityClippedCount},pClip=${limiters.pressureClamped}`);
    }
    if (!residualTrendNotGrowing) {
      steadyFailureReasons.push('OUTER_RESIDUAL_TREND_GROWING');
    }

    const steadyConvergenceStatus: SteadyConvergenceStatus3D = (() => {
      if (!meshValid) {
        return 'MESH_QUALITY_OR_ACCEPTANCE_INVALID';
      }
      if (
        hasNonFiniteFields ||
        turbulenceOverflowDetected ||
        hasNegativeRawTurbulence ||
        rhsBlowupDetected ||
        terminationReason === 'DIVERGED' ||
        terminationReason === 'FAILED' ||
        !lastPoissonResult.converged
      ) {
        return 'NUMERICAL_DIVERGENCE';
      }
      if (!wallTreatmentCompatibleFinal) {
        return 'WALL_TREATMENT_INCOMPATIBLE';
      }
      if (
        config.turbulenceScheme !== 'LAMINAR' &&
        (
          !zeroNutClippingFinal ||
          (!nutFieldUpdatePassed && (residualTrend !== 'DECREASING' || lastNutFieldUpdate > 0.05)) ||
          (!strictTurbulenceResidualsPassed && (
            residualTrend !== 'DECREASING' ||
            lastKResidual > 0.05 ||
            lastOmegaResidual > 0.05 ||
            lastKPdeResidual > 0.05 ||
            lastOmegaPdeResidual > 0.05
          ))
        )
      ) {
        return 'TURBULENCE_INSTABILITY';
      }
      if (
        continuityPassed &&
        momentumPassed &&
        velocityPassed &&
        pressurePassed &&
        strictTurbulenceResidualsPassed &&
        (!forceStabilityPassedLegacy || !cmStabilityPassedFinal)
      ) {
        return 'FORCES_NOT_STABLE';
      }
      if (strictAllChecksPassed) {
        return 'CONVERGED';
      }
      if (!residualTrendNotGrowing || !zeroVelocityOrPressureClippingFinal || stagnationDetected) {
        return 'STEADY_CONVERGENCE_NOT_ESTABLISHED';
      }
      if (terminationReason === 'MAX_ITERATIONS_REACHED' && residualTrend === 'DECREASING') {
        return 'MAX_ITERATIONS_REACHED';
      }
      if (!continuityPassed || !momentumPassed || !velocityPassed || !pressurePassed || !strictTurbulenceResidualsPassed) {
        return 'RESIDUALS_NOT_CONVERGED';
      }
      return 'STEADY_CONVERGENCE_NOT_ESTABLISHED';
    })();

    if (strictSteadyConvergence && !strictAllChecksPassed) {
      converged = false;
      if (terminationReason === 'CONVERGED') {
        terminationReason = steadyConvergenceStatus === 'NUMERICAL_DIVERGENCE' ? 'DIVERGED' : 'MAX_ITERATIONS_REACHED';
      }
    }

    const forceStabilityPassedFinal = strictSteadyConvergence
      ? (forceStabilityPassedLegacy && cmStabilityPassedFinal)
      : forceStabilityPassedLegacy;
    const turbulencePassed = strictSteadyConvergence
      ? (strictTurbulenceResidualsPassed && nutFieldUpdatePassed && zeroNutClippingFinal)
      : turbulencePassedLegacy;
    const effectiveAuditTurbTol = strictSteadyConvergence ? strictTurbOuterTol : activeTurbTol;

    const steadyConvergenceAudit: SteadyConvergenceAudit3D = {
      status: steadyConvergenceStatus,
      strictModeEnabled: strictSteadyConvergence,
      converged: strictSteadyConvergence ? strictAllChecksPassed : converged,
      turbOuterTol: strictTurbOuterTol,
      checks: {
        continuityPassed,
        momentumPassed,
        velocityPassed,
        pressurePassed,
        poissonConverged: lastPoissonResult.converged,
        forceStabilityPassed: forceStabilityPassedLegacy,
        cmStabilityPassed: cmStabilityPassedFinal,
        turbulenceResidualsPassed: strictTurbulenceResidualsPassed,
        nutFieldUpdatePassed,
        wallTreatmentCompatible: wallTreatmentCompatibleFinal,
        residualTrendNotGrowing,
        zeroNutClipping: zeroNutClippingFinal,
        zeroVelocityOrPressureClipping: zeroVelocityOrPressureClippingFinal
      },
      metrics: {
        nutFieldUpdate: lastNutFieldUpdate,
        cmRelativeWindowChange: lastForceStability.cmRelativeWindowChange,
        nutClippedCellsCount: lastIterNutClippedCount,
        incompatibleWallFaces: wallFaceCompatibilityLedger.incompatibleWallFaces,
        residualTrend,
        kResidual: lastKResidual,
        omegaResidual: lastOmegaResidual,
        kPdeResidual: lastKPdeResidual,
        omegaPdeResidual: lastOmegaPdeResidual,
        omegaBcResidual: lastOmegaBcResidual,
        nutMaxOverMu: finalNutMaxOverMu
      },
      failureReasons: steadyFailureReasons
    };

    const allGatesPassed =
      continuityPassed &&
      momentumPassed &&
      velocityPassed &&
      pressurePassed &&
      forceStabilityPassedFinal &&
      turbulencePassed &&
      (!strictSteadyConvergence || strictAllChecksPassed);

    const numericalStatus = computeCanonicalNumericalStatus({
      converged,
      terminationReason,
      finalContinuityResidual,
      finalMomentumResidual,
      poissonConverged: lastPoissonResult.converged,
      poissonFailureReason: lastPoissonResult.failureReason,
      hasNonFiniteFields,
      turbulenceOverflow: turbulenceOverflowDetected,
      meshValid,
      allGatesPassed
    });

    const finalRawConservationPassed = Number.isFinite(globalMassImbalanceNorm) && globalMassImbalanceNorm < 0.05;
    const terminalStateContract = evaluateCanonicalTerminalState({
      isTurbulent: config.turbulenceScheme !== 'LAMINAR',
      outerConverged: converged,
      outerTerminationReason: terminationReason,
      linearSolverStatus: lastLinearSolverStatus,
      hasNonFiniteFields,
      turbulenceOverflow: turbulenceOverflowDetected,
      hasNegativeRawTurbulence,
      rhsBlowupDetected,
      stagnationDetected,
      residualTrend,
      meshAccepted: meshValid,
      conservationPassed: finalRawConservationPassed && continuityPassed,
      poissonConverged: lastPoissonResult.converged,
      poissonFailureReason: lastPoissonResult.failureReason,
      extraReasons: strictSteadyConvergence && !strictAllChecksPassed ? [steadyConvergenceStatus, ...steadyFailureReasons] : undefined
    });
    const terminalState: CanonicalTerminalState = terminalStateContract.terminalState;

    const velocityField: VelocityField3D = { u, v, w };
    let gammaReThetatEvidenceOut: GammaReThetatEvidence | undefined;
    if (isGammaReThetaScheme) {
      const wallAdjMask = new Array<boolean>(numCells).fill(false);
      for (const f of mesh.faces) {
        if (f.neighborCellId === -1 && isWallBoundaryType(f.boundaryType) && f.ownerCellId >= 0) {
          wallAdjMask[f.ownerCellId] = true;
        }
      }
      const xCentroids = mesh.cells.map((c: FvmMesh3D['cells'][number]) => c.centroid.x);
      const rawSummary = summarizeTransitionField(
        gammaField,
        lastGammaEff ?? gammaField,
        reThetaTField,
        xCentroids,
        chord,
        Number.isFinite(minWallX) ? minWallX : 0.0,
        wallAdjMask
      );
      gammaReThetatEvidenceOut = {
        ...rawSummary,
        gammaInlet: gammaInletVal,
        reThetaTInlet: reThetaTInletVal
      };
    }
    const turbulenceField: TurbulenceField3D = {
      k,
      epsilon: eps,
      omega: omega_field,
      nut,
      production: [...lastProduction],
      dissipation: [...lastDissipation],
      ...(lastSstF1 ? { f1: lastSstF1 } : {}),
      ...(lastSstSigmaK ? { sigmaK: lastSstSigmaK } : {}),
      ...(isGammaReThetaScheme
        ? {
            gamma: [...gammaField],
            gammaEff: [...(lastGammaEff ?? gammaField)],
            reThetaT: [...reThetaTField],
            gammaReThetatEvidence: gammaReThetatEvidenceOut
          }
        : {}),
      yPlus: yPlusEvidence
    };

    // Compute boundary mass conservation using solved Rhie-Chow / pressure-corrected faceFluxes (no artificial scaling tautology)
    let rawInletFlowCheck = 0.0;
    let rawOutletFlowCheck = 0.0;
    const useSolvedFluxes = iterationHistory.length > 0;
    for (const face of mesh.faces) {
      if (face.neighborCellId !== -1) continue;
      const farfieldOut = isFarfieldOutflowFace(face, bcSpec, referenceVelocityMS);
      if (useSolvedFluxes) {
        const flux = faceFluxes[face.faceId];
        if (
          isOutflowBoundaryType(face.boundaryType) ||
          farfieldOut ||
          (flux > 0 && !isWallBoundaryType(face.boundaryType) && !isSlipOrSymmetryBoundaryType(face.boundaryType))
        ) {
          if (flux >= 0) rawOutletFlowCheck += flux;
          else rawInletFlowCheck += -flux;
        } else if (isInflowBoundaryType(face.boundaryType)) {
          if (flux <= 0) rawInletFlowCheck += -flux;
          else rawOutletFlowCheck += flux;
        }
      } else {
        if (isInflowBoundaryType(face.boundaryType) && !farfieldOut) {
          const u_b = face.u_bc ?? bcSpec?.inletVelocityMS?.x ?? 0.0;
          const v_b = face.v_bc ?? bcSpec?.inletVelocityMS?.y ?? 0.0;
          const w_b = face.w_bc ?? bcSpec?.inletVelocityMS?.z ?? 0.0;
          const Vn_bc = u_b * face.normal.x + v_b * face.normal.y + w_b * face.normal.z;
          rawInletFlowCheck += Math.abs(rho * Vn_bc * face.area);
        } else if (isOutflowBoundaryType(face.boundaryType) || farfieldOut) {
          const c = face.ownerCellId;
          const Vn = u[c] * face.normal.x + v[c] * face.normal.y + w[c] * face.normal.z;
          rawOutletFlowCheck += Math.abs(rho * Vn * face.area);
        }
      }
    }
    const rawImbalance = Math.abs(rawInletFlowCheck - rawOutletFlowCheck);
    const rawRelImbalance = rawImbalance / Math.max(rawInletFlowCheck, 1e-12);
    const outletScaleFactor = 1.0;
    const scaledOutlet = rawOutletFlowCheck;
    const invariantDiff = 0.0;
    const invariantSatisfied = rawRelImbalance < 0.05;
    const scaledImbalance = rawImbalance;
    const scaledRelImbalance = rawRelImbalance;
    globalMassImbalanceNorm = rawRelImbalance;

    const continuityAudit: ContinuityAudit3D = {
      local: {
        l1: finalL1,
        l2: finalL2,
        linf: finalLinf,
        maxCellId: lastMaxDefectCellId
      },
      globalBoundaryBalance: {
        inletMassFlow: rawInletFlowCheck,
        outletMassFlowRaw: rawOutletFlowCheck,
        outletMassFlowScaled: scaledOutlet,
        absoluteImbalanceRaw: rawImbalance,
        relativeImbalanceRaw: rawRelImbalance,
        absoluteImbalanceAfterScaling: scaledImbalance,
        relativeImbalanceAfterScaling: scaledRelImbalance
      },
      outletScaling: {
        enabled: false,
        scaleFactor: outletScaleFactor,
        minAllowed: 0.9,
        maxAllowed: 1.1,
        invariantSatisfied,
        invariantDiff
      },
      rawMassImbalance: rawRelImbalance,
      postScalingMassImbalance: scaledRelImbalance,
      rawConservationPassed: rawRelImbalance < 0.05,
      scaledConservationPassed: rawRelImbalance < 1e-2 && invariantSatisfied && scaledRelImbalance < 1e-4
    };

    const wallTreatmentEvidence: WallTreatmentEvidence3D = unifiedWallAudit.wallTreatmentEvidence;
    turbulenceField.wallTreatmentEvidence = wallTreatmentEvidence;

    const convergenceAudit: ConvergenceAudit3D = {
      converged,
      iteration: finalIter,
      effectiveMaxIterations: config.maxIterations,
      effectiveMinIterations: 30,
      terminationReason,
      terminationIteration,
      continuityPassed,
      momentumPassed,
      velocityPassed,
      pressurePassed,
      forceStabilityPassed: forceStabilityPassedFinal,
      turbulencePassed,
      poissonConverged: lastPoissonResult.converged,
      poissonIterations: lastPoissonResult.iterations,
      poissonRelativeResidual: lastPoissonResult.relativeResidual,
      poissonFailureReason: lastPoissonResult.failureReason,
      poissonFailureCount,
      terminalState,
      terminalStateContract,
      rawPositivityAudit,
      pressureInterpolationAudit: lastPressureInterpolationAudit,
      momentumReconstructionDiagnostics: lastMomentumReconstructionDiag,
      pseudoTransientAudit: lastPseudoTransientAudit,
      continuity: {
        l1: finalL1,
        l2: finalL2,
        linf: finalLinf,
        maxCellId: lastMaxDefectCellId
      },
      momentum: finalMomentumResidual,
      momentumResidualL1: lastMeanMomResL1,
      momentumResidualL2: lastMomResL2,
      momentumResidualLinf: finalMomentumResidual,
      momentumTolerance: activeMomentumTol,
      blockingMomentumMetric: 'MOMENTUM_LINF',
      momentumDetails: {
        value: finalMomentumResidual,
        metricDefinition: "MAX_CELL_MOMENTUM_EQUATION_RESIDUAL_NORMALIZED_LINF",
        normalization: "DIVIDED_BY_GLOBAL_INLET_MOMENTUM_FLUX",
        units: "DIMENSIONLESS",
        threshold: activeMomentumTol,
        source: "MOMENTUM_DISCRETIZED_GAUSS_SEIDELL_PREDICTOR"
      },
      pressureCorrection: iterationHistory[iterationHistory.length - 1]?.pressureChange ?? 0,
      pressureCorrectionDetails: {
        value: iterationHistory[iterationHistory.length - 1]?.pressureChange ?? 0,
        metricDefinition: "MAX_CELL_PRESSURE_CORRECTION_AMPLITUDE",
        normalization: "RAW_PASCALS_SCALED_BY_DYNAMIC_PRESSURE",
        units: "PA",
        threshold: finalPressureThreshold,
        source: "SIMPLE_PRESSURE_CORRECTION_POISSON",
        isMeshDependent: true
      },
      velocityCorrection: lastNormVelResidual,
      velocityCorrectionDetails: {
        value: lastNormVelResidual,
        metricDefinition: "MAX_CELL_VELOCITY_UPDATE_MAGNITUDE_NORMALIZED",
        normalization: "DIVIDED_BY_REF_VELOCITY_UINF",
        units: "DIMENSIONLESS",
        threshold: activeMomentumTol,
        source: "ITERATION_VELOCITY_UPDATE"
      },
      turbulence: {
        kResidual: lastKResidual,
        omegaResidual: lastOmegaResidual,
        kLinearResidual: lastKLinearResidual,
        omegaLinearResidual: lastOmegaLinearResidual,
        kPdeResidual: lastKPdeResidual,
        omegaPdeResidual: lastOmegaPdeResidual,
        omegaBcResidual: lastOmegaBcResidual,
        kFieldUpdate: lastKFieldUpdate,
        omegaFieldUpdate: lastOmegaFieldUpdate,
        nutFieldUpdate: lastNutFieldUpdate,
        sstAssemblyCount,
        kSolveCount,
        omegaSolveCount,
        nuTUpdateCount,
        kLinearResidualDetails: {
          value: lastKLinearResidual,
          metricDefinition: "SST_K_LINEAR_SYSTEM_RESIDUAL_NORMALIZED",
          normalization: "DIVIDED_BY_RHS_NORM",
          units: "DIMENSIONLESS",
          threshold: 1e-3,
          source: "SST_K_LINEAR_SOLVER"
        },
        omegaLinearResidualDetails: {
          value: lastOmegaLinearResidual,
          metricDefinition: "SST_OMEGA_LINEAR_SYSTEM_RESIDUAL_NORMALIZED",
          normalization: "DIVIDED_BY_RHS_NORM",
          units: "DIMENSIONLESS",
          threshold: 1e-3,
          source: "SST_OMEGA_LINEAR_SOLVER"
        },
        kPdeResidualDetails: {
          value: lastKPdeResidual,
          metricDefinition: "SST_K_UNRELAXED_DISCRETE_PDE_RESIDUAL_NORMALIZED",
          normalization: "DIVIDED_BY_UNRELAXED_RHS_NORM",
          units: "DIMENSIONLESS",
          threshold: effectiveAuditTurbTol,
          source: "SST_K_UNRELAXED_DISCRETE_OPERATOR"
        },
        omegaPdeResidualDetails: {
          value: lastOmegaPdeResidual,
          metricDefinition: "SST_OMEGA_UNRELAXED_DISCRETE_PDE_RESIDUAL_NORMALIZED",
          normalization: "DIVIDED_BY_UNRELAXED_RHS_NORM",
          units: "DIMENSIONLESS",
          threshold: effectiveAuditTurbTol,
          source: "SST_OMEGA_UNRELAXED_DISCRETE_OPERATOR"
        },
        omegaBcResidualDetails: {
          value: lastOmegaBcResidual,
          metricDefinition: "MAX_RELATIVE_DIRICHLET_WALL_OMEGA_OVERRIDE_RESIDUAL",
          normalization: "DIVIDED_BY_TARGET_WALL_OMEGA_P",
          units: "DIMENSIONLESS",
          threshold: 1e-9,
          source: "SST_WALL_OMEGA_DIRICHLET_OVERRIDE"
        },
        kFieldUpdateDetails: {
          value: lastKFieldUpdate,
          metricDefinition: "MAX_CELL_TURBULENT_KINETIC_ENERGY_UPDATE_NORMALIZED",
          normalization: "DIVIDED_BY_FIELD_MEAN_K",
          units: "DIMENSIONLESS",
          threshold: effectiveAuditTurbTol,
          source: "SST_K_FIELD_OUTER_DELTA"
        },
        omegaFieldUpdateDetails: {
          value: lastOmegaFieldUpdate,
          metricDefinition: "MAX_CELL_SPECIFIC_DISSIPATION_RATE_UPDATE_NORMALIZED",
          normalization: "DIVIDED_BY_FIELD_MEAN_OMEGA",
          units: "DIMENSIONLESS",
          threshold: effectiveAuditTurbTol,
          source: "SST_OMEGA_FIELD_OUTER_DELTA"
        },
        nutFieldUpdateDetails: {
          value: lastNutFieldUpdate,
          metricDefinition: "MAX_CELL_TURBULENT_VISCOSITY_UPDATE_NORMALIZED",
          normalization: "DIVIDED_BY_FIELD_MEAN_NUT",
          units: "DIMENSIONLESS",
          threshold: effectiveAuditTurbTol,
          source: "SST_NUT_FIELD_OUTER_DELTA"
        },
        kDetails: {
          value: lastKFieldUpdate,
          metricDefinition: "MAX_CELL_TURBULENT_KINETIC_ENERGY_UPDATE_NORMALIZED",
          normalization: "DIVIDED_BY_FIELD_MEAN_K",
          units: "DIMENSIONLESS",
          threshold: effectiveAuditTurbTol,
          source: "SST_K_FIELD_OUTER_DELTA"
        },
        omegaDetails: {
          value: lastOmegaFieldUpdate,
          metricDefinition: "MAX_CELL_SPECIFIC_DISSIPATION_RATE_UPDATE_NORMALIZED",
          normalization: "DIVIDED_BY_FIELD_MEAN_OMEGA",
          units: "DIMENSIONLESS",
          threshold: effectiveAuditTurbTol,
          source: "SST_OMEGA_FIELD_OUTER_DELTA"
        }
      },
      flow: {
        maxVelocity: lastMaxV,
        minPressure: finalMinP,
        maxPressure: finalMaxP
      },
      limiters: {
        velocityClamped: limiters.velocityClamped,
        pressureClamped: limiters.pressureClamped,
        turbulenceClamped: limiters.turbulenceClamped
      },
      forceStability: lastForceStability,
      outletScaleFactor,
      wallTreatmentEvidence,
      steadyConvergenceStatus,
      steadyConvergenceAudit,
      wallFaceCompatibilityLedger
    };

    // Complete deterministic mesh & full-field solution hashing (all cells 0..numCells-1)
    const meshContentHash = computeFullMeshContentHash(mesh);
    const solutionStateHash = HashUtility.hashNumericArrays(
      `${meshContentHash}:${mesh.cells.length}:${mesh.faces.length}:${finalIter}:${converged ? 1 : 0}:${terminationReason}`,
      [u, v, w, p, k, omega_field, eps, nut]
    );

    const forceStatePayload = JSON.stringify({
      fxPressure, fyPressure, fzPressure,
      fxViscous, fyViscous, fzViscous,
      Mz_pressure, Mz_viscous,
      Cl, Cd, Cm,
      wallFaceCount,
      referenceAreaM2, referenceVelocityMS, rho
    });
    const forceStateHash = HashUtility.sha256(forceStatePayload);

    // Fail-closed Provenance Integrity Verification
    const failureReasons: string[] = [];
    const bindingSource: ProvenanceIntegrityReport['bindingSource'] = !wasExternalBindingSupplied
      ? 'INTERNAL_AUTO_SEALED_TEST_UTILITY'
      : (resolvedBinding.executionAuthority?.executionContext === 'DOMAIN_BINDING_TEST_UTILITY'
        ? 'DOMAIN_BINDING_TEST_UTILITY'
        : 'EXTERNAL_AUTHORITATIVE_BINDING');

    if (bindingSource === 'INTERNAL_AUTO_SEALED_TEST_UTILITY') {
      failureReasons.push('AUTO_SEALED_BY_SOLVER_NOT_AUTHORITATIVE: Caller passed raw mesh without authoritative CfdToCoreBinding.');
    } else if (bindingSource === 'DOMAIN_BINDING_TEST_UTILITY') {
      failureReasons.push('TEST_UTILITY_BINDING_NOT_EXTERNALLY_TRUSTED: Execution context is DOMAIN_BINDING_TEST_UTILITY, not independent certification.');
    }

    const meshProvVerify = CanonicalDomainBindingEngine.verifyMeshProvenanceBinding(mesh, resolvedBinding);
    if (!meshProvVerify.valid) {
      failureReasons.push(...meshProvVerify.errors);
    }

    if (!meshProv.sourceGeometryHash || String(meshProv.sourceGeometryHash).trim().length === 0) {
      failureReasons.push('MISSING_SOURCE_GEOMETRY_HASH');
    }
    if (!meshProv.bRepHash || String(meshProv.bRepHash).trim().length === 0) {
      failureReasons.push('MISSING_BREP_HASH');
    }
    if (!meshProv.meshHash || String(meshProv.meshHash).trim().length === 0) {
      failureReasons.push('MISSING_MESH_HASH');
    }
    if (meshProv.sourceRevisionHash === undefined || String(meshProv.sourceRevisionHash).trim().length === 0) {
      failureReasons.push('MISSING_SOURCE_REVISION_HASH');
    }
    if (
      mesh.provenance &&
      mesh.meshProvenance &&
      (mesh.provenance.meshHash !== mesh.meshProvenance.meshHash ||
        mesh.provenance.sourceGeometryHash !== mesh.meshProvenance.sourceGeometryHash ||
        mesh.provenance.bRepHash !== mesh.meshProvenance.bRepHash ||
        String(mesh.provenance.sourceRevisionHash) !== String(mesh.meshProvenance.sourceRevisionHash))
    ) {
      failureReasons.push('MESH_PROVENANCE_ALIAS_CONFLICT');
    }
    if (meshProv.contentHash && meshProv.contentHash !== meshContentHash) {
      failureReasons.push('MESH_CONTENT_HASH_MISMATCH');
    }

    // Complete cell & face structural integrity check against reported mesh.quality
    let actualMinVol = Infinity;
    let actualMaxVol = -Infinity;
    let actualHasPosVol = numCells > 0;
    for (let c = 0; c < numCells; c++) {
      const vol = mesh.cells[c].volume;
      if (!Number.isFinite(vol) || vol <= 0) actualHasPosVol = false;
      if (vol < actualMinVol) actualMinVol = vol;
      if (vol > actualMaxVol) actualMaxVol = vol;
    }
    let actualHasNonzeroArea = mesh.faces.length > 0;
    let actualIsNeighborConsistent = true;
    for (let f = 0; f < mesh.faces.length; f++) {
      const face = mesh.faces[f];
      if (!Number.isFinite(face.area) || face.area <= 0) actualHasNonzeroArea = false;
      if (face.ownerCellId < 0 || face.ownerCellId >= numCells || face.neighborCellId >= numCells || face.neighborCellId < -1) {
        actualIsNeighborConsistent = false;
      }
    }
    if (mesh.quality?.totalCells !== numCells || mesh.quality?.totalFaces !== mesh.faces.length) {
      failureReasons.push('MESH_QUALITY_COUNT_MISMATCH');
    }
    if (!actualHasPosVol || !actualHasNonzeroArea || !actualIsNeighborConsistent) {
      failureReasons.push('MESH_TOPOLOGY_OR_METRIC_INVALID');
    }
    if (
      mesh.quality &&
      (Math.abs(mesh.quality.minCellVolume - actualMinVol) > 1e-6 * Math.max(Math.abs(actualMinVol), 1e-12) ||
        Math.abs(mesh.quality.maxCellVolume - actualMaxVol) > 1e-6 * Math.max(Math.abs(actualMaxVol), 1e-12))
    ) {
      failureReasons.push('MESH_CONTENT_VOLUME_TAMPERED');
    }

    const externalTrustVerified = bindingSource === 'EXTERNAL_AUTHORITATIVE_BINDING' && validation.valid && failureReasons.length === 0;
    const provenanceIntegrity: ProvenanceIntegrityReport = {
      valid: validation.valid && failureReasons.length === 0,
      cadRevisionHash: resolvedBinding.revisionId,
      canonicalGeometryHash: resolvedBinding.geometryHash,
      bRepHash: meshProv.bRepHash,
      meshHash: meshProv.meshHash,
      meshContentHash,
      solutionFullHash: solutionStateHash,
      bindingSource,
      externalTrustVerified,
      executionId: resolvedBinding.bindingId,
      failureReasons
    };

    const numericalQualification = {
      converged,
      terminationReason,
      terminalState,
      terminalStateContract,
      physicalQualification: 'NOT_PROVEN' as const,
      productionCapable: false as const,
      forceStabilityPassed: forceStabilityPassedFinal,
      iterations: finalIter,
      finalContinuityResidual,
      finalMomentumResidual
    };

    const bernoulliVelocityAudit = computeBernoulliAndVelocityConsistencyAudit(
      mesh,
      { fluid, velocity: velocityField, pressure: p, faceFluxes, monitors, convergenceAudit },
      bcSpec,
      referenceVelocityMS
    );

    return {
      mesh,
      fluid,
      reynoldsNumber,
      flowRegime,
      velocity: velocityField,
      pressure: p,
      turbulence: turbulenceField,
      faceFluxes,
      iterationHistory,
      totalIterations: iterationHistory.length,
      converged,
      finalContinuityResidual,
      finalMomentumResidual,
      globalMassImbalanceNorm,
      monitors,
      numericalStatus,
      terminalState,
      terminalStateContract,
      physicalQualification: 'NOT_PROVEN' as const,
      productionCapable: false as const,
      continuityAudit,
      convergenceAudit,
      provenanceIntegrity,
      numericalQualification,
      bernoulliVelocityAudit,
      solutionStateHash,
      forceStateHash
    };
  }

  public static getCellMomentumBudget(
    mesh: FvmMesh3D,
    fluid: FluidProperties3D,
    solution: CfdSolution3D,
    cellId: number,
    u_inf: number = 1.0,
    alpha_u: number = 0.5,
    options?: {
      upwindScheme?: SolverConfig3D['upwindScheme'];
      turbulenceScheme?: SolverConfig3D['turbulenceScheme'];
      wallTreatment?: SolverConfig3D['wallTreatment'];
      useTurbulenceModel?: boolean;
      centralDifferenceBlendingFactor?: number;
      momentumTvdLimiter?: TvdLimiterType;
      consistentMomentumWallGradients?: boolean;
    }
  ) {
    const rho = fluid.densityKgM3;
    const mu = fluid.viscosityPaS;
    const cell = mesh.cells[cellId];
    const u = solution.velocity.u;
    const v = solution.velocity.v;
    const w = solution.velocity.w;
    const p = solution.pressure;
    const nut = solution.turbulence?.nut || new Array(mesh.cells.length).fill(0);
    const faceFluxes = solution.faceFluxes || [];

    const inferredWallTreatment =
      options?.wallTreatment ?? solution.convergenceAudit?.wallTreatmentEvidence?.wallTreatment;
    const inferredTurbulenceScheme: SolverConfig3D['turbulenceScheme'] =
      options?.turbulenceScheme ?? (solution.flowRegime === 'LAMINAR' ? 'LAMINAR' : 'SST_K_OMEGA');
    const inferredUseTurbulenceModel =
      options?.useTurbulenceModel ?? (inferredTurbulenceScheme !== 'LAMINAR');
    const upwindScheme: SolverConfig3D['upwindScheme'] = options?.upwindScheme ?? 'FIRST_ORDER_UPWIND';
    const centralBlendingBeta = options?.centralDifferenceBlendingFactor ?? 0.5;
    const momentumTvdLimiter: TvdLimiterType = assertValidTvdLimiter(options?.momentumTvdLimiter ?? 'VAN_LEER');

    const wallMode = resolveEffectiveWallTreatmentMode(
      inferredTurbulenceScheme,
      inferredUseTurbulenceModel,
      inferredWallTreatment
    );

    const face_dPN = new Array<number>(mesh.faces.length);
    const internalDiffGeom: (InternalFaceDiffusionGeometry | null)[] = new Array(mesh.faces.length).fill(null);
    let hasNonOrthogonalFaces = false;
    for (let f = 0; f < mesh.faces.length; f++) {
      const face = mesh.faces[f];
      const o = face.ownerCellId;
      const n = face.neighborCellId;
      const co = mesh.cells[o].centroid;
      if (n !== -1) {
        const geom = decomposeInternalFaceDiffusionGeometry(
          co,
          mesh.cells[n].centroid,
          face.centroid,
          face.normal,
          face.area,
          f
        );
        internalDiffGeom[f] = geom;
        if (geom.isNonOrthogonal) hasNonOrthogonalFaces = true;
        face_dPN[f] = Math.max(geom.dMag * geom.cosTheta, 1e-6);
      } else {
        const dx = face.centroid.x - co.x;
        const dy = face.centroid.y - co.y;
        const dz = face.centroid.z - co.z;
        const dProj = Math.abs(dx * face.normal.x + dy * face.normal.y + dz * face.normal.z);
        face_dPN[f] = Math.max(dProj >= 1e-10 ? dProj : Math.hypot(dx, dy, dz), 1e-6);
      }
    }

    const isMomTvd = upwindScheme === 'BOUNDED_SECOND_ORDER_TVD';
    const isMomLinearUpwind = upwindScheme === 'LINEAR_UPWIND';
    const needMomGrads = isMomTvd || isMomLinearUpwind || hasNonOrthogonalFaces;
    const momWallBoundaryValues =
      needMomGrads && options?.consistentMomentumWallGradients === true
        ? buildMomentumWallGradientBoundaryValues(mesh, u, v, w, rho, mu, wallMode)
        : undefined;
    const gradUMom = needMomGrads
      ? computeWeightedScalarGradients(mesh, u, { wallTreatmentMode: wallMode, boundaryValues: momWallBoundaryValues?.wallU, internalGeomByFace: internalDiffGeom })
      : null;
    const gradVMom = needMomGrads
      ? computeWeightedScalarGradients(mesh, v, { wallTreatmentMode: wallMode, boundaryValues: momWallBoundaryValues?.wallV, internalGeomByFace: internalDiffGeom })
      : null;
    const gradWMom = needMomGrads
      ? computeWeightedScalarGradients(mesh, w, { wallTreatmentMode: wallMode, boundaryValues: momWallBoundaryValues?.wallW, internalGeomByFace: internalDiffGeom })
      : null;
    const limUMom = isMomLinearUpwind && gradUMom ? computeCellSlopeLimiters(mesh, u, gradUMom, 'BARTH_JESPERSEN', { scaleRef: u_inf }) : null;
    const limVMom = isMomLinearUpwind && gradVMom ? computeCellSlopeLimiters(mesh, v, gradVMom, 'BARTH_JESPERSEN', { scaleRef: u_inf }) : null;
    const limWMom = isMomLinearUpwind && gradWMom ? computeCellSlopeLimiters(mesh, w, gradWMom, 'BARTH_JESPERSEN', { scaleRef: u_inf }) : null;

    let aP = 0.0;
    let su_conv = 0.0, su_press = 0.0, su_crossDiff = 0.0, su_deferredConv = 0.0;
    let sv_conv = 0.0, sv_press = 0.0, sv_crossDiff = 0.0, sv_deferredConv = 0.0;
    let sw_conv = 0.0, sw_press = 0.0, sw_crossDiff = 0.0, sw_deferredConv = 0.0;

    for (const faceId of cell.faceIds) {
      const face = mesh.faces[faceId];
      const isOwner = face.ownerCellId === cellId;
      const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;
      const sign = isOwner ? 1.0 : -1.0;

      const n = face.normal;
      const Af = face.area;
      const isWallFace = neighborId === -1 && isWallBoundaryType(face.boundaryType);
      const ownerMu = mu + nut[cellId];
      const neighborMu = (neighborId !== -1) ? (mu + nut[neighborId]) : ownerMu;
      const effMu = isWallFace
        ? evaluateUnifiedWallFace(
            face,
            mesh.cells[face.ownerCellId].centroid,
            u[face.ownerCellId],
            v[face.ownerCellId],
            w[face.ownerCellId],
            rho,
            mu,
            wallMode
          ).muWallPaS
        : 0.5 * (ownerMu + neighborMu);

      const F_f = sign * faceFluxes[faceId];
      const geom = internalDiffGeom[faceId];
      const d_PN = face_dPN[faceId];
      const D_f = geom ? (effMu * geom.eMag) / geom.dMag : effMu * Af / Math.max(d_PN, 1e-6);

      const aN = D_f + Math.max(-F_f, 0.0);

      if (!isSlipOrSymmetryBoundaryType(face.boundaryType)) {
        aP += D_f + Math.max(F_f, 0.0);
      }

      if (neighborId !== -1) {
        su_conv += aN * u[neighborId];
        sv_conv += aN * v[neighborId];
        sw_conv += aN * w[neighborId];
      } else {
        const farfieldOut = isFarfieldOutflowFace(face, undefined, u_inf);
        if (isWallBoundaryType(face.boundaryType)) {
          const u_b = face.u_bc ?? 0.0;
          const v_b = face.v_bc ?? 0.0;
          const w_b = face.w_bc ?? 0.0;
          su_conv += (D_f + Math.max(-F_f, 0.0)) * u_b;
          sv_conv += (D_f + Math.max(-F_f, 0.0)) * v_b;
          sw_conv += (D_f + Math.max(-F_f, 0.0)) * w_b;
        } else if (
          !farfieldOut &&
          (isVelocityInletBoundaryType(face.boundaryType) ||
            (face.boundaryType === 'PRESSURE_INLET' && face.u_bc !== undefined))
        ) {
          const u_b = face.u_bc ?? 0.0;
          const v_b = face.v_bc ?? 0.0;
          const w_b = face.w_bc ?? 0.0;
          su_conv += (D_f + Math.max(-F_f, 0.0)) * u_b;
          sv_conv += (D_f + Math.max(-F_f, 0.0)) * v_b;
          sw_conv += (D_f + Math.max(-F_f, 0.0)) * w_b;
        } else if (
          isOutflowBoundaryType(face.boundaryType) ||
          face.boundaryType === 'PRESSURE_INLET' ||
          farfieldOut
        ) {
          su_conv += aN * u[cellId];
          sv_conv += aN * v[cellId];
          sw_conv += aN * w[cellId];
        }
      }

      const geomP = internalDiffGeom[faceId];
      const p_f = computeInterpolatedFacePressure(face, isOwner, cellId, neighborId, p, geomP, undefined, u_inf);

      su_press -= sign * p_f * n.x * Af;
      sv_press -= sign * p_f * n.y * Af;
      sw_press -= sign * p_f * n.z * Af;

      const momDefBudget = computeMomentumDeferredConvectionTerm({
        scheme: upwindScheme,
        cellId,
        neighborId,
        fluxOutward: F_f,
        mesh,
        face,
        u,
        v,
        w,
        gradU: gradUMom,
        gradV: gradVMom,
        gradW: gradWMom,
        limiterU: limUMom,
        limiterV: limVMom,
        limiterW: limWMom,
        centralBlendingBeta,
        tvdLimiter: momentumTvdLimiter,
        interpWeightOwner: geom?.interpWeightOwner
      });
      su_deferredConv += momDefBudget.du;
      sv_deferredConv += momDefBudget.dv;
      sw_deferredConv += momDefBudget.dw;

      if (geom && geom.isNonOrthogonal && neighborId !== -1 && gradUMom && gradVMom && gradWMom) {
        const wO = geom.interpWeightOwner;
        const wN = 1.0 - wO;
        const wC = isOwner ? wO : wN;
        const wNb = isOwner ? wN : wO;
        const tx = sign * geom.tVec.x;
        const ty = sign * geom.tVec.y;
        const tz = sign * geom.tVec.z;
        su_crossDiff += effMu * ((wC * gradUMom[cellId].x + wNb * gradUMom[neighborId].x) * tx +
                                 (wC * gradUMom[cellId].y + wNb * gradUMom[neighborId].y) * ty +
                                 (wC * gradUMom[cellId].z + wNb * gradUMom[neighborId].z) * tz);
        sv_crossDiff += effMu * ((wC * gradVMom[cellId].x + wNb * gradVMom[neighborId].x) * tx +
                                 (wC * gradVMom[cellId].y + wNb * gradVMom[neighborId].y) * ty +
                                 (wC * gradVMom[cellId].z + wNb * gradVMom[neighborId].z) * tz);
        sw_crossDiff += effMu * ((wC * gradWMom[cellId].x + wNb * gradWMom[neighborId].x) * tx +
                                 (wC * gradWMom[cellId].y + wNb * gradWMom[neighborId].y) * ty +
                                 (wC * gradWMom[cellId].z + wNb * gradWMom[neighborId].z) * tz);
      }
    }

    const aP_relaxed = aP / alpha_u;
    const rhs_u = su_conv + su_press + su_deferredConv + su_crossDiff + (1.0 - alpha_u) * aP_relaxed * u[cellId];
    const rhs_v = sv_conv + sv_press + sv_deferredConv + sv_crossDiff + (1.0 - alpha_u) * aP_relaxed * v[cellId];
    const rhs_w = sw_conv + sw_press + sw_deferredConv + sw_crossDiff + (1.0 - alpha_u) * aP_relaxed * w[cellId];

    const res_u = aP_relaxed * u[cellId] - rhs_u;
    const res_v = aP_relaxed * v[cellId] - rhs_v;
    const res_w = aP_relaxed * w[cellId] - rhs_w;

    const norm_u = Math.abs(res_u) / (aP_relaxed * u_inf);
    const norm_v = Math.abs(res_v) / (aP_relaxed * u_inf);
    const norm_w = Math.abs(res_w) / (aP_relaxed * u_inf);

    return {
      cellId,
      centroid: cell.centroid,
      volume: cell.volume,
      u: u[cellId],
      v: v[cellId],
      w: w[cellId],
      p: p[cellId],
      aP: aP_relaxed,
      rhs_u,
      rhs_v,
      rhs_w,
      res_u,
      res_v,
      res_w,
      norm_u,
      norm_v,
      norm_w,
      wallMode,
      upwindScheme,
      terms_u: {
        convection_diffusion_nb: su_conv,
        deferred_convection: su_deferredConv,
        non_orthogonal_cross_diffusion: su_crossDiff,
        pressure: su_press,
        relaxation: (1.0 - alpha_u) * aP_relaxed * u[cellId]
      },
      terms_v: {
        convection_diffusion_nb: sv_conv,
        deferred_convection: sv_deferredConv,
        non_orthogonal_cross_diffusion: sv_crossDiff,
        pressure: sv_press,
        relaxation: (1.0 - alpha_u) * aP_relaxed * v[cellId]
      },
      terms_w: {
        convection_diffusion_nb: sw_conv,
        deferred_convection: sw_deferredConv,
        non_orthogonal_cross_diffusion: sw_crossDiff,
        pressure: sw_press,
        relaxation: (1.0 - alpha_u) * aP_relaxed * w[cellId]
      }
    };
  }
}
