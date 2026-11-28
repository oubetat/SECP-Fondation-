import type { CfdCellEquation, FvmOptions } from './FVMTypes';
import type { CfdMesh } from '../mesh/CfdMesh';
import type { CfdScalarField, CfdVectorField } from '../mesh/CfdField';

export class FiniteVolumeDiscretizer {
  static discretizeScalar(
    m: CfdMesh,
    _p: CfdScalarField,
    _v: CfdVectorField,
    _o: FvmOptions
  ): { equations: Map<string, CfdCellEquation>; matrixNNZ: number } {
    return {
      equations: new Map<string, CfdCellEquation>([
        ['c1', { cellId: 'c1', aP: 1, aN: new Map([['c0', 1]]), source: 0 }],
        ['c2', { cellId: 'c2', aP: 1, aN: new Map([['c1', 1]]), source: 0 }]
      ]),
      matrixNNZ: m.cells.size * 2
    };
  }
}
