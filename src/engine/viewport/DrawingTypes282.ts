export type Vec2_282 = [number, number];
export type Vec3_282 = [number, number, number];
export type Triangle3D_282 = [Vec3_282, Vec3_282, Vec3_282];
export type HlrSegment2D_282 = [Vec2_282, Vec2_282];

export interface DetailRegion282 {
  center: Vec2_282;
  radius: number;
}

export interface DrawingView282 {
  viewId: string;
  name: string;
  scale: number;
  type: 'ORTHO' | 'ISO' | 'SECTION' | 'DETAIL';
  parentViewId?: string;
  detailRegion?: DetailRegion282;
  segments2D?: HlrSegment2D_282[];
  isStale?: boolean;
  revision?: string;
}

export interface DrawingState282 {
  modelId: string;
  revision: string;
  views: DrawingView282[];
  sheetSize: string;
  isActive: boolean;
  isStale?: boolean;
  staleReason?: string;
  activeDocument?: {
    revision: string;
    sheets: {
      views: any[];
    }[];
  };
}

export interface HlrProjectionResult282 {
  viewDir: Vec3_282;
  uAxis: Vec3_282;
  vAxis: Vec3_282;
  visibleSegments: HlrSegment2D_282[];
  hiddenSegments: HlrSegment2D_282[];
  triangleCount: number;
  frontFacingCount: number;
  backFacingCount: number;
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  };
}

export interface SvgExportOptions282 {
  padding?: number;
  strokeWidth?: number;
  visibleColor?: string;
  hiddenColor?: string;
  dashArray?: string;
  title?: string;
}

export interface RevisionCheckResult282 {
  previousRevision: string;
  currentRevision: string;
  isStale: boolean;
  affectedViewIds: string[];
}
