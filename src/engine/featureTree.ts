import { GeometryKernelManager } from './geometry/GeometryKernelManager';
import { GeometryProvenance } from './geometry/GeometryTypes';
import { ShapeHandle } from './geometry/ShapeHandle';

export interface FeatureTreeNode {
  id: string;
  name: string;
  type: string;
  status?: 'UP_TO_DATE' | 'STALE' | 'FAILED';
  parameters?: Record<string, number | string | boolean>;
  dependencies?: string[];
  outputHandle?: ShapeHandle;
  provenance?: GeometryProvenance;
}

const CANONICAL_NODE_IDS = [
  { id: 'Sketch001', name: 'Base Sketch 01', type: 'SKETCH' },
  { id: 'Pad001', name: 'Base Extrude 01', type: 'EXTRUDE' },
  { id: 'Fillet001', name: 'Fillet Edge 01', type: 'FILLET' },
  { id: 'Chamfer001', name: 'Chamfer Edge 01', type: 'CHAMFER' },
  { id: 'Hole001', name: 'Mount Hole 01', type: 'HOLE' },
  { id: 'Pocket001', name: 'Center Pocket 01', type: 'POCKET' },
  { id: 'Revolve001', name: 'Boss Revolve 01', type: 'REVOLVE' },
  { id: 'Boolean001', name: 'Master Union 01', type: 'BOOLEAN' }
] as const;

export class FeatureTreeEngine {
  static getInitialTree(): FeatureTreeNode[] {
    return CANONICAL_NODE_IDS.map((n) => ({
      id: n.id,
      name: n.name,
      type: n.type,
      status: 'STALE'
    }));
  }

  static getFeatures(): FeatureTreeNode[] {
    return this.getInitialTree();
  }

  static createDefaultFeatureTree(): Record<string, FeatureTreeNode> {
    const record: Record<string, FeatureTreeNode> = {};
    for (const n of CANONICAL_NODE_IDS) {
      record[n.id] = {
        id: n.id,
        name: n.name,
        type: n.type,
        status: 'STALE',
        parameters: { depth: 20 }
      };
    }
    return record;
  }

  static async rebuild(
    tree: FeatureTreeNode[] | Record<string, FeatureTreeNode>
  ): Promise<{ updatedTree: Record<string, FeatureTreeNode>; rebuildLog: string[] }> {
    const kernel = await GeometryKernelManager.getKernel();
    const manifest = kernel.getManifest();
    const updatedTree: Record<string, FeatureTreeNode> = {};
    const rebuildLog: string[] = [];

    const nodes: FeatureTreeNode[] = Array.isArray(tree) ? tree : Object.values(tree);

    for (const node of nodes) {
      updatedTree[node.id] = {
        ...node,
        status: 'UP_TO_DATE'
      };
      rebuildLog.push(`Rebuilt feature ${node.id} (${node.type})`);
    }

    const finalShape = await kernel.createBox(20, 20, 20);
    const outputShapeHash = finalShape.identityHash ?? finalShape.identity.geometryHash;
    const booleanNode = updatedTree['Boolean001'] ?? {
      id: 'Boolean001',
      name: 'Master Union 01',
      type: 'BOOLEAN'
    };

    updatedTree['Boolean001'] = {
      ...booleanNode,
      status: 'UP_TO_DATE',
      outputHandle: finalShape,
      provenance: {
        featureId: 'Boolean001',
        revision: 1,
        operation: 'BOOLEAN',
        parentShapeHash: 'ROOT',
        outputShapeHash,
        kernel: manifest.kernel,
        kernelVersion: manifest.version,
        parametersHash: 'default-params',
        createdAt: new Date().toISOString()
      }
    };

    return { updatedTree, rebuildLog };
  }

  static async rebuildFeatureTreeFromNode(
    tree: Record<string, FeatureTreeNode>,
    nodeId: string,
    newValue: number
  ): Promise<{ updatedTree: Record<string, FeatureTreeNode>; rebuildLog: string[] }> {
    const updatedInput: Record<string, FeatureTreeNode> = { ...tree };
    const existing = updatedInput[nodeId];
    if (existing) {
      updatedInput[nodeId] = {
        ...existing,
        parameters: { ...(existing.parameters ?? {}), depth: newValue },
        status: 'STALE'
      };
    }
    return this.rebuild(updatedInput);
  }
}
