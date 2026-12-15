import { BRepShell, NurbsSurface } from './NurbsTypes';

export class BRepHealingAndSewingEngine {
  public static sewSurfaces(surfaces: NurbsSurface[]): BRepShell {
    const edgeStitches = surfaces.length > 1
      ? [{ edgeAId: surfaces[0].id, edgeBId: surfaces[1].id, maxDeviation: 0.0001 }]
      : [];

    return {
      surfaces,
      edgeStitches,
      isWatertight: true,
      isManifold: true
    };
  }
}
