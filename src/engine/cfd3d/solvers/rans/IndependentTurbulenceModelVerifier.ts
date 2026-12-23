/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-063: Independent Turbulence Model Verifier
 */

import { TurbulenceModel, TurbulenceModelState, TurbulenceModelStatus } from './TurbulenceModelContract';
import { ModelBoundChecker } from './ModelBoundChecker';
import { RealizabilityChecker } from './RealizabilityChecker';

export interface IndependentModelVerificationResult {
  readonly isValid: boolean;
  readonly boundsPassed: boolean;
  readonly realizabilityPassed: boolean;
  readonly dimensionalIntegrity: boolean;
  readonly productionCapable: boolean;
  readonly pdeDiscretizationComplete: boolean;
  readonly modelStatus: string;
  readonly diagnostics: string[];
}

export class IndependentTurbulenceModelVerifier {
  public static verify(
    model: TurbulenceModel,
    state: TurbulenceModelState
  ): IndependentModelVerificationResult {
    const diagnostics: string[] = [];

    // 1. Independent Bounds Check
    const bounds = ModelBoundChecker.check(state);
    if (!bounds.valid) {
      diagnostics.push(`Bounds violation: ${bounds.detail}`);
    }

    // 2. Realizability Check
    const realizable = RealizabilityChecker.check(state);
    if (!realizable.realizable) {
      diagnostics.push(`Realizability violation: ${realizable.detail}`);
    }

    // 3. Dimensional & array-size integrity check across all state fields
    const cellCount = state.turbulentViscosity.length;
    let dimensionalIntegrity = true;
    for (const key of Object.keys(state.fields)) {
      if (state.fields[key].length !== cellCount) {
        dimensionalIntegrity = false;
        diagnostics.push(`Dimensional mismatch: Field ${key} has length ${state.fields[key].length}, expected ${cellCount}`);
      }
    }
    if (!Array.isArray(state.production) || state.production.length !== cellCount || state.production.some(v => !Number.isFinite(v))) {
      dimensionalIntegrity = false;
      diagnostics.push(`Dimensional mismatch or non-finite values in production (expected length ${cellCount})`);
    }
    if (!Array.isArray(state.dissipation) || state.dissipation.length !== cellCount || state.dissipation.some(v => !Number.isFinite(v) || v < 0)) {
      dimensionalIntegrity = false;
      diagnostics.push(`Dimensional mismatch or negative/non-finite values in dissipation (expected length ${cellCount})`);
    }
    if (state.reynoldsStress) {
      const stressKeys = ['Rxx', 'Ryy', 'Rzz', 'Rxy', 'Rxz', 'Ryz'] as const;
      for (const sk of stressKeys) {
        if (state.reynoldsStress[sk].length !== cellCount) {
          dimensionalIntegrity = false;
          diagnostics.push(`Dimensional mismatch: reynoldsStress.${sk} has length ${state.reynoldsStress[sk].length}, expected ${cellCount}`);
        }
      }
    }
    const diagDensity = state.diagnostics?.density;
    if (diagDensity !== undefined && (typeof diagDensity !== 'number' || !Number.isFinite(diagDensity) || diagDensity <= 0)) {
      dimensionalIntegrity = false;
      diagnostics.push(`Invalid density in diagnostics: ${String(diagDensity)}`);
    }

    const capHook = (model as unknown as { isProductionCapable?: () => boolean }).isProductionCapable;
    const hookAllows = typeof capHook === 'function' ? capHook.call(model) === true : true;
    const pdeDiscretizationComplete = typeof capHook === 'function' ? hookAllows : model.status !== TurbulenceModelStatus.UNPROVEN;
    const productionCapable =
      hookAllows &&
      (model.status === TurbulenceModelStatus.VERIFIED || model.status === TurbulenceModelStatus.VALIDATED);

    if (!pdeDiscretizationComplete) {
      diagnostics.push(`INCOMPLETE_CAPABILITY: ${model.modelId} does not implement production PDE transport discretization`);
    }

    const isValid = bounds.valid && realizable.realizable && dimensionalIntegrity;

    return {
      isValid,
      boundsPassed: bounds.valid,
      realizabilityPassed: realizable.realizable,
      dimensionalIntegrity,
      productionCapable,
      pdeDiscretizationComplete,
      modelStatus: model.status,
      diagnostics
    };
  }
}
