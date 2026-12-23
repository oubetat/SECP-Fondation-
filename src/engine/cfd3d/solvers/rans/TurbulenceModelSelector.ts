/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-063: Turbulence Model Selector
 */

import { TurbulenceModel, TurbulenceModelCapabilities, TurbulenceModelStatus } from './TurbulenceModelContract';
import { TurbulenceModelRegistry } from './TurbulenceModelRegistry';

export class TurbulenceModelSelector {
  public static filterByCapability(
    cap: keyof TurbulenceModelCapabilities
  ): readonly TurbulenceModel[] {
    const registry = TurbulenceModelRegistry.getInstance();
    return registry.list().filter(model => model.capabilities[cap] === true);
  }

  public static filterByRequirements(
    requiredField: string
  ): readonly TurbulenceModel[] {
    const registry = TurbulenceModelRegistry.getInstance();
    return registry.list().filter(model => model.requirements.requiredFields.includes(requiredField));
  }

  public static filterProductionCapable(): readonly TurbulenceModel[] {
    const registry = TurbulenceModelRegistry.getInstance();
    return registry.list().filter(model => {
      const statusOk =
        model.status === TurbulenceModelStatus.VERIFIED ||
        model.status === TurbulenceModelStatus.VALIDATED;
      const capHook = (model as unknown as { isProductionCapable?: () => boolean }).isProductionCapable;
      const hookOk = typeof capHook === 'function' ? capHook.call(model) === true : true;
      return statusOk && hookOk;
    });
  }

  public static reportIncompatible(
    model: TurbulenceModel,
    unsupportedFeatures: string[]
  ): string[] {
    const incompatibilities: string[] = [];
    const capabilitiesMap: Record<string, boolean> = { ...model.capabilities };
    for (const feat of unsupportedFeatures) {
      if (capabilitiesMap[feat] === false) {
        incompatibilities.push(`Model ${model.modelId} does not support capability: ${feat}`);
      }
    }
    if (model.status === TurbulenceModelStatus.UNPROVEN || model.status === TurbulenceModelStatus.PLANNED || model.status === TurbulenceModelStatus.FAILED) {
      incompatibilities.push(`Model ${model.modelId} status is ${model.status} (not production-capable)`);
    }
    const capHook = (model as unknown as { isProductionCapable?: () => boolean }).isProductionCapable;
    if (typeof capHook === 'function' && capHook.call(model) !== true) {
      incompatibilities.push(`Model ${model.modelId} has incomplete PDE discretization (not production-capable)`);
    }
    return incompatibilities;
  }
}
