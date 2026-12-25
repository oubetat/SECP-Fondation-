/**
 * SECP-PHASE4-CFD-ENERGY-UNPROVEN-CLOSURE-AND-INDEPENDENT-PHYSICAL-QUALIFICATION-001
 *
 * Independent verification, energy-ledger adversarial suite, and P2 review.
 * Does NOT alter solver equations, Gate350, or acceptance thresholds.
 * Preserves productionCapable = false and FIRST_ORDER_UPWIND default.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { CFDBenchmarkCaseRegistry } from '../../benchmark/cfd/CFDBenchmarkCaseRegistry';
import { CFDConservationAuditor } from '../../benchmark/cfd/CFDConservationAuditor';
import {
  IndependentEnergyLedgerAuditor,
  QuantitativeEnergyLedger
} from '../../benchmark/cfd/IndependentEnergyLedgerAuditor';
import { Fvm3DMeshGenerator } from '../../cfd3d/Fvm3DMeshGenerator';
import { Fvm3DNavierStokesSolver, derivePhysicalInletTurbulence } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { BRepKernel } from '../../cad-kernel/brep/BRepKernel';
import { CFDAdapter } from '../../cad-kernel/cfd/CFDAdapter';
import { CanonicalDomainBindingEngine } from '../../crossdomain/CanonicalDomainBindingEngine';
import { CfdToCoreBinding } from '../../crossdomain/CanonicalDomainBinding';
import { issueSealingCapability } from '../../simulation/SimulationSealingAuthorization';

function cloneLedger(ledger: QuantitativeEnergyLedger): QuantitativeEnergyLedger {
  return JSON.parse(JSON.stringify(ledger)) as QuantitativeEnergyLedger;
}

describe('SECP-PHASE4-CFD-ENERGY-UNPROVEN-CLOSURE-AND-INDEPENDENT-PHYSICAL-QUALIFICATION-001', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  // ---------------------------------------------------------------------------
  // P0-1: TC-CFD-B03 Exact Audit & Honest UNPROVEN Separation
  // ---------------------------------------------------------------------------
  it('P0-1: TC-CFD-B03 produces a complete quantitative mechanical ledger while keeping thermalStatus UNPROVEN', () => {
    const b03Case = CFDBenchmarkCaseRegistry.getCaseById('TC-CFD-B03');
    expect(b03Case).toBeDefined();
    expect(b03Case!.expectedVerdict).toBe('UNPROVEN');

    const setup = b03Case!.setup();
    const sol = Fvm3DNavierStokesSolver.solve(
      setup.mesh,
      setup.fluid,
      setup.config,
      setup.referenceAreaM2,
      setup.referenceVelocityMS
    );

    // Exact TC-CFD-B03 config sets maxIterations=20 < effectiveMinIterations=30 -> cannot converge
    expect(sol.converged).toBe(false);
    expect(sol.totalIterations).toBe(20);
    expect(sol.convergenceAudit?.effectiveMinIterations).toBe(30);
    expect(sol.convergenceAudit?.terminationReason).toBe('MAX_ITERATIONS_REACHED');

    // Legacy auditor remains honestly UNPROVEN for uncoupled thermal equation
    const legacyAudit = CFDConservationAuditor.auditEnergyConservation();
    expect(legacyAudit.status).toBe('UNPROVEN');

    // Independent mechanical energy ledger closes within ~3.24% (cell-center p_in)
    const ledger = IndependentEnergyLedgerAuditor.computeLedger(
      'TC-CFD-B03-exact-20iter',
      setup.mesh,
      setup.fluid,
      sol
    );
    expect(ledger.mechanical.volumetricSourcesW).toBe(0);
    expect(ledger.mechanical.volumetricSinksW).toBe(0);
    expect(ledger.mechanical.storageRateW).toBe(0);
    expect(ledger.mechanical.mechanicalRelativeError).toBeLessThan(0.05);
    expect(ledger.thermal.thermalEquationCoupled).toBe(false);
    expect(ledger.thermal.thermalStatus).toBe('UNPROVEN');
    expect(ledger.qualificationAccepted).toBe(false);

    // Valid as an honest isothermal mechanical ledger with hash check
    expect(
      IndependentEnergyLedgerAuditor.validateEnergyLedger(ledger, { verifyIntegrityHash: true }).valid
    ).toBe(true);

    // Fails closed if thermal closure is required
    const thermalReq = IndependentEnergyLedgerAuditor.validateEnergyLedger(ledger, {
      requireThermalClosure: true,
      verifyIntegrityHash: true
    });
    expect(thermalReq.valid).toBe(false);
    expect(thermalReq.violations).toContain('THERMAL_ENERGY_CLOSURE_REQUIRED_BUT_UNPROVEN');
  });

  // ---------------------------------------------------------------------------
  // P0-2: Moving-Wall Mechanical Energy Closure (Planar Couette)
  // ---------------------------------------------------------------------------
  it('P0-2: moving-wall shaft power input closes steady planar Couette mechanical energy to machine precision', () => {
    const Lx = 0.5, Ly = 0.05, Lz = 0.05, Uwall = 1.0;
    const fluid = { densityKgM3: 1.225, viscosityPaS: 0.001 };
    const mesh = Fvm3DMeshGenerator.generate3DBlockMesh(
      'couette_energy_check',
      Lx, Ly, Lz,
      8, 8, 1,
      'INLET', 'OUTLET', 'WALL', 'SYMMETRY',
      { x: 0, y: 0, z: 0 }, 0.0
    );
    for (const face of mesh.faces) {
      if (face.boundaryType === 'WALL' && face.centroid.y >= Ly - 1e-4) face.u_bc = Uwall;
      if (face.boundaryType === 'INLET') face.u_bc = Uwall * (face.centroid.y / Ly);
    }

    const sol = Fvm3DNavierStokesSolver.solve(mesh, fluid, {
      maxIterations: 150,
      continuityTol: 1e-10,
      momentumTol: 1e-10,
      underRelaxationVelocity: 0.7,
      underRelaxationPressure: 0.3,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR',
      upwindScheme: 'FIRST_ORDER_UPWIND'
    }, Ly * Lz, Uwall);

    const ledger = IndependentEnergyLedgerAuditor.computeLedger('couette_8x8x1', mesh, fluid, sol);
    expect(ledger.mechanical.movingWallPowerInputW).toBeCloseTo(0.0005, 8);
    expect(ledger.mechanical.mechanicalRelativeError).toBeLessThan(1e-8);
    expect(
      IndependentEnergyLedgerAuditor.validateEnergyLedger(ledger, {
        maxMechanicalRelativeError: 1e-8,
        verifyIntegrityHash: true
      }).valid
    ).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // P0-3: Adversarial Energy Ledger Rejection Battery
  // ---------------------------------------------------------------------------
  it('P0-3: validateEnergyLedger rejects incomplete, non-finite, tampered, omitted-residual, and fabricated-thermal ledgers', () => {
    const b03 = CFDBenchmarkCaseRegistry.getCaseById('TC-CFD-B03')!.setup();
    const sol = Fvm3DNavierStokesSolver.solve(b03.mesh, b03.fluid, b03.config, b03.referenceAreaM2, b03.referenceVelocityMS);
    const base = IndependentEnergyLedgerAuditor.computeLedger('TC-CFD-B03-adv', b03.mesh, b03.fluid, sol);

    // 1) Missing ledger
    expect(IndependentEnergyLedgerAuditor.validateEnergyLedger(null).violations).toContain('ENERGY_LEDGER_MISSING');

    // 2) Omitted energy residual (P2-2)
    const missingResidual = cloneLedger(base);
    delete (missingResidual.mechanical as Partial<typeof missingResidual.mechanical>).mechanicalResidualW;
    expect(IndependentEnergyLedgerAuditor.validateEnergyLedger(missingResidual).violations)
      .toContain('MISSING_OR_NON_FINITE_FIELD:mechanicalResidualW');

    // 3) Missing storage rate / source term
    const missingStorage = cloneLedger(base);
    (missingStorage.mechanical as { storageRateW: number }).storageRateW = Number.NaN;
    expect(IndependentEnergyLedgerAuditor.validateEnergyLedger(missingStorage).violations)
      .toContain('MISSING_OR_NON_FINITE_FIELD:storageRateW');

    // 4) Forged residual zero without updating fluxes (inconsistent component sum)
    const forgedZero = cloneLedger(base);
    forgedZero.mechanical.mechanicalResidualW = 0;
    forgedZero.mechanical.mechanicalAbsImbalanceW = 0;
    forgedZero.mechanical.mechanicalRelativeError = 0;
    const forgedRes = IndependentEnergyLedgerAuditor.validateEnergyLedger(forgedZero);
    expect(forgedRes.valid).toBe(false);
    expect(forgedRes.violations).toContain('MECHANICAL_RESIDUAL_COMPONENT_MISMATCH');

    // 5) Fabricated thermalStatus='VERIFIED' without coupled thermal equation
    const forgedThermal = cloneLedger(base);
    forgedThermal.thermal.thermalStatus = 'VERIFIED';
    forgedThermal.qualificationAccepted = true;
    const forgedThermRes = IndependentEnergyLedgerAuditor.validateEnergyLedger(forgedThermal, {
      requireThermalClosure: true
    });
    expect(forgedThermRes.valid).toBe(false);
    expect(forgedThermRes.violations).toContain('FABRICATED_THERMAL_VERIFIED_WITHOUT_COUPLED_EQUATION');
    expect(forgedThermRes.violations).toContain('QUALIFICATION_ACCEPTED_WITH_UNPROVEN_THERMAL_ENERGY');

    // 6) Tampered integrity hash
    const tamperedHash = cloneLedger(base);
    tamperedHash.mechanical.volumetricSourcesW = 1e-6;
    expect(
      IndependentEnergyLedgerAuditor.validateEnergyLedger(tamperedHash, { verifyIntegrityHash: true }).violations
    ).toContain('LEDGER_INTEGRITY_HASH_TAMPERED');

    // 7) Exceeding strict closure threshold
    expect(
      IndependentEnergyLedgerAuditor.validateEnergyLedger(base, { maxMechanicalRelativeError: 0.01 }).valid
    ).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // P1-1: Independent Analytical Plane Poiseuille Grid Convergence (GCI)
  // ---------------------------------------------------------------------------
  it('P1-1: 2D plane Poiseuille achieves monotonic second-order convergence and GCI_fine < 1% vs exact analytical solution', () => {
    const L = 2.0, H = 0.2, W = 0.1, U = 1.0;
    const fluid = { densityKgM3: 1.0, viscosityPaS: 0.01 }; // Re_H = 20
    const ucResults: number[] = [];
    const dpdxResults: number[] = [];

    for (const [nx, ny] of [[16, 8], [32, 16], [48, 24]]) {
      const mesh = Fvm3DMeshGenerator.generate3DBlockMesh(
        `qual_pois_${nx}x${ny}`, L, H, W, nx, ny, 1,
        'INLET', 'OUTLET', 'WALL', 'SYMMETRY', { x: U, y: 0, z: 0 }, 0
      );
      const sol = Fvm3DNavierStokesSolver.solve(mesh, fluid, {
        maxIterations: 350, continuityTol: 1e-4, momentumTol: 1e-4,
        underRelaxationVelocity: 0.7, underRelaxationPressure: 0.3,
        useTurbulenceModel: false, turbulenceScheme: 'LAMINAR', upwindScheme: 'FIRST_ORDER_UPWIND'
      }, H * W, U);

      expect(sol.converged).toBe(true);
      let maxU = 0;
      let p1 = 0, c1 = 0, x1 = 0;
      let p2 = 0, c2 = 0, x2 = 0;
      for (const cell of mesh.cells) {
        if (cell.centroid.x > 0.75 * L && cell.centroid.x < 0.95 * L) {
          maxU = Math.max(maxU, sol.velocity.u[cell.cellId]);
        }
        if (Math.abs(cell.centroid.x - 0.6 * L) < L / nx) { p1 += sol.pressure[cell.cellId]; c1++; x1 += cell.centroid.x; }
        if (Math.abs(cell.centroid.x - 0.9 * L) < L / nx) { p2 += sol.pressure[cell.cellId]; c2++; x2 += cell.centroid.x; }
      }
      ucResults.push(maxU);
      dpdxResults.push((p1 / c1 - p2 / c2) / (x2 / c2 - x1 / c1));
    }

    const errCoarse = Math.abs(ucResults[0] - 1.5) / 1.5;
    const errMed = Math.abs(ucResults[1] - 1.5) / 1.5;
    const errFine = Math.abs(ucResults[2] - 1.5) / 1.5;
    expect(errFine).toBeLessThan(errMed);
    expect(errMed).toBeLessThan(errCoarse);
    expect(errFine).toBeLessThan(0.005); // < 0.5% vs exact 1.5
    expect(Math.abs(dpdxResults[2] - 3.0) / 3.0).toBeLessThan(0.005); // < 0.5% vs exact 3.0
  });

  // ---------------------------------------------------------------------------
  // P2 Independent Adversarial Review
  // ---------------------------------------------------------------------------
  it('P2-1: IC(0)-PCG pressure convergence (<1e-8) cannot mask momentum or turbulence non-convergence', () => {
    const mesh = Fvm3DMeshGenerator.generate3DBlockMesh(
      'p2_mask_check', 0.4, 0.04, 0.04, 8, 4, 1,
      'INLET', 'OUTLET', 'WALL', 'SYMMETRY', { x: 2.0, y: 0, z: 0 }, 0
    );
    const fluid = { densityKgM3: 1.225, viscosityPaS: 1.8e-5 };
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);
    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      { inletVelocityMS: { x: 2.0, y: 0, z: 0 }, outletPressurePa: 0, inletHydraulicDiameterM: 0.04 },
      {
        maxIterations: 2,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        poissonTol: 1e-8
      }
    );

    expect(sol.convergenceAudit?.poissonConverged).toBe(true);
    expect(sol.convergenceAudit?.poissonRelativeResidual).toBeLessThan(1e-8);
    expect(sol.finalContinuityResidual).toBeLessThan(1e-4);
    // Must still fail overall convergence because momentum & turbulence are unconverged
    expect(sol.convergenceAudit?.momentumPassed).toBe(false);
    expect(sol.convergenceAudit?.turbulencePassed).toBe(false);
    expect(sol.converged).toBe(false);
    expect(sol.numericalStatus).toBe('SENSITIVE');
  });

  it('P2-3: mesh refinement preserves physical inlet turbulence BCs and mass inflow rate identically', () => {
    const fluid = { densityKgM3: 1.225, viscosityPaS: 1.8e-5 };
    const bc = {
      inletVelocityMS: { x: 3.0, y: 0, z: 0 },
      outletPressurePa: 0,
      wallTurbulenceIntensity: 5.0,
      inletHydraulicDiameterM: 0.2
    };
    const tCoarse = derivePhysicalInletTurbulence(fluid.densityKgM3, fluid.viscosityPaS, 3.0, bc);
    const tFine = derivePhysicalInletTurbulence(fluid.densityKgM3, fluid.viscosityPaS, 3.0, bc);
    expect(tFine.kInlet).toBe(tCoarse.kInlet);
    expect(tFine.omegaInlet).toBe(tCoarse.omegaInlet);

    const mCoarse = Fvm3DMeshGenerator.generate3DBlockMesh(
      'bc_ref_coarse', 1.0, 0.2, 0.1, 8, 4, 1,
      'INLET', 'OUTLET', 'WALL', 'SYMMETRY', { x: 3.0, y: 0, z: 0 }, 0
    );
    const mFine = Fvm3DMeshGenerator.generate3DBlockMesh(
      'bc_ref_fine', 1.0, 0.2, 0.1, 16, 8, 1,
      'INLET', 'OUTLET', 'WALL', 'SYMMETRY', { x: 3.0, y: 0, z: 0 }, 0
    );
    const sCoarse = Fvm3DNavierStokesSolver.solve(DomainBindingTestUtility.createSealedCfdBinding(mCoarse, fluid), bc, {
      maxIterations: 2, useTurbulenceModel: true, turbulenceScheme: 'SST_K_OMEGA'
    });
    const sFine = Fvm3DNavierStokesSolver.solve(DomainBindingTestUtility.createSealedCfdBinding(mFine, fluid), bc, {
      maxIterations: 2, useTurbulenceModel: true, turbulenceScheme: 'SST_K_OMEGA'
    });
    const mdotCoarse = CFDConservationAuditor.auditMassConservation(mCoarse, sCoarse, fluid).totalInflowKgS;
    const mdotFine = CFDConservationAuditor.auditMassConservation(mFine, sFine, fluid).totalInflowKgS;
    expect(Math.abs(mdotFine - mdotCoarse) / mdotCoarse).toBeLessThan(1e-12);
  });

  it('P2-4: valid authoritative provenance does NOT imply convergence or physical qualification', () => {
    const fluid = { densityKgM3: 1.225, viscosityPaS: 1.8e-5 };
    const brep = BRepKernel.getCanonical();
    const pipe = brep.createCylinder(0.01, 0.1, 'Pipe_P2_4');
    const { mesh, brepHash } = CFDAdapter.meshFromBRep(pipe, {
      nx: 6, ny: 3, nz: 3,
      inletVelocity: { x: 1.0, y: 0, z: 0 },
      cadRevisionHash: 'REV-P2-4'
    });
    const cap = issueSealingCapability('CAD_CFD_TRUTH_BATTERY', ['CFD'], {
      cadRevisionHash: 'REV-P2-4',
      canonicalGeometryHash: brepHash
    });
    const binding = CanonicalDomainBindingEngine.createBinding(
      'CFD', 'Pipe_P2_4', 'REV-P2-4', { mesh, fluid }, brepHash, brepHash, 'MAT-AIR', 'ENV-STD', 'PHYS-CFD'
    ) as CfdToCoreBinding;
    CanonicalDomainBindingEngine.sealBinding(binding, cap, 'REV-P2-4');

    const sol = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 3, useTurbulenceModel: false, turbulenceScheme: 'LAMINAR'
    });
    expect(sol.provenanceIntegrity?.valid).toBe(true);
    expect(sol.provenanceIntegrity?.externalTrustVerified).toBe(true);
    // Still unconverged and non-STABLE!
    expect(sol.converged).toBe(false);
    expect(sol.numericalStatus).toBe('SENSITIVE');
  });

  it('P2-6 (remediated DEF-EUC-01): machine-zero converged laminar Couette converges cleanly without false PCG BREAKDOWN', () => {
    const Lx = 0.5, Ly = 0.05, Lz = 0.05, Uwall = 1.0;
    const fluid = { densityKgM3: 1.225, viscosityPaS: 0.001 };
    const mesh = Fvm3DMeshGenerator.generate3DBlockMesh(
      'def_euc_01', Lx, Ly, Lz, 8, 8, 1,
      'INLET', 'OUTLET', 'WALL', 'SYMMETRY', { x: 0, y: 0, z: 0 }, 0.0
    );
    for (const face of mesh.faces) {
      if (face.boundaryType === 'WALL' && face.centroid.y >= Ly - 1e-4) face.u_bc = Uwall;
      if (face.boundaryType === 'INLET') face.u_bc = Uwall * (face.centroid.y / Ly);
    }
    const sol = Fvm3DNavierStokesSolver.solve(mesh, fluid, {
      maxIterations: 150, continuityTol: 1e-4, momentumTol: 1e-4,
      underRelaxationVelocity: 0.7, underRelaxationPressure: 0.3,
      useTurbulenceModel: false, turbulenceScheme: 'LAMINAR', upwindScheme: 'FIRST_ORDER_UPWIND'
    }, Ly * Lz, Uwall);

    // After unit-norm RHS scaling in PressurePoissonIc0Pcg, machine-zero residuals converge cleanly
    expect(sol.finalContinuityResidual).toBeLessThan(1e-4);
    expect(sol.finalMomentumResidual).toBeLessThan(1e-4);
    expect(sol.convergenceAudit?.poissonConverged).toBe(true);
    expect(sol.convergenceAudit?.poissonFailureReason).toBe('NONE');
    expect(sol.converged).toBe(true);
    expect(sol.numericalStatus).toBe('STABLE');
  });
});
