# Verification Guide

Evidence beats confidence. Pick the checks that fit the stack, run them,
read the real output, and report it.

## What counts as evidence
- Command output you actually saw (tests passed, exit code 0, response body).
- A failing-then-passing test for a bug fix.
- Not evidence: "looks right", "should work", reading the code once.

## Per-stack commands (use what the project already has first)

| Stack | Lint | Types | Tests | Build / run |
|-------|------|-------|-------|-------------|
| Python | `ruff check .` (or flake8) | `mypy .` / `pyright` | `pytest -q` | `python -m module` |
| Node/JS | `npx eslint .` | | `npm test` | `npm run build` |
| TypeScript | `npx eslint .` | `npx tsc --noEmit` | `npm test` | `npm run build` |
| Go | `go vet ./...` | compiler | `go test ./...` | `go build ./...` |
| Rust | `cargo clippy` | compiler | `cargo test` | `cargo check` |
| Shell | `shellcheck x.sh`, `bash -n x.sh` | | bats if present | |
| Dockerfile | `hadolint Dockerfile` | | | `docker build .` |
| Terraform | `terraform fmt -check`, `terraform validate` | | | `terraform plan` |
| Kubernetes | `kubeconform`, `kubectl apply --dry-run=client -f` | | | |
| GitHub Actions | `actionlint` | | | |
| SQL | run against a scratch DB (SQLite or a Postgres container) | | | |

`scripts/verify.py` runs the ones that apply and are installed, and
reports PASS / FAIL / SKIPPED for each.

## Writing a good test
- Test behavior, not implementation details.
- Cover: normal case, empty/null, boundary, invalid input, error path.
- One reason to fail per test; descriptive names
  (`test_rejects_negative_amount`).
- Deterministic: freeze time, seed randomness, mock the network.
- Bug fix: the test must fail BEFORE the fix and pass AFTER.

## Running things safely
- Use a virtualenv or container; do not modify the system Python.
- Use temp directories and throwaway data. Never test against production.
- Add timeouts to anything that can hang (servers, network calls).
- Servers: start in the background, hit with `curl`, then stop it.

## When you cannot execute
Say "not executed". Trace by hand: happy path, each edge case, each
error path. List the exact commands the user should run. Do not describe
hand-traced code as tested.

## If a check fails
Read the full output. Decide whether the code, the test, or the
environment is wrong. Fix the real cause. Never delete or loosen the
check just to get green.
