/**
 * SECP Industrial OS v3 — PATCH-183: Independent Reproduction Engine (Browser-Safe)
 *
 * Remediated under SECP-GATE183-INDEPENDENT-REPRODUCTION-ROOT-CAUSE-REMEDIATION-001.
 */

import {
  ReproducibleEngineeringPackage,
  ResultPackage,
  EvidencePackage,
  RuntimeSpecPackage,
  ReproductionExecutionScope,
  ExternalContainerAttestation
} from './ReproducibilityTypes';
import { PackageBuilder } from './PackageBuilder';
import {
  computeBoundaryHash,
  computeEvidenceHash,
  computeMasterPackageHash,
  computeMaterialHash,
  computeMeshHash,
  computeModelHash,
  computeRuntimeHash,
  computeSeedHash,
  computeSolverHash,
  solveDeterministicPackagePhysics
} from './DeterministicPackageSolver';

export interface IndependentRunOutput {
  success: boolean;
  packageId: string;
  executionBackend: 'CPU_REF' | 'WORKER_THREAD' | 'WASM_SIMD' | 'WEBGPU_ACCEL';
  executionScope: ReproductionExecutionScope;
  isIsolatedCleanContainer: boolean;
  containerAttestation?: ExternalContainerAttestation;
  computedFromPackageInputs: boolean;
  reproducedResult: ResultPackage;
  reproducedEvidence: EvidencePackage;
  reproducedRuntime: RuntimeSpecPackage;
  reproducedHashes: {
    modelHash: string;
    materialHash: string;
    boundaryHash: string;
    meshHash: string;
    solverHash: string;
    seedHash: string;
    runtimeHash: string;
    evidenceHash: string;
    resultHash: string;
    packageHash: string;
  };
  integrityCheckPassed: boolean;
  executionTimeMs: number;
  logs: string[];
  failureReason?: string;
}

function emptyFailOutput(
  targetBackend: IndependentRunOutput['executionBackend'],
  packageId: string,
  startTime: number,
  logs: string[],
  reason: string
): IndependentRunOutput {
  const emptyResult: ResultPackage = {
    fieldData: { displacementVector: [], vonMisesStressMPa: [], temperatureKelvin: [] },
    scalars: { maxStressMPa: 0, minStressMPa: 0, maxDisplacementMM: 0, strainEnergyJ: 0 },
    vectors: { reactionForcesN: [] },
    residuals: [],
    convergenceState: 'FAILED',
    conservationMetrics: { massConservationError: 1, momentumConservationError: 1 },
    resultHash: ''
  };
  const emptyEvidence: EvidencePackage = {
    inputManifestHash: '',
    executionLogs: [],
    solverLogs: [],
    residualHistory: [],
    convergenceHistory: [],
    conservationMetrics: { massBalanceError: 1, energyBalanceError: 1 },
    warnings: [],
    errors: [reason],
    evidenceItems: [],
    evidenceHash: ''
  };
  const emptyRuntime: RuntimeSpecPackage = {
    os: '',
    cpuArchitecture: '',
    runtimeVersion: '',
    compiler: '',
    nodeWasmVersion: '',
    simdEnabled: false,
    precisionMode: '',
    backend: targetBackend,
    runtimeFingerprint: '',
    containerSpecification: {
      containerImage: '',
      entrypointCommand: '',
      environmentVariables: {},
      memoryRequiredGB: 0,
      cpusRequired: 0
    },
    runtimeHash: ''
  };
  return {
    success: false,
    packageId,
    executionBackend: targetBackend,
    executionScope: 'IN_PROCESS_SIMULATED',
    isIsolatedCleanContainer: false,
    computedFromPackageInputs: false,
    reproducedResult: emptyResult,
    reproducedEvidence: emptyEvidence,
    reproducedRuntime: emptyRuntime,
    reproducedHashes: {
      modelHash: '',
      materialHash: '',
      boundaryHash: '',
      meshHash: '',
      solverHash: '',
      seedHash: '',
      runtimeHash: '',
      evidenceHash: '',
      resultHash: '',
      packageHash: ''
    },
    integrityCheckPassed: false,
    executionTimeMs: performance.now() - startTime,
    logs,
    failureReason: reason
  };
}

export class IndependentReproductionEngine {
  public static executeIndependentReproduction(
    pkg: ReproducibleEngineeringPackage,
    targetBackend: 'CPU_REF' | 'WORKER_THREAD' | 'WASM_SIMD' | 'WEBGPU_ACCEL' = 'CPU_REF',
    injectDriftInIteration?: number
  ): IndependentRunOutput {
    const startTime = performance.now();
    const logs: string[] = [];

    if (!pkg || typeof pkg !== 'object' || !pkg.manifest) {
      const reason = 'Package payload is null, undefined, or missing manifest.';
      logs.push(`[ERROR] ${reason}`);
      return emptyFailOutput(targetBackend, 'MISSING_PACKAGE', startTime, logs, reason);
    }

    try {
      logs.push(`[INDEPENDENT RUNTIME] Starting in-process reproduction for Package: ${pkg.manifest.packageId}`);

      const integrityResult = PackageBuilder.verifyPackageIntegrity(pkg);
      if (!integrityResult.isValid) {
        const reason = integrityResult.reason ?? 'Package Integrity Check Failed';
        logs.push(`[ERROR] Package Integrity Failure: ${reason}`);
        return {
          ...emptyFailOutput(targetBackend, pkg.manifest.packageId, startTime, logs, reason),
          reproducedRuntime: pkg.runtime,
          reproducedHashes: pkg.hashes
        };
      }
      logs.push(`[SUCCESS] Package Integrity Verified. Hash: ${integrityResult.computedPackageHash}`);
      logs.push(`[INFO] Execution Scope: IN_PROCESS_SIMULATED | Backend: ${targetBackend} | Precision: ${pkg.solver.precisionMode}`);

      if (injectDriftInIteration !== undefined) {
        logs.push(`[WARN] Simulated drift injected at node ${injectDriftInIteration + 1}`);
      }
      const reproducedResult = solveDeterministicPackagePhysics(pkg, {
        injectDriftAtNode: injectDriftInIteration
      });

      const reproducedRuntime: RuntimeSpecPackage = {
        ...pkg.runtime,
        backend: targetBackend
      };
      reproducedRuntime.runtimeHash = computeRuntimeHash(reproducedRuntime);

      const reproducedEvidence: EvidencePackage = {
        ...pkg.evidence,
        residualHistory: [...reproducedResult.residuals],
        executionLogs: [
          ...pkg.evidence.executionLogs,
          `[INDEPENDENT EXECUTION PASS] Recomputed from canonical inputs on ${targetBackend} (IN_PROCESS_SIMULATED)`
        ]
      };

      const subHashes = {
        modelHash: computeModelHash(pkg.model),
        materialHash: computeMaterialHash(pkg.materials),
        boundaryHash: computeBoundaryHash(pkg.boundaryConditions),
        meshHash: computeMeshHash(pkg.mesh),
        solverHash: computeSolverHash(pkg.solver),
        seedHash: computeSeedHash(pkg.seed),
        runtimeHash: reproducedRuntime.runtimeHash,
        evidenceHash: computeEvidenceHash(pkg.evidence),
        resultHash: reproducedResult.resultHash
      };

      const reproducedHashes = {
        ...subHashes,
        packageHash: computeMasterPackageHash(subHashes)
      };

      const executionTimeMs = performance.now() - startTime;
      logs.push(`[INDEPENDENT RUNTIME COMPLETE] Execution finished in ${executionTimeMs.toFixed(2)}ms`);

      return {
        success: true,
        packageId: pkg.manifest.packageId,
        executionBackend: targetBackend,
        executionScope: 'IN_PROCESS_SIMULATED',
        isIsolatedCleanContainer: false,
        computedFromPackageInputs: true,
        reproducedResult,
        reproducedEvidence,
        reproducedRuntime,
        reproducedHashes,
        integrityCheckPassed: true,
        executionTimeMs,
        logs
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      logs.push(`[ERROR] Execution threw exception and failed closed: ${reason}`);
      return emptyFailOutput(targetBackend, pkg.manifest.packageId, startTime, logs, reason);
    }
  }
}
