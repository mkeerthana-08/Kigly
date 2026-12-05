# Code review and change management

Read when preparing a change for review, reviewing someone else's change or your own diff, writing commits/PRs, or planning how a change reaches production. Contents: 1 Standard, 2 Author, 3 Reviewer, 4 Reviewing AI-written diffs, 5 Commits and PRs, 6 Getting changes to production, 7 Large migrations.

## 1. The standard
The purpose of review is that the code base's overall health improves over time. Approve a change once it definitely improves code health, even if it is not perfect; do not approve a change that makes health worse except in a real emergency (user-visible outage, security hole, legal exposure). Technical facts and data beat personal preference; the style guide and formatter beat both; where several designs are valid, defer to the author. Review quickly (first response within one business day) because slow review is itself a cost. This is the senior principle from Google's published engineering practices.

## 2. As the author
- **Keep changes small and single-purpose** (roughly 100-300 changed lines; refactor, rename, formatting and behavior change in separate changes). Small changes get better reviews, bisect cleanly and revert cleanly. Large work is a stack of small, each leaving the system working.
- **Self-review first** by reading the diff in the review tool as a stranger; remove debug output, stray files, unrelated edits.
- **Description answers:** what changed, why now, how it was verified (commands and results), risks and rollout/rollback, what reviewers should look at hardest, what is intentionally not done. Link the issue/ADR.
- Tests ship with the change. Evidence of the key test failing before the fix is stated.
- Respond to every comment (fixed, or reasoned disagreement); do not silently ignore; resolve disagreements by data, then by a short call, then by the owner.

## 3. As the reviewer
Look at design first, then correctness, then the rest; read every line you are asked to approve (generated code and config can be skimmed, but say so).
1. **Design:** does it belong here (or in a library/service)? Right abstraction level, no premature generality, consistent with the architecture and ADRs? Does it integrate well with the rest of the system? Is now the right time?
2. **Functionality and edge cases:** does it do what is intended for users and for callers? Concurrency, error paths, empty/huge/hostile input, retries, idempotency, time zones, units.
3. **Complexity:** could a newcomer understand it fast? Over-engineered for speculative needs?
4. **Tests:** present, meaningful, would fail if the code broke? Not asserting on mocks of the thing under test?
5. **Security and privacy:** authz on every object, injection, secrets, logging of sensitive data, new dependencies and actions (security.md H.8).
6. **Operability:** logs/metrics/alerts, config, flags, rollout and rollback, migration safety, backward compatibility of APIs and data.
7. **Naming, comments (why not what), docs, style** last; prefix optional polish with "Nit:". Say what is good; it teaches and builds trust.
Comment on the code, not the person; ask questions before asserting; offer a concrete alternative; distinguish **blocking** from **suggestion**. If a change is too large to review, ask to split rather than skim.

## 4. Reviewing AI-written diffs (including your own)
AI diffs are fast to produce and expensive to trust. Review them as a stranger's PR with extra focus on: invented or outdated APIs and package names; plausible-but-wrong logic at boundaries; swallowed errors and silent fallbacks; tests that restate the implementation; insecure copied patterns; scope creep and drive-by edits; duplicated utilities that already exist in the repo; confident comments that are false. Require evidence (command output), run static analysis before reading, and break the key test on purpose. DORA's 2025 research found AI acts as an amplifier: it raises throughput, but weak tests, big batches and tight coupling turn that speed into instability, so keep batches small and gates strong.

## 5. Commits and PRs
Imperative subject (<= 72 chars) stating the effect; body explains why, trade-offs and what was verified; reference issue; one logical change per commit; history that bisects (each commit builds and passes tests). No secrets or large binaries in history. Squash noise, keep meaningful steps. Conventional-commit prefixes if the project uses them.

## 6. Getting changes to production
- **Trunk-based development** with short-lived branches and feature flags beats long-lived branches; CI is the gatekeeper (format, lint, types, tests, security scans) and must be fast and trustworthy.
- **Deploy is not release:** ship dark behind a flag, enable gradually, watch SLIs, keep a kill switch, delete the flag afterwards (flags have owner and removal date).
- Build once, promote the same artifact; immutable, versioned artifacts; semantic versioning for libraries with a changelog; a revert is always one command and rehearsed.
- Pre-merge checklist for risky changes: migration is backward compatible with the previous release (rollback safe), alerts exist for the new failure mode, runbook updated, owner on call aware.
- Emergencies: fix forward only if faster and safer than rollback; still get a second pair of eyes, still write the test after; blameless review afterwards.

## 7. Large migrations and refactors
Characterization tests pin current behavior; strangler pattern with a routing seam; shadow traffic and diff old vs new; automate mechanical edits with codemods and land them in small, mechanical, separately reviewable batches; track progress with a dashboard of remaining call sites; delete the old path promptly (an unfinished migration is the worst of both worlds); announce the timeline and the deprecation owner.
