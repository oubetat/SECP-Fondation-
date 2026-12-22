export interface ValidationResult<T = Record<string, unknown>> {
  readonly ok: boolean;
  readonly error?: string;
  readonly value?: T;
}

const SAFE_ID_PATTERN = /^[A-Za-z0-9._:-]+$/;
const ALLOWED_GATE_PHASES = new Set(['p0', 'p6', 'p7', 'p8', 'all']);
const ALLOWED_DIVERGENCE_MODES = new Set([
  'NONE',
  'GEOM_MUTATION',
  'REVISION_DRIFT',
  'MOTION_MUTATION',
  'FRAME_MUTATION'
]);
const ALLOWED_DOMAINS = new Set(['ASSEMBLY', 'CAM_MULTI_AXIS', 'KINEMATIC_MECHANISM', 'NC_SIMULATION']);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

export function isSafeIdentifier(value: unknown, maxLen = 128): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen) return false;
  if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('\0')) {
    return false;
  }
  return SAFE_ID_PATTERN.test(trimmed);
}

function isPositiveFiniteInRange(v: unknown, min: number, max: number): boolean {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
}

export function validateCollisionEvaluateBody(body: unknown): ValidationResult<Record<string, unknown>> {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  if (body.domain !== undefined && (typeof body.domain !== 'string' || !ALLOWED_DOMAINS.has(body.domain))) {
    return { ok: false, error: `Unsupported domain '${String(body.domain)}'.` };
  }
  if (body.documentId !== undefined && !isSafeIdentifier(body.documentId)) {
    return { ok: false, error: 'Invalid documentId format.' };
  }
  if (isPlainObject(body.cutter)) {
    const c = body.cutter;
    for (const [field, max] of [
      ['cutterDiameter', 2000],
      ['fluteLength', 5000],
      ['stickout', 5000],
      ['shankDiameter', 2000]
    ] as const) {
      if (c[field] !== undefined && !isPositiveFiniteInRange(c[field], 0.01, max)) {
        return { ok: false, error: `Invalid cutter.${field}: must be a finite number between 0.01 and ${max}.` };
      }
    }
  }
  if (isPlainObject(body.clearanceRequirements)) {
    const cr = body.clearanceRequirements;
    for (const field of ['safeClearance', 'requiredSafeClearanceMm', 'warningMargin', 'nearMissWarningMarginMm']) {
      if (cr[field] !== undefined && !isPositiveFiniteInRange(cr[field], 0, 10_000)) {
        return { ok: false, error: `Invalid clearanceRequirements.${field}.` };
      }
    }
  }
  if (body.trajectory !== undefined) {
    if (!Array.isArray(body.trajectory) || body.trajectory.length > 50_000) {
      return { ok: false, error: 'trajectory must be an array with at most 50,000 points.' };
    }
  }
  if (body.bodies !== undefined) {
    if (!Array.isArray(body.bodies) || body.bodies.length > 1_000) {
      return { ok: false, error: 'bodies must be an array with at most 1,000 entries.' };
    }
  }
  return { ok: true, value: body };
}

export function validateReplayBody(
  body: unknown,
  paramExecutionId?: string
): ValidationResult<{ executionId: string; divergenceMode: string }> {
  const rec = isPlainObject(body) ? body : {};
  const executionId = paramExecutionId ?? rec.executionId;
  if (!isSafeIdentifier(executionId)) {
    return { ok: false, error: 'A valid executionId is required.' };
  }
  const divergenceMode = rec.divergenceMode === undefined ? 'NONE' : rec.divergenceMode;
  if (typeof divergenceMode !== 'string' || !ALLOWED_DIVERGENCE_MODES.has(divergenceMode)) {
    return { ok: false, error: `Invalid divergenceMode '${String(divergenceMode)}'.` };
  }
  return { ok: true, value: { executionId, divergenceMode } };
}

export function validateGateRunBody(body: unknown): ValidationResult<{ phase: string }> {
  const rec = isPlainObject(body) ? body : {};
  const phase = rec.phase === undefined ? 'all' : rec.phase;
  if (typeof phase !== 'string' || !ALLOWED_GATE_PHASES.has(phase)) {
    return { ok: false, error: `Invalid gate phase '${String(phase)}'. Allowed: p0, p6, p7, p8, all.` };
  }
  return { ok: true, value: { phase } };
}

export function validateCopilotBody(body: unknown): ValidationResult<{ requirement: string }> {
  if (!isPlainObject(body) || typeof body.requirement !== 'string') {
    return { ok: false, error: 'requirement string is required' };
  }
  const requirement = body.requirement.trim();
  if (requirement.length === 0) {
    return { ok: false, error: 'requirement string is required' };
  }
  if (requirement.length > 4000) {
    return { ok: false, error: 'requirement exceeds maximum length of 4000 characters.' };
  }
  return { ok: true, value: { requirement } };
}

export function validateMaterialExploreBody(
  body: unknown
): ValidationResult<{ model: Record<string, unknown>; request: Record<string, unknown> }> {
  if (!isPlainObject(body) || !isPlainObject(body.model) || !isPlainObject(body.request)) {
    return { ok: false, error: 'Missing model or exploration request object.' };
  }
  const nodesCount = isPlainObject(body.model.nodes) ? Object.keys(body.model.nodes).length : 0;
  const elemsCount = isPlainObject(body.model.elements) ? Object.keys(body.model.elements).length : 0;
  if (nodesCount > 20_000 || elemsCount > 20_000) {
    return { ok: false, error: 'FEM model exceeds maximum allowed node/element count (20,000).' };
  }
  return { ok: true, value: { model: body.model, request: body.request } };
}

export function validateEvidencePostBody(body: unknown): ValidationResult<Record<string, unknown>> {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  if (!isPlainObject(body.envelope)) {
    return { ok: false, error: 'envelope must be a JSON object.' };
  }
  if (!isPlainObject(body.binding)) {
    return { ok: false, error: 'binding must be a JSON object.' };
  }
  return { ok: true, value: body };
}
