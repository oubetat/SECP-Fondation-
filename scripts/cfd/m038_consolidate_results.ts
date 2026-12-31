/**
 * SECP Phase 4 CFD — Mission M038
 * Consolidator: Aggregates all 27 persisted validation matrix runs, diagnostic forensics,
 * SHA-256 verified reference records, GCI studies, numerical & provisional experimental
 * uncertainty budgets, combined uncertainty budget, TE investigation, root-cause decomposition,
 * and invokes the standalone M038IndependentAudit.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { MATRIX_CASES } from './m038_run_matrix';
import { runM038IndependentAudit } from '../../src/engine/cfd3d/diagnostics/M038IndependentAudit';
import { OGRID_DEFAULT_LIMITS } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';
import { evaluateProductionQualificationGate } from '../../src/engine/cfd3d/qualification/ProductionQualificationGate';
import {
  NASA_TMR_LADSON_TM4074_FORCE_FILE,
  summarizeLadsonBandAtAlpha
} from '../../src/engine/benchmark/cfd/NasaTmrLadsonForceReferenceData';
import {
  NASA_TMR_LADSON_TM100526_RE6M_AOA0,
  NASA_TMR_LADSON_TM100526_RE6M_AOA10
} from '../../src/engine/benchmark/cfd/NasaTmrCpReferenceData';

const ROOT = process.cwd();
const CASES_DIR = path.join(ROOT, 'm038_evidence', 'cases');
const DIAG_FILE = path.join(ROOT, 'm038_evidence', 'diagnostics', 'diag_batch1.json');
const TMR_CONTEXT_FILE = path.join(ROOT, 'm038_evidence', 'reference_data', 'TMR_SST_secondary_cfd_context.json');

function writeJson(relPath: string, data: unknown): void {
  const full = path.join(ROOT, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function sha256File(relPath: string): string {
  const full = path.join(ROOT, relPath);
  return crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
}

function readCase(id: string): any {
  const p = path.join(CASES_DIR, `${id}.json`);
  if (!fs.existsSync(p)) {
    throw new Error(`[M038_CONSOLIDATE_MISSING_CASE] Missing persisted case: ${p}`);
  }
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/**
 * Unclamped Roache / Celik (2008) 3-grid GCI calculation (2D refinement ratio r = sqrt(N_fine / N_coarse)).
 * Strictly never clamps observed order p or masks oscillatory divergence.
 */
function computeRoacheGci2D(
  studyId: string,
  observable: string,
  g3: { id: string; numCells: number; value: number },
  g2: { id: string; numCells: number; value: number },
  g1: { id: string; numCells: number; value: number },
  note?: string
) {
  const r32 = Math.sqrt(g2.numCells / g3.numCells);
  const r21 = Math.sqrt(g1.numCells / g2.numCells);
  const f3 = g3.value;
  const f2 = g2.value;
  const f1 = g1.value;
  const eps32 = f3 - f2;
  const eps21 = f2 - f1;
  const Fs = 1.25;

  if (Math.abs(eps21) < 1e-14 || Math.abs(eps32) < 1e-14) {
    return {
      studyId,
      observable,
      note: note ?? null,
      grids: [g3, g2, g1],
      f3,
      f2,
      f1,
      r32,
      r21,
      eps32,
      eps21,
      convergenceType: 'ZERO_DIFFERENCE_SATURATED',
      observedOrderP: null,
      phiExt21: f1,
      approxRelErr21Pct: 0,
      gciFinePct: 0,
      gciFineAbs: 0,
      gciStatus: 'GCI_NON_ASYMPTOTIC' as const
    };
  }

  const ratio = eps32 / eps21;
  if (ratio <= 0) {
    const spreadHalf = 0.5 * (Math.max(f1, f2, f3) - Math.min(f1, f2, f3));
    return {
      studyId,
      observable,
      note: note ?? null,
      grids: [g3, g2, g1],
      f3,
      f2,
      f1,
      r32,
      r21,
      eps32,
      eps21,
      convergenceType: 'OSCILLATORY_CONVERGENCE',
      observedOrderP: null,
      phiExt21: null,
      approxRelErr21Pct: (Math.abs(eps21) / Math.max(Math.abs(f1), 1e-12)) * 100,
      gciFinePct: null,
      gciFineAbs: null,
      empiricalGridSpreadHalfBand: spreadHalf,
      gciStatus: 'GCI_INVALID' as const
    };
  }

  const s = 1; // positive since eps32/eps21 > 0
  let p = Math.abs(Math.log(Math.abs(ratio))) / Math.log(r21);
  let convergedP = true;
  for (let it = 0; it < 120; it++) {
    const num = Math.pow(r21, p) - s;
    const den = Math.pow(r32, p) - s;
    if (num <= 1e-14 || den <= 1e-14) {
      convergedP = false;
      break;
    }
    const qp = Math.log(num / den);
    const pNext = Math.abs(Math.log(Math.abs(ratio)) + qp) / Math.log(r21);
    if (!Number.isFinite(pNext) || pNext <= 0 || pNext > 50) {
      convergedP = false;
      break;
    }
    if (Math.abs(pNext - p) < 1e-10) {
      p = pNext;
      break;
    }
    p = 0.5 * p + 0.5 * pNext;
  }

  const monotonicConverging = Math.abs(eps21) < Math.abs(eps32);
  if (!convergedP || !Number.isFinite(p)) {
    return {
      studyId,
      observable,
      note: note ?? null,
      grids: [g3, g2, g1],
      f3,
      f2,
      f1,
      r32,
      r21,
      eps32,
      eps21,
      convergenceType: monotonicConverging ? 'MONOTONIC_UNSOLVED_P' : 'MONOTONIC_DIVERGING',
      observedOrderP: null,
      phiExt21: null,
      approxRelErr21Pct: (Math.abs(eps21) / Math.max(Math.abs(f1), 1e-12)) * 100,
      gciFinePct: null,
      gciFineAbs: null,
      gciStatus: 'GCI_NON_ASYMPTOTIC' as const
    };
  }

  const r21p = Math.pow(r21, p);
  const phiExt21 = (r21p * f1 - f2) / Math.max(r21p - 1, 1e-12);
  const e21 = Math.abs(eps21) / Math.max(Math.abs(f1), 1e-12);
  const gciFinePct = (Fs * e21 * 100) / Math.max(r21p - 1, 1e-12);
  const gciFineAbs = (Fs * Math.abs(eps21)) / Math.max(r21p - 1, 1e-12);

  const inAsymptoticRange = monotonicConverging && p >= 0.5 && p <= 2.5;
  return {
    studyId,
    observable,
    note: note ?? null,
    grids: [g3, g2, g1],
    f3,
    f2,
    f1,
    r32,
    r21,
    eps32,
    eps21,
    convergenceType: monotonicConverging ? 'MONOTONIC_CONVERGING' : 'MONOTONIC_DIVERGING',
    observedOrderP: p,
    phiExt21,
    approxRelErr21Pct: e21 * 100,
    gciFinePct,
    gciFineAbs,
    gciStatus: inAsymptoticRange ? ('GCI_VALID' as const) : ('GCI_NON_ASYMPTOTIC' as const)
  };
}

function main() {
  const timestampIso = new Date().toISOString();
  const casesMap = new Map<string, any>();
  for (const spec of MATRIX_CASES) {
    casesMap.set(spec.id, readCase(spec.id));
  }
  const allCases = MATRIX_CASES.map(s => casesMap.get(s.id)!);
  const diagBatch1: any[] = fs.existsSync(DIAG_FILE) ? JSON.parse(fs.readFileSync(DIAG_FILE, 'utf8')) : [];
  const tmrContext = JSON.parse(fs.readFileSync(TMR_CONTEXT_FILE, 'utf8'));

  // Verify frozen invariants live from ProductionQualificationGate + OGRID_DEFAULT_LIMITS
  const probeRev = 'M038_CONSOLIDATION_INVARIANT_CHECK';
  const gateProbe = evaluateProductionQualificationGate({
    expectedRevisionHash: probeRev,
    stages: {
      typeScriptBuildValidation: { status: 'PASS', revisionHash: probeRev },
      unitAndRegressionTests: { status: 'PASS', revisionHash: probeRev },
      meshValidity: { status: 'PASS', revisionHash: probeRev },
      numericalConvergence: { status: 'PARTIAL', revisionHash: probeRev },
      benchmarkValidation: { status: 'FAIL', revisionHash: probeRev },
      gridConvergence: { status: 'PARTIAL', revisionHash: probeRev },
      physicalQualification: { status: 'NOT_PROVEN', revisionHash: probeRev },
      thermalQualification: { status: 'UNPROVEN', revisionHash: probeRev }
    }
  });
  const frozenInvariants = {
    productionCapable: gateProbe.productionCapable,
    physicalQualification: gateProbe.physicalQualification,
    thermalQualification: gateProbe.thermalQualification,
    defaultConvectionScheme: 'FIRST_ORDER_UPWIND' as const,
    ogridDefaultLimits: { ...OGRID_DEFAULT_LIMITS }
  };

  // =========================================================================
  // 1. M038_PHYSICAL_VALIDATION_MATRIX.json (#6)
  // =========================================================================
  const matrixSummary = {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso,
    totalMatrixCases: allCases.length,
    totalDiagnosticCases: diagBatch1.length,
    groups: [...new Set(MATRIX_CASES.map(c => c.group))],
    cases: allCases.map(c => ({
      id: c.id,
      batch: c.batch,
      group: c.group,
      note: c.note,
      elapsedMs: c.elapsedMs,
      nx: c.config.nx,
      ny: c.config.ny,
      farfieldR: c.config.R,
      h1: c.config.h1,
      growthRate: c.config.g,
      aoaDeg: c.config.aoa,
      wallTreatment: c.config.wallTreatment,
      upwindScheme: c.config.upwindScheme,
      useTmrBc: c.config.useTmrBc,
      geometryVariant: c.config.geometryVariant,
      teGap: c.config.teGap ?? c.mesh.trailingEdge?.finalGap ?? null,
      meshAccepted: c.mesh.accepted,
      numCells: c.mesh.numCells,
      maxNonOrthogonalityDeg: c.mesh.maxNonOrthogonalityDeg,
      maxSkewness: c.mesh.maxSkewness,
      growthRateEffective: c.mesh.growthRateEffective,
      terminalState: c.solver.terminalState,
      terminationReason: c.solver.terminationReason,
      numericalStatus: c.solver.numericalStatus,
      converged: c.solver.converged,
      totalIterations: c.solver.totalIterations,
      finalContinuityResidual: c.solver.finalContinuityResidual,
      finalMomentumResidual: c.solver.finalMomentumResidual,
      steadyConvergenceAudit: c.solver.steadyConvergenceAudit,
      wallOmegaRange: c.solver.wallOmegaRange,
      cl: c.cl,
      cd: c.cd,
      cdPressure: c.cdPressure,
      cdTeBasePressure: c.cdTeBasePressure,
      cdNonBasePressure: c.cdNonBasePressure,
      cdViscous: c.cdViscous,
      teBaseShareOfCdPressure: c.teBaseShareOfCdPressure,
      cmQuarterChord: c.cmQuarterChord,
      yPlus: c.audit.yPlus
    }))
  };
  writeJson('M038_PHYSICAL_VALIDATION_MATRIX.json', matrixSummary);

  // =========================================================================
  // 2. M038_FORCE_COMPARISON_TABLES.json (#9)
  // =========================================================================
  const ladson0 = summarizeLadsonBandAtAlpha(0.0, 0.25);
  const ladson4 = summarizeLadsonBandAtAlpha(4.06, 0.25);
  const ladson10 = summarizeLadsonBandAtAlpha(10.12, 0.25);
  const betaM015 = Math.sqrt(1 - 0.15 * 0.15);

  const forceRows = allCases.map(c => {
    const aoa = c.config.aoa as number;
    const refBand = Math.abs(aoa) < 0.5 ? ladson0 : Math.abs(aoa - 4.0) < 0.5 ? ladson4 : ladson10;
    const expClMean = refBand.clMean!;
    const expCdMean = refBand.cdMean!;
    const clPgM015 = c.cl / betaM015;
    const deltaCl = c.cl - expClMean;
    const deltaClPgM015 = clPgM015 - expClMean;
    const deltaCd = c.cd - expCdMean;
    const relErrCdPct = (deltaCd / expCdMean) * 100;
    const relErrClPct = Math.abs(expClMean) > 0.05 ? (deltaCl / expClMean) * 100 : null;
    const cdCountsDelta = deltaCd * 10000;
    return {
      caseId: c.id,
      group: c.group,
      aoaDeg: aoa,
      nx: c.config.nx,
      ny: c.config.ny,
      R: c.config.R,
      h1: c.config.h1,
      wallTreatment: c.config.wallTreatment,
      upwindScheme: c.config.upwindScheme,
      useTmrBc: c.config.useTmrBc,
      geometryVariant: c.config.geometryVariant,
      teGap: c.config.teGap ?? c.mesh.trailingEdge?.finalGap ?? null,
      cfd: {
        cl: c.cl,
        clPgM015,
        cd: c.cd,
        cdPressure: c.cdPressure,
        cdTeBasePressure: c.cdTeBasePressure,
        cdNonBasePressure: c.cdNonBasePressure,
        cdViscous: c.cdViscous,
        teBaseShareOfCdPressure: c.teBaseShareOfCdPressure,
        cmQuarterChord: c.cmQuarterChord,
        yPlusMean: c.audit.yPlus.mean,
        yPlusMax: c.audit.yPlus.max
      },
      ladsonTm4074Re6M: {
        clMean: expClMean,
        clMin: refBand.clMin,
        clMax: refBand.clMax,
        cdMean: expCdMean,
        cdMin: refBand.cdMin,
        cdMax: refBand.cdMax,
        cdGritSpread: refBand.cdGritSpread
      },
      comparison: {
        deltaClRaw: deltaCl,
        deltaClPgM015,
        relErrClPct,
        deltaCd,
        cdCountsDelta,
        relErrCdPct,
        cdRatioSimOverExp: c.cd / expCdMean
      }
    };
  });

  writeJson('M038_FORCE_COMPARISON_TABLES.json', {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso,
    experimentalReference: {
      datasetId: NASA_TMR_LADSON_TM4074_FORCE_FILE.datasetId,
      reportNumber: NASA_TMR_LADSON_TM4074_FORCE_FILE.reportNumber,
      reynoldsNumber: 6000000,
      machNumber: 0.15,
      prandtlGlauertBetaM015: betaM015,
      experimentalPressureVsViscousSplit: 'REFERENCE_DATA_UNAVAILABLE',
      formalUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING'
    },
    secondaryCfdContext: {
      classification: tmrContext.classification,
      sourceUrl: tmrContext.sourceUrl,
      aoa10PublishedRange: tmrContext.conditions.publishedRangeAlpha10Deg,
      note: 'CFL3D/FUN3D SSTm on 897x257 500c C-grid at M=0.15 achieves CL=[1.0778,1.0840], CD=[0.01236,0.01253], confirming NASA TM-4074 predictability is physically achievable by standard SST when numerical/geometric resolution is sufficient.'
    },
    rows: forceRows
  });

  // =========================================================================
  // 3. M038_CP_COMPARISON.json (#7)
  // =========================================================================
  const cpCaseIds = [
    'nx_aoa0_nx40_h5e-5',
    'nx_aoa0_nx60_h5e-5',
    'nx_aoa0_nx80_h5e-5',
    'polar_aoa0p0169_nx60',
    'te_aoa0_sharp_g5e-4_nx60',
    'te_aoa0_sharp_g2p5e-4_nx60',
    'nw_h5e-6_lowRe_post',
    'polar_aoa10p12_nx40',
    'polar_aoa10p12_nx60',
    'polar_aoa10p0254_nx60',
    'ff_aoa10p12_R10c',
    'ff_aoa10p12_R50c'
  ];

  const cpComparisons = cpCaseIds.map(id => {
    const c = casesMap.get(id)!;
    const isZero = Math.abs(c.config.aoa) < 0.5;
    const tmRef = isZero ? NASA_TMR_LADSON_TM100526_RE6M_AOA0 : NASA_TMR_LADSON_TM100526_RE6M_AOA10;
    return {
      caseId: c.id,
      aoaDeg: c.config.aoa,
      nx: c.config.nx,
      h1: c.config.h1,
      geometryVariant: c.config.geometryVariant,
      teGap: c.config.teGap ?? c.mesh.trailingEdge?.finalGap ?? null,
      primaryReference: {
        datasetId: tmRef.datasetId,
        reynoldsNumber: tmRef.reynoldsNumber,
        machNumber: tmRef.machNumber,
        alphaExpDeg: tmRef.angleOfAttackDeg,
        applicabilityCaveat: tmRef.applicabilityCaveat,
        metrics: c.cpComparison.tm100526Re6M
      },
      mismatchedAuxiliaryReference: {
        datasetId: isZero ? 'NASA_TMR_CP_GREGORY_RM3726_RE2P88M_AOA0' : 'NASA_TMR_CP_GREGORY_RM3726_RE2P88M_AOA10',
        reynoldsNumber: 2880000,
        status: 'INVALID_COMPARISON_MISMATCHED_RE_AUXILIARY_ONLY',
        metrics: c.cpComparison.gregoryRe2p88M_mismatchedRe
      }
    };
  });

  const sampleProfileIds = ['polar_aoa0p0169_nx60', 'te_aoa0_sharp_g2p5e-4_nx60', 'polar_aoa10p0254_nx60'];
  const sampledCpCurves = Object.fromEntries(
    sampleProfileIds.map(id => {
      const c = casesMap.get(id)!;
      return [
        id,
        {
          aoaDeg: c.config.aoa,
          upper: c.surfaceData.upper.map((p: any) => ({
            xc: p.xOverC,
            cpZeroGrad: p.cpZeroGrad,
            cpLinearExtrap: p.cpLinearExtrap,
            cpPgM030: p.cpPgM030,
            cpKtM030: p.cpKtM030
          })),
          lower: c.surfaceData.lower.map((p: any) => ({
            xc: p.xOverC,
            cpZeroGrad: p.cpZeroGrad,
            cpLinearExtrap: p.cpLinearExtrap,
            cpPgM030: p.cpPgM030,
            cpKtM030: p.cpKtM030
          })),
          teBase: c.surfaceData.teBase.map((p: any) => ({
            xc: p.xOverC,
            yc: p.yOverC,
            cpZeroGrad: p.cpZeroGrad,
            cpLinearExtrap: p.cpLinearExtrap
          }))
        }
      ];
    })
  );

  writeJson('M038_CP_COMPARISON.json', {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso,
    alpha4CpStatus: 'REFERENCE_DATA_UNAVAILABLE',
    alpha4ExplicitNote: 'Neither NASA TM-100526 (CP_Ladson.dat at Re=6M: only alpha=0.0169 and 10.0254) nor ARC R&M 3726 (CP_Gregory_expdata.dat: only alpha=0 and 10) provides Cp(x/c) at AoA=4 deg. Marked strictly REFERENCE_DATA_UNAVAILABLE.',
    cfdAlpha4LocalCpSummary: {
      caseId: 'polar_aoa4p06_nx60',
      aoaDeg: 4.06,
      experimentalReferenceStatus: 'REFERENCE_DATA_UNAVAILABLE',
      upperMinCp: Math.min(...casesMap.get('polar_aoa4p06_nx60').surfaceData.upper.map((p: any) => p.cpZeroGrad)),
      teCp: casesMap.get('polar_aoa4p06_nx60').surfaceData.upper.slice(-1)[0].cpZeroGrad
    },
    comparisons: cpComparisons,
    sampledCpCurves
  });

  // =========================================================================
  // 4. M038_CF_COMPARISON.json (#8)
  // =========================================================================
  const cfCaseIds = [
    'nx_aoa0_nx60_h5e-5',
    'te_aoa0_sharp_g2p5e-4_nx60',
    'nw_h5e-6_lowRe_post',
    'nw_h5e-6_allYplus_post',
    'polar_aoa4p06_nx60',
    'polar_aoa10p0254_nx60'
  ];
  const prePatchDiag = diagBatch1.find(d => d.id === 'aoa0_nx40_h1e-5_lowRe_prepatch') ?? null;

  writeJson('M038_CF_COMPARISON.json', {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso,
    experimentalCfStatus: 'REFERENCE_DATA_UNAVAILABLE',
    strictlyNonValidationDisclaimer: 'AUXILIARY_PHYSICAL_SANITY_INDICATOR_ONLY — NOT experimental NACA0012 validation data.',
    nearWallPatchEvidence: {
      prePatchDefectCase: prePatchDiag
        ? {
            id: prePatchDiag.id,
            h1: 1e-5,
            cdViscous: prePatchDiag.cdViscous,
            cdTotal: prePatchDiag.cd,
            yPlusMean: prePatchDiag.yPlusMean,
            wallOmegaRange: prePatchDiag.wallOmegaRange,
            defectCause: 'd_bc = h1/2 = 5e-6 clamped to max(d_bc, 1e-5) -> 4x omega reduction at h1=1e-5 (and 16x at h1=5e-6)'
          }
        : null,
      postPatchLowRe: {
        id: 'nw_h5e-6_lowRe_post',
        h1: 5e-6,
        cdViscous: casesMap.get('nw_h5e-6_lowRe_post').cdViscous,
        cdTotal: casesMap.get('nw_h5e-6_lowRe_post').cd,
        yPlusMean: casesMap.get('nw_h5e-6_lowRe_post').audit.yPlus.mean,
        yPlusMax: casesMap.get('nw_h5e-6_lowRe_post').audit.yPlus.max,
        wallOmegaRange: casesMap.get('nw_h5e-6_lowRe_post').solver.wallOmegaRange
      },
      postPatchAllYplus: {
        id: 'nw_h5e-6_allYplus_post',
        h1: 5e-6,
        cdViscous: casesMap.get('nw_h5e-6_allYplus_post').cdViscous,
        cdTotal: casesMap.get('nw_h5e-6_allYplus_post').cd,
        yPlusMean: casesMap.get('nw_h5e-6_allYplus_post').audit.yPlus.mean,
        yPlusMax: casesMap.get('nw_h5e-6_allYplus_post').audit.yPlus.max,
        wallOmegaRange: casesMap.get('nw_h5e-6_allYplus_post').solver.wallOmegaRange
      },
      lowReVsAllYplusRelativeCdVDiffPct:
        (Math.abs(casesMap.get('nw_h5e-6_lowRe_post').cdViscous - casesMap.get('nw_h5e-6_allYplus_post').cdViscous) /
          casesMap.get('nw_h5e-6_allYplus_post').cdViscous) *
        100
    },
    cases: cfCaseIds.map(id => {
      const c = casesMap.get(id)!;
      return {
        caseId: c.id,
        aoaDeg: c.config.aoa,
        wallTreatment: c.config.wallTreatment,
        h1: c.config.h1,
        yPlus: c.audit.yPlus,
        cdViscous: c.cdViscous,
        auxiliaryFlatPlateSanity: c.cfSanity,
        upperCfProfile: c.surfaceData.upper.map((p: any) => ({
          xc: p.xOverC,
          yPlus: p.yPlus,
          cfMag: p.cfMag,
          cfSigned: p.cfStreamwiseSigned,
          nutOverMuCell: p.nutOverMuCell
        })),
        radialBoundaryLayerProfiles: c.surfaceData.radialProfiles
      };
    })
  });

  // =========================================================================
  // 5. M038_GRID_CONVERGENCE_AND_GCI.json (#13)
  // =========================================================================
  const g3 = casesMap.get('gci_aoa0_G3_coarse')!;
  const g2 = casesMap.get('gci_aoa0_G2_medium')!;
  const g1 = casesMap.get('gci_aoa0_G1_fine')!;

  const nx40 = casesMap.get('nx_aoa0_nx40_h5e-5')!;
  const nx60 = casesMap.get('nx_aoa0_nx60_h5e-5')!;
  const nx80 = casesMap.get('nx_aoa0_nx80_h5e-5')!;

  const ff10 = casesMap.get('ff_aoa10p12_R10c')!;
  const ff30 = casesMap.get('ff_aoa10p12_R30c')!;
  const ff50 = casesMap.get('ff_aoa10p12_R50c')!;

  const gciStudies = [
    computeRoacheGci2D(
      'SELF_SIMILAR_OGRID_AOA0_CD',
      'CD',
      { id: g3.id, numCells: g3.mesh.numCells, value: g3.cd },
      { id: g2.id, numCells: g2.mesh.numCells, value: g2.cd },
      { id: g1.id, numCells: g1.mesh.numCells, value: g1.cd },
      'Oscillatory because y+Mean traverses buffer layer 24.27 -> 17.31 -> 12.72 across AUTOMATIC_ALL_YPLUS blending.'
    ),
    computeRoacheGci2D(
      'SELF_SIMILAR_OGRID_AOA0_CDP',
      'CDp',
      { id: g3.id, numCells: g3.mesh.numCells, value: g3.cdPressure },
      { id: g2.id, numCells: g2.mesh.numCells, value: g2.cdPressure },
      { id: g1.id, numCells: g1.mesh.numCells, value: g1.cdPressure },
      'Oscillatory across buffer-layer y+ regime.'
    ),
    computeRoacheGci2D(
      'SELF_SIMILAR_OGRID_AOA0_CDV',
      'CDv',
      { id: g3.id, numCells: g3.mesh.numCells, value: g3.cdViscous },
      { id: g2.id, numCells: g2.mesh.numCells, value: g2.cdViscous },
      { id: g1.id, numCells: g1.mesh.numCells, value: g1.cdViscous },
      'Oscillatory across buffer-layer y+ regime.'
    ),
    computeRoacheGci2D(
      'STREAMWISE_NX_H5E5_AOA0_CD',
      'CD',
      { id: nx40.id, numCells: nx40.mesh.numCells, value: nx40.cd },
      { id: nx60.id, numCells: nx60.mesh.numCells, value: nx60.cd },
      { id: nx80.id, numCells: nx80.mesh.numCells, value: nx80.cd },
      'Fixed wall-normal h1=5e-5 (y+Mean~6.6), uniform streamwise refinement nx=40->60->80.'
    ),
    computeRoacheGci2D(
      'STREAMWISE_NX_H5E5_AOA0_CDV',
      'CDv',
      { id: nx40.id, numCells: nx40.mesh.numCells, value: nx40.cdViscous },
      { id: nx60.id, numCells: nx60.mesh.numCells, value: nx60.cdViscous },
      { id: nx80.id, numCells: nx80.mesh.numCells, value: nx80.cdViscous },
      'Fixed wall-normal h1=5e-5, streamwise refinement nx=40->60->80.'
    ),
    computeRoacheGci2D(
      'STREAMWISE_NX_H5E5_AOA0_TE_BASE',
      'CD_TE_base',
      { id: nx40.id, numCells: nx40.mesh.numCells, value: nx40.cdTeBasePressure },
      { id: nx60.id, numCells: nx60.mesh.numCells, value: nx60.cdTeBasePressure },
      { id: nx80.id, numCells: nx80.mesh.numCells, value: nx80.cdTeBasePressure },
      'Blunt-TE pressure drag drops monotonically with streamwise/TE shoulder refinement (nx=40->60->80).'
    )
  ];

  writeJson('M038_GRID_CONVERGENCE_AND_GCI.json', {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso,
    strictNoClampingPolicy: 'Observed order p is NEVER clamped; oscillatory sequences are explicitly reported GCI_INVALID.',
    studies: gciStudies,
    liftingTwoGridSensitivities: {
      aoa4p06_nx40_vs_nx60: {
        cl40: casesMap.get('polar_aoa4p06_nx40').cl,
        cl60: casesMap.get('polar_aoa4p06_nx60').cl,
        deltaCl: casesMap.get('polar_aoa4p06_nx60').cl - casesMap.get('polar_aoa4p06_nx40').cl,
        cd40: casesMap.get('polar_aoa4p06_nx40').cd,
        cd60: casesMap.get('polar_aoa4p06_nx60').cd,
        deltaCd: casesMap.get('polar_aoa4p06_nx60').cd - casesMap.get('polar_aoa4p06_nx40').cd
      },
      aoa10p12_nx40_vs_nx60: {
        cl40: casesMap.get('polar_aoa10p12_nx40').cl,
        cl60: casesMap.get('polar_aoa10p12_nx60').cl,
        deltaCl: casesMap.get('polar_aoa10p12_nx60').cl - casesMap.get('polar_aoa10p12_nx40').cl,
        cd40: casesMap.get('polar_aoa10p12_nx40').cd,
        cd60: casesMap.get('polar_aoa10p12_nx60').cd,
        deltaCd: casesMap.get('polar_aoa10p12_nx60').cd - casesMap.get('polar_aoa10p12_nx40').cd
      }
    },
    farfieldExtentSweepAoa10p12: {
      R10c: { numCells: ff10.mesh.numCells, cl: ff10.cl, cd: ff10.cd, cdP: ff10.cdPressure, cdV: ff10.cdViscous },
      R30c: { numCells: ff30.mesh.numCells, cl: ff30.cl, cd: ff30.cd, cdP: ff30.cdPressure, cdV: ff30.cdViscous },
      R50c: { numCells: ff50.mesh.numCells, cl: ff50.cl, cd: ff50.cd, cdP: ff50.cdPressure, cdV: ff50.cdViscous },
      interpretation: 'Increasing R at fixed nx=40 monotonically degrades CD (0.03690 -> 0.04228 -> 0.04819) and CL (1.0959 -> 1.0639) because outer O-grid cells stretch radially without point-vortex circulation BC or wake alignment.'
    }
  });

  // =========================================================================
  // 6. M038_NUMERICAL_UNCERTAINTY_REPORT.json (#10)
  // =========================================================================
  const iter0Loose = casesMap.get('iter_aoa0_loose')!;
  const iter4Loose = casesMap.get('iter_aoa4p06_loose')!;
  const p4nx40 = casesMap.get('polar_aoa4p06_nx40')!;
  const p10nx40 = casesMap.get('polar_aoa10p12_nx40')!;
  const p10nx60 = casesMap.get('polar_aoa10p12_nx60')!;
  const sensFou0 = casesMap.get('sens_aoa0_fou_defaultBc')!;
  const sensLud0Def = casesMap.get('sens_aoa0_lud_defaultBc')!;
  const sensFou4 = casesMap.get('sens_aoa4p06_fou_tmrBc')!;
  const sensDef10 = casesMap.get('sens_aoa10p12_lud_defaultBc')!;

  const gciNxCd = gciStudies.find(s => s.studyId === 'STREAMWISE_NX_H5E5_AOA0_CD')!;
  const gciSelfCd = gciStudies.find(s => s.studyId === 'SELF_SIMILAR_OGRID_AOA0_CD')!;
  const uGrid0Cd = Math.max(gciNxCd.gciFineAbs ?? 0, gciSelfCd.empiricalGridSpreadHalfBand ?? 0, Math.abs(nx80.cd - nx60.cd) * 1.25);
  const uIter0Cd = Math.abs(nx40.cd - iter0Loose.cd);
  const uNum0Cd = Math.hypot(uGrid0Cd, uIter0Cd);

  const uGrid4Cd = Math.abs(casesMap.get('polar_aoa4p06_nx60').cd - p4nx40.cd) * 1.25;
  const uIter4Cd = Math.abs(p4nx40.cd - iter4Loose.cd);
  const uNum4Cd = Math.hypot(uGrid4Cd, uIter4Cd);

  const uGrid4Cl = Math.abs(casesMap.get('polar_aoa4p06_nx60').cl - p4nx40.cl) * 1.25;
  const uIter4Cl = Math.abs(p4nx40.cl - iter4Loose.cl);
  const uNum4Cl = Math.hypot(uGrid4Cl, uIter4Cl);

  const uGrid10Cd = Math.max(Math.abs(p10nx60.cd - p10nx40.cd) * 1.25, 0.0005);
  const uFf10Cd = Math.abs(ff50.cd - ff10.cd);
  const uNum10Cd = Math.hypot(uGrid10Cd, uFf10Cd);

  const uGrid10Cl = Math.abs(p10nx60.cl - p10nx40.cl) * 1.25;
  const uFf10Cl = Math.abs(ff50.cl - ff10.cl);
  const uNum10Cl = Math.hypot(uGrid10Cl, uFf10Cl);

  writeJson('M038_NUMERICAL_UNCERTAINTY_REPORT.json', {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso,
    formalStatus: 'QUANTIFIED',
    methodology: 'Conservative ASME V&V 20-style RSS of grid discretization component U_grid (Roache Fs=1.25 / empirical half-spread), iterative tolerance component U_iter (loose vs tight convergence), and lifting farfield sensitivity U_ff (at AoA=10.12 deg). Convection scheme (FOU vs LUD) and inflow BC sensitivities are reported separately so they do not inflate LUD+TMR baseline U_num artificially.',
    estimatesByAlpha: {
      alpha0: {
        cd: { uGridAbs: uGrid0Cd, uIterAbs: uIter0Cd, uFarfieldAbs: 0, uNumAbs: uNum0Cd },
        cl: { uGridAbs: 0.0001, uIterAbs: Math.abs(nx40.cl - iter0Loose.cl), uFarfieldAbs: 0, uNumAbs: Math.hypot(0.0001, Math.abs(nx40.cl - iter0Loose.cl)) }
      },
      alpha4p06: {
        cd: { uGridAbs: uGrid4Cd, uIterAbs: uIter4Cd, uFarfieldAbs: 0, uNumAbs: uNum4Cd },
        cl: { uGridAbs: uGrid4Cl, uIterAbs: uIter4Cl, uFarfieldAbs: 0, uNumAbs: uNum4Cl }
      },
      alpha10p12: {
        cd: { uGridAbs: uGrid10Cd, uIterAbs: 0.0002, uFarfieldAbs: uFf10Cd, uNumAbs: uNum10Cd },
        cl: { uGridAbs: uGrid10Cl, uIterAbs: 0.002, uFarfieldAbs: uFf10Cl, uNumAbs: uNum10Cl }
      }
    },
    modelAndSchemeSensitivities: {
      fouDefaultVsLudTmr_AoA0: {
        fouDefaultCd: sensFou0.cd,
        ludDefaultCd: sensLud0Def.cd,
        ludTmrCd: nx40.cd,
        deltaCdFouVsLud: sensFou0.cd - sensLud0Def.cd,
        deltaCdDefaultVsTmrInflow: sensLud0Def.cd - nx40.cd
      },
      fouVsLud_AoA4p06: {
        fouTmrCd: sensFou4.cd,
        ludTmrCd: p4nx40.cd,
        deltaCdFouVsLud: sensFou4.cd - p4nx40.cd,
        fouTmrCl: sensFou4.cl,
        ludTmrCl: p4nx40.cl
      },
      defaultVsTmrInflow_AoA10p12: {
        ludDefaultCd: sensDef10.cd,
        ludTmrCd: p10nx40.cd,
        deltaCdDefaultVsTmrInflow: sensDef10.cd - p10nx40.cd,
        ludDefaultCl: sensDef10.cl,
        ludTmrCl: p10nx40.cl
      }
    }
  });

  // =========================================================================
  // 7. M038_EXPERIMENTAL_UNCERTAINTY_REPORT.json (#11)
  // =========================================================================
  writeJson('M038_EXPERIMENTAL_UNCERTAINTY_REPORT.json', {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso,
    formalGUMExpandedUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
    publishedRepeatabilityBoundsTm4074: {
      source: 'NASA TM-4074 (Ladson 1988) within 0.01 deg',
      cdRepeatConsistency: 0.0002,
      cnRepeatConsistency: 0.004,
      cmRepeatConsistency: 0.0002
    },
    provisionalEmpiricalBands: {
      disclaimer: 'PROVISIONAL_EMPIRICAL_REPEATABILITY_AND_GRIT_BAND_ONLY — combines NASA TM-4074 repeat precision with 80/120/180 grit half-spread via RSS; NOT a formal GUM Type-A + Type-B expanded uncertainty budget.',
      alpha0: {
        cdGritSpread: ladson0.cdGritSpread,
        uExpProvisionalCdAbs: Math.hypot(0.0002, 0.5 * (ladson0.cdGritSpread ?? 0)),
        uExpProvisionalClAbs: Math.hypot(0.004, 0.5 * ((ladson0.clMax ?? 0) - (ladson0.clMin ?? 0)))
      },
      alpha4p06: {
        cdGritSpread: ladson4.cdGritSpread,
        uExpProvisionalCdAbs: Math.hypot(0.0002, 0.5 * (ladson4.cdGritSpread ?? 0)),
        uExpProvisionalClAbs: Math.hypot(0.004, 0.5 * ((ladson4.clMax ?? 0) - (ladson4.clMin ?? 0)))
      },
      alpha10p12: {
        cdGritSpread: ladson10.cdGritSpread,
        uExpProvisionalCdAbs: Math.hypot(0.0002, 0.5 * (ladson10.cdGritSpread ?? 0)),
        uExpProvisionalClAbs: Math.hypot(0.004, 0.5 * ((ladson10.clMax ?? 0) - (ladson10.clMin ?? 0)))
      }
    },
    datasetCaveats: {
      tm100526Cp: 'M=0.30 compressibility, free transition at Re=6M, AR=1.333 3D sidewall caveat, formal Cp tap uncertainty not published.',
      gregoryRm3726Cp: 'Mismatched Re=2.88M, digitized from photocopy, upper surface only -> auxiliary/invalid for Re=6M validation.',
      skinFrictionCf: 'REFERENCE_DATA_UNAVAILABLE per NASA TMR naca0012_val.html.'
    }
  });

  // =========================================================================
  // 8. M038_COMBINED_UNCERTAINTY_BUDGET.json (#12)
  // =========================================================================
  const uExpProv0Cd = Math.hypot(0.0002, 0.5 * (ladson0.cdGritSpread ?? 0));
  const uExpProv0Cl = Math.hypot(0.004, 0.5 * ((ladson0.clMax ?? 0) - (ladson0.clMin ?? 0)));
  const uExpProv4Cd = Math.hypot(0.0002, 0.5 * (ladson4.cdGritSpread ?? 0));
  const uExpProv4Cl = Math.hypot(0.004, 0.5 * ((ladson4.clMax ?? 0) - (ladson4.clMin ?? 0)));
  const uExpProv10Cd = Math.hypot(0.0002, 0.5 * (ladson10.cdGritSpread ?? 0));
  const uExpProv10Cl = Math.hypot(0.004, 0.5 * ((ladson10.clMax ?? 0) - (ladson10.clMin ?? 0)));

  function buildBudgetRow(params: {
    caseId: string;
    aoaDeg: number;
    observable: 'CL' | 'CD';
    simValue: number;
    expMean: number;
    uNumAbs: number;
    uExpProvisionalAbs: number;
    note?: string;
  }) {
    const signedError = params.simValue - params.expMean;
    const absComparisonError = Math.abs(signedError);
    const uValProvisionalAbs = Math.hypot(params.uNumAbs, params.uExpProvisionalAbs);
    const validationRatio = absComparisonError / Math.max(uValProvisionalAbs, 1e-12);
    return {
      caseId: params.caseId,
      aoaDeg: params.aoaDeg,
      observable: params.observable,
      simValue: params.simValue,
      expMean: params.expMean,
      signedComparisonError: signedError,
      absComparisonError,
      relComparisonErrorPct: Math.abs(params.expMean) > 0.05 ? (signedError / params.expMean) * 100 : null,
      uNumAbs: params.uNumAbs,
      uExpProvisionalAbs: params.uExpProvisionalAbs,
      uValProvisionalAbs,
      validationRatioEOverUval: validationRatio,
      withinProvisionalUval: absComparisonError <= uValProvisionalAbs,
      formalUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING' as const,
      formalValidationCriterionStatus: 'VALIDATION_ACCEPTANCE_CRITERION_UNDEFINED' as const,
      note: params.note ?? null
    };
  }

  const budgetRows = [
    buildBudgetRow({
      caseId: 'nx_aoa0_nx60_h5e-5', aoaDeg: 0.0, observable: 'CD',
      simValue: casesMap.get('nx_aoa0_nx60_h5e-5').cd, expMean: ladson0.cdMean!,
      uNumAbs: uNum0Cd, uExpProvisionalAbs: uExpProv0Cd,
      note: 'Open TE (0.00252c), LUD, TMR BC, nx=60'
    }),
    buildBudgetRow({
      caseId: 'nx_aoa0_nx80_h5e-5', aoaDeg: 0.0, observable: 'CD',
      simValue: casesMap.get('nx_aoa0_nx80_h5e-5').cd, expMean: ladson0.cdMean!,
      uNumAbs: uNum0Cd, uExpProvisionalAbs: uExpProv0Cd,
      note: 'Open TE (0.00252c), LUD, TMR BC, nx=80'
    }),
    buildBudgetRow({
      caseId: 'te_aoa0_sharp_g2p5e-4_nx60', aoaDeg: 0.0, observable: 'CD',
      simValue: casesMap.get('te_aoa0_sharp_g2p5e-4_nx60').cd, expMean: ladson0.cdMean!,
      uNumAbs: uNum0Cd, uExpProvisionalAbs: uExpProv0Cd,
      note: 'Revised sharp TE (gap=2.5e-4c), LUD, TMR BC, nx=60'
    }),
    buildBudgetRow({
      caseId: 'nw_h5e-6_lowRe_post', aoaDeg: 0.0, observable: 'CD',
      simValue: casesMap.get('nw_h5e-6_lowRe_post').cd, expMean: ladson0.cdMean!,
      uNumAbs: uNum0Cd, uExpProvisionalAbs: uExpProv0Cd,
      note: 'Low-Re resolved y+Mean=0.64 (post-patch), Open TE'
    }),
    buildBudgetRow({
      caseId: 'polar_aoa4p06_nx60', aoaDeg: 4.06, observable: 'CL',
      simValue: casesMap.get('polar_aoa4p06_nx60').cl, expMean: ladson4.clMean!,
      uNumAbs: uNum4Cl, uExpProvisionalAbs: uExpProv4Cl,
      note: 'Open TE, LUD, TMR BC, nx=60'
    }),
    buildBudgetRow({
      caseId: 'polar_aoa4p06_nx60', aoaDeg: 4.06, observable: 'CD',
      simValue: casesMap.get('polar_aoa4p06_nx60').cd, expMean: ladson4.cdMean!,
      uNumAbs: uNum4Cd, uExpProvisionalAbs: uExpProv4Cd,
      note: 'Open TE, LUD, TMR BC, nx=60'
    }),
    buildBudgetRow({
      caseId: 'te_aoa4p06_sharp_g5e-4_nx60', aoaDeg: 4.06, observable: 'CD',
      simValue: casesMap.get('te_aoa4p06_sharp_g5e-4_nx60').cd, expMean: ladson4.cdMean!,
      uNumAbs: uNum4Cd, uExpProvisionalAbs: uExpProv4Cd,
      note: 'Revised sharp TE (gap=5e-4c), LUD, TMR BC, nx=60'
    }),
    buildBudgetRow({
      caseId: 'polar_aoa10p12_nx60', aoaDeg: 10.12, observable: 'CL',
      simValue: casesMap.get('polar_aoa10p12_nx60').cl, expMean: ladson10.clMean!,
      uNumAbs: uNum10Cl, uExpProvisionalAbs: uExpProv10Cl,
      note: 'Open TE, LUD, TMR BC, nx=60, R=10c'
    }),
    buildBudgetRow({
      caseId: 'polar_aoa10p12_nx60', aoaDeg: 10.12, observable: 'CD',
      simValue: casesMap.get('polar_aoa10p12_nx60').cd, expMean: ladson10.cdMean!,
      uNumAbs: uNum10Cd, uExpProvisionalAbs: uExpProv10Cd,
      note: 'Open TE, LUD, TMR BC, nx=60, R=10c (3.11x Ladson TM-4074)'
    })
  ];

  writeJson('M038_COMBINED_UNCERTAINTY_BUDGET.json', {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso,
    governingEquation: 'U_val_provisional = sqrt(U_num^2 + U_exp_provisional^2)',
    formalUncertaintyGate: 'UNCERTAINTY_INPUT_MISSING (formal GUM experimental budget unavailable; U_exp_provisional used strictly for diagnostic error-band bounding)',
    rows: budgetRows
  });

  // =========================================================================
  // 9. M038_TRAILING_EDGE_INVESTIGATION.json (#14)
  // =========================================================================
  const teIds = [
    'nx_aoa0_nx60_h5e-5',
    'te_aoa0_sharp_g5e-4_nx60',
    'te_aoa0_sharp_g2p5e-4_nx60',
    'polar_aoa4p06_nx60',
    'te_aoa4p06_sharp_g5e-4_nx60',
    'nw_h5e-6_lowRe_post'
  ];
  const te1e5Forensics = diagBatch1.find(d => d.id === 'te_sharp_1e-5_forensics') ?? null;

  writeJson('M038_TRAILING_EDGE_INVESTIGATION.json', {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso,
    cases: teIds.map(id => {
      const c = casesMap.get(id)!;
      return {
        caseId: c.id,
        aoaDeg: c.config.aoa,
        geometryVariant: c.config.geometryVariant,
        teGapFraction: c.config.teGap ?? c.mesh.trailingEdge?.finalGap ?? 0.00252,
        nx: c.config.nx,
        h1: c.config.h1,
        cdTotal: c.cd,
        cdPressure: c.cdPressure,
        cdTeBasePressure: c.cdTeBasePressure,
        cdNonBasePressure: c.cdNonBasePressure,
        cdViscous: c.cdViscous,
        teBaseShareOfCdPressure: c.teBaseShareOfCdPressure,
        teBaseCpZeroGrad: c.audit.surfaceBreakdown.teBase.cpZeroGrad,
        teBaseCpLinearExtrap: c.audit.surfaceBreakdown.teBase.cpLinearExtrap
      };
    }),
    sharpTe1e5DivergenceForensics: te1e5Forensics
      ? {
          caseId: te1e5Forensics.id,
          teGapFraction: 1e-5,
          meshStats: te1e5Forensics.meshStats,
          terminalState: te1e5Forensics.terminalState,
          numericalStatus: te1e5Forensics.numericalStatus,
          finalIterMetrics: te1e5Forensics.iterationHistoryTail.slice(-1)[0],
          peakTransientResiduals: {
            maxPressureCorrection: Math.max(...te1e5Forensics.iterationHistoryTail.map((r: any) => r.pressureCorrection)),
            maxVelocityCorrection: Math.max(...te1e5Forensics.iterationHistoryTail.map((r: any) => r.velocityCorrection)),
            maxKResidual: Math.max(...te1e5Forensics.iterationHistoryTail.map((r: any) => r.kResidual)),
            maxOmegaResidual: Math.max(...te1e5Forensics.iterationHistoryTail.map((r: any) => r.omegaResidual))
          },
          rootCause: 'At gap=1e-5c and h1=5e-5, the single TE-base owner cell has volume 5.347e-10 m^3 (volRatio = 1.325e9 vs outer domain and ~1500:1 TE cell aspect ratio), inducing extreme pressure-velocity-turbulence coupling oscillation in segregated SIMPLE + coupled omega.'
        }
      : null
  });

  // =========================================================================
  // 10. M038_ROOT_CAUSE_AND_PATCHES.json (#17)
  // =========================================================================
  const postScalarSha = sha256File('src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts');
  const postSolverSha = sha256File('src/engine/cfd3d/Fvm3DNavierStokesSolver.ts');

  writeJson('M038_ROOT_CAUSE_AND_PATCHES.json', {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso,
    patchesApplied: [
      {
        file: 'src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts',
        preEditSha256: '7caa0f5152f00c262c5bb691fe2a6c7dabd97b8909c2fa4fb62d1911ffb8a9f6',
        postEditSha256: postScalarSha,
        defect: 'Near-wall omega Dirichlet / pinning distance clamped Math.max(d_bc, 1e-5) and omega capped at 1e8, artificially lowering omegaWall by 16x at h1=5e-6 (d_bc=2.5e-6) and inflating cdViscous to 0.009358 (+24%).',
        fix: 'Lowered distance clamp to 1e-8 (diffFlux 1e-9) and raised omega wall cap to 1e12.'
      },
      {
        file: 'src/engine/cfd3d/Fvm3DNavierStokesSolver.ts',
        preEditSha256: '0519767870ddcdd31ce35c3e76c4b3f552d880476aa43f52d65c9dab3e65a6c4',
        postEditSha256: postSolverSha,
        defect: 'lowReOmegaWallFn and lowReOmegaFinalFn duplicated the Math.max(dWall, 1e-5) and 1e8 cap.',
        fix: 'Aligned both closures with 1e-8 distance floor and 1e12 omega cap.'
      }
    ],
    verificationOfPatch: {
      prePatchH1_1e5_lowRe: prePatchDiag ? { cdV: prePatchDiag.cdViscous, wallOmegaRange: prePatchDiag.wallOmegaRange } : null,
      postPatchH1_5e6_lowRe: {
        cdV: casesMap.get('nw_h5e-6_lowRe_post').cdViscous,
        cdTotal: casesMap.get('nw_h5e-6_lowRe_post').cd,
        wallOmegaRange: casesMap.get('nw_h5e-6_lowRe_post').solver.wallOmegaRange
      },
      postPatchH1_5e6_allYplus: {
        cdV: casesMap.get('nw_h5e-6_allYplus_post').cdViscous,
        cdTotal: casesMap.get('nw_h5e-6_allYplus_post').cd,
        wallOmegaRange: casesMap.get('nw_h5e-6_allYplus_post').solver.wallOmegaRange
      },
      outcome: 'WALL_RESOLVED_LOW_RE cdV now agrees with AUTOMATIC_ALL_YPLUS within 0.79% (0.007522 vs 0.007463) at y+Mean=0.64.'
    },
    causalErrorBreakdownRemainingDiscrepancy: [
      {
        factor: 'Blunt TE Base Drag (CLASSIC_OPEN_TE gap=0.00252c)',
        quantifiedImpact: 'At AoA=0 (nx=60), TE base alone adds +13.25 counts (CD_TE=0.001325); sharp TE (gap=2.5e-4c) reduces TE base to +0.61 counts and total CD from 0.011053 to 0.009557.',
        status: 'ACTIVE_GEOMETRIC_DEFICIT'
      },
      {
        factor: 'First-Order Upwind (Frozen Default Scheme)',
        quantifiedImpact: 'FOU triples AoA=0 drag (0.030709 vs LUD 0.011264, +194.5 counts) and 5x-inflates AoA=4.06 drag (0.042175 vs LUD 0.014054).',
        status: 'FROZEN_DEFAULT_SCHEME_BIAS'
      },
      {
        factor: 'High-AoA Non-Base Pressure Drag & Farfield/O-Grid Dissipation (AoA=10.12)',
        quantifiedImpact: 'Even with LUD + TMR BC at nx=60, CD=0.036720 vs Ladson 0.011803 (+249 counts, 3.11x exp), dominated by non-base pressure drag (CD_nonBase=0.02921) while CFL3D/FUN3D SST achieves CD=0.0124.',
        status: 'CRITICAL_NUMERICAL_PHYSICAL_DEFICIT'
      },
      {
        factor: 'Freestream Viscous Drag Overprediction vs Flat Plate / Experiment',
        quantifiedImpact: 'At AoA=0 sharp TE (gap=2.5e-4c, nx=60), CD=0.009557 still exceeds Ladson TM-4074 (0.008077) by +14.8 counts (+18.3%), driven by CDv=0.007761 + CD_nonBaseP=0.001736.',
        status: 'REMAINING_DISCRETIZATION_AND_TURBULENCE_OFFSET'
      },
      {
        factor: 'Solver Unified Mesh Acceptance Contract vs O-Grid Fine h1',
        quantifiedImpact: 'At h1=5e-6 (nx=40), Fvm3DNavierStokesSolver flags LEGACY_HAS_DEGENERATE_CELLS:maxAspectRatio=39999.77 even when AirfoilMeshGenerator passes OGRID_DEFAULT_LIMITS, returning numericalStatus=INVALID under strictSteadyConvergence.',
        status: 'DISCOVERED_PIPELINE_CONTRACT_MISMATCH'
      }
    ]
  });

  // =========================================================================
  // 11. SECP-PHASE4-CFD-M038-RESULTS.json (#1 JSON)
  // =========================================================================
  const verdict = 'PHYSICAL_MODEL_DISCREPANCY_CONFIRMED' as const;
  writeJson('SECP-PHASE4-CFD-M038-RESULTS.json', {
    missionId: 'SECP-PHASE4-CFD-M038',
    timestampIso,
    verdict,
    frozenInvariants,
    explicitMissingInputTokens: {
      experimentalCfData: 'REFERENCE_DATA_UNAVAILABLE',
      experimentalCpAlpha4: 'REFERENCE_DATA_UNAVAILABLE',
      experimentalPressureVsViscousDragSplit: 'REFERENCE_DATA_UNAVAILABLE',
      formalExperimentalUncertaintyBudget: 'UNCERTAINTY_INPUT_MISSING',
      validationAcceptanceCriterion: 'VALIDATION_ACCEPTANCE_CRITERION_UNDEFINED'
    },
    headlineComparisonSummary: {
      aoa0_openTE_nx60: {
        cl: casesMap.get('nx_aoa0_nx60_h5e-5').cl,
        cd: casesMap.get('nx_aoa0_nx60_h5e-5').cd,
        ladsonCdMean: ladson0.cdMean,
        cdErrorPct: ((casesMap.get('nx_aoa0_nx60_h5e-5').cd - ladson0.cdMean!) / ladson0.cdMean!) * 100
      },
      aoa0_sharpTE_g2p5e4_nx60: {
        cl: casesMap.get('te_aoa0_sharp_g2p5e-4_nx60').cl,
        cd: casesMap.get('te_aoa0_sharp_g2p5e-4_nx60').cd,
        ladsonCdMean: ladson0.cdMean,
        cdErrorPct: ((casesMap.get('te_aoa0_sharp_g2p5e-4_nx60').cd - ladson0.cdMean!) / ladson0.cdMean!) * 100
      },
      aoa4p06_openTE_nx60: {
        cl: casesMap.get('polar_aoa4p06_nx60').cl,
        cd: casesMap.get('polar_aoa4p06_nx60').cd,
        ladsonClMean: ladson4.clMean,
        ladsonCdMean: ladson4.cdMean,
        clErrorPct: ((casesMap.get('polar_aoa4p06_nx60').cl - ladson4.clMean!) / ladson4.clMean!) * 100,
        cdErrorPct: ((casesMap.get('polar_aoa4p06_nx60').cd - ladson4.cdMean!) / ladson4.cdMean!) * 100
      },
      aoa10p12_openTE_nx60: {
        cl: casesMap.get('polar_aoa10p12_nx60').cl,
        cd: casesMap.get('polar_aoa10p12_nx60').cd,
        ladsonClMean: ladson10.clMean,
        ladsonCdMean: ladson10.cdMean,
        clErrorPct: ((casesMap.get('polar_aoa10p12_nx60').cl - ladson10.clMean!) / ladson10.clMean!) * 100,
        cdErrorPct: ((casesMap.get('polar_aoa10p12_nx60').cd - ladson10.cdMean!) / ladson10.cdMean!) * 100
      },
      lowReFixVerification_h1_5e6: {
        lowReCdV: casesMap.get('nw_h5e-6_lowRe_post').cdViscous,
        allYplusCdV: casesMap.get('nw_h5e-6_allYplus_post').cdViscous,
        yPlusMean: casesMap.get('nw_h5e-6_lowRe_post').audit.yPlus.mean
      }
    },
    cases: allCases.map(c => ({
      id: c.id,
      group: c.group,
      aoaDeg: c.config.aoa,
      nx: c.config.nx,
      ny: c.config.ny,
      R: c.config.R,
      h1: c.config.h1,
      wallTreatment: c.config.wallTreatment,
      upwindScheme: c.config.upwindScheme,
      useTmrBc: c.config.useTmrBc,
      geometryVariant: c.config.geometryVariant,
      cl: c.cl,
      cd: c.cd,
      cdPressure: c.cdPressure,
      cdTeBasePressure: c.cdTeBasePressure,
      cdNonBasePressure: c.cdNonBasePressure,
      cdViscous: c.cdViscous,
      yPlusMean: c.audit.yPlus.mean,
      terminalState: c.solver.terminalState,
      totalIterations: c.solver.totalIterations
    }))
  });

  // =========================================================================
  // 12. Invoke Standalone Independent Audit -> M038_INDEPENDENT_AUDIT_REPORT.json (#15)
  // =========================================================================
  const auditReport = runM038IndependentAudit(ROOT);
  writeJson('M038_INDEPENDENT_AUDIT_REPORT.json', auditReport);
  console.log(`[M038_CONSOLIDATE] Audit: ${auditReport.summary} verdictMatches=${auditReport.verdictMatches}`);
  if (auditReport.failedChecks > 0 || !auditReport.verdictMatches) {
    console.error(JSON.stringify(auditReport.checks, null, 2));
    process.exit(1);
  }
}

if (process.argv[1] && process.argv[1].endsWith('m038_consolidate_results.ts')) {
  main();
}
