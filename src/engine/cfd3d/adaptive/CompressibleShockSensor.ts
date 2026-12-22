/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * G1-B6: Compressible Shock Sensor
 *
 * Provides automated detection of shock waves and strong pressure gradients
 * in compressible flows using local field analysis (Mach, Pressure Gradients).
 */

import { FvmMesh3D } from '../Fvm3DTypes';
import { FluidPhysicalProperties, ShockSensorReport } from './AdaptiveCFDTypes';

export class CompressibleShockSensor {
  /**
   * Detects shocks by analyzing local flow gradients.
   */
  public static detectShocks(
    mesh: FvmMesh3D,
    u: number[],
    v: number[],
    w: number[],
    p: number[],
    fluid: FluidPhysicalProperties
  ): ShockSensorReport {
    const numCells = mesh.cells.length;
    let maxGradP = 0;
    let maxMach = 0;
    let maxDucrosSensor = 0;
    let shockCellCount = 0;

    const gamma = fluid.specificHeatRatioGamma || 1.4;
    const R = fluid.specificGasConstantR || 287.05;
    const T_ref = fluid.referenceTemperatureK || 300.0;
    const soundSpeedRef = Math.sqrt(gamma * R * T_ref);

    for (let i = 0; i < numCells; i++) {
      const cell = mesh.cells[i];
      const velMag = Math.hypot(u[i] ?? 0, v[i] ?? 0, w[i] ?? 0);
      const localMach = velMag / soundSpeedRef;

      if (localMach > maxMach) maxMach = localMach;

      let localMaxDiffP = 0;
      let a00 = 0, a01 = 0, a02 = 0, a11 = 0, a12 = 0, a22 = 0;
      const bu = [0, 0, 0];
      const bv = [0, 0, 0];
      const bw = [0, 0, 0];

      const seenNeighbors = new Set<number>();
      for (const nId of cell.neighborCellIds) {
        if (nId >= 0 && nId < numCells && nId !== i && !seenNeighbors.has(nId)) {
          seenNeighbors.add(nId);
          const diffP = Math.abs((p[i] ?? 0) - (p[nId] ?? 0));
          if (diffP > localMaxDiffP) localMaxDiffP = diffP;

          const nCell = mesh.cells[nId];
          if (cell.centroid && nCell?.centroid) {
            const dx = nCell.centroid.x - cell.centroid.x;
            const dy = nCell.centroid.y - cell.centroid.y;
            const dz = nCell.centroid.z - cell.centroid.z;
            const distSq = dx * dx + dy * dy + dz * dz;
            if (distSq > 1e-24) {
              const weight = 1.0 / distSq;
              a00 += weight * dx * dx;
              a01 += weight * dx * dy;
              a02 += weight * dx * dz;
              a11 += weight * dy * dy;
              a12 += weight * dy * dz;
              a22 += weight * dz * dz;

              const du = (u[nId] ?? 0) - (u[i] ?? 0);
              const dv = (v[nId] ?? 0) - (v[i] ?? 0);
              const dw = (w[nId] ?? 0) - (w[i] ?? 0);

              bu[0] += weight * dx * du; bu[1] += weight * dy * du; bu[2] += weight * dz * du;
              bv[0] += weight * dx * dv; bv[1] += weight * dy * dv; bv[2] += weight * dz * dv;
              bw[0] += weight * dx * dw; bw[1] += weight * dy * dw; bw[2] += weight * dz * dw;
            }
          }
        }
      }

      if (localMaxDiffP > maxGradP) maxGradP = localMaxDiffP;

      if (seenNeighbors.size > 0) {
        const gradU = this.solveLeastSquares3x3(a00, a01, a02, a11, a12, a22, bu);
        const gradV = this.solveLeastSquares3x3(a00, a01, a02, a11, a12, a22, bv);
        const gradW = this.solveLeastSquares3x3(a00, a01, a02, a11, a12, a22, bw);

        const div = gradU[0] + gradV[1] + gradW[2];
        const wx = gradW[1] - gradV[2];
        const wy = gradU[2] - gradW[0];
        const wz = gradV[0] - gradU[1];
        const divSq = div * div;
        const curlSq = wx * wx + wy * wy + wz * wz;

        if (divSq > 0 || curlSq > 0) {
          const ducros = divSq / (divSq + curlSq + 1e-12);
          if (ducros > maxDucrosSensor) maxDucrosSensor = ducros;
        }
      }

      // Detection threshold: Mach > 0.95 AND significant pressure gradient
      if (localMach > 0.95 && localMaxDiffP > 1000.0) {
        shockCellCount++;
      }
    }

    return {
      maxDucrosSensor,
      maxPressureGradient: maxGradP,
      shockDetected: shockCellCount > 0,
      shockFrontCellCount: shockCellCount,
      highestLocalMach: maxMach
    };
  }

  private static solveLeastSquares3x3(
    a00: number,
    a01: number,
    a02: number,
    a11: number,
    a12: number,
    a22: number,
    rhs: readonly [number, number, number] | number[]
  ): [number, number, number] {
    const scale = Math.max(a00, a11, a22, 1.0);
    const eps = scale * 1e-12;
    // Regularized Gauss elimination so lower-dimensional meshes still resolve active axes cleanly
    const M = [
      [a00 + (a00 < eps ? eps : 0), a01, a02, rhs[0]],
      [a01, a11 + (a11 < eps ? eps : 0), a12, rhs[1]],
      [a02, a12, a22 + (a22 < eps ? eps : 0), rhs[2]]
    ];

    for (let col = 0; col < 3; col++) {
      let pivotRow = col;
      for (let r = col + 1; r < 3; r++) {
        if (Math.abs(M[r][col]) > Math.abs(M[pivotRow][col])) pivotRow = r;
      }
      if (pivotRow !== col) {
        const tmp = M[col];
        M[col] = M[pivotRow];
        M[pivotRow] = tmp;
      }
      const pivot = M[col][col];
      if (Math.abs(pivot) < 1e-18) continue;
      for (let r = col + 1; r < 3; r++) {
        const factor = M[r][col] / pivot;
        for (let c = col; c < 4; c++) {
          M[r][c] -= factor * M[col][c];
        }
      }
    }

    const x = [0, 0, 0];
    for (let r = 2; r >= 0; r--) {
      const diag = M[r][r];
      if (Math.abs(diag) < 1e-18) {
        x[r] = 0;
        continue;
      }
      let s = M[r][3];
      for (let c = r + 1; c < 3; c++) s -= M[r][c] * x[c];
      x[r] = s / diag;
    }
    return [x[0], x[1], x[2]];
  }
}
