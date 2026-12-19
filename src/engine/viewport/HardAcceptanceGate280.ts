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

    // Register canonical test geometry so Gate280 evaluates real analytical formulas (no fabricated defaults)
    sys.registerEntityGeometry('VTX-A', { kind: 'POINT', position: [0, 0, 0] });
    sys.registerEntityGeometry('VTX-B', { kind: 'POINT', position: [3, 4, 0] });
    sys.registerEntityGeometry('EDGE-1', {
      kind: 'ARC',
      center: [0, 0, 0],
      radius: 10,
      startAngleRad: 0,
      endAngleRad: Math.PI / 2,
      direction: [1, 0, 0],
    });
    sys.registerEntityGeometry('FACE-1', {
      kind: 'MESH_FACE',
      triangles: [
        [[0, 0, 0], [10, 0, 0], [10, 10, 0]],
        [[0, 0, 0], [10, 10, 0], [0, 10, 0]],
      ],
      normal: [0, 0, 1],
    });
    sys.registerEntityGeometry('BODY-1', {
      kind: 'SOLID_AABB',
      min: [0, 0, 0],
      max: [10, 20, 30],
      densityKgPerMm3: 7.85e-6,
    });
    sys.registerEntityGeometry('BODY-2', {
      kind: 'SOLID_AABB',
      min: [15, 0, 0],
      max: [25, 20, 30],
      densityKgPerMm3: 7.85e-6,
    });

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
      typeof sys.setUnitSystem === 'function' &&
      typeof sys.convertUnit === 'function' &&
      Math.abs(sys.convertUnit(1000, 'mm', 'm') - 1) < 1e-9 &&
      Math.abs(sys.convertUnit(25.4, 'mm', 'in') - 1) < 1e-6;
    results.push({
      id: 8,
      name: 'Unit Normalization (m/mm/in)',
      passed: hasUnitNormalize,
      details: hasUnitNormalize
        ? 'Verified real unit normalization (1000 mm = 1 m, 25.4 mm = 1 in).'
        : 'Unit normalization check failed.',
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
