/**
 * PATCH-282: Engineering Drawing System
 * Manages standard, section (reusing EngineeringSectionSystem279), and detail views,
 * orthographic/isometric 2D Hidden Line Removal (HLR), vector SVG export,
 * and drawing revision stale tracking.
 */

import {
  DrawingState282,
  DrawingView282,
  Vec2_282,
  Vec3_282,
  Triangle3D_282,
  HlrSegment2D_282,
  HlrProjectionResult282,
  SvgExportOptions282,
  RevisionCheckResult282,
} from './DrawingTypes282';
import { EngineeringSectionSystem } from './EngineeringSectionSystem279';
import { SectionPlane279 } from './SectionTypes279';

const EPS = 1e-7;

function dot3(a: Vec3_282, b: Vec3_282): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: Vec3_282, b: Vec3_282): Vec3_282 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize3(v: Vec3_282, label: string): Vec3_282 {
  if (
    !Array.isArray(v) ||
    v.length !== 3 ||
    !Number.isFinite(v[0]) ||
    !Number.isFinite(v[1]) ||
    !Number.isFinite(v[2])
  ) {
    throw new RangeError(`${label} must be a finite 3-tuple.`);
  }
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len <= 1e-12) {
    throw new RangeError(`${label} must have non-zero length.`);
  }
  return [v[0] / len, v[1] / len, v[2] / len];
}

function buildViewBasis(viewDir: Vec3_282, upHint?: Vec3_282): {
  dir: Vec3_282;
  uAxis: Vec3_282;
  vAxis: Vec3_282;
} {
  // dir points FROM model TOWARD camera (positive depth = closer to viewer)
  const dir = normalize3(viewDir, 'viewDir');
  let ref: Vec3_282 = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  if (upHint) {
    const hLen = Math.hypot(upHint[0], upHint[1], upHint[2]);
    if (Number.isFinite(hLen) && hLen > 1e-12) {
      const hNorm: Vec3_282 = [upHint[0] / hLen, upHint[1] / hLen, upHint[2] / hLen];
      if (Math.abs(dot3(dir, hNorm)) < 0.9) {
        ref = hNorm;
      }
    }
  }
  const uAxis = normalize3(cross3(ref, dir), 'uAxis');
  const vAxis = normalize3(cross3(dir, uAxis), 'vAxis');
  return { dir, uAxis, vAxis };
}

function quantizeKey(v: Vec3_282): string {
  const q = (n: number) => Math.round(n * 1e5) / 1e5;
  return `${q(v[0])},${q(v[1])},${q(v[2])}`;
}

function edgeKey(a: Vec3_282, b: Vec3_282): string {
  const ka = quantizeKey(a);
  const kb = quantizeKey(b);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

function barycentric2D(
  p: Vec2_282,
  a: Vec2_282,
  b: Vec2_282,
  c: Vec2_282
): [number, number, number] | null {
  const denom = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (Math.abs(denom) <= 1e-12) return null;
  const w0 = ((b[1] - c[1]) * (p[0] - c[0]) + (c[0] - b[0]) * (p[1] - c[1])) / denom;
  const w1 = ((c[1] - a[1]) * (p[0] - c[0]) + (a[0] - c[0]) * (p[1] - c[1])) / denom;
  const w2 = 1 - w0 - w1;
  return [w0, w1, w2];
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export class EngineeringDrawingSystem {
  private state: DrawingState282;
  private listeners: ((state: DrawingState282) => void)[] = [];
  private viewCounter = 0;

  constructor(modelId: string, revision: string) {
    this.state = {
      modelId,
      revision,
      views: [],
      sheetSize: 'A3',
      isActive: false,
      isStale: false,
      activeDocument: {
        revision: revision,
        sheets: [{ views: [] }],
      },
    };
  }

  public addStandardViews(): void {
    const stdViews: DrawingView282[] = [
      { viewId: 'v1', name: 'Front View', scale: 1.0, type: 'ORTHO', revision: this.state.revision, isStale: false },
      { viewId: 'v2', name: 'Top View', scale: 1.0, type: 'ORTHO', revision: this.state.revision, isStale: false },
      { viewId: 'v3', name: 'Right View', scale: 1.0, type: 'ORTHO', revision: this.state.revision, isStale: false },
      { viewId: 'v4', name: 'Isometric', scale: 0.8, type: 'ISO', revision: this.state.revision, isStale: false },
    ];
    this.state.views = [...this.state.views, ...stdViews];
    this.syncActiveSheet();
    this.notify();
  }

  // #4 Section & Detail View Generation (reuses EngineeringSectionSystem279)
  public addSectionView(
    name: string,
    scale: number,
    sectionPlane: SectionPlane279,
    sourceTriangles: Triangle3D_282[]
  ): DrawingView282 {
    if (!Number.isFinite(scale) || scale <= 0) {
      throw new RangeError(`Section view scale must be > 0 (got ${scale}).`);
    }
    const secSys = new EngineeringSectionSystem(this.state.revision);
    const segments3D = secSys.intersectBRep(sourceTriangles, sectionPlane);
    const { uAxis, vAxis } = buildViewBasis(sectionPlane.normal);

    const segments2D: HlrSegment2D_282[] = segments3D.map(([a, b]) => {
      const ra: Vec3_282 = [
        a[0] - sectionPlane.origin[0],
        a[1] - sectionPlane.origin[1],
        a[2] - sectionPlane.origin[2],
      ];
      const rb: Vec3_282 = [
        b[0] - sectionPlane.origin[0],
        b[1] - sectionPlane.origin[1],
        b[2] - sectionPlane.origin[2],
      ];
      return [
        [dot3(ra, uAxis) * scale, dot3(ra, vAxis) * scale],
        [dot3(rb, uAxis) * scale, dot3(rb, vAxis) * scale],
      ];
    });

    this.viewCounter += 1;
    const view: DrawingView282 = {
      viewId: `sec-v${this.viewCounter}`,
      name,
      scale,
      type: 'SECTION',
      segments2D,
      revision: this.state.revision,
      isStale: false,
    };

    this.state.views = [...this.state.views, view];
    this.syncActiveSheet();
    this.notify();
    return view;
  }

  public addDetailView(
    name: string,
    parentViewId: string,
    center2D: Vec2_282,
    radius2D: number,
    detailScale: number
  ): DrawingView282 {
    const parent = this.state.views.find((v) => v.viewId === parentViewId);
    if (!parent) {
      throw new RangeError(`Parent view not found: '${parentViewId}'.`);
    }
    if (!Number.isFinite(radius2D) || radius2D <= 0) {
      throw new RangeError(`Detail radius must be > 0 (got ${radius2D}).`);
    }
    if (!Number.isFinite(detailScale) || detailScale <= 0) {
      throw new RangeError(`Detail scale must be > 0 (got ${detailScale}).`);
    }

    const parentSegs = parent.segments2D ?? [];
    const clipped: HlrSegment2D_282[] = [];
    const r2 = radius2D * radius2D;
    for (const [p0, p1] of parentSegs) {
      const d0 = (p0[0] - center2D[0]) ** 2 + (p0[1] - center2D[1]) ** 2;
      const d1 = (p1[0] - center2D[0]) ** 2 + (p1[1] - center2D[1]) ** 2;
      if (d0 <= r2 || d1 <= r2) {
        clipped.push([
          [(p0[0] - center2D[0]) * detailScale, (p0[1] - center2D[1]) * detailScale],
          [(p1[0] - center2D[0]) * detailScale, (p1[1] - center2D[1]) * detailScale],
        ]);
      }
    }

    this.viewCounter += 1;
    const view: DrawingView282 = {
      viewId: `det-v${this.viewCounter}`,
      name,
      scale: detailScale,
      type: 'DETAIL',
      parentViewId,
      detailRegion: { center: [center2D[0], center2D[1]], radius: radius2D },
      segments2D: clipped,
      revision: this.state.revision,
      isStale: false,
    };

    this.state.views = [...this.state.views, view];
    this.syncActiveSheet();
    this.notify();
    return view;
  }

  // #5 2D HLR Projection & Vector Export (real occlusion + SVG export)
  public projectHiddenLines(
    triangles: Triangle3D_282[],
    viewDir: Vec3_282 = [0, 0, 1],
    upHint?: Vec3_282
  ): HlrProjectionResult282 {
    const { dir, uAxis, vAxis } = buildViewBasis(viewDir, upHint);

    interface ProjectedTri {
      a2: Vec2_282;
      b2: Vec2_282;
      c2: Vec2_282;
      za: number;
      zb: number;
      zc: number;
      frontFacing: boolean;
    }

    const projTris: ProjectedTri[] = [];
    const edgeRegistry = new Map<string, { a3: Vec3_282; b3: Vec3_282; frontCount: number; backCount: number }>();

    let frontFacingCount = 0;
    let backFacingCount = 0;
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    const projPt = (p: Vec3_282): { p2: Vec2_282; z: number } => {
      const x = dot3(p, uAxis);
      const y = dot3(p, vAxis);
      const z = dot3(p, dir);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      return { p2: [x, y], z };
    };

    for (const tri of triangles) {
      const ab: Vec3_282 = [tri[1][0] - tri[0][0], tri[1][1] - tri[0][1], tri[1][2] - tri[0][2]];
      const ac: Vec3_282 = [tri[2][0] - tri[0][0], tri[2][1] - tri[0][1], tri[2][2] - tri[0][2]];
      const normal = cross3(ab, ac);
      const nLen = Math.hypot(normal[0], normal[1], normal[2]);
      if (nLen <= 1e-12) continue;

      const frontFacing = dot3(normal, dir) > 0;
      if (frontFacing) frontFacingCount += 1;
      else backFacingCount += 1;

      const pa = projPt(tri[0]);
      const pb = projPt(tri[1]);
      const pc = projPt(tri[2]);
      projTris.push({
        a2: pa.p2,
        b2: pb.p2,
        c2: pc.p2,
        za: pa.z,
        zb: pb.z,
        zc: pc.z,
        frontFacing,
      });

      const pairs: Array<[Vec3_282, Vec3_282]> = [
        [tri[0], tri[1]],
        [tri[1], tri[2]],
        [tri[2], tri[0]],
      ];
      for (const [eA, eB] of pairs) {
        const key = edgeKey(eA, eB);
        const existing = edgeRegistry.get(key);
        if (existing) {
          if (frontFacing) existing.frontCount += 1;
          else existing.backCount += 1;
        } else {
          edgeRegistry.set(key, {
            a3: eA,
            b3: eB,
            frontCount: frontFacing ? 1 : 0,
            backCount: frontFacing ? 0 : 1,
          });
        }
      }
    }

    const frontTris = projTris.filter((t) => t.frontFacing);
    const isPointOccluded = (p2: Vec2_282, zPoint: number): boolean => {
      for (const t of frontTris) {
        const bary = barycentric2D(p2, t.a2, t.b2, t.c2);
        if (!bary) continue;
        // Inclusive containment catches points behind shared interior edges between front triangles;
        // depth threshold zTri > zPoint + 1e-4 prevents self-occlusion on coplanar front edges.
        if (bary[0] >= -1e-5 && bary[1] >= -1e-5 && bary[2] >= -1e-5) {
          const zTri = bary[0] * t.za + bary[1] * t.zb + bary[2] * t.zc;
          if (zTri > zPoint + 1e-4) {
            return true;
          }
        }
      }
      return false;
    };

    const visibleSegments: HlrSegment2D_282[] = [];
    const hiddenSegments: HlrSegment2D_282[] = [];

    for (const edge of edgeRegistry.values()) {
      const a = projPt(edge.a3);
      const b = projPt(edge.b3);
      if (Math.hypot(b.p2[0] - a.p2[0], b.p2[1] - a.p2[1]) <= EPS) continue;

      const seg: HlrSegment2D_282 = [a.p2, b.p2];

      // Sample 3 interior points along the projected edge against closer front-facing triangles
      const samples = [0.25, 0.5, 0.75];
      let occludedSamples = 0;
      for (const t of samples) {
        const sp: Vec2_282 = [
          a.p2[0] + t * (b.p2[0] - a.p2[0]),
          a.p2[1] + t * (b.p2[1] - a.p2[1]),
        ];
        const sz = a.z + t * (b.z - a.z);
        if (isPointOccluded(sp, sz)) {
          occludedSamples += 1;
        }
      }

      if (occludedSamples >= 2) {
        hiddenSegments.push(seg);
      } else if (edge.frontCount === 0 && edge.backCount > 0 && occludedSamples > 0) {
        hiddenSegments.push(seg);
      } else {
        visibleSegments.push(seg);
      }
    }

    if (!Number.isFinite(minX)) {
      minX = 0;
      maxX = 0;
      minY = 0;
      maxY = 0;
    }

    return {
      viewDir: dir,
      uAxis,
      vAxis,
      visibleSegments,
      hiddenSegments,
      triangleCount: projTris.length,
      frontFacingCount,
      backFacingCount,
      bounds: { minX, maxX, minY, maxY },
    };
  }

  public exportSVG(hlr: HlrProjectionResult282, options?: SvgExportOptions282): string {
    const padding = options?.padding ?? 10;
    const strokeWidth = options?.strokeWidth ?? 0.5;
    const visibleColor = options?.visibleColor ?? '#111827';
    const hiddenColor = options?.hiddenColor ?? '#6b7280';
    const dashArray = options?.dashArray ?? '3,2';
    const title = options?.title ?? `Drawing ${this.state.modelId} ${this.state.revision}`;

    const width = Math.max(1, hlr.bounds.maxX - hlr.bounds.minX + 2 * padding);
    const height = Math.max(1, hlr.bounds.maxY - hlr.bounds.minY + 2 * padding);
    const vbX = hlr.bounds.minX - padding;
    const vbY = hlr.bounds.minY - padding;

    const lines: string[] = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vbX} ${vbY} ${width} ${height}" width="${width}" height="${height}">`,
      `  <title>${escapeXml(title)}</title>`,
      `  <g id="hidden-lines" fill="none" stroke="${escapeXml(hiddenColor)}" stroke-width="${strokeWidth}" stroke-dasharray="${escapeXml(dashArray)}">`,
    ];

    for (const [a, b] of hlr.hiddenSegments) {
      lines.push(`    <line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" />`);
    }
    lines.push(`  </g>`);
    lines.push(
      `  <g id="visible-lines" fill="none" stroke="${escapeXml(visibleColor)}" stroke-width="${strokeWidth}">`
    );
    for (const [a, b] of hlr.visibleSegments) {
      lines.push(`    <line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" />`);
    }
    lines.push(`  </g>`);
    lines.push(`</svg>`);
    return lines.join('\n');
  }

  // #6 Drawing Revision Stale Tracking
  public validateRevision(newRevision: string): RevisionCheckResult282 {
    if (!newRevision || typeof newRevision !== 'string') {
      throw new RangeError('newRevision must be a non-empty string.');
    }
    const previousRevision = this.state.revision;
    if (previousRevision === newRevision) {
      return {
        previousRevision,
        currentRevision: newRevision,
        isStale: Boolean(this.state.isStale),
        affectedViewIds: this.state.views.filter((v) => v.isStale).map((v) => v.viewId),
      };
    }

    this.state.revision = newRevision;
    this.state.isStale = true;
    this.state.staleReason = `MODEL_REVISION_CHANGED:${previousRevision}->${newRevision}`;
    const affectedViewIds: string[] = [];
    for (const view of this.state.views) {
      if (view.revision !== newRevision) {
        view.isStale = true;
        affectedViewIds.push(view.viewId);
      }
    }
    if (this.state.activeDocument) {
      this.state.activeDocument.revision = newRevision;
    }
    this.syncActiveSheet();
    this.notify();

    return {
      previousRevision,
      currentRevision: newRevision,
      isStale: true,
      affectedViewIds,
    };
  }

  public markStale(reason = 'MANUAL_INVALIDATION'): void {
    this.state.isStale = true;
    this.state.staleReason = reason;
    for (const view of this.state.views) {
      view.isStale = true;
    }
    this.syncActiveSheet();
    this.notify();
  }

  public resolveStale(): void {
    this.state.isStale = false;
    this.state.staleReason = undefined;
    for (const view of this.state.views) {
      view.isStale = false;
      view.revision = this.state.revision;
    }
    this.syncActiveSheet();
    this.notify();
  }

  public addListener(l: (state: DrawingState282) => void): void {
    this.listeners.push(l);
  }

  public getState(): DrawingState282 {
    return this.state;
  }

  private syncActiveSheet(): void {
    if (this.state.activeDocument && this.state.activeDocument.sheets[0]) {
      this.state.activeDocument.sheets[0].views = this.state.views;
    }
  }

  private notify(): void {
    this.listeners.forEach((l) => l(this.state));
  }
}
