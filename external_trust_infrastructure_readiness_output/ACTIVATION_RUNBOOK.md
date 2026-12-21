# SECP External Trust Infrastructure Deployment Specification & Activation Runbook

**Mission:** `SECP-EXTERNAL-TRUST-INFRASTRUCTURE-READINESS-AND-ACTIVATION-001`  
**Current Status:** `EXTERNAL AUTHORITY UNAVAILABLE` / `PRODUCTION TRUST QUALIFICATION: BLOCKED`

## 1. Environment Reality
This runtime is a single container (`overlayfs`, `uid=0`, no `/dev/tpm*`, no `/dev/kvm`, no Docker/Podman/`runsc`/`containerd`, no cloud CLIs, no KMS/HSM/WORM SDKs, and zero provisioned authority credentials). DNS resolves external cloud endpoints, but zero authenticated access or external resources exist.

## 2. Target Independent Production Architecture
1. **External Monotonic Authority Service** (separate cloud project/account from app host):
   - Asymmetric signing via Cloud KMS HSM / AWS KMS HSM / Vault Transit (private keys never leave HSM).
   - Monotonic counter backed by strongly consistent transactional storage enforcing `UNIQUE(store_id, monotonic_sequence)`, atomic `seq == current + 1`, and durable `seen_request_ids`.
   - Compliance-mode WORM object lock archive (GCS Bucket Lock / S3 Object Lock) storing every signed `SECP-MONOTONIC-CHECKPOINT-V1` receipt.
   - mTLS + short-lived Workload Identity / OIDC auth (no static long-lived API keys).
2. **External Clean-Container Runner** (isolated host/cluster):
   - `gVisor runsc`, rootless Podman, or GKE Sandbox executing pinned container digests (`@sha256:...`) with zero write access to app host storage.
   - Dedicated runner HSM/OIDC identity signing `SECP-EXT-CONTAINER-ATTEST-V1`.
3. **IAM Separation of Duties**:
   - App host: commit/verify checkpoints only (no WORM delete, no counter reset, no runner signing).
   - Runner host: sign container attestations only (no checkpoint counter write).
   - Security Officers: dual-control key rotation, revocation, and retention administration.

## 3. Required Environment Variable Names (Secret Manager / Workload Identity only)
- `SECP_MONOTONIC_AUTHORITY_ENDPOINT`
- `SECP_MONOTONIC_AUTHORITY_AUDIENCE`
- `SECP_MONOTONIC_AUTHORITY_KEY_ID`
- `SECP_MONOTONIC_WORM_BUCKET`
- `SECP_EXTERNAL_RUNNER_ENDPOINT`
- `SECP_EXTERNAL_RUNNER_ALLOWED_KEY_IDS`
- `SECP_TRUST_ENVIRONMENT=PRODUCTION`

## 4. Ordered Activation Steps
1. Provision separate Trust/Security project: HSM signing key, transactional monotonic DB, Compliance-mode WORM bucket.
2. Deploy external monotonic checkpoint service implementing `SECP-MONOTONIC-CHECKPOINT-V1`.
3. Deploy isolated clean-container runner with pinned images and dedicated attestation key.
4. Implement the real authenticated HTTPS/gRPC adapter in `src/engine/trust/` backed by the live endpoint.
5. Run live Phase 4 adversarial qualification (replay, stale sequence, conflicting digests, outage fail-closed, key rotation/revocation, cross-store/env replay, coordinated local rollback, real external container attestation).
6. Archive signed evidence in WORM storage and verify readback from an independent verifier host.
