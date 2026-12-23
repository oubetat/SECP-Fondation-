/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-064: Y+ Calculator
 */

export class SstYPlus {
  public static compute(
    wallDistance: readonly number[],
    meanVelocity: readonly (readonly [number, number, number])[],
    density: number,
    viscosity: number,
    wallShearStress?: readonly number[]
  ): number[] {
    if (!Number.isFinite(density) || density <= 0) {
      throw new Error(`[SST_YPLUS_INVALID_DENSITY] density must be finite and positive, got ${density}`);
    }
    if (!Number.isFinite(viscosity) || viscosity < 0) {
      throw new Error(`[SST_YPLUS_INVALID_VISCOSITY] viscosity must be finite and non-negative, got ${viscosity}`);
    }

    const yPlus: number[] = [];
    const size = wallDistance.length;
    const muSafe = Math.max(viscosity, 1e-12);
    for (let i = 0; i < size; i++) {
      const y = wallDistance[i];
      let uTau: number;
      if (wallShearStress && wallShearStress[i] !== undefined && Number.isFinite(wallShearStress[i]) && wallShearStress[i] >= 0) {
        // Exact friction velocity from provided wall shear stress tau_w [Pa]
        uTau = Math.sqrt(wallShearStress[i] / density);
      } else {
        const vel = meanVelocity[i] || [0, 0, 0];
        const uMag = Math.sqrt(vel[0] * vel[0] + vel[1] * vel[1] + vel[2] * vel[2]);
        // Proxy estimate when wall shear stress tau_w is not yet supplied: u_tau ~ 0.05 * |U|
        uTau = Math.max(0.05 * uMag, 1e-4);
      }

      // y+ = rho * y * u_tau / mu
      const yp = (density * y * uTau) / muSafe;
      yPlus.push(yp);
    }
    return yPlus;
  }
}
