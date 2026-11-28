// PHASE 3 CONTRACT CHANGE: ManufacturingFeatureType enum widened
export enum ManufacturingFeatureType {
  HOLE = 'HOLE',
  SIMPLE_HOLE = 'SIMPLE_HOLE',
  HOLE_SIMPLE = 'HOLE_SIMPLE',
  COUNTERBORE_HOLE = 'COUNTERBORE_HOLE',
  HOLE_COUNTERBORE = 'COUNTERBORE_HOLE',
  COUNTERSINK_HOLE = 'COUNTERSINK_HOLE',
  HOLE_COUNTERSINK = 'COUNTERSINK_HOLE',
  THROUGH_HOLE = 'THROUGH_HOLE',
  HOLE_THROUGH = 'THROUGH_HOLE',
  BLIND_HOLE = 'BLIND_HOLE',
  HOLE_BLIND = 'BLIND_HOLE',
  POCKET = 'POCKET',
  POCKET_RECTANGULAR = 'POCKET_RECTANGULAR',
  POCKET_CIRCULAR = 'POCKET_CIRCULAR',
  POCKET_GENERAL = 'POCKET_GENERAL',
  OPEN_POCKET = 'OPEN_POCKET',
  CLOSED_POCKET = 'CLOSED_POCKET',
  SLOT = 'SLOT',
  SLOT_THROUGH = 'SLOT_THROUGH',
  SLOT_BLIND = 'SLOT_BLIND',
  THROUGH_SLOT = 'THROUGH_SLOT',
  BLIND_SLOT = 'BLIND_SLOT',
  STEP = 'STEP',
  INTERNAL_STEP = 'INTERNAL_STEP',
  EXTERNAL_STEP = 'EXTERNAL_STEP',
  CHAMFER = 'CHAMFER',
  CHAMFER_FEATURE = 'CHAMFER_FEATURE',
  FILLET = 'FILLET',
  FILLET_FEATURE = 'FILLET_FEATURE',
  FACE = 'FACE',
  PLANAR_FACE = 'PLANAR_FACE',
  FACING_REGION = 'FACING_REGION',
  BOSS = 'BOSS',
  CYLINDRICAL_BOSS = 'CYLINDRICAL_BOSS',
  PRISMATIC_BOSS = 'PRISMATIC_BOSS',
  COMPOUND = 'COMPOUND'
}

export type MachiningFeatureType = 
  | 'HOLE' 
  | 'POCKET' 
  | 'SLOT' 
  | 'STEP' 
  | 'CHAMFER' 
  | 'FILLET' 
  | 'FACE' 
  | 'BOSS';

export enum ManufacturingIntent {
  ROUGHING = 'ROUGHING',
  FINISHING = 'FINISHING',
  SEMI_FINISHING = 'SEMI_FINISHING',
  DRILLING = 'DRILLING',
  BORING = 'BORING',
  TAPPING = 'TAPPING',
  REAMING = 'REAMING',
  CHAMFERING = 'CHAMFERING',
  CHAMFER_MILLING = 'CHAMFER_MILLING',
  FILLET_MILLING = 'FILLET_MILLING',
  POCKET_MILLING = 'POCKET_MILLING',
  FACE_MILLING = 'FACE_MILLING',
  SLOT_MILLING = 'SLOT_MILLING',
  PROFILE_ROUGHING = 'PROFILE_ROUGHING'
}

export enum RecognitionState {
  PROVEN = 'PROVEN',
  AMBIGUOUS = 'AMBIGUOUS',
  RECOGNIZED = 'RECOGNIZED',
  UNRECOGNIZED = 'UNRECOGNIZED',
  PARTIAL = 'PARTIAL',
  INVALID = 'INVALID'
}

export enum ToolAccessDirection {
  POS_Z = 'POS_Z',
  NEG_Z = 'NEG_Z',
  POS_X = 'POS_X',
  NEG_X = 'NEG_X',
  POS_Y = 'POS_Y',
  NEG_Y = 'NEG_Y',
  OBLIQUE = 'OBLIQUE',
  MULTI_AXIS = 'MULTI_AXIS'
}

export interface ManufacturingFeature {
  id: string;
  bodyId?: string;
  subFeatureIds?: string[];
  explanation?: string | string[];
  type: ManufacturingFeatureType;
  name?: string;
  parameters: Record<string, any>;
  faceIds: string[];
  edgeIds?: string[];
  vertexIds?: string[];
  intent?: ManufacturingIntent;
  intents?: ManufacturingIntent[];
  state?: RecognitionState;
  accessDirection?: ToolAccessDirection;
  accessibility?: any;
  confidence: ManufacturingFeatureConfidence;
  isManuallyOverridden?: boolean;
  manualOverrideReason?: string;
  boundingVolume?: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
}

export type RecognizedFeature = ManufacturingFeature;

export interface HoleFeatureParams {
  diameterMm: number;
  depthMm: number;
  axis: { x: number; y: number; z: number };
  centerTop: { x: number; y: number; z: number };
  centerBottom: { x: number; y: number; z: number };
  isThrough: boolean;
  isBlind: boolean;
  counterboreDiameterMm?: number;
  counterboreDepthMm?: number;
  countersinkAngleDeg?: number;
  countersinkDiameterMm?: number;
  bottomCondition: string;
}

export interface SlotFeatureParams {
  widthMm: number;
  lengthMm: number;
  depthMm: number;
  isThrough: boolean;
  isClosed?: boolean;
  isOpenBothEnds?: boolean;
  isOpenOneEnd?: boolean;
  wallFaceIds?: string[];
  sideWallIds?: string[];
  floorFaceId?: string;
  floorNormal?: Vector3D;
  centerlineAxis?: Vector3D;
}

export interface StepFeatureParams {
  heightMm?: number;
  stepHeightMm?: number;
  stepWidthMm?: number;
  stepLengthMm?: number;
  stepDirection?: Vector3D;
  isExternal?: boolean;
  upperFaceId?: string;
  lowerFaceId?: string;
  riserFaceId?: string;
  lengthMm?: number;
  widthMm?: number;
  faceIds?: string[];
}




export interface PocketFeatureParams {
  widthMm: number;
  lengthMm: number;
  depthMm: number;
  areaMm2: number;
  perimeterMm: number;
  cornerRadii?: number[];
  cornerRadiiMm?: number[];
  isClosed?: boolean;
  isOpen?: boolean;
  isThrough?: boolean;
  openSideCount?: number;
  floorFaceId: string;
  wallFaceIds: string[];
  floorNormal?: Vector3D;
  floorZ?: number;
}

export interface ChamferFeatureParams {
  widthMm: number;
  angleDeg: number;
  edgeIds: string[];
  adjacentFaceIds: string[];
  isMachinable: boolean;
}

export interface FilletFeatureParams {
  radiusMm: number;
  isConstantRadius: boolean;
  edgeIds: string[];
  adjacentFaceIds: string[];
  isInteriorCorner: boolean;
}






export interface ManufacturingFeatureEvidence {
  evidenceId: string;
  timestamp: string;
  cadModelHash: string;
  bRepHash: string;
  bodyCount: number;
  totalFeaturesRecognized: number;
  provenFeaturesCount: number;
  ambiguousFeaturesCount: number;
  features: any[];
  algorithmVersion: string;
  deterministicFingerprint: string;
  validationStatus: string;
  diagnostics: string[];
}

export interface ManufacturingFeatureConfidence {
  score: number;
  state: RecognitionState;
  detectionEvidence: string[];
  supportingTopology?: any;
  supportingGeometry?: any;
  ambiguities?: string[];
}



export interface HolePatternCandidate {
  id: string;
  holeIds?: string[];
  featureIds?: string[];
  patternType: 'LINEAR' | 'CIRCULAR' | 'GRID' | 'LINEAR_ARRAY' | 'CIRCULAR_BOLT_CIRCLE';
  parameters?: Record<string, unknown>;
  holeCount?: number;
  holeDiameterMm?: number;
  pitchDistanceMm?: number;
  boltCircleDiameterMm?: number;
  angularSpacingDeg?: number;
  centerLocation?: Vector3D;
  normalAxis?: Vector3D;
}

export interface Vector3D {
  x: number;
  y: number;
  z: number;
}

export type { FaceGeometryInfo } from './FeatureGeometryAnalyzer';
export type { TopologicalEdgeInfo, FaceAdjacencyGraph } from './FeatureTopologyAnalyzer';

export interface MachiningFeature {
  id: string;
  type: MachiningFeatureType | ManufacturingFeatureType;
  parameters: Record<string, number>;
  faces: string[];
}

export interface MachiningSetup {
  id: string;
  name: string;
  direction?: ToolAccessDirection;
  orientation?: ToolAccessDirection;
  orientationVector?: Vector3D;
  features: ManufacturingFeature[];
  estimatedOperations?: {
    featureId: string;
    operationType?: ManufacturingIntent;
    toolRecommendation: string;
  }[];
}

