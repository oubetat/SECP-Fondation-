/**
 * SECP-PHASE4-CFD — MISSION M028
 * Targeted Remediation: SST Farfield Boundary Audit, Discretization Consistency,
 * Drag Root-Cause Decomposition, alpha_nut Provenance & GCI Validity Verification.
 *
 * Strictly verifies (fail-closed, zero weak assertions, zero frozen-invariant drift):
 *  - M28-01: FARFIELD / PRESSURE_FARFIELD outflow faces use NEUMANN_ZERO + interior velocity
 *            in SstKomegaModel & ScalarTransportDiscretizer (both +x and -x flow orientations),
 *            and match INLET/OUTLET bitwise on converged AoA=0° NACA0012 G1 (32x30).
 *  - M28-02: Mixed discretization (LINEAR_UPWIND momentum + FIRST_ORDER_UPWIND SST) is
 *            preserved as intentional stabilization; TVD (VAN_LEER) activates face limiting
 *            without promotion to default.
 *  - M28-03: Converged AoA=0° NACA0012 drag decomposition proves exact wall closure sum(n*A)~0,
 *            zero upper/lower separation, Schlichting-consistent Cf_wetted, and splits
 *            pressure drag into blunt TE base (trailingEdgeGapFraction=0.0025) vs body pressure.
 *  - M28-04: alpha_nut provenance (runtime fallback 0.3 vs explicit 0.05/0.2) and frozen
 *            invariants (productionCapable=false, physicalQualification=NOT_PROVEN).
 *  - M28-05: Non-self-similar G1/G2/G3 topology violations documented and GciEngine preserves
 *            GCI_CONTRACT_FAIL & physicalCaseStatus=UNPROVEN.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll } from 'vitest';
import { AirfoilMeshGenerator } from '../../cfd3d/mesh/AirfoilMeshGenerator';
import { Fvm3DMeshGenerator } from '../../cfd3d/Fvm3DMeshGenerator';
import { Fvm3DNavierStokesSolver, isFarfieldOutflowFace } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import { computeWeightedScalarGradients, ScalarTransportDiscretizer } from '../../cfd3d/fvm/ScalarTransportDiscretizer';
import { evaluateUnifiedWallFace, isWallBoundaryType } from '../../cfd3d/solvers/rans/UnifiedWallShear';
import { GciEngine } from '../../cfd3d/diagnostics/GciEngine';
import { LADSON_1988_NACA0012 } from '../../benchmark/cfd/AuthoritativeReferenceData';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { initializeAuthorityHandshake } from '../../simulation/SimulationAuthorityInternal';

const LWS_NACA0012 = {
  stagnationMultiplier: 2.8,
  stagnationCenterXc: 0.0,
  stagnationCenterYc: 0.0,
  radiusChordFraction: 0.012,
  trailingEdgeMultiplier: 1.0
};

function makeAcceptedNaca0012(
  numSurfacePoints: number,
  numNormalLayers: number,
  firstCellHeight: number,
  growthRate: number,
  aoaDeg: number
) {
  return AirfoilMeshGenerator.generateOGridWithReport({
    airfoilDesignation: '0012',
    chord: 1.0,
    span: 0.2,
    farFieldRadius: 10.0,
    numSurfacePoints,
    numNormalLayers,
    numSpanwiseLayers: 1,
    firstCellHeight,
    growthRate,
    freestreamSpeedMS: 1.0,
    angleOfAttackDeg: aoaDeg,
    farFieldUniformBlend: 0.6,
    leadingEdgeClusterStrength: 1.5,
    localizedWallSpacing: LWS_NACA0012,
    strict: false
  });
}

describe('SECP-PHASE4-CFD Mission M028 — Targeted Remediation & Root-Cause Verification', () => {
  beforeAll(() => {
    initializeAuthorityHandshake();
  });

  it('M28-01a: FARFIELD and PRESSURE_FARFIELD outflow parity with INLET/OUTLET across +x and -x flow reversals', () => {
    const rho = 1.225;
    const mu = (rho * 1.0) / 6e6;
    const sst = new SstKomegaModel();

    for (const dir of [1.0, -1.0] as const) {
      const makeBlock = (
        leftBt: 'INLET' | 'OUTLET' | 'FARFIELD' | 'PRESSURE_FARFIELD',
        rightBt: 'INLET' | 'OUTLET' | 'FARFIELD' | 'PRESSURE_FARFIELD'
      ) =>
        Fvm3DMeshGenerator.generate3DBlockMesh(
          `m028-${dir}-${leftBt}-${rightBt}`,
          1.0,
          0.2,
          0.1,
          4,
          2,
          1,
          leftBt,
          rightBt,
          'SYMMETRY',
          'SYMMETRY',
          { x: dir, y: 0.0, z: 0.0 }
        );

      const mInOut = dir > 0 ? makeBlock('INLET', 'OUTLET') : makeBlock('OUTLET', 'INLET');
      const mFar = makeBlock('FARFIELD', 'FARFIELD');
      const mPfar = makeBlock('PRESSURE_FARFIELD', 'PRESSURE_FARFIELD');

      // Populate explicit u_bc on FARFIELD / PRESSURE_FARFIELD faces as external generators do
      for (const m of [mFar, mPfar]) {
        for (const f of m.faces) {
          if (f.neighborCellId === -1 && (f.boundaryType === 'FARFIELD' || f.boundaryType === 'PRESSURE_FARFIELD')) {
            f.u_bc = dir;
            f.v_bc = 0.0;
            f.w_bc = 0.0;
            f.p_bc = 0.0;
          }
        }
      }

      const nC = mInOut.cells.length;
      const kArr = mInOut.cells.map(c => 0.01 + 0.05 * (dir > 0 ? c.centroid.x : 1.0 - c.centroid.x));
      const omArr = mInOut.cells.map(c => 10.0 + 50.0 * (dir > 0 ? c.centroid.x : 1.0 - c.centroid.x));
      const gradZero = Array.from({ length: nC }, () => [0, 0, 0] as [number, number, number]);
      const gradUZero = Array.from(
        { length: nC },
        () => [[0, 0, 0], [0, 0, 0], [0, 0, 0]] as [[number, number, number], [number, number, number], [number, number, number]]
      );

      const evalSys = (m: typeof mInOut) => {
        const turbState = {
          modelIdentity: sst.getIdentity(),
          fields: { k: kArr, omega: omArr },
          gradients: { grad_k: gradZero, grad_omega: gradZero, grad_U: gradUZero },
          production: new Array(nC).fill(0),
          dissipation: new Array(nC).fill(0),
          turbulentViscosity: new Array(nC).fill(mu * 10),
          wallDistance: new Array(nC).fill(0.1),
          validity: true,
          diagnostics: {},
          stateHash: 'm028-test'
        };
        const meanFlow = {
          stateId: 'm028-r0',
          meanVelocity: Array.from({ length: nC }, () => [dir, 0.0, 0.0] as [number, number, number]),
          meanPressure: new Array(nC).fill(0),
          turbulenceVariables: { k: kArr, omega: omArr, inletK: [0.00375], inletOmega: [229.7] },
          turbulentViscosity: new Array(nC).fill(mu * 10),
          gradients: { grad_U: gradUZero, grad_k: gradZero, grad_omega: gradZero },
          hash: 'm028-r0',
          timestamp: '2026-01-01T00:00:00.000Z'
        };
        const ev = sst.evaluate(turbState, meanFlow, { density: rho, viscosity: mu });
        return sst.assembleTransportEquationsDetailed(
          m,
          ev,
          meanFlow,
          { density: rho, viscosity: mu, isConstant: true },
          'AUTOMATIC_ALL_YPLUS',
          {
            convectionScheme: 'FIRST_ORDER_UPWIND',
            tvdLimiter: 'VAN_LEER',
            farfieldVelocity: { x: dir, y: 0.0, z: 0.0 }
          }
        );
      };

      const sInOut = evalSys(mInOut);
      const sFar = evalSys(mFar);
      const sPfar = evalSys(mPfar);

      // Verify outflow faces give NEUMANN_ZERO + owner velocity parity in ScalarTransportDiscretizer
      const farOutFaces = mFar.faces.filter(
        f => f.neighborCellId === -1 && isFarfieldOutflowFace(f, { inletVelocityMS: { x: dir, y: 0, z: 0 }, outletPressurePa: 0.0 }, 1.0)
      );
      expect(farOutFaces.length).toBe(2);

      // Bitwise RHS & diagonal parity across INLET/OUTLET, FARFIELD, and PRESSURE_FARFIELD
      let maxRhsDiff = 0;
      let maxDiagDiff = 0;
      for (let i = 0; i < nC; i++) {
        maxRhsDiff = Math.max(
          maxRhsDiff,
          Math.abs(sFar.unrelaxedSystems[0].rhs.get(i) - sInOut.unrelaxedSystems[0].rhs.get(i)),
          Math.abs(sFar.unrelaxedSystems[1].rhs.get(i) - sInOut.unrelaxedSystems[1].rhs.get(i)),
          Math.abs(sPfar.unrelaxedSystems[0].rhs.get(i) - sInOut.unrelaxedSystems[0].rhs.get(i)),
          Math.abs(sPfar.unrelaxedSystems[1].rhs.get(i) - sInOut.unrelaxedSystems[1].rhs.get(i))
        );
        maxDiagDiff = Math.max(
          maxDiagDiff,
          Math.abs(sFar.unrelaxedSystems[0].matrix.get(i, i) - sInOut.unrelaxedSystems[0].matrix.get(i, i)),
          Math.abs(sFar.unrelaxedSystems[1].matrix.get(i, i) - sInOut.unrelaxedSystems[1].matrix.get(i, i)),
          Math.abs(sPfar.unrelaxedSystems[0].matrix.get(i, i) - sInOut.unrelaxedSystems[0].matrix.get(i, i)),
          Math.abs(sPfar.unrelaxedSystems[1].matrix.get(i, i) - sInOut.unrelaxedSystems[1].matrix.get(i, i))
        );
      }
      expect(maxRhsDiff).toBe(0);
      expect(maxDiagDiff).toBe(0);

      // Verify ScalarTransportDiscretizer ignores nominal face.u_bc on NEUMANN_ZERO FARFIELD outflow
      // and matches OUTLET convection with owner cell velocity u[owner]
      const perturbedVel = Array.from({ length: nC }, () => ({ x: 0.7 * dir, y: 0.0, z: 0.0 }));
      const bcTypesOut: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'> = {};
      const bcValsOut: Record<number, number> = {};
      for (const f of mInOut.faces) {
        if (f.neighborCellId === -1) {
          if (f.boundaryType === 'INLET') {
            bcTypesOut[f.faceId] = 'DIRICHLET';
            bcValsOut[f.faceId] = 0.00375;
          } else {
            bcTypesOut[f.faceId] = 'NEUMANN_ZERO';
          }
        }
      }
      const bcTypesFar: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'> = {};
      const bcValsFar: Record<number, number> = {};
      for (const f of mFar.faces) {
        if (f.neighborCellId === -1) {
          if (isFarfieldOutflowFace(f, { inletVelocityMS: { x: dir, y: 0, z: 0 }, outletPressurePa: 0.0 }, 1.0)) {
            bcTypesFar[f.faceId] = 'NEUMANN_ZERO';
          } else if (f.boundaryType === 'FARFIELD') {
            bcTypesFar[f.faceId] = 'DIRICHLET';
            bcValsFar[f.faceId] = 0.00375;
          } else {
            bcTypesFar[f.faceId] = 'NEUMANN_ZERO';
          }
        }
      }
      const sysConvInOut = ScalarTransportDiscretizer.assemble(mInOut, {
        phiName: 'k',
        rho: new Array(nC).fill(rho),
        u: perturbedVel,
        gamma: new Array(nC).fill(1e-4),
        source: new Array(nC).fill(0),
        boundaryConditionTypes: bcTypesOut,
        boundaryValues: bcValsOut,
        includeBoundaryConvection: true,
        relaxation: 1.0
      }, kArr);
      const sysConvFar = ScalarTransportDiscretizer.assemble(mFar, {
        phiName: 'k',
        rho: new Array(nC).fill(rho),
        u: perturbedVel,
        gamma: new Array(nC).fill(1e-4),
        source: new Array(nC).fill(0),
        boundaryConditionTypes: bcTypesFar,
        boundaryValues: bcValsFar,
        includeBoundaryConvection: true,
        relaxation: 1.0
      }, kArr);
      for (let i = 0; i < nC; i++) {
        expect(Math.abs(sysConvFar.matrix.get(i, i) - sysConvInOut.matrix.get(i, i))).toBe(0);
        expect(Math.abs(sysConvFar.rhs.get(i) - sysConvInOut.rhs.get(i))).toBe(0);
      }

      // Outflow cell gradient reconstruction must preserve sign (no artificial inletK Dirichlet jump)
      const gradK = computeWeightedScalarGradients(mFar, kArr, {
        phiName: 'k',
        boundaryValues: bcValsFar,
        boundaryConditionTypes: bcTypesFar,
        wallTreatmentMode: 'AUTOMATIC_ALL_YPLUS'
      });
      const outOwner = farOutFaces[0].ownerCellId;
      expect(Math.sign(gradK[outOwner].x)).toBe(Math.sign(dir));
    }
  });

  it('M28-01c: FARFIELD & PRESSURE_FARFIELD handle zero-flow, tangential (u·n=0), face-normal flip, and preserve INLET/OUTLET/WALL unchanged', () => {
    const rho = 1.225;
    const mu = (rho * 1.0) / 6e6;
    const sst = new SstKomegaModel();

    // 1) Zero-flow & tangential (u·n = 0) on FARFIELD and PRESSURE_FARFIELD -> treated as non-outflow DIRICHLET without NaN
    for (const bt of ['FARFIELD', 'PRESSURE_FARFIELD'] as const) {
      const mZero = Fvm3DMeshGenerator.generate3DBlockMesh(
        `m028-zero-${bt}`,
        1.0,
        0.2,
        0.1,
        4,
        2,
        1,
        bt,
        bt,
        'SYMMETRY',
        'SYMMETRY',
        { x: 0.0, y: 0.0, z: 0.0 }
      );
      const mInRef = Fvm3DMeshGenerator.generate3DBlockMesh(
        `m028-zero-inref-${bt}`,
        1.0,
        0.2,
        0.1,
        4,
        2,
        1,
        'INLET',
        'INLET',
        'SYMMETRY',
        'SYMMETRY',
        { x: 0.0, y: 0.0, z: 0.0 }
      );
      for (const f of mZero.faces) {
        if (f.neighborCellId === -1 && f.boundaryType === bt) {
          f.u_bc = 0.0;
          f.v_bc = 0.0;
          f.w_bc = 0.0;
          expect(isFarfieldOutflowFace(f, { inletVelocityMS: { x: 0, y: 0, z: 0 }, outletPressurePa: 0 }, 0)).toBe(false);
          expect(isFarfieldOutflowFace({ ...f, u_bc: 0.0, v_bc: 1.0, w_bc: 0.0 }, undefined, 0)).toBe(false);
        }
      }

      const nC = mZero.cells.length;
      const kArr = new Array(nC).fill(0.02);
      const omArr = new Array(nC).fill(20.0);
      const gradZero = Array.from({ length: nC }, () => [0, 0, 0] as [number, number, number]);
      const gradUZero = Array.from(
        { length: nC },
        () => [[0, 0, 0], [0, 0, 0], [0, 0, 0]] as [[number, number, number], [number, number, number], [number, number, number]]
      );
      const evalZero = (m: typeof mZero) => {
        const ts = {
          modelIdentity: sst.getIdentity(),
          fields: { k: kArr, omega: omArr },
          gradients: { grad_k: gradZero, grad_omega: gradZero, grad_U: gradUZero },
          production: new Array(nC).fill(0),
          dissipation: new Array(nC).fill(0),
          turbulentViscosity: new Array(nC).fill(mu * 5),
          wallDistance: new Array(nC).fill(0.1),
          validity: true,
          diagnostics: {},
          stateHash: 'z'
        };
        const mf = {
          stateId: 'z0',
          meanVelocity: Array.from({ length: nC }, () => [0, 0, 0] as [number, number, number]),
          meanPressure: new Array(nC).fill(0),
          turbulenceVariables: { k: kArr, omega: omArr, inletK: [0.00375], inletOmega: [229.7] },
          turbulentViscosity: new Array(nC).fill(mu * 5),
          gradients: { grad_U: gradUZero, grad_k: gradZero, grad_omega: gradZero },
          hash: 'z0',
          timestamp: '2026-01-01T00:00:00.000Z'
        };
        const ev = sst.evaluate(ts, mf, { density: rho, viscosity: mu });
        return sst.assembleTransportEquationsDetailed(
          m,
          ev,
          mf,
          { density: rho, viscosity: mu, isConstant: true },
          'AUTOMATIC_ALL_YPLUS',
          { convectionScheme: 'FIRST_ORDER_UPWIND', farfieldVelocity: { x: 0, y: 0, z: 0 } }
        );
      };

      const sZero = evalZero(mZero);
      const sInRef = evalZero(mInRef);
      for (let i = 0; i < nC; i++) {
        expect(Number.isFinite(sZero.unrelaxedSystems[0].rhs.get(i))).toBe(true);
        expect(Number.isFinite(sZero.unrelaxedSystems[1].rhs.get(i))).toBe(true);
        expect(Math.abs(sZero.unrelaxedSystems[0].rhs.get(i) - sInRef.unrelaxedSystems[0].rhs.get(i))).toBe(0);
        expect(Math.abs(sZero.unrelaxedSystems[1].rhs.get(i) - sInRef.unrelaxedSystems[1].rhs.get(i))).toBe(0);
      }
    }

    // 2) Explicit face-normal orientation flip on a single FARFIELD face switches NEUMANN_ZERO <-> DIRICHLET
    const mFlip = Fvm3DMeshGenerator.generate3DBlockMesh(
      'm028-normal-flip',
      1.0,
      0.2,
      0.1,
      4,
      2,
      1,
      'INLET',
      'FARFIELD',
      'SYMMETRY',
      'SYMMETRY',
      { x: 1.0, y: 0.0, z: 0.0 }
    );
    const farFaces = mFlip.faces.filter(f => f.neighborCellId === -1 && f.boundaryType === 'FARFIELD');
    expect(farFaces.length).toBe(2);
    for (const f of farFaces) {
      f.u_bc = 1.0;
      f.v_bc = 0.0;
      f.w_bc = 0.0;
    }
    const flipTest = (flipNormals: boolean, inletKVal: number) => {
      const mCopy = structuredClone(mFlip);
      for (const f of mCopy.faces) {
        if (f.neighborCellId === -1 && f.boundaryType === 'FARFIELD') {
          if (flipNormals) {
            f.normal = { x: -f.normal.x, y: -f.normal.y, z: -f.normal.z };
          }
          expect(isFarfieldOutflowFace(f, { inletVelocityMS: { x: 1, y: 0, z: 0 }, outletPressurePa: 0 }, 1.0)).toBe(!flipNormals);
        }
      }
      const nC = mCopy.cells.length;
      const kArr = new Array(nC).fill(0.02);
      const omArr = new Array(nC).fill(20.0);
      const gradZero = Array.from({ length: nC }, () => [0, 0, 0] as [number, number, number]);
      const gradUZero = Array.from(
        { length: nC },
        () => [[0, 0, 0], [0, 0, 0], [0, 0, 0]] as [[number, number, number], [number, number, number], [number, number, number]]
      );
      const ts = {
        modelIdentity: sst.getIdentity(),
        fields: { k: kArr, omega: omArr },
        gradients: { grad_k: gradZero, grad_omega: gradZero, grad_U: gradUZero },
        production: new Array(nC).fill(0),
        dissipation: new Array(nC).fill(0),
        turbulentViscosity: new Array(nC).fill(mu * 5),
        wallDistance: new Array(nC).fill(0.1),
        validity: true,
        diagnostics: {},
        stateHash: 'flip'
      };
      const mf = {
        stateId: 'flip',
        meanVelocity: Array.from({ length: nC }, () => [1, 0, 0] as [number, number, number]),
        meanPressure: new Array(nC).fill(0),
        turbulenceVariables: { k: kArr, omega: omArr, inletK: [inletKVal], inletOmega: [229.7] },
        turbulentViscosity: new Array(nC).fill(mu * 5),
        gradients: { grad_U: gradUZero, grad_k: gradZero, grad_omega: gradZero },
        hash: 'flip',
        timestamp: '2026-01-01T00:00:00.000Z'
      };
      const ev = sst.evaluate(ts, mf, { density: rho, viscosity: mu });
      return sst.assembleTransportEquationsDetailed(
        mCopy,
        ev,
        mf,
        { density: rho, viscosity: mu, isConstant: true },
        'AUTOMATIC_ALL_YPLUS',
        { convectionScheme: 'FIRST_ORDER_UPWIND', farfieldVelocity: { x: 1, y: 0, z: 0 } }
      );
    };
    const outOwnerCell = farFaces[0].ownerCellId;
    const sOutA = flipTest(false, 0.001);
    const sOutB = flipTest(false, 0.5);
    expect(sOutA.unrelaxedSystems[0].rhs.get(outOwnerCell)).toBe(sOutB.unrelaxedSystems[0].rhs.get(outOwnerCell));
    const sFlipA = flipTest(true, 0.001);
    const sFlipB = flipTest(true, 0.5);
    expect(sFlipB.unrelaxedSystems[0].rhs.get(outOwnerCell)).toBeGreaterThan(sFlipA.unrelaxedSystems[0].rhs.get(outOwnerCell));

    // 3) Mixed INLET + OUTLET + WALL + WALL_NO_SLIP mesh is completely unaffected by farfieldVelocity option
    const mMixed = Fvm3DMeshGenerator.generate3DBlockMesh(
      'm028-mixed-no-side-effect',
      1.0,
      0.2,
      0.1,
      4,
      2,
      1,
      'INLET',
      'OUTLET',
      'WALL',
      'WALL_NO_SLIP',
      { x: 1.0, y: 0.0, z: 0.0 }
    );
    const nCm = mMixed.cells.length;
    const kM = new Array(nCm).fill(0.01);
    const omM = new Array(nCm).fill(15.0);
    const gz = Array.from({ length: nCm }, () => [0, 0, 0] as [number, number, number]);
    const guz = Array.from(
      { length: nCm },
      () => [[0, 0, 0], [0, 0, 0], [0, 0, 0]] as [[number, number, number], [number, number, number], [number, number, number]]
    );
    const tsM = {
      modelIdentity: sst.getIdentity(),
      fields: { k: kM, omega: omM },
      gradients: { grad_k: gz, grad_omega: gz, grad_U: guz },
      production: new Array(nCm).fill(0),
      dissipation: new Array(nCm).fill(0),
      turbulentViscosity: new Array(nCm).fill(mu * 5),
      wallDistance: new Array(nCm).fill(0.05),
      validity: true,
      diagnostics: {},
      stateHash: 'mix'
    };
    const mfM = {
      stateId: 'mix',
      meanVelocity: Array.from({ length: nCm }, () => [1, 0, 0] as [number, number, number]),
      meanPressure: new Array(nCm).fill(0),
      turbulenceVariables: { k: kM, omega: omM, inletK: [0.00375], inletOmega: [229.7] },
      turbulentViscosity: new Array(nCm).fill(mu * 5),
      gradients: { grad_U: guz, grad_k: gz, grad_omega: gz },
      hash: 'mix',
      timestamp: '2026-01-01T00:00:00.000Z'
    };
    const evM = sst.evaluate(tsM, mfM, { density: rho, viscosity: mu });
    const sysOmit = sst.assembleTransportEquationsDetailed(mMixed, evM, mfM, { density: rho, viscosity: mu, isConstant: true }, 'AUTOMATIC_ALL_YPLUS', { convectionScheme: 'FIRST_ORDER_UPWIND' });
    const sysRevFar = sst.assembleTransportEquationsDetailed(mMixed, evM, mfM, { density: rho, viscosity: mu, isConstant: true }, 'AUTOMATIC_ALL_YPLUS', { convectionScheme: 'FIRST_ORDER_UPWIND', farfieldVelocity: { x: -5, y: 2, z: 0 } });
    for (let i = 0; i < nCm; i++) {
      expect(sysOmit.unrelaxedSystems[0].rhs.get(i)).toBe(sysRevFar.unrelaxedSystems[0].rhs.get(i));
      expect(sysOmit.unrelaxedSystems[1].rhs.get(i)).toBe(sysRevFar.unrelaxedSystems[1].rhs.get(i));
      expect(sysOmit.unrelaxedSystems[0].matrix.get(i, i)).toBe(sysRevFar.unrelaxedSystems[0].matrix.get(i, i));
      expect(sysOmit.unrelaxedSystems[1].matrix.get(i, i)).toBe(sysRevFar.unrelaxedSystems[1].matrix.get(i, i));
    }
  });

  it('M28-01b & M28-03: AoA=0° G1 (32x30) FARFIELD matches INLET/OUTLET bitwise and quantifies drag decomposition', () => {
    const { mesh, report } = makeAcceptedNaca0012(32, 30, 0.0012, 1.29, 0.0);
    expect(report.accepted).toBe(true);

    const g1Farfield = structuredClone(mesh);
    for (const f of g1Farfield.faces) {
      if (f.neighborCellId === -1 && (f.boundaryType === 'INLET' || f.boundaryType === 'OUTLET')) {
        f.boundaryType = 'FARFIELD';
        f.u_bc = 1.0;
        f.v_bc = 0.0;
        f.w_bc = 0.0;
        f.p_bc = 0.0;
      }
    }

    const rho = 1.225;
    const uInf = 1.0;
    const mu = (rho * uInf * 1.0) / 6e6;
    const cfg = {
      maxIterations: 250,
      continuityTol: 1e-4,
      momentumTol: 1e-4,
      underRelaxationVelocity: 0.5,
      underRelaxationPressure: 0.2,
      underRelaxationTurbulentViscosity: 0.2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA' as const,
      wallTreatment: 'AUTOMATIC_ALL_YPLUS' as const,
      upwindScheme: 'LINEAR_UPWIND' as const,
      useMajumdarRhieChow: true,
      strictPositivityFailClosed: true,
      strictSteadyConvergence: true,
      sstWallProductionConsistency: true,
      consistentMomentumWallGradients: true,
      turbulenceOuterTol: 2e-4
    };

    const solA = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(mesh, { densityKgM3: rho, viscosityPaS: mu }),
      cfg,
      undefined,
      0.2,
      1.0
    );
    const solB = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(g1Farfield, { densityKgM3: rho, viscosityPaS: mu }),
      cfg,
      undefined,
      0.2,
      1.0
    );

    // M28-01b: Preserves M027 G1 hash and gives zero field diff between INLET/OUTLET and FARFIELD
    expect(solA.converged).toBe(true);
    expect(solA.totalIterations).toBe(117);
    expect(solA.solutionStateHash).toBe('5b28245a2ac8a6be9c7f9bc570f8e6106552177c3af521f1ed9920d48ce916b3');
    expect(solB.converged).toBe(true);
    expect(solB.totalIterations).toBe(117);
    expect(solB.forceStateHash).toBe(solA.forceStateHash);
    expect(solB.monitors.dragCoefficientCd).toBe(solA.monitors.dragCoefficientCd);

    const maxAbsDiff = (a: readonly number[], b: readonly number[]) =>
      a.reduce((m, val, idx) => Math.max(m, Math.abs(val - b[idx])), 0);

    expect(maxAbsDiff(solA.velocity.u, solB.velocity.u)).toBe(0);
    expect(maxAbsDiff(solA.velocity.v, solB.velocity.v)).toBe(0);
    expect(maxAbsDiff(solA.velocity.w, solB.velocity.w)).toBe(0);
    expect(maxAbsDiff(solA.pressure, solB.pressure)).toBe(0);
    expect(maxAbsDiff(solA.turbulence!.k, solB.turbulence!.k)).toBe(0);
    expect(maxAbsDiff(solA.turbulence!.omega!, solB.turbulence!.omega!)).toBe(0);
    expect(maxAbsDiff(solA.turbulence!.nut, solB.turbulence!.nut)).toBe(0);

    // M28-03: Exact wall closure & drag decomposition (pressure body vs blunt TE vs viscous skin friction)
    const qRefArea = 0.5 * rho * uInf * uInf * 0.2;
    let sumNxA = 0;
    let sumNyA = 0;
    let sumNzA = 0;
    let wettedArea = 0;
    let teArea = 0;
    let fxPressureBody = 0;
    let fxPressureTe = 0;
    let fxViscous = 0;
    let upperReversed = 0;
    let lowerReversed = 0;

    for (const f of mesh.faces) {
      if (f.neighborCellId !== -1 || !isWallBoundaryType(f.boundaryType)) continue;
      const c = f.ownerCellId;
      sumNxA += f.normal.x * f.area;
      sumNyA += f.normal.y * f.area;
      sumNzA += f.normal.z * f.area;
      wettedArea += f.area;

      const pWall = solA.pressure[c];
      const dfxP = pWall * f.normal.x * f.area;
      const isTeFace = f.centroid.x > 0.999 && Math.abs(f.normal.x) > 0.99;
      if (isTeFace) {
        teArea += f.area;
        fxPressureTe += dfxP;
      } else {
        fxPressureBody += dfxP;
      }

      const ws = evaluateUnifiedWallFace(
        f,
        mesh.cells[c].centroid,
        solA.velocity.u[c],
        solA.velocity.v[c],
        solA.velocity.w[c],
        rho,
        mu,
        'AUTOMATIC_ALL_YPLUS'
      );
      fxViscous += ws.forceOnBodyN.x;
      const ux = solA.velocity.u[c];
      const uy = solA.velocity.v[c];
      const uz = solA.velocity.w[c];
      const uDotN = ux * f.normal.x + uy * f.normal.y + uz * f.normal.z;
      const uTanX = ux - uDotN * f.normal.x;
      if (uTanX < 0) {
        if (f.centroid.y >= 0) upperReversed++;
        else lowerReversed++;
      }
    }

    const cdP = (fxPressureBody + fxPressureTe) / qRefArea;
    const cdPTe = fxPressureTe / qRefArea;
    const cdPBody = fxPressureBody / qRefArea;
    const cdV = fxViscous / qRefArea;
    const cfWetted = fxViscous / (0.5 * rho * uInf * uInf * wettedArea);
    const cfSchlichting = 0.455 / Math.pow(Math.log10(6e6), 2.58);

    expect(Math.hypot(sumNxA, sumNyA, sumNzA)).toBeLessThan(1e-12);
    expect(upperReversed).toBe(0);
    expect(lowerReversed).toBe(0);
    expect(teArea).toBeGreaterThan(4.5e-4);
    expect(cdPTe).toBeGreaterThan(0.0004);
    expect(cdPBody).toBeGreaterThan(0.004);
    expect(cdP + cdV).toBeCloseTo(solA.monitors.dragCoefficientCd, 12);
    expect(Math.abs(cfWetted - cfSchlichting) / cfSchlichting).toBeLessThan(0.05);
    expect(LADSON_1988_NACA0012.surfaceCpTapTableStatus).toBe('INPUT_MISSING');
    expect(solA.productionCapable).toBe(false);
    expect(solA.physicalQualification).toBe('NOT_PROVEN');
  }, 240000);

  it('M28-02: Mixed discretization (LINEAR_UPWIND momentum / FIRST_ORDER_UPWIND SST) is documented and TVD limits faces without promotion', () => {
    const solverSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/engine/cfd3d/Fvm3DNavierStokesSolver.ts'),
      'utf8'
    );
    // Default invariants preserved
    expect(solverSrc).toContain("if (config.upwindScheme === undefined) {\n      config = { ...config, upwindScheme: 'FIRST_ORDER_UPWIND' };");
    expect(solverSrc).toContain("config.upwindScheme === 'BOUNDED_SECOND_ORDER_TVD'");
    expect(solverSrc).toContain("convectionScheme: 'FIRST_ORDER_UPWIND'");

    // Demonstrate non-linear TVD limiting activates on bounded block scalar transport under VAN_LEER
    const block = Fvm3DMeshGenerator.generate3DBlockMesh(
      'm028-tvd-check',
      1.0,
      0.2,
      0.1,
      8,
      2,
      1,
      'INLET',
      'OUTLET',
      'SYMMETRY',
      'SYMMETRY',
      { x: 1.0, y: 0.0, z: 0.0 }
    );
    const nC = block.cells.length;
    const kPhi = block.cells.map(c => 0.01 + 0.05 * c.centroid.x * c.centroid.x);
    const bcTypes: Record<number, 'DIRICHLET' | 'NEUMANN_ZERO'> = {};
    const bcVals: Record<number, number> = {};
    for (const f of block.faces) {
      if (f.neighborCellId === -1) {
        if (f.boundaryType === 'INLET') {
          bcTypes[f.faceId] = 'DIRICHLET';
          bcVals[f.faceId] = 0.01;
        } else {
          bcTypes[f.faceId] = 'NEUMANN_ZERO';
        }
      }
    }
    const diagTvd = ScalarTransportDiscretizer.assembleWithDiagnostics(
      block,
      {
        phiName: 'k',
        rho: new Array(nC).fill(1.225),
        u: new Array(nC).fill({ x: 1.0, y: 0.0, z: 0.0 }),
        gamma: new Array(nC).fill(1e-4),
        source: new Array(nC).fill(0),
        boundaryConditionTypes: bcTypes,
        boundaryValues: bcVals,
        convectionScheme: 'BOUNDED_SECOND_ORDER_TVD',
        tvdLimiter: 'VAN_LEER',
        relaxation: 0.7
      },
      kPhi
    );
    expect(diagTvd.diagnostics.convectionScheme).toBe('BOUNDED_SECOND_ORDER_TVD');
    expect(diagTvd.diagnostics.smoothTvdFaces).toBeGreaterThan(0);
    expect(diagTvd.diagnostics.maxLimiterPsi).toBeGreaterThan(0);
  });

  it('M28-04: alpha_nut runtime fallback (0.3) vs explicit overrides (0.05 / 0.2) and frozen invariants', () => {
    const solverSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/engine/cfd3d/Fvm3DNavierStokesSolver.ts'),
      'utf8'
    );
    expect(solverSrc).toContain(
      'const alpha_nut = config.underRelaxationTurbulentViscosity !== undefined ? config.underRelaxationTurbulentViscosity : 0.3;'
    );
    // Verify omitting underRelaxationTurbulentViscosity does not throw and preserves frozen invariants
    const mBlock = Fvm3DMeshGenerator.generate3DBlockMesh(
      'm028-anut-default',
      0.5,
      0.1,
      0.05,
      4,
      2,
      1,
      'INLET',
      'OUTLET',
      'WALL',
      'WALL',
      { x: 1.0, y: 0.0, z: 0.0 }
    );
    const binding = DomainBindingTestUtility.createSealedCfdBinding(mBlock, {
      densityKgM3: 1.225,
      viscosityPaS: 1.789e-5
    });
    const sol = Fvm3DNavierStokesSolver.solve(binding, {
      maxIterations: 2,
      useTurbulenceModel: true,
      turbulenceScheme: 'SST_K_OMEGA',
      wallTreatment: 'AUTOMATIC_ALL_YPLUS',
      strictPositivityFailClosed: true
    });
    expect(sol.productionCapable).toBe(false);
    expect(sol.physicalQualification).toBe('NOT_PROVEN');
  });

  it('M28-05: Non-self-similar G1/G2/G3 mesh family fails strict GCI asymptotic contract honestly', () => {
    const g1 = makeAcceptedNaca0012(32, 30, 0.0012, 1.29, 0.0);
    const g2 = makeAcceptedNaca0012(40, 36, 0.0009, 1.24, 0.0);
    const g3 = makeAcceptedNaca0012(48, 44, 0.0007, 1.19, 0.0);

    // Document anisotropic & non-self-similar geometry changes across G1 -> G2 -> G3
    expect(g1.mesh.cells.length).toBe(990);
    expect(g2.mesh.cells.length).toBe(1476);
    expect(g3.mesh.cells.length).toBe(2156);
    expect(g1.report.growthRateEffective).toBeGreaterThan(g2.report.growthRateEffective);
    expect(g2.report.growthRateEffective).toBeGreaterThan(g3.report.growthRateEffective);
    expect(g1.report.quality.maxWallNonOrthogonalityDeg).toBeGreaterThan(g2.report.quality.maxWallNonOrthogonalityDeg);
    expect(g2.report.quality.maxWallNonOrthogonalityDeg).toBeGreaterThan(g3.report.quality.maxWallNonOrthogonalityDeg);

    // Evaluate M027's exact converged G1/G2/G3 CD sequence under strict GciEngine contract
    const r32 = Math.sqrt(1476 / 990);
    const r21 = Math.sqrt(2156 / 1476);
    const report = GciEngine.evaluateStrictContract({
      observable: 'CD',
      minRefinementRatio: 1.2,
      refinementRatios: { r21, r32 },
      coarse: {
        meshHash: 'g1-mesh',
        solutionStateHash: '4e1dd1eb878a0ea2bf14c686940b4edff48f07736a53a535783e693f76cdd04f',
        CL: -4.780270540002747e-7,
        CD: 0.01212459560744142,
        converged: true,
        iterations: 197,
        cells: 990,
        faces: g1.mesh.faces.length,
        characteristicLength: Math.sqrt(1 / 990),
        wallTreatmentCompatible: true,
        firstLayerHeight: 0.0012
      },
      medium: {
        meshHash: 'g2-mesh',
        solutionStateHash: 'd6547080050eccb46dde8c34986235e5db3b552c0e0e60849dc73de6968d5b1f',
        CL: -3.014652849087299e-7,
        CD: 0.010863718209490844,
        converged: true,
        iterations: 215,
        cells: 1476,
        faces: g2.mesh.faces.length,
        characteristicLength: Math.sqrt(1 / 1476),
        wallTreatmentCompatible: true,
        firstLayerHeight: 0.0009
      },
      fine: {
        meshHash: 'g3-mesh',
        solutionStateHash: '5f7711e8243a2720f9ff6c588062afc4a84f7d807927a56329218784eed95d16',
        CL: 6.077374953271464e-7,
        CD: 0.010402487341290713,
        converged: true,
        iterations: 232,
        cells: 2156,
        faces: g3.mesh.faces.length,
        characteristicLength: Math.sqrt(1 / 2156),
        wallTreatmentCompatible: true,
        firstLayerHeight: 0.0007
      }
    });

    // M031 remediation of superseded M28-05:804 assertion:
    // Original assertion `expect(report.asymptoticRange).toBeLessThan(0.9)` pinned the deprecated
    // constant-r bug (omits q(p) -> p=5.3081, AR=0.880078). Under exact variable-r Celik (2008) /
    // ASME V&V 20-2009 Section 2-4.1, p=4.878127 and AR=0.957544 (algebraically == |f1/f2|).
    // formalOrder is intentionally omitted here because M28-02 documents a mixed scheme
    // (LINEAR_UPWIND momentum / FIRST_ORDER_UPWIND SST), so classification fails closed.
    expect(report.prerequisitesPassed).toBe(true);
    expect(report.computed).toBe(true);
    expect(report.observedOrder).toBeCloseTo(4.878126923799494, 6);
    expect(report.asymptoticRange).toBeCloseTo(0.9575439219514008, 6);
    expect(report.asymptoticRange).toBeCloseTo(0.010402487341290713 / 0.010863718209490844, 6);
    expect(report.legacyConstantRComparison?.asymptoticRange).toBeCloseTo(0.8800783202117722, 6);
    expect(report.legacyConstantRComparison?.asymptoticRange).toBeLessThan(0.9);
    expect(report.classification).toBe('GCI_INPUT_MISSING');
    expect(report.contractValidationStatus).toBe('GCI_CONTRACT_FAIL');
    expect(report.validated).toBe(false);
    expect(report.physicalCaseStatus).toBe('UNPROVEN');
  });
});
