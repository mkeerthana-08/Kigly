# Part H: Security and supply chain

Sections: H.1 Threat modeling | H.2 Baseline controls | H.3 Supply chain | H.4 AI-generated code and LLM features | H.5 Tier 3 security review checklist | H.6 Disclosure | H.7 Supply-chain lessons from 2025-2026 | H.8 Secure-by-design habits at review time | H.9 Licensing and regulatory pointers

Design it in. Anchor on OWASP ASVS and Top 10:2025 (A01 Broken Access Control now includes SSRF; A02 Security Misconfiguration; A03 Software Supply Chain Failures, new; A10 Mishandling of Exceptional Conditions, new), STRIDE, SLSA v1.2 (Build and Source tracks), NIST SSDF. Check dates for current versions of each. Every tier gets the baseline (H.2); Tier 3 adds the threat model and review (H.1, H.5).

## H.1 Threat modeling
Four questions: what are we building, what can go wrong, what will we do, did we do well enough? (1) **Model:** data-flow diagram with components, stores, external entities and **trust boundaries**; list assets. (2) **Enumerate with STRIDE** per element and boundary crossing (Spoofing, Tampering, Repudiation, Information disclosure, Denial of service, Elevation of privilege); also ask "what is the cheapest way to get what I want from this system?". (3) **Decide:** eliminate, mitigate, transfer or accept with named reason; prefer eliminating. (4) **Verify:** every mitigation becomes a test or check; record residual risk. Keep a short table: threat, entry point, impact, mitigation, verification.

## H.2 Baseline controls
- **Input:** allowlists over denylists, typed parsing, size, depth and rate limits. Never build SQL, shell, HTML, paths or URLs by concatenating untrusted input: parameterized queries, argument lists, context-aware encoding, safe path joins.
- **Path traversal:** resolve the final path and verify it stays under the root; handle symlink escapes.
- **SSRF:** allowlist hosts and schemes, block internal and metadata ranges, disable or re-validate redirects.
- **Deserialization:** never unpickle or unsafe-`yaml.load` untrusted data; data-only formats with schema validation.
- **Authentication:** vetted libraries and standard protocols (OIDC, OAuth2, WebAuthn); never your own; MFA for privileged access; short-lived rotatable tokens; secure cookie flags; CSRF protection.
- **Authorization:** deny by default; enforce server-side per request and per object (guard against IDOR), near data access; test that user A cannot touch user B's data.
- **Cryptography:** high-level maintained libraries (libsodium, platform AEAD); no custom algorithms; TLS with verification always on (never disable it to "make it work"); Argon2id, scrypt or bcrypt for passwords; constant-time secret comparison; secure RNG for tokens.
- **Secrets:** never in code, repos, images, logs, or arguments; secret manager or restricted files; rotate; a leaked secret is revoked, not deleted.
- **Least privilege:** scoped credentials, non-root, read-only filesystems, dropped capabilities, separate accounts per service, restricted egress.
- **Logging:** record security events (who, what, when, from where); never secrets, tokens, card numbers or unnecessary personal data.
- **Privacy:** minimization, retention, encryption, deletion, export access controls. **Fail closed.** **Secure defaults,** unsafe options need explicit named opt-in. **Defense in depth.** **DoS:** rate limits, timeouts, size limits, bounded resources, protection against regex backtracking, hash collisions and zip bombs.

## H.3 Supply chain
Lock and pin (with hashes) and build from lockfiles in CI. **Vet new dependencies;** verify exact names exist: typosquatting and AI-invented package names are real attack paths. Scan continuously: OSV, `pip-audit`, `npm audit`, `cargo audit`, `govulncheck`; secret scanning; static analysis (Semgrep, CodeQL, Bandit); image scanning. **SBOM** (CycloneDX or SPDX) for releases. **SLSA** (v1.2) incrementally on the Build track: L1 scripted build with provenance; L2 hosted build with signed provenance; L3 hardened, isolated builds; the Source track adds protected, reviewed, tamper-evident source history. Provenance proves where an artifact was built, not that the build was benign (H.7). Harden CI/CD (SHA-pinned actions, least-privilege tokens, OIDC, protected branches, no secrets to forks, separate build and deploy permissions). Sign and verify artifacts (Sigstore/cosign, GPG); never `curl | sh` unreviewed code. Minimal pinned container bases, non-root, scanned and rebuilt regularly. Patch policy with an owner.

## H.4 AI-generated code and LLM features
Treat model output like a PR from a stranger: it may contain hardcoded secrets, disabled certificate checks, string-built SQL, `eval`, outdated or hallucinated APIs, missing authorization. Countermeasure is process: static analysis before review, adversarial tests, a security pass on auth, authorization, payment and data-access code. Verify every package and API name against the registry and docs. For features that call models: model output and retrieved or user content are untrusted (prompt injection); least-privilege tools; human confirmation for destructive actions; no secrets in prompts; schema-validate structured output; log tool calls; see OWASP Top 10 for LLM Applications (2025) and the OWASP Top 10 for Agentic Applications (2026: goal hijack, tool misuse, identity and privilege abuse, agentic supply chain, unexpected code execution, memory poisoning, insecure inter-agent communication, cascading failures, human-agent trust exploitation, rogue agents), whose core principle is **least agency**. Details in llm-and-agentic-systems.md.

## H.5 Tier 3 security review checklist
Data-flow diagram and STRIDE table, each high threat with mitigation and test; authn/authz reviewed on every entry point with negative tests; input handling reviewed, fuzz or property tests on parsers; secrets inventory, storage, rotation, history scanned; dependencies locked, audited, SBOM, CI hardened; logging and audit trail verified with no sensitive leaks; encryption, retention, deletion, backup access; abuse and DoS limits; incident response (who is paged, how to revoke and rotate, how to notify); independent reviewer with findings tracked to closure.

## H.6 Disclosure
Publish `SECURITY.md` with a private reporting channel for anything others will use; patch timelines by severity; rehearsed credential revoke-and-rotate procedure.

## H.7 Supply-chain lessons from 2025-2026 (verified against primary write-ups, Dec 2026)
Waves of the Shai-Hulud npm worm and follow-on campaigns showed that the controls most teams relied on (scan dependencies, demand provenance) are necessary but not sufficient: some poisoned releases carried **valid provenance** because attackers hijacked the project's own CI to publish. Provenance says *where and how* an artifact was built, not that the build was benign.
- **Disable install-time code execution in CI by default** (`npm ci --ignore-scripts`, equivalent flags elsewhere); allow scripts per package, explicitly.
- **Cooldown for new releases:** do not auto-adopt a version younger than about 7 days (3 is the floor; the window must exceed how long malicious versions usually survive before takedown, which has been hours to days). Units differ, which is the classic mistake (verified Oct 2026):
  | Tool | Setting | Unit |
  |---|---|---|
  | npm >= 11.10 | `min-release-age` in `.npmrc` (`min-release-age-exclude` from 11.17) | days |
  | pnpm >= 10.16 | `minimumReleaseAge` in `pnpm-workspace.yaml` (default 1440 from pnpm 11) | minutes |
  | Yarn Berry >= 4.10 | `npmMinimalAgeGate` | minutes or `"7d"` |
  | Bun >= 1.3 | `minimumReleaseAge` in `bunfig.toml` | seconds |
  | uv | `exclude-newer = "7 days"` (relative durations since 0.9.17) | duration |
  | pip | `--uploaded-prior-to P7D` | ISO 8601 duration |
  | Dependabot | `cooldown: default-days: 7` in `dependabot.yml` | days |
  | Renovate | `minimumReleaseAge` (3 days default in its npm best-practices preset) | duration |
  Security-fix PRs are exempted by Dependabot; enforce the same in your policy so a cooldown never delays an emergency patch. Configure the updater **and** the installer: otherwise bots open PRs the installer then refuses.
- **Pin transitive dependencies** with lockfiles and overrides; a direct-dependency audit misses transitive hits. Build only from lockfiles with integrity hashes.
- **GitHub Actions:** pin third-party actions to full commit SHAs; set `permissions:` to least privilege per job (default `contents: read`); never run untrusted PR code under `pull_request_target` or with secrets; do not share caches between untrusted (fork/PR) and trusted (release) workflows (cache poisoning); scope OIDC trust to a specific repo, branch/tag and protected **environment** with required reviewers; separate build jobs from publish jobs.
- **Publishing:** trusted publishing (OIDC) instead of long-lived tokens; phishing-resistant MFA on registry and source-host accounts; staged or review-gated publishing where the registry offers it; short-expiry tokens; alert when a package stops using trusted publishing.
- **Blast-radius:** developer and CI machines hold publish tokens and cloud keys; run installs in sandboxes/containers, give CI runners no standing cloud credentials, rotate everything after any suspected compromise.
- **Regulation:** EU Cyber Resilience Act reporting duties (actively exploited vulnerabilities and severe incidents, via ENISA's Single Reporting Platform, early warning within 24 hours) have applied since 11 Sep 2026; main obligations including machine-readable SBOMs apply from 11 Dec 2027. For anything sold in the EU as software or a connected product, keep an SBOM per release, a vulnerability-intake process and a named reporting owner. Verify current ENISA guidance; this is not legal advice.

## H.8 Secure-by-design habits at review time
Ask of every change: who can call this and as whom (authn); is each object access authorized server-side (A01); what happens on every exceptional path, does it fail closed and without leaking detail (A10); are secrets, tokens and personal data absent from logs and errors; is every new dependency, action, image or script vetted and pinned (A03); are defaults safe (A02); is there a test that tries to break the control.

## H.9 Licensing and regulatory pointers
Licence compatibility, AI-generated-code IP, privacy law, CRA/AI Act dates and audit evidence are covered in compliance-privacy-and-licensing.md; infrastructure and identity hardening in infrastructure-and-cloud.md.
