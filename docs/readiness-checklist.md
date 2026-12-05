# Production readiness checklist: KIGLY

Date: 2026-12-05
Owner: Project Owner & Engineering Lead | Tier: 3 (Critical) | Target: Local Dev / Windows Prototype Verified; Cloud Prod Staged

Status: `[x]` done with evidence, `[ ]` open (required before public prod), `[~]` accepted risk for Milestone 1 prototype.

- [x] **Ownership and operations:** Runbooks committed (`docs/runbooks/01–03`), `SECURITY.md` committed, `GET /health/live` & `GET /health/ready` separated, graceful `SIGINT`/`SIGTERM` shutdown implemented (`apps/api/src/server.ts`).
- [x] **Reliability:** Explicit delivery state machine (`canTransitionMessageState`), client idempotency key (`clientMessageId`), offline queue (`GET /api/messages/pending`), capped exponential backoff + jitter in `apps/windows-agent`, atomic file & SQLite WAL writes (`node --test` 28/28 & `unittest` 4/4 passed).
- [~] **Capacity and performance:** Bounded JSON bodies (`64 KiB`), bounded uploads (`10 MiB` streaming abort), rate limits (`429` + `Retry-After`) verified in tests; production load testing (10x/100x concurrent sockets) deferred until cloud deployment (`D-001`).
- [x] **Data:** Retention policies (`30d`, `90d`, `manual`), `purgeExpiredMessages`, `purgeOrphanPendingAttachments`, JSON export (`GET /api/account/export`), and full user + blob purge (`DELETE /api/account`) tested in `notifications-and-privacy.test.ts`.
- [x] **Security:** STRIDE threat model in `docs/design-note.md`; `scrypt` password hashing, SHA-256 token hashing, refresh reuse detection, instant device revocation (`4001` WS + `401 DEVICE_REVOKED`), magic-byte upload validation, path-traversal guards, DPAPI on Windows, and IDOR negative tests all passing; `hygiene_scan.py` reports 0 high findings.
- [ ] **Portability and delivery (Online CI/Build pending):** Online `npm install` + `apps/web` `vite build` (`D-002`), Android Gradle APK + physical phone FCM test (`D-002`/`D-006`), and signed `kigly-agent.exe` (`D-005`) require online toolchain/certificates.
- [ ] **Rollout and recovery:** Cloud host, managed MongoDB 7, private S3/R2 bucket, HTTPS domain, and rehearsed production backup/restore pending Phase I deployment (`D-001`).
- [x] **Documentation:** `README.md`, `TODO.md`, `docs/design-note.md`, `docs/adr/0001–0005`, `docs/PRIVACY.md`, `docs/DEBT.md`, `code-exp.md`, and `KIGLY_PROGRESS_AND_CODE_DOCS.txt` committed and current.
- **Sign-off:** **Ship Milestone 1 Local Prototype / Hold Public Cloud Launch** until `[ ]` items (`D-001`–`D-006`) are completed in an online environment.
