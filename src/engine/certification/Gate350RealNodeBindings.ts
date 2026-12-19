/**
 * SECP Industrial OS v2 — Gate 350 Real Repository Verifier Bindings (Node-only)
 *
 * Mission: SECP-PRODUCTION-GATE350-REAL-EXECUTOR-BINDING-001
 *
 * IMPORTANT:
 * - Kept separate from browser-bundled HardAcceptanceGate350.ts because these real
 *   repository verifiers depend on Node's `crypto` module.
 * - Explicitly DOES NOT bind to HardAcceptanceGate347, HardAcceptanceGate348,
 *   HardAcceptanceGate349, or SECP084ProductionIntegrationTests because inspection
 *   confirmed those files contain hardcoded auto-PASS / synthetic digest logic.
 * - Does NOT fabricate canonical revisions, artifact hashes, signatures, or PASS verdicts.
 */

import { EvidenceBus } from '../industrial-os/evidence-bus/EvidenceBus';
import { ProductionTrustRegistry } from '../trust/ProductionTrustRegistry';
import { UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY } from '../trust/TrustedProducerAuthority';
import { TamperEvidenceVerifier } from '../verification/TamperEvidenceVerifier';
import type { Gate350CheckBinding, Gate350ExecutionContext, Gate350VerifierOutput } from './HardAcceptanceGate350';

export const REJECTED_PSEUDO_VERIFIERS = Object.freeze([
  {
    id: 'HardAcceptanceGate347',
    path: 'src/engine/security/HardAcceptanceGate347.ts',
    reason: 'Hardcoded passed: true results with fabricated security/HSM/SPIFFE assertions.'
  },
  {
    id: 'HardAcceptanceGate348',
    path: 'src/engine/integrity/HardAcceptanceGate348.ts',
    reason: 'Defaults isPassed = true with generic fabricated pass text, hardcoded LEVEL_6 and coveragePercent: 100.'
  },
  {
    id: 'HardAcceptanceGate349',
    path: 'src/engine/audit/HardAcceptanceGate349.ts',
    reason: 'Unconditional evaluator () => ({ pass: true }) with hardcoded gitCommitHash, block height, and synthetic signature.'
  },
  {
    id: 'SECP084ProductionIntegrationTests',
    path: 'src/engine/verification/ProductionIntegrationVerifier.ts',
    reason: 'Returns 6 hardcoded PASS strings without invoking any real engine.'
  }
]);

function baseOutput(
  binding: { checkId: string; verifierId: string; verifierVersion: string },
  context: Gate350ExecutionContext,
  details: string,
  status: Gate350VerifierOutput['status'] = 'UNPROVEN'
): Gate350VerifierOutput {
  return {
    checkId: binding.checkId,
    verifierId: binding.verifierId,
    verifierVersion: binding.verifierVersion,
    canonicalRevision: context.canonicalRevision,
    artifactHash: context.artifactHash,
    status,
    executedAtMs: Date.now(),
    evidenceDigest: '',
    provenance: `in-process:${binding.verifierId}@${binding.verifierVersion}`,
    details
  };
}

/**
 * Creates real executable bindings to existing fail-closed SECP repository verifiers.
 * None of these currently qualify a check for production PASS without durable persistence,
 * provisioned root trust, and verified canonical evidence.
 */
export function createRealGate350NodeBindings(): Gate350CheckBinding[] {
  return [
    {
      checkId: 'PATCH350_SecurityAudit',
      verifierId: 'ProductionTrustRegistry',
      verifierVersion: '1.0.0',
      authoritySource: 'src/engine/trust/ProductionTrustRegistry.ts',
      isProductionAuthoritative: false,
      execute: (context) => {
        const canonicalStatus = UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY.getStatus();
        const frozen = ProductionTrustRegistry.isRegistryFrozen();
        const authorityId = ProductionTrustRegistry.getActiveAuthorityId();
        const manifestHash = ProductionTrustRegistry.getActiveManifestHash();
        if (!canonicalStatus.isProductionAuthoritative || canonicalStatus.backendStatus !== 'PROVISIONED') {
          return baseOutput(
            {
              checkId: 'PATCH350_SecurityAudit',
              verifierId: 'ProductionTrustRegistry',
              verifierVersion: '1.0.0'
            },
            context,
            `UNPROVEN: Canonical TrustedProducerAuthority '${canonicalStatus.authorityId}' reports backendStatus=${canonicalStatus.backendStatus} (isProductionAuthoritative=${canonicalStatus.isProductionAuthoritative}): ${canonicalStatus.reason}`
          );
        }
        if (!frozen || !authorityId || !manifestHash) {
          return baseOutput(
            {
              checkId: 'PATCH350_SecurityAudit',
              verifierId: 'ProductionTrustRegistry',
              verifierVersion: '1.0.0'
            },
            context,
            'UNPROVEN: ProductionTrustRegistry is not provisioned or frozen with a signed root authority manifest.'
          );
        }
        return baseOutput(
          {
            checkId: 'PATCH350_SecurityAudit',
            verifierId: 'ProductionTrustRegistry',
            verifierVersion: '1.0.0'
          },
          context,
          `UNPROVEN: Registry frozen for authority ${authorityId}, but full RBAC/API/security audit verifiers and external PKI/HSM/KMS lifecycle checks are not implemented.`
        );
      }
    },
    {
      checkId: 'PATCH350_DataIntegrityAudit',
      verifierId: 'TamperEvidenceVerifier',
      verifierVersion: TamperEvidenceVerifier.VERIFIER_VERSION,
      authoritySource: 'src/engine/verification/TamperEvidenceVerifier.ts',
      isProductionAuthoritative: false,
      execute: (context) => {
        const verification = TamperEvidenceVerifier.verifyArtifact(
          {
            artifactId: 'SECP-GATE350-WORKSPACE',
            canonicalRevision: context.canonicalRevision,
            artifactHash: context.artifactHash
          }
          // No trustedEvidence supplied: TamperEvidenceVerifier honestly returns UNPROVEN.
        );
        return baseOutput(
          {
            checkId: 'PATCH350_DataIntegrityAudit',
            verifierId: 'TamperEvidenceVerifier',
            verifierVersion: TamperEvidenceVerifier.VERIFIER_VERSION
          },
          context,
          `TamperEvidenceVerifier returned ${verification.verdict}: ${verification.reasons.join('; ')} (no trusted canonical evidence ledger supplied).`,
          verification.verdict === 'INVALID' ? 'INVALID' : verification.verdict === 'FAIL' ? 'FAIL' : 'UNPROVEN'
        );
      }
    },
    {
      checkId: 'PATCH350_EvidenceBusQualification',
      verifierId: 'EvidenceBus+EvidenceVerifier',
      verifierVersion: '1.0.0',
      authoritySource: 'src/engine/industrial-os/evidence-bus/EvidenceBus.ts',
      isProductionAuthoritative: false,
      execute: (context) => {
        const bus = EvidenceBus.getInstance();
        const storage = bus.getStorage();
        if (storage.length === 0) {
          return baseOutput(
            {
              checkId: 'PATCH350_EvidenceBusQualification',
              verifierId: 'EvidenceBus+EvidenceVerifier',
              verifierVersion: '1.0.0'
            },
            context,
            'UNPROVEN: In-memory EvidenceBus has 0 envelopes and canonical TrustedProducerAuthority is UNAVAILABLE.'
          );
        }
        const trustChecks = storage.map(env => bus.verifyCanonicalTrust(env));
        const rejectedCount = trustChecks.filter(r => !r.integrityValid || r.trustStatus === 'FAIL' || r.trustStatus === 'INVALID').length;
        if (rejectedCount > 0) {
          return baseOutput(
            {
              checkId: 'PATCH350_EvidenceBusQualification',
              verifierId: 'EvidenceBus+EvidenceVerifier',
              verifierVersion: '1.0.0'
            },
            context,
            `INVALID: EvidenceBus canonical verification rejected ${rejectedCount} envelope(s).`,
            'INVALID'
          );
        }
        const untrustedCount = trustChecks.filter(r => !r.valid || !r.trustVerified).length;
        if (untrustedCount > 0) {
          return baseOutput(
            {
              checkId: 'PATCH350_EvidenceBusQualification',
              verifierId: 'EvidenceBus+EvidenceVerifier',
              verifierVersion: '1.0.0'
            },
            context,
            `UNPROVEN: Verified integrity for ${storage.length} envelope(s), but ${untrustedCount} lack canonical production-authoritative producer trust.`
          );
        }
        return baseOutput(
          {
            checkId: 'PATCH350_EvidenceBusQualification',
            verifierId: 'EvidenceBus+EvidenceVerifier',
            verifierVersion: '1.0.0'
          },
          context,
          'UNPROVEN: Canonical persistence & WORM ledger status remain unprovisioned for production certification.'
        );
      }
    },
    {
      checkId: 'PATCH350_EvidenceImmutability',
      verifierId: 'EvidenceBus',
      verifierVersion: '1.0.0',
      authoritySource: 'src/engine/industrial-os/evidence-bus/EvidenceBus.ts',
      isProductionAuthoritative: false,
      execute: (context) => {
        return baseOutput(
          {
            checkId: 'PATCH350_EvidenceImmutability',
            verifierId: 'EvidenceBus',
            verifierVersion: '1.0.0'
          },
          context,
          'UNPROVEN: EvidenceBus storage is an in-memory mutable array supporting clear()/restoreSnapshot() with no durable WORM ledger.'
        );
      }
    }
  ];
}
