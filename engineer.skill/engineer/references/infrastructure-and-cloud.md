# Infrastructure, cloud and platform engineering

Read when the deliverable is infrastructure (Terraform/OpenTofu/Pulumi/CloudFormation, Kubernetes, CI runners, networks, IAM, databases-as-a-service) or when a service needs a deployment and recovery design. Contents: 1 Principles, 2 Infrastructure as code, 3 Kubernetes and containers, 4 Identity and network, 5 Environments and delivery, 6 Disaster recovery, 7 Reliability testing, 8 Cost.

## 1. Principles
Infrastructure is software: declared in version control, reviewed, tested, rolled out gradually, and reversible. Prefer managed services for undifferentiated heavy lifting (databases, queues, identity, object storage); the cost is lock-in and limits, so wrap provider specifics behind your own interfaces where exit matters. Treat the control plane (what changes infrastructure) as a Tier 3 asset: whoever can apply changes can reach everything.

## 2. Infrastructure as code
- **One source of truth:** no click-ops in shared environments; if a console change is made in an emergency, import or codify it the same day. Detect **drift** on a schedule and alert.
- **State is critical data:** remote, encrypted, access-controlled, locked (no concurrent applies), versioned and backed up; never commit state or secrets; split state by blast radius (per environment and per component) so one bad apply cannot touch everything.
- **Plan is the code review:** every change shows a plan in the PR; reviewers read the destroy/replace lines first; protect stateful resources (`prevent_destroy`/deletion protection, backups) and require explicit approval for replacements of databases, disks, DNS and IAM.
- **Modules** small and versioned (pin by tag or digest), inputs validated, outputs minimal; no provider credentials inside modules. Pin provider and tool versions; commit the lock file.
- **Test it:** `fmt`/`validate`, static policy checks (Checkov, tfsec/Trivy, OPA/Conftest) in CI, plan against an ephemeral account, integration tests for critical modules, and a rehearsed destroy-and-recreate of non-production environments to prove the code really is the source of truth.
- **Apply safely:** CI applies from the main branch via short-lived OIDC credentials with least privilege and a protected environment with approvers; humans do not hold standing admin credentials; break-glass access is logged and alarmed.

## 3. Kubernetes and containers
- Images: minimal base, pinned by digest, non-root, read-only root filesystem, no secrets baked in, scanned and rebuilt regularly, signed and verified at admission where possible.
- Pods: **resource requests and limits set** (memory limit = request avoids surprise OOM kills; be cautious with CPU limits and throttling), liveness vs readiness vs startup probes (liveness never depends on downstream), graceful shutdown (`preStop` + `terminationGracePeriodSeconds` longer than your drain), `PodDisruptionBudget`, topology spread across zones, anti-affinity for replicas, a `securityContext` (non-root, drop capabilities, `allowPrivilegeEscalation: false`, seccomp RuntimeDefault); enforce the Pod Security Standards "restricted" profile by default.
- Config and secrets: ConfigMaps for config; secrets from an external manager (CSI driver/External Secrets), not plain manifests; RBAC least privilege per service account; no cluster-admin for workloads; NetworkPolicies default-deny.
- Delivery: GitOps or pipeline-applied manifests (Helm/Kustomize) with rollout strategies (rolling, canary, blue-green), automatic rollback on failed readiness or SLO burn, and horizontal autoscaling on a metric that reflects load (and a floor that survives a zone loss).
- Do not run stateful systems on Kubernetes unless you have the operational capability; prefer the managed service.

## 4. Identity and network
- **IAM:** one role per workload, no shared keys, short-lived credentials (workload identity/OIDC), permissions scoped to specific resources and actions, conditions where available, permission boundaries/service control policies for guardrails, regular access reviews; log and alert on privilege escalation, new keys and policy changes.
- **Network:** private by default; public ingress only through a managed edge (WAF, DDoS protection, TLS 1.2+); private connectivity to managed services; restrictive egress with allowlists for build and runtime where feasible (this also stops exfiltration); separate accounts/projects/subscriptions per environment and per sensitivity tier; DNS and certificate expiry monitored and automated.
- Encrypt in transit and at rest with managed keys; customer-managed keys only when required and with tested rotation and recovery.

## 5. Environments and delivery
Keep staging as similar to production as the budget allows (same IaC, scaled-down), with production-shaped (anonymized) data for migration rehearsals. Promote the same artifact through environments; configuration, not code, differs. Deploy region by region/cell by cell with bake time and automatic abort. Use feature flags and dark launches for risky changes; make rollbacks one command and test them.

## 6. Disaster recovery (decide RPO and RTO first)
| Strategy | RPO / RTO | Cost | Use when |
|---|---|---|---|
| Backup and restore | hours / hours-days | lowest | Internal tools, tolerable downtime |
| Pilot light (data replicated, compute off) | minutes / tens of minutes | low | Important but not critical |
| Warm standby (scaled-down copy running) | seconds-minutes / minutes | medium | Business-critical |
| Active-active multi-site | near zero / near zero | highest, plus complexity | Revenue- or safety-critical at scale |
Rules: a backup is not real until a **restore is timed and tested**; keep copies in a separate account/region protected from deletion by compromised credentials (immutable/object-lock); DR runbooks are rehearsed at least yearly (game day) and after major changes; dependencies of the recovery path (DNS, identity, secrets, CI) must not live only in the failed region; document the failback.

## 7. Reliability testing
Load test to the knee; soak for leaks; **fault injection / chaos experiments** in staging first, then limited production with a hypothesis, abort conditions and a blast-radius limit (kill an instance, add latency to a dependency, fail a zone, expire a certificate, revoke a credential); **game days** for people and runbooks; test alerts by triggering them; verify autoscaling and failover actually happen, with numbers. Fix what the exercise finds, and record it.

## 8. Cost
Tag every resource with owner and environment; set budgets and anomaly alerts; right-size from measured utilization; schedule off non-production; watch data transfer (cross-AZ/region/internet egress), NAT gateways, idle load balancers, over-provisioned storage and unbounded log/metric retention and cardinality. Review cost in the design note like any other quality attribute (distributed-systems-and-data.md section 10).
