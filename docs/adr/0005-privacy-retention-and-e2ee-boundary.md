# ADR-0005: Privacy, Data Retention, and End-to-End Encryption Boundary

Date: 2026-12-05
Status: Accepted
Deciders: Project Owner & Engineering Lead
Reversibility: one-way door (schema seam & privacy promise)

- **Context:** Blueprint Section 10 requires strong privacy protections from v1, configurable server-side retention (`30 days`, `90 days`, `until manually deleted`), and recommends planning End-to-End Encryption (E2EE) before a public launch while avoiding custom cryptography.
- **Options considered:**
  - *(a) MVP uses TLS 1.2+ in transit + server-side strict ACLs + explicit privacy disclosure, while reserving an `encryptionVersion` + `encryptedPayload` schema seam for audited library-based E2EE (libsodium/Signal-style multi-device key exchange) prior to public launch* — Delivers reliable search, history, multi-device onboarding, and Windows/Android MVP cleanly while protecting the schema for E2EE.
  - *(b) Full multi-device E2EE in Slice 1* — Delays MVP significantly and introduces complex multi-device history sync, key backup, and recovery risks before core messaging/pairing is proven.
- **Decision:** We will adopt option **(a)**. Milestone 1 must display clear, honest privacy copy stating that messages and images are protected in transit (TLS) and by strict account/device access controls, with configurable retention (`30d`, `90d`, `manual`) and full account/data deletion. We will NEVER implement custom encryption algorithms; E2EE will be added using vetted libraries before public release.
- **Consequences:**
  - *Positive:* Faster verified Milestone 1, working server-side message search in MVP, clean schema seam (`schemaVersion`, `encryptionMode`, `textContent` vs `encryptedPayload`) so E2EE rollout won't break existing records.
  - *Negative:* Server operators technically hold access until E2EE is enabled (must be transparently disclosed to early testers).
  - *Risks & detection:* Forgotten retention purge -> automated scheduled worker + test asserting expired items are purged.
- **Revisit when:** Preparing for public launch (Phase 9/10 gate in blueprint Section 10).
- **References:** `KIGLY_End_to_End_Project_Blueprint.txt` (Sections 4.8, 10).
