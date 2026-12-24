import { FiveAxisToolpathGenerator, FiveAxisGeneratorConfig } from './FiveAxisToolpathGenerator';
import { FiveAxisToolpathValidator } from './FiveAxisToolpathValidator';
import {
  CAMVerdictType,
  DriveCurveType,
  DriveSurfaceType,
  FiveAxisDriveCurve,
  FiveAxisDriveSurface,
  FiveAxisStrategy,
  OrientationInterpolation,
  StockModel,
  TolerancePolicy,
  ToolOrientationPolicyType
} from './types';
import { MachineLibrary } from '../kinematics/MachineLibrary';
import { CoordinateFrameGraph } from '../kinematics/CoordinateFrameGraph';
import { ManufacturingToolType, ToolAssembly, ToolDefinition, ToolLibraryStatus } from '../toolLibrary/types';

export interface AdversarialReport {
  passed: boolean;
  passedChecks: number;
  totalChecks: number;
}

export class FiveAxisAdversarialSuite {
  public static runSuite(): AdversarialReport {
    let passedChecks = 0;
    const totalChecks = 6;

    try {
      const machineLib = new MachineLibrary();
      const machine = machineLib.getMachine('HERMLE_C32');
      if (!machine) return { passed: false, passedChecks: 0, totalChecks };

      const tolerancePolicy: TolerancePolicy = {
        chordalTolerance: 0.01,
        geometricTolerance: 0.01,
        surfaceTolerance: 0.01,
        boundaryTolerance: 0.01
      };

      const tool: ToolDefinition = {
        toolId: 'ADV_EM_10',
        toolRevision: 1,
        toolType: ManufacturingToolType.END_MILL,
        manufacturer: 'SECP',
        manufacturerPartNumber: 'ADV-10',
        catalogNumber: 'ADV-10',
        toolName: '10mm Solid Carbide',
        description: 'Endmill',
        standard: 'DIN',
        status: ToolLibraryStatus.ACTIVE,
        geometry: { cuttingDiameter: 10, cuttingLength: 25, overallLength: 75, shankDiameter: 10, shankLength: 50 },
        material: 'CARBIDE' as any,
        coating: 'TIALN' as any,
        cuttingEdges: [],
        maximumRPM: 15000,
        coolantCompatibility: [],
        operationCompatibility: {},
        materialsCuttingRules: [],
        provenance: { source: 'ADV', sourceType: 'TEST', manufacturer: 'SECP', catalogRevision: 1, importTimestamp: '' },
        fingerprint: 'ADV-TOOL-FGP'
      };

      const assembly: ToolAssembly = {
        assemblyId: 'ADV_ASSY_10',
        toolId: tool.toolId,
        stickoutLength: 40,
        gaugeLength: 80,
        effectiveReach: 35,
        maximumReach: 40,
        recommendedReach: 30,
        envelope: { radialEnvelope: 10, axialEnvelope: 80, holderEnvelope: 25, cuttingEnvelope: 10, assemblyEnvelope: 25 },
        fingerprint: 'ADV-ASSY-FGP'
      };

      const stock: StockModel = {
        stockId: 'ADV_STOCK',
        stockRevision: 1,
        type: 'BLOCK' as any,
        dimensions: { x: 100, y: 100, z: 40 },
        origin: { x: 0, y: 0, z: 0 },
        geometryFingerprint: 'ADV-STOCK-FGP',
        source: 'CAD_MODEL'
      };

      const driveSurf: FiveAxisDriveSurface = {
        surfaceId: 'ADV_SURF',
        type: DriveSurfaceType.B_REP,
        geometryData: {},
        sourceOfTruth: 'ADV-TRUTH'
      };

      const config: FiveAxisGeneratorConfig = {
        strategy: FiveAxisStrategy.MULTI_AXIS_CONTOUR,
        orientationPolicy: ToolOrientationPolicyType.NORMAL_TO_SURFACE,
        leadAngle: { value: 5, unit: 'DEGREES', referenceFrame: 'WCS', explicit: true },
        tiltAngle: { value: 10, unit: 'DEGREES', referenceFrame: 'WCS', explicit: true },
        rotationOrder: 'LEAD_THEN_TILT',
        interpolation: OrientationInterpolation.SLERP,
        gougeAvoidance: true,
        smoothingEnabled: true,
        maxAngularStep: 0.05,
        unwrappingEnabled: true
      };

      // 1. Nominal reachable toolpath generation
      const validCurve: FiveAxisDriveCurve = {
        curveId: 'ADV_CURVE_OK',
        type: DriveCurveType.CURVE_3D,
        points: [
          { x: 0, y: 0, z: 10 },
          { x: 25, y: 10, z: 10 },
          { x: 50, y: 20, z: 12 }
        ]
      };
      const genOk = FiveAxisToolpathGenerator.generateToolpath(driveSurf, validCurve, tool, assembly, machine, config, tolerancePolicy);
      if (genOk.verdict === CAMVerdictType.GENERATED && genOk.toolpath?.segments[0]?.points.length === 3) {
        passedChecks++;
      }

      // 2. Unreachable coordinate rejection
      const badCurve: FiveAxisDriveCurve = {
        curveId: 'ADV_CURVE_BAD',
        type: DriveCurveType.CURVE_3D,
        points: [{ x: 9500, y: -9500, z: 10 }]
      };
      const genBad = FiveAxisToolpathGenerator.generateToolpath(driveSurf, badCurve, tool, assembly, machine, config, tolerancePolicy);
      if (genBad.verdict === CAMVerdictType.UNREACHABLE) {
        passedChecks++;
      }

      // 3. SLERP pose unit-axis normalization
      const midPose = FiveAxisToolpathGenerator.interpolatePose(
        { position: { x: 0, y: 0, z: 0 }, toolAxis: { x: 0, y: 0, z: 1 }, toolOrientation: { x: 0, y: 0, z: 1 }, coordinateFrame: 'WCS', sequence: 0 },
        { position: { x: 10, y: 0, z: 0 }, toolAxis: { x: 1, y: 0, z: 0 }, toolOrientation: { x: 1, y: 0, z: 0 }, coordinateFrame: 'WCS', sequence: 1 },
        0.5,
        OrientationInterpolation.SLERP
      );
      const axisNorm = Math.hypot(midPose.toolAxis.x, midPose.toolAxis.y, midPose.toolAxis.z);
      if (Math.abs(axisNorm - 1.0) < 1e-6 && midPose.position.x === 5) {
        passedChecks++;
      }

      // 4. Analytical 5-axis forward kinematics unit tool-axis check
      const fk = FiveAxisToolpathValidator.forwardKinematics(machine, { X: 10, Y: 20, Z: 30, A: 30, B: 0, C: 45 });
      const fkNorm = Math.hypot(fk.toolAxis.x, fk.toolAxis.y, fk.toolAxis.z);
      if (Math.abs(fkNorm - 1.0) < 1e-6 && fk.toolAxis.z > 0.8 && fk.toolAxis.z < 0.9) {
        passedChecks++;
      }

      // 5. Validator blocks missing/corrupted axis trajectory fail-closed
      const graph = new CoordinateFrameGraph();
      const invalidRep = FiveAxisToolpathValidator.validate(
        genOk.toolpath!,
        null as unknown as any,
        tool,
        assembly,
        machine,
        stock,
        undefined,
        tolerancePolicy,
        graph
      );
      if (invalidRep.verdict === CAMVerdictType.UNREACHABLE && !invalidRep.kinematicPassed) {
        passedChecks++;
      }

      // 6. Validator detects out-of-envelope X travel limit violation
      const outOfBoundsAxis = {
        axisPositions: [{ X: 99999, Y: 0, Z: 0, A: 0, B: 0, C: 0 }],
        axisVelocities: [{ X: 10, Y: 0, Z: 0, A: 0, B: 0, C: 0 }],
        axisAccelerations: [{ X: 0, Y: 0, Z: 0, A: 0, B: 0, C: 0 }]
      };
      const limitRep = FiveAxisToolpathValidator.validate(
        genOk.toolpath!,
        outOfBoundsAxis as any,
        tool,
        assembly,
        machine,
        stock,
        undefined,
        tolerancePolicy,
        graph
      );
      if (!limitRep.limitCompliance && limitRep.anomalies.some(a => a.code === 'AXIS_TRAVEL_EXCEEDED')) {
        passedChecks++;
      }
    } catch {
      return { passed: false, passedChecks, totalChecks };
    }

    return {
      passed: passedChecks === totalChecks,
      passedChecks,
      totalChecks
    };
  }
}
