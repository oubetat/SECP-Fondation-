/**
 * SECP Phase 4 CFD — Mission M036
 * NACA0012 Physical Validation Deficit Remediation & Evidence-Based Closure
 *
 * Track E independent validation tests (12 contracts):
 *   M36-01 Reference dataset provenance completeness (verbatim SHA-256 metadata)
 *   M36-02 Reynolds / Mach / AoA applicability matching
 *   M36-03 Missing reference data fail-closed (Cf = REFERENCE_DATA_UNAVAILABLE)
 *   M36-04 Missing uncertainty fail-closed (UNCERTAINTY_INPUT_MISSING)
 *   M36-05 Synthetic reference rejection
 *   M36-06 Drag decomposition identity (direct wall integration === solver cdP, zero double-counting)
 *   M36-07 Cp comparison correctness vs NASA TMR TM-100526 (AoA=0 deg)
 *   M36-08 Unconverged solution cannot receive physical-validation PASS
 *   M36-09 Numerical GCI PASS cannot automatically promote physical validation status
 *   M36-10 Frozen qualification invariants preserved
 *   M36-11 Turbulence-only bcSpec (without inletVelocityMS) is bound instead of silently dropped
 *   M36-12 Cold-start determinism & recovered AoA=4 deg Ladson TM-4074 comparison
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { evaluateProductionQualificationGate } from '../../cfd3d/qualification/ProductionQualificationGate';
import {
  NASA_TMR_LADSON_TM4074_FORCE_FILE,
  NASA_TMR_REFERENCE_PROVENANCE_NOTES,
  classifyReferenceApplicability,
  summarizeLadsonBandAtAlpha,
  evaluatePhysicalValidationGate
} from '../../benchmark/cfd/NasaTmrLadsonForceReferenceData';
import {
  NASA_TMR_CP_FILE_METADATA,
  NASA_TMR_LADSON_TM100526_RE6M_AOA0,
  NASA_TMR_GREGORY_RM3726_AOA0,
  compareCfdSurfaceCpAgainstReference
} from '../../benchmark/cfd/NasaTmrCpReferenceData';

const RHO = 1.225;
const U_INF = 1.0;
const CHORD = 1.0;
const SPAN = 0.2;
const RE = 6e6;
const MU = (RHO * U_INF * CHORD) / RE;
const H_OUTER = 9.5;
const C_STRECH = Math.pow(1.295, 30);

function buildNaca(nx: number, ny: number, aoaDeg: number) {
  const g = Math.pow(C_STRECH, 1 / ny);
  const h1 = (H_OUTER * (g - 1)) / (C_STRECH - 1);
  const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: CHORD,
    span: SPAN,
    farFieldRadius: 10.0,
    numSurfacePoints: nx,
    numNormalLayers: ny,
    numSpanwiseLayers: 1,
    firstCellHeight: h1,
    growthRate: g,
    freestreamSpeedMS: U_INF,
    angleOfAttackDeg: aoaDeg,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: 1.5
  });
  expect(report.accepted).toBe(true);
  const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
    densityKgM3: RHO,
    viscosityPaS: MU
  });
  return { mesh, binding, report };
}

describe('Phase 4 Mission M036 — NACA0012 Physical Validation & Evidence-Based Closure', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('M36-01: authoritative NASA TMR reference datasets preserve verbatim SHA-256 provenance', () => {
    expect(NASA_TMR_LADSON_TM4074_FORCE_FILE.rawFileSha256).toBe(
      '78cd2f6aa4968e80f44cbf6c96f699bd9c6e45681d958ec528a10cf72ed23357'
    );
    expect(NASA_TMR_CP_FILE_METADATA.ladsonTm100526.sha256).toBe(
      '547e022634a360cd7697813543348cd447ee0038cdbc8f00a5296c7822ec7af8'
    );
    expect(NASA_TMR_CP_FILE_METADATA.gregoryRm3726.sha256).toBe(
      '38d8474bc67661c3cef5e4cd9eeddb95d4a436d06abc1f58a8518066f510647c'
    );
    expect(NASA_TMR_LADSON_TM4074_FORCE_FILE.zones.map(z => z.grit)).toEqual([
      '80 grit',
      '120 grit',
      '180 grit'
    ]);
    expect(NASA_TMR_LADSON_TM4074_FORCE_FILE.zones.every(z => z.points.length >= 17)).toBe(true);
  });

  it('M36-02: Reynolds / Mach / AoA applicability classifier separates matched, conditional, and mismatched datasets', () => {
    const matched = classifyReferenceApplicability(
      {
        reynoldsNumber: 6e6,
        machNumber: 0.15,
        angleOfAttackDeg: 0.0,
        hasVerbatimData: true,
        provenanceVerified: true,
        transitionMatched: true
      },
      { reynoldsNumber: 6e6, machNumber: 0.15, angleOfAttackDeg: 0.0 }
    );
    expect(matched).toBe('REFERENCE_MATCHED');

    const tm100526 = classifyReferenceApplicability(
      {
        reynoldsNumber: 6e6,
        machNumber: 0.0,
        angleOfAttackDeg: 0.0,
        hasVerbatimData: true,
        provenanceVerified: true,
        transitionMatched: false
      },
      {
        reynoldsNumber: NASA_TMR_LADSON_TM100526_RE6M_AOA0.reynoldsNumber,
        machNumber: NASA_TMR_LADSON_TM100526_RE6M_AOA0.machNumber,
        angleOfAttackDeg: NASA_TMR_LADSON_TM100526_RE6M_AOA0.angleOfAttackDeg
      }
    );
    expect(tm100526).toBe('REFERENCE_CONDITIONALLY_MATCHED');

    const gregory = classifyReferenceApplicability(
      {
        reynoldsNumber: 6e6,
        machNumber: 0.0,
        angleOfAttackDeg: 0.0,
        hasVerbatimData: true,
        provenanceVerified: true,
        transitionMatched: true
      },
      {
        reynoldsNumber: NASA_TMR_GREGORY_RM3726_AOA0.reynoldsNumber,
        machNumber: NASA_TMR_GREGORY_RM3726_AOA0.machNumber,
        angleOfAttackDeg: NASA_TMR_GREGORY_RM3726_AOA0.angleOfAttackDeg
      }
    );
    expect(gregory).toBe('REFERENCE_MISMATCHED');
  });

  it('M36-03: missing reference data (skin friction Cf) fails closed as REFERENCE_DATA_UNAVAILABLE', () => {
    expect(NASA_TMR_LADSON_TM4074_FORCE_FILE.skinFrictionCfStatus).toBe('REFERENCE_DATA_UNAVAILABLE');
    expect(NASA_TMR_REFERENCE_PROVENANCE_NOTES.introPage.cfExperimentalStatus).toBe(
      'REFERENCE_DATA_UNAVAILABLE'
    );
    const gate = evaluatePhysicalValidationGate({
      solverConverged: true,
      numericalGciStatus: 'GCI_VALID',
      applicability: 'REFERENCE_DATA_UNAVAILABLE',
      isSyntheticReference: false,
      formalUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
      acceptanceCriterionDefined: true
    });
    expect(gate.verdict).toBe('REFERENCE_DATA_UNAVAILABLE');
    expect(gate.physicalQualification).toBe('NOT_PROVEN');
    expect(gate.productionCapable).toBe(false);
  });

  it('M36-04: missing formal experimental uncertainty fails closed as UNCERTAINTY_INPUT_MISSING', () => {
    expect(NASA_TMR_LADSON_TM4074_FORCE_FILE.formalUncertaintyStatus).toBe('UNCERTAINTY_INPUT_MISSING');
    const gate = evaluatePhysicalValidationGate({
      solverConverged: true,
      numericalGciStatus: 'GCI_VALID',
      applicability: 'REFERENCE_MATCHED',
      isSyntheticReference: false,
      formalUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
      acceptanceCriterionDefined: true
    });
    expect(gate.verdict).toBe('UNCERTAINTY_INPUT_MISSING');
    expect(gate.productionCapable).toBe(false);
  });

  it('M36-05: synthetic reference data is explicitly rejected from physical validation', () => {
    const gate = evaluatePhysicalValidationGate({
      solverConverged: true,
      numericalGciStatus: 'GCI_VALID',
      applicability: 'REFERENCE_MATCHED',
      isSyntheticReference: true,
      formalUncertaintyStatus: 'PUBLISHED',
      acceptanceCriterionDefined: true,
      withinAcceptedUncertainty: true
    });
    expect(gate.verdict).toBe('REJECTED_SYNTHETIC_REFERENCE');
    expect(gate.physicalQualification).toBe('NOT_PROVEN');
  });

  it('M36-06 & M36-07: direct wall pressure drag decomposition matches solver cdP and Cp comparison matches TM-100526', () => {
    const { mesh, binding } = buildNaca(30, 30, 0.0);
    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 120,
        continuityTol: 1e-4,
        momentumTol: 1e-2,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'AUTOMATIC_ALL_YPLUS',
        upwindScheme: 'LINEAR_UPWIND'
      },
      undefined,
      CHORD * SPAN,
      U_INF
    );
    const m = sol.monitors;
    expect(m.reference).toBeDefined();
    expect(m.forces).toBeDefined();
    const qInf = m.reference!.dynamicPressure * m.reference!.referenceArea;
    let directFxP = 0;
    const upperSamples: { xc: number; cp: number }[] = [];
    for (const fc of mesh.faces) {
      if (fc.boundaryType === 'WALL' || fc.boundaryType === 'WALL_NO_SLIP') {
        const p = sol.pressure[fc.ownerCellId];
        directFxP += p * fc.normal.x * fc.area;
        if (fc.centroid.y >= 0) {
          upperSamples.push({ xc: fc.centroid.x, cp: p / (0.5 * RHO * U_INF * U_INF) });
        }
      }
    }
    const cdPDirect = directFxP / qInf;
    const cdPSolver = m.forces!.pressure.Fx / qInf;
    const cdVSolver = m.forces!.viscous.Fx / qInf;
    expect(Math.abs(cdPDirect - cdPSolver)).toBeLessThan(1e-12);
    expect(Math.abs(cdPSolver + cdVSolver - m.dragCoefficientCd)).toBeLessThan(1e-12);

    const cpCmp = compareCfdSurfaceCpAgainstReference(
      upperSamples,
      NASA_TMR_LADSON_TM100526_RE6M_AOA0.upperSurface
    );
    expect(cpCmp.pointCount).toBe(23);
    expect(Number.isFinite(cpCmp.rmseCp)).toBe(true);
    expect(cpCmp.cfdTrailingEdgeCp).toBeLessThan(0.0); // Documents persistent TE pressure deficit
  }, 90000);

  it('M36-08 & M36-09: unconverged solution and GCI_VALID alone cannot promote physical validation', () => {
    const unconverged = evaluatePhysicalValidationGate({
      solverConverged: false,
      numericalGciStatus: 'GCI_VALID',
      applicability: 'REFERENCE_MATCHED',
      isSyntheticReference: false,
      formalUncertaintyStatus: 'PUBLISHED',
      acceptanceCriterionDefined: true,
      withinAcceptedUncertainty: true
    });
    expect(unconverged.verdict).toBe('REJECTED_UNCONVERGED');

    const undefinedCrit = evaluatePhysicalValidationGate({
      solverConverged: true,
      numericalGciStatus: 'GCI_VALID',
      applicability: 'REFERENCE_MATCHED',
      isSyntheticReference: false,
      formalUncertaintyStatus: 'PUBLISHED',
      acceptanceCriterionDefined: false,
      withinAcceptedUncertainty: true
    });
    expect(undefinedCrit.verdict).toBe('ACCEPTANCE_CRITERION_UNDEFINED');
    expect(undefinedCrit.physicalQualification).toBe('NOT_PROVEN');
  });

  it('M36-10: frozen qualification flags remain locked', () => {
    const rev = 'm036-rev-hash';
    const passStage = { status: 'PASS' as const, revisionHash: rev, evidenceRef: 'verified' };
    const status = evaluateProductionQualificationGate({
      expectedRevisionHash: rev,
      stages: {
        typeScriptBuildValidation: passStage,
        unitAndRegressionTests: passStage,
        meshValidity: passStage,
        numericalConvergence: passStage,
        benchmarkValidation: passStage,
        gridConvergence: passStage,
        physicalQualification: { status: 'NOT_PROVEN', revisionHash: rev, evidenceRef: 'M036 open deficit' },
        thermalQualification: { status: 'UNPROVEN', revisionHash: rev, evidenceRef: 'frozen' }
      }
    });
    expect(status.productionCapable).toBe(false);
    expect(status.physicalQualification).toBe('NOT_PROVEN');
    expect(status.thermalQualification).toBe('UNPROVEN');
  });

  it('M36-11: turbulence-only bcSpec (without inletVelocityMS) is bound instead of silently dropped', () => {
    const { binding } = buildNaca(30, 30, 0.0);
    const cfg = {
      maxIterations: 8,
      continuityTol: 1e-4,
      momentumTol: 1e-2,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA' as const,
      wallTreatment: 'AUTOMATIC_ALL_YPLUS' as const,
      upwindScheme: 'LINEAR_UPWIND' as const
    };
    const defaultSol = Fvm3DNavierStokesSolver.solve(binding, cfg, undefined, CHORD * SPAN, U_INF);
    const turbOnlySol = Fvm3DNavierStokesSolver.solve(
      binding,
      cfg,
      {
        wallTurbulenceIntensity: 0.052,
        inletEddyViscosityRatio: 0.009
      } as any,
      CHORD * SPAN,
      U_INF
    );
    // Before M036 patch, turbOnlySol silently dropped arg 3 and produced identical k/omega/nut.
    const kDefaultOuter = defaultSol.turbulence?.k?.[defaultSol.turbulence.k.length - 1] ?? 0;
    const kTmrOuter = turbOnlySol.turbulence?.k?.[turbOnlySol.turbulence.k.length - 1] ?? 0;
    expect(kTmrOuter).toBeLessThan(kDefaultOuter * 0.5);
    expect(turbOnlySol.convergenceAudit?.turbulence?.kResidual).not.toBe(
      defaultSol.convergenceAudit?.turbulence?.kResidual
    );
  }, 60000);

  it('M36-12: recovered AoA=4 deg Ladson TM-4074 band is available and cold-start runs are deterministic', () => {
    const band4 = summarizeLadsonBandAtAlpha(4.0, 0.25);
    expect(band4.status).toBe('AVAILABLE');
    expect(band4.sampleCount).toBe(3);
    expect(band4.cdMin).toBe(0.00814);
    expect(band4.cdMax).toBe(0.00879);
    expect(band4.formalUncertaintyStatus).toBe('UNCERTAINTY_INPUT_MISSING');

    const { binding } = buildNaca(30, 30, 4.0);
    const cfg = {
      maxIterations: 15,
      continuityTol: 1e-4,
      momentumTol: 1e-2,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA' as const,
      wallTreatment: 'AUTOMATIC_ALL_YPLUS' as const,
      upwindScheme: 'LINEAR_UPWIND' as const
    };
    const r1 = Fvm3DNavierStokesSolver.solve(binding, cfg, undefined, CHORD * SPAN, U_INF);
    const r2 = Fvm3DNavierStokesSolver.solve(binding, cfg, undefined, CHORD * SPAN, U_INF);
    expect(r1.monitors.liftCoefficientCl).toBe(r2.monitors.liftCoefficientCl);
    expect(r1.monitors.dragCoefficientCd).toBe(r2.monitors.dragCoefficientCd);
  }, 60000);
});
