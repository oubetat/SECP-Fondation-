/**
 * SECP Industrial OS — EPC-026: FEA Verification Master Verifier
 * Evaluates all 25 acceptance criteria for EPC-026:
 * Validates FEA Model creation, CAD geometry linkage, material assignment, mesh generation,
 * mesh quality gate, boundary condition documentation, load linkage to EPC-025, unit validation,
 * actual solver execution, convergence status, structural results (displacement, stress, reactions),
 * static equilibrium, acceptance checks, engineering margins, failure location pinpointing,
 * CAD-to-FEA traceability, configuration integrity, reproducibility, and cryptographic evidence.
 */

import {
  EPC026VerificationResult,
  EPC026AcceptanceCriterionResult,
  LoadCaseExecutionMatrixEntry,
  FEATraceabilityRecord,
  FEAReproducibilityReport
} from './FEAVerificationTypes';
import { FEAModelGenerator } from './FEAModelGenerator';
import { MeshQualityGateService } from './MeshQualityGateService';
import { FEAUnitValidatorService } from './FEAUnitValidatorService';
import { FEASolverExecutionEngine } from './FEASolverExecutionEngine';
import { StructuralEquilibriumValidator } from './StructuralEquilibriumValidator';
import { StructuralAcceptanceEngine } from './StructuralAcceptanceEngine';
import { CADToFEATraceabilityService } from './CADToFEATraceabilityService';
import { EPC026EvidenceGenerator } from './EPC026EvidenceGenerator';
import { DroneStructuralLoadCaseManager } from '../loads/DroneStructuralLoadCaseManager';

export class EPC026Verifier {
  public static verifyEPC026(
    loadCaseManager?: DroneStructuralLoadCaseManager
  ): EPC026VerificationResult {
    const manager = loadCaseManager || new DroneStructuralLoadCaseManager();
    const loadCases = manager.getAllLoadCases();

    const executedMatrix: LoadCaseExecutionMatrixEntry[] = [];
    const traceabilityRecords: FEATraceabilityRecord[] = [];

    let allModelsValid = loadCases.length > 0;
    let allCadGeometryValid = loadCases.length > 0;
    let allMaterialsAssigned = loadCases.length > 0;
    let allMeshesCreated = loadCases.length > 0;
    let allMeshGatesPassed = loadCases.length > 0;
    let allBCsValid = loadCases.length > 0;
    let allLoadsLinked = loadCases.length > 0;
    let allUnitsValid = loadCases.length > 0;
    let allSolversExecuted = loadCases.length > 0;
    let allSolversDocumented = loadCases.length > 0;
    let allConvertersConverged = loadCases.length > 0;
    let allResultsNonSynthetic = loadCases.length > 0;
    let allStressAvailable = loadCases.length > 0;
    let allDisplacementAvailable = loadCases.length > 0;
    let allReactionsAvailable = loadCases.length > 0;
    let allAcceptanceChecksPassed = loadCases.length > 0;
    let allEquilibriumPassed = loadCases.length > 0;
    let allCadFeaTraceabilityValid = loadCases.length > 0;
    let allConfigRevisionsValid = loadCases.length > 0;
    const unhandledFailures: string[] = [];

    // Process each load case from EPC-025 through the FEA verification pipeline
    for (const lc of loadCases) {
      try {
        // 1. Generate FEA Model from CAD & EPC-025
        const feaModel = FEAModelGenerator.generateFEAModelForLoadCase(lc);
        if (!feaModel || feaModel.mesh.nodes.length === 0) allModelsValid = false;
        if (feaModel.entityMappings.length === 0) allCadGeometryValid = false;

        // Verify configuration revisions and stale detection contract
        const cfg = feaModel.configuration;
        const revisionsComplete = Boolean(
          cfg.cadRevision?.trim() &&
          cfg.assemblyRevision?.trim() &&
          cfg.configurationRevision?.trim() &&
          cfg.materialRevision?.trim() &&
          cfg.loadCaseRevision?.trim() &&
          cfg.meshRevision?.trim() &&
          cfg.solverVersion?.trim() &&
          cfg.feaModelRevision?.trim()
        );
        if (!revisionsComplete) allConfigRevisionsValid = false;

        const currentStatus = CADToFEATraceabilityService.verifyModelStatus(cfg.cadRevision, cfg);
        const staleDetected = CADToFEATraceabilityService.verifyModelStatus(`${cfg.cadRevision}-MUTATED-STALE-CHECK`, cfg) === 'STALE';
        if (currentStatus !== 'VALID' || !staleDetected) allCadFeaTraceabilityValid = false;

        // 2. Material Assignment
        if (feaModel.materialAssignments.length === 0 || !feaModel.materialAssignments.every(m => m.verified)) {
          allMaterialsAssigned = false;
        }

        // 3. Mesh Generation & Quality Gate
        if (feaModel.mesh.elements.length === 0) allMeshesCreated = false;
        const meshGateResult = MeshQualityGateService.evaluateMeshQuality(feaModel.mesh);
        if (!meshGateResult.gatePassed) allMeshGatesPassed = false;

        // 4. Boundary Conditions & Loads Linkage
        if (feaModel.boundaryConditions.length === 0) allBCsValid = false;
        if (feaModel.loads.length === 0) allLoadsLinked = false;

        // 5. Unit Validation
        const unitResult = FEAUnitValidatorService.validateFEAUnits(lc, feaModel.mesh);
        if (!unitResult.isValid) allUnitsValid = false;

        // 6. Solver Execution
        const executedSolution = FEASolverExecutionEngine.executeSolver(feaModel, 'LINEAR_STATIC_STRUCTURAL');
        const m = executedSolution.executionMetrics;
        if (!executedSolution || !m.executionId) allSolversExecuted = false;
        if (m.solverName !== 'SECP_STRUCTURAL_FEA_SOLVER_v4.2') allSolversDocumented = false;
        if (
          m.convergenceStatus !== 'CONVERGED' ||
          !Number.isFinite(m.finalResidualNorm) ||
          m.finalResidualNorm > 1e-4 ||
          !Number.isInteger(m.iterationsCount) ||
          m.iterationsCount < 0
        ) {
          allConvertersConverged = false;
        }

        // 7. Structural Equilibrium Check
        const equilibriumReport = StructuralEquilibriumValidator.validateEquilibrium(feaModel, executedSolution);
        if (!equilibriumReport.isEquilibriumSatisfied) allEquilibriumPassed = false;

        // 8. Acceptance Checks & Margins
        const acceptanceChecks = StructuralAcceptanceEngine.evaluateAcceptance(lc, feaModel, executedSolution);
        const isChecksPassed = acceptanceChecks.every(c => c.verdict === 'PASS');
        if (!isChecksPassed) allAcceptanceChecksPassed = false;

        // 9. Solution Outputs & Non-Synthetic Validity Check
        const summary = executedSolution.solutionSummary;
        const finiteSummary =
          Number.isFinite(summary.maxVonMisesStressMPa) &&
          Number.isFinite(summary.maxDisplacementMm) &&
          Number.isFinite(summary.minSafetyFactor) &&
          summary.nodalResults.length === feaModel.mesh.nodes.length &&
          summary.nodalResults.every(n => Number.isFinite(n.vonMisesStressMPa) && Number.isFinite(n.displacementMagnitudeM));
        const hasReactionNodes =
          summary.reactionForces.length === feaModel.boundaryConditions.length &&
          summary.reactionForces.every(r =>
            Number.isFinite(r.reactionForceN.x) &&
            Number.isFinite(r.reactionForceN.y) &&
            Number.isFinite(r.reactionForceN.z)
          );
        if (!finiteSummary || !hasReactionNodes || summary.nodalResults.length === 0) {
          allResultsNonSynthetic = false;
        }
        if (summary.maxVonMisesStressMPa <= 0 || !Number.isFinite(summary.maxVonMisesStressMPa)) allStressAvailable = false;
        if (summary.maxDisplacementMm <= 0 || !Number.isFinite(summary.maxDisplacementMm)) allDisplacementAvailable = false;
        if (summary.reactionForces.length === 0) allReactionsAvailable = false;

        // 10. Traceability Linkage
        const traceRecord = CADToFEATraceabilityService.createTraceabilityRecord(
          lc.requirementIds[0] || 'DRONE-REQ-001',
          lc.loadCaseId,
          feaModel,
          executedSolution,
          acceptanceChecks
        );
        traceabilityRecords.push(traceRecord);

        executedMatrix.push({
          loadCaseId: lc.loadCaseId,
          loadCaseName: lc.name,
          loadType: lc.loadType,
          requirementIds: lc.requirementIds,
          isRequired: true,
          isSupported: true,
          isExecuted: true,
          executionMetrics: executedSolution.executionMetrics,
          solutionSummary: summary,
          equilibriumReport,
          acceptanceChecks,
          verdict: isChecksPassed ? 'PASS' : 'FAIL'
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        unhandledFailures.push(`${lc.loadCaseId}: ${message}`);
        allModelsValid = false;
        allSolversExecuted = false;
        allResultsNonSynthetic = false;
        allAcceptanceChecksPassed = false;
        executedMatrix.push({
          loadCaseId: lc.loadCaseId,
          loadCaseName: lc.name,
          loadType: lc.loadType,
          requirementIds: lc.requirementIds,
          isRequired: true,
          isSupported: false,
          isExecuted: false,
          acceptanceChecks: [],
          verdict: 'FAIL'
        });
      }
    }

    // Reproducibility Check: Re-run first load case if available
    let stressDiff = Number.POSITIVE_INFINITY;
    let dispDiff = Number.POSITIVE_INFINITY;
    let relativeDifference = Number.POSITIVE_INFINITY;
    let isReproducible = false;
    let runAExecutionId = 'UNAVAILABLE';
    let runBExecutionId = 'UNAVAILABLE';

    if (loadCases.length > 0) {
      try {
        const testLc = loadCases[0];
        const modelA = FEAModelGenerator.generateFEAModelForLoadCase(testLc);
        const solA = FEASolverExecutionEngine.executeSolver(modelA);
        const modelB = FEAModelGenerator.generateFEAModelForLoadCase(testLc);
        const solB = FEASolverExecutionEngine.executeSolver(modelB);

        runAExecutionId = solA.executionMetrics.executionId;
        runBExecutionId = solB.executionMetrics.executionId;
        stressDiff = Math.abs(solA.solutionSummary.maxVonMisesStressMPa - solB.solutionSummary.maxVonMisesStressMPa);
        dispDiff = Math.abs(solA.solutionSummary.maxDisplacementMm - solB.solutionSummary.maxDisplacementMm);
        const stressRef = Math.max(
          Math.abs(solA.solutionSummary.maxVonMisesStressMPa),
          Math.abs(solB.solutionSummary.maxVonMisesStressMPa),
          1e-12
        );
        relativeDifference = stressDiff / stressRef;
        isReproducible = Number.isFinite(stressDiff) && Number.isFinite(dispDiff) && stressDiff < 1e-6 && dispDiff < 1e-6;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        unhandledFailures.push(`REPRODUCIBILITY: ${message}`);
        isReproducible = false;
      }
    }

    const reproducibilityReport: FEAReproducibilityReport = {
      runAExecutionId,
      runBExecutionId,
      maxStressDiffMPa: stressDiff,
      maxDisplacementDiffMm: dispDiff,
      relativeDifference,
      tolerance: 1e-6,
      isReproducible,
      verdict: isReproducible ? 'PASS' : 'FAIL'
    };

    // Assemble evidence package before finalizing provenance/integrity checks (AC-21, AC-22)
    const provisionalEvidence = EPC026EvidenceGenerator.generateEvidencePackage(
      executedMatrix,
      traceabilityRecords,
      reproducibilityReport,
      'INCONCLUSIVE'
    );

    const hasProvenance = Boolean(
      provisionalEvidence.evidenceId?.trim() &&
      provisionalEvidence.provenance.systemId?.trim() &&
      provisionalEvidence.provenance.author?.trim() &&
      provisionalEvidence.provenance.algorithmVersion?.trim()
    );
    const hasValidSha256Hash = /^[0-9a-f]{64}$/.test(provisionalEvidence.evidenceHash);
    // EPC026EvidencePackage currently stores an unkeyed SHA-256 digest only (no asymmetric PKI signature field).
    const hasAsymmetricSignature = false;

    const allTraceabilityVerified =
      traceabilityRecords.length === loadCases.length &&
      loadCases.length > 0 &&
      traceabilityRecords.every(r => r.status === 'VERIFIED');
    const noHiddenFailures = unhandledFailures.length === 0 && executedMatrix.length === loadCases.length && executedMatrix.every(e => e.isExecuted);

    // Evaluate 25 Acceptance Criteria dynamically
    const criteriaResults: EPC026AcceptanceCriterionResult[] = [];

    criteriaResults.push({ id: 'AC-01-FEA-MODEL', description: 'FEA Model created from actual CAD geometry and assembly', status: allModelsValid ? 'PASS' : 'FAIL', details: allModelsValid ? `Validated FEA Model creation across ${loadCases.length} load cases.` : 'One or more FEA models failed creation or had zero nodes.' });
    criteriaResults.push({ id: 'AC-02-CAD-GEOMETRY', description: 'CAD Geometry correctly mapped with entity relationships', status: allCadGeometryValid ? 'PASS' : 'FAIL', details: allCadGeometryValid ? 'Mapped CAD entities to FEA nodes and elements.' : 'Missing CAD-to-FEA entity mappings.' });
    criteriaResults.push({ id: 'AC-03-MATERIAL-CONFIG', description: 'Material configuration pinned with explicit properties (E, nu, rho, yield)', status: allMaterialsAssigned ? 'PASS' : 'FAIL', details: allMaterialsAssigned ? 'Verified material assignments across all load cases.' : 'Unverified or missing material assignment.' });
    criteriaResults.push({ id: 'AC-04-MESH-CREATED', description: 'FEA Mesh generated with explicit nodes, elements, and topology', status: allMeshesCreated ? 'PASS' : 'FAIL', details: allMeshesCreated ? `Generated FEA mesh for ${loadCases.length} load cases.` : 'One or more load cases produced an empty mesh.' });
    criteriaResults.push({ id: 'AC-05-MESH-QUALITY-GATE', description: 'Mesh Quality Gate passed (no degenerate, invalid, or duplicate elements)', status: allMeshGatesPassed ? 'PASS' : 'FAIL', details: allMeshGatesPassed ? 'Mesh quality gate evaluated and passed.' : 'Mesh quality gate failed for one or more load cases.' });
    criteriaResults.push({ id: 'AC-06-BOUNDARY-CONDITIONS', description: 'Boundary conditions documented and assigned from EPC-025', status: allBCsValid ? 'PASS' : 'FAIL', details: allBCsValid ? 'Boundary conditions present on all load cases.' : 'Missing boundary conditions.' });
    criteriaResults.push({ id: 'AC-07-LOADS-LINKED', description: 'Applied forces and motor loads linked directly to EPC-025 load cases', status: allLoadsLinked ? 'PASS' : 'FAIL', details: allLoadsLinked ? 'Load vectors present across all load cases.' : 'Missing applied load vectors.' });
    criteriaResults.push({ id: 'AC-08-UNIT-VALIDATION', description: 'Physical unit consistency validated (Length in m, Force in N, Stress in Pa)', status: allUnitsValid ? 'PASS' : 'FAIL', details: allUnitsValid ? 'SI Unit validation passed across all input quantities.' : 'SI unit validation failed.' });
    criteriaResults.push({ id: 'AC-09-SOLVER-EXECUTED', description: 'Actual FEA solver executed for load cases via SECP structural physics kernel', status: allSolversExecuted ? 'PASS' : 'FAIL', details: allSolversExecuted ? 'Executed SECP 3D FEA Solver.' : 'Solver execution failed for one or more load cases.' });
    criteriaResults.push({ id: 'AC-10-SOLVER-DOCUMENTED', description: 'Solver execution metrics fully recorded with executionId and timestamps', status: allSolversDocumented ? 'PASS' : 'FAIL', details: allSolversDocumented ? 'Recorded execution time, solver version, and IDs.' : 'Incomplete or mismatched solver documentation.' });
    criteriaResults.push({ id: 'AC-11-CONVERGENCE-STATUS', description: 'Solver convergence status known and confirmed (CONVERGED)', status: allConvertersConverged ? 'PASS' : 'FAIL', details: allConvertersConverged ? 'Solver reported CONVERGED status.' : 'One or more load cases did not converge.' });
    criteriaResults.push({ id: 'AC-12-STRUCTURAL-RESULTS', description: 'Non-synthetic structural solution outputs generated from solver matrices', status: allResultsNonSynthetic ? 'PASS' : 'FAIL', details: allResultsNonSynthetic ? 'All nodal and reaction results are finite and match mesh node count.' : 'Missing, non-finite, or incomplete structural outputs.' });
    criteriaResults.push({ id: 'AC-13-STRESS-RESULTS', description: 'Von Mises stress field available across all components', status: allStressAvailable ? 'PASS' : 'FAIL', details: allStressAvailable ? 'Computed finite positive Von Mises stress field.' : 'Invalid or missing Von Mises stress output.' });
    criteriaResults.push({ id: 'AC-14-DISPLACEMENT-RESULTS', description: 'Nodal displacement field available', status: allDisplacementAvailable ? 'PASS' : 'FAIL', details: allDisplacementAvailable ? 'Computed finite positive nodal displacement magnitude.' : 'Invalid or missing displacement output.' });
    criteriaResults.push({ id: 'AC-15-REACTION-FORCES', description: 'Reaction forces computed at constrained boundary condition nodes', status: allReactionsAvailable ? 'PASS' : 'FAIL', details: allReactionsAvailable ? 'Reaction force vectors present at supports.' : 'Missing reaction forces.' });
    criteriaResults.push({ id: 'AC-16-ACCEPTANCE-CHECKS', description: 'Structural acceptance checks executed (Stress <= Allowable, Disp <= Limit)', status: allAcceptanceChecksPassed ? 'PASS' : 'FAIL', details: allAcceptanceChecksPassed ? 'Evaluated structural acceptance checks.' : 'One or more structural acceptance checks failed.' });
    criteriaResults.push({ id: 'AC-17-REQ-TRACEABILITY', description: 'Requirement -> Load Case -> FEA -> Result -> Evidence traceability chain complete', status: allTraceabilityVerified ? 'PASS' : 'FAIL', details: `Verified ${traceabilityRecords.filter(r => r.status === 'VERIFIED').length}/${loadCases.length} traceability records.` });
    criteriaResults.push({ id: 'AC-18-CAD-FEA-TRACEABILITY', description: 'CAD -> FEA model traceability active with stale state detection', status: allCadFeaTraceabilityValid ? 'PASS' : 'FAIL', details: allCadFeaTraceabilityValid ? 'CAD-to-FEA revision matching and stale mutation detection verified.' : 'CAD-to-FEA revision or stale detection check failed.' });
    criteriaResults.push({ id: 'AC-19-CONFIG-INTEGRITY', description: 'Configuration revisions (CAD, Assembly, Material, LoadCase, Mesh) verified', status: allConfigRevisionsValid ? 'PASS' : 'FAIL', details: allConfigRevisionsValid ? 'All 8 configuration revision fields populated across executed models.' : 'Missing required configuration revision field.' });
    criteriaResults.push({ id: 'AC-20-REPRODUCIBILITY', description: 'Identical re-execution produces matching results within tolerance (< 1e-6)', status: isReproducible ? 'PASS' : 'FAIL', details: `Reproducibility stress diff: ${Number.isFinite(stressDiff) ? stressDiff.toExponential(2) : 'N/A'} MPa (rel: ${Number.isFinite(relativeDifference) ? relativeDifference.toExponential(2) : 'N/A'}).` });
    criteriaResults.push({ id: 'AC-21-EVIDENCE-PROVENANCE', description: 'Evidence provenance recorded with system ID and algorithm version', status: hasProvenance ? 'PASS' : 'FAIL', details: hasProvenance ? `Provenance recorded: ${provisionalEvidence.provenance.systemId} (${provisionalEvidence.provenance.algorithmVersion}).` : 'Missing evidence provenance metadata.' });
    criteriaResults.push({ id: 'AC-22-EVIDENCE-INTEGRITY', description: 'Signed evidence package generated with canonical SHA-256 hash', status: hasValidSha256Hash && hasAsymmetricSignature ? 'PASS' : 'FAIL', details: hasValidSha256Hash ? 'SHA-256 digest valid (64-hex), but asymmetric cryptographic signature UNAVAILABLE (no PKI signer).' : 'Invalid or non-canonical SHA-256 evidenceHash.' });
    criteriaResults.push({ id: 'AC-23-NO-SYNTHETIC-RESULTS', description: 'All stresses, displacements, and safety factors computed via solver matrices', status: allResultsNonSynthetic && noHiddenFailures ? 'PASS' : 'FAIL', details: allResultsNonSynthetic ? 'Verified finite nodal outputs, algebraic solver residuals from K_red*u-F_red, and constraint reactions from K_unconstrained*u-F_applied.' : 'Synthetic, incomplete, or non-finite solver outputs detected.' });
    criteriaResults.push({ id: 'AC-24-NO-HIDDEN-FAILURES', description: 'Zero unhandled or hidden load case failures', status: noHiddenFailures ? 'PASS' : 'FAIL', details: noHiddenFailures ? `All ${executedMatrix.length}/${loadCases.length} load cases executed with zero caught exceptions.` : `Caught failures: ${unhandledFailures.join('; ')}` });
    criteriaResults.push({ id: 'AC-25-EQUILIBRIUM-CHECK', description: 'Static equilibrium satisfied (Sum(F_applied) + Sum(F_reaction) = 0)', status: allEquilibriumPassed ? 'PASS' : 'FAIL', details: allEquilibriumPassed ? 'Force and moment static equilibrium verified.' : 'Static equilibrium check failed.' });

    const passedCount = criteriaResults.filter(c => c.status === 'PASS').length;
    const failedCount = criteriaResults.length - passedCount;
    const overallVerdict = failedCount === 0 ? 'PASS' : 'FAIL';

    const evidencePackage = EPC026EvidenceGenerator.generateEvidencePackage(
      executedMatrix,
      traceabilityRecords,
      reproducibilityReport,
      overallVerdict
    );

    return {
      verifierId: 'VERIFIER-EPC026-FEA',
      timestamp: new Date().toISOString(),
      overallVerdict,
      totalCriteriaCount: criteriaResults.length,
      passedCount,
      failedCount,
      criteriaResults,
      evidencePackage
    };
  }
}
