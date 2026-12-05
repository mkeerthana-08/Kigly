# Step 3 Documentation: One-Time Device Pairing, Live Presence & Instant Revocation

**Date:** 2026-12-05
**Checklist Covered:** `TODO.md` Phase C (`C1`–`C5`)

---

## 1. What Was Built in This Step

We implemented **Slice 2** — KIGLY's core security differentiator: explicit, owner-approved one-time device pairing, live online/offline presence over WebSockets, and immediate device revocation.

### A. Store & Auth Middleware (`apps/api`)
1. `apps/api/src/store/store.ts` (Schema v2, backward-compatible with v1):
   * `StoredDevice` — Tracks `userId`, `deviceName`, `platform` (`web | windows-agent | android`), `deviceType`, `deviceStatus` (`active | revoked`), `lastSeenAt`, and `revokedAt`.
   * `StoredPairingSession` — Tracks `createdByUserId`, `pairingCodeHash` (SHA-256), `claimSecretHash` (SHA-256), `expiresAt` (120 s), `requestingDeviceName`, `requestingPlatform`, `issuedDeviceId`, and `status` (`pending_redeem -> pending_approval -> approved -> used | rejected | expired`).
   * Added `revokeDeviceRefreshTokens(deviceId)` so revoking a device invalidates its refresh tokens immediately.
2. `apps/api/src/middleware/auth.ts` (`verifyTokenContext`):
   * Whenever an access JWT carries a `did` (`deviceId`), `verifyTokenContext` verifies the device exists, belongs to the user, and has `deviceStatus === "active"` and `revokedAt === null`.
   * **Security guarantee:** There is **zero stale-JWT window** for revoked devices—revocation blocks REST, WebSocket, and refresh calls immediately.

### B. Real-Time RFC 6455 WebSocket Hub (`apps/api/src/realtime/ws-hub.ts`)
* Built directly on Node 24 (`node:crypto` + `http.Server` `upgrade` event on `/ws`) with zero external dependencies.
* **No tokens in URLs:** Supports `Authorization: Bearer <token>` on upgrade (for Windows/Android agents) AND first-frame JSON `{ event: "auth", token }` within 5 seconds (for browser `WebSocket` clients).
* **Real-time events:** Emits `device:online`, `device:offline`, `pairing:requested`, `pairing:approved`, and `device:revoked`.
* **Instant eviction:** `disconnectDevice(deviceId)` emits `device:revoked` and closes all open sockets for that device with close code `4001`.

### C. Pairing & Device Routes
* `apps/api/src/routes/pairing.ts`:
  * `POST /api/pairing/create` — Generates a cryptographically random 6-digit code (`crypto.randomInt`), stores its SHA-256 hash with a 120-second expiry.
  * `GET /api/pairing/pending` — Lists active pending approval requests for the authenticated owner.
  * `POST /api/pairing/redeem` — Rate-limited (`5/min` per IP). Validates code, device name, and platform; transitions session to `pending_approval`; issues a one-time `claimSecret` to the requesting device; notifies owner devices via `pairing:requested`.
  * `POST /api/pairing/approve` / `POST /api/pairing/reject` — Owner-only (IDOR-guarded); creates `StoredDevice` on approval and emits `pairing:approved`.
  * `POST /api/pairing/claim` — Verifies `claimSecret` using `timingSafeEqual`, enforces single-use (`approved -> used`), and issues device-bound JWT + refresh token.
* `apps/api/src/routes/devices.ts`:
  * `GET /api/devices` — Lists devices with live `isOnline` (active WebSocket) distinct from `lastSeenAt`.
  * `PATCH /api/devices/:deviceId` — Renames a device (owner-only).
  * `DELETE /api/devices/:deviceId` — Revokes device, invalidates refresh tokens, disconnects live WebSockets (`4001`), and records an `AuditLog` entry.
  * `POST /api/devices/heartbeat` — Updates `lastSeenAt` for paired devices.

### D. Web Dashboard (`apps/web`)
* `apps/web/src/lib/api.ts` — Added typed pairing, device management, and `openRealtimeSocket` methods.
* `apps/web/src/pages/DevicesPanel.tsx` — Live device list (Online/Offline/Revoked badges), "Add a device" 6-digit code generator with 120 s countdown, incoming approval card (Approve/Reject), inline Rename, and Revoke with confirmation.
* `apps/web/src/pages/AuthScreen.tsx` & `DashboardShell.tsx` — Added "Connect a device" pairing mode on the sign-in screen and wired live WebSocket updates + automatic sign-out on `4001 DEVICE_REVOKED`.

---

## 2. How to Verify This Step

Run all unit & integration tests (now **19 tests** across shared, API, and Web client):
```powershell
node --test packages/shared/test/*.test.ts apps/api/test/*.test.ts apps/web/test/*.test.ts
```

Run hygiene scan:
```powershell
python engineer.skill/engineer/scripts/hygiene_scan.py . --exclude engineer.skill bug-analyzer.skill code-like-pro.skill --fail-on high
```

---

## 3. Next Step
**Step 4 (Phase D — Slice 3):** Implement **Real-Time Text Messaging, History, Contacts & Offline Queue** (`Conversation`, `Message`, `DeliveryReceipt` with `clientMessageId` idempotency, reconnect sync, search, and read receipts).
