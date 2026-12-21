/**
 * SECP Industrial OS v2 — Manufacturing Evidence Verifier
 * 8-Layer Evidence Verification & Verdict Engine
 * Contained for canonical TrustedProducerAuthority parity:
 * missing/unkeyed/unverified signatures fail Layer 3 closed and NEVER emit MANUFACTURING_VERIFIED.
 */

import {
  ManufacturingEvidenceRecord,
  ManufacturingEvidenceStatus,
  SignatureStatus,
  EvidenceType,
  CorroborationVerdict,
} from "./types";
import { ManufacturingEvidenceHashPolicy } from "./ManufacturingEvidenceHashPolicy";
import { EvidenceSignatureVerifier } from "./EvidenceSignatureVerifier";
import { EvidenceCorroborationEngine } from "./EvidenceCorroborationEngine";
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority,
} from "../../trust/TrustedProducerAuthority";
import type { TrustedProducerAuthority } from "../../trust/TrustedProducerAuthority";

export interface LayerVerificationResult {
  layer: number;
  layerName: string;
  passed: boolean;
  issues: string[];
}

export interface ManufacturingChainVerifyOptions {
  trustAuthority?: unknown;
  requireProductionAuthority?: boolean;
}

export class ManufacturingEvidenceVerifier {
  private signatureVerifier: EvidenceSignatureVerifier;
  private corroborationEngine: EvidenceCorroborationEngine;

  constructor(
    sigVerifier?: EvidenceSignatureVerifier,
    corroborationEngine?: EvidenceCorroborationEngine
  ) {
    this.signatureVerifier = sigVerifier || new EvidenceSignatureVerifier();
    this.corroborationEngine = corroborationEngine || new EvidenceCorroborationEngine();
  }

  public verifyEvidenceChain(
    records: ManufacturingEvidenceRecord[],
    expectedRootJobId?: string,
    options?: ManufacturingChainVerifyOptions
  ): {
    overallStatus: ManufacturingEvidenceStatus;
    scorePercentage: number;
    layerResults: LayerVerificationResult[];
    criticalFailures: string[];
    completeness: { required: number; present: number; percentage: number };
    trustStatus: "PASS" | "FAIL" | "UNPROVEN" | "INVALID";
    isProductionAuthoritative: boolean;
    integrityValid: boolean;
    cryptographicTrustVerified: boolean;
  } {
    const layerResults: LayerVerificationResult[] = [];
    const criticalFailures: string[] = [];

    const sortedRecords = [...records].sort(
      (a, b) => a.contract.chainSequence - b.contract.chainSequence
    );

    const presentTypes = new Set(sortedRecords.map((r) => r.contract.evidenceType));
    const requiredTypes: EvidenceType[] = [
      EvidenceType.DESIGN_EVIDENCE,
      EvidenceType.MATERIAL_EVIDENCE,
      EvidenceType.TOOL_EVIDENCE,
      EvidenceType.MACHINE_EVIDENCE,
      EvidenceType.NC_PROGRAM_EVIDENCE,
      EvidenceType.GCODE_VERIFICATION_EVIDENCE,
      EvidenceType.SIMULATION_EVIDENCE,
      EvidenceType.DIGITAL_TWIN_EVIDENCE,
      EvidenceType.EXECUTION_EVIDENCE,
      EvidenceType.TELEMETRY_EVIDENCE,
      EvidenceType.INSPECTION_EVIDENCE,
    ];

    let presentCount = 0;
    for (const req of requiredTypes) {
      if (presentTypes.has(req)) presentCount++;
    }
    const completenessPct = Math.round((presentCount / requiredTypes.length) * 100);

    // Layer 1 — Identity
    const l1Issues: string[] = [];
    const seenIds = new Set<string>();
    for (const r of sortedRecords) {
      if (seenIds.has(r.contract.evidenceId)) {
        l1Issues.push(`Duplicate evidenceId: '${r.contract.evidenceId}'`);
      }
      seenIds.add(r.contract.evidenceId);

      if (!r.contract.evidenceType || !r.sourceIdentity.sourceId || !r.eventIdentity.eventId) {
        l1Issues.push(`Incomplete identity for record '${r.contract.evidenceId}'`);
      }
    }
    layerResults.push({
      layer: 1,
      layerName: "Layer 1 — Identity",
      passed: l1Issues.length === 0,
      issues: l1Issues,
    });

    // Layer 2 — Integrity
    const l2Issues: string[] = [];
    for (const r of sortedRecords) {
      const calculatedContentHash = ManufacturingEvidenceHashPolicy.computeHash(r.payload);
      if (calculatedContentHash !== r.contract.contentHash) {
        l2Issues.push(`Content hash mismatch on record '${r.contract.evidenceId}'`);
      }
    }
    if (l2Issues.length > 0) criticalFailures.push("HASH_MISMATCH");
    layerResults.push({
      layer: 2,
      layerName: "Layer 2 — Integrity",
      passed: l2Issues.length === 0,
      issues: l2Issues,
    });

    // Layer 3 — Authenticity (Fail-Closed: missing, unsupported, or forged signatures ALWAYS fail Layer 3)
    const l3Issues: string[] = [];
    let authorityRejected = false;
    let isProductionAuthoritative = false;
    let cryptographicTrustVerified = false;

    if (options?.trustAuthority !== undefined) {
      if (!isCanonicalTrustedProducerAuthority(options.trustAuthority)) {
        authorityRejected = true;
        l3Issues.push("Non-canonical or spoofed TrustedProducerAuthority rejected.");
        criticalFailures.push("FORGED_SIGNATURE");
      } else {
        const brand = getCanonicalAuthorityBrand(options.trustAuthority);
        const status = (options.trustAuthority as TrustedProducerAuthority).getStatus();
        if (!brand || status.authorityId !== brand.authorityId) {
          authorityRejected = true;
          l3Issues.push("Canonical trust authority brand verification failed.");
          criticalFailures.push("FORGED_SIGNATURE");
        } else {
          isProductionAuthoritative =
            brand.environment === "PRODUCTION" &&
            brand.backendStatus === "PROVISIONED" &&
            brand.externalRootAnchorVerified &&
            status.isProductionAuthoritative;
          if (!isProductionAuthoritative && options?.requireProductionAuthority) {
            l3Issues.push(
              `Trust authority '${status.authorityId}' is ${status.backendStatus}/${status.environment}; production trust UNPROVEN.`
            );
            criticalFailures.push("AUTHENTICITY_UNPROVEN");
          }
        }
      }
    }

    for (const r of sortedRecords) {
      const sigRes = this.signatureVerifier.verifySignature(r, options?.trustAuthority);
      if (sigRes.status === SignatureStatus.INVALID || sigRes.status === SignatureStatus.EXPIRED_KEY) {
        l3Issues.push(`Signature invalid on '${r.contract.evidenceId}': ${sigRes.details}`);
        criticalFailures.push("FORGED_SIGNATURE");
      } else if (sigRes.status !== SignatureStatus.VALID || !sigRes.cryptographicTrustVerified) {
        l3Issues.push(`Authenticity unproven on '${r.contract.evidenceId}': ${sigRes.details}`);
        criticalFailures.push("AUTHENTICITY_UNPROVEN");
      }
    }
    if (sortedRecords.length === 0) {
      l3Issues.push("No evidence records provided; producer authenticity UNPROVEN.");
      criticalFailures.push("AUTHENTICITY_UNPROVEN");
    }

    layerResults.push({
      layer: 3,
      layerName: "Layer 3 — Authenticity",
      passed: l3Issues.length === 0 && cryptographicTrustVerified,
      issues: l3Issues,
    });

    // Layer 4 — Temporal Consistency
    const l4Issues: string[] = [];
    for (let i = 1; i < sortedRecords.length; i++) {
      const prev = sortedRecords[i - 1];
      const curr = sortedRecords[i];
      if (curr.contract.eventTimestamp < prev.contract.eventTimestamp) {
        l4Issues.push(
          `Timestamp inversion: Record #${curr.contract.chainSequence} (${curr.contract.eventTimestamp}) is earlier than #${prev.contract.chainSequence} (${prev.contract.eventTimestamp})`
        );
      }
    }
    layerResults.push({
      layer: 4,
      layerName: "Layer 4 — Temporal Consistency",
      passed: l4Issues.length === 0,
      issues: l4Issues,
    });

    // Layer 5 — Dependency & Chain Consistency
    const l5Issues: string[] = [];
    let expectedSeq = 1;
    let expectedPrevHash = "GENESIS_EVIDENCE_HASH_0000000000000000000000000000000000000000";

    for (const r of sortedRecords) {
      if (r.contract.chainSequence !== expectedSeq) {
        l5Issues.push(`Chain gap: Expected sequence ${expectedSeq}, found ${r.contract.chainSequence}`);
        criticalFailures.push("BROKEN_CRITICAL_CHAIN");
      }
      if (r.contract.previousEvidenceHash !== expectedPrevHash) {
        l5Issues.push(`Previous hash mismatch on record #${r.contract.chainSequence}`);
        criticalFailures.push("BROKEN_CRITICAL_CHAIN");
      }
      expectedSeq = r.contract.chainSequence + 1;
      expectedPrevHash = r.contract.canonicalHash;
    }
    layerResults.push({
      layer: 5,
      layerName: "Layer 5 — Dependency Consistency",
      passed: l5Issues.length === 0,
      issues: l5Issues,
    });

    // Layer 6 — Cross-Source Corroboration
    const l6Issues: string[] = [];
    const corrRes = this.corroborationEngine.corroborateRecords(sortedRecords);
    if (corrRes.verdict === CorroborationVerdict.CONFLICTING) {
      for (const conf of corrRes.conflicts) {
        l6Issues.push(`Conflict (${conf.conflictType}): ${conf.details}`);
        if (conf.conflictType === "PROGRAM_HASH_MISMATCH") criticalFailures.push("PROGRAM_HASH_MISMATCH");
      }
    }
    layerResults.push({
      layer: 6,
      layerName: "Layer 6 — Cross-Source Corroboration",
      passed: l6Issues.length === 0,
      issues: l6Issues,
    });

    // Layer 7 — Physical-Digital Consistency
    const l7Issues: string[] = [];
    const ncRecord = sortedRecords.find((r) => r.contract.evidenceType === EvidenceType.NC_PROGRAM_EVIDENCE);
    const execRecord = sortedRecords.find((r) => r.contract.evidenceType === EvidenceType.EXECUTION_EVIDENCE);
    const machineRecord = sortedRecords.find((r) => r.contract.evidenceType === EvidenceType.MACHINE_EVIDENCE);
    const toolRecord = sortedRecords.find((r) => r.contract.evidenceType === EvidenceType.TOOL_EVIDENCE);
    const materialRecord = sortedRecords.find((r) => r.contract.evidenceType === EvidenceType.MATERIAL_EVIDENCE);

    if (ncRecord && execRecord) {
      const verifiedHash = ncRecord.payload?.programHash;
      const executedHash = execRecord.payload?.programHash;
      if (verifiedHash && executedHash && verifiedHash !== executedHash) {
        l7Issues.push(`Executed program hash '${executedHash}' does not match verified NC program hash '${verifiedHash}'`);
        criticalFailures.push("PROGRAM_HASH_MISMATCH");
      }
    }

    if (machineRecord && execRecord) {
      const expectedMachine = machineRecord.payload?.machineId;
      const actualMachine = execRecord.payload?.machineId;
      if (expectedMachine && actualMachine && expectedMachine !== actualMachine) {
        l7Issues.push(`Execution machine '${actualMachine}' does not match machine configuration '${expectedMachine}'`);
        criticalFailures.push("MACHINE_CONFIGURATION_MISMATCH");
      }
    }

    if (toolRecord && execRecord) {
      const expectedTool = toolRecord.payload?.toolId;
      const actualTool = execRecord.payload?.activeToolId || execRecord.payload?.toolId;
      if (expectedTool && actualTool && expectedTool !== actualTool) {
        l7Issues.push(`Actual tool '${actualTool}' does not match expected tool '${expectedTool}'`);
        criticalFailures.push("TOOL_MISMATCH");
      }
    }

    if (materialRecord && execRecord) {
      const expectedMat = materialRecord.payload?.materialId;
      const actualMat = execRecord.payload?.materialId;
      if (expectedMat && actualMat && expectedMat !== actualMat) {
        l7Issues.push(`Actual material '${actualMat}' does not match expected material '${expectedMat}'`);
        criticalFailures.push("MATERIAL_MISMATCH");
      }
    }

    layerResults.push({
      layer: 7,
      layerName: "Layer 7 — Physical-Digital Consistency",
      passed: l7Issues.length === 0,
      issues: l7Issues,
    });

    // Layer 8 — Inspection Consistency
    const l8Issues: string[] = [];
    const inspRecord = sortedRecords.find((r) => r.contract.evidenceType === EvidenceType.INSPECTION_EVIDENCE);
    if (inspRecord) {
      const measurements = inspRecord.payload?.measurements || [];
      for (const m of measurements) {
        if (!m.unit) {
          l8Issues.push(`Measurement '${m.measurementId}' missing physical unit.`);
        }
        if (m.calibrationStatus === "CALIBRATION_INVALID") {
          l8Issues.push(`Instrument '${m.instrumentId}' calibration status is CALIBRATION_INVALID.`);
          criticalFailures.push("INSPECTION_CONTEXT_INVALID");
        }
      }
    }
    layerResults.push({
      layer: 8,
      layerName: "Layer 8 — Inspection Consistency",
      passed: l8Issues.length === 0,
      issues: l8Issues,
    });

    if (presentCount < requiredTypes.length) {
      criticalFailures.push("CRITICAL_EVIDENCE_MISSING");
    }

    const integrityValid = l1Issues.length === 0 && l2Issues.length === 0 && l5Issues.length === 0;
    let overallStatus = ManufacturingEvidenceStatus.AUTHENTICITY_UNPROVEN;
    let trustStatus: "PASS" | "FAIL" | "UNPROVEN" | "INVALID" = "UNPROVEN";

    if (authorityRejected || criticalFailures.includes("FORGED_SIGNATURE")) {
      overallStatus = ManufacturingEvidenceStatus.AUTHENTICITY_FAILURE;
      trustStatus = "INVALID";
    } else if (criticalFailures.includes("PROGRAM_HASH_MISMATCH")) {
      overallStatus = ManufacturingEvidenceStatus.INVALID;
      trustStatus = "INVALID";
    } else if (criticalFailures.includes("MACHINE_CONFIGURATION_MISMATCH")) {
      overallStatus = ManufacturingEvidenceStatus.PHYSICAL_DIGITAL_MISMATCH;
      trustStatus = "FAIL";
    } else if (criticalFailures.includes("BROKEN_CRITICAL_CHAIN")) {
      overallStatus = ManufacturingEvidenceStatus.CHAIN_BROKEN;
      trustStatus = "INVALID";
    } else if (criticalFailures.includes("HASH_MISMATCH")) {
      overallStatus = ManufacturingEvidenceStatus.INTEGRITY_FAILURE;
      trustStatus = "INVALID";
    } else if (criticalFailures.includes("INSPECTION_CONTEXT_INVALID") || criticalFailures.includes("TOOL_MISMATCH") || criticalFailures.includes("MATERIAL_MISMATCH")) {
      overallStatus = ManufacturingEvidenceStatus.INSUFFICIENT;
      trustStatus = "FAIL";
    } else if (criticalFailures.includes("CRITICAL_EVIDENCE_MISSING")) {
      overallStatus = ManufacturingEvidenceStatus.INSUFFICIENT;
      trustStatus = "UNPROVEN";
    } else if (criticalFailures.includes("AUTHENTICITY_UNPROVEN")) {
      overallStatus = ManufacturingEvidenceStatus.AUTHENTICITY_UNPROVEN;
      trustStatus = "UNPROVEN";
    }

    const passedLayers = layerResults.filter((l) => l.passed).length;
    const scorePercentage = Math.round((passedLayers / 8) * 100);

    return Object.freeze({
      overallStatus,
      scorePercentage,
      layerResults: [...layerResults],
      criticalFailures: Array.from(new Set(criticalFailures)),
      completeness: {
        required: requiredTypes.length,
        present: presentCount,
        percentage: completenessPct,
      },
      trustStatus,
      isProductionAuthoritative: false,
      integrityValid,
      cryptographicTrustVerified: false,
    });
  }
}
