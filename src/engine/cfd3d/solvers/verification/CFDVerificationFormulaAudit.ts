/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-070: CFD Verification Formula Audit
 */

import { ManufacturedSolutionEngine } from './ManufacturedSolutionEngine';
import { ConservationVerifier } from './ConservationVerifier';
import { IndependentCFDVerifier } from './IndependentCFDVerifier';

export interface CFDVerificationFormulaAuditResult {
  readonly hasNorms: boolean;
  readonly hasConservationResidual: boolean;
  readonly hasConvergenceRate: boolean;
  readonly hasGci: boolean;
  readonly hasCfl: boolean;
  readonly hasSymmetryError: boolean;
  readonly hasPeriodicityError: boolean;
  readonly auditPassed: boolean;
}

export class CFDVerificationFormulaAudit {
  public static audit(): CFDVerificationFormulaAuditResult {
    let hasNorms = false;
    let hasConservationResidual = false;
    let hasConvergenceRate = false;
    let hasGci = false;
    let hasCfl = false;
    let hasSymmetryError = false;
    let hasPeriodicityError = false;

    // 1. hasNorms — ManufacturedSolutionEngine produces exact and perturbed finite L1/L2/LMax norms
    try {
      const coords = [{ x: 0.0, y: 0.5 }, { x: 0.5, y: 0.0 }];
      const exact = ManufacturedSolutionEngine.calculateFieldErrors([0.0, 1.0], coords);
      const perturbed = ManufacturedSolutionEngine.calculateFieldErrors([0.01, 1.03], coords);
      hasNorms =
        Number.isFinite(exact.l1) &&
        Number.isFinite(exact.l2) &&
        Number.isFinite(exact.lMax) &&
        exact.l1 < 1e-12 &&
        exact.l2 < 1e-12 &&
        exact.lMax < 1e-12 &&
        Number.isFinite(perturbed.l1) &&
        Number.isFinite(perturbed.l2) &&
        Number.isFinite(perturbed.lMax) &&
        Math.abs(perturbed.l1 - 0.02) < 1e-12 &&
        Math.abs(perturbed.l2 - Math.sqrt(0.0005)) < 1e-12 &&
        Math.abs(perturbed.lMax - 0.03) < 1e-12;
    } catch {
      hasNorms = false;
    }

    // 2. hasConservationResidual — real independent mass (legacy), momentum (N), energy (W), and full conservation checks (zero alias checks)
    try {
      const massBalanced = ConservationVerifier.calculateImbalance([10, 5], [5], [10]);
      const massImbalanced = ConservationVerifier.calculateImbalance([10], [8], [0]);
      const momBalanced = ConservationVerifier.calculateMomentumImbalance([10], [80], [8], [100], [0]);
      const momImbalanced = ConservationVerifier.calculateMomentumImbalance([10], [100], [0], [0], [0]);
      const energyBalanced = ConservationVerifier.calculateEnergyImbalance([10], [240000], [8], [300000], [0]);
      const energyImbalanced = ConservationVerifier.calculateEnergyImbalance([10], [301500], [8], [300000], [0]);
      const fullBalanced = ConservationVerifier.calculateFullConservation({
        mass: { inflows: [10], outflows: [10], sources: [0] },
        momentum: { inMassFluxes: [10], inVelocities: [80], outMassFluxes: [10], outVelocities: [80], sourceForces: [0] },
        energy: { inMassFluxes: [10], inEnthalpies: [240000], outMassFluxes: [10], outEnthalpies: [240000], sourcePowers: [0] },
      });
      const fullMixed = ConservationVerifier.calculateFullConservation({
        mass: { inflows: [10], outflows: [10], sources: [0] },
        momentum: { inMassFluxes: [10], inVelocities: [100], outMassFluxes: [10], outVelocities: [80], sourceForces: [0] },
        energy: { inMassFluxes: [10], inEnthalpies: [240000], outMassFluxes: [10], outEnthalpies: [240000], sourcePowers: [0] },
      });

      hasConservationResidual =
        Number.isFinite(massBalanced.massImbalance) &&
        massBalanced.massImbalance < 1e-12 &&
        massBalanced.isConservative === true &&
        Number.isFinite(massImbalanced.massImbalance) &&
        Math.abs(massImbalanced.massImbalance - 2.0) < 1e-12 &&
        massImbalanced.isConservative === false &&
        Number.isFinite(momBalanced.momentumImbalance) &&
        momBalanced.momentumImbalance < 1e-12 &&
        momBalanced.isConservative === true &&
        Number.isFinite(momImbalanced.momentumImbalance) &&
        Math.abs(momImbalanced.momentumImbalance - 1000.0) < 1e-12 &&
        momImbalanced.isConservative === false &&
        Number.isFinite(energyBalanced.energyImbalance) &&
        energyBalanced.energyImbalance < 1e-12 &&
        energyBalanced.isConservative === true &&
        Number.isFinite(energyImbalanced.energyImbalance) &&
        Math.abs(energyImbalanced.energyImbalance - 615000.0) < 1e-12 &&
        energyImbalanced.isConservative === false &&
        fullBalanced.massConservative === true &&
        fullBalanced.momentumConservative === true &&
        fullBalanced.energyConservative === true &&
        fullBalanced.isConservative === true &&
        fullMixed.massConservative === true &&
        fullMixed.momentumConservative === false &&
        Math.abs(fullMixed.momentumImbalance - 200.0) < 1e-12 &&
        fullMixed.energyConservative === true &&
        fullMixed.isConservative === false;
    } catch {
      hasConservationResidual = false;
    }

    // 3. hasConvergenceRate — IndependentCFDVerifier.verifySpatialOrder computes order and rejects non-monotonic errors
    try {
      const good = IndependentCFDVerifier.verifySpatialOrder([0.16, 0.04, 0.01], [0.4, 0.2, 0.1], 2.0, 0.05);
      const bad = IndependentCFDVerifier.verifySpatialOrder([0.10, 0.12, 0.08], [0.4, 0.2, 0.1], 2.0, 0.1);
      hasConvergenceRate =
        good.passed === true &&
        Number.isFinite(good.observedOrder) &&
        Math.abs(good.observedOrder - 2.0) < 1e-6 &&
        bad.passed === false;
    } catch {
      hasConvergenceRate = false;
    }

    // 4. hasGci — IndependentCFDVerifier.verifyMeshIndependence (Roache GCI) passes monotonic asymptotic triplet and rejects non-monotonic
    try {
      const good = IndependentCFDVerifier.verifyMeshIndependence(1.0125, 1.05, 1.2, 2.0, 0.05);
      const bad = IndependentCFDVerifier.verifyMeshIndependence(1.05, 1.1, 1.0, 2.0, 0.05);
      hasGci =
        good.passed === true &&
        good.isAsymptotic === true &&
        Number.isFinite(good.gciFine) &&
        bad.passed === false;
    } catch {
      hasGci = false;
    }

    // 5. hasCfl — IndependentCFDVerifier.verifyTemporalOrder accepts 0 < CFL <= 1 and rejects CFL > 1
    try {
      const good = IndependentCFDVerifier.verifyTemporalOrder([0.08, 0.04, 0.02], [0.1, 0.05, 0.025], 1.0, 0.05, 0.5);
      const bad = IndependentCFDVerifier.verifyTemporalOrder([0.08, 0.04, 0.02], [0.1, 0.05, 0.025], 1.0, 0.05, 1.5);
      hasCfl =
        good.passed === true &&
        good.cflValid === true &&
        bad.passed === false &&
        bad.cflValid === false;
    } catch {
      hasCfl = false;
    }

    // 6. hasSymmetryError — IndependentCFDVerifier.verifySymmetry accepts mirror match and rejects asymmetry
    try {
      const good = IndependentCFDVerifier.verifySymmetry([1.0, 2.5, 0.5], [1.0, 2.5, 0.5], 1e-6);
      const bad = IndependentCFDVerifier.verifySymmetry([1.0, 2.5, 0.5], [1.0, 2.9, 0.5], 1e-6);
      hasSymmetryError =
        good.passed === true &&
        good.maxError === 0 &&
        bad.passed === false;
    } catch {
      hasSymmetryError = false;
    }

    // 7. hasPeriodicityError — IndependentCFDVerifier.verifyPeriodicity accepts matching boundaries/gradients and rejects mismatch
    try {
      const good = IndependentCFDVerifier.verifyPeriodicity([0.5, 1.2], [0.5, 1.2], 1e-6, [0.1, -0.2], [0.1, -0.2]);
      const bad = IndependentCFDVerifier.verifyPeriodicity([0.5, 1.2], [0.5, 99.0], 1e-6, [0.1, -0.2], [0.1, -0.2]);
      hasPeriodicityError =
        good.passed === true &&
        good.maxError === 0 &&
        good.gradientMaxError === 0 &&
        bad.passed === false;
    } catch {
      hasPeriodicityError = false;
    }

    const auditPassed =
      hasNorms &&
      hasConservationResidual &&
      hasConvergenceRate &&
      hasGci &&
      hasCfl &&
      hasSymmetryError &&
      hasPeriodicityError;

    return {
      hasNorms,
      hasConservationResidual,
      hasConvergenceRate,
      hasGci,
      hasCfl,
      hasSymmetryError,
      hasPeriodicityError,
      auditPassed,
    };
  }
}
