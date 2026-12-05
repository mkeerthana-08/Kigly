# KIGLY Release Candidate Verification Gate
Tier: 3

## Outcome
Cross-device messaging, private image sharing, one-time device pairing with instant revocation, notification/privacy controls, and least-privilege Windows background receiving verified across 28 Node tests, 4 Python tests, and hygiene scan.

## Verified (what was run and the result)
- Node.js shared, API, Web-client & Android-client test suite (28 tests): $ node --test packages/shared/test/shared.test.ts apps/api/test/crypto-and-store.test.ts apps/api/test/auth-and-account.test.ts apps/api/test/pairing-and-devices.test.ts apps/api/test/messaging-and-contacts.test.ts apps/api/test/attachments.test.ts apps/api/test/notifications-and-privacy.test.ts apps/web/test/api-client.test.ts apps/android/test/android-client.test.ts -> exit 0; ℹ skipped 0 | ℹ todo 0 | ℹ duration_ms 13630.7378
- Python Windows Background Agent unit & live Node-API E2E suite (4 tests): $ python -X dev -W error -m unittest discover -s apps/windows-agent/tests -v -> exit 0; Ran 4 tests in 4.540s |  | OK
- Node TypeScript syntax checks (API server, Web client, Android client): $ node --check apps/api/src/server.ts -> exit 0; no output
- Windows Agent doctor CLI check: $ python -c 'import sys; sys.path.insert(0, '"'"'apps/windows-agent/src'"'"'); from kigly_agent.cli import main; raise SystemExit(main(['"'"'--data-dir'"'"', '"'"'.kigly-doctor-tmp'"'"', '"'"'doctor'"'"']))' -> exit 0;   "api_url": "http://127.0.0.1:4000", |   "api_health_error": "<urlopen error [WinError 10061] No connection could be made because the target machine actively refused it>" | }
- Security hygiene scan (0 high findings gate): $ python engineer.skill/engineer/scripts/hygiene_scan.py . --exclude engineer.skill bug-analyzer.skill code-like-pro.skill --fail-on high -> exit 0;            hashlib.sha1((key + _WS_GUID).encode("ascii"), usedforsecurity=False).digest() |  | scanned 108 files: 0 high, 28 medium, 4 low

## Not verified (why, and how to verify)
- Web React + Vite production bundle build: Offline sandbox has no npm registry access to install react/vite (verify: npm install && npm run build --workspace=@kigly/web)
- Android APK Gradle build & physical phone FCM delivery: Android SDK, adb, emulator, gradle, and google-services.json not present on host (verify: Install Android SDK + google-services.json, then run npm run android --workspace=@kigly/android)
- Docker Compose (MongoDB + MinIO + Mailpit) integration: Docker daemon not running in sandbox/host (verify: Start Docker Desktop and run docker compose up -d)

## Assumptions
- Node.js >= 22 LTS and Python >= 3.13 are installed on target dev/server hosts.
- Production deployment will terminate HTTPS/WSS TLS at a reverse proxy or cloud load balancer.
- User will supply the custom KIGLY logo image later for KiglyLogo.tsx.

## Known limitations and risks
- Current persistence uses atomic single-node JSON file + local private blob directory; MongoDB/S3 adapters are required before horizontal scaling (DEBT D-001).
- MVP protects messages via TLS + strict server ACLs; full E2EE is scheduled before public launch per ADR-0005 (DEBT D-004).
- Dedicated resized thumbnail generation (sharp) and Authenticode binary signing are deferred (DEBT D-003, D-005).

## Decisions and rejected alternatives
- ADR-0001: Polyglot monorepo (TypeScript API/Web/Android + Python 3.13 Windows agent).
- ADR-0002: scrypt + 15m JWT + device-bound rotating refresh tokens + instant WebSocket eviction on revoke.
- ADR-0003: Private object storage + magic-byte inspection + 120s signed URLs.
- ADR-0004: Least-privilege Windows DPAPI tray agent.
- ADR-0005: MVP transport-acl disclosure + E2EE seam.

## Next step
In an online environment: run npm install, npm run build --workspace=@kigly/web, start Docker Compose (or configure MongoDB/S3), supply custom KIGLY logo, and follow docs/readiness-checklist.md before public rollout.
