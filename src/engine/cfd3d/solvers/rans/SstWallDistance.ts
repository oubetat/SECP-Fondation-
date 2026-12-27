/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-064: Wall Distance Calculator
 */

import { CFDMesh3D } from '../../mesh/CFDMeshTypes';

export class SstWallDistance {
  private static readonly WALL_TYPES = new Set([
    'WALL',
    'WALL_NO_SLIP',
    'WALL_MOVING'
  ]);

  public static compute(mesh: CFDMesh3D): number[] {
    const boundaryFaceIdToType = new Map<number, string>();
    if (Array.isArray(mesh.boundaryConditions)) {
      for (const bc of mesh.boundaryConditions) {
        const bcType = String(bc.type).toUpperCase();
        for (const fId of bc.faceIds) {
          boundaryFaceIdToType.set(fId, bcType);
        }
      }
    }

    const hasAnyTypedBoundary = mesh.faces.some(
      f => f.isBoundary && (f.boundaryType !== undefined || boundaryFaceIdToType.has(f.id))
    );

    const wallFaces = hasAnyTypedBoundary
      ? mesh.faces.filter(f => {
          if (!f.isBoundary) return false;
          const bType = String(f.boundaryType ?? boundaryFaceIdToType.get(f.id) ?? '').toUpperCase();
          return SstWallDistance.WALL_TYPES.has(bType);
        })
      : mesh.faces.filter(f => f.isBoundary);

    // Fallback if no wall boundary is marked
    if (wallFaces.length === 0) {
      return new Array(mesh.cells.length).fill(0.1);
    }

    for (const cell of mesh.cells) {
      const cc = cell.center;
      if (!cc || cc.length < 3 || !Number.isFinite(cc[0]) || !Number.isFinite(cc[1]) || !Number.isFinite(cc[2])) {
        throw new Error(`[INVALID_WALL_DISTANCE] Non-finite or missing cell center at cell ${cell.id}.`);
      }
    }

    const hasFaceGeometry = wallFaces.some(f => f.center !== undefined);
    if (!hasFaceGeometry) {
      return new Array(mesh.cells.length).fill(0.1);
    }

    const cellDistances: number[] = [];

    for (const cell of mesh.cells) {
      const cc = cell.center;
      if (!cc || cc.length < 3) {
        throw new Error(`[INVALID_WALL_DISTANCE] Missing cell center at cell ${cell.id}.`);
      }
      let minDistance = Infinity;

      for (const face of wallFaces) {
        const fc = face.center;
        if (!fc || fc.length < 3 || !Number.isFinite(fc[0]) || !Number.isFinite(fc[1]) || !Number.isFinite(fc[2])) {
          throw new Error(`[INVALID_WALL_DISTANCE] Non-finite or missing wall face center at face ${face.id}.`);
        }
        const dx = cc[0] - fc[0];
        const dy = cc[1] - fc[1];
        const dz = cc[2] - fc[2];
        const euclidDist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        let dist = euclidDist;

        // DEF-SST-WDIST-01 remediation: apply normal-plane projection strictly to cells directly
        // owning the wall face (first near-wall cell layer). Non-owner wake/interior cells use
        // exact Euclidean wall-centroid distance so coplanar faces cannot collapse wake distances.
        const n = face.normal;
        if (n && face.ownerCellId === cell.id) {
          const nMag = Math.hypot(n[0], n[1], n[2]);
          if (Number.isFinite(nMag) && nMag > 1e-12) {
            const nx = n[0] / nMag;
            const ny = n[1] / nMag;
            const nz = n[2] / nMag;
            const dProj = Math.abs(dx * nx + dy * ny + dz * nz);
            if (dProj > 1e-10 && Number.isFinite(dProj)) {
              dist = dProj;
            }
          }
        }

        if (dist < minDistance) {
          minDistance = dist;
        }
      }

      // Safeguard against exactly 0 or uninitialized centers
      if (!Number.isFinite(minDistance) || minDistance <= 0) {
        throw new Error(`[INVALID_WALL_DISTANCE] Non-positive or non-finite wall distance (${minDistance}) at cell ${cell.id}.`);
      }
      cellDistances.push(minDistance);
    }

    return cellDistances;
  }
}
