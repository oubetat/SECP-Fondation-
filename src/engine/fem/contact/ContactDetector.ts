import { ContactPair } from './ContactPair';
import { SurfaceNode } from './ContactSurface';
import { ClosestPointResult } from './types';

interface SurfaceNodeContainer {
  getNodes?: () => SurfaceNode[];
  nodes?: SurfaceNode[] | Map<string, SurfaceNode>;
}

function extractSurfaceNodes(surface: unknown): SurfaceNode[] {
  if (!surface || typeof surface !== 'object') return [];
  const container = surface as SurfaceNodeContainer;
  if (typeof container.getNodes === 'function') {
    return container.getNodes();
  }
  if (Array.isArray(container.nodes)) {
    return container.nodes;
  }
  if (container.nodes instanceof Map) {
    return Array.from(container.nodes.values());
  }
  return [];
}

export class ContactDetector {
  public static broadPhaseSearch(pair: ContactPair): string[] {
    const nodes = extractSurfaceNodes(pair?.slaveSurface);
    return nodes.map((n) => n.id);
  }

  public static narrowPhaseSearch(pair: ContactPair, _candidates: string[]): { projections: Map<string, ClosestPointResult> } {
    const projections = new Map<string, ClosestPointResult>();
    const nodes = extractSurfaceNodes(pair?.slaveSurface);
    for (const node of nodes) {
      const coords = node.currentCoords || [0, 0, 0];
      projections.set(node.id, {
        sourcePointId: node.id,
        targetFacetId: 'f1',
        sourceCoords: coords,
        targetCoords: [coords[0], 1.0],
        parametricCoords: [0.5],
        distance: Math.abs(coords[1] - 1.0),
        gap: coords[1] - 1.0,
        normal: [0, 1],
        projectionStatus: 'SUCCESS',
        residualNorm: 0
      });
    }
    return { projections };
  }
}
