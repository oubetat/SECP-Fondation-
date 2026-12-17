/**
 * PATCH-SECP-063: Manufacturing Nonconformance, Quarantine & CAPA Governance Gate
 * Exercises NonconformanceEngine, ContainmentEngine, RootCauseAnalysisEngine,
 * DispositionEngine, CorrectiveActionEngine, PreventiveActionEngine,
 * ChangeImpactEngine, RequalificationEngine, and NCRProvenanceEngine with positive
 * and negative boundary proofs, plus upstream Gate062 cascade integrity.
 */

import { HardAcceptanceGate062 } from './HardAcceptanceGate062';
import { NonconformanceEngine } from '../ncr/NonconformanceEngine';
import { ContainmentEngine } from '../ncr/ContainmentEngine';
import { RootCauseAnalysisEngine } from '../ncr/RootCauseAnalysisEngine';
import { DispositionEngine } from '../ncr/DispositionEngine';
import { CorrectiveActionEngine } from '../ncr/CorrectiveActionEngine';
import { PreventiveActionEngine } from '../ncr/PreventiveActionEngine';
import { ChangeImpactEngine } from '../ncr/ChangeImpactEngine';
import { RequalificationEngine } from '../ncr/RequalificationEngine';
import { NCRProvenanceEngine } from '../ncr/NCRProvenanceEngine';

export interface Gate063Report {
  passed: boolean;
  gateId: string;
  overallStatus: 'PASS' | 'FAIL';
  passedCount: number;
  totalVerifications: number;
  verifications: Record<string, 'PASS' | 'FAIL'>;
  sampleNcrReport?: {
    partSerial: string;
    machineId: string;
    disposition: string;
    capaAssigned: string;
    requalificationStatus: string;
  };
  provenanceHash?: string;
}

export class HardAcceptanceGate063 {
  public static async executeGate(): Promise<Gate063Report> {
    const verifications: Record<string, 'PASS' | 'FAIL'> = {};

    // 1. Upstream Gate 062 + 061 + 060 cascade check (fail-closed)
    const gate062Res = await HardAcceptanceGate062.executeGate();
    verifications.jRegGate062ThreadIntact = gate062Res.overallStatus === 'PASS' ? 'PASS' : 'FAIL';
    verifications.jRegGate061ThreadIntact =
      gate062Res.verifications?.regGate061ThreadIntact === 'PASS' ? 'PASS' : 'FAIL';
    verifications.jRegGate060ThreadIntact =
      gate062Res.verifications?.regGate060ThreadIntact === 'PASS' ? 'PASS' : 'FAIL';

    // 2. Nonconformance creation + negative missing-serial enforcement
    const ncr = NonconformanceEngine.logNonconformance({
      type: 'PART_DEFECT',
      severity: 'MAJOR',
      title: 'Bore oversize beyond 15 micron upper limit',
      description: 'CMM scan + SPC Rule 1 alarm triggered on finishing pass.',
      partSerial: 'SN-AL-063-001',
      jobId: 'job-063-machining',
      operationId: 'op-30-finish-mill',
      machineId: 'cnc-mazak-5',
      materialLotId: 'lot-aluminum-6061-t6',
      loggedBy: 'qa-engineer-1'
    });
    let rejectedMissingSerial = false;
    try {
      NonconformanceEngine.logNonconformance({
        type: 'PART_DEFECT',
        severity: 'MINOR',
        title: 'Invalid unserialized defect',
        description: 'Should reject missing partSerial',
        loggedBy: 'qa-engineer-1'
      });
    } catch {
      rejectedMissingSerial = true;
    }
    verifications.ncrCreationAndSerialEnforcement =
      ncr.status === 'OPEN' && ncr.ncrNumber.startsWith('NCR-2026-') && rejectedMissingSerial
        ? 'PASS'
        : 'FAIL';

    // 3. Closed NCR cannot be reopened without MRB escalation
    const closedNcr = NonconformanceEngine.updateStatus(ncr, 'CLOSED');
    let blockedReopen = false;
    try {
      NonconformanceEngine.updateStatus(closedNcr, 'OPEN');
    } catch {
      blockedReopen = true;
    }
    verifications.ncrClosedStateLocked = blockedReopen ? 'PASS' : 'FAIL';

    // 4. Containment hold lifecycle + negative weak-release-code rejection
    let hold = ContainmentEngine.initiateHold({
      ncrId: ncr.ncrId,
      materialLotId: ncr.materialLotId || 'lot-aluminum-6061-t6',
      affectedPartSerials: ['SN-AL-063-001', 'SN-AL-063-002']
    });
    hold = ContainmentEngine.escalateToLotHold(hold);
    hold = ContainmentEngine.verifyCorralled(hold);
    let weakReleaseBlocked = false;
    try {
      ContainmentEngine.releaseHold(hold, '123', 'mrb-lead');
    } catch {
      weakReleaseBlocked = true;
    }
    const releasedHold = ContainmentEngine.releaseHold(hold, 'MRB-AUTH-9942', 'mrb-lead');
    verifications.containmentLifecycleAndReleaseGuard =
      !hold.isReleased && weakReleaseBlocked && releasedHold.isReleased ? 'PASS' : 'FAIL';

    // 5. Root Cause Analysis requires verifiable evidence path
    let rca = RootCauseAnalysisEngine.initiateInvestigation({
      ncrId: ncr.ncrId,
      candidateCause: 'Spindle thermal drift & endmill wear',
      sourceSpcCorrelationR: 0.992
    });
    rca = RootCauseAnalysisEngine.beginInvestigation(rca);
    let emptyEvidenceRejected = false;
    try {
      RootCauseAnalysisEngine.confirmCause(rca, '', 'Empty evidence', 'eng-lead');
    } catch {
      emptyEvidenceRejected = true;
    }
    rca = RootCauseAnalysisEngine.confirmCause(
      rca,
      'evidence://spc/drift-063.json',
      'Confirmed progressive flank wear > 0.12mm',
      'eng-lead'
    );
    verifications.rcaEvidenceConfirmationAndGuard =
      rca.status === 'CONFIRMED' && emptyEvidenceRejected ? 'PASS' : 'FAIL';

    // 6. Disposition authorization + short justification rejection
    let shortJustificationBlocked = false;
    try {
      DispositionEngine.authorizeDisposition({
        ncrId: ncr.ncrId,
        disposition: 'REWORK',
        justification: 'too short',
        authorizedEngineerId: 'eng-lead'
      });
    } catch {
      shortJustificationBlocked = true;
    }
    const disp = DispositionEngine.authorizeDisposition({
      ncrId: ncr.ncrId,
      disposition: 'REWORK',
      justification: 'Re-machine bore finish pass after insert indexing and offset calibration.',
      authorizedEngineerId: 'eng-lead'
    });
    verifications.dispositionAuthorizationAndGuard =
      disp.signatureHash.startsWith('sig-engineer-') && shortJustificationBlocked ? 'PASS' : 'FAIL';

    // 7. Corrective & Preventive Actions + Change Impact Assessment
    let capa = CorrectiveActionEngine.issueCorrectiveAction({
      ncrId: ncr.ncrId,
      description: 'Replace carbide finishing insert and apply -0.004mm Z/D offset.',
      owner: 'mfg-eng-2',
      dueDate: '2026-09-01'
    });
    capa = CorrectiveActionEngine.submitEvidence(capa, 'evidence://cam/offset-patch-063.nc');
    capa = CorrectiveActionEngine.approveExecution(capa, true, 'qa-manager-1', 'Verified first article');
    capa = CorrectiveActionEngine.scoreEffectiveness(capa, 'EXCELLENT');

    const prevAction = PreventiveActionEngine.approveExecution(
      PreventiveActionEngine.issuePreventiveAction({
        ncrId: ncr.ncrId,
        description: 'Enforce 30-minute tool wear laser check interval.',
        owner: 'mfg-eng-2',
        dueDate: '2026-09-15'
      }),
      true,
      'qa-manager-1',
      'SOP updated'
    );
    const impact = ChangeImpactEngine.assessChangeImpact({
      ncrId: ncr.ncrId,
      rootCauseCategoryId: 'tooling',
      assessedBy: 'mfg-eng-2'
    });
    verifications.capaPacaAndChangeImpact =
      capa.effectivenessRating === 'EXCELLENT' &&
      prevAction.approvalStatus === 'APPROVED' &&
      impact.impactLevel === 'PROCESS_REVALIDATION' &&
      impact.requiresRevalidation
        ? 'PASS'
        : 'FAIL';

    // 8. Closed-loop Requalification + Negative SPC ordering guard
    let reqLog = RequalificationEngine.initiateRequalification({
      ncrId: ncr.ncrId,
      correctiveActionId: capa.actionId,
      newPartSerial: 'SN-AL-063-003',
      newJobId: 'job-063-requal'
    });
    let prematureSpcBlocked = false;
    try {
      RequalificationEngine.verifySPCControl(reqLog, true);
    } catch {
      prematureSpcBlocked = true;
    }
    reqLog = RequalificationEngine.verifyMetrology(reqLog, 'SECP-PROD-REQ-063');
    reqLog = RequalificationEngine.verifySPCControl(reqLog, true);
    reqLog = RequalificationEngine.finalizeRequalification(reqLog);
    verifications.requalificationClosedLoop =
      reqLog.effectivenessStatus === 'EFFECTIVE_VERIFIED' && prematureSpcBlocked ? 'PASS' : 'FAIL';

    // 9. Provenance sealing
    const cert = NCRProvenanceEngine.issueCertificate(ncr, releasedHold, disp, 2);
    verifications.ncrProvenanceCertificateSealed =
      cert.provenanceHash.startsWith('sha256-ncr-cert-') && cert.capaCount === 2 ? 'PASS' : 'FAIL';

    const totalVerifications = Object.keys(verifications).length;
    const passedCount = Object.values(verifications).filter(v => v === 'PASS').length;
    const overallStatus: 'PASS' | 'FAIL' = passedCount === totalVerifications ? 'PASS' : 'FAIL';

    return {
      passed: overallStatus === 'PASS',
      gateId: 'HardAcceptanceGate063',
      overallStatus,
      passedCount,
      totalVerifications,
      verifications,
      sampleNcrReport: {
        partSerial: ncr.partSerial || 'SN-AL-063-001',
        machineId: ncr.machineId || 'cnc-mazak-5',
        disposition: disp.disposition,
        capaAssigned: capa.description,
        requalificationStatus: reqLog.effectivenessStatus
      },
      provenanceHash: cert.provenanceHash
    };
  }

  public static async runGateVerification(): Promise<Gate063Report> {
    return this.executeGate();
  }
}
