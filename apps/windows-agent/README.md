# KIGLY Windows Background Agent

A transparent, least-privilege background receiver for Windows 10/11 that receives KIGLY messages and images even when the web dashboard window is closed.

- **Zero admin privileges required** (runs strictly in the user session).
- **Credentials protected via Windows DPAPI** (`CryptProtectData` bound to your Windows account).
- **Clear user controls:** visible tray/control window with **Open Dashboard**, **Pause / Resume**, **Start at Sign-in (opt-in)**, **Exit**, and **Disconnect & Uninstall**.
- **Respects OS controls:** honors quiet hours, preview settings, and Windows Focus/DND without hidden bypasses.

## Quick Commands (Python 3.13+, zero external dependencies required)

```powershell
$env:PYTHONPATH = "apps/windows-agent/src"

# 1. Check local environment & paths
python -m kigly_agent doctor

# 2. Pair with a 6-digit code generated in the KIGLY web dashboard
python -m kigly_agent pair --code 123456 --name "My Windows Laptop"

# 3. Start background receiver (tray / status window, or --headless for terminal)
python -m kigly_agent run

# 4. Pause / Resume / Status / Uninstall
python -m kigly_agent pause
python -m kigly_agent resume
python -m kigly_agent status
python -m kigly_agent uninstall --purge-data
```
