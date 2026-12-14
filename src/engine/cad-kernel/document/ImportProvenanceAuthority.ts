/**
 * SECP CAD Kernel — Authoritative Import Provenance & Cryptographic Trust Boundary
 * WP-A (SECP-P4F-F Final Engineering Closure)
 *
 * ARCHITECTURAL CONTRACT:
 * - Replaces superficial length/format checks and static signature strings with
 *   real SHA-256 content digests, B-Rep structural & volumetric validation, and
 *   cryptographic signature binding (Ed25519 / HMAC-SHA256 / ECDSA-P256-SHA256).
 * - Binds every imported solid to:
 *   format, sourceHash (SHA-256), importerId, importerVersion, documentId, revision,
 *   canonicalGeometryHash, topologyHash, and validationReportHash.
 * - Explicitly distinguishes trust states:
 *   ATTESTED | UNATTESTED | UNVERIFIED | TAMPERED
 */

import * as crypto from 'crypto';
import { AttestationSigner } from '../../attestation/AttestationSigner';
import { SigningKeyPair } from '../../attestation/types';
import { CanonicalSerializer } from '../../serialization/CanonicalSerializer';
import { Solid } from '../topology/TopologyContracts';
import { BRepHasher } from '../topology/BRepHasher';
import { BRepValidator } from '../brep/BRepValidator';
import { BRepKernel } from '../brep/BRepKernel';

export type ImportFormat = 'STEP' | 'IGES' | 'BREP' | 'PARASOLID';
export type ImportTrustState = 'ATTESTED' | 'UNATTESTED' | 'UNVERIFIED' | 'TAMPERED';

export interface ImportProvenanceRecord {
  format: ImportFormat;
  sourceHash: string;
  importerId: string;
  importerVersion: string;
  documentId: string;
  revision: string | number;
  canonicalGeometryHash: string;
  topologyHash: string;
  validationReportHash: string;
  keyId: string;
  algorithm: 'ED25519' | 'HMAC-SHA256' | 'ECDSA-P256-SHA256';
  verifierSignature: string;
  trustState: ImportTrustState;
  attestedAt?: string;
}

export interface AttestImportInput {
  format: ImportFormat;
  sourceContent?: string;
  sourceHash?: string;
  importerId: string;
  importerVersion: string;
  documentId: string;
  revision: string | number;
  solid: Solid;
  validationSummary?: Record<string, unknown>;
  keyPair?: SigningKeyPair;
  attestedAt?: string;
}

export interface VerifyImportProvenanceResult {
  valid: boolean;
  trustState: ImportTrustState;
  reason?: string;
  canonicalGeometryHash?: string;
  topologyHash?: string;
  volumeM3?: number;
}

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;
const ALLOWED_FORMATS: ReadonlySet<string> = new Set(['STEP', 'IGES', 'BREP', 'PARASOLID']);
const ALLOWED_ALGORITHMS: ReadonlySet<string> = new Set(['ED25519', 'HMAC-SHA256', 'ECDSA-P256-SHA256']);

export class ImportProvenanceAuthority {
  public static readonly DEFAULT_IMPORTER_ID = 'SECP_STEP_AP242_IMPORTER';
  public static readonly DEFAULT_IMPORTER_VERSION = '2.4.0';

  private static runtimeSigningKeyPair: SigningKeyPair | null = null;
  private static readonly trustedKeys: Map<string, { publicKey: string; importerId?: string }> = new Map();

  private static ensureDefaultKeyPair(): SigningKeyPair {
    if (!this.runtimeSigningKeyPair) {
      this.runtimeSigningKeyPair = AttestationSigner.generateTestKeyPair(
        'ED25519',
        'SECP_IMPORT_AUTHORITY_ED25519_01'
      );
      this.trustedKeys.set(this.runtimeSigningKeyPair.keyId, {
        publicKey: this.runtimeSigningKeyPair.publicKey,
        importerId: undefined
      });
    }
    return this.runtimeSigningKeyPair;
  }

  public static getDefaultPublicKeyInfo(): { keyId: string; publicKey: string; algorithm: 'ED25519' } {
    const kp = this.ensureDefaultKeyPair();
    return {
      keyId: kp.keyId,
      publicKey: kp.publicKey,
      algorithm: 'ED25519'
    };
  }

  public static registerTrustedPublicKey(keyId: string, publicKey: string, importerId?: string): void {
    if (!keyId || !publicKey) {
      throw new Error('[IMPORT_PROVENANCE_KEY_ERROR] Trusted key registration requires non-empty keyId and publicKey');
    }
    this.ensureDefaultKeyPair();
    this.trustedKeys.set(keyId, { publicKey, importerId });
  }

  public static unregisterTrustedPublicKey(keyId: string): void {
    this.trustedKeys.delete(keyId);
  }

  public static computeSha256(content: string): string {
    return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
  }

  private static buildBindingPayload(fields: {
    format: ImportFormat;
    sourceHash: string;
    importerId: string;
    importerVersion: string;
    documentId: string;
    revision: string | number;
    canonicalGeometryHash: string;
    topologyHash: string;
    validationReportHash: string;
    keyId: string;
    algorithm: string;
  }): string {
    const serialized = CanonicalSerializer.serialize({
      schema: 'SECP_IMPORT_PROVENANCE_V2',
      format: fields.format,
      sourceHash: fields.sourceHash.toLowerCase(),
      importerId: fields.importerId,
      importerVersion: fields.importerVersion,
      documentId: fields.documentId,
      revision: String(fields.revision),
      canonicalGeometryHash: fields.canonicalGeometryHash,
      topologyHash: fields.topologyHash,
      validationReportHash: fields.validationReportHash,
      validationStatus: 'VALID',
      keyId: fields.keyId,
      algorithm: fields.algorithm
    });
    return serialized.canonicalString;
  }

  private static validateImportedSolidGeometry(solid: unknown): {
    valid: boolean;
    reason?: string;
    geometryHash?: string;
    topologyHash?: string;
    volumeM3?: number;
  } {
    if (!solid || typeof solid !== 'object' || Array.isArray(solid)) {
      return { valid: false, reason: 'Imported shape is missing or non-object' };
    }

    const validator = new BRepValidator();
    const validation = validator.validate(solid as Solid);
    if (validation.status !== 'VALID') {
      return {
        valid: false,
        reason: `Imported B-Rep failed validation (${validation.manifoldStatus}): ${validation.diagnostics.map(d => d.message).join('; ')}`
      };
    }

    const solidObj = solid as Solid;
    const rawVol = BRepKernel.getCanonical().computeVolume(
      solidObj as Parameters<BRepKernel['computeVolume']>[0],
      { rawDivergence: true }
    );
    if (typeof rawVol !== 'number' || !Number.isFinite(rawVol) || rawVol <= 0) {
      return {
        valid: false,
        reason: `Imported B-Rep has invalid or non-positive divergence volume (${rawVol})`
      };
    }

    const evidence = BRepHasher.computeEvidence(solidObj);
    return {
      valid: true,
      geometryHash: evidence.geometryHash,
      topologyHash: evidence.topologyHash,
      volumeM3: rawVol
    };
  }

  /**
   * Produces a cryptographically attested ImportProvenanceRecord bound to the source payload,
   * importer identity/version, target document/revision, validated B-Rep hashes, and validation report.
   */
  public static attestImport(input: AttestImportInput): ImportProvenanceRecord {
    if (!ALLOWED_FORMATS.has(input.format)) {
      throw new Error(`[IMPORT_PROVENANCE_ERROR] Unsupported import format '${input.format}'`);
    }
    if (!input.documentId || input.documentId.trim().length === 0) {
      throw new Error('[IMPORT_PROVENANCE_ERROR] documentId is required for import attestation');
    }
    if (!input.importerId || input.importerId.trim().length === 0 || !input.importerVersion || input.importerVersion.trim().length === 0) {
      throw new Error('[IMPORT_PROVENANCE_ERROR] importerId and importerVersion are required');
    }

    const sourceHash =
      input.sourceContent !== undefined
        ? this.computeSha256(input.sourceContent)
        : (input.sourceHash || '').trim().toLowerCase();

    if (!SHA256_HEX_REGEX.test(sourceHash)) {
      throw new Error(
        `[IMPORT_PROVENANCE_ERROR] sourceHash must be a valid 64-char SHA-256 hex digest (received '${sourceHash}')`
      );
    }

    const solidCheck = this.validateImportedSolidGeometry(input.solid);
    if (!solidCheck.valid || !solidCheck.geometryHash || !solidCheck.topologyHash) {
      throw new Error(`[IMPORT_PROVENANCE_ERROR] ${solidCheck.reason || 'Invalid imported solid'}`);
    }

    const validationReportHash = this.computeSha256(
      CanonicalSerializer.serialize({
        validator: 'BRepValidator',
        status: 'VALID',
        geometryHash: solidCheck.geometryHash,
        topologyHash: solidCheck.topologyHash,
        volumeM3: Number((solidCheck.volumeM3 || 0).toFixed(12)),
        extra: input.validationSummary || {}
      }).canonicalString
    );

    const keyPair = input.keyPair || this.ensureDefaultKeyPair();
    if (!input.keyPair) {
      this.trustedKeys.set(keyPair.keyId, {
        publicKey: keyPair.publicKey,
        importerId: undefined
      });
    } else if (!this.trustedKeys.has(keyPair.keyId)) {
      this.trustedKeys.set(keyPair.keyId, {
        publicKey: keyPair.publicKey,
        importerId: input.importerId
      });
    }

    const payload = this.buildBindingPayload({
      format: input.format,
      sourceHash,
      importerId: input.importerId,
      importerVersion: input.importerVersion,
      documentId: input.documentId,
      revision: input.revision,
      canonicalGeometryHash: solidCheck.geometryHash,
      topologyHash: solidCheck.topologyHash,
      validationReportHash,
      keyId: keyPair.keyId,
      algorithm: keyPair.algorithm
    });

    const sigResult = AttestationSigner.sign(payload, keyPair);
    if (sigResult.status !== 'AVAILABLE' || !sigResult.signature) {
      throw new Error(`[IMPORT_PROVENANCE_ERROR] Cryptographic signing unavailable (${sigResult.status})`);
    }

    return {
      format: input.format,
      sourceHash,
      importerId: input.importerId,
      importerVersion: input.importerVersion,
      documentId: input.documentId,
      revision: input.revision,
      canonicalGeometryHash: solidCheck.geometryHash,
      topologyHash: solidCheck.topologyHash,
      validationReportHash,
      keyId: keyPair.keyId,
      algorithm: keyPair.algorithm,
      verifierSignature: sigResult.signature,
      trustState: 'ATTESTED',
      attestedAt: input.attestedAt || '2026-01-01T00:00:00.000Z'
    };
  }

  /**
   * Cryptographically verifies an ImportProvenanceRecord against the actual document identity,
   * revision, and B-Rep solid geometry. Rejects untrusted, unattested, replayed, or tampered records.
   */
  public static verify(
    provenanceCandidate: unknown,
    solidCandidate: unknown,
    expectedDocumentId: string,
    expectedRevision: string | number,
    options?: { expectedSourceContent?: string; untrustedKeyBehavior?: 'REJECT' }
  ): VerifyImportProvenanceResult {
    this.ensureDefaultKeyPair();

    if (!provenanceCandidate || typeof provenanceCandidate !== 'object' || Array.isArray(provenanceCandidate)) {
      return {
        valid: false,
        trustState: 'UNATTESTED',
        reason: 'Missing importProvenance attestation record'
      };
    }

    const prov = provenanceCandidate as Record<string, unknown>;
    if (typeof prov.format !== 'string' || !ALLOWED_FORMATS.has(prov.format)) {
      return {
        valid: false,
        trustState: 'UNATTESTED',
        reason: `Unsupported or missing import format '${String(prov.format)}'`
      };
    }

    if (typeof prov.sourceHash !== 'string' || !SHA256_HEX_REGEX.test(prov.sourceHash.trim())) {
      return {
        valid: false,
        trustState: 'UNATTESTED',
        reason: 'sourceHash must be a valid 64-character SHA-256 hex digest'
      };
    }

    if (
      typeof prov.importerId !== 'string' ||
      prov.importerId.trim().length === 0 ||
      typeof prov.importerVersion !== 'string' ||
      prov.importerVersion.trim().length === 0 ||
      typeof prov.canonicalGeometryHash !== 'string' ||
      !SHA256_HEX_REGEX.test(prov.canonicalGeometryHash.trim()) ||
      typeof prov.topologyHash !== 'string' ||
      !SHA256_HEX_REGEX.test(prov.topologyHash.trim()) ||
      typeof prov.validationReportHash !== 'string' ||
      !SHA256_HEX_REGEX.test(prov.validationReportHash.trim()) ||
      typeof prov.keyId !== 'string' ||
      prov.keyId.trim().length === 0 ||
      typeof prov.algorithm !== 'string' ||
      !ALLOWED_ALGORITHMS.has(prov.algorithm) ||
      typeof prov.verifierSignature !== 'string' ||
      prov.verifierSignature.trim().length < 32
    ) {
      return {
        valid: false,
        trustState: 'UNATTESTED',
        reason: 'Incomplete or non-cryptographic importProvenance binding fields'
      };
    }

    if (prov.trustState !== undefined && prov.trustState !== 'ATTESTED') {
      return {
        valid: false,
        trustState: prov.trustState === 'TAMPERED' ? 'TAMPERED' : 'UNVERIFIED',
        reason: `Import provenance declares non-trusted state '${String(prov.trustState)}'`
      };
    }

    // Cross-document & cross-revision replay protection
    if (String(prov.documentId || '') !== expectedDocumentId) {
      return {
        valid: false,
        trustState: 'TAMPERED',
        reason: `Cross-document provenance replay rejected: bound to '${String(prov.documentId)}', evaluated on '${expectedDocumentId}'`
      };
    }

    if (String(prov.revision ?? '') !== String(expectedRevision ?? '')) {
      return {
        valid: false,
        trustState: 'TAMPERED',
        reason: `Cross-revision provenance replay rejected: bound to rev '${String(prov.revision)}', evaluated on rev '${String(expectedRevision)}'`
      };
    }

    // Optional source payload digest verification
    if (options?.expectedSourceContent !== undefined) {
      const actualSourceHash = this.computeSha256(options.expectedSourceContent);
      if (actualSourceHash !== prov.sourceHash.toLowerCase()) {
        return {
          valid: false,
          trustState: 'TAMPERED',
          reason: `Source content SHA-256 mismatch: expected ${prov.sourceHash}, computed ${actualSourceHash}`
        };
      }
    }

    // Solid structural + manifold + volumetric verification
    const solidCheck = this.validateImportedSolidGeometry(solidCandidate);
    if (!solidCheck.valid || !solidCheck.geometryHash || !solidCheck.topologyHash) {
      return {
        valid: false,
        trustState: 'TAMPERED',
        reason: solidCheck.reason || 'Imported solid failed B-Rep validity checks'
      };
    }

    if (solidCheck.geometryHash !== prov.canonicalGeometryHash) {
      return {
        valid: false,
        trustState: 'TAMPERED',
        reason: `Imported solid geometry hash mismatch: provenance bound ${prov.canonicalGeometryHash}, actual solid ${solidCheck.geometryHash}`
      };
    }

    if (solidCheck.topologyHash !== prov.topologyHash) {
      return {
        valid: false,
        trustState: 'TAMPERED',
        reason: `Imported solid topology hash mismatch: provenance bound ${prov.topologyHash}, actual solid ${solidCheck.topologyHash}`
      };
    }

    // Public key lookup in trust store
    const trustedKey = this.trustedKeys.get(prov.keyId);
    if (!trustedKey) {
      return {
        valid: false,
        trustState: 'UNVERIFIED',
        reason: `Signing key '${prov.keyId}' is not in the trusted importer keyring`
      };
    }
    if (trustedKey.importerId && trustedKey.importerId !== prov.importerId) {
      return {
        valid: false,
        trustState: 'TAMPERED',
        reason: `Signing key '${prov.keyId}' is bound to importer '${trustedKey.importerId}', not '${prov.importerId}'`
      };
    }

    const payload = this.buildBindingPayload({
      format: prov.format as ImportFormat,
      sourceHash: prov.sourceHash,
      importerId: prov.importerId,
      importerVersion: prov.importerVersion,
      documentId: String(prov.documentId),
      revision: prov.revision as string | number,
      canonicalGeometryHash: prov.canonicalGeometryHash,
      topologyHash: prov.topologyHash,
      validationReportHash: prov.validationReportHash,
      keyId: prov.keyId,
      algorithm: prov.algorithm
    });

    const sigCheck = AttestationSigner.verifySignature(
      payload,
      prov.verifierSignature,
      prov.keyId,
      prov.algorithm,
      { [prov.keyId]: trustedKey.publicKey }
    );

    if (sigCheck === false) {
      return {
        valid: false,
        trustState: 'TAMPERED',
        reason: 'Import provenance cryptographic signature verification failed'
      };
    }
    if (sigCheck !== true) {
      return {
        valid: false,
        trustState: 'UNVERIFIED',
        reason: `Import provenance signature verification returned '${String(sigCheck)}'`
      };
    }

    return {
      valid: true,
      trustState: 'ATTESTED',
      canonicalGeometryHash: solidCheck.geometryHash,
      topologyHash: solidCheck.topologyHash,
      volumeM3: solidCheck.volumeM3
    };
  }
}
