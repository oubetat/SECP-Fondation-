import { Fvm3DMesh } from '../../Fvm3DTypes';
import { FluidProperties3D, CaseBoundaryCondition3D } from '../../adaptive/AdaptiveCFDTypes';
import { TurbulenceDiagnosticReport, TurbulenceModelFamily } from '../types/TurbulenceTypes';
import { VelocityGradient3D } from '../diagnostics/VortexDiagnostics';

export interface TurbulenceModel {
  readonly name?: string;
  readonly family?: TurbulenceModelFamily;
  capabilities: {
    supportsLES?: boolean;
    supportsTransient?: boolean;
    supportsCompressible?: boolean;
  };
  initialize(mesh: Fvm3DMesh, fluid: FluidProperties3D, refVel: number, charLen: number): number[][];
  updateTurbulenceState(
    states: number[][],
    velocity: { x: number; y: number; z: number }[],
    velGradients: number[][][] | VelocityGradient3D[],
    pressure: number[],
    density: number,
    viscosity: number,
    mesh: Fvm3DMesh,
    dt: number
  ): number[][];
  applyBoundaryConditions(
    states: number[][],
    bcs: CaseBoundaryCondition3D[],
    velocity: { x: number; y: number; z: number }[],
    density: number,
    viscosity: number,
    mesh: Fvm3DMesh
  ): void;
  getDiagnostics(
    states?: number[][],
    velocity?: { x: number; y: number; z: number }[],
    mesh?: Fvm3DMesh
  ): TurbulenceDiagnosticReport;
  validateState(
    states: number[][],
    viscosity: number,
    mesh: Fvm3DMesh
  ): { isValid: boolean; positivityViolationsCount?: number; errors?: string[] };
  getStabilityConstraints(
    states: number[][],
    velocity: { x: number; y: number; z: number }[],
    mesh: Fvm3DMesh,
    cflMultiplier: number
  ): { recommendedCFL: number; relaxationDampingFactor: number; divergenceRiskLevel: 'NONE' | 'LOW' | 'ELEVATED' | 'CRITICAL' };
}
