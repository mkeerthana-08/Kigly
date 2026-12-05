# Design note: {{TITLE}}

Date: {{DATE}}

Status: Draft | In review | Accepted. Owner, date. Tier: <0-3> because <blast radius, reversibility, lifetime, environments>. One to two pages; delete sections that do not apply (say so, don't leave blank); write for a stranger maintaining this in a year.

1. **Context and scope:** problem, for whom, why now; the outcome, not the solution.
2. **Goals and non-goals** (measurable where possible).
3. **Success criteria:** numbers, conditions, the test that proves it.
4. **Constraints and assumptions:** table of assumption | how verified | status.
5. **Environment and support matrix:** OS, architecture, runtime min-max, container, network, privilege, locale, explicitly unsupported.
6. **Design:** overview and small diagram; components and data flow; interfaces and contracts; data and schema (formats, versioning, retention); failure-mode table (component | failure | effect | detection | response).
7. **Alternatives considered:** table of option | summary | trade-offs | score | why not chosen (A chosen, B boring baseline, C smallest thing); reversibility; confidence; revisit-when tripwire.
8. **Cross-cutting:** security and privacy (threat table), reliability and observability (SLOs, logs, metrics, alerts, runbooks), performance and capacity, portability, cost.
9. **Pre-mortem:** top causes, likelihood, impact, detection, response, resulting design changes.
10. **Test and verification plan:** tests chosen from risk, the verification gate, what remains unverified and why.
11. **Rollout and rollback:** steps, flags, success and abort criteria, how to undo including data.
12. **Longevity:** likely next changes and seams, dependency risks, first scaling wall and its warning signal, how to retire it.
13. **Open questions.**
14. **Evidence log:** claim | source link | date or version | confidence.
