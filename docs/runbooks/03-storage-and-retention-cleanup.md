# Runbook: Private Storage & Retention Cleanup

Last tested: 2026-12-05 by Engineering Lead. Owner: Backend On-Call. Escalation: Project Maintainer.

- **Impact:** Abandoned `pending` image uploads or expired retained messages consume disk/bucket quota if cleanup stalls.
- **Detect:** Growth in `KIGLY_BLOB_DIR` / S3 bucket size outpacing active `Attachment` records, or `FILE_TOO_LARGE` / disk-space alerts.
- **Triage (first 5 minutes):**
  1. Check `KIGLY_BLOB_DIR` disk free space.
  2. Inspect counts of `status === "pending"` attachments older than 15 minutes and expired messages under `30d`/`90d` retention policies.
- **Mitigate (safest first):**
  1. Back up `KIGLY_DATA_FILE` before manual maintenance.
  2. Trigger `purgeOrphanPendingAttachments(store, objectStorage)` and `store.purgeExpiredMessages()` via maintenance runner.
  3. Never delete `.bin` blobs directly without confirming their `Attachment` status is `"deleted"` or `"rejected"`.
- **Verify recovery:** Orphan count returns to `0`, disk usage stabilizes, and active attachments still serve `200` on authorized download.
- **Escalate when:** Active user blobs are missing (`404 BLOB_MISSING`) or disk remains >85% full after purge.
- **Root-cause pointers:** `apps/api/src/routes/attachments.ts`, `apps/api/src/storage/object-storage.ts`, `apps/api/src/store/store.ts`.
- **Follow-up:** Wire periodic background scheduler in production container entrypoint.
