/**
 * PATCH-276: Engineering Tessellation Engine
 * Generates and caches typed-array triangle meshes (positions, normals, indices)
 * with finite dimension validation and hit/miss cache accounting.
 */

export interface TessellationBuffer {
  entityId: string;
  dimensions: [number, number, number];
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  triangleCount: number;
  boundingBox: {
    min: [number, number, number];
    max: [number, number, number];
  };
}

export interface TessellationCacheStats {
  entryCount: number;
  hits: number;
  misses: number;
  totalVertices: number;
  totalTriangles: number;
}

export class EngineeringTessellationEngine {
  private cache: Map<string, TessellationBuffer> = new Map();
  private cacheHits: number = 0;
  private cacheMisses: number = 0;

  constructor() {}

  public tessellateBox(
    entityId: string,
    width: number,
    height: number,
    depth: number
  ): TessellationBuffer {
    if (typeof entityId !== 'string' || entityId.trim().length === 0) {
      throw new RangeError('entityId must be a non-empty string.');
    }
    this.assertPositiveFinite(width, 'width');
    this.assertPositiveFinite(height, 'height');
    this.assertPositiveFinite(depth, 'depth');

    const cached = this.cache.get(entityId);
    if (
      cached &&
      cached.dimensions[0] === width &&
      cached.dimensions[1] === height &&
      cached.dimensions[2] === depth
    ) {
      this.cacheHits += 1;
      return cached;
    }

    this.cacheMisses += 1;

    const hx = width / 2;
    const hy = height / 2;
    const hz = depth / 2;

    // 24 vertices (4 per face) with flat outward normals matching origin-centered BoxGeometry
    const positions = new Float32Array([
      // +Z (Front)
      -hx, -hy,  hz,   hx, -hy,  hz,   hx,  hy,  hz,  -hx,  hy,  hz,
      // -Z (Back)
       hx, -hy, -hz,  -hx, -hy, -hz,  -hx,  hy, -hz,   hx,  hy, -hz,
      // +Y (Top)
      -hx,  hy,  hz,   hx,  hy,  hz,   hx,  hy, -hz,  -hx,  hy, -hz,
      // -Y (Bottom)
      -hx, -hy, -hz,   hx, -hy, -hz,   hx, -hy,  hz,  -hx, -hy,  hz,
      // +X (Right)
       hx, -hy,  hz,   hx, -hy, -hz,   hx,  hy, -hz,   hx,  hy,  hz,
      // -X (Left)
      -hx, -hy, -hz,  -hx, -hy,  hz,  -hx,  hy,  hz,  -hx,  hy, -hz,
    ]);

    const normals = new Float32Array([
      // +Z
      0, 0, 1,  0, 0, 1,  0, 0, 1,  0, 0, 1,
      // -Z
      0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1,
      // +Y
      0, 1, 0,  0, 1, 0,  0, 1, 0,  0, 1, 0,
      // -Y
      0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0,
      // +X
      1, 0, 0,  1, 0, 0,  1, 0, 0,  1, 0, 0,
      // -X
      -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0,
    ]);

    // 12 triangles = 36 indices (CCW outward winding)
    const indices = new Uint32Array([
      0,  1,  2,   0,  2,  3,  // +Z
      4,  5,  6,   4,  6,  7,  // -Z
      8,  9, 10,   8, 10, 11,  // +Y
      12, 13, 14,  12, 14, 15, // -Y
      16, 17, 18,  16, 18, 19, // +X
      20, 21, 22,  20, 22, 23, // -X
    ]);

    const buffer: TessellationBuffer = {
      entityId,
      dimensions: [width, height, depth],
      positions,
      normals,
      indices,
      vertexCount: 24,
      triangleCount: 12,
      boundingBox: {
        min: [-hx, -hy, -hz],
        max: [hx, hy, hz],
      },
    };

    this.cache.set(entityId, buffer);
    return buffer;
  }

  public getCachedBuffer(entityId: string): TessellationBuffer | null {
    const cached = this.cache.get(entityId);
    if (!cached) return null;
    this.cacheHits += 1;
    return cached;
  }

  public invalidate(entityId: string): boolean {
    return this.cache.delete(entityId);
  }

  public clearCache(): void {
    this.cache.clear();
  }

  public getCacheStats(): TessellationCacheStats {
    let totalVertices = 0;
    let totalTriangles = 0;
    for (const buf of this.cache.values()) {
      totalVertices += buf.vertexCount;
      totalTriangles += buf.triangleCount;
    }
    return {
      entryCount: this.cache.size,
      hits: this.cacheHits,
      misses: this.cacheMisses,
      totalVertices,
      totalTriangles,
    };
  }

  private assertPositiveFinite(value: number, name: string): void {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new RangeError(`${name} must be a positive finite number.`);
    }
  }
}
