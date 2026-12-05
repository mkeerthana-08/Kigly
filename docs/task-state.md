# Task state: KIGLY

Updated: 2026-12-05. Keep this file current; it is the source of truth when context is long, reset or handed to someone else.

## Goal and success criteria
Build KIGLY ("A little care, wherever you are.") per `KIGLY_End_to_End_Project_Blueprint.txt` at Tier 3 rigor:
- Secure account registration/login/verification/reset
- One-time pairing codes (2-min expiry, hashed, single-use, owner approval)
- Real-time & offline text messaging (`sending` -> `sent` -> `delivered` -> `read` | `failed`, zero duplicates)
- Private image sharing (10 MB, magic-byte validation, thumbnails, presigned URLs)
- Transparent Windows background agent (receives when UI closed, Pause/Exit/Uninstall, respects OS DND)
- Android React Native + FCM client
- Instant device revocation & privacy controls

## Tier and why
Tier 3 (Critical): multi-device authentication, private personal data/images, internet-facing APIs/WebSockets, OS background process, hard-to-reverse schemas and security boundaries.

## Environment facts (verified, with how)
- `probe_env.py` (2026-12-05): Windows 11 AMD64, Python 3.13.5, uv 0.12.7, pip 25.1.1, Node v24.15.0, npm 11.12.1, git 2.52.0, docker 29.8.0, dotnet 9.0.304.
- `git status` (2026-12-05): Parent folder `Project/` had a git repo; `Kigly/` needs its own isolated `git init`.
- `docker info` (2026-12-05): Docker daemon not currently running in sandbox/host.
- Unverified: Outbound network access, MongoDB instance, Android SDK/device.

## Decisions made
- `ADR-001`: Monorepo (`apps/api`, `apps/web`, `apps/windows-agent`, `apps/android`, `packages/shared`) with TypeScript (API/Web/Shared) + MongoDB + Python 3.13 (Windows Agent).
- `ADR-002`: Argon2id + 15m JWT + device-bound rotating refresh tokens + immediate Socket.IO eviction on revoke.
- `ADR-003`: S3-compatible private object storage (MinIO locally) + magic-byte validation + 120s presigned URLs.
- `ADR-004`: Least-privilege Python tray agent (`pystray` + DPAPI/keyring + SQLite + Socket.IO).
- `ADR-005`: MVP TLS + strict server ACLs with explicit disclosure; `encryptedPayload` field seam reserved for pre-public-launch E2EE.

## Done (with evidence)
- `A1`: Blueprint read (`KIGLY_End_to_End_Project_Blueprint.txt`, 838 lines), `probe_env.py` executed (exit 0), `TODO.md` created.
- `A2–A5`: `docs/design-note.md`, `docs/adr/0001–0005`, isolated `git init`, `.gitignore`, `.env.example`, `.npmrc`, `.editorconfig`, `SECURITY.md`, `docker-compose.yml`, `packages/shared` (8/8 tests), `docs/steps/step-01-foundation-and-architecture.md`.
- `B1–B6`: Slice 1 Walking Skeleton (`apps/api` + `apps/web` + `KiglyLogo` placeholder). Verified 17/17 automated tests passing (`node --test packages/shared/test/*.test.ts apps/api/test/*.test.ts apps/web/test/*.test.ts`); `hygiene_scan.py` 0 high findings; documented in `docs/steps/step-02-walking-skeleton-auth.md`.
- `C1–C5`: Slice 2 Device Pairing, RFC 6455 WebSocket Hub (`/ws`), live presence, and instant revocation (`4001` WS eviction + immediate `401 DEVICE_REVOKED`). Verified 19/19 tests passing; documented in `docs/steps/step-03-device-pairing-and-revocation.md`.
- `D1–D6`: Slice 3 Messaging, Contacts/Invitations, Idempotent Delivery (`clientMessageId`), Receipts (`sent -> delivered -> read`), Offline Queue (`/api/messages/pending`), Retention Purge, and `ChatsPanel`. Verified 21/21 tests passing; documented in `docs/steps/step-04-messaging-contacts-offline-queue.md`.
- `E1–E4`: Slice 4 Private Image Sharing (`PrivateObjectStorage`, 10 MiB cap, magic-byte validation, 120 s signed upload/download URLs, `nosniff`, orphan cleanup, `SharePanel` + in-chat preview). Verified 24/24 tests passing; documented in `docs/steps/step-05-private-image-sharing.md` & `KIGLY_PROGRESS_AND_CODE_DOCS.txt`.
- `F1–F6`: Slice 5 (Milestone 1!) Windows Background Agent (`apps/windows-agent`, DPAPI credential protection, SQLite WAL inbox, RFC 6455 WS client + offline catch-up, WinRT toast notifications, visible Tray/Tk + CLI Pause/Exit/HKCU-startup/Uninstall). Verified 4/4 Python tests passing (incl. live Node API E2E); appended to `KIGLY_PROGRESS_AND_CODE_DOCS.txt`.
- `G1–G3`: Slice 6 Notification Center, Quiet Hours, Privacy & Retention Controls (`GET/PATCH /api/settings/notifications`, history + `read-all`, `PATCH /api/account/preferences`, `GET /api/account/export`, blob purge on `DELETE /api/account`, `NotificationsPanel`, Windows agent live settings sync). Verified 26/26 Node tests + 4/4 Python tests; appended to `KIGLY_PROGRESS_AND_CODE_DOCS.txt`.
- `H1–H5`: Slice 7 Android Application & Minimal-Payload FCM Wake (`apps/android` React Native + EncryptedStorage + QR/6-digit pairing + `handleFcmWakeEvent` + backend `PushDispatcherPort` & `/api/devices/push-token`). Verified 28/28 Node tests + 4/4 Python tests; native APK Gradle build & physical phone test unverified (no Android SDK installed). Appended to `KIGLY_PROGRESS_AND_CODE_DOCS.txt`.
- `I1–I5`: Full `bug-analyzer` + `code-like-pro` audit, 3 real defects fixed with regression tests, Phase I operational docs (`PRIVACY.md`, `runbooks/01–03`, `readiness-checklist.md`, `DEBT.md`, `build_windows_exe.ps1`, `code-exp.md`), and `gate_report.py --execute` generating `docs/verification-report.md`.

## In progress
- Local Milestone 1 codebase complete and verified. Pending online/cloud tasks tracked in `docs/DEBT.md`.

## Next (ordered by risk)
1. In an online environment: run `npm install` + `npm run build --workspace=@kigly/web`, start Docker Compose (or configure MongoDB 7 + S3/R2), and supply custom KIGLY logo for `KiglyLogo.tsx`.
2. When Android SDK + `google-services.json` are installed: build & test `apps/android` on an emulator or physical phone.
3. Implement E2EE (`ADR-0005`) and Authenticode signing (`DEBT D-004`, `D-005`) before general public launch.

## Assumptions and open questions
- Logo asset will be provided by the user later; using a clean swappable SVG placeholder (`KiglyLogo`) in the meantime.
- Package installation (`npm install` / `uv sync`) may require running outside sandbox if outbound network is blocked by the sandbox proxy.

## Files and commands that matter
- Master checklist: `TODO.md`
- Design note: `docs/design-note.md`
- ADRs: `docs/adr/`
- Step explanations: `docs/steps/`
