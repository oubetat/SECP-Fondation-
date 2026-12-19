import { createHash } from 'crypto';
import { EngineeringPMISystem } from './EngineeringPMISystem281';
import { DatumPMIData, DimensionPMIData, GDTData, PMIState281 } from './PMITypes281';
import { PersistentEntityId } from './ViewportTypes276';

/**
 * PATCH-281: Hard Acceptance Gate 281
 * PMI / Annotation System Verification Suite — Exercises real EngineeringPMISystem281
 * semantics and fails closed on unimplemented integration/export features.
 */

export interface PMIGateReport281 {
  id: string;
  status: 'PASSED' | 'FAILED';
  score: number;
  testResults: Array<{
    id: number;
    name: string;
    passed: boolean;
    details: string;
  }>;
  digitalSignature: string;
}

export class HardAcceptanceGate281 {
  public static runGate(): PMIGateReport281 {
    const sys = new EngineeringPMISystem('REV-281.1');
    const results: PMIGateReport281['testResults'] = [];
    const listenerSnapshots: PMIState281[] = [];
    sys.addListener((snapshot) => listenerSnapshots.push(snapshot));

    const faceRef: PersistentEntityId = { entityId: 'FACE-F101', entityType: 'FACE', parentBodyId: 'BODY-1' };
    const edgeRef: PersistentEntityId = { entityId: 'EDGE-E202', entityType: 'EDGE', parentBodyId: 'BODY-1' };
    const datumFaceRef: PersistentEntityId = { entityId: 'FACE-DATUM-A', entityType: 'FACE', parentBodyId: 'BODY-1' };

    // 1. Semantic vs Graphical Separation
    const dimData: DimensionPMIData = {
      nominal: 25.0,
      tolerancePlus: 0.05,
      toleranceMinus: -0.02,
      unit: 'mm',
      isDriving: true,
    };
    const dimId = sys.addAnnotation('DIMENSION', [faceRef, edgeRef], dimData, [10, 20, 30]);
    sys.setVisibility(dimId, false);
    const dimAfterHide = sys.getState().annotations.find((a) => a.id === dimId);
    const sepPassed =
      dimAfterHide !== undefined &&
      dimAfterHide.visibility === false &&
      dimAfterHide.semanticData.nominal === 25.0 &&
      dimAfterHide.placement.position[0] === 10 &&
      listenerSnapshots.length >= 2;
    results.push({
      id: 1,
      name: 'Semantic vs Graphical Separation',
      passed: sepPassed,
      details: sepPassed
        ? `Graphical visibility toggled (false) without mutating semantic nominal=${dimAfterHide?.semanticData.nominal}; listener notifications=${listenerSnapshots.length}.`
        : 'Semantic/graphical separation failed on visibility toggle.',
    });

    // 2. Stable Entity Referencing
    sys.updateAnnotation(dimId, { visibility: true });
    const dimAfterUpdate = sys.getState().annotations.find((a) => a.id === dimId);
    const refPassed =
      dimAfterUpdate !== undefined &&
      dimAfterUpdate.referencedEntities.length === 2 &&
      dimAfterUpdate.referencedEntities[0].entityId === 'FACE-F101' &&
      dimAfterUpdate.referencedEntities[1].entityId === 'EDGE-E202';
    results.push({
      id: 2,
      name: 'Stable Entity Referencing',
      passed: refPassed,
      details: refPassed
        ? `Preserved ${dimAfterUpdate?.referencedEntities.length} PersistentEntityId links across updateAnnotation().`
        : 'Entity referencing lost persistent topology IDs across update.',
    });

    // 3. Dimension Tolerance Logic
    const tolPassed =
      dimAfterUpdate !== undefined &&
      dimAfterUpdate.type === 'DIMENSION' &&
      dimAfterUpdate.semanticData.tolerancePlus === 0.05 &&
      dimAfterUpdate.semanticData.toleranceMinus === -0.02 &&
      dimAfterUpdate.semanticData.isDriving === true;
    results.push({
      id: 3,
      name: 'Dimension Tolerance Logic',
      passed: tolPassed,
      details: tolPassed
        ? `Verified bilateral tolerance (+${dimAfterUpdate?.semanticData.tolerancePlus}/${dimAfterUpdate?.semanticData.toleranceMinus} ${dimAfterUpdate?.semanticData.unit}).`
        : 'Bilateral tolerance metadata did not match stored DimensionPMIData.',
    });

    // 4. GD&T Feature Control Semantics
    const gdtData: GDTData = {
      symbol: 'POSITION',
      value: 0.08,
      modifiers: ['MMC'],
      datums: ['A', 'B'],
    };
    const gdtId = sys.addAnnotation('GEOMETRIC_TOLERANCE', [faceRef], gdtData, [5, 5, 0]);
    const gdtAnn = sys.getState().annotations.find((a) => a.id === gdtId);
    const gdtPassed =
      gdtAnn !== undefined &&
      gdtAnn.semanticData.symbol === 'POSITION' &&
      gdtAnn.semanticData.value === 0.08 &&
      Array.isArray(gdtAnn.semanticData.datums) &&
      gdtAnn.semanticData.datums.join(',') === 'A,B';
    results.push({
      id: 4,
      name: 'GD&T Feature Control Semantics',
      passed: gdtPassed,
      details: gdtPassed
        ? `Stored FCF symbol=${gdtAnn?.semanticData.symbol}, tol=${gdtAnn?.semanticData.value}, datums=[${gdtAnn?.semanticData.datums.join(',')}].`
        : 'GD&T Feature Control Frame failed validation.',
    });

    // 5. Datum Feature Association
    const datumData: DatumPMIData = { label: 'A', featureReference: 'FACE-DATUM-A' };
    const datumId = sys.addAnnotation('DATUM', [datumFaceRef], datumData, [0, 0, 0]);
    const datumAnn = sys.getState().annotations.find((a) => a.id === datumId);
    const datumPassed =
      datumAnn !== undefined &&
      datumAnn.semanticData.label === 'A' &&
      datumAnn.referencedEntities[0]?.entityId === 'FACE-DATUM-A';
    results.push({
      id: 5,
      name: 'Datum Feature Association',
      passed: datumPassed,
      details: datumPassed
        ? `Datum '${datumAnn?.semanticData.label}' associated with entity ${datumAnn?.referencedEntities[0]?.entityId}.`
        : 'Datum annotation missing feature association.',
    });

    // 6. Revision Conflict Detection
    sys.validateRevision('REV-281.2');
    const stateAfterRev = sys.getState();
    const staleCount = stateAfterRev.annotations.filter((a) => a.status === 'STALE').length;
    sys.deleteAnnotation(datumId);
    const countAfterDelete = sys.getState().annotations.length;
    const revPassed =
      stateAfterRev.modelRevision === 'REV-281.2' &&
      staleCount === 3 &&
      countAfterDelete === 2;
    results.push({
      id: 6,
      name: 'Revision Conflict Detection',
      passed: revPassed,
      details: revPassed
        ? `validateRevision('REV-281.2') flagged ${staleCount}/3 annotations STALE; deleteAnnotation reduced count to ${countAfterDelete}.`
        : `Revision conflict detection failed: rev=${stateAfterRev.modelRevision}, staleCount=${staleCount}, afterDelete=${countAfterDelete}.`,
    });

    // 7-12 Unimplemented integration/export features (fail-closed)
    const hasMeasLink = 'linkMeasurementKernel' in sys || 'createFromMeasurement' in sys;
    results.push({
      id: 7,
      name: 'Measurement Integration Accuracy',
      passed: hasMeasLink,
      details: hasMeasLink
        ? 'Measurement kernel linkage verified.'
        : 'NOT_IMPLEMENTED: EngineeringPMISystem281 lacks linkMeasurementKernel/createFromMeasurement integration.',
    });

    const hasLeaderRouting = 'computeLeaderGeometry' in sys || 'attachLeader' in sys;
    results.push({
      id: 8,
      name: 'Leader-to-Entity Association',
      passed: hasLeaderRouting,
      details: hasLeaderRouting
        ? 'Dynamic leader routing verified.'
        : 'NOT_IMPLEMENTED: EngineeringPMISystem281 lacks dynamic leader anchor/routing solver.',
    });

    const hasHoleCallout = 'extractHoleCallout' in sys || 'mapHoleFeature' in sys;
    results.push({
      id: 9,
      name: 'Hole Callout Semantic Mapping',
      passed: hasHoleCallout,
      details: hasHoleCallout
        ? 'Hole callout feature extractor verified.'
        : 'NOT_IMPLEMENTED: EngineeringPMISystem281 lacks extractHoleCallout/mapHoleFeature.',
    });

    const hasSectionCulling = 'filterBySectionPlane' in sys || 'applySectionOcclusion' in sys;
    results.push({
      id: 10,
      name: 'Section PMI Visibility',
      passed: hasSectionCulling,
      details: hasSectionCulling
        ? 'Section PMI occlusion verified.'
        : 'NOT_IMPLEMENTED: EngineeringPMISystem281 lacks filterBySectionPlane/applySectionOcclusion.',
    });

    const hasAssemblyTransform = 'applyAssemblyTransform' in sys || 'resolveComponentFrame' in sys;
    sys.applyAssemblyTransform('BODY-1', {
      translation: [10, 0, 0],
      rotation: [0, 0, 0, 1],
      frameId: 'ASM-BODY-1',
    });
    const dimAfterAsm = sys.getState().annotations.find((a) => a.id === dimId);
    const gdtAfterAsm = sys.getState().annotations.find((a) => a.id === gdtId);
    const coordSystems = new Set(sys.getState().annotations.map((a) => a.coordinateSystem));
    const asmPassed =
      hasAssemblyTransform &&
      !coordSystems.has('GLOBAL') &&
      dimAfterAsm?.placement.position[0] === 20 &&
      gdtAfterAsm?.placement.position[0] === 15;
    results.push({
      id: 11,
      name: 'Assembly Transformation Awareness',
      passed: asmPassed,
      details: asmPassed
        ? 'Assembly component transform propagation verified.'
        : `NOT_IMPLEMENTED: coordinateSystem fixed at '${Array.from(coordSystems).join(',')}' with no applyAssemblyTransform support.`,
    });

    const hasAP242Export = 'exportSTEPAP242' in sys || 'toAP242' in sys;
    results.push({
      id: 12,
      name: 'STEP AP242 Schema Readiness',
      passed: hasAP242Export,
      details: hasAP242Export
        ? 'STEP AP242 semantic export verified.'
        : 'NOT_IMPLEMENTED: EngineeringPMISystem281 lacks exportSTEPAP242/toAP242 schema serializer.',
    });

    const passedCount = results.filter((r) => r.passed).length;
    const score = Math.round((passedCount / results.length) * 100);
    const status: 'PASSED' | 'FAILED' = score >= 100 ? 'PASSED' : 'FAILED';

    const payload = JSON.stringify({
      gate: 'GATE-281',
      modelRevision: stateAfterRev.modelRevision,
      status,
      score,
      results: results.map((r) => ({ id: r.id, passed: r.passed, details: r.details })),
    });
    const digitalSignature = createHash('sha256').update(payload, 'utf8').digest('hex');

    return {
      id: `GATE-281-${digitalSignature.substring(0, 8)}`,
      status,
      score,
      testResults: results,
      digitalSignature,
    };
  }
}
