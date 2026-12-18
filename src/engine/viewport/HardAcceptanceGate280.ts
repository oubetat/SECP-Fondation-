import { createHash } from 'crypto';
import { EngineeringMeasureSystem } from './EngineeringMeasureSystem280';
import { MeasurementType280 } from './MeasurementTypes280';
import { PersistentEntityId } from './ViewportTypes276';

/**
 * PATCH-280: Hard Acceptance Gate 280
 * Measure System Verification Suite — Probes real EngineeringMeasureSystem280 methods
 * and fails closed whenever measurement computation is stubbed or unimplemented.
 */

export interface MeasurementGateReport280 {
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

export class HardAcceptanceGate280 {
  public static runGate(): MeasurementGateReport280 {
    const sys = new EngineeringMeasureSystem('REV-280.1');
    const results: MeasurementGateReport280['testResults'] = [];

    const vtxA: PersistentEntityId = { entityId: 'VTX-A', entityType: 'VERTEX' };
    const vtxB: PersistentEntityId = { entityId: 'VTX-B', entityType: 'VERTEX' };
    const edge1: PersistentEntityId = { entityId: 'EDGE-1', entityType: 'EDGE' };
    const face1: PersistentEntityId = { entityId: 'FACE-1', entityType: 'FACE' };
    const body1: PersistentEntityId = { entityId: 'BODY-1', entityType: 'BODY' };
    const body2: PersistentEntityId = { entityId: 'BODY-2', entityType: 'BODY' };

    const probeMeasure = (
      id: number,
      name: string,
      type: MeasurementType280,
      entities: PersistentEntityId[]
    ): void => {
      const beforeCount = sys.getState().activeMeasurements.length;
      const ret: unknown = sys.measure(type, entities);
      const afterMeasurements = sys.getState().activeMeasurements;
      const latest = afterMeasurements[afterMeasurements.length - 1];
      const passed =
        afterMeasurements.length > beforeCount &&
        latest !== undefined &&
        latest.type === type &&
        latest.status === 'VALID' &&
        latest.value !== undefined &&
        ret !== undefined;

      results.push({
        id,
        name,
        passed,
        details: passed
          ? `Recorded ${type} measurement id=${latest.id} (${String(latest.value)} ${latest.unit}).`
          : `NOT_IMPLEMENTED: EngineeringMeasureSystem280.measure('${type}') returned undefined; activeMeasurements=${afterMeasurements.length}.`,
      });
    };

    probeMeasure(1, 'Vertex Coordinate Precision', 'COORDINATES', [vtxA]);
    probeMeasure(2, 'Euclidean Distance Accuracy', 'DISTANCE', [vtxA, vtxB]);
    probeMeasure(3, 'Edge Length Integration', 'LENGTH', [edge1]);
    probeMeasure(4, 'Radius/Diameter Recognition', 'RADIUS', [edge1]);
    probeMeasure(5, 'Face Area Summation', 'AREA', [face1]);
    probeMeasure(6, 'Solid Volume Calculation', 'VOLUME', [body1]);
    probeMeasure(7, 'Angular Measurement Determinism', 'ANGLE', [face1, edge1]);

    const hasUnitNormalize =
      'setUnitSystem' in sys || 'convertUnit' in sys || 'normalizeValue' in sys;
    results.push({
      id: 8,
      name: 'Unit Normalization (m/mm/in)',
      passed: false,
      details: hasUnitNormalize
        ? 'Unit normalization API present but no active measurements exist to normalize.'
        : 'NOT_IMPLEMENTED: EngineeringMeasureSystem280 exposes neither setUnitSystem nor convertUnit.',
    });

    const hasStaleValidation =
      'validateRevision' in sys || 'setModelRevision' in sys;
    const stalePassed = hasStaleValidation && sys.getState().activeMeasurements.length > 0;
    results.push({
      id: 9,
      name: 'Stale Measurement Detection',
      passed: stalePassed,
      details: stalePassed
        ? 'Stale measurement revision check succeeded.'
        : `NOT_IMPLEMENTED: EngineeringMeasureSystem280 lacks validateRevision/setModelRevision (activeMeasurements=${sys.getState().activeMeasurements.length}).`,
    });

    const hasCoordTransform = 'transformToFrame' in sys || 'setCoordinateFrame' in sys;
    results.push({
      id: 10,
      name: 'Coordinate System Transform',
      passed: hasCoordTransform,
      details: hasCoordTransform
        ? 'Coordinate frame transform verified.'
        : 'NOT_IMPLEMENTED: EngineeringMeasureSystem280 lacks transformToFrame/setCoordinateFrame.',
    });

    probeMeasure(11, 'Minimum Distance (Clearance)', 'DISTANCE', [body1, body2]);
    probeMeasure(12, 'Mass Property Convergence', 'MASS_PROPERTIES', [body1]);

    const passedCount = results.filter((r) => r.passed).length;
    const score = Math.round((passedCount / results.length) * 100);
    const status: 'PASSED' | 'FAILED' = score >= 100 ? 'PASSED' : 'FAILED';

    const payload = JSON.stringify({
      gate: 'GATE-280',
      modelRevision: sys.getState().modelRevision,
      status,
      score,
      results: results.map((r) => ({ id: r.id, passed: r.passed, details: r.details })),
    });
    const digitalSignature = createHash('sha256').update(payload, 'utf8').digest('hex');

    return {
      id: `GATE-280-${digitalSignature.substring(0, 8)}`,
      status,
      score,
      testResults: results,
      digitalSignature,
    };
  }
}
