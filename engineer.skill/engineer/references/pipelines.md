# Part D: Pipelines

Sections: D.1 What "clean" means | D.2 Stage design | D.3 Safe re-runs: idempotency and atomic publish | D.4 Checkpoints and resume | D.5 Validation and quarantine | D.6 Backfills, replays, late data | D.7 Determinism and reproducibility | D.8 Scheduling | D.9 Resources | D.10 Observability and run metadata | D.11 Testing a pipeline | D.12 CI/CD pipelines | D.13 Anti-patterns | D.14 Streaming, CDC and data contracts

Covers data pipelines (ETL/ELT, batch ingestion), CI/CD pipelines and automation workflows: small stages with explicit contracts, safe to re-run, nothing partial ever visible, failures loud and recoverable.

## D.1 What "clean" means
The top-level orchestration reads like a table of contents: stages in order, each with one job, one input contract and one output contract (`extract -> raw/DATE/`, `validate -> staged/DATE/ (+ rejects/)`, `transform -> marts/...`, `publish -> atomic swap, then freshness marker`).

## D.2 Stage design
One responsibility per stage (if its description needs "and", split it). Stages communicate through durable artifacts (files, tables, messages), not memory or globals, so each can be run, inspected, retried and tested alone. Explicit schema and guarantees at each boundary, validated. **Pure transforms:** no I/O, no wall clock; inject run date and parameters. No hidden coupling ("the previous step left a file in /tmp"). Any stage runnable for any partition with one command. Start with the simplest orchestrator (script with clear stages, `make`, cron, systemd timer, Task Scheduler); adopt Airflow/Dagster/Prefect only when you need dependency graphs, retries, backfills and run history at scale.

## D.3 Safe re-runs: idempotency and atomic publish
Retries, restarts, backfills and operator mistakes will run it twice. **Deterministic output location per partition** (re-run overwrites, never appends a second copy). **Upsert/MERGE by natural key; never blind-append.** **Stage, validate, then publish atomically** (rename a directory, overwrite a partition, swap a view): consumers see old or new, never half. Do not mutate inputs; raw is append-only and retained. External side effects (emails, API calls, payments) need their own idempotency key and a record of what was done. **Single flight** per partition: overlapping runs are a classic duplicate source.

## D.4 Checkpoints and resume
Persist per-partition stage status (pending/running/succeeded/failed, run ID, timestamps). Re-runs skip stages whose input and code hashes are unchanged and resume from the first incomplete stage via the normal code path. Store watermark/offset **in the same transaction** as the output it corresponds to.

## D.5 Validation and quarantine
Schema validation at every boundary; reject unknown formats loudly. Data-quality checks per output: row counts vs expectation or previous run, null rates, key uniqueness, referential integrity, distributions, freshness, reconciliation with source totals. **Bad records go to quarantine** with raw record, reason, run ID and stage; never drop silently, never let one bad row kill a million good ones. Thresholds decide fail vs warn (for example fail and alert above 1% rejects), agreed with the data owner. Checks block publish: a failed check leaves the previous good output live.

## D.6 Backfills, replays, late data
Parameterize by partition or date range; a backfill is the normal pipeline on old partitions, throttled. Distinguish event time from processing time; define late-data handling (reprocess a trailing window or corrections partition). Verify backfills against known totals. Keep raw inputs so you can replay after a bug fix.

## D.7 Determinism and reproducibility
Same inputs + code + config = same output: sort before write/hash, no dict/set/listing order dependence, seeded randomness, no `now()` in transforms. Pin toolchain and dependencies; record git SHA and config in run metadata. Typed compressed formats between stages with explicit schemas and UTF-8. Normalize at the edge (UTC, UTF-8, canonical Unicode, explicit types, documented trimming).

## D.8 Scheduling
Platform scheduler suited to scale (cron/systemd timers, Task Scheduler, launchd, orchestrator). Schedule in **UTC** and pass the logical date in. Define missed-run, overlap and timeout policy. **Dead-man's switch:** alert when expected success has not appeared. Stagger heavy jobs.

## D.9 Resources
Stream or chunk so memory is bounded regardless of input size; bound parallelism and queues; columnar compressed storage partitioned by the common filter at a granularity that avoids tiny files; clean temp and staging on success and failure; **preflight** disk space and permissions before hours of work.

## D.10 Observability and run metadata
Every run writes a **manifest**: run ID, code version, config hash, input identifiers and hashes, start/end, rows in/out/rejected per stage, durations, outcome; emit the same as metrics. Alert on failure, absence of success, freshness beyond SLO, sudden row-count or distribution shifts; keep history long enough to compare to last week.

## D.11 Testing a pipeline
Unit-test transforms with hand-built cases (empty, null, duplicate, malformed, boundary). Golden-file tests on a small realistic sample. **Property tests:** run twice = run once; partition order does not matter; round-trip preserves data. Contract tests on output schema. **Failure-path tests:** kill mid-stage then re-run and assert correct duplicate-free output; bad record lands in quarantine; dependency timeout triggers retry and alert. End-to-end on sample data in CI on each supported OS.

## D.12 CI/CD pipelines
Fast feedback first (format/lint, types, unit, integration, build, e2e, deploy). Hermetic and reproducible (pinned toolchain, caches keyed on the lockfile hash). **Build once, promote the same artifact.** Matrix over supported OS, architecture and runtime min/max. Secure it: actions pinned by commit SHA, least-privilege tokens, OIDC short-lived credentials, protected branches, no secrets on forks, dependency and secret scans, provenance and SBOM. Deploy gates with staged rollout and automated rollback. Quarantine flaky tests with owner and deadline, never paper over with retries. Pipeline definitions are code, reviewed. Treat the pipeline as a high-value target (see security.md H.7): no untrusted code with secrets, no shared caches across trust levels, install scripts off by default, publish only from protected branches/tags through a protected environment.

## D.13 Anti-patterns
Append-only loads without a dedupe key (use upsert or partition overwrite); editing inputs in place (immutable raw); partial output visible (stage, validate, atomic swap); `now()` in transforms (inject logical date); sleeping to wait for another job (explicit dependency); dropping bad rows (quarantine with reason and threshold); one giant script with global state (stages with contracts); machine-specific paths and credentials (config, pathlib); unbounded reads (stream); no alert on missing runs (dead-man's switch, freshness SLO).

## D.14 Streaming, CDC and data contracts
- **Batch first.** Choose streaming only when the freshness requirement demands it; micro-batch often meets "near-real-time" at a fraction of the complexity.
- **Delivery semantics:** assume at-least-once. Get effectively-once with idempotent sinks (upsert by key and event ID), a transactional commit of offsets with output, or a dedupe window sized to the longest replay. "Exactly-once" holds only inside one system's boundary; every external side effect needs its own idempotency.
- **Time:** separate event time from processing time; use watermarks with explicit allowed lateness; decide what happens to late events (drop with a metric, side output, or correct downstream) and document window semantics; expect clock skew and out-of-order delivery; order only per key.
- **CDC (change data capture):** prefer log-based capture over polling; make the initial snapshot-to-stream handoff gapless (record the log position before the snapshot); carry deletes (tombstones) and schema changes; order by log position; keep a re-snapshot path; treat the change stream as a copy of sensitive data (access control, retention, masking).
- **Data contracts and schema evolution:** every dataset and topic has an owner, a schema in a registry (Avro/Protobuf/JSON Schema), a declared compatibility mode, producer-side contract tests in CI, consumers that ignore unknown fields, and deprecation windows; a breaking change means a new versioned topic or table with a dual-publish period.
- **State and recovery:** checkpointed, size-bounded state (TTLs); replay from offsets must be tested, not assumed; alert on consumer lag and age of oldest message; dead-letter queue with a redrive tool; backpressure instead of unbounded buffers.
- **Lake and warehouse:** use a transactional table format for ACID and time travel; partition for the dominant query and compact small files; detect schema drift; privacy deletes need a rewrite or compaction path and must reach derived tables; data-quality tests (freshness, volume, uniqueness, referential integrity, distribution) with owners and alerts; record lineage; watch scan cost.

