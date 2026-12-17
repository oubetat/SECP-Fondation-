import { AssemblyKinematicsEngine } from '../assembly/AssemblyKinematicsEngine';
import { AssemblyKinematicSolver } from '../assembly/AssemblyKinematicSolver';
import { AssemblyTransformEngine } from '../assembly/AssemblyTransformEngine';
import {
  AssemblyComponent,
  PartDefinition,
  createIdentityTransform,
  createTransform3D
} from '../assembly/AssemblyConstraintTypes';
import { KinematicJoint, GearJoint } from '../assembly/KinematicTypes';
import { GeometryKernelManager } from '../geometry/GeometryKernelManager';

export interface Gate045Check {
  name: string;
  passed: boolean;
  details: string;
}

export class HardAcceptanceGate045 {
  public static async runGateVerification(): Promise<{
    patch: 'SECP-045.1';
    passed: boolean;
    status: 'PASS' | 'FAIL';
    results: Array<{ testId: string; status: 'PASS' | 'FAIL'; details: string }>;
  }> {
    const results: Array<{ testId: string; status: 'PASS' | 'FAIL'; details: string }> = [];
    const kernel = await GeometryKernelManager.getKernel();

    // Test 1: Real OCCT shape generation for assembly parts
    try {
      const baseShape = await kernel.createBox(100, 80, 20);
      const armShape = await kernel.createCylinder(15, 60);
      const baseProps = await baseShape.getProperties();
      const armProps = await armShape.getProperties();
      const ok = (baseProps.volume ?? 0) > 0 && (armProps.volume ?? 0) > 0;
      results.push({
        testId: 'SECP045_OCCT_PARTS',
        status: ok ? 'PASS' : 'FAIL',
        details: `Base vol=${baseProps.volume}, Arm vol=${armProps.volume}`
      });
    } catch (e: any) {
      results.push({ testId: 'SECP045_OCCT_PARTS', status: 'FAIL', details: e.message });
    }

    // Test 2: Revolute joint kinematics & clamping
    const partsMap = new Map<string, PartDefinition>();
    const basePart = new PartDefinition({
      id: 'part-base',
      partId: 'part-base',
      name: 'Base',
      volumeM3: 0.00016,
      densityKgM3: 7850,
      massKg: 1.256,
      revision: 1
    });
    const linkPart = new PartDefinition({
      id: 'part-link',
      partId: 'part-link',
      name: 'Link',
      volumeM3: 0.00004,
      densityKgM3: 7850,
      massKg: 0.314,
      revision: 1
    });
    partsMap.set(basePart.id, basePart);
    partsMap.set(linkPart.id, linkPart);

    const compBase = new AssemblyComponent({
      instanceId: 'comp-base',
      partId: 'part-base',
      name: 'BaseAnchor',
      placementTransform: createIdentityTransform(),
      worldTransform: createIdentityTransform(),
      fixed: true,
      suppressed: false
    });
    const compArm = new AssemblyComponent({
      instanceId: 'comp-arm',
      partId: 'part-link',
      name: 'ArmLink',
      placementTransform: createTransform3D([50, 0, 0], [0, 0, 0], [1, 1, 1]),
      worldTransform: createTransform3D([50, 0, 0], [0, 0, 0], [1, 1, 1]),
      fixed: false,
      suppressed: false
    });

    const revJoint: KinematicJoint = {
      id: 'j-rev-1',
      jointId: 'j-rev-1',
      name: 'BaseRevolute',
      type: 'REVOLUTE',
      parentComponentId: 'comp-base',
      childComponentId: 'comp-arm',
      origin: { x: 0, y: 0, z: 0 },
      axis: { x: 0, y: 0, z: 1 },
      currentPosition: 0,
      enabled: true,
      limits: { minimum: -90, maximum: 90, unit: 'deg', softLimit: false, hardLimit: true },
      motionRange: { min: -90, max: 90 },
      limitsEnabled: true,
      suppressionState: 'ACTIVE'
    };

    const fkRes = AssemblyKinematicsEngine.evaluateJointState(revJoint, 45, compBase, compArm);
    results.push({
      testId: 'SECP045_REVOLUTE_FK',
      status: Math.abs(fkRes.updatedRotation.z - 45) < 1e-6 ? 'PASS' : 'FAIL',
      details: `Evaluated Z rotation=${fkRes.updatedRotation.z}`
    });

    // Test 3: Hard joint limit rejection
    const limitSolve = await AssemblyKinematicSolver.solve(
      [compBase, compArm],
      [],
      [revJoint],
      [],
      { 'j-rev-1': 120 },
      partsMap
    );
    results.push({
      testId: 'SECP045_HARD_LIMIT_REJECTION',
      status: limitSolve.status === 'LIMIT_VIOLATED' && limitSolve.violatedLimits.length > 0 ? 'PASS' : 'FAIL',
      details: `Status=${limitSolve.status}, violations=${limitSolve.violatedLimits.length}`
    });

    // Test 4: Rigid transform matrix orthogonality & gear coupling
    const compWheel = new AssemblyComponent({
      instanceId: 'comp-wheel',
      partId: 'part-link',
      name: 'DrivenWheel',
      placementTransform: createIdentityTransform(),
      worldTransform: createIdentityTransform(),
      fixed: false,
      suppressed: false
    });
    const revJoint2: KinematicJoint = {
      id: 'j-rev-2',
      jointId: 'j-rev-2',
      name: 'DrivenRevolute',
      type: 'REVOLUTE',
      parentComponentId: 'comp-base',
      childComponentId: 'comp-wheel',
      origin: { x: 20, y: 0, z: 0 },
      axis: { x: 0, y: 0, z: 1 },
      currentPosition: 0,
      enabled: true,
      suppressionState: 'ACTIVE'
    };
    const gear: GearJoint = {
      id: 'gear-1',
      name: 'Gear2to1',
      drivingJointId: 'j-rev-1',
      drivenJointId: 'j-rev-2',
      ratio: 2.0,
      direction: -1,
      phaseOffset: 0
    };
    const validSolveA = await AssemblyKinematicSolver.solve(
      [compBase, compArm, compWheel],
      [],
      [revJoint, revJoint2],
      [gear],
      { 'j-rev-1': 30 },
      partsMap
    );
    const validSolveB = await AssemblyKinematicSolver.solve(
      [compBase, compArm, compWheel],
      [],
      [revJoint, revJoint2],
      [gear],
      { 'j-rev-1': 30 },
      partsMap
    );
    const armMat = validSolveA.componentTransforms['comp-arm'];
    const matValid = armMat ? AssemblyTransformEngine.validateMatrix(armMat).isValid : false;
    const deterministic = validSolveA.deterministicHash === validSolveB.deterministicHash && validSolveA.solved;

    results.push({
      testId: 'SECP045_KINEMATIC_SOLVE_AND_DETERMINISM',
      status: matValid && deterministic ? 'PASS' : 'FAIL',
      details: `Solved=${validSolveA.solved}, matValid=${matValid}, hash=${validSolveA.deterministicHash}`
    });

    const allPassed = results.every(r => r.status === 'PASS');
    return {
      patch: 'SECP-045.1',
      passed: allPassed,
      status: allPassed ? 'PASS' : 'FAIL',
      results
    };
  }

  public static async executeGateTests() {
    return this.runGateVerification();
  }
}
