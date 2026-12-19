/**
 * PATCH-279: Engineering Section View Types
 * Defines section states, planes, clipping configurations, and computational geometry contracts.
 */

import { SelectionType } from './ViewportTypes276';

export type SectionType279 = 'PLANE' | 'BOX' | 'CORNER' | 'CYLINDER';

export interface SectionPlane279 {
  id: string;
  name: string;
  origin: [number, number, number];
  normal: [number, number, number];
  offset: number; // mm
  flip: boolean;
  active: boolean;
  locked: boolean;
}

export interface SectionBox279 {
  min: [number, number, number];
  max: [number, number, number];
}

export interface SectionState279 {
  activeSections: SectionPlane279[];
  box: SectionBox279 | null;
  displayMode: 'CAP_SOLID' | 'OUTLINE_ONLY' | 'TRANSPARENT_UNCUT';
  scope: 'ENTIRE_MODEL' | 'SELECTED_ONLY';
  modelRevision: string;
  isStale: boolean;
  excludedComponents?: string[];
}

export interface SectionDiagnostics279 {
  inputRevision: string;
  planeCount: number;
  intersectionStatus: 'OK' | 'DEGENERATE' | 'FAILED';
  renderingStatus: 'GPU_ACCELERATED' | 'CPU_FALLBACK';
  memoryUsageMb: number;
}

export type Vec3_279 = [number, number, number];
export type Triangle3D_279 = [Vec3_279, Vec3_279, Vec3_279];
export type SectionSegment279 = [Vec3_279, Vec3_279];

export interface InnerShell279 {
  shellId: string;
  triangles: Triangle3D_279[];
}

export interface CavityExposureResult279 {
  outerSegments: SectionSegment279[];
  cavities: Array<{ shellId: string; segments: SectionSegment279[]; exposed: boolean }>;
  exposedCount: number;
}

export interface AssemblyComponent279 {
  componentId: string;
  triangles: Triangle3D_279[];
}

export interface ClippedAssemblyResult279 {
  clippedComponents: Array<{ componentId: string; triangles: Triangle3D_279[] }>;
  excludedIds: string[];
}

export interface SectionCapResult279 {
  loops: Vec3_279[][];
  triangles: Triangle3D_279[];
  area: number;
  degenerate: boolean;
  reason?: string;
}

export interface FemTetraMesh279 {
  nodes: Vec3_279[];
  tetrahedra: Array<[number, number, number, number]>;
}

export interface FemClipResult279 {
  clippedTriangles: Triangle3D_279[];
  scalarValues: Array<[number, number, number]>;
  cutElementCount: number;
}

export interface GpuClippingExport279 {
  threePlanes: Array<{ normal: Vec3_279; constant: number }>;
  uniformsVec4: Array<[number, number, number, number]>;
  boxPlanesCount: number;
}

export interface AlignedFrame279 {
  planeId: string;
  origin: Vec3_279;
  normal: Vec3_279;
  uAxis: Vec3_279;
  vAxis: Vec3_279;
}

export interface CfdInterpolationResult279 {
  samples: Array<{ point: Vec3_279; value: number }>;
  min: number;
  max: number;
  cutTriangleCount: number;
}
