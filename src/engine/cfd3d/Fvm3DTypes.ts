/**
 * PATCH-SECP-082: 3D Finite Volume Navier-Stokes CFD Data Types & Interfaces
 * 
 * Defines 3D control volumes (cells), faces, boundary conditions, fluid properties,
 * numerical fields, SIMPLE solver states, turbulence parameters, and aerodynamic monitors.
 */

import type { OGridReport } from './mesh/AirfoilMeshGenerator';

export interface Vector3D {
  x: number;
  y: number;
  z: number;
}

export type BoundaryType3D = 
  | 'INLET' 
  | 'OUTLET' 
  | 'WALL' 
  | 'SYMMETRY' 
  | 'INTERNAL'
  | 'PRESSURE_INLET'
  | 'PRESSURE_OUTLET'
  | 'WALL_NO_SLIP'
  | 'WALL_SLIP'
  | 'WALL_MOVING'
  | 'FARFIELD'
  | 'PRESSURE_FARFIELD';

export interface FvmFace3D {
  faceId: number;
  area: number;                   // Positive scalar area (m^2)
  normal: Vector3D;               // Unit normal vector pointing from owner to neighbor
  centroid: Vector3D;             // Centroid (x, y, z)
  ownerCellId: number;            // Index of owner cell
  neighborCellId: number;         // Index of neighbor cell (-1 if boundary face)
  ownerCell?: number;             // Alias for ownerCellId
  neighborCell?: number;          // Alias for neighborCellId
  boundaryType: BoundaryType3D;   // Boundary classification
  u_bc?: number;                  // Prescribed u-velocity at boundary (m/s)
  v_bc?: number;                  // Prescribed v-velocity at boundary (m/s)
  w_bc?: number;                  // Prescribed w-velocity at boundary (m/s)
  p_bc?: number;                  // Prescribed pressure at boundary (Pa)
  patchName?: string;             // Optional boundary patch identifier
}

export interface FvmCell3D {
  cellId: number;
  volume: number;                 // Positive scalar cell volume (m^3)
  centroid: Vector3D;             // Cell center (x, y, z)
  faceIds: number[];              // References to bounding faces
  faceIndices?: number[];         // Alias for faceIds
  neighborCellIds: number[];      // Neighboring cell indices
  boundaryFaceIds: number[];      // Boundary face indices
  skewness: number;               // Mesh skewness metric (0 = ideal, > 0.8 bad)
  aspectRatio: number;            // Cell aspect ratio (1 = isotropic cube)
  nonOrthogonalityDeg: number;    // Angle between face normal and cell-center vector (degrees)
  dx?: number;
  dy?: number;
  dz?: number;
}

export interface MeshQualityReport3D {
  totalCells: number;
  totalFaces: number;
  totalBoundaryFaces: number;
  minCellVolume: number;
  maxCellVolume: number;
  maxSkewness: number;
  maxAspectRatio: number;
  maxNonOrthogonalityDeg: number;
  hasPositiveVolumes: boolean;
  hasNonzeroAreas: boolean;
  isClosedTopology: boolean;
  isNeighborConsistent: boolean;
  hasDegenerateCells: boolean;
  meshQualityStatus: 'EXCELLENT' | 'GOOD' | 'ACCEPTABLE' | 'DEGENERATE';
  passed: boolean;
}

export interface CFDMeshProvenance {
  sourceGeometryHash: string;
  sourceRevisionHash: string | number;
  bRepHash: string;
  meshHash: string;
  contentHash?: string;
  generationTimestamp?: string;
  transformations?: unknown[];
  refinementHistory?: unknown[];
}

export interface FvmMesh3D {
  meshId: string;
  cells: FvmCell3D[];
  faces: FvmFace3D[];
  nodes?: Vector3D[];
  quality: MeshQualityReport3D;
  boundingBox: {
    min: Vector3D;
    max: Vector3D;
  };
  provenance?: CFDMeshProvenance;
  meshProvenance?: CFDMeshProvenance;
  ogridReport?: OGridReport;
}

export type Fvm3DMesh = FvmMesh3D;

export interface FluidProperties3D {
  densityKgM3: number;            // Fluid density rho (kg/m^3)
  viscosityPaS: number;           // Dynamic viscosity mu (Pa.s)
  temperatureK?: number;          // Temperature (K)
}

export interface BoundaryConditionSpec3D {
  inletVelocityMS: Vector3D;      // (u, v, w) at inlet
  outletPressurePa: number;       // Pressure at outlet (Pa)
  wallTurbulenceIntensity?: number; // % intensity
  inletK?: number;                // Explicit physical inlet turbulent kinetic energy (m^2/s^2)
  inletOmega?: number;            // Explicit physical inlet specific dissipation rate (1/s)
  inletEddyViscosityRatio?: number; // Explicit physical inlet mu_t / mu ratio (> 0)
  inletHydraulicDiameterM?: number; // Explicit physical inlet hydraulic diameter D_h (m)
}

export interface SolverConfig3D {
  maxIterations: number;
  continuityTol: number;
  momentumTol: number;
  underRelaxationVelocity: number; // alpha_u (default 0.7)
  underRelaxationPressure: number; // alpha_p (default 0.3)
  underRelaxationTurbulentViscosity?: number; // alpha_nut (default 1.0)
  useTurbulenceModel: boolean;
  turbulenceScheme: 'LAMINAR' | 'K_EPSILON' | 'SST_K_OMEGA' | 'GAMMA_RETHETA_SST';
  /** Opt-in inlet intermittency gamma_inlet in [1e-4, 1.0] for GAMMA_RETHETA_SST (default 1.0). */
  gammaInlet?: number;
  /** Opt-in freestream turbulence intensity (%) for GAMMA_RETHETA_SST Re_theta,t inlet BC. */
  inletTurbulenceIntensityPct?: number;
  upwindScheme: 'FIRST_ORDER_UPWIND' | 'CENTRAL_DIFFERENCE' | 'BOUNDED_SECOND_ORDER_TVD' | 'LINEAR_UPWIND';
  wallTreatment?: 'LOG_LAW_WALL_FUNCTIONS' | 'WALL_RESOLVED_LOW_RE' | 'AUTOMATIC_ALL_YPLUS';
  poissonMaxIterations?: number;
  poissonTol?: number;
  useMajumdarRhieChow?: boolean;
  strictPositivityFailClosed?: boolean;
  centralDifferenceBlendingFactor?: number; // Opt-in beta in (0, 1] for CENTRAL_DIFFERENCE (default 0.5)
  momentumTvdLimiter?: 'VAN_LEER' | 'MINMOD' | 'SUPERBEE'; // Opt-in Sweby limiter for momentum TVD (default VAN_LEER)
  momentumSlopeLimiter?: 'BARTH_JESPERSEN' | 'VENKATAKRISHNAN'; // Opt-in slope limiter for LINEAR_UPWIND (default BARTH_JESPERSEN)
  sstConvectionScheme?: 'FIRST_ORDER_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD'; // Opt-in SST k/omega convection scheme override (preserves legacy behavior when omitted)
  /**
   * Opt-in implicit pseudo-transient stabilization (Backward Euler term rho*V_c/dt_c * (u - u^n))
   * for steady SIMPLE. Disabled by default so default steady SIMPLE is strictly unchanged.
   */
  pseudoTransient?: PseudoTransientConfig3D;
  /**
   * Opt-in M024 fail-closed steady convergence contract: enforces tight turbulence/nut outer
   * tolerance, Cm force window stability, non-growing residual trend, zero nut/velocity
   * clipping, and wall-treatment compatibility before reporting CONVERGED.
   */
  strictSteadyConvergence?: boolean;
  /**
   * Opt-in M024 SST near-wall TKE production consistency: blends equilibrium wall-function
   * generation Pk_wall = (tau_w * u_tau) / (kappa * dWall) into wall-adjacent cells.
   */
  sstWallProductionConsistency?: boolean;
  /**
   * Opt-in M024 consistent wall-face velocity BCs for momentum Gauss-Green gradients
   * (fixes silent NEUMANN_ZERO wall gradient defect in LINEAR_UPWIND / TVD / cross-diffusion).
   */
  consistentMomentumWallGradients?: boolean;
  /**
   * Optional explicit outer turbulence residual/update tolerance for strictSteadyConvergence mode.
   */
  turbulenceOuterTol?: number;
  /**
   * Optional explicit opt-in pressure bounds [minPa, maxPa] for SIMPLE pressure updates.
   * When omitted (default), pressure updates are unclamped and limiters.pressureClamped remains 0.
   */
  pressureLimits?: {
    minPa: number;
    maxPa: number;
  };
}

export interface PseudoTransientConfig3D {
  enabled: boolean;
  /** 'LOCAL_CFL' sets dt_c from exact cell advective Courant number; 'UNIFORM' uses pseudoTimeStepS */
  mode: 'LOCAL_CFL' | 'UNIFORM';
  /** Positive pseudo-time Courant number (> 0) for LOCAL_CFL mode */
  cfl?: number;
  /** Positive uniform pseudo-time step in seconds (> 0) for UNIFORM mode */
  pseudoTimeStepS?: number;
  /** Lower bound on local velocity scale as fraction of U_ref in (0, 1] (default 0.05) */
  minVelocityFraction?: number;
}

export interface PseudoTransientAudit3D {
  enabled: boolean;
  mode: 'LOCAL_CFL' | 'UNIFORM';
  cfl: number | null;
  pseudoTimeStepMinS: number;
  pseudoTimeStepMeanS: number;
  pseudoTimeStepMaxS: number;
  maxDiagRatio: number;
}

export type LinearSolverAxisStatus = 'CONVERGED' | 'NOT_CONVERGED' | 'INVALID_SYSTEM' | 'BREAKDOWN' | 'DIVERGED';
export type OuterConvergenceAxisStatus = 'CONVERGED' | 'MAX_ITERATIONS_REACHED' | 'STAGNATED' | 'DIVERGED' | 'FAILED';
export type TurbulenceFiniteValidityStatus = 'VALID' | 'NOT_APPLICABLE' | 'NON_FINITE' | 'OVERFLOW';
export type PositivityValidityStatus = 'VALID' | 'NOT_APPLICABLE' | 'NEGATIVE_RAW_DETECTED';
export type ResidualTrendStatus = 'DECREASING' | 'PLATEAU' | 'OSCILLATING' | 'GROWING' | 'NOT_AVAILABLE';
export type MeshAcceptanceStatus = 'ACCEPTED' | 'REJECTED';
export type ConservationValidityStatus = 'PASSED' | 'FAILED';
export type PhysicalQualificationStatus = 'NOT_PROVEN';

export type CanonicalTerminalState =
  | 'INVALID_NUMERICAL_STATE'
  | 'DIVERGED'
  | 'STAGNATED'
  | 'MAX_ITERATIONS_REACHED'
  | 'CONVERGED_UNQUALIFIED'
  | 'CONVERGED';

export type SteadyConvergenceStatus3D =
  | 'CONVERGED'
  | 'MAX_ITERATIONS_REACHED'
  | 'NUMERICAL_DIVERGENCE'
  | 'TURBULENCE_INSTABILITY'
  | 'WALL_TREATMENT_INCOMPATIBLE'
  | 'MESH_QUALITY_OR_ACCEPTANCE_INVALID'
  | 'RESIDUALS_NOT_CONVERGED'
  | 'FORCES_NOT_STABLE'
  | 'STEADY_CONVERGENCE_NOT_ESTABLISHED';

export interface SteadyConvergenceAudit3D {
  status: SteadyConvergenceStatus3D;
  strictModeEnabled: boolean;
  converged: boolean;
  turbOuterTol: number;
  checks: {
    continuityPassed: boolean;
    momentumPassed: boolean;
    velocityPassed: boolean;
    pressurePassed: boolean;
    poissonConverged: boolean;
    forceStabilityPassed: boolean;
    cmStabilityPassed: boolean;
    turbulenceResidualsPassed: boolean;
    nutFieldUpdatePassed: boolean;
    wallTreatmentCompatible: boolean;
    residualTrendNotGrowing: boolean;
    zeroNutClipping: boolean;
    zeroVelocityOrPressureClipping: boolean;
  };
  metrics: {
    nutFieldUpdate: number;
    cmRelativeWindowChange: number;
    nutClippedCellsCount: number;
    incompatibleWallFaces: number;
    residualTrend: ResidualTrendStatus;
    kResidual: number;
    omegaResidual: number;
    kPdeResidual: number;
    omegaPdeResidual: number;
    omegaBcResidual: number;
    nutMaxOverMu: number;
  };
  failureReasons: string[];
}

export interface WallFaceCompatibilityLedgerEntry3D {
  faceId: number;
  ownerCellId: number;
  centroid: Vector3D;
  area: number;
  dWall: number;
  uTanMag: number;
  uTau: number;
  yPlus: number;
  tauWallPa: number;
  regime: 'VISCOUS_SUBLAYER' | 'TRANSITIONAL_BUFFER' | 'LOG_LAW_LAYER' | 'EXCESSIVE_YPLUS';
  compatible: boolean;
}

export interface WallFaceCompatibilityLedger3D {
  wallTreatment: 'LOG_LAW_WALL_FUNCTIONS' | 'WALL_RESOLVED_LOW_RE' | 'AUTOMATIC_ALL_YPLUS' | 'LAMINAR';
  totalWallFaces: number;
  compatibleWallFaces: number;
  incompatibleWallFaces: number;
  incompatibleFraction: number;
  compatible: boolean;
  yPlusStats: {
    min: number;
    mean: number;
    p95: number;
    max: number;
  };
  regimeCounts: {
    viscousSublayer: number;
    transitionalBuffer: number;
    logLawLayer: number;
    excessiveYPlus: number;
  };
  worstFaces: WallFaceCompatibilityLedgerEntry3D[];
  incompatibleFaceIds: number[];
}

export interface RawTurbulencePositivityAudit {
  rawKMin: number;
  rawKMax: number;
  rawOmegaMin: number;
  rawOmegaMax: number;
  rawKNegativeCount: number;
  rawOmegaNegativeCount: number;
  rawNonFiniteCount: number;
  rhsBlowupDetected: boolean;
  turbulenceOverflowDetected: boolean;
}

export interface TerminalStateContract {
  terminalState: CanonicalTerminalState;
  axes: {
    linearSolver: LinearSolverAxisStatus;
    outerConvergence: OuterConvergenceAxisStatus;
    turbulenceFiniteValidity: TurbulenceFiniteValidityStatus;
    positivityValidity: PositivityValidityStatus;
    residualTrend: ResidualTrendStatus;
    meshAcceptance: MeshAcceptanceStatus;
    conservationValidity: ConservationValidityStatus;
    physicalQualification: PhysicalQualificationStatus;
  };
  reasons: string[];
  productionCapable: false;
}

export interface VelocityField3D {
  u: number[];                    // u-velocity at cell centers (m/s)
  v: number[];                    // v-velocity at cell centers (m/s)
  w: number[];                    // w-velocity at cell centers (m/s)
}

export interface TurbulenceField3D {
  k: number[];                    // Turbulent kinetic energy (m^2/s^2)
  epsilon?: number[];             // Dissipation rate (m^2/s^3)
  omega?: number[];               // Specific dissipation rate (1/s)
  nut: number[];                  // Turbulent eddy viscosity (Pa.s or m^2/s * rho)
  production?: number[];          // TKE production rate Pk [W/m^3]
  dissipation?: number[];         // TKE dissipation rate Dk = beta* rho k omega [W/m^3]
  f1?: number[];                  // Per-cell SST blending factor F1 in [0, 1]
  sigmaK?: number[];              // Per-cell blended turbulent kinetic energy Prandtl inverse sigma_k = F1*sigmaK1 + (1-F1)*sigmaK2
  gamma?: number[];               // Opt-in M042 intermittency field gamma in [0, 1]
  gammaEff?: number[];            // Opt-in M042 effective intermittency gamma_eff (including separation trigger)
  reThetaT?: number[];            // Opt-in M042 transition momentum-thickness Reynolds number Re_theta,t
  gammaReThetatEvidence?: {
    modelId: 'rans.gamma-retheta-sst';
    constantsHash: string;
    gammaInlet: number;
    reThetaTInlet: number;
    gammaMin: number;
    gammaMax: number;
    gammaMean: number;
    gammaEffMin: number;
    gammaEffMax: number;
    reThetaTMin: number;
    reThetaTMax: number;
    reThetaTMean: number;
    laminarFraction: number;
    transitionalFraction: number;
    turbulentFraction: number;
    separationTriggeredCells: number;
    transitionOnsetXOverC: number | null;
  };
  yPlus?: YPlusEvidence3D;        // Live wall-adjacent y+ statistics mirrored from monitors.yPlus
  wallTreatmentEvidence?: WallTreatmentEvidence3D; // Wall treatment compatibility mirrored from convergenceAudit
}

export interface CfdIterationLog3D {
  iteration: number;
  continuityResidual: number;
  uMomentumResidual: number;
  vMomentumResidual: number;
  wMomentumResidual: number;
  pressureChange: number;
  globalMassImbalanceKgS: number;
  maxVelocityMS: number;
  kResidual?: number;
  omegaResidual?: number;
  kPdeResidual?: number;
  omegaPdeResidual?: number;
  omegaBcResidual?: number;
  gammaResidual?: number;
  reThetaTResidual?: number;
  gammaPdeResidual?: number;
  reThetaTPdeResidual?: number;
  kMin?: number;
  kMax?: number;
  omegaMin?: number;
  omegaMax?: number;
  nutMin?: number;
  nutMax?: number;
  cl?: number;
  cd?: number;
  cm?: number;
  alpha_u?: number;
  alpha_p?: number;
  maxDeltaNut?: number;
  maxRelDeltaNut?: number;
  maxDeltaK?: number;
  maxDeltaOmega?: number;
  pressureCorrection?: number;
  velocityCorrection?: number;
  momentumLinf?: number;
  momentumL1?: number;
  momentumL2?: number;
  continuityLinf?: number;
  continuityL1?: number;
  continuityL2?: number;
  numberOfNutClippedCells?: number;
  meanNut?: number;
  kSolveConverged?: boolean;
  omegaSolveConverged?: boolean;
  maxNut?: number;
  minNut?: number;
  maxVelocity?: number;
  minPressure?: number;
  maxPressure?: number;
  pressureCap?: number;
  appliedPPrimeMax?: number;
  pressureCapActivated?: boolean;
  velocityCap?: number;
  postCapVelocityMax?: number;
  maxUnclampedVelocityMS?: number;
  poissonConverged?: boolean;
  poissonIterations?: number;
  poissonRelativeResidual?: number;
  poissonFailureReason?: string;
  nanDetected?: boolean;
  infDetected?: boolean;
  rawKMin?: number;
  rawOmegaMin?: number;
  rawKNegativeCount?: number;
  rawOmegaNegativeCount?: number;
  tvdPositivityLimitedFaces?: number;
  maxTransientPatankarImbalance?: number;
  rhsBlowupDetected?: boolean;
  pseudoTimeStepMinS?: number;
  pseudoTimeStepMeanS?: number;
  pseudoTimeStepMaxS?: number;
  pseudoTransientMaxDiagRatio?: number;
}

export interface MomentEvidence3D {
  value: number;
  referencePoint: {
    x: number;
    y: number;
    z: number;
  };
  referenceAxis: "Z";
  dimensionalMoment: number;
  pressureMoment: number;
  viscousMoment: number;
  wallFaceCount: number;
}

export interface YPlusEvidence3D {
  min: number;
  max: number;
  mean: number;
  areaWeightedMean: number;
  p95: number;
  wallFaceCount: number;
  wallDistanceMin: number;
  wallDistanceMax: number;
  source: "LIVE_WALL_SOLUTION";
}

export interface VectorComponents3D {
  Fx: number;
  Fy: number;
  Fz: number;
}

export interface ForcesEvidence3D {
  pressure: VectorComponents3D;
  viscous: VectorComponents3D;
  matrixConsistentViscous?: VectorComponents3D & {
    source:
      | 'UNIFIED_LOG_LAW_WALL_FUNCTION'
      | 'UNIFIED_AUTOMATIC_ALL_YPLUS_BLENDED'
      | 'UNIFIED_MOLECULAR_SUBLAYER_LOW_RE'
      | 'UNIFIED_LAMINAR_NO_SLIP'
      | 'EFFECTIVE_VISCOSITY_FVM_GRADIENT';
  };
  wallShearSource?:
    | 'UNIFIED_LOG_LAW_WALL_FUNCTION'
    | 'UNIFIED_AUTOMATIC_ALL_YPLUS_BLENDED'
    | 'UNIFIED_MOLECULAR_SUBLAYER_LOW_RE'
    | 'UNIFIED_LAMINAR_NO_SLIP';
  total: VectorComponents3D;
  windAxis: {
    lift: number;
    drag: number;
  };
  coefficients: {
    CL: number;
    CD: number;
  };
}

export interface FlowReferenceEvidence3D {
  rho: number;
  Uinf: number;
  dynamicPressure: number;
  chord: number;
  referenceArea: number;
  angleOfAttackDeg: number;
}

export interface ForceStabilityEvidence3D {
  passed: boolean;
  clDeltaWindow: number;
  cdDeltaWindow: number;
  cmDeltaWindow: number;
  clRelativeWindowChange: number;
  cdRelativeWindowChange: number;
  cmRelativeWindowChange: number;
  windowSize: number;
}

export interface ContinuityAudit3D {
  local: {
    l1: number;
    l2: number;
    linf: number;
    maxCellId: number;
  };
  globalBoundaryBalance: {
    inletMassFlow: number;
    outletMassFlowRaw: number;
    outletMassFlowScaled: number;
    absoluteImbalanceRaw: number;
    relativeImbalanceRaw: number;
    absoluteImbalanceAfterScaling: number;
    relativeImbalanceAfterScaling: number;
  };
  outletScaling: {
    enabled: boolean;
    scaleFactor: number;
    minAllowed: number;
    maxAllowed: number;
    invariantSatisfied: boolean;
    invariantDiff: number;
  };
  rawMassImbalance: number;
  postScalingMassImbalance: number;
  rawConservationPassed: boolean;
  scaledConservationPassed: boolean;
}

export interface MetricProvenanceDetails {
  value: number;
  metricDefinition: string;
  normalization: string;
  units: string;
  threshold: number;
  source: string;
  isMeshDependent?: boolean;
}

export interface WallTreatmentEvidence3D {
  wallTreatment: "LOG_LAW_WALL_FUNCTIONS" | "WALL_RESOLVED_LOW_RE" | "AUTOMATIC_ALL_YPLUS";
  effectiveWallMode?: "LAMINAR" | "LOG_LAW_WALL_FUNCTIONS" | "WALL_RESOLVED_LOW_RE" | "AUTOMATIC_ALL_YPLUS";
  wallShearSource?:
    | "UNIFIED_LOG_LAW_WALL_FUNCTION"
    | "UNIFIED_AUTOMATIC_ALL_YPLUS_BLENDED"
    | "UNIFIED_MOLECULAR_SUBLAYER_LOW_RE"
    | "UNIFIED_LAMINAR_NO_SLIP";
  requiredYPlusRegime: "LOG_LAW_RANGE_30_TO_300" | "VISCOUS_SUB_LAYER_LESS_THAN_1" | "ALL_YPLUS_BLENDED_0_TO_300";
  yPlusBounds?: {
    min: number;
    max: number;
  };
  measuredYPlus: {
    min: number;
    mean: number;
    max: number;
    p95: number;
  };
  wallRegime?: "VISCOUS_SUBLAYER" | "TRANSITIONAL_BUFFER" | "LOG_LAW_LAYER" | "EXCESSIVE_YPLUS";
  transitionalWallFaces?: number;
  viscousSublayerWallFaces?: number;
  excessiveYPlusWallFaces?: number;
  incompatibleWallFaces?: number;
  compatible: boolean;
  explanation: string;
}

export interface ConvergenceAudit3D {
  converged: boolean;
  iteration: number;
  effectiveMaxIterations: number;
  effectiveMinIterations: number;
  terminationReason: 'CONVERGED' | 'MAX_ITERATIONS_REACHED' | 'DIVERGED' | 'FAILED';
  terminationIteration: number;
  continuityPassed: boolean;
  momentumPassed: boolean;
  velocityPassed: boolean;
  pressurePassed: boolean;
  forceStabilityPassed: boolean;
  turbulencePassed: boolean;
  continuity: {
    l1: number;
    l2: number;
    linf: number;
    maxCellId: number;
  };
  momentum: number;
  momentumResidualL1: number;
  momentumResidualL2: number;
  momentumResidualLinf: number;
  momentumTolerance: number;
  blockingMomentumMetric: 'MOMENTUM_LINF' | 'MOMENTUM_L1' | 'MOMENTUM_L2';
  momentumDetails?: MetricProvenanceDetails;
  pressureCorrection: number;
  pressureCorrectionDetails?: MetricProvenanceDetails;
  velocityCorrection: number;
  velocityCorrectionDetails?: MetricProvenanceDetails;
  turbulence: {
    kResidual: number;
    omegaResidual: number;
    kLinearResidual?: number;
    omegaLinearResidual?: number;
    kPdeResidual?: number;
    omegaPdeResidual?: number;
    omegaBcResidual?: number;
    kFieldUpdate?: number;
    omegaFieldUpdate?: number;
    nutFieldUpdate?: number;
    kDetails?: MetricProvenanceDetails;
    omegaDetails?: MetricProvenanceDetails;
    kLinearResidualDetails?: MetricProvenanceDetails;
    omegaLinearResidualDetails?: MetricProvenanceDetails;
    kPdeResidualDetails?: MetricProvenanceDetails;
    omegaPdeResidualDetails?: MetricProvenanceDetails;
    omegaBcResidualDetails?: MetricProvenanceDetails;
    kFieldUpdateDetails?: MetricProvenanceDetails;
    omegaFieldUpdateDetails?: MetricProvenanceDetails;
    nutFieldUpdateDetails?: MetricProvenanceDetails;
    sstAssemblyCount?: number;
    kSolveCount?: number;
    omegaSolveCount?: number;
    nuTUpdateCount?: number;
  };
  flow: {
    maxVelocity: number;
    minPressure: number;
    maxPressure: number;
  };
  limiters?: {
    velocityClamped: number;
    pressureClamped: number;
    turbulenceClamped: number;
  };
  forceStability?: ForceStabilityEvidence3D;
  rhieChowNorm?: number;
  faceFluxCorrectionNorm?: number;
  outletScaleFactor?: number;
  wallTreatmentEvidence?: WallTreatmentEvidence3D;
  poissonConverged?: boolean;
  poissonIterations?: number;
  poissonRelativeResidual?: number;
  poissonFailureReason?: string;
  poissonFailureCount?: number;
  terminalState?: CanonicalTerminalState;
  terminalStateContract?: TerminalStateContract;
  rawPositivityAudit?: RawTurbulencePositivityAudit;
  pressureInterpolationAudit?: PressureInterpolationConsistencyAudit3D;
  momentumReconstructionDiagnostics?: MomentumReconstructionDiagnostics3D;
  pseudoTransientAudit?: PseudoTransientAudit3D;
  steadyConvergenceStatus?: SteadyConvergenceStatus3D;
  steadyConvergenceAudit?: SteadyConvergenceAudit3D;
  wallFaceCompatibilityLedger?: WallFaceCompatibilityLedger3D;
}

export interface AerodynamicMonitors3D {
  pressureDropPa: number;        // Inlet avg pressure - Outlet avg pressure
  dragForceN: number;             // Total drag force on wall surfaces (N)
  liftForceN: number;             // Total lift force on wall surfaces (N)
  pitchingMomentNm?: number;      // Total pitching moment about quarter-chord
  pressureDragForceN: number;     // Pressure contribution to drag
  viscousDragForceN: number;      // Viscous shear contribution to drag
  dragCoefficientCd: number;      // Drag coefficient Cd
  liftCoefficientCl: number;      // Lift coefficient Cl
  pitchingMomentCm?: number;      // Pitching moment coefficient Cm
  referenceAreaM2: number;        // Reference area for Cd, Cl
  referenceVelocityMS: number;    // Reference velocity U_infinity
  moment?: MomentEvidence3D;
  yPlus?: YPlusEvidence3D;
  forces?: ForcesEvidence3D;
  reference?: FlowReferenceEvidence3D;
  forceStabilityPassed?: boolean;
}

export interface ProvenanceIntegrityReport {
  valid: boolean;
  cadRevisionHash: string | number;
  canonicalGeometryHash: string;
  bRepHash?: string;
  meshHash?: string;
  meshContentHash?: string;
  solutionFullHash?: string;
  bindingSource?: 'EXTERNAL_AUTHORITATIVE_BINDING' | 'DOMAIN_BINDING_TEST_UTILITY' | 'INTERNAL_AUTO_SEALED_TEST_UTILITY';
  externalTrustVerified?: boolean;
  executionId?: string;
  failureReasons: string[];
}

export interface NumericalQualificationReport {
  converged: boolean;
  terminationReason: 'CONVERGED' | 'MAX_ITERATIONS_REACHED' | 'DIVERGED' | 'FAILED';
  terminalState?: CanonicalTerminalState;
  terminalStateContract?: TerminalStateContract;
  physicalQualification?: PhysicalQualificationStatus;
  productionCapable?: false;
  forceStabilityPassed: boolean;
  iterations: number;
  finalContinuityResidual: number;
  finalMomentumResidual: number;
}

export interface CfdSolution3D {
  mesh: FvmMesh3D;
  fluid: FluidProperties3D;
  reynoldsNumber: number;
  flowRegime: 'LAMINAR' | 'TURBULENT';
  velocity: VelocityField3D;
  pressure: number[];             // Static pressure at cell centers (Pa)
  turbulence?: TurbulenceField3D;
  faceFluxes?: number[];
  iterationHistory: CfdIterationLog3D[];
  totalIterations: number;
  iterations?: number;
  converged: boolean;
  finalContinuityResidual: number;
  finalMomentumResidual: number;
  globalMassImbalanceNorm: number;
  monitors: AerodynamicMonitors3D;
  numericalStatus: 'STABLE' | 'SENSITIVE' | 'ILL_CONDITIONED' | 'UNSTABLE' | 'INVALID';
  terminalState?: CanonicalTerminalState;
  terminalStateContract?: TerminalStateContract;
  physicalQualification?: PhysicalQualificationStatus;
  productionCapable?: false;
  continuityAudit?: ContinuityAudit3D;
  convergenceAudit?: ConvergenceAudit3D;
  provenanceIntegrity?: ProvenanceIntegrityReport;
  numericalQualification?: NumericalQualificationReport;
  bernoulliVelocityAudit?: BernoulliAndVelocityConsistencyAudit3D;
  solutionStateHash?: string;
  forceStateHash?: string;
}

export interface PressureInterpolationConsistencyAudit3D {
  geometryRule: 'DISTANCE_WEIGHTED_OWNER_NEIGHBOR';
  assemblyVsResidualMaxDiffPa: number;
  assemblyVsRhieChowGradMaxDiffPa: number;
  legacyUnweightedVsWeightedMaxDiffPa: number;
  legacyWorstFaceId: number;
  pPrimeGradParityMaxDiffPa: number;
  poissonToFluxParityMaxDiffKgS: number;
  weightedInterpolationVerified: boolean;
}

export interface MomentumReconstructionDiagnostics3D {
  scheme: SolverConfig3D['upwindScheme'];
  centralDifferenceBlendingFactor: number | null;
  tvdLimiter: 'VAN_LEER' | 'MINMOD' | 'SUPERBEE' | null;
  totalInternalFaces: number;
  smoothFaces: number;
  extremaLimitedFaces: number;
  /**
   * Internal faces where limiting modified the second-order reconstruction while retaining
   * a strictly positive upwind-to-downwind blending weight (alphaAvg > 1e-12), including
   * partial slope/TVD limiting (0 < psi < 1) and downwind face-pair clamps (alpha = 1).
   */
  partiallyLimitedFaces?: number;
  /**
   * Internal non-flat faces that genuinely collapsed to pure First-Order Upwind
   * (effective blending weight alphaAvg <= 1e-12).
   */
  fouFallbackFaces?: number;
  flatOrZeroFluxFaces: number;
  extremaOvershootFaces: number;
  alphaMin: number;
  alphaMean: number;
  alphaMax: number;
  /**
   * Formal telemetry definition (frozen post-Mission 021):
   *   fouFallbackFraction = fouFallbackFaces / totalInternalFaces
   * Strictly measures genuine alpha = 0 FOU fallbacks, excluding partial limiting and
   * downwind face-pair clamping (tracked separately in partiallyLimitedFaces).
   */
  fouFallbackFraction: number;
  netDeferredFluxImbalance: number;
}

export interface BernoulliAndVelocityConsistencyAudit3D {
  referenceDynamicPressurePa: number;
  inletPressureMeanPa: number;
  outletPressureMeanPa: number;
  inletTotalPressureMassAvgPa: number;
  outletTotalPressureMassAvgPa: number;
  netMechanicalEnergyFluxW: number;
  cellCenteredVelocity: {
    maxCpStatic_pRef0: number;
    minCpStatic_pRef0: number;
    maxCpStatic_pInRef: number;
    maxCpTotal_pRef0: number;
    minCpTotal_pRef0: number;
    maxCpTotal_pInRef: number;
    staticViolationFraction_pRef0: number;
    totalViolationFraction_pRef0: number;
    totalViolationFraction_pInRef: number;
    worstTotalCellId: number;
    worstTotalSpeedMS: number;
    worstTotalPressurePa: number;
  };
  faceFluxVelocity: {
    maxCpTotalFaceLsq_pRef0: number;
    maxCpTotalFaceLsq_pInRef: number;
    totalViolationFractionFaceLsq_pRef0: number;
    peakCellFaceLsqSpeedMS: number;
    peakCellCpTotalFaceLsq_pRef0: number;
    peakCellVelocityDeltaMS: number;
    peakCellCpTotalDelta: number;
    maxVnFaceMinusVnInterpMS: number;
    worstVnMismatchFaceId: number;
    maxCellFaceLsqDeltaMS: number;
    worstVelocityMismatchCellId: number;
    explicitlySeparated: true;
  };
  pressureInterpolationAudit?: PressureInterpolationConsistencyAudit3D;
}
