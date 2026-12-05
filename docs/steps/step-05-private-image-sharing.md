# Step 5 Documentation: Private Image Sharing & Security Controls

**Date:** 2026-12-05
**Checklist Covered:** `TODO.md` Phase E (`E1`–`E4`)

---

## 1. What Was Built in This Step

We implemented **Slice 4**: private image upload authorization, streaming size enforcement, magic-byte file verification, SHA-256 checksums, short-lived signed download URLs, orphan-upload cleanup, and the Web `Share` + in-chat image UI.

### A. Private Object Storage (`apps/api/src/storage/object-storage.ts`)
* `ObjectStoragePort` interface + `PrivateObjectStorage` implementation (supports memory mode for isolated tests and local private disk directory `.kigly-data/blobs` for dev, with a clean seam for S3/MinIO in production).
* **Path-traversal protection:** Keys are always generated server-side (`${userId}/${attachmentId}.bin`), and every disk operation verifies `resolvedPath.startsWith(rootDir + path.sep)` before reading or writing.
* **Signed Blob Tokens (`signBlobToken`, `verifyBlobToken`):** HMAC-SHA256 tokens with explicit operation binding (`"upload"` vs `"download"`), authorized `uid`, `aid`, and `120 s` expiry, verified with `timingSafeEqual`.

### B. Attachment Routes (`apps/api/src/routes/attachments.ts`)
1. `POST /api/attachments/upload-authorisation` — Validates conversation access, declared MIME (`image/jpeg | image/png | image/webp` — blocking SVG XSS vectors), and declared size (`<= 10 MiB`), returning a short-lived signed upload URL.
2. `PUT /api/attachments/upload/:uploadToken` — Verifies upload token, streams bytes while enforcing the `10 MiB` cap (`413 FILE_TOO_LARGE` if exceeded), and stores the blob privately.
3. `POST /api/attachments/complete` — Reads uploaded bytes, inspects **real magic bytes** via `detectImageMimeFromBytes`, rejects & deletes spoofed files (e.g., `.exe` renamed to `.jpg`), records SHA-256 `checksum`, activates the attachment, and optionally creates an idempotent `image` message emitting `attachment:available` & `message:new`.
4. `GET /api/attachments/:attachmentId/download-authorisation` — Verifies conversation membership (IDOR guard) and returns a `120 s` signed download link.
5. `GET /api/attachments/download/:downloadToken` — Re-verifies token signature, expiry, and participant access; serves bytes with `X-Content-Type-Options: nosniff` and `Cache-Control: private, no-store`.
6. `DELETE /api/attachments/:attachmentId` & `purgeOrphanPendingAttachments(...)` — Owner-only deletion and stale pending upload cleanup.

### C. Web Dashboard (`apps/web`)
* `apps/web/src/lib/api.ts` — Added `requestUploadAuthorisation`, `uploadAttachmentBytes` (with `AbortSignal` cancellation), `completeAttachmentUpload`, `getAttachmentDownloadUrl`, and `deleteAttachment`.
* `apps/web/src/pages/SharePanel.tsx` & `ChatsPanel.tsx` — File type/size pre-check, local preview (`URL.createObjectURL`), upload progress & **Cancel upload** button, honest recipient-copy deletion notice, and authorized in-chat image viewer.

*(Note: Dedicated server-side resized thumbnail generation via `sharp` is left as a clean production enhancement seam in `docs/task-state.md` since native image codecs require online package installation.)*

---

## 2. How to Verify This Step

Run all unit & integration tests (now **24 tests** across shared, API, and Web client):
```powershell
node --test packages/shared/test/*.test.ts apps/api/test/*.test.ts apps/web/test/*.test.ts
```

Run hygiene scan:
```powershell
python engineer.skill/engineer/scripts/hygiene_scan.py . --exclude engineer.skill bug-analyzer.skill code-like-pro.skill --fail-on high
```

---

## 3. Next Step
**Step 6 (Phase F — Slice 5: Windows Background Agent — Milestone 1 Target!):** Build `apps/windows-agent` in Python 3.13 (system tray UI with `Pause / Exit / Uninstall / Startup toggle`, DPAPI/keyring credential storage, local SQLite offline cache, WebSocket listener + reconnect catch-up, and Windows Toast notifications that run even when the browser/UI window is closed).
