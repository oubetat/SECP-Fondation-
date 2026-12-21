/**
 * SECP Industrial OS v3 — Node-Only Reproducibility Cryptographic Signing & Verification Authority
 *
 * Mission: SECP-GATE183-INDEPENDENT-REPRODUCTION-ROOT-CAUSE-REMEDIATION-001
 */

import * as crypto from 'node:crypto';
import type {
  ReproducibleEngineeringPackage,
  ReproductionSignatureAlgorithm
} from './ReproducibilityTypes';
import type {
  ReproductionCryptoSignerPort,
  ReproductionCryptoVerifierPort
} from './IndependentReproductionOracle';
import {
  buildCanonicalEvidenceItemPayload,
  canonicalSerializeRepro,
  computeEvidenceHash,
  computeMasterPackageHash
} from './DeterministicPackageSolver';
import { validateCanonicalAuthorityPort } from '../trust/CanonicalAuthorityBrand';
import { TrustedProducerAuthority } from '../trust/TrustedProducerAuthority';
import type { TrustedKeyStatus } from '../trust/TrustedProducerAuthorityTypes';

const ALLOWED_ALGS: readonly ReproductionSignatureAlgorithm[] = ['ED25519', 'ECDSA-P256-SHA256'];

export interface ReproductionKeyEntry {
  readonly keyId: string;
  readonly producerId: string;
  readonly publicKeyPem: string;
  readonly allowedAlgorithms: readonly ReproductionSignatureAlgorithm[];
  readonly validFrom: string;
  readonly validUntil: string;
  readonly status: TrustedKeyStatus;
}

function validatePublicKeyForAlg(
  publicKeyPem: string,
  algorithm: ReproductionSignatureAlgorithm
): { ok: true; keyObject: crypto.KeyObject } | { ok: false; reason: string; errorCode: string } {
  try {
    const keyObject = crypto.createPublicKey(publicKeyPem);
    const keyType = keyObject.asymmetricKeyType;
    if (algorithm === 'ED25519') {
      if (keyType !== 'ed25519') {
        return {
          ok: false,
          reason: `Algorithm ED25519 requires ed25519 key, received '${String(keyType)}'.`,
          errorCode: 'KEY_ALGORITHM_MISMATCH'
        };
      }
      return { ok: true, keyObject };
    }
    if (algorithm === 'ECDSA-P256-SHA256') {
      if (keyType !== 'ec') {
        return {
          ok: false,
          reason: `Algorithm ECDSA-P256-SHA256 requires ec key, received '${String(keyType)}'.`,
          errorCode: 'KEY_ALGORITHM_MISMATCH'
        };
      }
      const curve = keyObject.asymmetricKeyDetails?.namedCurve;
      if (curve !== 'prime256v1' && curve !== 'P-256') {
        return {
          ok: false,
          reason: `Algorithm ECDSA-P256-SHA256 requires P-256/prime256v1 curve, received '${String(curve)}'.`,
          errorCode: 'KEY_CURVE_MISMATCH'
        };
      }
      return { ok: true, keyObject };
    }
    return {
      ok: false,
      reason: `Unsupported signature algorithm '${String(algorithm)}'.`,
      errorCode: 'UNSUPPORTED_SIGNATURE_ALGORITHM'
    };
  } catch (err) {
    return {
      ok: false,
      reason: `Invalid public key PEM: ${err instanceof Error ? err.message : String(err)}`,
      errorCode: 'INVALID_PUBLIC_KEY'
    };
  }
}

export interface TestOnlyReproductionHarness {
  readonly authorityId: string;
  readonly producerId: string;
  readonly keyId: string;
  readonly algorithm: ReproductionSignatureAlgorithm;
  readonly publicKeyPem: string;
  readonly trustAuthority: TrustedProducerAuthority;
  readonly verifier: ReproductionCryptoVerifierPort;
  readonly signer: ReproductionCryptoSignerPort;
  readonly isProductionAuthoritative: false;
  readonly environment: 'TEST_ONLY';
  signPackageEvidence(pkg: ReproducibleEngineeringPackage, signedAtIso?: string): ReproducibleEngineeringPackage;
  revokeKey(): void;
}

export function createTestOnlyReproductionHarness(options?: {
  authorityId?: string;
  producerId?: string;
  keyId?: string;
  algorithm?: ReproductionSignatureAlgorithm;
}): TestOnlyReproductionHarness {
  const authorityId = options?.authorityId ?? 'SECP-TEST-ONLY-REPRO-AUTHORITY';
  const producerId = options?.producerId ?? 'secp-test-repro-oracle';
  const keyId = options?.keyId ?? 'test-repro-key-01';
  const algorithm: ReproductionSignatureAlgorithm = options?.algorithm ?? 'ED25519';

  const keyPair =
    algorithm === 'ED25519'
      ? crypto.generateKeyPairSync('ed25519')
      : crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

  const publicKeyPem = keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const privateKeyObj = crypto.createPrivateKey(privateKeyPem);

  const trustAuthority = TrustedProducerAuthority.createEphemeralTestAuthority(authorityId);
  const authCheck = validateCanonicalAuthorityPort(trustAuthority);
  if (!authCheck.valid) {
    throw new Error('Failed to validate canonical ephemeral TrustedProducerAuthority.');
  }

  let keyStatus: TrustedKeyStatus = 'ACTIVE';
  const keyRecord: ReproductionKeyEntry = {
    keyId,
    producerId,
    publicKeyPem,
    allowedAlgorithms: [algorithm],
    validFrom: '2020-01-01T00:00:00.000Z',
    validUntil: '2035-12-31T23:59:59.999Z',
    status: keyStatus
  };

  const verifier: ReproductionCryptoVerifierPort = Object.freeze({
    verifierId: `repro-verifier-${keyId}`,
    environment: 'TEST_ONLY',
    backendStatus: 'TEST_ONLY',
    isProductionAuthoritative: false,
    verifyCanonicalSignature(input: Parameters<ReproductionCryptoVerifierPort['verifyCanonicalSignature']>[0]) {
      try {
        if (!ALLOWED_ALGS.includes(input.algorithm)) {
          return {
            valid: false,
            reason: `Disallowed algorithm '${String(input.algorithm)}'.`,
            errorCode: 'UNSUPPORTED_SIGNATURE_ALGORITHM'
          };
        }
        if (input.publicKeyId !== keyRecord.keyId) {
          return { valid: false, reason: `Unknown key '${input.publicKeyId}'.`, errorCode: 'UNKNOWN_KEY' };
        }
        if (input.producerId !== keyRecord.producerId) {
          return {
            valid: false,
            reason: `Producer mismatch: expected '${keyRecord.producerId}', got '${input.producerId}'.`,
            errorCode: 'PRODUCER_MISMATCH'
          };
        }
        if (keyStatus === 'REVOKED') {
          return { valid: false, reason: `Key '${keyId}' is REVOKED.`, errorCode: 'KEY_REVOKED' };
        }
        if (!keyRecord.allowedAlgorithms.includes(input.algorithm)) {
          return { valid: false, reason: `Algorithm '${input.algorithm}' not allowed for key '${keyId}'.`, errorCode: 'ALGORITHM_NOT_ALLOWED' };
        }
        const evalMs = input.evaluationTimeMs ?? Date.parse(input.signedAt);
        const fromMs = Date.parse(keyRecord.validFrom);
        const untilMs = Date.parse(keyRecord.validUntil);
        if (!Number.isFinite(evalMs) || evalMs < fromMs || evalMs > untilMs) {
          return { valid: false, reason: 'Signature outside key validity window.', errorCode: 'KEY_OUTSIDE_VALIDITY_WINDOW' };
        }
        const keyCheck = validatePublicKeyForAlg(keyRecord.publicKeyPem, input.algorithm);
        if (!keyCheck.ok) {
          return { valid: false, reason: keyCheck.reason, errorCode: keyCheck.errorCode };
        }
        const sigBytes = Buffer.from(input.signatureBase64, 'base64');
        const data = Buffer.from(input.canonicalString, 'utf8');
        const valid =
          input.algorithm === 'ED25519'
            ? crypto.verify(null, data, keyCheck.keyObject, sigBytes)
            : crypto.verify('sha256', data, keyCheck.keyObject, sigBytes);
        return valid
          ? { valid: true, reason: `${input.algorithm} asymmetric signature verified [TEST_ONLY]` }
          : { valid: false, reason: 'Asymmetric signature verification failed.', errorCode: 'SIGNATURE_MISMATCH' };
      } catch (err) {
        return {
          valid: false,
          reason: `Verification exception: ${err instanceof Error ? err.message : String(err)}`,
          errorCode: 'VERIFICATION_EXCEPTION'
        };
      }
    }
  });

  const signer: ReproductionCryptoSignerPort = Object.freeze({
    signerId: `repro-signer-${keyId}`,
    environment: 'TEST_ONLY',
    backendStatus: 'TEST_ONLY',
    isProductionAuthoritative: false,
    algorithm,
    publicKeyId: keyId,
    producerId,
    signCanonicalPayload(canonicalString: string) {
      const data = Buffer.from(canonicalString, 'utf8');
      const sigBytes =
        algorithm === 'ED25519'
          ? crypto.sign(null, data, privateKeyObj)
          : crypto.sign('sha256', data, privateKeyObj);
      return {
        signatureBase64: sigBytes.toString('base64'),
        signedAt: '2026-01-01T00:00:00.000Z',
        algorithm,
        publicKeyId: keyId,
        producerId
      };
    }
  });

  return Object.freeze({
    authorityId,
    producerId,
    keyId,
    algorithm,
    publicKeyPem,
    trustAuthority,
    verifier,
    signer,
    isProductionAuthoritative: false as const,
    environment: 'TEST_ONLY' as const,
    signPackageEvidence(pkg: ReproducibleEngineeringPackage, signedAtIso = '2026-01-01T00:00:00.000Z'): ReproducibleEngineeringPackage {
      const clone = JSON.parse(canonicalSerializeRepro(pkg)) as ReproducibleEngineeringPackage;
      for (const item of clone.evidence.evidenceItems) {
        const canonical = buildCanonicalEvidenceItemPayload({
          caseId: clone.manifest.caseId,
          inputManifestHash: clone.evidence.inputManifestHash,
          item
        });
        item.payloadDigestSha256 = canonical.digestSha256;
        const sig = signer.signCanonicalPayload(canonical.canonicalString);
        item.cryptographicSignature = sig.signatureBase64;
        item.signatureAlgorithm = sig.algorithm;
        item.publicKeyId = sig.publicKeyId;
        item.producerId = sig.producerId;
        item.signedAt = signedAtIso;
      }
      clone.evidence.evidenceHash = computeEvidenceHash(clone.evidence);
      clone.hashes.evidenceHash = clone.evidence.evidenceHash;
      clone.hashes.packageHash = computeMasterPackageHash({
        modelHash: clone.hashes.modelHash,
        materialHash: clone.hashes.materialHash,
        boundaryHash: clone.hashes.boundaryHash,
        meshHash: clone.hashes.meshHash,
        solverHash: clone.hashes.solverHash,
        seedHash: clone.hashes.seedHash,
        runtimeHash: clone.hashes.runtimeHash,
        evidenceHash: clone.hashes.evidenceHash,
        resultHash: clone.hashes.resultHash
      });
      clone.manifest.packageHash = clone.hashes.packageHash;
      clone.manifest.packageId = `PKG-REP-${clone.hashes.packageHash.substring(4, 16)}`;
      clone.manifest.trustStatus = 'TEST_ONLY';
      clone.manifest.isProductionAuthoritative = false;
      return clone;
    },
    revokeKey() {
      keyStatus = 'REVOKED';
    }
  });
}
