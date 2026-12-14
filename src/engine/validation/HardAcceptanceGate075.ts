import {
  SECP075ForensicVerificationEngine,
  ForensicAuditResult
} from './SECP075ForensicVerificationEngine';
import { SECP075CryptographicChain } from './SECP075CryptographicChain';

export interface Gate075Report {
  gateId: string;
  passed: boolean;
  timestamp: string;
  provenanceHash: string;
  hash: string;
  forensic: ForensicAuditResult;
  logs: string[];
  details?: any;
}

export class HardAcceptanceGate075 {
  public static runGate(): Gate075Report {
    const logs: string[] = [];
    logs.push('=== Initializing HardAcceptanceGate075 (SECP-075.4 Clean-Room & Cryptographic Gate) ===');

    const forensic = SECP075ForensicVerificationEngine.runForensicAudit();
    const chainValid = forensic.hashChain
      ? SECP075CryptographicChain.verifyChainIntegrity(forensic.hashChain)
      : false;
    const cleanRoomValid = Boolean(forensic.cleanRoom?.isCleanRoomIdentical);

    const passed = Boolean(
      forensic.passed &&
      chainValid &&
      cleanRoomValid &&
      forensic.failedTests.length === 0 &&
      forensic.provenanceHash.startsWith('SECP075-CHAIN-')
    );

    logs.push(`Tests evaluated: ${forensic.tests.length}, Failed: ${forensic.failedTests.length}`);
    logs.push(`Hash chain integrity verified: ${chainValid}`);
    logs.push(`Clean-room equivalence verified: ${cleanRoomValid}`);
    logs.push(`Provenance hash: ${forensic.provenanceHash}`);
    logs.push(`=== FINAL DECISION: ${passed ? 'PASS (SECP-075 FINAL-CLOSED)' : 'FAIL'} ===`);

    return {
      gateId: 'HardAcceptanceGate075',
      passed,
      timestamp: new Date().toISOString(),
      provenanceHash: forensic.provenanceHash,
      hash: forensic.provenanceHash,
      forensic,
      logs,
      details: {
        failedTests: forensic.failedTests,
        mandatoryFailures: forensic.mandatoryFailures,
        chainValid,
        cleanRoomValid,
        summary: forensic.summary
      }
    };
  }

  public static async evaluate(): Promise<Gate075Report> {
    return this.runGate();
  }
}
