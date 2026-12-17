import { SECP087KinematicsAndSimulationTestSuite } from '../verification/KinematicsAndSimulationVerifier';
import { pureSha256 } from '../../polyfills/crypto';

export interface Check087Result {
  criterion: string;
  passed: boolean;
}

export interface Gate087Report {
  isPassed: boolean;
  passedChecksCount: number;
  totalChecksCount: number;
  checks: Check087Result[];
  merkleRootHash: string;
}

export class HardAcceptanceGate087 {
  public static async executeGate(): Promise<Gate087Report> {
    const suite = await SECP087KinematicsAndSimulationTestSuite.runTests();
    const checks: Check087Result[] = suite.details.map(d => ({
      criterion: d.success ? d.name : `${d.name} (${d.error || 'FAILED'})`,
      passed: d.success
    }));

    const passedChecksCount = checks.filter(c => c.passed).length;
    const totalChecksCount = checks.length;
    const isPassed = totalChecksCount > 0 && passedChecksCount === totalChecksCount;
    const merkleRootHash = `0x${pureSha256(JSON.stringify(checks))}`;

    return {
      isPassed,
      passedChecksCount,
      totalChecksCount,
      checks,
      merkleRootHash
    };
  }
}
