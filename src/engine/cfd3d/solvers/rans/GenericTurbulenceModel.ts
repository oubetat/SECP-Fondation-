/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-063: Generic Turbulence Model Implementation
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
  TurbulenceModelEvidence,
  TransportEquationPlaceholder
} from './TurbulenceModelContract';
import { CFDMesh3D } from '../../mesh/CFDMeshTypes';
import { RansFieldState, ReynoldsStressField } from './RansSolverTypes';
import { MaterialProperties } from '../laminar/LaminarSolverTypes';
import { FvmMesh3D } from '../../Fvm3DTypes';
import { pureSha256 } from '../../../../polyfills/crypto';
import { RealizabilityChecker } from './RealizabilityChecker';

export class GenericTurbulenceModel implements TurbulenceModel {
  public readonly modelId = 'rans.generic-model';
  public readonly version = '1.0.0';
  public readonly family = TurbulenceModelFamily.TwoEquation;
  public readonly status = TurbulenceModelStatus.UNPROVEN;

  public readonly capabilities: TurbulenceModelCapabilities = {
    steady: true,
    transient: false,
    incompressible: true,
    compressible: false,
    heatTransfer: false,
    buoyancy: false,
    wallFunctions: true,
    wallResolved: false,
    rotatingFrames: false,
    multiphase: false,
    reactingFlow: false
  };

  public readonly requirements: TurbulenceModelRequirements = {
    requiredFields: ['k', 'omega'],
    requiredGradients: ['grad_U'],
    requiredMaterialProperties: ['density', 'viscosity'],
    requiredBoundaryConditions: ['wall', 'inlet'],
    requiredWallInformation: ['wallDistance'],
    requiredNumericalFeatures: ['boundedness']
  };

  public readonly applicability: TurbulenceModelApplicability = {
    reynoldsNumberRange: { min: 1000, max: 100000 },
    machRange: { min: 0.0, max: 0.3 },
    temperatureRange: { min: 273, max: 373 },
    wallTreatmentConstraints: ['standard_wall_function'],
    geometryConstraints: [],
    flowRegime: 'Turbulent',
    numericalRestrictions: []
  };

  public getIdentity(): TurbulenceModelIdentity {
    return {
      modelId: this.modelId,
      family: this.family,
      version: this.version,
      implementationHash: pureSha256(JSON.stringify({ modelId: this.modelId, version: this.version, capabilities: this.capabilities })),
      equationSetHash: pureSha256(JSON.stringify({ equations: ['k-transport', 'omega-transport'], family: this.family })),
      configurationHash: pureSha256(JSON.stringify({ requirements: this.requirements, applicability: this.applicability }))
    };
  }

  public initialize(
    mesh: CFDMesh3D,
    meanFlow: RansFieldState,
    material: MaterialProperties,
    config: Record<string, unknown>
  ): TurbulenceModelState {
    if (!material || typeof material.density !== 'number' || !Number.isFinite(material.density) || material.density <= 0) {
      throw new Error('[TURBULENCE_INVALID_MATERIAL] material.density must be a finite positive number.');
    }
    const size = meanFlow.meanVelocity.length;
    const kVal = typeof config?.initialK === 'number' && Number.isFinite(config.initialK) && config.initialK >= 0 ? config.initialK : 1e-5;
    const omegaVal = typeof config?.initialOmega === 'number' && Number.isFinite(config.initialOmega) && config.initialOmega > 0 ? config.initialOmega : 1e-3;
    const rho = material.density;
    // Dynamic eddy viscosity mu_t = rho * (k / omega), matching SstKomegaModel and RansMomentumAssembly
    const muT = rho * (kVal / omegaVal);
    const k = new Array<number>(size).fill(kVal);
    const omega = new Array<number>(size).fill(omegaVal);
    const turbulentViscosity = new Array<number>(size).fill(muT);
    const production = new Array<number>(size).fill(0.0);
    const dissipation = new Array<number>(size).fill(0.09 * rho * kVal * omegaVal);
    const zeroRow = (): readonly [number, number, number] => [0, 0, 0];
    const grad_U = Array.from({ length: size }, () => [zeroRow(), zeroRow(), zeroRow()]);

    const stateHash = pureSha256(JSON.stringify({
      modelId: this.modelId,
      size,
      rho,
      k,
      omega,
      turbulentViscosity,
      production,
      dissipation,
      grad_U,
      meshId: (mesh as unknown as { meshId?: string; id?: string })?.meshId ?? (mesh as unknown as { id?: string })?.id ?? 'mesh'
    }));

    return {
      modelIdentity: this.getIdentity(),
      fields: { k, omega },
      gradients: { grad_U },
      turbulentViscosity,
      production,
      dissipation,
      diagnostics: {
        density: rho,
        initialK: kVal,
        initialOmega: omegaVal,
        initialTurbulentViscosity: muT,
        kinematicTurbulentViscosity: kVal / omegaVal
      },
      validity: size > 0 && Number.isFinite(muT) && muT >= 0,
      stateHash
    };
  }

  public validate(state: TurbulenceModelState): { valid: boolean; errors: string[] } {
    const errors: string[] = [];
    if (!state || !state.fields || !Array.isArray(state.turbulentViscosity)) {
      return { valid: false, errors: ['INVALID_STATE: Missing fields or turbulentViscosity array'] };
    }

    const n = state.turbulentViscosity.length;
    const k = state.fields.k;
    const omega = state.fields.omega;

    if (!Array.isArray(k) || k.length !== n) {
      errors.push('INVALID_K_FIELD: Field k missing or length mismatch with turbulentViscosity');
    }
    if (!Array.isArray(omega) || omega.length !== n) {
      errors.push('INVALID_OMEGA_FIELD: Field omega missing or length mismatch with turbulentViscosity');
    }

    const diagDensity = state.diagnostics?.density;
    if (diagDensity !== undefined && (typeof diagDensity !== 'number' || !Number.isFinite(diagDensity) || diagDensity <= 0)) {
      errors.push('INVALID_DENSITY: diagnostics.density must be a finite positive number');
    }

    for (let i = 0; i < n; i++) {
      const muT = state.turbulentViscosity[i];
      if (!Number.isFinite(muT) || muT < 0) {
        errors.push(`INVALID_TURBULENT_VISCOSITY: Non-finite or negative value at index ${i}`);
        break;
      }
    }

    if (Array.isArray(k)) {
      for (let i = 0; i < k.length; i++) {
        if (!Number.isFinite(k[i]) || k[i] < 0) {
          errors.push(`NEGATIVE_OR_NONFINITE_K: Invalid k at index ${i}`);
          break;
        }
      }
    }

    if (Array.isArray(omega)) {
      for (let i = 0; i < omega.length; i++) {
        if (!Number.isFinite(omega[i]) || omega[i] <= 0) {
          errors.push(`INVALID_OMEGA: Non-positive or non-finite omega at index ${i}`);
          break;
        }
      }
    }

    const gradU = state.gradients?.grad_U;
    if (gradU !== undefined) {
      if (!Array.isArray(gradU) || gradU.length !== n) {
        errors.push(`INVALID_GRAD_U: grad_U length mismatch (expected ${n})`);
      } else {
        let gradError = false;
        for (let i = 0; i < n && !gradError; i++) {
          const cellGrad = gradU[i];
          if (!Array.isArray(cellGrad) || cellGrad.length !== 3) {
            errors.push(`INVALID_GRAD_U: grad_U[${i}] must have 3 rows`);
            gradError = true;
            break;
          }
          for (let r = 0; r < 3 && !gradError; r++) {
            const row = cellGrad[r] as unknown;
            if (!row) {
              errors.push(`INVALID_GRAD_U: grad_U[${i}][${r}] is missing`);
              gradError = true;
              break;
            }
            const vals = Array.isArray(row)
              ? [row[0], row[1], row[2]]
              : [(row as { x?: unknown }).x, (row as { y?: unknown }).y, (row as { z?: unknown }).z];
            if (vals.length !== 3 || vals.some(v => typeof v !== 'number' || !Number.isFinite(v))) {
              errors.push(`INVALID_GRAD_U: Non-finite or malformed gradient component at cell ${i}, row ${r}`);
              gradError = true;
              break;
            }
          }
        }
      }
    }

    if (state.reynoldsStress) {
      const rs = state.reynoldsStress;
      const comps = [rs.Rxx, rs.Ryy, rs.Rzz, rs.Rxy, rs.Rxz, rs.Ryz];
      if (comps.some(c => !Array.isArray(c) || c.length !== n)) {
        errors.push(`INVALID_REYNOLDS_STRESS: Component length mismatch (expected ${n})`);
      } else if (comps.some(c => c.some(v => typeof v !== 'number' || !Number.isFinite(v)))) {
        errors.push('INVALID_REYNOLDS_STRESS: Non-finite Reynolds stress component detected');
      }
    }

    return { valid: errors.length === 0, errors };
  }

  /**
   * GenericTurbulenceModel is a contract/reference model without FVM PDE transport discretization.
   */
  public isProductionCapable(): boolean {
    return false;
  }

  public assertProductionCapable(): never {
    throw new Error(
      '[UNSUPPORTED_PRODUCTION_EXECUTION] GenericTurbulenceModel lacks FVM PDE transport discretization and is UNPROVEN for production CFD execution.'
    );
  }

  public evaluate(
    state: TurbulenceModelState,
    _meanFlow?: RansFieldState,
    material?: MaterialProperties
  ): TurbulenceModelState {
    const validation = this.validate(state);
    if (!validation.valid) {
      return {
        ...state,
        validity: false,
        diagnostics: { ...state.diagnostics, validationErrorCount: validation.errors.length },
        stateHash: pureSha256(JSON.stringify({ prev: state.stateHash, errors: validation.errors }))
      };
    }

    const rhoSource = material !== undefined ? material.density : state.diagnostics?.density;
    if (typeof rhoSource !== 'number' || !Number.isFinite(rhoSource) || rhoSource <= 0) {
      const errMsg = 'INVALID_DENSITY: Finite positive material.density or diagnostics.density is required for evaluate()';
      return {
        ...state,
        validity: false,
        diagnostics: { ...state.diagnostics, validationErrorCount: 1 },
        stateHash: pureSha256(JSON.stringify({ prev: state.stateHash, errors: [errMsg] }))
      };
    }
    const rho = rhoSource;

    const k = state.fields.k;
    const omega = state.fields.omega;
    const n = state.turbulentViscosity.length;
    // Dynamic eddy viscosity mu_t = rho * (k / omega), identical convention to initialize()
    const muT = k.map((ki, i) => rho * (ki / omega[i]));
    const dissipation = k.map((ki, i) => 0.09 * rho * ki * omega[i]);
    const gradU = state.gradients?.grad_U;

    const readComp = (row: unknown, axis: 0 | 1 | 2): number => {
      if (!row) return 0;
      if (Array.isArray(row)) return Number(row[axis] ?? 0);
      const v = row as { x?: number; y?: number; z?: number };
      return axis === 0 ? Number(v.x ?? 0) : axis === 1 ? Number(v.y ?? 0) : Number(v.z ?? 0);
    };

    // Boussinesq turbulent kinetic energy production: P_k = 2 * mu_t * S_ij * S_ij
    const production = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      const g = gradU?.[i];
      if (!g) continue;
      const dUdx = readComp(g[0], 0);
      const dUdy = readComp(g[0], 1);
      const dUdz = readComp(g[0], 2);
      const dVdx = readComp(g[1], 0);
      const dVdy = readComp(g[1], 1);
      const dVdz = readComp(g[1], 2);
      const dWdx = readComp(g[2], 0);
      const dWdy = readComp(g[2], 1);
      const dWdz = readComp(g[2], 2);

      const s11 = dUdx;
      const s22 = dVdy;
      const s33 = dWdz;
      const s12 = 0.5 * (dUdy + dVdx);
      const s13 = 0.5 * (dUdz + dWdx);
      const s23 = 0.5 * (dVdz + dWdy);
      const sSq = s11 * s11 + s22 * s22 + s33 * s33 + 2.0 * (s12 * s12 + s13 * s13 + s23 * s23);
      production[i] = 2.0 * muT[i] * sSq;
    }

    const reynoldsStressInput: TurbulenceModelState = {
      ...state,
      turbulentViscosity: muT,
      diagnostics: { ...state.diagnostics, density: rho }
    };
    const reynoldsStress = this.computeReynoldsStress(reynoldsStressInput);
    const hasNonFiniteOutput =
      muT.some(v => !Number.isFinite(v) || v < 0) ||
      production.some(v => !Number.isFinite(v) || v < 0) ||
      dissipation.some(v => !Number.isFinite(v) || v < 0) ||
      [reynoldsStress.Rxx, reynoldsStress.Ryy, reynoldsStress.Rzz, reynoldsStress.Rxy, reynoldsStress.Rxz, reynoldsStress.Ryz]
        .some(arr => arr.some(v => !Number.isFinite(v)));

    if (hasNonFiniteOutput) {
      const errMsg = 'NUMERIC_OVERFLOW_OR_NONFINITE_OUTPUT: Computed turbulence quantities contain non-finite or negative values';
      return {
        ...state,
        validity: false,
        diagnostics: { ...state.diagnostics, density: rho, validationErrorCount: 1 },
        stateHash: pureSha256(JSON.stringify({ prev: state.stateHash, errors: [errMsg] }))
      };
    }

    const realizability = RealizabilityChecker.check({ ...reynoldsStressInput, reynoldsStress });
    const stateHash = pureSha256(JSON.stringify({
      prev: state.stateHash,
      rho,
      k,
      omega,
      muT,
      production,
      dissipation,
      reynoldsStress,
      realizable: realizability.realizable
    }));

    return {
      ...state,
      turbulentViscosity: muT,
      production,
      dissipation,
      reynoldsStress,
      diagnostics: {
        ...state.diagnostics,
        density: rho,
        cellCount: n,
        maxTurbulentViscosity: muT.length > 0 ? Math.max(...muT) : 0,
        kinematicTurbulentViscosityMax: n > 0 ? Math.max(...k.map((ki, i) => ki / omega[i])) : 0,
        maxProduction: production.length > 0 ? Math.max(...production) : 0,
        maxDissipation: dissipation.length > 0 ? Math.max(...dissipation) : 0,
        reynoldsStressRealizable: realizability.realizable ? 1 : 0,
        pdeDiscretized: 0,
        productionCapable: 0
      },
      validity: true,
      stateHash
    };
  }

  public assembleTransportEquations(_mesh: CFDMesh3D | FvmMesh3D, _state: TurbulenceModelState): TransportEquationPlaceholder[] {
    // Explicit incomplete placeholder: no FVM PDE discretization/LinearSystem assembly is implemented for GenericTurbulenceModel.
    const missingComponents = Object.freeze([
      'convection',
      'diffusion',
      'sourceLinearization',
      'boundaryConditions',
      'linearSystemAssembly',
      'solverCoupling'
    ]);
    return [
      Object.freeze({
        equationId: 'k-transport',
        transportedField: 'k',
        status: 'INCOMPLETE_NO_PDE_DISCRETIZATION' as const,
        discretizationStatus: 'INCOMPLETE_NO_PDE_DISCRETIZATION' as const,
        productionCapable: false,
        governingEquation: 'd(rho*k)/dt + div(rho*U*k) = div((mu + mu_t/sigma_k)*grad(k)) + P_k - betaStar*rho*k*omega',
        missingComponents,
        reason: 'GenericTurbulenceModel is a contract/reference model; FVM PDE transport discretization is not implemented.'
      }),
      Object.freeze({
        equationId: 'omega-transport',
        transportedField: 'omega',
        status: 'INCOMPLETE_NO_PDE_DISCRETIZATION' as const,
        discretizationStatus: 'INCOMPLETE_NO_PDE_DISCRETIZATION' as const,
        productionCapable: false,
        governingEquation: 'd(rho*omega)/dt + div(rho*U*omega) = div((mu + mu_t/sigma_omega)*grad(omega)) + P_omega - beta*rho*omega^2',
        missingComponents,
        reason: 'GenericTurbulenceModel is a contract/reference model; FVM PDE transport discretization is not implemented.'
      })
    ];
  }

  public computeTurbulentViscosity(state: TurbulenceModelState): readonly number[] {
    return state.turbulentViscosity;
  }

  /**
   * Computes dimensionally consistent dynamic Boussinesq Reynolds stress tensor [Pa = kg/(m*s^2)]:
   *   tau^R_ij = (2/3) * rho * k * delta_ij - mu_t * (dU_i/dx_j + dU_j/dx_i)
   *            = (2/3) * rho * k * delta_ij - 2 * mu_t * S_ij
   * where mu_t = rho * k / omega [Pa*s] and rho is positive finite density [kg/m^3].
   * Note: Unclipped linear Boussinesq closure can violate realizability at high dimensionless shear rate.
   */
  public computeReynoldsStress(state: TurbulenceModelState): ReynoldsStressField {
    const rho = state.diagnostics?.density;
    if (typeof rho !== 'number' || !Number.isFinite(rho) || rho <= 0) {
      throw new Error(
        '[TURBULENCE_INVALID_DENSITY] computeReynoldsStress requires a finite positive diagnostics.density [kg/m^3] for dimensional consistency with dynamic mu_t [Pa*s].'
      );
    }

    const n = state.turbulentViscosity.length;
    const k = state.fields.k;
    if (!Array.isArray(k) || k.length !== n) {
      throw new Error(`[TURBULENCE_FIELD_MISMATCH] k field length must equal turbulentViscosity length (${n}).`);
    }
    const gradU = state.gradients?.grad_U;
    if (gradU !== undefined && (!Array.isArray(gradU) || gradU.length !== n)) {
      throw new Error(`[TURBULENCE_FIELD_MISMATCH] grad_U length must equal turbulentViscosity length (${n}).`);
    }

    const Rxx = new Array<number>(n);
    const Ryy = new Array<number>(n);
    const Rzz = new Array<number>(n);
    const Rxy = new Array<number>(n);
    const Rxz = new Array<number>(n);
    const Ryz = new Array<number>(n);

    const readComp = (row: unknown, axis: 0 | 1 | 2): number => {
      if (!row) return 0;
      if (Array.isArray(row)) return Number(row[axis] ?? 0);
      const v = row as { x?: number; y?: number; z?: number };
      return axis === 0 ? Number(v.x ?? 0) : axis === 1 ? Number(v.y ?? 0) : Number(v.z ?? 0);
    };

    for (let i = 0; i < n; i++) {
      // Dynamic isotropic part: (2/3) * rho * k [Pa], dimensionally consistent with mu_t * S_ij [Pa]
      const iso = (2.0 / 3.0) * rho * k[i];
      const muT = state.turbulentViscosity[i];
      const g = gradU?.[i];

      const dUdx = g ? readComp(g[0], 0) : 0;
      const dUdy = g ? readComp(g[0], 1) : 0;
      const dUdz = g ? readComp(g[0], 2) : 0;
      const dVdx = g ? readComp(g[1], 0) : 0;
      const dVdy = g ? readComp(g[1], 1) : 0;
      const dVdz = g ? readComp(g[1], 2) : 0;
      const dWdx = g ? readComp(g[2], 0) : 0;
      const dWdy = g ? readComp(g[2], 1) : 0;
      const dWdz = g ? readComp(g[2], 2) : 0;

      Rxx[i] = iso - 2.0 * muT * dUdx;
      Ryy[i] = iso - 2.0 * muT * dVdy;
      Rzz[i] = iso - 2.0 * muT * dWdz;
      Rxy[i] = -muT * (dUdy + dVdx);
      Rxz[i] = -muT * (dUdz + dWdx);
      Ryz[i] = -muT * (dVdz + dWdy);
    }

    return { Rxx, Ryy, Rzz, Rxy, Rxz, Ryz };
  }

  public diagnostics(state: TurbulenceModelState): Record<string, number | readonly number[]> {
    const k = state.fields.k ?? [];
    const omega = state.fields.omega ?? [];
    const muT = state.turbulentViscosity ?? [];
    const prod = state.production ?? [];
    const diss = state.dissipation ?? [];
    const realizable = RealizabilityChecker.check(state).realizable;
    return {
      cellCount: muT.length,
      minK: k.length > 0 ? Math.min(...k) : 0,
      maxK: k.length > 0 ? Math.max(...k) : 0,
      minOmega: omega.length > 0 ? Math.min(...omega) : 0,
      maxTurbulentViscosity: muT.length > 0 ? Math.max(...muT) : 0,
      maxProduction: prod.length > 0 ? Math.max(...prod) : 0,
      maxDissipation: diss.length > 0 ? Math.max(...diss) : 0,
      reynoldsStressRealizable: realizable ? 1 : 0,
      pdeDiscretized: 0,
      productionCapable: 0
    };
  }

  public verify(state: TurbulenceModelState): boolean {
    const validation = this.validate(state);
    return validation.valid && state.validity === true;
  }

  public evidence(state: TurbulenceModelState): TurbulenceModelEvidence {
    const id = this.getIdentity();
    const validation = this.validate(state);
    const realizability = RealizabilityChecker.check(state);
    const diagHash = pureSha256(JSON.stringify(this.diagnostics(state)));
    const failureCodes = [
      ...validation.errors,
      ...(realizability.realizable ? [] : ['NON_REALIZABLE_STRESS']),
      'PDE_DISCRETIZATION_INCOMPLETE',
      'UNSUPPORTED_PRODUCTION_EXECUTION'
    ];
    const verifyHash = pureSha256(JSON.stringify({ valid: validation.valid, errors: failureCodes, stateHash: state.stateHash }));

    return {
      modelId: this.modelId,
      modelVersion: this.version,
      implementationHash: id.implementationHash,
      equationSetHash: id.equationSetHash,
      configurationHash: id.configurationHash,
      meshHash: pureSha256(`mesh:${state.turbulentViscosity.length}`),
      meanStateHash: pureSha256(`mean:${JSON.stringify(state.gradients?.grad_U ? state.gradients.grad_U.length : 0)}`),
      turbulenceStateHash: state.stateHash,
      closureHash: pureSha256('boussinesq-dynamic-two-equation'),
      wallTreatmentHash: pureSha256(JSON.stringify(this.applicability.wallTreatmentConstraints)),
      diagnosticsHash: diagHash,
      verificationHash: verifyHash,
      replayHash: pureSha256(JSON.stringify({ stateHash: state.stateHash, verifyHash })),
      applicability: validation.valid ? 'valid' : 'invalid',
      capabilityStatus: 'UNPROVEN',
      verdict: 'UNPROVEN',
      failureCodes
    };
  }
}
