/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-064: Wall Distance Calculator
 */

import { CFDMesh3D } from '../../mesh/CFDMeshTypes';

export class SstWallDistance {
  private static readonly WALL_TYPES = new Set([
    'WALL',
    'WALL_NO_SLIP',
    'WALL_SLIP',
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

    const cellById = new Map(mesh.cells.map(c => [c.id, c]));
    const cellDistances: number[] = [];

    for (const cell of mesh.cells) {
      const cc = cell.center;
      let minDistance = Infinity;

      if (cc) {
        for (const face of wallFaces) {
          // Prefer exact wall face centroid; fall back to owner-cell center only when face.center is absent.
          const fc = face.center ?? cellById.get(face.ownerCellId)?.center;
          if (fc) {
            const dx = cc[0] - fc[0];
            const dy = cc[1] - fc[1];
            const dz = cc[2] - fc[2];
            const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (dist < minDistance) {
              minDistance = dist;
            }
          }
        }
      }

      // Safeguard against exactly 0 or uninitialized centers
      if (!Number.isFinite(minDistance) || minDistance <= 0) {
        minDistance = 1e-4;
      }
      cellDistances.push(minDistance);
    }

    return cellDistances;
  }
}
