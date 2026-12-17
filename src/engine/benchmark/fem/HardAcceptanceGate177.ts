import {
  BenchmarkCaseResult177,
  NonlinearFEMBenchmarkBattery177
} from './NonlinearFEMBenchmarkBattery177';

export interface HardAcceptanceGate177Verdict {
  verdict: 'PASS' | 'FAIL';
  batteryReport: {
    cases: BenchmarkCaseResult177[];
  };
}

export class HardAcceptanceGate177 {
  public static evaluate(): HardAcceptanceGate177Verdict {
    try {
      const report = NonlinearFEMBenchmarkBattery177.runAllBenchmarks();
      const allPassed =
        report.totalCases > 0 &&
        report.passedCases === report.totalCases &&
        report.cases.every(c => c.passed && c.status === 'PASS');

      return {
        verdict: allPassed ? 'PASS' : 'FAIL',
        batteryReport: {
          cases: report.cases
        }
      };
    } catch {
      return {
        verdict: 'FAIL',
        batteryReport: {
          cases: []
        }
      };
    }
  }
}
