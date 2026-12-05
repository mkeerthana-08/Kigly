# Part B: Engineering standards

Sections: B.1 Correctness and design | B.2 Errors and failure handling | B.3 State and side effects | B.4 Concurrency | B.5 Configuration and secrets | B.6 Dependencies | B.7 Interfaces, APIs and CLIs | B.8 Structure and cleanliness | B.9 Data and storage | B.10 Lifecycle

## B.1 Correctness and design
- **Make illegal states unrepresentable** (types, enums, schema constraints, validating constructors). **Parse, don't validate:** convert raw input into a trusted typed value once at the boundary.
- **Functional core, imperative shell:** pure decision logic, thin I/O layer; dependencies point inward.
- **One source of truth** per fact. Names carry units (`timeout_ms`, `price_cents`); avoid opaque boolean parameters.
- **Time:** store and compute in UTC with timezone-aware values; monotonic clock for durations; inject the clock; never add 24 hours to mean "tomorrow".
- **Text:** UTF-8 explicit on every open/read/write/encode; normalize before comparing; byte length is not character length.
- **Numbers:** money as integer minor units or decimal, never binary floats; compare floats with tolerance; explicit units.
- **Identifiers:** opaque and non-guessable (or authorization-checked); do not key on user-visible data that can change.
- **Determinism:** sort before hashing, writing, diffing; never depend on dict/set/directory order; seed randomness in tests; secrets only via the platform's secure RNG.
- Assertions for invariants. Simplicity: the least abstraction that makes the next likely change cheap; three similar lines beat a premature abstraction; delete dead code.

## B.2 Errors and failure handling
- Classify failures: expected/recoverable (retry, fallback, ask), bad input (reject precisely), environmental (report with a remedy), bugs (fail fast, loudly, with context).
- **Never swallow errors:** no bare `except`, empty `catch`, `|| true`, or returning `None`/`-1`/`[]` to mean failure. A silent fallback turns a visible failure into corrupted data.
- Fail fast at startup on invalid config, missing secrets, unreachable required dependencies.
- Preserve the cause chain; handle an error once (log or propagate, not both).
- Messages say what, why, and what to do, with the offending value (secrets redacted). Exit codes are interface: zero only for success; distinct non-zero for usage, runtime, partial success.
- **Timeouts on every I/O call** (network, subprocess, lock, queue). Default infinite becomes an outage.
- Deterministic cleanup (context managers, `finally`); cleanup must not mask the original error.
- Partial failure policy (abort all, continue and report, quarantine) is a requirement; write it down. Poison input goes to quarantine with a reason; it must not block good input or loop forever.
- Graceful degradation is designed, visible (metric or log) and tested; accidental fallbacks are bugs.

## B.3 State and side effects
- **Idempotent by default:** upserts on natural keys, deterministic output paths, create-if-not-exists, idempotency keys. "Exactly once" = at-least-once delivery + idempotent handling.
- **Atomic writes:** temp file in the same directory, flush and fsync, then `os.replace`/rename. Never edit in place a file others read.
- **Transactions** for multi-row changes; know the isolation level; keep short; never across network calls.
- **Locking:** prefer none (single writer, unique constraints, optimistic version checks). If needed: timeout, fixed global order, release in `finally`, recover stale lock files. Advisory locks differ on NFS and Windows.
- **Checkpoint long work;** resume uses the same code path as a normal run.
- **Dry-run and confirmation** for destructive operations (`--dry-run`, explicit `--yes`); prefer soft delete; back up before migrations and bulk rewrites.
- No hidden global mutable state. Work on copies of user originals; write results alongside.

## B.4 Concurrency
Share nothing when possible (messages, immutable data, per-worker state). Know your runtime (GIL, single-threaded event loop, library thread-safety, spawn vs fork). **Bound everything** (workers, queues, in-flight, retries); bounded queues give backpressure. Avoid check-then-act races: use `O_EXCL`, `INSERT ... ON CONFLICT`, compare-and-swap. Support cancellation and graceful drain. Use race detectors and many-iteration stress tests. Parallelize only where profiling shows a win that survives the complexity.

## B.5 Configuration and secrets
Config outside code, layered defaults < file < env < flags, loaded into one typed validated object at startup (unknown keys fail). Ship `.env.example` with every key documented and no real secrets. **Secrets** never in source, images, logs, errors or command-line arguments; use env vars, restricted files or a secret manager; support rotation; scan history; a committed secret is compromised, rotate it. Least privilege. Feature flags separate from config, with owner and removal date. No branching on environment name in business logic.

## B.6 Dependencies
Standard library first; add one only when it removes substantial risky code. Pin and lock exact versions (hashes where possible), commit lockfiles for applications, compatible ranges for libraries; separate runtime from dev. Wrap third-party APIs behind a thin adapter. **Verify before installing:** package exists, exact name (typosquatting and AI-invented names are real), credible maintainer, acceptable install scripts. Automated update PRs plus vulnerability audit in CI. Record why each non-obvious dependency exists.

## B.7 Interfaces, APIs and CLIs
Contract first: inputs, outputs, errors, guarantees; tolerant reader, strict writer. Evolve compatibly (add, don't change or remove; version breaking changes; deprecate with warnings that name the replacement; Hyrum's law). Mutating network operations accept idempotency keys; list endpoints paginate; errors have stable machine codes. **CLI conventions:** `--help` with examples, `--version`; sensible defaults; data on stdout, logs on stderr; `--json`; `--quiet`/`--verbose`; non-interactive in CI (detect no TTY, never block on prompts, respect `NO_COLOR`); `--dry-run` for state changes; correct exit codes; clean Ctrl+C handling; errors that name the next step; a `doctor` command; one-command setup.

## B.8 Structure and cleanliness
Predictable layout (`src/`, `tests/`, `docs/`, config and lockfiles at root, working README). Organize by domain capability; one-way acyclic dependencies. **Tooling decides style:** formatter, linter, type checker in pre-commit and CI, failing the build. Comments explain why, not what; delete commented-out code; TODOs carry an owner. Small single-purpose changes; refactors separate from behaviour changes; remove unused code, dependencies and flags.

## B.9 Data and storage
Constraints live in the database (NOT NULL, foreign keys, unique, check): application-only validation will be bypassed. Migrations versioned, reviewed, tested on production-shaped data, with a verified backup first. Indexes justified by query plans; no N+1; paginate. **A backup is not real until a restore is tested;** define retention, RPO, RTO. Validate at ingestion and quarantine rejects with reasons. Version file and wire formats; readers tolerate unknown fields. **CSV pitfalls:** quoting and embedded newlines, BOMs, encodings, locale decimals, leading zeros mangled, ambiguous dates; prefer typed formats (Parquet, JSON Lines) between machines. Privacy: minimum collection, retention, encryption, deletion, no personal data in logs.

## B.10 Lifecycle
Startup validates config and dependencies. Separate liveness from readiness; liveness never depends on downstream. Graceful shutdown on SIGTERM: stop accepting, finish or checkpoint within a deadline, flush, release, exit with the right code. Assume kill between any two statements; the next start recovers without manual repair. Explicit resource limits (respect container limits, not host cores).
