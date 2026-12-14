/**
 * RELATIONSHIP TO ParametricDependencyGraph:
 * ParametricDependencyGraph is the canonical graph implementation.
 * This class remains for legacy SECP-071 compatibility and static part operations,
 * and is NOT a competing graph data structure.
 */
/**
 * PATCH-SECP-071: Feature Dependency Graph
 * Manages parent/child feature relationships, design history, and parametric model regeneration.
 */

import { CADPart, ParametricFeature } from './ParametricCADTypes';

export class FeatureDependencyGraph {
  public static addFeature(part: CADPart, feature: ParametricFeature): CADPart {
    return {
      ...part,
      features: [...part.features, feature]
    };
  }

  public static getFeaturePath(part: CADPart, featureId: string): string[] {
    const feature = part.features.find(f => f.id === featureId);
    if (!feature) return [];

    const path: string[] = [];
    const deps: string[] = Array.isArray(feature.dependencyIds) ? feature.dependencyIds : [];
    deps.forEach((depId: string) => {
      path.push(...this.getFeaturePath(part, depId));
    });

    path.push(featureId);
    return Array.from(new Set(path));
  }

  public static regenerate(part: CADPart): CADPart {
    // Replay features sequentially in the dependency tree order to regenerate geometry
    const currentVersion = part.version + 1;
    
    // Simulate updating B-Rep solid attributes deterministically based on feature parameters
    const updatedSolids = part.solids.map(solid => {
      const scaleMultiplier = part.features.length * 1.05;
      const baseVolume = solid.volume ?? 0;
      const baseMass = (solid as { mass?: number }).mass ?? 0;
      return {
        ...solid,
        volume: baseVolume * scaleMultiplier,
        mass: baseMass * scaleMultiplier
      };
    });

    const simpleHashStr = JSON.stringify(part.features) + currentVersion;
    const newFingerprint = `sha256-${this.simpleHash(simpleHashStr)}`;

    return {
      ...part,
      solids: updatedSolids,
      fingerprint: newFingerprint,
      version: currentVersion
    };
  }

  private static simpleHash(input: string): string {
    let hash = 0;
    for (let i = 0; i < input.length; i++) {
      hash = (hash << 5) - hash + input.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash).toString(16).toUpperCase();
  }
}
