/**
 * SECP Industrial OS v2 — Phase 4 CFD (Mission M042)
 * State helpers, validation, and transition onset diagnostics for γ–Reθt SST.
 */

import { TurbulenceModelState } from './TurbulenceModelContract';
import { GAMMA_RETHETA_CONSTANTS } from './GammaReThetatConstants';

export interface GammaReThetatEvidence {
  readonly modelId: 'rans.gamma-retheta-sst';
  readonly constantsHash: string;
  readonly gammaInlet: number;
  readonly reThetaTInlet: number;
  readonly gammaMin: number;
  readonly gammaMax: number;
  readonly gammaMean: number;
  readonly gammaEffMin: number;
  readonly gammaEffMax: number;
  readonly reThetaTMin: number;
  readonly reThetaTMax: number;
  readonly reThetaTMean: number;
  readonly laminarFraction: number;
  readonly transitionalFraction: number;
  readonly turbulentFraction: number;
  readonly separationTriggeredCells: number;
  readonly transitionOnsetXOverC: number | null;
}

export interface TransitionOnsetSummary {
  readonly transitionOnsetXOverC: number | null;
  readonly lsbDetected: boolean;
  readonly laminarCells: number;
  readonly transitionalCells: number;
  readonly turbulentCells: number;
}

export function validateGammaReThetatFields(state: TurbulenceModelState): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!state || !state.fields || !Array.isArray(state.turbulentViscosity)) {
    return { valid: false, errors: ['INVALID_STATE: Missing fields or turbulentViscosity'] };
  }
  const n = state.turbulentViscosity.length;
  const k = state.fields['k'];
  const omega = state.fields['omega'];
  const gamma = state.fields['gamma'];
  const reThetaT = state.fields['reThetaT'];

  if (!Array.isArray(k) || !Array.isArray(omega) || !Array.isArray(gamma) || !Array.isArray(reThetaT)) {
    errors.push('Missing one or more required fields: k, omega, gamma, reThetaT');
    return { valid: false, errors };
  }
  if (k.length !== n || omega.length !== n || gamma.length !== n || reThetaT.length !== n) {
    errors.push(`Field length mismatch: k=${k.length}, omega=${omega.length}, gamma=${gamma.length}, reThetaT=${reThetaT.length}, nut=${n}`);
  }
  for (let i = 0; i < Math.min(n, gamma.length); i++) {
    if (!Number.isFinite(k[i]) || k[i] < 0) {
      errors.push(`Invalid or negative k at cell ${i}`);
      break;
    }
    if (!Number.isFinite(omega[i]) || omega[i] <= 0) {
      errors.push(`Invalid or non-positive omega at cell ${i}`);
      break;
    }
    if (!Number.isFinite(gamma[i]) || gamma[i] < 0 || gamma[i] > GAMMA_RETHETA_CONSTANTS.gammaMax + 1e-9) {
      errors.push(`Invalid gamma=${gamma[i]} at cell ${i} (expected [0, 1])`);
      break;
    }
    if (!Number.isFinite(reThetaT[i]) || reThetaT[i] < 0) {
      errors.push(`Invalid or negative reThetaT=${reThetaT[i]} at cell ${i}`);
      break;
    }
    if (!Number.isFinite(state.turbulentViscosity[i]) || state.turbulentViscosity[i] < 0) {
      errors.push(`Invalid or negative turbulentViscosity at cell ${i}`);
      break;
    }
  }
  return { valid: errors.length === 0, errors };
}

export function summarizeTransitionField(
  gamma: readonly number[],
  gammaEff: readonly number[],
  reThetaT: readonly number[],
  cellCentroidsX?: readonly number[],
  chord: number = 1.0,
  xLeadingEdge: number = 0.0,
  wallAdjacentMask?: readonly boolean[]
): GammaReThetatEvidence {
  const n = gamma.length;
  let gMin = Infinity, gMax = -Infinity, gSum = 0;
  let geMin = Infinity, geMax = -Infinity;
  let rMin = Infinity, rMax = -Infinity, rSum = 0;
  let lam = 0, trans = 0, turb = 0, sepTrig = 0;
  let minTransX = Infinity;

  for (let i = 0; i < n; i++) {
    const g = gamma[i] ?? 0;
    const ge = gammaEff[i] ?? g;
    const r = reThetaT[i] ?? 0;
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
    gSum += g;
    if (ge < geMin) geMin = ge;
    if (ge > geMax) geMax = ge;
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    rSum += r;
    if (ge > g + 1e-3) sepTrig++;

    const consider = !wallAdjacentMask || wallAdjacentMask[i];
    if (consider) {
      if (ge < 0.2) lam++;
      else if (ge <= 0.8) trans++;
      else turb++;

      if (ge >= 0.2 && ge <= 0.8 && cellCentroidsX && i < cellCentroidsX.length && chord > 1e-9) {
        const xc = (cellCentroidsX[i] - xLeadingEdge) / chord;
        if (xc >= 0 && xc <= 1.0 && xc < minTransX) {
          minTransX = xc;
        }
      }
    }
  }
  const denom = Math.max(lam + trans + turb, 1);
  return {
    modelId: 'rans.gamma-retheta-sst',
    constantsHash: GAMMA_RETHETA_CONSTANTS.constantsHash,
    gammaInlet: GAMMA_RETHETA_CONSTANTS.defaultGammaInlet,
    reThetaTInlet: n > 0 ? rSum / n : 0,
    gammaMin: Number.isFinite(gMin) ? gMin : 0,
    gammaMax: Number.isFinite(gMax) ? gMax : 0,
    gammaMean: n > 0 ? gSum / n : 0,
    gammaEffMin: Number.isFinite(geMin) ? geMin : 0,
    gammaEffMax: Number.isFinite(geMax) ? geMax : 0,
    reThetaTMin: Number.isFinite(rMin) ? rMin : 0,
    reThetaTMax: Number.isFinite(rMax) ? rMax : 0,
    reThetaTMean: n > 0 ? rSum / n : 0,
    laminarFraction: lam / denom,
    transitionalFraction: trans / denom,
    turbulentFraction: turb / denom,
    separationTriggeredCells: sepTrig,
    transitionOnsetXOverC: Number.isFinite(minTransX) ? minTransX : null
  };
}
