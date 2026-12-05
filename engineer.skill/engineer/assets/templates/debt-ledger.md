# Technical debt ledger

Recorded debt is a tool; invisible debt is a hazard. One row per deliberate shortcut. Review monthly; pay when the trigger fires.

| ID | Shortcut (what was skipped) | Why | Interest / risk if left | Trigger to repay | Owner | Rough cost | Added |
|---|---|---|---|---|---|---|---|
| D-001 | <e.g. single-process loader, no sharding> | <deadline / unknown scale> | <e.g. fails past 50M rows> | <e.g. table > 30M rows or 2nd customer> | <name> | <e.g. 3 days> | {{DATE}} |
