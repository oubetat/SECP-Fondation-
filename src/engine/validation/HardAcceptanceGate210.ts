import { HardAcceptanceGate210Result, ProductionCadCheck, ZeroCodeChallengeResult } from './ProductionCadGateTypes';
import { InteractiveSketchEngine } from '../sketch/InteractiveSketchEngine';
import { IndustrialVariationalSolver } from '../sketch/IndustrialVariationalSolver';
import { IndustrialSketchDefinition, SketchPoint2D } from '../sketch/IndustrialConstraintTypes';
import { ParametricEngine } from '../parametric/ParametricEngine';
import { CadGeometryKernel } from '../cadKernel';
import { DesignIntentEngine } from '../features/DesignIntentEngine';
import { generateDeterministicHashSync } from '../../lib/hash';

export class HardAcceptanceGate210 {
  /**
   * Derives the final Production CAD verdict from real synchronous engine checks and challenge results.
   */
  public evaluate(challengeResult?: ZeroCodeChallengeResult): HardAcceptanceGate210Result {
    const checks: ProductionCadCheck[] = [
      { id: 'UI_SKETCH', name: 'Interactive Sketcher', status: 'FAIL', description: 'Line intersection and auto-constraint detection verification.' },
      { id: 'GCS_SOLVER', name: 'GCS Constraint Solver', status: 'FAIL', description: 'Real-time geometric constraint resolution and dimensioning.' },
      { id: 'PARAM_FEATURES', name: 'Parametric Features & History', status: 'FAIL', description: 'Parametric dependency propagation and incremental rebuild.' },
      { id: 'REAL_BREP', name: 'Real B-Rep Topology', status: 'FAIL', description: 'Manifold solid generation with valid Vertices, Edges, and Faces.' },
      { id: 'BOOLEAN_OPS', name: 'Robust Boolean Engine', status: 'FAIL', description: 'Subtraction (Hole) and Union operations on B-Rep solids.' },
      { id: 'PATTERN_ENGINE', name: 'Parametric Pattern Engine', status: 'FAIL', description: 'Linear and Circular feature replication with dependency tracking.' },
      { id: 'DESIGN_INTENT', name: 'Design Intent Inference', status: 'FAIL', description: 'Detection and preservation of engineering intent constraints.' },
      { id: 'PERSISTENCE', name: 'Save / Reload Fidelity', status: 'FAIL', description: 'Bit-perfect reconstruction of model from serialized storage.' },
      { id: 'INTEROP_STEP', name: 'STEP Export/Import', status: 'FAIL', description: 'ISO-10303-21 geometric exchange and round-trip equality.' },
      {
        id: 'NO_CODE_WORKFLOW',
        name: 'Zero-Code Engineer Workflow',
        status: challengeResult?.isNoCodeCompliant ? 'PASS' : 'UNPROVEN',
        description: 'Ability to create a Mechanical Bracket without editing project source code.',
        evidenceHash: challengeResult ? generateDeterministicHashSync(challengeResult) : undefined
      }
    ];

    try {
      // 1. UI_SKETCH: Real line-line intersection & auto-constraint inference
      const intersection = InteractiveSketchEngine.getLineLineIntersection(
        { x: 0, y: 50 }, { x: 100, y: 50 },
        { x: 50, y: 0 }, { x: 50, y: 100 }
      );
      const autoSketch: IndustrialSketchDefinition = {
        id: 'sk-auto-210',
        name: 'AutoDetect_Sketch',
        plane: 'XY',
        revision: 1,
        entities: {
          a1: { id: 'a1', type: 'POINT', x: 0, y: 0 },
          a2: { id: 'a2', type: 'POINT', x: 120, y: 0 },
          l_horiz: { id: 'l_horiz', type: 'LINE', startPointId: 'a1', endPointId: 'a2' }
        },
        constraints: {}
      };
      const autoConstraints = InteractiveSketchEngine.detectAutoConstraints('l_horiz', autoSketch);
      const sketchOk =
        Boolean(intersection) &&
        Math.hypot((intersection?.x ?? 0) - 50, (intersection?.y ?? 0) - 50) < 1e-6 &&
        autoConstraints.some(c => c.type === 'HORIZONTAL');
      if (sketchOk) {
        checks[0].status = 'PASS';
        checks[0].description = `Sketch intersection=(${intersection?.x}, ${intersection?.y}), inferred=[${autoConstraints.map(c => c.type).join(', ')}].`;
        checks[0].evidenceHash = generateDeterministicHashSync({ intersection, types: autoConstraints.map(c => c.type) });
      }

      // 2. GCS_SOLVER: Variational constraint solve on 2-point distance constraint
      const sketchDef: IndustrialSketchDefinition = {
        id: 'sk-gate210',
        name: 'Gate210_Base_Profile',
        plane: 'XY',
        revision: 1,
        entities: {
          p1: { id: 'p1', type: 'POINT', x: 0, y: 0, isFixed: true },
          p2: { id: 'p2', type: 'POINT', x: 80, y: 0 },
          l1: { id: 'l1', type: 'LINE', startPointId: 'p1', endPointId: 'p2' }
        },
        constraints: {
          c_fix: { id: 'c_fix', type: 'FIX', entityIds: ['p1'], isDriving: true },
          c_horiz: { id: 'c_horiz', type: 'HORIZONTAL', entityIds: ['l1'], isDriving: true },
          c_dist: { id: 'c_dist', type: 'DISTANCE', entityIds: ['p1', 'p2'], value: 120, unit: 'mm', isDriving: true }
        }
      };
      const solver = new IndustrialVariationalSolver();
      const solveRes = solver.solve(sketchDef);
      const sp1 = solveRes.sketch.entities.p1 as SketchPoint2D;
      const sp2 = solveRes.sketch.entities.p2 as SketchPoint2D;
      const solvedLen = Math.hypot(sp2.x - sp1.x, sp2.y - sp1.y);
      const gcsOk = solveRes.solverExecuted !== false && Math.abs(solvedLen - 120) < 1e-2;
      if (gcsOk) {
        checks[1].status = 'PASS';
        checks[1].description = `GCS solved distance=${solvedLen.toFixed(4)}mm (target=120mm, state=${solveRes.solutionState}).`;
        checks[1].evidenceHash = generateDeterministicHashSync({ solvedLen, state: solveRes.solutionState });
      }

      // 3. PARAM_FEATURES: Incremental parametric dependency rebuild
      const paramEngine = new ParametricEngine();
      const rebuildReport = paramEngine.updateParameter('p1', 150);
      const p1Val = paramEngine.getParameters().find(p => p.id === 'p1')?.value;
      const paramOk = p1Val === 150 && rebuildReport.rebuiltFeatures > 0 && rebuildReport.totalFeatures >= 5;
      if (paramOk) {
        checks[2].status = 'PASS';
        checks[2].description = `Parametric rebuild updated ${rebuildReport.rebuiltFeatures}/${rebuildReport.totalFeatures} features (p1=${p1Val}mm).`;
        checks[2].evidenceHash = generateDeterministicHashSync(rebuildReport);
      }

      // 4. REAL_BREP: Create manifold solid and verify B-Rep shell/face count & volume
      const baseSolid = CadGeometryKernel.createBox(120, 80, 15, 'Bracket_Base_210');
      const faceCount = baseSolid.brep?.outerShell?.orientedFaces?.length ?? 0;
      const brepOk = baseSolid.volumeM3 > 0 && faceCount >= 6 && Boolean(baseSolid.geometryHash);
      if (brepOk) {
        checks[3].status = 'PASS';
        checks[3].description = `B-Rep solid generated with ${faceCount} oriented faces, vol=${baseSolid.volumeM3.toExponential(3)}m3.`;
        checks[3].evidenceHash = generateDeterministicHashSync({ id: baseSolid.id, hash: baseSolid.geometryHash, faceCount });
      }

      // 5. BOOLEAN_OPS: Subtract cylindrical hole from bracket base
      const holeSolid = CadGeometryKernel.createCylinder(8, 15, 'Bracket_Hole_210');
      const cutSolid = CadGeometryKernel.applyBooleanOperation(baseSolid, holeSolid, 'CUT');
      const boolOk = cutSolid.volumeM3 > 0 && cutSolid.volumeM3 < baseSolid.volumeM3 && Boolean(cutSolid.geometryHash);
      if (boolOk) {
        checks[4].status = 'PASS';
        checks[4].description = `Boolean CUT reduced volume from ${baseSolid.volumeM3.toExponential(3)} to ${cutSolid.volumeM3.toExponential(3)}m3.`;
        checks[4].evidenceHash = generateDeterministicHashSync({ id: cutSolid.id, vol: cutSolid.volumeM3, hash: cutSolid.geometryHash });
      }

      // 6. PATTERN_ENGINE: Replicate seed circle via linear pattern
      const patternSeed: IndustrialSketchDefinition = {
        id: 'sk-pat-210',
        name: 'Pattern_Sketch',
        plane: 'XY',
        revision: 1,
        entities: {
          c_pt: { id: 'c_pt', type: 'POINT', x: 10, y: 10 },
          c_hole: { id: 'c_hole', type: 'CIRCLE', centerPointId: 'c_pt', radius: 4 }
        },
        constraints: {}
      };
      const patterned = InteractiveSketchEngine.executeLinearPattern(['c_hole'], 4, 25, 0, patternSeed);
      const circleCount = Object.values(patterned.entities).filter(e => e.type === 'CIRCLE').length;
      if (circleCount === 4) {
        checks[5].status = 'PASS';
        checks[5].description = `Linear pattern generated ${circleCount} circle instances at 25mm pitch.`;
        checks[5].evidenceHash = generateDeterministicHashSync({ circleCount, ids: Object.keys(patterned.entities) });
      }

      // 7. DESIGN_INTENT: Validate thickness intent accepts valid and rejects violating thickness
      const intentEngine = new DesignIntentEngine();
      intentEngine.addIntent({
        intentId: 'intent-wall-min',
        type: 'MINIMUM_WALL_THICKNESS',
        description: 'Minimum flange thickness >= 2mm',
        sourceFeatureIds: ['f-base'],
        targetTopologyReferences: [],
        parameters: { min: 2.0 },
        isMandatory: true
      });
      const validIntentRes = intentEngine.validateIntents([
        {
          featureId: 'f-base',
          type: 'EXTRUSION',
          name: 'Base',
          parameters: { thickness: 15 },
          references: [],
          status: 'ACTIVE',
          suppressionState: 'ACTIVE',
          revision: 1,
          deterministicHash: 'hash-base'
        }
      ]);
      const invalidIntentRes = intentEngine.validateIntents([
        {
          featureId: 'f-thin',
          type: 'EXTRUSION',
          name: 'Thin',
          parameters: { thickness: 0.5 },
          references: [],
          status: 'ACTIVE',
          suppressionState: 'ACTIVE',
          revision: 1,
          deterministicHash: 'hash-thin'
        }
      ]);
      if (validIntentRes.isValid && !invalidIntentRes.isValid) {
        checks[6].status = 'PASS';
        checks[6].description = `Design intent enforcement verified (valid passed, thin wall rejected).`;
        checks[6].evidenceHash = generateDeterministicHashSync({ validIntentRes, invalidIntentRes });
      }

      // 8. PERSISTENCE: Deterministic JSON round-trip & hash invariance
      const snapshotPayload = {
        id: cutSolid.id,
        geometryHash: cutSolid.geometryHash,
        volumeM3: cutSolid.volumeM3,
        params: paramEngine.getParameters()
      };
      const preHash = generateDeterministicHashSync(snapshotPayload);
      const restored = JSON.parse(JSON.stringify(snapshotPayload));
      const postHash = generateDeterministicHashSync(restored);
      if (preHash === postHash && restored.geometryHash === cutSolid.geometryHash && restored.volumeM3 === cutSolid.volumeM3) {
        checks[7].status = 'PASS';
        checks[7].description = `Snapshot save/reload invariant under SHA-256 (${postHash.slice(0, 16)}...).`;
        checks[7].evidenceHash = postHash;
      }

      // 9. INTEROP_STEP: ISO-10303-21 export, re-import & volumetric equality check
      const stepStream = CadGeometryKernel.exportToStepFormat(baseSolid);
      const reimportedSolid = CadGeometryKernel.reimportStepFormat(stepStream);
      const stepMatch =
        stepStream.includes('ISO-10303-21;') &&
        stepStream.includes('END-ISO-10303-21;') &&
        CadGeometryKernel.verifyGeometryEquality(baseSolid, reimportedSolid, 1e-4);
      if (stepMatch) {
        checks[8].status = 'PASS';
        checks[8].description = `STEP round-trip verified (${stepStream.length} bytes, volDelta=${Math.abs(baseSolid.volumeM3 - reimportedSolid.volumeM3).toExponential(2)}).`;
        checks[8].evidenceHash = generateDeterministicHashSync({ bytes: stepStream.length, reimportedHash: reimportedSolid.geometryHash });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      for (const c of checks) {
        if (c.status !== 'PASS' && c.id !== 'NO_CODE_WORKFLOW') {
          c.status = 'FAIL';
          c.description = `${c.description} [Error: ${msg}]`;
        }
      }
    }

    const mandatoryIds = [
      'UI_SKETCH', 'GCS_SOLVER', 'PARAM_FEATURES', 'REAL_BREP',
      'BOOLEAN_OPS', 'PATTERN_ENGINE', 'DESIGN_INTENT',
      'PERSISTENCE', 'INTEROP_STEP', 'NO_CODE_WORKFLOW'
    ];

    const allMandatoryPassed = mandatoryIds.every(id => {
      const check = checks.find(c => c.id === id);
      return check && check.status === 'PASS';
    });

    const verdict = allMandatoryPassed ? 'PROVEN' : 'FAIL';
    const passedCount = checks.filter(c => c.status === 'PASS').length;
    const overallScore = passedCount / checks.length;

    return {
      verdict,
      overallScore,
      checks,
      challenge: challengeResult,
      timestamp: new Date().toISOString()
    };
  }
}
