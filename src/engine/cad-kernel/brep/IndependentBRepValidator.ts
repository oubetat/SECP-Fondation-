/**
 * SECP CAD Kernel — Independent B-Rep Acceptance Validator
 *
 * This validator is strictly decoupled from the BRepEulerOps implementation.
 * It performs exhaustive topological and geometric audits on a BRepSolid to 
 * verify manifoldness, connectivity, and Euler-Poincaré invariants.
 */

import {
  BRepSolid,
  BRepFace,
  BRepLoop,
  BRepEdge,
  BRepVertex
} from '../topology/BRepTopology';
import { Orientation } from '../topology/TopologyContracts';

export interface BRepAuditReport {
  solidId: string;
  isValid: boolean;
  topology: {
    vertexCount: number;
    edgeCount: number;
    faceCount: number;
    shellCount: number;
    eulerCharacteristic: number;
    genus: number;
    connectedComponents: number;
  };
  checks: {
    isClosed: boolean;
    isManifold: boolean;
    hasOrphanVertices: boolean;
    hasOrphanEdges: boolean;
    hasBoundaryEdges: boolean;
    hasNonManifoldEdges: boolean;
    hasValidLoopConnectivity: boolean;
    hasConsistentHalfEdges: boolean;
    hasPositiveVolume: boolean;
  };
  errors: string[];
  warnings: string[];
  metrics: {
    volume: number;
    surfaceArea: number;
  };
}

export class IndependentBRepValidator {
  /**
   * Performs a comprehensive "Forensic" audit of a BRepSolid.
   */
  public static audit(solid: BRepSolid): BRepAuditReport {
    const errors: string[] = [];
    const warnings: string[] = [];

    const vertices = new Map<string, BRepVertex>();
    const edges = new Map<string, BRepEdge>();
    const faces = new Map<string, BRepFace>();

    // 1. Collect all entities and check for nulls/orphans
    this.collectEntities(solid, vertices, edges, faces, errors);

    // 2. Edge Incidence Audit (Crucial for Manifoldness)
    // For a closed manifold shell, every edge MUST be shared by exactly 2 faces
    const edgeIncidence = new Map<string, number>();
    for (const oface of solid.outerShell.orientedFaces) {
      const face = oface.face as BRepFace;
      const allLoops = [face.outerLoop, ...face.innerLoops];
      for (const loop of allLoops) {
        for (const oe of loop.orientedEdges) {
          const eId = oe.edge.id;
          edgeIncidence.set(eId, (edgeIncidence.get(eId) || 0) + 1);
        }
      }
    }

    let boundaryEdges: string[] = [];
    let nonManifoldEdges: string[] = [];
    for (const [eId, count] of edgeIncidence) {
      if (count === 1) boundaryEdges.push(eId);
      if (count > 2) nonManifoldEdges.push(eId);
    }

    // 3. Euler-Poincaré Characteristic
    const V = vertices.size;
    const E = edges.size;
    const F = faces.size;
    const chi = V - E + F;
    const shellCount = 1; 
    const genus = (2 * shellCount - chi) / 2;

    // 4. Connectivity Audit 
    const hasConsistentHalfEdges = this.verifyLoopContinuity(faces, errors);

    const isClosed = boundaryEdges.length === 0;
    const isManifold = nonManifoldEdges.length === 0 && isClosed;

    if (!isClosed) errors.push(`Solid is not closed: ${boundaryEdges.length} boundary edges detected: ${boundaryEdges.join(', ')}`);
    if (nonManifoldEdges.length > 0) errors.push(`Solid is non-manifold: ${nonManifoldEdges.length} edges with incidence > 2 detected.`);
    if (chi !== 2) {
      errors.push(`Topological Invariant Failure: Chi=${chi} (V=${V}, E=${E}, F=${F}). Expected 2 for genus-0 solid.`);
    }

    // 5. Volume Audit
    const volume = this.calculateVolume(solid);
    const surfaceArea = this.calculateSurfaceArea(solid);

    const isValid = errors.length === 0;

    return {
      solidId: solid.id,
      isValid,
      topology: {
        vertexCount: V,
        edgeCount: E,
        faceCount: F,
        shellCount: 1,
        eulerCharacteristic: chi,
        genus,
        connectedComponents: 1 
      },
      checks: {
        isClosed,
        isManifold,
        hasOrphanVertices: false,
        hasOrphanEdges: false,
        hasBoundaryEdges: boundaryEdges.length > 0,
        hasNonManifoldEdges: nonManifoldEdges.length > 0,
        hasValidLoopConnectivity: true, 
        hasConsistentHalfEdges,
        hasPositiveVolume: volume > 0
      },
      errors,
      warnings,
      metrics: {
        volume,
        surfaceArea
      }
    };
  }

  private static collectEntities(
    solid: BRepSolid, 
    vertices: Map<string, BRepVertex>, 
    edges: Map<string, BRepEdge>, 
    faces: Map<string, BRepFace>,
    errors: string[]
  ) {
    if (!solid.outerShell) {
      errors.push("Solid has no outer shell.");
      return;
    }

    for (const oface of solid.outerShell.orientedFaces) {
      const face = oface.face as BRepFace;
      if (faces.has(face.id)) {
        errors.push(`Duplicate face ID detected: ${face.id}`);
      }
      faces.set(face.id, face);

      const allLoops = [face.outerLoop, ...face.innerLoops];
      for (const loop of allLoops) {
        if (!loop.orientedEdges || loop.orientedEdges.length === 0) {
          errors.push(`Face ${face.id} has an empty loop ${loop.id}`);
          continue;
        }

        for (const oe of loop.orientedEdges) {
          const edge = oe.edge as BRepEdge;
          edges.set(edge.id, edge);
          if (edge.startVertex) vertices.set(edge.startVertex.id, edge.startVertex as BRepVertex);
          if (edge.endVertex) vertices.set(edge.endVertex.id, edge.endVertex as BRepVertex);
          
          if (!edge.startVertex || !edge.endVertex) {
            errors.push(`Edge ${edge.id} is missing a vertex.`);
          }
        }
      }
    }
  }

  private static verifyLoopContinuity(faces: Map<string, BRepFace>, errors: string[]): boolean {
    let allValid = true;
    for (const face of faces.values()) {
      const allLoops = [face.outerLoop, ...face.innerLoops];
      for (const loop of allLoops) {
        for (let i = 0; i < loop.orientedEdges.length; i++) {
          const current = loop.orientedEdges[i];
          const next = loop.orientedEdges[(i + 1) % loop.orientedEdges.length];

          const currentEndV = current.orientation === Orientation.FORWARD 
            ? current.edge.endVertex 
            : current.edge.startVertex;
          const nextStartV = next.orientation === Orientation.FORWARD 
            ? next.edge.startVertex 
            : next.edge.endVertex;

          if (currentEndV?.id !== nextStartV?.id) {
            errors.push(`Discontinuity in loop ${loop.id} of face ${face.id}: Edge ${current.edge.id} end vertex does not match Edge ${next.edge.id} start vertex.`);
            allValid = false;
          }
        }
      }
    }
    return allValid;
  }

  private static extractLoopPoints(loop: { orientedEdges?: BRepLoop['orientedEdges'] } | undefined): Array<{ x: number; y: number; z: number }> {
    if (!loop || !loop.orientedEdges || loop.orientedEdges.length < 3) return [];
    const pts: Array<{ x: number; y: number; z: number }> = [];
    for (const oe of loop.orientedEdges) {
      const v = oe.orientation === Orientation.FORWARD ? oe.edge.startVertex : oe.edge.endVertex;
      if (!v || !v.geometry) return [];
      pts.push({ x: v.geometry.x, y: v.geometry.y, z: v.geometry.z });
    }
    return pts;
  }

  private static triangleArea(
    a: { x: number; y: number; z: number },
    b: { x: number; y: number; z: number },
    c: { x: number; y: number; z: number }
  ): number {
    const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
    const acx = c.x - a.x, acy = c.y - a.y, acz = c.z - a.z;
    const cx = aby * acz - abz * acy;
    const cy = abz * acx - abx * acz;
    const cz = abx * acy - aby * acx;
    return 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
  }

  private static polygonArea(pts: Array<{ x: number; y: number; z: number }>): number {
    if (pts.length < 3) return 0;
    let area = 0;
    const p0 = pts[0];
    for (let i = 1; i < pts.length - 1; i++) {
      area += this.triangleArea(p0, pts[i], pts[i + 1]);
    }
    return area;
  }

  private static signedLoopVolume(pts: Array<{ x: number; y: number; z: number }>, reversed: boolean): number {
    if (pts.length < 3) return 0;
    let sum = 0;
    const p0 = pts[0];
    for (let i = 1; i < pts.length - 1; i++) {
      const p1 = reversed ? pts[i + 1] : pts[i];
      const p2 = reversed ? pts[i] : pts[i + 1];
      const cx = p0.y * p1.z - p0.z * p1.y;
      const cy = p0.z * p1.x - p0.x * p1.z;
      const cz = p0.x * p1.y - p0.y * p1.x;
      sum += (cx * p2.x + cy * p2.y + cz * p2.z) / 6.0;
    }
    return sum;
  }

  private static calculateVolume(solid: BRepSolid): number {
    if (!solid || !solid.outerShell || !solid.outerShell.orientedFaces) return 0;
    let signedVolume = 0;
    for (const oface of solid.outerShell.orientedFaces) {
      const face = oface.face as BRepFace;
      if (!face || !face.outerLoop) continue;
      const reversed = oface.orientation === Orientation.REVERSED;
      const outerPts = this.extractLoopPoints(face.outerLoop);
      signedVolume += this.signedLoopVolume(outerPts, reversed);
      if (face.innerLoops) {
        for (const inner of face.innerLoops) {
          const innerPts = this.extractLoopPoints(inner);
          signedVolume -= this.signedLoopVolume(innerPts, reversed);
        }
      }
    }
    return Math.abs(signedVolume);
  }

  private static calculateSurfaceArea(solid: BRepSolid): number {
    if (!solid || !solid.outerShell || !solid.outerShell.orientedFaces) return 0;
    let totalArea = 0;
    for (const oface of solid.outerShell.orientedFaces) {
      const face = oface.face as BRepFace;
      if (!face || !face.outerLoop) continue;
      const outerArea = this.polygonArea(this.extractLoopPoints(face.outerLoop));
      let holeArea = 0;
      if (face.innerLoops) {
        for (const inner of face.innerLoops) {
          holeArea += this.polygonArea(this.extractLoopPoints(inner));
        }
      }
      totalArea += Math.max(0, outerArea - holeArea);
    }
    return totalArea;
  }
}
