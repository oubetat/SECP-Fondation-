import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import {
  parseApiTokens,
  parseAllowedOrigins,
  createAuthGuard,
  createCorsMiddleware,
  createRateLimiter,
  securityHeadersMiddleware,
  safeErrorHandler
} from '../securityMiddleware';
import {
  isSafeIdentifier,
  validateCollisionEvaluateBody,
  validateReplayBody,
  validateGateRunBody,
  validateCopilotBody,
  validateMaterialExploreBody,
  validateEvidencePostBody
} from '../validation';
import { GateReportStore } from '../gateReportStore';

async function withServer(
  app: express.Express,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral server port');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Phase 1 — Server Security Hardening', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secp-phase1-sec-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('parseApiTokens & RBAC auth guard', () => {
    it('parses JSON array, JSON map, and colon-delimited tokens while rejecting short tokens', () => {
      const tokA = crypto.randomBytes(16).toString('hex');
      const tokB = crypto.randomBytes(16).toString('hex');
      const tokC = crypto.randomBytes(16).toString('hex');

      expect(parseApiTokens(`${tokA}:ADMIN:ops-lead,short:ADMIN:bad`).length).toBe(1);
      expect(
        parseApiTokens(JSON.stringify([{ token: tokB, role: 'AUDITOR', subject: 'qa' }, { token: 'too-short', role: 'ADMIN' }])).length
      ).toBe(1);
      expect(
        parseApiTokens(JSON.stringify({ [tokC]: { role: 'VIEWER', subject: 'ro' } })).length
      ).toBe(1);
    });

    it('fails closed with 503 when auth is enforced without configured tokens', async () => {
      const app = express();
      const auth = createAuthGuard({ nodeEnv: 'production', rawApiTokens: '' });
      expect(auth.enforceAuth).toBe(true);
      expect(auth.isAuthConfigured).toBe(false);
      app.get('/secret', auth.requireRole('VIEWER'), (_req, res) => res.json({ ok: true }));

      await withServer(app, async (url) => {
        const res = await fetch(`${url}/secret`);
        expect(res.status).toBe(503);
        const body = await res.json();
        expect(body.errorCode).toBe('AUTH_NOT_CONFIGURED');
      });
    });

    it('enforces Bearer authentication (401) and hierarchical RBAC (403 / 200)', async () => {
      const viewerTok = crypto.randomBytes(16).toString('hex');
      const adminTok = crypto.randomBytes(16).toString('hex');
      const app = express();
      const auth = createAuthGuard({
        nodeEnv: 'development',
        authMode: 'enforce',
        rawApiTokens: `${viewerTok}:VIEWER:ro-user,${adminTok}:ADMIN:ops-user`
      });

      app.get('/read', auth.requireRole('VIEWER'), (req, res) => res.json({ subject: req.secpPrincipal?.subject }));
      app.post('/gates', auth.requireRole('ADMIN'), (_req, res) => res.json({ ran: true }));

      await withServer(app, async (url) => {
        const missing = await fetch(`${url}/read`);
        expect(missing.status).toBe(401);
        expect(missing.headers.get('www-authenticate')).toContain('Bearer');

        const bad = await fetch(`${url}/read`, { headers: { Authorization: 'Bearer wrong-token' } });
        expect(bad.status).toBe(401);

        const okRead = await fetch(`${url}/read`, { headers: { Authorization: `Bearer ${viewerTok}` } });
        expect(okRead.status).toBe(200);
        expect((await okRead.json()).subject).toBe('ro-user');

        const forbidden = await fetch(`${url}/gates`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${viewerTok}` }
        });
        expect(forbidden.status).toBe(403);

        const okAdmin = await fetch(`${url}/gates`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminTok}` }
        });
        expect(okAdmin.status).toBe(200);
      });
    });

    it('marks unconfigured local dev preview explicitly with X-SECP-Auth-Mode header', async () => {
      const app = express();
      const auth = createAuthGuard({ nodeEnv: 'development', authMode: '', rawApiTokens: '' });
      app.get('/dev', auth.requireRole('ENGINEER'), (_req, res) => res.json({ ok: true }));

      await withServer(app, async (url) => {
        const res = await fetch(`${url}/dev`);
        expect(res.status).toBe(200);
        expect(res.headers.get('x-secp-auth-mode')).toBe('dev-preview-unconfigured');
      });
    });
  });

  describe('Security headers, CORS, and rate limiting', () => {
    it('sets iframe-safe security headers without X-Frame-Options', async () => {
      const app = express();
      app.use(securityHeadersMiddleware());
      app.get('/ping', (_req, res) => res.json({ ok: true }));

      await withServer(app, async (url) => {
        const res = await fetch(`${url}/ping`);
        expect(res.status).toBe(200);
        expect(res.headers.get('x-content-type-options')).toBe('nosniff');
        expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
        expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin');
        expect(res.headers.get('x-frame-options')).toBeNull();
      });
    });

    it('ignores wildcard CORS entries, allows configured origins, and rejects unknown origins with 403', async () => {
      const allowed = parseAllowedOrigins('*, https://trusted.example.com/, not-a-url');
      expect(allowed.has('*')).toBe(false);
      expect(allowed.has('https://trusted.example.com')).toBe(true);
      expect(allowed.size).toBe(1);

      const app = express();
      app.use(createCorsMiddleware('*, https://trusted.example.com'));
      app.get('/data', (_req, res) => res.json({ ok: true }));

      await withServer(app, async (url) => {
        const same = await fetch(`${url}/data`, { headers: { Origin: url } });
        expect(same.status).toBe(200);
        expect(same.headers.get('access-control-allow-origin')).toBe(url);

        const extOk = await fetch(`${url}/data`, { headers: { Origin: 'https://trusted.example.com' } });
        expect(extOk.status).toBe(200);
        expect(extOk.headers.get('access-control-allow-origin')).toBe('https://trusted.example.com');

        const preflight = await fetch(`${url}/data`, {
          method: 'OPTIONS',
          headers: { Origin: 'https://trusted.example.com' }
        });
        expect(preflight.status).toBe(204);

        const blocked = await fetch(`${url}/data`, { headers: { Origin: 'https://evil.example.net' } });
        expect(blocked.status).toBe(403);
        expect((await blocked.json()).errorCode).toBe('ORIGIN_NOT_ALLOWED');
      });
    });

    it('enforces bounded rate limits with 429, Retry-After, and X-RateLimit headers', async () => {
      const app = express();
      app.use(createRateLimiter({ windowMs: 60_000, maxRequests: 2, scope: 'test-scope', maxBuckets: 5 }));
      app.get('/limited', (_req, res) => res.json({ ok: true }));

      await withServer(app, async (url) => {
        const r1 = await fetch(`${url}/limited`);
        const r2 = await fetch(`${url}/limited`);
        const r3 = await fetch(`${url}/limited`);

        expect(r1.status).toBe(200);
        expect(r1.headers.get('x-ratelimit-remaining')).toBe('1');
        expect(r2.status).toBe(200);
        expect(r2.headers.get('x-ratelimit-remaining')).toBe('0');
        expect(r3.status).toBe(429);
        expect(Number(r3.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
        expect((await r3.json()).errorCode).toBe('RATE_LIMIT_EXCEEDED');
      });
    });

    it('returns sanitized 400 on malformed JSON and hides stack traces in production', async () => {
      const app = express();
      app.use(express.json({ limit: '1kb' }));
      app.post('/echo', (req, res) => res.json(req.body));
      app.get('/boom', () => {
        throw new Error('SECRET_DB_PASSWORD_LEAK');
      });
      app.use(safeErrorHandler(true));

      await withServer(app, async (url) => {
        const badJson = await fetch(`${url}/echo`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{broken'
        });
        expect(badJson.status).toBe(400);
        expect((await badJson.json()).errorCode).toBe('INVALID_JSON');

        const boom = await fetch(`${url}/boom`);
        expect(boom.status).toBe(500);
        const txt = await boom.text();
        expect(txt).not.toContain('SECRET_DB_PASSWORD_LEAK');
      });
    });
  });

  describe('Input validation guards', () => {
    it('rejects path traversal and unsafe identifiers', () => {
      expect(isSafeIdentifier('EVID-2026_01.ok:1')).toBe(true);
      expect(isSafeIdentifier('../secret')).toBe(false);
      expect(isSafeIdentifier('a/b')).toBe(false);
      expect(isSafeIdentifier('a\\b')).toBe(false);
      expect(isSafeIdentifier('a\0b')).toBe(false);
      expect(isSafeIdentifier('')).toBe(false);
    });

    it('validates evaluate, replay, gates, copilot, material, and evidence payloads', () => {
      expect(validateCollisionEvaluateBody({ domain: 'CAM_MULTI_AXIS', cutter: { cutterDiameter: 12 } }).ok).toBe(true);
      expect(validateCollisionEvaluateBody({ domain: 'INVALID_DOMAIN' }).ok).toBe(false);
      expect(validateCollisionEvaluateBody({ cutter: { cutterDiameter: -5 } }).ok).toBe(false);
      expect(validateCollisionEvaluateBody({ cutter: { cutterDiameter: Number.NaN } }).ok).toBe(false);

      expect(validateReplayBody({ executionId: 'EXEC-1', divergenceMode: 'GEOM_MUTATION' }).ok).toBe(true);
      expect(validateReplayBody({ executionId: 'EXEC-1', divergenceMode: 'FAKE_MODE' }).ok).toBe(false);
      expect(validateReplayBody({ executionId: '../etc/passwd' }).ok).toBe(false);

      expect(validateGateRunBody(undefined).value?.phase).toBe('all');
      expect(validateGateRunBody({ phase: 'p7' }).ok).toBe(true);
      expect(validateGateRunBody({ phase: 'p999' }).ok).toBe(false);

      expect(validateCopilotBody({ requirement: 'Design bracket' }).ok).toBe(true);
      expect(validateCopilotBody({ requirement: '   ' }).ok).toBe(false);
      expect(validateCopilotBody({ requirement: 'x'.repeat(4001) }).ok).toBe(false);

      const bigNodes: Record<string, unknown> = {};
      for (let i = 0; i <= 20_000; i++) bigNodes[`n${i}`] = {};
      expect(validateMaterialExploreBody({ model: { nodes: bigNodes }, request: {} }).ok).toBe(false);
      expect(validateMaterialExploreBody({ model: { nodes: {} }, request: {} }).ok).toBe(true);

      expect(validateEvidencePostBody({ envelope: {}, binding: {} }).ok).toBe(true);
      expect(validateEvidencePostBody({ envelope: {} }).ok).toBe(false);
    });
  });

  describe('GateReportStore atomic persistence & tamper rejection', () => {
    it('persists reports atomically across restarts and rejects tampered files', () => {
      const store1 = new GateReportStore(tmpDir);
      expect(store1.getLatest().persistenceStatus).toBe('EMPTY');

      const saved = store1.save({ p0: { status: 'FAIL', score: '11/12' } });
      expect(saved.persistenceStatus).toBe('PERSISTED');

      const store2 = new GateReportStore(tmpDir);
      const reloaded = store2.getLatest();
      expect(reloaded.persistenceStatus).toBe('PERSISTED');
      expect((reloaded.reports.p0 as Record<string, unknown>).score).toBe('11/12');
      expect(reloaded.sha256).toMatch(/^[a-f0-9]{64}$/);

      // Tamper with stored file contents without updating sha256
      const filePath = path.join(tmpDir, 'latest-gate-reports.json');
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      parsed.reports.p0.status = 'PASS';
      fs.writeFileSync(filePath, JSON.stringify(parsed, null, 2));

      const store3 = new GateReportStore(tmpDir);
      expect(store3.getLatest().persistenceStatus).toBe('EMPTY');
    });
  });
});
