import { GeometryKernelManager } from '../geometry/GeometryKernelManager';
import { GeometryValidationEngine } from '../validation/GeometryValidationEngine';

export interface KernelFidelityReport {
  passed: boolean;
  fidelityScore: number;
  timestamp: string;
  checks: Array<{
    name: string;
    passed: boolean;
    relativeError: number;
    details: string;
  }>;
}

export class KernelFidelityTestSuite {
  public static async runSuite(): Promise<KernelFidelityReport> {
    const checks: KernelFidelityReport['checks'] = [];
    try {
      const kernel = await GeometryKernelManager.getKernel();

      // 1. Primitive Creation (10x20x30mm box -> 6000 mm^3)
      const box = await kernel.createBox(10, 20, 30, undefined, {
        featureId: 'KFTS-BOX',
        revision: 1,
        operation: 'CREATE_BOX',
        parameters: { dx: 10, dy: 20, dz: 30 }
      });
      const boxValid = await kernel.validate(box);
      const boxProps = await box.getProperties();
      const boxVol = boxProps.volume ?? 0;
      const geomReport = await GeometryValidationEngine.validate(box);
      const expectedVol = 10 * 20 * 30;
      const volErr = Math.abs(boxVol - expectedVol) / expectedVol;
      const eulerCharacteristic = geomReport.topology.vertexCount - geomReport.topology.edgeCount + geomReport.topology.faceCount;
      const boxPassed = boxValid && geomReport.isValid && volErr < 1e-3 && eulerCharacteristic === 2;
      checks.push({
        name: 'Primitive Box Algebraic Volume & Euler-Poincare',
        passed: boxPassed,
        relativeError: volErr,
        details: `volume=${boxVol.toFixed(4)} (expected ${expectedVol}), V-E+F=${eulerCharacteristic}`
      });

      // 2. Boolean Operation (10x10x10 cut by 4x4x12)
      const target = await kernel.createBox(10, 10, 10, undefined, {
        featureId: 'KFTS-TARGET',
        revision: 1,
        operation: 'CREATE_BOX',
        parameters: { dx: 10, dy: 10, dz: 10 }
      });
      const tool = await kernel.createBox(4, 4, 12, undefined, {
        featureId: 'KFTS-TOOL',
        revision: 1,
        operation: 'CREATE_BOX',
        parameters: { dx: 4, dy: 4, dz: 12 }
      });
      const cutShape = await kernel.cut(target, tool, {
        featureId: 'KFTS-CUT',
        revision: 1,
        operation: 'BOOLEAN_CUT',
        parameters: { op: 'CUT' }
      });
      const cutProps = await cutShape.getProperties();
      const cutVol = cutProps.volume ?? 0;
      const cutValid = await kernel.validate(cutShape);
      const expectedCutVol = 1000 - 4 * 4 * 10; // tool extends 0..4 x 0..4 x 0..10 inside target
      const cutErr = Math.abs(cutVol - expectedCutVol) / expectedCutVol;
      const cutPassed = cutValid && cutVol > 0 && cutVol < 1000 && cutErr < 0.05;
      checks.push({
        name: 'Boolean Cut Topological & Volumetric Consistency',
        passed: cutPassed,
        relativeError: cutErr,
        details: `cutVolume=${cutVol.toFixed(4)}, faces=${cutProps.faceCount ?? 0}`
      });

      // 3. STEP AP214 Export / Import Round-Trip
      const stepText = await kernel.exportStepAP(box, '214');
      const hasStepHeader = stepText.includes('ISO-10303-21;') && stepText.includes('END-ISO-10303-21;');
      const reimported = await kernel.importStep(stepText);
      const reimportedValid = await kernel.validate(reimported);
      const reimportedProps = await reimported.getProperties();
      const reimportedVol = reimportedProps.volume ?? 0;
      const rtErr = Math.abs(reimportedVol - boxVol) / Math.max(boxVol, 1e-9);
      const rtPassed = hasStepHeader && reimportedValid && rtErr < 1e-3;
      checks.push({
        name: 'STEP AP214 Export/Import Geometric Round-Trip',
        passed: rtPassed,
        relativeError: rtErr,
        details: `exportedBytes=${stepText.length}, roundTripVolume=${reimportedVol.toFixed(4)}`
      });
    } catch (err: unknown) {
      checks.push({
        name: 'Kernel Fidelity Suite Execution Error',
        passed: false,
        relativeError: 1,
        details: err instanceof Error ? err.message : String(err)
      });
    }

    const maxErr = checks.reduce((acc, c) => Math.max(acc, Number.isFinite(c.relativeError) ? c.relativeError : 1), 0);
    const allPassed = checks.length > 0 && checks.every(c => c.passed);
    const fidelityScore = allPassed ? Math.max(0, 1 - maxErr) : Math.max(0, 0.5 * (checks.filter(c => c.passed).length / Math.max(1, checks.length)));

    return {
      passed: allPassed,
      fidelityScore: Number(fidelityScore.toFixed(6)),
      timestamp: new Date().toISOString(),
      checks
    };
  }
}
