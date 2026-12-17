/**
 * SECP CAD/CAE Platform - Patch Test Benchmark Engine
 * PATCH-234 — Global Stiffness Assembly
 *
 * Verifies element patch constant strain / stress transmission capability.
 */

import { FEMElement } from '../../mesh/FEMElement';
import { FEMNode } from '../../mesh/FEMNode';
import { MaterialConstitutiveLibrary } from '../../material/constitutive/MaterialConstitutiveLibrary';
import { GlobalStiffnessAssembler } from '../GlobalStiffnessAssembler';

export interface PatchTestResult {
  passed: boolean;
  maxStrainError: number;
  maxStressError: number;
  elementCount: number;
  dofCount: number;
}

export class PatchTestBenchmark {
  public static runPatchTest(): PatchTestResult {
    // Distorted 4-TRI constant-strain patch on [0,1]x[0,1] with eccentric internal node N5
    const nodes: FEMNode[] = [
      { id: 'N1', x: 0.0, y: 0.0, z: 0.0, boundaryTags: ['FIXED'], regionIds: ['R1'] },
      { id: 'N2', x: 1.0, y: 0.0, z: 0.0, boundaryTags: ['LOAD'], regionIds: ['R1'] },
      { id: 'N3', x: 1.0, y: 1.0, z: 0.0, boundaryTags: ['LOAD'], regionIds: ['R1'] },
      { id: 'N4', x: 0.0, y: 1.0, z: 0.0, boundaryTags: ['ROLLER'], regionIds: ['R1'] },
      { id: 'N5', x: 0.55, y: 0.45, z: 0.0, boundaryTags: [], regionIds: ['R1'] }
    ];

    const elements: FEMElement[] = [
      { id: 'E1', type: 'TRI', nodeIds: ['N1', 'N2', 'N5'], regionId: 'R1', materialId: 'MAT_STEEL_S355' },
      { id: 'E2', type: 'TRI', nodeIds: ['N2', 'N3', 'N5'], regionId: 'R1', materialId: 'MAT_STEEL_S355' },
      { id: 'E3', type: 'TRI', nodeIds: ['N3', 'N4', 'N5'], regionId: 'R1', materialId: 'MAT_STEEL_S355' },
      { id: 'E4', type: 'TRI', nodeIds: ['N4', 'N1', 'N5'], regionId: 'R1', materialId: 'MAT_STEEL_S355' }
    ];

    const assembler = new GlobalStiffnessAssembler();
    assembler.setMesh({
      id: 'MESH_PATCH_TEST',
      nodes,
      elements,
      boundaries: [],
      regions: [],
      timestamp: 0
    });

    // Pin N1 to prevent rigid-body translation/rotation; allow N4 to contract freely in Y (Poisson effect)
    assembler.setBoundaryCondition('N1', 'UX', 0.0);
    assembler.setBoundaryCondition('N1', 'UY', 0.0);
    assembler.setBoundaryCondition('N1', 'UZ', 0.0);

    assembler.setBoundaryCondition('N4', 'UX', 0.0);
    assembler.setBoundaryCondition('N4', 'UZ', 0.0);

    // Uniform uniaxial tensile traction along x=1 edge: total Fx = 2000 N over edge area L_y*t = 1.0 * 0.01 = 0.01 m^2
    assembler.addNodalLoad('N2', 'UX', 1000.0);
    assembler.addNodalLoad('N3', 'UX', 1000.0);

    const res = assembler.assembleAndSolve();
    const dofMgr = assembler.getDOFManager();
    const mat = MaterialConstitutiveLibrary.get('MAT_STEEL_S355')!;
    const E = mat.elastic.E ?? 210e9;
    const nu = mat.elastic.nu ?? 0.3;
    const thickness = 0.01;
    const exactSigXX = 2000.0 / (1.0 * thickness); // 200,000 Pa
    const exactEpsXX = exactSigXX / E;
    const exactEpsYY = -nu * exactSigXX / E;

    const factor = E / (1 - nu * nu);
    const C = [
      [factor, factor * nu, 0],
      [factor * nu, factor, 0],
      [0, 0, factor * (1 - nu) / 2]
    ];

    const nodesMap = new Map(nodes.map(n => [n.id, n]));
    let maxStrainError = 0;
    let maxStressError = 0;

    for (const elem of elements) {
      const n1 = nodesMap.get(elem.nodeIds[0])!;
      const n2 = nodesMap.get(elem.nodeIds[1])!;
      const n3 = nodesMap.get(elem.nodeIds[2])!;
      const doubleArea = (n2.x - n1.x) * (n3.y - n1.y) - (n3.x - n1.x) * (n2.y - n1.y);
      const b1 = n2.y - n3.y, b2 = n3.y - n1.y, b3 = n1.y - n2.y;
      const c1 = n3.x - n2.x, c2 = n1.x - n3.x, c3 = n2.x - n1.x;

      const B = [
        [b1 / doubleArea, 0, b2 / doubleArea, 0, b3 / doubleArea, 0],
        [0, c1 / doubleArea, 0, c2 / doubleArea, 0, c3 / doubleArea],
        [c1 / doubleArea, b1 / doubleArea, c2 / doubleArea, b2 / doubleArea, c3 / doubleArea, b3 / doubleArea]
      ];

      const uElem: number[] = [];
      for (const nid of elem.nodeIds) {
        const uxIdx = dofMgr.getGlobalDOFIndex(nid, 'UX');
        const uyIdx = dofMgr.getGlobalDOFIndex(nid, 'UY');
        uElem.push(uxIdx >= 0 ? (res.displacements[uxIdx] || 0) : 0);
        uElem.push(uyIdx >= 0 ? (res.displacements[uyIdx] || 0) : 0);
      }

      const eps = [0, 0, 0];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 6; c++) {
          eps[r] += B[r][c] * uElem[c];
        }
      }

      const sig = [0, 0, 0];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          sig[r] += C[r][c] * eps[c];
        }
      }

      const strainErr = Math.max(
        Math.abs(eps[0] - exactEpsXX) / exactEpsXX,
        Math.abs(eps[1] - exactEpsYY) / exactEpsXX,
        Math.abs(eps[2]) / exactEpsXX
      );
      const stressErr = Math.max(
        Math.abs(sig[0] - exactSigXX) / exactSigXX,
        Math.abs(sig[1]) / exactSigXX,
        Math.abs(sig[2]) / exactSigXX
      );
      if (strainErr > maxStrainError) maxStrainError = strainErr;
      if (stressErr > maxStressError) maxStressError = stressErr;
    }

    const passed =
      res.isSolvable &&
      res.diagnostics.matrixDiagnostics.isSymmetric &&
      Number.isFinite(maxStrainError) &&
      Number.isFinite(maxStressError) &&
      maxStrainError < 1e-8 &&
      maxStressError < 1e-8;

    return {
      passed,
      maxStrainError,
      maxStressError,
      elementCount: elements.length,
      dofCount: dofMgr.totalDOFs
    };
  }
}
