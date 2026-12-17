import { FEAMesh, MeshElement, MeshNode } from './StructuralPhysicsTypes';
import { ShapeFunctionIsoparametricEngine } from './ShapeFunctionIsoparametricEngine';

export interface StrainTensor2D {
  xx: number;
  yy: number;
  xy: number;
}

export interface StrainTensor3D {
  xx: number;
  yy: number;
  zz: number;
  xy: number;
  yz: number;
  xz: number;
}

export class StrainAnalysisEngine {
  /**
   * Calculates 1D element strain: epsilon_xx = (u_B - u_A) / L
   */
  public static calculate1DStrain(
    nodeIdx: number,
    globalDisplacements: number[],
    mesh: FEAMesh
  ): number {
    if (mesh.elements.length === 0) return 0;
    
    // Find connected element
    const elem = mesh.elements.find(e => e.nodeIds.includes(nodeIdx + 1));
    if (!elem) return 0;
    const idxA = elem.nodeIds[0] - 1;
    const idxB = elem.nodeIds[1] - 1;

    const dofsPerNode = 3;
    const uAx = globalDisplacements[idxA * dofsPerNode + 0] || 0;
    const uAy = globalDisplacements[idxA * dofsPerNode + 1] || 0;
    const uAz = globalDisplacements[idxA * dofsPerNode + 2] || 0;

    const uBx = globalDisplacements[idxB * dofsPerNode + 0] || 0;
    const uBy = globalDisplacements[idxB * dofsPerNode + 1] || 0;
    const uBz = globalDisplacements[idxB * dofsPerNode + 2] || 0;

    const nodeA = mesh.nodes[idxA];
    const nodeB = mesh.nodes[idxB];

    if (!nodeA || !nodeB) return 0;

    const dx = nodeB.x - nodeA.x;
    const dy = nodeB.y - nodeA.y;
    const dz = nodeB.z - nodeA.z;
    const L = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1.0;

    const cosX = dx / L;
    const cosY = dy / L;
    const cosZ = dz / L;

    const uA_axial = uAx * cosX + uAy * cosY + uAz * cosZ;
    const uB_axial = uBx * cosX + uBy * cosY + uBz * cosZ;

    return (uB_axial - uA_axial) / L;
  }

  /**
   * Calculates 2D strain tensor for a QUAD_2D isoparametric element at natural coordinates (xi, eta).
   * Default evaluates at the element centroid (xi=0, eta=0).
   * Returns { xx, yy, xy } where xy is engineering shear strain gamma_xy.
   */
  public static calculate2DQuadStrain(
    elem: MeshElement,
    globalDisplacements: number[],
    mesh: FEAMesh,
    xi: number = 0,
    eta: number = 0,
    dofsPerNode: number = 2
  ): StrainTensor2D {
    const quadNodes = elem.nodeIds.map(nid => mesh.nodes.find(n => n.id === nid)).filter(Boolean) as MeshNode[];
    if (quadNodes.length !== 4) {
      return { xx: 0, yy: 0, xy: 0 };
    }

    const { B } = ShapeFunctionIsoparametricEngine.evaluateQuad4(xi, eta, quadNodes);
    const u_elem = new Array(8).fill(0);
    for (let i = 0; i < 4; i++) {
      const nid = elem.nodeIds[i];
      const nodeIndex = mesh.nodes.findIndex(n => n.id === nid);
      if (nodeIndex >= 0) {
        u_elem[2 * i + 0] = globalDisplacements[nodeIndex * dofsPerNode + 0] || 0;
        u_elem[2 * i + 1] = globalDisplacements[nodeIndex * dofsPerNode + 1] || 0;
      }
    }

    let eps_xx = 0;
    let eps_yy = 0;
    let gam_xy = 0;

    for (let j = 0; j < 8; j++) {
      eps_xx += B[0][j] * u_elem[j];
      eps_yy += B[1][j] * u_elem[j];
      gam_xy += B[2][j] * u_elem[j];
    }

    return {
      xx: eps_xx,
      yy: eps_yy,
      xy: gam_xy
    };
  }

  /**
   * Calculates 2D constant-strain tensor for a 3-node TRI_2D element.
   */
  public static calculate2DTriStrain(
    elem: MeshElement,
    globalDisplacements: number[],
    mesh: FEAMesh,
    dofsPerNode: number = 2
  ): StrainTensor2D {
    const triNodes = elem.nodeIds.map(nid => mesh.nodes.find(n => n.id === nid)).filter(Boolean) as MeshNode[];
    if (triNodes.length !== 3) {
      return { xx: 0, yy: 0, xy: 0 };
    }

    const [n1, n2, n3] = triNodes;
    const doubleArea = (n2.x - n1.x) * (n3.y - n1.y) - (n3.x - n1.x) * (n2.y - n1.y);
    if (Math.abs(doubleArea) <= 1e-15) {
      throw new Error(`Degenerate TRI_2D element (id=${elem.id}): area is zero.`);
    }

    const b1 = n2.y - n3.y, b2 = n3.y - n1.y, b3 = n1.y - n2.y;
    const c1 = n3.x - n2.x, c2 = n1.x - n3.x, c3 = n2.x - n1.x;

    const B = [
      [b1 / doubleArea, 0, b2 / doubleArea, 0, b3 / doubleArea, 0],
      [0, c1 / doubleArea, 0, c2 / doubleArea, 0, c3 / doubleArea],
      [c1 / doubleArea, b1 / doubleArea, c2 / doubleArea, b2 / doubleArea, c3 / doubleArea, b3 / doubleArea]
    ];

    const u_elem = new Array(6).fill(0);
    for (let i = 0; i < 3; i++) {
      const nodeIndex = mesh.nodes.findIndex(n => n.id === elem.nodeIds[i]);
      if (nodeIndex >= 0) {
        u_elem[2 * i + 0] = globalDisplacements[nodeIndex * dofsPerNode + 0] || 0;
        u_elem[2 * i + 1] = globalDisplacements[nodeIndex * dofsPerNode + 1] || 0;
      }
    }

    let eps_xx = 0, eps_yy = 0, gam_xy = 0;
    for (let j = 0; j < 6; j++) {
      eps_xx += B[0][j] * u_elem[j];
      eps_yy += B[1][j] * u_elem[j];
      gam_xy += B[2][j] * u_elem[j];
    }

    return { xx: eps_xx, yy: eps_yy, xy: gam_xy };
  }

  /**
   * Calculates 3D strain tensor for a 8-node HEX_3D isoparametric element at (xi, eta, zeta).
   */
  public static calculate3DHexStrain(
    elem: MeshElement,
    globalDisplacements: number[],
    mesh: FEAMesh,
    xi: number = 0,
    eta: number = 0,
    zeta: number = 0,
    dofsPerNode: number = 3
  ): StrainTensor3D {
    const hexNodes = elem.nodeIds.map(nid => mesh.nodes.find(n => n.id === nid)).filter(Boolean) as MeshNode[];
    if (hexNodes.length !== 8) {
      return { xx: 0, yy: 0, zz: 0, xy: 0, yz: 0, xz: 0 };
    }

    const { B } = ShapeFunctionIsoparametricEngine.evaluateHex8(xi, eta, zeta, hexNodes);
    const u_elem = new Array(24).fill(0);
    for (let i = 0; i < 8; i++) {
      const nodeIndex = mesh.nodes.findIndex(n => n.id === elem.nodeIds[i]);
      if (nodeIndex >= 0) {
        u_elem[3 * i + 0] = globalDisplacements[nodeIndex * dofsPerNode + 0] || 0;
        u_elem[3 * i + 1] = globalDisplacements[nodeIndex * dofsPerNode + 1] || 0;
        u_elem[3 * i + 2] = globalDisplacements[nodeIndex * dofsPerNode + 2] || 0;
      }
    }

    const eps = [0, 0, 0, 0, 0, 0];
    for (let r = 0; r < 6; r++) {
      let sum = 0;
      for (let j = 0; j < 24; j++) {
        sum += B[r][j] * u_elem[j];
      }
      eps[r] = sum;
    }

    return { xx: eps[0], yy: eps[1], zz: eps[2], xy: eps[3], yz: eps[4], xz: eps[5] };
  }

  /**
   * Calculates 3D constant-strain tensor for a 4-node TET_3D tetrahedron.
   */
  public static calculate3DTetStrain(
    elem: MeshElement,
    globalDisplacements: number[],
    mesh: FEAMesh,
    dofsPerNode: number = 3
  ): StrainTensor3D {
    const tetNodes = elem.nodeIds.map(nid => mesh.nodes.find(n => n.id === nid)).filter(Boolean) as MeshNode[];
    if (tetNodes.length !== 4) {
      return { xx: 0, yy: 0, zz: 0, xy: 0, yz: 0, xz: 0 };
    }

    const [p0, p1, p2, p3] = tetNodes;
    const J = [
      [p1.x - p0.x, p1.y - p0.y, p1.z - p0.z],
      [p2.x - p0.x, p2.y - p0.y, p2.z - p0.z],
      [p3.x - p0.x, p3.y - p0.y, p3.z - p0.z]
    ];
    const detJ =
      J[0][0] * (J[1][1] * J[2][2] - J[1][2] * J[2][1]) -
      J[0][1] * (J[1][0] * J[2][2] - J[1][2] * J[2][0]) +
      J[0][2] * (J[1][0] * J[2][1] - J[1][1] * J[2][0]);

    if (detJ <= 1e-15) {
      throw new Error(`Degenerate TET_3D element (id=${elem.id}): Jacobian determinant detJ=${detJ} <= 0.`);
    }

    const invDet = 1.0 / detJ;
    const invJ = [
      [(J[1][1] * J[2][2] - J[1][2] * J[2][1]) * invDet, (J[0][2] * J[2][1] - J[0][1] * J[2][2]) * invDet, (J[0][1] * J[1][2] - J[0][2] * J[1][1]) * invDet],
      [(J[1][2] * J[2][0] - J[1][0] * J[2][2]) * invDet, (J[0][0] * J[2][2] - J[0][2] * J[2][0]) * invDet, (J[0][2] * J[1][0] - J[0][0] * J[1][2]) * invDet],
      [(J[1][0] * J[2][1] - J[1][1] * J[2][0]) * invDet, (J[0][1] * J[2][0] - J[0][0] * J[2][1]) * invDet, (J[0][0] * J[1][1] - J[0][1] * J[1][0]) * invDet]
    ];

    const dN = [
      [-invJ[0][0] - invJ[0][1] - invJ[0][2], -invJ[1][0] - invJ[1][1] - invJ[1][2], -invJ[2][0] - invJ[2][1] - invJ[2][2]],
      [invJ[0][0], invJ[1][0], invJ[2][0]],
      [invJ[0][1], invJ[1][1], invJ[2][1]],
      [invJ[0][2], invJ[1][2], invJ[2][2]]
    ];

    const B: number[][] = Array.from({ length: 6 }, () => new Array(12).fill(0));
    for (let i = 0; i < 4; i++) {
      B[0][3 * i + 0] = dN[i][0];
      B[1][3 * i + 1] = dN[i][1];
      B[2][3 * i + 2] = dN[i][2];
      B[3][3 * i + 0] = dN[i][1]; B[3][3 * i + 1] = dN[i][0];
      B[4][3 * i + 1] = dN[i][2]; B[4][3 * i + 2] = dN[i][1];
      B[5][3 * i + 0] = dN[i][2]; B[5][3 * i + 2] = dN[i][0];
    }

    const u_elem = new Array(12).fill(0);
    for (let i = 0; i < 4; i++) {
      const nodeIndex = mesh.nodes.findIndex(n => n.id === elem.nodeIds[i]);
      if (nodeIndex >= 0) {
        u_elem[3 * i + 0] = globalDisplacements[nodeIndex * dofsPerNode + 0] || 0;
        u_elem[3 * i + 1] = globalDisplacements[nodeIndex * dofsPerNode + 1] || 0;
        u_elem[3 * i + 2] = globalDisplacements[nodeIndex * dofsPerNode + 2] || 0;
      }
    }

    const eps = [0, 0, 0, 0, 0, 0];
    for (let r = 0; r < 6; r++) {
      let sum = 0;
      for (let j = 0; j < 12; j++) {
        sum += B[r][j] * u_elem[j];
      }
      eps[r] = sum;
    }

    return { xx: eps[0], yy: eps[1], zz: eps[2], xy: eps[3], yz: eps[4], xz: eps[5] };
  }
}
