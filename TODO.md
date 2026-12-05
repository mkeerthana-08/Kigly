# KIGLY — Master Engineering Plan & To-Do List

> **Tagline:** "A little care, wherever you are."
> **Source Blueprint:** `KIGLY_End_to_End_Project_Blueprint.txt` (v1.0, 4 Dec 2026)
> **Engineering Standard:** `engineer.skill` — **Tier 3 (Critical)**
> **Status:** Planning complete (Phase 0–5 skeleton); ready to execute one step at a time.

---

## 0. Engineering Framing (Tier 3)

### Why Tier 3
KIGLY handles user authentication, cross-device authorization and revocation, private personal messages and images, internet-facing APIs/WebSockets, an OS-level Windows background agent, and Android push/background delivery. Mistakes in auth, device revocation, storage permissions, or message delivery contracts are high-blast-radius and expensive to roll back.

### Target Outcome & Measurable Success Criteria
1. **Account & Session Security:** Argon2id password hashing; short-lived JWT access tokens (15 min) + rotating refresh tokens; rate-limited auth/pairing/upload endpoints (`429` + `Retry-After`).
2. **One-Time Device Pairing:** Single-use, cryptographically random pairing code (stored hashed, 120 s TTL, rate-limited) + mandatory owner approval showing requesting device name and platform.
3. **Reliable Real-Time & Offline Messaging:** Explicit state machine (`sending` -> `sent` -> `delivered` -> `read` | `failed`); client-generated `clientMessageId` for idempotency (zero duplicate messages on reconnect); server-side pending queue delivered on reconnect; `delivered` set only after recipient device ACK.
4. **Private Image Sharing:** Magic-byte MIME validation (JPEG, PNG, WebP), configurable 10 MB limit, safe thumbnails, private object storage with short-lived presigned URLs (no permanent public URLs).
5. **Transparent Windows Background Agent:** Receives events while main UI window is closed, stores pending items locally (atomic writes), respects OS notifications/DND, runs as least-privilege user process (never hidden, never admin), provides visible Tray **Pause / Exit / Uninstall** controls.
6. **Instant Revocation:** Revoking a device invalidates its refresh/device tokens, disconnects active Socket.IO sessions immediately, and blocks subsequent API/download calls.

### Explicit Non-Goals (MVP)
- Stealth monitoring, keylogging, screenshots, camera/microphone access, or bypassing OS DND/battery/permission controls.
- Permanent public URLs for user images.
- Voice notes, PDFs/general files, short videos, macOS/iOS native clients (deferred to Post-MVP).
- Full E2EE in Milestone 1 unless explicitly chosen in ADR-005 (if deferred, clearly disclose server-mediated encryption-in-transit + strict access control, and design the E2EE seam before public launch).

### Verified Environment Facts (`probe_env.py`, 5 Dec 2026)
- **OS:** Windows 11 (`Windows-11-10.0.26300-SP0`, AMD64), NTFS (case-insensitive), UTF-8 stdout.
- **Installed & Verified:** `node v24.15.0`, `npm 11.12.1`, `python 3.13.5`, `pip 25.1.1`, `uv 0.12.7`, `git 2.52.0`, `docker 29.8.0`, `dotnet 9.0.304`.
- **Missing:** `pnpm`, `yarn`, `go`, `cargo`, `mvn`, `gradle`.
- **Not Yet Verified:** Outbound network access in sandbox, Docker daemon running state, local/Atlas MongoDB, Android SDK / emulator / physical Android device.

---

## 1. Master To-Do Checklist (Execute One Step at a Time)

### Phase A — Engineering Governance, Decisions & Local Infrastructure (Pre-Code Gate)
- [x] **A1.** Read blueprint (`KIGLY_End_to_End_Project_Blueprint.txt`) and probe local environment (`probe_env.py`).
- [x] **A2.** Scaffold Tier 3 engineering docs (`docs/design-note.md`, `docs/task-state.md`) with data-flow diagram, STRIDE threat model, simulation checklist, pre-mortem, and longevity review.
- [x] **A3.** Write Architecture Decision Records (`docs/adr/`):
  - `ADR-001`: Monorepo layout & TypeScript backend/web stack (`apps/api`, `apps/web`, `apps/windows-agent`, `apps/android`, `packages/shared`) + MongoDB/Mongoose.
  - `ADR-002`: Auth & device revocation model (Argon2id, 15m JWT + device-bound rotating refresh token, active Socket.IO eviction).
  - `ADR-003`: Private object storage & image pipeline (S3-compatible: MinIO in local Docker, S3/R2 in prod; presigned URLs + magic-byte validation).
  - `ADR-004`: Windows Background Agent architecture (Python 3.13 + `python-socketio` + `pystray` + Windows notifications + SQLite local cache).
  - `ADR-005`: Privacy, retention & E2EE roadmap (MVP transport+ACL disclosure + E2EE seam before public launch).
- [x] **A4.** Initialize Git repository, `.gitignore`, `.env.example`, `.npmrc`, `.editorconfig`, `SECURITY.md`, root `package.json`, `tsconfig.base.json`, and `docker-compose.yml` (MongoDB + MinIO + Mailpit) for zero-config local startup.
- [x] **A5.** Define shared API & Socket.IO contracts (`packages/shared` constants, types, state machines, magic-byte/boundary validators + 8 passing unit tests). *(Note: GitHub Actions CI & lockfile will be finalized when `npm install` runs in Slice 1.)*

### Phase B — Slice 1: Walking Skeleton (Backend + Web Dashboard + Auth)
- [x] **B1.** Bootstrap `apps/api` (Node.js 24 TypeScript HTTP server, typed startup config, structured secret-redacting logger, atomic `KiglyStore` + rate limiter). *(Zero-dependency Node stdlib core; MongoDB adapter seam ready for Docker/Atlas.)*
- [x] **B2.** Implement Account System:
  - `POST /api/auth/register` (email + password hashed with memory-hard `scrypt`)
  - `POST /api/auth/verify-email` (hashed single-use verification token)
  - `POST /api/auth/login`, `POST /api/auth/refresh` (token rotation + family reuse detection), `POST /api/auth/logout`
  - `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`
  - Rate limiting on all auth endpoints (`429` + `Retry-After`) and append-only `AuditLog` events.
- [x] **B3.** Implement Account Management routes (`GET /api/account/me`, `PATCH /api/account/password`, `POST /api/account/logout-all`, `GET /api/account/activity`, `DELETE /api/account`).
- [x] **B4.** Bootstrap `apps/web` (React + Vite + TypeScript) with KIGLY warm visual identity (soft lavender, blush pink, warm white, deep charcoal, light/dark mode, accessible contrast, and swappable `KiglyLogo` placeholder for the user's future logo).
- [x] **B5.** Build Web Auth & Onboarding screens (Login, Register, Email Verification, Forgot/Reset Password, Home & Settings/Account/Activity view) connected to `apps/api` via `KiglyApiClient`.
- [x] **B6.** **Slice 1 Verification Gate:** 17/17 tests passing (`packages/shared`, `apps/api` crypto/store/auth/account/rate-limit/reuse-detection, and `apps/web` `KiglyApiClient` E2E against live server); documented in `docs/steps/step-02-walking-skeleton-auth.md`. *(Note: `vite build` for `apps/web` awaits `npm install` in an online shell.)*

### Phase C — Slice 2: One-Time Device Pairing & Device Dashboard
- [x] **C1.** Implement `Device` and `PairingSession` models (`KiglyStore` v2) with hashed pairing codes, hashed claim secrets, and device-scoped refresh token revocation.
- [x] **C2.** Implement Device & Pairing REST endpoints + rate limiting:
  - `POST /api/pairing/create` (cryptographically random 6-digit code, stored SHA-256 hashed, 120 s TTL)
  - `GET /api/pairing/pending`
  - `POST /api/pairing/redeem` (5/min rate limit, creates pending approval request, emits `pairing:requested`)
  - `POST /api/pairing/approve`, `POST /api/pairing/reject`, and `POST /api/pairing/claim` (timing-safe `claimSecret` + single-use device token issuance)
  - `GET /api/devices`, `PATCH /api/devices/:deviceId` (rename), `DELETE /api/devices/:deviceId` (revoke), `POST /api/devices/heartbeat`.
- [x] **C3.** Implement RFC 6455 WebSocket gateway (`/ws`) with header or first-frame auth, real-time presence (`device:online`, `device:offline`, `pairing:requested`, `pairing:approved`, `device:revoked`), immediate socket eviction (`4001`), and live `DEVICE_REVOKED` check on REST & refresh.
- [x] **C4.** Build Web `DevicesPanel` (online/offline vs last-active distinction, Add Device 120 s countdown, incoming Pairing Approval prompt, Rename & Revoke confirmation) and "Connect a device" mode in `AuthScreen`.
- [x] **C5.** **Slice 2 Verification Gate:** Integration & negative security tests (`pairing-and-devices.test.ts` + `api-client.test.ts`) verifying expiry, single-use, brute-force `429`, IDOR isolation, WebSocket events, and instant revocation; documented in `docs/steps/step-03-device-pairing-and-revocation.md`.

### Phase D — Slice 3: Real-Time Text Messaging, History & Offline Queue
- [x] **D1.** Implement `Conversation`, `Message`, `DeliveryReceipt`, `ContactInvite`, and `ContactConnection` models (`KiglyStore` v3) with unique idempotency index (`conversationId`, `senderUserId`, `clientMessageId`) and monotonic `seq`.
- [x] **D2.** Implement Messaging REST + WebSocket flows:
  - `GET /api/conversations`, `POST /api/conversations` (self-devices or accepted contacts only)
  - `POST /api/messages` (idempotent by `clientMessageId`; emits `message:new` to online recipient devices; starts in `sent`)
  - `GET /api/conversations/:conversationId/messages` (cursor pagination + `?q=` search)
  - `POST /api/messages/:messageId/ack-delivered` & `PATCH /api/messages/:messageId/read` (honors `readReceiptsEnabled`; emits `message:delivered` / `message:read`)
  - `DELETE /api/messages/:messageId` (soft delete + `message:deleted`).
- [x] **D3.** Implement Offline Delivery Queue & Reconnect Sync (`GET /api/messages/pending` returning undelivered items per `deviceId` in `seq` order, zero duplicates after ACK) and `purgeExpiredMessages` retention helper (`30d` / `90d` / `manual`).
- [x] **D4.** Build Contacts & Invitations (`POST /api/contacts/invite`, `POST /api/contacts/redeem`, `GET /api/contacts`, `accept`/`reject`/`block`/friendly `nickname`/`remove` — prevents messaging unapproved users with `403 CONTACT_REQUIRED`).
- [x] **D5.** Build Web `ChatsPanel` & `Home` Quick Actions (`apps/web/src/pages/ChatsPanel.tsx`) with conversations list, contact invite/accept UI, search, reply-to, delete, and delivery/read badges.
- [x] **D6.** **Slice 3 Verification Gate:** 21/21 automated tests passing (`messaging-and-contacts.test.ts` + `api-client.test.ts`) covering contact gating, idempotency, live receipts, offline reconnect queue, search, soft delete, IDOR isolation, and retention purge; documented in `docs/steps/step-04-messaging-contacts-offline-queue.md`.

### Phase E — Slice 4: Private Image Sharing
- [x] **E1.** Implement `Attachment` model (`KiglyStore` v4) and `PrivateObjectStorage` (`ObjectStoragePort` with path-traversal containment and HMAC-signed 120 s upload/download tokens; S3/MinIO adapter seam ready).
- [x] **E2.** Implement Attachment endpoints & security controls:
  - `POST /api/attachments/upload-authorisation` (10 MiB limit, JPEG/PNG/WebP allowlist, blocks SVG/executables)
  - `PUT /api/attachments/upload/:token` (streaming byte-limit check)
  - `POST /api/attachments/complete` (magic-byte inspection via `detectImageMimeFromBytes`, rejects & deletes spoofed files, SHA-256 checksum, attaches to idempotent `image` message + emits `attachment:available`)
  - `GET /api/attachments/:attachmentId/download-authorisation` & `GET /api/attachments/download/:token` (participant IDOR check, 120 s signed link, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`)
  - `DELETE /api/attachments/:attachmentId` & `purgeOrphanPendingAttachments`. *(Note: dedicated resized thumbnail generation via `sharp` deferred to online dependency install.)*
- [x] **E3.** Build Web `SharePanel` (`apps/web/src/pages/SharePanel.tsx`) and in-chat image preview in `ChatsPanel` (preview, cancelable upload, authorized image view, clear recipient-copy retention notice).
- [x] **E4.** **Slice 4 Verification Gate:** 24/24 tests passing (`attachments.test.ts` + `api-client.test.ts`) verifying valid PNG/JPEG, spoofed `.exe` rejection, >10 MiB rejection, SVG rejection, signed URL expiry/tampering, IDOR isolation, orphan cleanup, and path-traversal block; documented in `docs/steps/step-05-private-image-sharing.md`.

### Phase F — Slice 5: Windows Background Agent (Milestone 1 Target!)
- [x] **F1.** Bootstrap `apps/windows-agent` (`pyproject.toml`, `README.md`, zero-dependency Python 3.13 core + optional `pystray`/`Pillow` tray enhancement, SQLite WAL local inbox).
- [x] **F2.** Implement secure Windows pairing (`pair --code`) & Windows DPAPI credential protection (`WindowsDpapiCredentialStore` via `CryptProtectData`/`CryptUnprotectData` — zero plaintext tokens on disk, non-admin).
- [x] **F3.** Implement persistent RFC 6455 WebSocket client (`ws_client.py`) with capped exponential backoff + jitter, offline catch-up sync (`/api/messages/pending`), atomic SQLite deduplication, private image download, `ack-delivered`, and immediate halt + credential wipe on `device:revoked` / `4001`.
- [x] **F4.** Implement Windows Toast Notifications (`WindowsToastNotifier` via env-var-safe WinRT Toast) respecting `enabled`, `show_preview`, `sound_enabled`, `paused`, `quiet_hours`, and OS Focus/DND without hidden bypasses.
- [x] **F5.** Implement visible System Tray / Control Window (`tray.py`: `pystray` or stdlib `tkinter` window) + CLI (`cli.py`) exposing **Open Dashboard**, **Pause / Resume**, **Start at Sign-in (opt-in HKCU)**, **Exit**, and **Disconnect & Uninstall**.
- [x] **F6.** **Milestone 1 Verification Gate (Windows-to-Windows E2E):** `python -X dev -W error -m unittest discover -s apps/windows-agent/tests -v` (4/4 passed, including live spawned Node API E2E for pairing, offline catch-up, live text + PNG image receiving while UI closed, `delivered` ACK, and revocation); appended to `KIGLY_PROGRESS_AND_CODE_DOCS.txt`.

### Phase G — Slice 6: Notification Center, Preferences & Privacy Controls
- [x] **G1.** Implement `NotificationPreference` & `NotificationHistory` (`KiglyStore` v5) + `GET/PATCH /api/settings/notifications`, `GET /api/notifications/history`, `POST /api/notifications/read-all`, and `settings:notifications_updated` real-time sync (with `WindowsAgent` sync support).
- [x] **G2.** Build Web `NotificationsPanel` (`apps/web/src/pages/NotificationsPanel.tsx`: history, quiet hours, preview/sound/category toggles, per-contact mute) and enhance `Settings` in `DashboardShell.tsx` (retention `30d/90d/manual`, read receipts toggle, JSON data export via `GET /api/account/export`, Background operation & About section, and full storage blob purge in `DELETE /api/account`).
- [x] **G3.** **Slice 6 Verification Gate:** 26/26 Node tests + 4/4 Python tests passing (`notifications-and-privacy.test.ts` + `api-client.test.ts`) verifying quiet-hours suppression without message loss, preview hiding, invalid timezone/time rejection, data export without secrets, and blob deletion on account delete; appended to `KIGLY_PROGRESS_AND_CODE_DOCS.txt`.

### Phase H — Slice 7: Android Application (React Native + FCM)
- [x] **H1.** Probed local Android environment (`android`, `adb`, `emulator`, `gradle` not installed; `C:\Users\LENOVO\AppData\Local\Android\Sdk` absent) and scaffolded `apps/android` (React Native 0.76 + TypeScript + `AndroidManifest.xml` with `INTERNET`, `POST_NOTIFICATIONS`, optional `CAMERA` only, `usesCleartextTraffic="false"`).
- [x] **H2.** Implement secure Android token storage (`EncryptedStorageAdapter` + `InMemoryTokenStorage`), Auth screens, and Device Pairing (6-digit code + `kigly://pair?code=` QR URI parser in `AuthAndPairScreen.tsx`).
- [x] **H3.** Implement `MainAppScreen.tsx` & `KiglyAndroidClient` (devices, conversations, messaging, offline sync, and honest Android battery/Doze/DND notice).
- [x] **H4.** Integrate minimal-payload Firebase Cloud Messaging (FCM) wake architecture:
  - Backend (`push-dispatcher.ts`, `POST/DELETE /api/devices/push-token`, `messages.ts`, `attachments.ts`) sends wake-only `{ type: "kigly_wake", event: "message_available", conversationId, messageId }` with zero message text or image URLs, and clears `pushToken` on device revocation.
  - Android `handleFcmWakeEvent` authenticates, fetches pending items over HTTPS, ACKs `delivered`, respects user preferences, and wipes storage on `401 DEVICE_REVOKED`.
- [x] **H5.** **Slice 7 Client & API Verification Gate:** 28/28 Node tests passing (`android-client.test.ts` E2E against live API); appended to `KIGLY_PROGRESS_AND_CODE_DOCS.txt`. *(Note: Native Android APK Gradle build & physical phone/emulator FCM wake test remain unverified until Android SDK + `google-services.json` are configured.)*

### Phase I — Slice 8: Security Hardening, Verification Gate & Release Readiness
- [x] **I1.** Run full security, bug-analyzer & readability audit across all modules (`quick_scan.py`, `scan_risks.py`, `check_readability.py`), fix 3 real defects (sender self-ACK/self-read bug, incomplete account-deletion conversation/message purge, global pairing rate limit + CSPRNG client ID fallback), and add regression tests.
- [x] **I2.** Run static/hygiene checks (`node --check`, `python -X dev -W error -m unittest`, `hygiene_scan.py` -> 0 high findings; `code-like-pro` readability cleanup on Windows agent).
- [x] **I3.** Add Windows Background Agent PyInstaller packaging script + SHA-256 checksum (`apps/windows-agent/scripts/build_windows_exe.ps1`) and Android release build instructions (`apps/android/README.md`).
- [x] **I4.** Complete documentation & operational readiness:
  - Verified [README.md](README.md) quickstart & layout
  - Runbooks (`docs/runbooks/01–03`)
  - [SECURITY.md](SECURITY.md) & [docs/PRIVACY.md](docs/PRIVACY.md)
  - [docs/readiness-checklist.md](docs/readiness-checklist.md), [docs/DEBT.md](docs/DEBT.md), [code-exp.md](code-exp.md), and [KIGLY_PROGRESS_AND_CODE_DOCS.txt](KIGLY_PROGRESS_AND_CODE_DOCS.txt).
- [x] **I5.** Run `gate_report.py --execute` against `docs/gate-report.json` to generate machine-verified `docs/verification-report.md`. *(Cloud deployment, MongoDB/S3 setup, online `vite build`, and Android APK build remain pending an online/SDK environment per `docs/DEBT.md`.)*

---

## 2. How We Will Continue (One Step at a Time)
1. Confirm any open architectural choices in **Phase A** (e.g., TypeScript vs JS, local Docker MongoDB+MinIO vs cloud, E2EE in MVP vs Post-MVP).
2. Complete **A2–A5** (Design Note, ADRs, local Docker & repo foundation).
3. Build and verify **Slices 1 through 8** sequentially—each slice must pass its verification gate before moving to the next.
