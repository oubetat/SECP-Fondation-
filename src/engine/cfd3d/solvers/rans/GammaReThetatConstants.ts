/**
 * SECP Industrial OS v2 — Phase 4 CFD (Mission M042)
 * Langtry–Menter (2009) / Menter–Langtry (2015) γ–Reθt SST Transition Constants
 *
 * References:
 *   - Langtry, R.B. & Menter, F.R. (2009), AIAA Journal 47(12), 2894–2906.
 *   - Menter, F.R. et al. (2015), Flow, Turbulence and Combustion 95, 583–619.
 */

export interface GammaReThetatConstants {
  readonly ca1: number;
  readonly ca2: number;
  readonly ce1: number;
  readonly ce2: number;
  readonly cThetaT: number;
  readonly sigmaF: number;
  readonly sigmaThetaT: number;
  readonly s1: number;
  readonly fOnsetDiv: number;
  readonly sepDiv: number;
  readonly minDkFactor: number;
  readonly gammaMin: number;
  readonly gammaMax: number;
  readonly gammaEffMax: number;
  readonly reThetaTMin: number;
  readonly reThetaTMax: number;
  readonly defaultGammaInlet: number;
  readonly minTuPercent: number;
  readonly maxTuPercent: number;
  readonly lambdaThetaBound: number;
  readonly timeScaleCoeff: number;
  readonly constantsHash: string;
}

export const GAMMA_RETHETA_CONSTANTS: GammaReThetatConstants = {
  ca1: 2.0,
  ca2: 0.06,
  ce1: 1.0,
  ce2: 50.0,
  cThetaT: 0.03,
  sigmaF: 1.0,
  sigmaThetaT: 2.0,
  s1: 2.0,
  fOnsetDiv: 2.193,
  sepDiv: 3.235,
  minDkFactor: 0.1,
  gammaMin: 1e-4,
  gammaMax: 1.0,
  gammaEffMax: 2.0,
  reThetaTMin: 20.0,
  reThetaTMax: 2500.0,
  defaultGammaInlet: 1.0,
  minTuPercent: 0.027,
  maxTuPercent: 20.0,
  lambdaThetaBound: 0.1,
  timeScaleCoeff: 500.0,
  constantsHash: 'menter-langtry-2015-gamma-rethetat-v1'
};
