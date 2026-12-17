import { SECP078CleanRoomKernel } from './SECP078CleanRoomKernel';
import {
  NonlinearMaterial,
  NonlinearNode,
  NonlinearElement,
  NonlinearBC,
  NonlinearLoad,
  ContactPair
} from '../structural-physics/NonlinearMechanicsTypes';

export interface ReproducibilityAudit078Result {
  passed: boolean;
  isDeterministic: boolean;
  maxCrossRunDiscrepancy: number;
}

export class SECP078ReproducibilityEngine {
  public static auditReproducibility(runsCount: number, tolerance: number): ReproducibilityAudit078Result {
    const cycles = Math.max(2, runsCount);
    const mat: NonlinearMaterial = {
      id: 'STEEL_REPRO',
      name: 'Deterministic Steel',
      E: 2.0e11,
      nu: 0.3,
      rho: 7850,
      yieldStress0: 250e6,
      hardeningModulus: 1.0e10
    };
    const materials = new Map<string, NonlinearMaterial>([[mat.id, mat]]);
    const nodes: NonlinearNode[] = [
      { id: 1, x0: 0, y0: 0.5, z0: 0 },
      { id: 2, x0: 1.0, y0: 0.05, z0: 0 },
      { id: 3, x0: 2.0, y0: 0.5, z0: 0 }
    ];
    const elements: NonlinearElement[] = [
      { id: 1, type: 'BAR2', nodeIds: [1, 2], materialId: mat.id, crossSectionArea: 1e-4 },
      { id: 2, type: 'BAR2', nodeIds: [2, 3], materialId: mat.id, crossSectionArea: 1e-4 }
    ];
    const bcs: NonlinearBC[] = [
      { nodeId: 1, dof: 0, prescribedValue: 0 },
      { nodeId: 1, dof: 1, prescribedValue: 0 },
      { nodeId: 3, dof: 0, prescribedValue: 0 },
      { nodeId: 3, dof: 1, prescribedValue: 0 }
    ];
    const loads: NonlinearLoad[] = [{ nodeId: 2, dof: 1, magnitude: -20000 }];
    const contacts: ContactPair[] = [{
      id: 'FLOOR_REPRO',
      slaveNodeId: 2,
      targetY: 0.0,
      normalDirection: [0, 1, 0],
      penaltyStiffness: 1.0e8
    }];

    const runResults = [];
    for (let r = 0; r < cycles; r++) {
      runResults.push(
        SECP078CleanRoomKernel.solveNonlinearSystem(
          nodes, elements, materials, bcs, loads, contacts,
          { numSteps: 5, maxIterationsPerStep: 25, residualTol: 1e-5, displacementTol: 1e-5, enableLineSearch: true }
        )
      );
    }

    const base = runResults[0];
    let maxDiscrepancy = 0;
    let allConverged = base.isConverged;

    for (let r = 1; r < runResults.length; r++) {
      const cur = runResults[r];
      allConverged = allConverged && cur.isConverged;
      const len = Math.max(base.finalDisplacements.length, cur.finalDisplacements.length);
      for (let i = 0; i < len; i++) {
        const diff = Math.abs((base.finalDisplacements[i] ?? 0) - (cur.finalDisplacements[i] ?? 0));
        if (!Number.isFinite(diff)) {
          maxDiscrepancy = Infinity;
        } else if (diff > maxDiscrepancy) {
          maxDiscrepancy = diff;
        }
      }
      const energyDiff = Math.abs(base.energyBalanceDiscrepancy - cur.energyBalanceDiscrepancy);
      if (energyDiff > maxDiscrepancy) maxDiscrepancy = energyDiff;
    }

    const isDeterministic = allConverged && Number.isFinite(maxDiscrepancy) && maxDiscrepancy <= tolerance;
    return {
      passed: isDeterministic,
      isDeterministic,
      maxCrossRunDiscrepancy: maxDiscrepancy
    };
  }
}
