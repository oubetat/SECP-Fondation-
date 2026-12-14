export type JobStatus =
  | 'PLANNED'
  | 'READY'
  | 'QUEUED'
  | 'DISPATCHED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'HOLD'
  | 'BLOCKED'
  | 'FAILED'
  | 'CANCELLED';

export interface ResourceAvailability {
  resourceId: string;
  type: 'MACHINE' | 'TOOL' | 'FIXTURE' | 'MATERIAL';
  isAvailable: boolean;
  quantityOnHand?: number;
}

export interface ResourceRequirements {
  machineId: string;
  requiredCapabilities: string[];
  toolIds: string[];
  fixtureId: string;
  materialType: string;
  requiredOperatorQualification: string;
  requiresCMMInspection: boolean;
}

export interface RoutingOperation {
  operationId: string;
  sequenceNumber: number;
  name: string;
  workCenterId: string;
  estimatedSetupTimeMin: number;
  estimatedRunTimePerUnitMin: number;
  resources: ResourceRequirements;
  dependencyOperationIds: string[];
}

export interface ManufacturingJob {
  jobId: string;
  partId: string;
  partRevision: string;
  executionPackageId: string;
  ncProgramHash: string;
  machineId: string;
  materialType: string;
  quantityOrdered: number;
  quantityCompleted: number;
  priority: 'HIGH' | 'MEDIUM' | 'LOW' | 'CRITICAL';
  status: JobStatus;
  routing: RoutingOperation[];
  provenanceHash: string;
  timestamp: string;
}

export interface JobChangeImpactReport {
  jobId: string;
  oldNCOrPackageHash: string;
  newNCOrPackageHash: string;
  isNCPackageModified: boolean;
  isMachineIdModified: boolean;
  isTopologyModified: boolean;
  actionRequired: 'NONE' | 'REVIEW_SCHEDULE' | 'REVALIDATE_MACHINE' | 'REPLAN_JOB' | 'FULL_REGENERATION';
  description: string;
}

export interface ProductionReadinessReport {
  jobId: string;
  designValid: boolean;
  manufacturable: boolean;
  toolpathVerified: boolean;
  ncVerified: boolean;
  resourcesAvailable: boolean;
  routingValid: boolean;
  scheduleValid: boolean;
  isProductionReady: boolean;
  gateStateReport: Record<string, 'PASS' | 'FAIL'>;
}
