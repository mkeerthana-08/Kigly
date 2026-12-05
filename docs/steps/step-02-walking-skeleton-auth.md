# Step 2 Documentation: Walking Skeleton, Account System & Warm Web Shell

**Date:** 2026-12-05
**Checklist Covered:** `TODO.md` Phase B (`B1`–`B6`)

---

## 1. What Was Built in This Step

We built **Slice 1 (Walking Skeleton)** across both the backend API (`apps/api`) and the web dashboard (`apps/web`), establishing secure account registration, email verification, authentication, session rotation, audit logging, and KIGLY's warm UI shell.

### A. Backend API (`apps/api`)
1. `apps/api/src/config.ts` — Validates environment variables once at startup (`loadConfig`). Refuses to boot in `production` with a missing, short (<32 chars), or placeholder `JWT_ACCESS_SECRET`.
2. `apps/api/src/lib/logger.ts` — Structured JSON logger that automatically redacts sensitive fields (`password`, `passwordHash`, `token`, `accessToken`, `refreshToken`, `authorization`, `secret`, `verificationToken`, `resetToken`).
3. `apps/api/src/lib/crypto.ts`:
   * **Password hashing (`hashPassword`, `verifyPassword`):** Uses Node's built-in memory-hard `crypto.scrypt` (`N=16384, r=8, p=1`, random 16-byte salt, Unicode NFC normalization, `timingSafeEqual`). Chosen over native C++ `argon2` bindings so installs work safely with `.npmrc` `ignore-scripts=true` and zero native build-tool dependencies.
   * **JWT access tokens (`signAccessJwt`, `verifyAccessJwt`):** Short-lived (default 15 min) HS256 JWTs verified with constant-time signature checks, strict `alg`/`typ` checks, and `tokenVersion` (`tv`) validation.
   * **Opaque token hashing (`sha256Hex`, `generateOpaqueToken`):** Verification, reset, and refresh tokens are never stored in plaintext—only their SHA-256 hashes are persisted.
4. `apps/api/src/lib/rate-limiter.ts` — Bounded sliding-window rate limiter returning `retryAfterSeconds` for `429` responses.
5. `apps/api/src/lib/http.ts` — Enforces a `64 KiB` JSON body size cap (DoS defense), scoped CORS (`WEB_ORIGIN`), security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`), and structured `ApiErrorBody` errors.
6. `apps/api/src/store/store.ts` — `KiglyStore` supporting pure in-memory mode (tests) and atomic file-persisted JSON storage (`temp file` + `fs.rename` serialized via a write queue) with unique email indexing and append-only `auditLogs`.
7. `apps/api/src/middleware/auth.ts` — `requireAuth` checks Bearer JWT signature, expiry, active user status, and live `tokenVersion` (so password changes and `logout-all` invalidate existing access tokens immediately).
8. `apps/api/src/routes/auth.ts` & `apps/api/src/routes/account.ts`:
   * `GET /health/live` & `GET /health/ready`
   * `POST /api/auth/register` (rate-limited, creates unverified user + 24h single-use verification token)
   * `POST /api/auth/verify-email` (consumes token once, marks `emailVerified = true`)
   * `POST /api/auth/login` (rate-limited by IP and email, blocks unverified accounts, returns identical error for unknown email or wrong password to prevent user enumeration)
   * `POST /api/auth/refresh` (**refresh-token reuse detection**: replaying an already-rotated token revokes the entire token family immediately)
   * `POST /api/auth/logout`, `POST /api/auth/forgot-password` (non-enumerating), `POST /api/auth/reset-password`
   * `GET /api/account/me`, `PATCH /api/account/password`, `POST /api/account/logout-all`, `GET /api/account/activity`, `DELETE /api/account`
9. `apps/api/src/app.ts` & `apps/api/src/server.ts` — HTTP server router + graceful `SIGINT`/`SIGTERM` shutdown.

### B. Web Dashboard (`apps/web`)
1. `apps/web/src/styles/theme.css` — KIGLY warm palette (soft lavender, blush pink, warm white, deep charcoal), light/dark theme variables, visible keyboard focus rings, and `prefers-reduced-motion` support.
2. `apps/web/src/components/KiglyLogo.tsx` — Swappable placeholder logo (`logoSrc` prop) ready for your custom KIGLY logo later.
3. `apps/web/src/lib/api.ts` — `KiglyApiClient` with 10 s request timeouts (`AbortSignal.timeout`) and single-flight automatic `/api/auth/refresh` recovery on `401`.
4. `apps/web/src/pages/AuthScreen.tsx` & `DashboardShell.tsx` — Complete Register, Email Verification, Login, Forgot/Reset Password flow, plus the 6-tab navigation (`Home`, `Chats`, `Share`, `Devices`, `Notifications`, `Settings`) with live Account security controls & Activity log.

---

## 2. How to Run & Verify This Step

### Run all automated tests (17 tests across `packages/shared`, `apps/api`, `apps/web`):
```powershell
node --test packages/shared/test/*.test.ts apps/api/test/*.test.ts apps/web/test/*.test.ts
```

### Start the backend API locally (zero external DB needed in dev):
```powershell
node apps/api/src/server.ts
```
Check health:
```powershell
Invoke-RestMethod http://127.0.0.1:4000/health/ready
```

### Run the security hygiene scan:
```powershell
python engineer.skill/engineer/scripts/hygiene_scan.py . --exclude engineer.skill bug-analyzer.skill code-like-pro.skill --fail-on high
```

*(Note: `apps/web` Vite bundling requires `npm install` with outbound network access to install `react`, `react-dom`, and `vite`; the TypeScript API client `KiglyApiClient` is already verified end-to-end against the live API server.)*

---

## 3. Next Step
**Step 3 (Phase C — Slice 2):** Implement **One-Time Device Pairing & Device Dashboard** (2-minute hashed single-use codes, mandatory owner approval, online/offline presence vs `lastSeenAt`, and instant device revocation with live disconnection).
