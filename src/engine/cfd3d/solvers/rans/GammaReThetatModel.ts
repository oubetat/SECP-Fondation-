/**
 * SECP Industrial OS v2 — Phase 4 CFD (Mission M042)
 * Langtry–Menter (2009) / Menter–Langtry (2015) γ–Reθt SST Transition Model
 *
 * Opt-in 4-equation extension of SstKomegaModel implementing the full
 * TurbulenceModel contract without modifying existing SST behavior.
 */

import {
  TurbulenceModel,
  TurbulenceModelIdentity,
  TurbulenceModelCapabilities,
  TurbulenceModelRequirements,
  TurbulenceModelApplicability,
  TurbulenceModelStatus,
  TurbulenceModelState,
  TurbulenceModelFamily,
  TurbulenceModelEvidence
} from './TurbulenceModelContract';
import { CFDMesh3D } from '../../mesh/CFDMeshTypes';
import { RansFieldState, ReynoldsStressField } from './RansSolverTypes';
import { MaterialProperties } from '../laminar/LaminarSolverTypes';
import { SstKomegaModel } from './SstKomegaModel';
import { SstKomegaConstants, SstConstants } from './SstKomegaConstants';
import {
  ScalarTransportDiscretizer,
  ScalarTransportConfig,
  ScalarConvectionScheme,
  TvdLimiterType,
  ScalarTransportDiagnostics
} from '../../fvm/ScalarTransportDiscretizer';
import { FvmMesh3D } from '../../Fvm3DTypes';
import { LinearSystem } from '../../linear-solvers/LinearSystem';
import { pureSha256 } from '../../../../polyfills/crypto';
import { GAMMA_RETHETA_CONSTANTS, GammaReThetatConstants } from './GammaReThetatConstants';
import {
  computeLocalTuPercent,
  computeReThetaTEq,
  computeStreamwiseVelocityGradient,
  evaluateLocalTransition,
  solvePressureGradientLambdaTheta,
  clamp
} from './GammaReThetatCorrelations';
import { validateGammaReThetatFields } from './GammaReThetatState';
import { GammaReThetatVerifier } from './GammaReThetatVerifier';
import { WallTreatmentMode, assertValidWallTreatmentMode, isWallBoundaryType } from './UnifiedWallShear';

export interface GammaReThetatTransportAssemblyDetailed {
  systems: [LinearSystem, LinearSystem, LinearSystem, LinearSystem];
  unrelaxedSystems: [LinearSystem, LinearSystem, LinearSystem, LinearSystem];
  omegaOverrides: Record<number, number>;
  diagnostics: [
    ScalarTransportDiagnostics,
    ScalarTransportDiagnostics,
    ScalarTransportDiagnostics,
    ScalarTransportDiagnostics
  ];
}

export class GammaReThetatModel implements TurbulenceModel {
  public readonly modelId = 'rans.gamma-retheta-sst';
  public readonly version = '1.0.0';
  public readonly family = TurbulenceModelFamily.TwoEquation;
  public readonly status = TurbulenceModelStatus.IMPLEMENTED;

  public readonly capabilities: TurbulenceModelCapabilities = {
    steady: true,
    transient: false,
    incompressible: true,
    compressible: false,
    heatTransfer: false,
    buoyancy: false,
    wallFunctions: true,
    wallResolved: true,
    rotatingFrames: false,
    multiphase: false,
    reactingFlow: false
  };

  public readonly requirements: TurbulenceModelRequirements = {
    requiredFields: ['k', 'omega', 'gamma', 'reThetaT'],
    requiredGradients: ['grad_k', 'grad_omega', 'grad_U'],
    requiredMaterialProperties: ['density', 'viscosity'],
    requiredBoundaryConditions: ['wall', 'inlet'],
    requiredWallInformation: ['wallDistance'],
    requiredNumericalFeatures: ['boundedness']
  };

  public readonly applicability: TurbulenceModelApplicability = {
    reynoldsNumberRange: { min: 1e4, max: 1e8 },
    machRange: { min: 0.0, max: 0.3 },
    temperatureRange: { min: 200, max: 1000 },
    wallTreatmentConstraints: ['standard_wall_function', 'wall_resolved', 'automatic_all_yplus'],
    geometryConstraints: [],
    flowRegime: 'Transitional',
    numericalRestrictions: []
  };

  private readonly sstModel: SstKomegaModel;
  private readonly sstConstants: SstConstants;
  private readonly transConstants: GammaReThetatConstants;

  constructor(
    sstConstants: SstConstants = SstKomegaConstants,
    transConstants: GammaReThetatConstants = GAMMA_RETHETA_CONSTANTS
  ) {
    this.sstConstants = sstConstants;
    this.transConstants = transConstants;
    this.sstModel = new SstKomegaModel(sstConstants);
  }

  public getIdentity(): TurbulenceModelIdentity {
    return {
      modelId: this.modelId,
      family: this.family,
      version: this.version,
      implementationHash: pureSha256(
        JSON.stringify({ modelId: this.modelId, version: this.version, capabilities: this.capabilities })
      ),
      equationSetHash: pureSha256(
        JSON.stringify({
          model: 'Menter-Langtry-2015-gamma-ReThetaT-SST',
          sstConstants: this.sstConstants,
          transConstants: this.transConstants
        })
      ),
      configurationHash: pureSha256(
        JSON.stringify({ requirements: this.requirements, applicability: this.applicability })
      )
    };
  }

  public initialize(
    mesh: CFDMesh3D,
    meanFlow: RansFieldState,
    material: MaterialProperties,
    config: Record<string, unknown>
  ): TurbulenceModelState {
    const base = this.sstModel.initialize(mesh, meanFlow, material, config);
    const size = base.turbulentViscosity.length;
    const gammaInlet =
      typeof config?.gammaInlet === 'number' && Number.isFinite(config.gammaInlet)
        ? clamp(config.gammaInlet, this.transConstants.gammaMin, this.transConstants.gammaMax)
        : this.transConstants.defaultGammaInlet;

    const kInit = base.fields['k'][0] ?? 1e-4;
    const u0 = meanFlow.meanVelocity[0] ?? [1, 0, 0];
    const uMag = Math.max(Math.hypot(u0[0] ?? 1, u0[1] ?? 0, u0[2] ?? 0), 1e-6);
    const tuInit =
      typeof config?.inletTuPercent === 'number' && Number.isFinite(config.inletTuPercent)
        ? clamp(config.inletTuPercent, this.transConstants.minTuPercent, this.transConstants.maxTuPercent)
        : computeLocalTuPercent(kInit, uMag, this.transConstants);
    const reThetaTInit =
      typeof config?.initialReThetaT === 'number' && Number.isFinite(config.initialReThetaT) && config.initialReThetaT > 0
        ? clamp(config.initialReThetaT, this.transConstants.reThetaTMin, this.transConstants.reThetaTMax)
        : computeReThetaTEq(tuInit, 0.0, this.transConstants);

    const gamma = new Array<number>(size).fill(gammaInlet);
    const reThetaT = new Array<number>(size).fill(reThetaTInit);
    const gammaEff = new Array<number>(size).fill(gammaInlet);

    return {
      ...base,
      modelIdentity: this.getIdentity(),
      fields: {
        ...base.fields,
        gamma,
        reThetaT
      },
      diagnostics: {
        ...base.diagnostics,
        gammaEff,
        gammaInlet,
        reThetaTInlet: reThetaTInit,
        tuInletPercent: tuInit
      },
      stateHash: pureSha256(
        JSON.stringify({ base: base.stateHash, gammaInlet, reThetaTInit, modelId: this.modelId })
      )
    };
  }

  public validate(state: TurbulenceModelState): { valid: boolean; errors: string[] } {
    return validateGammaReThetatFields(state);
  }

  public evaluate(
    state: TurbulenceModelState,
    meanFlow?: RansFieldState,
    material?: MaterialProperties
  ): TurbulenceModelState {
    const val = this.validate(state);
    if (!val.valid) {
      return {
        ...state,
        validity: false,
        diagnostics: { ...state.diagnostics, validationErrorCount: val.errors.length },
        stateHash: pureSha256(JSON.stringify({ prev: state.stateHash, errors: val.errors }))
      };
    }

    const baseEval = this.sstModel.evaluate(state, meanFlow, material);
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
          dUds = computeStreamwiseVelocityGradient(g, uVec);
        }
      }
      const lambdaTheta = solvePressureGradientLambdaTheta({
        rho: density,
        mu: viscosity,
        k: k[i],
        speed,
        dUds,
        constants: this.transConstants
      });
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
        constants: this.transConstants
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
        // M042-E Fix E1: recompute omega source/sink & cross-diffusion consistently with F1_mod = max(F1_orig, F3)
        const alphaBase = bf1 * this.sstConstants.alpha1 + (1.0 - bf1) * this.sstConstants.alpha2;
        const alphaMod = mf1 * this.sstConstants.alpha1 + (1.0 - mf1) * this.sstConstants.alpha2;
        omegaProductionMod[i] = alphaBase > 1e-15 ? (baseOmegaProd[i] / alphaBase) * alphaMod : alphaMod * density * S * S;

        const betaBase = bf1 * this.sstConstants.beta1 + (1.0 - bf1) * this.sstConstants.beta2;
        const betaMod = mf1 * this.sstConstants.beta1 + (1.0 - mf1) * this.sstConstants.beta2;
        omegaDissipationMod[i] = betaBase > 1e-15 ? (baseOmegaDiss[i] / betaBase) * betaMod : betaMod * density * omega[i] * omega[i];

        if (1.0 - bf1 > 1e-12) {
          crossDiffusionMod[i] = baseCrossDiff[i] * ((1.0 - mf1) / (1.0 - bf1));
        } else {
          const gk = gradKArr?.[i] ?? [0, 0, 0];
          const go = gradOmegaArr?.[i] ?? [0, 0, 0];
          const gkDotGo = gk[0] * go[0] + gk[1] * go[1] + gk[2] * go[2];
          crossDiffusionMod[i] =
            2.0 * (1.0 - mf1) * density * this.sstConstants.sigmaOmega2 * (gkDotGo / Math.max(omega[i], omegaCdFloor));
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

      const dFactor = clamp(loc.gammaEff, this.transConstants.minDkFactor, 1.0);
      prodMod[i] = loc.gammaEff * baseEval.production[i];
      dissMod[i] = dFactor * baseEval.dissipation[i];
      // Preserves exact P~_k - D~_k while keeping SstKomegaModel's full implicit -beta*rho*omega diagonal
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
  }

  public assembleTransportEquations(
    mesh: CFDMesh3D | FvmMesh3D,
    state: TurbulenceModelState,
    meanFlow: RansFieldState,
    material: MaterialProperties,
    wallTreatmentMode?: WallTreatmentMode,
    convectionOptions?: {
      convectionScheme?: ScalarConvectionScheme;
      tvdLimiter?: TvdLimiterType;
      wallProductionConsistency?: boolean;
      farfieldVelocity?: { x: number; y: number; z: number };
    }
  ): LinearSystem[] {
    return this.assembleTransportEquationsDetailed(
      mesh,
      state,
      meanFlow,
      material,
      wallTreatmentMode,
      convectionOptions
    ).systems;
  }

  public assembleTransportEquationsDetailed(
    mesh: CFDMesh3D | FvmMesh3D,
    state: TurbulenceModelState,
    meanFlow: RansFieldState,
    material: MaterialProperties,
    wallTreatmentMode?: WallTreatmentMode,
    convectionOptions?: {
      convectionScheme?: ScalarConvectionScheme;
      tvdLimiter?: TvdLimiterType;
      wallProductionConsistency?: boolean;
      farfieldVelocity?: { x: number; y: number; z: number };
    }
  ): GammaReThetatTransportAssemblyDetailed {
    const val = this.validate(state);
    if (!val.valid) {
      throw new Error(`[GAMMA_RETHETA_INVALID_STATE] ${val.errors.join('; ')}`);
    }
    const effectiveWallMode: WallTreatmentMode =
      wallTreatmentMode !== undefined
        ? assertValidWallTreatmentMode(wallTreatmentMode)
        : 'WALL_RESOLVED_LOW_RE';

    const size = state.turbulentViscosity.length;
    const kSrc = Array.isArray(state.diagnostics?.kSourceEffective)
      ? (state.diagnostics.kSourceEffective as number[])
      : (state.production as number[]);
    const sstCompatibleState: TurbulenceModelState = { ...state, production: kSrc };
    const sstDetail = this.sstModel.assembleTransportEquationsDetailed(
      mesh,
      sstCompatibleState,
      meanFlow,
      material,
      effectiveWallMode,
      convectionOptions
    );

    const gamma = state.fields['gamma'] as number[];
    const reThetaT = state.fields['reThetaT'] as number[];
    const pGammaExp = (state.diagnostics?.pGammaExp as number[]) ?? new Array<number>(size).fill(0);
    const sLinGamma = (state.diagnostics?.sLinGamma as number[]) ?? new Array<number>(size).fill(0);
    const pThetaTExp = (state.diagnostics?.pThetaTExp as number[]) ?? new Array<number>(size).fill(0);
    const sLinThetaT = (state.diagnostics?.sLinThetaT as number[]) ?? new Array<number>(size).fill(0);

    const density = new Array<number>(size).fill(material.density);
    const laminarViscosity = new Array<number>(size).fill(material.viscosity);
    const u = meanFlow.meanVelocity.map((v) => ({ x: v[0], y: v[1], z: v[2] }));
    const fvmMesh = mesh as unknown as FvmMesh3D;

    const gammaInletVar = meanFlow.turbulenceVariables?.gammaInlet;
    const reThetaTInletVar = meanFlow.turbulenceVariables?.reThetaTInlet;
    const gammaInletVal = Array.isArray(gammaInletVar) && Number.isFinite(gammaInletVar[0])
      ? clamp(gammaInletVar[0], this.transConstants.gammaMin, this.transConstants.gammaMax)
      : this.transConstants.defaultGammaInlet;
    const reThetaTInletVal = Array.isArray(reThetaTInletVar) && Number.isFinite(reThetaTInletVar[0])
      ? clamp(reThetaTInletVar[0], this.transConstants.reThetaTMin, this.transConstants.reThetaTMax)
      : computeReThetaTEq(0.1, 0.0, this.transConstants);

    const bcTypes: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'> = {};
    const gammaBcVals: Record<number, number> = {};
    const reThetaTBcVals: Record<number, number> = {};
    let hasTypedBc = false;
    for (const rawFace of fvmMesh.faces ?? []) {
      const f = rawFace as any;
      if (!f || f.neighborCellId !== -1 || typeof f.faceId !== 'number' || typeof f.boundaryType !== 'string') continue;
      const isFarfield = f.boundaryType === 'FARFIELD' || f.boundaryType === 'PRESSURE_FARFIELD';
      const owner = f.ownerCellId ?? 0;
      const farfieldOut =
        isFarfield &&
        ((f.u_bc ?? convectionOptions?.farfieldVelocity?.x ?? u[owner]?.x ?? 0) * (f.normal?.x ?? 0) +
          (f.v_bc ?? convectionOptions?.farfieldVelocity?.y ?? u[owner]?.y ?? 0) * (f.normal?.y ?? 0) +
          (f.w_bc ?? convectionOptions?.farfieldVelocity?.z ?? u[owner]?.z ?? 0) * (f.normal?.z ?? 0)) > 1e-9;

      if (
        isWallBoundaryType(f.boundaryType) ||
        f.boundaryType === 'SYMMETRY' ||
        f.boundaryType === 'WALL_SLIP' ||
        f.boundaryType === 'OUTLET' ||
        f.boundaryType === 'PRESSURE_OUTLET' ||
        farfieldOut
      ) {
        bcTypes[f.faceId] = 'NEUMANN_ZERO';
        hasTypedBc = true;
      } else if (f.boundaryType === 'INLET' || f.boundaryType === 'PRESSURE_INLET' || isFarfield) {
        bcTypes[f.faceId] = 'DIRICHLET';
        gammaBcVals[f.faceId] = gammaInletVal;
        reThetaTBcVals[f.faceId] = reThetaTInletVal;
        hasTypedBc = true;
      }
    }

    const scheme: ScalarConvectionScheme = convectionOptions?.convectionScheme ?? 'FIRST_ORDER_UPWIND';
    const limiter: TvdLimiterType = convectionOptions?.tvdLimiter ?? 'VAN_LEER';

    const gammaCfg: ScalarTransportConfig = {
      phiName: 'gamma',
      rho: density,
      u,
      gamma: state.turbulentViscosity.map((mt) => material.viscosity + mt / this.transConstants.sigmaF),
      source: pGammaExp,
      sourceLinear: sLinGamma,
      laminarViscosity,
      wallTreatmentMode: effectiveWallMode,
      convectionScheme: scheme,
      tvdLimiter: limiter,
      requireNonNegativeScalar: true,
      relaxation: 0.7,
      ...(hasTypedBc ? { boundaryConditionTypes: bcTypes, boundaryValues: gammaBcVals, includeBoundaryConvection: true } : {})
    };
    const reThetaTCfg: ScalarTransportConfig = {
      phiName: 'reThetaT',
      rho: density,
      u,
      // M042-E Fix E2: Langtry-Menter (2009) Eq. (2) specifies sigmaThetaT * (mu + mu_t)
      gamma: state.turbulentViscosity.map((mt) => this.transConstants.sigmaThetaT * (material.viscosity + mt)),
      source: pThetaTExp,
      sourceLinear: sLinThetaT,
      laminarViscosity,
      wallTreatmentMode: effectiveWallMode,
      convectionScheme: scheme,
      tvdLimiter: limiter,
      requireStrictlyPositiveScalar: true,
      relaxation: 0.7,
      ...(hasTypedBc ? { boundaryConditionTypes: bcTypes, boundaryValues: reThetaTBcVals, includeBoundaryConvection: true } : {})
    };

    const gammaAssembly = ScalarTransportDiscretizer.assembleWithDiagnostics(fvmMesh, gammaCfg, gamma);
    const reThetaTAssembly = ScalarTransportDiscretizer.assembleWithDiagnostics(fvmMesh, reThetaTCfg, reThetaT);

    return {
      systems: [sstDetail.systems[0], sstDetail.systems[1], gammaAssembly.system, reThetaTAssembly.system],
      unrelaxedSystems: [
        sstDetail.unrelaxedSystems[0],
        sstDetail.unrelaxedSystems[1],
        gammaAssembly.unrelaxedSystem,
        reThetaTAssembly.unrelaxedSystem
      ],
      omegaOverrides: sstDetail.omegaOverrides,
      diagnostics: [sstDetail.diagnostics[0], sstDetail.diagnostics[1], gammaAssembly.diagnostics, reThetaTAssembly.diagnostics]
    };
  }

  public computeTurbulentViscosity(state: TurbulenceModelState): readonly number[] {
    return state.turbulentViscosity;
  }

  public computeReynoldsStress(state: TurbulenceModelState): ReynoldsStressField | undefined {
    return state.reynoldsStress;
  }

  public diagnostics(state: TurbulenceModelState): Record<string, number | readonly number[]> {
    return state.diagnostics;
  }

  public verify(state: TurbulenceModelState): boolean {
    const rep = GammaReThetatVerifier.verify(state);
    return rep.isValid && state.validity;
  }

  public evidence(state: TurbulenceModelState): TurbulenceModelEvidence {
    const id = this.getIdentity();
    const rep = GammaReThetatVerifier.verify(state);
    const ok = rep.isValid && state.validity;
    const failureCodes = [...rep.diagnostics, 'EXTERNAL_CFD_BENCHMARK_UNVERIFIED'];
    const diagnosticsHash = pureSha256(JSON.stringify(state.diagnostics));
    const verificationHash = pureSha256(JSON.stringify({ ok, failureCodes, stateHash: state.stateHash }));
    return {
      modelId: this.modelId,
      modelVersion: this.version,
      implementationHash: id.implementationHash,
      equationSetHash: id.equationSetHash,
      configurationHash: id.configurationHash,
      meshHash: pureSha256(`wallDistance:${JSON.stringify(state.wallDistance ?? [])}`),
      meanStateHash: pureSha256(`gradU:${JSON.stringify(state.gradients?.grad_U?.length ?? 0)}`),
      turbulenceStateHash: state.stateHash,
      closureHash: pureSha256('menter-langtry-2015-gamma-rethetat-sst'),
      wallTreatmentHash: pureSha256(JSON.stringify({ constraints: this.applicability.wallTreatmentConstraints })),
      diagnosticsHash,
      verificationHash,
      replayHash: pureSha256(JSON.stringify({ stateHash: state.stateHash, verificationHash })),
      applicability: ok ? 'valid' : 'invalid',
      capabilityStatus: ok ? 'IMPLEMENTED_UNPROVEN' : 'FAILED',
      verdict: ok ? 'UNPROVEN' : 'FAILED',
      failureCodes
    };
  }
}
