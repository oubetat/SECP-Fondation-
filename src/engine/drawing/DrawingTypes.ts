export class DrawingTypes {}

export interface Point2D {
  x: number;
  y: number;
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export interface TitleBlock {
  drawingNumber: string;
  revision: string;
  author: string;
  material: string;
  sheetScale: string;
  title?: string;
  date?: string;
}

export interface RevisionTableEntry {
  revision: string;
  description: string;
  date: string;
  author?: string;
}

export type BomTableRow = string[];

export interface DimensionEntityRef {
  entityType: 'EDGE' | 'FACE' | 'VERTEX' | string;
  entityId: string;
}

export interface DrawingDimension {
  id: string;
  viewId: string;
  measuredValue: number;
  startPoint: Point2D;
  endPoint: Point2D;
  textPosition: Point2D;
  sourceEntityRefs?: DimensionEntityRef[];
}

export interface DrawingDatum {
  id?: string;
  datumLabel: string;
  targetRef?: string;
}

export interface GdtFeatureControlFrame {
  id: string;
  characteristic: string;
  toleranceValue?: number;
  primaryDatum?: string;
  secondaryDatum?: string;
  tertiaryDatum?: string;
  position: Point2D;
}

export interface DrawingNote {
  id: string;
  text: string;
  position: Point2D;
}

export interface DrawingTable {
  id?: string;
  type: 'BOM_TABLE' | 'REVISION_TABLE' | string;
  rows: BomTableRow[];
  headers?: string[];
}

export interface BaseDrawingView {
  id?: string;
  name: string;
  sourceModelId: string;
  sourceRevision: number;
  visibleGeometry?: {
    lines?: unknown[];
    arcs?: unknown[];
  } | unknown[];
  hiddenGeometry?: unknown;
}

export interface StandardDrawingView extends BaseDrawingView {
  type: 'FRONT' | 'BACK' | 'TOP' | 'BOTTOM' | 'LEFT' | 'RIGHT' | 'STANDARD' | 'ISOMETRIC';
}

export interface SectionDrawingView extends BaseDrawingView {
  type: 'SECTION';
  parentViewId: string;
  plane?: {
    origin?: Point3D;
    normal?: Point3D;
  };
}

export interface DetailDrawingView extends BaseDrawingView {
  type: 'DETAIL';
  parentViewId: string;
  detailCircleCenter?: Point2D;
  detailCircleRadiusMm: number;
}

export type DrawingView = StandardDrawingView | SectionDrawingView | DetailDrawingView;

export interface DrawingSheet {
  id: string;
  name?: string;
  size: 'A0' | 'A1' | 'A2' | 'A3' | 'A4' | 'LETTER' | 'TABLOID' | 'ANSI_D' | string;
  titleBlock: TitleBlock;
  revisionHistory: RevisionTableEntry[];
  views: DrawingView[];
  dimensions: DrawingDimension[];
  datums: DrawingDatum[];
  gdtFrames: GdtFeatureControlFrame[];
  notes?: DrawingNote[];
  tables?: DrawingTable[];
  surfaceFinishes: unknown[];
}

export interface DrawingDocument {
  id: string;
  revision: string;
  activeSheetId: string;
  sourceModelId: string;
  sourceRevision: string;
  sheets: DrawingSheet[];
}
