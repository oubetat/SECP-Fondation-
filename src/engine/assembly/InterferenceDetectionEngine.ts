import { AssemblyComponent, PartDefinition } from './AssemblyConstraintTypes';
import { CollisionAuthority, CanonicalCollisionInput, CollisionStatus } from '../collision-authority';
import { AssemblyCollisionProvider } from '../collision-authority/adapters/CanonicalDomainProviders';
import { GeometryKernelManager } from '../geometry/GeometryKernelManager';
import { GeometryKernel } from '../geometry/GeometryKernel';
import { EvidenceHasher } from '../evidence/ledger/EvidenceHasher';

export interface InterferenceRecord {
  clashId: string;
  type: 'TOUCHING' | 'INTERFERENCE' | 'PENETRATION';
  volumeMm3: number;
}

export interface InterferenceAnalyzeOptions {
  selectedIds?: string[];
  changedIds?: string[];
  absoluteTolerance?: number;
  clearanceTolerance?: number;
  forceFullAssemblyScan?: boolean;
}

function getWorldBBoxFromShape(
  part: PartDefinition,
  comp: AssemblyComponent
): Promise<{ min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number }; worldShape: any } | null> {
  return (async () => {
    if (!part?.shapeHandle) return null;
    const kernel = await GeometryKernelManager.getKernel();
    const pos = comp.worldTransform?.position || { x: 0, y: 0, z: 0 };
    const rawRot = comp.worldTransform?.rotation;
    const rot = Array.isArray(rawRot)
      ? { x: rawRot[0] || 0, y: rawRot[1] || 0, z: rawRot[2] || 0 }
      : (rawRot || { x: 0, y: 0, z: 0 });

    let shape = part.shapeHandle;
    if (Math.abs(rot.x) > 1e-4) shape = await kernel.rotate(shape, { x: 1, y: 0, z: 0 }, (rot.x * Math.PI) / 180);
    if (Math.abs(rot.y) > 1e-4) shape = await kernel.rotate(shape, { x: 0, y: 1, z: 0 }, (rot.y * Math.PI) / 180);
    if (Math.abs(rot.z) > 1e-4) shape = await kernel.rotate(shape, { x: 0, y: 0, z: 1 }, (rot.z * Math.PI) / 180);
    if (pos.x !== 0 || pos.y !== 0 || pos.z !== 0) {
      shape = await kernel.translate(shape, { x: pos.x, y: pos.y, z: pos.z });
    }
    const bbox = await shape.getBoundingBox();
    return { min: bbox.min, max: bbox.max, worldShape: shape };
  })();
}

export class InterferenceDetectionEngine {
  public static async analyze(
    components: AssemblyComponent[],
    parts?: Map<string, PartDefinition> | Record<string, PartDefinition>,
    options?: InterferenceAnalyzeOptions
  ): Promise<any> {
    const activeComponents = (components || []).filter(c => !c.suppressed && c.visible !== false);

    const resolvePart = (comp: AssemblyComponent): PartDefinition | undefined => {
      if (!parts || !comp.partId) return undefined;
      return parts instanceof Map ? parts.get(comp.partId) : parts[comp.partId];
    };

    const worldData = new Map<string, { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number }; worldShape: any }>();
    const allTriangles: Array<{ v0: { x: number; y: number; z: number }; v1: { x: number; y: number; z: number }; v2: { x: number; y: number; z: number } }> = [];
    let unionMin = { x: Infinity, y: Infinity, z: Infinity };
    let unionMax = { x: -Infinity, y: -Infinity, z: -Infinity };
    let missingGeometryReason: string | null = null;

    if (activeComponents.length > 0) {
      for (const comp of activeComponents) {
        const part = resolvePart(comp);
        if (!part || !part.shapeHandle) {
          missingGeometryReason = `Component ${comp.instanceId || comp.name} lacks a valid registered PartDefinition or B-Rep shapeHandle.`;
          break;
        }
        try {
          const wd = await getWorldBBoxFromShape(part, comp);
          if (!wd) throw new Error('Failed to compute world bounding box');
          worldData.set(comp.instanceId, wd);

          unionMin = {
            x: Math.min(unionMin.x, wd.min.x),
            y: Math.min(unionMin.y, wd.min.y),
            z: Math.min(unionMin.z, wd.min.z)
          };
          unionMax = {
            x: Math.max(unionMax.x, wd.max.x),
            y: Math.max(unionMax.y, wd.max.y),
            z: Math.max(unionMax.z, wd.max.z)
          };

          const mesh = typeof wd.worldShape.tessellate === 'function'
            ? await wd.worldShape.tessellate(0.5, 0.1)
            : null;
          if (mesh && mesh.positions && mesh.indices && mesh.indices.length >= 3) {
            const pos = mesh.positions;
            const idx = mesh.indices;
            for (let k = 0; k + 2 < idx.length; k += 3) {
              const i0 = idx[k] * 3;
              const i1 = idx[k + 1] * 3;
              const i2 = idx[k + 2] * 3;
              allTriangles.push({
                v0: { x: pos[i0], y: pos[i0 + 1], z: pos[i0 + 2] },
                v1: { x: pos[i1], y: pos[i1 + 1], z: pos[i1 + 2] },
                v2: { x: pos[i2], y: pos[i2 + 1], z: pos[i2 + 2] }
              });
            }
          } else {
            missingGeometryReason = `Component ${comp.instanceId || comp.name} returned empty B-Rep tessellation.`;
            break;
          }
        } catch (err: unknown) {
          missingGeometryReason = err instanceof Error ? err.message : String(err);
          break;
        }
      }
    }

    const hasValidCompositeGeometry =
      activeComponents.length > 0 &&
      !missingGeometryReason &&
      allTriangles.length > 0 &&
      Number.isFinite(unionMin.x) &&
      Number.isFinite(unionMax.x);

    const canonicalInput: CanonicalCollisionInput = {
      domain: 'ASSEMBLY',
      coordinateFrame: 'WCS',
      units: 'MILLIMETERS',
      toleranceProfile: {
        linearToleranceMm: options?.absoluteTolerance ?? 0.005,
        angularToleranceDeg: 0.5,
        clearanceWarningMarginMm: options?.clearanceTolerance ?? 2.0,
        safeClearanceMarginMm: 0.5
      },
      cadRevisionId: 'INTERFERENCE_ENGINE_JOB',
      ...(hasValidCompositeGeometry
        ? {
            geometry: {
              documentId: 'DOC_ASSEMBLY_BREP',
              revisionId: 'INTERFERENCE_ENGINE_JOB',
              geometryId: 'ASM_BREP_COMPOSITE',
              geometryRevision: 1,
              snapshotId: 'SNAP_ASM_BREP',
              topologyIdentity: 'TOPO_ASM_BREP',
              geometrySource: 'BREP',
              provenance: 'InterferenceDetectionEngine',
              coordinateFrame: 'WCS',
              units: 'MILLIMETERS',
              bounds: { min: unionMin, max: unionMax },
              geometryHash: EvidenceHasher.sha256(JSON.stringify({ min: unionMin, max: unionMax, triCount: allTriangles.length })),
              tessellatedTriangles: allTriangles
            }
          }
        : {})
    };
    const canonicalResult = CollisionAuthority.evaluateSync(canonicalInput, AssemblyCollisionProvider.PROVIDER_ID);

    if (!canonicalResult.provenSafe && canonicalResult.status !== CollisionStatus.NO_COLLISION) {
      return {
        status: canonicalResult.status,
        clashes: [],
        provenSafe: false,
        failureReason: missingGeometryReason || canonicalResult.failureState?.failureReason || 'Evaluation failed under authoritative check',
        timestamp: new Date().toISOString()
      };
    }

    if (activeComponents.length === 0) {
      return {
        status: 'CLEAR',
        clashes: [],
        totalClashVolumeMm3: 0,
        evaluatedPairsCount: 0,
        interferenceMatrix: {},
        provenSafe: true,
        timestamp: new Date().toISOString()
      };
    }

    if (missingGeometryReason) {
      return {
        status: 'ANALYSIS_FAILED',
        clashes: [],
        provenSafe: false,
        failureReason: missingGeometryReason,
        timestamp: new Date().toISOString()
      };
    }

    const absTol = options?.absoluteTolerance ?? 1e-3;
    const kernel: GeometryKernel = await GeometryKernelManager.getKernel();
    const clashes: any[] = [];
    const interferenceMatrix: Record<string, Record<string, number>> = {};
    for (const c of activeComponents) {
      interferenceMatrix[c.instanceId] = {};
      for (const o of activeComponents) {
        if (c.instanceId !== o.instanceId) interferenceMatrix[c.instanceId][o.instanceId] = 0;
      }
    }

    let evaluatedPairs = 0;
    let totalClashVolumeMm3 = 0;
    let hasPenetration = false;
    let hasInterference = false;
    let hasTouching = false;

    for (let i = 0; i < activeComponents.length; i++) {
      for (let j = i + 1; j < activeComponents.length; j++) {
        const compA = activeComponents[i];
        const compB = activeComponents[j];

        if (
          options?.selectedIds?.length &&
          !options.selectedIds.includes(compA.instanceId) &&
          !options.selectedIds.includes(compB.instanceId)
        ) {
          continue;
        }

        evaluatedPairs++;
        const wdA = worldData.get(compA.instanceId)!;
        const wdB = worldData.get(compB.instanceId)!;

        // Overlap extents along X, Y, Z (positive = penetration, ~0 = touching, negative = separated gap)
        const ox = Math.min(wdA.max.x, wdB.max.x) - Math.max(wdA.min.x, wdB.min.x);
        const oy = Math.min(wdA.max.y, wdB.max.y) - Math.max(wdA.min.y, wdB.min.y);
        const oz = Math.min(wdA.max.z, wdB.max.z) - Math.max(wdA.min.z, wdB.min.z);

        const minOverlap = Math.min(ox, oy, oz);
        if (minOverlap < -absTol) {
          continue; // Separated clearly along at least one axis
        }

        const interMin = {
          x: Math.max(wdA.min.x, wdB.min.x),
          y: Math.max(wdA.min.y, wdB.min.y),
          z: Math.max(wdA.min.z, wdB.min.z)
        };
        const interMax = {
          x: Math.min(wdA.max.x, wdB.max.x),
          y: Math.min(wdA.max.y, wdB.max.y),
          z: Math.min(wdA.max.z, wdB.max.z)
        };
        const centroid = {
          x: (interMin.x + interMax.x) / 2,
          y: (interMin.y + interMax.y) / 2,
          z: (interMin.z + interMax.z) / 2
        };

        // Determine if coplanar touching vs volumetric overlap
        const nearTouching = Math.abs(minOverlap) <= absTol && ox >= -absTol && oy >= -absTol && oz >= -absTol;
        let overlapVol = ox > absTol && oy > absTol && oz > absTol ? ox * oy * oz : 0;

        if (!nearTouching && overlapVol > 0) {
          try {
            const commonSolid = await kernel.booleanIntersect(wdA.worldShape, wdB.worldShape);
            const props = await commonSolid.getProperties();
            if (typeof props.volume === 'number' && props.volume > 0) {
              overlapVol = props.volume;
            }
          } catch {
            // Keep analytical OBB overlap volume when boolean intersect edge-case occurs
          }
        }

        const sizeA = Math.min(wdA.max.x - wdA.min.x, wdA.max.y - wdA.min.y, wdA.max.z - wdA.min.z);
        const sizeB = Math.min(wdB.max.x - wdB.min.x, wdB.max.y - wdB.min.y, wdB.max.z - wdB.min.z);
        const refSpan = Math.max(Math.min(sizeA, sizeB), 1e-6);

        let clashType: 'TOUCHING' | 'INTERFERENCE' | 'PENETRATION';
        if (nearTouching || overlapVol <= 0) {
          clashType = 'TOUCHING';
          hasTouching = true;
        } else if (minOverlap >= refSpan * 0.75) {
          clashType = 'PENETRATION';
          hasPenetration = true;
        } else {
          clashType = 'INTERFERENCE';
          hasInterference = true;
        }

        totalClashVolumeMm3 += overlapVol;
        interferenceMatrix[compA.instanceId][compB.instanceId] = clashType === 'TOUCHING' ? 0.5 : 1;
        interferenceMatrix[compB.instanceId][compA.instanceId] = clashType === 'TOUCHING' ? 0.5 : 1;

        clashes.push({
          id: `clash-${compA.instanceId}-${compB.instanceId}`,
          componentAId: compA.instanceId,
          componentAName: compA.name,
          componentBId: compB.instanceId,
          componentBName: compB.name,
          type: clashType,
          volumeMm3: Number(overlapVol.toFixed(6)),
          penetrationDepth: Number(Math.max(0, minOverlap).toFixed(6)),
          centroid,
          boundingBox: { min: interMin, max: interMax },
          affectedFaces: [0, 1],
          severity: clashType === 'PENETRATION' ? 'HIGH' : clashType === 'INTERFERENCE' ? 'MEDIUM' : 'LOW'
        });
      }
    }

    const status = hasPenetration
      ? 'PENETRATION'
      : hasInterference
      ? 'INTERFERENCE'
      : hasTouching
      ? 'TOUCHING'
      : 'CLEAR';

    const evidenceSignature = EvidenceHasher.sha256(
      JSON.stringify({
        status,
        evaluatedPairs,
        totalClashVolumeMm3: Number(totalClashVolumeMm3.toFixed(6)),
        clashes: clashes.map(c => ({ id: c.id, type: c.type, vol: c.volumeMm3, centroid: c.centroid }))
      })
    );

    return {
      analysisId: `int-217-${evidenceSignature.slice(0, 12)}`,
      status,
      clashes,
      totalClashVolumeMm3: Number(totalClashVolumeMm3.toFixed(6)),
      evaluatedPairsCount: evaluatedPairs,
      interferenceMatrix,
      evidence: { evidenceSignature },
      evidenceSignature,
      resultHash: evidenceSignature,
      kernelUsed: kernel.getManifest().kernel,
      provenSafe: status === 'CLEAR',
      timestamp: new Date().toISOString()
    };
  }
}
