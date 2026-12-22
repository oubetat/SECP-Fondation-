import { TurbulenceModel } from '../../contract/TurbulenceModel';
import { Fvm3DMesh } from '../../../Fvm3DTypes';
import { FluidProperties3D, CaseBoundaryCondition3D } from '../../../adaptive/AdaptiveCFDTypes';
import { TurbulenceDiagnosticReport } from '../../types/TurbulenceTypes';
import { VelocityGradient3D, VortexDiagnostics } from '../../diagnostics/VortexDiagnostics';

export class KOmegaModel implements TurbulenceModel {
  public readonly name = 'Wilcox Standard k-omega';
  public readonly family = 'RANS' as const;

  capabilities = {
    supportsLES: false,
    supportsTransient: true,
    supportsCompressible: true
  };

  private readonly betaStar = 0.09;
  private readonly alpha = 0.52;
  private readonly beta = 0.0708;

  constructor(_profile?: string) {}

  initialize(mesh: Fvm3DMesh, _fluid: FluidProperties3D, refVel: number, charLen: number): number[][] {
    const uRef = Math.max(0.1, Math.abs(refVel));
    const lRef = Math.max(1e-3, charLen);
    const k0 = Math.max(1e-6, 1.5 * Math.pow(0.05 * uRef, 2));
    const omega0 = Math.max(1.0, Math.sqrt(k0) / (0.09 * lRef));
    return mesh.cells.map(() => [k0, omega0]);
  }

  updateTurbulenceState(
    states: number[][],
    _velocity: { x: number; y: number; z: number }[],
    gradients: number[][][] | VelocityGradient3D[],
    _pressure: number[],
    rho: number,
    mu: number,
    _mesh: Fvm3DMesh,
    dt: number
  ): number[][] {
    const safeDt = Math.max(1e-6, dt);
    const nu = Math.max(1e-9, mu / Math.max(1e-4, rho));

    return states.map((s, i) => {
      const k = Math.max(1e-10, s[0] ?? 1e-6);
      const omega = Math.max(1e-6, s[1] ?? 1.0);
      const grad = gradients[i];
      const strain = grad ? VortexDiagnostics.extractStrainAndRotation(grad).strainRateMag : 0;

      const nut = Math.min(1000 * nu, k / omega);
      const prodK = Math.min(nut * strain * strain, 20 * this.betaStar * k * omega);
      const dK = prodK - this.betaStar * k * omega;
      const dOmega = this.alpha * (omega / k) * prodK - this.beta * omega * omega;

      return [
        Math.max(1e-10, k + safeDt * dK),
        Math.max(1e-6, omega + safeDt * dOmega),
        nut
      ];
    });
  }

  applyBoundaryConditions(
    states: number[][],
    bcs: CaseBoundaryCondition3D[],
    _velocity: { x: number; y: number; z: number }[],
    rho: number,
    mu: number,
    mesh: Fvm3DMesh
  ): void {
    const nu = Math.max(1e-9, mu / Math.max(1e-4, rho));
    if (!bcs.some(bc => bc.type === 'WALL' || bc.type === 'WALL_NO_SLIP')) return;
    const yMin = mesh.boundingBox?.min?.y ?? 0;
    for (let i = 0; i < mesh.cells.length && i < states.length; i++) {
      const yDist = mesh.cells[i].centroid.y - yMin;
      if (yDist < 0.01) {
        const y1 = Math.max(1e-4, yDist);
        states[i][1] = Math.max(states[i][1], (6 * nu) / (this.beta * y1 * y1));
      }
    }
  }

  validateState(states: number[][], _viscosity: number, _mesh: Fvm3DMesh) {
    return VortexDiagnostics.validateTurbulenceStates(states, [1e-12, 1e-8]);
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
      (s) => s[2] ?? (s[0] / Math.max(1e-6, s[1])),
      (s) => s[0] ?? 0
    );
  }

  getStabilityConstraints(
    states: number[][],
    _velocity: { x: number; y: number; z: number }[],
    mesh: Fvm3DMesh,
    cflMultiplier: number
  ) {
    const isLarge = cflMultiplier > 2.0;
    const valid = VortexDiagnostics.validateTurbulenceStates(states, [1e-12, 1e-8]).isValid && mesh.cells.length > 0;
    return {
      recommendedCFL: isLarge ? 1.0 : 2.5,
      relaxationDampingFactor: isLarge ? 0.5 : 0.85,
      divergenceRiskLevel: (!valid ? 'CRITICAL' : isLarge ? 'ELEVATED' : 'NONE') as 'NONE' | 'LOW' | 'ELEVATED' | 'CRITICAL'
    };
  }
}
