/**
 * PATCH-279: Engineering Section System
 * Manages section plane definitions, offset calculations, revision tracking,
 * B-Rep intersection, cavity exposure, Sutherland-Hodgman assembly clipping,
 * simple-polygon ear-clipping caps, 3D tetrahedral FEM clipping, GPU clipping
 * plane uniforms, scope filtering, orthonormal face alignment, and strict linear
 * FEM CFD slice interpolation.
 */

import * as THREE from 'three';
import {
  SectionState279,
  SectionPlane279,
  SectionBox279,
  Vec3_279,
  Triangle3D_279,
  SectionSegment279,
  InnerShell279,
  CavityExposureResult279,
  AssemblyComponent279,
  ClippedAssemblyResult279,
  SectionCapResult279,
  FemTetraMesh279,
  FemClipResult279,
  GpuClippingExport279,
  AlignedFrame279,
  CfdInterpolationResult279,
} from './SectionTypes279';

const EPS = 1e-7;

export class EngineeringSectionSystem {
  private state: SectionState279;
  private listeners: ((state: SectionState279) => void)[] = [];

  constructor(revision: string) {
    this.state = {
      activeSections: [],
      box: null,
      displayMode: 'CAP_SOLID',
      scope: 'ENTIRE_MODEL',
      modelRevision: revision,
      isStale: false,
      excludedComponents: [],
    };
  }

  public addPlane(name: string, origin: [number, number, number], normal: [number, number, number]): string {
    const id = `SEC-${Math.random().toString(36).substr(2, 9)}`;
    const newPlane: SectionPlane279 = {
      id,
      name,
      origin,
      normal,
      offset: 0,
      flip: false,
      active: true,
      locked: false,
    };
    this.state.activeSections.push(newPlane);
    this.notify();
    return id;
  }

  public updatePlane(id: string, updates: Partial<SectionPlane279>) {
    const index = this.state.activeSections.findIndex((p) => p.id === id);
    if (index !== -1) {
      this.state.activeSections[index] = { ...this.state.activeSections[index], ...updates };
      this.notify();
    }
  }

  public removePlane(id: string) {
    this.state.activeSections = this.state.activeSections.filter((p) => p.id !== id);
    this.notify();
  }

  public setBox(box: SectionBox279 | null) {
    this.state.box = box;
    this.notify();
  }

  public toggleSection(id: string) {
    const plane = this.state.activeSections.find((p) => p.id === id);
    if (plane) {
      plane.active = !plane.active;
      this.notify();
    }
  }

  public validateRevision(revision: string) {
    if (this.state.modelRevision !== revision) {
      this.state.isStale = true;
      this.state.modelRevision = revision;
      this.notify();
    }
  }

  public resolveStale() {
    this.state.isStale = false;
    this.notify();
  }

  // #1 B-Rep Section Precision — exact triangle-plane signed-distance intersection
  public intersectBRep(
    triangles: Triangle3D_279[],
    plane?: SectionPlane279
  ): SectionSegment279[] {
    const { p0, nEff } = this.resolveOrientedPlane(plane);
    const segments: SectionSegment279[] = [];

    for (const tri of triangles) {
      const dists: [number, number, number] = [
        this.signedDist(tri[0], p0, nEff),
        this.signedDist(tri[1], p0, nEff),
        this.signedDist(tri[2], p0, nEff),
      ];

      // Skip coplanar triangles
      if (dists.every((d) => Math.abs(d) <= EPS)) {
        continue;
      }

      const hits: Vec3_279[] = [];
      for (let i = 0; i < 3; i++) {
        if (Math.abs(dists[i]) <= EPS) {
          this.pushUniquePoint(hits, tri[i], EPS);
        }
      }

      const edges: Array<[number, number]> = [[0, 1], [1, 2], [2, 0]];
      for (const [a, b] of edges) {
        const da = dists[a];
        const db = dists[b];
        if ((da > EPS && db < -EPS) || (da < -EPS && db > EPS)) {
          const t = da / (da - db);
          const hit: Vec3_279 = [
            tri[a][0] + t * (tri[b][0] - tri[a][0]),
            tri[a][1] + t * (tri[b][1] - tri[a][1]),
            tri[a][2] + t * (tri[b][2] - tri[a][2]),
          ];
          this.pushUniquePoint(hits, hit, EPS);
        }
      }

      if (hits.length === 2 && this.vecDist(hits[0], hits[1]) > EPS) {
        segments.push([hits[0], hits[1]]);
      }
    }

    return segments;
  }

  // #2 Internal Cavity Exposure — exposed iff cutting plane intersects cavity shell
  public exposeInternalCavities(
    outerTriangles: Triangle3D_279[],
    innerShells: InnerShell279[],
    plane?: SectionPlane279
  ): CavityExposureResult279 {
    const outerSegments = this.intersectBRep(outerTriangles, plane);
    const cavities = innerShells.map((shell) => {
      const segments = this.intersectBRep(shell.triangles, plane);
      return {
        shellId: shell.shellId,
        segments,
        exposed: segments.length > 0,
      };
    });
    const exposedCount = cavities.filter((c) => c.exposed).length;
    return {
      outerSegments,
      cavities,
      exposedCount,
    };
  }

  // #3 Assembly Clipping Stability — Sutherland-Hodgman positive half-space clipping
  public clipAssembly(
    components: AssemblyComponent279[],
    plane?: SectionPlane279
  ): ClippedAssemblyResult279 {
    const { p0, nEff } = this.resolveOrientedPlane(plane);
    const excludedSet = new Set(this.state.excludedComponents ?? []);
    const clippedComponents: Array<{ componentId: string; triangles: Triangle3D_279[] }> = [];
    const excludedIds: string[] = [];

    for (const comp of components) {
      if (excludedSet.has(comp.componentId)) {
        excludedIds.push(comp.componentId);
        continue;
      }
      const outTris: Triangle3D_279[] = [];
      for (const tri of comp.triangles) {
        const poly = this.clipPolygonToHalfspace(tri, p0, nEff);
        if (poly.length === 3) {
          outTris.push([poly[0], poly[1], poly[2]]);
        } else if (poly.length === 4) {
          outTris.push([poly[0], poly[1], poly[2]]);
          outTris.push([poly[0], poly[2], poly[3]]);
        }
      }
      clippedComponents.push({
        componentId: comp.componentId,
        triangles: outTris,
      });
    }

    return { clippedComponents, excludedIds };
  }

  // #4 Section Cap Generation — simple polygon ear-clipping (NO holes; fail-closed on multi-loop)
  public generateSectionCap(
    segments: SectionSegment279[],
    plane?: SectionPlane279
  ): SectionCapResult279 {
    if (!Array.isArray(segments) || segments.length < 3) {
      return {
        loops: [],
        triangles: [],
        area: 0,
        degenerate: true,
        reason: 'INSUFFICIENT_SEGMENTS',
      };
    }

    const { p0, nEff } = this.resolveOrientedPlane(plane);
    const stitchTol = 1e-5;
    const stitched = this.stitchLoops(segments, stitchTol);

    if (!stitched.allClosed) {
      return {
        loops: stitched.loops,
        triangles: [],
        area: 0,
        degenerate: true,
        reason: 'OPEN_LOOP',
      };
    }

    if (stitched.loops.length > 1) {
      return {
        loops: stitched.loops,
        triangles: [],
        area: 0,
        degenerate: true,
        reason: 'UNSUPPORTED_HOLES_OR_MULTI_LOOP',
      };
    }

    const loop3D = stitched.loops[0];
    if (loop3D.length < 3) {
      return {
        loops: stitched.loops,
        triangles: [],
        area: 0,
        degenerate: true,
        reason: 'DEGENERATE_LOOP',
      };
    }

    const { uAxis, vAxis } = this.buildBasis(nEff);
    let pts2D: Array<[number, number]> = loop3D.map((p) => {
      const rel: Vec3_279 = [p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]];
      return [this.dot(rel, uAxis), this.dot(rel, vAxis)];
    });

    let signedArea = this.polygonSignedArea2D(pts2D);
    if (Math.abs(signedArea) <= 1e-12) {
      return {
        loops: [loop3D],
        triangles: [],
        area: 0,
        degenerate: true,
        reason: 'ZERO_AREA',
      };
    }

    let ordered3D = [...loop3D];
    if (signedArea < 0) {
      ordered3D.reverse();
      pts2D.reverse();
      signedArea = -signedArea;
    }

    const triIndices = this.earClip2D(pts2D);
    if (!triIndices) {
      return {
        loops: [ordered3D],
        triangles: [],
        area: 0,
        degenerate: true,
        reason: 'SELF_INTERSECTING_OR_DEGENERATE_POLYGON',
      };
    }

    const triangles: Triangle3D_279[] = triIndices.map(([i, j, k]) => [
      ordered3D[i],
      ordered3D[j],
      ordered3D[k],
    ]);

    return {
      loops: [ordered3D],
      triangles,
      area: signedArea,
      degenerate: false,
    };
  }

  // #6 Mesh Domain Clipping — 3D Tetrahedra -> cut surface triangles + linear nodal scalars
  public clipFemMesh(
    mesh: FemTetraMesh279,
    nodalScalars: number[],
    plane?: SectionPlane279
  ): FemClipResult279 {
    if (!Array.isArray(nodalScalars) || nodalScalars.length !== mesh.nodes.length) {
      throw new RangeError(
        `nodalScalars length (${nodalScalars?.length}) must match nodes length (${mesh.nodes.length}).`
      );
    }
    const { p0, nEff } = this.resolveOrientedPlane(plane);
    const clippedTriangles: Triangle3D_279[] = [];
    const scalarValues: Array<[number, number, number]> = [];
    let cutElementCount = 0;

    for (const tet of mesh.tetrahedra) {
      if (!Array.isArray(tet) || tet.length !== 4) {
        throw new RangeError('Each FEM tetrahedron must contain exactly 4 node indices.');
      }
      for (const idx of tet) {
        if (!Number.isInteger(idx) || idx < 0 || idx >= mesh.nodes.length) {
          throw new RangeError(`Tetrahedron node index out of bounds: ${String(idx)}.`);
        }
      }

      const pos: Array<{ idx: number; d: number }> = [];
      const neg: Array<{ idx: number; d: number }> = [];
      for (const idx of tet) {
        const d = this.signedDist(mesh.nodes[idx], p0, nEff);
        if (d >= 0) {
          pos.push({ idx, d });
        } else {
          neg.push({ idx, d });
        }
      }

      if (pos.length === 0 || neg.length === 0) {
        continue;
      }

      cutElementCount += 1;

      const interpEdge = (
        a: { idx: number; d: number },
        b: { idx: number; d: number }
      ): { point: Vec3_279; scalar: number } => {
        const denom = a.d - b.d;
        const t = Math.abs(denom) <= 1e-15 ? 0 : a.d / denom;
        const pa = mesh.nodes[a.idx];
        const pb = mesh.nodes[b.idx];
        const sa = nodalScalars[a.idx];
        const sb = nodalScalars[b.idx];
        return {
          point: [
            pa[0] + t * (pb[0] - pa[0]),
            pa[1] + t * (pb[1] - pa[1]),
            pa[2] + t * (pb[2] - pa[2]),
          ],
          scalar: sa + t * (sb - sa),
        };
      };

      if (pos.length === 1 || neg.length === 1) {
        // 1+3 or 3+1 case -> single cut triangle
        const solo = pos.length === 1 ? pos[0] : neg[0];
        const trio = pos.length === 1 ? neg : pos;
        const e0 = interpEdge(solo, trio[0]);
        const e1 = interpEdge(solo, trio[1]);
        const e2 = interpEdge(solo, trio[2]);
        clippedTriangles.push([e0.point, e1.point, e2.point]);
        scalarValues.push([e0.scalar, e1.scalar, e2.scalar]);
      } else {
        // 2+2 case -> convex quad split into 2 triangles ordered cyclically on the plane
        const quad: Array<{ point: Vec3_279; scalar: number }> = [
          interpEdge(pos[0], neg[0]),
          interpEdge(pos[0], neg[1]),
          interpEdge(pos[1], neg[1]),
          interpEdge(pos[1], neg[0]),
        ];
        // Sort cyclically around centroid in plane basis to guarantee non-bow-tie triangulation
        const cx = (quad[0].point[0] + quad[1].point[0] + quad[2].point[0] + quad[3].point[0]) / 4;
        const cy = (quad[0].point[1] + quad[1].point[1] + quad[2].point[1] + quad[3].point[1]) / 4;
        const cz = (quad[0].point[2] + quad[1].point[2] + quad[2].point[2] + quad[3].point[2]) / 4;
        const { uAxis, vAxis } = this.buildBasis(nEff);
        quad.sort((qa, qb) => {
          const aa = Math.atan2(
            (qa.point[0] - cx) * vAxis[0] + (qa.point[1] - cy) * vAxis[1] + (qa.point[2] - cz) * vAxis[2],
            (qa.point[0] - cx) * uAxis[0] + (qa.point[1] - cy) * uAxis[1] + (qa.point[2] - cz) * uAxis[2]
          );
          const ab = Math.atan2(
            (qb.point[0] - cx) * vAxis[0] + (qb.point[1] - cy) * vAxis[1] + (qb.point[2] - cz) * vAxis[2],
            (qb.point[0] - cx) * uAxis[0] + (qb.point[1] - cy) * uAxis[1] + (qb.point[2] - cz) * uAxis[2]
          );
          return aa - ab;
        });

        clippedTriangles.push([quad[0].point, quad[1].point, quad[2].point]);
        scalarValues.push([quad[0].scalar, quad[1].scalar, quad[2].scalar]);
        clippedTriangles.push([quad[0].point, quad[2].point, quad[3].point]);
        scalarValues.push([quad[0].scalar, quad[2].scalar, quad[3].scalar]);
      }
    }

    return { clippedTriangles, scalarValues, cutElementCount };
  }

  // #8 GPU Clipping Integrity — exports real THREE.Plane[] + GPU shader uniform vec4
  public getGpuClippingPlanes(): GpuClippingExport279 & { planes: THREE.Plane[] } {
    const planes: THREE.Plane[] = [];
    const threePlanes: Array<{ normal: Vec3_279; constant: number }> = [];
    const uniformsVec4: Array<[number, number, number, number]> = [];

    for (const section of this.state.activeSections) {
      if (!section.active) continue;
      const len = Math.hypot(section.normal[0], section.normal[1], section.normal[2]);
      if (!Number.isFinite(len) || len <= 1e-12) continue;

      const { p0, nEff } = this.resolveOrientedPlane(section);
      const constant = -this.dot(nEff, p0);
      const tPlane = new THREE.Plane(new THREE.Vector3(nEff[0], nEff[1], nEff[2]), constant);
      planes.push(tPlane);
      threePlanes.push({ normal: nEff, constant });
      uniformsVec4.push([nEff[0], nEff[1], nEff[2], constant]);
    }

    let boxPlanesCount = 0;
    if (this.state.box) {
      const { min, max } = this.state.box;
      const boxDefs: Array<{ normal: Vec3_279; point: Vec3_279 }> = [
        { normal: [1, 0, 0], point: [min[0], 0, 0] },
        { normal: [-1, 0, 0], point: [max[0], 0, 0] },
        { normal: [0, 1, 0], point: [0, min[1], 0] },
        { normal: [0, -1, 0], point: [0, max[1], 0] },
        { normal: [0, 0, 1], point: [0, 0, min[2]] },
        { normal: [0, 0, -1], point: [0, 0, max[2]] },
      ];
      for (const def of boxDefs) {
        const constant = -this.dot(def.normal, def.point);
        planes.push(
          new THREE.Plane(new THREE.Vector3(def.normal[0], def.normal[1], def.normal[2]), constant)
        );
        threePlanes.push({ normal: def.normal, constant });
        uniformsVec4.push([def.normal[0], def.normal[1], def.normal[2], constant]);
        boxPlanesCount += 1;
      }
    }

    return {
      planes,
      threePlanes,
      uniformsVec4,
      boxPlanesCount,
    };
  }

  // #9 Section Scope Filtering — unique component exclusion list
  public setExcludedComponents(componentIds: string[]): void {
    this.state.excludedComponents = Array.from(new Set(componentIds));
    this.notify();
  }

  public getExcludedComponents(): string[] {
    return [...(this.state.excludedComponents ?? [])];
  }

  // #10 Coordinate System Alignment — orthonormal right-handed basis with collinearity fallback
  public alignToFace(
    planeId: string,
    faceOrigin: Vec3_279,
    faceNormal: Vec3_279,
    upHint?: Vec3_279
  ): AlignedFrame279 {
    const index = this.state.activeSections.findIndex((p) => p.id === planeId);
    if (index === -1) {
      throw new RangeError(`Section plane not found: '${planeId}'.`);
    }
    this.assertFiniteVec3(faceOrigin, 'faceOrigin');
    const n = this.normalizeVec3(faceNormal, 'faceNormal');
    const { uAxis, vAxis } = this.buildBasis(n, upHint);

    this.state.activeSections[index] = {
      ...this.state.activeSections[index],
      origin: [...faceOrigin] as Vec3_279,
      normal: [...n] as Vec3_279,
      offset: 0,
    };
    this.notify();

    return {
      planeId,
      origin: [...faceOrigin] as Vec3_279,
      normal: [...n] as Vec3_279,
      uAxis,
      vAxis,
    };
  }

  // #11 CFD Field Interpolation on Plane — STRICT linear FEM barycentric interpolation (NO IDW)
  public interpolateCfdField(
    mesh: FemTetraMesh279,
    scalarField: number[],
    plane?: SectionPlane279,
    queryPoints?: Vec3_279[]
  ): CfdInterpolationResult279 {
    const clip = this.clipFemMesh(mesh, scalarField, plane);
    if (clip.clippedTriangles.length === 0) {
      return {
        samples: [],
        min: Number.NaN,
        max: Number.NaN,
        cutTriangleCount: 0,
      };
    }

    const samples: Array<{ point: Vec3_279; value: number }> = [];

    if (!queryPoints || queryPoints.length === 0) {
      const seenPts: Vec3_279[] = [];
      for (let i = 0; i < clip.clippedTriangles.length; i++) {
        const tri = clip.clippedTriangles[i];
        const vals = clip.scalarValues[i];
        for (let k = 0; k < 3; k++) {
          if (!seenPts.some((p) => this.vecDist(p, tri[k]) <= EPS)) {
            seenPts.push(tri[k]);
            samples.push({ point: [...tri[k]] as Vec3_279, value: vals[k] });
          }
        }
      }
    } else {
      const { p0, nEff } = this.resolveOrientedPlane(plane);
      const { uAxis, vAxis } = this.buildBasis(nEff);
      const project = (pt: Vec3_279): [number, number] => {
        const rel: Vec3_279 = [pt[0] - p0[0], pt[1] - p0[1], pt[2] - p0[2]];
        return [this.dot(rel, uAxis), this.dot(rel, vAxis)];
      };

      for (const qp of queryPoints) {
        this.assertFiniteVec3(qp, 'queryPoint');
        if (Math.abs(this.signedDist(qp, p0, nEff)) > 1e-4) {
          continue; // Strict fail-closed: off-plane query point excluded
        }
        const q2 = project(qp);
        for (let i = 0; i < clip.clippedTriangles.length; i++) {
          const tri = clip.clippedTriangles[i];
          const vals = clip.scalarValues[i];
          const a2 = project(tri[0]);
          const b2 = project(tri[1]);
          const c2 = project(tri[2]);
          const bary = this.barycentric2D(q2, a2, b2, c2);
          if (bary && bary[0] >= -1e-6 && bary[1] >= -1e-6 && bary[2] >= -1e-6) {
            const val = bary[0] * vals[0] + bary[1] * vals[1] + bary[2] * vals[2];
            samples.push({ point: [...qp] as Vec3_279, value: val });
            break;
          }
        }
      }
    }

    if (samples.length === 0) {
      return {
        samples: [],
        min: Number.NaN,
        max: Number.NaN,
        cutTriangleCount: clip.clippedTriangles.length,
      };
    }

    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const s of samples) {
      if (s.value < min) min = s.value;
      if (s.value > max) max = s.value;
    }

    return {
      samples,
      min,
      max,
      cutTriangleCount: clip.clippedTriangles.length,
    };
  }

  private notify() {
    this.listeners.forEach((l) => l(this.getState()));
  }

  public addListener(l: (state: SectionState279) => void) {
    this.listeners.push(l);
  }

  public getState(): SectionState279 {
    return {
      ...this.state,
      excludedComponents: this.state.excludedComponents
        ? [...this.state.excludedComponents]
        : [],
    };
  }

  private resolveOrientedPlane(plane?: SectionPlane279): { p0: Vec3_279; nEff: Vec3_279 } {
    const active =
      plane ??
      this.state.activeSections.find((p) => p.active) ?? {
        id: 'DEFAULT',
        name: 'Default-Z',
        origin: [0, 0, 0] as Vec3_279,
        normal: [0, 0, 1] as Vec3_279,
        offset: 0,
        flip: false,
        active: true,
        locked: false,
      };

    this.assertFiniteVec3(active.origin, 'plane.origin');
    const nUnit = this.normalizeVec3(active.normal, 'plane.normal');
    if (!Number.isFinite(active.offset)) {
      throw new RangeError('plane.offset must be finite.');
    }

    const p0: Vec3_279 = [
      active.origin[0] + nUnit[0] * active.offset,
      active.origin[1] + nUnit[1] * active.offset,
      active.origin[2] + nUnit[2] * active.offset,
    ];
    const nEff: Vec3_279 = active.flip
      ? [
          nUnit[0] === 0 ? 0 : -nUnit[0],
          nUnit[1] === 0 ? 0 : -nUnit[1],
          nUnit[2] === 0 ? 0 : -nUnit[2],
        ]
      : nUnit;
    return { p0, nEff };
  }

  private buildBasis(
    n: Vec3_279,
    upHint?: Vec3_279
  ): { uAxis: Vec3_279; vAxis: Vec3_279 } {
    let ref: Vec3_279 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    if (upHint) {
      const hintLen = Math.hypot(upHint[0], upHint[1], upHint[2]);
      if (Number.isFinite(hintLen) && hintLen > 1e-12) {
        const hintNorm: Vec3_279 = [upHint[0] / hintLen, upHint[1] / hintLen, upHint[2] / hintLen];
        if (Math.abs(this.dot(n, hintNorm)) < 0.9) {
          ref = hintNorm;
        }
      }
    }
    const uAxis = this.normalizeVec3(this.cross(ref, n), 'uAxis');
    const vAxis = this.normalizeVec3(this.cross(n, uAxis), 'vAxis');
    return { uAxis, vAxis };
  }

  private clipPolygonToHalfspace(
    polygon: Vec3_279[],
    p0: Vec3_279,
    nEff: Vec3_279
  ): Vec3_279[] {
    const out: Vec3_279[] = [];
    for (let i = 0; i < polygon.length; i++) {
      const curr = polygon[i];
      const next = polygon[(i + 1) % polygon.length];
      const dc = this.signedDist(curr, p0, nEff);
      const dn = this.signedDist(next, p0, nEff);
      const currIn = dc >= -EPS;
      const nextIn = dn >= -EPS;

      if (currIn && nextIn) {
        out.push(next);
      } else if (currIn && !nextIn) {
        const t = dc / (dc - dn);
        out.push([
          curr[0] + t * (next[0] - curr[0]),
          curr[1] + t * (next[1] - curr[1]),
          curr[2] + t * (next[2] - curr[2]),
        ]);
      } else if (!currIn && nextIn) {
        const t = dc / (dc - dn);
        out.push([
          curr[0] + t * (next[0] - curr[0]),
          curr[1] + t * (next[1] - curr[1]),
          curr[2] + t * (next[2] - curr[2]),
        ]);
        out.push(next);
      }
    }
    return out;
  }

  private stitchLoops(
    segments: SectionSegment279[],
    tol: number
  ): { loops: Vec3_279[][]; allClosed: boolean } {
    const remaining = segments.map((s) => [s[0], s[1]] as SectionSegment279);
    const loops: Vec3_279[][] = [];
    let allClosed = true;

    while (remaining.length > 0) {
      const first = remaining.shift()!;
      const loop: Vec3_279[] = [first[0], first[1]];
      let closed = false;

      let progressed = true;
      while (progressed) {
        progressed = false;
        const tail = loop[loop.length - 1];
        if (loop.length >= 3 && this.vecDist(tail, loop[0]) <= tol) {
          loop.pop();
          closed = true;
          break;
        }
        for (let i = 0; i < remaining.length; i++) {
          const seg = remaining[i];
          if (this.vecDist(tail, seg[0]) <= tol) {
            remaining.splice(i, 1);
            if (this.vecDist(seg[1], loop[0]) <= tol && loop.length >= 2) {
              closed = true;
            } else {
              loop.push(seg[1]);
              progressed = true;
            }
            break;
          }
          if (this.vecDist(tail, seg[1]) <= tol) {
            remaining.splice(i, 1);
            if (this.vecDist(seg[0], loop[0]) <= tol && loop.length >= 2) {
              closed = true;
            } else {
              loop.push(seg[0]);
              progressed = true;
            }
            break;
          }
        }
        if (closed) break;
      }

      if (!closed) {
        allClosed = false;
      }
      loops.push(loop);
    }

    return { loops, allClosed };
  }

  private polygonSignedArea2D(pts: Array<[number, number]>): number {
    let sum = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      sum += a[0] * b[1] - b[0] * a[1];
    }
    return 0.5 * sum;
  }

  private earClip2D(pts: Array<[number, number]>): Array<[number, number, number]> | null {
    const indices = pts.map((_, i) => i);
    const tris: Array<[number, number, number]> = [];
    let guard = pts.length * pts.length + 10;

    while (indices.length > 3 && guard-- > 0) {
      let clipped = false;
      for (let i = 0; i < indices.length; i++) {
        const iPrev = indices[(i - 1 + indices.length) % indices.length];
        const iCurr = indices[i];
        const iNext = indices[(i + 1) % indices.length];
        const a = pts[iPrev];
        const b = pts[iCurr];
        const c = pts[iNext];

        // Convex ear check (CCW polygon)
        if (this.cross2D(a, b, c) <= 1e-12) continue;

        let containsOther = false;
        for (let j = 0; j < indices.length; j++) {
          const idx = indices[j];
          if (idx === iPrev || idx === iCurr || idx === iNext) continue;
          if (this.pointInTriangle2D(pts[idx], a, b, c)) {
            containsOther = true;
            break;
          }
        }
        if (containsOther) continue;

        tris.push([iPrev, iCurr, iNext]);
        indices.splice(i, 1);
        clipped = true;
        break;
      }
      if (!clipped) return null;
    }

    if (indices.length === 3) {
      tris.push([indices[0], indices[1], indices[2]]);
    }
    return tris;
  }

  private cross2D(a: [number, number], b: [number, number], c: [number, number]): number {
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  }

  private pointInTriangle2D(
    p: [number, number],
    a: [number, number],
    b: [number, number],
    c: [number, number]
  ): boolean {
    const c1 = this.cross2D(a, b, p);
    const c2 = this.cross2D(b, c, p);
    const c3 = this.cross2D(c, a, p);
    return c1 >= -1e-10 && c2 >= -1e-10 && c3 >= -1e-10;
  }

  private barycentric2D(
    p: [number, number],
    a: [number, number],
    b: [number, number],
    c: [number, number]
  ): [number, number, number] | null {
    const denom = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(denom) <= 1e-12) return null;
    const w0 = ((b[1] - c[1]) * (p[0] - c[0]) + (c[0] - b[0]) * (p[1] - c[1])) / denom;
    const w1 = ((c[1] - a[1]) * (p[0] - c[0]) + (a[0] - c[0]) * (p[1] - c[1])) / denom;
    const w2 = 1 - w0 - w1;
    return [w0, w1, w2];
  }

  private signedDist(p: Vec3_279, p0: Vec3_279, n: Vec3_279): number {
    return (p[0] - p0[0]) * n[0] + (p[1] - p0[1]) * n[1] + (p[2] - p0[2]) * n[2];
  }

  private dot(a: Vec3_279, b: Vec3_279): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  }

  private cross(a: Vec3_279, b: Vec3_279): Vec3_279 {
    return [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
  }

  private vecDist(a: Vec3_279, b: Vec3_279): number {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  }

  private pushUniquePoint(list: Vec3_279[], pt: Vec3_279, tol: number): void {
    if (!list.some((existing) => this.vecDist(existing, pt) <= tol)) {
      list.push(pt);
    }
  }

  private normalizeVec3(v: Vec3_279, label: string): Vec3_279 {
    this.assertFiniteVec3(v, label);
    const len = Math.hypot(v[0], v[1], v[2]);
    if (len <= 1e-12) {
      throw new RangeError(`${label} must have non-zero length.`);
    }
    return [v[0] / len, v[1] / len, v[2] / len];
  }

  private assertFiniteVec3(v: Vec3_279, label: string): void {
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
