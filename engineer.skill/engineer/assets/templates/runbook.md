# Runbook: {{TITLE}}

Last tested: {{DATE}} by <name>. Owner: <team/person>. Escalation: <who, how>.

- **Impact:** what users/data/money are affected and how badly.
- **Detect:** alert name, dashboard link, query that confirms it.
- **Triage (first 5 minutes):** exact commands with expected output; how to tell this from the two look-alike failures.
- **Mitigate (safest first):** numbered exact commands (roll back, disable flag, shed load, fail over, replay); what each changes; how to undo it.
- **Verify recovery:** the metric and threshold, and how long to wait before declaring recovered.
- **Escalate when:** conditions (time elapsed, scope, data at risk) and who to page.
- **Root-cause pointers:** common causes, relevant logs/traces, past incidents.
- **Follow-up:** link to postmortem template; class-fix ideas.
