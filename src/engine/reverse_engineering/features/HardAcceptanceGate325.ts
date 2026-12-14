import { FeatureRecognitionEngine320 } from './FeatureRecognitionEngine320';
import { HealedMeshDataset } from '../mesh/MeshHealingTypes319';

export class HardAcceptanceGate325 {
  public static async runGate(): Promise<{
    passed: boolean;
    verdict: string;
    score: number;
    totalAssertions: number;
    passedAssertions: number;
    details: string[];
  }> {
    const details: string[] = [];
    const addDetail = (passed: boolean, msg: string) => {
      details.push(`${passed ? 'PASS' : 'FAIL'}: ${msg}`);
      return passed;
    };

    // 1. Setup Data
    const canonicalMesh: HealedMeshDataset = {
      healedMeshId: 'MESH-HAG325',
      parentMeshId: 'MESH-HAG325-RAW',
      registrationId: 'REG-HAG325',
      status: 'COMMITTED',
      vertices: [
        { vertexId: 0, x: 0, y: 0, z: 0, sourceType: 'MEASURED', confidence: 1.0 },
        { vertexId: 1, x: 50, y: 0, z: 0, sourceType: 'MEASURED', confidence: 1.0 },
        { vertexId: 2, x: 0, y: 50, z: 0, sourceType: 'MEASURED', confidence: 1.0 }
      ],
      triangles: [
        { triangleId: 0, v0: 0, v1: 1, v2: 2, normal: [0, 0, 1], area: 1250, isDegenerate: false, isInterpolated: false }
      ],
      halfEdges: [],
      defectsDetected: [],
      defectsRepaired: [],
      units: 'mm',
      globalCoordinateFrame: 'WORLD_MM',
      bounds: { minX: 0, minY: 0, minZ: 0, maxX: 50, maxY: 50, maxZ: 100, diagonalMm: 122.47 },
      topologyMetrics: {
        vertexCount: 3, triangleCount: 1, edgeCount: 3, boundaryEdgeCount: 3,
        nonManifoldEdgeCount: 0, duplicateVertexCount: 0, duplicateTriangleCount: 0,
        degenerateTriangleCount: 0, connectedComponentsCount: 1, isManifold: true,
        isWatertight: true, hasOpenBoundaries: false, minTriangleAreaMm2: 1250,
        maxTriangleAreaMm2: 1250, meanTriangleAreaMm2: 1250, aspectRatioMin: 1,
        aspectRatioMax: 1, aspectRatioMean: 1
      },
      topologyChangeReport: {
        verticesBefore: 3, verticesAfter: 3, verticesDelta: 0,
        trianglesBefore: 1, trianglesAfter: 1, trianglesDelta: 0,
        halfEdgesBefore: 0, halfEdgesAfter: 0, nonManifoldEdgesBefore: 0,
        nonManifoldEdgesAfter: 0, boundaryEdgesBefore: 3, boundaryEdgesAfter: 3,
        degenerateFacesRemoved: 0, duplicateVerticesMerged: 0, invertedNormalsFlipped: 0,
        holesFilledCount: 0, topologyChanged: false
      },
      deviationReport: {
        referenceCloudId: 'CLOUD-HAG325', preHealingRmseMm: 0, postHealingRmseMm: 0,
        maxDisplacementMm: 0, meanDisplacementMm: 0, preHealingMaxDevMm: 0,
        postHealingMaxDevMm: 0, outOfToleranceCount: 0, toleranceMm: 0.05, deviationIncreased: false
      },
      provenance: {
        healedMeshId: 'MESH-HAG325',
        parentMeshId: 'MESH-HAG325-RAW',
        registrationId: 'REG-HAG325',
        policy: {
          mode: 'CONSERVATIVE',
          mergeVerticesToleranceMm: 0.02,
          maxAutoFillHoleAreaMm2: 25,
          protectPhysicalHoles: true,
          allowNormalReorientation: true,
          cleanupDegenerateTriangles: true,
          maxAllowedHealingDeviationMm: 0.05
        },
        executedOperations: [],
        timestamp: new Date().toISOString(),
        executionTimeMs: 1,
        healedMeshHash: 'HASH-HAG325',
        topologyHash: 'TOPO-HAG325'
      },
      createdAt: new Date().toISOString()
    };

    // 2. Run Engine
    const engine = FeatureRecognitionEngine320.getInstance();
    const session = engine.prepare(canonicalMesh);
    engine.segment(session, canonicalMesh, {
      normalToleranceDeg: 5,
      minSegmentAreaMm2: 1,
      ransacIterations: 10,
      fittingToleranceMm: 0.05,
      minCoverageRatio: 0.5
    });
    engine.detectPrimitives(session, canonicalMesh);
    engine.classify(session);
    const features = engine.commit(session);

    // 3. Assertions
    const a1 = addDetail(features.length > 0, 'Features recognized');
    const a2 = addDetail(session.status === 'COMPLETED', 'Pipeline status is COMPLETED');
    const a3 = addDetail(features[0]?.confidence.score > 0.5, 'Feature confidence high');

    const passedAssertions = [a1, a2, a3].filter(Boolean).length;
    
    return {
      passed: passedAssertions === 3,
      verdict: passedAssertions === 3 ? 'REAL_PIPELINE_VERIFIED' : 'PIPELINE_FAILED',
      score: (passedAssertions / 3) * 100,
      totalAssertions: 3,
      passedAssertions,
      details
    };
  }
}
