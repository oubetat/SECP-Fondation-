/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-063: Hard Acceptance Gate 063
 */

import { TurbulenceModelRegistry } from './TurbulenceModelRegistry';
import { GenericTurbulenceModel } from './GenericTurbulenceModel';
import { ModelBoundChecker } from './ModelBoundChecker';
import { RealizabilityChecker } from './RealizabilityChecker';
import { IndependentTurbulenceModelVerifier } from './IndependentTurbulenceModelVerifier';
import { TurbulenceModelReplay } from './TurbulenceModelReplay';
import { CFDMesh3D } from '../../mesh/CFDMeshTypes';
import { RansFieldState } from './RansSolverTypes';
import { MaterialProperties } from '../laminar/LaminarSolverTypes';

export interface Gate063Evaluation {
  readonly gateId: string;
  readonly patch: string;
  readonly passed: boolean;
  readonly modelStatus: string;
  readonly productionCapable: boolean;
  readonly pdeDiscretizationComplete: boolean;
  readonly criteria: {
    readonly genericModelContractPresent: boolean;
    readonly modelIdentityValid: boolean;
    readonly modelRegistryFunctional: boolean;
    readonly capabilitySystemValid: boolean;
    readonly requirementsSystemValid: boolean;
    readonly transportEquationContractValid: boolean;
    readonly closureContractValid: boolean;
    readonly wallTreatmentContractValid: boolean;
    readonly boundsCheckingFunctional: boolean;
    readonly realizabilityCheckingFunctional: boolean;
    readonly diagnosticsFunctional: boolean;
    readonly independentVerificationFunctional: boolean;
    readonly replayFunctional: boolean;
    readonly evidenceIntegrityValid: boolean;
  };
  readonly timestamp: string;
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

export class HardAcceptanceGate063 {
  public static async evaluate(): Promise<Gate063Evaluation> {
    const timestamp = new Date().toISOString();

    const registry = TurbulenceModelRegistry.getInstance();
    const model = new GenericTurbulenceModel();
    registry.register(model);

    const identity = model.getIdentity();

    const mockMesh: CFDMesh3D = {
      meshId: 'gate-063-single-cell-mesh',
      cells: [{ id: 0, volume: 1.0, center: [0.5, 0.5, 0.5] }],
      faces: []
    };
    const mockMeanFlow: RansFieldState = {
      stateId: 'gate-063-mean',
      meanVelocity: [[1, 0, 0]],
      meanPressure: [0],
      turbulenceVariables: {},
      turbulentViscosity: [1e-6],
      hash: 'gate-063-mean-hash',
      timestamp
    };
    const mockMaterial: MaterialProperties = { density: 1.2, viscosity: 1.8e-5, isConstant: true };

    const initialState = model.initialize(mockMesh, mockMeanFlow, mockMaterial, {});
    const evaluatedState = model.evaluate(initialState, mockMeanFlow, mockMaterial);
    const validation = model.validate(evaluatedState);
    const transportEquations = model.assembleTransportEquations(mockMesh, evaluatedState);
    const turbulentViscosity = model.computeTurbulentViscosity(evaluatedState);
    const reynoldsStress = model.computeReynoldsStress(evaluatedState);
    const modelDiagnostics = model.diagnostics(evaluatedState);
    const bounds = ModelBoundChecker.check(evaluatedState);
    const realizable = RealizabilityChecker.check(evaluatedState);
    const verifyResult = IndependentTurbulenceModelVerifier.verify(model, evaluatedState);
    const replayedState = TurbulenceModelReplay.replayTurbulenceModel(
      identity,
      {},
      mockMesh,
      mockMeanFlow,
      initialState,
      mockMaterial
    );
    // Tamper sensitivity check: changing config must change the replayed stateHash
    const perturbedReplayState = TurbulenceModelReplay.replayTurbulenceModel(
      identity,
      { initialK: 2e-5 },
      mockMesh,
      mockMeanFlow,
      initialState,
      mockMaterial
    );
    const ev = model.evidence(evaluatedState);

    const criteria = {
      genericModelContractPresent: Boolean(model.modelId),
      modelIdentityValid:
        SHA256_HEX_RE.test(identity.implementationHash) &&
        SHA256_HEX_RE.test(identity.equationSetHash) &&
        SHA256_HEX_RE.test(identity.configurationHash),
      modelRegistryFunctional: registry.list().length > 0,
      capabilitySystemValid: model.capabilities.steady === true,
      requirementsSystemValid: model.requirements.requiredFields.includes('k'),
      transportEquationContractValid:
        transportEquations.length >= 2 &&
        transportEquations.some(eq => eq.transportedField === 'k') &&
        transportEquations.some(eq => eq.transportedField === 'omega'),
      closureContractValid:
        turbulentViscosity.length === evaluatedState.turbulentViscosity.length &&
        turbulentViscosity.every(v => Number.isFinite(v) && v >= 0) &&
        Boolean(reynoldsStress && reynoldsStress.Rxx.length === evaluatedState.turbulentViscosity.length),
      wallTreatmentContractValid:
        model.capabilities.wallFunctions &&
        model.requirements.requiredWallInformation.includes('wallDistance') &&
        model.applicability.wallTreatmentConstraints.length > 0,
      boundsCheckingFunctional: bounds.valid,
      realizabilityCheckingFunctional: realizable.realizable,
      diagnosticsFunctional:
        validation.valid &&
        typeof modelDiagnostics === 'object' &&
        modelDiagnostics !== null &&
        model.verify(evaluatedState),
      independentVerificationFunctional: verifyResult.isValid,
      replayFunctional:
        replayedState.stateHash === evaluatedState.stateHash &&
        replayedState.validity &&
        perturbedReplayState.stateHash !== evaluatedState.stateHash,
      evidenceIntegrityValid:
        Boolean(ev.modelId) &&
        SHA256_HEX_RE.test(ev.turbulenceStateHash) &&
        SHA256_HEX_RE.test(ev.verificationHash) &&
        SHA256_HEX_RE.test(ev.replayHash) &&
        ev.verdict === 'UNPROVEN'
    };

    const passed = Object.values(criteria).every(val => val === true);

    return {
      gateId: 'HardAcceptanceGate063',
      patch: 'PATCH-063',
      passed,
      modelStatus: model.status,
      productionCapable: verifyResult.productionCapable,
      pdeDiscretizationComplete: verifyResult.pdeDiscretizationComplete,
      criteria,
      timestamp
    };
  }
}
