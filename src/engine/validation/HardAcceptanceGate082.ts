import { HardAcceptanceGate081, Gate081Report } from './HardAcceptanceGate081';
import { SECP082CfdBenchmarks, BenchmarkReport3D, GridConvergenceReport3D } from '../cfd3d/SECP082CfdBenchmarks';
import { SECP082AdversarialEngine, Adversarial082Report } from '../cfd3d/SECP082AdversarialEngine';
import { SECP082ReproducibilityEngine, ReproducibilityAudit082Result } from '../cfd3d/SECP082ReproducibilityEngine';
import { SECP082CryptographicChain, SECP082AuditHashChain } from '../cfd3d/SECP082CryptographicChain';

export interface Gate082CheckResult {
  testId: string;
  status: 'PASS' | 'FAIL';
  details: string;
}

export interface Gate082Report {
  passed: boolean;
  gateId: string;
  gateStatus: 'SECP-082 FINAL-CLOSED' | 'SECP-082 FAIL';
  parentGateHash: string;
  finalVerdictHash: string;
  benchmarks: BenchmarkReport3D[];
  gridConvergence: GridConvergenceReport3D;
  adversarial: Adversarial082Report;
  reproducibility: ReproducibilityAudit082Result;
  hashChain: SECP082AuditHashChain;
  results: Gate082CheckResult[];
  timestamp: string;
}

export class HardAcceptanceGate082 {
  public static async executeGateTests(): Promise<{ passed: boolean; results: Gate082CheckResult[] }> {
    const report = this.runGate();
    return {
      passed: report.passed,
      results: report.results
    };
  }

  public static runGate(): Gate082Report {
    const parent081: Gate081Report = HardAcceptanceGate081.runGate();
    const parentOk = parent081.passed && parent081.gateStatus === 'SECP-081 FINAL-CLOSED';

    const poiseuille = SECP082CfdBenchmarks.runPoiseuilleBenchmark();
    const cavity = SECP082CfdBenchmarks.runLidDrivenCavityBenchmark();
    const naca = SECP082CfdBenchmarks.runNaca0012Benchmark();
    const benchmarks = [poiseuille, cavity, naca];
    const gridConvergence = SECP082CfdBenchmarks.runGridConvergenceStudy();
    const adversarial = SECP082AdversarialEngine.runAdversarialSuite();
    const reproducibility = SECP082ReproducibilityEngine.runReproducibilityAudit(5);

    const hashChain = SECP082CryptographicChain.buildChain(
      parent081.finalVerdictHash,
      { densityKgM3: 1.225, viscosityPaS: 5e-4 },
      { boundingBox: { lx: 1.0, ly: 0.1, lz: 0.1 }, quality: { totalCells: poiseuille.gridCells } },
      { inlet: 'INLET', outlet: 'OUTLET', wall: 'WALL' },
      { scheme: 'SIMPLE', maxIterations: 200 },
      { monitors: { referenceVelocityMS: 0.5 } },
      1e-4,
      { massConservationPassed: benchmarks.every(b => b.massConservationPassed) },
      benchmarks.map(b => ({ id: b.benchmarkId, val: b.numericalValue, err: b.relativeErrorPercent })),
      { blockedMutations: adversarial.blockedMutations, totalMutations: adversarial.totalMutations },
      { passed: reproducibility.passed }
    );

    const results: Gate082CheckResult[] = [
      {
        testId: 'PATCH082_ParentGate081',
        status: parentOk ? 'PASS' : 'FAIL',
        details: `Parent Gate SECP-081 status=${parent081.gateStatus}`
      },
      ...benchmarks.map(b => ({
        testId: `PATCH082_${b.benchmarkId}`,
        status: (b.passed ? 'PASS' : 'FAIL') as 'PASS' | 'FAIL',
        details: b.details
      })),
      {
        testId: 'PATCH082_GridConvergence',
        status: gridConvergence.passed ? 'PASS' : 'FAIL',
        details: `GSI=${gridConvergence.gridSensitivityIndexGSI.toExponential(3)}, monotonic=${gridConvergence.isMonotonicConvergence}`
      },
      {
        testId: 'PATCH082_AdversarialSuite',
        status: adversarial.allMutationsBlocked ? 'PASS' : 'FAIL',
        details: `Blocked ${adversarial.blockedMutations}/${adversarial.totalMutations} CFD mutations`
      },
      {
        testId: 'PATCH082_Reproducibility',
        status: reproducibility.passed ? 'PASS' : 'FAIL',
        details: reproducibility.details
      }
    ];

    const passed = results.every(r => r.status === 'PASS') && hashChain.chainVerified;

    return {
      passed,
      gateId: 'HardAcceptanceGate082',
      gateStatus: passed ? 'SECP-082 FINAL-CLOSED' : 'SECP-082 FAIL',
      parentGateHash: parent081.finalVerdictHash,
      finalVerdictHash: hashChain.finalVerdictHash,
      benchmarks,
      gridConvergence,
      adversarial,
      reproducibility,
      hashChain,
      results,
      timestamp: new Date().toISOString()
    };
  }
}
