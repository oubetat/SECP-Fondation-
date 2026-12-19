import { describe, it, expect } from 'vitest';
import { EngineeringPMISystem } from '../EngineeringPMISystem281';
import { HardAcceptanceGate281 } from '../HardAcceptanceGate281';
import { EngineeringDrawingSystem } from '../EngineeringDrawingSystem282';
import { HardAcceptanceGate282 } from '../HardAcceptanceGate282';
import { DimensionPMIData, DatumPMIData, GDTData } from '../PMITypes281';
import { MeasurementResult280 } from '../MeasurementTypes280';
import { SectionPlane279 } from '../SectionTypes279';
import { PersistentEntityId } from '../ViewportTypes276';
import { Triangle3D_282, Vec3_282 } from '../DrawingTypes282';

const faceA: PersistentEntityId = { entityId: 'FACE-A', entityType: 'FACE', parentBodyId: 'BODY-1' };
const faceB: PersistentEntityId = { entityId: 'FACE-B', entityType: 'FACE', parentBodyId: 'BODY-2' };
const edge1: PersistentEntityId = { entityId: 'EDGE-1', entityType: 'EDGE', parentBodyId: 'BODY-1' };

const makePlane = (
  origin: Vec3_282 = [0, 0, 0],
  normal: Vec3_282 = [0, 0, 1],
  offset = 0,
  flip = false
): SectionPlane279 => ({
  id: 'SEC-1',
  name: 'Cut-Z',
  origin,
  normal,
  offset,
  flip,
  active: true,
  locked: false,
});

const makeCubeTriangles = (half = 1): Triangle3D_282[] => {
  const s = half;
  const v000: Vec3_282 = [-s, -s, -s];
  const v100: Vec3_282 = [s, -s, -s];
  const v110: Vec3_282 = [s, s, -s];
  const v010: Vec3_282 = [-s, s, -s];
  const v001: Vec3_282 = [-s, -s, s];
  const v101: Vec3_282 = [s, -s, s];
  const v111: Vec3_282 = [s, s, s];
  const v011: Vec3_282 = [-s, s, s];

  return [
    // -Z (outward normal -Z)
    [v000, v110, v100],
    [v000, v010, v110],
    // +Z (outward normal +Z)
    [v001, v101, v111],
    [v001, v111, v011],
    // -Y (outward normal -Y)
    [v000, v100, v101],
    [v000, v101, v001],
    // +Y (outward normal +Y)
    [v010, v111, v110],
    [v010, v011, v111],
    // -X (outward normal -X)
    [v000, v001, v011],
    [v000, v011, v010],
    // +X (outward normal +X)
    [v100, v110, v111],
    [v100, v111, v101],
  ];
};

describe('TASK-020D — EngineeringPMISystem281 (Gate281) & EngineeringDrawingSystem282 (Gate282)', () => {
  describe('PMI ID generation & UI compatibility (Professional3DViewportPanel:966)', () => {
    it('creates unique PMI-prefixed IDs without Math.random() and allows NOTE with empty entities []', () => {
      const sys = new EngineeringPMISystem('REV-1');
      const id1 = sys.addAnnotation('NOTE', [], { text: 'New Manufacturing Note' });
      const id2 = sys.addAnnotation('NOTE', [], { text: 'Second Note' });
      expect(id1.startsWith('PMI-')).toBe(true);
      expect(id2.startsWith('PMI-')).toBe(true);
      expect(id1).not.toBe(id2);

      const state = sys.getState();
      expect(state.annotations).toHaveLength(2);
      expect(state.annotations[0].referencedEntities).toEqual([]);
      expect(state.annotations[0].coordinateSystem).toBe('GLOBAL');
      expect(state.annotations[0].placement.position).toEqual([0, 0, 0]);
    });
  });

  describe('Gate281 #7 — Measurement Integration Accuracy', () => {
    const validMeas: MeasurementResult280 = {
      id: 'MEAS-1',
      type: 'DIAMETER',
      value: 16.5,
      unit: 'mm',
      entities: [faceA],
      revision: 'REV-1',
      status: 'VALID',
      precision: 3,
      timestamp: '2026-12-19T00:00:00Z',
    };

    it('links measurement kernel and creates DIMENSION annotation with exact value/unit/tolerances', () => {
      const sys = new EngineeringPMISystem('REV-1');
      const fakeKernel = { measure: () => validMeas };
      sys.linkMeasurementKernel(fakeKernel);
      expect(sys.getMeasurementKernel()).toBe(fakeKernel);

      const id = sys.createFromMeasurement(validMeas, {
        tolerancePlus: 0.05,
        toleranceMinus: -0.02,
        isDriving: true,
        position: [1, 2, 3],
      });
      const ann = sys.getState().annotations.find((a) => a.id === id)!;
      expect(ann.type).toBe('DIMENSION');
      expect(ann.semanticData.nominal).toBeCloseTo(16.5, 9);
      expect(ann.semanticData.tolerancePlus).toBeCloseTo(0.05, 9);
      expect(ann.semanticData.toleranceMinus).toBeCloseTo(-0.02, 9);
      expect(ann.semanticData.unit).toBe('mm');
      expect(ann.semanticData.isDriving).toBe(true);
      expect(ann.semanticData.measurementId).toBe('MEAS-1');
      expect(ann.placement.position).toEqual([1, 2, 3]);
      expect(ann.status).toBe('VALID');
    });

    it('flags annotation STALE when measurement revision differs from PMI modelRevision', () => {
      const sys = new EngineeringPMISystem('REV-2');
      const id = sys.createFromMeasurement({ ...validMeas, revision: 'REV-1' });
      const ann = sys.getState().annotations.find((a) => a.id === id)!;
      expect(ann.status).toBe('STALE');
      expect(ann.revision).toBe('REV-1');
    });

    it('throws RangeError for non-VALID measurement status', () => {
      const sys = new EngineeringPMISystem('REV-1');
      expect(() => sys.createFromMeasurement({ ...validMeas, status: 'UNAVAILABLE' })).toThrow(
        RangeError
      );
    });

    it('throws RangeError for non-scalar or non-finite measurement value', () => {
      const sys = new EngineeringPMISystem('REV-1');
      expect(() => sys.createFromMeasurement({ ...validMeas, value: Number.NaN })).toThrow(
        RangeError
      );
      expect(() => sys.createFromMeasurement({ ...validMeas, value: [1, 2, 3] })).toThrow(
        RangeError
      );
    });

    it('throws RangeError for non-object kernel passed to linkMeasurementKernel', () => {
      const sys = new EngineeringPMISystem('REV-1');
      expect(() => sys.linkMeasurementKernel(null as any)).toThrow(RangeError);
    });
  });

  describe('Gate281 #8 — Leader-to-Entity Association', () => {
    it('computes exact anchor -> elbow -> textOrigin geometry, direction, and total length', () => {
      const sys = new EngineeringPMISystem('REV-1');
      const id = sys.addAnnotation('DIMENSION', [faceA], { nominal: 10, unit: 'mm' }, [4, 3, 0]);
      // anchor=(0,0,0), elbowOffset=(0,3,0) -> elbow=(0,3,0), textOrigin=(4,3,0)
      // seg1 = 3, seg2 = 4 => length = 7, dir = [0,1,0]
      const leader = sys.attachLeader(id, 'FACE-A', [0, 0, 0], [0, 3, 0]);
      expect(leader.anchor).toEqual([0, 0, 0]);
      expect(leader.elbow).toEqual([0, 3, 0]);
      expect(leader.textOrigin).toEqual([4, 3, 0]);
      expect(leader.direction).toEqual([0, 1, 0]);
      expect(leader.length).toBeCloseTo(7.0, 9);

      const copy = sys.getLeaderGeometry(id)!;
      copy.anchor[0] = 999;
      expect(sys.getLeaderGeometry(id)!.anchor[0]).toBe(0);
    });

    it('throws RangeError for unknown annotationId', () => {
      const sys = new EngineeringPMISystem('REV-1');
      expect(() => sys.computeLeaderGeometry('NO-SUCH', 'FACE-A', [0, 0, 0])).toThrow(RangeError);
    });

    it('throws RangeError when targetEntityId is not referenced by annotation', () => {
      const sys = new EngineeringPMISystem('REV-1');
      const id = sys.addAnnotation('DIMENSION', [faceA], { nominal: 10, unit: 'mm' });
      expect(() => sys.computeLeaderGeometry(id, 'FACE-B', [0, 0, 0])).toThrow(RangeError);
    });

    it('throws RangeError on non-finite anchor coordinates', () => {
      const sys = new EngineeringPMISystem('REV-1');
      const id = sys.addAnnotation('DIMENSION', [faceA], { nominal: 10, unit: 'mm' });
      expect(() => sys.attachLeader(id, 'FACE-A', [Number.NaN, 0, 0])).toThrow(RangeError);
    });
  });

  describe('Gate281 #9 — Hole Callout Semantic Mapping', () => {
    it('maps THRU, BLIND, COUNTERBORE, COUNTERSINK, and THREADED callouts accurately', () => {
      const sys = new EngineeringPMISystem('REV-1');

      const thru = sys.extractHoleCallout({ featureId: 'H1', holeType: 'THRU', diameter: 10, quantity: 4 });
      expect(thru.calloutText).toBe('4X Ø10 mm THRU');

      const blind = sys.extractHoleCallout({ featureId: 'H2', holeType: 'BLIND', diameter: 6, depth: 12 });
      expect(blind.calloutText).toBe('Ø6 mm ↧ 12 mm');

      const cbore = sys.extractHoleCallout({
        featureId: 'H3',
        holeType: 'COUNTERBORE',
        diameter: 8,
        counterboreDiameter: 14,
        counterboreDepth: 6,
      });
      expect(cbore.calloutText).toBe('Ø8 mm ⊔ Ø14 mm ↧ 6 mm');

      const csink = sys.extractHoleCallout({
        featureId: 'H4',
        holeType: 'COUNTERSINK',
        diameter: 5,
        countersinkDiameter: 10,
        countersinkAngleDeg: 90,
      });
      expect(csink.calloutText).toBe('Ø5 mm ∨ Ø10 mm × 90°');

      const mapped = sys.mapHoleFeature(
        { featureId: 'H5', holeType: 'THREADED', diameter: 8, threadSpec: 'M8x1.25', depth: 20 },
        [faceA],
        [2, 2, 0]
      );
      expect(mapped.callout.calloutText).toBe('M8x1.25 - 20 mm DEEP');
      const ann = sys.getState().annotations.find((a) => a.id === mapped.annotationId)!;
      expect(ann.type).toBe('FEATURE_CALLOUT');
      expect(ann.semanticData.calloutText).toBe('M8x1.25 - 20 mm DEEP');
    });

    it('rejects non-positive diameter and missing BLIND depth', () => {
      const sys = new EngineeringPMISystem('REV-1');
      expect(() => sys.extractHoleCallout({ featureId: 'H1', holeType: 'THRU', diameter: 0 })).toThrow(
        RangeError
      );
      expect(() => sys.extractHoleCallout({ featureId: 'H2', holeType: 'BLIND', diameter: 6 })).toThrow(
        RangeError
      );
    });

    it('rejects counterbore diameter <= hole diameter and invalid countersink angle', () => {
      const sys = new EngineeringPMISystem('REV-1');
      expect(() =>
        sys.extractHoleCallout({
          featureId: 'H3',
          holeType: 'COUNTERBORE',
          diameter: 8,
          counterboreDiameter: 8,
          counterboreDepth: 4,
        })
      ).toThrow(RangeError);
      expect(() =>
        sys.extractHoleCallout({
          featureId: 'H4',
          holeType: 'COUNTERSINK',
          diameter: 5,
          countersinkDiameter: 10,
          countersinkAngleDeg: 180,
        })
      ).toThrow(RangeError);
    });

    it('rejects THREADED hole without threadSpec', () => {
      const sys = new EngineeringPMISystem('REV-1');
      expect(() =>
        sys.extractHoleCallout({ featureId: 'H5', holeType: 'THREADED', diameter: 8, threadSpec: '  ' })
      ).toThrow(RangeError);
    });

    it('formats THREADED hole without depth as THRU and rejects non-positive counterbore depth', () => {
      const sys = new EngineeringPMISystem('REV-1');
      const res = sys.extractHoleCallout({
        featureId: 'H6',
        holeType: 'THREADED',
        diameter: 10,
        threadSpec: 'M10x1.5',
      });
      expect(res.calloutText).toBe('M10x1.5 THRU');
      expect(() =>
        sys.extractHoleCallout({
          featureId: 'H7',
          holeType: 'COUNTERBORE',
          diameter: 8,
          counterboreDiameter: 14,
          counterboreDepth: 0,
        })
      ).toThrow(RangeError);
    });

    it('rejects unsupported holeType and non-integer quantity', () => {
      const sys = new EngineeringPMISystem('REV-1');
      expect(() =>
        sys.extractHoleCallout({ featureId: 'H8', holeType: 'INVALID' as any, diameter: 8 })
      ).toThrow(RangeError);
      expect(() =>
        sys.extractHoleCallout({ featureId: 'H9', holeType: 'THRU', diameter: 8, quantity: 1.5 })
      ).toThrow(RangeError);
    });
  });

  describe('Gate281 #10 — Section PMI Visibility', () => {
    it('filters and updates visibility strictly by signed distance, offset, and flip', () => {
      const sys = new EngineeringPMISystem('REV-1');
      const frontId = sys.addAnnotation('NOTE', [], { text: 'Front' }, [0, 0, 5]);
      const backId = sys.addAnnotation('NOTE', [], { text: 'Back' }, [0, 0, -5]);
      const onPlaneId = sys.addAnnotation('NOTE', [], { text: 'OnPlane' }, [0, 0, 0]);

      const unflipped = sys.applySectionOcclusion(makePlane([0, 0, 0], [0, 0, 1], 0, false));
      expect(unflipped.visibleIds.sort()).toEqual([frontId, onPlaneId].sort());
      expect(unflipped.occludedIds).toEqual([backId]);
      expect(sys.getState().annotations.find((a) => a.id === backId)!.visibility).toBe(false);

      const flipped = sys.applySectionOcclusion(makePlane([0, 0, 0], [0, 0, 1], 0, true));
      expect(flipped.visibleIds.sort()).toEqual([backId, onPlaneId].sort());
      expect(flipped.occludedIds).toEqual([frontId]);

      const offsetRes = sys.filterBySectionPlane(makePlane([0, 0, 0], [0, 0, 1], 2, false));
      expect(offsetRes.visibleIds).toEqual([frontId]);
      expect(offsetRes.occludedIds.sort()).toEqual([backId, onPlaneId].sort());
    });

    it('throws RangeError on zero section normal', () => {
      const sys = new EngineeringPMISystem('REV-1');
      expect(() => sys.filterBySectionPlane(makePlane([0, 0, 0], [0, 0, 0]))).toThrow(RangeError);
    });
  });

  describe('Gate281 #11 — Assembly Transformation Awareness', () => {
    it('translates matching parentBodyId annotations and leaves other bodies untouched', () => {
      const sys = new EngineeringPMISystem('REV-1');
      const dimId = sys.addAnnotation('DIMENSION', [faceA, edge1], { nominal: 10, unit: 'mm' }, [10, 20, 30]);
      const otherId = sys.addAnnotation('DIMENSION', [faceB], { nominal: 5, unit: 'mm' }, [1, 2, 3]);

      const count = sys.applyAssemblyTransform('BODY-1', {
        translation: [10, 0, 0],
        rotation: [0, 0, 0, 1],
        frameId: 'ASM-BODY-1',
      });
      expect(count).toBe(1);

      const dim = sys.getState().annotations.find((a) => a.id === dimId)!;
      const other = sys.getState().annotations.find((a) => a.id === otherId)!;
      expect(dim.placement.position).toEqual([20, 20, 30]);
      expect(dim.coordinateSystem).toBe('ASM-BODY-1');
      expect(other.placement.position).toEqual([1, 2, 3]);
      expect(other.coordinateSystem).toBe('GLOBAL');
      expect(sys.resolveComponentFrame('BODY-1')!.frameId).toBe('ASM-BODY-1');
    });

    it('enforces exact R*p + t order under non-identity 90-degree Z rotation (not R*(p+t))', () => {
      const sys = new EngineeringPMISystem('REV-1');
      const id = sys.addAnnotation('DIMENSION', [faceA], { nominal: 1, unit: 'mm' }, [1, 0, 0]);
      const s = Math.SQRT1_2; // sin(45 deg) = cos(45 deg)

      // R_z(90°) * [1, 0, 0] + [10, 0, 0] = [0, 1, 0] + [10, 0, 0] = [10, 1, 0]
      // Whereas wrong R_z(90°) * ([1,0,0]+[10,0,0]) would give [0, 11, 0]
      sys.applyAssemblyTransform('BODY-1', {
        translation: [10, 0, 0],
        rotation: [0, 0, s, s],
        frameId: 'ASM-ROT90',
      });

      const ann = sys.getState().annotations.find((a) => a.id === id)!;
      expect(ann.placement.position[0]).toBeCloseTo(10, 9);
      expect(ann.placement.position[1]).toBeCloseTo(1, 9);
      expect(ann.placement.position[2]).toBeCloseTo(0, 9);
      expect(ann.placement.orientation[0]).toBeCloseTo(0, 9);
      expect(ann.placement.orientation[1]).toBeCloseTo(0, 9);
      expect(ann.placement.orientation[2]).toBeCloseTo(s, 9);
      expect(ann.placement.orientation[3]).toBeCloseTo(s, 9);
    });

    it('silently no-ops (returns 0) when componentId does not match any annotation', () => {
      const sys = new EngineeringPMISystem('REV-1');
      sys.addAnnotation('DIMENSION', [faceA], { nominal: 10, unit: 'mm' }, [1, 2, 3]);
      const count = sys.applyAssemblyTransform('UNKNOWN-BODY', {
        translation: [100, 0, 0],
        rotation: [0, 0, 0, 1],
        frameId: 'ASM-X',
      });
      expect(count).toBe(0);
      expect(sys.resolveComponentFrame('UNKNOWN-BODY')).toBeUndefined();
    });

    it('throws RangeError on zero quaternion or empty frameId', () => {
      const sys = new EngineeringPMISystem('REV-1');
      expect(() =>
        sys.applyAssemblyTransform('BODY-1', {
          translation: [0, 0, 0],
          rotation: [0, 0, 0, 0],
          frameId: 'F',
        })
      ).toThrow(RangeError);
      expect(() =>
        sys.applyAssemblyTransform('BODY-1', {
          translation: [0, 0, 0],
          rotation: [0, 0, 0, 1],
          frameId: '  ',
        })
      ).toThrow(RangeError);
    });

    it('composes sequential assembly transforms additively (T2 then T1)', () => {
      const sys = new EngineeringPMISystem('REV-1');
      const id = sys.addAnnotation('DIMENSION', [faceA], { nominal: 10, unit: 'mm' }, [1, 2, 3]);
      sys.applyAssemblyTransform('BODY-1', {
        translation: [4, 0, 0],
        rotation: [0, 0, 0, 1],
        frameId: 'ASM-1',
      });
      sys.applyAssemblyTransform('BODY-1', {
        translation: [0, 5, -1],
        rotation: [0, 0, 0, 1],
        frameId: 'ASM-2',
      });
      const ann = sys.getState().annotations.find((a) => a.id === id)!;
      expect(ann.placement.position).toEqual([5, 7, 2]);
      expect(ann.coordinateSystem).toBe('ASM-2');
    });

    it('returns defensive copy from resolveComponentFrame()', () => {
      const sys = new EngineeringPMISystem('REV-1');
      sys.addAnnotation('DIMENSION', [faceA], { nominal: 10, unit: 'mm' }, [0, 0, 0]);
      sys.applyAssemblyTransform('BODY-1', {
        translation: [2, 3, 4],
        rotation: [0, 0, 0, 1],
        frameId: 'ASM-SAFE',
      });
      const copy = sys.resolveComponentFrame('BODY-1')!;
      copy.translation[0] = 999;
      expect(sys.resolveComponentFrame('BODY-1')!.translation[0]).toBe(2);
    });
  });

  describe('Gate281 #12 — STEP AP242 Schema Readiness', () => {
    it('exports valid ISO 10303-242 semantic JSON schema for DIMENSION, GDT, and DATUM', () => {
      const sys = new EngineeringPMISystem('REV-281.5');
      const dimData: DimensionPMIData = {
        nominal: 25,
        tolerancePlus: 0.1,
        toleranceMinus: -0.1,
        unit: 'mm',
        isDriving: true,
      };
      const gdtData: GDTData = { symbol: 'FLATNESS', value: 0.02, modifiers: [], datums: [] };
      const datumData: DatumPMIData = { label: 'A', featureReference: 'FACE-A' };

      sys.addAnnotation('DIMENSION', [faceA], dimData, [0, 0, 0]);
      sys.addAnnotation('GEOMETRIC_TOLERANCE', [faceA], gdtData, [1, 0, 0]);
      sys.addAnnotation('DATUM', [faceA], datumData, [2, 0, 0]);

      const exp = sys.exportSTEPAP242('BRACKET');
      expect(exp.schema).toBe('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF');
      expect(exp.isoStandard).toBe('ISO 10303-242');
      expect(exp.productDefinition.name).toBe('BRACKET');
      expect(exp.validation.valid).toBe(true);
      expect(exp.validation.errors).toEqual([]);
      expect(exp.entities.map((e) => e.ap242Type)).toEqual([
        'dimensional_size',
        'geometric_tolerance',
        'datum_feature',
      ]);
    });

    it('fails validation when DIMENSION has NaN nominal or missing referenced entities', () => {
      const sys = new EngineeringPMISystem('REV-1');
      sys.addAnnotation('DIMENSION', [], { nominal: Number.NaN, unit: '' });
      const exp = sys.exportSTEPAP242('BAD_PART');
      expect(exp.validation.valid).toBe(false);
      expect(exp.validation.errors.length).toBeGreaterThanOrEqual(3);
    });

    it('fails validation when GEOMETRIC_TOLERANCE is negative or DATUM lacks label', () => {
      const sys = new EngineeringPMISystem('REV-1');
      sys.addAnnotation('GEOMETRIC_TOLERANCE', [faceA], { symbol: '', value: -0.5 });
      sys.addAnnotation('DATUM', [faceA], { label: '' });
      const exp = sys.exportSTEPAP242('BAD_GDT');
      expect(exp.validation.valid).toBe(false);
      expect(exp.validation.errors.length).toBe(3);
    });

    it('exports NOTE annotation cleanly with ap242Type annotation_text and valid=true', () => {
      const sys = new EngineeringPMISystem('REV-1');
      sys.addAnnotation('NOTE', [], { text: 'Break sharp edges 0.5mm' });
      const exp = sys.exportSTEPAP242('NOTE_ONLY');
      expect(exp.validation.valid).toBe(true);
      expect(exp.entities[0].ap242Type).toBe('annotation_text');
      expect(exp.entities[0].referencedShapeAspects).toEqual([]);
    });
  });

  describe('Gate282 #4 — Section & Detail View Generation', () => {
    it('creates scaled SECTION view reusing EngineeringSectionSystem279 and derives DETAIL view', () => {
      const draw = new EngineeringDrawingSystem('MODEL-1', 'REV-1');
      const cube = makeCubeTriangles(1);
      const secView = draw.addSectionView('Section A-A', 2.0, makePlane([0, 0, 0], [0, 0, 1]), cube);

      expect(secView.type).toBe('SECTION');
      expect(secView.scale).toBe(2.0);
      expect(secView.segments2D!.length).toBeGreaterThanOrEqual(4);
      const maxCoord = Math.max(
        ...secView.segments2D!.flatMap(([a, b]) => [
          Math.abs(a[0]),
          Math.abs(a[1]),
          Math.abs(b[0]),
          Math.abs(b[1]),
        ])
      );
      expect(maxCoord).toBeCloseTo(2.0, 6);

      const detView = draw.addDetailView('Detail B', secView.viewId, [2, 2], 1.5, 3.0);
      expect(detView.type).toBe('DETAIL');
      expect(detView.parentViewId).toBe(secView.viewId);
      expect(detView.detailRegion).toEqual({ center: [2, 2], radius: 1.5 });
      expect(detView.scale).toBe(3.0);
      expect(detView.segments2D!.length).toBeGreaterThan(0);
      expect(draw.getState().activeDocument!.sheets[0].views).toHaveLength(2);
    });

    it('throws RangeError for invalid scale, missing parentViewId, or non-positive detail radius', () => {
      const draw = new EngineeringDrawingSystem('MODEL-1', 'REV-1');
      expect(() =>
        draw.addSectionView('Bad', 0, makePlane(), makeCubeTriangles(1))
      ).toThrow(RangeError);
      expect(() =>
        draw.addDetailView('Bad', 'NO-PARENT', [0, 0], 1, 2)
      ).toThrow(RangeError);

      draw.addStandardViews();
      expect(() => draw.addDetailView('BadR', 'v1', [0, 0], 0, 2)).toThrow(RangeError);
      expect(() => draw.addDetailView('BadS', 'v1', [0, 0], 1, -1)).toThrow(RangeError);
    });
  });

  describe('Gate282 #5 — 2D HLR Projection & SVG Export', () => {
    it('classifies front/back faces and occludes back quad edges behind closer front quad', () => {
      const draw = new EngineeringDrawingSystem('MODEL-1', 'REV-1');
      const frontOccluder: Triangle3D_282[] = [
        [
          [-2, -2, 2],
          [2, -2, 2],
          [2, 2, 2],
        ],
        [
          [-2, -2, 2],
          [2, 2, 2],
          [-2, 2, 2],
        ],
      ];
      const backQuad: Triangle3D_282[] = [
        [
          [-1, -1, -2],
          [1, -1, -2],
          [1, 1, -2],
        ],
        [
          [-1, -1, -2],
          [1, 1, -2],
          [-1, 1, -2],
        ],
      ];

      const hlr = draw.projectHiddenLines([...frontOccluder, ...backQuad], [0, 0, 1]);
      expect(hlr.triangleCount).toBe(4);
      expect(hlr.frontFacingCount).toBe(4);
      expect(hlr.backFacingCount).toBe(0);
      // All 5 edges of the smaller back quad are strictly inside the front occluder
      expect(hlr.hiddenSegments).toHaveLength(5);
      // Outer 4 + 1 diagonal of front occluder are visible
      expect(hlr.visibleSegments).toHaveLength(5);

      const svg = draw.exportSVG(hlr, { title: 'A & B <test>' });
      expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
      expect(svg).toContain('viewBox=');
      expect(svg).toContain('stroke-dasharray=');
      expect(svg).toContain('A &amp; B &lt;test&gt;');
      expect(svg.match(/<line /g)?.length).toBe(10);
    });

    it('throws RangeError on zero viewDir and handles empty triangle list cleanly', () => {
      const draw = new EngineeringDrawingSystem('MODEL-1', 'REV-1');
      expect(() => draw.projectHiddenLines([], [0, 0, 0])).toThrow(RangeError);
      const empty = draw.projectHiddenLines([], [0, 0, 1]);
      expect(empty.triangleCount).toBe(0);
      expect(empty.visibleSegments).toEqual([]);
      expect(empty.hiddenSegments).toEqual([]);
      expect(empty.bounds).toEqual({ minX: 0, maxX: 0, minY: 0, maxY: 0 });
    });

    it('classifies closed cube facing along [0,0,1] into 2 front and 10 back triangles', () => {
      const draw = new EngineeringDrawingSystem('MODEL-1', 'REV-1');
      const cube = makeCubeTriangles(1);
      const hlr = draw.projectHiddenLines(cube, [0, 0, 1]);
      expect(hlr.triangleCount).toBe(12);
      expect(hlr.frontFacingCount).toBe(2);
      expect(hlr.backFacingCount).toBe(10);
      expect(hlr.visibleSegments.length + hlr.hiddenSegments.length).toBeGreaterThan(0);
    });

    it('projects isometric cube along [1,1,1] with 6 front-facing and 6 back-facing triangles', () => {
      const draw = new EngineeringDrawingSystem('MODEL-1', 'REV-1');
      const cube = makeCubeTriangles(1);
      const hlr = draw.projectHiddenLines(cube, [1, 1, 1]);
      expect(hlr.triangleCount).toBe(12);
      expect(hlr.frontFacingCount).toBe(6);
      expect(hlr.backFacingCount).toBe(6);
      const svg = draw.exportSVG(hlr, { dashArray: '4,4', visibleColor: '#000', hiddenColor: '#999' });
      expect(svg).toContain('stroke-dasharray="4,4"');
      expect(svg).toContain('stroke="#000"');
      expect(svg).toContain('stroke="#999"');
    });
  });

  describe('Gate282 #6 — Drawing Revision Stale Tracking', () => {
    it('flags drawing and all views STALE on revision change and clears cleanly on resolveStale()', () => {
      const draw = new EngineeringDrawingSystem('MODEL-1', 'REV-1');
      draw.addStandardViews();

      const same = draw.validateRevision('REV-1');
      expect(same.isStale).toBe(false);
      expect(same.affectedViewIds).toEqual([]);

      const changed = draw.validateRevision('REV-2');
      expect(changed.previousRevision).toBe('REV-1');
      expect(changed.currentRevision).toBe('REV-2');
      expect(changed.isStale).toBe(true);
      expect(changed.affectedViewIds).toEqual(['v1', 'v2', 'v3', 'v4']);
      expect(draw.getState().isStale).toBe(true);
      expect(draw.getState().activeDocument!.revision).toBe('REV-2');
      expect(draw.getState().views.every((v) => v.isStale === true)).toBe(true);

      draw.resolveStale();
      expect(draw.getState().isStale).toBe(false);
      expect(draw.getState().views.every((v) => v.isStale === false && v.revision === 'REV-2')).toBe(
        true
      );

      draw.markStale('USER_FORCE');
      expect(draw.getState().isStale).toBe(true);
      expect(draw.getState().staleReason).toBe('USER_FORCE');
    });

    it('throws RangeError on empty revision string', () => {
      const draw = new EngineeringDrawingSystem('MODEL-1', 'REV-1');
      expect(() => draw.validateRevision('')).toThrow(RangeError);
    });
  });

  describe('HardAcceptanceGate281 & HardAcceptanceGate282', () => {
    it('HardAcceptanceGate281.runGate() passes 12/12 with score 100', () => {
      const report = HardAcceptanceGate281.runGate();
      expect(report.status).toBe('PASSED');
      expect(report.score).toBe(100);
      expect(report.testResults).toHaveLength(12);
      expect(report.testResults.filter((r) => r.passed)).toHaveLength(12);
      expect(report.digitalSignature).toMatch(/^[0-9a-f]{64}$/);
    });

    it('HardAcceptanceGate282.runGate() passes 6/6 with score 100', () => {
      const report = HardAcceptanceGate282.runGate();
      expect(report.verdict).toBe('PASS');
      expect(report.status).toBe('PASSED');
      expect(report.score).toBe(100);
      expect(report.checks).toHaveLength(6);
      expect(report.checks.filter((c) => c.passed)).toHaveLength(6);
      expect(report.digitalSignature).toMatch(/^[0-9a-f]{64}$/);
    });
  });
});
