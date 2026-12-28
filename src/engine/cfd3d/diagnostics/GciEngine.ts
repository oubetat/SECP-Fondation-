/**
 * SECP Industrial OS v2 — CFD GCI Engine
 * Performs Richardson Extrapolation and calculates Grid Convergence Index (GCI).
 * Based on Roache (1994) / ASME V&V 20-2009.
 * FORENSIC CONTRACT COMPLIANT: Explicit separation of computed, numericallyValid, meshConverged, and validated states.
 */

export interface GciData {
  phi: number[];      // Solution values (Fine [0], Medium [1], Coarse [2])
  h: number[];        // Grid spacing or characteristic length
  r: number[];        // Refinement ratios r21 = h2/h1, r32 = h3/h2
}

export interface GciResult {
  p_order: number;           // Apparent order of accuracy
  phi_extrapolated: number;  // Richardson extrapolated value
  gci_fine: number;         // GCI for the fine grid (%)
  gciFineFraction: number;   // GCI fine grid fraction (0..1)
  gciFinePercent: number;    // GCI fine grid percentage (0..100)
  gci_medium: number;       // GCI for the medium grid (%)
  asymptoticCheck: number;  // Should be close to 1.0
  eps21: number;
  eps32: number;
  monotonicityRatio: number;
}

export interface GridSolutionEvidence {
  meshHash: string;
  solutionStateHash: string;
  geometryHash?: string;
  canonicalGeometryId?: string;
  boundaryConditionSignature?: string;
  convectionScheme?: string;
  turbulenceScheme?: string;
  wallTreatmentCompatible?: boolean;
  forceStabilityPassed?: boolean;
  firstLayerHeight?: number;
  maxAspectRatio?: number;
  CL: number;
  CD?: number;
  Cm?: number;
  converged: boolean;
  iterations: number;
  cells: number;
  faces: number;
  characteristicLength: number;
  cpDistribution?: { x: number; cp: number; side: 'upper' | 'lower' }[];
  cfDistribution?: { x: number; cf: number; side: 'upper' | 'lower' }[];
  yPlus?: { min: number; max: number; mean: number };
  continuationCL?: number;
  continuationDelta?: number;
  determinismPassed?: boolean;
}

export interface StrictGciContractData {
  coarse: GridSolutionEvidence;
  medium: GridSolutionEvidence;
  fine: GridSolutionEvidence;
  refinementRatios: {
    r21: number;
    r32: number;
  };
  /** Observable scalar to audit ('CL' | 'CD' | 'Cm'). Defaults to 'CL'. */
  observable?: 'CL' | 'CD' | 'Cm';
  /** Minimum allowable refinement ratio r21, r32 (ASME V&V 20 suggests >= 1.3; strict hard floor default 1.2). */
  minRefinementRatio?: number;
  /** Require wallTreatmentCompatible === true on all 3 turbulent grid levels (default true if provided on any level). */
  requireWallTreatmentCompatible?: boolean;
  /** Require self-similar radial firstLayerHeight scaling h1_medium > h1_fine when firstLayerHeight is supplied. */
  requireSelfSimilarWallSpacing?: boolean;
  /** Optional physical case evidence bundle; physicalCaseStatus defaults strictly to UNPROVEN unless all real physical checks are supplied and true. */
  physicalEvidence?: {
    steadyRansConverged: boolean;
    wallTreatmentCompatible: boolean;
    experimentalReferenceMatched: boolean;
  };
}

export interface StrictGciReport {
  computed: boolean;         // GCI arithmetic was successfully executed
  numericallyValid: boolean; // Inputs are finite, independent, unique, converged, and mathematically admissible
  meshConverged: boolean;    // Solutions demonstrate acceptable monotonic grid convergence
  validated: boolean;        // Complete numerical GCI contract passed (computed && numericallyValid && meshConverged)
  valid: boolean;            // Backward compatibility alias (= validated)
  contractValidationStatus: 'GCI_CONTRACT_PASS' | 'GCI_CONTRACT_FAIL';
  physicalCaseStatus: 'GCI_PHYSICAL_CASE_VALIDATED' | 'UNPROVEN';
  physicalQualificationNote: string;
  observable: 'CL' | 'CD' | 'Cm';
  prerequisitesPassed: boolean;
  prerequisiteFailureReasons: string[];
  rejectionReason?: string;
  coarse: {
    meshHash: string;
    solutionStateHash: string;
    CL: number;
    converged: boolean;
    iterations: number;
  };
  medium: {
    meshHash: string;
    solutionStateHash: string;
    CL: number;
    converged: boolean;
    iterations: number;
  };
  fine: {
    meshHash: string;
    solutionStateHash: string;
    CL: number;
    converged: boolean;
    iterations: number;
  };
  refinementRatios: {
    r21: number;
    r32: number;
  };
  observedOrder: number;
  extrapolatedCL: number;
  extrapolatedObservable: number;
  gciFine: number;
  gciFineFraction: number;
  gciFinePercent: number;
  asymptoticRange: number;
  monotonicityRatio: number;
}

export class GciEngine {
  public static calculate(data: GciData): GciResult {
    const { phi, r } = data;
    const f1 = phi[0]; // Fine
    const f2 = phi[1]; // Medium
    const f3 = phi[2]; // Coarse
    const r21 = r[0];
    const r32 = r[1];

    // 1. Apparent order of accuracy (p)
    const eps32 = f3 - f2;
    const eps21 = f2 - f1;
    const monotonicityRatio = Math.abs(eps32) > 1e-12 ? eps21 / eps32 : 0;

    let p = 2.0;
    if (Math.abs(eps21) > 1e-12 && Math.abs(eps32) > 1e-12) {
      const ratio = Math.abs(eps32 / eps21);
      p = Math.abs(Math.log(ratio) / Math.log(r21));
    }
    if (isNaN(p) || !isFinite(p) || p <= 0) p = 2.0;

    // 2. Extrapolated value
    const denom = Math.pow(r21, p) - 1;
    const phi_ext = Math.abs(denom) > 1e-12 ? f1 + (f1 - f2) / denom : f1;

    // 3. GCI
    const safetyFactor = 1.25; // ASME recommendation for 3+ grids
    const ea21 = Math.abs((f1 - f2) / Math.max(Math.abs(f1), 1e-12));
    const gciFineFraction = Math.abs(denom) > 1e-12 ? (safetyFactor * ea21) / denom : 0;
    const gci_fine = gciFineFraction * 100;
    const gciFinePercent = gci_fine;

    const denom32 = Math.pow(r32, p) - 1;
    const ea32 = Math.abs((f2 - f3) / Math.max(Math.abs(f2), 1e-12));
    const gci_medium = Math.abs(denom32) > 1e-12 ? (safetyFactor * ea32) / denom32 * 100 : 0;

    // 4. Asymptotic check
    const asymptoticCheck = (gci_fine > 1e-12) ? gci_medium / (Math.pow(r21, p) * gci_fine) : 1.0;

    return {
      p_order: p,
      phi_extrapolated: phi_ext,
      gci_fine,
      gciFineFraction,
      gciFinePercent,
      gci_medium,
      asymptoticCheck,
      eps21,
      eps32,
      monotonicityRatio
    };
  }

  public static evaluateStrictContract(data: StrictGciContractData): StrictGciReport {
    const { coarse, medium, fine, refinementRatios } = data;
    const observable = data.observable ?? 'CL';
    const minRatio = data.minRefinementRatio ?? 1.2;

    const extractObs = (g: GridSolutionEvidence): number => {
      if (observable === 'CD') return g.CD ?? Number.NaN;
      if (observable === 'Cm') return g.Cm ?? Number.NaN;
      return g.CL;
    };

    const phiFine = extractObs(fine);
    const phiMedium = extractObs(medium);
    const phiCoarse = extractObs(coarse);

    const prerequisiteFailureReasons: string[] = [];

    const emptyReport = (rejectionReason: string): StrictGciReport => ({
      computed: false,
      numericallyValid: false,
      meshConverged: false,
      validated: false,
      valid: false,
      contractValidationStatus: 'GCI_CONTRACT_FAIL',
      physicalCaseStatus: 'UNPROVEN',
      physicalQualificationNote: 'GCI contract prerequisites failed; physical qualification remains UNPROVEN.',
      observable,
      prerequisitesPassed: false,
      prerequisiteFailureReasons: prerequisiteFailureReasons.length > 0 ? prerequisiteFailureReasons : [rejectionReason],
      rejectionReason,
      coarse: { meshHash: coarse.meshHash, solutionStateHash: coarse.solutionStateHash, CL: coarse.CL, converged: coarse.converged, iterations: coarse.iterations },
      medium: { meshHash: medium.meshHash, solutionStateHash: medium.solutionStateHash, CL: medium.CL, converged: medium.converged, iterations: medium.iterations },
      fine: { meshHash: fine.meshHash, solutionStateHash: fine.solutionStateHash, CL: fine.CL, converged: fine.converged, iterations: fine.iterations },
      refinementRatios,
      observedOrder: 0,
      extrapolatedCL: 0,
      extrapolatedObservable: 0,
      gciFine: 0,
      gciFineFraction: 0,
      gciFinePercent: 0,
      asymptoticRange: 0,
      monotonicityRatio: 0
    });

    // 1. Strict Convergence & Uniqueness Checks
    if (!fine.converged) prerequisiteFailureReasons.push('GRID_FINE_NOT_CONVERGED');
    if (!medium.converged) prerequisiteFailureReasons.push('GRID_MEDIUM_NOT_CONVERGED');
    if (!coarse.converged) prerequisiteFailureReasons.push('GRID_COARSE_NOT_CONVERGED');
    if (fine.forceStabilityPassed === false || medium.forceStabilityPassed === false || coarse.forceStabilityPassed === false) {
      prerequisiteFailureReasons.push('FORCE_STABILITY_FAILED');
    }

    if (fine.meshHash === medium.meshHash || medium.meshHash === coarse.meshHash || fine.meshHash === coarse.meshHash) {
      prerequisiteFailureReasons.push('DUPLICATE_MESH_HASHES');
    }
    if (
      fine.solutionStateHash === medium.solutionStateHash ||
      medium.solutionStateHash === coarse.solutionStateHash ||
      fine.solutionStateHash === coarse.solutionStateHash
    ) {
      prerequisiteFailureReasons.push('DUPLICATE_SOLUTION_HASHES');
    }

    if (!Number.isFinite(phiFine) || !Number.isFinite(phiMedium) || !Number.isFinite(phiCoarse)) {
      prerequisiteFailureReasons.push(`NON_FINITE_OBSERVABLE_${observable}`);
    }

    // 2. Homogeneous Refinement Family & Documented Ratios
    if (
      !Number.isFinite(refinementRatios.r21) ||
      !Number.isFinite(refinementRatios.r32) ||
      refinementRatios.r21 < minRatio ||
      refinementRatios.r32 < minRatio
    ) {
      prerequisiteFailureReasons.push(
        `INSUFFICIENT_REFINEMENT_RATIO: r21=${refinementRatios.r21}, r32=${refinementRatios.r32}, min=${minRatio}`
      );
    }
    if (!(fine.cells > medium.cells && medium.cells > coarse.cells)) {
      prerequisiteFailureReasons.push(`NON_MONOTONIC_CELL_COUNTS: ${coarse.cells} -> ${medium.cells} -> ${fine.cells}`);
    }
    if (
      fine.canonicalGeometryId && medium.canonicalGeometryId && coarse.canonicalGeometryId &&
      (fine.canonicalGeometryId !== medium.canonicalGeometryId || medium.canonicalGeometryId !== coarse.canonicalGeometryId)
    ) {
      prerequisiteFailureReasons.push('INHOMOGENEOUS_GEOMETRY_FAMILY');
    }
    if (
      fine.boundaryConditionSignature && medium.boundaryConditionSignature && coarse.boundaryConditionSignature &&
      (fine.boundaryConditionSignature !== medium.boundaryConditionSignature || medium.boundaryConditionSignature !== coarse.boundaryConditionSignature)
    ) {
      prerequisiteFailureReasons.push('INHOMOGENEOUS_BOUNDARY_CONDITIONS');
    }
    if (
      fine.convectionScheme && medium.convectionScheme && coarse.convectionScheme &&
      (fine.convectionScheme !== medium.convectionScheme || medium.convectionScheme !== coarse.convectionScheme)
    ) {
      prerequisiteFailureReasons.push('INHOMOGENEOUS_CONVECTION_SCHEME');
    }
    if (
      fine.turbulenceScheme && medium.turbulenceScheme && coarse.turbulenceScheme &&
      (fine.turbulenceScheme !== medium.turbulenceScheme || medium.turbulenceScheme !== coarse.turbulenceScheme)
    ) {
      prerequisiteFailureReasons.push('INHOMOGENEOUS_TURBULENCE_SCHEME');
    }

    // 3. Wall-Treatment Compatibility & Self-Similar Radial Spacing
    const hasWallCompatFlags =
      fine.wallTreatmentCompatible !== undefined ||
      medium.wallTreatmentCompatible !== undefined ||
      coarse.wallTreatmentCompatible !== undefined;
    if (data.requireWallTreatmentCompatible !== false && hasWallCompatFlags) {
      if (coarse.wallTreatmentCompatible !== true) prerequisiteFailureReasons.push('GRID_COARSE_WALL_TREATMENT_INCOMPATIBLE');
      if (medium.wallTreatmentCompatible !== true) prerequisiteFailureReasons.push('GRID_MEDIUM_WALL_TREATMENT_INCOMPATIBLE');
      if (fine.wallTreatmentCompatible !== true) prerequisiteFailureReasons.push('GRID_FINE_WALL_TREATMENT_INCOMPATIBLE');
    }

    const hasFirstLayerHeights =
      fine.firstLayerHeight !== undefined &&
      medium.firstLayerHeight !== undefined &&
      coarse.firstLayerHeight !== undefined;
    if (data.requireSelfSimilarWallSpacing !== false && hasFirstLayerHeights) {
      const hFine = fine.firstLayerHeight!;
      const hMed = medium.firstLayerHeight!;
      const hCoarse = coarse.firstLayerHeight!;
      if (!(hCoarse > hMed && hMed > hFine)) {
        prerequisiteFailureReasons.push(
          `NON_SELF_SIMILAR_FIRST_LAYER_HEIGHT: coarse=${hCoarse}, medium=${hMed}, fine=${hFine}`
        );
      }
    }

    if (prerequisiteFailureReasons.length > 0) {
      return emptyReport(prerequisiteFailureReasons.join('; '));
    }

    // 4. Perform GCI Calculations
    const calc = this.calculate({
      phi: [phiFine, phiMedium, phiCoarse],
      h: [fine.characteristicLength, medium.characteristicLength, coarse.characteristicLength],
      r: [refinementRatios.r21, refinementRatios.r32]
    });

    const computed = true;
    const numericallyValid = Number.isFinite(calc.p_order) && calc.p_order > 0 && Number.isFinite(calc.gci_fine);

    // 5. Mesh Convergence Evaluation (ASME V&V 20 Criteria)
    // Monotonic convergence requires 0 < R < 1, GCI_fine <= 10%, and 0.9 <= asymptoticRange <= 1.1
    const isMonotonic = calc.monotonicityRatio > 0 && calc.monotonicityRatio < 1.0;
    const isGciAcceptable = calc.gci_fine <= 10.0; // 10% fine grid uncertainty threshold
    const isAsymptoticValid = calc.asymptoticCheck >= 0.9 && calc.asymptoticCheck <= 1.1;

    const meshConverged = numericallyValid && isMonotonic && isGciAcceptable && isAsymptoticValid;

    let rejectionReason: string | undefined = undefined;
    if (!meshConverged) {
      const reasons: string[] = [];
      if (!numericallyValid) {
        reasons.push(`Invalid GCI arithmetic outcome (p=${calc.p_order}, gci=${calc.gci_fine})`);
      }
      if (!isMonotonic) {
        reasons.push(`Non-monotonic mesh convergence (R = ${calc.monotonicityRatio.toFixed(4)} ${calc.monotonicityRatio < 0 ? '[Oscillatory]' : '[Divergent]'})`);
      }
      if (!isGciAcceptable) {
        reasons.push(`Fine grid GCI (${calc.gci_fine.toFixed(2)}%) exceeds 10.0% threshold`);
      }
      if (!isAsymptoticValid) {
        reasons.push(`Asymptotic range ratio (${calc.asymptoticCheck.toFixed(4)}) outside [0.9, 1.1]`);
      }
      rejectionReason = reasons.join('; ');
    }

    const validated = computed && numericallyValid && meshConverged;
    const phys = data.physicalEvidence;
    const physicalValidated = Boolean(
      validated &&
      phys &&
      phys.steadyRansConverged === true &&
      phys.wallTreatmentCompatible === true &&
      phys.experimentalReferenceMatched === true
    );
    const physicalCaseStatus: 'GCI_PHYSICAL_CASE_VALIDATED' | 'UNPROVEN' =
      physicalValidated ? 'GCI_PHYSICAL_CASE_VALIDATED' : 'UNPROVEN';
    const physicalQualificationNote = physicalValidated
      ? 'Physical GCI case validated against converged steady RANS, compatible wall y+, and experimental reference.'
      : validated
        ? 'GCI_CONTRACT_PASS only: ASME V&V 20 three-grid arithmetic/contract checks passed, but physical case qualification remains UNPROVEN (requires converged physical steady/URANS runs, compatible wall y+, and matched experimental reference).'
        : 'GCI_CONTRACT_FAIL: Grid convergence contract unmet; physical qualification remains UNPROVEN.';

    return {
      computed,
      numericallyValid,
      meshConverged,
      validated,
      valid: validated, // Strict fail-closed alias
      contractValidationStatus: validated ? 'GCI_CONTRACT_PASS' : 'GCI_CONTRACT_FAIL',
      physicalCaseStatus,
      physicalQualificationNote,
      observable,
      prerequisitesPassed: true,
      prerequisiteFailureReasons: [],
      rejectionReason,
      coarse: { meshHash: coarse.meshHash, solutionStateHash: coarse.solutionStateHash, CL: coarse.CL, converged: coarse.converged, iterations: coarse.iterations },
      medium: { meshHash: medium.meshHash, solutionStateHash: medium.solutionStateHash, CL: medium.CL, converged: medium.converged, iterations: medium.iterations },
      fine: { meshHash: fine.meshHash, solutionStateHash: fine.solutionStateHash, CL: fine.CL, converged: fine.converged, iterations: fine.iterations },
      refinementRatios,
      observedOrder: calc.p_order,
      extrapolatedCL: observable === 'CL' ? calc.phi_extrapolated : fine.CL,
      extrapolatedObservable: calc.phi_extrapolated,
      gciFine: calc.gciFineFraction,
      gciFineFraction: calc.gciFineFraction,
      gciFinePercent: calc.gciFinePercent,
      asymptoticRange: calc.asymptoticCheck,
      monotonicityRatio: calc.monotonicityRatio
    };
  }

  /**
   * Generalized ASME V&V 20-2009 evaluation for arbitrary engineering scalars
   * (e.g. pressure drop, drag coefficient, mass imbalance) avoiding divide-by-zero on symmetric CL=0.
   */
  public static evaluateScalarContract(
    scalarName: string,
    phiFine: number,
    phiMedium: number,
    phiCoarse: number,
    r21: number,
    r32: number,
    convergedFine: boolean,
    convergedMedium: boolean,
    convergedCoarse: boolean
  ): {
    scalarName: string;
    computed: boolean;
    meshConverged: boolean;
    observedOrder: number;
    extrapolatedValue: number;
    gciFinePercent: number;
    monotonicityRatio: number;
    asymptoticRange: number;
    rejectionReason?: string;
  } {
    if (!convergedFine || !convergedMedium || !convergedCoarse) {
      return {
        scalarName,
        computed: false,
        meshConverged: false,
        observedOrder: 0,
        extrapolatedValue: 0,
        gciFinePercent: 0,
        monotonicityRatio: 0,
        asymptoticRange: 0,
        rejectionReason: 'One or more grid levels failed solver convergence.'
      };
    }

    const calc = this.calculate({
      phi: [phiFine, phiMedium, phiCoarse],
      h: [1.0, r21, r21 * r32],
      r: [r21, r32]
    });

    const isMonotonic = calc.monotonicityRatio > 0 && calc.monotonicityRatio < 1.0;
    const isGciAcceptable = calc.gci_fine <= 10.0;
    const isAsymptoticValid = calc.asymptoticCheck >= 0.9 && calc.asymptoticCheck <= 1.1;
    const meshConverged = isMonotonic && isGciAcceptable && isAsymptoticValid;

    let rejectionReason: string | undefined = undefined;
    if (!meshConverged) {
      const reasons: string[] = [];
      if (!isMonotonic) reasons.push(`Non-monotonic mesh convergence (R = ${calc.monotonicityRatio.toFixed(4)})`);
      if (!isGciAcceptable) reasons.push(`Fine grid GCI (${calc.gci_fine.toFixed(2)}%) exceeds 10.0% threshold`);
      if (!isAsymptoticValid) reasons.push(`Asymptotic range ratio (${calc.asymptoticCheck.toFixed(4)}) outside [0.9, 1.1]`);
      rejectionReason = reasons.join('; ');
    }

    return {
      scalarName,
      computed: true,
      meshConverged,
      observedOrder: calc.p_order,
      extrapolatedValue: calc.phi_extrapolated,
      gciFinePercent: calc.gciFinePercent,
      monotonicityRatio: calc.monotonicityRatio,
      asymptoticRange: calc.asymptoticCheck,
      rejectionReason
    };
  }
}

