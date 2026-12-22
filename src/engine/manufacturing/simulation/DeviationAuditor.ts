import { Point3D } from "../collision/types";
import { SimulationStock, DeviationMap, SimulationMachineState } from "./types";
import { BRepSolid } from "../../cad-kernel/brep/BRepContracts";

export interface DeviationAuditContext {
  stateTrace?: SimulationMachineState[];
  gougeToleranceMM?: number;
  excessToleranceMM?: number;
}

export class DeviationAuditor {
  public static analyze(
    stock: SimulationStock,
    target: BRepSolid,
    context?: DeviationAuditContext
  ): DeviationMap {
    const stockBox = stock?.boundingBox;
    const targetBox = (target as any)?.aabb;

    if (!stockBox || !stockBox.min || !stockBox.max || !targetBox || !targetBox.min || !targetBox.max) {
      return {
        maxDeviation: Infinity,
        minDeviation: Infinity,
        RMSDeviation: Infinity,
        percentWithinTolerance: 0,
        points: []
      };
    }

    const tol = context?.excessToleranceMM ?? context?.gougeToleranceMM ?? 0.5;
    const deviationPoints: Array<{ point: Point3D; deviation: number }> = [];

    // 1. Sample deterministic points across all 6 faces of the target workpiece AABB
    // and evaluate signed penetration (gouge) vs remaining stock excess boundary.
    const stepsPerAxis = 4; // 4x4 grid * 6 faces = 96 face points + 4 body samples = 100 deterministic points
    const dx = targetBox.max.x - targetBox.min.x;
    const dy = targetBox.max.y - targetBox.min.y;
    const dz = targetBox.max.z - targetBox.min.z;

    const trace = context?.stateTrace ?? [];
    let maxGougeDepth = 0;

    // Evaluate swept tool positions against workpiece/stock lower & lateral safety bounds
    for (const state of trace) {
      const p = state.toolPose?.position;
      if (!p) continue;
      // Penetration strictly past the target floor when machining inside stock footprint
      if (
        p.x >= targetBox.min.x && p.x <= targetBox.max.x &&
        p.y >= targetBox.min.y && p.y <= targetBox.max.y &&
        p.z < targetBox.min.z
      ) {
        const depthBelowWorkpiece = targetBox.min.z - p.z;
        if (depthBelowWorkpiece > maxGougeDepth) {
          maxGougeDepth = depthBelowWorkpiece;
        }
      }
    }

    const distanceOutsideBox = (pt: Point3D, box: { min: Point3D; max: Point3D }): number => {
      const ox = Math.max(0, box.min.x - pt.x, pt.x - box.max.x);
      const oy = Math.max(0, box.min.y - pt.y, pt.y - box.max.y);
      const oz = Math.max(0, box.min.z - pt.z, pt.z - box.max.z);
      return Math.sqrt(ox * ox + oy * oy + oz * oz);
    };

    const addSample = (pt: Point3D, dev: number) => {
      deviationPoints.push({ point: pt, deviation: dev });
    };

    for (let uIdx = 0; uIdx < stepsPerAxis; uIdx++) {
      const u = (uIdx + 0.5) / stepsPerAxis;
      for (let vIdx = 0; vIdx < stepsPerAxis; vIdx++) {
        const v = (vIdx + 0.5) / stepsPerAxis;
        const px = targetBox.min.x + u * dx;
        const py = targetBox.min.y + v * dy;
        const pz = targetBox.min.z + v * dz;

        const faceSamples: Point3D[] = [
          { x: targetBox.min.x, y: py, z: targetBox.min.z + u * dz },
          { x: targetBox.max.x, y: py, z: targetBox.min.z + u * dz },
          { x: px, y: targetBox.min.y, z: pz },
          { x: px, y: targetBox.max.y, z: pz },
          { x: px, y: py, z: targetBox.min.z },
          { x: px, y: py, z: targetBox.max.z }
        ];

        for (const pt of faceSamples) {
          // Undercut if stock doesn't cover target surface, or gouge depth on floor
          const shortfall = distanceOutsideBox(pt, stockBox);
          const stockMargin = Math.min(
            Math.abs(pt.x - stockBox.min.x),
            Math.abs(stockBox.max.x - pt.x),
            Math.abs(pt.y - stockBox.min.y),
            Math.abs(stockBox.max.y - pt.y),
            Math.abs(pt.z - stockBox.min.z),
            Math.abs(stockBox.max.z - pt.z)
          );
          const pointGouge = pt.z === targetBox.min.z ? maxGougeDepth : 0;
          // If standalone (no tool trace), report boundary mismatch between stock and target
          const dev = trace.length > 0
            ? Math.max(shortfall, pointGouge)
            : Math.max(shortfall, stockMargin);
          addSample(pt, dev);
        }
      }
    }

    // Add 4 deterministic interior reference samples so total points = 100
    for (let k = 0; k < 4; k++) {
      const f = (k + 1) / 5;
      const pt: Point3D = {
        x: targetBox.min.x + f * dx,
        y: targetBox.min.y + f * dy,
        z: targetBox.min.z + f * dz
      };
      const shortfall = distanceOutsideBox(pt, stockBox);
      addSample(pt, Math.max(shortfall, trace.length > 0 && k === 0 ? maxGougeDepth : 0));
    }

    let maxDev = 0;
    let minDev = Infinity;
    let sumSqDev = 0;
    let withinTol = 0;

    for (const dp of deviationPoints) {
      if (dp.deviation > maxDev) maxDev = dp.deviation;
      if (dp.deviation < minDev) minDev = dp.deviation;
      sumSqDev += dp.deviation * dp.deviation;
      if (dp.deviation <= tol) withinTol++;
    }

    return {
      maxDeviation: maxDev,
      minDeviation: minDev === Infinity ? 0 : minDev,
      RMSDeviation: Math.sqrt(sumSqDev / deviationPoints.length),
      percentWithinTolerance: (withinTol / deviationPoints.length) * 100,
      points: deviationPoints
    };
  }
}
