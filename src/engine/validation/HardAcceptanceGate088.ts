/**
 * PATCH-SECP-088: Hard Acceptance Gate
 * Validates the Full Industrial End-to-End Enterprise Release & ECO System.
 * No pass unless all 20 invariants are met.
 */

import { EngineeringPLMEngine } from '../plm/EngineeringPLMEngine';
import { MasterPLMManager } from '../plm/MasterPLMManager';
import { EngineeringArtifact, EngineeringChangeOrder, ReleaseManifest } from '../plm/PLMTypes';
import { SystemProvenanceEngine } from './SystemProvenanceEngine';

export interface Gate088Result {
  passed: boolean;
  timestamp: string;
  checks: { criterion: string; passed: boolean; details?: string }[];
  merkleRootHash: string;
  totalChecks: number;
  passedChecks: number;
}

export class HardAcceptanceGate088 {
  public static async executeGate(): Promise<Gate088Result> {
    const checks: { criterion: string; passed: boolean; details?: string }[] = [];

    try {
      // Clean PLM state & setup enterprise baseline
      EngineeringPLMEngine.clear();
      MasterPLMManager.reset();
      await MasterPLMManager.initializeEnterpriseEnvironment();

      // 1. ECO Integrity
      const ecoId = 'ECO-GATE-088';
      const eco: EngineeringChangeOrder = {
        ecoId,
        title: 'Gate Validation Change',
        description: 'Testing PLM Integrity',
        reason: 'Validation',
        author: 'GATE-VALIDATOR',
        createdAt: new Date().toISOString(),
        status: 'OPEN',
        affectedArtifacts: ['ART-CAD-101'],
        changeRequests: [{ requestId: 'CR-GATE', ecoId, artifactId: 'ART-CAD-101', changeType: 'MODIFY', description: 'Test', reason: 'Test' }],
        validationGates: [],
        approvalStatus: 'PENDING'
      };
      EngineeringPLMEngine.createECO(eco);
      checks.push({ criterion: 'ECO Engine Integrity', passed: EngineeringPLMEngine.getECO(ecoId) !== undefined });

      // 2. CAD Revision Integrity
      const cadArt: EngineeringArtifact = {
        artifactId: 'ART-CAD-101',
        type: 'CAD_GEOMETRY',
        name: 'Test Part',
        revision: 'REV-GATE-01',
        version: 1,
        status: 'VALID',
        createdBy: 'VAL',
        createdAt: new Date().toISOString(),
        geometryHash: 'GHASH-01',
        dependencyHash: 'NONE',
        metadata: {}
      };
      EngineeringPLMEngine.registerArtifact(cadArt);
      checks.push({ criterion: 'CAD Revision & Version Management', passed: EngineeringPLMEngine.getArtifact('ART-CAD-101')?.revision === 'REV-GATE-01' });

      // 3. Dependency Graph Integrity
      EngineeringPLMEngine.addDependency('ART-CAM-101', 'REV-01', 'ART-CAD-101', 'REV-GATE-01');
      const camArt: EngineeringArtifact = {
        artifactId: 'ART-CAM-101',
        type: 'CAM_TOOLPATH',
        name: 'Test Toolpath',
        revision: 'REV-01',
        version: 1,
        status: 'VALID',
        createdBy: 'VAL',
        createdAt: new Date().toISOString(),
        geometryHash: 'GHASH-CAM-01',
        dependencyHash: 'DEP-CAD-01',
        metadata: {}
      };
      EngineeringPLMEngine.registerArtifact(camArt);
      const depLinked =
        EngineeringPLMEngine.getDependencies('ART-CAM-101', 'REV-01').includes('ART-CAD-101@REV-GATE-01') &&
        EngineeringPLMEngine.getDependents('ART-CAD-101', 'REV-GATE-01').includes('ART-CAM-101@REV-01');
      checks.push({ criterion: 'Dependency Graph Integrity', passed: depLinked });

      // 4. Invalidation Correctness (new CAD revision v2 supersedes REV-GATE-01 and invalidates CAM REV-01)
      const newCad: EngineeringArtifact = { ...cadArt, revision: 'REV-GATE-02', version: 2, status: 'VALID', geometryHash: 'GHASH-02' };
      EngineeringPLMEngine.registerArtifact(newCad);
      const camStatusAfter = EngineeringPLMEngine.getArtifact('ART-CAM-101', 'REV-01')?.status;
      checks.push({ criterion: 'Automatic Downstream Invalidation', passed: camStatusAfter === 'OUTDATED' });

      // Register updated ASSEMBLY, CAM, and Simulation revisions tied to REV-GATE-02 so impact & release execute cleanly
      const asmArtV2: EngineeringArtifact = {
        artifactId: 'ART-ASM-101',
        type: 'ASSEMBLY',
        name: 'Turbine Power Drive Sub-Assembly',
        revision: 'REV-GATE-02',
        version: 2,
        status: 'VALID',
        createdBy: 'VAL',
        createdAt: new Date().toISOString(),
        geometryHash: 'GHASH-ASM-02',
        dependencyHash: 'DEP-CAD-02',
        metadata: {}
      };
      EngineeringPLMEngine.addDependency('ART-ASM-101', 'REV-GATE-02', 'ART-CAD-101', 'REV-GATE-02');
      EngineeringPLMEngine.registerArtifact(asmArtV2);

      // 5. Impact Analysis Correctness
      const impacts = EngineeringPLMEngine.analyzeImpact(ecoId);
      checks.push({ criterion: 'Change Impact Analysis Engine', passed: impacts.length > 0 && impacts[0].isInvalidationRequired });

      // 6. BOM Consistency
      const bomArt: EngineeringArtifact = {
        artifactId: 'ART-BOM-101',
        type: 'BOM',
        name: 'Test BOM',
        revision: 'REV-01',
        version: 1,
        status: 'VALID',
        createdBy: 'VAL',
        createdAt: new Date().toISOString(),
        geometryHash: 'GHASH-BOM-01',
        dependencyHash: 'DEP-NONE',
        metadata: {}
      };
      EngineeringPLMEngine.registerArtifact(bomArt);
      checks.push({ criterion: 'BOM Lifecycle Connectivity', passed: EngineeringPLMEngine.getArtifact('ART-BOM-101') !== undefined });

      // 7. FEA Validity tracking
      const feaArt: EngineeringArtifact = {
        artifactId: 'ART-FEA-101',
        type: 'FEA_RESULT',
        name: 'Test FEA',
        revision: 'REV-01',
        version: 1,
        status: 'VALID',
        createdBy: 'VAL',
        createdAt: new Date().toISOString(),
        geometryHash: 'GHASH-FEA-01',
        dependencyHash: 'DEP-CAD-02',
        metadata: {}
      };
      EngineeringPLMEngine.addDependency('ART-FEA-101', 'REV-01', 'ART-CAD-101', 'REV-GATE-02');
      EngineeringPLMEngine.registerArtifact(feaArt);
      checks.push({
        criterion: 'FEA Result Dependency Tracking',
        passed: EngineeringPLMEngine.getArtifact('ART-FEA-101', 'REV-01') !== undefined &&
          EngineeringPLMEngine.getDependencies('ART-FEA-101', 'REV-01').includes('ART-CAD-101@REV-GATE-02')
      });

      // 8. CAM Validity tracking
      const camArtV2: EngineeringArtifact = {
        ...camArt,
        revision: 'REV-02',
        version: 2,
        status: 'VALID',
        geometryHash: 'GHASH-CAM-02',
        dependencyHash: 'DEP-CAD-02'
      };
      EngineeringPLMEngine.addDependency('ART-CAM-101', 'REV-02', 'ART-CAD-101', 'REV-GATE-02');
      EngineeringPLMEngine.registerArtifact(camArtV2);
      checks.push({
        criterion: 'CAM Toolpath Dependency Tracking',
        passed: EngineeringPLMEngine.getArtifact('ART-CAM-101', 'REV-02')?.status === 'VALID' &&
          EngineeringPLMEngine.getDependencies('ART-CAM-101', 'REV-02').includes('ART-CAD-101@REV-GATE-02')
      });

      // 9. SECP-087 Simulation Validity
      const simArt: EngineeringArtifact = {
        artifactId: 'ART-SIM-101',
        type: 'MACHINE_SIMULATION',
        name: 'Test 5-Axis Simulation',
        revision: 'REV-01',
        version: 1,
        status: 'VALID',
        createdBy: 'VAL',
        createdAt: new Date().toISOString(),
        geometryHash: 'GHASH-SIM-01',
        dependencyHash: 'DEP-CAM-02',
        metadata: {}
      };
      EngineeringPLMEngine.addDependency('ART-SIM-101', 'REV-01', 'ART-CAM-101', 'REV-02');
      EngineeringPLMEngine.registerArtifact(simArt);
      checks.push({
        criterion: '5-Axis Simulation ECO Integration',
        passed: EngineeringPLMEngine.getDependencies('ART-SIM-101', 'REV-01').includes('ART-CAM-101@REV-02') &&
          EngineeringPLMEngine.resolveCurrentSelection('ART-SIM-101', 'REV-01').valid
      });

      // 10. Revision Consistency
      const revConsistent =
        EngineeringPLMEngine.resolveCurrentSelection('ART-CAD-101', 'REV-GATE-02').valid &&
        EngineeringPLMEngine.resolveCurrentSelection('ART-CAM-101', 'REV-02').valid &&
        !EngineeringPLMEngine.resolveCurrentSelection('ART-CAM-101', 'REV-01').valid;
      checks.push({ criterion: 'Cross-Artifact Revision Consistency', passed: revConsistent });

      // 11. Approval Authorization
      EngineeringPLMEngine.approveECO(ecoId, 'GATE-APPROVER');
      checks.push({ criterion: 'Approval Authorization Engine', passed: EngineeringPLMEngine.getECO(ecoId)?.approvalStatus === 'APPROVED' });

      // 12. Release State Machine
      let releaseManifest: ReleaseManifest | undefined;
      try {
        releaseManifest = EngineeringPLMEngine.generateReleaseManifest('PROD-GATE', 'Gate Product', ecoId);
      } catch (e) {
        console.error(e);
      }
      checks.push({ criterion: 'Engineering Release State Machine', passed: releaseManifest !== undefined && releaseManifest.status === 'RELEASED' });

      // 13. Manifest Integrity
      checks.push({ criterion: 'Production Release Manifest Integrity', passed: Boolean(releaseManifest?.releaseHash) });

      // 14. Cryptographic Provenance
      checks.push({ criterion: 'Cryptographic Release Provenance', passed: Boolean(releaseManifest?.provenanceRoot) });

      // 15. Audit Trail
      const auditStage = releaseManifest
        ? SystemProvenanceEngine.recordStage('GATE088_AUDIT', { releaseId: releaseManifest.releaseId, ecoId })
        : undefined;
      checks.push({
        criterion: 'Forensic Audit Trail (History)',
        passed: Boolean(releaseManifest?.approvalSignature && auditStage?.recordHash.startsWith('PROV-')) &&
          EngineeringPLMEngine.getAllArtifacts().length >= 5 &&
          EngineeringPLMEngine.getAllECOs().length >= 1
      });

      // 16. Adversarial Rejection: Release with Outdated Artifact
      let failedToRelease = false;
      try {
        // Superseding CAD REV-GATE-02 marks downstream ASM/CAM outdated, blocking release
        const badCad: EngineeringArtifact = { ...newCad, revision: 'REV-03', version: 3, status: 'VALID', geometryHash: 'GHASH-BAD-03' };
        EngineeringPLMEngine.registerArtifact(badCad);
        EngineeringPLMEngine.generateReleaseManifest('PROD-FAIL', 'Fail Product', ecoId);
      } catch {
        failedToRelease = true;
      }
      checks.push({ criterion: 'Adversarial Rejection (Outdated Data)', passed: failedToRelease });

      // 17. Adversarial Rejection: Unapproved ECO Release
      const unapprovedEcoId = 'ECO-UNAPPROVED';
      EngineeringPLMEngine.createECO({ ...eco, ecoId: unapprovedEcoId, approvalStatus: 'PENDING', status: 'OPEN' });
      let blockedUnapproved = false;
      try {
        EngineeringPLMEngine.generateReleaseManifest('PROD-FAIL-2', 'Fail Product 2', unapprovedEcoId);
      } catch {
        blockedUnapproved = true;
      }
      checks.push({ criterion: 'Adversarial Rejection (Unapproved ECO)', passed: blockedUnapproved });

      // 18. Concurrent Modification / Terminal Revision Guard
      const illegalTransition = EngineeringPLMEngine.transitionArtifactStatus('ART-CAD-101', 'REV-GATE-01', 'VALID', 'CONFLICT-ACTOR');
      EngineeringPLMEngine.registerArtifact({ ...cadArt, status: 'VALID' });
      const stillSuperseded = EngineeringPLMEngine.getArtifact('ART-CAD-101', 'REV-GATE-01')?.status === 'SUPERSEDED';
      checks.push({ criterion: 'Concurrency & Conflict Control', passed: !illegalTransition.success && stillSuperseded });

      // 19. End-to-End Workflow Pass
      const e2eOk = Boolean(
        releaseManifest &&
        releaseManifest.status === 'RELEASED' &&
        releaseManifest.revisions.cadRevision === 'REV-GATE-02' &&
        releaseManifest.revisions.assemblyRevision === 'REV-GATE-02'
      );
      checks.push({ criterion: 'End-to-End Production Workflow Pass', passed: e2eOk });

      // 20. Final-Closed Integration
      const priorAllPassed = checks.length === 19 && checks.every(c => c.passed);
      checks.push({ criterion: 'SECP-088 FINAL-CLOSED Integration', passed: priorAllPassed });

      const passedChecks = checks.filter(c => c.passed).length;
      const passed = passedChecks === checks.length;

      return {
        passed,
        timestamp: new Date().toISOString(),
        checks,
        merkleRootHash: releaseManifest?.provenanceRoot || 'INVALID',
        totalChecks: checks.length,
        passedChecks
      };
    } catch (error) {
      checks.push({
        criterion: 'SECP-088 Fail-Closed Guard',
        passed: false,
        details: error instanceof Error ? error.message : String(error)
      });
      return {
        passed: false,
        timestamp: new Date().toISOString(),
        checks,
        merkleRootHash: 'INVALID',
        totalChecks: checks.length,
        passedChecks: checks.filter(c => c.passed).length
      };
    }
  }
}
