/**
 * SECP Industrial OS v2 — CFD FVM Engine
 * Non-Orthogonal Diffusion Decomposition (Jasak 1996 / Ferziger & Peric)
 *
 * For an internal face with cell-center vector d = x_N - x_P and area vector
 * S_f = A_f * n_f oriented from owner P to neighbor N:
 *
 *   S_f = E_f + T_f   (over-relaxed decomposition, exact identity)
 *   E_f = (|S_f|^2 / (d . S_f)) * d,   |E_f| = A_f / cos(theta)
 *   T_f = S_f - E_f,                   T_f . S_f = 0
 *
 * Implicit orthogonal conductance:  D_orth = Gamma_f * |E_f| / |d|
 * Explicit cross-diffusion flux:    Q_nonorth = Gamma_f * (grad_phi)_f . T_f
 *   owner RHS    += Q_nonorth
 *   neighbor RHS -= Q_nonorth
 *
 * Guarantees:
 *   1. Exact machine-precision flux conservation across every internal face.
 *   2. Exact zero cross-diffusion (bit-for-bit identical to orthogonal FVM) when theta = 0.
 *   3. Exact reproduction of arbitrary linear fields on non-orthogonal and skewed meshes.
 *   4. Fail-closed rejection on inverted faces (d . S_f <= 0), extreme non-orthogonality
 *      (theta > MAX_SUPPORTED_NON_ORTHOGONALITY_DEG), zero distances, or non-finite inputs.
 */

import { Vector3D } from '../Fvm3DTypes';

export const MAX_SUPPORTED_NON_ORTHOGONALITY_DEG = 85.0;
const ORTHOGONALITY_EPS = 1e-12;

export interface InternalFaceDiffusionGeometry {
  readonly dVec: Vector3D;
  readonly dMag: number;
  readonly eMag: number;
  readonly tVec: Vector3D;
  readonly tMag: number;
  readonly cosTheta: number;
  readonly nonOrthogonalityDeg: number;
  readonly isNonOrthogonal: boolean;
  readonly interpWeightOwner: number; // weight w_P for phi_f = w_P * phi_P + (1 - w_P) * phi_N
  readonly skewOffset: Vector3D; // x_f - x_int (zero when face centroid lies on P-N segment)
}

export interface BoundaryFaceDiffusionGeometry {
  readonly dPerp: number;
  readonly dParallel: Vector3D;
  readonly isSkewed: boolean;
}

export function decomposeInternalFaceDiffusionGeometry(
  xOwner: Vector3D,
  xNeighbor: Vector3D,
  faceCentroid: Vector3D,
  normal: Vector3D,
  area: number,
  faceId: number
): InternalFaceDiffusionGeometry {
  if (
    !Number.isFinite(xOwner.x) || !Number.isFinite(xOwner.y) || !Number.isFinite(xOwner.z) ||
    !Number.isFinite(xNeighbor.x) || !Number.isFinite(xNeighbor.y) || !Number.isFinite(xNeighbor.z) ||
    !Number.isFinite(faceCentroid.x) || !Number.isFinite(faceCentroid.y) || !Number.isFinite(faceCentroid.z) ||
    !Number.isFinite(normal.x) || !Number.isFinite(normal.y) || !Number.isFinite(normal.z) ||
    !Number.isFinite(area) || area <= 0
  ) {
    throw new Error(`[NON_ORTHOGONAL_NONFINITE_GEOMETRY] Non-finite or non-positive face geometry on face ${faceId}.`);
  }

  const nMag = Math.hypot(normal.x, normal.y, normal.z);
  if (!Number.isFinite(nMag) || nMag < 0.9 || nMag > 1.1) {
    throw new Error(`[NON_ORTHOGONAL_INVALID_NORMAL] Invalid unit normal magnitude ${nMag} on face ${faceId}.`);
  }
  const nx = normal.x / nMag;
  const ny = normal.y / nMag;
  const nz = normal.z / nMag;

  const dx = xNeighbor.x - xOwner.x;
  const dy = xNeighbor.y - xOwner.y;
  const dz = xNeighbor.z - xOwner.z;
  const dMag = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(dMag) || dMag <= 1e-12) {
    throw new Error(`[NON_ORTHOGONAL_DEGENERATE_FACE] Zero/degenerate cell-center distance (${dMag}) on face ${faceId}.`);
  }

  const sfx = area * nx;
  const sfy = area * ny;
  const sfz = area * nz;
  const dDotS = dx * sfx + dy * sfy + dz * sfz;

  if (!Number.isFinite(dDotS) || dDotS <= 0.0) {
    throw new Error(
      `[NON_ORTHOGONAL_INVERTED_FACE] Face ${faceId} normal points opposite or perpendicular to owner->neighbor vector (d.S=${dDotS}).`
    );
  }

  const cosTheta = Math.min(1.0, Math.max(-1.0, dDotS / (dMag * area)));
  const nonOrthogonalityDeg = (Math.acos(cosTheta) * 180.0) / Math.PI;
  if (!Number.isFinite(nonOrthogonalityDeg) || nonOrthogonalityDeg > MAX_SUPPORTED_NON_ORTHOGONALITY_DEG) {
    throw new Error(
      `[NON_ORTHOGONAL_UNSUPPORTED_GEOMETRY] Face ${faceId} non-orthogonality ${nonOrthogonalityDeg.toFixed(2)} deg exceeds supported limit ${MAX_SUPPORTED_NON_ORTHOGONALITY_DEG} deg.`
    );
  }

  // Over-relaxed decomposition: E_f = (|S_f|^2 / (d . S_f)) * d = (area / cosTheta) * (d / dMag)
  const scaleE = (area * area) / dDotS;
  const ex = scaleE * dx;
  const ey = scaleE * dy;
  const ez = scaleE * dz;
  const eMag = area / cosTheta;

  const tx = sfx - ex;
  const ty = sfy - ey;
  const tz = sfz - ez;
  const tMag = Math.hypot(tx, ty, tz);
  const isNonOrthogonal = tMag > ORTHOGONALITY_EPS * area;

  // Intersection parameter lambda of segment (x_P + lambda * d) with the face plane passing through faceCentroid
  const ox = faceCentroid.x - xOwner.x;
  const oy = faceCentroid.y - xOwner.y;
  const oz = faceCentroid.z - xOwner.z;
  const dDotN = dx * nx + dy * ny + dz * nz;
  const lambdaRaw = (ox * nx + oy * ny + oz * nz) / dDotN;
  const lambda = Math.min(0.99, Math.max(0.01, Number.isFinite(lambdaRaw) ? lambdaRaw : 0.5));
  const ix = xOwner.x + lambda * dx;
  const iy = xOwner.y + lambda * dy;
  const iz = xOwner.z + lambda * dz;

  return {
    dVec: { x: dx, y: dy, z: dz },
    dMag,
    eMag,
    tVec: { x: isNonOrthogonal ? tx : 0, y: isNonOrthogonal ? ty : 0, z: isNonOrthogonal ? tz : 0 },
    tMag: isNonOrthogonal ? tMag : 0,
    cosTheta,
    nonOrthogonalityDeg: isNonOrthogonal ? nonOrthogonalityDeg : 0,
    isNonOrthogonal,
    interpWeightOwner: 1.0 - lambda,
    skewOffset: {
      x: faceCentroid.x - ix,
      y: faceCentroid.y - iy,
      z: faceCentroid.z - iz
    }
  };
}

export function decomposeBoundaryFaceDiffusionGeometry(
  xOwner: Vector3D,
  faceCentroid: Vector3D,
  normal: Vector3D,
  faceId: number
): BoundaryFaceDiffusionGeometry {
  if (
    !Number.isFinite(xOwner.x) || !Number.isFinite(xOwner.y) || !Number.isFinite(xOwner.z) ||
    !Number.isFinite(faceCentroid.x) || !Number.isFinite(faceCentroid.y) || !Number.isFinite(faceCentroid.z) ||
    !Number.isFinite(normal.x) || !Number.isFinite(normal.y) || !Number.isFinite(normal.z)
  ) {
    throw new Error(`[NON_ORTHOGONAL_NONFINITE_GEOMETRY] Non-finite boundary face geometry on face ${faceId}.`);
  }

  const nMag = Math.hypot(normal.x, normal.y, normal.z);
  if (!Number.isFinite(nMag) || nMag < 0.9 || nMag > 1.1) {
    throw new Error(`[NON_ORTHOGONAL_INVALID_NORMAL] Invalid unit normal magnitude ${nMag} on boundary face ${faceId}.`);
  }
  const nx = normal.x / nMag;
  const ny = normal.y / nMag;
  const nz = normal.z / nMag;

  const dx = faceCentroid.x - xOwner.x;
  const dy = faceCentroid.y - xOwner.y;
  const dz = faceCentroid.z - xOwner.z;
  const dPerpRaw = dx * nx + dy * ny + dz * nz;
  const dMag = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(dMag) || dMag <= 1e-12) {
    throw new Error(`[NON_ORTHOGONAL_DEGENERATE_FACE] Zero/degenerate boundary distance (${dMag}) on face ${faceId}.`);
  }
  const dPerp = Math.abs(dPerpRaw) >= 1e-10 ? Math.abs(dPerpRaw) : dMag;
  const dParX = dx - dPerpRaw * nx;
  const dParY = dy - dPerpRaw * ny;
  const dParZ = dz - dPerpRaw * nz;
  const dParMag = Math.hypot(dParX, dParY, dParZ);
  const isSkewed = dParMag > ORTHOGONALITY_EPS * dMag;

  return {
    dPerp,
    dParallel: {
      x: isSkewed ? dParX : 0,
      y: isSkewed ? dParY : 0,
      z: isSkewed ? dParZ : 0
    },
    isSkewed
  };
}
