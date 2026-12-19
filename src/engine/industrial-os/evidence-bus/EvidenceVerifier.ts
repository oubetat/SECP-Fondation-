/**
 * SECP Industrial OS v2 — PATCH-157: Evidence Verifier
 * Pure, deterministic verification engine for Evidence Envelopes.
 *
 * TRUST BOUNDARY:
 * - Verifies deterministic SHA-256 digests (`payloadHash` and `envelopeHash`) and optional
 *   parent-evidence, CapabilityRegistry, and EventStore correlation links.
 * - Does NOT verify asymmetric public-key signatures or hardware attestation roots of trust;
 *   source identity rests on in-process `TrustedSourcePolicy` / `CapabilityRegistry` enforcement.
 */

import * as crypto from 'crypto';
import {
  ControlledEvidenceType,
  CONTROLLED_EVIDENCE_TYPES,
  EvidenceEnvelope,
  EvidenceEnvelopeCheck,
  EvidenceVerificationResult,
  EvidenceVerificationState,
  ParentLinkVerificationStatus
} from './types';
import { EvidenceEnvelopeFactory } from './EvidenceEnvelopeFactory';
import { EngineeringEventStore } from '../event-model/EngineeringEventStore';
import { CapabilityRegistry } from '../capabilities/CapabilityRegistry';
import type { EngineeringEvidence } from '../../evidence/EngineeringEvidenceTypes';
import { EvidenceVerificationEngine } from '../../evidence/EvidenceVerificationEngine';
import type {
  EvidenceTrustAuthorityPort,
  TrustBackendStatus
} from '../../trust/TrustedProducerAuthorityTypes';
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority
} from '../../trust/TrustedProducerAuthority';

export interface EvidenceVerificationOptions {
  readonly verifyParentExistence?: boolean;
  readonly parentResolver?: (parentEvidenceId: string) => EvidenceEnvelope | undefined;
  readonly verifyCapabilityRegistration?: boolean;
  readonly capabilityRegistry?: CapabilityRegistry;
  readonly verifyEventCorrelation?: boolean;
  readonly eventStore?: EngineeringEventStore;
  readonly trustAuthority?: EvidenceTrustAuthorityPort;
  readonly requireTrustedProducer?: boolean;
  readonly requireProductionAuthority?: boolean;
  readonly evaluationTimeMs?: number;
  readonly allowHistoricalRotatedKey?: boolean;
}

export class EvidenceVerifier {
  /**
   * Verifies an EvidenceEnvelope against cryptographic, structural, and correlation constraints.
   */
  public static verify(
    envelope: EvidenceEnvelope,
    options: EvidenceVerificationOptions = {}
  ): EvidenceVerificationResult {
    const checks: EvidenceEnvelopeCheck[] = [];
    const errors: string[] = [];
    const warnings: string[] = [];
    const timestamp = new Date().toISOString();

    if (!envelope || typeof envelope !== 'object') {
      errors.push('Evidence envelope is missing or malformed.');
      return Object.freeze({
        valid: false,
        verificationState: 'REJECTED',
        evidenceId: '',
        payloadHashMatch: false,
        envelopeHashMatch: false,
        integrityValid: false,
        trustVerified: false,
        trustStatus: 'INVALID',
        isProductionAuthoritative: false,
        trustBackendStatus: 'UNAVAILABLE',
        trustDetails: 'Evidence envelope is missing or malformed.',
        parentEvidenceValid: undefined,
        parentLinkStatus: 'NOT_APPLICABLE',
        checks: Object.freeze([]),
        errors: Object.freeze(errors),
        warnings: Object.freeze(warnings)
      });
    }

    // 1. Schema & Structural Integrity Check
    let schemaValid = true;
    if (!envelope.evidenceId || !envelope.evidenceId.startsWith('EVID-')) {
      schemaValid = false;
      errors.push('Evidence ID is missing or does not start with EVID- prefix.');
    }
    if (!CONTROLLED_EVIDENCE_TYPES.includes(envelope.evidenceType)) {
      schemaValid = false;
      errors.push(`Invalid evidence type: ${envelope.evidenceType}. Must be a controlled type.`);
    }
    if (!envelope.identity || typeof envelope.identity.sequence !== 'number' || !envelope.identity.timestamp) {
      schemaValid = false;
      errors.push('Identity block is malformed or missing sequence/timestamp.');
    }
    if (!envelope.provenance || !envelope.provenance.sourceCapability || !envelope.provenance.sourceOperation) {
      schemaValid = false;
      errors.push('Provenance block is missing required sourceCapability or sourceOperation.');
    }
    if (!envelope.correlation || !envelope.correlation.correlationId) {
      schemaValid = false;
      errors.push('Correlation block is missing required correlationId.');
    }
    if (!envelope.integrity || !envelope.integrity.payloadHash || !envelope.integrity.envelopeHash) {
      schemaValid = false;
      errors.push('Integrity block is missing payloadHash or envelopeHash.');
    }

    checks.push({
      checkId: 'CHK-SCHEMA',
      name: 'Schema & Structural Contract Validation',
      status: schemaValid ? 'PASS' : 'FAIL',
      details: schemaValid ? 'Structural envelope format conforms to schema.' : errors.join('; '),
      timestamp
    });

    // 2. Payload Cryptographic Hash Check
    let payloadHashMatch = false;
    if (envelope.payload && envelope.integrity) {
      const computedPayloadHash = EvidenceEnvelopeFactory.computePayloadHash(envelope.payload as Record<string, unknown>);
      payloadHashMatch = computedPayloadHash === envelope.integrity.payloadHash;
      if (!payloadHashMatch) {
        errors.push(`Payload hash mismatch! Computed: ${computedPayloadHash}, Stored: ${envelope.integrity.payloadHash}`);
      }
    }

    checks.push({
      checkId: 'CHK-PAYLOAD-HASH',
      name: 'Payload Cryptographic Integrity Check',
      status: payloadHashMatch ? 'PASS' : 'FAIL',
      details: payloadHashMatch
        ? 'SHA-256 payload digest matches immutable envelope hash.'
        : 'Tampered or modified payload detected.',
      timestamp
    });

    // 3. Envelope Cryptographic Digest Check
    let envelopeHashMatch = false;
    if (envelope.integrity && envelope.identity && envelope.provenance && envelope.correlation) {
      const envelopeCore = {
        evidenceId: envelope.evidenceId,
        evidenceType: envelope.evidenceType,
        sequence: envelope.identity.sequence,
        timestamp: envelope.identity.timestamp,
        sourceCapability: envelope.provenance.sourceCapability,
        sourceOperation: envelope.provenance.sourceOperation,
        correlationId: envelope.correlation.correlationId,
        eventId: envelope.correlation.eventId,
        workflowId: envelope.correlation.workflowId,
        runId: envelope.correlation.runId,
        engineeringObjectId: envelope.correlation.engineeringObjectId,
        parentEvidenceId: envelope.correlation.parentEvidenceId,
        payloadHash: envelope.integrity.payloadHash,
        previousEvidenceHash: envelope.integrity.previousEvidenceHash || null
      };

      const computedEnvelopeHash = crypto
        .createHash('sha256')
        .update(EvidenceEnvelopeFactory.canonicalJsonStringify(envelopeCore))
        .digest('hex');

      envelopeHashMatch = computedEnvelopeHash === envelope.integrity.envelopeHash;
      if (!envelopeHashMatch) {
        errors.push(`Envelope hash mismatch! Computed: ${computedEnvelopeHash}, Stored: ${envelope.integrity.envelopeHash}`);
      }
    }

    checks.push({
      checkId: 'CHK-ENVELOPE-HASH',
      name: 'Envelope Metadata Cryptographic Digest Check',
      status: envelopeHashMatch ? 'PASS' : 'FAIL',
      details: envelopeHashMatch
        ? 'Envelope envelopeHash digest is intact.'
        : 'Envelope metadata or correlation references have been modified.',
      timestamp
    });

    // 4. Parent Evidence Linkage Check (if applicable)
    let parentEvidenceValid: boolean | undefined = undefined;
    let parentLinkStatus: ParentLinkVerificationStatus = 'NOT_APPLICABLE';
    if (envelope.correlation?.parentEvidenceId) {
      if (options.verifyParentExistence === true && typeof options.parentResolver === 'function') {
        try {
          const parent = options.parentResolver(envelope.correlation.parentEvidenceId);
          if (parent !== undefined) {
            parentEvidenceValid = true;
            parentLinkStatus = 'VERIFIED';
          } else {
            parentEvidenceValid = false;
            parentLinkStatus = 'INVALID';
            errors.push(`Referenced parent evidence '${envelope.correlation.parentEvidenceId}' was not found.`);
          }
        } catch (err: unknown) {
          parentEvidenceValid = false;
          parentLinkStatus = 'INVALID';
          errors.push(
            `Parent evidence resolver error for '${envelope.correlation.parentEvidenceId}': ${err instanceof Error ? err.message : String(err)}`
          );
        }

        checks.push({
          checkId: 'CHK-PARENT-LINK',
          name: 'Parent Evidence Causation Linkage',
          status: parentLinkStatus === 'VERIFIED' ? 'PASS' : 'FAIL',
          details:
            parentLinkStatus === 'VERIFIED'
              ? `Parent evidence '${envelope.correlation.parentEvidenceId}' verified.`
              : `Broken parent evidence linkage.`,
          timestamp
        });
      } else {
        // Skipped check must NEVER be represented as verified PASS.
        parentEvidenceValid = undefined;
        parentLinkStatus = 'UNVERIFIED';
        warnings.push(
          `Parent evidence '${envelope.correlation.parentEvidenceId}' existence check was skipped (verifyParentExistence disabled or parentResolver missing); linkage is UNVERIFIED.`
        );

        checks.push({
          checkId: 'CHK-PARENT-LINK',
          name: 'Parent Evidence Causation Linkage',
          status: 'UNPROVEN',
          details: `Parent evidence '${envelope.correlation.parentEvidenceId}' existence check skipped; linkage is UNVERIFIED.`,
          timestamp
        });
      }
    }

    // 5. Capability Source Validation (if applicable)
    let capabilityValid: boolean | undefined = undefined;
    if (envelope.provenance?.sourceCapability && options.verifyCapabilityRegistration && options.capabilityRegistry) {
      const cap = options.capabilityRegistry.get(envelope.provenance.sourceCapability);
      capabilityValid = cap !== undefined;
      if (!capabilityValid) {
        errors.push(`Source capability '${envelope.provenance.sourceCapability}' is not registered in CapabilityRegistry.`);
      }

      checks.push({
        checkId: 'CHK-CAPABILITY-REG',
        name: 'Capability Source Registration Check',
        status: capabilityValid ? 'PASS' : 'FAIL',
        details: capabilityValid
          ? `Originating capability '${envelope.provenance.sourceCapability}' verified in registry.`
          : `Unknown or unregistered capability producer.`,
        timestamp
      });
    }

    // 6. Unified Event Correlation Check (if applicable)
    let eventCorrelationValid: boolean | undefined = undefined;
    if (envelope.correlation?.eventId && options.verifyEventCorrelation && options.eventStore) {
      const event = options.eventStore.getById(envelope.correlation.eventId);
      eventCorrelationValid = event !== undefined;
      if (!eventCorrelationValid) {
        errors.push(`Referenced event '${envelope.correlation.eventId}' was not found in EngineeringEventStore.`);
      }

      checks.push({
        checkId: 'CHK-EVENT-CORR',
        name: 'Unified Event Model Correlation Check',
        status: eventCorrelationValid ? 'PASS' : 'FAIL',
        details: eventCorrelationValid
          ? `Correlated event '${envelope.correlation.eventId}' verified in EventStore.`
          : `Event correlation broken: eventId not found.`,
        timestamp
      });
    }

    const parentCheckSatisfied =
      parentLinkStatus === 'NOT_APPLICABLE' ||
      (parentLinkStatus === 'VERIFIED' && parentEvidenceValid === true);

    const integrityValid =
      schemaValid &&
      payloadHashMatch &&
      envelopeHashMatch &&
      parentCheckSatisfied &&
      (capabilityValid === undefined || capabilityValid) &&
      (eventCorrelationValid === undefined || eventCorrelationValid);

    // 7. Canonical Trusted Producer & Asymmetric Signature Verification
    let trustVerified = false;
    let trustStatus: 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID' = 'UNPROVEN';
    let trustAuthorityId: string | undefined = undefined;
    let trustBackendStatus: TrustBackendStatus = 'UNAVAILABLE';
    let isProductionAuthoritative = false;
    let trustDetails = 'Integrity-only envelope check; canonical producer trust was not verified.';

    const enforceTrust = options.requireTrustedProducer === true || options.trustAuthority !== undefined;
    if (enforceTrust) {
      const candidateEvidence =
        envelope.payload &&
        typeof envelope.payload === 'object' &&
        (envelope.payload as Record<string, unknown>).engineeringEvidence &&
        typeof (envelope.payload as Record<string, unknown>).engineeringEvidence === 'object'
          ? ((envelope.payload as Record<string, unknown>).engineeringEvidence as EngineeringEvidence)
          : undefined;

      if (!options.trustAuthority) {
        trustStatus = 'UNPROVEN';
        trustVerified = false;
        trustDetails = 'No canonical TrustedProducerAuthority configured for envelope trust verification.';
        if (options.requireTrustedProducer) {
          warnings.push(trustDetails);
        }
      } else if (!isCanonicalTrustedProducerAuthority(options.trustAuthority)) {
        trustStatus = 'INVALID';
        trustVerified = false;
        trustDetails = 'Rejected non-canonical or spoofed trustAuthority on EvidenceVerifier.';
        errors.push(trustDetails);
      } else {
        const brand = getCanonicalAuthorityBrand(options.trustAuthority);
        trustAuthorityId = brand?.authorityId;
        trustBackendStatus = brand?.backendStatus ?? 'UNAVAILABLE';

        if (!candidateEvidence || typeof candidateEvidence.evidenceId !== 'string') {
          trustStatus = 'UNPROVEN';
          trustVerified = false;
          trustDetails = 'Envelope payload does not embed a signed EngineeringEvidence record (`payload.engineeringEvidence`).';
          if (options.requireTrustedProducer) {
            warnings.push(trustDetails);
          }
        } else {
          const evVerification = EvidenceVerificationEngine.verifyEvidence(candidateEvidence, {
            trustAuthority: options.trustAuthority,
            requireProductionAuthority: options.requireProductionAuthority,
            evaluationTimeMs: options.evaluationTimeMs,
            allowHistoricalRotatedKey: options.allowHistoricalRotatedKey
          });
          trustBackendStatus = evVerification.trustBackendStatus ?? trustBackendStatus;
          trustAuthorityId = evVerification.trustAuthorityId ?? trustAuthorityId;
          isProductionAuthoritative = Boolean(evVerification.isProductionAuthoritative);

          // Cross-check envelope provenance/metadata against embedded canonical EngineeringEvidence
          const embeddedProducerId = candidateEvidence.provenance?.producer?.id;
          const envelopeMetaProducer =
            typeof envelope.metadata?.producerId === 'string' ? envelope.metadata.producerId : undefined;
          const corrProducer = envelope.correlation?.producerIdentityId;
          const corrSubject = envelope.correlation?.engineeringObjectId;
          const provenanceProducer = envelope.provenance?.producerId;
          const explicitProducerConflict =
            (envelopeMetaProducer && envelopeMetaProducer !== embeddedProducerId) ||
            (corrProducer && corrProducer !== embeddedProducerId) ||
            (corrSubject && candidateEvidence.subject?.identityId && corrSubject !== candidateEvidence.subject.identityId) ||
            (provenanceProducer &&
              provenanceProducer !== envelope.provenance?.sourceCapability &&
              provenanceProducer !== embeddedProducerId);

          if (explicitProducerConflict) {
            trustStatus = 'INVALID';
            trustVerified = false;
            isProductionAuthoritative = false;
            trustDetails = `Envelope trust metadata mismatch with embedded EngineeringEvidence producer/subject ('${embeddedProducerId}').`;
            errors.push(trustDetails);
          } else if (evVerification.valid && evVerification.verdict === 'PASS') {
            trustStatus = 'PASS';
            trustVerified = true;
            trustDetails = `Canonical trust verified via '${trustAuthorityId}' (backendStatus=${trustBackendStatus}).`;
          } else {
            trustStatus =
              evVerification.verdict === 'FAIL'
                ? 'FAIL'
                : evVerification.verdict === 'INVALID'
                  ? 'INVALID'
                  : 'UNPROVEN';
            trustVerified = false;
            trustDetails =
              evVerification.errors[0] ||
              evVerification.warnings[0] ||
              `Canonical trust verification returned ${evVerification.verdict}.`;
            if (trustStatus === 'FAIL' || trustStatus === 'INVALID') {
              errors.push(...evVerification.errors);
            } else if (options.requireTrustedProducer) {
              warnings.push(...evVerification.warnings);
            }
          }
        }
      }

      checks.push(
        Object.freeze({
          checkId: 'CHK-CANONICAL-TRUST',
          name: 'Canonical Trusted Producer & Cryptographic Signature Check',
          status: trustStatus,
          details: trustDetails,
          timestamp
        })
      );
    }

    const trustSatisfied = !options.requireTrustedProducer || trustVerified;
    const allPassed = integrityValid && trustSatisfied;

    const verificationState: EvidenceVerificationState = allPassed
      ? 'VERIFIED'
      : !schemaValid
        ? 'REJECTED'
        : payloadHashMatch === false || envelopeHashMatch === false
          ? 'QUARANTINED'
          : trustStatus === 'FAIL' || trustStatus === 'INVALID'
            ? 'REJECTED'
            : parentLinkStatus === 'UNVERIFIED' || !trustSatisfied
              ? 'UNVERIFIED'
              : 'REJECTED';

    return Object.freeze({
      valid: allPassed,
      verificationState,
      evidenceId: envelope.evidenceId,
      payloadHashMatch,
      envelopeHashMatch,
      integrityValid,
      trustVerified,
      trustStatus,
      trustAuthorityId,
      trustBackendStatus,
      isProductionAuthoritative,
      trustDetails,
      parentEvidenceValid,
      parentLinkStatus,
      capabilityValid,
      eventCorrelationValid,
      checks: Object.freeze(checks.map(c => Object.freeze({ ...c }))),
      errors: Object.freeze(errors),
      warnings: Object.freeze(warnings)
    });
  }
}
