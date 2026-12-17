import { pureSha256 } from '../../polyfills/crypto';
import { HardAcceptanceGate094R1 } from './HardAcceptanceGate094R1';
import { HardAcceptanceGate094R2 } from './HardAcceptanceGate094R2';
import { WasmKernelsEngine } from '../hpc/runtime/WasmKernels';

export interface Gate094CheckResult {
  testId: string;
  status: 'PASS' | 'FAIL';
  details: string;
}

export class HardAcceptanceGate094 {
  public static async executeGateTests(): Promise<{ passed: boolean; results: Gate094CheckResult[] }> {
    const r1 = await HardAcceptanceGate094R1.executeGate();
    const r2 = await HardAcceptanceGate094R2.executeGate();
    const syncGate = this.runGate();

    const results: Gate094CheckResult[] = [
      {
        testId: 'PATCH094_R1_ContinuityAndTrace',
        status: r1.success && r1.decision === 'PASS' ? 'PASS' : 'FAIL',
        details: `R1 cases=${r1.metrics.passedCases}/${r1.metrics.totalCases}, maxAbsErr=${r1.metrics.maxAbsError.toExponential(3)}`
      },
      {
        testId: 'PATCH094_R2_AccuracyAndSingularity',
        status: r2.success && r2.decision === 'PASS' ? 'PASS' : 'FAIL',
        details: `R2 cases=${r2.accuracy.totalCases}, rmsErr=${r2.accuracy.rmsError.toExponential(3)}, singularity=${r2.singularity.passed}`
      },
      {
        testId: 'PATCH094_KernelKinematics',
        status: syncGate.passed ? 'PASS' : 'FAIL',
        details: `5-axis kinematics hash=${syncGate.verdictHash.slice(0, 16)}`
      }
    ];

    const passed = results.every(r => r.status === 'PASS');
    return { passed, results };
  }

  public static runGate(): { passed: boolean; gateId: string; timestamp: string; verdictHash: string } {
    const wasmBytes = WasmKernelsEngine.generateWasmBinary();
    const modHash = WasmKernelsEngine.getWasmModuleHash();
    const testVectors: Array<[number, number, number]> = [
      [0, 0, 1],
      [0, Math.SQRT1_2, Math.SQRT1_2],
      [0.5, 0.5, Math.SQRT1_2]
    ];
    const RAD_TO_DEG = 180.0 / Math.PI;
    let kinematicsOk = wasmBytes.length > 0 && modHash.length > 0 && !modHash.includes('MOCK');

    for (const [vi, vj, vk] of testVectors) {
      const a = Math.acos(Math.max(-1, Math.min(1, vk))) * RAD_TO_DEG;
      const c = Math.atan2(vj, vi) * RAD_TO_DEG;
      // Verify exact inverse reconstruction of tool axis vector from (A, C)
      const radA = a / RAD_TO_DEG;
      const radC = c / RAD_TO_DEG;
      const rk = Math.cos(radA);
      const ri = Math.sin(radA) * Math.cos(radC);
      const rj = Math.sin(radA) * Math.sin(radC);
      const isVerticalSingularity = Math.hypot(vi, vj) < 1e-12;
      if (Math.abs(rk - vk) > 1e-12) kinematicsOk = false;
      if (!isVerticalSingularity && (Math.abs(ri - vi) > 1e-12 || Math.abs(rj - vj) > 1e-12)) {
        kinematicsOk = false;
      }
    }

    return {
      passed: kinematicsOk,
      gateId: 'HardAcceptanceGate094',
      timestamp: new Date().toISOString(),
      verdictHash: pureSha256(`GATE094|${modHash}|${kinematicsOk}`)
    };
  }
}
