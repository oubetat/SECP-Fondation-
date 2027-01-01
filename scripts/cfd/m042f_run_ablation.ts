/**
 * SECP CFD — M042-F Controlled Pressure-Gradient Ablation Harness (Read-Only on /src)
 *
 * Compares:
 *   A: Existing M042-E model (lambdaTheta = 0)
 *   B: Exact Langtry-Menter (2009) Eq. (11)-(14) streamwise acceleration dU/ds
 *      and iterative pressure-gradient parameter lambda_theta in Re_theta_t_eq(Tu, lambda_theta)
 *   C: Limiting reference ablations (e.g. extended 500 iters, or AoA=0 / AoA=4.06 checks)
 *
 * Note: Uses prototype-level wrapper in this standalone script ONLY during Step 4 ablation
 * so /src remains untouched until defect remediation is mathematically & empirically proven.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { initializeAuthorityHandshake } from '../../src/engine/simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../src/engine/cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../src/engine/crossdomain/DomainBindingTestUtility';
import { runIndependentForceAudit } from '../../src/engine/cfd3d/diagnostics/IndependentForceAudit';
import { GammaReThetatModel } from '../../src/engine/cfd3d/solvers/rans/GammaReThetatModel';
import { GAMMA_RETHETA_CONSTANTS } from '../../src/engine/cfd3d/solvers/rans/GammaReThetatConstants';
import {
  clamp,
  computeLocalTuPercent,
  computeReThetaTEq,
  evaluateLocalTransition
} from '../../src/engine/cfd3d/solvers/rans/GammaReThetatCorrelations';
import { evaluateUnifiedWallFace, isWallBoundaryType } from '../../src/engine/cfd3d/solvers/rans/UnifiedWallShear';
import { SstKomegaModel } from '../../src/engine/cfd3d/solvers/rans/SstKomegaModel';
import { SstKomegaConstants } from '../../src/engine/cfd3d/solvers/rans/SstKomegaConstants';
import { pureSha256 } from '../../src/polyfills/crypto';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'm042f_evidence', 'ablation');
fs.mkdirSync(OUT_DIR, { recursive: true });

const RHO = 1.225;
const MU = 2.041666666666667e-7;
const UINF = 1.0;
const QINF = 0.5 * RHO * UINF * UINF;
const CHORD = 1.0;
const SPAN = 0.2;
const REF_AREA = CHORD * SPAN;

function computeStreamwiseDuDs(
  g: readonly (readonly [number, number, number])[],
  uVec: readonly [number, number, number]
): number {
  const U2 = uVec[0] * uVec[0] + uVec[1] * uVec[1] + uVec[2] * uVec[2];
  if (!Number.isFinite(U2) || U2 < 1e-12) return 0.0;
  let num = 0.0;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      num += uVec[i] * uVec[j] * g[j][i];
    }
  }
  return num / U2;
}

function solveLambdaThetaFixedPoint(
  rho: number,
  mu: number,
  k: number,
  speed: number,
  dUds: number
): number {
  if (!Number.isFinite(dUds) || Math.abs(dUds) < 1e-15) return 0.0;
  const safeU = Math.max(speed, 1e-6);
  const nu = mu / Math.max(rho, 1e-12);
  const tu = computeLocalTuPercent(k, safeU, GAMMA_RETHETA_CONSTANTS);
  let lam = 0.0;
  for (let it = 0; it < 12; it++) {
    const reT = computeReThetaTEq(tu, lam, GAMMA_RETHETA_CONSTANTS);
    const thetaT = (reT * nu) / safeU;
    const rawLam = ((thetaT * thetaT) / Math.max(nu, 1e-15)) * dUds;
    const nextLam = clamp(
      rawLam,
      -GAMMA_RETHETA_CONSTANTS.lambdaThetaBound,
      GAMMA_RETHETA_CONSTANTS.lambdaThetaBound
    );
    if (Math.abs(nextLam - lam) < 1e-6) {
      lam = nextLam;
      break;
    }
    lam = 0.5 * lam + 0.5 * nextLam;
  }
  return lam;
}

function installLm09AblationPatch(fixedLambda?: number) {
  const sstHelper = new SstKomegaModel(SstKomegaConstants);
  GammaReThetatModel.prototype.evaluate = function (state, meanFlow, material) {
    const val = this.validate(state);
    if (!val.valid) {
      return {
        ...state,
        validity: false,
        diagnostics: { ...state.diagnostics, validationErrorCount: val.errors.length },
        stateHash: pureSha256(JSON.stringify({ prev: state.stateHash, errors: val.errors }))
      };
    }
    const baseEval = sstHelper.evaluate(state, meanFlow, material);
    if (!baseEval.validity) {
      return { ...baseEval, modelIdentity: this.getIdentity(), validity: false };
    }
    const density = (material?.density ?? baseEval.diagnostics.density) as number;
    const viscosity = (material?.viscosity ?? baseEval.diagnostics.viscosity) as number;
    const size = baseEval.turbulentViscosity.length;
    const k = baseEval.fields['k'];
    const omega = baseEval.fields['omega'];
    const gamma = state.fields['gamma'];
    const reThetaT = state.fields['reThetaT'];
    const wallDist = baseEval.wallDistance ?? new Array<number>(size).fill(1e-3);
    const gradUState = state.gradients?.grad_U;
    const gradUMean = meanFlow?.gradients?.grad_U;
    const baseF1 = Array.isArray(baseEval.diagnostics?.F1)
      ? (baseEval.diagnostics.F1 as number[])
      : new Array<number>(size).fill(1.0);
    const baseOmegaProd = Array.isArray(baseEval.diagnostics?.omegaProduction)
      ? (baseEval.diagnostics.omegaProduction as number[])
      : new Array<number>(size).fill(0.0);
    const baseOmegaDiss = Array.isArray(baseEval.diagnostics?.omegaDissipation)
      ? (baseEval.diagnostics.omegaDissipation as number[])
      : new Array<number>(size).fill(0.0);
    const baseCrossDiff = Array.isArray(baseEval.diagnostics?.crossDiffusion)
      ? (baseEval.diagnostics.crossDiffusion as number[])
      : new Array<number>(size).fill(0.0);
    const omegaCdFloor =
      typeof baseEval.diagnostics?.omegaCdFloor === 'number' && Number.isFinite(baseEval.diagnostics.omegaCdFloor)
        ? (baseEval.diagnostics.omegaCdFloor as number)
        : 1e-6;
    const gradKArr = state.gradients?.grad_k;
    const gradOmegaArr = state.gradients?.grad_omega;

    const gammaEff = new Array<number>(size);
    const gammaSep = new Array<number>(size);
    const fOnset = new Array<number>(size);
    const fThetaT = new Array<number>(size);
    const f3Arr = new Array<number>(size);
    const f1Mod = new Array<number>(size);
    const omegaProductionMod = new Array<number>(size);
    const omegaDissipationMod = new Array<number>(size);
    const crossDiffusionMod = new Array<number>(size);
    const pGammaExp = new Array<number>(size);
    const sLinGamma = new Array<number>(size);
    const pThetaTExp = new Array<number>(size);
    const sLinThetaT = new Array<number>(size);
    const prodMod = new Array<number>(size);
    const dissMod = new Array<number>(size);
    const kSourceEffective = new Array<number>(size);
    const reThetaTEqArr = new Array<number>(size);
    const lambdaThetaArr = new Array<number>(size);

    for (let i = 0; i < size; i++) {
      let S = 0.0;
      let Omega = 0.0;
      let dUds = 0.0;
      const g = gradUMean?.[i] ?? gradUState?.[i];
      const uVec = meanFlow?.meanVelocity?.[i];
      const speed = uVec ? Math.hypot(uVec[0] ?? 0, uVec[1] ?? 0, uVec[2] ?? 0) : 1.0;
      if (g) {
        const s00 = g[0][0], s11 = g[1][1], s22 = g[2][2];
        const s01 = 0.5 * (g[0][1] + g[1][0]);
        const s02 = 0.5 * (g[0][2] + g[2][0]);
        const s12 = 0.5 * (g[1][2] + g[2][1]);
        S = Math.sqrt(Math.max(2.0 * (s00 * s00 + s11 * s11 + s22 * s22 + 2.0 * (s01 * s01 + s02 * s02 + s12 * s12)), 0.0));
        const w01 = 0.5 * (g[0][1] - g[1][0]);
        const w02 = 0.5 * (g[0][2] - g[2][0]);
        const w12 = 0.5 * (g[1][2] - g[2][1]);
        Omega = Math.sqrt(Math.max(2.0 * (2.0 * (w01 * w01 + w02 * w02 + w12 * w12)), 0.0));
        if (uVec) {
          dUds = computeStreamwiseDuDs(g, uVec);
        }
      }
      const lambdaTheta =
        fixedLambda !== undefined
          ? fixedLambda
          : solveLambdaThetaFixedPoint(density, viscosity, k[i], speed, dUds);
      lambdaThetaArr[i] = lambdaTheta;

      const loc = evaluateLocalTransition({
        rho: density,
        mu: viscosity,
        k: k[i],
        omega: omega[i],
        gamma: gamma[i],
        reThetaT: reThetaT[i],
        strainRate: S,
        vorticity: Omega,
        speed,
        wallDist: wallDist[i],
        lambdaTheta,
        constants: GAMMA_RETHETA_CONSTANTS
      });

      gammaEff[i] = loc.gammaEff;
      gammaSep[i] = loc.gammaSep;
      fOnset[i] = loc.fOnset;
      fThetaT[i] = loc.fThetaT;
      f3Arr[i] = loc.f3;
      const bf1 = baseF1[i] ?? 1.0;
      const mf1 = Math.max(bf1, loc.f3);
      f1Mod[i] = mf1;
      if (Math.abs(mf1 - bf1) > 1e-15) {
        const alphaBase = bf1 * SstKomegaConstants.alpha1 + (1.0 - bf1) * SstKomegaConstants.alpha2;
        const alphaMod = mf1 * SstKomegaConstants.alpha1 + (1.0 - mf1) * SstKomegaConstants.alpha2;
        omegaProductionMod[i] = alphaBase > 1e-15 ? (baseOmegaProd[i] / alphaBase) * alphaMod : alphaMod * density * S * S;

        const betaBase = bf1 * SstKomegaConstants.beta1 + (1.0 - bf1) * SstKomegaConstants.beta2;
        const betaMod = mf1 * SstKomegaConstants.beta1 + (1.0 - mf1) * SstKomegaConstants.beta2;
        omegaDissipationMod[i] = betaBase > 1e-15 ? (baseOmegaDiss[i] / betaBase) * betaMod : betaMod * density * omega[i] * omega[i];

        if (1.0 - bf1 > 1e-12) {
          crossDiffusionMod[i] = baseCrossDiff[i] * ((1.0 - mf1) / (1.0 - bf1));
        } else {
          const gk = gradKArr?.[i] ?? [0, 0, 0];
          const go = gradOmegaArr?.[i] ?? [0, 0, 0];
          const gkDotGo = gk[0] * go[0] + gk[1] * go[1] + gk[2] * go[2];
          crossDiffusionMod[i] =
            2.0 * (1.0 - mf1) * density * SstKomegaConstants.sigmaOmega2 * (gkDotGo / Math.max(omega[i], omegaCdFloor));
        }
      } else {
        omegaProductionMod[i] = baseOmegaProd[i];
        omegaDissipationMod[i] = baseOmegaDiss[i];
        crossDiffusionMod[i] = baseCrossDiff[i];
      }
      pGammaExp[i] = loc.pGammaExplicit;
      sLinGamma[i] = loc.sLinGamma;
      pThetaTExp[i] = loc.pThetaTExplicit;
      sLinThetaT[i] = loc.sLinThetaT;
      reThetaTEqArr[i] = loc.reThetaTEq;

      const dFactor = clamp(loc.gammaEff, GAMMA_RETHETA_CONSTANTS.minDkFactor, 1.0);
      prodMod[i] = loc.gammaEff * baseEval.production[i];
      dissMod[i] = dFactor * baseEval.dissipation[i];
      kSourceEffective[i] = prodMod[i] + (1.0 - dFactor) * baseEval.dissipation[i];
    }

    return {
      ...baseEval,
      modelIdentity: this.getIdentity(),
      fields: {
        ...baseEval.fields,
        gamma: [...gamma],
        reThetaT: [...reThetaT]
      },
      production: prodMod,
      dissipation: dissMod,
      diagnostics: {
        ...baseEval.diagnostics,
        F1: f1Mod,
        meanF1: size > 0 ? f1Mod.reduce((a, b) => a + b, 0) / size : 0,
        omegaProduction: omegaProductionMod,
        omegaDissipation: omegaDissipationMod,
        crossDiffusion: crossDiffusionMod,
        meanCD: size > 0 ? crossDiffusionMod.reduce((a, b) => a + b, 0) / size : 0,
        gammaEff,
        gammaSep,
        fOnset,
        fThetaT,
        f3: f3Arr,
        pGammaExp,
        sLinGamma,
        pThetaTExp,
        sLinThetaT,
        kSourceEffective,
        reThetaTEq: reThetaTEqArr,
        lambdaTheta: lambdaThetaArr,
        meanGamma: size > 0 ? gamma.reduce((a, b) => a + b, 0) / size : 0,
        meanGammaEff: size > 0 ? gammaEff.reduce((a, b) => a + b, 0) / size : 0
      },
      validity: true,
      stateHash: pureSha256(
        JSON.stringify({ base: baseEval.stateHash, modelId: this.modelId, meanGammaEff: gammaEff[0] ?? 0 })
      )
    };
  };
}

interface AblationCase {
  id: string;
  ablation: 'B_LM09' | 'C_LAM_NEG01';
  nx: number;
  ny: number;
  h1: number;
  growthRate: number;
  aoa: number;
  maxIterations: number;
}

const CASES: Record<string, AblationCase> = {
  b_aoa10_h5e6: { id: 'b_aoa10_lm09_h5e6', ablation: 'B_LM09', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 10.12, maxIterations: 300 },
  b_aoa10_h5e5: { id: 'b_aoa10_lm09_h5e5', ablation: 'B_LM09', nx: 40, ny: 55, h1: 5e-5, growthRate: 1.22, aoa: 10.12, maxIterations: 300 },
  b_aoa10_h5e6_it500: { id: 'b_aoa10_lm09_h5e6_it500', ablation: 'B_LM09', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 10.12, maxIterations: 500 },
  c_aoa10_h5e6_neg01: { id: 'c_aoa10_lamNeg01_h5e6', ablation: 'C_LAM_NEG01', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 10.12, maxIterations: 300 },
  b_aoa0_h5e6_it400: { id: 'b_aoa0_lm09_h5e6_it400', ablation: 'B_LM09', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 0, maxIterations: 400 },
  b_aoa0_h5e5: { id: 'b_aoa0_lm09_h5e5', ablation: 'B_LM09', nx: 40, ny: 72, h1: 5e-5, growthRate: 1.16, aoa: 0, maxIterations: 250 }
};

const key = process.argv[2] ?? 'b_aoa10_h5e6';
const spec = CASES[key];
if (!spec) throw new Error(`Unknown ablation case "${key}"`);

if (spec.ablation === 'B_LM09') {
  installLm09AblationPatch(undefined);
} else {
  installLm09AblationPatch(-0.1);
}

const t0 = Date.now();
const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
  airfoilDesignation: '0012',
  chord: CHORD,
  span: SPAN,
  farFieldRadius: 10,
  numSurfacePoints: spec.nx,
  numNormalLayers: spec.ny,
  numSpanwiseLayers: 1,
  firstCellHeight: spec.h1,
  growthRate: spec.growthRate,
  freestreamSpeedMS: UINF,
  angleOfAttackDeg: spec.aoa,
  farFieldUniformBlend: 0.6,
  leadingEdgeClusterStrength: 1.5,
  cornerMiterOffset: true,
  geometryVariant: 'NASA_TMR_REVISED_SHARP_TE',
  trailingEdgeGapFraction: 2.5e-4
});

const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });
const sol = Fvm3DNavierStokesSolver.solve(
  binding,
  {
    turbulenceScheme: 'GAMMA_RETHETA_SST',
    useTurbulenceModel: true,
    wallTreatment: 'AUTOMATIC_ALL_YPLUS',
    upwindScheme: 'LINEAR_UPWIND',
    consistentMomentumWallGradients: true,
    sstWallProductionConsistency: false,
    gammaInlet: 1.0,
    inletTurbulenceIntensityPct: 0.052,
    momentumTol: 5e-4,
    continuityTol: 1e-5,
    turbulenceOuterTol: 5e-3,
    maxIterations: spec.maxIterations,
    strictSteadyConvergence: true,
    underRelaxationVelocity: 0.5,
    underRelaxationPressure: 0.2
  } as any,
  { wallTurbulenceIntensity: 0.052, inletEddyViscosityRatio: 0.009 } as any,
  REF_AREA,
  UINF
);

const audit = runIndependentForceAudit({
  mesh,
  pressure: sol.pressure,
  u: sol.velocity.u,
  v: sol.velocity.v,
  w: sol.velocity.w,
  rho: RHO,
  mu: MU,
  uInf: UINF,
  aoaDeg: spec.aoa,
  chord: CHORD,
  referenceAreaM2: REF_AREA,
  wallMode: 'AUTOMATIC_ALL_YPLUS'
});

const wallFaces = mesh.faces.filter(
  (f) => f.neighborCellId === -1 && (f.boundaryType === 'WALL' || f.boundaryType === 'WALL_NO_SLIP')
);
const minWallX = Math.min(...wallFaces.map((f) => f.centroid.x));
const turb = sol.turbulence!;
const upper: any[] = [];
for (const face of wallFaces) {
  if (face.centroid.y < 0) continue;
  const c = face.ownerCellId;
  const ws = evaluateUnifiedWallFace(
    face,
    mesh.cells[c].centroid,
    sol.velocity.u[c],
    sol.velocity.v[c],
    sol.velocity.w[c],
    RHO,
    MU,
    'AUTOMATIC_ALL_YPLUS'
  );
  const xOverC = (face.centroid.x - minWallX) / CHORD;
  const uTang = sol.velocity.u[c] * (-face.normal.y) + sol.velocity.v[c] * face.normal.x;
  upper.push({
    xOverC: +xOverC.toFixed(5),
    cp: +(sol.pressure[c] / QINF).toFixed(5),
    cf: +(ws.tauWallPa / QINF).toFixed(6),
    uTang: +uTang.toFixed(5),
    yPlus: +ws.yPlus.toFixed(4),
    mutOverMu: +(turb.nut[c] / MU).toFixed(5),
    gamma: turb.gamma ? +turb.gamma[c].toFixed(5) : null,
    gammaEff: turb.gammaEff ? +turb.gammaEff[c].toFixed(5) : null,
    reThetaT: turb.reThetaT ? +turb.reThetaT[c].toFixed(2) : null
  });
}
upper.sort((a, b) => a.xOverC - b.xOverC);
const revU = upper.filter((s) => s.uTang < 0 && s.xOverC > 0.01 && s.xOverC < 0.99);
const history = sol.iterationHistory.map((h) => ({
  iter: h.iteration,
  cont: h.continuityResidual,
  momLinf: h.momentumLinf ?? null,
  kRes: h.kResidual ?? null,
  omegaRes: h.omegaResidual ?? null,
  gammaRes: h.gammaResidual ?? null,
  reThetaTRes: h.reThetaTResidual ?? null,
  cl: h.cl ?? null,
  cd: h.cd ?? null
}));
const tail = history.slice(-Math.max(10, Math.min(20, Math.floor(history.length * 0.2))));
const tailCd = tail.map((h) => h.cd).filter((v): v is number => v !== null && Number.isFinite(v));
const tailCl = tail.map((h) => h.cl).filter((v): v is number => v !== null && Number.isFinite(v));
const tailCdCts = tailCd.length ? +((Math.max(...tailCd) - Math.min(...tailCd)) * 1e4).toFixed(2) : null;
const tailClRange = tailCl.length ? +(Math.max(...tailCl) - Math.min(...tailCl)).toFixed(5) : null;
const last = history[history.length - 1];

const out = {
  id: spec.id,
  wallTimeMs: Date.now() - t0,
  config: spec,
  forces: {
    CL: audit.coefficients.clTotal,
    CD: audit.coefficients.cdTotal,
    CDp: audit.coefficients.cdPressure,
    CDf: audit.coefficients.cdViscous
  },
  reversalUpperCount: revU.length,
  reversalUpperRange: revU.length ? [revU[0].xOverC, revU[revU.length - 1].xOverC] : null,
  convergence: {
    terminationReason: sol.convergenceAudit.terminationReason,
    iterationsRun: history.length,
    forceStabilityPassed: sol.convergenceAudit.forceStabilityPassed ?? false,
    tailCdRangeCts: tailCdCts,
    tailClRange,
    finalResiduals: last
  },
  gammaReThetatEvidence: turb.gammaReThetatEvidence ?? null,
  upperSurface: upper,
  iterationHistory: history
};

fs.writeFileSync(path.join(OUT_DIR, `${spec.id}.json`), JSON.stringify(out, null, 2) + '\n');
console.log(
  JSON.stringify({
    id: out.id,
    ms: out.wallTimeMs,
    fStab: out.convergence.forceStabilityPassed,
    CL: +out.forces.CL.toFixed(5),
    CD: +out.forces.CD.toFixed(5),
    CDp: +out.forces.CDp.toFixed(5),
    CDf: +out.forces.CDf.toFixed(5),
    tailCdCts,
    tailCl: tailClRange,
    revU: out.reversalUpperRange,
    gU: +(upper.reduce((a, s) => a + (s.gamma ?? 0), 0) / upper.length).toFixed(4),
    mutU: +(upper.reduce((a, s) => a + s.mutOverMu, 0) / upper.length).toFixed(4),
    kRes: last.kRes !== null ? +last.kRes.toFixed(4) : null,
    omRes: last.omegaRes !== null ? +last.omegaRes.toFixed(4) : null,
    gRes: last.gammaRes !== null ? +last.gammaRes.toFixed(4) : null,
    rRes: last.reThetaTRes !== null ? +last.reThetaTRes.toFixed(4) : null
  })
);
