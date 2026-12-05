# Runbook: Device Revocation & Suspected Credential Leak

Last tested: 2026-12-05 by Engineering Lead. Owner: Security / Backend On-Call. Escalation: Project Maintainer.

- **Impact:** Compromised device credentials or leaked `JWT_ACCESS_SECRET` could expose private messages or images if not revoked promptly.
- **Detect:** Unexpected `auth.refresh_reuse_detected` or `pairing.approved` entry in `GET /api/account/activity`, or user report of a lost/stolen device.
- **Triage (first 5 minutes):**
  1. Identify affected `userId` and `deviceId` from `GET /api/devices` or audit logs.
  2. Confirm whether only one device is affected or the global `JWT_ACCESS_SECRET` was exposed.
- **Mitigate (safest first):**
  1. **Single lost/compromised device:** Call `DELETE /api/devices/:deviceId` (or click **Revoke** in the Devices tab). This invalidates device refresh tokens, clears `pushToken`, closes WebSockets (`4001`), and causes `requireAuth()` to reject the device's JWT immediately (`401 DEVICE_REVOKED`).
  2. **Account-wide compromise:** Call `POST /api/account/logout-all` and reset password (`tokenVersion` increments, invalidating all user JWTs and disconnecting all user sockets).
  3. **Global `JWT_ACCESS_SECRET` leak:** Rotate `JWT_ACCESS_SECRET` in the secret manager/env, restart `apps/api`, and require users to re-authenticate.
- **Verify recovery:** Confirm affected device receives `401 DEVICE_REVOKED` on `GET /api/account/me` and `POST /api/auth/refresh`.
- **Escalate when:** Unauthorized attachment downloads or multi-account impact is observed.
- **Root-cause pointers:** `apps/api/src/middleware/auth.ts`, `apps/api/src/routes/devices.ts`, `apps/api/src/routes/auth.ts`.
- **Follow-up:** Audit `SECURITY.md` intake and add regression test if a new bypass path was found.
