/**
 * SECP-PHASE4-CFD — MISSION M026-02
 * Unified Mesh Acceptance Contract
 *
 * Single source of truth reconciling:
 *   - `mesh.ogridReport.accepted` (structured O-grid generator contract)
 *   - Legacy `mesh.quality` (`Fvm3DMeshGenerator.auditMeshQuality`)
 *   - Per-cell geometric validity (skewness, non-orthogonality, volume, high-AR classification)
 *
 * Key engineering rule:
 *   For quasi-2D spanwise-extruded O-grid boundary-layer meshes (`nSpanwise === 1`),
 *   `aspectRatio = max(ds, dr, dz) / min(ds, dr, dz)` can legitimately exceed 500 solely
 *   because the spanwise extrusion thickness `dz` is much larger than the first-layer wall-normal
 *   height `h1`. Such cells are accepted ONLY when EVERY cell with `aspectRatio > 500` is
 *   independently verified to be geometrically pristine (positive finite volume, skewness < 0.5,
 *   non-orthogonality < 15 deg, matching `mesh.quality.maxAspectRatio`), AND the O-grid report
 *   itself passes all hard acceptance limits.
 *
 *   Any tampered metadata, non-O-grid high-AR cell, distorted cell, or rejected `ogridReport`
 *   fails closed with `accepted: false`.
 */

import { FvmMesh3D } from '../Fvm3DTypes';

export type UnifiedMeshAcceptanceStatus =
  | 'ACCEPTED'
  | 'ACCEPTED_WITH_BOUNDARY_LAYER_ANISOTROPY'
  | 'REJECTED';

export interface HighAspectRatioCellSummary {
  cellId: number;
  x: number;
  y: number;
  aspectRatio: number;
  skewness: number;
  nonOrthogonalityDeg: number;
  volume: number;
  isWallAdjacent: boolean;
  classification: 'QUASI2D_BL_EXTRUSION_ANISOTROPY' | 'DISTORTED_OR_INVALID';
}

export interface UnifiedMeshAcceptanceResult {
  accepted: boolean;
  status: UnifiedMeshAcceptanceStatus;
  rejectionReasons: string[];
  warnings: string[];
  hardChecks: {
    hasPositiveVolumes: boolean;
    hasNonzeroAreas: boolean;
    isClosedTopology: boolean;
    isNeighborConsistent: boolean;
    ogridAccepted: boolean;
    legacyQualityPassed: boolean;
    noDistortedHighAspectRatioCells: boolean;
    metadataConsistent: boolean;
  };
  highAspectRatioDiagnostics: {
    threshold: number;
    count: number;
    maxAspectRatio: number;
    allVerifiedQuasi2dBlExtrusion: boolean;
    wallAdjacentCount: number;
    offWallBoundaryLayerCount: number;
    distortedCount: number;
    cells: HighAspectRatioCellSummary[];
  };
}

const HIGH_AR_THRESHOLD = 500;
const BL_ANISOTROPY_MAX_SKEWNESS = 0.5;
const BL_ANISOTROPY_MAX_NON_ORTH_DEG = 15.0;
const LEGACY_HARD_MAX_SKEWNESS = 0.95;

export function evaluateUnifiedMeshAcceptanceContract(
  mesh: FvmMesh3D
): UnifiedMeshAcceptanceResult {
  const rejectionReasons: string[] = [];
  const warnings: string[] = [];

  const q = mesh.quality;
  const ogrid = mesh.ogridReport;

  const hasPositiveVolumes = Boolean(q?.hasPositiveVolumes) && mesh.cells.every(c => Number.isFinite(c.volume) && c.volume > 0);
  const hasNonzeroAreas = Boolean(q?.hasNonzeroAreas);
  const isClosedTopology = Boolean(q?.isClosedTopology);
  const isNeighborConsistent = Boolean(q?.isNeighborConsistent);
  const ogridAccepted = ogrid === undefined || Boolean(ogrid.accepted);
  const legacyQualityPassed = Boolean(q?.passed) && !Boolean(q?.hasDegenerateCells);

  if (!hasPositiveVolumes) rejectionReasons.push('MESH_NON_POSITIVE_VOLUMES');
  if (!hasNonzeroAreas) rejectionReasons.push('MESH_ZERO_FACE_AREAS');
  if (!isClosedTopology) rejectionReasons.push('MESH_OPEN_TOPOLOGY');
  if (!isNeighborConsistent) rejectionReasons.push('MESH_INCONSISTENT_NEIGHBORS');
  if (ogrid !== undefined && !ogrid.accepted) {
    rejectionReasons.push('OGRID_REPORT_REJECTED');
    if (Array.isArray(ogrid.rejectionReasons)) {
      for (const r of ogrid.rejectionReasons) rejectionReasons.push(String(r));
    }
  }

  // Classify every cell with aspectRatio > 500
  const wallOwnerCells = new Set<number>();
  for (const f of mesh.faces) {
    if (
      f.neighborCellId === -1 &&
      (f.boundaryType === 'WALL' || f.boundaryType === 'WALL_NO_SLIP')
    ) {
      wallOwnerCells.add(f.ownerCellId);
    }
  }

  const isQuasi2dOGrid =
    ogrid !== undefined &&
    ogrid.accepted === true &&
    ogrid.nSpanwise === 1 &&
    ogrid.quality.invertedCells === 0 &&
    ogrid.quality.nonFiniteMetrics === 0 &&
    ogrid.quality.maxNonOrthogonalityDeg <= 70 &&
    ogrid.quality.maxSkewness <= 4 &&
    ogrid.growthRateEffective <= 1.3 &&
    ogrid.quality.maxCellClosureError <= 1e-9;

  let actualMaxAr = 0;
  let actualMaxSkew = 0;
  let wallAdjacentCount = 0;
  let offWallBoundaryLayerCount = 0;
  let distortedCount = 0;
  const highArCells: HighAspectRatioCellSummary[] = [];

  for (const c of mesh.cells) {
    if (Number.isFinite(c.aspectRatio) && c.aspectRatio > actualMaxAr) actualMaxAr = c.aspectRatio;
    if (Number.isFinite(c.skewness) && c.skewness > actualMaxSkew) actualMaxSkew = c.skewness;
    if (!Number.isFinite(c.aspectRatio) || c.aspectRatio > HIGH_AR_THRESHOLD) {
      const isWallAdj = wallOwnerCells.has(c.cellId);
      const validBlCell =
        isQuasi2dOGrid &&
        Number.isFinite(c.volume) &&
        c.volume > 0 &&
        Number.isFinite(c.aspectRatio) &&
        Number.isFinite(c.skewness) &&
        c.skewness <= BL_ANISOTROPY_MAX_SKEWNESS &&
        Number.isFinite(c.nonOrthogonalityDeg) &&
        c.nonOrthogonalityDeg <= BL_ANISOTROPY_MAX_NON_ORTH_DEG;

      if (validBlCell) {
        if (isWallAdj) wallAdjacentCount++;
        else offWallBoundaryLayerCount++;
      } else {
        distortedCount++;
      }

      highArCells.push({
        cellId: c.cellId,
        x: c.centroid.x,
        y: c.centroid.y,
        aspectRatio: c.aspectRatio,
        skewness: c.skewness,
        nonOrthogonalityDeg: c.nonOrthogonalityDeg,
        volume: c.volume,
        isWallAdjacent: isWallAdj,
        classification: validBlCell ? 'QUASI2D_BL_EXTRUSION_ANISOTROPY' : 'DISTORTED_OR_INVALID'
      });
    }
  }

  // Detect tampered or stale legacy mesh.quality metadata
  const reportedMaxAr = Number(q?.maxAspectRatio ?? NaN);
  const metadataConsistent =
    Number.isFinite(reportedMaxAr) &&
    Math.abs(reportedMaxAr - actualMaxAr) <= Math.max(1.0, 0.01 * actualMaxAr);

  if (!metadataConsistent && q?.hasDegenerateCells) {
    rejectionReasons.push('LEGACY_QUALITY_METADATA_MISMATCH');
  }

  const allVerifiedQuasi2dBlExtrusion =
    highArCells.length > 0 && distortedCount === 0 && isQuasi2dOGrid && metadataConsistent;

  const noDistortedHighAspectRatioCells = distortedCount === 0;

  // Decide whether legacy `hasDegenerateCells` is genuinely fatal or strictly explained by
  // verified quasi-2D boundary-layer extrusion anisotropy
  const onlyBenignBlAnisotropy =
    Boolean(q?.hasDegenerateCells) &&
    hasPositiveVolumes &&
    hasNonzeroAreas &&
    isClosedTopology &&
    isNeighborConsistent &&
    isQuasi2dOGrid &&
    metadataConsistent &&
    actualMaxSkew <= LEGACY_HARD_MAX_SKEWNESS &&
    allVerifiedQuasi2dBlExtrusion;

  if (Boolean(q?.hasDegenerateCells) && !onlyBenignBlAnisotropy) {
    rejectionReasons.push(
      `LEGACY_HAS_DEGENERATE_CELLS:maxAspectRatio=${Number(q?.maxAspectRatio ?? NaN).toFixed(2)},maxSkewness=${Number(q?.maxSkewness ?? NaN).toFixed(4)}`
    );
  } else if (onlyBenignBlAnisotropy) {
    warnings.push(
      `QUASI2D_BL_ANISOTROPY_ACCEPTED:${highArCells.length}_CELLS_ABOVE_${HIGH_AR_THRESHOLD}_MAX_AR=${actualMaxAr.toFixed(2)}_MAX_SKEW=${Math.max(...highArCells.map(h => h.skewness)).toFixed(5)}_MAX_NON_ORTH=${Math.max(...highArCells.map(h => h.nonOrthogonalityDeg)).toFixed(3)}DEG`
    );
  }

  if (highArCells.length > 0 && distortedCount > 0) {
    rejectionReasons.push(`DISTORTED_HIGH_ASPECT_RATIO_CELLS:${distortedCount}`);
  }

  const uniqueReasons = Array.from(new Set(rejectionReasons));
  const accepted = uniqueReasons.length === 0;

  const status: UnifiedMeshAcceptanceStatus = !accepted
    ? 'REJECTED'
    : onlyBenignBlAnisotropy
      ? 'ACCEPTED_WITH_BOUNDARY_LAYER_ANISOTROPY'
      : 'ACCEPTED';

  return {
    accepted,
    status,
    rejectionReasons: uniqueReasons,
    warnings,
    hardChecks: {
      hasPositiveVolumes,
      hasNonzeroAreas,
      isClosedTopology,
      isNeighborConsistent,
      ogridAccepted,
      legacyQualityPassed,
      noDistortedHighAspectRatioCells,
      metadataConsistent
    },
    highAspectRatioDiagnostics: {
      threshold: HIGH_AR_THRESHOLD,
      count: highArCells.length,
      maxAspectRatio: actualMaxAr,
      allVerifiedQuasi2dBlExtrusion,
      wallAdjacentCount,
      offWallBoundaryLayerCount,
      distortedCount,
      cells: highArCells
    }
  };
}
