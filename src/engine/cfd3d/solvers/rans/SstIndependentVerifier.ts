/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-064: Independent SST k-omega Verifier
 */

import { TurbulenceModelState } from './TurbulenceModelContract';
import { RealizabilityChecker } from './RealizabilityChecker';

export interface SstIndependentVerificationResult {
  readonly isValid: boolean;
  readonly kPositivityPassed: boolean;
  readonly omegaPositivityPassed: boolean;
  readonly blendingBoundsPassed: boolean;
  readonly realizabilityPassed: boolean;
  readonly fieldIntegrityPassed: boolean;
  readonly massImbalance: number | null;
  readonly diagnostics: string[];
}

export class SstIndependentVerifier {
  public static verify(
    state: TurbulenceModelState
  ): SstIndependentVerificationResult {
    const diagnostics: string[] = [];
    let kPositivityPassed = true;
    let omegaPositivityPassed = true;
    let blendingBoundsPassed = true;
    let fieldIntegrityPassed = true;

    const k = state?.fields?.['k'];
    const omega = state?.fields?.['omega'];
    const n = Array.isArray(state?.turbulentViscosity) ? state.turbulentViscosity.length : 0;

    if (!Array.isArray(k) || !Array.isArray(omega) || k.length !== n || omega.length !== n) {
      fieldIntegrityPassed = false;
      kPositivityPassed = false;
      omegaPositivityPassed = false;
      diagnostics.push(`Independent Verification Failure: k/omega/turbulentViscosity length mismatch (n=${n})`);
    } else {
      for (let i = 0; i < n; i++) {
        if (!Number.isFinite(k[i]) || k[i] < 0) {
          kPositivityPassed = false;
          diagnostics.push(`Independent Verification Failure: negative or non-finite k at cell ${i}: ${k[i]}`);
        }
        if (!Number.isFinite(omega[i]) || omega[i] <= 0) {
          omegaPositivityPassed = false;
          diagnostics.push(`Independent Verification Failure: non-positive or non-finite omega at cell ${i}: ${omega[i]}`);
        }
        if (!Number.isFinite(state.turbulentViscosity[i]) || state.turbulentViscosity[i] < 0) {
          fieldIntegrityPassed = false;
          diagnostics.push(`Independent Verification Failure: invalid turbulentViscosity at cell ${i}: ${state.turbulentViscosity[i]}`);
        }
      }
    }

    if (!Array.isArray(state?.production) || state.production.length !== n || state.production.some(v => !Number.isFinite(v) || v < 0)) {
      fieldIntegrityPassed = false;
      diagnostics.push('Independent Verification Failure: production array invalid or contains negative/non-finite values');
    }
    if (!Array.isArray(state?.dissipation) || state.dissipation.length !== n || state.dissipation.some(v => !Number.isFinite(v) || v < 0)) {
      fieldIntegrityPassed = false;
      diagnostics.push('Independent Verification Failure: dissipation array invalid or contains negative/non-finite values');
    }

    const F1 = state?.diagnostics?.F1;
    const F2 = state?.diagnostics?.F2;
    if (Array.isArray(F1)) {
      if (F1.length !== n || F1.some(v => !Number.isFinite(v) || v < 0 || v > 1)) {
        blendingBoundsPassed = false;
        diagnostics.push('Independent Verification Failure: F1 out of [0, 1] or length mismatch');
      }
    }
    if (Array.isArray(F2)) {
      if (F2.length !== n || F2.some(v => !Number.isFinite(v) || v < 0 || v > 1)) {
        blendingBoundsPassed = false;
        diagnostics.push('Independent Verification Failure: F2 out of [0, 1] or length mismatch');
      }
    }

    const realizable = RealizabilityChecker.check(state);
    if (!realizable.realizable) {
      diagnostics.push(`Independent Verification Failure: ${realizable.detail}`);
    }

    const isValid =
      kPositivityPassed &&
      omegaPositivityPassed &&
      blendingBoundsPassed &&
      realizable.realizable &&
      fieldIntegrityPassed;

    return {
      isValid,
      kPositivityPassed,
      omegaPositivityPassed,
      blendingBoundsPassed,
      realizabilityPassed: realizable.realizable,
      fieldIntegrityPassed,
      massImbalance: null, // Not evaluated by pointwise turbulence state verifier
      diagnostics
    };
  }
}
