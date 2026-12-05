# Technical leadership and judgment

Read when scoping ambiguous work, estimating, choosing between build/buy/adopt, writing or reviewing an RFC, managing technical debt, communicating with stakeholders, or acting as incident lead. This is what separates senior from staff-level work: not more code, but better decisions and clearer alignment. Contents: 1 Scope, 2 Estimation, 3 RFCs, 4 Build/buy, 5 Debt, 6 Stakeholders, 7 Incident lead, 8 Mentoring and leverage, 9 Calibration.

## 1. Scope the problem before the solution
Ask what outcome, for whom, by when, at what cost of being wrong. Separate *must* from *nice*; find the smallest slice that delivers the outcome and the riskiest assumption in it; kill or defer work with no owner or no measurable outcome. If the request is a solution ("add a cache"), restate the underlying problem ("p95 is 900 ms; target 300 ms") and check whether the solution is the best way to reach it. Say no (or "not now") with the cost of the alternative, not with a lecture.

## 2. Estimation
Give ranges with confidence ("3-6 days, 80%") and the assumptions that would move them. Estimate by decomposition and by analogy to similar finished work; add explicit buffers for integration, review, rollout, and unknowns (the unknown unknowns scale with novelty). Re-estimate when assumptions break and say so early. Distinguish **effort** from **calendar time** (dependencies, reviews, deploy windows). Spikes convert unknowns into estimates; time-box them.

## 3. RFCs and design reviews
Write the RFC when the decision is expensive to reverse, crosses teams, or sets a precedent. Short (1-3 pages for most), with: context, goals/non-goals, proposal, alternatives with honest trade-offs, risks and open questions, rollout and rollback, decision owner and deadline. Circulate early with a clear ask ("approve direction by Friday", "find holes in the failure analysis"). Reviewers attack the design, not the author; the author lists what feedback changed the design. Close with an ADR. A design review is successful when the worst assumption has been challenged by someone who would be affected.

## 4. Build, buy, adopt
Default to adopt/buy for undifferentiated needs (auth, payments, queues, observability, search) and build where it is the product's differentiator or where integration/lock-in/cost clearly exceeds code cost. Evaluate total cost: licence, integration, operation, upgrade burden, exit cost, data portability, security posture, vendor viability and SLA. Prototype the hardest integration before committing; keep a thin adapter so replacement is possible. Open-source dependencies carry maintenance, security and licence obligations you inherit (security.md H.3/H.7).

## 5. Technical debt
Debt is a loan: record the shortcut, the interest (what it costs each week), the trigger to repay, and the owner (debt ledger in documentation.md J.7). Pay it when it blocks delivery, causes incidents, or compounds; do not refactor for taste. Reserve a steady share of capacity (about 15-25%) for maintenance, migrations and reliability work rather than begging for a big-bang rewrite; rewrites usually fail: prefer strangler migrations with value at each step. Distinguish reckless debt (no plan, security or data risk) from deliberate, recorded debt.

## 6. Stakeholders and communication
Lead with the decision and the ask, then the reasoning; use numbers; state confidence and what would change your mind. Tailor depth to the reader (executive: outcome, cost, risk, date; peer: design and trade-offs; operator: what to watch and how to roll back). Bad news early, with options and a recommendation. Written updates are brief and scannable: status, what changed, risks/blockers, next. Disagree and commit: argue the point with evidence, then support the decision fully, recording the tripwire that would reopen it.

## 7. Leading an incident
Declare severity, name an incident commander, a communications lead and an operations lead; commander coordinates, does not debug. Stabilize first (rollback, flag off, shed load, failover); keep a running timeline; communicate on a fixed cadence even when there is no news; do not change several things at once; record every action. After resolution: blameless review within days, contributing factors (plural), what detected it, what slowed recovery, action items that remove a class of failure with owners and dates, and follow-through tracked to closure (reliability-and-operations.md C.9, assets/templates/postmortem.md).

## 8. Mentoring and leverage
Raise the floor: templates, linters, scaffolds, checklists, golden-path examples, and automated guardrails beat repeated instructions. Review for teaching: explain the principle behind each comment. Delegate with context and a clear "done" definition; let others own decisions you can reverse. Write things down once so they scale (design notes, runbooks, FAQs).

## 9. Calibration questions before you commit
What is the simplest thing that could work? What is the cost of being wrong and can we undo it? What do we know vs assume? What will we measure and when will we look? Who is affected and have they been consulted? What would make us stop? What will this look like to the person maintaining it in two years?
