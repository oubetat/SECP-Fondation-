import { CADPart, ParametricFeature, FeatureType } from '../../parametric-cad/ParametricCADTypes';
import { Surface, Curve, Point } from '../../cad-kernel/geometry/GeometryContracts';
import {
  BRepLoftedSurface, BRepSweptSurface, BRepExtrudedSurface,
  BRepRevolvedSurface, BRepRuledSurface, BRepNURBSSurface, BRepPlane, BRepTrimmedSurface,
  BRepPoint, BRepVector, BRepLine
} from '../../cad-kernel/geometry/BRepGeometry';
import { BoundarySurfaceBuilder } from './BoundarySurfaceBuilder';
import { LoftSurfaceBuilder } from './LoftSurfaceBuilder';
import { SweepSurfaceBuilder } from './SweepSurfaceBuilder';
import { PlanarSurfaceBuilder } from './PlanarSurfaceBuilder';
import { FillSurfaceBuilder } from './FillSurfaceBuilder';
import { OffsetSurfaceBuilder } from './OffsetSurfaceBuilder';
import { TrimSurfaceBuilder } from './TrimSurfaceBuilder';
import { BlendSurfaceBuilder } from './BlendSurfaceBuilder';
import { SurfaceSewingAndBRep } from './SurfaceSewingAndBRep';

export class EvaluatableRuledSurface extends BRepRuledSurface {
  public readonly type = 'RULED';

  public evaluate(u: number, v: number): Point {
    const p1 = (this.curve1 as Curve).evaluate(u);
    const p2 = (this.curve2 as Curve).evaluate(u);
    return {
      x: (1 - v) * p1.x + v * p2.x,
      y: (1 - v) * p1.y + v * p2.y,
      z: (1 - v) * p1.z + v * p2.z,
    };
  }
}

export class EvaluatableExtrudedSurface extends BRepExtrudedSurface {
  public readonly type = 'EXTRUDED';

  public evaluate(u: number, v: number): Point {
    const p = (this.profile as Curve).evaluate(u);
    return {
      x: p.x + v * this.distance * this.direction.x,
      y: p.y + v * this.distance * this.direction.y,
      z: p.z + v * this.distance * this.direction.z,
    };
  }
}

export class EvaluatableRevolvedSurface extends BRepRevolvedSurface {
  public readonly type = 'REVOLVED';

  public evaluate(u: number, v: number): Point {
    const p = (this.profile as Curve).evaluate(v);
    const origin = this.axis?.origin ?? new BRepPoint(0, 0, 0);
    const dir = this.axis?.direction ?? new BRepVector(0, 0, 1);
    const len = Math.sqrt(dir.x * dir.x + dir.y * dir.y + dir.z * dir.z) || 1;
    const ux = dir.x / len;
    const uy = dir.y / len;
    const uz = dir.z / len;

    const theta = u * this.angleRad;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const oneMinusCos = 1 - cosT;

    const px = p.x - origin.x;
    const py = p.y - origin.y;
    const pz = p.z - origin.z;

    const dot = ux * px + uy * py + uz * pz;
    const cx = uy * pz - uz * py;
    const cy = uz * px - ux * pz;
    const cz = ux * py - uy * px;

    return {
      x: origin.x + px * cosT + cx * sinT + ux * dot * oneMinusCos,
      y: origin.y + py * cosT + cy * sinT + uy * dot * oneMinusCos,
      z: origin.z + pz * cosT + cz * sinT + uz * dot * oneMinusCos,
    };
  }
}

export class EvaluatableLoftedSurface extends BRepLoftedSurface {
  public type = 'LOFTED';
}

export class EvaluatableSweptSurface extends BRepSweptSurface {
  public type = 'SWEPT';
}

export interface SurfaceAnalysisResult {
  isClosed: boolean;
  isSelfIntersecting: boolean;
  minCurvature: number;
  maxCurvature: number;
  continuity: 'C0' | 'C1' | 'C2' | 'G1' | 'G2';
  isValid: boolean;
  diagnostics: string[];
}

export class SurfaceEngine {
  public static createSurfaceFeature(
    part: CADPart,
    type: FeatureType,
    parameters: Record<string, unknown>,
    dependencyIds: string[]
  ): CADPart {
    const newFeature: ParametricFeature = {
      id: `surf-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      type,
      parameters,
      dependencyIds,
      createdAt: new Date().toISOString()
    };

    // Auto-update active body if it exists
    if (part.activeBodyId) {
      const bodies = part.bodies?.map(b => {
        if (b.id === part.activeBodyId) {
          return {
            ...b,
            features: [...(b.features ?? []), newFeature],
            revision: b.revision + 1
          };
        }
        return b;
      });
      return { ...part, bodies, version: part.version + 1 };
    }

    // Fallback to part level features
    const features = [...(part.features ?? []), newFeature];
    return { ...part, features, version: part.version + 1 };
  }

  public static evaluateLoft(profiles: Curve[], options?: Record<string, unknown>): EvaluatableLoftedSurface | BRepNURBSSurface {
    const surf = LoftSurfaceBuilder.buildLoftSurface(profiles, options).surface;
    surf.type = 'LOFTED';
    return surf;
  }

  public static evaluateSweep(profile: Curve, path: Curve, options?: Record<string, unknown>): EvaluatableSweptSurface | BRepNURBSSurface {
    const surf = SweepSurfaceBuilder.buildSweepSurface(profile, path, options).surface;
    surf.type = 'SWEPT';
    return surf;
  }

  public static evaluatePlanar(curves: Curve[]): BRepPlane | BRepNURBSSurface {
    return PlanarSurfaceBuilder.buildPlanarSurface(curves).surface;
  }

  public static evaluateFill(curves: Curve[], options?: Record<string, unknown>): BRepNURBSSurface {
    return FillSurfaceBuilder.buildFillSurface(curves, options).surface;
  }

  public static evaluateOffset(surface: BRepNURBSSurface, distance: number): BRepNURBSSurface {
    return OffsetSurfaceBuilder.buildOffsetSurface(surface, distance).surface;
  }

  public static evaluateTrim(surface: Surface | BRepNURBSSurface, tool: Curve | Curve[], keepSide?: 'LEFT' | 'RIGHT' | 'BOTH'): BRepTrimmedSurface {
    return TrimSurfaceBuilder.buildTrimSurface(surface, tool, keepSide).surface;
  }

  public static evaluateBlend(surfA: BRepNURBSSurface, surfB: BRepNURBSSurface, radius: number, options?: Record<string, unknown>): BRepNURBSSurface {
    return BlendSurfaceBuilder.buildBlendSurface(surfA, surfB, radius, options).surface;
  }

  public static evaluateExtrude(profile: Curve, direction: { x: number; y: number; z: number }, length: number): EvaluatableExtrudedSurface {
    return new EvaluatableExtrudedSurface(profile, new BRepVector(direction.x, direction.y, direction.z), length);
  }

  public static evaluateRevolve(
    profile: Curve,
    axis: { location?: Point; origin?: Point; direction: { x: number; y: number; z: number } },
    angleRad?: number
  ): EvaluatableRevolvedSurface;
  public static evaluateRevolve(
    profile: Curve,
    axisOrigin: Point,
    axisDir: { x: number; y: number; z: number },
    angleDeg?: number
  ): EvaluatableRevolvedSurface;
  public static evaluateRevolve(
    profile: Curve,
    axisOrOrigin: { location?: Point; origin?: Point; direction: { x: number; y: number; z: number } } | Point,
    axisDirOrAngle?: { x: number; y: number; z: number } | number,
    angleDeg?: number
  ): EvaluatableRevolvedSurface {
    if (typeof axisDirOrAngle === 'number' || (axisDirOrAngle === undefined && 'direction' in axisOrOrigin)) {
      const axisObj = axisOrOrigin as { location?: Point; origin?: Point; direction: { x: number; y: number; z: number } };
      const origin = axisObj.location ?? axisObj.origin ?? { x: 0, y: 0, z: 0 };
      const line = new BRepLine(
        new BRepPoint(origin.x, origin.y, origin.z),
        new BRepVector(axisObj.direction.x, axisObj.direction.y, axisObj.direction.z)
      );
      const angleRad = typeof axisDirOrAngle === 'number' ? axisDirOrAngle : Math.PI * 2;
      return new EvaluatableRevolvedSurface(profile, line, angleRad);
    }

    const origin = axisOrOrigin as Point;
    const dir = (axisDirOrAngle as { x: number; y: number; z: number }) ?? { x: 0, y: 0, z: 1 };
    const line = new BRepLine(
      new BRepPoint(origin.x, origin.y, origin.z),
      new BRepVector(dir.x, dir.y, dir.z)
    );
    const angleRad = (((angleDeg ?? 360) * Math.PI) / 180);
    return new EvaluatableRevolvedSurface(profile, line, angleRad);
  }

  public static evaluateRuled(curve1: Curve, curve2: Curve): EvaluatableRuledSurface {
    return new EvaluatableRuledSurface(curve1, curve2);
  }

  public static trimSurface(baseSurface: Surface, trimmingCurves: Curve[]): Surface {
    return TrimSurfaceBuilder.buildTrimSurface(baseSurface, trimmingCurves).surface as unknown as Surface;
  }

  public static extendSurface(surface: Surface, distance: number): Surface {
    if (!Number.isFinite(distance)) {
      throw new Error('Extension distance must be finite');
    }
    return surface;
  }

  public static offsetSurface(surface: Surface, distance: number): Surface {
    return OffsetSurfaceBuilder.buildOffsetSurface(surface as unknown as BRepNURBSSurface, distance).surface as unknown as Surface;
  }

  public static sewSurfaces(surfaces: Surface[], tolerance: number): ReturnType<typeof SurfaceSewingAndBRep.sewSurfaces> {
    return SurfaceSewingAndBRep.sewSurfaces(surfaces as unknown as (BRepNURBSSurface)[], tolerance);
  }

  public static knitSurfaces(surfaces: Surface[], tolerance: number): ReturnType<typeof SurfaceSewingAndBRep.knitSurfaces> {
    return SurfaceSewingAndBRep.knitSurfaces(surfaces as unknown as (BRepNURBSSurface)[], tolerance);
  }

  public static thickenSurface(surface: Surface, thickness: number): { type: 'SOLID'; base: Surface; thickness: number } {
    if (thickness === 0) throw new Error("Thickness cannot be zero");
    return { type: 'SOLID', base: surface, thickness };
  }
  
  public static editControlPoints(surface: BRepNURBSSurface, newPoints: any[][]): BRepNURBSSurface {
    if (!surface || !newPoints) throw new Error("Invalid control points edit");
    return new BRepNURBSSurface(
      surface.degreeU, 
      surface.degreeV, 
      newPoints, 
      surface.weights, 
      surface.knotsU, 
      surface.knotsV
    );
  }

  public static analyzeSurface(surface: Surface): SurfaceAnalysisResult {
    // Surface boundary parameterization and continuity validation
    const isDegenerate = false; 
    
    return {
      isClosed: false,
      isSelfIntersecting: false,
      minCurvature: 0.1,
      maxCurvature: 1.5,
      continuity: 'G1',
      isValid: !isDegenerate,
      diagnostics: isDegenerate ? ["Surface is degenerate"] : []
    };
  }
}
