# Part C: Reliability and operations

Sections: C.1 Failure-mode thinking | C.2 Timeouts, retries, backoff, jitter | C.3 Protecting a struggling system | C.4 Observability | C.5 SLIs, SLOs, alerting | C.6 Production readiness review | C.7 Rollout, rollback, migrations | C.8 Capacity | C.9 Incident response and learning | C.10 Runbook template | C.11 Burn-rate alert numbers | C.12 Disaster recovery and game days

## C.1 Failure-mode thinking
Assume every dependency (network, disk, API, clock, human) will be slow, down, wrong or hostile. For Tier 2+ keep a table: component or dependency | failure | effect | detection | response. The most damaging failures are **slow** and **wrong-but-successful**, not down: design for those first.

## C.2 Timeouts, retries, backoff, jitter
- Every remote call has a timeout from measured latency (a bit above p99.9) bounded by your own deadline; propagate remaining deadline.
- Retry only when the error is transient (timeout, reset, 429, 5xx) **and** the operation is idempotent or carries an idempotency key. Never retry 4xx or validation errors.
- **Capped exponential backoff with jitter,** plus a max attempts or elapsed-time budget. Backoff spaces retries, jitter prevents lockstep, the cap bounds waiting, the budget bounds effort; dropping any one reintroduces its failure. Honour `Retry-After`.
- Retry at one layer only (retries at every layer multiply load). Use retry budgets (retries as a fraction of traffic) to avoid metastable failure. Verify the library's retries are actually enabled.
- Idempotency keys: generated once per logical operation, reused on every retry.

## C.3 Protecting a struggling system
Circuit breaker (stop calling after repeated failures, cool off, probe) with a defined fallback. Bulkheads (separate pools per dependency). Load shedding and backpressure (reject early with a clear signal; bound queues). Designed, tested graceful degradation. Rate-limit your own clients. Dead-letter queues with alerting and replay.

## C.4 Observability
Instrument at design time. **Structured logs** (UTC timestamp, level, event, correlation ID, identifiers; no secrets or personal data; ERROR means a human should look). **Metrics:** golden signals for services (latency distribution, traffic, errors, saturation), USE for resources, for pipelines rows in/out/rejects, duration and **freshness**. **Traces** with propagated IDs (OpenTelemetry), always keeping errors and slow requests. **Heartbeat / dead-man's switch** for scheduled jobs: alert on absence of success, since a job that never started emits no errors. Audit log for security-relevant and data-changing actions. Dashboards answer "is it healthy?" at a glance.

## C.5 SLIs, SLOs, alerting
SLI = measurement of user experience (success ratio, fast-enough ratio, data freshness, correctness). SLO = target over a window, set from user need and measured capability (100% is the wrong target). Error budget = 100% minus SLO; when it burns fast, slow releases and fix reliability. **Alert on symptoms and budget burn** (multi-window burn rate), not causes; every alert is actionable, owned, linked to a runbook; delete alerts nobody acts on. Batch SLIs: freshness, completeness, correctness (row counts, null rates, reconciliation).

## C.6 Production readiness review
Asks "can we safely operate this?", worked from the start of design, not a final gate; each item needs evidence, not a tick. Categories: ownership and on-call; SLOs and tested alerts; dependencies mapped with known failure behaviour; capacity and load tests to peak plus margin; data (backups, tested restore, retention, rehearsed migrations, PII); security (threat model, secrets, least privilege, scans); recovery (rehearsed rollback, kill switch, RPO/RTO); runbooks usable cold; staged rollout with success and abort criteria; post-release verification. Use Template 3.

## C.7 Rollout, rollback, migrations
Deploy is not release: ship dark behind a flag, enable gradually (internal, 1%, 10%, 100%) watching SLIs, with a kill switch; remove the flag after. Small batches. Canary or blue-green. **Rollback must be real:** tested, fast, and correct with the data as it will be; plan data rollback explicitly. **Expand, migrate, contract:** (1) expand: add the new shape beside the old; (2) dual-write; (3) backfill in throttled idempotent batches and verify equality; (4) switch reads behind a flag; (5) contract: remove the old shape only after monitoring shows no use. Every intermediate state survives running code. Run migrations separately from deploys, mind locks (create indexes concurrently, avoid table rewrites, advisory lock so one instance migrates). **Refactoring or replacing a system:** characterization tests pin current behaviour, strangler-pattern small steps, shadow-compare old vs new before cutover.

## C.8 Capacity
Back-of-envelope: requests/s, payload sizes, rows/day, storage growth, peak vs average, against limits (connections, descriptors, memory, API quotas, IOPS). Load test with an open-model generator to find the knee. Know the scaling unit and what ends it (often a single database). Alert at 70-80% of any hard limit.

## C.9 Incident response and learning
Stabilize first (roll back, disable flag, shed load), diagnose second; keep a timeline. Blameless review: timeline, contributing factors (plural), what detected it, what slowed recovery; action items with owners that remove a **class** of failure (Part A.2). Track DORA's five delivery metrics (change lead time, deployment frequency, change failure rate, failed-deployment recovery time, deployment rework rate). DORA 2025 found AI assistance raises throughput but still correlates with higher instability: keep small batches, strong tests and release gates.

## C.10 Runbook template
Title (alert or failure) | Owner/escalation | Impact | Detect (alert, dashboard, query) | Triage in first 5 minutes (commands, expected outputs) | Mitigate (safest first, exact commands) | Verify recovery (metric, wait time) | Escalate when | Root-cause pointers | Last tested (date, who).

## C.11 Burn-rate alert numbers (Google SRE Workbook defaults; tune to your SLO)
Burn rate = how many times faster than "exactly on budget" you are spending the error budget (rate 1 uses the whole window's budget exactly at the end). Page when both a long and a short window exceed the threshold (the short window makes the alert reset quickly after recovery): **14.4x over 1 h with a 5 min short window** (2% of a 30-day budget gone in an hour) and **6x over 6 h with 30 min** (5%) page a human; **1x over 3 days with 6 h** (10%) opens a ticket. Alert on symptoms from the user's point of view (SLI at the edge), not on CPU or queue depth. For low-traffic services, aggregate or use synthetic probes, or a single bad request will page you. Test every alert by triggering it, and measure time-to-detect.

## C.12 Disaster recovery and game days
Pick RPO/RTO per system, then the cheapest recovery strategy that meets them (backup-restore, pilot light, warm standby, active-active; table in infrastructure-and-cloud.md section 6). Time a real restore. Run game days (fire drills with injected failures and a facilitator) for runbooks and people at least twice a year for Tier 3 systems, and after major architecture changes; every drill ends with fixed gaps and updated runbooks.
