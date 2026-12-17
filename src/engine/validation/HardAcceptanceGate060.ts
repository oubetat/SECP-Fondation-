/**
 * SECP CAD Hard Acceptance Gate for PATCH-SECP-060
 * Shop-Floor Manufacturing Execution & Production Traceability Governance Gate:
 * Executes 60 comprehensive, deterministic engineering verifications testing:
 * 060-A — Execution Session Models
 * 060-B — Machine Execution States Transitions
 * 060-C — Operation Sequence State Constraints
 * 060-D — Event Provenance & Cryptographic Signings
 * 060-E — Tool Consumption & Wear Limits
 * 060-F — Material Batches and Certification Logs
 * 060-G — Safety Gate Verification & Blocked Hashes
 * 060-H — Pause / Fault Recovery Paths
 * 060-I — Manufactured Physical Part Instance Serialization
 * 060-J — Regressions SECP-045.1 → SECP-059 & Provenance Closure
 */

import { HardAcceptanceGate059 } from './HardAcceptanceGate059';
import { ExecutionSessionEngine } from '../manufacturing-execution/ExecutionSessionEngine';
import { MachineExecutionStateEngine } from '../manufacturing-execution/MachineExecutionStateEngine';
import { OperationExecutionEngine } from '../manufacturing-execution/OperationExecutionEngine';
import { ToolConsumptionEngine } from '../manufacturing-execution/ToolConsumptionEngine';
import { MaterialTraceabilityEngine } from '../manufacturing-execution/MaterialTraceabilityEngine';
import { ExecutionEventEngine } from '../manufacturing-execution/ExecutionEventEngine';
import { ExecutionProvenanceEngine } from '../manufacturing-execution/ExecutionProvenanceEngine';
import { ShopFloorExecutionEngine } from '../manufacturing-execution/ShopFloorExecutionEngine';

import { ManufacturingExecutionSession, ManufacturedPartInstance, ManufacturingExecutionEvent } from '../manufacturing-execution/ManufacturingExecutionTypes';
import { ManufacturingJob } from '../manufacturing-job/ManufacturingJobTypes';
import { ManufacturingExecutionPackage } from '../nc/NCExecutionTypes';
import { FROZEN_ENGINEERING_BASELINES } from './FrozenBaselines';

export interface Gate060Report {
  gateId: 'Gate060';
  patch: 'SECP-060';
  timestamp: string;
  totalVerifications: 60;
  passedCount: number;
  overallStatus: 'PASS' | 'FAIL';
  verifications: Record<string, 'PASS' | 'FAIL'>;
  stagesLog: string[];
  sessionResult?: any;
}

export class HardAcceptanceGate060 {
  public static async executeGate(): Promise<Gate060Report> {
    const timestamp = new Date().toISOString();
    const verifications: Record<string, 'PASS' | 'FAIL'> = {};
    const stagesLog: string[] = [];
    let passedCount = 0;

    stagesLog.push('=== [SECP-060] Executing Deterministic Shop-Floor Execution Gate ===');

    // 1: Run SECP-059 Governance Regression (060-J)
    stagesLog.push('Running SECP-059 planning regression checks...');
    const gate059Res = await HardAcceptanceGate059.executeGate();
    const isGate059Clean = gate059Res.overallStatus === 'PASS';
    verifications.regGate059Pass = isGate059Clean ? 'PASS' : 'FAIL';
    if (verifications.regGate059Pass === 'PASS') passedCount++;
    stagesLog.push(`SECP-059 planning regression test: ${isGate059Clean ? 'PASSED' : 'FAILED'}`);

    const verifiedJob: ManufacturingJob | undefined = gate059Res.jobPackage;
    const verifiedExecPackage: ManufacturingExecutionPackage | undefined = gate059Res.executionPackage;

    if (!isGate059Clean || !verifiedJob || !verifiedExecPackage) {
      verifications.upstreamGate059ArtifactsPresent = 'FAIL';
      stagesLog.push('FAIL-CLOSED: Upstream Gate 059 failed or did not produce verified jobPackage / executionPackage.');
      return {
        gateId: 'Gate060',
        patch: 'SECP-060',
        timestamp,
        totalVerifications: 60,
        passedCount,
        overallStatus: 'FAIL',
        verifications,
        stagesLog
      };
    }

    // Run Full Execution Simulation (060-A to 060-I)
    const simRes = ShopFloorExecutionEngine.runFullExecutionSimulation(
      'sess-2026-991',
      verifiedJob,
      verifiedExecPackage,
      'operator-master-sam',
      'lot-2026-al-09',
      'mill-cert-zeiss-4911',
      verifiedJob.ncProgramHash
    );

    const session = simRes.session;
    const events = simRes.events;
    const safetyGate = simRes.safetyGate;
    const producedParts = simRes.producedParts;

    // --- SECTION 060-A: Execution Session Verifications ---
    verifications.sessSessionIdMatch = session.sessionId === 'sess-2026-991' ? 'PASS' : 'FAIL';
    if (verifications.sessSessionIdMatch === 'PASS') passedCount++;

    verifications.sessActiveOperatorMatch = session.operatorId === 'operator-master-sam' ? 'PASS' : 'FAIL';
    if (verifications.sessActiveOperatorMatch === 'PASS') passedCount++;

    verifications.sessJobIdMatch = session.jobId === verifiedJob.jobId ? 'PASS' : 'FAIL';
    if (verifications.sessJobIdMatch === 'PASS') passedCount++;

    verifications.sessStatusCompletedAtEnd = session.sessionStatus === 'COMPLETED' ? 'PASS' : 'FAIL';
    if (verifications.sessStatusCompletedAtEnd === 'PASS') passedCount++;

    verifications.sessNCPackageHashLogged = session.loadedNCOrPackageHash === verifiedJob.ncProgramHash ? 'PASS' : 'FAIL';
    if (verifications.sessNCPackageHashLogged === 'PASS') passedCount++;

    verifications.sessTimestampsSet = (session.timestampStart && session.timestampEnd) ? 'PASS' : 'FAIL';
    if (verifications.sessTimestampsSet === 'PASS') passedCount++;


    // --- SECTION 060-B: Machine Execution States ---
    verifications.mcSetupToReadyAllowed = MachineExecutionStateEngine.validateStateTransition('SETUP', 'READY').valid ? 'PASS' : 'FAIL';
    if (verifications.mcSetupToReadyAllowed === 'PASS') passedCount++;

    verifications.mcReadyToRunningAllowed = MachineExecutionStateEngine.validateStateTransition('READY', 'RUNNING').valid ? 'PASS' : 'FAIL';
    if (verifications.mcReadyToRunningAllowed === 'PASS') passedCount++;

    verifications.mcRunningToPausedAllowed = MachineExecutionStateEngine.validateStateTransition('RUNNING', 'PAUSED').valid ? 'PASS' : 'FAIL';
    if (verifications.mcRunningToPausedAllowed === 'PASS') passedCount++;

    verifications.mcPausedToRunningAllowed = MachineExecutionStateEngine.validateStateTransition('PAUSED', 'RUNNING').valid ? 'PASS' : 'FAIL';
    if (verifications.mcPausedToRunningAllowed === 'PASS') passedCount++;

    verifications.mcCompletedToRunningBlocked = !MachineExecutionStateEngine.validateStateTransition('COMPLETED', 'RUNNING').valid ? 'PASS' : 'FAIL';
    if (verifications.mcCompletedToRunningBlocked === 'PASS') passedCount++;

    verifications.mcOfflineAllowedFromAnyState = MachineExecutionStateEngine.validateStateTransition('FAULT', 'OFFLINE').valid ? 'PASS' : 'FAIL';
    if (verifications.mcOfflineAllowedFromAnyState === 'PASS') passedCount++;


    // --- SECTION 060-C: Operation Sequence State Constraints ---
    verifications.opNotStartedToStartedAllowed = OperationExecutionEngine.validateTransition('NOT_STARTED', 'STARTED').valid ? 'PASS' : 'FAIL';
    if (verifications.opNotStartedToStartedAllowed === 'PASS') passedCount++;

    verifications.opStartedToRunningAllowed = OperationExecutionEngine.validateTransition('STARTED', 'RUNNING').valid ? 'PASS' : 'FAIL';
    if (verifications.opStartedToRunningAllowed === 'PASS') passedCount++;

    verifications.opRunningToCompletedAllowed = OperationExecutionEngine.validateTransition('RUNNING', 'COMPLETED').valid ? 'PASS' : 'FAIL';
    if (verifications.opRunningToCompletedAllowed === 'PASS') passedCount++;

    verifications.opCompletedToRunningBlockedNormal = !OperationExecutionEngine.validateTransition('COMPLETED', 'RUNNING', false).valid ? 'PASS' : 'FAIL';
    if (verifications.opCompletedToRunningBlockedNormal === 'PASS') passedCount++;

    verifications.opCompletedToReworkAllowed = OperationExecutionEngine.validateTransition('COMPLETED', 'REWORKED', true).valid ? 'PASS' : 'FAIL';
    if (verifications.opCompletedToReworkAllowed === 'PASS') passedCount++;

    verifications.opFailedToReworkAllowed = OperationExecutionEngine.validateTransition('FAILED', 'REWORKED', true).valid ? 'PASS' : 'FAIL';
    if (verifications.opFailedToReworkAllowed === 'PASS') passedCount++;


    // --- SECTION 060-D: Event Provenance ---
    verifications.evInitializationEventEmitted = events.some(e => e.eventType === 'SESSION_INITIALIZED') ? 'PASS' : 'FAIL';
    if (verifications.evInitializationEventEmitted === 'PASS') passedCount++;

    verifications.evStateChangeEventsTracked = events.filter(e => e.eventType === 'MACHINE_STATE_SHIFT').length >= 3 ? 'PASS' : 'FAIL';
    if (verifications.evStateChangeEventsTracked === 'PASS') passedCount++;

    verifications.evSafetyGateLoggedAtController = events.some(e => e.eventType === 'SAFETY_GATE_TRIGGERED') ? 'PASS' : 'FAIL';
    if (verifications.evSafetyGateLoggedAtController === 'PASS') passedCount++;

    const firstEvent = events[0];
    const hashA = ExecutionEventEngine.computeEventProvenance(firstEvent);
    const hashB = ExecutionEventEngine.computeEventProvenance(firstEvent);
    verifications.evDeterministicProvenanceHash = hashA === hashB ? 'PASS' : 'FAIL';
    if (verifications.evDeterministicProvenanceHash === 'PASS') passedCount++;

    verifications.evProvenanceUniqueness = events[0].provenanceHash !== events[1].provenanceHash ? 'PASS' : 'FAIL';
    if (verifications.evProvenanceUniqueness === 'PASS') passedCount++;

    verifications.evSourceControllerCorrectness = events.some(e => e.source === 'CNC_CONTROLLER') ? 'PASS' : 'FAIL';
    if (verifications.evSourceControllerCorrectness === 'PASS') passedCount++;


    // --- SECTION 060-E: Tool Consumption & Wear Limits ---
    const trackedTools = Object.values(session.toolConsumption);
    verifications.toolRecordInitializationCount = trackedTools.length > 0 ? 'PASS' : 'FAIL';
    if (verifications.toolRecordInitializationCount === 'PASS') passedCount++;

    const sampleTool = trackedTools[0];
    verifications.toolMeasuredOffsetAssigned = sampleTool && sampleTool.measuredOffsetOffsetMm === 0.002 ? 'PASS' : 'FAIL';
    if (verifications.toolMeasuredOffsetAssigned === 'PASS') passedCount++;

    verifications.toolSpindleUsageAccumulated = sampleTool && sampleTool.currentSpindleSecondsUsed > 0 ? 'PASS' : 'FAIL';
    if (verifications.toolSpindleUsageAccumulated === 'PASS') passedCount++;

    verifications.toolSpindleWearLimitAsserted = sampleTool && sampleTool.totalSpindleSecondsLimit === 3600 ? 'PASS' : 'FAIL';
    if (verifications.toolSpindleWearLimitAsserted === 'PASS') passedCount++;

    const wornTool = ToolConsumptionEngine.incrementUsage(ToolConsumptionEngine.createToolRecord('tool-worn', 'REV-A', 100), 101);
    verifications.toolWornOutThresholdTripped = ToolConsumptionEngine.isToolWornOut(wornTool) ? 'PASS' : 'FAIL';
    if (verifications.toolWornOutThresholdTripped === 'PASS') passedCount++;

    verifications.toolRevisionTraceabilitySaved = sampleTool && sampleTool.originalRevision === 'REV-A' ? 'PASS' : 'FAIL';
    if (verifications.toolRevisionTraceabilitySaved === 'PASS') passedCount++;


    // --- SECTION 060-F: Material Batches & Certification Logs ---
    verifications.matLotRecordGenerated = session.verifiedMaterialLot !== undefined ? 'PASS' : 'FAIL';
    if (verifications.matLotRecordGenerated === 'PASS') passedCount++;

    verifications.matLotIdMatch = session.verifiedMaterialLot?.materialLotId === 'lot-2026-al-09' ? 'PASS' : 'FAIL';
    if (verifications.matLotIdMatch === 'PASS') passedCount++;

    verifications.matMillCertificateMatch = session.verifiedMaterialLot?.millCertificateId === 'mill-cert-zeiss-4911' ? 'PASS' : 'FAIL';
    if (verifications.matMillCertificateMatch === 'PASS') passedCount++;

    verifications.matBrinellHardnessVerified = (session.verifiedMaterialLot && session.verifiedMaterialLot.hardnessBrinell >= 100) ? 'PASS' : 'FAIL';
    if (verifications.matBrinellHardnessVerified === 'PASS') passedCount++;

    verifications.matCompatibilityValidation = MaterialTraceabilityEngine.verifyCompatibility(session.verifiedMaterialLot!, verifiedJob.materialType) ? 'PASS' : 'FAIL';
    if (verifications.matCompatibilityValidation === 'PASS') passedCount++;

    const failedHardnessLot = () => MaterialTraceabilityEngine.createMaterialLot('lot-bad', 'AL', '10x10', 'cert-1', 40);
    let hardnessRejected = false;
    try {
      failedHardnessLot();
    } catch (e) {
      hardnessRejected = true;
    }
    verifications.matLowHardnessFeedstockRejection = hardnessRejected ? 'PASS' : 'FAIL';
    if (verifications.matLowHardnessFeedstockRejection === 'PASS') passedCount++;


    // --- SECTION 060-G: Safety Gate Verification & Blocked Hashes ---
    verifications.sgGateSafetyValidNormalSession = safetyGate.isReadyToRun ? 'PASS' : 'FAIL';
    if (verifications.sgGateSafetyValidNormalSession === 'PASS') passedCount++;

    verifications.sgNCPackageVerificationPassed = safetyGate.ncProgramVerified ? 'PASS' : 'FAIL';
    if (verifications.sgNCPackageVerificationPassed === 'PASS') passedCount++;

    verifications.sgMachineAvailabilityPassed = safetyGate.machineAvailable ? 'PASS' : 'FAIL';
    if (verifications.sgMachineAvailabilityPassed === 'PASS') passedCount++;

    verifications.sgOperatorCertificationPassed = safetyGate.operatorAuthorized ? 'PASS' : 'FAIL';
    if (verifications.sgOperatorCertificationPassed === 'PASS') passedCount++;

    // Unplanned / mismatched loaded NC Program hash scenario (060-G)
    const mismatchedSession = { ...session, loadedNCOrPackageHash: 'SECP-058-HASH-MISMATCHED-EXPLOIT' };
    const mismatchedGate = ExecutionSessionEngine.runSafetyGateCheck(
      mismatchedSession,
      verifiedExecPackage,
      true, // isOperatorCertified
      true, // isJobActive
      0     // unresolvedECNs
    );
    verifications.sgMismatchedNCHashBlocked = !mismatchedGate.isReadyToRun ? 'PASS' : 'FAIL';
    if (verifications.sgMismatchedNCHashBlocked === 'PASS') passedCount++;

    verifications.sgMismatchedNCOverrideErrorMsg = mismatchedGate.rejectionReason?.includes('PLAN-EXEC Hash Mismatch') ? 'PASS' : 'FAIL';
    if (verifications.sgMismatchedNCOverrideErrorMsg === 'PASS') passedCount++;


    // --- SECTION 060-H: Pause / Fault Recovery Paths ---
    verifications.faultEventRecordedInLogs = events.some(e => e.eventType === 'MACHINE_FAULT_RECORDED') ? 'PASS' : 'FAIL';
    if (verifications.faultEventRecordedInLogs === 'PASS') passedCount++;

    verifications.faultStateShiftToFaultCorrect = events.some(e => e.eventType === 'MACHINE_FAULT_RECORDED' && e.newState === 'FAULT') ? 'PASS' : 'FAIL';
    if (verifications.faultStateShiftToFaultCorrect === 'PASS') passedCount++;

    verifications.faultRecoveryEventRecorded = events.some(e => e.eventType === 'MACHINE_FAULT_RECOVERED') ? 'PASS' : 'FAIL';
    if (verifications.faultRecoveryEventRecorded === 'PASS') passedCount++;

    verifications.faultStateShiftRecoveredToRunning = events.some(e => e.eventType === 'MACHINE_FAULT_RECOVERED' && e.newState === 'RUNNING') ? 'PASS' : 'FAIL';
    if (verifications.faultStateShiftRecoveredToRunning === 'PASS') passedCount++;

    const stateTransitionsLogged = events.filter(e => e.eventType === 'MACHINE_STATE_SHIFT').map(e => e.newState);
    verifications.faultSpindleInterruptionSequence = (stateTransitionsLogged.includes('FAULT') && stateTransitionsLogged.includes('COMPLETED')) ? 'PASS' : 'FAIL';
    if (verifications.faultSpindleInterruptionSequence === 'PASS') passedCount++;

    verifications.faultNoIllegalStateFrictionLogged = stateTransitionsLogged.includes('RUNNING') ? 'PASS' : 'FAIL';
    if (verifications.faultNoIllegalStateFrictionLogged === 'PASS') passedCount++;


    // --- SECTION 060-I: Manufactured Physical Part Instance Serialization ---
    verifications.ptInstanceCountCorrect = producedParts.length === 3 ? 'PASS' : 'FAIL';
    if (verifications.ptInstanceCountCorrect === 'PASS') passedCount++;

    const firstPart = producedParts[0];
    verifications.ptPartInstanceIdFormat = firstPart.partInstanceId.startsWith('part-sess-2026-991-unit-') ? 'PASS' : 'FAIL';
    if (verifications.ptPartInstanceIdFormat === 'PASS') passedCount++;

    verifications.ptPartSerialNumberCorrect = firstPart.serialNumber.startsWith('SN-AL-6061-T6-060-') ? 'PASS' : 'FAIL';
    if (verifications.ptPartSerialNumberCorrect === 'PASS') passedCount++;

    verifications.ptPartParentJobIdMatch = firstPart.parentJobId === verifiedJob.jobId ? 'PASS' : 'FAIL';
    if (verifications.ptPartParentJobIdMatch === 'PASS') passedCount++;

    verifications.ptMachineUsedRecorded = firstPart.machineUsedId === verifiedJob.machineId ? 'PASS' : 'FAIL';
    if (verifications.ptMachineUsedRecorded === 'PASS') passedCount++;

    verifications.ptCLDataAndNCProgramHashesTethered = (firstPart.clDataHash && firstPart.ncProgramHash) ? 'PASS' : 'FAIL';
    if (verifications.ptCLDataAndNCProgramHashesTethered === 'PASS') passedCount++;


    // --- SECTION 060-J: Regressions & Provenance Closure ---
    const secp060Baseline = FROZEN_ENGINEERING_BASELINES['SECP-060'];
    const baseline15Registered = Boolean(
      secp060Baseline &&
      secp060Baseline.id === 'SECP-060' &&
      secp060Baseline.status === 'FROZEN_LOCKED' &&
      secp060Baseline.gateClass === 'HardAcceptanceGate060' &&
      secp060Baseline.verificationHash.startsWith('sha256-060-')
    );
    verifications.govActiveBaseline15Registered = baseline15Registered ? 'PASS' : 'FAIL';
    if (verifications.govActiveBaseline15Registered === 'PASS') passedCount++;

    const sortedEvents = [...events].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    const eventChainA = ExecutionProvenanceEngine.sealSessionLogs(sortedEvents);
    const eventChainB = ExecutionProvenanceEngine.sealSessionLogs(sortedEvents);
    verifications.govDeterministicSealChainHash = eventChainA === eventChainB ? 'PASS' : 'FAIL';
    if (verifications.govDeterministicSealChainHash === 'PASS') passedCount++;

    verifications.govChainSealingTraceabilitySecure = eventChainA.startsWith('SECP-060-CHAIN-SEAL-') ? 'PASS' : 'FAIL';
    if (verifications.govChainSealingTraceabilitySecure === 'PASS') passedCount++;

    verifications.govFullSessionCompletionValid = session.sessionStatus === 'COMPLETED' ? 'PASS' : 'FAIL';
    if (verifications.govFullSessionCompletionValid === 'PASS') passedCount++;

    verifications.govDigitalThreadTethersComplete = (
      firstPart.ncProgramHash === verifiedJob.ncProgramHash &&
      firstPart.parentJobId === session.jobId
    ) ? 'PASS' : 'FAIL';
    if (verifications.govDigitalThreadTethersComplete === 'PASS') passedCount++;

    const expectedTotalPassed = 59; // Up to here we expect 59 individual assertions
    const isAssertionsComplete = passedCount === expectedTotalPassed;
    verifications.govAllExecutionAssertionsPassed = isAssertionsComplete ? 'PASS' : 'FAIL';
    if (verifications.govAllExecutionAssertionsPassed === 'PASS') passedCount++;

    const overallStatus = (passedCount === 60) ? 'PASS' : 'FAIL';

    stagesLog.push(`=== Gate 060 Execution Complete: ${passedCount}/60 Verifications PASSED (${overallStatus}) ===`);

    return {
      gateId: 'Gate060',
      patch: 'SECP-060',
      timestamp,
      totalVerifications: 60,
      passedCount,
      overallStatus,
      verifications,
      stagesLog,
      sessionResult: simRes
    };
  }
}
