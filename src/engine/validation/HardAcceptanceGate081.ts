import { HardAcceptanceGate081 as ContactGate081, HardAcceptanceGate081Report } from '../fem/contact/HardAcceptanceGate081';
import { ContactStateHasher } from '../fem/contact/ContactStateHasher';

export interface Gate081Report {
  passed: boolean;
  gateStatus: 'SECP-081 FINAL-CLOSED' | 'SECP-081 FAIL';
  finalVerdictHash: string;
  report: HardAcceptanceGate081Report;
}

export class HardAcceptanceGate081 {
  public static runGate(): Gate081Report {
    const report = ContactGate081.evaluateGate();
    const passed = report.verdict === 'VERIFIED' && report.failedChecks === 0;
    const summaryPoints = report.checks.map((c, idx) => ({
      pointId: c.id,
      pairId: 'GATE_081',
      gap: c.passed ? 0 : -1,
      normal: [0, 1],
      tangent: [1, 0],
      contactPressure: c.passed ? 1 : 0,
      tangentialTraction: [0, 0],
      penetration: c.passed ? 0 : 1,
      status: (c.passed ? 'ACTIVE' : 'OPEN') as 'ACTIVE' | 'OPEN',
      stateMode: (c.passed ? 'STICK' : 'OPEN') as 'STICK' | 'OPEN',
      lagrangeMultiplier: idx,
      contactWork: report.passedChecks,
      iteration: report.totalChecks,
      step: 81
    }));
    const finalVerdictHash = ContactStateHasher.computeStateHash(`GATE_081_${report.verdict}`, summaryPoints);

    return {
      passed,
      gateStatus: passed ? 'SECP-081 FINAL-CLOSED' : 'SECP-081 FAIL',
      finalVerdictHash,
      report
    };
  }
}
