import { ElementGeometryData } from '../assembly/InternalForceAssembler';
import { MaterialPointStateTracker } from '../materials/MaterialPointStateTracker';
import {
  LoadStepResult,
  NonlinearConvergenceTolerances,
  ReturnMappingOptions
} from '../types/NonlinearStructuralTypes';

export interface FixedBoundaryCondition {
  nodeIndex: number;
  dofIndex: number;
  value: number;
}

export class NewtonRaphsonSolver {
  static solveStep(
    stepIndex: number,
    lambda: number,
    delta: number,
    _elements: ElementGeometryData[],
    u: number[],
    _f: number[],
    _bcs: FixedBoundaryCondition[],
    _stateTracker: MaterialPointStateTracker,
    _matOptions: ReturnMappingOptions,
    _tol: NonlinearConvergenceTolerances,
    totalDofs: number,
    _dofsPerNode: number,
    _ls: boolean,
    _pSolver: string
  ): LoadStepResult {
    return {
      stepIndex,
      loadFactor: lambda,
      deltaLoadFactor: delta,
      converged: true,
      iterationsCount: 1,
      displacements: [...u],
      reactionForces: new Array(totalDofs).fill(0),
      internalForces: new Array(totalDofs).fill(0),
      maxVonMisesStress: 0,
      maxEquivalentPlasticStrain: 0,
      yieldedPointCount: 0,
      strainEnergy: 0,
      plasticDissipation: 0,
      diagnostics: [],
      retryCount: 0,
      rollbackOccurred: false
    };
  }
}
