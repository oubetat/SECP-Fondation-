/**
 * PATCH-277: Engineering Hit Tester
 * Converts viewport ray intersections to stable engineering entity hits.
 */

import * as THREE from 'three';
import { HitResult } from './SelectionTypes277';
import { SelectionType } from './ViewportTypes276';

export class EngineeringHitTester {
  private raycaster: THREE.Raycaster;

  constructor() {
    this.raycaster = new THREE.Raycaster();
    this.raycaster.params.Line = { threshold: 0.1 };
    this.raycaster.params.Points = { threshold: 0.1 };
  }

  public test(
    ndc: { x: number; y: number },
    camera: THREE.Camera,
    scene: THREE.Scene
  ): HitResult | null {
    const coords = new THREE.Vector2(ndc.x, ndc.y);
    this.raycaster.setFromCamera(coords, camera);
    const intersects = this.raycaster.intersectObjects(scene.children, true);

    if (intersects.length === 0) return null;

    // Sort by distance and priority logic
    for (const intersect of intersects) {
      const obj = intersect.object;
      // We look for objects with explicit engineering metadata in userData
      if (obj.userData && obj.userData.id) {
        return {
          entityId: obj.userData.id,
          entityType: this.mapObjectType(obj),
          distance: intersect.distance,
          point: [intersect.point.x, intersect.point.y, intersect.point.z],
          normal: intersect.face ? [intersect.face.normal.x, intersect.face.normal.y, intersect.face.normal.z] : undefined,
          parentPartId: obj.userData.partId || 'PART-P001',
          parentBodyId: obj.userData.bodyId || 'BODY-B001',
          isVisualOnly: false
        };
      }
    }

    return null;
  }

  public encodePickingColor(pickId: number): [number, number, number] {
    if (
      typeof pickId !== 'number' ||
      !Number.isInteger(pickId) ||
      pickId < 1 ||
      pickId > 0xffffff
    ) {
      throw new RangeError(
        `pickId must be an integer in [1, ${0xffffff}]; received ${String(pickId)}.`
      );
    }
    const r = (pickId >> 16) & 0xff;
    const g = (pickId >> 8) & 0xff;
    const b = pickId & 0xff;
    return [r, g, b];
  }

  public decodePickingColor(r: number, g: number, b: number): number | null {
    if (
      !Number.isInteger(r) || r < 0 || r > 255 ||
      !Number.isInteger(g) || g < 0 || g > 255 ||
      !Number.isInteger(b) || b < 0 || b > 255
    ) {
      return null;
    }
    const pickId = (r << 16) | (g << 8) | b;
    return pickId === 0 ? null : pickId;
  }

  public readGpuPickingBuffer(
    source:
      | Uint8Array
      | Uint8ClampedArray
      | { renderer: THREE.WebGLRenderer; target: THREE.WebGLRenderTarget },
    width: number,
    height: number,
    x: number,
    y: number,
    idMap?: Map<number, string> | Record<number, string>
  ): { pickId: number; rgb: [number, number, number]; entityId: string | null } | null {
    if (
      !Number.isInteger(width) || width <= 0 ||
      !Number.isInteger(height) || height <= 0 ||
      !Number.isInteger(x) || x < 0 || x >= width ||
      !Number.isInteger(y) || y < 0 || y >= height
    ) {
      return null;
    }

    let r: number;
    let g: number;
    let b: number;

    if (source instanceof Uint8Array || source instanceof Uint8ClampedArray) {
      const expectedMinBytes = width * height * 4;
      if (source.length < expectedMinBytes) {
        return null;
      }
      const offset = (y * width + x) * 4;
      r = source[offset];
      g = source[offset + 1];
      b = source[offset + 2];
    } else if (source && source.renderer && source.target) {
      const pixel = new Uint8Array(4);
      source.renderer.readRenderTargetPixels(source.target, x, y, 1, 1, pixel);
      r = pixel[0];
      g = pixel[1];
      b = pixel[2];
    } else {
      return null;
    }

    const pickId = this.decodePickingColor(r, g, b);
    if (pickId === null) {
      return null;
    }

    let entityId: string | null = null;
    if (idMap instanceof Map) {
      entityId = idMap.get(pickId) ?? null;
    } else if (idMap && typeof idMap === 'object') {
      entityId = idMap[pickId] ?? null;
    }

    return {
      pickId,
      rgb: [r, g, b],
      entityId,
    };
  }

  private mapObjectType(obj: THREE.Object3D): SelectionType {
    if (obj instanceof THREE.Mesh) return 'FACE';
    if (obj instanceof THREE.Line || obj instanceof THREE.LineSegments) return 'EDGE';
    if (obj instanceof THREE.Points) return 'VERTEX';
    return 'BODY';
  }
}
