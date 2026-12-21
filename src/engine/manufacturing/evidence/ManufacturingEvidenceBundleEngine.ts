/**
 * SECP Industrial OS v2 — Manufacturing Evidence Bundle Engine
 * Contained: separates structural manifest integrity from canonical producer trust.
 */

import {
  ManufacturingEvidenceBundle,
  BundleManifest,
  ManufacturingEvidenceRecord,
  SignatureStatus,
} from "./types";
import { ManufacturingEvidenceHashPolicy } from "./ManufacturingEvidenceHashPolicy";
import { EvidenceSignatureVerifier } from "./EvidenceSignatureVerifier";
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority,
} from "../../trust/TrustedProducerAuthority";
import type { TrustedProducerAuthority } from "../../trust/TrustedProducerAuthority";

export class ManufacturingEvidenceBundleEngine {
  public static createBundle(
    bundleId: string,
    jobId: string,
    bundleRevision: number,
    records: ManufacturingEvidenceRecord[],
    signingKeyRef?: string
  ): ManufacturingEvidenceBundle {
    const sortedRecords = [...records].sort(
      (a, b) => a.contract.chainSequence - b.contract.chainSequence
    );

    const rootRecord = sortedRecords.find((r) => r.contract.chainSequence === 1) || sortedRecords[0];
    const rootEvidenceId = rootRecord ? rootRecord.contract.evidenceId : "ROOT_MISSING";

    const manifestItems = sortedRecords.map((r) => ({
      evidenceId: r.contract.evidenceId,
      type: r.contract.evidenceType,
      hash: r.contract.canonicalHash,
      source: r.sourceIdentity.sourceType,
      timestamp: r.contract.eventTimestamp,
      chainSequence: r.contract.chainSequence,
      // Legacy SHA-256 digests are NEVER reported as SignatureStatus.VALID
      signatureStatus: r.contract.signature ? SignatureStatus.UNSUPPORTED : SignatureStatus.MISSING,
      verificationStatus: r.contract.verificationStatus,
    }));

    const manifestHash = ManufacturingEvidenceHashPolicy.computeHash(manifestItems);

    const manifest: BundleManifest = {
      jobId,
      evidenceItems: manifestItems,
      manifestHash,
    };

    const bundleStructure = {
      bundleId,
      jobId,
      bundleRevision,
      rootEvidenceId,
      evidenceIds: sortedRecords.map((r) => r.contract.evidenceId),
      manifest,
    };

    const bundleHash = ManufacturingEvidenceHashPolicy.computeHash(bundleStructure);
    let bundleSignature = "UNSIGNED_BUNDLE";
    if (signingKeyRef) {
      bundleSignature = EvidenceSignatureVerifier.generateSignature(bundleHash, signingKeyRef);
    }

    return {
      bundleId,
      jobId,
      bundleRevision,
      rootEvidenceId,
      evidenceIds: sortedRecords.map((r) => r.contract.evidenceId),
      manifest,
      bundleHash,
      bundleSignature,
      trustStatus: "UNPROVEN",
      isProductionAuthoritative: false,
      createdAt: Date.now(),
    };
  }

  public static verifyBundleIntegrity(
    bundle: ManufacturingEvidenceBundle,
    keyRef?: string,
    options?: { trustAuthority?: unknown; requireProductionAuthority?: boolean }
  ): {
    valid: boolean;
    integrityValid: boolean;
    cryptographicTrustVerified: boolean;
    trustStatus: "PASS" | "FAIL" | "UNPROVEN" | "INVALID";
    isProductionAuthoritative: boolean;
    reason: string;
  } {
    const manifestHash = ManufacturingEvidenceHashPolicy.computeHash(bundle.manifest.evidenceItems);
    if (manifestHash !== bundle.manifest.manifestHash) {
      return {
        valid: false,
        integrityValid: false,
        cryptographicTrustVerified: false,
        trustStatus: "INVALID",
        isProductionAuthoritative: false,
        reason: "Manifest items hash mismatch (BUNDLE_INTEGRITY_FAILURE).",
      };
    }

    const bundleStructure = {
      bundleId: bundle.bundleId,
      jobId: bundle.jobId,
      bundleRevision: bundle.bundleRevision,
      rootEvidenceId: bundle.rootEvidenceId,
      evidenceIds: bundle.evidenceIds,
      manifest: bundle.manifest,
    };

    const expectedHash = ManufacturingEvidenceHashPolicy.computeHash(bundleStructure);
    if (expectedHash !== bundle.bundleHash) {
      return {
        valid: false,
        integrityValid: false,
        cryptographicTrustVerified: false,
        trustStatus: "INVALID",
        isProductionAuthoritative: false,
        reason: "Bundle structure hash mismatch (BUNDLE_INTEGRITY_FAILURE).",
      };
    }

    if (
      bundle.bundleSignature &&
      (bundle.bundleSignature.startsWith("SIG_SIM_") ||
        bundle.bundleSignature.startsWith("sig-int-") ||
        bundle.bundleSignature.startsWith("SIG-DET-"))
    ) {
      return {
        valid: false,
        integrityValid: false,
        cryptographicTrustVerified: false,
        trustStatus: "INVALID",
        isProductionAuthoritative: false,
        reason: "Pseudo-signature token rejected in bundle signature.",
      };
    }

    if (keyRef && bundle.bundleSignature !== "UNSIGNED_BUNDLE") {
      const expectedSig = EvidenceSignatureVerifier.generateSignature(expectedHash, keyRef);
      if (bundle.bundleSignature !== expectedSig) {
        return {
          valid: false,
          integrityValid: false,
          cryptographicTrustVerified: false,
          trustStatus: "INVALID",
          isProductionAuthoritative: false,
          reason: "Bundle signature digest validation failed.",
        };
      }
    }

    if (options?.trustAuthority !== undefined) {
      if (!isCanonicalTrustedProducerAuthority(options.trustAuthority)) {
        return {
          valid: false,
          integrityValid: true,
          cryptographicTrustVerified: false,
          trustStatus: "INVALID",
          isProductionAuthoritative: false,
          reason: "Non-canonical or spoofed trustAuthority rejected.",
        };
      }
      const brand = getCanonicalAuthorityBrand(options.trustAuthority);
      const status = (options.trustAuthority as TrustedProducerAuthority).getStatus();
      if (!brand || status.backendStatus === "UNAVAILABLE" || !status.isProductionAuthoritative) {
        return {
          valid: false,
          integrityValid: true,
          cryptographicTrustVerified: false,
          trustStatus: "UNPROVEN",
          isProductionAuthoritative: false,
          reason: `Canonical authority '${status.authorityId}' is ${status.backendStatus}; production bundle trust UNPROVEN.`,
        };
      }
    }

    // Without a verified asymmetric producer signature from TrustedProducerAuthority, valid stays false (fail-closed)
    return {
      valid: false,
      integrityValid: true,
      cryptographicTrustVerified: false,
      trustStatus: "UNPROVEN",
      isProductionAuthoritative: false,
      reason: "Bundle digest integrity verified, but cryptographic producer trust is UNPROVEN (requires canonical TrustedProducerAuthority).",
    };
  }
}
