/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-064: SST k-omega Turbulence Model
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
import { SstKomegaConstants, SstConstants } from './SstKomegaConstants';
import { SstWallDistance } from './SstWallDistance';
import { SstYPlus } from './SstYPlus';
import {
  ScalarTransportDiscretizer,
  ScalarTransportConfig,
  ScalarConvectionScheme,
  TvdLimiterType
} from '../../fvm/ScalarTransportDiscretizer';
import { FvmMesh3D } from '../../Fvm3DTypes';
import { LinearSystem } from '../../linear-solvers/LinearSystem';
import { SstIndependentVerifier } from './SstIndependentVerifier';
import { pureSha256 } from '../../../../polyfills/crypto';
import { HashUtility } from '../../HashUtility';
import { RealizabilityChecker } from './RealizabilityChecker';
import {
  WallTreatmentMode,
  assertValidWallTreatmentMode,
  evaluateUnifiedWallFace,
  isWallBoundaryType,
  KAPPA
} from './UnifiedWallShear';

export interface SstTransportAssemblyDetailed {
  systems: [LinearSystem, LinearSystem];
  unrelaxedSystems: [LinearSystem, LinearSystem];
  omegaOverrides: Record<number, number>;
  diagnostics: [
    import('../../fvm/ScalarTransportDiscretizer').ScalarTransportDiagnostics,
    import('../../fvm/ScalarTransportDiscretizer').ScalarTransportDiagnostics
  ];
}

export class SstKomegaModel implements TurbulenceModel {
  public readonly modelId = 'rans.sst-k-omega';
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
    requiredFields: ['k', 'omega'],
    requiredGradients: ['grad_k', 'grad_omega', 'grad_U'],
    requiredMaterialProperties: ['density', 'viscosity'],
    requiredBoundaryConditions: ['wall', 'inlet'],
    requiredWallInformation: ['wallDistance'],
    requiredNumericalFeatures: ['boundedness']
  };

  public readonly applicability: TurbulenceModelApplicability = {
    reynoldsNumberRange: { min: 1000, max: 1e8 },
    machRange: { min: 0.0, max: 0.3 },
    temperatureRange: { min: 200, max: 1000 },
    wallTreatmentConstraints: ['standard_wall_function', 'wall_resolved'],
    geometryConstraints: [],
    flowRegime: 'Turbulent',
    numericalRestrictions: []
  };

  private readonly constants: SstConstants;

  constructor(constants: SstConstants = SstKomegaConstants) {
    this.constants = constants;
  }

  public getIdentity(): TurbulenceModelIdentity {
    return {
      modelId: this.modelId,
      family: this.family,
      version: this.version,
      implementationHash: pureSha256(JSON.stringify({ modelId: this.modelId, version: this.version, capabilities: this.capabilities })),
      equationSetHash: pureSha256(JSON.stringify({ model: 'Menter-SST-k-omega-2003', constants: this.constants })),
      configurationHash: pureSha256(JSON.stringify({ requirements: this.requirements, applicability: this.applicability }))
    };
  }

  public initialize(
    mesh: CFDMesh3D,
    meanFlow: RansFieldState,
    material: MaterialProperties,
    config: Record<string, unknown>
  ): TurbulenceModelState {
    if (!material || !Number.isFinite(material.density) || material.density <= 0) {
      throw new Error(`[SST_INVALID_MATERIAL] material.density must be finite and positive, got ${material?.density}`);
    }
    if (!Number.isFinite(material.viscosity) || material.viscosity < 0) {
      throw new Error(`[SST_INVALID_MATERIAL] material.viscosity must be finite and non-negative, got ${material?.viscosity}`);
    }

    const size = meanFlow.meanVelocity.length;
    const kInit = typeof config?.initialK === 'number' && Number.isFinite(config.initialK) && config.initialK >= 0 ? config.initialK : 1e-4;
    const omegaInit = typeof config?.initialOmega === 'number' && Number.isFinite(config.initialOmega) && config.initialOmega > 0 ? config.initialOmega : 1e-2;

    // Geometry-derived wall distance and initial y+ estimate
    const wallDistance = SstWallDistance.compute(mesh);
    const yPlus = SstYPlus.compute(wallDistance, meanFlow.meanVelocity, material.density, material.viscosity);

    const k = new Array<number>(size).fill(kInit);
    const omega = new Array<number>(size).fill(omegaInit);
    const muTVal = (material.density * kInit) / omegaInit;
    const muT = new Array<number>(size).fill(muTVal);
    const zeroRow = (): readonly [number, number, number] => [0, 0, 0];
    const grad_U = Array.from({ length: size }, () => [zeroRow(), zeroRow(), zeroRow()]);
    const grad_k = Array.from({ length: size }, () => [0, 0, 0] as [number, number, number]);
    const grad_omega = Array.from({ length: size }, () => [0, 0, 0] as [number, number, number]);
    const iso = (2.0 / 3.0) * material.density * kInit;

    const stateHash = pureSha256(JSON.stringify({
      modelId: this.modelId,
      version: this.version,
      meshId: mesh.meshId ?? 'mesh',
      size,
      density: material.density,
      viscosity: material.viscosity,
      k,
      omega,
      wallDistance,
      yPlus
    }));

    return {
      modelIdentity: this.getIdentity(),
      fields: { k, omega },
      gradients: { grad_k, grad_omega, grad_U },
      turbulentViscosity: muT,
      reynoldsStress: {
        Rxx: new Array<number>(size).fill(iso),
        Ryy: new Array<number>(size).fill(iso),
        Rzz: new Array<number>(size).fill(iso),
        Rxy: new Array<number>(size).fill(0.0),
        Rxz: new Array<number>(size).fill(0.0),
        Ryz: new Array<number>(size).fill(0.0)
      },
      production: new Array<number>(size).fill(0.0),
      dissipation: new Array<number>(size).fill(this.constants.betaStar * material.density * kInit * omegaInit),
      wallDistance,
      diagnostics: {
        density: material.density,
        viscosity: material.viscosity,
        yPlus
      },
      validity: size > 0 && Number.isFinite(muTVal) && muTVal >= 0,
      stateHash
    };
  }

  public validate(state: TurbulenceModelState): { valid: boolean; errors: string[] } {
    const errors: string[] = [];
    if (!state || !state.fields || !Array.isArray(state.turbulentViscosity)) {
      return { valid: false, errors: ['INVALID_STATE: Missing fields or turbulentViscosity array'] };
    }
    const n = state.turbulentViscosity.length;
    const k = state.fields['k'];
    const omega = state.fields['omega'];
    if (!Array.isArray(k) || !Array.isArray(omega)) {
      errors.push('Missing k or omega variables');
      return { valid: false, errors };
    }
    if (k.length !== n || omega.length !== n) {
      errors.push(`Field length mismatch: k=${k.length}, omega=${omega.length}, turbulentViscosity=${n}`);
    }
    for (let i = 0; i < Math.min(k.length, n); i++) {
      if (!Number.isFinite(k[i]) || k[i] < 0) {
        errors.push(`Invalid or negative k at cell ${i}`);
        break;
      }
    }
    for (let i = 0; i < Math.min(omega.length, n); i++) {
      if (!Number.isFinite(omega[i]) || omega[i] <= 0) {
        errors.push(`Invalid or non-positive omega at cell ${i}`);
        break;
      }
    }
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(state.turbulentViscosity[i]) || state.turbulentViscosity[i] < 0) {
        errors.push(`Invalid or negative turbulentViscosity at cell ${i}`);
        break;
      }
    }
    if (state.wallDistance && (state.wallDistance.length !== n || state.wallDistance.some(y => !Number.isFinite(y) || y <= 0))) {
      errors.push('Invalid wallDistance: length mismatch or non-positive/non-finite value');
    }
    return { valid: errors.length === 0, errors };
  }

  public evaluate(state: TurbulenceModelState, meanFlow?: RansFieldState, material?: { density: number; viscosity: number }): TurbulenceModelState {
    const validation = this.validate(state);
    if (!validation.valid) {
      return {
        ...state,
        validity: false,
        diagnostics: { ...state.diagnostics, validationErrorCount: validation.errors.length },
        stateHash: pureSha256(JSON.stringify({ prev: state.stateHash, errors: validation.errors }))
      };
    }

    const densityRaw = material !== undefined ? material.density : state.diagnostics?.density;
    const viscosityRaw = material !== undefined ? material.viscosity : state.diagnostics?.viscosity;
    if (
      typeof densityRaw !== 'number' || !Number.isFinite(densityRaw) || densityRaw <= 0 ||
      typeof viscosityRaw !== 'number' || !Number.isFinite(viscosityRaw) || viscosityRaw < 0
    ) {
      return {
        ...state,
        validity: false,
        diagnostics: { ...state.diagnostics, validationErrorCount: 1 },
        stateHash: pureSha256(JSON.stringify({ prev: state.stateHash, error: 'INVALID_MATERIAL_PROPERTIES' }))
      };
    }
    const density = densityRaw;
    const viscosity = viscosityRaw;
    const nu = viscosity / density;

    const size = state.turbulentViscosity.length;
    const k = state.fields['k'];
    const omega = state.fields['omega'];
    const wallDist = state.wallDistance;
    if (!wallDist || wallDist.length !== size) {
      return {
        ...state,
        validity: false,
        diagnostics: { ...state.diagnostics, validationErrorCount: 1 },
        stateHash: pureSha256(JSON.stringify({ prev: state.stateHash, error: 'MISSING_OR_MISMATCHED_WALL_DISTANCE' }))
      };
    }

    const nextMuT: number[] = [];
    const F1: number[] = [];
    const F2: number[] = [];
    const production: number[] = [];
    const dissipation: number[] = [];
    const omegaProduction: number[] = [];
    const omegaDissipation: number[] = [];
    const crossDiffusion: number[] = [];
    const Rxx: number[] = [];
    const Ryy: number[] = [];
    const Rzz: number[] = [];
    const Rxy: number[] = [];
    const Rxz: number[] = [];
    const Ryz: number[] = [];
    let missingGradUCount = 0;
    let cdFloorHitCount = 0;
    let pkLimitedCount = 0;
    let bradshawLimitedCount = 0;
    let maxNutOverMu = 0;
    let maxNutOverMuCell = -1;
    let kMinSeen = Infinity;
    let omegaMinSeen = Infinity;

    // Decoupled physical cross-diffusion denominator floor (avoids O(1/omega^2) blowup vs F1's 1e-10 floor)
    const omegaArr = Array.isArray(meanFlow?.turbulenceVariables?.inletOmega)
      ? meanFlow!.turbulenceVariables!.inletOmega!
      : [];
    const inletOmegaCd = omegaArr.length > 0 && Number.isFinite(omegaArr[0]) && omegaArr[0] > 0 ? omegaArr[0] : 0;
    const convOmegaScale = (() => {
      if (!meanFlow?.meanVelocity || meanFlow.meanVelocity.length === 0) return 0;
      let maxSpeed = 0;
      for (const vel of meanFlow.meanVelocity) {
        if (Array.isArray(vel) && vel.length >= 3) {
          const sp = Math.hypot(vel[0], vel[1], vel[2]);
          if (Number.isFinite(sp) && sp > maxSpeed) maxSpeed = sp;
        }
      }
      const meanY = wallDist.reduce((a, b) => a + b, 0) / Math.max(wallDist.length, 1);
      return maxSpeed > 0 && meanY > 0 ? (maxSpeed / meanY) * 1e-4 : 0;
    })();
    const omegaCdFloor = Math.max(inletOmegaCd * 1e-4, convOmegaScale, 1e-6);

    for (let i = 0; i < size; i++) {
      const ki = k[i];
      const oi = omega[i];
      const y = wallDist[i];
      if (ki < kMinSeen) kMinSeen = ki;
      if (oi < omegaMinSeen) omegaMinSeen = oi;

      // 1. Strain Rate S = sqrt(2 * S_ij * S_ij) and Vorticity Omega = sqrt(2 * W_ij * W_ij)
      // ZERO fabricated fallback: missing grad_U yields S = 0 and increments missingGradUCount.
      const gradU = meanFlow?.gradients?.grad_U?.[i] || state.gradients?.grad_U?.[i];
      if (!gradU) {
        missingGradUCount++;
      }

      let s2 = 0;
      let w2 = 0;
      let dUdx = 0, dUdy = 0, dUdz = 0;
      let dVdx = 0, dVdy = 0, dVdz = 0;
      let dWdx = 0, dWdy = 0, dWdz = 0;
      if (gradU) {
        dUdx = gradU[0][0]; dUdy = gradU[0][1]; dUdz = gradU[0][2];
        dVdx = gradU[1][0]; dVdy = gradU[1][1]; dVdz = gradU[1][2];
        dWdx = gradU[2][0]; dWdy = gradU[2][1]; dWdz = gradU[2][2];
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 3; c++) {
            const Sij = 0.5 * (gradU[r][c] + gradU[c][r]);
            const Wij = 0.5 * (gradU[r][c] - gradU[c][r]);
            s2 += Sij * Sij;
            w2 += Wij * Wij;
          }
        }
      }
      const S = Math.sqrt(2.0 * s2);
      const _Omega = Math.sqrt(2.0 * w2);
      void _Omega;

      // 2. CD_komega (Menter 2003)
      const gradK = state.gradients?.grad_k?.[i] || [0, 0, 0];
      const gradOmega = state.gradients?.grad_omega?.[i] || [0, 0, 0];
      const gradK_gradOmega = gradK[0] * gradOmega[0] + gradK[1] * gradOmega[1] + gradK[2] * gradOmega[2];

      const CD_komega = Math.max(
        (2.0 * density * this.constants.sigmaOmega2 * gradK_gradOmega) / Math.max(oi, 1e-10),
        1e-10
      );

      // 3. Blending F1 (Menter 2003)
      const term1 = Math.sqrt(ki) / (this.constants.betaStar * oi * y);
      const term2 = (500.0 * nu) / (y * y * oi);
      const term3 = (4.0 * density * this.constants.sigmaOmega2 * ki) / (CD_komega * y * y);
      const arg1 = Math.min(Math.max(term1, term2), term3);
      const f1Val = Math.tanh(Math.pow(arg1, 4));
      F1.push(f1Val);

      // 4. Blending F2 (Menter 2003)
      const arg2 = Math.max((2.0 * Math.sqrt(ki)) / (this.constants.betaStar * oi * y), (500.0 * nu) / (y * y * oi));
      const f2Val = Math.tanh(Math.pow(arg2, 2));
      F2.push(f2Val);

      // 5. Dynamic Turbulent Viscosity with SST Bradshaw limiter [Pa*s]
      const a1Omega = this.constants.a1 * oi;
      const strainF2 = S * f2Val;
      if (strainF2 > a1Omega) bradshawLimitedCount++;
      const mutVal = (this.constants.a1 * density * ki) / Math.max(a1Omega, strainF2);
      nextMuT.push(mutVal);
      if (viscosity > 0) {
        const ratio = mutVal / viscosity;
        if (ratio > maxNutOverMu) {
          maxNutOverMu = ratio;
          maxNutOverMuCell = i;
        }
      }

      // 6. Production (with 10*betaStar*rho*k*omega limiter) & Dissipation [W/m^3]
      const pkRaw = mutVal * S * S;
      const pkCap = 10.0 * this.constants.betaStar * density * ki * oi;
      if (pkRaw > pkCap) pkLimitedCount++;
      const pk = Math.min(pkRaw, pkCap);
      production.push(pk);

      const dk = this.constants.betaStar * density * ki * oi;
      dissipation.push(dk);

      // 7. Cross-Diffusion (Menter 2003) using decoupled physical omegaCdFloor
      const omegaCdDenom = Math.max(oi, omegaCdFloor);
      if (oi < omegaCdFloor) cdFloorHitCount++;
      const cd = 2.0 * (1.0 - f1Val) * density * this.constants.sigmaOmega2 * (1.0 / omegaCdDenom) * gradK_gradOmega;
      crossDiffusion.push(cd);

      // 8. Omega Source Terms: continuous across mutVal = 1e-12 using unclipped Menter (2003) limit alpha*rho*S^2
      const alpha = f1Val * this.constants.alpha1 + (1.0 - f1Val) * this.constants.alpha2;
      const beta = f1Val * this.constants.beta1 + (1.0 - f1Val) * this.constants.beta2;
      const pkLimit = 10.0 * this.constants.betaStar * density * ki * oi;
      const p_omega = pkRaw <= pkLimit
        ? alpha * density * S * S
        : (mutVal > 1e-12 ? (alpha * density * pkLimit) / mutVal : 0.0);
      const d_omega = beta * density * oi * oi;
      omegaProduction.push(p_omega);
      omegaDissipation.push(d_omega);

      // 9. Dynamic Boussinesq Reynolds Stress Tensor [Pa]
      const iso = (2.0 / 3.0) * density * ki;
      Rxx.push(iso - 2.0 * mutVal * dUdx);
      Ryy.push(iso - 2.0 * mutVal * dVdy);
      Rzz.push(iso - 2.0 * mutVal * dWdz);
      Rxy.push(-mutVal * (dUdy + dVdx));
      Rxz.push(-mutVal * (dUdz + dWdx));
      Ryz.push(-mutVal * (dVdz + dWdy));
    }

    const boundedMuT = nextMuT.map(v => Math.max(v, 0));
    const reynoldsStress: ReynoldsStressField = { Rxx, Ryy, Rzz, Rxy, Rxz, Ryz };
    const hasNonFinite =
      boundedMuT.some(v => !Number.isFinite(v)) ||
      F1.some(v => !Number.isFinite(v)) ||
      F2.some(v => !Number.isFinite(v)) ||
      production.some(v => !Number.isFinite(v)) ||
      dissipation.some(v => !Number.isFinite(v)) ||
      omegaProduction.some(v => !Number.isFinite(v)) ||
      omegaDissipation.some(v => !Number.isFinite(v)) ||
      crossDiffusion.some(v => !Number.isFinite(v)) ||
      [Rxx, Ryy, Rzz, Rxy, Rxz, Ryz].some(arr => arr.some(v => !Number.isFinite(v)));

    if (hasNonFinite) {
      return {
        ...state,
        validity: false,
        diagnostics: { ...state.diagnostics, density, viscosity, validationErrorCount: 1 },
        stateHash: pureSha256(JSON.stringify({ prev: state.stateHash, error: 'NON_FINITE_SST_OUTPUT' }))
      };
    }

    const realizability = RealizabilityChecker.check({
      ...state,
      turbulentViscosity: boundedMuT,
      reynoldsStress
    });

    const stateHash = HashUtility.hashNumericArrays(
      `${state.stateHash}:${density}:${viscosity}:${missingGradUCount}:${realizability.realizable ? 1 : 0}`,
      [
        k,
        omega,
        wallDist,
        boundedMuT,
        F1,
        F2,
        production,
        dissipation,
        omegaProduction,
        omegaDissipation,
        crossDiffusion,
        Rxx,
        Ryy,
        Rzz,
        Rxy,
        Rxz,
        Ryz
      ]
    );

    return {
      ...state,
      turbulentViscosity: boundedMuT,
      reynoldsStress,
      production,
      dissipation,
      diagnostics: {
        ...state.diagnostics,
        density,
        viscosity,
        meanF1: size > 0 ? F1.reduce((a, b) => a + b, 0) / size : 0,
        meanF2: size > 0 ? F2.reduce((a, b) => a + b, 0) / size : 0,
        meanCD: size > 0 ? crossDiffusion.reduce((a, b) => a + b, 0) / size : 0,
        F1,
        F2,
        omegaProduction,
        omegaDissipation,
        crossDiffusion,
        missingGradUCount,
        cdFloorHitCount,
        pkLimitedCount,
        bradshawLimitedCount,
        maxNutOverMu,
        maxNutOverMuCell,
        kMin: Number.isFinite(kMinSeen) ? kMinSeen : 0,
        omegaMin: Number.isFinite(omegaMinSeen) ? omegaMinSeen : 0,
        omegaCdFloor,
        reynoldsStressRealizable: realizability.realizable ? 1 : 0,
        boussinesqRealizabilityViolated: realizability.realizable ? 0 : 1
      },
      validity: true,
      stateHash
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
  ): SstTransportAssemblyDetailed {
    if (!state || state.validity === false) {
      throw new Error('[SST_INVALID_STATE] Cannot assemble SST transport equations from invalid TurbulenceModelState.');
    }
    const validation = this.validate(state);
    if (!validation.valid) {
      throw new Error(`[SST_INVALID_STATE] ${validation.errors.join('; ')}`);
    }
    if (!Number.isFinite(material.density) || material.density <= 0) {
      throw new Error(`[SST_INVALID_MATERIAL] material.density must be finite and positive, got ${material.density}`);
    }
    if (!Number.isFinite(material.viscosity) || material.viscosity < 0) {
      throw new Error(`[SST_INVALID_MATERIAL] material.viscosity must be finite and non-negative, got ${material.viscosity}`);
    }
    const effectiveWallMode: WallTreatmentMode =
      wallTreatmentMode !== undefined
        ? assertValidWallTreatmentMode(wallTreatmentMode)
        : 'WALL_RESOLVED_LOW_RE';

    const size = state.turbulentViscosity.length;
    if (!Array.isArray(meanFlow?.meanVelocity) || meanFlow.meanVelocity.length !== size) {
      throw new Error(`[SST_INVALID_MEAN_FLOW] meanFlow.meanVelocity length mismatch (expected ${size}).`);
    }
    const k = state.fields['k'] as number[];
    const omega = state.fields['omega'] as number[];
    const density = new Array<number>(size).fill(material.density);
    const laminarViscosity = new Array<number>(size).fill(material.viscosity);
    const u = meanFlow.meanVelocity.map((v, idx) => {
      if (!Array.isArray(v) || v.length < 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
        throw new Error(`[SST_NONFINITE_VELOCITY] Non-finite meanVelocity at cell ${idx}.`);
      }
      return { x: v[0], y: v[1], z: v[2] };
    });

    const diag = state.diagnostics || {};
    const F1_arr = Array.isArray(diag.F1) ? diag.F1 : new Array<number>(size).fill(1.0);
    const p_om_arr = Array.isArray(diag.omegaProduction) ? diag.omegaProduction : [];
    const cd_arr = Array.isArray(diag.crossDiffusion) ? diag.crossDiffusion : [];
    for (let i = 0; i < size; i++) {
      if (!Number.isFinite(state.production[i]) || !Number.isFinite(F1_arr[i] ?? 1.0)) {
        throw new Error(`[SST_NONFINITE_SOURCE] Non-finite SST production/blending at cell ${i}.`);
      }
      if (
        (p_om_arr[i] !== undefined && !Number.isFinite(p_om_arr[i])) ||
        (cd_arr[i] !== undefined && !Number.isFinite(cd_arr[i]))
      ) {
        throw new Error(`[SST_NONFINITE_SOURCE] Non-finite SST omega source at cell ${i}.`);
      }
    }
    const scalarScheme: ScalarConvectionScheme = convectionOptions?.convectionScheme ?? 'FIRST_ORDER_UPWIND';
    const scalarLimiter: TvdLimiterType = convectionOptions?.tvdLimiter ?? 'VAN_LEER';
    const enableWallProductionConsistency = convectionOptions?.wallProductionConsistency === true;

    // k-equation with blended diffusion sigmaK and Patankar implicit negative destruction:
    // S_k = P_k + (-betaStar * rho * omega) * k
    const kConfig: ScalarTransportConfig = {
      phiName: 'k',
      rho: density,
      u,
      gamma: state.turbulentViscosity.map((mt, i) => {
        const f1 = F1_arr[i] ?? 1.0;
        const sigmaK = f1 * this.constants.sigmaK1 + (1.0 - f1) * this.constants.sigmaK2;
        return material.viscosity + mt * sigmaK;
      }),
      source: state.production.map(p => p),
      sourceLinear: omega.map(oi => -this.constants.betaStar * material.density * oi),
      laminarViscosity,
      wallTreatmentMode: effectiveWallMode,
      convectionScheme: scalarScheme,
      tvdLimiter: scalarLimiter,
      requireNonNegativeScalar: true,
      relaxation: 0.7
    };

    // omega-equation with blended diffusion sigmaOmega, blended beta, molecular mu for wall BC,
    // and Patankar implicit negative destruction + negative cross-diffusion linearization.
    const omegaConfig: ScalarTransportConfig = {
      phiName: 'omega',
      rho: density,
      u,
      gamma: state.turbulentViscosity.map((mt, i) => {
        const f1 = F1_arr[i] ?? 1.0;
        const sigmaOmega = f1 * this.constants.sigmaOmega1 + (1.0 - f1) * this.constants.sigmaOmega2;
        return material.viscosity + mt * sigmaOmega;
      }),
      source: omega.map((_oi, i) => {
        const p_om = p_om_arr[i] ?? 0.0;
        const cd = cd_arr[i] ?? 0.0;
        return p_om + Math.max(cd, 0.0);
      }),
      sourceLinear: omega.map((oi, i) => {
        const f1 = F1_arr[i] ?? 1.0;
        const beta = f1 * this.constants.beta1 + (1.0 - f1) * this.constants.beta2;
        const cd = cd_arr[i] ?? 0.0;
        const diagFloor = typeof diag.omegaCdFloor === 'number' && Number.isFinite(diag.omegaCdFloor) && diag.omegaCdFloor > 0
          ? diag.omegaCdFloor
          : 1e-6;
        return -beta * material.density * oi + Math.min(cd, 0.0) / Math.max(oi, diagFloor);
      }),
      laminarViscosity,
      wallTreatmentMode: effectiveWallMode,
      convectionScheme: scalarScheme,
      tvdLimiter: scalarLimiter,
      requireStrictlyPositiveScalar: true,
      relaxation: 0.5
    };

    const fvmMesh = mesh as unknown as FvmMesh3D;
    const kBoundaryConditionTypes: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'> = {};
    const omegaBoundaryConditionTypes: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'> = {};
    const kBoundaryValues: Record<number, number> = {};
    const omegaBoundaryValues: Record<number, number> = {};
    const omegaCellAccum = new Map<number, { weightedSum: number; areaSum: number }>();
    const pkWallAccum = new Map<number, { weightedSum: number; areaSum: number }>();
    const inletKVar = meanFlow.turbulenceVariables?.inletK;
    const inletOmegaVar = meanFlow.turbulenceVariables?.inletOmega;
    if (inletKVar !== undefined) {
      if (!Array.isArray(inletKVar) || inletKVar.length === 0 || !Number.isFinite(inletKVar[0]) || inletKVar[0] < 0) {
        throw new Error(`[SST_INVALID_INLET_BC] turbulenceVariables.inletK must be a finite non-negative number array, got ${JSON.stringify(inletKVar)}`);
      }
    }
    if (inletOmegaVar !== undefined) {
      if (!Array.isArray(inletOmegaVar) || inletOmegaVar.length === 0 || !Number.isFinite(inletOmegaVar[0]) || inletOmegaVar[0] <= 0) {
        throw new Error(`[SST_INVALID_INLET_BC] turbulenceVariables.inletOmega must be a finite positive number array, got ${JSON.stringify(inletOmegaVar)}`);
      }
    }
    const hasInletK = Array.isArray(inletKVar) && inletKVar.length > 0 && Number.isFinite(inletKVar[0]);
    const hasInletOmega = Array.isArray(inletOmegaVar) && inletOmegaVar.length > 0 && Number.isFinite(inletOmegaVar[0]);
    const sqrtBetaStar = Math.sqrt(this.constants.betaStar);
    const betaStarQuarter = Math.pow(this.constants.betaStar, 0.25);
    const nuMol = material.viscosity / material.density;

    let hasTypedBoundary = false;
    for (const rawFace of (fvmMesh.faces ?? [])) {
      const f = rawFace as {
        faceId?: number;
        ownerCellId?: number;
        neighborCellId?: number | null;
        boundaryType?: string;
        area?: number;
        centroid?: { x: number; y: number; z: number };
        normal?: { x: number; y: number; z: number };
        u_bc?: number;
        v_bc?: number;
        w_bc?: number;
      };
      if (f && f.neighborCellId === -1 && typeof f.faceId === 'number' && typeof f.boundaryType === 'string') {
        const owner = f.ownerCellId ?? 0;
        const isFarfieldType = f.boundaryType === 'FARFIELD' || f.boundaryType === 'PRESSURE_FARFIELD';
        const isFarfieldOutflow = (() => {
          if (!isFarfieldType) return false;
          const ux = f.u_bc ?? convectionOptions?.farfieldVelocity?.x ?? u[owner]?.x ?? 0.0;
          const uy = f.v_bc ?? convectionOptions?.farfieldVelocity?.y ?? u[owner]?.y ?? 0.0;
          const uz = f.w_bc ?? convectionOptions?.farfieldVelocity?.z ?? u[owner]?.z ?? 0.0;
          const nx = f.normal?.x ?? 0.0;
          const ny = f.normal?.y ?? 0.0;
          const nz = f.normal?.z ?? 0.0;
          return (ux * nx + uy * ny + uz * nz) > 1e-9;
        })();
        if (
          f.boundaryType === 'SYMMETRY' ||
          f.boundaryType === 'WALL_SLIP' ||
          f.boundaryType === 'OUTLET' ||
          f.boundaryType === 'PRESSURE_OUTLET' ||
          isFarfieldOutflow
        ) {
          kBoundaryConditionTypes[f.faceId] = 'NEUMANN_ZERO';
          omegaBoundaryConditionTypes[f.faceId] = 'NEUMANN_ZERO';
          hasTypedBoundary = true;
        } else if (f.boundaryType === 'INLET' || f.boundaryType === 'PRESSURE_INLET' || isFarfieldType) {
          kBoundaryConditionTypes[f.faceId] = 'DIRICHLET';
          omegaBoundaryConditionTypes[f.faceId] = 'DIRICHLET';
          kBoundaryValues[f.faceId] = hasInletK ? Math.max(inletKVar![0], 1e-10) : Math.max(k[owner] ?? 1e-4, 1e-10);
          omegaBoundaryValues[f.faceId] = hasInletOmega ? Math.max(inletOmegaVar![0], 1e-4) : Math.max(omega[owner] ?? 1.0, 1.0);
          hasTypedBoundary = true;
        } else if (
          (effectiveWallMode === 'LOG_LAW_WALL_FUNCTIONS' || effectiveWallMode === 'AUTOMATIC_ALL_YPLUS') &&
          isWallBoundaryType(f.boundaryType as import('../../Fvm3DTypes').BoundaryType3D)
        ) {
          // Under equilibrium / Menter automatic near-wall treatment, wall faces carry NEUMANN_ZERO
          // diffusive flux for k and omega, while wall-adjacent cell omega_P is pinned continuously
          // across separation/stagnation and sublayer/log regimes using u_tau* = max(u_tau, beta*^(1/4)*sqrt(k))
          // and omega_P = max(omega_vis, omega_log).
          kBoundaryConditionTypes[f.faceId] = 'NEUMANN_ZERO';
          omegaBoundaryConditionTypes[f.faceId] = 'NEUMANN_ZERO';
          hasTypedBoundary = true;

          const ownerCell = fvmMesh.cells?.[owner];
          if (ownerCell && f.centroid && f.normal && owner < u.length) {
            const ws = evaluateUnifiedWallFace(
              rawFace as import('../../Fvm3DTypes').FvmFace3D,
              ownerCell.centroid,
              u[owner].x,
              u[owner].y,
              u[owner].z,
              material.density,
              material.viscosity,
              effectiveWallMode
            );
            if (ws.dWall > 0) {
              const kOwner = Math.max(k[owner], 0.0);
              const uTauEff = Math.max(ws.uTau, betaStarQuarter * Math.sqrt(kOwner));
              const omegaLog = uTauEff / (sqrtBetaStar * KAPPA * ws.dWall);
              const omegaVis = (6.0 * nuMol) / (this.constants.beta1 * ws.dWall * ws.dWall);
              const omegaP = Math.min(Math.max(Math.max(omegaVis, omegaLog), 1e-4), 1e8);
              const wArea = Math.max(ws.area, 1e-12);
              const prev = omegaCellAccum.get(owner);
              if (prev) {
                prev.weightedSum += omegaP * wArea;
                prev.areaSum += wArea;
              } else {
                omegaCellAccum.set(owner, { weightedSum: omegaP * wArea, areaSum: wArea });
              }
              if (enableWallProductionConsistency && ws.tauWallPa > 0 && ws.uTau > 0) {
                const yp4 = Math.pow(ws.yPlus, 4.0);
                const wLog =
                  effectiveWallMode === 'AUTOMATIC_ALL_YPLUS'
                    ? yp4 / (yp4 + Math.pow(11.225, 4.0))
                    : ws.yPlus > 11.225
                      ? 1.0
                      : 0.0;
                const pkWallRaw = (ws.tauWallPa * ws.uTau) / (KAPPA * ws.dWall);
                const pkCap = 10.0 * this.constants.betaStar * material.density * Math.max(kOwner, 1e-10) * omegaP;
                const pkWallBounded = Math.min(pkWallRaw, pkCap);
                const pkTarget = wLog * pkWallBounded + (1.0 - wLog) * (state.production[owner] ?? 0.0);
                if (Number.isFinite(pkTarget) && pkTarget >= 0) {
                  const prevPk = pkWallAccum.get(owner);
                  if (prevPk) {
                    prevPk.weightedSum += pkTarget * wArea;
                    prevPk.areaSum += wArea;
                  } else {
                    pkWallAccum.set(owner, { weightedSum: pkTarget * wArea, areaSum: wArea });
                  }
                }
              }
            }
          }
        }
      }
    }

    if (hasTypedBoundary) {
      kConfig.boundaryConditionTypes = kBoundaryConditionTypes;
      kConfig.boundaryValues = kBoundaryValues;
      kConfig.includeBoundaryConvection = true;
      omegaConfig.boundaryConditionTypes = omegaBoundaryConditionTypes;
      omegaConfig.boundaryValues = omegaBoundaryValues;
      omegaConfig.includeBoundaryConvection = true;
    }

    const omegaCellOverrides: Record<number, number> = {};
    if (omegaCellAccum.size > 0) {
      for (const [cellIdx, acc] of omegaCellAccum.entries()) {
        omegaCellOverrides[cellIdx] = acc.weightedSum / acc.areaSum;
      }
      omegaConfig.cellValueOverrides = omegaCellOverrides;
    }
    if (enableWallProductionConsistency && pkWallAccum.size > 0 && Array.isArray(kConfig.source)) {
      const updatedSource = [...kConfig.source];
      for (const [cellIdx, acc] of pkWallAccum.entries()) {
        if (cellIdx >= 0 && cellIdx < updatedSource.length && acc.areaSum > 0) {
          updatedSource[cellIdx] = acc.weightedSum / acc.areaSum;
        }
      }
      kConfig.source = updatedSource;
    }

    const kAssembly = ScalarTransportDiscretizer.assembleWithDiagnostics(fvmMesh, kConfig, k);
    const omegaAssembly = ScalarTransportDiscretizer.assembleWithDiagnostics(fvmMesh, omegaConfig, omega);

    return {
      systems: [kAssembly.system, omegaAssembly.system],
      unrelaxedSystems: [kAssembly.unrelaxedSystem, omegaAssembly.unrelaxedSystem],
      omegaOverrides: omegaCellOverrides,
      diagnostics: [kAssembly.diagnostics, omegaAssembly.diagnostics]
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
    const result = SstIndependentVerifier.verify(state);
    return result.isValid && state.validity;
  }

  public evidence(state: TurbulenceModelState): TurbulenceModelEvidence {
    const id = this.getIdentity();
    const verification = SstIndependentVerifier.verify(state);
    const isValid = verification.isValid && state.validity;
    const failureCodes = [
      ...verification.diagnostics,
      ...(!verification.realizabilityPassed ? ['BOUSSINESQ_NON_REALIZABLE'] : []),
      'EXTERNAL_CFD_BENCHMARK_UNVERIFIED'
    ];
    const diagnosticsHash = pureSha256(JSON.stringify(state.diagnostics));
    const verificationHash = pureSha256(JSON.stringify({ isValid, failureCodes, stateHash: state.stateHash }));
    return {
      modelId: this.modelId,
      modelVersion: this.version,
      implementationHash: id.implementationHash,
      equationSetHash: id.equationSetHash,
      configurationHash: id.configurationHash,
      meshHash: pureSha256(`wallDistance:${JSON.stringify(state.wallDistance ?? [])}`),
      meanStateHash: pureSha256(`gradU:${JSON.stringify(state.gradients?.grad_U?.length ?? 0)}`),
      turbulenceStateHash: state.stateHash,
      closureHash: pureSha256('menter-sst-k-omega-2003-dynamic-boussinesq'),
      wallTreatmentHash: pureSha256(JSON.stringify({ constraints: this.applicability.wallTreatmentConstraints, wallDistCount: state.wallDistance?.length ?? 0 })),
      diagnosticsHash,
      verificationHash,
      replayHash: pureSha256(JSON.stringify({ stateHash: state.stateHash, verificationHash })),
      applicability: isValid ? 'valid' : 'invalid',
      capabilityStatus: isValid ? 'IMPLEMENTED_UNPROVEN' : 'FAILED',
      verdict: isValid ? 'UNPROVEN' : 'FAILED',
      failureCodes
    };
  }
}
