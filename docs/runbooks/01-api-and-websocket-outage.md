# Runbook: API and WebSocket Outage

Last tested: 2026-12-05 by Engineering Lead. Owner: Backend On-Call. Escalation: Project Maintainer.

- **Impact:** Users cannot sign in, pair devices, send messages, or receive real-time WebSocket events; offline messages remain queued on client retry until API recovers.
- **Detect:** `GET /health/ready` returns non-200 or times out (`>3s`); Windows agent tray shows `reconnecting`.
- **Triage (first 5 minutes):**
  1. Check process & readiness: `Invoke-RestMethod http://127.0.0.1:4000/health/ready` (expected `status: "ready"`).
  2. Check structured API logs for `unhandled request error` or storage write failures (`ENOSPC` / `EACCES`).
  3. Confirm disk space and permissions on `KIGLY_DATA_FILE` and `KIGLY_BLOB_DIR` (or MongoDB/MinIO health if enabled).
- **Mitigate (safest first):**
  1. Restart the API process (`SIGINT`/`SIGTERM` triggers graceful drain, then `node apps/api/src/server.ts`).
  2. If disk is full, run retention/orphan attachment cleanup after verifying backups.
  3. If a bad deployment caused regressions, roll back to the previous Git tag and restart.
- **Verify recovery:** `GET /health/ready` returns `200`, WebSocket `/ws` accepts authenticated upgrades, and `GET /api/messages/pending` drains queued deliveries.
- **Escalate when:** Outage exceeds 15 minutes or data corruption is suspected in `db.json` / MongoDB.
- **Root-cause pointers:** `apps/api/src/server.ts`, `apps/api/src/store/store.ts`, `apps/api/src/realtime/ws-hub.ts`.
- **Follow-up:** Complete a postmortem (`engineer.skill/engineer/assets/templates/postmortem.md`).
