/**
 * SECP Phase 4 CFD — Mission M038
 * Physical Model Validation Closure, Experimental Evidence Recovery &
 * Uncertainty-Quantified CFD Qualification Test Suite
 *
 * Tests M38-01 .. M38-06:
 *   M38-01 Live near-wall omega_wall unclamp verification (h1=5e-6 -> dWall=2.5e-6 > 1e6 wall omega)
 *          & post-patch WALL_RESOLVED_LOW_RE vs AUTOMATIC_ALL_YPLUS parity
 *   M38-02 M038ValidationExtractor sorted Cp/Cf/radial BL profiles & Karman-Tsien shift
 *   M38-03 Fail-closed missing-input gates (Cf, AoA=4 Cp, formal GUM uncertainty, acceptance criterion)
 *   M38-04 Frozen canonical qualification & O-grid limits strictly preserved
 *   M38-05 Unclamped Roache GCI & drag decomposition identity on persisted M038 results
 *   M38-06 Standalone runM038IndependentAudit() passes 9/9 checks with verdict PHYSICAL_MODEL_DISCREPANCY_CONFIRMED
 */

import { describe, it, expect, beforeAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { AirfoilMeshGenerator, OGRID_DEFAULT_LIMITS } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { evaluateProductionQualificationGate } from '../../cfd3d/qualification/ProductionQualificationGate';
import {
  extractM038SurfaceAndBoundaryLayer,
  compareExtractedCpVsTmrDataset,
  summarizeFlatPlateCfSanity,
  applyKarmanTsienCompressibility
} from '../../cfd3d/diagnostics/M038ValidationExtractor';
import { runM038IndependentAudit } from '../../cfd3d/diagnostics/M038IndependentAudit';
import {
  NASA_TMR_LADSON_TM100526_RE6M_AOA0
} from '../../benchmark/cfd/NasaTmrCpReferenceData';
import {
  NASA_TMR_LADSON_TM4074_FORCE_FILE,
  evaluatePhysicalValidationGate
} from '../../benchmark/cfd/NasaTmrLadsonForceReferenceData';

const RHO = 1.225;
const MU = 2.041666666666667e-7; // Re = 6e6 for c = 1, U_inf = 1
const U_INF = 1.0;
const CHORD = 1.0;
const SPAN = 0.2;
const REF_AREA = CHORD * SPAN;
const ROOT = process.cwd();

describe('Phase 4 Mission M038 — Physical Model Validation Closure', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('M38-01: un-clamped low-Re wall distance (h1=5e-6, dWall=2.5e-6) achieves >1e6 wall omega and matches ALL_YPLUS cdV', () => {
    const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: CHORD,
      span: SPAN,
      farFieldRadius: 10.0,
      numSurfacePoints: 30,
      numNormalLayers: 72,
      numSpanwiseLayers: 1,
      firstCellHeight: 5e-6,
      growthRate: 1.22,
      freestreamSpeedMS: U_INF,
      angleOfAttackDeg: 0.0,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5
    });
    expect(report.accepted).toBe(true);

    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: RHO,
      viscosityPaS: MU
    });

    const solLowRe = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 12,
        continuityTol: 1e-4,
        momentumTol: 1e-2,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'WALL_RESOLVED_LOW_RE',
        upwindScheme: 'LINEAR_UPWIND'
      },
      { wallTurbulenceIntensity: 0.052, inletEddyViscosityRatio: 0.009 } as any,
      REF_AREA,
      U_INF
    );

    const wallCells = new Set<number>();
    for (const f of mesh.faces) {
      if (f.boundaryType.startsWith('WALL')) wallCells.add(f.ownerCellId);
    }
    const turbLowRe = solLowRe.turbulence;
    const omegaLowRe = turbLowRe?.omega;
    expect(omegaLowRe).toBeDefined();
    let maxWallOmega = 0;
    for (const cid of wallCells) {
      if (omegaLowRe![cid] > maxWallOmega) {
        maxWallOmega = omegaLowRe![cid];
      }
    }
    // Pre-patch 1e-5m dWall clamp limited omega_wall to ~1.33e5; true dWall=2.5e-6 produces ~1.8e6..2.13e6
    expect(maxWallOmega).toBeGreaterThan(1.0e6);

    const cfComp = JSON.parse(fs.readFileSync(path.join(ROOT, 'M038_CF_COMPARISON.json'), 'utf8'));
    expect(cfComp.nearWallPatchEvidence.lowReVsAllYplusRelativeCdVDiffPct).toBeLessThan(1.5);
  }, 60000);

  it('M38-02: M038ValidationExtractor extracts sorted Cp/Cf/radial BL profiles and Karman-Tsien shift', () => {
    const { mesh } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: CHORD,
      span: SPAN,
      farFieldRadius: 10.0,
      numSurfacePoints: 30,
      numNormalLayers: 30,
      numSpanwiseLayers: 1,
      firstCellHeight: 0.001201,
      growthRate: 1.295,
      freestreamSpeedMS: U_INF,
      angleOfAttackDeg: 0.0,
      farFieldUniformBlend: 0.6,
      leadingEdgeClusterStrength: 1.5
    });
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, {
      densityKgM3: RHO,
      viscosityPaS: MU
    });
    const sol = Fvm3DNavierStokesSolver.solve(
      binding,
      {
        maxIterations: 10,
        continuityTol: 1e-4,
        momentumTol: 1e-2,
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

    const turb = sol.turbulence;
    expect(turb).toBeDefined();
    const ext = extractM038SurfaceAndBoundaryLayer({
      mesh,
      pressure: sol.pressure,
      u: sol.velocity.u,
      v: sol.velocity.v,
      w: sol.velocity.w,
      k: turb!.k,
      omega: turb!.omega ?? [],
      nut: turb!.nut,
      f1: turb!.f1 ?? [],
      rho: RHO,
      mu: MU,
      uInf: U_INF,
      chord: CHORD,
      wallMode: 'AUTOMATIC_ALL_YPLUS'
    });

    expect(ext.upper.length).toBeGreaterThan(10);
    expect(ext.lower.length).toBeGreaterThan(10);
    expect(ext.teBase.length).toBe(1);
    for (let i = 1; i < ext.upper.length; i++) {
      expect(ext.upper[i].xOverC).toBeGreaterThanOrEqual(ext.upper[i - 1].xOverC);
    }
    expect(ext.radialProfiles.length).toBeGreaterThanOrEqual(8);
    expect(ext.radialProfiles[0].points.length).toBeGreaterThan(5);

    const cpComp = compareExtractedCpVsTmrDataset(ext, NASA_TMR_LADSON_TM100526_RE6M_AOA0);
    expect(Number.isFinite(cpComp.upper.rmseCp)).toBe(true);
    expect(Number.isFinite(cpComp.upper.karmanTsienM03RmseCp)).toBe(true);
    expect(Math.abs(applyKarmanTsienCompressibility(-1.0, 0.3))).toBeGreaterThan(1.0);

    const cfSan = summarizeFlatPlateCfSanity(ext, sol.monitors.viscousDragForceN / (0.5 * RHO * U_INF * U_INF * REF_AREA), 6e6);
    expect(cfSan.experimentalStatus).toBe('REFERENCE_DATA_UNAVAILABLE');
    expect(cfSan.strictlyNonValidationDisclaimer).toContain('NOT experimental NACA0012 validation data');
  }, 60000);

  it('M38-03: missing experimental Cf, AoA=4 Cp, formal GUM uncertainty & criterion stay strictly fail-closed', () => {
    const inv = JSON.parse(fs.readFileSync(path.join(ROOT, 'M038_EXPERIMENTAL_DATASET_INVENTORY.json'), 'utf8'));
    const cp = JSON.parse(fs.readFileSync(path.join(ROOT, 'M038_CP_COMPARISON.json'), 'utf8'));
    const cf = JSON.parse(fs.readFileSync(path.join(ROOT, 'M038_CF_COMPARISON.json'), 'utf8'));
    const expUnc = JSON.parse(fs.readFileSync(path.join(ROOT, 'M038_EXPERIMENTAL_UNCERTAINTY_REPORT.json'), 'utf8'));

    expect(inv.explicitInputCompletenessTokens.experimentalCfData).toBe('REFERENCE_DATA_UNAVAILABLE');
    expect(inv.explicitInputCompletenessTokens.experimentalCpAlpha4).toBe('REFERENCE_DATA_UNAVAILABLE');
    expect(inv.explicitInputCompletenessTokens.formalExperimentalUncertaintyBudget).toBe('UNCERTAINTY_INPUT_MISSING');
    expect(inv.explicitInputCompletenessTokens.validationAcceptanceCriterion).toBe('VALIDATION_ACCEPTANCE_CRITERION_UNDEFINED');
    expect(cp.alpha4CpStatus).toBe('REFERENCE_DATA_UNAVAILABLE');
    expect(cf.experimentalCfStatus).toBe('REFERENCE_DATA_UNAVAILABLE');
    expect(expUnc.formalGUMExpandedUncertaintyStatus).toBe('UNCERTAINTY_INPUT_MISSING');
    expect(NASA_TMR_LADSON_TM4074_FORCE_FILE.skinFrictionCfStatus).toBe('REFERENCE_DATA_UNAVAILABLE');

    const gateNoCrit = evaluatePhysicalValidationGate({
      solverConverged: true,
      numericalGciStatus: 'GCI_VALID',
      applicability: 'REFERENCE_CONDITIONALLY_MATCHED',
      isSyntheticReference: false,
      formalUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
      acceptanceCriterionDefined: false
    });
    expect(gateNoCrit.verdict).toBe('ACCEPTANCE_CRITERION_UNDEFINED');
    expect(gateNoCrit.physicalQualification).toBe('NOT_PROVEN');
    expect(gateNoCrit.productionCapable).toBe(false);
  });

  it('M38-04: frozen canonical qualification flags and OGRID_DEFAULT_LIMITS remain unmodified', () => {
    expect(OGRID_DEFAULT_LIMITS.maxNonOrthogonalityDeg).toBe(70);
    expect(OGRID_DEFAULT_LIMITS.maxSkewness).toBe(4);
    expect(OGRID_DEFAULT_LIMITS.maxEffectiveGrowthRate).toBe(1.3);
    expect(OGRID_DEFAULT_LIMITS.maxCellClosureError).toBe(1e-9);

    const rev = 'M038_FROZEN_CHECK';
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

    const results = JSON.parse(fs.readFileSync(path.join(ROOT, 'SECP-PHASE4-CFD-M038-RESULTS.json'), 'utf8'));
    expect(results.frozenInvariants.defaultConvectionScheme).toBe('FIRST_ORDER_UPWIND');
    expect(results.frozenInvariants.productionCapable).toBe(false);
    expect(results.frozenInvariants.physicalQualification).toBe('NOT_PROVEN');
    expect(results.frozenInvariants.thermalQualification).toBe('UNPROVEN');
  });

  it('M38-05: GCI never clamps p (oscillatory self-similar reported GCI_INVALID; monotonic nx satisfies Roache Fs=1.25)', () => {
    const gci = JSON.parse(fs.readFileSync(path.join(ROOT, 'M038_GRID_CONVERGENCE_AND_GCI.json'), 'utf8'));
    const selfCd = gci.studies.find((s: any) => s.studyId === 'SELF_SIMILAR_OGRID_AOA0_CD');
    const nxCd = gci.studies.find((s: any) => s.studyId === 'STREAMWISE_NX_H5E5_AOA0_CD');
    expect(selfCd.convergenceType).toBe('OSCILLATORY_CONVERGENCE');
    expect(selfCd.gciStatus).toBe('GCI_INVALID');
    expect(selfCd.observedOrderP).toBeNull();

    expect(nxCd.convergenceType).toBe('MONOTONIC_CONVERGING');
    expect(nxCd.gciStatus).toBe('GCI_VALID');
    const e21 = Math.abs((nxCd.f2 - nxCd.f1) / nxCd.f1);
    const expectedGciPct = (1.25 * e21 * 100) / (Math.pow(nxCd.r21, nxCd.observedOrderP) - 1);
    expect(Math.abs(expectedGciPct - nxCd.gciFinePct)).toBeLessThan(1e-6);
  });

  it('M38-06: independent audit passes all 9 checks with verdict PHYSICAL_MODEL_DISCREPANCY_CONFIRMED', () => {
    const audit = runM038IndependentAudit(ROOT);
    expect(audit.totalChecks).toBe(9);
    expect(audit.failedChecks).toBe(0);
    expect(audit.passedChecks).toBe(9);
    expect(audit.verdictMatches).toBe(true);
    expect(audit.independentVerdict).toBe('PHYSICAL_MODEL_DISCREPANCY_CONFIRMED');
  });
});
