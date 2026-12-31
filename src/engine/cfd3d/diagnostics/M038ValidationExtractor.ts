/**
 * SECP Phase 4 CFD — Mission M038
 * Surface Cp(x/c), Cf(x/c), y+(x/c), Near-Wall Radial Boundary-Layer Extractor
 * & NASA TMR / Auxiliary Correlation Comparison Utilities
 */

import type { FvmFace3D, FvmMesh3D } from '../Fvm3DTypes';
import type { AirfoilCpPoint, NasaTmrCpDataset, SurfaceCpComparisonMetrics } from '../../benchmark/cfd/NasaTmrCpReferenceData';
import { compareCfdSurfaceCpAgainstReference } from '../../benchmark/cfd/NasaTmrCpReferenceData';
import type { IndependentWallMode } from './IndependentForceAudit';

export interface WallFaceSurfaceSample {
  readonly faceId: number;
  readonly ownerCellId: number;
  readonly surface: 'UPPER' | 'LOWER' | 'TE_BASE';
  readonly xOverC: number;
  readonly yOverC: number;
  readonly areaM2: number;
  readonly dWallM: number;
  readonly yPlus: number;
  readonly uTauMS: number;
  readonly uTanOverUInf: number;
  readonly cpZeroGrad: number;
  readonly cpLinearExtrap: number | null;
  readonly cpPgM030: number;
  readonly cpKtM030: number;
  readonly cfMag: number;
  readonly cfStreamwiseSigned: number;
  readonly nutOverMuCell: number;
  readonly omegaCell: number;
  readonly kCell: number;
}

export interface RadialBoundaryLayerPoint {
  readonly layerIndex: number;
  readonly cellId: number;
  readonly wallDistanceApproxM: number;
  readonly yPlusApprox: number;
  readonly uStreamwiseOverUInf: number;
  readonly uMagOverUInf: number;
  readonly kOverUInfSq: number;
  readonly omegaTimesCOverUInf: number;
  readonly nutOverMu: number;
  readonly f1: number | null;
}

export interface RadialBoundaryLayerStation {
  readonly surface: 'UPPER' | 'LOWER';
  readonly targetXc: number;
  readonly actualXc: number;
  readonly faceId: number;
  readonly uTauMS: number;
  readonly cfMag: number;
  readonly yPlusFirstCell: number;
  readonly points: readonly RadialBoundaryLayerPoint[];
}

export interface KarmanTsienCpComparisonMetrics extends SurfaceCpComparisonMetrics {
  readonly karmanTsienM03RmseCp: number;
  readonly karmanTsienM03MaxAbsDeltaCp: number;
}

export interface FlatPlateCfSanitySummary {
  readonly experimentalStatus: 'REFERENCE_DATA_UNAVAILABLE';
  readonly auxiliaryCorrelationName: string;
  readonly auxiliaryFormula: string;
  readonly strictlyNonValidationDisclaimer: string;
  readonly validSampleCount: number;
  readonly integratedCfdViscousDragCoeff: number;
  readonly schlichtingIntegratedTurbulentFlatPlateCf: number;
  readonly schoenherrTurbulentFlatPlateCf: number;
  readonly rmseLocalCfVsPrandtl058: number | null;
  readonly meanLocalRatioCfdOverPrandtl: number | null;
}

export interface M038SurfaceExtractionResult {
  readonly upper: readonly WallFaceSurfaceSample[];
  readonly lower: readonly WallFaceSurfaceSample[];
  readonly teBase: readonly WallFaceSurfaceSample[];
  readonly radialProfiles: readonly RadialBoundaryLayerStation[];
}

const KAPPA = 0.41;
const E_WALL = 9.8;
const YP_SWITCH = 11.225;

function classifyFace(face: FvmFace3D, chord: number): 'UPPER' | 'LOWER' | 'TE_BASE' {
  if (
    face.centroid.x > 0.9 * chord &&
    Math.abs(face.normal.x) > 0.7 &&
    Math.abs(face.normal.x) > Math.abs(face.normal.y)
  ) {
    return 'TE_BASE';
  }
  return face.centroid.y >= 0 ? 'UPPER' : 'LOWER';
}

function findNextRadialCell(
  mesh: FvmMesh3D,
  cellId: number,
  inX: number,
  inY: number,
  inZ: number
): { cellId: number; stepAlongNormal: number } | null {
  const cur = mesh.cells[cellId];
  let bestId = -1;
  let bestAlign = 0.5;
  let bestDist = 0;
  for (const nbId of cur.neighborCellIds) {
    const nb = mesh.cells[nbId];
    const dx = nb.centroid.x - cur.centroid.x;
    const dy = nb.centroid.y - cur.centroid.y;
    const dz = nb.centroid.z - cur.centroid.z;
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
  return bestId >= 0 ? { cellId: bestId, stepAlongNormal: bestDist } : null;
}

export function applyKarmanTsienCompressibility(cpIncomp: number, mach: number): number {
  const beta = Math.sqrt(Math.max(1.0 - mach * mach, 1e-6));
  const denom = beta + ((mach * mach) / (1.0 + beta)) * (cpIncomp * 0.5);
  return Math.abs(denom) > 1e-9 ? cpIncomp / denom : cpIncomp / beta;
}

export function extractM038SurfaceAndBoundaryLayer(params: {
  mesh: FvmMesh3D;
  pressure: ArrayLike<number>;
  u: ArrayLike<number>;
  v: ArrayLike<number>;
  w: ArrayLike<number>;
  k?: ArrayLike<number>;
  omega?: ArrayLike<number>;
  nut?: ArrayLike<number>;
  f1?: ArrayLike<number>;
  rho: number;
  mu: number;
  uInf: number;
  chord: number;
  wallMode: IndependentWallMode;
  profileStationsXc?: readonly number[];
  maxRadialLayers?: number;
}): M038SurfaceExtractionResult {
  const { mesh, pressure, u, v, w, k, omega, nut, f1, rho, mu, uInf, chord, wallMode } = params;
  const qDyn = Math.max(0.5 * rho * uInf * uInf, 1e-30);
  const nu = mu / rho;
  const betaM03 = Math.sqrt(1.0 - 0.3 * 0.3);

  const upper: WallFaceSurfaceSample[] = [];
  const lower: WallFaceSurfaceSample[] = [];
  const teBase: WallFaceSurfaceSample[] = [];

  for (const f of mesh.faces) {
    if (f.boundaryType !== 'WALL' && f.boundaryType !== 'WALL_NO_SLIP' && f.boundaryType !== 'WALL_MOVING') {
      continue;
    }
    const owner = mesh.cells[f.ownerCellId];
    const nx = f.normal.x;
    const ny = f.normal.y;
    const nz = f.normal.z;
    const rxW = owner.centroid.x - f.centroid.x;
    const ryW = owner.centroid.y - f.centroid.y;
    const rzW = owner.centroid.z - f.centroid.z;
    const dWall = Math.max(Math.abs(rxW * nx + ryW * ny + rzW * nz), 1e-12);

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
    if (utMag > 0.0) {
      if (wallMode === 'LAMINAR' || wallMode === 'WALL_RESOLVED_LOW_RE') {
        tauWall = mu * (utMag / dWall);
        uTau = Math.sqrt(Math.max(tauWall / rho, 0.0));
        yPlus = nu > 0 ? (uTau * dWall) / nu : 0.0;
      } else if (wallMode === 'AUTOMATIC_ALL_YPLUS') {
        const uTauVis = Math.sqrt(Math.max((nu * utMag) / dWall, 0.0));
        const ypVis = nu > 0 ? (uTauVis * dWall) / nu : 0.0;
        let uTauLog = 0.0;
        if (nu > 0 && ypVis > 1.0) {
          let cand = Math.max(utMag * 0.05, uTauVis);
          for (let it = 0; it < 12; it++) {
            const ypIt = (cand * dWall) / nu;
            if (ypIt > 1.0) {
              const lg = Math.log(Math.max(E_WALL * ypIt, 1.0 + 1e-6));
              cand = (utMag * KAPPA) / Math.max(lg, 0.5);
            } else {
              cand = 0.0;
              break;
            }
          }
          const ypFinal = (cand * dWall) / nu;
          if (ypFinal > 1.0) {
            uTauLog = cand * ((ypFinal * ypFinal) / (ypFinal * ypFinal + 25.0));
          }
        }
        uTau = Math.pow(Math.pow(uTauVis, 4.0) + Math.pow(uTauLog, 4.0), 0.25);
        yPlus = nu > 0 ? (uTau * dWall) / nu : 0.0;
        tauWall = rho * uTau * uTau;
      } else {
        const uTauLam = Math.sqrt(Math.max((nu * utMag) / dWall, 0.0));
        const ypLam = nu > 0 ? (uTauLam * dWall) / nu : 0.0;
        if (ypLam <= YP_SWITCH) {
          uTau = uTauLam;
          yPlus = ypLam;
          tauWall = mu * (utMag / dWall);
        } else {
          uTau = Math.max(utMag * 0.05, uTauLam);
          for (let it = 0; it < 12; it++) {
            const ypIt = nu > 0 ? (uTau * dWall) / nu : 0.0;
            uTau = ypIt > YP_SWITCH ? (utMag * KAPPA) / Math.max(Math.log(E_WALL * ypIt), 0.5) : uTauLam;
          }
          yPlus = nu > 0 ? (uTau * dWall) / nu : 0.0;
          tauWall = yPlus > YP_SWITCH ? rho * uTau * uTau : mu * (utMag / dWall);
        }
      }
    }

    const pWall = pressure[f.ownerCellId];
    const cp0 = pWall / qDyn;

    const signIntoFluid = rxW * nx + ryW * ny + rzW * nz >= 0 ? 1 : -1;
    const nb2 = findNextRadialCell(mesh, f.ownerCellId, nx * signIntoFluid, ny * signIntoFluid, nz * signIntoFluid);
    let cpLin: number | null = null;
    if (nb2 && nb2.stepAlongNormal > 1e-12) {
      const p2 = pressure[nb2.cellId];
      const pLin = pWall - (p2 - pWall) * (dWall / nb2.stepAlongNormal);
      if (Number.isFinite(pLin)) cpLin = pLin / qDyn;
    }

    const muEff = utMag > 0 ? Math.max(mu, (tauWall * dWall) / utMag) : mu;
    const cond = (muEff * f.area) / Math.max(dWall, 1e-6);
    const tauStreamwiseX = (cond * utx) / Math.max(f.area, 1e-20);
    const cfMag = tauWall / qDyn;
    const cfSigned = (tauStreamwiseX >= 0 ? 1.0 : -1.0) * cfMag;

    const surf = classifyFace(f, chord);
    const sample: WallFaceSurfaceSample = {
      faceId: f.faceId,
      ownerCellId: f.ownerCellId,
      surface: surf,
      xOverC: f.centroid.x / chord,
      yOverC: f.centroid.y / chord,
      areaM2: f.area,
      dWallM: dWall,
      yPlus,
      uTauMS: uTau,
      uTanOverUInf: utMag / Math.max(uInf, 1e-12),
      cpZeroGrad: cp0,
      cpLinearExtrap: cpLin,
      cpPgM030: cp0 / betaM03,
      cpKtM030: applyKarmanTsienCompressibility(cp0, 0.3),
      cfMag,
      cfStreamwiseSigned: cfSigned,
      nutOverMuCell: nut ? nut[f.ownerCellId] / mu : 0,
      omegaCell: omega ? omega[f.ownerCellId] : 0,
      kCell: k ? k[f.ownerCellId] : 0
    };

    if (surf === 'UPPER') upper.push(sample);
    else if (surf === 'LOWER') lower.push(sample);
    else teBase.push(sample);
  }

  upper.sort((a, b) => a.xOverC - b.xOverC);
  lower.sort((a, b) => a.xOverC - b.xOverC);
  teBase.sort((a, b) => a.yOverC - b.yOverC);

  const stations = params.profileStationsXc ?? [0.1, 0.3, 0.5, 0.7, 0.9];
  const maxLayers = params.maxRadialLayers ?? 16;
  const radialProfiles: RadialBoundaryLayerStation[] = [];

  for (const surfKey of ['UPPER', 'LOWER'] as const) {
    const arr = surfKey === 'UPPER' ? upper : lower;
    if (arr.length === 0) continue;
    for (const targetXc of stations) {
      let best = arr[0];
      let bestDiff = Math.abs(best.xOverC - targetXc);
      for (const s of arr) {
        const d = Math.abs(s.xOverC - targetXc);
        if (d < bestDiff) {
          bestDiff = d;
          best = s;
        }
      }
      const f = mesh.faces[best.faceId];
      const owner = mesh.cells[best.ownerCellId];
      const nx = f.normal.x;
      const ny = f.normal.y;
      const nz = f.normal.z;
      const signIntoFluid =
        (owner.centroid.x - f.centroid.x) * nx +
        (owner.centroid.y - f.centroid.y) * ny +
        (owner.centroid.z - f.centroid.z) * nz >= 0 ? 1 : -1;
      const inX = nx * signIntoFluid;
      const inY = ny * signIntoFluid;
      const inZ = nz * signIntoFluid;

      const pts: RadialBoundaryLayerPoint[] = [];
      let curCellId: number | null = best.ownerCellId;
      let cumDist = best.dWallM;
      for (let layer = 1; layer <= maxLayers && curCellId !== null; layer++) {
        const ux = u[curCellId];
        const vy = v[curCellId];
        const wz = w[curCellId];
        const un = ux * inX + vy * inY + wz * inZ;
        const tx = ux - un * inX;
        const ty = vy - un * inY;
        const tz = wz - un * inZ;
        const uMag = Math.hypot(ux, vy, wz);
        const uTanMag = Math.hypot(tx, ty, tz) * (tx >= 0 ? 1 : -1);
        pts.push({
          layerIndex: layer,
          cellId: curCellId,
          wallDistanceApproxM: cumDist,
          yPlusApprox: nu > 0 ? (best.uTauMS * cumDist) / nu : 0,
          uStreamwiseOverUInf: uTanMag / Math.max(uInf, 1e-12),
          uMagOverUInf: uMag / Math.max(uInf, 1e-12),
          kOverUInfSq: k ? k[curCellId] / (uInf * uInf) : 0,
          omegaTimesCOverUInf: omega ? (omega[curCellId] * chord) / Math.max(uInf, 1e-12) : 0,
          nutOverMu: nut ? nut[curCellId] / mu : 0,
          f1: f1 ? f1[curCellId] : null
        });
        const next = findNextRadialCell(mesh, curCellId, inX, inY, inZ);
        if (!next) break;
        cumDist += next.stepAlongNormal;
        curCellId = next.cellId;
      }

      radialProfiles.push({
        surface: surfKey,
        targetXc,
        actualXc: best.xOverC,
        faceId: best.faceId,
        uTauMS: best.uTauMS,
        cfMag: best.cfMag,
        yPlusFirstCell: best.yPlus,
        points: pts
      });
    }
  }

  return { upper, lower, teBase, radialProfiles };
}

function interpCp(sorted: readonly AirfoilCpPoint[], xc: number): number {
  if (sorted.length === 0) return Number.NaN;
  if (xc <= sorted[0].xc) return sorted[0].cp;
  if (xc >= sorted[sorted.length - 1].xc) return sorted[sorted.length - 1].cp;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (xc >= a.xc && xc <= b.xc) {
      const den = b.xc - a.xc;
      const t = den > 1e-15 ? (xc - a.xc) / den : 0;
      return a.cp + t * (b.cp - a.cp);
    }
  }
  return sorted[sorted.length - 1].cp;
}

export function compareExtractedCpVsTmrDataset(
  extracted: M038SurfaceExtractionResult,
  dataset: NasaTmrCpDataset,
  useLinearExtrap = false
): {
  upper: KarmanTsienCpComparisonMetrics;
  lower: KarmanTsienCpComparisonMetrics | null;
} {
  const toPts = (arr: readonly WallFaceSurfaceSample[]): AirfoilCpPoint[] =>
    arr.map(s => ({
      xc: s.xOverC,
      cp: useLinearExtrap && s.cpLinearExtrap !== null ? s.cpLinearExtrap : s.cpZeroGrad
    }));

  const evalSurface = (cfdPts: AirfoilCpPoint[], expPts: readonly AirfoilCpPoint[]): KarmanTsienCpComparisonMetrics => {
    const base = compareCfdSurfaceCpAgainstReference(cfdPts, expPts);
    const sortedCfd = [...cfdPts].sort((a, b) => a.xc - b.xc);
    let ktSq = 0;
    let ktMax = 0;
    for (const exp of expPts) {
      const cp0 = interpCp(sortedCfd, exp.xc);
      const cpKt = applyKarmanTsienCompressibility(cp0, dataset.machNumber ?? 0.3);
      const err = cpKt - exp.cp;
      ktSq += err * err;
      if (Math.abs(err) > ktMax) ktMax = Math.abs(err);
    }
    return {
      ...base,
      karmanTsienM03RmseCp: Math.sqrt(ktSq / Math.max(expPts.length, 1)),
      karmanTsienM03MaxAbsDeltaCp: ktMax
    };
  };

  const upper = evalSurface(toPts(extracted.upper), dataset.upperSurface);
  const lower =
    dataset.lowerSurface.length > 0
      ? evalSurface(toPts(extracted.lower), dataset.lowerSurface)
      : null;

  return { upper, lower };
}

export function summarizeFlatPlateCfSanity(
  extracted: M038SurfaceExtractionResult,
  cdViscousCfd: number,
  reChord: number
): FlatPlateCfSanitySummary {
  const samples = [...extracted.upper, ...extracted.lower].filter(s => s.xOverC >= 0.08 && s.xOverC <= 0.92);
  let sumSq = 0;
  let ratioSum = 0;
  for (const s of samples) {
    const rex = Math.max(reChord * s.xOverC, 1e4);
    const cfPrandtl = 0.058 * Math.pow(rex, -0.2);
    const diff = s.cfMag - cfPrandtl;
    sumSq += diff * diff;
    ratioSum += s.cfMag / cfPrandtl;
  }
  const schlichtingBothSides = 2.0 * (0.455 / Math.pow(Math.log10(reChord), 2.58));
  const prandtlBothSides = 2.0 * (0.074 * Math.pow(reChord, -0.2) - 1740.0 / reChord);

  return {
    experimentalStatus: 'REFERENCE_DATA_UNAVAILABLE',
    auxiliaryCorrelationName: 'Prandtl-Schlichting & Schoenherr/Schlichting turbulent flat-plate correlations (both sides, scaled by c)',
    auxiliaryFormula: 'Local: Cf(x) = 0.058 * Re_x^(-0.2); Integral (2 sides): 2 * 0.455 / (log10(Re))^2.58',
    strictlyNonValidationDisclaimer: 'AUXILIARY_PHYSICAL_SANITY_INDICATOR_ONLY — NOT experimental NACA0012 validation data.',
    validSampleCount: samples.length,
    integratedCfdViscousDragCoeff: cdViscousCfd,
    schlichtingIntegratedTurbulentFlatPlateCf: schlichtingBothSides,
    schoenherrTurbulentFlatPlateCf: prandtlBothSides,
    rmseLocalCfVsPrandtl058: samples.length > 0 ? Math.sqrt(sumSq / samples.length) : null,
    meanLocalRatioCfdOverPrandtl: samples.length > 0 ? ratioSum / samples.length : null
  };
}
