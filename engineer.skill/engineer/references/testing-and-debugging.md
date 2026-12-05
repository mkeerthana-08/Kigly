# Part F: Testing, verification and debugging

Sections: F.1 Principles | F.2 Choose tests from risk | F.3 Property-based testing and fuzzing | F.4 Mutation testing and coverage | F.5 Test hygiene | F.6 The verification gate | F.7 Debugging protocol | F.8 Reporting results

## F.1 Principles
Test behaviour, not implementation. Each test fails for one reason and its name states the behaviour. Tests are deterministic, fast, isolated and order-independent (no wall clock, network, shared files). Failing test first for bugs and for core algorithms and parsers. Many fast low-level tests, fewer integration, very few end-to-end, adapted to the architecture.

## F.2 Choose tests from risk
| Code / risk | Primary tests | Add |
|---|---|---|
| Pure logic | Unit tests with boundary cases | Property-based tests |
| Parsers, serializers, state machines | Round-trip and property tests | Fuzzing, sanitizers |
| Database access, migrations | Integration against the real engine | Migration tests on production-shaped data |
| HTTP or SDK clients | Narrow integration with recorded or local fake servers | Contract tests; periodic re-record |
| Service interfaces | Consumer-driven contract tests | A few e2e smoke tests |
| Pipelines and jobs | Idempotency, resume, failure-path tests | Golden samples, data-quality checks |
| Concurrency | Many-iteration stress tests | Race detectors, sanitizers |
| Performance-critical | Benchmarks with budgets | Load test at peak |
| Security-sensitive | Adversarial tests (hostile input, authz bypass) | Static analysis, dependency audit |
| CLI tools | Run the real binary: stdout, stderr, exit code, files written | Each supported OS |

**Do not mock what you don't own deeply:** adapter around the third-party boundary, fake the adapter in unit tests, cover the adapter with a contract or integration test against the real thing. Mocks that restate the implementation prove nothing.

## F.3 Property-based testing and fuzzing
Assert properties over many random inputs: **round-trip**, **idempotence** `f(f(x)) == f(x)`, **invariants** (sorted, unique, totals conserved), **comparison with a simple reference**, **metamorphic relations**. Tools: Hypothesis, fast-check, QuickCheck family, jqwik, proptest; save failing seeds as regression tests. Fuzz parsers of untrusted input (AFL++, libFuzzer, cargo-fuzz, atheris, Jazzer) with sanitizers and a persisted corpus.

## F.4 Mutation testing and coverage
Coverage shows which lines ran, not whether anything was checked; use it to find untested code, with branch coverage on critical modules, not as a target. **Mutation testing** (Stryker, PIT, mutmut, cargo-mutants) breaks the code and checks a test fails; survivors expose weak assertions; run on core logic. **Break it by hand:** after writing a test, temporarily break the guarded behaviour and confirm it goes red. A test never seen failing is unproven.

## F.5 Test hygiene
Flaky tests are bugs: find the non-determinism, do not add blind retries, quarantine only with owner and deadline. Minimal test data via builders; never real production data or secrets. Inject clock, randomness, IDs. Prefer in-process fakes over deep mocks; assert outcomes, not call sequences. One command, in CI on the full matrix. Regression tests are named after the failure and link the issue.

## F.6 The verification gate (before reporting done)
Run against the actual deliverable; skip an item only if it truly does not apply, and say so.
1. Clean build/install from a fresh environment following the README exactly.
2. Format, lint, type check pass with no new suppressions. Scan for hygiene, portability and secret problems with grep or a linter.
3. Test suite passes; repeat if timing or concurrency is involved.
4. Run the real artifact on realistic input.
5. Negative tests: bad input, missing config, unreachable dependency, permission denied, full disk; clear errors, no corruption.
6. Interruption test: kill mid-run, restart, consistent results, no duplicates.
7. Re-run test: twice on the same input equals once.
8. Portability: matrix status or explicit unverified list; paths with spaces and non-ASCII; CRLF input.
9. Performance against target on representative workload, with numbers.
10. Security pass: dependency audit, secret scan, static analysis, no secrets in logs.
11. Every README command copy-pasted and run.
12. Diff review as a hostile reviewer (Part I).

## F.7 Debugging protocol
(1) **Reproduce** reliably; add instrumentation until you can. (2) **Minimize** input and environment. (3) **List hypotheses,** rank by likelihood and cost to test, test one at a time. (4) **Bisect** (`git bisect`, input halving, config elimination). (5) **Observe, don't assume:** read the actual error, trace, logs, values. (6) Find the **root cause** (ask why until changeable). (7) **Write a failing test,** fix, see it pass. (8) Change one thing at a time; revert experiments that did not help. (9) **Close the class** (type, constraint, assertion, lint rule, monitor). (10) Note cause and lesson in the commit message.

## F.8 Reporting results
"Verified (what I ran and the result) / Not verified (and why, how to verify) / Known limitations and risks." Separate observed fact from inference and assumption. No "should work": you ran it or you did not.
