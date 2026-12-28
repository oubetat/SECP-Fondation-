/**
 * SECP-PHASE4-CFD — MISSION 022
 * Narrowly Scoped CFD Qualification Closure Verification Suite
 *
 * Strictly verifies:
 *  - M22-01: AUTOMATIC_ALL_YPLUS smooth C^inf blending across sublayer/buffer/log-law,
 *            exact algebraic shear parity, smooth gradient blending, and y+ > 300 fail-closed
 *  - M22-02: NACA0012 AoA=0° Re=6e6 40x36 tight-localized mesh contract resolution:
 *            AUTOMATIC_ALL_YPLUS achieves compatible=true (0 incompatible faces), while
 *            LOG_LAW_WALL_FUNCTIONS stays strictly fail-closed at LE/TE singular regions
 *  - M22-03: AoA=10° Re=6e6 strategy audit under AUTOMATIC_ALL_YPLUS (steady FOU vs warm-TVD;
 *            no fabricated URANS vortex-shedding claims)
 *  - M22-04: NASA TMR Cp(x/c) dataset provenance integrity (TM-100526 M=0.3 vs TM-4074 INPUT_MISSING
 *            and Gregory R&M 3726 Re=2.88e6 photocopy caveat)
 *  - M22-05: Formal fouFallbackFraction = fouFallbackFaces / totalInternalFaces parity & frozen invariants
 */

import { describe, it, expect, beforeAll } from 'vitest';
import {
  evaluateUnifiedWallFace,
  evaluateMeshWallShearAndAudit,
  getWallFaceVelocityForGradient,
  KAPPA,
  E_WALL
} from '../../cfd3d/solvers/rans/UnifiedWallShear';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import type { FvmFace3D, FvmMesh3D } from '../../cfd3d/Fvm3DTypes';
import {
  LADSON_1988_NACA0012,
  GREGORY_OREILLY_1970_NACA0012
} from '../../benchmark/cfd/AuthoritativeReferenceData';
import {
  NASA_TMR_CP_FILE_METADATA,
  NASA_TMR_LADSON_TM100526_RE6M_AOA0,
  NASA_TMR_LADSON_TM100526_RE6M_AOA10,
  NASA_TMR_GREGORY_RM3726_AOA0,
  NASA_TMR_GREGORY_RM3726_AOA10,
  type AirfoilCpPoint
} from '../../benchmark/cfd/NasaTmrCpReferenceData';

function makeUnitWallFace(dWall: number): { face: FvmFace3D; centroid: { x: number; y: number; z: number } } {
  return {
    face: {
      faceId: 0,
      area: 0.05,
      normal: { x: 0, y: -1, z: 0 },
      centroid: { x: 0.5, y: 0, z: 0.05 },
      ownerCellId: 0,
      neighborCellId: -1,
      boundaryType: 'WALL',
      u_bc: 0,
      v_bc: 0,
      w_bc: 0
    },
    centroid: { x: 0.5, y: dWall, z: 0.05 }
  };
}

function isMonotonicNonDecreasing(pts: readonly AirfoilCpPoint[]): boolean {
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].xc < pts[i - 1].xc) return false;
  }
  return true;
}

describe('SECP-PHASE4-CFD Mission 022 — Qualification Closure Suite', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('M22-01: verifies AUTOMATIC_ALL_YPLUS smooth blending, exact shear parity, gradient continuity, and y+>300 fail-closed', () => {
    const rho = 1.225;
    const mu = 1.789e-5;
    const nu = mu / rho;
    const dWall = 1e-4;
    const { face, centroid } = makeUnitWallFace(dWall);

    // Sweep u_tan from deep viscous sublayer (y+ ~ 0.3) through buffer layer (y+ ~ 11.225) to log-law (y+ ~ 200)
    const uVals = [0.001, 0.005, 0.02, 0.1, 0.5, 1.5, 5.0, 15.0, 35.0, 80.0, 160.0, 320.0];
    let prevTau = -1;
    let prevYp = -1;
    let sublayerChecked = false;
    let logLawChecked = false;

    const sweepTelemetry: Array<{ uTan: number; yPlus: number; tauAuto: number; tauVis: number; tauLog: number }> = [];
    for (const uTan of uVals) {
      const autoRes = evaluateUnifiedWallFace(face, centroid, uTan, 0, 0, rho, mu, 'AUTOMATIC_ALL_YPLUS');
      const lamRes = evaluateUnifiedWallFace(face, centroid, uTan, 0, 0, rho, mu, 'WALL_RESOLVED_LOW_RE');
      const logRes = evaluateUnifiedWallFace(face, centroid, uTan, 0, 0, rho, mu, 'LOG_LAW_WALL_FUNCTIONS');

      // Monotonicity & continuity (zero NaN/negative/backward jumps)
      expect(autoRes.tauWallPa).toBeGreaterThan(prevTau);
      expect(autoRes.yPlus).toBeGreaterThan(prevYp);
      prevTau = autoRes.tauWallPa;
      prevYp = autoRes.yPlus;

      // Exact algebraic parity: muWall * (uTan / dWall) === tauWallPa
      const impliedTau = autoRes.muWallPaS * (autoRes.uTanMag / autoRes.dWall);
      expect(impliedTau).toBeCloseTo(autoRes.tauWallPa, 10);
      expect(autoRes.forceOnFluidN.x + autoRes.forceOnBodyN.x).toBe(0);
      expect(autoRes.compatible).toBe(autoRes.yPlus <= 300.0);

      // Smooth gradient velocity stays bounded in [0, uTan]
      const uGrad = getWallFaceVelocityForGradient(face, centroid, uTan, 0, 0, rho, mu, 'AUTOMATIC_ALL_YPLUS');
      expect(uGrad.x).toBeGreaterThanOrEqual(0);
      expect(uGrad.x).toBeLessThanOrEqual(uTan + 1e-12);

      if (autoRes.yPlus <= 1.0) {
        const relErrSub = Math.abs(autoRes.tauWallPa - lamRes.tauWallPa) / Math.max(lamRes.tauWallPa, 1e-12);
        expect(relErrSub).toBeLessThan(0.01);
        expect(uGrad.x / uTan).toBeLessThan(0.01); // Recovering no-slip gradient BC
        sublayerChecked = true;
      }
      if (autoRes.yPlus >= 50.0 && autoRes.yPlus <= 250.0) {
        const relErrLog = Math.abs(autoRes.tauWallPa - logRes.tauWallPa) / Math.max(logRes.tauWallPa, 1e-12);
        expect(relErrLog).toBeLessThan(0.02);
        // Check log-law relation u+ ~= (1/kappa)*ln(E*y+)
        const uPlus = uTan / autoRes.uTau;
        const uPlusExp = Math.log(E_WALL * autoRes.yPlus) / KAPPA;
        expect(Math.abs(uPlus - uPlusExp) / uPlusExp).toBeLessThan(0.02);
        logLawChecked = true;
      }

      sweepTelemetry.push({
        uTan,
        yPlus: Number(autoRes.yPlus.toFixed(3)),
        tauAuto: Number(autoRes.tauWallPa.toFixed(6)),
        tauVis: Number(lamRes.tauWallPa.toFixed(6)),
        tauLog: Number(logRes.tauWallPa.toFixed(6))
      });
    }
    expect(sublayerChecked).toBe(true);
    expect(logLawChecked).toBe(true);

    // Continuity test specifically straddling y+ = 11.225 (no hard jump!)
    const ypTarget = 11.225;
    const uBelow = (ypTarget - 0.05) * (Math.log(E_WALL * ypTarget) / KAPPA) * (ypTarget * nu / dWall);
    const uAbove = (ypTarget + 0.05) * (Math.log(E_WALL * ypTarget) / KAPPA) * (ypTarget * nu / dWall);
    const rBelow = evaluateUnifiedWallFace(face, centroid, uBelow, 0, 0, rho, mu, 'AUTOMATIC_ALL_YPLUS');
    const rAbove = evaluateUnifiedWallFace(face, centroid, uAbove, 0, 0, rho, mu, 'AUTOMATIC_ALL_YPLUS');
    expect(Math.abs(rAbove.tauWallPa - rBelow.tauWallPa) / rBelow.tauWallPa).toBeLessThan(0.05);

    // Fail-closed test for excessive y+ > 300
    const excessiveMesh: FvmMesh3D = {
      meshId: 'm22-excessive-yp',
      cells: [{
        cellId: 0,
        volume: 1e-4,
        centroid: { x: 0.5, y: 0.02, z: 0.05 },
        faceIds: [0],
        neighborCellIds: [],
        boundaryFaceIds: [0],
        skewness: 0,
        aspectRatio: 1,
        nonOrthogonalityDeg: 0
      }],
      faces: [{ ...face, centroid: { x: 0.5, y: 0, z: 0.05 } }],
      quality: {
        totalCells: 1, totalFaces: 1, totalBoundaryFaces: 1,
        minCellVolume: 1e-4, maxCellVolume: 1e-4, maxSkewness: 0,
        maxAspectRatio: 1, maxNonOrthogonalityDeg: 0,
        hasPositiveVolumes: true, hasNonzeroAreas: true, isClosedTopology: true,
        isNeighborConsistent: true, hasDegenerateCells: false,
        meshQualityStatus: 'EXCELLENT', passed: true
      },
      boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 0.04, z: 0.1 } }
    };
    const excAudit = evaluateMeshWallShearAndAudit(excessiveMesh, [10.0], [0], [0], rho, mu, 'AUTOMATIC_ALL_YPLUS');
    expect(excAudit.wallTreatmentEvidence.compatible).toBe(false);
    expect(excAudit.wallTreatmentEvidence.excessiveYPlusWallFaces).toBe(1);
    expect(excAudit.wallTreatmentEvidence.wallShearSource).toBe('UNIFIED_AUTOMATIC_ALL_YPLUS_BLENDED');

    console.log('[M22_WALL_BLEND_SWEEP]', JSON.stringify(sweepTelemetry));
  });

  it('M22-02: resolves NACA0012 AoA=0° Re=6e6 40x36 wall-treatment compatibility with AUTOMATIC_ALL_YPLUS while keeping LOG_LAW fail-closed', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const chord = 1.0;
    const span = 0.2;
    const reynolds = 6e6;
    const mu = (rho * uInf * chord) / reynolds;

    const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord,
      span,
      farFieldRadius: 10.0,
      numSurfacePoints: 40,
      numNormalLayers: 36,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.0009,
      growthRate: 1.28,
      freestreamSpeedMS: uInf,
      angleOfAttackDeg: 0.0,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5,
      localizedWallSpacing: {
        stagnationMultiplier: 2.8,
        stagnationCenterXc: 0.0,
        stagnationCenterYc: 0.0,
        radiusChordFraction: 0.012,
        trailingEdgeMultiplier: 1.0
      },
      strict: false
    });

    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: rho,
      viscosityPaS: mu
    });

    const solAuto = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 130,
        continuityTol: 1e-4,
        momentumTol: 1.5e-2,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        underRelaxationTurbulentViscosity: 0.05,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND',
        useMajumdarRhieChow: true,
        strictPositivityFailClosed: true
      },
      undefined,
      chord * span,
      uInf
    );

    const wteAuto = solAuto.turbulence!.wallTreatmentEvidence!;
    const contractAuto = AirfoilMeshGenerator.validateWallTreatmentMeshContract(report, wteAuto, 'AUTOMATIC_ALL_YPLUS');

    expect(solAuto.converged).toBe(true);
    expect(report.accepted).toBe(true);
    expect(report.quality.maxNonOrthogonalityDeg).toBeLessThanOrEqual(70);
    expect(wteAuto.effectiveWallMode).toBe('AUTOMATIC_ALL_YPLUS');
    expect(wteAuto.wallShearSource).toBe('UNIFIED_AUTOMATIC_ALL_YPLUS_BLENDED');
    expect(wteAuto.excessiveYPlusWallFaces).toBe(0);
    expect(wteAuto.incompatibleWallFaces).toBe(0);
    expect(wteAuto.compatible).toBe(true);
    expect(contractAuto.compatible).toBe(true);

    // On the exact same solved velocity field, strict LOG_LAW_WALL_FUNCTIONS MUST remain fail-closed!
    const logLawAudit = evaluateMeshWallShearAndAudit(
      mesh,
      solAuto.velocity.u,
      solAuto.velocity.v,
      solAuto.velocity.w,
      rho,
      mu,
      'LOG_LAW_WALL_FUNCTIONS'
    );
    const contractLog = AirfoilMeshGenerator.validateWallTreatmentMeshContract(
      report,
      logLawAudit.wallTreatmentEvidence,
      'LOG_LAW_WALL_FUNCTIONS'
    );
    expect(logLawAudit.wallTreatmentEvidence.compatible).toBe(false);
    expect(logLawAudit.incompatibleWallFaces).toBeGreaterThanOrEqual(1);
    expect(logLawAudit.incompatibleWallFaces).toBeLessThanOrEqual(4);
    expect(contractLog.compatible).toBe(false);

    // M22-05 check on formal fouFallbackFraction definition on the solved AUTOMATIC_ALL_YPLUS LINEAR_UPWIND run
    const md = solAuto.convergenceAudit!.momentumReconstructionDiagnostics!;
    expect(md.extremaOvershootFaces).toBe(0);
    expect(md.fouFallbackFaces).toBeDefined();
    expect(md.fouFallbackFraction).toBeCloseTo(md.fouFallbackFaces! / md.totalInternalFaces, 15);
    expect(md.fouFallbackFraction).toBeLessThan(0.05);

    // Frozen qualification invariants
    expect(solAuto.productionCapable).toBe(false);
    expect(solAuto.physicalQualification).toBe('NOT_PROVEN');

    console.log('[M22_AOA0_WALL_COMPARE]', JSON.stringify({
      iterations: solAuto.totalIterations,
      cd: solAuto.monitors.dragCoefficientCd,
      cl: solAuto.monitors.liftCoefficientCl,
      maxNonOrthDeg: report.quality.maxNonOrthogonalityDeg,
      autoYPlus: wteAuto.measuredYPlus,
      autoIncompatible: wteAuto.incompatibleWallFaces,
      autoCompatible: wteAuto.compatible,
      logLawIncompatible: logLawAudit.incompatibleWallFaces,
      logLawCompatible: logLawAudit.wallTreatmentEvidence.compatible,
      fouFallbackFaces: md.fouFallbackFaces,
      partiallyLimitedFaces: md.partiallyLimitedFaces,
      totalInternalFaces: md.totalInternalFaces,
      fouFallbackFraction: md.fouFallbackFraction
    }));
  }, 150000);

  it('M22-03: audits AoA=10° Re=6e6 steady-RANS strategy under AUTOMATIC_ALL_YPLUS (no fabricated URANS claims)', () => {
    const rho = 1.225;
    const uInf = 1.0;
    const chord = 1.0;
    const span = 0.2;
    const reynolds = 6e6;
    const mu = (rho * uInf * chord) / reynolds;

    const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord,
      span,
      farFieldRadius: 10.0,
      numSurfacePoints: 36,
      numNormalLayers: 32,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.002,
      growthRate: 1.28,
      freestreamSpeedMS: uInf,
      angleOfAttackDeg: 10.0,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5,
      strict: false
    });

    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: rho,
      viscosityPaS: mu
    });

    const solFou = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 230,
        continuityTol: 1e-4,
        momentumTol: 1.5e-2,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        underRelaxationTurbulentViscosity: 0.05,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'FIRST_ORDER_UPWIND',
        useMajumdarRhieChow: true,
        strictPositivityFailClosed: true
      },
      undefined,
      chord * span,
      uInf
    );

    const solWarmTvd = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 45,
        continuityTol: 1e-4,
        momentumTol: 1.5e-2,
        underRelaxationVelocity: 0.3,
        underRelaxationPressure: 0.12,
        underRelaxationTurbulentViscosity: 0.03,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'BOUNDED_SECOND_ORDER_TVD',
        useMajumdarRhieChow: true,
        strictPositivityFailClosed: true
      },
      undefined,
      chord * span,
      uInf,
      {
        u: solFou.velocity.u,
        v: solFou.velocity.v,
        w: solFou.velocity.w,
        p: solFou.pressure,
        k: solFou.turbulence?.k,
        omega: solFou.turbulence?.omega,
        nut: solFou.turbulence?.nut
      }
    );

    expect(solFou.convergenceAudit?.terminationReason).toBe('CONVERGED');
    expect(solWarmTvd.convergenceAudit?.terminationReason).toBe('MAX_ITERATIONS_REACHED');
    expect(solWarmTvd.convergenceAudit?.forceStabilityPassed).toBe(false);
    expect(solWarmTvd.turbulence?.wallTreatmentEvidence?.effectiveWallMode).toBe('AUTOMATIC_ALL_YPLUS');
    expect(solWarmTvd.productionCapable).toBe(false);
    expect(solWarmTvd.physicalQualification).toBe('NOT_PROVEN');

    console.log('[M22_AOA10_AUTO_YPLUS]', JSON.stringify({
      fou: {
        iter: solFou.totalIterations,
        term: solFou.convergenceAudit?.terminationReason,
        cl: solFou.monitors.liftCoefficientCl,
        cd: solFou.monitors.dragCoefficientCd,
        yPlus: solFou.turbulence?.wallTreatmentEvidence?.measuredYPlus,
        incompatible: solFou.turbulence?.wallTreatmentEvidence?.incompatibleWallFaces,
        compatible: solFou.turbulence?.wallTreatmentEvidence?.compatible
      },
      warmTvd: {
        iter: solWarmTvd.totalIterations,
        term: solWarmTvd.convergenceAudit?.terminationReason,
        cl: solWarmTvd.monitors.liftCoefficientCl,
        cd: solWarmTvd.monitors.dragCoefficientCd,
        kRes: solWarmTvd.convergenceAudit?.turbulence.kResidual,
        forceStabilityPassed: solWarmTvd.convergenceAudit?.forceStabilityPassed,
        yPlus: solWarmTvd.turbulence?.wallTreatmentEvidence?.measuredYPlus,
        incompatible: solWarmTvd.turbulence?.wallTreatmentEvidence?.incompatibleWallFaces,
        compatible: solWarmTvd.turbulence?.wallTreatmentEvidence?.compatible
      },
      meshAccepted: report.accepted,
      maxNonOrthDeg: report.quality.maxNonOrthogonalityDeg
    }));
  }, 180000);

  it('M22-04: verifies NASA TMR Cp(x/c) dataset provenance, metadata hashes, monotonicity, and TM-4074 INPUT_MISSING boundary', () => {
    // NASA TM-4074 (Ladson 1988, M=0.15 tripped) is force/moment only — surface Cp taps MUST remain INPUT_MISSING
    expect(LADSON_1988_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
    expect(GREGORY_OREILLY_1970_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');

    // NASA TMR TM-100526 (CP_Ladson.dat, Re=6e6, M=0.3, free transition)
    expect(NASA_TMR_CP_FILE_METADATA.ladsonTm100526.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(NASA_TMR_CP_FILE_METADATA.gregoryRm3726.sha256).toMatch(/^[0-9a-f]{64}$/);

    for (const ds of [NASA_TMR_LADSON_TM100526_RE6M_AOA0, NASA_TMR_LADSON_TM100526_RE6M_AOA10]) {
      expect(ds.reynoldsNumber).toBe(6e6);
      expect(ds.machNumber).toBe(0.3);
      expect(ds.surfaceCoverage).toBe('UPPER_AND_LOWER');
      expect(ds.upperSurface.length).toBe(23);
      expect(ds.lowerSurface.length).toBe(23);
      expect(isMonotonicNonDecreasing(ds.upperSurface)).toBe(true);
      expect(isMonotonicNonDecreasing(ds.lowerSurface)).toBe(true);
      expect(ds.applicabilityCaveat).toContain('M=0.3');
    }

    // NASA TMR Gregory & O'Reilly R&M 3726 (Re=2.88e6, upper only, photocopy warning)
    expect(NASA_TMR_GREGORY_RM3726_AOA0.upperSurface.length).toBe(25);
    expect(NASA_TMR_GREGORY_RM3726_AOA10.upperSurface.length).toBe(24);
    for (const ds of [NASA_TMR_GREGORY_RM3726_AOA0, NASA_TMR_GREGORY_RM3726_AOA10]) {
      expect(ds.reynoldsNumber).toBe(2.88e6);
      expect(ds.surfaceCoverage).toBe('UPPER_ONLY');
      expect(ds.lowerSurface.length).toBe(0);
      expect(isMonotonicNonDecreasing(ds.upperSurface)).toBe(true);
      expect(ds.applicabilityCaveat).toContain('REFERENCE_CONDITION_MISMATCH');
      expect(ds.headerWarnings.some(w => w.includes('photocopy'))).toBe(true);
    }
  });
});
