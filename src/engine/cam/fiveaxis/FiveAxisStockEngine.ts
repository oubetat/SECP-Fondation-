/**
 * SECP Industrial OS v3 — PATCH-179: 5-Axis Stock Engine & Rest Machining
 * Manages discrete volumetric stock models, progressive 5-axis swept tool subtraction,
 * Material Removal Rate (MRR) tracking, and Rest Machining region extraction.
 */

import { Vector3D } from '../../cadKernel';
import { 
  FiveAxisToolDefinition, 
  StockBoundingBox, 
  RestMaterialRegion, 
  FiveAxisToolpathPoint 
} from './FiveAxisTypes';

export class FiveAxisStockEngine {
  private boundingBox: StockBoundingBox;
  private initialVolumeMm3: number;
  private currentVolumeMm3: number;
  private removedVolumeMm3: number = 0;
  private voxelResolutionMm: number;

  constructor(
    bounds: StockBoundingBox,
    resolutionMm: number = 1.0
  ) {
    this.boundingBox = bounds;
    this.voxelResolutionMm = resolutionMm;
    const dx = (bounds.maxX ?? (bounds as any).max?.x ?? 0) - (bounds.minX ?? (bounds as any).min?.x ?? 0);
    const dy = (bounds.maxY ?? (bounds as any).max?.y ?? 0) - (bounds.minY ?? (bounds as any).min?.y ?? 0);
    const dz = (bounds.maxZ ?? (bounds as any).max?.z ?? 0) - (bounds.minZ ?? (bounds as any).min?.z ?? 0);
    this.initialVolumeMm3 = Math.max(0, dx * dy * dz);
    this.currentVolumeMm3 = this.initialVolumeMm3;
  }

  /**
   * Simulates material removal along a 5-axis toolpath segment
   */
  public cutSegment(
    tool: FiveAxisToolDefinition,
    p0: Vector3D,
    axis0: Vector3D,
    p1: Vector3D,
    axis1: Vector3D,
    stepoverMm: number = 2.0,
    depthOfCutMm: number = 1.5
  ): { volumeRemovedSegmentMm3: number; cumulativeRemovedMm3: number } {
    const segLength = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
    
    // Effective cutting cross-section area
    const diam = tool.cutterDiameterMm ?? 10;
    const effectiveWidth = Math.min(diam, stepoverMm);
    const effectiveDepth = Math.min(tool.fluteLengthMm, depthOfCutMm);
    const segmentSweptVolume = segLength * effectiveWidth * effectiveDepth;

    // Remove from active stock
    this.removedVolumeMm3 += segmentSweptVolume;
    this.currentVolumeMm3 = Math.max(0, this.initialVolumeMm3 - this.removedVolumeMm3);

    return {
      volumeRemovedSegmentMm3: Number(segmentSweptVolume.toFixed(3)),
      cumulativeRemovedMm3: Number(this.removedVolumeMm3.toFixed(3))
    };
  }

  public getInitialVolumeMm3(): number {
    return this.initialVolumeMm3;
  }

  public getCurrentVolumeMm3(): number {
    return this.currentVolumeMm3;
  }

  public getRemovedVolumeMm3(): number {
    return this.removedVolumeMm3;
  }
}

export class RestMachiningEngine {
  /**
   * Identifies unmachined rest material regions where previous larger tool could not reach
   * (e.g. sharp internal fillets, narrow impeller blade roots, deep pocket corners)
   */
  public static identifyRestRegions(
    targetSurfaces: { surfaceId: string; centroid: Vector3D; concaveRadiusMm: number }[],
    previousToolDiameterMm: number,
    currentToolDiameterMm: number
  ): RestMaterialRegion[] {
    const restRegions: RestMaterialRegion[] = [];
    const prevRadius = previousToolDiameterMm / 2;

    for (let i = 0; i < targetSurfaces.length; i++) {
      const surf = targetSurfaces[i];
      if (surf.concaveRadiusMm > 0 && surf.concaveRadiusMm < prevRadius) {
        // Material was left behind because previous tool radius > fillet radius
        const residualThickness = Math.max(0.1, prevRadius - surf.concaveRadiusMm);
        const estimatedVolume = residualThickness * residualThickness * 10; // Approx volume

        const c = surf.centroid;
        restRegions.push({
          regionId: `REST_REGION_${i + 1}`,
          centroid: c,
          volumeMm3: Number(estimatedVolume.toFixed(2)),
          boundingVolumeMm3: Number(estimatedVolume.toFixed(2)),
          boundingBox: { minX: c.x - 5, maxX: c.x + 5, minY: c.y - 5, maxY: c.y + 5, minZ: c.z - 5, maxZ: c.z + 5 },
          remainingThicknessMm: Number(residualThickness.toFixed(3)),
          targetSurfaceId: surf.surfaceId,
          suggestedToolDiameterMm: Number(Math.max(2.0, surf.concaveRadiusMm * 1.8).toFixed(1))
        });
      }
    }

    return restRegions;
  }

  /**
   * Generates localized 5-axis rest-finishing toolpath passes targeted exclusively at rest material
   */
  public static generateRestMachiningPasses(
    restRegions: RestMaterialRegion[],
    nominalFeed: number = 800
  ): FiveAxisToolpathPoint[] {
    const restPoints: FiveAxisToolpathPoint[] = [];
    let ptIndex = 0;

    for (const region of restRegions) {
      const c = region.centroid ?? { x: 0, y: 0, z: 0 };
      // Approach above rest centroid
      restPoints.push({
        x: c.x,
        y: c.y,
        z: c.z + 10,
        pointIndex: ptIndex++,
        position: { x: c.x, y: c.y, z: c.z + 10 },
        toolAxis: { x: 0, y: 0, z: 1 },
        contactPoint: c,
        leadAngleDeg: 5,
        tiltAngleDeg: 10,
        feedRateMmMin: nominalFeed,
        spindleRpm: 12000,
        moveType: 'REST_MACHINING'
      });

      // Linear pencil clean pass along fillet
      restPoints.push({
        x: c.x + 5,
        y: c.y,
        z: c.z,
        pointIndex: ptIndex++,
        position: { x: c.x + 5, y: c.y, z: c.z },
        toolAxis: { x: 0.1, y: 0, z: 0.99 },
        contactPoint: c,
        leadAngleDeg: 5,
        tiltAngleDeg: 10,
        feedRateMmMin: nominalFeed,
        spindleRpm: 12000,
        moveType: 'REST_MACHINING'
      });
    }

    return restPoints;
  }
}
