/**
 * PATCH-276: Engineering Camera
 * Stateful camera supporting canonical CAD presets and real ray-AABB occlusion checking.
 */

import { ProjectionMode } from './ViewportTypes276';

export type CanonicalCameraPreset =
  | 'TOP'
  | 'BOTTOM'
  | 'LEFT'
  | 'RIGHT'
  | 'FRONT'
  | 'BACK'
  | 'ISO'
  | 'ISOMETRIC';

export interface CameraState276 {
  preset: string;
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  fov: number;
  near: number;
  far: number;
  projectionMode: ProjectionMode;
}

export interface OccluderAABB {
  id: string;
  min: [number, number, number];
  max: [number, number, number];
}

export interface OcclusionCheckResult {
  occluded: boolean;
  targetDistance: number;
  hitDistance?: number;
  occluderId?: string;
}

const DEFAULT_DISTANCE = 100;

const PRESET_VECTORS: Record<
  CanonicalCameraPreset,
  { position: [number, number, number]; target: [number, number, number]; up: [number, number, number] }
> = {
  TOP: {
    position: [0, DEFAULT_DISTANCE, 0],
    target: [0, 0, 0],
    up: [0, 0, -1],
  },
  BOTTOM: {
    position: [0, -DEFAULT_DISTANCE, 0],
    target: [0, 0, 0],
    up: [0, 0, 1],
  },
  FRONT: {
    position: [0, 0, DEFAULT_DISTANCE],
    target: [0, 0, 0],
    up: [0, 1, 0],
  },
  BACK: {
    position: [0, 0, -DEFAULT_DISTANCE],
    target: [0, 0, 0],
    up: [0, 1, 0],
  },
  RIGHT: {
    position: [DEFAULT_DISTANCE, 0, 0],
    target: [0, 0, 0],
    up: [0, 1, 0],
  },
  LEFT: {
    position: [-DEFAULT_DISTANCE, 0, 0],
    target: [0, 0, 0],
    up: [0, 1, 0],
  },
  ISO: {
    position: [DEFAULT_DISTANCE, DEFAULT_DISTANCE, DEFAULT_DISTANCE],
    target: [0, 0, 0],
    up: [0, 1, 0],
  },
  ISOMETRIC: {
    position: [DEFAULT_DISTANCE, DEFAULT_DISTANCE, DEFAULT_DISTANCE],
    target: [0, 0, 0],
    up: [0, 1, 0],
  },
};

export class EngineeringCamera {
  private state: CameraState276;

  constructor(preset: string = 'ISOMETRIC') {
    this.state = {
      preset: 'ISOMETRIC',
      position: [...PRESET_VECTORS.ISOMETRIC.position],
      target: [...PRESET_VECTORS.ISOMETRIC.target],
      up: [...PRESET_VECTORS.ISOMETRIC.up],
      fov: 45,
      near: 0.1,
      far: 10000,
      projectionMode: 'PERSPECTIVE',
    };
    this.setPreset(preset);
  }

  public getState(): CameraState276 {
    return {
      preset: this.state.preset,
      position: [...this.state.position] as [number, number, number],
      target: [...this.state.target] as [number, number, number],
      up: [...this.state.up] as [number, number, number],
      fov: this.state.fov,
      near: this.state.near,
      far: this.state.far,
      projectionMode: this.state.projectionMode,
    };
  }

  public setPreset(preset: string): void {
    const key = preset.toUpperCase() as CanonicalCameraPreset;
    const config = PRESET_VECTORS[key];
    if (!config) {
      throw new RangeError(`Unsupported camera preset: '${String(preset)}'.`);
    }
    this.state.preset = key;
    this.state.position = [...config.position];
    this.state.target = [...config.target];
    this.state.up = [...config.up];
  }

  /**
   * Tests line-of-sight occlusion from camera.position to `point` against axis-aligned
   * bounding box occluders using the ray-AABB slab intersection method.
   */
  public checkOcclusion(
    point: [number, number, number],
    occluders: OccluderAABB[],
    epsilon: number = 1e-6
  ): OcclusionCheckResult {
    this.assertFiniteVec3(point, 'point');

    const ox = this.state.position[0];
    const oy = this.state.position[1];
    const oz = this.state.position[2];

    const dxRaw = point[0] - ox;
    const dyRaw = point[1] - oy;
    const dzRaw = point[2] - oz;
    const targetDistance = Math.hypot(dxRaw, dyRaw, dzRaw);

    if (targetDistance <= epsilon) {
      return { occluded: false, targetDistance: 0 };
    }

    const dir: [number, number, number] = [
      dxRaw / targetDistance,
      dyRaw / targetDistance,
      dzRaw / targetDistance,
    ];
    const origin: [number, number, number] = [ox, oy, oz];

    let closestHit = Number.POSITIVE_INFINITY;
    let closestId: string | undefined;

    for (const box of occluders) {
      this.assertFiniteVec3(box.min, `occluder(${box.id}).min`);
      this.assertFiniteVec3(box.max, `occluder(${box.id}).max`);

      const tHit = this.intersectRayAABB(origin, dir, box.min, box.max, epsilon);
      if (
        tHit !== null &&
        tHit > epsilon &&
        tHit < targetDistance - epsilon &&
        tHit < closestHit
      ) {
        closestHit = tHit;
        closestId = box.id;
      }
    }

    if (closestId !== undefined) {
      return {
        occluded: true,
        targetDistance,
        hitDistance: closestHit,
        occluderId: closestId,
      };
    }

    return {
      occluded: false,
      targetDistance,
    };
  }

  private intersectRayAABB(
    origin: [number, number, number],
    dir: [number, number, number],
    min: [number, number, number],
    max: [number, number, number],
    epsilon: number
  ): number | null {
    let tMin = Number.NEGATIVE_INFINITY;
    let tMax = Number.POSITIVE_INFINITY;

    for (let axis = 0; axis < 3; axis++) {
      const o = origin[axis];
      const d = dir[axis];
      const bMin = Math.min(min[axis], max[axis]);
      const bMax = Math.max(min[axis], max[axis]);

      if (Math.abs(d) < epsilon) {
        if (o < bMin || o > bMax) {
          return null;
        }
        continue;
      }

      const invD = 1 / d;
      let t1 = (bMin - o) * invD;
      let t2 = (bMax - o) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }

      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) {
        return null;
      }
    }

    if (tMax < epsilon) {
      return null;
    }

    return tMin > epsilon ? tMin : tMax;
  }

  private assertFiniteVec3(v: [number, number, number], label: string): void {
    if (
      !Array.isArray(v) ||
      v.length !== 3 ||
      !Number.isFinite(v[0]) ||
      !Number.isFinite(v[1]) ||
      !Number.isFinite(v[2])
    ) {
      throw new RangeError(`${label} must be a finite 3-tuple.`);
    }
  }
}
