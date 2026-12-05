# ADR-0003: Private Object Storage and Safe Image Pipeline

Date: 2026-12-05
Status: Accepted
Deciders: Project Owner & Engineering Lead
Reversibility: two-way door (behind storage adapter interface)

- **Context:** Users share personal images (initially JPEG, PNG, WebP up to 10 MB) across devices. Blueprint Section 4.5 forbids permanent public URLs, requires content-type verification beyond filename extensions, safe thumbnails, and short-lived authorized download links.
- **Options considered:**
  - *(a) S3-compatible private bucket (MinIO in local Docker, AWS S3 / Cloudflare R2 / Firebase Storage in prod) + presigned PUT/GET URLs + server-side magic-byte inspection & thumbnail generation* — Standard, portable, keeps binary traffic off the API server during upload/download.
  - *(b) Store images directly in MongoDB GridFS* — Couples database backups/RAM with media blobs; poor CDN/edge scaling.
  - *(c) Store images on local API server disk* — Breaks horizontal scaling and ephemeral container deployments.
- **Decision:** We will use option **(a)** behind a clean `ObjectStoragePort` interface (`createUploadUrl`, `headAndReadRange`, `putObject`, `createDownloadUrl`, `deleteObject`). Initial limits: 10 MB max, magic-byte allowlist (`image/jpeg`, `image/png`, `image/webp`), thumbnails generated safely server-side, download URLs valid for 120 seconds after verifying participant authorization.
- **Consequences:**
  - *Positive:* Zero public URLs, no storage credentials shipped to clients, easy local dev via MinIO and cloud portability.
  - *Negative:* Requires CORS configuration on S3/MinIO and a background cleanup job for abandoned `pending` uploads.
  - *Risks & detection:* Malicious file uploaded with `.jpg` extension -> detected by magic-byte check on `POST /api/attachments/complete`, rejected and deleted from bucket.
- **Revisit when:** Need malware AV scanning (e.g., ClamAV worker) or larger file formats (PDF/video) in Post-MVP.
- **References:** `KIGLY_End_to_End_Project_Blueprint.txt` (Sections 4.5, 4.10, 7.D).
