# KIGLY

> **"A little care, wherever you are."**

KIGLY is a cross-device messaging and private image-sharing application for Windows, Web, and Android. Devices pair via short-lived one-time codes with explicit owner approval and support transparent background receiving on Windows without hiding from the user or bypassing OS controls.

> **Logo Notice:** Custom logo slot is ready in `apps/web/src/components/KiglyLogo.tsx` (`logoSrc` prop) — drop your image into `apps/web/public/` when ready.

---

## Project Layout

```text
Kigly/
├── packages/shared/       # Domain enums, TS types, state machines, magic-byte & input validators
├── apps/api/              # Node.js 24 TypeScript REST + RFC 6455 WebSocket API & private storage
├── apps/web/              # React + Vite TypeScript warm lavender/blush dashboard
├── apps/windows-agent/    # Python 3.13 least-privilege Windows tray/background receiver (DPAPI + SQLite)
├── apps/android/          # React Native + TypeScript + FCM minimal-payload Android client
├── docs/                  # Design note, ADRs (0001-0005), runbooks, privacy, readiness, verification report
├── code-exp.md            # Per-file code explanation (code-like-pro standard)
├── KIGLY_PROGRESS_AND_CODE_DOCS.txt  # Consolidated step-by-step project & code documentation
└── TODO.md                # Master checklist
```

---

## Quickstart & Verified Commands

### 1. Run the Full App (API + Web Dashboard in One Command)
```powershell
npm run dev
```
Then open `http://localhost:5173/`.

### 2. Run Offline-Capable Test Suites
```powershell
# Run all 28 Node.js tests (shared, API, Web client, Android client)
node --test packages/shared/test/*.test.ts apps/api/test/*.test.ts apps/web/test/*.test.ts apps/android/test/*.test.ts

# Run all 4 Python Windows Agent tests (DPAPI, quiet hours, SQLite, live Node API E2E)
python -X dev -W error -m unittest discover -s apps/windows-agent/tests -v

# Start the API locally (persists atomically to .kigly-data/)
node apps/api/src/server.ts
```

### 2. Run the Windows Background Agent (Windows 10/11, Python 3.13+)
```powershell
$env:PYTHONPATH = "apps/windows-agent/src"
python -m kigly_agent doctor
python -m kigly_agent pair --code 123456 --name "My Windows Laptop"
python -m kigly_agent run
```

### 3. Build Web Dashboard & Android (Requires Online `npm install` / Android SDK)
```powershell
npm install
npm run build --workspace=@kigly/web
# Android (requires Android SDK + google-services.json):
npm run android --workspace=@kigly/android
# Package Windows Agent .exe (requires PyInstaller):
.\apps\windows-agent\scripts\build_windows_exe.ps1
```

---

## Security, Privacy & Operations Docs
- Master Checklist: [TODO.md](TODO.md)
- Consolidated Step Docs: [KIGLY_PROGRESS_AND_CODE_DOCS.txt](KIGLY_PROGRESS_AND_CODE_DOCS.txt)
- Per-file Code Explanations: [code-exp.md](code-exp.md)
- Tier 3 Design Note & STRIDE: [docs/design-note.md](docs/design-note.md)
- Privacy & Retention Disclosure: [docs/PRIVACY.md](docs/PRIVACY.md)
- Readiness Checklist & Debt Ledger: [docs/readiness-checklist.md](docs/readiness-checklist.md) | [docs/DEBT.md](docs/DEBT.md)
- Runbooks: [docs/runbooks/](docs/runbooks/)
- Machine-Generated Verification Gate Report: [docs/verification-report.md](docs/verification-report.md)
