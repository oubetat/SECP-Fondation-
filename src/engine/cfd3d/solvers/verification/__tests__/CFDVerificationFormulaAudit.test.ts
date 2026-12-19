/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * TASK-022: Unit & negative behavioral tests for CFDVerificationFormulaAudit
 */

import { describe, expect, it } from 'vitest';
import { CFDVerificationFormulaAudit } from '../CFDVerificationFormulaAudit';
import { ConservationVerifier } from '../ConservationVerifier';
import { IndependentCFDVerifier } from '../IndependentCFDVerifier';

describe('CFDVerificationFormulaAudit', () => {
  it('audit() passes with healthy engines', () => {
    const r = CFDVerificationFormulaAudit.audit();
    expect(r.auditPassed).toBe(true);
    expect(r.hasNorms).toBe(true);
    expect(r.hasConservationResidual).toBe(true);
    expect(r.hasConvergenceRate).toBe(true);
    expect(r.hasGci).toBe(true);
    expect(r.hasCfl).toBe(true);
    expect(r.hasSymmetryError).toBe(true);
    expect(r.hasPeriodicityError).toBe(true);
  });

  it('audit() detects broken verifySpatialOrder (negative case)', () => {
    const original = IndependentCFDVerifier.verifySpatialOrder;
    IndependentCFDVerifier.verifySpatialOrder = (() => ({
      passed: false,
      observedOrder: NaN,
      expectedOrder: 2,
      orderError: NaN,
      isMonotonic: false,
      diagnostics: ['stubbed failure'],
    })) as typeof IndependentCFDVerifier.verifySpatialOrder;
    try {
      const r = CFDVerificationFormulaAudit.audit();
      expect(r.hasConvergenceRate).toBe(false);
      expect(r.auditPassed).toBe(false);
    } finally {
      IndependentCFDVerifier.verifySpatialOrder = original;
    }
  });

  it('audit() detects broken ConservationVerifier (negative case)', () => {
    const original = ConservationVerifier.calculateImbalance;
    ConservationVerifier.calculateImbalance = (() => ({
      massImbalance: 0,
      momentumImbalance: 2.1,
      energyImbalance: 2.2,
      isConservative: false,
    })) as typeof ConservationVerifier.calculateImbalance;
    try {
      const r = CFDVerificationFormulaAudit.audit();
      expect(r.hasConservationResidual).toBe(false);
      expect(r.auditPassed).toBe(false);
    } finally {
      ConservationVerifier.calculateImbalance = original;
    }
  });

  it('audit() detects broken calculateMomentumImbalance (negative case)', () => {
    const original = ConservationVerifier.calculateMomentumImbalance;
    ConservationVerifier.calculateMomentumImbalance = (() => ({
      momentumImbalance: 999,
      isConservative: false,
    })) as typeof ConservationVerifier.calculateMomentumImbalance;
    try {
      const r = CFDVerificationFormulaAudit.audit();
      expect(r.hasConservationResidual).toBe(false);
      expect(r.auditPassed).toBe(false);
    } finally {
      ConservationVerifier.calculateMomentumImbalance = original;
    }
  });

  it('audit() detects broken calculateEnergyImbalance (negative case)', () => {
    const original = ConservationVerifier.calculateEnergyImbalance;
    ConservationVerifier.calculateEnergyImbalance = (() => ({
      energyImbalance: 999,
      isConservative: false,
    })) as typeof ConservationVerifier.calculateEnergyImbalance;
    try {
      const r = CFDVerificationFormulaAudit.audit();
      expect(r.hasConservationResidual).toBe(false);
      expect(r.auditPassed).toBe(false);
    } finally {
      ConservationVerifier.calculateEnergyImbalance = original;
    }
  });

  it('audit() detects broken calculateFullConservation (negative case)', () => {
    const original = ConservationVerifier.calculateFullConservation;
    ConservationVerifier.calculateFullConservation = (() => ({
      massImbalance: 0,
      momentumImbalance: 0,
      energyImbalance: 0,
      massConservative: true,
      momentumConservative: true,
      energyConservative: true,
      isConservative: false,
    })) as typeof ConservationVerifier.calculateFullConservation;
    try {
      const r = CFDVerificationFormulaAudit.audit();
      expect(r.hasConservationResidual).toBe(false);
      expect(r.auditPassed).toBe(false);
    } finally {
      ConservationVerifier.calculateFullConservation = original;
    }
  });
});
