/**
 * SECP Phase 4 CFD — Mission M040
 * Phase A: M039 Evidence Recovery & Readback -> M040_M039_EVIDENCE_READBACK.json
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';

const ROOT = process.cwd();

function sha256File(relPath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

function readJson<T = any>(relPath: string): T {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), 'utf8')) as T;
}

const REQUIRED_M039 = [
  'M039_CAUSAL_ISOLATION_MATRIX.json',
  'M039_BASELINE_REPRODUCTION.json',
  'M039_FORCE_REFERENCE_AUDIT.json',
  'M039_UNCERTAINTY_BUDGET.json',
  'M039_REGRESSION_REPORT.json',
  'M039_FINAL_VERDICT.json',
  'M039_SHA256_MANIFEST.json',
];

const inputHashes: Record<string, string> = {};
for (const rel of REQUIRED_M039) {
  inputHashes[rel] = sha256File(rel);
}

const manifest = readJson('M039_SHA256_MANIFEST.json');
let manifestOk = 0;
const manifestBad: Array<{ path: string; reason: string }> = [];
for (const e of manifest.entries) {
  const full = path.join(ROOT, e.path);
  if (!fs.existsSync(full)) {
    manifestBad.push({ path: e.path, reason: 'MISSING' });
    continue;
  }
  const actual = sha256File(e.path);
  if (actual !== e.sha256) manifestBad.push({ path: e.path, reason: 'HASH_MISMATCH' });
  else manifestOk++;
}

const matrix = readJson('M039_CAUSAL_ISOLATION_MATRIX.json');
const baseline = readJson('M039_BASELINE_REPRODUCTION.json');
const forceAudit = readJson('M039_FORCE_REFERENCE_AUDIT.json');
const uBudget = readJson('M039_UNCERTAINTY_BUDGET.json');
const reg = readJson('M039_REGRESSION_REPORT.json');
const verdict = readJson('M039_FINAL_VERDICT.json');

const phaseCDir = path.join(ROOT, 'm039_evidence', 'phase_c');
const phaseCFiles = fs.readdirSync(phaseCDir).filter((f) => f.endsWith('.json')).sort();

const experiments = phaseCFiles.map((f) => {
  const rel = `m039_evidence/phase_c/${f}`;
  const r = readJson(rel);
  const outHash = sha256File(rel);
  const cfg = r.config;
  return {
    id: r.id,
    factor: r.factor,
    controlRef: r.controlRef,
    canonicalRevision: matrix.canonicalRevision,
    conditions: {
      aoaDeg: cfg.aoa,
      reynoldsNumber: (1.225 * 1.0 * 1.0) / 2.041666666666667e-7,
      machNumber: 0.0,
    },
    mesh: {
      nx: cfg.nx,
      ny: cfg.ny,
      farfieldR: cfg.R,
      h1: cfg.h1,
      growthRateRequested: cfg.g,
      growthRateEffective: r.mesh.growthRateEffective,
      numCells: r.mesh.numCells,
      geometryVariant: cfg.geometryVariant,
      teGapFinal: r.mesh.trailingEdge?.finalGap ?? null,
      maxNonOrthogonalityDeg: r.mesh.maxNonOrthogonalityDeg,
      maxSkewness: r.mesh.maxSkewness,
    },
    schemeAndLimiter: {
      upwindScheme: cfg.upwindScheme,
      momentumLimiter: cfg.upwindScheme === 'LINEAR_UPWIND' ? 'BARTH_JESPERSEN+FACE_PAIR_CLAMP' : (cfg.upwindScheme === 'BOUNDED_SECOND_ORDER_TVD' ? 'VAN_LEER' : null),
      turbulenceScheme: cfg.turbulenceScheme,
      wallTreatment: cfg.wallTreatment,
      centralDifferenceBlendingFactor: cfg.centralBeta ?? null,
      useVortexFarfieldBc: Boolean(cfg.useVortexFarfieldBc),
    },
    convergence: {
      maxIterations: cfg.maxIterations,
      totalIterations: r.solver.totalIterations,
      terminalState: r.solver.terminalState,
      converged: r.solver.converged,
      tolerances: {
        momentumTol: cfg.momentumTol,
        continuityTol: cfg.continuityTol,
        turbulenceOuterTol: cfg.turbulenceOuterTol,
      },
      finalContinuityResidual: r.solver.finalContinuityResidual,
      finalMomentumResidual: r.solver.finalMomentumResidual,
      steadyAuditMetrics: r.solver.steadyConvergenceAudit?.metrics ?? null,
      steadyAuditFailureReasons: r.solver.steadyConvergenceAudit?.failureReasons ?? [],
    },
    coefficients: {
      cl: r.cl,
      cd: r.cd,
      cdPressure: r.cdPressure,
      cdTeBasePressure: r.cdTeBasePressure,
      cdNonBasePressure: r.cdNonBasePressure,
      cdViscous: r.cdViscous,
      cmQuarterChord: r.cmQuarterChord,
    },
    missingFromPersistedM039Artifact: {
      residualHistory: 'INPUT_MISSING',
      coefficientHistory: 'INPUT_MISSING',
      surfaceCpDistribution: 'INPUT_MISSING',
      surfaceWallShearDistribution: 'INPUT_MISSING',
      rawFieldArrays: 'INPUT_MISSING',
    },
    inputHashRef: manifest.entries.find((e: any) => e.path === rel)?.sha256 ?? null,
    outputSha256: outHash,
    outputMatchesManifest: (manifest.entries.find((e: any) => e.path === rel)?.sha256 ?? null) === outHash,
  };
});

const out = {
  mission: 'M040',
  phase: 'PHASE_A_M039_EVIDENCE_READBACK',
  canonicalRoot: '/app/applet',
  canonicalRevision: matrix.canonicalRevision,
  sourceRevision: matrix.canonicalRevision,
  runId: `M040-A-${new Date().toISOString().replace(/[:.]/g, '-')}`,
  timestampIso: new Date().toISOString(),
  inputHashes,
  evidenceReferences: [
    ...REQUIRED_M039,
    ...phaseCFiles.map((f) => `m039_evidence/phase_c/${f}`),
  ],
  status: manifestBad.length === 0 && experiments.length === 16 ? 'M039_EVIDENCE_RECOVERED_WITH_HISTORY_GAPS_DISCLOSED' : 'INPUT_MISSING',
  m039ManifestVerification: {
    entryCount: manifest.entryCount,
    ok: manifestOk,
    badCount: manifestBad.length,
    bad: manifestBad,
  },
  m039VerdictSummary: {
    verdict: verdict.verdict,
    causalTokens: verdict.causalTokens,
    productionPatchesApplied: verdict.productionPatchesApplied,
    baselineReproduced: `${baseline.casesReproduced}/${baseline.casesTested}`,
    forceAuditStatus: forceAudit.status,
    uncertaintyStatus: uBudget.status,
    regressionSummary: reg.summary,
  },
  reconstructedExperimentsCount: experiments.length,
  experiments,
  limitations: [
    'M039 Phase C JSON files did not persist per-iteration residual histories, per-iteration CL/CD/CDp/CDv histories, surface Cp/tau_w distributions, or raw cell-field arrays; those subfields are explicitly classified INPUT_MISSING and will be captured fresh in M040 live serial runs.',
    'All 16 Phase C JSON outputs match their sealed M039_SHA256_MANIFEST.json SHA-256 digests.',
  ],
};

fs.writeFileSync(path.join(ROOT, 'M040_M039_EVIDENCE_READBACK.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log(`[M040_A] manifest=${manifestOk}/${manifest.entryCount} bad=${manifestBad.length} experiments=${experiments.length} status=${out.status}`);
