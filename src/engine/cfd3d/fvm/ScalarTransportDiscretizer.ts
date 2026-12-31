/**
 * SECP Industrial OS v2 — CFD FVM Engine
 * Scalar Transport Discretizer
 * Assembles the linear system: A * phi = b
 * Equation: d(rho*u*phi)/dx = d(Gamma*d(phi)/dx)/dx + Source
 *
 * Supported convection schemes:
 *   - FIRST_ORDER_UPWIND (default, preserved explicitly)
 *   - BOUNDED_SECOND_ORDER_TVD (Darwish & Moukalled 2003 unstructured TVD deferred correction
 *     with distance-weighted Gauss-Green gradients and Sweby 1984 flux limiters:
 *     VAN_LEER [default], MINMOD, SUPERBEE).
 *
 * Mathematical guarantees of BOUNDED_SECOND_ORDER_TVD:
 *   1. Exact skew-symmetric deferred correction => machine-precision global conservation.
 *   2. Implicit matrix remains identical to the diagonally dominant first-order upwind M-matrix.
 *   3. Face value phi_f = phi_U + alpha_f * (phi_D - phi_U) with 0 <= alpha_f <= 1 satisfies
 *      min(phi_U, phi_D) <= phi_f <= max(phi_U, phi_D) ALWAYS (strict positivity & no new extrema).
 *   4. Smooth monotone regions (r -> 1): alpha_f = w_D * psi(r) gives O(h^2) accuracy on uniform
 *      grids and exact reproduction of linear fields on arbitrarily stretched nonuniform grids.
 *   5. Extrema / discontinuities (r <= 0): psi(r) = 0 falls back cleanly to monotone upwind.
 */

import { FvmMesh3D, Vector3D } from '../Fvm3DTypes';
import { LinearSystem } from '../linear-solvers/LinearSystem';
import { SparseMatrix } from '../linear-solvers/SparseMatrix';
import { SparseVector } from '../linear-solvers/SparseVector';
import {
  decomposeInternalFaceDiffusionGeometry,
  decomposeBoundaryFaceDiffusionGeometry,
  InternalFaceDiffusionGeometry
} from './NonOrthogonalDiffusion';
import { SstKomegaConstants } from '../solvers/rans/SstKomegaConstants';

export type ScalarConvectionScheme = 'FIRST_ORDER_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD';
export type TvdLimiterType = 'VAN_LEER' | 'MINMOD' | 'SUPERBEE';

const VALID_CONVECTION_SCHEMES: ReadonlySet<string> = new Set<ScalarConvectionScheme>([
  'FIRST_ORDER_UPWIND',
  'BOUNDED_SECOND_ORDER_TVD'
]);

const VALID_TVD_LIMITERS: ReadonlySet<string> = new Set<TvdLimiterType>([
  'VAN_LEER',
  'MINMOD',
  'SUPERBEE'
]);

export interface ScalarTransportDiagnostics {
  readonly convectionScheme: ScalarConvectionScheme;
  readonly tvdLimiter: TvdLimiterType | null;
  readonly totalInternalFaces: number;
  readonly smoothTvdFaces: number;
  readonly limitedExtremumFaces: number;
  readonly flatOrZeroFluxFaces: number;
  readonly maxLimiterPsi: number;
  readonly maxEffectiveWeightAlpha: number;
  readonly minFacePhi: number;
  readonly maxFacePhi: number;
  readonly minCellPhi: number;
  readonly maxCellPhi: number;
  readonly faceValuesBounded: boolean;
  readonly deferredCorrectionLinf: number;
  readonly netDeferredFluxImbalance: number;
  readonly nonOrthogonalFaces: number;
  readonly maxNonOrthogonalityDeg: number;
  readonly nonOrthogonalCorrectionLinf: number;
  readonly netNonOrthogonalFluxImbalance: number;
  readonly minRhsB: number;
  readonly negativeRhsCount: number;
  readonly tvdPositivityLimitedFaces: number;
  readonly maxTransientPatankarImbalance: number;
}

export interface ScalarTransportAssemblyResult {
  readonly system: LinearSystem;
  readonly unrelaxedSystem: LinearSystem;
  readonly diagnostics: ScalarTransportDiagnostics;
}

export interface ScalarTransportConfig {
  phiName: string;
  rho: number[];
  u: Vector3D[];
  gamma: number[]; // Effective diffusion coefficient (e.g. mu + sigma * mu_t)
  source: number[]; // Explicit source Sc [unit/s * m^-3]
  sourceLinear?: number[]; // Optional linearized source Sp in S = Sc + Sp * phi (Sp <= 0 moved implicitly to diagonal)
  laminarViscosity?: number[]; // Molecular dynamic viscosity mu [Pa*s] for wall omega BC
  boundaryValues?: Record<number, number>; // Optional prescribed Dirichlet phi_bc keyed by faceId
  boundaryConditionTypes?: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'>; // Optional per-face BC override keyed by faceId
  cellValueOverrides?: Record<number, number>; // Optional algebraic cell-center Dirichlet constraint (e.g. equilibrium log-law omega_P)
  wallTreatmentMode?: 'LAMINAR' | 'LOG_LAW_WALL_FUNCTIONS' | 'WALL_RESOLVED_LOW_RE' | 'AUTOMATIC_ALL_YPLUS';
  includeBoundaryConvection?: boolean; // Include exact upwind convective flux across boundary faces
  convectionScheme?: ScalarConvectionScheme; // Defaults explicitly to FIRST_ORDER_UPWIND
  tvdLimiter?: TvdLimiterType; // Used when convectionScheme === BOUNDED_SECOND_ORDER_TVD (default VAN_LEER)
  enableNonOrthogonalCorrection?: boolean; // Defaults to true (exact zero overhead on orthogonal faces)
  requireNonNegativeScalar?: boolean; // Fail closed on phi < 0 (e.g., k, omega) instead of silent clipping
  requireStrictlyPositiveScalar?: boolean; // Fail closed on phi <= 0 (e.g., omega)
  relaxation: number;
}

export function assertValidScalarConvectionScheme(scheme: string): ScalarConvectionScheme {
  if (typeof scheme !== 'string' || !VALID_CONVECTION_SCHEMES.has(scheme)) {
    throw new Error(
      `[SCALAR_TRANSPORT_INVALID_CONVECTION_SCHEME] Unsupported convectionScheme "${String(scheme)}". Expected FIRST_ORDER_UPWIND or BOUNDED_SECOND_ORDER_TVD.`
    );
  }
  return scheme as ScalarConvectionScheme;
}

export function assertValidTvdLimiter(limiter: string): TvdLimiterType {
  if (typeof limiter !== 'string' || !VALID_TVD_LIMITERS.has(limiter)) {
    throw new Error(
      `[SCALAR_TRANSPORT_INVALID_TVD_LIMITER] Unsupported tvdLimiter "${String(limiter)}". Expected VAN_LEER, MINMOD, or SUPERBEE.`
    );
  }
  return limiter as TvdLimiterType;
}

/**
 * Evaluates a Sweby (1984) TVD flux limiter psi(r).
 * All limiters satisfy 0 <= psi(r) <= min(2r, 2) for r >= 0, psi(r) = 0 for r <= 0, and psi(1) = 1.
 */
export function evaluateTvdLimiter(r: number, limiter: TvdLimiterType): number {
  if (!Number.isFinite(r) || r <= 0.0) {
    return 0.0;
  }
  switch (limiter) {
    case 'VAN_LEER':
      return (2.0 * r) / (1.0 + r);
    case 'MINMOD':
      return Math.min(1.0, r);
    case 'SUPERBEE':
      return Math.max(0.0, Math.min(2.0 * r, 1.0), Math.min(r, 2.0));
  }
}

/**
 * Distance-weighted Gauss-Green cell-center gradients (exact for linear fields on
 * arbitrarily stretched nonuniform orthogonal meshes).
 */
export function computeWeightedScalarGradients(
  mesh: FvmMesh3D,
  phi: readonly number[],
  options?: {
    phiName?: string;
    rho?: readonly number[];
    laminarViscosity?: readonly number[];
    boundaryValues?: Record<number, number>;
    boundaryConditionTypes?: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'>;
    wallTreatmentMode?: 'LAMINAR' | 'LOG_LAW_WALL_FUNCTIONS' | 'WALL_RESOLVED_LOW_RE' | 'AUTOMATIC_ALL_YPLUS';
    internalGeom?: Map<number, InternalFaceDiffusionGeometry>;
    internalGeomByFace?: readonly (InternalFaceDiffusionGeometry | null | undefined)[];
  }
): Vector3D[] {
  const numCells = mesh.cells.length;
  const grads: Vector3D[] = new Array<Vector3D>(numCells);
  for (let i = 0; i < numCells; i++) grads[i] = { x: 0, y: 0, z: 0 };

  const providedGeomByFace = options?.internalGeomByFace;
  const providedGeomMap = options?.internalGeom;
  const needsLocalGeomCache = !providedGeomByFace && !providedGeomMap;
  const geomCache = needsLocalGeomCache ? new Map<number, InternalFaceDiffusionGeometry>() : undefined;
  let hasSkewOffset = false;

  const lookupGeom = (faceId: number): InternalFaceDiffusionGeometry | undefined => {
    if (providedGeomByFace) return providedGeomByFace[faceId] ?? undefined;
    if (providedGeomMap) return providedGeomMap.get(faceId);
    return geomCache?.get(faceId);
  };

  const evalBoundaryPhiF = (face: FvmMesh3D['faces'][number], owner: number): number => {
    const bcTypeOverride = options?.boundaryConditionTypes?.[face.faceId];
    const hasPrescribedVal =
      options?.boundaryValues !== undefined &&
      Object.prototype.hasOwnProperty.call(options.boundaryValues, face.faceId);
    const isWallFace =
      !face.boundaryType ||
      face.boundaryType === 'WALL' ||
      face.boundaryType === 'WALL_NO_SLIP' ||
      face.boundaryType === 'WALL_MOVING';
    const isLogLawWall =
      isWallFace &&
      bcTypeOverride === undefined &&
      !hasPrescribedVal &&
      (options?.wallTreatmentMode === 'LOG_LAW_WALL_FUNCTIONS' || options?.wallTreatmentMode === 'AUTOMATIC_ALL_YPLUS');
    const isNeumannZero = bcTypeOverride === 'NEUMANN_ZERO' || isLogLawWall;

    if (hasPrescribedVal) {
      return options!.boundaryValues![face.faceId];
    } else if (isNeumannZero) {
      return phi[owner];
    } else if (isWallFace && options?.phiName === 'k') {
      return 0.0;
    } else if (isWallFace && options?.phiName === 'omega' && options.rho && options.laminarViscosity) {
      const oc = mesh.cells[owner].centroid;
      const fc = face.centroid;
      const dx = fc.x - oc.x;
      const dy = fc.y - oc.y;
      const dz = fc.z - oc.z;
      const dProj = Math.abs(dx * face.normal.x + dy * face.normal.y + dz * face.normal.z);
      const dBc = dProj >= 1e-10 && Number.isFinite(dProj) ? dProj : Math.hypot(dx, dy, dz);
      const nu = options.laminarViscosity[owner] / options.rho[owner];
      return Math.min((60.0 * nu) / (SstKomegaConstants.beta1 * Math.pow(Math.max(dBc, 1e-8), 2)), 1e12);
    }
    return phi[owner];
  };

  for (let fIdx = 0; fIdx < mesh.faces.length; fIdx++) {
    const face = mesh.faces[fIdx];
    const owner = face.ownerCellId;
    const neighbor = face.neighborCellId;
    if (owner < 0 || owner >= numCells) continue;

    let phiF: number;
    if (neighbor !== -1) {
      let geom = lookupGeom(face.faceId);
      if (!geom && needsLocalGeomCache) {
        const oc = mesh.cells[owner].centroid;
        const nc = mesh.cells[neighbor].centroid;
        const fc = face.centroid;
        const dO = Math.hypot(fc.x - oc.x, fc.y - oc.y, fc.z - oc.z);
        const dN = Math.hypot(fc.x - nc.x, fc.y - nc.y, fc.z - nc.z);
        const dSum = dO + dN;
        if (!Number.isFinite(dSum) || dSum <= 1e-12) {
          throw new Error(`[SCALAR_TRANSPORT_DEGENERATE_FACE] Zero/invalid distance (${dSum}) between cells ${owner} and ${neighbor}`);
        }
        try {
          geom = decomposeInternalFaceDiffusionGeometry(oc, nc, fc, face.normal, face.area, face.faceId);
        } catch {
          geom = undefined;
        }
        if (geom) {
          geomCache!.set(face.faceId, geom);
        }
      }
      if (geom) {
        const wO = geom.interpWeightOwner;
        phiF = wO * phi[owner] + (1.0 - wO) * phi[neighbor];
        const skewSq =
          geom.skewOffset.x * geom.skewOffset.x +
          geom.skewOffset.y * geom.skewOffset.y +
          geom.skewOffset.z * geom.skewOffset.z;
        if (skewSq > 1e-24) {
          hasSkewOffset = true;
        }
      } else {
        const oc = mesh.cells[owner].centroid;
        const nc = mesh.cells[neighbor].centroid;
        const fc = face.centroid;
        const dO = Math.hypot(fc.x - oc.x, fc.y - oc.y, fc.z - oc.z);
        const dN = Math.hypot(fc.x - nc.x, fc.y - nc.y, fc.z - nc.z);
        phiF = (dN * phi[owner] + dO * phi[neighbor]) / (dO + dN);
      }
    } else {
      phiF = evalBoundaryPhiF(face, owner);
    }

    const fx = phiF * face.normal.x * face.area;
    const fy = phiF * face.normal.y * face.area;
    const fz = phiF * face.normal.z * face.area;
    grads[owner].x += fx;
    grads[owner].y += fy;
    grads[owner].z += fz;
    if (neighbor !== -1) {
      grads[neighbor].x -= fx;
      grads[neighbor].y -= fy;
      grads[neighbor].z -= fz;
    }
  }

  for (let i = 0; i < numCells; i++) {
    const vol = mesh.cells[i].volume;
    if (!Number.isFinite(vol) || vol <= 0) {
      throw new Error(`[SCALAR_TRANSPORT_INVALID_CELL_VOLUME] Invalid volume ${vol} at cell ${i}`);
    }
    grads[i].x /= vol;
    grads[i].y /= vol;
    grads[i].z /= vol;
  }

  if (hasSkewOffset) {
    // Iterative Gauss-Green skewness correction (grad_f . skewOffset) using ping-pong buffers
    let current: Vector3D[] = grads;
    let next: Vector3D[] = new Array<Vector3D>(numCells);
    for (let i = 0; i < numCells; i++) next[i] = { x: 0, y: 0, z: 0 };
    const faces = mesh.faces;
    const cells = mesh.cells;
    const numFaces = faces.length;

    for (let pass = 0; pass < 8; pass++) {
      if (pass > 0) {
        for (let i = 0; i < numCells; i++) {
          const ni = next[i];
          ni.x = 0;
          ni.y = 0;
          ni.z = 0;
        }
      }
      for (let fIdx = 0; fIdx < numFaces; fIdx++) {
        const face = faces[fIdx];
        const owner = face.ownerCellId;
        const neighbor = face.neighborCellId;
        if (owner < 0 || owner >= numCells) continue;

        let phiF: number;
        if (neighbor !== -1) {
          const geom = providedGeomByFace
            ? providedGeomByFace[face.faceId]
            : (providedGeomMap ? providedGeomMap.get(face.faceId) : geomCache!.get(face.faceId));
          if (geom) {
            const wO = geom.interpWeightOwner;
            const wN = 1.0 - wO;
            const gO = current[owner];
            const gN = current[neighbor];
            const gFx = wO * gO.x + wN * gN.x;
            const gFy = wO * gO.y + wN * gN.y;
            const gFz = wO * gO.z + wN * gN.z;
            phiF =
              wO * phi[owner] +
              wN * phi[neighbor] +
              (gFx * geom.skewOffset.x + gFy * geom.skewOffset.y + gFz * geom.skewOffset.z);
          } else {
            const oc = cells[owner].centroid;
            const nc = cells[neighbor].centroid;
            const fc = face.centroid;
            const dO = Math.hypot(fc.x - oc.x, fc.y - oc.y, fc.z - oc.z);
            const dN = Math.hypot(fc.x - nc.x, fc.y - nc.y, fc.z - nc.z);
            phiF = (dN * phi[owner] + dO * phi[neighbor]) / (dO + dN);
          }
        } else {
          phiF = evalBoundaryPhiF(face, owner);
        }

        const nArea = face.area;
        const fx = phiF * face.normal.x * nArea;
        const fy = phiF * face.normal.y * nArea;
        const fz = phiF * face.normal.z * nArea;
        const go = next[owner];
        go.x += fx;
        go.y += fy;
        go.z += fz;
        if (neighbor !== -1) {
          const gn = next[neighbor];
          gn.x -= fx;
          gn.y -= fy;
          gn.z -= fz;
        }
      }
      for (let i = 0; i < numCells; i++) {
        const vol = cells[i].volume;
        const ni = next[i];
        ni.x /= vol;
        ni.y /= vol;
        ni.z /= vol;
      }
      const tmp = current;
      current = next;
      next = tmp;
    }
    return current;
  }

  return grads;
}

/**
 * Computes the TVD upwind-gradient ratio r_f (Darwish & Moukalled 2003) and bounded
 * deferred-correction face increment deltaF = |m_f| * alpha_f * (phi_D - phi_U).
 */
export function computeTvdFaceReconstruction(
  phiU: number,
  phiD: number,
  gradU: Vector3D,
  xU: Vector3D,
  xD: Vector3D,
  dU: number,
  dD: number,
  limiter: TvdLimiterType
): {
  readonly r: number;
  readonly psi: number;
  readonly alpha: number;
  readonly phiFace: number;
  readonly limitedExtremum: boolean;
} {
  const deltaPhi = phiD - phiU;
  if (!Number.isFinite(deltaPhi) || Math.abs(deltaPhi) <= 1e-15) {
    return { r: 0.0, psi: 0.0, alpha: 0.0, phiFace: phiU, limitedExtremum: false };
  }
  const dSum = dU + dD;
  if (!Number.isFinite(dSum) || dSum <= 1e-12) {
    throw new Error(`[SCALAR_TRANSPORT_DEGENERATE_FACE] Invalid TVD face distances dU=${dU}, dD=${dD}.`);
  }
  const dx = xD.x - xU.x;
  const dy = xD.y - xU.y;
  const dz = xD.z - xU.z;
  const gradDotD = gradU.x * dx + gradU.y * dy + gradU.z * dz;

  // Darwish & Moukalled (2003) unstructured upwind ratio:
  // reduces identically to (phi_U - phi_UU)/(phi_D - phi_U) on uniform 1D grids,
  // and equals exactly 1.0 for any linear field on nonuniform meshes.
  const r = (2.0 * gradDotD) / deltaPhi - 1.0;
  const psi = evaluateTvdLimiter(r, limiter);
  const wD = dU / dSum;
  // Strict convex bound 0 <= alpha <= 1 guarantees min(phiU, phiD) <= phiFace <= max(phiU, phiD)
  // without altering smooth monotone second-order accuracy (where wD * psi ~ wD < 1).
  const alpha = Math.max(0.0, Math.min(1.0, wD * psi));
  const phiFace = phiU + alpha * deltaPhi;

  return {
    r,
    psi,
    alpha,
    phiFace,
    limitedExtremum: r <= 0.0
  };
}

export class ScalarTransportDiscretizer {
  public static assemble(
    mesh: FvmMesh3D,
    config: ScalarTransportConfig,
    phi: number[]
  ): LinearSystem {
    return ScalarTransportDiscretizer.assembleWithDiagnostics(mesh, config, phi).system;
  }

  public static assembleWithDiagnostics(
    mesh: FvmMesh3D,
    config: ScalarTransportConfig,
    phi: number[]
  ): ScalarTransportAssemblyResult {
    if (!Number.isFinite(config.relaxation) || config.relaxation <= 0 || config.relaxation > 1) {
      throw new Error(`[SCALAR_TRANSPORT_INVALID_RELAXATION] relaxation must be finite in (0, 1], got ${config.relaxation}`);
    }
    if (
      config.wallTreatmentMode !== undefined &&
      config.wallTreatmentMode !== 'LAMINAR' &&
      config.wallTreatmentMode !== 'LOG_LAW_WALL_FUNCTIONS' &&
      config.wallTreatmentMode !== 'WALL_RESOLVED_LOW_RE' &&
      config.wallTreatmentMode !== 'AUTOMATIC_ALL_YPLUS'
    ) {
      throw new Error(`[SCALAR_TRANSPORT_INVALID_WALL_MODE] Unsupported wallTreatmentMode "${String(config.wallTreatmentMode)}".`);
    }

    const convectionScheme: ScalarConvectionScheme =
      config.convectionScheme !== undefined
        ? assertValidScalarConvectionScheme(config.convectionScheme)
        : 'FIRST_ORDER_UPWIND';

    const tvdLimiter: TvdLimiterType | null =
      convectionScheme === 'BOUNDED_SECOND_ORDER_TVD'
        ? assertValidTvdLimiter(config.tvdLimiter ?? 'VAN_LEER')
        : null;

    const numCells = mesh.cells.length;
    if (
      config.rho.length !== numCells ||
      config.u.length !== numCells ||
      config.gamma.length !== numCells ||
      config.source.length !== numCells ||
      phi.length !== numCells ||
      (config.sourceLinear !== undefined && config.sourceLinear.length !== numCells) ||
      (config.laminarViscosity !== undefined && config.laminarViscosity.length !== numCells)
    ) {
      throw new Error(`[SCALAR_TRANSPORT_FIELD_MISMATCH] All cell arrays must match mesh cell count (${numCells}).`);
    }

    let minCellPhi = Infinity;
    let maxCellPhi = -Infinity;
    for (let i = 0; i < numCells; i++) {
      const vol = mesh.cells[i].volume;
      if (!Number.isFinite(vol) || vol <= 0) {
        throw new Error(`[SCALAR_TRANSPORT_INVALID_CELL_VOLUME] Invalid volume ${vol} at cell ${i}`);
      }
      if (!Number.isFinite(config.rho[i]) || config.rho[i] <= 0) {
        throw new Error(`[SCALAR_TRANSPORT_INVALID_RHO] Invalid density ${config.rho[i]} at cell ${i}`);
      }
      if (!Number.isFinite(config.gamma[i]) || config.gamma[i] < 0) {
        throw new Error(`[SCALAR_TRANSPORT_INVALID_GAMMA] Invalid diffusivity ${config.gamma[i]} at cell ${i}`);
      }
      if (!Number.isFinite(config.source[i]) || !Number.isFinite(phi[i])) {
        throw new Error(`[SCALAR_TRANSPORT_NONFINITE_FIELD] Non-finite source or phi at cell ${i}`);
      }
      if (config.requireStrictlyPositiveScalar && phi[i] <= 0) {
        throw new Error(`[SCALAR_TRANSPORT_NONPOSITIVE_SCALAR] ${config.phiName} must be strictly positive at cell ${i}, got ${phi[i]}`);
      }
      if (config.requireNonNegativeScalar && phi[i] < 0) {
        throw new Error(`[SCALAR_TRANSPORT_NEGATIVE_SCALAR] ${config.phiName} must be non-negative at cell ${i}, got ${phi[i]}`);
      }
      if (config.sourceLinear && !Number.isFinite(config.sourceLinear[i])) {
        throw new Error(`[SCALAR_TRANSPORT_NONFINITE_SOURCE_LINEAR] Non-finite sourceLinear at cell ${i}`);
      }
      if (phi[i] < minCellPhi) minCellPhi = phi[i];
      if (phi[i] > maxCellPhi) maxCellPhi = phi[i];
    }

    const enableNonOrthCorr = config.enableNonOrthogonalCorrection !== false;

    // Pre-decompose internal face diffusion geometry (fail-closed on inverted, degenerate, or >85 deg faces)
    const internalGeom = new Map<number, InternalFaceDiffusionGeometry>();
    let nonOrthogonalFaces = 0;
    let maxNonOrthogonalityDeg = 0;
    let hasAnySkewedBoundaryFace = false;

    for (const face of mesh.faces) {
      const owner = face.ownerCellId;
      const neighbor = face.neighborCellId;
      if (owner < 0 || owner >= numCells) {
        throw new Error(`[SCALAR_TRANSPORT_INVALID_FACE] ownerCellId ${owner} out of range [0, ${numCells})`);
      }
      if (neighbor === -1) {
        if (enableNonOrthCorr) {
          const bGeom = decomposeBoundaryFaceDiffusionGeometry(
            mesh.cells[owner].centroid,
            face.centroid,
            face.normal,
            face.faceId
          );
          if (bGeom.isSkewed) hasAnySkewedBoundaryFace = true;
        }
        continue;
      }
      if (neighbor < 0 || neighbor >= numCells) {
        throw new Error(`[SCALAR_TRANSPORT_INVALID_FACE] neighborCellId ${neighbor} out of range [0, ${numCells})`);
      }
      let geom: InternalFaceDiffusionGeometry;
      try {
        geom = decomposeInternalFaceDiffusionGeometry(
          mesh.cells[owner].centroid,
          mesh.cells[neighbor].centroid,
          face.centroid,
          face.normal,
          face.area,
          face.faceId
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('NON_ORTHOGONAL_DEGENERATE_FACE')) {
          throw new Error(`[SCALAR_TRANSPORT_DEGENERATE_FACE] ${msg}`);
        }
        throw err;
      }
      internalGeom.set(face.faceId, geom);
      if (geom.isNonOrthogonal) {
        nonOrthogonalFaces++;
        if (geom.nonOrthogonalityDeg > maxNonOrthogonalityDeg) {
          maxNonOrthogonalityDeg = geom.nonOrthogonalityDeg;
        }
      }
    }

    const needGradients =
      convectionScheme === 'BOUNDED_SECOND_ORDER_TVD' ||
      (enableNonOrthCorr && (nonOrthogonalFaces > 0 || hasAnySkewedBoundaryFace));

    const gradPhi: Vector3D[] | null = needGradients
      ? computeWeightedScalarGradients(mesh, phi, {
          phiName: config.phiName,
          rho: config.rho,
          laminarViscosity: config.laminarViscosity,
          boundaryValues: config.boundaryValues,
          boundaryConditionTypes: config.boundaryConditionTypes,
          wallTreatmentMode: config.wallTreatmentMode,
          internalGeom
        })
      : null;

    const matrix = new SparseMatrix(numCells, numCells);
    const b = new Array<number>(numCells).fill(0);

    let totalInternalFaces = 0;
    let smoothTvdFaces = 0;
    let limitedExtremumFaces = 0;
    let flatOrZeroFluxFaces = 0;
    let maxLimiterPsi = 0;
    let maxEffectiveWeightAlpha = 0;
    let minFacePhi = Infinity;
    let maxFacePhi = -Infinity;
    let faceValuesBounded = true;
    let deferredCorrectionLinf = 0;
    let netDeferredFluxImbalance = 0;
    let nonOrthogonalCorrectionLinf = 0;
    let nonOrthOwnerSum = 0;
    let nonOrthNeighborSum = 0;
    let tvdPositivityLimitedFaces = 0;
    let maxTransientPatankarImbalance = 0;

    const preservePositivity = Boolean(config.requireNonNegativeScalar || config.requireStrictlyPositiveScalar);
    interface BufferedTvdFlux {
      upwindId: number;
      downwindId: number;
      deltaF: number;
    }
    interface BufferedNonOrthFlux {
      owner: number;
      neighbor: number;
      qNonOrth: number;
    }
    const bufferedTvdFluxes: BufferedTvdFlux[] = [];
    const bufferedNonOrthFluxes: BufferedNonOrthFlux[] = [];

    for (const face of mesh.faces) {
      const owner = face.ownerCellId;
      const neighbor = face.neighborCellId;
      if (owner < 0 || owner >= numCells) {
        throw new Error(`[SCALAR_TRANSPORT_INVALID_FACE] ownerCellId ${owner} out of range [0, ${numCells})`);
      }

      if (neighbor === -1) {
        const bcTypeOverride = config.boundaryConditionTypes?.[face.faceId];
        const hasPrescribedVal =
          config.boundaryValues !== undefined &&
          Object.prototype.hasOwnProperty.call(config.boundaryValues, face.faceId);
        const prescribedPhi = hasPrescribedVal ? config.boundaryValues![face.faceId] : undefined;

        if (prescribedPhi !== undefined && !Number.isFinite(prescribedPhi)) {
          throw new Error(`[SCALAR_TRANSPORT_NONFINITE_BC] Non-finite boundary value for face ${face.faceId}`);
        }

        const isWallFace = !face.boundaryType || face.boundaryType === 'WALL' || face.boundaryType === 'WALL_NO_SLIP' || face.boundaryType === 'WALL_MOVING';
        const isLogLawWall = isWallFace && bcTypeOverride === undefined && !hasPrescribedVal && (config.wallTreatmentMode === 'LOG_LAW_WALL_FUNCTIONS' || config.wallTreatmentMode === 'AUTOMATIC_ALL_YPLUS');
        const isNeumannZero = bcTypeOverride === 'NEUMANN_ZERO' || isLogLawWall;
        const useOwnerVelocityOutflow =
          !isWallFace &&
          isNeumannZero &&
          (face.boundaryType === 'OUTLET' ||
            face.boundaryType === 'PRESSURE_OUTLET' ||
            face.boundaryType === 'FARFIELD' ||
            face.boundaryType === 'PRESSURE_FARFIELD');

        // Boundary convective flux (first-order upwind: exact for Dirichlet inflow and zero-gradient outflow)
        if (config.includeBoundaryConvection || hasPrescribedVal || isNeumannZero) {
          const u_bc = isWallFace
            ? { x: face.u_bc ?? 0.0, y: face.v_bc ?? 0.0, z: face.w_bc ?? 0.0 }
            : useOwnerVelocityOutflow
              ? { x: config.u[owner].x, y: config.u[owner].y, z: config.u[owner].z }
              : {
                  x: face.u_bc ?? config.u[owner].x,
                  y: face.v_bc ?? config.u[owner].y,
                  z: face.w_bc ?? config.u[owner].z
                };
          const flux = config.rho[owner] * (u_bc.x * face.normal.x + u_bc.y * face.normal.y + u_bc.z * face.normal.z) * face.area;
          if (flux >= 0) {
            // Outflow: upwind uses owner cell value
            matrix.add(owner, owner, flux);
          } else {
            // Inflow: upwind uses prescribed boundary value (or owner value for Neumann zero-gradient)
            const phiIn = isNeumannZero ? phi[owner] : (prescribedPhi ?? 0.0);
            b[owner] += (-flux) * phiIn;
          }
        }

        if (isNeumannZero) {
          // Zero diffusive flux (dphi/dn = 0)
          continue;
        }

        // Boundary condition (Dirichlet): use normal wall distance with Euclidean fallback
        const dx_bc = face.centroid.x - mesh.cells[owner].centroid.x;
        const dy_bc = face.centroid.y - mesh.cells[owner].centroid.y;
        const dz_bc = face.centroid.z - mesh.cells[owner].centroid.z;
        const dProj = Math.abs(dx_bc * face.normal.x + dy_bc * face.normal.y + dz_bc * face.normal.z);
        const d_bc = dProj >= 1e-10 && Number.isFinite(dProj)
          ? dProj
          : Math.sqrt(dx_bc * dx_bc + dy_bc * dy_bc + dz_bc * dz_bc);

        // On no-slip viscous walls (Low-Re / laminar), nu_t|_wall = 0 so wall diffusive flux uses molecular mu.
        const useMolecularWallMu = isWallFace && !hasPrescribedVal && config.laminarViscosity !== undefined;
        const gamma_f = useMolecularWallMu ? config.laminarViscosity![owner] : config.gamma[owner];
        if (!Number.isFinite(gamma_f) || gamma_f < 0) {
          throw new Error(`[SCALAR_TRANSPORT_INVALID_MU] Invalid wall diffusivity ${gamma_f} at cell ${owner}`);
        }
        const diffFlux = (gamma_f * face.area) / Math.max(d_bc, 1e-9);

        matrix.add(owner, owner, diffFlux);

        if (prescribedPhi !== undefined) {
          let effectivePrescribed = prescribedPhi;
          if (enableNonOrthCorr && gradPhi) {
            const bGeom = decomposeBoundaryFaceDiffusionGeometry(
              mesh.cells[owner].centroid,
              face.centroid,
              face.normal,
              face.faceId
            );
            if (bGeom.isSkewed) {
              const gO = gradPhi[owner];
              effectivePrescribed -= gO.x * bGeom.dParallel.x + gO.y * bGeom.dParallel.y + gO.z * bGeom.dParallel.z;
            }
          }
          b[owner] += diffFlux * effectivePrescribed;
          continue;
        }

        // Default fixed value boundary (Wall = 0 for k, Wilcox/Menter wall value for omega using molecular nu = mu / rho)
        if (config.phiName === 'omega' && isWallFace) {
          const muMol = config.laminarViscosity ? config.laminarViscosity[owner] : config.gamma[owner];
          if (!Number.isFinite(muMol) || muMol < 0) {
            throw new Error(`[SCALAR_TRANSPORT_INVALID_MU] Invalid laminar viscosity ${muMol} at cell ${owner}`);
          }
          const nu = muMol / config.rho[owner];
          const omegaWall = (60.0 * nu) / (SstKomegaConstants.beta1 * Math.pow(Math.max(d_bc, 1e-8), 2));
          b[owner] += diffFlux * Math.min(omegaWall, 1e12);
        } else if (config.phiName === 'omega') {
          const phiFarfield = Math.max(phi[owner], 1.0);
          b[owner] += diffFlux * phiFarfield;
        }
        continue;
      }

      if (neighbor < 0 || neighbor >= numCells) {
        throw new Error(`[SCALAR_TRANSPORT_INVALID_FACE] neighborCellId ${neighbor} out of range [0, ${numCells})`);
      }

      totalInternalFaces++;

      // 1. Implicit First-Order Upwind M-matrix convection operator
      const rho_f = 0.5 * (config.rho[owner] + config.rho[neighbor]);
      const u_f = {
        x: 0.5 * (config.u[owner].x + config.u[neighbor].x),
        y: 0.5 * (config.u[owner].y + config.u[neighbor].y),
        z: 0.5 * (config.u[owner].z + config.u[neighbor].z)
      };
      const flux = rho_f * (u_f.x * face.normal.x + u_f.y * face.normal.y + u_f.z * face.normal.z) * face.area;

      const a_conv_owner = Math.max(flux, 0);
      const a_conv_neighbor = Math.max(-flux, 0);

      // 2. Diffusion (Jasak 1996 over-relaxed orthogonal + deferred non-orthogonal decomposition)
      const oc = mesh.cells[owner].centroid;
      const nc = mesh.cells[neighbor].centroid;
      const fc = face.centroid;
      const dOwner = Math.hypot(fc.x - oc.x, fc.y - oc.y, fc.z - oc.z);
      const dNeighbor = Math.hypot(fc.x - nc.x, fc.y - nc.y, fc.z - nc.z);
      const dTotal = dOwner + dNeighbor;
      if (!Number.isFinite(dTotal) || dTotal <= 1e-12) {
        throw new Error(`[SCALAR_TRANSPORT_DEGENERATE_FACE] Zero/invalid distance (${dTotal}) between cells ${owner} and ${neighbor}`);
      }

      const geom = internalGeom.get(face.faceId)!;
      const gamma_f = 0.5 * (config.gamma[owner] + config.gamma[neighbor]);
      const diffFlux = enableNonOrthCorr
        ? (gamma_f * geom.eMag) / geom.dMag
        : (gamma_f * face.area) / dTotal;

      // Matrix coefficients: a_P * phi_P + Sum(a_N * phi_N) = b
      matrix.add(owner, neighbor, -(a_conv_neighbor + diffFlux));
      matrix.add(neighbor, owner, -(a_conv_owner + diffFlux));

      matrix.add(owner, owner, a_conv_owner + diffFlux);
      matrix.add(neighbor, neighbor, a_conv_neighbor + diffFlux);

      // Exact skew-symmetric deferred cross-diffusion correction across non-orthogonal internal face
      if (enableNonOrthCorr && geom.isNonOrthogonal && gradPhi) {
        const wO = geom.interpWeightOwner;
        const wN = 1.0 - wO;
        const gxF = wO * gradPhi[owner].x + wN * gradPhi[neighbor].x;
        const gyF = wO * gradPhi[owner].y + wN * gradPhi[neighbor].y;
        const gzF = wO * gradPhi[owner].z + wN * gradPhi[neighbor].z;
        const qNonOrth = gamma_f * (gxF * geom.tVec.x + gyF * geom.tVec.y + gzF * geom.tVec.z);
        if (!Number.isFinite(qNonOrth)) {
          throw new Error(`[SCALAR_TRANSPORT_NONFINITE_NONORTH_FLUX] Non-finite cross-diffusion flux on face ${face.faceId}`);
        }
        if (preservePositivity) {
          bufferedNonOrthFluxes.push({ owner, neighbor, qNonOrth });
        } else {
          b[owner] += qNonOrth;
          b[neighbor] -= qNonOrth;
          nonOrthOwnerSum += qNonOrth;
          nonOrthNeighborSum -= qNonOrth;
          const absQ = Math.abs(qNonOrth);
          if (absQ > nonOrthogonalCorrectionLinf) nonOrthogonalCorrectionLinf = absQ;
        }
      }

      // 3. Optional Bounded Second-Order TVD Deferred Correction (exact skew-symmetric conservative RHS)
      if (convectionScheme === 'BOUNDED_SECOND_ORDER_TVD' && gradPhi && tvdLimiter) {
        const absFlux = Math.abs(flux);
        if (absFlux <= 1e-15) {
          flatOrZeroFluxFaces++;
        } else {
          const upwindId = flux >= 0 ? owner : neighbor;
          const downwindId = flux >= 0 ? neighbor : owner;
          const dU = flux >= 0 ? dOwner : dNeighbor;
          const dD = flux >= 0 ? dNeighbor : dOwner;
          const recon = computeTvdFaceReconstruction(
            phi[upwindId],
            phi[downwindId],
            gradPhi[upwindId],
            mesh.cells[upwindId].centroid,
            mesh.cells[downwindId].centroid,
            dU,
            dD,
            tvdLimiter
          );

          const lo = Math.min(phi[upwindId], phi[downwindId]) - 1e-12 * Math.max(1.0, Math.abs(phi[upwindId]), Math.abs(phi[downwindId]));
          const hi = Math.max(phi[upwindId], phi[downwindId]) + 1e-12 * Math.max(1.0, Math.abs(phi[upwindId]), Math.abs(phi[downwindId]));
          if (recon.phiFace < lo || recon.phiFace > hi || !Number.isFinite(recon.phiFace)) {
            faceValuesBounded = false;
          }
          if (recon.phiFace < minFacePhi) minFacePhi = recon.phiFace;
          if (recon.phiFace > maxFacePhi) maxFacePhi = recon.phiFace;
          if (recon.psi > maxLimiterPsi) maxLimiterPsi = recon.psi;
          if (recon.alpha > maxEffectiveWeightAlpha) maxEffectiveWeightAlpha = recon.alpha;

          if (Math.abs(phi[downwindId] - phi[upwindId]) <= 1e-15) {
            flatOrZeroFluxFaces++;
          } else if (recon.limitedExtremum) {
            limitedExtremumFaces++;
          } else {
            smoothTvdFaces++;
          }

          // deltaF = |m_f| * (phi_f^TVD - phi_U) leaving upwind cell and entering downwind cell.
          const deltaF = absFlux * recon.alpha * (phi[downwindId] - phi[upwindId]);
          if (!Number.isFinite(deltaF)) {
            throw new Error(`[SCALAR_TRANSPORT_NONFINITE_TVD_FLUX] Non-finite TVD correction on face ${face.faceId}`);
          }
          if (preservePositivity) {
            bufferedTvdFluxes.push({ upwindId, downwindId, deltaF });
          } else {
            b[upwindId] -= deltaF;
            b[downwindId] += deltaF;
            netDeferredFluxImbalance += (-deltaF) + deltaF;
            const absDeltaF = Math.abs(deltaF);
            if (absDeltaF > deferredCorrectionLinf) deferredCorrectionLinf = absDeltaF;
          }
        }
      } else {
        const upwindVal = flux >= 0 ? phi[owner] : phi[neighbor];
        if (upwindVal < minFacePhi) minFacePhi = upwindVal;
        if (upwindVal > maxFacePhi) maxFacePhi = upwindVal;
      }
    }

    // 4a. Source terms (preserving boundary RHS via +=)
    for (let i = 0; i < numCells; i++) {
      const vol = mesh.cells[i].volume;
      b[i] += config.source[i] * vol;

      if (config.sourceLinear) {
        const sp = config.sourceLinear[i];
        if (sp <= 0) {
          // Move negative linearized sink implicitly onto the diagonal to preserve M-matrix dominance
          matrix.add(i, i, -sp * vol);
        } else {
          b[i] += sp * phi[i] * vol;
        }
      }
    }

    // 4b. Tier-A symmetric positivity-preserving TVD flux limiting & Tier-B Patankar non-orthogonal splitting
    // Only applied when requireNonNegativeScalar || requireStrictlyPositiveScalar is active.
    // Leaves genuine negative adversarial RHS unmasked so negativeRhsCount exposes it.
    if (preservePositivity && (bufferedTvdFluxes.length > 0 || bufferedNonOrthFluxes.length > 0)) {
      const relaxFactor = (1.0 - config.relaxation) / config.relaxation;
      const cellBudget = new Array<number>(numCells);
      for (let i = 0; i < numCells; i++) {
        const apBase = matrix.get(i, i);
        const relaxTerm = relaxFactor * apBase * phi[i];
        const rawRhs = b[i] + relaxTerm;
        if (rawRhs >= 0.0) {
          cellBudget[i] = rawRhs;
        } else {
          let neighborInflow = 0.0;
          for (const [col, val] of matrix.rowAccess(i).entries()) {
            if (col !== i && val < 0.0) {
              neighborInflow += (-val) * Math.max(phi[col], 0.0);
            }
          }
          cellBudget[i] = Math.max(rawRhs + neighborInflow, 0.0);
        }
      }

      // Tier-B: Non-orthogonal cross-diffusion deferred flux (apply positive side first; Patankar-split negative excess)
      const nonOrthOutflow = new Array<number>(numCells).fill(0.0);
      for (const nf of bufferedNonOrthFluxes) {
        if (nf.qNonOrth >= 0) {
          b[nf.owner] += nf.qNonOrth;
          cellBudget[nf.owner] += nf.qNonOrth;
          nonOrthOutflow[nf.neighbor] += nf.qNonOrth;
        } else {
          const absQ = -nf.qNonOrth;
          b[nf.neighbor] += absQ;
          cellBudget[nf.neighbor] += absQ;
          nonOrthOutflow[nf.owner] += absQ;
        }
      }
      const nonOrthTheta = new Array<number>(numCells).fill(1.0);
      for (let i = 0; i < numCells; i++) {
        if (nonOrthOutflow[i] > cellBudget[i] && nonOrthOutflow[i] > 0) {
          const excess = nonOrthOutflow[i] - cellBudget[i];
          const phiScale = Math.max(Math.abs(phi[i]), 1e-30);
          matrix.add(i, i, excess / phiScale);
          if (excess > maxTransientPatankarImbalance) maxTransientPatankarImbalance = excess;
          nonOrthTheta[i] = cellBudget[i] / nonOrthOutflow[i];
        }
      }
      for (const nf of bufferedNonOrthFluxes) {
        let appliedQ: number;
        if (nf.qNonOrth >= 0) {
          const qNeg = nf.qNonOrth * nonOrthTheta[nf.neighbor];
          b[nf.neighbor] -= qNeg;
          cellBudget[nf.neighbor] = Math.max(cellBudget[nf.neighbor] - qNeg, 0.0);
          nonOrthOwnerSum += nf.qNonOrth;
          nonOrthNeighborSum -= qNeg;
          appliedQ = Math.max(Math.abs(nf.qNonOrth), Math.abs(qNeg));
        } else {
          const absQ = -nf.qNonOrth;
          const qNeg = absQ * nonOrthTheta[nf.owner];
          b[nf.owner] -= qNeg;
          cellBudget[nf.owner] = Math.max(cellBudget[nf.owner] - qNeg, 0.0);
          nonOrthOwnerSum -= qNeg;
          nonOrthNeighborSum += absQ;
          appliedQ = Math.max(absQ, qNeg);
        }
        if (appliedQ > nonOrthogonalCorrectionLinf) nonOrthogonalCorrectionLinf = appliedQ;
      }

      // Tier-A: Exact symmetric flux-factor theta_i in [0, 1] for TVD deferred corrections (zero net imbalance = 0)
      if (bufferedTvdFluxes.length > 0) {
        const tvdOutflow = new Array<number>(numCells).fill(0.0);
        for (const tf of bufferedTvdFluxes) {
          if (tf.deltaF >= 0) {
            tvdOutflow[tf.upwindId] += tf.deltaF;
          } else {
            tvdOutflow[tf.downwindId] += -tf.deltaF;
          }
        }
        const tvdTheta = new Array<number>(numCells).fill(1.0);
        // Antitone/monotone-downward fixed-point sweeps include positive incoming TVD fluxes from
        // neighbor cells, guaranteeing cellBudget[i] + inflow_i(theta) - theta[i]*outflow[i] >= 0
        // without over-clipping smooth regions where convective TVD inflow balances TVD outflow.
        for (let pass = 0; pass < 8; pass++) {
          const tvdInflow = new Array<number>(numCells).fill(0.0);
          for (const tf of bufferedTvdFluxes) {
            if (tf.deltaF >= 0) {
              tvdInflow[tf.downwindId] += tf.deltaF * tvdTheta[tf.upwindId];
            } else {
              tvdInflow[tf.upwindId] += (-tf.deltaF) * tvdTheta[tf.downwindId];
            }
          }
          let maxDeltaTheta = 0.0;
          for (let i = 0; i < numCells; i++) {
            const nextTheta =
              tvdOutflow[i] > cellBudget[i] + tvdInflow[i] && tvdOutflow[i] > 0
                ? Math.max(0.0, Math.min(1.0, (cellBudget[i] + tvdInflow[i]) / tvdOutflow[i]))
                : 1.0;
            const capped = Math.min(tvdTheta[i], nextTheta);
            const diff = Math.abs(tvdTheta[i] - capped);
            if (diff > maxDeltaTheta) maxDeltaTheta = diff;
            tvdTheta[i] = capped;
          }
          if (maxDeltaTheta <= 1e-13) break;
        }
        for (const tf of bufferedTvdFluxes) {
          const theta = tf.deltaF >= 0 ? tvdTheta[tf.upwindId] : tvdTheta[tf.downwindId];
          if (theta < 1.0 - 1e-12) tvdPositivityLimitedFaces++;
          const limitedDeltaF = tf.deltaF * theta;
          b[tf.upwindId] -= limitedDeltaF;
          b[tf.downwindId] += limitedDeltaF;
          netDeferredFluxImbalance += (-limitedDeltaF) + limitedDeltaF;
          const absD = Math.abs(limitedDeltaF);
          if (absD > deferredCorrectionLinf) deferredCorrectionLinf = absD;
        }
      }
    }

    const unrelaxedMatrix = new SparseMatrix(numCells, numCells);
    for (let i = 0; i < numCells; i++) {
      for (const [col, val] of matrix.rowAccess(i).entries()) {
        unrelaxedMatrix.set(i, col, val);
      }
    }
    const unrelaxedB = [...b];

    for (let i = 0; i < numCells; i++) {
      // Implicit under-relaxation: (a_P / alpha) * phi_P + Sum(a_N * phi_N) = b + ((1 - alpha) / alpha) * a_P * phi_prev
      const ap = matrix.get(i, i);
      matrix.set(i, i, ap / config.relaxation);
      b[i] += (1.0 - config.relaxation) * (ap / config.relaxation) * phi[i];
    }

    // 5. Optional algebraic cell-center Dirichlet overrides (e.g., equilibrium log-law omega_P = u_tau/(sqrt(beta*)*kappa*d_w))
    if (config.cellValueOverrides) {
      for (const [cellKey, targetVal] of Object.entries(config.cellValueOverrides)) {
        const cellIdx = Number(cellKey);
        if (!Number.isInteger(cellIdx) || cellIdx < 0 || cellIdx >= numCells || !Number.isFinite(targetVal)) {
          throw new Error(
            `[SCALAR_TRANSPORT_INVALID_CELL_OVERRIDE] Invalid cell override (${cellKey} -> ${targetVal}) for numCells=${numCells}`
          );
        }
        const existingCols = Array.from(matrix.rowAccess(cellIdx).keys());
        for (const col of existingCols) {
          matrix.set(cellIdx, col, 0.0);
        }
        matrix.set(cellIdx, cellIdx, 1.0);
        b[cellIdx] = targetVal;

        const existingUnrelaxedCols = Array.from(unrelaxedMatrix.rowAccess(cellIdx).keys());
        for (const col of existingUnrelaxedCols) {
          unrelaxedMatrix.set(cellIdx, col, 0.0);
        }
        unrelaxedMatrix.set(cellIdx, cellIdx, 1.0);
        unrelaxedB[cellIdx] = targetVal;
      }
    }

    let minRhsB = Infinity;
    let negativeRhsCount = 0;
    for (let i = 0; i < numCells; i++) {
      if (b[i] < minRhsB) minRhsB = b[i];
      if (b[i] < 0) negativeRhsCount++;
    }

    return {
      system: {
        matrix,
        rhs: new SparseVector(b),
        initialGuess: new SparseVector(phi)
      },
      unrelaxedSystem: {
        matrix: unrelaxedMatrix,
        rhs: new SparseVector(unrelaxedB),
        initialGuess: new SparseVector(phi)
      },
      diagnostics: {
        convectionScheme,
        tvdLimiter,
        totalInternalFaces,
        smoothTvdFaces,
        limitedExtremumFaces,
        flatOrZeroFluxFaces,
        maxLimiterPsi,
        maxEffectiveWeightAlpha,
        minFacePhi: Number.isFinite(minFacePhi) ? minFacePhi : 0,
        maxFacePhi: Number.isFinite(maxFacePhi) ? maxFacePhi : 0,
        minCellPhi: Number.isFinite(minCellPhi) ? minCellPhi : 0,
        maxCellPhi: Number.isFinite(maxCellPhi) ? maxCellPhi : 0,
        faceValuesBounded,
        deferredCorrectionLinf,
        netDeferredFluxImbalance,
        nonOrthogonalFaces,
        maxNonOrthogonalityDeg,
        nonOrthogonalCorrectionLinf,
        netNonOrthogonalFluxImbalance: nonOrthOwnerSum + nonOrthNeighborSum,
        minRhsB: Number.isFinite(minRhsB) ? minRhsB : 0,
        negativeRhsCount,
        tvdPositivityLimitedFaces,
        maxTransientPatankarImbalance
      }
    };
  }
}
