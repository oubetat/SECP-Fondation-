import { NonlinearStepOptions } from '../types/NonlinearFEMTypes';

export class NonlinearStepController {
  public stepIndex = 0;
  constructor(_opts?: Partial<NonlinearStepOptions>) {}

  getNextStepTarget(): { isCompleted: boolean; targetLambda: number; deltaLambda: number } {
    return { isCompleted: true, targetLambda: 1.0, deltaLambda: 0.1 };
  }

  recordStepSuccess(_iterations: number): void {}

  recordStepFailure(): { canRetry: boolean } {
    return { canRetry: false };
  }
}
