import {
  DeterminismPolicy,
  FirstDivergenceLocation,
  FloatingPointClassification,
  RuntimeBackend
} from './DeterminismTypes';

export interface SolverTraceSample {
  iteration: number;
  residualNorm: number;
  stateVector: number[];
}

export class FloatingPointDeterminismMonitor {
  public static classifyDifference(
    val1: number,
    val2: number,
    policy?: Partial<DeterminismPolicy>
  ): FloatingPointClassification {
    if (val1 === val2) return 'EXACT_MATCH';
    const absErr = Math.abs(val1 - val2);
    const scale = Math.max(Math.abs(val1), Math.abs(val2), 1e-30);
    const relErr = absErr / scale;
    const absTol = policy?.absoluteTolerance ?? 1e-12;
    const relTol = policy?.relativeTolerance ?? 1e-10;

    if (absErr <= absTol || relErr <= relTol) return 'NUMERIC_EQUIVALENT';
    if (relErr <= relTol * 100) return 'ROUNDING_DRIFT';
    if (relErr <= 1e-4) return 'SIGNIFICANT_FLOATING_POINT_DRIFT';
    return 'NUMERICAL_DIVERGENCE';
  }

  public static localizeFirstDivergence(
    traceA: SolverTraceSample[],
    traceB: SolverTraceSample[],
    policy: DeterminismPolicy,
    runtimeA: RuntimeBackend,
    runtimeB: RuntimeBackend
  ): FirstDivergenceLocation {
    const len = Math.min(traceA.length, traceB.length);
    for (let i = 0; i < len; i++) {
      const a = traceA[i];
      const b = traceB[i];
      const resClass = this.classifyDifference(a.residualNorm, b.residualNorm, policy);
      if (resClass !== 'EXACT_MATCH') {
        const absErr = Math.abs(a.residualNorm - b.residualNorm);
        const relErr = absErr / Math.max(Math.abs(a.residualNorm), Math.abs(b.residualNorm), 1e-30);
        return {
          divergenceFound: true,
          divergenceStage: 'SOLVER_ITERATION',
          divergedIterationNumber: a.iteration,
          variableName: 'residualNorm',
          referenceValue: a.residualNorm,
          observedValue: b.residualNorm,
          absoluteError: absErr,
          relativeError: relErr,
          classification: resClass,
          runtimeA,
          runtimeB
        };
      }

      const vecLen = Math.min(a.stateVector.length, b.stateVector.length);
      for (let j = 0; j < vecLen; j++) {
        const vClass = this.classifyDifference(a.stateVector[j], b.stateVector[j], policy);
        if (vClass !== 'EXACT_MATCH') {
          const absErr = Math.abs(a.stateVector[j] - b.stateVector[j]);
          const relErr = absErr / Math.max(Math.abs(a.stateVector[j]), Math.abs(b.stateVector[j]), 1e-30);
          return {
            divergenceFound: true,
            divergenceStage: 'SOLVER_ITERATION',
            divergedIterationNumber: a.iteration,
            variableName: `stateVector[${j}]`,
            locationNodeOrElement: j,
            referenceValue: a.stateVector[j],
            observedValue: b.stateVector[j],
            absoluteError: absErr,
            relativeError: relErr,
            classification: vClass,
            runtimeA,
            runtimeB
          };
        }
      }
    }

    return {
      divergenceFound: false,
      classification: 'EXACT_MATCH',
      runtimeA,
      runtimeB
    };
  }
}
