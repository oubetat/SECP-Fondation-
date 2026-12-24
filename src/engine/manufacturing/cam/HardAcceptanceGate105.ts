import { FiveAxisAdversarialSuite } from "./FiveAxisAdversarialSuite";
import { FiveAxisToolpathGenerator, FiveAxisGeneratorConfig } from "./FiveAxisToolpathGenerator";
import { FiveAxisToolpathValidator } from "./FiveAxisToolpathValidator";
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
} from "./types";
import { MachineLibrary } from "../kinematics/MachineLibrary";
import { CoordinateFrameGraph } from "../kinematics/CoordinateFrameGraph";
import { ManufacturingToolType, ToolAssembly, ToolDefinition, ToolLibraryStatus } from "../toolLibrary/types";

export interface Gate105Report {
  verdict: "PASS" | "FAIL";
  checks: { id: string; passed: boolean; details: string }[];
}

export class HardAcceptanceGate105 {
  public static evaluateGate(): Gate105Report {
    const checks: { id: string; passed: boolean; details: string }[] = [];

    try {
      const machineLib = new MachineLibrary();
      const machine = machineLib.getMachine("HERMLE_C32");
      if (!machine) {
        return {
          verdict: "FAIL",
          checks: [{ id: "MACHINE_MODEL_LOAD", passed: false, details: "HERMLE_C32 machine not found in MachineLibrary" }]
        };
      }

      const tolerancePolicy: TolerancePolicy = {
        chordalTolerance: 0.01,
        geometricTolerance: 0.01,
        surfaceTolerance: 0.01,
        boundaryTolerance: 0.01
      };

      const tool: ToolDefinition = {
        toolId: "EM_10_GATE105",
        toolRevision: 1,
        toolType: ManufacturingToolType.END_MILL,
        manufacturer: "SECP",
        manufacturerPartNumber: "G105-EM10",
        catalogNumber: "G105-10",
        toolName: "10mm Carbide End Mill",
        description: "5-axis ball/flat carbide cutter",
        standard: "DIN",
        status: ToolLibraryStatus.ACTIVE,
        geometry: { cuttingDiameter: 10, cuttingLength: 25, overallLength: 75, shankDiameter: 10, shankLength: 50 },
        material: "CARBIDE" as any,
        coating: "TIALN" as any,
        cuttingEdges: [],
        maximumRPM: 15000,
        coolantCompatibility: [],
        operationCompatibility: {},
        materialsCuttingRules: [],
        provenance: { source: "GATE105", sourceType: "VERIFY", manufacturer: "SECP", catalogRevision: 1, importTimestamp: "" },
        fingerprint: "GATE105-TOOL"
      };

      const assembly: ToolAssembly = {
        assemblyId: "ASSY_GATE105",
        toolId: tool.toolId,
        stickoutLength: 40,
        gaugeLength: 80,
        effectiveReach: 35,
        maximumReach: 40,
        recommendedReach: 30,
        envelope: { radialEnvelope: 10, axialEnvelope: 80, holderEnvelope: 25, cuttingEnvelope: 10, assemblyEnvelope: 25 },
        fingerprint: "GATE105-ASSY"
      };

      const stock: StockModel = {
        stockId: "STOCK_GATE105",
        stockRevision: 1,
        type: "BLOCK" as any,
        dimensions: { x: 120, y: 120, z: 45 },
        origin: { x: 0, y: 0, z: 0 },
        geometryFingerprint: "GATE105-STOCK",
        source: "CAD_MODEL"
      };

      const driveSurf: FiveAxisDriveSurface = {
        surfaceId: "SURF_GATE105",
        type: DriveSurfaceType.B_REP,
        geometryData: {},
        sourceOfTruth: "GATE105-TRUTH"
      };

      const swarfCurve: FiveAxisDriveCurve = {
        curveId: "CRV_SWARF_105",
        type: DriveCurveType.CURVE_3D,
        points: [
          { x: 10, y: 10, z: 15 },
          { x: 30, y: 15, z: 15 },
          { x: 50, y: 25, z: 18 }
        ]
      };

      const swarfConfig: FiveAxisGeneratorConfig = {
        strategy: FiveAxisStrategy.SWARF,
        orientationPolicy: ToolOrientationPolicyType.NORMAL_TO_SURFACE,
        leadAngle: { value: 5, unit: "DEGREES", referenceFrame: "WCS", explicit: true },
        tiltAngle: { value: 12, unit: "DEGREES", referenceFrame: "WCS", explicit: true },
        rotationOrder: "LEAD_THEN_TILT",
        interpolation: OrientationInterpolation.SLERP,
        gougeAvoidance: true,
        smoothingEnabled: true,
        maxAngularStep: 0.05,
        unwrappingEnabled: true
      };

      const swarfRes = FiveAxisToolpathGenerator.generateToolpath(
        driveSurf, swarfCurve, tool, assembly, machine, swarfConfig, tolerancePolicy
      );
      checks.push({
        id: "SWARF_STRATEGY",
        passed: swarfRes.verdict === CAMVerdictType.GENERATED && (swarfRes.toolpath?.segments[0]?.points.length ?? 0) === 3,
        details: `Swarf verdict=${swarfRes.verdict}, points=${swarfRes.toolpath?.segments[0]?.points.length ?? 0}`
      });

      const morphConfig: FiveAxisGeneratorConfig = { ...swarfConfig, strategy: FiveAxisStrategy.MORPH };
      const morphRes = FiveAxisToolpathGenerator.generateToolpath(
        driveSurf, swarfCurve, tool, assembly, machine, morphConfig, tolerancePolicy
      );
      const fk = FiveAxisToolpathValidator.forwardKinematics(machine, { X: 20, Y: 10, Z: 15, A: 25, B: 0, C: 60 });
      const fkMag = Math.hypot(fk.toolAxis.x, fk.toolAxis.y, fk.toolAxis.z);
      checks.push({
        id: "MORPH_STRATEGY",
        passed: morphRes.verdict === CAMVerdictType.GENERATED && Math.abs(fkMag - 1.0) < 1e-6,
        details: `Morph verdict=${morphRes.verdict}, FK toolAxis norm=${fkMag.toFixed(6)}`
      });

      const advReport = FiveAxisAdversarialSuite.runSuite();
      checks.push({
        id: "SINGULARITY_AVOIDANCE",
        passed: advReport.passed && advReport.passedChecks === advReport.totalChecks,
        details: `Adversarial 5-axis checks=${advReport.passedChecks}/${advReport.totalChecks}`
      });

      const graph = new CoordinateFrameGraph();
      const env = machine.limits.workEnvelope;
      const inBoundsAxis = {
        axisPositions: [{ X: (env.xMin + env.xMax) * 0.5, Y: (env.yMin + env.yMax) * 0.5, Z: (env.zMin + env.zMax) * 0.5, A: 0, B: 0, C: 0 }],
        axisVelocities: [{ X: 100, Y: 0, Z: 0, A: 0, B: 0, C: 0 }],
        axisAccelerations: [{ X: 0, Y: 0, Z: 0, A: 0, B: 0, C: 0 }]
      };
      const valRep = FiveAxisToolpathValidator.validate(
        swarfRes.toolpath!, inBoundsAxis as any, tool, assembly, machine, stock, undefined, tolerancePolicy, graph
      );
      checks.push({
        id: "ACCESSIBILITY_ANALYSIS",
        passed: valRep.limitCompliance && valRep.anomalies.filter(a => a.code === "AXIS_TRAVEL_EXCEEDED").length === 0,
        details: `LimitCompliance=${valRep.limitCompliance}, accessibility=${valRep.accessibility}`
      });
    } catch (err: unknown) {
      checks.push({
        id: "GATE105_EXECUTION_ERROR",
        passed: false,
        details: err instanceof Error ? err.message : String(err)
      });
    }

    const allPassed = checks.length > 0 && checks.every(c => c.passed);
    return {
      verdict: allPassed ? "PASS" : "FAIL",
      checks
    };
  }
}
