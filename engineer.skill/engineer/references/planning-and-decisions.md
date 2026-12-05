# Part A: Planning and decisions

Sections: A.1 Framing | A.2 Recurrence and root cause | A.3 Research protocol | A.4 Generating and scoring options | A.5 Default patterns by problem type | A.6 Simulation protocol: "if I do this, what happens?" | A.7 Pre-mortem | A.8 Longevity review | A.9 From decision to plan

## A.1 Framing
Write down (in your head for Tier 0-1, in the design note for Tier 2+): **problem** as an outcome ("orders land in the warehouse exactly once each night", not "write a cron script"); **who or what runs it, where** (users, machines, OS, architecture, runtime, network, permissions, data volume now and in 12 months); **measurable success criteria** (p95 under X at Y load; zero duplicate rows over 30 days; installs in under 5 minutes on a clean machine); **constraints** (deadline, budget, compliance, stack, skills, things that must not change); **non-goals** (things that could reasonably be goals but are excluded on purpose, not negated goals); **assumptions to verify and unknowns to spike** (unverified assumptions are the commonest cause of rework); **tier** and why.

## A.2 Recurrence and root cause
1. **Symptom** with evidence (log line, row count). 2. **Root cause**: keep asking why until you reach something you can change; never stop at "human error", ask why the system allowed it. 3. **Recurrence**: frequency, who is affected, cost per occurrence. 4. **Control**, strongest first: *eliminate* the hazard; *prevent by construction* (types, schema constraints, unique indexes, idempotent operations, validated config); *detect* (tests, CI rules, data-quality checks, alerts linked to runbooks); *mitigate* (auto retry or rollback, degradation, smaller blast radius); *document or train* (weakest, only on top of stronger ones). 5. When the class is real deliver **the fix, the class fix, the guardrail**.

Example: duplicate rows after a retried nightly load. Fix: dedupe existing rows (backup first, dry-run first). Class fix: the load becomes an upsert on the natural key inside one transaction so any retry is a no-op. Guardrail: unique constraint plus a post-load check "row count equals distinct key count" that fails the run and alerts. Also a regression test that loads twice and fails against the old code.

Do not over-build: once-ever problem = fix plus a note; weekly annoyance = class fix; anything touching money, data loss, safety or security = all three regardless of frequency.

## A.3 Research protocol
Training knowledge is a hypothesis, not a source. **Source hierarchy:** (1) official docs for the exact version, specs/RFCs, source, changelogs; (2) the project's issue tracker and maintainers; (3) reputable operator write-ups (Google SRE books, Amazon Builders' Library, vendor architecture centers); (4) community posts as leads to verify; (5) your recall, only to know what to search for. Log each claim with source, date/version, confidence; discard sources older than the technology's last major change. **Run the thing** in a scratch dir when a claim is testable in seconds.
**Vetting a dependency:** solves the whole problem or only the demo? cost of writing the 50 lines yourself? maintenance (last release, cadence, advisories, bus factor); licence; platform and version support vs your matrix (OS, arch, musl/glibc, native builds); size, transitive deps, install scripts, runtime network calls; API stability and how hard to swap (wrap behind a thin adapter). **Build vs adopt:** adopt the boring, widely used option unless a measured requirement rules it out; build only where it is your differentiator or dependency cost exceeds code cost.

## A.4 Generating and scoring options
At least three genuinely different options: (a) boring baseline with what exists, (b) more capable or scalable, (c) smallest thing that could work, including "do nothing" or "delete the requirement". Fewer than three means you have not understood the space; return to research. Score against **weighted criteria from the goals** (fit to success criteria, operational burden, reversibility, portability, delivery effort, security exposure, long-term maintenance). Then: **sensitivity check** (change the top two weights; if the winner flips, it hinges on a value judgment: surface it); **reversibility class** (two-way door: decide fast at about 70% confidence; one-way door such as data formats, public APIs, schemas, lock-in, security model: slow and evidence-heavy); **boring technology by default**, novelty as a scarce budget; **record an ADR** with context, decision, consequences, rejected options and the tripwire ("revisit if p95 exceeds 300 ms or the table passes 100M rows"); state confidence (high/medium/low) and what would change your mind.

## A.5 Default patterns by problem type
| Situation | Default approach | Watch out for |
|---|---|---|
| Work may be retried or delivered twice | Idempotent operation + idempotency key or natural-key upsert | Keys stable across retries; dedupe window |
| Multi-step process that can fail midway | State machine with persisted checkpoints; compensations for side effects | External effects need own idempotency |
| Batch transform | Stage, validate, atomically publish (partition overwrite or rename) | Never blind-append; never expose partial output |
| Behaviour differs per environment | Typed validated config; fail at startup if invalid | No `if prod:` in logic |
| Untrusted input | Parse into typed structures at the boundary; size/depth limits; fuzz | Regex-only validation; unbounded reads |
| Shared mutable state | Avoid sharing; messages; single writer or optimistic versioning | Locks without timeouts; check-then-act races |
| Flaky or rate-limited calls | Timeout + capped exponential backoff with jitter + retry budget; cache | Retrying non-idempotent calls; retries at several layers |
| Heavy or long work | Queue + workers, visibility timeout, heartbeats, dead-letter queue | Poison messages |
| Recurring schedule | Platform scheduler + single-flight lock + missed-run policy; UTC | Overlap; DST; no "no success seen" alert |
| Cache | Decide invalidation and staleness first; TTL + stampede protection | Cache as source of truth |
| Evolving schema or API | Expand, migrate, contract; tolerant reader, strict writer | Rename and drop in one step |
| Risky rollout | Feature flag, canary, kill switch, rehearsed rollback | Flags never cleaned up |
| CLI for many machines | Standard library, pathlib, explicit UTF-8, no shell strings, doctor command | Assuming bash or cwd |
| Need exactly-once effects | At-least-once delivery + idempotent handlers (+ outbox) | Claiming "exactly once" without the second half |

## A.6 Simulation protocol: "if I do this, what happens?"
Run the design forward against each perturbation. For every design element answer **handled by X**, **accepted risk because Y**, or **design change needed**; re-simulate after each change; exit when nothing is unanswered; record non-obvious answers in the design note.
- **Input:** empty, one item, max size, 100x, malformed, wrong encoding, duplicates, out of order, hostile, valid-but-surprising (unicode, leading zeros, negative, NaN, whitespace).
- **State:** first run on empty state, rerun same input, rerun after partial completion, stale or corrupt state, older schema.
- **Time:** clock skew, DST, leap day, runner vs data timezone, run exceeding the schedule interval, monotonic vs wall clock.
- **Concurrency:** two instances, two writers, interleavings at each check-then-act, cancellation mid-operation.
- **Failure:** each dependency slow, down, garbage, or success-but-wrong; disk full; permission denied; SIGKILL between any two statements; power loss; partition.
- **Environment:** other OS, architecture, runtime version, container, no network, no TTY, other locale, read-only filesystem, restricted user.
- **Scale:** 10x and 100x; what breaks first (memory, connections, descriptors, latency)?
- **Humans:** wrong flag or environment, run twice, new person following the README, hand-edited config, rotated secrets.
- **Adversary:** who can reach this input, what can they gain, worst thing they can send (Part H).
- **Evolution:** dependency major upgrade, partner API change, new requirement, original author gone.

## A.7 Pre-mortem
For anything taking more than about a day to roll back. (1) "It is six months from now; this shipped and failed badly." (2) Write the incident report in past tense with specifics: what broke, first symptom, who noticed, recovery time. (3) List every cause without filtering, then cluster. (4) For each cluster: likelihood, impact, detection, response (**avoid**, **reduce**, **transfer**, **accept** with named reason). (5) Change the design for each likely or severe cause; a risk list that changes nothing is theatre. (6) Run the runaway-success variant (10x load, second team depends on it). (7) Record surviving risks and detection signals in the design note.

## A.8 Longevity review
Any "no" is a design change or a design-note entry. **Change:** can the likeliest next requirement be added without rewrite; seams only where change is likely. **Scale:** first wall, distance, and an alert before you hit it. **Dependency decay:** breaking release, abandonment or vulnerability: pinned, wrapped, replaceable? **Data:** formats readable in two years; version field; migration path. **People:** a stranger can build, run, debug and roll back in under an hour. **Operability:** at 3 a.m. do logs, metrics and runbook say what to do? **Reversibility:** rehearsed undo. **Deletion:** removable later. **Cost:** linear or a cliff.

## A.9 From decision to plan
Slice vertically: thin end-to-end walking skeleton first (runs, tested, deployable), then widen. Riskiest unknown first as a time-boxed spike with a written question and pass/fail criterion; discard or rewrite spike code. Define test strategy and done-criteria per slice before coding. Every step leaves the system working and revertible. Estimates as ranges with assumptions. For Tier 2+ keep the design note to one or two pages, in the repo next to the code.
