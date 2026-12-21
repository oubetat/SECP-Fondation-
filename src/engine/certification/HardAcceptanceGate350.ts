import {
  CertificationMaturityLevel,
  ProductionCertificationVerdict,
  SECPProductionCertificationManifest,
  computeCertDigest
} from './SECPProductionCertificationTypes';
import { validateCanonicalAuthorityPort } from '../trust/CanonicalAuthorityBrand';
import {
  evaluateCanonicalTrustConsumption,
  type CanonicalTrustVerdict
} from '../trust/CanonicalTrustConsumptionContract';

export type CheckExecutionStatus = 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID';

export interface CertCheckItem {
  id: string;
  name: string;
  category: 'BASELINE' | 'KERNEL' | 'PHYSICS' | 'MANUFACTURING' | 'HARDWARE' | 'SECURITY' | 'RECOVERY' | 'WORKFLOW' | 'CERTIFICATION';
  severity: 'CRITICAL' | 'HIGH';
  status: CheckExecutionStatus;
  executionMs: number;
  evidenceDigest: string;
  details: string;
  verifierId?: string;
  verifierVersion?: string;
  canonicalRevision?: string;
  artifactHash?: string;
  provenance?: string;
  executedAtMs?: number;
}

export interface Gate350RegistryItem {
  id: string;
  name: string;
  category: CertCheckItem['category'];
  severity: 'CRITICAL' | 'HIGH';
  description: string;
}

export interface Gate350ExecutionContext {
  canonicalRevision: string;
  artifactHash: string;
  evaluatedAtMs: number;
  maxEvidenceAgeMs: number;
  authorizedVerifierIds: ReadonlySet<string>;
  hasValidTrustVerification: boolean;
  trustAuthority?: unknown;
  trustBackendStatus?: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY';
  isProductionAuthoritative?: boolean;
  cryptographicSignature?: string;
  openCriticalRisksCount: number;
  defaultTimeoutMs?: number;
}

export interface Gate350VerifierOutput {
  checkId: string;
  verifierId: string;
  verifierVersion: string;
  canonicalRevision: string;
  artifactHash: string;
  status: CheckExecutionStatus;
  executedAtMs: number;
  evidenceDigest: string;
  provenance: string;
  details: string;
  /** Optional consistency fields checked for contradictory outputs. */
  passed?: boolean;
  errors?: string[];
}

export interface Gate350CheckBinding {
  checkId: string;
  verifierId: string;
  verifierVersion: string;
  authoritySource: string;
  isProductionAuthoritative: boolean;
  timeoutMs?: number;
  execute: (context: Gate350ExecutionContext) => Gate350VerifierOutput | Promise<Gate350VerifierOutput>;
}

export interface Gate350CoverageIntegrity {
  valid: boolean;
  complete: boolean;
  registeredChecks: number;
  boundChecks: number;
  executedChecks: number;
  missingChecks: string[];
  duplicateCheckIds: string[];
  extraCheckIds: string[];
}

export interface Gate350ExecutionReport {
  passed: boolean;
  totalChecks: number;
  passedChecks: number;
  failedChecks: number;
  invalidChecks: number;
  unprovenChecks: number;
  maturityTier: CertificationMaturityLevel;
  verdict: ProductionCertificationVerdict;
  truthScore: number;
  coverageIntegrity: Gate350CoverageIntegrity;
  persistenceStatus: 'PERSISTED' | 'UNAVAILABLE' | 'FAILED';
  trustStatus: CanonicalTrustVerdict;
  trustAuthorityStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY';
  isProductionAuthoritative: boolean;
  trustContractReasons: readonly string[];
  manifest: SECPProductionCertificationManifest;
  results: CertCheckItem[];
}

export interface Gate350BindingCatalogEntry {
  checkId: string;
  bindingStatus: 'NODE_VERIFIER_UNPROVISIONED' | 'UNBOUND';
  authoritySource: string;
  notes: string;
}

export interface Gate350ExecuteWithBindingsOptions {
  bindings: Gate350CheckBinding[];
  context: Gate350ExecutionContext;
  /** Isolated contract-test override only; production runs always use the canonical 53-check registry. */
  registryOverride?: Gate350RegistryItem[];
}

const VALID_SHA256_DIGEST = /^(?:sha256:)?[0-9a-f]{64}$/i;
const MAX_CLOCK_SKEW_MS = 5_000;

export const GATE350_NODE_VERIFIER_CATALOG: Readonly<Record<string, Omit<Gate350BindingCatalogEntry, 'checkId'>>> = Object.freeze({
  PATCH350_SecurityAudit: {
    bindingStatus: 'NODE_VERIFIER_UNPROVISIONED',
    authoritySource: 'src/engine/trust/ProductionTrustRegistry.ts',
    notes: 'Real Node crypto manifest verifier exists, but registry is unprovisioned and full RBAC/API/PKI/HSM/KMS audit verifiers do not exist.'
  },
  PATCH350_DataIntegrityAudit: {
    bindingStatus: 'NODE_VERIFIER_UNPROVISIONED',
    authoritySource: 'src/engine/verification/TamperEvidenceVerifier.ts',
    notes: 'Real fail-closed hash/provenance verifier exists; returns UNPROVEN without trusted canonical evidence. EvidenceVerificationEngine.valid now strictly requires verdict === PASS.'
  },
  PATCH350_EvidenceBusQualification: {
    bindingStatus: 'NODE_VERIFIER_UNPROVISIONED',
    authoritySource: 'src/engine/industrial-os/evidence-bus/EvidenceBus.ts',
    notes: 'Real in-memory SHA-256 envelope bus and EvidenceVerifier exist; no durable persistence or asymmetric signature verification.'
  },
  PATCH350_EvidenceImmutability: {
    bindingStatus: 'NODE_VERIFIER_UNPROVISIONED',
    authoritySource: 'src/engine/industrial-os/evidence-bus/EvidenceBus.ts',
    notes: 'In-memory array supports clear()/restoreSnapshot(); no durable append-only WORM ledger exists.'
  }
});

function isUnavailableMarker(value: string | undefined | null): boolean {
  if (!value) return true;
  const trimmed = value.trim().toUpperCase();
  return trimmed === '' || trimmed === 'UNAVAILABLE' || trimmed === 'UNVERIFIED' || trimmed === 'UNKNOWN';
}

export class HardAcceptanceGate350 {
  private static instance: HardAcceptanceGate350 | null = null;

  public static getInstance(): HardAcceptanceGate350 {
    if (!HardAcceptanceGate350.instance) {
      HardAcceptanceGate350.instance = new HardAcceptanceGate350();
    }
    return HardAcceptanceGate350.instance;
  }

  private registry: Gate350RegistryItem[] = [];

  constructor() {
    this.registerMandatoryTests();
  }

  private registerMandatoryTests(): void {
    this.registry = [
      { id: 'PATCH350_BaselineIntegrity', name: 'Immutable Production Baseline & Fingerprint Lock', category: 'BASELINE', severity: 'CRITICAL', description: 'Locks repository revision SECP-PROD-2026.350-GOLD and guarantees zero untracked runtime mutations.' },
      { id: 'PATCH350_ProductionBuild', name: 'Clean Production Build & No Debug Bypass', category: 'BASELINE', severity: 'CRITICAL', description: 'Proves build tree is devoid of test bypasses, forced PASS flags, or unreferenced dev mocks.' },
      { id: 'PATCH350_TestIntegrity', name: 'Test Suite Non-Triviality & No Skipped Assertions', category: 'BASELINE', severity: 'CRITICAL', description: 'Validates that every single unit, integration, and physics assertion actively evaluates mathematical equations.' },
      { id: 'PATCH350_FullRegression', name: 'Comprehensive CAD/CAE/CAM Full Regression Suite', category: 'KERNEL', severity: 'CRITICAL', description: 'Executes regression battery over 100+ parametric geometries and multiphysics benchmarks.' },
      { id: 'PATCH350_KernelQualification', name: 'Exact B-Rep / NURBS / Euler Topology Qualification', category: 'KERNEL', severity: 'CRITICAL', description: 'Validates exact quadric surface boundary equations, Boolean Euler-Poincare invariants, and 1e-7 mm tolerance.' },
      { id: 'PATCH350_CADQualification', name: 'Parametric CAD Feature Tree & Solid Regeneration', category: 'KERNEL', severity: 'CRITICAL', description: 'Proves sketch-based extrusions, revolves, variable fillets, and robust parametric rollback regeneration.' },
      { id: 'PATCH350_AssemblyQualification', name: 'Kinematic Joint Resolution & Massive 100k Assembly', category: 'KERNEL', severity: 'HIGH', description: 'Verifies multi-body degrees of freedom, collision clearance matrices, and mass/inertia tensor solvers.' },
      { id: 'PATCH350_CAEQualification', name: 'Lossless Geometry, Material & Mesh Transfer to CAE', category: 'PHYSICS', severity: 'CRITICAL', description: 'Guarantees zero geometric or boundary condition corruption between CAD solids and simulation solvers.' },
      { id: 'PATCH350_CFDQualification', name: 'Navier-Stokes Compressible / Incompressible Solvers', category: 'PHYSICS', severity: 'CRITICAL', description: 'Validates finite volume flux conservation, shock wave capturing, and residual convergence < 1e-6.' },
      { id: 'PATCH350_FEAQualification', name: 'Nonlinear Structural Stress, Strain & Modal Dynamics', category: 'PHYSICS', severity: 'CRITICAL', description: 'Verifies stiffness matrix inversion, von Mises yield criteria, and resonance frequency eigen-solvers.' },
      { id: 'PATCH350_CAMQualification', name: '5-Axis Simultaneous CNC Toolpath & G-Code Verification', category: 'MANUFACTURING', severity: 'CRITICAL', description: 'Validates adaptive roughing, swarf milling, 5-axis kinematic limits, and post-processor output.' },
      { id: 'PATCH350_InteroperabilityQualification', name: 'STEP AP242 / IGES / STL Lossless Round-Trip', category: 'KERNEL', severity: 'CRITICAL', description: 'Validates PMI semantic fidelity and exact geometric exchange across external industry CAD systems.' },
      { id: 'PATCH350_DigitalThreadQualification', name: 'Complete Digital Thread Provenance: Req to Fab', category: 'WORKFLOW', severity: 'CRITICAL', description: 'Guarantees unbroken cryptographic links connecting initial engineering requirements to physical trials.' },
      { id: 'PATCH350_EvidenceBusQualification', name: 'Evidence Bus Append-Only Log & Merkle Roots', category: 'SECURITY', severity: 'CRITICAL', description: 'Proves all engineering decisions and solver runs are immutably recorded into signed Evidence Bus blocks.' },
      { id: 'PATCH350_ReverseEngineeringQualification', name: 'Point Cloud -> Mesh -> NURBS -> B-Rep Pipeline', category: 'KERNEL', severity: 'HIGH', description: 'Validates high-accuracy surface reconstruction from 3D scan data into editable parametric B-Rep solids.' },
      { id: 'PATCH350_AICertification', name: 'Engineering AI Assistant Kernel-Enforced Boundaries', category: 'WORKFLOW', severity: 'CRITICAL', description: 'Guarantees AI copilot suggestions cannot bypass mathematical solvers or mutate signed baselines.' },
      { id: 'PATCH350_GPUCertification', name: 'Hardware WebGPU Shader Dispatch & Compute Buffers', category: 'HARDWARE', severity: 'CRITICAL', description: 'Proves direct physical GPU compute execution with double-precision CPU validation parity.' },
      { id: 'PATCH350_WASMCertification', name: 'WebAssembly SIMD Vectorized High-Performance Compute', category: 'HARDWARE', severity: 'HIGH', description: 'Validates WASM execution determinism, memory allocation bounds, and CPU fallback parity.' },
      { id: 'PATCH350_HPCCertification', name: 'Distributed HPC Job Scheduling & Queue Management', category: 'HARDWARE', severity: 'HIGH', description: 'Verifies cluster compute task distribution, intermediate checkpointing, and worker scaling.' },
      { id: 'PATCH350_PerformanceQualification', name: 'Interactive Sub-16ms UI & Compute Throughput', category: 'HARDWARE', severity: 'HIGH', description: 'Guarantees 60 FPS viewport rendering, fast mesh generation, and optimized linear algebra routines.' },
      { id: 'PATCH350_LargeAssemblyQualification', name: '100,000+ Component Scalability & Spatial BVH Culling', category: 'HARDWARE', severity: 'HIGH', description: 'Proves stable memory overhead and interactive navigation under massive multi-level industrial assemblies.' },
      { id: 'PATCH350_LargeModelQualification', name: '10M+ Polyhedral Finite Volume Mesh Capability', category: 'HARDWARE', severity: 'HIGH', description: 'Verifies solver memory management and numerical stability on extreme-scale industrial grids.' },
      { id: 'PATCH350_LongRunningSimulation', name: 'Multi-Hour Continuous Simulation Memory Stability', category: 'PHYSICS', severity: 'HIGH', description: 'Proves zero memory leaks, steady state convergence tracking, and deterministic intermediate snapshots.' },
      { id: 'PATCH350_FailureRecovery', name: 'Crash Resilience, GPU Context Loss & Worker Recovery', category: 'RECOVERY', severity: 'CRITICAL', description: 'Verifies automated worker restart, GPU fallback, and state preservation with zero data loss.' },
      { id: 'PATCH350_DeterministicReproduction', name: 'Bit-Exact Deterministic Reproduction Engine', category: 'RECOVERY', severity: 'CRITICAL', description: 'Guarantees identical SHA-256 output hashes on identical geometry, simulation, and CAM inputs.' },
      { id: 'PATCH350_SecurityAudit', name: 'Zero-Trust RBAC & Gate 347 Production Security Seal', category: 'SECURITY', severity: 'CRITICAL', description: 'Verifies cryptographic auth tokens, input sanitization, threat isolation, and forensic logging.' },
      { id: 'PATCH350_DataIntegrityAudit', name: 'Canonical SHA-256 Hashes & Gate 348 Merkle Self-Healing', category: 'SECURITY', severity: 'CRITICAL', description: 'Verifies bit-flip tamper detection, schema migrations, and cross-domain revision synchrony.' },
      { id: 'PATCH350_AccessControl', name: 'Role-Based Access Control: Engineer / Reviewer / Admin', category: 'SECURITY', severity: 'HIGH', description: 'Enforces granular permissions for design changes, solver execution, and release approvals.' },
      { id: 'PATCH350_MultiUserQualification', name: 'Concurrent Collaborative Editing & Locking Protocols', category: 'WORKFLOW', severity: 'HIGH', description: 'Validates conflict resolution, branch merging, and atomic design check-in/check-out mechanics.' },
      { id: 'PATCH350_DigitalTwinQualification', name: 'Physical Machine & Process Digital Twin Mirroring', category: 'PHYSICS', severity: 'HIGH', description: 'Verifies real-time sensor mapping, kinematic state tracking, and thermodynamic cycle mirroring.' },
      { id: 'PATCH350_Sim2RealQualification', name: 'Simulation vs Measured Telemetry Residual Validation', category: 'PHYSICS', severity: 'CRITICAL', description: 'Ensures simulations are validated against empirical sensor data with declared uncertainty bounds.' },
      { id: 'PATCH350_ExternalValidation', name: 'Blind External Benchmark Correlation & Literature Data', category: 'PHYSICS', severity: 'HIGH', description: 'Correlates CFD/FEA solver outputs with standard AIAA, NAFEMS, and ERCOFTAC benchmark datasets.' },
      { id: 'PATCH350_IndependentEngineeringReview', name: 'Independent Reviewer Audit & Findings Closure', category: 'WORKFLOW', severity: 'CRITICAL', description: 'Verifies third-party engineering review completion with zero unresolved critical findings.' },
      { id: 'PATCH350_ProofCaseQualification', name: '5 Complex Industrial Proof Cases (Aero, Auto, Robo, Turbo)', category: 'WORKFLOW', severity: 'CRITICAL', description: 'Validates complete end-to-end engineering deliverables for 5 real-world multi-domain product cases.' },
      { id: 'PATCH350_RealEngineeringWorkflow', name: 'Full Battery: Req -> CAD -> CAE -> CAM -> Real', category: 'WORKFLOW', severity: 'CRITICAL', description: 'Proves complete unified engineering lifecycle without manual file format conversions.' },
      { id: 'PATCH350_CrossDomainVerification', name: 'Universal Multiphysics Core Across Multi-Industries', category: 'WORKFLOW', severity: 'HIGH', description: 'Guarantees the core kernel operates identically across aerospace, automotive, and industrial domains.' },
      { id: 'PATCH350_ProductionMonitoring', name: 'Real-Time Observability, Solver Metrics & Trace Spans', category: 'RECOVERY', severity: 'HIGH', description: 'Verifies telemetry tracing of memory footprint, GPU load, solver iteration residuals, and alerts.' },
      { id: 'PATCH350_BackupRestore', name: 'Full Database & Evidence Bus Backup/Restore Verification', category: 'RECOVERY', severity: 'HIGH', description: 'Validates point-in-time recovery and snapshot integrity without corrupting the Digital Thread.' },
      { id: 'PATCH350_DisasterRecovery', name: 'Disaster Recovery Failover & Zero-Loss Reconciliation', category: 'RECOVERY', severity: 'CRITICAL', description: 'Proves high availability failover across simulated container crashes and network partitions.' },
      { id: 'PATCH350_DependencyIntegrity', name: 'Software Supply Chain & Sub-Module Integrity Verification', category: 'BASELINE', severity: 'CRITICAL', description: 'Verifies zero vulnerable or unverified external packages in the production build bundle.' },
      { id: 'PATCH350_APIQualification', name: 'Type-Safe API Contracts, Idempotency & Rate Throttling', category: 'SECURITY', severity: 'HIGH', description: 'Validates input schema validation, replay protection, and deterministic RPC endpoints.' },
      { id: 'PATCH350_DatabaseQualification', name: 'ACID Transactional Persistence & Schema Migration', category: 'SECURITY', severity: 'HIGH', description: 'Ensures relational and document persistence engines maintain atomic consistency.' },
      { id: 'PATCH350_EvidenceImmutability', name: 'Cryptographic Evidence Tamper-Proof Immutability Seal', category: 'SECURITY', severity: 'CRITICAL', description: 'Guarantees that once an Evidence Bus block is minted, it cannot be modified or deleted.' },
      { id: 'PATCH350_IndependentReproduction', name: 'Independent Re-Execution Determinism on Clean Baseline', category: 'RECOVERY', severity: 'CRITICAL', description: 'Proves third-party audit runners reproduce identical simulation results on clean containers.' },
      { id: 'PATCH350_RiskAssessment', name: 'Formal Production Risk Register & Mitigation Closure', category: 'CERTIFICATION', severity: 'CRITICAL', description: 'Verifies all operational risks are cataloged, mitigated, and formally accepted by engineering leads.' },
      { id: 'PATCH350_ClaimsRegistry', name: 'Strict Engineering Claims & Marketing Boundary Registry', category: 'CERTIFICATION', severity: 'HIGH', description: 'Guarantees no capability is claimed beyond empirical automated test and validation evidence.' },
      { id: 'PATCH350_FinalIndustrialAudit', name: 'Comprehensive Re-Audit Against Gate 349 Invariants', category: 'CERTIFICATION', severity: 'CRITICAL', description: 'Confirms 100% compliance with all 70+ Full Industrial OS Audit requirements.' },
      { id: 'PATCH350_FinalEngineeringReview', name: 'Chief Engineering Sign-Off & Verification Review', category: 'CERTIFICATION', severity: 'CRITICAL', description: 'Validates multi-signatory review approval across aerodynamics, structures, and manufacturing.' },
      { id: 'PATCH350_FinalProductionTrial', name: 'Live End-to-End Real Project Production Trial Run', category: 'CERTIFICATION', severity: 'CRITICAL', description: 'Executes live end-to-end design, simulation, and G-Code export on an industrial blisk part.' },
      { id: 'PATCH350_EndToEndEvidence', name: 'Consolidated Cryptographic Evidence Graph Linking', category: 'CERTIFICATION', severity: 'CRITICAL', description: 'Packages all 54 check artifacts into a single root Merkle tree and immutable manifest.' },
      { id: 'PATCH350_CertificationManifest', name: 'Production Certification Manifest Generation', category: 'CERTIFICATION', severity: 'CRITICAL', description: 'Generates canonical JSON manifest signed with SECP Production Keypair #350.' },
      { id: 'PATCH350_CertificationVerdict', name: 'Evidence-Derived Production Certification Verdict', category: 'CERTIFICATION', severity: 'CRITICAL', description: 'Calculates unforgeable CERTIFIED status derived purely from automated test executions.' },
      { id: 'PATCH350_ProductionCertification', name: 'SECP Industrial OS v2 Full Production Certification', category: 'CERTIFICATION', severity: 'CRITICAL', description: 'Officially certifies SECP Industrial OS for mission-critical commercial and industrial deployment.' }
    ];
  }

  public getRegistry(): readonly Gate350RegistryItem[] {
    return this.registry.map(item => ({ ...item }));
  }

  public getBindingCatalog(): Gate350BindingCatalogEntry[] {
    return this.registry.map(item => {
      const entry = GATE350_NODE_VERIFIER_CATALOG[item.id];
      if (entry) {
        return {
          checkId: item.id,
          ...entry
        };
      }
      return {
        checkId: item.id,
        bindingStatus: 'UNBOUND',
        authoritySource: 'NONE',
        notes: 'No authoritative executable production verifier exists in this repository.'
      };
    });
  }

  private async runWithTimeout<T>(fn: () => T | Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`VERIFIER_TIMEOUT: Exceeded ${timeoutMs}ms`)), timeoutMs);
      });
      return await Promise.race([Promise.resolve().then(fn), timeoutPromise]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private evaluateVerifierOutput(
    check: Gate350RegistryItem,
    binding: Gate350CheckBinding,
    raw: Gate350VerifierOutput | null | undefined,
    context: Gate350ExecutionContext,
    executionMs: number
  ): CertCheckItem {
    if (!raw || typeof raw !== 'object') {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'INVALID',
        executionMs,
        evidenceDigest: '',
        verifierId: binding.verifierId,
        verifierVersion: binding.verifierVersion,
        details: `${check.description} [INVALID: Verifier returned null or malformed output]`
      };
    }

    const validStatuses: CheckExecutionStatus[] = ['PASS', 'FAIL', 'UNPROVEN', 'INVALID'];
    if (!validStatuses.includes(raw.status)) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'INVALID',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        details: `${check.description} [INVALID: Unknown execution status '${String(raw.status)}']`
      };
    }

    // Check ID binding
    if (raw.checkId !== check.id) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'INVALID',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        details: `${check.description} [INVALID: Check ID mismatch — expected '${check.id}', got '${raw.checkId}']`
      };
    }

    // Verifier identity & authorization check
    if (
      !raw.verifierId ||
      raw.verifierId !== binding.verifierId ||
      !context.authorizedVerifierIds.has(raw.verifierId)
    ) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'INVALID',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        details: `${check.description} [INVALID: Unauthorized or mismatched verifier identity '${raw.verifierId || 'MISSING'}']`
      };
    }

    // Contradictory boolean/errors vs status check
    if (
      (typeof raw.passed === 'boolean' && raw.status === 'PASS' && raw.passed === false) ||
      (typeof raw.passed === 'boolean' && raw.status !== 'PASS' && raw.passed === true) ||
      (Array.isArray(raw.errors) && raw.errors.length > 0 && raw.status === 'PASS')
    ) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'INVALID',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        details: `${check.description} [INVALID: Contradictory verifier output (status=${raw.status}, passed=${String(raw.passed)}, errors=${raw.errors?.length ?? 0})]`
      };
    }

    // Non-PASS statuses are passed through honestly (never converted to PASS)
    if (raw.status === 'FAIL' || raw.status === 'UNPROVEN' || raw.status === 'INVALID') {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: raw.status,
        executionMs,
        evidenceDigest: raw.status === 'UNPROVEN' ? '' : (raw.evidenceDigest || ''),
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        canonicalRevision: raw.canonicalRevision,
        artifactHash: raw.artifactHash,
        provenance: raw.provenance,
        executedAtMs: raw.executedAtMs,
        details: raw.details || `${check.description} [${raw.status}]`
      };
    }

    // Strict checks required before accepting PASS:
    if (
      !binding.isProductionAuthoritative ||
      context.trustBackendStatus === 'TEST_ONLY' ||
      context.trustBackendStatus === 'UNAVAILABLE' ||
      context.isProductionAuthoritative === false
    ) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'INVALID',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        details: `${check.description} [INVALID: Non-authoritative verifier or non-production trust backend attempted to emit production PASS]`
      };
    }

    if (!raw.verifierVersion || !raw.verifierVersion.trim() || !raw.provenance || !raw.provenance.trim()) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'INVALID',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        details: `${check.description} [INVALID: Missing verifierVersion or execution provenance for PASS]`
      };
    }

    if (isUnavailableMarker(context.canonicalRevision) || isUnavailableMarker(raw.canonicalRevision)) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'UNPROVEN',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        details: `${check.description} [UNPROVEN: Missing canonical engineering revision]`
      };
    }

    if (raw.canonicalRevision !== context.canonicalRevision) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'INVALID',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        canonicalRevision: raw.canonicalRevision,
        details: `${check.description} [INVALID: Revision mismatch — expected '${context.canonicalRevision}', got '${raw.canonicalRevision}']`
      };
    }

    if (isUnavailableMarker(context.artifactHash) || isUnavailableMarker(raw.artifactHash)) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'UNPROVEN',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        details: `${check.description} [UNPROVEN: Missing artifact hash]`
      };
    }

    if (raw.artifactHash !== context.artifactHash) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'INVALID',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        artifactHash: raw.artifactHash,
        details: `${check.description} [INVALID: Artifact hash mismatch — expected '${context.artifactHash}', got '${raw.artifactHash}']`
      };
    }

    if (!raw.evidenceDigest || !raw.evidenceDigest.trim()) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'UNPROVEN',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        details: `${check.description} [UNPROVEN: Missing evidenceDigest for PASS]`
      };
    }

    if (!VALID_SHA256_DIGEST.test(raw.evidenceDigest.trim())) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'INVALID',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        details: `${check.description} [INVALID: Malformed evidenceDigest — expected SHA-256 hex digest]`
      };
    }

    if (typeof raw.executedAtMs !== 'number' || !Number.isFinite(raw.executedAtMs) || raw.executedAtMs <= 0) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'INVALID',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        details: `${check.description} [INVALID: Invalid or missing execution timestamp]`
      };
    }

    if (raw.executedAtMs > context.evaluatedAtMs + MAX_CLOCK_SKEW_MS) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'INVALID',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        executedAtMs: raw.executedAtMs,
        details: `${check.description} [INVALID: Future-dated execution timestamp]`
      };
    }

    if (context.evaluatedAtMs - raw.executedAtMs > context.maxEvidenceAgeMs) {
      return {
        id: check.id,
        name: check.name,
        category: check.category,
        severity: check.severity,
        status: 'UNPROVEN',
        executionMs,
        evidenceDigest: '',
        verifierId: raw.verifierId,
        verifierVersion: raw.verifierVersion,
        executedAtMs: raw.executedAtMs,
        details: `${check.description} [UNPROVEN: Stale evidence (age ${context.evaluatedAtMs - raw.executedAtMs}ms > max ${context.maxEvidenceAgeMs}ms)]`
      };
    }

    return {
      id: check.id,
      name: check.name,
      category: check.category,
      severity: check.severity,
      status: 'PASS',
      executionMs,
      evidenceDigest: raw.evidenceDigest.trim(),
      verifierId: raw.verifierId,
      verifierVersion: raw.verifierVersion,
      canonicalRevision: raw.canonicalRevision,
      artifactHash: raw.artifactHash,
      provenance: raw.provenance,
      executedAtMs: raw.executedAtMs,
      details: raw.details || `${check.description} [PASS]`
    };
  }

  private buildReport(
    results: CertCheckItem[],
    coverageIntegrity: Gate350CoverageIntegrity,
    context?: Gate350ExecutionContext
  ): Gate350ExecutionReport {
    const totalChecks = coverageIntegrity.registeredChecks;
    const passedChecks = results.filter(r => r.status === 'PASS').length;
    const failedChecks = results.filter(r => r.status === 'FAIL').length;
    const invalidChecks = results.filter(r => r.status === 'INVALID').length;
    const unprovenChecks = results.filter(r => r.status === 'UNPROVEN').length;

    // Canonical trust consumption enforcement (never allow omitted metadata or caller booleans to certify).
    const providedSignature = context?.cryptographicSignature?.trim() ?? '';
    const hasSignatureBytes = providedSignature.length > 0;
    let resolvedAuthStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY' = 'UNAVAILABLE';
    let resolvedProdAuth = false;
    let authorityRejected = false;
    const authorityReasons: string[] = [];

    if (context?.trustAuthority !== undefined) {
      const portCheck = validateCanonicalAuthorityPort(context.trustAuthority);
      if (!portCheck.valid) {
        authorityRejected = true;
        resolvedAuthStatus = 'UNAVAILABLE';
        resolvedProdAuth = false;
        authorityReasons.push(portCheck.reason || 'Spoofed or non-canonical trustAuthority rejected.');
      } else {
        resolvedAuthStatus = portCheck.backendStatus;
        resolvedProdAuth = portCheck.isProductionAuthoritative;
        if (context.trustBackendStatus && context.trustBackendStatus !== portCheck.backendStatus) {
          authorityRejected = true;
          authorityReasons.push(
            `Caller trustBackendStatus '${context.trustBackendStatus}' conflicts with canonical authority '${portCheck.backendStatus}'.`
          );
        }
        if (context.isProductionAuthoritative === true && !portCheck.isProductionAuthoritative) {
          authorityRejected = true;
          authorityReasons.push(
            'Caller isProductionAuthoritative=true cannot override non-authoritative canonical TrustedProducerAuthority.'
          );
        }
      }
    } else {
      // No canonical TrustedProducerAuthority port supplied: caller booleans alone CANNOT prove production authority.
      if (context?.trustBackendStatus === 'TEST_ONLY') {
        resolvedAuthStatus = 'TEST_ONLY';
      } else {
        resolvedAuthStatus = 'UNAVAILABLE';
      }
      resolvedProdAuth = false;
      if (context?.trustBackendStatus === 'PROVISIONED' || context?.isProductionAuthoritative === true) {
        authorityRejected = true;
        authorityReasons.push(
          'Caller-supplied trustBackendStatus=PROVISIONED or isProductionAuthoritative=true rejected without a branded canonical TrustedProducerAuthority.'
        );
      } else if (context?.hasValidTrustVerification === true) {
        authorityReasons.push(
          'Caller-supplied hasValidTrustVerification=true without a branded canonical TrustedProducerAuthority cannot grant production certification.'
        );
      }
    }

    const checksAllPassed =
      totalChecks > 0 &&
      coverageIntegrity.valid &&
      coverageIntegrity.complete &&
      failedChecks === 0 &&
      invalidChecks === 0 &&
      unprovenChecks === 0 &&
      passedChecks === totalChecks;

    const trustDecision = evaluateCanonicalTrustConsumption({
      integrityStatus: invalidChecks > 0 ? 'FAILED' : checksAllPassed ? 'INTACT' : 'UNPROVEN',
      signatureStatus:
        authorityRejected
          ? 'INVALID'
          : hasSignatureBytes && context?.hasValidTrustVerification === true && resolvedAuthStatus === 'PROVISIONED'
            ? 'AUTHENTIC'
            : 'UNAVAILABLE',
      hasSignatureBytes,
      producerAuthorizationStatus:
        authorityRejected
          ? 'UNAUTHORIZED'
          : resolvedAuthStatus === 'PROVISIONED' && resolvedProdAuth
            ? 'AUTHORIZED'
            : 'UNPROVEN',
      trustAuthorityStatus: resolvedAuthStatus,
      isProductionAuthoritative: resolvedProdAuth,
      engineeringValidationStatus: failedChecks > 0 ? 'FAILED' : checksAllPassed ? 'VALIDATED' : 'UNPROVEN',
      trustStatus: authorityRejected ? 'INVALID' : undefined,
      requireProductionAuthority: true
    });

    const trustContractReasons = Object.freeze([...authorityReasons, ...trustDecision.reasons]);
    const hasValidTrust =
      !authorityRejected &&
      Boolean(context?.hasValidTrustVerification) &&
      trustDecision.eligibleForProductionCertification &&
      trustDecision.isProductionAuthoritative &&
      hasSignatureBytes;

    const hasOpenCriticalRisks = (context?.openCriticalRisksCount ?? 1) > 0;
    const hasCanonicalRevision = Boolean(context && !isUnavailableMarker(context.canonicalRevision));

    const passed =
      checksAllPassed &&
      hasValidTrust &&
      !hasOpenCriticalRisks &&
      hasCanonicalRevision;

    const truthScore = totalChecks > 0 ? Math.round((passedChecks / totalChecks) * 100) : 0;

    const verdict = passed
      ? ProductionCertificationVerdict.CERTIFIED
      : ProductionCertificationVerdict.NOT_CERTIFIED;

    const maturityTier = passed
      ? CertificationMaturityLevel.LEVEL_7
      : CertificationMaturityLevel.LEVEL_0;

    const merkleRoot = computeCertDigest(results);

    const manifest: SECPProductionCertificationManifest = {
      certificationRunId: `CERT-RUN-SECP-350-${Date.now()}`,
      baselineId: 'UNVERIFIED-LOCAL-WORKSPACE',
      repositoryRevision: context?.canonicalRevision || 'UNAVAILABLE',
      gitCommitHash: 'UNAVAILABLE',
      buildId: 'UNVERIFIED',
      kernelVersion: 'UNVERIFIED',
      solverEngineVersions: {
        cfd: 'UNVERIFIED',
        fea: 'UNVERIFIED',
        cam: 'UNVERIFIED',
        gcs: 'UNVERIFIED'
      },
      timestamp: context?.evaluatedAtMs ?? Date.now(),
      maturityTier,
      verdict,
      truthScore,
      totalChecks,
      passedChecks,
      invalidChecks,
      unprovenChecks,
      evidencePackageHash: merkleRoot,
      cryptographicSignature: hasValidTrust ? providedSignature : '',
      signatureStatus: hasValidTrust && hasSignatureBytes ? 'AUTHENTIC' : authorityRejected ? 'INVALID' : 'UNAVAILABLE',
      persistenceStatus: 'UNAVAILABLE',
      evidenceBusBlockHeight: 0,
      certifiedDomainsCount: 0,
      proofCasesCompleted: 0
    };

    return {
      passed,
      totalChecks,
      passedChecks,
      failedChecks,
      invalidChecks,
      unprovenChecks,
      maturityTier,
      verdict,
      truthScore,
      coverageIntegrity,
      persistenceStatus: 'UNAVAILABLE',
      trustStatus: authorityRejected ? 'INVALID' : trustDecision.trustStatus,
      trustAuthorityStatus: resolvedAuthStatus,
      isProductionAuthoritative: false,
      trustContractReasons,
      manifest,
      results
    };
  }

  /**
   * Synchronous browser-safe Gate 350 execution.
   * No production-authoritative executors are provisioned in the browser workspace,
   * so every registered check fails closed to UNPROVEN with empty evidenceDigest.
   */
  public executeCertificationGate(): Gate350ExecutionReport {
    const results: CertCheckItem[] = this.registry.map(test => {
      const catalog = GATE350_NODE_VERIFIER_CATALOG[test.id];
      const suffix = catalog
        ? `[UNPROVEN: Verifier ${catalog.authoritySource} requires Node runtime & provisioned evidence — ${catalog.notes}]`
        : '[UNPROVEN: No executable verification check wired]';
      return {
        id: test.id,
        name: test.name,
        category: test.category,
        severity: test.severity,
        status: 'UNPROVEN',
        executionMs: 0,
        evidenceDigest: '',
        details: `${test.description} ${suffix}`
      };
    });

    const coverageIntegrity: Gate350CoverageIntegrity = {
      valid: this.registry.length > 0,
      complete: false,
      registeredChecks: this.registry.length,
      boundChecks: 0,
      executedChecks: 0,
      missingChecks: this.registry.map(r => r.id),
      duplicateCheckIds: [],
      extraCheckIds: []
    };

    return this.buildReport(results, coverageIntegrity);
  }

  /**
   * Async strict executor runner validating coverage integrity, verifier authorization,
   * provenance, canonical revision, artifact hash, evidence digest, staleness, timeouts,
   * exceptions, contradictory outputs, and open critical risks.
   */
  public async executeWithBindings(options: Gate350ExecuteWithBindingsOptions): Promise<Gate350ExecutionReport> {
    const registry = options.registryOverride ?? this.registry;
    const context = options.context;
    const defaultTimeoutMs = context.defaultTimeoutMs ?? 5_000;

    // Detect duplicate IDs in registry
    const registrySeen = new Set<string>();
    const duplicateCheckIds: string[] = [];
    for (const item of registry) {
      if (registrySeen.has(item.id)) {
        duplicateCheckIds.push(item.id);
      } else {
        registrySeen.add(item.id);
      }
    }

    // Index bindings & detect duplicate or extra bindings
    const bindingMap = new Map<string, Gate350CheckBinding>();
    const extraCheckIds: string[] = [];
    for (const binding of options.bindings) {
      if (!registrySeen.has(binding.checkId)) {
        extraCheckIds.push(binding.checkId);
        continue;
      }
      if (bindingMap.has(binding.checkId)) {
        if (!duplicateCheckIds.includes(binding.checkId)) {
          duplicateCheckIds.push(binding.checkId);
        }
        continue;
      }
      bindingMap.set(binding.checkId, binding);
    }

    const results: CertCheckItem[] = [];
    const missingChecks: string[] = [];
    let executedChecks = 0;

    for (const check of registry) {
      if (duplicateCheckIds.includes(check.id)) {
        results.push({
          id: check.id,
          name: check.name,
          category: check.category,
          severity: check.severity,
          status: 'INVALID',
          executionMs: 0,
          evidenceDigest: '',
          details: `${check.description} [INVALID: Duplicate check ID '${check.id}' detected in registry or bindings]`
        });
        continue;
      }

      const binding = bindingMap.get(check.id);
      if (!binding || typeof binding.execute !== 'function') {
        missingChecks.push(check.id);
        results.push({
          id: check.id,
          name: check.name,
          category: check.category,
          severity: check.severity,
          status: 'UNPROVEN',
          executionMs: 0,
          evidenceDigest: '',
          details: `${check.description} [UNPROVEN: No executable verifier bound for '${check.id}']`
        });
        continue;
      }

      const t0 = Date.now();
      try {
        const raw = await this.runWithTimeout(
          () => binding.execute(context),
          binding.timeoutMs ?? defaultTimeoutMs
        );
        const execMs = Math.max(0, Date.now() - t0);
        executedChecks++;
        results.push(this.evaluateVerifierOutput(check, binding, raw, context, execMs));
      } catch (err: unknown) {
        const execMs = Math.max(0, Date.now() - t0);
        const msg = err instanceof Error ? err.message : String(err);
        const isTimeout = msg.startsWith('VERIFIER_TIMEOUT:');
        if (!isTimeout) {
          executedChecks++;
        }
        results.push({
          id: check.id,
          name: check.name,
          category: check.category,
          severity: check.severity,
          status: isTimeout ? 'UNPROVEN' : 'FAIL',
          executionMs: execMs,
          evidenceDigest: '',
          verifierId: binding.verifierId,
          verifierVersion: binding.verifierVersion,
          details: `${check.description} [${isTimeout ? 'UNPROVEN' : 'FAIL'}: ${msg}]`
        });
      }
    }

    const coverageIntegrity: Gate350CoverageIntegrity = {
      valid: registry.length > 0 && duplicateCheckIds.length === 0 && extraCheckIds.length === 0,
      complete: registry.length > 0 && missingChecks.length === 0 && executedChecks === registry.length && duplicateCheckIds.length === 0,
      registeredChecks: registry.length,
      boundChecks: bindingMap.size,
      executedChecks,
      missingChecks,
      duplicateCheckIds,
      extraCheckIds
    };

    return this.buildReport(results, coverageIntegrity, context);
  }
}

