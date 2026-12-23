/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-064: SST Formula Auditor
 */

import { SstKomegaModel } from './SstKomegaModel';
import { RansMomentumAssembly } from './RansMomentumAssembly';
import { CFDMesh3D } from '../../mesh/CFDMeshTypes';
import { RansFieldState } from './RansSolverTypes';
import { FvmMesh3D } from '../../Fvm3DTypes';
import { FVMEquationCoefficients } from '../../fvm/FVMTypes';

export interface SstFormulaAuditResult {
  readonly hasKTransport: boolean;
  readonly hasOmegaTransport: boolean;
  readonly hasProduction: boolean;
  readonly hasDestruction: boolean;
  readonly hasDiffusion: boolean;
  readonly hasCrossDiffusion: boolean;
  readonly hasBlending: boolean;
  readonly hasTurbulentViscosity: boolean;
  readonly hasReynoldsStress: boolean;
  readonly hasWallTreatment: boolean;
  readonly hasMomentumCoupling: boolean;
  readonly auditPassed: boolean;
}

export class SstFormulaAudit {
  public static audit(): SstFormulaAuditResult {
    const model = new SstKomegaModel();
    const mesh: CFDMesh3D = {
      meshId: 'sst-audit-2cell',
      cells: [
        { id: 0, volume: 1.0, center: [0.5, 0.5, 0.5] },
        { id: 1, volume: 1.0, center: [1.5, 0.5, 0.5] }
      ],
      faces: [
        { id: 0, ownerCellId: 0, neighborCellId: 1, area: 1.0, normal: [1, 0, 0], isBoundary: false, center: [1.0, 0.5, 0.5] },
        { id: 1, ownerCellId: 0, neighborCellId: null, area: 1.0, normal: [0, -1, 0], isBoundary: true, center: [0.5, 0.0, 0.5], boundaryType: 'WALL' }
      ],
      boundaryConditions: []
    };
    const fvmMesh: FvmMesh3D = {
      meshId: 'sst-audit-fvm-2cell',
      cells: [
        { cellId: 0, centroid: { x: 0.5, y: 0.5, z: 0.5 }, volume: 1.0, faceIds: [0, 1], neighborCellIds: [1], boundaryFaceIds: [1], skewness: 0, aspectRatio: 1, nonOrthogonalityDeg: 0 },
        { cellId: 1, centroid: { x: 1.5, y: 0.5, z: 0.5 }, volume: 1.0, faceIds: [0], neighborCellIds: [0], boundaryFaceIds: [], skewness: 0, aspectRatio: 1, nonOrthogonalityDeg: 0 }
      ],
      faces: [
        { faceId: 0, ownerCellId: 0, neighborCellId: 1, area: 1.0, normal: { x: 1, y: 0, z: 0 }, centroid: { x: 1.0, y: 0.5, z: 0.5 }, boundaryType: 'INTERNAL' },
        { faceId: 1, ownerCellId: 0, neighborCellId: -1, area: 1.0, normal: { x: 0, y: -1, z: 0 }, centroid: { x: 0.5, y: 0.0, z: 0.5 }, boundaryType: 'WALL' }
      ],
      quality: { totalCells: 2, totalFaces: 2, totalBoundaryFaces: 1, minCellVolume: 1, maxCellVolume: 1, maxSkewness: 0, maxAspectRatio: 1, maxNonOrthogonalityDeg: 0, hasPositiveVolumes: true, hasNonzeroAreas: true, isClosedTopology: true, isNeighborConsistent: true, hasDegenerateCells: false, meshQualityStatus: 'EXCELLENT', passed: true },
      boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 2, y: 1, z: 1 } }
    };
    const material = { density: 1.2, viscosity: 1.8e-5, isConstant: true };
    const meanFlow: RansFieldState = {
      stateId: 'sst-audit-mean',
      meanVelocity: [[1.0, 0.0, 0.0], [1.0, 0.0, 0.0]],
      meanPressure: [101325, 101320],
      turbulenceVariables: {},
      turbulentViscosity: [1e-4, 1e-4],
      gradients: {
        grad_U: [
          [[0, 2.0, 0], [0, 0, 0], [0, 0, 0]],
          [[0, 2.0, 0], [0, 0, 0], [0, 0, 0]]
        ]
      },
      hash: 'sst-audit-mean-hash',
      timestamp: '2026-12-23T00:00:00.000Z'
    };

    const init = model.initialize(mesh, meanFlow, material, {});
    const withGrads = {
      ...init,
      gradients: {
        ...init.gradients,
        grad_k: [[1, 0, 0] as [number, number, number], [1, 0, 0] as [number, number, number]],
        grad_omega: [[1, 0, 0] as [number, number, number], [1, 0, 0] as [number, number, number]],
        grad_U: meanFlow.gradients!.grad_U
      }
    };
    const evalState = model.evaluate(withGrads, meanFlow, material);
    const systems = model.assembleTransportEquations(fvmMesh, evalState, meanFlow, material);
    const kSys = systems[0];
    const omSys = systems[1];

    const f1Arr = Array.isArray(evalState.diagnostics.F1) ? evalState.diagnostics.F1 : [];
    const f2Arr = Array.isArray(evalState.diagnostics.F2) ? evalState.diagnostics.F2 : [];
    const cdArr = Array.isArray(evalState.diagnostics.crossDiffusion) ? evalState.diagnostics.crossDiffusion : [];
    const yPlusArr = Array.isArray(evalState.diagnostics.yPlus) ? evalState.diagnostics.yPlus : [];

    const makeCoeffs = (): FVMEquationCoefficients[] => [
      { aP: 0, aN: new Map(), b: 0 },
      { aP: 0, aN: new Map(), b: 0 }
    ];
    const momCoeffs = { x: makeCoeffs(), y: makeCoeffs(), z: makeCoeffs() };
    RansMomentumAssembly.assemble(mesh, { ...meanFlow, turbulentViscosity: evalState.turbulentViscosity }, material, momCoeffs);

    const hasKTransport = Boolean(kSys && kSys.matrix.get(0, 0) > 0 && kSys.matrix.get(0, 1) < 0 && Number.isFinite(kSys.rhs.get(0)));
    const hasOmegaTransport = Boolean(omSys && omSys.matrix.get(0, 0) > 0 && omSys.matrix.get(0, 1) < 0 && omSys.rhs.get(0) > 0);
    const hasProduction = evalState.production.every(v => Number.isFinite(v) && v > 0);
    const hasDestruction = evalState.dissipation.every(v => Number.isFinite(v) && v > 0);
    const hasDiffusion = Boolean(kSys && kSys.matrix.get(0, 1) < 0 && omSys && omSys.matrix.get(0, 1) < 0);
    const hasCrossDiffusion = cdArr.length === 2 && cdArr.every(v => Number.isFinite(v));
    const hasBlending =
      f1Arr.length === 2 &&
      f2Arr.length === 2 &&
      f1Arr.every(v => Number.isFinite(v) && v >= 0 && v <= 1) &&
      f2Arr.every(v => Number.isFinite(v) && v >= 0 && v <= 1);
    const hasTurbulentViscosity = evalState.turbulentViscosity.every(v => Number.isFinite(v) && v > 0);
    const hasReynoldsStress = Boolean(
      evalState.reynoldsStress &&
      evalState.reynoldsStress.Rxx.every(v => Number.isFinite(v) && v > 0) &&
      evalState.reynoldsStress.Rxy.every(v => Number.isFinite(v) && v < 0)
    );
    const hasWallTreatment = Boolean(evalState.wallDistance && evalState.wallDistance.every(v => Number.isFinite(v) && v > 0) && yPlusArr.length === 2);
    const hasMomentumCoupling = momCoeffs.x[0].aP > 0 && (momCoeffs.x[0].aN.get(1) ?? 0) < 0 && momCoeffs.x[0].b !== 0;

    return {
      hasKTransport,
      hasOmegaTransport,
      hasProduction,
      hasDestruction,
      hasDiffusion,
      hasCrossDiffusion,
      hasBlending,
      hasTurbulentViscosity,
      hasReynoldsStress,
      hasWallTreatment,
      hasMomentumCoupling,
      auditPassed:
        hasKTransport &&
        hasOmegaTransport &&
        hasProduction &&
        hasDestruction &&
        hasDiffusion &&
        hasCrossDiffusion &&
        hasBlending &&
        hasTurbulentViscosity &&
        hasReynoldsStress &&
        hasWallTreatment &&
        hasMomentumCoupling
    };
  }
}
