import { describe, it, expect } from 'vitest';
import { EngineeringSectionSystem } from '../EngineeringSectionSystem279';
import { HardAcceptanceGate279 } from '../HardAcceptanceGate279';
import {
  FemTetraMesh279,
  SectionPlane279,
  SectionSegment279,
  Triangle3D_279,
  Vec3_279,
} from '../SectionTypes279';

const makePlane = (
  origin: Vec3_279 = [0, 0, 0],
  normal: Vec3_279 = [0, 0, 1],
  offset = 0,
  flip = false,
  active = true,
  id = 'P1'
): SectionPlane279 => ({
  id,
  name: 'TestPlane',
  origin,
  normal,
  offset,
  flip,
  active,
  locked: false,
});

const makeBoxTriangles = (
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number
): Triangle3D_279[] => {
  const v000: Vec3_279 = [minX, minY, minZ];
  const v100: Vec3_279 = [maxX, minY, minZ];
  const v110: Vec3_279 = [maxX, maxY, minZ];
  const v010: Vec3_279 = [minX, maxY, minZ];
  const v001: Vec3_279 = [minX, minY, maxZ];
  const v101: Vec3_279 = [maxX, minY, maxZ];
  const v111: Vec3_279 = [maxX, maxY, maxZ];
  const v011: Vec3_279 = [minX, maxY, maxZ];

  return [
    // -Z
    [v000, v110, v100],
    [v000, v010, v110],
    // +Z
    [v001, v101, v111],
    [v001, v111, v011],
    // -Y
    [v000, v100, v101],
    [v000, v101, v001],
    // +Y
    [v010, v111, v110],
    [v010, v011, v111],
    // -X
    [v000, v001, v011],
    [v000, v011, v010],
    // +X
    [v100, v110, v111],
    [v100, v111, v101],
  ];
};

const triangleArea3D = (tri: Triangle3D_279): number => {
  const ab: Vec3_279 = [tri[1][0] - tri[0][0], tri[1][1] - tri[0][1], tri[1][2] - tri[0][2]];
  const ac: Vec3_279 = [tri[2][0] - tri[0][0], tri[2][1] - tri[0][1], tri[2][2] - tri[0][2]];
  const cx = ab[1] * ac[2] - ab[2] * ac[1];
  const cy = ab[2] * ac[0] - ab[0] * ac[2];
  const cz = ab[0] * ac[1] - ab[1] * ac[0];
  return 0.5 * Math.hypot(cx, cy, cz);
};

const vecDist = (a: Vec3_279, b: Vec3_279): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const makeUnitCubeTetraMesh = (): { mesh: FemTetraMesh279; scalars: number[] } => {
  // 8 cube vertices: T(x,y,z) = 100 + 10x + 20y + 30z
  const nodes: Vec3_279[] = [
    [0, 0, 0], // 0
    [1, 0, 0], // 1
    [1, 1, 0], // 2
    [0, 1, 0], // 3
    [0, 0, 1], // 4
    [1, 0, 1], // 5
    [1, 1, 1], // 6
    [0, 1, 1], // 7
  ];
  // 6 Kuhn tetrahedra partitioning [0,1]^3 exactly
  const tetrahedra: Array<[number, number, number, number]> = [
    [0, 1, 2, 6],
    [0, 2, 3, 6],
    [0, 3, 7, 6],
    [0, 7, 4, 6],
    [0, 4, 5, 6],
    [0, 5, 1, 6],
  ];
  const scalars = nodes.map(([x, y, z]) => 100 + 10 * x + 20 * y + 30 * z);
  return { mesh: { nodes, tetrahedra }, scalars };
};

describe('TASK-020C — EngineeringSectionSystem279 & HardAcceptanceGate279', () => {
  describe('#1 intersectBRep', () => {
    it('computes exact intersection segment [(0,0,0),(2,0,0)] of length 2.0 on z=0', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const tri: Triangle3D_279 = [
        [0, 0, -1],
        [0, 0, 1],
        [2, 0, 0],
      ];
      const segs = sys.intersectBRep([tri], makePlane([0, 0, 0], [0, 0, 1], 0));
      expect(segs).toHaveLength(1);

      const [a, b] = segs[0];
      const len = vecDist(a, b);
      expect(len).toBeCloseTo(2.0, 9);

      const sorted = [a, b].sort((p, q) => p[0] - q[0]);
      expect(sorted[0][0]).toBeCloseTo(0, 9);
      expect(sorted[0][1]).toBeCloseTo(0, 9);
      expect(sorted[0][2]).toBeCloseTo(0, 9);
      expect(sorted[1][0]).toBeCloseTo(2, 9);
      expect(sorted[1][1]).toBeCloseTo(0, 9);
      expect(sorted[1][2]).toBeCloseTo(0, 9);
    });

    it('respects positive plane offset=0.5 exactly', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const tri: Triangle3D_279 = [
        [0, 0, -1],
        [0, 0, 1],
        [2, 0, 0],
      ];
      const segs = sys.intersectBRep([tri], makePlane([0, 0, 0], [0, 0, 1], 0.5));
      expect(segs).toHaveLength(1);

      const [a, b] = segs[0];
      expect(a[2]).toBeCloseTo(0.5, 9);
      expect(b[2]).toBeCloseTo(0.5, 9);
      // At z=0.5: edge (0,0,-1)-(0,0,1) -> (0,0,0.5); edge (0,0,1)-(2,0,0) -> (1,0,0.5)
      expect(vecDist(a, b)).toBeCloseTo(1.0, 9);
    });

    it('returns empty array when triangle lies strictly above plane', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const tri: Triangle3D_279 = [
        [0, 0, 2],
        [1, 0, 3],
        [0, 1, 4],
      ];
      expect(sys.intersectBRep([tri], makePlane([0, 0, 0], [0, 0, 1]))).toEqual([]);
    });

    it('throws RangeError on zero normal vector', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const tri: Triangle3D_279 = [
        [0, 0, -1],
        [0, 0, 1],
        [2, 0, 0],
      ];
      expect(() => sys.intersectBRep([tri], makePlane([0, 0, 0], [0, 0, 0]))).toThrow(RangeError);
    });

    it('returns empty array for empty triangle list', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      expect(sys.intersectBRep([], makePlane([0, 0, 0], [0, 0, 1]))).toEqual([]);
    });
  });

  describe('#2 exposeInternalCavities', () => {
    it('exposes only intersected inner shell (exposedCount === 1)', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const outer = makeBoxTriangles(-10, 10, -10, 10, -10, 10);
      const innerCut = makeBoxTriangles(-2, 2, -2, 2, -2, 2);
      const innerFar = makeBoxTriangles(5, 8, 5, 8, 5, 8);

      const res = sys.exposeInternalCavities(
        outer,
        [
          { shellId: 'CORE_CAVITY', triangles: innerCut },
          { shellId: 'UPPER_POCKET', triangles: innerFar },
        ],
        makePlane([0, 0, 0], [0, 0, 1], 0)
      );

      expect(res.outerSegments.length).toBeGreaterThanOrEqual(4);
      expect(res.exposedCount).toBe(1);
      expect(res.cavities[0].shellId).toBe('CORE_CAVITY');
      expect(res.cavities[0].exposed).toBe(true);
      expect(res.cavities[0].segments.length).toBeGreaterThanOrEqual(4);
      expect(res.cavities[1].shellId).toBe('UPPER_POCKET');
      expect(res.cavities[1].exposed).toBe(false);
      expect(res.cavities[1].segments).toEqual([]);
    });

    it('reports exposedCount === 0 when plane misses outer body and cavities', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const outer = makeBoxTriangles(-10, 10, -10, 10, -10, 10);
      const inner = makeBoxTriangles(-2, 2, -2, 2, -2, 2);

      const res = sys.exposeInternalCavities(
        outer,
        [{ shellId: 'CORE', triangles: inner }],
        makePlane([0, 0, 50], [0, 0, 1], 0)
      );
      expect(res.outerSegments).toEqual([]);
      expect(res.exposedCount).toBe(0);
      expect(res.cavities[0].exposed).toBe(false);
    });

    it('returns empty cavities array when innerShells is empty', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const outer = makeBoxTriangles(-10, 10, -10, 10, -10, 10);
      const res = sys.exposeInternalCavities(outer, [], makePlane([0, 0, 0], [0, 0, 1], 0));
      expect(res.cavities).toEqual([]);
      expect(res.exposedCount).toBe(0);
      expect(res.outerSegments.length).toBeGreaterThanOrEqual(4);
    });

    it('throws RangeError on zero normal', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const outer = makeBoxTriangles(-1, 1, -1, 1, -1, 1);
      expect(() =>
        sys.exposeInternalCavities(outer, [], makePlane([0, 0, 0], [0, 0, 0], 0))
      ).toThrow(RangeError);
    });
  });

  describe('#3 clipAssembly', () => {
    it('clips component A to positive halfspace z >= 0 and excludes component B', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      sys.setExcludedComponents(['B']);

      const boxA = makeBoxTriangles(-1, 1, -1, 1, -2, 2);
      const boxB = makeBoxTriangles(3, 5, -1, 1, -2, 2);
      const res = sys.clipAssembly(
        [
          { componentId: 'A', triangles: boxA },
          { componentId: 'B', triangles: boxB },
        ],
        makePlane([0, 0, 0], [0, 0, 1], 0)
      );

      expect(res.excludedIds).toEqual(['B']);
      expect(res.clippedComponents).toHaveLength(1);
      expect(res.clippedComponents[0].componentId).toBe('A');
      expect(res.clippedComponents[0].triangles.length).toBeGreaterThan(0);

      for (const tri of res.clippedComponents[0].triangles) {
        for (const v of tri) {
          expect(v[2]).toBeGreaterThanOrEqual(-1e-7);
        }
      }
    });

    it('yields 0 triangles for component fully in negative halfspace (z < 0)', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const subZero = makeBoxTriangles(0, 1, 0, 1, -5, -1);
      const res = sys.clipAssembly(
        [{ componentId: 'NEG', triangles: subZero }],
        makePlane([0, 0, 0], [0, 0, 1], 0)
      );
      expect(res.clippedComponents[0].triangles).toEqual([]);
    });

    it('preserves triangle count for component fully in positive halfspace (z > 0)', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const posBox = makeBoxTriangles(0, 1, 0, 1, 2, 5);
      const res = sys.clipAssembly(
        [{ componentId: 'POS', triangles: posBox }],
        makePlane([0, 0, 0], [0, 0, 1], 0)
      );
      expect(res.clippedComponents[0].triangles).toHaveLength(posBox.length);
    });

    it('throws RangeError on zero normal', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      expect(() =>
        sys.clipAssembly(
          [{ componentId: 'A', triangles: makeBoxTriangles(0, 1, 0, 1, -1, 1) }],
          makePlane([0, 0, 0], [0, 0, 0], 0)
        )
      ).toThrow(RangeError);
    });
  });

  describe('#4 generateSectionCap', () => {
    it('triangulates concave L-shape into 4 triangles with exact area 3.0', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const pts: Vec3_279[] = [
        [0, 0, 0],
        [2, 0, 0],
        [2, 1, 0],
        [1, 1, 0],
        [1, 2, 0],
        [0, 2, 0],
      ];
      const segs: SectionSegment279[] = pts.map((p, i) => [p, pts[(i + 1) % pts.length]]);
      const res = sys.generateSectionCap(segs, makePlane([0, 0, 0], [0, 0, 1], 0));

      expect(res.degenerate).toBe(false);
      expect(res.loops).toHaveLength(1);
      expect(res.triangles).toHaveLength(4);
      expect(res.area).toBeCloseTo(3.0, 9);

      const summedArea = res.triangles.reduce((acc, t) => acc + triangleArea3D(t), 0);
      expect(summedArea).toBeCloseTo(3.0, 9);
    });

    it('fails closed with INSUFFICIENT_SEGMENTS when fewer than 3 segments are passed', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const res = sys.generateSectionCap(
        [
          [
            [0, 0, 0],
            [1, 0, 0],
          ],
          [
            [1, 0, 0],
            [1, 1, 0],
          ],
        ],
        makePlane()
      );
      expect(res.degenerate).toBe(true);
      expect(res.triangles).toEqual([]);
      expect(res.area).toBe(0);
      expect(res.reason).toBe('INSUFFICIENT_SEGMENTS');
    });

    it('fails closed with OPEN_LOOP when contour is not closed', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const openSegs: SectionSegment279[] = [
        [
          [0, 0, 0],
          [2, 0, 0],
        ],
        [
          [2, 0, 0],
          [2, 2, 0],
        ],
        [
          [2, 2, 0],
          [0, 2, 0],
        ],
      ];
      const res = sys.generateSectionCap(openSegs, makePlane());
      expect(res.degenerate).toBe(true);
      expect(res.triangles).toEqual([]);
      expect(res.area).toBe(0);
      expect(res.reason).toBe('OPEN_LOOP');
    });

    it('fails closed with UNSUPPORTED_HOLES_OR_MULTI_LOOP on 2 nested loops (hole)', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const outer: Vec3_279[] = [
        [0, 0, 0],
        [4, 0, 0],
        [4, 4, 0],
        [0, 4, 0],
      ];
      const hole: Vec3_279[] = [
        [1, 1, 0],
        [3, 1, 0],
        [3, 3, 0],
        [1, 3, 0],
      ];
      const segs: SectionSegment279[] = [
        ...outer.map((p, i): SectionSegment279 => [p, outer[(i + 1) % outer.length]]),
        ...hole.map((p, i): SectionSegment279 => [p, hole[(i + 1) % hole.length]]),
      ];
      const res = sys.generateSectionCap(segs, makePlane([0, 0, 0], [0, 0, 1], 0));
      expect(res.degenerate).toBe(true);
      expect(res.triangles).toEqual([]);
      expect(res.area).toBe(0);
      expect(res.loops).toHaveLength(2);
      expect(res.reason).toBe('UNSUPPORTED_HOLES_OR_MULTI_LOOP');
    });
  });

  describe('#6 clipFemMesh', () => {
    it('clips 3+1 tetrahedron into 1 triangle with exact linear scalars T=x+2y+3z at z=0.5', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const mesh: FemTetraMesh279 = {
        nodes: [
          [0, 0, 0],
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
        tetrahedra: [[0, 1, 2, 3]],
      };
      const scalars = [0, 1, 2, 3]; // T = x + 2y + 3z
      const res = sys.clipFemMesh(mesh, scalars, makePlane([0, 0, 0], [0, 0, 1], 0.5));

      expect(res.cutElementCount).toBe(1);
      expect(res.clippedTriangles).toHaveLength(1);
      expect(res.scalarValues).toHaveLength(1);

      const tri = res.clippedTriangles[0];
      const vals = res.scalarValues[0];
      for (let i = 0; i < 3; i++) {
        const [x, y, z] = tri[i];
        expect(z).toBeCloseTo(0.5, 9);
        expect(vals[i]).toBeCloseTo(x + 2 * y + 3 * z, 9);
      }
      // At z=0.5, cut triangle vertices are (0,0,0.5), (0.5,0,0.5), (0,0.5,0.5) => area = 0.125
      expect(triangleArea3D(tri)).toBeCloseTo(0.125, 9);
    });

    it('clips 2+2 tetrahedron (quad split) into 2 triangles with exact linear scalars T=x+2y+3z at z=0.5', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      // 2 nodes at z=0, 2 nodes at z=1 forming a non-degenerate skewed tetrahedron.
      // Cut plane z=0.5 intersects edges at (0.5,0,0.5), (0.5,1,0.5), (1.5,1,0.5), (1.5,0,0.5) => exact 1x1 square (area = 1.0).
      const mesh: FemTetraMesh279 = {
        nodes: [
          [0, 0, 0], // 0 (z < 0.5)
          [2, 0, 0], // 1 (z < 0.5)
          [1, 0, 1], // 2 (z > 0.5)
          [1, 2, 1], // 3 (z > 0.5)
        ],
        tetrahedra: [[0, 1, 2, 3]],
      };
      const scalars = mesh.nodes.map(([x, y, z]) => x + 2 * y + 3 * z);
      const res = sys.clipFemMesh(mesh, scalars, makePlane([0, 0, 0], [0, 0, 1], 0.5));

      expect(res.cutElementCount).toBe(1);
      expect(res.clippedTriangles).toHaveLength(2);
      expect(res.scalarValues).toHaveLength(2);

      let totalArea = 0;
      for (let t = 0; t < res.clippedTriangles.length; t++) {
        const tri = res.clippedTriangles[t];
        const vals = res.scalarValues[t];
        for (let k = 0; k < 3; k++) {
          const [x, y, z] = tri[k];
          expect(z).toBeCloseTo(0.5, 9);
          expect(vals[k]).toBeCloseTo(x + 2 * y + 3 * z, 9);
        }
        const a = triangleArea3D(tri);
        expect(a).toBeGreaterThan(0);
        totalArea += a;
      }
      expect(totalArea).toBeCloseTo(1.0, 9);
    });

    it('throws RangeError when nodalScalars length mismatches node count', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const mesh: FemTetraMesh279 = {
        nodes: [
          [0, 0, 0],
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
        tetrahedra: [[0, 1, 2, 3]],
      };
      expect(() => sys.clipFemMesh(mesh, [1, 2], makePlane())).toThrow(RangeError);
    });

    it('throws RangeError when tetrahedron references out-of-bounds node index 99', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const mesh: FemTetraMesh279 = {
        nodes: [
          [0, 0, 0],
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
        tetrahedra: [[0, 1, 2, 99]],
      };
      expect(() => sys.clipFemMesh(mesh, [0, 1, 2, 3], makePlane())).toThrow(RangeError);
    });

    it('returns cutElementCount === 0 when plane does not cross tetrahedron', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const mesh: FemTetraMesh279 = {
        nodes: [
          [0, 0, 0],
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
        tetrahedra: [[0, 1, 2, 3]],
      };
      const res = sys.clipFemMesh(mesh, [0, 1, 2, 3], makePlane([0, 0, 5], [0, 0, 1], 0));
      expect(res.cutElementCount).toBe(0);
      expect(res.clippedTriangles).toEqual([]);
      expect(res.scalarValues).toEqual([]);
    });
  });

  describe('#8 getGpuClippingPlanes', () => {
    it('exports exact uniform vec4 for offset=5, flip=true, and 6 box containment planes', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const id = sys.addPlane('MainZ', [0, 0, 0], [0, 0, 1]);
      sys.updatePlane(id, { offset: 5, flip: false });

      const unflipped = sys.getGpuClippingPlanes();
      expect(unflipped.uniformsVec4).toHaveLength(1);
      expect(unflipped.uniformsVec4[0]).toEqual([0, 0, 1, -5]);
      expect(unflipped.planes).toHaveLength(1);
      expect(unflipped.planes[0].constant).toBeCloseTo(-5, 9);
      expect(unflipped.boxPlanesCount).toBe(0);

      sys.updatePlane(id, { flip: true });
      sys.setBox({ min: [-1, -2, -3], max: [4, 5, 6] });
      const flippedWithBox = sys.getGpuClippingPlanes();
      expect(flippedWithBox.uniformsVec4[0]).toEqual([0, 0, -1, 5]);
      expect(flippedWithBox.boxPlanesCount).toBe(6);
      expect(flippedWithBox.planes).toHaveLength(7);
      expect(flippedWithBox.threePlanes).toHaveLength(7);
    });

    it('omits inactive planes', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const id = sys.addPlane('Hidden', [0, 0, 0], [0, 0, 1]);
      sys.toggleSection(id);
      const res = sys.getGpuClippingPlanes();
      expect(res.planes).toEqual([]);
      expect(res.uniformsVec4).toEqual([]);
    });

    it('skips zero-normal planes safely', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      sys.addPlane('Bad', [0, 0, 0], [0, 0, 0]);
      const res = sys.getGpuClippingPlanes();
      expect(res.planes).toEqual([]);
      expect(res.threePlanes).toEqual([]);
    });

    it('sets boxPlanesCount === 0 after setBox(null)', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      sys.setBox({ min: [0, 0, 0], max: [1, 1, 1] });
      expect(sys.getGpuClippingPlanes().boxPlanesCount).toBe(6);
      sys.setBox(null);
      expect(sys.getGpuClippingPlanes().boxPlanesCount).toBe(0);
    });
  });

  describe('#9 setExcludedComponents / getExcludedComponents', () => {
    it('deduplicates excluded IDs, notifies listeners, and affects clipAssembly', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const events: string[][] = [];
      sys.addListener((s) => events.push(s.excludedComponents ?? []));

      sys.setExcludedComponents(['B', 'B', 'A']);
      expect(sys.getExcludedComponents()).toEqual(['B', 'A']);
      expect(events).toHaveLength(1);
      expect(events[0]).toEqual(['B', 'A']);

      const res = sys.clipAssembly(
        [
          { componentId: 'A', triangles: makeBoxTriangles(0, 1, 0, 1, -1, 1) },
          { componentId: 'B', triangles: makeBoxTriangles(0, 1, 0, 1, -1, 1) },
          { componentId: 'C', triangles: makeBoxTriangles(0, 1, 0, 1, -1, 1) },
        ],
        makePlane()
      );
      expect(res.excludedIds).toEqual(['A', 'B']);
      expect(res.clippedComponents.map((c) => c.componentId)).toEqual(['C']);
    });

    it('clears excluded list when given empty array', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      sys.setExcludedComponents(['X', 'Y']);
      sys.setExcludedComponents([]);
      expect(sys.getExcludedComponents()).toEqual([]);
    });

    it('returns an immutable defensive copy from getExcludedComponents()', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      sys.setExcludedComponents(['PART_1']);
      const copy = sys.getExcludedComponents();
      copy.push('MUTATED');
      expect(sys.getExcludedComponents()).toEqual(['PART_1']);
    });

    it('ignores nonexistent excluded ID without breaking clipAssembly', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      sys.setExcludedComponents(['GHOST']);
      const res = sys.clipAssembly(
        [{ componentId: 'REAL', triangles: makeBoxTriangles(0, 1, 0, 1, -1, 1) }],
        makePlane()
      );
      expect(res.excludedIds).toEqual([]);
      expect(res.clippedComponents).toHaveLength(1);
      expect(res.clippedComponents[0].componentId).toBe('REAL');
    });
  });

  describe('#10 alignToFace', () => {
    it('builds exact right-handed orthonormal basis for collinear normal [1,0,0]', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const id = sys.addPlane('FaceX', [0, 0, 0], [0, 0, 1]);
      const frame = sys.alignToFace(id, [5, 2, -1], [1, 0, 0]);

      expect(frame.planeId).toBe(id);
      expect(frame.origin).toEqual([5, 2, -1]);
      expect(frame.normal).toEqual([1, 0, 0]);
      expect(frame.uAxis[0]).toBeCloseTo(0, 12);
      expect(frame.uAxis[1]).toBeCloseTo(0, 12);
      expect(frame.uAxis[2]).toBeCloseTo(-1, 12);
      expect(frame.vAxis[0]).toBeCloseTo(0, 12);
      expect(frame.vAxis[1]).toBeCloseTo(1, 12);
      expect(frame.vAxis[2]).toBeCloseTo(0, 12);

      // Orthonormality & right-handed cross product u x v = n
      const dot = (a: Vec3_279, b: Vec3_279) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      expect(Math.abs(dot(frame.uAxis, frame.vAxis))).toBeLessThan(1e-12);
      expect(Math.abs(dot(frame.uAxis, frame.normal))).toBeLessThan(1e-12);
      expect(Math.abs(dot(frame.vAxis, frame.normal))).toBeLessThan(1e-12);
      expect(Math.hypot(...frame.uAxis)).toBeCloseTo(1, 12);
      expect(Math.hypot(...frame.vAxis)).toBeCloseTo(1, 12);
      expect(Math.hypot(...frame.normal)).toBeCloseTo(1, 12);
    });

    it('throws RangeError on zero faceNormal', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const id = sys.addPlane('P', [0, 0, 0], [0, 0, 1]);
      expect(() => sys.alignToFace(id, [0, 0, 0], [0, 0, 0])).toThrow(RangeError);
    });

    it('throws RangeError for unknown planeId', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      expect(() => sys.alignToFace('UNKNOWN_ID', [0, 0, 0], [0, 0, 1])).toThrow(RangeError);
    });

    it('falls back safely when upHint is parallel to faceNormal', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const id = sys.addPlane('ParallelHint', [0, 0, 0], [0, 0, 1]);
      const frame = sys.alignToFace(id, [0, 0, 0], [0, 0, 1], [0, 0, 10]);
      expect(Math.hypot(...frame.uAxis)).toBeCloseTo(1, 12);
      expect(Math.hypot(...frame.vAxis)).toBeCloseTo(1, 12);
      const dotUN =
        frame.uAxis[0] * frame.normal[0] +
        frame.uAxis[1] * frame.normal[1] +
        frame.uAxis[2] * frame.normal[2];
      expect(Math.abs(dotUN)).toBeLessThan(1e-12);
    });
  });

  describe('#11 interpolateCfdField', () => {
    it('reproduces linear field T=100+10x+20y+30z exactly at (0.25, 0.25, 0.5) => 122.5', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const { mesh, scalars } = makeUnitCubeTetraMesh();
      const res = sys.interpolateCfdField(mesh, scalars, makePlane([0, 0, 0], [0, 0, 1], 0.5), [
        [0.25, 0.25, 0.5],
      ]);

      expect(res.cutTriangleCount).toBeGreaterThan(0);
      expect(res.samples).toHaveLength(1);
      expect(res.samples[0].value).toBeCloseTo(122.5, 9);
      expect(res.min).toBeCloseTo(122.5, 9);
      expect(res.max).toBeCloseTo(122.5, 9);
    });

    it('throws RangeError when scalarField length mismatches nodes', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const { mesh } = makeUnitCubeTetraMesh();
      expect(() =>
        sys.interpolateCfdField(mesh, [1, 2, 3], makePlane([0, 0, 0], [0, 0, 1], 0.5))
      ).toThrow(RangeError);
    });

    it('excludes off-plane and out-of-domain queryPoints strictly (no silent IDW)', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const { mesh, scalars } = makeUnitCubeTetraMesh();
      const res = sys.interpolateCfdField(mesh, scalars, makePlane([0, 0, 0], [0, 0, 1], 0.5), [
        [0.5, 0.5, 0.9], // off-plane
        [2.0, 2.0, 0.5], // out-of-domain
      ]);
      expect(res.cutTriangleCount).toBeGreaterThan(0);
      expect(res.samples).toEqual([]);
      expect(Number.isNaN(res.min)).toBe(true);
      expect(Number.isNaN(res.max)).toBe(true);
    });

    it('returns empty samples and cutTriangleCount === 0 for non-cutting plane', () => {
      const sys = new EngineeringSectionSystem('REV-1');
      const { mesh, scalars } = makeUnitCubeTetraMesh();
      const res = sys.interpolateCfdField(mesh, scalars, makePlane([0, 0, 10], [0, 0, 1], 0), [
        [0.5, 0.5, 10],
      ]);
      expect(res.cutTriangleCount).toBe(0);
      expect(res.samples).toEqual([]);
      expect(Number.isNaN(res.min)).toBe(true);
      expect(Number.isNaN(res.max)).toBe(true);
    });
  });

  describe('HardAcceptanceGate279', () => {
    it('evaluates PASSED with 12/12 checks and score 100', () => {
      const gate = HardAcceptanceGate279.evaluate();
      expect(gate.status).toBe('PASSED');
      expect(gate.testResults).toHaveLength(12);
      expect(gate.testResults.filter((r) => r.passed)).toHaveLength(12);
      expect(gate.score).toBe(100);
      expect(gate.digitalSignature).toMatch(/^[0-9a-f]{64}$/);
    });
  });
});
