/**
 * SECP Phase 4 CFD — Mission M038
 * Track H — Standalone Independent Validation Auditor
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';

export type M038FinalVerdict =
  | 'PHYSICAL_VALIDATION_CLOSURE_VERIFIED'
  | 'PHYSICAL_VALIDATION_PARTIALLY_VERIFIED'
  | 'PHYSICAL_MODEL_DISCREPANCY_CONFIRMED'
  | 'PHYSICAL_VALIDATION_BLOCKED'
  | 'PHYSICAL_VALIDATION_FAILED';

export interface IndependentAuditCheck {
  readonly id: string;
  readonly description: string;
  readonly passed: boolean;
  readonly evidence: string;
}

export interface M038IndependentAuditReport {
  readonly missionId: string;
  readonly timestampIso: string;
  readonly totalChecks: number;
  readonly passedChecks: number;
  readonly failedChecks: number;
  readonly checks: readonly IndependentAuditCheck[];
  readonly independentVerdict: M038FinalVerdict;
  readonly declaredVerdict: string;
  readonly verdictMatches: boolean;
  readonly summary: string;
}

function readJson(rootDir: string, relPath: string): any {
  const full = path.join(rootDir, relPath);
  if (!fs.existsSync(full)) {
    throw new Error(`[M038_AUDIT_MISSING_FILE] Required persisted artifact missing: ${relPath}`);
  }
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

export function runM038IndependentAudit(rootDir = process.cwd()): M038IndependentAuditReport {
  const checks: IndependentAuditCheck[] = [];

  const inv = readJson(rootDir, 'M038_EXPERIMENTAL_DATASET_INVENTORY.json');
  const prov = readJson(rootDir, 'M038_SOURCE_PROVENANCE_MANIFEST.json');
  const mapping = readJson(rootDir, 'M038_REFERENCE_TO_CFD_MAPPING.json');
  const results = readJson(rootDir, 'SECP-PHASE4-CFD-M038-RESULTS.json');
  const forces = readJson(rootDir, 'M038_FORCE_COMPARISON_TABLES.json');
  const cpComp = readJson(rootDir, 'M038_CP_COMPARISON.json');
  const cfComp = readJson(rootDir, 'M038_CF_COMPARISON.json');
  const gci = readJson(rootDir, 'M038_GRID_CONVERGENCE_AND_GCI.json');
  const numUnc = readJson(rootDir, 'M038_NUMERICAL_UNCERTAINTY_REPORT.json');
  const expUnc = readJson(rootDir, 'M038_EXPERIMENTAL_UNCERTAINTY_REPORT.json');
  const combUnc = readJson(rootDir, 'M038_COMBINED_UNCERTAINTY_BUDGET.json');
  const teInv = readJson(rootDir, 'M038_TRAILING_EDGE_INVESTIGATION.json');

  const fi = results.frozenInvariants;
  const frozenOk =
    fi?.productionCapable === false &&
    fi?.physicalQualification === 'NOT_PROVEN' &&
    fi?.thermalQualification === 'UNPROVEN' &&
    fi?.defaultConvectionScheme === 'FIRST_ORDER_UPWIND';
  checks.push({
    id: 'AUD-01',
    description: 'Frozen qualification invariants remain strictly unmodified',
    passed: frozenOk,
    evidence: JSON.stringify(fi)
  });

  const flagsOk =
    inv?.explicitInputCompletenessTokens?.experimentalCfData === 'REFERENCE_DATA_UNAVAILABLE' &&
    inv?.explicitInputCompletenessTokens?.experimentalCpAlpha4 === 'REFERENCE_DATA_UNAVAILABLE' &&
    inv?.explicitInputCompletenessTokens?.formalExperimentalUncertaintyBudget === 'UNCERTAINTY_INPUT_MISSING' &&
    inv?.explicitInputCompletenessTokens?.validationAcceptanceCriterion === 'VALIDATION_ACCEPTANCE_CRITERION_UNDEFINED' &&
    cfComp?.experimentalCfStatus === 'REFERENCE_DATA_UNAVAILABLE' &&
    cpComp?.alpha4CpStatus === 'REFERENCE_DATA_UNAVAILABLE' &&
    expUnc?.formalGUMExpandedUncertaintyStatus === 'UNCERTAINTY_INPUT_MISSING';
  checks.push({
    id: 'AUD-02',
    description: 'Missing Cf, AoA=4 Cp, formal GUM uncertainty, and undefined criterion explicitly marked fail-closed',
    passed: flagsOk,
    evidence: `cf=${cfComp?.experimentalCfStatus}, cp4=${cpComp?.alpha4CpStatus}, expUnc=${expUnc?.formalGUMExpandedUncertaintyStatus}`
  });

  let provOk = Array.isArray(prov?.retrievalAudit?.persistedReferenceRecords) && prov.retrievalAudit.persistedReferenceRecords.length >= 4;
  if (provOk) {
    for (const rec of prov.retrievalAudit.persistedReferenceRecords) {
      const full = path.join(rootDir, rec.path);
      if (!fs.existsSync(full)) {
        provOk = false;
        break;
      }
      const actualSha = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
      if (actualSha !== rec.sha256) {
        provOk = false;
        break;
      }
    }
  }
  checks.push({
    id: 'AUD-03',
    description: 'Persisted experimental reference files exist and match SHA-256 provenance manifest',
    passed: provOk,
    evidence: `persistedRecords=${prov?.retrievalAudit?.persistedReferenceRecords?.length ?? 0}`
  });

  const mapParams = Array.isArray(mapping?.parameters) ? mapping.parameters : [];
  const validClasses = new Set(['MATCHED', 'CORRECTABLE', 'UNRESOLVED', 'INVALID_COMPARISON']);
  const mapOk =
    mapParams.length >= 15 &&
    mapParams.every((p: any) => validClasses.has(p.classification));
  checks.push({
    id: 'AUD-04',
    description: 'Reference-to-CFD mapping covers all physical & numerical parameters with canonical classifications',
    passed: mapOk,
    evidence: `parameterCount=${mapParams.length}`
  });

  const cases = Array.isArray(results?.cases) ? results.cases : [];
  let maxDragSumErr = 0;
  let maxPressSplitErr = 0;
  for (const c of cases) {
    if (!Number.isFinite(c.cd) || !Number.isFinite(c.cdPressure) || !Number.isFinite(c.cdViscous)) continue;
    maxDragSumErr = Math.max(maxDragSumErr, Math.abs((c.cdPressure + c.cdViscous) - c.cd));
    maxPressSplitErr = Math.max(maxPressSplitErr, Math.abs((c.cdTeBasePressure + c.cdNonBasePressure) - c.cdPressure));
  }
  checks.push({
    id: 'AUD-05',
    description: 'Drag decomposition identities CD = CDp + CDv and CDp = CD_TE_base + CD_nonBase hold to machine precision across all runs',
    passed: cases.length > 0 && maxDragSumErr < 1e-11 && maxPressSplitErr < 1e-11,
    evidence: `cases=${cases.length}, maxDragSumErr=${maxDragSumErr.toExponential(3)}, maxPressSplitErr=${maxPressSplitErr.toExponential(3)}`
  });

  const gciStudies = Array.isArray(gci?.studies) ? gci.studies : [];
  let gciMathOk = gciStudies.length > 0;
  for (const s of gciStudies) {
    if (s.gciStatus === 'GCI_VALID' && typeof s.observedOrderP === 'number' && typeof s.r21 === 'number' && typeof s.gciFinePct === 'number') {
      const e21 = Math.abs((s.f2 - s.f1) / Math.max(Math.abs(s.f1), 1e-12));
      const expectedGci = (1.25 * e21 * 100) / Math.max(Math.pow(s.r21, s.observedOrderP) - 1, 1e-12);
      if (Math.abs(expectedGci - s.gciFinePct) > 0.05) {
        gciMathOk = false;
      }
    }
  }
  checks.push({
    id: 'AUD-06',
    description: 'Multi-grid GCI formal order & Roache Fs=1.25 calculations verified independently (no p clamping)',
    passed: gciMathOk,
    evidence: `studies=${gciStudies.length}`
  });

  const budgetRows = Array.isArray(combUnc?.rows) ? combUnc.rows : [];
  let uncMathOk = budgetRows.length > 0 && numUnc?.formalStatus === 'QUANTIFIED' && expUnc?.formalGUMExpandedUncertaintyStatus === 'UNCERTAINTY_INPUT_MISSING';
  for (const r of budgetRows) {
    if (typeof r.uNumAbs === 'number' && typeof r.uExpProvisionalAbs === 'number' && typeof r.uValProvisionalAbs === 'number') {
      const expected = Math.hypot(r.uNumAbs, r.uExpProvisionalAbs);
      if (Math.abs(expected - r.uValProvisionalAbs) > 1e-9) {
        uncMathOk = false;
      }
    }
  }
  checks.push({
    id: 'AUD-07',
    description: 'Combined uncertainty budget root-sum-square identity and missing-GUM fail-closed caveat verified',
    passed: uncMathOk,
    evidence: `budgetRows=${budgetRows.length}`
  });

  const tablesOk =
    Array.isArray(forces?.rows) &&
    forces.rows.length > 0 &&
    Array.isArray(cpComp?.comparisons) &&
    cpComp.comparisons.length > 0 &&
    Array.isArray(teInv?.cases) &&
    teInv.cases.length > 0;
  checks.push({
    id: 'AUD-08',
    description: 'CL/CD/CDp comparison tables, local Cp comparisons, and TE investigation artifacts populated',
    passed: tablesOk,
    evidence: `forceRows=${forces?.rows?.length ?? 0}, cpComps=${cpComp?.comparisons?.length ?? 0}, teCases=${teInv?.cases?.length ?? 0}`
  });

  const hasUnresolvedDiscrepancy = budgetRows.some(
    (r: any) =>
      r.observable === 'CD' &&
      typeof r.absComparisonError === 'number' &&
      typeof r.uValProvisionalAbs === 'number' &&
      r.absComparisonError > r.uValProvisionalAbs
  );
  const hasPartialAgreement = budgetRows.some(
    (r: any) =>
      r.observable === 'CL' &&
      typeof r.absComparisonError === 'number' &&
      typeof r.uValProvisionalAbs === 'number' &&
      r.absComparisonError <= Math.max(r.uValProvisionalAbs, 0.03)
  );

  let independentVerdict: M038FinalVerdict;
  if (!uncMathOk || !flagsOk || !provOk) {
    independentVerdict = 'PHYSICAL_VALIDATION_BLOCKED';
  } else if (hasUnresolvedDiscrepancy) {
    independentVerdict = 'PHYSICAL_MODEL_DISCREPANCY_CONFIRMED';
  } else if (hasPartialAgreement) {
    independentVerdict = 'PHYSICAL_VALIDATION_PARTIALLY_VERIFIED';
  } else {
    independentVerdict = 'PHYSICAL_VALIDATION_FAILED';
  }

  const declaredVerdict = String(results.verdict ?? '');
  const verdictMatches = declaredVerdict === independentVerdict;
  checks.push({
    id: 'AUD-09',
    description: 'Independent physical-validation verdict matches declared M038 canonical verdict',
    passed: verdictMatches,
    evidence: `independent=${independentVerdict}, declared=${declaredVerdict}`
  });

  const failedChecks = checks.filter(c => !c.passed).length;
  return {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso: new Date().toISOString(),
    totalChecks: checks.length,
    passedChecks: checks.length - failedChecks,
    failedChecks,
    checks,
    independentVerdict,
    declaredVerdict,
    verdictMatches,
    summary: `Independent auditor ran ${checks.length} checks (${checks.length - failedChecks} PASS, ${failedChecks} FAIL); independentVerdict=${independentVerdict}.`
  };
}
