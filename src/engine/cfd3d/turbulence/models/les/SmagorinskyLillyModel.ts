import { TurbulenceModel } from '../../contract/TurbulenceModel';
import { Fvm3DMesh } from '../../../Fvm3DTypes';
import { FluidProperties3D, CaseBoundaryCondition3D } from '../../../adaptive/AdaptiveCFDTypes';
import { TurbulenceDiagnosticReport } from '../../types/TurbulenceTypes';
import { VelocityGradient3D, VortexDiagnostics } from '../../diagnostics/VortexDiagnostics';

export class SmagorinskyLillyModel implements TurbulenceModel {
  public readonly name = 'Smagorinsky-Lilly LES';
  public readonly family = 'LES' as const;

  capabilities = {
    supportsLES: true,
    supportsTransient: true,
    supportsCompressible: true
  };

  private readonly cs = 0.17;

  constructor(_profile?: string) {}

  initialize(mesh: Fvm3DMesh, fluid: FluidProperties3D, _refVel: number, _charLen: number): number[][] {
    const rho = Math.max(1e-4, fluid.density ?? fluid.densityKgM3 ?? 1.225);
    const mu = Math.max(1e-9, fluid.viscosity ?? fluid.viscosityPaS ?? 1.8e-5);
    const nu = mu / rho;
    return mesh.cells.map(() => [nu]);
  }

  updateTurbulenceState(
    states: number[][],
    _velocity: { x: number; y: number; z: number }[],
    gradients: number[][][] | VelocityGradient3D[],
    _pressure: number[],
    rho: number,
    mu: number,
    mesh: Fvm3DMesh,
    dt: number
  ): number[][] {
    const nu = Math.max(1e-9, mu / Math.max(1e-4, rho));
    const yMin = mesh.boundingBox?.min?.y ?? 0;
    const relax = Math.min(1.0, Math.max(0.05, dt * 100));

    return states.map((s, i) => {
      const cell = mesh.cells[i];
      const vol = Math.max(1e-12, cell?.volume ?? 1e-6);
      const delta = Math.cbrt(vol);
      const grad = gradients[i];
      const strain = grad ? VortexDiagnostics.extractStrainAndRotation(grad).strainRateMag : 0;

      const yWall = Math.max(1e-5, (cell?.centroid?.y ?? yMin) - yMin);
      const uTauEst = Math.sqrt(nu * Math.max(strain, 1e-3));
      const yPlus = (uTauEst * yWall) / nu;
      const vanDriest = 1.0 - Math.exp(-yPlus / 26.0);

      const mixLen = this.cs * delta * Math.max(0.01, vanDriest);
      const nuSgsTarget = mixLen * mixLen * strain;
      const nuSgs = Math.max(0, (1 - relax) * (s[0] ?? nuSgsTarget) + relax * nuSgsTarget);
      const kSgs = Math.pow(nuSgs / Math.max(1e-6, 0.09 * delta), 2);
      return [nuSgs, kSgs];
    });
  }

  applyBoundaryConditions(
    states: number[][],
    bcs: CaseBoundaryCondition3D[],
    _velocity: { x: number; y: number; z: number }[],
    _rho: number,
    _mu: number,
    mesh: Fvm3DMesh
  ): void {
    if (!bcs.some(bc => bc.type === 'WALL' || bc.type === 'WALL_NO_SLIP')) return;
    const yMin = mesh.boundingBox?.min?.y ?? 0;
    for (let i = 0; i < mesh.cells.length && i < states.length; i++) {
      if (mesh.cells[i].centroid.y - yMin < 1e-4) {
        states[i][0] = 0;
      }
    }
  }

  validateState(states: number[][], _viscosity: number, _mesh: Fvm3DMesh) {
    return VortexDiagnostics.validateTurbulenceStates(states, [0]);
  }

  getDiagnostics(
    states?: number[][],
    velocity?: { x: number; y: number; z: number }[],
    mesh?: Fvm3DMesh
  ): TurbulenceDiagnosticReport {
    return VortexDiagnostics.computeDiagnostics(
      states,
      velocity,
      mesh,
      (s) => s[0] ?? 0,
      (s) => s[1] ?? 0
    );
  }

  getStabilityConstraints(
    states: number[][],
    _velocity: { x: number; y: number; z: number }[],
    mesh: Fvm3DMesh,
    cflMultiplier: number
  ) {
    const isLarge = cflMultiplier > 2.0;
    const valid = VortexDiagnostics.validateTurbulenceStates(states, [0]).isValid && mesh.cells.length > 0;
    return {
      recommendedCFL: isLarge ? 1.0 : 2.5,
      relaxationDampingFactor: isLarge ? 0.5 : 0.85,
      divergenceRiskLevel: (!valid ? 'CRITICAL' : isLarge ? 'ELEVATED' : 'NONE') as 'NONE' | 'LOW' | 'ELEVATED' | 'CRITICAL'
    };
  }
}
