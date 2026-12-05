# Part J: Documentation and handoff

Sections: J.1 What to write and where | J.2 README order | J.3 Decision records and design notes | J.4 Comments and code docs | J.5 Operations docs | J.6 Keeping docs true | J.7 Handoff checklist and debt ledger

The test: a competent stranger can build, run, debug and roll back the project from the repository alone in under an hour.

## J.1 What to write and where
Diataxis split, one job per document: **tutorial** (guided first success), **how-to** (task recipes: backfill a range, rotate a key), **reference** (flags, config keys, API, schema, error codes; generate from source where possible), **explanation** (architecture, trade-offs, design note, ADRs). Docs live in the repo next to the code, reviewed in the same PRs, one source of truth per fact (link, don't copy).

## J.2 README order
(1) What and why in two sentences, and for whom; (2) quickstart: copy-pasteable commands from a clean machine to a working result; (3) requirements and supported platforms (the E.1 matrix); (4) usage with real examples and expected output; (5) configuration table: key, type, default, meaning, example; (6) architecture in one picture plus a pointer to the design note; (7) troubleshooting with top errors and the `doctor` check; (8) development: setup, tests, lint, release; (9) contributing, security contact, licence, changelog link.

## J.3 Decision records and design notes
**Design note** (Template 1): short, and the alternatives section is the most valuable part. **ADR** (Template 2): one significant decision per record in `docs/adr/NNNN-title.md` with status, context, decision, consequences; immutable once accepted; a later ADR supersedes it. Write one when someone changing the decision in six months would need the original constraints and rejected options.

## J.4 Comments and code docs
Comments explain why (constraint, trade-off, bug avoided, issue or ADR link). Public functions get docstrings with purpose, parameters with units, returns, raised errors, side effects, and a tested example. Name things so most comments are unnecessary. Tag deliberate shortcuts and link them to the debt ledger.

## J.5 Operations docs
Runbooks per alert or failure mode (C.10); how to start, stop, deploy, scale, rotate secrets, restore from backup, run a backfill; where logs and dashboards are and common failure signatures; exact rollback steps including data; ownership and escalation; diagrams as code (Mermaid): context view, component or data-flow view, sequence for the critical path.

## J.6 Keeping docs true
Stale docs are bugs; date and version anything that ages. Smoke-test the quickstart and check links in CI; generate reference docs. CHANGELOG (Keep a Changelog) with semantic versioning and migration notes. Have a newcomer or fresh environment follow the README and fix what they stumble on. Write plainly: lead with the answer, prefer examples, define terms once.

## J.7 Handoff checklist and debt ledger
Before declaring Tier 2+ finished: quickstart verified on a clean machine and platform list accurate; tests and CI run with one command each; config documented, no secrets in the repo, rotation steps written; design note and ADRs committed with open questions listed; runbooks for top failure modes with alerts linking to them; rollback written and rehearsed; ownership, access, escalation recorded; known limitations and unverified targets listed honestly; **debt ledger** current. The ledger (for example `docs/DEBT.md`) lists each deliberate shortcut: what was skipped, why, risk, the trigger that means it must be paid (scale threshold, date, second user), rough cost. Recorded debt is a tool; invisible debt is a hazard.
