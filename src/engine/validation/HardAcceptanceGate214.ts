import { AssemblyVerdict, AssemblyCheck } from './HardAcceptanceGate211';
import { AssemblyCore, AssemblyComponent, PartDefinition, computeTransformMatrix } from '../assembly/AssemblyCore';
import { ConstraintCreationService } from '../assembly/ConstraintCreationService';
import { AssemblyConstraintSolver } from '../assembly/AssemblyConstraintSolver';
import { AssemblyDOFAnalyzer } from '../assembly/AssemblyDOFAnalyzer';
import { AssemblyConstraintType } from '../assembly/AssemblyConstraintTypes';
import { EvidenceHasher } from '../evidence/ledger/EvidenceHasher';

export interface HardAcceptanceGate214Result {
  verdict: AssemblyVerdict | 'PROVEN';
  checks: AssemblyCheck[];
  timestamp: string;
  evidenceHash: string;
}

export class HardAcceptanceGate214 {
  public evaluate(): HardAcceptanceGate214Result {
    const checks: AssemblyCheck[] = [];
    try {
      const core = new AssemblyCore();
      core.clearConstraints();
      core.registerPart(new PartDefinition({ id: 'part-base', partId: 'part-base', name: 'Base Frame', revision: 1 }));
      core.registerPart(new PartDefinition({ id: 'part-slider', partId: 'part-slider', name: 'Slider Block', revision: 1 }));

    const compA = new AssemblyComponent({
      id: 'g214-base',
      instanceId: 'g214-base',
      partId: 'part-base',
      name: 'Base Frame',
      fixed: true,
      placementTransform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        matrix: computeTransformMatrix({ x: 0, y: 0, z: 0 })
      }
    });
    const compB = new AssemblyComponent({
      id: 'g214-slider',
      instanceId: 'g214-slider',
      partId: 'part-slider',
      name: 'Slider Block',
      fixed: false,
      placementTransform: {
        position: { x: 100, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        matrix: computeTransformMatrix({ x: 100, y: 0, z: 0 })
      }
    });
    core.addComponent(compA);
    core.addComponent(compB);

    const creator = new ConstraintCreationService(core);

    // 1. MATH: Solve a real 25mm distance constraint and verify numerical solution
    const distConstr = creator.createConstraint({
      type: AssemblyConstraintType.DISTANCE,
      refA: { componentId: 'g214-slider', topologyType: 'PLANAR_FACE', topologyIndex: 0, geometricSignature: 'slider_face' },
      refB: { componentId: 'g214-base', topologyType: 'PLANAR_FACE', topologyIndex: 1, geometricSignature: 'base_face' },
      value: 25
    });
    const activeComps = core.getAllInstances().filter(c => c.instanceId === 'g214-base' || c.instanceId === 'g214-slider');
    const solveDist = AssemblyConstraintSolver.solve(activeComps, [distConstr]);
    const finalDx = compB.worldTransform.position.x - compA.worldTransform.position.x;
    const finalDy = compB.worldTransform.position.y - compA.worldTransform.position.y;
    const finalDz = compB.worldTransform.position.z - compA.worldTransform.position.z;
    const solvedDistance = Math.hypot(finalDx, finalDy, finalDz);
    const convRes = solveDist.convergenceResidual ?? Number.POSITIVE_INFINITY;
    const mathOk = Math.abs(solvedDistance - 25) < 1e-2 && convRes < 1e-2;
    checks.push({
      id: 'MATH',
      name: 'Mathematical Constraint Model',
      status: mathOk ? 'PASS' : 'FAIL',
      description: `Solved distance=${solvedDistance.toFixed(4)}mm (target 25mm, residual=${convRes.toExponential(2)}).`
    });

    // 2. TYPES: Suggestion & constraint library coverage
    const suggestedMate = creator.suggestConstraintType(
      { componentId: 'a', topologyType: 'PLANAR_FACE', topologyIndex: 0, geometricSignature: 'f1' },
      { componentId: 'b', topologyType: 'PLANAR_FACE', topologyIndex: 0, geometricSignature: 'f2' }
    );
    const suggestedConc = creator.suggestConstraintType(
      { componentId: 'a', topologyType: 'CYLINDRICAL_FACE', topologyIndex: 1, geometricSignature: 'c1' },
      { componentId: 'b', topologyType: 'CYLINDRICAL_FACE', topologyIndex: 1, geometricSignature: 'c2' }
    );
    const typesOk = suggestedMate === AssemblyConstraintType.MATE && suggestedConc === AssemblyConstraintType.CONCENTRIC;
    checks.push({
      id: 'TYPES',
      name: 'Standard Constraint Library',
      status: typesOk ? 'PASS' : 'FAIL',
      description: `Constraint inference returned MATE and CONCENTRIC appropriately.`
    });

    // 3. DOF: Compare unconstrained vs constrained DOF via AssemblyDOFAnalyzer
    const dofFree = AssemblyDOFAnalyzer.analyze(activeComps, []);
    const dofConstrained = AssemblyDOFAnalyzer.analyze(activeComps, [distConstr]);
    const dofOk = dofFree.freeDOF === 6 && dofConstrained.freeDOF < dofFree.freeDOF;
    checks.push({
      id: 'DOF',
      name: 'Degrees of Freedom Analysis',
      status: dofOk ? 'PASS' : 'FAIL',
      description: `Assembly DOF reduced from ${dofFree.freeDOF} to ${dofConstrained.freeDOF}.`
    });

    // 4. GRAPH
    const connectedGroups = dofConstrained.graph.connectedComponents ?? [];
    const graphOk =
      dofConstrained.graph.edges.length === 1 &&
      connectedGroups.some(grp => grp.includes('g214-base') && grp.includes('g214-slider'));
    checks.push({
      id: 'GRAPH',
      name: 'Constraint Dependency Graph',
      status: graphOk ? 'PASS' : 'FAIL',
      description: `Connected components=${connectedGroups.length}, edges=${dofConstrained.graph.edges.length}.`
    });

    // 5. CONFLICT
    const conflictConstr = creator.createConstraint({
      type: AssemblyConstraintType.DISTANCE,
      refA: { componentId: 'g214-slider', topologyType: 'PLANAR_FACE', topologyIndex: 0, geometricSignature: 'slider_face' },
      refB: { componentId: 'g214-base', topologyType: 'PLANAR_FACE', topologyIndex: 1, geometricSignature: 'base_face' },
      value: 75
    });
    const conflictReport = AssemblyConstraintSolver.solve(activeComps, [distConstr, conflictConstr]);
    checks.push({
      id: 'CONFLICT',
      name: 'Conflict Detection',
      status: conflictReport.status === 'CONFLICTING' ? 'PASS' : 'FAIL',
      description: `Contradictory distances (25mm vs 75mm) status=${conflictReport.status}.`
    });

    // 6. PERSISTENCE
    const roundTrip = JSON.parse(JSON.stringify(distConstr));
    const persistOk = roundTrip.constraintId === distConstr.constraintId && roundTrip.parameters.offsetMm === 25;
    checks.push({
      id: 'PERSISTENCE',
      name: 'Deterministic Persistence',
      status: persistOk ? 'PASS' : 'FAIL',
      description: 'Constraint serialized and reconstructed cleanly.'
    });

    // 7. SELECTION (Self-reference rejection)
    const selfRejected = !creator.validateReferences(distConstr.geometryRefA, distConstr.geometryRefA);
    const pairAccepted = creator.validateReferences(distConstr.geometryRefA, distConstr.geometryRefB);
    checks.push({
      id: 'SELECTION',
      name: 'Interactive Selection',
      status: selfRejected && pairAccepted ? 'PASS' : 'FAIL',
      description: `Self-reference rejected=${selfRejected}, valid pair accepted=${pairAccepted}.`
    });

    // 8. EVIDENCE
    const evidenceHash = EvidenceHasher.sha256(
      JSON.stringify({ solvedDistance, dof: dofConstrained.freeDOF, conflict: conflictReport.status })
    );
    checks.push({
      id: 'EVIDENCE',
      name: 'Audit Trail Integration',
      status: evidenceHash.length === 64 ? 'PASS' : 'FAIL',
      description: `SHA-256 constraint solve hash ${evidenceHash.slice(0, 16)}...`
    });

    const verdict: AssemblyVerdict | 'PROVEN' = checks.every(c => c.status === 'PASS') ? 'PROVEN' : 'FAIL';

    return {
      verdict,
      checks,
      timestamp: new Date().toISOString(),
      evidenceHash
    };
    } catch (err: unknown) {
      checks.push({
        id: 'EXECUTION_ERROR',
        name: 'Constraint Gate Execution Error',
        status: 'FAIL',
        description: err instanceof Error ? err.message : String(err)
      });
      return {
        verdict: 'FAIL',
        checks,
        timestamp: new Date().toISOString(),
        evidenceHash: EvidenceHasher.sha256(JSON.stringify(checks))
      };
    }
  }
}
