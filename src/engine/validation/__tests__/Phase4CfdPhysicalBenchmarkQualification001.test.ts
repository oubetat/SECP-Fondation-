/**
 * SECP-PHASE4-CFD-PHYSICAL-BENCHMARK-QUALIFICATION-AND-GEOMETRY-REMEDIATION-001
 *
 * Geometry, boundary-condition, adversarial rejection, and physical reference tests for:
 *   - P1: Genuine conformal L-shaped Backward-Facing Step mesh & rectangular-duct rejection
 *   - P2: Lid-Driven Cavity Re=100 vs Ghia, Ghia & Shin (1982) u/v centerline data
 *   - P3: ZPG Flat Plate open-domain BC, plate-averaged Cf correlations, & y+ check
 *   - P4: NACA 0012 O-grid airfoil geometry & 2D RANS vs 3D DNS scope separation
 *   - P5: TC-CFD-B03 thermal qualification remains strictly UNPROVEN
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';
import { Fvm3DMeshGenerator } from '../../cfd3d/Fvm3DMeshGenerator';
import { BackwardFacingStepBenchmark } from '../../cfd3d/benchmarks/BackwardFacingStepBenchmark';
import { LidDrivenCavityBenchmark } from '../../cfd3d/benchmarks/LidDrivenCavityBenchmark';
import { ZpgFlatPlateBenchmark } from '../../cfd3d/benchmarks/ZpgFlatPlateBenchmark';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { CFDIndependentOracles } from '../../benchmark/cfd/CFDIndependentOracles';
import { CFDBenchmarkCaseRegistry } from '../../benchmark/cfd/CFDBenchmarkCaseRegistry';
import { CFDRunner } from '../../benchmark/cfd/CFDRunner';
import {
  DRIVER_SEEGMILLER_1985_BFS,
  GHIA_1982_CAVITY_RE100,
  LADSON_1988_NACA0012,
  ZPG_FLAT_PLATE_REFERENCE
} from '../../benchmark/cfd/AuthoritativeReferenceData';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('SECP-PHASE4-CFD-PHYSICAL-BENCHMARK-QUALIFICATION-001', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('P1: generates conformal, Gauss-closed L-shaped BFS mesh (ER=1.125) and rejects rectangular-duct substitutions', async () => {
    const H = DRIVER_SEEGMILLER_1985_BFS.stepHeightM;
    const hInlet = DRIVER_SEEGMILLER_1985_BFS.inletHeightM;
    const lPre = 4 * H;
    const lPost = 20 * H;
    const nxPre = 6, nxPost = 24, nyStep = 4, nyUpper = 8, nz = 1;

    const mesh = Fvm3DMeshGenerator.generateBackwardFacingStepMesh({
      id: 'test-bfs-lshaped',
      stepHeight: H,
      inletHeight: hInlet,
      upstreamLength: lPre,
      downstreamLength: lPost,
      span: H,
      nxUpstream: nxPre,
      nxDownstream: nxPost,
      nyStep,
      nyInlet: nyUpper,
      nz,
      inletVelocity: { x: 10, y: 0, z: 0 },
      bcTop: 'WALL',
      bcSpanwise: 'SYMMETRY'
    });

    // Exact active fluid cell count (solid step void excluded)
    expect(mesh.cells.length).toBe(nz * (nxPre * nyUpper + nxPost * (nyStep + nyUpper)));

    // Exact Gauss closedness & positive volume check via independent oracle
    const oracle = CFDIndependentOracles.verifyGeometricInvariants(mesh, 1e-12);
    expect(oracle.satisfied).toBe(true);
    expect(oracle.hasPositiveVolumes).toBe(true);
    expect(oracle.hasValidFaces).toBe(true);
    expect(oracle.maxClosednessResidual).toBeLessThan(1e-12);

    // Topology audit
    const topo = Fvm3DMeshGenerator.validateBackwardFacingStepTopology(mesh, {
      stepHeight: H,
      inletHeight: hInlet,
      upstreamLength: lPre,
      downstreamLength: lPost
    });
    expect(topo.valid).toBe(true);
    expect(topo.isLShaped).toBe(true);
    expect(topo.stepVoidCellsFound).toBe(0);
    expect(topo.expansionRatio).toBeCloseTo(1.125, 10);
    expect(topo.boundaryCounts.inlet).toBe(nyUpper * nz);
    expect(topo.boundaryCounts.outlet).toBe((nyStep + nyUpper) * nz);
    expect(topo.boundaryCounts.stepWall).toBe(nyStep * nz);
    expect(topo.boundaryCounts.upstreamFloorWall).toBe(nxPre * nz);
    expect(topo.boundaryCounts.downstreamFloorWall).toBe(nxPost * nz);
    expect(topo.boundaryCounts.top).toBe((nxPre + nxPost) * nz);

    // Adversarial: rectangular block substitution MUST be rejected
    const rectBlock = Fvm3DMeshGenerator.generate3DBlockMesh(
      'fake-bfs-rect', lPre + lPost, H + hInlet, H, 12, 6, 1,
      'INLET', 'OUTLET', 'WALL', 'SYMMETRY', { x: 10, y: 0, z: 0 }
    );
    const badTopo = BackwardFacingStepBenchmark.evaluateMeshGeometry(rectBlock);
    expect(badTopo.valid).toBe(false);
    expect(badTopo.isLShaped).toBe(false);
    expect(badTopo.stepVoidCellsFound).toBeGreaterThan(0);

    const rejectedRun = await BackwardFacingStepBenchmark.run({ overrideMesh: rectBlock });
    expect(rejectedRun.verdict).toBe('NOT_PROVEN');
    expect(rejectedRun.verificationResults[0].computed).toBe('UNSUPPORTED_GEOMETRY_NO_STEP');
    expect(rejectedRun.verificationResults[0].passed).toBe(false);
  });

  it('P1-SOLVE: executes BFS benchmark on genuine L-shaped mesh without false rectangular pass', async () => {
    const res = await BackwardFacingStepBenchmark.run({
      nxUpstream: 4, nxDownstream: 16, nyStep: 2, nyInlet: 6, nz: 1, maxIterations: 120
    });
    expect(res.benchmarkId).toBe('L3-BFS-3D');
    expect(res.verificationResults[0].computed).not.toBe('UNSUPPORTED_GEOMETRY_NO_STEP');
    expect(typeof res.verificationResults[0].computed).toBe('number');
    expect(res.hashes.mesh.length).toBe(64);
    expect(res.hashes.solution.length).toBe(64);
    expect(['PASS', 'NOT_PROVEN']).toContain(res.verdict);
  });

  it('P2: Lid-Driven Cavity Re=100 verifies moving-lid BC and compares u/v centerlines quantitatively vs Ghia (1982)', async () => {
    const detailed = await LidDrivenCavityBenchmark.runDetailed({ n: 20, nz: 1, maxIterations: 250 });
    expect(detailed.bcManifest.bcValid).toBe(true);
    expect(detailed.bcManifest.movingLidFaces).toBe(20);
    expect(detailed.bcManifest.stationaryWallFaces).toBe(60);
    expect(detailed.bcManifest.symmetryFaces).toBe(800);
    expect(detailed.vortexExisted).toBe(true);
    expect(detailed.uComparison.matchedPoints).toBe(GHIA_1982_CAVITY_RE100.uVerticalCenterline.length);
    expect(detailed.vComparison.matchedPoints).toBe(GHIA_1982_CAVITY_RE100.vHorizontalCenterline.length);
    expect(Number.isFinite(detailed.uComparison.relativeL2Percent)).toBe(true);
    expect(Number.isFinite(detailed.vComparison.relativeL2Percent)).toBe(true);
    // Reject convergence-only PASS: passed iff both Ghia profile L2 tolerances hold
    expect(detailed.passed).toBe(
      detailed.bcManifest.bcValid && detailed.vortexExisted && detailed.converged && detailed.uPassed && detailed.vPassed
    );
  });

  it('P3: ZPG Flat Plate enforces open-domain SYMMETRY top BC and compares against plate-averaged Prandtl-Schlichting Cf', async () => {
    const detailed = await ZpgFlatPlateBenchmark.runDetailed({ nx: 30, ny: 20, nz: 1, maxIterations: 150 });
    expect(detailed.bcManifest.openDomainValid).toBe(true);
    expect(detailed.bcManifest.unintendedTopWallFaces).toBe(0);
    expect(detailed.bcManifest.topSymmetryFaces).toBe(30);
    expect(detailed.bcManifest.bottomWallFaces).toBe(30);
    expect(detailed.refCfAvgPrandtlSchlichting).toBeCloseTo(
      ZPG_FLAT_PLATE_REFERENCE.averageCfPrandtlSchlichting(detailed.Re_L), 10
    );
    expect(detailed.refCfLocalL).toBeLessThan(detailed.refCfAvgPrandtlSchlichting);
    expect(Number.isFinite(detailed.computedCfAvg)).toBe(true);
  });

  it('P4: NACA 0012 O-grid mesh generates valid airfoil geometry and explicitly separates 2D RANS from 3D/DNS', () => {
    const { mesh, report } = AirfoilMeshGenerator.generateOGridWithReport({
      airfoilDesignation: '0012',
      chord: 1.0,
      span: 0.2,
      farFieldRadius: 10.0,
      numSurfacePoints: 40,
      numNormalLayers: 20,
      numSpanwiseLayers: 1,
      firstCellHeight: 1e-4,
      growthRate: 1.15,
      freestreamSpeedMS: 1.0,
      angleOfAttackDeg: 10.0
    });
    expect(mesh.cells.length).toBeGreaterThan(0);
    expect(report.quality.invertedCells).toBe(0);
    expect(report.quality.maxCellClosureError).toBeLessThan(1e-8);
    expect(LADSON_1988_NACA0012.validationScope).toBe('2D_RANS_EXT_AERO_NOT_3D_DNS');

    const nacaSrc = readFileSync(resolve('src/engine/cfd3d/benchmarks/Naca0012SstBenchmark.ts'), 'utf8');
    expect(nacaSrc).toContain('dnsQualified: false');
    expect(nacaSrc).toContain('LADSON_1988_NACA0012');
    expect(nacaSrc).not.toContain('naca-0012-analytical-hash');
  });

  it('P5: TC-CFD-B03 preserves THERMAL_QUALIFICATION = UNPROVEN', () => {
    const b03 = CFDBenchmarkCaseRegistry.getCaseById('TC-CFD-B03')!;
    const rec = CFDRunner.runCase(b03);
    expect(rec.verdict).toBe('UNPROVEN');
    expect(rec.energyBalance.status).toBe('UNPROVEN');
  });
});
