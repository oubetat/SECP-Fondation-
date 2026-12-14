export type DigitalThreadNodeType =
  | 'REQUIREMENT'
  | 'PART'
  | 'ASSEMBLY'
  | 'SIMULATION'
  | 'BOM'
  | 'PROCESS'
  | 'DIGITAL_TWIN'
  | 'ECO'
  | 'FEATURE'
  | 'SIMULATION_RESULT'
  | 'VALIDATION_RECORD'
  | 'QUALITY_RECORD'
  | 'SKETCH'
  | 'BODY'
  | 'DRAWING'
  | 'APPROVAL'
  | 'REVISION'
  | 'SUPPLIER_PACKAGE'
  | 'PRODUCTION_RUN'
  | 'EVIDENCE'
  | 'GATE_RESULT'
  | 'SIMULATION_RUN'
  | 'CAM_OPERATION'
  | 'CAM_FEATURE'
  | 'MATERIAL'
  | 'TOOLPATH'
  | 'GCODE'
  | 'POST_PROCESSOR'
  | 'MACHINE'
  | 'SUPPLIER_QUOTE'
  | 'SUPPLIER_DFM'
  | 'SUPPLIER_CHANGE_REQUEST'
  | 'MESH'
  | 'BOUNDARY_CONDITION'
  | 'SIMULATION_CONFIG'
  | 'SAFETY_FACTOR'
  | 'VERIFICATION_RECORD'
  | '*';

export type DigitalThreadRelationshipType =
  | 'SATISFIES'
  | 'DERIVED_FROM'
  | 'VALIDATES'
  | 'PRODUCES'
  | 'MONITORS'
  | 'AFFECTS'
  | 'CONSTRAINS'
  | 'CHILD_OF'
  | 'PARENT_OF'
  | 'VERSION_OF'
  | 'APPROVED_BY'
  | 'EVIDENCED_BY'
  | 'BASED_ON'
  | 'DEPENDS_ON'
  | 'GENERATED_FROM'
  | 'MANUFACTURES'
  | 'CONTAINS'
  | 'SUPPLIED_BY'
  | 'TRIGGERS'
  | 'MODIFIES'
  | 'VERIFIES'
  | 'INSTANCE_OF'
  | 'SUPERSEDES'
  | 'ANALYZES';

export type ThreadProjectionView =
  | 'ENGINEERING'
  | 'MANUFACTURING'
  | 'SUPPLIER'
  | 'QUALITY'
  | 'AUDIT'
  | 'EXECUTIVE';

export interface SimulationProvenance {
  solverName: string;
  solverVersion: string;
  hardwareBackend: string;
  computeNodes?: number;
  iterations: number;
  convergenceResidual: number;
  executionDurationMs?: number;
  inputsDigest?: string;
}

export interface DigitalThreadNodeMetadata {
  maxStressMPa?: number;
  signers?: string[];
  tamperProofHash?: string;
  authorities?: string[];
  yieldStrengthMPa?: number;
  [key: string]: unknown;
}

export interface DigitalThreadNode {
  id: string;
  name: string;
  type: DigitalThreadNodeType;
  category?: DigitalThreadNodeType;
  description?: string;
  revision: string;
  status: string;
  truthState?: string;
  owner: string;
  timestamp: string;
  hash?: string;
  stale?: boolean;
  tenantId?: string;
  projectId?: string;
  supplierOrgId?: string;
  provenance?: SimulationProvenance;
  metadata: DigitalThreadNodeMetadata;
}

export interface DigitalThreadEdge {
  id: string;
  source: string;
  target: string;
  sourceNodeId: string;
  targetNodeId: string;
  tenantId?: string;
  projectId?: string;
  relationship: DigitalThreadRelationshipType;
  relationshipType: DigitalThreadRelationshipType;
  category?: string;
  isCritical?: boolean;
  createdBy?: string;
  classification?: string;
  description?: string;
  metadata?: Record<string, unknown>;
}

export interface ThreadConsistencyIssue {
  issueId: string;
  severity: 'ERROR' | 'WARNING' | 'INFO';
  message: string;
  affectedNodeIds: string[];
}

export interface ThreadBrokenEdge {
  edgeId: string;
  missingNodeId: string;
  isSource: boolean;
}

export interface ThreadInvalidRevisionLink {
  edgeId: string;
  reason: string;
}

export interface ThreadConsistencyReport {
  isValid: boolean;
  valid: boolean;
  integrityScore: number;
  brokenEdges: ThreadBrokenEdge[];
  orphanResults: string[];
  orphanEvidence: string[];
  circularDependencies: string[][];
  invalidRevisionLinks: ThreadInvalidRevisionLink[];
  unverifiedReleases: string[];
  issues: ThreadConsistencyIssue[];
  checkedAt: string;
  timestamp: number;
  evaluatedNodesCount: number;
  evaluatedEdgesCount: number;
  evaluatedNodeCount: number;
  evaluatedEdgeCount: number;
}

export interface DigitalThreadSnapshot {
  snapshotId: string;
  projectId: string;
  label: string;
  createdBy: string;
  createdAt: number;
  nodes: DigitalThreadNode[];
  edges: DigitalThreadEdge[];
  digest: string;
}

export interface RequirementCoverageItem {
  id: string;
  requirementId: string;
  requirementCode: string;
  title: string;
  name: string;
  category: string;
  status: 'VERIFIED' | 'PARTIALLY_VERIFIED' | 'UNVERIFIED';
  verificationScorePct: number;
  isCovered: boolean;
  linkedParts: string[];
  linkedDesignNodeIds: string[];
  linkedSimulationNodeIds: string[];
  linkedEvidenceNodeIds: string[];
}

export interface DownstreamStaleItem {
  nodeId: string;
  nodeName: string;
  recommendedAction: 'RE_SIMULATE' | 'RE_GENERATE_CAM' | 'UPDATE_DRAWING' | 'RE_VERIFY';
  reason: string;
}

export interface DownstreamImpactReport {
  sourceNodeId: string;
  impactedNodes: DigitalThreadNode[];
  directAffectedNodeIds: string[];
  indirectAffectedNodeIds: string[];
  reviewRequiredNodeIds: string[];
  staleItems: DownstreamStaleItem[];
  riskScore: number;
}

export interface DigitalThreadMetrics {
  totalNodes: number;
  totalEdges: number;
  danglingNodes: number;
  coveragePct: number;
  staleArtifacts: number;
  integrityScore: number;
  verifiedRequirementsPct: number;
  requirementsCount: number;
  simulationsLinked: number;
  evidenceItemsCount: number;
  staleItemsCount: number;
}
