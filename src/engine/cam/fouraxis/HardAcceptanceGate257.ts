import { FourAxisToolpathEngine } from './FourAxisToolpathEngine';
import { FourAxisToolpathValidator } from './FourAxisToolpathValidator';

export interface Gate257Report {
  verdict: 'PASS' | 'FAIL';
  passed: boolean;
  score: number;
}

export class HardAcceptanceGate257 {
  public static runGateBattery(): Gate257Report {
    try {
      const checks: boolean[] = [];

      // 1. Execute Benchmark D (Rotary Contour Finishing on DMG DMU50 B-Axis)
      const setupD = FourAxisToolpathEngine.createBenchmarkD(1);
      const resD = FourAxisToolpathEngine.executePipeline(setupD);
      const valD = FourAxisToolpathValidator.validateToolpath(
        resD.toolpath.allPositions,
        resD.toolpath.allSegments,
        setupD,
        setupD.operations
      );
      checks.push(
        resD.toolpath.isValid &&
        valD.isValid &&
        resD.toolpath.allPositions.length > 0 &&
        resD.simulation.stats.removedVolumeMm3 > 0
      );

      // 2. Execute Benchmark E (Multi-Operation Indexed + Helical + Cross-Hole on Haas VF-2)
      const setupE = FourAxisToolpathEngine.createBenchmarkE(0);
      const resE = FourAxisToolpathEngine.executePipeline(setupE);
      const valE = FourAxisToolpathValidator.validateToolpath(
        resE.toolpath.allPositions,
        resE.toolpath.allSegments,
        setupE,
        setupE.operations
      );
      checks.push(
        resE.toolpath.isValid &&
        valE.isValid &&
        resE.toolpath.operations.length === setupE.operations.length &&
        Boolean(resE.evidence.toolpathHash)
      );

      // 3. Adversarial out-of-envelope violation must be detected fail-closed
      const outOfBoundsSetup = FourAxisToolpathEngine.createBenchmarkD(1);
      const badPositions = resD.toolpath.allPositions.map((p, idx) =>
        idx === 0 ? { ...p, x: 99999 } : p
      );
      const valBad = FourAxisToolpathValidator.validateToolpath(
        badPositions,
        resD.toolpath.allSegments,
        outOfBoundsSetup,
        outOfBoundsSetup.operations
      );
      checks.push(!valBad.isValid && valBad.axisLimitViolationsCount > 0);

      const passedCount = checks.filter(Boolean).length;
      const score = Math.round((passedCount / checks.length) * 100);
      const passed = passedCount === checks.length;

      return {
        verdict: passed ? 'PASS' : 'FAIL',
        passed,
        score
      };
    } catch {
      return {
        verdict: 'FAIL',
        passed: false,
        score: 0
      };
    }
  }
}
