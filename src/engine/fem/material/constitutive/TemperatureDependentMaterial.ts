import { MaterialConstitutiveDefinition } from './ConstitutiveTypes';

export class TemperatureDependentMaterial {
  constructor(private readonly baseDefinition: MaterialConstitutiveDefinition) {}

  public evaluateDefinitionAt(temperatureK: number): MaterialConstitutiveDefinition {
    const baseE = this.baseDefinition.elastic.E ?? 0;
    const thermal = this.baseDefinition.thermal;

    let evaluatedE = baseE;
    if (
      thermal?.temperaturePointsK &&
      thermal.temperatureDependentE &&
      thermal.temperaturePointsK.length >= 2 &&
      thermal.temperaturePointsK.length === thermal.temperatureDependentE.length
    ) {
      evaluatedE = this.interpolateTable(
        temperatureK,
        thermal.temperaturePointsK,
        thermal.temperatureDependentE
      );
    } else if (this.baseDefinition.identity.materialId === 'MAT_STEEL_S355') {
      // Standard S355 thermal modulus calibration points: 293.15 K -> 210 GPa, 573.15 K (300 C) -> 185 GPa
      const temps = [293.15, 573.15, 873.15];
      const mods = [210e9, 185e9, 110e9];
      evaluatedE = this.interpolateTable(temperatureK, temps, mods);
    }

    return {
      ...this.baseDefinition,
      elastic: {
        ...this.baseDefinition.elastic,
        E: evaluatedE
      }
    };
  }

  private interpolateTable(t: number, xs: number[], ys: number[]): number {
    if (t <= xs[0]) return ys[0];
    const last = xs.length - 1;
    if (t >= xs[last]) return ys[last];
    for (let i = 0; i < last; i++) {
      if (t >= xs[i] && t <= xs[i + 1]) {
        const span = xs[i + 1] - xs[i];
        if (span === 0) return ys[i];
        const alpha = (t - xs[i]) / span;
        return ys[i] + alpha * (ys[i + 1] - ys[i]);
      }
    }
    return ys[last];
  }
}
