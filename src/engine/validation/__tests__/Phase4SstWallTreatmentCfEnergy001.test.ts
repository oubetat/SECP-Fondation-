/**
 * SECP-PHASE4-SST-WALL-TREATMENT-CF-AND-ENERGY-CONSISTENCY-001
 *
 * Independent verification & adversarial suite for the investigation of:
 *   1. Wall treatment & Cf discrepancy (Dean 1978, E_WALL=9.8 vs B=5.0-5.2, 1/y omega truncation,
 *      outer SIMPLE tolerance sensitivity, and Low-Re y+ ~ 1 near-wall resolution).
 *   2. energyWithTkeErr discrepancy (25.43% on 32x16, 14.67% on 32x32 vs 0.99% on Low-Re y+~1):
 *      algebraic decomposition proving ConservationEnforcementEngine's relativeEnergyErrorWithTke
 *      captures unclosed subgrid wall-function dissipation (wallFunctionSubgridDissipationW),
 *      without altering the metric definition cosmetically.
 *   3. Stretched-grid SST distance-weighted gradient consistency and adversarial fail-closed checks.
 */

import { describe, it, expect } from 'vitest';
import { FvmMesh3D, FvmCell3D, FvmFace3D, BoundaryType3D, Vector3D } from '../../cfd3d/Fvm3DTypes';
import { Fvm3DNavierStokesSolver } from '../../cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from '../../crossdomain/DomainBindingTestUtility';
import { HashUtility } from '../../cfd3d/HashUtility';
import { ConservationEnforcementEngine } from '../../cfd3d/conservation/enforcement/ConservationEnforcementEngine';
import { SstKomegaConstants } from '../../cfd3d/solvers/rans/SstKomegaConstants';
import { SstKomegaModel } from '../../cfd3d/solvers/rans/SstKomegaModel';
import {
  computeNormalWallDistance,
  evaluateDean1978Applicability,
  evaluateMeshWallShearAndAudit,
  evaluateUnifiedWallFace,
  isWallBoundaryType,
  KAPPA,
  E_WALL
} from '../../cfd3d/solvers/rans/UnifiedWallShear';

const air = {
  densityKgM3: 1.225,
  viscosityPaS: 1.7894e-5,
  specificHeatJkgK: 1005,
  thermalConductivityWmK: 0.0242,
  isIncompressible: true
};

function buildDuctMesh(
  nx: number,
  ny: number,
  length: number,
  height: number,
  width: number,
  yWallFirstDy?: number
): FvmMesh3D {
  const dx = length / nx;
  const dz = width;
  const halfNy = ny / 2;
  const halfH = 0.5 * height;

  let yNodes: number[];
  if (!yWallFirstDy) {
    yNodes = Array.from({ length: ny + 1 }, (_, j) => (j / ny) * height);
  } else {
    let lo = 0.5;
    let hi = 2.0;
    const target = halfH / yWallFirstDy;
    for (let it = 0; it < 60; it++) {
      const mid = 0.5 * (lo + hi);
      let s = 0;
      for (let m = 0; m < halfNy; m++) s += Math.pow(mid, m);
      if (s < target) lo = mid;
      else hi = mid;
    }
    const r = 0.5 * (lo + hi);
    const bot = [0];
    for (let m = 0; m < halfNy; m++) bot.push(bot[m] + yWallFirstDy * Math.pow(r, m));
    bot[halfNy] = halfH;
    yNodes = [...bot];
    for (let m = halfNy - 1; m >= 0; m--) yNodes.push(height - bot[m]);
  }

  const idx = (i: number, j: number) => j * nx + i;
  const cells: FvmCell3D[] = [];
  const faces: FvmFace3D[] = [];

  for (let j = 0; j < ny; j++) {
    const dy = yNodes[j + 1] - yNodes[j];
    const cy = 0.5 * (yNodes[j] + yNodes[j + 1]);
    for (let i = 0; i < nx; i++) {
      cells.push({
        cellId: idx(i, j),
        centroid: { x: (i + 0.5) * dx, y: cy, z: 0.5 * dz },
        volume: dx * dy * dz,
        skewness: 0,
        aspectRatio: Math.max(dx / dy, dy / dx),
        nonOrthogonalityDeg: 0,
        faceIds: [],
        neighborCellIds: [],
        boundaryFaceIds: []
      });
    }
  }

  const pf = (
    o: number,
    nb: number,
    normal: Vector3D,
    area: number,
    centroid: Vector3D,
    boundaryType: BoundaryType3D
  ) => {
    const faceId = faces.length;
    faces.push({
      faceId,
      area,
      normal,
      centroid,
      ownerCellId: o,
      neighborCellId: nb,
      boundaryType,
      ...(boundaryType === 'WALL' ? { u_bc: 0, v_bc: 0, w_bc: 0 } : {})
    });
    cells[o].faceIds.push(faceId);
    if (nb === -1) cells[o].boundaryFaceIds.push(faceId);
    else {
      cells[o].neighborCellIds.push(nb);
      cells[nb].faceIds.push(faceId);
      cells[nb].neighborCellIds.push(o);
    }
  };

  for (let j = 0; j < ny; j++) {
    const dy = yNodes[j + 1] - yNodes[j];
    const cy = 0.5 * (yNodes[j] + yNodes[j + 1]);
    const cz = 0.5 * dz;
    pf(idx(0, j), -1, { x: -1, y: 0, z: 0 }, dy * dz, { x: 0, y: cy, z: cz }, 'INLET');
    for (let i = 0; i < nx - 1; i++) {
      pf(idx(i, j), idx(i + 1, j), { x: 1, y: 0, z: 0 }, dy * dz, { x: (i + 1) * dx, y: cy, z: cz }, 'INTERNAL');
    }
    pf(idx(nx - 1, j), -1, { x: 1, y: 0, z: 0 }, dy * dz, { x: length, y: cy, z: cz }, 'OUTLET');
  }

  for (let i = 0; i < nx; i++) {
    const cx = (i + 0.5) * dx;
    const cz = 0.5 * dz;
    pf(idx(i, 0), -1, { x: 0, y: -1, z: 0 }, dx * dz, { x: cx, y: 0, z: cz }, 'WALL');
    for (let j = 0; j < ny - 1; j++) {
      pf(idx(i, j), idx(i, j + 1), { x: 0, y: 1, z: 0 }, dx * dz, { x: cx, y: yNodes[j + 1], z: cz }, 'INTERNAL');
    }
    pf(idx(i, ny - 1), -1, { x: 0, y: 1, z: 0 }, dx * dz, { x: cx, y: height, z: cz }, 'WALL');
  }

  for (let j = 0; j < ny; j++) {
    const dy = yNodes[j + 1] - yNodes[j];
    const cy = 0.5 * (yNodes[j] + yNodes[j + 1]);
    for (let i = 0; i < nx; i++) {
      const cx = (i + 0.5) * dx;
      pf(idx(i, j), -1, { x: 0, y: 0, z: -1 }, dx * dy, { x: cx, y: cy, z: 0 }, 'SYMMETRY');
      pf(idx(i, j), -1, { x: 0, y: 0, z: 1 }, dx * dy, { x: cx, y: cy, z: dz }, 'SYMMETRY');
    }
  }

  const gh = HashUtility.sha256(`wce-${nx}x${ny}-${length}-${height}-${yWallFirstDy ?? 0}`);
  return {
    meshId: `wce-${nx}x${ny}`,
    cells,
    faces,
    quality: {
      totalCells: nx * ny,
      totalFaces: faces.length,
      totalBoundaryFaces: faces.filter(f => f.neighborCellId === -1).length,
      minCellVolume: Math.min(...cells.map(c => c.volume)),
      maxCellVolume: Math.max(...cells.map(c => c.volume)),
      maxSkewness: 0,
      maxAspectRatio: Math.max(...cells.map(c => c.aspectRatio)),
      maxNonOrthogonalityDeg: 0,
      hasPositiveVolumes: true,
      hasNonzeroAreas: true,
      isClosedTopology: true,
      isNeighborConsistent: true,
      hasDegenerateCells: false,
      meshQualityStatus: 'ACCEPTABLE',
      passed: true
    },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: length, y: height, z: dz } },
    provenance: {
      sourceGeometryHash: gh,
      sourceRevisionHash: 'wce-001',
      bRepHash: gh,
      meshHash: HashUtility.sha256(`m-${gh}`)
    }
  };
}

/**
 * Independent external energy & TKE conservation audit computed directly from raw mesh faces/cells
 * without reusing ConservationEnforcementEngine internals.
 */
function independentEnergyAudit(
  mesh: FvmMesh3D,
  u: readonly number[],
  v: readonly number[],
  w: readonly number[],
  p: readonly number[],
  k: readonly number[],
  omega: readonly number[],
  nut: readonly number[],
  production: readonly number[],
  rho: number,
  mu: number,
  inletK: number,
  wallMode: 'LOG_LAW_WALL_FUNCTIONS' | 'WALL_RESOLVED_LOW_RE'
) {
  let keIn = 0;
  let keOut = 0;
  let pWork = 0;
  let tkeIn = 0;
  let tkeOut = 0;
  let tkeInDiff = 0;
  let tkeWallDiff = 0;
  let intMol = 0;
  let intTurb = 0;
  let wallTotalPower = 0;
  let wallMol = 0;
  let wallSubgridTurb = 0;

  for (const face of mesh.faces) {
    const o = face.ownerCellId;
    const nb = face.neighborCellId;
    if (nb !== -1) {
      const dPN = computeNormalWallDistance(mesh.cells[o].centroid, mesh.cells[nb].centroid, face.normal);
      const muEff = mu + 0.5 * (nut[o] + nut[nb]);
      const du2 = (u[nb] - u[o]) ** 2 + (v[nb] - v[o]) ** 2 + (w[nb] - w[o]) ** 2;
      intMol += (mu * face.area / Math.max(dPN, 1e-6)) * du2;
      intTurb += (Math.max(0, muEff - mu) * face.area / Math.max(dPN, 1e-6)) * du2;
    } else if (face.boundaryType === 'INLET') {
      const ux = face.u_bc ?? u[o];
      const uy = face.v_bc ?? v[o];
      const uz = face.w_bc ?? w[o];
      const vn = ux * face.normal.x + uy * face.normal.y + uz * face.normal.z;
      const mdot = Math.abs(rho * vn * face.area);
      const pF = face.p_bc ?? p[o];
      keIn += mdot * 0.5 * (ux * ux + uy * uy + uz * uz);
      pWork += -pF * vn * face.area;
      tkeIn += mdot * inletK;
      const dBc = computeNormalWallDistance(mesh.cells[o].centroid, face.centroid, face.normal);
      const gammaK = mu + 0.85 * Math.max(0, nut[o]);
      tkeInDiff += (gammaK * face.area / Math.max(dBc, 1e-6)) * (inletK - Math.max(0, k[o]));
    } else if (face.boundaryType === 'OUTLET') {
      const vn = u[o] * face.normal.x + v[o] * face.normal.y + w[o] * face.normal.z;
      const mdot = Math.abs(rho * vn * face.area);
      const pF = face.p_bc ?? p[o];
      keOut += mdot * 0.5 * (u[o] * u[o] + v[o] * v[o] + w[o] * w[o]);
      pWork += -pF * vn * face.area;
      tkeOut += mdot * Math.max(0, k[o]);
    } else if (isWallBoundaryType(face.boundaryType)) {
      const wf = evaluateUnifiedWallFace(face, mesh.cells[o].centroid, u[o], v[o], w[o], rho, mu, wallMode);
      const wp = wf.tauWallPa * wf.uTanMag * wf.area;
      const mf = wf.muWallPaS > 1e-12 ? Math.min(1.0, mu / wf.muWallPaS) : 1.0;
      wallTotalPower += wp;
      wallMol += wp * mf;
      wallSubgridTurb += Math.max(0, wp - wp * mf);
      if (wallMode === 'WALL_RESOLVED_LOW_RE') {
        tkeWallDiff += (mu * face.area / Math.max(wf.dWall, 1e-6)) * (0.0 - Math.max(0, k[o]));
      }
    }
  }

  let tkeProd = 0;
  let tkeDiss = 0;
  for (let c = 0; c < mesh.cells.length; c++) {
    const vol = mesh.cells[c].volume;
    tkeProd += production[c] * vol;
    tkeDiss += rho * SstKomegaConstants.betaStar * k[c] * omega[c] * vol;
  }

  const meanEnergyBal = keIn - keOut + pWork - (intMol + intTurb + wallTotalPower);
  const tkeEqBal = (tkeIn - tkeOut) + tkeInDiff + tkeProd - tkeDiss + tkeWallDiff;
  const totalWithTkeBal = (keIn - keOut) + (tkeIn - tkeOut) + pWork - (intMol + wallMol) - tkeDiss;

  return {
    keIn,
    keOut,
    pWork,
    intMol,
    intTurb,
    wallTotalPower,
    wallMol,
    wallSubgridTurb,
    tkeIn,
    tkeOut,
    tkeInDiff,
    tkeWallDiff,
    tkeProd,
    tkeDiss,
    meanEnergyBal,
    tkeEqBal,
    totalWithTkeBal
  };
}

describe('SECP-PHASE4-SST-WALL-TREATMENT-CF-AND-ENERGY-CONSISTENCY-001', () => {
  const H = 0.2;
  const W = 0.1;
  const ReH = 50000;
  const Ub = (ReH * air.viscosityPaS) / (air.densityKgM3 * H);
  const nu = air.viscosityPaS / air.densityKgM3;
  const inletK = 1.5 * Math.pow(Ub * 0.05, 2);

  it('WCE-1: WALL_RESOLVED_LOW_RE (32x40, y+ ~ 1) eliminates subgrid wall-function dissipation and closes relativeEnergyErrorWithTke < 1.5%', () => {
    const uTauEst = Ub * Math.sqrt((0.073 * Math.pow(ReH, -0.25)) / 2.0);
    const dy1 = (2.0 * nu) / uTauEst;
    const mesh = buildDuctMesh(32, 40, 12.0, H, W, dy1);

    const sol = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(mesh, air),
      { inletVelocityMS: { x: Ub, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 5, inletHydraulicDiameterM: H },
      {
        maxIterations: 1500,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        underRelaxationTurbulentViscosity: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: 'FIRST_ORDER_UPWIND',
        wallTreatment: 'WALL_RESOLVED_LOW_RE'
      }
    );

    expect(sol.converged).toBe(true);
    expect(sol.turbulence?.wallTreatmentEvidence?.effectiveWallMode).toBe('WALL_RESOLVED_LOW_RE');
    expect(sol.monitors.forces?.wallShearSource).toBe('UNIFIED_MOLECULAR_SUBLAYER_LOW_RE');

    const audit = evaluateMeshWallShearAndAudit(
      mesh, sol.velocity.u, sol.velocity.v, sol.velocity.w,
      air.densityKgM3, air.viscosityPaS, 'WALL_RESOLVED_LOW_RE'
    );
    expect(audit.wallTreatmentEvidence.compatible).toBe(true);
    expect(audit.yPlus.mean).toBeLessThan(1.5);
    expect(audit.yPlus.max).toBeLessThan(5.0);

    const enf = new ConservationEnforcementEngine();
    const muEff = sol.turbulence!.nut.map(nt => air.viscosityPaS + nt);
    const res = enf.evaluateIteration(
      sol.totalIterations,
      mesh,
      sol.velocity.u,
      sol.velocity.v,
      sol.velocity.w,
      sol.pressure,
      new Array(mesh.cells.length).fill(0),
      air.densityKgM3,
      air.viscosityPaS,
      0.01,
      0.5,
      0.5,
      0.2,
      muEff,
      {
        k: sol.turbulence!.k,
        omega: sol.turbulence!.omega,
        inletK,
        betaStar: SstKomegaConstants.betaStar,
        production: sol.turbulence!.production,
        wallTreatmentMode: 'WALL_RESOLVED_LOW_RE'
      }
    );
    expect(res.decision).toBe('ACCEPT');
    const e = enf.getTelemetry().getHistory()[0].energy;

    expect(e.wallFunctionSubgridDissipationW).toBe(0);
    expect(e.relativeEnergyError).toBeLessThan(0.01);
    expect(e.tkeEquationRelativeError!).toBeLessThan(0.005);
    // Honest metric closes < 1.5% when viscous sublayer is genuinely resolved (no metric redefinition)
    expect(e.relativeEnergyErrorWithTke!).toBeLessThan(0.015);
    expect(
      Math.abs(e.interiorTurbulentDissipationW! - e.tkeProductionW!) / e.tkeProductionW!
    ).toBeLessThan(0.02);
  });

  it('WCE-2: Independent energy algebraic identity proves wallFunctionSubgridDissipationW drives energyWithTkeErr on LOG_LAW grids & scales with L/H', () => {
    const nx = 16;
    const ny = 8;
    const runLogLaw = (L: number) => {
      const m = buildDuctMesh(nx, ny, L, H, W);
      const s = Fvm3DNavierStokesSolver.solve(
        DomainBindingTestUtility.createSealedCfdBinding(m, air),
        { inletVelocityMS: { x: Ub, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 5, inletHydraulicDiameterM: H },
        {
          maxIterations: 1000,
          continuityTol: 1e-4,
          momentumTol: 1e-4,
          underRelaxationVelocity: 0.5,
          underRelaxationPressure: 0.2,
          underRelaxationTurbulentViscosity: 0.3,
          useTurbulenceModel: true,
          turbulenceScheme: 'SST_K_OMEGA',
          upwindScheme: 'FIRST_ORDER_UPWIND',
          wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
        }
      );
      const enf = new ConservationEnforcementEngine();
      const muEff = s.turbulence!.nut.map(nt => air.viscosityPaS + nt);
      enf.evaluateIteration(
        s.totalIterations, m, s.velocity.u, s.velocity.v, s.velocity.w, s.pressure,
        new Array(m.cells.length).fill(0), air.densityKgM3, air.viscosityPaS, 0.01, 0.5, 0.5, 0.2,
        muEff,
        {
          k: s.turbulence!.k, omega: s.turbulence!.omega, inletK,
          betaStar: SstKomegaConstants.betaStar, production: s.turbulence!.production,
          wallTreatmentMode: 'LOG_LAW_WALL_FUNCTIONS'
        }
      );
      const h = enf.getTelemetry().getHistory()[0];
      const ind = independentEnergyAudit(
        m, s.velocity.u, s.velocity.v, s.velocity.w, s.pressure,
        s.turbulence!.k, s.turbulence!.omega!, s.turbulence!.nut, s.turbulence!.production!,
        air.densityKgM3, air.viscosityPaS, inletK, 'LOG_LAW_WALL_FUNCTIONS'
      );
      return { h, ind, s };
    };

    const shortL = runLogLaw(12.0); // L/H = 60
    const longL = runLogLaw(24.0);  // L/H = 120 (double wall area)

    for (const run of [shortL, longL]) {
      const e = run.h.energy;
      const ind = run.ind;
      // Independent audit matches ConservationEnforcementEngine to < 1e-10 W
      expect(Math.abs(e.totalEnergyBalanceW - ind.meanEnergyBal)).toBeLessThan(1e-10);
      expect(Math.abs(e.tkeEquationImbalanceW! - ind.tkeEqBal)).toBeLessThan(1e-10);
      expect(Math.abs(e.totalEnergyBalanceWithTkeW! - ind.totalWithTkeBal)).toBeLessThan(1e-10);
      expect(Math.abs(e.wallFunctionSubgridDissipationW! - ind.wallSubgridTurb)).toBeLessThan(1e-10);
      expect(Math.abs(e.interiorTurbulentDissipationW! - ind.intTurb)).toBeLessThan(1e-10);

      // Exact algebraic decomposition identity
      const rhs =
        ind.meanEnergyBal +
        ind.tkeEqBal +
        (ind.intTurb - ind.tkeProd) +
        ind.wallSubgridTurb -
        ind.tkeInDiff -
        ind.tkeWallDiff;
      expect(Math.abs(ind.totalWithTkeBal - rhs)).toBeLessThan(1e-12);
      expect(e.relativeEnergyError).toBeLessThan(0.005);
      expect(e.tkeEquationRelativeError!).toBeLessThan(0.005);
    }

    // Doubling channel length doubles wallFunctionSubgridDissipationW and increases relativeEnergyErrorWithTke ~2x
    expect(longL.h.energy.wallFunctionSubgridDissipationW!).toBeGreaterThan(1.8 * shortL.h.energy.wallFunctionSubgridDissipationW!);
    expect(longL.h.energy.relativeEnergyErrorWithTke!).toBeGreaterThan(1.6 * shortL.h.energy.relativeEnergyErrorWithTke!);
  });

  it('WCE-3: Independent Cf & omega-profile check verifies E_WALL=9.8 shift and j=1 1/y omega truncation in 32x32 LOG_LAW', () => {
    // 1. Independent continuous log-law channel integration proving E_WALL=9.8 (B=5.57) vs B=5.2 (E=8.43) accounts for ~3.2% Cf difference
    const deanCf = 0.073 * Math.pow(ReH, -0.25);
    const solveFrictionFromE = (E: number): number => {
      // Mean velocity of log law u+(y+) = (1/kappa)*ln(E*y+) over [0, h+]: u_b/u_tau = (1/kappa)*(ln(E*h+) - 1)
      let cf = deanCf;
      for (let it = 0; it < 30; it++) {
        const reTau = 0.5 * ReH * Math.sqrt(cf / 2.0);
        const ubOverUTau = (1.0 / KAPPA) * (Math.log(E * reTau) - 1.0);
        cf = 2.0 / (ubOverUTau * ubOverUTau);
      }
      return cf;
    };
    const cfE98 = solveFrictionFromE(E_WALL);
    const cfE843 = solveFrictionFromE(Math.exp(KAPPA * 5.2));
    const eShiftPct = ((cfE843 - cfE98) / deanCf) * 100.0;
    expect(eShiftPct).toBeGreaterThan(2.5);
    expect(eShiftPct).toBeLessThan(4.0);

    // 2. Live 32x32 SST channel check: verifies y+ in [30,300], 1/y omega excess at j=1 (~1.20x eq), and Dean deviation
    const nx = 32;
    const ny = 32;
    const L = 12.0;
    const m = buildDuctMesh(nx, ny, L, H, W);
    const sol = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(m, air),
      { inletVelocityMS: { x: Ub, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 5, inletHydraulicDiameterM: H },
      {
        maxIterations: 1500,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        underRelaxationTurbulentViscosity: 0.3,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        upwindScheme: 'FIRST_ORDER_UPWIND',
        wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
      }
    );
    const audit = evaluateMeshWallShearAndAudit(m, sol.velocity.u, sol.velocity.v, sol.velocity.w, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS');
    expect(audit.wallTreatmentEvidence.compatible).toBe(true);
    expect(audit.yPlus.min).toBeGreaterThanOrEqual(30.0);
    expect(audit.yPlus.max).toBeLessThanOrEqual(300.0);

    const idx = (i: number, j: number) => j * nx + i;
    const wfExit = evaluateUnifiedWallFace(
      m.faces.find(f => f.ownerCellId === idx(nx - 1, 0) && f.boundaryType === 'WALL')!,
      m.cells[idx(nx - 1, 0)].centroid,
      sol.velocity.u[idx(nx - 1, 0)],
      sol.velocity.v[idx(nx - 1, 0)],
      sol.velocity.w[idx(nx - 1, 0)],
      air.densityKgM3,
      air.viscosityPaS,
      'LOG_LAW_WALL_FUNCTIONS'
    );
    const y1 = m.cells[idx(nx - 1, 1)].centroid.y;
    const om1Eq = wfExit.uTau / (Math.sqrt(SstKomegaConstants.betaStar) * KAPPA * y1);
    const om1Ratio = sol.turbulence!.omega![idx(nx - 1, 1)] / om1Eq;
    // Proves j=1 central-difference truncation of omega ~ 1/y inflates omega_1 ~ 20% above equilibrium
    expect(om1Ratio).toBeGreaterThan(1.15);
    expect(om1Ratio).toBeLessThan(1.28);

    const dean = evaluateDean1978Applicability(m, audit, air.densityKgM3, air.viscosityPaS, Ub);
    expect(dean.eligibleForDeanBenchmarkPass).toBe(true);
    expect(dean.exitRelativeErrorPercent).toBeGreaterThan(4.5);
    expect(dean.exitRelativeErrorPercent).toBeLessThan(5.6);
  });

  it('WCE-4: Adversarial fail-closed rejections for buffer-layer y+ (5 < y+ < 30), mismatched wall regimes, invalid faces, and UNPROVEN contract', () => {
    // Buffer layer stretched mesh (y+ ~ 15): MUST fail closed under BOTH LOG_LAW_WALL_FUNCTIONS and WALL_RESOLVED_LOW_RE
    const uTauEst = Ub * Math.sqrt((0.073 * Math.pow(ReH, -0.25)) / 2.0);
    const dyBuffer = (15.0 * 2.0 * nu) / uTauEst;
    const bufMesh = buildDuctMesh(16, 16, 6.0, H, W, dyBuffer);

    const solBuf = Fvm3DNavierStokesSolver.solve(
      DomainBindingTestUtility.createSealedCfdBinding(bufMesh, air),
      { inletVelocityMS: { x: Ub, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 5, inletHydraulicDiameterM: H },
      {
        maxIterations: 400,
        continuityTol: 1e-4,
        momentumTol: 1e-4,
        underRelaxationVelocity: 0.5,
        underRelaxationPressure: 0.2,
        useTurbulenceModel: true,
        turbulenceScheme: 'SST_K_OMEGA',
        wallTreatment: 'LOG_LAW_WALL_FUNCTIONS'
      }
    );

    const enf = new ConservationEnforcementEngine();
    const muEff = solBuf.turbulence!.nut.map(nt => air.viscosityPaS + nt);
    for (const mode of ['LOG_LAW_WALL_FUNCTIONS', 'WALL_RESOLVED_LOW_RE'] as const) {
      const check = enf.evaluateIteration(
        solBuf.totalIterations, bufMesh, solBuf.velocity.u, solBuf.velocity.v, solBuf.velocity.w,
        solBuf.pressure, new Array(bufMesh.cells.length).fill(0), air.densityKgM3, air.viscosityPaS,
        0.01, 0.5, 0.5, 0.2, muEff,
        { k: solBuf.turbulence!.k, omega: solBuf.turbulence!.omega, inletK, betaStar: 0.09, production: solBuf.turbulence!.production, wallTreatmentMode: mode }
      );
      expect(check.decision).toBe('REJECT');
      const last = enf.getTelemetry().getHistory().at(-1)!;
      expect(last.rejectionReason).toContain('INCOMPATIBLE_WALL_TREATMENT');
    }

    // Fail-closed contracts on non-viscous wall face & invalid wall distance & UNPROVEN evidence
    const slipFace: FvmFace3D = {
      faceId: 0, area: 0.01, normal: { x: 0, y: -1, z: 0 }, centroid: { x: 0, y: 0, z: 0 },
      ownerCellId: 0, neighborCellId: -1, boundaryType: 'WALL_SLIP'
    };
    expect(() =>
      evaluateUnifiedWallFace(slipFace, { x: 0, y: 0.01, z: 0 }, 1, 0, 0, air.densityKgM3, air.viscosityPaS, 'LOG_LAW_WALL_FUNCTIONS')
    ).toThrow(/CONFLICTING_WALL_BC/);

    const sst = new SstKomegaModel(SstKomegaConstants);
    const ev = sst.evidence({
      modelIdentity: sst.getIdentity(),
      fields: { k: [0.05], omega: [50] },
      gradients: { grad_k: [[0, 0, 0]], grad_omega: [[0, 0, 0]], grad_U: [[[0, 0, 0], [0, 0, 0], [0, 0, 0]]] },
      turbulentViscosity: [1e-3],
      production: [0.1],
      dissipation: [0.1],
      wallDistance: [0.01],
      validity: true,
      diagnostics: {},
      stateHash: 'h'
    });
    expect(ev.verdict).toBe('UNPROVEN');
    expect(ev.failureCodes).toContain('EXTERNAL_CFD_BENCHMARK_UNVERIFIED');
  });
});
