/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-062: RANS Momentum Equation Assembly
 */

import { CFDMesh3D } from '../../mesh/CFDMeshTypes';
import { FVMEquationCoefficients } from '../../fvm/FVMTypes';
import { RansFieldState } from './RansSolverTypes';
import { MaterialProperties } from '../laminar/LaminarSolverTypes';
import { LaminarDiscretization } from '../laminar/LaminarDiscretization';

export class RansMomentumAssembly {
  /**
   * Assembles RANS Momentum Equation using effective viscosity mu_eff = mu + mu_t.
   * Reuses LaminarDiscretization face-flux (upwind convection + centroid-distance diffusion)
   * and pressure-gradient force assembly with convention: aP * u_P + sum(aN * u_N) = b.
   */
  public static assemble(
    mesh: CFDMesh3D,
    state: RansFieldState,
    material: MaterialProperties,
    coeffs: { x: FVMEquationCoefficients[]; y: FVMEquationCoefficients[]; z: FVMEquationCoefficients[] }
  ): void {
    const rho = material.density;
    const mu = material.viscosity;
    if (!Number.isFinite(rho) || rho <= 0) {
      throw new Error(`[RANS_MOMENTUM_INVALID_DENSITY] material.density must be finite and positive, got ${rho}`);
    }
    if (!Number.isFinite(mu) || mu < 0) {
      throw new Error(`[RANS_MOMENTUM_INVALID_VISCOSITY] material.viscosity must be finite and non-negative, got ${mu}`);
    }

    const cellCentroids = mesh.cells.every(c => c.center)
      ? mesh.cells.map(c => c.center as [number, number, number])
      : undefined;

    for (const face of mesh.faces) {
      const owner = face.ownerCellId;
      const neighbor = face.neighborCellId;

      if (neighbor === null || neighbor === undefined || neighbor === -1) continue;

      const muT_owner = state.turbulentViscosity[owner];
      const muT_neighbor = state.turbulentViscosity[neighbor];
      if (!Number.isFinite(muT_owner) || muT_owner < 0 || !Number.isFinite(muT_neighbor) || muT_neighbor < 0) {
        throw new Error(
          `[RANS_MOMENTUM_INVALID_MUT] Non-finite or negative turbulentViscosity at face ${face.id} (owner=${muT_owner}, neighbor=${muT_neighbor})`
        );
      }

      // Effective dynamic viscosity: mu_eff = mu + mu_t [Pa*s]
      const muT_face = 0.5 * (muT_owner + muT_neighbor);
      const muEff = mu + muT_face;

      LaminarDiscretization.assembleFaceFlux(face, rho, muEff, state.meanVelocity, state.meanPressure, coeffs.x, 0, cellCentroids);
      LaminarDiscretization.assembleFaceFlux(face, rho, muEff, state.meanVelocity, state.meanPressure, coeffs.y, 1, cellCentroids);
      LaminarDiscretization.assembleFaceFlux(face, rho, muEff, state.meanVelocity, state.meanPressure, coeffs.z, 2, cellCentroids);

      LaminarDiscretization.assemblePressureGradient(face, state.meanPressure, coeffs.x, 0);
      LaminarDiscretization.assemblePressureGradient(face, state.meanPressure, coeffs.y, 1);
      LaminarDiscretization.assemblePressureGradient(face, state.meanPressure, coeffs.z, 2);
    }
  }
}
