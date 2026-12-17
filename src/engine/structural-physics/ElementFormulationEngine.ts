import { MeshElement, MeshNode, MaterialProperties } from './StructuralPhysicsTypes';
import { MaterialModelEngine } from './MaterialModelEngine';
import { ConstitutiveMatrixEngine } from './ConstitutiveMatrixEngine';
import { GaussQuadratureEngine } from './GaussQuadratureEngine';
import { ShapeFunctionIsoparametricEngine } from './ShapeFunctionIsoparametricEngine';

export class ElementFormulationEngine {
  public static integrateElementK(): number[][] {
    return [[1, 0], [0, 1]];
  }

  /**
   * Formulates the local stiffness matrix for various element types.
   */
  public static formulateElementStiffness(
    elem: MeshElement,
    nodes: MeshNode[],
    materials?: Map<string, MaterialProperties>
  ): number[][] {
    if (elem.type === 'BAR_1D') {
      const n1 = nodes.find(n => n.id === elem.nodeIds[0]);
      const n2 = nodes.find(n => n.id === elem.nodeIds[1]);

      if (!n1 || !n2) return [[0, 0], [0, 0]];

      const dx = n2.x - n1.x;
      const dy = n2.y - n1.y;
      const dz = n2.z - n1.z;
      const L = Math.sqrt(dx * dx + dy * dy + dz * dz);
      
      const mat = materials?.get(elem.materialId) || MaterialModelEngine.getMaterial(elem.materialId);
      if (mat) {
        ConstitutiveMatrixEngine.validateMaterial(mat);
      }
      const E = mat ? mat.youngsModulus : 200e9; 
      const A = elem.crossSectionArea || 0.01;

      const k = (E * A) / L;

      // For 3D BAR_1D (truss element), we need to handle 3 DOFs per node [ux, uy, uz]
      // but for simple 1D axial:
      // However, GlobalAssemblyEngine expects dofsPerNode.
      // If dofsPerNode is 3:
      const dofsPerNode = 3;
      const size = 2 * dofsPerNode;
      const K = Array.from({ length: size }, () => Array(size).fill(0));

      const cosX = dx / L;
      const cosY = dy / L;
      const cosZ = dz / L;

      const lambda = [cosX, cosY, cosZ];

      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          // Axial component ONLY - True truss behavior
          const valAxial = k * lambda[i] * lambda[j];
          
          K[i][j] = valAxial;
          K[i + 3][j + 3] = valAxial;
          K[i][j + 3] = -valAxial;
          K[i + 3][j] = -valAxial;
        }
      }
      return K;
    }

    if (elem.type === 'QUAD_2D') {
      const quadNodes = elem.nodeIds.map(nid => nodes.find(n => n.id === nid)).filter(Boolean) as MeshNode[];
      if (quadNodes.length === 4) {
        const mat = materials?.get(elem.materialId) || MaterialModelEngine.getMaterial(elem.materialId);
        const D = ConstitutiveMatrixEngine.getPlaneStressMatrix(mat);
        const thickness = elem.thickness || 1.0;
        const K = Array.from({ length: 8 }, () => Array(8).fill(0));

        // Standard 2x2 full Gauss-Legendre quadrature over isoparametric QUAD4
        const gauss2x2 = GaussQuadratureEngine.getQuadPoints(2);

        for (const pt of gauss2x2) {
          const { detJ, B } = ShapeFunctionIsoparametricEngine.evaluateQuad4(pt.xi, pt.eta, quadNodes);
          const factor = detJ * pt.weight * thickness;
          for (let i = 0; i < 8; i++) {
            for (let j = 0; j < 8; j++) {
              let s = 0;
              for (let r = 0; r < 3; r++) {
                for (let k = 0; k < 3; k++) {
                  s += B[r][i] * D[r][k] * B[k][j];
                }
              }
              K[i][j] += s * factor;
            }
          }
        }
        return K;
      }
    }

    if (elem.type === 'HEX_3D') {
      const hexNodes = elem.nodeIds.map(nid => nodes.find(n => n.id === nid)).filter(Boolean) as MeshNode[];
      if (hexNodes.length === 8) {
        const mat = materials?.get(elem.materialId) || MaterialModelEngine.getMaterial(elem.materialId);
        const D = ConstitutiveMatrixEngine.getIsotropic3DMatrix(mat);
        const K = Array.from({ length: 24 }, () => Array(24).fill(0));
        const gauss2x2x2 = GaussQuadratureEngine.getHexPoints(2);

        for (const pt of gauss2x2x2) {
          const { detJ, B } = ShapeFunctionIsoparametricEngine.evaluateHex8(pt.xi, pt.eta, pt.zeta, hexNodes);
          const factor = detJ * pt.weight;
          for (let i = 0; i < 24; i++) {
            for (let j = 0; j < 24; j++) {
              let s = 0;
              for (let r = 0; r < 6; r++) {
                for (let k = 0; k < 6; k++) {
                  s += B[r][i] * D[r][k] * B[k][j];
                }
              }
              K[i][j] += s * factor;
            }
          }
        }
        return K;
      }
    }

    if (elem.type === 'TRI_2D') {
      const triNodes = elem.nodeIds.map(nid => nodes.find(n => n.id === nid)).filter(Boolean) as MeshNode[];
      if (triNodes.length === 3) {
        const mat = materials?.get(elem.materialId) || MaterialModelEngine.getMaterial(elem.materialId);
        const D = ConstitutiveMatrixEngine.getPlaneStressMatrix(mat);
        const thickness = elem.thickness || 1.0;
        const [n1, n2, n3] = triNodes;
        const doubleArea = (n2.x - n1.x) * (n3.y - n1.y) - (n3.x - n1.x) * (n2.y - n1.y);
        const area = doubleArea / 2.0;
        if (area <= 1e-15) {
          throw new Error(`Invalid TRI_2D Element: area=${area} <= 0.`);
        }
        const b1 = n2.y - n3.y, b2 = n3.y - n1.y, b3 = n1.y - n2.y;
        const c1 = n3.x - n2.x, c2 = n1.x - n3.x, c3 = n2.x - n1.x;
        const B = [
          [b1 / doubleArea, 0, b2 / doubleArea, 0, b3 / doubleArea, 0],
          [0, c1 / doubleArea, 0, c2 / doubleArea, 0, c3 / doubleArea],
          [c1 / doubleArea, b1 / doubleArea, c2 / doubleArea, b2 / doubleArea, c3 / doubleArea, b3 / doubleArea]
        ];
        const K = Array.from({ length: 6 }, () => Array(6).fill(0));
        for (let i = 0; i < 6; i++) {
          for (let j = 0; j < 6; j++) {
            let s = 0;
            for (let r = 0; r < 3; r++) {
              for (let k = 0; k < 3; k++) {
                s += B[r][i] * D[r][k] * B[k][j];
              }
            }
            K[i][j] = s * area * thickness;
          }
        }
        return K;
      }
    }

    if (elem.type === 'TET_3D') {
      const tetNodes = elem.nodeIds.map(nid => nodes.find(n => n.id === nid)).filter(Boolean) as MeshNode[];
      if (tetNodes.length === 4) {
        const mat = materials?.get(elem.materialId) || MaterialModelEngine.getMaterial(elem.materialId);
        const D = ConstitutiveMatrixEngine.getIsotropic3DMatrix(mat);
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
        const vol = detJ / 6.0;
        if (vol <= 1e-15) {
          throw new Error(`Invalid TET_3D Element: volume=${vol} <= 0.`);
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
        const B: number[][] = Array.from({ length: 6 }, () => Array(12).fill(0));
        for (let i = 0; i < 4; i++) {
          B[0][3 * i + 0] = dN[i][0];
          B[1][3 * i + 1] = dN[i][1];
          B[2][3 * i + 2] = dN[i][2];
          B[3][3 * i + 0] = dN[i][1]; B[3][3 * i + 1] = dN[i][0];
          B[4][3 * i + 1] = dN[i][2]; B[4][3 * i + 2] = dN[i][1];
          B[5][3 * i + 0] = dN[i][2]; B[5][3 * i + 2] = dN[i][0];
        }
        const K = Array.from({ length: 12 }, () => Array(12).fill(0));
        for (let i = 0; i < 12; i++) {
          for (let j = 0; j < 12; j++) {
            let s = 0;
            for (let r = 0; r < 6; r++) {
              for (let k = 0; k < 6; k++) {
                s += B[r][i] * D[r][k] * B[k][j];
              }
            }
            K[i][j] = s * vol;
          }
        }
        return K;
      }
    }

    throw new Error(`Unsupported or malformed element '${elem.type}' (id=${elem.id})`);
  }
}
