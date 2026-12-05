---
name: bug-analyzer
description: Use this skill whenever the user wants Claude to find bugs, review code for correctness, do a code review, or audit code for security vulnerabilities — including requests like "find the bugs in this", "review this PR", "is this code secure", "audit this for vulnerabilities", "why isn't this working", or pasting/attaching code and asking what's wrong with it. Make sure to use this skill even if the user doesn't say the word "bug" explicitly, e.g. "can you look over this function" or "anything wrong here?" on a code file. Covers both general software bugs (logic errors, edge cases, concurrency, resource handling, API misuse) and a dedicated security-review pass (injection, auth, crypto, memory safety, etc.), using defensive, non-exploit analysis — Claude explains and demonstrates the flaw's impact without producing a working exploit or attack payload.
---

# Bug Analyzer

A systematic method for finding real bugs in real code — the kind a senior engineer or security reviewer would flag — instead of a generic "looks fine to me" skim.

## Why a method matters here

A model asked to "find bugs" will, by default, pattern-match to the most obvious few lines and stop. Real bug-hunting is different: it's the discipline of deliberately looking from several angles (logic, data, concurrency, security, operations) because any single angle misses whole classes of defects. This skill exists to make that discipline automatic rather than something to remember every time.

No analysis is "flawless" or exhaustive — say so plainly rather than implying completeness. The goal is to apply a professional, repeatable process thoroughly and be honest about what was and wasn't checked (e.g. "I reviewed the request-handling path in depth; I did not trace the database migration scripts").

## Before starting

1. **Know what you're looking at.** Get the actual code — read the files, don't work from a description or a pasted snippet alone if the full file/repo is available. Note the language, framework, and what the code is supposed to do (read a README, docstring, or ask the user in one line if genuinely unclear).
2. **Scope the pass.** For a small diff or single file, review it in full. For a larger codebase, ask the user (or infer from context) whether they want: a full audit, a review of a specific PR/diff, or a review focused on one subsystem. Don't silently skip files — say what you're including/excluding and why.
3. **Check for existing tooling first.** If the project has linters, type checkers, or static analysis configured (`.eslintrc`, `mypy.ini`, `ruff`, `clippy`, etc.), run them — they catch a large class of mechanical bugs instantly and free you to focus on the things they can't see (logic, security, concurrency). Use the Bash tool to run them when available; note plainly if none are configured or installed.
4. **On anything bigger than a few files, run the bundled scanner first.** `scripts/quick_scan.py` walks a directory and flags lines matching known-risky patterns (injection sinks, hardcoded secrets, weak hashes, swallowed errors, etc.), grouped by category with file:line references. Run it with `python3 <skill_dir>/scripts/quick_scan.py <path>` before doing a line-by-line read — it turns "search the whole repo for every risky pattern" from a slow manual grep session into one command, and gives you a prioritized map of where to actually look closely. Every hit is a *candidate*, not a verdict: read the surrounding code for each one and silently drop what turns out to be a false positive (e.g. `shell=True` on a fully hardcoded, non-dynamic command) rather than reporting it. A clean scan does not mean clean code — it only means this pattern list found nothing, so still work through Passes 1-4 and anything scan can't catch (auth logic, business-logic bugs, concurrency).

## The passes

Work through these passes in order. Each one looks at the code through a different lens — most real bugs are only visible from one or two of these angles, which is why a single read-through misses them.

### Pass 1 — Logic and correctness
- Does the code do what it claims to do? Trace the actual control flow against the intended behavior, don't just read it as prose.
- Off-by-one errors, inverted conditionals, wrong operator (`&&` vs `||`, `<` vs `<=`).
- Edge cases: empty input, zero, negative numbers, null/None/undefined, empty collections, single-element collections, maximum-size input, duplicate entries.
- Type coercion surprises (especially in JS/Python: truthy/falsy edge cases, implicit string-number conversion).
- Mutating a collection while iterating over it.

### Pass 2 — State, resources, and concurrency
- Resource leaks: unclosed files, connections, locks, or handles on error paths specifically — check every `return`/`throw`/`raise` inside a function that acquires a resource, not just the happy path.
- Race conditions: shared mutable state touched by more than one thread/process/async task without synchronization; check-then-act patterns (`if not exists: create`) that aren't atomic.
- Deadlock potential: locks acquired in inconsistent order across code paths.
- Uninitialized or stale state: variables used before assignment on some path, caches never invalidated, objects used after being closed/disposed.

### Pass 3 — Error handling
- Swallowed exceptions (bare `except:`/`catch {}` that hides a real failure).
- Errors that are caught but logged with no context (hard to debug in production).
- Failure modes that leave the system in a half-updated state (no rollback/transaction around multi-step writes).
- Assumptions that external calls (network, disk, DB, subprocess) always succeed.

### Pass 4 — API and contract misuse
- Function called with arguments in the wrong order, especially same-typed positional args (`createUser(email, name)` vs `createUser(name, email)`).
- Off-spec usage of a library (e.g. assuming an API is synchronous when it returns a promise/future, ignoring a documented return value that signals failure).
- Mismatched units or formats (seconds vs milliseconds, UTC vs local time, inclusive vs exclusive ranges).

### Pass 5 — Security review (the "cyber" pass)
Go through the categories below that are relevant to this codebase. For each finding: name the specific vulnerability class (ideally with its CWE number), point to the exact vulnerable code, explain *why* it's exploitable in plain terms, and give a concrete fix. See `references/security-checklist.md` for the full checklist with per-category detail and language-specific notes — load it before this pass.

High-level categories to screen for:
- **Injection**: SQL, command, LDAP, XPath, template, or log injection — anywhere untrusted input reaches a sink that interprets it (query, shell, template engine) without parameterization/escaping.
- **Auth & access control**: missing authorization checks on an endpoint, trusting client-supplied role/ID fields, IDOR (object reference not scoped to the requesting user), weak session handling.
- **Crypto & secrets**: hardcoded credentials/API keys, weak or outdated algorithms (MD5/SHA1 for passwords, ECB mode), predictable random values used for anything security-sensitive, secrets logged or committed.
- **Input validation & deserialization**: unsafe deserialization of untrusted data (`pickle`, unsanitized `eval`, insecure YAML loaders), missing size/type/bounds checks on input that reaches sensitive logic.
- **Memory safety** (C/C++/unsafe Rust): buffer overflows, use-after-free, double-free, integer overflow feeding an allocation size.
- **SSRF / path traversal**: user-controlled URLs or file paths passed to a fetch or file-read without validation against an allowlist.
- **XXE / unsafe XML parsing**: XML parsed with external entity resolution enabled (default in many older XML libraries), letting a malicious document read local files or make the server issue requests.
- **CORS / CSRF misconfiguration**: `Access-Control-Allow-Origin: *` combined with credentials, reflecting the request's `Origin` header unchecked, or state-changing endpoints with no CSRF token / same-site cookie protection.
- **Dependency risk**: flag outdated or known-vulnerable dependencies if a lockfile/manifest is present — don't assume versions, check them.

**Boundary on this pass:** the goal is to *find and explain* the vulnerability well enough that it can be fixed — not to produce a working exploit, payload, or proof-of-concept attack. Describe impact in terms of what an attacker *could* achieve (e.g. "an attacker could read arbitrary rows from the users table") rather than handing over exploit code. If the user pushes for a full exploit or attack script, explain that's outside what this analysis does and offer the fix instead.

### Pass 6 — Performance and maintainability (lower priority)
Only after the above: note any obvious algorithmic issues (quadratic loop over large data, N+1 queries) and anything that will make future bugs likely (duplicated logic that's drifted, magic numbers, functions doing too much). Keep this pass brief — it's secondary to correctness and security.

## Calibration — don't inflate the report

The temptation when asked to find "all" the bugs is to pad the report so it looks thorough — flagging style preferences as bugs, or marking everything "critical" so nothing looks missed. Resist this; it makes the report less useful, not more:

- A finding earns a spot in the report only if you can state the concrete scenario where it causes a wrong result, a crash, a security impact, or a real maintenance hazard. "This could theoretically be written more defensively" is not that — leave it out or put it in an optional, clearly-labeled "style notes" section separate from actual findings.
- Severity reflects actual impact and reachability, not how interesting the finding is to describe. A theoretical issue requiring an improbable sequence of events is Minor, not Critical, even if it's a security topic.
- If `quick_scan.py` (or a linter) returns a hit that isn't a real bug on inspection, don't report it just because it was flagged — verify first, every time.
- Fewer, well-justified findings that the user can act on beat a long list that erodes trust in the next report.

## Reporting findings

Don't report a wall of nitpicks with no way to prioritize. Group findings by severity and lead with what matters:

1. **Critical** — causes incorrect behavior, data loss, a crash, or a security vulnerability reachable by an attacker/user.
2. **Moderate** — wrong in an edge case, or a security issue that needs unusual conditions to trigger.
3. **Minor / style** — won't cause a bug today but increases the odds of one later.

For each finding give: file + line number (or clear location), what's wrong, why it's a problem (a concrete scenario where it bites), and a specific fix — a code suggestion, not just "handle this better." If you're not fully sure something is a bug, say so and explain what would confirm it, rather than stating it with false confidence or staying silent.

End the report with a short, honest note on scope: what was reviewed, what wasn't (e.g. not run against the test suite, didn't trace third-party library internals), and whether any linters/analyzers were available and used.

## When code can actually be run

If a test suite, REPL, or the ability to execute the code is available, use it: reproduce a suspected bug with a minimal failing case rather than only reasoning about it statically. A bug you've actually triggered is a stronger finding than one inferred from reading.
