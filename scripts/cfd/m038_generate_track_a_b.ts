/**
 * SECP Phase 4 CFD — Mission M038
 * Track A (Experimental Evidence Inventory, Verbatim Reference Records, Provenance Manifest)
 * & Track B (Formal Reference-to-CFD Configuration Mapping)
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import {
  NASA_TMR_LADSON_TM4074_FORCE_FILE,
  NASA_TMR_REFERENCE_PROVENANCE_NOTES,
  summarizeLadsonBandAtAlpha
} from '../../src/engine/benchmark/cfd/NasaTmrLadsonForceReferenceData';
import {
  NASA_TMR_CP_FILE_METADATA,
  NASA_TMR_LADSON_TM100526_RE6M_AOA0,
  NASA_TMR_LADSON_TM100526_RE6M_AOA10,
  NASA_TMR_GREGORY_RM3726_AOA0,
  NASA_TMR_GREGORY_RM3726_AOA10
} from '../../src/engine/benchmark/cfd/NasaTmrCpReferenceData';
import { SstKomegaConstants } from '../../src/engine/cfd3d/solvers/rans/SstKomegaConstants';
import { OGRID_DEFAULT_LIMITS } from '../../src/engine/cfd3d/mesh/AirfoilMeshGenerator';

const ROOT = process.cwd();
const REF_DIR = path.join(ROOT, 'm038_evidence', 'reference_data');
fs.mkdirSync(REF_DIR, { recursive: true });

function sha256File(filePath: string): { bytes: number; sha256: string } {
  const buf = fs.readFileSync(filePath);
  return {
    bytes: buf.length,
    sha256: crypto.createHash('sha256').update(buf).digest('hex')
  };
}

function writeJson(filePath: string, data: unknown): { path: string; bytes: number; sha256: string } {
  const text = JSON.stringify(data, null, 2) + '\n';
  fs.writeFileSync(filePath, text, 'utf8');
  const meta = sha256File(filePath);
  return {
    path: path.relative(ROOT, filePath).replace(/\\/g, '/'),
    bytes: meta.bytes,
    sha256: meta.sha256
  };
}

const timestampIso = new Date().toISOString();

const ladsonForceRecord = {
  recordId: 'M038_REF_CLCD_LADSON_TM4074',
  provenanceOrigin: 'Verbatim embedded dataset from M036 curl download of CLCD_Ladson_expdata.dat',
  sourceUrl: NASA_TMR_LADSON_TM4074_FORCE_FILE.sourceUrl,
  upstreamRawFileSha256: NASA_TMR_LADSON_TM4074_FORCE_FILE.rawFileSha256,
  citation: 'Ladson, C. L., "Effects of Independent Variation of Mach and Reynolds Numbers on the Low-Speed Aerodynamic Characteristics of the NACA 0012 Airfoil Section," NASA TM-4074, Oct 1988.',
  conditions: {
    reynoldsNumber: NASA_TMR_LADSON_TM4074_FORCE_FILE.reynoldsNumber,
    machNumber: NASA_TMR_LADSON_TM4074_FORCE_FILE.machNumber,
    transition: NASA_TMR_LADSON_TM4074_FORCE_FILE.transitionCondition,
    geometry: NASA_TMR_LADSON_TM4074_FORCE_FILE.geometry
  },
  repeatabilityNoteRecoveredViaWebSearch: {
    source: 'NASA TM-4074 abstract / NASA Langley Technical Report Server (NTRS) & TMR documentation',
    repeatPointWithin001Deg: {
      cdRepeatConsistency: 0.0002,
      cnRepeatConsistency: 0.004,
      cmRepeatConsistency: 0.0002
    },
    formalGUMExpandedUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
    note: 'Repeat-point precision (<= 0.0002 CD, <= 0.004 CN, <= 0.0002 Cm within 0.01 deg) is precision repeatability only, NOT a complete Type-A + Type-B GUM combined expanded uncertainty budget.'
  },
  headerComments: NASA_TMR_LADSON_TM4074_FORCE_FILE.headerComments,
  zones: NASA_TMR_LADSON_TM4074_FORCE_FILE.zones,
  targetAlphaSummaries: {
    alpha0: summarizeLadsonBandAtAlpha(0, 0.25),
    alpha4: summarizeLadsonBandAtAlpha(4, 0.25),
    alpha10: summarizeLadsonBandAtAlpha(10, 0.25)
  }
};

const ladsonCpRecord = {
  recordId: 'M038_REF_CP_LADSON_TM100526',
  provenanceOrigin: 'Verbatim embedded dataset from M019/M036 curl download of CP_Ladson.dat',
  sourceUrl: NASA_TMR_CP_FILE_METADATA.ladsonTm100526.sourceUrl,
  upstreamRawFileSha256: NASA_TMR_CP_FILE_METADATA.ladsonTm100526.sha256,
  citation: 'Ladson, C. L., Hill, A. S., & Johnson, W. G. Jr., "Pressure Distributions from High Reynolds Number Transonic Tests of an NACA 0012 Airfoil in the Langley 0.3-Meter Transonic Cryogenic Tunnel," NASA TM-100526, Dec 1987.',
  headerWarnings: NASA_TMR_CP_FILE_METADATA.ladsonTm100526.headerComments,
  alpha4CpStatus: 'REFERENCE_DATA_UNAVAILABLE',
  formalGUMExpandedUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
  zonesRe6M: {
    alpha0p0169: NASA_TMR_LADSON_TM100526_RE6M_AOA0,
    alpha10p0254: NASA_TMR_LADSON_TM100526_RE6M_AOA10
  }
};

const gregoryCpRecord = {
  recordId: 'M038_REF_CP_GREGORY_RM3726',
  provenanceOrigin: 'Verbatim embedded dataset from M019/M036 curl download of CP_Gregory_expdata.dat',
  sourceUrl: NASA_TMR_CP_FILE_METADATA.gregoryRm3726.sourceUrl,
  upstreamRawFileSha256: NASA_TMR_CP_FILE_METADATA.gregoryRm3726.sha256,
  citation: "Gregory, N., & O'Reilly, C. L., \"Low-Speed Aerodynamic Characteristics of NACA 0012 Aerofoil Section, Including the Effects of Upper-Surface Roughness Simulating Hoar Frost,\" ARC R&M 3726, Jan 1970.",
  headerWarnings: NASA_TMR_CP_FILE_METADATA.gregoryRm3726.headerComments,
  applicabilityVsRe6M: 'REFERENCE_MISMATCHED',
  formalGUMExpandedUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
  zones: {
    alpha0: NASA_TMR_GREGORY_RM3726_AOA0,
    alpha10: NASA_TMR_GREGORY_RM3726_AOA10
  }
};

const cfMissingRecord = {
  recordId: 'M038_REF_CF_STATUS',
  observable: 'Surface skin-friction distribution Cf(x/c)',
  status: 'REFERENCE_DATA_UNAVAILABLE',
  sourceUrl: NASA_TMR_REFERENCE_PROVENANCE_NOTES.introPage.sourceUrl,
  upstreamPageSha256: NASA_TMR_REFERENCE_PROVENANCE_NOTES.introPage.rawFileSha256,
  verbatimNoteFromTmr: 'There are no known surface skin friction data available for this case for validation.',
  auxiliarySanityCorrelationNote: 'Empirical turbulent flat-plate skin-friction correlation (Prandtl/Schlichting Cf(x) = 0.058 * Re_x^(-0.2), C_f,mean = 0.074 * Re^(-0.2) - 1740/Re or Schlichting 0.455/(log10(Re))^2.58) may be shown strictly as an auxiliary physical sanity indicator and NEVER as NACA0012 experimental validation ground truth.'
};

const cfdToCfdSecondaryContext = {
  recordId: 'M038_REF_TMR_SST_CODE_TO_CODE_CONTEXT',
  classification: 'SECONDARY_CFD_TO_CFD_BENCHMARK_NOT_EXPERIMENT',
  sourceUrl: NASA_TMR_REFERENCE_PROVENANCE_NOTES.tmrInflowRecommendation.sourceUrl,
  upstreamPageSha256: NASA_TMR_REFERENCE_PROVENANCE_NOTES.tmrInflowRecommendation.rawFileSha256,
  conditions: {
    codes: ['CFL3D', 'FUN3D'],
    turbulenceModel: 'SSTm (Menter 1994/2003 standard SST)',
    grid: '897x257 C-grid, farfield 500c, sharp/closed TMR NACA0012',
    machNumber: 0.15,
    reynoldsNumber: 6000000,
    inflowTurbulence: {
      turbulenceIntensityPct: NASA_TMR_REFERENCE_PROVENANCE_NOTES.tmrInflowRecommendation.turbulenceIntensityPct,
      eddyViscosityRatio: NASA_TMR_REFERENCE_PROVENANCE_NOTES.tmrInflowRecommendation.eddyViscosityRatio
    },
    publishedRangeAlpha10Deg: {
      clMin: 1.0778,
      clMax: 1.084,
      cdMin: 0.01236,
      cdMax: 0.01253
    }
  },
  strictRule: 'Used strictly to separate turbulence/inflow/compressible-code behavior from experimental ground truth; never substitutes for experimental reference.'
};

const refArtifacts = [
  writeJson(path.join(REF_DIR, 'CLCD_Ladson_TM4074_record.json'), ladsonForceRecord),
  writeJson(path.join(REF_DIR, 'CP_Ladson_TM100526_record.json'), ladsonCpRecord),
  writeJson(path.join(REF_DIR, 'CP_Gregory_RM3726_record.json'), gregoryCpRecord),
  writeJson(path.join(REF_DIR, 'CF_experimental_status.json'), cfMissingRecord),
  writeJson(path.join(REF_DIR, 'TMR_SST_secondary_cfd_context.json'), cfdToCfdSecondaryContext)
];

const inventory = {
  missionId: 'SECP-PHASE4-CFD-M038',
  timestampIso,
  environmentRetrievalNote: {
    outboundCurlCheck: 'CURL_FAILED (sandbox outbound HTTPS disabled in execution environment)',
    remediation: 'Used pre-retrieved SHA-256 verified verbatim TMR datasets embedded in repository (M019/M036) plus web-search verification of NASA TM-4074 repeatability bounds and NASA TMR analytical NACA0012 sharp-TE equation.'
  },
  datasets: [
    {
      datasetId: 'NASA_TMR_LADSON_TM4074_RE6M_M015_TRIPPED',
      category: 'EXPERIMENTAL_PRIMARY_FORCE',
      title: NASA_TMR_LADSON_TM4074_FORCE_FILE.title,
      authors: NASA_TMR_LADSON_TM4074_FORCE_FILE.authors,
      year: NASA_TMR_LADSON_TM4074_FORCE_FILE.year,
      reportNumber: NASA_TMR_LADSON_TM4074_FORCE_FILE.reportNumber,
      fileName: NASA_TMR_LADSON_TM4074_FORCE_FILE.fileName,
      sourceUrl: NASA_TMR_LADSON_TM4074_FORCE_FILE.sourceUrl,
      rawFileSha256: NASA_TMR_LADSON_TM4074_FORCE_FILE.rawFileSha256,
      localRecordPath: refArtifacts[0].path,
      reynoldsNumber: 6000000,
      machNumber: 0.15,
      transitionCondition: NASA_TMR_LADSON_TM4074_FORCE_FILE.transitionCondition,
      observablesAvailable: ['CL(alpha)', 'CD(alpha)'],
      observablesMissing: ['CDp_vs_CDv_decomposition', 'Cp(x/c)', 'Cf(x/c)'],
      alphaCoverageDeg: {
        zones: ['80 grit (17 pts)', '120 grit (18 pts)', '180 grit (18 pts)'],
        near0Deg: [-0.05, -0.03, -0.01, 0.01, 0.04],
        near4Deg: [4.04, 4.06, 4.11],
        near10Deg: [10.10, 10.12, 10.18]
      },
      uncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
      repeatabilityPrecisionNote: 'NASA TM-4074 reports repeat-point consistency within 0.01 deg of <=0.0002 CD, <=0.004 CN, <=0.0002 Cm; full GUM Type-A+Type-B uncertainty not reported.',
      applicabilityStatus: 'REFERENCE_CONDITIONALLY_MATCHED'
    },
    {
      datasetId: 'NASA_TMR_CP_LADSON_TM100526',
      category: 'EXPERIMENTAL_PRIMARY_SURFACE_CP',
      title: 'Pressure Distributions from High Reynolds Number Transonic Tests of an NACA 0012 Airfoil in the Langley 0.3-Meter Transonic Cryogenic Tunnel',
      authors: ['Charles L. Ladson', 'Acquilla S. Hill', 'William G. Johnson Jr.'],
      year: 1987,
      reportNumber: 'NASA TM-100526',
      fileName: 'CP_Ladson.dat',
      sourceUrl: NASA_TMR_CP_FILE_METADATA.ladsonTm100526.sourceUrl,
      rawFileSha256: NASA_TMR_CP_FILE_METADATA.ladsonTm100526.sha256,
      localRecordPath: refArtifacts[1].path,
      reynoldsNumber: 6000000,
      machNumber: 0.30,
      aspectRatio: 1.333,
      transitionCondition: 'Free transition at Re=6M (fixed at Re=3M, 9M)',
      observablesAvailable: ['Cp(x/c) upper & lower'],
      observablesMissing: ['Cp(x/c) at AoA=4 deg (REFERENCE_DATA_UNAVAILABLE)'],
      alphaCoverageDeg: [0.0169, 10.0254],
      uncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
      applicabilityStatus: 'REFERENCE_CONDITIONALLY_MATCHED',
      caveats: ['M=0.30 finite compressibility vs M=0 solver (Prandtl-Glauert factor sqrt(1-0.3^2)=0.95394)', 'Free transition at Re=6M', 'Low model AR=1.333 3D sidewall caveat']
    },
    {
      datasetId: 'NASA_TMR_CP_GREGORY_RM3726',
      category: 'EXPERIMENTAL_AUXILIARY_CP_MISMATCHED_RE',
      title: "Low-Speed Aerodynamic Characteristics of NACA 0012 Aerofoil Section, Including the Effects of Upper-Surface Roughness Simulating Hoar Frost",
      authors: ['N. Gregory', "C. L. O'Reilly"],
      year: 1970,
      reportNumber: 'ARC R&M 3726',
      fileName: 'CP_Gregory_expdata.dat',
      sourceUrl: NASA_TMR_CP_FILE_METADATA.gregoryRm3726.sourceUrl,
      rawFileSha256: NASA_TMR_CP_FILE_METADATA.gregoryRm3726.sha256,
      localRecordPath: refArtifacts[2].path,
      reynoldsNumber: 2880000,
      machNumber: null,
      transitionCondition: 'Natural / free transition; upper surface only; digitized from photocopy',
      observablesAvailable: ['Cp(x/c) upper surface only'],
      observablesMissing: ['Cp(x/c) lower surface', 'Cp(x/c) at AoA=4 deg', 'Exact Mach number'],
      alphaCoverageDeg: [0.0, 10.0],
      uncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
      applicabilityStatus: 'REFERENCE_MISMATCHED',
      caveats: ['Re=2.88e6 vs target Re=6e6', 'Photocopy digitization', 'Upper surface only']
    },
    {
      datasetId: 'NASA_TMR_SKIN_FRICTION_CF',
      category: 'EXPERIMENTAL_SKIN_FRICTION_ABSENT',
      sourceUrl: NASA_TMR_REFERENCE_PROVENANCE_NOTES.introPage.sourceUrl,
      rawFileSha256: NASA_TMR_REFERENCE_PROVENANCE_NOTES.introPage.rawFileSha256,
      localRecordPath: refArtifacts[3].path,
      observablesAvailable: [],
      observablesMissing: ['Cf(x/c)'],
      uncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
      applicabilityStatus: 'REFERENCE_DATA_UNAVAILABLE',
      caveats: ['NASA TMR states no known surface skin friction experimental data exist for NACA0012 validation']
    },
    {
      datasetId: 'NASA_TMR_SST_BENCHMARK_CFL3D_FUN3D',
      category: 'SECONDARY_CFD_TO_CFD_REFERENCE',
      sourceUrl: NASA_TMR_REFERENCE_PROVENANCE_NOTES.tmrInflowRecommendation.sourceUrl,
      rawFileSha256: NASA_TMR_REFERENCE_PROVENANCE_NOTES.tmrInflowRecommendation.rawFileSha256,
      localRecordPath: refArtifacts[4].path,
      reynoldsNumber: 6000000,
      machNumber: 0.15,
      observablesAvailable: ['CFL3D/FUN3D SSTm CL and CD range at AoA=10 deg on 897x257 C-grid'],
      uncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
      applicabilityStatus: 'SECONDARY_CFD_REFERENCE_ONLY'
    }
  ],
  explicitInputCompletenessTokens: {
    experimentalCfData: 'REFERENCE_DATA_UNAVAILABLE',
    experimentalCpAlpha4: 'REFERENCE_DATA_UNAVAILABLE',
    experimentalPressureVsViscousDragSplit: 'REFERENCE_DATA_UNAVAILABLE',
    formalExperimentalUncertaintyBudget: 'UNCERTAINTY_INPUT_MISSING',
    validationAcceptanceCriterion: 'VALIDATION_ACCEPTANCE_CRITERION_UNDEFINED'
  }
};

const invMeta = writeJson(path.join(ROOT, 'M038_EXPERIMENTAL_DATASET_INVENTORY.json'), inventory);

const ladsonTsMeta = sha256File(path.join(ROOT, 'src/engine/benchmark/cfd/NasaTmrLadsonForceReferenceData.ts'));
const cpTsMeta = sha256File(path.join(ROOT, 'src/engine/benchmark/cfd/NasaTmrCpReferenceData.ts'));
const authTsMeta = sha256File(path.join(ROOT, 'src/engine/benchmark/cfd/AuthoritativeReferenceData.ts'));

const provenanceManifest = {
  missionId: 'SECP-PHASE4-CFD-M038',
  timestampIso,
  retrievalAudit: {
    directNetworkCurlStatus: 'CURL_FAILED (sandbox outbound HTTPS disabled)',
    webSearchVerificationStatus: 'VERIFIED_TM4074_REPEATABILITY_AND_TMR_GEOMETRY',
    repositoryVerbatimSourceFiles: [
      {
        path: 'src/engine/benchmark/cfd/NasaTmrLadsonForceReferenceData.ts',
        ...ladsonTsMeta,
        embeddedUpstreamSha256: NASA_TMR_LADSON_TM4074_FORCE_FILE.rawFileSha256
      },
      {
        path: 'src/engine/benchmark/cfd/NasaTmrCpReferenceData.ts',
        ...cpTsMeta,
        embeddedUpstreamSha256: {
          CP_Ladson_dat: NASA_TMR_CP_FILE_METADATA.ladsonTm100526.sha256,
          CP_Gregory_expdata_dat: NASA_TMR_CP_FILE_METADATA.gregoryRm3726.sha256
        }
      },
      {
        path: 'src/engine/benchmark/cfd/AuthoritativeReferenceData.ts',
        ...authTsMeta
      }
    ],
    persistedReferenceRecords: refArtifacts,
    inventoryArtifact: invMeta
  },
  failClosedGovernanceFlags: {
    syntheticReferenceAllowed: false,
    experimentalCfStatus: 'REFERENCE_DATA_UNAVAILABLE',
    experimentalCpAlpha4Status: 'REFERENCE_DATA_UNAVAILABLE',
    formalExperimentalUncertaintyStatus: 'UNCERTAINTY_INPUT_MISSING',
    validationAcceptanceCriterionStatus: 'VALIDATION_ACCEPTANCE_CRITERION_UNDEFINED'
  }
};

writeJson(path.join(ROOT, 'M038_SOURCE_PROVENANCE_MANIFEST.json'), provenanceManifest);

const refToCfdMapping = {
  missionId: 'SECP-PHASE4-CFD-M038',
  timestampIso,
  summaryCounts: {
    MATCHED: 4,
    CORRECTABLE: 6,
    UNRESOLVED: 5,
    INVALID_COMPARISON: 2
  },
  parameters: [
    {
      parameter: 'Reynolds Number (Re_c)',
      experimentalPrimary: 'Re = 6.0e6 (Ladson TM-4074 & Ladson TM-100526); Gregory R&M 3726 is Re = 2.88e6',
      cfdConfiguration: 'rho = 1.225 kg/m^3, mu = 2.0416667e-7 Pa*s, c = 1.0 m, U_inf = 1.0 m/s -> Re = 6.000000e6',
      classification: 'MATCHED',
      auxiliaryMismatchedDataset: 'Gregory R&M 3726 (Re = 2.88e6) -> INVALID_COMPARISON for direct Re=6e6 validation'
    },
    {
      parameter: 'Chord Length & Reference Planform Area',
      experimentalPrimary: 'Non-dimensionalized by chord c and planform S = c * b',
      cfdConfiguration: 'chord = 1.0 m, span = 0.2 m, referenceAreaM2 = chord * span = 0.2 m^2',
      classification: 'MATCHED',
      notes: 'Zero discrepancy confirmed via IndependentForceAudit planform normalization.'
    },
    {
      parameter: 'Spanwise Boundary Condition (2D Section Representation)',
      experimentalPrimary: 'Nominal 2D airfoil tunnel tests (TM-4074 with tunnel wall boundary-layer suction/sidewalls; TM-100526 AR=1.333 sidewall caveat)',
      cfdConfiguration: 'Single spanwise layer (numSpanwiseLayers = 1) with SYMMETRY boundary conditions on front/back z-planes',
      classification: 'MATCHED',
      notes: 'CFD is strictly 2D; TM-100526 low AR=1.333 3D sidewall interference remains an unmodeled experimental caveat.'
    },
    {
      parameter: 'Airfoil Thickness Profile & Trailing-Edge Geometry',
      experimentalPrimary: 'NASA TMR / Ladson NACA 0012 analytical coordinates (sharp closed TE y(1)=0 via revised TMR coefficients OR nominal 0.00252c open TE in Abbott & Doenhoff classic formula)',
      cfdConfiguration: 'Default AirfoilMeshGenerator geometryVariant = CLASSIC_OPEN_TE (TE gap 0.00252c = 2.52 mm); optional NASA_TMR_REVISED_SHARP_TE (clamped >= 1e-5c if gap<1e-5, which diverges in O-grid SIMPLE solver)',
      classification: 'UNRESOLVED',
      notes: 'In M037 at fine h1=1e-5..5e-6, the 0.00252c blunt TE accounted for 88.3%..97.6% of pressure drag cdP at AoA=0 (cdTeBase = 0.00264..0.00280), whereas sharp TE teGap=1e-5 diverges numerically.'
    },
    {
      parameter: 'Mach Number & Compressibility (Cp, CL, CD)',
      experimentalPrimary: 'Ladson TM-4074: M = 0.15; Ladson TM-100526 Cp: M = 0.30',
      cfdConfiguration: 'Incompressible constant-density Navier-Stokes solver (M = 0)',
      classification: 'CORRECTABLE',
      notes: 'At M=0.15 (beta = 0.98869), Prandtl-Glauert compressibility shift is ~1.14% on CL/Cp; at M=0.30 (beta = 0.95394), ~4.8% shift in Cp peak must be accounted via Prandtl-Glauert / Karman-Tsien correction.'
    },
    {
      parameter: 'Angle of Attack (alpha)',
      experimentalPrimary: 'TM-4074 exact measured points: ~0 deg (-0.05,-0.03,-0.01,+0.01,+0.04), ~4 deg (4.04,4.06,4.11), ~10 deg (10.10,10.12,10.18). TM-100526 Cp: 0.0169 deg, 10.0254 deg (NO 4 deg).',
      cfdConfiguration: 'Prior M036/M037 runs used nominal integers 0.0, 4.0, 10.0 deg',
      classification: 'CORRECTABLE',
      notes: 'Exact experimental angles (e.g., 4.06 deg, 10.12 deg for TM-4074; 0.0169 deg, 10.0254 deg for TM-100526) remove the ~0.07..0.12 deg alpha-offset (~0.008..0.013 CL bias). In M038 we simulate exact alphas as well as nominal 0/4/10.'
    },
    {
      parameter: 'Boundary-Layer Transition vs Fully Turbulent Assumption',
      experimentalPrimary: 'TM-4074 tripped at x/c ~ 0.05 using 80, 120, 180 grit; TM-100526 free transition at Re=6M',
      cfdConfiguration: 'Fully turbulent SST k-omega from leading-edge stagnation point (no transition model, no grit roughness drag)',
      classification: 'UNRESOLVED',
      notes: 'Fully turbulent SST omits the ~5% laminar nose region (which in TM-4074 is tripped + adds grit parasite drag) and omits free-transition laminar bubble/length present in TM-100526.'
    },
    {
      parameter: 'Freestream Turbulence Intensity (Tu) & Eddy Viscosity Ratio (mu_t / mu)',
      experimentalPrimary: 'NASA TMR SST external-aero baseline recommends Tu = 0.052%, mu_t/mu = 0.009 (low-turbulence wind tunnel)',
      cfdConfiguration: 'Solver default if unspecified: Tu = 5.0%, mu_t/mu = 10.0 (internal pipe flow defaults); TMR values require explicit bcSpec',
      classification: 'CORRECTABLE',
      notes: 'M038 quantifies sensitivity of CL/CD/Cp/Cf between solver default (5%, 10) and NASA TMR (0.052%, 0.009).'
    },
    {
      parameter: 'Convection Discretization Scheme',
      experimentalPrimary: 'Physical continuous Navier-Stokes',
      cfdConfiguration: 'Frozen solver default: FIRST_ORDER_UPWIND (strongly diffusive on coarse grids); optional LINEAR_UPWIND / BOUNDED_SECOND_ORDER_TVD (note: scalar k/omega falls back to FOU under LINEAR_UPWIND)',
      classification: 'CORRECTABLE',
      notes: 'Default FIRST_ORDER_UPWIND stays frozen in SolverConfig3D; M038 explicitly evaluates LINEAR_UPWIND vs FOU.'
    },
    {
      parameter: 'Mesh Resolution (Streamwise nx & Wall-Normal ny, h1)',
      experimentalPrimary: 'Continuous physical domain; TMR SST benchmark uses 897x257 C-grid',
      cfdConfiguration: 'M037 baseline used nx = 40 (only 20 upper + 20 lower faces!), ny = 39..72, O-grid topology',
      classification: 'CORRECTABLE',
      notes: 'Coarse nx=40 causes severe chordwise under-resolution of LE suction peak & pressure recovery at AoA=4,10 deg; M038 tests nx refinement.'
    },
    {
      parameter: 'Farfield Domain Radius (R / c)',
      experimentalPrimary: 'Wind tunnel test section walls / TMR farfield study recommends 500c (with point-vortex farfield BC) and notes 30c caveat for lifting cases',
      cfdConfiguration: 'O-grid farfield radius 10c..50c without point-vortex circulation correction',
      classification: 'CORRECTABLE',
      notes: 'Quantified via R=10c, 30c, 50c sensitivity sweep (finite-domain circulation blockage shifts CL/CD at lifting AoA).'
    },
    {
      parameter: 'Turbulence Model Closure Constants & Model Structural Form',
      experimentalPrimary: 'Physical turbulence',
      cfdConfiguration: `Menter SST k-omega (sigmaK1=${SstKomegaConstants.sigmaK1}, sigmaK2=${SstKomegaConstants.sigmaK2}, beta1=${SstKomegaConstants.beta1}, beta2=${SstKomegaConstants.beta2}, betaStar=${SstKomegaConstants.betaStar}, a1=${SstKomegaConstants.a1})`,
      classification: 'MATCHED',
      notes: 'Standard SST constants matched to Menter (1994/2003); Boussinesq linear eddy-viscosity structural form error remains an intrinsic RANS model limitation.'
    },
    {
      parameter: 'Near-Wall Turbulence Treatment (AUTOMATIC_ALL_YPLUS vs WALL_RESOLVED_LOW_RE)',
      experimentalPrimary: 'Physical no-slip viscous sublayer',
      cfdConfiguration: 'AUTOMATIC_ALL_YPLUS (Menter blend, kWall=NEUMANN_ZERO, omega_P pinned) vs WALL_RESOLVED_LOW_RE (kWall=0, omegaWall=60*nu/(beta1*max(d,1e-5)^2) clamped at 1e-5 and 1e8)',
      classification: 'UNRESOLVED',
      notes: 'Diagnosed root cause of M037 cdV=0.00936 spike at h1=5e-6: 1e-5m dWall clamp & face-Dirichlet vs cell-pinning drops first-cell omega by 5.6x (3.8e5 vs 2.13e6).'
    },
    {
      parameter: 'Convergence Tolerance & Steady Audit Criteria',
      experimentalPrimary: 'Time-averaged steady experimental measurements',
      cfdConfiguration: 'M037 runs used loose momentumTol=0.01, maxIterations=200 (h1<=2e-4 returned CONVERGED_UNQUALIFIED)',
      classification: 'CORRECTABLE',
      notes: 'M038 enforces iterative uncertainty quantification (tight vs baseline tolerances) and audits all 13 strictSteadyConvergence subchecks.'
    },
    {
      parameter: 'O-Grid Mesh Acceptance Limits (Frozen Canonical)',
      experimentalPrimary: 'N/A (discretization constraint)',
      cfdConfiguration: `maxNonOrthogonalityDeg=${OGRID_DEFAULT_LIMITS.maxNonOrthogonalityDeg}, maxSkewness=${OGRID_DEFAULT_LIMITS.maxSkewness}, maxEffectiveGrowthRate=${OGRID_DEFAULT_LIMITS.maxEffectiveGrowthRate}, maxCellClosureError=${OGRID_DEFAULT_LIMITS.maxCellClosureError}`,
      classification: 'UNRESOLVED',
      notes: 'Enforces O-grid geometric quality; limits remain strictly frozen.'
    },
    {
      parameter: 'Experimental Surface Skin Friction Cf(x/c)',
      experimentalPrimary: 'REFERENCE_DATA_UNAVAILABLE per NASA TMR naca0012_val.html',
      cfdConfiguration: 'CFD computes local Cf(x/c) directly via UnifiedWallShear / IndependentForceAudit',
      classification: 'INVALID_COMPARISON',
      notes: 'Direct experimental Cf validation is impossible due to missing reference data; flat-plate correlation is auxiliary sanity only.'
    },
    {
      parameter: 'Experimental Cp(x/c) at AoA = 4 deg (Re = 6M)',
      experimentalPrimary: 'REFERENCE_DATA_UNAVAILABLE in CP_Ladson.dat & CP_Gregory_expdata.dat',
      cfdConfiguration: 'CFD computes Cp(x/c) at AoA = 4 deg',
      classification: 'INVALID_COMPARISON',
      notes: 'Fail-closed: AoA=4 deg Cp comparison against experiment is unavailable.'
    }
  ]
};

writeJson(path.join(ROOT, 'M038_REFERENCE_TO_CFD_MAPPING.json'), refToCfdMapping);
console.log('[M038 Track A & B] Persisted inventory, provenance manifest, 5 reference records, and Ref-to-CFD mapping.');
