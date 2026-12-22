import { TurbulenceModel } from '../../contract/TurbulenceModel';
import { Fvm3DMesh } from '../../../Fvm3DTypes';
import { FluidProperties3D, CaseBoundaryCondition3D } from '../../../adaptive/AdaptiveCFDTypes';
import { TurbulenceDiagnosticReport } from '../../types/TurbulenceTypes';
import { VelocityGradient3D, VortexDiagnostics } from '../../diagnostics/VortexDiagnostics';

export class GammaReThetaTransitionModel implements TurbulenceModel {
  public readonly name = 'Langtry-Menter Gamma-ReTheta Transition';
  public readonly family = 'TRANSITION' as const;

  capabilities = {
    supportsLES: false,
    supportsTransient: true,
    supportsCompressible: true
  };

  constructor(_profile?: string) {}

  initialize(mesh: Fvm3DMesh, _fluid: FluidProperties3D, refVel: number, charLen: number): number[][] {
    const k0 = Math.max(1e-6, 1.5 * Math.pow(0.03 * Math.max(0.1, refVel), 2));
    const reThetaInit = Math.max(120, Math.min(1200, 1173.51 - 589.428 * 0.03));
    return mesh.cells.map(() => [0.5, reThetaInit, k0, Math.max(1e-3, k0 / (charLen + 1e-3))]);
  }

  updateTurbulenceState(
    states: number[][],
    velocity: { x: number; y: number; z: number }[],
    gradients: number[][][] | VelocityGradient3D[],
    _pressure: number[],
    rho: number,
    mu: number,
    mesh: Fvm3DMesh,
    dt: number
  ): number[][] {
    const nu = Math.max(1e-9, mu / Math.max(1e-4, rho));
    const safeDt = Math.max(1e-6, dt);
    const yMin = mesh.boundingBox?.min?.y ?? 0;

    return states.map((s, i) => {
      const gamma = Math.min(1.0, Math.max(0.0, s[0] ?? 0.5));
      const reThetaT = Math.max(100, s[1] ?? 500);
      const yWall = Math.max(1e-5, (mesh.cells[i]?.centroid?.y ?? yMin) - yMin);
      const grad = gradients[i];
      const strain = grad ? VortexDiagnostics.extractStrainAndRotation(grad).strainRateMag : 0;

      // Local vorticity Reynolds number Re_v = y^2 * S / nu
      const reV = (yWall * yWall * strain) / nu;
      const fOnset = Math.min(1.0, Math.max(0.0, (reV / (2.193 * reThetaT)) - 1.0));
      const dGamma = (fOnset - gamma) * 5.0;
      const gammaNext = Math.min(1.0, Math.max(0.0, gamma + safeDt * dGamma));

      const vel = velocity[i] ?? { x: 0, y: 0, z: 0 };
      const uMag = Math.hypot(vel.x, vel.y, vel.z);
      const nut = gammaNext * Math.min(1000 * nu, 0.01 * uMag * yWall);
      return [gammaNext, reThetaT, nut];
    });
  }

  applyBoundaryConditions(
    states: number[][],
    bcs: CaseBoundaryCondition3D[],
    _velocity: { x: number; y: number; z: number }[],
    _rho: number,
    _mu: number,
    _mesh: Fvm3DMesh
  ): void {
    if (bcs.some(bc => bc.type === 'VELOCITY_INLET' || bc.type === 'INLET')) {
      for (const s of states) {
        s[0] = Math.min(1.0, Math.max(0.0, s[0]));
      }
    }
  }

  validateState(states: number[][], _viscosity: number, _mesh: Fvm3DMesh) {
    return VortexDiagnostics.validateTurbulenceStates(states, [0, 1]);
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
      (s) => s[2] ?? 0,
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
    const valid = VortexDiagnostics.validateTurbulenceStates(states, [0, 1]).isValid && mesh.cells.length > 0;
    return {
      recommendedCFL: isLarge ? 1.0 : 2.5,
      relaxationDampingFactor: isLarge ? 0.5 : 0.85,
      divergenceRiskLevel: (!valid ? 'CRITICAL' : isLarge ? 'ELEVATED' : 'NONE') as 'NONE' | 'LOW' | 'ELEVATED' | 'CRITICAL'
    };
  }
}
