/**
 * PATCH-SECP-073.3: Structural Analysis Engine
 * Directs end-to-end FEA solvers to analyze displacement, stress, and strain fields.
 */

import { FEAMesh, BoundaryCondition, LoadDefinition, StructuralAnalysisResults, NodeResults } from './StructuralPhysicsTypes';
import { GlobalAssemblyEngine } from './GlobalAssemblyEngine';
import { LinearSolverAbstraction } from './LinearSolverAbstraction';
import { StrainAnalysisEngine } from './StrainAnalysisEngine';
import { StressRecoveryEngine } from './StressRecoveryEngine';
import { VonMisesEvaluationEngine } from './VonMisesEvaluationEngine';
import { FailureCriteriaEngine } from './FailureCriteriaEngine';

export class StructuralAnalysisEngine {
  public static runFEA(
    partId: string,
    mesh: FEAMesh,
    bcs: BoundaryCondition[],
    loads: LoadDefinition[]
  ): StructuralAnalysisResults {
    // 1. Assemble unconstrained and constrained systems
    const unconstrained = GlobalAssemblyEngine.assembleSystemWithoutBoundaryPenalty(mesh, loads);
    const { K, F, dofsPerNode } = GlobalAssemblyEngine.assembleSystem(mesh, bcs, loads);

    // 2. Solve linear equations for nodal displacement field via abstraction layer
    const globalDisplacements = LinearSolverAbstraction.solve(K, F);

    // Compute constrained residual norm r = ||K * u - F||_2 and relative residual on free/full system
    let residualNormSq = 0;
    let rhsNormSq = 0;
    for (let i = 0; i < K.getSize(); i++) {
      let ku_i = 0;
      for (let j = 0; j < K.getSize(); j++) {
        const kij = K.get(i, j);
        if (kij !== 0) {
          ku_i += kij * (globalDisplacements[j] || 0);
        }
      }
      const ri = ku_i - (F[i] || 0);
      residualNormSq += ri * ri;
      rhsNormSq += (F[i] || 0) * (F[i] || 0);
    }
    const residualNorm = Math.sqrt(residualNormSq);
    const rhsNorm = Math.sqrt(rhsNormSq) || 1.0;
    const relativeLinearResidual = residualNorm / rhsNorm;

    // Compute internal forces from unconstrained stiffness: F_int = K_unconstrained * u
    const totalDofs = unconstrained.K.getSize();
    const internalForces = new Array(totalDofs).fill(0);
    for (let i = 0; i < totalDofs; i++) {
      let sum = 0;
      for (let j = 0; j < totalDofs; j++) {
        const kij = unconstrained.K.get(i, j);
        if (kij !== 0) {
          sum += kij * (globalDisplacements[j] || 0);
        }
      }
      internalForces[i] = sum;
    }

    // Reaction forces: R = F_int - F_applied
    const reactions: { nodeId: number; fx: number; fy: number; fz: number }[] = [];
    let totalRx = 0, totalRy = 0, totalRz = 0;
    let totalFx = 0, totalFy = 0, totalFz = 0;

    // Track total applied load from load definitions
    loads.forEach(l => {
      totalFx += l.forceVector?.x || 0;
      totalFy += l.forceVector?.y || 0;
      totalFz += l.forceVector?.z || 0;
    });

    const nodeResults: NodeResults[] = [];
    let maxDisplacement = 0;
    let maxStress = 0;

    // 3. Post-process to recover results across connected elements
    mesh.nodes.forEach((node, idx) => {
      const u_x = globalDisplacements[idx * dofsPerNode + 0] || 0;
      const u_y = dofsPerNode >= 2 ? (globalDisplacements[idx * dofsPerNode + 1] || 0) : 0;
      const u_z = dofsPerNode >= 3 ? (globalDisplacements[idx * dofsPerNode + 2] || 0) : 0;

      const dispMag = Math.sqrt(u_x * u_x + u_y * u_y + u_z * u_z);
      if (dispMag > maxDisplacement) maxDisplacement = dispMag;

      // Extract nodal reactions
      const rx = internalForces[idx * dofsPerNode + 0] - (unconstrained.F[idx * dofsPerNode + 0] || 0);
      const ry = dofsPerNode >= 2 ? (internalForces[idx * dofsPerNode + 1] - (unconstrained.F[idx * dofsPerNode + 1] || 0)) : 0;
      const rz = dofsPerNode >= 3 ? (internalForces[idx * dofsPerNode + 2] - (unconstrained.F[idx * dofsPerNode + 2] || 0)) : 0;

      const isConstrained = bcs.some(bc => bc.nodeId === node.id && bc.constrainedDOFs.some(Boolean));
      if (isConstrained) {
        reactions.push({ nodeId: node.id, fx: rx, fy: ry, fz: rz });
        totalRx += rx;
        totalRy += ry;
        totalRz += rz;
      }

      let strainXX = 0, strainYY = 0, strainZZ = 0, strainXY = 0, strainYZ = 0, strainXZ = 0;
      let stressXX = 0, stressYY = 0, stressZZ = 0, stressXY = 0, stressYZ = 0, stressXZ = 0;
      let vonMises = 0;
      const connectedElems = mesh.elements.filter(e => e.nodeIds.includes(node.id));
      const primaryMat = connectedElems[0]?.materialId || mesh.elements[0]?.materialId || 'MAT-STEEL';

      if (connectedElems.length > 0) {
        let sumEpsXX = 0, sumEpsYY = 0, sumEpsZZ = 0, sumEpsXY = 0, sumEpsYZ = 0, sumEpsXZ = 0;
        let sumSigXX = 0, sumSigYY = 0, sumSigZZ = 0, sumSigXY = 0, sumSigYZ = 0, sumSigXZ = 0;

        for (const el of connectedElems) {
          const matId = el.materialId || primaryMat;
          if (el.type === 'BAR_1D') {
            const eps1d = StrainAnalysisEngine.calculate1DStrain(idx, globalDisplacements, mesh);
            const sig1d = StressRecoveryEngine.calculate1DStress(eps1d, matId);
            sumEpsXX += eps1d;
            sumSigXX += sig1d;
          } else if (el.type === 'QUAD_2D') {
            const eps = StrainAnalysisEngine.calculate2DQuadStrain(el, globalDisplacements, mesh, 0, 0, dofsPerNode);
            const sig = StressRecoveryEngine.calculate2DQuadStress(eps, matId);
            sumEpsXX += eps.xx; sumEpsYY += eps.yy; sumEpsXY += eps.xy;
            sumSigXX += sig.xx; sumSigYY += sig.yy; sumSigXY += sig.xy;
          } else if (el.type === 'TRI_2D') {
            const eps = StrainAnalysisEngine.calculate2DTriStrain(el, globalDisplacements, mesh, dofsPerNode);
            const sig = StressRecoveryEngine.calculate2DTriStress(eps, matId);
            sumEpsXX += eps.xx; sumEpsYY += eps.yy; sumEpsXY += eps.xy;
            sumSigXX += sig.xx; sumSigYY += sig.yy; sumSigXY += sig.xy;
          } else if (el.type === 'HEX_3D') {
            const eps = StrainAnalysisEngine.calculate3DHexStrain(el, globalDisplacements, mesh, 0, 0, 0, dofsPerNode);
            const sig = StressRecoveryEngine.calculate3DStress(eps, matId);
            sumEpsXX += eps.xx; sumEpsYY += eps.yy; sumEpsZZ += eps.zz;
            sumEpsXY += eps.xy; sumEpsYZ += eps.yz; sumEpsXZ += eps.xz;
            sumSigXX += sig.xx; sumSigYY += sig.yy; sumSigZZ += sig.zz;
            sumSigXY += sig.xy; sumSigYZ += sig.yz; sumSigXZ += sig.xz;
          } else if (el.type === 'TET_3D') {
            const eps = StrainAnalysisEngine.calculate3DTetStrain(el, globalDisplacements, mesh, dofsPerNode);
            const sig = StressRecoveryEngine.calculate3DStress(eps, matId);
            sumEpsXX += eps.xx; sumEpsYY += eps.yy; sumEpsZZ += eps.zz;
            sumEpsXY += eps.xy; sumEpsYZ += eps.yz; sumEpsXZ += eps.xz;
            sumSigXX += sig.xx; sumSigYY += sig.yy; sumSigZZ += sig.zz;
            sumSigXY += sig.xy; sumSigYZ += sig.yz; sumSigXZ += sig.xz;
          }
        }

        const count = connectedElems.length;
        strainXX = sumEpsXX / count; strainYY = sumEpsYY / count; strainZZ = sumEpsZZ / count;
        strainXY = sumEpsXY / count; strainYZ = sumEpsYZ / count; strainXZ = sumEpsXZ / count;
        stressXX = sumSigXX / count; stressYY = sumSigYY / count; stressZZ = sumSigZZ / count;
        stressXY = sumSigXY / count; stressYZ = sumSigYZ / count; stressXZ = sumSigXZ / count;
        vonMises = VonMisesEvaluationEngine.evaluateVonMises(stressXX, stressYY, stressXY, stressZZ, stressYZ, stressXZ);
      }

      const stressValue = vonMises > 0 ? vonMises : Math.abs(stressXX);
      if (stressValue > maxStress) maxStress = stressValue;

      const safetyFactor = FailureCriteriaEngine.calculateSafetyFactor(vonMises, primaryMat);

      nodeResults.push({
        nodeId: node.id,
        displacement: { x: u_x, y: u_y, z: u_z },
        strain: { xx: strainXX, yy: strainYY, zz: strainZZ, xy: strainXY, yz: strainYZ, xz: strainXZ },
        stress: { xx: stressXX, yy: stressYY, zz: stressZZ, xy: stressXY, yz: stressYZ, xz: stressXZ },
        vonMises,
        safetyFactor,
        reactionForce: { x: rx, y: ry, z: rz }
      });
    });

    const isYieldExceeded = FailureCriteriaEngine.isYieldExceeded(maxStress, mesh.elements[0]?.materialId || 'MAT-STEEL');

    // Equilibrium error: |F_applied + R| / max(|F_applied|, 1.0)
    const netFx = totalFx + totalRx;
    const netFy = totalFy + totalRy;
    const netFz = totalFz + totalRz;
    const netForceMag = Math.sqrt(netFx * netFx + netFy * netFy + netFz * netFz);
    const appliedMag = Math.sqrt(totalFx * totalFx + totalFy * totalFy + totalFz * totalFz) || 1.0;
    const equilibriumError = netForceMag / appliedMag;

    const allFinite = globalDisplacements.every(Number.isFinite) && Number.isFinite(residualNorm);
    const converged = allFinite && relativeLinearResidual < 1e-6;

    return {
      partId,
      nodes: nodeResults,
      maxDisplacement,
      maxStress,
      yieldExceeded: isYieldExceeded,
      converged,
      residualNorm,
      reactions,
      totalReaction: { fx: totalRx, fy: totalRy, fz: totalRz },
      totalAppliedLoad: { fx: totalFx, fy: totalFy, fz: totalFz },
      equilibriumError
    };
  }
}
