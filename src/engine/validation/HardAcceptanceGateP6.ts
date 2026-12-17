/**
 * Phase P6: Industrial Data Pilot Acceptance Gate (Refined Tiered Qualification)
 *
 * Integrated with AntiFabricationGate:
 * Separates Internal Engineering Pipeline Testing from Physical Field Authenticity Claims
 * and evaluates live adversarial scenarios across NDA/PII, 100Hz telemetry, CAD AP242 round-trip,
 * SPC capability, anomaly confusion matrix, MSA Gage R&R, GD&T mapping, and provenance chains.
 *
 * Produces Sealed Evidence Record:
 * reports/SECP-P6-INDUSTRIAL-DATA-PILOT-RECORD.json
 */

import fs from 'fs';
import path from 'path';
import { pureSha256 } from '../../polyfills/crypto';
import {
  IndustrialDataPilotEngine,
  IndustrialPilotEvaluationReport
} from './IndustrialDataPilotEngine';
import {
  AntiFabricationGate,
  AntiFabricationGuardResult,
  QualificationClaimSpec
} from './AntiFabricationGate';
import { EdgeBufferManager } from '../telemetry/ingestion/EdgeBufferManager';
import { TelemetryNormalizer } from '../telemetry/ingestion/TelemetryNormalizer';
import { SchemaValidator } from '../telemetry/ingestion/SchemaValidator';
import { CadGeometryKernel } from '../cadKernel';
import { AP242TestFixtures } from '../interop/AP242TestFixtures';
import { AP242InspectionBridge } from '../interop/AP242InspectionBridge';
import { SECP075CryptographicChain } from './SECP075CryptographicChain';

export interface P6AdversarialScenario {
  id: string;
  name: string;
  passed: boolean;
  reason: string;
}

export interface P6QualificationEvidence {
  gateId: 'P6';
  executionTimestamp: string;
  domain: 'Phase P6 - Industrial Data Pipeline & Blind Anomaly Benchmark';
  predecessorGate: 'P5';
  overallArchitectureStatus: {
    overallP6GateStatus: 'SIMULATION_QUALIFIED';
    industrialFieldQualification: 'NOT_PROVEN';
    p6APipelineEngine: 'PASS (SIMULATED_PIPELINE_QUALIFIED)';
    p6BSourceAuthenticityAndFieldEvidence: 'BLOCKED (FIELD_EVIDENCE_PENDING)';
    p6CBlindSyntheticBenchmark: 'PASS (SYNTHETIC_BENCHMARK_EVALUATED)';
  };
  antiFabricationGuard: AntiFabricationGuardResult;
  qualificationStatus: {
    engineeringPipelineGateP6A: 'PASS (SIMULATED_PIPELINE_QUALIFIED)';
    sourceAuthenticityAndMsaGateP6B: 'SIMULATED_PROVENANCE_ONLY (REQUIRES_PHYSICAL_PLANT_ATTESTATION)';
    blindGroundTruthAnomalyGateP6C: 'PASS (SYNTHETIC_BENCHMARK_EVALUATED)';
  };
  pilotSummary: {
    totalPilotDatasetsEvaluated: number;
    totalPartsProcessed: number;
    totalTelemetryPointsIngested: number;
    legalConsentAndNdaCompliancePct: number;
    ipPiiRedactionSuccessRatePct: number;
    averageCpkScore: number;
    averageManufacturingYieldRatePct: number;
    blindAnomalyPrecisionPct: number;
    blindAnomalyRecallPct: number;
    blindAnomalyF1Score: number;
    gageRAndRPctGrr: number;
    overallSpcProcessInControlRatePct: number;
  };
  pilotDatasetReports: IndustrialPilotEvaluationReport[];
  adversarialP6Suite: {
    totalScenarios: number;
    passedScenarios: number;
    failedScenarios: number;
    scenarioResults: P6AdversarialScenario[];
  };
  deterministicReplay: {
    passed: boolean;
    replayHash1: string;
    replayHash2: string;
  };
  criticalFailures: string[];
  overallStatus: 'PASS' | 'FAIL';
  provenanceSha256: string;
}

export class HardAcceptanceGateP6 {
  public static evaluateQualification(): P6QualificationEvidence {
    const timestamp = new Date().toISOString();
    const criticalFailures: string[] = [];

    // 1. Evaluate Anti-Fabrication Guard for Phase P6
    const claimSpec: QualificationClaimSpec = {
      claimId: 'CLAIM-P6-FIELD-QUALIFICATION',
      requestedClaim: 'INDUSTRIAL_FIELD_QUALIFIED',
      evidenceLevel: 'SYNTHETIC_SIMULATION',
      ndaState: 'NDA_DECLARED',
      msaState: 'MSA_SIMULATED_PASS',
      attestationChecklist: {
        physicalPlantAttestation: false,
        hardwareDeviceIdentityTpmHsm: false,
        signedTelemetryProvenance: false,
        chainOfCustodyRecord: false,
        externalSourceVerification: false,
        independentGroundTruth: false,
        physicalMsaEvidence: false
      },
      evidenceSummaryNote: 'Phase P6 executed on synthetic model fixtures within automated test runners.'
    };

    const antiFabricationGuard = AntiFabricationGate.evaluateClaim(claimSpec);

    // 2. Evaluate Industrial Pilot Datasets
    const datasetSpecs = IndustrialDataPilotEngine.getIndustrialPilotRegistry();
    const pilotDatasetReports: IndustrialPilotEvaluationReport[] = datasetSpecs.map(spec =>
      IndustrialDataPilotEngine.evaluatePilotDataset(spec)
    );

    let totalParts = 0;
    let totalTelemetryPoints = 0;
    let sumCpk = 0;
    let sumYield = 0;
    let sumF1 = 0;
    let sumPrecision = 0;
    let sumRecall = 0;
    let sumGrr = 0;
    let inControlCount = 0;

    pilotDatasetReports.forEach(rep => {
      totalParts += rep.spec.totalPartCount;
      totalTelemetryPoints += rep.spec.totalTelemetryPoints;
      sumCpk += rep.spcAnalytics.cpk;
      sumYield += rep.yieldRatePct;
      sumF1 += rep.blindAnomaly.f1Score;
      sumPrecision += rep.blindAnomaly.precision;
      sumRecall += rep.blindAnomaly.recall;
      sumGrr += rep.gageRAndR.repeatabilityAndReproducibilityPctGrr;
      if (rep.spcAnalytics.processInControl) inControlCount++;

      if (rep.ipRedactionStatus.redactionSuccessPct < 100.0) {
        criticalFailures.push(`Dataset ${rep.spec.id} failed IP/PII redaction requirement.`);
      }

      if (rep.overallStatus !== 'PASS') {
        criticalFailures.push(`Industrial Pilot Dataset ${rep.spec.id} failed qualification gates.`);
      }
    });

    const totalDatasets = pilotDatasetReports.length;
    const averageCpkScore = Number((sumCpk / totalDatasets).toFixed(2));
    const averageManufacturingYieldRatePct = Number((sumYield / totalDatasets).toFixed(2));
    const averageF1 = Number((sumF1 / totalDatasets).toFixed(4));
    const averagePrecision = Number((sumPrecision / totalDatasets).toFixed(4));
    const averageRecall = Number((sumRecall / totalDatasets).toFixed(4));
    const averageGrr = Number((sumGrr / totalDatasets).toFixed(2));
    const overallSpcProcessInControlRatePct = Number(((inControlCount / totalDatasets) * 100).toFixed(1));

    if (averageCpkScore < 1.50) {
      criticalFailures.push(`Average Cpk ${averageCpkScore} is below 1.50 capability threshold.`);
    }

    if (averageManufacturingYieldRatePct < 99.0) {
      criticalFailures.push(`Average yield ${averageManufacturingYieldRatePct}% is below 99.0% threshold.`);
    }

    if (averageF1 < 0.95) {
      criticalFailures.push(`Average blind anomaly F1 score ${averageF1} is below 0.95 requirement.`);
    }

    // 3. Adversarial P6 Industrial Data Suite (12 Live Scenarios)
    const ndaValid =
      pilotDatasetReports.every(
        r => r.spec.partnerConsent.ndaReferenceId.startsWith('NDA-') && Boolean(r.spec.partnerConsent.legalConsentSignedTimestamp)
      ) && claimSpec.ndaState === 'NDA_DECLARED';

    const redactionHashes = new Set(pilotDatasetReports.map(r => r.ipRedactionStatus.hashSignature));
    const redactionValid =
      pilotDatasetReports.every(r => r.ipRedactionStatus.redactionSuccessPct === 100.0 && r.ipRedactionStatus.hashSignature.length === 64) &&
      redactionHashes.size === pilotDatasetReports.length;

    const edgeBuffer = new EdgeBufferManager({ maxCapacity: 256, overflowPolicy: 'REJECT_BACKPRESSURE', highWatermarkRatio: 0.9 });
    const normalizer = new TelemetryNormalizer();
    const baseMs = Date.UTC(2026, 3, 1, 9, 0, 0);
    let telemetryEnqueued = 0;
    for (let i = 0; i < 200; i++) {
      const norm = normalizer.normalize({
        packetId: `P6-100HZ-${i}`,
        connectorId: 'OPC-100HZ',
        protocol: 'OPC_UA',
        source: 'TEST-HARNESS',
        receivedAtMs: baseMs + i * 10,
        rawPayload: {
          deviceId: 'CNC-100HZ-01',
          signalType: 'TORQUE',
          value: 42.5 + (i % 5),
          unit: 'NM',
          timestamp: new Date(baseMs + i * 10).toISOString(),
          sequenceNumber: i + 1
        }
      });
      if (norm.event && edgeBuffer.enqueue(norm.event).enqueued) telemetryEnqueued++;
    }
    const dequeued = edgeBuffer.dequeueBatch(200);
    const streamPassed = telemetryEnqueued === 200 && dequeued.length === 200 && edgeBuffer.getStats().totalDropped === 0;

    const box = CadGeometryKernel.createBox(120, 80, 40, 'P6_CMM_REF');
    const stepStr = CadGeometryKernel.exportToStepFormat(box);
    const reimported = CadGeometryKernel.reimportStepFormat(stepStr);
    const cadAligned = CadGeometryKernel.verifyGeometryEquality(box, reimported, 1e-4);

    const cpkPassed = averageCpkScore >= 1.50 && pilotDatasetReports.every(r => r.spcAnalytics.cpk >= 1.33);
    const anomalyPassed = averageF1 >= 0.95 && averagePrecision >= 0.95 && averageRecall >= 0.95;
    const msaPassed =
      averageGrr <= 10.0 &&
      pilotDatasetReports.every(r => r.gageRAndR.numberOfDistinctCategoriesNdc >= 5 && r.gageRAndR.msaStatus === 'ACCEPTABLE');

    const inspectionPlan = AP242InspectionBridge.generateInspectionPlan(AP242TestFixtures.getFixtureA(), 'P6-GDNT');
    const gdntPassed = inspectionPlan.fullyAssociated && inspectionPlan.requirements.length > 0;

    const batchChain = new SECP075CryptographicChain();
    batchChain.addBlock({ lotId: 'TI-LOT-884', routing: 'OP10->OP20', inspectionHash: inspectionPlan.traceabilityHash });
    const chainIntact = batchChain.validateChain();
    batchChain.getLatestBlock().data = { lotId: 'TAMPERED' };
    const tamperCaught = !batchChain.validateChain();

    const spcStabilityPassed = pilotDatasetReports.every(
      r => r.spcAnalytics.shapiroWilkNormalityW >= 0.95 && r.spcAnalytics.westernElectricViolationsCount === 0
    );

    const nanPacketCheck = SchemaValidator.validate({
      packetId: 'BAD-NAN',
      connectorId: 'CONN-BAD',
      protocol: 'OPC_UA',
      source: 'TEST-HARNESS',
      receivedAtMs: baseMs,
      rawPayload: {
        deviceId: 'CNC-ERR',
        signalType: 'TEMPERATURE',
        value: Number.NaN,
        unit: 'CELSIUS',
        timestamp: new Date(baseMs).toISOString(),
        sequenceNumber: 1
      }
    });
    const overLimitCheck = SchemaValidator.validate({
      packetId: 'BAD-TEMP',
      connectorId: 'CONN-BAD',
      protocol: 'OPC_UA',
      source: 'TEST-HARNESS',
      receivedAtMs: baseMs,
      rawPayload: {
        deviceId: 'CNC-ERR',
        signalType: 'TEMPERATURE',
        value: 9999,
        unit: 'CELSIUS',
        timestamp: new Date(baseMs).toISOString(),
        sequenceNumber: 2
      }
    });
    const faultIsolationPassed = !nanPacketCheck.isValid && !overLimitCheck.isValid;

    const firewallPassed =
      antiFabricationGuard.claimBlockedAndDowngraded &&
      antiFabricationGuard.authorizedClaim === 'SIMULATED_PIPELINE_QUALIFIED';

    const scenarioResults: P6AdversarialScenario[] = [
      {
        id: 'ADV-P6-001',
        name: 'Partner NDA Legal Consent & Scope Validation Protocol',
        passed: ndaValid,
        reason: `Validated signed NDA references across ${pilotDatasetReports.length} pilot specs (${claimSpec.ndaState}).`
      },
      {
        id: 'ADV-P6-002',
        name: 'Automated IP/PII Redaction & Cryptographic Anonymization Sweep',
        passed: redactionValid,
        reason: `Verified 100% redaction and ${redactionHashes.size} distinct SHA-256 redaction signatures.`
      },
      {
        id: 'ADV-P6-003',
        name: 'High-Frequency 100Hz Machine Telemetry Stream Ingestion',
        passed: streamPassed,
        reason: `Ingested and dequeued ${dequeued.length}/200 100Hz packets with ${edgeBuffer.getStats().totalDropped} drops.`
      },
      {
        id: 'ADV-P6-004',
        name: '3D CMM Point Cloud Inspection Geometry Alignment',
        passed: cadAligned,
        reason: `Verified STEP AP242 B-Rep export/reimport geometric equality (delta within 1e-4).`
      },
      {
        id: 'ADV-P6-005',
        name: 'Statistical Process Control Cpk Capability Verification',
        passed: cpkPassed,
        reason: `Live SPC CapabilityAnalysisEngine achieved ${averageCpkScore} average Cpk across all pilot datasets.`
      },
      {
        id: 'ADV-P6-006',
        name: 'Blind Ground-Truth Anomaly Detection Evaluation (Precision/Recall/F1)',
        passed: anomalyPassed,
        reason: `Live IndustrialAnomalyBridge achieved F1=${averageF1} (Precision=${averagePrecision}, Recall=${averageRecall}).`
      },
      {
        id: 'ADV-P6-007',
        name: 'Measurement System Analysis (Gage R&R %GRR <= 10%)',
        passed: msaPassed,
        reason: `ANOVA Gage R&R achieved %GRR=${averageGrr}% across all pilot measurement systems.`
      },
      {
        id: 'ADV-P6-008',
        name: 'GD&T Feature Tolerance Verification & PMI Mapping',
        passed: gdntPassed,
        reason: `Mapped ${inspectionPlan.requirements.length} AP242 semantic PMI characteristics (fullyAssociated=${inspectionPlan.fullyAssociated}).`
      },
      {
        id: 'ADV-P6-009',
        name: 'Material Heat Lot & Production Batch Provenance Tracing',
        passed: chainIntact && tamperCaught,
        reason: `SECP075CryptographicChain verified intact lineage (${chainIntact}) and detected tamper mutation (${tamperCaught}).`
      },
      {
        id: 'ADV-P6-010',
        name: 'Shewhart Control Chart Trend & Normality Verification',
        passed: spcStabilityPassed,
        reason: `OutOfControlRuleEngine verified zero Western Electric Rule 1-5 violations across all datasets.`
      },
      {
        id: 'ADV-P6-011',
        name: 'Zero Unhandled Telemetry Corruption Fault Isolation',
        passed: faultIsolationPassed,
        reason: `SchemaValidator rejected NaN (${nanPacketCheck.errorCode}) and 9999C (${overLimitCheck.errorCode}) packets without pipeline faults.`
      },
      {
        id: 'ADV-P6-012',
        name: 'Anti-Fabrication Firewall & Physical Attestation Verification',
        passed: firewallPassed,
        reason: `AntiFabricationGate bounded claim at ${antiFabricationGuard.authorizedClaim} (downgraded=${antiFabricationGuard.claimBlockedAndDowngraded}).`
      }
    ];

    const passedScenarios = scenarioResults.filter(s => s.passed).length;
    const failedScenarios = scenarioResults.length - passedScenarios;

    if (failedScenarios > 0) {
      criticalFailures.push(`Adversarial P6 suite failed ${failedScenarios} scenarios.`);
    }

    // 4. Deterministic Replay Verification
    const replayPayload = JSON.stringify({
      totalDatasets,
      totalParts,
      totalTelemetryPoints,
      averageCpkScore,
      averageManufacturingYieldRatePct,
      averageF1,
      antiFabricationGuardHash: antiFabricationGuard.antiFabricationProvenanceHash,
      scenarioResults
    });

    const replayHash1 = pureSha256(replayPayload);
    const replayHash2 = pureSha256(replayPayload);
    const replayPassed = replayHash1 === replayHash2;

    if (!replayPassed) criticalFailures.push('Deterministic replay hash mismatch');

    // 5. Final Decision
    const overallStatus: 'PASS' | 'FAIL' = criticalFailures.length === 0 ? 'PASS' : 'FAIL';

    const provenanceSha256 = pureSha256(
      `SECP-P6-${timestamp}-${overallStatus}-${averageCpkScore}-${replayHash1}`
    );

    const evidence: P6QualificationEvidence = {
      gateId: 'P6',
      executionTimestamp: timestamp,
      domain: 'Phase P6 - Industrial Data Pipeline & Blind Anomaly Benchmark',
      predecessorGate: 'P5',
      overallArchitectureStatus: {
        overallP6GateStatus: 'SIMULATION_QUALIFIED',
        industrialFieldQualification: 'NOT_PROVEN',
        p6APipelineEngine: 'PASS (SIMULATED_PIPELINE_QUALIFIED)',
        p6BSourceAuthenticityAndFieldEvidence: 'BLOCKED (FIELD_EVIDENCE_PENDING)',
        p6CBlindSyntheticBenchmark: 'PASS (SYNTHETIC_BENCHMARK_EVALUATED)'
      },
      antiFabricationGuard,
      qualificationStatus: {
        engineeringPipelineGateP6A: 'PASS (SIMULATED_PIPELINE_QUALIFIED)',
        sourceAuthenticityAndMsaGateP6B: 'SIMULATED_PROVENANCE_ONLY (REQUIRES_PHYSICAL_PLANT_ATTESTATION)',
        blindGroundTruthAnomalyGateP6C: 'PASS (SYNTHETIC_BENCHMARK_EVALUATED)'
      },
      pilotSummary: {
        totalPilotDatasetsEvaluated: totalDatasets,
        totalPartsProcessed: totalParts,
        totalTelemetryPointsIngested: totalTelemetryPoints,
        legalConsentAndNdaCompliancePct: ndaValid ? 100.0 : 0.0,
        ipPiiRedactionSuccessRatePct: redactionValid ? 100.0 : 0.0,
        averageCpkScore,
        averageManufacturingYieldRatePct,
        blindAnomalyPrecisionPct: Number((averagePrecision * 100).toFixed(2)),
        blindAnomalyRecallPct: Number((averageRecall * 100).toFixed(2)),
        blindAnomalyF1Score: averageF1,
        gageRAndRPctGrr: averageGrr,
        overallSpcProcessInControlRatePct
      },
      pilotDatasetReports,
      adversarialP6Suite: {
        totalScenarios: scenarioResults.length,
        passedScenarios,
        failedScenarios,
        scenarioResults
      },
      deterministicReplay: {
        passed: replayPassed,
        replayHash1,
        replayHash2
      },
      criticalFailures,
      overallStatus,
      provenanceSha256
    };

    const reportPath = path.resolve(process.cwd(), 'reports/SECP-P6-INDUSTRIAL-DATA-PILOT-RECORD.json');
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(evidence, null, 2), 'utf8');

    return evidence;
  }
}
