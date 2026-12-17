import { GeometryKernelManager } from '../geometry/GeometryKernelManager';
import { KernelFidelityTestSuite } from '../tests/KernelFidelityTestSuite';
import { TessellationIntegrityValidator } from './TessellationIntegrityValidator';
import { Tolerance } from '../geometry/GeometryTolerance';

export interface AcceptanceGateTestItem {
  testId: string;
  status: 'PASS' | 'FAIL';
  details: string;
}

export interface AcceptanceGateReport {
  passed: boolean;
  gateId: string;
  timestamp: string;
  results: AcceptanceGateTestItem[];
}

export class HardAcceptanceGate040 {
  public static async executeGateTests(): Promise<AcceptanceGateReport> {
    const results: AcceptanceGateTestItem[] = [];

    try {
      // 1. Kernel Fidelity Suite (Box volume, Boolean Cut, STEP AP214 Round-Trip)
      const fidelity = await KernelFidelityTestSuite.runSuite();
      for (const check of fidelity.checks) {
        results.push({
          testId: `PATCH040_${check.name.replace(/[^A-Za-z0-9]+/g, '_')}`,
          status: check.passed ? 'PASS' : 'FAIL',
          details: check.details
        });
      }

      // 2. Cylinder Primitive & Tessellation Mesh Integrity
      const kernel = await GeometryKernelManager.getKernel();
      const cylCtx = {
        featureId: 'GATE040-CYL',
        revision: 1,
        operation: 'CREATE_CYLINDER',
        parameters: { r: 8, h: 25 }
      };
      const cyl1 = await kernel.createCylinder(8, 25, undefined, cylCtx);
      const cyl2 = await kernel.createCylinder(8, 25, undefined, cylCtx);
      const cylProps = await cyl1.getProperties();
      const cylVol = cylProps.volume ?? 0;
      const expectedCylVol = Math.PI * 8 * 8 * 25;
      const cylErr = Math.abs(cylVol - expectedCylVol) / expectedCylVol;

      results.push({
        testId: 'PATCH040_Cylinder_Volumetric_Accuracy',
        status: (await kernel.validate(cyl1)) && cylErr < 1e-2 ? 'PASS' : 'FAIL',
        details: `volume=${cylVol.toFixed(3)} (analytical=${expectedCylVol.toFixed(3)}, relErr=${cylErr.toExponential(2)})`
      });

      // 3. Deterministic Kernel Identity Hash Check
      const detMatch = Boolean(cyl1.identityHash) && cyl1.identityHash === cyl2.identityHash;
      results.push({
        testId: 'PATCH040_Deterministic_Shape_Identity',
        status: detMatch ? 'PASS' : 'FAIL',
        details: `hash1=${cyl1.identityHash}, hash2=${cyl2.identityHash}`
      });

      // 4. Display Tessellation Integrity Check
      const mesh = await cyl1.tessellate(Tolerance.DISPLAY_TESSELLATION, 0.5);
      const meshReport = await TessellationIntegrityValidator.validateMesh(mesh, cyl1);
      results.push({
        testId: 'PATCH040_Tessellation_Mesh_Integrity',
        status: meshReport.isValid && meshReport.triangleCount > 0 ? 'PASS' : 'FAIL',
        details: `vertices=${meshReport.vertexCount}, triangles=${meshReport.triangleCount}, bboxAgreement=${meshReport.boundingBoxAgreement}`
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({
        testId: 'PATCH040_Execution_Error',
        status: 'FAIL',
        details: msg
      });
    }

    const passed = results.length > 0 && results.every(r => r.status === 'PASS');

    return {
      passed,
      gateId: 'HAG-040',
      timestamp: new Date().toISOString(),
      results
    };
  }

  public static async runGate(): Promise<AcceptanceGateReport> {
    return this.executeGateTests();
  }
}
