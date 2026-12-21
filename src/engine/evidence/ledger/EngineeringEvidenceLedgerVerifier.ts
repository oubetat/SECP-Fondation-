/**
 * SECP Industrial OS v2 — Forensic Engineering Network
 * PATCH-161: Engineering Evidence Ledger Verifier
 * Contained for canonical TrustedProducerAuthority parity:
 * SHA-256 chain integrity is strictly labeled integrityOnly=true / trustVerified=false / UNPROVEN
 * unless verified by a provisioned canonical TrustedProducerAuthority.
 */

import { EvidenceHasher } from './EvidenceHasher';
import { EvidenceIntegrityChecker } from './EvidenceIntegrityChecker';
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority
} from '../../trust/TrustedProducerAuthority';
import type { TrustedProducerAuthority } from '../../trust/TrustedProducerAuthority';
import {
  EvidenceLedgerEntry,
  EvidenceLedgerVerdict,
  LedgerVerificationReport,
  EntryVerificationDetail,
  LedgerVerificationOptions
} from './types';

export class EngineeringEvidenceLedgerVerifier {
  /**
   * Verifies the complete ledger chain from sequence 0 to N-1.
   */
  public static verifyLedger(
    entries: readonly EvidenceLedgerEntry[],
    options?: LedgerVerificationOptions
  ): LedgerVerificationReport {
    const violations: string[] = [];
    const entryDetails: EntryVerificationDetail[] = [];
    const verifiedAt = new Date().toISOString();

    let trustAuthorityStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY' = 'UNAVAILABLE';
    let isProductionAuthoritative = false;
    let authorityRejected = false;

    if (options?.trustAuthority !== undefined) {
      if (!isCanonicalTrustedProducerAuthority(options.trustAuthority)) {
        authorityRejected = true;
        violations.push('Non-canonical or spoofed trustAuthority rejected by EngineeringEvidenceLedgerVerifier.');
      } else {
        const brand = getCanonicalAuthorityBrand(options.trustAuthority);
        const status = (options.trustAuthority as TrustedProducerAuthority).getStatus();
        if (!brand || status.authorityId !== brand.authorityId) {
          authorityRejected = true;
          violations.push('Canonical trustAuthority brand validation failed.');
        } else {
          trustAuthorityStatus = brand.backendStatus;
          isProductionAuthoritative =
            brand.environment === 'PRODUCTION' &&
            brand.backendStatus === 'PROVISIONED' &&
            brand.externalRootAnchorVerified &&
            status.isProductionAuthoritative;
        }
      }
    }

    if (entries.length === 0) {
      const blockedByProd = authorityRejected || (options?.requireProductionAuthority === true && !isProductionAuthoritative);
      return Object.freeze({
        status: authorityRejected ? 'INVALID' : blockedByProd ? 'UNPROVEN' : 'VALID',
        totalEntries: 0,
        verifiedEntries: 0,
        genesisValid: !authorityRejected,
        chainContinuous: !authorityRejected,
        integrityOnly: !isProductionAuthoritative,
        trustVerified: isProductionAuthoritative && !authorityRejected,
        trustStatus: authorityRejected ? 'INVALID' : isProductionAuthoritative ? 'PASS' : 'UNPROVEN',
        isProductionAuthoritative: !authorityRejected && isProductionAuthoritative,
        trustAuthorityStatus,
        violations: Object.freeze(violations),
        entryDetails: Object.freeze([]),
        verifiedAt
      });
    }

    let expectedPrevHash = EvidenceHasher.GENESIS_PREVIOUS_HASH;
    let overallStatus: EvidenceLedgerVerdict = authorityRejected ? 'INVALID' : 'VALID';
    let chainContinuous = true;
    let genesisValid = true;
    let brokenEntryIndex: number | undefined = undefined;

    const seenIds = new Set<string>();

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];

      if (entry.sequenceNumber !== i) {
        chainContinuous = false;
        if (overallStatus === 'VALID') overallStatus = 'CHAIN_BROKEN';
        if (brokenEntryIndex === undefined) brokenEntryIndex = i;
        violations.push(`Sequence discontinuity at index ${i}: expected sequence ${i}, found ${entry.sequenceNumber}`);
      }

      if (seenIds.has(entry.evidenceId)) {
        if (overallStatus === 'VALID') overallStatus = 'INVALID';
        violations.push(`Duplicate evidence ID detected in ledger: ${entry.evidenceId} at index ${i}`);
      }
      seenIds.add(entry.evidenceId);

      if (i === 0 && entry.previousEntryHash !== EvidenceHasher.GENESIS_PREVIOUS_HASH) {
        genesisValid = false;
        if (overallStatus === 'VALID') overallStatus = 'CHAIN_BROKEN';
        if (brokenEntryIndex === undefined) brokenEntryIndex = 0;
        violations.push(`Genesis entry has invalid previousHash: ${entry.previousEntryHash}`);
      }

      const checkResult = EvidenceIntegrityChecker.verifyEntry(entry, expectedPrevHash);

      entryDetails.push({
        entryIndex: i,
        evidenceId: entry.evidenceId,
        status: checkResult.verdict,
        calculatedHash: checkResult.recomputedEntryHash || '',
        expectedHash: entry.entryHash,
        reason: checkResult.details.join('; ') || undefined
      });

      if (checkResult.verdict !== 'VALID') {
        if (overallStatus === 'VALID') {
          overallStatus = checkResult.verdict;
        }
        if (brokenEntryIndex === undefined) {
          brokenEntryIndex = i;
        }
        violations.push(`Entry verification failed at index ${i} (${entry.evidenceId}): ${checkResult.details.join(', ')}`);
      }

      expectedPrevHash = entry.entryHash;
    }

    if (options?.requireProductionAuthority === true && !isProductionAuthoritative && overallStatus === 'VALID') {
      overallStatus = 'UNPROVEN';
      violations.push('Production ledger verification requires provisioned canonical TrustedProducerAuthority.');
    }

    const integrityValid = overallStatus === 'VALID';
    const trustVerified = integrityValid && isProductionAuthoritative && !authorityRejected;
    const trustStatus: 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID' =
      authorityRejected || overallStatus === 'INVALID' || overallStatus === 'CHAIN_BROKEN'
        ? 'INVALID'
        : trustVerified
          ? 'PASS'
          : 'UNPROVEN';

    return Object.freeze({
      status: overallStatus,
      totalEntries: entries.length,
      verifiedEntries: entryDetails.filter(e => e.status === 'VALID').length,
      genesisValid,
      chainContinuous,
      integrityOnly: !trustVerified,
      trustVerified,
      trustStatus,
      isProductionAuthoritative: trustVerified,
      trustAuthorityStatus,
      brokenEntryIndex,
      violations: Object.freeze(violations),
      entryDetails: Object.freeze(entryDetails),
      verifiedAt
    });
  }

  public static findBrokenChains(entries: readonly EvidenceLedgerEntry[]): {
    brokenIndexes: number[];
    missingParents: { evidenceId: string; parentId: string }[];
  } {
    const report = this.verifyLedger(entries);
    const brokenIndexes: number[] = [];
    if (report.brokenEntryIndex !== undefined) {
      brokenIndexes.push(report.brokenEntryIndex);
    }

    const idMap = new Set(entries.map(e => e.evidenceId));
    const missingParents: { evidenceId: string; parentId: string }[] = [];

    for (const e of entries) {
      if (e.record.parentEvidence && !idMap.has(e.record.parentEvidence)) {
        missingParents.push({
          evidenceId: e.evidenceId,
          parentId: e.record.parentEvidence
        });
      }
    }

    return {
      brokenIndexes,
      missingParents
    };
  }
}
