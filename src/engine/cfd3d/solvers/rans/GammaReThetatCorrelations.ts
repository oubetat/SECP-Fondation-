/**
 * SECP Industrial OS v2 — Phase 4 CFD (Mission M042)
 * Empirical Correlations for the Langtry–Menter (2009) / Menter–Langtry (2015)
 * γ–Reθt Transition Model.
 */

import { GAMMA_RETHETA_CONSTANTS, GammaReThetatConstants } from './GammaReThetatConstants';

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return val < min ? min : val > max ? max : val;
}

/**
 * Local turbulence intensity in percent: Tu = 100 * sqrt(2k/3) / U.
 * Clamped to [minTuPercent, maxTuPercent] per Langtry–Menter (2009).
 */
export function computeLocalTuPercent(
  k: number,
  speed: number,
  c: GammaReThetatConstants = GAMMA_RETHETA_CONSTANTS
): number {
  const safeK = Math.max(0.0, Number.isFinite(k) ? k : 0.0);
  const safeU = Math.max(Math.abs(Number.isFinite(speed) ? speed : 0.0), 1e-6);
  const tu = (100.0 * Math.sqrt((2.0 / 3.0) * safeK)) / safeU;
  return clamp(tu, c.minTuPercent, c.maxTuPercent);
}

/**
 * Pressure-gradient correction factor F(lambda_theta) per Langtry–Menter (2009) Eq. (13).
 */
export function computeFLambda(
  lambdaTheta: number,
  c: GammaReThetatConstants = GAMMA_RETHETA_CONSTANTS
): number {
  const lam = clamp(lambdaTheta, -c.lambdaThetaBound, c.lambdaThetaBound);
  if (lam <= 0.0) {
    const f = 1.0 - (-12.986 * lam - 123.66 * lam * lam - 405.689 * lam * lam * lam) * Math.exp(-Math.pow(1.0 / 1.5, 1.5));
    return clamp(f, 0.25, 2.5);
  }
  return clamp(1.0 + 0.275 * (1.0 - Math.exp(-35.0 * lam)) * Math.exp(-2.0 * lam), 0.25, 2.5);
}

/**
 * Equilibrium transition onset momentum-thickness Reynolds number Re_theta_t_eq(Tu, lambda_theta).
 * Langtry–Menter (2009) Eq. (12).
 */
export function computeReThetaTEq(
  tuPercent: number,
  lambdaTheta: number = 0.0,
  c: GammaReThetatConstants = GAMMA_RETHETA_CONSTANTS
): number {
  const tu = clamp(tuPercent, c.minTuPercent, c.maxTuPercent);
  const lam = clamp(lambdaTheta, -c.lambdaThetaBound, c.lambdaThetaBound);

  let fLam: number;
  if (lam <= 0.0) {
    fLam =
      1.0 -
      (-12.986 * lam - 123.66 * lam * lam - 405.689 * lam * lam * lam) *
        Math.exp(-Math.pow(tu / 1.5, 1.5));
  } else {
    fLam = 1.0 + 0.275 * (1.0 - Math.exp(-35.0 * lam)) * Math.exp(-tu / 0.5);
  }

  let reTheta: number;
  if (tu <= 1.3) {
    reTheta = (1173.51 - 589.428 * tu + 0.2196 / (tu * tu)) * fLam;
  } else {
    reTheta = 331.5 * Math.pow(tu - 0.5658, -0.671) * fLam;
  }
  return clamp(reTheta, c.reThetaTMin, c.reThetaTMax);
}

/**
 * Critical momentum-thickness Reynolds number Re_theta_c(Re_theta_t).
 * Langtry–Menter (2009) Eq. (16) empirical correlation.
 */
export function computeReThetaC(
  reThetaT: number,
  c: GammaReThetatConstants = GAMMA_RETHETA_CONSTANTS
): number {
  const r = clamp(reThetaT, c.reThetaTMin, c.reThetaTMax);
  if (r <= 1870.0) {
    const val =
      r - (396.035e-2 - 120.656e-4 * r + 868.23e-6 * r * r - 696.506e-9 * r * r * r + 174.105e-12 * Math.pow(r, 4));
    return Math.max(10.0, val);
  }
  return Math.max(10.0, r - (593.11 + (r - 1870.0) * 0.482));
}

/**
 * Transition length function F_length(Re_theta_t).
 * Langtry–Menter (2009) Eq. (15) empirical correlation.
 */
export function computeFLength(
  reThetaT: number,
  c: GammaReThetatConstants = GAMMA_RETHETA_CONSTANTS
): number {
  const r = clamp(reThetaT, c.reThetaTMin, c.reThetaTMax);
  if (r < 400.0) {
    return clamp(39.8189 - 0.011927 * r - 0.000132567 * r * r, 0.1, 45.0);
  }
  if (r < 596.0) {
    return clamp(263.404 - 1.23939 * r + 0.00194548 * r * r - 1.01695e-6 * r * r * r, 0.1, 45.0);
  }
  if (r < 1200.0) {
    return clamp(0.5 - 3.0e-4 * (r - 596.0), 0.1, 45.0);
  }
  return 0.3188;
}

/**
 * Blending function F_theta_t protecting boundary layers from freestream Re_theta_t diffusion.
 * Langtry–Menter (2009) Eq. (9).
 */
export function computeFThetaT(
  rho: number,
  mu: number,
  speed: number,
  omega: number,
  vorticity: number,
  wallDist: number,
  gamma: number,
  reThetaT: number,
  c: GammaReThetatConstants = GAMMA_RETHETA_CONSTANTS
): number {
  const safeU2 = Math.max(speed * speed, 1e-12);
  const safeMu = Math.max(mu, 1e-12);
  const safeRho = Math.max(rho, 1e-12);
  const y = Math.max(wallDist, 1e-10);
  const g = clamp(gamma, 0.0, 1.0);
  const rT = clamp(reThetaT, c.reThetaTMin, c.reThetaTMax);

  const reOmega = (safeRho * Math.max(omega, 0.0) * y * y) / safeMu;
  const fWake = Math.exp(-Math.pow(reOmega / 1e5, 2));
  // Langtry-Menter (2009) Eq. (10): delta = (50*Omega*y/U) * 7.5 * (mu*Re_theta_t/(rho*U)) = 375*Omega*mu*Re_theta_t*y/(rho*U^2) [m]
  const delta = (375.0 * Math.max(vorticity, 0.0) * safeMu * rT * y) / (safeRho * safeU2);
  // M042-C Fix F2: removed spurious (0.09/0.15)*7.5 = 4.5x inflation of delta
  const yOverDelta = clamp(y / Math.max(delta, 1e-12), 0.0, 20.0);
  const term1 = fWake * Math.exp(-Math.pow(yOverDelta, 4));
  const invCe2 = 1.0 / c.ce2;
  const ratio = (g - invCe2) / Math.max(1.0 - invCe2, 1e-6);
  const term2 = 1.0 - ratio * ratio;
  return clamp(Math.max(term1, term2), 0.0, 1.0);
}

/**
 * Computes exact Langtry-Menter (2009) Eq. (14) streamwise velocity gradient
 * dU/ds = (1 / U^2) * sum_{i,j} u_i * u_j * (du_j / dx_i) [s^-1].
 */
export function computeStreamwiseVelocityGradient(
  gradU: readonly (readonly [number, number, number])[] | undefined,
  uVec: readonly [number, number, number] | undefined
): number {
  if (!gradU || !uVec) return 0.0;
  const u0 = uVec[0] ?? 0.0;
  const u1 = uVec[1] ?? 0.0;
  const u2 = uVec[2] ?? 0.0;
  const uSq = u0 * u0 + u1 * u1 + u2 * u2;
  if (!Number.isFinite(uSq) || uSq < 1e-12) return 0.0;
  const uArr = [u0, u1, u2];
  let num = 0.0;
  for (let i = 0; i < 3; i++) {
    const ui = uArr[i];
    for (let j = 0; j < 3; j++) {
      const gji = gradU[j]?.[i] ?? 0.0;
      if (!Number.isFinite(gji)) return 0.0;
      num += ui * uArr[j] * gji;
    }
  }
  return Number.isFinite(num) ? num / uSq : 0.0;
}

/**
 * Solves the coupled Langtry-Menter (2009) Eq. (11)-(13) pressure-gradient parameter
 * lambda_theta = clamp((theta_t^2 / nu) * (dU/ds), -0.1, +0.1) via damped fixed-point iteration
 * using Re_theta_t_eq(Tu, lambda_theta) = (U * theta_t) / nu.
 */
export function solvePressureGradientLambdaTheta(params: {
  rho: number;
  mu: number;
  k: number;
  speed: number;
  dUds: number;
  constants?: GammaReThetatConstants;
}): number {
  const c = params.constants ?? GAMMA_RETHETA_CONSTANTS;
  if (!Number.isFinite(params.dUds) || Math.abs(params.dUds) < 1e-15) return 0.0;
  const safeU = Math.max(Number.isFinite(params.speed) ? Math.abs(params.speed) : 0.0, 1e-6);
  const safeRho = Math.max(Number.isFinite(params.rho) ? params.rho : 1.0, 1e-12);
  const safeMu = Math.max(Number.isFinite(params.mu) ? params.mu : 1e-6, 1e-12);
  const nu = safeMu / safeRho;
  const tu = computeLocalTuPercent(params.k, safeU, c);

  let lam = 0.0;
  for (let it = 0; it < 24; it++) {
    const reT = computeReThetaTEq(tu, lam, c);
    const thetaT = (reT * nu) / safeU;
    const rawLam = ((thetaT * thetaT) / Math.max(nu, 1e-15)) * params.dUds;
    const nextLam = clamp(rawLam, -c.lambdaThetaBound, c.lambdaThetaBound);
    if (Math.abs(nextLam - lam) < 1e-6) {
      lam = nextLam;
      break;
    }
    lam = 0.5 * lam + 0.5 * nextLam;
  }
  return clamp(lam, -c.lambdaThetaBound, c.lambdaThetaBound);
}

export interface TransitionLocalEval {
  readonly reV: number;
  readonly rT: number;
  readonly rY: number;
  readonly tuPercent: number;
  readonly lambdaTheta: number;
  readonly reThetaTEq: number;
  readonly reThetaC: number;
  readonly fLength: number;
  readonly fOnset: number;
  readonly fTurb: number;
  readonly fReattach: number;
  readonly fThetaT: number;
  readonly f3: number;
  readonly gammaSep: number;
  readonly gammaEff: number;
  readonly pGammaExplicit: number;
  readonly sLinGamma: number;
  readonly pThetaTExplicit: number;
  readonly sLinThetaT: number;
}

/**
 * Evaluates all local γ–Reθt correlations and Patankar-linearized source terms for one cell.
 */
export function evaluateLocalTransition(params: {
  rho: number;
  mu: number;
  k: number;
  omega: number;
  gamma: number;
  reThetaT: number;
  strainRate: number;
  vorticity: number;
  speed: number;
  wallDist: number;
  lambdaTheta?: number;
  constants?: GammaReThetatConstants;
}): TransitionLocalEval {
  const c = params.constants ?? GAMMA_RETHETA_CONSTANTS;
  const rho = Math.max(params.rho, 1e-12);
  const mu = Math.max(params.mu, 1e-12);
  const k = Math.max(params.k, 1e-12);
  const omega = Math.max(params.omega, 1e-10);
  const gamma = clamp(params.gamma, c.gammaMin, c.gammaMax);
  const reThetaT = clamp(params.reThetaT, c.reThetaTMin, c.reThetaTMax);
  const S = Math.max(params.strainRate, 0.0);
  const Omega = Math.max(params.vorticity, 0.0);
  const U = Math.max(params.speed, 1e-6);
  const y = Math.max(params.wallDist, 1e-10);

  const reV = (rho * y * y * S) / mu;
  const rT = (rho * k) / (mu * omega);
  const rY = (rho * y * Math.sqrt(k)) / mu;
  const tuPercent = computeLocalTuPercent(k, U, c);
  const lambdaTheta = clamp(params.lambdaTheta ?? 0.0, -c.lambdaThetaBound, c.lambdaThetaBound);
  const reThetaTEq = computeReThetaTEq(tuPercent, lambdaTheta, c);
  const reThetaC = computeReThetaC(reThetaT, c);
  const fLength = computeFLength(reThetaT, c);

  const fOnset1 = reV / Math.max(c.fOnsetDiv * reThetaC, 1e-6);
  const fOnset2 = Math.min(Math.max(fOnset1, Math.pow(Math.min(fOnset1, 10.0), 4)), 2.0);
  const fOnset3 = Math.max(1.0 - Math.pow(Math.min(rT / 2.5, 10.0), 3), 0.0);
  const fOnset = Math.max(fOnset2 - fOnset3, 0.0);

  const fTurb = Math.exp(-Math.pow(Math.min(rT / 4.0, 10.0), 4));
  const fReattach = Math.exp(-Math.pow(Math.min(rT / 20.0, 10.0), 4));
  const fThetaT = computeFThetaT(rho, mu, U, omega, Omega, y, gamma, reThetaT, c);
  const f3 = Math.exp(-Math.pow(Math.min(rY / 120.0, 10.0), 8));

  const gammaSep =
    Math.min(c.s1 * Math.max(0.0, reV / Math.max(c.sepDiv * reThetaC, 1e-6) - 1.0) * fReattach, c.gammaEffMax) *
    fThetaT;
  const gammaEff = clamp(Math.max(gamma, gammaSep), 0.0, c.gammaEffMax);

  // Patankar-safe linearization for γ:
  //   P_γ = prodBase * (1 - ce1 * γ)  => exp = prodBase,        lin = -prodBase * ce1
  //   E_γ = destBase * γ * (ce2 * γ - 1) = destBase * ce2 * γ^2 - destBase * γ
  //     => move positive term to exp = destBase * γ, negative to lin = -destBase * ce2 * γ
  const prodBase = fLength * c.ca1 * rho * S * Math.sqrt(Math.max(gamma * fOnset, 0.0));
  const destBase = c.ca2 * rho * Omega * fTurb;
  const pGammaExplicit = prodBase + destBase * gamma;
  const sLinGamma = -(prodBase * c.ce1 + destBase * c.ce2 * gamma);

  // Patankar-safe linearization for Re_θt:
  //   P_θt = coeff * (Re_θt_eq - Re_θt)
  const timeScale = Math.max((c.timeScaleCoeff * mu) / (rho * U * U), 1e-10);
  const thetaCoeff = (c.cThetaT * rho * (1.0 - fThetaT)) / timeScale;
  const pThetaTExplicit = thetaCoeff * reThetaTEq;
  const sLinThetaT = -thetaCoeff;

  return {
    reV,
    rT,
    rY,
    tuPercent,
    lambdaTheta,
    reThetaTEq,
    reThetaC,
    fLength,
    fOnset,
    fTurb,
    fReattach,
    fThetaT,
    f3,
    gammaSep,
    gammaEff,
    pGammaExplicit,
    sLinGamma,
    pThetaTExplicit,
    sLinThetaT
  };
}
