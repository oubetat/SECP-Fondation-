/**
 * PATCH-281: Product Manufacturing Information (PMI) Types
 */

import { PersistentEntityId } from './ViewportTypes276';

export type PMIAnnotationType = 
  | 'DIMENSION'
  | 'DATUM'
  | 'GEOMETRIC_TOLERANCE'
  | 'SURFACE_FINISH'
  | 'NOTE'
  | 'LEADER'
  | 'BALLOON'
  | 'FEATURE_CALLOUT';

export type PMIStatus = 'VALID' | 'STALE' | 'UNRESOLVED' | 'INVALID' | 'AMBIGUOUS';

export interface PMIAnnotation {
  id: string;
  type: PMIAnnotationType;
  semanticData: any; // Structured engineering data
  referencedEntities: PersistentEntityId[];
  coordinateSystem: string;
  placement: {
    position: [number, number, number];
    orientation: [number, number, number, number]; // Quaternion
  };
  visibility: boolean;
  revision: string;
  status: PMIStatus;
}

export interface DimensionPMIData {
  nominal: number;
  tolerancePlus: number;
  toleranceMinus: number;
  unit: string;
  isDriving: boolean;
}

export interface DatumPMIData {
  label: string; // e.g., 'A', 'B'
  featureReference: string;
}

export interface GDTData {
  symbol: string; // e.g., 'POSITION', 'FLATNESS'
  value: number;
  modifiers: string[]; // e.g., 'MMC', 'LMC'
  datums: string[]; // e.g., ['A', 'B', 'C']
}

export interface PMIState281 {
  annotations: PMIAnnotation[];
  activePMI: string | null;
  modelRevision: string;
}

export type Vec3_281 = [number, number, number];
export type Quat_281 = [number, number, number, number]; // [x, y, z, w]

export interface LeaderGeometry281 {
  annotationId: string;
  targetEntityId: string;
  anchor: Vec3_281;
  elbow: Vec3_281;
  textOrigin: Vec3_281;
  direction: Vec3_281;
  length: number;
}

export type HoleType281 = 'THRU' | 'BLIND' | 'COUNTERBORE' | 'COUNTERSINK' | 'THREADED';

export interface HoleFeatureInput281 {
  featureId: string;
  holeType: HoleType281;
  diameter: number;
  unit?: string;
  depth?: number;
  counterboreDiameter?: number;
  counterboreDepth?: number;
  countersinkDiameter?: number;
  countersinkAngleDeg?: number;
  threadSpec?: string; // e.g. 'M8x1.25'
  quantity?: number;
}

export interface HoleCalloutPMIData {
  featureId: string;
  holeType: HoleType281;
  diameter: number;
  unit: string;
  depth?: number;
  counterboreDiameter?: number;
  counterboreDepth?: number;
  countersinkDiameter?: number;
  countersinkAngleDeg?: number;
  threadSpec?: string;
  quantity: number;
  calloutText: string;
}

export interface SectionOcclusionResult281 {
  visibleIds: string[];
  occludedIds: string[];
}

export interface AssemblyTransform281 {
  translation: Vec3_281;
  rotation: Quat_281; // [x, y, z, w]
  frameId: string;
}

export interface STEPAP242Entity281 {
  id: string;
  ap242Type:
    | 'dimensional_size'
    | 'datum_feature'
    | 'geometric_tolerance'
    | 'feature_callout'
    | 'leader_annotation'
    | 'surface_texture'
    | 'annotation_text'
    | 'balloon_callout';
  name: string;
  revision: string;
  status: PMIStatus;
  coordinateSystem: string;
  referencedShapeAspects: string[];
  placement: {
    position: Vec3_281;
    orientation: Quat_281;
  };
  semanticAttributes: Record<string, unknown>;
}

export interface STEPAP242Export281 {
  schema: 'AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF';
  isoStandard: 'ISO 10303-242';
  modelRevision: string;
  productDefinition: {
    id: string;
    name: string;
    revision: string;
  };
  entities: STEPAP242Entity281[];
  validation: {
    valid: boolean;
    errors: string[];
  };
}
