# Step 1 Documentation: Project Governance, Architecture Docs & Shared Foundation

**Date:** 2026-12-05
**Checklist Covered:** `TODO.md` Phase A (`A1`–`A5`)

---

## 1. What Was Built in This Step

Before writing application servers or UI code, we completed the **Tier 3 Engineering Pre-Code Gate** (`engineer.skill` Phases 0–5) and created the monorepo foundation:

1. **Governance & Architecture Docs:**
   * `docs/design-note.md` — Full Tier 3 design note covering goals, non-goals, measurable success criteria, verified environment facts, system data-flow diagram, failure-mode table, STRIDE threat model, pre-mortem, and longevity review.
   * `docs/task-state.md` — Living state file recording decisions, verified facts, and next steps.
   * `docs/adr/0001` through `0005` — Immutable Architecture Decision Records explaining *why* we chose the TypeScript + Python monorepo, Argon2id + 15-min JWT + device-bound rotating refresh tokens, S3/MinIO private storage, least-privilege Windows tray agent, and the MVP TLS/ACL disclosure + E2EE seam.
2. **Isolated Repository & Local Infrastructure:**
   * Initialized an isolated Git repo inside `Kigly/` (`git init`) so work here does not mix with sibling directories in `Project/`.
   * `.gitignore` — Excludes `.env`, keys, `node_modules/`, `.venv/`, logs, and local SQLite/Docker data.
   * `.npmrc` — Enables npm supply-chain hardening (`min-release-age=7`, `ignore-scripts=true`, `save-exact=true`).
   * `.env.example` — Documents every backend, MongoDB, JWT, MinIO/S3, SMTP, and Vite variable with non-production dev defaults.
   * `docker-compose.yml` — Pinned images for MongoDB `7.0.15`, MinIO, and Mailpit (local email testing).
   * `package.json` & `tsconfig.base.json` — Root npm workspace (`packages/*`, `apps/*`) with strict TypeScript compiler flags (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
3. **Shared Contracts & Validators (`packages/shared`):**
   * `packages/shared/src/constants.ts` — Canonical enums (`DEVICE_PLATFORMS`, `MESSAGE_STATES`, `PAIRING_STATUSES`, `RETENTION_POLICIES`, `ALLOWED_IMAGE_MIMES`), size/TTL limits (`10 MiB` max image, `120 s` pairing code & signed URL TTL), Socket.IO event names (`SOCKET_EVENTS`), and the KIGLY warm lavender/blush/warm-white color palette (`BRAND_THEME`).
   * `packages/shared/src/types.ts` — TypeScript interfaces for `UserProfile`, `DeviceRecord`, `PairingSessionSummary`, `ConversationRecord`, `MessageRecord` (including the `encryptionMode` / `encryptedPayload` E2EE seam), `DeliveryReceiptRecord`, `AttachmentRecord`, `NotificationPreferenceRecord`, and `ApiErrorBody`.
   * `packages/shared/src/state-machine.ts` — Pure transition guards (`canTransitionMessageState`, `canTransitionPairingState`) that prevent invalid state jumps (such as marking a message `read` before `delivered`, or reusing a `used`/`rejected` pairing session).
   * `packages/shared/src/validation.ts` — Strict boundary validators (`validateEmail`, `validatePassword`, `validateDeviceName`, `validatePlatform`, `validatePairingCode`, `validateMessageText`) and **`detectImageMimeFromBytes(bytes)`**, which inspects actual binary file headers (`FF D8 FF` for JPEG, `89 50 4E 47 0D 0A 1A 0A` for PNG, `RIFF....WEBP` for WebP) instead of trusting file extensions.
   * `packages/shared/test/shared.test.ts` — 8 automated unit tests covering every validator, state machine invariant, spoofed-executable rejection, and socket event contract.

---

## 2. How the Code Works (Key Design Explanations)

### Why `packages/shared` Uses Zero External Dependencies
- Both `apps/api` and `apps/web` (and later `apps/android`) import `@kigly/shared` so validation rules, limits, and state transitions never drift apart.
- Keeping `packages/shared` dependency-free means it runs directly on Node 24's built-in TypeScript execution (`node --test`) with zero install friction or supply-chain exposure.

### Why `canTransitionMessageState` Matters
- Blueprint Section 4.4 explicitly warns: *"Do not mark a message as delivered merely because the server accepted it. The receiving device should acknowledge successful receipt."*
- `canTransitionMessageState` enforces `sending -> sent -> delivered -> read` in code so `sent -> read` or backward regressions (`delivered -> sent`) are rejected anywhere the guard is called.

### Why `detectImageMimeFromBytes` Matters
- Blueprint Section 4.5 requires validating *"actual file content, not just the filename."*
- Checking magic bytes rejects spoofed files (for example, a Windows `.exe` starting with `MZ` renamed to `photo.jpg`) before thumbnailing or delivery.

---

## 3. How to Verify This Step

Run the shared unit tests:
```powershell
node --test packages/shared/test/shared.test.ts
```
Expected result: `8` tests pass, `0` fail.

Run the syntax check and security hygiene scan:
```powershell
node --check packages/shared/src/index.ts
python engineer.skill/engineer/scripts/hygiene_scan.py . --exclude engineer.skill bug-analyzer.skill code-like-pro.skill --fail-on high
```

---

## 4. Next Step
**Step 2 (Phase B — Slice 1):** Build the **Walking Skeleton** — `apps/api` (Node/Express/Mongoose/Argon2id/JWT auth + `/health`) and `apps/web` (React/Vite with KIGLY's warm lavender/blush UI, swappable logo placeholder, and Register/Verify/Login flow).
