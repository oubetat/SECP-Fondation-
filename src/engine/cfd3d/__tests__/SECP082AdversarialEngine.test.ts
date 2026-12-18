import { beforeAll, describe, expect, it } from 'vitest';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { Fvm3DMeshGenerator } from '../Fvm3DMeshGenerator';
import { SECP082AdversarialEngine } from '../SECP082AdversarialEngine';
import { AirfoilMeshGenerator } from '../mesh/AirfoilMeshGenerator';

describe('SECP082AdversarialEngine & Fvm3DMeshGenerator.auditMeshQuality', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('blocks all 12/12 adversarial CFD mutations (M1..M12)', () => {
    const report = SECP082AdversarialEngine.runAdversarialSuite();
    expect(report.totalMutations).toBe(12);
    expect(report.blockedMutations).toBe(12);
    expect(report.rejectionRatePercent).toBe(100);
    expect(report.allMutationsBlocked).toBe(true);
    for (const m of report.mutations) {
      expect(m.detectedAndRejected, `${m.mutationId} (${m.name}) must be rejected`).toBe(true);
    }
  });

  it('M1: rejects zero, non-unit, and NaN face normal vectors', () => {
    const baseMesh = Fvm3DMeshGenerator.generate3DBlockMesh('m1-test', 1.0, 0.1, 0.1, 4, 2, 2);

    const zeroNormal = Fvm3DMeshGenerator.cloneMesh(baseMesh);
    zeroNormal.faces[0].normal = { x: 0, y: 0, z: 0 };
    const zeroAudit = Fvm3DMeshGenerator.auditMeshQuality(zeroNormal.cells, zeroNormal.faces);
    expect(zeroAudit.passed).toBe(false);
    expect(zeroAudit.hasDegenerateCells).toBe(true);
    expect(zeroAudit.meshQualityStatus).toBe('DEGENERATE');

    const nonUnitNormal = Fvm3DMeshGenerator.cloneMesh(baseMesh);
    nonUnitNormal.faces[0].normal = { x: 2.0, y: 0, z: 0 };
    const nonUnitAudit = Fvm3DMeshGenerator.auditMeshQuality(nonUnitNormal.cells, nonUnitNormal.faces);
    expect(nonUnitAudit.passed).toBe(false);
    expect(nonUnitAudit.hasDegenerateCells).toBe(true);

    const nanNormal = Fvm3DMeshGenerator.cloneMesh(baseMesh);
    nanNormal.faces[0].normal = { x: Number.NaN, y: 0, z: 0 };
    const nanAudit = Fvm3DMeshGenerator.auditMeshQuality(nanNormal.cells, nanNormal.faces);
    expect(nanAudit.passed).toBe(false);
    expect(nanAudit.hasDegenerateCells).toBe(true);
  });

  it('M3: rejects out-of-bounds, self-referential, and duplicate neighbor indices', () => {
    const baseMesh = Fvm3DMeshGenerator.generate3DBlockMesh('m3-test', 1.0, 0.1, 0.1, 4, 2, 2);

    // Out-of-bounds neighborCellId
    const badNeighbor = Fvm3DMeshGenerator.cloneMesh(baseMesh);
    badNeighbor.faces[0].neighborCellId = 99999;
    const neighborAudit = Fvm3DMeshGenerator.auditMeshQuality(badNeighbor.cells, badNeighbor.faces);
    expect(neighborAudit.isNeighborConsistent).toBe(false);
    expect(neighborAudit.passed).toBe(false);

    // Out-of-bounds ownerCellId
    const badOwner = Fvm3DMeshGenerator.cloneMesh(baseMesh);
    badOwner.faces[0].ownerCellId = -1;
    const ownerAudit = Fvm3DMeshGenerator.auditMeshQuality(badOwner.cells, badOwner.faces);
    expect(ownerAudit.isNeighborConsistent).toBe(false);
    expect(ownerAudit.passed).toBe(false);

    // Self-referential internal face
    const selfRef = Fvm3DMeshGenerator.cloneMesh(baseMesh);
    const internalFace = selfRef.faces.find(f => f.neighborCellId !== -1)!;
    internalFace.neighborCellId = internalFace.ownerCellId;
    const selfRefAudit = Fvm3DMeshGenerator.auditMeshQuality(selfRef.cells, selfRef.faces);
    expect(selfRefAudit.isNeighborConsistent).toBe(false);
    expect(selfRefAudit.passed).toBe(false);

    // Duplicate internal cell pair
    const dupPair = Fvm3DMeshGenerator.cloneMesh(baseMesh);
    const internalFaces = dupPair.faces.filter(f => f.neighborCellId !== -1);
    internalFaces[1].ownerCellId = internalFaces[0].neighborCellId;
    internalFaces[1].neighborCellId = internalFaces[0].ownerCellId;
    const dupAudit = Fvm3DMeshGenerator.auditMeshQuality(dupPair.cells, dupPair.faces);
    expect(dupAudit.isNeighborConsistent).toBe(false);
    expect(dupAudit.passed).toBe(false);
  });

  it('M12: rejects extreme aspect ratio (> 500), extreme skewness (> 0.95), and non-finite cell metrics', () => {
    const baseMesh = Fvm3DMeshGenerator.generate3DBlockMesh('m12-test', 1.0, 0.1, 0.1, 4, 2, 2);

    const highAR = Fvm3DMeshGenerator.cloneMesh(baseMesh);
    highAR.cells[0].aspectRatio = 999.0;
    const arAudit = Fvm3DMeshGenerator.auditMeshQuality(highAR.cells, highAR.faces);
    expect(arAudit.hasDegenerateCells).toBe(true);
    expect(arAudit.passed).toBe(false);
    expect(arAudit.meshQualityStatus).toBe('DEGENERATE');

    const highSkew = Fvm3DMeshGenerator.cloneMesh(baseMesh);
    highSkew.cells[0].skewness = 0.99;
    const skewAudit = Fvm3DMeshGenerator.auditMeshQuality(highSkew.cells, highSkew.faces);
    expect(skewAudit.hasDegenerateCells).toBe(true);
    expect(skewAudit.passed).toBe(false);

    const nanMetric = Fvm3DMeshGenerator.cloneMesh(baseMesh);
    nanMetric.cells[0].aspectRatio = Number.NaN;
    const nanAudit = Fvm3DMeshGenerator.auditMeshQuality(nanMetric.cells, nanMetric.faces);
    expect(nanAudit.hasDegenerateCells).toBe(true);
    expect(nanAudit.passed).toBe(false);
  });

  it('accepts valid block, cavity, NACA0012 box, and O-grid meshes', () => {
    const validMeshes = [
      Fvm3DMeshGenerator.generate3DBlockMesh('valid-block', 1.0, 0.1, 0.1, 8, 4, 2),
      Fvm3DMeshGenerator.generate3DCavityMesh(4, 4, 2, 0.1, 0.1, 0.05),
      Fvm3DMeshGenerator.generate3DNaca0012Mesh('valid-naca', 16, 8, 2, 1.0, 10.0, 5.0),
      AirfoilMeshGenerator.generateOGrid({
        airfoilDesignation: '0012',
        chord: 1.0,
        span: 0.2,
        farFieldRadius: 10.0,
        numSurfacePoints: 32,
        numNormalLayers: 10,
        numSpanwiseLayers: 1,
        firstCellHeight: 0.005,
        growthRate: 1.2,
        strict: false
      })
    ];

    for (const mesh of validMeshes) {
      const audit = Fvm3DMeshGenerator.auditMeshQuality(mesh.cells, mesh.faces);
      expect(audit.isNeighborConsistent, `${mesh.meshId} neighbor consistency`).toBe(true);
      expect(audit.hasDegenerateCells, `${mesh.meshId} non-degenerate`).toBe(false);
      expect(audit.hasPositiveVolumes, `${mesh.meshId} positive volumes`).toBe(true);
      expect(audit.hasNonzeroAreas, `${mesh.meshId} nonzero areas`).toBe(true);
      expect(audit.passed, `${mesh.meshId} audit passed`).toBe(true);
    }
  });
});
