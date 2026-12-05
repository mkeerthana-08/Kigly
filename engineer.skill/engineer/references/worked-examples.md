# Worked examples (calibration)

Read when unsure how much process a task deserves, or what a good plan, review or report looks like. Contents: 1 Tier calibration, 2 Tier 2 end to end, 3 Tier 3 plan excerpt, 4 Debugging, 5 Review comment, 6 Final report.

## 1. Tier calibration
| Request | Tier | Why | What good looks like |
|---|---|---|---|
| "Rename these 40 files to snake_case" | 1 | Reversible, local, one user | Dry-run listing first, handle collisions and case-insensitive filesystems, then run; report counts |
| "One-liner to count unique IPs in this log" | 0 | Throwaway | Give the command, run it on the sample, show output |
| "Nightly script that syncs orders to the warehouse" | 2 | Other machines, retries, duplicates matter | Idempotent upsert, checkpoint, dead-man's switch, README, failure-path tests |
| "Migrate payments table to a new schema" | 3 | Money, hard to roll back | Expand-migrate-contract, rehearsed rollback on production-shaped copy, staged rollout, independent review |
| "Add retry to this API call" | 2 (up from 1) | Retries on a non-idempotent call can double-charge | Check idempotency first; key, timeout, backoff+jitter, budget, test that a retried request has one effect |

Rule: when torn between two tiers, go up one, state the tier and why in the plan.

## 2. Tier 2 end to end (sketch): "load vendor CSVs into Postgres every night"
- **Frame:** outcome = each vendor file's rows land exactly once per night, visible by 06:00 UTC, bad rows quarantined. Matrix: Linux container, Python 3.11+, Postgres 15+. Non-goals: real-time, UI.
- **Understand:** reruns and late files will happen, so the class is "duplicate/partial loads". Controls: upsert on natural key inside one transaction (prevent), row-count reconciliation (detect), alert on missing success (detect).
- **Research:** verify vendor file format on a real sample (BOM? `;` delimiter? decimal comma?), check `COPY` vs `INSERT ... ON CONFLICT` behavior on the installed version.
- **Options:** (a) cron + script + staging table + MERGE (boring baseline, chosen); (b) Airflow DAG (more capable, rejected: no dependency graph or backfill need yet; tripwire: more than 10 jobs or cross-job dependencies); (c) vendor push API (smallest, not available).
- **Stress:** empty file, header only, duplicate rows, file arrives twice, killed mid-load, clock/DST, vendor adds a column, 100x size, two instances at once (advisory lock). Each answered *handled by / accepted because / change needed*.
- **Build:** skeleton loads one sample file end to end behind tests; then validation + quarantine; then checkpoint + lock; then metrics + heartbeat.
- **Verify:** load twice = once; kill -9 mid-load then rerun; bad row to quarantine with reason; run from path with spaces; README commands executed; `scripts/hygiene_scan.py` clean or triaged.
- **Report:** what ran and results; not verified: Windows, Postgres 13; known limitation: files over memory use streaming path tested to 5 GB only.

## 3. Tier 3 plan excerpt: "rotate the encryption key for stored tokens"
Threats (STRIDE) enumerated; one-way door recognized (wrong re-encryption loses data). Pre-mortem finding: partial re-encryption leaves mixed-key rows. Design change: key ID stored per row, readers accept old and new keys, background re-encrypt in idempotent batches, verify with decrypt-sample and counts per key ID, keep the old key until zero rows reference it and a restore from backup was tested with both keys. Rollout 1% → 10% → 100% with abort criteria (decrypt error rate above 0.01%); rollback = flip writer to old key (rehearsed). Independent reviewer signs off; runbook and revoke procedure written.

## 4. Debugging (condensed)
Symptom: p99 spikes every 10 minutes. Hypotheses ranked: GC, cron job, cache expiry stampede, noisy neighbor. Cheapest test first: correlate with cron and TTL (a 600 s TTL on a hot key matched exactly). Reproduce locally with the TTL shortened, write a failing test (50 concurrent requests on expiry cause 50 backend calls), fix with single-flight plus jittered TTL, test goes green, add a metric for backend calls per cache miss, note the class (cache stampede) in the commit message and runbook.

## 5. A good review comment
Weak: "This is wrong." Strong: "Blocking: `retry()` re-sends the POST on timeout, but the charge endpoint is not idempotent, so a timeout after success double-charges. Suggest sending the existing `Idempotency-Key` header on every attempt (generated once per order) and adding a test that simulates timeout-after-success and asserts one charge. Happy to pair on it." Names the risk, the evidence path, a concrete fix, and the test.

## 6. A good final report
"Done: nightly loader implemented and running against the sample vendor files. **Verified:** 14 unit tests and 3 failure-path tests pass (kill mid-load, duplicate file, bad row); loading the same file twice yields identical row counts; README quickstart executed on a clean Python 3.12 container; hygiene scan: 0 high findings. **Not verified:** Windows and Postgres 13 (no environment; CI matrix added to cover them); files above 5 GB. **Decisions:** cron + MERGE over Airflow (revisit above 10 jobs). **Known limitations:** vendor schema changes fail the run loudly by design. **Next:** enable the freshness alert in production after the first week of data."
