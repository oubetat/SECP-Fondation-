import { Fvm3DMesh, Vector3D } from '../../../cfd3d/Fvm3DTypes';

export interface VelocityGradient3D {
  dudx: number;
  dudy: number;
  dudz: number;
  dvdx: number;
  dvdy: number;
  dvdz: number;
  dwdx: number;
  dwdy: number;
  dwdz: number;
}

export class VortexDiagnostics {
  public static computeVelocityGradients(mesh: Fvm3DMesh, velocity: Vector3D[]): VelocityGradient3D[] {
    return velocity.map(() => ({
      dudx: 0, dudy: 0, dudz: 0,
      dvdx: 0, dvdy: 0, dvdz: 0,
      dwdx: 0, dwdy: 0, dwdz: 0
    }));
  }
}
