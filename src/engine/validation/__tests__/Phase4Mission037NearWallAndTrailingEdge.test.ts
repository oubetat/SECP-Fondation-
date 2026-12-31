/**
 * SECP Phase 4 CFD — Mission M037
 * NACA0012 Near-Wall Resolution, Trailing-Edge Geometry & Drag Integration Closure
 *
 * Dedicated independent & adversarial test suite (M37-01 .. M37-24):
 *   M37-01 Fine h1 mesh generation accepted with default cornerMiterOffset=true (2e-4, 5e-5, 1e-5, 5e-6)
 *   M37-02 Pre-patch pathology reproduced when cornerMiterOffset=false (77.3°, 87.0°, skew 8.18)
 *   M37-03..05 No inverted cells, no degenerate cells, closure/skew/non-orth limits intact (no weakening)
 *   M37-06 y+ dimensional correctness (uTau = sqrt(tauW/rho), y+ = uTau*dWall/nu, percentiles)
 *   M37-07 SST wall-treatment compatibility (WALL_RESOLVED_LOW_RE accepts y+max<=5, rejects y+~100)
 *   M37-08..10 Independent force integration, pressure projection, viscous projection (incl. AoA != 0 wind axis)
 *   M37-11 Trailing-edge pressure extraction (zero-gradient vs linear extrapolation)
 *   M37-12 CDp / CDf & chordwise bucket decomposition identity
 *   M37-13 Farfield sensitivity mesh stability at fixed h1 (10c, 30c, 50c)
 *   M37-14..16 Reference applicability, missing uncertainty fail-closed, missing Cf fail-closed
 *   M37-17..19 AoA=0 baseline reproduction, AoA=4 reference applicability, AoA=10 wind-axis drag parity
 *   M37-20 Frozen qualification invariants preserved
 *   M37-21 Deterministic mesh generation (identical centroids/faces/quality across repeated calls)
 *   M37-22 NASA TMR revised sharp-TE variant closes TE gap (<1e-9 before min-base clamp) & rejects non-0012
 *   M37-23 No silent solver configuration fallback (turbulence-only bcSpec honored)
 *   M37-24 No quality-gate threshold weakening (OGRID_DEFAULT_LIMITS unchanged)
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import {
  AirfoilMeshGenerator,
  OGRID_DEFAULT_LIMITS
} from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { runIndependentForceAudit } from '../../cfd3d/diagnostics/IndependentForceAudit';
import { evaluateMeshWallShearAndAudit } from '../../cfd3d/solvers/rans/UnifiedWallShear';
import { evaluateProductionQualificationGate } from '../../cfd3d/qualification/ProductionQualificationGate';
import {
  NASA_TMR_LADSON_TM4074_FORCE_FILE,
  classifyReferenceApplicability,
  summarizeLadsonBandAtAlpha,
  evaluatePhysicalValidationGate
} from '../../benchmark/cfd/NasaTmrLadsonForceReferenceData';

const RHO = 1.225;
const MU = 2.041666666666667e-7; // Re = 6e6 for c = 1, U = 1
const U_INF = 1.0;
const CHORD = 1.0;
const SPAN = 0.2;
const REF_AREA = CHORD * SPAN;

describe('Phase 4 Mission M037 — Near-Wall Resolution, TE Geometry & Drag Integration Closure', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('M37-01 & M37-03..05: fine h1 O-grids pass canonical limits without weakening thresholds when cornerMiterOffset=true', () => {
    const cases: Array<[number, number, number, number]> = [
      [2e-4, 46, 10, 45],
      [5e-5, 55, 10, 45],
      [1e-5, 65, 10, 45],
      [5e-6, 72, 10, 45],
      [5e-6, 82, 30, 45],
      [5e-6, 88, 50, 45]
    ];
    for (const [h1, ny, R, maxNoBound] of cases) {
      const { report } = AirfoilMeshGenerator.generateOGridWithReport({
        airfoilDesignation: '0012', chord: CHORD, span: SPAN, farFieldRadius: R,
        numSurfacePoints: 40, numNormalLayers: ny, numSpanwiseLayers: 1,
        firstCellHeight: h1, growthRate: 1.22, freestreamSpeedMS: U_INF,
        angleOfAttackDeg: 0.0, farFieldUniformBlend: 0.6, leadingEdgeClusterStrength: 1.5
      });
      expect(report.cornerMiterOffsetApplied).toBe(true);
      expect(report.accepted).toBe(true);
      expect(report.quality.invertedCells).toBe(0);
      expect(report.quality.nonFiniteMetrics).toBe(0);
      expect(report.quality.negativeOrthogonalityFaces).toBe(0);
      expect(report.quality.maxNonOrthogonalityDeg).toBeLessThan(maxNoBound);
      expect(report.quality.maxSkewness).toBeLessThan(0.5);
      expect(report.quality.maxCellClosureError).toBeLessThanOrEqual(1e-9);
      expect(report.growthRateEffective).toBeLessThanOrEqual(1.3);
      expect(report.quality.maxAspectRatio2D).toBeGreaterThan(10);
    }
  });

  it('M37-02: disabling cornerMiterOffset reproduces the pre-patch TE corner pathology (77.3°, 87.0°, skew 8.18)', () => {
    const r2e4 = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012', chord: CHORD, span: SPAN, farFieldRadius: 10.0,
      numSurfacePoints: 40, numNormalLayers: 46, numSpanwiseLayers: 1,
      firstCellHeight: 2e-4, growthRate: 1.22, freestreamSpeedMS: U_INF,
      angleOfAttackDeg: 0.0, farFieldUniformBlend: 0.6, leadingEdgeClusterStrength: 1.5,
      cornerMiterOffset: false
    }).report;
    expect(r2e4.cornerMiterOffsetApplied).toBe(false);
    expect(r2e4.accepted).toBe(false);
    expect(r2e4.quality.maxNonOrthogonalityDeg).toBeGreaterThan(75.0);
    expect(r2e4.quality.maxSkewness).toBeGreaterThan(1.5);

    const r5e5 = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012', chord: CHORD, span: SPAN, farFieldRadius: 10.0,
      numSurfacePoints: 40, numNormalLayers: 55, numSpanwiseLayers: 1,
      firstCellHeight: 5e-5, growthRate: 1.22, freestreamSpeedMS: U_INF,
      angleOfAttackDeg: 0.0, farFieldUniformBlend: 0.6, leadingEdgeClusterStrength: 1.5,
      cornerMiterOffset: false
    }).report;
    expect(r5e5.accepted).toBe(false);
    expect(r5e5.quality.maxNonOrthogonalityDeg).toBeGreaterThan(85.0);
    expect(r5e5.quality.maxSkewness).toBeGreaterThan(7.0);
  });

  it('M37-24: canonical OGRID_DEFAULT_LIMITS remain strictly unweakened', () => {
    expect(OGRID_DEFAULT_LIMITS.maxNonOrthogonalityDeg).toBe(70);
    expect(OGRID_DEFAULT_LIMITS.maxSkewness).toBe(4);
    expect(OGRID_DEFAULT_LIMITS.maxEffectiveGrowthRate).toBe(1.3);
    expect(OGRID_DEFAULT_LIMITS.maxCellClosureError).toBe(1e-9);
  });

  it('M37-21: mesh generation is bit-deterministic across repeated calls', () => {
    const cfg = {
      airfoilDesignation: '0012', chord: CHORD, span: SPAN, farFieldRadius: 10.0,
      numSurfacePoints: 40, numNormalLayers: 55, numSpanwiseLayers: 1,
      firstCellHeight: 5e-5, growthRate: 1.22, freestreamSpeedMS: U_INF,
      angleOfAttackDeg: 0.0, farFieldUniformBlend: 0.6, leadingEdgeClusterStrength: 1.5
    };
    const a = AirfoilMeshGenerator.generateOGridWithReport(cfg);
    const b = AirfoilMeshGenerator.generateOGridWithReport(cfg);
    expect(a.report.quality.maxNonOrthogonalityDeg).toBe(b.report.quality.maxNonOrthogonalityDeg);
    expect(a.report.quality.maxSkewness).toBe(b.report.quality.maxSkewness);
    expect(a.mesh.cells.length).toBe(b.mesh.cells.length);
    for (let i = 0; i < a.mesh.cells.length; i++) {
      expect(a.mesh.cells[i].centroid.x).toBe(b.mesh.cells[i].centroid.x);
      expect(a.mesh.cells[i].centroid.y).toBe(b.mesh.cells[i].centroid.y);
      expect(a.mesh.cells[i].volume).toBe(b.mesh.cells[i].volume);
    }
  });

  it('M37-22: NASA_TMR_REVISED_SHARP_TE variant closes analytical TE gap and rejects non-0012 airfoils', () => {
    expect(() =>
      AirfoilMeshGenerator.generateOGridWithReport({
        airfoilDesignation: '2412', chord: CHORD, span: SPAN, farFieldRadius: 10.0,
        numSurfacePoints: 40, numNormalLayers: 39, numSpanwiseLayers: 1,
        firstCellHeight: 5e-4, growthRate: 1.22,
        geometryVariant: 'NASA_TMR_REVISED_SHARP_TE'
      })
    ).toThrow(/NASA_TMR_REVISED_SHARP_TE/);

    const sharp = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012', chord: CHORD, span: SPAN, farFieldRadius: 10.0,
      numSurfacePoints: 40, numNormalLayers: 72, numSpanwiseLayers: 1,
      firstCellHeight: 5e-6, growthRate: 1.22, farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5, geometryVariant: 'NASA_TMR_REVISED_SHARP_TE',
      trailingEdgeGapFraction: 0.0
    }).report;
    expect(sharp.geometryVariant).toBe('NASA_TMR_REVISED_SHARP_TE');
    expect(sharp.trailingEdge.existingGap).toBeLessThan(1e-9);
    expect(sharp.trailingEdge.finalGap).toBeCloseTo(1e-5, 10);
    expect(sharp.accepted).toBe(true);
  });

  it('M37-06 & M37-07: y+ dimensional correctness and SST wall-treatment compatibility fail-closed checks', () => {
    // Coarse h1=8.96e-4 -> high y+ (~100) must fail WALL_RESOLVED_LOW_RE
    const coarse = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012', chord: CHORD, span: SPAN, farFieldRadius: 10.0,
      numSurfacePoints: 40, numNormalLayers: 39, numSpanwiseLayers: 1,
      firstCellHeight: 8.96e-4, growthRate: 1.22, farFieldUniformBlend: 0.6, leadingEdgeClusterStrength: 1.5
    }).mesh;
    const nC = coarse.cells.length;
    const uC: number[] = new Array(nC).fill(1.0);
    const vC: number[] = new Array(nC).fill(0.0);
    const wC: number[] = new Array(nC).fill(0.0);
    const coarseAudit = evaluateMeshWallShearAndAudit(coarse, uC, vC, wC, RHO, MU, 'WALL_RESOLVED_LOW_RE');
    expect(coarseAudit.yPlus.max).toBeGreaterThan(20.0);
    expect(coarseAudit.wallTreatmentEvidence.compatible).toBe(false);

    // Fine h1=5e-6 -> low y+ (<= 5) must pass WALL_RESOLVED_LOW_RE and match independent audit
    const fine = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012', chord: CHORD, span: SPAN, farFieldRadius: 10.0,
      numSurfacePoints: 40, numNormalLayers: 72, numSpanwiseLayers: 1,
      firstCellHeight: 5e-6, growthRate: 1.22, farFieldUniformBlend: 0.6, leadingEdgeClusterStrength: 1.5
    }).mesh;
    const nF = fine.cells.length;
    const uF: number[] = new Array(nF).fill(0.3);
    const vF: number[] = new Array(nF).fill(0.0);
    const wF: number[] = new Array(nF).fill(0.0);
    const pF: number[] = new Array(nF).fill(0.0);
    const fineAudit = evaluateMeshWallShearAndAudit(fine, uF, vF, wF, RHO, MU, 'WALL_RESOLVED_LOW_RE');
    const indFine = runIndependentForceAudit({
      mesh: fine, pressure: pF, u: uF, v: vF, w: wF,
      rho: RHO, mu: MU, uInf: U_INF, aoaDeg: 0.0, chord: CHORD,
      referenceAreaM2: REF_AREA, wallMode: 'WALL_RESOLVED_LOW_RE'
    });
    expect(fineAudit.yPlus.max).toBeLessThanOrEqual(5.0);
    expect(fineAudit.wallTreatmentEvidence.compatible).toBe(true);
    expect(indFine.yPlus.min).toBeLessThanOrEqual(indFine.yPlus.median);
    expect(indFine.yPlus.median).toBeLessThanOrEqual(indFine.yPlus.p95);
    expect(indFine.yPlus.p95).toBeLessThanOrEqual(indFine.yPlus.max);
    expect(Math.abs(indFine.yPlus.mean - fineAudit.yPlus.mean)).toBeLessThan(1e-10);
  });

  it('M37-08..12 & M37-19: independent force audit & solver wind-axis pressureDragForceN/viscousDragForceN agree at AoA=10 deg', () => {
    const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012', chord: CHORD, span: SPAN, farFieldRadius: 10.0,
      numSurfacePoints: 30, numNormalLayers: 30, numSpanwiseLayers: 1,
      firstCellHeight: 0.001201, growthRate: 1.295, freestreamSpeedMS: U_INF,
      angleOfAttackDeg: 10.0, farFieldUniformBlend: 0.6, leadingEdgeClusterStrength: 1.5
    });
    expect(report.accepted).toBe(true);
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: RHO, viscosityPaS: MU
    });
    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 40,
        continuityTol: 1e-4,
        momentumTol: 1.5e-2,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND'
      },
      { wallTurbulenceIntensity: 0.052, inletEddyViscosityRatio: 0.009 } as any,
      REF_AREA,
      U_INF
    );

    const audit = runIndependentForceAudit({
      mesh, pressure: sol.pressure, u: sol.velocity.u, v: sol.velocity.v, w: sol.velocity.w,
      rho: RHO, mu: MU, uInf: U_INF, aoaDeg: 10.0, chord: CHORD,
      referenceAreaM2: REF_AREA, wallMode: 'AUTOMATIC_ALL_YPLUS'
    });
    expect(audit.duplicateWallFaceCount).toBe(0);
    expect(audit.surfaceClosureNormOverArea).toBeLessThan(1e-12);

    // Wind-axis drag decomposition parity (verifies M037 solver fix for pressureDragForceN / viscousDragForceN)
    const m = sol.monitors;
    const sumDrag = m.pressureDragForceN + m.viscousDragForceN;
    expect(Math.abs(sumDrag - m.dragForceN)).toBeLessThan(1e-12);
    expect(Math.abs(m.pressureDragForceN - audit.windAxis.pressureDragN)).toBeLessThan(1e-12);
    expect(Math.abs(m.viscousDragForceN - audit.windAxis.viscousDragN)).toBeLessThan(1e-12);
    expect(Math.abs(audit.coefficients.cdTotal - m.dragCoefficientCd)).toBeLessThan(1e-12);
    expect(Math.abs(audit.coefficients.clTotal - m.liftCoefficientCl)).toBeLessThan(1e-12);

    // Bucket decomposition sums identically to total CDp and CDf
    const bucketCdP = audit.chordwiseBuckets.reduce((s, b) => s + b.cdPressure, 0);
    const bucketCdV = audit.chordwiseBuckets.reduce((s, b) => s + b.cdViscous, 0);
    expect(Math.abs(bucketCdP - audit.coefficients.cdPressure)).toBeLessThan(1e-12);
    expect(Math.abs(bucketCdV - audit.coefficients.cdViscous)).toBeLessThan(1e-12);

    // TE base extraction is populated and finite
    expect(audit.surfaceBreakdown.teBase.faceCount).toBe(1);
    expect(Number.isFinite(audit.surfaceBreakdown.teBase.cpZeroGrad!)).toBe(true);
    expect(Number.isFinite(audit.surfaceBreakdown.teBase.cpLinearExtrap!)).toBe(true);
  }, 90000);

  it('M37-13 & M37-17: farfield 10c/30c/50c valid at fixed h1 and M036 AoA=0 baseline reproduced', () => {
    for (const [R, ny] of [[10, 46], [30, 52], [50, 55]] as const) {
      const r = AirfoilMeshGenerator.generateOGridWithReport({
        airfoilDesignation: '0012', chord: CHORD, span: SPAN, farFieldRadius: R,
        numSurfacePoints: 40, numNormalLayers: ny, numSpanwiseLayers: 1,
        firstCellHeight: 2e-4, growthRate: 1.22, freestreamSpeedMS: U_INF,
        angleOfAttackDeg: 0.0, farFieldUniformBlend: 0.6, leadingEdgeClusterStrength: 1.5
      }).report;
      expect(r.accepted).toBe(true);
      expect(r.quality.maxNonOrthogonalityDeg).toBeLessThan(45.0);
    }

    // M036 AoA=0 baseline reproduction with cornerMiterOffset=false matches reported CD=0.009413
    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012', chord: CHORD, span: SPAN, farFieldRadius: 10.0,
      numSurfacePoints: 40, numNormalLayers: 39, numSpanwiseLayers: 1,
      firstCellHeight: 0.0008958758558466506, growthRate: 1.22,
      freestreamSpeedMS: U_INF, angleOfAttackDeg: 0.0,
      farFieldUniformBlend: 0.6, leadingEdgeClusterStrength: 1.5,
      cornerMiterOffset: false
    });
    const sol = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU }),
      {
        maxIterations: 150, continuityTol: 1e-4, momentumTol: 1e-2,
        underRelaxationVelocity: 0.5, underRelaxationPressure: 0.2,
        useTurbulenceModel: true, turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS', upwindScheme: 'LINEAR_UPWIND'
      },
      undefined, REF_AREA, U_INF
    );
    expect(sol.converged).toBe(true);
    expect(sol.totalIterations).toBe(79);
    expect(Math.abs(sol.monitors.dragCoefficientCd - 0.009413)).toBeLessThan(1e-5);
  }, 90000);

  it('M37-14..16, M37-18, M37-20 & M37-23: fail-closed reference/uncertainty/Cf gates, turbulence bcSpec, and frozen invariants', () => {
    const ladson4 = summarizeLadsonBandAtAlpha(4.0, 0.25);
    expect(ladson4.sampleCount).toBe(3);
    expect(ladson4.cdMean).toBeCloseTo(0.008387, 5);
    expect(NASA_TMR_LADSON_TM4074_FORCE_FILE.skinFrictionCfStatus).toBe('REFERENCE_DATA_UNAVAILABLE');
    expect(NASA_TMR_LADSON_TM4074_FORCE_FILE.formalUncertaintyStatus).toBe('UNCERTAINTY_INPUT_MISSING');

    const missCf = evaluatePhysicalValidationGate({
      solverConverged: true,
      numericalGciStatus: 'GCI_VALID',
      applicability: 'REFERENCE_DATA_UNAVAILABLE',
      isSyntheticReference: false,
      formalUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
      acceptanceCriterionDefined: true
    });
    expect(missCf.verdict).toBe('REFERENCE_DATA_UNAVAILABLE');

    const missUnc = evaluatePhysicalValidationGate({
      solverConverged: true,
      numericalGciStatus: 'GCI_VALID',
      applicability: classifyReferenceApplicability(
        { reynoldsNumber: 6e6, machNumber: 0.15, angleOfAttackDeg: 0, hasVerbatimData: true, provenanceVerified: true, transitionMatched: true },
        { reynoldsNumber: 6e6, machNumber: 0.15, angleOfAttackDeg: 0 }
      ),
      isSyntheticReference: false,
      formalUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
      acceptanceCriterionDefined: true
    });
    expect(missUnc.verdict).toBe('UNCERTAINTY_INPUT_MISSING');

    // M37-23: turbulence-only bcSpec is not silently dropped
    const { mesh, report: r23 } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012', chord: CHORD, span: SPAN, farFieldRadius: 10.0,
      numSurfacePoints: 30, numNormalLayers: 30, numSpanwiseLayers: 1,
      firstCellHeight: 0.001201, growthRate: 1.295, freestreamSpeedMS: U_INF,
      angleOfAttackDeg: 0.0, farFieldUniformBlend: 0.6, leadingEdgeClusterStrength: 1.5
    });
    expect(r23.accepted).toBe(true);
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: RHO, viscosityPaS: MU });
    const cfgBase = {
      maxIterations: 6, continuityTol: 1e-4, momentumTol: 1e-2,
      underRelaxationVelocity: 0.5, underRelaxationPressure: 0.2,
      useTurbulenceModel: true, turbulenceScheme: 'SST_K_OMEGA' as const,
      wallTreatment: 'AUTOMATIC_ALL_YPLUS' as const, upwindScheme: 'FIRST_ORDER_UPWIND' as const
    };
    const solDef = Fvm3DNavierStokesSolver.solve(binding, cfgBase, undefined, REF_AREA, U_INF);
    const solTmr = Fvm3DNavierStokesSolver.solve(
      binding, cfgBase, { wallTurbulenceIntensity: 0.052, inletEddyViscosityRatio: 0.009 } as any, REF_AREA, U_INF
    );
    const kResDef = solDef.convergenceAudit?.turbulence?.kResidual;
    const kResTmr = solTmr.convergenceAudit?.turbulence?.kResidual;
    const kDefOuter = solDef.turbulence?.k?.[solDef.turbulence.k.length - 1] ?? 0;
    const kTmrOuter = solTmr.turbulence?.k?.[solTmr.turbulence.k.length - 1] ?? 0;
    expect(kResDef).toBeDefined();
    expect(kResTmr).toBeDefined();
    expect(kTmrOuter).toBeLessThan(kDefOuter * 0.5);
    expect(kResTmr).not.toBe(kResDef);

    // M37-20: frozen invariants preserved
    const rev = 'M037_VERIFIED_REV';
    const gate = evaluateProductionQualificationGate({
      expectedRevisionHash: rev,
      stages: {
        typeScriptBuildValidation: { status: 'PASS', revisionHash: rev },
        unitAndRegressionTests: { status: 'PASS', revisionHash: rev },
        meshValidity: { status: 'PASS', revisionHash: rev },
        numericalConvergence: { status: 'PARTIAL', revisionHash: rev },
        benchmarkValidation: { status: 'FAIL', revisionHash: rev },
        gridConvergence: { status: 'PARTIAL', revisionHash: rev },
        physicalQualification: { status: 'NOT_PROVEN', revisionHash: rev },
        thermalQualification: { status: 'UNPROVEN', revisionHash: rev }
      }
    });
    expect(gate.productionCapable).toBe(false);
    expect(gate.physicalQualification).toBe('NOT_PROVEN');
    expect(gate.thermalQualification).toBe('UNPROVEN');

    const solDefaultScheme = Fvm3DNavierStokesSolver.solve(
      binding,
      { maxIterations: 2, continuityTol: 1e-4, momentumTol: 1e-2, underRelaxationVelocity: 0.5, underRelaxationPressure: 0.2, useTurbulenceModel: false } as any,
      undefined, REF_AREA, U_INF
    );
    expect(solDefaultScheme.convergenceAudit?.momentumReconstructionDiagnostics?.scheme).toBe('FIRST_ORDER_UPWIND');
  }, 60000);
});
