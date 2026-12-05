# Design note: KIGLY Cross-Device Messaging & Image Sharing

Date: 2026-12-05
Status: Accepted (Phase A Baseline)
Owner: Project Owner & Engineering Lead
Tier: **3 (Critical)** — Handles user credentials, cross-device authorization/revocation, private personal messages and images, internet-facing REST/WebSocket APIs, an OS-level Windows background agent, and Android push/background delivery. Mistakes in auth, revocation, storage ACLs, or schema contracts are costly to reverse.

---

## 1. Context and scope
KIGLY ("A little care, wherever you are.") lets people connect their own trusted devices (Windows laptops, web browsers, Android phones) and explicitly approved contacts using short-lived one-time pairing codes to exchange text messages and private images across different internet networks—including receiving items on Windows while the main UI window is closed.

## 2. Goals and non-goals
### Goals (Measurable)
1. **Easy, consented device pairing:** Pair a device in under 60 seconds using a 2-minute single-use code plus mandatory owner approval showing the requesting device's name and platform.
2. **Reliable cross-network delivery:** Deliver messages and images across distinct networks with explicit state tracking (`sending` -> `sent` -> `delivered` -> `read` | `failed`) and zero duplicate messages across reconnects.
3. **Background receiving on Windows:** Deliver incoming messages/images and optional notifications while the main UI window is closed, via a visible, least-privilege tray agent.
4. **Strict access control & instant revocation:** Revoking a device disconnects active sockets immediately and blocks all future API/storage access.
5. **Warm, approachable UX:** Soft lavender, blush pink, warm white, deep charcoal typography, accessible contrast (WCAG 2.2 AA target), light/dark themes, and an easy slot for the upcoming KIGLY logo.

### Explicit Non-Goals (MVP)
- Stealth monitoring, keystroke/screenshot/camera/microphone capture, or hiding the background process.
- Bypassing OS Do Not Disturb (DND), notification permissions, or Android battery restrictions.
- Permanent public URLs for private user images.
- Voice notes, PDFs/arbitrary file transfers, short videos, macOS/iOS native clients (deferred post-MVP).
- End-to-end encryption (E2EE) in Milestone 1 (deferred to pre-public-launch ADR-005 seam; MVP uses TLS + strict server-side access controls with explicit user disclosure).

## 3. Success criteria (Verification Tests)
1. **Auth & isolation:** Two users A and B; B receives `403`/`404` on every A conversation, message, device, and attachment IDOR test.
2. **Pairing security:** Expired (>120 s) or reused pairing codes fail (`400`/`410`); >5 failed attempts trigger `429` + `Retry-After`; unapproved devices cannot read messages.
3. **Delivery idempotency:** Re-sending the same `clientMessageId` or reconnecting Socket.IO produces exactly 1 stored message and 1 UI entry; `delivered` transitions only upon recipient device ACK.
4. **Image safety:** Spoofed `.jpg` containing non-image bytes and files >10 MB are rejected; download URLs require auth and expire within 120 s.
5. **Windows background delivery:** Closing the web UI still delivers messages/images to the running Windows agent; pausing or revoking the device stops delivery immediately.

## 4. Constraints and assumptions
| Assumption / Constraint | How verified | Status |
|---|---|---|
| Local dev machine runs Windows 11 AMD64 with Node 24.15, npm 11.12, Python 3.13.5, uv 0.12.7 | `probe_env.py` executed 2026-12-05 | Verified |
| Docker Desktop daemon available for local MongoDB/MinIO | `docker info` failed (daemon stopped / config access denied in sandbox) | Unverified / Optional in dev (provide Docker Compose + local test fallbacks) |
| Outbound npm/PyPI registry reachable during package install | Not checked (`--net` skipped in sandbox) | Unverified in sandbox; install commands run outside sandbox or when user permits |
| Android SDK / emulator / physical Android device available | Not checked yet | Unverified (deferred until Slice 7) |

## 5. Environment and support matrix
- **Backend (`apps/api`):** Node.js >= 22 LTS (tested on 24.15), MongoDB 7+, S3-compatible object store (MinIO local / S3 or R2 prod), Linux container or Windows host.
- **Web Dashboard (`apps/web`):** Modern Evergreen browsers (Chrome, Edge, Firefox) at desktop (1280x800+) and mobile (375x667+) viewports.
- **Windows Agent (`apps/windows-agent`):** Windows 10/11 (AMD64), Python 3.13+, standard non-admin user privileges.
- **Android (`apps/android`):** Android 10+ (API 29+) via React Native + FCM (Slice 7).
- **Explicitly unsupported in MVP:** macOS, iOS, Windows <10, IE11, hidden/headless service without user visibility.

## 6. Design
### Architecture & Trust Boundaries
```text
[Web Browser (React)]  ---\
[Android App (RN+FCM)] ----+--> HTTPS / WSS (TLS) --> [Express + Socket.IO API]
[Windows Agent (Py)]   ---/         ^ Trust Boundary 1       |          |
                                    | (JWT + Device Token)   v          v
                                                     [MongoDB 7]   [Private S3 / MinIO]
                                                     (Data + TTL)  (Presigned PUT/GET)
```

### Core Components & Contracts
- **`packages/shared`:** Single source of truth for validation schemas, message states (`sending | sent | delivered | read | failed`), device platforms (`web | windows-agent | android`), and Socket.IO event names.
- **`apps/api`:** REST endpoints (`/api/auth/*`, `/api/pairing/*`, `/api/devices/*`, `/api/conversations/*`, `/api/messages/*`, `/api/attachments/*`, `/api/settings/*`, `/api/account/*`) + Socket.IO gateway + background worker (retention purge, orphan attachment cleanup).
- **`apps/web`:** Warm KIGLY dashboard (`Home`, `Chats`, `Share`, `Devices`, `Notifications`, `Settings`) with slot for custom KIGLY logo.
- **`apps/windows-agent`:** Tray UI (`pystray`), DPAPI token storage, SQLite local store, Socket.IO client with exponential backoff + jitter, Windows Toast notifications.

### Failure-mode table
| Component | Failure | Effect | Detection | Response |
|---|---|---|---|---|
| MongoDB | Unavailable or slow | Writes/auth fail | Health check `/health/ready`, Mongoose error logs | Fail closed (`503`), retry idempotent reads, alert on error rate |
| Object Storage (S3/MinIO) | Upload/download timeout | Image sharing fails | Presign/HEAD failure logs | Mark attachment `failed`, allow user retry/cancel, never block text chat |
| Socket.IO | Network drop / sleep | Real-time events missed | Heartbeat timeout (`device:offline`) | Client reconnects with jittered backoff + fetches missed items via REST cursor |
| Pairing Code | Brute-force attempt | Unauthorized pairing attempt | Rate-limit counter + `AuditLog` | `429` backoff, invalidate code after max attempts, require owner approval |
| Revoked Device | Cached JWT used briefly | Stale access window <= 15m | `revokedAt` check on refresh & critical ops + socket kick | Disconnect socket immediately; reject refresh (`401`); optional short revocation check |

## 7. Alternatives considered
| Option | Summary | Trade-offs | Score | Why / Why not |
|---|---|---|---|---|
| **A (Chosen)** | Node.js + TS + Express + Socket.IO + MongoDB + S3 + Python Win Agent | Matches blueprint 1:1; shared TS contracts across API & Web; Python rapid tray prototype | High | Best balance of blueprint alignment, clarity, and maintainability |
| **B (Postgres)** | Fastify + PostgreSQL + Prisma + S3 | Stronger relational ACID for receipts, slightly diverges from blueprint MongoDB spec | Medium-High | Rejected to honor blueprint stack; revisit if complex relational reporting dominates |
| **C (BaaS)** | Firebase Auth + Firestore + Firebase Storage | Fastest prototype, high vendor lock-in, limited Windows tray control | Medium | Rejected: weak portability and harder self-host/custom revocation logic |

- **Reversibility:** Database choice (A vs B) is a **one-way door** once production data exists; API & storage adapters are **two-way doors** behind repository/storage interfaces.
- **Revisit tripwire:** Revisit MongoDB if multi-document transactional complexity or analytical query joins cause >20% engineering drag or p95 >300 ms under normal load.

## 8. Cross-cutting: Security & Privacy (STRIDE)
| Threat | Entry point | Impact | Mitigation | Verification |
|---|---|---|---|---|
| **Spoofing** | `POST /api/pairing/redeem` | Unauthorized device added | Random code stored as SHA-256/Argon2 hash, 120 s TTL, rate limit (5/min), mandatory owner approval | Test expired, reused, and brute-forced codes |
| **Tampering / IDOR** | `/api/conversations/:id`, `/api/attachments/:id` | User A reads User B's data | Server derives `userId` from verified token only; query scoped by `participantUserIds` / `ownerUserId` | Negative integration tests (User B accesses User A IDs -> `403/404`) |
| **Repudiation** | Device add/revoke, login | Disputed account activity | Append-only `AuditLog` (actor, device, action, timestamp, IP hash; zero secrets) | Assert `AuditLog` entries created on login, pair, approve, revoke |
| **Info Disclosure** | Image URLs, logs | Private images leaked | Private bucket + 120 s presigned URLs; Pino redaction for `authorization`, `password`, `token` | Verify direct bucket URL returns `403`; grep logs in tests for secrets |
| **DoS** | Uploads, auth, sockets | Exhausted disk/CPU/sockets | 10 MB cap, magic-byte validation before thumbnailing, rate limits, bounded socket payloads | Oversized (>10 MB) and spoofed-MIME tests fail `400/413` |
| **Elevation of Privilege** | Windows agent, revoked token | Local privilege abuse or stale access | Agent runs non-admin; `device:revoked` disconnects socket & invalidates refresh token | Revoked device test confirms immediate disconnect + `401` on next call |

## 9. Pre-mortem ("Six months after launch, KIGLY failed badly — why?")
1. **Cause 1: Revoked laptop kept fetching messages.** *Mitigation:* Kick active Socket.IO connection immediately on revoke AND check device `revokedAt` on refresh + sensitive endpoints (short in-memory TTL cache or DB check).
2. **Cause 2: Malware/non-image uploaded disguised as `.jpg`.** *Mitigation:* Never trust filename/Content-Type; inspect magic bytes server-side (`image/jpeg`, `image/png`, `image/webp`), re-encode thumbnails, serve with `Content-Disposition: attachment` or `X-Content-Type-Options: nosniff`.
3. **Cause 3: Windows Defender / users treated background agent as spyware.** *Mitigation:* Visible tray icon, clear status, one-click Pause/Exit/Uninstall, opt-in startup, zero hidden processes, no admin elevation.
4. **Cause 4: Duplicate messages on flaky mobile/laptop networks.** *Mitigation:* Mandatory `clientMessageId` unique compound index + idempotent client-side deduplication.

## 10. Test and verification plan
- Unit tests (schemas, auth crypto, state transitions, magic-byte validator).
- Integration tests per vertical slice (auth, pairing, messaging, attachments, revocation, IDOR).
- Hygiene & security scan (`hygiene_scan.py`, `npm audit`, `pip-audit`, TypeScript strict mode).
- Final gate via `gate_report.py --execute`.

## 11. Rollout and rollback
- Each slice merges only after its verification gate passes.
- Schema changes follow expand-migrate-contract (additive fields first, backfill, contract later).
- Rollback: redeploy previous container/tag; additive MongoDB fields remain backward-compatible.

## 12. Longevity review
- **Likely next changes:** E2EE (ADR-005 seam via `encryptedPayload` field), QR pairing, PDF/voice attachments, macOS/iOS agents.
- **First scaling wall:** Single-node Socket.IO room state (~5k–10k concurrent sockets); solvable without rewrite via `@socket.io/redis-adapter`.
- **Handover:** Every step documented in `docs/steps/`, `README.md` quickstart, and `docs/runbooks/`.

## 13. Open questions
1. User logo asset (`assets/logo`) will be supplied by owner later — web & Windows agent will use a clean swappable SVG placeholder component until then.
2. Exact cloud hosting target (Render/Fly/Railway/AWS + MongoDB Atlas + S3/R2) to be finalized in Phase I.

## 14. Evidence log
| Claim | Source | Date / Version | Confidence |
|---|---|---|---|
| Node 24.15, Python 3.13.5, uv 0.12.7, npm 11.12.1 installed on host | `engineer.skill/engineer/scripts/probe_env.py` | 2026-12-05 | High (Verified) |
| KIGLY functional, security, and UI requirements | `KIGLY_End_to_End_Project_Blueprint.txt` | v1.0, 2026-12-04 | High (Primary) |
