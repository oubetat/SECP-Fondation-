/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * TASK-022 / TASK-023: Unit, physical, & fail-closed tests for ConservationVerifier
 */

import { describe, expect, it } from 'vitest';
import { ConservationVerifier } from '../ConservationVerifier';

describe('ConservationVerifier (legacy mass-only calculateImbalance)', () => {
  it('balanced mass → isConservative true', () => {
    const r = ConservationVerifier.calculateImbalance([10], [10], [0]);
    expect(r.massImbalance).toBe(0);
    expect(r.momentumImbalance).toBe(0);
    expect(r.energyImbalance).toBe(0);
    expect(r.isConservative).toBe(true);
  });

  it('mass + sources balance → isConservative true (was false before TASK-022 fix)', () => {
    const r = ConservationVerifier.calculateImbalance([10, 5], [5], [10]);
    expect(r.massImbalance).toBe(0);
    expect(r.momentumImbalance).toBe(0);
    expect(r.energyImbalance).toBe(0);
    expect(r.isConservative).toBe(true);
  });

  it('imbalanced → isConservative false, imbalance = 2', () => {
    const r = ConservationVerifier.calculateImbalance([10], [8], [0]);
    expect(r.massImbalance).toBeCloseTo(2.0, 10);
    expect(r.momentumImbalance).toBeCloseTo(2.0, 10);
    expect(r.energyImbalance).toBeCloseTo(2.0, 10);
    expect(r.isConservative).toBe(false);
  });

  it('non-finite input (NaN / Infinity) → fail-closed', () => {
    const rNan = ConservationVerifier.calculateImbalance([NaN], [0], [0]);
    expect(rNan.isConservative).toBe(false);
    expect(rNan.massImbalance).toBe(Infinity);
    expect(rNan.momentumImbalance).toBe(Infinity);
    expect(rNan.energyImbalance).toBe(Infinity);

    const rInf = ConservationVerifier.calculateImbalance([10], [Infinity], [0]);
    expect(rInf.isConservative).toBe(false);
    expect(rInf.massImbalance).toBe(Infinity);
  });

  it('non-array input → throws CONSERVATION_INPUTS_INVALID', () => {
    expect(() => ConservationVerifier.calculateImbalance(null as unknown as number[], [], [])).toThrow(
      'CONSERVATION_INPUTS_INVALID'
    );
  });
});

describe('ConservationVerifier (TASK-023 physical momentum, energy, & full conservation)', () => {
  it('1. momentumBalanced [10], [80], [8], [100], [0] → 0 N, conservative=true', () => {
    const r = ConservationVerifier.calculateMomentumImbalance([10], [80], [8], [100], [0]);
    expect(r.momentumImbalance).toBeCloseTo(0.0, 12);
    expect(r.isConservative).toBe(true);
  });

  it('2. decisive physical momentum test: [10], [100], [0], [0], [0] → 1000 N, conservative=false', () => {
    const r = ConservationVerifier.calculateMomentumImbalance([10], [100], [0], [0], [0]);
    expect(r.momentumImbalance).toBeCloseTo(1000.0, 12);
    expect(r.isConservative).toBe(false);
  });

  it('3. momentumImbalanced [10], [100], [8], [50], [0] → 600 N, conservative=false', () => {
    const r = ConservationVerifier.calculateMomentumImbalance([10], [100], [8], [50], [0]);
    expect(r.momentumImbalance).toBeCloseTo(600.0, 12);
    expect(r.isConservative).toBe(false);
  });

  it('4. energyBalanced [10], [240000], [8], [300000], [0] → 0 W, conservative=true', () => {
    const r = ConservationVerifier.calculateEnergyImbalance([10], [240000], [8], [300000], [0]);
    expect(r.energyImbalance).toBeCloseTo(0.0, 12);
    expect(r.isConservative).toBe(true);
  });

  it('5. energyImbalanced [10], [301500], [8], [300000], [0] → 615000 W, conservative=false', () => {
    const r = ConservationVerifier.calculateEnergyImbalance([10], [301500], [8], [300000], [0]);
    expect(r.energyImbalance).toBeCloseTo(615000.0, 12);
    expect(r.isConservative).toBe(false);
  });

  it('6. full conservation: mass OK + momentum FAIL + energy OK → isConservative=false', () => {
    const r = ConservationVerifier.calculateFullConservation({
      mass: { inflows: [10], outflows: [10], sources: [0] },
      momentum: { inMassFluxes: [10], inVelocities: [100], outMassFluxes: [10], outVelocities: [80], sourceForces: [0] },
      energy: { inMassFluxes: [10], inEnthalpies: [300000], outMassFluxes: [10], outEnthalpies: [300000], sourcePowers: [0] },
    });
    expect(r.massConservative).toBe(true);
    expect(r.momentumConservative).toBe(false);
    expect(r.momentumImbalance).toBeCloseTo(200.0, 12);
    expect(r.energyConservative).toBe(true);
    expect(r.isConservative).toBe(false);
  });

  it('7. full conservation: mass FAIL + momentum OK + energy OK → isConservative=false', () => {
    const r = ConservationVerifier.calculateFullConservation({
      mass: { inflows: [10], outflows: [8], sources: [0] },
      momentum: { inMassFluxes: [10], inVelocities: [80], outMassFluxes: [8], outVelocities: [100], sourceForces: [0] },
      energy: { inMassFluxes: [10], inEnthalpies: [240000], outMassFluxes: [8], outEnthalpies: [300000], sourcePowers: [0] },
    });
    expect(r.massConservative).toBe(false);
    expect(r.massImbalance).toBeCloseTo(2.0, 12);
    expect(r.momentumConservative).toBe(true);
    expect(r.momentumImbalance).toBeCloseTo(0.0, 12);
    expect(r.energyConservative).toBe(true);
    expect(r.energyImbalance).toBeCloseTo(0.0, 12);
    expect(r.isConservative).toBe(false);
  });

  it('8. length mismatch in momentum & energy → throws', () => {
    expect(() =>
      ConservationVerifier.calculateMomentumImbalance([10, 5], [80], [8], [100], [0])
    ).toThrow('MOMENTUM_CONSERVATION_LENGTH_MISMATCH');
    expect(() =>
      ConservationVerifier.calculateEnergyImbalance([10], [240000], [8, 2], [300000], [0])
    ).toThrow('ENERGY_CONSERVATION_LENGTH_MISMATCH');
  });

  it('9. NaN / Infinity in v_in or h_in → fail-closed', () => {
    const rMom = ConservationVerifier.calculateMomentumImbalance([10], [NaN], [8], [100], [0]);
    expect(rMom.momentumImbalance).toBe(Infinity);
    expect(rMom.isConservative).toBe(false);

    const rEng = ConservationVerifier.calculateEnergyImbalance([10], [Infinity], [8], [300000], [0]);
    expect(rEng.energyImbalance).toBe(Infinity);
    expect(rEng.isConservative).toBe(false);
  });

  it('10. non-array input in momentum & energy → throws', () => {
    expect(() =>
      ConservationVerifier.calculateMomentumImbalance(null as unknown as number[], [], [], [], [])
    ).toThrow('MOMENTUM_CONSERVATION_INPUTS_INVALID');
    expect(() =>
      ConservationVerifier.calculateEnergyImbalance([], undefined as unknown as number[], [], [], [])
    ).toThrow('ENERGY_CONSERVATION_INPUTS_INVALID');
  });
});
