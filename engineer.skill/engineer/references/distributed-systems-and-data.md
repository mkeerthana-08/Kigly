# Distributed systems, APIs and data design

Read when the design has more than one process, more than one datastore, a network API, or data that must stay correct under concurrency and failure. Contents: 1 Fundamentals, 2 Consistency and transactions, 3 Messaging and workflows, 4 Partitioning and scale, 5 Blast radius and static stability, 6 API design, 7 Data modeling, 8 Caching and rate limiting, 9 Multi-tenancy, 10 Cost.

## 1. Fundamentals a senior engineer checks first
- **The network is unreliable and clocks disagree.** Every remote call can time out *after* succeeding, so the caller cannot know the outcome: design operations to be safely retryable (idempotency keys) and outcomes queryable (status endpoint, reconciliation).
- **Order and time:** do not infer order from wall clocks across machines. Use a single writer, a database sequence, a log offset, version vectors or hybrid logical clocks. Leases and locks need fencing tokens, otherwise a paused holder corrupts state after expiry.
- **Partial failure is the normal case.** For each multi-step operation write down what the world looks like if it dies between any two steps and which step repairs it.
- **Know what you are trading:** under partition choose consistency or availability per operation (CAP); in normal operation choose latency or consistency (PACELC). Decide per data type, not per system.
- **Prefer one boring database** (a managed relational engine) until a measured requirement says otherwise. A second datastore is a second consistency problem, backup story and on-call surface.

## 2. Consistency and transactions
- Name the guarantee you need: linearizable, serializable, snapshot, read-your-writes, monotonic reads, eventual. Most user-facing bugs are read-your-writes violations after a replica read: route a user's reads to the primary or a session token for a short window.
- **Isolation anomalies** (know the engine's default; it is usually weaker than serializable): lost update, write skew, phantom, non-repeatable read. Fixes: `SELECT ... FOR UPDATE`, optimistic version column, unique/exclusion constraints, serializable isolation with retry on conflict, or restructure to a single writer.
- Constraint beats code: uniqueness, foreign keys and checks in the database (see engineering-standards.md B.9).
- **No distributed transactions across services by default.** Use a local transaction plus the **transactional outbox** (write the event in the same transaction as the state change; a relay publishes at-least-once), consumers idempotent by event ID (inbox/dedup table). Sagas with explicit compensations for multi-service workflows; compensations are business operations and can fail too, so they need retries and alerts.
- Two-phase commit and consensus (Raft/Paxos) are infrastructure you adopt from a mature system (etcd, ZooKeeper, a managed DB), never write.

## 3. Messaging and workflows
- Queue semantics to decide explicitly: at-least-once vs at-most-once, ordering scope (per key, not global), visibility timeout longer than worst-case processing, max receive count and dead-letter queue, poison-message handling, redrive tooling, backpressure and bounded depth with an age-of-oldest-message alert.
- Events: versioned schema, additive evolution, a schema registry or contract tests, consumers tolerant of unknown fields; commands and events are different things (event = fact that happened).
- Long workflows: durable execution/state machine with persisted state, timeouts per step, explicit cancel and manual-intervention paths, an admin view of stuck instances. Prefer an existing workflow engine (Temporal, Step Functions, Cadence) over a hand-rolled one once there are more than a few steps with compensation.

## 4. Partitioning and scale
- Scale up and cache first; replicate for reads and availability; **shard only when a measured limit** (write throughput, dataset size) demands it. Sharding is close to a one-way door: choose a key with high cardinality, even distribution and queries that stay within one shard; plan resharding (consistent hashing, many logical shards over few physical ones) before the first shard exists.
- Hot keys and celebrity problems: detect with per-key metrics; mitigate with key salting, local caches, request coalescing.
- Find the first wall with numbers (connections, IOPS, row count, fan-out) and alert at 70-80% of it (reliability-and-operations.md C.8). Fan-out on write vs read is a cost/latency trade made explicitly.

## 5. Blast radius and static stability (large-operator practice)
- **Cell-based architecture:** independent full copies of the stack, each serving a slice of customers; a bad deploy or poison request takes down one cell. **Shuffle sharding** gives each tenant a random subset of workers so one noisy or malicious tenant overlaps few others.
- **Static stability:** the data plane keeps working when the control plane is down: pre-provision capacity, cache last-known-good config, never depend on a control-plane call in the request path. Avoid *fallback* paths that are rarely exercised and fail in new ways; prefer one well-tested path, or exercise the fallback continuously.
- **Constant work:** systems that do the same work regardless of load or failure (periodic full config push) avoid cascading overload from mode changes.
- **Metastable failures:** retry storms, cache cold-starts and queue backlogs can keep a system down after the trigger is gone; remedies are retry budgets, load shedding, bounded queues, circuit breakers, and the ability to shed load manually.
- Deploy to one cell/region/zone at a time with automatic bake time and rollback; never change all regions in one step.

## 6. API design
- Contract first (OpenAPI/Protobuf/GraphQL schema), reviewed before implementation; generate clients and docs from it. Choose the style for the consumers: REST/JSON for public and simple CRUD, gRPC for internal low-latency typed service calls, GraphQL only where clients need flexible aggregation and you can afford query-cost control.
- **Resources and verbs** consistent; plural nouns; standard methods before custom ones; long-running operations return an operation resource you can poll or cancel.
- **Pagination:** cursor/token based, stable ordering, a max page size, never offset on large mutable sets. **Filtering/sorting** allowlisted and indexed.
- **Errors:** stable machine-readable code, human message, request ID, retryable flag; correct status classes (4xx caller, 5xx server, 429 with `Retry-After`). Never leak internals.
- **Idempotency:** `Idempotency-Key` on every non-idempotent POST; store key + request hash + response for a defined window; same key with different body is an error.
- **Compatibility:** additive changes only within a version; never repurpose a field; unknown enum values handled by clients; deprecation with `Sunset` information and usage telemetry so you know who still calls the old shape; Hyrum's law means observable behaviour is contract.
- **Limits and safety:** auth on every route, per-object authorization, per-client rate limits and quotas, request size and timeout limits, input validation against the schema.

## 7. Data modeling
- Model the domain's invariants first; normalize until it hurts, then denormalize deliberately with a named rebuild path. Surrogate opaque IDs (UUIDv7/ULID for index locality) plus natural-key unique constraints.
- Money in integer minor units with currency; timestamps in UTC `timestamptz`; soft delete only with a retention purge job; audit tables append-only.
- **Schema change safety:** expand-migrate-contract (reliability-and-operations.md C.7); add columns nullable or with a cheap default; create indexes concurrently; never rename/drop in the same release that stops using the column; backfill in throttled idempotent batches.
- Index for the real queries (check `EXPLAIN`); watch write amplification; partition time-series by time and drop old partitions instead of deleting rows.
- Plan retention, deletion (privacy requests), export and restore for every personal-data store at design time.

## 8. Caching and rate limiting
- Cache only after measuring; write down the invalidation rule, max staleness the product tolerates, size bound, and stampede protection (single-flight, jittered TTL, stale-while-revalidate). A cache is never the source of truth; the system must survive an empty cache at full load or you have a hidden dependency.
- Rate limiting: choose the algorithm (token bucket for bursts, sliding window for fairness), the key (user, API key, IP, tenant), the response (429 + `Retry-After`), and where it lives (edge for coarse, service for fine). Limits are per-tenant so one tenant cannot starve others.

## 9. Multi-tenancy
Decide isolation level up front (shared tables with `tenant_id` + row-level security, schema per tenant, database per tenant, cell per tenant), the noisy-neighbor controls (quotas, per-tenant queues), and tenant-scoped encryption keys and export/delete. Every query path carries the tenant; test that tenant A can never read tenant B, including through caches, search indexes, background jobs and logs.

## 10. Cost as a design constraint
Estimate unit cost (per request, per GB-month, per active user) at 1x, 10x, 100x. Watch cliffs: cross-AZ/region egress, per-request pricing on chatty designs, log/metric cardinality, idle over-provisioning, retained data nobody reads. Add budgets and anomaly alerts; tag resources by owner; treat cost regressions like performance regressions.
