/**
 * SECP Industrial OS — Engineering Truth Platform
 * PATCH-241 — General CFD Mesh Interface
 */

import {
  CfdNode,
  CfdFace,
  CfdCell,
  CfdBoundaryPatch,
  Vector3,
  CfdCellType
} from './CfdGeneralMeshTypes';

export class CfdMesh {
  public nodes: Map<string, CfdNode> = new Map();
  public faces: Map<string, CfdFace> = new Map();
  public cells: Map<string, CfdCell> = new Map();
  public patches: Map<string, CfdBoundaryPatch> = new Map();

  constructor(public readonly id: string) {}

  /**
   * Adds a node to the mesh.
   */
  public addNode(node: CfdNode): void {
    this.nodes.set(node.id, node);
  }

  /**
   * Adds a face to the mesh.
   */
  public addFace(face: CfdFace): void {
    this.faces.set(face.id, face);
  }

  /**
   * Adds a cell to the mesh.
   */
  public addCell(cell: CfdCell): void {
    this.cells.set(cell.id, cell);
  }

  /**
   * Adds a boundary patch.
   */
  public addPatch(patch: CfdBoundaryPatch): void {
    this.patches.set(patch.id, patch);
  }

  /**
   * Returns a node by ID.
   */
  public getNode(id: string): CfdNode {
    const node = this.nodes.get(id);
    if (!node) throw new Error(`Node ${id} not found`);
    return node;
  }
}

/**
 * CfdMeshMetrics: Geometrically computes volumes, areas, normals, and centers.
 * Mandated by PATCH-241 to remove analytical shortcuts.
 */
export class CfdMeshMetrics {
  public static calculate(mesh: CfdMesh): void {
    // 1. Calculate Face Metrics
    mesh.faces.forEach(face => {
      this.computeFaceMetrics(face, mesh);
    });

    // 2. Calculate Cell Metrics
    mesh.cells.forEach(cell => {
      this.computeCellMetrics(cell, mesh);
    });
  }

  private static computeFaceMetrics(face: CfdFace, mesh: CfdMesh): void {
    const nodes = face.nodeIds.map(id => mesh.getNode(id));
    
    // Center: average of nodes
    let cx = 0, cy = 0, cz = 0;
    nodes.forEach(n => { cx += n.x; cy += n.y; cz += n.z; });
    face.center = { x: cx / nodes.length, y: cy / nodes.length, z: cz / nodes.length };

    // Area and Normal (exact polygon triangulation from face centroid)
    if (nodes.length >= 3) {
      let sx = 0, sy = 0, sz = 0;
      let totalArea = 0;
      for (let i = 0; i < nodes.length; i++) {
        const p1 = nodes[i];
        const p2 = nodes[(i + 1) % nodes.length];
        const v1x = p1.x - face.center.x, v1y = p1.y - face.center.y, v1z = p1.z - face.center.z;
        const v2x = p2.x - face.center.x, v2y = p2.y - face.center.y, v2z = p2.z - face.center.z;
        const cxp = v1y * v2z - v1z * v2y;
        const cyp = v1z * v2x - v1x * v2z;
        const czp = v1x * v2y - v1y * v2x;
        const triMag = Math.sqrt(cxp * cxp + cyp * cyp + czp * czp);
        totalArea += 0.5 * triMag;
        sx += cxp;
        sy += cyp;
        sz += czp;
      }

      const normMag = Math.sqrt(sx * sx + sy * sy + sz * sz);
      face.area = totalArea;
      face.normal = normMag > 1e-15
        ? { x: sx / normMag, y: sy / normMag, z: sz / normMag }
        : { x: 0, y: 0, z: 1 };
    }
  }

  private static computeCellMetrics(cell: CfdCell, mesh: CfdMesh): void {
    const nodes = cell.nodeIds.map(id => mesh.getNode(id));
    if (nodes.length === 0) {
      cell.center = { x: 0, y: 0, z: 0 };
      cell.volume = 0;
      return;
    }

    // Center: average of nodes
    let cx = 0, cy = 0, cz = 0;
    nodes.forEach(n => { cx += n.x; cy += n.y; cz += n.z; });
    cell.center = { x: cx / nodes.length, y: cy / nodes.length, z: cz / nodes.length };

    if (cell.type === CfdCellType.TETRAHEDRON && nodes.length === 4) {
      const a = nodes[0], b = nodes[1], c = nodes[2], d = nodes[3];
      const ad = { x: a.x - d.x, y: a.y - d.y, z: a.z - d.z };
      const bd = { x: b.x - d.x, y: b.y - d.y, z: b.z - d.z };
      const cd = { x: c.x - d.x, y: c.y - d.y, z: c.z - d.z };

      // Signed scalar triple product / 6 (enables true negative volume detection for inverted cells)
      const stp = ad.x * (bd.y * cd.z - bd.z * cd.y) +
                  ad.y * (bd.z * cd.x - bd.x * cd.z) +
                  ad.z * (bd.x * cd.y - bd.y * cd.x);
      cell.volume = stp / 6.0;
      return;
    }

    // General polyhedral/hex/prism/pyramid cell via Gauss Divergence Theorem when cell faces are wired
    const resolvedFaces = cell.faceIds.map(fid => mesh.faces.get(fid)).filter((f): f is NonNullable<typeof f> => f !== undefined);
    if (resolvedFaces.length >= 4 && resolvedFaces.length === cell.faceIds.length) {
      let volSum = 0;
      for (const face of resolvedFaces) {
        const dx = face.center.x - cell.center.x;
        const dy = face.center.y - cell.center.y;
        const dz = face.center.z - cell.center.z;
        const dot = dx * face.normal.x + dy * face.normal.y + dz * face.normal.z;
        const sign = dot >= 0 ? 1 : -1;
        volSum += (dx * sign * face.normal.x + dy * sign * face.normal.y + dz * sign * face.normal.z) * face.area;
      }
      cell.volume = volSum / 3.0;
      return;
    }

    // Fallback geometric 5-tetrahedra decomposition for 8-node hexahedra
    if (cell.type === CfdCellType.HEXAHEDRON && nodes.length === 8) {
      const signedTetVol = (p0: Vector3, p1: Vector3, p2: Vector3, p3: Vector3): number => {
        const ax = p1.x - p0.x, ay = p1.y - p0.y, az = p1.z - p0.z;
        const bx = p2.x - p0.x, by = p2.y - p0.y, bz = p2.z - p0.z;
        const cxv = p3.x - p0.x, cyv = p3.y - p0.y, czv = p3.z - p0.z;
        return Math.abs(
          ax * (by * czv - bz * cyv) +
          ay * (bz * cxv - bx * czv) +
          az * (bx * cyv - by * cxv)
        ) / 6.0;
      };
      cell.volume =
        signedTetVol(nodes[0], nodes[1], nodes[3], nodes[4]) +
        signedTetVol(nodes[1], nodes[2], nodes[3], nodes[6]) +
        signedTetVol(nodes[1], nodes[4], nodes[5], nodes[6]) +
        signedTetVol(nodes[3], nodes[4], nodes[6], nodes[7]) +
        signedTetVol(nodes[1], nodes[3], nodes[4], nodes[6]);
      return;
    }

    cell.volume = 0;
  }
}
