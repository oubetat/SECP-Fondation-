import { FEMMesh } from './FEMMesh';
import { FEMNode } from './FEMNode';
import { FEMElement } from './FEMElement';
import { FEMBoundary } from './FEMBoundary';
import { FEMRegion } from './FEMRegion';
import { FEMMeshQualitySummary } from './FEMMeshQuality';

export interface FEMMeshHashes {
  meshHash: string;
  topologyHash: string;
  geometryHash: string;
  qualityHash: string;
}

export class FEMMeshDeterminism {
  private static hash8(input: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0').slice(0, 8);
  }

  public static calculateHashes(
    context: string,
    metadata: Record<string, string | number | boolean | undefined>,
    nodes: FEMNode[],
    elements: FEMElement[],
    boundaries: FEMBoundary[],
    regions: FEMRegion[],
    quality: FEMMeshQualitySummary
  ): FEMMeshHashes {
    const geomStr = `${context}|${JSON.stringify(metadata)}|${nodes
      .map(n => `${n.id}:${n.x.toFixed(6)},${n.y.toFixed(6)},${n.z.toFixed(6)}`)
      .join(';')}`;
    const topoStr = `${elements
      .map(e => `${e.id}:${e.type}:${e.regionId}:${e.nodeIds.join(',')}`)
      .join('|')}|B:${boundaries.map(b => `${b.id}:${b.nodeIds.join(',')}`).join(';')}|R:${regions
      .map(r => r.id)
      .join(',')}`;
    const qualStr = `${quality.overallClassification}|${quality.averageAspectRatio.toFixed(6)}|${quality.invalidCount}|${quality.poorCount}|${nodes.length}_${elements.length}`;

    const geometryHash = this.hash8(geomStr);
    const topologyHash = this.hash8(topoStr);
    const qualityHash = this.hash8(qualStr);
    const meshHash = this.hash8(`${geometryHash}_${topologyHash}_${qualityHash}`);

    return { meshHash, topologyHash, geometryHash, qualityHash };
  }

  public static getMeshHash(m: FEMMesh): string {
    if (m.meshHash && m.meshHash.length > 0) {
      return m.meshHash;
    }
    const geomStr = m.nodes.map(n => `${n.id}:${n.x.toFixed(6)},${n.y.toFixed(6)},${n.z.toFixed(6)}`).join(';');
    const topoStr = m.elements.map(e => `${e.type}:${e.nodeIds.join(',')}`).join('|');
    return this.hash8(`${geomStr}|${topoStr}`);
  }
}
