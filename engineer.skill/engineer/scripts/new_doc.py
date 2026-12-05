#!/usr/bin/env python3
"""Scaffold engineering documents from the bundled templates.

Usage:
    python new_doc.py adr "Use Postgres as the job queue" [--dir docs]
    python new_doc.py design-note "Nightly order sync" [--dir docs/design]
    python new_doc.py readiness "Order sync v1" [--dir docs]
    python new_doc.py runbook "Alert: sync freshness" [--dir docs/runbooks]
    python new_doc.py postmortem "2026-12-04 duplicate orders" [--dir docs/postmortems]
    python new_doc.py debt [--dir docs]            # creates docs/DEBT.md if absent
    python new_doc.py state "Order sync" [--dir .]  # task-state file for long or resumable work
    python new_doc.py pr "Short title"            # prints a PR description skeleton to stdout

ADRs are numbered automatically (docs/adr/NNNN-title.md). Never overwrites an existing file. Standard library only.
"""
from __future__ import annotations

import argparse
import datetime as dt
import re
import sys
from pathlib import Path

TEMPLATES = Path(__file__).resolve().parent.parent / "assets" / "templates"
KINDS = {"adr": "adr.md", "design-note": "design-note.md", "readiness": "readiness-checklist.md", "runbook": "runbook.md",
         "postmortem": "postmortem.md", "debt": "debt-ledger.md", "pr": "pr-description.md", "state": "task-state.md"}


def slug(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:60] or "untitled"


def next_adr_number(folder: Path) -> int:
    nums = [int(m.group(1)) for p in folder.glob("*.md") if (m := re.match(r"(\d{4})-", p.name))]
    return max(nums, default=0) + 1


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("kind", choices=sorted(KINDS))
    ap.add_argument("title", nargs="?", default="")
    ap.add_argument("--dir", default="docs")
    args = ap.parse_args()
    tpl_path = TEMPLATES / KINDS[args.kind]
    if not tpl_path.exists():
        print(f"error: template missing: {tpl_path}", file=sys.stderr)
        return 2
    today = dt.date.today().isoformat()
    body = tpl_path.read_text(encoding="utf-8")
    title = args.title or args.kind
    body = body.replace("{{TITLE}}", title).replace("{{DATE}}", today)
    if args.kind == "pr":
        print(body)
        return 0
    base = Path(args.dir)
    if args.kind == "adr":
        folder = base / "adr"
        folder.mkdir(parents=True, exist_ok=True)
        n = next_adr_number(folder)
        body = body.replace("{{NUM}}", f"{n:04d}")
        target = folder / f"{n:04d}-{slug(title)}.md"
    elif args.kind == "debt":
        base.mkdir(parents=True, exist_ok=True)
        target = base / "DEBT.md"
    else:
        base.mkdir(parents=True, exist_ok=True)
        target = base / f"{slug(title)}.md"
    if target.exists():
        print(f"error: {target} already exists; not overwriting", file=sys.stderr)
        return 1
    with open(target, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(body)
    print(target)
    return 0


if __name__ == "__main__":
    sys.exit(main())
