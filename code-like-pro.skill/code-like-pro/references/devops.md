# DevOps Guide: Docker, CI/CD, Kubernetes, Terraform, Shell, Cloud

General rules: infrastructure as code, no secrets in files, least
privilege, pinned versions, reproducible builds, dry-run before apply,
and never run destructive commands without confirmation.

## Dockerfile
- Pin base image to a specific tag (ideally digest); never `latest`.
- Multi-stage builds: build in one stage, copy artifacts into a small
  runtime stage.
- Copy dependency manifests first, install, then copy source (layer
  caching).
- Run as non-root (`USER`); `.dockerignore` for `.git`, `node_modules`,
  `.env`, build output.
- `apt-get update && apt-get install -y --no-install-recommends ... &&
  rm -rf /var/lib/apt/lists/*` in one `RUN`.
- Exec-form `CMD ["..."]`; `HEALTHCHECK` where useful.
- No secrets in `ENV`, `ARG` or layers (use build secrets / runtime env).
- Verify: `hadolint Dockerfile`, `docker build`, run the container,
  hit the health endpoint.

## GitHub Actions / CI
- Least-privilege `permissions:` at workflow or job level.
- Pin third-party actions to a full commit SHA (or at least a version).
- Prefer OIDC to cloud roles over long-lived access keys.
- Secrets only via `secrets.*`; never echo them; careful with
  `pull_request_target` and untrusted code.
- Cache dependencies; set `timeout-minutes`; use `concurrency` to cancel
  superseded runs.
- Pipeline order: install, lint, type-check, test, build, scan, deploy
  (deploy only from protected branches, with approval for production).
- Verify: `actionlint`; make the steps runnable locally.

## Kubernetes
- Never use `:latest`. Set resource `requests` and `limits`.
- Add `readinessProbe` and `livenessProbe` (and `startupProbe` for slow
  starts).
- `securityContext`: `runAsNonRoot: true`, `allowPrivilegeEscalation:
  false`, `readOnlyRootFilesystem: true`, drop all capabilities.
- Secrets via Secret/external secret manager, not plain manifests or
  ConfigMaps. Use dedicated ServiceAccounts with minimal RBAC.
- Multiple replicas, PodDisruptionBudget, rolling update strategy;
  labels/selectors must match exactly (a common bug).
- Verify: `kubeconform`, `kubectl apply --dry-run=client -f`
  (use `--dry-run=server` if a cluster is reachable), `kubectl diff`.
- On EKS: IAM Roles for Service Accounts (IRSA) or Pod Identity instead
  of node-wide credentials.

## Terraform / IaC
- Pin provider and module versions. Remote state with locking.
- `terraform fmt`, `validate`, then `plan` and read the plan before any
  `apply`. Never `apply`/`destroy` without user confirmation.
- No secrets in `.tf`/`.tfvars` committed to git; mark sensitive
  variables; avoid wildcard IAM (`"Action": "*"`).
- Use variables and modules for repetition; tag resources.

## Shell scripts
- Start with `#!/usr/bin/env bash` and `set -euo pipefail`.
- Quote every variable (`"$var"`); use `[[ ]]`; use arrays for lists.
- `trap` for cleanup; check required commands exist; print errors to
  stderr and exit non-zero.
- Never parse `ls`; use globs or `find -print0`. Avoid `eval`.
- Verify: `shellcheck`, `bash -n`, run with sample and bad input.

## AWS / GCP
- Least-privilege IAM roles; no long-lived keys in code; prefer roles.
- Block public access (S3), encrypt at rest and in transit, restrict
  security groups/firewalls to needed ports and sources.
- Mention cost drivers (NAT gateways, idle load balancers, large
  instances, data transfer) when proposing architecture.
- Verify CLI flags with `--help` or official docs; service APIs change.
- Prefer `--dry-run` or plan modes; clean up test resources.

## Observability and operations
- Structured logs, health endpoints, metrics for latency/errors/saturation.
- Graceful shutdown (handle SIGTERM), idempotent deploys, rollback plan.
