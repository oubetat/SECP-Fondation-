import { BRepShell, BRepEdgeStitch, NurbsSurface, ControlPoint3D } from './NurbsTypes';

export class BRepHealingAndSewingEngine {
  private static extractBoundaries(surface: NurbsSurface): { id: string; pts: ControlPoint3D[] }[] {
    const grid = surface.controlPoints;
    if (!Array.isArray(grid) || grid.length < 2) return [];
    const rows = grid.length;
    const cols = Array.isArray(grid[0]) ? grid[0].length : 0;
    if (cols < 2 || grid.some(r => !Array.isArray(r) || r.length !== cols)) return [];

    const uMin = grid[0];
    const uMax = grid[rows - 1];
    const vMin = grid.map(r => r[0]);
    const vMax = grid.map(r => r[cols - 1]);
    return [
      { id: `${surface.id}:u0`, pts: uMin },
      { id: `${surface.id}:u1`, pts: uMax },
      { id: `${surface.id}:v0`, pts: vMin },
      { id: `${surface.id}:v1`, pts: vMax }
    ];
  }

  private static pointDist(a: ControlPoint3D, b: ControlPoint3D): number {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const dz = a.z - b.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  private static boundaryDeviation(a: ControlPoint3D[], b: ControlPoint3D[]): number {
    if (a.length === 0 || b.length === 0 || a.length !== b.length) return Infinity;
    let forwardMax = 0;
    let reverseMax = 0;
    for (let i = 0; i < a.length; i++) {
      const df = this.pointDist(a[i], b[i]);
      if (df > forwardMax) forwardMax = df;
      const dr = this.pointDist(a[i], b[b.length - 1 - i]);
      if (dr > reverseMax) reverseMax = dr;
    }
    return Math.min(forwardMax, reverseMax);
  }

  public static sewSurfaces(surfaces: NurbsSurface[], toleranceMm: number = 0.001): BRepShell {
    if (!Array.isArray(surfaces) || surfaces.length === 0) {
      return { surfaces: [], edgeStitches: [], isWatertight: false, isManifold: false };
    }

    const boundariesPerSurf = surfaces.map(s => this.extractBoundaries(s));
    const allSurfacesValid = boundariesPerSurf.every(b => b.length === 4);
    if (!allSurfacesValid) {
      return { surfaces, edgeStitches: [], isWatertight: false, isManifold: false };
    }

    if (surfaces.length === 1) {
      return { surfaces, edgeStitches: [], isWatertight: true, isManifold: true };
    }

    const edgeStitches: BRepEdgeStitch[] = [];
    const connected = new Set<number>();
    const edgeUsageCount = new Map<string, number>();

    for (let i = 0; i < surfaces.length; i++) {
      for (let j = i + 1; j < surfaces.length; j++) {
        let bestDev = Infinity;
        let bestEdgeA = '';
        let bestEdgeB = '';
        for (const ba of boundariesPerSurf[i]) {
          for (const bb of boundariesPerSurf[j]) {
            const dev = this.boundaryDeviation(ba.pts, bb.pts);
            if (dev < bestDev) {
              bestDev = dev;
              bestEdgeA = ba.id;
              bestEdgeB = bb.id;
            }
          }
        }
        if (Number.isFinite(bestDev)) {
          edgeStitches.push({
            edgeAId: bestEdgeA,
            edgeBId: bestEdgeB,
            maxDeviation: bestDev
          });
          if (bestDev <= toleranceMm) {
            connected.add(i);
            connected.add(j);
            edgeUsageCount.set(bestEdgeA, (edgeUsageCount.get(bestEdgeA) || 0) + 1);
            edgeUsageCount.set(bestEdgeB, (edgeUsageCount.get(bestEdgeB) || 0) + 1);
          }
        }
      }
    }

    const allWithinTolerance = edgeStitches.length > 0 && edgeStitches.every(s => s.maxDeviation <= toleranceMm);
    const nonManifoldEdge = Array.from(edgeUsageCount.values()).some(c => c > 1);
    const isWatertight = allWithinTolerance && connected.size === surfaces.length;
    const isManifold = isWatertight && !nonManifoldEdge;

    return {
      surfaces,
      edgeStitches,
      isWatertight,
      isManifold
    };
  }
}
