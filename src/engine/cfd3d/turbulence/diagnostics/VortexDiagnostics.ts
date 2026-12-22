import { Fvm3DMesh, Vector3D } from '../../../cfd3d/Fvm3DTypes';
import { TurbulenceDiagnosticReport } from '../types/TurbulenceTypes';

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
  /**
   * Computes 3D velocity gradient tensor du_i / dx_j at every cell center
   * using inverse-distance-squared weighted least squares over neighbor cells.
   */
  public static computeVelocityGradients(mesh: Fvm3DMesh, velocity: Vector3D[]): VelocityGradient3D[] {
    if (!mesh?.cells?.length || velocity.length === 0) return [];

    return mesh.cells.map((cell, i) => {
      const v0 = velocity[i] ?? { x: 0, y: 0, z: 0 };
      let sxx = 0, sxy = 0, sxz = 0, syy = 0, syz = 0, szz = 0;
      let bxu = 0, byu = 0, bzu = 0;
      let bxv = 0, byv = 0, bzv = 0;
      let bxw = 0, byw = 0, bzw = 0;

      for (const nbId of cell.neighborCellIds) {
        const nb = mesh.cells[nbId];
        const vNb = velocity[nbId];
        if (!nb || !vNb) continue;

        const dx = nb.centroid.x - cell.centroid.x;
        const dy = nb.centroid.y - cell.centroid.y;
        const dz = nb.centroid.z - cell.centroid.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 1e-18) continue;

        const w = 1.0 / d2;
        const du = vNb.x - v0.x;
        const dv = vNb.y - v0.y;
        const dw = vNb.z - v0.z;

        sxx += w * dx * dx; sxy += w * dx * dy; sxz += w * dx * dz;
        syy += w * dy * dy; syz += w * dy * dz; szz += w * dz * dz;

        bxu += w * dx * du; byu += w * dy * du; bzu += w * dz * du;
        bxv += w * dx * dv; byv += w * dy * dv; bzv += w * dz * dv;
        bxw += w * dx * dw; byw += w * dy * dw; bzw += w * dz * dw;
      }

      const det =
        sxx * (syy * szz - syz * syz) -
        sxy * (sxy * szz - sxz * syz) +
        sxz * (sxy * syz - sxz * syy);

      const solveComponent = (bx: number, by: number, bz: number): [number, number, number] => {
        if (Math.abs(det) < 1e-18) {
          return [
            sxx > 1e-15 ? bx / sxx : 0,
            syy > 1e-15 ? by / syy : 0,
            szz > 1e-15 ? bz / szz : 0
          ];
        }
        return [
          (bx * (syy * szz - syz * syz) - sxy * (by * szz - syz * bz) + sxz * (by * syz - syy * bz)) / det,
          (sxx * (by * szz - syz * bz) - bx * (sxy * szz - sxz * syz) + sxz * (sxy * bz - by * sxz)) / det,
          (sxx * (syy * bz - by * syz) - sxy * (sxy * bz - by * sxz) + bx * (sxy * syz - sxz * syy)) / det
        ];
      };

      const [dudx, dudy, dudz] = solveComponent(bxu, byu, bzu);
      const [dvdx, dvdy, dvdz] = solveComponent(bxv, byv, bzv);
      const [dwdx, dwdy, dwdz] = solveComponent(bxw, byw, bzw);

      return { dudx, dudy, dudz, dvdx, dvdy, dvdz, dwdx, dwdy, dwdz };
    });
  }

  public static extractStrainAndRotation(g: VelocityGradient3D | number[][]): {
    strainRateMag: number;
    vorticityMag: number;
    qCriterion: number;
    enstrophy: number;
    divergence: number;
  } {
    let dudx: number, dudy: number, dudz: number;
    let dvdx: number, dvdy: number, dvdz: number;
    let dwdx: number, dwdy: number, dwdz: number;

    if (Array.isArray(g)) {
      dudx = g[0]?.[0] ?? 0; dudy = g[0]?.[1] ?? 0; dudz = g[0]?.[2] ?? 0;
      dvdx = g[1]?.[0] ?? 0; dvdy = g[1]?.[1] ?? 0; dvdz = g[1]?.[2] ?? 0;
      dwdx = g[2]?.[0] ?? 0; dwdy = g[2]?.[1] ?? 0; dwdz = g[2]?.[2] ?? 0;
    } else {
      ({ dudx, dudy, dudz, dvdx, dvdy, dvdz, dwdx, dwdy, dwdz } = g);
    }

    const s11 = dudx;
    const s22 = dvdy;
    const s33 = dwdz;
    const s12 = 0.5 * (dudy + dvdx);
    const s13 = 0.5 * (dudz + dwdx);
    const s23 = 0.5 * (dvdz + dwdy);
    const sNormSq = 2 * (s11 * s11 + s22 * s22 + s33 * s33 + 2 * (s12 * s12 + s13 * s13 + s23 * s23));

    const w12 = 0.5 * (dudy - dvdx);
    const w13 = 0.5 * (dudz - dwdx);
    const w23 = 0.5 * (dvdz - dwdy);
    const omegaNormSq = 4 * (w12 * w12 + w13 * w13 + w23 * w23); // |Omega|^2 in 2*W_ij*W_ij convention is 2*(2*(...)) = 4*... Wait: ||W||_F^2 = 2*(w12^2+w13^2+w23^2)

    const sFrobSq = s11 * s11 + s22 * s22 + s33 * s33 + 2 * (s12 * s12 + s13 * s13 + s23 * s23);
    const wFrobSq = 2 * (w12 * w12 + w13 * w13 + w23 * w23);

    const wx = dwdy - dvdz;
    const wy = dudz - dwdx;
    const wz = dvdx - dudy;
    const omegaVecSq = wx * wx + wy * wy + wz * wz;

    return {
      strainRateMag: Math.sqrt(Math.max(0, sNormSq)),
      vorticityMag: Math.sqrt(Math.max(0, omegaNormSq)),
      qCriterion: 0.5 * (wFrobSq - sFrobSq),
      enstrophy: 0.5 * omegaVecSq,
      divergence: dudx + dvdy + dwdz
    };
  }

  public static validateTurbulenceStates(
    states: number[][],
    requiredMinimums: number[]
  ): { isValid: boolean; positivityViolationsCount: number; errors: string[] } {
    if (!states || states.length === 0) {
      return { isValid: false, positivityViolationsCount: 1, errors: ['Empty turbulence state field'] };
    }
    let violations = 0;
    const errors: string[] = [];

    for (let i = 0; i < states.length; i++) {
      const row = states[i];
      if (!row || row.length < requiredMinimums.length) {
        violations++;
        if (errors.length < 5) errors.push(`Cell ${i}: missing turbulence state components`);
        continue;
      }
      for (let c = 0; c < requiredMinimums.length; c++) {
        const val = row[c];
        if (!Number.isFinite(val) || val < requiredMinimums[c]) {
          violations++;
          if (errors.length < 5) {
            errors.push(`Cell ${i} component[${c}]=${val} below minimum ${requiredMinimums[c]}`);
          }
          break;
        }
      }
    }

    return {
      isValid: violations === 0,
      positivityViolationsCount: violations,
      errors
    };
  }

  public static computeDiagnostics(
    states: number[][] | undefined,
    velocity: Vector3D[] | undefined,
    mesh: Fvm3DMesh | undefined,
    eddyViscosityFn: (state: number[], cellIdx: number) => number,
    tkeFn: (state: number[]) => number
  ): TurbulenceDiagnosticReport {
    const n = states?.length ?? 0;
    let sumNut = 0;
    let maxNut = 0;
    let sumK = 0;
    let maxK = 0;

    if (states && n > 0) {
      for (let i = 0; i < n; i++) {
        const nut = Math.max(0, eddyViscosityFn(states[i], i));
        const k = Math.max(0, tkeFn(states[i]));
        sumNut += nut;
        sumK += k;
        if (nut > maxNut) maxNut = nut;
        if (k > maxK) maxK = k;
      }
    }

    const meanNut = n > 0 ? sumNut / n : 0;
    const meanK = n > 0 ? sumK / n : 0;

    let maxQCriterion = 0;
    let maxEnstrophy = 0;
    let maxVorticityMag = 0;
    let coherentCores = 0;
    let maxYPlus = 0;
    let sumYPlus = 0;
    let yPlusCount = 0;

    let minSepX = Infinity;
    let maxSepX = -Infinity;
    let reversedCount = 0;

    if (mesh && velocity && velocity.length === mesh.cells.length) {
      const grads = this.computeVelocityGradients(mesh, velocity);
      const qValues: number[] = [];

      const yMin = mesh.boundingBox?.min?.y ?? 0;
      const defaultNu = 1.5e-5;

      for (let i = 0; i < mesh.cells.length; i++) {
        const cell = mesh.cells[i];
        const vel = velocity[i];
        const t = this.extractStrainAndRotation(grads[i]);
        qValues.push(t.qCriterion);
        if (t.qCriterion > maxQCriterion) maxQCriterion = t.qCriterion;
        if (t.enstrophy > maxEnstrophy) maxEnstrophy = t.enstrophy;
        if (t.vorticityMag > maxVorticityMag) maxVorticityMag = t.vorticityMag;

        if (vel.x < -1e-6) {
          reversedCount++;
          const halfDx = cell.dx ? 0.5 * cell.dx : 0.02;
          if (cell.centroid.x - halfDx < minSepX) minSepX = cell.centroid.x - halfDx;
          if (cell.centroid.x + halfDx > maxSepX) maxSepX = cell.centroid.x + halfDx;
        }

        const wallDist = Math.max(1e-5, cell.centroid.y - yMin);
        const nut = states && states[i] ? eddyViscosityFn(states[i], i) : defaultNu;
        const nuEff = Math.max(defaultNu, nut * 0.05);
        const uTau = Math.sqrt(Math.max(1e-8, nuEff * Math.max(t.strainRateMag, 1.0)));
        const yPlus = (uTau * wallDist) / defaultNu;
        if (wallDist < 0.05) {
          sumYPlus += yPlus;
          yPlusCount++;
          if (yPlus > maxYPlus) maxYPlus = yPlus;
        }
      }

      if (maxQCriterion > 1.0) {
        const coreThreshold = maxQCriterion * 0.2;
        for (const q of qValues) {
          if (q >= coreThreshold) coherentCores++;
        }
      }
    }

    const separationDetected = reversedCount > 0;
    const meanYPlus = yPlusCount > 0 ? sumYPlus / yPlusCount : 0;

    return {
      status: n > 0 ? 'OK' : 'NO_STATE',
      iterations: n > 0 ? 1 : 0,
      meanK,
      maxK,
      meanNut,
      maxNut,
      maxYPlus,
      meanYPlus,
      vortexMetrics: {
        recirculationLengthM: separationDetected ? Math.max(0, maxSepX - minSepX) : 0,
        separationLocationX: separationDetected ? minSepX : 0,
        separationDetected,
        maxQCriterion,
        coherentVortexCoresCount: coherentCores,
        maxEnstrophy,
        maxVorticityMagnitude: maxVorticityMag
      }
    };
  }
}
