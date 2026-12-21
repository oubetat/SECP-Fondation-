/**
 * SECP Industrial OS v2 — Independent Manufacturing Evidence Verifier
 * Requirement 109: Independent Verification Engine for Forensic Replay & Verification
 * Contained: SHA-256 chain reproducibility yields INTEGRITY_VERIFIED_ONLY (trustStatus='UNPROVEN'),
 * never MANUFACTURING_VERIFIED without canonical TrustedProducerAuthority verification.
 */

import { createHash } from "crypto";
import {
  ManufacturingEvidenceBundle,
  ManufacturingEvidenceRecord,
  ManufacturingEvidenceStatus,
} from "./types";
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority,
} from "../../trust/TrustedProducerAuthority";
import type { TrustedProducerAuthority } from "../../trust/TrustedProducerAuthority";

export class IndependentManufacturingEvidenceVerifier {
  public static independentCanonicalJson(data: any): string {
    const normalize = (val: any): any => {
      if (val === null || val === undefined) return null;
      if (typeof val === "number") {
        if (Number.isInteger(val)) return val;
        return Math.round(val * 1e6) / 1e6;
      }
      if (typeof val === "string") return val.trim();
      if (Array.isArray(val)) return val.map(normalize);
      if (typeof val === "object") {
        const sortedKeys = Object.keys(val).sort();
        const obj: Record<string, any> = {};
        for (const k of sortedKeys) {
          obj[k] = normalize(val[k]);
        }
        return obj;
      }
      return val;
    };
    return JSON.stringify(normalize(data));
  }

  public static independentSha256(input: string): string {
    return createHash("sha256").update(input, "utf8").digest("hex");
  }

  public verifyBundle(
    bundle: ManufacturingEvidenceBundle,
    records: ManufacturingEvidenceRecord[],
    options?: { trustAuthority?: unknown; requireProductionAuthority?: boolean }
  ): {
    reproducible: boolean;
    integrityValid: boolean;
    cryptographicTrustVerified: boolean;
    trustStatus: "PASS" | "FAIL" | "UNPROVEN" | "INVALID";
    isProductionAuthoritative: boolean;
    verdict: ManufacturingEvidenceStatus;
    failedChecks: string[];
    recordCount: number;
  } {
    const failedChecks: string[] = [];

    if (options?.trustAuthority !== undefined) {
      if (!isCanonicalTrustedProducerAuthority(options.trustAuthority)) {
        failedChecks.push("NON_CANONICAL_TRUST_AUTHORITY");
      } else {
        const brand = getCanonicalAuthorityBrand(options.trustAuthority);
        const status = (options.trustAuthority as TrustedProducerAuthority).getStatus();
        if (!brand || status.authorityId !== brand.authorityId) {
          failedChecks.push("TRUST_AUTHORITY_BRAND_MISMATCH");
        }
      }
    }

    const manifestCanonical = IndependentManufacturingEvidenceVerifier.independentCanonicalJson(bundle.manifest.evidenceItems);
    const computedManifestHash = IndependentManufacturingEvidenceVerifier.independentSha256(manifestCanonical);
    if (computedManifestHash !== bundle.manifest.manifestHash) {
      failedChecks.push("INDEPENDENT_MANIFEST_HASH_MISMATCH");
    }

    const sortedRecords = [...records].sort(
      (a, b) => a.contract.chainSequence - b.contract.chainSequence
    );

    if (sortedRecords.length === 0) {
      return {
        reproducible: false,
        integrityValid: false,
        cryptographicTrustVerified: false,
        trustStatus: "UNPROVEN",
        isProductionAuthoritative: false,
        verdict: ManufacturingEvidenceStatus.INSUFFICIENT,
        failedChecks: ["EMPTY_EVIDENCE_RECORDS", ...failedChecks],
        recordCount: 0,
      };
    }

    let expectedPrevHash = "GENESIS_EVIDENCE_HASH_0000000000000000000000000000000000000000";
    let expectedSeq = 1;

    for (const r of sortedRecords) {
      if (r.contract.chainSequence !== expectedSeq) {
        failedChecks.push(`INDEPENDENT_CHAIN_GAP: Expected ${expectedSeq}, got ${r.contract.chainSequence}`);
      }

      if (r.contract.previousEvidenceHash !== expectedPrevHash) {
        failedChecks.push(`INDEPENDENT_PREVIOUS_HASH_MISMATCH at sequence ${r.contract.chainSequence}`);
      }

      const payloadCanonical = IndependentManufacturingEvidenceVerifier.independentCanonicalJson(r.payload);
      const computedContentHash = IndependentManufacturingEvidenceVerifier.independentSha256(payloadCanonical);
      if (computedContentHash !== r.contract.contentHash) {
        failedChecks.push(`INDEPENDENT_CONTENT_HASH_MISMATCH at sequence ${r.contract.chainSequence}`);
      }

      const canonicalStruct = {
        evidenceId: r.contract.evidenceId,
        evidenceType: r.contract.evidenceType,
        sourceIdentity: r.sourceIdentity,
        eventIdentity: r.eventIdentity,
        payload: r.payload,
        context: r.context,
      };
      const canonicalHash = IndependentManufacturingEvidenceVerifier.independentSha256(
        IndependentManufacturingEvidenceVerifier.independentCanonicalJson(canonicalStruct)
      );
      const expectedChainHash = IndependentManufacturingEvidenceVerifier.independentSha256(
        `${r.contract.previousEvidenceHash}:${canonicalHash}:${r.contract.chainSequence}`
      );

      if (expectedChainHash !== r.contract.canonicalHash) {
        failedChecks.push(`INDEPENDENT_CHAIN_HASH_FORMULA_MISMATCH at sequence ${r.contract.chainSequence}`);
      }

      expectedSeq = r.contract.chainSequence + 1;
      expectedPrevHash = r.contract.canonicalHash;
    }

    const integrityValid = failedChecks.length === 0;
    let verdict = ManufacturingEvidenceStatus.INTEGRITY_VERIFIED_ONLY;
    let trustStatus: "PASS" | "FAIL" | "UNPROVEN" | "INVALID" = "UNPROVEN";

    if (!integrityValid) {
      trustStatus = "INVALID";
      if (failedChecks.some((f) => f.includes("HASH"))) {
        verdict = ManufacturingEvidenceStatus.INTEGRITY_FAILURE;
      } else if (failedChecks.some((f) => f.includes("TRUST_AUTHORITY"))) {
        verdict = ManufacturingEvidenceStatus.AUTHENTICITY_FAILURE;
      } else {
        verdict = ManufacturingEvidenceStatus.CHAIN_BROKEN;
      }
    }

    return {
      reproducible: integrityValid,
      integrityValid,
      cryptographicTrustVerified: false,
      trustStatus,
      isProductionAuthoritative: false,
      verdict,
      failedChecks,
      recordCount: sortedRecords.length,
    };
  }
}
