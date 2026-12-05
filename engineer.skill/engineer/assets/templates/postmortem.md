# Postmortem: {{TITLE}}

Date: {{DATE}}. Status: Draft | Reviewed. Severity: <S1-S4>. Incident commander: <name>. Blameless: focus on systems and decisions, not individuals.

1. **Summary:** what happened, impact (users, duration, data, money), in three sentences.
2. **Timeline (UTC):** detection, first response, key decisions, mitigation, recovery. Include what people knew at each point.
3. **Impact:** quantified (requests failed, rows affected, SLO budget burned).
4. **Detection:** how found; time from start to detection; should an alert have fired sooner?
5. **Root cause and contributing factors (plural):** ask "why" until you reach something changeable; include missing safeguards and slow recovery factors.
6. **What went well / what went badly / where we got lucky.**
7. **Action items:** each removes a *class* of failure (eliminate, prevent by construction, detect, mitigate), with owner, priority and due date; track to closure.
8. **Lessons and links:** runbook updates, dashboards, tickets, related incidents.
