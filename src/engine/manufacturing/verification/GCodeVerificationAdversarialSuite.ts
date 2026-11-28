import { PropertySourceType } from "../../materials/types";
import { ControllerProfileEngine } from "../post/ControllerProfileEngine";
import { MachineProfileEngine } from "../post/MachineProfileEngine";
import { MachineAxisToolpath, SpindleDirection } from "../post/types";
import { GCodeVerifierInstance } from "./GCodeVerifierInstance";
import {
  AdversarialSuiteSummary,
  AdversarialTestResult,
  FailureClassification,
  GCodeVerificationContract
} from "./types";

export type { AdversarialSuiteSummary, AdversarialTestResult };

export class GCodeVerificationAdversarialSuite {
  public runSuite(): AdversarialSuiteSummary {
    const machine = MachineProfileEngine.createStandard5AxisMachineProfile();
    const controller = ControllerProfileEngine.createFanucLikeProfile();

    const baseline: MachineAxisToolpath = {
      toolpathId: "TP_ADV_REF",
      revision: 1,
      machineId: machine.machineId,
      tolerance: 0.005,
      coordinateSystem: "WORK_PIECE",
      provenance: {
        sourceId: "PROV_ADV_REF",
        sourceType: PropertySourceType.STANDARD,
        reference: "Adversarial Reference Toolpath",
        timestamp: "2026-08-21T00:00:00Z",
        author: "SECP QA",
        hash: "0xADVREF"
      },
      points: [
        {
          position: { x: 0, y: 0, z: 50 },
          rotaryAxes: { a: 0, b: 0, c: 0 },
          feedRate: 5000,
          spindleSpeed: 10000,
          spindleDirection: SpindleDirection.CW,
          coolantState: { flood: false, mist: false, throughSpindle: false, air: false },
          sequenceNumber: 1,
          toolNumber: 1,
          motionType: "RAPID",
          operationId: "ROUGHING"
        },
        {
          position: { x: 10, y: 20, z: 0 },
          rotaryAxes: { a: 10, b: 0, c: 30 },
          feedRate: 1500,
          spindleSpeed: 10000,
          spindleDirection: SpindleDirection.CW,
          coolantState: { flood: true, mist: false, throughSpindle: false, air: false },
          sequenceNumber: 2,
          toolNumber: 1,
          motionType: "LINEAR",
          operationId: "FINISHING"
        },
        {
          position: { x: 40, y: 20, z: 0 },
          rotaryAxes: { a: 10, b: 0, c: 60 },
          feedRate: 1500,
          spindleSpeed: 10000,
          spindleDirection: SpindleDirection.CW,
          coolantState: { flood: true, mist: false, throughSpindle: false, air: false },
          sequenceNumber: 3,
          toolNumber: 1,
          motionType: "LINEAR",
          operationId: "FINISHING"
        }
      ]
    };

    const contract: GCodeVerificationContract = {
      verifierId: "ADV_VERIFIER_108",
      verifierRevision: 1,
      ncProgramId: "PROG_ADV",
      ncProgramRevision: 1,
      sourceToolpathId: baseline.toolpathId,
      machineProfileId: machine.machineId,
      controllerProfileId: controller.controllerId,
      postProcessorId: "POST_FANUC_5AXIS",
      tolerances: {
        linearPositionToleranceMM: 0.005,
        angularOrientationToleranceDeg: 0.05,
        axisToleranceMM: 0.005,
        rotaryAxisToleranceDeg: 0.05,
        arcRadiusToleranceMM: 0.005,
        chordalErrorToleranceMM: 0.002,
        minimumSafeClearanceMM: 2.0,
        feedTolerancePercent: 2.0,
        spindleToleranceRPM: 20
      },
      collisionPolicy: {
        checkTool: true,
        checkHolder: true,
        checkSpindle: true,
        checkMachineHead: true,
        checkFixture: true,
        checkStock: true,
        checkWorkpiece: true,
        checkKeepOut: true,
        minimumClearanceMM: 2.0
      },
      limitPolicy: {
        enforceLinearStroke: true,
        enforceRotaryRange: true,
        enforceRotaryContinuity: true,
        enforceFeedBounds: true,
        enforceSpindleBounds: true,
        enforceToolChangerCapacity: true
      },
      provenance: {
        sourceId: "PROV_ADV_CONTRACT",
        sourceType: PropertySourceType.STANDARD,
        reference: "Adversarial Contract",
        timestamp: "2026-08-21T00:00:00Z",
        author: "SECP QA",
        hash: "0xADVCON"
      }
    };

    const verifier = new GCodeVerifierInstance(contract, machine, controller, baseline);

    const scenarios: {
      testId: string;
      name: string;
      category: string;
      description: string;
      expectedClass: FailureClassification;
      gcode: string;
    }[] = [
      {
        testId: "ADV-01",
        name: "Linear Stroke Overflow",
        category: "MACHINE_LIMITS",
        description: "Commands X9999.0000 beyond machine +600mm travel boundary.",
        expectedClass: FailureClassification.STOKE_LIMIT_VIOLATION,
        gcode: "%\nG90 G21 G17 G54\nT1 M06\nS10000 M03\nG00 X0.0 Y0.0 Z50.0\nG01 X9999.0000 Y20.0 Z0.0 F1500.0\nM05\nM30\n%"
      },
      {
        testId: "ADV-02",
        name: "Rapid Plunge into Fixture",
        category: "COLLISION",
        description: "Plunges tool center directly into Standard Vise Clamp envelope.",
        expectedClass: FailureClassification.COLLISION_DETECTED,
        gcode: "%\nG90 G21 G17 G54\nT1 M06\nS10000 M03\nG00 X0.0 Y0.0 Z50.0\nG01 X0.0 Y-80.0 Z-25.0 F1500.0\nM05\nM30\n%"
      },
      {
        testId: "ADV-03",
        name: "Orphan Extra Motion Block",
        category: "TRACEABILITY",
        description: "Injects unrequested motion block beyond canonical CAM trajectory.",
        expectedClass: FailureClassification.TRACEABILITY_GAP,
        gcode: "%\nG90 G21 G17 G54\nT1 M06\nS10000 M03\nG00 X0.0 Y0.0 Z50.0 A0.0 C0.0\nG01 X10.0 Y20.0 Z0.0 A10.0 C30.0 F1500.0\nG01 X40.0 Y20.0 Z0.0 A10.0 C60.0 F1500.0\nG01 X99.0 Y99.0 Z10.0 F1500.0\nM05\nM30\n%"
      },
      {
        testId: "ADV-04",
        name: "Spindle Speed Overflow",
        category: "MACHINE_LIMITS",
        description: "Commands S95000 exceeding 24000 RPM spindle ceiling.",
        expectedClass: FailureClassification.SPINDLE_LIMIT_VIOLATION,
        gcode: "%\nG90 G21 G17 G54\nT1 M06\nS95000 M03\nG00 X0.0 Y0.0 Z50.0\nG01 X10.0 Y20.0 Z0.0 F1500.0\nM05\nM30\n%"
      },
      {
        testId: "ADV-05",
        name: "Duplicate Axis Coordinate Syntax Error",
        category: "SYNTAX",
        description: "Injects conflicting X coordinate words in a single NC block.",
        expectedClass: FailureClassification.SYNTAX_ERROR,
        gcode: "%\nG90 G21 G17 G54\nG00 X0.0 X15.0 Y0.0 Z50.0\nM30\n%"
      },
      {
        testId: "ADV-06",
        name: "Missing Required Source Motion",
        category: "TRACEABILITY",
        description: "Drops final required finishing segment from NC program.",
        expectedClass: FailureClassification.TRACEABILITY_GAP,
        gcode: "%\nG90 G21 G17 G54\nG00 X0.0 Y0.0 Z50.0 A0.0 C0.0\nG01 X10.0 Y20.0 Z0.0 A10.0 C30.0 F1500.0\nM30\n%"
      },
      {
        testId: "ADV-07",
        name: "Invalid Feed Rate Limit",
        category: "MACHINE_LIMITS",
        description: "Commands F85000 exceeding axis max feed 30000 mm/min.",
        expectedClass: FailureClassification.FEED_LIMIT_VIOLATION,
        gcode: "%\nG90 G21 G17 G54\nG00 X0.0 Y0.0 Z50.0\nG01 X10.0 Y20.0 Z0.0 F85000.0\nM30\n%"
      }
    ];

    const testResults: AdversarialTestResult[] = scenarios.map(s => {
      const report = verifier.verify(s.gcode);
      const matched = report.failures.find(f => f.classification === s.expectedClass);
      const detectedClasses = Array.from(new Set(report.failures.map(f => f.classification)));
      const passed = !report.isQualified && Boolean(matched);
      return {
        testId: s.testId,
        name: s.name,
        category: s.category,
        description: s.description,
        passed,
        expectedDetection: s.expectedClass,
        actualDetection: detectedClasses.join(", ") || "NONE",
        forensicEvidence: matched?.message ?? (report.failures[0]?.message || "No failure caught")
      };
    });

    const passCount = testResults.filter(r => r.passed).length;
    const failCount = testResults.length - passCount;
    const allPassed = failCount === 0;

    return {
      passed: allPassed,
      allPassed,
      totalTests: testResults.length,
      passCount,
      passedTests: passCount,
      failCount,
      vulnerabilityScore: failCount === 0 ? 0 : Math.round((failCount / testResults.length) * 100),
      testResults,
      results: testResults,
      timestamp: new Date().toISOString()
    };
  }
}
