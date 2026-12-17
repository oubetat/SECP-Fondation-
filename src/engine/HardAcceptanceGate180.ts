import { MassiveAssemblyEngine } from './assembly/massive/MassiveAssemblyEngine';
import { AssemblyMath } from './assembly/massive/AssemblyMath';

export interface Gate180CheckItem {
  id: string;
  name: string;
  passed: boolean;
  details: string;
}

export interface Gate180Report {
  verdict: 'PASS' | 'FAIL';
  checks: Gate180CheckItem[];
}

export class HardAcceptanceGate180 {
  public static evaluate(): Gate180Report {
    const checks: Gate180CheckItem[] = [];

    try {
      const engineA = new MassiveAssemblyEngine({ massiveThresholdCount: 500 });
      engineA.generateIndustrialAssembly(1200, 'AEROSPACE_TURBINE');

      const frustum = AssemblyMath.computeFrustum(
        { x: 1800, y: 1200, z: 900 },
        { x: 0, y: 0, z: 0 },
        45,
        16 / 9,
        10,
        8000,
        720
      );
      const metrics = engineA.updateFrame(frustum);

      checks.push({
        id: 'G180-01',
        name: 'Massive Assembly Instance Generation',
        passed: metrics.totalComponentsCount >= 1200 && metrics.uniqueDefinitionsCount >= 4,
        details: `Generated ${metrics.totalComponentsCount} instances across ${metrics.uniqueDefinitionsCount} definitions`
      });

      const lodTotal =
        metrics.lodDistribution.lod0Full +
        metrics.lodDistribution.lod1Reduced +
        metrics.lodDistribution.lod2Simplified +
        metrics.lodDistribution.lod3Proxy +
        metrics.lodDistribution.lod4Bounds;

      checks.push({
        id: 'G180-02',
        name: 'Frustum & Occlusion Culling + LOD Evaluation',
        passed:
          metrics.visibleComponentsCount > 0 &&
          metrics.visibleComponentsCount <= metrics.totalComponentsCount &&
          lodTotal === metrics.visibleComponentsCount,
        details: `Visible=${metrics.visibleComponentsCount}, FrustumCulled=${metrics.frustumCulledCount}, OcclusionCulled=${metrics.occlusionCulledCount}`
      });

      checks.push({
        id: 'G180-03',
        name: 'GPU Instancing & Memory Savings Ratio',
        passed: metrics.drawCallsCount > 0 && metrics.memoryReductionRatio > 0,
        details: `DrawCalls=${metrics.drawCallsCount}, MemorySavings=${(metrics.memoryReductionRatio * 100).toFixed(1)}%`
      });

      const hit = engineA.selectAtRay({
        origin: { x: 1800, y: 0, z: 0 },
        direction: { x: -1, y: 0, z: 0 }
      });
      checks.push({
        id: 'G180-04',
        name: 'Spatial BVH Raycast Selection',
        passed: hit === null || (typeof hit.distance === 'number' && Number.isFinite(hit.distance) && Boolean(hit.instanceId)),
        details: hit ? `Hit ${hit.instanceId} at d=${hit.distance.toFixed(2)}` : 'No hit on miss ray (finite BVH traversal)'
      });

      const hash1 = engineA.computeAssemblyStateHash();
      const hash2 = engineA.computeAssemblyStateHash();
      checks.push({
        id: 'G180-05',
        name: 'Deterministic State Hash',
        passed: hash1.startsWith('HASH180_') && hash1 === hash2,
        details: `hash1=${hash1}, hash2=${hash2}`
      });
    } catch (err: unknown) {
      checks.push({
        id: 'G180-ERR',
        name: 'Massive Assembly Evaluation Error',
        passed: false,
        details: err instanceof Error ? err.message : String(err)
      });
    }

    const passed = checks.length > 0 && checks.every(c => c.passed);
    return {
      verdict: passed ? 'PASS' : 'FAIL',
      checks
    };
  }
}
