/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-060: Boundary Condition Core Types
 */

export enum PhysicsDomain {
  INCOMPRESSIBLE_NAVIER_STOKES = 'INCOMPRESSIBLE_NAVIER_STOKES',
  COMPRESSIBLE_NAVIER_STOKES = 'COMPRESSIBLE_NAVIER_STOKES',
  HEAT_TRANSFER = 'HEAT_TRANSFER',
  THERMAL_FLUID = 'THERMAL_FLUID',
  MULTIPHYSICS = 'MULTIPHYSICS'
}

export enum BoundaryFieldType {
  VELOCITY = 'VELOCITY',
  PRESSURE = 'PRESSURE',
  TEMPERATURE = 'TEMPERATURE',
  ENERGY = 'ENERGY',
  INTERNAL_ENERGY = 'INTERNAL_ENERGY',
  TOTAL_ENERGY = 'TOTAL_ENERGY',
  MASS_FLOW = 'MASS_FLOW',
  HEAT_FLUX = 'HEAT_FLUX',
  TURBULENCE_K = 'TURBULENCE_K',
  TURBULENCE_OMEGA = 'TURBULENCE_OMEGA',
  SPECIES = 'SPECIES'
}

export enum BoundaryConditionType {
  VELOCITY_INLET = 'VELOCITY_INLET',
  MASS_FLOW_INLET = 'MASS_FLOW_INLET',
  MASS_FLOW_OUTLET = 'MASS_FLOW_OUTLET',
  PRESSURE_OUTLET = 'PRESSURE_OUTLET',
  PRESSURE_INLET = 'PRESSURE_INLET',
  ZERO_GRADIENT_OUTLET = 'ZERO_GRADIENT_OUTLET',
  FIXED_VELOCITY = 'FIXED_VELOCITY',
  FIXED_PRESSURE = 'FIXED_PRESSURE',
  FIXED_TEMPERATURE = 'FIXED_TEMPERATURE',
  NO_SLIP_WALL = 'NO_SLIP_WALL',
  SLIP_WALL = 'SLIP_WALL',
  SYMMETRY = 'SYMMETRY',
  PERIODIC = 'PERIODIC',
  PERIODIC_PAIR = 'PERIODIC_PAIR',
  ENERGY_CONSTRAINT = 'ENERGY_CONSTRAINT',
  ADIABATIC = 'ADIABATIC',
  ADIABATIC_WALL = 'ADIABATIC_WALL',
  FIXED_HEAT_FLUX = 'FIXED_HEAT_FLUX',
  CONVECTIVE_HEAT_TRANSFER = 'CONVECTIVE_HEAT_TRANSFER',
  MIXED_ROBIN = 'MIXED_ROBIN'
}

export enum WallMotionType {
  STATIC = 'STATIC',
  MOVING = 'MOVING',
  MOVING_TRANSLATIONAL = 'MOVING_TRANSLATIONAL',
  ROTATING = 'ROTATING'
}

export enum VelocityBehaviorType {
  NO_SLIP = 'NO_SLIP',
  SLIP = 'SLIP',
  SPECIFIED_VELOCITY = 'SPECIFIED_VELOCITY',
  SPECIFIED_SHEAR = 'SPECIFIED_SHEAR'
}

export enum ThermalBehaviorType {
  ADIABATIC = 'ADIABATIC',
  FIXED_TEMPERATURE = 'FIXED_TEMPERATURE',
  FIXED_HEAT_FLUX = 'FIXED_HEAT_FLUX',
  CONVECTION = 'CONVECTION'
}

export enum BoundaryConditionVerdict {
  VALID = 'VALID',
  INVALID = 'INVALID',
  UNVERIFIED = 'UNVERIFIED'
}

export enum BoundaryDiagnosticCode {
  UNASSIGNED_BOUNDARY_FACE = 'UNASSIGNED_BOUNDARY_FACE',
  DUPLICATE_BOUNDARY_CONDITION = 'DUPLICATE_BOUNDARY_CONDITION',
  CONFLICTING_BOUNDARY_CONDITIONS = 'CONFLICTING_BOUNDARY_CONDITIONS',
  OVERCONSTRAINED_BOUNDARY = 'OVERCONSTRAINED_BOUNDARY',
  UNDERCONSTRAINED_BOUNDARY_SYSTEM = 'UNDERCONSTRAINED_BOUNDARY_SYSTEM',
  PRESSURE_REFERENCE_MISSING = 'PRESSURE_REFERENCE_MISSING',
  INVALID_BOUNDARY_PATCH = 'INVALID_BOUNDARY_PATCH',
  INVALID_BOUNDARY_NORMAL = 'INVALID_BOUNDARY_NORMAL',
  INVALID_BOUNDARY_CONDITION = 'INVALID_BOUNDARY_CONDITION',
  INVALID_PHYSICAL_DIMENSIONS = 'INVALID_PHYSICAL_DIMENSIONS',
  BOUNDARY_FLUX_MISMATCH = 'BOUNDARY_FLUX_MISMATCH',
  BOUNDARY_RECOMPUTATION_MISMATCH = 'BOUNDARY_RECOMPUTATION_MISMATCH',
  PERIODIC_MAPPING_UNPROVEN = 'PERIODIC_MAPPING_UNPROVEN',
  ENERGY_BC_UNPROVEN = 'ENERGY_BC_UNPROVEN',
  INAPPLICABLE_CONDITION = 'INAPPLICABLE_CONDITION',
  INCOMPATIBLE_FIELD_TYPE = 'INCOMPATIBLE_FIELD_TYPE'
}

export enum BoundaryType {
  INLET = 'INLET',
  OUTLET = 'OUTLET',
  WALL = 'WALL',
  SYMMETRY = 'SYMMETRY',
  PERIODIC = 'PERIODIC',
  UNKNOWN = 'UNKNOWN',
  VELOCITY_INLET = 'VELOCITY_INLET',
  PRESSURE_OUTLET = 'PRESSURE_OUTLET',
  PRESSURE_INLET = 'PRESSURE_INLET',
  FIXED_VELOCITY = 'FIXED_VELOCITY',
  FIXED_PRESSURE = 'FIXED_PRESSURE',
  NO_SLIP_WALL = 'NO_SLIP_WALL',
  SLIP_WALL = 'SLIP_WALL',
  FARFIELD = 'FARFIELD',
  INTERFACE = 'INTERFACE'
}

export interface BoundaryCondition {
  patchId: string;
  type: BoundaryType | BoundaryConditionType | string;
  velocity?: { x: number; y: number; z: number };
  pressure?: number;
  temperature?: number;
  // 4B5-DEBT: Record<string, any> kept intentionally — 6 callers read
  // parameters.value (number | Vector3D) and parameters.heatFlux directly.
  // Migration to Record<string, unknown> requires narrowing in all callers.
  // Deferred to Phase 4B.6.
  parameters?: Record<string, any>;
}

export interface BoundaryValidationResult {
  isValid: boolean;
  errors: string[];
}

export interface BoundaryConditionIdentity {
  readonly boundaryConditionId?: string;
  readonly boundaryId?: string; // Legacy support
  readonly boundaryPatchId: string;
  readonly conditionType: BoundaryConditionType;
  readonly fieldType: BoundaryFieldType;
  readonly units?: string;
  // 4B5-DEBT: Record<string, any> kept intentionally — 6 callers read
  // parameters.value (number | Vector3D) and parameters.heatFlux directly.
  // Migration to Record<string, unknown> requires narrowing in all callers.
  // Deferred to Phase 4B.6.
  readonly parameters: Record<string, any>;
  readonly provenance?: {
    readonly source: string;
    readonly revision: number;
    readonly timestamp: string;
    readonly hash: string;
  };
}

export interface DiscretizationContribution {
  readonly boundaryConditionId: string;
  readonly faceId: number;
  readonly faceFlux: number;
  readonly matrixDiagonalContribution: number;
  readonly matrixOffDiagonalContribution: number;
  readonly sourceContribution: number;
  readonly provenanceHash: string;
}

export interface BoundaryPatchIdentity {
  readonly patchId: string;
  readonly name: string;
  readonly faceIds: readonly number[];
  readonly area: number;
  readonly outwardNormal: Vector3D;
}

export type Vector3D = [number, number, number];

