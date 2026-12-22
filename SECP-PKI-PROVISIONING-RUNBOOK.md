# SECP PKI / KMS / HSM Provisioning Runbook

**Status:** Unprovisioned runtime (`backendStatus = 'UNAVAILABLE'`, `isProductionAuthoritative = false`, `Gate350 = NOT_CERTIFIED`).

This runbook documents the exact coordinated changes required when real external PKI / KMS / HSM infrastructure is provisioned. **Do NOT relax production guards using a bare boolean environment variable alone.**

## 1. Files Requiring Coordinated Modification

1. **`src/engine/trust/TrustedProducerAuthority.ts`**
   - Update constructor guard to accept `environment: 'PRODUCTION'` with `backendStatus: 'PROVISIONED'` and `externalRootAnchorVerified: true` **only** after verifying a real externally anchored root certificate / KMS / HSM handle.
   - Persist verified external root anchor state (`externalRootAnchorVerified`) instead of rejecting all provisioned production configurations.
   - Enforce global `authorityId` uniqueness for `PRODUCTION` authorities against the external registry / KMS key namespace.
   - Bind production signing/verification to the KMS/HSM client or verified certificate chain (never in-memory ephemeral test keys).

2. **`src/engine/trust/CanonicalAuthorityBrand.ts`**
   - Update `registerCanonicalAuthorityBrand` in lockstep with `TrustedProducerAuthority.ts` so `PRODUCTION + PROVISIONED` is accepted only when accompanied by verified external root-anchor proof.
   - Store the verified `record.externalRootAnchorVerified` boolean instead of hardcoded `false`.
   - Enforce global `authorityId` uniqueness for `PRODUCTION` instances while preserving isolated `WeakMap` branding for instance identity.

3. **`src/engine/trust/ExternalMonotonicTrustAuthorityContract.ts`**
   - Update `registerCanonicalMonotonicAuthorityBrand` in lockstep with an actual externally verified KMS/HSM/WORM/consensus monotonic backend.
   - Store the verified `record.externalServiceVerified` boolean instead of hardcoded `false`.
   - Emit `REJECTED_EXPIRED_RECEIPT` when verifying an otherwise valid receipt whose `validUntilIso` is in the past.

## 2. Files Requiring NO Contract Modification

- `src/engine/trust/CanonicalTrustConsumptionContract.ts` — already enforces all 6 semantic stages, hex/base64 signature format whitelist, uniform unknown-status rejection, explicit `hasSignatureBytes === true`, and `CERTIFIED + TEST_ONLY` contradiction blocking.
- Downstream consumers using `validateCanonicalAuthorityPort`, `validateExternalMonotonicAuthorityPort`, and `evaluateCanonicalTrustConsumption` (certification engines, verifiers, APIs, dashboards, and acceptance gates) — already derive `isProductionAuthoritative` strictly from the verified brand and 6-stage contract.

## 3. Mandatory Post-Provisioning Verification Matrix

- [ ] Valid production signature (ED25519 / ECDSA-P256-SHA256) under verified external root anchor -> `PASS`, `isProductionAuthoritative: true`, `eligibleForProductionCertification: true`.
- [ ] `TEST_ONLY` signature submitted to a `PRODUCTION` verifier -> `FAIL` / `BLOCKED_TEST_ONLY`.
- [ ] `REVOKED` producer or `REVOKED` key (even with `allowHistoricalRotatedKey: true`) -> `FAIL`.
- [ ] `ROTATED` key within its validity window with `allowHistoricalRotatedKey: true` -> `PASS`.
- [ ] Duck-typed, `Object.create(...)`, or `Proxy(...)` authority object (both `CanonicalAuthorityBrand` and `ExternalMonotonicTrustAuthorityContract`) -> rejected (`valid: false`, missing `WeakMap` brand).
- [ ] Duplicate `PRODUCTION` `authorityId` registration -> rejected.
- [ ] Double `revokeKey(...)` call on already-`REVOKED` key -> rejected (audit trail preserved).
- [ ] Monotonic anti-rollback tests: stale sequence -> `REJECTED_STALE_SEQUENCE`, conflicting digest at same sequence -> `REJECTED_CONFLICTING_SEQUENCE_DIGEST`, replayed `requestId` -> `REJECTED_REPLAYED_REQUEST`, expired receipt -> `REJECTED_EXPIRED_RECEIPT`, `TEST_ONLY` caller in `PRODUCTION` -> `REJECTED_TRUST_ELEVATION`.
- [ ] Deterministic historical replay using explicit `evaluationTimeMs` -> identical verdict across repeated runs.
- [ ] Re-run `CanonicalTrustConsumptionContract.test.ts`, `TrustContractMicroHardening.test.ts`, `ExternalMonotonicTrustAuthorityQualification.test.ts`, `ResidualLegacyTrustRemediation.test.ts`, and `HardAcceptanceGate350` checks before changing any certification status.

## 4. Phase 3 External KMS / Cloud HSM Activation Steps (Google Cloud KMS)

1. Provision an asymmetric signing key in Google Cloud KMS (or Cloud HSM protection level `HSM`) with algorithm `EC_SIGN_P256_SHA256`.
2. Grant the runtime service account least-privilege IAM role `roles/cloudkms.signerVerifier` on that key version only (never `roles/cloudkms.admin`).
3. Supply runtime environment variables via Secret Manager / Cloud Run env (never committed to source):
   - `SECP_KMS_KEY_VERSION_NAME=projects/<project>/locations/<region>/keyRings/<ring>/cryptoKeys/<key>/cryptoKeyVersions/<version>`
   - `SECP_KMS_ACCESS_TOKEN=<short-lived-oauth2-token>`
4. Register the SPKI public key PEM in `/api/db/trust/keys` (`ADMIN` role) — private keys never leave the KMS/HSM boundary.
5. Sign stored backups via `POST /api/db/backups/:backupId/sign` (`ADMIN`), verify certificates via `POST /api/db/trust/certificates/verify`, and commit anti-rollback checkpoints via `POST /api/db/trust/checkpoints` (`AUDITOR` / `ADMIN`).
6. Keep `isProductionAuthoritative: false` and `Gate350 = NOT_CERTIFIED` until external root CA anchor verification is completed and the 3 coordinated trust files in Section 1 are updated together.

