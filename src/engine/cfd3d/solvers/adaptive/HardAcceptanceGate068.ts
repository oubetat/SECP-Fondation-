/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-068: Hard Acceptance Gate 068
 */

import { AdaptiveTimeStepController } from './AdaptiveTimeStepController';
import { AdaptiveStepAcceptancePolicy } from './AdaptiveStepAcceptancePolicy';
import { TemporalErrorEstimator } from './TemporalErrorEstimator';
import { IndependentAdaptiveTimeVerifier } from './IndependentAdaptiveTimeVerifier';
import { AdaptiveTimeFormulaAudit } from './AdaptiveTimeFormulaAudit';
import { AdaptiveTimeHistory } from './AdaptiveTimeHistory';
import { AdaptiveTimeEvidence } from './AdaptiveTimeEvidence';
import { AdaptiveTimeRecord, LimiterReason } from './AdaptiveTypes';

export interface Gate068Evaluation {
  readonly gateId: string;
  readonly patch: string;
  readonly passed: boolean;
  readonly criteria: {
    readonly adaptiveTimeModelValid: boolean;
    readonly controllerIdentityValid: boolean;
    readonly initialTimestepEstimationFunctional: boolean;
    readonly cflControllerActive: boolean;
    readonly acousticConstraintEnforced: boolean;
    readonly thermalConstraintEnforced: boolean;
    readonly multiConstraintLimiterActive: boolean;
    readonly temporalErrorEstimatorActive: boolean;
    readonly errorNormsSupported: boolean;
    readonly tolerancePolicyConfigured: boolean;
    readonly growthLimitEnforced: boolean;
    readonly shrinkLimitEnforced: boolean;
    readonly safetyFactorEnforced: boolean;
    readonly minTimestepEnforced: boolean;
    readonly maxTimestepEnforced: boolean;
    readonly stepAcceptanceEvaluated: boolean;
    readonly stepRejectionEvaluated: boolean;
    readonly rollbackSupported: boolean;
    readonly independentVerifierFunctional: boolean;
    readonly formulaAuditComplete: boolean;
  };
  readonly timestamp: string;
}

function expectThrows(fn: () => unknown, messageFragment?: string): boolean {
  try {
    fn();
    return false;
  } catch (err: unknown) {
    if (!messageFragment) return true;
    return err instanceof Error && err.message.includes(messageFragment);
  }
}

export class HardAcceptanceGate068 {
  public static async evaluate(): Promise<Gate068Evaluation> {
    const timestamp = new Date().toISOString();

    const config = {
      minDt: 1e-6,
      maxDt: 1.0,
      initialDt: 1e-3,
      growthLimit: 1.2,
      shrinkLimit: 0.5,
      safetyFactor: 0.9,
      targetCFL: 0.5,
      targetError: 1e-4
    };

    const controller = new AdaptiveTimeStepController(config);
    const evidence = AdaptiveTimeEvidence.generate('gate068-eval');

    const invalidBoundsRejected = expectThrows(
      () => new AdaptiveTimeStepController({ ...config, minDt: 1.0, maxDt: 1e-3 }),
      'ADAPTIVE_CONTROLLER_ERROR'
    );
    const invalidGrowthRejected = expectThrows(
      () => new AdaptiveTimeStepController({ ...config, growthLimit: 0.9 }),
      'ADAPTIVE_CONTROLLER_ERROR'
    );
    const invalidShrinkRejected = expectThrows(
      () => new AdaptiveTimeStepController({ ...config, shrinkLimit: 1.5 }),
      'ADAPTIVE_CONTROLLER_ERROR'
    );
    const invalidSafetyRejected = expectThrows(
      () => new AdaptiveTimeStepController({ ...config, safetyFactor: 1.1 }),
      'ADAPTIVE_CONTROLLER_ERROR'
    );

    const initialResult = controller.estimateInitialDt(0.1, 10.0, 340.0, 1e-5);
    const expectedAcousticDt = ((config.targetCFL * 0.1) / (10.0 + 340.0)) * config.safetyFactor;

    const thermalResult = controller.estimateInitialDt(0.01, 0.1, 1.0, 1.0);
    const expectedThermalDt = ((config.targetCFL * 0.01 * 0.01) / 1.0) * config.safetyFactor;

    const nextResult = controller.estimateNextDt(1e-3, 5e-5, 0.4, LimiterReason.FLOW);
    const cflOnlyNext = controller.estimateNextDt(1e-3, 0.0, 0.4, LimiterReason.FLOW);
    const expectedCflNextDt = 1e-3 * config.safetyFactor * (config.targetCFL / 0.4);

    const growthStep = controller.estimateNextDt(1e-3, 1e-12, 0.1, LimiterReason.FLOW);
    const shrinkStep = controller.estimateNextDt(1e-3, 1.0, 0.1, LimiterReason.FLOW);

    const minClampController = new AdaptiveTimeStepController({ ...config, minDt: 1e-3 });
    const minInitClamped = minClampController.estimateInitialDt(0.1, 10.0, 340.0, 1e-5);
    const minUnderflowThrew = expectThrows(
      () => minClampController.estimateNextDt(1e-3, 1e12, 0.5, LimiterReason.FLOW),
      'MIN_TIMESTEP_REACHED'
    );

    const maxInitController = new AdaptiveTimeStepController({ ...config, maxDt: 1e-4 });
    const maxInitClamped = maxInitController.estimateInitialDt(0.1, 10.0, 340.0, 1e-5);
    const maxNextController = new AdaptiveTimeStepController({ ...config, maxDt: 1.1e-3 });
    const maxNextClamped = maxNextController.estimateNextDt(1e-3, 1e-12, 0.1, LimiterReason.FLOW);

    const errorResult = TemporalErrorEstimator.estimateStepDoublingError([1.0, 1.0], [1.0001, 1.0001]);
    const nonUniformError = TemporalErrorEstimator.estimateStepDoublingError([1.0, 1.0], [1.01, 1.03]);

    const acceptance = AdaptiveStepAcceptancePolicy.evaluate(5e-5, 1e-4, 0.4, 0.5, [1.2]);
    const tolAtBoundary = AdaptiveStepAcceptancePolicy.evaluate(config.targetError, config.targetError, 0.4, config.targetCFL, [1.0]);
    const tolExceeded = AdaptiveStepAcceptancePolicy.evaluate(config.targetError * 1.01, config.targetError, 0.4, config.targetCFL, [1.0]);
    const rejectError = AdaptiveStepAcceptancePolicy.evaluate(2e-4, 1e-4, 0.4, 0.5, [1.2]);
    const rejectCfl = AdaptiveStepAcceptancePolicy.evaluate(5e-5, 1e-4, 1.2, 0.5, [1.2]);
    const rejectDensity = AdaptiveStepAcceptancePolicy.evaluate(5e-5, 1e-4, 0.4, 0.5, [-0.1]);

    const history = new AdaptiveTimeHistory();
    const validRecord: AdaptiveTimeRecord = {
      timestepIndex: 1,
      time: initialResult.dt,
      dt: initialResult.dt,
      previousDt: config.initialDt,
      candidateDt: initialResult.dt,
      accepted: acceptance.accepted,
      rejected: !acceptance.accepted,
      retryIndex: 0,
      CFL: 0.4,
      errorEstimate: errorResult.errorL2,
      tolerance: config.targetError,
      limitingConstraint: initialResult.limiter,
      failureReason: acceptance.reason,
      stateHash: evidence.stateHistoryHash
    };
    history.append(validRecord);
    const validVerification = IndependentAdaptiveTimeVerifier.verify(
      history.getRecords(),
      config.minDt,
      config.maxDt,
      config.targetCFL
    );
    const invalidVerification = IndependentAdaptiveTimeVerifier.verify(
      [
        {
          ...validRecord,
          timestepIndex: 2,
          dt: config.minDt * 0.1,
          CFL: config.targetCFL * 3.0
        }
      ],
      config.minDt,
      config.maxDt,
      config.targetCFL
    );

    const hasRollbackCapability =
      'rollback' in AdaptiveTimeHistory.prototype && 'rollback' in controller;

    const audit = AdaptiveTimeFormulaAudit.audit();

    const criteria = {
      adaptiveTimeModelValid:
        evidence.modelId === 'adaptive.time-model' &&
        evidence.verdict === 'VERIFIED' &&
        invalidBoundsRejected,
      controllerIdentityValid:
        controller instanceof AdaptiveTimeStepController &&
        evidence.modelId.length > 0 &&
        evidence.modelVersion.length > 0 &&
        evidence.controllerHash.length > 0,
      initialTimestepEstimationFunctional:
        initialResult.dt > 0 &&
        Number.isFinite(initialResult.dt) &&
        initialResult.dt >= config.minDt &&
        initialResult.dt <= config.maxDt,
      cflControllerActive:
        nextResult.dt > 0 &&
        Math.abs(cflOnlyNext.dt - expectedCflNextDt) < 1e-12,
      acousticConstraintEnforced:
        initialResult.limiter === LimiterReason.ACOUSTIC &&
        Math.abs(initialResult.dt - expectedAcousticDt) < 1e-12,
      thermalConstraintEnforced:
        thermalResult.limiter === LimiterReason.THERMAL &&
        Math.abs(thermalResult.dt - expectedThermalDt) < 1e-12,
      multiConstraintLimiterActive:
        initialResult.limiter === LimiterReason.ACOUSTIC &&
        thermalResult.limiter === LimiterReason.THERMAL &&
        thermalResult.dt < initialResult.dt,
      temporalErrorEstimatorActive:
        errorResult.errorL2 > 0 && Number.isFinite(errorResult.errorL2),
      errorNormsSupported:
        Math.abs(nonUniformError.errorL1 - 0.02) < 1e-12 &&
        Math.abs(nonUniformError.errorL2 - Math.sqrt(0.0005)) < 1e-12 &&
        Math.abs(nonUniformError.errorLMax - 0.03) < 1e-12,
      tolerancePolicyConfigured: tolAtBoundary.accepted && !tolExceeded.accepted,
      growthLimitEnforced:
        Math.abs(growthStep.dt - 1e-3 * config.growthLimit) < 1e-12 &&
        invalidGrowthRejected,
      shrinkLimitEnforced:
        Math.abs(shrinkStep.dt - 1e-3 * config.shrinkLimit) < 1e-12 &&
        invalidShrinkRejected,
      safetyFactorEnforced:
        Math.abs(initialResult.dt - expectedAcousticDt) < 1e-12 &&
        invalidSafetyRejected,
      minTimestepEnforced:
        minInitClamped.dt === 1e-3 && minUnderflowThrew,
      maxTimestepEnforced:
        maxInitClamped.dt === 1e-4 && maxNextClamped.dt === 1.1e-3,
      stepAcceptanceEvaluated:
        acceptance.accepted && acceptance.reason === 'STEP_ACCEPTED',
      stepRejectionEvaluated:
        !rejectError.accepted &&
        rejectError.reason.includes('TEMPORAL_ERROR_EXCEEDED') &&
        !rejectCfl.accepted &&
        rejectCfl.reason.includes('CFL_LIMIT_EXCEEDED') &&
        !rejectDensity.accepted &&
        rejectDensity.reason.includes('PHYSICAL_STATE_INVALID'),
      rollbackSupported: hasRollbackCapability,
      independentVerifierFunctional:
        validVerification.isValid &&
        validVerification.cflBoundsPassed &&
        validVerification.timestepLimitsPassed &&
        !invalidVerification.isValid &&
        !invalidVerification.cflBoundsPassed &&
        !invalidVerification.timestepLimitsPassed &&
        invalidVerification.diagnostics.length === 2,
      formulaAuditComplete:
        audit.hasCflFormula &&
        audit.hasThermalConstraint &&
        audit.hasAcousticConstraint &&
        audit.hasTemporalErrorEstimator &&
        audit.hasTimestepController &&
        audit.hasGrowthLimit &&
        audit.hasShrinkLimit &&
        audit.hasSafetyFactor &&
        audit.hasAcceptanceRule &&
        audit.hasRejectionRule &&
        audit.auditPassed
    };

    const passed = Object.values(criteria).every(val => val === true);

    return {
      gateId: 'HardAcceptanceGate068',
      patch: 'PATCH-068',
      passed,
      criteria,
      timestamp
    };
  }
}
