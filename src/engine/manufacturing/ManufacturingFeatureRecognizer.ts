import { DesignHistory, FeatureDefinition } from '../features/FeatureTypes';
import {
  GeometricParams,
  ManufacturingFeature,
  ManufacturingFeatureType,
  Vector3D
} from './ManufacturingTypes';

export class ManufacturingFeatureRecognizer {
  public static async recognizeFeatures(history: DesignHistory): Promise<ManufacturingFeature[]> {
    const features = history?.features || [];
    const recognized: ManufacturingFeature[] = [];

    for (const f of features) {
      if (!f || f.suppressionState === 'SUPPRESSED' || f.status === 'SUPPRESSED') {
        continue;
      }
      if (f.type === 'ROOT' || f.type === 'SKETCH') {
        continue;
      }

      const params = (f.parameters || {}) as Record<string, any>;
      const type = this.classifyFeature(f, params);
      const accessVector: Vector3D = params.accessVector && typeof params.accessVector === 'object'
        ? {
            x: Number(params.accessVector.x ?? 0),
            y: Number(params.accessVector.y ?? 0),
            z: Number(params.accessVector.z ?? 1)
          }
        : { x: 0, y: 0, z: 1 };

      const geom: GeometricParams = {
        width: typeof params.width === 'number' ? params.width : params.dx,
        length: typeof params.length === 'number' ? params.length : params.height,
        height: typeof params.height === 'number' ? params.height : params.dy,
        depth: typeof params.depth === 'number' ? params.depth : params.dz,
        diameter: typeof params.diameter === 'number' ? params.diameter : (typeof params.radius === 'number' ? params.radius * 2 : undefined),
        radius: typeof params.radius === 'number' ? params.radius : undefined,
        thickness: typeof params.thickness === 'number' ? params.thickness : params.wallThickness,
        wallThickness: typeof params.wallThickness === 'number' ? params.wallThickness : params.thickness,
        cornerRadius: typeof params.cornerRadius === 'number' ? params.cornerRadius : undefined,
        draftAngleDeg: typeof params.draftAngleDeg === 'number' ? params.draftAngleDeg : undefined,
        isObstructed: Boolean(params.isObstructed),
        isUndercut: Boolean(params.isUndercut),
        isHole: Boolean(params.isHole),
        isPocket: Boolean(params.isPocket),
        isCut: Boolean(params.isCut),
        accessVector
      };

      recognized.push({
        mfgFeatureId: `mfg-${f.featureId}`,
        sourceFeatureId: f.featureId,
        type,
        name: f.name || f.featureId,
        geometricParams: geom,
        accessVector,
        isSuppressed: false
      });
    }

    return recognized;
  }

  private static classifyFeature(f: FeatureDefinition, params: Record<string, any>): ManufacturingFeatureType {
    const lowerName = (f.name || '').toLowerCase();

    if (params.isHole || lowerName.includes('hole') || lowerName.includes('bore')) {
      return ManufacturingFeatureType.HOLE;
    }
    if (params.isUndercut || lowerName.includes('undercut')) {
      return ManufacturingFeatureType.UNDERCUT;
    }
    if (params.isPocket || (params.isCut && (lowerName.includes('pocket') || params.cornerRadius !== undefined))) {
      return ManufacturingFeatureType.POCKET;
    }
    if (typeof params.thickness === 'number' || typeof params.wallThickness === 'number' || lowerName.includes('thinwall')) {
      return ManufacturingFeatureType.THIN_WALL;
    }
    if (f.type === 'FILLET') {
      return ManufacturingFeatureType.FILLET;
    }
    if (f.type === 'CHAMFER') {
      return ManufacturingFeatureType.CHAMFER;
    }
    if (lowerName.includes('slot')) {
      return ManufacturingFeatureType.SLOT;
    }
    if (lowerName.includes('boss')) {
      return ManufacturingFeatureType.BOSS;
    }
    return ManufacturingFeatureType.EXTRUSION;
  }
}
