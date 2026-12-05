# Production readiness checklist: {{TITLE}}

Date: {{DATE}}

Date, owner, tier (2 or 3), target environment. Work it from the start of design. Each item needs **evidence** (link, test result, screenshot, command output); a bare tick is not evidence. Status: `[ ]` open, `[x]` done with evidence, `[~]` accepted risk (owner and date), `[-]` not applicable (reason).

- **Ownership and operations:** named owner and escalation path; runbooks for top failure modes followed cold by someone else; alerts actionable, owned, linked to runbooks, test alert reached a human.
- **Reliability:** SLIs and SLOs defined (freshness and correctness for batch); dependencies mapped and verified for slow, down, wrong responses; timeouts on every external call, retries bounded, backed off, jittered, idempotent; safe to run twice, kill mid-run, restart (test evidence); graceful shutdown and liveness vs readiness checks; degradation modes designed and tested.
- **Capacity and performance:** targets stated and load tested to expected peak plus margin with percentiles; resource limits set with alerts at 70-80%.
- **Data:** backups configured and a restore tested; migrations rehearsed on production-shaped data with expand/contract for destructive changes; retention, deletion and privacy defined; data-quality checks and quarantine for bad records.
- **Security:** threat model with mitigations and tests for high threats; authn/authz reviewed with negative tests; secrets managed with none in repo, logs or arguments and a rotation procedure; dependencies locked, audited, SBOM, CI hardened; least privilege.
- **Portability and delivery:** support matrix declared, CI covers it, unverified targets listed; clean-machine install and quickstart verified; single artifact built once and promoted with pinned inputs.
- **Rollout and recovery:** staged rollout with success and abort criteria; rollback rehearsed (code and data) and kill switch available; RPO and RTO defined and achievable; post-release verification plan (what to watch, how long, who).
- **Documentation:** README, design note, ADRs, runbooks, changelog committed; known limitations and debt ledger current.
- **Sign-off:** ship | ship with accepted risks | do not ship; list accepted risks with owner and review date.
