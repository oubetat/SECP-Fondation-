export interface ModelGeometryEdge {
  id: string;
  start?: { x: number; y: number; z: number };
  end?: { x: number; y: number; z: number };
}

export interface ModelGeometryFace {
  id: string;
  normal?: { x: number; y: number; z: number };
}

export interface ModelGeometrySource {
  id: string;
  revision: number;
  edges: ModelGeometryEdge[];
  faces: ModelGeometryFace[];
  boundingBox: {
    min: { x: number; y: number; z: number };
    max: { x: number; y: number; z: number };
  };
}

export class ProjectionEngine {}
