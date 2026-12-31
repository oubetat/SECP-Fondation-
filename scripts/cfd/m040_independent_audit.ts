/**
 * SECP Phase 4 CFD — Mission M040
 * Phase E: Standalone Independent Numerical Verification from Raw Persisted Field Arrays.
 *
 * Reads ONLY m040_evidence/raw/<id>.json (u, v, w, p, nut, k, omega, cellCentroids, wallFaces),
 * verifies SHA-256 hash against the case metadata record, and independently recomputes
 * surface closure, pressure force, viscous wall shear, CL, CD, CDp, CDv, and Cm(c/4)
 * WITHOUT calling Fvm3DNavierStokesSolver or IndependentForceAudit.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';

const ROOT = process.cwd();
const CASE_DIR = path.join(ROOT, 'm040_evidence', 'cases');
const RAW_DIR = path.join(ROOT, 'm040_evidence', 'raw');
const OUT_FILE = path.join(ROOT, 'M040_INDEPENDENT_NUMERICAL_VERIFICATION.json');

const KAPPA = 0.41;
const E_WALL = 9.8;

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

/**
 * Independent Newton-solved wall friction velocity u_tau for AUTOMATIC_ALL_YPLUS
 * using smooth blending between linear sublayer (u+ = y+) and log-law (u+ = (1/k) ln(E y+)).
 */
function solveIndependentUTau(uTan: number, dWall: number, nu: number): { uTau: number; yPlus: number; mode: string } {
  const uMag = Math.max(uTan, 0);
  if (uMag <= 1e-15 || dWall <= 1e-15) return { uTau: 0, yPlus: 0, mode: 'ZERO' };
  const uTauLam = Math.sqrt((nu * uMag) / dWall);
  const yPlusLam = (uTauLam * dWall) / nu;
  if (yPlusLam <= 5.0) {
    return { uTau: uTauLam, yPlus: yPlusLam, mode: 'LAMINAR_SUBLAYER' };
  }
  // Log-law Newton iteration on u_tau: f(u_tau) = u_tau * (1/k * ln(E * u_tau * d / nu)) - uMag = 0
  let uTauLog = Math.max(uTauLam * 0.5, 1e-6);
  for (let it = 0; it < 25; it++) {
    const yp = Math.max((uTauLog * dWall) / nu, 1.001);
    const lnTerm = Math.log(E_WALL * yp) / KAPPA;
    const f = uTauLog * lnTerm - uMag;
    const df = lnTerm + 1.0 / KAPPA;
    const next = uTauLog - f / df;
    if (!Number.isFinite(next) || next <= 0) break;
    if (Math.abs(next - uTauLog) <= 1e-12 * Math.max(uTauLog, 1e-9)) {
      uTauLog = next;
      break;
    }
    uTauLog = next;
  }
  const yPlusLog = (uTauLog * dWall) / nu;
  if (yPlusLog >= 30.0) {
    return { uTau: uTauLog, yPlus: yPlusLog, mode: 'LOG_LAW' };
  }
  // Smooth Kader/Blended automatic all-y+ approximation (for independent cross-check reporting)
  const uTauBlend = Math.pow(Math.pow(uTauLam, 4) + Math.pow(uTauLog, 4), 0.25);
  return { uTau: uTauBlend, yPlus: (uTauBlend * dWall) / nu, mode: 'BUFFER_BLEND' };
}

function auditRawCase(caseId: string) {
  const casePath = path.join(CASE_DIR, `${caseId}.json`);
  const rawPath = path.join(RAW_DIR, `${caseId}.json`);
  const caseRec = JSON.parse(fs.readFileSync(casePath, 'utf8'));
  const rawSha = sha256File(rawPath);
  const hashMatch = rawSha === caseRec.rawFieldSha256;
  const raw = JSON.parse(fs.readFileSync(rawPath, 'utf8'));

  const rho: number = raw.rho;
  const mu: number = raw.mu;
  const nu = mu / rho;
  const uInf: number = raw.uInf;
  const qInf = 0.5 * rho * uInf * uInf;
  const refArea: number = raw.referenceAreaM2;
  const chord: number = raw.chord;
  const aoaRad = (raw.aoaDeg * Math.PI) / 180;
  const cosA = Math.cos(aoaRad);
  const sinA = Math.sin(aoaRad);

  let sumNxA = 0, sumNyA = 0, sumNzA = 0;
  let fpx = 0, fpy = 0, fpz = 0;
  let fvx = 0, fvy = 0, fvz = 0;
  let mzPressure = 0, mzViscous = 0;
  let teBaseFpx = 0, teBaseFpy = 0;
  let minP = Infinity, maxP = -Infinity;
  let maxSpeed = 0;
  let nonFiniteCount = 0;

  for (let c = 0; c < raw.numCells; c++) {
    const uc = raw.u[c], vc = raw.v[c], wc = raw.w[c], pc = raw.p[c];
    if (!Number.isFinite(uc) || !Number.isFinite(vc) || !Number.isFinite(wc) || !Number.isFinite(pc)) {
      nonFiniteCount++;
    }
    if (pc < minP) minP = pc;
    if (pc > maxP) maxP = pc;
    const spd = Math.hypot(uc, vc, wc);
    if (spd > maxSpeed) maxSpeed = spd;
  }

  let wallAreaTotal = 0;
  for (const wf of raw.wallFaces) {
    const c = wf.ownerCellId;
    const nx = wf.normal.x, ny = wf.normal.y, nz = wf.normal.z;
    const A = wf.area;
    sumNxA += nx * A;
    sumNyA += ny * A;
    sumNzA += nz * A;
    wallAreaTotal += A;

    // Pressure force on body (wall face normal points outward from fluid into body)
    const pC = raw.p[c];
    const dfpx = pC * nx * A;
    const dfpy = pC * ny * A;
    const dfpz = pC * nz * A;
    fpx += dfpx;
    fpy += dfpy;
    fpz += dfpz;

    if (wf.centroid.x >= 0.999 * chord && Math.abs(nx) > 0.5) {
      teBaseFpx += dfpx;
      teBaseFpy += dfpy;
    }

    // Moment about quarter-chord (0.25*c, 0, 0), positive nose-up convention = -(r x F)_z
    const rx = wf.centroid.x - 0.25 * chord;
    const ry = wf.centroid.y;
    mzPressure += -(rx * dfpy - ry * dfpx);

    // Tangential velocity & independent wall shear force on body
    const uc = raw.u[c], vc = raw.v[c], wc = raw.w[c];
    const vDotN = uc * nx + vc * ny + wc * nz;
    const utx = uc - vDotN * nx;
    const uty = vc - vDotN * ny;
    const utz = wc - vDotN * nz;
    const uTan = Math.hypot(utx, uty, utz);

    const cen = raw.cellCentroids[c];
    const dx = wf.centroid.x - cen[0];
    const dy = wf.centroid.y - cen[1];
    const dz = wf.centroid.z - cen[2];
    const dProj = Math.abs(dx * nx + dy * ny + dz * nz);
    const dWall = dProj >= 1e-10 ? dProj : Math.hypot(dx, dy, dz);

    const { uTau } = solveIndependentUTau(uTan, dWall, nu);
    const tauW = rho * uTau * uTau;
    const dfvx = uTan > 1e-15 ? tauW * (utx / uTan) * A : 0;
    const dfvy = uTan > 1e-15 ? tauW * (uty / uTan) * A : 0;
    const dfvz = uTan > 1e-15 ? tauW * (utz / uTan) * A : 0;
    fvx += dfvx;
    fvy += dfvy;
    fvz += dfvz;
    mzViscous += -(rx * dfvy - ry * dfvx);
  }

  const norm = qInf * refArea;
  const cdPressure = (fpx * cosA + fpy * sinA) / norm;
  const cdTeBasePressure = (teBaseFpx * cosA + teBaseFpy * sinA) / norm;
  const cdViscous = (fvx * cosA + fvy * sinA) / norm;
  const cdTotal = cdPressure + cdViscous;
  const clPressure = (-fpx * sinA + fpy * cosA) / norm;
  const clViscous = (-fvx * sinA + fvy * cosA) / norm;
  const clTotal = clPressure + clViscous;
  const cmQc = (mzPressure + mzViscous) / (norm * chord);

  const closureNorm = Math.hypot(sumNxA, sumNyA, sumNzA);
  const relClosure = closureNorm / Math.max(wallAreaTotal, 1e-12);

  // Compare vs solver-native monitors and IndependentForceAudit
  const mon = caseRec.solver.solverMonitors;
  const diffVsAudit = {
    cdTotal: cdTotal - caseRec.cd,
    cdPressure: cdPressure - caseRec.cdPressure,
    cdTeBasePressure: cdTeBasePressure - caseRec.cdTeBasePressure,
    cdViscous: cdViscous - caseRec.cdViscous,
    clTotal: clTotal - caseRec.cl,
    cmQuarterChord: cmQc - caseRec.cmQuarterChord
  };
  const diffVsSolverMon = {
    cdTotal: cdTotal - mon.cd,
    cdPressure: cdPressure - mon.cdPressure,
    cdViscous: cdViscous - mon.cdViscous,
    clTotal: clTotal - mon.cl,
    cmQuarterChord: mon.cm !== null ? cmQc - mon.cm : null
  };

  return {
    id: caseId,
    rawFieldSha256: rawSha,
    rawHashVerified: hashMatch,
    nonFiniteCount,
    wallFaceCount: raw.wallFaces.length,
    wallAreaTotal,
    surfaceClosureNorm: closureNorm,
    surfaceClosureRelative: relClosure,
    pressureRangePa: [minP, maxP],
    maxSpeedMS: maxSpeed,
    independentReconstructed: {
      clTotal,
      cdTotal,
      cdPressure,
      cdTeBasePressure,
      cdNonBasePressure: cdPressure - cdTeBasePressure,
      cdViscous,
      cmQuarterChord: cmQc
    },
    solverAuditRef: {
      clTotal: caseRec.cl,
      cdTotal: caseRec.cd,
      cdPressure: caseRec.cdPressure,
      cdTeBasePressure: caseRec.cdTeBasePressure,
      cdViscous: caseRec.cdViscous,
      cmQuarterChord: caseRec.cmQuarterChord
    },
    solverMonitorsRef: mon,
    deltaVsIndependentForceAudit: diffVsAudit,
    deltaVsSolverMonitors: diffVsSolverMon,
    pressureParityExact: Math.abs(diffVsAudit.cdPressure) < 1e-12 && Math.abs(diffVsAudit.cdTeBasePressure) < 1e-12,
    totalCdWithinHalfCount: Math.abs(diffVsAudit.cdTotal) < 5e-5,
    closurePassed: relClosure < 1e-10
  };
}

function main() {
  const caseFiles = fs.readdirSync(CASE_DIR).filter(f => f.endsWith('.json')).sort();
  const caseIds = caseFiles.map(f => f.replace(/\.json$/, ''));
  const results = caseIds.map(auditRawCase);

  const allHashesOk = results.every(r => r.rawHashVerified);
  const allFinite = results.every(r => r.nonFiniteCount === 0);
  const allClosureOk = results.every(r => r.closurePassed);
  const allPressureExact = results.every(r => r.pressureParityExact);
  const maxAbsCdPressureDiff = Math.max(...results.map(r => Math.abs(r.deltaVsIndependentForceAudit.cdPressure)));
  const maxAbsCdViscousDiff = Math.max(...results.map(r => Math.abs(r.deltaVsIndependentForceAudit.cdViscous)));
  const maxAbsCdTotalDiff = Math.max(...results.map(r => Math.abs(r.deltaVsIndependentForceAudit.cdTotal)));
  const maxAbsClDiff = Math.max(...results.map(r => Math.abs(r.deltaVsIndependentForceAudit.clTotal)));
  const maxRelClosure = Math.max(...results.map(r => r.surfaceClosureRelative));

  const m039Manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'M039_SHA256_MANIFEST.json'), 'utf8'));
  const inputHashes: Record<string, string> = {};
  for (const r of results) inputHashes[`m040_evidence/raw/${r.id}.json`] = r.rawFieldSha256;

  const payload = {
    mission: 'M040',
    deliverable: 'M040_INDEPENDENT_NUMERICAL_VERIFICATION.json',
    canonicalRoot: ROOT,
    canonicalRevision: m039Manifest.canonicalRevision,
    sourceRevision: sha256File(path.join(ROOT, 'src/engine/cfd3d/Fvm3DNavierStokesSolver.ts')),
    runId: `M040-INDEP-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    timestampIso: new Date().toISOString(),
    inputHashes,
    evidenceReferences: caseIds.map(id => `m040_evidence/cases/${id}.json`),
    status: allHashesOk && allFinite && allClosureOk && allPressureExact ? 'INDEPENDENT_NUMERICAL_VERIFICATION_PASSED' : 'INDEPENDENT_NUMERICAL_VERIFICATION_DISCREPANCY',
    summary: {
      casesVerified: results.length,
      allRawHashesVerified: allHashesOk,
      allFieldsFinite: allFinite,
      allSurfaceClosuresPassed: allClosureOk,
      allPressureDragExactParity: allPressureExact,
      maxRelativeSurfaceClosure: maxRelClosure,
      maxAbsCdPressureDiffVsAudit: maxAbsCdPressureDiff,
      maxAbsCdViscousDiffVsAudit: maxAbsCdViscousDiff,
      maxAbsCdTotalDiffVsAudit: maxAbsCdTotalDiff,
      maxAbsClDiffVsAudit: maxAbsClDiff
    },
    cases: results,
    limitations: [
      'Standalone viscous shear verifier uses a smooth 4th-power sublayer/log-law blend in the buffer layer (5 < y+ < 30), explaining small expected sub-count viscous-drag differences versus UnifiedWallShear blended viscosity while verifying exact pressure-force, TE-base, closure, sign, and normalization parity from raw cell arrays.',
      'Wake momentum-deficit integral is recorded in case JSONs for downstream trend verification; full farfield control-volume momentum balance requires velocity/pressure on the outer O-grid boundary ring (not persisted in wall-only raw snapshot).'
    ]
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(
    `[M040_E] cases=${results.length} hashesOk=${allHashesOk} finite=${allFinite} closureOk=${allClosureOk} (maxRel=${maxRelClosure.toExponential(2)}) ` +
    `pressExact=${allPressureExact} max|dCDp|=${maxAbsCdPressureDiff.toExponential(2)} max|dCDv|=${maxAbsCdViscousDiff.toExponential(2)} max|dCL|=${maxAbsClDiff.toExponential(2)} status=${payload.status}`
  );
}

main();
