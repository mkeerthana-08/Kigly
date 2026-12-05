# ADR-0002: Authentication, One-Time Pairing, and Instant Device Revocation

Date: 2026-12-05
Status: Accepted
Deciders: Project Owner & Engineering Lead
Reversibility: one-way door (token lifecycle & device credential model)

- **Context:** KIGLY accounts have multiple paired devices. Users must be able to pair a new device with a temporary code + explicit owner approval, and revoke any device immediately so it stops receiving or fetching messages and images.
- **Options considered:**
  - *(a) Argon2id passwords + short-lived JWT access token (15 min) + device-bound rotating opaque refresh token (hashed in MongoDB) + Socket.IO active-session eviction* — Stateless fast API reads with strong revocation via refresh invalidation, socket kick, and device status checks on sensitive endpoints.
  - *(b) Pure stateless long-lived JWTs* — Cannot revoke a compromised or removed device until expiry (unacceptable for Tier 3 security).
  - *(c) Server-side session lookup on every single HTTP request* — Simple revocation, adds DB/Redis read latency on every static/polling request.
- **Decision:** We will use option **(a)**, plus an explicit `revokedAt` check on Socket.IO handshake, refresh, message send, and attachment download authorization. Pairing codes are cryptographically random (6 digits or longer QR token), stored as SHA-256 hashes with a 120-second TTL, single-use (`usedAt`), rate-limited, and never issue device credentials until the owner approves via an already-authenticated session.
- **Consequences:**
  - *Positive:* Instant disconnect of revoked devices, refresh token reuse detection (invalidates device family on replay), no plaintext tokens or pairing codes stored in MongoDB.
  - *Negative:* Sensitive routes perform a lightweight device-status check (mitigated by indexed `deviceId` lookup or short-TTL cache).
  - *Risks & detection:* Brute-forcing 6-digit pairing codes -> mitigated by strict IP + user rate limits (`429`) and automatic invalidation after 5 failed attempts.
- **Revisit when:** Device count or request RPS makes per-request MongoDB device-revocation checks a measured bottleneck (>10 ms p95 overhead), at which point introduce a Redis revocation set.
- **References:** `KIGLY_End_to_End_Project_Blueprint.txt` (Sections 4.1, 4.2, 4.11, 10).
