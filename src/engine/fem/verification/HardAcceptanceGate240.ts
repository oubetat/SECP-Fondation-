/**
 * SECP Industrial OS — Engineering Truth Platform
 * PATCH-240 — FEM Verification Gate
 */

import { FemVerificationPipeline, PipelineExecutionReport } from './FemVerificationPipeline';
import { BRepSolid, BRepShell, BRepFace, BRepLoop } from '../../cad-kernel/topology/BRepTopology';
import { Surface } from '../../cad-kernel/geometry/GeometryContracts';
import { Orientation } from '../../cad-kernel/topology/TopologyContracts';
import { MeshVerificationEngine } from './MeshVerificationEngine';
import { FEMMesh } from '../mesh/FEMMesh';
import { BoundaryConditionEngine } from '../bc/BoundaryConditionEngine';

export interface GateTestResult {
  modelName: string;
  verdict: 'PASS' | 'FAIL';
  pipelineReport: PipelineExecutionReport;
  convergence?: ReturnType<typeof MeshVerificationEngine.calculateRichardsonExtrapolation>;
}

export interface GateReport {
  overallVerdict: 'PASS' | 'FAIL';
  totalModelsSolved: number;
  totalVerificationsPassed: number;
  testResults: GateTestResult[];
  gateEvidence: string;
  timestamp: string;
}

/**
 * HardAcceptanceGate240: Final authority for FEM verification.
 */
export class HardAcceptanceGate240 {
  public static runVerificationSuite(): GateReport {
    const testResults: GateTestResult[] = [];

    // Model A: Plate with Hole
    const plate = this.createModel('PLATE_01', 6, 1);
    const reportA = FemVerificationPipeline.execute(plate, 0.1, { youngModulus: 2.1e11, poissonRatio: 0.3, yieldStrength: 250e6 },
      (mesh, engine) => this.setupTensileLoad(mesh, engine, 10000));
    testResults.push({ modelName: 'Plate with Hole', verdict: reportA.success ? 'PASS' : 'FAIL', pipelineReport: reportA });

    // Model B: Generic Bracket
    const bracket = this.createModel('BRACKET_01', 6, 0);
    const reportB = FemVerificationPipeline.execute(bracket, 0.15, { youngModulus: 70e9, poissonRatio: 0.33, yieldStrength: 150e6 },
      (mesh, engine) => this.setupCantileverLoad(mesh, engine, 5000));
    testResults.push({ modelName: 'Generic Bracket', verdict: reportB.success ? 'PASS' : 'FAIL', pipelineReport: reportB });

    const totalPassed = testResults.filter(r => r.verdict === 'PASS').length;
    return {
      overallVerdict: totalPassed === testResults.length ? 'PASS' : 'FAIL',
      totalModelsSolved: testResults.length,
      totalVerificationsPassed: totalPassed,
      testResults,
      gateEvidence: `GATE_240_${Date.now()}`,
      timestamp: new Date().toISOString()
    };
  }

  private static setupTensileLoad(mesh: FEMMesh, engine: BoundaryConditionEngine, load: number) {
    const leftNodes = mesh.nodes.filter(n => n.x === 0).map(n => n.id);
    const rightNodes = mesh.nodes.filter(n => n.x > 0.9).map(n => n.id);
    const cs = engine.getRegistry().getDefaultCoordinateSystem();
    const now = Date.now();
    engine.getRegistry().registerBoundaryCondition({
      id: 'BC_F',
      name: 'Fixed',
      type: 'FIXED_SUPPORT',
      target: { type: 'NODE_SET', entityIds: leftNodes, nodeIds: leftNodes },
      dofValues: [
        { dof: 'UX', isPrescribed: true, value: 0 },
        { dof: 'UY', isPrescribed: true, value: 0 },
        { dof: 'UZ', isPrescribed: true, value: 0 }
      ],
      coordinateSystem: cs,
      loadCaseId: 'LC_01_STATIC',
      enabled: true,
      createdBy: 'HardAcceptanceGate240',
      revision: 1,
      timestamp: now,
      sourceGeometryHash: 'GATE_240_TENSILE',
      meshHash: mesh.meshHash || 'MESH_PLATE',
      status: 'VALID'
    });
    engine.getRegistry().registerBoundaryCondition({
      id: 'BC_L',
      name: 'Load',
      type: 'NODAL_FORCE',
      target: { type: 'NODE_SET', entityIds: rightNodes, nodeIds: rightNodes },
      forceValue: {
        fx: load,
        fy: 0,
        fz: 0,
        magnitude: Math.abs(load),
        direction: { x: load >= 0 ? 1 : -1, y: 0, z: 0 },
        units: 'N'
      },
      coordinateSystem: cs,
      loadCaseId: 'LC_01_STATIC',
      enabled: true,
      createdBy: 'HardAcceptanceGate240',
      revision: 1,
      timestamp: now,
      sourceGeometryHash: 'GATE_240_TENSILE',
      meshHash: mesh.meshHash || 'MESH_PLATE',
      status: 'VALID'
    });
  }

  private static setupCantileverLoad(mesh: FEMMesh, engine: BoundaryConditionEngine, load: number) {
    const bottomNodes = mesh.nodes.filter(n => n.z === 0).map(n => n.id);
    const topNodes = mesh.nodes.filter(n => n.z > 0.9).map(n => n.id);
    const cs = engine.getRegistry().getDefaultCoordinateSystem();
    const now = Date.now();
    engine.getRegistry().registerBoundaryCondition({
      id: 'BC_S',
      name: 'Support',
      type: 'FIXED_SUPPORT',
      target: { type: 'NODE_SET', entityIds: bottomNodes, nodeIds: bottomNodes },
      dofValues: [
        { dof: 'UX', isPrescribed: true, value: 0 },
        { dof: 'UY', isPrescribed: true, value: 0 },
        { dof: 'UZ', isPrescribed: true, value: 0 }
      ],
      coordinateSystem: cs,
      loadCaseId: 'LC_01_STATIC',
      enabled: true,
      createdBy: 'HardAcceptanceGate240',
      revision: 1,
      timestamp: now,
      sourceGeometryHash: 'GATE_240_CANTILEVER',
      meshHash: mesh.meshHash || 'MESH_BRACKET',
      status: 'VALID'
    });
    engine.getRegistry().registerBoundaryCondition({
      id: 'BC_P',
      name: 'Pressure',
      type: 'NODAL_FORCE',
      target: { type: 'NODE_SET', entityIds: topNodes, nodeIds: topNodes },
      forceValue: {
        fx: 0,
        fy: 0,
        fz: -load,
        magnitude: Math.abs(load),
        direction: { x: 0, y: 0, z: load >= 0 ? -1 : 1 },
        units: 'N'
      },
      coordinateSystem: cs,
      loadCaseId: 'LC_01_STATIC',
      enabled: true,
      createdBy: 'HardAcceptanceGate240',
      revision: 1,
      timestamp: now,
      sourceGeometryHash: 'GATE_240_CANTILEVER',
      meshHash: mesh.meshHash || 'MESH_BRACKET',
      status: 'VALID'
    });
  }

  private static createModel(id: string, f: number, s: number): BRepSolid {
    const shell = new BRepShell(`${id}_S`, []);
    const planarSurface: Surface = {
      type: 'PLANE',
      evaluate: (u: number, v: number) => ({ x: u, y: v, z: 0 }),
      domain: () => ({ uMin: 0, uMax: 1, vMin: 0, vMax: 1 })
    };
    for (let i = 0; i < f; i++) {
      shell.orientedFaces.push({
        face: new BRepFace(`${id}_F${i}`, planarSurface, new BRepLoop(`${id}_L${i}`, [])),
        orientation: Orientation.FORWARD
      });
    }
    const inners = [];
    for (let i = 0; i < s; i++) inners.push(new BRepShell(`${id}_I${i}`, []));
    return new BRepSolid(id, shell, inners);
  }
}
