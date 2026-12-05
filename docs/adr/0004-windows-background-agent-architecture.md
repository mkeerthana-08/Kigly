# ADR-0004: Windows Background Agent Architecture

Date: 2026-12-05
Status: Accepted
Deciders: Project Owner & Engineering Lead
Reversibility: two-way door (replaceable client using the same REST + Socket.IO API)

- **Context:** KIGLY must receive messages and images on a Windows laptop even when the browser/main UI window is closed, without hiding from the owner, requiring admin privileges, or bypassing Windows Focus/DND controls.
- **Options considered:**
  - *(a) Python 3.13 user-session tray application (`pystray` + `python-socketio` + `httpx` + SQLite + Windows DPAPI/`keyring` + Windows toast notifications)* — Lightweight, fast to iterate, transparent tray icon with Pause/Exit/Uninstall, runs with least privilege.
  - *(b) Windows System Service (LocalSystem)* — Over-privileged, cannot directly show interactive user tray controls or session-0 toast UI cleanly, harder for users to understand/control.
  - *(c) Full Electron desktop app* — Heavy memory footprint (~150+ MB idle) just to keep a background socket open.
- **Decision:** We will use option **(a)**: a visible, non-admin Python 3.13 tray agent in `apps/windows-agent`, packaged later into an installer/executable. It connects via authenticated Socket.IO, stores pending messages atomically in local SQLite, sends `message:delivered` ACKs, respects quiet hours and Windows notification settings, and provides Pause / Resume / Open Dashboard / Startup Toggle / Exit / Uninstall controls.
- **Consequences:**
  - *Positive:* Least privilege, clear user trust and consent, small footprint, easy to test on Windows 11.
  - *Negative:* Requires PyInstaller/MSIX packaging and code-signing considerations before public distribution so SmartScreen does not flag unsigned binaries.
  - *Risks & detection:* Silent crash or stuck reconnect -> logged with rotating local logs and tray status indicator (`Connected` / `Reconnecting` / `Paused`).
- **Revisit when:** User demand requires an integrated native desktop window rather than tray + web dashboard.
- **References:** `KIGLY_End_to_End_Project_Blueprint.txt` (Sections 4.6, 7.E, 11, 12).
