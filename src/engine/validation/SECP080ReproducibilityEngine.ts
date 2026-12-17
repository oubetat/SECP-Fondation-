import { pureSha256 } from '../../polyfills/crypto';
import { AP242TestFixtures } from '../interop/AP242TestFixtures';
import { SECP080AP242VerificationEngine } from './SECP080AP242VerificationEngine';

export interface ReproducibilityAudit080Result {
  passed: boolean;
  runsCount: number;
  baselineHash: string;
  details: string;
}

export class SECP080ReproducibilityEngine {
  public static runReproducibilityAudit(runsCount: number): ReproducibilityAudit080Result {
    const cycles = Math.max(2, runsCount);
    const fixtureD = AP242TestFixtures.getFixtureD();
    const runHashes: string[] = [];
    let allAuditsPassed = true;

    for (let i = 0; i < cycles; i++) {
      const audit = SECP080AP242VerificationEngine.performFullRoundTripAudit(fixtureD);
      if (!audit.passed) {
        allAuditsPassed = false;
      }
      const cycleDigest = pureSha256(
        `${audit.sourceModelHash}|${audit.reconstructedModelHash}|${audit.stepFileSizeBytes}|${audit.semanticRetention.retentionRatio}|${audit.geometryFidelity.volumeDeviationRelative}`
      );
      runHashes.push(cycleDigest);
    }

    const baselineHash = `0x${runHashes[0].slice(0, 16)}`;
    const bitExact = runHashes.every(h => h === runHashes[0]);
    const passed = allAuditsPassed && bitExact;

    return {
      passed,
      runsCount: cycles,
      baselineHash,
      details: passed
        ? `All ${cycles} runs produced bit-exact identical AP242 models and PMI payloads (${baselineHash})`
        : `Reproducibility mismatch detected across ${cycles} AP242 round-trip executions`
    };
  }
}
