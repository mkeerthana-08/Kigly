# Step 4 Documentation: Real-Time Text Messaging, Contacts & Offline Queue

**Date:** 2026-12-05
**Checklist Covered:** `TODO.md` Phase D (`D1`–`D6`)

---

## 1. What Was Built in This Step

We implemented **Slice 3**: consented contact connections, self-device & 1:1 conversations, idempotent real-time messaging, explicit delivery/read state transitions, offline device catch-up sync, message search, soft deletion, and retention-based purging.

### A. Shared Contracts & Store (`packages/shared`, `apps/api/src/store/store.ts`)
1. `packages/shared/src/constants.ts` & `types.ts`:
   * Added `ContactRecord`, updated `ConversationRecord`, `MessageRecord` (with monotonic `seq` and `encryptionMode` / `encryptedPayload` seam), and `DeliveryReceiptRecord`.
   * Added `contactRequested` (`contact:requested`) and `messageDeleted` (`message:deleted`) to `SOCKET_EVENTS`.
2. `apps/api/src/store/store.ts` (Schema v3, backward-compatible with v1/v2):
   * `StoredContactInvite` & `StoredContactConnection` — Hashed single-use invite codes (24h TTL) and connection state (`pending | accepted | rejected | blocked`) with per-user friendly nicknames.
   * `StoredConversation` & `StoredMessage` — Unique idempotency index on `(conversationId, senderUserId, clientMessageId)` so network retries never create duplicate messages, plus monotonic `seq` ordering.
   * `StoredDeliveryReceipt` — Tracks per-device receipt state (`sent -> delivered -> read`) and powers `listPendingMessagesForDevice(deviceId)`.
   * `purgeExpiredMessages(nowMs)` — Deletes messages/receipts older than each user's configured retention policy (`30d`, `90d`, `manual`).

### B. Contacts & Messaging Routes (`apps/api`)
1. `apps/api/src/routes/contacts.ts`:
   * `POST /api/contacts/invite` -> Generates `KIGLY-...` single-use invite code (stored SHA-256 hashed).
   * `POST /api/contacts/redeem` -> Creates a `pending` connection request and notifies the inviter via `contact:requested`.
   * `GET /api/contacts`, `POST /api/contacts/:id/accept`, `reject`, `block`, `PATCH /api/contacts/:id` (friendly nickname), `DELETE /api/contacts/:id`.
   * **Anti-abuse guarantee:** Nobody can create a conversation or send messages to another person unless an `accepted` (non-blocked) connection exists (`403 CONTACT_REQUIRED`).
2. `apps/api/src/routes/messages.ts`:
   * `GET /api/conversations` & `POST /api/conversations` (supports self-device "My Devices" chat or accepted 1:1 contact chats).
   * `POST /api/messages` — Enforces idempotency by `clientMessageId`, starts every message in `deliveryState: "sent"`, creates per-device `DeliveryReceipt` entries for target active devices, and pushes `message:new` over WebSocket to online devices.
   * `GET /api/conversations/:id/messages` — Cursor pagination (`beforeSeq`, `limit`) and search (`?q=`).
   * `GET /api/messages/pending` — Offline queue catch-up endpoint returning undelivered messages for the calling paired device in `seq` order.
   * `POST /api/messages/:id/ack-delivered` — Recipient device acknowledges receipt; only now does `deliveryState` advance `sent -> delivered` and emit `message:delivered`.
   * `PATCH /api/messages/:id/read` — Respects `user.readReceiptsEnabled` before advancing to `read` and emitting `message:read`.
   * `DELETE /api/messages/:id` — Soft-deletes message content (`deletedAt`, clears `textContent = null`) and emits `message:deleted`.

### C. Web Dashboard (`apps/web`)
* `apps/web/src/lib/api.ts` — Added typed Contacts, Conversations, Messages, Pending-Queue, Delivered ACK, Read, and Delete API methods.
* `apps/web/src/pages/ChatsPanel.tsx` & `DashboardShell.tsx` — Added the full Chats & Contacts UI (My Devices chat, invite code creation/redemption, accept/reject, message search, reply-to, delete, live delivery/read badges, and Home Quick Actions button).

---

## 2. How to Verify This Step

Run all unit & integration tests (now **21 tests** across shared, API, and Web client):
```powershell
node --test packages/shared/test/*.test.ts apps/api/test/*.test.ts apps/web/test/*.test.ts
```

Run hygiene scan:
```powershell
python engineer.skill/engineer/scripts/hygiene_scan.py . --exclude engineer.skill bug-analyzer.skill code-like-pro.skill --fail-on high
```

---

## 3. Next Step
**Step 5 (Phase E — Slice 4):** Implement **Private Image Sharing** (10 MB cap, magic-byte JPEG/PNG/WebP verification, safe thumbnails, private S3/MinIO or local private storage adapter with short-lived signed download URLs, upload progress/cancel, and orphan cleanup).
