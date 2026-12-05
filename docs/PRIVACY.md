# KIGLY Privacy, Retention & Background Operation Disclosure

**Effective:** 2026-12-05 (MVP Milestone Release Candidate)

## 1. Consent & Device Authorization
- Every device connected to KIGLY must be explicitly paired using a short-lived (120-second) single-use code **and** approved by the account owner.
- KIGLY never silently monitors devices, captures screenshots, logs keystrokes, or accesses files/camera/microphone outside explicit user actions.
- You can inspect all paired devices, rename them, or revoke any device immediately from the **Devices** screen.

## 2. What Data Is Stored & How Long
- **Account data:** display name, email address, hashed password (`scrypt`), and security activity logs.
- **Messages & shared images:** stored to deliver content across your devices and sync offline devices according to your selected retention policy (`30 days`, `90 days`, or `until manually deleted`).
- **Deletion:** deleting a message clears its content immediately; deleting your account (`Settings -> Delete my account`) removes your user record, tokens, self-conversations, messages, and stored image blobs. Note that deleting an image from KIGLY cannot remove copies already downloaded onto another user's device.

## 3. Encryption Status (MVP Disclosure)
- All network communication uses HTTPS/WSS (TLS) in production, and private images are served only via short-lived (120-second) authorized links—never public URLs.
- **Current MVP boundary:** Messages and images are protected in transit and by strict server-side access controls (`encryptionMode: "transport-acl"`). Full cryptographic End-to-End Encryption (`e2ee-v1`) is planned before a general public launch (`ADR-0005`).

## 4. Background Receiving & OS Controls
- **Windows:** The background agent runs as a visible, non-admin tray/window process in your user session with explicit **Pause**, **Exit**, **Start at Sign-in (opt-in)**, and **Disconnect & Uninstall** controls.
- **Android:** Uses minimal-payload FCM wake pings (no message text or image URLs inside push payloads) and fetches content over HTTPS after waking.
- KIGLY respects Windows Focus/Do Not Disturb, Android Doze/battery optimization, and notification permissions; alerts are never forced when suppressed by you or your OS.
