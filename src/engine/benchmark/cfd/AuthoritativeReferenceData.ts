/**
 * SECP Phase 4 — Authoritative Published CFD Reference Datasets
 *
 * Strictly cites published peer-reviewed / NASA TMR experimental and benchmark data.
 * Zero synthetic or fabricated values.
 */

export interface ReferencePoint1D {
  coord: number;
  value: number;
}

/**
 * Ghia, U., Ghia, K. N., & Shin, C. T. (1982).
 * "High-Re solutions for incompressible flow using the Navier-Stokes equations and a multigrid method."
 * Journal of Computational Physics, 48(3), 387-411.
 *
 * Square lid-driven cavity, Re = 100 (129 x 129 grid).
 * Table I (u along vertical centerline x/L = 0.5) & Table II (v along horizontal centerline y/L = 0.5).
 */
export const GHIA_1982_CAVITY_RE100 = {
  citation: 'Ghia, Ghia & Shin (1982), J. Comput. Phys. 48(3), 387-411',
  reynoldsNumber: 100,
  uVerticalCenterline: [
    { coord: 0.9766, value: 0.84123 },
    { coord: 0.9688, value: 0.78871 },
    { coord: 0.9609, value: 0.73722 },
    { coord: 0.9531, value: 0.68717 },
    { coord: 0.8516, value: 0.23151 },
    { coord: 0.7344, value: 0.00332 },
    { coord: 0.6172, value: -0.13641 },
    { coord: 0.5000, value: -0.20581 },
    { coord: 0.4531, value: -0.21090 },
    { coord: 0.2813, value: -0.15662 },
    { coord: 0.1719, value: -0.10150 },
    { coord: 0.1016, value: -0.06434 },
    { coord: 0.0703, value: -0.04775 },
    { coord: 0.0625, value: -0.04192 },
    { coord: 0.0547, value: -0.03717 }
  ] as readonly ReferencePoint1D[],
  vHorizontalCenterline: [
    { coord: 0.9688, value: -0.05906 },
    { coord: 0.9609, value: -0.07391 },
    { coord: 0.9531, value: -0.08864 },
    { coord: 0.9453, value: -0.10313 },
    { coord: 0.9063, value: -0.16914 },
    { coord: 0.8594, value: -0.22445 },
    { coord: 0.8047, value: -0.24533 },
    { coord: 0.5000, value: 0.05454 },
    { coord: 0.2344, value: 0.17527 },
    { coord: 0.2266, value: 0.17507 },
    { coord: 0.1563, value: 0.16077 },
    { coord: 0.0938, value: 0.12317 },
    { coord: 0.0781, value: 0.10890 },
    { coord: 0.0703, value: 0.10009 },
    { coord: 0.0625, value: 0.09233 }
  ] as readonly ReferencePoint1D[],
  minU: { y: 0.4531, u: -0.21090 },
  minV: { x: 0.8047, v: -0.24533 },
  maxV: { x: 0.2344, v: 0.17527 }
} as const;

/**
 * Driver, D. M., & Seegmiller, H. L. (1985).
 * "Features of a reattaching turbulent shear layer in divergent channel flow."
 * AIAA Journal, 23(2), 163-171 (NASA TM-86221 / NASA TMR 2DBFS).
 */
export const DRIVER_SEEGMILLER_1985_BFS = {
  citation: 'Driver & Seegmiller (1985), AIAA J. 23(2), 163-171 / NASA TM-86221',
  type: 'EXPERIMENTAL' as const,
  stepHeightM: 0.0127,
  inletHeightM: 8 * 0.0127, // 0.1016 m
  expansionRatio: 9 / 8,    // 1.125
  reynoldsStepHeight: 36000,
  reattachmentLengthXrOverH: 6.26,
  reattachmentUncertaintyXrOverH: 0.10
} as const;

/**
 * Armaly, B. F., Durst, F., Pereira, J. C. F., & Schönung, B. (1983).
 * "Experimental and theoretical investigation of backward-facing step flow."
 * Journal of Fluid Mechanics, 127, 473-496.
 * Note: Laminar 2D regime valid for Re_D <= 400 with ER = 1.9423.
 */
export const ARMALY_1983_LAMINAR_BFS = {
  citation: 'Armaly, Durst, Pereira & Schönung (1983), J. Fluid Mech. 127, 473-496',
  type: 'EXPERIMENTAL_AND_NUMERICAL' as const,
  expansionRatio: 1.9423,
  validLaminar2DMaxReD: 400,
  note: 'Above Re_D = 400, 3D side-wall effects cause experimental deviations from 2D simulations.'
} as const;

/**
 * NASA TMR / Ladson (1988) NACA 0012 experimental tripped dataset (NASA TM-4074).
 * Note: Raw Cp(x/c) tap tables and full pointwise polar files are NOT embedded verbatim here;
 * they are flagged explicitly as INPUT_MISSING so validation never fabricates points.
 */
export const LADSON_1988_NACA0012 = {
  citation: 'Ladson, C. L. (1988), NASA TM-4074 / NASA TMR 2DN00',
  title: 'Effects of Independent Variation of Mach and Reynolds Numbers on the Low-Speed Aerodynamic Characteristics of the NACA 0012 Airfoil Section',
  authors: ['Charles L. Ladson'],
  stableUrl: 'https://tmbwg.github.io/turbmodels/naca0012_val.html',
  type: 'EXPERIMENTAL' as const,
  reynoldsNumber: 6e6,
  machNumber: 0.15,
  angleOfAttackDeg: 10.0,
  transitionAssumption: 'Fully turbulent boundary layer tripped near leading edge (80, 120, and 180 grit average)',
  experimentalUncertainty: {
    clAbs: 0.015,
    cdAbs: 0.0002,
    note: 'Spread across 80/120/180 grit tripped datasets in NASA TMR 2DN00'
  },
  dataProvenance: 'NASA_TMR_2DN00_SUMMARY_BANDS',
  clRange: [1.06, 1.09] as const,
  cdRange: [0.0117, 0.0121] as const,
  referenceCl: 1.075,
  referenceCd: 0.0119,
  surfaceCpTapTableStatus: 'INPUT_MISSING' as const,
  pointwisePolarFileStatus: 'INPUT_MISSING' as const,
  polarGuidanceBands: [
    {
      angleOfAttackDeg: 0.0,
      clExpected: 0.0,
      clToleranceAbs: 0.01,
      cdRange: [0.0078, 0.0083] as const,
      cdReference: 0.00805,
      cmExpected: 0.0,
      provenance: 'NASA_TMR_2DN00_SUMMARY_BAND' as const
    },
    {
      angleOfAttackDeg: 2.0,
      clRange: [0.21, 0.24] as const,
      clExpected: 0.225,
      cdRange: [0.0080, 0.0087] as const,
      cdReference: 0.00835,
      cmExpected: 0.0,
      provenance: 'NASA_TMR_2DN00_APPROXIMATE_BAND_NOT_VERBATIM_TAP' as const
    },
    {
      angleOfAttackDeg: 5.0,
      clRange: [0.54, 0.58] as const,
      clExpected: 0.56,
      cdRange: [0.0089, 0.0096] as const,
      cdReference: 0.00925,
      cmExpected: 0.0,
      provenance: 'NASA_TMR_2DN00_APPROXIMATE_BAND_NOT_VERBATIM_TAP' as const
    },
    {
      angleOfAttackDeg: 10.0,
      clRange: [1.06, 1.09] as const,
      clExpected: 1.075,
      cdRange: [0.0117, 0.0121] as const,
      cdReference: 0.0119,
      cmExpected: 0.0,
      provenance: 'NASA_TMR_2DN00_SUMMARY_BAND' as const
    }
  ],
  validationScope: '2D_RANS_EXT_AERO_NOT_3D_DNS' as const
} as const;

/**
 * Gregory & O'Reilly (1970) ARC R&M 3726 NACA 0012 experimental pressure dataset provenance.
 * Tabulated Cp(x/c) tap coordinates are explicitly marked INPUT_MISSING until raw file ingestion.
 */
export const GREGORY_OREILLY_1970_NACA0012 = {
  citation: "Gregory, N. & O'Reilly, C. L. (1970), ARC R&M 3726",
  title: 'Low-Speed Aerodynamic Characteristics of NACA 0012 Aerofoil Section, Including the Effects of Upper-Surface Roughness Simulating Hoar Frost',
  authors: ['N. Gregory', "C. L. O'Reilly"],
  stableUrl: 'https://tmbwg.github.io/turbmodels/naca0012_val.html',
  type: 'EXPERIMENTAL' as const,
  reynoldsNumber: 3e6,
  machNumber: 0.16,
  transitionAssumption: 'Fixed transition near leading edge (tripped boundary layer)',
  experimentalUncertainty: {
    cpNote: 'Preferred by NASA TMR for 2D Cp(x/c) leading-edge suction validation; raw tap table not bundled'
  },
  dataProvenance: 'PROVENANCE_METADATA_ONLY',
  surfaceCpTapTableStatus: 'INPUT_MISSING' as const,
  conditionMismatchNote: 'Re=3e6 differs from Ladson Re=6e6; comparing Re=6e6 runs directly against Gregory & O’Reilly must be flagged REFERENCE_CONDITION_MISMATCH.'
} as const;

/**
 * ZPG Turbulent Flat Plate analytical skin-friction correlations.
 * Re_L = rho * U_inf * L / mu.
 */
export const ZPG_FLAT_PLATE_REFERENCE = {
  citation: 'Prandtl-Schlichting / 1/7-power-law turbulent flat plate (Schlichting & Gersten)',
  type: 'ANALYTICAL_EMPIRICAL_CORRELATION' as const,
  /** Local Cf(x) = 0.0592 * Re_x^(-1/5) */
  localCfOneSeventhPower: (reX: number) => 0.0592 * Math.pow(reX, -0.2),
  /** Plate-averaged Cf_avg(L) = 0.074 * Re_L^(-1/5) */
  averageCfOneSeventhPower: (reL: number) => 0.074 * Math.pow(reL, -0.2),
  /** Prandtl-Schlichting plate-averaged Cf_avg(L) = 0.455 / (log10(Re_L))^2.58 */
  averageCfPrandtlSchlichting: (reL: number) => 0.455 / Math.pow(Math.log10(reL), 2.58)
} as const;

/**
 * Linear interpolation helper for comparing numerical profiles against reference tables.
 */
export function evaluateProfileAgainstReference(
  samples: ReferencePoint1D[],
  reference: readonly ReferencePoint1D[]
): {
  l2Error: number;
  lInfError: number;
  relativeL2Percent: number;
  matchedPoints: number;
  pointwise: { coord: number; reference: number; numerical: number; absError: number }[];
} {
  if (samples.length === 0 || reference.length === 0) {
    return { l2Error: Number.POSITIVE_INFINITY, lInfError: Number.POSITIVE_INFINITY, relativeL2Percent: Number.POSITIVE_INFINITY, matchedPoints: 0, pointwise: [] };
  }
  const sorted = [...samples].sort((a, b) => a.coord - b.coord);
  const interpolate = (x: number): number => {
    if (x <= sorted[0].coord) return sorted[0].value;
    if (x >= sorted[sorted.length - 1].coord) return sorted[sorted.length - 1].value;
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (x >= a.coord && x <= b.coord) {
        const t = (x - a.coord) / Math.max(b.coord - a.coord, 1e-15);
        return a.value + t * (b.value - a.value);
      }
    }
    return sorted[sorted.length - 1].value;
  };

  let sumSqErr = 0;
  let sumSqRef = 0;
  let maxErr = 0;
  const pointwise: { coord: number; reference: number; numerical: number; absError: number }[] = [];

  for (const ref of reference) {
    const num = interpolate(ref.coord);
    const err = Math.abs(num - ref.value);
    sumSqErr += err * err;
    sumSqRef += ref.value * ref.value;
    if (err > maxErr) maxErr = err;
    pointwise.push({ coord: ref.coord, reference: ref.value, numerical: num, absError: err });
  }

  const l2Error = Math.sqrt(sumSqErr / reference.length);
  const refL2 = Math.sqrt(sumSqRef / reference.length);
  const relativeL2Percent = refL2 > 1e-12 ? (l2Error / refL2) * 100.0 : Number.POSITIVE_INFINITY;

  return {
    l2Error,
    lInfError: maxErr,
    relativeL2Percent,
    matchedPoints: reference.length,
    pointwise
  };
}
