import crypto from 'crypto';
import type { Request, Response, NextFunction, RequestHandler } from 'express';

export type SecpApiRole = 'VIEWER' | 'ENGINEER' | 'AUDITOR' | 'ADMIN';

const ROLE_RANK: Record<SecpApiRole, number> = {
  VIEWER: 1,
  ENGINEER: 2,
  AUDITOR: 3,
  ADMIN: 4
};

const VALID_ROLES = new Set<SecpApiRole>(['VIEWER', 'ENGINEER', 'AUDITOR', 'ADMIN']);

export interface AuthenticatedPrincipal {
  readonly subject: string;
  readonly role: SecpApiRole;
  readonly authMode: 'bearer-token' | 'dev-preview-unconfigured';
}

export interface ConfiguredTokenRecord {
  readonly digest: Buffer;
  readonly role: SecpApiRole;
  readonly subject: string;
}

export interface SecpSecurityOptions {
  readonly nodeEnv?: string;
  readonly authMode?: string;
  readonly rawApiTokens?: string;
  readonly allowedOrigins?: string;
}

declare global {
  namespace Express {
    interface Request {
      secpPrincipal?: AuthenticatedPrincipal;
    }
  }
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function normalizeRole(raw: unknown): SecpApiRole | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase() as SecpApiRole;
  return VALID_ROLES.has(upper) ? upper : null;
}

/**
 * Parses server-side `SECP_API_TOKENS` into SHA-256-hashed token records.
 * Supports either:
 *   - JSON object: `{ "<token>": { "role": "ADMIN", "subject": "ops" } }` or `{ "<token>": "ADMIN" }`
 *   - Comma-separated entries: `<token>:<ROLE>:<subject>,<token2>:<ROLE2>:<subject2>`
 * Zero hardcoded secrets. Raw tokens are never stored in memory after hashing.
 */
export function parseApiTokens(raw: string | undefined): ConfiguredTokenRecord[] {
  if (!raw || raw.trim() === '') return [];
  const trimmed = raw.trim();
  const records: ConfiguredTokenRecord[] = [];

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (!item || typeof item !== 'object') continue;
          const token = typeof item.token === 'string' ? item.token.trim() : '';
          const role = normalizeRole(item.role);
          const subject = typeof item.subject === 'string' && item.subject.trim() ? item.subject.trim() : 'api-client';
          if (token.length >= 16 && role) {
            records.push({ digest: sha256Buffer(token), role, subject });
          }
        }
      } else if (parsed && typeof parsed === 'object') {
        for (const [tokenRaw, meta] of Object.entries(parsed)) {
          const token = tokenRaw.trim();
          if (token.length < 16) continue;
          if (typeof meta === 'string') {
            const role = normalizeRole(meta);
            if (role) records.push({ digest: sha256Buffer(token), role, subject: 'api-client' });
          } else if (meta && typeof meta === 'object') {
            const m = meta as Record<string, unknown>;
            const role = normalizeRole(m.role);
            const subject = typeof m.subject === 'string' && m.subject.trim() ? m.subject.trim() : 'api-client';
            if (role) records.push({ digest: sha256Buffer(token), role, subject });
          }
        }
      }
      return records;
    } catch {
      return [];
    }
  }

  for (const entry of trimmed.split(',')) {
    const parts = entry.trim().split(':');
    if (parts.length < 2) continue;
    const token = parts[0].trim();
    const role = normalizeRole(parts[1]);
    const subject = parts.slice(2).join(':').trim() || 'api-client';
    if (token.length >= 16 && role) {
      records.push({ digest: sha256Buffer(token), role, subject });
    }
  }
  return records;
}

export function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const set = new Set<string>();
  if (!raw || raw.trim() === '') return set;
  for (const item of raw.split(',')) {
    const cleaned = item.trim().replace(/\/+$/, '');
    if (!cleaned || cleaned === '*') continue; // Never allow wildcard origins on authenticated APIs
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        set.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  }
  return set;
}

function getRequestHost(req: Request): string {
  const fwd = req.headers['x-forwarded-host'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().toLowerCase();
  }
  return typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
}

function isSameOrigin(originHeader: string, req: Request): boolean {
  try {
    const originUrl = new URL(originHeader);
    const reqHost = getRequestHost(req);
    return Boolean(reqHost && originUrl.host.toLowerCase() === reqHost);
  } catch {
    return false;
  }
}

export function securityHeadersMiddleware(): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    next();
  };
}

export function createCorsMiddleware(rawAllowedOrigins?: string): RequestHandler {
  const allowedOrigins = parseAllowedOrigins(rawAllowedOrigins);
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (typeof origin !== 'string' || origin.trim() === '') {
      return next();
    }
    const cleanOrigin = origin.trim();
    const permitted = isSameOrigin(cleanOrigin, req) || allowedOrigins.has(cleanOrigin);
    if (!permitted) {
      return res.status(403).json({
        success: false,
        errorCode: 'ORIGIN_NOT_ALLOWED',
        error: 'Cross-origin request denied by CORS policy.'
      });
    }
    res.setHeader('Access-Control-Allow-Origin', cleanOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Requested-With');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    return next();
  };
}

export interface RateLimiterOptions {
  readonly windowMs: number;
  readonly maxRequests: number;
  readonly scope: string;
  readonly maxBuckets?: number;
}

export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  const maxBuckets = options.maxBuckets ?? 10_000;

  const prune = (now: number) => {
    if (buckets.size < maxBuckets) return;
    for (const [key, entry] of buckets) {
      if (now >= entry.resetAt) buckets.delete(key);
    }
    // If still saturated under flood, drop oldest entries deterministically
    while (buckets.size >= maxBuckets) {
      const firstKey = buckets.keys().next().value;
      if (firstKey === undefined) break;
      buckets.delete(firstKey);
    }
  };

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const ip =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0].trim()
        : '') ||
      req.socket.remoteAddress ||
      'unknown';
    const key = `${options.scope}:${ip}`;
    const existing = buckets.get(key);

    if (!existing || now >= existing.resetAt) {
      prune(now);
      const resetAt = now + options.windowMs;
      buckets.set(key, { count: 1, resetAt });
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - 1)));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(resetAt / 1000)));
      return next();
    }

    existing.count += 1;
    const remaining = Math.max(0, options.maxRequests - existing.count);
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(existing.resetAt / 1000)));

    if (existing.count > options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        errorCode: 'RATE_LIMIT_EXCEEDED',
        error: `Too many requests on '${options.scope}' endpoint. Retry after ${retryAfterSec}s.`
      });
    }
    return next();
  };
}

export function createAuthGuard(options: SecpSecurityOptions = {}) {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const authMode = (options.authMode ?? process.env.SECP_AUTH_MODE ?? '').trim().toLowerCase();
  const tokens = parseApiTokens(options.rawApiTokens ?? process.env.SECP_API_TOKENS);

  const enforceAuth =
    nodeEnv === 'production' ||
    authMode === 'enforce' ||
    tokens.length > 0;

  const isAuthConfigured = tokens.length > 0;

  const verifyBearerToken = (authHeader: string | undefined): ConfiguredTokenRecord | null => {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const presented = authHeader.slice(7).trim();
    if (!presented) return null;
    const presentedDigest = sha256Buffer(presented);
    let matched: ConfiguredTokenRecord | null = null;
    // Constant-time comparison against all configured token hashes
    for (const rec of tokens) {
      if (rec.digest.length === presentedDigest.length && crypto.timingSafeEqual(rec.digest, presentedDigest)) {
        matched = rec;
      }
    }
    return matched;
  };

  const requireRole = (minimumRole: SecpApiRole): RequestHandler => {
    return (req: Request, res: Response, next: NextFunction) => {
      if (!enforceAuth) {
        // Explicit dev/preview-only mode when SECP_API_TOKENS is unconfigured outside production.
        res.setHeader('X-SECP-Auth-Mode', 'dev-preview-unconfigured');
        req.secpPrincipal = {
          subject: 'dev-preview-local',
          role: minimumRole,
          authMode: 'dev-preview-unconfigured'
        };
        return next();
      }

      if (!isAuthConfigured) {
        return res.status(503).json({
          success: false,
          errorCode: 'AUTH_NOT_CONFIGURED',
          error: 'Server authentication is enforced but SECP_API_TOKENS is not configured.'
        });
      }

      const record = verifyBearerToken(req.headers.authorization);
      if (!record) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="SECP-API"');
        return res.status(401).json({
          success: false,
          errorCode: 'UNAUTHORIZED',
          error: 'Valid Bearer authentication token is required.'
        });
      }

      if (ROLE_RANK[record.role] < ROLE_RANK[minimumRole]) {
        return res.status(403).json({
          success: false,
          errorCode: 'FORBIDDEN',
          error: `Role '${record.role}' lacks required permission '${minimumRole}'.`
        });
      }

      req.secpPrincipal = {
        subject: record.subject,
        role: record.role,
        authMode: 'bearer-token'
      };
      return next();
    };
  };

  return {
    enforceAuth,
    isAuthConfigured,
    configuredTokenCount: tokens.length,
    requireRole
  };
}

export function safeErrorHandler(isProduction: boolean) {
  return (err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({
        success: false,
        errorCode: 'INVALID_JSON',
        error: 'Malformed JSON request body.'
      });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({
        success: false,
        errorCode: 'PAYLOAD_TOO_LARGE',
        error: 'Request payload exceeds server limit.'
      });
    }
    console.error('[SERVER_UNHANDLED_ERROR]', isProduction ? err?.message || 'Internal error' : err);
    return res.status(500).json({
      success: false,
      errorCode: 'INTERNAL_SERVER_ERROR',
      error: isProduction ? 'Internal server error.' : err?.message || 'Internal server error.'
    });
  };
}
