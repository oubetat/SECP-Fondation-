/**
 * SECP CFD — M042-E Controlled Near-Wall Sensitivity & Root-Cause Diagnostic Runner
 *
 * Runs matched configurations across h1 = [5e-5, 2e-5, 1e-5, 5e-6] with identical
 * topology (nx=40, ny=72), geometry (NASA_TMR_REVISED_SHARP_TE), Re=6e6, Tu=0.052%,
 * discretization (LINEAR_UPWIND), wallTreatment, and stopping criteria.
 * Also supports SST control at h1=5e-6 and AoA=10.12 diagnostic probes.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { initializeAuthorityHandshake } from '../../src/engine/simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../src/engine/cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../src/engine/crossdomain/DomainBindingTestUtility';
import { runIndependentForceAudit } from '../../src/engine/cfd3d/diagnostics/IndependentForceAudit';
import { evaluateUnifiedWallFace } from '../../src/engine/cfd3d/solvers/rans/UnifiedWallShear';
import { evaluateLocalTransition } from '../../src/engine/cfd3d/solvers/rans/GammaReThetatCorrelations';
import { summarizeLadsonBandAtAlpha } from '../../src/engine/benchmark/cfd/NasaTmrLadsonForceReferenceData';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'm042e_evidence', process.env.M42E_SUBDIR ?? 'cases_baseline');
fs.mkdirSync(OUT_DIR, { recursive: true });

const RHO = 1.225;
const MU = 2.041666666666667e-7;
const UINF = 1.0;
const QINF = 0.5 * RHO * UINF * UINF;
const CHORD = 1.0;
const SPAN = 0.2;
const REF_AREA = CHORD * SPAN;

interface RunSpec {
  id: string;
  nx: number;
  ny: number;
  h1: number;
  growthRate: number;
  aoa: number;
  turbulenceScheme: 'SST_K_OMEGA' | 'GAMMA_RETHETA_SST';
  wallTreatment: 'AUTOMATIC_ALL_YPLUS' | 'WALL_RESOLVED_LOW_RE';
  upwindScheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND';
  maxIterations: number;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function execSpec(spec: RunSpec) {
  const t0 = Date.now();
  const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: CHORD,
    span: SPAN,
    farFieldRadius: 10,
    numSurfacePoints: spec.nx,
    numNormalLayers: spec.ny,
    numSpanwiseLayers: 1,
    firstCellHeight: spec.h1,
    growthRate: spec.growthRate,
    freestreamSpeedMS: UINF,
    angleOfAttackDeg: spec.aoa,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: 1.5,
    cornerMiterOffset: true,
    geometryVariant: 'NASA_TMR_REVISED_SHARP_TE',
    trailingEdgeGapFraction: 2.5e-4
  });

  const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });
  const sol = Fvm3DNavierStokesSolver.solve(
    binding,
    {
      turbulenceScheme: spec.turbulenceScheme,
      useTurbulenceModel: true,
      wallTreatment: spec.wallTreatment,
      upwindScheme: spec.upwindScheme,
      consistentMomentumWallGradients: true,
      sstWallProductionConsistency: false,
      ...(spec.turbulenceScheme === 'GAMMA_RETHETA_SST'
        ? { gammaInlet: 1.0, inletTurbulenceIntensityPct: 0.052 }
        : {}),
      momentumTol: 5e-4,
      continuityTol: 1e-5,
      turbulenceOuterTol: 5e-3,
      maxIterations: spec.maxIterations,
      strictSteadyConvergence: true,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2
    } as any,
    { wallTurbulenceIntensity: 0.052, inletEddyViscosityRatio: 0.009 } as any,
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

  const wallFaces = mesh.faces.filter(
    (f) => f.neighborCellId === -1 && (f.boundaryType === 'WALL' || f.boundaryType === 'WALL_NO_SLIP')
  );
  const minWallX = Math.min(...wallFaces.map((f) => f.centroid.x));
  const turb = sol.turbulence!;

  // Compute cell wall distances exactly like solver
  const wallCentroids = wallFaces.map((f) => f.centroid);
  const cellWallDist = mesh.cells.map((c) => {
    let md = Infinity;
    for (const wc of wallCentroids) {
      const d = Math.hypot(c.centroid.x - wc.x, c.centroid.y - wc.y, c.centroid.z - wc.z);
      if (d < md) md = d;
    }
    return md;
  });

  // Approximate velocity gradient magnitude per cell using least-squares/neighbors for diagnostics
  const cellNeighbors: number[][] = Array.from({ length: mesh.cells.length }, () => []);
  for (const f of mesh.faces) {
    if (f.neighborCellId >= 0) {
      cellNeighbors[f.ownerCellId].push(f.neighborCellId);
      cellNeighbors[f.neighborCellId].push(f.ownerCellId);
    }
  }
  const estimateGrad = (c: number) => {
    const cx = mesh.cells[c].centroid.x;
    const cy = mesh.cells[c].centroid.y;
    let a00 = 0, a01 = 0, a11 = 0;
    let bu0 = 0, bu1 = 0, bv0 = 0, bv1 = 0;
    for (const nb of cellNeighbors[c]) {
      const dx = mesh.cells[nb].centroid.x - cx;
      const dy = mesh.cells[nb].centroid.y - cy;
      const du = sol.velocity.u[nb] - sol.velocity.u[c];
      const dv = sol.velocity.v[nb] - sol.velocity.v[c];
      a00 += dx * dx; a01 += dx * dy; a11 += dy * dy;
      bu0 += dx * du; bu1 += dy * du;
      bv0 += dx * dv; bv1 += dy * dv;
    }
    const det = a00 * a11 - a01 * a01;
    if (Math.abs(det) < 1e-30) return { S: 0, Omega: 0 };
    const dudx = (a11 * bu0 - a01 * bu1) / det;
    const dudy = (-a01 * bu0 + a00 * bu1) / det;
    const dvdx = (a11 * bv0 - a01 * bv1) / det;
    const dvdy = (-a01 * bv0 + a00 * bv1) / det;
    const s01 = 0.5 * (dudy + dvdx);
    const S = Math.sqrt(Math.max(2 * (dudx * dudx + dvdy * dvdy + 2 * s01 * s01), 0));
    const Omega = Math.abs(dvdx - dudy);
    return { S, Omega };
  };

  // Sample upper surface & build full wall-normal stacks for x/c ~ 0.25, 0.50, 0.75
  const upper: any[] = [];
  const lower: any[] = [];
  for (const face of wallFaces) {
    const c = face.ownerCellId;
    const cell = mesh.cells[c];
    const ws = evaluateUnifiedWallFace(face, cell.centroid, sol.velocity.u[c], sol.velocity.v[c], sol.velocity.w[c], RHO, MU, spec.wallTreatment);
    const xOverC = (face.centroid.x - minWallX) / CHORD;
    const uTang = sol.velocity.u[c] * (-face.normal.y) + sol.velocity.v[c] * face.normal.x;
    const spd = Math.hypot(sol.velocity.u[c], sol.velocity.v[c], sol.velocity.w[c]);
    const gEst = estimateGrad(c);
    const loc = turb.gamma && turb.reThetaT
      ? evaluateLocalTransition({
          rho: RHO, mu: MU, k: turb.k[c], omega: turb.omega[c],
          gamma: turb.gamma[c], reThetaT: turb.reThetaT[c],
          strainRate: gEst.S, vorticity: gEst.Omega, speed: spd, wallDist: cellWallDist[c]
        })
      : null;
    const row = {
      xOverC: +xOverC.toFixed(5),
      cp: +(sol.pressure[c] / QINF).toFixed(5),
      cf: +(ws.tauWallPa / QINF).toFixed(6),
      uTang: +uTang.toFixed(5),
      yPlus: +ws.yPlus.toFixed(4),
      dWall: +ws.dWall.toExponential(3),
      k: +turb.k[c].toExponential(3),
      omega: +turb.omega[c].toExponential(3),
      mutOverMu: +(turb.nut[c] / MU).toFixed(5),
      gamma: turb.gamma ? +turb.gamma[c].toFixed(5) : null,
      gammaEff: turb.gammaEff ? +turb.gammaEff[c].toFixed(5) : null,
      reThetaT: turb.reThetaT ? +turb.reThetaT[c].toFixed(2) : null,
      reV: loc ? +loc.reV.toFixed(2) : null,
      rT: loc ? +loc.rT.toFixed(4) : null,
      fOnset: loc ? +loc.fOnset.toFixed(4) : null,
      fThetaT: loc ? +loc.fThetaT.toFixed(4) : null,
      gammaSep: loc ? +loc.gammaSep.toFixed(4) : null
    };
    if (face.centroid.y >= 0) upper.push(row); else lower.push(row);
  }
  upper.sort((a, b) => a.xOverC - b.xOverC);
  lower.sort((a, b) => a.xOverC - b.xOverC);

  // Wall-normal profile tracer along upper-surface stations near x/c = 0.25, 0.50, 0.75
  // Note: O-grid cells are ordered (j * nx + i) or we can trace radially by nearest neighbor moving outward in y
  const radialProfiles: Record<string, any[]> = {};
  for (const targetX of [0.25, 0.5, 0.75]) {
    let bestFace = wallFaces[0];
    let bestDist = Infinity;
    for (const f of wallFaces) {
      if (f.centroid.y < 0) continue;
      const xc = (f.centroid.x - minWallX) / CHORD;
      const d = Math.abs(xc - targetX);
      if (d < bestDist) { bestDist = d; bestFace = f; }
    }
    const nxOut = -bestFace.normal.x;
    const nyOut = -bestFace.normal.y;
    const stack: any[] = [];
    const visited = new Set<number>();
    let cur = bestFace.ownerCellId;
    for (let j = 0; j < 22; j++) {
      if (cur < 0 || visited.has(cur)) break;
      visited.add(cur);
      const cell = mesh.cells[cur];
      const spd = Math.hypot(sol.velocity.u[cur], sol.velocity.v[cur], sol.velocity.w[cur]);
      const gEst = estimateGrad(cur);
      const y = cellWallDist[cur];
      const loc = turb.gamma && turb.reThetaT
        ? evaluateLocalTransition({
            rho: RHO, mu: MU, k: turb.k[cur], omega: turb.omega[cur],
            gamma: turb.gamma[cur], reThetaT: turb.reThetaT[cur],
            strainRate: gEst.S, vorticity: gEst.Omega, speed: spd, wallDist: y
          })
        : null;
      stack.push({
        j,
        cellId: cur,
        x: +cell.centroid.x.toFixed(5),
        yDist: +y.toExponential(3),
        speed: +spd.toFixed(4),
        S: +gEst.S.toFixed(1),
        Omega: +gEst.Omega.toFixed(1),
        k: +turb.k[cur].toExponential(3),
        omega: +turb.omega[cur].toExponential(3),
        mutOverMu: +(turb.nut[cur] / MU).toFixed(4),
        rT: +((RHO * turb.k[cur]) / (MU * Math.max(turb.omega[cur], 1e-10))).toFixed(4),
        gamma: turb.gamma ? +turb.gamma[cur].toFixed(4) : null,
        gammaEff: turb.gammaEff ? +turb.gammaEff[cur].toFixed(4) : null,
        reThetaT: turb.reThetaT ? +turb.reThetaT[cur].toFixed(1) : null,
        reV: loc ? +loc.reV.toFixed(1) : null,
        reThetaC: loc ? +loc.reThetaC.toFixed(1) : null,
        fOnset: loc ? +loc.fOnset.toFixed(4) : null,
        fThetaT: loc ? +loc.fThetaT.toFixed(4) : null,
        fTurb: loc ? +loc.fTurb.toFixed(4) : null,
        gammaSep: loc ? +loc.gammaSep.toFixed(4) : null,
        pG: loc ? +loc.pGammaExplicit.toExponential(2) : null,
        sLinG: loc ? +loc.sLinGamma.toExponential(2) : null
      });
      // Advance to neighbor most aligned with outward normal and farther from wall
      let next = -1;
      let bestScore = -Infinity;
      for (const nb of cellNeighbors[cur]) {
        if (visited.has(nb)) continue;
        const dx = mesh.cells[nb].centroid.x - cell.centroid.x;
        const dy = mesh.cells[nb].centroid.y - cell.centroid.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 1e-12) continue;
        const align = (dx * nxOut + dy * nyOut) / dist;
        if (align > 0.5 && cellWallDist[nb] > y * 0.99 && align > bestScore) {
          bestScore = align;
          next = nb;
        }
      }
      cur = next;
    }
    radialProfiles[`x_${targetX.toFixed(2)}`] = stack;
  }

  // Also compute domain-wide max mut/mu, max gamma, max fOnset proxy, min/max k/omega
  let maxMutRatio = 0, meanMutRatio = 0, maxMutY = 0, maxMutX = 0;
  let minK = Infinity, maxK = -Infinity, minOm = Infinity, maxOm = -Infinity;
  let minG = Infinity, maxG = -Infinity, minR = Infinity, maxR = -Infinity;
  for (let c = 0; c < mesh.cells.length; c++) {
    const mr = turb.nut[c] / MU;
    meanMutRatio += mr;
    if (mr > maxMutRatio) { maxMutRatio = mr; maxMutY = cellWallDist[c]; maxMutX = mesh.cells[c].centroid.x; }
    if (turb.k[c] < minK) minK = turb.k[c];
    if (turb.k[c] > maxK) maxK = turb.k[c];
    if (turb.omega[c] < minOm) minOm = turb.omega[c];
    if (turb.omega[c] > maxOm) maxOm = turb.omega[c];
    if (turb.gamma) {
      if (turb.gamma[c] < minG) minG = turb.gamma[c];
      if (turb.gamma[c] > maxG) maxG = turb.gamma[c];
    }
    if (turb.reThetaT) {
      if (turb.reThetaT[c] < minR) minR = turb.reThetaT[c];
      if (turb.reThetaT[c] > maxR) maxR = turb.reThetaT[c];
    }
  }
  meanMutRatio /= mesh.cells.length;

  const allYPlus = [...upper, ...lower].map((s) => s.yPlus).sort((a, b) => a - b);
  const revU = upper.filter((s) => s.uTang < 0 && s.xOverC > 0.05 && s.xOverC < 0.99);
  const history = sol.iterationHistory.map((h) => ({
    iter: h.iteration,
    cont: h.continuityResidual,
    momLinf: h.momentumLinf ?? null,
    kRes: h.kResidual ?? null,
    omegaRes: h.omegaResidual ?? null,
    gammaRes: h.gammaResidual ?? null,
    reThetaTRes: h.reThetaTResidual ?? null,
    gammaPdeRes: h.gammaPdeResidual ?? null,
    reThetaTPdeRes: h.reThetaTPdeResidual ?? null,
    cl: h.cl ?? null,
    cd: h.cd ?? null
  }));
  const tail = history.slice(-Math.max(10, Math.min(50, Math.floor(history.length * 0.2))));
  const tailCd = tail.map((h) => h.cd).filter((v): v is number => v !== null && Number.isFinite(v));
  const tailCdRangeCts = tailCd.length ? +((Math.max(...tailCd) - Math.min(...tailCd)) * 1e4).toFixed(2) : null;
  const last = history[history.length - 1];
  const ladson = summarizeLadsonBandAtAlpha(spec.aoa, 0.25);

  const out = {
    id: spec.id,
    wallTimeMs: Date.now() - t0,
    config: spec,
    meshMetrics: {
      totalCells: mesh.cells.length,
      maxSkewness: +mesh.quality.maxSkewness.toFixed(5),
      maxNonOrthogonalityDeg: +mesh.quality.maxNonOrthogonalityDeg.toFixed(3),
      maxAspectRatio: +mesh.quality.maxAspectRatio.toFixed(1),
      warnings: report.warnings
    },
    forces: {
      CL: audit.coefficients.clTotal,
      CD: audit.coefficients.cdTotal,
      CDp: audit.coefficients.cdPressure,
      CDf: audit.coefficients.cdViscous,
      cdTeBasePressure: audit.coefficients.cdTeBasePressure,
      cdNonBasePressure: audit.coefficients.cdNonBasePressure,
      surfaceClosureNormOverArea: audit.surfaceClosureNormOverArea
    },
    ladsonDeltaCts: ladson.cdMean !== null ? +((audit.coefficients.cdTotal - ladson.cdMean) * 1e4).toFixed(2) : null,
    ladsonRelPct: ladson.cdMean !== null ? +(((audit.coefficients.cdTotal - ladson.cdMean) / ladson.cdMean) * 100).toFixed(2) : null,
    domainStats: {
      maxMutOverMu: +maxMutRatio.toFixed(3),
      maxMutOverMuAtX: +maxMutX.toFixed(4),
      maxMutOverMuAtY: +maxMutY.toExponential(3),
      meanMutOverMu: +meanMutRatio.toFixed(4),
      minK: +minK.toExponential(3),
      maxK: +maxK.toExponential(3),
      minOmega: +minOm.toExponential(3),
      maxOmega: +maxOm.toExponential(3),
      minGamma: turb.gamma ? +minG.toFixed(5) : null,
      maxGamma: turb.gamma ? +maxG.toFixed(5) : null,
      minReThetaT: turb.reThetaT ? +minR.toFixed(1) : null,
      maxReThetaT: turb.reThetaT ? +maxR.toFixed(1) : null
    },
    yPlusDistribution: {
      min: +quantile(allYPlus, 0).toFixed(4),
      p10: +quantile(allYPlus, 0.1).toFixed(4),
      median: +quantile(allYPlus, 0.5).toFixed(4),
      mean: +(allYPlus.reduce((a, b) => a + b, 0) / Math.max(allYPlus.length, 1)).toFixed(4),
      p95: +quantile(allYPlus, 0.95).toFixed(4),
      max: +quantile(allYPlus, 1).toFixed(4),
      fracLt1: +(allYPlus.filter((y) => y < 1).length / Math.max(allYPlus.length, 1)).toFixed(4)
    },
    upperSummary: {
      meanMutOverMu: +(upper.reduce((a, s) => a + s.mutOverMu, 0) / Math.max(upper.length, 1)).toFixed(4),
      maxMutOverMu: +Math.max(...upper.map((s) => s.mutOverMu)).toFixed(4),
      meanGamma: turb.gamma ? +(upper.reduce((a, s) => a + (s.gamma ?? 0), 0) / Math.max(upper.length, 1)).toFixed(4) : null,
      meanGammaEff: turb.gammaEff ? +(upper.reduce((a, s) => a + (s.gammaEff ?? 0), 0) / Math.max(upper.length, 1)).toFixed(4) : null,
      meanReThetaT: turb.reThetaT ? +(upper.reduce((a, s) => a + (s.reThetaT ?? 0), 0) / Math.max(upper.length, 1)).toFixed(1) : null
    },
    reversalUpperCount: revU.length,
    reversalUpperRange: revU.length ? [revU[0].xOverC, revU[revU.length - 1].xOverC] : null,
    convergence: {
      terminationReason: sol.convergenceAudit.terminationReason,
      iterationsRun: history.length,
      tailCdRangeCts,
      finalResiduals: last
    },
    checkpoints: [50, 100, 150, 200, 250, 300].map((it) => history.find((h) => h.iter === it)).filter(Boolean),
    gammaReThetatEvidence: turb.gammaReThetatEvidence ?? null,
    radialProfiles,
    upperSurface: upper,
    lowerSurface: lower,
    iterationHistory: history
  };

  fs.writeFileSync(path.join(OUT_DIR, `${spec.id}.json`), JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify({
    id: out.id,
    ms: out.wallTimeMs,
    CL: +out.forces.CL.toFixed(5),
    CD: +out.forces.CD.toFixed(5),
    CDp: +out.forces.CDp.toFixed(5),
    CDf: +out.forces.CDf.toFixed(5),
    tailCts: tailCdRangeCts,
    yP_med: out.yPlusDistribution.median,
    yP_max: out.yPlusDistribution.max,
    lt1: out.yPlusDistribution.fracLt1,
    gU: out.upperSummary.meanGamma,
    mutU: out.upperSummary.meanMutOverMu,
    mutDomMax: out.domainStats.maxMutOverMu,
    revU: out.reversalUpperRange,
    kRes: last.kRes !== null ? +last.kRes.toFixed(4) : null,
    omRes: last.omegaRes !== null ? +last.omegaRes.toFixed(4) : null,
    gRes: last.gammaRes !== null ? +last.gammaRes.toFixed(4) : null,
    rRes: last.reThetaTRes !== null ? +last.reThetaTRes.toFixed(4) : null
  }));
}

const mode = process.argv[2] ?? 'h5e5';
const CASES: Record<string, RunSpec> = {
  h5e5: { id: 'e_aoa0_grt_auto_h5e5', nx: 40, ny: 72, h1: 5e-5, growthRate: 1.16, aoa: 0, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 250 },
  h2e5: { id: 'e_aoa0_grt_auto_h2e5', nx: 40, ny: 72, h1: 2e-5, growthRate: 1.18, aoa: 0, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 250 },
  h1e5: { id: 'e_aoa0_grt_auto_h1e5', nx: 40, ny: 72, h1: 1e-5, growthRate: 1.20, aoa: 0, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 250 },
  h5e6: { id: 'e_aoa0_grt_auto_h5e6', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 0, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 250 },
  h5e6_it400: { id: 'e_aoa0_grt_auto_h5e6_it400', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 0, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 400 },
  h5e6_lowre: { id: 'e_aoa0_grt_lowre_h5e6', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 0, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'WALL_RESOLVED_LOW_RE', upwindScheme: 'LINEAR_UPWIND', maxIterations: 250 },
  h5e6_sst: { id: 'e_aoa0_sst_auto_h5e6', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 0, turbulenceScheme: 'SST_K_OMEGA', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 250 },
  aoa10_grt: { id: 'e_aoa10_grt_auto_h5e5', nx: 40, ny: 55, h1: 5e-5, growthRate: 1.22, aoa: 10.12, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 300 },
  aoa10_lowh: { id: 'e_aoa10_grt_auto_h5e6', nx: 40, ny: 72, h1: 5e-6, growthRate: 1.22, aoa: 10.12, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 300 }
};

if (!CASES[mode]) throw new Error(`Unknown mode "${mode}"`);
execSpec(CASES[mode]);
