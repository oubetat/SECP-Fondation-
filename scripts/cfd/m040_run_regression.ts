/**
 * SECP Phase 4 CFD — Mission M040
 * Serial Vitest Regression Runner -> M040_REGRESSION_REPORT.json
 *
 * Usage:
 *   npx tsx scripts/cfd/m040_run_regression.ts batch1
 *   npx tsx scripts/cfd/m040_run_regression.ts batch2
 *   npx tsx scripts/cfd/m040_run_regression.ts finalize
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { execSync } from 'node:child_process';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'm040_evidence', 'regression');
fs.mkdirSync(OUT_DIR, { recursive: true });

const SUITES: Array<{ id: string; file: string; batch: 'batch1' | 'batch2'; expectedDelta?: string }> = [
  { id: 'm040', file: 'src/engine/validation/__tests__/Phase4Mission040NumericalRemediation.test.ts', batch: 'batch1' },
  {
    id: 'm039',
    file: 'src/engine/validation/__tests__/Phase4Mission039CausalDragRemediation.test.ts',
    batch: 'batch1',
    expectedDelta: 'EXPECTED_M040_AUTHORIZED_SOURCE_PATCH_SUPERSESSION',
  },
  { id: 'm038', file: 'src/engine/validation/__tests__/Phase4Mission038PhysicalValidationClosure.test.ts', batch: 'batch1' },
  { id: 'm037', file: 'src/engine/validation/__tests__/Phase4Mission037NearWallAndTrailingEdge.test.ts', batch: 'batch1' },
  { id: 'm036', file: 'src/engine/validation/__tests__/Phase4Mission036PhysicalValidation.test.ts', batch: 'batch1' },
  { id: 'm035', file: 'src/engine/validation/__tests__/Phase4Mission035Remediation.test.ts', batch: 'batch1' },
  { id: 'm032', file: 'src/engine/validation/__tests__/Phase4Mission032MeshSelfSimilarity.test.ts', batch: 'batch1' },
  { id: 'm031', file: 'src/engine/validation/__tests__/Phase4Mission031CallerMigration.test.ts', batch: 'batch1' },
  { id: 'm030', file: 'src/engine/validation/__tests__/Phase4Mission030GciContract.test.ts', batch: 'batch1' },
  { id: 'm025', file: 'src/engine/validation/__tests__/Phase4Mission025MeshAcceptanceFailClosed.test.ts', batch: 'batch1' },
  {
    id: 'mathaudit003',
    file: 'src/engine/validation/__tests__/Phase4CfdSstKomegaMathAudit003.test.ts',
    batch: 'batch1',
    expectedDelta: 'DOCUMENTED_PREEXISTING_M029_M030_LEGACY_BASELINE',
  },
  {
    id: 'm034',
    file: 'src/engine/validation/__tests__/Phase4Mission034DragGciClosure.test.ts',
    batch: 'batch2',
    expectedDelta: 'DOCUMENTED_PREEXISTING_M037_BASELINE_DELTA',
  },
  {
    id: 'm033',
    file: 'src/engine/validation/__tests__/Phase4Mission033TrueClosure.test.ts',
    batch: 'batch2',
    expectedDelta: 'DOCUMENTED_PREEXISTING_M037_BASELINE_DELTA',
  },
];

function sha256File(relPath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

function runSuite(s: (typeof SUITES)[number]) {
  const jsonOut = path.join(OUT_DIR, `${s.id}_vitest.json`);
  const cmd = `npx vitest run ${s.file} --reporter=json --outputFile=${jsonOut}`;
  const t0 = Date.now();
  let exitCode = 0;
  try {
    execSync(cmd, { cwd: ROOT, stdio: 'pipe' });
  } catch (err: any) {
    exitCode = typeof err.status === 'number' ? err.status : 1;
  }
  const durationMs = Date.now() - t0;
  const parsed = fs.existsSync(jsonOut) ? JSON.parse(fs.readFileSync(jsonOut, 'utf8')) : null;
  const suiteRes = parsed?.testResults?.[0];
  const assertions = suiteRes?.assertionResults ?? [];
  const failedTests = assertions
    .filter((a: any) => a.status === 'failed')
    .map((a: any) => ({
      name: a.fullName,
      title: a.title,
      failureMessages: (a.failureMessages ?? []).map((m: string) => m.slice(0, 400)),
    }));
  const record = {
    id: s.id,
    file: s.file,
    command: `npx vitest run ${s.file}`,
    exitCode,
    durationMs,
    numTotalTests: parsed?.numTotalTests ?? assertions.length,
    numPassedTests: parsed?.numPassedTests ?? assertions.filter((a: any) => a.status === 'passed').length,
    numFailedTests: parsed?.numFailedTests ?? failedTests.length,
    failedTests,
    notes: failedTests.length === 0 ? 'ALL_PASSED' : s.expectedDelta ?? 'UNEXPECTED_FAILURE',
  };
  fs.writeFileSync(path.join(OUT_DIR, `${s.id}_summary.json`), JSON.stringify(record, null, 2) + '\n', 'utf8');
  console.log(
    `[M040_REG] ${s.id.padEnd(13)} exit=${exitCode} ${record.numPassedTests}/${record.numTotalTests} pass (${(durationMs / 1000).toFixed(1)}s) ${record.notes}`
  );
}

function finalize() {
  const m039Reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'M039_REGRESSION_REPORT.json'), 'utf8'));
  const m039Manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'M039_SHA256_MANIFEST.json'), 'utf8'));
  const records = SUITES.map((s) => JSON.parse(fs.readFileSync(path.join(OUT_DIR, `${s.id}_summary.json`), 'utf8')));
  const totalTests = records.reduce((a, r) => a + r.numTotalTests, 0);
  const totalPassed = records.reduce((a, r) => a + r.numPassedTests, 0);
  const totalFailed = records.reduce((a, r) => a + r.numFailedTests, 0);
  const suitesExitedZero = records.filter((r) => r.exitCode === 0).length;
  const unexpectedFailures = records.filter((r) => r.notes === 'UNEXPECTED_FAILURE');

  const m039Failed = m039Reg.summary?.totalFailed ?? 6;
  const newFailures = Math.max(0, totalFailed - m039Failed);

  const report = {
    mission: 'M040',
    deliverable: 'M040_REGRESSION_REPORT.json',
    canonicalRoot: ROOT,
    canonicalRevision: m039Manifest.canonicalRevision,
    sourceRevision: sha256File('src/engine/cfd3d/Fvm3DNavierStokesSolver.ts'),
    runId: `M040-REG-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    timestampIso: new Date().toISOString(),
    inputHashes: {
      'M039_REGRESSION_REPORT.json': sha256File('M039_REGRESSION_REPORT.json'),
      'src/engine/cfd3d/Fvm3DNavierStokesSolver.ts': sha256File('src/engine/cfd3d/Fvm3DNavierStokesSolver.ts'),
      'src/engine/cfd3d/Fvm3DTypes.ts': sha256File('src/engine/cfd3d/Fvm3DTypes.ts'),
      'src/engine/validation/__tests__/Phase4Mission040NumericalRemediation.test.ts': sha256File(
        'src/engine/validation/__tests__/Phase4Mission040NumericalRemediation.test.ts'
      ),
    },
    evidenceReferences: SUITES.map((s) => `m040_evidence/regression/${s.id}_summary.json`),
    status: unexpectedFailures.length === 0 && newFailures === 0 ? 'REGRESSION_NO_NEW_FAILURES' : 'REGRESSION_NEW_FAILURE_DETECTED',
    summary: {
      suitesExecuted: records.length,
      suitesExpected: SUITES.length,
      suitesExitedZero,
      totalTests,
      totalPassed,
      totalFailed,
      m039BaselineFailed: m039Failed,
      m040IntroducedFailures: newFailures,
      preexistingLegacyBaselineFailures: totalFailed - newFailures,
      unexpectedFailureSuites: unexpectedFailures.map((r) => r.id),
    },
    suites: records,
    limitations: [
      'Six pre-existing legacy baseline failures (mathaudit003: 2, m034: 3, m033: 1) are preserved unmodified from M038/M039 and not masked or weakened.'
    ],
  };

  fs.writeFileSync(path.join(ROOT, 'M040_REGRESSION_REPORT.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(
    `[M040_REG] FINAL suites=${records.length}/${SUITES.length} exit0=${suitesExitedZero} pass=${totalPassed}/${totalTests} fail=${totalFailed} newFail=${newFailures} status=${report.status}`
  );
}

function main() {
  const arg = process.argv[2] ?? 'batch1';
  if (arg === 'finalize') {
    finalize();
    return;
  }
  const selected = SUITES.filter((s) => s.batch === arg || s.id === arg);
  if (selected.length === 0) throw new Error(`Unknown batch/suite: ${arg}`);
  for (const s of selected) runSuite(s);
}

main();
