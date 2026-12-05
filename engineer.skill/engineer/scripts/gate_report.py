#!/usr/bin/env python3
"""Render an evidence-gated verification report (Verified / Not verified / Assumptions / Limitations).

Enforces "evidence over assertion": a check marked `verified` without evidence is downgraded and reported as a problem.

Input: JSON file (or `-` for stdin):
{
  "title": "Nightly loader",
  "tier": 2,
  "outcome": "One or two sentences.",
  "checks": [
    {"name": "Unit tests pass", "status": "verified", "evidence": "pytest: 14 passed in 2.1s"},
    {"name": "Windows run", "status": "not_verified", "reason": "no Windows host", "how_to_verify": "CI job windows-latest"},
    {"name": "Idempotent rerun", "status": "failed", "evidence": "2nd run added 3 duplicate rows"},
    {"name": "GPU path", "status": "na", "reason": "no GPU code"}
  ],
  "assumptions": ["Vendor file is UTF-8"],
  "limitations": ["Files above 5 GB untested"],
  "decisions": ["cron + MERGE over Airflow; revisit above 10 jobs"],
  "next": "Enable freshness alert after one week of data"
}

Machine-captured evidence (recommended; never type test results from memory):
  {"name": "Unit tests", "run": "python -m unittest -q", "cwd": ".", "timeout": 300}
  {"name": "Guard catches the bug", "run": ["python", "-m", "unittest", "-q"], "expect_fail": true}
With `--execute`, each check that has "run" is executed (no shell; shlex-split or argv list) and its status and evidence
come from the real exit code and the last lines of output, overriding any hand-written status. Without `--execute`
such checks are reported as not verified. Only run report files you trust: they name commands to execute.

Exit codes: 0 all good; 1 any failed or evidence-less "verified" check; 2 bad input.
Usage: python gate_report.py report.json [-o report.md] [--execute]
"""
from __future__ import annotations

import argparse
import json
import re
import shlex
import subprocess
import sys

VALID = {"verified", "not_verified", "failed", "na"}
WEAK_EVIDENCE = re.compile(r"^(ok|okay|works?|worked|looks? (good|fine|ok)|pass(ed|es)?|done|fine|verified|checked|yes|success(ful)?|good)\W*$", re.I)
HEDGE = re.compile(r"\b(should (work|pass)|probably|likely|i think|i believe|expected to|presumably|seems? to)\b", re.I)


def run_check(c: dict) -> dict:
    """Execute a check's command and derive status/evidence from what actually happened."""
    cmd = c["run"]
    try:
        args = list(cmd) if isinstance(cmd, list) else shlex.split(cmd)
        proc = subprocess.run(args, capture_output=True, text=True, timeout=float(c.get("timeout", 300)),
                              cwd=c.get("cwd") or None, check=False)
    except FileNotFoundError:
        return {**c, "status": "not_verified", "reason": f"command not found: {cmd}"}
    except subprocess.TimeoutExpired:
        return {**c, "status": "failed", "evidence": f"$ {cmd} -> timed out after {c.get('timeout', 300)} s"}
    except (OSError, ValueError) as exc:
        return {**c, "status": "not_verified", "reason": f"could not run {cmd!r}: {exc}"}
    tail = " | ".join((proc.stdout + proc.stderr).strip().splitlines()[-3:])[:300]
    ok = (proc.returncode != 0) if c.get("expect_fail") else (proc.returncode == 0)
    note = " (expected to fail)" if c.get("expect_fail") else ""
    return {**c, "status": "verified" if ok else "failed", "_machine": True,
            "evidence": f"$ {shlex.join(args)} -> exit {proc.returncode}{note}; {tail or 'no output'}"}


def build(data: dict, execute: bool = False) -> tuple[str, list[str]]:
    problems: list[str] = []
    verified, unverified, failed, na = [], [], [], []
    for i, c in enumerate(data.get("checks", []), 1):
        if "run" in c:
            if execute:
                c = run_check(c)
            else:
                c = {**c, "status": "not_verified", "reason": "command not executed (rerun gate_report.py with --execute)"}
        name = str(c.get("name", f"check {i}")).strip()
        status = c.get("status")
        if status not in VALID:
            raise ValueError(f"check '{name}': status must be one of {sorted(VALID)}, got {status!r}")
        evidence = str(c.get("evidence", "")).strip()
        # Hand-typed evidence is screened for boilerplate and hedging; evidence captured from a real run is not.
        weak = len(evidence) < 8 or (not c.get("_machine") and (WEAK_EVIDENCE.match(evidence) or HEDGE.search(evidence)))
        if status == "verified" and weak:
            problems.append(f"'{name}' marked verified but evidence is missing, boilerplate or hedged ({evidence or 'empty'!r}); downgraded to not verified")
            unverified.append(f"{name}: no usable evidence recorded (re-run and capture the actual output)")
        elif status == "verified":
            verified.append(f"{name}: {evidence}")
        elif status == "failed":
            failed.append(f"{name}: {evidence or 'no detail'}")
        elif status == "not_verified":
            why = c.get("reason", "reason not given")
            how = c.get("how_to_verify")
            unverified.append(f"{name}: {why}" + (f" (verify: {how})" if how else ""))
            if not c.get("reason"):
                problems.append(f"'{name}' not verified but no reason given")
        else:
            na.append(f"{name}: {c.get('reason', 'not applicable')}")
    out = [f"# {data.get('title', 'Verification report')}"]
    if "tier" in data:
        out.append(f"Tier: {data['tier']}")
    out += ["", "## Outcome", data.get("outcome", "(missing: lead with the outcome)"), ""]

    def section(title: str, items: list[str]) -> None:
        out.append(f"## {title}")
        out.extend([f"- {x}" for x in items] or ["- none"])
        out.append("")

    if failed:
        section("FAILED (fix before reporting done)", failed)
    section("Verified (what was run and the result)", verified)
    section("Not verified (why, and how to verify)", unverified)
    if na:
        section("Not applicable", na)
    section("Assumptions", data.get("assumptions", []))
    section("Known limitations and risks", data.get("limitations", []))
    section("Decisions and rejected alternatives", data.get("decisions", []))
    out += ["## Next step", data.get("next", "(none given)"), ""]
    if problems:
        out += ["## Report problems"] + [f"- {p}" for p in problems] + [""]
    if failed:
        problems.append(f"{len(failed)} failed check(s)")
    return "\n".join(out), problems


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("input", help="JSON file or - for stdin")
    ap.add_argument("-o", "--output", help="write markdown here instead of stdout")
    ap.add_argument("--execute", action="store_true", help='run checks that have a "run" command and capture real evidence')
    args = ap.parse_args()
    try:
        raw = sys.stdin.read() if args.input == "-" else open(args.input, encoding="utf-8").read()
        text, problems = build(json.loads(raw), execute=args.execute)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    if args.output:
        with open(args.output, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
    else:
        print(text)
    for p in problems:
        print(f"PROBLEM: {p}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
