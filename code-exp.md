# Code Explanations (`code-exp.md`)

Created per `code-like-pro` Section 7a during the full codebase audit and Phase I hardening pass (2026-12-05).

---

### `apps/api/src/routes/messages.ts`  [modified — 2026-12-05]
→ Purpose: Handles conversation creation, idempotent message sending, history/search, offline pending sync, delivery/read ACKs, and soft deletion.
→ What I did: Fixed Bug #1 in `handleAckDelivered` and `handleMarkRead` so a sender cannot falsely mark their own message `delivered` or `read` in a 1:1 chat, nor can the sending device ACK its own message in a self-conversation.
→ Packages/imports used: Node `node:http` + `../../../../packages/shared/src/index.ts`.
→ Connected to / integrated with:
    • imports / is imported by → imported by `apps/api/src/app.ts`; imports `store.ts`, `ws-hub.ts`, `push-dispatcher.ts`, `settings.ts`.
    • calls / is called by → called by HTTP routes `/api/conversations*` and `/api/messages*`.
    • reads or writes → `KiglyStore` conversations, messages, delivery receipts, notification history.
→ Flow:
    HTTP ACK / Read request
        |
        v
    requireAuth -> findMessageById -> assertParticipant
        |-- sender == user (1:1) or senderDeviceId == deviceId (self) --> 400 CANNOT_ACK_OWN_MESSAGE / CANNOT_READ_OWN_MESSAGE
        `-- valid recipient device --> update receipt + transition state + emit WS event
→ Logic & syntax explained:
    • `if (!conv.isSelfConversation && msg.senderUserId === user.id)` — prevents sender spoofing delivery/read indicators before the recipient actually receives or reads the message.

### `apps/api/src/store/store.ts`  [modified — 2026-12-05]
→ Purpose: Atomic file-backed (and in-memory test) persistence store for all KIGLY entities (Schema v6).
→ What I did: Fixed Bug #2 in `deleteUserAndData(userId)` so deleting an account also deletes self-conversations, their messages, idempotency index keys, and delivery receipts, and scrubs deleted user's content in shared conversations.
→ Packages/imports used: Node `node:fs/promises`, `node:path` + `../../../../packages/shared/src/index.ts`.
→ Connected to / integrated with:
    • imports / is imported by → imported across all `apps/api/src/routes/*` and `apps/api/test/*`.
    • reads or writes → `.kigly-data/db.json` via temp-file + atomic `rename`.
→ Flow:
    deleteUserAndData(userId)
        |
        v
    Remove user/devices/tokens/attachments/notifications
        |
        v
    Collect deleted self-conversations -> purge messages & idempotency keys & receipts -> flush atomically
→ Logic & syntax explained:
    • `deletedConvIds` — avoids deleting a shared 1:1 conversation still held by the peer while scrubbing the deleted user's messages inside it and completely purging self-conversations.

### `apps/api/src/routes/pairing.ts`  [modified — 2026-12-05]
→ Purpose: Implements one-time 6-digit pairing creation, redemption, owner approval/rejection, and single-use credential claiming.
→ What I did: Fixed Bug #3 in `handleRedeemPairing` by adding a global rate-limit bucket (`pairing:redeem:global`, 30/min) alongside the per-IP limit (5/min) to throttle distributed multi-IP guessing.
→ Packages/imports used: Node `node:crypto`, `node:http` + `../../../../packages/shared/src/index.ts`.
→ Connected to / integrated with:
    • calls / is called by → `apps/api/src/app.ts` routes `/api/pairing/*`.
    • reads or writes → `KiglyStore` pairingSessions & devices; `RealtimeHub` events.
→ Flow:
    POST /api/pairing/redeem -> per-IP rate check -> global rate check -> validate code & device -> pending_approval + claimSecret
→ Logic & syntax explained:
    • `enforceLimit(..., "pairing:redeem:global", 30, 60_000, nowMs)` — caps total global code-guess attempts per minute even across rotating IPs.

### `apps/web/src/pages/ChatsPanel.tsx` & `apps/web/src/pages/SharePanel.tsx`  [modified — 2026-12-05]
→ Purpose: Web dashboard UI components for real-time conversations/contacts and private image sharing.
→ What I did: Replaced the `Math.random()` fallback for `clientMessageId` with `crypto.getRandomValues(new Uint8Array(8))` to satisfy `CWE-338` and guarantee CSPRNG idempotency IDs even if `crypto.randomUUID` is absent.
→ Packages/imports used: `react`, `../../../../packages/shared/src/index.ts`.
→ Connected to / integrated with:
    • imports / is imported by → rendered by `DashboardShell.tsx`; calls `KiglyApiClient`.
→ Logic & syntax explained:
    • `crypto.getRandomValues(new Uint8Array(8))` — uses Web Crypto CSPRNG bytes formatted as hex instead of `Math.random()`.

### `apps/windows-agent/src/kigly_agent/{config.py, credentials.py, local_store.py, startup.py, tray.py, ws_client.py, cli.py}`  [modified — 2026-12-05]
→ Purpose: Windows 10/11 least-privilege background receiver modules (config, DPAPI encryption, SQLite WAL inbox, HKCU startup, tray/Tk UI, RFC 6455 WebSocket client, CLI).
→ What I did: Applied `code-like-pro` readability fixes (docstrings, descriptive variable names, split `tray.py` UI paths), AND fixed a real bug in `startup.py` (`get_startup_status()`) where `PermissionError` on locked/restricted HKCU Run keys crashed `kigly_agent doctor`.
→ Packages/imports used: Python 3.13 stdlib (`ctypes`, `sqlite3`, `socket`, `ssl`, `winreg`, `tkinter`, `threading`) + optional `pystray`/`Pillow`.
→ Connected to / integrated with:
    • calls / is called by → orchestrated by `agent.py` and `cli.py`.
    • reads or writes → `%LOCALAPPDATA%\KIGLY\agent\{config.json, credentials.dpapi, inbox.sqlite3, downloads\}` and `HKCU\...\Run`.
→ Flow:
    run_visible_agent_ui -> start agent.run_forever daemon thread -> launch pystray menu (or tkinter fallback) -> stop & cleanup on Exit/Uninstall
→ Logic & syntax explained:
    • Splitting `_run_pystray_tray` and `_run_tkinter_window` keeps each UI path short, single-purpose, and readable without deeply nested conditionals.

### `apps/windows-agent/scripts/build_windows_exe.ps1`, `docs/PRIVACY.md`, `docs/readiness-checklist.md`, `docs/DEBT.md`, `docs/runbooks/*`, `docs/gate-report.json`  [created — 2026-12-05]
→ Purpose: Phase I release engineering artifacts: Windows PyInstaller packaging script + SHA-256 checksum, user privacy disclosure, production readiness checklist, technical debt ledger, operational runbooks, and machine-executed verification gate config.
→ What I did: Authored all Phase I operational & release-readiness documents tailored specifically to KIGLY's verified state and known offline gaps.
→ Packages/imports used: none external (PowerShell / Markdown / JSON).
→ Connected to / integrated with:
    • linked from `README.md`, `TODO.md`, and `engineer.skill/engineer/scripts/gate_report.py`.
→ Flow:
    gate_report.py --execute docs/gate-report.json -> runs Node tests, Python tests, syntax checks, hygiene scan -> writes docs/verification-report.md
→ Logic & syntax explained:
    • `gate-report.json` distinguishes machine-executed `run` checks (`verified` / `failed`) from `not_verified` checks (online Vite build, Android Gradle build, Docker MongoDB).

### `apps/web/package.json` & `apps/android/package.json`  [modified — 2026-12-05]
→ Purpose: Declare pinned npm dependencies for the Web dashboard and Android React Native workspace.
→ What I did: Aligned `react` (`18.3.1`) and `@types/react` (`18.3.18`) across both workspaces so `react-native@0.76.5` peer dependency `^18.2.0` resolves cleanly without `ERESOLVE` conflict.
→ Packages/imports used: `react`, `react-dom`, `vite`, `@vitejs/plugin-react`, `typescript`, `react-native`.
→ Connected to / integrated with:
    • reads or writes → root `package.json` workspaces and `package-lock.json`.
→ Flow:
    npm install --workspace=@kigly/web -> resolves React 18.3.1 cleanly across workspace -> enables vite dev/build
→ Logic & syntax explained:
    • Pinning `18.3.1` in both workspaces prevents npm from hoisting React 19 over React Native 0.76.5's `^18.2.0` peer requirement.

### `tsconfig.base.json`, `apps/web/tsconfig.json` & `apps/api/src/store/store.ts`  [modified — 2026-12-05]
→ Purpose: Shared TypeScript compiler configuration and store schema-version parsing.
→ What I did: Enabled `allowImportingTsExtensions` and `noEmit` in `tsconfig.base.json`, scoped `apps/web/tsconfig.json` to `src/**`, and widened `parsed.schemaVersion` to `number | undefined` in `store.ts` so `tsc -b && vite build` passes cleanly.
→ Packages/imports used: TypeScript compiler config; `store.ts` uses Node stdlib only.
→ Connected to / integrated with:
    • reads or writes → consumed by `tsc -b` in `@kigly/web` build.
→ Flow:
    npm run build --workspace=@kigly/web -> tsc -b typechecks src/** -> vite build bundles dist/
→ Logic & syntax explained:
    • `const version: number | undefined = parsed.schemaVersion` avoids TS2367 literal narrowing when validating v1-v6 snapshots.

### `apps/web/src/pages/LandingHome.tsx`, `KiglyLogo.tsx`, `AuthScreen.tsx`, `App.tsx`, `index.html` & `apps/windows-agent/src/kigly_agent/tray.py`  [created/modified — 2026-12-05]
→ Purpose: Add the user's exact KIGLY heart logo unchanged and a click-anywhere Home landing screen that transitions to Sign In.
→ What I did: Copied the exact uploaded PNG byte-for-byte into `apps/web/public/kigly-logo.png`, `apps/android/src/assets/kigly-logo.png`, and `apps/windows-agent/src/kigly_agent/assets/kigly-logo.png`; updated `KiglyLogo.tsx` and `tray.py` to display it unchanged; created `LandingHome.tsx` and wired `App.tsx` + `AuthScreen.tsx`.
→ Packages/imports used: `react`, `../../../../packages/shared/src/index.ts`; `pathlib` in `tray.py`.
→ Connected to / integrated with:
    • imports / is imported by → `App.tsx` renders `LandingHome` first before `AuthScreen` and `DashboardShell`.
→ Flow:
    Open http://localhost:5173/ -> LandingHome (exact KIGLY logo) -> click heart or anywhere (or Enter/Space) -> AuthScreen (Sign In / Register / Connect Device)
→ Logic & syntax explained:
    • `KiglyLogo` uses `<img src="/kigly-logo.png" style={{ objectFit: "contain" }} />` so the original image pixels, colors, and proportions remain untouched.

### `apps/web/vite.config.ts`, `apps/web/src/App.tsx`, `apps/web/src/lib/api.ts`, `apps/web/src/pages/AuthScreen.tsx` & `apps/api/src/lib/http.ts`  [modified — 2026-12-05]
→ Purpose: Eliminate browser cross-origin and localhost IPv4/IPv6 reachability failures during local development.
→ What I did: Added Vite `/api`, `/health`, and `/ws` proxy rules targeting `127.0.0.1:4000`, defaulted `App.tsx` `API_BASE_URL` to same-origin `""`, updated `openRealtimeSocket` to derive WS URL from `window.location.origin` when same-origin, surfaced connection error details in `AuthScreen.tsx`, and allowed `127.0.0.1:5173` in dev CORS.
→ Packages/imports used: `vite`, `@vitejs/plugin-react`, Node `node:http`.
→ Connected to / integrated with:
    • calls / is called by → Vite dev server forwards browser `/api/*`, `/health/*`, and `/ws` to `apps/api`.
→ Flow:
    Browser fetch("/api/auth/register") -> Vite proxy (port 5173) -> Node API (127.0.0.1:4000)
→ Logic & syntax explained:
    • Same-origin proxying prevents CORS preflight mismatches and IPv6 `::1` vs `127.0.0.1` resolution failures in Chrome/Edge.

### `scripts/dev.mjs` & `package.json`  [created/modified — 2026-12-05]
→ Purpose: Start both the KIGLY API server (port 4000) and Vite Web dev server (port 5173) from a single `npm run dev` command.
→ What I did: Created `scripts/dev.mjs` spawning `apps/api/src/server.ts` and `node_modules/vite/bin/vite.js` via `process.execPath` (no shell), and added `"dev": "node scripts/dev.mjs"` to root `package.json`.
→ Packages/imports used: Node `node:child_process`, `node:path`.
→ Connected to / integrated with:
    • spawns → `apps/api/src/server.ts` and `apps/web` Vite server.
→ Flow:
    npm run dev -> spawns API (4000) + Vite (5173) -> forwards SIGINT/SIGTERM to both
→ Logic & syntax explained:
    • Using `process.execPath` directly avoids `shell: true` and Windows quoting issues while ensuring clean exit propagation if either child exits.

### `apps/web/src/lib/api.ts`, `apps/android/src/lib/androidClient.ts` & `apps/web/test/api-client.test.ts`  [modified — 2026-12-05]
→ Purpose: Fix browser `TypeError: Failed to execute 'fetch' on 'Window': Illegal invocation` in API clients.
→ What I did: Wrapped `fetchImpl` in `(input, init) => fetchImpl(input, init)` inside both `KiglyApiClient` and `KiglyAndroidClient` constructors, and added a strict `this`-check regression test in `apps/web/test/api-client.test.ts`.
→ Packages/imports used: Browser/Node `fetch`, `node:test`, `node:assert/strict`.
→ Connected to / integrated with:
    • called by → every API request in `AuthScreen.tsx`, `DashboardShell.tsx`, `ChatsPanel.tsx`, `DevicesPanel.tsx`, `SharePanel.tsx`, `NotificationsPanel.tsx`, and `apps/android`.
→ Flow:
    this.fetchImpl(url, init) -> arrow wrapper invokes fetchImpl(url, init) unbound (this === undefined/Window) -> browser fetch succeeds
→ Logic & syntax explained:
    • Calling a native DOM method stored as a property (`this.fetchImpl(...)`) passes the class instance as `this`, triggering `Illegal invocation` in Edge/Chrome. Wrapping it in `(input, init) => fetchImpl(input, init)` detaches `this`.


### `apps/web/src/styles/theme.css`, `apps/web/src/pages/LandingHome.tsx` & `apps/web/src/components/KiglyLogo.tsx`  [modified — 2026-12-05]
→ Purpose: Update the KIGLY home landing page per user design feedback: remove the sign-in hint pill, enlarge and brighten the heart logo without modifying the PNG file, and add minimal low-transparency pastel wave background animations.
→ What I did:
  - Added `@keyframes kigly-wave-slow`, `@keyframes kigly-wave-reverse`, `@keyframes kigly-heart-breathe`, `.kigly-landing`, `.kigly-wave-layer`, `.kigly-wave-back`, `.kigly-wave-mid`, `.kigly-wave-front`, `.kigly-heart-stage`, `.kigly-heart-glow`, and `.kigly-heart-img` to `apps/web/src/styles/theme.css`.
  - Updated `apps/web/src/pages/LandingHome.tsx` to remove the `"Click the heart or anywhere on this page to sign in"` pill, render 3 soft-opacity SVG pastel wave layers (`#DCCDFB`, `#F9D5E3`, `#EAE0FD`), display `KiglyLogo` at `size={460}` inside `.kigly-heart-glow` and `.kigly-heart-img`, and keep full-page click/keyboard navigation (`Enter`/`Space`) to Sign In.
  - Updated `apps/web/src/components/KiglyLogo.tsx` with `maxWidth: "82vw"` and `height: "auto"` so the larger logo stays responsive on smaller viewports.
→ Packages/imports used: React (`LandingHome.tsx`, `KiglyLogo.tsx`), CSS keyframes/filters (`theme.css`).
→ Connected to / integrated with:
  • rendered by → `apps/web/src/App.tsx` as the initial screen before `AuthScreen`.
→ Flow:
  LandingHome mounts -> animated pastel waves drift smoothly in background + brightened heart logo floats -> click/tap/Enter/Space anywhere triggers `onEnterAuth()` -> Sign In view loads
→ Logic & syntax explained:
  • `mix-blend-mode: multiply` blends the PNG's white margin seamlessly over the warm-white center gradient while `filter: brightness(1.08) saturate(1.14) drop-shadow(...)` brightens the heart without modifying `apps/web/public/kigly-logo.png` bytes.


### `apps/web/public/kigly-logo.png`, `apps/android/src/assets/kigly-logo.png`, `apps/windows-agent/src/kigly_agent/assets/kigly-logo.png`, `apps/web/src/styles/theme.css` & `apps/web/src/pages/LandingHome.tsx`  [modified — 2026-12-05]
→ Purpose: Remove the background from the KIGLY heart logo image (`195x195` transparent RGBA PNG), make the heart bigger and centered on the home page with the tagline directly beneath it, and make the pastel waves static.
→ What I did:
  - Estimated the smooth background gradient via a degree-2 polynomial fit, computed un-matted RGBA alpha and foreground colors preserving the heart and `Kigly` lettering, padded to square `(195, 195)` RGBA, and saved `kigly-logo.png` to web, android, and windows-agent assets.
  - Updated `apps/web/src/styles/theme.css` to remove wave/float `@keyframes` animations, align static `.kigly-wave-*` layers cleanly across `width: 100%`, remove `mix-blend-mode: multiply` from `.kigly-heart-img`, add `.kigly-sr-only`, and style `.kigly-landing-tagline`.
  - Updated `apps/web/src/pages/LandingHome.tsx` to render `KiglyLogo` at `size={340}` centered with `{APP_TAGLINE}` underneath and screen-reader `<h1>{APP_NAME}</h1>`.
→ Packages/imports used: Python `numpy`, `PIL`, `scipy.ndimage` (for asset cutout), React (`LandingHome.tsx`), CSS (`theme.css`).
→ Connected to / integrated with:
  • rendered across `LandingHome.tsx`, `AuthScreen.tsx`, `DashboardShell.tsx`, `apps/android`, and `apps/windows-agent`.
→ Flow:
  LandingHome mounts -> static pastel waves frame bottom + transparent centered heart logo (`340px`) + tagline underneath -> click/tap/Enter/Space opens Sign In
→ Logic & syntax explained:
  • Using a true RGBA cutout (`alpha=0` background) lets the heart sit cleanly on any pastel gradient or card background without `mix-blend-mode` darkening or halo artifacts.


### `apps/api/src/lib/static-web.ts`, `apps/api/src/config.ts`, `apps/api/src/app.ts`, `apps/api/test/static-web.test.ts`, `scripts/start.mjs`, `package.json`, `render.yaml`, `Dockerfile` & `.dockerignore`  [created/modified — 2026-12-05]
→ Purpose: Combine the KIGLY Web frontend and REST + WebSocket API into a single unified Node.js server and single-command deploy setup for free public hosting (Render, Koyeb, Railway, Fly.io, Docker, or tunnels).
→ What I did:
  - Created `apps/api/src/lib/static-web.ts` (`tryServeStaticWeb`) with path-traversal containment (`relative` check + null-byte/malformed URI guards), accurate MIME headers, asset caching, and SPA `index.html` fallback.
  - Updated `apps/api/src/config.ts` to read cloud `PORT` (`env.PORT ?? env.API_PORT`), default host to `0.0.0.0` in cloud/production, support `PUBLIC_URL`/`RENDER_EXTERNAL_URL` for `webOrigin`, and auto-detect `apps/web/dist` (or `WEB_DIST_DIR`).
  - Wired `tryServeStaticWeb` into `apps/api/src/app.ts` for non-API/non-health/non-WS GET/HEAD routes when `webDistDir` is configured.
  - Created `scripts/start.mjs` (auto-builds `apps/web` if `dist/index.html` is absent and starts `apps/api/src/server.ts`), added `"build"` and `"start"` scripts to root `package.json`, and added `render.yaml` (free Render Web Service blueprint), `Dockerfile`, `.dockerignore`, and regression tests in `apps/api/test/static-web.test.ts`.
→ Packages/imports used: Node `node:fs/promises`, `node:fs`, `node:path`, `node:child_process`, `node:test`, `node:assert/strict`.
→ Connected to / integrated with:
  • `npm run build` -> builds `apps/web/dist`; `npm start` -> runs `scripts/start.mjs` -> launches `apps/api/src/server.ts` serving both Web UI and API/WS on one port.
→ Flow:
  Request -> /api/* or /health/* or /ws handled by API/RealtimeHub -> other GET/HEAD served from `apps/web/dist` (or SPA `index.html`) -> traversal/missing extension returns 404
→ Logic & syntax explained:
  • Serving `apps/web/dist` from the same Node HTTP server removes the need for separate frontend hosting, avoids cross-origin CORS/WebSocket proxy issues, and lets any single Node/Docker host run the whole app with `npm start`.


### `.gitignore`  [modified — 2026-12-05]
→ Purpose: Prevent local KIGLY runtime user data/image blobs (`.kigly-data/`) from being committed to GitHub before cloud deployment.
→ What I did: Added `.kigly-data/` under `# Local runtime data & logs`.
→ Packages/imports used: N/A.
→ Connected to / integrated with: Git tracking & `render.yaml` deployment workflow.
→ Flow: `git add -A` ignores `.kigly-data/`, `node_modules/`, `dist/`, `.venv/`, and `.env*` automatically.
→ Logic & syntax explained: Matches existing `.docker-data/` ignore rule in `.gitignore`.


### `README.md`  [modified — 2026-12-05]
→ Purpose: Provide a clean, accurate GitHub landing README featuring the transparent KIGLY heart logo, feature summary, single-command dev & production usage, Render free deploy guide, environment table, and verified test commands.
→ What I did: Replaced stale test counts (`28` -> `30`) and removed the obsolete custom-logo notice; added centered `apps/web/public/kigly-logo.png` header, `scripts/start.mjs` / `npm start` single-server docs, `render.yaml` / `Dockerfile` guidance, and `config.ts` env var table.
→ Packages/imports used: Markdown / HTML header block for GitHub rendering.
→ Connected to / integrated with: GitHub repo `https://github.com/mkeerthana-08/Kigly.git` landing page.
→ Flow: Reader views GitHub repo -> sees centered transparent logo, quickstart (`npm run dev`), single-server deploy (`npm run build` / `npm start` / `render.yaml`), and verification commands (`npm test`, `npm run typecheck`, Python tests).
→ Logic & syntax explained: Standard GitHub-Flavored Markdown with centered `<p align="center">` header so the logo and tagline sit cleanly at the top of the repo page.


### `render.yaml` & `.node-version`  [created/modified — 2026-12-05]
→ Purpose: Fix Render Node runtime version (Node 24 for native `.ts` execution) and ensure `devDependencies` (`typescript`, `vite`) install during `buildCommand` even when `NODE_ENV=production`.
→ What I did: Added `.node-version` (`24.15.0`), added `NODE_VERSION: 24.15.0` in `render.yaml`, and updated `buildCommand` to `npm install --include=dev && npm run build`.
→ Packages/imports used: Render YAML / Node runtime version spec.
→ Connected to / integrated with: Render Web Service builds and `scripts/start.mjs`.
→ Flow: Render reads `.node-version` + `NODE_VERSION=24.15.0` -> installs Vite/TS with `--include=dev` -> `npm run build` -> `npm start` runs Node 24 native TS server.
→ Logic & syntax explained: Setting `NODE_ENV=production` at the service level causes `npm install` to skip `devDependencies` unless `--include=dev` is passed.


### `packages/shared/src/validation.ts`, `packages/shared/src/types.ts`, `apps/api/src/store/store.ts`, `apps/api/src/routes/auth.ts`, `apps/web/src/lib/api.ts`, `apps/web/src/pages/AuthScreen.tsx`, `apps/web/src/pages/DashboardShell.tsx` & `apps/api/test/auth-and-account.test.ts`  [modified — 2026-12-06]
→ Purpose: Replace the email/Gmail verification gate in the sign-in flow with direct username + password registration and persistence so users can sign up and log in immediately in production without SMTP.
→ What I did:
  - Added `validateUsername` and optional `UserProfile.username` in `packages/shared`.
  - Added `usernameIndex`, `findUserByUsername`, and `findUserByIdentifier` to `apps/api/src/store/store.ts` with atomic `db.json` persistence and deletion cleanup.
  - Updated `handleRegister` and `handleLogin` in `apps/api/src/routes/auth.ts` to support `{ username, password }` registration with `emailVerified: true` (`verificationRequired: false`) and identifier-based login (username or legacy email), while preserving email verification routes/behavior for legacy email callers.
  - Simplified `AuthScreen.tsx` to Username + Password Sign In and Create Account (auto-signing in right after saving the account), updated `DashboardShell.tsx` to show `Username` cleanly in Settings, and added a persistence regression test in `apps/api/test/auth-and-account.test.ts`.
→ Packages/imports used: `@kigly/shared`, Node `node:test`, `node:assert/strict`, React.
→ Connected to / integrated with: `AuthScreen.tsx` -> `KiglyApiClient` (`api.ts`) -> `auth.ts` -> `KiglyStore` (`db.json`).
→ Flow:
  Create account (username + password) -> API hashes with scrypt & saves to `db.json` (`emailVerified: true`) -> auto-login issues JWT + refresh token -> future Sign In matches `usernameIndex` + `verifyPassword`.
→ Logic & syntax explained:
  • Indexing `username` in lowercase (`usernameIndex`) guarantees case-insensitive uniqueness and login while preserving the user's preferred casing in `displayName`.


### `packages/shared/src/constants.ts`, `apps/api/src/routes/settings.ts`, `apps/api/src/routes/messages.ts`, `apps/api/src/routes/attachments.ts`, `apps/api/src/app.ts`, `apps/windows-agent/src/kigly_agent/agent.py`, `apps/web/public/sw.js`, `apps/web/src/lib/notifications.ts`, `apps/web/src/lib/api.ts`, `apps/web/src/main.tsx`, `apps/web/src/pages/DashboardShell.tsx`, `apps/web/src/pages/NotificationsPanel.tsx`, `apps/web/src/styles/theme.css` & `apps/api/test/notifications-and-privacy.test.ts`  [created/modified — 2026-12-06]
→ Purpose: Deliver real pop-up notifications and soft alert sound across every device (desktop browsers, mobile/Android browsers via Service Worker fallback, in-app floating toasts, and Windows agent) while strictly respecting DND / Quiet Hours, muted contacts, category toggles, and preview privacy.
→ What I did:
  - Added `notificationAlert` (`"notification:alert"`) to `SOCKET_EVENTS`, implemented `recordAndEmitNotification` + `POST /api/notifications/test` (`handleSendTestNotification`) in `settings.ts`, and wired it into `messages.ts`, `attachments.ts`, `app.ts`, and `agent.py` (for test pop-ups).
  - Created `apps/web/public/sw.js` and `apps/web/src/lib/notifications.ts` (`showDevicePopupNotification` with Service Worker `showNotification` fallback for Android browsers + Web Audio `playNotificationChime`), registered `/sw.js` in `main.tsx`, added tab self-echo deduplication (`recentlySentMessageIds`) + `sendTestNotification()` to `api.ts`.
  - Added auto-reconnecting WebSocket subscription, floating `.kigly-toast-stack` in-app popup toasts, OS browser notification triggering, and permission banner to `DashboardShell.tsx`; added Device Pop-up Alerts status + **"Enable pop-ups"** and **"Send test pop-up"** controls to `NotificationsPanel.tsx`; styled `.kigly-toast-stack` / `.kigly-toast` in `theme.css`.
  - Added DND suppression and real-time `notification:alert` WebSocket integration tests in `apps/api/test/notifications-and-privacy.test.ts`.
→ Packages/imports used: Browser Notification API, Service Worker API, Web Audio API, RFC 6455 WebSocket.
→ Connected to / integrated with: `messages.ts` / `attachments.ts` / `settings.ts` -> `RealtimeHub` -> `DashboardShell.tsx` + `agent.py`.
→ Flow:
  Message / image / test alert -> `recordAndEmitNotification` checks enabled, category, mute, Quiet Hours -> if allowed, emits `notification:alert` -> signed-in browsers show floating toast + OS/ServiceWorker popup + chime (if soundEnabled); if DND active, stored silently as `Delivered quietly`.
→ Logic & syntax explained:
  • Using Service Worker `registration.showNotification` when available ensures Android browsers display OS popups instead of throwing `Illegal constructor` on `new Notification()`, while in-app toasts guarantee visual alerts on every browser even without OS permission.


### `apps/web/src/styles/theme.css`  [modified — 2026-12-06]
→ Purpose: Remove stale leftover cloud/background CSS definitions (`.kigly-cloud-*` / `/kigly-clouds-bg.jpg`) so `.kigly-landing` and `.kigly-landing-tagline` have a single clean definition with zero Vite build warnings.
→ What I did: Deleted dead `.kigly-cloud-*` / `kigly-cloud-glide` block above `.kigly-sr-only`.
→ Packages/imports used: CSS.
→ Connected to / integrated with: `LandingHome.tsx`, `AuthScreen.tsx`, `DashboardShell.tsx`.
→ Flow: Clean `theme.css` compiles without warnings and styles the static pastel wave background, centered transparent heart logo, and tagline underneath.
→ Logic & syntax explained: Eliminating duplicate selectors ensures `.kigly-landing` and `.kigly-landing-tagline` rules cannot shadow or conflict.


### `apps/api/src/routes/contacts.ts`, `apps/api/src/realtime/ws-hub.ts`, `apps/api/src/routes/messages.ts`, `apps/api/src/routes/attachments.ts`, `apps/web/src/pages/DevicesPanel.tsx`, `apps/web/src/pages/ChatsPanel.tsx` & `apps/api/test/messaging-and-contacts.test.ts`  [modified — 2026-12-06]
→ Purpose: Clarify Device Pairing (6-digit code via Sign In → Connect a device) vs Contact Invites (`KIGLY-...` via Chats) and ensure direct web sessions always receive live `message:new` / `attachment:available` updates even when paired devices exist.
→ What I did:
  - Added explicit 6-digit check in `handleRedeemContactInvite` returning `PAIRING_CODE_IN_CONTACTS` with guidance when someone enters a device pairing code in the Contacts box.
  - Added `emitToWebSessions` on `RealtimeHub` (`client.deviceId === null`) and used it in `messages.ts` and `attachments.ts` so browser tabs signed in without a `deviceId` always stay synced alongside paired devices without duplicating frames.
  - Clarified wording in `DevicesPanel.tsx` and `ChatsPanel.tsx` and added a test in `apps/api/test/messaging-and-contacts.test.ts`.
→ Packages/imports used: `@kigly/shared`, Node `node:test`, React.
→ Connected to / integrated with: `DevicesPanel.tsx` <-> `pairing.ts`; `ChatsPanel.tsx` <-> `contacts.ts`; `RealtimeHub` <-> `DashboardShell.tsx` / `ChatsPanel.tsx`.
→ Flow:
  6-digit pairing code -> Sign In -> Connect a device -> owner approves in Devices; `KIGLY-...` invite -> Chats -> Contacts & Invites -> owner accepts contact.
→ Logic & syntax explained:
  • Filtering `client.deviceId === null` inside `emitToWebSessions` prevents double-emitting to already-notified paired `deviceId` sockets while guaranteeing web tabs never miss live messages.


### `apps/api/src/routes/settings.ts`, `apps/web/src/lib/api.ts`, `apps/web/src/pages/DashboardShell.tsx`, `apps/web/src/pages/ChatsPanel.tsx` & `apps/web/src/styles/theme.css`  [modified — 2026-12-06]
→ Purpose: Eliminate self-echo popup notification race on the sending tab and make mobile Chats layout responsive while clarifying Contacts vs My Devices.
→ What I did:
  - Included `clientMessageId` in `notification:alert` WebSocket payloads (`settings.ts`) and recorded `clientMessageId` before awaiting HTTP responses inside `api.ts` so `wasRecentlySentByTab` prevents the sending tab from popping up on its own messages while all other devices/tabs still alert.
  - Replaced inline fixed-width `ChatsPanel` grid with responsive `.kigly-chats-grid` in `theme.css` (1-column stack under `780px` width for phones) and clarified the `Contacts & Invites` description.
→ Packages/imports used: React, TypeScript, CSS Grid.
→ Connected to / integrated with: `ChatsPanel.tsx` -> `KiglyApiClient` -> `DashboardShell.tsx`.
→ Flow:
  Send message -> `rememberSentClientId(clientMessageId)` immediately -> HTTP POST + WebSocket `notification:alert` -> sending tab skips own echo; receiver phone/other tab pops up toast + OS alert + chime.
→ Logic & syntax explained:
  • Tracking `clientMessageId` pre-flight avoids the race where a WebSocket broadcast reaches the browser before the HTTP response resolves.


### `apps/web/src/lib/api.ts`, `apps/web/src/pages/DashboardShell.tsx`, `apps/web/src/pages/ChatsPanel.tsx` & `apps/api/test/pairing-and-devices.test.ts`  [modified — 2026-12-06]
→ Purpose: Prevent Render/mobile WebSocket idle disconnects, refresh expired access tokens on WS 4001 instead of silently losing sync, add lightweight active-tab chat polling fallback, and surface the signed-in `@username` in the sidebar.
→ What I did:
  - Added a 20s `{ event: "ping" }` keepalive interval inside `openRealtimeSocket` (`api.ts`).
  - Updated `DashboardShell.tsx` to silently call `api.refreshSession()` on WS `4001`, re-sync on browser `focus`/`visibilitychange`, ignore `pong` frames, and show `Signed in as @{username}` in the sidebar.
  - Added a 3.5s visible-tab sync interval to `ChatsPanel.tsx` and an end-to-end paired-device-to-laptop `My Devices` test in `apps/api/test/pairing-and-devices.test.ts`.
→ Packages/imports used: WebSocket API, React hooks, Node `node:test`.
→ Connected to / integrated with: `RealtimeHub` <-> `KiglyApiClient` <-> `DashboardShell` / `ChatsPanel`.
→ Flow:
  WS connect -> 20s ping/pong keepalive prevents Render proxy drop -> on 4001 expiry, `refreshSession()` re-auths WS -> `visibilitychange` + 3.5s active-tab sync guarantees zero missed messages between Phone and Laptop.
→ Logic & syntax explained:
  • Reverse proxies like Render drop idle WebSockets after ~30–55s; periodic pings plus visible-tab polling guarantee messages sent from a phone always show on the laptop.


### `apps/web/src/lib/notifications.ts`, `apps/web/src/pages/DashboardShell.tsx` & `apps/web/src/pages/NotificationsPanel.tsx`  [modified — 2026-12-06]
→ Purpose: Guarantee pop-up notifications & chime alerts never get lost when a mobile browser sleeps or Render drops WebSockets, and keep the OS pop-up permission banner accessible on every tab.
→ What I did:
  - Added `unlockNotificationAudio()` and `ctx.resume()` in `notifications.ts` so sound chimes play reliably after user interaction.
  - Added HTTP notification catch-up syncing (`syncCatchupNotifications` with `seenAlertIdsRef` deduplication) on initial auth, WebSocket reconnect, focus/visibility change, and 4.5s active polling in `DashboardShell.tsx`, and moved the `Enable pop-ups` banner above tabs so it appears everywhere when permission is `"default"`.
  - Synced `onPermissionChange` and audio unlock in `NotificationsPanel.tsx`.
→ Packages/imports used: Web Audio API, Notification API, React hooks.
→ Connected to / integrated with: `DashboardShell.tsx` <-> `/api/notifications/history` & `/api/settings/notifications` + `/ws`.
→ Flow:
  WS alert OR HTTP catch-up sees unread non-suppressed alert -> `seenAlertIdsRef` deduplicates -> `wasRecentlySentByTab` skips sender echo -> toast + OS/SW popup + sound chime fire once per alert on every receiving device.
→ Logic & syntax explained:
  • Initializing `seenAlertIdsRef` on login prevents old historical notifications from replaying, while `4.5s` / on-resume polling catches any alert missed while a phone browser suspended its WebSocket.


### `apps/web/public/manifest.webmanifest`, `apps/web/public/icon-192.png`, `apps/web/public/icon-512.png`, `apps/web/public/apple-touch-icon.png`, `apps/web/public/sw.js`, `apps/web/index.html`, `apps/web/src/lib/install.ts`, `apps/api/src/lib/static-web.ts`, `apps/api/test/static-web.test.ts`, `apps/web/src/pages/AuthScreen.tsx`, `apps/web/src/pages/ChatsPanel.tsx`, `apps/web/src/pages/DashboardShell.tsx`, `apps/web/src/pages/NotificationsPanel.tsx` & `apps/web/src/styles/theme.css`  [created/modified — 2026-12-07]
→ Purpose: Turn KIGLY into a downloadable/installable cross-platform Progressive Web App (PWA) for Android, iOS, Windows, and macOS while keeping all existing features intact and making the UI compact and responsive on mobile screens.
→ What I did:
  - Generated 192x192, 512x512, and 180x180 Apple Touch icons from `kigly-logo.png`, added `manifest.webmanifest` (`display: "standalone"`), added a pass-through `fetch` handler in `sw.js`, and added `.webmanifest` MIME type (`application/manifest+json`) in `apps/api/src/lib/static-web.ts` + test in `static-web.test.ts`.
  - Added mobile/PWA meta tags in `apps/web/index.html` and created `apps/web/src/lib/install.ts` (`useInstallApp` hook handling `beforeinstallprompt`, standalone detection, and iOS Add-to-Home-Screen guide), wired into `DashboardShell.tsx` and `NotificationsPanel.tsx`.
  - Made `@media (max-width: 780px)` layout compact and mobile-friendly in `theme.css`, `DashboardShell.tsx`, `AuthScreen.tsx`, and `ChatsPanel.tsx` (sticky top brand + actions row, horizontally scrollable nav pills, 16px mobile inputs to avoid iOS zoom, responsive chat thread & toast bounds).
→ Packages/imports used: Web App Manifest, Service Worker API, `beforeinstallprompt`, CSS Grid & Flexbox.
→ Connected to / integrated with: All screens of `@kigly/web` and static serving in `@kigly/api`.
→ Flow:
  User visits KIGLY on Phone or Desktop -> browser recognizes PWA (`manifest.webmanifest` + `sw.js`) -> user taps `Install App` (or Share -> Add to Home Screen on iOS) -> standalone KIGLY app installs cleanly and unlocks iOS/Android/Desktop app mode & notifications.
→ Logic & syntax explained:
  • Serving `.webmanifest` with `application/manifest+json` is mandatory when `X-Content-Type-Options: nosniff` is active so Android/iOS browsers accept the install manifest.


### `apps/web/public/kigly-logo.png`, `apps/android/src/assets/kigly-logo.png`, `apps/windows-agent/src/kigly_agent/assets/kigly-logo.png`, `apps/web/public/icon-192.png`, `apps/web/public/icon-512.png`, `apps/web/public/apple-touch-icon.png`, `apps/api/src/lib/web-push.ts`, `apps/api/src/store/store.ts`, `apps/api/src/routes/settings.ts`, `apps/api/src/app.ts`, `apps/web/public/sw.js`, `apps/web/src/lib/api.ts`, `apps/web/src/lib/notifications.ts`, `apps/web/src/pages/DashboardShell.tsx`, `apps/web/src/pages/NotificationsPanel.tsx` & `apps/api/test/notifications-and-privacy.test.ts`  [created/modified — 2026-12-07]
→ Purpose: Install the final KIGLY heart logo across all apps without changing any logo features, and add real encrypted W3C Web Push (VAPID + RFC 8291 `aes128gcm`) plus a dedicated **Send Notification Across Devices** flow so notifications reach phones/laptops even when backgrounded or locked while still enforcing DND.
→ What I did:
  - Extracted transparent 512x512 RGBA cutout (`kigly-logo.png`) from the user's final artwork (keeping all heart outlines, gradients, and sparkly `Kigly` lettering intact), synced across Web, Android, and Windows Agent, and regenerated `icon-192.png`, `icon-512.png`, and `apple-touch-icon.png`.
  - Built zero-dependency `apps/api/src/lib/web-push.ts` (P-256 VAPID keygen/JWT signing + RFC 8291 `aes128gcm` encryption), persisted `vapidKeys` & `webPushSubscriptions` in `store.ts` (schema v7), and wired `/api/push/vapid-public-key`, `/api/push/subscribe`, and `/api/notifications/send` in `settings.ts` & `app.ts`.
  - Added `push` handler in `sw.js`, `subscribeDeviceToWebPush` in `notifications.ts` & `DashboardShell.tsx`, and the **Send Notification Across Devices** form + subscription indicator in `NotificationsPanel.tsx`.
  - Added RFC 8291 crypto decryption, VAPID signature verification, and `/api/notifications/send` tests in `apps/api/test/notifications-and-privacy.test.ts`.
→ Packages/imports used: Node `node:crypto`, Service Worker Push API, React.
→ Connected to / integrated with: `settings.ts` -> `web-push.ts` -> browser Push Service -> `sw.js` `push` -> OS notification.
→ Flow:
  Click `Enable pop-ups` -> subscribes browser `PushManager` via VAPID key -> `/api/push/subscribe` stores endpoint -> any message/image/custom notification checks DND/Quiet Hours -> emits WS `notification:alert` + sends encrypted Web Push -> device OS shows popup even when backgrounded.
→ Logic & syntax explained:
  • Pure Node `node:crypto` ECDH + HKDF-SHA256 + AES-128-GCM + ES256 VAPID requires zero external npm dependencies and works directly on Render and local Node 24.


### `apps/api/src/lib/web-push.ts`, `apps/api/src/store/store.ts`, `apps/api/src/routes/{settings.ts,messages.ts,attachments.ts}`, `apps/api/src/app.ts`, `apps/web/src/lib/{api.ts,notifications.ts}`, `apps/web/src/pages/{DashboardShell.tsx,ChatsPanel.tsx,SharePanel.tsx,NotificationsPanel.tsx}` & `apps/api/test/notifications-and-privacy.test.ts`  [modified — 2026-12-07]
→ Purpose: Route notifications and image/message alerts strictly to the chosen recipient device by name, exclude the sending device/tab from receiving self-notifications, move Send Notification from Notifications into Chats, and fix the stale-device `"Could not load notifications."` error.
→ What I did:
  - Added `deviceLabel` on Web Push subscriptions (`store.ts`, `settings.ts`, `notifications.ts` via `getFriendlyDeviceLabel()`), `GET /api/notifications/targets` (`handleListNotificationTargets`) returning named paired devices, push subscriptions, and accepted contacts, and `WebPushTargetFilter` / `EmitNotificationOptions` (`excludeEndpoint`, `senderTabId`, `targetDeviceId`, `targetSubscriptionId`) across `web-push.ts`, `settings.ts`, `messages.ts`, and `attachments.ts`.
  - Fixed `handleGetNotificationSettings` so an implicit stale `deviceId` in a JWT falls back cleanly to global preferences (instead of returning `404 DEVICE_NOT_FOUND`), and cleared error banners at the top of `NotificationsPanel.tsx`'s `loadAll()`.
  - Updated `KiglyApiClient` (`api.ts`) with per-tab `tabId`, `localPushEndpoint`, and `recentlySentNotificationIds` tracking, and updated `DashboardShell.tsx` to suppress toast/OS pop-ups on the sending tab or non-target devices.
  - Moved the **Send Notification** card from `NotificationsPanel.tsx` into `ChatsPanel.tsx` (with device-by-name / contact selection and quick per-message `"Notify device"` selector in `My Devices` + collapsible `Contacts & Invites`), and updated `SharePanel.tsx` so **Share a Private Image** lists connected devices by name alongside contacts.
→ Packages/imports used: React, `@kigly/shared`, Node `node:test`.
→ Connected to / integrated with: `ChatsPanel.tsx` & `SharePanel.tsx` -> `/api/notifications/targets` -> `/api/notifications/send`, `/api/messages`, `/api/attachments/complete`.
→ Flow:
  Choose recipient device by name -> client attaches `targetDeviceId`/`targetSubscriptionId`, `senderTabId`, and `excludeEndpoint` -> API routes WS + Web Push strictly to the target recipient -> sender sees no self-popup.
→ Logic & syntax explained:
  • Excluding `excludeEndpoint` at Web Push dispatch and checking `senderTabId` / `recentlySentNotificationIds` / `targetDeviceId` on WebSocket and catch-up sync guarantees sender devices never pop up their own outgoing alerts.


### `apps/web/src/pages/{AuthScreen.tsx,DevicesPanel.tsx,ChatsPanel.tsx,DashboardShell.tsx}`  [modified — 2026-12-07]
→ Purpose: Simplify Sign In & Devices by removing the web 6-digit `"Connect a device"` / `"Add a device"` pairing flow and moving **Contacts & Invites** onto the **Devices** page.
→ What I did:
  - Removed `mode === "pair"` and the `"Connect a device"` button from `AuthScreen.tsx` (leaving clean Username + Password `Sign in` and `Create account`).
  - Removed the `"Add a device"` 6-digit pairing generator UI from `DevicesPanel.tsx` and moved the full **Contacts & Invites** workflow (`Create invite code`, `Join`, incoming `Accept`/`Reject`, accepted contacts + `Message`) into `DevicesPanel.tsx`, alongside the active push-alert / connected devices list.
  - Removed `Contacts & Invites` from `ChatsPanel.tsx` and wired `initialConversationId` + `onOpenChat` in `DashboardShell.tsx` so clicking **Message** on a contact in **Devices** opens that conversation directly in **Chats**.
→ Packages/imports used: React, `@kigly/shared`.
→ Connected to / integrated with: `DevicesPanel.tsx` -> `DashboardShell.tsx` -> `ChatsPanel.tsx`.
→ Flow:
  Devices -> Contacts & Invites (`KIGLY-...`) -> Accept -> Message -> `onOpenChat(convId)` opens Chats directly to that contact thread.
→ Logic & syntax explained:
  • Keeping backend `/api/pairing/*` routes intact preserves CLI/API agent compatibility while keeping the web UI free of two competing connection flows.
