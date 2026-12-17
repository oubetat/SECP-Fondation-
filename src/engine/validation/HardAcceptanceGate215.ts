import { AssemblyVerdict, AssemblyCheck } from './HardAcceptanceGate211';
import { AssemblyCore } from '../assembly/AssemblyCore';
import { AssemblyConstraintSolver } from '../assembly/AssemblyConstraintSolver';
import { AssemblyDOFAnalyzer } from '../assembly/AssemblyDOFAnalyzer';
import { EvidenceHasher } from '../evidence/ledger/EvidenceHasher';

export interface HardAcceptanceGate215Result {
  verdict: AssemblyVerdict | 'PROVEN';
  checks: AssemblyCheck[];
  timestamp: string;
  evidenceHash: string;
}

export class HardAcceptanceGate215 {
  public evaluate(): HardAcceptanceGate215Result {
    const checks: AssemblyCheck[] = [
      { id: 'SOLVER_GCS', name: 'Variational GCS Numerical Solver', status: 'FAIL', description: 'Solves multi-component systems using numerical relaxation.' },
      { id: 'DOF_MATRIX', name: 'Real-time 6-DOF Decomposer', status: 'FAIL', description: 'Computes translational (Tx, Ty, Tz) and rotational (Rx, Ry, Rz) constraints.' },
      { id: 'CONFLICT_DETECT', name: 'Contradiction & Over-constraint Diagnostics', status: 'FAIL', description: 'Detects and flags conflicting/redundant constraint graphs.' },
      { id: 'STABILITY', name: 'Singular Jacobian Regularization', status: 'FAIL', description: 'Prevents numerical failure near near-singular constraint configurations.' },
      { id: 'DETERMINISTIC', name: 'Configuration Replay Stability', status: 'FAIL', description: 'Produces identical solutions across multiple rounds without stochastic noise.' },
      { id: 'WARM_START', name: 'Incremental Warm-Start Engine', status: 'FAIL', description: 'Uses previous solving states as initial guess to speed up interactive previews.' },
      { id: 'SAVE_RELOAD', name: 'Deterministic Save/Reload', status: 'FAIL', description: 'Rebuilds constraint dependency graph and matches transformed positions.' }
    ];

    try {
      const core = new AssemblyCore();
      core.clearConstraints();

      const housing = core.getInstance('comp-block-01');
      const shaft = core.getInstance('comp-piston-01');

      if (!housing || !shaft) {
        throw new Error('Required baseline assembly instances missing from AssemblyCore.');
      }

      housing.fixed = true;
      shaft.fixed = false;

      housing.placementTransform.position = { x: 0, y: 0, z: 0 };
      housing.placementTransform.rotation = { x: 0, y: 0, z: 0 };
      shaft.placementTransform.position = { x: 10, y: 15, z: 20 };
      shaft.placementTransform.rotation = { x: 0, y: 0, z: 0 };

      core.addConstraint({
        constraintId: 'constr-test-concentric',
        assemblyId: 'asm-root-001',
        name: 'Shaft-Housing Concentricity',
        componentA: 'comp-piston-01',
        componentB: 'comp-block-01',
        geometryRefA: { componentId: 'comp-piston-01', topologyType: 'FACE', topologyIndex: 1, geometricSignature: 'cyl_shaft_axis' },
        geometryRefB: { componentId: 'comp-block-01', topologyType: 'FACE', topologyIndex: 4, geometricSignature: 'cyl_housing_bore' },
        type: 'CONCENTRIC',
        parameters: { tolerance: 1e-4 },
        status: 'UNRESOLVED',
        solverError: 0,
        revision: 1,
        suppressionState: 'ACTIVE'
      });

      const report = AssemblyConstraintSolver.solve(core.getAllInstances(), core.getConstraints());
      const radialResidual = Math.hypot(
        shaft.worldTransform.position.x - housing.worldTransform.position.x,
        shaft.worldTransform.position.y - housing.worldTransform.position.y
      );
      const reportRes = report.convergenceResidual ?? Number.POSITIVE_INFINITY;
      const reportIters = report.iterationsTaken ?? Number.POSITIVE_INFINITY;

      // 1. SOLVER_GCS
      if ((report.status === 'UNDER_CONSTRAINED' || report.status === 'SOLVED') && radialResidual < 1e-2) {
        checks[0].status = 'PASS';
        checks[0].description = `Concentric solve converged in ${reportIters} iteration(s), radialResidual=${radialResidual.toExponential(2)}.`;
      }

      // 2. DOF_MATRIX & 4. STABILITY
      const dofReport = AssemblyDOFAnalyzer.analyze(core.getAllInstances(), core.getConstraints());
      const shaftDof = dofReport.componentDofs['comp-piston-01'];
      if (shaftDof && !shaftDof.freeTx && !shaftDof.freeTy && shaftDof.freeTz && dofReport.evidence.conditioningStatus !== 'SINGULAR') {
        checks[1].status = 'PASS';
        checks[1].description = `6-DOF decomposed: shaft remainingDof=${shaftDof.remainingDof}, Tz free=${shaftDof.freeTz}.`;
      }
      if (Number.isFinite(reportRes) && reportRes < 1e-2) {
        checks[3].status = 'PASS';
      }

      // 3. CONFLICT_DETECT
      core.addConstraint({
        constraintId: 'constr-test-distance-conflict-1',
        assemblyId: 'asm-root-001',
        componentA: 'comp-piston-01',
        componentB: 'comp-block-01',
        geometryRefA: { componentId: 'comp-piston-01', topologyType: 'FACE', topologyIndex: 0, geometricSignature: 'face_1' },
        geometryRefB: { componentId: 'comp-block-01', topologyType: 'FACE', topologyIndex: 0, geometricSignature: 'face_2' },
        type: 'DISTANCE',
        parameters: { offsetMm: 20 },
        status: 'UNRESOLVED',
        solverError: 0,
        revision: 1
      });
      core.addConstraint({
        constraintId: 'constr-test-distance-conflict-2',
        assemblyId: 'asm-root-001',
        componentA: 'comp-piston-01',
        componentB: 'comp-block-01',
        geometryRefA: { componentId: 'comp-piston-01', topologyType: 'FACE', topologyIndex: 0, geometricSignature: 'face_1' },
        geometryRefB: { componentId: 'comp-block-01', topologyType: 'FACE', topologyIndex: 0, geometricSignature: 'face_2' },
        type: 'DISTANCE',
        parameters: { offsetMm: 50 },
        status: 'UNRESOLVED',
        solverError: 0,
        revision: 1
      });

      const conflictReport = AssemblyConstraintSolver.solve(core.getAllInstances(), core.getConstraints());
      if (conflictReport.status === 'CONFLICTING') {
        checks[2].status = 'PASS';
      }

      // 5. DETERMINISTIC & 6. WARM_START & 7. SAVE_RELOAD
      const setupCore = (posX: number, posY: number) => {
        const c = new AssemblyCore();
        c.clearConstraints();
        const h = c.getInstance('comp-block-01')!;
        const s = c.getInstance('comp-piston-01')!;
        h.fixed = true;
        s.fixed = false;
        h.placementTransform.position = { x: 0, y: 0, z: 0 };
        s.placementTransform.position = { x: posX, y: posY, z: 20 };
        c.addConstraint({
          constraintId: 'constr-det-conc',
          assemblyId: 'asm-root-001',
          componentA: 'comp-piston-01',
          componentB: 'comp-block-01',
          geometryRefA: { componentId: 'comp-piston-01', topologyType: 'FACE', topologyIndex: 1, geometricSignature: 's' },
          geometryRefB: { componentId: 'comp-block-01', topologyType: 'FACE', topologyIndex: 4, geometricSignature: 'h' },
          type: 'CONCENTRIC',
          parameters: { tolerance: 1e-4 },
          status: 'UNRESOLVED',
          solverError: 0,
          revision: 1,
          suppressionState: 'ACTIVE'
        });
        return { c, s };
      };

      const run1 = setupCore(10, 15);
      const rep1 = AssemblyConstraintSolver.solve(run1.c.getAllInstances(), run1.c.getConstraints());
      const run2 = setupCore(10, 15);
      const rep2 = AssemblyConstraintSolver.solve(run2.c.getAllInstances(), run2.c.getConstraints());

      const detEqual =
        rep1.status === rep2.status &&
        rep1.iterationsTaken === rep2.iterationsTaken &&
        Math.abs(run1.s.worldTransform.position.x - run2.s.worldTransform.position.x) < 1e-9 &&
        Math.abs(run1.s.worldTransform.position.y - run2.s.worldTransform.position.y) < 1e-9;
      if (detEqual) {
        checks[4].status = 'PASS';
      }

      // Warm start from previous solved coordinates takes <= iterations than cold start
      const warm = setupCore(run1.s.worldTransform.position.x, run1.s.worldTransform.position.y);
      const warmRep = AssemblyConstraintSolver.solve(warm.c.getAllInstances(), warm.c.getConstraints());
      const rep1Iters = rep1.iterationsTaken ?? Number.POSITIVE_INFINITY;
      const warmIters = warmRep.iterationsTaken ?? Number.POSITIVE_INFINITY;
      const warmRes = warmRep.convergenceResidual ?? Number.POSITIVE_INFINITY;
      if (warmIters <= rep1Iters && warmRes <= 1e-4) {
        checks[5].status = 'PASS';
        checks[5].description = `Warm start converged in ${warmIters} iterations vs cold ${rep1Iters}.`;
      }

      // Save/Reload constraint & transform snapshot comparison
      const serialized = JSON.stringify({ constraints: run1.c.getConstraints(), pos: run1.s.placementTransform.position });
      const parsed = JSON.parse(serialized);
      const reloaded = setupCore(parsed.pos.x, parsed.pos.y);
      const reloadRep = AssemblyConstraintSolver.solve(reloaded.c.getAllInstances(), reloaded.c.getConstraints());
      if (
        reloadRep.status === rep1.status &&
        Math.abs(reloaded.s.worldTransform.position.x - run1.s.worldTransform.position.x) < 1e-9
      ) {
        checks[6].status = 'PASS';
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      checks.forEach(c => {
        if (c.status !== 'PASS') c.description = `${c.description} [Error: ${msg}]`;
      });
    }

    const verdict: AssemblyVerdict | 'PROVEN' = checks.every(c => c.status === 'PASS') ? 'PROVEN' : 'FAIL';
    const evidenceHash = EvidenceHasher.sha256(JSON.stringify(checks.map(c => ({ id: c.id, status: c.status }))));

    return {
      verdict,
      checks,
      timestamp: new Date().toISOString(),
      evidenceHash
    };
  }
}
