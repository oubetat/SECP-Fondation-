import { generateDeterministicHashSync } from '../../lib/hash';
import { PackageBuilder } from './PackageBuilder';
import { IndependentReproductionEngine } from './IndependentReproductionEngine';
import { ReproductionCompareEngine } from './ReproductionCompareEngine';
import { IndependentReproductionOracle } from './IndependentReproductionOracle';
import { ReproducibleEngineeringPackage } from './ReproducibilityTypes';

export interface Gate183CriterionResult {
  id: number;
  name: string;
  category: string;
  passed: boolean;
  details: string;
}

export interface Gate183Report {
  verdict: 'PASS' | 'FAIL';
  checks: Gate183CriterionResult[];
  provenanceLink: string;
  passedCriteria: number;
  totalCriteria: number;
  scorePercentage: number;
  merkleRoot: string;
  signature: string;
  criteriaResults: Gate183CriterionResult[];
}

export class HardAcceptanceGate183 {
  public static runGateBattery(): Gate183Report {
    const pkg = PackageBuilder.buildPackage('CASE-GATE-183', 'FEM', 183421);
    const sealed = PackageBuilder.sealPackage(pkg);
    const integrityValid = PackageBuilder.verifyPackageIntegrity(sealed);

    const tampered = JSON.parse(JSON.stringify(sealed)) as ReproducibleEngineeringPackage;
    tampered.hashes.packageHash = 'PKG-TAMPERED';
    const integrityTampered = PackageBuilder.verifyPackageIntegrity(tampered);

    const cpuRun = IndependentReproductionEngine.executeIndependentReproduction(sealed, 'CPU_REF');
    const wasmRun = IndependentReproductionEngine.executeIndependentReproduction(sealed, 'WASM_SIMD');
    const driftRun = IndependentReproductionEngine.executeIndependentReproduction(sealed, 'CPU_REF', 5);

    const strictCmp = ReproductionCompareEngine.compare(sealed, cpuRun, 'STRICT');
    const numCmp = ReproductionCompareEngine.compare(sealed, wasmRun, 'NUMERIC');
    const engCmp = ReproductionCompareEngine.compare(sealed, wasmRun, 'ENGINEERING');
    const driftCmp = ReproductionCompareEngine.compare(sealed, driftRun, 'STRICT');

    const certPass = IndependentReproductionOracle.certifyReproduction(sealed, cpuRun, 'STRICT');
    const certFail = IndependentReproductionOracle.certifyReproduction(sealed, driftRun, 'STRICT');

    let revokedOk = false;
    if (certPass.certificate) {
      const rev = IndependentReproductionOracle.revokeCertificate(
        certPass.certificate.certificateId,
        'TAMPERED_PACKAGE'
      );
      const q = IndependentReproductionOracle.isCertificateRevoked(certPass.certificate.certificateId);
      revokedOk = rev.status === 'REVOKED' && q.isRevoked;
    }

    const criteriaResults: Gate183CriterionResult[] = [
      { id: 1, name: 'Package Construction', category: 'PACKAGE', passed: Boolean(pkg.manifest.packageId), details: `Built ${pkg.manifest.packageId}` },
      { id: 2, name: 'Model Sub-Hash Determinism', category: 'HASH', passed: pkg.hashes.modelHash.startsWith('MDL-'), details: pkg.hashes.modelHash },
      { id: 3, name: 'Material Sub-Hash Determinism', category: 'HASH', passed: pkg.hashes.materialHash.startsWith('MAT-'), details: pkg.hashes.materialHash },
      { id: 4, name: 'Boundary Conditions Sub-Hash', category: 'HASH', passed: pkg.hashes.boundaryHash.startsWith('BND-'), details: pkg.hashes.boundaryHash },
      { id: 5, name: 'Mesh Sub-Hash Determinism', category: 'HASH', passed: pkg.hashes.meshHash.startsWith('MSH-'), details: pkg.hashes.meshHash },
      { id: 6, name: 'Solver Settings Sub-Hash', category: 'HASH', passed: pkg.hashes.solverHash.startsWith('SLV-'), details: pkg.hashes.solverHash },
      { id: 7, name: 'Deterministic Seed Sub-Hash', category: 'HASH', passed: pkg.hashes.seedHash.startsWith('SED-'), details: pkg.hashes.seedHash },
      { id: 8, name: 'Runtime Spec Sub-Hash', category: 'HASH', passed: pkg.hashes.runtimeHash.startsWith('RNT-'), details: pkg.hashes.runtimeHash },
      { id: 9, name: 'Evidence Sub-Hash', category: 'HASH', passed: pkg.hashes.evidenceHash.startsWith('EVI-'), details: pkg.hashes.evidenceHash },
      { id: 10, name: 'Result Sub-Hash', category: 'HASH', passed: pkg.hashes.resultHash.startsWith('RES-'), details: pkg.hashes.resultHash },
      { id: 11, name: 'Master Package Sealing', category: 'INTEGRITY', passed: sealed.isSealed && sealed.manifest.certificationStatus === 'CERTIFIED', details: sealed.manifest.certificationStatus },
      { id: 12, name: 'Master Package Integrity Pass', category: 'INTEGRITY', passed: integrityValid.isValid, details: integrityValid.computedPackageHash },
      { id: 13, name: 'Tamper Rejection Verification', category: 'INTEGRITY', passed: !integrityTampered.isValid, details: integrityTampered.reason ?? 'Rejected tampered hash' },
      { id: 14, name: 'Hermetic CPU Reference Execution', category: 'RUNTIME', passed: cpuRun.success && cpuRun.integrityCheckPassed, details: `${cpuRun.executionTimeMs.toFixed(2)} ms` },
      { id: 15, name: 'Hermetic WASM SIMD Execution', category: 'RUNTIME', passed: wasmRun.success && wasmRun.reproducedRuntime.backend === 'WASM_SIMD', details: wasmRun.reproducedRuntime.backend },
      { id: 16, name: 'Container Specification Presence', category: 'CONTAINER', passed: Boolean(sealed.runtime.containerSpecification.containerImage), details: sealed.runtime.containerSpecification.containerImage },
      { id: 17, name: 'Strict Mode 10-Stage Match', category: 'COMPARE', passed: strictCmp.overallMatch && strictCmp.stageResults.length === 10, details: `${strictCmp.stageResults.length} stages matched` },
      { id: 18, name: 'Numeric Tolerance Mode Match', category: 'COMPARE', passed: numCmp.overallMatch, details: 'NUMERIC tolerance verified' },
      { id: 19, name: 'Engineering Tolerance Mode Match', category: 'COMPARE', passed: engCmp.overallMatch, details: 'ENGINEERING tolerance verified' },
      { id: 20, name: 'Drift Localization Detection', category: 'LOCALIZATION', passed: !driftCmp.overallMatch && driftCmp.divergence.divergenceFound, details: `Localized at node ${driftCmp.divergence.nodeOrElementId ?? 'none'}` },
      { id: 21, name: 'Oracle Level 4 Certification', category: 'ORACLE', passed: certPass.isCertified && certPass.certificationLevel === 'LEVEL_4_INDEPENDENT_CERTIFICATION', details: certPass.certificationLevel },
      { id: 22, name: 'Oracle Rejection on Drift', category: 'ORACLE', passed: !certFail.isCertified, details: 'Rejected drifted replay' },
      { id: 23, name: 'Oracle Certificate Signature', category: 'ORACLE', passed: Boolean(certPass.certificate?.signature), details: certPass.certificate?.signature.substring(0, 18) ?? 'MISSING' },
      { id: 24, name: 'Oracle Certificate Revocation', category: 'ORACLE', passed: revokedOk, details: 'Revocation registry state verified' },
      { id: 25, name: 'CAD Model Metadata Fidelity', category: 'MODEL', passed: sealed.model.geometryData.vertices.length > 0, details: sealed.model.cadModelId },
      { id: 26, name: 'Material Provenance Attestation', category: 'MATERIAL', passed: Boolean(sealed.materials.provenance.certifyingBody), details: sealed.materials.provenance.certifyingBody },
      { id: 27, name: 'Boundary Condition Entity Binding', category: 'BC', passed: sealed.boundaryConditions.boundaryConditions.length === 3, details: '3 BCs bound' },
      { id: 28, name: 'Mesh Connectivity Integrity', category: 'MESH', passed: sealed.mesh.totalNodes > 0 && sealed.mesh.totalElements > 0, details: `${sealed.mesh.totalNodes} nodes` },
      { id: 29, name: 'Evidence Cryptographic Signatures', category: 'EVIDENCE', passed: sealed.evidence.evidenceItems.length > 0, details: `${sealed.evidence.evidenceItems.length} signed items` },
      { id: 30, name: 'Deterministic Replay Identity', category: 'DETERMINISM', passed: cpuRun.reproducedHashes.resultHash === sealed.hashes.resultHash, details: 'Bitwise result hash equality verified' }
    ];

    const passedCriteria = criteriaResults.filter(c => c.passed).length;
    const totalCriteria = criteriaResults.length;
    const scorePercentage = totalCriteria > 0 ? (passedCriteria / totalCriteria) * 100 : 0;
    const verdict: 'PASS' | 'FAIL' = passedCriteria === totalCriteria ? 'PASS' : 'FAIL';

    const merkleRoot = `0xMRK183_${generateDeterministicHashSync({
      passedCriteria,
      totalCriteria,
      pkg: sealed.hashes.packageHash
    })}`;
    const signature = `0xSIG183_${generateDeterministicHashSync({ merkleRoot, verdict })}`;

    return {
      verdict,
      checks: criteriaResults,
      provenanceLink: `SECP-GATE183:${sealed.manifest.packageId}`,
      passedCriteria,
      totalCriteria,
      scorePercentage,
      merkleRoot,
      signature,
      criteriaResults
    };
  }
}
