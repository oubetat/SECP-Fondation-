/**
 * SECP Industrial OS v2 — Unified RANS & Laminar Wall Shear Formulator
 * SECP-PHASE4-SST-WALL-SHEAR-COUPLING-AND-CONSERVATION-CONSISTENCY-001
 *
 * Provides ONE canonical wall-face shear stress & effective wall viscosity law
 * shared identically across:
 *   1. Fvm3DNavierStokesSolver momentum predictor & Gauss-Seidel sweeps
 *   2. Fvm3DNavierStokesSolver post-correction momentum residual audit
 *   3. In-loop force stability monitor & aerodynamic ForcesEvidence3D
 *   4. ConservationEnforcementEngine momentum & TKE wall-diffusion audits
 *
 * Eliminates the dual-source contradiction between bulk (mu + nut_c) momentum
 * traction and decoupled post-processed log-law wall shear.
 */

import {
  BoundaryType3D,
  FvmFace3D,
  FvmMesh3D,
  Vector3D,
  WallFaceCompatibilityLedger3D,
  WallFaceCompatibilityLedgerEntry3D,
  WallTreatmentEvidence3D
} from '../../Fvm3DTypes';

export type WallTreatmentMode =
  | 'LAMINAR'
  | 'LOG_LAW_WALL_FUNCTIONS'
  | 'WALL_RESOLVED_LOW_RE'
  | 'AUTOMATIC_ALL_YPLUS';

export type WallYPlusRegime =
  | 'VISCOUS_SUBLAYER'
  | 'TRANSITIONAL_BUFFER'
  | 'LOG_LAW_LAYER'
  | 'EXCESSIVE_YPLUS';

export type WallShearSourceId =
  | 'UNIFIED_LOG_LAW_WALL_FUNCTION'
  | 'UNIFIED_AUTOMATIC_ALL_YPLUS_BLENDED'
  | 'UNIFIED_MOLECULAR_SUBLAYER_LOW_RE'
  | 'UNIFIED_LAMINAR_NO_SLIP';

export interface UnifiedWallFaceShearResult {
  readonly faceId: number;
  readonly ownerCellId: number;
  readonly area: number;
  readonly dWall: number;
  readonly uTanMag: number;
  readonly uTau: number;
  readonly yPlus: number;
  readonly tauWallPa: number;
  readonly muWallPaS: number;
  readonly diffusionConductance: number;
  readonly forceOnFluidN: Vector3D;
  readonly forceOnBodyN: Vector3D;
  readonly regime: WallYPlusRegime;
  readonly compatible: boolean;
}

export interface UnifiedMeshWallAudit {
  readonly mode: WallTreatmentMode;
  readonly wallShearSource: WallShearSourceId;
  readonly wallFaceCount: number;
  readonly totalWallAreaM2: number;
  readonly forceOnFluidN: Vector3D;
  readonly forceOnBodyN: Vector3D;
  readonly yPlus: {
    readonly min: number;
    readonly max: number;
    readonly mean: number;
    readonly areaWeightedMean: number;
    readonly p95: number;
    readonly wallDistanceMin: number;
    readonly wallDistanceMax: number;
  };
  readonly regimeCounts: {
    readonly viscousSublayer: number;
    readonly transitionalBuffer: number;
    readonly logLawLayer: number;
    readonly excessiveYPlus: number;
  };
  readonly dominantRegime: WallYPlusRegime;
  readonly compatibleWallFaces: number;
  readonly incompatibleWallFaces: number;
  readonly wallTreatmentEvidence: WallTreatmentEvidence3D;
  readonly faces: UnifiedWallFaceShearResult[];
}

export interface DeanApplicabilityAudit {
  readonly correlation: 'DEAN_1978_2D_CHANNEL';
  readonly formula: 'Cf = 0.073 * Re_H^(-0.25)';
  readonly channelHeightM: number;
  readonly channelLengthM: number;
  readonly channelWidthM: number;
  readonly hydraulicDiameterM: number;
  readonly lengthToHeightRatio: number;
  readonly widthToHeightRatio: number;
  readonly hasSpanwiseSymmetryBC: boolean;
  readonly reynoldsBulkH: number;
  readonly reynoldsDh: number;
  readonly deanReferenceCf: number;
  readonly deanDarcyF: number;
  readonly deanUcOverUb: number;
  readonly measuredGlobalCf: number;
  readonly measuredExitCf: number;
  readonly measuredGlobalDarcyF: number;
  readonly measuredExitDarcyF: number;
  readonly measuredUcOverUb?: number;
  readonly tauParityRelErr?: number;
  readonly globalRelativeErrorPercent: number;
  readonly exitRelativeErrorPercent: number;
  readonly checks: {
    readonly reynoldsInValidRange: boolean;
    readonly aspectRatioOrSymmetry2DValid: boolean;
    readonly hydrodynamicallyDevelopedLength: boolean;
    readonly wallTreatmentCompatible: boolean;
    readonly hydrodynamicEquilibriumVerified: boolean;
  };
  readonly flowDevelopmentClassification: 'FULLY_DEVELOPED' | 'DEVELOPING_ENTRANCE_FLOW';
  readonly eligibleForDeanBenchmarkPass: boolean;
  readonly reasons: string[];
}

export interface DeanApplicabilityOptions {
  readonly dpdxExitPaM?: number;
  readonly uCenterExitMS?: number;
  readonly maxTauParityRelErr?: number;
}

export const KAPPA = 0.41;
export const E_WALL = 9.8;
const Y_PLUS_SUBLAYER_LOG_SWITCH = 11.225;
const VALID_WALL_MODES: ReadonlySet<string> = new Set<WallTreatmentMode>([
  'LAMINAR',
  'LOG_LAW_WALL_FUNCTIONS',
  'WALL_RESOLVED_LOW_RE',
  'AUTOMATIC_ALL_YPLUS'
]);

export function assertValidWallTreatmentMode(mode: string): WallTreatmentMode {
  if (typeof mode !== 'string' || !VALID_WALL_MODES.has(mode)) {
    throw new Error(
      `[INVALID_WALL_TREATMENT_MODE] Unsupported wall treatment mode "${String(mode)}". Expected LAMINAR, LOG_LAW_WALL_FUNCTIONS, WALL_RESOLVED_LOW_RE, or AUTOMATIC_ALL_YPLUS.`
    );
  }
  return mode as WallTreatmentMode;
}

export function isWallBoundaryType(boundaryType?: BoundaryType3D): boolean {
  return (
    boundaryType === 'WALL' ||
    boundaryType === 'WALL_NO_SLIP' ||
    boundaryType === 'WALL_MOVING'
  );
}

export function resolveEffectiveWallTreatmentMode(
  turbulenceScheme: 'LAMINAR' | 'K_EPSILON' | 'SST_K_OMEGA' | 'GAMMA_RETHETA_SST',
  useTurbulenceModel: boolean,
  requestedWallTreatment?: 'LOG_LAW_WALL_FUNCTIONS' | 'WALL_RESOLVED_LOW_RE' | 'AUTOMATIC_ALL_YPLUS'
): WallTreatmentMode {
  if (requestedWallTreatment !== undefined) {
    assertValidWallTreatmentMode(requestedWallTreatment);
  }
  if (!useTurbulenceModel || turbulenceScheme === 'LAMINAR') {
    return 'LAMINAR';
  }
  return requestedWallTreatment ?? 'LOG_LAW_WALL_FUNCTIONS';
}

export function getWallShearSourceId(mode: WallTreatmentMode): WallShearSourceId {
  if (mode === 'LAMINAR') return 'UNIFIED_LAMINAR_NO_SLIP';
  if (mode === 'WALL_RESOLVED_LOW_RE') return 'UNIFIED_MOLECULAR_SUBLAYER_LOW_RE';
  if (mode === 'AUTOMATIC_ALL_YPLUS') return 'UNIFIED_AUTOMATIC_ALL_YPLUS_BLENDED';
  return 'UNIFIED_LOG_LAW_WALL_FUNCTION';
}

export function classifyYPlusRegime(yPlus: number): WallYPlusRegime {
  if (!Number.isFinite(yPlus) || yPlus <= 5.0) return 'VISCOUS_SUBLAYER';
  if (yPlus < 30.0) return 'TRANSITIONAL_BUFFER';
  if (yPlus <= 300.0) return 'LOG_LAW_LAYER';
  return 'EXCESSIVE_YPLUS';
}

export function isYPlusCompatibleWithMode(mode: WallTreatmentMode, yPlus: number): boolean {
  if (!Number.isFinite(yPlus) || yPlus < 0) return false;
  if (mode === 'LAMINAR') return true;
  if (mode === 'WALL_RESOLVED_LOW_RE') return yPlus <= 5.0;
  if (mode === 'AUTOMATIC_ALL_YPLUS') return yPlus <= 300.0;
  return yPlus >= 30.0 && yPlus <= 300.0;
}

export function computeNormalWallDistance(
  cellCentroid: Vector3D,
  faceCentroid: Vector3D,
  faceNormal: Vector3D
): number {
  if (
    !cellCentroid || !faceCentroid || !faceNormal ||
    !Number.isFinite(cellCentroid.x) || !Number.isFinite(cellCentroid.y) || !Number.isFinite(cellCentroid.z) ||
    !Number.isFinite(faceCentroid.x) || !Number.isFinite(faceCentroid.y) || !Number.isFinite(faceCentroid.z) ||
    !Number.isFinite(faceNormal.x) || !Number.isFinite(faceNormal.y) || !Number.isFinite(faceNormal.z)
  ) {
    throw new Error('[INVALID_WALL_DISTANCE] Non-finite or missing cell/face centroid or normal.');
  }
  const normLen = Math.hypot(faceNormal.x, faceNormal.y, faceNormal.z);
  if (!Number.isFinite(normLen) || normLen <= 1e-12) {
    throw new Error(`[INVALID_WALL_NORMAL] Degenerate or zero-length face normal (|n|=${normLen}).`);
  }
  const dx = faceCentroid.x - cellCentroid.x;
  const dy = faceCentroid.y - cellCentroid.y;
  const dz = faceCentroid.z - cellCentroid.z;
  const dProj = Math.abs(dx * faceNormal.x + dy * faceNormal.y + dz * faceNormal.z);
  if (dProj >= 1e-10 && Number.isFinite(dProj)) {
    return dProj;
  }
  const euclid = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(euclid) || euclid <= 0) {
    throw new Error(`[INVALID_WALL_DISTANCE] Zero or invalid wall distance (${euclid}).`);
  }
  return euclid;
}

/**
 * Evaluates unified physical shear and wall-equivalent viscosity on a single wall face.
 *
 * Algebraic consistency identity:
 *   D_f = muWall * area / dWall
 *   forceOnFluidN = D_f * (u_wall - u_cell)
 *   forceOnBodyN  = D_f * (u_cell - u_wall) = -forceOnFluidN
 *
 * For LOG_LAW_WALL_FUNCTIONS when y+ > 11.225:
 *   muWall = (rho * u_tau^2 * dWall) / u_tan
 *          = mu * (y+ * kappa) / ln(E * y+)
 * ensuring muWall * (u_tan / dWall) === rho * u_tau^2 identically.
 *
 * For WALL_RESOLVED_LOW_RE and LAMINAR:
 *   nu_t|_wall = 0  ==>  muWall = mu.
 */
export function evaluateUnifiedWallFace(
  face: FvmFace3D,
  cellCentroid: Vector3D,
  uCell: number,
  vCell: number,
  wCell: number,
  rho: number,
  mu: number,
  mode: WallTreatmentMode
): UnifiedWallFaceShearResult {
  const validatedMode = assertValidWallTreatmentMode(mode);
  if (face.boundaryType === 'WALL_SLIP' || face.boundaryType === 'SYMMETRY') {
    throw new Error(
      `[CONFLICTING_WALL_BC] Face ${face.faceId} has non-viscous boundaryType "${face.boundaryType}" and cannot be evaluated as a viscous wall.`
    );
  }
  if (!Number.isFinite(rho) || rho <= 0 || !Number.isFinite(mu) || mu < 0) {
    throw new Error(`[INVALID_MATERIAL_PROPERTIES] rho must be > 0 and mu >= 0 (got rho=${rho}, mu=${mu}).`);
  }
  const dWall = computeNormalWallDistance(cellCentroid, face.centroid, face.normal);
  const normLen = Math.hypot(face.normal.x, face.normal.y, face.normal.z);
  if (!Number.isFinite(normLen) || normLen <= 1e-12) {
    throw new Error(
      `[INVALID_WALL_NORMAL] Degenerate or zero-length face normal on face ${face.faceId}: n=(${face.normal.x}, ${face.normal.y}, ${face.normal.z}).`
    );
  }
  if (Math.abs(normLen - 1.0) > 1e-2) {
    throw new Error(
      `[INVALID_WALL_NORMAL] Non-unit face normal on face ${face.faceId}: |n|=${normLen} (expected unit vector).`
    );
  }
  const uWall = face.u_bc ?? 0.0;
  const vWall = face.v_bc ?? 0.0;
  const wWall = face.w_bc ?? 0.0;

  if (!Number.isFinite(uWall) || !Number.isFinite(vWall) || !Number.isFinite(wWall)) {
    throw new Error(
      `[NON_FINITE_WALL_SHEAR] Non-finite wall boundary velocity on face ${face.faceId}: u_bc=(${uWall}, ${vWall}, ${wWall}).`
    );
  }

  const du = uCell - uWall;
  const dv = vCell - vWall;
  const dw = wCell - wWall;

  // Tangential relative velocity perpendicular to face normal
  if (!Number.isFinite(uCell) || !Number.isFinite(vCell) || !Number.isFinite(wCell)) {
    throw new Error(
      `[NON_FINITE_WALL_SHEAR] Non-finite cell velocity on face ${face.faceId}: u=(${uCell}, ${vCell}, ${wCell}).`
    );
  }
  const un = du * face.normal.x + dv * face.normal.y + dw * face.normal.z;
  const uTanX = du - un * face.normal.x;
  const uTanY = dv - un * face.normal.y;
  const uTanZ = dw - un * face.normal.z;
  const uTanMag = Math.hypot(uTanX, uTanY, uTanZ);
  if (!Number.isFinite(uTanMag)) {
    throw new Error(`[NON_FINITE_WALL_SHEAR] Non-finite tangential velocity magnitude on face ${face.faceId}.`);
  }

  const safeRho = rho;
  const safeMu = mu;
  const nu = safeMu / safeRho;

  let uTau = 0.0;
  let yPlus = 0.0;
  let tauWallPa = 0.0;
  let muWallPaS = safeMu;

  if (uTanMag > 0.0) {
    if (validatedMode === 'LAMINAR' || validatedMode === 'WALL_RESOLVED_LOW_RE') {
      // No-slip molecular viscous sublayer / laminar wall law: nut|_wall = 0
      tauWallPa = safeMu * (uTanMag / dWall);
      uTau = Math.sqrt(Math.max(tauWallPa / safeRho, 0.0));
      yPlus = nu > 0 ? (uTau * dWall) / nu : 0.0;
      muWallPaS = safeMu;
    } else if (validatedMode === 'AUTOMATIC_ALL_YPLUS') {
      // Menter (2003) / Ansys CFX style smooth C^inf automatic all-y+ blended wall law:
      //   u_tau_vis = sqrt(nu * u_tan / d_w)
      //   u_tau_log = kappa * u_tan / ln(E * y+_log)   (only active where log > 1)
      //   u_tau     = (u_tau_vis^4 + u_tau_log^4)^(1/4)
      // Smoothly recovers viscous sublayer as y+ -> 0 (TE/stagnation) and equilibrium
      // log-law as y+ -> 30..300 without a hard switch at y+ = 11.225.
      const uTauVis = Math.sqrt(Math.max((nu * uTanMag) / dWall, 0.0));
      const ypVis = nu > 0 ? (uTauVis * dWall) / nu : 0.0;
      let uTauLog = 0.0;
      if (nu > 0 && ypVis > 1.0) {
        let candidate = Math.max(uTanMag * 0.05, uTauVis);
        for (let it = 0; it < 12; it++) {
          const ypIter = (candidate * dWall) / nu;
          if (ypIter > 1.0) {
            const logArg = Math.log(Math.max(E_WALL * ypIter, 1.0 + 1e-6));
            candidate = (uTanMag * KAPPA) / Math.max(logArg, 0.5);
          } else {
            candidate = 0.0;
            break;
          }
        }
        const ypLogFinal = (candidate * dWall) / nu;
        // Smooth damping suppresses the unphysical log branch inside the deep sublayer (y+ < 5)
        if (ypLogFinal > 1.0) {
          const blendSuppress = ypLogFinal * ypLogFinal / (ypLogFinal * ypLogFinal + 25.0);
          uTauLog = candidate * blendSuppress;
        }
      }
      uTau = Math.pow(
        Math.pow(uTauVis, 4.0) + Math.pow(uTauLog, 4.0),
        0.25
      );
      yPlus = nu > 0 ? (uTau * dWall) / nu : 0.0;
      tauWallPa = safeRho * uTau * uTau;
      muWallPaS = Math.max(safeMu, (tauWallPa * dWall) / uTanMag);
    } else {
      // Continuous equilibrium log-law wall function with exact linear sublayer branch for y+ <= 11.225
      const uTauLam = Math.sqrt(Math.max((nu * uTanMag) / dWall, 0.0));
      const ypLam = nu > 0 ? (uTauLam * dWall) / nu : 0.0;
      if (ypLam <= Y_PLUS_SUBLAYER_LOG_SWITCH) {
        uTau = uTauLam;
        yPlus = ypLam;
        tauWallPa = safeMu * (uTanMag / dWall);
        muWallPaS = safeMu;
      } else {
        uTau = Math.max(uTanMag * 0.05, uTauLam);
        for (let it = 0; it < 12; it++) {
          const ypIter = nu > 0 ? (uTau * dWall) / nu : 0.0;
          if (ypIter > Y_PLUS_SUBLAYER_LOG_SWITCH) {
            uTau = (uTanMag * KAPPA) / Math.max(Math.log(E_WALL * ypIter), 0.5);
          } else {
            uTau = uTauLam;
          }
        }
        yPlus = nu > 0 ? (uTau * dWall) / nu : 0.0;
        if (yPlus > Y_PLUS_SUBLAYER_LOG_SWITCH) {
          tauWallPa = safeRho * uTau * uTau;
          muWallPaS = Math.max(safeMu, (tauWallPa * dWall) / uTanMag);
        } else {
          tauWallPa = safeMu * (uTanMag / dWall);
          muWallPaS = safeMu;
        }
      }
    }
  }

  if (
    !Number.isFinite(tauWallPa) ||
    !Number.isFinite(uTau) ||
    !Number.isFinite(yPlus) ||
    !Number.isFinite(muWallPaS) ||
    tauWallPa < 0 ||
    uTau < 0 ||
    yPlus < 0
  ) {
    throw new Error(
      `[NON_FINITE_WALL_SHEAR] Invalid wall shear result on face ${face.faceId}: tauWall=${tauWallPa}, uTau=${uTau}, yPlus=${yPlus}, muWall=${muWallPaS}`
    );
  }

  const diffusionConductance = (muWallPaS * face.area) / Math.max(dWall, 1e-6);
  // Mission 016 Phase B repair: project relative velocity strictly onto local wall-tangent plane
  // so any spurious wall-normal velocity component (u_rel . n) cannot generate viscous wall traction.
  const forceFluidX = -diffusionConductance * uTanX;
  const forceFluidY = -diffusionConductance * uTanY;
  const forceFluidZ = -diffusionConductance * uTanZ;

  const regime = classifyYPlusRegime(yPlus);
  const compatible = isYPlusCompatibleWithMode(validatedMode, yPlus);

  return {
    faceId: face.faceId,
    ownerCellId: face.ownerCellId,
    area: face.area,
    dWall,
    uTanMag,
    uTau,
    yPlus,
    tauWallPa,
    muWallPaS,
    diffusionConductance,
    forceOnFluidN: { x: forceFluidX, y: forceFluidY, z: forceFluidZ },
    forceOnBodyN: { x: -forceFluidX, y: -forceFluidY, z: -forceFluidZ },
    regime,
    compatible
  };
}

/**
 * Returns the consistent wall-face velocity for Gauss-Green cell-center velocity gradients:
 * - LAMINAR / WALL_RESOLVED_LOW_RE / viscous sublayer (y+ <= 11.225): actual no-slip/moving u_bc.
 * - LOG_LAW_WALL_FUNCTIONS (y+ > 11.225): extrapolates tangential face velocity using the
 *   equilibrium log-law slope du_tan/dn = u_tau / (kappa * d_w) so Gauss-Green strain rate
 *   does not blow up as O(1/dy) across an unresolved sublayer.
 */
export function getWallFaceVelocityForGradient(
  face: FvmFace3D,
  cellCentroid: Vector3D,
  uCell: number,
  vCell: number,
  wCell: number,
  rho: number,
  mu: number,
  mode: WallTreatmentMode
): Vector3D {
  const uWall = face.u_bc ?? 0.0;
  const vWall = face.v_bc ?? 0.0;
  const wWall = face.w_bc ?? 0.0;
  if (mode !== 'LOG_LAW_WALL_FUNCTIONS' && mode !== 'AUTOMATIC_ALL_YPLUS') {
    return { x: uWall, y: vWall, z: wWall };
  }
  const ws = evaluateUnifiedWallFace(face, cellCentroid, uCell, vCell, wCell, rho, mu, mode);
  if (ws.uTanMag <= 1e-12 || (mode === 'LOG_LAW_WALL_FUNCTIONS' && ws.yPlus <= Y_PLUS_SUBLAYER_LOG_SWITCH)) {
    return { x: uWall, y: vWall, z: wWall };
  }
  const du = uCell - uWall;
  const dv = vCell - vWall;
  const dw = wCell - wWall;
  const un = du * face.normal.x + dv * face.normal.y + dw * face.normal.z;
  const tx = (du - un * face.normal.x) / ws.uTanMag;
  const ty = (dv - un * face.normal.y) / ws.uTanMag;
  const tz = (dw - un * face.normal.z) / ws.uTanMag;
  // DEF-SST-04 remediation: on a uniform wall-normal FVM grid (y1 = d_w, y_f = 2 d_w, y2 = 3 d_w),
  // exact continuous log-law u(y) = u1 + (u_tau/kappa)*ln(y/d_w) gives u_12 = u1 + (u_tau/(2*kappa))*ln(3).
  // Setting duLog = (2 - 0.5*ln(3)) * (u_tau/kappa) makes the Gauss-Green cell-center gradient
  // (u_12 - u_wall_grad) / (2*d_w) === u_tau / (kappa * d_w) identically (0% gradient bias).
  const duLogRaw = Math.min((2.0 - 0.5 * Math.log(3.0)) * (ws.uTau / KAPPA), ws.uTanMag);
  const wLog =
    mode === 'AUTOMATIC_ALL_YPLUS'
      ? Math.pow(ws.yPlus, 4.0) / (Math.pow(ws.yPlus, 4.0) + Math.pow(Y_PLUS_SUBLAYER_LOG_SWITCH, 4.0))
      : 1.0;
  // Blend extrapolated wall-face tangential speed between exact no-slip (wLog=0 as y+->0)
  // and equilibrium log-law slope offset (wLog=1 as y+>>11.225).
  const uGradMag = wLog * Math.max(0.0, ws.uTanMag - duLogRaw);
  return {
    x: uWall + uGradMag * tx,
    y: vWall + uGradMag * ty,
    z: wWall + uGradMag * tz
  };
}

/**
 * Evaluates all wall faces of a mesh using UnifiedWallShear and produces
 * complete compatibility, y+, force parity, and WallTreatmentEvidence3D.
 */
export function evaluateMeshWallShearAndAudit(
  mesh: FvmMesh3D,
  u: readonly number[],
  v: readonly number[],
  w: readonly number[],
  rho: number,
  mu: number,
  mode: WallTreatmentMode
): UnifiedMeshWallAudit {
  const faces: UnifiedWallFaceShearResult[] = [];
  const yPlusValues: number[] = [];
  const wallDistances: number[] = [];

  let fxBody = 0.0, fyBody = 0.0, fzBody = 0.0;
  let totalWallAreaM2 = 0.0;
  let areaWeightedYPlusSum = 0.0;
  let viscousSublayer = 0;
  let transitionalBuffer = 0;
  let logLawLayer = 0;
  let excessiveYPlus = 0;
  let compatibleWallFaces = 0;
  let incompatibleWallFaces = 0;

  for (const face of mesh.faces) {
    if (!isWallBoundaryType(face.boundaryType)) continue;
    const owner = face.ownerCellId;
    if (owner < 0 || owner >= mesh.cells.length) continue;

    const res = evaluateUnifiedWallFace(
      face,
      mesh.cells[owner].centroid,
      u[owner] ?? 0,
      v[owner] ?? 0,
      w[owner] ?? 0,
      rho,
      mu,
      mode
    );

    faces.push(res);
    yPlusValues.push(res.yPlus);
    wallDistances.push(res.dWall);
    areaWeightedYPlusSum += res.yPlus * res.area;
    totalWallAreaM2 += res.area;
    fxBody += res.forceOnBodyN.x;
    fyBody += res.forceOnBodyN.y;
    fzBody += res.forceOnBodyN.z;

    if (res.regime === 'VISCOUS_SUBLAYER') viscousSublayer++;
    else if (res.regime === 'TRANSITIONAL_BUFFER') transitionalBuffer++;
    else if (res.regime === 'LOG_LAW_LAYER') logLawLayer++;
    else excessiveYPlus++;

    if (res.compatible) compatibleWallFaces++;
    else incompatibleWallFaces++;
  }

  const sortedYPlus = [...yPlusValues].sort((a, b) => a - b);
  const wallFaceCount = faces.length;
  const yPlusMin = wallFaceCount > 0 ? sortedYPlus[0] : 0.0;
  const yPlusMax = wallFaceCount > 0 ? sortedYPlus[wallFaceCount - 1] : 0.0;
  const yPlusMean = wallFaceCount > 0 ? yPlusValues.reduce((s, val) => s + val, 0) / wallFaceCount : 0.0;
  const areaWeightedMean = totalWallAreaM2 > 0 ? areaWeightedYPlusSum / totalWallAreaM2 : yPlusMean;
  const p95Idx = Math.min(Math.floor(0.95 * wallFaceCount), Math.max(0, wallFaceCount - 1));
  const yPlusP95 = wallFaceCount > 0 ? sortedYPlus[p95Idx] : 0.0;
  const wallDistanceMin = wallDistances.length > 0 ? Math.min(...wallDistances) : 0.0;
  const wallDistanceMax = wallDistances.length > 0 ? Math.max(...wallDistances) : 0.0;

  let dominantRegime: WallYPlusRegime = 'VISCOUS_SUBLAYER';
  let maxRegimeCount = -1;
  const regimePairs: [WallYPlusRegime, number][] = [
    ['VISCOUS_SUBLAYER', viscousSublayer],
    ['TRANSITIONAL_BUFFER', transitionalBuffer],
    ['LOG_LAW_LAYER', logLawLayer],
    ['EXCESSIVE_YPLUS', excessiveYPlus]
  ];
  for (const [r, cnt] of regimePairs) {
    if (cnt > maxRegimeCount) {
      maxRegimeCount = cnt;
      dominantRegime = r;
    }
  }

  const wallShearSource = getWallShearSourceId(mode);

  let compatible = false;
  let explanation = '';
  const reportedMode: WallTreatmentEvidence3D['wallTreatment'] =
    mode === 'WALL_RESOLVED_LOW_RE'
      ? 'WALL_RESOLVED_LOW_RE'
      : mode === 'AUTOMATIC_ALL_YPLUS'
        ? 'AUTOMATIC_ALL_YPLUS'
        : 'LOG_LAW_WALL_FUNCTIONS';

  if (mode === 'LAMINAR') {
    compatible = wallFaceCount > 0;
    explanation = wallFaceCount > 0
      ? `Laminar molecular wall shear (mu * dU/dn, nut=0) applied identically across momentum predictor, conservation audit, and post-processing over ${wallFaceCount} wall faces.`
      : 'No wall faces found for laminar wall-shear audit.';
  } else if (mode === 'WALL_RESOLVED_LOW_RE') {
    compatible = wallFaceCount > 0 && yPlusMax <= 5.0 && incompatibleWallFaces === 0;
    explanation = compatible
      ? `Wall-resolved Low-Re treatment (nut|_wall = 0, molecular mu shear) satisfied: max y+ = ${yPlusMax.toFixed(2)} <= 5.0 across all ${wallFaceCount} wall faces.`
      : `INCOMPATIBLE_WALL_TREATMENT (FAIL-CLOSED): WALL_RESOLVED_LOW_RE requires viscous sublayer resolution y+ <= 5.0 (ideal y+ <= 1), but measured y+ ranges [${yPlusMin.toFixed(2)}, ${yPlusMax.toFixed(2)}] (mean ${yPlusMean.toFixed(2)}, ${incompatibleWallFaces}/${wallFaceCount} incompatible faces).`;
  } else if (mode === 'AUTOMATIC_ALL_YPLUS') {
    compatible = wallFaceCount > 0 && yPlusMax <= 300.0 && incompatibleWallFaces === 0;
    explanation = compatible
      ? `Automatic all-y+ blended wall treatment (Menter 4th-order u_tau blend across sublayer/buffer/log-law) satisfied: measured y+ in [${yPlusMin.toFixed(2)}, ${yPlusMax.toFixed(2)}] (mean ${yPlusMean.toFixed(2)}) lies inside [0, 300] across all ${wallFaceCount} wall faces (${viscousSublayer} sublayer, ${transitionalBuffer} buffer, ${logLawLayer} log-law).`
      : `INCOMPATIBLE_WALL_TREATMENT (FAIL-CLOSED): AUTOMATIC_ALL_YPLUS requires y+ <= 300.0 on all wall faces, but ${excessiveYPlus}/${wallFaceCount} faces exceeded 300 (y+ in [${yPlusMin.toFixed(2)}, ${yPlusMax.toFixed(2)}]).`;
  } else {
    compatible =
      wallFaceCount > 0 &&
      yPlusMean >= 30.0 &&
      yPlusMean <= 300.0 &&
      yPlusMin >= 30.0 &&
      yPlusMax <= 300.0 &&
      incompatibleWallFaces === 0;
    if (compatible) {
      explanation = `Unified equilibrium log-law wall functions applied identically across momentum predictor (mu_wall = mu*y+*kappa/ln(E*y+)), conservation audit, and post-processing. Measured y+ in [${yPlusMin.toFixed(2)}, ${yPlusMax.toFixed(2)}] (mean ${yPlusMean.toFixed(2)}) lies inside [30, 300].`;
    } else if (transitionalBuffer > 0 || (yPlusMean > 5.0 && yPlusMean < 30.0)) {
      explanation = `INCOMPATIBLE_WALL_TREATMENT (FAIL-CLOSED): Buffer/transitional near-wall regime detected (5 < y+ < 30) on ${transitionalBuffer}/${wallFaceCount} wall faces (y+ in [${yPlusMin.toFixed(2)}, ${yPlusMax.toFixed(2)}], mean ${yPlusMean.toFixed(2)}). Standard log-law wall functions require 30 <= y+ <= 300.`;
    } else if (viscousSublayer > 0 || yPlusMean <= 5.0) {
      explanation = `INCOMPATIBLE_WALL_TREATMENT (FAIL-CLOSED): Viscous sublayer mesh (y+ <= 5) detected on ${viscousSublayer}/${wallFaceCount} faces under LOG_LAW_WALL_FUNCTIONS mode (y+ in [${yPlusMin.toFixed(2)}, ${yPlusMax.toFixed(2)}]). Use WALL_RESOLVED_LOW_RE instead.`;
    } else {
      explanation = `INCOMPATIBLE_WALL_TREATMENT (FAIL-CLOSED): Excessive y+ > 300 detected on ${excessiveYPlus}/${wallFaceCount} faces (y+ in [${yPlusMin.toFixed(2)}, ${yPlusMax.toFixed(2)}]), outside log-law range [30, 300].`;
    }
  }

  const requiredYPlusRegime: WallTreatmentEvidence3D['requiredYPlusRegime'] =
    mode === 'WALL_RESOLVED_LOW_RE'
      ? 'VISCOUS_SUB_LAYER_LESS_THAN_1'
      : mode === 'AUTOMATIC_ALL_YPLUS'
        ? 'ALL_YPLUS_BLENDED_0_TO_300'
        : 'LOG_LAW_RANGE_30_TO_300';

  const wallTreatmentEvidence: WallTreatmentEvidence3D = {
    wallTreatment: reportedMode,
    effectiveWallMode: mode,
    wallShearSource,
    requiredYPlusRegime,
    yPlusBounds:
      mode === 'WALL_RESOLVED_LOW_RE'
        ? { min: 0.0, max: 5.0 }
        : mode === 'AUTOMATIC_ALL_YPLUS'
          ? { min: 0.0, max: 300.0 }
          : mode === 'LOG_LAW_WALL_FUNCTIONS'
            ? { min: 30.0, max: 300.0 }
            : { min: 0.0, max: Infinity },
    measuredYPlus: {
      min: yPlusMin,
      mean: yPlusMean,
      max: yPlusMax,
      p95: yPlusP95
    },
    wallRegime: dominantRegime,
    transitionalWallFaces: transitionalBuffer,
    viscousSublayerWallFaces: viscousSublayer,
    excessiveYPlusWallFaces: excessiveYPlus,
    incompatibleWallFaces,
    compatible,
    explanation
  };

  return {
    mode,
    wallShearSource,
    wallFaceCount,
    totalWallAreaM2,
    forceOnFluidN: { x: -fxBody, y: -fyBody, z: -fzBody },
    forceOnBodyN: { x: fxBody, y: fyBody, z: fzBody },
    yPlus: {
      min: yPlusMin,
      max: yPlusMax,
      mean: yPlusMean,
      areaWeightedMean,
      p95: yPlusP95,
      wallDistanceMin,
      wallDistanceMax
    },
    regimeCounts: {
      viscousSublayer,
      transitionalBuffer,
      logLawLayer,
      excessiveYPlus
    },
    dominantRegime,
    compatibleWallFaces,
    incompatibleWallFaces,
    wallTreatmentEvidence,
    faces
  };
}

/**
 * Builds a complete, fail-closed per-face wall compatibility ledger from a solved wall audit,
 * exposing incompatible face IDs, regime counts, and worst y+ offenders sorted descending.
 */
export function buildWallFaceCompatibilityLedger(
  mesh: FvmMesh3D,
  audit: UnifiedMeshWallAudit,
  topWorstCount: number = 12
): WallFaceCompatibilityLedger3D {
  const sortedByYPlusDesc = [...audit.faces].sort((a, b) => b.yPlus - a.yPlus);
  const incompatibleFaceIds = audit.faces.filter(f => !f.compatible).map(f => f.faceId);
  const worstFaces: WallFaceCompatibilityLedgerEntry3D[] = sortedByYPlusDesc
    .slice(0, Math.max(1, topWorstCount))
    .map(f => {
      const faceCentroid = mesh.faces[f.faceId]?.centroid ?? { x: 0, y: 0, z: 0 };
      return {
        faceId: f.faceId,
        ownerCellId: f.ownerCellId,
        centroid: { x: faceCentroid.x, y: faceCentroid.y, z: faceCentroid.z },
        area: f.area,
        dWall: f.dWall,
        uTanMag: f.uTanMag,
        uTau: f.uTau,
        yPlus: f.yPlus,
        tauWallPa: f.tauWallPa,
        regime: f.regime,
        compatible: f.compatible
      };
    });

  return {
    wallTreatment: audit.mode,
    totalWallFaces: audit.wallFaceCount,
    compatibleWallFaces: audit.compatibleWallFaces,
    incompatibleWallFaces: audit.incompatibleWallFaces,
    incompatibleFraction: audit.wallFaceCount > 0 ? audit.incompatibleWallFaces / audit.wallFaceCount : 0.0,
    compatible: audit.wallTreatmentEvidence.compatible,
    yPlusStats: {
      min: audit.yPlus.min,
      mean: audit.yPlus.mean,
      p95: audit.yPlus.p95,
      max: audit.yPlus.max
    },
    regimeCounts: {
      viscousSublayer: audit.regimeCounts.viscousSublayer,
      transitionalBuffer: audit.regimeCounts.transitionalBuffer,
      logLawLayer: audit.regimeCounts.logLawLayer,
      excessiveYPlus: audit.regimeCounts.excessiveYPlus
    },
    worstFaces,
    incompatibleFaceIds
  };
}

export function evaluateWallFaceCompatibilityLedger(
  mesh: FvmMesh3D,
  u: readonly number[],
  v: readonly number[],
  w: readonly number[],
  rho: number,
  mu: number,
  mode: WallTreatmentMode,
  topWorstCount: number = 12
): WallFaceCompatibilityLedger3D {
  const audit = evaluateMeshWallShearAndAudit(mesh, u, v, w, rho, mu, mode);
  return buildWallFaceCompatibilityLedger(mesh, audit, topWorstCount);
}

/**
 * Rigorous physical applicability & comparison audit for Dean (1978) 2D channel correlation:
 *   Cf = tau_w / (0.5 * rho * U_b^2) = 0.073 * Re_H^(-0.25), Re_H = U_b * H / nu
 *
 * Refuses (fail-closed) to declare a Dean benchmark PASS when the flow geometry or length
 * violates correlation validity (e.g., short developing L/H = 10 duct, low aspect ratio 3D
 * rectangular duct without spanwise symmetry, or Re_H outside [6e3, 6e5]).
 */
export function evaluateDean1978Applicability(
  mesh: FvmMesh3D,
  audit: UnifiedMeshWallAudit,
  rho: number,
  mu: number,
  uBulk: number,
  options?: DeanApplicabilityOptions
): DeanApplicabilityAudit {
  const height = Math.max(mesh.boundingBox.max.y - mesh.boundingBox.min.y, 1e-9);
  const length = Math.max(mesh.boundingBox.max.x - mesh.boundingBox.min.x, 1e-9);
  const width = Math.max(mesh.boundingBox.max.z - mesh.boundingBox.min.z, 1e-9);
  const hydraulicDiameterM = 2.0 * height;
  const lOverH = length / height;
  const wOverH = width / height;

  const hasSpanwiseSymmetryBC = mesh.faces.some(f => f.boundaryType === 'SYMMETRY');
  const reBulkH = (rho * Math.abs(uBulk) * height) / Math.max(mu, 1e-12);
  const reynoldsDh = 2.0 * reBulkH;
  const deanCf = 0.073 * Math.pow(Math.max(reBulkH, 1.0), -0.25);
  const deanDarcyF = 4.0 * deanCf;
  const deanUcOverUb = 1.28 * Math.pow(Math.max(reBulkH, 1.0), -0.0116);
  const qInf = 0.5 * rho * uBulk * uBulk;

  const globalTauW = audit.totalWallAreaM2 > 0
    ? Math.abs(audit.forceOnBodyN.x) / audit.totalWallAreaM2
    : 0.0;
  const measuredGlobalCf = qInf > 1e-12 ? globalTauW / qInf : 0.0;
  const measuredGlobalDarcyF = 4.0 * measuredGlobalCf;

  // Exit-region (last 20% of channel length) wall shear to isolate developing entrance region
  const xCutoff = mesh.boundingBox.min.x + 0.8 * length;
  let exitTauArea = 0.0;
  let exitArea = 0.0;
  for (const fr of audit.faces) {
    const face = mesh.faces[fr.faceId];
    if (face && face.centroid.x >= xCutoff) {
      exitTauArea += Math.abs(fr.forceOnBodyN.x);
      exitArea += fr.area;
    }
  }
  const exitTauW = exitArea > 0 ? exitTauArea / exitArea : globalTauW;
  const measuredExitCf = qInf > 1e-12 ? exitTauW / qInf : 0.0;
  const measuredExitDarcyF = 4.0 * measuredExitCf;

  const measuredUcOverUb =
    options?.uCenterExitMS !== undefined && Math.abs(uBulk) > 1e-12
      ? options.uCenterExitMS / Math.abs(uBulk)
      : undefined;

  let tauParityRelErr: number | undefined;
  let hydrodynamicEquilibriumVerified = true;
  if (options?.dpdxExitPaM !== undefined && Number.isFinite(options.dpdxExitPaM)) {
    const tauFromDpDx = 0.5 * height * Math.abs(options.dpdxExitPaM);
    tauParityRelErr = Math.abs(exitTauW - tauFromDpDx) / Math.max(tauFromDpDx, 1e-12);
    const maxParityErr = options.maxTauParityRelErr ?? 0.05;
    hydrodynamicEquilibriumVerified = tauParityRelErr <= maxParityErr;
  }

  const reynoldsInValidRange = reBulkH >= 6000 && reBulkH <= 600000;
  const aspectRatioOrSymmetry2DValid = hasSpanwiseSymmetryBC || wOverH >= 7.0;
  const hydrodynamicallyDevelopedLength = lOverH >= 40.0;
  const wallTreatmentCompatible = audit.wallTreatmentEvidence.compatible;

  const reasons: string[] = [];
  if (!reynoldsInValidRange) {
    reasons.push(`Re_H=${reBulkH.toFixed(1)} is outside Dean (1978) fitted range [6,000, 600,000].`);
  }
  if (!aspectRatioOrSymmetry2DValid) {
    reasons.push(`Channel W/H=${wOverH.toFixed(2)} < 7.0 without spanwise SYMMETRY BCs (3D sidewall effects invalidate 2D Dean correlation).`);
  }
  if (!hydrodynamicallyDevelopedLength) {
    reasons.push(`Short duct L/H=${lOverH.toFixed(1)} < 40.0 is hydrodynamically DEVELOPING flow; domain-averaged Cf includes high entrance boundary-layer shear and CANNOT be treated as a Dean (1978) developed benchmark pass.`);
  }
  if (!wallTreatmentCompatible) {
    reasons.push(`Wall treatment is incompatible with measured y+ regime: ${audit.wallTreatmentEvidence.explanation}`);
  }
  if (!hydrodynamicEquilibriumVerified && tauParityRelErr !== undefined) {
    reasons.push(`Exit force-momentum equilibrium mismatch: |tau_w - (H/2)|dp/dx|| / ((H/2)|dp/dx|) = ${(tauParityRelErr * 100).toFixed(2)}% exceeds tolerance ${((options?.maxTauParityRelErr ?? 0.05) * 100).toFixed(2)}%.`);
  }

  const eligibleForDeanBenchmarkPass =
    reynoldsInValidRange &&
    aspectRatioOrSymmetry2DValid &&
    hydrodynamicallyDevelopedLength &&
    wallTreatmentCompatible &&
    hydrodynamicEquilibriumVerified;

  return {
    correlation: 'DEAN_1978_2D_CHANNEL',
    formula: 'Cf = 0.073 * Re_H^(-0.25)',
    channelHeightM: height,
    channelLengthM: length,
    channelWidthM: width,
    hydraulicDiameterM,
    lengthToHeightRatio: lOverH,
    widthToHeightRatio: wOverH,
    hasSpanwiseSymmetryBC,
    reynoldsBulkH: reBulkH,
    reynoldsDh,
    deanReferenceCf: deanCf,
    deanDarcyF,
    deanUcOverUb,
    measuredGlobalCf,
    measuredExitCf,
    measuredGlobalDarcyF,
    measuredExitDarcyF,
    measuredUcOverUb,
    tauParityRelErr,
    globalRelativeErrorPercent: (Math.abs(measuredGlobalCf - deanCf) / Math.max(deanCf, 1e-12)) * 100,
    exitRelativeErrorPercent: (Math.abs(measuredExitCf - deanCf) / Math.max(deanCf, 1e-12)) * 100,
    checks: {
      reynoldsInValidRange,
      aspectRatioOrSymmetry2DValid,
      hydrodynamicallyDevelopedLength,
      wallTreatmentCompatible,
      hydrodynamicEquilibriumVerified
    },
    flowDevelopmentClassification: hydrodynamicallyDevelopedLength
      ? 'FULLY_DEVELOPED'
      : 'DEVELOPING_ENTRANCE_FLOW',
    eligibleForDeanBenchmarkPass,
    reasons
  };
}
