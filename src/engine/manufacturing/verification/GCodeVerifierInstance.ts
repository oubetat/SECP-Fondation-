import { generateDeterministicHashSync } from "../../../lib/hash";
import { MachineAxisToolpath, MachineProfile, ControllerProfile } from "../post/types";
import { GCodeLexer } from "./GCodeLexer";
import { GCodeParser } from "./GCodeParser";
import { ControllerSemanticEngine } from "./ControllerSemanticEngine";
import { MotionReconstructionEngine } from "./MotionReconstructionEngine";
import { MachineLimitAuditor } from "./MachineLimitAuditor";
import { GeometricAuditor } from "./GeometricAuditor";
import { CollisionReverifier } from "./CollisionReverifier";
import { SourceTraceabilityEngine } from "./SourceTraceabilityEngine";
import {
  CollisionVerificationVerdict,
  FailureClassification,
  ForensicEvent,
  GCodeFailureRecord,
  GCodeVerificationContract,
  GCodeVerificationReport,
  MachineLimitVerdict,
  VerificationVerdict
} from "./types";

export class GCodeVerifierInstance {
  constructor(
    private contract: GCodeVerificationContract,
    private machine: MachineProfile,
    private controller: ControllerProfile,
    private baseline: MachineAxisToolpath
  ) {}

  public verify(gcode: string): GCodeVerificationReport {
    const tStart = performance.now();
    const failures: GCodeFailureRecord[] = [];
    const forensicEvents: ForensicEvent[] = [];

    const addFailure = (
      blockIndex: number,
      lineNumber: number,
      blockText: string,
      classification: FailureClassification,
      message: string,
      expected: string | number,
      actual: string | number,
      severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"
    ) => {
      failures.push({
        blockIndex,
        blockText,
        classification,
        message,
        severity
      });
      forensicEvents.push({
        eventId: `FEVT-${forensicEvents.length + 1}-${lineNumber}`,
        lineNumber,
        blockId: `B${blockIndex + 1}`,
        classification,
        description: message,
        expected,
        actual,
        severity
      });
    };

    // 1. Lexer & Parser
    const lexer = new GCodeLexer();
    const lexResult = lexer.tokenize(gcode);
    const parser = new GCodeParser();
    const parseResult = parser.parse(lexResult.blocks);

    for (const err of lexResult.errors) {
      addFailure(
        Math.max(0, err.line - 1),
        err.line,
        err.rawText,
        FailureClassification.SYNTAX_ERROR,
        err.message,
        "VALID_NC_TOKEN",
        err.code,
        "HIGH"
      );
    }

    // 2. Controller Semantics
    const semanticEngine = new ControllerSemanticEngine(this.controller);
    const semanticResult = semanticEngine.validateSemantics(lexResult.blocks);
    for (const err of semanticResult.errors) {
      addFailure(
        Math.max(0, err.lineNumber - 1),
        err.lineNumber,
        err.blockText,
        FailureClassification.SEMANTIC_VIOLATION,
        err.message,
        "SUPPORTED_CONTROLLER_SEMANTICS",
        err.code,
        "HIGH"
      );
    }

    // 3. Motion Reconstruction
    const reconEngine = new MotionReconstructionEngine(this.machine);
    const reconResult = reconEngine.reconstructMotion(lexResult.blocks, 10);
    for (const err of reconResult.arcErrors) {
      addFailure(
        Math.max(0, err.lineNumber - 1),
        err.lineNumber,
        `Line ${err.lineNumber}`,
        FailureClassification.KINEMATIC_VIOLATION,
        err.message,
        "VALID_KINEMATIC_MOTION",
        err.code,
        "HIGH"
      );
    }

    // 4. Machine Limits
    const limitAuditor = new MachineLimitAuditor(this.machine, this.contract.limitPolicy);
    const limitResult = limitAuditor.auditLimits(reconResult.machineStateTrace);

    for (const v of limitResult.linearAxisViolations) {
      addFailure(
        Math.max(0, v.lineNumber - 1),
        v.lineNumber,
        `${v.axis}${v.value.toFixed(4)}`,
        FailureClassification.STOKE_LIMIT_VIOLATION,
        `${v.axis}-axis position ${v.value.toFixed(4)} outside [${v.limitMin}, ${v.limitMax}]`,
        `[${v.limitMin}, ${v.limitMax}]`,
        v.value,
        "CRITICAL"
      );
    }
    for (const v of limitResult.rotaryAxisViolations) {
      addFailure(
        Math.max(0, v.lineNumber - 1),
        v.lineNumber,
        `${v.axis}${v.value.toFixed(3)}`,
        FailureClassification.KINEMATIC_VIOLATION,
        `Rotary axis ${v.axis}=${v.value.toFixed(3)} outside [${v.limitMin}, ${v.limitMax}]`,
        `[${v.limitMin}, ${v.limitMax}]`,
        v.value,
        "CRITICAL"
      );
    }
    for (const v of limitResult.feedRateViolations) {
      addFailure(
        Math.max(0, v.lineNumber - 1),
        v.lineNumber,
        `F${v.programmedFeed}`,
        FailureClassification.FEED_LIMIT_VIOLATION,
        `Feed rate ${v.programmedFeed} exceeds machine max ${v.limitMax}`,
        v.limitMax,
        v.programmedFeed,
        "HIGH"
      );
    }
    for (const v of limitResult.spindleSpeedViolations) {
      addFailure(
        Math.max(0, v.lineNumber - 1),
        v.lineNumber,
        `S${v.programmedRPM}`,
        FailureClassification.SPINDLE_LIMIT_VIOLATION,
        `Spindle speed ${v.programmedRPM} RPM outside [${v.limitMin}, ${v.limitMax}]`,
        `[${v.limitMin}, ${v.limitMax}]`,
        v.programmedRPM,
        "CRITICAL"
      );
    }

    // 5. Geometric & Collision Re-verification
    const geomAuditor = new GeometricAuditor(this.contract.tolerances);
    const geomResult = geomAuditor.auditGeometry(reconResult.toolPoseTrace);
    if (geomResult.gougeDetected || geomResult.overcutDetected) {
      addFailure(
        0,
        1,
        "GEOMETRY",
        FailureClassification.GEOMETRIC_DEVIATION,
        `Geometric audit failed: maxGouge=${geomResult.maxGougeDepthMM.toFixed(4)}mm, maxOvercut=${geomResult.maxOvercutMM.toFixed(4)}mm`,
        this.contract.tolerances.linearPositionToleranceMM,
        Math.max(geomResult.maxGougeDepthMM, geomResult.maxOvercutMM),
        "CRITICAL"
      );
    }

    const collisionReverifier = new CollisionReverifier(this.contract.collisionPolicy);
    const collisionResult = collisionReverifier.verifyCollisions(reconResult.toolPoseTrace);
    for (const ev of collisionResult.events) {
      addFailure(
        ev.segmentIndex,
        ev.segmentIndex + 1,
        `SEG_${ev.segmentIndex}`,
        FailureClassification.COLLISION_DETECTED,
        `Collision detected between ${ev.objA} and ${ev.objB} (penetration ${ev.penetrationMM.toFixed(3)}mm)`,
        `>= ${this.contract.collisionPolicy.minimumClearanceMM}mm`,
        -ev.penetrationMM,
        "CRITICAL"
      );
    }

    // 6. Traceability & Trajectory Comparison against baseline
    const traceEngine = new SourceTraceabilityEngine();
    const reconIndices = reconResult.reconstructedToolpath.points.map((_, idx) => idx);
    const traceReport = traceEngine.analyzeTraceability(this.baseline, lexResult.blocks, reconIndices);

    for (const err of traceReport.errors) {
      addFailure(
        Math.max(0, (err.lineNumber ?? 1) - 1),
        err.lineNumber ?? 1,
        err.code,
        FailureClassification.TRACEABILITY_GAP,
        err.message,
        "100%_TRACEABILITY",
        err.code,
        "HIGH"
      );
    }

    const reconPts = reconResult.reconstructedToolpath.points;
    const basePts = this.baseline.points;
    const compareCount = Math.min(reconPts.length, basePts.length);

    let maxPosErr = 0;
    let sumSqPosErr = 0;
    let maxOriErr = 0;
    let sumSqOriErr = 0;
    let maxX = 0;
    let maxY = 0;
    let maxZ = 0;

    for (let i = 0; i < compareCount; i++) {
      const rp = reconPts[i];
      const bp = basePts[i];
      const dx = Math.abs(rp.position.x - bp.position.x);
      const dy = Math.abs(rp.position.y - bp.position.y);
      const dz = Math.abs(rp.position.z - bp.position.z);
      const dist = Math.hypot(dx, dy, dz);

      maxX = Math.max(maxX, dx);
      maxY = Math.max(maxY, dy);
      maxZ = Math.max(maxZ, dz);
      maxPosErr = Math.max(maxPosErr, dist);
      sumSqPosErr += dist * dist;

      const da = Math.abs((rp.rotaryAxes?.a ?? 0) - (bp.rotaryAxes?.a ?? 0));
      const db = Math.abs((rp.rotaryAxes?.b ?? 0) - (bp.rotaryAxes?.b ?? 0));
      const dc = Math.abs((rp.rotaryAxes?.c ?? 0) - (bp.rotaryAxes?.c ?? 0));
      const oriErr = Math.max(da, db, dc);
      maxOriErr = Math.max(maxOriErr, oriErr);
      sumSqOriErr += oriErr * oriErr;
    }

    if (reconPts.length > basePts.length) {
      for (let i = basePts.length; i < reconPts.length; i++) {
        const extra = reconPts[i];
        const lastBase = basePts[basePts.length - 1] ?? { position: { x: 0, y: 0, z: 0 } };
        const dx = Math.abs(extra.position.x - lastBase.position.x);
        const dy = Math.abs(extra.position.y - lastBase.position.y);
        const dz = Math.abs(extra.position.z - lastBase.position.z);
        const dist = Math.hypot(dx, dy, dz);
        maxX = Math.max(maxX, dx);
        maxY = Math.max(maxY, dy);
        maxZ = Math.max(maxZ, dz);
        maxPosErr = Math.max(maxPosErr, dist);
        sumSqPosErr += dist * dist;
      }
    }

    const nSamplesForErr = Math.max(1, reconPts.length);
    const rmsPosErr = Math.sqrt(sumSqPosErr / nSamplesForErr);
    const rmsOriErr = Math.sqrt(sumSqOriErr / nSamplesForErr);

    if (maxPosErr > this.contract.tolerances.linearPositionToleranceMM) {
      addFailure(
        Math.max(0, reconPts.length - 1),
        reconPts.length,
        "TRAJECTORY_POSITION",
        FailureClassification.GEOMETRIC_DEVIATION,
        `Reconstructed toolpath deviates ${maxPosErr.toFixed(4)} mm from baseline tolerance ${this.contract.tolerances.linearPositionToleranceMM} mm`,
        this.contract.tolerances.linearPositionToleranceMM,
        maxPosErr,
        "HIGH"
      );
    }

    if (maxOriErr > this.contract.tolerances.angularOrientationToleranceDeg) {
      addFailure(
        Math.max(0, reconPts.length - 1),
        reconPts.length,
        "TRAJECTORY_ORIENTATION",
        FailureClassification.KINEMATIC_VIOLATION,
        `Rotary orientation deviates ${maxOriErr.toFixed(4)} deg from tolerance ${this.contract.tolerances.angularOrientationToleranceDeg} deg`,
        this.contract.tolerances.angularOrientationToleranceDeg,
        maxOriErr,
        "HIGH"
      );
    }

    const posScore =
      maxPosErr <= this.contract.tolerances.linearPositionToleranceMM
        ? 100
        : Math.max(0, 100 - maxPosErr * 10);
    const oriScore =
      maxOriErr <= this.contract.tolerances.angularOrientationToleranceDeg
        ? 100
        : Math.max(0, 100 - maxOriErr * 5);
    const limitScore = limitResult.verdict === MachineLimitVerdict.LIMITS_VALID ? 100 : 0;
    const collisionScore =
      collisionResult.verdict === CollisionVerificationVerdict.COLLISION_FREE ? 100 : 0;
    const traceabilityScore = traceReport.coveragePercentage;
    const compositeScore =
      (posScore + oriScore + limitScore + collisionScore + traceabilityScore) / 5;

    const hasFailures = failures.length > 0;
    const overallVerdict = hasFailures
      ? VerificationVerdict.NOT_VERIFIED
      : VerificationVerdict.VERIFIED;
    const legacyVerdict = hasFailures
      ? VerificationVerdict.REJECTED
      : VerificationVerdict.QUALIFIED;

    const inputHash = generateDeterministicHashSync({ gcode, contractId: this.contract.verifierId });
    const outputHash = generateDeterministicHashSync({
      overallVerdict,
      maxPosErr,
      maxOriErr,
      failuresCount: failures.length
    });
    const merkleRootHash = `0x${generateDeterministicHashSync({ inputHash, outputHash })}`;

    return {
      reportId: `REP-${Date.now()}`,
      contractId: this.contract.verifierId,
      contract: this.contract,
      verdict: legacyVerdict,
      overallVerdict,
      isQualified: !hasFailures,
      executionTimeMs: Math.max(1, Math.round(performance.now() - tStart)),
      totalBlocksProcessed: parseResult.totalBlocks,
      syntaxStatus: lexResult.errors.length === 0 ? "VALID" : "INVALID",
      semanticStatus: semanticResult.isValid ? "VALID" : "INVALID",
      kinematicStatus:
        reconResult.arcErrors.length === 0 && limitResult.verdict === MachineLimitVerdict.LIMITS_VALID
          ? "VALID"
          : "INVALID",
      collisionStatus:
        collisionResult.verdict === CollisionVerificationVerdict.COLLISION_FREE
          ? "FREE"
          : "COLLISION",
      maxObservedDeviationMM: maxPosErr,
      maxObservedAngularDeviationDeg: maxOriErr,
      metrics: {
        totalNCBlocks: parseResult.totalBlocks,
        totalMotionSegments: reconResult.totalMotionBlocks,
        totalSamplesEvaluated: reconResult.totalInterpolatedSamples,
        maxPositionErrorMM: maxPosErr,
        rmsPositionErrorMM: rmsPosErr,
        maxOrientationErrorDeg: maxOriErr,
        rmsOrientationErrorDeg: rmsOriErr,
        maxAxisErrors: { X: maxX, Y: maxY, Z: maxZ },
        orphanBlocksCount: traceReport.orphanBlocks.length,
        missingMotionsCount: traceReport.missingMotions.length,
        unexpectedMotionsCount: traceReport.unexpectedMotions.length
      },
      scores: {
        compositeScore,
        positionAccuracyScore: posScore,
        orientationAccuracyScore: oriScore,
        limitComplianceScore: limitScore,
        collisionSafetyScore: collisionScore,
        traceabilityCoverageScore: traceabilityScore
      },
      fingerprint: {
        merkleRootHash,
        inputHash,
        outputHash
      },
      failures,
      forensicEvents,
      summary: hasFailures
        ? `Verification failed with ${failures.length} critical issues.`
        : "NC Program fully verified against independent CAM trajectory and machine kinematics.",
      timestamp: new Date().toISOString()
    };
  }
}
