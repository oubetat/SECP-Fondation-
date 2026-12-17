import { MaterialModelEngine } from './MaterialModelEngine';
import { ConstitutiveMatrixEngine } from './ConstitutiveMatrixEngine';

export interface StressTensor2D {
  xx: number;
  yy: number;
  xy: number;
}

export interface StressTensor3D {
  xx: number;
  yy: number;
  zz: number;
  xy: number;
  yz: number;
  xz: number;
}

export class StressRecoveryEngine {
  /**
   * Recovers 1D stress: sigma = E * epsilon
   */
  public static calculate1DStress(strain: number, materialId: string): number {
    const mat = MaterialModelEngine.getMaterial(materialId);
    return mat.youngsModulus * strain;
  }

  /**
   * Recovers 2D stress tensor from strain tensor under plane stress conditions:
   * { sigma } = [D] { epsilon }
   */
  public static calculate2DQuadStress(
    strain: { xx: number; yy: number; xy: number },
    materialId: string
  ): StressTensor2D {
    const mat = MaterialModelEngine.getMaterial(materialId);
    const D = ConstitutiveMatrixEngine.getPlaneStressMatrix(mat);

    const sig_xx = D[0][0] * strain.xx + D[0][1] * strain.yy;
    const sig_yy = D[1][0] * strain.xx + D[1][1] * strain.yy;
    const tau_xy = D[2][2] * strain.xy;

    return {
      xx: sig_xx,
      yy: sig_yy,
      xy: tau_xy
    };
  }

  /**
   * Recovers 2D stress tensor for CST triangle element under plane stress conditions.
   */
  public static calculate2DTriStress(
    strain: { xx: number; yy: number; xy: number },
    materialId: string
  ): StressTensor2D {
    return this.calculate2DQuadStress(strain, materialId);
  }

  /**
   * Recovers full 3D isotropic Cauchy stress tensor for HEX_3D and TET_3D elements:
   * { sigma_xx, sigma_yy, sigma_zz, tau_xy, tau_yz, tau_xz } = [D_3D] { eps_xx, eps_yy, eps_zz, gam_xy, gam_yz, gam_xz }
   */
  public static calculate3DStress(
    strain: { xx: number; yy: number; zz: number; xy: number; yz: number; xz: number },
    materialId: string
  ): StressTensor3D {
    const mat = MaterialModelEngine.getMaterial(materialId);
    const D = ConstitutiveMatrixEngine.getIsotropic3DMatrix(mat);
    const eps = [strain.xx, strain.yy, strain.zz, strain.xy, strain.yz, strain.xz];
    const sig = [0, 0, 0, 0, 0, 0];

    for (let i = 0; i < 6; i++) {
      let sum = 0;
      for (let j = 0; j < 6; j++) {
        sum += D[i][j] * eps[j];
      }
      sig[i] = sum;
    }

    return {
      xx: sig[0],
      yy: sig[1],
      zz: sig[2],
      xy: sig[3],
      yz: sig[4],
      xz: sig[5]
    };
  }
}
