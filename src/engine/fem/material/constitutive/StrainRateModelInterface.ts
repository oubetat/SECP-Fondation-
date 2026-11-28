import { ConstitutiveResponse, MaterialPointState } from './ConstitutiveTypes';

export interface StrainRateEvaluationInput {
  strainIncrement: number[];
  strainRateVoigt: number[];
  dtSeconds: number;
  temperatureK: number;
  state: MaterialPointState;
}

export interface IStrainRateModelInterface {
  computeDynamicYieldStress?(staticYieldStress: number, strainRate: number, temperature?: number): number;
}

export abstract class StrainRateModelInterface implements IStrainRateModelInterface {
  abstract computeDynamicYieldStress(staticYieldStress: number, strainRate: number, temperature?: number): number;

  public static evaluateStrainRateResponse(input: StrainRateEvaluationInput): ConstitutiveResponse {
    return {
      stress: [...input.state.stress],
      tangent: Array.from({ length: 6 }, () => new Array(6).fill(0)),
      plasticStrain: [...input.state.plasticStrain],
      equivalentPlasticStrain: input.state.equivalentPlasticStrain,
      backStress: [...input.state.backStress],
      elasticEnergyDensity: input.state.elasticEnergyDensity,
      plasticDissipationIncrement: 0,
      updatedState: input.state,
      converged: false,
      failure: {
        code: 'ERR_UNSUPPORTED_RATE_MODEL',
        location: 'StrainRateModelInterface.evaluateStrainRateResponse',
        elementId: input.state.elementId,
        integrationPointId: input.state.integrationPointId,
        reason: 'No strain-rate constitutive law registered; refusing silent fallback.'
      }
    };
  }
}
