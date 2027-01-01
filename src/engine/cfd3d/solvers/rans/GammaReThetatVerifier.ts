/**
 * SECP Industrial OS v2 — Phase 4 CFD (Mission M042)
 * Independent verifier for the γ–Reθt SST transition model state & correlations.
 */

import { TurbulenceModelState } from './TurbulenceModelContract';
import { GAMMA_RETHETA_CONSTANTS } from './GammaReThetatConstants';
import { validateGammaReThetatFields } from './GammaReThetatState';
import { computeFLength, computeReThetaC, computeReThetaTEq } from './GammaReThetatCorrelations';

export interface GammaReThetatVerificationReport {
  readonly isValid: boolean;
  readonly fieldsValid: boolean;
  readonly gammaBounded: boolean;
  readonly gammaEffBounded: boolean;
  readonly reThetaTBounded: boolean;
  readonly correlationsMonotonic: boolean;
  readonly diagnostics: string[];
}

export class GammaReThetatVerifier {
  public static verify(state: TurbulenceModelState): GammaReThetatVerificationReport {
    const diagnostics: string[] = [];
    const fieldCheck = validateGammaReThetatFields(state);
    if (!fieldCheck.valid) {
      diagnostics.push(...fieldCheck.errors);
    }

    const gamma = state?.fields?.['gamma'] ?? [];
    const reThetaT = state?.fields?.['reThetaT'] ?? [];
    const gammaEffRaw = state?.diagnostics?.['gammaEff'];
    const gammaEff = Array.isArray(gammaEffRaw) ? gammaEffRaw : gamma;

    let gammaBounded = gamma.length > 0;
    for (let i = 0; i < gamma.length; i++) {
      if (!Number.isFinite(gamma[i]) || gamma[i] < 0 || gamma[i] > GAMMA_RETHETA_CONSTANTS.gammaMax + 1e-8) {
        gammaBounded = false;
        diagnostics.push(`GAMMA_OUT_OF_BOUNDS at cell ${i}: ${gamma[i]}`);
        break;
      }
    }

    let gammaEffBounded = gammaEff.length > 0;
    for (let i = 0; i < gammaEff.length; i++) {
      if (!Number.isFinite(gammaEff[i]) || gammaEff[i] < 0 || gammaEff[i] > GAMMA_RETHETA_CONSTANTS.gammaEffMax + 1e-8) {
        gammaEffBounded = false;
        diagnostics.push(`GAMMA_EFF_OUT_OF_BOUNDS at cell ${i}: ${gammaEff[i]}`);
        break;
      }
    }

    let reThetaTBounded = reThetaT.length > 0;
    for (let i = 0; i < reThetaT.length; i++) {
      if (!Number.isFinite(reThetaT[i]) || reThetaT[i] < 0 || reThetaT[i] > GAMMA_RETHETA_CONSTANTS.reThetaTMax * 2.0) {
        reThetaTBounded = false;
        diagnostics.push(`RE_THETA_T_OUT_OF_BOUNDS at cell ${i}: ${reThetaT[i]}`);
        break;
      }
    }

    // Spot-check empirical correlation sanity (low Tu -> higher Re_theta_t than high Tu)
    const rLowTu = computeReThetaTEq(0.1, 0.0);
    const rHighTu = computeReThetaTEq(2.0, 0.0);
    const fLenLow = computeFLength(300.0);
    const fLenHigh = computeFLength(1300.0);
    const rCrit = computeReThetaC(500.0);
    const correlationsMonotonic =
      Number.isFinite(rLowTu) &&
      Number.isFinite(rHighTu) &&
      rLowTu > rHighTu &&
      fLenLow > fLenHigh &&
      rCrit > 0 &&
      rCrit < 500.0;
    if (!correlationsMonotonic) {
      diagnostics.push('CORRELATION_SANITY_CHECK_FAILED');
    }

    const isValid =
      fieldCheck.valid &&
      gammaBounded &&
      gammaEffBounded &&
      reThetaTBounded &&
      correlationsMonotonic;

    return {
      isValid,
      fieldsValid: fieldCheck.valid,
      gammaBounded,
      gammaEffBounded,
      reThetaTBounded,
      correlationsMonotonic,
      diagnostics
    };
  }
}
