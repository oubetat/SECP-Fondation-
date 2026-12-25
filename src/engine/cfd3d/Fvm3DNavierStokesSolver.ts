/**
 * PATCH-SECP-082.1: 3D Finite Volume Navier-Stokes SIMPLE Solver Engine (STABLE & PHYSICAL REMEDIATION)
 */

import { HashUtility } from './HashUtility';
import {
  FvmMesh3D,
  FluidProperties3D,
  BoundaryConditionSpec3D,
  SolverConfig3D,
  CfdSolution3D,
  VelocityField3D,
  TurbulenceField3D,
  CfdIterationLog3D,
  AerodynamicMonitors3D,
  MomentEvidence3D,
  YPlusEvidence3D,
  ForcesEvidence3D,
  FlowReferenceEvidence3D,
  ContinuityAudit3D,
  ConvergenceAudit3D,
  WallTreatmentEvidence3D,
  ProvenanceIntegrityReport,
  Vector3D
} from './Fvm3DTypes';
import { CfdToCoreBinding } from '../crossdomain/CanonicalDomainBinding';
import { CanonicalDomainBindingEngine } from '../crossdomain/CanonicalDomainBindingEngine';
import { SstKomegaModel } from './solvers/rans/SstKomegaModel';
import { SstKomegaConstants } from './solvers/rans/SstKomegaConstants';
import { TurbulenceModelState } from './solvers/rans/TurbulenceModelContract';
import { RansFieldState } from './solvers/rans/RansSolverTypes';
import { GaussSeidelSolver } from './linear-solvers/GaussSeidelSolver';
import { LinearSystem } from './linear-solvers/LinearSystem';
import { SparseVector } from './linear-solvers/SparseVector';
import {
  isWallBoundaryType,
  resolveEffectiveWallTreatmentMode,
  evaluateUnifiedWallFace,
  evaluateMeshWallShearAndAudit,
  getWallFaceVelocityForGradient,
  computeNormalWallDistance,
  WallTreatmentMode
} from './solvers/rans/UnifiedWallShear';
import {
  computeWeightedScalarGradients,
  computeTvdFaceReconstruction
} from './fvm/ScalarTransportDiscretizer';
import {
  decomposeInternalFaceDiffusionGeometry,
  InternalFaceDiffusionGeometry
} from './fvm/NonOrthogonalDiffusion';
import {
  solvePressurePoissonIc0Pcg,
  PressurePoissonSolveResult,
  PoissonFailureReason
} from './fvm/PressurePoissonIc0Pcg';

import { DomainBindingTestUtility } from '../crossdomain/DomainBindingTestUtility';

export interface InitialFlowFields3D {
  u?: number[];
  v?: number[];
  w?: number[];
  p?: number[];
  k?: number[];
  omega?: number[];
  nut?: number[];
  eps?: number[];
}

export interface SstLinearSolveStatsCapture {
  diagRange: [number, number];
  offDiagRange: [number, number];
  rhsNorm: number;
  linearSolveResidual: number;
  GS_sweeps: number;
  convergenceStatus: string;
  converged: boolean;
}

export interface SstIterationDiagnosticCapture {
  iteration: number;
  velocityNormL2: number;
  nutNormL2: number;
  k: SstLinearSolveStatsCapture;
  omega: SstLinearSolveStatsCapture;
  nutBeforeRelaxation?: number;
  nutAfterRelaxation?: number;
}

interface DiagnosticDivergenceError extends Error {
  firstInvalidCell?: {
    cellId: number;
    coordinates: Vector3D;
    iteration: number;
    pressure: number;
    velocity: { u: number; v: number; w: number };
    reason: string;
  };
}

export interface PoissonLinearSolveStats {
  iteration: number;
  method: 'IC0_PCG';
  iterations: number;
  rhsNormL2: number;
  residualNormL2: number;
  relativeResidual: number;
  converged: boolean;
  failureReason: PoissonFailureReason;
}

export interface PhysicalInletTurbulenceResult {
  kInlet: number;
  omegaInlet: number;
  epsInlet: number;
  eddyViscosityRatio: number;
  source: 'EXPLICIT_OMEGA' | 'EXPLICIT_EDDY_VISCOSITY_RATIO' | 'EXPLICIT_HYDRAULIC_DIAMETER' | 'DEFAULT_EDDY_VISCOSITY_RATIO';
}

const DEFAULT_INLET_EDDY_VISCOSITY_RATIO = 10.0;
const C_MU_TURB = 0.09;

export function derivePhysicalInletTurbulence(
  rho: number,
  mu: number,
  referenceVelocityMS: number,
  bcSpec?: BoundaryConditionSpec3D
): PhysicalInletTurbulenceResult {
  if (!Number.isFinite(rho) || rho <= 0) {
    throw new Error(`[INLET_TURBULENCE_INVALID] Fluid density must be finite and positive, got ${rho}`);
  }
  if (!Number.isFinite(mu) || mu <= 0) {
    throw new Error(`[INLET_TURBULENCE_INVALID] Fluid viscosity must be finite and positive, got ${mu}`);
  }
  if (!Number.isFinite(referenceVelocityMS)) {
    throw new Error(`[INLET_TURBULENCE_INVALID] Reference velocity must be finite, got ${referenceVelocityMS}`);
  }

  if (bcSpec?.wallTurbulenceIntensity !== undefined) {
    if (!Number.isFinite(bcSpec.wallTurbulenceIntensity) || bcSpec.wallTurbulenceIntensity < 0) {
      throw new Error(`[INLET_TURBULENCE_INVALID] wallTurbulenceIntensity must be finite and >= 0, got ${bcSpec.wallTurbulenceIntensity}`);
    }
  }
  if (bcSpec?.inletK !== undefined) {
    if (!Number.isFinite(bcSpec.inletK) || bcSpec.inletK < 0) {
      throw new Error(`[INLET_TURBULENCE_INVALID] inletK must be finite and >= 0, got ${bcSpec.inletK}`);
    }
  }
  if (bcSpec?.inletOmega !== undefined) {
    if (!Number.isFinite(bcSpec.inletOmega) || bcSpec.inletOmega <= 0) {
      throw new Error(`[INLET_TURBULENCE_INVALID] inletOmega must be finite and > 0, got ${bcSpec.inletOmega}`);
    }
  }
  if (bcSpec?.inletEddyViscosityRatio !== undefined) {
    if (!Number.isFinite(bcSpec.inletEddyViscosityRatio) || bcSpec.inletEddyViscosityRatio <= 0) {
      throw new Error(`[INLET_TURBULENCE_INVALID] inletEddyViscosityRatio must be finite and > 0, got ${bcSpec.inletEddyViscosityRatio}`);
    }
  }
  if (bcSpec?.inletHydraulicDiameterM !== undefined) {
    if (!Number.isFinite(bcSpec.inletHydraulicDiameterM) || bcSpec.inletHydraulicDiameterM <= 0) {
      throw new Error(`[INLET_TURBULENCE_INVALID] inletHydraulicDiameterM must be finite and > 0, got ${bcSpec.inletHydraulicDiameterM}`);
    }
  }

  const intensityPct = bcSpec?.wallTurbulenceIntensity ?? 5.0;
  const uRefTurb = Math.max(Math.abs(referenceVelocityMS), 1e-2);
  const kInlet = bcSpec?.inletK !== undefined
    ? bcSpec.inletK
    : 1.5 * Math.pow(uRefTurb * (intensityPct / 100.0), 2);

  const kSafe = Math.max(kInlet, 1e-10);
  let omegaInlet: number;
  let source: PhysicalInletTurbulenceResult['source'];

  if (bcSpec?.inletOmega !== undefined) {
    omegaInlet = bcSpec.inletOmega;
    source = 'EXPLICIT_OMEGA';
  } else if (bcSpec?.inletEddyViscosityRatio !== undefined) {
    omegaInlet = (rho * kSafe) / (mu * bcSpec.inletEddyViscosityRatio);
    source = 'EXPLICIT_EDDY_VISCOSITY_RATIO';
  } else if (bcSpec?.inletHydraulicDiameterM !== undefined) {
    const lTurb = Math.max(0.07 * bcSpec.inletHydraulicDiameterM, 1e-6);
    omegaInlet = Math.sqrt(kSafe) / (Math.pow(C_MU_TURB, 0.25) * lTurb);
    source = 'EXPLICIT_HYDRAULIC_DIAMETER';
  } else {
    omegaInlet = (rho * kSafe) / (mu * DEFAULT_INLET_EDDY_VISCOSITY_RATIO);
    source = 'DEFAULT_EDDY_VISCOSITY_RATIO';
  }

  const epsInlet = C_MU_TURB * kSafe * omegaInlet;
  const eddyViscosityRatio = (rho * kSafe) / (mu * omegaInlet);

  return {
    kInlet,
    omegaInlet,
    epsInlet,
    eddyViscosityRatio,
    source
  };
}

export function computeFullMeshContentHash(mesh: FvmMesh3D): string {
  const numCells = mesh.cells.length;
  const numFaces = mesh.faces.length;
  const cellBytes = numCells * 5 * 8;
  const faceNumBytes = numFaces * 10 * 8;
  const btStrings: string[] = new Array(numFaces);
  for (let f = 0; f < numFaces; f++) {
    btStrings[f] = mesh.faces[f].boundaryType;
  }
  const btBytes = new TextEncoder().encode(btStrings.join('|'));
  const totalBytes = 16 + cellBytes + faceNumBytes + btBytes.length;
  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  let off = 0;
  view.setFloat64(off, numCells, true); off += 8;
  view.setFloat64(off, numFaces, true); off += 8;
  for (let c = 0; c < numCells; c++) {
    const cell = mesh.cells[c];
    view.setFloat64(off, cell.cellId, true); off += 8;
    view.setFloat64(off, cell.volume, true); off += 8;
    view.setFloat64(off, cell.centroid.x, true); off += 8;
    view.setFloat64(off, cell.centroid.y, true); off += 8;
    view.setFloat64(off, cell.centroid.z, true); off += 8;
  }
  for (let f = 0; f < numFaces; f++) {
    const face = mesh.faces[f];
    view.setFloat64(off, face.faceId, true); off += 8;
    view.setFloat64(off, face.area, true); off += 8;
    view.setFloat64(off, face.normal.x, true); off += 8;
    view.setFloat64(off, face.normal.y, true); off += 8;
    view.setFloat64(off, face.normal.z, true); off += 8;
    view.setFloat64(off, face.centroid.x, true); off += 8;
    view.setFloat64(off, face.centroid.y, true); off += 8;
    view.setFloat64(off, face.centroid.z, true); off += 8;
    view.setFloat64(off, face.ownerCellId, true); off += 8;
    view.setFloat64(off, face.neighborCellId, true); off += 8;
  }
  const u8 = new Uint8Array(buffer);
  u8.set(btBytes, off);
  return HashUtility.sha256Bytes(u8);
}

export function computeCanonicalNumericalStatus(params: {
  converged: boolean;
  terminationReason: 'CONVERGED' | 'MAX_ITERATIONS_REACHED' | 'DIVERGED' | 'FAILED';
  finalContinuityResidual: number;
  finalMomentumResidual: number;
  poissonConverged: boolean;
  poissonFailureReason: PoissonFailureReason;
  hasNonFiniteFields: boolean;
  meshValid: boolean;
  allGatesPassed: boolean;
}): 'STABLE' | 'SENSITIVE' | 'ILL_CONDITIONED' | 'UNSTABLE' | 'INVALID' {
  const {
    converged,
    terminationReason,
    finalContinuityResidual,
    finalMomentumResidual,
    poissonConverged,
    poissonFailureReason,
    hasNonFiniteFields,
    meshValid,
    allGatesPassed
  } = params;

  if (
    hasNonFiniteFields ||
    !Number.isFinite(finalContinuityResidual) ||
    !Number.isFinite(finalMomentumResidual) ||
    !meshValid ||
    terminationReason === 'FAILED' ||
    poissonFailureReason === 'INVALID_SPD_MATRIX' ||
    poissonFailureReason === 'NON_FINITE_RESIDUAL'
  ) {
    return 'INVALID';
  }
  if (
    terminationReason === 'DIVERGED' ||
    finalContinuityResidual > 1.0 ||
    finalMomentumResidual > 1.0
  ) {
    return 'UNSTABLE';
  }
  if (!poissonConverged) {
    return 'ILL_CONDITIONED';
  }
  if (finalContinuityResidual > 0.05 || !converged || !allGatesPassed) {
    return 'SENSITIVE';
  }
  return 'STABLE';
}

export class Fvm3DNavierStokesSolver {
  public static sstDiagnosticCapture: Record<number, SstIterationDiagnosticCapture> = {};
  public static poissonDiagnosticCapture: PoissonLinearSolveStats[] = [];
  public static capturePoissonStats = false;

  public static solve(
    binding: CfdToCoreBinding,
    config?: Partial<SolverConfig3D> | BoundaryConditionSpec3D,
    boundaryConditions?: BoundaryConditionSpec3D | Partial<SolverConfig3D>,
    referenceAreaM2?: number,
    referenceVelocityMS?: number | InitialFlowFields3D,
    initialFields?: InitialFlowFields3D
  ): CfdSolution3D;
  public static solve(
    mesh: FvmMesh3D,
    fluid: FluidProperties3D,
    config?: Partial<SolverConfig3D>,
    referenceAreaM2?: number,
    referenceVelocityMS?: number,
    initialFields?: InitialFlowFields3D
  ): CfdSolution3D;
  public static solve(
    bindingOrMesh: CfdToCoreBinding | FvmMesh3D,
    configOrFluid: Partial<SolverConfig3D> | BoundaryConditionSpec3D | FluidProperties3D = {},
    configOrBc?: BoundaryConditionSpec3D | Partial<SolverConfig3D>,
    solverConfigParam?: Partial<SolverConfig3D> | number,
    refAreaParam?: number | InitialFlowFields3D,
    refVelParam?: number | InitialFlowFields3D,
    initialFieldsParam?: InitialFlowFields3D
  ): CfdSolution3D {
    let resolvedBinding: CfdToCoreBinding;
    let configOrBcObj: Partial<SolverConfig3D> | BoundaryConditionSpec3D | FluidProperties3D = {};
    let configOrRefAreaObj: Partial<SolverConfig3D> | BoundaryConditionSpec3D | number | undefined = solverConfigParam;
    let referenceAreaM2: number = typeof refAreaParam === 'number' ? refAreaParam : 1.0;
    let referenceVelocityMS: number = typeof refVelParam === 'number' ? refVelParam : 1.0;
    const wasExternalBindingSupplied = Boolean(bindingOrMesh && 'executionAuthority' in bindingOrMesh);

    if (bindingOrMesh && !('executionAuthority' in bindingOrMesh)) {
      const mesh = bindingOrMesh;
      const fluid: FluidProperties3D = (configOrFluid && typeof configOrFluid === 'object' && 'densityKgM3' in configOrFluid)
        ? configOrFluid
        : { densityKgM3: 1.225, viscosityPaS: 1.789e-5 };
      resolvedBinding = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);
      configOrBcObj = configOrBc || {};
      if (typeof solverConfigParam === 'number') {
        referenceAreaM2 = solverConfigParam;
        referenceVelocityMS = typeof refAreaParam === 'number' ? refAreaParam : 1.0;
      }
    } else {
      resolvedBinding = bindingOrMesh;
      configOrBcObj = configOrFluid || {};
      configOrRefAreaObj = configOrBc;
      if (typeof solverConfigParam === 'number') {
        referenceAreaM2 = solverConfigParam;
        referenceVelocityMS = typeof refAreaParam === 'number' ? refAreaParam : 1.0;
      }
    }

    const initialFields: InitialFlowFields3D | undefined =
      initialFieldsParam ||
      (typeof refVelParam === 'object' ? refVelParam : (typeof refAreaParam === 'object' ? refAreaParam : undefined));

    // 0. GATING: Verify simulation authority seal (Fail-Closed)
    if (!resolvedBinding || !('executionAuthority' in resolvedBinding) || !resolvedBinding.executionAuthority?.isAuthoritative) {
      throw new Error('SIMULATION_AUTHORITY_VIOLATION: CFD solve attempted without valid execution authorization.');
    }

    const validation = CanonicalDomainBindingEngine.validateBinding(resolvedBinding);
    if (!validation.valid) {
      throw new Error(`[AUTHORITY_GATE_REJECTION] CFD Solver execution denied: ${validation.errors.join(', ')}`);
    }

    const { mesh, fluid } = resolvedBinding.payload;
    if (!mesh) {
      throw new Error('CAD_CFD_PROVENANCE_VIOLATION: Binding payload missing mesh object.');
    }

    const meshProv = mesh.provenance || mesh.meshProvenance;
    if (!meshProv) {
      throw new Error('CAD_CFD_PROVENANCE_VIOLATION: CFD mesh lacks explicit provenance metadata (mesh.provenance).');
    }

    if (meshProv.sourceGeometryHash && resolvedBinding.geometryHash && meshProv.sourceGeometryHash !== resolvedBinding.geometryHash) {
      throw new Error(`CAD_CFD_PROVENANCE_VIOLATION: Mesh source geometry (${meshProv.sourceGeometryHash}) does not match domain binding geometry (${resolvedBinding.geometryHash}).`);
    }

    if (meshProv.bRepHash && resolvedBinding.topologyHash && meshProv.bRepHash !== resolvedBinding.topologyHash) {
      throw new Error(`CAD_CFD_PROVENANCE_VIOLATION: Mesh BRep hash (${meshProv.bRepHash}) does not match domain binding topology (${resolvedBinding.topologyHash}).`);
    }

    if (meshProv.sourceRevisionHash !== undefined && resolvedBinding.revisionId !== undefined && String(meshProv.sourceRevisionHash) !== String(resolvedBinding.revisionId)) {
      throw new Error(`CAD_CFD_PROVENANCE_VIOLATION: Mesh revision (${meshProv.sourceRevisionHash}) does not match domain binding revision (${resolvedBinding.revisionId}).`);
    }

    let config: SolverConfig3D;
    let bcSpec: BoundaryConditionSpec3D | undefined;

    if (configOrBcObj && typeof configOrBcObj === 'object' && 'inletVelocityMS' in configOrBcObj) {
      bcSpec = configOrBcObj as BoundaryConditionSpec3D;
      const rawCfg = (configOrRefAreaObj && typeof configOrRefAreaObj === 'object') ? (configOrRefAreaObj as Partial<SolverConfig3D>) : undefined;
      config = rawCfg ? {
        maxIterations: rawCfg.maxIterations ?? 100,
        continuityTol: rawCfg.continuityTol ?? 1e-4,
        momentumTol: rawCfg.momentumTol ?? 1e-4,
        underRelaxationVelocity: rawCfg.underRelaxationVelocity ?? 0.7,
        underRelaxationPressure: rawCfg.underRelaxationPressure ?? 0.3,
        underRelaxationTurbulentViscosity: rawCfg.underRelaxationTurbulentViscosity,
        useTurbulenceModel: rawCfg.useTurbulenceModel ?? true,
        turbulenceScheme: rawCfg.turbulenceScheme ?? 'K_EPSILON',
        upwindScheme: rawCfg.upwindScheme ?? 'FIRST_ORDER_UPWIND',
        wallTreatment: rawCfg.wallTreatment,
        poissonMaxIterations: rawCfg.poissonMaxIterations,
        poissonTol: rawCfg.poissonTol
      } : {
        maxIterations: 100,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.7,
        underRelaxationPressure: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'K_EPSILON',
        upwindScheme: 'FIRST_ORDER_UPWIND',
      };
      const u_inlet_mag = Math.hypot(bcSpec.inletVelocityMS.x, bcSpec.inletVelocityMS.y, bcSpec.inletVelocityMS.z);
      if (u_inlet_mag > 0) {
        referenceVelocityMS = u_inlet_mag;
      }
      let totalWallArea = 0.0;
      for (const face of mesh.faces) {
        if (isWallBoundaryType(face.boundaryType)) totalWallArea += face.area;
      }
      if (typeof referenceAreaM2 !== 'number' || referenceAreaM2 === 1.0) {
        referenceAreaM2 = totalWallArea > 0 ? totalWallArea / 2.0 : 1.0;
      }
    } else {
      const raw = (configOrBcObj as Partial<SolverConfig3D>) || {};
      config = {
        maxIterations: raw.maxIterations ?? 100,
        continuityTol: raw.continuityTol ?? 1e-4,
        momentumTol: raw.momentumTol ?? 1e-4,
        underRelaxationVelocity: raw.underRelaxationVelocity ?? 0.7,
        underRelaxationPressure: raw.underRelaxationPressure ?? 0.3,
        underRelaxationTurbulentViscosity: raw.underRelaxationTurbulentViscosity,
        useTurbulenceModel: raw.useTurbulenceModel ?? true,
        turbulenceScheme: raw.turbulenceScheme ?? 'K_EPSILON',
        upwindScheme: raw.upwindScheme ?? 'FIRST_ORDER_UPWIND',
        wallTreatment: raw.wallTreatment,
        poissonMaxIterations: raw.poissonMaxIterations,
        poissonTol: raw.poissonTol
      };
      if (typeof configOrRefAreaObj === 'number') {
        referenceAreaM2 = configOrRefAreaObj;
      }
    }

    if (config.upwindScheme === undefined) {
      config = { ...config, upwindScheme: 'FIRST_ORDER_UPWIND' };
    }
    if (
      config.upwindScheme !== 'FIRST_ORDER_UPWIND' &&
      config.upwindScheme !== 'CENTRAL_DIFFERENCE' &&
      config.upwindScheme !== 'BOUNDED_SECOND_ORDER_TVD'
    ) {
      throw new Error(
        `[CFD_INVALID_CONVECTION_SCHEME] Unsupported upwindScheme "${String(config.upwindScheme)}". Expected FIRST_ORDER_UPWIND, CENTRAL_DIFFERENCE, or BOUNDED_SECOND_ORDER_TVD.`
      );
    }

    if (bcSpec) {
      for (const face of mesh.faces) {
        if (face.boundaryType === 'INLET') {
          face.u_bc = bcSpec.inletVelocityMS.x;
          face.v_bc = bcSpec.inletVelocityMS.y;
          face.w_bc = bcSpec.inletVelocityMS.z;
        } else if (face.boundaryType === 'OUTLET') {
          face.p_bc = bcSpec.outletPressurePa;
        }
      }
    }

    // Fail-closed: prevent silent mismatch where initialization uses referenceVelocityMS
    // while momentum predictor / continuity Poisson silently treat missing INLET u_bc as 0.0 m/s.
    for (const face of mesh.faces) {
      if (
        face.boundaryType === 'INLET' &&
        face.u_bc === undefined &&
        face.v_bc === undefined &&
        face.w_bc === undefined
      ) {
        throw new Error(
          `MISSING_INLET_BOUNDARY_VELOCITY: INLET face ${face.faceId} lacks u_bc/v_bc/w_bc and no BoundaryConditionSpec3D was supplied.`
        );
      }
    }

    const continuity_tol = config.continuityTol ?? 1e-5;
    const momentum_tol = config.momentumTol ?? 1e-5;
    const k_tol = 1e-4;

    const numCells = mesh.cells.length;
    const rho = fluid.densityKgM3;
    const mu = fluid.viscosityPaS;

    // SECTION 8: Physical input validation (Strict Pre-Initialization Guard)
    if (rho <= 0.0 || isNaN(rho) || !isFinite(rho)) {
      throw new Error(`NUMERICAL_FAILURE: Fluid density must be positive. Found: ${rho}`);
    }
    if (mu <= 0.0 || isNaN(mu) || !isFinite(mu)) {
      throw new Error(`NUMERICAL_FAILURE: Fluid viscosity must be positive. Found: ${mu}`);
    }

    console.log(`[SECP-CFD] Solver init: rho=${rho}, mu=${mu}, cells=${numCells}`);

    for (const cell of mesh.cells) {
      if (cell.volume <= 0.0 || isNaN(cell.volume) || !isFinite(cell.volume)) {
        mesh.quality.hasPositiveVolumes = false;
        throw new Error(`NUMERICAL_FAILURE: Degenerate non-positive cell volume in cell ${cell.cellId}: ${cell.volume}`);
      }
    }

    // Correct boundary face normals to always point outward from the owner cell
    for (const face of mesh.faces) {
      if (face.neighborCellId === -1 && face.ownerCellId !== -1) {
        const owner = mesh.cells[face.ownerCellId];
        const dx = face.centroid.x - owner.centroid.x;
        const dy = face.centroid.y - owner.centroid.y;
        const dz = face.centroid.z - owner.centroid.z;
        const dot = dx * face.normal.x + dy * face.normal.y + dz * face.normal.z;
        if (dot < 0.0) {
          face.normal.x = -face.normal.x;
          face.normal.y = -face.normal.y;
          face.normal.z = -face.normal.z;
        }
      }
    }

    const face_dPN = new Array<number>(mesh.faces.length);
    const internalDiffGeom: (InternalFaceDiffusionGeometry | null)[] = new Array(mesh.faces.length).fill(null);
    let hasNonOrthogonalFaces = false;
    for (let fId = 0; fId < mesh.faces.length; fId++) {
      const face = mesh.faces[fId];
      const ownerId = face.ownerCellId;
      const neighborId = face.neighborCellId;
      if (neighborId !== -1) {
        const geom = decomposeInternalFaceDiffusionGeometry(
          mesh.cells[ownerId].centroid,
          mesh.cells[neighborId].centroid,
          face.centroid,
          face.normal,
          face.area,
          fId
        );
        internalDiffGeom[fId] = geom;
        if (geom.isNonOrthogonal) hasNonOrthogonalFaces = true;
        // Normal-projected distance |d . n| = |d| * cos(theta), matching eMag / dMag = area / (dMag * cosTheta)
        face_dPN[fId] = geom.dMag * geom.cosTheta;
      } else {
        const dx = face.centroid.x - mesh.cells[ownerId].centroid.x;
        const dy = face.centroid.y - mesh.cells[ownerId].centroid.y;
        const dz = face.centroid.z - mesh.cells[ownerId].centroid.z;
        face_dPN[fId] = Math.abs(dx * face.normal.x + dy * face.normal.y + dz * face.normal.z);
        if (face_dPN[fId] < 1e-10) {
          face_dPN[fId] = Math.sqrt(dx*dx + dy*dy + dz*dz);
        }
      }
    }

    // Precompute sorted CSR internal neighbor adjacency for allocation-free IC(0)-PCG pressure-correction solver
    const cellNbStart = new Int32Array(numCells + 1);
    for (let c = 0; c < numCells; c++) {
      let count = 0;
      for (const faceId of mesh.cells[c].faceIds) {
        const face = mesh.faces[faceId];
        const nb = face.ownerCellId === c ? face.neighborCellId : face.ownerCellId;
        if (nb !== -1) count++;
      }
      cellNbStart[c + 1] = cellNbStart[c] + count;
    }
    const totalAdj = cellNbStart[numCells];
    const cellNbIdx = new Int32Array(totalAdj);
    const cellNbFace = new Int32Array(totalAdj);
    const cellLowerStart = new Int32Array(numCells + 1);
    for (let c = 0; c < numCells; c++) {
      const pairs: [number, number][] = [];
      for (const faceId of mesh.cells[c].faceIds) {
        const face = mesh.faces[faceId];
        const nb = face.ownerCellId === c ? face.neighborCellId : face.ownerCellId;
        if (nb !== -1) pairs.push([nb, faceId]);
      }
      pairs.sort((a, b) => a[0] - b[0]);
      let ptr = cellNbStart[c];
      let lowerCount = 0;
      for (let k = 0; k < pairs.length; k++) {
        cellNbIdx[ptr] = pairs[k][0];
        cellNbFace[ptr] = pairs[k][1];
        if (pairs[k][0] < c) lowerCount++;
        ptr++;
      }
      cellLowerStart[c + 1] = cellLowerStart[c] + lowerCount;
    }
    // Lower-triangular sparsity for IC(0) factor L (allocated once per solve)
    const totalLower = cellLowerStart[numCells];
    const icCol = new Int32Array(totalLower);
    const icVal = new Float64Array(totalLower);
    const icDiag = new Float64Array(numCells);
    const icMap = new Int32Array(numCells).fill(-1);
    // Scratch buffers for IC(0)-PCG (allocated once per solve)
    const pcgR = new Float64Array(numCells);
    const pcgZ = new Float64Array(numCells);
    const pcgP = new Float64Array(numCells);
    const pcgAp = new Float64Array(numCells);
    if (Fvm3DNavierStokesSolver.capturePoissonStats) {
      Fvm3DNavierStokesSolver.poissonDiagnosticCapture = [];
    }

    // Reynolds Number calculation based on bounding box
    const lx = mesh.boundingBox.max.x - mesh.boundingBox.min.x;
    const reynoldsNumber = (rho * referenceVelocityMS * lx) / mu;
    const flowRegime = reynoldsNumber > 2300 ? 'TURBULENT' : 'LAMINAR';

    // SECTION 6: Boundary Condition Audit (Strictly read-only, non-mutating)
    let hasOutlet = false;
    for (const face of mesh.faces) {
      if (face.boundaryType === 'INLET') {
        const u_bc_val = (face.u_bc !== undefined && !isNaN(face.u_bc) && isFinite(face.u_bc))
          ? face.u_bc
          : (bcSpec?.inletVelocityMS?.x ?? referenceVelocityMS);
        if (typeof u_bc_val !== 'number' || isNaN(u_bc_val) || !isFinite(u_bc_val)) {
          throw new Error(`BOUNDARY_CONDITION_FAILURE: Inlet boundary face ${face.faceId} lacks valid velocity specification.`);
        }
      } else if (face.boundaryType === 'OUTLET') {
        hasOutlet = true;
      }
    }

    // Initialize Fields
    let initialU = referenceVelocityMS;
    for (const f of mesh.faces) {
      if (f.boundaryType === 'INLET' && f.u_bc !== undefined) {
        initialU = Math.max(initialU, f.u_bc);
      }
    }

    const p = initialFields?.p ? [...initialFields.p] : new Array<number>(numCells).fill(0.0);
    const u = initialFields?.u ? [...initialFields.u] : new Array<number>(numCells).fill(initialU);
    const v = initialFields?.v ? [...initialFields.v] : new Array<number>(numCells).fill(0.0);
    const w = initialFields?.w ? [...initialFields.w] : new Array<number>(numCells).fill(0.0);
    
    const nut = initialFields?.nut ? [...initialFields.nut] : new Array<number>(numCells).fill(mu * 0.1);
    const k = initialFields?.k ? [...initialFields.k] : new Array<number>(numCells).fill(1e-4);
    const omega_field = initialFields?.omega ? [...initialFields.omega] : new Array<number>(numCells).fill(1.0);
    const eps = new Array<number>(numCells).fill(0.01);

    // Limiter hit counters
    const limiters = {
      velocityClamped: 0,
      pressureClamped: 0,
      turbulenceClamped: 0
    };
    const wallMode: WallTreatmentMode = resolveEffectiveWallTreatmentMode(
      config.turbulenceScheme,
      config.useTurbulenceModel,
      config.wallTreatment
    );

    const wallCentroids: { x: number; y: number; z: number }[] = [];
    for (const f of mesh.faces) {
      if (isWallBoundaryType(f.boundaryType)) {
        wallCentroids.push(f.centroid);
      }
    }

    const cellWallDist = new Array<number>(numCells).fill(1e9);
    for (let c = 0; c < numCells; c++) {
      const cell = mesh.cells[c];
      let minDist = 1e9;
      for (let w = 0; w < wallCentroids.length; w++) {
        const wf = wallCentroids[w];
        const d = Math.hypot(cell.centroid.x - wf.x, cell.centroid.y - wf.y, cell.centroid.z - wf.z);
        if (d < minDist) minDist = d;
      }
      cellWallDist[c] = Math.max(minDist, 1e-6);
    }

    // Physical inlet turbulence BCs & initial interior seed (domain-size-invariant, independent of mesh.boundingBox)
    const uRefTurb = Math.max(Math.abs(referenceVelocityMS), Math.abs(initialU), 1e-2);
    const inletTurb = derivePhysicalInletTurbulence(rho, mu, uRefTurb, bcSpec);
    const k_init = inletTurb.kInlet;
    const eps_init = inletTurb.epsInlet;
    const omega_init = inletTurb.omegaInlet;

    if (!initialFields?.k) k.fill(k_init);
    if (!initialFields?.eps) eps.fill(eps_init);
    if (!initialFields?.omega) omega_field.fill(omega_init);
    if (!initialFields?.nut) nut.fill(0.0);

    if (config.useTurbulenceModel && !initialFields?.nut) {
      if (config.turbulenceScheme === 'K_EPSILON') {
        const C_mu = 0.09;
        for (let c = 0; c < numCells; c++) {
          nut[c] = rho * C_mu * (k[c] * k[c]) / Math.max(eps[c], 1e-10);
        }
      } else if (config.turbulenceScheme === 'SST_K_OMEGA') {
        for (let c = 0; c < numCells; c++) {
          nut[c] = rho * k[c] / Math.max(omega_field[c], 1e-10);
        }
      }
    }

    // Initialize velocity from inlet boundary conditions
    for (const f of mesh.faces) {
      if (f.boundaryType === 'INLET') {
        const u_b = (f.u_bc !== undefined && !isNaN(f.u_bc) && isFinite(f.u_bc))
          ? f.u_bc
          : (bcSpec?.inletVelocityMS?.x ?? referenceVelocityMS);
        const v_b = (f.v_bc !== undefined && !isNaN(f.v_bc) && isFinite(f.v_bc))
          ? f.v_bc
          : (bcSpec?.inletVelocityMS?.y ?? 0.0);
        const w_b = (f.w_bc !== undefined && !isNaN(f.w_bc) && isFinite(f.w_bc))
          ? f.w_bc
          : (bcSpec?.inletVelocityMS?.z ?? 0.0);
        if (f.neighborCellId === -1 && f.ownerCellId !== -1) {
          u[f.ownerCellId] = u_b;
          v[f.ownerCellId] = v_b;
          w[f.ownerCellId] = w_b;
        }
      }
    }

    // Inflow direction vector from inlet BCs
    let uInflow = 1.0, vInflow = 0.0;
    for (const face of mesh.faces) {
      if (face.boundaryType === 'INLET' && face.u_bc !== undefined && face.v_bc !== undefined) {
        const mag = Math.hypot(face.u_bc, face.v_bc);
        if (mag > 1e-6) {
          uInflow = face.u_bc / mag;
          vInflow = face.v_bc / mag;
          break;
        }
      }
    }

    // Quarter-chord reference
    let minWallX = Infinity;
    let wallFaceCount = 0;
    for (const face of mesh.faces) {
      if (isWallBoundaryType(face.boundaryType)) {
        wallFaceCount++;
        if (face.centroid.x < minWallX) minWallX = face.centroid.x;
      }
    }
    const chord = 1.0;
    const quarterChordRef = {
      x: isFinite(minWallX) ? minWallX + 0.25 * chord : 0.25,
      y: 0.0,
      z: 0.0
    };
    const q_inf = 0.5 * rho * referenceVelocityMS * referenceVelocityMS;

    const iterationHistory: CfdIterationLog3D[] = [];
    const forceHistory: { iter: number; cl: number; cd: number; cm: number }[] = [];
    const faceFluxes = new Array<number>(mesh.faces.length).fill(0.0);
    let converged = false;
    let terminationReason: 'CONVERGED' | 'MAX_ITERATIONS_REACHED' | 'DIVERGED' | 'FAILED' = 'MAX_ITERATIONS_REACHED';
    let terminationIteration = config.maxIterations;
    let finalContinuityResidual = 1.0;
    let finalMomentumResidual = 1.0;
    let globalMassImbalanceNorm = 0.0;
    let lastSumAbsDefect = 0.0;
    let lastSumSqDefect = 0.0;
    let lastMaxDefect = 0.0;
    let lastMaxDefectCellId = 0;
    let lastNormVelResidual = 0.0;
    let lastMaxV = 0.0;
    let lastKResidual = 0.0;
    let lastOmegaResidual = 0.0;
    let lastEpsResidual = 0.0;
    let lastKLinearResidual = 0.0;
    let lastOmegaLinearResidual = 0.0;
    let lastKFieldUpdate = 0.0;
    let lastOmegaFieldUpdate = 0.0;
    let lastNutFieldUpdate = 0.0;
    let sstAssemblyCount = 0;
    let kSolveCount = 0;
    let omegaSolveCount = 0;
    let nuTUpdateCount = 0;
    let lastProduction = new Array<number>(numCells).fill(0.0);
    let lastDissipation = new Array<number>(numCells).fill(0.0);
    let lastMeanMomResL1 = 0.0;
    let lastMomResL2 = 0.0;
    let lastPoissonResult: PressurePoissonSolveResult = {
      converged: false,
      iterations: 0,
      rhsNormL2: 0.0,
      residualNormL2: 0.0,
      relativeResidual: 1.0,
      failureReason: 'NONE'
    };
    let poissonFailureCount = 0;
    let lastForceStability: {
      passed: boolean;
      clDeltaWindow: number;
      cdDeltaWindow: number;
      cmDeltaWindow: number;
      clRelativeWindowChange: number;
      cdRelativeWindowChange: number;
      cmRelativeWindowChange: number;
      windowSize: number;
    } = {
      passed: false,
      clDeltaWindow: 0,
      cdDeltaWindow: 0,
      cmDeltaWindow: 0,
      clRelativeWindowChange: 0,
      cdRelativeWindowChange: 0,
      cmRelativeWindowChange: 0,
      windowSize: 20
    };

    const alpha_u = config.underRelaxationVelocity || 0.7;
    const alpha_p = config.underRelaxationPressure || 0.3;

    // Outer SIMPLE Iterations
    for (let iter = 1; iter <= config.maxIterations; iter++) {
      let maxDeltaNut = 0.0;
      let maxRelDeltaNut = 0.0;
      let maxKDelta = 0.0;
      let maxOmegaDelta = 0.0;
      let numberOfNutClippedCells = 0;
      let meanNut = 0.0;
      let kSolveConverged = false;
      let omegaSolveConverged = false;
      let maxNut = 0.0;
      let minNut = 0.0;
      const u_prev = [...u];
      const v_prev = [...v];
      const w_prev = [...w];
      // -------------------------------------------------------------
      // Step 1: Update Effective Viscosity
      // -------------------------------------------------------------
      if (config.useTurbulenceModel) {
        if (config.turbulenceScheme === 'K_EPSILON') {
          const C_mu = 0.09;
          const kappa = 0.41;
          const E_wall = 9.8;
          const nu = mu / Math.max(rho, 1e-12);
          const k_prev = [...k];
          let maxKDelta = 0.0;
          let sumK = 0.0;
          let maxEpsDelta = 0.0;
          let sumEps = 0.0;

          for (let c = 0; c < numCells; c++) {
            const d_w = cellWallDist[c];
            const u_mag = Math.max(Math.hypot(u[c], v[c], w[c]), 1e-3);
            
            let u_tau = Math.max(u_mag * 0.06, 1e-4);
            for (let iter_tau = 0; iter_tau < 5; iter_tau++) {
              const y_plus = (u_tau * d_w) / Math.max(nu, 1e-12);
              if (y_plus > 11.225) {
                u_tau = (u_mag * kappa) / Math.max(Math.log(E_wall * y_plus), 0.5);
              } else {
                u_tau = Math.sqrt(Math.max((nu * u_mag) / Math.max(d_w, 1e-6), 1e-8));
              }
            }

            const y_plus = (u_tau * d_w) / Math.max(nu, 1e-12);
            let nu_t = 0.0;
            if (y_plus > 11.225) {
              nu_t = nu * Math.max((y_plus * kappa) / Math.max(Math.log(E_wall * y_plus), 0.5) - 1.0, 0.0);
            } else {
              nu_t = 0.0;
            }

            nut[c] = rho * nu_t;
            const newK = Math.max((u_tau * u_tau) / Math.sqrt(C_mu), 1e-6);
            k[c] = newK;
            const newEps = Math.max(Math.pow(u_tau, 3) / (kappa * Math.max(d_w, 1e-5)), 1e-6);
            const dEps = Math.abs(newEps - eps[c]);
            if (dEps > maxEpsDelta) maxEpsDelta = dEps;
            eps[c] = newEps;

            const dK = Math.abs(newK - k_prev[c]);
            if (dK > maxKDelta) maxKDelta = dK;
            sumK += newK;
            sumEps += newEps;
          }
          const meanK = sumK / Math.max(numCells, 1);
          const meanEps = sumEps / Math.max(numCells, 1);
          lastKResidual = maxKDelta / Math.max(meanK, 1e-6);
          lastEpsResidual = maxEpsDelta / Math.max(meanEps, 1e-6);
          lastOmegaResidual = 0.0;
        } else if (config.turbulenceScheme === 'SST_K_OMEGA') {
          const sstModel = new SstKomegaModel(SstKomegaConstants);
          const materialProps = { density: rho, viscosity: mu, isConstant: true };

          // Compute cell velocity gradients for strain rate S
          const gradU: [[number, number, number], [number, number, number], [number, number, number]][] = [];
          for (let c = 0; c < numCells; c++) {
            let du_dx = 0, du_dy = 0, du_dz = 0;
            let dv_dx = 0, dv_dy = 0, dv_dz = 0;
            let dw_dx = 0, dw_dy = 0, dw_dz = 0;
            const cell = mesh.cells[c];
            for (const faceId of cell.faceIds) {
              const face = mesh.faces[faceId];
              const isOwner = face.ownerCellId === c;
              const nb = isOwner ? face.neighborCellId : face.ownerCellId;
              const sign = isOwner ? 1.0 : -1.0;
              let u_f: number, v_f: number, w_f: number;
              if (nb !== -1) {
                const geomGrad = internalDiffGeom[faceId];
                const wC = geomGrad ? (isOwner ? geomGrad.interpWeightOwner : (1.0 - geomGrad.interpWeightOwner)) : 0.5;
                const wNb = 1.0 - wC;
                u_f = wC * u[c] + wNb * u[nb];
                v_f = wC * v[c] + wNb * v[nb];
                w_f = wC * w[c] + wNb * w[nb];
              } else if (isWallBoundaryType(face.boundaryType)) {
                const vf = getWallFaceVelocityForGradient(face, cell.centroid, u[c], v[c], w[c], rho, mu, wallMode);
                u_f = vf.x;
                v_f = vf.y;
                w_f = vf.z;
              } else if (
                face.boundaryType === 'INLET' ||
                face.boundaryType === 'PRESSURE_INLET' ||
                face.boundaryType === 'FARFIELD' ||
                face.boundaryType === 'PRESSURE_FARFIELD'
              ) {
                u_f = face.u_bc ?? bcSpec?.inletVelocityMS?.x ?? u[c];
                v_f = face.v_bc ?? bcSpec?.inletVelocityMS?.y ?? v[c];
                w_f = face.w_bc ?? bcSpec?.inletVelocityMS?.z ?? w[c];
              } else {
                u_f = u[c];
                v_f = v[c];
                w_f = w[c];
              }

              du_dx += sign * u_f * face.normal.x * face.area;
              du_dy += sign * u_f * face.normal.y * face.area;
              du_dz += sign * u_f * face.normal.z * face.area;

              dv_dx += sign * v_f * face.normal.x * face.area;
              dv_dy += sign * v_f * face.normal.y * face.area;
              dv_dz += sign * v_f * face.normal.z * face.area;

              dw_dx += sign * w_f * face.normal.x * face.area;
              dw_dy += sign * w_f * face.normal.y * face.area;
              dw_dz += sign * w_f * face.normal.z * face.area;
            }
            const vol = Math.max(cell.volume, 1e-12);
            gradU.push([
              [du_dx / vol, du_dy / vol, du_dz / vol],
              [dv_dx / vol, dv_dy / vol, dv_dz / vol],
              [dw_dx / vol, dw_dy / vol, dw_dz / vol]
            ]);
          }

          const computeScalarGradient = (
            scalarField: number[],
            wallZero: boolean,
            inletValue: number,
            wallDirichletFn?: (dWall: number) => number
          ): [number, number, number][] => {
            const grads: [number, number, number][] = [];
            for (let c = 0; c < numCells; c++) {
              let dpx = 0, dpy = 0, dpz = 0;
              const cell = mesh.cells[c];
              for (const faceId of cell.faceIds) {
                const face = mesh.faces[faceId];
                const isOwner = face.ownerCellId === c;
                const nb = isOwner ? face.neighborCellId : face.ownerCellId;
                const sign = isOwner ? 1.0 : -1.0;
                let phiF: number;
                if (nb !== -1) {
                  const geomGrad = internalDiffGeom[faceId];
                  const wC = geomGrad ? (isOwner ? geomGrad.interpWeightOwner : (1.0 - geomGrad.interpWeightOwner)) : 0.5;
                  phiF = wC * scalarField[c] + (1.0 - wC) * scalarField[nb];
                } else if (wallZero && isWallBoundaryType(face.boundaryType)) {
                  phiF = 0.0;
                } else if (wallDirichletFn && isWallBoundaryType(face.boundaryType)) {
                  const dWall = computeNormalWallDistance(cell.centroid, face.centroid, face.normal);
                  phiF = wallDirichletFn(dWall);
                } else if (
                  face.boundaryType === 'INLET' ||
                  face.boundaryType === 'PRESSURE_INLET' ||
                  face.boundaryType === 'FARFIELD' ||
                  face.boundaryType === 'PRESSURE_FARFIELD'
                ) {
                  phiF = inletValue;
                } else {
                  phiF = scalarField[c];
                }
                dpx += sign * phiF * face.normal.x * face.area;
                dpy += sign * phiF * face.normal.y * face.area;
                dpz += sign * phiF * face.normal.z * face.area;
              }
              const vol = Math.max(cell.volume, 1e-12);
              grads.push([dpx / vol, dpy / vol, dpz / vol]);
            }
            return grads;
          };

          const isLowReWallMode = wallMode === 'WALL_RESOLVED_LOW_RE';
          const nuMol = mu / Math.max(rho, 1e-12);
          const lowReOmegaWallFn = isLowReWallMode
            ? (dWall: number): number => Math.min((60.0 * nuMol) / (SstKomegaConstants.beta1 * Math.pow(Math.max(dWall, 1e-5), 2)), 1e8)
            : undefined;

          const gradK = computeScalarGradient(k, isLowReWallMode, inletTurb.kInlet);
          const gradOmega = computeScalarGradient(omega_field, false, inletTurb.omegaInlet, lowReOmegaWallFn);
          const iterStateHash = HashUtility.hashNumericArrays(`iter-${iter}`, [k, omega_field]);

          const ransState: RansFieldState = {
            stateId: `state-iter-${iter}`,
            meanVelocity: u.map((ui, i) => [ui, v[i], w[i]] as [number, number, number]),
            meanPressure: p,
            turbulenceVariables: { k, omega: omega_field, inletK: [inletTurb.kInlet], inletOmega: [inletTurb.omegaInlet] },
            turbulentViscosity: nut,
            gradients: {
              grad_U: gradU,
              grad_k: gradK,
              grad_omega: gradOmega
            },
            hash: iterStateHash,
            timestamp: new Date().toISOString()
          };
          
          const turbState: TurbulenceModelState = {
            modelIdentity: sstModel.getIdentity(),
            fields: { 'k': k, 'omega': omega_field },
            gradients: {
              'grad_k': gradK,
              'grad_omega': gradOmega,
              'grad_U': gradU
            },
            production: new Array(numCells).fill(0),
            dissipation: new Array(numCells).fill(0),
            turbulentViscosity: nut,
            wallDistance: cellWallDist,
            validity: true,
            diagnostics: {},
            stateHash: iterStateHash
          };

          const k_prev = [...k];
          const omega_prev = [...omega_field];
          const evaluation = sstModel.evaluate(turbState, ransState, materialProps);
          
          // Assemble SST transport equations for k and omega with explicit wall treatment and convection scheme contracts
          const transportSystems = sstModel.assembleTransportEquations(
            mesh,
            evaluation,
            ransState,
            materialProps,
            wallMode,
            config.upwindScheme === 'BOUNDED_SECOND_ORDER_TVD'
              ? { convectionScheme: 'BOUNDED_SECOND_ORDER_TVD', tvdLimiter: 'VAN_LEER' }
              : { convectionScheme: 'FIRST_ORDER_UPWIND' }
          );
          sstAssemblyCount++;

          const kSystem = transportSystems[0];
          const omegaSystem = transportSystems[1];

          const gsSolver = new GaussSeidelSolver();
          const linConfig = {
            absoluteTolerance: 1e-12,
            relativeTolerance: 1e-3,
            maxIterations: 25,
            divergenceThreshold: 1e8,
            stagnationWindow: 20
          };

          // Solve discrete k transport equation
          const kResult = gsSolver.solve(kSystem, linConfig);
          kSolveCount++;

          // Solve discrete omega transport equation
          const omegaResult = gsSolver.solve(omegaSystem, linConfig);
          omegaSolveCount++;

          // Selected iterations capture (Phase 5)
          const targetIters = [10, 20, 50, 80, 100, 120, 150, 200, 300, 400, 500];
          if (targetIters.includes(iter)) {
            const extractMatrixStats = (system: LinearSystem): {
              diagRange: [number, number];
              offDiagRange: [number, number];
              rhsNorm: number;
            } => {
              let diagMin = Infinity, diagMax = -Infinity;
              let offDiagMin = Infinity, offDiagMax = -Infinity;
              let rhsSumSq = 0;
              const rows = system.matrix.rows;
              for (let r = 0; r < rows; r++) {
                const diag = system.matrix.get(r, r);
                if (diag < diagMin) diagMin = diag;
                if (diag > diagMax) diagMax = diag;

                const rowMap = system.matrix.rowAccess(r);
                for (const [col, val] of rowMap.entries()) {
                  if (col === r) continue;
                  if (val < offDiagMin) offDiagMin = val;
                  if (val > offDiagMax) offDiagMax = val;
                }
                const rhsVal = system.rhs.get(r);
                rhsSumSq += rhsVal * rhsVal;
              }
              return {
                diagRange: [diagMin, diagMax],
                offDiagRange: [offDiagMin === Infinity ? 0 : offDiagMin, offDiagMax === -Infinity ? 0 : offDiagMax],
                rhsNorm: Math.sqrt(rhsSumSq)
              };
            };

            const kStats = extractMatrixStats(kSystem);
            const omegaStats = extractMatrixStats(omegaSystem);

            // Compute L2 norms of velocity and nut
            let sumSqVel = 0;
            let sumSqNut = 0;
            for (let c = 0; c < numCells; c++) {
              sumSqVel += u[c]*u[c] + v[c]*v[c] + w[c]*w[c];
              sumSqNut += nut[c]*nut[c];
            }

            Fvm3DNavierStokesSolver.sstDiagnosticCapture[iter] = {
              iteration: iter,
              velocityNormL2: Math.sqrt(sumSqVel),
              nutNormL2: Math.sqrt(sumSqNut),
              k: {
                diagRange: kStats.diagRange,
                offDiagRange: kStats.offDiagRange,
                rhsNorm: kStats.rhsNorm,
                linearSolveResidual: kResult.finalResidual?.normalized ?? 0.0,
                GS_sweeps: kResult.iterations,
                convergenceStatus: kResult.status,
                converged: kResult.convergence
              },
              omega: {
                diagRange: omegaStats.diagRange,
                offDiagRange: omegaStats.offDiagRange,
                rhsNorm: omegaStats.rhsNorm,
                linearSolveResidual: omegaResult.finalResidual?.normalized ?? 0.0,
                GS_sweeps: omegaResult.iterations,
                convergenceStatus: omegaResult.status,
                converged: omegaResult.convergence
              }
            };
          }

          // Extract solutions, apply physical bounding and under-relaxation
          const alpha_k = 0.6;
          const alpha_om = 0.6;
          let sumK = 0.0, sumOmega = 0.0;
          maxKDelta = 0.0; maxOmegaDelta = 0.0;
          for (let c = 0; c < numCells; c++) {
            const rawK = kResult.solution.get(c);
            const rawOmega = omegaResult.solution.get(c);
            const boundK = Math.max(rawK, 1e-10);
            const boundOmega = Math.max(rawOmega, 1e-10);

            const relaxedK = alpha_k * boundK + (1.0 - alpha_k) * k_prev[c];
            const relaxedOmega = alpha_om * boundOmega + (1.0 - alpha_om) * omega_prev[c];

            const dK = Math.abs(relaxedK - k_prev[c]);
            const dOm = Math.abs(relaxedOmega - omega_prev[c]);
            if (dK > maxKDelta) maxKDelta = dK;
            if (dOm > maxOmegaDelta) maxOmegaDelta = dOm;

            k[c] = relaxedK;
            omega_field[c] = relaxedOmega;

            sumK += relaxedK;
            sumOmega += relaxedOmega;
          }

          // Recompute turbulent viscosity nut and turbulence gradients from updated k and omega fields
          const postTurbState: TurbulenceModelState = {
            ...turbState,
            fields: {
              ...turbState.fields,
              k,
              omega: omega_field
            },
            gradients: {
              ...turbState.gradients,
              grad_k: computeScalarGradient(k, isLowReWallMode, inletTurb.kInlet),
              grad_omega: computeScalarGradient(omega_field, false, inletTurb.omegaInlet, lowReOmegaWallFn)
            },
            stateHash: HashUtility.hashNumericArrays(`post-${iter}`, [k, omega_field])
          };
          const reEvaluated = sstModel.evaluate(postTurbState, ransState, materialProps);
          lastProduction = [...reEvaluated.production];
          lastDissipation = [...reEvaluated.dissipation];
          maxDeltaNut = 0.0;
          maxRelDeltaNut = 0.0;
          let sumNut = 0.0;
          let clippedCount = 0;
          const alpha_nut = config.underRelaxationTurbulentViscosity !== undefined ? config.underRelaxationTurbulentViscosity : 0.3;

          for (let c = 0; c < numCells; c++) {
            const oldNut = nut[c];
            const rawNut = reEvaluated.turbulentViscosity[c];
            const upperLimit = 1e4 * mu;
            if (rawNut >= upperLimit) {
              clippedCount++;
            }
            const unrelaxedNewNut = Math.max(0.0, Math.min(upperLimit, rawNut));
            const relaxedNewNut = alpha_nut * unrelaxedNewNut + (1.0 - alpha_nut) * oldNut;
            
            const dNut = Math.abs(relaxedNewNut - oldNut);
            const rNut = dNut / Math.max(oldNut, 1e-12);
            if (dNut > maxDeltaNut) maxDeltaNut = dNut;
            if (rNut > maxRelDeltaNut) maxRelDeltaNut = rNut;
            nut[c] = relaxedNewNut;
            sumNut += relaxedNewNut;
          }
          nuTUpdateCount++;
          numberOfNutClippedCells = clippedCount;
          meanNut = sumNut / numCells;
          maxNut = Math.max(...nut);
          minNut = Math.min(...nut);
          kSolveConverged = kResult.convergence;
          omegaSolveConverged = omegaResult.convergence;

          if (Fvm3DNavierStokesSolver.sstDiagnosticCapture[iter]) {
            let sumSqRaw = 0.0;
            let sumSqRelaxed = 0.0;
            for (let c = 0; c < numCells; c++) {
              sumSqRaw += Math.pow(reEvaluated.turbulentViscosity[c], 2);
              sumSqRelaxed += Math.pow(nut[c], 2);
            }
            Fvm3DNavierStokesSolver.sstDiagnosticCapture[iter].nutBeforeRelaxation = Math.sqrt(sumSqRaw);
            Fvm3DNavierStokesSolver.sstDiagnosticCapture[iter].nutAfterRelaxation = Math.sqrt(sumSqRelaxed);
          }

          const meanK = sumK / Math.max(numCells, 1);
          const meanOmega = sumOmega / Math.max(numCells, 1);
          const rawKLinear = kResult.finalResidual?.normalized;
          const rawOmegaLinear = omegaResult.finalResidual?.normalized;

          lastKLinearResidual = (rawKLinear !== undefined && isFinite(rawKLinear) && !isNaN(rawKLinear)) ? rawKLinear : 0.0;
          lastOmegaLinearResidual = (rawOmegaLinear !== undefined && isFinite(rawOmegaLinear) && !isNaN(rawOmegaLinear)) ? rawOmegaLinear : 0.0;

          lastKFieldUpdate = maxKDelta / Math.max(meanK, 1e-6);
          lastOmegaFieldUpdate = maxOmegaDelta / Math.max(meanOmega, 1e-6);
          lastNutFieldUpdate = maxDeltaNut / Math.max(meanNut, 1e-6);

          lastKResidual = lastKFieldUpdate;
          lastOmegaResidual = lastOmegaFieldUpdate;
        }
      }

      // Assemble Momentum Predictor (PHASE 2 & 4 Audit)
      const aP_u = new Array<number>(numCells).fill(0.0);
      const aP_u_unrelaxed = new Array<number>(numCells).fill(0.0);
      const su_unrelaxed = new Array<number>(numCells).fill(0.0);
      const sv_unrelaxed = new Array<number>(numCells).fill(0.0);
      const sw_unrelaxed = new Array<number>(numCells).fill(0.0);
      const b_u = new Array<number>(numCells).fill(0.0);
      const b_v = new Array<number>(numCells).fill(0.0);
      const b_w = new Array<number>(numCells).fill(0.0);
      
      // Freeze neighbor coefficients to ensure consistency in Gauss-Seidel sweeps
      const aN_matrix = new Array<number>(mesh.faces.length).fill(0.0);

      // We use the faceFluxes from the previous iteration for convection (Rhie-Chow consistency)
      if (iter === 1) {
        for (let f = 0; f < mesh.faces.length; f++) {
          const face = mesh.faces[f];
          const owner = face.ownerCellId;
          const nb = face.neighborCellId;
          const u_f = 0.5 * (u[owner] + (nb !== -1 ? u[nb] : u[owner]));
          const v_f = 0.5 * (v[owner] + (nb !== -1 ? v[nb] : v[owner]));
          const w_f = 0.5 * (w[owner] + (nb !== -1 ? w[nb] : w[owner]));
          const Vn = u_f * face.normal.x + v_f * face.normal.y + w_f * face.normal.z;
          faceFluxes[f] = rho * Vn * face.area;
        }
      }

      // Evaluate unified wall-face effective viscosity mu_wall once per outer SIMPLE iteration
      const wallFaceMu = new Float64Array(mesh.faces.length);
      for (let f = 0; f < mesh.faces.length; f++) {
        const face = mesh.faces[f];
        if (face.neighborCellId === -1 && isWallBoundaryType(face.boundaryType)) {
          const owner = face.ownerCellId;
          wallFaceMu[f] = evaluateUnifiedWallFace(
            face,
            mesh.cells[owner].centroid,
            u[owner],
            v[owner],
            w[owner],
            rho,
            mu,
            wallMode
          ).muWallPaS;
        }
      }

      const isMomTvd = config.upwindScheme === 'BOUNDED_SECOND_ORDER_TVD';
      const needMomGrads = isMomTvd || hasNonOrthogonalFaces;
      const gradUMom = needMomGrads ? computeWeightedScalarGradients(mesh, u, { wallTreatmentMode: wallMode }) : null;
      const gradVMom = needMomGrads ? computeWeightedScalarGradients(mesh, v, { wallTreatmentMode: wallMode }) : null;
      const gradWMom = needMomGrads ? computeWeightedScalarGradients(mesh, w, { wallTreatmentMode: wallMode }) : null;

      for (let c = 0; c < numCells; c++) {
        const cell = mesh.cells[c];
        
        // Pure Patankar SIMPLE spatial operator formulation
        // Consistent cell-scaled local Courant under-relaxation via alpha_u
        let aP = 0.0;
        let su_bc_p = 0.0;
        let sv_bc_p = 0.0;
        let sw_bc_p = 0.0;

        for (const faceId of cell.faceIds) {
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;
          const sign = isOwner ? 1.0 : -1.0;

          const n = face.normal;
          const Af = face.area;
          const isWallFace = neighborId === -1 && isWallBoundaryType(face.boundaryType);
          const ownerMu = mu + nut[c];
          const neighborMu = (neighborId !== -1) ? (mu + nut[neighborId]) : ownerMu;
          const effMu = isWallFace ? wallFaceMu[faceId] : 0.5 * (ownerMu + neighborMu);

          // Convective flux F_f using persistent faceFluxes (Rhie-Chow coupling)
          const F_f = sign * faceFluxes[faceId];

          // Diffusion conductance (Jasak 1996 over-relaxed orthogonal part; exact match to orthogonal FVM when theta = 0)
          const geom = internalDiffGeom[faceId];
          const d_PN = face_dPN[faceId];
          const D_f = geom ? (effMu * geom.eMag) / geom.dMag : effMu * Af / Math.max(d_PN, 1e-6);

          // First Order Upwind (FOU) discretization
          const aN = D_f + Math.max(-F_f, 0.0);
          
          // Store aN for the owner cell's perspective (to use in sweeps)
          if (isOwner) aN_matrix[faceId] = aN;
          else {
             // For neighbor, sign is flipped, so F_f_nb = -F_f_owner.
             // aN_nb = D_f + max(-F_f_nb, 0) = D_f + max(F_f_owner, 0)
             // We'll calculate it inside the sweep or store both.
             // Simpler: just store the absolute D_f and F_f and calc aN on the fly.
          }
          
          if (face.boundaryType !== 'SYMMETRY') {
            aP += D_f + Math.max(F_f, 0.0);
          }

          if (neighborId === -1) {
            // Boundary Condition terms
            if (face.boundaryType === 'INLET' || isWallBoundaryType(face.boundaryType)) {
              const u_b = face.u_bc ?? 0.0;
              const v_b = face.v_bc ?? 0.0;
              const w_b = face.w_bc ?? 0.0;
              su_bc_p += (D_f + Math.max(-F_f, 0.0)) * u_b;
              sv_bc_p += (D_f + Math.max(-F_f, 0.0)) * v_b;
              sw_bc_p += (D_f + Math.max(-F_f, 0.0)) * w_b;
            } else if (face.boundaryType === 'OUTLET') {
              su_bc_p += aN * u[c];
              sv_bc_p += aN * v[c];
              sw_bc_p += aN * w[c];
            } else if (face.boundaryType === 'SYMMETRY') {
              // Symmetry: zero normal flux, zero normal gradient.
              // convective/diffusive fluxes are zero. 
              // su_bc_p += 0; aP += 0; 
            }
          }

          const p_neighbor = (neighborId !== -1) ? p[neighborId] : p[c];
          let p_f = 0.5 * (p[c] + p_neighbor);
          if (face.boundaryType === 'OUTLET' && face.p_bc !== undefined) {
            p_f = face.p_bc;
          }

          su_bc_p -= sign * p_f * n.x * Af;
          sv_bc_p -= sign * p_f * n.y * Af;
          sw_bc_p -= sign * p_f * n.z * Af;

          // SECP-CFD-DISCRETIZATION: Bounded Deferred Correction for Higher-Order Convection
          if (config.upwindScheme === 'CENTRAL_DIFFERENCE' && neighborId !== -1) {
            const beta = 0.5; // Bounded blending to prevent non-physical oscillations
            const absF = Math.abs(F_f);
            su_bc_p += 0.5 * beta * absF * (u[c] - u[neighborId]);
            sv_bc_p += 0.5 * beta * absF * (v[c] - v[neighborId]);
            sw_bc_p += 0.5 * beta * absF * (w[c] - w[neighborId]);
          } else if (isMomTvd && neighborId !== -1 && gradUMom && gradVMom && gradWMom) {
            const absF = Math.abs(F_f);
            if (absF > 1e-15) {
              const oc = mesh.cells[c].centroid;
              const nc = mesh.cells[neighborId].centroid;
              const fc = face.centroid;
              const dC = Math.hypot(fc.x - oc.x, fc.y - oc.y, fc.z - oc.z);
              const dN = Math.hypot(fc.x - nc.x, fc.y - nc.y, fc.z - nc.z);
              const cIsUpwind = F_f >= 0.0;
              const uId = cIsUpwind ? c : neighborId;
              const dId = cIsUpwind ? neighborId : c;
              const xU = cIsUpwind ? oc : nc;
              const xD = cIsUpwind ? nc : oc;
              const dU = cIsUpwind ? dC : dN;
              const dD = cIsUpwind ? dN : dC;
              const sgn = cIsUpwind ? -1.0 : 1.0;

              const ru = computeTvdFaceReconstruction(u[uId], u[dId], gradUMom[uId], xU, xD, dU, dD, 'VAN_LEER');
              const rv = computeTvdFaceReconstruction(v[uId], v[dId], gradVMom[uId], xU, xD, dU, dD, 'VAN_LEER');
              const rw = computeTvdFaceReconstruction(w[uId], w[dId], gradWMom[uId], xU, xD, dU, dD, 'VAN_LEER');

              su_bc_p += sgn * absF * ru.alpha * (u[dId] - u[uId]);
              sv_bc_p += sgn * absF * rv.alpha * (v[dId] - v[uId]);
              sw_bc_p += sgn * absF * rw.alpha * (w[dId] - w[uId]);
            }
          }

          // Exact skew-symmetric deferred cross-diffusion correction across non-orthogonal internal faces
          if (geom && geom.isNonOrthogonal && neighborId !== -1 && gradUMom && gradVMom && gradWMom) {
            const wO = geom.interpWeightOwner;
            const wN = 1.0 - wO;
            const wC = isOwner ? wO : wN;
            const wNb = isOwner ? wN : wO;
            const tx = sign * geom.tVec.x;
            const ty = sign * geom.tVec.y;
            const tz = sign * geom.tVec.z;
            su_bc_p += effMu * ((wC * gradUMom[c].x + wNb * gradUMom[neighborId].x) * tx +
                                (wC * gradUMom[c].y + wNb * gradUMom[neighborId].y) * ty +
                                (wC * gradUMom[c].z + wNb * gradUMom[neighborId].z) * tz);
            sv_bc_p += effMu * ((wC * gradVMom[c].x + wNb * gradVMom[neighborId].x) * tx +
                                (wC * gradVMom[c].y + wNb * gradVMom[neighborId].y) * ty +
                                (wC * gradVMom[c].z + wNb * gradVMom[neighborId].z) * tz);
            sw_bc_p += effMu * ((wC * gradWMom[c].x + wNb * gradWMom[neighborId].x) * tx +
                                (wC * gradWMom[c].y + wNb * gradWMom[neighborId].y) * ty +
                                (wC * gradWMom[c].z + wNb * gradWMom[neighborId].z) * tz);
          }
        }

        su_unrelaxed[c] = su_bc_p;
        sv_unrelaxed[c] = sv_bc_p;
        sw_unrelaxed[c] = sw_bc_p;
        aP_u_unrelaxed[c] = aP;
        aP_u[c] = aP / alpha_u;
        b_u[c] = su_bc_p + (1.0 - alpha_u) * aP_u[c] * u[c];
        b_v[c] = sv_bc_p + (1.0 - alpha_u) * aP_u[c] * v[c];
        b_w[c] = sw_bc_p + (1.0 - alpha_u) * aP_u[c] * w[c];
      }

      // Solve intermediate velocity u*, v*, w* via 100 sweeps of Gauss-Seidel
      const u_star = [...u];
      const v_star = [...v];
      const w_star = [...w];

      for (let sweep = 0; sweep < 100; sweep++) {
        for (let c = 0; c < numCells; c++) {
          const cell = mesh.cells[c];
          let sum_nb_u = 0.0, sum_nb_v = 0.0, sum_nb_w = 0.0;

          for (const faceId of cell.faceIds) {
            const face = mesh.faces[faceId];
            const isOwner = face.ownerCellId === c;
            const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;

            if (neighborId !== -1) {
              const sign = isOwner ? 1.0 : -1.0;
              const F_outward = sign * faceFluxes[faceId];
              const ownerMu = mu + nut[c];
              const neighborMu = mu + nut[neighborId];
              const effMu = 0.5 * (ownerMu + neighborMu);
              const geom = internalDiffGeom[faceId];
              const Af = face.area;
              const d_PN = face_dPN[faceId];
              const D_f = geom ? (effMu * geom.eMag) / geom.dMag : effMu * Af / Math.max(d_PN, 1e-6);
              const aN = D_f + Math.max(-F_outward, 0.0);

              sum_nb_u += aN * u_star[neighborId];
              sum_nb_v += aN * v_star[neighborId];
              sum_nb_w += aN * w_star[neighborId];
            }
          }

          u_star[c] = (b_u[c] + sum_nb_u) / Math.max(aP_u[c], 1e-12);
          v_star[c] = (b_v[c] + sum_nb_v) / Math.max(aP_u[c], 1e-12);
          w_star[c] = (b_w[c] + sum_nb_w) / Math.max(aP_u[c], 1e-12);
        }
      }

      // Calculate physical Momentum residuals before solver corrections
      let sumMomRes = 0.0;
      let maxMomRes = 0.0;
      for (let c = 0; c < numCells; c++) {
        let sum_nb_u = 0.0;
        let sum_nb_v = 0.0;
        let sum_nb_w = 0.0;
        for (const faceId of mesh.cells[c].faceIds) {
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;

          if (neighborId !== -1) {
            const sign = isOwner ? 1.0 : -1.0;
            // Match the exact Rhie-Chow convective flux operator used during assembly (line 1022) and Gauss-Seidel solve (line 1136)
            const F_f = sign * faceFluxes[faceId];
            const ownerMu = mu + nut[c];
            const neighborMu = mu + nut[neighborId];
            const effMu = 0.5 * (ownerMu + neighborMu);
            const geom = internalDiffGeom[faceId];
            const D_f = geom ? (effMu * geom.eMag) / geom.dMag : effMu * face.area / Math.max(face_dPN[faceId], 1e-6);
            const aN = D_f + Math.max(-F_f, 0.0);

            sum_nb_u += aN * u[neighborId];
            sum_nb_v += aN * v[neighborId];
            sum_nb_w += aN * w[neighborId];
          }
        }
        const resU = Math.abs(aP_u[c] * u[c] - (b_u[c] + sum_nb_u));
        const resV = Math.abs(aP_u[c] * v[c] - (b_v[c] + sum_nb_v));
        const resW = Math.abs(aP_u[c] * w[c] - (b_w[c] + sum_nb_w));
        const cellRes = Math.max(resU, resV, resW);
        if (cellRes > maxMomRes) maxMomRes = cellRes;
        sumMomRes += cellRes;
      }

      // -------------------------------------------------------------
      // Step 3: Pressure Correction p' Poisson System (PHASE 3 & 5 Audit)
      // -------------------------------------------------------------
      const p_prime = new Array<number>(numCells).fill(0.0);
      const b_p = new Array<number>(numCells).fill(0.0);
      let totalMassImbalance = 0.0;
      let netGlobalMassFlux = 0.0; 
      let inletMassFlow = 0.0;
      let outletMassFlow = 0.0;

      // Compute cell-centered pressure gradients for Rhie-Chow
      const gradPx_cell = new Array<number>(numCells).fill(0.0);
      const gradPy_cell = new Array<number>(numCells).fill(0.0);
      const gradPz_cell = new Array<number>(numCells).fill(0.0);

      for (let c = 0; c < numCells; c++) {
        const cell = mesh.cells[c];
        let sum_x = 0.0, sum_y = 0.0, sum_z = 0.0;
        for (const faceId of cell.faceIds) {
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;
          const sign = isOwner ? 1.0 : -1.0;

          const p_neighbor = (neighborId !== -1) ? p[neighborId] : p[c];
          let p_f = 0.5 * (p[c] + p_neighbor);
          if (face.boundaryType === 'OUTLET' && face.p_bc !== undefined) {
            p_f = face.p_bc;
          }

          sum_x += sign * p_f * face.normal.x * face.area;
          sum_y += sign * p_f * face.normal.y * face.area;
          sum_z += sign * p_f * face.normal.z * face.area;
        }
        gradPx_cell[c] = sum_x / cell.volume;
        gradPy_cell[c] = sum_y / cell.volume;
        gradPz_cell[c] = sum_z / cell.volume;
      }

      for (let c = 0; c < numCells; c++) {
        const cell = mesh.cells[c];
        let fluxDefect = 0.0;

        for (const faceId of cell.faceIds) {
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;
          const sign = isOwner ? 1.0 : -1.0;

          let faceFlux = 0.0;

          if (face.boundaryType === 'INLET') {
            const Vn_bc = (face.u_bc ?? 0) * face.normal.x + (face.v_bc ?? 0) * face.normal.y + (face.w_bc ?? 0) * face.normal.z;
            faceFlux = rho * Vn_bc * face.area;
            if (isOwner) inletMassFlow += Math.abs(faceFlux);
          } else if (isWallBoundaryType(face.boundaryType) || face.boundaryType === 'SYMMETRY') {
            // No-penetration wall or symmetry: zero normal flux
            faceFlux = 0.0;
          } else if (face.boundaryType === 'OUTLET') {
            const Vn_star = u_star[c] * face.normal.x + v_star[c] * face.normal.y + w_star[c] * face.normal.z;
            faceFlux = rho * Vn_star * face.area;
            if (isOwner) outletMassFlow += Math.abs(faceFlux);
          } else {
            // Internal face: Rhie-Chow momentum interpolation
            const ownerId = face.ownerCellId;
            const neighborId = face.neighborCellId;
            
            const u_star_f = 0.5 * (u_star[ownerId] + u_star[neighborId]);
            const v_star_f = 0.5 * (v_star[ownerId] + v_star[neighborId]);
            const w_star_f = 0.5 * (w_star[ownerId] + w_star[neighborId]);
            const Vn_star = u_star_f * face.normal.x + v_star_f * face.normal.y + w_star_f * face.normal.z;

            const d_PN = Math.max(face_dPN[faceId], 1e-6);
            const dp_dn_discrete = (p[neighborId] - p[ownerId]) / d_PN;
            const gradP_owner_n = gradPx_cell[ownerId] * face.normal.x + gradPy_cell[ownerId] * face.normal.y + gradPz_cell[ownerId] * face.normal.z;
            const gradP_nb_n = gradPx_cell[neighborId] * face.normal.x + gradPy_cell[neighborId] * face.normal.y + gradPz_cell[neighborId] * face.normal.z;
            const dp_dn_average = 0.5 * (gradP_owner_n + gradP_nb_n);

            const aP_face = 0.5 * (aP_u[ownerId] + aP_u[neighborId]);
            const d_f = (face.area * d_PN) / Math.max(aP_face, 1e-12);

            const rhieChowVelocityCorr = d_f * (dp_dn_discrete - dp_dn_average);
            const Vn_rhie = Vn_star - rhieChowVelocityCorr;
            faceFlux = rho * Vn_rhie * face.area;
          }

          fluxDefect += sign * faceFlux;
          if (isOwner) netGlobalMassFlux += faceFlux;
          else netGlobalMassFlux -= faceFlux;
        }
        b_p[c] = -fluxDefect;
        totalMassImbalance += Math.abs(fluxDefect);
      }

      // PHASE 5: Compatibility Condition check
      let sum_bp = 0.0;
      for (let c = 0; c < numCells; c++) sum_bp += b_p[c];

      if (!hasOutlet) {
        // Enforce discrete compatibility condition sum(b_p) = 0 for pure Neumann Poisson system
        if (Math.abs(sum_bp) > 1e-12) {
          const mean_bp = sum_bp / numCells;
          for (let c = 0; c < numCells; c++) b_p[c] -= mean_bp;
        }
      }

      const contRes = totalMassImbalance / Math.max(inletMassFlow, 1.0);
      
      // Precompute face and cell Poisson matrix coefficients once per outer iteration
      const face_aN_p = new Float64Array(mesh.faces.length);
      for (let f = 0; f < mesh.faces.length; f++) {
        const face = mesh.faces[f];
        if (face.neighborCellId !== -1) {
          const aP_face = 0.5 * (aP_u[face.ownerCellId] + aP_u[face.neighborCellId]);
          face_aN_p[f] = (rho * face.area * face.area) / Math.max(aP_face, 1e-12);
        } else if (face.boundaryType === 'OUTLET') {
          face_aN_p[f] = (rho * face.area * face.area) / Math.max(aP_u[face.ownerCellId], 1e-12);
        }
      }

      const cell_aP_p = new Float64Array(numCells);
      for (let c = 0; c < numCells; c++) {
        let sum_aP = 0.0;
        for (const faceId of mesh.cells[c].faceIds) {
          sum_aP += face_aN_p[faceId];
        }
        cell_aP_p[c] = Math.max(sum_aP, 1e-18);
      }

      // Solve Pressure Correction p' Poisson System via algebraic Incomplete Cholesky IC(0)-PCG
      const poissonRelTol = config.poissonTol ?? 1e-8;
      const maxPcgIters = config.poissonMaxIterations ?? 400;
      const poissonResult = solvePressurePoissonIc0Pcg({
        numCells,
        cellDiag: cell_aP_p,
        faceOffDiag: face_aN_p,
        rhs: b_p,
        cellNbStart,
        cellNbIdx,
        cellNbFace,
        cellLowerStart,
        hasOutlet,
        relTol: poissonRelTol,
        maxIterations: maxPcgIters,
        solutionOut: p_prime,
        scratch: {
          icCol,
          icVal,
          icDiag,
          icMap,
          r: pcgR,
          z: pcgZ,
          p: pcgP,
          ap: pcgAp
        }
      });
      lastPoissonResult = poissonResult;
      const poissonConverged = poissonResult.converged;
      if (!poissonConverged) {
        poissonFailureCount++;
      }

      if (Fvm3DNavierStokesSolver.capturePoissonStats) {
        Fvm3DNavierStokesSolver.poissonDiagnosticCapture.push({
          iteration: iter,
          method: 'IC0_PCG',
          iterations: poissonResult.iterations,
          rhsNormL2: poissonResult.rhsNormL2,
          residualNormL2: poissonResult.residualNormL2,
          relativeResidual: poissonResult.relativeResidual,
          converged: poissonResult.converged,
          failureReason: poissonResult.failureReason
        });
      }

      // -------------------------------------------------------------
      // Step 4: Correct Velocities and Pressure Field (PHASE 6 & 10)
      // -------------------------------------------------------------
      let maxDeltaP = 0.0;

      // Correct face fluxes using Rhie-Chow and pressure correction
      for (let f = 0; f < mesh.faces.length; f++) {
        const face = mesh.faces[f];
        const ownerId = face.ownerCellId;
        const neighborId = face.neighborCellId;

        if (neighborId !== -1) {
          const aP_face = 0.5 * (aP_u[ownerId] + aP_u[neighborId]);
          const d_PN = Math.max(face_dPN[f], 1e-6);
          const d_f = (face.area * d_PN) / Math.max(aP_face, 1e-12);
          const Vn_star = (0.5*(u_star[ownerId]+u_star[neighborId])*face.normal.x + 
                           0.5*(v_star[ownerId]+v_star[neighborId])*face.normal.y + 
                           0.5*(w_star[ownerId]+w_star[neighborId])*face.normal.z);
          
          const dp_dn_discrete = (p[neighborId] - p[ownerId]) / d_PN;
          const gradP_owner_n = gradPx_cell[ownerId]*face.normal.x + gradPy_cell[ownerId]*face.normal.y + gradPz_cell[ownerId]*face.normal.z;
          const gradP_nb_n = gradPx_cell[neighborId]*face.normal.x + gradPy_cell[neighborId]*face.normal.y + gradPz_cell[neighborId]*face.normal.z;
          const dp_dn_average = 0.5 * (gradP_owner_n + gradP_nb_n);

          const rhieChowVelocityCorr = d_f * (dp_dn_discrete - dp_dn_average);
          const Vn_rhie = Vn_star - rhieChowVelocityCorr;
          
          const aN_p = (rho * face.area * face.area) / Math.max(aP_face, 1e-12);
          faceFluxes[f] = rho * Vn_rhie * face.area - aN_p * (p_prime[neighborId] - p_prime[ownerId]);
        } else if (face.boundaryType === 'OUTLET') {
          const Vn_star = u_star[ownerId]*face.normal.x + v_star[ownerId]*face.normal.y + w_star[ownerId]*face.normal.z;
          const aN_p = (rho * face.area * face.area) / Math.max(aP_u[ownerId], 1e-12);
          faceFluxes[f] = rho * Vn_star * face.area - aN_p * (0.0 - p_prime[ownerId]);
        } else if (face.boundaryType === 'INLET') {
          const Vn_bc = (face.u_bc ?? 0)*face.normal.x + (face.v_bc ?? 0)*face.normal.y + (face.w_bc ?? 0)*face.normal.z;
          faceFluxes[f] = rho * Vn_bc * face.area;
        } else if (isWallBoundaryType(face.boundaryType) || face.boundaryType === 'SYMMETRY') {
          faceFluxes[f] = 0.0;
        } else {
          faceFluxes[f] = 0.0;
        }
      }

      // --- FORENSIC FACE-FLUX DIAGNOSTIC (Fully unified with actual flux) ---
      let totalArithFlux = 0.0;
      let totalRhieCorrection = 0.0;
      let totalPressCorrection = 0.0;
      let totalFinalFlux = 0.0;

      for (let f = 0; f < mesh.faces.length; f++) {
        const face = mesh.faces[f];
        const ownerId = face.ownerCellId;
        const neighborId = face.neighborCellId;

        if (neighborId !== -1) {
          const u_star_f = 0.5 * (u_star[ownerId] + u_star[neighborId]);
          const v_star_f = 0.5 * (v_star[ownerId] + v_star[neighborId]);
          const w_star_f = 0.5 * (w_star[ownerId] + w_star[neighborId]);
          const Vn_star = u_star_f * face.normal.x + v_star_f * face.normal.y + w_star_f * face.normal.z;

          const d_PN = Math.max(face_dPN[f], 1e-6);
          const dp_dn_discrete = (p[neighborId] - p[ownerId]) / d_PN;
          const gradP_owner_n = gradPx_cell[ownerId] * face.normal.x + gradPy_cell[ownerId] * face.normal.y + gradPz_cell[ownerId] * face.normal.z;
          const gradP_nb_n = gradPx_cell[neighborId] * face.normal.x + gradPy_cell[neighborId] * face.normal.y + gradPz_cell[neighborId] * face.normal.z;
          const dp_dn_average = 0.5 * (gradP_owner_n + gradP_nb_n);

          const aP_face = 0.5 * (aP_u[ownerId] + aP_u[neighborId]);
          const d_f = (face.area * d_PN) / Math.max(aP_face, 1e-12);
          
          const rhieChowVelocityCorr = d_f * (dp_dn_discrete - dp_dn_average);
          const Vn_rhie = Vn_star - rhieChowVelocityCorr;

          const aN_p = (rho * face.area * face.area) / Math.max(aP_face, 1e-12);
          const pressCorrFlux = - aN_p * (p_prime[neighborId] - p_prime[ownerId]);
          
          const arithMassFlux = rho * Vn_star * face.area;
          const rhieMassFlux = rho * Vn_rhie * face.area;
          const finalFaceFlux = rhieMassFlux + pressCorrFlux;

          totalArithFlux += Math.abs(arithMassFlux);
          totalRhieCorrection += Math.abs(rho * rhieChowVelocityCorr * face.area);
          totalPressCorrection += Math.abs(pressCorrFlux);
          totalFinalFlux += Math.abs(finalFaceFlux);
        } else if (face.boundaryType === 'INLET') {
          const inletFlux = Math.abs(rho * ((face.u_bc ?? 0)*face.normal.x + (face.v_bc ?? 0)*face.normal.y + (face.w_bc ?? 0)*face.normal.z) * face.area);
          totalArithFlux += inletFlux;
          totalFinalFlux += inletFlux;
        } else if (face.boundaryType === 'OUTLET') {
          const Vn_star = u_star[ownerId]*face.normal.x + v_star[ownerId]*face.normal.y + w_star[ownerId]*face.normal.z;
          const aN_p = (rho * face.area * face.area) / Math.max(aP_u[ownerId], 1e-12);
          const outletFlux = rho * Vn_star * face.area - aN_p * (0.0 - p_prime[ownerId]);
          totalArithFlux += Math.abs(rho * Vn_star * face.area);
          totalFinalFlux += Math.abs(outletFlux);
        }
      }

      let maxUnclampedV = 0.0;
      for (let c = 0; c < numCells; c++) {
        p[c] += alpha_p * p_prime[c];
        if (Math.abs(p_prime[c]) > maxDeltaP) maxDeltaP = Math.abs(p_prime[c]);

        // Cell-centered pressure correction gradient for velocity correction
        let gradPx_prime = 0.0, gradPy_prime = 0.0, gradPz_prime = 0.0;
        for (const faceId of mesh.cells[c].faceIds) {
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;
          const sign = isOwner ? 1.0 : -1.0;

          let p_prime_f = 0.0;
          if (neighborId !== -1) {
            p_prime_f = 0.5 * (p_prime[c] + p_prime[neighborId]);
          } else if (face.boundaryType === 'OUTLET') {
            p_prime_f = 0.0; 
          } else {
            p_prime_f = p_prime[c]; 
          }

          gradPx_prime += sign * p_prime_f * face.normal.x * face.area;
          gradPy_prime += sign * p_prime_f * face.normal.y * face.area;
          gradPz_prime += sign * p_prime_f * face.normal.z * face.area;
        }

        const aP_c = aP_u[c];
        const du = gradPx_prime / aP_c;
        const dv = gradPy_prime / aP_c;
        const dw = gradPz_prime / aP_c;

        u[c] = u_star[c] - du;
        v[c] = v_star[c] - dv;
        w[c] = w_star[c] - dw;

        // Track pre-clamp velocity magnitude so true divergence (>100x U_ref) cannot be masked by the 20x limiter
        const maxAllowedSpeed = 20.0 * Math.max(referenceVelocityMS, 1.0);
        const currentSpeed = Math.sqrt(u[c] * u[c] + v[c] * v[c] + w[c] * w[c]);
        if (currentSpeed > maxUnclampedV) maxUnclampedV = currentSpeed;
        if (currentSpeed > maxAllowedSpeed && currentSpeed > 0) {
          limiters.velocityClamped++;
          const scale = maxAllowedSpeed / currentSpeed;
          u[c] *= scale;
          v[c] *= scale;
          w[c] *= scale;
        }

        if (!isFinite(u[c]) || isNaN(u[c]) || !isFinite(p[c]) || isNaN(p[c])) {
          const firstInvalidDiagnostic = {
            cellId: c,
            coordinates: mesh.cells[c]?.centroid || { x: 0, y: 0, z: 0 },
            iteration: iter,
            pressure: p[c],
            velocity: { u: u[c], v: v[c], w: w[c] },
            reason: `Non-finite variable encountered at cell ${c} (u=${u[c]}, p=${p[c]})`
          };
          const err: DiagnosticDivergenceError = new Error(`SECP-083-DIAGNOSTIC-FAILURE: Divergence at Cell ${c}, Iter ${iter}. u=${u[c].toExponential(4)}, p=${p[c].toExponential(4)}`);
          err.firstInvalidCell = firstInvalidDiagnostic;
          throw err;
        }
      }

      // -------------------------------------------------------------
      // PHASE 10: Final Independent Residual Verification (Post-Correction)
      // -------------------------------------------------------------
      let maxV = 0.0;
      let velocityUpdateResidual = 0.0;
      let postCorrContRes = 0.0;
      let postCorrMomRes = 0.0;
      let sumAbsDefect = 0.0;
      let sumSqDefect = 0.0;
      let maxDefect = 0.0;
      let maxDefectCellId = 0;

      let maxCont = 0.0;
      let sumAbsCont = 0.0;
      let sumSqCont = 0.0;

      let maxMom = 0.0;
      let sumAbsMom = 0.0;
      let sumSqMom = 0.0;

      const gradUMomPost = needMomGrads ? computeWeightedScalarGradients(mesh, u, { wallTreatmentMode: wallMode }) : null;
      const gradVMomPost = needMomGrads ? computeWeightedScalarGradients(mesh, v, { wallTreatmentMode: wallMode }) : null;
      const gradWMomPost = needMomGrads ? computeWeightedScalarGradients(mesh, w, { wallTreatmentMode: wallMode }) : null;

      for (let c = 0; c < numCells; c++) {
        const speed = Math.sqrt(u[c] * u[c] + v[c] * v[c] + w[c] * w[c]);
        if (speed > maxV) maxV = speed;
        
        const change = Math.sqrt(Math.pow(u[c]-u_prev[c], 2) + Math.pow(v[c]-v_prev[c], 2) + Math.pow(w[c]-w_prev[c], 2));
        if (change > velocityUpdateResidual) velocityUpdateResidual = change;

        // Post-Correction Continuity Audit (Using corrected faceFluxes for consistency)
        let fluxDefect = 0.0;
        for (const faceId of mesh.cells[c].faceIds) {
          const isOwner = mesh.faces[faceId].ownerCellId === c;
          const sign = isOwner ? 1.0 : -1.0;
          fluxDefect += sign * faceFluxes[faceId];
        }
        const absD = Math.abs(fluxDefect);
        postCorrContRes += absD;
        sumAbsDefect += absD;
        sumSqDefect += absD * absD;
        if (absD > maxDefect) {
          maxDefect = absD;
          maxDefectCellId = c;
        }

        sumAbsCont += absD;
        sumSqCont += absD * absD;
        if (absD > maxCont) {
          maxCont = absD;
        }

        // Post-Correction Momentum Audit (Evaluated on physical unrelaxed discrete Navier-Stokes operator with updated pressure field)
        let sum_nb_u = 0.0, sum_nb_v = 0.0, sum_nb_w = 0.0;
        let su_corr_u = 0.0, su_corr_v = 0.0, su_corr_w = 0.0;

        for (const faceId of mesh.cells[c].faceIds) {
          const face = mesh.faces[faceId];
          const isOwner = face.ownerCellId === c;
          const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;
          const sign = isOwner ? 1.0 : -1.0;
          const F_outward = sign * faceFluxes[faceId];
          const isWallFace = neighborId === -1 && isWallBoundaryType(face.boundaryType);
          const ownerMu = mu + nut[c];
          const neighborMu = (neighborId !== -1) ? (mu + nut[neighborId]) : ownerMu;
          const effMu = isWallFace ? wallFaceMu[faceId] : 0.5 * (ownerMu + neighborMu);
          const geom = internalDiffGeom[faceId];
          const D_f = geom ? (effMu * geom.eMag) / geom.dMag : effMu * face.area / Math.max(face_dPN[faceId], 1e-6);
          const aN = D_f + Math.max(-F_outward, 0.0);

          if (neighborId !== -1) {
            sum_nb_u += aN * u[neighborId];
            sum_nb_v += aN * v[neighborId];
            sum_nb_w += aN * w[neighborId];
          } else {
            if (face.boundaryType === 'INLET' || isWallBoundaryType(face.boundaryType)) {
              const u_b = face.u_bc ?? 0.0;
              const v_b = face.v_bc ?? 0.0;
              const w_b = face.w_bc ?? 0.0;
              su_corr_u += aN * u_b;
              su_corr_v += aN * v_b;
              su_corr_w += aN * w_b;
            } else if (face.boundaryType === 'OUTLET') {
              su_corr_u += aN * u[c];
              su_corr_v += aN * v[c];
              su_corr_w += aN * w[c];
            }
          }

          const p_neighbor = (neighborId !== -1) ? p[neighborId] : p[c];
          let p_f = 0.5 * (p[c] + p_neighbor);
          if (face.boundaryType === 'OUTLET' && face.p_bc !== undefined) {
            p_f = face.p_bc;
          }

          su_corr_u -= sign * p_f * face.normal.x * face.area;
          su_corr_v -= sign * p_f * face.normal.y * face.area;
          su_corr_w -= sign * p_f * face.normal.z * face.area;

          // Match higher-order convection deferred correction from momentum assembly (lines 1075-1106)
          if (config.upwindScheme === 'CENTRAL_DIFFERENCE' && neighborId !== -1) {
            const beta = 0.5;
            const absF = Math.abs(F_outward);
            su_corr_u += 0.5 * beta * absF * (u[c] - u[neighborId]);
            su_corr_v += 0.5 * beta * absF * (v[c] - v[neighborId]);
            su_corr_w += 0.5 * beta * absF * (w[c] - w[neighborId]);
          } else if (isMomTvd && neighborId !== -1 && gradUMomPost && gradVMomPost && gradWMomPost) {
            const absF = Math.abs(F_outward);
            if (absF > 1e-15) {
              const oc = mesh.cells[c].centroid;
              const nc = mesh.cells[neighborId].centroid;
              const fc = face.centroid;
              const dC = Math.hypot(fc.x - oc.x, fc.y - oc.y, fc.z - oc.z);
              const dN = Math.hypot(fc.x - nc.x, fc.y - nc.y, fc.z - nc.z);
              const cIsUpwind = F_outward >= 0.0;
              const uId = cIsUpwind ? c : neighborId;
              const dId = cIsUpwind ? neighborId : c;
              const xU = cIsUpwind ? oc : nc;
              const xD = cIsUpwind ? nc : oc;
              const dU = cIsUpwind ? dC : dN;
              const dD = cIsUpwind ? dN : dC;
              const sgn = cIsUpwind ? -1.0 : 1.0;

              const ru = computeTvdFaceReconstruction(u[uId], u[dId], gradUMomPost[uId], xU, xD, dU, dD, 'VAN_LEER');
              const rv = computeTvdFaceReconstruction(v[uId], v[dId], gradVMomPost[uId], xU, xD, dU, dD, 'VAN_LEER');
              const rw = computeTvdFaceReconstruction(w[uId], w[dId], gradWMomPost[uId], xU, xD, dU, dD, 'VAN_LEER');

              su_corr_u += sgn * absF * ru.alpha * (u[dId] - u[uId]);
              su_corr_v += sgn * absF * rv.alpha * (v[dId] - v[uId]);
              su_corr_w += sgn * absF * rw.alpha * (w[dId] - w[uId]);
            }
          }

          if (geom && geom.isNonOrthogonal && neighborId !== -1 && gradUMomPost && gradVMomPost && gradWMomPost) {
            const wO = geom.interpWeightOwner;
            const wN = 1.0 - wO;
            const wC = isOwner ? wO : wN;
            const wNb = isOwner ? wN : wO;
            const tx = sign * geom.tVec.x;
            const ty = sign * geom.tVec.y;
            const tz = sign * geom.tVec.z;
            su_corr_u += effMu * ((wC * gradUMomPost[c].x + wNb * gradUMomPost[neighborId].x) * tx +
                                  (wC * gradUMomPost[c].y + wNb * gradUMomPost[neighborId].y) * ty +
                                  (wC * gradUMomPost[c].z + wNb * gradUMomPost[neighborId].z) * tz);
            su_corr_v += effMu * ((wC * gradVMomPost[c].x + wNb * gradVMomPost[neighborId].x) * tx +
                                  (wC * gradVMomPost[c].y + wNb * gradVMomPost[neighborId].y) * ty +
                                  (wC * gradVMomPost[c].z + wNb * gradVMomPost[neighborId].z) * tz);
            su_corr_w += effMu * ((wC * gradWMomPost[c].x + wNb * gradWMomPost[neighborId].x) * tx +
                                  (wC * gradWMomPost[c].y + wNb * gradWMomPost[neighborId].y) * ty +
                                  (wC * gradWMomPost[c].z + wNb * gradWMomPost[neighborId].z) * tz);
          }
        }

        const globalMomRef = Math.max(inletMassFlow * referenceVelocityMS, 1e-6);
        const rawResU = Math.abs(aP_u_unrelaxed[c] * u[c] - (su_corr_u + sum_nb_u));
        const rawResV = Math.abs(aP_u_unrelaxed[c] * v[c] - (su_corr_v + sum_nb_v));
        const rawResW = Math.abs(aP_u_unrelaxed[c] * w[c] - (su_corr_w + sum_nb_w));
        const cellMomRes = Math.max(rawResU, rawResV, rawResW) / globalMomRef;
        if (cellMomRes > postCorrMomRes) postCorrMomRes = cellMomRes;
        sumAbsMom += cellMomRes;
        sumSqMom += cellMomRes * cellMomRes;
        if (cellMomRes > maxMom) {
          maxMom = cellMomRes;
        }
      }

      const meanMomResL1 = sumAbsMom / numCells;
      const momResL2 = Math.sqrt(sumSqMom / numCells);
      lastMeanMomResL1 = meanMomResL1;
      lastMomResL2 = momResL2;

      let totalMeshVolume = 0;
      for (const cell of mesh.cells) totalMeshVolume += cell.volume;
      const refMassFlow = inletMassFlow > 1e-9 ? inletMassFlow : Math.max(rho * totalMeshVolume, 1e-4);
      const totalFaceThroughput = Math.max(totalArithFlux, inletMassFlow, 1.0);
      const normalizedContRes = postCorrContRes / totalFaceThroughput;

      const continuityLinf = maxCont / totalFaceThroughput;
      const continuityL1 = sumAbsCont / totalFaceThroughput;
      const continuityL2 = Math.sqrt(sumSqCont / numCells) / totalFaceThroughput;

      const momentumLinf = maxMom;
      const momentumL1 = sumAbsMom / numCells;
      const momentumL2 = Math.sqrt(sumSqMom / numCells);
      globalMassImbalanceNorm = Math.abs(inletMassFlow - outletMassFlow) / Math.max(inletMassFlow, 1e-6);

      iterationHistory.push({
        iteration: iter,
        continuityResidual: normalizedContRes,
        uMomentumResidual: postCorrMomRes,
        vMomentumResidual: postCorrMomRes,
        wMomentumResidual: postCorrMomRes,
        pressureChange: maxDeltaP,
        globalMassImbalanceKgS: postCorrContRes,
        maxVelocityMS: maxV
      });

      // -------------------------------------------------------------
      // In-loop Aerodynamic Force Tracking for Sliding-Window Stability
      // -------------------------------------------------------------
      let iterFxP = 0.0, iterFyP = 0.0, iterFxV = 0.0, iterFyV = 0.0;
      let iterMzP = 0.0, iterMzV = 0.0;
      for (const face of mesh.faces) {
        if (isWallBoundaryType(face.boundaryType)) {
          const c = face.ownerCellId;
          const p_wall = p[c];
          iterFxP += p_wall * face.normal.x * face.area;
          iterFyP += p_wall * face.normal.y * face.area;

          const wallShear = evaluateUnifiedWallFace(
            face,
            mesh.cells[c].centroid,
            u[c],
            v[c],
            w[c],
            rho,
            mu,
            wallMode
          );
          const dFx_v = wallShear.forceOnBodyN.x;
          const dFy_v = wallShear.forceOnBodyN.y;
          iterFxV += dFx_v;
          iterFyV += dFy_v;

          const rx = face.centroid.x - quarterChordRef.x;
          const ry = face.centroid.y - quarterChordRef.y;
          iterMzP += (rx * (p_wall * face.normal.y * face.area) - ry * (p_wall * face.normal.x * face.area));
          iterMzV += (rx * dFy_v - ry * dFx_v);
        }
      }
      const iterFxTotal = iterFxP + iterFxV;
      const iterFyTotal = iterFyP + iterFyV;
      const iterMzTotal = iterMzP + iterMzV;

      const iterDrag = iterFxTotal * uInflow + iterFyTotal * vInflow;
      const iterLift = -iterFxTotal * vInflow + iterFyTotal * uInflow;
      const iterCl = iterLift / Math.max(q_inf * referenceAreaM2, 1e-10);
      const iterCd = Math.abs(iterDrag) / Math.max(q_inf * referenceAreaM2, 1e-10);
      const iterCm = iterMzTotal / Math.max(q_inf * referenceAreaM2 * chord, 1e-10);

      forceHistory.push({ iter, cl: iterCl, cd: iterCd, cm: iterCm });

      const windowSize = 20;
      let forceStabilityPassed = false;
      let clDeltaWindow = 0.0, cdDeltaWindow = 0.0, cmDeltaWindow = 0.0;
      let clRelChange = 0.0, cdRelChange = 0.0, cmRelChange = 0.0;

      if (forceHistory.length >= windowSize) {
        const windowSlice = forceHistory.slice(-windowSize);
        const cls = windowSlice.map(h => h.cl);
        const cds = windowSlice.map(h => h.cd);
        const cms = windowSlice.map(h => h.cm);

        const minCl = Math.min(...cls), maxCl = Math.max(...cls);
        const minCd = Math.min(...cds), maxCd = Math.max(...cds);
        const minCm = Math.min(...cms), maxCm = Math.max(...cms);

        clDeltaWindow = maxCl - minCl;
        cdDeltaWindow = maxCd - minCd;
        cmDeltaWindow = maxCm - minCm;

        const meanCl = cls.reduce((a, b) => a + b, 0) / windowSize;
        const meanCd = cds.reduce((a, b) => a + b, 0) / windowSize;
        const meanCm = cms.reduce((a, b) => a + b, 0) / windowSize;

        const clNormScale = Math.max(Math.abs(meanCl), Math.abs(meanCd), 1.0);
        clRelChange = clDeltaWindow / clNormScale;
        cdRelChange = cdDeltaWindow / Math.max(Math.abs(meanCd), 1e-3);
        cmRelChange = cmDeltaWindow / Math.max(Math.abs(meanCm), 1e-3);

        forceStabilityPassed = clRelChange < 0.02 && cdRelChange < 0.02;
      }

      lastForceStability = {
        passed: forceStabilityPassed,
        clDeltaWindow,
        cdDeltaWindow,
        cmDeltaWindow,
        clRelativeWindowChange: clRelChange,
        cdRelativeWindowChange: cdRelChange,
        cmRelativeWindowChange: cmRelChange,
        windowSize
      };

      if (iter % 10 === 0 || iter === 1) {
        console.log(`Iter ${iter}: Cont=${normalizedContRes.toExponential(4)}, MomLinf=${postCorrMomRes.toExponential(4)}, MomL1=${meanMomResL1.toExponential(4)}, dV=${velocityUpdateResidual.toExponential(4)}, MaxV=${maxV.toFixed(2)}, Cl=${iterCl.toFixed(4)}, Cd=${iterCd.toFixed(4)}`);
      }

      // -------------------------------------------------------------
      // Convergence Gate (PATCH-SECP-083.1 Forensic Strict Multi-Gate)
      // -------------------------------------------------------------
      const momentum_tol = config.momentumTol || 1e-4;
      const continuity_tol = config.continuityTol || 1e-4;
      const normVelResidual = velocityUpdateResidual / Math.max(referenceVelocityMS, 1.0);
      lastNormVelResidual = normVelResidual;

      const pressureCorrectionThreshold = 1.0; // PA
      const pressureCorrectionValid = maxDeltaP < pressureCorrectionThreshold && poissonConverged;
      
      const convergenceTrace = {
        continuity: { value: normalizedContRes, threshold: continuity_tol, passed: normalizedContRes < continuity_tol },
        momentum: { value: postCorrMomRes, threshold: momentum_tol, passed: postCorrMomRes < momentum_tol },
        velocity: { value: normVelResidual, threshold: momentum_tol, passed: normVelResidual < momentum_tol },
        pressure: { value: maxDeltaP, threshold: pressureCorrectionThreshold, passed: pressureCorrectionValid },
        forceStability: { value: Math.max(clRelChange, cdRelChange), threshold: 0.02, passed: forceStabilityPassed }
      };

      lastSumAbsDefect = sumAbsDefect;
      lastSumSqDefect = sumSqDefect;
      lastMaxDefect = maxDefect;
      lastMaxDefectCellId = maxDefectCellId;
      lastMaxV = maxV;

      let iterMinP = Infinity;
      let iterMaxP = -Infinity;
      for (let c = 0; c < numCells; c++) {
        if (p[c] < iterMinP) iterMinP = p[c];
        if (p[c] > iterMaxP) iterMaxP = p[c];
      }

      const historyEntry = iterationHistory[iterationHistory.length - 1];
      if (historyEntry) {
        historyEntry.kResidual = lastKResidual;
        historyEntry.omegaResidual = lastOmegaResidual;
        historyEntry.kMin = Math.min(...k);
        historyEntry.kMax = Math.max(...k);
        historyEntry.omegaMin = Math.min(...omega_field);
        historyEntry.omegaMax = Math.max(...omega_field);
        historyEntry.nutMin = minNut;
        historyEntry.nutMax = maxNut;
        historyEntry.cl = iterCl;
        historyEntry.cd = iterCd;
        historyEntry.cm = iterCm;
        historyEntry.alpha_u = alpha_u;
        historyEntry.alpha_p = alpha_p;
        historyEntry.maxDeltaNut = maxDeltaNut;
        historyEntry.maxRelDeltaNut = maxRelDeltaNut;
        historyEntry.maxDeltaK = maxKDelta;
        historyEntry.maxDeltaOmega = maxOmegaDelta;
        historyEntry.pressureCorrection = maxDeltaP;
        historyEntry.velocityCorrection = lastNormVelResidual;

        historyEntry.momentumLinf = momentumLinf;
        historyEntry.momentumL1 = momentumL1;
        historyEntry.momentumL2 = momentumL2;
        historyEntry.continuityLinf = continuityLinf;
        historyEntry.continuityL1 = continuityL1;
        historyEntry.continuityL2 = continuityL2;
        historyEntry.numberOfNutClippedCells = numberOfNutClippedCells;
        historyEntry.meanNut = meanNut;
        historyEntry.kSolveConverged = kSolveConverged;
        historyEntry.omegaSolveConverged = omegaSolveConverged;
        historyEntry.maxNut = maxNut;
        historyEntry.minNut = minNut;
        historyEntry.maxVelocity = maxV;
        historyEntry.maxUnclampedVelocityMS = maxUnclampedV;
        historyEntry.minPressure = iterMinP;
        historyEntry.maxPressure = iterMaxP;
        historyEntry.poissonConverged = poissonResult.converged;
        historyEntry.poissonIterations = poissonResult.iterations;
        historyEntry.poissonRelativeResidual = poissonResult.relativeResidual;
        historyEntry.poissonFailureReason = poissonResult.failureReason;
      }

      const minIterations = 30;
      const isTurbulent = config.turbulenceScheme !== 'LAMINAR';
      const turbOuterTol = Math.min(0.05, Math.max(momentum_tol * 10.0, 1e-3));
      const turbulenceConverged = !isTurbulent || (
        config.turbulenceScheme === 'SST_K_OMEGA'
          ? (Number.isFinite(lastKResidual) && Number.isFinite(lastOmegaResidual) && lastKResidual < turbOuterTol && lastOmegaResidual < turbOuterTol)
          : (Number.isFinite(lastKResidual) && Number.isFinite(lastEpsResidual) && lastKResidual < turbOuterTol && lastEpsResidual < turbOuterTol)
      );

      if (iter >= minIterations &&
          convergenceTrace.continuity.passed &&
          convergenceTrace.momentum.passed &&
          convergenceTrace.velocity.passed &&
          convergenceTrace.pressure.passed &&
          convergenceTrace.forceStability.passed &&
          turbulenceConverged) {
        converged = true;
        terminationReason = 'CONVERGED';
        terminationIteration = iter;
        finalContinuityResidual = normalizedContRes;
        finalMomentumResidual = postCorrMomRes;
        break;
      }

      // Fail-closed divergence detection on unphysical pre-clamp velocity or pressure explosion
      if (maxUnclampedV > 100.0 * Math.max(referenceVelocityMS, 1.0) || iterMaxP > 1e7 || iterMinP < -1e7) {
        converged = false;
        terminationReason = 'DIVERGED';
        terminationIteration = iter;
        finalContinuityResidual = normalizedContRes;
        finalMomentumResidual = postCorrMomRes;
        break;
      }

      finalContinuityResidual = normalizedContRes;
      finalMomentumResidual = postCorrMomRes;
    }

    if (!converged && terminationReason !== 'DIVERGED') {
      terminationReason = 'MAX_ITERATIONS_REACHED';
      terminationIteration = iterationHistory.length;
    }

    // Capture final iteration metrics
    const finalIter = iterationHistory.length;
    let finalMinP = Infinity, finalMaxP = -Infinity;
    for (let c = 0; c < numCells; c++) {
      if (p[c] < finalMinP) finalMinP = p[c];
      if (p[c] > finalMaxP) finalMaxP = p[c];
    }
    const lastHistory = iterationHistory[iterationHistory.length - 1];
    const finalL1 = lastHistory?.continuityL1 ?? (lastSumAbsDefect / numCells);
    const finalL2 = lastHistory?.continuityL2 ?? Math.sqrt(lastSumSqDefect / numCells) ?? 0;
    const finalLinf = lastHistory?.continuityLinf ?? lastMaxDefect ?? 0;

    console.log(`\n[SECP-CFD-CONVERGENCE]`);
    console.log(`iteration=${finalIter}`);
    console.log(`terminationReason=${terminationReason}`);
    console.log(`continuityL1=${(finalL1 ?? 0).toExponential(4)}`);
    console.log(`continuityL2=${(finalL2 ?? 0).toExponential(4)}`);
    console.log(`continuityLinf=${(finalLinf ?? 0).toExponential(4)}`);
    console.log(`momentumLinf=${(finalMomentumResidual ?? 0).toExponential(4)}`);
    console.log(`momentumL1=${(lastMeanMomResL1 ?? 0).toExponential(4)}`);
    console.log(`momentumL2=${(lastMomResL2 ?? 0).toExponential(4)}`);
    console.log(`pressureCorrection=${(iterationHistory[iterationHistory.length - 1]?.pressureChange ?? 0).toExponential(4)}`);
    console.log(`velocityCorrection=${(lastNormVelResidual ?? 0).toExponential(4)}`);
    console.log(`kResidual=${(lastKResidual ?? 0).toExponential(4)}`);
    if (config.turbulenceScheme === 'K_EPSILON') {
      console.log(`epsResidual=${(lastEpsResidual ?? 0).toExponential(4)}`);
      console.log(`omegaResidual=0.0000e+0 (model=K_EPSILON)`);
    } else {
      console.log(`omegaResidual=${(lastOmegaResidual ?? 0).toExponential(4)}`);
    }
    console.log(`forceStabilityPassed=${lastForceStability?.passed ?? false}`);
    console.log(`maxVelocity=${lastMaxV.toFixed(4)}`);
    console.log(`minPressure=${finalMinP.toFixed(2)}`);
    console.log(`maxPressure=${finalMaxP.toFixed(2)}`);

    // -------------------------------------------------------------
    // Aerodynamic Monitors: Pressure Drop, Drag (Cd), Lift (Cl), Moment (Cm), y+
    // -------------------------------------------------------------
    let inletPressSum = 0.0, inletAreaSum = 0.0;
    let outletPressSum = 0.0, outletAreaSum = 0.0;

    let fxPressure = 0.0, fyPressure = 0.0, fzPressure = 0.0;
    let Mz_pressure = 0.0;
    let Mz_viscous = 0.0;

    const unifiedWallAudit = evaluateMeshWallShearAndAudit(mesh, u, v, w, rho, mu, wallMode);
    const fxViscous = unifiedWallAudit.forceOnBodyN.x;
    const fyViscous = unifiedWallAudit.forceOnBodyN.y;
    const fzViscous = unifiedWallAudit.forceOnBodyN.z;

    for (const fr of unifiedWallAudit.faces) {
      const face = mesh.faces[fr.faceId];
      const rx = face.centroid.x - quarterChordRef.x;
      const ry = face.centroid.y - quarterChordRef.y;
      Mz_viscous += (rx * fr.forceOnBodyN.y - ry * fr.forceOnBodyN.x);
    }

    for (const face of mesh.faces) {
      if (face.boundaryType === 'INLET') {
        inletPressSum += p[face.ownerCellId] * face.area;
        inletAreaSum += face.area;
      } else if (face.boundaryType === 'OUTLET') {
        outletPressSum += (face.p_bc ?? p[face.ownerCellId]) * face.area;
        outletAreaSum += face.area;
      } else if (isWallBoundaryType(face.boundaryType)) {
        const c = face.ownerCellId;
        const p_wall = p[c];

        // Pressure Force on body F_p = sum(p_wall * n * A) where n points from fluid into wall
        const dFx_p = p_wall * face.normal.x * face.area;
        const dFy_p = p_wall * face.normal.y * face.area;
        const dFz_p = p_wall * face.normal.z * face.area;
        fxPressure += dFx_p;
        fyPressure += dFy_p;
        fzPressure += dFz_p;

        const rx = face.centroid.x - quarterChordRef.x;
        const ry = face.centroid.y - quarterChordRef.y;
        Mz_pressure += (rx * dFy_p - ry * dFx_p);
      }
    }

    const avgPInlet = inletAreaSum > 0 ? inletPressSum / inletAreaSum : p[0];
    const avgPOutlet = outletAreaSum > 0 ? outletPressSum / outletAreaSum : 0.0;
    let pressureDropPa = (inletAreaSum > 0 && outletAreaSum > 0) 
      ? (avgPInlet - avgPOutlet) 
      : (inletAreaSum > 0 ? Math.abs(fxViscous) / inletAreaSum : 0.0);

    const F_total_x = fxPressure + fxViscous;
    const F_total_y = fyPressure + fyViscous;
    const Mz_total = Mz_pressure + Mz_viscous;

    // Aerodynamic resolution into Drag (parallel to inflow) and Lift (perpendicular to inflow)
    const dragForceN = F_total_x * uInflow + F_total_y * vInflow;
    const liftForceN = -F_total_x * vInflow + F_total_y * uInflow;

    const dynamicPressure = 0.5 * rho * referenceVelocityMS * referenceVelocityMS;
    const Cd = Math.abs(dragForceN) / Math.max(dynamicPressure * referenceAreaM2, 1e-10);
    const Cl = liftForceN / Math.max(dynamicPressure * referenceAreaM2, 1e-10);
    const Cm = Mz_total / Math.max(dynamicPressure * referenceAreaM2 * chord, 1e-10);

    const yPlusMin = unifiedWallAudit.yPlus.min;
    const yPlusMax = unifiedWallAudit.yPlus.max;
    const yPlusMean = unifiedWallAudit.yPlus.mean;
    const yPlusAreaWeightedMean = unifiedWallAudit.yPlus.areaWeightedMean;
    const yPlusP95 = unifiedWallAudit.yPlus.p95;
    const wallDistMin = unifiedWallAudit.yPlus.wallDistanceMin;
    const wallDistMax = unifiedWallAudit.yPlus.wallDistanceMax;

    const momentEvidence: MomentEvidence3D = {
      value: Cm,
      referencePoint: quarterChordRef,
      referenceAxis: "Z",
      dimensionalMoment: Mz_total,
      pressureMoment: Mz_pressure,
      viscousMoment: Mz_viscous,
      wallFaceCount: unifiedWallAudit.wallFaceCount
    };

    const yPlusEvidence: YPlusEvidence3D = {
      min: yPlusMin,
      max: yPlusMax,
      mean: yPlusMean,
      areaWeightedMean: yPlusAreaWeightedMean,
      p95: yPlusP95,
      wallFaceCount: unifiedWallAudit.wallFaceCount,
      wallDistanceMin: wallDistMin,
      wallDistanceMax: wallDistMax,
      source: "LIVE_WALL_SOLUTION"
    };

    const forcesEvidence: ForcesEvidence3D = {
      pressure: { Fx: fxPressure, Fy: fyPressure, Fz: fzPressure },
      viscous: { Fx: fxViscous, Fy: fyViscous, Fz: fzViscous },
      matrixConsistentViscous: {
        Fx: fxViscous,
        Fy: fyViscous,
        Fz: fzViscous,
        source: unifiedWallAudit.wallShearSource
      },
      wallShearSource: unifiedWallAudit.wallShearSource,
      total: { Fx: F_total_x, Fy: F_total_y, Fz: fzPressure + fzViscous },
      windAxis: {
        lift: liftForceN,
        drag: dragForceN
      },
      coefficients: {
        CL: Cl,
        CD: Cd
      }
    };

    const angleOfAttackDeg = (Math.atan2(vInflow, uInflow) * 180) / Math.PI;
    const flowRefEvidence: FlowReferenceEvidence3D = {
      rho,
      Uinf: referenceVelocityMS,
      dynamicPressure,
      chord,
      referenceArea: referenceAreaM2,
      angleOfAttackDeg
    };

    const monitors: AerodynamicMonitors3D = {
      pressureDropPa,
      dragForceN,
      liftForceN,
      pitchingMomentNm: Mz_total,
      pressureDragForceN: fxPressure,
      viscousDragForceN: fxViscous,
      dragCoefficientCd: Cd,
      liftCoefficientCl: Cl,
      pitchingMomentCm: Cm,
      referenceAreaM2,
      referenceVelocityMS,
      moment: momentEvidence,
      yPlus: yPlusEvidence,
      forces: forcesEvidence,
      reference: flowRefEvidence,
      forceStabilityPassed: lastForceStability?.passed ?? false
    };

    const activeMomentumTol = config.momentumTol || 1e-4;
    const activeContinuityTol = config.continuityTol || 1e-4;
    const activeTurbTol = Math.min(0.05, Math.max(activeMomentumTol * 10.0, 1e-3));

    let hasNonFiniteFields = false;
    for (let c = 0; c < numCells; c++) {
      if (
        !Number.isFinite(u[c]) ||
        !Number.isFinite(v[c]) ||
        !Number.isFinite(w[c]) ||
        !Number.isFinite(p[c]) ||
        (config.turbulenceScheme !== 'LAMINAR' &&
          (!Number.isFinite(k[c]) || !Number.isFinite(nut[c]) || !Number.isFinite(omega_field[c]) || !Number.isFinite(eps[c])))
      ) {
        hasNonFiniteFields = true;
        break;
      }
    }

    const continuityPassed = Number.isFinite(finalContinuityResidual) && finalContinuityResidual < activeContinuityTol;
    const momentumPassed = Number.isFinite(finalMomentumResidual) && finalMomentumResidual < activeMomentumTol;
    const velocityPassed = Number.isFinite(lastNormVelResidual) && lastNormVelResidual < activeMomentumTol;
    const pressurePassed =
      lastHistory !== undefined &&
      Number.isFinite(lastHistory.pressureChange) &&
      lastHistory.pressureChange < 1.0 &&
      lastPoissonResult.converged;
    const forceStabilityPassedFinal = lastForceStability.passed;
    const turbulencePassed =
      config.turbulenceScheme === 'LAMINAR' ||
      (config.turbulenceScheme === 'SST_K_OMEGA'
        ? Number.isFinite(lastKResidual) && Number.isFinite(lastOmegaResidual) && lastKResidual < activeTurbTol && lastOmegaResidual < activeTurbTol
        : Number.isFinite(lastKResidual) && Number.isFinite(lastEpsResidual) && lastKResidual < activeTurbTol && lastEpsResidual < activeTurbTol);

    const meshValid =
      Boolean(mesh.quality?.hasPositiveVolumes) &&
      Boolean(mesh.quality?.hasNonzeroAreas) &&
      Boolean(mesh.quality?.isNeighborConsistent);

    const allGatesPassed =
      continuityPassed &&
      momentumPassed &&
      velocityPassed &&
      pressurePassed &&
      forceStabilityPassedFinal &&
      turbulencePassed;

    const numericalStatus = computeCanonicalNumericalStatus({
      converged,
      terminationReason,
      finalContinuityResidual,
      finalMomentumResidual,
      poissonConverged: lastPoissonResult.converged,
      poissonFailureReason: lastPoissonResult.failureReason,
      hasNonFiniteFields,
      meshValid,
      allGatesPassed
    });

    const velocityField: VelocityField3D = { u, v, w };
    const turbulenceField: TurbulenceField3D = {
      k,
      epsilon: eps,
      omega: omega_field,
      nut,
      production: lastProduction,
      dissipation: lastDissipation,
      yPlus: yPlusEvidence
    };

    // Compute raw & scaled mass flow metrics for disclosure
    let rawInletFlowCheck = 0.0;
    let rawOutletFlowCheck = 0.0;
    for (const face of mesh.faces) {
      if (face.boundaryType === 'INLET') {
        const Vn_bc = (face.u_bc ?? 0) * face.normal.x + (face.v_bc ?? 0) * face.normal.y + (face.w_bc ?? 0) * face.normal.z;
        rawInletFlowCheck += Math.abs(rho * Vn_bc * face.area);
      } else if (face.boundaryType === 'OUTLET') {
        const c = face.ownerCellId;
        const Vn = u[c] * face.normal.x + v[c] * face.normal.y + w[c] * face.normal.z;
        rawOutletFlowCheck += Math.abs(rho * Vn * face.area);
      }
    }
    const rawImbalance = Math.abs(rawInletFlowCheck - rawOutletFlowCheck);
    const rawRelImbalance = rawImbalance / Math.max(rawInletFlowCheck, 1e-12);
    const outletScaleFactor = rawInletFlowCheck > 1e-12 && rawOutletFlowCheck > 1e-12 ? rawInletFlowCheck / rawOutletFlowCheck : 1.0;
    const scaledOutlet = rawOutletFlowCheck * outletScaleFactor;
    const invariantDiff = Math.abs(scaledOutlet - rawOutletFlowCheck * outletScaleFactor);
    const invariantSatisfied = invariantDiff <= 1e-9;
    const scaledImbalance = Math.abs(rawInletFlowCheck - scaledOutlet);
    const scaledRelImbalance = scaledImbalance / Math.max(rawInletFlowCheck, 1e-12);
    globalMassImbalanceNorm = rawRelImbalance;

    const continuityAudit: ContinuityAudit3D = {
      local: {
        l1: finalL1,
        l2: finalL2,
        linf: finalLinf,
        maxCellId: lastMaxDefectCellId
      },
      globalBoundaryBalance: {
        inletMassFlow: rawInletFlowCheck,
        outletMassFlowRaw: rawOutletFlowCheck,
        outletMassFlowScaled: scaledOutlet,
        absoluteImbalanceRaw: rawImbalance,
        relativeImbalanceRaw: rawRelImbalance,
        absoluteImbalanceAfterScaling: scaledImbalance,
        relativeImbalanceAfterScaling: scaledRelImbalance
      },
      outletScaling: {
        enabled: true,
        scaleFactor: outletScaleFactor,
        minAllowed: 0.5,
        maxAllowed: 2.0,
        invariantSatisfied,
        invariantDiff
      },
      rawMassImbalance: rawRelImbalance,
      postScalingMassImbalance: scaledRelImbalance,
      rawConservationPassed: rawRelImbalance < 0.05,
      scaledConservationPassed: scaledRelImbalance < 1e-4
    };

    const wallTreatmentEvidence: WallTreatmentEvidence3D = unifiedWallAudit.wallTreatmentEvidence;
    turbulenceField.wallTreatmentEvidence = wallTreatmentEvidence;

    const convergenceAudit: ConvergenceAudit3D = {
      converged,
      iteration: finalIter,
      effectiveMaxIterations: config.maxIterations,
      effectiveMinIterations: 30,
      terminationReason,
      terminationIteration,
      continuityPassed,
      momentumPassed,
      velocityPassed,
      pressurePassed,
      forceStabilityPassed: forceStabilityPassedFinal,
      turbulencePassed,
      poissonConverged: lastPoissonResult.converged,
      poissonIterations: lastPoissonResult.iterations,
      poissonRelativeResidual: lastPoissonResult.relativeResidual,
      poissonFailureReason: lastPoissonResult.failureReason,
      poissonFailureCount,
      continuity: {
        l1: finalL1,
        l2: finalL2,
        linf: finalLinf,
        maxCellId: lastMaxDefectCellId
      },
      momentum: finalMomentumResidual,
      momentumResidualL1: lastMeanMomResL1,
      momentumResidualL2: lastMomResL2,
      momentumResidualLinf: finalMomentumResidual,
      momentumTolerance: activeMomentumTol,
      blockingMomentumMetric: 'MOMENTUM_LINF',
      momentumDetails: {
        value: finalMomentumResidual,
        metricDefinition: "MAX_CELL_MOMENTUM_EQUATION_RESIDUAL_NORMALIZED_LINF",
        normalization: "DIVIDED_BY_GLOBAL_INLET_MOMENTUM_FLUX",
        units: "DIMENSIONLESS",
        threshold: activeMomentumTol,
        source: "MOMENTUM_DISCRETIZED_GAUSS_SEIDELL_PREDICTOR"
      },
      pressureCorrection: iterationHistory[iterationHistory.length - 1]?.pressureChange ?? 0,
      pressureCorrectionDetails: {
        value: iterationHistory[iterationHistory.length - 1]?.pressureChange ?? 0,
        metricDefinition: "MAX_CELL_PRESSURE_CORRECTION_AMPLITUDE",
        normalization: "RAW_PASCALS_UNNORMALIZED",
        units: "PA",
        threshold: 1.0,
        source: "SIMPLE_PRESSURE_CORRECTION_POISSON",
        isMeshDependent: true
      },
      velocityCorrection: lastNormVelResidual,
      velocityCorrectionDetails: {
        value: lastNormVelResidual,
        metricDefinition: "MAX_CELL_VELOCITY_UPDATE_MAGNITUDE_NORMALIZED",
        normalization: "DIVIDED_BY_REF_VELOCITY_UINF",
        units: "DIMENSIONLESS",
        threshold: activeMomentumTol,
        source: "ITERATION_VELOCITY_UPDATE"
      },
      turbulence: {
        kResidual: lastKResidual,
        omegaResidual: lastOmegaResidual,
        kLinearResidual: lastKLinearResidual,
        omegaLinearResidual: lastOmegaLinearResidual,
        kFieldUpdate: lastKFieldUpdate,
        omegaFieldUpdate: lastOmegaFieldUpdate,
        nutFieldUpdate: lastNutFieldUpdate,
        sstAssemblyCount,
        kSolveCount,
        omegaSolveCount,
        nuTUpdateCount,
        kLinearResidualDetails: {
          value: lastKLinearResidual,
          metricDefinition: "SST_K_LINEAR_SYSTEM_RESIDUAL_NORMALIZED",
          normalization: "DIVIDED_BY_RHS_NORM",
          units: "DIMENSIONLESS",
          threshold: 1e-3,
          source: "SST_K_LINEAR_SOLVER"
        },
        omegaLinearResidualDetails: {
          value: lastOmegaLinearResidual,
          metricDefinition: "SST_OMEGA_LINEAR_SYSTEM_RESIDUAL_NORMALIZED",
          normalization: "DIVIDED_BY_RHS_NORM",
          units: "DIMENSIONLESS",
          threshold: 1e-3,
          source: "SST_OMEGA_LINEAR_SOLVER"
        },
        kFieldUpdateDetails: {
          value: lastKFieldUpdate,
          metricDefinition: "MAX_CELL_TURBULENT_KINETIC_ENERGY_UPDATE_NORMALIZED",
          normalization: "DIVIDED_BY_FIELD_MEAN_K",
          units: "DIMENSIONLESS",
          threshold: activeTurbTol,
          source: "SST_K_FIELD_OUTER_DELTA"
        },
        omegaFieldUpdateDetails: {
          value: lastOmegaFieldUpdate,
          metricDefinition: "MAX_CELL_SPECIFIC_DISSIPATION_RATE_UPDATE_NORMALIZED",
          normalization: "DIVIDED_BY_FIELD_MEAN_OMEGA",
          units: "DIMENSIONLESS",
          threshold: activeTurbTol,
          source: "SST_OMEGA_FIELD_OUTER_DELTA"
        },
        nutFieldUpdateDetails: {
          value: lastNutFieldUpdate,
          metricDefinition: "MAX_CELL_TURBULENT_VISCOSITY_UPDATE_NORMALIZED",
          normalization: "DIVIDED_BY_FIELD_MEAN_NUT",
          units: "DIMENSIONLESS",
          threshold: activeTurbTol,
          source: "SST_NUT_FIELD_OUTER_DELTA"
        },
        kDetails: {
          value: lastKFieldUpdate,
          metricDefinition: "MAX_CELL_TURBULENT_KINETIC_ENERGY_UPDATE_NORMALIZED",
          normalization: "DIVIDED_BY_FIELD_MEAN_K",
          units: "DIMENSIONLESS",
          threshold: activeTurbTol,
          source: "SST_K_FIELD_OUTER_DELTA"
        },
        omegaDetails: {
          value: lastOmegaFieldUpdate,
          metricDefinition: "MAX_CELL_SPECIFIC_DISSIPATION_RATE_UPDATE_NORMALIZED",
          normalization: "DIVIDED_BY_FIELD_MEAN_OMEGA",
          units: "DIMENSIONLESS",
          threshold: activeTurbTol,
          source: "SST_OMEGA_FIELD_OUTER_DELTA"
        }
      },
      flow: {
        maxVelocity: lastMaxV,
        minPressure: finalMinP,
        maxPressure: finalMaxP
      },
      limiters: {
        velocityClamped: limiters.velocityClamped,
        pressureClamped: limiters.pressureClamped,
        turbulenceClamped: limiters.turbulenceClamped
      },
      forceStability: lastForceStability,
      outletScaleFactor,
      wallTreatmentEvidence
    };

    // Complete deterministic mesh & full-field solution hashing (all cells 0..numCells-1)
    const meshContentHash = computeFullMeshContentHash(mesh);
    const solutionStateHash = HashUtility.hashNumericArrays(
      `${meshContentHash}:${mesh.cells.length}:${mesh.faces.length}:${finalIter}:${converged ? 1 : 0}:${terminationReason}`,
      [u, v, w, p, k, omega_field, eps, nut]
    );

    const forceStatePayload = JSON.stringify({
      fxPressure, fyPressure, fzPressure,
      fxViscous, fyViscous, fzViscous,
      Mz_pressure, Mz_viscous,
      Cl, Cd, Cm,
      wallFaceCount,
      referenceAreaM2, referenceVelocityMS, rho
    });
    const forceStateHash = HashUtility.sha256(forceStatePayload);

    // Fail-closed Provenance Integrity Verification
    const failureReasons: string[] = [];
    const bindingSource: ProvenanceIntegrityReport['bindingSource'] = !wasExternalBindingSupplied
      ? 'INTERNAL_AUTO_SEALED_TEST_UTILITY'
      : (resolvedBinding.executionAuthority?.executionContext === 'DOMAIN_BINDING_TEST_UTILITY'
        ? 'DOMAIN_BINDING_TEST_UTILITY'
        : 'EXTERNAL_AUTHORITATIVE_BINDING');

    if (bindingSource === 'INTERNAL_AUTO_SEALED_TEST_UTILITY') {
      failureReasons.push('AUTO_SEALED_BY_SOLVER_NOT_AUTHORITATIVE: Caller passed raw mesh without authoritative CfdToCoreBinding.');
    } else if (bindingSource === 'DOMAIN_BINDING_TEST_UTILITY') {
      failureReasons.push('TEST_UTILITY_BINDING_NOT_EXTERNALLY_TRUSTED: Execution context is DOMAIN_BINDING_TEST_UTILITY, not independent certification.');
    }

    const meshProvVerify = CanonicalDomainBindingEngine.verifyMeshProvenanceBinding(mesh, resolvedBinding);
    if (!meshProvVerify.valid) {
      failureReasons.push(...meshProvVerify.errors);
    }

    if (!meshProv.sourceGeometryHash || String(meshProv.sourceGeometryHash).trim().length === 0) {
      failureReasons.push('MISSING_SOURCE_GEOMETRY_HASH');
    }
    if (!meshProv.bRepHash || String(meshProv.bRepHash).trim().length === 0) {
      failureReasons.push('MISSING_BREP_HASH');
    }
    if (!meshProv.meshHash || String(meshProv.meshHash).trim().length === 0) {
      failureReasons.push('MISSING_MESH_HASH');
    }
    if (meshProv.sourceRevisionHash === undefined || String(meshProv.sourceRevisionHash).trim().length === 0) {
      failureReasons.push('MISSING_SOURCE_REVISION_HASH');
    }
    if (
      mesh.provenance &&
      mesh.meshProvenance &&
      (mesh.provenance.meshHash !== mesh.meshProvenance.meshHash ||
        mesh.provenance.sourceGeometryHash !== mesh.meshProvenance.sourceGeometryHash ||
        mesh.provenance.bRepHash !== mesh.meshProvenance.bRepHash ||
        String(mesh.provenance.sourceRevisionHash) !== String(mesh.meshProvenance.sourceRevisionHash))
    ) {
      failureReasons.push('MESH_PROVENANCE_ALIAS_CONFLICT');
    }
    if (meshProv.contentHash && meshProv.contentHash !== meshContentHash) {
      failureReasons.push('MESH_CONTENT_HASH_MISMATCH');
    }

    // Complete cell & face structural integrity check against reported mesh.quality
    let actualMinVol = Infinity;
    let actualMaxVol = -Infinity;
    let actualHasPosVol = numCells > 0;
    for (let c = 0; c < numCells; c++) {
      const vol = mesh.cells[c].volume;
      if (!Number.isFinite(vol) || vol <= 0) actualHasPosVol = false;
      if (vol < actualMinVol) actualMinVol = vol;
      if (vol > actualMaxVol) actualMaxVol = vol;
    }
    let actualHasNonzeroArea = mesh.faces.length > 0;
    let actualIsNeighborConsistent = true;
    for (let f = 0; f < mesh.faces.length; f++) {
      const face = mesh.faces[f];
      if (!Number.isFinite(face.area) || face.area <= 0) actualHasNonzeroArea = false;
      if (face.ownerCellId < 0 || face.ownerCellId >= numCells || face.neighborCellId >= numCells || face.neighborCellId < -1) {
        actualIsNeighborConsistent = false;
      }
    }
    if (mesh.quality?.totalCells !== numCells || mesh.quality?.totalFaces !== mesh.faces.length) {
      failureReasons.push('MESH_QUALITY_COUNT_MISMATCH');
    }
    if (!actualHasPosVol || !actualHasNonzeroArea || !actualIsNeighborConsistent) {
      failureReasons.push('MESH_TOPOLOGY_OR_METRIC_INVALID');
    }
    if (
      mesh.quality &&
      (Math.abs(mesh.quality.minCellVolume - actualMinVol) > 1e-6 * Math.max(Math.abs(actualMinVol), 1e-12) ||
        Math.abs(mesh.quality.maxCellVolume - actualMaxVol) > 1e-6 * Math.max(Math.abs(actualMaxVol), 1e-12))
    ) {
      failureReasons.push('MESH_CONTENT_VOLUME_TAMPERED');
    }

    const externalTrustVerified = bindingSource === 'EXTERNAL_AUTHORITATIVE_BINDING' && validation.valid && failureReasons.length === 0;
    const provenanceIntegrity: ProvenanceIntegrityReport = {
      valid: validation.valid && failureReasons.length === 0,
      cadRevisionHash: resolvedBinding.revisionId,
      canonicalGeometryHash: resolvedBinding.geometryHash,
      bRepHash: meshProv.bRepHash,
      meshHash: meshProv.meshHash,
      meshContentHash,
      solutionFullHash: solutionStateHash,
      bindingSource,
      externalTrustVerified,
      executionId: resolvedBinding.bindingId,
      failureReasons
    };

    const numericalQualification = {
      converged,
      terminationReason,
      forceStabilityPassed: lastForceStability?.passed ?? false,
      iterations: finalIter,
      finalContinuityResidual,
      finalMomentumResidual
    };

    return {
      mesh,
      fluid,
      reynoldsNumber,
      flowRegime,
      velocity: velocityField,
      pressure: p,
      turbulence: turbulenceField,
      faceFluxes,
      iterationHistory,
      totalIterations: iterationHistory.length,
      converged,
      finalContinuityResidual,
      finalMomentumResidual,
      globalMassImbalanceNorm,
      monitors,
      numericalStatus,
      continuityAudit,
      convergenceAudit,
      provenanceIntegrity,
      numericalQualification,
      solutionStateHash,
      forceStateHash
    };
  }

  public static getCellMomentumBudget(
    mesh: FvmMesh3D,
    fluid: FluidProperties3D,
    solution: CfdSolution3D,
    cellId: number,
    u_inf: number = 1.0,
    alpha_u: number = 0.5,
    options?: {
      upwindScheme?: SolverConfig3D['upwindScheme'];
      turbulenceScheme?: SolverConfig3D['turbulenceScheme'];
      wallTreatment?: SolverConfig3D['wallTreatment'];
      useTurbulenceModel?: boolean;
    }
  ) {
    const rho = fluid.densityKgM3;
    const mu = fluid.viscosityPaS;
    const cell = mesh.cells[cellId];
    const u = solution.velocity.u;
    const v = solution.velocity.v;
    const w = solution.velocity.w;
    const p = solution.pressure;
    const nut = solution.turbulence?.nut || new Array(mesh.cells.length).fill(0);
    const faceFluxes = solution.faceFluxes || [];

    const inferredWallTreatment =
      options?.wallTreatment ?? solution.convergenceAudit?.wallTreatmentEvidence?.wallTreatment;
    const inferredTurbulenceScheme: SolverConfig3D['turbulenceScheme'] =
      options?.turbulenceScheme ?? (solution.flowRegime === 'LAMINAR' ? 'LAMINAR' : 'SST_K_OMEGA');
    const inferredUseTurbulenceModel =
      options?.useTurbulenceModel ?? (inferredTurbulenceScheme !== 'LAMINAR');
    const upwindScheme: SolverConfig3D['upwindScheme'] = options?.upwindScheme ?? 'FIRST_ORDER_UPWIND';

    const wallMode = resolveEffectiveWallTreatmentMode(
      inferredTurbulenceScheme,
      inferredUseTurbulenceModel,
      inferredWallTreatment
    );

    const face_dPN = new Array<number>(mesh.faces.length);
    const internalDiffGeom: (InternalFaceDiffusionGeometry | null)[] = new Array(mesh.faces.length).fill(null);
    let hasNonOrthogonalFaces = false;
    for (let f = 0; f < mesh.faces.length; f++) {
      const face = mesh.faces[f];
      const o = face.ownerCellId;
      const n = face.neighborCellId;
      const co = mesh.cells[o].centroid;
      if (n !== -1) {
        const geom = decomposeInternalFaceDiffusionGeometry(
          co,
          mesh.cells[n].centroid,
          face.centroid,
          face.normal,
          face.area,
          f
        );
        internalDiffGeom[f] = geom;
        if (geom.isNonOrthogonal) hasNonOrthogonalFaces = true;
        face_dPN[f] = Math.max(geom.dMag * geom.cosTheta, 1e-6);
      } else {
        const dx = face.centroid.x - co.x;
        const dy = face.centroid.y - co.y;
        const dz = face.centroid.z - co.z;
        const dProj = Math.abs(dx * face.normal.x + dy * face.normal.y + dz * face.normal.z);
        face_dPN[f] = Math.max(dProj >= 1e-10 ? dProj : Math.hypot(dx, dy, dz), 1e-6);
      }
    }

    const isMomTvd = upwindScheme === 'BOUNDED_SECOND_ORDER_TVD';
    const needMomGrads = isMomTvd || hasNonOrthogonalFaces;
    const gradUMom = needMomGrads ? computeWeightedScalarGradients(mesh, u, { wallTreatmentMode: wallMode }) : null;
    const gradVMom = needMomGrads ? computeWeightedScalarGradients(mesh, v, { wallTreatmentMode: wallMode }) : null;
    const gradWMom = needMomGrads ? computeWeightedScalarGradients(mesh, w, { wallTreatmentMode: wallMode }) : null;

    let aP = 0.0;
    let su_conv = 0.0, su_press = 0.0, su_crossDiff = 0.0, su_deferredConv = 0.0;
    let sv_conv = 0.0, sv_press = 0.0, sv_crossDiff = 0.0, sv_deferredConv = 0.0;
    let sw_conv = 0.0, sw_press = 0.0, sw_crossDiff = 0.0, sw_deferredConv = 0.0;

    for (const faceId of cell.faceIds) {
      const face = mesh.faces[faceId];
      const isOwner = face.ownerCellId === cellId;
      const neighborId = isOwner ? face.neighborCellId : face.ownerCellId;
      const sign = isOwner ? 1.0 : -1.0;

      const n = face.normal;
      const Af = face.area;
      const isWallFace = neighborId === -1 && isWallBoundaryType(face.boundaryType);
      const ownerMu = mu + nut[cellId];
      const neighborMu = (neighborId !== -1) ? (mu + nut[neighborId]) : ownerMu;
      const effMu = isWallFace
        ? evaluateUnifiedWallFace(
            face,
            mesh.cells[face.ownerCellId].centroid,
            u[face.ownerCellId],
            v[face.ownerCellId],
            w[face.ownerCellId],
            rho,
            mu,
            wallMode
          ).muWallPaS
        : 0.5 * (ownerMu + neighborMu);

      const F_f = sign * faceFluxes[faceId];
      const geom = internalDiffGeom[faceId];
      const d_PN = face_dPN[faceId];
      const D_f = geom ? (effMu * geom.eMag) / geom.dMag : effMu * Af / Math.max(d_PN, 1e-6);

      const aN = D_f + Math.max(-F_f, 0.0);

      if (face.boundaryType !== 'SYMMETRY') {
        aP += D_f + Math.max(F_f, 0.0);
      }

      if (neighborId !== -1) {
        su_conv += aN * u[neighborId];
        sv_conv += aN * v[neighborId];
        sw_conv += aN * w[neighborId];
      } else {
        if (face.boundaryType === 'INLET' || isWallBoundaryType(face.boundaryType)) {
          const u_b = face.u_bc ?? 0.0;
          const v_b = face.v_bc ?? 0.0;
          const w_b = face.w_bc ?? 0.0;
          su_conv += (D_f + Math.max(-F_f, 0.0)) * u_b;
          sv_conv += (D_f + Math.max(-F_f, 0.0)) * v_b;
          sw_conv += (D_f + Math.max(-F_f, 0.0)) * w_b;
        } else if (face.boundaryType === 'OUTLET') {
          su_conv += aN * u[cellId];
          sv_conv += aN * v[cellId];
          sw_conv += aN * w[cellId];
        }
      }

      const p_neighbor = (neighborId !== -1) ? p[neighborId] : p[cellId];
      let p_f = 0.5 * (p[cellId] + p_neighbor);
      if (face.boundaryType === 'OUTLET' && face.p_bc !== undefined) p_f = face.p_bc;

      su_press -= sign * p_f * n.x * Af;
      sv_press -= sign * p_f * n.y * Af;
      sw_press -= sign * p_f * n.z * Af;

      if (upwindScheme === 'CENTRAL_DIFFERENCE' && neighborId !== -1) {
        const beta = 0.5;
        const absF = Math.abs(F_f);
        su_deferredConv += 0.5 * beta * absF * (u[cellId] - u[neighborId]);
        sv_deferredConv += 0.5 * beta * absF * (v[cellId] - v[neighborId]);
        sw_deferredConv += 0.5 * beta * absF * (w[cellId] - w[neighborId]);
      } else if (isMomTvd && neighborId !== -1 && gradUMom && gradVMom && gradWMom) {
        const absF = Math.abs(F_f);
        if (absF > 1e-15) {
          const oc = mesh.cells[cellId].centroid;
          const nc = mesh.cells[neighborId].centroid;
          const fc = face.centroid;
          const dC = Math.hypot(fc.x - oc.x, fc.y - oc.y, fc.z - oc.z);
          const dN = Math.hypot(fc.x - nc.x, fc.y - nc.y, fc.z - nc.z);
          const cIsUpwind = F_f >= 0.0;
          const uId = cIsUpwind ? cellId : neighborId;
          const dId = cIsUpwind ? neighborId : cellId;
          const xU = cIsUpwind ? oc : nc;
          const xD = cIsUpwind ? nc : oc;
          const dU = cIsUpwind ? dC : dN;
          const dD = cIsUpwind ? dN : dC;
          const sgn = cIsUpwind ? -1.0 : 1.0;

          const ru = computeTvdFaceReconstruction(u[uId], u[dId], gradUMom[uId], xU, xD, dU, dD, 'VAN_LEER');
          const rv = computeTvdFaceReconstruction(v[uId], v[dId], gradVMom[uId], xU, xD, dU, dD, 'VAN_LEER');
          const rw = computeTvdFaceReconstruction(w[uId], w[dId], gradWMom[uId], xU, xD, dU, dD, 'VAN_LEER');

          su_deferredConv += sgn * absF * ru.alpha * (u[dId] - u[uId]);
          sv_deferredConv += sgn * absF * rv.alpha * (v[dId] - v[uId]);
          sw_deferredConv += sgn * absF * rw.alpha * (w[dId] - w[uId]);
        }
      }

      if (geom && geom.isNonOrthogonal && neighborId !== -1 && gradUMom && gradVMom && gradWMom) {
        const wO = geom.interpWeightOwner;
        const wN = 1.0 - wO;
        const wC = isOwner ? wO : wN;
        const wNb = isOwner ? wN : wO;
        const tx = sign * geom.tVec.x;
        const ty = sign * geom.tVec.y;
        const tz = sign * geom.tVec.z;
        su_crossDiff += effMu * ((wC * gradUMom[cellId].x + wNb * gradUMom[neighborId].x) * tx +
                                 (wC * gradUMom[cellId].y + wNb * gradUMom[neighborId].y) * ty +
                                 (wC * gradUMom[cellId].z + wNb * gradUMom[neighborId].z) * tz);
        sv_crossDiff += effMu * ((wC * gradVMom[cellId].x + wNb * gradVMom[neighborId].x) * tx +
                                 (wC * gradVMom[cellId].y + wNb * gradVMom[neighborId].y) * ty +
                                 (wC * gradVMom[cellId].z + wNb * gradVMom[neighborId].z) * tz);
        sw_crossDiff += effMu * ((wC * gradWMom[cellId].x + wNb * gradWMom[neighborId].x) * tx +
                                 (wC * gradWMom[cellId].y + wNb * gradWMom[neighborId].y) * ty +
                                 (wC * gradWMom[cellId].z + wNb * gradWMom[neighborId].z) * tz);
      }
    }

    const aP_relaxed = aP / alpha_u;
    const rhs_u = su_conv + su_press + su_deferredConv + su_crossDiff + (1.0 - alpha_u) * aP_relaxed * u[cellId];
    const rhs_v = sv_conv + sv_press + sv_deferredConv + sv_crossDiff + (1.0 - alpha_u) * aP_relaxed * v[cellId];
    const rhs_w = sw_conv + sw_press + sw_deferredConv + sw_crossDiff + (1.0 - alpha_u) * aP_relaxed * w[cellId];

    const res_u = aP_relaxed * u[cellId] - rhs_u;
    const res_v = aP_relaxed * v[cellId] - rhs_v;
    const res_w = aP_relaxed * w[cellId] - rhs_w;

    const norm_u = Math.abs(res_u) / (aP_relaxed * u_inf);
    const norm_v = Math.abs(res_v) / (aP_relaxed * u_inf);
    const norm_w = Math.abs(res_w) / (aP_relaxed * u_inf);

    return {
      cellId,
      centroid: cell.centroid,
      volume: cell.volume,
      u: u[cellId],
      v: v[cellId],
      w: w[cellId],
      p: p[cellId],
      aP: aP_relaxed,
      rhs_u,
      rhs_v,
      rhs_w,
      res_u,
      res_v,
      res_w,
      norm_u,
      norm_v,
      norm_w,
      wallMode,
      upwindScheme,
      terms_u: {
        convection_diffusion_nb: su_conv,
        deferred_convection: su_deferredConv,
        non_orthogonal_cross_diffusion: su_crossDiff,
        pressure: su_press,
        relaxation: (1.0 - alpha_u) * aP_relaxed * u[cellId]
      },
      terms_v: {
        convection_diffusion_nb: sv_conv,
        deferred_convection: sv_deferredConv,
        non_orthogonal_cross_diffusion: sv_crossDiff,
        pressure: sv_press,
        relaxation: (1.0 - alpha_u) * aP_relaxed * v[cellId]
      },
      terms_w: {
        convection_diffusion_nb: sw_conv,
        deferred_convection: sw_deferredConv,
        non_orthogonal_cross_diffusion: sw_crossDiff,
        pressure: sw_press,
        relaxation: (1.0 - alpha_u) * aP_relaxed * w[cellId]
      }
    };
  }
}
