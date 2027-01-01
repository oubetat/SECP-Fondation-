/**
 * SECP CFD — M042-C Post-Remediation Verification Runner
 * Re-runs exact paired baseline cases after Fix F1 (double under-relaxation)
 * and Fix F2 (4.5x delta scaling in computeFThetaT). Saves all evidence under
 * m042c_evidence/cases/ without touching any sealed M042 file.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { initializeAuthorityHandshake } from '../../src/engine/simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../src/engine/cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../src/engine/crossdomain/DomainBindingTestUtility';
import { runIndependentForceAudit } from '../../src/engine/cfd3d/diagnostics/IndependentForceAudit';
import { evaluateUnifiedWallFace } from '../../src/engine/cfd3d/solvers/rans/UnifiedWallShear';

initializeAuthorityHandshake();

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'm042c_evidence', 'cases');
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
  aoa: number;
  geometryVariant: 'CLASSIC_OPEN_TE' | 'NASA_TMR_REVISED_SHARP_TE';
  teGap?: number;
  turbulenceScheme: 'SST_K_OMEGA' | 'GAMMA_RETHETA_SST';
  wallTreatment: 'AUTOMATIC_ALL_YPLUS' | 'WALL_RESOLVED_LOW_RE' | 'LOG_LAW_WALL_FUNCTIONS';
  upwindScheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND';
  maxIterations: number;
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
    growthRate: 1.22,
    freestreamSpeedMS: UINF,
    angleOfAttackDeg: spec.aoa,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: 1.5,
    cornerMiterOffset: true,
    geometryVariant: spec.geometryVariant,
    ...(spec.teGap !== undefined ? { trailingEdgeGapFraction: spec.teGap } : {})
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

  const minWallX = Math.min(
    ...mesh.faces
      .filter((f) => f.neighborCellId === -1 && (f.boundaryType === 'WALL' || f.boundaryType === 'WALL_NO_SLIP'))
      .map((f) => f.centroid.x)
  );
  const turb = sol.turbulence!;
  const upper: any[] = [];
  for (const face of mesh.faces) {
    if (face.neighborCellId !== -1) continue;
    if (face.boundaryType !== 'WALL' && face.boundaryType !== 'WALL_NO_SLIP') continue;
    if (face.centroid.y < 0) continue;
    const c = face.ownerCellId;
    const cell = mesh.cells[c];
    const ws = evaluateUnifiedWallFace(face, cell.centroid, sol.velocity.u[c], sol.velocity.v[c], sol.velocity.w[c], RHO, MU, spec.wallTreatment);
    const xOverC = (face.centroid.x - minWallX) / CHORD;
    const uTang = sol.velocity.u[c] * (-face.normal.y) + sol.velocity.v[c] * face.normal.x;
    upper.push({
      xOverC: Number(xOverC.toFixed(4)),
      cp: Number((sol.pressure[c] / QINF).toFixed(4)),
      cf: Number((ws.tauWallPa / QINF).toFixed(6)),
      uTang: Number(uTang.toFixed(4)),
      yPlus: Number(ws.yPlus.toFixed(3)),
      mutOverMu: Number((turb.nut[c] / MU).toFixed(4)),
      gamma: turb.gamma ? Number(turb.gamma[c].toFixed(4)) : null,
      gammaEff: turb.gammaEff ? Number(turb.gammaEff[c].toFixed(4)) : null,
      reThetaT: turb.reThetaT ? Number(turb.reThetaT[c].toFixed(1)) : null
    });
  }
  upper.sort((a, b) => a.xOverC - b.xOverC);
  const revU = upper.filter((s) => s.uTang < 0 && s.xOverC > 0.05 && s.xOverC < 0.99);
  const lastHist = sol.iterationHistory[sol.iterationHistory.length - 1];
  const out = {
    id: spec.id,
    wallTimeMs: Date.now() - t0,
    config: spec,
    meshMetrics: {
      totalCells: mesh.cells.length,
      firstCellHeightRequested: spec.h1,
      actualWallDistMean: audit.yPlus.wallDistanceMean,
      actualGrowthRate: report.effectiveGrowthRate ?? null,
      maxSkewness: mesh.quality.maxSkewness,
      maxNonOrthogonalityDeg: mesh.quality.maxNonOrthogonalityDeg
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
    terminationReason: sol.convergenceAudit.terminationReason,
    iterationsRun: sol.iterationHistory.length,
    residuals: {
      cont: lastHist?.continuityResidual ?? null,
      momLinf: lastHist?.momentumLinf ?? null,
      kRes: lastHist?.kResidual ?? null,
      omegaRes: lastHist?.omegaResidual ?? null,
      gammaRes: lastHist?.gammaResidual ?? null,
      reThetaTRes: lastHist?.reThetaTResidual ?? null,
      gammaPdeRes: lastHist?.gammaPdeResidual ?? null,
      reThetaTPdeRes: lastHist?.reThetaTPdeResidual ?? null
    },
    yPlus: audit.yPlus,
    upperMeanMutOverMu: upper.reduce((a, s) => a + s.mutOverMu, 0) / Math.max(upper.length, 1),
    upperMeanGamma: turb.gamma ? upper.reduce((a, s) => a + (s.gamma ?? 0), 0) / Math.max(upper.length, 1) : null,
    upperMeanReThetaT: turb.reThetaT ? upper.reduce((a, s) => a + (s.reThetaT ?? 0), 0) / Math.max(upper.length, 1) : null,
    reversalUpperCount: revU.length,
    reversalUpperRange: revU.length > 0 ? [revU[0].xOverC, revU[revU.length - 1].xOverC] : null,
    gammaReThetatEvidence: turb.gammaReThetatEvidence ?? null
  };
  fs.writeFileSync(path.join(OUT_DIR, `${spec.id}.json`), JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify({
    id: out.id,
    CL: Number(out.forces.CL.toFixed(5)),
    CD: Number(out.forces.CD.toFixed(5)),
    CDp: Number(out.forces.CDp.toFixed(5)),
    CDf: Number(out.forces.CDf.toFixed(5)),
    teBase: Number(out.forces.cdTeBasePressure.toFixed(5)),
    gU: out.upperMeanGamma !== null ? Number(out.upperMeanGamma.toFixed(4)) : null,
    mutU: Number(out.upperMeanMutOverMu.toFixed(4)),
    revU: out.reversalUpperRange,
    kRes: out.residuals.kRes !== null ? Number(out.residuals.kRes.toFixed(4)) : null,
    gRes: out.residuals.gammaRes !== null ? Number(out.residuals.gammaRes.toFixed(4)) : null,
    rRes: out.residuals.reThetaTRes !== null ? Number(out.residuals.reThetaTRes.toFixed(4)) : null
  }));
}

const mode = process.argv[2] ?? 'primary';
if (mode === 'primary') {
  execSpec({ id: 'c_aoa10_grt_nx40', nx: 40, ny: 55, h1: 5e-5, aoa: 10.12, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 100 });
  execSpec({ id: 'c_aoa0_grt_sharp_nx60', nx: 60, ny: 55, h1: 5e-5, aoa: 0, geometryVariant: 'NASA_TMR_REVISED_SHARP_TE', teGap: 2.5e-4, turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 120 });
} else if (mode === 'mesh') {
  execSpec({ id: 'c_mesh_grt_nx28', nx: 28, ny: 55, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 100 });
  execSpec({ id: 'c_mesh_grt_nx40', nx: 40, ny: 55, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 100 });
  execSpec({ id: 'c_mesh_grt_nx60', nx: 60, ny: 55, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 100 });
} else if (mode === 'conv') {
  execSpec({ id: 'c_aoa0_grt_classic_nx40_it250', nx: 40, ny: 55, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND', maxIterations: 250 });
} else if (mode === 'wall') {
  execSpec({ id: 'c_wt_h5e5_lowre', nx: 28, ny: 50, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'WALL_RESOLVED_LOW_RE', upwindScheme: 'FIRST_ORDER_UPWIND', maxIterations: 60 });
  execSpec({ id: 'c_wt_h5e5_auto', nx: 28, ny: 50, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'FIRST_ORDER_UPWIND', maxIterations: 60 });
  execSpec({ id: 'c_wt_h5e5_loglaw', nx: 28, ny: 50, h1: 5e-5, aoa: 0, geometryVariant: 'CLASSIC_OPEN_TE', turbulenceScheme: 'GAMMA_RETHETA_SST', wallTreatment: 'LOG_LAW_WALL_FUNCTIONS', upwindScheme: 'FIRST_ORDER_UPWIND', maxIterations: 60 });
}
