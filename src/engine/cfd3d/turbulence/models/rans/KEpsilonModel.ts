import { TurbulenceModel } from '../../contract/TurbulenceModel';
import { Fvm3DMesh } from '../../../Fvm3DTypes';
import { FluidProperties3D, CaseBoundaryCondition3D } from '../../../adaptive/AdaptiveCFDTypes';
import { TurbulenceDiagnosticReport } from '../../types/TurbulenceTypes';
import { VelocityGradient3D, VortexDiagnostics } from '../../diagnostics/VortexDiagnostics';

export class KEpsilonModel implements TurbulenceModel {
  public readonly name = 'Standard k-epsilon (Launder-Spalding)';
  public readonly family = 'RANS' as const;

  capabilities = {
    supportsLES: false,
    supportsTransient: true,
    supportsCompressible: true
  };

  private readonly cMu = 0.09;
  private readonly c1 = 1.44;
  private readonly c2 = 1.92;

  constructor(_profile?: string) {}

  initialize(mesh: Fvm3DMesh, _fluid: FluidProperties3D, refVel: number, charLen: number): number[][] {
    const uRef = Math.max(0.1, Math.abs(refVel));
    const lRef = Math.max(1e-3, charLen);
    const k0 = Math.max(1e-6, 1.5 * Math.pow(0.05 * uRef, 2));
    const eps0 = Math.max(1e-8, Math.pow(this.cMu, 0.75) * Math.pow(k0, 1.5) / (0.07 * lRef));
    return mesh.cells.map(() => [k0, eps0]);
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
      const eps = Math.max(1e-10, s[1] ?? 1e-8);
      const grad = gradients[i];
      const strain = grad ? VortexDiagnostics.extractStrainAndRotation(grad).strainRateMag : 0;

      const nut = Math.min(1000 * nu, (this.cMu * k * k) / eps);
      const prodK = Math.min(nut * strain * strain, 20 * eps);
      const dK = prodK - eps;
      const dEps = (this.c1 * prodK - this.c2 * eps) * (eps / k);

      return [
        Math.max(1e-10, k + safeDt * dK),
        Math.max(1e-10, eps + safeDt * dEps),
        nut
      ];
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
      const yDist = mesh.cells[i].centroid.y - yMin;
      if (yDist < 0.01) {
        const y1 = Math.max(1e-4, yDist);
        const k = Math.max(1e-10, states[i][0]);
        const epsWall = (Math.pow(this.cMu, 0.75) * Math.pow(k, 1.5)) / (0.41 * y1);
        states[i][1] = Math.max(states[i][1], epsWall);
      }
    }
  }

  validateState(states: number[][], _viscosity: number, _mesh: Fvm3DMesh) {
    return VortexDiagnostics.validateTurbulenceStates(states, [1e-12, 1e-12]);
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
      (s) => s[2] ?? ((this.cMu * s[0] * s[0]) / Math.max(1e-10, s[1])),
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
    const valid = VortexDiagnostics.validateTurbulenceStates(states, [1e-12, 1e-12]).isValid && mesh.cells.length > 0;
    return {
      recommendedCFL: isLarge ? 1.0 : 2.5,
      relaxationDampingFactor: isLarge ? 0.5 : 0.85,
      divergenceRiskLevel: (!valid ? 'CRITICAL' : isLarge ? 'ELEVATED' : 'NONE') as 'NONE' | 'LOW' | 'ELEVATED' | 'CRITICAL'
    };
  }
}
