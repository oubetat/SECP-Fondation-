/**
 * PATCH-280: Engineering Measurement System
 * Analytical B-Rep/mesh measurement engine with fail-closed geometry validation
 * (returns undefined and does not push invalid entries when geometry is unavailable,
 * preserving full UI compatibility with Professional3DViewportPanel.tsx:1067).
 */

import * as THREE from 'three';
import {
  MeasurementState280,
  MeasurementResult280,
  MeasurementType280,
  MeasurementUnit,
  MassProperties280,
} from './MeasurementTypes280';
import { PersistentEntityId } from './ViewportTypes276';

export type Vec3 = [number, number, number];

export type RegisteredEntityGeometry280 =
  | { kind: 'POINT'; position: Vec3 }
  | { kind: 'POLYLINE'; points: Vec3[]; direction?: Vec3 }
  | {
      kind: 'ARC';
      center: Vec3;
      radius: number;
      startAngleRad: number;
      endAngleRad: number;
      direction?: Vec3;
    }
  | {
      kind: 'MESH_FACE';
      triangles: Array<[Vec3, Vec3, Vec3]>;
      normal?: Vec3;
    }
  | {
      kind: 'SOLID_AABB';
      min: Vec3;
      max: Vec3;
      densityKgPerMm3?: number;
    };

export interface CoordinateFrame280 {
  origin: Vec3;
  rotation: [number, number, number, number]; // quaternion [x, y, z, w]
}

const LENGTH_TO_MM: Partial<Record<MeasurementUnit, number>> = {
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
  ft: 304.8,
};

const ANGLE_TO_RAD: Partial<Record<MeasurementUnit, number>> = {
  rad: 1,
  deg: Math.PI / 180,
};

const DEFAULT_STEEL_DENSITY_KG_PER_MM3 = 7.85e-6;

export class EngineeringMeasureSystem {
  private state: MeasurementState280;
  private geometryRegistry: Map<string, RegisteredEntityGeometry280> = new Map();
  private listeners: Array<(state: MeasurementState280) => void> = [];
  private activeFrame: CoordinateFrame280 = {
    origin: [0, 0, 0],
    rotation: [0, 0, 0, 1],
  };
  private nextIdCounter: number = 1;

  constructor(revision: string) {
    this.state = {
      activeMeasurements: [],
      selectedType: 'DISTANCE',
      unitSystem: 'METRIC',
      precision: 3,
      modelRevision: revision,
    };
  }

  public addListener(listener: (state: MeasurementState280) => void): void {
    this.listeners.push(listener);
  }

  public getState(): MeasurementState280 {
    return {
      ...this.state,
      activeMeasurements: this.state.activeMeasurements.map((m) => ({
        ...m,
        entities: m.entities.map((e) => ({ ...e })),
      })),
    };
  }

  public registerEntityGeometry(
    entityId: string,
    geometry: RegisteredEntityGeometry280
  ): void {
    if (typeof entityId !== 'string' || entityId.trim().length === 0) {
      throw new RangeError('entityId must be a non-empty string.');
    }
    this.geometryRegistry.set(entityId, geometry);
  }

  public clearGeometryRegistry(): void {
    this.geometryRegistry.clear();
  }

  public setUnitSystem(unitSystem: 'METRIC' | 'IMPERIAL'): void {
    this.state.unitSystem = unitSystem;
    this.notify();
  }

  public convertUnit(
    value: number,
    from: MeasurementUnit,
    to: MeasurementUnit
  ): number {
    if (!Number.isFinite(value)) {
      throw new RangeError(`Cannot convert non-finite value: ${String(value)}.`);
    }
    if (from === to) return value;

    const fromLen = LENGTH_TO_MM[from];
    const toLen = LENGTH_TO_MM[to];
    if (fromLen !== undefined && toLen !== undefined) {
      return (value * fromLen) / toLen;
    }

    const fromAng = ANGLE_TO_RAD[from];
    const toAng = ANGLE_TO_RAD[to];
    if (fromAng !== undefined && toAng !== undefined) {
      return (value * fromAng) / toAng;
    }

    throw new RangeError(`Incompatible measurement units: '${from}' -> '${to}'.`);
  }

  public normalizeValue(value: number, fromUnit: MeasurementUnit): number {
    const targetUnit = this.getTargetLengthUnit();
    if (LENGTH_TO_MM[fromUnit] !== undefined) {
      return this.convertUnit(value, fromUnit, targetUnit);
    }
    if (ANGLE_TO_RAD[fromUnit] !== undefined) {
      return this.convertUnit(value, fromUnit, 'deg');
    }
    if (!Number.isFinite(value)) {
      throw new RangeError(`Cannot normalize non-finite value: ${String(value)}.`);
    }
    return value;
  }

  public validateRevision(newRevision: string): number {
    let staleCount = 0;
    this.state.modelRevision = newRevision;
    for (const m of this.state.activeMeasurements) {
      if (m.revision !== newRevision && m.status !== 'STALE') {
        m.status = 'STALE';
        staleCount += 1;
      }
    }
    this.notify();
    return staleCount;
  }

  public setModelRevision(newRevision: string): void {
    this.validateRevision(newRevision);
  }

  public setCoordinateFrame(frame: CoordinateFrame280): void {
    this.assertFiniteVec3(frame.origin, 'frame.origin');
    const q = new THREE.Quaternion(
      frame.rotation[0],
      frame.rotation[1],
      frame.rotation[2],
      frame.rotation[3]
    );
    if (!Number.isFinite(q.lengthSq()) || q.lengthSq() <= 1e-12) {
      throw new RangeError('frame.rotation must be a finite non-zero quaternion.');
    }
    q.normalize();
    this.activeFrame = {
      origin: [...frame.origin] as Vec3,
      rotation: [q.x, q.y, q.z, q.w],
    };
    this.notify();
  }

  /**
   * Rigid-body transform: p' = origin + R * p.
   */
  public transformToFrame(point: Vec3, frame?: CoordinateFrame280): Vec3 {
    this.assertFiniteVec3(point, 'point');
    const f = frame ?? this.activeFrame;
    this.assertFiniteVec3(f.origin, 'frame.origin');
    const q = new THREE.Quaternion(
      f.rotation[0],
      f.rotation[1],
      f.rotation[2],
      f.rotation[3]
    );
    if (!Number.isFinite(q.lengthSq()) || q.lengthSq() <= 1e-12) {
      throw new RangeError('frame.rotation must be a finite non-zero quaternion.');
    }
    q.normalize();

    const v = new THREE.Vector3(point[0], point[1], point[2]).applyQuaternion(q);
    return [
      f.origin[0] + v.x,
      f.origin[1] + v.y,
      f.origin[2] + v.z,
    ];
  }

  /**
   * Computes a measurement from registered geometry or entity translation.
   * Fail-closed: returns undefined (and does NOT push to activeMeasurements) if
   * required geometry data is missing or degenerate.
   */
  public measure(
    type: MeasurementType280,
    entities: PersistentEntityId[]
  ): MeasurementResult280 | undefined {
    if (!Array.isArray(entities) || entities.length === 0) {
      return undefined;
    }

    const computed = this.computeMeasurement(type, entities);
    if (!computed) {
      return undefined;
    }

    const result: MeasurementResult280 = {
      id: `MEAS-${String(this.nextIdCounter++).padStart(4, '0')}`,
      type,
      value: computed.value,
      unit: computed.unit,
      entities: entities.map((e) => ({ ...e })),
      revision: this.state.modelRevision,
      status: 'VALID',
      precision: this.state.precision,
      timestamp: new Date().toISOString(),
    };

    this.state.selectedType = type;
    this.state.activeMeasurements.push(result);
    this.notify();
    return result;
  }

  public removeMeasurement(id: string): boolean {
    const before = this.state.activeMeasurements.length;
    this.state.activeMeasurements = this.state.activeMeasurements.filter(
      (m) => m.id !== id
    );
    const removed = this.state.activeMeasurements.length !== before;
    if (removed) this.notify();
    return removed;
  }

  public clearAll(): void {
    if (this.state.activeMeasurements.length === 0) return;
    this.state.activeMeasurements = [];
    this.notify();
  }

  private computeMeasurement(
    type: MeasurementType280,
    entities: PersistentEntityId[]
  ): { value: number | Vec3 | MassProperties280 | { min: Vec3; max: Vec3 }; unit: MeasurementUnit } | null {
    const lenUnit = this.getTargetLengthUnit();

    switch (type) {
      case 'COORDINATES': {
        const pt = this.resolvePoint(entities[0]);
        if (!pt) return null;
        return {
          value: [
            this.convertUnit(pt[0], 'mm', lenUnit),
            this.convertUnit(pt[1], 'mm', lenUnit),
            this.convertUnit(pt[2], 'mm', lenUnit),
          ],
          unit: lenUnit,
        };
      }

      case 'DISTANCE': {
        if (entities.length < 2) return null;
        const g1 = this.geometryRegistry.get(entities[0].entityId);
        const g2 = this.geometryRegistry.get(entities[1].entityId);
        if (g1?.kind === 'SOLID_AABB' && g2?.kind === 'SOLID_AABB') {
          const gapMm = this.computeAabbDistance(g1.min, g1.max, g2.min, g2.max);
          return {
            value: this.convertUnit(gapMm, 'mm', lenUnit),
            unit: lenUnit,
          };
        }
        const p1 = this.resolvePoint(entities[0]);
        const p2 = this.resolvePoint(entities[1]);
        if (!p1 || !p2) return null;
        const distMm = Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]);
        return {
          value: this.convertUnit(distMm, 'mm', lenUnit),
          unit: lenUnit,
        };
      }

      case 'LENGTH': {
        const geom = this.geometryRegistry.get(entities[0].entityId);
        if (!geom) return null;
        if (geom.kind === 'ARC') {
          if (!Number.isFinite(geom.radius) || geom.radius <= 0) return null;
          const arcLenMm = geom.radius * Math.abs(geom.endAngleRad - geom.startAngleRad);
          return {
            value: this.convertUnit(arcLenMm, 'mm', lenUnit),
            unit: lenUnit,
          };
        }
        if (geom.kind === 'POLYLINE' && geom.points.length >= 2) {
          let totalMm = 0;
          for (let i = 1; i < geom.points.length; i++) {
            const a = geom.points[i - 1];
            const b = geom.points[i];
            totalMm += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
          }
          return {
            value: this.convertUnit(totalMm, 'mm', lenUnit),
            unit: lenUnit,
          };
        }
        return null;
      }

      case 'RADIUS': {
        const geom = this.geometryRegistry.get(entities[0].entityId);
        if (!geom || geom.kind !== 'ARC' || !Number.isFinite(geom.radius) || geom.radius <= 0) {
          return null;
        }
        return {
          value: this.convertUnit(geom.radius, 'mm', lenUnit),
          unit: lenUnit,
        };
      }

      case 'DIAMETER': {
        const geom = this.geometryRegistry.get(entities[0].entityId);
        if (!geom || geom.kind !== 'ARC' || !Number.isFinite(geom.radius) || geom.radius <= 0) {
          return null;
        }
        return {
          value: this.convertUnit(geom.radius * 2, 'mm', lenUnit),
          unit: lenUnit,
        };
      }

      case 'ANGLE': {
        if (entities.length < 2) return null;
        const u = this.resolveDirection(entities[0]);
        const v = this.resolveDirection(entities[1]);
        if (!u || !v) return null;
        const lu = Math.hypot(u[0], u[1], u[2]);
        const lv = Math.hypot(v[0], v[1], v[2]);
        if (lu <= 1e-12 || lv <= 1e-12) return null;
        const cosTheta = Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (lu * lv)));
        const angleDeg = (Math.acos(cosTheta) * 180) / Math.PI;
        return { value: angleDeg, unit: 'deg' };
      }

      case 'AREA': {
        const geom = this.geometryRegistry.get(entities[0].entityId);
        if (!geom) return null;
        if (geom.kind === 'MESH_FACE' && geom.triangles.length > 0) {
          let totalMm2 = 0;
          for (const [a, b, c] of geom.triangles) {
            const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
            const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
            const cx = aby * acz - abz * acy;
            const cy = abz * acx - abx * acz;
            const cz = abx * acy - aby * acx;
            totalMm2 += 0.5 * Math.hypot(cx, cy, cz);
          }
          return { value: totalMm2, unit: 'mm2' };
        }
        if (geom.kind === 'SOLID_AABB') {
          const w = Math.abs(geom.max[0] - geom.min[0]);
          const h = Math.abs(geom.max[1] - geom.min[1]);
          const d = Math.abs(geom.max[2] - geom.min[2]);
          return { value: 2 * (w * h + h * d + d * w), unit: 'mm2' };
        }
        return null;
      }

      case 'VOLUME': {
        const geom = this.geometryRegistry.get(entities[0].entityId);
        if (!geom) return null;
        if (geom.kind === 'SOLID_AABB') {
          const w = Math.abs(geom.max[0] - geom.min[0]);
          const h = Math.abs(geom.max[1] - geom.min[1]);
          const d = Math.abs(geom.max[2] - geom.min[2]);
          if (w <= 0 || h <= 0 || d <= 0) return null;
          return { value: w * h * d, unit: 'mm3' };
        }
        if (geom.kind === 'MESH_FACE' && geom.triangles.length >= 4) {
          let signedSum = 0;
          for (const [a, b, c] of geom.triangles) {
            const cx = b[1] * c[2] - b[2] * c[1];
            const cy = b[2] * c[0] - b[0] * c[2];
            const cz = b[0] * c[1] - b[1] * c[0];
            signedSum += (a[0] * cx + a[1] * cy + a[2] * cz) / 6;
          }
          return { value: Math.abs(signedSum), unit: 'mm3' };
        }
        return null;
      }

      case 'BOUNDING_BOX': {
        const min: Vec3 = [Infinity, Infinity, Infinity];
        const max: Vec3 = [-Infinity, -Infinity, -Infinity];
        let foundAny = false;
        for (const ent of entities) {
          const geom = this.geometryRegistry.get(ent.entityId);
          if (!geom) {
            if (ent.translation) {
              this.expandBounds(min, max, ent.translation);
              foundAny = true;
            }
            continue;
          }
          if (geom.kind === 'POINT') {
            this.expandBounds(min, max, geom.position);
            foundAny = true;
          } else if (geom.kind === 'SOLID_AABB') {
            this.expandBounds(min, max, geom.min);
            this.expandBounds(min, max, geom.max);
            foundAny = true;
          } else if (geom.kind === 'POLYLINE') {
            geom.points.forEach((p) => this.expandBounds(min, max, p));
            foundAny = geom.points.length > 0 || foundAny;
          } else if (geom.kind === 'MESH_FACE') {
            for (const tri of geom.triangles) {
              tri.forEach((p) => this.expandBounds(min, max, p));
            }
            foundAny = geom.triangles.length > 0 || foundAny;
          } else if (geom.kind === 'ARC') {
            const r = geom.radius;
            const c = geom.center;
            this.expandBounds(min, max, [c[0] - r, c[1] - r, c[2] - r]);
            this.expandBounds(min, max, [c[0] + r, c[1] + r, c[2] + r]);
            foundAny = true;
          }
        }
        if (!foundAny) return null;
        return { value: { min, max }, unit: 'mm' };
      }

      case 'MASS_PROPERTIES': {
        const geom = this.geometryRegistry.get(entities[0].entityId);
        if (!geom || geom.kind !== 'SOLID_AABB') return null;
        const w = Math.abs(geom.max[0] - geom.min[0]);
        const h = Math.abs(geom.max[1] - geom.min[1]);
        const d = Math.abs(geom.max[2] - geom.min[2]);
        if (w <= 0 || h <= 0 || d <= 0) return null;
        const density = geom.densityKgPerMm3 ?? DEFAULT_STEEL_DENSITY_KG_PER_MM3;
        if (!Number.isFinite(density) || density <= 0) return null;

        const volume = w * h * d;
        const mass = volume * density;
        const centerOfMass: Vec3 = [
          (geom.min[0] + geom.max[0]) / 2,
          (geom.min[1] + geom.max[1]) / 2,
          (geom.min[2] + geom.max[2]) / 2,
        ];
        // Canonical box inertia tensor about centroid:
        // Ixx depends on y (h) and z (d); Iyy on x (w) and z (d); Izz on x (w) and y (h)
        const ixx = (mass * (h * h + d * d)) / 12;
        const iyy = (mass * (w * w + d * d)) / 12;
        const izz = (mass * (w * w + h * h)) / 12;

        const props: MassProperties280 = {
          mass,
          volume,
          centerOfMass,
          momentsOfInertia: [ixx, iyy, izz],
        };
        return { value: props, unit: 'kg' };
      }

      default:
        return null;
    }
  }

  private resolvePoint(entity: PersistentEntityId): Vec3 | null {
    const geom = this.geometryRegistry.get(entity.entityId);
    if (geom) {
      if (geom.kind === 'POINT') return [...geom.position] as Vec3;
      if (geom.kind === 'SOLID_AABB') {
        return [
          (geom.min[0] + geom.max[0]) / 2,
          (geom.min[1] + geom.max[1]) / 2,
          (geom.min[2] + geom.max[2]) / 2,
        ];
      }
      if (geom.kind === 'ARC') return [...geom.center] as Vec3;
      if (geom.kind === 'POLYLINE' && geom.points.length > 0) {
        return [...geom.points[0]] as Vec3;
      }
      if (geom.kind === 'MESH_FACE' && geom.triangles.length > 0) {
        const [a, b, c] = geom.triangles[0];
        return [
          (a[0] + b[0] + c[0]) / 3,
          (a[1] + b[1] + c[1]) / 3,
          (a[2] + b[2] + c[2]) / 3,
        ];
      }
    }
    if (entity.translation && entity.translation.every(Number.isFinite)) {
      return [...entity.translation] as Vec3;
    }
    return null;
  }

  private resolveDirection(entity: PersistentEntityId): Vec3 | null {
    const geom = this.geometryRegistry.get(entity.entityId);
    if (!geom) return null;
    if (geom.kind === 'MESH_FACE') {
      if (geom.normal) return [...geom.normal] as Vec3;
      if (geom.triangles.length > 0) {
        const [a, b, c] = geom.triangles[0];
        const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
        const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
        return [aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx];
      }
      return null;
    }
    if (geom.kind === 'ARC' && geom.direction) {
      return [...geom.direction] as Vec3;
    }
    if (geom.kind === 'POLYLINE') {
      if (geom.direction) return [...geom.direction] as Vec3;
      if (geom.points.length >= 2) {
        const a = geom.points[0];
        const b = geom.points[geom.points.length - 1];
        return [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      }
    }
    return null;
  }

  private computeAabbDistance(aMin: Vec3, aMax: Vec3, bMin: Vec3, bMax: Vec3): number {
    let sumSq = 0;
    for (let axis = 0; axis < 3; axis++) {
      const loA = Math.min(aMin[axis], aMax[axis]);
      const hiA = Math.max(aMin[axis], aMax[axis]);
      const loB = Math.min(bMin[axis], bMax[axis]);
      const hiB = Math.max(bMin[axis], bMax[axis]);
      if (hiA < loB) {
        const d = loB - hiA;
        sumSq += d * d;
      } else if (hiB < loA) {
        const d = loA - hiB;
        sumSq += d * d;
      }
    }
    return Math.sqrt(sumSq);
  }

  private expandBounds(min: Vec3, max: Vec3, p: Vec3): void {
    for (let axis = 0; axis < 3; axis++) {
      if (p[axis] < min[axis]) min[axis] = p[axis];
      if (p[axis] > max[axis]) max[axis] = p[axis];
    }
  }

  private getTargetLengthUnit(): MeasurementUnit {
    return this.state.unitSystem === 'IMPERIAL' ? 'in' : 'mm';
  }

  private assertFiniteVec3(v: Vec3, label: string): void {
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

  private notify(): void {
    const snapshot = this.getState();
    this.listeners.forEach((l) => l(snapshot));
  }
}
