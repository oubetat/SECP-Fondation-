import {
  Spatial3DEntity,
  Production3DConstraint,
  Production3DSolverResult,
  Production3DSolverOptions,
  SystemConstraintState,
  Production3DDOFReport
} from './Production3DGCSTypes';
import { SpatialConstraintSystem } from './SpatialConstraintSystem';
import { SpatialConstraintEvaluator } from './SpatialConstraintEvaluator';
import { SpatialJacobianEngine } from './SpatialJacobianEngine';
import { OverConstraintDetector } from './OverConstraintDetector';
import { DOF3DEngine } from './DOF3DEngine';
import * as crypto from 'crypto';

function isEntityFixed(ent: Spatial3DEntity): boolean {
  if (ent.isFixed === true) return true;
  const data = ent.geometry?.data as unknown as Record<string, unknown> | undefined;
  return Boolean(data && (data.isFixed === true || data.isGrounded === true));
}

function validateSolverInputs(entities: Record<string, Spatial3DEntity>): string | null {
  const checkVec = (
    id: string,
    label: string,
    v: { x: number; y: number; z: number } | undefined,
    requireNonZero: boolean
  ): string | null => {
    if (!v || !Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) {
      return `[GCS_NON_FINITE_VECTOR] Entity ${id} has non-finite ${label}`;
    }
    if (requireNonZero && Math.hypot(v.x, v.y, v.z) < 1e-12) {
      return `[GCS_DEGENERATE_VECTOR] Entity ${id} has zero-length ${label}`;
    }
    return null;
  };

  for (const [id, ent] of Object.entries(entities)) {
    const g = ent.geometry;
    if (!g || !g.data) return `[GCS_INVALID_GEOMETRY] Entity ${id} missing geometry.data`;
    const d = g.data as unknown as Record<string, any>;
    switch (g.type) {
      case 'POINT_3D':
      case 'DATUM_POINT': {
        const err = checkVec(id, 'position', { x: d.x, y: d.y, z: d.z }, false);
        if (err) return err;
        break;
      }
      case 'LINE_3D':
      case 'AXIS_3D':
      case 'DATUM_AXIS': {
        const errO = checkVec(id, 'origin', d.origin, false);
        if (errO) return errO;
        const errD = checkVec(id, 'direction', d.direction, true);
        if (errD) return errD;
        break;
      }
      case 'PLANE':
      case 'DATUM_PLANE': {
        const errO = checkVec(id, 'origin', d.origin, false);
        if (errO) return errO;
        const errN = checkVec(id, 'normal', d.normal, true);
        if (errN) return errN;
        break;
      }
      case 'CIRCLE_3D':
      case 'ARC_3D': {
        const errC = checkVec(id, 'center', d.center, false);
        if (errC) return errC;
        const errN = checkVec(id, 'normal', d.normal, true);
        if (errN) return errN;
        if (!Number.isFinite(d.radius) || d.radius <= 0) return `[GCS_INVALID_GEOMETRY] Entity ${id} invalid radius`;
        break;
      }
      case 'SPHERE': {
        const errC = checkVec(id, 'center', d.center, false);
        if (errC) return errC;
        if (!Number.isFinite(d.radius) || d.radius <= 0) return `[GCS_INVALID_GEOMETRY] Entity ${id} invalid radius`;
        break;
      }
      case 'CYLINDER': {
        const errO = checkVec(id, 'origin', d.origin, false);
        if (errO) return errO;
        const errD = checkVec(id, 'axisDirection', d.axisDirection, true);
        if (errD) return errD;
        if (!Number.isFinite(d.radius) || d.radius <= 0) return `[GCS_INVALID_GEOMETRY] Entity ${id} invalid radius`;
        break;
      }
      case 'ASSEMBLY_COMPONENT':
      case 'RIGID_BODY': {
        const errP = checkVec(id, 'position', d.position, false);
        if (errP) return errP;
        const errR = checkVec(id, 'rotationEulerRad', d.rotationEulerRad ?? d.orientationEulerRad ?? { x: 0, y: 0, z: 0 }, false);
        if (errR) return errR;
        break;
      }
    }
  }
  return null;
}

function getEntityParamIndices(
  entities: Record<string, Spatial3DEntity>
): { fixedIndices: Set<number>; entityRanges: Map<string, { start: number; count: number; isFixed: boolean }> } {
  const fixedIndices = new Set<number>();
  const entityRanges = new Map<string, { start: number; count: number; isFixed: boolean }>();
  const sortedIds = Object.keys(entities).sort();
  let cursor = 0;

  for (const id of sortedIds) {
    const ent = entities[id];
    const fixed = isEntityFixed(ent);
    let count = 3;
    switch (ent.geometry.type) {
      case 'POINT_3D':
      case 'DATUM_POINT':
        count = 3;
        break;
      case 'LINE_3D':
      case 'PLANE':
      case 'DATUM_PLANE':
      case 'AXIS_3D':
      case 'DATUM_AXIS':
      case 'COORDINATE_SYSTEM':
      case 'RIGID_BODY':
      case 'ASSEMBLY_COMPONENT':
        count = 6;
        break;
      case 'CIRCLE_3D':
      case 'CYLINDER':
        count = 7;
        break;
      case 'ARC_3D':
        count = 8;
        break;
      case 'SPHERE':
        count = 4;
        break;
    }
    entityRanges.set(id, { start: cursor, count, isFixed: fixed });
    if (fixed) {
      for (let k = 0; k < count; k++) {
        fixedIndices.add(cursor + k);
      }
    }
    cursor += count;
  }

  return { fixedIndices, entityRanges };
}

function maskFixedJacobianColumns(J: number[][], fixedIndices: Set<number>): number[][] {
  if (J.length === 0 || fixedIndices.size === 0) return J;
  return J.map(row => row.map((val, colIdx) => (fixedIndices.has(colIdx) ? 0 : val)));
}

function normalizeSolvedDirections(
  entities: Record<string, Spatial3DEntity>,
  originals: Record<string, Spatial3DEntity>
): Record<string, Spatial3DEntity> {
  const out: Record<string, Spatial3DEntity> = {};
  for (const [id, ent] of Object.entries(entities)) {
    const orig = originals[id];
    if (orig && isEntityFixed(orig)) {
      out[id] = orig;
      continue;
    }
    const g = ent.geometry;
    const normVec = (v: { x: number; y: number; z: number }) => {
      const len = Math.hypot(v.x, v.y, v.z);
      if (!Number.isFinite(len) || len <= 1e-12) {
        throw new Error(`[GCS_DEGENERATE_VECTOR] Solved entity ${id} collapsed to zero/non-finite vector`);
      }
      return { x: v.x / len, y: v.y / len, z: v.z / len };
    };
    if (g.type === 'LINE_3D' || g.type === 'AXIS_3D' || g.type === 'DATUM_AXIS') {
      out[id] = {
        ...ent,
        geometry: {
          type: g.type,
          data: { ...g.data, direction: normVec(g.data.direction) }
        } as any
      };
    } else if (g.type === 'PLANE' || g.type === 'DATUM_PLANE') {
      out[id] = {
        ...ent,
        geometry: {
          type: g.type,
          data: { ...g.data, normal: normVec(g.data.normal) }
        } as any
      };
    } else {
      out[id] = ent;
    }
  }
  return out;
}

export class NonlinearSpatialSolver {
  public static solve(
    entities: Record<string, Spatial3DEntity>,
    constraints: readonly Production3DConstraint[],
    options: Production3DSolverOptions = {}
  ): Production3DSolverResult {
    const startTime = performance.now();
    const tolerance = options.tolerance ?? 1e-6;
    const maxIterations = options.maxIterations ?? 120;
    const drivingConstraints = constraints.filter(c => c.driving);

    const inputError = validateSolverInputs(entities);
    if (inputError) {
      const state: SystemConstraintState = 'NON_CONVERGED';
      return {
        success: false,
        converged: false,
        state,
        entities,
        iterations: 0,
        residualNorm: NaN,
        maxResidualComponent: NaN,
        dofReport: {
          initialDOF: 0,
          totalEquations: 0,
          independentConstraintRank: 0,
          redundantConstraintCount: 0,
          remainingDOF: 0,
          status: state,
          entityBreakdown: []
        },
        jacobianConditionNumber: Infinity,
        jacobianRank: 0,
        independentConstraints: [],
        redundantConstraints: [],
        conflictingConstraints: [],
        solveTimeMs: performance.now() - startTime,
        diagnostics: [inputError],
        evidenceSignature: 'EVIDENCE-3D-INVALID-INPUT'
      };
    }

    const system = new SpatialConstraintSystem(entities);
    const { fixedIndices } = getEntityParamIndices(entities);

    const preAnalysis = OverConstraintDetector.analyze(entities, drivingConstraints, { tolerance });
    const hasPreDirectConflict = preAnalysis.minimalConflictSets.some(
      c => c.conflictId.startsWith('CONFLICT-DIST-') || c.conflictId.startsWith('CONFLICT-ANG-')
    );

    let x = system.getVector();
    let evalCurrent = SpatialConstraintEvaluator.evaluate(system, drivingConstraints);
    let iterations = 0;
    let lambda = options.dampingFactor ?? 1e-3;
    const n = system.getDimension();
    const m = evalCurrent.residualVector.length;

    if (!hasPreDirectConflict && m > 0 && n > 0 && evalCurrent.maxResidual > tolerance) {
      while (iterations < maxIterations && evalCurrent.maxResidual > tolerance) {
        iterations++;
        const jac = SpatialJacobianEngine.compute(system, drivingConstraints);
        const J = maskFixedJacobianColumns(jac.matrix, fixedIndices);
        const r = evalCurrent.residualVector;

        let stepAccepted = false;
        const currentNorm = evalCurrent.residualNorm;

        for (let attempt = 0; attempt < 6; attempt++) {
          const deltaRaw = SpatialJacobianEngine.solveLevenbergMarquardtStep(J, r, lambda);
          const delta = deltaRaw.map((d, idx) => (fixedIndices.has(idx) || !Number.isFinite(d) ? 0 : d));
          const xCandidate = x.map((val, idx) => val + delta[idx]);
          system.updateFromVector(xCandidate);
          try {
            const evalCandidate = SpatialConstraintEvaluator.evaluate(system, drivingConstraints);
            if (Number.isFinite(evalCandidate.residualNorm) && evalCandidate.residualNorm < currentNorm - 1e-15) {
              x = xCandidate;
              evalCurrent = evalCandidate;
              lambda = Math.max(1e-8, lambda * 0.2);
              stepAccepted = true;
              break;
            }
          } catch {
            // reject degenerate step
          }
          lambda = Math.min(1e6, lambda * 5);
        }

        if (!stepAccepted) {
          const deltaRaw = SpatialJacobianEngine.solveLevenbergMarquardtStep(J, r, Math.max(lambda, 1e-4));
          const delta = deltaRaw.map((d, idx) => (fixedIndices.has(idx) || !Number.isFinite(d) ? 0 : d));
          let alpha = 1.0;
          while (alpha >= 1e-4) {
            const xCandidate = x.map((val, idx) => val + alpha * delta[idx]);
            system.updateFromVector(xCandidate);
            try {
              const evalCandidate = SpatialConstraintEvaluator.evaluate(system, drivingConstraints);
              if (Number.isFinite(evalCandidate.residualNorm) && evalCandidate.residualNorm < currentNorm - 1e-15) {
                x = xCandidate;
                evalCurrent = evalCandidate;
                stepAccepted = true;
                break;
              }
            } catch {
              // keep shrinking step
            }
            alpha *= 0.5;
          }
          if (!stepAccepted) {
            system.updateFromVector(x);
            break;
          }
        }
      }
    }

    const reconstructedRaw = system.reconstructEntities();
    const solvedEntities = normalizeSolvedDirections(reconstructedRaw, entities);
    const solvedSystem = new SpatialConstraintSystem(solvedEntities);
    const finalEval = SpatialConstraintEvaluator.evaluate(solvedSystem, drivingConstraints);
    const finalJac = SpatialJacobianEngine.compute(solvedSystem, drivingConstraints);
    const maskedFinalJ = maskFixedJacobianColumns(finalJac.matrix, fixedIndices);
    const finalCond = SpatialJacobianEngine.analyzeConditioning(maskedFinalJ);

    const postAnalysis = OverConstraintDetector.analyze(solvedEntities, drivingConstraints, { tolerance });
    const hasConflicts = postAnalysis.hasConflicts;
    const converged = !hasConflicts && finalEval.maxResidual <= tolerance;

    let initialDOF = 0;
    const entityBreakdown: {
      entityId: string;
      entityType: Spatial3DEntity['type'];
      initialDOF: number;
      constrainedDOF: number;
      remainingDOF: number;
    }[] = [];

    for (const ent of Object.values(solvedEntities)) {
      const fixed = isEntityFixed(ent);
      const entDof = DOF3DEngine.getEntityTheoreticalDOF(ent.type, fixed);
      initialDOF += entDof;
      entityBreakdown.push({
        entityId: ent.id,
        entityType: ent.type,
        initialDOF: entDof,
        constrainedDOF: 0,
        remainingDOF: entDof
      });
    }

    const redundantIds = new Set(postAnalysis.redundancies.map(r => r.constraintId));
    const conflictingIds = new Set(postAnalysis.minimalConflictSets.flatMap(mcs => mcs.conflictingConstraintIds));

    // Strict Jacobian SVD rank: zero artificial overrides
    const independentRank = Math.min(initialDOF, finalCond.rank);
    const remainingDOF = Math.max(0, initialDOF - independentRank);

    let toAssign = independentRank;
    for (const item of entityBreakdown) {
      if (item.initialDOF === 0 || toAssign <= 0) continue;
      const take = Math.min(item.initialDOF, toAssign);
      (item as { constrainedDOF: number }).constrainedDOF = take;
      (item as { remainingDOF: number }).remainingDOF = item.initialDOF - take;
      toAssign -= take;
    }

    let state: SystemConstraintState;
    if (hasConflicts) {
      state = 'CONFLICT';
    } else if (postAnalysis.redundancies.length > 0) {
      state = 'OVER_CONSTRAINED';
    } else if (converged) {
      state = remainingDOF === 0 ? 'FULLY_CONSTRAINED' : 'UNDER_CONSTRAINED';
    } else {
      state = 'NON_CONVERGED';
    }

    const dofReport: Production3DDOFReport = {
      initialDOF,
      totalEquations: finalEval.residualVector.length,
      independentConstraintRank: independentRank,
      redundantConstraintCount: postAnalysis.redundancies.length,
      remainingDOF,
      status: state,
      entityBreakdown
    };

    const rawEvidence = JSON.stringify({
      residual: finalEval.residualNorm,
      converged,
      state,
      remainingDOF,
      entityCount: Object.keys(solvedEntities).length
    });
    const evidenceSignature = `EVIDENCE-3D-${crypto
      .createHash('sha256')
      .update(rawEvidence)
      .digest('hex')
      .substring(0, 16)
      .toUpperCase()}`;

    const diagnostics = [
      ...postAnalysis.diagnostics,
      ...(converged
        ? []
        : [
            `Solver Status ${state}: Max residual ${finalEval.maxResidual.toExponential(4)} exceeds tolerance ${tolerance.toExponential(4)}`
          ])
    ];

    const independentConstraints = drivingConstraints
      .filter(c => !redundantIds.has(c.constraintId) && !conflictingIds.has(c.constraintId))
      .map(c => c.constraintId);

    const solveTimeMs = performance.now() - startTime;

    return {
      success: converged,
      converged,
      state,
      entities: solvedEntities,
      iterations,
      residualNorm: finalEval.residualNorm,
      maxResidualComponent: finalEval.maxResidual,
      dofReport,
      jacobianConditionNumber: finalCond.conditionNumber,
      jacobianRank: independentRank,
      independentConstraints,
      redundantConstraints: postAnalysis.redundancies.map(r => ({
        constraintId: r.constraintId,
        reason: r.reason
      })),
      conflictingConstraints: postAnalysis.minimalConflictSets,
      solveTimeMs,
      diagnostics,
      evidenceSignature
    };
  }
}
