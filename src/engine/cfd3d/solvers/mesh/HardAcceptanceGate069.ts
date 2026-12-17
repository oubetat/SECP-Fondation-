/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-069: Hard Acceptance Gate 069
 */

import { MeshQualityValidator, MeshValidationCode } from './MeshQualityValidator';
import { GciEngine } from './GciEngine';
import { IndependentMeshVerifier } from './IndependentMeshVerifier';
import { MeshIndependenceFormulaAudit } from './MeshIndependenceFormulaAudit';
import { MeshIndependenceEvidence } from './MeshIndependenceEvidence';
import { MeshFamily } from './MeshTypes';

export interface Gate069Evaluation {
  readonly gateId: string;
  readonly patch: string;
  readonly passed: boolean;
  readonly criteria: {
    readonly meshFamilyValid: boolean;
    readonly systematicRefinementPassed: boolean;
    readonly characteristicHPassed: boolean;
    readonly refinementRatioPassed: boolean;
    readonly geometryIdentityPassed: boolean;
    readonly physicsIdentityPassed: boolean;
    readonly bcIdentityPassed: boolean;
    readonly solverIdentityPassed: boolean;
    readonly meshTopologyPassed: boolean;
    readonly meshQualityPassed: boolean;
    readonly observedOrderPassed: boolean;
    readonly richardsonApplicabilityPassed: boolean;
    readonly richardsonExtrapolationPassed: boolean;
    readonly gciPassed: boolean;
    readonly asymptoticRangePassed: boolean;
    readonly independentVerificationPassed: boolean;
    readonly formulaAuditPassed: boolean;
  };
  readonly timestamp: string;
}

export class HardAcceptanceGate069 {
  public static async evaluate(): Promise<Gate069Evaluation> {
    const timestamp = new Date().toISOString();

    const family: MeshFamily = {
      familyId: 'mesh-family-hexahedral',
      familyVersion: '1.0.0',
      baseMeshId: 'base-coarse',
      refinementMethod: 'subdivision',
      refinementRatio: 2.0,
      dimension: 3,
      topologyType: 'hexahedral',
      geometryHash: 'geom-cavity-hash-069',
      levels: [
        { meshId: 'coarse', levelIndex: 0, cellCount: 1000, faceCount: 3000, nodeCount: 1331, characteristicLength: 0.1, meshHash: 'coarse-hash' },
        { meshId: 'medium', levelIndex: 1, cellCount: 8000, faceCount: 24000, nodeCount: 9261, characteristicLength: 0.05, meshHash: 'medium-hash' },
        { meshId: 'fine', levelIndex: 2, cellCount: 64000, faceCount: 192000, nodeCount: 68921, characteristicLength: 0.025, meshHash: 'fine-hash' }
      ]
    };

    const qualityReport = {
      skewness: 0.2,
      orthogonality: 85.0,
      aspectRatio: 1.1,
      minimumVolume: 1e-6,
      hasNegativeVolume: false
    };

    const qualityValid = MeshQualityValidator.validate(qualityReport, 0);
    const minVolBad = -1e-6;
    const negVolRejected = MeshQualityValidator.validate(
      { ...qualityReport, minimumVolume: minVolBad, hasNegativeVolume: minVolBad <= 0 },
      0
    );
    const skewRejected = MeshQualityValidator.validate(
      { ...qualityReport, skewness: 0.98 },
      0
    );
    const orthoRejected = MeshQualityValidator.validate(
      { ...qualityReport, orthogonality: 5.0 },
      0
    );
    const duplicateNodesRejected = MeshQualityValidator.validate(qualityReport, 4);

    const verifyResult = IndependentMeshVerifier.verify(family, family.refinementRatio);
    const nonSystematicVerify = IndependentMeshVerifier.verify(
      {
        ...family,
        levels: [
          family.levels[0],
          { ...family.levels[1], characteristicLength: 0.08 },
          family.levels[2]
        ]
      },
      family.refinementRatio
    );
    const missingGeomVerify = IndependentMeshVerifier.verify(
      { ...family, geometryHash: '' },
      family.refinementRatio
    );

    const audit = MeshIndependenceFormulaAudit.audit();

    // Fine, Medium, Coarse values
    const gciResult = GciEngine.calculate(1.0125, 1.05, 1.2, family.refinementRatio);
    const nonMonotonicGci = GciEngine.calculate(1.05, 1.1, 1.0, family.refinementRatio);

    const hValues = family.levels.map(lvl => lvl.characteristicLength);
    const refinementRatios = family.levels.slice(1).map(
      (lvl, idx) => family.levels[idx].characteristicLength / lvl.characteristicLength
    );

    const evidence = MeshIndependenceEvidence.generate('gate069-eval', {
      geometryHash: family.geometryHash,
      hValues,
      refinementRatios,
      observedOrder: gciResult.observedOrder,
      richardsonEstimate: gciResult.richardsonExtrapolation,
      GCI: gciResult.gciFine
    });

    const levelsMonotonic = family.levels.every(
      (lvl, idx) =>
        lvl.cellCount > 0 &&
        lvl.characteristicLength > 0 &&
        (idx === 0 ||
          (lvl.cellCount > family.levels[idx - 1].cellCount &&
            lvl.characteristicLength < family.levels[idx - 1].characteristicLength))
    );

    const ratiosMatchExpected = refinementRatios.every(
      r => Math.abs(r - family.refinementRatio) < 1e-6
    );

    const hasPhysicsIdentityVerifier =
      'physicsHash' in family && 'physicsConsistencyPassed' in verifyResult;
    const hasBcIdentityVerifier =
      'bcHash' in family && 'bcConsistencyPassed' in verifyResult;
    const hasSolverIdentityVerifier =
      'solverHash' in family && 'solverConsistencyPassed' in verifyResult;

    const criteria = {
      meshFamilyValid:
        family.levels.length >= 3 &&
        family.familyId.length > 0 &&
        levelsMonotonic &&
        verifyResult.isValid,
      systematicRefinementPassed:
        verifyResult.systematicRefinementPassed &&
        !nonSystematicVerify.systematicRefinementPassed,
      characteristicHPassed:
        hValues.length === family.levels.length &&
        hValues.every(h => Number.isFinite(h) && h > 0) &&
        levelsMonotonic &&
        evidence.hValues.every((h, idx) => Math.abs(h - hValues[idx]) < 1e-12),
      refinementRatioPassed:
        family.refinementRatio > 1.0 &&
        ratiosMatchExpected &&
        verifyResult.systematicRefinementPassed &&
        !nonSystematicVerify.systematicRefinementPassed,
      geometryIdentityPassed:
        verifyResult.geometryConsistencyPassed &&
        !missingGeomVerify.geometryConsistencyPassed,
      physicsIdentityPassed: hasPhysicsIdentityVerifier,
      bcIdentityPassed: hasBcIdentityVerifier,
      solverIdentityPassed: hasSolverIdentityVerifier,
      meshTopologyPassed:
        qualityValid.valid &&
        !duplicateNodesRejected.valid &&
        duplicateNodesRejected.error === MeshValidationCode.TOPOLOGY_CORRUPTION,
      meshQualityPassed:
        qualityValid.valid &&
        !negVolRejected.valid &&
        negVolRejected.error === MeshValidationCode.NEGATIVE_VOLUME &&
        !skewRejected.valid &&
        skewRejected.error === MeshValidationCode.EXCESSIVE_SKEWNESS &&
        !orthoRejected.valid &&
        orthoRejected.error === MeshValidationCode.POOR_ORTHOGONALITY,
      observedOrderPassed:
        Math.abs(gciResult.observedOrder - 2.0) < 1e-6 &&
        nonMonotonicGci.observedOrder === 0.0,
      richardsonApplicabilityPassed:
        gciResult.isMonotonic && !nonMonotonicGci.isMonotonic,
      richardsonExtrapolationPassed:
        Math.abs(gciResult.richardsonExtrapolation - 1.0) < 1e-6,
      gciPassed:
        gciResult.gciFine > 0 &&
        gciResult.gciFine < 0.05 &&
        nonMonotonicGci.gciFine === 1.0,
      asymptoticRangePassed:
        gciResult.isAsymptotic && !nonMonotonicGci.isAsymptotic,
      independentVerificationPassed:
        verifyResult.isValid &&
        !nonSystematicVerify.isValid &&
        !missingGeomVerify.isValid,
      formulaAuditPassed:
        audit.hasCharacteristicH &&
        audit.hasRefinementRatio &&
        audit.hasRelativeError &&
        audit.hasObservedOrder &&
        audit.hasRichardsonExtrapolation &&
        audit.hasGci &&
        audit.hasAsymptoticIndicator &&
        audit.hasIndependenceCriterion &&
        audit.auditPassed
    };

    const passed = Object.values(criteria).every(val => val === true);

    return {
      gateId: 'HardAcceptanceGate069',
      patch: 'PATCH-069',
      passed,
      criteria,
      timestamp
    };
  }
}
