# ADR-0001: Monorepo Layout and TypeScript / Python Stack

Date: 2026-12-05
Status: Accepted
Deciders: Project Owner & Engineering Lead
Reversibility: one-way door (repo structure & primary runtime)

- **Context:** KIGLY spans four runtimes: an internet-facing backend API + real-time server, a React web dashboard, a Windows background tray agent, and an Android mobile app. The blueprint recommends React + Vite, Node.js + Express + Socket.IO + MongoDB, Python for the Windows prototype agent, and React Native for Android.
- **Options considered:**
  - *(a) Polyglot monorepo with npm workspaces (`packages/shared`, `apps/api`, `apps/web`, `apps/android`) + `apps/windows-agent` (Python 3.13)* — Single repository, shared TypeScript/Zod schemas between API, Web, and Android; Python for Windows agent.
  - *(b) Separate repositories per client/server* — Harder to keep API & Socket.IO contracts synchronized; duplicated types.
  - *(c) Pure Electron/Tauri desktop + JS everywhere* — Heavier desktop footprint for a lightweight background receiver compared to a small Python tray agent for Milestone 1.
- **Decision:** We will use option **(a)** — an npm-workspaces monorepo using **TypeScript** for `packages/shared`, `apps/api`, `apps/web`, and `apps/android`, and **Python 3.13 (`uv`)** for `apps/windows-agent`. Out of scope: Electron desktop shell (can be added post-MVP if needed).
- **Consequences:**
  - *Positive:* One source of truth for REST/Socket.IO contracts (`packages/shared`); TypeScript catches contract drift at compile time; easy onboarding.
  - *Negative:* Requires generating/syncing Pydantic/typed models or JSON Schema for the Python agent; mixed JS/Python CI jobs.
  - *Risks & detection:* Contract drift between TS and Python agent -> detected by JSON Schema / integration tests against the live API.
- **Revisit when:** Windows agent packaging complexity or shared UI need justifies replacing the Python agent with a unified desktop shell (e.g., Tauri/Electron).
- **References:** `KIGLY_End_to_End_Project_Blueprint.txt` (Section 12), `probe_env.py` (2026-12-05).
