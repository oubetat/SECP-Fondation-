/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-063: Turbulence Realizability Checker
 */

import { TurbulenceModelState } from './TurbulenceModelContract';
import { TurbulenceModelFailureCode } from './TurbulenceModelFailure';

export class RealizabilityChecker {
  public static check(state: TurbulenceModelState): { realizable: boolean; error?: TurbulenceModelFailureCode; detail?: string } {
    if (!state.reynoldsStress) {
      return { realizable: true };
    }

    const { Rxx, Ryy, Rzz, Rxy, Rxz, Ryz } = state.reynoldsStress;
    const len = Rxx.length;
    if (
      Ryy.length !== len ||
      Rzz.length !== len ||
      Rxy.length !== len ||
      Rxz.length !== len ||
      Ryz.length !== len
    ) {
      return {
        realizable: false,
        error: TurbulenceModelFailureCode.NON_REALIZABLE_STRESS,
        detail: `Reynolds stress tensor component length mismatch (Rxx=${len}, Ryy=${Ryy.length}, Rzz=${Rzz.length}, Rxy=${Rxy.length}, Rxz=${Rxz.length}, Ryz=${Ryz.length})`
      };
    }

    for (let i = 0; i < len; i++) {
      const xx = Rxx[i];
      const yy = Ryy[i];
      const zz = Rzz[i];
      const xy = Rxy[i];
      const xz = Rxz[i];
      const yz = Ryz[i];

      // 0. All components must be finite real numbers (NaN silently bypasses < and > comparisons)
      if (
        !Number.isFinite(xx) ||
        !Number.isFinite(yy) ||
        !Number.isFinite(zz) ||
        !Number.isFinite(xy) ||
        !Number.isFinite(xz) ||
        !Number.isFinite(yz)
      ) {
        return {
          realizable: false,
          error: TurbulenceModelFailureCode.NON_REALIZABLE_STRESS,
          detail: `Non-finite Reynolds stress component at cell index ${i}: [Rxx=${xx}, Ryy=${yy}, Rzz=${zz}, Rxy=${xy}, Rxz=${xz}, Ryz=${yz}]`
        };
      }

      // 1. Diagonal terms must be real and non-negative (necessary for positive semi-definiteness)
      if (xx < 0 || yy < 0 || zz < 0) {
        return {
          realizable: false,
          error: TurbulenceModelFailureCode.NON_REALIZABLE_STRESS,
          detail: `Diagonal stress elements must be non-negative: Rxx=${xx}, Ryy=${yy}, Rzz=${zz} at cell index ${i}`
        };
      }

      // 2. Pairwise Cauchy-Schwarz inequalities: |R_ij|^2 <= R_ii * R_jj
      const tolXY = 1e-12 * Math.max(xx * yy, 0);
      if (xy * xy > xx * yy + tolXY) {
        return {
          realizable: false,
          error: TurbulenceModelFailureCode.NON_REALIZABLE_STRESS,
          detail: `Schwarz inequality violation for Rxy: Rxy^2 (${xy * xy}) > Rxx * Ryy (${xx * yy}) at cell index ${i}`
        };
      }
      const tolXZ = 1e-12 * Math.max(xx * zz, 0);
      if (xz * xz > xx * zz + tolXZ) {
        return {
          realizable: false,
          error: TurbulenceModelFailureCode.NON_REALIZABLE_STRESS,
          detail: `Schwarz inequality violation for Rxz: Rxz^2 (${xz * xz}) > Rxx * Rzz (${xx * zz}) at cell index ${i}`
        };
      }
      const tolYZ = 1e-12 * Math.max(yy * zz, 0);
      if (yz * yz > yy * zz + tolYZ) {
        return {
          realizable: false,
          error: TurbulenceModelFailureCode.NON_REALIZABLE_STRESS,
          detail: `Schwarz inequality violation for Ryz: Ryz^2 (${yz * yz}) > Ryy * Rzz (${yy * zz}) at cell index ${i}`
        };
      }

      // 3. Full 3x3 Sylvester positive semi-definiteness: det(R) >= 0
      const det =
        xx * (yy * zz - yz * yz) -
        xy * (xy * zz - yz * xz) +
        xz * (xy * yz - yy * xz);
      const detScale = Math.max(
        Math.abs(xx * yy * zz),
        Math.abs(xx * yz * yz),
        Math.abs(yy * xz * xz),
        Math.abs(zz * xy * xy),
        1e-30
      );
      if (!Number.isFinite(det) || det < -1e-11 * detScale) {
        return {
          realizable: false,
          error: TurbulenceModelFailureCode.NON_REALIZABLE_STRESS,
          detail: `3x3 Reynolds stress tensor is not positive semi-definite: det(R)=${det} at cell index ${i}`
        };
      }
    }

    return { realizable: true };
  }
}
