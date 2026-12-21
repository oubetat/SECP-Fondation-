/**
 * SECP Industrial OS v2 — Evidence Signature Verifier
 * Contained for canonical TrustedProducerAuthority parity:
 * legacy unkeyed SHA-256 digests (`KEY_*`) CANNOT yield SignatureStatus.VALID or cryptographic trust.
 */

import { ManufacturingEvidenceRecord, SignatureStatus } from "./types";
import { createHash } from "crypto";
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority,
} from "../../trust/TrustedProducerAuthority";
import type { TrustedProducerAuthority } from "../../trust/TrustedProducerAuthority";

export interface ManufacturingSignatureVerificationResult {
  status: SignatureStatus;
  details: string;
  signerAsserted: boolean;
  cryptographicTrustVerified: boolean;
  trustStatus: "PASS" | "FAIL" | "UNPROVEN" | "INVALID";
  isProductionAuthoritative: boolean;
}

export class EvidenceSignatureVerifier {
  private registeredKeys: Map<string, { publicKey: string; expired: boolean }> = new Map();

  constructor() {
    // Non-authoritative legacy key identifiers kept only for digest integrity & expiry checks
    this.registeredKeys.set("KEY_CAD_RELEASE_01", { publicKey: "PUB_CAD_01", expired: false });
    this.registeredKeys.set("KEY_CAM_ENG_01", { publicKey: "PUB_CAM_01", expired: false });
    this.registeredKeys.set("KEY_GCODE_VERIFIER_01", { publicKey: "PUB_GCODE_01", expired: false });
    this.registeredKeys.set("KEY_CNC_CTRL_01", { publicKey: "PUB_CNC_01", expired: false });
    this.registeredKeys.set("KEY_INSPECTOR_01", { publicKey: "PUB_INSP_01", expired: false });
    this.registeredKeys.set("KEY_EXPIRED_01", { publicKey: "PUB_OLD_01", expired: true });
  }

  public registerKey(keyRef: string, publicKey: string, expired = false): void {
    this.registeredKeys.set(keyRef, { publicKey, expired });
  }

  /**
   * Deterministic non-cryptographic legacy digest helper.
   * Does NOT confer asymmetric authentication or producer trust.
   */
  public static generateSignature(canonicalHash: string, keyRef: string): string {
    return createHash("sha256").update(`${keyRef}:${canonicalHash}:SIGNED`).digest("hex");
  }

  /**
   * Fail-closed signature authenticity check.
   * Legacy unkeyed SHA-256 signatures return UNSUPPORTED / UNPROVEN (never VALID).
   */
  public verifySignature(
    record: ManufacturingEvidenceRecord,
    trustAuthority?: unknown
  ): ManufacturingSignatureVerificationResult {
    const signature = record.contract.signature;
    const keyRef = record.contract.signingIdentity;

    if (!signature || !keyRef) {
      return {
        status: SignatureStatus.MISSING,
        details: "No signature or signing identity provided.",
        signerAsserted: false,
        cryptographicTrustVerified: false,
        trustStatus: "UNPROVEN",
        isProductionAuthoritative: false,
      };
    }

    if (
      signature.startsWith("SIG_SIM_") ||
      signature.startsWith("sig-int-") ||
      signature.startsWith("SIG-DET-") ||
      keyRef === "KEY-INTERNAL" ||
      keyRef === "SIM_CAD_PUBLIC_KEY" ||
      keyRef === "SIM_KERNEL_PUBLIC_KEY"
    ) {
      return {
        status: SignatureStatus.INVALID,
        details: `Pseudo-signature or forbidden internal key reference '${keyRef}' rejected.`,
        signerAsserted: false,
        cryptographicTrustVerified: false,
        trustStatus: "INVALID",
        isProductionAuthoritative: false,
      };
    }

    if (trustAuthority !== undefined) {
      if (!isCanonicalTrustedProducerAuthority(trustAuthority)) {
        return {
          status: SignatureStatus.INVALID,
          details: "Non-canonical or spoofed trustAuthority rejected.",
          signerAsserted: false,
          cryptographicTrustVerified: false,
          trustStatus: "INVALID",
          isProductionAuthoritative: false,
        };
      }
      const brand = getCanonicalAuthorityBrand(trustAuthority);
      const status = (trustAuthority as TrustedProducerAuthority).getStatus();
      if (!brand || status.authorityId !== brand.authorityId || status.backendStatus === "UNAVAILABLE") {
        return {
          status: SignatureStatus.UNSUPPORTED,
          details: `Canonical trust authority '${status.authorityId}' is ${status.backendStatus}; producer authenticity UNPROVEN.`,
          signerAsserted: false,
          cryptographicTrustVerified: false,
          trustStatus: "UNPROVEN",
          isProductionAuthoritative: false,
        };
      }
    }

    const keyInfo = this.registeredKeys.get(keyRef);
    if (!keyInfo) {
      return {
        status: SignatureStatus.UNKNOWN_KEY,
        details: `Key reference '${keyRef}' is unknown to signature verifier.`,
        signerAsserted: false,
        cryptographicTrustVerified: false,
        trustStatus: "UNPROVEN",
        isProductionAuthoritative: false,
      };
    }

    if (keyInfo.expired) {
      return {
        status: SignatureStatus.EXPIRED_KEY,
        details: `Key reference '${keyRef}' is expired.`,
        signerAsserted: false,
        cryptographicTrustVerified: false,
        trustStatus: "FAIL",
        isProductionAuthoritative: false,
      };
    }

    const expectedSig = EvidenceSignatureVerifier.generateSignature(record.contract.canonicalHash, keyRef);
    if (signature !== expectedSig) {
      return {
        status: SignatureStatus.INVALID,
        details: "Signature digest mismatch. Record content or signature was tampered.",
        signerAsserted: false,
        cryptographicTrustVerified: false,
        trustStatus: "INVALID",
        isProductionAuthoritative: false,
      };
    }

    // Legacy unkeyed SHA-256 digest matches content but provides ZERO cryptographic producer authenticity.
    return {
      status: SignatureStatus.UNSUPPORTED,
      details: `Legacy unkeyed SHA-256 digest matched for '${keyRef}', but cryptographic producer trust requires canonical TrustedProducerAuthority verification.`,
      signerAsserted: false,
      cryptographicTrustVerified: false,
      trustStatus: "UNPROVEN",
      isProductionAuthoritative: false,
    };
  }
}
