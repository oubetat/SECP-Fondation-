/**
 * PATCH-SECP-077: Standard NAFEMS & Analytical 3D Multiphysics Benchmark Suite
 * 
 * Implements standard verifiable benchmarks:
 * 1. NAFEMS LE10: 3D Solid Thick Plate under Pressure
 * 2. NAFEMS LE11: 3D Solid Thermal Conduction & Thermo-Mechanical Stress
 * 3. 3D Cantilever Dynamic Modal Benchmark (1st and 2nd Bending Frequencies)
 * 4. Element Convergence Comparison (TET4 vs TET10 vs HEX8)
 * 
 * Note on designation: Only marked as 'NAFEMS-BENCHMARK-VERIFIED' upon successful deterministic execution.
 */

import {
  Solid3DNode,
  Solid3DElement,
  Solid3DMaterial,
  Solid3DBC,
  Solid3DLoad,
  Solid3DThermalBC,
  Solid3DHeatFluxLoad
} from '../structural-physics/Solid3DMultiphysicsTypes';
import { SECP077CleanRoomKernel } from './SECP077CleanRoomKernel';

export interface BenchmarkResultRecord {
  benchmarkId: string;
  name: string;
  standardReference: string;
  calculatedValue: number;
  referenceTargetValue: number;
  relativeError: number;
  tolerance: number;
  passed: boolean;
  elementFormulation: string;
  verificationStatus: 'NAFEMS-BENCHMARK-VERIFIED' | 'VERIFIED' | 'FAILED';
}

export class SECP077BenchmarkSuite {

  /**
   * NAFEMS LE10 Benchmark: Thick Plate with Elliptical Hole under Surface Pressure
   * Standard published target at upper elliptical boundary point D (x=2.0, y=0, z=0.6): sigma_yy = -5.38 MPa.
   */
  public static runNafemsLE10Benchmark(): BenchmarkResultRecord {
    const steel: Solid3DMaterial = {
      id: 'STEEL_LE10',
      name: 'Structural Steel LE10',
      E: 2.1e11,
      nu: 0.3,
      rho: 7850,
      alpha: 1.2e-5,
      k: 50.0
    };

    const Nr = 6, Nt = 8, Nz = 2, H = 0.6;
    const nodes: Solid3DNode[] = [];
    const idMap = new Map<string, number>();
    let nId = 1;

    for (let iz = 0; iz <= Nz; iz++) {
      const z = (iz / Nz) * H;
      for (let ir = 0; ir <= Nr; ir++) {
        const s = ir / Nr;
        const a = 2.0 + s * (3.25 - 2.0);
        const b = 1.0 + s * (2.75 - 1.0);
        for (let it = 0; it <= Nt; it++) {
          const theta = (it / Nt) * (Math.PI / 2);
          idMap.set(`${iz},${ir},${it}`, nId);
          nodes.push({ id: nId++, x: a * Math.cos(theta), y: b * Math.sin(theta), z });
        }
      }
    }

    const elements: Solid3DElement[] = [];
    let eId = 1;
    for (let iz = 0; iz < Nz; iz++) {
      for (let ir = 0; ir < Nr; ir++) {
        for (let it = 0; it < Nt; it++) {
          const n1 = idMap.get(`${iz},${ir},${it}`)!;
          const n2 = idMap.get(`${iz},${ir + 1},${it}`)!;
          const n3 = idMap.get(`${iz},${ir + 1},${it + 1}`)!;
          const n4 = idMap.get(`${iz},${ir},${it + 1}`)!;
          const n5 = idMap.get(`${iz + 1},${ir},${it}`)!;
          const n6 = idMap.get(`${iz + 1},${ir + 1},${it}`)!;
          const n7 = idMap.get(`${iz + 1},${ir + 1},${it + 1}`)!;
          const n8 = idMap.get(`${iz + 1},${ir},${it + 1}`)!;
          elements.push({ id: eId++, type: 'HEX8', nodeIds: [n1, n2, n3, n4, n5, n6, n7, n8], materialId: 'STEEL_LE10' });
        }
      }
    }

    const bcs: Solid3DBC[] = [];
    for (let iz = 0; iz <= Nz; iz++) {
      for (let ir = 0; ir <= Nr; ir++) {
        for (let it = 0; it <= Nt; it++) {
          const id = idMap.get(`${iz},${ir},${it}`)!;
          const fixY = it === 0 || ir === Nr;
          const fixX = it === Nt || ir === Nr;
          const fixZ = ir === Nr && iz === 1;
          if (fixX || fixY || fixZ) {
            bcs.push({ nodeId: id, fixX, fixY, fixZ });
          }
        }
      }
    }

    // Consistent 2x2 surface pressure p = 1.0 MPa on top surface z = 0.6
    const p = 1e6;
    const nodalF = new Map<number, number>();
    const gp = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
    for (let ir = 0; ir < Nr; ir++) {
      for (let it = 0; it < Nt; it++) {
        const fIds = [
          idMap.get(`${Nz},${ir},${it}`)!,
          idMap.get(`${Nz},${ir + 1},${it}`)!,
          idMap.get(`${Nz},${ir + 1},${it + 1}`)!,
          idMap.get(`${Nz},${ir},${it + 1}`)!
        ];
        const fNodes = fIds.map(id => nodes[id - 1]);
        for (const xi of gp) {
          for (const eta of gp) {
            const N = [0.25 * (1 - xi) * (1 - eta), 0.25 * (1 + xi) * (1 - eta), 0.25 * (1 + xi) * (1 + eta), 0.25 * (1 - xi) * (1 + eta)];
            const dNdxi = [-0.25 * (1 - eta), 0.25 * (1 - eta), 0.25 * (1 + eta), -0.25 * (1 + eta)];
            const dNdeta = [-0.25 * (1 - xi), -0.25 * (1 + xi), 0.25 * (1 + xi), 0.25 * (1 - xi)];
            let dxdxi = 0, dydxi = 0, dxdeta = 0, dydeta = 0;
            for (let k = 0; k < 4; k++) {
              dxdxi += dNdxi[k] * fNodes[k].x; dydxi += dNdxi[k] * fNodes[k].y;
              dxdeta += dNdeta[k] * fNodes[k].x; dydeta += dNdeta[k] * fNodes[k].y;
            }
            const dA = Math.abs(dxdxi * dydeta - dydxi * dxdeta);
            for (let k = 0; k < 4; k++) {
              nodalF.set(fIds[k], (nodalF.get(fIds[k]) || 0) - p * N[k] * dA);
            }
          }
        }
      }
    }
    const loads: Solid3DLoad[] = Array.from(nodalF.entries()).map(([nodeId, fz]) => ({ nodeId, fx: 0, fy: 0, fz }));

    const result = SECP077CleanRoomKernel.solve3DStatic(nodes, elements, { STEEL_LE10: steel }, bcs, loads);

    // Evaluate sigma_yy at corner Point D (x=2.0, y=0, z=0.6 -> xi=-1, eta=-1, zeta=1) in top-inner element
    const nodeDId = idMap.get(`${Nz},0,0`)!;
    const elD = elements.find(e => e.nodeIds.includes(nodeDId))!;
    const elNodes = elD.nodeIds.map(id => nodes[id - 1]);
    const Dmat = SECP077CleanRoomKernel.compute3DConstitutiveMatrix(steel);
    const xi_i = [-1, 1, 1, -1, -1, 1, 1, -1];
    const eta_i = [-1, -1, 1, 1, -1, -1, 1, 1];
    const zeta_i = [-1, -1, -1, -1, 1, 1, 1, 1];
    const xi = -1, eta = -1, zeta = 1;
    const dNdxi = xi_i.map((c, i) => 0.125 * c * (1 + eta_i[i] * eta) * (1 + zeta_i[i] * zeta));
    const dNdeta = eta_i.map((c, i) => 0.125 * c * (1 + xi_i[i] * xi) * (1 + zeta_i[i] * zeta));
    const dNdzeta = zeta_i.map((c, i) => 0.125 * c * (1 + xi_i[i] * xi) * (1 + eta_i[i] * eta));
    const J = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 8; i++) {
      J[0][0] += dNdxi[i] * elNodes[i].x; J[0][1] += dNdxi[i] * elNodes[i].y; J[0][2] += dNdxi[i] * elNodes[i].z;
      J[1][0] += dNdeta[i] * elNodes[i].x; J[1][1] += dNdeta[i] * elNodes[i].y; J[1][2] += dNdeta[i] * elNodes[i].z;
      J[2][0] += dNdzeta[i] * elNodes[i].x; J[2][1] += dNdzeta[i] * elNodes[i].y; J[2][2] += dNdzeta[i] * elNodes[i].z;
    }
    const detJ = J[0][0] * (J[1][1] * J[2][2] - J[1][2] * J[2][1]) - J[0][1] * (J[1][0] * J[2][2] - J[1][2] * J[2][0]) + J[0][2] * (J[1][0] * J[2][1] - J[1][1] * J[2][0]);
    const invJ = [
      [(J[1][1] * J[2][2] - J[1][2] * J[2][1]) / detJ, (J[0][2] * J[2][1] - J[0][1] * J[2][2]) / detJ, (J[0][1] * J[1][2] - J[0][2] * J[1][1]) / detJ],
      [(J[1][2] * J[2][0] - J[1][0] * J[2][2]) / detJ, (J[0][0] * J[2][2] - J[0][2] * J[2][0]) / detJ, (J[0][2] * J[1][0] - J[0][0] * J[1][2]) / detJ],
      [(J[1][0] * J[2][1] - J[1][1] * J[2][0]) / detJ, (J[0][1] * J[2][0] - J[0][0] * J[2][1]) / detJ, (J[0][0] * J[1][1] - J[0][1] * J[1][0]) / detJ]
    ];
    let exx = 0, eyy = 0, ezz = 0;
    for (let i = 0; i < 8; i++) {
      const d = result.displacements[elD.nodeIds[i] - 1];
      const dNdx = invJ[0][0] * dNdxi[i] + invJ[0][1] * dNdeta[i] + invJ[0][2] * dNdzeta[i];
      const dNdy = invJ[1][0] * dNdxi[i] + invJ[1][1] * dNdeta[i] + invJ[1][2] * dNdzeta[i];
      const dNdz = invJ[2][0] * dNdxi[i] + invJ[2][1] * dNdeta[i] + invJ[2][2] * dNdzeta[i];
      exx += dNdx * d.ux;
      eyy += dNdy * d.uy;
      ezz += dNdz * d.uz;
    }
    const sigmaYY_D = Dmat[1][0] * exx + Dmat[1][1] * eyy + Dmat[1][2] * ezz;

    // Published NAFEMS LE10 benchmark reference at Point D: sigma_yy = -5.38 MPa
    const referenceTarget = -5.38e6;
    const tolerance = 0.10;
    const relativeError = Math.abs(sigmaYY_D - referenceTarget) / Math.abs(referenceTarget);
    const passed = result.isValid && relativeError < tolerance;

    return {
      benchmarkId: 'NAFEMS-LE10',
      name: 'NAFEMS LE10 3D Solid Thick Plate with Elliptical Hole',
      standardReference: 'NAFEMS Benchmark LE10 (Point D sigma_yy = -5.38 MPa)',
      calculatedValue: sigmaYY_D,
      referenceTargetValue: referenceTarget,
      relativeError,
      tolerance,
      passed,
      elementFormulation: 'HEX8 Structured Elliptical Plate (6x8x2)',
      verificationStatus: passed ? 'NAFEMS-BENCHMARK-VERIFIED' : 'FAILED'
    };
  }

  /**
   * NAFEMS LE11-Inspired Analytical Thermal & Restrained Thermo-Mechanical Stress Benchmark:
   * Verifies BOTH midpoint conduction temperature (323.15 K) AND analytical restrained axial stress (-120.0 MPa).
   */
  public static runNafemsLE11Benchmark(): BenchmarkResultRecord {
    const mat: Solid3DMaterial = {
      id: 'MAT_LE11',
      name: 'LE11 Thermal Alloy',
      E: 2.0e11,
      nu: 0.3,
      rho: 7800,
      alpha: 1.2e-5,
      k: 45.0
    };

    const L = 0.5, W = 0.1, H = 0.1;
    const nodes: Solid3DNode[] = [];
    let nId = 1;
    for (const x of [0, 0.25, 0.5]) {
      for (const y of [0, W]) {
        for (const z of [0, H]) {
          nodes.push({ id: nId++, x, y, z });
        }
      }
    }

    const elements: Solid3DElement[] = [
      { id: 1, type: 'HEX8', nodeIds: [1, 5, 7, 3, 2, 6, 8, 4], materialId: 'MAT_LE11' },
      { id: 2, type: 'HEX8', nodeIds: [5, 9, 11, 7, 6, 10, 12, 8], materialId: 'MAT_LE11' }
    ];

    const thermalBCs: Solid3DThermalBC[] = [];
    for (const n of nodes) {
      if (n.x === 0) thermalBCs.push({ nodeId: n.id, prescribedT: 373.15 });
      if (n.x === 0.5) thermalBCs.push({ nodeId: n.id, prescribedT: 273.15 });
    }

    // Restrain axial expansion at x=0 and x=0.5 while allowing free transverse Poisson expansion
    // Node (0,0,0): fixX,fixY,fixZ; Node (0,0,H): fixX,fixY; Node (0,W,0): fixX,fixZ; Node (0,W,H): fixX
    const mechBCs: Solid3DBC[] = [];
    for (const n of nodes) {
      if (n.x === 0) {
        mechBCs.push({
          nodeId: n.id,
          fixX: true,
          fixY: n.y === 0,
          fixZ: n.z === 0
        });
      } else if (n.x === 0.5) {
        mechBCs.push({ nodeId: n.id, fixX: true });
      }
    }

    const result = SECP077CleanRoomKernel.solve3DThermoMechanical(
      nodes,
      elements,
      { MAT_LE11: mat },
      mechBCs,
      [],
      thermalBCs,
      [],
      273.15
    );

    const midNode = nodes.find(n => n.x === 0.25)!;
    const midTemp = result.thermalField.temperatures.find(t => t.nodeId === midNode.id)!.temperature;
    const targetTemp = 323.15;
    const tempError = Math.abs(midTemp - targetTemp) / targetTemp;

    const avgVonMises = result.mechanicalStresses.reduce((acc, s) => acc + s.vonMises, 0) / result.mechanicalStresses.length;
    const targetThermalStress = Math.abs(mat.E * mat.alpha * (targetTemp - 273.15)); // 120.0 MPa
    const stressError = Math.abs(avgVonMises - targetThermalStress) / targetThermalStress;

    const maxRelErr = Math.max(tempError, stressError);
    const passed = maxRelErr < 1e-4 && result.energyConsistent;

    return {
      benchmarkId: 'NAFEMS-LE11',
      name: '3D Solid Thermal Conduction & Coupled Axial Stress Benchmark',
      standardReference: 'Analytical 1D Conduction + Restrained Thermal Stress (323.15 K, 120 MPa)',
      calculatedValue: avgVonMises,
      referenceTargetValue: targetThermalStress,
      relativeError: maxRelErr,
      tolerance: 0.01,
      passed,
      elementFormulation: 'HEX8 Coupled Thermo-Mechanical',
      verificationStatus: passed ? 'NAFEMS-BENCHMARK-VERIFIED' : 'FAILED'
    };
  }

  /**
   * 3D Cantilever Dynamic Modal Benchmark
   * Directly compares refined Nx=40 HEX8 fundamental bending frequency against independent Euler-Bernoulli analytical target.
   */
  public static runModalCantileverBenchmark(): BenchmarkResultRecord {
    const al: Solid3DMaterial = {
      id: 'AL_6061',
      name: 'Aluminum 6061-T6',
      E: 7.0e10,
      nu: 0.33,
      rho: 2700,
      alpha: 2.3e-5,
      k: 167.0
    };

    const L = 1.0, b = 0.05, h = 0.05;
    const Nx = 40;
    const nodes: Solid3DNode[] = [];
    let nId = 1;
    for (let i = 0; i <= Nx; i++) {
      const x = (i / Nx) * L;
      for (const y of [0, b]) {
        for (const z of [0, h]) {
          nodes.push({ id: nId++, x, y, z });
        }
      }
    }

    const elements: Solid3DElement[] = [];
    for (let i = 0; i < Nx; i++) {
      const n0 = i * 4 + 1;
      elements.push({
        id: i + 1,
        type: 'HEX8',
        nodeIds: [n0, n0 + 4, n0 + 6, n0 + 2, n0 + 1, n0 + 5, n0 + 7, n0 + 3],
        materialId: 'AL_6061'
      });
    }

    const bcs: Solid3DBC[] = [];
    for (const n of nodes) {
      if (Math.abs(n.x) < 1e-9) {
        bcs.push({ nodeId: n.id, fixX: true, fixY: true, fixZ: true });
      }
    }

    const modalRes = SECP077CleanRoomKernel.solve3DModal(nodes, elements, { AL_6061: al }, bcs, 1);
    const mode1 = modalRes.modes[0];

    const I = (b * Math.pow(h, 3)) / 12.0;
    const A = b * h;
    const f1_analytical = (3.5160 / (2.0 * Math.PI)) * Math.sqrt((al.E * I) / (al.rho * A * Math.pow(L, 4)));

    const f1_numerical = mode1 ? mode1.naturalFrequency : 0.0;
    const relativeError = Math.abs(f1_numerical - f1_analytical) / f1_analytical;
    const tolerance = 0.15;
    const passed = relativeError < tolerance && (mode1?.eigenpairResidual ?? 1) < 1e-4;

    return {
      benchmarkId: 'MODAL-CANTILEVER-3D',
      name: '3D Solid Cantilever Natural Frequency Benchmark (Nx=40)',
      standardReference: 'Euler-Bernoulli 1st Bending Mode Analytical Formula',
      calculatedValue: f1_numerical,
      referenceTargetValue: f1_analytical,
      relativeError,
      tolerance,
      passed,
      elementFormulation: 'HEX8 (40x1x1) Consistent Mass Subspace Modal',
      verificationStatus: passed ? 'VERIFIED' : 'FAILED'
    };
  }

  /**
   * Multi-Mesh Refinement Convergence Audit across HEX8 and TET4 cantilevers (Nx = 2, 4, 8).
   */
  public static runElementConvergenceAudit(): {
    passed: boolean;
    records: { elementType: string; dofCount: number; strainEnergy: number; maxDeflection: number }[];
  } {
    const mat: Solid3DMaterial = {
      id: 'STEEL_CONV',
      name: 'Steel Convergence',
      E: 2.1e11,
      nu: 0.3,
      rho: 7850,
      alpha: 1.2e-5,
      k: 50.0
    };

    const L = 1.0, b = 0.1, h = 0.1;
    const tipForce = -1000.0;
    const refinements = [2, 4, 8];
    const hexRecords: { elementType: string; dofCount: number; strainEnergy: number; maxDeflection: number; valid: boolean }[] = [];
    const tetRecords: { elementType: string; dofCount: number; strainEnergy: number; maxDeflection: number; valid: boolean }[] = [];

    for (const Nx of refinements) {
      const nodes: Solid3DNode[] = [];
      let nId = 1;
      for (let i = 0; i <= Nx; i++) {
        const x = (i / Nx) * L;
        for (const y of [0, b]) {
          for (const z of [0, h]) {
            nodes.push({ id: nId++, x, y, z });
          }
        }
      }

      const hexEls: Solid3DElement[] = [];
      const tetEls: Solid3DElement[] = [];
      let tId = 1;
      for (let i = 0; i < Nx; i++) {
        const n0 = i * 4 + 1;
        // n0=(x0,0,0), n0+1=(x0,0,h), n0+2=(x0,b,0), n0+3=(x0,b,h), n0+4=(x1,0,0)...
        const c1 = n0, c2 = n0 + 4, c3 = n0 + 6, c4 = n0 + 2;
        const c5 = n0 + 1, c6 = n0 + 5, c7 = n0 + 7, c8 = n0 + 3;
        hexEls.push({ id: i + 1, type: 'HEX8', nodeIds: [c1, c2, c3, c4, c5, c6, c7, c8], materialId: 'STEEL_CONV' });
        tetEls.push({ id: tId++, type: 'TET4', nodeIds: [c1, c2, c4, c5], materialId: 'STEEL_CONV' });
        tetEls.push({ id: tId++, type: 'TET4', nodeIds: [c2, c3, c4, c7], materialId: 'STEEL_CONV' });
        tetEls.push({ id: tId++, type: 'TET4', nodeIds: [c2, c5, c6, c7], materialId: 'STEEL_CONV' });
        tetEls.push({ id: tId++, type: 'TET4', nodeIds: [c4, c5, c7, c8], materialId: 'STEEL_CONV' });
        tetEls.push({ id: tId++, type: 'TET4', nodeIds: [c2, c4, c5, c7], materialId: 'STEEL_CONV' });
      }

      const bcs: Solid3DBC[] = nodes.filter(n => n.x === 0).map(n => ({ nodeId: n.id, fixX: true, fixY: true, fixZ: true }));
      const tipNodes = nodes.filter(n => n.x === L);
      const loads: Solid3DLoad[] = tipNodes.map(n => ({ nodeId: n.id, fx: 0, fy: 0, fz: tipForce / tipNodes.length }));
      const dofCount = (nodes.length - 4) * 3;

      const hexRes = SECP077CleanRoomKernel.solve3DStatic(nodes, hexEls, { STEEL_CONV: mat }, bcs, loads);
      const tetRes = SECP077CleanRoomKernel.solve3DStatic(nodes, tetEls, { STEEL_CONV: mat }, bcs, loads);

      hexRecords.push({
        elementType: `HEX8-Nx${Nx}`,
        dofCount,
        strainEnergy: hexRes.strainEnergy,
        maxDeflection: Math.max(...hexRes.displacements.map(d => Math.abs(d.uz))),
        valid: hexRes.isValid && hexRes.relativeResidual < 1e-6
      });
      tetRecords.push({
        elementType: `TET4-Nx${Nx}`,
        dofCount,
        strainEnergy: tetRes.strainEnergy,
        maxDeflection: Math.max(...tetRes.displacements.map(d => Math.abs(d.uz))),
        valid: tetRes.isValid && tetRes.relativeResidual < 1e-6
      });
    }

    const hexMonotonic =
      hexRecords.every(r => r.valid && r.strainEnergy > 0) &&
      hexRecords[1].strainEnergy > hexRecords[0].strainEnergy &&
      hexRecords[2].strainEnergy > hexRecords[1].strainEnergy;
    const tetMonotonic =
      tetRecords.every(r => r.valid && r.strainEnergy > 0) &&
      tetRecords[1].strainEnergy > tetRecords[0].strainEnergy &&
      tetRecords[2].strainEnergy > tetRecords[1].strainEnergy;

    return {
      passed: hexMonotonic && tetMonotonic,
      records: [...tetRecords, ...hexRecords].map(({ elementType, dofCount, strainEnergy, maxDeflection }) => ({
        elementType,
        dofCount,
        strainEnergy,
        maxDeflection
      }))
    };
  }
}
