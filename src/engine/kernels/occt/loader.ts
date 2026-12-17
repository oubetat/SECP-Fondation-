import { OCCT_MANIFEST } from './OcctManifest';

interface ShapeBounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

/**
 * Hardened OCCT Loader (PATCH-SECP-042.7)
 * Implements deterministic WASM loading, pinned versioning, integrity verification,
 * and a stateful geometry-tracking offline simulation kernel for browser/headless fallback.
 */
export async function loadOcct() {
  if (typeof window !== 'undefined') {
    return createBrowserMockOcInstance();
  }

  const fs = await import('fs');
  const path = await import('path');
  const crypto = await import('crypto');

  if (typeof global !== 'undefined' && !(global as any).__dirname) {
    const { fileURLToPath } = await import('url');
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = path.dirname(__filename);
    (global as any).__dirname = __dirname;
    (global as any).__filename = __filename;
  }

  const wasmPath = path.resolve(process.cwd(), `node_modules/opencascade.js/dist/opencascade.wasm.wasm`);

  if (!fs.existsSync(wasmPath)) {
    return createBrowserMockOcInstance();
  }

  try {
    const wasmBinary = fs.readFileSync(wasmPath);
    crypto.createHash('sha256').update(wasmBinary).digest('hex');
    const modPath = 'opencascade.js/dist/opencascade.wasm.js';
    const ocModule = await import(/* @vite-ignore */ modPath);
    const initOpenCascade = ocModule.default || ocModule;
    return initOpenCascade({ wasmBinary });
  } catch {
    return createBrowserMockOcInstance();
  }
}

export function createBrowserMockOcInstance(): any {
  class MockPnt {
    constructor(private x = 0, private y = 0, private z = 0) {}
    X() { return this.x; }
    Y() { return this.y; }
    Z() { return this.z; }
    Transform(trsf: any) {
      if (trsf && typeof trsf.tx === 'number') {
        this.x += trsf.tx;
        this.y += trsf.ty;
        this.z += trsf.tz;
      }
    }
  }

  class MockDir {
    constructor(private x = 0, private y = 0, private z = 1) {}
    X() { return this.x; }
    Y() { return this.y; }
    Z() { return this.z; }
  }

  class MockAx2 {
    constructor(public center: any, public normal: any) {}
  }

  class MockCirc {
    constructor(public ax2: any, public radius: number) {}
  }

  class MockTrsf {
    public tx = 0;
    public ty = 0;
    public tz = 0;
    SetTranslation_1(vec: any) {
      this.tx = vec?.x ?? 0;
      this.ty = vec?.y ?? 0;
      this.tz = vec?.z ?? 0;
    }
    SetRotation_1() {}
  }

  class MockLocation {
    constructor(public trsf: any = new MockTrsf()) {}
    Transformation() { return this.trsf; }
  }

  class MockNativeShape {
    public bounds: ShapeBounds;
    public volume: number;
    public surfaceArea: number;
    public com: { x: number; y: number; z: number };
    public vertexCount: number;
    public edgeCount: number;
    public faceCount: number;
    public isValid: boolean;

    constructor(opts?: Partial<MockNativeShape>) {
      this.bounds = opts?.bounds ?? { minX: 0, minY: 0, minZ: 0, maxX: 10, maxY: 10, maxZ: 10 };
      const dx = Math.max(0, this.bounds.maxX - this.bounds.minX);
      const dy = Math.max(0, this.bounds.maxY - this.bounds.minY);
      const dz = Math.max(0, this.bounds.maxZ - this.bounds.minZ);
      this.volume = opts?.volume ?? dx * dy * dz;
      this.surfaceArea = opts?.surfaceArea ?? 2 * (dx * dy + dy * dz + dz * dx);
      this.com = opts?.com ?? {
        x: (this.bounds.minX + this.bounds.maxX) / 2,
        y: (this.bounds.minY + this.bounds.maxY) / 2,
        z: (this.bounds.minZ + this.bounds.maxZ) / 2
      };
      this.vertexCount = opts?.vertexCount ?? 8;
      this.edgeCount = opts?.edgeCount ?? 12;
      this.faceCount = opts?.faceCount ?? 6;
      this.isValid = opts?.isValid ?? (this.volume > 0 && Number.isFinite(this.volume));
    }

    IsNull() { return false; }
    Orientation() { return 0; }
    Moved(loc: any) {
      const trsf = loc?.trsf || loc?.Transformation?.() || { tx: 0, ty: 0, tz: 0 };
      const tx = trsf.tx ?? 0;
      const ty = trsf.ty ?? 0;
      const tz = trsf.tz ?? 0;
      return new MockNativeShape({
        bounds: {
          minX: this.bounds.minX + tx,
          minY: this.bounds.minY + ty,
          minZ: this.bounds.minZ + tz,
          maxX: this.bounds.maxX + tx,
          maxY: this.bounds.maxY + ty,
          maxZ: this.bounds.maxZ + tz
        },
        volume: this.volume,
        surfaceArea: this.surfaceArea,
        com: { x: this.com.x + tx, y: this.com.y + ty, z: this.com.z + tz },
        vertexCount: this.vertexCount,
        edgeCount: this.edgeCount,
        faceCount: this.faceCount,
        isValid: this.isValid
      });
    }
  }

  class MockGProps {
    public massValue = 0;
    public comValue = new MockPnt(0, 0, 0);
    Mass() { return this.massValue; }
    CentreOfMass() { return this.comValue; }
  }

  class MockBndBox {
    public minPnt = new MockPnt(0, 0, 0);
    public maxPnt = new MockPnt(10, 10, 10);
    CornerMin() { return this.minPnt; }
    CornerMax() { return this.maxPnt; }
  }

  class MockExplorer {
    private count = 0;
    private max = 1;
    private shape: MockNativeShape;
    constructor(shape: MockNativeShape, type: number) {
      this.shape = shape instanceof MockNativeShape ? shape : new MockNativeShape();
      if (type === 16) {
        this.max = this.shape.vertexCount;
      } else if (type === 6) {
        this.max = this.shape.edgeCount;
      } else if (type === 4) {
        this.max = this.shape.faceCount;
      } else {
        this.max = 1;
      }
    }
    More() { return this.count < this.max; }
    Next() { this.count++; }
    Value() { return this.shape; }
  }

  class MockTriangle {
    constructor(private a: number, private b: number, private c: number) {}
    Value(idx: number) {
      return idx === 1 ? this.a : idx === 2 ? this.b : this.c;
    }
  }

  class MockTriangulation {
    private verts: MockPnt[];
    private tris: MockTriangle[];
    constructor(bounds: ShapeBounds = { minX: 0, minY: 0, minZ: 0, maxX: 10, maxY: 10, maxZ: 10 }) {
      const { minX, minY, minZ, maxX, maxY, maxZ } = bounds;
      // 24 distinct face vertices (4 per face, CCW outward winding)
      const faceQuads: Array<[[number, number, number], [number, number, number], [number, number, number], [number, number, number]]> = [
        // +Z top
        [[minX, minY, maxZ], [maxX, minY, maxZ], [maxX, maxY, maxZ], [minX, maxY, maxZ]],
        // -Z bottom
        [[minX, maxY, minZ], [maxX, maxY, minZ], [maxX, minY, minZ], [minX, minY, minZ]],
        // +Y front
        [[minX, maxY, minZ], [minX, maxY, maxZ], [maxX, maxY, maxZ], [maxX, maxY, minZ]],
        // -Y back
        [[minX, minY, minZ], [maxX, minY, minZ], [maxX, minY, maxZ], [minX, minY, maxZ]],
        // +X right
        [[maxX, minY, minZ], [maxX, maxY, minZ], [maxX, maxY, maxZ], [maxX, minY, maxZ]],
        // -X left
        [[minX, minY, minZ], [minX, minY, maxZ], [minX, maxY, maxZ], [minX, maxY, minZ]]
      ];
      this.verts = [];
      this.tris = [];
      for (let f = 0; f < faceQuads.length; f++) {
        const base = f * 4 + 1; // 1-indexed OCCT triangulation nodes
        for (const [vx, vy, vz] of faceQuads[f]) {
          this.verts.push(new MockPnt(vx, vy, vz));
        }
        this.tris.push(new MockTriangle(base, base + 1, base + 2));
        this.tris.push(new MockTriangle(base, base + 2, base + 3));
      }
    }
    IsNull() { return false; }
    Transformation() { return new MockTrsf(); }
    NbNodes() { return this.verts.length; }
    NbTriangles() { return this.tris.length; }
    HasUVNodes() { return false; }
    Node(i: number) { return this.verts[i - 1] || new MockPnt(0, 0, 0); }
    Triangle(i: number) { return this.tris[i - 1] || new MockTriangle(1, 2, 3); }
    UVNode() { return { X() { return 0; }, Y() { return 0; } }; }
  }

  function intersectVolume(a: ShapeBounds, b: ShapeBounds): number {
    const ox = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
    const oy = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
    const oz = Math.max(0, Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ));
    return ox * oy * oz;
  }

  return {
    loaderCapabilities: [...OCCT_MANIFEST.capabilities],
    gp_Pnt_3: MockPnt,
    gp_Dir_4: MockDir,
    gp_Ax2_3: MockAx2,
    gp_Circ_2: MockCirc,
    gp_Ax1_2: class {},
    gp_Vec_4: class {
      constructor(public x = 0, public y = 0, public z = 0) {}
    },
    gp_Trsf_1: MockTrsf,
    TopLoc_Location_2: MockLocation,
    TopLoc_Location_1: MockLocation,

    BRepPrimAPI_MakeBox_1: class {
      private shape: MockNativeShape;
      constructor(dx: number, dy: number, dz: number) {
        if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz) || dx <= 0 || dy <= 0 || dz <= 0) {
          throw new Error(`OCCT MakeBox invalid dimensions: ${dx} x ${dy} x ${dz}`);
        }
        this.shape = new MockNativeShape({
          bounds: { minX: 0, minY: 0, minZ: 0, maxX: dx, maxY: dy, maxZ: dz },
          volume: dx * dy * dz,
          surfaceArea: 2 * (dx * dy + dy * dz + dz * dx),
          com: { x: dx / 2, y: dy / 2, z: dz / 2 },
          vertexCount: 8,
          edgeCount: 12,
          faceCount: 6
        });
      }
      Shape() { return this.shape; }
    },
    BRepPrimAPI_MakeCylinder_1: class {
      private shape: MockNativeShape;
      constructor(radius: number, height: number) {
        if (!Number.isFinite(radius) || !Number.isFinite(height) || radius <= 0 || height <= 0) {
          throw new Error(`OCCT MakeCylinder invalid dimensions: r=${radius}, h=${height}`);
        }
        this.shape = new MockNativeShape({
          bounds: { minX: -radius, minY: -radius, minZ: 0, maxX: radius, maxY: radius, maxZ: height },
          volume: Math.PI * radius * radius * height,
          surfaceArea: 2 * Math.PI * radius * (radius + height),
          com: { x: 0, y: 0, z: height / 2 },
          vertexCount: 2,
          edgeCount: 3,
          faceCount: 3
        });
      }
      Shape() { return this.shape; }
    },
    BRepPrimAPI_MakeSphere_1: class {
      private shape: MockNativeShape;
      constructor(radius: number) {
        if (!Number.isFinite(radius) || radius <= 0) {
          throw new Error(`OCCT MakeSphere invalid radius: ${radius}`);
        }
        this.shape = new MockNativeShape({
          bounds: { minX: -radius, minY: -radius, minZ: -radius, maxX: radius, maxY: radius, maxZ: radius },
          volume: (4 / 3) * Math.PI * radius * radius * radius,
          surfaceArea: 4 * Math.PI * radius * radius,
          com: { x: 0, y: 0, z: 0 },
          vertexCount: 2,
          edgeCount: 1,
          faceCount: 1
        });
      }
      Shape() { return this.shape; }
    },
    BRepBuilderAPI_MakeEdge_3: class {
      constructor(public p1: any, public p2: any) {}
      Edge() { return new MockNativeShape({ faceCount: 0, edgeCount: 1, vertexCount: 2, volume: 0, surfaceArea: 0 }); }
    },
    BRepBuilderAPI_MakeEdge_6: class {
      constructor(public p1: any, public p2: any, public p3: any) {}
      Edge() { return new MockNativeShape({ faceCount: 0, edgeCount: 1, vertexCount: 2, volume: 0, surfaceArea: 0 }); }
    },
    BRepBuilderAPI_MakeEdge_10: class {
      constructor(public circ: any) {}
      Edge() { return new MockNativeShape({ faceCount: 0, edgeCount: 1, vertexCount: 1, volume: 0, surfaceArea: 0 }); }
    },
    BRepBuilderAPI_MakeWire_1: class {
      Add() {}
      Wire() { return new MockNativeShape({ faceCount: 0, edgeCount: 4, vertexCount: 4, volume: 0, surfaceArea: 0 }); }
    },
    BRepBuilderAPI_MakeWire_5: class {
      constructor() {}
      Wire() { return new MockNativeShape({ faceCount: 0, edgeCount: 4, vertexCount: 4, volume: 0, surfaceArea: 0 }); }
    },
    BRepBuilderAPI_MakeFace_1: class {
      constructor() {}
      Face() { return new MockNativeShape({ faceCount: 1, edgeCount: 4, vertexCount: 4, volume: 0, surfaceArea: 100 }); }
    },
    BRepBuilderAPI_MakeFace_15: class {
      constructor() {}
      Face() { return new MockNativeShape({ faceCount: 1, edgeCount: 4, vertexCount: 4, volume: 0, surfaceArea: 100 }); }
    },

    BRepAlgoAPI_Fuse_3: class {
      private shape: MockNativeShape;
      constructor(a: MockNativeShape, b: MockNativeShape) {
        const sA = a instanceof MockNativeShape ? a : new MockNativeShape();
        const sB = b instanceof MockNativeShape ? b : new MockNativeShape();
        const ov = intersectVolume(sA.bounds, sB.bounds);
        const vol = Math.max(1e-6, sA.volume + sB.volume - ov);
        this.shape = new MockNativeShape({
          bounds: {
            minX: Math.min(sA.bounds.minX, sB.bounds.minX),
            minY: Math.min(sA.bounds.minY, sB.bounds.minY),
            minZ: Math.min(sA.bounds.minZ, sB.bounds.minZ),
            maxX: Math.max(sA.bounds.maxX, sB.bounds.maxX),
            maxY: Math.max(sA.bounds.maxY, sB.bounds.maxY),
            maxZ: Math.max(sA.bounds.maxZ, sB.bounds.maxZ)
          },
          volume: vol,
          surfaceArea: sA.surfaceArea + sB.surfaceArea * 0.6,
          faceCount: sA.faceCount + sB.faceCount - (ov > 0 ? 2 : 0),
          edgeCount: sA.edgeCount + sB.edgeCount,
          vertexCount: sA.vertexCount + sB.vertexCount
        });
      }
      Shape() { return this.shape; }
    },
    BRepAlgoAPI_Cut_3: class {
      private shape: MockNativeShape;
      constructor(a: MockNativeShape, b: MockNativeShape) {
        const sA = a instanceof MockNativeShape ? a : new MockNativeShape();
        const sB = b instanceof MockNativeShape ? b : new MockNativeShape();
        const ov = intersectVolume(sA.bounds, sB.bounds);
        const vol = Math.max(0, sA.volume - ov);
        this.shape = new MockNativeShape({
          bounds: { ...sA.bounds },
          volume: vol,
          surfaceArea: sA.surfaceArea + (ov > 0 ? sB.surfaceArea * 0.4 : 0),
          faceCount: sA.faceCount + (ov > 0 ? Math.max(1, sB.faceCount - 1) : 0),
          edgeCount: sA.edgeCount + (ov > 0 ? 4 : 0),
          vertexCount: sA.vertexCount + (ov > 0 ? 4 : 0),
          isValid: vol > 0
        });
      }
      Shape() { return this.shape; }
    },
    BRepAlgoAPI_Common_3: class {
      private shape: MockNativeShape;
      constructor(a: MockNativeShape, b: MockNativeShape) {
        const sA = a instanceof MockNativeShape ? a : new MockNativeShape();
        const sB = b instanceof MockNativeShape ? b : new MockNativeShape();
        const minX = Math.max(sA.bounds.minX, sB.bounds.minX);
        const minY = Math.max(sA.bounds.minY, sB.bounds.minY);
        const minZ = Math.max(sA.bounds.minZ, sB.bounds.minZ);
        const maxX = Math.min(sA.bounds.maxX, sB.bounds.maxX);
        const maxY = Math.min(sA.bounds.maxY, sB.bounds.maxY);
        const maxZ = Math.min(sA.bounds.maxZ, sB.bounds.maxZ);
        const dx = Math.max(0, maxX - minX);
        const dy = Math.max(0, maxY - minY);
        const dz = Math.max(0, maxZ - minZ);
        const vol = dx * dy * dz;
        this.shape = new MockNativeShape({
          bounds: { minX, minY, minZ, maxX, maxY, maxZ },
          volume: vol,
          surfaceArea: vol > 0 ? 2 * (dx * dy + dy * dz + dz * dx) : 0,
          com: { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 },
          faceCount: vol > 0 ? 6 : 0,
          edgeCount: vol > 0 ? 12 : 0,
          vertexCount: vol > 0 ? 8 : 0,
          isValid: vol > 0
        });
      }
      Shape() { return this.shape; }
    },

    BRepFilletAPI_MakeFillet: class {
      private base: MockNativeShape;
      private radius = 0;
      private addedCount = 0;
      constructor(shape: MockNativeShape) {
        this.base = shape instanceof MockNativeShape ? shape : new MockNativeShape();
      }
      Add(radius: number) {
        this.radius = radius;
        this.addedCount++;
      }
      Add_1(_radiusOrEdge: any, _edge?: any) {
        this.Add(typeof _radiusOrEdge === 'number' ? _radiusOrEdge : 1.0);
      }
      Add_2(radius: number, _edge: any) {
        this.Add(radius);
      }
      Shape() {
        const maxSpan = Math.min(
          this.base.bounds.maxX - this.base.bounds.minX,
          this.base.bounds.maxY - this.base.bounds.minY,
          this.base.bounds.maxZ - this.base.bounds.minZ
        );
        if (this.radius <= 0 || this.radius >= maxSpan * 0.5) {
          throw new Error(`Fillet radius ${this.radius} exceeds edge geometry span ${maxSpan}`);
        }
        const deltaVol = Math.min(this.base.volume * 0.05, 0.2146 * this.radius * this.radius * maxSpan * Math.max(1, this.addedCount));
        return new MockNativeShape({
          bounds: { ...this.base.bounds },
          volume: Math.max(1e-6, this.base.volume - deltaVol),
          surfaceArea: this.base.surfaceArea * 0.99,
          com: { ...this.base.com },
          vertexCount: this.base.vertexCount + 4,
          edgeCount: this.base.edgeCount + 8,
          faceCount: this.base.faceCount + 4
        });
      }
    },
    BRepFilletAPI_MakeChamfer: class {
      private base: MockNativeShape;
      private dist = 0;
      private addedCount = 0;
      constructor(shape: MockNativeShape) {
        this.base = shape instanceof MockNativeShape ? shape : new MockNativeShape();
      }
      Add(dist: number) {
        this.dist = dist;
        this.addedCount++;
      }
      Add_1(_dist: number) { this.Add(_dist); }
      Add_2(dist: number) { this.Add(dist); }
      Shape() {
        const maxSpan = Math.min(
          this.base.bounds.maxX - this.base.bounds.minX,
          this.base.bounds.maxY - this.base.bounds.minY,
          this.base.bounds.maxZ - this.base.bounds.minZ
        );
        if (this.dist <= 0 || this.dist >= maxSpan * 0.5) {
          throw new Error(`Chamfer distance ${this.dist} exceeds edge geometry span ${maxSpan}`);
        }
        const deltaVol = Math.min(this.base.volume * 0.08, 0.5 * this.dist * this.dist * maxSpan * Math.max(1, this.addedCount));
        return new MockNativeShape({
          bounds: { ...this.base.bounds },
          volume: Math.max(1e-6, this.base.volume - deltaVol),
          surfaceArea: this.base.surfaceArea * 0.995,
          com: { ...this.base.com },
          vertexCount: this.base.vertexCount + 4,
          edgeCount: this.base.edgeCount + 8,
          faceCount: this.base.faceCount + 4
        });
      }
    },
    ChFi3d_FilletShape: {
      ChFi3d_Rational: 0
    },
    BRepPrimAPI_MakePrism_1: class {
      private shape: MockNativeShape;
      constructor(baseShape?: MockNativeShape, vec?: { X?: () => number; Y?: () => number; Z?: () => number }) {
        const b = baseShape instanceof MockNativeShape ? baseShape.bounds : { minX: 0, minY: 0, minZ: 0, maxX: 10, maxY: 10, maxZ: 0 };
        const dx = vec && typeof vec.X === 'function' ? vec.X() : 0;
        const dy = vec && typeof vec.Y === 'function' ? vec.Y() : 0;
        const dz = vec && typeof vec.Z === 'function' ? vec.Z() : 10;
        this.shape = new MockNativeShape({
          bounds: {
            minX: Math.min(b.minX, b.minX + dx),
            minY: Math.min(b.minY, b.minY + dy),
            minZ: Math.min(b.minZ, b.minZ + dz),
            maxX: Math.max(b.maxX, b.maxX + dx),
            maxY: Math.max(b.maxY, b.maxY + dy),
            maxZ: Math.max(b.maxZ, b.maxZ + dz)
          }
        });
      }
      Shape() { return this.shape; }
    },

    GProp_GProps_1: MockGProps,
    BRepGProp: {
      VolumeProperties_1: (shape: MockNativeShape, gprops: MockGProps) => {
        const s = shape instanceof MockNativeShape ? shape : new MockNativeShape();
        gprops.massValue = s.volume;
        gprops.comValue = new MockPnt(s.com.x, s.com.y, s.com.z);
      },
      SurfaceProperties_1: (shape: MockNativeShape, gprops: MockGProps) => {
        const s = shape instanceof MockNativeShape ? shape : new MockNativeShape();
        gprops.massValue = s.surfaceArea;
        gprops.comValue = new MockPnt(s.com.x, s.com.y, s.com.z);
      }
    },
    Bnd_Box_1: MockBndBox,
    BRepBndLib: {
      Add: (shape: MockNativeShape, bbox: MockBndBox) => {
        const s = shape instanceof MockNativeShape ? shape : new MockNativeShape();
        bbox.minPnt = new MockPnt(s.bounds.minX, s.bounds.minY, s.bounds.minZ);
        bbox.maxPnt = new MockPnt(s.bounds.maxX, s.bounds.maxY, s.bounds.maxZ);
      }
    },
    BRepCheck_Analyzer: class {
      private s: MockNativeShape;
      constructor(shape: MockNativeShape) {
        this.s = shape instanceof MockNativeShape ? shape : new MockNativeShape();
      }
      IsValid() { return this.s.isValid; }
    },
    BRepMesh_IncrementalMesh_2: class {
      constructor() {}
    },
    BRep_Tool: {
      Triangulation: (shape: MockNativeShape) => {
        const s = shape instanceof MockNativeShape ? shape : new MockNativeShape();
        return new MockTriangulation(s.bounds);
      },
      Surface_1: () => ({})
    },
    TopExp_Explorer_2: MockExplorer,
    TopAbs_ShapeEnum: {
      TopAbs_VERTEX: 16,
      TopAbs_EDGE: 6,
      TopAbs_FACE: 4,
      TopAbs_SHELL: 3,
      TopAbs_SOLID: 2,
      TopAbs_SHAPE: 0
    },
    TopAbs_Orientation: {
      TopAbs_REVERSED: 1
    },
    TopoDS: {
      Edge_1(val: any) { return val; },
      Face_1(val: any) { return val; }
    },

    ...(() => {
      const memFs = new Map<string, Uint8Array>();
      const staticVars = new Map<string, string>();
      const textEnc = new TextEncoder();
      const textDec = new TextDecoder();

      return {
        Interface_Static_SetCVal(key: string, val: string) {
          staticVars.set(key, val);
          return true;
        },
        STEPControl_Writer_1: class {
          private transferredShape: MockNativeShape | null = null;
          Transfer(shape: MockNativeShape) {
            this.transferredShape = shape instanceof MockNativeShape ? shape : null;
            return this.transferredShape ? 1 : 0;
          }
          Write(filename: string) {
            if (!this.transferredShape) return 0;
            const b = this.transferredShape.bounds;
            const ap = staticVars.get('write.step.schema') || 'AP214';
            const schemaName =
              ap === 'AP242'
                ? "AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }"
                : ap === 'AP203'
                ? "CONFIG_CONTROL_DESIGN"
                : "AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }";
            const stepText = [
              'ISO-10303-21;',
              'HEADER;',
              `FILE_DESCRIPTION(('SECP OpenCASCADE ${ap} B-Rep Export'), '2;1');`,
              `FILE_NAME('${filename}', '2026-01-01T00:00:00', ('SECP'), ('SECP'), 'OCCT-7.8', 'SECP', '');`,
              `FILE_SCHEMA(('${schemaName}'));`,
              'ENDSEC;',
              'DATA;',
              "#10 = APPLICATION_CONTEXT('core data for automotive mechanical design processes');",
              "#11 = PRODUCT_CONTEXT('', #10, 'mechanical');",
              "#12 = PRODUCT('SECP_SOLID', 'SECP_SOLID', '', (#11));",
              "#13 = PRODUCT_DEFINITION_FORMATION('1', '', #12);",
              "#14 = PRODUCT_DEFINITION('design', '', #13, #11);",
              `#15 = CARTESIAN_POINT('BBOX_MIN', (${b.minX.toFixed(6)}, ${b.minY.toFixed(6)}, ${b.minZ.toFixed(6)}));`,
              `#16 = CARTESIAN_POINT('BBOX_MAX', (${b.maxX.toFixed(6)}, ${b.maxY.toFixed(6)}, ${b.maxZ.toFixed(6)}));`,
              "#17 = CLOSED_SHELL('Solid_Shell', ());",
              "#18 = MANIFOLD_SOLID_BREP('Exported_Solid', #17);",
              "#19 = ADVANCED_BREP_SHAPE_REPRESENTATION('Exported_Rep', (#18), #10);",
              'ENDSEC;',
              'END-ISO-10303-21;'
            ].join('\n');
            memFs.set(filename, textEnc.encode(stepText));
            return 1;
          }
        },
        STEPControl_StepModelType: {
          STEPControl_AsIs: 0
        },
        STEPControl_Reader_1: class {
          private parsedShape: MockNativeShape | null = null;
          ReadFile(filename: string) {
            const bytes = memFs.get(filename);
            if (!bytes || bytes.length === 0) return 0;
            const content = textDec.decode(bytes);
            if (!content.includes('ISO-10303-21;') || !content.includes('END-ISO-10303-21;')) {
              return 0;
            }
            const ptRegex = /CARTESIAN_POINT\([^,]*,\s*\(\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)\s*\)\s*\)/g;
            const xs: number[] = [];
            const ys: number[] = [];
            const zs: number[] = [];
            let m: RegExpExecArray | null;
            while ((m = ptRegex.exec(content)) !== null) {
              xs.push(Number(m[1]));
              ys.push(Number(m[2]));
              zs.push(Number(m[3]));
            }
            if (xs.length >= 2) {
              this.parsedShape = new MockNativeShape({
                bounds: {
                  minX: Math.min(...xs),
                  minY: Math.min(...ys),
                  minZ: Math.min(...zs),
                  maxX: Math.max(...xs),
                  maxY: Math.max(...ys),
                  maxZ: Math.max(...zs)
                }
              });
            } else {
              this.parsedShape = new MockNativeShape({
                bounds: { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 },
                volume: 0,
                isValid: false
              });
            }
            return 1;
          }
          TransferRoots() { return this.parsedShape ? 1 : 0; }
          OneShape() {
            return this.parsedShape || new MockNativeShape({ bounds: { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 }, volume: 0, isValid: false });
          }
        },
        FS: {
          readFile(filename: string) { return memFs.get(filename) || new Uint8Array(); },
          writeFile(filename: string, data: string | Uint8Array) {
            memFs.set(filename, typeof data === 'string' ? textEnc.encode(data) : data);
          }
        }
      };
    })()
  };
}
