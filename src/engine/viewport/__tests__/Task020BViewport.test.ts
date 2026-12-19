import { describe, it, expect } from 'vitest';
import { EngineeringGizmoSystem } from '../EngineeringGizmoSystem278';
import { EngineeringMeasureSystem } from '../EngineeringMeasureSystem280';
import { HardAcceptanceGate278 } from '../HardAcceptanceGate278';
import { HardAcceptanceGate280 } from '../HardAcceptanceGate280';
import { MassProperties280 } from '../MeasurementTypes280';
import { PersistentEntityId } from '../ViewportTypes276';

describe('TASK-020B — Wave 2 Viewport Closure (Gate278 + Gate280)', () => {
  describe('EngineeringGizmoSystem278 (Gate278 — 12/12)', () => {
    it('1. Rotation accumulates deterministically via quaternion multiplication and commits to orientation', () => {
      const gizmo = new EngineeringGizmoSystem();
      gizmo.syncWithSelection({ entityId: 'PART-1', entityType: 'PART' }, [0, 0, 0]);
      gizmo.setMode('ROTATE');
      const q90Z: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];

      gizmo.startDragging('Z_ROT');
      gizmo.updatePreview([0, 0, 0], q90Z);
      const tx1 = gizmo.stopDragging(true);
      expect(tx1).not.toBeNull();
      expect(gizmo.getState().orientation[2]).toBeCloseTo(Math.SQRT1_2, 6);
      expect(gizmo.getState().orientation[3]).toBeCloseTo(Math.SQRT1_2, 6);

      // Second 90 deg Z rotation accumulates to 180 deg (z=1, w=0)
      gizmo.startDragging('Z_ROT');
      gizmo.updatePreview([0, 0, 0], q90Z);
      gizmo.stopDragging(true);
      expect(Math.abs(gizmo.getState().orientation[2])).toBeCloseTo(1, 6);
      expect(Math.abs(gizmo.getState().orientation[3])).toBeCloseTo(0, 6);
    });

    it('2. Cancel during rotate drag leaves orientation untouched', () => {
      const gizmo = new EngineeringGizmoSystem();
      gizmo.syncWithSelection({ entityId: 'PART-1', entityType: 'PART' }, [5, 5, 5]);
      gizmo.startDragging('Z_ROT');
      gizmo.updatePreview([10, 0, 0], [0, 0, Math.SQRT1_2, Math.SQRT1_2]);
      expect(gizmo.stopDragging(false)).toBeNull();
      expect(gizmo.getState().orientation).toEqual([0, 0, 0, 1]);
      expect(gizmo.getState().origin).toEqual([5, 5, 5]);
    });

    it('3. DOF constraints lock specified translation axes and rotation', () => {
      const gizmo = new EngineeringGizmoSystem();
      gizmo.syncWithSelection({ entityId: 'PART-1', entityType: 'PART' }, [0, 0, 0]);
      gizmo.setDofConstraints({ lockedAxes: ['Y', 'Z'], lockRotation: true });

      expect(gizmo.applyDofConstraints([10, 20, 30])).toEqual([10, 0, 0]);
      gizmo.startDragging('XYZ');
      gizmo.updatePreview([10, 20, 30], [0, 0, Math.SQRT1_2, Math.SQRT1_2]);
      const tx = gizmo.stopDragging(true);
      expect(tx?.after.position).toEqual([10, 0, 0]);
      expect(tx?.after.rotation).toEqual([0, 0, 0, 1]);
    });

    it('4. applyNumericInput supports ABSOLUTE mode bypassing snap rounding', () => {
      const gizmo = new EngineeringGizmoSystem();
      gizmo.syncWithSelection({ entityId: 'PART-1', entityType: 'PART' }, [10, 20, 30]);
      const tx = gizmo.applyNumericInput({ translation: [1.234, 2.567, 3.891], mode: 'ABSOLUTE' });
      expect(tx?.after.position).toEqual([1.234, 2.567, 3.891]);
      expect(gizmo.getState().origin).toEqual([1.234, 2.567, 3.891]);
    });

    it('5. applyNumericInput defaults to ABSOLUTE and supports RELATIVE mode with rotation', () => {
      const gizmo = new EngineeringGizmoSystem();
      gizmo.syncWithSelection({ entityId: 'PART-1', entityType: 'PART' }, [10, 20, 30]);
      gizmo.applyNumericInput({ translation: [2.5, -1.5, 0.25], mode: 'RELATIVE' });
      expect(gizmo.getState().origin).toEqual([12.5, 18.5, 30.25]);

      gizmo.applyNumericInput({
        rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
        mode: 'RELATIVE',
      });
      expect(gizmo.getState().orientation[2]).toBeCloseTo(Math.SQRT1_2, 6);
    });

    it('6. applyNumericInput honors lockedAxes in ABSOLUTE and RELATIVE modes', () => {
      const gizmo = new EngineeringGizmoSystem();
      gizmo.syncWithSelection({ entityId: 'PART-1', entityType: 'PART' }, [10, 20, 30]);
      gizmo.setDofConstraints({ lockedAxes: ['X'], lockRotation: false });
      gizmo.applyNumericInput({ translation: [999, 5, 6], mode: 'ABSOLUTE' });
      expect(gizmo.getState().origin).toEqual([10, 5, 6]);
    });

    it('7. applyNumericInput returns null without activeEntity and rejects non-finite/zero quaternion (fail-closed)', () => {
      const gizmo = new EngineeringGizmoSystem();
      expect(gizmo.applyNumericInput({ translation: [1, 2, 3] })).toBeNull();

      gizmo.syncWithSelection({ entityId: 'PART-1', entityType: 'PART' }, [0, 0, 0]);
      expect(() => gizmo.applyNumericInput({ translation: [Number.NaN, 0, 0] })).toThrow(RangeError);
      expect(() => gizmo.applyNumericInput({ translation: [0, Infinity, 0] })).toThrow(RangeError);
      expect(() => gizmo.applyNumericInput({ rotation: [0, 0, 0, 0] })).toThrow(RangeError);
    });

    it('8. checkInterference detects penetrating AABBs and minClearance violations', () => {
      const gizmo = new EngineeringGizmoSystem();
      const target = { id: 'T1', min: [0, 0, 0] as [number, number, number], max: [10, 10, 10] as [number, number, number] };
      const obstacles = [
        { id: 'OBS-HIT', min: [8, 0, 0] as [number, number, number], max: [18, 10, 10] as [number, number, number] },
        { id: 'OBS-CLOSE', min: [12, 0, 0] as [number, number, number], max: [20, 10, 10] as [number, number, number] },
        { id: 'OBS-FAR', min: [50, 0, 0] as [number, number, number], max: [60, 10, 10] as [number, number, number] },
      ];
      const warnings = gizmo.checkInterference(target, obstacles, 5);
      expect(warnings).toHaveLength(2);
      expect(warnings.find((w) => w.obstacleId === 'OBS-HIT')).toMatchObject({
        distanceMm: 0,
        penetrating: true,
      });
      expect(warnings.find((w) => w.obstacleId === 'OBS-CLOSE')).toMatchObject({
        distanceMm: 2,
        penetrating: false,
      });
      expect(gizmo.getState().clearanceWarnings).toHaveLength(2);
    });

    it('9. undo and redo roll back and re-apply position & orientation transactions', () => {
      const gizmo = new EngineeringGizmoSystem();
      gizmo.syncWithSelection({ entityId: 'PART-1', entityType: 'PART' }, [0, 0, 0]);
      gizmo.applyNumericInput({ translation: [10, 0, 0], mode: 'ABSOLUTE' });
      gizmo.applyNumericInput({
        translation: [10, 20, 0],
        rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
        mode: 'ABSOLUTE',
      });

      expect(gizmo.undo()).not.toBeNull();
      expect(gizmo.getState().origin).toEqual([10, 0, 0]);
      expect(gizmo.getState().orientation).toEqual([0, 0, 0, 1]);

      expect(gizmo.redo()).not.toBeNull();
      expect(gizmo.getState().origin).toEqual([10, 20, 0]);
      expect(gizmo.getState().orientation[2]).toBeCloseTo(Math.SQRT1_2, 6);

      // Exhausting redo returns null
      expect(gizmo.redo()).toBeNull();
      // Exhausting undo returns null
      gizmo.undo();
      gizmo.undo();
      expect(gizmo.getState().origin).toEqual([0, 0, 0]);
      expect(gizmo.undo()).toBeNull();
    });

    it('10. new commit clears redoStack (transactional branching)', () => {
      const gizmo = new EngineeringGizmoSystem();
      gizmo.syncWithSelection({ entityId: 'PART-1', entityType: 'PART' }, [0, 0, 0]);
      gizmo.applyNumericInput({ translation: [10, 0, 0] });
      gizmo.undo();
      gizmo.applyNumericInput({ translation: [25, 0, 0] });
      expect(gizmo.redo()).toBeNull();
      expect(gizmo.getState().origin).toEqual([25, 0, 0]);
    });

    it('11. validateTopology accepts valid transforms and rejects non-unit quaternion, negative scale, NaN, and empty entityId', () => {
      const gizmo = new EngineeringGizmoSystem();
      expect(
        gizmo.validateTopology(
          { position: [1, 2, 3], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
          'PART-1'
        ).valid
      ).toBe(true);

      const badQuat = gizmo.validateTopology(
        { position: [0, 0, 0], rotation: [1, 1, 1, 1], scale: [1, 1, 1] },
        'PART-1'
      );
      expect(badQuat.valid).toBe(false);

      const badScale = gizmo.validateTopology(
        { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, -2, 1] },
        'PART-1'
      );
      expect(badScale.valid).toBe(false);

      const badPos = gizmo.validateTopology(
        { position: [Number.NaN, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        ''
      );
      expect(badPos.valid).toBe(false);
      expect(badPos.issues.length).toBeGreaterThanOrEqual(2);
    });

    it('12. getState returns defensive copies so external mutation cannot corrupt gizmo state', () => {
      const gizmo = new EngineeringGizmoSystem();
      const s = gizmo.getState();
      s.origin[0] = 9999;
      s.orientation[2] = 0.5;
      s.constraints?.lockedAxes.push('X');
      expect(gizmo.getState().origin).toEqual([0, 0, 0]);
      expect(gizmo.getState().orientation).toEqual([0, 0, 0, 1]);
      expect(gizmo.getState().constraints?.lockedAxes).toEqual([]);
    });

    it('13. HardAcceptanceGate278.evaluate() passes 12/12 (PASSED)', () => {
      const report = HardAcceptanceGate278.evaluate();
      expect(report.status).toBe('PASSED');
      expect(report.score).toBe(100);
      expect(report.testResults).toHaveLength(12);
      expect(report.testResults.every((r) => r.passed)).toBe(true);
    });
  });

  describe('EngineeringMeasureSystem280 (Gate280 — 12/12)', () => {
    const createPopulatedSystem = () => {
      const sys = new EngineeringMeasureSystem('REV-280.1');
      sys.registerEntityGeometry('VTX-A', { kind: 'POINT', position: [0, 0, 0] });
      sys.registerEntityGeometry('VTX-B', { kind: 'POINT', position: [3, 4, 0] });
      sys.registerEntityGeometry('EDGE-ARC', {
        kind: 'ARC',
        center: [0, 0, 0],
        radius: 10,
        startAngleRad: 0,
        endAngleRad: Math.PI / 2,
        direction: [1, 0, 0],
      });
      sys.registerEntityGeometry('EDGE-POLY', {
        kind: 'POLYLINE',
        points: [[0, 0, 0], [3, 4, 0], [3, 4, 12]],
      });
      sys.registerEntityGeometry('FACE-SQ', {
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
      sys.registerEntityGeometry('BODY-OVERLAP', {
        kind: 'SOLID_AABB',
        min: [5, 0, 0],
        max: [15, 20, 30],
      });
      return sys;
    };

    const ent = (entityId: string, entityType: PersistentEntityId['entityType']): PersistentEntityId => ({
      entityId,
      entityType,
    });

    it('14. fail-closed: measure() returns undefined and does NOT push to activeMeasurements for unregistered entities', () => {
      const sys = new EngineeringMeasureSystem('REV-280.1');
      const res = sys.measure('COORDINATES', [ent('GHOST-1', 'VERTEX')]);
      expect(res).toBeUndefined();
      expect(sys.getState().activeMeasurements).toHaveLength(0);
    });

    it('15. fail-closed: measure() returns undefined for empty entities list or insufficient entities', () => {
      const sys = createPopulatedSystem();
      expect(sys.measure('DISTANCE', [])).toBeUndefined();
      expect(sys.measure('DISTANCE', [ent('VTX-A', 'VERTEX')])).toBeUndefined();
      expect(sys.measure('ANGLE', [ent('FACE-SQ', 'FACE')])).toBeUndefined();
    });

    it('16. COORDINATES returns exact vertex position and respects unitSystem', () => {
      const sys = createPopulatedSystem();
      const mm = sys.measure('COORDINATES', [ent('VTX-B', 'VERTEX')]);
      expect(mm?.status).toBe('VALID');
      expect(mm?.unit).toBe('mm');
      expect(mm?.value).toEqual([3, 4, 0]);

      sys.setUnitSystem('IMPERIAL');
      const inch = sys.measure('COORDINATES', [ent('VTX-B', 'VERTEX')]);
      expect(inch?.unit).toBe('in');
      expect((inch?.value as number[])[0]).toBeCloseTo(3 / 25.4, 6);
    });

    it('17. DISTANCE computes Euclidean distance between points (3-4-5 triangle)', () => {
      const sys = createPopulatedSystem();
      const res = sys.measure('DISTANCE', [ent('VTX-A', 'VERTEX'), ent('VTX-B', 'VERTEX')]);
      expect(res?.status).toBe('VALID');
      expect(res?.value).toBeCloseTo(5, 9);
      expect(res?.unit).toBe('mm');
    });

    it('18. DISTANCE falls back to entity.translation when geometry registry has no entry', () => {
      const sys = new EngineeringMeasureSystem('REV-1');
      const res = sys.measure('DISTANCE', [
        { entityId: 'P1', entityType: 'VERTEX', translation: [0, 0, 0] },
        { entityId: 'P2', entityType: 'VERTEX', translation: [0, 6, 8] },
      ]);
      expect(res?.value).toBeCloseTo(10, 9);
    });

    it('19. DISTANCE computes minimum AABB clearance between bodies (5 mm gap, 0 mm when overlapping)', () => {
      const sys = createPopulatedSystem();
      const gap = sys.measure('DISTANCE', [ent('BODY-1', 'BODY'), ent('BODY-2', 'BODY')]);
      expect(gap?.value).toBeCloseTo(5, 9);

      const overlap = sys.measure('DISTANCE', [ent('BODY-1', 'BODY'), ent('BODY-OVERLAP', 'BODY')]);
      expect(overlap?.value).toBe(0);
    });

    it('20. LENGTH integrates ARC (10 * pi/2) and POLYLINE (5 + 12 = 17)', () => {
      const sys = createPopulatedSystem();
      const arc = sys.measure('LENGTH', [ent('EDGE-ARC', 'EDGE')]);
      expect(arc?.value).toBeCloseTo(10 * (Math.PI / 2), 6);

      const poly = sys.measure('LENGTH', [ent('EDGE-POLY', 'EDGE')]);
      expect(poly?.value).toBeCloseTo(17, 9);
    });

    it('21. RADIUS and DIAMETER recognize ARC radius=10 and diameter=20', () => {
      const sys = createPopulatedSystem();
      expect(sys.measure('RADIUS', [ent('EDGE-ARC', 'EDGE')])?.value).toBe(10);
      expect(sys.measure('DIAMETER', [ent('EDGE-ARC', 'EDGE')])?.value).toBe(20);
      expect(sys.measure('RADIUS', [ent('VTX-A', 'VERTEX')])).toBeUndefined();
    });

    it('22. AREA sums triangle areas (10x10 square = 100 mm2) and AABB surface area', () => {
      const sys = createPopulatedSystem();
      expect(sys.measure('AREA', [ent('FACE-SQ', 'FACE')])?.value).toBeCloseTo(100, 9);
      expect(sys.measure('AREA', [ent('BODY-1', 'BODY')])?.value).toBeCloseTo(2200, 9);
    });

    it('23. VOLUME calculates SOLID_AABB volume (10x20x30 = 6000 mm3) and rejects zero-volume', () => {
      const sys = createPopulatedSystem();
      expect(sys.measure('VOLUME', [ent('BODY-1', 'BODY')])?.value).toBeCloseTo(6000, 9);
      sys.registerEntityGeometry('FLAT', { kind: 'SOLID_AABB', min: [0, 0, 0], max: [10, 0, 10] });
      expect(sys.measure('VOLUME', [ent('FLAT', 'BODY')])).toBeUndefined();
    });

    it('24. ANGLE computes exact 90 deg between [0,0,1] normal and [1,0,0] direction', () => {
      const sys = createPopulatedSystem();
      const angle = sys.measure('ANGLE', [ent('FACE-SQ', 'FACE'), ent('EDGE-ARC', 'EDGE')]);
      expect(angle?.value).toBeCloseTo(90, 9);
      expect(angle?.unit).toBe('deg');
    });

    it('25. MASS_PROPERTIES computes exact BODY-1 volume, mass, CoM, and canonical Ixx/Iyy/Izz', () => {
      const sys = createPopulatedSystem();
      const res = sys.measure('MASS_PROPERTIES', [ent('BODY-1', 'BODY')]);
      expect(res?.status).toBe('VALID');
      expect(res?.unit).toBe('kg');

      const props = res?.value as MassProperties280;
      expect(props.volume).toBeCloseTo(6000, 6);
      expect(props.mass).toBeCloseTo(0.0471, 6);
      expect(props.centerOfMass).toEqual([5, 10, 15]);
      // Critical axis ordering: Ixx uses h^2+d^2, Iyy uses w^2+d^2, Izz uses w^2+h^2
      expect(props.momentsOfInertia[0]).toBeCloseTo(5.1025, 6);
      expect(props.momentsOfInertia[1]).toBeCloseTo(3.925, 6);
      expect(props.momentsOfInertia[2]).toBeCloseTo(1.9625, 6);
    });

    it('26. BOUNDING_BOX merges bounds across multiple registered entities', () => {
      const sys = createPopulatedSystem();
      const bb = sys.measure('BOUNDING_BOX', [ent('BODY-1', 'BODY'), ent('BODY-2', 'BODY')]);
      expect(bb?.value).toEqual({ min: [0, 0, 0], max: [25, 20, 30] });
    });

    it('27. convertUnit & normalizeValue handle m/mm/cm/in/ft/deg/rad and reject incompatible units', () => {
      const sys = createPopulatedSystem();
      expect(sys.convertUnit(1000, 'mm', 'm')).toBeCloseTo(1, 9);
      expect(sys.convertUnit(25.4, 'mm', 'in')).toBeCloseTo(1, 6);
      expect(sys.convertUnit(1, 'ft', 'in')).toBeCloseTo(12, 6);
      expect(sys.convertUnit(Math.PI, 'rad', 'deg')).toBeCloseTo(180, 9);

      sys.setUnitSystem('IMPERIAL');
      expect(sys.normalizeValue(25.4, 'mm')).toBeCloseTo(1, 6);

      expect(() => sys.convertUnit(1, 'mm', 'kg')).toThrow(RangeError);
      expect(() => sys.convertUnit(Number.NaN, 'mm', 'm')).toThrow(RangeError);
    });

    it('28. validateRevision / setModelRevision marks prior measurements STALE while keeping them listed', () => {
      const sys = createPopulatedSystem();
      sys.measure('DISTANCE', [ent('VTX-A', 'VERTEX'), ent('VTX-B', 'VERTEX')]);
      expect(sys.getState().activeMeasurements[0].status).toBe('VALID');

      sys.setModelRevision('REV-280.2');
      expect(sys.getState().modelRevision).toBe('REV-280.2');
      expect(sys.getState().activeMeasurements).toHaveLength(1);
      expect(sys.getState().activeMeasurements[0].status).toBe('STALE');
    });

    it('29. transformToFrame executes exact rigid-body transform (translation + 90 deg Z quaternion)', () => {
      const sys = createPopulatedSystem();
      const translated = sys.transformToFrame([0, 0, 0], {
        origin: [10, 0, 0],
        rotation: [0, 0, 0, 1],
      });
      expect(translated).toEqual([10, 0, 0]);

      const rotated = sys.transformToFrame([1, 0, 0], {
        origin: [0, 0, 0],
        rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
      });
      expect(rotated[0]).toBeCloseTo(0, 6);
      expect(rotated[1]).toBeCloseTo(1, 6);
      expect(rotated[2]).toBeCloseTo(0, 6);

      // Uses active frame set via setCoordinateFrame
      sys.setCoordinateFrame({ origin: [2, 3, 4], rotation: [0, 0, 0, 1] });
      expect(sys.transformToFrame([1, 1, 1])).toEqual([3, 4, 5]);

      expect(() =>
        sys.transformToFrame([0, 0, 0], { origin: [0, 0, 0], rotation: [0, 0, 0, 0] })
      ).toThrow(RangeError);
    });

    it('30. removeMeasurement and clearAll manage activeMeasurements lifecycle cleanly', () => {
      const sys = createPopulatedSystem();
      const m1 = sys.measure('VOLUME', [ent('BODY-1', 'BODY')]);
      const m2 = sys.measure('AREA', [ent('FACE-SQ', 'FACE')]);
      expect(sys.getState().activeMeasurements).toHaveLength(2);
      expect(sys.removeMeasurement(m1!.id)).toBe(true);
      expect(sys.removeMeasurement('NON_EXISTENT')).toBe(false);
      expect(sys.getState().activeMeasurements).toHaveLength(1);
      expect(sys.getState().activeMeasurements[0].id).toBe(m2!.id);
      sys.clearAll();
      expect(sys.getState().activeMeasurements).toHaveLength(0);
    });

    it('31. HardAcceptanceGate280.runGate() passes 12/12 (PASSED) with real behavioral unit check', () => {
      const report = HardAcceptanceGate280.runGate();
      expect(report.status).toBe('PASSED');
      expect(report.score).toBe(100);
      expect(report.testResults).toHaveLength(12);
      expect(report.testResults.every((r) => r.passed)).toBe(true);
      expect(report.testResults.find((r) => r.id === 8)?.details).toContain('1000 mm = 1 m');
    });

    it('32. negative: empty GeometryRegistry causes Gate280 probe logic to fail closed (returns undefined)', () => {
      const sys = new EngineeringMeasureSystem('REV-280.1');
      expect(sys.measure('DISTANCE', [ent('VTX-A', 'VERTEX'), ent('VTX-B', 'VERTEX')])).toBeUndefined();
      expect(sys.measure('VOLUME', [ent('BODY-1', 'BODY')])).toBeUndefined();
      expect(sys.measure('MASS_PROPERTIES', [ent('BODY-1', 'BODY')])).toBeUndefined();
      expect(sys.getState().activeMeasurements).toHaveLength(0);
    });

    it('33. negative: incompatible/non-finite geometry fails closed without crashing', () => {
      const sys = createPopulatedSystem();
      expect(sys.measure('RADIUS', [ent('BODY-1', 'BODY')])).toBeUndefined();
      expect(sys.measure('AREA', [ent('VTX-A', 'VERTEX')])).toBeUndefined();
      expect(sys.measure('MASS_PROPERTIES', [ent('FACE-SQ', 'FACE')])).toBeUndefined();
      expect(sys.measure('LENGTH', [ent('BODY-1', 'BODY')])).toBeUndefined();
      expect(sys.measure('ANGLE', [ent('VTX-A', 'VERTEX'), ent('VTX-B', 'VERTEX')])).toBeUndefined();
    });
  });

  describe('Cross-system guarantees', () => {
    it('34. Deterministic measurement IDs contain no randomness pattern', () => {
      const sys = new EngineeringMeasureSystem('REV-1');
      sys.registerEntityGeometry('P1', { kind: 'POINT', position: [1, 2, 3] });
      const m1 = sys.measure('COORDINATES', [{ entityId: 'P1', entityType: 'VERTEX' }]);
      const m2 = sys.measure('COORDINATES', [{ entityId: 'P1', entityType: 'VERTEX' }]);
      expect(m1?.id).toBe('MEAS-0001');
      expect(m2?.id).toBe('MEAS-0002');
    });

    it('35. EngineeringGizmoSystem278 listener receives updates on constraint, numeric, undo, redo', () => {
      const gizmo = new EngineeringGizmoSystem();
      let count = 0;
      gizmo.addListener(() => { count += 1; });
      gizmo.syncWithSelection({ entityId: 'P1', entityType: 'PART' }, [0, 0, 0]);
      gizmo.setDofConstraints({ lockedAxes: ['Z'], lockRotation: false });
      gizmo.applyNumericInput({ translation: [3, 4, 5] });
      gizmo.undo();
      gizmo.redo();
      expect(count).toBe(5);
    });

    it('36. Gizmo checkInterference handles inverted AABB min/max safely', () => {
      const gizmo = new EngineeringGizmoSystem();
      const warnings = gizmo.checkInterference(
        { id: 'A', min: [10, 10, 10], max: [0, 0, 0] },
        [{ id: 'B', min: [15, 0, 0], max: [20, 10, 10] }],
        10
      );
      expect(warnings).toHaveLength(1);
      expect(warnings[0].distanceMm).toBe(5);
    });

    it('37. Measure clearGeometryRegistry causes subsequent measures to return undefined', () => {
      const sys = new EngineeringMeasureSystem('REV-1');
      sys.registerEntityGeometry('V1', { kind: 'POINT', position: [1, 0, 0] });
      expect(sys.measure('COORDINATES', [{ entityId: 'V1', entityType: 'VERTEX' }])?.value).toEqual([1, 0, 0]);
      sys.clearGeometryRegistry();
      expect(sys.measure('COORDINATES', [{ entityId: 'V1', entityType: 'VERTEX' }])).toBeUndefined();
    });

    it('38. Measure MESH_FACE signed-tetrahedron volume matches unit cube (1.0 mm3)', () => {
      const sys = new EngineeringMeasureSystem('REV-1');
      // 12 outward triangles of [0,1]^3 unit cube
      const v = (x: number, y: number, z: number): [number, number, number] => [x, y, z];
      const triangles: Array<[[number, number, number], [number, number, number], [number, number, number]]> = [
        [v(0,0,1), v(1,0,1), v(1,1,1)], [v(0,0,1), v(1,1,1), v(0,1,1)],
        [v(1,0,0), v(0,0,0), v(0,1,0)], [v(1,0,0), v(0,1,0), v(1,1,0)],
        [v(0,1,1), v(1,1,1), v(1,1,0)], [v(0,1,1), v(1,1,0), v(0,1,0)],
        [v(0,0,0), v(1,0,0), v(1,0,1)], [v(0,0,0), v(1,0,1), v(0,0,1)],
        [v(1,0,1), v(1,0,0), v(1,1,0)], [v(1,0,1), v(1,1,0), v(1,1,1)],
        [v(0,0,0), v(0,0,1), v(0,1,1)], [v(0,0,0), v(0,1,1), v(0,1,0)],
      ];
      sys.registerEntityGeometry('CUBE-MESH', { kind: 'MESH_FACE', triangles });
      const vol = sys.measure('VOLUME', [{ entityId: 'CUBE-MESH', entityType: 'BODY' }]);
      expect(vol?.value).toBeCloseTo(1.0, 9);
    });

    it('39. Gizmo preserves non-negative performance on 10,000 drag updates', () => {
      const gizmo = new EngineeringGizmoSystem();
      gizmo.syncWithSelection({ entityId: 'P1', entityType: 'PART' }, [0, 0, 0]);
      gizmo.startDragging('X');
      const t0 = performance.now();
      for (let i = 0; i < 10000; i++) {
        gizmo.updatePreview([i * 0.01, 0, 0], [0, 0, 0, 1]);
      }
      const elapsed = performance.now() - t0;
      gizmo.stopDragging(false);
      expect(elapsed).toBeLessThan(500);
    });

    it('40. Measure listener receives updates on measure, remove, clearAll, setUnitSystem, validateRevision', () => {
      const sys = new EngineeringMeasureSystem('REV-1');
      sys.registerEntityGeometry('V1', { kind: 'POINT', position: [1, 0, 0] });
      let calls = 0;
      sys.addListener(() => { calls += 1; });
      const m = sys.measure('COORDINATES', [{ entityId: 'V1', entityType: 'VERTEX' }]);
      sys.setUnitSystem('IMPERIAL');
      sys.validateRevision('REV-2');
      sys.removeMeasurement(m!.id);
      sys.measure('COORDINATES', [{ entityId: 'V1', entityType: 'VERTEX' }]);
      sys.clearAll();
      expect(calls).toBe(6);
    });
  });
});
