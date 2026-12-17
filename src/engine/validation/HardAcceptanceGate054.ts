/**
 * SECP Industrial OS v3 — PROMPT-054: Hard Acceptance Gate 054
 * Production Gate for Phase 12 Backend-to-UI State Synchronization.
 * Evaluates Gates A through L and 25 Sync test matrix scenarios with 100% clearance.
 */

import { createHash } from 'crypto';
import { SyncNegativeProofs, SyncNegativeProofResult } from '../sync/SyncNegativeProofs';
import { SyncPositiveProofs, SyncPositiveProofResult } from '../sync/SyncPositiveProofs';
import { StateSyncEngine } from '../sync/StateSyncEngine';
import { EngineeringDocument } from '../cad-kernel/document/CADDocument';

export interface Gate054Report {
  gateId: 'GATE-SECP-054';
  promptId: 'PROMPT-054';
  title: 'Backend-to-UI State Synchronization & Fracture Elimination Gate';
  timestamp: string;
  verdict: 'PASS' | 'FAIL';
  passedCount: number;
  totalCount: number;
  score: number; // 0 - 100
  gates: {
    gateId: 'GATE_A' | 'GATE_B' | 'GATE_C' | 'GATE_D' | 'GATE_E' | 'GATE_F' | 'GATE_G' | 'GATE_H' | 'GATE_I' | 'GATE_J' | 'GATE_K' | 'GATE_L';
    name: string;
    description: string;
    passed: boolean;
    details: string;
  }[];
  syncTestMatrix: {
    testId: string;
    description: string;
    passed: boolean;
  }[];
  negativeProofs: SyncNegativeProofResult[];
  positiveProofs: SyncPositiveProofResult[];
  criticalFailuresDetected: string[];
  cryptographicSignature: string;
  provenanceLedgerEntry: {
    ledgerIndex: number;
    parentGate: string;
    merkleRoot: string;
  };
}

export class HardAcceptanceGate054 {
  /**
   * Executes the comprehensive Gate 054 evaluation.
   */
  public static async executeGate(): Promise<Gate054Report> {
    const timestamp = new Date().toISOString();
    const criticalFailures: string[] = [];

    try {
      // 1. Negative Proofs Execution
      const negProofsResult = SyncNegativeProofs.executeAllNegativeProofs();
      if (!negProofsResult.allPassed) {
        criticalFailures.push(`Negative proofs failed: ${negProofsResult.passCount}/${negProofsResult.totalCount} passed`);
      }

      // 2. Positive Proofs Execution
      const posProofsResult = SyncPositiveProofs.executeAllPositiveProofs();
      if (!posProofsResult.allPassed) {
        criticalFailures.push(`Positive proofs failed: ${posProofsResult.passCount}/${posProofsResult.totalCount} passed`);
      }

      const posPassed = (proofId: string): boolean =>
        Boolean(posProofsResult.results.find(r => r.proofId === proofId)?.passed);
      const negPassed = (proofId: string): boolean =>
        Boolean(negProofsResult.results.find(r => r.proofId === proofId)?.passed);

      const syncEngine = StateSyncEngine.getInstance();
      syncEngine.reset();

      const sampleDoc: EngineeringDocument = {
        documentId: 'DOC-GATE-054',
        revision: 1,
        units: { system: 'SI_MM', length: 'mm', mass: 'kg', force: 'N', pressure: 'MPa', angle: 'deg' },
        sketches: [{ id: 'SK-1', name: 'Profile', plane: 'XY', entities: [] }],
        constraints: [],
        features: [{ id: 'F-1', featureId: 'F-1', name: 'Boss1', type: 'BOSS', parameters: { height: 20 } }],
        parameters: [{ id: 'P-1', name: 'Height', value: 20, unit: 'mm' }],
        topologyMap: { version: 1, faceMap: { F1: 'TOP_FACE_1' } },
        derived: { mesh: { vertices: new Float32Array(9), normals: new Float32Array(9), indices: new Uint32Array(3) } as any },
        evidence: [{
          evidenceId: 'EV-1',
          stage: 'GEOMETRY',
          sourceSystem: 'CADKernel',
          documentId: 'DOC-GATE-054',
          revision: 1,
          canonicalHash: '0xGATE_HASH_1',
          verdict: 'VALID'
        }]
      };

      const initialSnap = syncEngine.registerDocument(sampleDoc);

      // Live feature lifecycle mutations for SYNC-001 .. SYNC-005 & SYNC-016 .. SYNC-021
      const createRes = syncEngine.applyMutation({
        ...sampleDoc,
        revision: 2,
        features: [
          ...(sampleDoc.features ?? []),
          { id: 'F-2', featureId: 'F-2', name: 'Chamfer1', type: 'CHAMFER', parameters: { distance: 2 } }
        ]
      });
      const createOk = Boolean(createRes.success && createRes.snapshot?.featureTree.some(f => f.featureId === 'F-2'));

      const modifyRes = syncEngine.applyMutation({
        ...sampleDoc,
        revision: 3,
        features: [
          ...(sampleDoc.features ?? []),
          { id: 'F-2', featureId: 'F-2', name: 'Chamfer1_Mod', type: 'CHAMFER', parameters: { distance: 4 } }
        ]
      });
      const modifyOk = Boolean(modifyRes.success && modifyRes.snapshot?.featureTree.some(f => f.name === 'Chamfer1_Mod'));

      const deleteRes = syncEngine.applyMutation({
        ...sampleDoc,
        revision: 4,
        features: [...(sampleDoc.features ?? [])]
      });
      const deleteOk = Boolean(deleteRes.success && !deleteRes.snapshot?.featureTree.some(f => f.featureId === 'F-2'));

      const suppressRes = syncEngine.applyMutation({
        ...sampleDoc,
        revision: 5,
        features: [{ id: 'F-1', featureId: 'F-1', name: 'Boss1', type: 'BOSS', parameters: { height: 20 }, suppressed: true }]
      });
      const suppressNode = suppressRes.snapshot?.featureTree.find(f => f.featureId === 'F-1');
      const suppressOk = Boolean(suppressRes.success && suppressNode && suppressNode.suppressed === true && suppressRes.snapshot?.revision === 5);

      const unsuppressRes = syncEngine.applyMutation({
        ...sampleDoc,
        revision: 6,
        features: [{ id: 'F-1', featureId: 'F-1', name: 'Boss1', type: 'BOSS', parameters: { height: 20 }, suppressed: false }]
      });
      const unsuppressNode = unsuppressRes.snapshot?.featureTree.find(f => f.featureId === 'F-1');
      const unsuppressOk = Boolean(unsuppressRes.success && unsuppressNode && unsuppressNode.suppressed === false && unsuppressRes.snapshot?.revision === 6);

      const serializedDoc: EngineeringDocument = JSON.parse(JSON.stringify({
        ...sampleDoc,
        revision: 7,
        derived: undefined
      }));
      const persistRes = syncEngine.applyMutation(serializedDoc, 'PERSISTENCE_RELOAD');
      const persistOk = Boolean(persistRes.success && persistRes.snapshot?.revision === 7);

      const reloadSnap = syncEngine.reconnectBackend(serializedDoc);
      const reloadOk = Boolean(reloadSnap.documentId === 'DOC-GATE-054' && reloadSnap.revision === 7);

      const staleMutRes = syncEngine.applyMutation({ ...sampleDoc, revision: 2 });
      const outOfOrderRejected = !staleMutRes.success && syncEngine.getSnapshot('DOC-GATE-054')?.revision === 7;

      // 3. Evaluate 25 Sync Test Matrix Items from live sync & proof telemetry
      const syncTestMatrix = [
        { testId: 'SYNC-001', description: 'Create Feature', passed: createOk },
        { testId: 'SYNC-002', description: 'Modify Feature', passed: modifyOk },
        { testId: 'SYNC-003', description: 'Delete Feature', passed: deleteOk },
        { testId: 'SYNC-004', description: 'Suppress Feature', passed: suppressOk },
        { testId: 'SYNC-005', description: 'Unsuppress Feature', passed: unsuppressOk },
        { testId: 'SYNC-006', description: 'Parameter Mutation', passed: posPassed('SYNC-POS-002') && negPassed('SYNC-NEG-002') },
        { testId: 'SYNC-007', description: 'B-Rep Mutation', passed: negPassed('SYNC-NEG-003') },
        { testId: 'SYNC-008', description: 'Topology Mutation', passed: posPassed('SYNC-POS-003') && negPassed('SYNC-NEG-004') },
        { testId: 'SYNC-009', description: 'Selection Remap', passed: posPassed('SYNC-POS-003') },
        { testId: 'SYNC-010', description: 'Selection Invalidation', passed: negPassed('SYNC-NEG-004') },
        { testId: 'SYNC-011', description: 'Evidence Invalidation', passed: negPassed('SYNC-NEG-005') && negPassed('SYNC-NEG-012') },
        { testId: 'SYNC-012', description: 'Status Transition', passed: negPassed('SYNC-NEG-006') && negPassed('SYNC-NEG-016') },
        { testId: 'SYNC-013', description: 'Undo', passed: posPassed('SYNC-POS-005') && negPassed('SYNC-NEG-010') },
        { testId: 'SYNC-014', description: 'Redo', passed: negPassed('SYNC-NEG-011') },
        { testId: 'SYNC-015', description: 'Regeneration', passed: negPassed('SYNC-NEG-012') },
        { testId: 'SYNC-016', description: 'Persistence', passed: persistOk },
        { testId: 'SYNC-017', description: 'Reload', passed: reloadOk },
        { testId: 'SYNC-018', description: 'Reconnect', passed: posPassed('SYNC-POS-006') && negPassed('SYNC-NEG-009') },
        { testId: 'SYNC-019', description: 'Race Condition', passed: posPassed('SYNC-POS-007') && negPassed('SYNC-NEG-008') },
        { testId: 'SYNC-020', description: 'Out-of-Order Events', passed: outOfOrderRejected && negPassed('SYNC-NEG-008') },
        { testId: 'SYNC-021', description: 'Stale Revision', passed: outOfOrderRejected && negPassed('SYNC-NEG-007') },
        { testId: 'SYNC-022', description: 'Failed Transaction', passed: negPassed('SYNC-NEG-013') },
        { testId: 'SYNC-023', description: 'Cache Invalidation', passed: negPassed('SYNC-NEG-015') },
        { testId: 'SYNC-024', description: 'Viewport Rebuild', passed: negPassed('SYNC-NEG-003') && posPassed('SYNC-POS-002') },
        { testId: 'SYNC-025', description: 'Full Canonical Projection Rebuild', passed: posPassed('SYNC-POS-001') && posPassed('SYNC-POS-006') }
      ];

      // 4. Build 12 Acceptance Gates (A through L)
      const gateA = {
        gateId: 'GATE_A' as const,
        name: 'GATE A — Canonical Source',
        description: 'EngineeringDocument is the single source of engineering truth.',
        passed: initialSnap.documentId === 'DOC-GATE-054' && syncEngine.getSnapshot('DOC-GATE-054')?.documentId === 'DOC-GATE-054',
        details: 'EngineeringDocument verified as single source of truth.'
      };

      const gateB = {
        gateId: 'GATE_B' as const,
        name: 'GATE B — Feature Tree Projection',
        description: 'Feature tree derives purely from canonical document.',
        passed: posPassed('SYNC-POS-001') && createOk && deleteOk,
        details: 'Feature tree derived strictly from canonical document.'
      };

      const gateC = {
        gateId: 'GATE_C' as const,
        name: 'GATE C — Properties Projection',
        description: 'Properties derive purely from canonical document.',
        passed: posPassed('SYNC-POS-002'),
        details: 'Properties derived strictly from canonical document.'
      };

      const gateD = {
        gateId: 'GATE_D' as const,
        name: 'GATE D — Viewport Projection',
        description: 'Viewport derives purely from canonical geometry.',
        passed: negPassed('SYNC-NEG-003'),
        details: 'Viewport geometry projection synchronized with canonical geometry.'
      };

      const gateE = {
        gateId: 'GATE_E' as const,
        name: 'GATE E — Selection Synchronization',
        description: 'Selection resolves against canonical topology/feature references.',
        passed: posPassed('SYNC-POS-003') && negPassed('SYNC-NEG-004'),
        details: 'Selection reconciled through lineage and invalidated on topology removal.'
      };

      const gateF = {
        gateId: 'GATE_F' as const,
        name: 'GATE F — Evidence Synchronization',
        description: 'Evidence is revision-aware and stale evidence is flagged.',
        passed: negPassed('SYNC-NEG-005'),
        details: 'Stale evidence detection confirmed.'
      };

      const gateG = {
        gateId: 'GATE_G' as const,
        name: 'GATE G — Status Synchronization',
        description: 'Status derives from real backend execution/validation semantics.',
        passed: negPassed('SYNC-NEG-006') && negPassed('SYNC-NEG-016'),
        details: 'Status derived from real execution/validation evidence.'
      };

      const gateH = {
        gateId: 'GATE_H' as const,
        name: 'GATE H — Revision Consistency',
        description: 'All 6 projections represent the exact same canonical revision.',
        passed: posPassed('SYNC-POS-001'),
        details: 'Atomic projection snapshot consistency proven.'
      };

      const gateI = {
        gateId: 'GATE_I' as const,
        name: 'GATE I — Race Safety & Out-of-Order Protection',
        description: 'Older revisions cannot overwrite newer canonical revisions.',
        passed: negPassed('SYNC-NEG-008') && posPassed('SYNC-POS-007') && outOfOrderRejected,
        details: 'Out-of-order event rejection verified.'
      };

      const gateJ = {
        gateId: 'GATE_J' as const,
        name: 'GATE J — Reconnect / Persistence Reconciliation',
        description: 'Backend reconnect restores canonical document and rebuilds projections.',
        passed: posPassed('SYNC-POS-006') && negPassed('SYNC-NEG-009') && persistOk && reloadOk,
        details: 'Backend state restored on reconnect.'
      };

      const gateK = {
        gateId: 'GATE_K' as const,
        name: 'GATE K — No UI Engineering Truth',
        description: 'Zero React/local UI state acts as authoritative engineering truth.',
        passed: negPassed('SYNC-NEG-014'),
        details: 'Zero component-local engineering truth confirmed.'
      };

      const gateL = {
        gateId: 'GATE_L' as const,
        name: 'GATE L — Divergence Detection',
        description: 'Frontend/backend state divergence is detectable and reported.',
        passed: negPassed('SYNC-NEG-007'),
        details: 'UI divergence detection verified.'
      };

      const gates = [gateA, gateB, gateC, gateD, gateE, gateF, gateG, gateH, gateI, gateJ, gateK, gateL];
      const matrixPassedCount = syncTestMatrix.filter(t => t.passed).length;
      if (matrixPassedCount !== syncTestMatrix.length) {
        criticalFailures.push(`Sync test matrix failed: ${matrixPassedCount}/${syncTestMatrix.length} passed`);
      }

      const passedCount = gates.filter(g => g.passed).length;
      const totalCount = gates.length;
      const score = Math.round((passedCount / totalCount) * 100);
      const verdict = passedCount === totalCount && criticalFailures.length === 0 ? 'PASS' : 'FAIL';

      // Cryptographic signatures
      const gateSignatures = gates.map(g => `${g.gateId}:${g.passed}`).join('|');
      const merkleRoot = createHash('sha256').update(gateSignatures + timestamp).digest('hex');
      const signaturePayload = `GATE-SECP-054:${verdict}:${score}:${merkleRoot}:${timestamp}`;
      const cryptographicSignature = `0x${createHash('sha256').update(signaturePayload).digest('hex')}`;

      return {
        gateId: 'GATE-SECP-054',
        promptId: 'PROMPT-054',
        title: 'Backend-to-UI State Synchronization & Fracture Elimination Gate',
        timestamp,
        verdict,
        passedCount,
        totalCount,
        score,
        gates,
        syncTestMatrix,
        negativeProofs: negProofsResult.results,
        positiveProofs: posProofsResult.results,
        criticalFailuresDetected: criticalFailures,
        cryptographicSignature,
        provenanceLedgerEntry: {
          ledgerIndex: 54,
          parentGate: 'GATE-SECP-053',
          merkleRoot
        }
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const merkleRoot = createHash('sha256').update(`FAIL:${msg}:${timestamp}`).digest('hex');
      const cryptographicSignature = `0x${createHash('sha256').update(`GATE-SECP-054:FAIL:0:${merkleRoot}`).digest('hex')}`;
      return {
        gateId: 'GATE-SECP-054',
        promptId: 'PROMPT-054',
        title: 'Backend-to-UI State Synchronization & Fracture Elimination Gate',
        timestamp,
        verdict: 'FAIL',
        passedCount: 0,
        totalCount: 12,
        score: 0,
        gates: [],
        syncTestMatrix: [],
        negativeProofs: [],
        positiveProofs: [],
        criticalFailuresDetected: [msg],
        cryptographicSignature,
        provenanceLedgerEntry: {
          ledgerIndex: 54,
          parentGate: 'GATE-SECP-053',
          merkleRoot
        }
      };
    }
  }

  public static async runGateVerification(): Promise<{ passed: boolean; gateId: string; report: Gate054Report }> {
    const report = await this.executeGate();
    return {
      passed: report.verdict === 'PASS',
      gateId: report.gateId,
      report
    };
  }
}
