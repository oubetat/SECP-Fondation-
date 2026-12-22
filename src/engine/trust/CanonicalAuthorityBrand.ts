/**
 * SECP Industrial OS v2 — Browser-Safe Canonical Trust Authority Brand Registry
 *
 * Mission: SECP-CANONICAL-TRUST-CONSUMPTION-CONTRACT-ENFORCEMENT-001
 *
 * Pure TypeScript (zero Node.js `crypto` imports) so both Node and browser-bundled
 * consumers (`HardAcceptanceGate350`, `SimulationCertificateEngine`, UI dashboards)
 * can reject duck-typed / spoofed `trustAuthority` objects using WeakMap branding.
 *
 * Security invariant:
 * - Cannot register a brand claiming `environment === 'PRODUCTION'` with
 *   `backendStatus === 'PROVISIONED'` or `externalRootAnchorVerified === true`
 *   in this unprovisioned runtime.
 * - Does NOT create a second trust authority or producer registry.
 *
 * KNOWN LIMITATION (current unprovisioned runtime — fail-closed by design):
 * 1. `externalRootAnchorVerified` is hardcoded to `false` for all registered authorities.
 * 2. `isProductionAuthoritative` ALWAYS returns `false` for every authority candidate.
 * 3. `PRODUCTION` authorities with `backendStatus === 'PROVISIONED'` or
 *    `externalRootAnchorVerified === true` are unconditionally rejected.
 * 4. Global `authorityId` uniqueness is NOT enforced here (multiple ephemeral `TEST_ONLY`
 *    instances share the default ID `SECP-TEST-ONLY-TRUST-AUTHORITY` across test suites);
 *    instance identity is isolated strictly via the private `WeakMap`.
 *
 * REQUIRED CHANGES WHEN REAL PKI/KMS/HSM IS PROVISIONED:
 * - Update BOTH `CanonicalAuthorityBrand.ts` and `TrustedProducerAuthority.ts` together
 *   (never relax the guard with a bare boolean environment variable alone).
 * - Verify the external root anchor cryptographically before storing
 *   `externalRootAnchorVerified: record.externalRootAnchorVerified`.
 * - Enforce global `authorityId` uniqueness for `PRODUCTION` authorities against the
 *   provisioned external registry/KMS key namespace.
 * - Re-verify `validateCanonicalAuthorityPort` consumers and Gate350 bindings.
 */

import type {
  EvidenceTrustAuthorityPort,
  TrustBackendStatus,
  TrustEnvironmentScope
} from './TrustedProducerAuthorityTypes';

export interface CanonicalAuthorityBrandRecord {
  readonly authorityId: string;
  readonly environment: TrustEnvironmentScope;
  readonly backendStatus: TrustBackendStatus;
  readonly externalRootAnchorVerified: boolean;
}

const CANONICAL_AUTHORITY_BRANDS = new WeakMap<object, CanonicalAuthorityBrandRecord>();

/**
 * Registers an authentic `TrustedProducerAuthority` instance in the canonical WeakMap.
 * Enforces the same unprovisioned-runtime guard as `TrustedProducerAuthority`'s constructor.
 */
export function registerCanonicalAuthorityBrand(
  instance: object,
  record: CanonicalAuthorityBrandRecord
): void {
  if (!instance || typeof instance !== 'object') {
    throw new Error('Cannot brand non-object trust authority instance.');
  }
  if (CANONICAL_AUTHORITY_BRANDS.has(instance)) {
    throw new Error('Trust authority instance is already branded.');
  }
  if (
    record.environment === 'PRODUCTION' &&
    (record.backendStatus === 'PROVISIONED' || record.externalRootAnchorVerified === true)
  ) {
    throw new Error(
      `Security violation: Cannot register PROVISIONED or externally anchored PRODUCTION authority '${record.authorityId}' without verified external PKI/KMS/HSM infrastructure.`
    );
  }
  if (record.environment === 'TEST_ONLY' && record.backendStatus !== 'TEST_ONLY') {
    throw new Error(
      `Security violation: TEST_ONLY authority '${record.authorityId}' must use backendStatus='TEST_ONLY'.`
    );
  }
  if (record.environment === 'PRODUCTION' && record.backendStatus !== 'UNAVAILABLE') {
    throw new Error(
      `Security violation: PRODUCTION authority '${record.authorityId}' must fail closed to backendStatus='UNAVAILABLE'.`
    );
  }

  // Intentionally stored as false in this unprovisioned runtime; see KNOWN LIMITATION header.
  CANONICAL_AUTHORITY_BRANDS.set(
    instance,
    Object.freeze({
      authorityId: record.authorityId,
      environment: record.environment,
      backendStatus: record.backendStatus,
      externalRootAnchorVerified: false
    })
  );
}

/**
 * Verifies that an authority candidate is an authentic instance constructed by
 * `TrustedProducerAuthority` (cannot be forged via duck-typed objects or cloned JSON).
 */
export function isCanonicalTrustedProducerAuthority(
  candidate: unknown
): candidate is EvidenceTrustAuthorityPort {
  return Boolean(candidate && typeof candidate === 'object' && CANONICAL_AUTHORITY_BRANDS.has(candidate));
}

/**
 * Retrieves the immutable canonical brand metadata for a verified authority instance.
 */
export function getCanonicalAuthorityBrand(candidate: unknown): CanonicalAuthorityBrandRecord | undefined {
  if (!candidate || typeof candidate !== 'object') {
    return undefined;
  }
  return CANONICAL_AUTHORITY_BRANDS.get(candidate);
}

export interface CanonicalAuthorityPortValidation {
  readonly valid: boolean;
  readonly trustAuthorityId?: string;
  readonly environment?: TrustEnvironmentScope;
  readonly backendStatus: TrustBackendStatus;
  readonly isProductionAuthoritative: boolean;
  readonly reason?: string;
}

/**
 * Validates any runtime `trustAuthority` candidate passed into a consumer
 * (gate, certification engine, verifier, API, or UI).
 * Strictly rejects spoofed duck-typed objects, prototype clones, Proxies,
 * throwing `getStatus()` implementations, and inconsistent status claims.
 *
 * @returns `isProductionAuthoritative: false` for ALL authorities in the current
 *          unprovisioned runtime until external PKI/KMS/HSM is provisioned and
 *          this module is updated alongside `TrustedProducerAuthority.ts`.
 */
export function validateCanonicalAuthorityPort(candidate: unknown): CanonicalAuthorityPortValidation {
  if (candidate === undefined || candidate === null) {
    return Object.freeze({
      valid: false,
      backendStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      reason: 'No canonical TrustedProducerAuthority supplied.'
    });
  }
  if (!isCanonicalTrustedProducerAuthority(candidate)) {
    return Object.freeze({
      valid: false,
      backendStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      reason: 'Non-canonical or spoofed trustAuthority rejected (missing WeakMap brand).'
    });
  }

  const brand = getCanonicalAuthorityBrand(candidate);
  const statusFn = (candidate as unknown as { getStatus?: () => Record<string, unknown> }).getStatus;
  if (!brand || typeof statusFn !== 'function') {
    return Object.freeze({
      valid: false,
      backendStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      reason: 'Canonical trustAuthority missing brand record or getStatus().'
    });
  }

  let status: Record<string, unknown>;
  try {
    status = statusFn.call(candidate);
  } catch (err) {
    return Object.freeze({
      valid: false,
      backendStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      reason: `Trust authority getStatus() threw: ${err instanceof Error ? err.message : String(err)}`
    });
  }
  if (
    !status ||
    status.authorityId !== brand.authorityId ||
    status.environment !== brand.environment ||
    status.backendStatus !== brand.backendStatus ||
    (status.isProductionAuthoritative === true && !brand.externalRootAnchorVerified)
  ) {
    return Object.freeze({
      valid: false,
      backendStatus: 'UNAVAILABLE',
      isProductionAuthoritative: false,
      reason: 'Trust authority status consistency check failed against canonical brand.'
    });
  }

  const isProductionAuthoritative =
    brand.environment === 'PRODUCTION' &&
    brand.backendStatus === 'PROVISIONED' &&
    brand.externalRootAnchorVerified === true &&
    status.isProductionAuthoritative === true;

  return Object.freeze({
    valid: true,
    trustAuthorityId: brand.authorityId,
    environment: brand.environment,
    backendStatus: brand.backendStatus,
    isProductionAuthoritative
  });
}
