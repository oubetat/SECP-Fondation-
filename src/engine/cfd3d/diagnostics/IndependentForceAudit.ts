/**
 * SECP Phase 4 CFD — Mission M037
 * Standalone Independent Force, Pressure-Extraction & y+ Auditor
 *
 * Intentionally shares ZERO helper functions with UnifiedWallShear.ts or
 * Fvm3DNavierStokesSolver.ts force integration. Uses Kahan compensated
 * summation, duplicate-face checks, surface closure verification, wind-axis
 * projections, chordwise drag buckets, surface breakdown (UPPER/LOWER/TE_BASE),
 * full y+ percentiles, and independent zero-grad vs linear-extrapolated wall
 * pressure diagnostics.
 */

import type { FvmFace3D, FvmMesh3D } from '../Fvm3DTypes';

export type IndependentWallMode =
  | 'LOG_LAW_WALL_FUNCTIONS'
  | 'WALL_RESOLVED_LOW_RE'
  | 'AUTOMATIC_ALL_YPLUS'
  | 'LAMINAR';

export interface IndependentForceAuditInput {
  mesh: FvmMesh3D;
  pressure: Float64Array | number[];
  u: Float64Array | number[];
  v: Float64Array | number[];
  w: Float64Array | number[];
  rho: number;
  mu: number;
  uInf: number;
  aoaDeg: number;
  chord: number;
  referenceAreaM2: number;
  quarterChordX?: number;
  quarterChordY?: number;
  wallMode: IndependentWallMode;
}

export interface ChordwiseDragBucket {
  id: 'LE' | 'FRONT' | 'MID' | 'AFT' | 'TE' | 'TE_BASE';
  xMinOverC: number;
  xMaxOverC: number;
  faceCount: number;
  areaM2: number;
  cdPressure: number;
  cdViscous: number;
  cdTotal: number;
}

export interface SurfacePressureBreakdown {
  faceCount: number;
  areaM2: number;
  cdPressure: number;
  cdViscous: number;
  cpZeroGrad: number | null;
  cpLinearExtrap: number | null;
}

export interface YPlusDistributionStats {
  count: number;
  min: number;
  median: number;
  mean: number;
  areaWeightedMean: number;
  p95: number;
  max: number;
  upperMean: number | null;
  lowerMean: number | null;
  leadingEdgeMean: number | null;
  trailingEdgeMean: number | null;
  wallDistanceMin: number;
  wallDistanceMax: number;
  wallDistanceMean: number;
}

export interface IndependentForceAuditResult {
  wallFaceCount: number;
  duplicateWallFaceCount: number;
  totalWallAreaM2: number;
  surfaceClosureVector: { x: number; y: number; z: number };
  surfaceClosureNormOverArea: number;
  bodyAxis: {
    pressureFxN: number;
    pressureFyN: number;
    pressureFzN: number;
    viscousFxN: number;
    viscousFyN: number;
    viscousFzN: number;
    totalFxN: number;
    totalFyN: number;
    totalFzN: number;
  };
  windAxis: {
    pressureDragN: number;
    viscousDragN: number;
    totalDragN: number;
    pressureLiftN: number;
    viscousLiftN: number;
    totalLiftN: number;
    momentZNm: number;
    pressureMomentZNm: number;
    viscousMomentZNm: number;
  };
  coefficients: {
    clTotal: number;
    cdTotal: number;
    cdPressure: number;
    cdViscous: number;
    cdTeBasePressure: number;
    cdNonBasePressure: number;
    teBaseShareOfCdPressure: number;
    cmQuarterChord: number;
  };
  chordwiseBuckets: ChordwiseDragBucket[];
  surfaceBreakdown: {
    upper: SurfacePressureBreakdown;
    lower: SurfacePressureBreakdown;
    teBase: SurfacePressureBreakdown;
  };
  yPlus: YPlusDistributionStats;
  pressureAudit: {
    dynamicPressurePa: number;
    teBaseCpZeroGrad: number | null;
    teBaseCpLinearExtrap: number | null;
    teBaseCpDeltaLinearMinusZeroGrad: number | null;
    teUpperCpZeroGrad: number | null;
    teLowerCpZeroGrad: number | null;
  };
}

class KahanSum {
  private sum = 0.0;
  private comp = 0.0;
  public add(value: number): void {
    const y = value - this.comp;
    const t = this.sum + y;
    this.comp = (t - this.sum) - y;
    this.sum = t;
  }
  public value(): number {
    return this.sum;
  }
}

const IND_KAPPA = 0.41;
const IND_E_WALL = 9.8;
const IND_YP_SWITCH = 11.225;

function percentileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const w = idx - lo;
  return sorted[lo] * (1 - w) + sorted[hi] * w;
}

function classifyFaceSurface(face: FvmFace3D, chord: number): 'UPPER' | 'LOWER' | 'TE_BASE' {
  if (
    face.centroid.x > 0.9 * chord &&
    Math.abs(face.normal.x) > 0.7 &&
    Math.abs(face.normal.x) > Math.abs(face.normal.y)
  ) {
    return 'TE_BASE';
  }
  return face.centroid.y >= 0 ? 'UPPER' : 'LOWER';
}

function findSecondRadialNeighbor(
  mesh: FvmMesh3D,
  ownerCellId: number,
  wallFace: FvmFace3D
): { cellId: number; distAlongNormal: number } | null {
  const owner = mesh.cells[ownerCellId];
  const n = wallFace.normal;
  // Wall normal points either out of fluid (from owner toward face) or into fluid.
  // Direction pointing INTO the fluid from wall face centroid:
  const toOwnerX = owner.centroid.x - wallFace.centroid.x;
  const toOwnerY = owner.centroid.y - wallFace.centroid.y;
  const toOwnerZ = owner.centroid.z - wallFace.centroid.z;
  const signIntoFluid = toOwnerX * n.x + toOwnerY * n.y + toOwnerZ * n.z >= 0 ? 1 : -1;
  const inX = n.x * signIntoFluid;
  const inY = n.y * signIntoFluid;
  const inZ = n.z * signIntoFluid;

  let bestId = -1;
  let bestAlign = 0.5;
  let bestDist = 0;

  for (const nbId of owner.neighborCellIds) {
    const nb = mesh.cells[nbId];
    const dx = nb.centroid.x - owner.centroid.x;
    const dy = nb.centroid.y - owner.centroid.y;
    const dz = nb.centroid.z - owner.centroid.z;
    const mag = Math.hypot(dx, dy, dz);
    if (mag <= 1e-14) continue;
    const dot = dx * inX + dy * inY + dz * inZ;
    const align = dot / mag;
    if (align > bestAlign) {
      bestAlign = align;
      bestId = nbId;
      bestDist = dot;
    }
  }
  return bestId >= 0 ? { cellId: bestId, distAlongNormal: bestDist } : null;
}

export function runIndependentForceAudit(
  input: IndependentForceAuditInput
): IndependentForceAuditResult {
  const { mesh, pressure, u, v, w, rho, mu, uInf, aoaDeg, chord, referenceAreaM2, wallMode } = input;
  const qRefX = input.quarterChordX ?? 0.25 * chord;
  const qRefY = input.quarterChordY ?? 0.0;

  const qDyn = 0.5 * rho * uInf * uInf;
  const denom = Math.max(qDyn * referenceAreaM2, 1e-30);
  const nu = mu / rho;

  const aoaRad = (aoaDeg * Math.PI) / 180.0;
  const cosA = Math.cos(aoaRad);
  const sinA = Math.sin(aoaRad);

  const seenIds = new Set<number>();
  let dupCount = 0;
  let wallFaceCount = 0;

  const areaSum = new KahanSum();
  const closX = new KahanSum();
  const closY = new KahanSum();
  const closZ = new KahanSum();

  const fxP = new KahanSum();
  const fyP = new KahanSum();
  const fzP = new KahanSum();
  const fxV = new KahanSum();
  const fyV = new KahanSum();
  const fzV = new KahanSum();
  const mzP = new KahanSum();
  const mzV = new KahanSum();

  const bucketsDef: Array<{ id: ChordwiseDragBucket['id']; xMin: number; xMax: number }> = [
    { id: 'LE', xMin: -Infinity, xMax: 0.05 },
    { id: 'FRONT', xMin: 0.05, xMax: 0.25 },
    { id: 'MID', xMin: 0.25, xMax: 0.65 },
    { id: 'AFT', xMin: 0.65, xMax: 0.95 },
    { id: 'TE', xMin: 0.95, xMax: Infinity },
    { id: 'TE_BASE', xMin: 0.99, xMax: 1.01 }
  ];
  const bucketAcc = bucketsDef.map(b => ({
    ...b,
    faceCount: 0,
    area: new KahanSum(),
    cdP: new KahanSum(),
    cdV: new KahanSum()
  }));

  const surfAcc = {
    UPPER: { count: 0, area: new KahanSum(), cdP: new KahanSum(), cdV: new KahanSum(), cp0W: new KahanSum(), cpLinW: new KahanSum(), hasLin: true },
    LOWER: { count: 0, area: new KahanSum(), cdP: new KahanSum(), cdV: new KahanSum(), cp0W: new KahanSum(), cpLinW: new KahanSum(), hasLin: true },
    TE_BASE: { count: 0, area: new KahanSum(), cdP: new KahanSum(), cdV: new KahanSum(), cp0W: new KahanSum(), cpLinW: new KahanSum(), hasLin: true }
  };

  const yPlusAll: number[] = [];
  const dWallAll: number[] = [];
  const ypAreaSum = new KahanSum();
  const ypUpper: number[] = [];
  const ypLower: number[] = [];
  const ypLe: number[] = [];
  const ypTe: number[] = [];

  let teUpperCp: number | null = null;
  let teUpperX = -Infinity;
  let teLowerCp: number | null = null;
  let teLowerX = -Infinity;

  for (const f of mesh.faces) {
    if (f.boundaryType !== 'WALL' && f.boundaryType !== 'WALL_NO_SLIP' && f.boundaryType !== 'WALL_MOVING') {
      continue;
    }
    if (seenIds.has(f.faceId)) {
      dupCount++;
      continue;
    }
    seenIds.add(f.faceId);
    wallFaceCount++;

    const owner = mesh.cells[f.ownerCellId];
    const nx = f.normal.x;
    const ny = f.normal.y;
    const nz = f.normal.z;
    const area = f.area;

    areaSum.add(area);
    closX.add(area * nx);
    closY.add(area * ny);
    closZ.add(area * nz);

    // Wall-normal distance d_w = max(|(c_owner - c_face) . n|, 1e-12)
    const rxW = owner.centroid.x - f.centroid.x;
    const ryW = owner.centroid.y - f.centroid.y;
    const rzW = owner.centroid.z - f.centroid.z;
    const dWall = Math.max(Math.abs(rxW * nx + ryW * ny + rzW * nz), 1e-12);
    dWallAll.push(dWall);

    // Relative velocity projected onto wall tangent plane
    const du = u[f.ownerCellId] - (f.u_bc ?? 0.0);
    const dv = v[f.ownerCellId] - (f.v_bc ?? 0.0);
    const dw = w[f.ownerCellId] - (f.w_bc ?? 0.0);
    const un = du * nx + dv * ny + dw * nz;
    const utx = du - un * nx;
    const uty = dv - un * ny;
    const utz = dw - un * nz;
    const utMag = Math.hypot(utx, uty, utz);

    let uTau = 0.0;
    let yPlus = 0.0;
    let tauWall = 0.0;
    let muEff = mu;

    if (utMag > 0.0) {
      if (wallMode === 'LAMINAR' || wallMode === 'WALL_RESOLVED_LOW_RE') {
        tauWall = mu * (utMag / dWall);
        uTau = Math.sqrt(Math.max(tauWall / rho, 0.0));
        yPlus = nu > 0 ? (uTau * dWall) / nu : 0.0;
        muEff = mu;
      } else if (wallMode === 'AUTOMATIC_ALL_YPLUS') {
        const uTauVis = Math.sqrt(Math.max((nu * utMag) / dWall, 0.0));
        const ypVis = nu > 0 ? (uTauVis * dWall) / nu : 0.0;
        let uTauLog = 0.0;
        if (nu > 0 && ypVis > 1.0) {
          let cand = Math.max(utMag * 0.05, uTauVis);
          for (let it = 0; it < 12; it++) {
            const ypIt = (cand * dWall) / nu;
            if (ypIt > 1.0) {
              const lg = Math.log(Math.max(IND_E_WALL * ypIt, 1.0 + 1e-6));
              cand = (utMag * IND_KAPPA) / Math.max(lg, 0.5);
            } else {
              cand = 0.0;
              break;
            }
          }
          const ypFinal = (cand * dWall) / nu;
          if (ypFinal > 1.0) {
            const damp = (ypFinal * ypFinal) / (ypFinal * ypFinal + 25.0);
            uTauLog = cand * damp;
          }
        }
        uTau = Math.pow(Math.pow(uTauVis, 4.0) + Math.pow(uTauLog, 4.0), 0.25);
        yPlus = nu > 0 ? (uTau * dWall) / nu : 0.0;
        tauWall = rho * uTau * uTau;
        muEff = Math.max(mu, (tauWall * dWall) / utMag);
      } else {
        const uTauLam = Math.sqrt(Math.max((nu * utMag) / dWall, 0.0));
        const ypLam = nu > 0 ? (uTauLam * dWall) / nu : 0.0;
        if (ypLam <= IND_YP_SWITCH) {
          uTau = uTauLam;
          yPlus = ypLam;
          tauWall = mu * (utMag / dWall);
          muEff = mu;
        } else {
          uTau = Math.max(utMag * 0.05, uTauLam);
          for (let it = 0; it < 12; it++) {
            const ypIt = nu > 0 ? (uTau * dWall) / nu : 0.0;
            uTau = ypIt > IND_YP_SWITCH ? (utMag * IND_KAPPA) / Math.max(Math.log(IND_E_WALL * ypIt), 0.5) : uTauLam;
          }
          yPlus = nu > 0 ? (uTau * dWall) / nu : 0.0;
          if (yPlus > IND_YP_SWITCH) {
            tauWall = rho * uTau * uTau;
            muEff = Math.max(mu, (tauWall * dWall) / utMag);
          } else {
            tauWall = mu * (utMag / dWall);
            muEff = mu;
          }
        }
      }
    }

    // Force on body exerted by fluid:
    // Pressure acts along outward normal from fluid into wall: +p * n * A
    // Viscous drag on body acts in direction of fluid tangential velocity: +(muEff * A / max(dWall, 1e-6)) * uTan
    const pWall = pressure[f.ownerCellId];
    const dfPx = pWall * nx * area;
    const dfPy = pWall * ny * area;
    const dfPz = pWall * nz * area;

    const cond = (muEff * area) / Math.max(dWall, 1e-6);
    const dfVx = cond * utx;
    const dfVy = cond * uty;
    const dfVz = cond * utz;

    fxP.add(dfPx);
    fyP.add(dfPy);
    fzP.add(dfPz);
    fxV.add(dfVx);
    fyV.add(dfVy);
    fzV.add(dfVz);

    const armX = f.centroid.x - qRefX;
    const armY = f.centroid.y - qRefY;
    mzP.add(armX * dfPy - armY * dfPx);
    mzV.add(armX * dfVy - armY * dfVx);

    const faceCdP = (dfPx * cosA + dfPy * sinA) / denom;
    const faceCdV = (dfVx * cosA + dfVy * sinA) / denom;
    const xOverC = f.centroid.x / chord;

    const cp0 = qDyn > 0 ? pWall / qDyn : 0.0;
    const nb2 = findSecondRadialNeighbor(mesh, f.ownerCellId, f);
    let cpLin = cp0;
    let hasLin = false;
    if (nb2 && nb2.distAlongNormal > 1e-12) {
      const p2 = pressure[nb2.cellId];
      const pLin = pWall - (p2 - pWall) * (dWall / nb2.distAlongNormal);
      cpLin = qDyn > 0 ? pLin / qDyn : 0.0;
      hasLin = Number.isFinite(cpLin);
    }

    const surfKey = classifyFaceSurface(f, chord);
    const sAcc = surfAcc[surfKey];
    sAcc.count++;
    sAcc.area.add(area);
    sAcc.cdP.add(faceCdP);
    sAcc.cdV.add(faceCdV);
    sAcc.cp0W.add(cp0 * area);
    if (hasLin) {
      sAcc.cpLinW.add(cpLin * area);
    } else {
      sAcc.hasLin = false;
    }

    if (surfKey === 'TE_BASE') {
      const b = bucketAcc[5];
      b.faceCount++;
      b.area.add(area);
      b.cdP.add(faceCdP);
      b.cdV.add(faceCdV);
    } else {
      for (let bi = 0; bi < 5; bi++) {
        const b = bucketAcc[bi];
        if (xOverC >= b.xMin && xOverC < b.xMax) {
          b.faceCount++;
          b.area.add(area);
          b.cdP.add(faceCdP);
          b.cdV.add(faceCdV);
          break;
        }
      }
      if (surfKey === 'UPPER' && f.centroid.x > teUpperX) {
        teUpperX = f.centroid.x;
        teUpperCp = cp0;
      } else if (surfKey === 'LOWER' && f.centroid.x > teLowerX) {
        teLowerX = f.centroid.x;
        teLowerCp = cp0;
      }
    }

    yPlusAll.push(yPlus);
    ypAreaSum.add(yPlus * area);
    if (surfKey === 'UPPER') ypUpper.push(yPlus);
    if (surfKey === 'LOWER') ypLower.push(yPlus);
    if (xOverC <= 0.05) ypLe.push(yPlus);
    if (xOverC >= 0.95) ypTe.push(yPlus);
  }

  const totalArea = areaSum.value();
  const cX = closX.value();
  const cY = closY.value();
  const cZ = closZ.value();
  const closureNormOverArea = totalArea > 0 ? Math.hypot(cX, cY, cZ) / totalArea : 0.0;

  const pFx = fxP.value();
  const pFy = fyP.value();
  const pFz = fzP.value();
  const vFx = fxV.value();
  const vFy = fyV.value();
  const vFz = fzV.value();
  const tFx = pFx + vFx;
  const tFy = pFy + vFy;
  const tFz = pFz + vFz;

  const pDrag = pFx * cosA + pFy * sinA;
  const vDrag = vFx * cosA + vFy * sinA;
  const tDrag = tFx * cosA + tFy * sinA;
  const pLift = -pFx * sinA + pFy * cosA;
  const vLift = -vFx * sinA + vFy * cosA;
  const tLift = -tFx * sinA + tFy * cosA;
  const mZP = mzP.value();
  const mZV = mzV.value();
  const mZT = mZP + mZV;

  const cdP = pDrag / denom;
  const cdV = vDrag / denom;
  const cdT = tDrag / denom;
  const clT = tLift / denom;
  const cm = mZT / Math.max(denom * chord, 1e-30);
  const cdTeBase = surfAcc.TE_BASE.cdP.value();
  const cdNonBase = cdP - cdTeBase;

  const sortedYp = [...yPlusAll].sort((a, b) => a - b);
  const meanArr = (arr: number[]): number | null =>
    arr.length > 0 ? arr.reduce((s, x) => s + x, 0) / arr.length : null;
  const sortedDw = [...dWallAll].sort((a, b) => a - b);

  const finalizeSurf = (s: typeof surfAcc.UPPER): SurfacePressureBreakdown => {
    const a = s.area.value();
    return {
      faceCount: s.count,
      areaM2: a,
      cdPressure: s.cdP.value(),
      cdViscous: s.cdV.value(),
      cpZeroGrad: a > 0 ? s.cp0W.value() / a : null,
      cpLinearExtrap: a > 0 && s.hasLin ? s.cpLinW.value() / a : null
    };
  };

  const upperBreak = finalizeSurf(surfAcc.UPPER);
  const lowerBreak = finalizeSurf(surfAcc.LOWER);
  const teBaseBreak = finalizeSurf(surfAcc.TE_BASE);

  return {
    wallFaceCount,
    duplicateWallFaceCount: dupCount,
    totalWallAreaM2: totalArea,
    surfaceClosureVector: { x: cX, y: cY, z: cZ },
    surfaceClosureNormOverArea: closureNormOverArea,
    bodyAxis: {
      pressureFxN: pFx,
      pressureFyN: pFy,
      pressureFzN: pFz,
      viscousFxN: vFx,
      viscousFyN: vFy,
      viscousFzN: vFz,
      totalFxN: tFx,
      totalFyN: tFy,
      totalFzN: tFz
    },
    windAxis: {
      pressureDragN: pDrag,
      viscousDragN: vDrag,
      totalDragN: tDrag,
      pressureLiftN: pLift,
      viscousLiftN: vLift,
      totalLiftN: tLift,
      momentZNm: mZT,
      pressureMomentZNm: mZP,
      viscousMomentZNm: mZV
    },
    coefficients: {
      clTotal: clT,
      cdTotal: cdT,
      cdPressure: cdP,
      cdViscous: cdV,
      cdTeBasePressure: cdTeBase,
      cdNonBasePressure: cdNonBase,
      teBaseShareOfCdPressure: Math.abs(cdP) > 1e-15 ? cdTeBase / cdP : 0.0,
      cmQuarterChord: cm
    },
    chordwiseBuckets: bucketAcc.map(b => ({
      id: b.id,
      xMinOverC: b.xMin,
      xMaxOverC: b.xMax,
      faceCount: b.faceCount,
      areaM2: b.area.value(),
      cdPressure: b.cdP.value(),
      cdViscous: b.cdV.value(),
      cdTotal: b.cdP.value() + b.cdV.value()
    })),
    surfaceBreakdown: {
      upper: upperBreak,
      lower: lowerBreak,
      teBase: teBaseBreak
    },
    yPlus: {
      count: sortedYp.length,
      min: sortedYp[0] ?? 0,
      median: percentileSorted(sortedYp, 0.5),
      mean: meanArr(sortedYp) ?? 0,
      areaWeightedMean: totalArea > 0 ? ypAreaSum.value() / totalArea : 0,
      p95: percentileSorted(sortedYp, 0.95),
      max: sortedYp[sortedYp.length - 1] ?? 0,
      upperMean: meanArr(ypUpper),
      lowerMean: meanArr(ypLower),
      leadingEdgeMean: meanArr(ypLe),
      trailingEdgeMean: meanArr(ypTe),
      wallDistanceMin: sortedDw[0] ?? 0,
      wallDistanceMax: sortedDw[sortedDw.length - 1] ?? 0,
      wallDistanceMean: meanArr(sortedDw) ?? 0
    },
    pressureAudit: {
      dynamicPressurePa: qDyn,
      teBaseCpZeroGrad: teBaseBreak.cpZeroGrad,
      teBaseCpLinearExtrap: teBaseBreak.cpLinearExtrap,
      teBaseCpDeltaLinearMinusZeroGrad:
        teBaseBreak.cpLinearExtrap !== null && teBaseBreak.cpZeroGrad !== null
          ? teBaseBreak.cpLinearExtrap - teBaseBreak.cpZeroGrad
          : null,
      teUpperCpZeroGrad: teUpperCp,
      teLowerCpZeroGrad: teLowerCp
    }
  };
}
