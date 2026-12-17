import { ClearanceAnalysisEngine, ClearanceRequirement } from '../assembly/ClearanceAnalysisEngine';
import { AssemblyComponent, PartDefinition, computeTransformMatrix } from '../assembly/AssemblyCore';
import { GeometryKernelManager } from '../geometry/GeometryKernelManager';

export interface Gate218Report {
  verdict: 'PASS' | 'FAIL';
  checks: Array<{ id: string; name: string; status: 'PASS' | 'FAIL'; details: string }>;
  timestamp: string;
}

export class HardAcceptanceGate218 {
  public async validate(): Promise<Gate218Report> {
    const checks: Gate218Report['checks'] = [];

    try {
      const kernel = await GeometryKernelManager.getKernel();
      const box = await kernel.createBox(40, 40, 40);

      const partA = new PartDefinition({ id: 'g218-part-a', partId: 'g218-part-a', name: 'Block A', revision: 1, shapeHandle: box });
      const partB = new PartDefinition({ id: 'g218-part-b', partId: 'g218-part-b', name: 'Block B', revision: 1, shapeHandle: box });
      const parts = new Map<string, PartDefinition>([
        ['g218-part-a', partA],
        ['g218-part-b', partB]
      ]);

      const mkComp = (id: string, partId: string, x: number): AssemblyComponent =>
        new AssemblyComponent({
          instanceId: id,
          partId,
          name: id,
          placementTransform: { position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, matrix: computeTransformMatrix({ x, y: 0, z: 0 }) },
          worldTransform: { position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, matrix: computeTransformMatrix({ x, y: 0, z: 0 }) },
          suppressed: false,
          fixed: false
        });

      // 1. Unit Conversion Accuracy
      const inchToMm = ClearanceAnalysisEngine.convertToMm(1, 'inch');
      const cmToMm = ClearanceAnalysisEngine.convertToMm(2.5, 'cm');
      checks.push({
        id: 'G218_UNITS',
        name: 'Canonical Millimeter Conversion',
        status: Math.abs(inchToMm - 25.4) < 1e-6 && Math.abs(cmToMm - 25) < 1e-6 ? 'PASS' : 'FAIL',
        details: `1 in=${inchToMm}mm, 2.5 cm=${cmToMm}mm`
      });

      // 2. Satisfied Clearance (centers 60mm apart => 20mm surface gap >= 10mm required)
      const reqOk: ClearanceRequirement = {
        id: 'req-ok',
        assemblyId: 'asm-218',
        componentA: 'cA',
        componentB: 'cB',
        minimumClearance: 10,
        tolerance: 0.05,
        units: 'mm',
        criticality: 'HIGH',
        revision: '1'
      };
      const repOk = await ClearanceAnalysisEngine.analyzeAssembly([mkComp('cA', 'g218-part-a', 0), mkComp('cB', 'g218-part-b', 60)], parts, [reqOk]);
      const recOk = repOk.records[0];
      checks.push({
        id: 'G218_CLEARANCE_OK',
        name: 'Clearance Margin Satisfaction',
        status:
          repOk.status === 'PASS' &&
          recOk?.classification === 'CLEARANCE_OK' &&
          Math.abs(recOk.measuredDistanceMm - 20) < 1e-3 &&
          Math.abs(recOk.clearanceMarginMm - 10) < 1e-3
            ? 'PASS'
            : 'FAIL',
        details: `measured=${recOk?.measuredDistanceMm}mm, margin=${recOk?.clearanceMarginMm}mm, status=${repOk.status}`
      });

      // 3. Clearance Violation & Dynamic Motion Violation Capture (centers 42mm apart => 2mm gap < 5mm required)
      const reqFail: ClearanceRequirement = { ...reqOk, id: 'req-fail', minimumClearance: 5 };
      const repFail = await ClearanceAnalysisEngine.analyzeAssembly(
        [mkComp('cA', 'g218-part-a', 0), mkComp('cB', 'g218-part-b', 42)],
        parts,
        [reqFail],
        { motionAngleDeg: 45 }
      );
      const recFail = repFail.records[0];
      checks.push({
        id: 'G218_VIOLATION_AND_DYNAMIC',
        name: 'Clearance Violation & Dynamic Motion Detection',
        status:
          repFail.status === 'FAIL' &&
          recFail?.classification === 'CLEARANCE_VIOLATION' &&
          repFail.dynamicViolations.length === 1 &&
          Math.abs(recFail.clearanceMarginMm + 3) < 1e-3
            ? 'PASS'
            : 'FAIL',
        details: `classification=${recFail?.classification}, margin=${recFail?.clearanceMarginMm}mm, dynamicViolations=${repFail.dynamicViolations.length}`
      });

      // 4. Interference Negative Distance & Matrix Symmetry
      const repInt = await ClearanceAnalysisEngine.analyzeAssembly(
        [mkComp('cA', 'g218-part-a', 0), mkComp('cB', 'g218-part-b', 25)],
        parts,
        [reqFail]
      );
      const recInt = repInt.records[0];
      const symmetric =
        repInt.clearanceMatrix['cA']?.['cB'] === 'INTERFERENCE' &&
        repInt.clearanceMatrix['cB']?.['cA'] === 'INTERFERENCE';
      checks.push({
        id: 'G218_INTERFERENCE_MATRIX',
        name: 'Penetration Margin & Matrix Symmetry',
        status: repInt.status === 'FAIL' && recInt?.measuredDistanceMm < 0 && symmetric ? 'PASS' : 'FAIL',
        details: `penetrationDistance=${recInt?.measuredDistanceMm}mm, symmetric=${symmetric}`
      });
    } catch (err: unknown) {
      checks.push({
        id: 'G218_ERR',
        name: 'Execution Error',
        status: 'FAIL',
        details: err instanceof Error ? err.message : String(err)
      });
    }

    const passed = checks.length > 0 && checks.every(c => c.status === 'PASS');
    return {
      verdict: passed ? 'PASS' : 'FAIL',
      checks,
      timestamp: new Date().toISOString()
    };
  }
}
