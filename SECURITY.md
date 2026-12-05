# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in KIGLY (authentication, device pairing, revocation bypass, attachment authorization, or background agent privilege/storage issues), please report it privately to the project maintainers rather than opening a public issue.

- **Include:** Affected component (`apps/api`, `apps/web`, `apps/windows-agent`, `apps/android`, or `packages/shared`), reproduction steps, and impact assessment.
- **Response target:** Acknowledge within 48 hours; triage critical/high issues before the next release.
- **Credential leaks:** Any leaked token or signing key is revoked and rotated immediately.
