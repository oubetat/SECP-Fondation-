/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-069: Independent Mesh Independence Verifier
 */

import { pureSha256 } from '../../../../polyfills/crypto';
import { MeshFamily, MeshLevel } from './MeshTypes';

export interface ExpectedMeshIdentities {
  readonly geometryHash?: string;
  readonly physicsHash?: string;
  readonly bcHash?: string;
  readonly solverHash?: string;
}

export interface IndependentMeshVerificationResult {
  readonly isValid: boolean;
  readonly systematicRefinementPassed: boolean;
  readonly geometryConsistencyPassed: boolean;
  readonly physicsConsistencyPassed: boolean;
  readonly bcConsistencyPassed: boolean;
  readonly solverConsistencyPassed: boolean;
  readonly diagnostics: string[];
}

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

export class IndependentMeshVerifier {
  public static computeIdentityHash(spec: Record<string, unknown>): string {
    if (!spec || typeof spec !== 'object' || Object.keys(spec).length === 0) {
      throw new Error('IDENTITY_SPEC_INVALID: Identity specification must be a non-empty object.');
    }
    return pureSha256(canonicalize(spec));
  }

  private static verifyIdentityConsistency(
    label: string,
    familyHash: unknown,
    levels: readonly MeshLevel[],
    levelField: 'physicsHash' | 'bcHash' | 'solverHash' | null,
    expectedHash: string | undefined,
    diagnostics: string[]
  ): boolean {
    if (typeof familyHash !== 'string' || familyHash.trim() === '' || familyHash !== familyHash.trim()) {
      diagnostics.push(`${label} hash is missing, empty, or malformed`);
      return false;
    }

    if (expectedHash !== undefined) {
      if (typeof expectedHash !== 'string' || expectedHash.trim() === '' || expectedHash !== expectedHash.trim()) {
        diagnostics.push(`Expected ${label} reference hash is missing or malformed`);
        return false;
      }
      if (familyHash !== expectedHash) {
        diagnostics.push(`${label} hash mismatch: actual='${familyHash}', expected='${expectedHash}'`);
        return false;
      }
    }

    if (levelField !== null) {
      for (let i = 0; i < levels.length; i++) {
        const lvlHash = levels[i][levelField];
        if (lvlHash !== undefined) {
          if (typeof lvlHash !== 'string' || lvlHash.trim() === '' || lvlHash !== lvlHash.trim()) {
            diagnostics.push(`${label} hash on level ${i} (${levels[i].meshId}) is empty or malformed`);
            return false;
          }
          if (lvlHash !== familyHash) {
            diagnostics.push(
              `${label} drift detected at level ${i} (${levels[i].meshId}): level='${lvlHash}', family='${familyHash}'`
            );
            return false;
          }
        }
      }
    }

    return true;
  }

  public static verify(
    family: MeshFamily,
    expectedRatio: number,
    expectedIdentities?: ExpectedMeshIdentities
  ): IndependentMeshVerificationResult {
    const diagnostics: string[] = [];

    if (!family || typeof family !== 'object' || !Array.isArray(family.levels) || family.levels.length === 0) {
      diagnostics.push('Mesh family is missing or has no mesh levels');
      return {
        isValid: false,
        systematicRefinementPassed: false,
        geometryConsistencyPassed: false,
        physicsConsistencyPassed: false,
        bcConsistencyPassed: false,
        solverConsistencyPassed: false,
        diagnostics
      };
    }

    const levels = family.levels;

    // 1. Identity Consistency Checks (Geometry, Physics, Boundary Conditions, Solver)
    const geometryConsistencyPassed = this.verifyIdentityConsistency(
      'Geometry',
      family.geometryHash,
      levels,
      null,
      expectedIdentities?.geometryHash,
      diagnostics
    );

    const physicsConsistencyPassed = this.verifyIdentityConsistency(
      'Physics',
      family.physicsHash,
      levels,
      'physicsHash',
      expectedIdentities?.physicsHash,
      diagnostics
    );

    const bcConsistencyPassed = this.verifyIdentityConsistency(
      'BoundaryCondition',
      family.bcHash,
      levels,
      'bcHash',
      expectedIdentities?.bcHash,
      diagnostics
    );

    const solverConsistencyPassed = this.verifyIdentityConsistency(
      'Solver',
      family.solverHash,
      levels,
      'solverHash',
      expectedIdentities?.solverHash,
      diagnostics
    );

    // 2. Systematic Refinement Check
    let systematicRefinementPassed = Number.isFinite(expectedRatio) && expectedRatio > 1.0 && levels.length >= 2;
    if (!systematicRefinementPassed) {
      diagnostics.push(`Invalid refinement configuration: expectedRatio=${expectedRatio}, levels=${levels.length}`);
    } else {
      for (let i = 1; i < levels.length; i++) {
        const coarseLength = levels[i - 1].characteristicLength;
        const fineLength = levels[i].characteristicLength;
        if (!Number.isFinite(coarseLength) || !Number.isFinite(fineLength) || coarseLength <= 0 || fineLength <= 0) {
          systematicRefinementPassed = false;
          diagnostics.push(`Invalid characteristicLength at level ${i - 1}/${i}`);
          continue;
        }
        const ratio = coarseLength / fineLength;
        if (Math.abs(ratio - expectedRatio) > 0.05) {
          systematicRefinementPassed = false;
          diagnostics.push(
            `Non-systematic refinement ratio detected between level ${i - 1} and level ${i}: actual=${ratio}, expected=${expectedRatio}`
          );
        }
      }
    }

    const isValid =
      systematicRefinementPassed &&
      geometryConsistencyPassed &&
      physicsConsistencyPassed &&
      bcConsistencyPassed &&
      solverConsistencyPassed;

    return {
      isValid,
      systematicRefinementPassed,
      geometryConsistencyPassed,
      physicsConsistencyPassed,
      bcConsistencyPassed,
      solverConsistencyPassed,
      diagnostics
    };
  }
}
