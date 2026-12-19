/**
 * PATCH-281: Engineering PMI System
 * Manages semantic annotations, entity associations, revision lifecycle,
 * measurement kernel linkage, dynamic leader routing, hole callout mapping,
 * section-plane visibility culling, assembly transform propagation (R*p + t),
 * and ISO 10303-242 semantic schema metadata export.
 */

import {
  PMIState281,
  PMIAnnotation,
  PMIAnnotationType,
  DimensionPMIData,
  Vec3_281,
  Quat_281,
  LeaderGeometry281,
  HoleFeatureInput281,
  HoleCalloutPMIData,
  SectionOcclusionResult281,
  AssemblyTransform281,
  STEPAP242Entity281,
  STEPAP242Export281,
} from './PMITypes281';
import { PersistentEntityId } from './ViewportTypes276';
import { MeasurementResult280 } from './MeasurementTypes280';
import { SectionPlane279 } from './SectionTypes279';

let pmiSeqCounter = 0;

function generatePmiId(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return `PMI-${cryptoObj.randomUUID()}`;
  }
  pmiSeqCounter += 1;
  return `PMI-SEQ-${String(pmiSeqCounter).padStart(8, '0')}`;
}

function assertFiniteVec3(v: Vec3_281, label: string): void {
  if (
    !Array.isArray(v) ||
    v.length !== 3 ||
    !Number.isFinite(v[0]) ||
    !Number.isFinite(v[1]) ||
    !Number.isFinite(v[2])
  ) {
    throw new RangeError(`${label} must be a finite 3-tuple.`);
  }
}

function normalizeQuat(q: Quat_281, label: string): Quat_281 {
  if (
    !Array.isArray(q) ||
    q.length !== 4 ||
    !Number.isFinite(q[0]) ||
    !Number.isFinite(q[1]) ||
    !Number.isFinite(q[2]) ||
    !Number.isFinite(q[3])
  ) {
    throw new RangeError(`${label} must be a finite quaternion [x,y,z,w].`);
  }
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len <= 1e-12) {
    throw new RangeError(`${label} must have non-zero magnitude.`);
  }
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

function rotateVecByQuat(v: Vec3_281, q: Quat_281): Vec3_281 {
  // Exact 3x3 rotation matrix from unit quaternion [x, y, z, w]
  const [x, y, z, w] = q;
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;

  const rx = (1 - 2 * (yy + zz)) * v[0] + 2 * (xy - wz) * v[1] + 2 * (xz + wy) * v[2];
  const ry = 2 * (xy + wz) * v[0] + (1 - 2 * (xx + zz)) * v[1] + 2 * (yz - wx) * v[2];
  const rz = 2 * (xz - wy) * v[0] + 2 * (yz + wx) * v[1] + (1 - 2 * (xx + yy)) * v[2];

  return [rx === 0 ? 0 : rx, ry === 0 ? 0 : ry, rz === 0 ? 0 : rz];
}

function multiplyQuat(a: Quat_281, b: Quat_281): Quat_281 {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  const res: Quat_281 = [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
  return normalizeQuat(res, 'composedQuaternion');
}

export class EngineeringPMISystem {
  private state: PMIState281;
  private listeners: ((state: PMIState281) => void)[] = [];
  private measurementKernel: { measure?: (...args: any[]) => MeasurementResult280 | undefined } | null = null;
  private leaderMap: Map<string, LeaderGeometry281> = new Map();
  private componentFrames: Map<string, AssemblyTransform281> = new Map();

  constructor(revision: string) {
    this.state = {
      annotations: [],
      activePMI: null,
      modelRevision: revision,
    };
  }

  public addAnnotation(
    type: PMIAnnotationType,
    entities: PersistentEntityId[],
    semanticData: any,
    position: [number, number, number] = [0, 0, 0]
  ): string {
    const id = generatePmiId();
    const newAnnotation: PMIAnnotation = {
      id,
      type,
      semanticData,
      referencedEntities: entities,
      coordinateSystem: 'GLOBAL',
      placement: {
        position: [position[0], position[1], position[2]],
        orientation: [0, 0, 0, 1],
      },
      visibility: true,
      revision: this.state.modelRevision,
      status: 'VALID',
    };

    this.state.annotations.push(newAnnotation);
    this.notify();
    return id;
  }

  public updateAnnotation(id: string, updates: Partial<PMIAnnotation>) {
    const index = this.state.annotations.findIndex((a) => a.id === id);
    if (index !== -1) {
      this.state.annotations[index] = { ...this.state.annotations[index], ...updates };
      this.notify();
    }
  }

  public deleteAnnotation(id: string) {
    this.state.annotations = this.state.annotations.filter((a) => a.id !== id);
    this.leaderMap.delete(id);
    this.notify();
  }

  public validateRevision(revision: string) {
    if (this.state.modelRevision !== revision) {
      this.state.modelRevision = revision;
      this.state.annotations.forEach((a) => {
        if (a.revision !== revision) {
          a.status = 'STALE';
        }
      });
      this.notify();
    }
  }

  public setVisibility(id: string, visible: boolean) {
    const annotation = this.state.annotations.find((a) => a.id === id);
    if (annotation) {
      annotation.visibility = visible;
      this.notify();
    }
  }

  // #7 Measurement Integration Accuracy
  public linkMeasurementKernel(kernel: { measure?: (...args: any[]) => MeasurementResult280 | undefined }): void {
    if (!kernel || typeof kernel !== 'object') {
      throw new RangeError('Measurement kernel must be a valid object.');
    }
    this.measurementKernel = kernel;
  }

  public createFromMeasurement(
    measurement: MeasurementResult280,
    options?: {
      tolerancePlus?: number;
      toleranceMinus?: number;
      isDriving?: boolean;
      position?: Vec3_281;
    }
  ): string {
    if (!measurement || measurement.status !== 'VALID') {
      throw new RangeError(`Cannot create PMI from non-VALID measurement (status='${measurement?.status}').`);
    }
    if (typeof measurement.value !== 'number' || !Number.isFinite(measurement.value)) {
      throw new RangeError('Measurement value must be a finite scalar number.');
    }
    if (!measurement.unit || typeof measurement.unit !== 'string') {
      throw new RangeError('Measurement unit must be a non-empty string.');
    }
    const tolPlus = options?.tolerancePlus ?? 0;
    const tolMinus = options?.toleranceMinus ?? 0;
    if (!Number.isFinite(tolPlus) || !Number.isFinite(tolMinus)) {
      throw new RangeError('Tolerance bounds must be finite numbers.');
    }

    const dimData: DimensionPMIData & { measurementId: string; measurementType: string } = {
      nominal: measurement.value,
      tolerancePlus: tolPlus,
      toleranceMinus: tolMinus,
      unit: measurement.unit,
      isDriving: options?.isDriving ?? false,
      measurementId: measurement.id,
      measurementType: measurement.type,
    };

    const pos = options?.position ?? [0, 0, 0];
    assertFiniteVec3(pos, 'position');

    const entities = Array.isArray(measurement.entities) ? [...measurement.entities] : [];
    const id = this.addAnnotation('DIMENSION', entities, dimData, pos);
    if (measurement.revision && measurement.revision !== this.state.modelRevision) {
      this.updateAnnotation(id, { revision: measurement.revision, status: 'STALE' });
    }
    return id;
  }

  // #8 Leader-to-Entity Association
  public computeLeaderGeometry(
    annotationId: string,
    targetEntityId: string,
    anchor: Vec3_281,
    elbowOffset: Vec3_281 = [0, 10, 0]
  ): LeaderGeometry281 {
    const ann = this.state.annotations.find((a) => a.id === annotationId);
    if (!ann) {
      throw new RangeError(`Annotation not found: '${annotationId}'.`);
    }
    const hasEntity = ann.referencedEntities.some((e) => e.entityId === targetEntityId);
    if (!hasEntity) {
      throw new RangeError(`Entity '${targetEntityId}' is not referenced by annotation '${annotationId}'.`);
    }
    assertFiniteVec3(anchor, 'anchor');
    assertFiniteVec3(elbowOffset, 'elbowOffset');

    const textOrigin: Vec3_281 = [...ann.placement.position] as Vec3_281;
    const elbow: Vec3_281 = [
      anchor[0] + elbowOffset[0],
      anchor[1] + elbowOffset[1],
      anchor[2] + elbowOffset[2],
    ];

    const dx = elbow[0] - anchor[0];
    const dy = elbow[1] - anchor[1];
    const dz = elbow[2] - anchor[2];
    const seg1 = Math.hypot(dx, dy, dz);
    const seg2 = Math.hypot(
      textOrigin[0] - elbow[0],
      textOrigin[1] - elbow[1],
      textOrigin[2] - elbow[2]
    );

    const direction: Vec3_281 =
      seg1 > 1e-12 ? [dx / seg1, dy / seg1, dz / seg1] : [0, 0, 0];

    return {
      annotationId,
      targetEntityId,
      anchor: [anchor[0], anchor[1], anchor[2]],
      elbow,
      textOrigin,
      direction,
      length: seg1 + seg2,
    };
  }

  public attachLeader(
    annotationId: string,
    targetEntityId: string,
    anchor: Vec3_281,
    elbowOffset: Vec3_281 = [0, 10, 0]
  ): LeaderGeometry281 {
    const geom = this.computeLeaderGeometry(annotationId, targetEntityId, anchor, elbowOffset);
    this.leaderMap.set(annotationId, geom);
    this.notify();
    return geom;
  }

  public getLeaderGeometry(annotationId: string): LeaderGeometry281 | undefined {
    const g = this.leaderMap.get(annotationId);
    if (!g) return undefined;
    return {
      ...g,
      anchor: [...g.anchor] as Vec3_281,
      elbow: [...g.elbow] as Vec3_281,
      textOrigin: [...g.textOrigin] as Vec3_281,
      direction: [...g.direction] as Vec3_281,
    };
  }

  // #9 Hole Callout Semantic Mapping
  public mapHoleFeature(
    feature: HoleFeatureInput281,
    entities: PersistentEntityId[],
    position: Vec3_281 = [0, 0, 0]
  ): { annotationId: string; callout: HoleCalloutPMIData } {
    const callout = this.extractHoleCallout(feature);
    assertFiniteVec3(position, 'position');
    const annotationId = this.addAnnotation('FEATURE_CALLOUT', [...entities], callout, position);
    return { annotationId, callout };
  }

  public extractHoleCallout(feature: HoleFeatureInput281): HoleCalloutPMIData {
    if (!feature || !feature.featureId) {
      throw new RangeError('Hole featureId must be a non-empty string.');
    }
    if (!Number.isFinite(feature.diameter) || feature.diameter <= 0) {
      throw new RangeError(`Hole diameter must be > 0 (got ${feature.diameter}).`);
    }
    const unit = feature.unit ?? 'mm';
    const quantity = feature.quantity ?? 1;
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new RangeError(`Hole quantity must be an integer >= 1 (got ${quantity}).`);
    }

    const prefix = quantity > 1 ? `${quantity}X ` : '';
    let calloutText = '';

    switch (feature.holeType) {
      case 'THRU':
        calloutText = `${prefix}Ø${feature.diameter} ${unit} THRU`;
        break;
      case 'BLIND':
        if (feature.depth === undefined || !Number.isFinite(feature.depth) || feature.depth <= 0) {
          throw new RangeError('BLIND hole requires positive finite depth.');
        }
        calloutText = `${prefix}Ø${feature.diameter} ${unit} ↧ ${feature.depth} ${unit}`;
        break;
      case 'COUNTERBORE':
        if (
          feature.counterboreDiameter === undefined ||
          !Number.isFinite(feature.counterboreDiameter) ||
          feature.counterboreDiameter <= feature.diameter
        ) {
          throw new RangeError('COUNTERBORE diameter must exceed hole diameter.');
        }
        if (
          feature.counterboreDepth === undefined ||
          !Number.isFinite(feature.counterboreDepth) ||
          feature.counterboreDepth <= 0
        ) {
          throw new RangeError('COUNTERBORE depth must be > 0.');
        }
        calloutText = `${prefix}Ø${feature.diameter} ${unit} ⊔ Ø${feature.counterboreDiameter} ${unit} ↧ ${feature.counterboreDepth} ${unit}`;
        break;
      case 'COUNTERSINK':
        if (
          feature.countersinkDiameter === undefined ||
          !Number.isFinite(feature.countersinkDiameter) ||
          feature.countersinkDiameter <= feature.diameter
        ) {
          throw new RangeError('COUNTERSINK diameter must exceed hole diameter.');
        }
        if (
          feature.countersinkAngleDeg === undefined ||
          !Number.isFinite(feature.countersinkAngleDeg) ||
          feature.countersinkAngleDeg <= 0 ||
          feature.countersinkAngleDeg >= 180
        ) {
          throw new RangeError('COUNTERSINK angle must be strictly between 0 and 180 degrees.');
        }
        calloutText = `${prefix}Ø${feature.diameter} ${unit} ∨ Ø${feature.countersinkDiameter} ${unit} × ${feature.countersinkAngleDeg}°`;
        break;
      case 'THREADED':
        if (!feature.threadSpec || feature.threadSpec.trim().length === 0) {
          throw new RangeError('THREADED hole requires non-empty threadSpec (e.g. M8x1.25).');
        }
        calloutText =
          feature.depth !== undefined && Number.isFinite(feature.depth) && feature.depth > 0
            ? `${prefix}${feature.threadSpec.trim()} - ${feature.depth} ${unit} DEEP`
            : `${prefix}${feature.threadSpec.trim()} THRU`;
        break;
      default:
        throw new RangeError(`Unsupported holeType: ${String((feature as { holeType: unknown }).holeType)}.`);
    }

    return {
      featureId: feature.featureId,
      holeType: feature.holeType,
      diameter: feature.diameter,
      unit,
      depth: feature.depth,
      counterboreDiameter: feature.counterboreDiameter,
      counterboreDepth: feature.counterboreDepth,
      countersinkDiameter: feature.countersinkDiameter,
      countersinkAngleDeg: feature.countersinkAngleDeg,
      threadSpec: feature.threadSpec,
      quantity,
      calloutText,
    };
  }

  // #10 Section PMI Visibility
  public filterBySectionPlane(
    plane: SectionPlane279,
    tolerance = 1e-6
  ): SectionOcclusionResult281 {
    assertFiniteVec3(plane.origin, 'plane.origin');
    assertFiniteVec3(plane.normal, 'plane.normal');
    const nLen = Math.hypot(plane.normal[0], plane.normal[1], plane.normal[2]);
    if (nLen <= 1e-12) {
      throw new RangeError('Section plane normal must have non-zero length.');
    }
    if (!Number.isFinite(plane.offset)) {
      throw new RangeError('Section plane offset must be finite.');
    }

    const nUnit: Vec3_281 = [
      plane.normal[0] / nLen,
      plane.normal[1] / nLen,
      plane.normal[2] / nLen,
    ];
    const p0: Vec3_281 = [
      plane.origin[0] + nUnit[0] * plane.offset,
      plane.origin[1] + nUnit[1] * plane.offset,
      plane.origin[2] + nUnit[2] * plane.offset,
    ];
    const nEff: Vec3_281 = plane.flip ? [-nUnit[0], -nUnit[1], -nUnit[2]] : nUnit;

    const visibleIds: string[] = [];
    const occludedIds: string[] = [];

    for (const ann of this.state.annotations) {
      const p = ann.placement.position;
      const dist = (p[0] - p0[0]) * nEff[0] + (p[1] - p0[1]) * nEff[1] + (p[2] - p0[2]) * nEff[2];
      if (dist >= -tolerance) {
        visibleIds.push(ann.id);
      } else {
        occludedIds.push(ann.id);
      }
    }

    return { visibleIds, occludedIds };
  }

  public applySectionOcclusion(
    plane: SectionPlane279,
    tolerance = 1e-6
  ): SectionOcclusionResult281 {
    const res = this.filterBySectionPlane(plane, tolerance);
    const visSet = new Set(res.visibleIds);
    for (const ann of this.state.annotations) {
      ann.visibility = visSet.has(ann.id);
    }
    this.notify();
    return res;
  }

  // #11 Assembly Transformation Awareness — strict p' = R*p + t matching parentBodyId
  public applyAssemblyTransform(componentId: string, transform: AssemblyTransform281): number {
    if (!componentId || typeof componentId !== 'string') {
      throw new RangeError('componentId must be a non-empty string.');
    }
    assertFiniteVec3(transform.translation, 'transform.translation');
    const qRot = normalizeQuat(transform.rotation, 'transform.rotation');
    if (!transform.frameId || transform.frameId.trim().length === 0) {
      throw new RangeError('transform.frameId must be a non-empty string.');
    }

    let transformedCount = 0;
    for (const ann of this.state.annotations) {
      const matches = ann.referencedEntities.some((e) => e.parentBodyId === componentId);
      if (!matches) continue;

      // Rotate first, then translate: p' = R * p + t
      const rotatedPos = rotateVecByQuat(ann.placement.position, qRot);
      const nextPos: Vec3_281 = [
        rotatedPos[0] + transform.translation[0],
        rotatedPos[1] + transform.translation[1],
        rotatedPos[2] + transform.translation[2],
      ];
      const nextOri = multiplyQuat(qRot, ann.placement.orientation);

      ann.placement = {
        position: nextPos,
        orientation: nextOri,
      };
      ann.coordinateSystem = transform.frameId;
      transformedCount += 1;
    }

    if (transformedCount > 0) {
      this.componentFrames.set(componentId, {
        translation: [...transform.translation] as Vec3_281,
        rotation: qRot,
        frameId: transform.frameId,
      });
      this.notify();
    }

    return transformedCount;
  }

  public resolveComponentFrame(componentId: string): AssemblyTransform281 | undefined {
    const f = this.componentFrames.get(componentId);
    if (!f) return undefined;
    return {
      translation: [...f.translation] as Vec3_281,
      rotation: [...f.rotation] as Quat_281,
      frameId: f.frameId,
    };
  }

  // #12 STEP AP242 Schema Readiness — ISO 10303-242 semantic JSON metadata + validator
  public exportSTEPAP242(productName = 'CAD_PART'): STEPAP242Export281 {
    const errors: string[] = [];
    const typeMap: Record<PMIAnnotationType, STEPAP242Entity281['ap242Type']> = {
      DIMENSION: 'dimensional_size',
      DATUM: 'datum_feature',
      GEOMETRIC_TOLERANCE: 'geometric_tolerance',
      FEATURE_CALLOUT: 'feature_callout',
      LEADER: 'leader_annotation',
      SURFACE_FINISH: 'surface_texture',
      NOTE: 'annotation_text',
      BALLOON: 'balloon_callout',
    };

    const entities: STEPAP242Entity281[] = this.state.annotations.map((ann) => {
      const ap242Type = typeMap[ann.type];
      const shapeAspects = ann.referencedEntities.map((e) => e.entityId);

      if (ann.type === 'DIMENSION') {
        const nom = ann.semanticData?.nominal;
        const unit = ann.semanticData?.unit;
        if (typeof nom !== 'number' || !Number.isFinite(nom)) {
          errors.push(`Annotation ${ann.id}: DIMENSION missing finite nominal value.`);
        }
        if (typeof unit !== 'string' || unit.trim().length === 0) {
          errors.push(`Annotation ${ann.id}: DIMENSION missing unit.`);
        }
      } else if (ann.type === 'GEOMETRIC_TOLERANCE') {
        const val = ann.semanticData?.value;
        if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
          errors.push(`Annotation ${ann.id}: GEOMETRIC_TOLERANCE missing non-negative value.`);
        }
        if (!ann.semanticData?.symbol) {
          errors.push(`Annotation ${ann.id}: GEOMETRIC_TOLERANCE missing symbol.`);
        }
      } else if (ann.type === 'DATUM') {
        if (!ann.semanticData?.label) {
          errors.push(`Annotation ${ann.id}: DATUM missing label.`);
        }
      }

      if (
        (ann.type === 'DIMENSION' || ann.type === 'GEOMETRIC_TOLERANCE' || ann.type === 'DATUM') &&
        shapeAspects.length === 0
      ) {
        errors.push(`Annotation ${ann.id}: ${ann.type} has no referenced shape aspects.`);
      }

      return {
        id: ann.id,
        ap242Type,
        name: `${ann.type}_${ann.id}`,
        revision: ann.revision,
        status: ann.status,
        coordinateSystem: ann.coordinateSystem,
        referencedShapeAspects: shapeAspects,
        placement: {
          position: [...ann.placement.position] as Vec3_281,
          orientation: [...ann.placement.orientation] as Quat_281,
        },
        semanticAttributes:
          ann.semanticData && typeof ann.semanticData === 'object'
            ? { ...ann.semanticData }
            : { raw: ann.semanticData },
      };
    });

    return {
      schema: 'AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF',
      isoStandard: 'ISO 10303-242',
      modelRevision: this.state.modelRevision,
      productDefinition: {
        id: `PD-${this.state.modelRevision}`,
        name: productName,
        revision: this.state.modelRevision,
      },
      entities,
      validation: {
        valid: errors.length === 0,
        errors,
      },
    };
  }

  public getMeasurementKernel(): { measure?: (...args: any[]) => MeasurementResult280 | undefined } | null {
    return this.measurementKernel;
  }

  private notify() {
    this.listeners.forEach((l) => l(this.getState()));
  }

  public addListener(l: (state: PMIState281) => void) {
    this.listeners.push(l);
  }

  public getState(): PMIState281 {
    return {
      ...this.state,
      annotations: this.state.annotations.map((a) => ({
        ...a,
        placement: {
          position: [...a.placement.position] as Vec3_281,
          orientation: [...a.placement.orientation] as Quat_281,
        },
        referencedEntities: [...a.referencedEntities],
      })),
    };
  }
}
