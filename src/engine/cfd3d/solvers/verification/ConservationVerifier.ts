/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-070: Conservation Verifier for Mass, Momentum, and Energy
 */

export interface ConservationReport {
  readonly massImbalance: number;
  readonly momentumImbalance: number;
  readonly energyImbalance: number;
  readonly isConservative: boolean;
}

export interface MomentumConservationReport {
  readonly momentumImbalance: number; // N (kg·m/s²)
  readonly isConservative: boolean;
}

export interface EnergyConservationReport {
  readonly energyImbalance: number; // W (J/s)
  readonly isConservative: boolean;
}

export interface FullConservationInput {
  readonly mass: {
    readonly inflows: readonly number[];
    readonly outflows: readonly number[];
    readonly sources: readonly number[];
  };
  readonly momentum: {
    readonly inMassFluxes: readonly number[];
    readonly inVelocities: readonly number[];
    readonly outMassFluxes: readonly number[];
    readonly outVelocities: readonly number[];
    readonly sourceForces: readonly number[];
  };
  readonly energy: {
    readonly inMassFluxes: readonly number[];
    readonly inEnthalpies: readonly number[];
    readonly outMassFluxes: readonly number[];
    readonly outEnthalpies: readonly number[];
    readonly sourcePowers: readonly number[];
  };
}

export interface FullConservationReport {
  readonly massImbalance: number;
  readonly momentumImbalance: number;
  readonly energyImbalance: number;
  readonly massConservative: boolean;
  readonly momentumConservative: boolean;
  readonly energyConservative: boolean;
  readonly isConservative: boolean;
}

const CONSERVATION_THRESHOLD = 1e-12;

export class ConservationVerifier {
  private static isFiniteArray(values: readonly number[]): boolean {
    return values.every((v) => typeof v === 'number' && Number.isFinite(v));
  }

  private static sumWeighted(massFluxes: readonly number[], specificValues: readonly number[]): number {
    let total = 0.0;
    for (let i = 0; i < massFluxes.length; i++) {
      total += massFluxes[i] * specificValues[i];
    }
    return total;
  }

  /**
   * @deprecated Legacy mass-only scalar balance kept for backward compatibility
   * (including CFDVerificationFormulaAudit and older verification tests).
   * In this legacy method, `momentumImbalance` and `energyImbalance` are mass
   * fallback aliases — NOT independent physical momentum (N) or energy (W) balances.
   * Use `calculateMomentumImbalance`, `calculateEnergyImbalance`, or
   * `calculateFullConservation` for real physical conservation checks.
   */
  public static calculateImbalance(
    inflows: readonly number[],
    outflows: readonly number[],
    sources: readonly number[]
  ): ConservationReport {
    // Fail-closed: invalid input arrays
    if (!Array.isArray(inflows) || !Array.isArray(outflows) || !Array.isArray(sources)) {
      throw new Error('CONSERVATION_INPUTS_INVALID');
    }

    // Fail-closed: non-finite values anywhere
    const allFinite = [...inflows, ...outflows, ...sources].every(
      (v) => typeof v === 'number' && Number.isFinite(v)
    );
    if (!allFinite) {
      return {
        massImbalance: Infinity,
        momentumImbalance: Infinity,
        energyImbalance: Infinity,
        isConservative: false,
      };
    }

    const sumIn = inflows.reduce((a, b) => a + b, 0.0);
    const sumOut = outflows.reduce((a, b) => a + b, 0.0);
    const sumSrc = sources.reduce((a, b) => a + b, 0.0);

    // Real mass balance — legacy fallback alias returned for momentum/energy fields
    const imbalance = Math.abs(sumIn - sumOut - sumSrc);

    const isConservative = imbalance < CONSERVATION_THRESHOLD;

    return {
      massImbalance: imbalance,
      momentumImbalance: imbalance,
      energyImbalance: imbalance,
      isConservative,
    };
  }

  /**
   * Control-volume steady momentum balance (N = kg·m/s²):
   * |Σ(ṁ_in · v_in) - Σ(ṁ_out · v_out) - ΣF_src|
   */
  public static calculateMomentumImbalance(
    inMassFluxes: readonly number[],
    inVelocities: readonly number[],
    outMassFluxes: readonly number[],
    outVelocities: readonly number[],
    sourceForces: readonly number[]
  ): MomentumConservationReport {
    if (
      !Array.isArray(inMassFluxes) ||
      !Array.isArray(inVelocities) ||
      !Array.isArray(outMassFluxes) ||
      !Array.isArray(outVelocities) ||
      !Array.isArray(sourceForces)
    ) {
      throw new Error('MOMENTUM_CONSERVATION_INPUTS_INVALID');
    }

    if (
      inMassFluxes.length !== inVelocities.length ||
      outMassFluxes.length !== outVelocities.length
    ) {
      throw new Error('MOMENTUM_CONSERVATION_LENGTH_MISMATCH');
    }

    if (
      !this.isFiniteArray(inMassFluxes) ||
      !this.isFiniteArray(inVelocities) ||
      !this.isFiniteArray(outMassFluxes) ||
      !this.isFiniteArray(outVelocities) ||
      !this.isFiniteArray(sourceForces)
    ) {
      return {
        momentumImbalance: Infinity,
        isConservative: false,
      };
    }

    const sumMomIn = this.sumWeighted(inMassFluxes, inVelocities);
    const sumMomOut = this.sumWeighted(outMassFluxes, outVelocities);
    const sumForces = sourceForces.reduce((a, b) => a + b, 0.0);
    const momentumImbalance = Math.abs(sumMomIn - sumMomOut - sumForces);

    return {
      momentumImbalance,
      isConservative: Number.isFinite(momentumImbalance) && momentumImbalance < CONSERVATION_THRESHOLD,
    };
  }

  /**
   * Control-volume steady energy balance (W = J/s):
   * |Σ(ṁ_in · h_in) - Σ(ṁ_out · h_out) - ΣP_src|
   */
  public static calculateEnergyImbalance(
    inMassFluxes: readonly number[],
    inEnthalpies: readonly number[],
    outMassFluxes: readonly number[],
    outEnthalpies: readonly number[],
    sourcePowers: readonly number[]
  ): EnergyConservationReport {
    if (
      !Array.isArray(inMassFluxes) ||
      !Array.isArray(inEnthalpies) ||
      !Array.isArray(outMassFluxes) ||
      !Array.isArray(outEnthalpies) ||
      !Array.isArray(sourcePowers)
    ) {
      throw new Error('ENERGY_CONSERVATION_INPUTS_INVALID');
    }

    if (
      inMassFluxes.length !== inEnthalpies.length ||
      outMassFluxes.length !== outEnthalpies.length
    ) {
      throw new Error('ENERGY_CONSERVATION_LENGTH_MISMATCH');
    }

    if (
      !this.isFiniteArray(inMassFluxes) ||
      !this.isFiniteArray(inEnthalpies) ||
      !this.isFiniteArray(outMassFluxes) ||
      !this.isFiniteArray(outEnthalpies) ||
      !this.isFiniteArray(sourcePowers)
    ) {
      return {
        energyImbalance: Infinity,
        isConservative: false,
      };
    }

    const sumEnergyIn = this.sumWeighted(inMassFluxes, inEnthalpies);
    const sumEnergyOut = this.sumWeighted(outMassFluxes, outEnthalpies);
    const sumPowers = sourcePowers.reduce((a, b) => a + b, 0.0);
    const energyImbalance = Math.abs(sumEnergyIn - sumEnergyOut - sumPowers);

    return {
      energyImbalance,
      isConservative: Number.isFinite(energyImbalance) && energyImbalance < CONSERVATION_THRESHOLD,
    };
  }

  /**
   * Full physical conservation check combining independent mass (kg/s),
   * momentum (N), and energy (W) balances.
   */
  public static calculateFullConservation(input: FullConservationInput): FullConservationReport {
    if (!input || typeof input !== 'object' || !input.mass || !input.momentum || !input.energy) {
      throw new Error('FULL_CONSERVATION_INPUT_INVALID');
    }

    const mass = this.calculateImbalance(
      input.mass.inflows,
      input.mass.outflows,
      input.mass.sources
    );
    const momentum = this.calculateMomentumImbalance(
      input.momentum.inMassFluxes,
      input.momentum.inVelocities,
      input.momentum.outMassFluxes,
      input.momentum.outVelocities,
      input.momentum.sourceForces
    );
    const energy = this.calculateEnergyImbalance(
      input.energy.inMassFluxes,
      input.energy.inEnthalpies,
      input.energy.outMassFluxes,
      input.energy.outEnthalpies,
      input.energy.sourcePowers
    );

    const massConservative = mass.isConservative;
    const momentumConservative = momentum.isConservative;
    const energyConservative = energy.isConservative;

    return {
      massImbalance: mass.massImbalance,
      momentumImbalance: momentum.momentumImbalance,
      energyImbalance: energy.energyImbalance,
      massConservative,
      momentumConservative,
      energyConservative,
      isConservative: massConservative && momentumConservative && energyConservative,
    };
  }
}
