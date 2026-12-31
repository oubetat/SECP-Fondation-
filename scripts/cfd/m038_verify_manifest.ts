/**
 * SECP Phase 4 CFD — Mission M038
 * Standalone Evidence Manifest Builder & Cryptographic Verification Script
 * Produces:
 *   - M038_INDEPENDENT_AUDIT_REPORT.json (refreshed final check)
 *   - M038_EVIDENCE_MANIFEST.json
 *   - M038_MANIFEST_VERIFICATION_REPORT.json
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { runM038IndependentAudit } from '../../src/engine/cfd3d/diagnostics/M038IndependentAudit';

const ROOT = process.cwd();

function sha256File(absPath: string): { sha256: string; bytes: number } {
  const buf = fs.readFileSync(absPath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return { sha256, bytes: buf.length };
}

function main() {
  // 1. Refresh M038_INDEPENDENT_AUDIT_REPORT.json against finalized workspace state
  const auditReport = runM038IndependentAudit(ROOT);
  fs.writeFileSync(
    path.join(ROOT, 'M038_INDEPENDENT_AUDIT_REPORT.json'),
    JSON.stringify(auditReport, null, 2) + '\n',
    'utf8'
  );
  if (auditReport.failedChecks !== 0 || !auditReport.verdictMatches) {
    throw new Error(`Independent audit failed: ${auditReport.summary}`);
  }

  // 2. Collect all canonical deliverables, code files, scripts, and evidence artifacts
  const refFiles = fs
    .readdirSync(path.join(ROOT, 'm038_evidence/reference_data'))
    .filter(f => f.endsWith('.json'))
    .sort()
    .map(f => `m038_evidence/reference_data/${f}`);

  const caseFiles = fs
    .readdirSync(path.join(ROOT, 'm038_evidence/cases'))
    .filter(f => f.endsWith('.json'))
    .sort()
    .map(f => `m038_evidence/cases/${f}`);

  const diagFiles = fs
    .readdirSync(path.join(ROOT, 'm038_evidence/diagnostics'))
    .filter(f => f.endsWith('.json'))
    .sort()
    .map(f => `m038_evidence/diagnostics/${f}`);

  const coreDeliverables = [
    'SECP-PHASE4-CFD-M038-REPORT.md',
    'SECP-PHASE4-CFD-M038-RESULTS.json',
    'M038_EXPERIMENTAL_DATASET_INVENTORY.json',
    'M038_SOURCE_PROVENANCE_MANIFEST.json',
    'M038_REFERENCE_TO_CFD_MAPPING.json',
    'M038_PHYSICAL_VALIDATION_MATRIX.json',
    'M038_CP_COMPARISON.json',
    'M038_CF_COMPARISON.json',
    'M038_FORCE_COMPARISON_TABLES.json',
    'M038_NUMERICAL_UNCERTAINTY_REPORT.json',
    'M038_EXPERIMENTAL_UNCERTAINTY_REPORT.json',
    'M038_COMBINED_UNCERTAINTY_BUDGET.json',
    'M038_GRID_CONVERGENCE_AND_GCI.json',
    'M038_TRAILING_EDGE_INVESTIGATION.json',
    'M038_INDEPENDENT_AUDIT_REPORT.json',
    'M038_REGRESSION_RESULTS.json',
    'M038_ROOT_CAUSE_AND_PATCHES.json',
    'M038_READBACK.md',
    'M038_STATE_SNAPSHOT.md'
  ];

  const modifiedProductionFiles = [
    'src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts',
    'src/engine/cfd3d/Fvm3DNavierStokesSolver.ts'
  ];

  const newSourceAndTestFiles = [
    'src/engine/cfd3d/diagnostics/M038ValidationExtractor.ts',
    'src/engine/cfd3d/diagnostics/M038IndependentAudit.ts',
    'src/engine/validation/__tests__/Phase4Mission038PhysicalValidationClosure.test.ts'
  ];

  const scriptFiles = [
    'scripts/cfd/m038_generate_track_a_b.ts',
    'scripts/cfd/m038_diag_wall_and_te.ts',
    'scripts/cfd/m038_run_matrix.ts',
    'scripts/cfd/m038_consolidate_results.ts',
    'scripts/cfd/m038_run_regressions.ts',
    'scripts/cfd/m038_verify_manifest.ts'
  ];

  const buildEntry = (relPath: string, category: string) => {
    const abs = path.join(ROOT, relPath);
    if (!fs.existsSync(abs)) {
      throw new Error(`Missing manifest artifact: ${relPath}`);
    }
    const { sha256, bytes } = sha256File(abs);
    return { path: relPath, category, bytes, sha256 };
  };

  const entries = [
    ...coreDeliverables.map(p => buildEntry(p, 'CORE_DELIVERABLE')),
    ...refFiles.map(p => buildEntry(p, 'REFERENCE_DATA_RECORD')),
    ...caseFiles.map(p => buildEntry(p, 'SOLVER_CASE_EVIDENCE')),
    ...diagFiles.map(p => buildEntry(p, 'DIAGNOSTIC_FORENSICS')),
    ...modifiedProductionFiles.map(p => buildEntry(p, 'MODIFIED_PRODUCTION_CODE')),
    ...newSourceAndTestFiles.map(p => buildEntry(p, 'NEW_SOURCE_AND_TEST')),
    ...scriptFiles.map(p => buildEntry(p, 'MISSION_SCRIPT'))
  ];

  const rootPatches = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'M038_ROOT_CAUSE_AND_PATCHES.json'), 'utf8')
  );

  const manifest = {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso: new Date().toISOString(),
    verdict: 'PHYSICAL_MODEL_DISCREPANCY_CONFIRMED',
    independentAuditSummary: auditReport.summary,
    productionPatchBaselines: rootPatches.patchesApplied.map((p: any) => ({
      file: p.file,
      preEditSha256: p.preEditSha256,
      postEditSha256: p.postEditSha256
    })),
    totalArtifacts: entries.length,
    artifacts: entries
  };

  const manifestPath = path.join(ROOT, 'M038_EVIDENCE_MANIFEST.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // 3. Read back manifest from disk and independently verify every single entry
  const manifestFromDisk = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const verificationRows: {
    path: string;
    exists: boolean;
    byteMatch: boolean;
    sha256Match: boolean;
    ok: boolean;
  }[] = [];

  for (const item of manifestFromDisk.artifacts) {
    const abs = path.join(ROOT, item.path);
    const exists = fs.existsSync(abs);
    if (!exists) {
      verificationRows.push({
        path: item.path,
        exists: false,
        byteMatch: false,
        sha256Match: false,
        ok: false
      });
      continue;
    }
    const { sha256, bytes } = sha256File(abs);
    const byteMatch = bytes === item.bytes;
    const sha256Match = sha256 === item.sha256;
    verificationRows.push({
      path: item.path,
      exists,
      byteMatch,
      sha256Match,
      ok: exists && byteMatch && sha256Match
    });
  }

  // Also cross-verify production file SHA-256 against M038_ROOT_CAUSE_AND_PATCHES.json
  const patchHashChecks = manifestFromDisk.productionPatchBaselines.map((p: any) => {
    const { sha256 } = sha256File(path.join(ROOT, p.file));
    return {
      file: p.file,
      expectedPostEditSha256: p.postEditSha256,
      actualSha256: sha256,
      matches: sha256 === p.postEditSha256
    };
  });

  const mismatches =
    verificationRows.filter(r => !r.ok).length +
    patchHashChecks.filter((p: any) => !p.matches).length;

  const verificationReport = {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso: new Date().toISOString(),
    manifestPath: 'M038_EVIDENCE_MANIFEST.json',
    manifestSha256: sha256File(manifestPath).sha256,
    totalChecked: verificationRows.length,
    verifiedCount: verificationRows.filter(r => r.ok).length,
    mismatches,
    verified: mismatches === 0,
    patchHashChecks,
    failedItems: verificationRows.filter(r => !r.ok)
  };

  fs.writeFileSync(
    path.join(ROOT, 'M038_MANIFEST_VERIFICATION_REPORT.json'),
    JSON.stringify(verificationReport, null, 2) + '\n',
    'utf8'
  );

  console.log(
    `[M038_VERIFY] audit=${auditReport.passedChecks}/${auditReport.totalChecks} artifacts=${verificationReport.verifiedCount}/${verificationReport.totalChecked} mismatches=${mismatches} verified=${verificationReport.verified}`
  );
  if (mismatches > 0) process.exit(1);
}

main();
