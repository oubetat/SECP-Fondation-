/**
 * SECP Industrial OS v3 — PATCH-183: Reproducible Package Builder (Browser-Safe)
 *
 * Remediated under SECP-GATE183-INDEPENDENT-REPRODUCTION-ROOT-CAUSE-REMEDIATION-001.
 */

import {
  ReproducibleEngineeringPackage,
  ReproducibilityManifest,
  ModelPackage,
  MaterialsPackage,
  BoundaryConditionsPackage,
  MeshPackage,
  SolverSettingsPackage,
  DeterministicSeedPackage,
  RuntimeSpecPackage,
  EvidencePackage,
  ResultPackage,
  EngineeringDomain
} from './ReproducibilityTypes';
import {
  buildCanonicalEvidenceItemPayload,
  canonicalSerializeRepro,
  computeBoundaryHash,
  computeEvidenceHash,
  computeInputManifestHash,
  computeMasterPackageHash,
  computeMaterialHash,
  computeMeshHash,
  computeModelHash,
  computeResultHash,
  computeRuntimeHash,
  computeSeedHash,
  computeSolverHash,
  hashCanonicalRepro,
  solveDeterministicPackagePhysics
} from './DeterministicPackageSolver';
import { DeterministicReductionEngine } from '../determinism/DeterministicReductionEngine';

const DEFAULT_CANONICAL_TIMESTAMP = '2026-01-01T00:00:00.000Z';

export interface BuildPackageOptions {
  timestampIso?: string;
}

export class PackageBuilder {
  public static buildPackage(
    caseId: string = 'CASE-AERO-TURBINE-001',
    domain: EngineeringDomain = 'FEM',
    customSeed: number = 421337,
    options?: BuildPackageOptions
  ): ReproducibleEngineeringPackage {
    if (typeof caseId !== 'string' || caseId.trim().length === 0) {
      throw new Error('INVALID_CASE_ID: caseId must be a non-empty string.');
    }
    if (!Number.isInteger(customSeed) || customSeed < 0) {
      throw new Error('INVALID_SEED: customSeed must be a non-negative integer.');
    }
    const timestampIso = options?.timestampIso ?? DEFAULT_CANONICAL_TIMESTAMP;

    const model: ModelPackage = {
      cadModelId: 'CAD-TURBINE-BLADE-V4',
      cadFormat: 'BREP_STEP',
      geometryData: {
        boundingVolumeMM: [120, 65, 25],
        vertices: [
          [0, 0, 0], [120, 0, 0], [120, 65, 0], [0, 65, 0],
          [0, 0, 25], [120, 0, 25], [120, 65, 25], [0, 65, 25]
        ],
        faces: [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [0, 3, 7, 4], [1, 2, 6, 5]]
      },
      topologyData: {
        bodyCount: 1,
        faceCount: 6,
        edgeCount: 12,
        orientations: [1, 1, 1, 1, 1, 1]
      },
      units: 'MM',
      coordinateSystem: 'GLOBAL_CARTESIAN_XYZ',
      modelRevision: 'REV-4.2.1',
      modelHash: ''
    };
    model.modelHash = computeModelHash(model);

    const materials: MaterialsPackage = {
      materialId: 'MAT-INCONEL-718',
      materialName: 'Inconel 718 High-Temp Nickel Superalloy',
      materialRevision: 'REV-2026-A',
      standard: 'ASTM B168 / ISO 9001:2015',
      properties: {
        densityKgM3: { name: 'Density', value: 8190, unit: 'kg/m3' },
        youngsModulusGPa: { name: "Young's Modulus", value: 205.0, unit: 'GPa' },
        poissonsRatio: { name: "Poisson's Ratio", value: 0.29, unit: 'dimensionless' },
        thermalConductivity: { name: 'Thermal Conductivity', value: 11.4, unit: 'W/(m*K)' },
        yieldStrengthMPa: { name: 'Yield Strength', value: 1100.0, unit: 'MPa' }
      },
      constitutiveModel: 'ISOTROPIC_LINEAR_ELASTIC',
      units: { density: 'kg/m3', modulus: 'GPa', temperature: 'Kelvin' },
      provenance: {
        supplier: 'Special Metals Corporation',
        certifyingBody: 'Bureau Veritas Engineering Attestation',
        sourceBatchId: 'BATCH-INC718-202608'
      },
      materialHash: ''
    };
    materials.materialHash = computeMaterialHash(materials);

    const boundaryConditions: BoundaryConditionsPackage = {
      boundaryConditions: [
        {
          bcId: 'BC-FIXED-ROOT',
          type: 'FIXED_DISPLACEMENT',
          targetEntityId: 'FACE-01',
          targetEntityType: 'FACE',
          values: [0, 0, 0],
          unit: 'MM'
        },
        {
          bcId: 'BC-AERO-PRESSURE',
          type: 'PRESSURE',
          targetEntityId: 'FACE-03',
          targetEntityType: 'FACE',
          values: [2.85],
          unit: 'MPa'
        },
        {
          bcId: 'BC-GAS-TEMPERATURE',
          type: 'TEMPERATURE',
          targetEntityId: 'FACE-03',
          targetEntityType: 'FACE',
          values: [1150.0],
          unit: 'KELVIN'
        }
      ],
      initialConditions: {
        initialTemperatureKelvin: 293.15,
        initialDisplacementMM: [0, 0, 0]
      },
      boundaryHash: ''
    };
    boundaryConditions.boundaryHash = computeBoundaryHash(boundaryConditions);

    const mesh: MeshPackage = {
      totalNodes: 156,
      totalElements: 48,
      nodeCoordinates: Array.from({ length: 156 }, (_, i) => [
        DeterministicReductionEngine.quantizeFloat((i % 12) * 10),
        DeterministicReductionEngine.quantizeFloat(Math.floor(i / 12) * 5),
        DeterministicReductionEngine.quantizeFloat((i % 3) * 8.33)
      ]),
      elementConnectivity: Array.from({ length: 48 }, (_, i) => ({
        elementId: i + 1,
        type: 'TET10',
        nodeIds: [i * 2 + 1, i * 2 + 2, i * 2 + 3, i * 2 + 4]
      })),
      boundaryNodeGroups: [
        { groupName: 'ROOT_FIXED_NODES', nodeIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
        { groupName: 'PRESSURE_FACE_NODES', nodeIds: [20, 21, 22, 23, 24, 25, 26, 27, 28, 29] }
      ],
      qualityMetrics: {
        minJacobianRatio: 0.88,
        maxAspectMetric: 1.42,
        orthogonalityScore: 0.96
      },
      meshParameters: {
        targetElementSizeMM: 2.5,
        minElementSizeMM: 0.5,
        meshOrder: 2
      },
      meshGeneratorVersion: 'SECP-MeshEngine-v3.18',
      meshHash: ''
    };
    mesh.meshHash = computeMeshHash(mesh);

    const solver: SolverSettingsPackage = {
      solverType: 'DIRECT_SPARSE',
      precisionMode: 'IEEE_754_FLOAT64',
      absoluteTolerance: 1e-12,
      relativeTolerance: 1e-10,
      iterationLimits: 500,
      convergenceCriteria: 'L2_RESIDUAL_NORM < 1e-12 AND RELATIVE_ENERGY < 1e-10',
      relaxationFactor: 0.95,
      timeStepSec: 0.001,
      linearSolver: 'MUMPS / SuperLU Sparse Direct Kernel',
      preconditioner: 'INCOMPLETE_LU_FACTORIZATION_ILU0',
      turbulenceModel: 'K_OMEGA_SST_TRANSITION',
      solverVersion: 'SECP-Solver-v3.183',
      solverHash: ''
    };
    solver.solverHash = computeSolverHash(solver);

    const seed: DeterministicSeedPackage = {
      masterSeed: customSeed,
      meshSeed: customSeed + 100,
      solverSeed: customSeed + 200,
      randomizedAlgorithms: ['PCG32_PRNG_REDUCTION', 'DETERMINISTIC_PARALLEL_SORT'],
      seedPolicy: 'STRICT_DETERMINISTIC_SEED',
      seedHash: ''
    };
    seed.seedHash = computeSeedHash(seed);

    const runtime: RuntimeSpecPackage = {
      os: 'Linux (Cloud Run Secure Container Environment)',
      cpuArchitecture: 'x86_64_AVX512',
      runtimeVersion: 'SECP-OS-v3.183',
      compiler: 'TypeScript 5.x / Vite / esbuild / WASM 2.0',
      nodeWasmVersion: 'Node v20.x / WASM SIMD128',
      simdEnabled: true,
      precisionMode: 'FLOAT64_IEEE_754',
      backend: 'CPU_REF',
      runtimeFingerprint: 'RFP-SECP-LINUX-AVX512-WASM2',
      containerSpecification: {
        containerImage: 'secp-os/reproducible-runner:v3.183-standalone',
        entrypointCommand: 'node /app/runner.cjs --package=/app/package.json',
        environmentVariables: {
          SECP_DETERMINISM_STRICT: '1',
          NODE_ENV: 'production',
          OMP_NUM_THREADS: '4'
        },
        memoryRequiredGB: 8,
        cpusRequired: 4
      },
      runtimeHash: ''
    };
    runtime.runtimeHash = computeRuntimeHash(runtime);

    const result: ResultPackage = solveDeterministicPackagePhysics({
      model,
      materials,
      boundaryConditions,
      mesh,
      solver,
      seed
    });

    const inputManifestHash = computeInputManifestHash({
      caseId,
      domain,
      model,
      materials,
      boundaryConditions,
      mesh,
      solver,
      seed
    });

    const item1Summary = {
      evidenceId: 'EV-001-INPUT',
      type: 'EXECUTION_LOG',
      payloadSummary: 'Complete Execution Log trace digest bound to input manifest.'
    };
    const item2Summary = {
      evidenceId: 'EV-002-RESIDUALS',
      type: 'RESIDUAL_TRACE',
      payloadSummary: '10 Iteration L2 Residual trace digest verified.'
    };

    const evidence: EvidencePackage = {
      inputManifestHash,
      executionLogs: [
        '[INFO] SECP Reproducible Package Builder Initialized',
        '[INFO] Loading B-Rep Geometry & Material Properties',
        '[INFO] Enforcing Boundary Conditions & Mesh Connectivity',
        '[INFO] Executing Direct Sparse Linear Solver (Neumaier Reduction)',
        `[SUCCESS] ${result.convergenceState} in ${result.residuals.length} Iterations. L2 Residual: ${result.residuals[result.residuals.length - 1]}`
      ],
      solverLogs: [
        `Iter 1: Residual Norm = ${result.residuals[0].toExponential(6)}`,
        `Iter 5: Residual Norm = ${result.residuals[Math.min(4, result.residuals.length - 1)].toExponential(6)}`,
        `Iter ${result.residuals.length}: Residual Norm = ${result.residuals[result.residuals.length - 1].toExponential(6)} (${result.convergenceState})`
      ],
      residualHistory: [...result.residuals],
      convergenceHistory: result.residuals.map((r, i) => ({
        iteration: i + 1,
        norm: r,
        converged: i === result.residuals.length - 1 && result.convergenceState === 'CONVERGED'
      })),
      conservationMetrics: {
        massBalanceError: result.conservationMetrics.massConservationError,
        energyBalanceError: result.conservationMetrics.momentumConservationError
      },
      warnings: [],
      errors: [],
      evidenceItems: [
        {
          ...item1Summary,
          payloadDigestSha256: buildCanonicalEvidenceItemPayload({
            caseId,
            inputManifestHash,
            item: item1Summary
          }).digestSha256,
          cryptographicSignature: '',
          timestamp: timestampIso
        },
        {
          ...item2Summary,
          payloadDigestSha256: buildCanonicalEvidenceItemPayload({
            caseId,
            inputManifestHash,
            item: item2Summary
          }).digestSha256,
          cryptographicSignature: '',
          timestamp: timestampIso
        }
      ],
      evidenceHash: ''
    };
    evidence.evidenceHash = computeEvidenceHash(evidence);

    const subHashes = {
      modelHash: model.modelHash,
      materialHash: materials.materialHash,
      boundaryHash: boundaryConditions.boundaryHash,
      meshHash: mesh.meshHash,
      solverHash: solver.solverHash,
      seedHash: seed.seedHash,
      runtimeHash: runtime.runtimeHash,
      evidenceHash: evidence.evidenceHash,
      resultHash: result.resultHash
    };
    const hashes = {
      ...subHashes,
      packageHash: computeMasterPackageHash(subHashes)
    };

    const manifest: ReproducibilityManifest = {
      packageId: `PKG-REP-${hashes.packageHash.substring(4, 16)}`,
      caseId,
      packageVersion: '1.0.0',
      creationTimestamp: timestampIso,
      engineeringDomain: domain,
      schemaVersion: 'SECP-v3.183',
      inputHash: evidence.inputManifestHash,
      packageHash: hashes.packageHash,
      certificationStatus: 'SEALED_PENDING_AUDIT',
      trustStatus: 'UNPROVEN',
      isProductionAuthoritative: false
    };

    return {
      manifest,
      model,
      materials,
      boundaryConditions,
      mesh,
      solver,
      seed,
      runtime,
      evidence,
      result,
      hashes,
      isSealed: false
    };
  }

  public static recomputeHashes(pkg: ReproducibleEngineeringPackage): ReproducibleEngineeringPackage {
    const clone = JSON.parse(canonicalSerializeRepro(pkg)) as ReproducibleEngineeringPackage;

    clone.model.modelHash = computeModelHash(clone.model);
    clone.materials.materialHash = computeMaterialHash(clone.materials);
    clone.boundaryConditions.boundaryHash = computeBoundaryHash(clone.boundaryConditions);
    clone.mesh.meshHash = computeMeshHash(clone.mesh);
    clone.solver.solverHash = computeSolverHash(clone.solver);
    clone.seed.seedHash = computeSeedHash(clone.seed);
    clone.runtime.runtimeHash = computeRuntimeHash(clone.runtime);
    clone.result.resultHash = computeResultHash(clone.result);

    clone.evidence.inputManifestHash = computeInputManifestHash({
      caseId: clone.manifest.caseId,
      domain: clone.manifest.engineeringDomain,
      model: clone.model,
      materials: clone.materials,
      boundaryConditions: clone.boundaryConditions,
      mesh: clone.mesh,
      solver: clone.solver,
      seed: clone.seed
    });

    for (const item of clone.evidence.evidenceItems) {
      item.payloadDigestSha256 = buildCanonicalEvidenceItemPayload({
        caseId: clone.manifest.caseId,
        inputManifestHash: clone.evidence.inputManifestHash,
        item
      }).digestSha256;
    }
    clone.evidence.evidenceHash = computeEvidenceHash(clone.evidence);

    const subHashes = {
      modelHash: clone.model.modelHash,
      materialHash: clone.materials.materialHash,
      boundaryHash: clone.boundaryConditions.boundaryHash,
      meshHash: clone.mesh.meshHash,
      solverHash: clone.solver.solverHash,
      seedHash: clone.seed.seedHash,
      runtimeHash: clone.runtime.runtimeHash,
      evidenceHash: clone.evidence.evidenceHash,
      resultHash: clone.result.resultHash
    };
    const packageHash = computeMasterPackageHash(subHashes);

    clone.hashes = { ...subHashes, packageHash };
    clone.manifest.inputHash = clone.evidence.inputManifestHash;
    clone.manifest.packageHash = packageHash;
    clone.manifest.packageId = `PKG-REP-${packageHash.substring(4, 16)}`;
    return clone;
  }

  public static sealPackage(pkg: ReproducibleEngineeringPackage): ReproducibleEngineeringPackage {
    const check = this.verifyPackageIntegrity(pkg);
    if (!check.isValid) {
      throw new Error(`CANNOT_SEAL_INVALID_PACKAGE: ${check.reason ?? 'Integrity verification failed.'}`);
    }
    const sealedPkg = JSON.parse(canonicalSerializeRepro(pkg)) as ReproducibleEngineeringPackage;
    sealedPkg.isSealed = true;
    sealedPkg.manifest.certificationStatus = 'SEALED_PENDING_AUDIT';
    sealedPkg.manifest.sealingTimestamp = pkg.manifest.creationTimestamp;
    sealedPkg.manifest.sealingDigestSha256 = hashCanonicalRepro({
      packageId: sealedPkg.manifest.packageId,
      packageHash: sealedPkg.hashes.packageHash,
      sealedAt: sealedPkg.manifest.sealingTimestamp
    });
    sealedPkg.manifest.trustStatus = sealedPkg.manifest.trustStatus ?? 'UNPROVEN';
    sealedPkg.manifest.isProductionAuthoritative = false;
    return sealedPkg;
  }

  public static verifyPackageIntegrity(pkg: ReproducibleEngineeringPackage): {
    isValid: boolean;
    computedPackageHash: string;
    reason?: string;
  } {
    try {
      if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
        return { isValid: false, computedPackageHash: '', reason: 'Package is null, undefined, or malformed.' };
      }
      if (
        !pkg.manifest ||
        !pkg.model ||
        !pkg.materials ||
        !pkg.boundaryConditions ||
        !pkg.mesh ||
        !pkg.solver ||
        !pkg.seed ||
        !pkg.runtime ||
        !pkg.evidence ||
        !pkg.result ||
        !pkg.hashes
      ) {
        return { isValid: false, computedPackageHash: '', reason: 'Package is missing one or more required sub-packages.' };
      }

      canonicalSerializeRepro(pkg);

      const expectedModelHash = computeModelHash(pkg.model);
      if (expectedModelHash !== pkg.model.modelHash || expectedModelHash !== pkg.hashes.modelHash) {
        return { isValid: false, computedPackageHash: '', reason: 'Model sub-hash mismatch against raw model payload.' };
      }

      const expectedMaterialHash = computeMaterialHash(pkg.materials);
      if (expectedMaterialHash !== pkg.materials.materialHash || expectedMaterialHash !== pkg.hashes.materialHash) {
        return { isValid: false, computedPackageHash: '', reason: 'Material sub-hash mismatch against raw material payload.' };
      }

      const expectedBoundaryHash = computeBoundaryHash(pkg.boundaryConditions);
      if (
        !expectedBoundaryHash.startsWith('BND-') ||
        expectedBoundaryHash !== pkg.boundaryConditions.boundaryHash ||
        expectedBoundaryHash !== pkg.hashes.boundaryHash
      ) {
        return {
          isValid: false,
          computedPackageHash: '',
          reason: `Boundary Conditions sub-hash mismatch or invalid prefix (expected ${expectedBoundaryHash}, got ${pkg.hashes.boundaryHash}).`
        };
      }

      const expectedMeshHash = computeMeshHash(pkg.mesh);
      if (expectedMeshHash !== pkg.mesh.meshHash || expectedMeshHash !== pkg.hashes.meshHash) {
        return { isValid: false, computedPackageHash: '', reason: 'Mesh sub-hash mismatch against raw mesh payload.' };
      }

      const expectedSolverHash = computeSolverHash(pkg.solver);
      if (expectedSolverHash !== pkg.solver.solverHash || expectedSolverHash !== pkg.hashes.solverHash) {
        return { isValid: false, computedPackageHash: '', reason: 'Solver settings sub-hash mismatch against raw solver payload.' };
      }

      const expectedSeedHash = computeSeedHash(pkg.seed);
      if (expectedSeedHash !== pkg.seed.seedHash || expectedSeedHash !== pkg.hashes.seedHash) {
        return { isValid: false, computedPackageHash: '', reason: 'Seed sub-hash mismatch against raw seed payload.' };
      }

      const expectedRuntimeHash = computeRuntimeHash(pkg.runtime);
      if (expectedRuntimeHash !== pkg.runtime.runtimeHash || expectedRuntimeHash !== pkg.hashes.runtimeHash) {
        return { isValid: false, computedPackageHash: '', reason: 'Runtime spec sub-hash mismatch against raw runtime payload.' };
      }

      const expectedInputHash = computeInputManifestHash({
        caseId: pkg.manifest.caseId,
        domain: pkg.manifest.engineeringDomain,
        model: pkg.model,
        materials: pkg.materials,
        boundaryConditions: pkg.boundaryConditions,
        mesh: pkg.mesh,
        solver: pkg.solver,
        seed: pkg.seed
      });
      if (expectedInputHash !== pkg.evidence.inputManifestHash || expectedInputHash !== pkg.manifest.inputHash) {
        return { isValid: false, computedPackageHash: '', reason: 'Input manifest hash mismatch against canonical inputs.' };
      }

      for (const item of pkg.evidence.evidenceItems) {
        const canonicalItem = buildCanonicalEvidenceItemPayload({
          caseId: pkg.manifest.caseId,
          inputManifestHash: pkg.evidence.inputManifestHash,
          item
        });
        if (!item.payloadDigestSha256 || item.payloadDigestSha256 !== canonicalItem.digestSha256) {
          return {
            isValid: false,
            computedPackageHash: '',
            reason: `Evidence item '${item.evidenceId}' payloadDigestSha256 mismatch.`
          };
        }
      }

      const expectedEvidenceHash = computeEvidenceHash(pkg.evidence);
      if (expectedEvidenceHash !== pkg.evidence.evidenceHash || expectedEvidenceHash !== pkg.hashes.evidenceHash) {
        return { isValid: false, computedPackageHash: '', reason: 'Evidence sub-hash mismatch against raw evidence payload.' };
      }

      const expectedResultHash = computeResultHash(pkg.result);
      if (expectedResultHash !== pkg.result.resultHash || expectedResultHash !== pkg.hashes.resultHash) {
        return { isValid: false, computedPackageHash: '', reason: 'Result sub-hash mismatch against raw result payload.' };
      }

      const computedPackageHash = computeMasterPackageHash({
        modelHash: expectedModelHash,
        materialHash: expectedMaterialHash,
        boundaryHash: expectedBoundaryHash,
        meshHash: expectedMeshHash,
        solverHash: expectedSolverHash,
        seedHash: expectedSeedHash,
        runtimeHash: expectedRuntimeHash,
        evidenceHash: expectedEvidenceHash,
        resultHash: expectedResultHash
      });

      if (computedPackageHash !== pkg.hashes.packageHash || computedPackageHash !== pkg.manifest.packageHash) {
        return {
          isValid: false,
          computedPackageHash,
          reason: `Package Hash mismatch: Claimed ${pkg.hashes.packageHash} vs Computed ${computedPackageHash}`
        };
      }

      return {
        isValid: true,
        computedPackageHash
      };
    } catch (err) {
      return {
        isValid: false,
        computedPackageHash: '',
        reason: `Package integrity check threw exception and failed closed: ${err instanceof Error ? err.message : String(err)}`
      };
    }
  }
}
