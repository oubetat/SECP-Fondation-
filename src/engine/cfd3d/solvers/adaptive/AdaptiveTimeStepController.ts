/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-068: Multi-Constraint Adaptive Timestep Controller
 */

import { AdaptiveTimeHistory } from './AdaptiveTimeHistory';
import { AdaptiveStepAcceptancePolicy } from './AdaptiveStepAcceptancePolicy';
import { LimiterReason } from './AdaptiveTypes';

export interface ControllerConfig {
  readonly minDt: number;
  readonly maxDt: number;
  readonly initialDt: number;
  readonly growthLimit: number;
  readonly shrinkLimit: number;
  readonly safetyFactor: number;
  readonly targetCFL: number;
  readonly targetError: number;
}

export interface AdaptiveControllerState {
  readonly timestepIndex: number;
  readonly time: number;
  readonly dt: number;
  readonly retryIndex: number;
  readonly fields: Record<string, number[]>;
}

export interface StepAdvanceResult {
  readonly accepted: boolean;
  readonly reason: string;
  readonly time: number;
  readonly dt: number;
  readonly timestepIndex: number;
  readonly retryIndex: number;
}

export interface RollbackStepResult {
  readonly restoredTime: number;
  readonly restoredTimestepIndex: number;
  readonly previousDt: number;
  readonly retryDt: number;
  readonly retryIndex: number;
  readonly failureReason: string;
  readonly restoredFields: Record<string, number[]>;
}

interface PendingFailedStep {
  readonly candidateDt: number;
  readonly measuredError: number;
  readonly measuredCFL: number;
  readonly limiter: LimiterReason;
  readonly reason: string;
}

function cloneControllerFields(
  fields: Readonly<Record<string, readonly number[]>>
): Record<string, number[]> {
  const copy: Record<string, number[]> = {};
  for (const [key, values] of Object.entries(fields)) {
    copy[key] = [...values];
  }
  return copy;
}

export class AdaptiveTimeStepController {
  private readonly config: ControllerConfig;
  private readonly history: AdaptiveTimeHistory = new AdaptiveTimeHistory();
  private currentTime: number = 0.0;
  private currentDt: number;
  private timestepIndex: number = 0;
  private retryIndex: number = 0;
  private currentFields: Record<string, number[]> = {};
  private pendingFailedStep: PendingFailedStep | null = null;

  constructor(config: ControllerConfig) {
    // Boundary check on factors
    if (config.minDt > config.maxDt) {
      throw new Error(`ADAPTIVE_CONTROLLER_ERROR: minDt (${config.minDt}) cannot be greater than maxDt (${config.maxDt})`);
    }
    if (config.growthLimit <= 1.0) {
      throw new Error(`ADAPTIVE_CONTROLLER_ERROR: growthLimit must be greater than 1.0`);
    }
    if (config.shrinkLimit <= 0.0 || config.shrinkLimit >= 1.0) {
      throw new Error(`ADAPTIVE_CONTROLLER_ERROR: shrinkLimit must be between 0.0 and 1.0`);
    }
    if (config.safetyFactor <= 0.0 || config.safetyFactor > 1.0) {
      throw new Error(`ADAPTIVE_CONTROLLER_ERROR: safetyFactor must be between 0.0 and 1.0`);
    }
    this.config = config;
    this.currentDt = config.initialDt;
  }

  public initializeState(
    initialTime: number = 0.0,
    initialDt: number = this.config.initialDt,
    initialFields: Readonly<Record<string, readonly number[]>> = {},
    stateHash: string = 'checkpoint-step-0'
  ): void {
    this.history.clear();
    this.currentTime = initialTime;
    this.currentDt = initialDt;
    this.timestepIndex = 0;
    this.retryIndex = 0;
    this.currentFields = cloneControllerFields(initialFields);
    this.pendingFailedStep = null;

    this.history.pushCheckpoint({
      timestepIndex: 0,
      time: initialTime,
      dt: initialDt,
      fields: this.currentFields,
      stateHash
    });
  }

  public getHistory(): AdaptiveTimeHistory {
    return this.history;
  }

  public getState(): AdaptiveControllerState {
    return {
      timestepIndex: this.timestepIndex,
      time: this.currentTime,
      dt: this.currentDt,
      retryIndex: this.retryIndex,
      fields: cloneControllerFields(this.currentFields)
    };
  }

  public tryAdvanceStep(
    candidateDt: number,
    candidateFields: Readonly<Record<string, readonly number[]>>,
    measuredError: number,
    measuredCFL: number,
    density: readonly number[],
    limiter: LimiterReason = LimiterReason.FLOW
  ): StepAdvanceResult {
    const acceptance = AdaptiveStepAcceptancePolicy.evaluate(
      measuredError,
      this.config.targetError,
      measuredCFL,
      this.config.targetCFL,
      density
    );

    if (acceptance.accepted) {
      const previousDt = this.currentDt;
      this.timestepIndex += 1;
      this.currentTime += candidateDt;
      this.currentDt = candidateDt;
      this.currentFields = cloneControllerFields(candidateFields);
      this.pendingFailedStep = null;

      const stateHash = `checkpoint-step-${this.timestepIndex}-retry-${this.retryIndex}`;
      this.history.pushCheckpoint({
        timestepIndex: this.timestepIndex,
        time: this.currentTime,
        dt: this.currentDt,
        fields: this.currentFields,
        stateHash
      });
      this.history.append({
        timestepIndex: this.timestepIndex,
        time: this.currentTime,
        dt: this.currentDt,
        previousDt,
        candidateDt,
        accepted: true,
        rejected: false,
        retryIndex: this.retryIndex,
        CFL: measuredCFL,
        errorEstimate: measuredError,
        tolerance: this.config.targetError,
        limitingConstraint: limiter,
        failureReason: acceptance.reason,
        stateHash
      });
      this.retryIndex = 0;

      return {
        accepted: true,
        reason: acceptance.reason,
        time: this.currentTime,
        dt: this.currentDt,
        timestepIndex: this.timestepIndex,
        retryIndex: 0
      };
    }

    this.retryIndex += 1;
    this.pendingFailedStep = {
      candidateDt,
      measuredError,
      measuredCFL,
      limiter,
      reason: acceptance.reason
    };

    this.history.append({
      timestepIndex: this.timestepIndex + 1,
      time: this.currentTime,
      dt: candidateDt,
      previousDt: this.currentDt,
      candidateDt,
      accepted: false,
      rejected: true,
      retryIndex: this.retryIndex,
      CFL: measuredCFL,
      errorEstimate: measuredError,
      tolerance: this.config.targetError,
      limitingConstraint: limiter,
      failureReason: acceptance.reason,
      stateHash: `rejected-step-${this.timestepIndex + 1}-retry-${this.retryIndex}`
    });

    return {
      accepted: false,
      reason: acceptance.reason,
      time: this.currentTime,
      dt: this.currentDt,
      timestepIndex: this.timestepIndex,
      retryIndex: this.retryIndex
    };
  }

  public rollback(
    failureReason?: string,
    measuredError?: number,
    measuredCFL?: number,
    limiter: LimiterReason = LimiterReason.ACCURACY
  ): RollbackStepResult {
    if (!this.history.hasPrevious()) {
      throw new Error('ROLLBACK_FAILED: No previous checkpoint state available for rollback');
    }

    const failed = this.pendingFailedStep;
    const historyRollback = this.history.rollback();
    const checkpoint = historyRollback.restoredCheckpoint;

    if (!checkpoint) {
      throw new Error('ROLLBACK_FAILED: Checkpoint snapshot missing for state restoration');
    }

    const previousDt = failed ? failed.candidateDt : this.currentDt;
    const err = measuredError ?? failed?.measuredError ?? 0;
    const cfl = measuredCFL ?? failed?.measuredCFL ?? 0;
    const lim = failed?.limiter ?? limiter;

    let retryDt: number;
    if (err > 0 || cfl > 0) {
      retryDt = this.estimateNextDt(previousDt, err, cfl, lim).dt;
      // A rollback triggered by non-error/non-CFL failure (e.g., negative density) must strictly shrink dt
      if (retryDt >= previousDt) {
        retryDt = previousDt * this.config.shrinkLimit;
      }
    } else {
      retryDt = previousDt * this.config.shrinkLimit;
    }

    if (retryDt < this.config.minDt) {
      throw new Error(
        `MIN_TIMESTEP_REACHED: Rollback timestep dt=${retryDt} is under minimum limit minDt=${this.config.minDt}`
      );
    }

    if (!failed) {
      this.retryIndex += 1;
    }
    this.pendingFailedStep = null;
    this.currentTime = checkpoint.time;
    this.timestepIndex = checkpoint.timestepIndex;
    this.currentDt = retryDt;
    this.currentFields = cloneControllerFields(checkpoint.fields);

    return {
      restoredTime: this.currentTime,
      restoredTimestepIndex: this.timestepIndex,
      previousDt,
      retryDt,
      retryIndex: this.retryIndex,
      failureReason: failureReason ?? failed?.reason ?? 'STEP_ROLLED_BACK',
      restoredFields: cloneControllerFields(this.currentFields)
    };
  }

  public estimateInitialDt(
    dx: number,
    u_mean: number,
    soundSpeed: number,
    alpha: number
  ): { dt: number; limiter: LimiterReason } {
    // 1. Flow CFL limit: dt = CFL * dx / u_mean
    const dt_flow = u_mean > 0 ? (this.config.targetCFL * dx) / u_mean : Infinity;

    // 2. Acoustic limit: dt = CFL * dx / (u_mean + a)
    const dt_acoustic = (this.config.targetCFL * dx) / (u_mean + soundSpeed);

    // 3. Thermal diffusion limit: dt = CFL * dx^2 / alpha
    const dt_thermal = alpha > 0 ? (this.config.targetCFL * dx * dx) / alpha : Infinity;

    let dt = Math.min(dt_flow, dt_acoustic, dt_thermal);
    let limiter = LimiterReason.FLOW;

    if (dt === dt_acoustic) {
      limiter = LimiterReason.ACOUSTIC;
    } else if (dt === dt_thermal) {
      limiter = LimiterReason.THERMAL;
    }

    // Apply safety factor
    dt *= this.config.safetyFactor;

    // Boundary clamping
    if (dt < this.config.minDt) {
      dt = this.config.minDt;
    }
    if (dt > this.config.maxDt) {
      dt = this.config.maxDt;
    }

    return { dt, limiter };
  }

  public estimateNextDt(
    previousDt: number,
    measuredError: number,
    measuredCFL: number,
    limiter: LimiterReason
  ): { dt: number; limiter: LimiterReason } {
    let dt = previousDt;

    if (measuredError > 0) {
      // Error-based step update: dt_new = dt_old * safety * (tol / error)^(0.5)
      const ratio = this.config.targetError / measuredError;
      dt *= this.config.safetyFactor * Math.sqrt(ratio);
    } else if (measuredCFL > 0) {
      // CFL-based step update
      const ratio = this.config.targetCFL / measuredCFL;
      dt *= this.config.safetyFactor * ratio;
    }

    // Growth and shrink factors
    const maxAllowedGrowth = previousDt * this.config.growthLimit;
    const minAllowedShrink = previousDt * this.config.shrinkLimit;

    if (dt > maxAllowedGrowth) {
      dt = maxAllowedGrowth;
    }
    if (dt < minAllowedShrink) {
      dt = minAllowedShrink;
    }

    // Boundaries check
    if (dt < this.config.minDt) {
      throw new Error(`MIN_TIMESTEP_REACHED: Candidate timestep dt=${dt} is under minimum limit minDt=${this.config.minDt}`);
    }
    if (dt > this.config.maxDt) {
      dt = this.config.maxDt;
    }

    return { dt, limiter };
  }
}
