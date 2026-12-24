import './src/test/setup';
import { FvmMesh3D, FvmCell3D, FvmFace3D, BoundaryType3D, Vector3D } from './src/engine/cfd3d/Fvm3DTypes';
import { Fvm3DNavierStokesSolver } from './src/engine/cfd3d/Fvm3DNavierStokesSolver';
import { DomainBindingTestUtility } from './src/engine/crossdomain/DomainBindingTestUtility';
import { HashUtility } from './src/engine/cfd3d/HashUtility';
import {
  evaluateDean1978Applicability,
  evaluateMeshWallShearAndAudit,
  evaluateUnifiedWallFace,
  KAPPA,
  E_WALL
} from './src/engine/cfd3d/solvers/rans/UnifiedWallShear';

const air = { densityKgM3: 1.225, viscosityPaS: 1.7894e-5, specificHeatJkgK: 1005, thermalConductivityWmK: 0.0242, isIncompressible: true };

// General duct builder supporting symmetric tanh / geometric clustering toward walls (y=0 and y=H)
function buildStretchedDuctMesh(nx: number, ny: number, L: number, H: number, W: number, yWallFirstDy?: number): FvmMesh3D {
  const dx = L / nx;
  const dz = W;
  const halfNy = ny / 2;
  const halfH = 0.5 * H;
  let yNodes: number[];

  if (!yWallFirstDy) {
    yNodes = Array.from({ length: ny + 1 }, (_, j) => (j / ny) * H);
  } else {
    // Geometric stretching from yWallFirstDy up to halfH, mirrored symmetrically for top half
    // Solve sum_{m=0}^{halfNy-1} r^m = halfH / yWallFirstDy
    let lo = 1.0, hi = 2.0;
    const target = halfH / yWallFirstDy;
    for (let it = 0; it < 60; it++) {
      const mid = 0.5 * (lo + hi);
      let s = 0;
      for (let m = 0; m < halfNy; m++) s += Math.pow(mid, m);
      if (s < target) lo = mid; else hi = mid;
    }
    const r = 0.5 * (lo + hi);
    const botNodes = [0];
    for (let m = 0; m < halfNy; m++) {
      botNodes.push(botNodes[m] + yWallFirstDy * Math.pow(r, m));
    }
    botNodes[halfNy] = halfH;
    yNodes = [...botNodes];
    for (let m = halfNy - 1; m >= 0; m--) {
      yNodes.push(H - botNodes[m]);
    }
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
        faceIds: [], neighborCellIds: [], boundaryFaceIds: []
      });
    }
  }

  const pf = (o: number, nb: number, normal: Vector3D, area: number, centroid: Vector3D, boundaryType: BoundaryType3D) => {
    const faceId = faces.length;
    faces.push({
      faceId, area, normal, centroid, ownerCellId: o, neighborCellId: nb, boundaryType,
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
    for (let i = 0; i < nx - 1; i++) pf(idx(i, j), idx(i + 1, j), { x: 1, y: 0, z: 0 }, dy * dz, { x: (i + 1) * dx, y: cy, z: cz }, 'INTERNAL');
    pf(idx(nx - 1, j), -1, { x: 1, y: 0, z: 0 }, dy * dz, { x: L, y: cy, z: cz }, 'OUTLET');
  }
  for (let i = 0; i < nx; i++) {
    const cx = (i + 0.5) * dx, cz = 0.5 * dz;
    pf(idx(i, 0), -1, { x: 0, y: -1, z: 0 }, dx * dz, { x: cx, y: 0, z: cz }, 'WALL');
    for (let j = 0; j < ny - 1; j++) pf(idx(i, j), idx(i, j + 1), { x: 0, y: 1, z: 0 }, dx * dz, { x: cx, y: yNodes[j + 1], z: cz }, 'INTERNAL');
    pf(idx(i, ny - 1), -1, { x: 0, y: 1, z: 0 }, dx * dz, { x: cx, y: H, z: cz }, 'WALL');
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
  const gh = HashUtility.sha256(`st-${nx}x${ny}-${L}-${H}-${yWallFirstDy ?? 0}`);
  return {
    meshId: `st-${nx}x${ny}-${yWallFirstDy ?? 'u'}`,
    cells, faces,
    quality: {
      totalCells: nx * ny, totalFaces: faces.length, totalBoundaryFaces: faces.filter(f => f.neighborCellId === -1).length,
      minCellVolume: Math.min(...cells.map(c => c.volume)), maxCellVolume: Math.max(...cells.map(c => c.volume)),
      maxSkewness: 0, maxAspectRatio: Math.max(...cells.map(c => c.aspectRatio)),
      maxNonOrthogonalityDeg: 0, hasPositiveVolumes: true, hasNonzeroAreas: true,
      isClosedTopology: true, isNeighborConsistent: true, hasDegenerateCells: false,
      meshQualityStatus: 'ACCEPTABLE', passed: true
    },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: L, y: H, z: dz } },
    provenance: { sourceGeometryHash: gh, sourceRevisionHash: 'st', bRepHash: gh, meshHash: HashUtility.sha256(`m-${gh}`) }
  };
}

const origLog = console.log;
const H = 0.2, W = 0.1, ReH = 50000;
const Ub = (ReH * air.viscosityPaS) / (air.densityKgM3 * H);
const nu = air.viscosityPaS / air.densityKgM3;

// Estimate target dy for y+ ~ 1 using Dean uTau ~ 0.1804 m/s -> y1 = 1 * nu / uTau => dy1 = 2*y1
const uTauEst = Ub * Math.sqrt(0.073 * Math.pow(ReH, -0.25) / 2);
const dyForYPlus1 = (2.0 * nu) / uTauEst;

function testMesh(label: string, nx: number, ny: number, L: number, wallMode: 'LOG_LAW_WALL_FUNCTIONS' | 'WALL_RESOLVED_LOW_RE', dy1?: number, scheme: 'FIRST_ORDER_UPWIND' | 'BOUNDED_SECOND_ORDER_TVD' = 'FIRST_ORDER_UPWIND') {
  const m = buildStretchedDuctMesh(nx, ny, L, H, W, dy1);
  console.log = () => {};
  const s = Fvm3DNavierStokesSolver.solve(
    DomainBindingTestUtility.createSealedCfdBinding(m, air),
    { inletVelocityMS: { x: Ub, y: 0, z: 0 }, outletPressurePa: 0, wallTurbulenceIntensity: 5 },
    {
      maxIterations: 1500, continuityTol: 1e-4, momentumTol: 1e-4,
      underRelaxationVelocity: 0.5, underRelaxationPressure: 0.2, underRelaxationTurbulentViscosity: 0.3,
      useTurbulenceModel: true, turbulenceScheme: 'SST_K_OMEGA', upwindScheme: scheme, wallTreatment: wallMode
    }
  );
  console.log = origLog;
  const audit = evaluateMeshWallShearAndAudit(m, s.velocity.u, s.velocity.v, s.velocity.w, air.densityKgM3, air.viscosityPaS, wallMode);
  const idx = (i: number, j: number) => j * nx + i;
  const dx = L / nx;
  const pPlane = (i: number) => Array.from({ length: ny }, (_, j) => s.pressure[idx(i, j)]).reduce((a, b) => a + b, 0) / ny;
  const iExit = Math.floor(0.8 * nx);
  const dpdxExit = (pPlane(iExit) - pPlane(nx - 1)) / ((nx - 1 - iExit) * dx);
  const uCenterExit = Math.max(...Array.from({ length: ny }, (_, j) => s.velocity.u[idx(nx - 1, j)]));
  const dean = evaluateDean1978Applicability(m, audit, air.densityKgM3, air.viscosityPaS, Ub, { dpdxExitPaM: dpdxExit, uCenterExitMS: uCenterExit });

  // Also compute exit-plane tau_w explicitly vs global-exit-20% tau_w
  const wfExit = evaluateUnifiedWallFace(
    m.faces.find(f => f.ownerCellId === idx(nx - 1, 0) && f.boundaryType === 'WALL')!,
    m.cells[idx(nx - 1, 0)].centroid,
    s.velocity.u[idx(nx - 1, 0)], s.velocity.v[idx(nx - 1, 0)], s.velocity.w[idx(nx - 1, 0)],
    air.densityKgM3, air.viscosityPaS, wallMode
  );
  const cfLastCell = wfExit.tauWallPa / (0.5 * air.densityKgM3 * Ub * Ub);
  const cfDpDx = (0.5 * H * dpdxExit) / (0.5 * air.densityKgM3 * Ub * Ub);
  console.log(`${label} | conv=${s.converged}(${s.totalIterations}) | y+mean=${audit.yPlus.mean.toFixed(2)} y+exit=${wfExit.yPlus.toFixed(2)} compat=${audit.wallTreatmentEvidence.compatible} | Cf_exit20=${dean.measuredExitCf.toFixed(6)}(err=${dean.exitRelativeErrorPercent.toFixed(2)}%) Cf_last=${cfLastCell.toFixed(6)} Cf_dpdx=${cfDpDx.toFixed(6)}(err=${((cfDpDx-dean.deanReferenceCf)/dean.deanReferenceCf*100).toFixed(2)}%) | Uc/Ub=${(uCenterExit/Ub).toFixed(4)}`);
}

console.log('--- Testing WALL_RESOLVED_LOW_RE (y+ ~ 1) vs LOG_LAW_WALL_FUNCTIONS (y+ ~ 75) ---');
testMesh('LowRe 32x40 L/H=60 y+~1', 32, 40, 12.0, 'WALL_RESOLVED_LOW_RE', dyForYPlus1);
testMesh('LowRe 32x56 L/H=60 y+~0.5', 32, 56, 12.0, 'WALL_RESOLVED_LOW_RE', 0.5 * dyForYPlus1);
testMesh('LowRe 64x48 L/H=120 y+~1', 64, 48, 24.0, 'WALL_RESOLVED_LOW_RE', dyForYPlus1);
testMesh('LogLaw stretched 32x24 y+~75', 32, 24, 12.0, 'LOG_LAW_WALL_FUNCTIONS', 75 * 2 * nu / uTauEst);
testMesh('LogLaw stretched 32x32 y+~75', 32, 32, 12.0, 'LOG_LAW_WALL_FUNCTIONS', 75 * 2 * nu / uTauEst);
testMesh('LogLaw stretched 32x48 y+~75', 32, 48, 12.0, 'LOG_LAW_WALL_FUNCTIONS', 75 * 2 * nu / uTauEst);
testMesh('LogLaw uniform 32x16 L/H=120', 32, 16, 24.0, 'LOG_LAW_WALL_FUNCTIONS');
testMesh('LogLaw uniform 64x32 L/H=120', 64, 32, 24.0, 'LOG_LAW_WALL_FUNCTIONS');
