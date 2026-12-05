# Language and toolchain playbooks

Read the section for the language in use. Each lists the pitfalls that survive review, the toolchain to wire into CI, and the commands that give evidence. Versions move fast: read the installed version and its docs (`--version`, lockfile) before relying on any feature. Contents: Python, TypeScript/JavaScript/Node, Go, Rust, Java/Kotlin, SQL, Shell and PowerShell, C/C++.

## Python
- **Pitfalls:** `open()`/`read_text()` without `encoding="utf-8"`; mutable default arguments; bare/overbroad `except`; `subprocess` with `shell=True` or string commands; naive `datetime` (use timezone-aware UTC, `zoneinfo`); `float` for money (use `Decimal` or integer cents); late-binding closures in loops; `pickle`/`yaml.load` on untrusted data; `assert` for validation (stripped with `-O`); unbounded `requests` without `timeout=`; import-time side effects; relying on dict/set order across versions for hashing; `multiprocessing` start method differences (guard `if __name__ == "__main__":`); blocking calls inside `async def`; forgetting `await`; threads vs GIL assumptions (check whether the interpreter is free-threaded).
- **Toolchain:** one project manager (uv, Poetry or pip-tools) with a committed lockfile and hashes; `pyproject.toml` with `requires-python`; Ruff (lint+format); mypy or pyright in strict mode on new code; pytest (+ Hypothesis for properties, `pytest-cov` branch coverage, `pytest-xdist` carefully); `pip-audit`; Bandit/Semgrep; pre-commit. Single-file scripts can carry inline dependency metadata (PEP 723) so they run reproducibly.
- **Evidence:** `python -X dev -W error -m pytest`, `ruff check`, `mypy --strict`, run the entry point from a clean venv and from a path with spaces.

## TypeScript / JavaScript / Node
- **Pitfalls:** `any` and unchecked `as` casts at boundaries (parse with a schema library such as Zod/Valibot, then trust the type); `==` coercion; floating point money; unhandled promise rejections and forgotten `await`; `forEach` with async callbacks; unbounded `Promise.all` fan-out; mutation of shared objects; time zone and `Date` parsing quirks; prototype pollution (`Object.create(null)`/Map for untrusted keys); ReDoS-prone regexes; `JSON.parse` of huge input; `fetch` without timeout (`AbortSignal.timeout`); ESM/CJS interop; `process.env` read everywhere (parse once); client bundles leaking server secrets; `dangerouslySetInnerHTML`/`innerHTML` with untrusted data.
- **Toolchain:** `strict: true` plus `noUncheckedIndexedAccess`; ESLint (typescript-eslint) + Prettier or Biome; Vitest/Jest; Playwright for e2e; lockfile committed and `npm ci --ignore-scripts` in CI; pin Node via `.nvmrc`/`engines`; `npm audit signatures`/OSV scanner; use `exports` and explicit entry points for libraries.
- **Evidence:** `tsc --noEmit`, lint, tests with `--runInBand` once to expose order dependence, bundle-size check, run on the minimum and maximum supported Node versions.

## Go
- **Pitfalls:** ignoring `error` returns; goroutine leaks (no cancel/exit path); missing `context` propagation and deadlines; loop-variable capture in older language versions (check `go.mod` version); data races on maps and shared state; nil-interface-holding-nil-pointer; `defer` in loops; unbounded channels/goroutines; `http.Client` without timeouts (default has none); copying locks; `time.After` leaks in loops; `select` without a default or done case; HTTP body not closed/drained.
- **Toolchain:** `go vet`, `staticcheck`/`golangci-lint`, `go test -race -shuffle=on -count=N`, `govulncheck`, fuzzing with `go test -fuzz`, `go mod tidy` + `go mod verify`, build with `-trimpath`, cross-compile for the target matrix.
- **Evidence:** race detector clean under stress, `goleak` in tests, benchmarks with `-benchmem` and `benchstat`.

## Rust
- **Pitfalls:** `unwrap()/expect()` in non-test code on fallible paths; `unsafe` without a documented invariant and a safe wrapper; blocking in async tasks; holding a lock across `.await`; integer overflow semantics (checked/saturating vs release wrapping); unbounded channels; `clone()` to silence the borrow checker in hot paths; panics across FFI; leaking secrets via `Debug` derive.
- **Toolchain:** `cargo clippy -- -D warnings`, `cargo fmt --check`, `cargo test`, `cargo deny` (licences, advisories, bans), `cargo audit`, `cargo-mutants`, `cargo-fuzz`, Miri for `unsafe`, `rust-toolchain.toml`, MSRV declared and tested.
- **Evidence:** run under Miri/sanitizers for unsafe code; `cargo build --release` on each target triple in CI.

## Java / Kotlin
- **Pitfalls:** `null` leaks (use Optional/Kotlin nullability at boundaries); mutable shared state and unsafe publication; `equals/hashCode` mismatches; `SimpleDateFormat` and legacy date APIs (use `java.time`); `BigDecimal` constructed from double; blocking I/O on request threads; unbounded thread pools and queues; resource leaks without try-with-resources; Jackson/Java deserialization of untrusted data; N+1 queries from ORMs; `catch (Exception)` that swallows; Kotlin coroutine scope leaks and swallowed `CancellationException`.
- **Toolchain:** Gradle/Maven with locked dependency versions, Error Prone/SpotBugs, JUnit 5, Testcontainers for real databases, JMH for benchmarks, OWASP Dependency-Check or OSV, `-Werror`.
- **Evidence:** run with the production JVM flags and container memory limits; load-test GC behavior (p99).

## SQL (all engines)
- **Pitfalls:** string-built queries (parameterize); `SELECT *` in application code; missing indexes on foreign keys and filters; `NOT IN` with NULLs; implicit casts defeating indexes; `OFFSET` pagination on large sets; long transactions and lock escalation; timestamps without time zone; assuming default isolation is serializable; non-deterministic `ORDER BY` pagination without a tiebreaker; `DELETE`/`UPDATE` without `WHERE` or without a row-count check; migrations that rewrite or lock big tables.
- **Evidence:** `EXPLAIN (ANALYZE, BUFFERS)` on production-shaped data; migrations rehearsed on a restored copy; constraints and uniqueness tested with conflicting concurrent writers.

## Shell and PowerShell
- **Bash pitfalls:** missing `set -Eeuo pipefail` and an `ERR`/`EXIT` trap; unquoted variables and word-splitting; parsing `ls`; `cd` without checking; `rm -rf "$var/"` with empty var (use `${var:?}`); non-atomic temp files (`mktemp`, trap cleanup); `echo` portability (use `printf`); GNU vs BSD flag differences; `curl | sh`. Past about 50 lines or any non-trivial parsing, switch to Python/Go.
- **PowerShell pitfalls:** `$ErrorActionPreference = 'Stop'`; native commands do not throw (check `$LASTEXITCODE`); quoting and encoding (`-Encoding utf8`); Windows PowerShell 5.1 vs PowerShell 7 differences; execution policy.
- **Toolchain:** ShellCheck + shfmt; Pester/bats for tests; test on dash and bash 3.2/macOS if portability is claimed.

## C / C++
- Prefer a memory-safe language for new code touching untrusted input. If C/C++ is required: compile with `-Wall -Wextra -Werror -fno-omit-frame-pointer`, run **ASan, UBSan, TSan** in CI, fuzz parsers (libFuzzer/AFL++) with a persisted corpus, use static analysis (clang-tidy, CodeQL), RAII/smart pointers, bounds-checked containers, no raw `new/delete`, no `strcpy`-family, explicit integer width and overflow checks, hardened build flags (stack protector, FORTIFY_SOURCE, RELRO/PIE), and a CI matrix across compilers and architectures.
