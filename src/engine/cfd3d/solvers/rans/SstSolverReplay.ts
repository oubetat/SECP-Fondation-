/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-064: SST Solver Replay Mechanism
 */

import { CFDMesh3D } from '../../mesh/CFDMeshTypes';
import { RansFieldState } from './RansSolverTypes';
import { MaterialProperties } from '../laminar/LaminarSolverTypes';
import { BoundaryConditionSet } from '../../boundary/BoundaryConditionSet';
import { TurbulenceModelState } from './TurbulenceModelContract';
import { SstKomegaModel } from './SstKomegaModel';

export interface SstReplayResult {
  finalState: TurbulenceModelState;
  determinismPassed: boolean;
  hash: string;
}

const SHA256_RE = /^[a-f0-9]{64}$/i;

export class SstSolverReplay {
  public static replaySstSolve(
    mesh: CFDMesh3D,
    material: MaterialProperties,
    _bc: BoundaryConditionSet,
    initialMean: RansFieldState,
    config: Record<string, unknown>
  ): SstReplayResult {
    const model = new SstKomegaModel();

    const init1 = model.initialize(mesh, initialMean, material, config);
    const run1 = model.evaluate(init1, initialMean, material);

    const init2 = model.initialize(mesh, initialMean, material, config);
    const run2 = model.evaluate(init2, initialMean, material);

    const determinismPassed =
      SHA256_RE.test(run1.stateHash) &&
      run1.stateHash === run2.stateHash &&
      run1.validity === true &&
      run2.validity === true;

    return {
      finalState: run1,
      determinismPassed,
      hash: run1.stateHash
    };
  }
}
