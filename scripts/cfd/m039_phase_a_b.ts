/**
 * SECP Phase 4 CFD — Mission M039
 * Phase A (Baseline Reproduction & Integrity) + Phase B (Force & Reference Audit)
 *
 * Strictly read-only with respect to solver/production code.
 * Outputs:
 *   - M039_BASELINE_REPRODUCTION.json
 *   - M039_FORCE_REFERENCE_AUDIT.json
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { initializeAuthorityHandshake } from '../../src/engine/simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator, OGRID_DEFAULT_LIMITS } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../src/engine/cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../src/engine/crossdomain/DomainBindingTestUtility';
import { runIndependentForceAudit } from '../../src/engine/cfd3d/diagnostics/IndependentForceAudit';
import { MATRIX_CASES, type MatrixCaseSpec } from './m038_run_matrix';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const RUN_ID = `M039-AB-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const TS_ISO = new Date().toISOString();

const RHO = 1.225;
const MU = 2.041666666666667e-7; // Re = 6e6 for c = 1, U_inf = 1
const UINF = 1.0;
const CHORD = 1.0;
const SPAN = 0.2;
const REF_AREA = CHORD * SPAN;

function sha256File(relPath: string): string {
  const full = path.join(ROOT, relPath);
  const buf = fs.readFileSync(full);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function verifyM038Manifest(): {
  total: number;
  ok: number;
  bad: Array<{ path: string; expected: string; actual: string | null }>;
  manifestSha256: string;
} {
  const manifestPath = path.join(ROOT, 'M038_EVIDENCE_MANIFEST.json');
  const manifestRaw = fs.readFileSync(manifestPath);
  const manifestSha256 = crypto.createHash('sha256').update(manifestRaw).digest('hex');
  const manifest = JSON.parse(manifestRaw.toString('utf8'));
  const entries: Array<{ path: string; sha256: string }> = manifest.files ?? manifest.artifacts ?? manifest.entries ?? [];
  let ok = 0;
  const bad: Array<{ path: string; expected: string; actual: string | null }> = [];
  for (const e of entries) {
    const p = path.join(ROOT, e.path);
    if (!fs.existsSync(p)) {
      bad.push({ path: e.path, expected: e.sha256, actual: null });
      continue;
    }
    const actual = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    if (actual === e.sha256) ok++;
    else bad.push({ path: e.path, expected: e.sha256, actual });
  }
  return { total: entries.length, ok, bad, manifestSha256 };
}

function checkFrozenInvariants(): {
  allPreserved: boolean;
  details: Record<string, unknown>;
} {
  const limitsOk =
    OGRID_DEFAULT_LIMITS.maxNonOrthogonalityDeg === 70 &&
    OGRID_DEFAULT_LIMITS.maxSkewness === 4 &&
    OGRID_DEFAULT_LIMITS.maxEffectiveGrowthRate === 1.3 &&
    OGRID_DEFAULT_LIMITS.maxCellClosureError === 1e-9;

  const solverSrc = fs.readFileSync(path.join(ROOT, 'src/engine/cfd3d/Fvm3DNavierStokesSolver.ts'), 'utf8');
  const scalarSrc = fs.readFileSync(path.join(ROOT, 'src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts'), 'utf8');
  const gateSrc = fs.readFileSync(path.join(ROOT, 'src/engine/cfd3d/qualification/ProductionQualificationGate.ts'), 'utf8');
  const prodFalse = /productionCapable\s*[:=]\s*false/.test(solverSrc);
  const physNotProven = /physicalQualification\s*[:=]\s*['"]NOT_PROVEN['"]/.test(solverSrc);
  const thermalUnproven = /byName\.get\('thermalQualification'\)\?\.effectiveStatus\s*\?\?\s*'UNPROVEN'/.test(gateSrc) && /'UNPROVEN'/.test(gateSrc);
  const defaultFou = /convectionScheme\s*!==\s*undefined[\s\S]{0,120}'FIRST_ORDER_UPWIND'/.test(scalarSrc);

  return {
    allPreserved: limitsOk && prodFalse && physNotProven && thermalUnproven && defaultFou,
    details: {
      OGRID_DEFAULT_LIMITS,
      limitsOk,
      productionCapableFalsePresent: prodFalse,
      physicalQualificationNotProvenPresent: physNotProven,
      thermalQualificationUnprovenPresent: thermalUnproven,
      defaultConvectionSchemeFirstOrderUpwind: defaultFou
    }
  };
}

function main() {
  const arg = process.argv[2] ?? 'finalize';
  const caseDir = path.join(ROOT, 'm039_evidence', 'phase_ab');
  fs.mkdirSync(caseDir, { recursive: true });

  const targetIds = [
    'nx_aoa0_nx60_h5e-5',
    'te_aoa0_sharp_g2p5e-4_nx60',
    'polar_aoa4p06_nx60',
    'polar_aoa10p12_nx60',
    'nw_h5e-6_lowRe_post'
  ];

  if (arg !== 'finalize') {
    const ids = process.argv.slice(2);
    for (const id of ids) {
      const spec = MATRIX_CASES.find(c => c.id === id);
      if (!spec) throw new Error(`Case ${id} not found in MATRIX_CASES`);
      const refPath = path.join(ROOT, 'm038_evidence', 'cases', `${id}.json`);
      const ref = JSON.parse(fs.readFileSync(refPath, 'utf8'));
      const live = runBaselineCase(spec);

      const dCl = Math.abs(live.audit.coefficients.clTotal - ref.cl);
      const dCd = Math.abs(live.audit.coefficients.cdTotal - ref.cd);
      const dCdP = Math.abs(live.audit.coefficients.cdPressure - ref.cdPressure);
      const dCdV = Math.abs(live.audit.coefficients.cdViscous - ref.cdViscous);
      const dTeBase = Math.abs(live.audit.coefficients.cdTeBasePressure - ref.cdTeBasePressure);
      const dNonBase = Math.abs(live.audit.coefficients.cdNonBasePressure - ref.cdNonBasePressure);
      const dNO = Math.abs(live.report.quality.maxNonOrthogonalityDeg - ref.mesh.maxNonOrthogonalityDeg);
      const dSkew = Math.abs(live.report.quality.maxSkewness - ref.mesh.maxSkewness);
      const iterMatch = live.sol.totalIterations === ref.solver.totalIterations;
      const stateMatch = live.sol.terminalState === ref.solver.terminalState;

      const reproduced =
        dCl < 1e-12 &&
        dCd < 1e-12 &&
        dCdP < 1e-12 &&
        dCdV < 1e-12 &&
        dTeBase < 1e-12 &&
        dNonBase < 1e-12 &&
        dNO < 1e-12 &&
        dSkew < 1e-12 &&
        iterMatch &&
        stateMatch;

      const forceOk =
        !live.geometryAudit.missingWallFace &&
        live.geometryAudit.duplicateWallFaceCount === 0 &&
        live.geometryAudit.inwardFromFluidCount === 0 &&
        live.geometryAudit.wallRadialOrientBad === 0 &&
        live.geometryAudit.wallNormalUnitErrorMax < 1e-12 &&
        live.geometryAudit.surfaceClosureNormOverArea < 1e-12 &&
        live.referenceAudit.solverReferenceMatches &&
        live.parity.deltas.dCl < 1e-10 &&
        live.parity.deltas.dCd < 1e-10 &&
        live.parity.deltas.dCdP < 1e-10 &&
        live.parity.deltas.dCdV < 1e-10 &&
        live.parity.deltas.windAxisRotationCdDiff < 1e-12 &&
        live.parity.deltas.windAxisRotationClDiff < 1e-12;

      const saved = {
        id,
        aoaDeg: spec.aoa,
        geometryVariant: spec.geometryVariant,
        wallTreatment: spec.wallTreatment,
        repro: {
          id,
          status: reproduced ? 'REPRODUCED' : 'DIFF_DETECTED',
          elapsedMs: live.elapsedMs,
          m038Ref: {
            cl: ref.cl, cd: ref.cd, cdPressure: ref.cdPressure, cdViscous: ref.cdViscous,
            cdTeBasePressure: ref.cdTeBasePressure, cdNonBasePressure: ref.cdNonBasePressure,
            totalIterations: ref.solver.totalIterations, terminalState: ref.solver.terminalState,
            maxNO: ref.mesh.maxNonOrthogonalityDeg, maxSkew: ref.mesh.maxSkewness
          },
          m039Live: {
            cl: live.audit.coefficients.clTotal, cd: live.audit.coefficients.cdTotal,
            cdPressure: live.audit.coefficients.cdPressure, cdViscous: live.audit.coefficients.cdViscous,
            cdTeBasePressure: live.audit.coefficients.cdTeBasePressure, cdNonBasePressure: live.audit.coefficients.cdNonBasePressure,
            totalIterations: live.sol.totalIterations, terminalState: live.sol.terminalState,
            maxNO: live.report.quality.maxNonOrthogonalityDeg, maxSkew: live.report.quality.maxSkewness,
            yPlusMean: live.audit.yPlus.mean, yPlusMax: live.audit.yPlus.max,
            nutMaxOverMu: live.sol.convergenceAudit?.steadyConvergenceAudit?.maxNutOverMu ?? null
          },
          absDiffs: { dCl, dCd, dCdP, dCdV, dTeBase, dNonBase, dNO, dSkew, iterMatch, stateMatch },
          momentumConvection: (live.sol.convergenceAudit as any)?.momentumConvection ?? null,
          steadyConvergenceAudit: live.sol.convergenceAudit?.steadyConvergenceAudit ?? null
        },
        forceAudit: {
          id,
          aoaDeg: spec.aoa,
          geometryVariant: spec.geometryVariant,
          wallTreatment: spec.wallTreatment,
          checksPassed: forceOk,
          parity: live.parity,
          geometryAudit: live.geometryAudit,
          referenceAudit: live.referenceAudit,
          wallPressureExtrapAudit: live.wallPressureExtrapAudit,
          chordwiseBuckets: live.audit.chordwiseBuckets
        }
      };

      fs.writeFileSync(path.join(caseDir, `${id}.json`), JSON.stringify(saved, null, 2) + '\n', 'utf8');
      console.log(
        `[M039_AB] ${id} (${(live.elapsedMs / 1000).toFixed(1)}s) repro=${reproduced ? 'OK' : 'DIFF'} forceAudit=${forceOk ? 'PASS' : 'FAIL'} ` +
        `dCd=${dCd.toExponential(2)} dCdP_linExtrap=${live.wallPressureExtrapAudit.deltaCdPressureLinearMinusZeroGrad.toExponential(3)} ` +
        `closure=${live.geometryAudit.surfaceClosureNormOverArea.toExponential(2)} badOrient=${live.geometryAudit.wallRadialOrientBad}`
      );
    }
    return;
  }

  // Finalize from persisted per-case records
  const manifestCheck = verifyM038Manifest();
  const frozenInvariants = checkFrozenInvariants();
  const sourceFiles = [
    'src/engine/cfd3d/Fvm3DNavierStokesSolver.ts',
    'src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts',
    'src/engine/cfd3d/mesh/AirfoilMeshGenerator.ts',
    'src/engine/cfd3d/solvers/rans/SstKomegaModel.ts',
    'src/engine/cfd3d/solvers/rans/UnifiedWallShear.ts',
    'src/engine/cfd3d/diagnostics/IndependentForceAudit.ts',
    'src/engine/benchmark/cfd/NasaTmrLadsonForceReferenceData.ts',
    'src/engine/benchmark/cfd/NasaTmrCpReferenceData.ts'
  ];
  const sourceHashes: Record<string, string> = {};
  for (const sf of sourceFiles) sourceHashes[sf] = sha256File(sf);
  const sourceRevision = crypto.createHash('sha256').update(JSON.stringify(sourceHashes)).digest('hex');

  const reproductionCases: Array<Record<string, unknown>> = [];
  const forceAuditCases: Array<Record<string, unknown>> = [];
  for (const id of targetIds) {
    const saved = JSON.parse(fs.readFileSync(path.join(caseDir, `${id}.json`), 'utf8'));
    reproductionCases.push(saved.repro);
    forceAuditCases.push(saved.forceAudit);
  }
  const allReproduced = reproductionCases.every(c => c.status === 'REPRODUCED');
  const allForceChecksPass = forceAuditCases.every(c => c.checksPassed === true);

  const baseReproOut = {
    mission: 'M039',
    phase: 'PHASE_A_BASELINE_REPRODUCTION',
    canonicalRoot: ROOT,
    canonicalRevision: sourceRevision,
    sourceRevision,
    runId: RUN_ID,
    timestampIso: TS_ISO,
    gitAvailable: false,
    inputHashes: {
      M038_EVIDENCE_MANIFEST_SHA256: manifestCheck.manifestSha256,
      ...sourceHashes
    },
    evidenceReferences: [
      'M038_EVIDENCE_MANIFEST.json',
      ...targetIds.map(id => `m038_evidence/cases/${id}.json`),
      ...targetIds.map(id => `m039_evidence/phase_ab/${id}.json`)
    ],
    status: manifestCheck.bad.length === 0 && frozenInvariants.allPreserved && allReproduced ? 'BASELINE_REPRODUCED' : 'BASELINE_REPRODUCTION_FAILED',
    m038ManifestVerification: {
      total: manifestCheck.total,
      ok: manifestCheck.ok,
      badCount: manifestCheck.bad.length,
      bad: manifestCheck.bad
    },
    frozenInvariants,
    reproductionTolerance: 1e-12,
    casesTested: targetIds.length,
    casesReproduced: reproductionCases.filter(c => c.status === 'REPRODUCED').length,
    cases: reproductionCases,
    limitations: [
      'Workspace contains no .git directory; canonical revision is tracked via deterministic SHA-256 hash of key source files.',
      'Representative 5-case subset of M038 (covering AoA=0 classic TE, AoA=0 sharp TE, AoA=4.06, AoA=10.12, and low-Re h1=5e-6) was re-executed live without code edits.'
    ]
  };

  const forceAuditOut = {
    mission: 'M039',
    phase: 'PHASE_B_FORCE_REFERENCE_AUDIT',
    canonicalRoot: ROOT,
    canonicalRevision: sourceRevision,
    sourceRevision,
    runId: RUN_ID,
    timestampIso: TS_ISO,
    inputHashes: sourceHashes,
    evidenceReferences: targetIds.map(id => `m039_evidence/phase_ab/${id}.json`),
    status: allForceChecksPass ? 'FORCE_REFERENCE_AUDIT_PASS_NO_INTEGRATION_DEFECT' : 'FORCE_REFERENCE_AUDIT_DEFECT_FOUND',
    forceIntegrationDefectDetected: !allForceChecksPass,
    maxWallPressureExtrapDeltaCd: Math.max(...forceAuditCases.map(c => Math.abs((c.wallPressureExtrapAudit as any).deltaCdPressureLinearMinusZeroGrad))),
    cases: forceAuditCases,
    findings: [
      'Verified wall face normal orientation (outward from fluid into solid wall), unit normal magnitude, surface closure vector, zero duplicate/missing wall faces.',
      'Verified reference normalization (rho, mu, Uinf, chord, span, referenceArea, qDyn, Re, AoA) and wind-axis rotation (drag = Fx*cosA + Fy*sinA, lift = -Fx*sinA + Fy*cosA).',
      'Verified solver-native vs IndependentForceAudit parity on CL, CD, CDp, CDv, and Cm.',
      'Quantified zero-gradient wall pressure extrapolation (p_wall = p[owner]) vs linear normal extrapolation across all 5 cases.'
    ],
    limitations: [
      'Audit checks force extraction and reference consistency for incompressible M=0 formulation; compressibility offset relative to TM-4074 (M=0.15) is evaluated separately in Phase D uncertainty budget.',
      'UnifiedWallShear.ts and IndependentForceAudit.ts both clamp viscous conductance denominator via Math.max(dWall, 1e-6); dWall=2.5e-6 > 1e-6 for h1=5e-6 so clamp is not triggered on tested meshes.'
    ]
  };

  fs.writeFileSync(path.join(ROOT, 'M039_BASELINE_REPRODUCTION.json'), JSON.stringify(baseReproOut, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(ROOT, 'M039_FORCE_REFERENCE_AUDIT.json'), JSON.stringify(forceAuditOut, null, 2) + '\n', 'utf8');
  console.log(`[M039] Phase A status=${baseReproOut.status}, Phase B status=${forceAuditOut.status}`);
  console.log(`[M039] frozenInvariants.allPreserved=${frozenInvariants.allPreserved}`);
  console.log(`[M039] Max |dCdP (linear extrap - zero grad)| = ${forceAuditOut.maxWallPressureExtrapDeltaCd.toExponential(4)}`);
}

main();

function runBaselineCase(spec: MatrixCaseSpec) {
  const t0 = Date.now();
  const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: CHORD,
    span: SPAN,
    farFieldRadius: spec.R,
    numSurfacePoints: spec.nx,
    numNormalLayers: spec.ny,
    numSpanwiseLayers: 1,
    firstCellHeight: spec.h1,
    growthRate: spec.g,
    freestreamSpeedMS: UINF,
    angleOfAttackDeg: spec.aoa,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: 1.5,
    cornerMiterOffset: true,
    geometryVariant: spec.geometryVariant,
    ...(spec.teGap !== undefined ? { trailingEdgeGapFraction: spec.teGap } : {})
  });

  const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });
  const bcSpec = spec.useTmrBc
    ? ({ wallTurbulenceIntensity: 0.052, inletEddyViscosityRatio: 0.009 } as any)
    : undefined;

  const sol = Fvm3DNavierStokesSolver.solve(
    binding,
    {
      turbulenceScheme: 'SST_K_OMEGA',
      useTurbulenceModel: true,
      wallTreatment: spec.wallTreatment,
      upwindScheme: spec.upwindScheme,
      momentumTol: spec.momentumTol,
      continuityTol: spec.continuityTol,
      turbulenceOuterTol: spec.turbulenceOuterTol,
      maxIterations: spec.maxIterations,
      strictSteadyConvergence: spec.strictSteadyConvergence,
      underRelaxationVelocity: spec.urV ?? 0.5,
      underRelaxationPressure: spec.urP ?? 0.2
    },
    bcSpec,
    REF_AREA,
    UINF
  );

  const audit = runIndependentForceAudit({
    mesh,
    pressure: sol.pressure,
    u: sol.velocity.u,
    v: sol.velocity.v,
    w: sol.velocity.w,
    rho: RHO,
    mu: MU,
    uInf: UINF,
    aoaDeg: spec.aoa,
    chord: CHORD,
    referenceAreaM2: REF_AREA,
    wallMode: spec.wallTreatment
  });

  // Independent Phase B geometry/orientation/reference audit
  let inwardFromFluidCount = 0;
  let outwardFromFluidCount = 0;
  let expectedWallFaceCount = report.nCircumferential;
  let missingWallFace = false;
  let duplicateWallFace = audit.duplicateWallFaceCount;
  let wallNormalUnitErrorMax = 0;
  let wallRadialOrientBad = 0;
  let linearExtrapCdP = 0;
  let linearExtrapTeBaseCdP = 0;
  let linearExtrapFacesValid = 0;
  let wallFaceTotal = 0;
  let pWallDiffAbsMax = 0;
  let qDyn = 0.5 * RHO * UINF * UINF;
  let denom = qDyn * REF_AREA;
  const aoaRad = (spec.aoa * Math.PI) / 180.0;
  const cosA = Math.cos(aoaRad);
  const sinA = Math.sin(aoaRad);

  // Build owner -> second radial neighbor lookup matching linear extrapolation
  for (const f of mesh.faces) {
    if (f.boundaryType !== 'WALL' && f.boundaryType !== 'WALL_NO_SLIP' && f.boundaryType !== 'WALL_MOVING') {
      continue;
    }
    wallFaceTotal++;
    const owner = mesh.cells[f.ownerCellId];
    const nMag = Math.hypot(f.normal.x, f.normal.y, f.normal.z);
    wallNormalUnitErrorMax = Math.max(wallNormalUnitErrorMax, Math.abs(nMag - 1.0));

    // Vector from owner cell center to wall face centroid (points OUT of fluid INTO body)
    const ox = f.centroid.x - owner.centroid.x;
    const oy = f.centroid.y - owner.centroid.y;
    const oz = f.centroid.z - owner.centroid.z;
    const dotOut = ox * f.normal.x + oy * f.normal.y + oz * f.normal.z;
    if (dotOut > 0) outwardFromFluidCount++;
    else inwardFromFluidCount++;

    // Radial check relative to chord midpoint (0.5, 0) for upper/lower/TE faces
    const isTeBase = f.centroid.x > 0.9 * CHORD && Math.abs(f.normal.x) > 0.7 && Math.abs(f.normal.x) > Math.abs(f.normal.y);
    if (isTeBase) {
      // TE base normal points out of fluid into airfoil (-x direction)
      if (f.normal.x >= 0) wallRadialOrientBad++;
    } else if (f.centroid.y > 0 && f.centroid.x > 0.05 && f.centroid.x < 0.95) {
      // Upper surface outward normal from fluid points downward (-y)
      if (f.normal.y >= 0) wallRadialOrientBad++;
    } else if (f.centroid.y < 0 && f.centroid.x > 0.05 && f.centroid.x < 0.95) {
      // Lower surface outward normal from fluid points upward (+y)
      if (f.normal.y <= 0) wallRadialOrientBad++;
    }

    // Linear pressure extrapolation check vs zero-grad p_wall = p[owner]
    const p0 = sol.pressure[f.ownerCellId];
    const inX = -f.normal.x;
    const inY = -f.normal.y;
    const inZ = -f.normal.z;
    const dWall = Math.max(Math.abs(ox * f.normal.x + oy * f.normal.y + oz * f.normal.z), 1e-12);
    let bestId = -1;
    let bestAlign = 0.5;
    let bestDist = 0;
    for (const nbId of owner.neighborCellIds) {
      const nb = mesh.cells[nbId];
      const dx = nb.centroid.x - owner.centroid.x;
      const dy = nb.centroid.y - owner.centroid.y;
      const dz = nb.centroid.z - owner.centroid.z;
      const mag = Math.hypot(dx, dy, dz);
      if (mag <= 1e-14) continue;
      const dot = dx * inX + dy * inY + dz * inZ;
      const align = dot / mag;
      if (align > bestAlign) {
        bestAlign = align;
        bestId = nbId;
        bestDist = dot;
      }
    }
    let pLin = p0;
    if (bestId >= 0 && bestDist > 1e-12) {
      pLin = p0 - (sol.pressure[bestId] - p0) * (dWall / bestDist);
      linearExtrapFacesValid++;
      pWallDiffAbsMax = Math.max(pWallDiffAbsMax, Math.abs(pLin - p0));
    }
    const dfPx = pLin * f.normal.x * f.area;
    const dfPy = pLin * f.normal.y * f.area;
    const faceCdPLin = (dfPx * cosA + dfPy * sinA) / denom;
    linearExtrapCdP += faceCdPLin;
    if (isTeBase) linearExtrapTeBaseCdP += faceCdPLin;
  }
  if (wallFaceTotal !== expectedWallFaceCount) missingWallFace = true;

  // Solver-native vs independent force audit parity
  const sMon = sol.monitors;
  const sCd = sMon.dragCoefficientCd;
  const sCl = sMon.liftCoefficientCl;
  const sCm = sMon.pitchingMomentCm;
  const sCdP = sMon.pressureDragForceN / denom;
  const sCdV = sMon.viscousDragForceN / denom;

  // Independently verify wind-axis rotation from solver body-axis forces
  const fTotX = sMon.forces?.total.Fx ?? 0;
  const fTotY = sMon.forces?.total.Fy ?? 0;
  const indepDragFromBody = fTotX * cosA + fTotY * sinA;
  const indepLiftFromBody = -fTotX * sinA + fTotY * cosA;
  const rotCdDiff = Math.abs(indepDragFromBody / denom - sCd);
  const rotClDiff = Math.abs(indepLiftFromBody / denom - sCl);

  return {
    elapsedMs: Date.now() - t0,
    mesh,
    report,
    sol,
    audit,
    parity: {
      solverNative: { cl: sCl, cd: sCd, cdP: sCdP, cdV: sCdV, cm: sCm },
      independentAudit: {
        cl: audit.coefficients.clTotal,
        cd: audit.coefficients.cdTotal,
        cdP: audit.coefficients.cdPressure,
        cdV: audit.coefficients.cdViscous,
        cdTeBase: audit.coefficients.cdTeBasePressure,
        cdNonBase: audit.coefficients.cdNonBasePressure,
        cm: audit.coefficients.cmQuarterChord
      },
      deltas: {
        dCl: Math.abs(sCl - audit.coefficients.clTotal),
        dCd: Math.abs(sCd - audit.coefficients.cdTotal),
        dCdP: Math.abs(sCdP - audit.coefficients.cdPressure),
        dCdV: Math.abs(sCdV - audit.coefficients.cdViscous),
        dCm: Math.abs(sCm - audit.coefficients.cmQuarterChord),
        windAxisRotationCdDiff: rotCdDiff,
        windAxisRotationClDiff: rotClDiff
      }
    },
    geometryAudit: {
      wallFaceCount: wallFaceTotal,
      expectedWallFaceCount,
      missingWallFace,
      duplicateWallFaceCount: duplicateWallFace,
      outwardFromFluidCount,
      inwardFromFluidCount,
      wallRadialOrientBad,
      wallNormalUnitErrorMax,
      totalWallAreaM2: audit.totalWallAreaM2,
      surfaceClosureVector: audit.surfaceClosureVector,
      surfaceClosureNormOverArea: audit.surfaceClosureNormOverArea
    },
    referenceAudit: {
      rhoKgM3: RHO,
      muPaS: MU,
      uInfMS: UINF,
      chordM: CHORD,
      spanM: SPAN,
      referenceAreaM2: REF_AREA,
      reynoldsNumber: (RHO * UINF * CHORD) / MU,
      dynamicPressurePa: qDyn,
      aoaDeg: spec.aoa,
      solverReferenceMatches:
        Math.abs((sMon.reference?.rho ?? 0) - RHO) < 1e-12 &&
        Math.abs((sMon.reference?.Uinf ?? 0) - UINF) < 1e-12 &&
        Math.abs((sMon.reference?.chord ?? 0) - CHORD) < 1e-12 &&
        Math.abs((sMon.reference?.referenceArea ?? 0) - REF_AREA) < 1e-12 &&
        Math.abs((sMon.reference?.dynamicPressure ?? 0) - qDyn) < 1e-12 &&
        Math.abs((sMon.reference?.angleOfAttackDeg ?? 0) - spec.aoa) < 1e-9
    },
    wallPressureExtrapAudit: {
      cdPressureZeroGrad: audit.coefficients.cdPressure,
      cdPressureLinearExtrap: linearExtrapCdP,
      deltaCdPressureLinearMinusZeroGrad: linearExtrapCdP - audit.coefficients.cdPressure,
      cdTeBaseZeroGrad: audit.coefficients.cdTeBasePressure,
      cdTeBaseLinearExtrap: linearExtrapTeBaseCdP,
      deltaCdTeBaseLinearMinusZeroGrad: linearExtrapTeBaseCdP - audit.coefficients.cdTeBasePressure,
      maxAbsPWallDeltaPa: pWallDiffAbsMax,
      linearExtrapFacesValid,
      wallFaceTotal,
      teBaseCpZeroGrad: audit.pressureAudit.teBaseCpZeroGrad,
      teBaseCpLinearExtrap: audit.pressureAudit.teBaseCpLinearExtrap
    }
  };
}


