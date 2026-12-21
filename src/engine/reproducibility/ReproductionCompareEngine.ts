/**
 * SECP Industrial OS v3 — PATCH-183: Reproduction Compare Engine (Browser-Safe)
 *
 * Remediated under SECP-GATE183-INDEPENDENT-REPRODUCTION-ROOT-CAUSE-REMEDIATION-001.
 */

import {
  ReproducibleEngineeringPackage,
  ComparisonMode,
  ReproducibilityComparisonReport,
  StageComparisonResult,
  ReproducibilityDivergence
} from './ReproducibilityTypes';
import { IndependentRunOutput } from './IndependentReproductionEngine';
import { hashCanonicalRepro } from './DeterministicPackageSolver';

function failClosedReport(mode: ComparisonMode, reason: string): ReproducibilityComparisonReport {
  return {
    comparisonId: `CMP-FAIL-${hashCanonicalRepro({ mode, reason }).slice(0, 16)}`,
    timestamp: '2026-01-01T00:00:00.000Z',
    comparisonMode: mode,
    overallMatch: false,
    stageResults: [
      {
        stageName: 'IntegrityGuard',
        originalHash: 'INVALID',
        reproducedHash: 'INVALID',
        matched: false,
        deltaSummary: reason
      }
    ],
    divergence: {
      divergenceFound: true,
      divergenceStage: 'INTEGRITY',
      variableName: 'independentRun',
      classification: 'MISSING_STAGE'
    }
  };
}

export class ReproductionCompareEngine {
  public static compare(
    originalPkg: ReproducibleEngineeringPackage,
    independentRun: IndependentRunOutput,
    mode: ComparisonMode = 'STRICT'
  ): ReproducibilityComparisonReport {
    try {
      if (!originalPkg || typeof originalPkg !== 'object' || !originalPkg.hashes || !originalPkg.result) {
        return failClosedReport(mode, 'Original package is null or malformed.');
      }
      if (!independentRun || typeof independentRun !== 'object' || !independentRun.reproducedHashes || !independentRun.reproducedResult) {
        return failClosedReport(mode, 'Independent run output is null or malformed.');
      }
      if (!independentRun.success || !independentRun.integrityCheckPassed) {
        return failClosedReport(
          mode,
          `Independent run failed closed (${independentRun.failureReason ?? 'integrityCheckPassed=false'}).`
        );
      }

      const stageResults: StageComparisonResult[] = [];
      let divergence: ReproducibilityDivergence = { divergenceFound: false };

      const modelMatched = originalPkg.hashes.modelHash === independentRun.reproducedHashes.modelHash;
      stageResults.push({
        stageName: 'Model',
        originalHash: originalPkg.hashes.modelHash,
        reproducedHash: independentRun.reproducedHashes.modelHash,
        matched: modelMatched,
        deltaSummary: modelMatched ? 'Canonical B-Rep geometry & topology identity confirmed.' : 'Geometry hash mismatch!'
      });

      const matMatched = originalPkg.hashes.materialHash === independentRun.reproducedHashes.materialHash;
      stageResults.push({
        stageName: 'Materials',
        originalHash: originalPkg.hashes.materialHash,
        reproducedHash: independentRun.reproducedHashes.materialHash,
        matched: matMatched,
        deltaSummary: matMatched ? 'Material ontology properties & constitutive parameters match.' : 'Material property mismatch!'
      });

      const bcMatched =
        originalPkg.hashes.boundaryHash.startsWith('BND-') &&
        originalPkg.hashes.boundaryHash === independentRun.reproducedHashes.boundaryHash;
      stageResults.push({
        stageName: 'BoundaryConditions',
        originalHash: originalPkg.hashes.boundaryHash,
        reproducedHash: independentRun.reproducedHashes.boundaryHash,
        matched: bcMatched,
        deltaSummary: bcMatched ? 'Boundary conditions & entity bindings identical.' : 'Boundary condition mismatch!'
      });

      const meshMatched = originalPkg.hashes.meshHash === independentRun.reproducedHashes.meshHash;
      stageResults.push({
        stageName: 'Mesh',
        originalHash: originalPkg.hashes.meshHash,
        reproducedHash: independentRun.reproducedHashes.meshHash,
        matched: meshMatched,
        deltaSummary: meshMatched ? 'Canonical node & element numbering, connectivity & quality metrics match.' : 'Mesh mismatch!'
      });

      const solverMatched = originalPkg.hashes.solverHash === independentRun.reproducedHashes.solverHash;
      stageResults.push({
        stageName: 'Solver',
        originalHash: originalPkg.hashes.solverHash,
        reproducedHash: independentRun.reproducedHashes.solverHash,
        matched: solverMatched,
        deltaSummary: solverMatched ? 'Solver type, tolerances, and linear algorithms match.' : 'Solver config mismatch!'
      });

      const seedMatched = originalPkg.hashes.seedHash === independentRun.reproducedHashes.seedHash;
      stageResults.push({
        stageName: 'Seed',
        originalHash: originalPkg.hashes.seedHash,
        reproducedHash: independentRun.reproducedHashes.seedHash,
        matched: seedMatched,
        deltaSummary: seedMatched ? 'Master seed & deterministic algorithm policies match.' : 'Seed mismatch!'
      });

      const runtimeMatched = originalPkg.hashes.runtimeHash === independentRun.reproducedHashes.runtimeHash;
      stageResults.push({
        stageName: 'Runtime',
        originalHash: originalPkg.hashes.runtimeHash,
        reproducedHash: independentRun.reproducedHashes.runtimeHash,
        matched: runtimeMatched,
        deltaSummary: runtimeMatched ? 'Runtime OS, CPU architecture, and container spec match.' : 'Runtime environment drift.'
      });

      const execTraceMatched =
        originalPkg.hashes.evidenceHash === independentRun.reproducedHashes.evidenceHash &&
        originalPkg.evidence.inputManifestHash === independentRun.reproducedEvidence.inputManifestHash;
      stageResults.push({
        stageName: 'ExecutionTrace',
        originalHash: originalPkg.hashes.evidenceHash,
        reproducedHash: independentRun.reproducedHashes.evidenceHash,
        matched: execTraceMatched,
        deltaSummary: execTraceMatched ? 'Evidence logs, input manifest, and iteration traces matched.' : 'Execution trace drift.'
      });

      const origResiduals = originalPkg.result.residuals;
      const repResiduals = independentRun.reproducedResult.residuals;
      const residualTol = mode === 'ENGINEERING' ? 1e-6 : 1e-12;
      let residualMatched =
        origResiduals.length > 0 &&
        origResiduals.length === repResiduals.length &&
        originalPkg.result.convergenceState === independentRun.reproducedResult.convergenceState;
      if (residualMatched) {
        for (let i = 0; i < origResiduals.length; i++) {
          const o = origResiduals[i];
          const r = repResiduals[i];
          if (!Number.isFinite(o) || !Number.isFinite(r) || Math.abs(o - r) > residualTol) {
            residualMatched = false;
            break;
          }
        }
      }
      const resHashOrig = `RES-NORM-${hashCanonicalRepro({ res: origResiduals, conv: originalPkg.result.convergenceState })}`;
      const resHashRep = `RES-NORM-${hashCanonicalRepro({ res: repResiduals, conv: independentRun.reproducedResult.convergenceState })}`;
      stageResults.push({
        stageName: 'Residuals',
        originalHash: resHashOrig,
        reproducedHash: resHashRep,
        matched: residualMatched,
        deltaSummary: residualMatched ? 'Convergence residual norm progression matched.' : 'Residual history or convergence mismatch!'
      });

      const origRes = originalPkg.result;
      const repRes = independentRun.reproducedResult;

      const withinTolerance = (expected: number, actual: number): boolean => {
        if (!Number.isFinite(expected) || !Number.isFinite(actual)) return false;
        const absErr = Math.abs(expected - actual);
        if (mode === 'STRICT') return absErr === 0;
        const relErr = absErr / Math.max(Math.abs(expected), 1e-9);
        if (mode === 'NUMERIC') return absErr <= 1e-5 && relErr <= 1e-4;
        return relErr <= 0.001;
      };

      let firstDivergence: ReproducibilityDivergence | null = null;
      const recordDivergence = (
        variableName: string,
        expected: number,
        actual: number,
        nodeOrElementId?: number
      ) => {
        if (firstDivergence) return;
        const absErr = Math.abs(expected - actual);
        const relErr = absErr / Math.max(Math.abs(expected), 1e-9);
        firstDivergence = {
          divergenceFound: true,
          divergenceStage: 'RESULT',
          iterationNumber: repRes.residuals.length || 1,
          variableName,
          nodeOrElementId,
          expectedValue: expected,
          actualValue: actual,
          absoluteError: absErr,
          relativeError: relErr,
          classification: absErr > 1e-3 ? 'NUMERICAL_DIVERGENCE' : 'ROUNDING_DRIFT'
        };
      };

      const origStresses = origRes.fieldData.vonMisesStressMPa;
      const repStresses = repRes.fieldData.vonMisesStressMPa;
      const origDisps = origRes.fieldData.displacementVector;
      const repDisps = repRes.fieldData.displacementVector;
      const origTemps = origRes.fieldData.temperatureKelvin;
      const repTemps = repRes.fieldData.temperatureKelvin;

      let resultMatched = true;

      if (
        origStresses.length !== repStresses.length ||
        origDisps.length !== repDisps.length ||
        origTemps.length !== repTemps.length
      ) {
        resultMatched = false;
        recordDivergence('fieldData.length', origStresses.length, repStresses.length);
      } else {
        for (let i = 0; i < origStresses.length; i++) {
          if (!withinTolerance(origStresses[i], repStresses[i])) {
            resultMatched = false;
            recordDivergence('vonMisesStressMPa', origStresses[i], repStresses[i], i + 1);
            break;
          }
        }
        if (resultMatched) {
          for (let i = 0; i < origDisps.length; i++) {
            for (let axis = 0; axis < 3; axis++) {
              if (!withinTolerance(origDisps[i][axis], repDisps[i][axis])) {
                resultMatched = false;
                recordDivergence(`displacementVector[${axis}]`, origDisps[i][axis], repDisps[i][axis], i + 1);
                break;
              }
            }
            if (!resultMatched) break;
          }
        }
        if (resultMatched) {
          for (let i = 0; i < origTemps.length; i++) {
            if (!withinTolerance(origTemps[i], repTemps[i])) {
              resultMatched = false;
              recordDivergence('temperatureKelvin', origTemps[i], repTemps[i], i + 1);
              break;
            }
          }
        }
      }

      const scalarKeys = ['maxStressMPa', 'minStressMPa', 'maxDisplacementMM', 'strainEnergyJ'] as const;
      for (const key of scalarKeys) {
        const expVal = origRes.scalars[key];
        const actVal = repRes.scalars[key];
        if (!withinTolerance(expVal, actVal)) {
          resultMatched = false;
          recordDivergence(`scalars.${key}`, expVal, actVal);
        }
      }

      const origRxn = origRes.vectors.reactionForcesN;
      const repRxn = repRes.vectors.reactionForcesN;
      if (origRxn.length !== repRxn.length) {
        resultMatched = false;
        recordDivergence('vectors.reactionForcesN.length', origRxn.length, repRxn.length);
      } else {
        for (let i = 0; i < origRxn.length; i++) {
          if (!withinTolerance(origRxn[i], repRxn[i])) {
            resultMatched = false;
            recordDivergence(`vectors.reactionForcesN[${i}]`, origRxn[i], repRxn[i]);
            break;
          }
        }
      }

      if (mode === 'STRICT' && originalPkg.hashes.resultHash !== independentRun.reproducedHashes.resultHash) {
        resultMatched = false;
        if (!firstDivergence) {
          firstDivergence = {
            divergenceFound: true,
            divergenceStage: 'RESULT',
            variableName: 'resultHash',
            classification: 'HASH_MISMATCH'
          };
        }
      }

      if (firstDivergence) {
        divergence = firstDivergence;
      } else if (!stageResults.every(s => s.matched)) {
        const firstFailedStage = stageResults.find(s => !s.matched)!;
        divergence = {
          divergenceFound: true,
          divergenceStage: firstFailedStage.stageName,
          classification: 'HASH_MISMATCH'
        };
      }

      const deltaSummary = resultMatched
        ? `Result fields & scalars matched under ${mode} comparison mode.`
        : divergence.nodeOrElementId !== undefined
          ? `Result divergence in ${divergence.variableName} localized at node ${divergence.nodeOrElementId}`
          : `Result divergence in ${divergence.variableName ?? 'resultHash'} (${divergence.classification ?? 'HASH_MISMATCH'})`;

      stageResults.push({
        stageName: 'FinalResult',
        originalHash: originalPkg.hashes.resultHash,
        reproducedHash: independentRun.reproducedHashes.resultHash,
        matched: resultMatched,
        deltaSummary
      });

      const overallMatch = stageResults.every(r => r.matched);

      return {
        comparisonId: `CMP-${hashCanonicalRepro({
          pkgId: originalPkg.manifest.packageId,
          mode,
          overallMatch,
          origHash: originalPkg.hashes.resultHash,
          repHash: independentRun.reproducedHashes.resultHash
        }).slice(0, 16)}`,
        timestamp: originalPkg.manifest.creationTimestamp,
        comparisonMode: mode,
        overallMatch,
        stageResults,
        divergence
      };
    } catch (err) {
      return failClosedReport(
        mode,
        `Comparison threw exception and failed closed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
}
