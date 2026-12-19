/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-070: Independent CFD Verification Engine
 */

import { pureSha256 } from '../../../../polyfills/crypto';
import {
  EquationSetIdentity,
  DiscretizationIdentity,
  ExpectedCFDIdentities,
  ResidualDefinition,
  SpatialOrderResult,
  TemporalOrderResult,
  MeshIndependenceResult,
  ReferenceComparisonResult,
  SymmetryResult,
  PeriodicityResult,
  ReplayVerificationResult
} from './VerificationTypes';

export interface IndependentVerificationResult {
  readonly isValid: boolean;
  readonly identitiesPassed: boolean;
  readonly physicsIdentityPassed: boolean;
  readonly materialIdentityPassed: boolean;
  readonly bcIdentityPassed: boolean;
  readonly icIdentityPassed: boolean;
  readonly meshIdentityPassed: boolean;
  readonly solverIdentityPassed: boolean;
  readonly residualDefinitionPassed: boolean;
  readonly dimensionalPassed: boolean;
  readonly diagnostics: string[];
}

const VALID_RESIDUAL_NORMS = new Set(['L1', 'L2', 'LINF']);

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(v => canonicalize(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',')}}`;
}

function isCleanNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0 && val === val.trim();
}

export class IndependentCFDVerifier {
  public static computeIdentityHash(spec: Record<string, unknown>): string {
    if (!spec || typeof spec !== 'object' || Object.keys(spec).length === 0) {
      throw new Error('CFD_IDENTITY_SPEC_INVALID: Specification must be a non-empty object.');
    }
    return pureSha256(canonicalize(spec));
  }

  private static verifyHashIdentity(
    label: string,
    actual: unknown,
    expected: string | undefined,
    diagnostics: string[]
  ): boolean {
    if (!isCleanNonEmptyString(actual)) {
      diagnostics.push(`${label} Verification Failure: hash is missing, empty, or malformed`);
      return false;
    }
    if (expected !== undefined) {
      if (!isCleanNonEmptyString(expected)) {
        diagnostics.push(`${label} Verification Failure: expected reference hash is invalid`);
        return false;
      }
      if (actual !== expected) {
        diagnostics.push(`${label} Verification Failure: hash mismatch`);
        return false;
      }
    }
    return true;
  }

  private static verifyResidualDefinition(
    actual: ResidualDefinition | undefined,
    expected: ResidualDefinition | undefined,
    diagnostics: string[]
  ): boolean {
    if (!actual || typeof actual !== 'object') {
      diagnostics.push('ResidualDefinition Verification Failure: definition is missing');
      return false;
    }
    if (!VALID_RESIDUAL_NORMS.has(actual.norm)) {
      diagnostics.push(`ResidualDefinition Verification Failure: unsupported norm '${String(actual.norm)}'`);
      return false;
    }
    if (!isCleanNonEmptyString(actual.normalization)) {
      diagnostics.push('ResidualDefinition Verification Failure: normalization scheme is missing or malformed');
      return false;
    }
    if (!Number.isFinite(actual.tolerance) || actual.tolerance <= 0) {
      diagnostics.push('ResidualDefinition Verification Failure: tolerance must be finite and > 0');
      return false;
    }
    if (expected !== undefined) {
      if (
        actual.norm !== expected.norm ||
        actual.normalization !== expected.normalization ||
        Math.abs(actual.tolerance - expected.tolerance) > 1e-18
      ) {
        diagnostics.push('ResidualDefinition Verification Failure: definition mismatch against expected contract');
        return false;
      }
    }
    return true;
  }

  public static verify(
    eq: EquationSetIdentity,
    disc: DiscretizationIdentity,
    expectedEqHash: string,
    expectedDiscHash: string,
    expectedIdentities?: ExpectedCFDIdentities
  ): IndependentVerificationResult {
    const diagnostics: string[] = [];

    if (!eq || typeof eq !== 'object' || !disc || typeof disc !== 'object') {
      diagnostics.push('Independent Verification Failure: equation or discretization descriptor is missing');
      return {
        isValid: false,
        identitiesPassed: false,
        physicsIdentityPassed: false,
        materialIdentityPassed: false,
        bcIdentityPassed: false,
        icIdentityPassed: false,
        meshIdentityPassed: false,
        solverIdentityPassed: false,
        residualDefinitionPassed: false,
        dimensionalPassed: false,
        diagnostics
      };
    }

    let identitiesPassed = true;
    let dimensionalPassed = true;

    // 1. Structural Identity checks
    if (!isCleanNonEmptyString(eq.equationHash) || eq.equationHash !== expectedEqHash) {
      identitiesPassed = false;
      diagnostics.push('Independent Verification Failure: governing equation hash mismatch');
    }
    if (!isCleanNonEmptyString(disc.discretizationHash) || disc.discretizationHash !== expectedDiscHash) {
      identitiesPassed = false;
      diagnostics.push('Independent Verification Failure: discretization scheme hash mismatch');
    }

    // 2. Extended Identity & Residual Contract checks
    const physicsIdentityPassed = this.verifyHashIdentity(
      'PhysicsIdentity',
      eq.physicsHash,
      expectedIdentities?.physicsHash,
      diagnostics
    );
    const materialIdentityPassed = this.verifyHashIdentity(
      'MaterialIdentity',
      eq.materialHash,
      expectedIdentities?.materialHash,
      diagnostics
    );
    const bcIdentityPassed = this.verifyHashIdentity(
      'BcIdentity',
      eq.bcHash,
      expectedIdentities?.bcHash,
      diagnostics
    );
    const icIdentityPassed = this.verifyHashIdentity(
      'IcIdentity',
      eq.icHash,
      expectedIdentities?.icHash,
      diagnostics
    );
    const meshIdentityPassed = this.verifyHashIdentity(
      'MeshIdentity',
      disc.meshHash,
      expectedIdentities?.meshHash,
      diagnostics
    );
    const solverIdentityPassed = this.verifyHashIdentity(
      'SolverIdentity',
      disc.solverHash,
      expectedIdentities?.solverHash,
      diagnostics
    );
    const residualDefinitionPassed = this.verifyResidualDefinition(
      disc.residualDefinition,
      expectedIdentities?.residualDefinition,
      diagnostics
    );

    // 3. Dimensional consistency check
    if (!Array.isArray(eq.variables) || eq.variables.length === 0) {
      dimensionalPassed = false;
      diagnostics.push('Dimensional Verification Failure: variable list is empty');
    }

    const isValid =
      identitiesPassed &&
      physicsIdentityPassed &&
      materialIdentityPassed &&
      bcIdentityPassed &&
      icIdentityPassed &&
      meshIdentityPassed &&
      solverIdentityPassed &&
      residualDefinitionPassed &&
      dimensionalPassed;

    return {
      isValid,
      identitiesPassed,
      physicsIdentityPassed,
      materialIdentityPassed,
      bcIdentityPassed,
      icIdentityPassed,
      meshIdentityPassed,
      solverIdentityPassed,
      residualDefinitionPassed,
      dimensionalPassed,
      diagnostics
    };
  }

  /**
   * Computes observed spatial convergence order p = ln(e_coarse / e_fine) / ln(h_coarse / h_fine)
   * across refined mesh spacings (sorted coarse-to-fine internally).
   */
  public static verifySpatialOrder(
    errors: readonly number[],
    gridSpacings: readonly number[],
    expectedOrder: number,
    tolerance: number = 0.25
  ): SpatialOrderResult {
    const diagnostics: string[] = [];
    if (
      !Array.isArray(errors) ||
      !Array.isArray(gridSpacings) ||
      errors.length < 2 ||
      errors.length !== gridSpacings.length ||
      !Number.isFinite(expectedOrder) ||
      expectedOrder <= 0 ||
      !Number.isFinite(tolerance) ||
      tolerance < 0
    ) {
      diagnostics.push('SpatialOrder Failure: invalid input arrays, expectedOrder, or tolerance');
      return { passed: false, observedOrder: NaN, expectedOrder, orderError: NaN, isMonotonic: false, diagnostics };
    }

    const pairs: Array<{ h: number; e: number }> = [];
    for (let i = 0; i < errors.length; i++) {
      const h = gridSpacings[i];
      const e = errors[i];
      if (!Number.isFinite(h) || h <= 0 || !Number.isFinite(e) || e <= 0) {
        diagnostics.push(`SpatialOrder Failure: non-positive or non-finite value at index ${i}`);
        return { passed: false, observedOrder: NaN, expectedOrder, orderError: NaN, isMonotonic: false, diagnostics };
      }
      pairs.push({ h, e });
    }

    // Sort strictly coarse -> fine (descending h)
    pairs.sort((a, b) => b.h - a.h);

    let isMonotonic = true;
    const pairwiseOrders: number[] = [];
    for (let i = 1; i < pairs.length; i++) {
      const prev = pairs[i - 1];
      const curr = pairs[i];
      if (curr.h >= prev.h) {
        diagnostics.push(`SpatialOrder Failure: duplicate grid spacing h=${curr.h}`);
        return { passed: false, observedOrder: NaN, expectedOrder, orderError: NaN, isMonotonic: false, diagnostics };
      }
      if (curr.e >= prev.e) {
        isMonotonic = false;
        diagnostics.push(`SpatialOrder Failure: non-monotonic error progression (${prev.e} -> ${curr.e})`);
      } else {
        const p = Math.log(prev.e / curr.e) / Math.log(prev.h / curr.h);
        pairwiseOrders.push(p);
      }
    }

    if (!isMonotonic || pairwiseOrders.length === 0) {
      return { passed: false, observedOrder: 0, expectedOrder, orderError: expectedOrder, isMonotonic: false, diagnostics };
    }

    const observedOrder = pairwiseOrders.reduce((s, v) => s + v, 0) / pairwiseOrders.length;
    const orderError = Math.abs(observedOrder - expectedOrder);
    const passed = Number.isFinite(observedOrder) && isMonotonic && orderError <= tolerance;

    if (!passed) {
      diagnostics.push(
        `SpatialOrder Failure: observedOrder=${observedOrder.toFixed(4)} deviates from expected=${expectedOrder} by ${orderError.toFixed(4)} > tol=${tolerance}`
      );
    }

    return { passed, observedOrder, expectedOrder, orderError, isMonotonic, diagnostics };
  }

  /**
   * Computes observed temporal convergence order q = ln(e_coarse / e_fine) / ln(dt_coarse / dt_fine)
   * with optional CFL stability check (0 < cfl <= 1.0).
   */
  public static verifyTemporalOrder(
    errors: readonly number[],
    timeSteps: readonly number[],
    expectedOrder: number,
    tolerance: number = 0.25,
    cflNumber?: number
  ): TemporalOrderResult {
    const base = this.verifySpatialOrder(errors, timeSteps, expectedOrder, tolerance);
    const diagnostics = [...base.diagnostics.map(d => d.replace(/^SpatialOrder/, 'TemporalOrder'))];

    let cflValid = true;
    if (cflNumber !== undefined) {
      if (!Number.isFinite(cflNumber) || cflNumber <= 0 || cflNumber > 1.0) {
        cflValid = false;
        diagnostics.push(`TemporalOrder Failure: CFL number ${cflNumber} violates stability range (0, 1.0]`);
      }
    }

    const passed = base.passed && cflValid;
    return {
      passed,
      observedOrder: base.observedOrder,
      expectedOrder: base.expectedOrder,
      orderError: base.orderError,
      isMonotonic: base.isMonotonic,
      cflValid,
      diagnostics
    };
  }

  /**
   * Self-contained Roache Grid Convergence Index (GCI) verification (no cross-module dependency on solvers/mesh/).
   */
  public static verifyMeshIndependence(
    fFine: number,
    fMedium: number,
    fCoarse: number,
    refinementRatio: number,
    maxGci: number = 0.05,
    safetyFactor: number = 1.25
  ): MeshIndependenceResult {
    const diagnostics: string[] = [];
    if (
      ![fFine, fMedium, fCoarse, refinementRatio, maxGci, safetyFactor].every(Number.isFinite) ||
      refinementRatio <= 1.0 ||
      maxGci <= 0 ||
      safetyFactor <= 0
    ) {
      diagnostics.push('MeshIndependence Failure: invalid or non-finite GCI parameters');
      return {
        passed: false,
        observedOrder: 0,
        richardsonExtrapolation: NaN,
        gciFine: Infinity,
        gciCoarse: Infinity,
        asymptoticRatio: NaN,
        isMonotonic: false,
        isAsymptotic: false,
        diagnostics
      };
    }

    const d21 = fMedium - fFine;
    const d32 = fCoarse - fMedium;
    const isMonotonic = d21 * d32 > 0 && Math.abs(d21) > 1e-15 && Math.abs(d32) > 1e-15;

    if (!isMonotonic) {
      diagnostics.push('MeshIndependence Failure: non-monotonic or stalled QoI sequence across grid levels');
      return {
        passed: false,
        observedOrder: 0,
        richardsonExtrapolation: NaN,
        gciFine: 1.0,
        gciCoarse: 1.0,
        asymptoticRatio: NaN,
        isMonotonic: false,
        isAsymptotic: false,
        diagnostics
      };
    }

    const observedOrder = Math.log(Math.abs(d32 / d21)) / Math.log(refinementRatio);
    if (!Number.isFinite(observedOrder) || observedOrder <= 0) {
      diagnostics.push(`MeshIndependence Failure: invalid observed order p=${observedOrder}`);
      return {
        passed: false,
        observedOrder,
        richardsonExtrapolation: NaN,
        gciFine: 1.0,
        gciCoarse: 1.0,
        asymptoticRatio: NaN,
        isMonotonic,
        isAsymptotic: false,
        diagnostics
      };
    }

    const rp = Math.pow(refinementRatio, observedOrder);
    const denom = rp - 1.0;
    const richardsonExtrapolation = fFine - d21 / denom;
    const eps21 = Math.abs(fFine) > 1e-15 ? Math.abs(d21 / fFine) : Math.abs(d21);
    const eps32 = Math.abs(fMedium) > 1e-15 ? Math.abs(d32 / fMedium) : Math.abs(d32);
    const gciFine = (safetyFactor * eps21) / denom;
    const gciCoarse = (safetyFactor * eps32) / denom;
    const asymptoticRatio = gciFine > 0 ? gciCoarse / (rp * gciFine) : NaN;
    const isAsymptotic = Number.isFinite(asymptoticRatio) && Math.abs(asymptoticRatio - 1.0) <= 0.15;

    const passed = isMonotonic && isAsymptotic && gciFine <= maxGci;
    if (!isAsymptotic) {
      diagnostics.push(`MeshIndependence Failure: asymptotic ratio ${asymptoticRatio.toFixed(4)} outside [0.85, 1.15]`);
    }
    if (gciFine > maxGci) {
      diagnostics.push(`MeshIndependence Failure: GCI_fine=${gciFine.toFixed(6)} exceeds threshold=${maxGci}`);
    }

    return {
      passed,
      observedOrder,
      richardsonExtrapolation,
      gciFine,
      gciCoarse,
      asymptoticRatio,
      isMonotonic,
      isAsymptotic,
      diagnostics
    };
  }

  /**
   * Compares a numerical field against an analytical/reference field using L1, L2, Linf, and relative L2 norms.
   */
  public static verifyReferenceComparison(
    numerical: readonly number[],
    reference: readonly number[],
    maxRelativeL2Error: number = 0.05
  ): ReferenceComparisonResult {
    const diagnostics: string[] = [];
    if (
      !Array.isArray(numerical) ||
      !Array.isArray(reference) ||
      numerical.length === 0 ||
      numerical.length !== reference.length ||
      !Number.isFinite(maxRelativeL2Error) ||
      maxRelativeL2Error < 0
    ) {
      diagnostics.push('ReferenceComparison Failure: invalid arrays, length mismatch, or negative threshold');
      return { passed: false, l1Error: Infinity, l2Error: Infinity, lInfError: Infinity, relativeL2Error: Infinity, diagnostics };
    }

    let sumAbs = 0;
    let sumSq = 0;
    let sumRefSq = 0;
    let maxDiff = 0;

    for (let i = 0; i < numerical.length; i++) {
      const n = numerical[i];
      const r = reference[i];
      if (!Number.isFinite(n) || !Number.isFinite(r)) {
        diagnostics.push(`ReferenceComparison Failure: non-finite value at index ${i}`);
        return { passed: false, l1Error: Infinity, l2Error: Infinity, lInfError: Infinity, relativeL2Error: Infinity, diagnostics };
      }
      const diff = Math.abs(n - r);
      sumAbs += diff;
      sumSq += diff * diff;
      sumRefSq += r * r;
      if (diff > maxDiff) maxDiff = diff;
    }

    const l1Error = sumAbs / numerical.length;
    const l2Error = Math.sqrt(sumSq / numerical.length);
    const lInfError = maxDiff;
    const refL2 = Math.sqrt(sumRefSq / numerical.length);
    const relativeL2Error = refL2 > 1e-15 ? l2Error / refL2 : l2Error;
    const passed = relativeL2Error <= maxRelativeL2Error;

    if (!passed) {
      diagnostics.push(
        `ReferenceComparison Failure: relative L2 error=${relativeL2Error.toExponential(4)} exceeds threshold=${maxRelativeL2Error}`
      );
    }

    return { passed, l1Error, l2Error, lInfError, relativeL2Error, diagnostics };
  }

  /**
   * Verifies geometric/field mirror symmetry across paired left/right samples.
   */
  public static verifySymmetry(
    field: readonly number[],
    mirrorField: readonly number[],
    tolerance: number = 1e-6
  ): SymmetryResult {
    const diagnostics: string[] = [];
    if (
      !Array.isArray(field) ||
      !Array.isArray(mirrorField) ||
      field.length === 0 ||
      field.length !== mirrorField.length ||
      !Number.isFinite(tolerance) ||
      tolerance < 0
    ) {
      diagnostics.push('Symmetry Failure: invalid arrays, length mismatch, or negative tolerance');
      return { passed: false, maxError: Infinity, rmsError: Infinity, diagnostics };
    }

    let maxError = 0;
    let sumSq = 0;
    for (let i = 0; i < field.length; i++) {
      const a = field[i];
      const b = mirrorField[i];
      if (!Number.isFinite(a) || !Number.isFinite(b)) {
        diagnostics.push(`Symmetry Failure: non-finite value at index ${i}`);
        return { passed: false, maxError: Infinity, rmsError: Infinity, diagnostics };
      }
      const err = Math.abs(a - b);
      if (err > maxError) maxError = err;
      sumSq += err * err;
    }

    const rmsError = Math.sqrt(sumSq / field.length);
    const passed = maxError <= tolerance;
    if (!passed) {
      diagnostics.push(`Symmetry Failure: maxError=${maxError.toExponential(4)} exceeds tolerance=${tolerance}`);
    }

    return { passed, maxError, rmsError, diagnostics };
  }

  /**
   * Verifies periodic boundary matching for field values (and optionally normal gradients).
   */
  public static verifyPeriodicity(
    leftValues: readonly number[],
    rightValues: readonly number[],
    tolerance: number = 1e-6,
    leftGradients?: readonly number[],
    rightGradients?: readonly number[]
  ): PeriodicityResult {
    const diagnostics: string[] = [];
    if (
      !Array.isArray(leftValues) ||
      !Array.isArray(rightValues) ||
      leftValues.length === 0 ||
      leftValues.length !== rightValues.length ||
      !Number.isFinite(tolerance) ||
      tolerance < 0
    ) {
      diagnostics.push('Periodicity Failure: invalid boundary arrays, length mismatch, or negative tolerance');
      return { passed: false, maxError: Infinity, rmsError: Infinity, gradientMaxError: Infinity, diagnostics };
    }

    let maxError = 0;
    let sumSq = 0;
    for (let i = 0; i < leftValues.length; i++) {
      const l = leftValues[i];
      const r = rightValues[i];
      if (!Number.isFinite(l) || !Number.isFinite(r)) {
        diagnostics.push(`Periodicity Failure: non-finite boundary value at index ${i}`);
        return { passed: false, maxError: Infinity, rmsError: Infinity, gradientMaxError: Infinity, diagnostics };
      }
      const err = Math.abs(l - r);
      if (err > maxError) maxError = err;
      sumSq += err * err;
    }

    let gradientMaxError = 0;
    if (leftGradients !== undefined || rightGradients !== undefined) {
      if (
        !Array.isArray(leftGradients) ||
        !Array.isArray(rightGradients) ||
        leftGradients.length !== leftValues.length ||
        rightGradients.length !== rightValues.length
      ) {
        diagnostics.push('Periodicity Failure: gradient array length mismatch');
        return { passed: false, maxError, rmsError: Math.sqrt(sumSq / leftValues.length), gradientMaxError: Infinity, diagnostics };
      }
      for (let i = 0; i < leftGradients.length; i++) {
        const lg = leftGradients[i];
        const rg = rightGradients[i];
        if (!Number.isFinite(lg) || !Number.isFinite(rg)) {
          diagnostics.push(`Periodicity Failure: non-finite boundary gradient at index ${i}`);
          return { passed: false, maxError, rmsError: Math.sqrt(sumSq / leftValues.length), gradientMaxError: Infinity, diagnostics };
        }
        const gErr = Math.abs(lg - rg);
        if (gErr > gradientMaxError) gradientMaxError = gErr;
      }
    }

    const rmsError = Math.sqrt(sumSq / leftValues.length);
    const passed = maxError <= tolerance && gradientMaxError <= tolerance;
    if (!passed) {
      diagnostics.push(
        `Periodicity Failure: maxError=${maxError.toExponential(4)}, gradientMaxError=${gradientMaxError.toExponential(4)} (tol=${tolerance})`
      );
    }

    return { passed, maxError, rmsError, gradientMaxError, diagnostics };
  }

  /**
   * Deterministically replays verify() twice and checks SHA-256 canonical digest identity
   * (and optionally validates against a previously recorded digest for tamper detection).
   */
  public static replay(
    eq: EquationSetIdentity,
    disc: DiscretizationIdentity,
    expectedEqHash: string,
    expectedDiscHash: string,
    expectedIdentities?: ExpectedCFDIdentities,
    recordedDigest?: string
  ): ReplayVerificationResult {
    const diagnostics: string[] = [];

    const run1 = this.verify(eq, disc, expectedEqHash, expectedDiscHash, expectedIdentities);
    const run2 = this.verify(eq, disc, expectedEqHash, expectedDiscHash, expectedIdentities);

    const run1Digest = pureSha256(
      canonicalize({ eq, disc, expectedEqHash, expectedDiscHash, expectedIdentities: expectedIdentities ?? null, result: run1 })
    );
    const run2Digest = pureSha256(
      canonicalize({ eq, disc, expectedEqHash, expectedDiscHash, expectedIdentities: expectedIdentities ?? null, result: run2 })
    );

    const deterministicMatch = run1Digest === run2Digest && run1.isValid === run2.isValid;
    if (!deterministicMatch) {
      diagnostics.push('Replay Failure: non-deterministic digest mismatch between repeated runs');
    }

    let recordedDigestMatched = true;
    if (recordedDigest !== undefined) {
      if (!isCleanNonEmptyString(recordedDigest)) {
        recordedDigestMatched = false;
        diagnostics.push('Replay Failure: recorded digest is empty or malformed');
      } else if (run1Digest !== recordedDigest) {
        recordedDigestMatched = false;
        diagnostics.push(`Replay Failure: digest mismatch against recorded baseline`);
      }
    }

    const passed = deterministicMatch && recordedDigestMatched;

    return {
      passed,
      deterministicMatch,
      recordedDigestMatched,
      run1Digest,
      run2Digest,
      run1Valid: run1.isValid,
      run2Valid: run2.isValid,
      diagnostics
    };
  }
}
