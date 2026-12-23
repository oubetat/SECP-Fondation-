/**
 * SECP-PHASE4-TURBULENCE-PHYSICS-COMPLETENESS-AND-INDEPENDENT-VALIDATION-001
 * Independent mathematical, dimensional, realizability, adversarial, replay,
 * and incomplete-capability verification suite for GenericTurbulenceModel (#97)
 * and the RANS turbulence framework (HardAcceptanceGate063).
 *
 * Notice: Every analytical expectation is derived independently in SI units
 * (no internal solver helpers reused). This suite verifies framework integrity
 * and honest UNPROVEN / INCOMPLETE reporting — it does NOT certify production CFD.
 */

import { describe, it, expect } from 'vitest';
import { GenericTurbulenceModel } from '../../cfd3d/solvers/rans/GenericTurbulenceModel';
import { RealizabilityChecker } from '../../cfd3d/solvers/rans/RealizabilityChecker';
import { ModelBoundChecker } from '../../cfd3d/solvers/rans/ModelBoundChecker';
import { TurbulenceModelRegistry } from '../../cfd3d/solvers/rans/TurbulenceModelRegistry';
import { TurbulenceModelReplay } from '../../cfd3d/solvers/rans/TurbulenceModelReplay';
import { TurbulenceModelComparison } from '../../cfd3d/solvers/rans/TurbulenceModelComparison';
import { TurbulenceModelSelector } from '../../cfd3d/solvers/rans/TurbulenceModelSelector';
import { IndependentTurbulenceModelVerifier } from '../../cfd3d/solvers/rans/IndependentTurbulenceModelVerifier';
import { HardAcceptanceGate063 } from '../../cfd3d/solvers/rans/HardAcceptanceGate063';
import { TurbulenceModelFailureCode } from '../../cfd3d/solvers/rans/TurbulenceModelFailure';
import { TurbulenceModelStatus } from '../../cfd3d/solvers/rans/TurbulenceModelContract';
import { CFDMesh3D } from '../../cfd3d/mesh/CFDMeshTypes';
import { RansFieldState } from '../../cfd3d/solvers/rans/RansSolverTypes';
import { MaterialProperties } from '../../cfd3d/solvers/laminar/LaminarSolverTypes';

const SHA256_HEX = /^[a-f0-9]{64}$/i;

function makeSingleCellMesh(meshId = 'indep-cell-1'): CFDMesh3D {
  return {
    meshId,
    cells: [{ id: 0, volume: 1.0, center: [0.5, 0.5, 0.5] }],
    faces: []
  };
}

function makeMeanFlow(cellCount = 1): RansFieldState {
  return {
    stateId: 'indep-mean-flow',
    meanVelocity: Array.from({ length: cellCount }, () => [1.0, 0.0, 0.0] as [number, number, number]),
    meanPressure: new Array<number>(cellCount).fill(101325),
    turbulenceVariables: {},
    turbulentViscosity: new Array<number>(cellCount).fill(0),
    hash: 'indep-mean-hash',
    timestamp: '2026-12-23T00:00:00.000Z'
  };
}

describe('SECP Phase 4 — Turbulence Physics Completeness & Independent Validation (001)', () => {
  describe('1. Independent SI Dimensional & Analytical Oracles', () => {
    it('scales dynamic mu_t [Pa*s], tau^R_ij [Pa], P_k [W/m^3], and D_k [W/m^3] linearly with density while keeping nu_t [m^2/s] invariant', () => {
      const model = new GenericTurbulenceModel();
      const k = 3.0; // m^2/s^2
      const omega = 1.5; // 1/s
      const dUdy = 4.0; // 1/s
      const densities = [0.5, 1.0, 1.225, 998.2]; // kg/m^3 (rarefied gas, unit ref, air, water)

      for (const rho of densities) {
        const mat: MaterialProperties = { density: rho, viscosity: 1.8e-5, isConstant: true };
        const init = model.initialize(makeSingleCellMesh(), makeMeanFlow(), mat, { initialK: k, initialOmega: omega });
        const stateWithGrad = {
          ...init,
          gradients: {
            grad_U: [[
              [0, dUdy, 0] as const,
              [0, 0, 0] as const,
              [0, 0, 0] as const
            ]]
          }
        };
        const evState = model.evaluate(stateWithGrad, makeMeanFlow(), mat);

        // Hand-derived independent formulas in SI units
        const expectedNuT = k / omega; // 2.0 m^2/s
        const expectedMuT = rho * expectedNuT; // Pa*s
        const expectedIso = (2 / 3) * rho * k; // Pa
        const expectedTauXY = -expectedMuT * dUdy; // Pa
        const expectedPk = expectedMuT * dUdy * dUdy; // For pure simple shear, 2*S_ij*S_ij = (dU/dy)^2
        const expectedDk = 0.09 * rho * k * omega; // W/m^3

        expect(evState.validity).toBe(true);
        expect(evState.turbulentViscosity[0]).toBeCloseTo(expectedMuT, 10);
        expect(evState.diagnostics.kinematicTurbulentViscosityMax as number).toBeCloseTo(expectedNuT, 10);
        expect(evState.reynoldsStress!.Rxx[0]).toBeCloseTo(expectedIso, 10);
        expect(evState.reynoldsStress!.Ryy[0]).toBeCloseTo(expectedIso, 10);
        expect(evState.reynoldsStress!.Rzz[0]).toBeCloseTo(expectedIso, 10);
        expect(evState.reynoldsStress!.Rxy[0]).toBeCloseTo(expectedTauXY, 10);
        expect(evState.reynoldsStress!.Rxz[0]).toBeCloseTo(0, 10);
        expect(evState.reynoldsStress!.Ryz[0]).toBeCloseTo(0, 10);
        // Trace(tau^R) = 2 * rho * k (incompressible zero-divergence check)
        const trace = evState.reynoldsStress!.Rxx[0] + evState.reynoldsStress!.Ryy[0] + evState.reynoldsStress!.Rzz[0];
        expect(trace).toBeCloseTo(2 * rho * k, 10);
        expect(evState.production[0]).toBeCloseTo(expectedPk, 10);
        expect(evState.dissipation[0]).toBeCloseTo(expectedDk, 10);
      }
    });

    it('produces zero shear stress and zero TKE production under solid-body rotation (S_ij = 0, Omega_ij != 0)', () => {
      const model = new GenericTurbulenceModel();
      const mat: MaterialProperties = { density: 1.225, viscosity: 1.8e-5, isConstant: true };
      const init = model.initialize(makeSingleCellMesh(), makeMeanFlow(), mat, { initialK: 2.4, initialOmega: 6.0 });
      // Rigid-body rotation: dU/dy = +5, dV/dx = -5 -> S_12 = 0.5*(5 - 5) = 0
      const rotState = {
        ...init,
        gradients: {
          grad_U: [[
            [0, 5, 0] as const,
            [-5, 0, 0] as const,
            [0, 0, 0] as const
          ]]
        }
      };
      const out = model.evaluate(rotState, makeMeanFlow(), mat);
      expect(out.validity).toBe(true);
      expect(out.production[0]).toBeCloseTo(0, 12);
      expect(out.reynoldsStress!.Rxy[0]).toBeCloseTo(0, 12);
      expect(out.reynoldsStress!.Rxx[0]).toBeCloseTo((2 / 3) * 1.225 * 2.4, 12);
      expect(RealizabilityChecker.check(out).realizable).toBe(true);
    });

    it('matches exact incompressible extensional flow (dU/dx = +0.1, dV/dy = -0.1, dW/dz = 0) with realizable stress', () => {
      const model = new GenericTurbulenceModel();
      const rho = 1.225;
      const k = 3.0;
      const omega = 1.5;
      const muT = rho * (k / omega); // 2.45 Pa*s
      const a = 0.1; // 1/s
      const mat: MaterialProperties = { density: rho, viscosity: 1.8e-5, isConstant: true };
      const init = model.initialize(makeSingleCellMesh(), makeMeanFlow(), mat, { initialK: k, initialOmega: omega });
      const extState = {
        ...init,
        gradients: {
          grad_U: [[
            [a, 0, 0] as const,
            [0, -a, 0] as const,
            [0, 0, 0] as const
          ]]
        }
      };
      const out = model.evaluate(extState, makeMeanFlow(), mat);
      const iso = (2 / 3) * rho * k; // 2.45 Pa
      expect(out.reynoldsStress!.Rxx[0]).toBeCloseTo(iso - 2 * muT * a, 10); // 1.96 Pa
      expect(out.reynoldsStress!.Ryy[0]).toBeCloseTo(iso + 2 * muT * a, 10); // 2.94 Pa
      expect(out.reynoldsStress!.Rzz[0]).toBeCloseTo(iso, 10); // 2.45 Pa
      // P_k = 2 * mu_t * (a^2 + (-a)^2) = 4 * mu_t * a^2
      expect(out.production[0]).toBeCloseTo(4 * muT * a * a, 10);
      // Incompressible trace conservation
      const trace = out.reynoldsStress!.Rxx[0] + out.reynoldsStress!.Ryy[0] + out.reynoldsStress!.Rzz[0];
      expect(trace).toBeCloseTo(2 * rho * k, 10);
      expect(RealizabilityChecker.check(out).realizable).toBe(true);
    });
  });

  describe('2. Adversarial Bounds, Realizability & Linear Boussinesq Failure Mode', () => {
    it('fails closed on missing, zero, negative, NaN, or Infinite density across initialize, evaluate, and computeReynoldsStress', () => {
      const model = new GenericTurbulenceModel();
      const mesh = makeSingleCellMesh();
      const flow = makeMeanFlow();

      for (const badRho of [0, -1.2, NaN, Infinity, -Infinity]) {
        expect(() => model.initialize(mesh, flow, { density: badRho, viscosity: 1e-5, isConstant: true }, {})).toThrow(
          /TURBULENCE_INVALID_MATERIAL/
        );
      }

      const valid = model.initialize(mesh, flow, { density: 1.225, viscosity: 1.8e-5, isConstant: true }, { initialK: 1, initialOmega: 1 });
      for (const badRho of [0, -1, NaN, Infinity]) {
        expect(model.evaluate(valid, flow, { density: badRho, viscosity: 1.8e-5, isConstant: true }).validity).toBe(false);
        expect(() => model.computeReynoldsStress({ ...valid, diagnostics: { ...valid.diagnostics, density: badRho } })).toThrow(
          /TURBULENCE_INVALID_DENSITY/
        );
      }
      expect(() => model.computeReynoldsStress({ ...valid, diagnostics: {} })).toThrow(/TURBULENCE_INVALID_DENSITY/);
    });

    it('detects NaN, Infinity, length mismatches, and 3x3 negative determinant in RealizabilityChecker', () => {
      const model = new GenericTurbulenceModel();
      const id = model.getIdentity();

      const makeStressState = (rs: {
        Rxx: number[]; Ryy: number[]; Rzz: number[]; Rxy: number[]; Rxz: number[]; Ryz: number[];
      }) => ({
        modelIdentity: id,
        fields: {},
        gradients: {},
        turbulentViscosity: [1],
        production: [0],
        dissipation: [0],
        reynoldsStress: rs,
        diagnostics: {},
        validity: true,
        stateHash: 'probe'
      });

      // NaN bypass regression (previously NaN < 0 && NaN > x evaluated false and returned realizable: true!)
      const nanCheck = RealizabilityChecker.check(
        makeStressState({ Rxx: [NaN], Ryy: [1], Rzz: [1], Rxy: [0], Rxz: [0], Ryz: [0] })
      );
      expect(nanCheck.realizable).toBe(false);
      expect(nanCheck.error).toBe(TurbulenceModelFailureCode.NON_REALIZABLE_STRESS);

      // Infinity check
      const infCheck = RealizabilityChecker.check(
        makeStressState({ Rxx: [Infinity], Ryy: [1], Rzz: [1], Rxy: [0], Rxz: [0], Ryz: [0] })
      );
      expect(infCheck.realizable).toBe(false);

      // Length mismatch check
      const lenCheck = RealizabilityChecker.check(
        makeStressState({ Rxx: [1, 1], Ryy: [1], Rzz: [1], Rxy: [0], Rxz: [0], Ryz: [0] })
      );
      expect(lenCheck.realizable).toBe(false);

      // Indefinite 3x3 symmetric tensor passing ALL 3 pairwise Schwarz inequalities (0.64 <= 1.0)
      // yet failing Sylvester PSD: det(R) = 1 - 3*(0.64) + 2*(0.8*0.8*-0.8) = -1.944 < 0
      const detCheck = RealizabilityChecker.check(
        makeStressState({ Rxx: [1], Ryy: [1], Rzz: [1], Rxy: [0.8], Rxz: [-0.8], Ryz: [0.8] })
      );
      expect(detCheck.realizable).toBe(false);
      expect(detCheck.detail).toContain('det(R)');
    });

    it('surfaces non-realizable stress produced by unclipped linear Boussinesq closure under extreme shear/extension', () => {
      const model = new GenericTurbulenceModel();
      const mat: MaterialProperties = { density: 1.225, viscosity: 1.8e-5, isConstant: true };
      const init = model.initialize(makeSingleCellMesh(), makeMeanFlow(), mat, { initialK: 3.0, initialOmega: 1.5 });
      // Extreme extension: dU/dx = 10 -> tau_xx = 2/3*rho*k - 2*mu_t*10 = 2.45 - 49.0 = -46.55 Pa < 0!
      const extreme = model.evaluate({
        ...init,
        gradients: {
          grad_U: [[
            [10, 0, 0] as const,
            [0, -10, 0] as const,
            [0, 0, 0] as const
          ]]
        }
      }, makeMeanFlow(), mat);

      expect(extreme.reynoldsStress!.Rxx[0]).toBeLessThan(0);
      expect(extreme.diagnostics.reynoldsStressRealizable).toBe(0);
      expect(RealizabilityChecker.check(extreme).realizable).toBe(false);
      expect(IndependentTurbulenceModelVerifier.verify(model, extreme).realizabilityPassed).toBe(false);
      expect(IndependentTurbulenceModelVerifier.verify(model, extreme).isValid).toBe(false);
      expect(model.evidence(extreme).failureCodes).toContain('NON_REALIZABLE_STRESS');
    });

    it('rejects negative k, zero/negative omega, NaN gradients, and malformed grad_U shapes', () => {
      const model = new GenericTurbulenceModel();
      const init = model.initialize(makeSingleCellMesh(), makeMeanFlow(), { density: 1.2, viscosity: 1.8e-5, isConstant: true }, {});

      expect(model.validate({ ...init, fields: { k: [-1e-6], omega: [1] } }).valid).toBe(false);
      expect(model.validate({ ...init, fields: { k: [1e-5], omega: [0] } }).valid).toBe(false);
      expect(model.validate({ ...init, fields: { k: [1e-5], omega: [-1] } }).valid).toBe(false);
      expect(model.validate({ ...init, fields: { k: [NaN], omega: [1] } }).valid).toBe(false);
      expect(model.validate({ ...init, gradients: { grad_U: [[[1, 0, 0], [0, 1, 0]]] as any } }).valid).toBe(false);
      expect(model.validate({ ...init, gradients: { grad_U: [[[Infinity, 0, 0], [0, 0, 0], [0, 0, 0]]] as any } }).valid).toBe(false);
      expect(ModelBoundChecker.check({ ...init, fields: { k: [NaN], omega: [1] } }).valid).toBe(false);

      // Overflow during evaluate() fails closed rather than emitting Infinity
      const overflowState = { ...init, fields: { k: [1e308], omega: [1e-308] } };
      const overflowOut = model.evaluate(overflowState);
      expect(overflowOut.validity).toBe(false);
    });
  });

  describe('3. Honest Incomplete-Capability Propagation & Replay / Gate063 Integrity', () => {
    it('marks GenericTurbulenceModel as NOT production-capable across equations, evidence, comparison, selector, and independent verifier', () => {
      const model = new GenericTurbulenceModel();
      const registry = TurbulenceModelRegistry.getInstance();
      registry.clear();
      registry.register(model);

      expect(model.status).toBe(TurbulenceModelStatus.UNPROVEN);
      expect(model.isProductionCapable()).toBe(false);
      expect(() => model.assertProductionCapable()).toThrow(/UNSUPPORTED_PRODUCTION_EXECUTION/);

      const init = model.initialize(makeSingleCellMesh(), makeMeanFlow(), { density: 1.2, viscosity: 1.8e-5, isConstant: true }, {});
      const evaluated = model.evaluate(init);

      const eqs = model.assembleTransportEquations(makeSingleCellMesh(), evaluated);
      expect(eqs.length).toBe(2);
      for (const eq of eqs) {
        const p = eq as any;
        expect(p.status).toBe('INCOMPLETE_NO_PDE_DISCRETIZATION');
        expect(p.discretizationStatus).toBe('INCOMPLETE_NO_PDE_DISCRETIZATION');
        expect(p.productionCapable).toBe(false);
        expect(Array.isArray(p.missingComponents)).toBe(true);
        expect(p.missingComponents.length).toBeGreaterThan(0);
      }

      const ev = model.evidence(evaluated);
      expect(ev.verdict).toBe('UNPROVEN');
      expect(ev.capabilityStatus).toBe('UNPROVEN');
      expect(ev.failureCodes).toContain('PDE_DISCRETIZATION_INCOMPLETE');
      expect(ev.failureCodes).toContain('UNSUPPORTED_PRODUCTION_EXECUTION');
      expect(ev.turbulenceStateHash).toMatch(SHA256_HEX);
      expect(ev.verificationHash).toMatch(SHA256_HEX);
      expect(ev.replayHash).toMatch(SHA256_HEX);

      const cmp = TurbulenceModelComparison.compare([model])[0];
      expect(cmp.productionCapable).toBe(false);
      expect(cmp.pdeDiscretizationStatus).toBe('INCOMPLETE_NO_PDE_DISCRETIZATION');

      expect(TurbulenceModelSelector.filterProductionCapable().map(m => m.modelId)).not.toContain(model.modelId);
      const incompat = TurbulenceModelSelector.reportIncompatible(model, ['compressible']);
      expect(incompat.some(m => m.includes('UNPROVEN'))).toBe(true);
      expect(incompat.some(m => m.includes('incomplete PDE'))).toBe(true);

      const iv = IndependentTurbulenceModelVerifier.verify(model, evaluated);
      expect(iv.productionCapable).toBe(false);
      expect(iv.pdeDiscretizationComplete).toBe(false);
      expect(iv.modelStatus).toBe('UNPROVEN');
    });

    it('enforces deterministic replay equality, config tamper sensitivity, and spoofed identity rejection', () => {
      const model = new GenericTurbulenceModel();
      const registry = TurbulenceModelRegistry.getInstance();
      registry.clear();
      registry.register(model);

      const mesh = makeSingleCellMesh();
      const flow = makeMeanFlow();
      const mat: MaterialProperties = { density: 1.225, viscosity: 1.8e-5, isConstant: true };
      const id = model.getIdentity();

      const init = model.initialize(mesh, flow, mat, { initialK: 0.5, initialOmega: 2.0 });
      const evalRef = model.evaluate(init, flow, mat);
      const replay = TurbulenceModelReplay.replayTurbulenceModel(id, { initialK: 0.5, initialOmega: 2.0 }, mesh, flow, init, mat);

      expect(replay.stateHash).toBe(evalRef.stateHash);
      expect(replay.validity).toBe(true);

      // Config perturbation changes hash
      const perturbed = TurbulenceModelReplay.replayTurbulenceModel(id, { initialK: 0.6, initialOmega: 2.0 }, mesh, flow, init, mat);
      expect(perturbed.stateHash).not.toBe(evalRef.stateHash);

      // Spoofed identity rejected fail-closed
      const spoofedId = { ...id, implementationHash: 'f'.repeat(64) };
      expect(() =>
        TurbulenceModelReplay.replayTurbulenceModel(spoofedId, { initialK: 0.5, initialOmega: 2.0 }, mesh, flow, init, mat)
      ).toThrow(/TURBULENCE_REPLAY_IDENTITY_MISMATCH/);
    });

    it('HardAcceptanceGate063 passes contract + replay checks while honestly declaring productionCapable=false', async () => {
      const registry = TurbulenceModelRegistry.getInstance();
      registry.clear();
      const gate = await HardAcceptanceGate063.evaluate();

      expect(gate.passed).toBe(true);
      expect(gate.criteria.replayFunctional).toBe(true);
      expect(gate.criteria.evidenceIntegrityValid).toBe(true);
      expect(gate.criteria.independentVerificationFunctional).toBe(true);
      expect(gate.modelStatus).toBe('UNPROVEN');
      expect(gate.productionCapable).toBe(false);
      expect(gate.pdeDiscretizationComplete).toBe(false);
    });
  });
});
