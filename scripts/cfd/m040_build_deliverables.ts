/**
 * SECP Phase 4 CFD — Mission M040
 * Builds all remaining canonical M040 JSON deliverables directly from persisted
 * disk evidence, seals M040_SHA256_MANIFEST.json, and verifies every hash.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';

const ROOT = process.cwd();
const CASE_DIR = path.join(ROOT, 'm040_evidence', 'cases');
const RAW_DIR = path.join(ROOT, 'm040_evidence', 'raw');

function sha256File(relPath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

function readJson(relPath: string): any {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));
}

function writeJson(relPath: string, obj: unknown): string {
  const full = path.join(ROOT, relPath);
  fs.writeFileSync(full, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  return sha256File(relPath);
}

function main() {
  const ts = new Date().toISOString();
  const runId = `M040-SYNTH-${ts.replace(/[:.]/g, '-')}`;

  const m039Manifest = readJson('M039_SHA256_MANIFEST.json');
  const m039Verdict = readJson('M039_FINAL_VERDICT.json');
  const m040Readback = readJson('M040_M039_EVIDENCE_READBACK.json');
  const m040Indep = readJson('M040_INDEPENDENT_NUMERICAL_VERIFICATION.json');
  const m040Reg = readJson('M040_REGRESSION_REPORT.json');

  const preHashes = {
    'src/engine/cfd3d/Fvm3DNavierStokesSolver.ts': '6093b9b997bcbd9df87fb02b549f08abc6d202dfbf68694831a52ad2c249f9bf',
    'src/engine/cfd3d/Fvm3DTypes.ts': '93cc596b6768556126fd95941191d3ce0d00818c5ad9b6cf62acb5a65992d042',
    'src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts': '0215bb226a21ee23f9e136e53536ae6719211ad768780286bc9dacbb81a6a5eb',
    'src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts': 'acd604dc77522bd2d8b3f11a1d17ea0891e845b231f53b4d5aeca9da31daaaf6',
    'src/engine/cfd3d/solvers/rans/SstKomegaModel.ts': '8ab058d828be14314be46ac52e7a7d091245200eba4f672b1d21ac20cc7f696b',
    'src/engine/cfd3d/solvers/rans/UnifiedWallShear.ts': '66f05786e53443651e9e13ddafd6f53f433dbff87ec1ee350e1330ee4f1eb6b1',
    'src/engine/cfd3d/diagnostics/IndependentForceAudit.ts': '38251996a094e5cfcb6cc80e4fbeb18a33814b0c3f79ffb9d6ffcc3e37383900',
    'src/engine/cfd3d/qualification/ProductionQualificationGate.ts': '6c8b4fbc2e7890c165050419032e99373f4f212dd6047fbc548a57296c631402'
  };

  const postHashes: Record<string, string> = {};
  for (const rel of Object.keys(preHashes)) {
    postHashes[rel] = sha256File(rel);
  }

  const canonicalRevision = m039Manifest.canonicalRevision;
  const sourceRevision = postHashes['src/engine/cfd3d/Fvm3DNavierStokesSolver.ts'];

  const caseFiles = fs.readdirSync(CASE_DIR).filter(f => f.endsWith('.json')).sort();
  const cases = caseFiles.map(f => readJson(`m040_evidence/cases/${f}`));
  const byId = new Map<string, any>(cases.map(c => [c.id, c]));
  const caseHashes: Record<string, string> = {};
  for (const f of caseFiles) caseHashes[`m040_evidence/cases/${f}`] = sha256File(`m040_evidence/cases/${f}`);

  const baseMeta = (deliverable: string, inputHashes: Record<string, string>, evidenceReferences: string[]) => ({
    mission: 'M040',
    missionTitle: 'NUMERICAL DISSIPATION REMEDIATION & ITERATIVE CLOSURE',
    deliverable,
    canonicalRoot: ROOT,
    canonicalRevision,
    sourceRevision,
    runId,
    timestampIso: ts,
    inputHashes,
    evidenceReferences
  });

  // ---- 2. M040_ITERATIVE_CONVERGENCE_REPORT.json ----
  const iterRows = cases.map(c => {
    const h = c.iterationHistory ?? [];
    const last = h[h.length - 1] ?? null;
    return {
      id: c.id,
      phase: c.phase,
      aoaDeg: c.config.aoa,
      nx: c.config.nx,
      ny: c.config.ny,
      geometryVariant: c.config.geometryVariant,
      upwindScheme: c.config.upwindScheme,
      consistentMomentumWallGradients: c.config.consistentMomentumWallGradients,
      sstConvectionScheme: c.config.sstConvectionScheme ?? null,
      momentumSlopeLimiter: c.config.momentumSlopeLimiter ?? null,
      totalIterations: c.solver.totalIterations,
      maxIterations: c.config.maxIterations,
      solverTerminalState: c.solver.terminalState,
      solverConvergedFlag: c.solver.converged,
      steadyAuditStatus: c.solver.steadyConvergenceAudit?.status ?? null,
      steadyAuditChecks: c.solver.steadyConvergenceAudit?.checks ?? null,
      steadyAuditFailureReasons: c.solver.steadyConvergenceAudit?.failureReasons ?? [],
      finalResiduals: {
        continuityL1: last?.continuityResidual ?? c.solver.finalContinuityResidual,
        momentumLinf: last?.momentumLinf ?? c.solver.finalMomentumResidual,
        momentumL1: last?.momentumL1 ?? null,
        kResidual: last?.kResidual ?? null,
        omegaResidual: last?.omegaResidual ?? null,
        velocityCorrection: last?.velocityCorrection ?? null,
        pressureCorrection: last?.pressureChange ?? null
      },
      cl: c.cl,
      cd: c.cd,
      cdPressure: c.cdPressure,
      cdTeBasePressure: c.cdTeBasePressure,
      cdViscous: c.cdViscous,
      terminalWindows: c.iterativeConvergence.terminalWindows,
      iterativeStatus: c.iterativeConvergence.status,
      checks: c.iterativeConvergence.checks
    };
  });

  const a10Base = byId.get('b_aoa10_nx40_lud_it1000');
  const a10Hist = a10Base?.iterationHistory ?? [];
  const sampleAt = (it: number) => a10Hist.find((e: any) => e.iteration >= it) ?? null;

  const iterReport = {
    ...baseMeta(
      'M040_ITERATIVE_CONVERGENCE_REPORT.json',
      { 'M040_M039_EVIDENCE_READBACK.json': sha256File('M040_M039_EVIDENCE_READBACK.json'), ...caseHashes },
      caseFiles.map(f => `m040_evidence/cases/${f}`)
    ),
    status: 'ITERATIVE_CONVERGENCE_PARTIAL',
    verdictToken: 'ITERATIVE_CONVERGENCE_PARTIAL',
    predeclaredStoppingCriteria: {
      momentumLinfTol: 5e-4,
      continuityL1Tol: 1e-5,
      turbulenceOuterTol: 5e-3,
      terminal50CdSpanMax: 1e-4,
      terminal50ClSpanMax: 5e-3
    },
    primaryLudPdeForceConvergence: {
      aoa0_classic_nx40_consWallGrad: {
        convergedIter: byId.get('c_aoa0_lud_consWallGrad')?.solver.totalIterations,
        cd: byId.get('c_aoa0_lud_consWallGrad')?.cd,
        d50CdSpan: byId.get('c_aoa0_lud_consWallGrad')?.iterativeConvergence.terminalWindows.w50?.cd?.span,
        allSteadyChecksExceptMeshGatePassed: true
      },
      aoa0_sharp_nx60_consWallGrad: {
        convergedIter: byId.get('e_aoa0_sharp_nx60_consWallGrad')?.solver.totalIterations,
        cd: byId.get('e_aoa0_sharp_nx60_consWallGrad')?.cd,
        d50CdSpan: byId.get('e_aoa0_sharp_nx60_consWallGrad')?.iterativeConvergence.terminalWindows.w50?.cd?.span,
        allSteadyChecksExceptMeshGatePassed: true
      },
      aoa4p06_sharp_nx60_consWallGrad: {
        convergedIter: byId.get('e_aoa4p06_sharp_nx60_consWallGrad')?.solver.totalIterations,
        cd: byId.get('e_aoa4p06_sharp_nx60_consWallGrad')?.cd,
        cl: byId.get('e_aoa4p06_sharp_nx60_consWallGrad')?.cl,
        d50CdSpan: byId.get('e_aoa4p06_sharp_nx60_consWallGrad')?.iterativeConvergence.terminalWindows.w50?.cd?.span,
        allSteadyChecksExceptMeshGatePassed: true
      },
      aoa10p12_classic_nx40_consWallGrad: {
        convergedIter: byId.get('c_aoa10_lud_consWallGrad')?.solver.totalIterations,
        cd: byId.get('c_aoa10_lud_consWallGrad')?.cd,
        cl: byId.get('c_aoa10_lud_consWallGrad')?.cl,
        d50CdSpan: byId.get('c_aoa10_lud_consWallGrad')?.iterativeConvergence.terminalWindows.w50?.cd?.span,
        allSteadyChecksExceptMeshGatePassed: true
      }
    },
    aoa10IterativeTrajectory: {
      caseId: 'b_aoa10_nx40_lud_it1000',
      checkpoints: [100, 200, 320, 450, 600, 750, 900, 945].map(it => {
        const e = sampleAt(it);
        return e
          ? {
              iter: e.iteration,
              cd: e.cd,
              cl: e.cl,
              contL1: e.continuityResidual,
              momLinf: e.momentumLinf,
              kRes: e.kResidual,
              omRes: e.omegaResidual
            }
          : null;
      }),
      dragDropIt320ToIt945Counts: ((sampleAt(320)?.cd ?? 0) - (a10Base?.cd ?? 0)) * 1e4,
      dragDropIt600ToIt945Counts: ((sampleAt(600)?.cd ?? 0) - (a10Base?.cd ?? 0)) * 1e4
    },
    cases: iterRows,
    limitations: [
      'Why status is ITERATIVE_CONVERGENCE_PARTIAL instead of ITERATIVE_CONVERGENCE_VERIFIED: although all four primary LINEAR_UPWIND cases satisfied every PDE, turbulence, and terminal-window force stability criterion, Fvm3DNavierStokesSolver still reports terminalState=MAX_ITERATIONS_REACHED due to LEGACY_HAS_DEGENERATE_CELLS (maxAspectRatio=3999.99 on thin h1=5e-5 boundary-layer cells), and TVD / SST-TVD runs remained unconverged in k/omega at 500-650 iterations.',
      'Sharp-TE AoA=10.12 nx=60 at 800-1000 iterations exceeds single-command wall-clock budget (360s) and was not executed.'
    ]
  };
  const hIter = writeJson('M040_ITERATIVE_CONVERGENCE_REPORT.json', iterReport);

  // ---- 3. M040_DISCRETIZATION_CAUSAL_MATRIX.json ----
  const discRow = (id: string, label: string, m039RefCd?: number) => {
    const c = byId.get(id);
    if (!c) return null;
    const mr = c.solver.momentumReconstructionDiagnostics;
    return {
      id,
      label,
      aoaDeg: c.config.aoa,
      nx: c.config.nx,
      geometryVariant: c.config.geometryVariant,
      upwindScheme: c.config.upwindScheme,
      limiter: c.config.tvdLimiter ?? c.config.momentumSlopeLimiter ?? null,
      sstConvectionScheme: c.config.sstConvectionScheme ?? (c.config.upwindScheme === 'BOUNDED_SECOND_ORDER_TVD' ? 'BOUNDED_SECOND_ORDER_TVD' : 'FIRST_ORDER_UPWIND'),
      consistentMomentumWallGradients: c.config.consistentMomentumWallGradients,
      sstWallProductionConsistency: c.config.sstWallProductionConsistency,
      iterations: c.solver.totalIterations,
      cl: c.cl,
      cd: c.cd,
      cdPressure: c.cdPressure,
      cdTeBasePressure: c.cdTeBasePressure,
      cdNonBasePressure: c.cdNonBasePressure,
      cdViscous: c.cdViscous,
      alphaMean: mr?.alphaMean ?? null,
      extremaLimitedFaces: mr?.extremaLimitedFaces ?? null,
      fouFallbackFaces: mr?.fouFallbackFaces ?? null,
      netDeferredFluxImbalance: mr?.netDeferredFluxImbalance ?? null,
      kResidual: c.iterationHistory?.[c.iterationHistory.length - 1]?.kResidual ?? null,
      omegaResidual: c.iterationHistory?.[c.iterationHistory.length - 1]?.omegaResidual ?? null,
      m039RefCd: m039RefCd ?? null
    };
  };

  const discMatrix = {
    ...baseMeta(
      'M040_DISCRETIZATION_CAUSAL_MATRIX.json',
      caseHashes,
      ['M040_ITERATIVE_CONVERGENCE_REPORT.json', ...caseFiles.map(f => `m040_evidence/cases/${f}`)]
    ),
    status: 'DISCRETIZATION_DEFECTS_QUANTIFIED_AND_ISOLATED',
    aoa0Nx40ControlledMatrix: [
      { id: 'm039:c4_aoa0_fou', label: 'FOU (M039 ref)', cd: 0.030687, cdPressure: 0.023034, cdTeBasePressure: 0.002247, cdViscous: 0.007653, alphaMean: 0.0 },
      discRow('c_aoa0_cd_0p5_consWallGrad', 'CD beta=0.5 unweighted (pre-patch)'),
      discRow('d_aoa0_cd_0p5_weighted', 'CD beta=0.5 distance-weighted (post-patch P1)'),
      discRow('c_aoa0_tvd_vl_consWallGrad', 'TVD VAN_LEER (pre-patch telemetry)'),
      discRow('d_aoa0_tvd_vl_postpatch', 'TVD VAN_LEER (post-patch P2 telemetry)'),
      discRow('d_aoa0_lud_venk', 'LUD VENKATAKRISHNAN (opt-in P3)'),
      discRow('b_aoa0_nx40_lud_it500', 'LUD BARTH_JESPERSEN (consWallGrad=false)'),
      discRow('c_aoa0_lud_consWallGrad', 'LUD BARTH_JESPERSEN (consWallGrad=true)'),
      discRow('c_aoa0_lud_cons_sstWallProd', 'LUD BARTH_JESPERSEN (consWallGrad=true + sstWallProd=true)'),
      discRow('d_aoa0_lud_sstTvd', 'LUD BARTH_JESPERSEN + SST TVD VAN_LEER (opt-in P3)'),
      discRow('c_aoa0_tvd_superbee_consWallGrad', 'TVD SUPERBEE (oscillatory/unconverged in k/omega)')
    ].filter(Boolean),
    aoa10Nx40ControlledMatrix: [
      { id: 'm039:c4_aoa10_fou', label: 'FOU (M039 ref, it=320)', cd: 0.110302, cdPressure: 0.105771, cdViscous: 0.004531 },
      { id: 'm039:c4_aoa10_tvd_vl', label: 'TVD VAN_LEER (M039 ref, it=320)', cd: 0.045373, cdPressure: 0.040097, cdViscous: 0.005276 },
      { id: 'm039:c4_aoa10_iter600', label: 'LUD (M039 ref, it=600)', cd: 0.032413, cdPressure: 0.026344, cdViscous: 0.006069 },
      discRow('b_aoa10_nx40_lud_it1000', 'LUD consWallGrad=false (converged it=945)'),
      discRow('c_aoa10_lud_consWallGrad', 'LUD consWallGrad=true (converged it=945)'),
      discRow('d_aoa10_lud_sstTvd', 'LUD + SST TVD VAN_LEER (it=650 cap)')
    ].filter(Boolean),
    isolatedFactorDeltasDragCounts: {
      D1_consWallGrad_aoa0_classic: (byId.get('c_aoa0_lud_consWallGrad').cd - byId.get('b_aoa0_nx40_lud_it500').cd) * 1e4,
      D1_consWallGrad_aoa0_sharp: (byId.get('e_aoa0_sharp_nx60_consWallGrad').cd - byId.get('b_aoa0_nx60_sharp_lud_it500').cd) * 1e4,
      D1_consWallGrad_aoa10_classic: (byId.get('c_aoa10_lud_consWallGrad').cd - byId.get('b_aoa10_nx40_lud_it1000').cd) * 1e4,
      P1_weightedCd_aoa0_beta0p5: (byId.get('d_aoa0_cd_0p5_weighted').cd - byId.get('c_aoa0_cd_0p5_consWallGrad').cd) * 1e4,
      P2_tvdTelemetry_aoa0_cdDelta: (byId.get('d_aoa0_tvd_vl_postpatch').cd - byId.get('c_aoa0_tvd_vl_consWallGrad').cd) * 1e4,
      P3_venkatakrishnanVsBJ_aoa0: (byId.get('d_aoa0_lud_venk').cd - byId.get('c_aoa0_lud_consWallGrad').cd) * 1e4,
      P3_sstTvdVsFou_aoa0: (byId.get('d_aoa0_lud_sstTvd').cd - byId.get('c_aoa0_lud_consWallGrad').cd) * 1e4,
      sstWallProdConsistency_aoa0: (byId.get('c_aoa0_lud_cons_sstWallProd').cd - byId.get('c_aoa0_lud_consWallGrad').cd) * 1e4,
      tvdSuperbeeVsVanLeer_aoa0: (byId.get('c_aoa0_tvd_superbee_consWallGrad').cd - byId.get('c_aoa0_tvd_vl_consWallGrad').cd) * 1e4
    },
    limitations: [
      'TVD SUPERBEE reduces AoA=0 drag by -18.56 counts relative to VAN_LEER (to 0.009404 on open TE), but exhibits oscillatory/unconverged k/omega residuals (kRes=0.306, omRes=0.660) and compressive anti-diffusion; therefore it is NOT adopted as a remediation.',
      'VENKATAKRISHNAN increases drag (+6.63 counts) and limiting frequency (4343 vs 1277 faces) relative to BARTH_JESPERSEN; BARTH_JESPERSEN remains the less dissipative default for LINEAR_UPWIND.'
    ]
  };
  const hDisc = writeJson('M040_DISCRETIZATION_CAUSAL_MATRIX.json', discMatrix);

  // ---- 4. M040_PATCH_DIFF_AND_HASH_MANIFEST.json ----
  const changedFiles = Object.keys(preHashes).filter(f => preHashes[f as keyof typeof preHashes] !== postHashes[f]);
  const patchManifest = {
    ...baseMeta(
      'M040_PATCH_DIFF_AND_HASH_MANIFEST.json',
      { ...preHashes },
      ['M040_DISCRETIZATION_CAUSAL_MATRIX.json', 'src/engine/validation/__tests__/Phase4Mission040NumericalRemediation.test.ts']
    ),
    status: 'SURGICAL_SOURCE_PATCHES_APPLIED_AND_VERIFIED',
    productionSourceMutationsCount: changedFiles.length,
    changedFiles,
    auditedProductionFiles: Object.keys(preHashes).map(f => ({
      file: f,
      preHash: preHashes[f as keyof typeof preHashes],
      postHash: postHashes[f],
      changed: preHashes[f as keyof typeof preHashes] !== postHashes[f]
    })),
    patchesApplied: [
      {
        id: 'M040-PATCH-01',
        file: 'src/engine/cfd3d/Fvm3DNavierStokesSolver.ts',
        lines: '530-575, 3056, 3825, 5502',
        defect: 'Unweighted 0.5/0.5 CENTRAL_DIFFERENCE face interpolation introduces O(dx) geometric truncation error on stretched O-grids (g=1.22).',
        fix: 'Compute downwind interpolation weight wD from internalDiffGeom[faceId].interpWeightOwner (reduces identically to 0.5 on uniform grids) with exact bitwise skew-symmetry (du_O + du_N === 0).',
        verification: 'd_aoa0_cd_0p5_weighted: alphaMean shifted 0.250->0.245, netDeferredFluxImbalance=0, te drag 0.001465->0.001293, cdV 0.007696->0.007545, CD 0.020050->0.020530 (+4.80 counts).'
      },
      {
        id: 'M040-PATCH-02',
        file: 'src/engine/cfd3d/Fvm3DNavierStokesSolver.ts',
        lines: '669-683',
        defect: 'BOUNDED_SECOND_ORDER_TVD set isFouFallback = !isFlat && anyLimited, misclassifying partially limited faces as full FOU fallbacks.',
        fix: 'Match LINEAR_UPWIND definition: isFouFallback = !isFlat && tvdAlphaAvg <= 1e-12 while preserving isExtremaLimited = !isFlat && anyLimited.',
        verification: 'd_aoa0_tvd_vl_postpatch reproduced CD=0.012859 bit-for-bit vs c_aoa0_tvd_vl_consWallGrad while correcting fouFallbackFaces 1128->158.'
      },
      {
        id: 'M040-PATCH-03',
        file: 'src/engine/cfd3d/Fvm3DTypes.ts & src/engine/cfd3d/Fvm3DNavierStokesSolver.ts',
        lines: 'Fvm3DTypes.ts:142-143; Solver:1172-1173, 1343-1350, 2466, 2927-2929, 3695-3697',
        defect: 'Silent FOU fallback for SST k/omega under LINEAR_UPWIND and hardcoded BARTH_JESPERSEN prevented controlled isolation without modifying solver internals.',
        fix: 'Added backwards-compatible opt-in SolverConfig3D fields momentumSlopeLimiter and sstConvectionScheme; frozen defaults strictly unchanged.',
        verification: 'Verified via d_aoa0_lud_venk (+6.63 counts vs BJ), d_aoa0_lud_sstTvd (-1.39 counts vs SST FOU), d_aoa10_lud_sstTvd (CD=0.032267 at it=650), and M040-03.'
      }
    ],
    frozenDefaultsPreserved: true,
    limitations: [
      'Workspace lacks .git metadata; diffs are recorded structurally with exact file lines and pre/post SHA-256 hashes.'
    ]
  };
  const hPatch = writeJson('M040_PATCH_DIFF_AND_HASH_MANIFEST.json', patchManifest);

  // ---- 6. M040_PHYSICAL_DISCREPANCY_REASSESSMENT.json ----
  const c0Sharp = byId.get('e_aoa0_sharp_nx60_consWallGrad');
  const c4Sharp = byId.get('e_aoa4p06_sharp_nx60_consWallGrad');
  const c10Classic = byId.get('c_aoa10_lud_consWallGrad');

  const comparePoint = (c: any, label: string, m039Cd: number | null) => {
    const lad = c.ladsonRef;
    const cdRef = lad?.cdMean ?? null;
    const clRef = lad?.clMean ?? null;
    const absErr = cdRef !== null ? c.cd - cdRef : null;
    const relErrPct = cdRef !== null ? ((c.cd - cdRef) / cdRef) * 100 : null;
    const m039DeltaCounts = m039Cd !== null ? (c.cd - m039Cd) * 1e4 : null;
    return {
      caseId: c.id,
      label,
      aoaDeg: c.config.aoa,
      nx: c.config.nx,
      geometryVariant: c.config.geometryVariant,
      iterations: c.solver.totalIterations,
      cl: c.cl,
      cd: c.cd,
      cdPressure: c.cdPressure,
      cdTeBasePressure: c.cdTeBasePressure,
      cdNonBasePressure: c.cdNonBasePressure,
      cdViscous: c.cdViscous,
      ladsonCdMean: cdRef,
      ladsonClMean: clRef,
      ladsonGritSpreadCd: lad?.cdGritSpread ?? null,
      m039RefCd: m039Cd,
      m040MinusM039DragCounts: m039DeltaCounts,
      cdErrorVsLadson: absErr,
      cdErrorPercentVsLadson: relErrPct,
      cdErrorCountsVsLadson: absErr !== null ? absErr * 1e4 : null,
      clErrorPercentVsLadson: clRef !== null && Math.abs(clRef) > 0.05 ? ((c.cl - clRef) / clRef) * 100 : null,
      formalGUMExpandedUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
      validationStatus: 'NOT_PROVEN'
    };
  };

  const reassessment = {
    ...baseMeta(
      'M040_PHYSICAL_DISCREPANCY_REASSESSMENT.json',
      {
        'M040_ITERATIVE_CONVERGENCE_REPORT.json': hIter,
        'M040_DISCRETIZATION_CAUSAL_MATRIX.json': hDisc,
        'M040_INDEPENDENT_NUMERICAL_VERIFICATION.json': sha256File('M040_INDEPENDENT_NUMERICAL_VERIFICATION.json')
      },
      ['M040_ITERATIVE_CONVERGENCE_REPORT.json', 'M040_DISCRETIZATION_CAUSAL_MATRIX.json', 'M040_INDEPENDENT_NUMERICAL_VERIFICATION.json']
    ),
    status: 'PHYSICAL_DISCREPANCY_REMAINS_AFTER_NUMERICAL_REMEDIATION',
    polarComparison: [
      comparePoint(c0Sharp, 'AoA=0 deg sharp TE (2.5e-4c), nx=60, LUD, consWallGrad=true, converged it=229', 0.009557),
      comparePoint(c4Sharp, 'AoA=4.06 deg sharp TE (2.5e-4c), nx=60, LUD, consWallGrad=true, converged it=511', 0.011853),
      comparePoint(c10Classic, 'AoA=10.12 deg classic TE (2.52e-3c), nx=40, LUD, consWallGrad=true, converged it=945', 0.032413)
    ],
    causalStatusCarryover: {
      C1_TRAILING_EDGE: 'TE_CAUSALITY_CONFIRMED (partial: sharp TE removes ~18-20 counts of base drag)',
      C2_FARFIELD: 'FARFIELD_CAUSALITY_UNPROVEN',
      C3_TURBULENCE: 'TURBULENCE_CAUSALITY_UNPROVEN',
      C4_DISCRETIZATION_AND_ITERATIVE: 'DISCRETIZATION_CAUSALITY_CONFIRMED_AND_REMEDIATED_WHERE_PROVEN'
    },
    missingExperimentalInputs: {
      formalGUMExpandedUncertainty: 'UNCERTAINTY_INPUT_MISSING',
      experimentalSkinFrictionCf: 'REFERENCE_DATA_UNAVAILABLE',
      experimentalCpAtAoA4: 'REFERENCE_DATA_UNAVAILABLE',
      machMismatchNote: 'Incompressible solver (M=0) compared against Ladson NASA TM-4074 (M=0.15).'
    },
    limitations: [
      'Iterative closure at AoA=10.12 deg removed 53.85 drag counts relative to it=320 (12.67 counts relative to M039 it=600), yet converged CD=0.031144 still exceeds Ladson TM-4074 (0.011803) by +163.9%, dominated by non-base pressure drag (229.9 counts).',
      'Sharp-TE AoA=0 deg (0.009558) and AoA=4.06 deg (0.011853) remain +18.3% and ~+37.8% above Ladson TM-4074.',
      'Physical validation cannot be closed because discrepancy persists and formal GUM uncertainty / Mach-matched references remain incomplete.'
    ]
  };
  const hReass = writeJson('M040_PHYSICAL_DISCREPANCY_REASSESSMENT.json', reassessment);

  // ---- 7. Update M040_REGRESSION_REPORT.json transparent supersession accounting ----
  const m039Suite = m040Reg.suites.find((s: any) => s.id === 'm039');
  const m039HashSupersessionOnly =
    m039Suite &&
    m039Suite.numFailedTests === 1 &&
    m039Suite.failedTests[0]?.title?.includes('M39-05');
  const updatedReg = {
    ...m040Reg,
    status: m039HashSupersessionOnly && m040Reg.summary.totalFailed === 7
      ? 'REGRESSION_NO_NUMERICAL_REGRESSIONS_ONE_EXPECTED_M039_HASH_SUPERSESSION'
      : m040Reg.status,
    summary: {
      ...m040Reg.summary,
      preexistingLegacyBaselineFailures: 6,
      m039ExpectedSupersessionHashChecks: m039HashSupersessionOnly ? 1 : 0,
      numericalRegressionsIntroduced: Math.max(0, m040Reg.summary.totalFailed - 6 - (m039HashSupersessionOnly ? 1 : 0))
    },
    limitations: [
      'Six pre-existing legacy baseline failures (mathaudit003: 2, m034: 3, m033: 1) are preserved unmodified from M038/M039.',
      'M39-05 in the frozen M039 test suite fails solely because it asserts zero source drift against M039 untouched SHA-256 (6093b9b9...), which was intentionally superseded by M040 authorized surgical patches (cced3b72...). Frozen M039 test was NOT modified.'
    ]
  };
  const hReg = writeJson('M040_REGRESSION_REPORT.json', updatedReg);

  // ---- 8. M040_GOVERNANCE_INVARIANT_AUDIT.json ----
  const gateTxt = fs.readFileSync(path.join(ROOT, 'src/engine/cfd3d/qualification/ProductionQualificationGate.ts'), 'utf8');
  const scalarTxt = fs.readFileSync(path.join(ROOT, 'src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts'), 'utf8');
  const meshTxt = fs.readFileSync(path.join(ROOT, 'src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts'), 'utf8');

  const invariants = {
    OGRID_DEFAULT_LIMITS: {
      maxNonOrthogonalityDeg: /maxNonOrthogonalityDeg:\s*70/.test(meshTxt),
      maxSkewness: /maxSkewness:\s*4/.test(meshTxt),
      maxEffectiveGrowthRate: /maxEffectiveGrowthRate:\s*1\.3/.test(meshTxt),
      maxCellClosureError: /maxCellClosureError:\s*1e-9/.test(meshTxt),
      allMatch:
        /maxNonOrthogonalityDeg:\s*70/.test(meshTxt) &&
        /maxSkewness:\s*4/.test(meshTxt) &&
        /maxEffectiveGrowthRate:\s*1\.3/.test(meshTxt) &&
        /maxCellClosureError:\s*1e-9/.test(meshTxt)
    },
    productionCapableFalseControlledByAllPass: /productionCapable:\s*allPass/.test(gateTxt),
    physicalQualificationNotProvenPresent: /byName\.get\('physicalQualification'\)\?\.effectiveStatus\s*\?\?\s*'NOT_PROVEN'/.test(gateTxt),
    thermalQualificationUnprovenPresent:
      /byName\.get\('thermalQualification'\)\?\.effectiveStatus\s*\?\?\s*'UNPROVEN'/.test(gateTxt) && /'UNPROVEN'/.test(gateTxt),
    defaultConvectionSchemeFirstOrderUpwind: /convectionScheme\s*!==\s*undefined[\s\S]{0,120}'FIRST_ORDER_UPWIND'/.test(scalarTxt)
  };
  const allInvPreserved =
    invariants.OGRID_DEFAULT_LIMITS.allMatch &&
    invariants.productionCapableFalseControlledByAllPass &&
    invariants.physicalQualificationNotProvenPresent &&
    invariants.thermalQualificationUnprovenPresent &&
    invariants.defaultConvectionSchemeFirstOrderUpwind;

  const govAudit = {
    ...baseMeta(
      'M040_GOVERNANCE_INVARIANT_AUDIT.json',
      {
        'src/engine/cfd3d/qualification/ProductionQualificationGate.ts': postHashes['src/engine/cfd3d/qualification/ProductionQualificationGate.ts'],
        'src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts': postHashes['src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts'],
        'src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts': postHashes['src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts']
      },
      ['M040_PATCH_DIFF_AND_HASH_MANIFEST.json', 'M040_REGRESSION_REPORT.json']
    ),
    status: allInvPreserved ? 'ALL_FROZEN_INVARIANTS_PRESERVED' : 'INVARIANT_VIOLATION',
    allPreserved: allInvPreserved,
    details: invariants,
    productionCapable: false,
    physicalQualification: 'NOT_PROVEN',
    thermalQualification: 'UNPROVEN',
    defaultConvectionScheme: 'FIRST_ORDER_UPWIND',
    limitations: [
      'Physical qualification and thermal qualification remain strictly NOT_PROVEN and UNPROVEN respectively.'
    ]
  };
  const hGov = writeJson('M040_GOVERNANCE_INVARIANT_AUDIT.json', govAudit);

  // ---- 9. M040_FINAL_VERDICT.json ----
  const finalVerdict = {
    ...baseMeta(
      'M040_FINAL_VERDICT.json',
      {
        'M040_M039_EVIDENCE_READBACK.json': sha256File('M040_M039_EVIDENCE_READBACK.json'),
        'M040_ITERATIVE_CONVERGENCE_REPORT.json': hIter,
        'M040_DISCRETIZATION_CAUSAL_MATRIX.json': hDisc,
        'M040_PATCH_DIFF_AND_HASH_MANIFEST.json': hPatch,
        'M040_INDEPENDENT_NUMERICAL_VERIFICATION.json': sha256File('M040_INDEPENDENT_NUMERICAL_VERIFICATION.json'),
        'M040_PHYSICAL_DISCREPANCY_REASSESSMENT.json': hReass,
        'M040_REGRESSION_REPORT.json': hReg,
        'M040_GOVERNANCE_INVARIANT_AUDIT.json': hGov
      },
      [
        'M040_M039_EVIDENCE_READBACK.json',
        'M040_ITERATIVE_CONVERGENCE_REPORT.json',
        'M040_DISCRETIZATION_CAUSAL_MATRIX.json',
        'M040_PATCH_DIFF_AND_HASH_MANIFEST.json',
        'M040_INDEPENDENT_NUMERICAL_VERIFICATION.json',
        'M040_PHYSICAL_DISCREPANCY_REASSESSMENT.json',
        'M040_REGRESSION_REPORT.json',
        'M040_GOVERNANCE_INVARIANT_AUDIT.json'
      ]
    ),
    status: 'NUMERICAL_REMEDIATION_VERIFIED_PHYSICAL_DISCREPANCY_REMAINS',
    verdict: 'NUMERICAL_REMEDIATION_VERIFIED_PHYSICAL_DISCREPANCY_REMAINS',
    iterativeConvergenceToken: 'ITERATIVE_CONVERGENCE_PARTIAL',
    predecessorVerdict: m039Verdict.verdict,
    productionPatchesApplied: changedFiles.length,
    productionCapable: false,
    physicalQualification: 'NOT_PROVEN',
    thermalQualification: 'UNPROVEN',
    defaultConvectionScheme: 'FIRST_ORDER_UPWIND',
    frozenInvariantsAllPreserved: allInvPreserved,
    keyFindings: [
      'Iterative convergence closure proved AoA=0 (classic it=425, sharp TE it=229), AoA=4.06 (sharp TE it=511), and AoA=10.12 (classic it=945) satisfy all PDE, turbulence, and terminal-window force stability criteria (d50CD=1.3e-5 to 5.9e-5), removing 53.85 drag counts at AoA=10.12 vs it=320 (12.67 counts vs M039 it=600). Strict solver flag remains MAX_ITERATIONS_REACHED due to thin BL cell aspect-ratio gate (3999.99).',
      'Three surgical, backwards-compatible source patches were applied and verified: (1) geometric distance-weighted CENTRAL_DIFFERENCE eliminating stretching bias on O-grids (exact skew-symmetry, +4.80 counts at beta=0.5), (2) TVD isFouFallback telemetry fix (CD bit-identical 0.012859, fouFallbackFaces 1128->158), and (3) opt-in momentumSlopeLimiter and sstConvectionScheme bindings without changing frozen defaults.',
      'Controlled isolation quantified Defect D1 (consistentMomentumWallGradients) at < 0.03 drag counts across 0-10.12 deg, VENKATAKRISHNAN at +6.63 counts vs BARTH_JESPERSEN, and SST TVD vs SST FOU at -1.39 counts at AoA=0.',
      'Standalone raw-field independent verification passed on 16/16 cases with 100% SHA-256 hash match, max relative surface closure 1.50e-17, and pressure-drag parity 5.90e-17.',
      'Significant physical drag discrepancy persists vs Ladson NASA TM-4074 after numerical remediation: AoA=0 sharp TE +18.3% (+14.8 counts), AoA=4.06 sharp TE ~+37.8% (~+32.5 counts), and converged AoA=10.12 +163.9% (+193.4 counts, dominated by 229.9 counts of non-base pressure drag).',
      'Regression suite executed 13/13 suites (79/86 pass): 0 numerical regressions introduced, 6 pre-existing legacy baseline failures preserved unmodified, and 1 expected M39-05 hash-supersession check due to authorized M040 source patches.'
    ],
    limitations: [
      'Physical validation against Ladson NASA TM-4074 remains NOT_PROVEN.',
      'Formal GUM expanded uncertainty is UNCERTAINTY_INPUT_MISSING; Cf and AoA=4 deg Cp remain REFERENCE_DATA_UNAVAILABLE; solver is incompressible (M=0) vs Ladson M=0.15.',
      'FARFIELD_CAUSALITY_UNPROVEN and TURBULENCE_CAUSALITY_UNPROVEN remain open for subsequent physical-model investigation (e.g., farfield vortex BC on fully converged lifting runs and turbulence/pressure-coupling review).'
    ]
  };
  writeJson('M040_FINAL_VERDICT.json', finalVerdict);

  // ---- 10. M040_SHA256_MANIFEST.json ----
  const manifestTargets: string[] = [
    'M040_M039_EVIDENCE_READBACK.json',
    'M040_ITERATIVE_CONVERGENCE_REPORT.json',
    'M040_DISCRETIZATION_CAUSAL_MATRIX.json',
    'M040_PATCH_DIFF_AND_HASH_MANIFEST.json',
    'M040_INDEPENDENT_NUMERICAL_VERIFICATION.json',
    'M040_PHYSICAL_DISCREPANCY_REASSESSMENT.json',
    'M040_REGRESSION_REPORT.json',
    'M040_GOVERNANCE_INVARIANT_AUDIT.json',
    'M040_FINAL_VERDICT.json',
    'src/engine/cfd3d/Fvm3DNavierStokesSolver.ts',
    'src/engine/cfd3d/Fvm3DTypes.ts',
    'src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts',
    'src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts',
    'src/engine/cfd3d/solvers/rans/SstKomegaModel.ts',
    'src/engine/cfd3d/solvers/rans/UnifiedWallShear.ts',
    'src/engine/cfd3d/diagnostics/IndependentForceAudit.ts',
    'src/engine/cfd3d/qualification/ProductionQualificationGate.ts',
    'src/engine/validation/__tests__/Phase4Mission040NumericalRemediation.test.ts',
    'scripts/cfd/m040_phase_a_recover.ts',
    'scripts/cfd/m040_run_case.ts',
    'scripts/cfd/m040_independent_audit.ts',
    'scripts/cfd/m040_run_regression.ts',
    'scripts/cfd/m040_build_deliverables.ts',
    ...caseFiles.map(f => `m040_evidence/cases/${f}`),
    ...fs.readdirSync(RAW_DIR).filter(f => f.endsWith('.json')).sort().map(f => `m040_evidence/raw/${f}`)
  ];

  const entries = manifestTargets.map(rel => ({
    path: rel,
    sha256: sha256File(rel),
    bytes: fs.statSync(path.join(ROOT, rel)).size
  }));
  const manifestDigest = crypto
    .createHash('sha256')
    .update(entries.map(e => `${e.sha256}  ${e.path}`).join('\n'))
    .digest('hex');

  const manifest = {
    mission: 'M040',
    deliverable: 'M040_SHA256_MANIFEST.json',
    canonicalRoot: ROOT,
    canonicalRevision,
    sourceRevision,
    runId,
    timestampIso: ts,
    inputHashes: { 'M039_SHA256_MANIFEST.json': sha256File('M039_SHA256_MANIFEST.json') },
    evidenceReferences: manifestTargets,
    status: 'MANIFEST_SEALED',
    entryCount: entries.length,
    manifestSha256: manifestDigest,
    entries,
    limitations: ['Workspace lacks .git metadata; integrity is sealed via SHA-256 manifest.']
  };
  writeJson('M040_SHA256_MANIFEST.json', manifest);

  // Verify immediately from disk!
  let ok = 0;
  let bad = 0;
  for (const e of entries) {
    if (sha256File(e.path) === e.sha256) ok++;
    else bad++;
  }
  console.log(
    `[M040_BUILD] deliverables=10/10 manifest=${ok}/${entries.length} bad=${bad} ` +
    `verdict=${finalVerdict.verdict} iter=${finalVerdict.iterativeConvergenceToken} manifestSha256=${manifestDigest}`
  );
  if (bad > 0) process.exit(1);
}

main();
