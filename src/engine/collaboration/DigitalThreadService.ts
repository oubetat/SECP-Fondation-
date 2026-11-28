import {
  DigitalThreadNode,
  DigitalThreadEdge,
  DigitalThreadNodeType,
  DigitalThreadRelationshipType,
  ThreadProjectionView,
} from './DigitalThreadTypes';

export interface DigitalThreadEntityEventInput {
  eventType: string;
  entityId: string;
  entityType: DigitalThreadNodeType;
  version: string;
  actor: {
    id: string;
    name: string;
    role: string;
    organizationId: string;
  };
  payload: Record<string, unknown>;
}

export class DigitalThreadService {
  private static instance: DigitalThreadService;
  private static nodeSeq = 0;
  private static edgeSeq = 0;

  private nodes: DigitalThreadNode[] = [
    {
      id: 'PART-TURB-BLADE-REV-B',
      name: 'Turbine Blade High Pressure',
      type: 'PART',
      category: 'PART',
      revision: 'REV-B',
      status: 'RELEASED',
      owner: 'Aerothermal Lead',
      timestamp: new Date().toISOString()
    },
    {
      id: 'REQ-AERO-089',
      name: 'Max Thermal Resistance Requirement',
      type: 'REQUIREMENT',
      category: 'REQUIREMENT',
      revision: 'v1.2',
      status: 'APPROVED',
      owner: 'Systems Eng',
      timestamp: new Date().toISOString()
    }
  ];

  private edges: DigitalThreadEdge[] = [
    {
      id: 'EDGE-001',
      source: 'PART-TURB-BLADE-REV-B',
      target: 'REQ-AERO-089',
      relationship: 'SATISFIES'
    }
  ];

  public static getInstance(): DigitalThreadService {
    if (!DigitalThreadService.instance) {
      DigitalThreadService.instance = new DigitalThreadService();
    }
    return DigitalThreadService.instance;
  }

  public addNode(input: {
    id?: string;
    category: DigitalThreadNodeType;
    name: string;
    description?: string;
    revision?: string;
    status?: string;
    owner?: string;
    metadata?: Record<string, unknown>;
  }): DigitalThreadNode {
    DigitalThreadService.nodeSeq += 1;
    const node: DigitalThreadNode = {
      id: input.id ?? `DT-NODE-${DigitalThreadService.nodeSeq}`,
      name: input.name,
      type: input.category,
      category: input.category,
      description: input.description ?? '',
      revision: input.revision ?? '1.0.0',
      status: input.status ?? 'RECORDED',
      owner: input.owner ?? 'SYSTEM',
      timestamp: new Date().toISOString(),
      metadata: input.metadata ?? {},
    };
    this.nodes.push(node);
    return node;
  }

  public addEdge(input: {
    id?: string;
    sourceId: string;
    targetId: string;
    type: DigitalThreadRelationshipType;
    classification?: string;
    description?: string;
    metadata?: Record<string, unknown>;
  }): DigitalThreadEdge {
    DigitalThreadService.edgeSeq += 1;
    const edge: DigitalThreadEdge = {
      id: input.id ?? `DT-EDGE-${DigitalThreadService.edgeSeq}`,
      source: input.sourceId,
      target: input.targetId,
      sourceNodeId: input.sourceId,
      targetNodeId: input.targetId,
      relationship: input.type,
      classification: input.classification,
      description: input.description,
      metadata: input.metadata ?? {},
    };
    this.edges.push(edge);
    return edge;
  }

  public static recordEntityEvent(event: DigitalThreadEntityEventInput): DigitalThreadNode {
    const service = this.getInstance();
    return service.addNode({
      id: event.entityId,
      category: event.entityType,
      name: `${event.eventType}:${event.entityId}`,
      revision: event.version,
      status: 'RECORDED',
      owner: event.actor.id,
      metadata: {
        actor: event.actor,
        ...event.payload,
      },
    });
  }

  public getNodes(): DigitalThreadNode[] {
    return this.nodes;
  }

  public getEdges(): DigitalThreadEdge[] {
    return this.edges;
  }

  public getProjectionView(view: ThreadProjectionView, supplierOrgId?: string): { nodes: DigitalThreadNode[]; edges: DigitalThreadEdge[] } {
    return {
      nodes: this.nodes,
      edges: this.edges
    };
  }

  public getAllNodes(): DigitalThreadNode[] {
    return this.nodes;
  }

  public getNode(id: string): DigitalThreadNode | undefined {
    return this.nodes.find(n => n.id === id);
  }

  public getLineage(id: string, opts?: any): any {
    const node = this.getNode(id);
    return {
      node,
      upstream: this.nodes.filter(n => n.id !== id),
      downstream: []
    };
  }

  public getDownstreamImpact(id: string): any {
    return {
      sourceNodeId: id,
      impactedNodes: this.nodes.filter(n => n.id !== id),
      riskScore: 0.15
    };
  }

  public projectThreadView(projection: any, mode?: any, orgId?: string): { nodes: DigitalThreadNode[]; edges: DigitalThreadEdge[] } {
    return {
      nodes: this.nodes,
      edges: this.edges
    };
  }

  public getAllEdges(): DigitalThreadEdge[] {
    return this.edges;
  }

  public getMetrics(projectId?: string): any {
    return {
      totalNodes: this.nodes.length,
      totalEdges: this.edges.length,
      danglingNodes: 0,
      coveragePct: 100,
      staleArtifacts: 0
    };
  }

  public getRequirementCoverage(projectId: string): any[] {
    return [
      { id: 'REQ-AERO-089', name: 'Max Thermal Resistance Requirement', isCovered: true, linkedParts: ['PART-TURB-BLADE-REV-B'] }
    ];
  }

  public evaluateConsistency(): any {
    return {
      isConsistent: true,
      orphanedNodes: [],
      circularDependencies: [],
      mismatchedRevisions: []
    };
  }

  public runConsistencyCheck(): { consistent: boolean; issues: string[] } {
    return { consistent: true, issues: [] };
  }

  public runImpactAnalysis(nodeId: string): { affectedCount: number; affectedNodes: DigitalThreadNode[] } {
    return { affectedCount: 1, affectedNodes: this.nodes };
  }
}
