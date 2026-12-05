# Technical debt ledger

Recorded debt is a tool; invisible debt is a hazard. One row per deliberate shortcut. Review monthly; pay when the trigger fires.

| ID | Shortcut (what was skipped) | Why | Interest / risk if left | Trigger to repay | Owner | Rough cost | Added |
|---|---|---|---|---|---|---|---|
| D-001 | Atomic file-backed `KiglyStore` JSON store instead of live MongoDB Mongoose adapter | Zero-dependency offline execution & testing without running Docker/MongoDB in sandbox | Single-node vertical scale ceiling (~10k–50k messages in RAM) and no multi-replica shared state | Before deploying >1 API instance or >5,000 active users | Backend Lead | 2–3 days | 2026-12-05 |
| D-002 | `apps/web` Vite build and `apps/android` Gradle APK build not executed locally | Offline sandbox blocks `npm install` (`registry.npmjs.org` unreachable) and no Android SDK installed on host | Potential JSX/Vite bundler or Android Gradle manifest issues undiscovered until online build | Immediately on first online CI/dev environment setup | Frontend & Mobile Lead | 1 day | 2026-12-05 |
| D-003 | Dedicated server-side resized WebP thumbnail generation (`sharp`) deferred | Native C++ image codecs unavailable offline | Full verified image served for preview (mitigated by 10 MiB limit and `nosniff`) | Before public launch or heavy mobile image volume | Backend Lead | 1 day | 2026-12-05 |
| D-004 | MVP uses TLS + strict server ACLs (`transport-acl`) instead of full multi-device E2EE (`e2ee-v1`) | Prove pairing, search, offline sync, and multi-device UX first per `ADR-0005` | Server operator technically has access to stored text/media until E2EE ships | Required before general public launch (`ADR-0005`) | Security & Backend | 2–3 weeks | 2026-12-05 |
| D-005 | Windows `kigly-agent.exe` Authenticode code signing not configured | No EV/OV signing certificate in dev | Windows SmartScreen may warn on unsigned binary distribution | Before distributing binary installer to external testers | Release Owner | 1–2 days | 2026-12-05 |
| D-006 | Real FCM HTTP v1 credentials (`FCM_PROJECT_ID`) stubbed behind `NoopPushDispatcher` / `RecordingPushDispatcher` | No Firebase project credentials in sandbox | Android wake pushes logged/recorded in test, not delivered over Google FCM | Before Android device beta testing | Mobile & Backend | 0.5 day | 2026-12-05 |
