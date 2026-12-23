import { GeometricOracleResult } from './types';

export interface OracleVerificationReport {
  verdict: 'PASS' | 'FAIL';
  maxError?: number;
  violations?: string[];
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export class GCSIndependentGeometricOracle {
  public static verifySketch(sketch: any, tolerance: number = 1e-4): GeometricOracleResult {
    if (!sketch || !sketch.entities || !sketch.constraints) {
      return {
        satisfied: false,
        maxError: Infinity,
        tolerance,
        evaluatedConstraints: 0,
        violations: ['Invalid sketch definition provided: missing entities or constraints'],
        details: []
      };
    }

    const entities = sketch.entities;
    const constraints = sketch.constraints;
    const violations: string[] = [];
    const details: string[] = [];
    let maxError = 0;
    let evaluatedCount = 0;

    const validateVector = (v: any, entityId: string): Vec3 | string => {
      if (!v || v.x === undefined || v.y === undefined || v.z === undefined) {
        return `Validation Error: Entity '${entityId}' has incomplete canonical coordinates.`;
      }
      if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) {
        return `Validation Error: Entity '${entityId}' contains non-finite canonical coordinates.`;
      }
      return { x: Number(v.x), y: Number(v.y), z: Number(v.z) };
    };

    const normalize3D = (v: Vec3, label: string): Vec3 | string => {
      if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) {
        return `Validation Error: Non-finite vector in ${label}.`;
      }
      const len = Math.hypot(v.x, v.y, v.z);
      if (len <= 1e-12 || !Number.isFinite(len)) {
        return `Degeneracy Violation: Zero-length vector in ${label}.`;
      }
      return { x: v.x / len, y: v.y / len, z: v.z / len };
    };

    const extractPoint3D = (entityId: string): Vec3 | string => {
      const entity = entities[entityId];
      if (!entity) return `Validation Error: Unresolved entity reference '${entityId}'.`;

      if (entity.type === 'POINT') {
        const x = entity.x;
        const y = entity.y;
        const z = entity.z ?? 0;
        if (x === undefined || y === undefined) {
          return `Validation Error: Entity '${entityId}' of type POINT is missing coordinates.`;
        }
        return validateVector({ x, y, z }, entityId);
      }

      if (!entity.geometry || !entity.geometry.data) {
        return `Validation Error: Entity '${entityId}' missing geometry.data.`;
      }
      const data = entity.geometry.data;
      switch (entity.type) {
        case 'POINT_3D':
        case 'DATUM_POINT':
          return validateVector({ x: data.x, y: data.y, z: data.z }, entityId);
        case 'LINE_3D':
        case 'DATUM_AXIS':
        case 'AXIS_3D':
        case 'CYLINDER':
        case 'PLANE':
        case 'DATUM_PLANE':
        case 'COORDINATE_SYSTEM': {
          const p = data.origin || data.center || data.position;
          if (p) return validateVector(p, entityId);
          break;
        }
        case 'CIRCLE_3D':
        case 'ARC_3D':
        case 'SPHERE':
          if (data.center) return validateVector(data.center, entityId);
          break;
        case 'RIGID_BODY':
        case 'ASSEMBLY_COMPONENT':
          if (data.position) return validateVector(data.position, entityId);
          break;
      }
      return `Validation Error: Entity '${entityId}' (${entity.type}) does not carry a 3D point.`;
    };

    const extractDirection3D = (entityId: string): Vec3 | string => {
      const entity = entities[entityId];
      if (!entity) return `Validation Error: Unresolved entity reference '${entityId}'.`;

      if (entity.type === 'LINE') {
        const p1Id = entity.p1Id || entity.startPointId || (entity.entityIds && entity.entityIds[0]);
        const p2Id = entity.p2Id || entity.endPointId || (entity.entityIds && entity.entityIds[1]);
        if (!p1Id || !p2Id) return `Validation Error: Line '${entityId}' missing endpoints.`;
        const p1 = extractPoint3D(p1Id);
        const p2 = extractPoint3D(p2Id);
        if (typeof p1 === 'string') return p1;
        if (typeof p2 === 'string') return p2;
        return normalize3D({ x: p2.x - p1.x, y: p2.y - p1.y, z: p2.z - p1.z }, entityId);
      }

      if (!entity.geometry || !entity.geometry.data) {
        return `Validation Error: Entity '${entityId}' missing geometry.data.`;
      }
      const data = entity.geometry.data;
      if (entity.type === 'LINE_3D' || entity.type === 'AXIS_3D' || entity.type === 'DATUM_AXIS') {
        const d = validateVector(data.direction, entityId);
        return typeof d === 'string' ? d : normalize3D(d, entityId);
      }
      if (entity.type === 'PLANE' || entity.type === 'DATUM_PLANE') {
        const n = validateVector(data.normal, entityId);
        return typeof n === 'string' ? n : normalize3D(n, entityId);
      }
      if (entity.type === 'CYLINDER') {
        const d = validateVector(data.axisDirection, entityId);
        return typeof d === 'string' ? d : normalize3D(d, entityId);
      }
      if (entity.type === 'CIRCLE_3D' || entity.type === 'ARC_3D') {
        const n = validateVector(data.normal, entityId);
        return typeof n === 'string' ? n : normalize3D(n, entityId);
      }
      if (entity.type === 'ASSEMBLY_COMPONENT' || entity.type === 'RIGID_BODY') {
        const euler = data.rotationEulerRad ?? data.orientationEulerRad ?? { x: 0, y: 0, z: 0 };
        const rx = Number(euler.x ?? 0);
        const ry = Number(euler.y ?? 0);
        if (!Number.isFinite(rx) || !Number.isFinite(ry)) {
          return `Validation Error: Component '${entityId}' has non-finite Euler angles.`;
        }
        return normalize3D(
          {
            x: Math.sin(ry),
            y: -Math.sin(rx) * Math.cos(ry),
            z: Math.cos(rx) * Math.cos(ry)
          },
          entityId
        );
      }
      return `Validation Error: Entity '${entityId}' (${entity.type}) has no canonical 3D direction/normal.`;
    };

    const getLinePoints2DOr3D = (entityId: string): [Vec3, Vec3] | string => {
      const entity = entities[entityId];
      if (!entity) return `Validation Error: Unresolved entity '${entityId}'.`;
      if (entity.type === 'LINE') {
        const p1Id = entity.p1Id || entity.startPointId || (entity.entityIds && entity.entityIds[0]);
        const p2Id = entity.p2Id || entity.endPointId || (entity.entityIds && entity.entityIds[1]);
        if (!p1Id || !p2Id) return `Validation Error: Line '${entityId}' missing start/end point.`;
        const p1 = extractPoint3D(p1Id);
        const p2 = extractPoint3D(p2Id);
        if (typeof p1 === 'string') return p1;
        if (typeof p2 === 'string') return p2;
        return [p1, p2];
      }
      const p1 = extractPoint3D(entityId);
      const d = extractDirection3D(entityId);
      if (typeof p1 === 'string') return p1;
      if (typeof d === 'string') return d;
      return [p1, { x: p1.x + d.x, y: p1.y + d.y, z: p1.z + d.z }];
    };

    const dot3 = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
    const cross3 = (a: Vec3, b: Vec3): Vec3 => ({
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x
    });
    const norm3 = (v: Vec3) => Math.hypot(v.x, v.y, v.z);

    const constrList = Array.isArray(constraints) ? constraints : Object.values(constraints);

    for (const constr of constrList as any[]) {
      if (constr.suppressionState === 'SUPPRESSED' || constr.suppressed === true) continue;
      evaluatedCount++;
      let err = 0;
      let constrDesc = `${constr.type} constraint '${constr.constraintId || constr.id || 'unnamed'}'`;
      let validationError: string | null = null;

      const type = String(constr.type).toUpperCase();
      const rawEntities = constr.entityIds || constr.entities || [];
      const entityIds: string[] = rawEntities.map((e: any) => (typeof e === 'string' ? e : e.entityId || e.id));
      const params = constr.parameters || {};

      if (type === 'DISTANCE') {
        const targetVal = Number(params.targetDistance ?? params.value ?? constr.value ?? constr.distance ?? 0);
        if (entityIds.length >= 2) {
          const eA = entities[entityIds[0]];
          const eB = entities[entityIds[1]];
          const ptA = extractPoint3D(entityIds[0]);
          const ptB = extractPoint3D(entityIds[1]);
          if (typeof ptA === 'string') validationError = ptA;
          else if (typeof ptB === 'string') validationError = ptB;
          else if (eB && (eB.type === 'PLANE' || eB.type === 'DATUM_PLANE')) {
            const n = extractDirection3D(entityIds[1]);
            if (typeof n === 'string') validationError = n;
            else {
              const signed = dot3({ x: ptA.x - ptB.x, y: ptA.y - ptB.y, z: ptA.z - ptB.z }, n);
              err = Math.abs(Math.abs(signed) - targetVal);
            }
          } else if (eA && (eA.type === 'PLANE' || eA.type === 'DATUM_PLANE')) {
            const n = extractDirection3D(entityIds[0]);
            if (typeof n === 'string') validationError = n;
            else {
              const signed = dot3({ x: ptB.x - ptA.x, y: ptB.y - ptA.y, z: ptB.z - ptA.z }, n);
              err = Math.abs(Math.abs(signed) - targetVal);
            }
          } else {
            const dist = norm3({ x: ptB.x - ptA.x, y: ptB.y - ptA.y, z: ptB.z - ptA.z });
            err = Math.abs(dist - targetVal);
            constrDesc += ` (3D dist=${dist.toFixed(6)}, target=${targetVal})`;
          }
        } else {
          validationError = `Validation Error: DISTANCE requires 2 entities.`;
        }
      } else if (type === 'COINCIDENT' || type === 'CONCENTRIC') {
        if (entityIds.length >= 2) {
          const pt1 = extractPoint3D(entityIds[0]);
          const pt2 = extractPoint3D(entityIds[1]);
          if (typeof pt1 === 'string') validationError = pt1;
          else if (typeof pt2 === 'string') validationError = pt2;
          else {
            err = norm3({ x: pt2.x - pt1.x, y: pt2.y - pt1.y, z: pt2.z - pt1.z });
            constrDesc += ` (${type} error=${err.toExponential(3)})`;
          }
        } else {
          validationError = `Validation Error: ${type} requires 2 entities.`;
        }
      } else if (type === 'POINT_ON_PLANE' || type === 'DATUM_REFERENCE') {
        if (entityIds.length >= 2) {
          const e0 = entities[entityIds[0]];
          const e1 = entities[entityIds[1]];
          const planeIsSecond = e1 && (e1.type === 'PLANE' || e1.type === 'DATUM_PLANE');
          const ptId = planeIsSecond ? entityIds[0] : entityIds[1];
          const plId = planeIsSecond ? entityIds[1] : entityIds[0];
          const p = extractPoint3D(ptId);
          const o = extractPoint3D(plId);
          const plEnt = entities[plId];
          if (plEnt && (plEnt.type === 'PLANE' || plEnt.type === 'DATUM_PLANE')) {
            const n = extractDirection3D(plId);
            if (typeof p === 'string') validationError = p;
            else if (typeof o === 'string') validationError = o;
            else if (typeof n === 'string') validationError = n;
            else {
              const offset = Number(params.offset ?? 0);
              const signed = dot3({ x: p.x - o.x, y: p.y - o.y, z: p.z - o.z }, n);
              err = Math.abs(signed - offset);
            }
          } else if (plEnt && (plEnt.type === 'AXIS_3D' || plEnt.type === 'DATUM_AXIS' || plEnt.type === 'LINE_3D')) {
            const d = extractDirection3D(plId);
            if (typeof p === 'string') validationError = p;
            else if (typeof o === 'string') validationError = o;
            else if (typeof d === 'string') validationError = d;
            else {
              err = norm3(cross3({ x: p.x - o.x, y: p.y - o.y, z: p.z - o.z }, d));
            }
          } else {
            validationError = `Validation Error: ${type} datum '${plId}' has unsupported datum type.`;
          }
        } else {
          validationError = `Validation Error: ${type} requires 2 entities.`;
        }
      } else if (type === 'POINT_ON_LINE') {
        if (entityIds.length >= 2) {
          const p = extractPoint3D(entityIds[0]);
          const o = extractPoint3D(entityIds[1]);
          const d = extractDirection3D(entityIds[1]);
          if (typeof p === 'string') validationError = p;
          else if (typeof o === 'string') validationError = o;
          else if (typeof d === 'string') validationError = d;
          else {
            err = norm3(cross3({ x: p.x - o.x, y: p.y - o.y, z: p.z - o.z }, d));
          }
        } else {
          validationError = `Validation Error: POINT_ON_LINE requires 2 entities.`;
        }
      } else if (type === 'LINE_ON_PLANE') {
        if (entityIds.length >= 2) {
          const oL = extractPoint3D(entityIds[0]);
          const dL = extractDirection3D(entityIds[0]);
          const oP = extractPoint3D(entityIds[1]);
          const nP = extractDirection3D(entityIds[1]);
          if (typeof oL === 'string') validationError = oL;
          else if (typeof dL === 'string') validationError = dL;
          else if (typeof oP === 'string') validationError = oP;
          else if (typeof nP === 'string') validationError = nP;
          else {
            const posErr = Math.abs(dot3({ x: oL.x - oP.x, y: oL.y - oP.y, z: oL.z - oP.z }, nP));
            const dirErr = Math.abs(dot3(dL, nP));
            err = Math.max(posErr, dirErr);
          }
        } else {
          validationError = `Validation Error: LINE_ON_PLANE requires 2 entities.`;
        }
      } else if (type === 'POINT_ON_CIRCLE') {
        if (entityIds.length >= 2) {
          const p = extractPoint3D(entityIds[0]);
          const circ = entities[entityIds[1]];
          const c = extractPoint3D(entityIds[1]);
          const n = extractDirection3D(entityIds[1]);
          const r = Number(circ?.geometry?.data?.radius ?? circ?.radius);
          if (typeof p === 'string') validationError = p;
          else if (typeof c === 'string') validationError = c;
          else if (typeof n === 'string') validationError = n;
          else if (!Number.isFinite(r) || r <= 0) validationError = `Validation Error: invalid circle radius.`;
          else {
            const diff = { x: p.x - c.x, y: p.y - c.y, z: p.z - c.z };
            const planeErr = Math.abs(dot3(diff, n));
            const radErr = Math.abs(norm3(diff) - r);
            err = Math.max(planeErr, radErr);
          }
        } else {
          validationError = `Validation Error: POINT_ON_CIRCLE requires 2 entities.`;
        }
      } else if (type === 'PARALLEL') {
        if (entityIds.length >= 2) {
          const u1 = extractDirection3D(entityIds[0]);
          const u2 = extractDirection3D(entityIds[1]);
          if (typeof u1 === 'string') validationError = u1;
          else if (typeof u2 === 'string') validationError = u2;
          else {
            err = norm3(cross3(u1, u2));
          }
        } else {
          validationError = `Validation Error: PARALLEL requires 2 entities.`;
        }
      } else if (type === 'PERPENDICULAR' || type === 'AXIS_PLANE') {
        if (entityIds.length >= 2) {
          const u1 = extractDirection3D(entityIds[0]);
          const u2 = extractDirection3D(entityIds[1]);
          if (typeof u1 === 'string') validationError = u1;
          else if (typeof u2 === 'string') validationError = u2;
          else {
            err = Math.abs(dot3(u1, u2));
          }
        } else {
          validationError = `Validation Error: ${type} requires 2 entities.`;
        }
      } else if (type === 'ANGLE') {
        if (entityIds.length >= 2) {
          const u1 = extractDirection3D(entityIds[0]);
          const u2 = extractDirection3D(entityIds[1]);
          if (typeof u1 === 'string') validationError = u1;
          else if (typeof u2 === 'string') validationError = u2;
          else {
            const targetAngleDeg = Number(
              params.angleDeg ??
                params.targetAngle ??
                params.angle ??
                params.value ??
                (params.angleRad !== undefined ? (params.angleRad * 180) / Math.PI : undefined) ??
                constr.value ??
                0
            );
            const targetRad = (targetAngleDeg * Math.PI) / 180;
            err = Math.abs(dot3(u1, u2) - Math.cos(targetRad));
          }
        } else {
          validationError = `Validation Error: ANGLE requires 2 entities.`;
        }
      } else if (type === 'COAXIAL' || type === 'AXIS_AXIS') {
        if (entityIds.length >= 2) {
          const o1 = extractPoint3D(entityIds[0]);
          const d1 = extractDirection3D(entityIds[0]);
          const o2 = extractPoint3D(entityIds[1]);
          const d2 = extractDirection3D(entityIds[1]);
          if (typeof o1 === 'string') validationError = o1;
          else if (typeof d1 === 'string') validationError = d1;
          else if (typeof o2 === 'string') validationError = o2;
          else if (typeof d2 === 'string') validationError = d2;
          else {
            const dirErr = norm3(cross3(d1, d2));
            const offErr = norm3(cross3({ x: o2.x - o1.x, y: o2.y - o1.y, z: o2.z - o1.z }, d1));
            err = Math.max(dirErr, offErr);
          }
        } else {
          validationError = `Validation Error: ${type} requires 2 entities.`;
        }
      } else if (type === 'PLANE_PLANE') {
        if (entityIds.length >= 2) {
          const o1 = extractPoint3D(entityIds[0]);
          const n1 = extractDirection3D(entityIds[0]);
          const o2 = extractPoint3D(entityIds[1]);
          const n2 = extractDirection3D(entityIds[1]);
          if (typeof o1 === 'string') validationError = o1;
          else if (typeof n1 === 'string') validationError = n1;
          else if (typeof o2 === 'string') validationError = o2;
          else if (typeof n2 === 'string') validationError = n2;
          else {
            const dirErr = norm3(cross3(n1, n2));
            const offset = Number(params.offset ?? 0);
            const planeDistErr = Math.abs(Math.abs(dot3({ x: o2.x - o1.x, y: o2.y - o1.y, z: o2.z - o1.z }, n1)) - offset);
            err = Math.max(dirErr, planeDistErr);
          }
        } else {
          validationError = `Validation Error: PLANE_PLANE requires 2 planes.`;
        }
      } else if (type === 'TANGENT') {
        if (entityIds.length >= 2) {
          const eA = entities[entityIds[0]];
          const eB = entities[entityIds[1]];
          if (eA?.type === 'SPHERE' && (eB?.type === 'PLANE' || eB?.type === 'DATUM_PLANE')) {
            const c = extractPoint3D(entityIds[0]);
            const o = extractPoint3D(entityIds[1]);
            const n = extractDirection3D(entityIds[1]);
            const r = Number(eA.geometry?.data?.radius);
            if (typeof c === 'string') validationError = c;
            else if (typeof o === 'string') validationError = o;
            else if (typeof n === 'string') validationError = n;
            else if (!Number.isFinite(r) || r <= 0) validationError = `Validation Error: invalid sphere radius.`;
            else {
              const dist = Math.abs(dot3({ x: c.x - o.x, y: c.y - o.y, z: c.z - o.z }, n));
              err = Math.abs(dist - r);
            }
          } else if (eB?.type === 'SPHERE' && (eA?.type === 'PLANE' || eA?.type === 'DATUM_PLANE')) {
            const c = extractPoint3D(entityIds[1]);
            const o = extractPoint3D(entityIds[0]);
            const n = extractDirection3D(entityIds[0]);
            const r = Number(eB.geometry?.data?.radius);
            if (typeof c === 'string') validationError = c;
            else if (typeof o === 'string') validationError = o;
            else if (typeof n === 'string') validationError = n;
            else if (!Number.isFinite(r) || r <= 0) validationError = `Validation Error: invalid sphere radius.`;
            else {
              const dist = Math.abs(dot3({ x: c.x - o.x, y: c.y - o.y, z: c.z - o.z }, n));
              err = Math.abs(dist - r);
            }
          } else {
            let circId = entityIds[0];
            let lineId = entityIds[1];
            let circ = entities[circId];
            let line = entities[lineId];
            if (circ && circ.type === 'LINE') {
              const tmpId = circId; circId = lineId; lineId = tmpId;
              const tmp = circ; circ = line; line = tmp;
            }
            if (circ && (circ.type === 'CIRCLE' || circ.type === 'ARC' || circ.type === 'CIRCLE_3D' || circ.type === 'ARC_3D') && line) {
              const centerPt = circ.type === 'CIRCLE' || circ.type === 'ARC'
                ? extractPoint3D(circ.centerPointId || circ.centerId)
                : extractPoint3D(circId);
              const lPts = getLinePoints2DOr3D(lineId);
              const radius = Number(circ.geometry?.data?.radius ?? circ.radius);
              if (typeof centerPt === 'string') validationError = centerPt;
              else if (typeof lPts === 'string') validationError = lPts;
              else if (!Number.isFinite(radius)) validationError = `Validation Error: invalid circle radius.`;
              else {
                const [p1, p2] = lPts;
                const d = normalize3D({ x: p2.x - p1.x, y: p2.y - p1.y, z: p2.z - p1.z }, lineId);
                if (typeof d === 'string') validationError = d;
                else {
                  const distToLine = norm3(cross3({ x: centerPt.x - p1.x, y: centerPt.y - p1.y, z: centerPt.z - p1.z }, d));
                  err = Math.abs(distToLine - radius);
                }
              }
            } else {
              validationError = `Validation Error: TANGENT requires circle/arc/sphere + line/plane.`;
            }
          }
        } else {
          validationError = `Validation Error: TANGENT requires 2 entities.`;
        }
      } else if (type === 'FIX' || type === 'LOCK') {
        if (entityIds.length >= 1) {
          const pt = extractPoint3D(entityIds[0]);
          if (typeof pt === 'string') validationError = pt;
          else if (params.value !== undefined) {
            err = Math.abs(pt.x - Number(params.value));
          } else {
            err = 0;
          }
        } else {
          validationError = `Validation Error: ${type} requires 1 entity.`;
        }
      } else if (type === 'ASSEMBLY_MATE' || type === 'ASSEMBLY_ALIGN' || type === 'RIGID_TRANSFORM') {
        if (entityIds.length >= 2) {
          const pA = extractPoint3D(entityIds[0]);
          const nA = extractDirection3D(entityIds[0]);
          const pB = extractPoint3D(entityIds[1]);
          const nB = extractDirection3D(entityIds[1]);
          if (typeof pA === 'string') validationError = pA;
          else if (typeof nA === 'string') validationError = nA;
          else if (typeof pB === 'string') validationError = pB;
          else if (typeof nB === 'string') validationError = nB;
          else {
            const offset = Number(params.offset ?? 0);
            const distErr = Math.abs(dot3({ x: pB.x - pA.x, y: pB.y - pA.y, z: pB.z - pA.z }, nA) - offset);
            const targetDot = type === 'ASSEMBLY_MATE' ? -1 : 1;
            const alignErr = Math.abs(dot3(nA, nB) - targetDot);
            err = Math.max(distErr, alignErr);
          }
        } else {
          validationError = `Validation Error: ${type} requires 2 components.`;
        }
      } else if (type === 'COLLINEAR') {
        if (entityIds.length >= 3) {
          const p1 = extractPoint3D(entityIds[0]);
          const p2 = extractPoint3D(entityIds[1]);
          const p3 = extractPoint3D(entityIds[2]);
          if (typeof p1 === 'string') validationError = p1;
          else if (typeof p2 === 'string') validationError = p2;
          else if (typeof p3 === 'string') validationError = p3;
          else {
            err = norm3(cross3({ x: p2.x - p1.x, y: p2.y - p1.y, z: p2.z - p1.z }, { x: p3.x - p1.x, y: p3.y - p1.y, z: p3.z - p1.z }));
          }
        } else {
          validationError = `Validation Error: COLLINEAR requires 3 points.`;
        }
      } else if (type === 'COPLANAR') {
        if (entityIds.length >= 4) {
          const p1 = extractPoint3D(entityIds[0]);
          const p2 = extractPoint3D(entityIds[1]);
          const p3 = extractPoint3D(entityIds[2]);
          const p4 = extractPoint3D(entityIds[3]);
          if (typeof p1 === 'string') validationError = p1;
          else if (typeof p2 === 'string') validationError = p2;
          else if (typeof p3 === 'string') validationError = p3;
          else if (typeof p4 === 'string') validationError = p4;
          else {
            const v12 = { x: p2.x - p1.x, y: p2.y - p1.y, z: p2.z - p1.z };
            const v13 = { x: p3.x - p1.x, y: p3.y - p1.y, z: p3.z - p1.z };
            const v14 = { x: p4.x - p1.x, y: p4.y - p1.y, z: p4.z - p1.z };
            err = Math.abs(dot3(v12, cross3(v13, v14)));
          }
        } else {
          validationError = `Validation Error: COPLANAR requires 4 points.`;
        }
      } else if (type === 'MIDPOINT') {
        if (entityIds.length >= 3) {
          const pMid = extractPoint3D(entityIds[0]);
          const pA = extractPoint3D(entityIds[1]);
          const pB = extractPoint3D(entityIds[2]);
          if (typeof pMid === 'string') validationError = pMid;
          else if (typeof pA === 'string') validationError = pA;
          else if (typeof pB === 'string') validationError = pB;
          else {
            err = norm3({
              x: pMid.x - 0.5 * (pA.x + pB.x),
              y: pMid.y - 0.5 * (pA.y + pB.y),
              z: pMid.z - 0.5 * (pA.z + pB.z)
            });
          }
        } else {
          validationError = `Validation Error: MIDPOINT requires 3 points.`;
        }
      } else if (type === 'SYMMETRY') {
        if (entityIds.length >= 3) {
          const pA = extractPoint3D(entityIds[0]);
          const pB = extractPoint3D(entityIds[1]);
          const o = extractPoint3D(entityIds[2]);
          const n = extractDirection3D(entityIds[2]);
          if (typeof pA === 'string') validationError = pA;
          else if (typeof pB === 'string') validationError = pB;
          else if (typeof o === 'string') validationError = o;
          else if (typeof n === 'string') validationError = n;
          else {
            const dA = dot3({ x: pA.x - o.x, y: pA.y - o.y, z: pA.z - o.z }, n);
            const dB = dot3({ x: pB.x - o.x, y: pB.y - o.y, z: pB.z - o.z }, n);
            err = Math.abs(dA + dB);
          }
        } else {
          validationError = `Validation Error: SYMMETRY requires 3 entities.`;
        }
      } else if (type === 'HORIZONTAL') {
        if (entityIds.length >= 1) {
          const lPts = getLinePoints2DOr3D(entityIds[0]);
          if (typeof lPts === 'string') validationError = lPts;
          else err = Math.abs(lPts[1].y - lPts[0].y);
        } else validationError = `Validation Error: HORIZONTAL requires 1 entity.`;
      } else if (type === 'VERTICAL') {
        if (entityIds.length >= 1) {
          const lPts = getLinePoints2DOr3D(entityIds[0]);
          if (typeof lPts === 'string') validationError = lPts;
          else err = Math.abs(lPts[1].x - lPts[0].x);
        } else validationError = `Validation Error: VERTICAL requires 1 entity.`;
      } else if (type === 'RADIUS') {
        if (entityIds.length >= 1) {
          const circ = entities[entityIds[0]];
          const radius = Number(circ?.geometry?.data?.radius ?? circ?.radius);
          const targetVal = Number(params.radius ?? constr.value ?? constr.radius ?? 0);
          if (!Number.isFinite(radius)) validationError = `Validation Error: invalid radius on '${entityIds[0]}'.`;
          else err = Math.abs(radius - targetVal);
        } else validationError = `Validation Error: RADIUS requires 1 entity.`;
      } else if (type === 'EQUAL') {
        if (entityIds.length >= 2) {
          const e1 = entities[entityIds[0]];
          const e2 = entities[entityIds[1]];
          if (e1 && e2) {
            if ((e1.type === 'CIRCLE' || e1.type === 'CIRCLE_3D') && (e2.type === 'CIRCLE' || e2.type === 'CIRCLE_3D')) {
              const r1 = Number(e1.geometry?.data?.radius ?? e1.radius);
              const r2 = Number(e2.geometry?.data?.radius ?? e2.radius);
              if (!Number.isFinite(r1) || !Number.isFinite(r2)) validationError = `Validation Error: non-finite radius.`;
              else err = Math.abs(r1 - r2);
            } else {
              const res1 = getLinePoints2DOr3D(entityIds[0]);
              const res2 = getLinePoints2DOr3D(entityIds[1]);
              if (typeof res1 === 'string') validationError = res1;
              else if (typeof res2 === 'string') validationError = res2;
              else {
                const len1 = norm3({ x: res1[1].x - res1[0].x, y: res1[1].y - res1[0].y, z: res1[1].z - res1[0].z });
                const len2 = norm3({ x: res2[1].x - res2[0].x, y: res2[1].y - res2[0].y, z: res2[1].z - res2[0].z });
                err = Math.abs(len1 - len2);
              }
            }
          } else {
            validationError = `Validation Error: EQUAL could not resolve entities.`;
          }
        } else validationError = `Validation Error: EQUAL requires 2 entities.`;
      } else {
        validationError = `Unsupported constraint type '${type}' cannot be verified fail-closed.`;
      }

      if (validationError) {
        violations.push(validationError);
        err = Infinity;
      }

      if (err > maxError) {
        maxError = err;
      }

      if (err > tolerance) {
        violations.push(`Violation in ${constrDesc}: error ${err.toExponential(4)} exceeds tolerance ${tolerance.toExponential(4)}`);
      } else {
        details.push(`Satisfied ${constrDesc}: error ${err.toExponential(4)} <= tolerance ${tolerance.toExponential(4)}`);
      }
    }

    const satisfied = violations.length === 0;
    return {
      satisfied,
      maxError,
      tolerance,
      evaluatedConstraints: evaluatedCount,
      violations,
      details
    };
  }

  public static verify(entities: any, constraints: any, result?: any, tolerance: number = 1e-4): OracleVerificationReport {
    void result;
    const sketch = { entities, constraints };
    const geomRes = this.verifySketch(sketch, tolerance);
    return {
      verdict: geomRes.satisfied ? 'PASS' : 'FAIL',
      maxError: geomRes.maxError,
      violations: geomRes.violations
    };
  }
}
