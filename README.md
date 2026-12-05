<p align="center">
  <img src="apps/web/public/kigly-logo.png" alt="KIGLY logo" width="140" />
</p>

<h1 align="center">KIGLY</h1>

<p align="center">
  <em>"A little care, wherever you are."</em>
</p>

<p align="center">
  Cross-device real-time messaging and private image sharing across Web, Windows, and Android — built with explicit device pairing approval, WebSockets, and strict access controls.
</p>

---

## Features

- **Account Security & Controls:** Email verification, password reset, `scrypt` password hashing, JWT access tokens, rotating refresh tokens, logout-all, JSON data export, and full account deletion.
- **Explicit Device Pairing & Revocation:** Short-lived single-use 6-digit pairing codes with owner approval, live device status tracking, device renaming, and instant WebSocket revocation eviction.
- **Real-Time Messaging & Offline Sync:** Live delivery and read receipts over RFC 6455 WebSockets (`/ws`), idempotent message sends, contact-approval gating, search, and pending-message sync on reconnect.
- **Private Image Sharing:** JPEG, PNG, and WebP uploads (up to 10 MiB) validated by magic bytes, stored outside web roots, and served via signed time-limited authorization tokens.
- **Minimal Pastel Web UI:** Clean centered landing page leading into Sign In and the responsive Light/Dark dashboard (`Home`, `Chats`, `Share`, `Devices`, `Notifications`, `Settings`).
- **Windows & Android Support:** Least-privilege Python tray/background agent (DPAPI + SQLite) for Windows and React Native + FCM Android client.

---

## Project Structure

```text
Kigly/
├── apps/
│   ├── api/             # Node.js 24 TypeScript REST, WebSocket hub & static SPA host
│   ├── web/             # React + Vite TypeScript dashboard
│   ├── windows-agent/   # Python 3.13 Windows tray/background receiver (DPAPI + SQLite)
│   └── android/         # React Native + TypeScript + FCM Android client
├── packages/
│   └── shared/          # Domain types, constants, state machines & validators
├── scripts/
│   ├── dev.mjs          # Single-command local dev launcher (API :4000 + Vite :5173)
│   └── start.mjs        # Single-server production launcher (UI + API + WS on one port)
├── docs/                # Design notes, ADRs (0001–0005), runbooks, privacy & reports
├── render.yaml          # Free Render Web Service Blueprint
├── Dockerfile           # Container image for single-server cloud hosting
└── package.json         # Root workspaces & unified scripts
```

---

## Quickstart (Local Development)

**Prerequisites:** Node.js `>=22` (tested on Node `v24.15.0`) and npm `>=10`.

```powershell
npm install
npm run dev
```

Open **`http://localhost:5173/`** in your browser.  
`npm run dev` starts both the API server (`127.0.0.1:4000`) and Vite (`localhost:5173`), proxying `/api`, `/health`, and `/ws`.

> **Tip:** In local dev mode, account verification and password reset tokens are pre-filled automatically on screen so you can test the full lifecycle immediately without external SMTP.

---

## Single-Server Production Mode

Combine the built frontend (`apps/web/dist`) and backend into one unified Node server on a single port:

```powershell
npm run build
npm start
```

By default, the combined server listens on `PORT` (default `4000`) and serves the UI, REST API (`/api/*`), health checks (`/health/live`, `/health/ready`), and WebSockets (`/ws`) together.

---

## Free Public Deployment (Render)

[render.yaml](render.yaml) is preconfigured for Render's **Free Web Service** tier:

1. Push this repository to GitHub.
2. Open [Render Dashboard](https://dashboard.render.com/) → **New +** → **Blueprint** and select this repository.
3. Click **Apply** to deploy using `npm install && npm run build` and `npm start`.

> **Free-tier note:** Render's free Web Service spins down after ~15 minutes of inactivity and uses `/tmp/kigly-data` (ephemeral across restarts). Attach a persistent disk/database if you need durable cloud persistence.

### Environment Variables

| Variable | Default (`development`) | Required in `production` | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | `development` | Yes (`production`) | Runtime mode |
| `PORT` / `API_PORT` | `4000` | Auto-set by host | Listening port (`PORT` takes precedence) |
| `API_HOST` | `127.0.0.1` (`0.0.0.0` in prod/`PORT`) | Optional | Bind address |
| `JWT_ACCESS_SECRET` | Dev placeholder | **Yes (32+ chars)** | Signing secret (fails closed in prod if weak) |
| `WEB_ORIGIN` | `http://localhost:5173` | Recommended | Allowed browser origin for CORS |
| `KIGLY_DATA_FILE` | `.kigly-data/db.json` | Recommended | Atomic JSON store path |
| `KIGLY_BLOB_DIR` | `.kigly-data/blobs` | Recommended | Private image storage directory |

---

## Windows Background Agent & Android Client

### Windows Agent (Windows 10/11, Python 3.13+)
```powershell
$env:PYTHONPATH = "apps/windows-agent/src"
python -m kigly_agent doctor
python -m kigly_agent pair --code 123456 --name "My Windows Laptop"
python -m kigly_agent run
```
Build `.exe` (requires PyInstaller):
```powershell
.\apps\windows-agent\scripts\build_windows_exe.ps1
```

### Android Client
```powershell
# Requires Android SDK + google-services.json
npm run android --workspace=@kigly/android
```

---

## Testing & Verification

```powershell
# Run all 30 Node.js tests across shared, api, web, and android
npm test

# Type-check all JS/TS workspaces
npm run typecheck

# Run Python Windows Agent tests (DPAPI, quiet hours, SQLite, live API E2E)
python -X dev -W error -m unittest discover -s apps/windows-agent/tests -v

# Run security hygiene scan
npm run hygiene
```

---

## Documentation & Security

- Security Policy: [SECURITY.md](SECURITY.md)
- Architecture & STRIDE Design Note: [docs/design-note.md](docs/design-note.md)
- Privacy & Retention Disclosure: [docs/PRIVACY.md](docs/PRIVACY.md)
- Operational Runbooks: [docs/runbooks/](docs/runbooks/)
- Readiness Checklist & Debt Ledger: [docs/readiness-checklist.md](docs/readiness-checklist.md) | [docs/DEBT.md](docs/DEBT.md)
- Per-File Code Guide: [code-exp.md](code-exp.md)
