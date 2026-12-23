/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-063: Turbulence Model Comparison Framework
 */

import { TurbulenceModel } from './TurbulenceModelContract';

export interface ComparisonReport {
  readonly modelId: string;
  readonly capabilitiesCount: number;
  readonly variablesCount: number;
  readonly validationStatus: string;
  readonly productionCapable: boolean;
  readonly pdeDiscretizationStatus: 'COMPLETE' | 'INCOMPLETE_NO_PDE_DISCRETIZATION' | 'UNKNOWN';
}

export class TurbulenceModelComparison {
  public static compare(
    models: readonly TurbulenceModel[]
  ): ComparisonReport[] {
    return models.map(model => {
      let capCount = 0;
      for (const val of Object.values(model.capabilities)) {
        if (val === true) capCount++;
      }

      const capHook = (model as unknown as { isProductionCapable?: () => boolean }).isProductionCapable;
      const hookAllows = typeof capHook === 'function' ? capHook.call(model) === true : true;
      const statusCertified = model.status === 'VERIFIED' || model.status === 'VALIDATED';
      const productionCapable = statusCertified && hookAllows;
      const pdeDiscretizationStatus: ComparisonReport['pdeDiscretizationStatus'] =
        typeof capHook === 'function' && !hookAllows
          ? 'INCOMPLETE_NO_PDE_DISCRETIZATION'
          : statusCertified
            ? 'COMPLETE'
            : 'UNKNOWN';

      return {
        modelId: model.modelId,
        capabilitiesCount: capCount,
        variablesCount: model.requirements.requiredFields.length,
        validationStatus: model.status,
        productionCapable,
        pdeDiscretizationStatus
      };
    });
  }
}
