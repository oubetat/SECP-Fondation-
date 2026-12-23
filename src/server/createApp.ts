import express from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { CollisionAuthority } from '../engine/collision-authority/CollisionAuthority';
import { CollisionPersistenceEngine } from '../engine/collision-authority/persistence/CollisionPersistenceEngine';
import { CollisionTruthThread } from '../engine/collision-authority/persistence/CollisionTruthThread';
import { HardAcceptanceGateP0 } from '../engine/collision-authority/HardAcceptanceGateP0';
import { HardAcceptanceGateP6 } from '../engine/collision-authority/HardAcceptanceGateP6';
import { HardAcceptanceGateP7 } from '../engine/collision-authority/HardAcceptanceGateP7';
import { HardAcceptanceGateP8 } from '../engine/collision-authority/HardAcceptanceGateP8';
import { AIMaterialExplorationEngine } from '../engine/fem/core/AIMaterialExplorationEngine';
import { FEMModel } from '../engine/fem/core/FEMTypes';
import { SpatialMaterialField } from '../engine/fem/core/SpatialMaterialField';
import { CanonicalPersistentEvidenceAuthority } from '../engine/industrial-os/evidence-bus/CanonicalPersistentEvidenceAuthority';
import { EvidenceBus } from '../engine/industrial-os/evidence-bus/EvidenceBus';
import { UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY } from '../engine/trust/TrustedProducerAuthority';
import { detectCallerTrustOverrideAttempt } from '../engine/trust/CanonicalTrustConsumptionContract';
import {
  securityHeadersMiddleware,
  createCorsMiddleware,
  createRateLimiter,
  createAuthGuard,
  safeErrorHandler,
  type SecpSecurityOptions
} from './securityMiddleware';
import {
  isSafeIdentifier,
  validateCollisionEvaluateBody,
  validateReplayBody,
  validateGateRunBody,
  validateCopilotBody,
  validateMaterialExploreBody,
  validateEvidencePostBody
} from './validation';
import { GateReportStore } from './gateReportStore';
import { createObservabilityHub, type ObservabilityOptions } from './observability';
import { requireFirebaseAuth, type AuthRequest } from '../middleware/auth.ts';
import { isSqlConfigured } from '../db/index.ts';
import { getOrCreateUser } from '../db/users.ts';
import {
  appendEvidenceRecord,
  listSqlEvidenceEntries,
  verifySqlEvidenceChain,
  EvidenceConflictError,
  EvidenceValidationError
} from '../db/evidenceRepository.ts';
import {
  saveGateReportToSql,
  getLatestGateReportFromSql
} from '../db/gateReportsRepository.ts';
import {
  createBackupManifest,
  listBackupManifests,
  signStoredBackupManifest,
  verifyStoredBackupManifest,
  restoreStoredBackupManifest
} from '../db/backupService.ts';
import { createConfiguredExternalKmsSigner } from '../engine/trust/ExternalKmsSignerAdapter.ts';
import {
  registerPublicSigningKey,
  listPublicSigningKeys,
  revokePublicSigningKey,
  commitMonotonicCheckpointToSql,
  listMonotonicCheckpoints,
  verifyAndOptionallyRecordCertificate,
  TrustRegistryConflictError,
  TrustRegistryValidationError
} from '../db/trustRepository.ts';

export interface CreateSecpAppOptions {
  readonly isProduction?: boolean;
  readonly allowedOrigins?: string;
  readonly authOptions?: SecpSecurityOptions;
  readonly observabilityOptions?: ObservabilityOptions;
  readonly evidenceStorageDir?: string;
  readonly gateReportsDir?: string;
  readonly rateLimitOverrides?: {
    readonly windowMs?: number;
    readonly readMax?: number;
    readonly writeMax?: number;
    readonly gateMax?: number;
    readonly aiMax?: number;
  };
  readonly attachApiNotFoundHandler?: boolean;
  readonly attachErrorHandler?: boolean;
}

export function createSecpApp(options: CreateSecpAppOptions = {}) {
  const app = express();
  const isProduction = options.isProduction ?? process.env.NODE_ENV === 'production';
  const gateReportStore = new GateReportStore(options.gateReportsDir);
  const observability = createObservabilityHub(options.observabilityOptions);

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeadersMiddleware());
  app.use(observability.middleware());
  app.use(createCorsMiddleware(options.allowedOrigins ?? process.env.SECP_ALLOWED_ORIGINS));
  app.use(express.json({ limit: '10mb' }));

  const auth = createAuthGuard(options.authOptions);
  if (!process.env.VITEST) {
    if (!auth.enforceAuth) {
      console.warn(
        '[SECP_AUTH_WARN] Running in unconfigured dev-preview mode (no SECP_API_TOKENS). Set SECP_API_TOKENS and SECP_AUTH_MODE=enforce before deploying.'
      );
    } else if (!auth.isAuthConfigured) {
      console.error(
        '[SECP_AUTH_ERROR] Authentication is enforced (NODE_ENV=production or SECP_AUTH_MODE=enforce) but SECP_API_TOKENS is missing. Protected API routes will fail closed with 503.'
      );
    }
  }

  const rlWindowMs = options.rateLimitOverrides?.windowMs ?? 60_000;
  const readLimiter = createRateLimiter({
    windowMs: rlWindowMs,
    maxRequests: options.rateLimitOverrides?.readMax ?? 120,
    scope: 'api-read'
  });
  const writeLimiter = createRateLimiter({
    windowMs: rlWindowMs,
    maxRequests: options.rateLimitOverrides?.writeMax ?? 40,
    scope: 'api-write'
  });
  const gateLimiter = createRateLimiter({
    windowMs: rlWindowMs,
    maxRequests: options.rateLimitOverrides?.gateMax ?? 10,
    scope: 'api-gates'
  });
  const aiLimiter = createRateLimiter({
    windowMs: rlWindowMs,
    maxRequests: options.rateLimitOverrides?.aiMax ?? 20,
    scope: 'api-ai'
  });

  // Initialize Default Providers safely without aborting startup
  try {
    CollisionAuthority.ensureDefaultProviders();
  } catch (err) {
    if (!process.env.VITEST) {
      console.error('[STARTUP_PROVIDER_INIT_WARN]', err);
    }
  }

  // Initialize Single Authoritative Persistent Evidence Backend
  const evidenceAuthority = options.evidenceStorageDir
    ? new CanonicalPersistentEvidenceAuthority({ storageDir: options.evidenceStorageDir })
    : new CanonicalPersistentEvidenceAuthority();
  EvidenceBus.getInstance().attachPersistentAuthority(evidenceAuthority);

  // Health and System Status
  app.get('/api/health', (_req, res) => {
    const evStatus = evidenceAuthority.getStatus();
    res.json({
      status: 'OK',
      system: 'SECP Industrial OS v3 — Spatial Safety & Collision Authority Platform',
      version: '3.0.0',
      authorityState: 'OPERATIONAL',
      defaultProvider: 'EXACT_NARROW_PHASE_PROVIDER_P1',
      supportedDomains: ['ASSEMBLY', 'CAM_MULTI_AXIS', 'KINEMATIC_MECHANISM', 'NC_SIMULATION'],
      truthThreadEvents: CollisionTruthThread.getEvents().length,
      evidencePersistenceStatus: evStatus.persistenceStatus,
      evidenceRecordCount: evStatus.recordCount,
      timestampIso: new Date().toISOString()
    });
  });

  // Phase 4: Server-Side Observability & Alerting Endpoints (RBAC AUDITOR+ only)
  app.get('/api/observability/metrics', readLimiter, auth.requireRole('AUDITOR'), (req, res) => {
    const acceptHeader = typeof req.headers.accept === 'string' ? req.headers.accept : '';
    if (req.query.format === 'prometheus' || acceptHeader.includes('text/plain')) {
      res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
      return res.status(200).send(observability.formatPrometheus());
    }
    return res.json({
      success: true,
      timestampIso: new Date().toISOString(),
      metrics: observability.getSnapshot()
    });
  });

  app.get('/api/observability/alerts', readLimiter, auth.requireRole('AUDITOR'), (_req, res) => {
    return res.json({
      success: true,
      timestampIso: new Date().toISOString(),
      ...observability.getAlerts()
    });
  });

  // Canonical Persistent Evidence Authority Endpoints
  app.get('/api/evidence/status', readLimiter, auth.requireRole('VIEWER'), (_req, res) => {
    const status = evidenceAuthority.getStatus();
    const httpCode = status.persistenceStatus === 'UNAVAILABLE' ? 503 : status.persistenceStatus === 'FAILED' ? 500 : 200;
    res.status(httpCode).json({
      ...status,
      trustAuthority: UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY.getStatus()
    });
  });

  app.get('/api/evidence', readLimiter, auth.requireRole('VIEWER'), (_req, res) => {
    const listed = evidenceAuthority.listEntries();
    if (!listed.ok) {
      return res.status(listed.persistenceStatus === 'UNAVAILABLE' ? 503 : 500).json(listed);
    }
    return res.json(listed);
  });

  app.get('/api/evidence/:evidenceId', readLimiter, auth.requireRole('VIEWER'), (req, res) => {
    if (!isSafeIdentifier(req.params.evidenceId)) {
      return res.status(400).json({ ok: false, errorCode: 'INVALID_EVIDENCE_ID', errorMessage: 'Invalid evidenceId parameter.' });
    }
    const expectedRevision = typeof req.query.canonicalRevision === 'string' ? req.query.canonicalRevision : undefined;
    const expectedArtifactHash = typeof req.query.canonicalArtifactHash === 'string' ? req.query.canonicalArtifactHash : undefined;
    const result = evidenceAuthority.getById(req.params.evidenceId, {
      canonicalRevision: expectedRevision,
      canonicalArtifactHash: expectedArtifactHash
    });
    if (result.ok) {
      return res.json(result);
    }
    if (result.status === 'UNAVAILABLE') {
      return res.status(503).json(result);
    }
    if (result.status === 'MISSING') {
      return res.status(404).json(result);
    }
    return res.status(409).json(result);
  });

  app.post('/api/evidence', writeLimiter, auth.requireRole('AUDITOR'), (req, res) => {
    const bodyCheck = validateEvidencePostBody(req.body);
    const body = (req.body || {}) as Record<string, any>;
    const { envelope, binding } = body;
    const overrideViolations = [
      ...detectCallerTrustOverrideAttempt(body),
      ...detectCallerTrustOverrideAttempt(envelope),
      ...detectCallerTrustOverrideAttempt((envelope as Record<string, unknown> | undefined)?.metadata)
    ];
    if (overrideViolations.length > 0) {
      observability.recordSecurityEvent('TRUST_OVERRIDE_ATTEMPT', '/api/evidence', overrideViolations.join('; '));
      return res.status(422).json({
        ok: false,
        persistenceStatus: 'FAILED',
        errorCode: 'CALLER_TRUST_OVERRIDE_REJECTED',
        errorMessage: overrideViolations.join('; '),
        trustStatus: 'INVALID',
        isProductionAuthoritative: false,
        violations: overrideViolations
      });
    }
    if (!bodyCheck.ok) {
      return res.status(400).json({
        ok: false,
        persistenceStatus: 'FAILED',
        errorCode: 'INVALID_EVIDENCE_PAYLOAD',
        errorMessage: bodyCheck.error
      });
    }
    const result = evidenceAuthority.persist({ envelope, binding });
    if (result.ok) {
      return res.status(201).json(result);
    }
    if (result.persistenceStatus === 'UNAVAILABLE') {
      return res.status(503).json(result);
    }
    if (
      result.errorCode === 'DUPLICATE_EVIDENCE_ID' ||
      result.errorCode === 'REVISION_CONFLICT' ||
      result.errorCode === 'ARTIFACT_HASH_CONFLICT'
    ) {
      return res.status(409).json(result);
    }
    return res.status(422).json(result);
  });

  // Phase 2: PostgreSQL + Firebase Auth Protected Endpoints (Immutable Evidence, Gates, Backups)
  const ensureDbConfigured = (res: express.Response): boolean => {
    if (!isSqlConfigured()) {
      res.status(503).json({
        success: false,
        errorCode: 'DATABASE_NOT_CONFIGURED',
        error: 'Database service is not configured.'
      });
      return false;
    }
    return true;
  };

  const hasDbRole = (userRole: string, allowed: readonly string[]): boolean =>
    allowed.includes(userRole.toUpperCase());

  app.get('/api/db/auth/me', readLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      const user = await getOrCreateUser(uid, email);
      return res.json({
        success: true,
        user: {
          uid: user.uid,
          email: user.email,
          role: user.role,
          createdAt: user.createdAt
        }
      });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to load authenticated user profile.' });
    }
  });

  app.get('/api/db/evidence', readLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    try {
      await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      const rawLimit = Number(req.query.limit);
      const limit = Number.isFinite(rawLimit) ? rawLimit : 100;
      const entries = await listSqlEvidenceEntries(limit);
      return res.json({
        success: true,
        trustStatus: 'UNPROVEN',
        entries
      });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to retrieve evidence entries.' });
    }
  });

  app.get('/api/db/evidence/verify', readLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    try {
      await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      const report = await verifySqlEvidenceChain();
      return res.status(report.valid ? 200 : 409).json({
        success: report.valid,
        ...report
      });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to verify evidence chain.' });
    }
  });

  app.post('/api/db/evidence', writeLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    try {
      const user = await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      if (!hasDbRole(user.role, ['AUDITOR', 'ADMIN'])) {
        return res.status(403).json({
          success: false,
          errorCode: 'FORBIDDEN',
          error: 'Role lacks permission to append immutable evidence.'
        });
      }
      const bodyCheck = validateEvidencePostBody(req.body);
      const body = (req.body || {}) as Record<string, any>;
      const overrideViolations = [
        ...detectCallerTrustOverrideAttempt(body),
        ...detectCallerTrustOverrideAttempt(body.envelope),
        ...detectCallerTrustOverrideAttempt((body.envelope as Record<string, unknown> | undefined)?.metadata)
      ];
      if (overrideViolations.length > 0) {
        observability.recordSecurityEvent('TRUST_OVERRIDE_ATTEMPT', '/api/db/evidence', overrideViolations.join('; '));
        return res.status(422).json({
          success: false,
          errorCode: 'CALLER_TRUST_OVERRIDE_REJECTED',
          error: overrideViolations.join('; '),
          trustStatus: 'INVALID'
        });
      }
      if (!bodyCheck.ok) {
        return res.status(400).json({
          success: false,
          errorCode: 'INVALID_EVIDENCE_PAYLOAD',
          error: bodyCheck.error
        });
      }
      const record = await appendEvidenceRecord({
        envelope: body.envelope,
        binding: body.binding,
        createdByUid: user.uid
      });
      return res.status(201).json({
        success: true,
        persistenceStatus: 'PERSISTED',
        trustStatus: 'UNPROVEN',
        record
      });
    } catch (err) {
      if (err instanceof EvidenceConflictError) {
        return res.status(409).json({ success: false, errorCode: err.code, error: err.message });
      }
      if (err instanceof EvidenceValidationError) {
        return res.status(422).json({ success: false, errorCode: err.code, error: err.message });
      }
      return res.status(500).json({ success: false, error: 'Failed to append evidence record.' });
    }
  });

  app.get('/api/db/gates', readLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    try {
      await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      const latest = await getLatestGateReportFromSql();
      return res.json({ success: true, ...latest });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to load gate reports.' });
    }
  });

  app.get('/api/db/backups', readLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    try {
      await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      const manifests = await listBackupManifests();
      return res.json({ success: true, manifests });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to list backup manifests.' });
    }
  });

  app.post('/api/db/backups', writeLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    try {
      const user = await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      if (!hasDbRole(user.role, ['AUDITOR', 'ADMIN'])) {
        return res.status(403).json({
          success: false,
          errorCode: 'FORBIDDEN',
          error: 'Role lacks permission to create backup snapshots.'
        });
      }
      const manifest = await createBackupManifest(user.uid);
      return res.status(201).json({ success: true, manifest });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to create backup manifest.' });
    }
  });

  app.post('/api/db/backups/:backupId/verify', readLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    if (!isSafeIdentifier(req.params.backupId)) {
      return res.status(400).json({ success: false, errorCode: 'INVALID_BACKUP_ID', error: 'Invalid backupId parameter.' });
    }
    try {
      await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      const verification = await verifyStoredBackupManifest(req.params.backupId);
      if (verification.status === 'NOT_FOUND') {
        return res.status(404).json({ success: false, verification });
      }
      return res.status(verification.valid ? 200 : 409).json({
        success: verification.valid,
        verification
      });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to verify backup manifest.' });
    }
  });

  app.post('/api/db/backups/:backupId/restore', gateLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    if (!isSafeIdentifier(req.params.backupId)) {
      return res.status(400).json({ success: false, errorCode: 'INVALID_BACKUP_ID', error: 'Invalid backupId parameter.' });
    }
    try {
      const user = await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      if (!hasDbRole(user.role, ['ADMIN'])) {
        return res.status(403).json({
          success: false,
          errorCode: 'FORBIDDEN',
          error: 'ADMIN role is required to restore a backup manifest.'
        });
      }
      const outcome = await restoreStoredBackupManifest(req.params.backupId);
      if (!outcome.ok) {
        const status = outcome.errorCode === 'NOT_FOUND' ? 404 : 409;
        return res.status(status).json({ success: false, ...outcome });
      }
      return res.json({ success: true, ...outcome });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to restore backup manifest.' });
    }
  });

  app.post('/api/db/backups/:backupId/sign', writeLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    if (!isSafeIdentifier(req.params.backupId)) {
      return res.status(400).json({ success: false, errorCode: 'INVALID_BACKUP_ID', error: 'Invalid backupId parameter.' });
    }
    try {
      const user = await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      if (!hasDbRole(user.role, ['ADMIN'])) {
        return res.status(403).json({
          success: false,
          errorCode: 'FORBIDDEN',
          error: 'ADMIN role is required to sign a backup manifest.'
        });
      }
      const signer = createConfiguredExternalKmsSigner();
      const signed = await signStoredBackupManifest(req.params.backupId, signer);
      if (!signed.ok) {
        const status =
          signed.errorCode === 'KMS_NOT_CONFIGURED'
            ? 503
            : signed.errorCode === 'NOT_FOUND'
              ? 404
              : 409;
        return res.status(status).json({ success: false, errorCode: signed.errorCode, error: signed.errorMessage });
      }
      return res.json({ success: true, ...signed });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to sign backup manifest.' });
    }
  });

  // Phase 3: External KMS/HSM Trust Registry, Key Revocation, Monotonic Checkpoints & Certificate Verification
  app.get('/api/db/trust/status', readLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    try {
      await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      const kmsStatus = createConfiguredExternalKmsSigner().getStatus();
      const keys = await listPublicSigningKeys();
      const checkpoints = await listMonotonicCheckpoints(1);
      return res.json({
        success: true,
        kms: kmsStatus,
        productionTrustAuthority: UNCONFIGURED_PRODUCTION_TRUST_AUTHORITY.getStatus(),
        activeKeyCount: keys.filter((k) => k.status === 'ACTIVE').length,
        revokedKeyCount: keys.filter((k) => k.status === 'REVOKED').length,
        highWaterSequence: checkpoints[0]?.monotonicSequence ?? 0,
        highWaterDigest: checkpoints[0]?.ledgerHeadDigest ?? null,
        isProductionAuthoritative: false
      });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to load trust status.' });
    }
  });

  app.get('/api/db/trust/keys', readLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    try {
      await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      const keys = await listPublicSigningKeys();
      return res.json({ success: true, keys });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to list signing keys.' });
    }
  });

  app.post('/api/db/trust/keys', writeLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    try {
      const user = await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      if (!hasDbRole(user.role, ['ADMIN'])) {
        return res.status(403).json({
          success: false,
          errorCode: 'FORBIDDEN',
          error: 'ADMIN role is required to register signing keys.'
        });
      }
      const body = (req.body || {}) as Record<string, unknown>;
      if (!isSafeIdentifier(body.keyId)) {
        return res.status(400).json({ success: false, errorCode: 'INVALID_KEY_ID', error: 'Invalid keyId parameter.' });
      }
      if (typeof body.algorithm !== 'string' || typeof body.publicKeyPem !== 'string') {
        return res.status(400).json({
          success: false,
          errorCode: 'INVALID_REQUEST',
          error: 'algorithm and publicKeyPem are required.'
        });
      }
      const environment = body.environment === 'PRODUCTION' ? 'PRODUCTION' : 'TEST_ONLY';
      const registered = await registerPublicSigningKey({
        keyId: body.keyId,
        algorithm: body.algorithm,
        publicKeyPem: body.publicKeyPem,
        environment,
        registeredByUid: user.uid
      });
      return res.status(201).json({ success: true, key: registered });
    } catch (err) {
      if (err instanceof TrustRegistryConflictError) {
        return res.status(409).json({ success: false, errorCode: err.code, error: err.message });
      }
      if (err instanceof TrustRegistryValidationError) {
        return res.status(422).json({ success: false, errorCode: err.code, error: err.message });
      }
      return res.status(500).json({ success: false, error: 'Failed to register signing key.' });
    }
  });

  app.post('/api/db/trust/keys/:keyId/revoke', writeLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    if (!isSafeIdentifier(req.params.keyId)) {
      return res.status(400).json({ success: false, errorCode: 'INVALID_KEY_ID', error: 'Invalid keyId parameter.' });
    }
    try {
      const user = await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      if (!hasDbRole(user.role, ['ADMIN'])) {
        return res.status(403).json({
          success: false,
          errorCode: 'FORBIDDEN',
          error: 'ADMIN role is required to revoke signing keys.'
        });
      }
      const body = (req.body || {}) as Record<string, unknown>;
      const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'Manual revocation by ADMIN';
      const revoked = await revokePublicSigningKey({ keyId: req.params.keyId, reason });
      if (!revoked) {
        return res.status(404).json({ success: false, errorCode: 'NOT_FOUND', error: 'Signing key not found.' });
      }
      return res.json({ success: true, key: revoked });
    } catch (err) {
      if (err instanceof TrustRegistryConflictError) {
        return res.status(409).json({ success: false, errorCode: err.code, error: err.message });
      }
      return res.status(500).json({ success: false, error: 'Failed to revoke signing key.' });
    }
  });

  app.get('/api/db/trust/checkpoints', readLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    try {
      await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      const rawLimit = Number(req.query.limit);
      const checkpoints = await listMonotonicCheckpoints(Number.isFinite(rawLimit) ? rawLimit : 50);
      return res.json({ success: true, isProductionAuthoritative: false, checkpoints });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to list monotonic checkpoints.' });
    }
  });

  app.post('/api/db/trust/checkpoints', writeLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    try {
      const user = await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      if (!hasDbRole(user.role, ['AUDITOR', 'ADMIN'])) {
        return res.status(403).json({
          success: false,
          errorCode: 'FORBIDDEN',
          error: 'Role lacks permission to commit monotonic checkpoints.'
        });
      }
      const body = (req.body || {}) as Record<string, any>;
      if (!isSafeIdentifier(body.requestId) || !isSafeIdentifier(body.storeId)) {
        return res.status(400).json({
          success: false,
          errorCode: 'INVALID_REQUEST',
          error: 'Valid requestId and storeId are required.'
        });
      }
      const evaluation = await commitMonotonicCheckpointToSql({
        input: {
          requestId: body.requestId,
          storeId: body.storeId,
          environment: body.environment === 'PRODUCTION' ? 'PRODUCTION' : 'TEST_ONLY',
          callerScope: body.callerScope === 'PRODUCTION' ? 'PRODUCTION' : 'TEST_ONLY',
          monotonicSequence: Number(body.monotonicSequence),
          ledgerHeadDigest: String(body.ledgerHeadDigest ?? ''),
          stateSnapshotDigest: String(body.stateSnapshotDigest ?? ''),
          revocationStateDigest: String(body.revocationStateDigest ?? ''),
          issuedAtIso: String(body.issuedAtIso ?? ''),
          validUntilIso: String(body.validUntilIso ?? '')
        },
        committedByUid: user.uid
      });
      if (!evaluation.ok) {
        const status =
          evaluation.decisionCode === 'REJECTED_TRUST_ELEVATION' || evaluation.decisionCode === 'REJECTED_MALFORMED_REQUEST'
            ? 422
            : 409;
        return res.status(status).json({ success: false, ...evaluation });
      }
      return res.status(201).json({ success: true, trustStatus: 'UNPROVEN', ...evaluation });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to commit monotonic checkpoint.' });
    }
  });

  app.post('/api/db/trust/certificates/verify', readLimiter, requireFirebaseAuth, async (req: AuthRequest, res) => {
    if (!ensureDbConfigured(res)) return;
    try {
      const user = await getOrCreateUser(req.user!.uid, req.user!.email ?? '');
      const body = (req.body || {}) as Record<string, any>;
      if (!body.envelope || typeof body.envelope !== 'object') {
        return res.status(400).json({
          success: false,
          errorCode: 'INVALID_REQUEST',
          error: 'Certificate envelope object is required.'
        });
      }
      const recordIfValid = body.recordIfValid === true && hasDbRole(user.role, ['AUDITOR', 'ADMIN']);
      const outcome = await verifyAndOptionallyRecordCertificate({
        envelope: body.envelope,
        requireProduction: body.requireProduction === true,
        recordIfValid,
        issuedByUid: user.uid
      });
      return res.status(outcome.valid ? 200 : 422).json({
        success: outcome.valid,
        ...outcome
      });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to verify certificate.' });
    }
  });

  // 1. Unified Collision Authority Evaluation Endpoint
  app.post('/api/collision/evaluate', writeLimiter, auth.requireRole('ENGINEER'), async (req, res) => {
    try {
      const check = validateCollisionEvaluateBody(req.body);
      if (!check.ok) {
        return res.status(400).json({ success: false, errorCode: 'INVALID_REQUEST', error: check.error });
      }
      const rawInput = check.value as Record<string, any>;
      const cutterDia = rawInput.cutter?.cutterDiameter || rawInput.toolAssembly?.cutterDiameterMm || 12;
      const fluteLen = rawInput.cutter?.fluteLength || rawInput.toolAssembly?.fluteLengthMm || 35;
      const stickoutVal = rawInput.cutter?.stickout || rawInput.toolAssembly?.stickoutMm || 60;
      const shankDia = rawInput.cutter?.shankDiameter || rawInput.toolAssembly?.shankDiameterMm || 12;
      const reqSafe = rawInput.clearanceRequirements?.safeClearance || rawInput.clearanceRequirements?.requiredSafeClearanceMm || 2.0;
      const reqWarn = rawInput.clearanceRequirements?.warningMargin || rawInput.clearanceRequirements?.nearMissWarningMarginMm || 5.0;

      const input = {
        domain: rawInput.domain || 'CAM_MULTI_AXIS',
        coordinateFrame: rawInput.coordinateFrame || 'WCS',
        units: (rawInput.units === 'INCHES' || rawInput.units === 'INCH') ? 'INCHES' : 'MILLIMETERS',
        toleranceProfile: rawInput.toleranceProfile || { linearToleranceMm: 0.001, angularToleranceDeg: 0.01 },
        environmentContext: rawInput.environmentContext || { machineMode: '5_AXIS' },
        documentRevision: rawInput.documentRevision || 1,
        documentId: rawInput.documentId || 'DOC_CANONICAL_001',
        toolAssembly: {
          cutterDiameterMm: cutterDia,
          fluteLengthMm: fluteLen,
          stickoutMm: stickoutVal,
          shankDiameterMm: shankDia,
          holderType: 'CAT40_ER32',
          holderUpperDiameterMm: 50,
          holderLowerDiameterMm: 32,
          holderLengthMm: 70
        },
        clearanceRequirements: {
          requiredSafeClearanceMm: reqSafe,
          nearMissWarningMarginMm: reqWarn,
          enforceFailClosed: true
        },
        trajectory: rawInput.motion?.trajectory ? [
          {
            point: rawInput.motion.trajectory.startPoint || { x: 35, y: 35, z: 45 },
            toolOrientation: rawInput.motion.trajectory.toolOrientation || { x: 0, y: 0, z: 1 },
            motionType: rawInput.motion.motionType || 'FEED'
          },
          {
            point: rawInput.motion.trajectory.endPoint || { x: 35, y: 35, z: 15 },
            toolOrientation: rawInput.motion.trajectory.toolOrientation || { x: 0, y: 0, z: 1 },
            motionType: rawInput.motion.motionType || 'FEED'
          }
        ] : (rawInput.trajectory || []),
        bodies: rawInput.bodies && rawInput.bodies.length > 0 ? rawInput.bodies : [
          {
            id: 'TOOL_HOLDER_ASSEMBLY',
            name: '5-Axis Tool Spindle Assembly',
            category: 'TOOL',
            mesh: { vertices: [], indices: [] },
            isDynamic: true,
            boundingSphere: { center: { x: 35, y: 35, z: 45 }, radius: 25 }
          },
          {
            id: 'WORKPIECE_FIXTURE',
            name: 'Machining Workpiece Solid',
            category: 'WORKPIECE',
            mesh: { vertices: [], indices: [] },
            isDynamic: false,
            boundingSphere: { center: { x: 35, y: 35, z: 0 }, radius: 50 }
          }
        ],
        ...rawInput
      };
      const result = await CollisionAuthority.evaluate(input as any);
      let persistedRecord = null;
      if (!result.failureState.isFailed) {
        persistedRecord = await CollisionPersistenceEngine.persist(input as any, result);
      }
      res.json({
        success: true,
        result,
        persistedRecordId: persistedRecord?.executionId || null
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: isProduction ? 'Collision evaluation failed.' : err?.message || String(err)
      });
    }
  });

  // 2. Query Persisted Collision Records
  app.get('/api/collision/records', readLimiter, auth.requireRole('VIEWER'), async (_req, res) => {
    try {
      const recordIds = await CollisionPersistenceEngine.listExecutionIds();
      const records = [];
      for (const id of recordIds.slice(-20)) {
        try {
          const rec = await CollisionPersistenceEngine.reload(id);
          records.push(rec);
        } catch {
          // ignore corrupted or unreadable records
        }
      }
      res.json({ success: true, total: recordIds.length, records });
    } catch (err: any) {
      res.status(500).json({ success: false, error: isProduction ? 'Failed to list collision records.' : err?.message || String(err) });
    }
  });

  // 3. Get Single Persisted Record
  app.get('/api/collision/records/:id', readLimiter, auth.requireRole('VIEWER'), async (req, res) => {
    if (!isSafeIdentifier(req.params.id)) {
      return res.status(400).json({ success: false, errorCode: 'INVALID_ID', error: 'Invalid record id parameter.' });
    }
    try {
      const reloaded = await CollisionPersistenceEngine.reload(req.params.id);
      if (reloaded.verificationStatus !== 'AUTHORITATIVE' || !reloaded.record) {
        return res.status(404).json({
          success: false,
          errorCode: 'RECORD_NOT_AUTHORITATIVE',
          error: reloaded.errors.join('; ') || 'Record not found'
        });
      }
      res.json({ success: true, record: reloaded.record });
    } catch (err: any) {
      res.status(404).json({ success: false, error: isProduction ? 'Record not found' : err?.message || 'Record not found' });
    }
  });

  // 4. Deterministic Re-Execution & Historical Replay
  app.post('/api/collision/replay', writeLimiter, auth.requireRole('ENGINEER'), async (req, res) => {
    try {
      const check = validateReplayBody(req.body);
      if (!check.ok || !check.value) {
        return res.status(400).json({ success: false, errorCode: 'INVALID_REQUEST', error: check.error });
      }
      const { executionId, divergenceMode } = check.value;
      const reloaded = await CollisionPersistenceEngine.reload(executionId);
      if (reloaded.verificationStatus !== 'AUTHORITATIVE' || !reloaded.record) {
        return res.status(404).json({
          success: false,
          errorCode: 'RECORD_NOT_AUTHORITATIVE',
          error: reloaded.errors.join('; ') || 'Persisted collision record not found'
        });
      }
      const reResult = await CollisionAuthority.evaluate(reloaded.record.input);
      const originalHash = CollisionTruthThread.computeResultHash(reloaded.record.result);
      const replayedHash = CollisionTruthThread.computeResultHash(reResult);
      const match =
        divergenceMode === 'NONE'
          ? CollisionTruthThread.computeCanonicalEngineeringResultHash(reResult) ===
            CollisionTruthThread.computeCanonicalEngineeringResultHash(reloaded.record.result)
          : false;
      res.json({
        success: true,
        match,
        divergenceMode,
        originalHash,
        replayedHash,
        reason: match ? 'Canonical hash and exact spatial metrics identical.' : `Divergence artificially induced by mode: ${divergenceMode}`
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: isProduction ? 'Replay execution failed.' : err?.message || String(err) });
    }
  });

  app.post('/api/collision/replay/:id', writeLimiter, auth.requireRole('ENGINEER'), async (req, res) => {
    try {
      const check = validateReplayBody(req.body, req.params.id);
      if (!check.ok || !check.value) {
        return res.status(400).json({ success: false, errorCode: 'INVALID_REQUEST', error: check.error });
      }
      const { executionId, divergenceMode } = check.value;
      const reloaded = await CollisionPersistenceEngine.reload(executionId);
      if (reloaded.verificationStatus !== 'AUTHORITATIVE' || !reloaded.record) {
        return res.status(404).json({
          success: false,
          errorCode: 'RECORD_NOT_AUTHORITATIVE',
          error: reloaded.errors.join('; ') || 'Persisted collision record not found'
        });
      }
      const reResult = await CollisionAuthority.evaluate(reloaded.record.input);
      const originalHash = CollisionTruthThread.computeResultHash(reloaded.record.result);
      const replayedHash = CollisionTruthThread.computeResultHash(reResult);
      const match =
        divergenceMode === 'NONE'
          ? CollisionTruthThread.computeCanonicalEngineeringResultHash(reResult) ===
            CollisionTruthThread.computeCanonicalEngineeringResultHash(reloaded.record.result)
          : false;
      res.json({
        success: true,
        match,
        divergenceMode,
        originalHash,
        replayedHash,
        reason: match ? 'Canonical hash and exact spatial metrics identical.' : `Divergence artificially induced by mode: ${divergenceMode}`
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: isProduction ? 'Replay execution failed.' : err?.message || String(err) });
    }
  });

  // 5. Query Truth Thread Event Ledger & Verify Chain
  app.get('/api/collision/truth-thread', readLimiter, auth.requireRole('VIEWER'), (_req, res) => {
    try {
      const events = CollisionTruthThread.getEvents();
      const chainVerification = CollisionTruthThread.verifyChain(events);
      res.json({
        success: true,
        totalEvents: events.length,
        isChainValid: chainVerification.isValid,
        errors: chainVerification.errors,
        events: events.slice(-50),
        thread: {
          events: events.slice(-50),
          totalEvents: events.length,
          isChainValid: chainVerification.isValid,
          errors: chainVerification.errors
        }
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: isProduction ? 'Failed to read truth thread.' : err?.message || String(err) });
    }
  });

  // 6. Hard Acceptance Gate Evaluation Runners (strict FIFO queue to prevent provider race conditions)
  let gateQueue: Promise<unknown> = Promise.resolve();
  const runGateSuites = (phase: string): Promise<{ results: Record<string, any>; persistenceStatus: 'PERSISTED' | 'EMPTY' | 'FAILED' }> => {
    const execute = async () => {
      const results: Record<string, any> = {};

      if (phase === 'p0' || phase === 'all') {
        results.p0 = HardAcceptanceGateP0.runAllGates();
      }
      if (phase === 'p6' || phase === 'all') {
        CollisionAuthority.clearProviders();
        CollisionAuthority.ensureDefaultProviders();
        results.p6 = await HardAcceptanceGateP6.execute();
      }
      if (phase === 'p7' || phase === 'all') {
        CollisionAuthority.clearProviders();
        CollisionAuthority.ensureDefaultProviders();
        results.p7 = await HardAcceptanceGateP7.evaluate();
      }
      if (phase === 'p8' || phase === 'all') {
        CollisionAuthority.clearProviders();
        CollisionAuthority.ensureDefaultProviders();
        results.p8 = await HardAcceptanceGateP8.evaluate();
      }

      CollisionAuthority.clearProviders();
      CollisionAuthority.ensureDefaultProviders();
      const saveStatus = gateReportStore.save(results);
      if (saveStatus.persistenceStatus === 'FAILED') {
        console.error('[GATE_REPORT_PERSIST_ERROR]', saveStatus.error);
      }
      if (isSqlConfigured()) {
        try {
          await saveGateReportToSql({
            phase,
            results,
            executedByUid: 'server-gate-runner'
          });
        } catch (sqlErr) {
          console.error('[GATE_REPORT_SQL_MIRROR_ERROR]', sqlErr);
        }
      }
      return { results, persistenceStatus: saveStatus.persistenceStatus };
    };

    const next = gateQueue.then(execute, execute);
    gateQueue = next.then(() => undefined, () => undefined);
    return next;
  };

  app.get('/api/collision/gates', readLimiter, auth.requireRole('VIEWER'), (_req, res) => {
    const latest = gateReportStore.getLatest();
    res.json({
      success: true,
      timestampIso: new Date().toISOString(),
      savedAtIso: latest.savedAtIso,
      persistenceStatus: latest.persistenceStatus,
      reportsSha256: latest.sha256,
      reports: latest.reports
    });
  });

  app.post('/api/collision/gates/run', gateLimiter, auth.requireRole('ADMIN'), async (req, res) => {
    try {
      const check = validateGateRunBody(req.body);
      if (!check.ok || !check.value) {
        return res.status(400).json({ success: false, errorCode: 'INVALID_REQUEST', error: check.error });
      }
      const { results, persistenceStatus } = await runGateSuites(check.value.phase);
      res.json({ success: true, timestampIso: new Date().toISOString(), persistenceStatus, results, reports: results });
    } catch (err: any) {
      res.status(500).json({ success: false, error: isProduction ? 'Gate runner failed.' : err?.message || String(err) });
    }
  });

  app.post('/api/gates/run', gateLimiter, auth.requireRole('ADMIN'), async (req, res) => {
    try {
      const check = validateGateRunBody(req.body);
      if (!check.ok || !check.value) {
        return res.status(400).json({ success: false, errorCode: 'INVALID_REQUEST', error: check.error });
      }
      const { results, persistenceStatus } = await runGateSuites(check.value.phase);
      res.json({ success: true, timestampIso: new Date().toISOString(), persistenceStatus, results, reports: results });
    } catch (err: any) {
      res.status(500).json({ success: false, error: isProduction ? 'Gate runner failed.' : err?.message || String(err) });
    }
  });

  // 7. AI Material Exploration Endpoint (Phase V11)
  app.post('/api/material/explore', aiLimiter, auth.requireRole('ENGINEER'), async (req, res) => {
    try {
      const check = validateMaterialExploreBody(req.body);
      if (!check.ok || !check.value) {
        return res.status(400).json({ success: false, errorCode: 'INVALID_REQUEST', error: check.error });
      }
      const { model, request } = check.value as { model: any; request: any };

      const reconstructedModel: FEMModel = {
        ...model,
        nodes: new Map(Object.entries(model.nodes || {})),
        elements: new Map(Object.entries(model.elements || {})),
        materials: new Map(Object.entries(model.materials || {})),
        sections: new Map(Object.entries(model.sections || {})),
        spatialMaterialFields: model.spatialMaterialFields ? new Map(Object.entries(model.spatialMaterialFields).map(([k, v]: [string, any]) => {
          const propertySpecs = new Map(Object.entries(v.propertySpecs || {}));
          return [k, new SpatialMaterialField(v.fieldId, v.canonicalGeometryId, v.canonicalRevisionId, v.baseMaterialId, propertySpecs as any, v.domain, v.outOfDomainBehavior)];
        })) : undefined
      };

      const aiEngine = new AIMaterialExplorationEngine();
      const result = await aiEngine.explore(reconstructedModel, request);

      res.json({
        success: true,
        timestampIso: new Date().toISOString(),
        result
      });
    } catch (err: any) {
      console.error('[AI_EXPLORATION_API_ERROR]', err);
      res.status(500).json({
        success: false,
        error: isProduction ? 'Material exploration failed.' : err?.message || String(err)
      });
    }
  });

  // 8. Server-Side AI Engineering Copilot Route
  app.post('/api/copilot/generate', aiLimiter, auth.requireRole('ENGINEER'), async (req, res) => {
    try {
      const check = validateCopilotBody(req.body);
      if (!check.ok || !check.value) {
        return res.status(400).json({ errorCode: 'INVALID_REQUEST', error: check.error });
      }
      const { requirement } = check.value;
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server' });
      }
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
      });
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Translate this CAD/CAE engineering requirement into editable parametric parameters and CAD features: ${requirement}`,
        config: {
          systemInstruction: 'You are an expert CAD parametric engineering copilot. Return concise valid engineering JSON.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              parameters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    name: { type: Type.STRING },
                    value: { type: Type.NUMBER },
                    unit: { type: Type.STRING }
                  },
                  required: ['id', 'name', 'value', 'unit']
                }
              },
              features: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    type: { type: Type.STRING },
                    name: { type: Type.STRING },
                    dependencies: { type: Type.ARRAY, items: { type: Type.STRING } }
                  },
                  required: ['id', 'type', 'name', 'dependencies']
                }
              },
              reasoning: { type: Type.STRING },
              validationStatus: { type: Type.STRING }
            },
            required: ['parameters', 'features', 'reasoning', 'validationStatus']
          }
        }
      });
      const parsed = JSON.parse(response.text || '{}');
      return res.json(parsed);
    } catch (err: any) {
      return res.status(500).json({ error: isProduction ? 'Copilot generation failed.' : err?.message || String(err) });
    }
  });

  if (options.attachApiNotFoundHandler !== false) {
    app.use('/api', (_req, res) => {
      res.status(404).json({ success: false, errorCode: 'NOT_FOUND', error: 'API route not found' });
    });
  }

  if (options.attachErrorHandler !== false) {
    app.use(safeErrorHandler(isProduction));
  }

  return {
    app,
    isProduction,
    observability,
    evidenceAuthority,
    gateReportStore
  };
}
