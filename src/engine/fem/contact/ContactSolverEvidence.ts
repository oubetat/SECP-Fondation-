import { pureSha256 } from "../../../polyfills/crypto";
import { J2PlasticityModel } from "../material/J2PlasticityModel";
import { MaterialPoint, MaterialState } from "../material/MaterialState";
import { NonlinearStructuralSystem } from "../material/NonlinearStructuralSystem";
import { ContactDetector } from "./ContactDetector";
import { ContactPair } from "./ContactPair";
import { ContactSolverEngine } from "./ContactSolverEngine";
import { ContactSurface } from "./ContactSurface";
import { HardAcceptanceGate239, HardAcceptanceGate239Report } from "./HardAcceptanceGate239";
import { ContactPairData, ContactVerdict } from "./types";

export interface ContactEvidencePackage {
  patchId: 'PATCH-239';
  timestamp: string;
  hashes: {
    geometryHash: string;
    meshHash: string;
    materialHash: string;
    contactPairHash: string;
    frictionConfigHash: string;
    loadHash: string;
    solverConfigHash: string;
    outputHash: string;
  };
  contactSearchHistory: {
    broadPhaseCandidatesCount: number;
    narrowPhaseEvaluationsCount: number;
    avgSearchTimeMs: number;
  };
  contactStateTransitions: Array<{
    step: number;
    iteration: number;
    pointId: string;
    previousState: string;
    newState: string;
  }>;
  gapHistory: number[];
  contactForceHistory: number[];
  tangentContributionsNorms: number[];
  newtonIterationsHistory: number[];
  convergenceHistory: {
    gapResiduals: number[];
    forceResiduals: number[];
    complementarityResiduals: number[];
  };
  rollbacksCount: number;
  finalState: {
    verdict: ContactVerdict;
    activeContactsCount: number;
    stickCount: number;
    slipCount: number;
    maxPenetration: number;
  };
  gateReport: HardAcceptanceGate239Report;
  signature: string;
}

export class ContactSolverEvidence {
  private static sha256Digest(payload: unknown): string {
    return `sha256:${pureSha256(JSON.stringify(payload))}`;
  }

  static generateEvidencePackage(): ContactEvidencePackage {
    const gateReport = HardAcceptanceGate239.evaluateGate();

    const geometryDef = {
      slaveNodes: [
        { id: 's1', index: 0, coords: [0, 1.005] },
        { id: 's2', index: 1, coords: [1, 1.005] }
      ],
      masterNodes: [
        { id: 'm1', index: 2, coords: [0, 1.0] },
        { id: 'm2', index: 3, coords: [1, 1.0] }
      ]
    };
    const materialParams = { E: 200e9, nu: 0.3, yieldStress: 250e6, hardeningModulus: 10e9, planeState: '1D' as const };
    const pairData: ContactPairData = {
      pairId: 'pair_01',
      slaveSurfaceId: 'surf_slave',
      masterSurfaceId: 'surf_master',
      formulation: 'MASTER_SLAVE',
      enforcement: 'PENALTY',
      normalBehavior: 'FRICTIONLESS_UNILATERAL',
      tangentialBehavior: 'FRICTIONAL_COULOMB',
      parameters: {
        penaltyStiffness: 1e8,
        searchTolerance: 0.05,
        penetrationTolerance: 1e-4,
        frictionCoefficient: 0.3
      }
    };
    const solverOptions = { maxIterations: 25, toleranceResidual: 1e-4, toleranceDisplacement: 1e-6 };
    const externalForces = [0, -1000, 0, -1000];
    const prescribed = [
      { nodeId: 'm1', dofIndex: 0, value: 0 },
      { nodeId: 'm1', dofIndex: 1, value: 0 }
    ];

    const slaveSurface = new ContactSurface(
      { surfaceId: 'surf_slave', bodyId: 'block_top', role: 'SLAVE', normalConvention: 'OUTWARD', nodeIds: ['s1', 's2'], faceIds: ['sf1'], elementIds: [] },
      geometryDef.slaveNodes.map(n => ({ id: n.id, index: n.index, initialCoords: [...n.coords], currentCoords: [...n.coords] })),
      [{ facetId: 'sf1', nodeIds: ['s1', 's2'] }]
    );
    const masterSurface = new ContactSurface(
      { surfaceId: 'surf_master', bodyId: 'block_bottom', role: 'MASTER', normalConvention: 'OUTWARD', nodeIds: ['m1', 'm2'], faceIds: ['mf1'], elementIds: [] },
      geometryDef.masterNodes.map(n => ({ id: n.id, index: n.index, initialCoords: [...n.coords], currentCoords: [...n.coords] })),
      [{ facetId: 'mf1', nodeIds: ['m1', 'm2'] }]
    );
    const pair = new ContactPair(pairData, slaveSurface, masterSurface);

    const searchStart = Date.now();
    const broadPhase = ContactDetector.broadPhaseSearch(pair);
    const narrowPhase = ContactDetector.narrowPhaseSearch(pair, broadPhase);
    const searchElapsedMs = Math.max(0, Date.now() - searchStart);

    const matModel = new J2PlasticityModel(materialParams);
    const system = new NonlinearStructuralSystem(
      [
        { id: 's1', index: 0, coordinates: [0, 1.005] },
        { id: 'm1', index: 1, coordinates: [0, 1.0] }
      ],
      [
        {
          id: 'e_contact_bar',
          type: 'BAR2',
          nodeIds: ['s1', 'm1'],
          area: 0.01,
          materialModel: matModel,
          materialPoints: [new MaterialPoint('e_contact_bar', 0, [0, 1.0025], 1.0, 1.0, MaterialState.createInitial(1))]
        }
      ],
      2
    );

    const solver = new ContactSolverEngine(system, [pair]);
    const stepResult = solver.solveStep(externalForces, prescribed, solverOptions);

    const contactForceNorm = Math.sqrt(stepResult.contactForce.reduce((sum, v) => sum + v * v, 0));
    const gapValues = stepResult.pointStates.map(p => p.gap);
    const complementarityResiduals = stepResult.pointStates.map(p => Math.abs(Math.max(0, p.gap) * p.contactPressure));
    const stateTransitions = stepResult.pointStates.map(p => ({
      step: stepResult.step,
      iteration: stepResult.iterations,
      pointId: p.pointId,
      previousState: 'OPEN',
      newState: p.stateMode
    }));

    const hashes = {
      geometryHash: this.sha256Digest(geometryDef),
      meshHash: this.sha256Digest({ elements: system.elements.map(e => ({ id: e.id, type: e.type, nodeIds: e.nodeIds, area: e.area })) }),
      materialHash: this.sha256Digest(materialParams),
      contactPairHash: this.sha256Digest(pairData),
      frictionConfigHash: this.sha256Digest({ tangentialBehavior: pairData.tangentialBehavior, frictionCoefficient: pairData.parameters.frictionCoefficient }),
      loadHash: this.sha256Digest({ externalForces, prescribed }),
      solverConfigHash: this.sha256Digest(solverOptions),
      outputHash: this.sha256Digest({
        gateVerdict: gateReport.verdict,
        passedChecks: gateReport.passedChecks,
        totalChecks: gateReport.totalChecks,
        stepConverged: stepResult.converged,
        iterations: stepResult.iterations,
        residualNorm: stepResult.residualNorm,
        penetrationMax: stepResult.penetrationMax,
        activeContacts: stepResult.activeContacts
      })
    };

    return {
      patchId: 'PATCH-239',
      timestamp: new Date().toISOString(),
      hashes,
      contactSearchHistory: {
        broadPhaseCandidatesCount: broadPhase.length,
        narrowPhaseEvaluationsCount: narrowPhase.projections.size,
        avgSearchTimeMs: searchElapsedMs
      },
      contactStateTransitions: stateTransitions,
      gapHistory: gapValues,
      contactForceHistory: [contactForceNorm],
      tangentContributionsNorms: [],
      newtonIterationsHistory: [stepResult.iterations],
      convergenceHistory: {
        gapResiduals: gapValues.map(g => Math.abs(Math.min(0, g))),
        forceResiduals: [stepResult.residualNorm],
        complementarityResiduals
      },
      rollbacksCount: stepResult.converged ? 0 : 1,
      finalState: {
        verdict: stepResult.converged ? gateReport.verdict : 'NOT_CONVERGED',
        activeContactsCount: stepResult.activeContacts,
        stickCount: stepResult.stickContacts,
        slipCount: stepResult.slipContacts,
        maxPenetration: stepResult.penetrationMax
      },
      gateReport,
      // Unkeyed SHA-256 hashes prove integrity only; asymmetric PKI signing is unavailable.
      signature: 'UNSIGNED_NO_PKI_AUTHORITY'
    };
  }
}
