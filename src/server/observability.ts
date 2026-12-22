import crypto from 'crypto';
import dns from 'dns';
import https from 'https';
import net from 'net';
import type { Request, Response, NextFunction, RequestHandler } from 'express';

export type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'silent';

export type SecurityAlertType =
  | 'AUTH_BRUTE_FORCE'
  | 'RATE_LIMIT_BURST'
  | 'SERVER_5XX_SPIKE'
  | 'TRUST_OVERRIDE_ATTEMPT';

export interface SecpTraceContext {
  readonly traceId: string;
  readonly spanId: string;
  readonly requestId: string;
  readonly parentSpanId?: string;
}

export interface ObservabilityAlert {
  readonly alertId: string;
  readonly type: SecurityAlertType;
  readonly severity: 'HIGH' | 'CRITICAL';
  readonly message: string;
  readonly route: string;
  readonly countInWindow: number;
  readonly timestampIso: string;
  readonly webhookDispatched: boolean;
}

export interface WebhookValidationResult {
  readonly ok: boolean;
  readonly url?: URL;
  readonly reason?: string;
}

export type AlertWebhookSender = (url: URL, payload: Record<string, unknown>) => Promise<void>;

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

export interface ObservabilityOptions {
  readonly logLevel?: LogLevel;
  readonly logSink?: (line: string) => void;
  readonly webhookUrl?: string;
  readonly webhookSender?: AlertWebhookSender;
  readonly dnsLookup?: DnsLookupFn;
  readonly authFailureThreshold?: number;
  readonly rateLimitThreshold?: number;
  readonly serverErrorThreshold?: number;
  readonly windowMs?: number;
  readonly alertCooldownMs?: number;
}

declare global {
  namespace Express {
    interface Request {
      secpTrace?: SecpTraceContext;
    }
  }
}

const LOG_PRIORITY: Record<LogLevel, number> = {
  silent: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4
};

const SENSITIVE_KEY_PATTERN =
  /^(?:authorization|auth|cookie|set-cookie|setcookie|session|jwt|token|access_token|refresh_token|password|passwd|secret|apikey|api_key|x-api-key|xapikey|credential|privatekey|private_key)$/i;

const EMBEDDED_BEARER_REGEX = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const EMBEDDED_JWT_REGEX = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g;
const EMBEDDED_KV_SECRET_REGEX = /\b(token|access_token|refresh_token|api_?key|password|secret|session)=([^\s&;,"']+)/gi;

const TRACEPARENT_REGEX = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i;
const SAFE_REQ_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;

const MAX_LATENCY_SAMPLES = 2048;
const MAX_TRACKED_ROUTES = 128;
const MAX_ALERTS = 200;

function expandIpv6ToGroups(ip: string): number[] | null {
  const cleaned = ip.toLowerCase().split('%')[0];
  let work = cleaned;
  // Normalize embedded dotted IPv4 tail if present
  const lastColon = work.lastIndexOf(':');
  const tail = lastColon >= 0 ? work.slice(lastColon + 1) : '';
  if (tail.includes('.')) {
    const octets = tail.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const parts = work.split('::');
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(':') : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (parts.length === 1 && missing !== 0) return null;
  if (parts.length === 2 && missing < 0) return null;
  const full = parts.length === 2 ? [...left, ...new Array(missing).fill('0'), ...right] : left;
  if (full.length !== 8) return null;
  const groups = full.map((g) => parseInt(g, 16));
  if (groups.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return groups;
}

export function isPrivateOrBlockedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some(Number.isNaN)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true; // unspecified, RFC1918, loopback
    if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true; // multicast/reserved
    return false;
  }
  if (version === 6) {
    const groups = expandIpv6ToGroups(ip);
    if (!groups) return true;
    const allZeroPrefix6 = groups.slice(0, 6).every((g) => g === 0);
    // Unspecified (::) and loopback (::1)
    if (allZeroPrefix6 && (groups[6] === 0 && (groups[7] === 0 || groups[7] === 1))) return true;
    // IPv4-mapped (::ffff:a.b.c.d or ::ffff:7f00:1) & IPv4-compatible (::a.b.c.d)
    const isIpv4Mapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
    const isIpv4Compat = allZeroPrefix6;
    if (isIpv4Mapped || isIpv4Compat) {
      const a = (groups[6] >> 8) & 0xff;
      const b = groups[6] & 0xff;
      const c = (groups[7] >> 8) & 0xff;
      const d = groups[7] & 0xff;
      return isPrivateOrBlockedIp(`${a}.${b}.${c}.${d}`);
    }
    // Unique local fc00::/7, link-local fe80::/10, multicast ff00::/8
    if ((groups[0] & 0xfe00) === 0xfc00) return true;
    if ((groups[0] & 0xffc0) === 0xfe80) return true;
    if ((groups[0] & 0xff00) === 0xff00) return true;
    // Documentation 2001:db8::/32
    if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;
    return false;
  }
  return false;
}

/**
 * Validates external alerting webhook URLs strictly:
 * HTTPS-only, no embedded credentials, and blocks loopback / link-local / private network targets
 * including hex-form IPv4-mapped IPv6 addresses.
 */
export function validateAlertWebhookUrl(rawUrl: string | undefined): WebhookValidationResult {
  if (!rawUrl || rawUrl.trim() === '') {
    return { ok: false, reason: 'Webhook URL is empty.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'Webhook URL is malformed.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Webhook URL must use HTTPS protocol.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Webhook URL must not include embedded credentials.' };
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return { ok: false, reason: 'Webhook URL host cannot target local or internal addresses.' };
  }
  if (net.isIP(hostname) !== 0 && isPrivateOrBlockedIp(hostname)) {
    return { ok: false, reason: 'Webhook URL IP address falls inside a blocked loopback or private range.' };
  }
  return { ok: true, url: parsed };
}

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  const results = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

/**
 * Resolves all A/AAAA addresses for a webhook URL and verifies every resolved address is public.
 * Returns the validated pinned address so outbound connections cannot be rebound to internal IPs.
 */
export async function resolveAndValidateWebhookHost(
  url: URL,
  dnsLookup: DnsLookupFn = defaultDnsLookup
): Promise<{ ok: true; pinnedAddress: string; family: number } | { ok: false; reason: string }> {
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const literalFamily = net.isIP(hostname);
  if (literalFamily !== 0) {
    if (isPrivateOrBlockedIp(hostname)) {
      return { ok: false, reason: 'Webhook literal IP falls inside a blocked range.' };
    }
    return { ok: true, pinnedAddress: hostname, family: literalFamily };
  }
  let records: Array<{ address: string; family: number }>;
  try {
    records = await dnsLookup(hostname);
  } catch (err) {
    return { ok: false, reason: `DNS resolution failed: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!records || records.length === 0) {
    return { ok: false, reason: 'DNS resolution returned no addresses.' };
  }
  for (const rec of records) {
    if (!rec.address || isPrivateOrBlockedIp(rec.address)) {
      return { ok: false, reason: 'Webhook hostname resolved to a blocked loopback, link-local, or private IP address.' };
    }
  }
  return { ok: true, pinnedAddress: records[0].address, family: records[0].family || net.isIP(records[0].address) || 4 };
}

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value
      .replace(EMBEDDED_BEARER_REGEX, 'Bearer [REDACTED]')
      .replace(EMBEDDED_JWT_REGEX, '[REDACTED_JWT]')
      .replace(EMBEDDED_KV_SECRET_REGEX, '$1=[REDACTED]');
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveData(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function normalizeRouteLabel(req: Request): string {
  const pathStr = req.route?.path ? `${req.baseUrl || ''}${String(req.route.path)}` : req.path || '/';
  // Collapse identifier/UUID/hex segments so fuzzed URLs never explode cardinality
  return pathStr
    .split('/')
    .slice(0, 8)
    .map((seg) => {
      if (!seg) return '';
      if (/^[0-9a-f]{16,}$/i.test(seg) || /^\d+$/.test(seg)) return ':id';
      if (seg.length > 48) return ':param';
      return seg;
    })
    .join('/') || '/';
}

function computePercentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

async function defaultWebhookSender(
  url: URL,
  payload: Record<string, unknown>,
  dnsLookup: DnsLookupFn = defaultDnsLookup
): Promise<void> {
  const resolved = await resolveAndValidateWebhookHost(url, dnsLookup);
  if (!resolved.ok) {
    throw new Error(`Webhook target rejected: ${resolved.reason}`);
  }
  const body = JSON.stringify(payload);
  const hostname = url.hostname.replace(/^\[|\]$/g, '');

  await new Promise<void>((resolve, reject) => {
    const req = https.request(
      {
        protocol: 'https:',
        hostname,
        port: url.port ? Number(url.port) : 443,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        servername: net.isIP(hostname) === 0 ? hostname : undefined,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body, 'utf8'),
          'User-Agent': 'SECP-Observability/1.0'
        },
        timeout: 3000,
        // Pin DNS resolution to the pre-validated IP address to eliminate DNS rebinding window
        lookup: (_host, opts, cb) => {
          const all = typeof opts === 'object' && opts !== null && opts.all === true;
          if (all) {
            cb(null, [{ address: resolved.pinnedAddress, family: resolved.family }] as any);
          } else {
            cb(null, resolved.pinnedAddress, resolved.family);
          }
        }
      },
      (res) => {
        const status = res.statusCode ?? 0;
        res.resume();
        if (status >= 300 && status < 400) {
          reject(new Error(`Webhook redirect blocked (HTTP ${status}).`));
          return;
        }
        if (status < 200 || status >= 300) {
          reject(new Error(`Webhook delivery rejected with HTTP ${status}.`));
          return;
        }
        resolve();
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Webhook delivery timed out.'));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

export function createObservabilityHub(options: ObservabilityOptions = {}) {
  const configuredLevel = (options.logLevel ??
    (process.env.SECP_LOG_LEVEL as LogLevel | undefined) ??
    (process.env.VITEST ? 'silent' : 'info')) as LogLevel;
  const effectiveLevel: LogLevel = LOG_PRIORITY[configuredLevel] !== undefined ? configuredLevel : 'info';
  const logSink = options.logSink ?? ((line: string) => console.log(line));

  const rawWebhook = options.webhookUrl ?? process.env.SECP_ALERT_WEBHOOK_URL;
  const webhookValidation = validateAlertWebhookUrl(rawWebhook);
  const dnsLookup = options.dnsLookup ?? defaultDnsLookup;
  const webhookSender: AlertWebhookSender =
    options.webhookSender ?? ((url, payload) => defaultWebhookSender(url, payload, dnsLookup));

  const windowMs = options.windowMs ?? 60_000;
  const alertCooldownMs = options.alertCooldownMs ?? 30_000;
  const authFailureThreshold = options.authFailureThreshold ?? 5;
  const rateLimitThreshold = options.rateLimitThreshold ?? 5;
  const serverErrorThreshold = options.serverErrorThreshold ?? 3;

  const startedAtMs = Date.now();
  const latencyRing = new Float64Array(MAX_LATENCY_SAMPLES);
  let latencyWriteIdx = 0;
  let latencySampleCount = 0;
  let latencySumMs = 0;
  let latencyMaxMs = 0;

  const routeMetrics = new Map<
    string,
    { requests: number; errors4xx: number; errors5xx: number; lastDurationMs: number }
  >();

  let totalRequests = 0;
  let status2xx = 0;
  let status3xx = 0;
  let status4xx = 0;
  let status5xx = 0;
  let authFailures401 = 0;
  let forbidden403 = 0;
  let rateLimited429 = 0;
  let trustOverrideAttempts = 0;

  const windowEvents: Record<SecurityAlertType, number[]> = {
    AUTH_BRUTE_FORCE: [],
    RATE_LIMIT_BURST: [],
    SERVER_5XX_SPIKE: [],
    TRUST_OVERRIDE_ATTEMPT: []
  };
  const lastAlertAt: Partial<Record<SecurityAlertType, number>> = {};
  const alerts: ObservabilityAlert[] = [];

  const emitLog = (level: Exclude<LogLevel, 'silent'>, event: string, data: Record<string, unknown>) => {
    if (LOG_PRIORITY[effectiveLevel] < LOG_PRIORITY[level]) return;
    const sanitized = redactSensitiveData(data) as Record<string, unknown>;
    logSink(
      JSON.stringify({
        ts: new Date().toISOString(),
        level,
        event,
        ...sanitized
      })
    );
  };

  const pruneWindow = (arr: number[], now: number) => {
    const cutoff = now - windowMs;
    while (arr.length > 0 && arr[0] < cutoff) {
      arr.shift();
    }
    if (arr.length > 500) {
      arr.splice(0, arr.length - 500);
    }
  };

  const triggerAlert = (
    type: SecurityAlertType,
    severity: 'HIGH' | 'CRITICAL',
    message: string,
    route: string,
    countInWindow: number,
    now: number
  ) => {
    const prevAt = lastAlertAt[type] ?? 0;
    if (now - prevAt < alertCooldownMs) return;
    lastAlertAt[type] = now;

    const webhookDispatched = webhookValidation.ok && Boolean(webhookValidation.url);
    const alert: ObservabilityAlert = {
      alertId: `ALT-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
      type,
      severity,
      message,
      route,
      countInWindow,
      timestampIso: new Date(now).toISOString(),
      webhookDispatched
    };

    alerts.push(alert);
    if (alerts.length > MAX_ALERTS) {
      alerts.shift();
    }

    emitLog('error', 'SECURITY_ALERT_TRIGGERED', {
      alertId: alert.alertId,
      type: alert.type,
      severity: alert.severity,
      route: alert.route,
      countInWindow: alert.countInWindow
    });

    if (webhookValidation.ok && webhookValidation.url) {
      void webhookSender(webhookValidation.url, { ...alert }).catch((err) => {
        emitLog('warn', 'ALERT_WEBHOOK_DELIVERY_FAILED', {
          alertId: alert.alertId,
          error: err instanceof Error ? err.message : String(err)
        });
      });
    }
  };

  const recordSecurityEvent = (type: SecurityAlertType, route: string, detail?: string) => {
    const now = Date.now();
    const bucket = windowEvents[type];
    bucket.push(now);
    pruneWindow(bucket, now);

    if (type === 'TRUST_OVERRIDE_ATTEMPT') {
      trustOverrideAttempts += 1;
      triggerAlert(
        'TRUST_OVERRIDE_ATTEMPT',
        'CRITICAL',
        detail ?? 'Caller attempted to override authoritative trust metadata.',
        route,
        bucket.length,
        now
      );
    } else if (type === 'AUTH_BRUTE_FORCE' && bucket.length >= authFailureThreshold) {
      triggerAlert(
        'AUTH_BRUTE_FORCE',
        'HIGH',
        `Detected ${bucket.length} authentication failures within ${Math.round(windowMs / 1000)}s window.`,
        route,
        bucket.length,
        now
      );
    } else if (type === 'RATE_LIMIT_BURST' && bucket.length >= rateLimitThreshold) {
      triggerAlert(
        'RATE_LIMIT_BURST',
        'HIGH',
        `Detected ${bucket.length} rate-limit rejections within ${Math.round(windowMs / 1000)}s window.`,
        route,
        bucket.length,
        now
      );
    } else if (type === 'SERVER_5XX_SPIKE' && bucket.length >= serverErrorThreshold) {
      triggerAlert(
        'SERVER_5XX_SPIKE',
        'CRITICAL',
        `Detected ${bucket.length} internal 5xx server errors within ${Math.round(windowMs / 1000)}s window.`,
        route,
        bucket.length,
        now
      );
    }
  };

  const middleware = (): RequestHandler => {
    return (req: Request, res: Response, next: NextFunction) => {
      const startNs = process.hrtime.bigint();
      const rawTp = typeof req.headers.traceparent === 'string' ? req.headers.traceparent.trim() : '';
      const tpMatch = TRACEPARENT_REGEX.exec(rawTp);

      const traceId = tpMatch ? tpMatch[1].toLowerCase() : crypto.randomBytes(16).toString('hex');
      const parentSpanId = tpMatch ? tpMatch[2].toLowerCase() : undefined;
      const spanId = crypto.randomBytes(8).toString('hex');

      const rawReqId = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'].trim() : '';
      const requestId = SAFE_REQ_ID_REGEX.test(rawReqId) ? rawReqId : `req_${crypto.randomBytes(6).toString('hex')}`;

      req.secpTrace = { traceId, spanId, requestId, parentSpanId };
      res.setHeader('X-Trace-Id', traceId);
      res.setHeader('X-Request-Id', requestId);
      res.setHeader('traceparent', `00-${traceId}-${spanId}-01`);

      let recorded = false;
      const finalize = () => {
        if (recorded) return;
        recorded = true;

        const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
        const durationMs = Number(elapsedMs.toFixed(3));
        const status = res.statusCode || 200;
        const route = req.originalUrl.startsWith('/api/') ? normalizeRouteLabel(req) : req.path || '/';

        totalRequests += 1;
        if (status >= 200 && status < 300) status2xx += 1;
        else if (status >= 300 && status < 400) status3xx += 1;
        else if (status >= 400 && status < 500) status4xx += 1;
        else if (status >= 500) status5xx += 1;

        if (status === 401) {
          authFailures401 += 1;
          recordSecurityEvent('AUTH_BRUTE_FORCE', route);
        } else if (status === 403) {
          forbidden403 += 1;
        } else if (status === 429) {
          rateLimited429 += 1;
          recordSecurityEvent('RATE_LIMIT_BURST', route);
        } else if (status >= 500) {
          recordSecurityEvent('SERVER_5XX_SPIKE', route);
        }

        // Record bounded latency histogram sample
        latencyRing[latencyWriteIdx] = durationMs;
        latencyWriteIdx = (latencyWriteIdx + 1) % MAX_LATENCY_SAMPLES;
        if (latencySampleCount < MAX_LATENCY_SAMPLES) {
          latencySampleCount += 1;
        }
        latencySumMs += durationMs;
        if (durationMs > latencyMaxMs) latencyMaxMs = durationMs;

        // Track bounded per-route breakdown (evict oldest route key if saturated)
        const existing = routeMetrics.get(route);
        if (existing) {
          existing.requests += 1;
          if (status >= 400 && status < 500) existing.errors4xx += 1;
          if (status >= 500) existing.errors5xx += 1;
          existing.lastDurationMs = durationMs;
        } else {
          if (routeMetrics.size >= MAX_TRACKED_ROUTES) {
            const oldestKey = routeMetrics.keys().next().value;
            if (oldestKey !== undefined) routeMetrics.delete(oldestKey);
          }
          routeMetrics.set(route, {
            requests: 1,
            errors4xx: status >= 400 && status < 500 ? 1 : 0,
            errors5xx: status >= 500 ? 1 : 0,
            lastDurationMs: durationMs
          });
        }

        if (req.originalUrl.startsWith('/api/')) {
          const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
          emitLog(level, 'HTTP_API_REQUEST', {
            traceId,
            spanId,
            requestId,
            method: req.method,
            route,
            status,
            durationMs,
            principalRole: req.secpPrincipal?.role ?? null
          });
        }
      };

      res.once('finish', finalize);
      res.once('close', finalize);
      next();
    };
  };

  const getSnapshot = () => {
    const samples: number[] = [];
    for (let i = 0; i < latencySampleCount; i++) {
      samples.push(latencyRing[i]);
    }
    samples.sort((a, b) => a - b);

    const routes: Record<string, { requests: number; errors4xx: number; errors5xx: number; lastDurationMs: number }> = {};
    for (const [k, v] of routeMetrics.entries()) {
      routes[k] = { ...v };
    }

    return {
      uptimeSeconds: Number(((Date.now() - startedAtMs) / 1000).toFixed(2)),
      totalRequests,
      statusCounts: {
        '2xx': status2xx,
        '3xx': status3xx,
        '4xx': status4xx,
        '5xx': status5xx,
        authFailures401,
        forbidden403,
        rateLimited429,
        trustOverrideAttempts
      },
      latencyMs: {
        sampleCount: latencySampleCount,
        ringCapacity: MAX_LATENCY_SAMPLES,
        avgMs: totalRequests > 0 ? Number((latencySumMs / totalRequests).toFixed(3)) : 0,
        p50Ms: computePercentile(samples, 50),
        p95Ms: computePercentile(samples, 95),
        p99Ms: computePercentile(samples, 99),
        maxMs: Number(latencyMaxMs.toFixed(3))
      },
      trackedRouteCount: routeMetrics.size,
      maxTrackedRoutes: MAX_TRACKED_ROUTES,
      routes,
      activeAlertCount: alerts.length,
      webhook: {
        configured: webhookValidation.ok,
        host: webhookValidation.ok && webhookValidation.url ? webhookValidation.url.host : null
      }
    };
  };

  const formatPrometheus = (): string => {
    const snap = getSnapshot();
    const lines = [
      '# HELP secp_http_requests_total Total HTTP requests handled by SECP server',
      '# TYPE secp_http_requests_total counter',
      `secp_http_requests_total ${snap.totalRequests}`,
      '# HELP secp_http_responses_status_total HTTP responses grouped by status class',
      '# TYPE secp_http_responses_status_total counter',
      `secp_http_responses_status_total{class="2xx"} ${snap.statusCounts['2xx']}`,
      `secp_http_responses_status_total{class="3xx"} ${snap.statusCounts['3xx']}`,
      `secp_http_responses_status_total{class="4xx"} ${snap.statusCounts['4xx']}`,
      `secp_http_responses_status_total{class="5xx"} ${snap.statusCounts['5xx']}`,
      '# HELP secp_security_events_total Security enforcement counters',
      '# TYPE secp_security_events_total counter',
      `secp_security_events_total{type="auth_401"} ${snap.statusCounts.authFailures401}`,
      `secp_security_events_total{type="forbidden_403"} ${snap.statusCounts.forbidden403}`,
      `secp_security_events_total{type="rate_limited_429"} ${snap.statusCounts.rateLimited429}`,
      `secp_security_events_total{type="trust_override_422"} ${snap.statusCounts.trustOverrideAttempts}`,
      '# HELP secp_http_request_duration_ms Request latency summary in milliseconds',
      '# TYPE secp_http_request_duration_ms gauge',
      `secp_http_request_duration_ms{quantile="0.5"} ${snap.latencyMs.p50Ms}`,
      `secp_http_request_duration_ms{quantile="0.95"} ${snap.latencyMs.p95Ms}`,
      `secp_http_request_duration_ms{quantile="0.99"} ${snap.latencyMs.p99Ms}`,
      `secp_http_request_duration_ms{quantile="max"} ${snap.latencyMs.maxMs}`,
      '# HELP secp_active_alerts_total Recorded observability alerts in bounded ring buffer',
      '# TYPE secp_active_alerts_total gauge',
      `secp_active_alerts_total ${snap.activeAlertCount}`
    ];
    return lines.join('\n') + '\n';
  };

  const getAlerts = () => ({
    totalAlerts: alerts.length,
    ringCapacity: MAX_ALERTS,
    webhook: {
      configured: webhookValidation.ok,
      host: webhookValidation.ok && webhookValidation.url ? webhookValidation.url.host : null
    },
    alerts: [...alerts].reverse()
  });

  return {
    middleware,
    recordSecurityEvent,
    getSnapshot,
    formatPrometheus,
    getAlerts,
    emitLog
  };
}
