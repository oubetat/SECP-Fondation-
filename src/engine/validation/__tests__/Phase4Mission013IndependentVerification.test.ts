/**
 * SECP-PHASE4-CFD — Mission 013 Independent Verification Suite
 *
 * Covers P0 (pressure interpolation & Rhie-Chow consistency), P1 (TVD boundedness,
 * opt-in central blending, LINEAR_UPWIND exactness & stagnation-region comparison),
 * P2 (cell-centered vs face-flux velocity diagnostic separation), P3 (real grid sensitivity),
 * under-relaxation sensitivity, config validation, and preserved hard invariants.
 */

import { describe, it, expect } from 'vitest';
import {
  Fvm3DNavierStokesSolver,
  computeInterpolatedFacePressure,
  computeInterpolatedFacePressureCorrection,
  computeMomentumDeferredConvectionTerm,
  computeCompactNonOrthogonalPressureGradNormal,
  computeBernoulliAndVelocityConsistencyAudit
} from '../../cfd3d/Fvm3DNavierStokesSolver';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { decomposeInternalFaceDiffusionGeometry } from '../../cfd3d/fvm/NonOrthogonalDiffusion';
import { FvmMesh3D, Vector3D } from '../../cfd3d/Fvm3DTypes';

function buildNacaOGrid(ns: number, nl: number, R: number, h1: number, aoa: number) {
  return AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: 1.0,
    span: 0.1,
    farFieldRadius: R,
    numSurfacePoints: ns,
    numNormalLayers: nl,
    numSpanwiseLayers: 1,
    firstCellHeight: h1,
    growthRate: 1.25,
    freestreamSpeedMS: 1.0,
    angleOfAttackDeg: aoa,
    farFieldUniformBlend: 0.6,
    strict: false
  });
}

function buildStretchedTwoCell1DMesh(): FvmMesh3D {
  // Cell 0 width = 1.0 (centroid x = 0.5), Cell 1 width = 3.0 (centroid x = 2.5), shared face at x = 1.0
  // Distance owner->face = 0.5, neighbor->face = 1.5 => interpWeightOwner = 1.5 / 2.0 = 0.75 (NOT 0.5!)
  const cells = [
    {
      cellId: 0,
      volume: 1.0,
      centroid: { x: 0.5, y: 0.5, z: 0.5 },
      faceIds: [0],
      neighborCellIds: [1],
      boundaryFaceIds: [],
      skewness: 0,
      aspectRatio: 1,
      nonOrthogonalityDeg: 0
    },
    {
      cellId: 1,
      volume: 3.0,
      centroid: { x: 2.5, y: 0.5, z: 0.5 },
      faceIds: [0],
      neighborCellIds: [0],
      boundaryFaceIds: [],
      skewness: 0,
      aspectRatio: 3,
      nonOrthogonalityDeg: 0
    }
  ];
  const faces = [
    {
      faceId: 0,
      area: 1.0,
      normal: { x: 1.0, y: 0.0, z: 0.0 },
      centroid: { x: 1.0, y: 0.5, z: 0.5 },
      ownerCellId: 0,
      neighborCellId: 1,
      boundaryType: 'INTERNAL' as const
    }
  ];
  return {
    meshId: 'm13-stretched-2cell',
    cells,
    faces,
    quality: {
      totalCells: 2,
      totalFaces: 1,
      totalBoundaryFaces: 0,
      minCellVolume: 1.0,
      maxCellVolume: 3.0,
      maxSkewness: 0,
      maxAspectRatio: 3,
      maxNonOrthogonalityDeg: 0,
      hasPositiveVolumes: true,
      hasNonzeroAreas: true,
      isClosedTopology: true,
      isNeighborConsistent: true,
      hasDegenerateCells: false,
      meshQualityStatus: 'EXCELLENT',
      passed: true
    },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 4, y: 1, z: 1 } }
  };
}

describe('SECP-PHASE4-CFD Mission 013 Independent Verification', () => {
  it('M13-T01: P0 unified distance-weighted face pressure eliminates unweighted 0.5 mismatch', () => {
    const m2 = buildStretchedTwoCell1DMesh();
    const geom = decomposeInternalFaceDiffusionGeometry(
      m2.cells[0].centroid,
      m2.cells[1].centroid,
      m2.faces[0].centroid,
      m2.faces[0].normal,
      m2.faces[0].area,
      0
    );
    expect(geom.interpWeightOwner).toBeCloseTo(0.75, 14);

    // Exact linear field p(x) = 10 + 4*x => p(0.5)=12, p(2.5)=20, exact face value p(1.0)=14
    const pField = [12.0, 20.0];
    const pfOwner = computeInterpolatedFacePressure(m2.faces[0], true, 0, 1, pField, geom);
    const pfNeighbor = computeInterpolatedFacePressure(m2.faces[0], false, 1, 0, pField, geom);
    const pfUnweightedLegacy = 0.5 * (pField[0] + pField[1]);

    expect(pfOwner).toBeCloseTo(14.0, 14);
    expect(pfNeighbor).toBeCloseTo(14.0, 14);
    expect(Math.abs(pfOwner - pfNeighbor)).toBeLessThanOrEqual(1e-14);
    // Legacy unweighted 0.5 would give 16.0 (2.0 Pa error on a 14 Pa face!)
    expect(Math.abs(pfUnweightedLegacy - pfOwner)).toBeCloseTo(2.0, 14);

    // Verify full NACA 0012 solver reports exact zero assembly-vs-residual & assembly-vs-RC parity
    const { mesh } = buildNacaOGrid(24, 16, 8.0, 0.015, 2.0);
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: 1.225, viscosityPaS: 2.0417e-7 });
    const sol = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 150,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.7,
      underRelaxationPressure: 0.3,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      upwindScheme: 'FIRST_ORDER_UPWIND',
      wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
    });
    const pa = sol.convergenceAudit?.pressureInterpolationAudit;
    expect(pa).toBeDefined();
    expect(pa!.geometryRule).toBe('DISTANCE_WEIGHTED_OWNER_NEIGHBOR');
    expect(pa!.assemblyVsResidualMaxDiffPa).toBeLessThanOrEqual(1e-14);
    expect(pa!.assemblyVsRhieChowGradMaxDiffPa).toBeLessThanOrEqual(1e-14);
    expect(pa!.pPrimeGradParityMaxDiffPa).toBeLessThanOrEqual(1e-14);
    expect(pa!.poissonToFluxParityMaxDiffKgS).toBeLessThanOrEqual(1e-14);
    expect(pa!.weightedInterpolationVerified).toBe(true);
    // Confirm the legacy unweighted bug truly existed on this stretched O-grid
    expect(pa!.legacyUnweightedVsWeightedMaxDiffPa).toBeGreaterThan(0.01);
  }, 120000);

  it('M13-T02: P0 p_prime interpolation & boundary rule consistency + Rhie-Chow config forwarding', () => {
    const m2 = buildStretchedTwoCell1DMesh();
    const geom = decomposeInternalFaceDiffusionGeometry(
      m2.cells[0].centroid,
      m2.cells[1].centroid,
      m2.faces[0].centroid,
      m2.faces[0].normal,
      m2.faces[0].area,
      0
    );
    const pPrime = [4.0, 12.0];
    const ppO = computeInterpolatedFacePressureCorrection(m2.faces[0], true, 0, 1, pPrime, geom);
    const ppN = computeInterpolatedFacePressureCorrection(m2.faces[0], false, 1, 0, pPrime, geom);
    expect(ppO).toBeCloseTo(6.0, 14);
    expect(Math.abs(ppO - ppN)).toBeLessThanOrEqual(1e-14);

    // Fixed-pressure outlet boundary must return p'_f = 0.0 and prescribed p_bc for static p_f
    const outFace = {
      faceId: 1,
      area: 1.0,
      normal: { x: 1, y: 0, z: 0 },
      centroid: { x: 4, y: 0.5, z: 0.5 },
      ownerCellId: 1,
      neighborCellId: -1,
      boundaryType: 'PRESSURE_OUTLET' as const,
      p_bc: 101.25
    };
    expect(computeInterpolatedFacePressureCorrection(outFace, true, 1, -1, pPrime, null)).toBe(0.0);
    expect(computeInterpolatedFacePressure(outFace, true, 1, -1, [12, 20], null)).toBe(101.25);

    // Confirm config forwarding allows opt-out useMajumdarRhieChow: false cleanly
    const { mesh } = buildNacaOGrid(16, 12, 8.0, 0.015, 2.0);
    const b1 = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: 1.225, viscosityPaS: 2.0417e-7 });
    const sMaj = Fvm3DNavierStokesSolver.solve(b1, {
      maxIterations: 40,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR',
      upwindScheme: 'FIRST_ORDER_UPWIND',
      useMajumdarRhieChow: true
    });
    const b2 = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: 1.225, viscosityPaS: 2.0417e-7 });
    const sNoMaj = Fvm3DNavierStokesSolver.solve(b2, {
      maxIterations: 40,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR',
      upwindScheme: 'FIRST_ORDER_UPWIND',
      useMajumdarRhieChow: false
    });
    expect(sMaj.convergenceAudit?.pressureInterpolationAudit?.weightedInterpolationVerified).toBe(true);
    expect(sNoMaj.convergenceAudit?.pressureInterpolationAudit?.weightedInterpolationVerified).toBe(true);
    // Switching useMajumdarRhieChow must genuinely affect the computed field (proves it is forwarded, not dropped)
    expect(sMaj.solutionStateHash).not.toBe(sNoMaj.solutionStateHash);
  }, 120000);

  it('M13-T03: discrete mass conservation across FOU, CD(0.5), and LINEAR_UPWIND', () => {
    const { mesh } = buildNacaOGrid(24, 16, 8.0, 0.015, 2.0);
    for (const cfg of [
      { upwindScheme: 'FIRST_ORDER_UPWIND' as const },
      { upwindScheme: 'CENTRAL_DIFFERENCE' as const, centralDifferenceBlendingFactor: 0.5 },
      { upwindScheme: 'LINEAR_UPWIND' as const }
    ]) {
      const b = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: 1.225, viscosityPaS: 2.0417e-7 });
      const sol = Fvm3DNavierStokesSolver.solve(b, {
        maxIterations: 150,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.7,
        underRelaxationPressure: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'LOG_LAW_WALL_FUNCTIONS',
        ...cfg
      });
      expect(sol.finalContinuityResidual).toBeLessThan(1e-12);
      expect(sol.continuityAudit?.rawMassImbalance ?? 1).toBeLessThan(1e-12);
    }
  }, 180000);

  it('M13-T04: non-orthogonal Jasak identity (theta=0,35,60) and LINEAR_UPWIND exactness on stretched grid', () => {
    for (const thetaDeg of [0, 35, 60]) {
      const th = (thetaDeg * Math.PI) / 180.0;
      const xO: Vector3D = { x: 0, y: 0, z: 0 };
      const xN: Vector3D = { x: Math.cos(th), y: Math.sin(th), z: 0 };
      const fc: Vector3D = { x: 0.5 * xN.x, y: 0.5 * xN.y, z: 0 };
      const n: Vector3D = { x: 1, y: 0, z: 0 };
      const area = 0.25;
      const geom = decomposeInternalFaceDiffusionGeometry(xO, xN, fc, n, area, 0);
      const g: Vector3D = { x: 2.5, y: -1.7, z: 0.4 };
      const pO = g.x * xO.x + g.y * xO.y + g.z * xO.z;
      const pN = g.x * xN.x + g.y * xN.y + g.z * xN.z;
      const res = computeCompactNonOrthogonalPressureGradNormal(pO, pN, g, g, n, area, geom);
      expect(Math.abs(res.dpDnDiscrepancy)).toBeLessThanOrEqual(1e-12);
    }

    // Exact skew-symmetry and linear-field reproduction for LINEAR_UPWIND on stretched 2-cell mesh
    const m2 = buildStretchedTwoCell1DMesh();
    // u(x) = 3 + 2*x => u(0.5)=4, u(2.5)=8, exact face u(1.0)=5, gradU=(2,0,0)
    const u = [4.0, 8.0];
    const z = [0.0, 0.0];
    const gradU = [{ x: 2.0, y: 0.0, z: 0.0 }, { x: 2.0, y: 0.0, z: 0.0 }];
    const gradZ = [{ x: 0.0, y: 0.0, z: 0.0 }, { x: 0.0, y: 0.0, z: 0.0 }];
    const flux = 10.0;
    const dOwner = computeMomentumDeferredConvectionTerm({
      scheme: 'LINEAR_UPWIND', cellId: 0, neighborId: 1, fluxOutward: flux,
      mesh: m2, face: m2.faces[0], u, v: z, w: z,
      gradU, gradV: gradZ, gradW: gradZ, centralBlendingBeta: 0.5, tvdLimiter: 'VAN_LEER'
    });
    const dNb = computeMomentumDeferredConvectionTerm({
      scheme: 'LINEAR_UPWIND', cellId: 1, neighborId: 0, fluxOutward: -flux,
      mesh: m2, face: m2.faces[0], u, v: z, w: z,
      gradU, gradV: gradZ, gradW: gradZ, centralBlendingBeta: 0.5, tvdLimiter: 'VAN_LEER'
    });
    // Exact deferred flux = flux * (u_face - u_owner) = 10 * (5 - 4) = 10 => RHS owner = -10, neighbor = +10
    expect(dOwner.du).toBeCloseTo(-10.0, 14);
    expect(dNb.du).toBeCloseTo(+10.0, 14);
    expect(Math.abs(dOwner.du + dNb.du)).toBeLessThanOrEqual(1e-14);
    expect(dOwner.isOvershoot).toBe(false);
  });

  it('M13-T05: TVD boundedness, exact skew-symmetric conservation, and SST positivity across limiters', () => {
    const { mesh } = buildNacaOGrid(24, 16, 8.0, 0.015, 2.0);
    for (const lim of ['VAN_LEER', 'MINMOD', 'SUPERBEE'] as const) {
      const b = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: 1.225, viscosityPaS: 2.0417e-7 });
      const sol = Fvm3DNavierStokesSolver.solve(b, {
        maxIterations: 60,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.7,
        underRelaxationPressure: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: 'BOUNDED_SECOND_ORDER_TVD',
        momentumTvdLimiter: lim,
        wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
      });
      const md = sol.convergenceAudit?.momentumReconstructionDiagnostics;
      const raw = sol.convergenceAudit?.rawPositivityAudit;
      expect(md).toBeDefined();
      expect(md!.tvdLimiter).toBe(lim);
      expect(md!.extremaOvershootFaces).toBe(0);
      expect(md!.netDeferredFluxImbalance).toBeLessThanOrEqual(1e-14);
      // Confirm TVD fallback rate is honestly exposed (> 0 in stagnation cone)
      expect(md!.fouFallbackFraction).toBeGreaterThan(0.2);
      expect(raw?.rawKNegativeCount).toBe(0);
      expect(raw?.rawOmegaNegativeCount).toBe(0);
    }
  }, 180000);

  it('M13-T06: P1 stagnation-region pressure recovery comparison (FOU vs CD 0.5 vs LINEAR_UPWIND)', () => {
    const { mesh } = buildNacaOGrid(24, 16, 8.0, 0.015, 2.0);
    const run = (cfg: any) => {
      const b = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: 1.225, viscosityPaS: 2.0417e-7 });
      return Fvm3DNavierStokesSolver.solve(b, {
        maxIterations: 150,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.7,
        underRelaxationPressure: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'LOG_LAW_WALL_FUNCTIONS',
        ...cfg
      });
    };

    const sFou = run({ upwindScheme: 'FIRST_ORDER_UPWIND' });
    const sCd = run({ upwindScheme: 'CENTRAL_DIFFERENCE', centralDifferenceBlendingFactor: 0.5 });
    const sSou = run({ upwindScheme: 'LINEAR_UPWIND' });

    const cpFou = sFou.bernoulliVelocityAudit!.cellCenteredVelocity.maxCpTotal_pRef0;
    const cpCd = sCd.bernoulliVelocityAudit!.cellCenteredVelocity.maxCpTotal_pRef0;
    const cpSou = sSou.bernoulliVelocityAudit!.cellCenteredVelocity.maxCpTotal_pRef0;

    expect(cpCd).toBeLessThan(cpFou - 0.2);
    expect(cpSou).toBeLessThan(cpFou - 0.15);
    // Post-Mission 020/021: bounded LINEAR_UPWIND enforces zero overshoots via Barth-Jespersen + face-pair clamping.
    // Historical Mission 013 baseline had fouFallbackFraction === 0 only because LINEAR_UPWIND was unbounded;
    // true zero-order FOU fallback on sign-reversing stagnation faces is now cleanly separated (< 5%) from partial limiting.
    const souDiag = sSou.convergenceAudit!.momentumReconstructionDiagnostics!;
    expect(souDiag.extremaOvershootFaces).toBe(0);
    expect(souDiag.fouFallbackFraction).toBeLessThan(0.05);
    expect(souDiag.netDeferredFluxImbalance).toBe(0);
    expect(sFou.physicalQualification).toBe('NOT_PROVEN');
    expect(sCd.physicalQualification).toBe('NOT_PROVEN');
    expect(sSou.physicalQualification).toBe('NOT_PROVEN');
    // Honestly verify coarse 24x16 grid still exhibits residual overshoot > 1.0
    expect(cpSou).toBeGreaterThan(1.0);
  }, 180000);

  it('M13-T07: P2 explicit separation between cell-centered and face-flux velocity audits', () => {
    const { mesh } = buildNacaOGrid(24, 16, 8.0, 0.015, 2.0);
    const b = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: 1.225, viscosityPaS: 2.0417e-7 });
    const sol = Fvm3DNavierStokesSolver.solve(b, {
      maxIterations: 150,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.7,
      underRelaxationPressure: 0.3,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      upwindScheme: 'FIRST_ORDER_UPWIND',
      wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
    });
    const audit = sol.bernoulliVelocityAudit!;
    expect(audit.faceFluxVelocity.explicitlySeparated).toBe(true);
    expect(audit.faceFluxVelocity.maxVnFaceMinusVnInterpMS).toBeGreaterThan(0.0);
    expect(Math.abs(audit.faceFluxVelocity.peakCellCpTotalDelta)).toBeGreaterThan(0.0);

    // Calling pure read-only helper matches embedded audit bit-for-bit without mutating velocity
    const uBefore = [...sol.velocity.u];
    const reAudit = computeBernoulliAndVelocityConsistencyAudit(mesh, sol);
    expect(reAudit.cellCenteredVelocity.maxCpTotal_pRef0).toBe(audit.cellCenteredVelocity.maxCpTotal_pRef0);
    expect(reAudit.faceFluxVelocity.maxCpTotalFaceLsq_pRef0).toBe(audit.faceFluxVelocity.maxCpTotalFaceLsq_pRef0);
    expect(sol.velocity.u).toEqual(uBefore);
  }, 120000);

  it('M13-T08: config validation and under-relaxation invariance under LINEAR_UPWIND', () => {
    const { mesh } = buildNacaOGrid(24, 16, 8.0, 0.015, 2.0);
    const bBad = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: 1.225, viscosityPaS: 2.0417e-7 });
    expect(() => Fvm3DNavierStokesSolver.solve(bBad, {
      maxIterations: 5,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR',
      upwindScheme: 'CENTRAL_DIFFERENCE',
      centralDifferenceBlendingFactor: 1.5
    })).toThrow(/CFD_INVALID_CENTRAL_BLENDING/);

    expect(() => Fvm3DNavierStokesSolver.solve(bBad, {
      maxIterations: 5,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR',
      upwindScheme: 'INVALID_SCHEME' as any
    })).toThrow(/CFD_INVALID_CONVECTION_SCHEME/);

    // Under-relaxation invariance with Majumdar Rhie-Chow on converged LINEAR_UPWIND SST case
    const runUr = (au: number) => {
      const b = DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: 1.225, viscosityPaS: 2.0417e-7 });
      return Fvm3DNavierStokesSolver.solve(b, {
        maxIterations: 200,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: au,
        underRelaxationPressure: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: 'LINEAR_UPWIND',
        wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
      });
    };
    const s07 = runUr(0.7);
    const s04 = runUr(0.4);
    expect(s07.converged).toBe(true);
    expect(s04.converged).toBe(true);
    expect(Math.abs(
      s07.bernoulliVelocityAudit!.cellCenteredVelocity.maxCpTotal_pRef0 -
      s04.bernoulliVelocityAudit!.cellCenteredVelocity.maxCpTotal_pRef0
    )).toBeLessThan(1e-3);
    expect(Math.abs(s07.monitors.liftCoefficientCl - s04.monitors.liftCoefficientCl)).toBeLessThan(1e-3);
  }, 180000);

  it('M13-T09: P3 grid sensitivity (24x16 vs accepted 36x24) reduces Cp_total overshoot monotonically', () => {
    const { mesh: m24, report: r24 } = buildNacaOGrid(24, 16, 8.0, 0.015, 2.0);
    const { mesh: m36, report: r36 } = buildNacaOGrid(36, 24, 8.0, 0.010, 2.0);
    expect(r24.accepted).toBe(false);
    expect(r36.accepted).toBe(true);
    expect(r36.growthRateEffective).toBeLessThanOrEqual(1.3);

    const solve = (m: FvmMesh3D, scheme: 'FIRST_ORDER_UPWIND' | 'LINEAR_UPWIND') => {
      const b = DomainBindingTestUtility.createSealedCfdBinding(m, { densityKgM3: 1.225, viscosityPaS: 2.0417e-7 });
      return Fvm3DNavierStokesSolver.solve(b, {
        maxIterations: 150,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.7,
        underRelaxationPressure: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: scheme,
        wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
      });
    };

    const s24Sou = solve(m24, 'LINEAR_UPWIND');
    const s36Fou = solve(m36, 'FIRST_ORDER_UPWIND');
    const s36Sou = solve(m36, 'LINEAR_UPWIND');

    expect(s36Fou.terminalState).toBe('CONVERGED');
    expect(s36Sou.terminalState).toBe('CONVERGED');
    expect(s36Fou.bernoulliVelocityAudit!.cellCenteredVelocity.maxCpTotal_pRef0)
      .toBeLessThan(1.47148);
    expect(s36Sou.bernoulliVelocityAudit!.cellCenteredVelocity.maxCpTotal_pRef0)
      .toBeLessThan(s24Sou.bernoulliVelocityAudit!.cellCenteredVelocity.maxCpTotal_pRef0);
    expect(s36Sou.bernoulliVelocityAudit!.cellCenteredVelocity.maxCpTotal_pRef0)
      .toBeLessThan(s36Fou.bernoulliVelocityAudit!.cellCenteredVelocity.maxCpTotal_pRef0);
    expect(s36Sou.physicalQualification).toBe('NOT_PROVEN');
    expect(s36Sou.productionCapable).toBe(false);
  }, 180000);

  it('M13-T10: getCellMomentumBudget matches LINEAR_UPWIND & CD(beta) and preserves hard invariants', () => {
    const { mesh } = buildNacaOGrid(24, 16, 8.0, 0.015, 2.0);
    const fluid = { densityKgM3: 1.225, viscosityPaS: 2.0417e-7 };
    const b = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);
    // Default scheme check (no upwindScheme passed) -> FIRST_ORDER_UPWIND
    const sDefault = Fvm3DNavierStokesSolver.solve(b, {
      maxIterations: 30,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR'
    } as any);
    expect(sDefault.convergenceAudit?.momentumReconstructionDiagnostics?.scheme).toBe('FIRST_ORDER_UPWIND');
    expect(sDefault.productionCapable).toBe(false);
    expect(sDefault.physicalQualification).toBe('NOT_PROVEN');

    const bSou = DomainBindingTestUtility.createSealedCfdBinding(mesh, fluid);
    const sSou = Fvm3DNavierStokesSolver.solve(bSou, {
      maxIterations: 120,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.7,
      underRelaxationPressure: 0.3,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      upwindScheme: 'LINEAR_UPWIND',
      wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
    });
    const budget = Fvm3DNavierStokesSolver.getCellMomentumBudget(mesh, fluid, sSou, 12, 1.0, 0.7, {
      upwindScheme: 'LINEAR_UPWIND',
      turbulenceScheme: 'SST_K_OMEGA',
      wallTreatment: 'LOG_LAW_WALL_FUNCTIONS',
      useTurbulenceModel: true
    });
    expect(budget.upwindScheme).toBe('LINEAR_UPWIND');
    expect(Number.isFinite(budget.norm_u)).toBe(true);
    expect(Number.isFinite(budget.norm_v)).toBe(true);
    // Converged momentum cell residual norm must be tiny
    expect(Math.max(budget.norm_u, budget.norm_v)).toBeLessThan(1e-3);

    // Also verify zero-alphaMean blowup in symmetric AoA=0 LINEAR_UPWIND
    const { mesh: m0 } = buildNacaOGrid(24, 16, 8.0, 0.015, 0.0);
    const b0 = DomainBindingTestUtility.createSealedCfdBinding(m0, fluid);
    const s0 = Fvm3DNavierStokesSolver.solve(b0, {
      maxIterations: 40,
      useTurbulenceModel: false,
      turbulenceScheme: 'LAMINAR',
      upwindScheme: 'LINEAR_UPWIND'
    });
    const aMean = s0.convergenceAudit!.momentumReconstructionDiagnostics!.alphaMean;
    expect(Number.isFinite(aMean)).toBe(true);
    expect(Math.abs(aMean)).toBeLessThan(5.0);
  }, 180000);
});
