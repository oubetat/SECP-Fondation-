/**
 * Adversarial Verification Suite for:
 * SECP-ENGINEERING-SOLVER-FABRICATED-RESULTS-AND-EVIDENCE-HASH-REMEDIATION-001
 */

import { describe, it, expect } from 'vitest';
import { FEAModelGenerator } from '../fea/FEAModelGenerator';
import { FEASolverExecutionEngine } from '../fea/FEASolverExecutionEngine';
import { StructuralEquilibriumValidator } from '../fea/StructuralEquilibriumValidator';
import { DroneStructuralLoadCaseManager } from '../loads/DroneStructuralLoadCaseManager';
import { ContactSolverEvidence } from '../../fem/contact/ContactSolverEvidence';
import { EvidenceHasher } from '../../evidence/ledger/EvidenceHasher';
import { CrossOrganizationEvidenceEngine } from '../../interop/organization/CrossOrganizationEvidenceEngine';
import { OrganizationType } from '../../interop/organization/types';
import { HardAcceptanceGate168 } from '../../verification/portal/HardAcceptanceGate168';
import { VerificationStatus } from '../../verification/portal/types';
import { HardAcceptanceGate161 } from '../../evidence/ledger/HardAcceptanceGate161';
import { EngineeringEvidenceRecord } from '../../evidence/ledger/types';

const HEX64_RE = /^[0-9a-f]{64}$/;

describe('Solver & Evidence Adversarial Remediation Suite', () => {
  describe('1. FEASolverExecutionEngine real physics & input validation', () => {
    it('computes non-uniform physical reactions matching equilibrium on asymmetric load', () => {
      const manager = new DroneStructuralLoadCaseManager();
      const lc001 = manager.getLoadCaseById('LC-001')!;
      const model = FEAModelGenerator.generateFEAModelForLoadCase(lc001);

      const asymmetricModel = {
        ...model,
        loads: [
          {
            id: 'LOAD-ASYM-1',
            name: 'Asymmetric axial pull',
            nodeId: model.mesh.nodes[Math.floor(model.mesh.nodes.length / 2)].id,
            forceVector: { x: 2500, y: 0, z: 0 },
            momentVector: { x: 0, y: 0, z: 0 },
            applicationPoint: { x: 0, y: 0, z: 0 }
          }
        ]
      };

      const sol = FEASolverExecutionEngine.executeSolver(asymmetricModel);
      expect(sol.executionMetrics.convergenceStatus).toBe('CONVERGED');
      expect(Number.isFinite(sol.executionMetrics.finalResidualNorm)).toBe(true);
      expect(sol.executionMetrics.finalResidualNorm).toBeGreaterThanOrEqual(0);
      expect(sol.executionMetrics.finalResidualNorm).toBeLessThanOrEqual(1e-4);
      expect(Number.isInteger(sol.executionMetrics.iterationsCount)).toBe(true);
      expect(sol.executionMetrics.iterationsCount).toBeGreaterThanOrEqual(0);

      // Verify equilibrium strictly: sum(F_applied) + sum(F_reaction) ≈ 0
      const eq = StructuralEquilibriumValidator.validateEquilibrium(asymmetricModel, sol);
      expect(eq.isEquilibriumSatisfied).toBe(true);
      expect(eq.netForceResidualMagnitudeN).toBeLessThanOrEqual(1e-4);

      // Ensure reactions are NOT all identically equal to -appliedFx / bcCount when > 1 BC exists
      if (sol.solutionSummary.reactionForces.length > 1) {
        const expectedNaive = -2500 / sol.solutionSummary.reactionForces.length;
        const allNaive = sol.solutionSummary.reactionForces.every(
          r => Math.abs(r.reactionForceN.x - expectedNaive) < 1e-6
        );
        expect(allNaive).toBe(false);
      }

      // Translational BAR_1D truss nodes carry zero nodal reaction moments honestly
      sol.solutionSummary.reactionForces.forEach(r => {
        expect(r.reactionMomentNm).toEqual({ x: 0, y: 0, z: 0 });
      });
    });

    it('rejects empty mesh, missing boundary conditions, and non-finite coordinates or loads', () => {
      const manager = new DroneStructuralLoadCaseManager();
      const lc001 = manager.getLoadCaseById('LC-001')!;
      const model = FEAModelGenerator.generateFEAModelForLoadCase(lc001);

      expect(() =>
        FEASolverExecutionEngine.executeSolver({
          ...model,
          mesh: { ...model.mesh, nodes: [], elements: [] }
        })
      ).toThrow(/INVALID_FEA_MODEL/);

      expect(() =>
        FEASolverExecutionEngine.executeSolver({
          ...model,
          boundaryConditions: []
        })
      ).toThrow(/INVALID_BOUNDARY_CONDITIONS/);

      const badNodes = model.mesh.nodes.map((n, idx) => (idx === 0 ? { ...n, x: Number.NaN } : n));
      expect(() =>
        FEASolverExecutionEngine.executeSolver({
          ...model,
          mesh: { ...model.mesh, nodes: badNodes }
        })
      ).toThrow(/INVALID_NODE_COORDS/);

      const badLoads = model.loads.map((l, idx) =>
        idx === 0 ? { ...l, forceVector: { ...l.forceVector, x: Number.POSITIVE_INFINITY } } : l
      );
      expect(() =>
        FEASolverExecutionEngine.executeSolver({
          ...model,
          loads: badLoads
        })
      ).toThrow(/INVALID_LOAD_VECTOR/);
    });

    it('is deterministic across repeated executions on identical input', () => {
      const manager = new DroneStructuralLoadCaseManager();
      const lc001 = manager.getLoadCaseById('LC-001')!;
      const model = FEAModelGenerator.generateFEAModelForLoadCase(lc001);

      const sol1 = FEASolverExecutionEngine.executeSolver(model);
      const sol2 = FEASolverExecutionEngine.executeSolver(model);

      expect(sol1.solutionSummary.maxDisplacementMm).toBe(sol2.solutionSummary.maxDisplacementMm);
      expect(sol1.solutionSummary.maxVonMisesStressMPa).toBe(sol2.solutionSummary.maxVonMisesStressMPa);
      expect(sol1.solutionSummary.totalReactionForceN).toEqual(sol2.solutionSummary.totalReactionForceN);
      expect(sol1.executionMetrics.finalResidualNorm).toBe(sol2.executionMetrics.finalResidualNorm);
      expect(sol1.executionMetrics.iterationsCount).toBe(sol2.executionMetrics.iterationsCount);
    });
  });

  describe('2. ContactSolverEvidence real execution & SHA-256 integrity', () => {
    it('emits full 64-hex sha256: digests and honest UNSIGNED_NO_PKI_AUTHORITY signature', () => {
      const pkg = ContactSolverEvidence.generateEvidencePackage();

      expect(pkg.patchId).toBe('PATCH-239');
      expect(pkg.signature).toBe('UNSIGNED_NO_PKI_AUTHORITY');

      for (const [, value] of Object.entries(pkg.hashes)) {
        expect(value.startsWith('sha256:')).toBe(true);
        expect(value.slice('sha256:'.length)).toMatch(HEX64_RE);
      }

      // Histories must reflect concrete solver output (not the old fabricated 4-step mock arrays)
      expect(pkg.contactSearchHistory.broadPhaseCandidatesCount).toBeGreaterThanOrEqual(0);
      expect(pkg.newtonIterationsHistory.length).toBe(1);
      expect(pkg.contactForceHistory.length).toBe(1);
      expect(pkg.tangentContributionsNorms).toEqual([]);
    });
  });

  describe('3. EvidenceHasher full SHA-256 collision-resistant digests', () => {
    it('produces full 64-hex SHA-256 digests and detects single-bit payload mutation', () => {
      const h1 = EvidenceHasher.hashPayload({ stress: 100, unit: 'MPa' });
      const h2 = EvidenceHasher.hashPayload({ stress: 101, unit: 'MPa' });

      expect(h1.startsWith('sha256-payload-')).toBe(true);
      expect(h1.slice('sha256-payload-'.length)).toMatch(HEX64_RE);
      expect(h2).not.toBe(h1);

      const evId = EvidenceHasher.generateStableEvidenceId('OBJ-1', 'REV-1', 'CAD', 'ALICE', h1);
      expect(evId.startsWith('EVID-')).toBe(true);
      expect(evId.slice('EVID-'.length)).toMatch(HEX64_RE);

      const rec: EngineeringEvidenceRecord = {
        evidenceId: evId,
        evidenceType: 'CAD',
        engineeringObjectId: 'OBJ-1',
        objectRevision: 'REV-1',
        projectId: 'PRJ-1',
        organizationId: 'ORG-1',
        producerIdentity: 'ALICE',
        producerType: 'HUMAN',
        sourceSystem: 'CAD',
        sourceVersion: '1.0',
        inputReferences: [],
        outputReferences: [],
        dependencyEvidence: [],
        timestamp: '2026-01-01T00:00:00.000Z',
        payload: { stress: 100 },
        resultHash: h1,
        payloadHash: h1,
        metadataHash: h1,
        verificationStatus: 'VERIFIED'
      };
      const recHash = EvidenceHasher.hashRecord(rec);
      expect(recHash.startsWith('sha256-record-')).toBe(true);
      expect(recHash.slice('sha256-record-'.length)).toMatch(HEX64_RE);

      const entryHash = EvidenceHasher.hashLedgerEntry(1, evId, recHash, EvidenceHasher.GENESIS_PREVIOUS_HASH);
      expect(entryHash.startsWith('sha256-entry-')).toBe(true);
      expect(entryHash.slice('sha256-entry-'.length)).toMatch(HEX64_RE);
    });
  });

  describe('4. CrossOrganizationEvidenceEngine fails closed without PKI', () => {
    it('rejects UNSIGNED_NO_PKI_AUTHORITY and forged SIG_ORG_* prefix signatures', async () => {
      const orgA = CrossOrganizationEvidenceEngine.createOrganization(
        'ORG-A',
        'Engineering Corp',
        OrganizationType.ENGINEERING_COMPANY
      );
      const basePkg = HardAcceptanceGate168.buildVerifiedPackage();
      const pkg = CrossOrganizationEvidenceEngine.preparePackage(
        basePkg,
        orgA,
        'ORG-B',
        'TX-ADV-1',
        'POL-1',
        'Adversarial check'
      );

      expect(pkg.packageSignature).toBe('UNSIGNED_NO_PKI_AUTHORITY');

      const reportUnsigned = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(pkg);
      expect(reportUnsigned.senderSignatureVerified).toBe(false);
      expect(reportUnsigned.overallStatus).toBe(VerificationStatus.SIGNATURE_INVALID);

      const forgedPkg = { ...pkg, packageSignature: `SIG_ORG_ORG-A_${pkg.packageHash}` };
      const reportForged = await CrossOrganizationEvidenceEngine.verifyIncomingPackage(forgedPkg);
      expect(reportForged.senderSignatureVerified).toBe(false);
      expect(reportForged.overallStatus).toBe(VerificationStatus.SIGNATURE_INVALID);
    });
  });

  describe('5. HardAcceptanceGate161 real bus subscription verification', () => {
    it('evaluates CHECK-13 via active ledger subscription state (no hardcoded true)', () => {
      const report = HardAcceptanceGate161.evaluate();
      const check13 = report.checks.find(c => c.id === 'CHECK-13-EVIDENCE-BUS-INTEGRATION');
      expect(check13).toBeDefined();
      expect(check13?.passed).toBe(true);
      expect(check13?.details).toContain('verified active');
      expect(report.verdict).toBe('PASS');
    });
  });
});
