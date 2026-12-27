/**
 * SECP Phase 4 — Mission 019 Authentic NASA TMR NACA 0012 Cp(x/c) Reference Data
 *
 * Raw experimental datasets retrieved verbatim from NASA Langley Turbulence Modeling Resource (TMR):
 *  1. Ladson, Hill, & Johnson (1987), NASA TM-100526 (`CP_Ladson.dat`, Re=6e6, M=0.3, AR=1.333)
 *  2. Gregory & O'Reilly (1970), NASA R&M 3726 (`CP_Gregory_expdata.dat`, Re=2.88e6, upper surface)
 *
 * Provenance Discipline:
 *  - AuthoritativeReferenceData.ts preserves `surfaceCpTapTableStatus = 'INPUT_MISSING'` for
 *    Ladson (1988, NASA TM-4074) and the metadata-only Gregory record so Mission 018 audit flags
 *    remain intact and unbroken.
 *  - Applicability caveats from the NASA TMR headers (M=0.3 compressibility, AR=1.333 3D sidewall
 *    effects in TM-100526; Re=2.88e6 & photocopy digitization in R&M 3726) are preserved verbatim.
 */

export interface AirfoilCpPoint {
  readonly xc: number;
  readonly cp: number;
}

export interface NasaTmrCpDataset {
  readonly datasetId: string;
  readonly citation: string;
  readonly sourceUrl: string;
  readonly rawFileSha256: string;
  readonly reynoldsNumber: number;
  readonly machNumber: number | null;
  readonly angleOfAttackDeg: number;
  readonly surfaceCoverage: 'UPPER_AND_LOWER' | 'UPPER_ONLY';
  readonly headerWarnings: readonly string[];
  readonly applicabilityCaveat: string;
  readonly upperSurface: readonly AirfoilCpPoint[];
  readonly lowerSurface: readonly AirfoilCpPoint[];
}

export const NASA_TMR_CP_FILE_METADATA = {
  ladsonTm100526: {
    fileName: 'CP_Ladson.dat',
    sourceUrl: 'https://tmbwg.github.io/turbmodels/NACA0012_validation/CP_Ladson.dat',
    sha256: '547e022634a360cd7697813543348cd447ee0038cdbc8f00a5296c7822ec7af8',
    citation: 'Ladson, Hill, & Johnson, NASA TM 100526, 1987',
    headerComments: [
      '# Data from Ladson, Hill, & Johnson, NASA TM 100526, 1987.',
      '# M=0.3',
      '# Note: may not be sufficiently 2D, because aspect ratio of model only 1.333'
    ]
  },
  gregoryRm3726: {
    fileName: 'CP_Gregory_expdata.dat',
    sourceUrl: 'https://tmbwg.github.io/turbmodels/NACA0012_validation/CP_Gregory_expdata.dat',
    sha256: '38d8474bc67661c3cef5e4cd9eeddb95d4a436d06abc1f58a8518066f510647c',
    citation: "Gregory & O'Reilly, NASA R&M 3726, Jan 1970",
    headerComments: [
      "# Data from Gregory & O'Reilly, NASA R&M 3726, Jan 1970",
      '# Re=2.88 million',
      '# Data was digitized from a photocopy - hence is only approximate',
      '# Data for upper airfoil surface only'
    ]
  }
} as const;

export const NASA_TMR_LADSON_TM100526_RE6M_AOA0: NasaTmrCpDataset = {
  datasetId: 'NASA_TMR_CP_LADSON_TM100526_RE6M_AOA0',
  citation: 'Ladson, Hill, & Johnson, NASA TM 100526 (1987), zone: Re=6 million, alpha=.0169, free transition',
  sourceUrl: NASA_TMR_CP_FILE_METADATA.ladsonTm100526.sourceUrl,
  rawFileSha256: NASA_TMR_CP_FILE_METADATA.ladsonTm100526.sha256,
  reynoldsNumber: 6e6,
  machNumber: 0.3,
  angleOfAttackDeg: 0.0169,
  surfaceCoverage: 'UPPER_AND_LOWER',
  headerWarnings: NASA_TMR_CP_FILE_METADATA.ladsonTm100526.headerComments,
  applicabilityCaveat:
    'NASA TM-100526 acquired at M=0.3 (finite compressibility vs incompressible solver) with free transition and model aspect ratio 1.333.',
  upperSurface: [
    { xc: 0.0, cp: 1.0184 },
    { xc: 0.0135, cp: 0.0407 },
    { xc: 0.0271, cp: -0.1745 },
    { xc: 0.0515, cp: -0.2864 },
    { xc: 0.0763, cp: -0.3605 },
    { xc: 0.1012, cp: -0.3644 },
    { xc: 0.1503, cp: -0.3592 },
    { xc: 0.1994, cp: -0.3618 },
    { xc: 0.2501, cp: -0.3346 },
    { xc: 0.2999, cp: -0.3139 },
    { xc: 0.3499, cp: -0.2805 },
    { xc: 0.3994, cp: -0.2606 },
    { xc: 0.4496, cp: -0.2300 },
    { xc: 0.4997, cp: -0.2065 },
    { xc: 0.5492, cp: -0.1737 },
    { xc: 0.5994, cp: -0.1494 },
    { xc: 0.6495, cp: -0.1278 },
    { xc: 0.6996, cp: -0.0967 },
    { xc: 0.7489, cp: -0.0698 },
    { xc: 0.8003, cp: -0.0371 },
    { xc: 0.8500, cp: 0.0011 },
    { xc: 0.8993, cp: 0.0477 },
    { xc: 0.9489, cp: 0.0973 }
  ],
  lowerSurface: [
    { xc: 0.0, cp: 1.0184 },
    { xc: 0.0122, cp: 0.0070 },
    { xc: 0.0251, cp: -0.2208 },
    { xc: 0.0510, cp: -0.3522 },
    { xc: 0.0755, cp: -0.3815 },
    { xc: 0.1000, cp: -0.3949 },
    { xc: 0.1504, cp: -0.3986 },
    { xc: 0.2004, cp: -0.3854 },
    { xc: 0.2501, cp: -0.3550 },
    { xc: 0.3002, cp: -0.3257 },
    { xc: 0.3507, cp: -0.2958 },
    { xc: 0.4000, cp: -0.2716 },
    { xc: 0.4503, cp: -0.2371 },
    { xc: 0.5000, cp: -0.2152 },
    { xc: 0.5506, cp: -0.1887 },
    { xc: 0.5997, cp: -0.1585 },
    { xc: 0.6502, cp: -0.1428 },
    { xc: 0.7003, cp: -0.1027 },
    { xc: 0.7497, cp: -0.0731 },
    { xc: 0.7998, cp: -0.0378 },
    { xc: 0.8503, cp: -0.0038 },
    { xc: 0.9000, cp: 0.0279 },
    { xc: 0.9483, cp: 0.1008 }
  ]
};

export const NASA_TMR_LADSON_TM100526_RE6M_AOA10: NasaTmrCpDataset = {
  datasetId: 'NASA_TMR_CP_LADSON_TM100526_RE6M_AOA10',
  citation: 'Ladson, Hill, & Johnson, NASA TM 100526 (1987), zone: Re=6 million, alpha=10.0254, free transition',
  sourceUrl: NASA_TMR_CP_FILE_METADATA.ladsonTm100526.sourceUrl,
  rawFileSha256: NASA_TMR_CP_FILE_METADATA.ladsonTm100526.sha256,
  reynoldsNumber: 6e6,
  machNumber: 0.3,
  angleOfAttackDeg: 10.0254,
  surfaceCoverage: 'UPPER_AND_LOWER',
  headerWarnings: NASA_TMR_CP_FILE_METADATA.ladsonTm100526.headerComments,
  applicabilityCaveat:
    'NASA TM-100526 acquired at M=0.3 (finite compressibility vs incompressible solver) with free transition and model aspect ratio 1.333.',
  upperSurface: [
    { xc: 0.0, cp: -2.4197 },
    { xc: 0.0135, cp: -3.6981 },
    { xc: 0.0271, cp: -2.9842 },
    { xc: 0.0515, cp: -2.2957 },
    { xc: 0.0763, cp: -1.9649 },
    { xc: 0.1012, cp: -1.7081 },
    { xc: 0.1503, cp: -1.3616 },
    { xc: 0.1994, cp: -1.1692 },
    { xc: 0.2501, cp: -0.9990 },
    { xc: 0.2999, cp: -0.8691 },
    { xc: 0.3499, cp: -0.7595 },
    { xc: 0.3994, cp: -0.6591 },
    { xc: 0.4496, cp: -0.5841 },
    { xc: 0.4997, cp: -0.5032 },
    { xc: 0.5492, cp: -0.4291 },
    { xc: 0.5994, cp: -0.3646 },
    { xc: 0.6495, cp: -0.3056 },
    { xc: 0.6996, cp: -0.2430 },
    { xc: 0.7489, cp: -0.1884 },
    { xc: 0.8003, cp: -0.1189 },
    { xc: 0.8500, cp: -0.0551 },
    { xc: 0.8993, cp: 0.0152 },
    { xc: 0.9489, cp: 0.0870 }
  ],
  lowerSurface: [
    { xc: 0.0, cp: -2.4197 },
    { xc: 0.0122, cp: 1.0067 },
    { xc: 0.0251, cp: 0.9798 },
    { xc: 0.0510, cp: 0.7709 },
    { xc: 0.0755, cp: 0.6255 },
    { xc: 0.1000, cp: 0.5194 },
    { xc: 0.1504, cp: 0.3703 },
    { xc: 0.2004, cp: 0.2807 },
    { xc: 0.2501, cp: 0.2245 },
    { xc: 0.3002, cp: 0.1866 },
    { xc: 0.3507, cp: 0.1531 },
    { xc: 0.4000, cp: 0.1366 },
    { xc: 0.4503, cp: 0.1147 },
    { xc: 0.5000, cp: 0.1022 },
    { xc: 0.5506, cp: 0.0932 },
    { xc: 0.5997, cp: 0.0885 },
    { xc: 0.6502, cp: 0.0726 },
    { xc: 0.7003, cp: 0.0809 },
    { xc: 0.7497, cp: 0.0790 },
    { xc: 0.7998, cp: 0.0911 },
    { xc: 0.8503, cp: 0.0888 },
    { xc: 0.9000, cp: 0.0783 },
    { xc: 0.9483, cp: 0.1172 }
  ]
};

export const NASA_TMR_GREGORY_RM3726_AOA0: NasaTmrCpDataset = {
  datasetId: 'NASA_TMR_CP_GREGORY_RM3726_RE2P88M_AOA0',
  citation: "Gregory & O'Reilly, NASA R&M 3726 (Jan 1970), zone: alpha=0",
  sourceUrl: NASA_TMR_CP_FILE_METADATA.gregoryRm3726.sourceUrl,
  rawFileSha256: NASA_TMR_CP_FILE_METADATA.gregoryRm3726.sha256,
  reynoldsNumber: 2.88e6,
  machNumber: null,
  angleOfAttackDeg: 0.0,
  surfaceCoverage: 'UPPER_ONLY',
  headerWarnings: NASA_TMR_CP_FILE_METADATA.gregoryRm3726.headerComments,
  applicabilityCaveat:
    'REFERENCE_CONDITION_MISMATCH (Re=2.88e6 vs solver Re=6e6) and digitized from photocopy per NASA TMR header; upper surface only.',
  upperSurface: [
    { xc: 0.0, cp: 1.0 },
    { xc: 0.0023497, cp: 0.847673 },
    { xc: 0.00496048, cp: 0.456198 },
    { xc: 0.00526903, cp: 0.173569 },
    { xc: 0.0142406, cp: -0.044407 },
    { xc: 0.0209337, cp: -0.175278 },
    { xc: 0.0473501, cp: -0.372653 },
    { xc: 0.0779437, cp: -0.396388 },
    { xc: 0.0976194, cp: -0.41941 },
    { xc: 0.128166, cp: -0.418874 },
    { xc: 0.150001, cp: -0.411087 },
    { xc: 0.178387, cp: -0.402938 },
    { xc: 0.289702, cp: -0.36672 },
    { xc: 0.322431, cp: -0.347115 },
    { xc: 0.387891, cp: -0.307906 },
    { xc: 0.448983, cp: -0.268412 },
    { xc: 0.514442, cp: -0.229203 },
    { xc: 0.579902, cp: -0.189994 },
    { xc: 0.638834, cp: -0.159098 },
    { xc: 0.704317, cp: -0.114629 },
    { xc: 0.767593, cp: -0.065278 },
    { xc: 0.835236, cp: -0.026211 },
    { xc: 0.896305, cp: 0.03502 },
    { xc: 0.959533, cp: 0.0978565 },
    { xc: 1.0009, cp: 0.173854 }
  ],
  lowerSurface: []
};

export const NASA_TMR_GREGORY_RM3726_AOA10: NasaTmrCpDataset = {
  datasetId: 'NASA_TMR_CP_GREGORY_RM3726_RE2P88M_AOA10',
  citation: "Gregory & O'Reilly, NASA R&M 3726 (Jan 1970), zone: alpha=10",
  sourceUrl: NASA_TMR_CP_FILE_METADATA.gregoryRm3726.sourceUrl,
  rawFileSha256: NASA_TMR_CP_FILE_METADATA.gregoryRm3726.sha256,
  reynoldsNumber: 2.88e6,
  machNumber: null,
  angleOfAttackDeg: 10.0,
  surfaceCoverage: 'UPPER_ONLY',
  headerWarnings: NASA_TMR_CP_FILE_METADATA.gregoryRm3726.headerComments,
  applicabilityCaveat:
    'REFERENCE_CONDITION_MISMATCH (Re=2.88e6 vs solver Re=6e6) and digitized from photocopy per NASA TMR header; upper surface only.',
  upperSurface: [
    { xc: 0.0, cp: -3.66423 },
    { xc: 0.00218341, cp: -5.04375 },
    { xc: 0.00873362, cp: -5.24068 },
    { xc: 0.0131004, cp: -4.67125 },
    { xc: 0.0174672, cp: -4.32079 },
    { xc: 0.0480349, cp: -2.74347 },
    { xc: 0.0742358, cp: -2.26115 },
    { xc: 0.0982533, cp: -1.95405 },
    { xc: 0.124454, cp: -1.7345 },
    { xc: 0.146288, cp: -1.55884 },
    { xc: 0.176856, cp: -1.36109 },
    { xc: 0.28821, cp: -1.00829 },
    { xc: 0.320961, cp: -0.941877 },
    { xc: 0.384279, cp: -0.787206 },
    { xc: 0.447598, cp: -0.654432 },
    { xc: 0.515284, cp: -0.543461 },
    { xc: 0.576419, cp: -0.432633 },
    { xc: 0.637555, cp: -0.343703 },
    { xc: 0.700873, cp: -0.254725 },
    { xc: 0.766376, cp: -0.1657 },
    { xc: 0.831878, cp: -0.098572 },
    { xc: 0.893013, cp: -0.00964205 },
    { xc: 0.958515, cp: 0.0793835 },
    { xc: 1.0, cp: 0.124088 }
  ],
  lowerSurface: []
};

export interface SurfaceCpComparisonMetrics {
  readonly pointCount: number;
  readonly rmseCp: number;
  readonly maxAbsDeltaCp: number;
  readonly prandtlGlauertM03RmseCp: number;
  readonly cfdMinCp: number;
  readonly expMinCp: number;
  readonly cfdMinCpXc: number;
  readonly expMinCpXc: number;
  readonly cfdTrailingEdgeCp: number;
  readonly expTrailingEdgeCp: number;
}

function interpolateSurfaceCp(sorted: readonly AirfoilCpPoint[], xc: number): number {
  if (sorted.length === 0) return Number.NaN;
  if (xc <= sorted[0].xc) return sorted[0].cp;
  if (xc >= sorted[sorted.length - 1].xc) return sorted[sorted.length - 1].cp;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (xc >= a.xc && xc <= b.xc) {
      const denom = b.xc - a.xc;
      const t = denom > 1e-15 ? (xc - a.xc) / denom : 0;
      return a.cp + t * (b.cp - a.cp);
    }
  }
  return sorted[sorted.length - 1].cp;
}

export function compareCfdSurfaceCpAgainstReference(
  cfdSamples: readonly AirfoilCpPoint[],
  expSamples: readonly AirfoilCpPoint[]
): SurfaceCpComparisonMetrics {
  const sortedCfd = [...cfdSamples].sort((a, b) => a.xc - b.xc);
  const sortedExp = [...expSamples].sort((a, b) => a.xc - b.xc);
  const betaPgM03 = Math.sqrt(1 - 0.3 * 0.3);

  let sumSq = 0;
  let sumSqPg = 0;
  let maxAbs = 0;
  for (const exp of sortedExp) {
    const cfdCp = interpolateSurfaceCp(sortedCfd, exp.xc);
    const err = cfdCp - exp.cp;
    const errPg = cfdCp - exp.cp * betaPgM03;
    sumSq += err * err;
    sumSqPg += errPg * errPg;
    if (Math.abs(err) > maxAbs) maxAbs = Math.abs(err);
  }

  let cfdMin = sortedCfd[0];
  for (const p of sortedCfd) if (p.cp < cfdMin.cp) cfdMin = p;
  let expMin = sortedExp[0];
  for (const p of sortedExp) if (p.cp < expMin.cp) expMin = p;

  return {
    pointCount: sortedExp.length,
    rmseCp: Math.sqrt(sumSq / Math.max(sortedExp.length, 1)),
    maxAbsDeltaCp: maxAbs,
    prandtlGlauertM03RmseCp: Math.sqrt(sumSqPg / Math.max(sortedExp.length, 1)),
    cfdMinCp: cfdMin.cp,
    expMinCp: expMin.cp,
    cfdMinCpXc: cfdMin.xc,
    expMinCpXc: expMin.xc,
    cfdTrailingEdgeCp: sortedCfd[sortedCfd.length - 1].cp,
    expTrailingEdgeCp: sortedExp[sortedExp.length - 1].cp
  };
}
